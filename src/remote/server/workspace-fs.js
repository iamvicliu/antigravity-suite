'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { pathToFileURL } = require('url');
const { safeReadJsonSync, safeWriteJsonSync } = require('../../../meter-storage');
const {
  isCatalogTestEnv,
  isSensitiveHostPath
} = require('./settings');

function createWorkspaceFsDomain(catalog) {
  const {
    INTERNAL_EMPTY_PROJECT_IDS,
    parseIsoTimestampMs,
    decodeFileUriToPath,
    isSyntheticProjectId,
    matchWorkspaceToProjectId,
    loadProjectsMetaFromDisk,
    withRaceTimeout,
    isConversationNotFoundError,
    runRpcCallDetailed,
    callLocalLanguageServerDetailed,
    inspectSubagentRecord,
    isSideQuestionTrajectory,
    isInternalHiddenTrajectory,
    defaultCatalogStore
  } = catalog;

function isPathWithinRoot(candidatePath, rootPath) {
  const cand = path.resolve(String(candidatePath || ''));
  const root = path.resolve(String(rootPath || ''));
  const rel = path.relative(root, cand);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function safeRealpathSync(p) {
  return typeof fs.realpathSync.native === 'function' ? fs.realpathSync.native(p) : fs.realpathSync(p);
}

function resolveRealPathWithFallback(targetPath) {
  const abs = path.resolve(String(targetPath || ''));
  const probeRealAt = (p) => {
    let lst = null;
    try {
      lst = fs.lstatSync(p);
    } catch (err) {
      if (err?.code === 'ENOENT') return null;
      throw Object.assign(new Error(`无法安全检查路径状态 (${err?.code || 'ERR'})`), { status: 403 });
    }
    try {
      return safeRealpathSync(p);
    } catch (err) {
      // 已存在的符号链接（悬空软链/循环软链/无权限目标）一律直接拒绝，绝不回溯拼接放行
      if (lst?.isSymbolicLink()) {
        throw Object.assign(new Error(`检测到悬空或无法解析目标的符号链接 (${err?.code || 'ERR'})，已拒绝访问`), { status: 403 });
      }
      throw Object.assign(new Error(`无法安全验证真实物理路径 (${err?.code || 'ERR'})`), { status: 403 });
    }
  };

  const directReal = probeRealAt(abs);
  if (directReal !== null) return directReal;

  // 仅当目标确实不存在（lstatSync 返回 ENOENT）时，逐级向上校验祖先 lstatSync + realpathSync
  let cur = abs;
  const pending = [];
  while (true) {
    const parent = path.dirname(cur);
    if (parent === cur) {
      throw Object.assign(new Error('无法确认目标路径的真实物理根目录，已拒绝访问'), { status: 403 });
    }
    pending.unshift(path.basename(cur));
    cur = parent;
    const ancestorReal = probeRealAt(cur);
    if (ancestorReal !== null) {
      return path.resolve(ancestorReal, ...pending);
    }
  }
}

function resolveAllowedHostRoots(options = {}) {
  const homeDir = path.resolve(String(options.homeDir || os.homedir()));
  const rawRoots = Array.isArray(options.allowedRoots) && options.allowedRoots.length > 0
    ? options.allowedRoots
    : [homeDir];
  const logicalRoots = [];
  const realRoots = [];
  const seen = new Set();
  for (const r of rawRoots) {
    const s = String(r || '').trim();
    if (!s) continue;
    const abs = path.resolve(s);
    if (seen.has(abs)) continue;
    seen.add(abs);
    logicalRoots.push(abs);
    realRoots.push(resolveRealPathWithFallback(abs));
  }
  if (!logicalRoots.length) {
    logicalRoots.push(homeDir);
    realRoots.push(resolveRealPathWithFallback(homeDir));
  }
  return { homeDir, realHomeDir: resolveRealPathWithFallback(homeDir), logicalRoots, realRoots };
}

function assertSafeHostDirectoryPath(rawPath, options = {}) {
  const { homeDir, realHomeDir, logicalRoots, realRoots } = resolveAllowedHostRoots(options);
  const resolvedPath = resolveHostPathInput(rawPath, homeDir);
  const matchedRootIdx = logicalRoots.findIndex((root) => isPathWithinRoot(resolvedPath, root));
  if (matchedRootIdx < 0) {
    throw Object.assign(new Error('目标路径超出允许访问的宿主机根目录边界'), { status: 403 });
  }
  if (isSensitiveHostPath(resolvedPath, options)) {
    throw Object.assign(new Error('禁止访问敏感系统或凭证目录'), { status: 403 });
  }
  // 显式经 lstatSync 检查非 ENOENT 错误（如 EACCES/ELOOP）并经 realpathSync 二次校验真实物理路径
  let lstat = null;
  try {
    lstat = fs.lstatSync(resolvedPath);
  } catch (err) {
    if (err?.code !== 'ENOENT') {
      throw Object.assign(new Error(`无法安全检查目标路径状态 (${err?.code || 'ERR'})`), { status: 403 });
    }
  }
  const realPath = resolveRealPathWithFallback(resolvedPath);
  const matchedRealIdx = realRoots.findIndex((root) => isPathWithinRoot(realPath, root));
  if (matchedRealIdx < 0) {
    throw Object.assign(new Error('检测到符号链接指向授权目录之外，已拒绝访问'), { status: 403 });
  }
  if (isSensitiveHostPath(realPath, options)) {
    throw Object.assign(new Error('检测到符号链接指向敏感目录，已拒绝访问'), { status: 403 });
  }
  return {
    resolvedPath,
    realPath,
    lstat,
    homeDir,
    realHomeDir,
    matchedRoot: logicalRoots[matchedRootIdx],
    matchedRealRoot: realRoots[matchedRealIdx],
    logicalRoots,
    realRoots
  };
}

function resolveHostPathInput(rawPath, homeDir = os.homedir()) {
  const baseHome = path.resolve(String(homeDir || os.homedir()));
  const raw = String(rawPath ?? '').trim();
  if (raw.includes('\0')) {
    throw Object.assign(new Error('目录路径包含非法字符'), { status: 400 });
  }
  if (!raw || raw === '~') return baseHome;
  if (raw.startsWith('~/') || raw.startsWith('~\\')) {
    return path.resolve(baseHome, raw.slice(2));
  }
  if (!path.isAbsolute(raw)) {
    return path.resolve(baseHome, raw);
  }
  return path.resolve(raw);
}

function readGitDefaultBranchFromDisk(dirPath) {
  try {
    const gitHeadPath = path.join(dirPath, '.git', 'HEAD');
    if (fs.existsSync(gitHeadPath) && fs.statSync(gitHeadPath).isFile()) {
      const head = fs.readFileSync(gitHeadPath, 'utf8').trim();
      const m = head.match(/^ref:\s*refs\/heads\/(.+)$/);
      if (m && m[1]) return m[1].trim();
    }
  } catch {}
  return '';
}

function buildUniqueSuggestedProjectName(baseName, existingNamesSet, matchedExisting) {
  if (matchedExisting?.name) return matchedExisting.name;
  const clean = String(baseName || '').trim() || 'new-project';
  const hasConflict = (candidate) => existingNamesSet.has(candidate.toLowerCase());
  if (!hasConflict(clean)) return clean;
  for (let i = 2; i < 100; i++) {
    const cand = `${clean} (${i})`;
    if (!hasConflict(cand)) return cand;
  }
  return `${clean}-${Date.now().toString(36).slice(-4)}`;
}

function listHostDirectories(options = {}) {
  const showHidden = Boolean(options.showHidden);
  const {
    resolvedPath,
    realPath,
    homeDir,
    matchedRoot,
    matchedRealRoot,
    realRoots
  } = assertSafeHostDirectoryPath(options.dirPath, options);

  let stat;
  try {
    stat = fs.statSync(realPath);
  } catch (err) {
    if (err?.code === 'EACCES' || err?.code === 'EPERM') {
      throw Object.assign(new Error('无权限读取该目录'), { status: 403 });
    }
    throw Object.assign(new Error('目标路径不存在或无法访问'), { status: 400 });
  }
  if (!stat.isDirectory()) {
    throw Object.assign(new Error('目标路径不是文件夹'), { status: 400 });
  }

  let dirents;
  try {
    dirents = fs.readdirSync(realPath, { withFileTypes: true });
  } catch (err) {
    if (err?.code === 'EACCES' || err?.code === 'EPERM') {
      throw Object.assign(new Error('无权限列出该目录内容'), { status: 403 });
    }
    throw Object.assign(new Error('读取目录列表失败'), { status: 400 });
  }

  const { metaMap } = loadProjectsMetaFromDisk({
    configDir: options.configDir,
    bypassCache: options.bypassCache !== undefined ? Boolean(options.bypassCache) : true
  });
  const primaryPathMap = new Map();
  const existingNamesSet = new Set();
  for (const proj of metaMap.values()) {
    if (proj.name) existingNamesSet.add(proj.name.toLowerCase());
    if (proj.primaryPath) {
      const norm = path.resolve(proj.primaryPath);
      if (!primaryPathMap.has(norm)) {
        primaryPathMap.set(norm, { id: proj.id, name: proj.name });
      }
    }
  }

  const hasCustomAllowedRoots = Array.isArray(options.allowedRoots) && options.allowedRoots.length > 0;
  const rootCandidates = hasCustomAllowedRoots
    ? logicalRoots.map((r) => ({ label: path.basename(r) || r, path: r }))
    : [
        { label: '主目录 (~)', path: homeDir },
        { label: 'codebase', path: path.join(homeDir, 'codebase') },
        { label: 'shared', path: path.join(homeDir, 'shared') },
        { label: 'Projects', path: path.join(homeDir, 'Projects') },
        { label: 'Developer', path: path.join(homeDir, 'Developer') },
        { label: 'Desktop', path: path.join(homeDir, 'Desktop') },
        { label: 'Documents', path: path.join(homeDir, 'Documents') }
      ];
  const roots = [];
  const seenRoots = new Set();
  for (const rc of rootCandidates) {
    const abs = path.resolve(rc.path);
    if (seenRoots.has(abs)) continue;
    try {
      const checkedRoot = assertSafeHostDirectoryPath(abs, options);
      if (fs.statSync(checkedRoot.realPath).isDirectory()) {
        fs.accessSync(checkedRoot.realPath, fs.constants.R_OK);
        seenRoots.add(checkedRoot.resolvedPath);
        roots.push({ label: rc.label, path: checkedRoot.resolvedPath });
      }
    } catch {}
  }

  const allEntries = [];
  for (const d of dirents) {
    const name = String(d?.name || '');
    if (!name || name === '.' || name === '..') continue;
    const isHidden = name.startsWith('.');
    if (!showHidden && isHidden) continue;
    const childFull = path.join(resolvedPath, name);
    if (isSensitiveHostPath(childFull, options)) continue;
    let isDir = false;
    try {
      if (d.isDirectory()) {
        if (isSensitiveHostPath(path.join(realPath, name), options)) continue;
        isDir = true;
      } else if (d.isSymbolicLink()) {
        const realChild = safeRealpathSync(childFull);
        if (!realRoots.some((r) => isPathWithinRoot(realChild, r)) || isSensitiveHostPath(realChild, options)) {
          continue;
        }
        if (fs.statSync(realChild).isDirectory()) isDir = true;
      }
    } catch {}
    if (!isDir) continue;
    const linked = primaryPathMap.get(childFull) || null;
    let isGitRepo = false;
    try {
      isGitRepo = fs.existsSync(path.join(childFull, '.git'));
    } catch {}
    allEntries.push({
      name,
      path: childFull,
      isHidden,
      isGitRepo,
      existingProjectId: linked?.id || '',
      existingProjectName: linked?.name || ''
    });
  }

  allEntries.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true, sensitivity: 'base' }));
  const MAX_DIR_ENTRIES = 300;
  const truncated = allEntries.length > MAX_DIR_ENTRIES;
  const entries = truncated ? allEntries.slice(0, MAX_DIR_ENTRIES) : allEntries;

  const parsedRoot = path.parse(resolvedPath).root;
  const candidateParent = resolvedPath === parsedRoot ? '' : path.dirname(resolvedPath);
  const atBoundary = resolvedPath === matchedRoot
    || realPath === matchedRealRoot
    || !candidateParent
    || !isPathWithinRoot(candidateParent, matchedRoot);
  const parentPath = atBoundary ? '' : candidateParent;
  const currentName = path.basename(resolvedPath) || resolvedPath;
  const existingProject = primaryPathMap.get(resolvedPath) || null;
  let selfIsGitRepo = false;
  try {
    selfIsGitRepo = fs.existsSync(path.join(resolvedPath, '.git'));
  } catch {}
  const suggestedName = buildUniqueSuggestedProjectName(currentName, existingNamesSet, existingProject);

  return {
    ok: true,
    path: resolvedPath,
    currentName,
    parentPath,
    isGitRepo: selfIsGitRepo,
    existingProject,
    suggestedName,
    showHidden,
    roots,
    entries,
    truncated
  };
}

