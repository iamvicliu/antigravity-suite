'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { getStateDir } = require('../../../asar-engine');
const { safeReadJsonSync, safeWriteJsonSync } = require('../../../meter-storage');
const {
  isCatalogTestEnv,
  isSensitiveHostPath,
  SENSITIVE_MEDIA_DIR_RE
} = require('./settings');
const {
  readConversationFolders,
  pruneConversationIdsFromFolders
} = require('../../shared/sidebar-organization');

function createCatalogDomain({ getHistoryDeps } = {}) {
// ==================== 多项目融合目录、会话状态汇总与防缩水缓存 ====================

const SESSION_CATALOG_FILE_NAME = 'remote-session-catalog.json';
const MAX_ARCHIVED_TOMBSTONES = 500;
const INTERNAL_EMPTY_PROJECT_IDS = new Set(['outside-of-project', 'standalone']);
globalThis.__AG_REMOTE_BOOT_SEQ = (globalThis.__AG_REMOTE_BOOT_SEQ || 0) + 1;
const REMOTE_SERVER_BOOT_AT = Math.max(Date.now() * 1000, (Number(globalThis.__AG_REMOTE_LAST_BOOT_AT) || 0) + 1);
globalThis.__AG_REMOTE_LAST_BOOT_AT = REMOTE_SERVER_BOOT_AT;
const REMOTE_SERVER_BOOT_ID = `${REMOTE_SERVER_BOOT_AT}-${process.pid}-${globalThis.__AG_REMOTE_BOOT_SEQ.toString(36)}`;
let remoteServerSnapSeq = 0;


const CREDIBLE_TRAJ_IDLE_STATUSES = new Set([
  'CASCADE_RUN_STATUS_IDLE',
  'CASCADE_RUN_STATUS_DONE',
  'CASCADE_RUN_STATUS_COMPLETED',
  'CASCADE_RUN_STATUS_STOPPED',
  'CASCADE_RUN_STATUS_CANCELED',
  'CASCADE_RUN_STATUS_CANCELLED'
]);
const CREDIBLE_STATUS_VALUES = new Set(['waiting', 'running', 'error', 'idle']);
const RUNNING_PHASE_VALUES = new Set(['', 'background', 'handoff', 'post_hook']);

function normalizeTrajectoryStatus(rawStatus, termReason, options = {}) {
  const s = String(rawStatus || '').trim();
  const r = String(termReason || '').trim();
  const fallback = CREDIBLE_STATUS_VALUES.has(options.fallbackStatus) ? options.fallbackStatus : '';
  if (
    options.hasPendingApprovals ||
    options.stepWaiting ||
    s === 'CASCADE_RUN_STATUS_WAITING_FOR_USER' ||
    /WAITING/i.test(s) ||
    options.subagentWaiting ||
    options.domStatus === 'waiting'
  ) {
    return 'waiting';
  }
  const explicitTrajIdle = Boolean(
    CREDIBLE_TRAJ_IDLE_STATUSES.has(s) ||
    (r && r !== 'EXECUTOR_TERMINATION_REASON_UNSPECIFIED' && !s)
  );
  if (
    s === 'CASCADE_RUN_STATUS_RUNNING' ||
    options.subagentRunning ||
    options.bgTaskRunning ||
    options.subagentHandoffGrace ||
    options.domBusy ||
    options.strongDomBusy ||
    (!explicitTrajIdle && (options.activeBusy || options.domStatus === 'running'))
  ) {
    return 'running';
  }
  if (
    r === 'EXECUTOR_TERMINATION_REASON_ERROR' ||
    s === 'CASCADE_RUN_STATUS_ERROR' ||
    s === 'CASCADE_RUN_STATUS_FAILED' ||
    options.domStatus === 'error'
  ) {
    return 'error';
  }
  if (explicitTrajIdle || options.explicitIdle) {
    return 'idle';
  }
  if (fallback) {
    return fallback;
  }
  return 'unknown';
}

function statusToLabel(status, runningPhase = '') {
  if (status === 'waiting') return '待确认';
  if (status === 'running') {
    const phase = String(runningPhase || '').trim();
    if (phase === 'background') return '后台等待中';
    if (phase === 'handoff') return '等待子代理';
    if (phase === 'post_hook') return '收尾检查中';
    return '运行中';
  }
  if (status === 'error') return '异常';
  if (status === 'unknown') return '未知';
  return '';
}

function parseIsoTimestampMs(raw) {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw > 1e12 && raw < 4e12 ? raw : 0;
  }
  const s = String(raw || '').trim();
  if (!s) return 0;
  const ms = Date.parse(s);
  return Number.isFinite(ms) && ms > 0 ? ms : 0;
}

