'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { safeReadJsonSync, safeWriteJsonSync } = require('./meter-storage');

const REGISTRY_VERSION = '1.0.0';
const REGISTRY_FILENAME = 'project_usage_registry_v1.json';
const SPECIAL_STANDALONE_ID = '__standalone__';
const SPECIAL_UNASSIGNED_ID = '__unassigned__';
const SYNTHETIC_PROJECT_IDS = new Set([
  'ungrouped',
  'outside-of-project',
  'standalone',
  'default',
  'pinned'
]);

const PROJECT_REGISTRY_CACHE = new Map();
const PROJECT_CONTEXT_TTL_MS = 30000;

function getProjectUsageRegistryPath(overridePathOrDir) {
  if (overridePathOrDir) {
    if (String(overridePathOrDir).endsWith('.json')) return String(overridePathOrDir);
    return path.join(String(overridePathOrDir), REGISTRY_FILENAME);
  }
  if (process.env.AG_DIR) {
    return path.join(process.env.AG_DIR, REGISTRY_FILENAME);
  }
  const home = process.env.USERPROFILE || os.homedir();
  return path.join(home, '.gemini', 'antigravity', REGISTRY_FILENAME);
}

function isSyntheticProjectId(raw) {
  const pid = String(raw || '').trim();
  if (!pid) return true;
  if (SYNTHETIC_PROJECT_IDS.has(pid.toLowerCase())) return true;
  if (/^(dom|name):/i.test(pid)) return true;
  return false;
}

function safeDecodeURIComponent(str) {
  try {
    return decodeURIComponent(str);
  } catch {
    return str;
  }
}