function createHostSubdirectory(payload = {}, options = {}) {
  const rawParent = String(payload?.parentPath || '').trim();
  if (!rawParent) {
    throw Object.assign(new Error('缺少父目录路径'), { status: 400 });
  }
  const { resolvedPath: resolvedParent, realPath: realParent } = assertSafeHostDirectoryPath(rawParent, options);
  let parentStat;
  try {
    parentStat = fs.statSync(realParent);
  } catch (err) {
    if (err?.code === 'EACCES' || err?.code === 'EPERM') {
      throw Object.assign(new Error('无权限访问父目录'), { status: 403 });
    }
    throw Object.assign(new Error('父目录不存在'), { status: 400 });
  }
  if (!parentStat.isDirectory()) {
    throw Object.assign(new Error('父路径不是文件夹'), { status: 400 });
  }

  const rawName = String(payload?.name || '').trim();
  if (!rawName || rawName === '.' || rawName === '..' || /[\\/\0]/.test(rawName)) {
    throw Object.assign(new Error('文件夹名称非法，不可为空或包含斜杠'), { status: 400 });
  }

  const targetPath = path.join(resolvedParent, rawName);
  const { realPath: realTargetPath } = assertSafeHostDirectoryPath(targetPath, options);
  let existingLstat = null;
  try {
    existingLstat = fs.lstatSync(targetPath);
  } catch {}
  if (existingLstat) {
    const st = fs.statSync(realTargetPath);
    if (!st.isDirectory()) {
      throw Object.assign(new Error('同名文件已存在且不是文件夹'), { status: 400 });
    }
    return { ok: true, existed: true, path: targetPath, name: rawName };
  }

  try {
    fs.mkdirSync(targetPath);
  } catch (err) {
    if (err?.code === 'EACCES' || err?.code === 'EPERM') {
      throw Object.assign(new Error('无权限在该目录创建文件夹'), { status: 403 });
    }
    throw Object.assign(new Error(err?.message || '创建文件夹失败'), { status: 500 });
  }
  return { ok: true, existed: false, path: targetPath, name: rawName };
}

async function connectProjectLsApi(options = {}) {
  const customConnect = options.localApiConnect || globalThis.__AG_REMOTE_TEST_API__;
  let connectFn = customConnect;
  if (!connectFn && !isCatalogTestEnv()) {
    try {
      connectFn = require('../../../local-api').connect;
    } catch {}
  }
  if (!connectFn) return null;
  try {
    return typeof connectFn === 'function' ? await withRaceTimeout(connectFn(), 1500, null) : connectFn;
  } catch {
    return null;
  }
}

function collectSafePreboundProjectFolders(existingResources, options = {}) {
  const { homeDir, realHomeDir } = resolveAllowedHostRoots(options);
  const safeMap = new Map();
  if (!Array.isArray(existingResources)) return safeMap;
  for (const resItem of existingResources) {
    if (!resItem || typeof resItem !== 'object') continue;
    const rawDecoded = decodeFileUriToPath(resItem?.gitFolder?.folderUri || resItem?.folderUri || '');
    if (!rawDecoded || rawDecoded.includes('\0')) continue;
    const logicalPath = path.resolve(rawDecoded);
    const logicalRoot = path.parse(logicalPath).root;
    if (
      !logicalPath ||
      logicalPath === logicalRoot ||
      logicalPath === homeDir ||
      logicalPath === realHomeDir ||
      isSensitiveHostPath(logicalPath, options)
    ) {
      continue;
    }
    let lst = null;
    try {
      lst = fs.lstatSync(logicalPath);
    } catch {
      continue;
    }
    // 严禁将符号链接纳入外部豁免目录：防止指向 /、$HOME、/etc 或未授权目录的软链保留或扩大授权边界
    if (!lst || lst.isSymbolicLink() || !lst.isDirectory()) continue;
    let realPath = '';
    let realStat = null;
    try {
      realPath = safeRealpathSync(logicalPath);
      realStat = fs.statSync(realPath);
    } catch {
      continue;
    }
    if (!realPath || !realStat || !realStat.isDirectory()) continue;
    const realRoot = path.parse(realPath).root;
    if (
      realPath === realRoot ||
      realPath === homeDir ||
      realPath === realHomeDir ||
      isSensitiveHostPath(realPath, options)
    ) {
      continue;
    }
    safeMap.set(logicalPath, { logicalPath, realPath });
  }
  return safeMap;
}