function safeDecodeURIComponent(raw) {
  const s = String(raw ?? '');
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

function decodeFileUriToPath(rawUri) {
  const s = String(rawUri || '').trim();
  if (!s) return '';
  if (!/^file:\/\//i.test(s)) return path.resolve(s);
  try {
    const u = new URL(s);
    let p = safeDecodeURIComponent(u.pathname || '');
    if (process.platform === 'win32' && /^\/[a-zA-Z]:/.test(p)) p = p.slice(1);
    return p ? path.resolve(p) : '';
  } catch {
    return '';
  }
}

function isSyntheticProjectId(raw) {
  const s = String(raw || '').trim();
  return !s || s === 'default' || s === 'ungrouped' || s === 'pinned' || /^dom:/i.test(s) || /^name:/i.test(s);
}

function isSyntheticProjectName(raw) {
  const s = String(raw || '').trim();
  return !s || s === '默认项目' || s === '未归属项目' || s === '未命名项目';
}

function canonicalizeWorkspacePath(rawUriOrPath) {
  const decoded = decodeFileUriToPath(rawUriOrPath);
  if (!decoded) return '';
  let norm = decoded;
  try {
    if (fs.existsSync(decoded)) {
      norm = fs.realpathSync(decoded);
    }
  } catch {}
  return norm.length > 1 ? norm.replace(/[\\/]+$/, '') : norm;
}

function extractTrajectoryWorkspacePaths(traj) {
  const meta = traj?.trajectoryMetadata || {};
  const primaryUris = [];
  const gitUris = [];
  for (const ws of (Array.isArray(traj?.workspaces) ? traj.workspaces : [])) {
    if (ws?.workspaceFolderAbsoluteUri) primaryUris.push(ws.workspaceFolderAbsoluteUri);
    else if (ws?.folderUri) primaryUris.push(ws.folderUri);
    else if (ws?.path) primaryUris.push(ws.path);
    if (ws?.gitRootAbsoluteUri) gitUris.push(ws.gitRootAbsoluteUri);
  }
  for (const ws of (Array.isArray(meta.workspaces) ? meta.workspaces : [])) {
    if (ws?.workspaceFolderAbsoluteUri) primaryUris.push(ws.workspaceFolderAbsoluteUri);
    else if (ws?.folderUri) primaryUris.push(ws.folderUri);
    else if (ws?.path) primaryUris.push(ws.path);
    if (ws?.gitRootAbsoluteUri) gitUris.push(ws.gitRootAbsoluteUri);
  }
  for (const u of (Array.isArray(meta.workspaceUris) ? meta.workspaceUris : [])) {
    if (u) primaryUris.push(u);
  }
  const seen = new Set();
  const out = [];
  for (const uri of [...primaryUris, ...gitUris]) {
    const p = canonicalizeWorkspacePath(uri);
    if (!p || seen.has(p)) continue;
    seen.add(p);
    out.push(p);
  }
  return out;
}

const projectsWsIndexCache = new WeakMap();

function buildProjectsWorkspaceIndex(projectsMetaMap, homeNorm) {
  let byHome = projectsWsIndexCache.get(projectsMetaMap);
  if (byHome && byHome.has(homeNorm)) {
    return byHome.get(homeNorm);
  }

  const normalizedProjects = [];
  const pathOwnerCount = new Map();
  const allDistinctProjPaths = new Set();

  for (const proj of projectsMetaMap.values()) {
    if (!proj || !proj.id) continue;
    const rawList = Array.isArray(proj.workspacePaths) ? proj.workspacePaths : [];
    const seen = new Set();
    const normPaths = [];
    for (const rp of rawList) {
      const np = canonicalizeWorkspacePath(rp);
      if (!np || seen.has(np)) continue;
      seen.add(np);
      normPaths.push(np);
      allDistinctProjPaths.add(np);
      pathOwnerCount.set(np, (pathOwnerCount.get(np) || 0) + 1);
    }
    if (normPaths.length) {
      normalizedProjects.push({ proj, normPaths });
    }
  }

  // 识别宽泛父容器目录（如 ~/codebase、$HOME、/）：仅当它包含其他项目的子工作区目录时判定，允许精确等于该目录命中，禁止按子目录 startsWith 误抢其他子项目归属
  const broadContainerPaths = new Set();
  if (normalizedProjects.length) {
    const allPathsArr = Array.from(allDistinctProjPaths);
    for (const p of allPathsArr) {
      if ((homeNorm && p === homeNorm) || path.dirname(p) === p) {
        broadContainerPaths.add(p);
        continue;
      }
      const pOwnerIds = new Set();
      for (const np of normalizedProjects) {
        if (np.normPaths.includes(p)) pOwnerIds.add(np.proj.id);
      }
      const childOtherProjIds = new Set();
      for (const np of normalizedProjects) {
        if (pOwnerIds.size === 1 && pOwnerIds.has(np.proj.id)) continue;
        if (np.normPaths.some((other) => other !== p && other.startsWith(p + path.sep))) {
          childOtherProjIds.add(np.proj.id);
        }
      }
      if (childOtherProjIds.size >= 2) {
        broadContainerPaths.add(p);
      } else if (childOtherProjIds.size === 1) {
        let hasGitMarker = false;
        try { hasGitMarker = fs.existsSync(path.join(p, '.git')); } catch {}
        if (!hasGitMarker) broadContainerPaths.add(p);
      }
    }
  }

  const index = { normalizedProjects, pathOwnerCount, broadContainerPaths };
  if (!byHome) {
    byHome = new Map();
    projectsWsIndexCache.set(projectsMetaMap, byHome);
  }
  byHome.set(homeNorm, index);
  return index;
}

function matchWorkspaceToProjectId(traj, projectsMetaMap, options = {}) {
  if (!projectsMetaMap || typeof projectsMetaMap.values !== 'function') return '';
  const trajPaths = extractTrajectoryWorkspacePaths(traj);
  if (!trajPaths.length) return '';

  const homeRaw = String(options.homeDir || os.homedir() || '').trim();
  const homeNorm = homeRaw ? canonicalizeWorkspacePath(homeRaw) : '';
  const { normalizedProjects, pathOwnerCount, broadContainerPaths } = buildProjectsWorkspaceIndex(projectsMetaMap, homeNorm);
  if (!normalizedProjects.length) return '';

  let best = null;
  let bestTied = false;
  for (const { proj, normPaths } of normalizedProjects) {
    let exclusiveExactMaxLen = 0;
    let exclusiveSubMaxLen = 0;
    let exclusiveMatchCount = 0;
    let matchedProjPathsCount = 0;

    for (const pPath of normPaths) {
      const ownerCount = pathOwnerCount.get(pPath) || 1;
      const isBroad = broadContainerPaths.has(pPath);
      let exactHit = false;
      let subHit = false;
      for (const wsPath of trajPaths) {
        if (wsPath === pPath) {
          exactHit = true;
          break;
        }
        if (!isBroad && wsPath.startsWith(pPath + path.sep)) {
          subHit = true;
        }
      }
      if (!exactHit && !subHit) continue;
      matchedProjPathsCount += 1;
      if (ownerCount === 1) {
        exclusiveMatchCount += 1;
        if (exactHit) {
          if (pPath.length > exclusiveExactMaxLen) exclusiveExactMaxLen = pPath.length;
        } else if (pPath.length > exclusiveSubMaxLen) {
          exclusiveSubMaxLen = pPath.length;
        }
      }
    }

    // 必须至少命中一条专属工作区路径；仅命中跨项目共享目录时无法唯一确定归属，直接跳过
    if (exclusiveMatchCount === 0) continue;

    const candidate = {
      id: proj.id,
      exclusiveExactMaxLen,
      exclusiveSubMaxLen,
      exclusiveMatchCount,
      matchedProjPathsCount,
      overlapRatio: matchedProjPathsCount / normPaths.length
    };

    if (!best) {
      best = candidate;
      bestTied = false;
      continue;
    }
    const cmp =
      (candidate.exclusiveExactMaxLen - best.exclusiveExactMaxLen) ||
      (candidate.exclusiveSubMaxLen - best.exclusiveSubMaxLen) ||
      (candidate.exclusiveMatchCount - best.exclusiveMatchCount) ||
      (candidate.matchedProjPathsCount - best.matchedProjPathsCount) ||
      (candidate.overlapRatio - best.overlapRatio);
    if (cmp > 0) {
      best = candidate;
      bestTied = false;
    } else if (cmp === 0) {
      // 存在两个或以上结构特异性完全相同的候选项目时，不以修改时间或 ID 强行决胜，返回空值交由显式归属决定
      bestTied = true;
    }
  }

  return (best && !bestTied) ? best.id : '';
}

function loadProjectsMetaFromDisk(options = {}, cacheRef = null) {
  const explicitDir = String(options.configDir || process.env.AG_CONFIG_DIR || '').trim();
  let configDir = explicitDir;
  if (!configDir) {
    if (isCatalogTestEnv()) return { metaMap: new Map(), excludedIds: new Set(), archivedIds: new Set() };
    configDir = path.join(os.homedir(), '.gemini', 'config');
  }
  const projectsDir = path.join(configDir, 'projects');
  const nowMs = Date.now();
  if (
    cacheRef &&
    !options.bypassCache &&
    cacheRef.projectsDir === projectsDir &&
    cacheRef.data &&
    nowMs - cacheRef.fetchedAt < 10000
  ) {
    return cacheRef.data;
  }

  const metaMap = new Map();
  const excludedIds = new Set();
  const archivedIds = new Set();
  try {
    if (fs.existsSync(projectsDir)) {
      const files = fs.readdirSync(projectsDir).filter((f) => f.endsWith('.json'));
      for (const f of files) {
        const fp = path.join(projectsDir, f);
        const readRes = safeReadJsonSync(fp, null);
        const parsed = readRes?.ok ? readRes.data : null;
        if (!parsed || typeof parsed !== 'object') continue;
        const id = String(parsed.id || parsed.projectId || f.slice(0, -5)).trim();
        const name = String(parsed.name || id).trim();
        if (parsed.archived === true) {
          if (id) {
            excludedIds.add(id);
            archivedIds.add(id);
          }
          continue;
        }
        if (parsed.sidecar || name === 'swarm/swarm_board') {
          if (id) excludedIds.add(id);
          continue;
        }
        if (!id || !name) continue;
        const workspacePaths = [];
        const resources = Array.isArray(parsed.projectResources?.resources) ? parsed.projectResources.resources : [];
        for (const r of resources) {
          const uri = r?.gitFolder?.folderUri || r?.folderUri;
          const p = decodeFileUriToPath(uri);
          if (p) workspacePaths.push(p);
        }
        let mtimeMs = 0;
        try {
          mtimeMs = Number(fs.statSync(fp).mtimeMs) || 0;
        } catch {}
        metaMap.set(id, { id, name, primaryPath: workspacePaths[0] || '', workspacePaths, mtimeMs });
      }
    }
  } catch {}

  const resData = { metaMap, excludedIds, archivedIds };
  if (cacheRef) {
    cacheRef.projectsDir = projectsDir;
    cacheRef.fetchedAt = nowMs;
    cacheRef.data = resData;
  }
  return resData;
}

function withRaceTimeout(promise, ms, fallback = null) {
  let timer = null;
  return Promise.race([
    Promise.resolve(promise),
    new Promise((resolve) => {
      timer = setTimeout(() => resolve(fallback), ms);
    })
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

let cachedLocalApi = null;
let cachedLocalApiAt = 0;
let inflightLocalApiPromise = null;
const LOCAL_API_CACHE_TTL_MS = 15000;

function invalidateSharedLocalApi() {
  cachedLocalApi = null;
  cachedLocalApiAt = 0;
  inflightLocalApiPromise = null;
}

async function getSharedLocalApi() {
  const nowMs = Date.now();
  if (cachedLocalApi && (nowMs - cachedLocalApiAt < LOCAL_API_CACHE_TTL_MS)) {
    return cachedLocalApi;
  }
  if (!inflightLocalApiPromise) {
    inflightLocalApiPromise = (async () => {
      let connectFn;
      try {
        connectFn = require('../../../local-api').connect;
      } catch {
        return null;
      }
      const api = await withRaceTimeout(Promise.resolve().then(() => connectFn()).catch(() => null), 1200, null);
      if (api && typeof api.call === 'function') {
        cachedLocalApi = api;
        cachedLocalApiAt = Date.now();
        return api;
      }
      return null;
    })().finally(() => {
      inflightLocalApiPromise = null;
    });
  }
  return await inflightLocalApiPromise;
}

async function resolveLocalApi(options = {}) {
  const customConnect = options.localApiConnect || globalThis.__AG_REMOTE_TEST_API__;
  if (customConnect) {
    return typeof customConnect === 'function'
      ? await withRaceTimeout(Promise.resolve().then(() => customConnect()).catch(() => null), 1200, null)
      : customConnect;
  }
  if (isCatalogTestEnv()) return null;
  return await getSharedLocalApi();
}

function classifyLanguageServerRpcError(err, method = '') {
  const msg = String(err?.message || err || '').trim();
  const code = String(err?.code || '').toUpperCase();
  const isTimeoutOrNet = /timeout|timed?\s*out|abort|ECONNRESET|ETIMEDOUT|EPIPE|socket hang up/i.test(msg)
    || ['ETIMEDOUT', 'ECONNRESET', 'EPIPE', 'ABORT_ERR'].includes(code);
  if (isTimeoutOrNet) {
    return {
      ok: false,
      kind: 'timeout',
      confirmedNotExecuted: false,
      error: msg || `${method || 'RPC'} 调用超时`
    };
  }
  if (err?.confirmedNotExecuted === true) {
    return {
      ok: false,
      kind: 'confirmed_not_executed',
      confirmedNotExecuted: true,
      error: msg || `${method || 'RPC'} 已确认未执行`
    };
  }
  const httpMatch = msg.match(/^HTTP\s+(\d{3})\s*:\s*([\s\S]*)$/i);
  const httpStatus = Number(err?.status || err?.statusCode || (httpMatch ? httpMatch[1] : 0)) || 0;
  const rawBody = String(err?.responseText || (httpMatch ? httpMatch[2] : '') || '').trim();
  let parsedBody = (err?.rpcError && typeof err.rpcError === 'object') ? err.rpcError : null;
  if (!parsedBody && rawBody.startsWith('{') && rawBody.endsWith('}')) {
    try {
      const obj = JSON.parse(rawBody);
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        parsedBody = obj;
      }
    } catch {}
  }
  const structCode = String(parsedBody?.code || err?.connectCode || '').trim().toLowerCase();
  const structMessage = String(parsedBody?.message || '').trim().toLowerCase();
  const isGatewayErrorStatus = httpStatus === 502 || httpStatus === 503 || httpStatus === 504;
  const EXPLICIT_HTTP_REJECT_STATUSES = new Set([400, 404, 405, 409, 412, 422, 501]);
  const EXPLICIT_CONNECT_REJECT_CODES = new Set([
    'unimplemented',
    'invalid_argument',
    'not_found',
    'failed_precondition',
    'permission_denied',
    'unauthenticated'
  ]);
  const isExactVerifiedDeprecated = Boolean(
    parsedBody &&
    (!method || method === 'SendAllQueuedMessages') &&
    (structCode === 'unknown' || structCode === 'unimplemented') &&
    /^deprecated(?:\s*\(error\s+id:\s*[0-9a-f-]+\))?$/i.test(structMessage)
  );
  const isConfirmedRejected = Boolean(
    EXPLICIT_HTTP_REJECT_STATUSES.has(httpStatus) ||
    (!isGatewayErrorStatus && EXPLICIT_CONNECT_REJECT_CODES.has(structCode)) ||
    isExactVerifiedDeprecated
  );
  return {
    ok: false,
    kind: isConfirmedRejected ? 'confirmed_not_executed' : 'error_unknown',
    confirmedNotExecuted: isConfirmedRejected,
    error: msg || `${method || 'RPC'} 调用失败`
  };
}

function isConversationNotFoundError(errOrOutcome) {
  if (!errOrOutcome) return false;
  if (
    errOrOutcome.notFound === true ||
    errOrOutcome.cascadeNotFound === true ||
    errOrOutcome.conversationNotFound === true
  ) {
    return true;
  }
  const kind = String(errOrOutcome.kind || '').trim().toLowerCase();
  if (kind === 'timeout' || kind === 'unavailable' || kind === 'empty') return false;
  const rawMsg = String(
    errOrOutcome.error ||
    errOrOutcome.message ||
    (typeof errOrOutcome === 'string' ? errOrOutcome : '') ||
    ''
  ).trim();
  const rawBody = String(errOrOutcome.responseText || '').trim();
  const combined = rawBody ? `${rawMsg}\n${rawBody}` : rawMsg;
  if (!combined) return false;
  const low = combined.toLowerCase();
  if (
    low.includes('unimplemented') ||
    low.includes('unknown service') ||
    low.includes('unknown method') ||
    low.includes('method not found') ||
    low.includes('404 page not found') ||
    /\b(?:timeout|timed?\s*out|econnrefused|econnreset|etimedout|unavailable|unauthenticated|permission[_ -]?denied)\b/i.test(combined) ||
    /\bHTTP\s+(?:401|403|408|429|500|501|502|503|504)\b/i.test(combined)
  ) {
    return false;
  }
  const structCode = String(errOrOutcome.connectCode || errOrOutcome.rpcError?.code || '').trim().toLowerCase();
  if (structCode === 'not_found') return true;
  const jsonMatch = combined.match(/\{[\s\S]*\}/);
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[0]);
      const parsedCode = String(parsed?.code || '').trim().toLowerCase();
      if (parsedCode === 'not_found') return true;
      if (parsedCode && parsedCode !== 'unknown') return false;
    } catch {}
  }
  if (/(?:conversation|cascade|trajectory|session)\b[^.\n]{0,80}(?:not[_\s-]?found|does\s+not\s+exist|deleted)/i.test(combined)) {
    return true;
  }
  if (/\bnot[_\s-]?found\s*:\s*(?:trajectory|conversation|cascade|session)\b/i.test(combined)) {
    return true;
  }
  if (/(?:未找到|不存在|已删除|已移出)(?:目标|该)?(?:对话|会话)|(?:目标|该)?(?:对话|会话)(?:的)?(?:本地)?(?:记录|数据)?(?:不存在|已删除|未找到|已移出)/.test(combined)) {
    return true;
  }
  return false;
}

async function runRpcCallDetailed(invoker, method, body, timeoutMs = 4500) {
  const TIMEOUT_SENTINEL = Symbol('rpc_timeout');
  let timer = null;
  try {
    const res = await Promise.race([
      Promise.resolve().then(() => invoker(method, body)),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(TIMEOUT_SENTINEL), Math.max(50, Number(timeoutMs) || 4500));
      })
    ]);
    if (res === TIMEOUT_SENTINEL) {
      return { ok: false, kind: 'timeout', confirmedNotExecuted: false, error: `${method} 响应超时，结果未知` };
    }
    if (res === null || res === false) {
      return { ok: false, kind: 'empty', confirmedNotExecuted: false, error: `${method} 返回空结果，状态未知` };
    }
    return { ok: true, kind: 'ok', result: res };
  } catch (err) {
    return classifyLanguageServerRpcError(err, method);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function callLocalLanguageServerDetailed(method, body, timeoutMs = 1500, options = {}) {
  const isCustom = Boolean(options.localApiConnect || globalThis.__AG_REMOTE_TEST_API__);
  const api = await resolveLocalApi(options);
  if (!api || typeof api.call !== 'function') {
    return { ok: false, kind: 'unavailable', confirmedNotExecuted: true, error: 'LanguageServer 未连接' };
  }
  const firstOutcome = await runRpcCallDetailed((m, b) => api.call(m, b), method, body, timeoutMs);
  if (firstOutcome.ok || isCustom || options?.idempotent !== true || firstOutcome.kind !== 'error_unknown') {
    return firstOutcome;
  }
  invalidateSharedLocalApi();
  const retryApi = await getSharedLocalApi();
  if (!retryApi || typeof retryApi.call !== 'function') {
    return firstOutcome;
  }
  return await runRpcCallDetailed((m, b) => retryApi.call(m, b), method, body, timeoutMs);
}

async function callLocalLanguageServer(method, body, timeoutMs = 1500, options = {}) {
  const isCustom = Boolean(options.localApiConnect || globalThis.__AG_REMOTE_TEST_API__);
  const api = await resolveLocalApi(options);
  if (!api || typeof api.call !== 'function') return null;
  if (isCustom) {
    return await withRaceTimeout(
      Promise.resolve().then(() => api.call(method, body)).catch(() => null),
      timeoutMs,
      null
    );
  }
  try {
    return await withRaceTimeout(
      Promise.resolve().then(() => api.call(method, body)),
      timeoutMs,
      null
    );
  } catch {
    invalidateSharedLocalApi();
    const retryApi = await getSharedLocalApi();
    if (!retryApi || typeof retryApi.call !== 'function') return null;
    return await withRaceTimeout(
      Promise.resolve().then(() => retryApi.call(method, body)).catch(() => null),
      timeoutMs,
      null
    );
  }
}

function inspectSubagentRecord(cid, traj, snapConv, knownSubIds = null, knownRoots = null) {
  const id = String(cid || '').trim();
  const meta = traj?.trajectoryMetadata || {};
  const rawRoot = String(
    meta.rootConversationId ||
    meta.parentConversationId ||
    traj?.parentConversationId ||
    snapConv?.rootConversationId ||
    snapConv?.parentConversationId ||
    (knownRoots?.get ? knownRoots.get(id) : '') ||
    ''
  ).trim();
  const rootId = (rawRoot && rawRoot !== id) ? rawRoot : '';
  const isSub = Boolean(
    knownSubIds?.has?.(id) ||
    rootId ||
    meta.parentConversationId ||
    traj?.parentConversationId ||
    meta.isSubagent ||
    traj?.isSubagent ||
    snapConv?.parentConversationId ||
    snapConv?.isSubagent
  );
  return { isSub, rootId };
}

function isSideQuestionTrajectory(traj, snapConv = null) {
  const tt = traj?.trajectoryType;
  if (tt === 'CORTEX_TRAJECTORY_TYPE_SIDE_QUESTION' || tt === 22) return true;
  if (snapConv && (snapConv.isSideQuestion === true || snapConv.trajectoryType === 'CORTEX_TRAJECTORY_TYPE_SIDE_QUESTION')) return true;
  return false;
}

function isInternalHiddenTrajectory(traj) {
  const tt = traj?.trajectoryType;
  return Boolean(
    tt === 'CORTEX_TRAJECTORY_TYPE_COMMIT_MESSAGE_GENERATION' ||
    tt === 23 ||
    traj?.trajectoryMetadata?.isBattleModeFork === true
  );
}

function isAuthoritativeTrajectoryResponse(trajRes) {
  if (!trajRes || typeof trajRes !== 'object' || Array.isArray(trajRes)) return false;
  if (trajRes.ok === false || trajRes.error || trajRes.failed === true) return false;
  if (trajRes.stale === true || trajRes.fromCache === true || trajRes.cached === true) return false;
  if (trajRes.partial === true || trajRes.truncated === true || trajRes.hasMore === true) return false;
  if (trajRes.filtered === true || trajRes.projectId) return false;
  if (trajRes.nextPageToken || trajRes.nextCursor || trajRes.cursor || Number(trajRes.offset || 0) > 0) return false;
  const summaries = trajRes.trajectorySummaries || trajRes.trajectories || null;
  if (!summaries || typeof summaries !== 'object' || Array.isArray(summaries)) return false;
  if (trajRes.total !== undefined && Number(trajRes.total) > Object.keys(summaries).length) return false;
  return Object.keys(summaries).length > 0;
}

function isOrderableProjectId(rawId) {
  const id = String(rawId || '').trim();
  if (!id || id === 'ungrouped' || id === 'swarm/swarm_board' || INTERNAL_EMPTY_PROJECT_IDS.has(id) || isSyntheticProjectId(id)) {
    return false;
  }
  return true;
}

function createSessionCatalogStore() {
  const registryByDir = new Map();
  const projectsCache = { projectsDir: '', fetchedAt: 0, data: null };
  const trajCache = { at: 0, data: null, hasRunning: false };
  let trajInflightPromise = null;
  const MAX_PROJECT_ORDER_REQUEST = 5000;

  function persistCatalogStore(store, nowMs = Date.now(), conversationsOverride = null) {
    const convList = Array.isArray(conversationsOverride)
      ? conversationsOverride
      : Array.from(store.map.values());
    const payload = {
      version: 2,
      updatedAt: nowMs,
      projectOrderInitialized: Boolean(store.projectOrderInitialized),
      rpcTrajSeeded: Boolean(store.rpcTrajSeeded),
      rpcListSeeded: Boolean(store.rpcListSeeded),
      projectOrder: Array.isArray(store.projectOrder) ? store.projectOrder : [],
      projectNames: store.projectNames instanceof Map ? Object.fromEntries(store.projectNames) : {},
      subagentIds: Array.from(store.subagentIds).sort(),
      subagentRoots: Object.fromEntries(store.subagentRoots),
      subagentStates: Object.fromEntries(store.subagentStates),
      subagentsByRoot: store.subagentsByRoot instanceof Map ? Object.fromEntries(store.subagentsByRoot) : {},
      sideQuestionIds: Array.from(store.sideQuestionIds || []).sort(),
      sideQuestionParents: store.sideQuestionParents instanceof Map ? Object.fromEntries(store.sideQuestionParents) : {},
      sideQuestionsByParent: store.sideQuestionsByParent instanceof Map ? Object.fromEntries(store.sideQuestionsByParent) : {},
      conversations: convList
    };
    return safeWriteJsonSync(store.filePath, payload);
  }

  function getStickyStoreForDir(stateDir) {
    const dir = String(stateDir || getStateDir());
    let entry = registryByDir.get(dir);
    if (!entry) {
      const filePath = path.join(dir, SESSION_CATALOG_FILE_NAME);
      const savedRes = safeReadJsonSync(filePath, null);
      const saved = savedRes?.ok ? savedRes.data : null;
      const map = new Map();
      const projectOrder = [];
      const seenProjOrder = new Set();
      const hasSavedOrderArray = Array.isArray(saved?.projectOrder);
      if (hasSavedOrderArray) {
        for (const rawPid of saved.projectOrder) {
          const pid = String(rawPid || '').trim();
          if (isOrderableProjectId(pid) && !seenProjOrder.has(pid)) {
            seenProjOrder.add(pid);
            projectOrder.push(pid);
          }
        }
      }
      const projectNames = new Map();
      if (saved?.projectNames && typeof saved.projectNames === 'object' && !Array.isArray(saved.projectNames)) {
        for (const [k, v] of Object.entries(saved.projectNames)) {
          const pid = String(k || '').trim();
          const nm = String(v || '').trim();
          if (isOrderableProjectId(pid) && nm) projectNames.set(pid, nm);
        }
      }
      const projectOrderInitialized = saved?.projectOrderInitialized !== undefined
        ? Boolean(saved.projectOrderInitialized)
        : (hasSavedOrderArray && projectOrder.length > 0);
      const rpcTrajSeeded = saved?.rpcTrajSeeded !== undefined
        ? Boolean(saved.rpcTrajSeeded)
        : projectOrderInitialized;
      const rpcListSeeded = saved?.rpcListSeeded !== undefined
        ? Boolean(saved.rpcListSeeded)
        : projectOrderInitialized;
      const subagentIds = new Set(Array.isArray(saved?.subagentIds) ? saved.subagentIds.map((x) => String(x || '').trim()).filter(Boolean) : []);
      const subagentRoots = new Map();
      if (saved?.subagentRoots && typeof saved.subagentRoots === 'object') {
        for (const [k, v] of Object.entries(saved.subagentRoots)) {
          if (k && v) subagentRoots.set(String(k), String(v));
        }
      }
      const subagentStates = new Map();
      if (saved?.subagentStates && typeof saved.subagentStates === 'object') {
        for (const [k, v] of Object.entries(saved.subagentStates)) {
          if (k && v && typeof v === 'object' && v.rootId && (v.status === 'waiting' || v.status === 'running')) {
            subagentStates.set(String(k), {
              rootId: String(v.rootId),
              status: String(v.status),
              updatedAt: Number(v.updatedAt) || 0
            });
          }
        }
      }
      const subagentsByRoot = new Map();
      if (saved?.subagentsByRoot && typeof saved.subagentsByRoot === 'object') {
        for (const [rid, arr] of Object.entries(saved.subagentsByRoot)) {
          if (!rid || !Array.isArray(arr) || !arr.length) continue;
          const clean = arr.filter((sa) => sa && sa.id).slice(0, 50).map((sa) => {
            const sid = String(sa.id);
            subagentIds.add(sid);
            subagentRoots.set(sid, String(rid));
            return { ...sa, id: sid, rootId: String(rid) };
          });
          if (clean.length) subagentsByRoot.set(String(rid), clean);
        }
      }
      const sideQuestionIds = new Set(Array.isArray(saved?.sideQuestionIds) ? saved.sideQuestionIds.map((x) => String(x || '').trim()).filter(Boolean) : []);
      const sideQuestionParents = new Map();
      if (saved?.sideQuestionParents && typeof saved.sideQuestionParents === 'object') {
        for (const [k, v] of Object.entries(saved.sideQuestionParents)) {
          if (k && v) sideQuestionParents.set(String(k), String(v));
        }
      }
      const sideQuestionsByParent = new Map();
      if (saved?.sideQuestionsByParent && typeof saved.sideQuestionsByParent === 'object') {
        for (const [pid, arr] of Object.entries(saved.sideQuestionsByParent)) {
          if (!pid || !Array.isArray(arr) || !arr.length) continue;
          const clean = arr.filter((sq) => sq && sq.id).map((sq) => {
            const sid = String(sq.id);
            sideQuestionIds.add(sid);
            sideQuestionParents.set(sid, String(pid));
            return {
              ...sq,
              id: sid,
              parentId: String(pid),
              lastViewedAt: Number(sq.lastViewedAt) || 0,
              unread: Boolean(sq.unread)
            };
          });
          if (clean.length) sideQuestionsByParent.set(String(pid), clean);
        }
      }
      const rawItems = Array.isArray(saved?.conversations) ? saved.conversations : [];
      for (const item of rawItems) {
        if (!item || typeof item !== 'object' || !item.id) continue;
        const cid = String(item.id);
        if (sideQuestionIds.has(cid) || isSideQuestionTrajectory(item, item)) {
          sideQuestionIds.add(cid);
          continue;
        }
        const subInfo = inspectSubagentRecord(cid, null, item, subagentIds, subagentRoots);
        if (subInfo.isSub) {
          subagentIds.add(cid);
          if (subInfo.rootId) subagentRoots.set(cid, subInfo.rootId);
          continue;
        }
        const savedStatus = (CREDIBLE_STATUS_VALUES.has(item.status) || item.status === 'unknown') ? item.status : 'unknown';
        const savedPhase = (savedStatus === 'running' && RUNNING_PHASE_VALUES.has(item.runningPhase)) ? item.runningPhase : '';
        map.set(cid, {
          ...item,
          id: cid,
          manualUnread: Boolean(item.manualUnread),
          status: savedStatus,
          runningPhase: savedPhase,
          statusLabel: statusToLabel(savedStatus, savedPhase)
        });
      }
      entry = {
        dir,
        filePath,
        map,
        projectOrder,
        projectNames,
        projectOrderInitialized,
        rpcTrajSeeded,
        rpcListSeeded,
        nextOrderOpSeq: 0,
        lastManualOrderSeq: 0,
        createdSeqByPid: new Map(),
        subagentIds,
        subagentRoots,
        subagentStates,
        subagentsByRoot,
        sideQuestionIds,
        sideQuestionParents,
        sideQuestionsByParent,
        handoffGraceUntil: new Map(),
        reconcileAt: 0,
        reconcileUnsupportedUntil: 0,
        reconcileInflight: null,
        reconcileListById: null,
        reconcileBackoffUntil: new Map(),
        lastSig: '',
        lastActiveSessionId: '',
        lastAuthoritativeTrajAt: 0,
        catalogRevision: ''
      };
      registryByDir.set(dir, entry);
    }
    return entry;
  }

  function summarizeSideQuestionsAttention(sqList) {
    const list = Array.isArray(sqList) ? sqList : [];
    let hasWaitingSideQuestion = false;
    let hasRunningSideQuestion = false;
    let hasErrorSideQuestion = false;
    let hasUnreadSideQuestion = false;
    let sideQuestionUnreadCount = 0;
    let latestWaiting = null;
    let latestRunning = null;
    let latestError = null;
    let latestUnread = null;
    const pickLatest = (cur, cand) => {
      if (!cand) return cur;
      if (!cur) return cand;
      return (Number(cand.updatedAt) || 0) >= (Number(cur.updatedAt) || 0) ? cand : cur;
    };
    for (const sq of list) {
      if (!sq) continue;
      if (sq.status === 'waiting') {
        hasWaitingSideQuestion = true;
        hasRunningSideQuestion = true;
        latestWaiting = pickLatest(latestWaiting, sq);
      } else if (sq.status === 'running') {
        hasRunningSideQuestion = true;
        latestRunning = pickLatest(latestRunning, sq);
      } else if (sq.status === 'error' && sq.unread !== false) {
        hasErrorSideQuestion = true;
        latestError = pickLatest(latestError, sq);
      } else if (sq.status === 'idle' && sq.unread === true) {
        hasUnreadSideQuestion = true;
        sideQuestionUnreadCount += 1;
        latestUnread = pickLatest(latestUnread, sq);
      }
    }
    let sideQuestionAttentionState = '';
    let chosen = null;
    if (hasWaitingSideQuestion) {
      sideQuestionAttentionState = 'waiting';
      chosen = latestWaiting;
    } else if (hasRunningSideQuestion) {
      sideQuestionAttentionState = 'running';
      chosen = latestRunning;
    } else if (hasErrorSideQuestion) {
      sideQuestionAttentionState = 'error';
      chosen = latestError;
    } else if (hasUnreadSideQuestion) {
      sideQuestionAttentionState = 'unread';
      chosen = latestUnread;
    }
    return {
      hasWaitingSideQuestion,
      hasRunningSideQuestion,
      hasErrorSideQuestion,
      hasUnreadSideQuestion,
      sideQuestionUnreadCount,
      sideQuestionAttentionState,
      sideQuestionAttentionId: chosen?.id ? String(chosen.id) : '',
      sideQuestionAttentionTitle: chosen?.title ? String(chosen.title).trim().slice(0, 48) : ''
    };
  }

  function buildActiveCatalogItems(store, activeSessionId = '', snapConvMap = null) {
    const items = [];
    let archivedCount = 0;
    for (const c of store.map.values()) {
      if (store.subagentIds.has(c.id) || store.sideQuestionIds?.has(c.id)) continue;
      if (c.archived) {
        archivedCount += 1;
        continue;
      }
      const isActive = Boolean((activeSessionId && c.id === activeSessionId) || snapConvMap?.get(c.id)?.active);
      const itemStatus = (CREDIBLE_STATUS_VALUES.has(c.status) || c.status === 'unknown') ? c.status : 'unknown';
      const itemPhase = (itemStatus === 'running' && RUNNING_PHASE_VALUES.has(c.runningPhase)) ? c.runningPhase : '';
      const activeBgTaskTitle = itemPhase === 'background' ? String(c.activeBgTaskTitle || '').trim().slice(0, 100) : '';
      const manualUnread = Boolean(c.manualUnread);
      const unread = Boolean(manualUnread || (!isActive && c.updatedAt > 0 && (c.updatedAt > (Number(c.lastViewedAt) || 0))));
      const completedUnread = Boolean(unread && itemStatus === 'idle');
      const sqList = store.sideQuestionsByParent?.get(c.id) || [];
      const sideQuestionCount = sqList.length;
      const sqSummary = summarizeSideQuestionsAttention(sqList);
      items.push({
        id: c.id,
        title: c.title,
        active: isActive,
        projectId: c.projectId || 'ungrouped',
        projectName: c.projectName || '未归属项目',
        status: itemStatus,
        ...(itemPhase ? { runningPhase: itemPhase } : {}),
        ...(activeBgTaskTitle ? { activeBgTaskTitle } : {}),
        statusLabel: statusToLabel(itemStatus, itemPhase),
        unread,
        completedUnread,
        manualUnread,
        pinned: Boolean(c.pinned),
        updatedAt: c.updatedAt,
        ...(Number(c.stepCount) > 0 ? { stepCount: Number(c.stepCount) } : {}),
        ...(sideQuestionCount > 0 ? {
          sideQuestionCount,
          hasRunningSideQuestion: sqSummary.hasRunningSideQuestion,
          ...(sqSummary.hasWaitingSideQuestion ? { hasWaitingSideQuestion: true } : {}),
          ...(sqSummary.hasErrorSideQuestion ? { hasErrorSideQuestion: true } : {}),
          ...(sqSummary.hasUnreadSideQuestion ? { hasUnreadSideQuestion: true } : {}),
          ...(sqSummary.sideQuestionUnreadCount > 0 ? { sideQuestionUnreadCount: sqSummary.sideQuestionUnreadCount } : {}),
          ...(sqSummary.sideQuestionAttentionState ? {
            sideQuestionAttentionState: sqSummary.sideQuestionAttentionState,
            sideQuestionAttentionId: sqSummary.sideQuestionAttentionId,
            ...(sqSummary.sideQuestionAttentionTitle ? { sideQuestionAttentionTitle: sqSummary.sideQuestionAttentionTitle } : {})
          } : {})
        } : {})
      });
    }
    items.sort((a, b) => (Number(b.pinned) - Number(a.pinned)) || (b.updatedAt - a.updatedAt) || a.id.localeCompare(b.id));
    const projOrderKey = Array.isArray(store.projectOrder) ? store.projectOrder.join(',') : '';
    const sqRevDigest = Array.from(store.sideQuestionsByParent?.entries?.() || [])
      .map(([pid, arr]) => `${pid}:${(arr || []).map((x) => `${x.id}=${x.status}:${x.unread ? 1 : 0}:${x.updatedAt || 0}:${x.title}`).join(',')}`)
      .sort()
      .join(';');
    const revPayload = items
      .map((c) => `${c.id}\t${c.title}\t${c.projectId}\t${c.status}\t${c.runningPhase || ''}\t${c.unread ? 1 : 0}\t${c.manualUnread ? 1 : 0}\t${c.pinned ? 1 : 0}\t${c.updatedAt}`)
      .join('\n') + `|s:${store.subagentIds.size}|a:${archivedCount}|po:${projOrderKey}|sq:${sqRevDigest}`;
    const catalogRevision = crypto.createHash('sha1').update(revPayload).digest('hex').slice(0, 16);
    return { items, catalogRevision };
  }

  async function fetchTrajectories(options = {}) {
    const customConnect = options.localApiConnect || globalThis.__AG_REMOTE_TEST_API__;
    const nowMs = Date.now();
    const defaultTtlMs = trajCache.hasRunning ? 3000 : 10000;
    const effectiveTtlMs = Number(options.trajCacheTtlMs) >= 0 ? Number(options.trajCacheTtlMs) : defaultTtlMs;
    if (!customConnect && !options.bypassCache && !options.bypassCatalogCache && trajCache.data && nowMs - trajCache.at < effectiveTtlMs) {
      return { ...trajCache.data, fromCache: true };
    }
    if (!customConnect && !options.bypassCache && !options.bypassCatalogCache && trajInflightPromise) {
      return await trajInflightPromise;
    }

    const runFetchJob = async () => {
      try {
        const api = await resolveLocalApi(options);
        if (!api || typeof api.call !== 'function') return null;
        const runBatch = async (client, allowThrow) => {
          let trajFailed = false;
          const [trajRes, listProjRes] = await Promise.all([
            withRaceTimeout(
              Promise.resolve()
                .then(() => client.call('GetAllCascadeTrajectories', {}))
                .catch((err) => {
                  trajFailed = true;
                  if (allowThrow) throw err;
                  return null;
                }),
              1500,
              null
            ),
            withRaceTimeout(Promise.resolve().then(() => client.call('ListProjects', {})).catch(() => null), 1000, null)
          ]);
          return { trajRes, listProjRes, trajFailed };
        };
        let batch = await runBatch(api, !customConnect).catch(() => null);
        if ((!batch || batch.trajFailed) && !customConnect) {
          invalidateSharedLocalApi();
          const retryApi = await resolveLocalApi(options);
          if (retryApi && typeof retryApi.call === 'function') {
            batch = await runBatch(retryApi, false).catch(() => null);
          }
        }
        const trajRes = batch?.trajRes || null;
        const listProjRes = batch?.listProjRes || null;
        const trajSucceeded = Boolean(
          trajRes &&
          typeof trajRes === 'object' &&
          !Array.isArray(trajRes) &&
          trajRes.ok !== false &&
          !trajRes.error &&
          trajRes.failed !== true
        );
        const hasSummaries = Boolean(
          trajSucceeded &&
          trajRes.trajectorySummaries &&
          typeof trajRes.trajectorySummaries === 'object' &&
          !Array.isArray(trajRes.trajectorySummaries)
        );
        const hasListProjects = Boolean(listProjRes && Array.isArray(listProjRes.projectIds));
        const fetchedAt = Date.now();
        const trajAuthoritative = Boolean(hasSummaries && isAuthoritativeTrajectoryResponse(trajRes));
        const summariesObj = hasSummaries ? trajRes.trajectorySummaries : {};
        const data = {
          trajOk: hasSummaries,
          listOk: hasListProjects,
          authoritative: trajAuthoritative,
          fromCache: false,
          fetchedAt,
          summaries: summariesObj,
          projectIds: hasListProjects ? listProjRes.projectIds : []
        };
        if (!customConnect && hasSummaries && hasListProjects) {
          trajCache.at = fetchedAt;
          trajCache.data = data;
          trajCache.hasRunning = Object.values(summariesObj).some(
            (s) => s && String(s.status || '').trim() === 'CASCADE_RUN_STATUS_RUNNING'
          );
        }
        return data;
      } catch {
        return null;
      }
    };

    if (!customConnect && !options.bypassCache && !options.bypassCatalogCache) {
      const p = runFetchJob().finally(() => {
        if (trajInflightPromise === p) trajInflightPromise = null;
      });
      trajInflightPromise = p;
      return await p;
    }
    return await runFetchJob();
  }

  const waitingProbeCache = new Map();
  const waitingProbeInflight = new Map();
  const waitingProbeGen = new Map();
  const trackedActiveBgTasks = new Map();
  let waitingProbeGlobalEpoch = 0;
  let waitingProbeCursor = 0;
  const MAX_WAITING_PROBE_CACHE = 200;
  const MAX_WAITING_PROBE_BATCH = 12;
  const MAX_IDLE_PROBE_PER_BATCH = 4;
  const MAX_WAITING_PROBE_CONCURRENCY = 2;
  let waitingProbeActiveCount = 0;
  const waitingProbeWaitQueue = [];

  const runWithWaitingProbeSlot = (fn) => new Promise((resolve, reject) => {
    const start = () => {
      waitingProbeActiveCount += 1;
      Promise.resolve()
        .then(fn)
        .then(
          (val) => {
            waitingProbeActiveCount -= 1;
            if (waitingProbeWaitQueue.length > 0) {
              const next = waitingProbeWaitQueue.shift();
              next();
            }
            resolve(val);
          },
          (err) => {
            waitingProbeActiveCount -= 1;
            if (waitingProbeWaitQueue.length > 0) {
              const next = waitingProbeWaitQueue.shift();
              next();
            }
            reject(err);
          }
        );
    };
    if (waitingProbeActiveCount < MAX_WAITING_PROBE_CONCURRENCY) {
      start();
    } else {
      waitingProbeWaitQueue.push(start);
    }
  });

  function invalidateWaitingProbe(cascadeId) {
    const cid = String(cascadeId || '').trim();
    if (!cid) {
      waitingProbeGlobalEpoch += 1;
      waitingProbeCache.clear();
      waitingProbeInflight.clear();
      trackedActiveBgTasks.clear();
      return;
    }
    waitingProbeGen.set(cid, (waitingProbeGen.get(cid) || 0) + 1);
    waitingProbeCache.delete(cid);
    waitingProbeInflight.delete(cid);
    trackedActiveBgTasks.delete(cid);
  }

  async function probeTrajectoriesTailState(summaries, options = {}) {
    const waitingIds = new Set();
    const bgRunningMap = new Map();
    const postHookIds = new Set();
    const handoffIds = new Set();
    const emptyResult = () => ({ waitingIds, bgRunningMap, postHookIds, handoffIds });
    if (!summaries || typeof summaries !== 'object') return emptyResult();

    const nowMs = Number(options.nowMs) > 0 ? Number(options.nowMs) : Date.now();
    const store = options.store || null;
    const bgProbeRecentWindowMs = Number(options.bgProbeRecentWindowMs) > 0
      ? Number(options.bgProbeRecentWindowMs)
      : (5 * 60 * 1000);
    const bgActiveProbeTtlMs = Number(options.bgActiveProbeTtlMs) >= 0
      ? Number(options.bgActiveProbeTtlMs)
      : 3500;
    const postHookReprobeTtlMs = Number(options.postHookReprobeTtlMs) >= 0
      ? Number(options.postHookReprobeTtlMs)
      : 1500;
    const postHookDelayMs = Number(options.postHookDelayMs) >= 0
      ? Number(options.postHookDelayMs)
      : 2000;
    const maxProbeBatch = Number(options.maxProbeBatch) > 0
      ? Math.max(1, Math.floor(Number(options.maxProbeBatch)))
      : MAX_WAITING_PROBE_BATCH;
    const TAIL_PROBE_WINDOW = 16;

    const applyProbeOutcome = (cid, outcome) => {
      if (!outcome || typeof outcome !== 'object') return;
      if (outcome.hasWaitingStep) waitingIds.add(cid);
      if (outcome.hasActiveBgTask) {
        bgRunningMap.set(cid, { title: String(outcome.activeBgTaskTitle || '').trim().slice(0, 100) });
      }
      if (outcome.isPostHookRunning) postHookIds.add(cid);
      if (outcome.hasRecentSubagentHandoff) handoffIds.add(cid);
    };

    const buildStaleFallback = (cid, cached) => {
      const trackedMap = trackedActiveBgTasks.get(cid);
      const firstTracked = trackedMap && trackedMap.size > 0 ? trackedMap.values().next().value : null;
      if (!cached && !firstTracked) return null;
      const base = cached ? { ...cached } : {};
      if (firstTracked && !base.hasActiveBgTask) {
        base.hasActiveBgTask = true;
        base.activeBgTaskTitle = String(firstTracked.title || '').trim().slice(0, 100);
      }
      if (base.hasWaitingStep || base.hasActiveBgTask || base.isPostHookRunning || base.hasRecentSubagentHandoff) {
        return base;
      }
      return null;
    };

    for (const trackedCid of Array.from(trackedActiveBgTasks.keys())) {
      const sum = summaries[trackedCid];
      if (!sum || sum.annotations?.archived === true) {
        trackedActiveBgTasks.delete(trackedCid);
      }
    }

    const candidates = [];
    for (const [cid, t] of Object.entries(summaries)) {
      if (!cid || !t || typeof t !== 'object') continue;
      if (t.annotations?.archived === true) continue;
      const rawStatus = String(t.status || '').trim();
      const isRawRunning = rawStatus === 'CASCADE_RUN_STATUS_RUNNING';
      const isRawIdle = CREDIBLE_TRAJ_IDLE_STATUSES.has(rawStatus);
      const stepCount = Math.max(0, Number(t.stepCount) || 0);
      const modMs = parseIsoTimestampMs(t.lastModifiedTime);
      const trackedMap = trackedActiveBgTasks.get(cid);
      const hasTrackedBg = Boolean(trackedMap && trackedMap.size > 0);

      let priority = -1;
      if (isRawRunning) {
        priority = 0;
      } else if (isRawIdle && stepCount > 0) {
        if (isSideQuestionTrajectory(t, null) || isInternalHiddenTrajectory(t)) continue;
        const subCheck = inspectSubagentRecord(cid, t, null, store?.subagentIds, store?.subagentRoots);
        if (subCheck.isSub) continue;
        const prevItem = store?.map?.get?.(cid) || null;
        if (
          hasTrackedBg ||
          prevItem?.status === 'running' ||
          prevItem?.runningPhase === 'background' ||
          prevItem?.runningPhase === 'handoff'
        ) {
          priority = 1;
        } else if (modMs > 0 && (nowMs - modMs) <= bgProbeRecentWindowMs) {
          priority = 2;
        }
      }
      if (priority < 0) continue;

      const sig = `${String(t.trajectoryId || cid)}|${rawStatus}|${stepCount}|${String(t.lastModifiedTime || '')}`;
      const cached = waitingProbeCache.get(cid);
      if (!options.bypassCache && cached && cached.sig === sig) {
        const cacheAgeMs = Math.max(0, nowMs - (Number(cached.at) || 0));
        const inNegBackoff = Boolean(cached.negUntil && nowMs < cached.negUntil);
        const bgNeedsRefresh = Boolean((cached.hasActiveBgTask || hasTrackedBg) && cacheAgeMs >= bgActiveProbeTtlMs);
        const hookNeedsRefresh = Boolean(cached.pendingPostHookCheck && cacheAgeMs >= postHookReprobeTtlMs);
        const handoffNeedsRefresh = Boolean(cached.hasRecentSubagentHandoff && cacheAgeMs >= bgActiveProbeTtlMs);
        if (inNegBackoff || (!bgNeedsRefresh && !hookNeedsRefresh && !handoffNeedsRefresh)) {
          applyProbeOutcome(cid, cached);
          continue;
        }
      }
      candidates.push({
        cid,
        rawStatus,
        stepCount,
        sig,
        priority,
        modMs,
        isSideQuestion: isSideQuestionTrajectory(t, null),
        staleFallback: buildStaleFallback(cid, cached)
      });
    }
    if (!candidates.length) return emptyResult();

    const applyAllStaleFallbacks = (list) => {
      for (const item of list) {
        if (item.staleFallback) applyProbeOutcome(item.cid, item.staleFallback);
      }
    };

    const customConnect = options.localApiConnect || globalThis.__AG_REMOTE_TEST_API__;
    if (!customConnect && isCatalogTestEnv()) {
      applyAllStaleFallbacks(candidates);
      return emptyResult();
    }
    let api = null;
    try {
      api = await resolveLocalApi(options);
    } catch {
      applyAllStaleFallbacks(candidates);
      return emptyResult();
    }
    if (!api || typeof api.call !== 'function') {
      applyAllStaleFallbacks(candidates);
      return emptyResult();
    }

    candidates.sort((a, b) => (a.priority - b.priority) || (b.modMs - a.modMs) || a.cid.localeCompare(b.cid));
    const probeTimeoutMs = Number(options.waitingProbeTimeoutMs) > 0 ? Number(options.waitingProbeTimeoutMs) : 1000;
    const total = candidates.length;
    const batchSize = Math.min(maxProbeBatch, total);
    const startIdx = waitingProbeCursor % total;
    const batch = [];
    const selectedCids = new Set();
    let idlePickedCount = 0;
    let scannedCount = 0;
    for (let i = 0; i < total && batch.length < batchSize; i++) {
      const picked = candidates[(startIdx + i) % total];
      scannedCount = i + 1;
      if (picked.priority >= 1) {
        if (idlePickedCount >= MAX_IDLE_PROBE_PER_BATCH) continue;
        idlePickedCount += 1;
      }
      batch.push(picked);
      selectedCids.add(picked.cid);
    }
    waitingProbeCursor = (startIdx + scannedCount) % total;

    // 刷新期间未进入本轮 batch 的候选会话，保留其既有后台/等待运行信号，避免轮询抖动闪回空闲
    for (const item of candidates) {
      if (!selectedCids.has(item.cid) && item.staleFallback) {
        applyProbeOutcome(item.cid, item.staleFallback);
      }
    }

    const probeOne = (item) => {
      const curEpoch = waitingProbeGlobalEpoch;
      const curGen = waitingProbeGen.get(item.cid) || 0;
      const existing = waitingProbeInflight.get(item.cid);
      if (existing && existing.sig === item.sig && existing.epoch === curEpoch && existing.gen === curGen) {
        return withRaceTimeout(existing.promise, probeTimeoutMs, null);
      }
      const myGen = curGen + 1;
      waitingProbeGen.set(item.cid, myGen);
      const underlying = runWithWaitingProbeSlot(async () => {
        try {
          if (waitingProbeGlobalEpoch !== curEpoch || waitingProbeGen.get(item.cid) !== myGen) {
            return null;
          }
          let tailSteps = null;
          let tailOffset = 0;
          if (item.stepCount > 0) {
            const stepOffset = Math.max(0, item.stepCount - TAIL_PROBE_WINDOW);
            const res = await Promise.resolve().then(() => api.call('GetCascadeTrajectorySteps', {
              cascadeId: item.cid,
              stepOffset,
              trajectoryVerbosity: 3
            })).catch(() => null);
            if (Array.isArray(res?.steps)) {
              tailSteps = res.steps;
              tailOffset = stepOffset;
            }
          }
          if (!tailSteps && item.stepCount === 0 && item.rawStatus === 'CASCADE_RUN_STATUS_RUNNING') {
            if (waitingProbeGlobalEpoch !== curEpoch || waitingProbeGen.get(item.cid) !== myGen) {
              return null;
            }
            const res = await Promise.resolve().then(() => api.call('GetCascadeTrajectory', {
              cascadeId: item.cid,
              trajectoryVerbosity: 3
            })).catch(() => null);
            const stepsArr = Array.isArray(res?.trajectory?.steps) ? res.trajectory.steps : null;
            if (stepsArr) {
              tailOffset = Math.max(0, stepsArr.length - TAIL_PROBE_WINDOW);
              tailSteps = stepsArr.slice(tailOffset);
            } else {
              // cloudproxy 云端会话 GetCascadeTrajectory 返回 501，回退 GetCascadeTrajectorySteps(stepOffset: 0) 探测尾步
              const fbSteps = [];
              let fbOff = 0;
              for (let p = 0; p < 10; p++) {
                const pageRes = await Promise.resolve().then(() => api.call('GetCascadeTrajectorySteps', {
                  cascadeId: item.cid,
                  stepOffset: fbOff,
                  trajectoryVerbosity: 3
                })).catch(() => null);
                const chunk = Array.isArray(pageRes?.steps) ? pageRes.steps : [];
                if (!chunk.length) break;
                fbSteps.push(...chunk);
                fbOff += chunk.length;
              }
              if (fbSteps.length > 0) {
                tailOffset = Math.max(0, fbSteps.length - TAIL_PROBE_WINDOW);
                tailSteps = fbSteps.slice(tailOffset);
              }
            }
          }
          if (!tailSteps) {
            if (waitingProbeGlobalEpoch === curEpoch && waitingProbeGen.get(item.cid) === myGen) {
              const probeFailMs = Number(options.nowMs) > 0 ? Number(options.nowMs) : Date.now();
              const hasBgFallback = Boolean(item.staleFallback?.hasActiveBgTask);
              if (waitingProbeCache.size >= MAX_WAITING_PROBE_CACHE && !waitingProbeCache.has(item.cid)) {
                const oldest = waitingProbeCache.keys().next().value;
                if (oldest !== undefined) waitingProbeCache.delete(oldest);
              }
              const negRec = {
                ...(item.staleFallback || {}),
                sig: item.sig,
                negUntil: probeFailMs + (hasBgFallback ? bgActiveProbeTtlMs : 60000),
                at: probeFailMs
              };
              waitingProbeCache.set(item.cid, negRec);
            }
            return item.staleFallback || null;
          }
          if (Array.isArray(tailSteps)) {
            let effectiveTailSteps = tailSteps;
            if (item.isSideQuestion === true && tailSteps.length > 0) {
              const hasAnySrcInfo = tailSteps.some((st) => Boolean(String(st?.metadata?.sourceTrajectoryStepInfo?.cascadeId || '').trim()));
              if (hasAnySrcInfo) {
                let firstOwnIdx = -1;
                for (let i = 0; i < tailSteps.length; i += 1) {
                  const srcCid = String(tailSteps[i]?.metadata?.sourceTrajectoryStepInfo?.cascadeId || '').trim();
                  if (srcCid === item.cid) {
                    firstOwnIdx = i;
                    break;
                  }
                }
                if (firstOwnIdx < 0) {
                  effectiveTailSteps = [];
                } else {
                  const ownSteps = [];
                  for (let i = firstOwnIdx; i < tailSteps.length; i += 1) {
                    const st = tailSteps[i];
                    const srcCid = String(st?.metadata?.sourceTrajectoryStepInfo?.cascadeId || '').trim();
                    if (srcCid && srcCid !== item.cid) continue;
                    ownSteps.push(st);
                  }
                  effectiveTailSteps = ownSteps;
                }
              }
            }
            const probeNowMs = Number(options.nowMs) > 0 ? Number(options.nowMs) : Date.now();
            const activity = getHistoryDeps().inspectTrajectoryTailActivity(effectiveTailSteps, {
              trajStatus: item.rawStatus,
              nowMs: probeNowMs,
              postHookDelayMs,
              stepOffset: tailOffset
            });

            // 维护已发现后台任务表：若任务已移出 16 步尾窗，按其绝对步号补查单步终态，确认终态后才清除
            const nextTracked = new Map(trackedActiveBgTasks.get(item.cid) || []);
            const liveInTailById = new Map();
            for (const tInfo of (Array.isArray(activity.activeBgTasks) ? activity.activeBgTasks : [])) {
              if (!tInfo || !tInfo.taskId) continue;
              liveInTailById.set(tInfo.taskId, tInfo);
              nextTracked.set(tInfo.taskId, tInfo);
            }
            for (const [tid, tracked] of Array.from(nextTracked.entries())) {
              if (liveInTailById.has(tid)) continue;
              // 先查尾步是否已有明确终态消息或 kill/command_status
              if (getHistoryDeps().hasTerminalSignalForTaskInSteps(effectiveTailSteps, tid, tracked?.prompt || '')) {
                nextTracked.delete(tid);
                continue;
              }
              const absIdx = Number(tracked?.absStepIndex);
              if (Number.isInteger(absIdx) && absIdx >= tailOffset) {
                // 该任务步号在尾窗内：仅当该步完整返回且状态为明确终态（或一次性 timer 满足到期条件）时才清除
                const relIdx = absIdx - tailOffset;
                const inTailStep = (relIdx >= 0 && relIdx < tailSteps.length) ? tailSteps[relIdx] : null;
                if (getHistoryDeps().isTrackedBgStepConfirmedTerminal(inTailStep, tracked, probeNowMs)) {
                  nextTracked.delete(tid);
                }
                continue;
              }
              // 任务步号已移出 16 步尾窗：按绝对步号单步补查，仅在取得明确终态后清除，缺失/未知状态或不完整响应均保活
              if (Number.isInteger(absIdx) && absIdx >= 0) {
                const singleRes = await Promise.resolve().then(() => api.call('GetCascadeTrajectorySteps', {
                  cascadeId: item.cid,
                  stepOffset: absIdx,
                  trajectoryVerbosity: 3
                })).catch(() => null);
                const targetStep = Array.isArray(singleRes?.steps) ? singleRes.steps[0] : null;
                if (getHistoryDeps().isTrackedBgStepConfirmedTerminal(targetStep, tracked, probeNowMs)) {
                  nextTracked.delete(tid);
                }
              }
            }

            let effHasActiveBgTask = activity.hasActiveBgTask;
            let effActiveBgTaskTitle = activity.activeBgTaskTitle;
            if (nextTracked.size > 0 && !effHasActiveBgTask) {
              const firstTracked = nextTracked.values().next().value;
              effHasActiveBgTask = true;
              effActiveBgTaskTitle = String(firstTracked?.title || '').trim().slice(0, 100);
            }

            // 仅在未发生失效且未被更新签名取代时写回缓存，防止乱序/失效前结果污染
            if (waitingProbeGlobalEpoch === curEpoch && waitingProbeGen.get(item.cid) === myGen) {
              if (nextTracked.size > 0) {
                trackedActiveBgTasks.set(item.cid, nextTracked);
              } else {
                trackedActiveBgTasks.delete(item.cid);
              }
              if (waitingProbeCache.size >= MAX_WAITING_PROBE_CACHE && !waitingProbeCache.has(item.cid)) {
                const oldest = waitingProbeCache.keys().next().value;
                if (oldest !== undefined) waitingProbeCache.delete(oldest);
              }
              const rec = {
                sig: item.sig,
                waiting: activity.hasWaitingStep,
                hasWaitingStep: activity.hasWaitingStep,
                hasActiveBgTask: effHasActiveBgTask,
                activeBgTaskTitle: effActiveBgTaskTitle,
                hasRecentSubagentHandoff: activity.hasRecentSubagentHandoff,
                isPostHookRunning: activity.isPostHookRunning,
                pendingPostHookCheck: activity.pendingPostHookCheck,
                at: probeNowMs
              };
              waitingProbeCache.set(item.cid, rec);
              return rec;
            }
            return null;
          }
          return null;
        } catch {
          return null;
        } finally {
          const curInflight = waitingProbeInflight.get(item.cid);
          if (curInflight && curInflight.promise === underlying) {
            waitingProbeInflight.delete(item.cid);
          }
        }
      });
      waitingProbeInflight.set(item.cid, { sig: item.sig, epoch: curEpoch, gen: myGen, promise: underlying });
      return withRaceTimeout(underlying, probeTimeoutMs, null);
    };

    await Promise.all(batch.map(async (item) => {
      const outcome = await probeOne(item);
      if (outcome) applyProbeOutcome(item.cid, outcome);
      else if (item.staleFallback) applyProbeOutcome(item.cid, item.staleFallback);
    }));
    return { waitingIds, bgRunningMap, postHookIds, handoffIds };
  }

  const RECONCILE_LIST_TTL_MS = 60 * 1000;
  const RECONCILE_UNSUPPORTED_BACKOFF_MS = 10 * 60 * 1000;
  const RECONCILE_EXIST_BACKOFF_MS = 10 * 60 * 1000;
  const RECONCILE_TRANSIENT_BACKOFF_MS = 60 * 1000;
  const RECONCILE_DEFAULT_GRACE_MS = 60 * 1000;
  const MAX_RECONCILE_LIST_PAGES = 50;
  const MAX_RECONCILE_VERIFY_BATCH = 24;
  const MAX_RECONCILE_BACKOFF_ENTRIES = 500;

  function pruneConversationEntryInStore(store, cid) {
    if (!store || !cid) return false;
    const hadItem = store.map.delete(cid);
    let removedAux = false;
    for (const [subId, subRec] of Array.from(store.subagentStates.entries())) {
      if (subRec && subRec.rootId === cid) {
        store.subagentStates.delete(subId);
        removedAux = true;
      }
    }
    if (store.lastActiveSessionId === cid) {
      store.lastActiveSessionId = '';
    }
    if (store.subagentsByRoot?.delete?.(cid)) {
      removedAux = true;
    }
    if (store.sideQuestionsByParent?.delete?.(cid)) {
      removedAux = true;
    }
    if (store.handoffGraceUntil?.delete?.(cid)) {
      removedAux = true;
    }
    if (store.reconcileBackoffUntil?.delete?.(cid)) {
      // keep backoff map clean
    }
    invalidateWaitingProbe(cid);
    return hadItem || removedAux;
  }

  function collectFolderConversationIds(stateDir) {
    const ids = new Set();
    try {
      const data = readConversationFolders(stateDir);
      if (Array.isArray(data?.folders)) {
        for (const folder of data.folders) {
          if (!Array.isArray(folder?.conversationIds)) continue;
          for (const raw of folder.conversationIds) {
            const cid = String(raw || '').trim();
            if (cid) ids.add(cid);
          }
        }
      }
    } catch {}
    return ids;
  }

  async function reconcileCatalogWithListConversations(store, summaries, snapConvMap, options = {}) {
    const empty = { listById: store?.reconcileListById || null, prunedIds: new Set(), ran: false };
    if (!store || !store.map) return empty;
    const customConnect = options.localApiConnect || globalThis.__AG_REMOTE_TEST_API__;
    if (!customConnect && isCatalogTestEnv()) return empty;
    const nowMs = Number(options.nowMs) > 0 ? Number(options.nowMs) : Date.now();
    const force = Boolean(options.bypassCatalogCache || options.reconcileMissing);
    const listTtlMs = Number.isFinite(Number(options.reconcileListTtlMs)) && Number(options.reconcileListTtlMs) >= 0
      ? Number(options.reconcileListTtlMs)
      : RECONCILE_LIST_TTL_MS;
    if (!force && Number(store.reconcileUnsupportedUntil) > nowMs) {
      return { listById: null, prunedIds: new Set(), ran: false };
    }
    if (!force && Number(store.reconcileAt) > 0 && (nowMs - Number(store.reconcileAt)) < listTtlMs) {
      return { listById: store.reconcileListById || null, prunedIds: new Set(), ran: false };
    }
    const folderStateDir = options.stateDir || options.dataDir || store.dir || getStateDir();
    const folderConvIds = collectFolderConversationIds(folderStateDir);
    if (store.map.size === 0 && folderConvIds.size === 0) return empty;
    if (store.reconcileInflight) {
      return await store.reconcileInflight;
    }

    const job = (async () => {
      try {
        const api = await resolveLocalApi(options);
        if (!api || typeof api.call !== 'function') {
          return { listById: store.reconcileListById || null, prunedIds: new Set(), ran: false };
        }
        const listById = new Map();
        const seenTokens = new Set();
        let pageToken = '';
        let complete = false;
        let unsupported = false;
        const pageTimeoutMs = Number(options.reconcilePageTimeoutMs) > 0 ? Number(options.reconcilePageTimeoutMs) : 2000;
        const maxPages = Number.isInteger(options.reconcileMaxPages) && options.reconcileMaxPages > 0
          ? options.reconcileMaxPages
          : MAX_RECONCILE_LIST_PAGES;

        for (let page = 0; page < maxPages; page += 1) {
          const reqBody = {
            pageSize: 100,
            includeArchived: true,
            parentConversationId: '',
            ...(pageToken ? { pageToken } : {})
          };
          let pageRes = null;
          try {
            pageRes = await withRaceTimeout(
              Promise.resolve().then(() => api.call('product.v1.ConversationService/ListConversations', reqBody)),
              pageTimeoutMs,
              null
            );
          } catch (err) {
            const low = String(err?.message || err || '').toLowerCase();
            if (
              low.includes('unimplemented') ||
              low.includes('unknown service') ||
              low.includes('unknown method') ||
              low.includes('method not found') ||
              low.includes('404 page not found')
            ) {
              unsupported = true;
            }
            complete = false;
            break;
          }
          if (!pageRes || typeof pageRes !== 'object' || !Array.isArray(pageRes.conversations)) {
            if (page === 0) unsupported = true;
            complete = false;
            break;
          }
          for (const conv of pageRes.conversations) {
            const cid = String(conv?.id || '').trim();
            if (cid) listById.set(cid, conv);
          }
          const nextToken = String(pageRes.nextPageToken || '').trim();
          if (!nextToken) {
            complete = true;
            break;
          }
          if (seenTokens.has(nextToken)) {
            complete = false;
            break;
          }
          seenTokens.add(nextToken);
          pageToken = nextToken;
        }

        if (unsupported) {
          store.reconcileUnsupportedUntil = nowMs + RECONCILE_UNSUPPORTED_BACKOFF_MS;
          return { listById: null, prunedIds: new Set(), ran: false };
        }
        if (!complete) {
          return { listById: store.reconcileListById || null, prunedIds: new Set(), ran: false };
        }

        store.reconcileListById = listById;
        store.reconcileAt = nowMs;
        store.reconcileUnsupportedUntil = 0;

        if (!(store.reconcileBackoffUntil instanceof Map)) {
          store.reconcileBackoffUntil = new Map();
        }
        const graceMs = Number.isFinite(Number(options.reconcileGraceMs)) && Number(options.reconcileGraceMs) >= 0
          ? Number(options.reconcileGraceMs)
          : RECONCILE_DEFAULT_GRACE_MS;

        const activeSuspects = [];
        const archivedSuspects = [];
        for (const [cid, item] of store.map.entries()) {
          if (!cid || !item) continue;
          if (listById.has(cid)) {
            store.reconcileBackoffUntil.delete(cid);
            continue;
          }
          if (summaries && Object.prototype.hasOwnProperty.call(summaries, cid)) continue;
          if (snapConvMap && snapConvMap.has(cid)) continue;
          if (store.subagentIds.has(cid) || store.sideQuestionIds?.has(cid)) continue;
          const backoffUntil = Number(store.reconcileBackoffUntil.get(cid) || 0);
          if (backoffUntil > nowMs) continue;
          if (!item.archived) {
            const updatedMs = Number(item.updatedAt) || 0;
            if (updatedMs > 0 && (nowMs - updatedMs) < graceMs) continue;
            activeSuspects.push(cid);
          } else {
            archivedSuspects.push(cid);
          }
        }

        const suspectSeen = new Set([...activeSuspects, ...archivedSuspects]);
        const folderOnlySuspects = [];
        for (const cid of folderConvIds) {
          if (!cid || suspectSeen.has(cid)) continue;
          if (listById.has(cid)) {
            store.reconcileBackoffUntil.delete(cid);
            continue;
          }
          if (summaries && Object.prototype.hasOwnProperty.call(summaries, cid)) continue;
          if (snapConvMap && snapConvMap.has(cid)) continue;
          if (store.subagentIds.has(cid) || store.sideQuestionIds?.has(cid)) continue;
          const backoffUntil = Number(store.reconcileBackoffUntil.get(cid) || 0);
          if (backoffUntil > nowMs) continue;
          suspectSeen.add(cid);
          folderOnlySuspects.push(cid);
        }

        const suspects = activeSuspects.concat(archivedSuspects, folderOnlySuspects);
        const batchLimit = Number.isInteger(options.reconcileVerifyBatchSize) && options.reconcileVerifyBatchSize > 0
          ? options.reconcileVerifyBatchSize
          : MAX_RECONCILE_VERIFY_BATCH;
        const batch = suspects.slice(0, batchLimit);
        const prunedIds = new Set();

        if (batch.length > 0) {
          const verifyTimeoutMs = Number(options.reconcileVerifyTimeoutMs) > 0
            ? Number(options.reconcileVerifyTimeoutMs)
            : 1500;
          let cursor = 0;
          let getConvUnsupported = false;
          const workerCount = Math.min(4, batch.length);
          await Promise.all(Array.from({ length: workerCount }, async () => {
            while (!getConvUnsupported) {
              const idx = cursor++;
              if (idx >= batch.length) break;
              const cid = batch[idx];
              const outcome = await runRpcCallDetailed(
                (m, b) => api.call(m, b),
                'product.v1.ConversationService/GetConversation',
                { conversationId: cid },
                verifyTimeoutMs
              );
              if (outcome.ok) {
                const resObj = outcome.result;
                const hasConvPayload = Boolean(
                  resObj &&
                  typeof resObj === 'object' &&
                  (String(resObj.id || '').trim() || String(resObj.conversation?.id || '').trim())
                );
                if (hasConvPayload) {
                  store.reconcileBackoffUntil.set(cid, nowMs + RECONCILE_EXIST_BACKOFF_MS);
                } else {
                  getConvUnsupported = true;
                  store.reconcileUnsupportedUntil = nowMs + RECONCILE_UNSUPPORTED_BACKOFF_MS;
                  break;
                }
              } else if (isConversationNotFoundError(outcome)) {
                pruneConversationEntryInStore(store, cid);
                prunedIds.add(cid);
              } else {
                const errLow = String(outcome.error || '').toLowerCase();
                if (
                  errLow.includes('unimplemented') ||
                  errLow.includes('unknown service') ||
                  errLow.includes('unknown method') ||
                  errLow.includes('method not found') ||
                  errLow.includes('404 page not found')
                ) {
                  getConvUnsupported = true;
                  store.reconcileUnsupportedUntil = nowMs + RECONCILE_UNSUPPORTED_BACKOFF_MS;
                  break;
                }
                store.reconcileBackoffUntil.set(cid, nowMs + RECONCILE_TRANSIENT_BACKOFF_MS);
              }
            }
          }));

          while (store.reconcileBackoffUntil.size > MAX_RECONCILE_BACKOFF_ENTRIES) {
            const oldestKey = store.reconcileBackoffUntil.keys().next().value;
            if (oldestKey === undefined) break;
            store.reconcileBackoffUntil.delete(oldestKey);
          }

          if (prunedIds.size > 0 && suspects.length > batch.length) {
            store.reconcileAt = 0;
          }
        }

        if (prunedIds.size > 0) {
          try {
            pruneConversationIdsFromFolders(prunedIds, { stateDir: folderStateDir });
          } catch {}
        }

        return { listById, prunedIds, ran: true };
      } catch {
        return { listById: store.reconcileListById || null, prunedIds: new Set(), ran: false };
      }
    })().finally(() => {
      if (store.reconcileInflight === job) {
        store.reconcileInflight = null;
      }
    });

    store.reconcileInflight = job;
    return await job;
  }

  async function enrichSnapshot(snap, options = {}) {
    if (!snap || typeof snap !== 'object' || snap.ok === false) return snap;

    const trajData = await fetchTrajectories(options);
    const store = getStickyStoreForDir(options.stateDir || getStateDir());
    const { metaMap: projectsMeta, excludedIds: excludedProjectIds, archivedIds: archivedProjectIds } = loadProjectsMetaFromDisk(options, projectsCache);
    const preTrajPersistedProjIds = new Set();
    for (const c of store.map.values()) {
      if (!c || c.archived || store.subagentIds.has(c.id)) continue;
      const cpid = String(c.projectId || '').trim();
      if (isOrderableProjectId(cpid) && !archivedProjectIds.has(cpid) && !excludedProjectIds.has(cpid)) {
        preTrajPersistedProjIds.add(cpid);
      }
    }

    // 1. 构建项目名称字典（融合磁盘配置 + 语言服务项目 ID + 前端 DOM/Fiber 项目组 + ListProjects 暂不可达时的已知项目保底）
    const projectNameMap = new Map();
    const rpcListPidSet = new Set();
    const snapProjIdSet = new Set();
    for (const p of projectsMeta.values()) {
      projectNameMap.set(p.id, p.name);
    }
    for (const pid of (trajData?.projectIds || [])) {
      const id = String(pid || '').trim();
      if (!id || id === 'swarm/swarm_board' || excludedProjectIds.has(id) || archivedProjectIds.has(id)) continue;
      rpcListPidSet.add(id);
      if (!projectNameMap.has(id)) {
        projectNameMap.set(id, store.projectNames.get(id) || (id === 'default-cli-project' ? 'CLI Project' : id));
      }
    }
    for (const fp of (Array.isArray(snap.projects) ? snap.projects : [])) {
      const id = String(fp?.id || '').trim();
      const name = String(fp?.name || '').trim();
      if (!id || !name || isSyntheticProjectId(id) || isSyntheticProjectName(name) || name === 'swarm/swarm_board' || excludedProjectIds.has(id) || archivedProjectIds.has(id)) continue;
      snapProjIdSet.add(id);
      if (!projectNameMap.has(id) || projectNameMap.get(id) === id) {
        projectNameMap.set(id, name);
      }
    }
    if (!trajData?.listOk && store.rpcListSeeded) {
      for (const knownId of store.projectOrder) {
        if (!isOrderableProjectId(knownId) || excludedProjectIds.has(knownId) || archivedProjectIds.has(knownId)) continue;
        if (!projectNameMap.has(knownId)) {
          projectNameMap.set(knownId, store.projectNames.get(knownId) || (knownId === 'default-cli-project' ? 'CLI Project' : knownId));
        }
      }
    }

    // 2. 索引快照与轨迹，统一识别 Subagent（跨越轨迹 / 快照 / 持久化缓存三源）并清库汇总状态
    const snapConvMap = new Map();
    for (const c of (Array.isArray(snap.conversations) ? snap.conversations : [])) {
      if (c && c.id) snapConvMap.set(String(c.id), c);
    }
    const summaries = (
      trajData &&
      trajData.trajOk === true &&
      trajData.ok !== false &&
      !trajData.error &&
      trajData.failed !== true &&
      trajData.summaries &&
      typeof trajData.summaries === 'object' &&
      !Array.isArray(trajData.summaries)
    ) ? trajData.summaries : {};
    const {
      waitingIds: waitingStepIds,
      bgRunningMap,
      postHookIds,
      handoffIds
    } = await probeTrajectoriesTailState(summaries, { ...options, store });
    const sqParentFromAnnotations = new Map();
    const sqTitleFromAnnotations = new Map();
    const sqOrderByParent = new Map();
    for (const [parentCid, parentTraj] of Object.entries(summaries)) {
      if (!parentCid || !parentTraj || typeof parentTraj !== 'object') continue;
      if (isSideQuestionTrajectory(parentTraj, null) || isInternalHiddenTrajectory(parentTraj)) continue;
      const ann = parentTraj.annotations && typeof parentTraj.annotations === 'object' ? parentTraj.annotations : null;
      if (!ann) continue;
      const orderedIds = Array.isArray(ann.sideQuestionCascadeIds)
        ? ann.sideQuestionCascadeIds.map((x) => String(x || '').trim()).filter(Boolean)
        : [];
      if (orderedIds.length) {
        sqOrderByParent.set(parentCid, orderedIds);
        for (const sqId of orderedIds) {
          sqParentFromAnnotations.set(sqId, parentCid);
        }
      }
      if (ann.sideQuestionTitles && typeof ann.sideQuestionTitles === 'object' && !Array.isArray(ann.sideQuestionTitles)) {
        for (const [sqIdRaw, rawTitle] of Object.entries(ann.sideQuestionTitles)) {
          const sqId = String(sqIdRaw || '').trim();
          const tStr = String(rawTitle || '').replace(/[\r\n\0]+/g, ' ').trim();
          if (!sqId) continue;
          if (!sqParentFromAnnotations.has(sqId)) sqParentFromAnnotations.set(sqId, parentCid);
          if (tStr) sqTitleFromAnnotations.set(sqId, tStr);
        }
      }
    }

    const reconcileRes = await reconcileCatalogWithListConversations(store, summaries, snapConvMap, options);
    const listConvById = reconcileRes?.listById instanceof Map ? reconcileRes.listById : null;
    if (reconcileRes?.prunedIds?.size > 0) {
      store.lastSig = '';
    }

    const rootTrajs = new Map();
    const subagentRollup = new Map();
    const freshSubagentsByRoot = new Map();
    const freshSideQuestionsByParent = new Map();
    const candidateIds = new Set([...store.map.keys(), ...Object.keys(summaries), ...snapConvMap.keys()]);
    const seenSubIds = new Set();
    const seenSideQIds = new Set();
    const rootIds = [];

    for (const cid of candidateIds) {
      const t = summaries[cid];
      const sc = snapConvMap.get(cid);
      const cached = store.map.get(cid);
      if (isInternalHiddenTrajectory(t)) {
        store.map.delete(cid);
        continue;
      }
      if (isSideQuestionTrajectory(t, sc || cached) || store.sideQuestionIds.has(cid) || sqParentFromAnnotations.has(cid)) {
        store.sideQuestionIds.add(cid);
        seenSideQIds.add(cid);
        const parentId = sqParentFromAnnotations.get(cid) || store.sideQuestionParents.get(cid) || '';
        if (parentId) store.sideQuestionParents.set(cid, parentId);
        const prevSq = parentId
          ? (store.sideQuestionsByParent.get(parentId) || []).find((x) => x && x.id === cid)
          : null;
        const sqTitle = String(sqTitleFromAnnotations.get(cid) || prevSq?.title || '').trim().slice(0, 100);
        const sqStatus = t
          ? normalizeTrajectoryStatus(t.status, t.latestExecutorTerminationReason, {
              stepWaiting: waitingStepIds.has(cid),
              fallbackStatus: prevSq?.status
            })
          : (prevSq?.status || 'unknown');
        const rawViewMs = Math.max(
          parseIsoTimestampMs(t?.annotations?.lastUserViewTime),
          parseIsoTimestampMs(t?.lastUserViewTime)
        );
        const sqStepCount = Math.max(0, Number(t?.stepCount ?? prevSq?.stepCount ?? 0) || 0);
        const sqModMs = Math.max(parseIsoTimestampMs(t?.lastModifiedTime), Number(prevSq?.updatedAt) || 0);
        const transitionedFromActive = Boolean(
          prevSq &&
          (prevSq.status === 'running' || prevSq.status === 'waiting') &&
          (sqStatus === 'idle' || sqStatus === 'error')
        );
        const advancedWhileSeen = Boolean(
          prevSq &&
          ((sqStepCount > (Number(prevSq.stepCount) || 0)) || (sqModMs > (Number(prevSq.updatedAt) || 0)))
        );
        let sqLastViewedAt = 0;
        if (prevSq) {
          sqLastViewedAt = Math.max(Number(prevSq.lastViewedAt) || 0, rawViewMs);
        } else if (sqStatus === 'idle' && rawViewMs === 0) {
          sqLastViewedAt = sqModMs;
        } else {
          sqLastViewedAt = rawViewMs;
        }
        const effectiveUpdatedAt = (transitionedFromActive && sqModMs <= sqLastViewedAt)
          ? Math.max(sqModMs, sqLastViewedAt + 1)
          : sqModMs;
        const sqUnread = (sqStatus === 'idle' || sqStatus === 'error')
          ? Boolean(
              transitionedFromActive ||
              (prevSq?.unread && !(sqLastViewedAt >= effectiveUpdatedAt)) ||
              (effectiveUpdatedAt > 0 && effectiveUpdatedAt > sqLastViewedAt) ||
              (advancedWhileSeen && sqLastViewedAt < effectiveUpdatedAt)
            )
          : false;
        const sqArchived = t?.annotations?.archived === true;
        if (parentId && !sqArchived && (t || (prevSq && !trajData?.trajOk))) {
          if (!freshSideQuestionsByParent.has(parentId)) freshSideQuestionsByParent.set(parentId, []);
          freshSideQuestionsByParent.get(parentId).push({
            id: cid,
            parentId,
            title: sqTitle,
            status: sqStatus,
            statusLabel: statusToLabel(sqStatus),
            updatedAt: effectiveUpdatedAt,
            lastViewedAt: sqLastViewedAt,
            unread: sqUnread,
            stepCount: sqStepCount
          });
        }
        store.map.delete(cid);
        continue;
      }
      const subInfo = inspectSubagentRecord(cid, t, sc || cached, store.subagentIds, store.subagentRoots);
      if (subInfo.isSub) {
        store.subagentIds.add(cid);
        seenSubIds.add(cid);
        const rootId = subInfo.rootId || store.subagentRoots.get(cid) || store.subagentStates.get(cid)?.rootId || '';
        if (rootId) store.subagentRoots.set(cid, rootId);
        const prevSub = store.subagentStates.get(cid);
        const hasChildData = Boolean(t || sc);
        const childStatus = hasChildData
          ? normalizeTrajectoryStatus(t?.status, t?.latestExecutorTerminationReason, {
              stepWaiting: waitingStepIds.has(cid),
              domBusy: Boolean(sc?.domBusy),
              domStatus: sc?.status,
              fallbackStatus: prevSub?.status
            })
          : (prevSub?.status || 'unknown');
        const childArchived = t?.annotations?.archived === true;
        if (!childArchived && (childStatus === 'waiting' || childStatus === 'running') && rootId) {
          store.subagentStates.set(cid, {
            rootId,
            status: childStatus,
            updatedAt: Math.max(parseIsoTimestampMs(t?.lastModifiedTime), parseIsoTimestampMs(sc?.timeKey), Number(prevSub?.updatedAt) || 0)
          });
        } else if (hasChildData && (childArchived || childStatus === 'idle' || childStatus === 'error')) {
          store.subagentStates.delete(cid);
        }
        if (rootId) {
          const prevRoll = subagentRollup.get(rootId) || { waiting: false, running: false, maxUpdatedAt: 0 };
          if (!childArchived) {
            if (childStatus === 'waiting') prevRoll.waiting = true;
            else if (childStatus === 'running') prevRoll.running = true;
          }
          const modMs = Math.max(parseIsoTimestampMs(t?.lastModifiedTime), parseIsoTimestampMs(sc?.timeKey), Number(prevSub?.updatedAt) || 0);
          if (modMs > prevRoll.maxUpdatedAt) prevRoll.maxUpdatedAt = modMs;
          subagentRollup.set(rootId, prevRoll);
          if (!childArchived) {
            if (!freshSubagentsByRoot.has(rootId)) freshSubagentsByRoot.set(rootId, []);
            const prevSubList = store.subagentsByRoot?.get?.(rootId) || [];
            const prevSubItem = prevSubList.find((x) => x && x.id === cid);
            const subRole = String(t?.trajectoryMetadata?.subagentRole || t?.trajectoryMetadata?.subagentType || prevSubItem?.role || '').trim();
            const subTitle = String(t?.annotations?.title || t?.summary || subRole || sc?.title || prevSubItem?.title || `子代理 ${cid.slice(0, 8)}`).trim().slice(0, 100);
            freshSubagentsByRoot.get(rootId).push({
              id: cid,
              rootId,
              parentId: String(t?.trajectoryMetadata?.parentConversationId || sc?.parentConversationId || rootId).trim(),
              title: subTitle,
              role: subRole,
              status: childStatus,
              statusLabel: statusToLabel(childStatus),
              stepCount: Math.max(0, Number(t?.stepCount ?? sc?.stepCount ?? prevSubItem?.stepCount ?? 0) || 0),
              updatedAt: modMs || Number(prevSubItem?.updatedAt) || Date.now()
            });
          }
        }
        store.map.delete(cid);
        continue;
      }
      if (t) rootTrajs.set(cid, t);
      rootIds.push(cid);
    }

    const nowMs = Date.now();
    const trajFetchedOk = Boolean(trajData && trajData.trajOk === true);

    if (store.subagentsByRoot instanceof Map) {
      const sortSubList = (arr) => arr.sort((a, b) => {
        const rank = (s) => (s === 'waiting' ? 0 : (s === 'running' ? 1 : 2));
        const dr = rank(a.status) - rank(b.status);
        if (dr !== 0) return dr;
        return (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0);
      });
      if (trajFetchedOk) {
        const nextSubByRoot = new Map();
        const allSubRoots = new Set([...freshSubagentsByRoot.keys(), ...store.subagentsByRoot.keys()]);
        for (const rid of allSubRoots) {
          const freshList = freshSubagentsByRoot.get(rid) || [];
          const byId = new Map(freshList.map((sa) => [sa.id, sa]));
          for (const prevSa of (store.subagentsByRoot.get(rid) || [])) {
            if (!prevSa || !prevSa.id || byId.has(prevSa.id)) continue;
            const saSum = summaries[prevSa.id];
            const saArchived = saSum?.annotations?.archived === true;
            const ageMs = nowMs - (Number(prevSa.updatedAt) || 0);
            if (!saArchived && !saSum && ageMs >= 0 && ageMs < 60 * 60 * 1000) {
              byId.set(prevSa.id, prevSa);
            }
          }
          const merged = sortSubList(Array.from(byId.values())).slice(0, 50);
          if (merged.length) nextSubByRoot.set(rid, merged);
        }
        store.subagentsByRoot = nextSubByRoot;
      } else if (freshSubagentsByRoot.size > 0) {
        for (const [rid, freshList] of freshSubagentsByRoot.entries()) {
          const byId = new Map((store.subagentsByRoot.get(rid) || []).filter((x) => x && x.id).map((x) => [x.id, x]));
          for (const sa of freshList) byId.set(sa.id, sa);
          store.subagentsByRoot.set(rid, sortSubList(Array.from(byId.values())).slice(0, 50));
        }
      }
    }

    if (trajFetchedOk) {
      if (trajData?.authoritative === true && trajData?.fromCache !== true && Number(trajData?.fetchedAt) > 0) {
        store.lastAuthoritativeTrajAt = Number(trajData.fetchedAt);
      }
      const nextSqByParent = new Map();
      const allParents = new Set([...freshSideQuestionsByParent.keys(), ...store.sideQuestionsByParent.keys()]);
      for (const pid of allParents) {
        const freshList = freshSideQuestionsByParent.get(pid) || [];
        const byId = new Map(freshList.map((sq) => [sq.id, sq]));
        for (const prevSq of (store.sideQuestionsByParent.get(pid) || [])) {
          if (!prevSq || !prevSq.id || byId.has(prevSq.id)) continue;
          const sqSum = summaries[prevSq.id];
          const sqArchived = sqSum?.annotations?.archived === true;
          const ageMs = nowMs - (Number(prevSq.createdAt || prevSq.updatedAt) || 0);
          if (!sqArchived && !sqSum && ageMs >= 0 && ageMs < 15000) {
            byId.set(prevSq.id, prevSq);
          }
        }
        const merged = Array.from(byId.values());
        if (merged.length) {
          const ord = sqOrderByParent.get(pid) || [];
          const ordIdx = new Map(ord.map((sid, i) => [sid, i]));
          merged.sort((a, b) => {
            const ia = ordIdx.has(a.id) ? ordIdx.get(a.id) : Number.MAX_SAFE_INTEGER;
            const ib = ordIdx.has(b.id) ? ordIdx.get(b.id) : Number.MAX_SAFE_INTEGER;
            if (ia !== ib) return ia - ib;
            return (b.updatedAt - a.updatedAt) || a.id.localeCompare(b.id);
          });
          nextSqByParent.set(pid, merged);
        }
      }
      store.sideQuestionsByParent = nextSqByParent;
    } else if (freshSideQuestionsByParent.size > 0) {
      for (const [pid, freshList] of freshSideQuestionsByParent.entries()) {
        const byId = new Map((store.sideQuestionsByParent.get(pid) || []).filter((x) => x && x.id).map((x) => [x.id, x]));
        for (const sq of freshList) byId.set(sq.id, sq);
        store.sideQuestionsByParent.set(pid, Array.from(byId.values()));
      }
    }
    if (store.sideQuestionIds.size > 500) {
      const activeSq = new Set();
      for (const arr of store.sideQuestionsByParent.values()) {
        for (const sq of arr) if (sq?.id) activeSq.add(sq.id);
      }
      for (const sid of Array.from(store.sideQuestionIds)) {
        if (store.sideQuestionIds.size <= 500) break;
        if (!activeSq.has(sid) && !seenSideQIds.has(sid)) {
          store.sideQuestionIds.delete(sid);
          store.sideQuestionParents.delete(sid);
        }
      }
    }

    const subagentStateTtlMs = Number(options?.subagentStateTtlMs) > 0
      ? Number(options.subagentStateTtlMs)
      : 2 * 60 * 60 * 1000;

    for (const [subId, subRec] of Array.from(store.subagentStates.entries())) {
      if (seenSubIds.has(subId)) continue;
      if (!subRec || !subRec.rootId) {
        store.subagentStates.delete(subId);
        continue;
      }
      const rootTraj = rootTrajs.get(subRec.rootId);
      const rootCached = store.map.get(subRec.rootId);
      const rootArchived = rootTraj?.annotations?.archived === true || rootCached?.archived === true;
      const updatedMs = Number(subRec.updatedAt) || 0;
      const subAgeMs = nowMs - updatedMs;
      // 仅在全量轨迹拉取明确成功（含成功返回空对象）且该 running 子代理已不在列表中超过 15 秒时清理僵尸缓存；
      // 同时也按根会话归档或全局 TTL 上限清理陈旧记录，若轨迹拉取失败则保留非过期 waiting/running 状态以免误伤
      const shouldPruneRunning = subRec.status === 'running' && trajFetchedOk && subAgeMs > 15000;
      if (rootArchived || (updatedMs > 0 && subAgeMs > subagentStateTtlMs) || shouldPruneRunning) {
        store.subagentStates.delete(subId);
        continue;
      }
      const prevRoll = subagentRollup.get(subRec.rootId) || { waiting: false, running: false, maxUpdatedAt: 0 };
      if (subRec.status === 'waiting') prevRoll.waiting = true;
      else if (subRec.status === 'running') prevRoll.running = true;
      if (updatedMs > prevRoll.maxUpdatedAt) prevRoll.maxUpdatedAt = updatedMs;
      subagentRollup.set(subRec.rootId, prevRoll);
    }

    if (store.subagentStates.size > 200) {
      const oldestFirst = Array.from(store.subagentStates.entries())
        .sort((a, b) => (Number(a[1]?.updatedAt) || 0) - (Number(b[1]?.updatedAt) || 0));
      const excess = store.subagentStates.size - 200;
      for (let i = 0; i < excess; i++) {
        store.subagentStates.delete(oldestFirst[i][0]);
      }
    }

    const activeSessionId = String(snap.sessionId || '').trim();
    const desktopSessionId = String(snap.desktopSessionId || '').trim();
    const isIsolatedSnap = Boolean(snap.isolated === true || snap.isNewConversation === true);
    const hasPendingApprovals = (Array.isArray(snap.pendingApprovals) && snap.pendingApprovals.length > 0)
      || (Array.isArray(snap.pendingPrompts) && snap.pendingPrompts.length > 0);

    for (const id of rootIds) {
      const prev = store.map.get(id);
      const t = rootTrajs.get(id);
      const sc = snapConvMap.get(id);
      const roll = subagentRollup.get(id);
      const isActive = Boolean((activeSessionId && id === activeSessionId) || sc?.active);

      const rawSnapPid = String(sc?.projectId || '').trim();
      const snapPid = !isSyntheticProjectId(rawSnapPid) ? rawSnapPid : '';
      const rawTrajPid = String(t?.trajectoryMetadata?.projectId || '').trim();
      const trajPid = !isSyntheticProjectId(rawTrajPid) ? rawTrajPid : '';
      const wsPid = t ? matchWorkspaceToProjectId(t, projectsMeta, options) : '';
      const isolatedWsPid = (!trajPid && !wsPid && isActive && Array.isArray(snap.isolatedWorkspaceUris) && snap.isolatedWorkspaceUris.length > 0)
        ? matchWorkspaceToProjectId({ trajectoryMetadata: { workspaceUris: snap.isolatedWorkspaceUris } }, projectsMeta, options)
        : '';
      const rawPrevPid = String(prev?.projectId || '').trim();
      const prevPid = !isSyntheticProjectId(rawPrevPid) ? rawPrevPid : '';
      let projectId = trajPid || wsPid || isolatedWsPid || snapPid || prevPid;
      if (projectId === 'outside-of-project' || projectId === 'standalone') {
        projectNameMap.set(projectId, '独立对话');
      }
      const projArchived = Boolean(projectId && archivedProjectIds?.has(projectId));
      const listConv = listConvById ? listConvById.get(id) : null;
      const listArchived = listConv?.annotations?.archived === true;

      const archived = (t?.annotations?.archived === true || projArchived || (!t && listArchived))
        ? true
        : ((t && !projArchived)
          ? false
          : ((!t && listConv && !projArchived) ? false : Boolean(prev?.archived)));

      const annotationTitle = String(t?.annotations?.title || '').trim();
      const listAnnotationTitle = String(listConv?.annotations?.title || '').trim();
      const snapTitle = String(sc?.title || '').trim();
      const isUsefulSnapTitle = Boolean(!listAnnotationTitle && snapTitle && snapTitle !== id.slice(0, 8));
      const trajSummary = String(t?.summary || '').trim();
      // 官方/用户自定义的 annotations.title 优先于侧栏 DOM 快照，避免临时机翻污染远程端会话名
      const title = annotationTitle || (isUsefulSnapTitle ? snapTitle : '') || listAnnotationTitle || trajSummary || prev?.title || snapTitle || id.slice(0, 8);

      const modMs = parseIsoTimestampMs(t?.lastModifiedTime);
      const scTimeMs = parseIsoTimestampMs(sc?.timeKey);
      const subMs = roll?.maxUpdatedAt || 0;
      const updatedAt = Math.max(modMs, scTimeMs, subMs, Number(prev?.updatedAt) || 0) || nowMs;

      const viewMs = Math.max(
        parseIsoTimestampMs(t?.annotations?.lastUserViewTime),
        Number(prev?.lastViewedAt) || 0,
        isActive ? Math.max(updatedAt, 1) : 0
      );
      const manualUnread = t?.annotations?.markedAsUnread !== undefined
        ? Boolean(t.annotations.markedAsUnread)
        : Boolean(prev?.manualUnread);

      const pinned = Boolean(
        sc?.pinned !== undefined ? sc.pinned
          : (t?.annotations?.pinned !== undefined ? t.annotations.pinned
            : (listConv?.annotations?.pinned !== undefined ? listConv.annotations.pinned : prev?.pinned))
      );

      const isDesktopDomTarget = Boolean(
        !isIsolatedSnap &&
        isActive &&
        desktopSessionId &&
        id === desktopSessionId
      );
      const hasStrongActiveDomBusy = Boolean(isDesktopDomTarget && (snap.strongDomBusy || snap.busySignal));
      const rawTrajStatus = String(t?.status || '').trim();
      const isRawTrajRunning = rawTrajStatus === 'CASCADE_RUN_STATUS_RUNNING';
      const isRawTrajIdle = CREDIBLE_TRAJ_IDLE_STATUSES.has(rawTrajStatus);
      const handoffGraceMs = Number(options.subagentHandoffGraceMs) >= 0
        ? Number(options.subagentHandoffGraceMs)
        : 4500;
      const graceNowMs = Number(options.nowMs) > 0 ? Number(options.nowMs) : nowMs;
      let subagentHandoffGrace = false;
      if (store.handoffGraceUntil instanceof Map) {
        if (roll?.running && !archived) {
          if (handoffGraceMs > 0) {
            store.handoffGraceUntil.set(id, { untilMs: graceNowMs + handoffGraceMs, reason: 'subagent' });
          }
        } else if (isRawTrajIdle && !archived && handoffGraceMs > 0) {
          const existingGrace = store.handoffGraceUntil.get(id);
          if (existingGrace && graceNowMs < existingGrace.untilMs) {
            subagentHandoffGrace = true;
          } else if (
            handoffIds.has(id) &&
            (prev?.status === 'running' || (modMs > 0 && (graceNowMs - modMs) <= handoffGraceMs))
          ) {
            const baseMs = modMs > 0 ? Math.min(graceNowMs, modMs) : graceNowMs;
            const untilMs = baseMs + handoffGraceMs;
            if (graceNowMs < untilMs) {
              store.handoffGraceUntil.set(id, { untilMs, reason: 'handoff' });
              subagentHandoffGrace = true;
            } else {
              store.handoffGraceUntil.delete(id);
            }
          } else {
            store.handoffGraceUntil.delete(id);
          }
        } else {
          store.handoffGraceUntil.delete(id);
        }
      }
      const bgInfo = bgRunningMap.get(id) || null;
      const bgTaskRunning = Boolean(bgInfo);
      const status = normalizeTrajectoryStatus(t?.status, t?.latestExecutorTerminationReason, {
        hasPendingApprovals: isActive && hasPendingApprovals,
        stepWaiting: waitingStepIds.has(id),
        activeBusy: isActive && Boolean(snap.busy),
        strongDomBusy: hasStrongActiveDomBusy,
        domBusy: Boolean(sc?.domBusy),
        domStatus: sc?.status,
        subagentWaiting: Boolean(roll?.waiting),
        subagentRunning: Boolean(roll?.running),
        bgTaskRunning,
        subagentHandoffGrace,
        fallbackStatus: prev?.status
      });
      if ((status === 'waiting' || status === 'error' || archived) && store.handoffGraceUntil instanceof Map) {
        store.handoffGraceUntil.delete(id);
      }
      let runningPhase = '';
      if (status === 'running') {
        if (bgTaskRunning && !isRawTrajRunning) {
          runningPhase = 'background';
        } else if (postHookIds.has(id) && isRawTrajRunning) {
          runningPhase = 'post_hook';
        } else if ((Boolean(roll?.running) || subagentHandoffGrace) && !isRawTrajRunning) {
          runningPhase = 'handoff';
        }
      }
      const activeBgTaskTitle = runningPhase === 'background'
        ? String(bgInfo?.title || '').trim().slice(0, 100)
        : '';
      if (
        isActive &&
        isRawTrajIdle &&
        !hasStrongActiveDomBusy &&
        !sc?.domBusy &&
        !roll?.running &&
        !hasPendingApprovals &&
        (
          status === 'idle' ||
          runningPhase === 'background'
        )
      ) {
        snap = { ...snap, busy: false };
      }

      const isRawUuidStr = (s) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(s || '').trim());
      const cleanScName = (!isSyntheticProjectName(sc?.projectName) && !isRawUuidStr(sc?.projectName) && sc?.projectName !== 'outside-of-project' && sc?.projectName !== 'standalone' && (!snapPid || snapPid === projectId))
        ? String(sc.projectName).trim()
        : '';
      const cleanPrevName = (!isSyntheticProjectName(prev?.projectName) && !isRawUuidStr(prev?.projectName) && prev?.projectName !== 'outside-of-project' && prev?.projectName !== 'standalone' && prevPid && prevPid === projectId)
        ? String(prev.projectName).trim()
        : '';
      const rawMappedName = projectNameMap.get(projectId);
      const cleanMappedName = (rawMappedName && !isRawUuidStr(rawMappedName) && rawMappedName !== 'outside-of-project' && rawMappedName !== 'standalone')
        ? rawMappedName
        : '';
      const projectName = (projectId === 'outside-of-project' || projectId === 'standalone')
        ? '独立对话'
        : String(
            projectsMeta.get(projectId)?.name ||
            cleanMappedName ||
            cleanScName ||
            cleanPrevName ||
            (projectId ? projectId : '未归属项目')
          );

      if (projectId && !archived && !excludedProjectIds.has(projectId) && !isRawUuidStr(projectName)) {
        if (!projectNameMap.has(projectId) || projectNameMap.get(projectId) === projectId) {
          projectNameMap.set(projectId, projectName);
        }
      }

      const liveStepCount = Math.max(0, Number(t?.stepCount ?? sc?.stepCount ?? 0) || 0);
      const prevSameTurnStep = (prev && Number(prev.stepCount) > 0 && updatedAt > 0 && Number(prev.updatedAt) === updatedAt)
        ? Math.max(0, Number(prev.stepCount) || 0)
        : 0;
      store.map.set(id, {
        id,
        title: title.slice(0, 100),
        projectId: projectId || 'ungrouped',
        projectName,
        pinned,
        archived,
        updatedAt,
        lastViewedAt: viewMs,
        manualUnread,
        status,
        runningPhase,
        ...(activeBgTaskTitle ? { activeBgTaskTitle } : {}),
        statusLabel: statusToLabel(status, runningPhase),
        stepCount: liveStepCount > 0 ? liveStepCount : prevSameTurnStep
      });
    }

    // 4. 全量保留非归档根会话并落盘（仅回收超量已归档墓碑）
    const nonArchivedPersisted = [];
    const archivedTombstones = [];
    for (const item of store.map.values()) {
      if (item.archived) archivedTombstones.push(item);
      else nonArchivedPersisted.push(item);
    }
    nonArchivedPersisted.sort((a, b) => (b.updatedAt - a.updatedAt) || a.id.localeCompare(b.id));
    archivedTombstones.sort((a, b) => (b.updatedAt - a.updatedAt) || a.id.localeCompare(b.id));
    const keptArchived = archivedTombstones.slice(0, MAX_ARCHIVED_TOMBSTONES);
    const persistedAll = [...nonArchivedPersisted, ...keptArchived];
    if (archivedTombstones.length > MAX_ARCHIVED_TOMBSTONES) {
      store.map.clear();
      for (const item of persistedAll) store.map.set(item.id, item);
    }

    // 上限淘汰 subagent 缓存：清理指向已归档根会话的状态并限制集合规模防止长驻内存膨胀
    const MAX_SUBAGENT_STATES = 500;
    const MAX_SUBAGENT_IDS = 2000;
    for (const [subId, subRec] of Array.from(store.subagentStates.entries())) {
      const rootItem = subRec?.rootId ? store.map.get(subRec.rootId) : null;
      if (rootItem && rootItem.archived) store.subagentStates.delete(subId);
    }
    if (store.subagentStates.size > MAX_SUBAGENT_STATES) {
      const sortedSubStates = Array.from(store.subagentStates.entries())
        .sort((a, b) => (Number(b[1]?.updatedAt) || 0) - (Number(a[1]?.updatedAt) || 0));
      store.subagentStates.clear();
      for (const [k, v] of sortedSubStates.slice(0, MAX_SUBAGENT_STATES)) {
        store.subagentStates.set(k, v);
      }
    }
    if (store.subagentIds.size > MAX_SUBAGENT_IDS) {
      const protectedIds = new Set([...store.subagentStates.keys(), ...seenSubIds]);
      for (const sid of Array.from(store.subagentIds)) {
        if (store.subagentIds.size <= MAX_SUBAGENT_IDS) break;
        if (!protectedIds.has(sid)) {
          store.subagentIds.delete(sid);
          store.subagentRoots.delete(sid);
        }
      }
      // 极端情况下即使受保护项偏多，仍按插入顺序严格守住 MAX_SUBAGENT_IDS 容量上限
      for (const sid of Array.from(store.subagentIds)) {
        if (store.subagentIds.size <= MAX_SUBAGENT_IDS) break;
        store.subagentIds.delete(sid);
        store.subagentRoots.delete(sid);
      }
    }
    if (store.subagentRoots.size > MAX_SUBAGENT_IDS) {
      for (const sid of Array.from(store.subagentRoots.keys())) {
        if (store.subagentRoots.size <= MAX_SUBAGENT_IDS) break;
        if (!store.subagentIds.has(sid) && !store.subagentStates.has(sid)) {
          store.subagentRoots.delete(sid);
        }
      }
    }

    store.lastActiveSessionId = activeSessionId;
    const { items: allActiveConvs, catalogRevision: baseCatalogRevision } = buildActiveCatalogItems(store, activeSessionId, snapConvMap);
    let catalogRevision = baseCatalogRevision;

    // 5. 基于全量未归档会话聚合并锁定多项目列表顺序（包含空项目，过滤内部空项目；新项目默认置顶，后台活跃绝不乱跳）
    const activeConvObj = allActiveConvs.find((c) => c.active);
    const activeStoreItem = activeSessionId ? store.map.get(activeSessionId) : null;
    const cleanSnapCurrentPid = isSyntheticProjectId(snap.currentProjectId) ? '' : String(snap.currentProjectId || '').trim();
    const cleanStoreActivePid = (activeStoreItem && !isSyntheticProjectId(activeStoreItem.projectId))
      ? String(activeStoreItem.projectId).trim()
      : '';
    const cleanActiveConvPid = (activeConvObj && !isSyntheticProjectId(activeConvObj.projectId))
      ? String(activeConvObj.projectId).trim()
      : cleanStoreActivePid;
    const isolatedFallbackWsPid = (!cleanActiveConvPid && !snap.isNewConversation && Array.isArray(snap.isolatedWorkspaceUris) && snap.isolatedWorkspaceUris.length > 0)
      ? matchWorkspaceToProjectId({ trajectoryMetadata: { workspaceUris: snap.isolatedWorkspaceUris } }, projectsMeta, options)
      : '';
    const currentProjectId = snap.isNewConversation
      ? (cleanSnapCurrentPid || cleanActiveConvPid || '')
      : (cleanActiveConvPid || isolatedFallbackWsPid || (activeConvObj ? (activeConvObj.projectId || '') : cleanSnapCurrentPid));
    const projectStats = new Map();

    const sanitizeProjectWorkspaceList = (rawList) => {
      const seen = new Set();
      const out = [];
      for (const raw of (Array.isArray(rawList) ? rawList : [])) {
        const p = canonicalizeWorkspacePath(raw);
        if (!p || seen.has(p)) continue;
        if (SENSITIVE_MEDIA_DIR_RE.test(p) || isSensitiveHostPath(p, options)) continue;
        seen.add(p);
        out.push(p);
      }
      return out;
    };

    const ensureProjBucket = (pid, name, seedLastActiveAt = 0, rawPath = '') => {
      const metaObj = projectsMeta.get(pid);
      const rawCandidates = [
        ...(Array.isArray(metaObj?.workspacePaths) ? metaObj.workspacePaths : []),
        ...(rawPath ? [rawPath] : [])
      ];
      const safePaths = sanitizeProjectWorkspaceList(rawCandidates);
      const safePrimary = safePaths[0] || '';
      if (!projectStats.has(pid)) {
        projectStats.set(pid, {
          id: pid,
          name: name || pid,
          ...(safePrimary ? { path: safePrimary, workspacePath: safePrimary } : {}),
          workspacePaths: safePaths,
          conversationCount: 0,
          runningCount: 0,
          waitingCount: 0,
          unreadCount: 0,
          btwWaitingCount: 0,
          btwRunningCount: 0,
          btwUnreadCount: 0,
          lastActiveAt: Number(seedLastActiveAt) || 0,
          lastConvUpdatedAt: 0
        });
      } else {
        const existing = projectStats.get(pid);
        if (safePaths.length > 0) {
          const merged = Array.from(new Set([...(existing.workspacePaths || []), ...safePaths]));
          existing.workspacePaths = merged;
          if (!existing.path && merged[0]) {
            existing.path = merged[0];
            existing.workspacePath = merged[0];
          }
        }
      }
      return projectStats.get(pid);
    };

    for (const [pid, name] of projectNameMap.entries()) {
      const metaObj = projectsMeta.get(pid);
      ensureProjBucket(pid, name, metaObj?.mtimeMs || 0, metaObj?.primaryPath || '');
    }

    for (const c of allActiveConvs) {
      const pid = c.projectId || 'ungrouped';
      const fallbackLabel = (pid === 'outside-of-project' || pid === 'standalone') ? '独立对话' : (c.projectName || '未归属项目');
      const bucket = ensureProjBucket(pid, fallbackLabel);
      bucket.conversationCount += 1;
      if (c.status === 'running') bucket.runningCount += 1;
      if (c.status === 'waiting') bucket.waitingCount += 1;
      if (c.unread) bucket.unreadCount += 1;
      if (c.hasWaitingSideQuestion) bucket.btwWaitingCount += 1;
      if (c.hasRunningSideQuestion) bucket.btwRunningCount += 1;
      if (c.hasUnreadSideQuestion || c.hasErrorSideQuestion) bucket.btwUnreadCount += 1;
      const cUpdated = Number(c.updatedAt) || 0;
      if (cUpdated > bucket.lastActiveAt) bucket.lastActiveAt = cUpdated;
      if (cUpdated > bucket.lastConvUpdatedAt) bucket.lastConvUpdatedAt = cUpdated;
      if (!bucket._sampleTitle && c.title) bucket._sampleTitle = String(c.title).trim();
    }

    // 兜底美化：不在官方项目表且以裸 UUID 作为项目名的分组（多为定时自动化任务），转为可读名称并标记 isAutomation
    const RAW_UUID_PROJ_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    for (const [pid, bucket] of projectStats.entries()) {
      const sampleTitle = bucket._sampleTitle || '';
      delete bucket._sampleTitle;
      if (pid === 'outside-of-project' || pid === 'standalone') {
        bucket.name = '独立对话';
        continue;
      }
      if (!projectsMeta.has(pid) && RAW_UUID_PROJ_RE.test(pid) && (!bucket.name || RAW_UUID_PROJ_RE.test(bucket.name))) {
        const shortLabel = sampleTitle
          ? (sampleTitle.length > 18 ? `${sampleTitle.slice(0, 18)}…` : sampleTitle)
          : pid.slice(0, 8);
        bucket.name = `定时任务 · ${shortLabel}`;
        bucket.isAutomation = true;
        for (const c of allActiveConvs) {
          if (c.projectId === pid) c.projectName = bucket.name;
        }
      }
    }

    // 同步维护持久化权威 projectOrder：始终基于已持久化顺序做增量对账（绝不重排已知项目、绝不静默截断）；
    // 真正新建项目（远程新建或桌面新建，即使尚处等待完整 RPC 阶段）一律置顶，而冷启动首次才迟到返回的纯 RPC 历史旧项目追加在末尾不反超
    const rpcTrajPidSet = new Set();
    if (trajData?.trajOk) {
      for (const [cid, sum] of Object.entries(summaries)) {
        if (!sum || typeof sum !== 'object' || seenSubIds.has(cid) || store.sideQuestionIds.has(cid) || isSideQuestionTrajectory(sum) || isInternalHiddenTrajectory(sum)) continue;
        if (sum?.annotations?.archived || sum?.trajectoryMetadata?.archived) continue;
        const rawTrajPid = String(sum?.trajectoryMetadata?.projectId || '').trim();
        const effPid = (!isSyntheticProjectId(rawTrajPid) && rawTrajPid)
          ? rawTrajPid
          : matchWorkspaceToProjectId(sum, projectsMeta, options);
        if (isOrderableProjectId(effPid) && !archivedProjectIds.has(effPid) && !excludedProjectIds.has(effPid)) {
          rpcTrajPidSet.add(effPid);
        }
      }
    }
    const realProjectBuckets = Array.from(projectStats.values()).filter((p) => isOrderableProjectId(p.id));
    for (const b of realProjectBuckets) {
      if (b.name) store.projectNames.set(b.id, b.name);
    }
    for (const goneId of Array.from(store.projectNames.keys())) {
      if (archivedProjectIds.has(goneId) || excludedProjectIds.has(goneId)) {
        store.projectNames.delete(goneId);
      }
    }

    const prevOrderKey = store.projectOrder.join(',');
    const prevOrderInit = Boolean(store.projectOrderInitialized);
    const prevRpcTrajSeeded = Boolean(store.rpcTrajSeeded);
    const prevRpcListSeeded = Boolean(store.rpcListSeeded);

    if (!store.projectOrderInitialized) {
      if (realProjectBuckets.length > 0) {
        const initialSorted = realProjectBuckets
          .slice()
          .sort((a, b) => (b.lastActiveAt - a.lastActiveAt) || a.name.localeCompare(b.name, 'zh-Hans-CN'))
          .map((p) => p.id);
        store.projectOrder = initialSorted;
        store.projectOrderInitialized = true;
      }
      if (trajData?.trajOk) store.rpcTrajSeeded = true;
      if (trajData?.listOk) store.rpcListSeeded = true;
    } else {
      const prunedOrder = store.projectOrder.filter((id) => isOrderableProjectId(id) && !archivedProjectIds.has(id) && !excludedProjectIds.has(id));
      const knownOrderSet = new Set(prunedOrder);
      const genuinelyNewBuckets = [];
      const lateColdRpcBuckets = [];
      for (const b of realProjectBuckets) {
        if (knownOrderSet.has(b.id)) continue;
        const fromDiskMeta = projectsMeta.has(b.id);
        const fromSnapUi = snapProjIdSet.has(b.id);
        const fromPrePersistedConv = preTrajPersistedProjIds.has(b.id);
        const fromUnseededTraj = Boolean(!store.rpcTrajSeeded && trajData?.trajOk && rpcTrajPidSet.has(b.id));
        const fromUnseededList = Boolean(!store.rpcListSeeded && trajData?.listOk && rpcListPidSet.has(b.id));
        const isLateColdRpcBacklog = !fromDiskMeta && !fromSnapUi && !fromPrePersistedConv && (fromUnseededTraj || fromUnseededList);
        if (isLateColdRpcBacklog) {
          lateColdRpcBuckets.push(b);
        } else {
          genuinelyNewBuckets.push(b);
        }
      }
      genuinelyNewBuckets.sort((a, b) => (b.lastActiveAt - a.lastActiveAt) || a.name.localeCompare(b.name, 'zh-Hans-CN'));
      lateColdRpcBuckets.sort((a, b) => (b.lastActiveAt - a.lastActiveAt) || a.name.localeCompare(b.name, 'zh-Hans-CN'));
      if (genuinelyNewBuckets.length > 0) {
        for (let i = genuinelyNewBuckets.length - 1; i >= 0; i--) {
          store.nextOrderOpSeq = (Number(store.nextOrderOpSeq) || 0) + 1;
          store.createdSeqByPid.set(genuinelyNewBuckets[i].id, store.nextOrderOpSeq);
        }
      }
      store.projectOrder = [
        ...genuinelyNewBuckets.map((p) => p.id),
        ...prunedOrder,
        ...lateColdRpcBuckets.map((p) => p.id)
      ];
      if (trajData?.trajOk) store.rpcTrajSeeded = true;
      if (trajData?.listOk) store.rpcListSeeded = true;
    }

    if (
      store.projectOrder.join(',') !== prevOrderKey ||
      Boolean(store.projectOrderInitialized) !== prevOrderInit ||
      Boolean(store.rpcTrajSeeded) !== prevRpcTrajSeeded ||
      Boolean(store.rpcListSeeded) !== prevRpcListSeeded
    ) {
      catalogRevision = buildActiveCatalogItems(store, activeSessionId, snapConvMap).catalogRevision;
    }
    store.catalogRevision = catalogRevision;

    const persistSig = JSON.stringify([
      Boolean(store.projectOrderInitialized),
      Boolean(store.rpcTrajSeeded),
      Boolean(store.rpcListSeeded),
      store.projectOrder,
      Array.from(store.projectNames.entries()).sort((a, b) => a[0].localeCompare(b[0])),
      store.subagentIds.size,
      Array.from(store.subagentStates.entries()).sort((a, b) => a[0].localeCompare(b[0])),
      Array.from(store.sideQuestionsByParent.entries()).sort((a, b) => a[0].localeCompare(b[0])),
      persistedAll.map((c) => [c.id, c.title, c.projectId, c.archived, c.pinned, c.updatedAt, c.status, c.lastViewedAt, Boolean(c.manualUnread)])
    ]);
    if (persistSig !== store.lastSig) {
      const writeRes = persistCatalogStore(store, nowMs, persistedAll);
      if (writeRes?.ok !== false) {
        store.lastSig = persistSig;
      }
    }

    const orderIdxMap = new Map();
    store.projectOrder.forEach((pid, idx) => {
      if (!orderIdxMap.has(pid)) orderIdxMap.set(pid, idx);
    });
    const projects = Array.from(projectStats.values())
      .filter((p) => !(INTERNAL_EMPTY_PROJECT_IDS.has(p.id) && p.conversationCount === 0))
      .filter((p) => !(p.id === 'ungrouped' && p.conversationCount === 0))
      .map((p) => ({
        ...p,
        isEmpty: p.conversationCount === 0,
        active: Boolean(currentProjectId && !INTERNAL_EMPTY_PROJECT_IDS.has(currentProjectId) && currentProjectId !== 'ungrouped' && p.id === currentProjectId)
      }))
      .sort((a, b) => {
        const aNonProj = a.id === 'ungrouped' || INTERNAL_EMPTY_PROJECT_IDS.has(a.id);
        const bNonProj = b.id === 'ungrouped' || INTERNAL_EMPTY_PROJECT_IDS.has(b.id);
        if (aNonProj !== bNonProj) {
          return aNonProj ? 1 : -1;
        }
        if (aNonProj && bNonProj) {
          if ((a.id === 'ungrouped') !== (b.id === 'ungrouped')) return a.id === 'ungrouped' ? 1 : -1;
          return a.id.localeCompare(b.id);
        }
        const ia = orderIdxMap.has(a.id) ? orderIdxMap.get(a.id) : Number.MAX_SAFE_INTEGER;
        const ib = orderIdxMap.has(b.id) ? orderIdxMap.get(b.id) : Number.MAX_SAFE_INTEGER;
        if (ia !== ib) return ia - ib;
        return a.name.localeCompare(b.name, 'zh-Hans-CN');
      });

    // 支持快照首屏分窗大小（0=全量，>0 时确保每项目至少前3条及当前活跃会话且总条数受控，其余通过 /api/conversations 分页拉取）
    const convLimit = options.convLimit === undefined ? 0 : Math.max(0, Number(options.convLimit) || 0);
    let outputConvs = allActiveConvs;
    if (convLimit > 0 && allActiveConvs.length > convLimit) {
      const picked = new Set();
      if (activeConvObj) picked.add(activeConvObj.id);
      const perProj = new Map();
      for (const c of allActiveConvs) {
        const cnt = perProj.get(c.projectId) || 0;
        if (cnt < 3 && picked.size < convLimit) {
          picked.add(c.id);
          perProj.set(c.projectId, cnt + 1);
        }
      }
      for (const c of allActiveConvs) {
        if (picked.size >= convLimit) break;
        picked.add(c.id);
      }
      outputConvs = allActiveConvs.filter((c) => picked.has(c.id));
    }

    const isNonProjectCurrent = !currentProjectId || currentProjectId === 'ungrouped' || INTERNAL_EMPTY_PROJECT_IDS.has(currentProjectId);
    const currentProj = !isNonProjectCurrent ? projects.find((p) => p.id === currentProjectId) : null;
    const cleanSnapCurrentName = (!isSyntheticProjectName(snap.currentProjectName) && snap.currentProjectName !== '独立对话')
      ? String(snap.currentProjectName).trim()
      : '';
    const currentProjectName = isNonProjectCurrent
      ? ''
      : String(
          currentProj?.name ||
          projectsMeta.get(currentProjectId)?.name ||
          (cleanSnapCurrentPid === currentProjectId ? cleanSnapCurrentName : '') ||
          (!currentProj && !projectsMeta.has(currentProjectId) ? cleanSnapCurrentName : '') ||
          ''
        ).trim();
    const activeTraj = activeSessionId ? summaries[activeSessionId] : null;
    let currentWorkspacePaths = [];
    if (!isNonProjectCurrent) {
      if (Array.isArray(currentProj?.workspacePaths) && currentProj.workspacePaths.length > 0) {
        currentWorkspacePaths = currentProj.workspacePaths.slice();
      } else if (Array.isArray(projectsMeta.get(currentProjectId)?.workspacePaths) && projectsMeta.get(currentProjectId).workspacePaths.length > 0) {
        currentWorkspacePaths = sanitizeProjectWorkspaceList(projectsMeta.get(currentProjectId).workspacePaths);
      } else if (snap.currentProjectPath && (!cleanSnapCurrentPid || cleanSnapCurrentPid === currentProjectId)) {
        currentWorkspacePaths = sanitizeProjectWorkspaceList([snap.currentProjectPath]);
      }
    }
    if (!currentWorkspacePaths.length && !snap.isNewConversation && activeTraj) {
      currentWorkspacePaths = sanitizeProjectWorkspaceList(extractTrajectoryWorkspacePaths(activeTraj));
    }
    if (!currentWorkspacePaths.length && !snap.isNewConversation && Array.isArray(snap.isolatedWorkspaceUris) && snap.isolatedWorkspaceUris.length > 0) {
      currentWorkspacePaths = sanitizeProjectWorkspaceList(snap.isolatedWorkspaceUris);
    }
    const currentProjectPath = currentWorkspacePaths[0] || '';
    const _activeTrajSig = activeTraj
      ? `${activeTraj.status || ''}|${activeTraj.stepCount ?? ''}|${activeTraj.lastModifiedTime || ''}`
      : '';
    let storeArchivedCount = 0;
    for (const c of store.map.values()) {
      if (c && c.archived && !store.subagentIds.has(c.id) && !store.sideQuestionIds.has(c.id)) storeArchivedCount += 1;
    }
    let trajArchivedCount = 0;
    for (const [cid, t] of Object.entries(summaries)) {
      if (!t || typeof t !== 'object' || seenSubIds.has(cid) || store.subagentIds.has(cid) || store.sideQuestionIds.has(cid) || isSideQuestionTrajectory(t) || isInternalHiddenTrajectory(t)) continue;
      if (t?.annotations?.archived === true) trajArchivedCount += 1;
    }
    const archivedCount = Math.max(storeArchivedCount, trajArchivedCount);
    const isArchived = Boolean(
      !snap.isNewConversation &&
      activeSessionId &&
      (activeStoreItem?.archived === true || activeTraj?.annotations?.archived === true)
    );
    const resolvedTitle = (activeStoreItem?.title && activeStoreItem.title !== activeSessionId.slice(0, 8))
      ? activeStoreItem.title
      : (snap.title || '');
    const { currentProjectPath: _dropPrevProjPath, isolatedWorkspaceUris: _dropIsoWs, ...snapBase } = snap;

    const sideQuestions = (activeSessionId && !snap.isNewConversation)
      ? (store.sideQuestionsByParent.get(activeSessionId) || []).map((sq) => ({ ...sq }))
      : [];
    const activePhase = (!snap.isNewConversation && activeStoreItem && activeStoreItem.status === 'running' && RUNNING_PHASE_VALUES.has(activeStoreItem.runningPhase))
      ? activeStoreItem.runningPhase
      : '';
    const activeStatusLabel = (!snap.isNewConversation && activeStoreItem)
      ? statusToLabel(activeStoreItem.status, activePhase)
      : '';
    const activeBgTitle = activePhase === 'background'
      ? String(activeStoreItem?.activeBgTaskTitle || '').trim()
      : '';

    return {
      ...snapBase,
      ...(resolvedTitle ? { title: resolvedTitle } : {}),
      ...(activePhase ? { runningPhase: activePhase } : { runningPhase: '' }),
      ...(activeStatusLabel ? { statusLabel: activeStatusLabel } : {}),
      ...(activeBgTitle ? { activeBgTaskTitle: activeBgTitle } : {}),
      serverBootId: REMOTE_SERVER_BOOT_ID,
      serverBootAt: REMOTE_SERVER_BOOT_AT,
      snapSeq: ++remoteServerSnapSeq,
      currentProjectId,
      currentProjectName,
      ...(currentProjectPath ? { currentProjectPath } : {}),
      currentWorkspacePaths,
      catalogRevision,
      projectOrder: store.projectOrder.slice(),
      totalConversations: allActiveConvs.length,
      hasMoreConversations: outputConvs.length < allActiveConvs.length,
      archivedCount,
      isArchived,
      projects,
      conversations: outputConvs,
      sideQuestions,
      _activeTrajSig
    };
  }

  function listConversations(options = {}) {
    const store = getStickyStoreForDir(options.stateDir || getStateDir());
    const projectId = String(options.projectId || '').trim();
    const offset = Math.max(0, Number.parseInt(options.offset ?? 0, 10) || 0);
    const rawLimit = options.limit === undefined || options.limit === null || options.limit === '' ? 100 : Number.parseInt(options.limit, 10);
    const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? rawLimit : 0;
    const activeSessionId = String(options.activeSessionId ?? store.lastActiveSessionId ?? '').trim();

    const { items: activeItems, catalogRevision } = buildActiveCatalogItems(store, activeSessionId, null);
    let allItems = activeItems;
    if (options.includeArchived === true) {
      const archivedItems = [];
      for (const c of store.map.values()) {
        if (!c || !c.archived || store.subagentIds.has(c.id) || store.sideQuestionIds?.has(c.id)) continue;
        archivedItems.push({
          id: c.id,
          title: c.title,
          active: false,
          projectId: c.projectId || 'ungrouped',
          projectName: c.projectName || '未归属项目',
          archived: true,
          status: c.status || 'unknown',
          updatedAt: Number(c.updatedAt) || 0
        });
      }
      if (archivedItems.length > 0) {
        allItems = activeItems.concat(archivedItems);
      }
    }
    const items = projectId ? allItems.filter((c) => c.projectId === projectId) : allItems;
    const total = items.length;
    const sliced = limit > 0 ? items.slice(offset, offset + limit) : items.slice(offset);
    const isUnfilteredUnpaginated = !projectId && offset === 0 && limit === 0 && sliced.length === total;
    const authoritativeAt = Number(store.lastAuthoritativeTrajAt) || 0;
    return {
      ok: true,
      total,
      offset,
      hasMore: offset + sliced.length < total,
      filtered: Boolean(projectId),
      partial: Boolean(!isUnfilteredUnpaginated || offset + sliced.length < total),
      complete: Boolean(isUnfilteredUnpaginated && options.includeArchived === true && authoritativeAt > 0),
      authoritativeAt,
      catalogRevision,
      conversations: sliced
    };
  }

  function invalidateProjectsCache() {
    projectsCache.fetchedAt = 0;
    projectsCache.data = null;
    trajCache.at = 0;
  }

  function markViewed(sessionId, viewedAtMs = Date.now(), options = {}) {
    const sid = String(sessionId || '').trim();
    if (!sid || sid === '__new__' || sid === 'new' || sid === 'follow-desktop') return false;
    const store = getStickyStoreForDir(options.dataDir || options.stateDir);
    const item = store.map.get(sid);
    if (!item) return false;
    const prevViewMs = Number(item.lastViewedAt) || 0;
    const nextViewMs = Math.max(prevViewMs, Number(item.updatedAt) || 0, Number(viewedAtMs) || Date.now());
    const hadManualUnread = Boolean(item.manualUnread);
    if (!hadManualUnread && nextViewMs <= prevViewMs) return false;
    item.lastViewedAt = nextViewMs;
    item.manualUnread = false;
    store.map.set(sid, item);
    store.lastSig = '';
    if (options.deferPersist === true) {
      return true;
    }
    try {
      persistCatalogStore(store, Date.now());
    } catch {}
    return true;
  }

  function setConversationUnread(conversationId, unreadBool, options = {}) {
    const cid = String(conversationId || '').trim();
    if (!cid || cid === '__new__' || cid === 'new' || cid === 'follow-desktop') {
      return { ok: false, status: 400, error: '缺少有效对话 ID' };
    }
    if (typeof unreadBool !== 'boolean') {
      return { ok: false, status: 400, error: 'unread 参数必须为布尔值' };
    }
    const store = getStickyStoreForDir(options.dataDir || options.stateDir || getStateDir());
    const item = store.map.get(cid);
    if (!item) {
      return { ok: false, notFound: true, status: 404, error: '找不到目标对话' };
    }
    if (item.archived) {
      return { ok: false, status: 400, error: '已归档对话不支持标记未读' };
    }
    const nowMs = Date.now();
    if (unreadBool) {
      item.manualUnread = true;
    } else {
      item.manualUnread = false;
      item.lastViewedAt = Math.max(Number(item.lastViewedAt) || 0, Number(item.updatedAt) || 0, nowMs);
      const sqList = store.sideQuestionsByParent?.get(cid);
      if (Array.isArray(sqList) && sqList.length > 0) {
        const nextSqList = sqList.map((sq) => {
          if (!sq || sq.status === 'running' || sq.status === 'waiting') return sq;
          return {
            ...sq,
            unread: false,
            lastViewedAt: Math.max(Number(sq.lastViewedAt) || 0, Number(sq.updatedAt) || 0, nowMs)
          };
        });
        store.sideQuestionsByParent.set(cid, nextSqList);
      }
    }
    store.map.set(cid, item);
    store.lastSig = '';
    const activeSessionId = String(options.activeSessionId ?? store.lastActiveSessionId ?? '').trim();
    const { items, catalogRevision } = buildActiveCatalogItems(store, activeSessionId, null);
    store.catalogRevision = catalogRevision;
    persistCatalogStore(store, nowMs);

    const updatedItem = items.find((x) => x.id === cid);
    let unreadCount = 0;
    let completedUnreadCount = 0;
    let projectUnreadCount = 0;
    for (const x of items) {
      if (x.unread) {
        unreadCount += 1;
        if (x.projectId === item.projectId) projectUnreadCount += 1;
      }
      if (x.status === 'idle' && x.completedUnread) completedUnreadCount += 1;
    }
    return {
      ok: true,
      conversationId: cid,
      projectId: item.projectId || 'ungrouped',
      unread: Boolean(updatedItem?.unread),
      completedUnread: Boolean(updatedItem?.completedUnread),
      manualUnread: Boolean(item.manualUnread),
      unreadCount,
      completedUnreadCount,
      projectUnreadCount,
      catalogRevision,
      items
    };
  }

  function isSideQuestionId(cid, options = {}) {
    const id = String(cid || '').trim();
    if (!id) return false;
    const store = getStickyStoreForDir(options.dataDir || options.stateDir || getStateDir());
    return Boolean(store.sideQuestionIds?.has(id));
  }

  function getSideQuestionsForParent(parentId, options = {}) {
    const pid = String(parentId || '').trim();
    if (!pid) return [];
    const store = getStickyStoreForDir(options.dataDir || options.stateDir || getStateDir());
    return (store.sideQuestionsByParent?.get(pid) || []).map((x) => ({ ...x }));
  }

  function markSideQuestionRead(sideQuestionId, options = {}) {
    const sid = String(sideQuestionId || '').trim();
    if (!sid) return false;
    const store = getStickyStoreForDir(options.dataDir || options.stateDir || getStateDir());
    const pid = String(options.parentId || store.sideQuestionParents.get(sid) || '').trim();
    const list = pid ? store.sideQuestionsByParent?.get(pid) : null;
    if (!Array.isArray(list) || !list.length) return false;
    const idx = list.findIndex((x) => x && x.id === sid);
    if (idx < 0) return false;
    const target = list[idx];
    const prevViewMs = Number(target.lastViewedAt) || 0;
    const nextViewMs = Math.max(prevViewMs, Number(target.updatedAt) || 0, Number(options.viewedAt) || Date.now());
    const wasUnread = Boolean(target.unread);
    if (!wasUnread && nextViewMs <= prevViewMs) return false;
    const nextList = list.slice();
    nextList[idx] = {
      ...target,
      unread: false,
      lastViewedAt: nextViewMs
    };
    store.sideQuestionsByParent.set(pid, nextList);
    store.lastSig = '';
    const { catalogRevision } = buildActiveCatalogItems(store, store.lastActiveSessionId || '', null);
    store.catalogRevision = catalogRevision;
    if (options.deferPersist !== true) {
      try {
        persistCatalogStore(store, Date.now());
      } catch {}
    }
    return true;
  }

  function upsertSideQuestion(parentId, entry, options = {}) {
    const pid = String(parentId || '').trim();
    const sid = String(entry?.id || '').trim();
    if (!pid || !sid) return [];
    const store = getStickyStoreForDir(options.dataDir || options.stateDir || getStateDir());
    store.sideQuestionIds.add(sid);
    store.sideQuestionParents.set(sid, pid);
    store.map.delete(sid);
    const prevSq = (store.sideQuestionsByParent.get(pid) || []).find((x) => x && x.id === sid);
    const list = (store.sideQuestionsByParent.get(pid) || []).filter((x) => x && x.id !== sid);
    const nowMs = Date.now();
    const nextLastViewedAt = entry?.lastViewedAt !== undefined
      ? (Number(entry.lastViewedAt) || 0)
      : (prevSq?.lastViewedAt !== undefined ? (Number(prevSq.lastViewedAt) || 0) : Math.max(0, nowMs - 1));
    const record = {
      id: sid,
      parentId: pid,
      title: String(entry.title || prevSq?.title || '').trim().slice(0, 100),
      status: String(entry.status || 'running'),
      statusLabel: statusToLabel(entry.status || 'running'),
      updatedAt: Number(entry.updatedAt) || nowMs,
      createdAt: Number(entry.createdAt || prevSq?.createdAt) || nowMs,
      lastViewedAt: nextLastViewedAt,
      unread: Boolean(entry.unread),
      stepCount: Number(entry.stepCount ?? prevSq?.stepCount) || 0
    };
    list.push(record);
    store.sideQuestionsByParent.set(pid, list);
    store.lastSig = '';
    const { catalogRevision } = buildActiveCatalogItems(store, store.lastActiveSessionId || '', null);
    store.catalogRevision = catalogRevision;
    persistCatalogStore(store, nowMs);
    return list.map((x) => ({ ...x }));
  }

  function removeSideQuestion(sideQuestionId, options = {}) {
    const sid = String(sideQuestionId || '').trim();
    if (!sid) return { ok: false, parentId: '' };
    const store = getStickyStoreForDir(options.dataDir || options.stateDir || getStateDir());
    const pid = String(options.parentId || store.sideQuestionParents.get(sid) || '').trim();
    let changed = false;
    if (pid && store.sideQuestionsByParent.has(pid)) {
      const prev = store.sideQuestionsByParent.get(pid) || [];
      const next = prev.filter((x) => x && x.id !== sid);
      if (next.length !== prev.length) {
        if (next.length) store.sideQuestionsByParent.set(pid, next);
        else store.sideQuestionsByParent.delete(pid);
        changed = true;
      }
    } else {
      for (const [k, arr] of store.sideQuestionsByParent.entries()) {
        const next = (arr || []).filter((x) => x && x.id !== sid);
        if (next.length !== (arr || []).length) {
          if (next.length) store.sideQuestionsByParent.set(k, next);
          else store.sideQuestionsByParent.delete(k);
          changed = true;
        }
      }
    }
    if (store.sideQuestionIds.has(sid)) {
      store.sideQuestionIds.add(sid);
    }
    if (changed) {
      store.lastSig = '';
      const { catalogRevision } = buildActiveCatalogItems(store, store.lastActiveSessionId || '', null);
      store.catalogRevision = catalogRevision;
      persistCatalogStore(store, Date.now());
    }
    return { ok: true, parentId: pid, removed: changed };
  }

  function getCachedTrajectorySig(sessionId) {
    const sid = String(sessionId || '').trim();
    if (!sid || !trajCache?.data?.summaries) return '';
    const sum = trajCache.data.summaries[sid];
    if (!sum || typeof sum !== 'object') return '';
    return `${sum.status || ''}|${sum.stepCount ?? ''}|${sum.lastModifiedTime || ''}`;
  }

  function getCachedTrajectoryMeta(sessionId) {
    const sid = String(sessionId || '').trim();
    if (!sid || !trajCache?.data?.summaries) return null;
    const sum = trajCache.data.summaries[sid];
    if (!sum || typeof sum !== 'object') return null;
    return {
      trajSig: `${sum.status || ''}|${sum.stepCount ?? ''}|${sum.lastModifiedTime || ''}`,
      stepCount: Number(sum.stepCount || 0) || 0,
      status: String(sum.status || '').trim(),
      title: String(sum?.annotations?.title || sum?.summary || '').trim()
    };
  }

  function getProjectOrder(options = {}) {
    const store = getStickyStoreForDir(options.dataDir || options.stateDir || getStateDir());
    return store.projectOrder.slice();
  }

  function parseOrderScopePageEpoch(scopeStr) {
    const m = String(scopeStr || '').trim().match(/:([0-9a-z]{6,16})-[0-9a-z]+$/i);
    if (!m) return 0;
    const parsed = Number.parseInt(m[1], 36);
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : 0;
  }

  function registerOrderScope(clientId, orderScopeId, options = {}) {
    const cid = String(clientId || '').trim().slice(0, 128);
    const scope = String(orderScopeId || '').trim().slice(0, 128);
    if (!cid || !scope) return 0;
    const store = getStickyStoreForDir(options.dataDir || options.stateDir || getStateDir());
    if (!(store.orderScopeBirthMap instanceof Map)) store.orderScopeBirthMap = new Map();
    const key = `${cid}::${scope}`;
    if (store.orderScopeBirthMap.has(key)) {
      return store.orderScopeBirthMap.get(key);
    }
    const birthSeq = (Number(store.nextOrderScopeBirthSeq) || 0) + 1;
    store.nextOrderScopeBirthSeq = birthSeq;
    while (store.orderScopeBirthMap.size >= 2000) {
      const oldestKey = store.orderScopeBirthMap.keys().next().value;
      if (oldestKey === undefined) break;
      store.orderScopeBirthMap.delete(oldestKey);
    }
    store.orderScopeBirthMap.set(key, birthSeq);
    return birthSeq;
  }

  function setProjectOrder(orderedIds, options = {}) {
    if (!Array.isArray(orderedIds)) {
      throw Object.assign(new Error('projectOrder 必须是项目 ID 数组'), { status: 400 });
    }
    if (orderedIds.length > MAX_PROJECT_ORDER_REQUEST) {
      throw Object.assign(new Error(`projectOrder 请求数组长度超出上限 (${MAX_PROJECT_ORDER_REQUEST})`), { status: 400 });
    }
    for (const item of orderedIds) {
      if (typeof item !== 'string') {
        throw Object.assign(new Error('projectOrder 包含非字符串的项目 ID'), { status: 400 });
      }
    }
    const store = getStickyStoreForDir(options.dataDir || options.stateDir || getStateDir());
    if (!(store.clientOrderSeqMap instanceof Map)) {
      store.clientOrderSeqMap = new Map();
    }
    if (!(store.clientActiveOrderCursorMap instanceof Map)) {
      store.clientActiveOrderCursorMap = new Map();
    }
    if (!(store.orderScopeBirthMap instanceof Map)) {
      store.orderScopeBirthMap = new Map();
    }
    const reqClientId = String(options.clientId || '').trim().slice(0, 128);
    const reqOrderScope = String(options.orderScopeId || reqClientId || '').trim().slice(0, 128);
    const reqClientSeq = Number.isInteger(options.clientOrderSeq) && options.clientOrderSeq > 0 ? options.clientOrderSeq : 0;
    const reqPageEpoch = (Number.isSafeInteger(options.clientPageEpoch) && options.clientPageEpoch > 0)
      ? options.clientPageEpoch
      : parseOrderScopePageEpoch(reqOrderScope);
    const reqScopeBirth = (reqClientId && reqOrderScope)
      ? (store.orderScopeBirthMap.get(`${reqClientId}::${reqOrderScope}`) || 0)
      : 0;
    if (reqClientId && reqOrderScope) {
      const activeCursor = store.clientActiveOrderCursorMap.get(reqClientId);
      if (activeCursor && activeCursor.scopeId && activeCursor.scopeId !== reqOrderScope) {
        const isOlderByBirth = reqScopeBirth > 0 && activeCursor.scopeBirthSeq > 0 && reqScopeBirth < activeCursor.scopeBirthSeq;
        const isOlderByEpoch = reqPageEpoch > 0 && activeCursor.pageEpoch > 0 && reqPageEpoch < activeCursor.pageEpoch;
        // 若新页面已通过快照登记了更新的 birthSeq 而迟到旧请求甚至未登记且无更高 pageEpoch，同样拦截旧实例覆盖
        const isUnregisteredAgainstNewerBirth = reqScopeBirth === 0 && activeCursor.scopeBirthSeq > 0 && !(reqPageEpoch > 0 && reqPageEpoch > activeCursor.pageEpoch);
        if (isOlderByBirth || isOlderByEpoch || isUnregisteredAgainstNewerBirth) {
          return {
            ok: true,
            staleIgnored: true,
            projectOrder: store.projectOrder.slice(),
            catalogRevision: store.catalogRevision || ''
          };
        }
      }
    }
    if (reqOrderScope && reqClientSeq > 0) {
      const lastAcceptedSeq = store.clientOrderSeqMap.get(reqOrderScope) || 0;
      if (reqClientSeq <= lastAcceptedSeq) {
        return {
          ok: true,
          staleIgnored: true,
          projectOrder: store.projectOrder.slice(),
          catalogRevision: store.catalogRevision || ''
        };
      }
    }
    const { metaMap: projectsMeta, excludedIds: excludedProjectIds, archivedIds: archivedProjectIds } = loadProjectsMetaFromDisk(options, projectsCache);
    const cleaned = [];
    const seen = new Set();
    for (const rawPid of orderedIds) {
      const pid = rawPid.trim();
      if (!isOrderableProjectId(pid) || archivedProjectIds.has(pid) || excludedProjectIds.has(pid)) continue;
      if (!seen.has(pid)) {
        seen.add(pid);
        cleaned.push(pid);
      }
    }
    // 收集既有已知项目，确保客户端提交部分可见项目顺序时绝不丢弃任何未显式传参的既有有效项目
    const existingCandidates = [];
    const existingCandidateSet = new Set();
    const pushExistingCandidate = (rawId) => {
      const id = String(rawId || '').trim();
      if (isOrderableProjectId(id) && !archivedProjectIds.has(id) && !excludedProjectIds.has(id) && !existingCandidateSet.has(id)) {
        existingCandidateSet.add(id);
        existingCandidates.push(id);
      }
    };
    for (const pid of store.projectOrder) {
      pushExistingCandidate(pid);
    }
    const metaSorted = Array.from(projectsMeta.values())
      .filter((p) => p && isOrderableProjectId(p.id) && !archivedProjectIds.has(p.id) && !excludedProjectIds.has(p.id))
      .sort((a, b) => ((Number(b.mtimeMs) || 0) - (Number(a.mtimeMs) || 0)) || String(a.name || '').localeCompare(String(b.name || ''), 'zh-Hans-CN'));
    for (const p of metaSorted) {
      pushExistingCandidate(p.id);
    }
    const persistedConvsSorted = Array.from(store.map.values())
      .filter((c) => c && !c.archived && !store.subagentIds.has(c.id))
      .sort((a, b) => ((Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0)) || String(a.id || '').localeCompare(String(b.id || '')));
    for (const c of persistedConvsSorted) {
      pushExistingCandidate(c.projectId);
    }

    if (orderedIds.length === 0 && existingCandidates.length > 0) {
      throw Object.assign(new Error('projectOrder 不能为空'), { status: 400 });
    }
    if (orderedIds.length > 0 && cleaned.length === 0) {
      throw Object.assign(new Error('未提供有效的可排序项目 ID'), { status: 400 });
    }

    const mergedOrder = [...cleaned];
    for (const pid of existingCandidates) {
      if (!seen.has(pid)) {
        seen.add(pid);
        mergedOrder.push(pid);
      }
    }
    // 严禁对合并后的权威顺序静默截断，确保超过 500 个项目时也不会丢失保底追加项或引发振荡跳顶
    if (reqOrderScope && reqClientSeq > 0) {
      if (store.clientOrderSeqMap.has(reqOrderScope)) store.clientOrderSeqMap.delete(reqOrderScope);
      while (store.clientOrderSeqMap.size >= 500) {
        const oldestCid = store.clientOrderSeqMap.keys().next().value;
        if (oldestCid === undefined) break;
        store.clientOrderSeqMap.delete(oldestCid);
      }
      store.clientOrderSeqMap.set(reqOrderScope, reqClientSeq);
    }
    if (reqClientId && reqOrderScope) {
      const committedBirth = reqScopeBirth || registerOrderScope(reqClientId, reqOrderScope, options);
      if (store.clientActiveOrderCursorMap.has(reqClientId)) {
        store.clientActiveOrderCursorMap.delete(reqClientId);
      }
      while (store.clientActiveOrderCursorMap.size >= 500) {
        const oldestKey = store.clientActiveOrderCursorMap.keys().next().value;
        if (oldestKey === undefined) break;
        store.clientActiveOrderCursorMap.delete(oldestKey);
      }
      store.clientActiveOrderCursorMap.set(reqClientId, {
        scopeId: reqOrderScope,
        scopeBirthSeq: committedBirth,
        pageEpoch: reqPageEpoch,
        seq: reqClientSeq
      });
    }
    store.projectOrder = mergedOrder;
    store.projectOrderInitialized = true;
    store.nextOrderOpSeq = (Number(store.nextOrderOpSeq) || 0) + 1;
    store.lastManualOrderSeq = store.nextOrderOpSeq;
    store.createdSeqByPid.clear();
    store.lastSig = '';
    const { catalogRevision } = buildActiveCatalogItems(store, store.lastActiveSessionId || '', null);
    store.catalogRevision = catalogRevision;
    persistCatalogStore(store, Date.now());
    return {
      ok: true,
      projectOrder: store.projectOrder.slice(),
      catalogRevision
    };
  }

  function reserveCreateOrderSeq(options = {}) {
    const store = getStickyStoreForDir(options.dataDir || options.stateDir || getStateDir());
    store.nextOrderOpSeq = (Number(store.nextOrderOpSeq) || 0) + 1;
    return store.nextOrderOpSeq;
  }

  async function prependProjectOrder(projectId, options = {}) {
    const pid = String(projectId || '').trim();
    if (!isOrderableProjectId(pid)) return null;
    const store = getStickyStoreForDir(options.dataDir || options.stateDir || getStateDir());
    const hasExplicitSeq = Number.isInteger(options.createSeq) && options.createSeq > 0;
    if (hasExplicitSeq && options.createSeq > (Number(store.nextOrderOpSeq) || 0)) {
      store.nextOrderOpSeq = options.createSeq;
    }
    const effCreateSeq = hasExplicitSeq
      ? options.createSeq
      : ((store.nextOrderOpSeq = (Number(store.nextOrderOpSeq) || 0) + 1));

    // 第一阶段（同步原子落定，零 await 窗口）：立即将新项目按发起序号插入最新顺序并持久化，绝不在后续异步等待后重写覆盖
    const { metaMap: projectsMeta, excludedIds: excludedProjectIds, archivedIds: archivedProjectIds } = loadProjectsMetaFromDisk(
      { ...options, bypassCache: true },
      projectsCache
    );
    if (projectsMeta.get(pid)?.name) {
      store.projectNames.set(pid, projectsMeta.get(pid).name);
    }
    const manualOccurredAfterStart = (Number(store.lastManualOrderSeq) || 0) > effCreateSeq;
    if (!manualOccurredAfterStart) {
      store.createdSeqByPid.set(pid, effCreateSeq);
    }

    if (!store.projectOrderInitialized) {
      const seedBucketMap = new Map();
      const upsertSeedBucket = (rawId, rawName, activeAt = 0) => {
        const id = String(rawId || '').trim();
        if (!id || id === pid || !isOrderableProjectId(id) || archivedProjectIds.has(id) || excludedProjectIds.has(id)) return;
        const ts = Number(activeAt) || 0;
        const nm = String(rawName || '').trim() || id;
        if (nm) store.projectNames.set(id, nm);
        const prev = seedBucketMap.get(id);
        if (!prev) {
          seedBucketMap.set(id, { id, name: nm, lastActiveAt: ts });
        } else {
          if (ts > prev.lastActiveAt) prev.lastActiveAt = ts;
          if ((!prev.name || prev.name === id) && nm && nm !== id) prev.name = nm;
        }
      };
      for (const p of projectsMeta.values()) {
        if (p) upsertSeedBucket(p.id, p.name, p.mtimeMs);
      }
      for (const c of store.map.values()) {
        if (!c || c.archived || store.subagentIds.has(c.id)) continue;
        upsertSeedBucket(c.projectId, c.projectName, c.updatedAt);
      }
      const syncSeedIds = Array.from(seedBucketMap.values())
        .sort((a, b) => (b.lastActiveAt - a.lastActiveAt) || a.name.localeCompare(b.name, 'zh-Hans-CN'))
        .map((b) => b.id);
      store.projectOrder = [pid, ...syncSeedIds];
      store.projectOrderInitialized = true;
    } else {
      const pruned = store.projectOrder.filter((id) => isOrderableProjectId(id) && !archivedProjectIds.has(id) && !excludedProjectIds.has(id));
      if (manualOccurredAfterStart && pruned.includes(pid)) {
        // 等待期间用户已包含该项目完成手动排序，严格保留手动位置不覆盖
        store.projectOrder = pruned;
      } else if (manualOccurredAfterStart) {
        // 请求发起后发生了手动排序，而当时该项目尚未入库：排在比它更新的建项之后、若手动排序更晚则不破坏手动排定项且置于末尾保底（或若无手动覆盖则按序号插入）
        // 注意：若用户在建项途中显式设定了顶层手动顺序，将迟到完成的并发建项追加在手动顺序末尾可确保用户刚排好的前排顺序不被迟到请求顶掉
        store.projectOrder = [...pruned, pid];
      } else {
        const withoutPid = pruned.filter((id) => id !== pid);
        let insertIdx = 0;
        while (insertIdx < withoutPid.length) {
          const frontId = withoutPid[insertIdx];
          const frontSeq = Number(store.createdSeqByPid.get(frontId)) || 0;
          if (frontSeq > effCreateSeq) {
            insertIdx += 1;
          } else {
            break;
          }
        }
        withoutPid.splice(insertIdx, 0, pid);
        store.projectOrder = withoutPid;
      }
    }
    store.lastSig = '';
    const { catalogRevision: syncRev } = buildActiveCatalogItems(store, store.lastActiveSessionId || '', null);
    store.catalogRevision = syncRev;
    persistCatalogStore(store, Date.now());

    // 第二阶段（可选冷启动异步回填）：仅在仍有未完成首轮回填的 RPC 通道时拉取，返回后基于最新实时状态仅将未知纯 RPC 旧项目追加在末尾，绝不覆盖等待期间已锁定的顺序、手动排序或初始化标记
    if (!store.rpcTrajSeeded || !store.rpcListSeeded) {
      const trajData = await fetchTrajectories({ ...options, bypassCache: true }).catch(() => null);
      if (trajData && (trajData.trajOk || trajData.listOk)) {
        const { metaMap: freshMeta, excludedIds: freshExcluded, archivedIds: freshArchived } = loadProjectsMetaFromDisk(
          { ...options, bypassCache: true },
          projectsCache
        );
        const liveOrder = store.projectOrder.filter((id) => isOrderableProjectId(id) && !freshArchived.has(id) && !freshExcluded.has(id));
        const liveSet = new Set(liveOrder);
        const lateBucketMap = new Map();
        const addLateCandidate = (rawId, rawName, activeAt = 0) => {
          const id = String(rawId || '').trim();
          if (!id || liveSet.has(id) || freshMeta.has(id)) return;
          if (!isOrderableProjectId(id) || freshArchived.has(id) || freshExcluded.has(id)) return;
          const ts = Number(activeAt) || 0;
          const nm = String(rawName || '').trim() || id;
          if (nm) store.projectNames.set(id, nm);
          const prev = lateBucketMap.get(id);
          if (!prev) {
            lateBucketMap.set(id, { id, name: nm, lastActiveAt: ts });
          } else {
            if (ts > prev.lastActiveAt) prev.lastActiveAt = ts;
            if ((!prev.name || prev.name === id) && nm && nm !== id) prev.name = nm;
          }
        };
        if (!store.rpcListSeeded && trajData.listOk) {
          for (const rpcPid of (trajData.projectIds || [])) {
            const cleanRpcPid = String(rpcPid || '').trim();
            addLateCandidate(cleanRpcPid, cleanRpcPid === 'default-cli-project' ? 'CLI Project' : cleanRpcPid, 0);
          }
        }
        if (!store.rpcTrajSeeded && trajData.trajOk) {
          const rpcSummaries = trajData.summaries && typeof trajData.summaries === 'object' ? trajData.summaries : {};
          for (const [cid, sum] of Object.entries(rpcSummaries)) {
            if (!sum || typeof sum !== 'object') continue;
            if (sum?.annotations?.archived || sum?.trajectoryMetadata?.archived) continue;
            const subCheck = inspectSubagentRecord(cid, sum, null, store.subagentIds, store.subagentRoots);
            if (subCheck.isSub) continue;
            const rawTrajPid = String(sum?.trajectoryMetadata?.projectId || '').trim();
            const effPid = (!isSyntheticProjectId(rawTrajPid) && rawTrajPid)
              ? rawTrajPid
              : matchWorkspaceToProjectId(sum, freshMeta, options);
            const mtime = sum.lastModifiedTime ? (Date.parse(sum.lastModifiedTime) || 0) : 0;
            addLateCandidate(effPid, freshMeta.get(effPid)?.name || effPid, mtime);
          }
        }
        const lateIds = Array.from(lateBucketMap.values())
          .sort((a, b) => (b.lastActiveAt - a.lastActiveAt) || a.name.localeCompare(b.name, 'zh-Hans-CN'))
          .map((b) => b.id);
        const prevKeyAfter = store.projectOrder.join(',');
        const prevTrajFlag = Boolean(store.rpcTrajSeeded);
        const prevListFlag = Boolean(store.rpcListSeeded);
        store.projectOrder = lateIds.length > 0 ? [...liveOrder, ...lateIds] : liveOrder;
        if (trajData.trajOk) store.rpcTrajSeeded = true;
        if (trajData.listOk) store.rpcListSeeded = true;
        if (
          store.projectOrder.join(',') !== prevKeyAfter ||
          Boolean(store.rpcTrajSeeded) !== prevTrajFlag ||
          Boolean(store.rpcListSeeded) !== prevListFlag
        ) {
          store.lastSig = '';
          const { catalogRevision: nextRev } = buildActiveCatalogItems(store, store.lastActiveSessionId || '', null);
          store.catalogRevision = nextRev;
          persistCatalogStore(store, Date.now());
        }
      }
    }
    return store.projectOrder.slice();
  }

  function applyConversationMutation(conversationId, patch = {}, options = {}) {
    const cid = String(conversationId || '').trim();
    if (!cid) return { ok: false, updated: false };
    const store = getStickyStoreForDir(options.stateDir || options.dataDir || getStateDir());
    if (store.sideQuestionIds?.has(cid) || store.subagentIds?.has(cid)) return { ok: false, updated: false };
    trajCache.at = 0;
    trajCache.data = null;
    const prev = store.map.get(cid);
    const nowMs = Date.now();
    let changed = false;
    if (prev) {
      const next = { ...prev };
      if (typeof patch.title === 'string' && patch.title.trim()) {
        const cleanTitle = patch.title.trim().slice(0, 100);
        if (next.title !== cleanTitle) {
          next.title = cleanTitle;
          changed = true;
        }
      }
      if (typeof patch.archived === 'boolean' && Boolean(next.archived) !== patch.archived) {
        next.archived = patch.archived;
        if (patch.archived) {
          next.pinned = false;
          next.manualUnread = false;
        }
        changed = true;
      }
      if (typeof patch.pinned === 'boolean' && Boolean(next.pinned) !== patch.pinned) {
        next.pinned = patch.pinned;
        changed = true;
      }
      if (changed) {
        store.map.set(cid, next);
      }
    } else if (patch.archived === false || (options.seedItem && typeof options.seedItem === 'object')) {
      const seed = (options.seedItem && typeof options.seedItem === 'object') ? options.seedItem : {};
      const pid = String(seed.projectId || 'ungrouped').trim() || 'ungrouped';
      store.map.set(cid, {
        id: cid,
        title: String(patch.title || seed.title || cid.slice(0, 8)).trim().slice(0, 100),
        projectId: pid,
        projectName: String(seed.projectName || store.projectNames.get(pid) || (pid === 'ungrouped' ? '未归属项目' : pid)),
        pinned: typeof patch.pinned === 'boolean' ? patch.pinned : Boolean(seed.pinned),
        archived: typeof patch.archived === 'boolean' ? patch.archived : false,
        updatedAt: Number(seed.updatedAt) || nowMs,
        lastViewedAt: nowMs,
        status: 'idle',
        statusLabel: '空闲',
        stepCount: Number(seed.stepCount) || 0
      });
      changed = true;
    }
    if (changed) {
      store.lastSig = '';
      const { catalogRevision: nextRev } = buildActiveCatalogItems(store, store.lastActiveSessionId || '', null);
      store.catalogRevision = nextRev;
      persistCatalogStore(store, nowMs);
    }
    return { ok: true, updated: changed, catalogRevision: store.catalogRevision };
  }

  function removeConversationFromCatalog(conversationId, options = {}) {
    const cid = String(conversationId || '').trim();
    if (!cid) return { ok: false, removed: false, folderPruned: false };
    const stateDir = options.stateDir || options.dataDir || getStateDir();
    const store = getStickyStoreForDir(stateDir);
    if (store.sideQuestionIds?.has(cid) || store.subagentIds?.has(cid)) return { ok: false, removed: false, folderPruned: false };
    trajCache.at = 0;
    trajCache.data = null;
    if (store.reconcileListById instanceof Map) {
      store.reconcileListById.delete(cid);
    }
    const removed = pruneConversationEntryInStore(store, cid);
    if (removed) {
      store.lastSig = '';
      const { catalogRevision: nextRev } = buildActiveCatalogItems(store, store.lastActiveSessionId || '', null);
      store.catalogRevision = nextRev;
      persistCatalogStore(store, Date.now());
    }
    let folderPruned = false;
    try {
      const prunedRes = pruneConversationIdsFromFolders([cid], { stateDir: store.dir || stateDir });
      folderPruned = Boolean(prunedRes?.changed);
    } catch {}
    return { ok: true, removed, folderPruned, catalogRevision: store.catalogRevision };
  }

  function getCatalogSnapshotForDir(options = {}) {
    const store = getStickyStoreForDir(options.stateDir || options.dataDir || getStateDir());
    return {
      items: Array.from(store.map.values()).map((c) => ({ ...c })),
      subagentIds: new Set(store.subagentIds),
      sideQuestionIds: new Set(store.sideQuestionIds || []),
      sideQuestionParents: new Map(store.sideQuestionParents || []),
      projectNames: new Map(store.projectNames)
    };
  }

  function listSubagentsForRoot(rootId, options = {}) {
    const rid = String(rootId || '').trim();
    if (!rid) return [];
    const store = getStickyStoreForDir(options.stateDir || options.dataDir || getStateDir());
    return (store.subagentsByRoot?.get?.(rid) || []).map((sa) => ({ ...sa }));
  }

  function assertSubagentOwnership(subId, parentId, options = {}) {
    const sid = String(subId || '').trim();
    const pid = String(parentId || '').trim();
    if (!sid || !pid || sid === pid) return false;
    const store = getStickyStoreForDir(options.stateDir || options.dataDir || getStateDir());
    const mappedRoot = store.subagentRoots?.get?.(sid);
    if (mappedRoot && mappedRoot === pid) return true;
    const list = store.subagentsByRoot?.get?.(pid);
    if (Array.isArray(list) && list.some((sa) => sa && sa.id === sid)) return true;
    return false;
  }

  function isSubagentId(conversationId, options = {}) {
    const cid = String(conversationId || '').trim();
    if (!cid) return false;
    const store = getStickyStoreForDir(options.stateDir || options.dataDir || getStateDir());
    return Boolean(store.subagentIds?.has?.(cid));
  }

  function getCacheStats() {
    let storeMapSize = 0;
    let subagentStatesSize = 0;
    let subagentIdsSize = 0;
    for (const store of registryByDir.values()) {
      storeMapSize += store?.map?.size || 0;
      subagentStatesSize += store?.subagentStates?.size || 0;
      subagentIdsSize += store?.subagentIds?.size || 0;
    }
    return {
      storesCount: registryByDir.size,
      storeMapSize,
      waitingProbeCacheSize: waitingProbeCache.size,
      trackedBgTasksSize: trackedActiveBgTasks.size,
      subagentStatesSize,
      subagentIdsSize,
      trajCacheAgeMs: trajCache.at > 0 ? Math.max(0, Date.now() - trajCache.at) : -1
    };
  }

  return {
    enrichSnapshot,
    listConversations,
    invalidateProjectsCache,
    invalidateWaitingProbe,
    markViewed,
    setConversationUnread,
    listSubagentsForRoot,
    assertSubagentOwnership,
    isSubagentId,
    isSideQuestionId,
    getSideQuestionsForParent,
    markSideQuestionRead,
    upsertSideQuestion,
    removeSideQuestion,
    getCachedTrajectorySig,
    getCachedTrajectoryMeta,
    getProjectOrder,
    registerOrderScope,
    setProjectOrder,
    reserveCreateOrderSeq,
    prependProjectOrder,
    applyConversationMutation,
    removeConversationFromCatalog,
    getCatalogSnapshotForDir,
    getCacheStats
  };
}

