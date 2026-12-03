'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const SCHEMA_VERSION = 1;
const MAX_TERMINAL_HISTORY = 50;
const CLAIM_STALE_MS = 60000;
const RETRY_BACKOFF_MS = 5000;
const MAX_RETRY_COUNT = 2;
const DLOCK_STALE_MS = 15000;
const DLOCK_TIMEOUT_MS = 5000;
const DLOCK_POLL_MS = 15;

function validateProjectId(raw) {
  const val = String(raw || '').trim();
  if (!/^[a-z0-9][a-z0-9.-]*$/.test(val)) {
    throw Object.assign(new Error(`非法项目 ID: ${String(raw || '')}`), { status: 400 });
  }
  return val;
}

function parseScopes(raw) {
  const text = String(raw ?? '').trim().replace(/^['"]|['"]$/g, '').trim();
  if (!text || text === '*') return ['*'];
  const parts = text.split(',').map((p) => p.trim().replace(/^['"]|['"]$/g, '').trim());
  if (parts.some((p) => !p)) {
    throw new Error(`scope 包含空项: ${String(raw)}`);
  }
  if (parts.includes('*')) {
    throw new Error(`"*" 不能与其他 scope 混用: ${String(raw)}`);
  }
  const result = [];
  const seen = new Set();
  for (const orig of parts) {
    let p = orig;
    if (p.includes('\\') || p.startsWith('/')) {
      throw new Error(`scope 必须是相对路径: ${orig}`);
    }
    while (p.startsWith('./')) p = p.slice(2);
    while (p.endsWith('/**') || p.endsWith('/*') || p.endsWith('/')) {
      if (p.endsWith('/**')) p = p.slice(0, -3);
      else if (p.endsWith('/*')) p = p.slice(0, -2);
      else p = p.slice(0, -1);
    }
    if (!p || p === '.' || p === '..') {
      throw new Error(`scope 路径非法: ${String(raw)}`);
    }
    const segs = p.split('/');
    if (segs.some((s) => !s || s === '.' || s === '..')) {
      throw new Error(`scope 不能包含 "."、".." 或空目录段: ${p}`);
    }
    if (/[*?[\]]/.test(p)) {
      throw new Error(`scope 仅支持目录或文件路径前缀，不支持通配符: ${p}`);
    }
    const norm = segs.join('/');
    if (!seen.has(norm)) {
      seen.add(norm);
      result.push(segs);
    }
  }
  return result;
}

function normalizeScopeStr(raw) {
  const parsed = parseScopes(raw);
  if (parsed.length === 1 && parsed[0] === '*') return '*';
  return parsed.map((segs) => segs.join('/')).join(',');
}

function scopesOverlap(scopeA, scopeB) {
  const pa = parseScopes(scopeA);
  const pb = parseScopes(scopeB);
  if ((pa.length === 1 && pa[0] === '*') || (pb.length === 1 && pb[0] === '*')) return true;
  for (const s1 of pa) {
    for (const s2 of pb) {
      const minLen = Math.min(s1.length, s2.length);
      let prefixMatch = true;
      for (let i = 0; i < minLen; i++) {
        if (s1[i] !== s2[i]) {
          prefixMatch = false;
          break;
        }
      }
      if (prefixMatch) return true;
    }
  }
  return false;
}

function extractTopField(text, key) {
  const m = String(text || '').match(new RegExp(`^${key}:[ \\t]*(.*)$`, 'm'));
  if (!m) return '';
  return m[1].split(' #', 1)[0].trim().replace(/^['"]|['"]$/g, '');
}

function parseProjectLockYaml(content, nowMs = Date.now()) {
  const text = String(content || '');
  const project = extractTopField(text, 'project');
  if (!text.trim()) {
    return { project, mode: 'exclusive', holders: [], hasExpiredHolder: false, parseError: 'empty_lock' };
  }
  if (/^holders:[ \t]*\[\][ \t]*$/m.test(text)) {
    return { project, mode: 'exclusive', holders: [], hasExpiredHolder: false, parseError: null };
  }
  const mode = extractTopField(text, 'mode');
  if (mode !== 'exclusive' && mode !== 'shared') {
    return { project, mode: mode || 'unknown', holders: [], hasExpiredHolder: false, parseError: 'invalid_mode' };
  }
  const blockMatch = text.match(/^holders:[ \t]*\r?\n((?:[ \t]+[^\r\n]*\r?\n?|[ \t]*\r?\n)*)/m);
  if (!blockMatch) {
    return { project, mode, holders: [], hasExpiredHolder: false, parseError: 'missing_holders_block' };
  }
  const rawHolders = [];
  let cur = null;
  for (const line of blockMatch[1].split(/\r?\n/)) {
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    const itemStart = line.match(/^[ \t]+-[ \t]+([a-z_]+):[ \t]*(.*)$/);
    if (itemStart) {
      if (cur) rawHolders.push(cur);
      cur = { [itemStart[1]]: itemStart[2].trim().replace(/^['"]|['"]$/g, '') };
      continue;
    }
    const kv = line.match(/^[ \t]+([a-z_]+):[ \t]*(.*)$/);
    if (kv && cur) {
      cur[kv[1]] = kv[2].trim().replace(/^['"]|['"]$/g, '');
      continue;
    }
    return { project, mode, holders: [], hasExpiredHolder: false, parseError: 'malformed_holders_line' };
  }
  if (cur) rawHolders.push(cur);
  if (!rawHolders.length || (mode === 'exclusive' && rawHolders.length !== 1)) {
    return { project, mode, holders: [], hasExpiredHolder: false, parseError: 'invalid_holders_count' };
  }

  const topSince = extractTopField(text, 'since');
  const topExpires = extractTopField(text, 'expires');
  const parsed = [];
  let hasExpiredHolder = false;

  for (const h of rawHolders) {
    if (!h.agent || !h.host || !h.task) {
      return { project, mode, holders: [], hasExpiredHolder: false, parseError: 'missing_holder_fields' };
    }
    let normScope = '*';
    try {
      normScope = normalizeScopeStr(h.scope || '*');
    } catch {
      return { project, mode, holders: [], hasExpiredHolder: false, parseError: 'invalid_holder_scope' };
    }
    const hSince = h.since || topSince;
    const hExpires = h.expires || topExpires;
    const expMs = Date.parse(hExpires);
    const expired = !Number.isFinite(expMs) || expMs <= nowMs;
    if (expired) hasExpiredHolder = true;
    parsed.push({
      agent: h.agent,
      host: h.host,
      task: h.task,
      scope: normScope,
      since: hSince,
      expires: hExpires,
      expired
    });
  }

  return { project, mode, holders: parsed, hasExpiredHolder, parseError: null };
}

function canAcquireLock(lockState, reqScope = '*', reqClient = '', reqHost = '') {
  if (!lockState || lockState.parseError || lockState.hasExpiredHolder) return false;
  const holders = Array.isArray(lockState.holders) ? lockState.holders : [];
  if (holders.length === 0) return true;
  let normReq = '*';
  try {
    normReq = normalizeScopeStr(reqScope || '*');
  } catch {
    return false;
  }
  const cli = String(reqClient || '').trim().toLowerCase();
  const host = String(reqHost || '').trim();
  if (lockState.mode === 'shared' && normReq !== '*' && cli && host) {
    return holders.every((h) => (
      String(h.agent || '').trim().toLowerCase() === cli
      && String(h.host || '').trim() === host
      && h.scope !== '*'
      && !scopesOverlap(normReq, h.scope)
    ));
  }
  return false;
}

function itemsConflictForRelay(cand, active, defaultHost = '') {
  if (!cand || !active) return true;
  let normCand = '*';
  let normActive = '*';
  try {
    normCand = normalizeScopeStr(cand.scope || '*');
    normActive = normalizeScopeStr(active.scope || '*');
  } catch {
    return true;
  }
  if (normCand === '*' || normActive === '*') return true;
  if (scopesOverlap(normCand, normActive)) return true;
  const candClient = String(cand.client || '').trim().toLowerCase();
  const activeClient = String(active.client || '').trim().toLowerCase();
  const candHost = String(cand.host || defaultHost || '').trim();
  const activeHost = String(active.host || defaultHost || '').trim();
  if (!candClient || !activeClient || candClient !== activeClient) return true;
  if (!candHost || !activeHost || candHost !== activeHost) return true;
  return false;
}

function hasConflictingActiveRelay(items, candidate, nowMs, cfg) {
  const defaultHost = String(cfg?.hostId || '').trim();
  const cooldownMs = Number(cfg?.dispatchCooldownMs || 0);
  for (const item of Array.isArray(items) ? items : []) {
    if (!item || (candidate && item.id === candidate.id)) continue;
    if (item.status === 'claimed') {
      if (itemsConflictForRelay(candidate, item, defaultHost)) return true;
      continue;
    }
    if (item.status === 'dispatched' && cooldownMs > 0) {
      const dispatchedMs = Date.parse(item.dispatchedAt || '');
      if (Number.isFinite(dispatchedMs) && (nowMs - dispatchedMs) < cooldownMs) {
        if (itemsConflictForRelay(candidate, item, defaultHost)) return true;
      }
    }
  }
  return false;
}

function buildAutoResumePrompt(entry = {}) {
  const project = String(entry.project || '当前项目').trim();
  const blockedHint = entry.blockedByTask ? `（前序任务 ${entry.blockedByTask} 已收尾）` : '';
  const titleHint = entry.title ? `\n待续跑任务：${entry.title}` : '';
  const customHint = entry.resumePrompt ? `\n补充说明：${entry.resumePrompt}` : '';
  return (
    `[自动续跑] 项目 ${project} 的执行锁已释放${blockedHint}。` +
    `请先检查当前工作区 git status 与相关文件的最新改动，确认与你之前的方案无冲突后，再重新获取锁并继续执行。` +
    `${titleHint}${customHint}`
  );
}

function readWaitQueueFile(filePath) {
  const baseName = path.basename(String(filePath || ''));
  const fallbackProj = baseName.endsWith('.waitq.json') ? baseName.slice(0, -'.waitq.json'.length) : '';
  if (!fs.existsSync(filePath)) {
    return {
      schemaVersion: SCHEMA_VERSION,
      project: fallbackProj,
      updatedAt: new Date().toISOString(),
      items: [],
      corrupt: false
    };
  }
  try {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return {
        schemaVersion: SCHEMA_VERSION,
        project: fallbackProj,
        updatedAt: new Date().toISOString(),
        items: [],
        corrupt: true
      };
    }
    const items = Array.isArray(raw.items) ? raw.items.filter((x) => x && typeof x === 'object') : [];
    return {
      schemaVersion: SCHEMA_VERSION,
      project: String(raw.project || fallbackProj),
      updatedAt: String(raw.updatedAt || new Date().toISOString()),
      items,
      corrupt: false
    };
  } catch {
    return {
      schemaVersion: SCHEMA_VERSION,
      project: fallbackProj,
      updatedAt: new Date().toISOString(),
      items: [],
      corrupt: true
    };
  }
}

function writeWaitQueueFileAtomic(filePath, data) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const cleanData = {
    schemaVersion: SCHEMA_VERSION,
    project: String(data?.project || ''),
    updatedAt: String(data?.updatedAt || new Date().toISOString()),
    items: Array.isArray(data?.items) ? data.items : []
  };
  const tmpPath = path.join(dir, `.${path.basename(filePath)}.tmp.${process.pid}.${crypto.randomBytes(4).toString('hex')}`);
  try {
    fs.writeFileSync(tmpPath, JSON.stringify(cleanData, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmpPath, filePath);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {}
    throw err;
  }
}

function parseBoolEnv(val, fallback) {
  if (val === undefined || val === null || val === '') return fallback;
  const s = String(val).trim().toLowerCase();
  if (s === '1' || s === 'true' || s === 'yes' || s === 'on') return true;
  if (s === '0' || s === 'false' || s === 'no' || s === 'off') return false;
  return fallback;
}

function clampNum(val, min, max, fallback) {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

function sanitizeLockWaitQueueConfig(raw = {}, env = process.env) {
  const src = (raw && typeof raw === 'object') ? raw : {};
  const enabledBase = typeof src.enabled === 'boolean' ? src.enabled : false;
  const enabled = env?.AG_LOCK_WAITQ_ENABLED !== undefined
    ? parseBoolEnv(env.AG_LOCK_WAITQ_ENABLED, enabledBase)
    : enabledBase;
  const paused = typeof src.paused === 'boolean' ? src.paused : false;
  const locksDirRaw = env?.AG_LOCKS_DIR !== undefined ? env.AG_LOCKS_DIR : src.locksDir;
  const waitQueueDirRaw = env?.AG_WAITQ_DIR !== undefined ? env.AG_WAITQ_DIR : src.waitQueueDir;
  const hostIdRaw = env?.AG_WAITQ_HOST_ID !== undefined ? env.AG_WAITQ_HOST_ID : src.hostId;
  const clientIdRaw = env?.AG_WAITQ_CLIENT_ID !== undefined ? env.AG_WAITQ_CLIENT_ID : src.clientId;

  const locksDir = String(locksDirRaw || '').trim();
  const waitQueueDir = String(waitQueueDirRaw || '').trim();
  const hostId = String(hostIdRaw || '').trim();
  const clientId = String(clientIdRaw || 'antigravity').trim().toLowerCase() || 'antigravity';

  return {
    enabled,
    paused,
    locksDir,
    waitQueueDir,
    hostId,
    clientId,
    defaultTtlHours: clampNum(src.defaultTtlHours, 0.25, 48, 4),
    pollIntervalMs: Math.round(clampNum(src.pollIntervalMs, 200, 60000, 3000)),
    dispatchCooldownMs: Math.round(clampNum(src.dispatchCooldownMs, 500, 300000, 45000))
  };
}

function isWaitQueueConfigured(cfg) {
  return Boolean(cfg && cfg.locksDir && cfg.waitQueueDir);
}

function createWaitId(nowMs = Date.now()) {
  const d = new Date(nowMs);
  const yy = String(d.getFullYear()).slice(-2);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let suffix = '';
  for (let i = 0; i < 4; i++) {
    suffix += chars[crypto.randomInt(0, chars.length)];
  }
  return `W-${yy}${mm}${dd}-${suffix}`;
}

function compareWaitItemsByTime(a, b) {
  const ta = Date.parse(a?.createdAt || '');
  const tb = Date.parse(b?.createdAt || '');
  const va = Number.isFinite(ta);
  const vb = Number.isFinite(tb);
  if (va && vb) {
    if (ta !== tb) return ta - tb;
  } else if (va !== vb) {
    return va ? -1 : 1;
  }
  return String(a?.id || '').localeCompare(String(b?.id || ''));
}

function cleanupDirTree(dirPath) {
  try {
    for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
      const fullPath = path.join(dirPath, entry.name);
      try {
        if (entry.isDirectory()) cleanupDirTree(fullPath);
        else fs.unlinkSync(fullPath);
      } catch {}
    }
  } catch {}
  try { fs.rmdirSync(dirPath); } catch {}
}

function readDlockOwnerMeta(dlockDir) {
  const ownerFile = path.join(dlockDir, 'owner.json');
  try {
    const parsed = JSON.parse(fs.readFileSync(ownerFile, 'utf8'));
    return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : null;
  } catch {
    return null;
  }
}

function isDlockStale(dlockDir, staleMs = DLOCK_STALE_MS) {
  let stat;
  try {
    stat = fs.statSync(dlockDir);
  } catch {
    return false;
  }
  const meta = readDlockOwnerMeta(dlockDir);
  if (meta && meta.ts !== undefined && meta.ts !== null) {
    const rawTs = Number(meta.ts);
    if (Number.isFinite(rawTs) && rawTs >= 0) {
      const tsMs = rawTs < 1e12 ? rawTs * 1000 : rawTs;
      return Date.now() - tsMs > staleMs;
    }
  }
  return Date.now() - stat.mtimeMs > staleMs;
}

function isPidDefinitelyDead(pid) {
  const p = Number(pid);
  if (!Number.isInteger(p) || p <= 0) return false;
  try {
    process.kill(p, 0);
    return false;
  } catch (err) {
    return err?.code === 'ESRCH';
  }
}

function getDlockIdentity(dirPath) {
  let st;
  try {
    st = fs.statSync(dirPath);
  } catch {
    return null;
  }
  const meta = readDlockOwnerMeta(dirPath);
  if (meta && typeof meta.token === 'string' && /^[a-zA-Z0-9_-]{4,64}$/.test(meta.token)) {
    return `t_${meta.token}`;
  }
  return `i_${st.dev}_${st.ino}_${Math.floor(st.mtimeMs)}`;
}

function writeDirOwnerMeta(dirPath, token, client = 'node') {
  const ownerTmp = path.join(dirPath, `owner.${token}.tmp`);
  const ownerFile = path.join(dirPath, 'owner.json');
  try {
    fs.writeFileSync(
      ownerTmp,
      JSON.stringify({ token, pid: process.pid, ts: Date.now(), client }),
      'utf8'
    );
    fs.renameSync(ownerTmp, ownerFile);
    return true;
  } catch {
    cleanupDirTree(dirPath);
    return false;
  }
}

function extractDlockNameFromReap(reapName) {
  if (reapName.startsWith('.') && reapName.endsWith('.reap')) {
    return reapName.slice(1, -'.reap'.length);
  }
  return reapName;
}

function handleExistGuard(parent, dlockName, guardDir, staleMs) {
  if (!isDlockStale(guardDir, staleMs)) return false;
  const meta = readDlockOwnerMeta(guardDir);
  if (!meta || !isPidDefinitelyDead(meta.pid)) return false;
  const grave = path.join(parent, `.${dlockName}.reap.guard.grave.${process.pid}.${crypto.randomBytes(4).toString('hex')}`);
  try {
    fs.renameSync(guardDir, grave);
    cleanupDirTree(grave);
    return true;
  } catch {
    return false;
  }
}

function acquireReapGuardSync(parent, dlockName, targetReapId, staleMs = DLOCK_STALE_MS, waitMs = 0) {
  const guardDir = path.join(parent, `.${dlockName}.reap.guard.${targetReapId}`);
  const waitUntil = performance.now() + Math.max(0, Number(waitMs) || 0);
  while (true) {
    try {
      fs.mkdirSync(guardDir, { mode: 0o700 });
      const guardToken = crypto.randomBytes(12).toString('hex');
      if (!writeDirOwnerMeta(guardDir, guardToken, 'node')) return null;
      return { guardDir, guardToken };
    } catch (err) {
      if (err?.code !== 'EEXIST') return null;
      if (handleExistGuard(parent, dlockName, guardDir, staleMs)) continue;
      if (waitMs <= 0 || performance.now() >= waitUntil) return null;
      sleepSyncMs(10);
    }
  }
}

async function acquireReapGuardAsync(parent, dlockName, targetReapId, staleMs = DLOCK_STALE_MS, waitMs = 0) {
  const guardDir = path.join(parent, `.${dlockName}.reap.guard.${targetReapId}`);
  const waitUntil = performance.now() + Math.max(0, Number(waitMs) || 0);
  while (true) {
    try {
      fs.mkdirSync(guardDir, { mode: 0o700 });
      const guardToken = crypto.randomBytes(12).toString('hex');
      if (!writeDirOwnerMeta(guardDir, guardToken, 'node')) return null;
      return { guardDir, guardToken };
    } catch (err) {
      if (err?.code !== 'EEXIST') return null;
      if (handleExistGuard(parent, dlockName, guardDir, staleMs)) continue;
      if (waitMs <= 0 || performance.now() >= waitUntil) return null;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }
}

function releaseReapGuard(guardDir, guardToken) {
  const meta = readDlockOwnerMeta(guardDir);
  if (!meta || meta.token !== guardToken) return;
  const relDir = path.join(path.dirname(guardDir), `${path.basename(guardDir)}.rel.${process.pid}.${crypto.randomBytes(4).toString('hex')}`);
  try {
    fs.renameSync(guardDir, relDir);
  } catch {
    return;
  }
  cleanupDirTree(relDir);
}

function tryReapStaleReapDir(reapDir, staleMs = DLOCK_STALE_MS) {
  if (!isDlockStale(reapDir, staleMs)) return false;
  const targetReapId = getDlockIdentity(reapDir);
  if (!targetReapId) return true;
  const parent = path.dirname(reapDir);
  const dlockName = extractDlockNameFromReap(path.basename(reapDir));
  const guard = acquireReapGuardSync(parent, dlockName, targetReapId, staleMs, 0);
  if (!guard) return false;
  try {
    const curId = getDlockIdentity(reapDir);
    if (!curId) return true;
    if (curId !== targetReapId || !isDlockStale(reapDir, staleMs)) return false;
    const reapGrave = path.join(parent, `.${dlockName}.reap.grave.${process.pid}.${crypto.randomBytes(4).toString('hex')}`);
    try {
      fs.renameSync(reapDir, reapGrave);
    } catch (err) {
      return err?.code === 'ENOENT';
    }
    cleanupDirTree(reapGrave);
    return true;
  } finally {
    releaseReapGuard(guard.guardDir, guard.guardToken);
  }
}

function acquireReapDirSync(dlockDir, staleMs = DLOCK_STALE_MS, waitMs = 0) {
  const parent = path.dirname(dlockDir);
  const reapDir = path.join(parent, `.${path.basename(dlockDir)}.reap`);
  const waitUntil = performance.now() + Math.max(0, Number(waitMs) || 0);
  while (true) {
    try {
      fs.mkdirSync(reapDir, { mode: 0o700 });
      const reapToken = crypto.randomBytes(12).toString('hex');
      if (!writeDirOwnerMeta(reapDir, reapToken, 'node')) return null;
      return reapToken;
    } catch (err) {
      if (err?.code !== 'EEXIST') return null;
      if (tryReapStaleReapDir(reapDir, staleMs)) continue;
      if (waitMs <= 0 || performance.now() >= waitUntil) return null;
      sleepSyncMs(10);
    }
  }
}

async function acquireReapDirAsync(dlockDir, staleMs = DLOCK_STALE_MS, waitMs = 0) {
  const parent = path.dirname(dlockDir);
  const reapDir = path.join(parent, `.${path.basename(dlockDir)}.reap`);
  const waitUntil = performance.now() + Math.max(0, Number(waitMs) || 0);
  while (true) {
    try {
      fs.mkdirSync(reapDir, { mode: 0o700 });
      const reapToken = crypto.randomBytes(12).toString('hex');
      if (!writeDirOwnerMeta(reapDir, reapToken, 'node')) return null;
      return reapToken;
    } catch (err) {
      if (err?.code !== 'EEXIST') return null;
      if (tryReapStaleReapDir(reapDir, staleMs)) continue;
      if (waitMs <= 0 || performance.now() >= waitUntil) return null;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  }
}

function verifiedReleaseReapInGuard(reapDir, parent, dlockName, reapToken) {
  const cur = readDlockOwnerMeta(reapDir);
  if (!cur || cur.token !== reapToken) return false;
  const relDir = path.join(parent, `.${dlockName}.reap.rel.${process.pid}.${crypto.randomBytes(4).toString('hex')}`);
  try {
    fs.renameSync(reapDir, relDir);
  } catch {
    return false;
  }
  cleanupDirTree(relDir);
  return true;
}

function releaseReapDirSync(dlockDir, reapToken, staleMs = DLOCK_STALE_MS) {
  if (!reapToken) return false;
  const parent = path.dirname(dlockDir);
  const dlockName = path.basename(dlockDir);
  const reapDir = path.join(parent, `.${dlockName}.reap`);
  const meta = readDlockOwnerMeta(reapDir);
  if (!meta || meta.token !== reapToken) return false;
  const guardWait = Math.min(150, Math.max(20, Math.floor((Number(staleMs) || DLOCK_STALE_MS) * 0.35)));
  const guard = acquireReapGuardSync(parent, dlockName, `t_${reapToken}`, staleMs, guardWait);
  if (!guard) return false;
  try {
    return verifiedReleaseReapInGuard(reapDir, parent, dlockName, reapToken);
  } finally {
    releaseReapGuard(guard.guardDir, guard.guardToken);
  }
}

async function releaseReapDirAsync(dlockDir, reapToken, staleMs = DLOCK_STALE_MS) {
  if (!reapToken) return false;
  const parent = path.dirname(dlockDir);
  const dlockName = path.basename(dlockDir);
  const reapDir = path.join(parent, `.${dlockName}.reap`);
  const meta = readDlockOwnerMeta(reapDir);
  if (!meta || meta.token !== reapToken) return false;
  const guardWait = Math.min(150, Math.max(20, Math.floor((Number(staleMs) || DLOCK_STALE_MS) * 0.35)));
  const guard = await acquireReapGuardAsync(parent, dlockName, `t_${reapToken}`, staleMs, guardWait);
  if (!guard) return false;
  try {
    return verifiedReleaseReapInGuard(reapDir, parent, dlockName, reapToken);
  } finally {
    releaseReapGuard(guard.guardDir, guard.guardToken);
  }
}

function tryReapStaleDlock(dlockDir, staleMs = DLOCK_STALE_MS) {
  if (!isDlockStale(dlockDir, staleMs)) return false;
  const reapToken = acquireReapDirSync(dlockDir, staleMs, 0);
  if (!reapToken) return false;
  try {
    if (!isDlockStale(dlockDir, staleMs)) return false;
    const graveDir = path.join(path.dirname(dlockDir), `.${path.basename(dlockDir)}.grave.${process.pid}.${crypto.randomBytes(4).toString('hex')}`);
    try {
      fs.renameSync(dlockDir, graveDir);
    } catch (err) {
      return err?.code === 'ENOENT';
    }
    cleanupDirTree(graveDir);
    return true;
  } finally {
    releaseReapDirSync(dlockDir, reapToken, staleMs);
  }
}

function sleepSyncMs(ms) {
  const sab = new SharedArrayBuffer(4);
  const view = new Int32Array(sab);
  Atomics.wait(view, 0, 0, Math.max(1, ms));
}

function verifiedReleaseDlock(dlockDir, token) {
  const meta = readDlockOwnerMeta(dlockDir);
  if (!meta || meta.token !== token) return false;
  const parent = path.dirname(dlockDir);
  const dlockName = path.basename(dlockDir);
  const relDir = path.join(parent, `.${dlockName}.rel.${process.pid}.${crypto.randomBytes(4).toString('hex')}`);
  try {
    fs.renameSync(dlockDir, relDir);
  } catch {
    return false;
  }
  cleanupDirTree(relDir);
  return true;
}

function releaseDlockDirSync(dlockDir, token, staleMs = DLOCK_STALE_MS) {
  const meta = readDlockOwnerMeta(dlockDir);
  if (!meta || meta.token !== token) return false;
  const releaseWait = Math.min(200, Math.max(25, Math.floor((Number(staleMs) || DLOCK_STALE_MS) * 0.4)));
  const reapToken = acquireReapDirSync(dlockDir, staleMs, releaseWait);
  if (!reapToken) return false;
  try {
    return verifiedReleaseDlock(dlockDir, token);
  } finally {
    releaseReapDirSync(dlockDir, reapToken, staleMs);
  }
}

async function releaseDlockDirAsync(dlockDir, token, staleMs = DLOCK_STALE_MS) {
  const meta = readDlockOwnerMeta(dlockDir);
  if (!meta || meta.token !== token) return false;
  const releaseWait = Math.min(200, Math.max(25, Math.floor((Number(staleMs) || DLOCK_STALE_MS) * 0.4)));
  const reapToken = await acquireReapDirAsync(dlockDir, staleMs, releaseWait);
  if (!reapToken) return false;
  try {
    return verifiedReleaseDlock(dlockDir, token);
  } finally {
    await releaseReapDirAsync(dlockDir, reapToken, staleMs);
  }
}

function withProjectWaitqLockSync(waitQueueDir, project, fn, opts = {}) {
  fs.mkdirSync(waitQueueDir, { recursive: true });
  const staleMs = clampNum(opts?.staleMs, 20, 600000, DLOCK_STALE_MS);
  const timeoutMs = clampNum(opts?.timeoutMs, 50, 120000, DLOCK_TIMEOUT_MS);
  const dlockDir = path.join(waitQueueDir, `${project}.waitq.dlock`);
  const deadline = performance.now() + timeoutMs;
  while (true) {
    try {
      fs.mkdirSync(dlockDir, { mode: 0o700 });
      break;
    } catch (err) {
      if (err?.code !== 'EEXIST') throw err;
      if (tryReapStaleDlock(dlockDir, staleMs)) continue;
      if (performance.now() >= deadline) {
        throw Object.assign(new Error(`等待队列目录锁超时: ${dlockDir}`), { status: 503 });
      }
      sleepSyncMs(DLOCK_POLL_MS);
    }
  }
  const token = crypto.randomBytes(12).toString('hex');
  if (!writeDirOwnerMeta(dlockDir, token, 'node')) {
    throw new Error(`写入目录锁元数据失败: ${dlockDir}`);
  }
  try {
    return fn();
  } finally {
    releaseDlockDirSync(dlockDir, token, staleMs);
  }
}

async function withProjectWaitqLockAsync(waitQueueDir, project, fn, opts = {}) {
  fs.mkdirSync(waitQueueDir, { recursive: true });
  const staleMs = clampNum(opts?.staleMs, 20, 600000, DLOCK_STALE_MS);
  const timeoutMs = clampNum(opts?.timeoutMs, 50, 120000, DLOCK_TIMEOUT_MS);
  const dlockDir = path.join(waitQueueDir, `${project}.waitq.dlock`);
  const deadline = performance.now() + timeoutMs;
  while (true) {
    try {
      fs.mkdirSync(dlockDir, { mode: 0o700 });
      break;
    } catch (err) {
      if (err?.code !== 'EEXIST') throw err;
      if (tryReapStaleDlock(dlockDir, staleMs)) continue;
      if (performance.now() >= deadline) {
        throw Object.assign(new Error(`等待队列目录锁超时: ${dlockDir}`), { status: 503 });
      }
      await new Promise((resolve) => setTimeout(resolve, DLOCK_POLL_MS));
    }
  }
  const token = crypto.randomBytes(12).toString('hex');
  if (!writeDirOwnerMeta(dlockDir, token, 'node')) {
    throw new Error(`写入目录锁元数据失败: ${dlockDir}`);
  }
  try {
    return await fn();
  } finally {
    // Release synchronously in finally so mixed Sync (Atomics.wait) + Async callers in the same
    // Node event loop never deadlock waiting on a suspended release timer while holding dlockDir.
    releaseDlockDirSync(dlockDir, token, staleMs);
  }
}

function trimAndExpireItems(items, nowMs) {
  let changed = false;
  const active = [];
  const terminal = [];
  for (const item of items) {
    const st = String(item.status || 'waiting');
    if (st === 'waiting') {
      const expMs = Date.parse(item.expiresAt || '');
      if (Number.isFinite(expMs) && expMs <= nowMs) {
        item.status = 'expired';
        item.updatedAt = new Date(nowMs).toISOString();
        item.lastError = item.lastError || 'ttl_expired';
        changed = true;
        terminal.push(item);
      } else {
        active.push(item);
      }
    } else if (st === 'claimed') {
      const claimedMs = Date.parse(item.claimedAt || '');
      if (Number.isFinite(claimedMs) && nowMs - claimedMs > CLAIM_STALE_MS) {
        const retries = Number(item.retryCount || 0) + 1;
        item.retryCount = retries;
        item.updatedAt = new Date(nowMs).toISOString();
        if (retries >= MAX_RETRY_COUNT) {
          item.status = 'failed';
          item.claimToken = null;
          item.lastError = item.lastError || 'claim_timeout';
          terminal.push(item);
        } else {
          item.status = 'waiting';
          item.claimedAt = null;
          item.claimedBy = null;
          item.claimToken = null;
          item.lastError = 'claim_timeout';
          active.push(item);
        }
        changed = true;
      } else {
        active.push(item);
      }
    } else {
      terminal.push(item);
    }
  }
  if (terminal.length > MAX_TERMINAL_HISTORY) {
    terminal.sort(compareWaitItemsByTime);
    terminal.splice(0, terminal.length - MAX_TERMINAL_HISTORY);
    changed = true;
  }
  const combined = [...active, ...terminal];
  combined.sort(compareWaitItemsByTime);
  return { items: combined, changed };
}

function createLockWaitQueueController(options = {}) {
  const getConfigFn = typeof options.getConfig === 'function'
    ? () => sanitizeLockWaitQueueConfig(options.getConfig())
    : () => sanitizeLockWaitQueueConfig(options.config || {});
  const isConversationBusy = typeof options.isConversationBusy === 'function'
    ? options.isConversationBusy
    : async () => 'unknown';
  const resumeConversation = typeof options.resumeConversation === 'function'
    ? options.resumeConversation
    : async () => { throw new Error('resumeConversation not configured'); };
  const onDispatched = typeof options.onDispatched === 'function' ? options.onDispatched : null;
  const onError = typeof options.onError === 'function' ? options.onError : null;
  const nowFn = typeof options.now === 'function' ? options.now : () => Date.now();

  let pollTimer = null;
  let debounceTimer = null;
  let locksWatcher = null;
  let waitqWatcher = null;
  let watchedLocksDir = '';
  let watchedWaitqDir = '';
  let inFlightPromise = null;
  let started = false;
  let pausedOverride = null;

  const cooldownUntilByProject = new Map();
  const retryBackoffById = new Map();

  const resolveEffectiveConfig = () => {
    const cfg = getConfigFn();
    if (pausedOverride !== null) {
      cfg.paused = Boolean(pausedOverride);
    }
    return cfg;
  };

  const readLockForProject = (locksDir, project, nowMs) => {
    if (!locksDir || !fs.existsSync(locksDir)) {
      return { project, mode: 'exclusive', holders: [], hasExpiredHolder: false, parseError: 'locks_dir_missing' };
    }
    const lockPath = path.join(locksDir, `${project}.lock`);
    if (!fs.existsSync(lockPath)) {
      return { project, mode: 'exclusive', holders: [], hasExpiredHolder: false, parseError: null };
    }
    try {
      const content = fs.readFileSync(lockPath, 'utf8');
      return parseProjectLockYaml(content, nowMs);
    } catch {
      return { project, mode: 'exclusive', holders: [], hasExpiredHolder: false, parseError: 'lock_read_error' };
    }
  };

  const listQueueFiles = (waitQueueDir) => {
    if (!waitQueueDir || !fs.existsSync(waitQueueDir)) return [];
    try {
      return fs.readdirSync(waitQueueDir)
        .filter((name) => name.endsWith('.waitq.json') && !name.startsWith('.'))
        .sort()
        .map((name) => ({
          project: name.slice(0, -'.waitq.json'.length),
          filePath: path.join(waitQueueDir, name)
        }));
    } catch {
      return [];
    }
  };

  const dispatchClaimedEntry = async (cfg, project, filePath, claimedItem) => {
    const prompt = buildAutoResumePrompt(claimedItem);
    try {
      await resumeConversation(claimedItem.sessionId, prompt, { ...claimedItem });
      const doneMs = nowFn();
      const doneIso = new Date(doneMs).toISOString();
      const outcome = await withProjectWaitqLockAsync(cfg.waitQueueDir, project, () => {
        const latest = readWaitQueueFile(filePath);
        if (latest.corrupt) {
          return { committed: false, reason: 'queue_corrupt', item: { ...claimedItem } };
        }
        const target = latest.items.find((x) => x.id === claimedItem.id);
        if (!target || target.status !== 'claimed' || !claimedItem.claimToken || target.claimToken !== claimedItem.claimToken) {
          const cancelled = target?.status === 'cancelled';
          return {
            committed: false,
            cancelledDuringDispatch: cancelled,
            reason: cancelled ? 'cancelled_during_dispatch' : 'claim_lost',
            item: target ? { ...target } : { ...claimedItem }
          };
        }
        target.status = 'dispatched';
        target.dispatchedAt = doneIso;
        target.updatedAt = doneIso;
        target.claimToken = null;
        target.lastError = null;
        latest.updatedAt = doneIso;
        writeWaitQueueFileAtomic(filePath, latest);
        return { committed: true, item: { ...target } };
      });
      if (!outcome.committed) {
        retryBackoffById.delete(claimedItem.id);
        return {
          ok: false,
          cancelledDuringDispatch: Boolean(outcome.cancelledDuringDispatch),
          error: outcome.reason || 'claim_lost',
          item: outcome.item
        };
      }
      cooldownUntilByProject.set(project, doneMs + cfg.dispatchCooldownMs);
      retryBackoffById.delete(claimedItem.id);
      if (onDispatched) {
        try {
          await onDispatched({ ...outcome.item }, prompt);
        } catch {}
      }
      return { ok: true, item: outcome.item };
    } catch (err) {
      const failMs = nowFn();
      const failIso = new Date(failMs).toISOString();
      const errMsg = String(err?.message || err || 'resume_failed');
      const outcome = await withProjectWaitqLockAsync(cfg.waitQueueDir, project, () => {
        const latest = readWaitQueueFile(filePath);
        if (latest.corrupt) {
          return { committed: false, reason: 'queue_corrupt', item: { ...claimedItem } };
        }
        const target = latest.items.find((x) => x.id === claimedItem.id);
        if (!target || target.status !== 'claimed' || !claimedItem.claimToken || target.claimToken !== claimedItem.claimToken) {
          const cancelled = target?.status === 'cancelled';
          return {
            committed: false,
            cancelledDuringDispatch: cancelled,
            reason: cancelled ? 'cancelled_during_dispatch' : errMsg,
            item: target ? { ...target } : { ...claimedItem }
          };
        }
        const retries = Number(target.retryCount || 0) + 1;
        target.retryCount = retries;
        target.lastError = errMsg;
        target.updatedAt = failIso;
        target.claimToken = null;
        if (retries >= MAX_RETRY_COUNT) {
          target.status = 'failed';
          retryBackoffById.delete(claimedItem.id);
        } else {
          target.status = 'waiting';
          target.claimedAt = null;
          target.claimedBy = null;
          retryBackoffById.set(claimedItem.id, failMs + RETRY_BACKOFF_MS);
        }
        latest.updatedAt = failIso;
        writeWaitQueueFileAtomic(filePath, latest);
        return { committed: true, item: { ...target } };
      });
      if (!outcome.committed) {
        retryBackoffById.delete(claimedItem.id);
        return {
          ok: false,
          cancelledDuringDispatch: Boolean(outcome.cancelledDuringDispatch),
          error: outcome.reason || errMsg,
          item: outcome.item
        };
      }
      if (onError) {
        try {
          onError(err, { ...outcome.item });
        } catch {}
      }
      return { ok: false, error: errMsg, item: outcome.item };
    }
  };

  const runTickInternal = async () => {
    const cfg = resolveEffectiveConfig();
    if (!cfg.enabled || cfg.paused || !isWaitQueueConfigured(cfg)) {
      return { ok: true, skipped: true, dispatched: [] };
    }
    const files = listQueueFiles(cfg.waitQueueDir);
    const dispatched = [];
    for (const { project, filePath } of files) {
      while (true) {
        const nowMs = nowFn();
        const cooldownUntil = cooldownUntilByProject.get(project) || 0;
        if (cooldownUntil > nowMs) break;

        const candidate = await withProjectWaitqLockAsync(cfg.waitQueueDir, project, () => {
          const data = readWaitQueueFile(filePath);
          if (data.corrupt) return null;
          const trimmed = trimAndExpireItems(data.items, nowMs);
          data.items = trimmed.items;
          if (trimmed.changed) {
            data.updatedAt = new Date(nowMs).toISOString();
            writeWaitQueueFileAtomic(filePath, data);
          }
          const waitingItems = data.items
            .filter((x) => x.status === 'waiting')
            .sort(compareWaitItemsByTime);
          if (!waitingItems.length) return null;

          const lockState = readLockForProject(cfg.locksDir, project, nowMs);
          if (lockState.parseError || lockState.hasExpiredHolder) return null;

          const blockedWaiting = [];
          for (const item of waitingItems) {
            if (!canAcquireLock(lockState, item.scope || '*', item.client, item.host || cfg.hostId)) {
              blockedWaiting.push(item);
              continue;
            }
            if (blockedWaiting.some((prev) => itemsConflictForRelay(item, prev, cfg.hostId))) {
              blockedWaiting.push(item);
              continue;
            }
            if (hasConflictingActiveRelay(data.items, item, nowMs, cfg)) {
              let normScope = '*';
              try {
                normScope = normalizeScopeStr(item.scope || '*');
              } catch {}
              if (normScope === '*') return null;
              blockedWaiting.push(item);
              continue;
            }
            const candHost = String(item.host || '').trim();
            const candClient = String(item.client || '').trim().toLowerCase();
            // Global FIFO across hosts and clients: if the head belongs to another host or client,
            // wait for that adapter instead of skipping ahead and stealing the lock.
            if ((candHost && cfg.hostId && candHost !== cfg.hostId) || (candClient && candClient !== cfg.clientId)) {
              return null;
            }
            const backoffUntil = retryBackoffById.get(item.id) || 0;
            if (backoffUntil > nowMs) return null;
            return { ...item };
          }
          return null;
        });

        if (!candidate) break;

        let convState = 'unknown';
        try {
          convState = await isConversationBusy(candidate.sessionId);
        } catch {
          convState = 'unknown';
        }
        if (convState === 'running' || convState === 'waiting') {
          await withProjectWaitqLockAsync(cfg.waitQueueDir, project, () => {
            const latest = readWaitQueueFile(filePath);
            if (latest.corrupt) return;
            const target = latest.items.find((x) => x.id === candidate.id && x.status === 'waiting');
            if (!target) return;
            const cancelIso = new Date(nowFn()).toISOString();
            target.status = 'cancelled';
            target.cancelledAt = cancelIso;
            target.updatedAt = cancelIso;
            target.claimToken = null;
            target.lastError = 'conversation_already_active';
            latest.updatedAt = cancelIso;
            writeWaitQueueFileAtomic(filePath, latest);
          });
          continue;
        }
        // Only auto-resume when conversation state is explicitly confirmed idle.
        if (convState !== 'idle') {
          break;
        }

        const claimed = await withProjectWaitqLockAsync(cfg.waitQueueDir, project, () => {
          const checkMs = nowFn();
          const latest = readWaitQueueFile(filePath);
          if (latest.corrupt) return null;
          const trimmed = trimAndExpireItems(latest.items, checkMs);
          if (trimmed.changed) {
            latest.items = trimmed.items;
            latest.updatedAt = new Date(checkMs).toISOString();
            writeWaitQueueFileAtomic(filePath, latest);
          }
          const target = latest.items.find((x) => x.id === candidate.id && x.status === 'waiting');
          if (!target) return null;
          const lockState = readLockForProject(cfg.locksDir, project, checkMs);
          if (!canAcquireLock(lockState, target.scope || '*', target.client, target.host || cfg.hostId)) {
            return null;
          }
          if (hasConflictingActiveRelay(latest.items, target, checkMs, cfg)) {
            return null;
          }
          const claimedIso = new Date(checkMs).toISOString();
          target.status = 'claimed';
          target.claimedAt = claimedIso;
          target.claimedBy = 'mobile-remote';
          target.claimToken = crypto.randomBytes(8).toString('hex');
          target.updatedAt = claimedIso;
          latest.updatedAt = claimedIso;
          writeWaitQueueFileAtomic(filePath, latest);
          return { ...target };
        });

        if (!claimed) break;
        const res = await dispatchClaimedEntry(cfg, project, filePath, claimed);
        if (res.ok) dispatched.push(res.item);
        break;
      }
    }
    return { ok: true, skipped: false, dispatched };
  };

  const tickNow = () => {
    if (inFlightPromise) return inFlightPromise;
    inFlightPromise = runTickInternal().finally(() => {
      inFlightPromise = null;
    });
    return inFlightPromise;
  };

  const scheduleDebouncedTick = () => {
    if (!started) return;
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      void tickNow();
    }, 250);
    debounceTimer.unref?.();
  };

  const closeWatchers = () => {
    if (locksWatcher) {
      try { locksWatcher.close(); } catch {}
      locksWatcher = null;
    }
    if (waitqWatcher) {
      try { waitqWatcher.close(); } catch {}
      waitqWatcher = null;
    }
    watchedLocksDir = '';
    watchedWaitqDir = '';
  };

  const ensureWatchers = (cfg) => {
    if (!started || !cfg.enabled || !isWaitQueueConfigured(cfg)) {
      closeWatchers();
      return;
    }
    if (watchedLocksDir !== cfg.locksDir) {
      if (locksWatcher) { try { locksWatcher.close(); } catch {} locksWatcher = null; }
      watchedLocksDir = cfg.locksDir;
      if (fs.existsSync(cfg.locksDir)) {
        try {
          locksWatcher = fs.watch(cfg.locksDir, { persistent: false }, (_evt, filename) => {
            if (!filename || String(filename).endsWith('.lock')) scheduleDebouncedTick();
          });
          locksWatcher.on('error', () => {});
        } catch {
          locksWatcher = null;
        }
      }
    }
    if (watchedWaitqDir !== cfg.waitQueueDir) {
      if (waitqWatcher) { try { waitqWatcher.close(); } catch {} waitqWatcher = null; }
      watchedWaitqDir = cfg.waitQueueDir;
      if (fs.existsSync(cfg.waitQueueDir)) {
        try {
          waitqWatcher = fs.watch(cfg.waitQueueDir, { persistent: false }, (_evt, filename) => {
            if (!filename || String(filename).endsWith('.waitq.json')) scheduleDebouncedTick();
          });
          waitqWatcher.on('error', () => {});
        } catch {
          waitqWatcher = null;
        }
      }
    }
  };

  const start = () => {
    stop();
    started = true;
    const cfg = resolveEffectiveConfig();
    ensureWatchers(cfg);
    pollTimer = setInterval(() => {
      const latestCfg = resolveEffectiveConfig();
      ensureWatchers(latestCfg);
      void tickNow();
    }, cfg.pollIntervalMs);
    pollTimer.unref?.();
    return pollTimer;
  };

  const stop = () => {
    started = false;
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    closeWatchers();
  };

  const reloadConfig = () => {
    if (started) start();
    return resolveEffectiveConfig();
  };

  const getSummary = ({ includeHistory = false } = {}) => {
    const cfg = resolveEffectiveConfig();
    const configured = isWaitQueueConfigured(cfg);
    const nowMs = nowFn();
    const items = [];
    const locks = {};

    if (configured) {
      for (const { project, filePath } of listQueueFiles(cfg.waitQueueDir)) {
        const snap = withProjectWaitqLockSync(cfg.waitQueueDir, project, () => {
          const data = readWaitQueueFile(filePath);
          if (data.corrupt) return null;
          const trimmed = trimAndExpireItems(data.items, nowMs);
          if (trimmed.changed) {
            data.items = trimmed.items;
            data.updatedAt = new Date(nowMs).toISOString();
            try { writeWaitQueueFileAtomic(filePath, data); } catch {}
          }
          return trimmed.items;
        });
        if (!snap) continue;
        const lockState = readLockForProject(cfg.locksDir, project, nowMs);
        locks[project] = lockState;
        for (const it of snap) {
          if (!includeHistory && it.status !== 'waiting' && it.status !== 'claimed') continue;
          items.push({
            ...it,
            lockHolders: lockState.holders.map((h) => ({
              agent: h.agent,
              host: h.host,
              task: h.task,
              scope: h.scope,
              expired: h.expired
            })),
            lockParseError: lockState.parseError || null
          });
        }
      }
    }
    items.sort(compareWaitItemsByTime);
    const waitingCount = items.filter((x) => x.status === 'waiting' || x.status === 'claimed').length;
    return {
      ok: true,
      configured,
      enabled: cfg.enabled,
      paused: cfg.paused,
      hostId: cfg.hostId,
      clientId: cfg.clientId,
      defaultTtlHours: cfg.defaultTtlHours,
      waitingCount,
      items,
      locks
    };
  };

  const enqueueItem = (payload = {}) => {
    const cfg = resolveEffectiveConfig();
    if (!isWaitQueueConfigured(cfg)) {
      throw Object.assign(new Error('外部锁等待队列尚未配置目录'), { status: 400 });
    }
    const project = validateProjectId(payload.project);
    const sessionId = String(payload.conversationId || payload.sessionId || '').trim();
    if (!sessionId) {
      throw Object.assign(new Error('conversationId 不能为空'), { status: 400 });
    }
    const client = String(payload.client || cfg.clientId || 'antigravity').trim().toLowerCase();
    const host = String(payload.host || cfg.hostId || '').trim();
    let scope = '*';
    try {
      scope = normalizeScopeStr(payload.scope || '*');
    } catch (err) {
      throw Object.assign(new Error(err.message || 'scope 非法'), { status: 400 });
    }
    const ttlHours = clampNum(payload.ttlHours, 0.25, 48, cfg.defaultTtlHours);
    const nowMs = nowFn();
    const nowIso = new Date(nowMs).toISOString();
    const expIso = new Date(nowMs + ttlHours * 3600 * 1000).toISOString();
    const filePath = path.join(cfg.waitQueueDir, `${project}.waitq.json`);
    return withProjectWaitqLockSync(cfg.waitQueueDir, project, () => {
      const data = readWaitQueueFile(filePath);
      const trimmed = trimAndExpireItems(data.items, nowMs);
      data.items = trimmed.items;
      data.project = project;

      const existing = data.items.find(
        (x) => x.status === 'waiting'
          && String(x.client || '').toLowerCase() === client
          && String(x.sessionId || '') === sessionId
      );
      if (existing) {
        existing.scope = scope;
        if (host) existing.host = host;
        if (payload.repo) existing.repo = String(payload.repo);
        if (payload.title) existing.title = String(payload.title);
        if (payload.blockedByTask) existing.blockedByTask = String(payload.blockedByTask);
        if (payload.resumePrompt !== undefined) existing.resumePrompt = String(payload.resumePrompt || '');
        existing.expiresAt = expIso;
        existing.updatedAt = nowIso;
        data.updatedAt = nowIso;
        writeWaitQueueFileAtomic(filePath, data);
        return { ok: true, created: false, item: { ...existing } };
      }

      const usedIds = new Set(data.items.map((x) => x.id));
      let wid = createWaitId(nowMs);
      while (usedIds.has(wid)) wid = createWaitId(nowMs);

      const entry = {
        id: wid,
        project,
        scope,
        host,
        client,
        sessionId,
        repo: String(payload.repo || ''),
        title: String(payload.title || ''),
        blockedByTask: String(payload.blockedByTask || ''),
        resumePrompt: String(payload.resumePrompt || ''),
        status: 'waiting',
        createdAt: nowIso,
        updatedAt: nowIso,
        expiresAt: expIso,
        claimedAt: null,
        claimedBy: null,
        claimToken: null,
        dispatchedAt: null,
        retryCount: 0,
        lastError: null
      };
      data.items.push(entry);
      data.updatedAt = nowIso;
      writeWaitQueueFileAtomic(filePath, data);
      return { ok: true, created: true, item: { ...entry } };
    });
  };

  const cancelItem = (project, id) => {
    const cfg = resolveEffectiveConfig();
    if (!isWaitQueueConfigured(cfg)) {
      throw Object.assign(new Error('外部锁等待队列尚未配置目录'), { status: 400 });
    }
    const targetId = String(id || '').trim();
    if (!targetId) throw Object.assign(new Error('缺少排队项 id'), { status: 400 });

    const files = project
      ? [{ project: validateProjectId(project), filePath: path.join(cfg.waitQueueDir, `${validateProjectId(project)}.waitq.json`) }]
      : listQueueFiles(cfg.waitQueueDir);
    const nowIso = new Date(nowFn()).toISOString();
    const cancelled = [];
    for (const { project: proj, filePath } of files) {
      if (!fs.existsSync(filePath)) continue;
      withProjectWaitqLockSync(cfg.waitQueueDir, proj, () => {
        const data = readWaitQueueFile(filePath);
        if (data.corrupt) return;
        let changed = false;
        for (const item of data.items) {
          if (item.id === targetId && (item.status === 'waiting' || item.status === 'claimed')) {
            item.status = 'cancelled';
            item.cancelledAt = nowIso;
            item.updatedAt = nowIso;
            item.claimToken = null;
            cancelled.push({ ...item });
            changed = true;
          }
        }
        if (changed) {
          data.updatedAt = nowIso;
          writeWaitQueueFileAtomic(filePath, data);
        }
      });
    }
    if (!cancelled.length) {
      throw Object.assign(new Error('未找到可取消的排队项'), { status: 404 });
    }
    return { ok: true, cancelled };
  };

  const resumeItemNow = async (project, id) => {
    const cfg = resolveEffectiveConfig();
    if (!isWaitQueueConfigured(cfg)) {
      throw Object.assign(new Error('外部锁等待队列尚未配置目录'), { status: 400 });
    }
    const targetId = String(id || '').trim();
    if (!targetId) throw Object.assign(new Error('缺少排队项 id'), { status: 400 });
    const files = project
      ? [{ project: validateProjectId(project), filePath: path.join(cfg.waitQueueDir, `${validateProjectId(project)}.waitq.json`) }]
      : listQueueFiles(cfg.waitQueueDir);

    for (const { project: proj, filePath } of files) {
      if (!fs.existsSync(filePath)) continue;
      const claimed = await withProjectWaitqLockAsync(cfg.waitQueueDir, proj, () => {
        const data = readWaitQueueFile(filePath);
        if (data.corrupt) return null;
        const item = data.items.find((x) => x.id === targetId && x.status === 'waiting');
        if (!item) return null;
        const claimedIso = new Date(nowFn()).toISOString();
        item.status = 'claimed';
        item.claimedAt = claimedIso;
        item.claimedBy = 'mobile-remote';
        item.claimToken = crypto.randomBytes(8).toString('hex');
        item.updatedAt = claimedIso;
        data.updatedAt = claimedIso;
        writeWaitQueueFileAtomic(filePath, data);
        return { ...item };
      });
      if (!claimed) continue;
      const res = await dispatchClaimedEntry(cfg, proj, filePath, claimed);
      if (!res.ok) {
        if (res.cancelledDuringDispatch) {
          throw Object.assign(new Error('排队项已在续跑期间被取消'), { status: 409 });
        }
        throw Object.assign(new Error(res.error || '立即续跑失败'), { status: 502 });
      }
      return { ok: true, item: res.item };
    }
    throw Object.assign(new Error('未找到处于等待状态的排队项'), { status: 404 });
  };

  const setPaused = (paused) => {
    pausedOverride = Boolean(paused);
    return resolveEffectiveConfig();
  };

  return {
    start,
    stop,
    reloadConfig,
    tickNow,
    getSummary,
    enqueueItem,
    cancelItem,
    resumeItemNow,
    setPaused
  };
}

module.exports = {
  SCHEMA_VERSION,
  validateProjectId,
  parseScopes,
  normalizeScopeStr,
  scopesOverlap,
  parseProjectLockYaml,
  canAcquireLock,
  itemsConflictForRelay,
  hasConflictingActiveRelay,
  buildAutoResumePrompt,
  readWaitQueueFile,
  writeWaitQueueFileAtomic,
  sanitizeLockWaitQueueConfig,
  isWaitQueueConfigured,
  compareWaitItemsByTime,
  withProjectWaitqLockSync,
  withProjectWaitqLockAsync,
  acquireReapDirAsync,
  releaseReapDirAsync,
  createLockWaitQueueController
};