function validateSafeProjectFolderList(rawFoldersInput, options = {}, emptyErrorMsg = '请选择项目文件夹路径') {
  const rawArr = Array.isArray(rawFoldersInput)
    ? rawFoldersInput
    : (rawFoldersInput !== undefined && rawFoldersInput !== null ? [rawFoldersInput] : []);
  const trimmedList = rawArr.map((x) => String(x || '').trim()).filter(Boolean);
  if (!trimmedList.length) {
    throw Object.assign(new Error(emptyErrorMsg), { status: 400 });
  }
  if (trimmedList.length > 32) {
    throw Object.assign(new Error('单个项目最多绑定 32 个目录'), { status: 400 });
  }
  const { homeDir: baseHomeDir, realHomeDir: baseRealHomeDir } = resolveAllowedHostRoots(options);
  const preboundExactMap = options.preboundExactMap instanceof Map ? options.preboundExactMap : null;
  const seenReal = new Set();
  const validated = [];
  for (const rawFolder of trimmedList) {
    let resolvedPath = '';
    let realPath = '';
    let homeDir = baseHomeDir;
    let realHomeDir = baseRealHomeDir;
    try {
      const checked = assertSafeHostDirectoryPath(rawFolder, options);
      resolvedPath = checked.resolvedPath;
      realPath = checked.realPath;
      homeDir = checked.homeDir;
      realHomeDir = checked.realHomeDir;
    } catch (err) {
      if (err?.status !== 403 || !preboundExactMap || preboundExactMap.size === 0) {
        throw err;
      }
      const candLogical = resolveHostPathInput(rawFolder, baseHomeDir);
      const exactHit = preboundExactMap.get(candLogical);
      if (!exactHit) {
        throw err;
      }
      let candLst = null;
      let candReal = '';
      try {
        candLst = fs.lstatSync(candLogical);
        if (!candLst || candLst.isSymbolicLink() || !candLst.isDirectory()) {
          throw err;
        }
        candReal = fs.realpathSync(candLogical);
      } catch {
        throw err;
      }
      if (
        !candReal ||
        candReal !== exactHit.realPath ||
        candReal === path.parse(candReal).root ||
        candReal === baseHomeDir ||
        candReal === baseRealHomeDir ||
        isSensitiveHostPath(candLogical, options) ||
        isSensitiveHostPath(candReal, options)
      ) {
        throw err;
      }
      resolvedPath = candLogical;
      realPath = candReal;
    }
    if (
      resolvedPath === path.parse(resolvedPath).root ||
      realPath === path.parse(realPath).root ||
      resolvedPath === homeDir ||
      realPath === realHomeDir
    ) {
      throw Object.assign(new Error('不支持直接以用户主目录或系统根目录作为项目，请选择具体项目子目录'), { status: 400 });
    }
    let dirStat;
    try {
      dirStat = fs.statSync(realPath);
    } catch (err) {
      if (err?.code === 'EACCES' || err?.code === 'EPERM') {
        throw Object.assign(new Error('无权限访问所选文件夹'), { status: 403 });
      }
      throw Object.assign(new Error('所选项目目录不存在'), { status: 400 });
    }
    if (!dirStat.isDirectory()) {
      throw Object.assign(new Error('所选路径不是文件夹'), { status: 400 });
    }
    if (seenReal.has(realPath)) continue;
    seenReal.add(realPath);
    const folderUri = pathToFileURL(resolvedPath).href.replace(/\/+$/, '');
    validated.push({ resolvedPath, realPath, folderUri });
  }
  if (!validated.length) {
    throw Object.assign(new Error(emptyErrorMsg), { status: 400 });
  }
  return validated;
}

function doesProjectPrimaryMatchTarget(projOrRaw, targetResolvedPath, targetRealPath) {
  if (!projOrRaw || typeof projOrRaw !== 'object') return false;
  let primaryCandidate = String(projOrRaw.primaryPath || '').trim();
  if (!primaryCandidate && Array.isArray(projOrRaw.projectResources?.resources) && projOrRaw.projectResources.resources.length > 0) {
    const r0 = projOrRaw.projectResources.resources[0];
    primaryCandidate = decodeFileUriToPath(r0?.gitFolder?.folderUri || r0?.folderUri || '');
  }
  if (!primaryCandidate) return false;
  const candResolved = path.resolve(primaryCandidate);
  if (candResolved === targetResolvedPath) return true;
  if (targetRealPath) {
    try {
      if (fs.realpathSync(candResolved) === targetRealPath) return true;
    } catch {}
  }
  return false;
}

async function resolveProjectResourcesForFolders(validatedFolders, lsApi, existingResources = []) {
  const existingByReal = new Map();
  if (Array.isArray(existingResources)) {
    for (const resItem of existingResources) {
      if (!resItem || typeof resItem !== 'object') continue;
      const rawUri = resItem?.gitFolder?.folderUri || resItem?.folderUri || '';
      const decoded = decodeFileUriToPath(rawUri);
      if (!decoded) continue;
      let rp = path.resolve(decoded);
      try { rp = fs.realpathSync(decoded); } catch {}
      if (!existingByReal.has(rp)) existingByReal.set(rp, resItem);
    }
  }

  const resources = [];
  const enrichedFolders = [];
  for (const item of validatedFolders) {
    const { resolvedPath, realPath, folderUri } = item;
    const prevRes = existingByReal.get(realPath) || null;
    let isGitRepo = Boolean(prevRes?.gitFolder);
    try {
      if (fs.existsSync(path.join(resolvedPath, '.git')) || fs.existsSync(path.join(realPath, '.git'))) {
        isGitRepo = true;
      }
    } catch {}
    const preservedDefaultBranch = String(prevRes?.gitFolder?.defaultBranch || '').trim();
    let defaultBranch = isGitRepo
      ? (preservedDefaultBranch || readGitDefaultBranchFromDisk(resolvedPath))
      : '';

    if (lsApi && typeof lsApi.call === 'function') {
      try {
        const resolvedFolder = await withRaceTimeout(lsApi.call('ResolveFolder', { folderUri }), 2500, null);
        if (resolvedFolder && (resolvedFolder.resourceType === 'FOLDER_TYPE_GIT_FOLDER' || resolvedFolder.resourceType === 2)) {
          isGitRepo = true;
        }
      } catch {}
      // 仅对新增目录或原配置缺失 defaultBranch 的目录推断默认分支，严禁覆盖未移除目录原有的自定义默认分支
      if (isGitRepo && !preservedDefaultBranch) {
        if (!defaultBranch) {
          defaultBranch = readGitDefaultBranchFromDisk(resolvedPath);
        }
        try {
          const repoRes = await withRaceTimeout(lsApi.call('GetRepoInfos', { repoUris: [folderUri] }), 2500, null);
          const branches = Array.isArray(repoRes?.repos?.[0]?.branches) ? repoRes.repos[0].branches : [];
          if (branches.length) {
            const names = branches.map((b) => String(b?.name || '').trim()).filter(Boolean);
            const cur = branches.find((b) => b?.isCurrentBranch && b?.name)?.name;
            if (names.includes('main')) defaultBranch = 'main';
            else if (names.includes('master')) defaultBranch = 'master';
            else if (cur) defaultBranch = String(cur).trim();
            else if (names[0] && !defaultBranch) defaultBranch = names[0];
          }
        } catch {}
      }
    }

    let resourceObj;
    if (prevRes) {
      if (isGitRepo) {
        const { folderUri: _dropPlainUri, ...restPrev } = prevRes;
        resourceObj = {
          ...restPrev,
          gitFolder: {
            ...(prevRes.gitFolder && typeof prevRes.gitFolder === 'object' ? prevRes.gitFolder : {}),
            folderUri,
            defaultBranch: defaultBranch || ''
          }
        };
      } else {
        const { gitFolder: _dropGit, ...restPrev } = prevRes;
        resourceObj = { ...restPrev, folderUri };
      }
    } else {
      resourceObj = isGitRepo
        ? { gitFolder: { folderUri, defaultBranch: defaultBranch || '' } }
        : { folderUri };
    }
    resources.push(resourceObj);
    enrichedFolders.push({
      resolvedPath,
      realPath,
      folderUri,
      isGitRepo,
      defaultBranch: defaultBranch || ''
    });
  }
  return { resources, enrichedFolders };
}