const defaultCatalogStore = createSessionCatalogStore();

async function enrichSnapshotWithCatalog(snap, options = {}) {
  const withCatalog = await defaultCatalogStore.enrichSnapshot(snap, options);
  return await getHistoryDeps().defaultHistoryManager.enrichMessages(withCatalog, options);
}

function listCatalogConversations(options = {}) {
  return defaultCatalogStore.listConversations(options);
}

function setCatalogProjectOrder(orderedIds, options = {}) {
  return defaultCatalogStore.setProjectOrder(orderedIds, options);
}


  function nextRemoteServerSnapSeq() {
    return ++remoteServerSnapSeq;
  }

  return {
    INTERNAL_EMPTY_PROJECT_IDS,
    REMOTE_SERVER_BOOT_AT,
    REMOTE_SERVER_BOOT_ID,
    nextRemoteServerSnapSeq,
    isCatalogTestEnv,
    CREDIBLE_TRAJ_IDLE_STATUSES,
    RUNNING_PHASE_VALUES,
    normalizeTrajectoryStatus,
    statusToLabel,
    parseIsoTimestampMs,
    safeDecodeURIComponent,
    decodeFileUriToPath,
    isSyntheticProjectId,
    extractTrajectoryWorkspacePaths,
    matchWorkspaceToProjectId,
    loadProjectsMetaFromDisk,
    withRaceTimeout,
    resolveLocalApi,
    classifyLanguageServerRpcError,
    isConversationNotFoundError,
    runRpcCallDetailed,
    callLocalLanguageServerDetailed,
    callLocalLanguageServer,
    inspectSubagentRecord,
    isSideQuestionTrajectory,
    isInternalHiddenTrajectory,
    isAuthoritativeTrajectoryResponse,
    createSessionCatalogStore,
    defaultCatalogStore,
    enrichSnapshotWithCatalog,
    listCatalogConversations,
    setCatalogProjectOrder
  };
}

module.exports = { createCatalogDomain };