function decodeFileUriToPath(uri) {
  if (!uri || typeof uri !== 'string') return '';
  let s = uri.trim();
  if (!s) return '';
  if (s.startsWith('file://')) {
    s = s.slice(7);
    if (/^\/[a-zA-Z]:/.test(s)) s = s.slice(1);
    s = safeDecodeURIComponent(s);
  }
  return s.length > 1 ? s.replace(/[\\/]+$/, '') : s;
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
  const meta = traj?.trajectoryMetadata || traj?.metadata || {};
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

function loadAllProjectsMetaFromDisk(options = {}) {
  const explicitConfigDir = String(options.configDir || process.env.AG_CONFIG_DIR || '').trim();
  const hasExplicitTestAgDir = Boolean(options.agDir && !explicitConfigDir);
  if (hasExplicitTestAgDir) {
    return new Map();
  }
  const configDir = explicitConfigDir || path.join(options.homeDir || os.homedir(), '.gemini', 'config');
  const projectsDir = path.join(configDir, 'projects');
  const metaMap = new Map();
  try {
    if (!fs.existsSync(projectsDir)) return metaMap;
    const files = fs.readdirSync(projectsDir).filter((f) => f.endsWith('.json'));
    for (const f of files) {
      const fp = path.join(projectsDir, f);
      const readRes = safeReadJsonSync(fp, null);
      const parsed = readRes?.ok ? readRes.data : null;
      if (!parsed || typeof parsed !== 'object') continue;
      const id = String(parsed.id || parsed.projectId || f.slice(0, -5)).trim();
      const name = String(parsed.name || id).trim();
      if (!id || !name) continue;
      if (parsed.sidecar || name === 'swarm/swarm_board') continue;

      const workspacePaths = [];
      const seenPaths = new Set();
      const resources = Array.isArray(parsed.projectResources?.resources) ? parsed.projectResources.resources : [];
      for (const r of resources) {
        const uri = r?.gitFolder?.folderUri || r?.folderUri;
        const p = canonicalizeWorkspacePath(uri);
        if (p && !seenPaths.has(p)) {
          seenPaths.add(p);
          workspacePaths.push(p);
        }
      }
      let mtimeMs = 0;
      try {
        mtimeMs = Number(fs.statSync(fp).mtimeMs) || 0;
      } catch {}
      metaMap.set(id, {
        id,
        name,
        archived: parsed.archived === true,
        primaryPath: workspacePaths[0] || '',
        workspacePaths,
        mtimeMs
      });
    }
  } catch {}
  return metaMap;
}

function buildProjectsWorkspaceIndex(projectsMetaMap, homeNorm) {
  const normalizedProjects = [];
  const pathOwnerCount = new Map();
  const allDistinctProjPaths = new Set();

  const entries = projectsMetaMap instanceof Map
    ? Array.from(projectsMetaMap.values())
    : Object.values(projectsMetaMap || {});

  for (const proj of entries) {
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

  const broadContainerPaths = new Set();
  if (normalizedProjects.length) {
    for (const p of allDistinctProjPaths) {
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

  return { normalizedProjects, pathOwnerCount, broadContainerPaths };
}

function matchWorkspacePathsToProjectId(trajPaths, projectsMetaMap, options = {}, cachedIndex = null) {
  if (!Array.isArray(trajPaths) || !trajPaths.length || !projectsMetaMap) return '';
  const homeRaw = String(options.homeDir || os.homedir() || '').trim();
  const homeNorm = homeRaw ? canonicalizeWorkspacePath(homeRaw) : '';
  const { normalizedProjects, pathOwnerCount, broadContainerPaths } =
    cachedIndex || buildProjectsWorkspaceIndex(projectsMetaMap, homeNorm);
  if (!normalizedProjects.length) return '';

  const canonTrajPaths = trajPaths.map(canonicalizeWorkspacePath).filter(Boolean);
  if (!canonTrajPaths.length) return '';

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
      for (const wsPath of canonTrajPaths) {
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
      bestTied = true;
    }
  }

  return (best && !bestTied) ? best.id : '';
}

function loadProjectUsageRegistry(agDirOrPath) {
  const fp = getProjectUsageRegistryPath(agDirOrPath);
  const res = safeReadJsonSync(fp, null);
  const empty = {
    version: REGISTRY_VERSION,
    updatedAt: '',
    projects: {},
    conversations: {}
  };
  if (!res || !res.ok || !res.data || typeof res.data !== 'object') {
    return empty;
  }
  const d = res.data;
  return {
    version: String(d.version || REGISTRY_VERSION),
    updatedAt: String(d.updatedAt || ''),
    projects: (d.projects && typeof d.projects === 'object' && !Array.isArray(d.projects)) ? d.projects : {},
    conversations: (d.conversations && typeof d.conversations === 'object' && !Array.isArray(d.conversations)) ? d.conversations : {}
  };
}

function parseIsoMs(val) {
  if (typeof val === 'number' && Number.isFinite(val)) return val > 1e12 ? val : (val > 1e9 ? val * 1000 : 0);
  if (!val) return 0;
  const ms = Date.parse(String(val));
  return Number.isFinite(ms) ? ms : 0;
}

function parseTrajectoryMetaRecord(id, traj, defaults = {}) {
  const t = traj?.trajectory && typeof traj.trajectory === 'object' ? traj.trajectory : (traj || {});
  const meta = t.trajectoryMetadata || t.metadata || {};
  const ann = t.annotations || {};
  const rawPid = String(meta.projectId || t.projectId || '').trim();
  const rootId = String(
    meta.rootConversationId ||
    t.rootConversationId ||
    t.parentCascadeId ||
    meta.parentCascadeId ||
    ann.parentCascadeId ||
    ''
  ).trim();
  const isSubagent = Boolean(
    (rootId && rootId.toLowerCase() !== String(id).toLowerCase()) ||
    t.isSubagent ||
    meta.isSubagent ||
    ann.isSubagent ||
    t.subagentId
  );
  const workspacePaths = extractTrajectoryWorkspacePaths(t);
  const title = String(ann.title || t.summary || t.title || '').trim();
  const archived = ann.archived === true || defaults.archived === true;
  const lastActiveAt = Math.max(
    parseIsoMs(t.lastModifiedTime),
    parseIsoMs(ann.lastUserViewTime),
    parseIsoMs(meta.createdAt),
    parseIsoMs(t.createdTime),
    0
  );
  return {
    id,
    rawProjectId: rawPid,
    workspacePaths,
    rootConversationId: rootId && rootId.toLowerCase() !== String(id).toLowerCase() ? rootId : '',
    isSubagent,
    title,
    archived,
    lastActiveAt,
    resolvedVia: defaults.resolvedVia || 'all_trajectories'
  };
}

function extractTranscriptHeadInfo(transcriptPath, wsIndex) {
  const out = { matchedProjectId: '', fallbackTitle: '' };
  if (!transcriptPath) return out;
  let head = '';
  try {
    const fd = fs.openSync(transcriptPath, 'r');
    try {
      const buf = Buffer.alloc(65536);
      const bytesRead = fs.readSync(fd, buf, 0, buf.length, 0);
      if (bytesRead <= 0) return out;
      head = buf.toString('utf8', 0, bytesRead);
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return out;
  }
  if (!head) return out;

  // 提取首条 USER_INPUT 作为历史对话缺失标题时的语义兜底标题
  const lines = head.split(/\r?\n/);
  for (let i = 0; i < Math.min(lines.length, 25); i++) {
    const ln = lines[i];
    if (!ln || !ln.includes('USER_INPUT')) continue;
    try {
      const obj = JSON.parse(ln);
      if (obj && obj.type === 'USER_INPUT' && typeof obj.content === 'string') {
        const match = obj.content.match(/<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/);
        const cleaned = String(match ? match[1] : obj.content).replace(/\s+/g, ' ').trim();
        if (cleaned) {
          out.fallbackTitle = cleaned.slice(0, 48) + (cleaned.length > 48 ? '…' : '');
        }
        break;
      }
    } catch {}
  }

  if (!wsIndex || !wsIndex.normalizedProjects.length) return out;

  const candidates = [];
  for (const { proj, normPaths } of wsIndex.normalizedProjects) {
    for (const p of normPaths) {
      if (p.length < 4 || wsIndex.broadContainerPaths.has(p)) continue;
      if ((wsIndex.pathOwnerCount.get(p) || 1) !== 1) continue;
      candidates.push({ projectId: proj.id, path: p });
    }
  }
  candidates.sort((a, b) => b.path.length - a.path.length);

  let bestPid = '';
  let bestScore = 0;
  for (const cand of candidates) {
    if (!head.includes(cand.path)) continue;
    let hits = 0;
    let pos = 0;
    while ((pos = head.indexOf(cand.path, pos)) !== -1) {
      hits += 1;
      pos += cand.path.length;
      if (hits >= 30) break;
    }
    const score = hits * 1000 + cand.path.length;
    if (score > bestScore) {
      bestScore = score;
      bestPid = cand.projectId;
    }
  }
  out.matchedProjectId = bestPid;
  return out;
}

function collectCandidateCascadeIds(agDir, agCliDir, registry) {
  const ids = new Map();
  const addId = (rawId, source, transcriptPath) => {
    const id = String(rawId || '').trim();
    if (!id || id.startsWith('__')) return;
    const prev = ids.get(id);
    if (!prev) {
      ids.set(id, { id, source: source || 'desktop', transcriptPath: transcriptPath || '' });
    } else if (transcriptPath && !prev.transcriptPath) {
      prev.transcriptPath = transcriptPath;
    }
  };

  const scanBrainDir = (brainDir, source) => {
    try {
      if (!fs.existsSync(brainDir)) return;
      for (const entry of fs.readdirSync(brainDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const stdLog = path.join(brainDir, entry.name, '.system_generated', 'logs', 'transcript.jsonl');
        const dirLog = path.join(brainDir, entry.name, 'transcript.jsonl');
        const tp = fs.existsSync(stdLog) ? stdLog : (fs.existsSync(dirLog) ? dirLog : '');
        addId(entry.name, source, tp);
      }
    } catch {}
  };

  if (agDir) scanBrainDir(path.join(agDir, 'brain'), 'desktop');
  if (agCliDir) scanBrainDir(path.join(agCliDir, 'brain'), 'cli');

  if (agDir) {
    const ledgerRes = safeReadJsonSync(path.join(agDir, 'pricing_ledger_v1.json'), null);
    const calls = ledgerRes?.ok && ledgerRes.data?.calls ? ledgerRes.data.calls : {};
    for (const c of Object.values(calls)) {
      if (c && c.cascadeId) {
        addId(c.cascadeId, c.source === 'cli' ? 'cli' : 'desktop', '');
      }
    }
  }

  for (const [cid, conv] of Object.entries(registry?.conversations || {})) {
    addId(cid, conv?.source || 'desktop', '');
  }

  return ids;
}

function withTimeout(promise, ms, fallback = null) {
  let timer = null;
  return Promise.race([
    Promise.resolve(promise).catch(() => fallback),
    new Promise((resolve) => {
      timer = setTimeout(() => resolve(fallback), ms);
      if (typeof timer.unref === 'function') timer.unref();
    })
  ]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

async function resolveProjectRegistryContextAsync(options = {}) {
  const home = process.env.USERPROFILE || os.homedir();
  const agDir = options.agDir || process.env.AG_DIR || path.join(home, '.gemini', 'antigravity');
  const agCliDir = options.agCliDir || process.env.AG_CLI_DIR || path.join(home, '.gemini', 'antigravity-cli');
  const isIsolatedTest = Boolean(options.agDir) && options.enableLiveRpc !== true && typeof options.callLanguageServer !== 'function';
  const cacheKey = `${agDir}|${agCliDir}|${options.configDir || ''}`;

  if (!options.force && !options.agDir) {
    const cached = PROJECT_REGISTRY_CACHE.get(cacheKey);
    if (cached && Date.now() - cached.resolvedAt < PROJECT_CONTEXT_TTL_MS) {
      return cached;
    }
  }

  const projectsMetaMap = loadAllProjectsMetaFromDisk({
    agDir: options.agDir,
    configDir: options.configDir,
    homeDir: options.homeDir || home
  });
  const projectsMetaObj = {};
  for (const [pid, proj] of projectsMetaMap.entries()) {
    projectsMetaObj[pid] = proj;
  }

  if (options.projectRegistryInput && typeof options.projectRegistryInput === 'object') {
    return {
      projectsMetaObj: { ...projectsMetaObj, ...(options.projectRegistryInput.projectsMetaObj || {}) },
      trajectoriesById: options.projectRegistryInput.trajectoriesById || {},
      resolvedAt: Date.now()
    };
  }

  const registry = loadProjectUsageRegistry(agDir);
  const trajectoriesById = {};
  const candidateMap = collectCandidateCascadeIds(agDir, agCliDir, registry);

  let callRpc = typeof options.callLanguageServer === 'function' ? options.callLanguageServer : null;
  if (!callRpc && !isIsolatedTest) {
    try {
      const localApi = require('./local-api');
      const api = await withTimeout(localApi.connect({ strictPort: false }), 2500, null);
      if (api && typeof api.call === 'function') {
        callRpc = (method, body) => api.call(method, body);
      }
    } catch {}
  }

  const allTrajIds = new Set();
  if (callRpc) {
    const allRes = await withTimeout(callRpc('GetAllCascadeTrajectories', {}), 3500, null);
    const trajMap = allRes?.trajectorySummaries || allRes?.trajectories || {};
    for (const [id, t] of Object.entries(trajMap)) {
      allTrajIds.add(id);
      trajectoriesById[id] = parseTrajectoryMetaRecord(id, t, { resolvedVia: 'all_trajectories' });
    }

    const unresolvedIds = [];
    for (const [cid, info] of candidateMap.entries()) {
      if (allTrajIds.has(cid)) continue;
      const existing = registry.conversations[cid];
      if (existing && existing.resolvedVia === 'single_trajectory' && existing.projectId) {
        continue;
      }
      if (!info.transcriptPath && existing && existing.resolvedAt > 0) continue;
      unresolvedIds.push(cid);
    }

    if (unresolvedIds.length > 0) {
      const concurrency = Math.max(1, Math.min(6, Number(options.rpcConcurrency) || 6));
      const budgetMs = Number(options.rpcBudgetMs) > 0 ? Number(options.rpcBudgetMs) : 4500;
      const deadline = Date.now() + budgetMs;
      let cursor = 0;

      const worker = async () => {
        while (cursor < unresolvedIds.length && Date.now() < deadline) {
          const cid = unresolvedIds[cursor++];
          const singleRes = await withTimeout(
            callRpc('GetCascadeTrajectory', { cascadeId: cid, trajectoryVerbosity: 0 }),
            2000,
            null
          );
          if (singleRes && (singleRes.trajectory || singleRes.metadata || singleRes.trajectoryMetadata || singleRes.cascadeId)) {
            trajectoriesById[cid] = parseTrajectoryMetaRecord(cid, singleRes, {
              archived: true,
              resolvedVia: 'single_trajectory'
            });
          }
        }
      };

      await Promise.all(Array.from({ length: Math.min(concurrency, unresolvedIds.length) }, () => worker()));
    }
  }

  const homeNorm = canonicalizeWorkspacePath(options.homeDir || home);
  const wsIndex = buildProjectsWorkspaceIndex(projectsMetaMap, homeNorm);
  for (const [cid, info] of candidateMap.entries()) {
    const existing = registry.conversations[cid];
    const currentEntry = trajectoriesById[cid];
    const needsPid = !currentEntry && !(existing && existing.projectId && !isSyntheticProjectId(existing.projectId));
    const needsTitle = !(currentEntry?.title) && !(existing?.title);
    if (!info.transcriptPath || (!needsPid && !needsTitle)) continue;

    const headInfo = extractTranscriptHeadInfo(info.transcriptPath, needsPid ? wsIndex : null);
    if (currentEntry) {
      if (!currentEntry.title && headInfo.fallbackTitle) {
        currentEntry.title = headInfo.fallbackTitle;
      }
      continue;
    }
    if (headInfo.matchedProjectId) {
      trajectoriesById[cid] = {
        id: cid,
        rawProjectId: headInfo.matchedProjectId,
        workspacePaths: projectsMetaMap.get(headInfo.matchedProjectId)?.workspacePaths || [],
        rootConversationId: '',
        isSubagent: false,
        title: existing?.title || headInfo.fallbackTitle || '',
        archived: existing?.archived === true || !allTrajIds.has(cid),
        lastActiveAt: existing?.lastActiveAt || 0,
        resolvedVia: 'transcript_path'
      };
    } else if (headInfo.fallbackTitle && existing && !existing.title) {
      trajectoriesById[cid] = {
        id: cid,
        rawProjectId: existing.projectId || '',
        workspacePaths: Array.isArray(existing.workspacePaths) ? existing.workspacePaths : [],
        rootConversationId: existing.rootConversationId || '',
        isSubagent: Boolean(existing.isSubagent),
        title: headInfo.fallbackTitle,
        archived: Boolean(existing.archived),
        lastActiveAt: existing.lastActiveAt || 0,
        resolvedVia: existing.resolvedVia || ''
      };
    }
  }

  const ctx = {
    projectsMetaObj,
    trajectoriesById,
    resolvedAt: Date.now()
  };

  if (!options.agDir) {
    PROJECT_REGISTRY_CACHE.set(cacheKey, ctx);
  }
  return ctx;
}

function emptyUsageTotals() {
  return { total: 0, input: 0, cache: 0, output: 0, steps: 0, costUSD: 0 };
}

function addUsageTotals(target, delta) {
  target.total += Number(delta.total) || 0;
  target.input += Number(delta.input) || 0;
  target.cache += Number(delta.cache) || 0;
  target.output += Number(delta.output) || 0;
  target.steps += Number(delta.steps) || 0;
  target.costUSD = Math.round(((Number(target.costUSD) || 0) + (Number(delta.costUSD) || 0)) * 1e6) / 1e6;
}

function resolveCanonicalProjectInfo(rawPid, workspacePaths, projectsMetaMap, wsIndex, fallbackTitle = '') {
  const pidTrim = String(rawPid || '').trim();
  const lowerPid = pidTrim.toLowerCase();

  if (lowerPid === 'outside-of-project' || lowerPid === 'standalone') {
    return {
      projectId: SPECIAL_STANDALONE_ID,
      projectName: '独立对话',
      archived: false,
      special: true
    };
  }

  let matchedPid = '';
  if (pidTrim && !isSyntheticProjectId(pidTrim)) {
    matchedPid = pidTrim;
  }
  if ((!matchedPid || !projectsMetaMap.has(matchedPid)) && Array.isArray(workspacePaths) && workspacePaths.length) {
    const byWs = matchWorkspacePathsToProjectId(workspacePaths, projectsMetaMap, {}, wsIndex);
    if (byWs) matchedPid = byWs;
  }

  if (!matchedPid) {
    return {
      projectId: SPECIAL_UNASSIGNED_ID,
      projectName: '未归属项目',
      archived: false,
      special: true
    };
  }

  const meta = projectsMetaMap.get(matchedPid);
  if (meta) {
    return {
      projectId: matchedPid,
      projectName: meta.name || matchedPid,
      archived: Boolean(meta.archived),
      special: false
    };
  }

  const wsName = Array.isArray(workspacePaths) && workspacePaths[0]
    ? path.basename(String(workspacePaths[0]))
    : '';
  return {
    projectId: matchedPid,
    projectName: wsName || fallbackTitle || matchedPid.slice(0, 8),
    archived: false,
    special: false
  };
}

function formatDateMinusDays(todayKey, days) {
  const m = String(todayKey || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return '';
  const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  dt.setDate(dt.getDate() - days);
  const y = dt.getFullYear();
  const mo = String(dt.getMonth() + 1).padStart(2, '0');
  const d = String(dt.getDate()).padStart(2, '0');
  return `${y}-${mo}-${d}`;
}

function buildAndPersistProjectUsage(params = {}) {
  const agDir = params.agDir;
  const calls = Array.isArray(params.calls) ? params.calls : [];
  const ctx = params.projectRegistryContext || {};
  const todayKey = /^\d{4}-\d{2}-\d{2}$/.test(String(params.todayKey || ''))
    ? String(params.todayKey)
    : new Date().toISOString().slice(0, 10);
  const monthPrefix = todayKey.slice(0, 7);
  const week7StartKey = formatDateMinusDays(todayKey, 6);

  const registry = agDir ? loadProjectUsageRegistry(agDir) : {
    version: REGISTRY_VERSION,
    updatedAt: '',
    projects: {},
    conversations: {}
  };

  const projectsMetaMap = new Map();
  for (const [pid, proj] of Object.entries(registry.projects || {})) {
    if (proj && pid && !isSyntheticProjectId(pid)) {
      projectsMetaMap.set(pid, {
        id: pid,
        name: String(proj.name || pid),
        archived: Boolean(proj.archived),
        workspacePaths: Array.isArray(proj.workspacePaths) ? proj.workspacePaths : [],
        mtimeMs: Number(proj.mtimeMs ?? proj.updatedAt) || 0
      });
    }
  }
  for (const [pid, proj] of Object.entries(ctx.projectsMetaObj || {})) {
    if (proj && pid && !isSyntheticProjectId(pid)) {
      const prevMeta = projectsMetaMap.get(pid);
      projectsMetaMap.set(pid, {
        id: pid,
        name: String(proj.name || pid),
        archived: Boolean(proj.archived),
        workspacePaths: Array.isArray(proj.workspacePaths) ? proj.workspacePaths : [],
        mtimeMs: Number(proj.mtimeMs ?? proj.updatedAt ?? prevMeta?.mtimeMs) || 0
      });
    }
  }

  const homeNorm = canonicalizeWorkspacePath(params.homeDir || os.homedir());
  const wsIndex = buildProjectsWorkspaceIndex(projectsMetaMap, homeNorm);
  const trajs = ctx.trajectoriesById || {};

  // 1. 按当前扫描 calls 汇总每个 (cascadeId, date)
  const scannedConvAgg = new Map();
  for (const c of calls) {
    if (!c || typeof c !== 'object') continue;
    const cid = String(c.cascadeId || '').trim();
    if (!cid) continue;
    const dateKey = String(c.date || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) continue;

    const inp = Math.max(0, Number(c.inputTokens ?? c.input_tokens ?? c.input ?? 0) || 0);
    const cache = Math.max(0, Number(c.cacheTokens ?? c.cacheReadTokens ?? c.cache_read_tokens ?? c.cached ?? 0) || 0);
    const outp = Math.max(0, Number(c.outputTokens ?? c.output_tokens ?? c.output ?? 0) || 0);
    const rawTot = Number(c.totalTokens ?? c.total ?? 0) || 0;
    const tot = rawTot > 0 ? rawTot : (inp + cache + outp);
    if (tot <= 0) continue;

    let entry = scannedConvAgg.get(cid);
    if (!entry) {
      entry = {
        id: cid,
        source: c.source === 'cli' ? 'cli' : 'desktop',
        lastActiveAt: 0,
        daily: {}
      };
      scannedConvAgg.set(cid, entry);
    }
    if (c.source === 'cli') entry.source = 'cli';
    const ts = Number(c.timestamp) || parseIsoMs(c.created_at) || 0;
    if (ts > entry.lastActiveAt) entry.lastActiveAt = ts;

    if (!entry.daily[dateKey]) entry.daily[dateKey] = emptyUsageTotals();
    addUsageTotals(entry.daily[dateKey], {
      total: tot,
      input: inp,
      cache,
      output: outp,
      steps: 1,
      costUSD: Number(c.costUSD) || 0
    });
  }

  // 2. 合并进持久化登记册（保护已删对话历史 + 对当前活跃/扫描会话取完整扫描与登记大值）
  const nextConversations = {};
  for (const [cid, prev] of Object.entries(registry.conversations || {})) {
    if (!prev || typeof prev !== 'object') continue;
    nextConversations[cid] = {
      id: cid,
      projectId: String(prev.projectId || ''),
      projectName: String(prev.projectName || ''),
      rootConversationId: String(prev.rootConversationId || ''),
      isSubagent: Boolean(prev.isSubagent),
      title: String(prev.title || ''),
      source: prev.source === 'cli' ? 'cli' : 'desktop',
      archived: Boolean(prev.archived),
      workspacePaths: Array.isArray(prev.workspacePaths) ? prev.workspacePaths.slice() : [],
      resolvedVia: String(prev.resolvedVia || ''),
      resolvedAt: Number(prev.resolvedAt) || 0,
      lastActiveAt: Number(prev.lastActiveAt) || 0,
      daily: prev.daily && typeof prev.daily === 'object' ? JSON.parse(JSON.stringify(prev.daily)) : {}
    };
  }

  const allConvIds = new Set([...Object.keys(nextConversations), ...scannedConvAgg.keys(), ...Object.keys(trajs)]);
  for (const cid of allConvIds) {
    const scan = scannedConvAgg.get(cid);
    const meta = trajs[cid];
    if (!scan && !nextConversations[cid]) continue;

    const conv = nextConversations[cid] || {
      id: cid,
      projectId: '',
      projectName: '',
      rootConversationId: '',
      isSubagent: false,
      title: '',
      source: scan?.source || 'desktop',
      archived: false,
      workspacePaths: [],
      resolvedVia: '',
      resolvedAt: 0,
      lastActiveAt: 0,
      daily: {}
    };

    if (scan) {
      if (scan.source) conv.source = scan.source;
      if (scan.lastActiveAt > conv.lastActiveAt) conv.lastActiveAt = scan.lastActiveAt;
      for (const [dKey, dVal] of Object.entries(scan.daily)) {
        const prevD = conv.daily[dKey];
        if (!prevD || dVal.total >= (Number(prevD.total) || 0)) {
          conv.daily[dKey] = {
            total: dVal.total,
            input: dVal.input,
            cache: dVal.cache,
            output: dVal.output,
            steps: dVal.steps,
            costUSD: dVal.costUSD
          };
        }
      }
    }

    if (meta) {
      if (meta.rawProjectId) conv.projectId = meta.rawProjectId;
      if (Array.isArray(meta.workspacePaths) && meta.workspacePaths.length) {
        conv.workspacePaths = meta.workspacePaths.slice();
      }
      if (meta.rootConversationId) {
        conv.rootConversationId = meta.rootConversationId;
        conv.isSubagent = true;
      } else if (meta.isSubagent) {
        conv.isSubagent = true;
      }
      if (meta.title) conv.title = meta.title;
      if (meta.resolvedVia === 'all_trajectories') {
        conv.archived = Boolean(meta.archived);
      } else if (meta.archived) {
        conv.archived = true;
      }
      if (meta.lastActiveAt > conv.lastActiveAt) conv.lastActiveAt = meta.lastActiveAt;
      if (meta.resolvedVia) conv.resolvedVia = meta.resolvedVia;
      conv.resolvedAt = Number(ctx.resolvedAt) || Date.now();
    }

    nextConversations[cid] = conv;
  }

  // 3. 解析每条对话的最终归属（含子代理向主对话继承）
  const resolvedConvMeta = new Map();
  const resolveRawConv = (cid, visited = new Set()) => {
    if (resolvedConvMeta.has(cid)) return resolvedConvMeta.get(cid);
    const conv = nextConversations[cid];
    if (!conv) return null;

    if (conv.rootConversationId && !visited.has(cid)) {
      visited.add(cid);
      const parentInfo = resolveRawConv(conv.rootConversationId, visited);
      if (parentInfo && parentInfo.projectId && parentInfo.projectId !== SPECIAL_UNASSIGNED_ID) {
        const inherited = {
          ...parentInfo,
          convArchived: Boolean(conv.archived || parentInfo.convArchived)
        };
        resolvedConvMeta.set(cid, inherited);
        return inherited;
      }
    }

    const projInfo = resolveCanonicalProjectInfo(
      conv.projectId,
      conv.workspacePaths,
      projectsMetaMap,
      wsIndex
    );
    const out = {
      projectId: projInfo.projectId,
      projectName: projInfo.projectName,
      projectArchived: projInfo.archived,
      special: projInfo.special,
      convArchived: Boolean(conv.archived || projInfo.archived)
    };
    resolvedConvMeta.set(cid, out);
    return out;
  };

  for (const cid of Object.keys(nextConversations)) {
    const resInfo = resolveRawConv(cid);
    if (resInfo && !resInfo.special && resInfo.projectId) {
      nextConversations[cid].projectName = resInfo.projectName;
      if (!nextConversations[cid].projectId || isSyntheticProjectId(nextConversations[cid].projectId)) {
        nextConversations[cid].projectId = resInfo.projectId;
      }
    }
  }

  // 4. 更新持久化项目快照并仅在变更时写盘
  const nextProjects = {};
  for (const [pid, proj] of projectsMetaMap.entries()) {
    nextProjects[pid] = {
      id: pid,
      name: proj.name,
      archived: Boolean(proj.archived),
      workspacePaths: Array.isArray(proj.workspacePaths) ? proj.workspacePaths.slice() : [],
      updatedAt: Number(proj.mtimeMs) || Number(registry.projects?.[pid]?.updatedAt) || Date.now()
    };
  }

  const prevDigest = crypto.createHash('sha256').update(JSON.stringify({
    projects: registry.projects,
    conversations: registry.conversations
  })).digest('hex');
  const nextDigest = crypto.createHash('sha256').update(JSON.stringify({
    projects: nextProjects,
    conversations: nextConversations
  })).digest('hex');

  const updatedAtIso = new Date().toISOString();
  if (agDir && params.persist !== false && prevDigest !== nextDigest) {
    safeWriteJsonSync(getProjectUsageRegistryPath(agDir), {
      version: REGISTRY_VERSION,
      updatedAt: updatedAtIso,
      projects: nextProjects,
      conversations: nextConversations
    });
  }

  // 5. 按项目聚合 & 归集子代理进主对话（无主对话记录的子代理仍保留在项目内）
  const projectBuckets = new Map();
  const getOrCreateProjectBucket = (info) => {
    let bucket = projectBuckets.get(info.projectId);
    if (!bucket) {
      bucket = {
        id: info.projectId,
        name: info.projectName,
        archived: Boolean(info.projectArchived),
        special: Boolean(info.special),
        convMap: new Map()
      };
      projectBuckets.set(info.projectId, bucket);
    }
    return bucket;
  };

  for (const [cid, conv] of Object.entries(nextConversations)) {
    const info = resolvedConvMeta.get(cid);
    if (!info) continue;

    const allTotals = emptyUsageTotals();
    const monthTotals = emptyUsageTotals();
    const week7Totals = emptyUsageTotals();
    const todayTotals = emptyUsageTotals();
    let lastActiveDate = '';

    for (const [dKey, dVal] of Object.entries(conv.daily || {})) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dKey) || !dVal) continue;
      const t = Number(dVal.total) || 0;
      if (t <= 0) continue;
      if (!lastActiveDate || dKey > lastActiveDate) lastActiveDate = dKey;
      addUsageTotals(allTotals, dVal);
      if (dKey.startsWith(monthPrefix)) addUsageTotals(monthTotals, dVal);
      if (week7StartKey && dKey >= week7StartKey && dKey <= todayKey) addUsageTotals(week7Totals, dVal);
      if (dKey === todayKey) addUsageTotals(todayTotals, dVal);
    }

    if (allTotals.total <= 0) continue;

    const bucket = getOrCreateProjectBucket(info);
    const parentExists = Boolean(conv.rootConversationId && nextConversations[conv.rootConversationId]);
    const targetConvId = parentExists ? conv.rootConversationId : cid;
    const isSubMerged = parentExists && targetConvId !== cid;

    let targetConv = bucket.convMap.get(targetConvId);
    if (!targetConv) {
      const targetMeta = nextConversations[targetConvId] || conv;
      const targetTitle = String(targetMeta.title || '').trim() || `对话 ${targetConvId.slice(0, 8)}`;
      targetConv = {
        id: targetConvId,
        title: targetTitle,
        source: targetMeta.source === 'cli' ? 'cli' : 'desktop',
        archived: Boolean(targetMeta.archived || info.projectArchived),
        subagentCount: 0,
        lastActiveDate: '',
        lastActiveAt: Number(targetMeta.lastActiveAt) || 0,
        ranges: {
          all: emptyUsageTotals(),
          month: emptyUsageTotals(),
          week7: emptyUsageTotals(),
          today: emptyUsageTotals()
        }
      };
      bucket.convMap.set(targetConvId, targetConv);
    }

    if (isSubMerged) {
      targetConv.subagentCount += 1;
    }
    if (lastActiveDate && (!targetConv.lastActiveDate || lastActiveDate > targetConv.lastActiveDate)) {
      targetConv.lastActiveDate = lastActiveDate;
    }
    if ((Number(conv.lastActiveAt) || 0) > targetConv.lastActiveAt) {
      targetConv.lastActiveAt = Number(conv.lastActiveAt) || 0;
    }
    addUsageTotals(targetConv.ranges.all, allTotals);
    addUsageTotals(targetConv.ranges.month, monthTotals);
    addUsageTotals(targetConv.ranges.week7, week7Totals);
    addUsageTotals(targetConv.ranges.today, todayTotals);
  }

  const projectsOut = [];
  for (const bucket of projectBuckets.values()) {
    const convsOut = [];
    for (const c of bucket.convMap.values()) {
      if (c.ranges.all.total <= 0) continue;
      const compactRanges = { all: c.ranges.all };
      if (c.ranges.month.total > 0) compactRanges.month = c.ranges.month;
      if (c.ranges.week7.total > 0) compactRanges.week7 = c.ranges.week7;
      if (c.ranges.today.total > 0) compactRanges.today = c.ranges.today;
      convsOut.push({
        id: c.id,
        title: c.title,
        source: c.source,
        archived: c.archived,
        subagentCount: c.subagentCount,
        lastActiveDate: c.lastActiveDate,
        lastActiveAt: c.lastActiveAt,
        ranges: compactRanges
      });
    }
    if (!convsOut.length) continue;
    convsOut.sort((a, b) => (b.ranges.all.total - a.ranges.all.total) || (b.lastActiveAt - a.lastActiveAt));
    const projAllTotal = convsOut.reduce((acc, item) => acc + (item.ranges.all.total || 0), 0);
    projectsOut.push({
      id: bucket.id,
      name: bucket.name,
      archived: bucket.archived,
      special: bucket.special,
      _sortTotal: projAllTotal,
      conversations: convsOut
    });
  }

  projectsOut.sort((a, b) => (b._sortTotal - a._sortTotal) || a.name.localeCompare(b.name));
  for (const p of projectsOut) delete p._sortTotal;

  return {
    version: REGISTRY_VERSION,
    updatedAt: updatedAtIso,
    todayKey,
    projects: projectsOut
  };
}

module.exports = {
  REGISTRY_VERSION,
  REGISTRY_FILENAME,
  SPECIAL_STANDALONE_ID,
  SPECIAL_UNASSIGNED_ID,
  getProjectUsageRegistryPath,
  isSyntheticProjectId,
  decodeFileUriToPath,
  canonicalizeWorkspacePath,
  extractTrajectoryWorkspacePaths,
  loadAllProjectsMetaFromDisk,
  buildProjectsWorkspaceIndex,
  matchWorkspacePathsToProjectId,
  loadProjectUsageRegistry,
  resolveProjectRegistryContextAsync,
  buildAndPersistProjectUsage
};