function isValidEditableProjectId(rawId) {
  const id = String(rawId || '').trim();
  if (!id || id.length > 160) return false;
  if (id === 'ungrouped' || id === 'default' || INTERNAL_EMPTY_PROJECT_IDS.has(id)) return false;
  if (/[\\/\0]/.test(id) || id === '.' || id === '..') return false;
  return true;
}

function isValidReadProjectObject(proj, expectedId = '') {
  if (!proj || typeof proj !== 'object' || Array.isArray(proj)) return false;
  const pid = String(proj.id || '').trim();
  if (!pid) return false;
  if (expectedId && pid !== expectedId) return false;
  const resList = proj.projectResources?.resources;
  if (!proj.projectResources || typeof proj.projectResources !== 'object' || !Array.isArray(resList) || resList.length < 1) {
    return false;
  }
  for (const r of resList) {
    if (!r || typeof r !== 'object') return false;
    const rawUri = r?.gitFolder?.folderUri || r?.folderUri || '';
    const decoded = decodeFileUriToPath(rawUri);
    if (!decoded) return false;
  }
  return true;
}

function isDuplicateProjectRpcError(errOrMsg) {
  const msg = String(errOrMsg?.message || errOrMsg || '').trim();
  if (!msg) return false;
  return /already[_ -]?exists|duplicate|同名|name.*exists|conflict/i.test(msg);
}

async function collectAuthoritativeProjectNameMap(lsApi, options = {}) {
  const { metaMap } = loadProjectsMetaFromDisk({ configDir: options.configDir, bypassCache: true });
  const merged = new Map();
  for (const [id, proj] of metaMap.entries()) {
    if (id && proj?.name) {
      merged.set(id, { id, name: String(proj.name).trim() });
    }
  }
  if (lsApi && typeof lsApi.call === 'function') {
    try {
      const listRes = await withRaceTimeout(lsApi.call('ListProjects', {}), 2000, null);
      let lsProjects = Array.isArray(listRes?.projects) ? listRes.projects.slice() : [];
      const ids = Array.isArray(listRes?.projectIds)
        ? listRes.projectIds.map((x) => String(x || '').trim()).filter(Boolean)
        : [];
      if (!lsProjects.length && ids.length > 0) {
        const batchRes = await withRaceTimeout(lsApi.call('ReadProjects', { ids }), 2500, null).catch(() => null);
        if (Array.isArray(batchRes?.projects) && batchRes.projects.length > 0) {
          lsProjects = batchRes.projects;
        } else {
          const perIdReads = await Promise.all(
            ids.slice(0, 200).map((id) => withRaceTimeout(lsApi.call('ReadProject', { id }), 1500, null).catch(() => null))
          );
          lsProjects = perIdReads.map((r) => r?.project).filter(Boolean);
        }
      }
      for (const p of lsProjects) {
        if (!p || typeof p !== 'object') continue;
        const pid = String(p.id || '').trim();
        if (!pid) continue;
        const pname = String(p.name || '').trim();
        if (p.archived === true || p.sidecar || pname === 'swarm/swarm_board') {
          merged.delete(pid);
          continue;
        }
        if (pname) {
          merged.set(pid, { id: pid, name: pname });
        }
      }
    } catch {}
  }
  return merged;
}

async function createRemoteProject(payload = {}, options = {}) {
  const hasFolderArray = Array.isArray(payload?.folderPaths) && payload.folderPaths.some((x) => String(x || '').trim());
  const rawInputFolders = hasFolderArray ? payload.folderPaths : [payload?.folderPath];
  const validatedFolders = validateSafeProjectFolderList(rawInputFolders, options, '请选择项目文件夹路径');
  const primary = validatedFolders[0];
  const resolvedPath = primary.resolvedPath;
  const isSingleFolderReq = validatedFolders.length === 1;

  const requestedName = String(payload?.name || '').trim();
  if (!requestedName) {
    throw Object.assign(new Error('请输入项目名称'), { status: 400 });
  }
  if (requestedName.length > 120 || /[\r\n\0]/.test(requestedName)) {
    throw Object.assign(new Error('项目名称过长或包含非法控制字符'), { status: 400 });
  }
  const projectName = requestedName;
  const forceNew = Boolean(payload?.forceNew);
  const requestedExistingId = String(payload?.existingProjectId || '').trim();

  const { metaMap } = loadProjectsMetaFromDisk({ configDir: options.configDir, bypassCache: true });
  let matchedExisting = null;
  if (isSingleFolderReq) {
    for (const proj of metaMap.values()) {
      if (doesProjectPrimaryMatchTarget(proj, resolvedPath, primary.realPath)) {
        matchedExisting = proj;
        break;
      }
    }
    if (!matchedExisting && requestedExistingId && metaMap.has(requestedExistingId)) {
      const byId = metaMap.get(requestedExistingId);
      if (doesProjectPrimaryMatchTarget(byId, resolvedPath, primary.realPath)) {
        matchedExisting = byId;
      }
    }

    if (matchedExisting && !forceNew && (!requestedName || requestedName.toLowerCase() === matchedExisting.name.toLowerCase())) {
      return {
        ok: true,
        alreadyExists: true,
        project: {
          id: matchedExisting.id,
          name: matchedExisting.name,
          folderPath: resolvedPath,
          folderPaths: [resolvedPath],
          workspacePaths: [resolvedPath]
        }
      };
    }
  }

  const lsApi = await connectProjectLsApi(options);

  if (isSingleFolderReq && !forceNew && requestedExistingId && lsApi && typeof lsApi.call === 'function') {
    try {
      const readRes = await withRaceTimeout(lsApi.call('ReadProject', { id: requestedExistingId }), 1500, null);
      const rp = readRes?.project;
      if (
        isValidReadProjectObject(rp, requestedExistingId) &&
        !rp.archived &&
        doesProjectPrimaryMatchTarget(rp, resolvedPath, primary.realPath)
      ) {
        const rpName = String(rp.name || requestedName || '').trim();
        if (!requestedName || requestedName.toLowerCase() === rpName.toLowerCase()) {
          return {
            ok: true,
            alreadyExists: true,
            project: {
              id: rp.id,
              name: rpName,
              folderPath: resolvedPath,
              folderPaths: [resolvedPath],
              workspacePaths: [resolvedPath]
            }
          };
        }
      }
    } catch {}
  }

  const authNameMap = await collectAuthoritativeProjectNameMap(lsApi, options);
  for (const proj of authNameMap.values()) {
    if (proj.name && proj.name.toLowerCase() === projectName.toLowerCase()) {
      throw Object.assign(new Error(`同名项目「${proj.name}」已存在，请修改项目名称`), { status: 400 });
    }
  }

  const { resources, enrichedFolders } = await resolveProjectResourcesForFolders(validatedFolders, lsApi, []);
  const primaryEnriched = enrichedFolders[0];
  const projectId = crypto.randomUUID();
  const projectObj = {
    id: projectId,
    name: projectName,
    projectResources: { resources },
    permissionGrants: { v2Migrated: true },
    settings: {},
    isWorkspaceOnly: false
  };

  let created = false;
  let lastLsError = '';
  if (lsApi && typeof lsApi.call === 'function') {
    try {
      await lsApi.call('CreateProject', { project: projectObj });
      created = true;
    } catch (err) {
      lastLsError = err?.message || 'CreateProject 调用失败';
      if (isDuplicateProjectRpcError(lastLsError)) {
        throw Object.assign(new Error(`同名项目「${projectName}」已存在，请修改项目名称`), { status: 400 });
      }
      if (!options.allowDiskFallback) {
        throw Object.assign(new Error(`创建项目失败：${lastLsError}`), { status: 502 });
      }
    }
  }

  const fallbackHome = path.resolve(String(options.homeDir || os.homedir()));
  const effectiveConfigDir = String(options.configDir || process.env.AG_CONFIG_DIR || '').trim()
    || (isCatalogTestEnv() ? '' : path.join(fallbackHome, '.gemini', 'config'));
  if (!created) {
    const canFallback = Boolean(options.allowDiskFallback || options.configDir || process.env.AG_CONFIG_DIR);
    if (!canFallback || !effectiveConfigDir) {
      throw Object.assign(new Error(lastLsError || '无法连接 Antigravity 语言服务以创建项目'), { status: 503 });
    }
    const projFile = path.join(effectiveConfigDir, 'projects', `${projectId}.json`);
    const writeRes = safeWriteJsonSync(projFile, projectObj, {
      indent: 2,
      validate: (d) => d && d.id === projectId && d.name === projectName
    });
    if (!writeRes?.ok) {
      throw Object.assign(new Error(writeRes?.error || '保存项目配置失败'), { status: 500 });
    }
  } else if (options.configDir && effectiveConfigDir) {
    // 隔离测试环境显式传入 configDir 且 mock lsApi 不会落盘时，同步写入隔离目录以便目录元数据缓存立即一致
    const projFile = path.join(effectiveConfigDir, 'projects', `${projectId}.json`);
    safeWriteJsonSync(projFile, projectObj, { indent: 2 });
  }

  defaultCatalogStore.invalidateProjectsCache();
  return {
    ok: true,
    alreadyExists: false,
    project: {
      id: projectId,
      name: projectName,
      folderPath: primaryEnriched.resolvedPath,
      folderPaths: enrichedFolders.map((f) => f.resolvedPath),
      workspacePaths: enrichedFolders.map((f) => f.resolvedPath),
      folderUri: primaryEnriched.folderUri,
      isGitRepo: primaryEnriched.isGitRepo,
      defaultBranch: primaryEnriched.defaultBranch
    }
  };
}

async function readRemoteProjectDetail(projectIdInput, options = {}) {
  const projectId = String(projectIdInput || '').trim();
  if (!isValidEditableProjectId(projectId)) {
    throw Object.assign(new Error('无效的项目 ID'), { status: 400 });
  }
  const lsApi = await connectProjectLsApi(options);
  const explicitConfigDir = String(options.configDir || process.env.AG_CONFIG_DIR || '').trim();
  const hasLsRpc = Boolean(lsApi && typeof lsApi.call === 'function');
  let rawProject = null;
  let lastReadError = '';
  let readFailedFromRpc = false;
  if (hasLsRpc) {
    try {
      const READ_TIMEOUT = Symbol('read-project-timeout');
      const res = await withRaceTimeout(lsApi.call('ReadProject', { id: projectId }), 2500, READ_TIMEOUT);
      if (res === READ_TIMEOUT) {
        readFailedFromRpc = true;
        lastReadError = '调用 LanguageServer ReadProject 超时';
      } else if (isValidReadProjectObject(res?.project, projectId)) {
        rawProject = res.project;
      } else {
        readFailedFromRpc = true;
        lastReadError = 'LanguageServer ReadProject 返回的项目结构不完整或 ID 不匹配';
      }
    } catch (err) {
      readFailedFromRpc = true;
      lastReadError = err?.message || 'ReadProject 调用失败';
    }
  }
  // 严格收紧磁盘读取回退：普通运行（未显式开启 allowDiskFallback）绝不回退读取默认 ~/.gemini/config；
  // 且只要已连接 LanguageServer 而 ReadProject 失败/超时/结构残缺，除非显式指定 allowDiskFallback === true，否则立即报错，绝不用可能滞后的本地磁盘 JSON 解锁编辑
  const canReadDiskFallback = hasLsRpc
    ? Boolean(options.allowDiskFallback === true)
    : Boolean(options.allowDiskFallback === true || explicitConfigDir);
  if (!rawProject && canReadDiskFallback) {
    const fallbackConfigDir = explicitConfigDir
      || (!isCatalogTestEnv() ? path.join(path.resolve(String(options.homeDir || os.homedir())), '.gemini', 'config') : '');
    if (fallbackConfigDir) {
      const fp = path.join(fallbackConfigDir, 'projects', `${projectId}.json`);
      const readRes = safeReadJsonSync(fp, null);
      if (readRes?.ok && isValidReadProjectObject(readRes.data, projectId)) {
        rawProject = readRes.data;
      }
    }
  }
  if (!rawProject) {
    if (readFailedFromRpc) {
      const isNotFound = /not[_ -]?found/i.test(lastReadError);
      throw Object.assign(
        new Error(isNotFound ? '未找到目标项目' : `读取项目完整配置失败：${lastReadError}`),
        { status: isNotFound ? 404 : 502 }
      );
    }
    if (!hasLsRpc && !canReadDiskFallback) {
      throw Object.assign(new Error('无法连接 Antigravity 语言服务以读取项目完整配置'), { status: 503 });
    }
    throw Object.assign(new Error(lastReadError || '未找到目标项目或该项目已归档'), { status: 404 });
  }
  if (rawProject.archived === true) {
    throw Object.assign(new Error('未找到目标项目或该项目已归档'), { status: 404 });
  }
  const resources = Array.isArray(rawProject.projectResources?.resources) ? rawProject.projectResources.resources : [];
  const folderPaths = [];
  const folders = [];
  for (const r of resources) {
    const uri = r?.gitFolder?.folderUri || r?.folderUri || '';
    const p = decodeFileUriToPath(uri);
    if (!p) continue;
    folderPaths.push(p);
    folders.push({
      path: p,
      folderUri: uri,
      isGitRepo: Boolean(r?.gitFolder),
      defaultBranch: String(r?.gitFolder?.defaultBranch || '')
    });
  }
  return {
    ok: true,
    project: {
      id: String(rawProject.id || projectId),
      name: String(rawProject.name || projectId).trim(),
      folderPaths,
      workspacePaths: folderPaths.slice(),
      folders
    }
  };
}

async function updateRemoteProject(payload = {}, options = {}) {
  // 严格护栏：明确禁止通过项目编辑接口执行删除或归档项目
  if (payload?.delete === true || payload?.archived === true || payload?.action === 'delete') {
    throw Object.assign(new Error('不支持删除或归档项目，仅支持修改项目名称与增减绑定目录'), { status: 400 });
  }
  const projectId = String(payload?.id || payload?.projectId || '').trim();
  if (!isValidEditableProjectId(projectId)) {
    throw Object.assign(new Error('无效的项目 ID，无法编辑该项目'), { status: 400 });
  }
  const projectName = String(payload?.name || '').trim();
  if (!projectName) {
    throw Object.assign(new Error('请输入项目名称'), { status: 400 });
  }
  if (projectName.length > 120 || /[\r\n\0]/.test(projectName)) {
    throw Object.assign(new Error('项目名称过长或包含非法控制字符'), { status: 400 });
  }
  const rawInputFolders = Array.isArray(payload?.folderPaths)
    ? payload.folderPaths
    : (payload?.folderPath !== undefined ? [payload.folderPath] : []);
  if (!Array.isArray(rawInputFolders) || !rawInputFolders.some((x) => String(x || '').trim())) {
    throw Object.assign(new Error('请至少保留 1 个有效的项目目录，不支持清空目录或删除项目'), { status: 400 });
  }

  const lsApi = await connectProjectLsApi(options);
  const explicitConfigDir = String(options.configDir || process.env.AG_CONFIG_DIR || '').trim();
  const hasLsRpc = Boolean(lsApi && typeof lsApi.call === 'function');
  let existingProjObj = null;
  let lastReadError = '';
  let readFailedFromRpc = false;
  if (hasLsRpc) {
    try {
      const READ_TIMEOUT = Symbol('read-project-timeout');
      const readRes = await withRaceTimeout(lsApi.call('ReadProject', { id: projectId }), 2500, READ_TIMEOUT);
      if (readRes === READ_TIMEOUT) {
        readFailedFromRpc = true;
        lastReadError = '调用 LanguageServer ReadProject 超时';
      } else if (isValidReadProjectObject(readRes?.project, projectId)) {
        existingProjObj = readRes.project;
      } else {
        readFailedFromRpc = true;
        lastReadError = 'LanguageServer ReadProject 返回的项目结构不完整或 ID 不匹配';
      }
    } catch (err) {
      readFailedFromRpc = true;
      lastReadError = err?.message || 'ReadProject 调用失败';
    }
  }
  // 严格收紧磁盘读取回退：普通运行未允许回退时绝不读取 ~/.gemini/config；
  // 且只要已连接 LanguageServer 而 ReadProject 失败/超时/结构残缺，除非显式 allowDiskFallback === true，否则立即拒绝更新，严防以残缺或滞后副本覆盖原项目目录与扩展字段
  const canReadDiskFallback = hasLsRpc
    ? Boolean(options.allowDiskFallback === true)
    : Boolean(options.allowDiskFallback === true || explicitConfigDir);
  const effectiveConfigDir = explicitConfigDir
    || ((options.allowDiskFallback === true && !isCatalogTestEnv())
      ? path.join(path.resolve(String(options.homeDir || os.homedir())), '.gemini', 'config')
      : '');
  if (!existingProjObj && canReadDiskFallback && effectiveConfigDir) {
    const fp = path.join(effectiveConfigDir, 'projects', `${projectId}.json`);
    const readRes = safeReadJsonSync(fp, null);
    if (readRes?.ok && isValidReadProjectObject(readRes.data, projectId)) {
      existingProjObj = readRes.data;
    }
  }
  if (!existingProjObj) {
    if (readFailedFromRpc) {
      const isNotFound = /not[_ -]?found/i.test(lastReadError);
      throw Object.assign(
        new Error(isNotFound ? '未找到目标项目' : `无法从 LanguageServer 读取原项目配置（${lastReadError}），已拒绝保存以防覆盖丢失目录或设置`),
        { status: isNotFound ? 404 : 502 }
      );
    }
    if (!hasLsRpc && !canReadDiskFallback) {
      throw Object.assign(new Error('无法连接 Antigravity 语言服务以读取原项目配置'), { status: 503 });
    }
    throw Object.assign(new Error(lastReadError || '未找到目标项目或该项目已归档'), { status: 404 });
  }
  if (existingProjObj.archived === true) {
    throw Object.assign(new Error('未找到目标项目或该项目已归档'), { status: 404 });
  }

  // 仅允许精确保留该项目原本已绑定的非符号链接、非根、非 $HOME、非敏感真实目录（preboundExactMap），绝不扩大 allowedRoots 子树或放行软链越界
  const prevResources = Array.isArray(existingProjObj.projectResources?.resources) ? existingProjObj.projectResources.resources : [];
  const preboundExactMap = collectSafePreboundProjectFolders(prevResources, options);
  const validationOpts = preboundExactMap.size > 0
    ? { ...options, preboundExactMap }
    : options;

  const validatedFolders = validateSafeProjectFolderList(
    rawInputFolders,
    validationOpts,
    '请至少保留 1 个有效的项目目录，不支持清空目录或删除项目'
  );

  const authNameMap = await collectAuthoritativeProjectNameMap(lsApi, options);
  for (const proj of authNameMap.values()) {
    if (proj.id !== projectId && proj.name && proj.name.toLowerCase() === projectName.toLowerCase()) {
      throw Object.assign(new Error(`同名项目「${proj.name}」已存在，请修改项目名称`), { status: 400 });
    }
  }

  const { resources, enrichedFolders } = await resolveProjectResourcesForFolders(validatedFolders, lsApi, prevResources);
  const updatedProjectObj = {
    ...existingProjObj,
    id: projectId,
    name: projectName,
    projectResources: {
      ...(existingProjObj.projectResources && typeof existingProjObj.projectResources === 'object' ? existingProjObj.projectResources : {}),
      resources
    }
  };
  if (!existingProjObj.archived) {
    delete updatedProjectObj.archived;
  }

  let updatedViaRpc = false;
  let lastUpdateErr = '';
  if (lsApi && typeof lsApi.call === 'function') {
    try {
      await lsApi.call('UpdateProject', { project: updatedProjectObj });
      updatedViaRpc = true;
    } catch (err) {
      lastUpdateErr = err?.message || 'UpdateProject 调用失败';
      if (isDuplicateProjectRpcError(lastUpdateErr)) {
        throw Object.assign(new Error(`同名项目「${projectName}」已存在，请修改项目名称`), { status: 400 });
      }
      if (!options.allowDiskFallback) {
        throw Object.assign(new Error(`更新项目设置失败：${lastUpdateErr}`), { status: 502 });
      }
    }
  }

  if (!updatedViaRpc) {
    const canFallback = Boolean(options.allowDiskFallback || options.configDir || process.env.AG_CONFIG_DIR);
    if (!canFallback || !effectiveConfigDir) {
      throw Object.assign(new Error(lastUpdateErr || '无法连接 Antigravity 语言服务以保存项目设置'), { status: 503 });
    }
    const projFile = path.join(effectiveConfigDir, 'projects', `${projectId}.json`);
    const writeRes = safeWriteJsonSync(projFile, updatedProjectObj, {
      indent: 2,
      validate: (d) => d && d.id === projectId && d.name === projectName && Array.isArray(d.projectResources?.resources) && d.projectResources.resources.length >= 1
    });
    if (!writeRes?.ok) {
      throw Object.assign(new Error(writeRes?.error || '保存项目配置失败'), { status: 500 });
    }
  } else if (options.configDir && effectiveConfigDir) {
    const projFile = path.join(effectiveConfigDir, 'projects', `${projectId}.json`);
    if (fs.existsSync(projFile) || fs.existsSync(path.dirname(projFile))) {
      safeWriteJsonSync(projFile, updatedProjectObj, { indent: 2 });
    }
  }

  defaultCatalogStore.invalidateProjectsCache();
  return {
    ok: true,
    project: {
      id: projectId,
      name: projectName,
      folderPath: enrichedFolders[0].resolvedPath,
      folderPaths: enrichedFolders.map((f) => f.resolvedPath),
      workspacePaths: enrichedFolders.map((f) => f.resolvedPath),
      folders: enrichedFolders.map((f) => ({
        path: f.resolvedPath,
        folderUri: f.folderUri,
        isGitRepo: f.isGitRepo,
        defaultBranch: f.defaultBranch
      }))
    }
  };
}

function validateRemoteConversationId(rawId) {
  const cid = String(rawId || '').trim();
  if (
    !cid ||
    cid.length > 128 ||
    cid === '__new__' ||
    cid === 'new' ||
    cid === 'follow-desktop' ||
    /[\s\r\n\0/\\]/.test(cid)
  ) {
    throw Object.assign(new Error('无效的对话 ID，无法执行该操作'), { status: 400 });
  }
  return cid;
}

function resolveRpcAuthErrorStatus(outcomeOrMsg) {
  const rawMsg = String((outcomeOrMsg && typeof outcomeOrMsg === 'object') ? (outcomeOrMsg.error || outcomeOrMsg.message || '') : (outcomeOrMsg || '')).trim();
  if (!rawMsg) return 0;
  const m = rawMsg.match(/\{[\s\S]*\}/);
  if (m) {
    try {
      const code = String(JSON.parse(m[0])?.code || '').trim().toLowerCase();
      if (code === 'unauthenticated') return 401;
      if (code === 'permission_denied') return 403;
    } catch {}
  }
  if (/\bHTTP\s+401\b|\bunauthenticated\b|\bunauthorized\b/i.test(rawMsg)) return 401;
  if (/\bHTTP\s+403\b|\bpermission[_ -]?denied\b/i.test(rawMsg)) return 403;
  return 0;
}

function isRpcMethodFallbackableError(outcomeOrMsg) {
  if (outcomeOrMsg && typeof outcomeOrMsg === 'object') {
    const k = String(outcomeOrMsg.kind || '').toLowerCase();
    if (k === 'timeout' || k === 'unavailable' || k === 'empty') {
      return false;
    }
  }
  const rawMsg = String(
    (outcomeOrMsg && typeof outcomeOrMsg === 'object') ? (outcomeOrMsg.error || outcomeOrMsg.message || '') : (outcomeOrMsg || '')
  ).trim();
  if (!rawMsg) return false;
  const msgLower = rawMsg.toLowerCase();

  const jsonMatch = rawMsg.match(/\{[\s\S]*\}/);
  if (jsonMatch) {
    try {
      const parsed = JSON.parse(jsonMatch[0]);
      const connectCode = String(parsed?.code || '').trim().toLowerCase();
      if (connectCode === 'unimplemented') return true;
      if (
        connectCode === 'not_found' ||
        connectCode === 'invalid_argument' ||
        connectCode === 'permission_denied' ||
        connectCode === 'unauthenticated' ||
        connectCode === 'failed_precondition' ||
        connectCode === 'already_exists' ||
        connectCode === 'resource_exhausted' ||
        connectCode === 'aborted' ||
        connectCode === 'canceled' ||
        connectCode === 'deadline_exceeded'
      ) {
        return false;
      }
    } catch {}
  }

  if (
    /timeout|timed?\s*out|unauthorized|unauthenticated|permission[_ -]?denied|\bHTTP\s+(?:400|401|403|408|409|412|422|429|500|502|503|504)\b/i.test(rawMsg)
  ) {
    return false;
  }

  if (/(?:conversation|cascade|trajectory|project|resource|record|item)\b[^.\n]*(?:not\s+found|does\s+not\s+exist)/i.test(rawMsg)) {
    return false;
  }

  return (
    msgLower.includes('unimplemented') ||
    msgLower.includes('unknown service') ||
    msgLower.includes('unknown method') ||
    msgLower.includes('method not found') ||
    msgLower.includes('not implemented') ||
    msgLower.includes('404 page not found') ||
    /\bHTTP\s+501\b/i.test(rawMsg)
  );
}

async function invokeConversationLsRpc(method, body, options = {}, timeoutMs = 4500) {
  if (typeof options.callLanguageServer === 'function') {
    return await runRpcCallDetailed((m, b) => options.callLanguageServer(m, b), method, body, timeoutMs);
  }
  return await callLocalLanguageServerDetailed(method, body, timeoutMs, options);
}

async function updateRemoteConversation(payload = {}, options = {}) {
  const conversationId = validateRemoteConversationId(payload?.conversationId || payload?.id);
  const annotations = {};
  let hasAny = false;

  if (payload?.title !== undefined) {
    const rawTitle = String(payload.title).replace(/[\r\n\0]+/g, ' ').trim();
    if (!rawTitle) {
      throw Object.assign(new Error('对话名称不能为空'), { status: 400 });
    }
    if (rawTitle.length > 120) {
      throw Object.assign(new Error('对话名称不能超过 120 个字符'), { status: 400 });
    }
    annotations.title = rawTitle;
    hasAny = true;
  }

  if (payload?.pinned !== undefined) {
    if (typeof payload.pinned !== 'boolean') {
      throw Object.assign(new Error('置顶参数必须为布尔值'), { status: 400 });
    }
    annotations.pinned = payload.pinned;
    hasAny = true;
  }

  if (payload?.archived !== undefined) {
    if (typeof payload.archived !== 'boolean') {
      throw Object.assign(new Error('归档参数必须为布尔值'), { status: 400 });
    }
    annotations.archived = payload.archived;
    hasAny = true;
  }

  if (!hasAny) {
    throw Object.assign(new Error('缺少需要更新的对话属性（title / pinned / archived）'), { status: 400 });
  }

  const primaryMethod = 'product.v1.ConversationService/UpdateConversation';
  let via = 'UpdateConversation';
  let outcome = await invokeConversationLsRpc(primaryMethod, { conversationId, annotations }, options, 4500);
  if (!outcome.ok && isRpcMethodFallbackableError(outcome)) {
    via = 'UpdateConversationAnnotations';
    outcome = await invokeConversationLsRpc(
      'UpdateConversationAnnotations',
      { cascadeId: conversationId, annotations, mergeAnnotations: true },
      options,
      4500
    );
  }
  if (!outcome.ok) {
    if (isConversationNotFoundError(outcome)) {
      throw Object.assign(new Error(outcome.error || '目标对话本地记录已移出或不存在'), {
        status: 404,
        notFound: true,
        code: 'CONVERSATION_NOT_FOUND'
      });
    }
    const status = outcome.kind === 'unavailable' ? 503 : (outcome.kind === 'timeout' ? 504 : 502);
    throw Object.assign(new Error(outcome.error || '更新对话状态失败，请稍后重试'), { status });
  }

  return {
    ok: true,
    conversationId,
    annotations,
    via,
    conversation: outcome.result?.conversation || null
  };
}

async function deleteRemoteConversation(payload = {}, options = {}) {
  const conversationId = validateRemoteConversationId(payload?.conversationId || payload?.id);
  if (payload?.confirm !== true) {
    throw Object.assign(new Error('永久删除对话必须经过二次确认（confirm: true）'), { status: 400 });
  }

  const primaryMethod = 'product.v1.ConversationService/DeleteConversation';
  let via = 'DeleteConversation';
  let outcome = await invokeConversationLsRpc(primaryMethod, { conversationId }, options, 5000);
  if (!outcome.ok && isRpcMethodFallbackableError(outcome)) {
    via = 'DeleteCascadeTrajectory';
    outcome = await invokeConversationLsRpc('DeleteCascadeTrajectory', { cascadeId: conversationId }, options, 5000);
  }
  if (!outcome.ok) {
    if (isConversationNotFoundError(outcome)) {
      throw Object.assign(new Error(outcome.error || '目标对话本地记录已移出或不存在'), {
        status: 404,
        notFound: true,
        code: 'CONVERSATION_NOT_FOUND'
      });
    }
    const status = outcome.kind === 'unavailable' ? 503 : (outcome.kind === 'timeout' ? 504 : 502);
    throw Object.assign(new Error(outcome.error || '永久删除对话失败，请稍后重试'), { status });
  }

  return {
    ok: true,
    conversationId,
    deleted: true,
    via
  };
}

async function listArchivedRemoteConversations(options = {}) {
  const projectIdFilter = String(options.projectId || '').trim();
  const offset = Math.max(0, Number.parseInt(options.offset ?? 0, 10) || 0);
  const rawLimit = options.limit === undefined || options.limit === null || options.limit === '' ? 100 : Number.parseInt(options.limit, 10);
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? rawLimit : 0;
  const activeSessionId = String(options.activeSessionId || '').trim();

  const catStore = options.catalogStore || defaultCatalogStore;
  const storeSnap = typeof catStore?.getCatalogSnapshotForDir === 'function'
    ? catStore.getCatalogSnapshotForDir(options.catalogOptions || options)
    : { items: [], subagentIds: new Set(), projectNames: new Map() };
  const storeItemById = new Map();
  for (const it of (storeSnap.items || [])) {
    if (it && it.id) storeItemById.set(it.id, it);
  }

  const { metaMap: projectsMeta } = loadProjectsMetaFromDisk({
    configDir: options.configDir,
    homeDir: options.homeDir,
    bypassCache: Boolean(options.bypassCache)
  });

  const rpcConversations = [];
  let listConvOk = false;
  let listPartial = false;
  let listTruncated = false;
  let listWarning = '';
  let nextCursor = '';
  let pageToken = String(options.pageToken || options.cursor || '').trim();
  const maxPages = Number.isInteger(options.maxPages) && options.maxPages > 0 ? options.maxPages : 500;
  const seenTokens = new Set();
  if (pageToken) seenTokens.add(pageToken);
  for (let pageIdx = 0; pageIdx < maxPages; pageIdx += 1) {
    const reqBody = {
      pageSize: 100,
      includeArchived: true,
      parentConversationId: '',
      ...(pageToken ? { pageToken } : {})
    };
    const res = await invokeConversationLsRpc('product.v1.ConversationService/ListConversations', reqBody, options, 3500);
    if (!res.ok) {
      const authStatus = resolveRpcAuthErrorStatus(res);
      if (authStatus) {
        throw Object.assign(new Error(res.error || '语言服务认证或权限失败，无法读取已归档对话'), { status: authStatus });
      }
      if (pageIdx > 0 || pageToken) {
        listPartial = true;
        nextCursor = pageToken;
        listWarning = res.error || '分页拉取已归档对话中途失败，可点击继续加载';
      } else {
        listWarning = res.error || '';
      }
      break;
    }
    listConvOk = true;
    const rows = Array.isArray(res.result?.conversations) ? res.result.conversations : [];
    rpcConversations.push(...rows);
    const nextToken = String(res.result?.nextPageToken || '').trim();
    if (!nextToken) {
      nextCursor = '';
      break;
    }
    if (seenTokens.has(nextToken)) {
      listTruncated = true;
      listPartial = true;
      listWarning = '分页游标重复，已停止继续拉取';
      break;
    }
    if (pageIdx === maxPages - 1) {
      listTruncated = true;
      listPartial = true;
      nextCursor = nextToken;
      listWarning = '已归档对话页数达到单次拉取上限，可通过游标继续拉取';
      break;
    }
    seenTokens.add(nextToken);
    pageToken = nextToken;
  }

  const trajOutcome = await invokeConversationLsRpc('GetAllCascadeTrajectories', {}, options, 3000);
  if (!trajOutcome.ok) {
    const trajAuthStatus = resolveRpcAuthErrorStatus(trajOutcome);
    if (trajAuthStatus && !listConvOk) {
      throw Object.assign(new Error(trajOutcome.error || '语言服务认证或权限失败，无法读取已归档对话'), { status: trajAuthStatus });
    }
  }
  const rawTrajSummaries = trajOutcome.ok ? trajOutcome.result?.trajectorySummaries : null;
  const trajSummaries = (rawTrajSummaries && typeof rawTrajSummaries === 'object' && !Array.isArray(rawTrajSummaries))
    ? rawTrajSummaries
    : null;
  if (!listConvOk && (!trajOutcome.ok || !trajSummaries)) {
    listPartial = true;
    if (!listWarning) {
      listWarning = trajOutcome.error || '语言服务暂不可达或缺少有效轨迹摘要，当前仅展示本地已缓存记录';
    }
  }

  const mergedById = new Map();
  const explicitNonArchived = new Set();

  for (const conv of rpcConversations) {
    if (!conv || typeof conv !== 'object') continue;
    const cid = String(conv.id || '').trim();
    if (!cid) continue;
    const meta = conv.metadata && typeof conv.metadata === 'object' ? conv.metadata : {};
    const parentId = String(meta.parentConversationId || '').trim();
    const rootId = String(meta.rootConversationId || '').trim();
    const traj = trajSummaries ? trajSummaries[cid] : null;
    if (parentId || (rootId && rootId !== cid) || storeSnap.subagentIds.has(cid) || storeSnap.sideQuestionIds?.has(cid) || isSideQuestionTrajectory(traj) || isInternalHiddenTrajectory(traj)) continue;
    const isArch = conv.annotations?.archived === true;
    if (!isArch) {
      explicitNonArchived.add(cid);
      continue;
    }
    const storeItem = storeItemById.get(cid);
    const rawPid = String(meta.projectId || traj?.trajectoryMetadata?.projectId || '').trim();
    const cleanMetaPid = (!isSyntheticProjectId(rawPid) && rawPid) ? rawPid : '';
    const wsPid = traj ? matchWorkspaceToProjectId(traj, projectsMeta, options) : '';
    const storePid = (storeItem?.projectId && !isSyntheticProjectId(storeItem.projectId) && storeItem.projectId !== 'ungrouped')
      ? storeItem.projectId
      : '';
    const effPid = cleanMetaPid || wsPid || storePid || 'ungrouped';
    const effProjName = String(
      projectsMeta.get(effPid)?.name ||
      storeSnap.projectNames.get(effPid) ||
      storeItem?.projectName ||
      (effPid === 'outside-of-project' || effPid === 'standalone' ? '独立对话' : (effPid === 'ungrouped' ? '未归属项目' : effPid))
    );
    const title = String(conv.annotations?.title || traj?.annotations?.title || conv.state?.summary || traj?.summary || storeItem?.title || cid.slice(0, 8)).trim().slice(0, 100);
    const updatedAt = Math.max(
      parseIsoTimestampMs(conv.state?.updateTime),
      parseIsoTimestampMs(traj?.lastModifiedTime),
      parseIsoTimestampMs(meta.createTime),
      Number(storeItem?.updatedAt) || 0
    );
    mergedById.set(cid, {
      id: cid,
      title,
      active: Boolean(activeSessionId && cid === activeSessionId),
      projectId: effPid,
      projectName: effProjName,
      status: 'idle',
      statusLabel: '已归档',
      unread: false,
      completedUnread: false,
      pinned: Boolean(conv.annotations?.pinned),
      archived: true,
      updatedAt
    });
  }

  if (trajSummaries) {
    for (const [cid, traj] of Object.entries(trajSummaries)) {
      if (!cid || !traj || typeof traj !== 'object') continue;
      if (explicitNonArchived.has(cid)) continue;
      const subCheck = inspectSubagentRecord(cid, traj, null, storeSnap.subagentIds, null);
      if (subCheck.isSub || storeSnap.sideQuestionIds?.has(cid) || isSideQuestionTrajectory(traj) || isInternalHiddenTrajectory(traj)) continue;
      if (traj?.annotations?.archived !== true) {
        explicitNonArchived.add(cid);
        continue;
      }
      if (mergedById.has(cid)) continue;
      const storeItem = storeItemById.get(cid);
      const rawPid = String(traj?.trajectoryMetadata?.projectId || '').trim();
      const cleanTrajPid = (!isSyntheticProjectId(rawPid) && rawPid) ? rawPid : '';
      const wsPid = matchWorkspaceToProjectId(traj, projectsMeta, options);
      const storePid = (storeItem?.projectId && !isSyntheticProjectId(storeItem.projectId) && storeItem.projectId !== 'ungrouped')
        ? storeItem.projectId
        : '';
      const effPid = cleanTrajPid || wsPid || storePid || 'ungrouped';
      const effProjName = String(
        projectsMeta.get(effPid)?.name ||
        storeSnap.projectNames.get(effPid) ||
        storeItem?.projectName ||
        (effPid === 'outside-of-project' || effPid === 'standalone' ? '独立对话' : (effPid === 'ungrouped' ? '未归属项目' : effPid))
      );
      const title = String(traj?.annotations?.title || traj?.summary || storeItem?.title || cid.slice(0, 8)).trim().slice(0, 100);
      const updatedAt = Math.max(parseIsoTimestampMs(traj?.lastModifiedTime), Number(storeItem?.updatedAt) || 0);
      mergedById.set(cid, {
        id: cid,
        title,
        active: Boolean(activeSessionId && cid === activeSessionId),
        projectId: effPid,
        projectName: effProjName,
        status: 'idle',
        statusLabel: '已归档',
        unread: false,
        completedUnread: false,
        pinned: Boolean(traj?.annotations?.pinned),
        archived: true,
        updatedAt
      });
    }
  }

  if (!listConvOk && !trajSummaries) {
    for (const it of (storeSnap.items || [])) {
      if (!it || !it.id || !it.archived || storeSnap.subagentIds.has(it.id) || storeSnap.sideQuestionIds?.has(it.id)) continue;
      if (explicitNonArchived.has(it.id)) continue;
      const pid = it.projectId || 'ungrouped';
      mergedById.set(it.id, {
        id: it.id,
        title: it.title || it.id.slice(0, 8),
        active: Boolean(activeSessionId && it.id === activeSessionId),
        projectId: pid,
        projectName: it.projectName || projectsMeta.get(pid)?.name || storeSnap.projectNames.get(pid) || (pid === 'ungrouped' ? '未归属项目' : pid),
        status: 'idle',
        statusLabel: '已归档',
        unread: false,
        completedUnread: false,
        pinned: Boolean(it.pinned),
        archived: true,
        updatedAt: Number(it.updatedAt) || 0
      });
    }
  }

  const allItems = Array.from(mergedById.values()).sort((a, b) => (b.updatedAt - a.updatedAt) || a.id.localeCompare(b.id));
  const filtered = projectIdFilter ? allItems.filter((c) => c.projectId === projectIdFilter) : allItems;
  const total = filtered.length;
  const sliced = limit > 0 ? filtered.slice(offset, offset + limit) : filtered.slice(offset);
  return {
    ok: true,
    archived: true,
    total,
    offset,
    hasMore: offset + sliced.length < total,
    partial: listPartial,
    truncated: listTruncated,
    ...(nextCursor ? { nextCursor } : {}),
    ...(listWarning && (listPartial || listTruncated) ? { warning: listWarning } : {}),
    conversations: sliced
  };
}


  return {
    isSensitiveHostPath,
    resolveRealPathWithFallback,
    resolveAllowedHostRoots,
    assertSafeHostDirectoryPath,
    listHostDirectories,
    createHostSubdirectory,
    collectSafePreboundProjectFolders,
    createRemoteProject,
    readRemoteProjectDetail,
    updateRemoteProject,
    validateRemoteConversationId,
    resolveRpcAuthErrorStatus,
    isRpcMethodFallbackableError,
    invokeConversationLsRpc,
    updateRemoteConversation,
    deleteRemoteConversation,
    listArchivedRemoteConversations
  };
}

module.exports = { createWorkspaceFsDomain };
