'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const zlib = require('zlib');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { getStateDir } = require('../../../asar-engine');
const { searchTranscripts, getSearchCacheStats } = require('../../../meter-search');
const {
  readProjectGroups,
  saveProjectGroups,
  readConversationFolders,
  saveConversationFolders,
  resolveSidebarOrgFlags
} = require('../../shared/sidebar-organization');
const { getDefaultZhTranslator } = require('../../shared/zh-translator');
const {
  computeCompletedUnreadCount,
  sanitizeNotificationPreview,
  resolveNotificationTurnKey,
  formatPushNotificationEvent,
  createWebPushManager,
  buildPwaIconPng
} = require('../../../remote-web-push');
const {
  sanitizeLockWaitQueueConfig,
  isWaitQueueConfigured,
  resolveGitCommonRepoRoot,
  resolveCanonicalProjectId,
  detectLockConflictInReply,
  createLockWaitQueueController
} = require('../../../lock-waitq');
const {
  SANDBOX_TAILWIND_CDN_URL,
  buildMobileIconSvg,
  buildManifestJson,
  buildServiceWorkerJs,
  buildUnauthorizedHtml
} = require('../ui');

function createHttpServerDomain({
  settings,
  configSecurity,
  qrCode,
  tunnel,
  catalog,
  workspaceFs,
  trajectoryHistory,
  btw,
  cdpBridge,
  buildMobileAppHtml
}) {
  const {
    isCatalogTestEnv,
    isSensitiveHostPath,
    SENSITIVE_MEDIA_DIR_RE,
    SENSITIVE_MEDIA_FILE_RE,
    DEFAULT_REMOTE_PORT,
    registerCompletedSendSpillFile,
    MOBILE_UI_VERSION,
    PING_GIF_BUFFER,
    DEFAULT_REMOTE_DISPLAY_CONFIG,
    sanitizeRemoteDisplayConfig,
    DEFAULT_REMOTE_QUICK_PROMPTS,
    REMOTE_BUILTIN_POOL_DEFS,
    buildRemoteQuickPrompts,
    sanitizeRemoteQuickPool,
    sanitizeRemoteQuickPromptsList,
    normalizeNewChatModelPolicy,
    sanitizeNewChatDefaultModel,
    sanitizeRemoteSettingsPatch,
    invalidateRemoteSettingsCache,
    resolveCachedRemoteQuickPrompts,
    resolveCachedRemoteUiPrefs,
    resolveCachedRemoteExtendedPrefs
  } = settings;
  const {
    getCachedTailscaleBin,
    setCachedTailscaleBin,
    getTrackedDeviceToken,
    setTrackedDeviceToken,
    getRemoteConfigPath,
    isFixedTunnelMode,
    normalizeTailscaleCustomHost,
    loadOrCreateRemoteConfig,
    pairedDevicesMap,
    remoteClientSessions,
    extractRequestClientId,
    getOrCreateClientSession,
    normalizeDraftStateDir,
    persistClientDraftSession,
    purgeMismatchedPersistedDraftSessions,
    extractModelSelectionFromSnapshot,
    buildIsolatedDraftSnapshot,
    parseDeviceLabel,
    recordPairedDeviceAccess,
    getPairedDevicesSummary,
    saveRemoteTunnelConfig,
    saveRemoteLockWaitQueueConfig,
    normalizeRemoteIp,
    getLocalHostIpSet,
    isIpInLocalPhysicalLanSubnet,
    isIpv6InLocalPhysicalLanPrefix,
    extractTailscaleProxyClientIp,
    isTailscaleCgnatIpv4,
    isRfc1918Ipv4,
    isAllowedPrivateAddress,
    isLoopbackIp,
    detectRequestChannel,
    enumerateLocalAddresses,
    shouldSkipTailscaleCliProbe,
    isMacTailscaleDaemonOrAppRunning,
    resolveTailscaleCliCandidates,
    detectHostIdentityMeta,
    cleanupTailscaleServeHttps,
    ensureTailscaleServeHttps,
    encodeEndpointsParam,
    formatHostForUrl,
    buildFusedPairingUrl,
    timingSafeTokenMatch,
    extractRequestToken,
    readJsonBody,
    isAllowedPrivateOrigin
  } = configSecurity;
  const {
    renderTerminalQr,
    clearQrSvgCache,
    renderQrSvg
  } = qrCode;
  const {
    getCloudflaredInstallGuide,
    resolveCloudflaredBinary,
    reapStaleCloudflaredPid,
    readPersistedTunnelStatus,
    createCloudflareTunnelController
  } = tunnel;
  const {
    normalizeTrajectoryStatus,
    statusToLabel,
    parseIsoTimestampMs,
    isSyntheticProjectId,
    extractTrajectoryWorkspacePaths,
    matchWorkspaceToProjectId,
    loadProjectsMetaFromDisk,
    isConversationNotFoundError,
    runRpcCallDetailed,
    callLocalLanguageServerDetailed,
    callLocalLanguageServer,
    isSideQuestionTrajectory,
    isInternalHiddenTrajectory,
    isAuthoritativeTrajectoryResponse,
    defaultCatalogStore,
    enrichSnapshotWithCatalog,
    listCatalogConversations,
    setCatalogProjectOrder
  } = catalog;
  const {
    resolveRealPathWithFallback,
    listHostDirectories,
    createHostSubdirectory,
    createRemoteProject,
    readRemoteProjectDetail,
    updateRemoteProject,
    validateRemoteConversationId,
    invokeConversationLsRpc,
    updateRemoteConversation,
    deleteRemoteConversation,
    listArchivedRemoteConversations
  } = workspaceFs;
  const {
    resolveProductionMediaAllowedRoots,
    resolveMediaAllowedRoots,
    isAllowedBrainArtifactPath,
    normalizeLocalFileUriToPath,
    resolveSafeLocalMediaPath,
    listSafeProjectTree,
    readSafeTextFilePreview,
    buildComposerCompletions,
    extractTrajectoryUserAttachments,
    stripDisplayMediaSuffixFromQueuedText,
    extractRawMediaEntriesFromUserInput,
    materializeQueuedAttachmentsForEdit,
    formatTrajectoryUserInput,
    isQueuedTrajectoryUserStep,
    buildQueuedStepMediaSig,
    extractQueuedMessagesFromTrajectorySteps,
    extractPendingPromptsFromTrajectorySteps,
    extractPendingAgentMessagesFromUpdate,
    buildCascadeUserInteractionRequest,
    extractMessagesFromTrajectorySteps,
    extractSubagentsAndTasksFromSteps,
    mergeSubagentsWithHints,
    mergeUniqueQueuedLists,
    defaultHistoryManager,
    getConversationMessagesPage,
    buildEnrichFallbackSnapshot,
    fetchSnapshotFromTarget,
    performActionInTarget
  } = trajectoryHistory;
  const {
    listSideQuestionsForParent,
    fetchSideQuestionDetail,
    createSideQuestion,
    sendSideQuestionMessage,
    resumeRemoteConversation,
    stopSideQuestion,
    deleteSideQuestion
  } = btw;

function acceptsGzipEncoding(rawHeader) {
  if (Array.isArray(rawHeader)) rawHeader = rawHeader.join(',');
  const raw = String(rawHeader || '').trim().toLowerCase();
  if (!raw) return false;
  let gzipQ = null;
  let starQ = null;
  for (const item of raw.split(',')) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    const parts = trimmed.split(';').map((s) => s.trim()).filter(Boolean);
    const coding = parts[0];
    let q = 1;
    for (let i = 1; i < parts.length; i++) {
      const eqIdx = parts[i].indexOf('=');
      if (eqIdx < 0) continue;
      const k = parts[i].slice(0, eqIdx).trim();
      const v = parts[i].slice(eqIdx + 1).trim();
      if (k === 'q') {
        q = /^(?:0(?:\.\d{1,3})?|1(?:\.0{1,3})?)$/.test(v) ? Number(v) : 0;
      }
    }
    if (coding === 'gzip' || coding === 'x-gzip') {
      gzipQ = gzipQ === null ? q : Math.min(gzipQ, q);
    } else if (coding === '*') {
      starQ = starQ === null ? q : Math.min(starQ, q);
    }
  }
  if (gzipQ !== null) return gzipQ > 0;
  return starQ !== null && starQ > 0;
}

const PROBE_HINT_CACHE_TTL_MS = 3000;
const LAN_RECENT_SEEN_TTL_MS = 12000;
const probeHintCache = new Map();

function execFileAsync(bin, args, timeoutMs = 1000) {
  return new Promise((resolve) => {
    try {
      execFile(bin, args, {
        timeout: timeoutMs,
        encoding: 'utf8',
        windowsHide: true
      }, (err, stdout, stderr) => {
        resolve({
          ok: !err,
          stdout: String(stdout || ''),
          stderr: String(stderr || '')
        });
      });
    } catch {
      resolve({ ok: false, stdout: '', stderr: '' });
    }
  });
}

function parseTailscalePingOutput(text) {
  const lines = String(text || '').split(/\r?\n/);
  for (const rawLine of lines) {
    const m = rawLine.match(/pong\s+from\s+.*?\(([^)\s]+)\)\s+via\s+(\S+)\s+in\s+(?:<\s*)?([0-9.]+)(ms|s)/i);
    if (!m) continue;
    const peerIp = String(m[1] || '').trim();
    const viaRaw = String(m[2] || '').trim();
    const val = Number(m[3]);
    const unit = String(m[4] || 'ms').toLowerCase();
    const rawMs = unit === 's' ? val * 1000 : val;
    const ms = Number.isFinite(rawMs) ? Math.max(1, Math.round(rawMs)) : 1;
    const isDerp = /^DERP\b/i.test(viaRaw);
    let viaIp = '';
    if (!isDerp) {
      const bracketMatch = viaRaw.match(/^\[([^\]]+)\]:\d+$/);
      viaIp = bracketMatch ? bracketMatch[1] : viaRaw.replace(/:\d+$/, '');
    }
    return {
      ok: true,
      peerIp,
      viaRaw,
      viaIp,
      viaLanIp: (!isDerp && isRfc1918Ipv4(viaIp)) ? viaIp : '',
      isDerp,
      ms
    };
  }
  return { ok: false, peerIp: '', viaRaw: '', viaIp: '', viaLanIp: '', isDerp: false, ms: null };
}

async function pingLanIpRtt(ip, execFn = execFileAsync, netsMap = os.networkInterfaces()) {
  if (!isRfc1918Ipv4(ip)) return null;
  if (getLocalHostIpSet(netsMap).has(ip)) return null;
  let args;
  let timeoutMs = 850;
  if (process.platform === 'win32') {
    args = ['-n', '1', '-w', '350', ip];
    timeoutMs = 700;
  } else if (process.platform === 'linux') {
    args = ['-n', '-c', '2', '-i', '0.15', '-W', '1', ip];
    timeoutMs = 1200;
  } else {
    args = ['-n', '-c', '2', '-i', '0.1', '-W', '300', ip];
    timeoutMs = 850;
  }
  const res = await execFn('ping', args, timeoutMs);
  const out = `${res.stdout}\n${res.stderr}`;
  const statsMatch = out.match(/(?:round-trip|rtt)\s+[^=]*=\s*([0-9.]+)\//i);
  if (statsMatch) {
    const ms = Number(statsMatch[1]);
    if (Number.isFinite(ms)) return { ok: true, ms: Math.max(1, Math.round(ms)) };
  }
  const times = [];
  for (const m of out.matchAll(/time[=<]\s*([0-9.]+)\s*ms/ig)) {
    const v = Number(m[1]);
    if (Number.isFinite(v)) times.push(v);
  }
  if (times.length) {
    return { ok: true, ms: Math.max(1, Math.round(Math.min(...times))) };
  }
  return null;
}

async function probeClientPrivateReachability(req, config, opts = {}) {
  const {
    force = false,
    now = Date.now(),
    networkInterfaces: customNets,
    execAsync: customExec,
    skipProbes = process.env.AG_REMOTE_SKIP_PROBES === '1'
  } = opts || {};
  if (skipProbes) return {};
  const netsMap = typeof customNets === 'function' ? customNets() : (customNets || os.networkInterfaces());
  const execFn = typeof customExec === 'function' ? customExec : execFileAsync;
  const localHostIps = getLocalHostIpSet(netsMap);

  const headers = req?.headers || {};
  let urlParams = null;
  if (typeof req?.url === 'string' && req.url.includes('?')) {
    try { urlParams = new URL(req.url, 'http://localhost').searchParams; } catch {}
  }
  const rawDevId = String(headers['x-ag-device-id'] || urlParams?.get('did') || '').trim().slice(0, 64);
  const headerDevId = /^[A-Za-z0-9._:-]{4,64}$/.test(rawDevId) ? rawDevId : '';
  const rawFp = String(headers['x-ag-device-fp'] || urlParams?.get('fp') || '').trim().slice(0, 64);
  const deviceFp = /^[A-Za-z0-9._x@-]{4,64}$/.test(rawFp) ? rawFp : '';
  const deviceHint = String(headers['x-ag-device-hint'] || urlParams?.get('hint') || '').trim().slice(0, 24);
  const ua = String(headers['user-agent'] || '').trim();
  const label = parseDeviceLabel(ua, deviceHint);
  const cacheKey = headerDevId || deviceFp || ua || 'anon';

  if (!force) {
    const cached = probeHintCache.get(cacheKey);
    if (cached && (now - cached.at) < PROBE_HINT_CACHE_TTL_MS) {
      return cached.hints;
    }
  }

  let rec = headerDevId ? (pairedDevicesMap.get(headerDevId) || null) : null;
  if (!rec) {
    let bestSeen = -1;
    for (const v of pairedDevicesMap.values()) {
      if (!v || v.label !== label) continue;
      if (ua && v.ua && v.ua !== ua) continue;
      if (deviceFp && v.fp && v.fp !== deviceFp) continue;
      if ((v.lastSeenAt || 0) > bestSeen) {
        bestSeen = v.lastSeenAt || 0;
        rec = v;
      }
    }
  }

  const en = config?.enabledChannels || {
    lan: true,
    tailscale: true,
    bonjour: true,
    tunnel: Boolean(config?.tunnelEnabled)
  };
  const reqCh = detectRequestChannel(req);
  const reqTsIp = extractTailscaleProxyClientIp(req, reqCh, localHostIps);
  const rawKnownLanIp = rec?.lastLanIp || '';
  const lanSeenRecently = (now - (rec?.lastLanSeenAt || 0)) <= LAN_RECENT_SEEN_TTL_MS;
  const knownLanIp = (rawKnownLanIp && lanSeenRecently && !localHostIps.has(rawKnownLanIp) && isIpInLocalPhysicalLanSubnet(rawKnownLanIp, netsMap))
    ? rawKnownLanIp
    : '';
  const rawKnownTsIp = rec?.lastTailscaleIp || '';
  const knownTsIp = reqTsIp || ((rawKnownTsIp && !localHostIps.has(rawKnownTsIp)) ? rawKnownTsIp : '');

  const labelToOs = {
    iPhone: 'ios',
    iPad: 'ios',
    Android: 'android',
    Mac: 'macos',
    Windows: 'windows'
  };
  const targetOs = labelToOs[label] || '';

  const runTsProbe = async () => {
    if (!en.tailscale && !en.lan) return { statusAvailable: false, attempted: false, pong: null };
    if (opts.skipTailscaleCli === true || normalizeTailscaleCustomHost(config?.tailscaleCustomHost || '')) {
      return { statusAvailable: false, attempted: false, pong: null };
    }
    const candidates = (!customExec && cachedTailscaleBin)
      ? [cachedTailscaleBin]
      : resolveTailscaleCliCandidates({
          hasCustomExec: Boolean(customExec),
          isMacRunning: typeof opts.isTailscaleRunning === 'function' ? opts.isTailscaleRunning : isMacTailscaleDaemonOrAppRunning
        });
    if (!candidates.length) {
      return { statusAvailable: false, attempted: false, pong: null };
    }
    let workingBin = '';
    let parsedStatus = null;
    for (const bin of candidates) {
      if (bin.startsWith('/') && !customExec && !fs.existsSync(bin)) continue;
      const stRes = await execFn(bin, ['status', '--json'], 800);
      if (stRes.stdout && stRes.stdout.trim().startsWith('{')) {
        try {
          parsedStatus = JSON.parse(stRes.stdout);
          workingBin = bin;
          if (!customExec) setCachedTailscaleBin(bin);
          break;
        } catch {}
      }
    }
    if (!workingBin || !parsedStatus || typeof parsedStatus !== 'object') {
      return { statusAvailable: false, attempted: false, pong: null };
    }
    const tsBackendState = String(parsedStatus.BackendState || '').trim();
    if ((tsBackendState && tsBackendState !== 'Running') || parsedStatus.Self?.Online === false) {
      return { statusAvailable: false, attempted: false, pong: null };
    }

    const probeIps = [];
    if (knownTsIp && isTailscaleCgnatIpv4(knownTsIp)) {
      probeIps.push(knownTsIp);
    } else if (targetOs === 'ios' || targetOs === 'android') {
      const mobilePeers = [];
      for (const p of Object.values(parsedStatus.Peer || {})) {
        if (!p || !p.Online) continue;
        if (String(p.OS || '').toLowerCase() !== targetOs) continue;
        const ip4 = Array.isArray(p.TailscaleIPs) ? p.TailscaleIPs.find((ip) => isTailscaleCgnatIpv4(String(ip))) : '';
        if (ip4 && !localHostIps.has(String(ip4))) {
          mobilePeers.push({ ip: String(ip4), active: Boolean(p.Active) });
        }
      }
      if (mobilePeers.length === 1) {
        probeIps.push(mobilePeers[0].ip);
      } else if (mobilePeers.length > 1) {
        const activePeers = mobilePeers.filter((x) => x.active);
        if (activePeers.length === 1) {
          probeIps.push(activePeers[0].ip);
        }
      }
    }
    if (!probeIps.length) return { statusAvailable: true, attempted: false, pong: null };

    const pongs = await Promise.all(probeIps.map(async (ip) => {
      const pr = await execFn(workingBin, ['ping', '--c', '1', '--timeout', '1s', ip], 1250);
      return parseTailscalePingOutput(`${pr.stdout}\n${pr.stderr}`);
    }));
    const validPongs = pongs.filter((p) => p && p.ok && Number.isFinite(p.ms));
    validPongs.sort((a, b) => a.ms - b.ms);
    return { statusAvailable: true, attempted: true, pong: validPongs[0] || null };
  };

  const [tsRes, initialLanPing] = await Promise.all([
    runTsProbe(),
    (en.lan && knownLanIp) ? pingLanIpRtt(knownLanIp, execFn, netsMap) : Promise.resolve(null)
  ]);

  let lanPing = initialLanPing;
  const tsPong = tsRes?.pong || null;
  const viaSameLanIpv6 = Boolean(
    tsPong?.ok
    && !tsPong.isDerp
    && !tsPong.viaLanIp
    && tsPong.viaIp
    && isIpv6InLocalPhysicalLanPrefix(tsPong.viaIp, netsMap)
  );
  if (!lanPing?.ok && en.lan && tsPong?.ok && !tsPong.isDerp && tsPong.viaLanIp && !localHostIps.has(tsPong.viaLanIp) && isIpInLocalPhysicalLanSubnet(tsPong.viaLanIp, netsMap)) {
    lanPing = { ok: true, ms: Math.max(2, tsPong.ms) };
    if (rec) {
      rec.lastLanIp = tsPong.viaLanIp;
      rec.lastLanSeenAt = now;
    }
  } else if (!lanPing?.ok && en.lan && viaSameLanIpv6) {
    lanPing = { ok: true, ms: Math.max(2, tsPong.ms) };
  }
  if (tsPong?.ok && rec && isTailscaleCgnatIpv4(tsPong.peerIp) && !localHostIps.has(tsPong.peerIp)) {
    rec.lastTailscaleIp = tsPong.peerIp;
    rec.lastTailscaleSeenAt = now;
  }

  const hints = {};
  if (en.tailscale) {
    if (tsPong?.ok) {
      hints.tailscale = { ok: true, ms: tsPong.ms, via: 'server' };
    } else if (tsRes?.statusAvailable && tsRes?.attempted) {
      hints.tailscale = { ok: false, ms: null, reason: 'unreachable', via: 'server' };
    }
  }
  if (lanPing?.ok) {
    if (en.lan) {
      hints.lan = { ok: true, ms: lanPing.ms, via: 'server' };
    }
    if (en.bonjour && detectHostIdentityMeta({ skipTailscaleCli: true }).bonjourHost) {
      hints.bonjour = { ok: true, ms: lanPing.ms + 5, via: 'server' };
    }
  } else if (tsPong?.ok && !tsPong.viaLanIp && !viaSameLanIpv6) {
    if (en.lan) hints.lan = { ok: false, ms: null, reason: 'unreachable', via: 'server' };
    if (en.bonjour) hints.bonjour = { ok: false, ms: null, reason: 'unreachable', via: 'server' };
  }

  if (probeHintCache.size > 64) probeHintCache.clear();
  probeHintCache.set(cacheKey, { at: now, hints });
  return hints;
}

function extractCompactUsageSummary(usagePayload) {
  if (!usagePayload || typeof usagePayload !== 'object') return null;
  const sum = usagePayload.summary || {};
  const dailyMap = (usagePayload.dailyMap && typeof usagePayload.dailyMap === 'object')
    ? usagePayload.dailyMap
    : (usagePayload.dailyMapBySource?.all && typeof usagePayload.dailyMapBySource.all === 'object' ? usagePayload.dailyMapBySource.all : {});
  const fmtDay = (dt) => {
    const y = dt.getFullYear();
    const m = String(dt.getMonth() + 1).padStart(2, '0');
    const d = String(dt.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  };
  const now = new Date();
  const todayKey = fmtDay(now);
  const sevenCutoff = fmtDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6));
  const thirtyCutoff = fmtDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29));
  let sevenDayTokens = 0;
  let thirtyDayTokens = 0;
  let mapTotal = 0;
  for (const [k, rec] of Object.entries(dailyMap)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(k) || !rec || typeof rec !== 'object') continue;
    const v = Number(rec.totalTokens ?? rec.total ?? ((Number(rec.input ?? rec.inputTokens ?? 0) || 0) + (Number(rec.output ?? rec.outputTokens ?? 0) || 0) + (Number(rec.cache ?? rec.cacheTokens ?? 0) || 0))) || 0;
    mapTotal += v;
    if (k >= sevenCutoff && k <= todayKey) sevenDayTokens += v;
    if (k >= thirtyCutoff && k <= todayKey) thirtyDayTokens += v;
  }
  const grandTotalTokens = Number(sum.grandTotalTokens ?? sum.totalTokens ?? mapTotal ?? 0) || 0;
  const costCandidates = [
    usagePayload.costEstimateBySource?.all?.pricedCostUSD,
    usagePayload.costEstimate?.pricedCostUSD,
    sum.costEstimate?.pricedCostUSD,
    usagePayload.referenceCost?.hybrid?.hybrid?.combinedTotalUSD,
    usagePayload.referenceCost?.all?.totalCostUSD
  ];
  let pricedCostUSD = 0;
  for (const cVal of costCandidates) {
    const n = Number(cVal);
    if (Number.isFinite(n) && n > 0) {
      pricedCostUSD = n;
      break;
    }
  }
  return {
    totalTokens: grandTotalTokens,
    grandTotalTokens,
    todayTokens: Number(sum.todayTokens ?? 0) || 0,
    sevenDayTokens: Number(sum.sevenDayTokens ?? sevenDayTokens) || 0,
    thirtyDayTokens: Number(sum.thirtyDayTokens ?? thirtyDayTokens) || 0,
    monthTokens: Number(sum.monthTokens ?? 0) || 0,
    yearTokens: Number(sum.yearTokens ?? 0) || 0,
    totalInputTokens: Number(sum.totalInputTokens ?? 0) || 0,
    totalOutputTokens: Number(sum.totalOutputTokens ?? 0) || 0,
    totalCacheTokens: Number(sum.totalCacheTokens ?? 0) || 0,
    pricedCostUSD,
    planName: String(usagePayload.planStatus?.tierName || '').trim()
  };
}

function createRemoteHttpHandler(initialConfig, options = {}) {
  const getTunnelOrigin = typeof options.getTunnelOrigin === 'function' ? options.getTunnelOrigin : () => '';
  const fetchSnapshot = typeof options.fetchSnapshot === 'function' ? options.fetchSnapshot : fetchSnapshotFromTarget;
  const performAction = typeof options.performAction === 'function' ? options.performAction : performActionInTarget;
  const callLsRpc = typeof options.callLanguageServer === 'function' ? options.callLanguageServer : callLocalLanguageServer;
  const historyManager = options.historyManager || defaultHistoryManager;
  const zhTranslator = options.zhTranslator || getDefaultZhTranslator();
  const rpcTimeoutMs = Number(options.rpcTimeoutMs) > 0 ? Number(options.rpcTimeoutMs) : 4500;
  const callLsRpcDetailed = async (method, body, timeoutMs = rpcTimeoutMs, callOpts = {}) => {
    if (typeof options.callLanguageServer === 'function') {
      return await runRpcCallDetailed((m, b) => options.callLanguageServer(m, b), method, body, timeoutMs);
    }
    return await callLocalLanguageServerDetailed(method, body, timeoutMs, callOpts);
  };
  const getUsageData = typeof options.getUsageData === 'function'
    ? options.getUsageData
    : async (opts = {}) => {
        const { collectTokenHistoryAsync } = require('../../../meter-collector');
        return await collectTokenHistoryAsync(opts);
      };
  let activeConfig = initialConfig;
  let lastMtimeMs = 0;
  let cachedUsageData = null;
  let cachedUsageAt = 0;
  const SANDBOX_TAILWIND_TTL_MS = 24 * 60 * 60 * 1000;
  const SANDBOX_TAILWIND_MAX_BYTES = 1024 * 1024;
  let cachedSandboxTailwindJs = '';
  let cachedSandboxTailwindAt = 0;
  let sandboxTailwindInflightPromise = null;
  const getSandboxTailwindJs = async () => {
    const now = Date.now();
    if (cachedSandboxTailwindJs && (now - cachedSandboxTailwindAt) < SANDBOX_TAILWIND_TTL_MS) {
      return cachedSandboxTailwindJs;
    }
    if (sandboxTailwindInflightPromise) {
      return await sandboxTailwindInflightPromise;
    }
    sandboxTailwindInflightPromise = (async () => {
      try {
        let jsText = '';
        if (typeof options.fetchSandboxTailwind === 'function') {
          jsText = await options.fetchSandboxTailwind(SANDBOX_TAILWIND_CDN_URL);
        } else {
          const resp = await fetch(SANDBOX_TAILWIND_CDN_URL, { signal: AbortSignal.timeout(6000) });
          if (!resp || !resp.ok) {
            throw new Error(`HTTP ${resp ? resp.status : 0}`);
          }
          jsText = await resp.text();
        }
        const normalized = String(jsText || '');
        const byteLen = Buffer.byteLength(normalized, 'utf8');
        if (!normalized.trim() || byteLen > SANDBOX_TAILWIND_MAX_BYTES || /^\s*</.test(normalized)) {
          throw new Error('Invalid Tailwind bundle payload');
        }
        cachedSandboxTailwindJs = normalized;
        cachedSandboxTailwindAt = Date.now();
        return normalized;
      } finally {
        sandboxTailwindInflightPromise = null;
      }
    })();
    return await sandboxTailwindInflightPromise;
  };
  const searchRateBuckets = new Map();
  const dispatchedQueueDeletes = new Map();
  const maxDispatchedQueueDeletes = Number(options.maxDispatchedQueueDeletes) > 0 ? Number(options.maxDispatchedQueueDeletes) : 2048;
  const evictedDispatchedDeleteBloom = new Uint8Array(8192);
  const unknownDispatchedQueueSends = new Map();
  const maxUnknownQueueSends = Number(options.maxUnknownQueueSends) > 0 ? Number(options.maxUnknownQueueSends) : 2048;
  const evictedUnknownQueueBloom = new Uint8Array(8192);
  const cascadesWithEvictedUnresolvedQueue = new Set();
  const cascadesWithUnknownDomSend = new Set();
  const addBoundedCascadeSet = (setObj, cid, maxEntries = 2048) => {
    const cleanCid = String(cid || '').trim();
    if (!cleanCid) return;
    if (setObj.has(cleanCid)) setObj.delete(cleanCid);
    while (setObj.size >= maxEntries) {
      const oldestCid = setObj.values().next().value;
      if (oldestCid === undefined) break;
      setObj.delete(oldestCid);
    }
    setObj.add(cleanCid);
  };
  const inflightQueueDispatches = new Map();
  const inflightDomQueueCascades = new Set();
  const inflightRevertCascades = new Set();
  const parseCascadeFromQueueKey = (rawKey) => String(rawKey || '').split('::')[0].trim();
  const normalizeQueueDedupText = (rawText) => stripDisplayMediaSuffixFromQueuedText(String(rawText || ''), true)
    .replace(/[\u200B-\u200D\u2060\u2066-\u2069\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const bloomPositions = (rawKey, bloom) => {
    const dig = crypto.createHash('sha256').update(String(rawKey || '')).digest();
    const totalBits = bloom && bloom.length > 0 ? (bloom.length << 3) : 65536;
    return [
      dig.readUInt16BE(0) % totalBits,
      dig.readUInt16BE(2) % totalBits,
      dig.readUInt16BE(4) % totalBits,
      dig.readUInt16BE(6) % totalBits
    ];
  };
  const setBloomBits = (bloom, rawKey) => {
    for (const bit of bloomPositions(rawKey, bloom)) {
      bloom[bit >> 3] |= (1 << (bit & 7));
    }
  };
  const testBloomBits = (bloom, rawKey) => bloomPositions(rawKey, bloom).every((bit) => (bloom[bit >> 3] & (1 << (bit & 7))) !== 0);
  const markUnknownQueueSend = (key, errMsg = '', text = '') => {
    if (!key) return;
    if (unknownDispatchedQueueSends.has(key)) unknownDispatchedQueueSends.delete(key);
    while (unknownDispatchedQueueSends.size >= maxUnknownQueueSends) {
      const oldest = unknownDispatchedQueueSends.keys().next().value;
      if (oldest === undefined) break;
      setBloomBits(evictedUnknownQueueBloom, oldest);
      const evictedCid = parseCascadeFromQueueKey(oldest);
      if (evictedCid) addBoundedCascadeSet(cascadesWithEvictedUnresolvedQueue, evictedCid);
      unknownDispatchedQueueSends.delete(oldest);
    }
    unknownDispatchedQueueSends.set(key, {
      at: getSendClockNow(),
      error: String(errMsg || ''),
      text: String(text || '')
    });
  };
  const getUnknownQueueSendError = (key) => {
    if (!key) return null;
    const rec = unknownDispatchedQueueSends.get(key);
    if (rec) return rec.error || '该排队消息此前立即发送响应超时、执行结果未知，已阻止重复发送，请先刷新核对会话消息';
    if (testBloomBits(evictedUnknownQueueBloom, key)) {
      return '该排队消息此前立即发送结果未知，已阻止重复发送，请先刷新核对会话消息';
    }
    return null;
  };
  const hasCascadeInflightQueueSend = (cid) => {
    const cleanCid = String(cid || '').trim();
    if (!cleanCid) return false;
    const prefix = `${cleanCid}::`;
    for (const k of inflightQueueDispatches.keys()) {
      if (String(k).startsWith(prefix)) return true;
    }
    return false;
  };
  const getCascadeUnresolvedQueueSummary = (cid) => {
    const cleanCid = String(cid || '').trim();
    const msgIds = new Set();
    const normTexts = new Set();
    let hasNonMsgKey = cleanCid ? cascadesWithUnknownDomSend.has(cleanCid) : false;
    const hasEvicted = cleanCid ? cascadesWithEvictedUnresolvedQueue.has(cleanCid) : false;
    if (cleanCid) {
      const prefix = `${cleanCid}::`;
      const scanEntry = (k, rec) => {
        const ks = String(k || '');
        if (!ks.startsWith(prefix)) return;
        const rest = ks.slice(prefix.length);
        if (rest.startsWith('msg:')) {
          const mid = rest.slice(4).trim();
          if (mid) msgIds.add(mid);
        } else {
          hasNonMsgKey = true;
        }
        const nt = normalizeQueueDedupText(rec?.text);
        if (nt) normTexts.add(nt);
      };
      for (const [k, rec] of unknownDispatchedQueueSends.entries()) scanEntry(k, rec);
      for (const [k, rec] of dispatchedQueueDeletes.entries()) scanEntry(k, rec);
    }
    return {
      hasAny: Boolean(hasEvicted || msgIds.size > 0 || hasNonMsgKey),
      hasEvicted,
      hasNonMsgKey,
      msgIds,
      normTexts
    };
  };
  const getSendClockNow = typeof options.now === 'function' ? options.now : () => Date.now();
  const recentSendActionCache = new Map();
  const RECENT_SEND_ACTION_TTL_MS = 60 * 1000;
  const maxRecentOkSendActions = Number(options.maxRecentOkSendActions) > 0 ? Number(options.maxRecentOkSendActions) : 300;
  const completedSendActionMeta = new Map();
  const maxCompletedSendActions = Number(options.maxCompletedSendActions) > 0 ? Number(options.maxCompletedSendActions) : 4096;
  const completedBloomBytes = Number(options.completedBloomBytes) > 0 ? Number(options.completedBloomBytes) : 8192;
  const evictedCompletedSendBloom = new Uint8Array(completedBloomBytes);
  const completedSendSpillPath = path.join(
    os.tmpdir(),
    `ag-completed-sends-${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.ndjson`
  );
  registerCompletedSendSpillFile(completedSendSpillPath);
  const appendEvictedCompletedSendExact = (key, rec) => {
    try {
      const line = `${JSON.stringify({
        k: String(key || ''),
        cid: String(rec?.conversationId || ''),
        ccid: String(rec?.createdConversationId || '')
      })}\n`;
      fs.appendFileSync(completedSendSpillPath, line, { encoding: 'utf8', mode: 0o600 });
    } catch {}
  };
  const lookupEvictedCompletedSendExact = (key) => {
    try {
      if (!fs.existsSync(completedSendSpillPath)) return null;
      const lines = fs.readFileSync(completedSendSpillPath, 'utf8').split('\n');
      for (let i = lines.length - 1; i >= 0; i--) {
        const ln = lines[i].trim();
        if (!ln) continue;
        let parsed = null;
        try {
          parsed = JSON.parse(ln);
        } catch {
          continue;
        }
        if (parsed && parsed.k === key) {
          return {
            evicted: true,
            conversationId: String(parsed.cid || ''),
            createdConversationId: String(parsed.ccid || '')
          };
        }
      }
    } catch {}
    return null;
  };
  const markCompletedSendAction = (key, meta = {}) => {
    if (!key) return;
    if (completedSendActionMeta.has(key)) completedSendActionMeta.delete(key);
    while (completedSendActionMeta.size >= maxCompletedSendActions) {
      const oldestEntry = completedSendActionMeta.entries().next().value;
      if (!oldestEntry) break;
      const [oldestKey, oldestRec] = oldestEntry;
      setBloomBits(evictedCompletedSendBloom, oldestKey);
      appendEvictedCompletedSendExact(oldestKey, oldestRec);
      completedSendActionMeta.delete(oldestKey);
    }
    completedSendActionMeta.set(key, {
      at: getSendClockNow(),
      conversationId: String(meta?.conversationId || '').trim(),
      createdConversationId: String(meta?.createdConversationId || '').trim()
    });
  };
  const getCompletedSendAction = (key) => {
    if (!key) return null;
    const rec = completedSendActionMeta.get(key);
    if (rec) return rec;
    // 布隆位图仅作为负向预过滤器避免常规新消息发生磁盘读取；命中时必须经精确归档键逐字比对通过才可返回已完成，彻底杜绝布隆假阳性静默吞掉合法新消息
    if (!testBloomBits(evictedCompletedSendBloom, key)) {
      return null;
    }
    return lookupEvictedCompletedSendExact(key);
  };
  const unknownSendActionMap = new Map();
  const maxUnknownSendActions = Number(options.maxUnknownSendActions) > 0 ? Number(options.maxUnknownSendActions) : 2048;
  const evictedUnknownSendBloom = new Uint8Array(8192);
  const markUnknownSendAction = (key, errMsg = '') => {
    if (!key) return;
    recentSendActionCache.delete(key);
    if (unknownSendActionMap.has(key)) unknownSendActionMap.delete(key);
    while (unknownSendActionMap.size >= maxUnknownSendActions) {
      const oldest = unknownSendActionMap.keys().next().value;
      if (oldest === undefined) break;
      setBloomBits(evictedUnknownSendBloom, oldest);
      unknownSendActionMap.delete(oldest);
    }
    unknownSendActionMap.set(key, { at: getSendClockNow(), error: String(errMsg || '') });
  };
  const getUnknownSendActionError = (key) => {
    if (!key) return null;
    const rec = unknownSendActionMap.get(key);
    if (rec) return rec.error || '上次发送请求超时或结果未知，已阻止同一操作自动重发以避免重复入队，请先刷新确认';
    if (testBloomBits(evictedUnknownSendBloom, key)) {
      return '上次发送请求结果未知，已阻止同一操作自动重发以避免重复入队，请先刷新确认';
    }
    return null;
  };
  const pruneRecentSendActions = () => {
    const now = getSendClockNow();
    for (const [k, rec] of recentSendActionCache.entries()) {
      if (!rec || (!rec.inflight && (now - rec.at) > RECENT_SEND_ACTION_TTL_MS)) {
        recentSendActionCache.delete(k);
      }
    }
    while (recentSendActionCache.size > maxRecentOkSendActions) {
      const oldest = recentSendActionCache.keys().next().value;
      if (oldest === undefined) break;
      if (recentSendActionCache.get(oldest)?.inflight) break;
      recentSendActionCache.delete(oldest);
    }
  };
  const stagedEditUploadsByKey = new Map();
  const stagedComposerUploadsByKey = new Map();
  let nextStagedUploadId = 1;
  const STAGED_EDIT_UPLOADS_TTL_MS = 30 * 60 * 1000;
  const MAX_STAGED_EDIT_UPLOADS_PER_CONV = 10;
  const MAX_STAGED_TOTAL_BYTES = 64 * 1024 * 1024;
  const estimateStagedItemBytes = (item) => String(item?.base64 || '').length + String(item?.name || '').length;
  const getPoolTotalBytes = (pool) => {
    let total = 0;
    for (const rec of pool.values()) {
      if (!rec || !Array.isArray(rec.items)) continue;
      for (const it of rec.items) total += estimateStagedItemBytes(it);
    }
    return total;
  };
  const evictStagedPoolsToBudget = (incomingBytes = 0) => {
    const addBytes = Math.max(0, Number(incomingBytes) || 0);
    while ((getPoolTotalBytes(stagedComposerUploadsByKey) + getPoolTotalBytes(stagedEditUploadsByKey) + addBytes) > MAX_STAGED_TOTAL_BYTES) {
      const cOldestKey = stagedComposerUploadsByKey.keys().next().value;
      const eOldestKey = stagedEditUploadsByKey.keys().next().value;
      if (cOldestKey === undefined && eOldestKey === undefined) break;
      if (cOldestKey !== undefined && eOldestKey !== undefined) {
        const cAt = Number(stagedComposerUploadsByKey.get(cOldestKey)?.at || 0);
        const eAt = Number(stagedEditUploadsByKey.get(eOldestKey)?.at || 0);
        if (cAt <= eAt) stagedComposerUploadsByKey.delete(cOldestKey);
        else stagedEditUploadsByKey.delete(eOldestKey);
      } else if (cOldestKey !== undefined) {
        stagedComposerUploadsByKey.delete(cOldestKey);
      } else {
        stagedEditUploadsByKey.delete(eOldestKey);
      }
    }
  };
  const makeStagedUploadKey = (cidClient, convId) => `${String(cidClient || '__default__').trim() || '__default__'}::${String(convId || '').trim()}`;
  const pruneStagedPool = (pool) => {
    const now = Date.now();
    for (const [k, rec] of pool.entries()) {
      if (!rec || (now - rec.at) > STAGED_EDIT_UPLOADS_TTL_MS || !Array.isArray(rec.items) || !rec.items.length) {
        pool.delete(k);
      }
    }
  };
  const pruneStagedEditUploads = () => pruneStagedPool(stagedEditUploadsByKey);
  const pruneStagedComposerUploads = () => pruneStagedPool(stagedComposerUploadsByKey);
  const getStagedEditUploads = (key) => {
    pruneStagedEditUploads();
    const rec = stagedEditUploadsByKey.get(key);
    return rec && Array.isArray(rec.items) ? rec.items.slice() : [];
  };
  const getStagedComposerUploads = (key) => {
    pruneStagedComposerUploads();
    const rec = stagedComposerUploadsByKey.get(key);
    return rec && Array.isArray(rec.items) ? rec.items.slice() : [];
  };
  const appendStagedEditUploads = (key, items, opts = {}) => {
    if (!key || !Array.isArray(items) || !items.length) return;
    pruneStagedEditUploads();
    const sourceKey = String(opts?.sourceKey || '').trim();
    const pendingRetry = opts?.pendingRetry === true;
    const pendingRetryMeta = (pendingRetry && opts?.pendingRetryMeta && typeof opts.pendingRetryMeta === 'object')
      ? { ...opts.pendingRetryMeta }
      : null;
    const existingRaw = stagedEditUploadsByKey.get(key)?.items || [];
    // 仅覆盖同一 sourceKey 下尚未确认删除的暂存重试批次（_pendingRetry === true）；已确认删除的独立批次绝不被同文同图新编辑覆盖
    const existing = sourceKey
      ? existingRaw.filter((x) => !(String(x?._sourceKey || '') === sourceKey && x?._pendingRetry === true))
      : existingRaw;
    const taggedItems = items.map((item) => {
      const seq = nextStagedUploadId++;
      return {
        ...item,
        _stagingId: String(seq),
        _seq: seq,
        ...(sourceKey ? { _sourceKey: sourceKey } : {}),
        ...(pendingRetry ? { _pendingRetry: true } : {}),
        ...(pendingRetryMeta ? { _pendingRetryMeta: pendingRetryMeta } : {})
      };
    });
    const next = existing.concat(taggedItems);
    const prevBytes = existingRaw.reduce((s, it) => s + estimateStagedItemBytes(it), 0);
    const nextBytes = next.reduce((s, it) => s + estimateStagedItemBytes(it), 0);
    evictStagedPoolsToBudget(Math.max(0, nextBytes - prevBytes));
    if (stagedEditUploadsByKey.has(key)) stagedEditUploadsByKey.delete(key);
    while (stagedEditUploadsByKey.size >= 100) {
      const oldest = stagedEditUploadsByKey.keys().next().value;
      if (oldest !== undefined) stagedEditUploadsByKey.delete(oldest);
      else break;
    }
    stagedEditUploadsByKey.set(key, { at: Date.now(), items: next });
  };
  const appendStagedComposerUpload = (key, item) => {
    if (!key || !item) return null;
    pruneStagedComposerUploads();
    const existing = stagedComposerUploadsByKey.get(key)?.items || [];
    const seq = nextStagedUploadId++;
    const tagged = {
      ...item,
      _stagingId: String(seq),
      _seq: seq
    };
    evictStagedPoolsToBudget(estimateStagedItemBytes(tagged));
    if (stagedComposerUploadsByKey.has(key)) stagedComposerUploadsByKey.delete(key);
    while (stagedComposerUploadsByKey.size >= 100) {
      const oldest = stagedComposerUploadsByKey.keys().next().value;
      if (oldest !== undefined) stagedComposerUploadsByKey.delete(oldest);
      else break;
    }
    stagedComposerUploadsByKey.set(key, { at: Date.now(), items: existing.concat([tagged]) });
    return tagged;
  };
  const consumePoolUploads = (pool, key, stagingIds) => {
    if (!key || !Array.isArray(stagingIds) || !stagingIds.length) return 0;
    pruneStagedPool(pool);
    const rec = pool.get(key);
    if (!rec || !Array.isArray(rec.items) || !rec.items.length) return 0;
    const idSet = new Set(stagingIds.map((id) => String(id || '')).filter(Boolean));
    if (!idSet.size) return 0;
    const before = rec.items.length;
    rec.items = rec.items.filter((x) => !idSet.has(String(x?._stagingId || '')));
    const removed = before - rec.items.length;
    if (!rec.items.length) pool.delete(key);
    else rec.at = Date.now();
    return removed;
  };
  const consumeStagedEditUploads = (key, stagingIds) => consumePoolUploads(stagedEditUploadsByKey, key, stagingIds);
  const consumeStagedComposerUploads = (key, stagingIds) => consumePoolUploads(stagedComposerUploadsByKey, key, stagingIds);
  const removePoolUpload = (pool, key, opts = {}) => {
    pruneStagedPool(pool);
    const rec = pool.get(key);
    if (!rec || !Array.isArray(rec.items) || !rec.items.length) return 0;
    if (opts.clearAll === true) {
      const n = rec.items.length;
      pool.delete(key);
      return n;
    }
    const reqName = String(opts.name || '').trim().toLowerCase();
    const reqIdx = Number.isInteger(opts.index) ? opts.index : -1;
    let rmIdx = -1;
    if (reqName) {
      if (reqIdx >= 0 && reqIdx < rec.items.length && String(rec.items[reqIdx]?.name || '').trim().toLowerCase() === reqName) {
        rmIdx = reqIdx;
      } else {
        rmIdx = rec.items.findIndex((x) => String(x?.name || '').trim().toLowerCase() === reqName);
      }
    } else if (reqIdx >= 0 && reqIdx < rec.items.length) {
      rmIdx = reqIdx;
    }
    if (rmIdx < 0) return 0;
    rec.items.splice(rmIdx, 1);
    rec.at = Date.now();
    if (!rec.items.length) pool.delete(key);
    return 1;
  };
  const removeStagedEditUpload = (key, opts = {}) => removePoolUpload(stagedEditUploadsByKey, key, opts);
  const removeStagedUploadUnified = (key, opts = {}) => {
    const editItems = getStagedEditUploads(key).map((x) => ({ ...x, _pool: 'edit' }));
    const compItems = getStagedComposerUploads(key).map((x) => ({ ...x, _pool: 'composer' }));
    const combined = editItems.concat(compItems).sort((a, b) => (Number(a._seq || 0) - Number(b._seq || 0)));
    if (!combined.length) return { removed: 0, hadItems: false };
    if (opts.clearAll === true) {
      const rmEdit = removePoolUpload(stagedEditUploadsByKey, key, { clearAll: true });
      const rmComp = removePoolUpload(stagedComposerUploadsByKey, key, { clearAll: true });
      return { removed: rmEdit + rmComp, hadItems: true };
    }
    const reqName = String(opts.name || '').trim().toLowerCase();
    const reqIdx = Number.isInteger(opts.index) ? opts.index : -1;
    let picked = null;
    if (reqName) {
      if (reqIdx >= 0 && reqIdx < combined.length && String(combined[reqIdx]?.name || '').trim().toLowerCase() === reqName) {
        picked = combined[reqIdx];
      } else {
        picked = combined.find((x) => String(x?.name || '').trim().toLowerCase() === reqName) || null;
      }
    } else if (reqIdx >= 0 && reqIdx < combined.length) {
      picked = combined[reqIdx];
    }
    if (!picked) return { removed: 0, hadItems: true };
    const pool = picked._pool === 'edit' ? stagedEditUploadsByKey : stagedComposerUploadsByKey;
    const removed = consumePoolUploads(pool, key, [picked._stagingId]);
    return { removed, hadItems: true };
  };
  const markDispatchedQueueDelete = (key, text = '', meta = {}) => {
    if (!key) return;
    if (dispatchedQueueDeletes.has(key)) dispatchedQueueDeletes.delete(key);
    while (dispatchedQueueDeletes.size >= maxDispatchedQueueDeletes) {
      const oldest = dispatchedQueueDeletes.keys().next().value;
      if (oldest === undefined) break;
      setBloomBits(evictedDispatchedDeleteBloom, oldest);
      const evictedCid = parseCascadeFromQueueKey(oldest);
      if (evictedCid) addBoundedCascadeSet(cascadesWithEvictedUnresolvedQueue, evictedCid);
      dispatchedQueueDeletes.delete(oldest);
    }
    dispatchedQueueDeletes.set(key, { at: getSendClockNow(), text: String(text || ''), ...(meta && typeof meta === 'object' ? meta : {}) });
  };
  const getDispatchedQueueDelete = (key) => {
    if (!key) return null;
    return dispatchedQueueDeletes.get(key) || null;
  };
  const isEvictedDispatchedQueueDelete = (key) => Boolean(key && !dispatchedQueueDeletes.has(key) && testBloomBits(evictedDispatchedDeleteBloom, key));
  const hasDispatchedQueueDelete = (key) => Boolean(dispatchedQueueDeletes.has(key) || isEvictedDispatchedQueueDelete(key));
  try {
    lastMtimeMs = fs.statSync(getRemoteConfigPath()).mtimeMs;
  } catch {}

  let usageRefreshPromise = null;
  let usageAttemptedAt = 0;
  let lastClientActivityAt = 0;
  const usageSummaryTtlMs = Number(options.usageSummaryTtlMs) >= 0 ? Number(options.usageSummaryTtlMs) : (5 * 60 * 1000);
  const getCachedUsageSummary = async () => {
    const now = Date.now();
    if (cachedUsageData && (now - cachedUsageAt) < usageSummaryTtlMs) {
      return extractCompactUsageSummary(cachedUsageData);
    }
    if (typeof options.getUsageData !== 'function' && typeof options.fetchSnapshot === 'function') {
      return null;
    }
    if (!usageRefreshPromise && (now - usageAttemptedAt) < Math.max(15000, Math.min(usageSummaryTtlMs, 60000))) {
      return cachedUsageData ? extractCompactUsageSummary(cachedUsageData) : null;
    }
    if (!usageRefreshPromise) {
      usageAttemptedAt = now;
      usageRefreshPromise = Promise.resolve()
        .then(() => getUsageData({ force: false }))
        .then((data) => {
          if (data && typeof data === 'object') {
            cachedUsageData = data;
            cachedUsageAt = Date.now();
          }
          return data;
        })
        .catch(() => null)
        .finally(() => {
          usageRefreshPromise = null;
        });
    }
    const elapsed = Date.now() - usageAttemptedAt;
    const waitMs = Math.max(0, 500 - elapsed);
    if (waitMs > 0) {
      let timerId = null;
      try {
        const data = await Promise.race([
          usageRefreshPromise,
          new Promise((resolve) => {
            timerId = setTimeout(() => resolve(null), waitMs);
          })
        ]);
        if (data && typeof data === 'object') {
          return extractCompactUsageSummary(data);
        }
      } catch {} finally {
        if (timerId) clearTimeout(timerId);
      }
    }
    return cachedUsageData ? extractCompactUsageSummary(cachedUsageData) : null;
  };

  const webPushManager = options.webPushManager || createWebPushManager({
    getStateFilePath: () => path.join(getStateDir(), 'remote-push-state.json')
  });
  let lastCompletedUnreadCount = 0;
  let pushWatcherTimer = null;
  let pushPollInFlight = false;
  const convNotifyPreviewCache = new Map();
  const convConfirmedTurnCache = new Map();
  const convNotifyInflightMap = new Map();
  const convNotifyNegCache = new Map();
  const rememberConvNotifyNeg = (turnKey, ttlMs = 12000, nowTs = Date.now()) => {
    if (!turnKey) return;
    if (convNotifyNegCache.size >= 500 && !convNotifyNegCache.has(turnKey)) {
      const oldest = convNotifyNegCache.keys().next().value;
      if (oldest !== undefined) convNotifyNegCache.delete(oldest);
    }
    convNotifyNegCache.set(turnKey, { at: nowTs, until: nowTs + Math.max(500, Number(ttlMs) || 12000) });
  };

  const rememberConfirmedTurn = (cid, updatedAt, stepCount) => {
    const id = String(cid || '').trim();
    const stepCnt = Math.max(0, Number(stepCount) || 0);
    const upd = Math.max(0, Number(updatedAt) || 0);
    if (!id || stepCnt <= 0) return;
    if (convConfirmedTurnCache.size >= 500 && !convConfirmedTurnCache.has(id)) {
      const oldest = convConfirmedTurnCache.keys().next().value;
      if (oldest !== undefined) convConfirmedTurnCache.delete(oldest);
    }
    convConfirmedTurnCache.set(id, { updatedAt: upd, stepCount: stepCnt });
  };

  const isStepTerminalStatus = (raw) => {
    const s = String(raw || '').trim().toUpperCase();
    return Boolean(s && /(DONE|COMPLETED|FINISHED|SUCCEEDED|FAILED|CANCELLED|CANCELED|REJECTED|ERROR)/.test(s) && !/(WAITING|PENDING|PROPOSED|RUNNING)/.test(s));
  };

  const isCommandStepAlreadyExecuted = (st) => {
    const rc = st?.runCommand || st?.commandAction || st?.commandStatus || st?.proposedCommand || null;
    if (!rc || typeof rc !== 'object') return isStepTerminalStatus(st?.status);
    if (rc.exitCode !== undefined && rc.exitCode !== null) return true;
    if (rc.output || rc.stdout || rc.stderr || rc.combinedOutput) return true;
    if (isStepTerminalStatus(rc.status || st?.status)) return true;
    return false;
  };

  const extractWaitingSummaryFromStepList = (steps) => {
    if (!Array.isArray(steps) || !steps.length) return '';
    for (let i = steps.length - 1; i >= 0; i--) {
      const st = steps[i];
      if (!st || typeof st !== 'object') continue;
      if (st.userInput || String(st.type || '').toUpperCase().includes('USER_INPUT')) break;

      const askObj = st?.askQuestion || st?.userInteraction || null;
      if (askObj && typeof askObj === 'object') {
        if (askObj.response !== undefined || askObj.answers !== undefined || isStepTerminalStatus(askObj.status || st?.status)) {
          break;
        }
        const askText = askObj.question || askObj.prompt || '';
        if (askText && String(askText).trim()) return String(askText).trim();
      }

      const pr = st.plannerResponse;
      const rawCalls = [];
      if (st?.metadata?.toolCall) rawCalls.push(st.metadata.toolCall);
      if (Array.isArray(st?.toolCalls)) rawCalls.push(...st.toolCalls);
      if (Array.isArray(pr?.toolCalls)) rawCalls.push(...pr.toolCalls);
      let fallbackToolName = '';
      for (const tc of rawCalls) {
        if (!tc || typeof tc !== 'object') continue;
        if (!pr && isStepTerminalStatus(tc.status || st?.status)) {
          return '';
        }
        let args = tc.arguments && typeof tc.arguments === 'object' ? tc.arguments : null;
        if (!args && typeof tc.argumentsJson === 'string' && tc.argumentsJson.trim()) {
          try { args = JSON.parse(tc.argumentsJson); } catch {}
        }
        const toolName = String(tc.name || tc.toolName || '').trim();
        if (args && typeof args === 'object') {
          const firstQ = Array.isArray(args.questions) ? args.questions[0]?.question : (args.question || '');
          if (firstQ && String(firstQ).trim()) return String(firstQ).trim();
          const argCmd = args.CommandLine || args.commandLine || args.command || '';
          if (argCmd && String(argCmd).trim()) return `待执行命令: ${String(argCmd).trim()}`;
        }
        if (toolName && !fallbackToolName) fallbackToolName = toolName;
      }

      if (pr && typeof pr === 'object') {
        if (String(st.status || '').trim() === 'CORTEX_STEP_STATUS_ERROR') continue;
        const replyRaw = String(pr.modifiedResponse ?? pr.response ?? '').trim();
        const hasPrTools = Array.isArray(pr.toolCalls) && pr.toolCalls.length > 0;
        if (replyRaw) {
          return replyRaw;
        }
        if (fallbackToolName) return `等待授权工具: ${fallbackToolName}`;
        if (replyRaw || pr.thinking || pr.thought || hasPrTools) break;
      } else if (fallbackToolName) {
        return `等待授权工具: ${fallbackToolName}`;
      }

      const cmdLine = st?.runCommand?.commandLine || st?.runCommand?.proposedCommandLine || st?.runCommand?.command
        || st?.commandAction?.commandLine || st?.commandStatus?.commandLine || st?.proposedCommand?.commandLine || '';
      if (cmdLine && String(cmdLine).trim()) {
        if (!isCommandStepAlreadyExecuted(st)) {
          return `待执行命令: ${String(cmdLine).trim()}`;
        }
        break;
      }

      if (st.toolResponse || st.commandOutput || isStepTerminalStatus(st?.status)) {
        break;
      }
    }
    return '';
  };

  const resolveThoughtPreviewFallback = (thoughtCandidates) => {
    const candidates = Array.isArray(thoughtCandidates)
      ? thoughtCandidates.map((t) => String(t || '').trim()).filter(Boolean)
      : [];
    if (!candidates.length) return '';
    const lastSeg = candidates[candidates.length - 1];
    const firstSeg = candidates[0];
    const cachedLast = typeof zhTranslator.getCachedTranslation === 'function'
      ? zhTranslator.getCachedTranslation(lastSeg, { checkDisk: false })
      : '';
    if (cachedLast) return sanitizeNotificationPreview(`思考：${cachedLast}`, 150, 420);
    const cachedFirst = (firstSeg !== lastSeg && typeof zhTranslator.getCachedTranslation === 'function')
      ? zhTranslator.getCachedTranslation(firstSeg, { checkDisk: false })
      : '';
    if (cachedFirst) return sanitizeNotificationPreview(`思考：${cachedFirst}`, 150, 420);
    return sanitizeNotificationPreview(`思考：${lastSeg}`, 150, 420);
  };

  const extractReplyPreviewFromMessages = (messages) => {
    if (!Array.isArray(messages) || !messages.length) return '';
    let startIdx = 0;
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i]?.role === 'user') {
        startIdx = i + 1;
        break;
      }
    }
    let thoughtFallback = '';
    for (let i = messages.length - 1; i >= startIdx; i--) {
      const m = messages[i];
      if (!m || m.role !== 'assistant') continue;
      const bodyText = String(m.text || '').trim();
      if (bodyText) {
        if (thoughtFallback) return thoughtFallback;
        return sanitizeNotificationPreview(m.text, 150, 420);
      }
      if (!thoughtFallback) {
        const list = Array.isArray(m.thoughts) && m.thoughts.length
          ? m.thoughts
          : (String(m.thoughtText || '').trim() ? [String(m.thoughtText).trim()] : []);
        if (list.length) {
          thoughtFallback = resolveThoughtPreviewFallback(list);
        }
      }
    }
    return thoughtFallback;
  };

  const extractReplyPreviewFromStepList = (steps) => {
    if (!Array.isArray(steps) || !steps.length) return '';
    let lastUserStepIdx = -1;
    for (let i = steps.length - 1; i >= 0; i--) {
      const st = steps[i];
      if (!st || typeof st !== 'object') continue;
      const isUserStep = Boolean(st.userInput || String(st.type || '').toUpperCase().includes('USER_INPUT'));
      if (isUserStep && !st.userInput?.isQueued) {
        lastUserStepIdx = i;
        break;
      }
    }
    const currentTurnSteps = lastUserStepIdx >= 0 ? steps.slice(lastUserStepIdx + 1) : steps;
    if (!currentTurnSteps.length) return '';
    const msgs = extractMessagesFromTrajectorySteps(currentTurnSteps, { lazyHtml: true });
    const fromMsgs = extractReplyPreviewFromMessages(msgs);
    if (fromMsgs) return fromMsgs;
    let thoughtFallback = '';
    for (let i = currentTurnSteps.length - 1; i >= 0; i--) {
      const st = currentTurnSteps[i];
      if (!st || typeof st !== 'object') continue;
      const pr = st.plannerResponse;
      if (pr && typeof pr === 'object') {
        if (String(st.status || '').trim() === 'CORTEX_STEP_STATUS_ERROR') continue;
        const raw = String(pr.modifiedResponse ?? pr.response ?? '').trim();
        if (raw) {
          if (thoughtFallback) return thoughtFallback;
          return sanitizeNotificationPreview(raw, 150, 420);
        }
        if (!thoughtFallback) {
          const rawThought = String(pr.thinking || pr.thought || '').trim();
          if (rawThought) {
            thoughtFallback = resolveThoughtPreviewFallback([rawThought]);
          }
        }
      }
    }
    return thoughtFallback;
  };

  const rememberConvNotifyPreview = (cid, entry) => {
    if (!cid || !entry) return;
    if (convNotifyPreviewCache.size >= 200 && !convNotifyPreviewCache.has(cid)) {
      const oldest = convNotifyPreviewCache.keys().next().value;
      if (oldest !== undefined) convNotifyPreviewCache.delete(oldest);
    }
    convNotifyPreviewCache.set(cid, entry);
  };

  const isPushPreviewAllowed = () => {
    try {
      const info = typeof webPushManager.getPublicInfo === 'function' ? webPushManager.getPublicInfo() : null;
      return info?.prefs?.showPreview !== false;
    } catch {
      return true;
    }
  };

  const resolveConfirmedStepCount = (c) => {
    if (!c || !c.id) return 0;
    const liveStep = Math.max(0, Number(c.stepCount) || 0);
    const liveUpd = Math.max(0, Number(c.updatedAt) || 0);
    if (liveStep > 0) {
      rememberConfirmedTurn(c.id, liveUpd, liveStep);
      return liveStep;
    }
    const confirmed = convConfirmedTurnCache.get(c.id);
    if (confirmed && confirmed.stepCount > 0 && liveUpd > 0 && confirmed.updatedAt === liveUpd) {
      return confirmed.stepCount;
    }
    return 0;
  };

  const isPreviewCacheMatch = (cached, c) => {
    if (!cached || !c) return false;
    if (cached.status !== (c.status || '')) return false;
    const curStep = resolveConfirmedStepCount(c);
    const curUpd = Number(c.updatedAt) || 0;
    if (curUpd > 0 && cached.updatedAt > 0 && cached.updatedAt !== curUpd) return false;
    if (curStep > 0) return cached.stepCount === curStep;
    if (curUpd > 0) return cached.updatedAt === curUpd;
    return false;
  };

  const hydrateConversationsForNotifications = async (convList, activeSnap = null, hydrateOpts = {}) => {
    if (!Array.isArray(convList) || !convList.length) return convList;
    const allowPreview = isPushPreviewAllowed();
    const maxWaitMs = Math.max(0, Number(hydrateOpts?.maxWaitMs) || 0);
    for (const item of convList) {
      if (item && item.id && Number(item.stepCount) > 0) {
        rememberConfirmedTurn(item.id, item.updatedAt, item.stepCount);
      }
    }
    const activeSid = String(activeSnap?.sessionId || activeSnap?.activeConversationId || '').trim();
    if (activeSnap && activeSnap.ok !== false && activeSid && activeSid !== '__new__') {
      const activeConv = convList.find((c) => c && c.id === activeSid);
      const isActiveWaiting = activeConv?.status === 'waiting';
      const replyPrev = extractReplyPreviewFromMessages(activeSnap.messages);
      let waitPrev = '';
      const approvals = Array.isArray(activeSnap.pendingApprovals) ? activeSnap.pendingApprovals : [];
      const prompts = Array.isArray(activeSnap.pendingPrompts) ? activeSnap.pendingPrompts : [];
      if (approvals.length > 0) {
        const ap = approvals[0] || {};
        const rawAp = ap.command || ap.commandLine || ap.title || ap.description || ap.label || ap.text || '';
        waitPrev = sanitizeNotificationPreview(rawAp, 150, 420);
      } else if (prompts.length > 0) {
        const pp = prompts[0] || {};
        const rawPp = pp.question || pp.prompt || pp.title || pp.text || '';
        waitPrev = sanitizeNotificationPreview(rawPp, 150, 420);
      }
      const stepCnt = Math.max(0, Number(activeConv?.stepCount) || 0);
      const curUpd = Math.max(0, Number(activeConv?.updatedAt) || 0);
      const explicitSig = String(activeConv?.turnSig || '').trim();
      const activeTurnSig = explicitSig || (stepCnt > 0 ? `s${stepCnt}` : (curUpd > 0 ? `u${Math.floor(curUpd)}` : ''));
      const canCacheActiveSnap = isActiveWaiting ? Boolean(waitPrev) : Boolean(replyPrev);
      if (canCacheActiveSnap && (stepCnt > 0 || curUpd > 0)) {
        const prevCached = convNotifyPreviewCache.get(activeSid);
        const sameUpdOk = !curUpd || !prevCached?.updatedAt || prevCached.updatedAt === curUpd;
        const sameTurnCached = (prevCached && sameUpdOk && ((stepCnt > 0 && prevCached.stepCount === stepCnt) || (stepCnt <= 0 && curUpd > 0 && prevCached.updatedAt === curUpd)))
          ? prevCached
          : null;
        rememberConvNotifyPreview(activeSid, {
          updatedAt: curUpd,
          status: activeConv?.status || '',
          stepCount: stepCnt,
          turnSig: activeTurnSig,
          lastReplyPreview: replyPrev || sameTurnCached?.lastReplyPreview || '',
          waitingSummary: waitPrev || (isActiveWaiting ? '' : (sameTurnCached?.waitingSummary || ''))
        });
      }
    }

    const pendingTransitions = typeof webPushManager.peekPendingTransitions === 'function'
      ? webPushManager.peekPendingTransitions(convList)
      : [];
    const pendingSet = new Set(pendingTransitions.map((t) => t.id));
    const rawRecentWindow = hydrateOpts?.notifyHydrateRecentWindowMs ?? options.notifyHydrateRecentWindowMs;
    const recentWindowMs = Number(rawRecentWindow) > 0 ? Number(rawRecentWindow) : (2 * 60 * 60 * 1000);
    const priorityFetch = [];
    const secondaryFetch = [];
    const nowHydrate = Date.now();
    for (const c of convList) {
      if (!c || !c.id || c.id === '__new__') continue;
      if (c.lastReplyPreview || c.waitingSummary) continue;
      const isPendingTransition = pendingSet.has(c.id);
      const needsSummary = isPendingTransition || c.completedUnread === true || c.status === 'waiting';
      if (!needsSummary) continue;
      if (!isPendingTransition) {
        const updMs = Number(c.updatedAt) || 0;
        if (!(updMs > 0)) {
          continue;
        }
        if (updMs >= 946684800000 && (nowHydrate - updMs) > recentWindowMs) {
          continue;
        }
      }
      const cached = convNotifyPreviewCache.get(c.id);
      if (isPreviewCacheMatch(cached, c)) continue;
      const negKey = `${c.id}::${Math.max(0, Number(c.stepCount) || 0)}::${Math.floor(Number(c.updatedAt) || 0)}`;
      if (maxWaitMs > 0 && convNotifyInflightMap.has(negKey)) continue;
      const negEntry = convNotifyNegCache.get(negKey);
      const negUntil = typeof negEntry === 'number' ? (negEntry + 12000) : Number(negEntry?.until || 0);
      if (negUntil && nowHydrate < negUntil) continue;
      if (isPendingTransition) priorityFetch.push(c);
      else secondaryFetch.push(c);
    }
    secondaryFetch.sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0));
    const toFetch = priorityFetch.slice(0, 5).concat(secondaryFetch.slice(0, 3));
    const pendingHydrateKeys = new Set();
    let timedOut = false;

    if (toFetch.length > 0 && allowPreview) {
      const fetchTailPreviewForConv = async (c) => {
        const turnKey = `${c.id}::${Math.max(0, Number(c.stepCount) || 0)}::${Math.floor(Number(c.updatedAt) || 0)}`;
        const isPendingTrans = pendingSet.has(c.id);
        if (convNotifyInflightMap.has(turnKey)) {
          return await convNotifyInflightMap.get(turnKey);
        }
        const job = (async () => {
          try {
            let totalSteps = resolveConfirmedStepCount(c);
            let tailSteps = [];
            if (totalSteps > 0) {
              const offset = Math.max(0, totalSteps - 15);
              const stepRes = await Promise.resolve().then(() => callLsRpc('GetCascadeTrajectorySteps', {
                cascadeId: c.id,
                stepOffset: offset,
                trajectoryVerbosity: 3
              }, 1200)).catch(() => null);
              if (Array.isArray(stepRes?.steps) && stepRes.steps.length > 0) {
                tailSteps = stepRes.steps;
              }
            }
            if (!tailSteps.length && totalSteps === 0 && isPendingTrans) {
              const trajRes = await Promise.resolve().then(() => callLsRpc('GetCascadeTrajectory', {
                cascadeId: c.id,
                trajectoryVerbosity: 3
              }, 1200)).catch(() => null);
              const firstSteps = Array.isArray(trajRes?.trajectory?.steps) ? trajRes.trajectory.steps : [];
              const numTotal = Math.max(totalSteps, Number(trajRes?.numTotalSteps || trajRes?.trajectory?.numTotalSteps || firstSteps.length) || 0);
              totalSteps = numTotal;
              if (totalSteps > 0) {
                rememberConfirmedTurn(c.id, c.updatedAt, totalSteps);
              }
              if (numTotal > firstSteps.length) {
                const tailRes = await Promise.resolve().then(() => callLsRpc('GetCascadeTrajectorySteps', {
                  cascadeId: c.id,
                  stepOffset: Math.max(firstSteps.length, numTotal - 15),
                  trajectoryVerbosity: 3
                }, 1200)).catch(() => null);
                tailSteps = Array.isArray(tailRes?.steps) && tailRes.steps.length ? tailRes.steps : [];
              } else {
                tailSteps = firstSteps.slice(-15);
              }
            }
            if (!tailSteps.length) {
              rememberConvNotifyNeg(turnKey, isPendingTrans ? 3000 : 60000);
              return;
            }
            if (totalSteps > 0) {
              rememberConfirmedTurn(c.id, c.updatedAt, totalSteps);
            }
            const replyPrev = extractReplyPreviewFromStepList(tailSteps);
            const waitPrev = c.status === 'waiting'
              ? sanitizeNotificationPreview(extractWaitingSummaryFromStepList(tailSteps), 150, 420)
              : '';
            rememberConvNotifyPreview(c.id, {
              updatedAt: Number(c.updatedAt) || 0,
              status: c.status || '',
              stepCount: totalSteps,
              turnSig: totalSteps > 0 ? `s${totalSteps}` : `u${Math.floor(Number(c.updatedAt) || 0)}`,
              lastReplyPreview: replyPrev,
              waitingSummary: waitPrev
            });
          } catch {
            rememberConvNotifyNeg(turnKey, isPendingTrans ? 2000 : 12000);
          } finally {
            if (convNotifyInflightMap.get(turnKey) === job) {
              convNotifyInflightMap.delete(turnKey);
            }
          }
        })();
        convNotifyInflightMap.set(turnKey, job);
        if (isPendingTrans) pendingHydrateKeys.add(c.id);
        await job;
      };

      let fetchCursor = 0;
      const maxWorkers = Math.min(3, toFetch.length);
      const fetchAllPromise = Promise.all(Array.from({ length: maxWorkers }, async () => {
        while (fetchCursor < toFetch.length) {
          const nextConv = toFetch[fetchCursor++];
          await fetchTailPreviewForConv(nextConv);
        }
      })).catch(() => {});
      if (maxWaitMs > 0) {
        let raceTimerId = null;
        try {
          await Promise.race([
            fetchAllPromise,
            new Promise((resolve) => {
              raceTimerId = setTimeout(() => { timedOut = true; resolve(); }, maxWaitMs);
            })
          ]);
        } finally {
          if (raceTimerId) clearTimeout(raceTimerId);
        }
        if (timedOut && pendingHydrateKeys.size > 0) {
          void fetchAllPromise.then(() => {
            const hydratedLaterOnly = convList
              .filter((item) => item && pendingHydrateKeys.has(item.id))
              .map((item) => {
                const cachedLater = convNotifyPreviewCache.get(item.id);
                if (!isPreviewCacheMatch(cachedLater, item)) return item;
                return {
                  ...item,
                  ...(cachedLater.stepCount > 0 ? { stepCount: cachedLater.stepCount } : {}),
                  ...(cachedLater.turnSig ? { turnSig: cachedLater.turnSig } : {}),
                  ...(cachedLater.lastReplyPreview ? { lastReplyPreview: cachedLater.lastReplyPreview } : {}),
                  ...(cachedLater.waitingSummary ? { waitingSummary: cachedLater.waitingSummary } : {})
                };
              });
            try {
              if (hydratedLaterOnly.length > 0) {
                const resObs = webPushManager.observeCatalogItems(hydratedLaterOnly, Date.now(), { skipMissingPrune: true });
                if (resObs.completedUnreadCount > lastCompletedUnreadCount) {
                  lastCompletedUnreadCount = resObs.completedUnreadCount;
                }
              }
            } catch {}
          });
        }
      } else {
        await fetchAllPromise;
      }
    }

    return convList.map((c) => {
      if (!c || !c.id) return c;
      const rawCached = convNotifyPreviewCache.get(c.id);
      const validCached = isPreviewCacheMatch(rawCached, c) ? rawCached : null;
      const confirmedStep = resolveConfirmedStepCount(c);
      const stepCnt = confirmedStep > 0 ? confirmedStep : Math.max(0, Number(validCached?.stepCount) || 0);
      const liveUpd = Number(c.updatedAt) || 0;
      const computedTurnSig = stepCnt > 0
        ? `s${stepCnt}`
        : (liveUpd > 0 ? `u${Math.floor(liveUpd)}` : (validCached?.turnSig || ''));
      const turnSig = String(c.turnSig || computedTurnSig || '');
      const out = { ...c };
      if (stepCnt > 0) out.stepCount = stepCnt;
      if (turnSig) out.turnSig = turnSig;
      if (allowPreview) {
        const replyPrev = c.lastReplyPreview || validCached?.lastReplyPreview || '';
        const waitPrev = c.waitingSummary || validCached?.waitingSummary || '';
        if (replyPrev) out.lastReplyPreview = replyPrev;
        else delete out.lastReplyPreview;
        if (waitPrev) out.waitingSummary = waitPrev;
        else delete out.waitingSummary;
        const turnKeyNow = `${c.id}::${Math.max(0, Number(c.stepCount) || 0)}::${Math.floor(Number(c.updatedAt) || 0)}`;
        if (!replyPrev && !waitPrev && pendingSet.has(c.id) && (convNotifyInflightMap.has(turnKeyNow) || (timedOut && pendingHydrateKeys.has(c.id)))) {
          out._notifyHydrating = true;
        }
      } else {
        delete out.lastReplyPreview;
        delete out.replyPreview;
        delete out.waitingSummary;
        delete out.pendingSummary;
      }
      return out;
    });
  };

  const refreshPushStateFromCatalog = async (force = false) => {
    if (pushPollInFlight && !force) return lastCompletedUnreadCount;
    pushPollInFlight = true;
    try {
      let convList = null;
      let snapObj = null;
      if (typeof options.pollConversations === 'function') {
        convList = await options.pollConversations({ force });
      } else if (typeof options.fetchSnapshot === 'function') {
        snapObj = await options.fetchSnapshot({ bypassCache: force }).catch(() => null);
        if (snapObj && Array.isArray(snapObj.conversations)) convList = snapObj.conversations;
      } else {
        const enriched = await enrichSnapshotWithCatalog({ ok: true, conversations: [] }, {
          bypassCache: force,
          catalogStore: options.catalogStore
        }).catch(() => null);
        if (enriched && Array.isArray(enriched.conversations)) convList = enriched.conversations;
      }
      if (Array.isArray(convList)) {
        const hydrated = await hydrateConversationsForNotifications(convList, snapObj);
        const { completedUnreadCount } = webPushManager.observeCatalogItems(hydrated);
        lastCompletedUnreadCount = completedUnreadCount;
      }
    } catch {} finally {
      pushPollInFlight = false;
    }
    return lastCompletedUnreadCount;
  };

  const stopPushWatcher = () => {
    if (pushWatcherTimer) {
      clearInterval(pushWatcherTimer);
      pushWatcherTimer = null;
    }
  };

  const startPushWatcher = (intervalMs = 6000) => {
    stopPushWatcher();
    const stepMs = Math.max(50, Number(intervalMs) || 6000);
    let idleTickMod = 0;
    pushWatcherTimer = setInterval(() => {
      try {
        const info = webPushManager.getPublicInfo();
        if (!info.prefs?.enabled || info.subscriptionCount <= 0) return;
      } catch {
        return;
      }
      const clientIdleMs = lastClientActivityAt > 0 ? (Date.now() - lastClientActivityAt) : Infinity;
      if (stepMs >= 1000 && clientIdleMs > 60000) {
        const shouldSkip = (idleTickMod % 3) !== 0;
        idleTickMod = (idleTickMod + 1) % 3;
        if (shouldSkip) return;
      } else {
        idleTickMod = 0;
      }
      void refreshPushStateFromCatalog(false);
    }, stepMs);
    if (typeof pushWatcherTimer.unref === 'function') pushWatcherTimer.unref();
    return pushWatcherTimer;
  };

  let waitqConfigOverlay = (options.lockWaitQueueConfig && typeof options.lockWaitQueueConfig === 'object')
    ? { ...options.lockWaitQueueConfig }
    : null;
  const getEffectiveWaitqConfig = () => {
    const baseCfg = waitqConfigOverlay !== null
      ? waitqConfigOverlay
      : (getActiveConfig().lockWaitQueue || {});
    const envObj = options.lockWaitQueueEnv !== undefined
      ? options.lockWaitQueueEnv
      : (waitqConfigOverlay !== null ? {} : process.env);
    return sanitizeLockWaitQueueConfig(baseCfg, envObj);
  };
  const fetchWaitqConversationCatalog = async () => {
    try {
      if (typeof options.pollConversations === 'function') {
        const convList = await options.pollConversations({ force: false });
        return { convList: Array.isArray(convList) ? convList : null, projects: [] };
      }
      if (typeof options.fetchSnapshot === 'function') {
        const snapObj = await options.fetchSnapshot({ bypassCache: false }).catch(() => null);
        return {
          convList: Array.isArray(snapObj?.conversations) ? snapObj.conversations : null,
          projects: Array.isArray(snapObj?.projects) ? snapObj.projects : []
        };
      }
      const enriched = await enrichSnapshotWithCatalog({ ok: true, conversations: [] }, {
        bypassCache: false,
        catalogStore: options.catalogStore
      }).catch(() => null);
      return {
        convList: Array.isArray(enriched?.conversations) ? enriched.conversations : null,
        projects: Array.isArray(enriched?.projects) ? enriched.projects : []
      };
    } catch {
      return { convList: null, projects: [] };
    }
  };
  const resolveWaitqConversationBusy = async (sessionId) => {
    if (typeof options.isConversationBusy === 'function') {
      return await options.isConversationBusy(sessionId);
    }
    const sid = String(sessionId || '').trim();
    if (!sid) return 'unknown';
    const { convList } = await fetchWaitqConversationCatalog();
    if (!Array.isArray(convList)) return 'unknown';
    const hit = convList.find((c) => c && c.id === sid);
    if (!hit) return 'unknown';
    if (hit.status === 'running') return 'running';
    if (hit.status === 'waiting') return 'waiting';
    if (hit.status === 'idle') return 'idle';
    return 'unknown';
  };
  const collectWaitqNormalizedRepoRoots = (rawPaths) => {
    const roots = new Set();
    for (const rawP of Array.isArray(rawPaths) ? rawPaths : []) {
      const clean = normalizeLocalFileUriToPath(rawP);
      if (!clean) continue;
      let abs = clean;
      try { abs = path.resolve(clean); } catch {}
      roots.add(abs);
      try {
        const real = fs.realpathSync(abs);
        if (real) roots.add(real);
      } catch {}
      const common = resolveGitCommonRepoRoot(abs);
      if (common) {
        roots.add(common);
        try {
          const commonReal = fs.realpathSync(common);
          if (commonReal) roots.add(commonReal);
        } catch {}
      }
    }
    return roots;
  };
  const resolveWaitqPeerBlocked = async (item) => {
    if (typeof options.hasActivePeerConversation === 'function') {
      return await options.hasActivePeerConversation(item);
    }
    const sid = String(item?.sessionId || '').trim();
    if (!sid) return false;
    const { convList, projects } = await fetchWaitqConversationCatalog();
    if (!Array.isArray(convList) || !convList.length) return false;
    const runningPeers = convList.filter(
      (c) => c && c.id && c.id !== sid && c.parentId !== sid && !c.isSideQuestion && !c.isSubagent && c.status === 'running'
    );
    if (!runningPeers.length) return false;

    const projPathsById = new Map();
    for (const p of Array.isArray(projects) ? projects : []) {
      if (!p || !p.id) continue;
      const pid = String(p.id).trim();
      const arr = [];
      if (Array.isArray(p.workspacePaths)) arr.push(...p.workspacePaths);
      if (p.path) arr.push(p.path);
      if (p.workspacePath) arr.push(p.workspacePath);
      if (arr.length) projPathsById.set(pid, arr);
    }

    const targetConv = convList.find((c) => c && c.id === sid) || null;
    const targetPid = (targetConv && !isSyntheticProjectId(targetConv.projectId))
      ? String(targetConv.projectId || '').trim()
      : '';
    if (targetPid) {
      for (const peer of runningPeers) {
        const peerPid = (!isSyntheticProjectId(peer.projectId)) ? String(peer.projectId || '').trim() : '';
        if (peerPid && targetPid === peerPid) {
          return { busy: true, peerId: peer.id, peerTitle: peer.title || '' };
        }
      }
    }

    const targetRawPaths = [];
    if (item?.repo) targetRawPaths.push(item.repo);
    if (Array.isArray(targetConv?.workspacePaths)) targetRawPaths.push(...targetConv.workspacePaths);
    if (targetPid && projPathsById.has(targetPid)) targetRawPaths.push(...projPathsById.get(targetPid));
    if (!targetRawPaths.length) {
      try {
        const scoped = await resolveScopedWorkspaceRootsForRequest(sid, targetPid, '');
        if (Array.isArray(scoped?.scopedRoots)) targetRawPaths.push(...scoped.scopedRoots);
      } catch {}
    }
    const targetRoots = collectWaitqNormalizedRepoRoots(targetRawPaths);
    if (!targetRoots.size) return false;

    for (const peer of runningPeers) {
      const peerPid = (!isSyntheticProjectId(peer.projectId)) ? String(peer.projectId || '').trim() : '';
      const peerRawPaths = [];
      if (Array.isArray(peer.workspacePaths)) peerRawPaths.push(...peer.workspacePaths);
      if (peerPid && projPathsById.has(peerPid)) peerRawPaths.push(...projPathsById.get(peerPid));
      if (!peerRawPaths.length) {
        try {
          const pScoped = await resolveScopedWorkspaceRootsForRequest(peer.id, peerPid, '');
          if (Array.isArray(pScoped?.scopedRoots)) peerRawPaths.push(...pScoped.scopedRoots);
        } catch {}
      }
      const peerRoots = collectWaitqNormalizedRepoRoots(peerRawPaths);
      for (const r of peerRoots) {
        if (targetRoots.has(r)) {
          return { busy: true, peerId: peer.id, peerTitle: peer.title || '' };
        }
      }
    }
    return false;
  };
  const inspectWaitqDispatchedOutcome = async (item, ctx) => {
    if (typeof options.inspectDispatchedOutcome === 'function') {
      return await options.inspectDispatchedOutcome(item, ctx);
    }
    const sid = String(item?.sessionId || '').trim();
    if (!sid) return { conflict: false, pending: true, mentionedProject: '', reason: 'missing_session' };
    const page = await historyManager.getMessagesPage({ sessionId: sid, limit: 20, bypassCache: true }).catch(() => null);
    if (!page || page.ok === false || !Array.isArray(page.messages)) {
      return { conflict: false, pending: true, mentionedProject: '', reason: 'messages_unavailable' };
    }
    const msgs = page.messages;
    const dispatchTag = String(item?.dispatchTag || ctx?.dispatchTag || '').trim();
    const dispatchedMs = Date.parse(item?.dispatchedAt || ctx?.dispatchedAt || '');
    const extractMsgMs = (m) => {
      if (!m || typeof m !== 'object') return NaN;
      const raw = m.timestamp ?? m.createdAt ?? m.ts;
      if (raw === undefined || raw === null || raw === '') return NaN;
      if (typeof raw === 'number' && Number.isFinite(raw)) return raw < 1e12 ? raw * 1000 : raw;
      const parsed = Date.parse(String(raw));
      return Number.isFinite(parsed) ? parsed : NaN;
    };

    let resumeIdx = -1;
    if (dispatchTag) {
      for (let i = msgs.length - 1; i >= 0; i--) {
        const m = msgs[i];
        if (m && m.role === 'user' && String(m.text || '').includes(dispatchTag)) {
          resumeIdx = i;
          break;
        }
      }
    }
    if (resumeIdx < 0) {
      for (let i = msgs.length - 1; i >= 0; i--) {
        const m = msgs[i];
        if (!m || m.role !== 'user') continue;
        const txt = String(m.text || '');
        if (!txt.includes('[自动续跑]')) continue;
        const tagMatch = txt.match(/\[批次:([^\]]+)\]/);
        if (dispatchTag) {
          if (tagMatch && tagMatch[1] !== dispatchTag) continue;
          const mMs = extractMsgMs(m);
          if (!Number.isFinite(mMs) || !Number.isFinite(dispatchedMs) || mMs < dispatchedMs - 2000) continue;
        } else {
          const mMs = extractMsgMs(m);
          if (Number.isFinite(mMs) && Number.isFinite(dispatchedMs) && mMs < dispatchedMs - 2000) continue;
        }
        resumeIdx = i;
        break;
      }
    }
    if (resumeIdx < 0) {
      return { conflict: false, pending: true, mentionedProject: '', reason: 'awaiting_dispatch_prompt' };
    }

    const assistantText = msgs
      .slice(resumeIdx + 1)
      .filter((m) => {
        if (!m || m.role !== 'assistant') return false;
        const mMs = extractMsgMs(m);
        if (Number.isFinite(mMs) && Number.isFinite(dispatchedMs) && mMs < dispatchedMs - 2000) return false;
        return true;
      })
      .map((m) => String(m.text || '').trim())
      .filter(Boolean)
      .join('\n');
    if (!assistantText) {
      return { conflict: false, pending: true, mentionedProject: '', reason: 'awaiting_assistant_reply' };
    }
    const res = detectLockConflictInReply(assistantText, ctx?.lockedProjectIds || []);
    return { ...res, pending: false };
  };
  const lockWaitQueueController = options.lockWaitQueueController || createLockWaitQueueController({
    getConfig: getEffectiveWaitqConfig,
    isConversationBusy: resolveWaitqConversationBusy,
    hasActivePeerConversation: resolveWaitqPeerBlocked,
    inspectDispatchedOutcome: inspectWaitqDispatchedOutcome,
    resumeConversation: async (conversationId, text) => await resumeRemoteConversation(conversationId, text, {
      ...(options.localApiConnect ? { localApiConnect: options.localApiConnect } : {}),
      ...(typeof options.callLanguageServer === 'function' ? { callLanguageServer: options.callLanguageServer } : {}),
      historyManager
    }),
    onDispatched: async (item) => {
      try {
        const info = typeof webPushManager?.getPublicInfo === 'function' ? webPushManager.getPublicInfo() : null;
        if (!info || info.prefs?.enabled === false || Number(info.subscriptionCount || 0) <= 0) return;
        const proj = String(item?.project || '项目').trim();
        const title = String(item?.title || '').trim();
        await webPushManager.broadcast({
          type: 'waitq-resumed',
          title: '项目锁已释放 · 自动续跑',
          body: title ? `${proj} · ${title}` : `${proj} 已自动接力续跑`,
          tag: `ag-waitq-${item?.id || proj}`,
          url: '/',
          ts: Date.now()
        });
      } catch {}
    }
  });
  const startLockWaitQueueWatcher = () => lockWaitQueueController.start();
  const stopLockWaitQueueWatcher = () => lockWaitQueueController.stop();

  const resolveSidebarOrgStateDir = () => (
    options.stateDir || options.configDir || getStateDir()
  );

  const resolveNormStateDir = () => normalizeDraftStateDir(resolveSidebarOrgStateDir());

  if (activeConfig?.token) {
    try {
      purgeMismatchedPersistedDraftSessions(resolveSidebarOrgStateDir(), activeConfig.token);
    } catch {}
  }

  const resolveCatalogStateOpts = (baseOpts = options.catalogOptions) => {
    const merged = (baseOpts && typeof baseOpts === 'object') ? { ...baseOpts } : {};
    if (!merged.stateDir && !merged.dataDir) {
      merged.stateDir = resolveSidebarOrgStateDir();
    }
    return merged;
  };

  const resolveClientSession = (cid, activeToken) => (
    cid ? getOrCreateClientSession(cid, activeToken || getActiveConfig()?.token || '', Date.now(), { stateDir: resolveSidebarOrgStateDir() }) : null
  );

  const syncPersistedDraftState = (sess, activeToken) => {
    if (!sess || !sess.clientId) return;
    try {
      persistClientDraftSession(sess, activeToken || getActiveConfig()?.token || '', { stateDir: resolveSidebarOrgStateDir() });
    } catch {}
  };

  const readRemoteExtendedUiPrefs = () => {
    const orgStateDir = resolveSidebarOrgStateDir();
    if (typeof options.getRemoteSettings === 'function') {
      const custom = options.getRemoteSettings() || {};
      const ui = (custom.uiPreferences && typeof custom.uiPreferences === 'object') ? custom.uiPreferences : custom;
      const cleanCustom = Array.isArray(ui.quickPrompts) ? sanitizeRemoteQuickPromptsList(ui.quickPrompts) : null;
      const orgFlags = resolveSidebarOrgFlags(ui, orgStateDir);
      return {
        longFold: ui.longFold !== false,
        showApiReferenceCost: ui.showApiReferenceCost !== false,
        transcriptSearch: ui.transcriptSearch !== false,
        autoCompact: ui.autoCompact !== false,
        autoAccept: ui.autoAccept === true,
        quickAutoSendBuiltin: ui.quickAutoSendBuiltin !== false,
        quickPool: sanitizeRemoteQuickPool(ui.quickPool),
        customQuickPrompts: (Array.isArray(cleanCustom) && cleanCustom.length > 0) ? cleanCustom : null,
        newChatModelPolicy: normalizeNewChatModelPolicy(ui.newChatModelPolicy),
        newChatDefaultModel: sanitizeNewChatDefaultModel(ui.newChatDefaultModel),
        enableProjectGroups: orgFlags.enableProjectGroups,
        enableConversationFolders: orgFlags.enableConversationFolders
      };
    }
    const basePrefs = resolveCachedRemoteExtendedPrefs();
    if (options.stateDir || options.configDir) {
      let rawUi = {};
      try {
        const collector = require('../../../meter-collector');
        rawUi = collector?.getPluginSettings?.({ agDir: orgStateDir })?.uiPreferences || {};
      } catch {}
      const orgFlags = resolveSidebarOrgFlags(rawUi, orgStateDir);
      return {
        ...basePrefs,
        newChatModelPolicy: normalizeNewChatModelPolicy(rawUi.newChatModelPolicy),
        newChatDefaultModel: sanitizeNewChatDefaultModel(rawUi.newChatDefaultModel),
        enableProjectGroups: orgFlags.enableProjectGroups,
        enableConversationFolders: orgFlags.enableConversationFolders
      };
    }
    return basePrefs;
  };

  const resolveEffectivePresetFallbackModel = (uiPrefs) => (
    uiPrefs?.newChatModelPolicy === 'preset'
      ? sanitizeNewChatDefaultModel(uiPrefs?.newChatDefaultModel)
      : null
  );

  const recordLastConvModelFromSnapshot = (sess, snapObj) => {
    if (!sess || !snapObj || snapObj.ok === false || snapObj.isNewConversation || snapObj.sessionId === '__new__') return;
    const extracted = extractModelSelectionFromSnapshot(snapObj);
    if (extracted) {
      sess.lastConvModelSelection = extracted;
    }
  };

  const enrichSnapshotPayload = (snap, config, activeTunnelUrl, clientId = '', fallbackUsageSummary = null) => {
    if (!snap || snap.ok === false) return snap;
    const snapInfo = collectFusedEndpointDescriptor(config.port, activeTunnelUrl ? {
      enabled: Boolean(config.tunnelEnabled),
      state: 'running',
      publicUrl: activeTunnelUrl,
      mode: config.tunnelMode
    } : null, config.enabledChannels, {
      readOnly: true,
      tailscaleCustomHost: config.tailscaleCustomHost
    });
    const activeConvId = snap.activeConversationId || snap.sessionId || '';
    const rawConvList = Array.isArray(snap.conversations) ? snap.conversations : [];
    const convListForPush = rawConvList.filter((c) => !(c && c._notifyHydrating));
    const { completedUnreadCount } = convListForPush.length < rawConvList.length
      ? {
          completedUnreadCount: computeCompletedUnreadCount(rawConvList),
          ...(convListForPush.length > 0 ? webPushManager.observeCatalogItems(convListForPush, Date.now(), { skipMissingPrune: true }) : {})
        }
      : webPushManager.observeCatalogItems(rawConvList);
    const cleanConvList = rawConvList.map((c) => {
      if (!c || !c._notifyHydrating) return c;
      const copy = { ...c };
      delete copy._notifyHydrating;
      return copy;
    });
    lastCompletedUnreadCount = completedUnreadCount;
    const pushPubInfo = typeof webPushManager?.getPublicInfo === 'function' ? webPushManager.getPublicInfo() : null;
    const remoteUiPrefs = readRemoteExtendedUiPrefs();
    const resolvedQuickPrompts = Array.isArray(snap.quickPrompts)
      ? snap.quickPrompts
      : (typeof options.getRemoteSettings === 'function'
          ? buildRemoteQuickPrompts({
              quickPrompts: remoteUiPrefs.customQuickPrompts,
              quickPool: remoteUiPrefs.quickPool,
              quickAutoSendBuiltin: remoteUiPrefs.quickAutoSendBuiltin
            })
          : resolveCachedRemoteQuickPrompts());
    const out = {
      ...snap,
      ...(Array.isArray(snap.conversations) ? { conversations: cleanConvList } : {}),
      activeConversationId: activeConvId,
      completedUnreadCount,
      hosts: snapInfo.hosts,
      endpoints: snapInfo.endpoints,
      enabledChannels: config.enabledChannels,
      displayConfig: sanitizeRemoteDisplayConfig(config.remoteDisplay),
      longFold: typeof snap.longFold === 'boolean' ? snap.longFold : remoteUiPrefs.longFold,
      showApiReferenceCost: typeof snap.showApiReferenceCost === 'boolean' ? snap.showApiReferenceCost : Boolean(remoteUiPrefs.showApiReferenceCost),
      transcriptSearch: typeof snap.transcriptSearch === 'boolean' ? snap.transcriptSearch : remoteUiPrefs.transcriptSearch,
      autoCompact: typeof snap.autoCompact === 'boolean' ? snap.autoCompact : remoteUiPrefs.autoCompact,
      autoAccept: typeof snap.autoAccept === 'boolean' ? snap.autoAccept : remoteUiPrefs.autoAccept,
      quickAutoSendBuiltin: typeof snap.quickAutoSendBuiltin === 'boolean' ? snap.quickAutoSendBuiltin : remoteUiPrefs.quickAutoSendBuiltin,
      quickPool: (snap.quickPool && typeof snap.quickPool === 'object') ? sanitizeRemoteQuickPool(snap.quickPool) : remoteUiPrefs.quickPool,
      quickPrompts: resolvedQuickPrompts,
      newChatModelPolicy: normalizeNewChatModelPolicy(snap.newChatModelPolicy ?? remoteUiPrefs.newChatModelPolicy),
      newChatDefaultModel: snap.newChatDefaultModel !== undefined
        ? sanitizeNewChatDefaultModel(snap.newChatDefaultModel)
        : sanitizeNewChatDefaultModel(remoteUiPrefs.newChatDefaultModel),
      enableProjectGroups: typeof snap.enableProjectGroups === 'boolean' ? snap.enableProjectGroups : Boolean(remoteUiPrefs.enableProjectGroups),
      enableConversationFolders: typeof snap.enableConversationFolders === 'boolean' ? snap.enableConversationFolders : Boolean(remoteUiPrefs.enableConversationFolders),
      ...((typeof snap.enableProjectGroups === 'boolean' ? snap.enableProjectGroups : Boolean(remoteUiPrefs.enableProjectGroups))
        ? { projectGroupsData: readProjectGroups(resolveSidebarOrgStateDir()) }
        : {}),
      ...((typeof snap.enableConversationFolders === 'boolean' ? snap.enableConversationFolders : Boolean(remoteUiPrefs.enableConversationFolders))
        ? { conversationFoldersData: readConversationFolders(resolveSidebarOrgStateDir()) }
        : {}),
      ...(pushPubInfo?.prefs ? { pushPrefs: pushPubInfo.prefs } : {}),
      waitQueueSummary: (() => {
        try {
          const wSum = lockWaitQueueController.getSummary();
          return {
            configured: Boolean(wSum?.configured),
            enabled: Boolean(wSum?.enabled),
            paused: Boolean(wSum?.paused),
            waitingCount: Number(wSum?.waitingCount || 0),
            knownProjects: Array.isArray(wSum?.knownProjects) ? wSum.knownProjects : []
          };
        } catch {
          return { configured: false, enabled: false, paused: false, waitingCount: 0 };
        }
      })()
    };
    if (clientId) out.clientId = clientId;
    if (!out.usageSummary && fallbackUsageSummary) {
      out.usageSummary = fallbackUsageSummary;
    }
    return out;
  };

  const getActiveConfig = () => {
    try {
      const cfgPath = getRemoteConfigPath();
      const mtime = fs.statSync(cfgPath).mtimeMs;
      if (mtime !== lastMtimeMs) {
        lastMtimeMs = mtime;
        activeConfig = loadOrCreateRemoteConfig();
      }
    } catch {}
    return activeConfig;
  };

  // 按客户端 IP 统计不同错误 Token 摘要（60 秒窗口内出现 12 个不同错误口令触发限流 429；空口令返回 401 但不计入暴力破解）
  const failedAuthMap = new Map();
  const recentAuthFailures = [];
  const RATE_LIMIT_WINDOW_MS = 60000;
  const RATE_LIMIT_MAX_FAILS = 12;
  const AUTH_DIAG_MAX_ENTRIES = 20;

  const hashAuthDiagValue = (val, hexLen = 8) => (
    crypto.createHash('sha256').update(String(val || '')).digest('hex').slice(0, hexLen)
  );

  const recordAuthDiagEvent = ({ kind, req, pathname, channel, clientKey, token, distinctInvalidCount }) => {
    recentAuthFailures.push({
      ts: new Date().toISOString(),
      kind: String(kind || 'unknown'),
      method: String(req?.method || 'GET').toUpperCase(),
      pathname: String(pathname || '/').slice(0, 120),
      channel: String(channel || 'unknown'),
      clientKeyHash: hashAuthDiagValue(clientKey, 8),
      tokenHash: token ? hashAuthDiagValue(token, 8) : '',
      distinctInvalidCount: Number(distinctInvalidCount) || 0
    });
    if (recentAuthFailures.length > AUTH_DIAG_MAX_ENTRIES) {
      recentAuthFailures.splice(0, recentAuthFailures.length - AUTH_DIAG_MAX_ENTRIES);
    }
  };

  const getRateLimitInfo = (clientKey) => {
    const rec = failedAuthMap.get(clientKey);
    if (!rec) return { limited: false, retryAfterSec: 0, distinctInvalidCount: 0 };
    const elapsed = Date.now() - rec.windowStart;
    if (elapsed > RATE_LIMIT_WINDOW_MS) {
      failedAuthMap.delete(clientKey);
      return { limited: false, retryAfterSec: 0, distinctInvalidCount: 0 };
    }
    const distinctInvalidCount = rec.distinctTokens.size;
    const limited = distinctInvalidCount >= RATE_LIMIT_MAX_FAILS;
    const retryAfterSec = limited ? Math.max(1, Math.ceil((RATE_LIMIT_WINDOW_MS - elapsed) / 1000)) : 0;
    return { limited, retryAfterSec, distinctInvalidCount };
  };

  const recordAuthFailure = (clientKey, invalidToken) => {
    const cleanToken = String(invalidToken || '').trim();
    if (!cleanToken) {
      const existing = getRateLimitInfo(clientKey);
      return existing.distinctInvalidCount;
    }
    const now = Date.now();
    if (failedAuthMap.size > 512) {
      for (const [k, v] of failedAuthMap.entries()) {
        if (now - v.windowStart > RATE_LIMIT_WINDOW_MS) failedAuthMap.delete(k);
      }
      if (failedAuthMap.size > 512) {
        const oldestKey = failedAuthMap.keys().next().value;
        if (oldestKey !== undefined) failedAuthMap.delete(oldestKey);
      }
    }
    const tokenDigest = hashAuthDiagValue(cleanToken, 16);
    const prev = failedAuthMap.get(clientKey);
    if (!prev || now - prev.windowStart > RATE_LIMIT_WINDOW_MS) {
      const set = new Set([tokenDigest]);
      failedAuthMap.set(clientKey, { windowStart: now, distinctTokens: set, totalFails: 1 });
      return set.size;
    }
    prev.totalFails += 1;
    if (prev.distinctTokens.size < RATE_LIMIT_MAX_FAILS + 8) {
      prev.distinctTokens.add(tokenDigest);
    }
    return prev.distinctTokens.size;
  };

  const buildRateLimitedHtml = (retryAfterSec) => {
    const sec = Math.max(1, Math.min(300, Math.round(Number(retryAfterSec) || 60)));
    return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
  <meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="theme-color" content="#09090b">
  <title>Antigravity 远程暂时限流</title>
  <script>
  (function(){
    var docEl = document.documentElement;
    var saved = '';
    try { saved = localStorage.getItem('ag_remote_theme') || ''; } catch (e) {}
    var mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: light)') : null;
    function resolveTheme() {
      if (saved === 'light' || saved === 'dark') return saved;
      return (mq && mq.matches) ? 'light' : 'dark';
    }
    function syncTopTheme(theme, withProbe) {
      var isLight = theme === 'light';
      var bg = isLight ? '#f8fafc' : '#09090b';
      docEl.dataset.theme = theme;
      docEl.style.colorScheme = theme;
      var boot = document.getElementById('boot-bg-style');
      if (!boot) {
        boot = document.createElement('style');
        boot.id = 'boot-bg-style';
        document.head.appendChild(boot);
      }
      boot.textContent = 'html,body{background:' + bg + '!important;}';
      var meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', bg);
      if (withProbe && document.body) {
        var probe = document.createElement('div');
        probe.style.cssText = 'position:fixed;top:0;left:0;right:0;height:12px;z-index:2147483647;pointer-events:none;background:' + bg + ';';
        document.body.appendChild(probe);
        requestAnimationFrame(function(){ requestAnimationFrame(function(){ if (probe.parentNode) probe.parentNode.removeChild(probe); }); });
      }
    }
    var isStandalone = Boolean(
      window.navigator.standalone === true ||
      (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches)
    );
    var isAppleTouch = /iPhone|iPad|iPod/i.test(navigator.userAgent || '') ||
      (navigator.platform === 'MacIntel' && Number(navigator.maxTouchPoints || 0) > 1);
    if (isStandalone && isAppleTouch) docEl.classList.add('apple-standalone');
    syncTopTheme(resolveTheme(), false);
    if (mq && typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', function(){
        if (saved !== 'light' && saved !== 'dark') syncTopTheme(resolveTheme(), true);
      });
    }
  })();
  </script>
  <style>
    :root{
      color-scheme:dark;
      --rl-bg:#09090b;--rl-card:#18181b;--rl-card-border:rgba(255,255,255,.12);
      --rl-text:#f4f4f5;--rl-muted:#a1a1aa;--rl-subcard:rgba(255,255,255,.04);
      --rl-accent:#a78bfa;--rl-accent-bg:rgba(167,139,250,.14);--rl-accent-border:rgba(167,139,250,.34);
      --rl-accent-btn-text:#0f0b1f;--rl-shadow:0 20px 56px rgba(0,0,0,.45);
      --ease-out:cubic-bezier(.22,1,.36,1)
    }
    html[data-theme="light"]{
      color-scheme:light;
      --rl-bg:#f8fafc;--rl-card:#ffffff;--rl-card-border:rgba(15,23,42,.12);
      --rl-text:#18181b;--rl-muted:#52525b;--rl-subcard:#f1f5f9;
      --rl-accent:#7c3aed;--rl-accent-bg:rgba(124,58,237,.10);--rl-accent-border:rgba(124,58,237,.28);
      --rl-accent-btn-text:#ffffff;--rl-shadow:0 12px 32px rgba(15,23,42,.08)
    }
    *{box-sizing:border-box;-webkit-tap-highlight-color:transparent}
    html{height:100dvh;overflow:hidden;overscroll-behavior:none;background:var(--rl-bg)}
    body{
      position:fixed;inset:0;margin:0;overflow:hidden;overscroll-behavior:none;
      background:var(--rl-bg);color:var(--rl-text);
      font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","PingFang SC",sans-serif;line-height:1.55
    }
    .ios-top-shield{
      position:fixed;top:0;left:0;right:0;height:0;z-index:15;pointer-events:none;background:var(--rl-bg)
    }
    @media (display-mode: standalone){.ios-top-shield{height:max(env(safe-area-inset-top,0px),12px)}}
    html.apple-standalone .ios-top-shield{height:max(env(safe-area-inset-top,0px),12px)}
    .rl-scroll{
      position:relative;z-index:16;height:100%;overflow-y:auto;-webkit-overflow-scrolling:touch;
      display:flex;align-items:center;justify-content:center;
      padding:max(20px,env(safe-area-inset-top)) max(20px,env(safe-area-inset-right)) max(20px,env(safe-area-inset-bottom)) max(20px,env(safe-area-inset-left))
    }
    .card{
      max-width:430px;width:100%;padding:24px;border-radius:18px;background:var(--rl-card);
      border:1px solid var(--rl-card-border);box-shadow:var(--rl-shadow);
      animation:ag-rl-in .22s var(--ease-out)
    }
    @keyframes ag-rl-in{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:translateY(0)}}
    .head-row{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:14px}
    .icon-badge{
      width:42px;height:42px;border-radius:12px;display:inline-flex;align-items:center;justify-content:center;
      background:var(--rl-accent-bg);border:1px solid var(--rl-accent-border);color:var(--rl-accent)
    }
    .countdown-pill{
      display:inline-flex;align-items:center;gap:6px;padding:5px 11px;border-radius:999px;
      font-size:12.5px;font-weight:600;font-variant-numeric:tabular-nums;
      background:var(--rl-accent-bg);border:1px solid var(--rl-accent-border);color:var(--rl-accent)
    }
    h1{margin:0 0 8px;font-size:18px;font-weight:700;text-wrap:balance}
    p{margin:0 0 14px;color:var(--rl-muted);font-size:14px;text-wrap:pretty}
    .progress-track{
      width:100%;height:6px;border-radius:999px;background:var(--rl-subcard);
      border:1px solid var(--rl-card-border);overflow:hidden;margin-bottom:14px
    }
    .progress-fill{
      height:100%;width:100%;border-radius:999px;background:var(--rl-accent);
      transition:width .95s linear
    }
    .hint-box{
      padding:11px 12px;border-radius:10px;background:var(--rl-subcard);
      border:1px solid var(--rl-card-border);font-size:12.5px;color:var(--rl-muted);margin-bottom:14px
    }
    .hint-box code{
      display:inline-block;margin-top:4px;color:var(--rl-accent);
      font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12.5px
    }
    .actions{display:flex;gap:8px;flex-wrap:wrap}
    .btn{
      appearance:none;flex:1 1 130px;min-height:40px;padding:0 14px;border-radius:10px;
      font-size:13.5px;font-weight:600;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;gap:6px;
      transition:transform .12s var(--ease-out),opacity .15s ease,background-color .15s ease
    }
    .btn:active:not(:disabled){transform:scale(.975)}
    .btn:focus-visible{outline:2px solid var(--rl-accent);outline-offset:2px}
    .btn.primary{border:none;background:var(--rl-accent);color:var(--rl-accent-btn-text)}
    .btn.secondary{border:1px solid var(--rl-card-border);background:var(--rl-subcard);color:var(--rl-text)}
    .status{margin-top:10px;min-height:18px;font-size:12px;color:var(--rl-accent)}
    @media (prefers-reduced-motion:reduce){
      *,*::before,*::after{animation-duration:.01ms!important;transition-duration:.01ms!important}
    }
  </style>
</head>
<body>
  <div class="ios-top-shield" aria-hidden="true"></div>
  <main class="rl-scroll">
    <section class="card" role="alert" aria-live="polite">
      <div class="head-row">
        <div class="icon-badge" aria-hidden="true">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 14"/></svg>
        </div>
        <span class="countdown-pill" id="rl-pill">倒计时 ${sec} 秒</span>
      </div>
      <h1>配对口令暂时限流</h1>
      <p id="rl-desc">当前网络出口在短时间内出现了多次不同无效配对口令尝试。为保护设备安全，访问已临时暂停，将在 <strong id="rl-sec">${sec}</strong> 秒后自动重试。</p>
      <div class="progress-track" aria-hidden="true"><div class="progress-fill" id="rl-bar"></div></div>
      <div class="hint-box">
        <div>若刚重置过远程口令，可在电脑终端重新获取配对链接：</div>
        <code id="rl-cmd">ag-context-meter remote</code>
      </div>
      <div class="actions">
        <button id="btn-retry-now" class="btn primary" type="button">立即重试</button>
        <button id="btn-copy-cmd" class="btn secondary" type="button">复制终端命令</button>
      </div>
      <div id="rl-status" class="status" role="status" aria-live="polite"></div>
    </section>
  </main>
  <script>
  (function(){
    var total = ${sec};
    var remain = total;
    var secEl = document.getElementById('rl-sec');
    var pillEl = document.getElementById('rl-pill');
    var barEl = document.getElementById('rl-bar');
    var statusEl = document.getElementById('rl-status');
    var retryBtn = document.getElementById('btn-retry-now');
    var copyBtn = document.getElementById('btn-copy-cmd');
    var cmd = 'ag-context-meter remote';
    function render() {
      var s = Math.max(0, remain);
      if (secEl) secEl.textContent = String(s);
      if (pillEl) pillEl.textContent = s > 0 ? ('倒计时 ' + s + ' 秒') : '正在重试…';
      if (barEl) barEl.style.width = (total > 0 ? Math.max(0, Math.min(100, (s / total) * 100)) : 0) + '%';
    }
    render();
    var timer = setInterval(function(){
      remain -= 1;
      render();
      if (remain <= 0) {
        clearInterval(timer);
        if (statusEl) statusEl.textContent = '冷却窗口已结束，正在自动刷新…';
        location.reload();
      }
    }, 1000);
    if (retryBtn) {
      retryBtn.onclick = function(){
        clearInterval(timer);
        retryBtn.disabled = true;
        retryBtn.textContent = '正在重试…';
        if (statusEl) statusEl.textContent = '正在重新连接…';
        location.reload();
      };
    }
    if (copyBtn) {
      copyBtn.onclick = function(){
        if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
          navigator.clipboard.writeText(cmd).then(function(){
            if (statusEl) statusEl.textContent = '已复制命令，可粘贴到电脑终端运行';
          }, function(){
            if (statusEl) statusEl.textContent = '请长按上方命令手动复制';
          });
        } else {
          if (statusEl) statusEl.textContent = '请长按上方命令手动复制';
        }
      };
    }
  })();
  </script>
</body>
</html>`;
  };

  const cachedHtml = buildMobileAppHtml();
  let cachedHtmlGzip = null;
  try {
    cachedHtmlGzip = zlib.gzipSync(Buffer.from(cachedHtml, 'utf8'), { level: 1 });
  } catch {
    cachedHtmlGzip = null;
  }
  const cachedIcon = buildMobileIconSvg();
  const cachedManifest = buildManifestJson();
  const cachedSw = buildServiceWorkerJs();
  const cached401 = buildUnauthorizedHtml();

  function mergeVaryHeader(existingVary, token) {
    const parts = String(existingVary || '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (!parts.some((p) => p.toLowerCase() === token.toLowerCase())) {
      parts.push(token);
    }
    return parts.join(', ');
  }

  function sendPayload(req, res, statusCode, headers, bodyStr) {
    const raw = typeof bodyStr === 'string' ? bodyStr : String(bodyStr || '');
    const baseHeaders = headers && typeof headers === 'object' ? { ...headers } : {};
    if (acceptsGzipEncoding(req?.headers?.['accept-encoding']) && Buffer.byteLength(raw, 'utf8') >= 1024) {
      try {
        const gz = (raw === cachedHtml && cachedHtmlGzip) ? cachedHtmlGzip : zlib.gzipSync(Buffer.from(raw, 'utf8'), { level: 1 });
        const existingVaryKey = Object.keys(baseHeaders).find((k) => k.toLowerCase() === 'vary');
        const resVary = typeof res?.getHeader === 'function' ? res.getHeader('Vary') : '';
        const combinedVary = [
          Array.isArray(resVary) ? resVary.join(', ') : String(resVary || ''),
          existingVaryKey ? String(baseHeaders[existingVaryKey] || '') : ''
        ].filter(Boolean).join(', ');
        const mergedVary = mergeVaryHeader(combinedVary, 'Accept-Encoding');
        if (existingVaryKey && existingVaryKey !== 'Vary') delete baseHeaders[existingVaryKey];
        res.writeHead(statusCode, { ...baseHeaders, 'Content-Encoding': 'gzip', Vary: mergedVary });
        res.end(gz);
        return;
      } catch {
        // gzip 压缩异常时安全回退为未压缩明文响应
      }
    }
    res.writeHead(statusCode, baseHeaders);
    res.end(raw);
  }

  async function resolveScopedWorkspaceRootsForRequest(reqConvId, reqProjId, rawDir = '') {
    const mediaOpts = options.mediaOptions || {};
    const cleanConvId = String(reqConvId || '').trim();
    const cleanProjId = String(reqProjId || '').trim();
    const hasScopeContext = Boolean(cleanConvId || cleanProjId);
    if (!hasScopeContext) {
      return { hasScopeContext: false, scopedRoots: [], resolvedAuthoritative: false };
    }
    const realRoots = resolveMediaAllowedRoots(mediaOpts);
    const cfgDir = String(mediaOpts.configDir || options.catalogOptions?.configDir || '').trim();
    const { metaMap: projectsMeta } = loadProjectsMetaFromDisk({ configDir: cfgDir });
    const scopedRoots = [];
    const pushScopedRoot = (rawCandidate) => {
      const clean = normalizeLocalFileUriToPath(rawCandidate);
      if (!clean || !path.isAbsolute(clean)) return;
      try {
        const rp = fs.realpathSync(clean);
        if (!realRoots.some((r) => rp === r || rp.startsWith(r + path.sep))) return;
        if (SENSITIVE_MEDIA_DIR_RE.test(rp) || isSensitiveHostPath(rp, mediaOpts)) return;
        if (fs.statSync(rp).isDirectory() && !scopedRoots.includes(rp)) {
          scopedRoots.push(rp);
        }
      } catch {}
    };

    let resolvedAuthoritative = false;
    const isExistingConvReq = Boolean(cleanConvId && cleanConvId !== '__new__' && cleanConvId !== 'new');
    if (isExistingConvReq) {
      if (typeof options.resolveConversationProjectDirs === 'function') {
        const customDirs = await Promise.resolve().then(() => options.resolveConversationProjectDirs(cleanConvId)).catch(() => null);
        if (Array.isArray(customDirs)) {
          customDirs.forEach(pushScopedRoot);
          resolvedAuthoritative = true;
        }
      }
      if (!resolvedAuthoritative) {
        const allTraj = await Promise.resolve().then(() => callLsRpc('GetAllCascadeTrajectories', {}, 2500)).catch(() => null);
        const validAllTraj = Boolean(
          allTraj &&
          typeof allTraj === 'object' &&
          !Array.isArray(allTraj) &&
          allTraj.ok !== false &&
          !allTraj.error &&
          allTraj.failed !== true
        );
        const summaries = validAllTraj ? (allTraj.trajectorySummaries || allTraj.trajectories || null) : null;
        const summary = summaries && typeof summaries === 'object' ? summaries[cleanConvId] : null;
        if (summary && typeof summary === 'object') {
          const rawTrajPid = String(summary?.trajectoryMetadata?.projectId || '').trim();
          const trajPid = !isSyntheticProjectId(rawTrajPid) ? rawTrajPid : '';
          if (trajPid === 'outside-of-project' || trajPid === 'standalone') {
            extractTrajectoryWorkspacePaths(summary).forEach(pushScopedRoot);
          } else if (trajPid) {
            const pMeta = projectsMeta.get(trajPid);
            if (Array.isArray(pMeta?.workspacePaths)) pMeta.workspacePaths.forEach(pushScopedRoot);
            if (!scopedRoots.length) extractTrajectoryWorkspacePaths(summary).forEach(pushScopedRoot);
          } else {
            const wsPid = matchWorkspaceToProjectId(summary, projectsMeta, mediaOpts);
            if (wsPid && projectsMeta.has(wsPid)) {
              projectsMeta.get(wsPid).workspacePaths.forEach(pushScopedRoot);
            }
            if (!scopedRoots.length) {
              extractTrajectoryWorkspacePaths(summary).forEach(pushScopedRoot);
            }
          }
          resolvedAuthoritative = true;
        }
      }
      if (!resolvedAuthoritative) {
        const activeCatStore = options.catalogStore || defaultCatalogStore;
        const catPage = activeCatStore.listConversations({ ...(options.catalogOptions || {}), limit: 0 });
        const matchedCat = Array.isArray(catPage?.conversations)
          ? catPage.conversations.find((c) => c && c.id === cleanConvId)
          : null;
        if (matchedCat) {
          const catPid = String(matchedCat.projectId || '').trim();
          if (catPid && catPid !== 'ungrouped' && catPid !== 'outside-of-project' && catPid !== 'standalone' && !isSyntheticProjectId(catPid)) {
            const pMeta = projectsMeta.get(catPid);
            if (Array.isArray(pMeta?.workspacePaths)) pMeta.workspacePaths.forEach(pushScopedRoot);
          }
          resolvedAuthoritative = true;
        }
      }
    }

    if (!isExistingConvReq && !resolvedAuthoritative) {
      if (cleanProjId === 'ungrouped' || cleanProjId === 'outside-of-project' || cleanProjId === 'standalone' || cleanProjId === 'default' || isSyntheticProjectId(cleanProjId)) {
        if (cleanProjId || projectsMeta.size > 0 || !rawDir) {
          resolvedAuthoritative = true;
        }
      } else if (cleanProjId) {
        if (typeof options.resolveProjectWorkspaceDirs === 'function') {
          const customProjDirs = await Promise.resolve().then(() => options.resolveProjectWorkspaceDirs(cleanProjId)).catch(() => null);
          if (Array.isArray(customProjDirs)) {
            customProjDirs.forEach(pushScopedRoot);
            resolvedAuthoritative = true;
          }
        }
        if (projectsMeta.has(cleanProjId)) {
          const pMeta = projectsMeta.get(cleanProjId);
          if (Array.isArray(pMeta?.workspacePaths)) pMeta.workspacePaths.forEach(pushScopedRoot);
          resolvedAuthoritative = true;
        } else if (projectsMeta.size > 0) {
          resolvedAuthoritative = true;
        }
      }
    }

    return { hasScopeContext: true, scopedRoots, resolvedAuthoritative };
  }

  function parseSingleByteRange(rangeHeader, totalSize) {
    if (!rangeHeader || typeof rangeHeader !== 'string') return { kind: 'none' };
    const raw = rangeHeader.trim();
    if (!raw) return { kind: 'none' };
    if (!/^bytes=/i.test(raw)) return { kind: 'invalid' };
    const spec = raw.slice(6).trim();
    if (!spec) return { kind: 'invalid' };
    if (spec.includes(',')) return { kind: 'none' };
    if (!Number.isFinite(totalSize) || totalSize <= 0) return { kind: 'invalid' };
    const m = spec.match(/^(\d*)-(\d*)$/);
    if (!m || (!m[1] && !m[2])) return { kind: 'invalid' };
    if (!m[1]) {
      const suffix = Number(m[2]);
      if (!Number.isSafeInteger(suffix) || suffix <= 0) return { kind: 'invalid' };
      const start = Math.max(0, totalSize - suffix);
      return { kind: 'range', start, end: totalSize - 1 };
    }
    const start = Number(m[1]);
    if (!Number.isSafeInteger(start) || start < 0 || start >= totalSize) return { kind: 'invalid' };
    let end = m[2] ? Number(m[2]) : (totalSize - 1);
    if (!Number.isSafeInteger(end) || end < start) return { kind: 'invalid' };
    if (end >= totalSize) end = totalSize - 1;
    return { kind: 'range', start, end };
  }

  const buildDebugMemoryPayload = () => {
    const mem = process.memoryUsage();
    const toMB = (b) => Number(((Number(b) || 0) / (1024 * 1024)).toFixed(2));
    let collectorStats = null;
    try {
      const collector = require('../../../meter-collector');
      collectorStats = typeof collector?.getCollectorCacheStats === 'function' ? collector.getCollectorCacheStats() : null;
    } catch {}
    let searchStats = null;
    try {
      searchStats = typeof getSearchCacheStats === 'function' ? getSearchCacheStats() : null;
    } catch {}
    const activeCatStore = options.catalogStore || defaultCatalogStore;
    return {
      ok: true,
      pid: process.pid,
      uptimeSec: Math.round(process.uptime()),
      memory: {
        rssMB: toMB(mem.rss),
        heapUsedMB: toMB(mem.heapUsed),
        heapTotalMB: toMB(mem.heapTotal),
        externalMB: toMB(mem.external),
        arrayBuffersMB: toMB(mem.arrayBuffers)
      },
      caches: {
        history: typeof historyManager?.getCacheStats === 'function' ? historyManager.getCacheStats() : null,
        catalog: typeof activeCatStore?.getCacheStats === 'function' ? activeCatStore.getCacheStats() : null,
        collector: collectorStats,
        search: searchStats,
        cdpPool: typeof cdpBridge?.getPoolStats === 'function' ? cdpBridge.getPoolStats() : null,
        http: {
          stagedComposerCount: stagedComposerUploadsByKey.size,
          stagedEditCount: stagedEditUploadsByKey.size,
          convNotifyPreviewCount: convNotifyPreviewCache.size,
          convConfirmedTurnCount: convConfirmedTurnCache.size,
          convNotifyNegCount: convNotifyNegCache.size,
          authRateLimit: {
            activeClientCount: failedAuthMap.size,
            recentFailureCount: recentAuthFailures.length,
            recentFailures: recentAuthFailures.slice(-AUTH_DIAG_MAX_ENTRIES)
          }
        }
      }
    };
  };

  const httpHandler = async (req, res) => {
    const config = getActiveConfig();
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    const HTML_CSP = "default-src 'self'; script-src 'unsafe-inline'; worker-src 'self'; style-src 'unsafe-inline'; img-src 'self' data: blob: http: https:; media-src 'self' data: blob: http: https:; frame-src 'self' blob: data:; connect-src 'self' http: https:; base-uri 'none'; frame-ancestors 'none'";
    const remoteIp = req.socket?.remoteAddress || '';
    if (!isAllowedPrivateAddress(remoteIp)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('403 Forbidden: Private network only');
      return;
    }

    const normCfgTunnelOrigin = (() => {
      const raw = String(config.tunnelHostname || '').trim();
      if (!raw) return '';
      return /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    })();
    const activeTunnelUrls = [getTunnelOrigin(), readPersistedTunnelStatus().publicUrl, normCfgTunnelOrigin].filter(Boolean);
    const activeTunnelUrl = activeTunnelUrls[0] || '';
    const skipTsForCors = config.enabledChannels?.tailscale === false || Boolean(config.tailscaleCustomHost);
    const allowedTsDns = options.allowedTailscaleDnsName !== undefined
      ? options.allowedTailscaleDnsName
      : [skipTsForCors ? '' : detectHostIdentityMeta().tailscaleDnsName, config.tailscaleCustomHost]
          .filter((h) => String(h || '').trim().toLowerCase().endsWith('.ts.net'));
    const reqOrigin = String(req.headers.origin || '').trim();
    if (reqOrigin && isAllowedPrivateOrigin(reqOrigin, activeTunnelUrls, allowedTsDns)) {
      res.setHeader('Access-Control-Allow-Origin', reqOrigin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-AG-Remote-Token, X-AG-Device-Id, X-AG-Client-Id, X-AG-Order-Scope, X-AG-Device-Hint, X-AG-Device-Fp, X-AG-Probe, Range');
      res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Accept-Ranges, Content-Length, Content-Disposition');
      res.setHeader('Access-Control-Allow-Private-Network', 'true');
    }
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const hostHeader = String(req.headers.host || `127.0.0.1:${config.port}`);
    let urlObj;
    try {
      urlObj = new URL(req.url || '/', `http://${hostHeader}`);
    } catch {
      res.writeHead(400);
      res.end('Bad Request');
      return;
    }
    const pathname = urlObj.pathname;

    const reqChannel = detectRequestChannel(req, activeTunnelUrl);
    const enabledMap = config.enabledChannels || {
      lan: true,
      tailscale: true,
      bonjour: true,
      tunnel: Boolean(config.tunnelEnabled)
    };
    if (reqChannel !== 'loopback' && !enabledMap[reqChannel]) {
      const chNames = { lan: '局域网', tailscale: 'Tailscale', bonjour: 'Bonjour', tunnel: 'Cloudflare 隧道' };
      const msg = `${chNames[reqChannel] || reqChannel} 连接方式已停用`;
      if (pathname.startsWith('/api/')) {
        res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: false, channelDisabled: reqChannel, error: msg }));
      } else {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(`403 Forbidden: ${msg}`);
      }
      return;
    }

    // 静态 PWA 元数据无任何敏感状态，允许系统桌面图标抓取稳定通过
    if (pathname === '/icon.svg') {
      res.writeHead(200, { 'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': 'public, max-age=86400' });
      res.end(cachedIcon);
      return;
    }
    if (pathname === '/icon-180.png' || pathname === '/icon-192.png' || pathname === '/icon-512.png') {
      const iconDim = pathname === '/icon-180.png' ? 180 : (pathname === '/icon-512.png' ? 512 : 192);
      const pngBuf = buildPwaIconPng(iconDim);
      res.writeHead(200, {
        'Content-Type': 'image/png',
        'Content-Length': String(pngBuf.length),
        'Cache-Control': 'public, max-age=86400'
      });
      res.end(pngBuf);
      return;
    }
    if (pathname === '/manifest.json') {
      res.writeHead(200, { 'Content-Type': 'application/manifest+json; charset=utf-8', 'Cache-Control': 'no-cache' });
      res.end(cachedManifest);
      return;
    }
    if (pathname === '/sw.js') {
      res.writeHead(200, {
        'Content-Type': 'application/javascript; charset=utf-8',
        'Cache-Control': 'no-cache',
        'Service-Worker-Allowed': '/'
      });
      res.end(cachedSw);
      return;
    }
    if (req.method === 'GET' && pathname === '/api/ping.gif') {
      res.writeHead(200, {
        'Content-Type': 'image/gif',
        'Content-Length': String(PING_GIF_BUFFER.length),
        'Cache-Control': 'no-store, no-cache, must-revalidate',
        'Timing-Allow-Origin': '*'
      });
      res.end(PING_GIF_BUFFER);
      return;
    }
    if ((req.method === 'GET' || req.method === 'HEAD') && pathname === '/favicon.ico') {
      const pngBuf = buildPwaIconPng(32);
      res.writeHead(200, {
        'Content-Type': 'image/png',
        'Content-Length': String(pngBuf.length),
        'Cache-Control': 'public, max-age=86400'
      });
      res.end(req.method === 'HEAD' ? undefined : pngBuf);
      return;
    }
    if (
      (req.method === 'GET' || req.method === 'HEAD') &&
      /^\/apple-touch-icon(?:-\d+x\d+)?(?:-precomposed)?\.png$/i.test(pathname)
    ) {
      const pngBuf = buildPwaIconPng(180);
      res.writeHead(200, {
        'Content-Type': 'image/png',
        'Content-Length': String(pngBuf.length),
        'Cache-Control': 'public, max-age=86400'
      });
      res.end(req.method === 'HEAD' ? undefined : pngBuf);
      return;
    }
    if ((req.method === 'GET' || req.method === 'HEAD') && pathname === '/robots.txt') {
      const robotsBody = 'User-agent: *\nDisallow: /\n';
      res.writeHead(200, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Content-Length': String(Buffer.byteLength(robotsBody, 'utf8')),
        'Cache-Control': 'public, max-age=86400'
      });
      res.end(req.method === 'HEAD' ? undefined : robotsBody);
      return;
    }

    const fromLoopback = !remoteIp || isLoopbackIp(remoteIp);
    const clientKey = String((fromLoopback && req.headers['cf-connecting-ip']) || normalizeRemoteIp(remoteIp) || 'unknown');
    const rateLimitInfo = getRateLimitInfo(clientKey);
    if (rateLimitInfo.limited) {
      const retryAfterSec = rateLimitInfo.retryAfterSec || 60;
      recordAuthDiagEvent({
        kind: 'rate_limited',
        req,
        pathname,
        channel: reqChannel,
        clientKey,
        token: '',
        distinctInvalidCount: rateLimitInfo.distinctInvalidCount
      });
      const acceptHeader = String(req.headers.accept || '').toLowerCase();
      const wantsHtml = !pathname.startsWith('/api/') && (
        !acceptHeader || acceptHeader.includes('text/html') || acceptHeader.includes('*/*')
      );
      if (wantsHtml) {
        res.writeHead(429, {
          'Content-Type': 'text/html; charset=utf-8',
          'Cache-Control': 'no-store',
          'Retry-After': String(retryAfterSec),
          'Content-Security-Policy': HTML_CSP
        });
        res.end(buildRateLimitedHtml(retryAfterSec));
      } else {
        res.writeHead(429, {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': 'no-store',
          'Retry-After': String(retryAfterSec)
        });
        res.end(JSON.stringify({
          ok: false,
          rateLimited: true,
          retryAfterSec,
          error: `配对口令尝试失败次数过多，请等待 ${retryAfterSec} 秒后再试。`
        }));
      }
      return;
    }

    const { token, fromQuery, fromHeader, fromCookie, cookieToken, uiVersion } = extractRequestToken(req, urlObj);
    const authed = timingSafeTokenMatch(token, config.token);
    if (!authed) {
      const hasToken = Boolean(String(token || '').trim());
      const distinctInvalidCount = hasToken
        ? recordAuthFailure(clientKey, token)
        : getRateLimitInfo(clientKey).distinctInvalidCount;
      recordAuthDiagEvent({
        kind: hasToken ? 'invalid_token' : 'missing_token',
        req,
        pathname,
        channel: reqChannel,
        clientKey,
        token: hasToken ? token : '',
        distinctInvalidCount
      });
      if (pathname.startsWith('/api/')) {
        res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: false, error: '未授权，请在终端运行 ag-context-meter remote 重新扫码' }));
      } else {
        res.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': HTML_CSP });
        res.end(cached401);
      }
      return;
    }
    failedAuthMap.delete(clientKey);

    const isHttpsForwarded = fromLoopback && String(req.headers['x-forwarded-proto'] || '').toLowerCase() === 'https';

    // Same-Site 跨端口 CSRF 加固：所有写请求强制要求 application/json，并严格校验同源（协议+主机+有效端口）Origin 或自定义 X-AG-Remote-Token 请求头
    const reqMethodUpper = String(req.method || 'GET').toUpperCase();
    if (reqMethodUpper !== 'GET' && reqMethodUpper !== 'HEAD' && reqMethodUpper !== 'OPTIONS') {
      const rawCt = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      if (rawCt !== 'application/json') {
        res.writeHead(415, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: false, error: '写接口仅接受 Content-Type: application/json 请求' }));
        return;
      }
      const headerToken = String(req.headers['x-ag-remote-token'] || '').trim();
      const hasValidCustomHeader = Boolean(headerToken && timingSafeTokenMatch(headerToken, config.token));
      const reqProto = (isHttpsForwarded || Boolean(req.socket?.encrypted)) ? 'https:' : 'http:';
      const reqHostHeader = String(req.headers.host || '').trim();
      const parseOriginTuple = (rawUrl) => {
        if (!rawUrl || String(rawUrl).toLowerCase() === 'null') return null;
        try {
          const u = new URL(rawUrl);
          if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
          const effPort = u.port || (u.protocol === 'https:' ? '443' : '80');
          return { protocol: u.protocol, hostname: u.hostname.toLowerCase(), port: effPort };
        } catch {
          return null;
        }
      };
      const reqTuple = reqHostHeader ? parseOriginTuple(`${reqProto}//${reqHostHeader}`) : null;
      const isSameOriginTuple = (t) => Boolean(
        t && reqTuple && t.protocol === reqTuple.protocol && t.hostname === reqTuple.hostname && t.port === reqTuple.port
      );
      const rawOrigin = String(req.headers.origin || '').trim();
      const rawReferer = String(req.headers.referer || '').trim();
      let sameOriginByOrigin = false;
      if (rawOrigin) {
        const originTuple = parseOriginTuple(rawOrigin);
        if (!isSameOriginTuple(originTuple)) {
          if (!hasValidCustomHeader) {
            res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
            res.end(JSON.stringify({ ok: false, error: '检测到跨协议/跨源或跨端口写请求，已拦截 (CSRF)' }));
            return;
          }
        } else {
          sameOriginByOrigin = true;
        }
      } else if (rawReferer) {
        const refTuple = parseOriginTuple(rawReferer);
        if (!isSameOriginTuple(refTuple) && !hasValidCustomHeader) {
          res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify({ ok: false, error: '检测到跨协议/跨源 Referer 写请求，已拦截 (CSRF)' }));
          return;
        }
      }
      // 仅凭 Cookie 鉴权的写请求必须提供严格同源 Origin（或有效自定义 X-AG-Remote-Token），禁止仅凭 Referer 放行
      if (fromCookie && !hasValidCustomHeader && !sameOriginByOrigin) {
        res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: false, error: 'Cookie 鉴权写请求须提供同源 Origin 或 X-AG-Remote-Token 请求头' }));
        return;
      }
    }

    const secureAttr = (isHttpsForwarded || Boolean(req.socket?.encrypted)) ? '; Secure' : '';
    const cookiesToSet = [];
    const hasMatchingCookie = Boolean(cookieToken && timingSafeTokenMatch(cookieToken, config.token));
    if (fromQuery || (fromHeader && !hasMatchingCookie)) {
      cookiesToSet.push(`ag_remote_token=${encodeURIComponent(config.token)}; Path=/; HttpOnly; SameSite=Lax${secureAttr}; Max-Age=31536000`);
    }

    const isProbeReq = urlObj.searchParams.get('probe') === '1' || String(req.headers['x-ag-probe'] || '').trim() === '1';
    if (!isProbeReq && (pathname === '/' || pathname === '/api/ping' || pathname === '/api/snapshot' || pathname === '/api/action')) {
      recordPairedDeviceAccess(req, config.token, Date.now(), activeTunnelUrl);
    }
    if (!isProbeReq && (pathname === '/api/snapshot' || pathname === '/api/action' || pathname === '/api/conversations' || pathname === '/api/messages')) {
      lastClientActivityAt = Date.now();
    }

    if (req.method === 'GET' && pathname === '/') {
      if (uiVersion !== MOBILE_UI_VERSION) {
        cookiesToSet.push(`ag_ui_ver=${MOBILE_UI_VERSION}; Path=/; SameSite=Lax${secureAttr}; Max-Age=31536000`);
      }
      if (cookiesToSet.length) res.setHeader('Set-Cookie', cookiesToSet);
      sendPayload(req, res, 200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Security-Policy': HTML_CSP }, cachedHtml);
      return;
    }

    if (cookiesToSet.length) {
      res.setHeader('Set-Cookie', cookiesToSet);
    }

    if (req.method === 'GET' && pathname === '/api/ping') {
      const probeNonce = String(urlObj.searchParams.get('_n') || '').trim().slice(0, 40);
      const snapInfo = collectFusedEndpointDescriptor(config.port, activeTunnelUrl ? {
        enabled: Boolean(config.tunnelEnabled),
        state: 'running',
        publicUrl: activeTunnelUrl,
        mode: config.tunnelMode
      } : null, config.enabledChannels, {
        readOnly: true,
        tailscaleCustomHost: config.tailscaleCustomHost
      });
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({
        ok: true,
        service: 'ag-mobile-remote',
        nonce: probeNonce,
        port: config.port,
        name: snapInfo.deviceName,
        hosts: snapInfo.hosts,
        endpoints: snapInfo.endpoints,
        enabledChannels: config.enabledChannels,
        displayConfig: sanitizeRemoteDisplayConfig(config.remoteDisplay)
      }));
      return;
    }

    if (req.method === 'GET' && pathname === '/api/debug/memory') {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(buildDebugMemoryPayload()));
      return;
    }

    if (req.method === 'GET' && pathname === '/api/push/vapid-key') {
      try {
        const info = webPushManager.getPublicInfo();
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: true, ...info }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: false, error: err?.message || '读取推送密钥状态失败' }));
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/push/subscribe') {
      try {
        const body = await readJsonBody(req);
        const sub = body?.subscription || body;
        const result = webPushManager.addSubscription(sub, {
          label: body?.label || '',
          origin: body?.origin || String(req.headers.origin || '')
        });
        const code = result.ok ? 200 : (result.statusCode || 400);
        res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(result));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: false, error: err?.message || '订阅请求解析失败' }));
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/push/unsubscribe') {
      try {
        const body = await readJsonBody(req);
        const result = webPushManager.removeSubscription(body?.endpoint || '');
        const code = result.ok ? 200 : (result.statusCode || 500);
        res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(result));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: false, error: err?.message || '取消订阅失败' }));
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/push/prefs') {
      try {
        const body = await readJsonBody(req);
        const result = webPushManager.updatePrefs(body || {});
        const code = result.ok ? 200 : (result.statusCode || 500);
        res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(result));
      } catch (err) {
        res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: false, error: err?.message || '更新推送偏好失败' }));
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/push/test') {
      try {
        await readJsonBody(req);
        const liveUnreadCount = await refreshPushStateFromCatalog(true);
        const result = await webPushManager.broadcast({
          type: 'test',
          title: 'Antigravity 远程通知测试',
          body: '推送通道正常，桌面应用未读角标将随已完成未读数自动同步。',
          tag: 'ag-push-test',
          url: '/',
          completedUnreadCount: liveUnreadCount,
          ts: Date.now()
        });
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: true, completedUnreadCount: liveUnreadCount, ...result }));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: false, error: err?.message || '发送测试推送失败' }));
      }
      return;
    }

    if (req.method === 'GET' && pathname === '/api/probe-hints') {
      try {
        const forceProbe = urlObj.searchParams.get('force') === '1';
        const hints = await probeClientPrivateReachability(req, config, { force: forceProbe });
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: true, hints }));
      } catch (err) {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: true, hints: {}, error: err?.message || '' }));
      }
      return;
    }

    if ((req.method === 'GET' || req.method === 'HEAD') && pathname === '/api/media') {
      const rawMediaPath = urlObj.searchParams.get('path') || '';
      const forceDownload = urlObj.searchParams.get('download') === '1';
      const checked = resolveSafeLocalMediaPath(rawMediaPath, options.mediaOptions || {});
      if (!checked.ok) {
        res.writeHead(checked.status || 403, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(req.method === 'HEAD' ? undefined : JSON.stringify({ ok: false, error: checked.error }));
        return;
      }
      const asciiName = checked.baseName.replace(/[^\x20-\x7E]/g, '_').replace(/["\\\r\n]/g, '_') || 'file';
      const utf8Name = encodeURIComponent(checked.baseName);
      const disp = (checked.forceAttachment || forceDownload)
        ? `attachment; filename="${asciiName}"; filename*=UTF-8''${utf8Name}`
        : `inline; filename="${asciiName}"; filename*=UTF-8''${utf8Name}`;
      const rangeSpec = parseSingleByteRange(req.headers.range, checked.size);
      if (rangeSpec.kind === 'invalid') {
        res.writeHead(416, {
          'Content-Range': `bytes */${checked.size}`,
          'Accept-Ranges': 'bytes',
          'Cache-Control': 'no-store'
        });
        res.end();
        return;
      }
      const headers = {
        'Content-Type': checked.contentType,
        'Content-Disposition': disp,
        'Accept-Ranges': 'bytes',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Cache-Control': 'private, max-age=300',
        'X-Content-Type-Options': 'nosniff'
      };
      let statusCode = 200;
      if (rangeSpec.kind === 'range') {
        statusCode = 206;
        headers['Content-Range'] = `bytes ${rangeSpec.start}-${rangeSpec.end}/${checked.size}`;
        headers['Content-Length'] = String(rangeSpec.end - rangeSpec.start + 1);
      } else {
        headers['Content-Length'] = String(checked.size);
      }
      if (req.method === 'HEAD' || checked.size === 0) {
        res.writeHead(statusCode, headers);
        res.end();
        return;
      }
      const isWritableStreamRes = typeof res.on === 'function' && typeof res.write === 'function';
      if (!isWritableStreamRes) {
        try {
          let outBuf;
          if (rangeSpec.kind === 'range') {
            const len = rangeSpec.end - rangeSpec.start + 1;
            outBuf = Buffer.allocUnsafe(len);
            const fd = fs.openSync(checked.realPath, 'r');
            try {
              const bytesRead = fs.readSync(fd, outBuf, 0, len, rangeSpec.start);
              if (bytesRead < len) outBuf = outBuf.subarray(0, bytesRead);
            } finally {
              fs.closeSync(fd);
            }
          } else {
            outBuf = fs.readFileSync(checked.realPath);
          }
          res.writeHead(statusCode, headers);
          res.end(outBuf);
        } catch (err) {
          res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify({ ok: false, error: err?.message || '读取本地文件失败' }));
        }
        return;
      }
      try {
        const streamOpts = rangeSpec.kind === 'range'
          ? { start: rangeSpec.start, end: rangeSpec.end }
          : undefined;
        const stream = fs.createReadStream(checked.realPath, streamOpts);
        let finished = false;
        const cleanup = () => {
          finished = true;
          if (!stream.destroyed) stream.destroy();
        };
        res.once('close', cleanup);
        stream.once('open', () => {
          if (finished || res.writableEnded || res.destroyed) {
            if (!stream.destroyed) stream.destroy();
            return;
          }
          res.writeHead(statusCode, headers);
          stream.pipe(res);
        });
        stream.on('error', (err) => {
          if (finished) return;
          finished = true;
          res.removeListener('close', cleanup);
          if (!res.headersSent) {
            res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
            res.end(JSON.stringify({ ok: false, error: err?.message || '读取本地文件失败' }));
          } else {
            res.destroy(err);
          }
        });
      } catch (err) {
        if (!res.headersSent) {
          res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify({ ok: false, error: err?.message || '读取本地文件失败' }));
        }
      }
      return;
    }

    if (req.method === 'GET' && pathname === '/api/file-content') {
      const rawFilePath = urlObj.searchParams.get('path') || '';
      const preview = readSafeTextFilePreview(rawFilePath, options.mediaOptions || {});
      res.writeHead(preview.ok ? 200 : (preview.status || 403), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(preview));
      return;
    }

    if (req.method === 'GET' && pathname === '/api/sandbox-tailwind') {
      try {
        const jsText = await getSandboxTailwindJs();
        const buf = Buffer.from(jsText, 'utf8');
        res.writeHead(200, {
          'Content-Type': 'application/javascript; charset=utf-8',
          'Content-Length': String(buf.length),
          'Cache-Control': 'private, max-age=86400',
          'X-Content-Type-Options': 'nosniff'
        });
        res.end(buf);
      } catch (err) {
        res.writeHead(503, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: false, error: err?.message || 'Tailwind 资源暂不可用' }));
      }
      return;
    }

    if (req.method === 'GET' && pathname === '/api/project-tree') {
      const rawDir = urlObj.searchParams.get('dir') || '';
      const showAll = urlObj.searchParams.get('showAll') === '1';
      const reqConvId = String(urlObj.searchParams.get('conversationId') || '').trim();
      const reqProjId = String(urlObj.searchParams.get('projectId') || '').trim();
      const reqWorkspaceRoot = urlObj.searchParams.get('workspaceRoot') || '';
      const mediaOpts = options.mediaOptions || {};
      const scopeRes = await resolveScopedWorkspaceRootsForRequest(reqConvId, reqProjId, rawDir);
      const scopeOpts = scopeRes.hasScopeContext ? { scoped: true, projectRoots: scopeRes.scopedRoots } : {};

      const tree = listSafeProjectTree(rawDir, {
        ...mediaOpts,
        showAll,
        workspaceRoot: reqWorkspaceRoot,
        ...scopeOpts
      });
      res.writeHead(tree.ok ? 200 : (tree.status || 403), { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify(tree));
      return;
    }

    if (req.method === 'GET' && pathname === '/api/composer-completions') {
      try {
        const mode = urlObj.searchParams.get('mode') || 'slash';
        const q = urlObj.searchParams.get('q') || '';
        const category = urlObj.searchParams.get('category') || 'all';
        const reqConvId = String(urlObj.searchParams.get('conversationId') || '').trim();
        const reqProjId = String(urlObj.searchParams.get('projectId') || '').trim();
        const mediaOpts = options.mediaOptions || {};
        const scopeRes = await resolveScopedWorkspaceRootsForRequest(reqConvId, reqProjId, '');
        const activeCatStore = options.catalogStore || defaultCatalogStore;
        const catRes = activeCatStore.listConversations?.({ ...(options.catalogOptions || {}), limit: 50 }) || { conversations: [] };
        const result = buildComposerCompletions({ mode, q, category }, {
          ...mediaOpts,
          scopedRoots: scopeRes.scopedRoots,
          conversations: Array.isArray(catRes.conversations) ? catRes.conversations : [],
          quickPrompts: resolveCachedRemoteQuickPrompts()
        });
        sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify(result));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: false, error: err?.message || '获取补全列表失败' }));
      }
      return;
    }

    if (req.method === 'GET' && pathname === '/api/session-files') {
      const cid = String(urlObj.searchParams.get('conversationId') || '').trim();
      const diffs = [];
      const artifacts = [];
      const mediaOpts = options.mediaOptions || {};
      const realRoots = resolveMediaAllowedRoots(mediaOpts);
      const resolveRealPathWithAncestors = (absTarget) => {
        try {
          return resolveRealPathWithFallback(absTarget);
        } catch {
          return '';
        }
      };
      const isSafeResolvedTarget = (resolved) => {
        if (!resolved || resolved.includes('\0') || !realRoots.length) return false;
        if (SENSITIVE_MEDIA_DIR_RE.test(resolved) || SENSITIVE_MEDIA_FILE_RE.test(path.basename(resolved)) || (isSensitiveHostPath(resolved, mediaOpts) && !isAllowedBrainArtifactPath(resolved, realRoots, mediaOpts))) return false;
        return realRoots.some((root) => resolved === root || resolved.startsWith(root + path.sep));
      };
      const trustedBaseDirs = [];
      const addTrustedBaseDir = (rawDir) => {
        const clean = normalizeLocalFileUriToPath(rawDir);
        if (!clean || !path.isAbsolute(clean)) return;
        try {
          const realDir = fs.realpathSync(clean);
          if (!isSafeResolvedTarget(realDir)) return;
          if (!fs.statSync(realDir).isDirectory()) return;
          if (!trustedBaseDirs.includes(realDir)) trustedBaseDirs.push(realDir);
        } catch {}
      };
      if (cid && cid !== '__new__' && cid !== 'new') {
        if (typeof options.resolveConversationProjectDirs === 'function') {
          const customDirs = await Promise.resolve().then(() => options.resolveConversationProjectDirs(cid)).catch(() => []);
          if (Array.isArray(customDirs)) customDirs.forEach(addTrustedBaseDir);
        }
        if (!trustedBaseDirs.length) {
          const allTraj = await Promise.resolve().then(() => callLsRpc('GetAllCascadeTrajectories', {}, 2500)).catch(() => null);
          const summaries = allTraj?.trajectorySummaries || allTraj?.trajectories || {};
          const summary = summaries && typeof summaries === 'object' ? summaries[cid] : null;
          const wsList = Array.isArray(summary?.workspaces) ? summary.workspaces : [];
          for (const ws of wsList) {
            addTrustedBaseDir(ws?.workspaceFolderAbsoluteUri || ws?.folderUri || ws?.path || '');
          }
        }
      }
      const isSafeSessionPath = (rawCandidate, isFilePathField = true) => {
        const candidate = String(rawCandidate || '').trim();
        if (!candidate) return true;
        if (candidate.includes('\0')) return false;
        const slashNorm = candidate.replace(/\\/g, '/');
        if (SENSITIVE_MEDIA_DIR_RE.test(slashNorm) || SENSITIVE_MEDIA_FILE_RE.test(path.basename(slashNorm))) return false;
        if (path.isAbsolute(candidate)) {
          const resolved = resolveRealPathWithAncestors(candidate);
          return isSafeResolvedTarget(resolved);
        }
        const posixNorm = path.posix.normalize(slashNorm);
        if (posixNorm === '..' || posixNorm.startsWith('../') || /(?:^|\/)\.\.(?:\/|$)/.test(slashNorm)) {
          return false;
        }
        if (SENSITIVE_MEDIA_DIR_RE.test(posixNorm) || SENSITIVE_MEDIA_FILE_RE.test(path.basename(posixNorm))) return false;
        const looksLikePath = isFilePathField || slashNorm.includes('/');
        if (looksLikePath && !trustedBaseDirs.length) {
          // 无法确定可信会话项目基准目录时，拒绝解析相对文件路径（fail-closed）
          return false;
        }
        for (const baseDir of trustedBaseDirs) {
          const joined = path.resolve(baseDir, candidate);
          if (!(joined === baseDir || joined.startsWith(baseDir + path.sep))) return false;
          const resolved = resolveRealPathWithAncestors(joined);
          if (!isSafeResolvedTarget(resolved)) return false;
        }
        return true;
      };
      const isSafeSessionEntry = (filePath, displayName, isDiffEntry = false) => {
        if (filePath && !isSafeSessionPath(filePath, true)) return false;
        if (displayName && !isSafeSessionPath(displayName, isDiffEntry)) return false;
        return true;
      };
      if (cid && cid !== '__new__' && cid !== 'new') {
        const [diffRes, artRes] = await Promise.all([
          Promise.resolve().then(() => callLsRpc('GetTrajectoryFileDiffs', { cascadeId: cid }, 4000)).catch(() => null),
          Promise.resolve().then(() => callLsRpc('GetArtifactSnapshots', { cascadeId: cid }, 4000)).catch(() => null)
        ]);
        const rawDiffs = Array.isArray(diffRes?.fileDiffs) ? diffRes.fileDiffs : (Array.isArray(diffRes?.diffs) ? diffRes.diffs : []);
        for (const d of rawDiffs) {
          if (!d || typeof d !== 'object') continue;
          const p = normalizeLocalFileUriToPath(d.absoluteUri || d.uri || d.path || d.filePath || '');
          const rawName = String(d.fileName || d.name || '').trim();
          const name = p ? path.basename(p) : rawName;
          const diff = String(d.unifiedDiff || d.diff || d.patch || '');
          if (!isSafeSessionEntry(p, rawName, true)) continue;
          if (name || p || diff) diffs.push({ name: name || p, path: p, diff });
        }
        const rawArts = Array.isArray(artRes?.artifacts) ? artRes.artifacts : (Array.isArray(artRes?.snapshots) ? artRes.snapshots : []);
        for (const a of rawArts) {
          if (!a || typeof a !== 'object') continue;
          const p = normalizeLocalFileUriToPath(a.absoluteUri || a.uri || a.path || a.filePath || '');
          const rawName = String(a.title || a.name || a.fileName || '').trim();
          const name = rawName || (p ? path.basename(p) : '');
          const content = String(a.content || a.markdown || '');
          if (!isSafeSessionEntry(p, rawName, false)) continue;
          if (name || p || content) artifacts.push({ name: name || 'Artifact', path: p, content });
        }
      }
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok: true, conversationId: cid, diffs, artifacts }));
      return;
    }

    if (req.method === 'GET' && pathname === '/api/usage') {
      try {
        const force = urlObj.searchParams.get('force') === '1';
        const data = await getUsageData({ force });
        if (data && typeof data === 'object') {
          cachedUsageData = data;
          cachedUsageAt = Date.now();
        }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: true, data: data || null }));
      } catch (err) {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: false, error: err?.message || '读取本机用量失败' }));
      }
      return;
    }

    if (req.method === 'GET' && pathname === '/api/context') {
      try {
        const clientId = extractRequestClientId(req, urlObj);
        const snapOrderScope = String(req.headers['x-ag-order-scope'] || '').trim();
        if (clientId && /^[a-z0-9:_-]{4,128}$/i.test(snapOrderScope)) {
          const activeCatStore = options.catalogStore || defaultCatalogStore;
          activeCatStore.registerOrderScope?.(clientId, snapOrderScope, {
            ...(options.catalogOptions || {}),
            ...(options.configDir ? { configDir: options.configDir } : {}),
            ...(options.homeDir ? { homeDir: options.homeDir } : {})
          });
        }
        const session = resolveClientSession(clientId, config.token);
        const hasActiveDraftPromotion = (sess) => Boolean(
          sess &&
          !sess.draftNewIsolated &&
          sess.draftPromotedConvId &&
          sess.conversationId === sess.draftPromotedConvId &&
          (Date.now() - (Number(sess.draftPromotedAt) || 0)) < 60000
        );
        const targetId = urlObj.searchParams.get('targetId') || session?.targetId || '';
        let convId = (urlObj.searchParams.get('conversationId') || session?.conversationId || '').trim();
        if (convId === '__new__' && hasActiveDraftPromotion(session)) {
          convId = session.conversationId;
        }
        if (convId === '__new__' || (session?.draftNewIsolated && !urlObj.searchParams.get('conversationId'))) {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify({
            ok: true,
            clientId,
            conversationId: '__new__',
            isNewConversation: true,
            title: '新对话',
            model: '',
            contextBadge: '--%',
            pulseText: '',
            contextPanel: null,
            suggestions: [],
            showApiReferenceCost: Boolean(resolveCachedRemoteUiPrefs().showApiReferenceCost)
          }));
          return;
        }
        const snap = await fetchSnapshot(targetId, { conversationId: convId, clientId });
        if (!snap || snap.ok === false) {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify({ ok: false, error: snap?.error || '读取上下文窗口失败' }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({
          ok: true,
          clientId,
          conversationId: snap.activeConversationId || snap.sessionId || convId,
          title: snap.title || '',
          model: snap.model || '',
          contextBadge: snap.contextBadge || '',
          pulseText: snap.pulseText || '',
          contextPanel: snap.contextPanel || null,
          showApiReferenceCost: typeof snap.showApiReferenceCost === 'boolean' ? snap.showApiReferenceCost : Boolean(resolveCachedRemoteUiPrefs().showApiReferenceCost)
        }));
      } catch (err) {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: false, error: err?.message || '读取上下文窗口失败' }));
      }
      return;
    }

    const pruneStaleConversationFromSnapshot = (rawSnap, removedCid) => {
      if (!rawSnap || typeof rawSnap !== 'object' || !removedCid) return rawSnap;
      const prevConvs = Array.isArray(rawSnap.conversations) ? rawSnap.conversations : null;
      if (!prevConvs || !prevConvs.length) return rawSnap;
      let removedConv = null;
      const nextConvs = [];
      for (const item of prevConvs) {
        if (item && item.id === removedCid) {
          removedConv = item;
        } else {
          nextConvs.push(item);
        }
      }
      if (!removedConv) return rawSnap;
      let nextProjects = rawSnap.projects;
      if (Array.isArray(rawSnap.projects) && removedConv.projectId) {
        nextProjects = rawSnap.projects.map((proj) => {
          if (!proj || proj.id !== removedConv.projectId) return proj;
          const nextCnt = Math.max(0, (Number(proj.conversationCount) || 0) - 1);
          const nextUnread = removedConv.unread
            ? Math.max(0, (Number(proj.unreadCount) || 0) - 1)
            : Number(proj.unreadCount || 0);
          return {
            ...proj,
            conversationCount: nextCnt,
            unreadCount: nextUnread,
            isEmpty: nextCnt === 0
          };
        });
      }
      const nextTotal = Number.isFinite(Number(rawSnap.totalConversations))
        ? Math.max(nextConvs.length, Number(rawSnap.totalConversations) - 1)
        : nextConvs.length;
      return {
        ...rawSnap,
        conversations: nextConvs,
        ...(nextProjects !== rawSnap.projects ? { projects: nextProjects } : {}),
        totalConversations: nextTotal
      };
    };

    const reconcileIsolatedMissingSnapshot = async (rawSnap, targetConvId, sessionObj, timeoutBudgetMs) => {
      let curSnap = rawSnap;
      if (
        !targetConvId ||
        targetConvId === '__new__' ||
        targetConvId === 'new' ||
        !curSnap ||
        curSnap.ok === false ||
        curSnap.isolatedError !== true
      ) {
        return curSnap;
      }
      const warnMsg = String(curSnap.isolationWarning || '');
      const isTransientErr = /timeout|timed?\s*out|busy|offline|econn|aborted|unavailable|not\s+ready|network(?:\s+error)?|net[_\s-]?error|socket(?:\s+hang\s+up)?|hang\s*up|disconnect(?:ed)?|fetch\s+failed|connection\s+(?:lost|reset|refused|closed|error)|etimedout|enotfound|ehostunreach|epipe|eai_again|未就绪|连接|暂未|超时|网络|断连|重启/i.test(warnMsg);
      if (isTransientErr) return curSnap;

      let isExplicitConvNotFound = Boolean(
        curSnap.cascadeNotFound === true ||
        curSnap.conversationNotFound === true ||
        isConversationNotFoundError(warnMsg)
      );
      let confirmedExistsViaGetConv = false;
      let missingInCatalog = false;

      if (!isExplicitConvNotFound) {
        const convOutcome = await callLsRpcDetailed(
          'product.v1.ConversationService/GetConversation',
          { conversationId: targetConvId },
          Math.min(2000, Number(timeoutBudgetMs) || 2000),
          { idempotent: true }
        );
        if (convOutcome && convOutcome.ok && convOutcome.result && typeof convOutcome.result === 'object') {
          const resObj = convOutcome.result;
          if (String(resObj.id || '').trim() || String(resObj.conversation?.id || '').trim()) {
            confirmedExistsViaGetConv = true;
          }
        } else if (convOutcome && !convOutcome.ok && isConversationNotFoundError(convOutcome)) {
          isExplicitConvNotFound = true;
        }
      }

      if (!isExplicitConvNotFound && !confirmedExistsViaGetConv && Array.isArray(curSnap.conversations) && curSnap.conversations.length > 0) {
        const inActiveList = curSnap.conversations.some((c) => c && c.id === targetConvId);
        if (!inActiveList) {
          let liveTrajChecked = false;
          const liveOutcome = await callLsRpcDetailed('GetAllCascadeTrajectories', {}, Math.min(2000, Number(timeoutBudgetMs) || 2000), { idempotent: true });
          if (liveOutcome && liveOutcome.ok && liveOutcome.result && typeof liveOutcome.result === 'object') {
            liveTrajChecked = true;
            if (isAuthoritativeTrajectoryResponse(liveOutcome.result)) {
              const liveSummaries = liveOutcome.result.trajectorySummaries || liveOutcome.result.trajectories;
              if (!Object.prototype.hasOwnProperty.call(liveSummaries, targetConvId)) {
                missingInCatalog = true;
              }
            }
          } else if (liveOutcome && (liveOutcome.kind !== 'empty' || typeof options.callLanguageServer !== 'function')) {
            liveTrajChecked = true;
          }
          if (!liveTrajChecked) {
            const activeCatStore = options.catalogStore || defaultCatalogStore;
            if (typeof activeCatStore?.listConversations === 'function') {
              let fullCat = null;
              try {
                fullCat = activeCatStore.listConversations({ ...(options.catalogOptions || {}), limit: 0, includeArchived: true });
              } catch {
                fullCat = null;
              }
              const AUTHORITATIVE_CATALOG_MAX_AGE_MS = 30000;
              const nowCheckMs = Date.now();
              const authAt = Number(fullCat?.authoritativeAt || 0);
              const catalogQueryAuthoritative = Boolean(
                fullCat &&
                fullCat.ok === true &&
                fullCat.complete === true &&
                fullCat.filtered !== true &&
                fullCat.partial !== true &&
                fullCat.hasMore !== true &&
                fullCat.stale !== true &&
                !fullCat.projectId &&
                Number(fullCat.offset || 0) === 0 &&
                Number.isFinite(authAt) &&
                authAt > 0 &&
                (nowCheckMs - authAt) >= 0 &&
                (nowCheckMs - authAt) <= AUTHORITATIVE_CATALOG_MAX_AGE_MS &&
                Array.isArray(fullCat.conversations) &&
                fullCat.conversations.length > 0 &&
                (fullCat.total === undefined || Number(fullCat.total) === fullCat.conversations.length) &&
                fullCat.conversations.every((c) => c && typeof c === 'object' && typeof c.id === 'string' && c.id.trim().length > 0)
              );
              if (catalogQueryAuthoritative) {
                const inCatalog = fullCat.conversations.some((c) => c.id === targetConvId);
                if (!inCatalog) missingInCatalog = true;
              }
            }
          }
        }
      }

      if (isExplicitConvNotFound || missingInCatalog) {
        if (isExplicitConvNotFound) {
          const activeCatStore = options.catalogStore || defaultCatalogStore;
          activeCatStore.removeConversationFromCatalog?.(targetConvId, resolveCatalogStateOpts());
          historyManager.invalidateSession?.(targetConvId);
          const curNormDir = resolveNormStateDir();
          for (const s of remoteClientSessions.values()) {
            if (s && s.conversationId === targetConvId && (!s.stateDir || s.stateDir === curNormDir)) {
              s.conversationId = '';
              s.navEpoch = (s.navEpoch || 0) + 1;
            }
          }
        }
        curSnap = pruneStaleConversationFromSnapshot(curSnap, targetConvId);
        curSnap = {
          ...curSnap,
          conversationMissing: true,
          ...(isExplicitConvNotFound ? {
            cascadeNotFound: true,
            conversationNotFound: true,
            staleRemoved: true,
            isolationWarning: '该对话的本地记录已移出或不存在'
          } : {})
        };
        if (sessionObj && sessionObj.conversationId === targetConvId) {
          sessionObj.conversationId = '';
          sessionObj.navEpoch = (sessionObj.navEpoch || 0) + 1;
        }
      }
      return curSnap;
    };

    if (req.method === 'GET' && pathname === '/api/snapshot') {
      if ((fromCookie || uiVersion) && uiVersion !== MOBILE_UI_VERSION) {
        res.setHeader('Set-Cookie', `ag_ui_ver=${MOBILE_UI_VERSION}; Path=/; SameSite=Lax${secureAttr}; Max-Age=31536000`);
        res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: false, reloadRequired: true, error: '界面已升级，正在自动刷新…' }));
        return;
      }
      try {
        const clientId = extractRequestClientId(req, urlObj);
        const snapOrderScope = String(req.headers['x-ag-order-scope'] || '').trim();
        if (clientId && /^[a-z0-9:_-]{4,128}$/i.test(snapOrderScope)) {
          const activeCatStore = options.catalogStore || defaultCatalogStore;
          activeCatStore.registerOrderScope?.(clientId, snapOrderScope, {
            ...(options.catalogOptions || {}),
            ...(options.configDir ? { configDir: options.configDir } : {}),
            ...(options.homeDir ? { homeDir: options.homeDir } : {})
          });
        }
        const session = resolveClientSession(clientId, config.token);
        const hasActiveDraftPromotion = (sess) => Boolean(
          sess &&
          !sess.draftNewIsolated &&
          sess.draftPromotedConvId &&
          sess.conversationId === sess.draftPromotedConvId &&
          (Date.now() - (Number(sess.draftPromotedAt) || 0)) < 60000
        );
        const hasExplicitTarget = urlObj.searchParams.has('targetId');
        const hasExplicitConv = urlObj.searchParams.has('conversationId');
        const reqClientNavSeq = Number(urlObj.searchParams.get('clientNavSeq')) || 0;
        const reqDraftPid = String(urlObj.searchParams.get('draftProjectId') || '').trim();
        const reqDraftName = String(urlObj.searchParams.get('draftProjectName') || '').trim();
        const reqDraftBlank = urlObj.searchParams.get('draftBlank') === '1';
        const targetId = hasExplicitTarget
          ? (urlObj.searchParams.get('targetId') || '')
          : (session?.targetId || '');
        let reqConvId = hasExplicitConv
          ? (urlObj.searchParams.get('conversationId') || '').trim()
          : (session?.conversationId || '');
        const isStaleNavPoll = Boolean(
          session &&
          ((reqClientNavSeq > 0 && (Number(session.clientNavSeq) || 0) > reqClientNavSeq) ||
           (session.draftNewIsolated === true && hasExplicitConv && reqConvId && reqConvId !== '__new__' && reqClientNavSeq === 0 && (Date.now() - (Number(session.draftNewIsolatedAt) || 0)) < 5000))
        );
        let redirectedFromPromotedNew = false;
        if (reqConvId === '__new__' && hasActiveDraftPromotion(session)) {
          reqConvId = session.conversationId;
          redirectedFromPromotedNew = true;
        }
        if (session && !isStaleNavPoll) {
          if (hasExplicitTarget && targetId !== session.targetId) {
            session.targetId = targetId;
            session.navEpoch = (session.navEpoch || 0) + 1;
          }
          if (hasExplicitConv) {
            if (reqConvId !== session.conversationId) {
              session.navEpoch = (session.navEpoch || 0) + 1;
            }
            if (reqConvId === '__new__') {
              session.conversationId = '__new__';
              session.draftNewIsolated = true;
              if (!session.draftNewIsolatedAt) session.draftNewIsolatedAt = Date.now();
              session.draftPromotedConvId = '';
              session.draftPromotedAt = 0;
              if (reqDraftPid) {
                session.draftProjectId = reqDraftPid;
                session.draftBlankWorkspace = false;
              } else if (reqDraftBlank) {
                session.draftProjectId = '';
                session.draftBlankWorkspace = true;
              }
              if (reqDraftName) session.draftProjectName = reqDraftName;
            } else {
              session.conversationId = reqConvId;
              session.draftNewIsolated = false;
              session.draftNewIsolatedAt = 0;
              session.draftBlankWorkspace = false;
              session.draftSendPending = false;
              session.draftSendPendingAt = 0;
              session.draftSendInflight = false;
              session.draftProjectId = '';
              session.draftProjectName = '';
              session.draftPendingUploads = [];
              session.draftModelSelection = null;
              session.draftModelExplicit = false;
              syncPersistedDraftState(session, config.token);
              if (!redirectedFromPromotedNew && session.draftPromotedConvId && reqConvId === session.draftPromotedConvId) {
                session.draftPromotedConvId = '';
                session.draftPromotedAt = 0;
              }
            }
          }
          if (reqClientNavSeq > (Number(session.clientNavSeq) || 0)) {
            session.clientNavSeq = reqClientNavSeq;
          }
        }
        const rawLimit = urlObj.searchParams.get('convLimit');
        const convLimit = rawLimit === 'all' || rawLimit === '0'
          ? 0
          : (rawLimit !== null && rawLimit !== '' ? Math.max(1, Number.parseInt(rawLimit, 10) || 100) : 100);
        const rawMsgLimit = urlObj.searchParams.get('msgLimit');
        const msgLimit = rawMsgLimit === 'all' || rawMsgLimit === '0'
          ? 0
          : (rawMsgLimit !== null && rawMsgLimit !== '' ? Math.max(1, Number.parseInt(rawMsgLimit, 10) || 30) : 30);
        const isIsolatedNewDraft = Boolean(
          reqConvId === '__new__' &&
          !redirectedFromPromotedNew &&
          (session?.draftNewIsolated || hasExplicitConv)
        );
        let snap = await fetchSnapshot(targetId, { conversationId: reqConvId, clientId, convLimit, msgLimit: isIsolatedNewDraft ? 0 : msgLimit });
        if (isIsolatedNewDraft && snap && snap.ok !== false) {
          const draftPid = String(session?.draftProjectId || reqDraftPid || '').trim();
          const draftNameForSnap = String(session?.draftProjectName || reqDraftName || '').trim();
          const draftBlankForSnap = Boolean((session ? session.draftBlankWorkspace : reqDraftBlank) && !draftPid);
          let reconciledId = '';
          if (session?.draftSendPending && !session.draftSendInflight) {
            const pendingAt = Number(session.draftSendPendingAt) || 0;
            const convList = Array.isArray(snap.conversations) ? snap.conversations : [];
            const candidates = convList.filter((c) => {
              if (!c || !c.id || c.id === '__new__' || c.id === 'new') return false;
              if (draftPid && String(c.projectId || '').trim() !== draftPid) return false;
              const ts = Number(c.updatedAt || c.lastModifiedMs || (c.lastModifiedTime ? Date.parse(c.lastModifiedTime) : 0)) || 0;
              return pendingAt > 0 && ts >= (pendingAt - 3000);
            });
            if (candidates.length > 0) {
              candidates.sort((a, b) => {
                const ta = Number(a.updatedAt || a.lastModifiedMs || (a.lastModifiedTime ? Date.parse(a.lastModifiedTime) : 0)) || 0;
                const tb = Number(b.updatedAt || b.lastModifiedMs || (b.lastModifiedTime ? Date.parse(b.lastModifiedTime) : 0)) || 0;
                return tb - ta;
              });
              reconciledId = String(candidates[0].id || '').trim();
            } else if (pendingAt > 0 && (Date.now() - pendingAt) >= 15000) {
              session.draftSendPending = false;
              session.draftSendPendingAt = 0;
            }
          }
          if (reconciledId && session) {
            session.draftNewIsolated = false;
            session.draftNewIsolatedAt = 0;
            session.draftBlankWorkspace = false;
            session.draftSendPending = false;
            session.draftSendPendingAt = 0;
            session.draftSendInflight = false;
            session.draftProjectId = '';
            session.draftProjectName = '';
            session.draftPendingUploads = [];
            session.draftModelSelection = null;
            session.draftModelExplicit = false;
            syncPersistedDraftState(session, config.token);
            session.conversationId = reconciledId;
            session.draftPromotedConvId = reconciledId;
            session.draftPromotedAt = Date.now();
            const boundSnap = await fetchSnapshot(targetId, {
              conversationId: reconciledId,
              clientId,
              convLimit,
              msgLimit,
              bypassCache: true,
              bypassCatalogCache: true
            }).catch(() => null);
            snap = (boundSnap && boundSnap.ok !== false)
              ? { ...boundSnap, draftPromoted: true }
              : { ...snap, isolated: false, isNewConversation: false, draftPromoted: true, sessionId: reconciledId, activeConversationId: reconciledId };
          } else {
            const draftPresetFallback = resolveEffectivePresetFallbackModel(readRemoteExtendedUiPrefs());
            snap = buildIsolatedDraftSnapshot(
              snap,
              draftPid,
              draftNameForSnap,
              draftBlankForSnap,
              session?.draftModelSelection || null,
              draftPresetFallback
            );
          }
        } else if (redirectedFromPromotedNew && snap && snap.ok !== false) {
          snap = { ...snap, draftPromoted: true };
        }
        if (session && snap && snap.ok !== false) {
          if (!session.targetId && snap.currentTargetId) session.targetId = snap.currentTargetId;
          if (!session.conversationId && (snap.activeConversationId || snap.sessionId)) {
            session.conversationId = String(snap.activeConversationId || snap.sessionId || '');
          }
          if (!isIsolatedNewDraft) {
            recordLastConvModelFromSnapshot(session, snap);
          }
        }
        if (snap && snap.ok !== false && Array.isArray(snap.conversations)) {
          snap = {
            ...snap,
            conversations: await hydrateConversationsForNotifications(snap.conversations, snap, { maxWaitMs: 450 })
          };
        }
        snap = await reconcileIsolatedMissingSnapshot(snap, reqConvId, session, rpcTimeoutMs);
        if (snap && snap.ok !== false && snap.conversationMissing === true) {
              if (session && session.conversationId === reqConvId) {
                session.conversationId = '';
                session.navEpoch = (session.navEpoch || 0) + 1;
              }
        }
        const usageSummary = (snap && snap.ok !== false && !snap.usageSummary)
          ? await getCachedUsageSummary()
          : null;
        const payloadOut = enrichSnapshotPayload(snap, config, activeTunnelUrl, clientId, usageSummary);
        sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify(payloadOut));
      } catch (err) {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: false, error: err?.message || '读取 Antigravity 状态失败' }));
      }
      return;
    }

    if (req.method === 'GET' && pathname === '/api/search/transcripts') {
      try {
        const remotePrefs = resolveCachedRemoteUiPrefs();
        const dispCfg = sanitizeRemoteDisplayConfig(config.remoteDisplay);
        if (remotePrefs.transcriptSearch === false || dispCfg.showSidebar === false) {
          res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify({ ok: false, disabled: true, error: '电脑端已关闭全文检索或隐藏会话列表' }));
          return;
        }
        const clientKey = normalizeRemoteIp(req.socket?.remoteAddress || '') || 'local';
        const nowMs = Date.now();
        let bucket = searchRateBuckets.get(clientKey);
        if (!Array.isArray(bucket)) bucket = [];
        bucket = bucket.filter(ts => nowMs - ts < 10000);
        if (bucket.length >= 15) {
          searchRateBuckets.set(clientKey, bucket);
          res.writeHead(429, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify({ ok: false, error: '检索过于频繁，请稍后再试' }));
          return;
        }
        bucket.push(nowMs);
        if (searchRateBuckets.size > 64) searchRateBuckets.clear();
        searchRateBuckets.set(clientKey, bucket);

        const q = urlObj.searchParams.get('q') || '';
        const scope = urlObj.searchParams.get('scope') || 'all';
        const projectId = String(urlObj.searchParams.get('projectId') || '').trim();
        const limit = Number.parseInt(urlObj.searchParams.get('limit') || '30', 10) || 30;
        const conversationId = urlObj.searchParams.get('sessionId') || '';
        const titleMap = {};
        const projectMap = {};
        const allowedIds = new Set();
        try {
          const customTitlesFile = path.join(getStateDir(), 'custom-conversation-titles.json');
          const loaded = safeReadJsonSync(customTitlesFile, {});
          if (loaded.ok && loaded.data && typeof loaded.data === 'object') {
            Object.assign(titleMap, loaded.data);
          }
        } catch {}
        try {
          const activeCatStore = options.catalogStore || defaultCatalogStore;
          const cat = activeCatStore.listConversations({ ...(options.catalogOptions || {}), limit: 0 });
          if (Array.isArray(cat?.conversations)) {
            for (const c of cat.conversations) {
              if (c && c.id) {
                allowedIds.add(c.id);
                if (c.title && !titleMap[c.id]) titleMap[c.id] = c.title;
                projectMap[c.id] = {
                  projectId: String(c.projectId || ''),
                  projectName: String(c.projectName || ''),
                  archived: Boolean(c.archived)
                };
              }
            }
          }
        } catch {}
        const result = await searchTranscripts(q, {
          scope,
          limit,
          conversationId,
          projectId,
          projectMap,
          titleMap,
          allowedConversationIds: allowedIds,
          includeCli: false,
          includeCommandOutput: false,
          redactSecrets: true
        });
        if (result && result.busy) {
          res.writeHead(429, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify(result));
          return;
        }
        sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify(result));
      } catch (err) {
        console.error('[mobile-remote] search transcripts error:', err);
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: false, error: '检索服务暂时异常，请稍后重试' }));
      }
      return;
    }

    if (req.method === 'GET' && pathname === '/api/conversations') {
      try {
        const projectId = urlObj.searchParams.get('projectId') || '';
        const offset = Math.max(0, Number.parseInt(urlObj.searchParams.get('offset') || '0', 10) || 0);
        const rawLimit = urlObj.searchParams.get('limit') || '100';
        const limit = (rawLimit === 'all' || rawLimit === '0') ? 0 : Math.max(1, Number.parseInt(rawLimit, 10) || 100);
        const rawArchived = String(urlObj.searchParams.get('archived') || '').trim().toLowerCase();
        const wantArchived = rawArchived === '1' || rawArchived === 'true';
        const pageToken = String(urlObj.searchParams.get('cursor') || '').trim();
        const activeCatStore = options.catalogStore || defaultCatalogStore;
        const page = wantArchived
          ? await listArchivedRemoteConversations({
              projectId,
              offset,
              limit,
              ...(pageToken ? { pageToken } : {}),
              catalogStore: activeCatStore,
              catalogOptions: options.catalogOptions || {},
              ...(options.configDir ? { configDir: options.configDir } : {}),
              ...(options.homeDir ? { homeDir: options.homeDir } : {}),
              ...(options.localApiConnect ? { localApiConnect: options.localApiConnect } : {}),
              ...(typeof options.callLanguageServer === 'function' ? { callLanguageServer: options.callLanguageServer } : {})
            })
          : activeCatStore.listConversations({ ...(options.catalogOptions || {}), projectId, offset, limit });
        sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify(page));
      } catch (err) {
        res.writeHead(err?.status || 500, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: false, error: err?.message || '读取会话列表失败' }));
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/conversations/update') {
      try {
        const payload = await readJsonBody(req);
        const clientId = extractRequestClientId(req, urlObj, payload);
        const session = resolveClientSession(clientId, config.token);
        const activeCatStore = options.catalogStore || defaultCatalogStore;
        const catOpts = options.catalogOptions || {};
        const rawTargetCid = String(payload?.conversationId || payload?.id || '').trim();
        if (rawTargetCid && activeCatStore.isSideQuestionId?.(rawTargetCid, catOpts)) {
          throw Object.assign(new Error('副问题不支持在主会话列表修改或归档，请在父会话的 BTW 面板中查看或删除'), { status: 400 });
        }
        if (rawTargetCid && activeCatStore.isSubagentId?.(rawTargetCid, catOpts)) {
          throw Object.assign(new Error('子任务会话不支持从主会话列表单独修改或归档'), { status: 400 });
        }
        let result;
        try {
          result = await updateRemoteConversation(payload, {
            ...(options.localApiConnect ? { localApiConnect: options.localApiConnect } : {}),
            ...(typeof options.callLanguageServer === 'function' ? { callLanguageServer: options.callLanguageServer } : {})
          });
        } catch (updateErr) {
          if (rawTargetCid && (updateErr?.notFound === true || isConversationNotFoundError(updateErr))) {
            activeCatStore.removeConversationFromCatalog?.(rawTargetCid, resolveCatalogStateOpts(catOpts));
            historyManager.invalidateSession?.(rawTargetCid);
            const curNormDir = resolveNormStateDir();
            for (const s of remoteClientSessions.values()) {
              if (s && s.conversationId === rawTargetCid && (!s.stateDir || s.stateDir === curNormDir)) {
                s.conversationId = '';
                s.navEpoch = (s.navEpoch || 0) + 1;
              }
            }
            const doFetchSnapshot = typeof options.fetchSnapshot === 'function' ? options.fetchSnapshot : fetchSnapshot;
            const nextSnapConvId = (session && session.conversationId) ? session.conversationId : '';
            let snapshot = await doFetchSnapshot(payload?.targetId || session?.targetId || '', {
              ...(nextSnapConvId ? { conversationId: nextSnapConvId } : {}),
              convLimit: 100,
              msgLimit: 30,
              bypassCache: true,
              bypassCatalogCache: true,
              clientId
            }).catch(() => null);
            if (snapshot && snapshot.ok !== false) {
              snapshot = pruneStaleConversationFromSnapshot(snapshot, rawTargetCid);
              const usageSummary = !snapshot.usageSummary ? await getCachedUsageSummary() : null;
              snapshot = enrichSnapshotPayload(snapshot, config, activeTunnelUrl, clientId, usageSummary);
            }
            const isPureArchive = payload?.archived === true && payload?.title === undefined && payload?.pinned === undefined;
            if (isPureArchive) {
              sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
                ok: true,
                conversationId: rawTargetCid,
                annotations: { archived: true },
                via: 'catalog_prune_not_found',
                staleRemoved: true,
                notice: '该对话本地记录已移出或不存在，已从列表移除',
                snapshot
              }));
              return;
            }
            res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
            res.end(JSON.stringify({
              ok: false,
              notFound: true,
              staleRemoved: true,
              error: '该对话本地记录已移出或不存在，已从列表清理',
              snapshot
            }));
            return;
          }
          throw updateErr;
        }
        const cid = result.conversationId;
        let safeSeedItem = null;
        if (payload?.seedItem && typeof payload.seedItem === 'object') {
          const rawSeed = payload.seedItem;
          const catSnap = activeCatStore.getCatalogSnapshotForDir?.(catOpts);
          const rawPid = String(rawSeed.projectId || '').trim();
          const trustedPid = (rawPid === 'ungrouped' || (catSnap?.projectNames && catSnap.projectNames.has(rawPid)))
            ? rawPid
            : 'ungrouped';
          safeSeedItem = {
            ...(typeof rawSeed.title === 'string' && rawSeed.title.trim() ? { title: rawSeed.title.trim().slice(0, 100) } : {}),
            projectId: trustedPid,
            ...(typeof rawSeed.pinned === 'boolean' ? { pinned: rawSeed.pinned } : {}),
            ...(Number.isFinite(Number(rawSeed.updatedAt)) ? { updatedAt: Number(rawSeed.updatedAt) } : {}),
            ...(Number.isFinite(Number(rawSeed.stepCount)) ? { stepCount: Number(rawSeed.stepCount) } : {})
          };
        }
        activeCatStore.applyConversationMutation?.(cid, result.annotations, {
          ...catOpts,
          ...(safeSeedItem ? { seedItem: safeSeedItem } : {})
        });
        historyManager.invalidateSession?.(cid);
        if (result.annotations.archived === true && session && session.conversationId === cid) {
          session.conversationId = '';
          session.navEpoch = (session.navEpoch || 0) + 1;
        }
        const doFetchSnapshot = typeof options.fetchSnapshot === 'function' ? options.fetchSnapshot : fetchSnapshot;
        const nextSnapConvId = (session && session.conversationId) ? session.conversationId : '';
        let snapshot = await doFetchSnapshot(payload?.targetId || session?.targetId || '', {
          ...(nextSnapConvId ? { conversationId: nextSnapConvId } : {}),
          convLimit: 100,
          msgLimit: 30,
          bypassCache: true,
          bypassCatalogCache: true,
          clientId
        }).catch(() => null);
        if (snapshot && snapshot.ok !== false) {
          const usageSummary = !snapshot.usageSummary ? await getCachedUsageSummary() : null;
          snapshot = enrichSnapshotPayload(snapshot, config, activeTunnelUrl, clientId, usageSummary);
        }
        sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
          ...result,
          snapshot
        }));
      } catch (err) {
        const errHeaders = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
        if (err?.status === 413) errHeaders.Connection = 'close';
        res.writeHead(err?.status || 400, errHeaders);
        res.end(JSON.stringify({ ok: false, error: err?.message || '更新对话状态失败' }));
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/conversations/delete') {
      try {
        const payload = await readJsonBody(req);
        const clientId = extractRequestClientId(req, urlObj, payload);
        const session = resolveClientSession(clientId, config.token);
        const activeCatStore = options.catalogStore || defaultCatalogStore;
        const catOpts = options.catalogOptions || {};
        const rawTargetCid = String(payload?.conversationId || payload?.id || '').trim();
        if (rawTargetCid && activeCatStore.isSideQuestionId?.(rawTargetCid, catOpts)) {
          throw Object.assign(new Error('副问题请在父会话的 BTW 面板中删除'), { status: 400 });
        }
        if (rawTargetCid && activeCatStore.isSubagentId?.(rawTargetCid, catOpts)) {
          throw Object.assign(new Error('子任务会话不支持从主会话列表单独删除'), { status: 400 });
        }
        let result;
        try {
          result = await deleteRemoteConversation(payload, {
            ...(options.localApiConnect ? { localApiConnect: options.localApiConnect } : {}),
            ...(typeof options.callLanguageServer === 'function' ? { callLanguageServer: options.callLanguageServer } : {})
          });
        } catch (delErr) {
          if (rawTargetCid && (delErr?.notFound === true || isConversationNotFoundError(delErr))) {
            result = {
              ok: true,
              conversationId: rawTargetCid,
              deleted: true,
              via: 'catalog_prune_not_found',
              staleRemoved: true,
              notice: '该对话本地记录已不存在，已从列表清理'
            };
          } else {
            throw delErr;
          }
        }
        const cid = result.conversationId;
        activeCatStore.removeConversationFromCatalog?.(cid, resolveCatalogStateOpts());
        historyManager.invalidateSession?.(cid);
        const curNormDir = resolveNormStateDir();
        for (const s of remoteClientSessions.values()) {
          if (s && s.conversationId === cid && (!s.stateDir || s.stateDir === curNormDir)) {
            s.conversationId = '';
            s.navEpoch = (s.navEpoch || 0) + 1;
          }
        }
        const doFetchSnapshot = typeof options.fetchSnapshot === 'function' ? options.fetchSnapshot : fetchSnapshot;
        const nextSnapConvId = (session && session.conversationId) ? session.conversationId : '';
        let snapshot = await doFetchSnapshot(payload?.targetId || session?.targetId || '', {
          ...(nextSnapConvId ? { conversationId: nextSnapConvId } : {}),
          convLimit: 100,
          msgLimit: 30,
          bypassCache: true,
          bypassCatalogCache: true,
          clientId
        }).catch(() => null);
        if (snapshot && snapshot.ok !== false) {
          snapshot = pruneStaleConversationFromSnapshot(snapshot, cid);
          const usageSummary = !snapshot.usageSummary ? await getCachedUsageSummary() : null;
          snapshot = enrichSnapshotPayload(snapshot, config, activeTunnelUrl, clientId, usageSummary);
        }
        sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
          ...result,
          snapshot
        }));
      } catch (err) {
        const errHeaders = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
        if (err?.status === 413) errHeaders.Connection = 'close';
        res.writeHead(err?.status || 400, errHeaders);
        res.end(JSON.stringify({ ok: false, error: err?.message || '永久删除对话失败' }));
      }
      return;
    }

    const unreadRouteMatch = req.method === 'POST' ? pathname.match(/^\/api\/conversations\/([^/]+)\/unread$/) : null;
    if (unreadRouteMatch) {
      try {
        let rawCid = '';
        try {
          rawCid = decodeURIComponent(unreadRouteMatch[1]);
        } catch {
          throw Object.assign(new Error('无效的对话 ID'), { status: 400 });
        }
        const cid = validateRemoteConversationId(rawCid);
        const payload = await readJsonBody(req);
        if (typeof payload?.unread !== 'boolean') {
          throw Object.assign(new Error('unread 参数必须为布尔值'), { status: 400 });
        }
        const clientId = extractRequestClientId(req, urlObj, payload);
        const session = resolveClientSession(clientId, config.token);
        const activeCatStore = options.catalogStore || defaultCatalogStore;
        const resUnread = activeCatStore.setConversationUnread(cid, payload.unread, {
          ...(options.catalogOptions || {}),
          activeSessionId: session?.conversationId || ''
        });
        if (!resUnread.ok) {
          throw Object.assign(new Error(resUnread.error || '更新未读状态失败'), { status: resUnread.notFound ? 404 : (resUnread.status || 400) });
        }
        if (Array.isArray(resUnread.items)) {
          const { completedUnreadCount: pushUnreadCount } = webPushManager.observeCatalogItems(resUnread.items);
          lastCompletedUnreadCount = pushUnreadCount;
        }
        const rpcOpts = {
          ...(options.localApiConnect ? { localApiConnect: options.localApiConnect } : {}),
          ...(typeof options.callLanguageServer === 'function' ? { callLanguageServer: options.callLanguageServer } : {})
        };
        const annSync = {
          markedAsUnread: payload.unread,
          ...(payload.unread ? {} : { lastUserViewTime: new Date().toISOString() })
        };
        await invokeConversationLsRpc('UpdateConversationAnnotations', { cascadeId: cid, annotations: annSync, mergeAnnotations: true }, rpcOpts, 2500).catch(() => null);
        sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
          ok: true,
          conversationId: cid,
          projectId: resUnread.projectId,
          unread: resUnread.unread,
          completedUnread: resUnread.completedUnread,
          manualUnread: resUnread.manualUnread,
          unreadCount: resUnread.unreadCount,
          completedUnreadCount: lastCompletedUnreadCount,
          projectUnreadCount: resUnread.projectUnreadCount,
          catalogRevision: resUnread.catalogRevision
        }));
      } catch (err) {
        const errHeaders = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
        if (err?.status === 413) errHeaders.Connection = 'close';
        res.writeHead(err?.status || 400, errHeaders);
        res.end(JSON.stringify({ ok: false, error: err?.message || '更新未读状态失败' }));
      }
      return;
    }

    const commonSideQOpts = {
      catalogStore: options.catalogStore || defaultCatalogStore,
      catalogOptions: options.catalogOptions || {},
      historyManager,
      ...(options.localApiConnect ? { localApiConnect: options.localApiConnect } : {}),
      ...(typeof options.callLanguageServer === 'function' ? { callLanguageServer: options.callLanguageServer } : {})
    };

    if (req.method === 'GET' && pathname === '/api/side-questions') {
      try {
        const parentId = String(urlObj.searchParams.get('parentId') || '').trim();
        const data = await listSideQuestionsForParent(parentId, commonSideQOpts);
        sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify(data));
      } catch (err) {
        res.writeHead(err?.status || 400, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: false, error: err?.message || '获取副问题列表失败' }));
      }
      return;
    }

    const sqMsgsMatch = req.method === 'GET' ? pathname.match(/^\/api\/side-questions\/([^/]+)\/messages$/) : null;
    if (sqMsgsMatch) {
      try {
        let rawSqId = '';
        try { rawSqId = decodeURIComponent(sqMsgsMatch[1]); } catch { throw Object.assign(new Error('无效的副问题 ID'), { status: 400 }); }
        const data = await fetchSideQuestionDetail(rawSqId, {
          ...commonSideQOpts,
          parentId: String(urlObj.searchParams.get('parentId') || '').trim(),
          knownTitle: String(urlObj.searchParams.get('title') || '').trim()
        });
        sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify(data));
      } catch (err) {
        res.writeHead(err?.status || 400, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: false, error: err?.message || '读取副问题消息失败' }));
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/side-questions') {
      try {
        const payload = await readJsonBody(req);
        const data = await createSideQuestion(payload, commonSideQOpts);
        sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify(data));
      } catch (err) {
        const errHeaders = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
        if (err?.status === 413) errHeaders.Connection = 'close';
        res.writeHead(err?.status || 400, errHeaders);
        res.end(JSON.stringify({
          ok: false,
          error: err?.message || '发起副问题失败',
          ...(err?.annotationWriteFailed ? { annotationWriteFailed: true } : {}),
          ...(err?.rollbackAnnotationFailed ? { rollbackAnnotationFailed: true } : {}),
          ...(err?.rollbackDeleteFailed ? { rollbackDeleteFailed: true } : {})
        }));
      }
      return;
    }

    const sqPostMatch = req.method === 'POST' ? pathname.match(/^\/api\/side-questions\/([^/]+)\/(send|stop|delete)$/) : null;
    if (sqPostMatch) {
      try {
        let rawSqId = '';
        try { rawSqId = decodeURIComponent(sqPostMatch[1]); } catch { throw Object.assign(new Error('无效的副问题 ID'), { status: 400 }); }
        const sqAction = sqPostMatch[2];
        const payload = await readJsonBody(req);
        let data;
        if (sqAction === 'send') data = await sendSideQuestionMessage(rawSqId, payload, commonSideQOpts);
        else if (sqAction === 'stop') data = await stopSideQuestion(rawSqId, { ...commonSideQOpts, parentId: payload?.parentId });
        else data = await deleteSideQuestion(rawSqId, payload, commonSideQOpts);
        sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify(data));
      } catch (err) {
        const errHeaders = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
        if (err?.status === 413) errHeaders.Connection = 'close';
        res.writeHead(err?.status || 400, errHeaders);
        res.end(JSON.stringify({
          ok: false,
          error: err?.message || '操作副问题失败',
          ...(err?.partialSuccess ? { partialSuccess: true } : {}),
          ...(err?.deleted ? { deleted: true } : {}),
          ...(err?.annotationCleanupFailed ? { annotationCleanupFailed: true } : {}),
          ...(err?.id ? { id: err.id } : {}),
          ...(err?.parentId ? { parentId: err.parentId } : {})
        }));
      }
      return;
    }

    if (req.method === 'GET' && pathname === '/api/subagents') {
      try {
        const parentId = validateRemoteConversationId(urlObj.searchParams.get('parentId') || '');
        const activeCatStore = options.catalogStore || defaultCatalogStore;
        const catSubagents = activeCatStore.listSubagentsForRoot?.(parentId, options.catalogOptions || {}) || [];
        const byId = new Map(catSubagents.map((sa) => [sa.id, { ...sa }]));
        const allTraj = await Promise.resolve().then(() => callLsRpc('GetAllCascadeTrajectories', {}, 2500)).catch(() => null);
        const validAllTraj = Boolean(allTraj && typeof allTraj === 'object' && !Array.isArray(allTraj) && allTraj.ok !== false && !allTraj.error && allTraj.failed !== true);
        const summaries = validAllTraj ? (allTraj.trajectorySummaries || allTraj.trajectories || {}) : {};
        if (summaries && typeof summaries === 'object') {
          for (const [cid, t] of Object.entries(summaries)) {
            if (!t || typeof t !== 'object' || cid === parentId) continue;
            if (isSideQuestionTrajectory(t) || isInternalHiddenTrajectory(t)) continue;
            if (t?.annotations?.archived === true) continue;
            const meta = t.trajectoryMetadata || {};
            const rId = String(meta.rootConversationId || '').trim();
            const pId = String(meta.parentConversationId || t.parentConversationId || '').trim();
            if (rId !== parentId && pId !== parentId) continue;
            const prev = byId.get(cid);
            const st = normalizeTrajectoryStatus(t.status, t.latestExecutorTerminationReason, { fallbackStatus: prev?.status });
            const role = String(meta.subagentRole || meta.subagentType || prev?.role || '').trim();
            byId.set(cid, {
              ...(prev || {}),
              id: cid,
              rootId: parentId,
              parentId: pId || parentId,
              title: String(t?.annotations?.title || t?.summary || role || prev?.title || `子代理 ${cid.slice(0, 8)}`).trim().slice(0, 100),
              role,
              status: st,
              statusLabel: statusToLabel(st),
              stepCount: Math.max(0, Number(t.stepCount ?? prev?.stepCount ?? 0) || 0),
              updatedAt: parseIsoTimestampMs(t.lastModifiedTime) || Number(prev?.updatedAt) || Date.now()
            });
          }
        }
        let parentSteps = null;
        if (typeof options.fetchSubagentParentSteps === 'function') {
          parentSteps = await Promise.resolve().then(() => options.fetchSubagentParentSteps(parentId)).catch(() => null);
        } else {
          const parentTrajRes = await Promise.resolve().then(() => callLsRpc('GetCascadeTrajectory', { cascadeId: parentId }, 2500)).catch(() => null);
          parentSteps = parentTrajRes?.trajectory?.steps || parentTrajRes?.steps || null;
        }
        const extracted = extractSubagentsAndTasksFromSteps(Array.isArray(parentSteps) ? parentSteps : [], { nowMs: Date.now() });
        const subagents = mergeSubagentsWithHints(Array.from(byId.values()), extracted.subagentHints);
        sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
          ok: true,
          parentId,
          subagents,
          backgroundTasks: extracted.backgroundTasks,
          serverNowMs: Date.now()
        }));
      } catch (err) {
        res.writeHead(err?.status || 400, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: false, error: err?.message || '读取子代理与后台任务失败' }));
      }
      return;
    }

    const subMsgsMatch = req.method === 'GET' ? pathname.match(/^\/api\/subagents\/([^/]+)\/messages$/) : null;
    if (subMsgsMatch) {
      try {
        let rawSubId = '';
        try { rawSubId = decodeURIComponent(subMsgsMatch[1]); } catch { throw Object.assign(new Error('无效的子代理 ID'), { status: 400 }); }
        const subId = validateRemoteConversationId(rawSubId);
        const parentId = validateRemoteConversationId(urlObj.searchParams.get('parentId') || '');
        const activeCatStore = options.catalogStore || defaultCatalogStore;
        let owned = false;
        let subMeta = null;
        try {
          if (typeof activeCatStore?.assertSubagentOwnership === 'function') {
            owned = activeCatStore.assertSubagentOwnership(subId, parentId, options.catalogOptions || {}) === true;
          }
          if (owned && typeof activeCatStore?.listSubagentsForRoot === 'function') {
            subMeta = (activeCatStore.listSubagentsForRoot(parentId, options.catalogOptions || {}) || []).find((x) => x && x.id === subId) || null;
          }
        } catch {
          res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify({ ok: false, error: '子代理归属校验失败，已拒绝访问' }));
          return;
        }
        if (!owned) {
          const allTraj = await Promise.resolve().then(() => callLsRpc('GetAllCascadeTrajectories', {}, 2500)).catch(() => null);
          const validTrajResp = Boolean(allTraj && typeof allTraj === 'object' && !Array.isArray(allTraj) && allTraj.ok !== false && !allTraj.error && allTraj.failed !== true);
          const summaries = validTrajResp ? (allTraj.trajectorySummaries || allTraj.trajectories || {}) : {};
          const t = summaries && typeof summaries === 'object' ? summaries[subId] : null;
          if (t && typeof t === 'object' && !isSideQuestionTrajectory(t) && !isInternalHiddenTrajectory(t)) {
            const meta = t.trajectoryMetadata || {};
            const rId = String(meta.rootConversationId || '').trim();
            const pId = String(meta.parentConversationId || t.parentConversationId || '').trim();
            if (rId === parentId || pId === parentId) {
              owned = true;
              const st = normalizeTrajectoryStatus(t.status, t.latestExecutorTerminationReason, {});
              const role = String(meta.subagentRole || meta.subagentType || '').trim();
              subMeta = {
                id: subId,
                rootId: parentId,
                parentId: pId || parentId,
                title: String(t?.annotations?.title || t?.summary || role || `子代理 ${subId.slice(0, 8)}`).trim().slice(0, 100),
                role,
                status: st,
                statusLabel: statusToLabel(st)
              };
            }
          }
        }
        if (!owned) {
          res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify({ ok: false, error: '该子代理不属于当前父对话，已拒绝访问' }));
          return;
        }
        const before = urlObj.searchParams.get('before');
        const rawLimit = urlObj.searchParams.get('limit') || '40';
        const limit = Math.max(1, Math.min(200, Number.parseInt(rawLimit, 10) || 40));
        const page = await historyManager.getMessagesPage({
          sessionId: subId,
          before,
          limit,
          ...(options.localApiConnect ? { localApiConnect: options.localApiConnect } : {})
        });
        sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
          ok: true,
          subagent: subMeta || { id: subId, rootId: parentId },
          ...page
        }));
      } catch (err) {
        res.writeHead(err?.status || 400, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: false, error: err?.message || '读取子代理消息失败' }));
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/translate-thoughts') {
      try {
        const payload = await readJsonBody(req);
        if (!payload || !Array.isArray(payload.texts)) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify({ ok: false, error: '缺少 texts 数组参数' }));
          return;
        }
        const texts = payload.texts
          .filter((item) => typeof item === 'string')
          .map((item) => item.trim())
          .filter((item) => item.length >= 2);
        const result = await zhTranslator.translateBatchToZh(texts, { maxBatch: 40, maxItemChars: 4000 });
        if (result.stats.total === 0 && result.stats.rejected > 0) {
          sendPayload(
            req,
            res,
            400,
            { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
            JSON.stringify({ ok: false, error: '单段思考文本超过 4000 字符上限，无法整段翻译', stats: result.stats })
          );
          return;
        }
        sendPayload(
          req,
          res,
          200,
          { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
          JSON.stringify({ ok: true, translations: result.translations, stats: result.stats })
        );
      } catch (err) {
        res.writeHead(err?.status || 500, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: false, error: err?.message || '翻译思考过程失败' }));
      }
      return;
    }

    if (req.method === 'GET' && pathname === '/api/messages') {
      try {
        const sessionId = urlObj.searchParams.get('sessionId') || '';
        if (!String(sessionId).trim()) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify({ ok: false, error: '缺少 sessionId 参数' }));
          return;
        }
        const before = urlObj.searchParams.get('before');
        const rawLimit = urlObj.searchParams.get('limit') || '30';
        const limit = Math.max(1, Math.min(200, Number.parseInt(rawLimit, 10) || 30));
        const page = await getConversationMessagesPage({ sessionId, before, limit });
        sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify(page));
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: false, error: err?.message || '读取会话消息失败' }));
      }
      return;
    }

    if (req.method === 'GET' && pathname === '/api/fs/dirs') {
      try {
        const dirPath = urlObj.searchParams.get('path') || '';
        const rawHidden = String(urlObj.searchParams.get('showHidden') || '').trim().toLowerCase();
        const showHidden = rawHidden === '1' || rawHidden === 'true';
        const listing = listHostDirectories({
          dirPath,
          showHidden,
          ...(options.homeDir ? { homeDir: options.homeDir } : {}),
          ...(Array.isArray(options.allowedRoots) ? { allowedRoots: options.allowedRoots } : {}),
          ...(options.configDir ? { configDir: options.configDir } : {})
        });
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(listing));
      } catch (err) {
        res.writeHead(err?.status || 400, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: false, error: err?.message || '读取目录失败' }));
      }
      return;
    }

    if (req.method === 'GET' && pathname === '/api/waitq') {
      try {
        const includeHistory = urlObj.searchParams.get('all') === '1';
        const sum = lockWaitQueueController.getSummary({ includeHistory });
        sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify(sum));
      } catch (err) {
        res.writeHead(err?.status || 500, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: false, error: err?.message || '读取等锁队列失败' }));
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/waitq/enqueue') {
      try {
        const payload = await readJsonBody(req);
        const enqBody = (payload && typeof payload === 'object') ? { ...payload } : {};
        const reqConvId = String(enqBody.conversationId || enqBody.sessionId || '').trim();
        const reqProjId = String(enqBody.projectId || '').trim();
        const mergedWs = [];
        const pushWs = (p) => {
          const clean = String(p || '').trim();
          if (clean && !mergedWs.includes(clean)) mergedWs.push(clean);
        };
        if (enqBody.repo) pushWs(enqBody.repo);
        if (Array.isArray(enqBody.workspacePaths)) enqBody.workspacePaths.forEach(pushWs);
        let skipScopedLookup = mergedWs.length > 0;
        if (!skipScopedLookup && enqBody.project && enqBody.projectSource !== 'auto') {
          try {
            const effCfg = getEffectiveWaitqConfig();
            const probe = resolveCanonicalProjectId({ project: enqBody.project, locksDir: effCfg.locksDir });
            if (probe.matchedBy === 'explicit' && probe.lockExists) {
              skipScopedLookup = true;
            }
          } catch {}
        }
        if (!skipScopedLookup) {
          try {
            const scopeRes = await resolveScopedWorkspaceRootsForRequest(reqConvId, reqProjId, '');
            if (Array.isArray(scopeRes?.scopedRoots)) scopeRes.scopedRoots.forEach(pushWs);
          } catch {}
        }
        if (mergedWs.length) {
          enqBody.workspacePaths = mergedWs;
          if (!enqBody.repo) enqBody.repo = mergedWs[0];
        }
        const result = lockWaitQueueController.enqueueItem(enqBody);
        sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify(result));
      } catch (err) {
        res.writeHead(err?.status || 400, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: false, error: err?.message || '加入等锁队列失败' }));
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/waitq/cancel') {
      try {
        const payload = await readJsonBody(req);
        const result = lockWaitQueueController.cancelItem(payload?.project || '', payload?.id || '');
        sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify(result));
      } catch (err) {
        res.writeHead(err?.status || 400, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: false, error: err?.message || '取消排队项失败' }));
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/waitq/resume-now') {
      try {
        const payload = await readJsonBody(req);
        const result = await lockWaitQueueController.resumeItemNow(payload?.project || '', payload?.id || '');
        sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify(result));
      } catch (err) {
        res.writeHead(err?.status || 400, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: false, error: err?.message || '立即续跑失败' }));
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/waitq/config') {
      try {
        const payload = await readJsonBody(req);
        const allowedPatch = {};
        for (const k of ['enabled', 'paused', 'locksDir', 'waitQueueDir', 'hostId', 'clientId', 'defaultTtlHours', 'pollIntervalMs', 'dispatchCooldownMs']) {
          if (payload && payload[k] !== undefined) allowedPatch[k] = payload[k];
        }
        if (typeof options.persistLockWaitQueueConfig === 'function') {
          await options.persistLockWaitQueueConfig(allowedPatch);
        } else if (waitqConfigOverlay !== null) {
          waitqConfigOverlay = { ...waitqConfigOverlay, ...allowedPatch };
        } else {
          const nextCfg = saveRemoteLockWaitQueueConfig(allowedPatch);
          activeConfig = nextCfg;
          lastMtimeMs = 0;
        }
        if (allowedPatch.paused !== undefined) {
          lockWaitQueueController.setPaused(Boolean(allowedPatch.paused));
        }
        lockWaitQueueController.reloadConfig();
        const sum = lockWaitQueueController.getSummary();
        sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify(sum));
      } catch (err) {
        res.writeHead(err?.status || 400, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: false, error: err?.message || '更新等锁队列配置失败' }));
      }
      return;
    }

    const buildRemoteSettingsResponse = (cfgObj) => {
      const disp = sanitizeRemoteDisplayConfig(cfgObj?.remoteDisplay);
      const uiPrefs = readRemoteExtendedUiPrefs();
      const effectiveQuickPrompts = buildRemoteQuickPrompts({
        quickPrompts: uiPrefs.customQuickPrompts,
        quickPool: uiPrefs.quickPool,
        quickAutoSendBuiltin: uiPrefs.quickAutoSendBuiltin
      });
      const wSum = (() => {
        try {
          const s = lockWaitQueueController.getSummary();
          return {
            configured: Boolean(s?.configured),
            enabled: Boolean(s?.enabled),
            paused: Boolean(s?.paused),
            waitingCount: Number(s?.waitingCount || 0)
          };
        } catch {
          return { configured: false, enabled: false, paused: false, waitingCount: 0 };
        }
      })();
      return {
        ok: true,
        uiVersion: MOBILE_UI_VERSION,
        remoteDisplay: disp,
        uiPreferences: {
          longFold: uiPrefs.longFold,
          showApiReferenceCost: uiPrefs.showApiReferenceCost,
          transcriptSearch: uiPrefs.transcriptSearch,
          autoCompact: uiPrefs.autoCompact,
          autoAccept: uiPrefs.autoAccept,
          quickAutoSendBuiltin: uiPrefs.quickAutoSendBuiltin,
          quickPool: uiPrefs.quickPool,
          quickPrompts: uiPrefs.customQuickPrompts || DEFAULT_REMOTE_QUICK_PROMPTS,
          isDefaultQuickPrompts: !uiPrefs.customQuickPrompts,
          newChatModelPolicy: uiPrefs.newChatModelPolicy,
          newChatDefaultModel: uiPrefs.newChatDefaultModel,
          enableProjectGroups: Boolean(uiPrefs.enableProjectGroups),
          enableConversationFolders: Boolean(uiPrefs.enableConversationFolders)
        },
        quickPrompts: effectiveQuickPrompts,
        defaultQuickPrompts: DEFAULT_REMOTE_QUICK_PROMPTS,
        builtinPoolDefs: REMOTE_BUILTIN_POOL_DEFS,
        waitQueueSummary: wSum
      };
    };

    if (req.method === 'GET' && pathname === '/api/remote-settings') {
      try {
        const body = buildRemoteSettingsResponse(config);
        sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify(body));
      } catch (err) {
        res.writeHead(err?.status || 500, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: false, error: err?.message || '读取远程设置失败' }));
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/remote-settings') {
      try {
        const payload = await readJsonBody(req);
        const sanitized = sanitizeRemoteSettingsPatch(payload);
        let nextCfg = config;
        if (sanitized.hasDisplayPatch) {
          const mergedDisplay = sanitizeRemoteDisplayConfig({
            ...(config.remoteDisplay || DEFAULT_REMOTE_DISPLAY_CONFIG),
            ...sanitized.remoteDisplay,
            showSidebar: sanitizeRemoteDisplayConfig(config.remoteDisplay).showSidebar
          });
          if (typeof options.saveRemoteDisplay === 'function') {
            await options.saveRemoteDisplay(mergedDisplay);
            nextCfg = { ...config, remoteDisplay: mergedDisplay };
            activeConfig = nextCfg;
          } else {
            nextCfg = saveRemoteTunnelConfig({ remoteDisplay: mergedDisplay });
            activeConfig = nextCfg;
            lastMtimeMs = 0;
          }
        }
        if (sanitized.hasUiPrefsPatch) {
          const uiPatch = { ...sanitized.uiPreferences };
          if (uiPatch.quickPool) {
            const curPool = (typeof options.getRemoteSettings === 'function'
              ? sanitizeRemoteQuickPool((options.getRemoteSettings()?.uiPreferences || options.getRemoteSettings())?.quickPool)
              : resolveCachedRemoteExtendedPrefs().quickPool) || {};
            uiPatch.quickPool = { ...curPool, ...uiPatch.quickPool };
          }
          if (typeof options.saveRemoteSettings === 'function') {
            await options.saveRemoteSettings(uiPatch);
          } else {
            const collector = require('../../../meter-collector');
            if (collector && typeof collector.savePluginSettings === 'function') {
              const savedRes = collector.savePluginSettings({ uiPreferences: uiPatch });
              if (savedRes && savedRes.ok === false) {
                throw new Error(savedRes.error || '保存设置失败');
              }
            }
          }
          invalidateRemoteSettingsCache();
        }
        const body = buildRemoteSettingsResponse(nextCfg);
        sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify(body));
      } catch (err) {
        res.writeHead(err?.status || 400, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: false, error: err?.message || '更新远程设置失败' }));
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/local/resume-conversation') {
      const hasProxyHeaders = Boolean(
        req.headers['cf-connecting-ip']
        || req.headers['x-forwarded-for']
        || req.headers['forwarded']
      );
      if (!fromLoopback || hasProxyHeaders) {
        res.writeHead(403, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: false, error: '仅允许本机直连调用本地续跑接口' }));
        return;
      }
      try {
        const payload = await readJsonBody(req);
        const result = await resumeRemoteConversation(payload?.conversationId, payload?.text, {
          ...(options.localApiConnect ? { localApiConnect: options.localApiConnect } : {}),
          ...(typeof options.callLanguageServer === 'function' ? { callLanguageServer: options.callLanguageServer } : {}),
          historyManager
        });
        sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify(result));
      } catch (err) {
        res.writeHead(err?.status || 400, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: false, error: err?.message || '本地续跑失败' }));
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/fs/mkdir') {
      try {
        const payload = await readJsonBody(req);
        const result = createHostSubdirectory(payload, {
          ...(options.homeDir ? { homeDir: options.homeDir } : {}),
          ...(Array.isArray(options.allowedRoots) ? { allowedRoots: options.allowedRoots } : {})
        });
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(result));
      } catch (err) {
        const errHeaders = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
        if (err?.status === 413) errHeaders.Connection = 'close';
        res.writeHead(err?.status || 400, errHeaders);
        res.end(JSON.stringify({ ok: false, error: err?.message || '创建文件夹失败' }));
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/projects/order') {
      try {
        const payload = await readJsonBody(req);
        const rawOrder = payload?.projectOrder !== undefined ? payload.projectOrder : payload?.projectIds;
        const clientId = extractRequestClientId(req, urlObj, payload);
        const rawOrderScope = typeof payload?.orderScopeId === 'string' ? payload.orderScopeId.trim() : String(req.headers['x-ag-order-scope'] || '').trim();
        const orderScopeId = /^[a-z0-9:_-]{4,128}$/i.test(rawOrderScope) ? rawOrderScope : clientId;
        const clientPageEpoch = Number.isSafeInteger(payload?.clientPageEpoch) && payload.clientPageEpoch > 0 ? payload.clientPageEpoch : 0;
        const clientOrderSeq = Number.isInteger(payload?.clientOrderSeq) && payload.clientOrderSeq > 0 ? payload.clientOrderSeq : 0;
        const activeCatStore = options.catalogStore || defaultCatalogStore;
        const result = activeCatStore.setProjectOrder(rawOrder, {
          ...(options.catalogOptions || {}),
          ...(options.configDir ? { configDir: options.configDir } : {}),
          ...(options.homeDir ? { homeDir: options.homeDir } : {}),
          ...(clientId ? { clientId } : {}),
          ...(orderScopeId ? { orderScopeId } : {}),
          ...(clientPageEpoch > 0 ? { clientPageEpoch } : {}),
          ...(clientOrderSeq > 0 ? { clientOrderSeq } : {})
        });
        sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify(result));
      } catch (err) {
        const errHeaders = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
        if (err?.status === 413) errHeaders.Connection = 'close';
        res.writeHead(err?.status || 400, errHeaders);
        res.end(JSON.stringify({ ok: false, error: err?.message || '保存项目顺序失败' }));
      }
      return;
    }

    if (req.method === 'GET' && pathname === '/api/project-groups') {
      try {
        const data = readProjectGroups(resolveSidebarOrgStateDir());
        sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({ ok: true, data }));
      } catch (err) {
        res.writeHead(err?.status || 500, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: false, error: err?.message || '读取项目分组失败' }));
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/project-groups') {
      try {
        const payload = await readJsonBody(req);
        const candidate = (payload && typeof payload === 'object' && !Array.isArray(payload) && payload.data && typeof payload.data === 'object' && !Array.isArray(payload.data))
          ? payload.data
          : payload;
        if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate) || !Array.isArray(candidate.groups)) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify({ ok: false, error: '项目分组数据格式无效' }));
          return;
        }
        const allowEmpty = Boolean(payload?.allowEmpty || candidate?.allowEmpty);
        const saved = saveProjectGroups(candidate, { allowEmpty, stateDir: resolveSidebarOrgStateDir() });
        sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({ ok: true, preserved: Boolean(saved.preserved), data: saved.data }));
      } catch (err) {
        const errHeaders = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
        if (err?.status === 413) errHeaders.Connection = 'close';
        res.writeHead(err?.status || 400, errHeaders);
        res.end(JSON.stringify({ ok: false, error: err?.message || '保存项目分组失败' }));
      }
      return;
    }

    if (req.method === 'GET' && pathname === '/api/conversation-folders') {
      try {
        const data = readConversationFolders(resolveSidebarOrgStateDir());
        sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({ ok: true, data }));
      } catch (err) {
        res.writeHead(err?.status || 500, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: false, error: err?.message || '读取对话文件夹失败' }));
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/conversation-folders') {
      try {
        const payload = await readJsonBody(req);
        const candidate = (payload && typeof payload === 'object' && !Array.isArray(payload) && payload.data && typeof payload.data === 'object' && !Array.isArray(payload.data))
          ? payload.data
          : payload;
        if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate) || !Array.isArray(candidate.folders)) {
          res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify({ ok: false, error: '对话文件夹数据格式无效' }));
          return;
        }
        const allowEmpty = Boolean(payload?.allowEmpty || candidate?.allowEmpty);
        const saved = saveConversationFolders(candidate, { allowEmpty, stateDir: resolveSidebarOrgStateDir() });
        sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({ ok: true, preserved: Boolean(saved.preserved), data: saved.data }));
      } catch (err) {
        const errHeaders = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
        if (err?.status === 413) errHeaders.Connection = 'close';
        res.writeHead(err?.status || 400, errHeaders);
        res.end(JSON.stringify({ ok: false, error: err?.message || '保存对话文件夹失败' }));
      }
      return;
    }

    if (req.method === 'GET' && pathname === '/api/projects/detail') {
      try {
        const projectId = String(urlObj.searchParams.get('id') || '').trim();
        const detailRes = await readRemoteProjectDetail(projectId, {
          ...(options.homeDir ? { homeDir: options.homeDir } : {}),
          ...(Array.isArray(options.allowedRoots) ? { allowedRoots: options.allowedRoots } : {}),
          ...(options.configDir ? { configDir: options.configDir } : {}),
          ...(options.localApiConnect ? { localApiConnect: options.localApiConnect } : {}),
          ...(options.allowDiskFallback !== undefined ? { allowDiskFallback: options.allowDiskFallback } : {})
        });
        sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify(detailRes));
      } catch (err) {
        res.writeHead(err?.status || 400, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: false, error: err?.message || '读取项目详情失败' }));
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/projects/update') {
      try {
        const payload = await readJsonBody(req);
        const clientId = extractRequestClientId(req, urlObj, payload);
        const activeCatStore = options.catalogStore || defaultCatalogStore;
        const updatedRes = await updateRemoteProject(payload, {
          ...(options.homeDir ? { homeDir: options.homeDir } : {}),
          ...(Array.isArray(options.allowedRoots) ? { allowedRoots: options.allowedRoots } : {}),
          ...(options.configDir ? { configDir: options.configDir } : {}),
          ...(options.localApiConnect ? { localApiConnect: options.localApiConnect } : {}),
          ...(options.allowDiskFallback !== undefined ? { allowDiskFallback: options.allowDiskFallback } : {})
        });
        activeCatStore.invalidateProjectsCache?.();
        const doFetchSnapshot = typeof options.fetchSnapshot === 'function' ? options.fetchSnapshot : fetchSnapshotFromTarget;
        let snapshot = await doFetchSnapshot(payload?.targetId || '', {
          convLimit: 100,
          msgLimit: 30,
          bypassCache: true,
          bypassCatalogCache: true,
          clientId
        }).catch(() => null);
        if (snapshot && snapshot.ok !== false) {
          const usageSummary = !snapshot.usageSummary ? await getCachedUsageSummary() : null;
          snapshot = enrichSnapshotPayload(snapshot, config, activeTunnelUrl, clientId, usageSummary);
        }
        sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
          ...updatedRes,
          snapshot
        }));
      } catch (err) {
        const errHeaders = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
        if (err?.status === 413) errHeaders.Connection = 'close';
        res.writeHead(err?.status || 400, errHeaders);
        res.end(JSON.stringify({ ok: false, error: err?.message || '保存项目设置失败' }));
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/projects') {
      try {
        const payload = await readJsonBody(req);
        const clientId = extractRequestClientId(req, urlObj, payload);
        const session = resolveClientSession(clientId, config.token);
        const activeCatStore = options.catalogStore || defaultCatalogStore;
        const catOrderOpts = {
          ...(options.catalogOptions || {}),
          ...(options.configDir ? { configDir: options.configDir } : {}),
          ...(options.homeDir ? { homeDir: options.homeDir } : {}),
          ...(options.localApiConnect ? { localApiConnect: options.localApiConnect } : {})
        };
        const reservedCreateSeq = typeof activeCatStore.reserveCreateOrderSeq === 'function'
          ? activeCatStore.reserveCreateOrderSeq(catOrderOpts)
          : 0;
        const createdRes = await createRemoteProject(payload, {
          ...(options.homeDir ? { homeDir: options.homeDir } : {}),
          ...(Array.isArray(options.allowedRoots) ? { allowedRoots: options.allowedRoots } : {}),
          ...(options.configDir ? { configDir: options.configDir } : {}),
          ...(options.localApiConnect ? { localApiConnect: options.localApiConnect } : {}),
          ...(options.allowDiskFallback !== undefined ? { allowDiskFallback: options.allowDiskFallback } : {})
        });
        if (!createdRes?.alreadyExists && createdRes?.project?.id) {
          try {
            await activeCatStore.prependProjectOrder?.(createdRes.project.id, {
              ...catOrderOpts,
              ...(reservedCreateSeq > 0 ? { createSeq: reservedCreateSeq } : {})
            });
          } catch {}
        }
        const shouldNavigate = payload?.openInDesktop !== false && options.openInDesktop !== false && Boolean(createdRes?.project?.id);
        let navOk = shouldNavigate ? false : null;
        let navError = '';
        let navResult = null;
        let snapshot = null;
        const doPerformAction = typeof options.performAction === 'function' ? options.performAction : performActionInTarget;
        const doFetchSnapshot = typeof options.fetchSnapshot === 'function' ? options.fetchSnapshot : fetchSnapshotFromTarget;
        if (shouldNavigate) {
          const checkNavOk = (r) => Boolean(r && r.ok !== false && (!r.actionResult || r.actionResult.ok !== false));
          if (!createdRes.alreadyExists && !options.performAction) {
            await new Promise((r) => setTimeout(r, 180));
          }
          let actionRes = await doPerformAction({
            action: 'new-conversation',
            projectId: createdRes.project.id,
            targetId: payload?.targetId || '',
            clientId,
            conversationId: ''
          }).catch((err) => ({ ok: false, error: err?.message || '未能切换桌面端至新建项目' }));
          if (!checkNavOk(actionRes) && !createdRes.alreadyExists && !options.performAction) {
            await new Promise((r) => setTimeout(r, 350));
            actionRes = await doPerformAction({
              action: 'new-conversation',
              projectId: createdRes.project.id,
              targetId: payload?.targetId || '',
              clientId,
              conversationId: ''
            }).catch((err) => ({ ok: false, error: err?.message || '未能切换桌面端至新建项目' }));
          }
          const rawNav = (actionRes?.actionResult && typeof actionRes.actionResult === 'object')
            ? actionRes.actionResult
            : (actionRes && typeof actionRes === 'object' ? actionRes : {});
          navOk = checkNavOk(actionRes);
          navError = navOk ? '' : String(rawNav.error || actionRes?.error || '桌面端未能进入该项目新对话');
          navResult = {
            ...rawNav,
            ok: navOk,
            ...(navError ? { error: navError } : {})
          };
          snapshot = actionRes?.snapshot || await doFetchSnapshot(payload?.targetId || '', { convLimit: 100, msgLimit: 30, bypassCache: true, clientId }).catch(() => null);
          if (navOk && session) {
            const createdSnapSid = String(snapshot?.activeConversationId || snapshot?.sessionId || '__new__').trim();
            if (snapshot?.isNewConversation || createdSnapSid === '__new__') {
              session.conversationId = '__new__';
              session.draftNewIsolated = true;
              session.draftNewIsolatedAt = Date.now();
              session.draftBlankWorkspace = false;
              session.draftSendPending = false;
              session.draftSendPendingAt = 0;
              session.draftSendInflight = false;
              session.draftProjectId = createdRes.project.id;
              session.draftProjectName = createdRes.project.name || '';
              session.draftPendingUploads = [];
              session.draftModelSelection = null;
              session.draftModelExplicit = false;
              session.draftPromotedConvId = '';
              session.draftPromotedAt = 0;
              syncPersistedDraftState(session, config.token);
            } else {
              session.conversationId = createdSnapSid;
              session.draftNewIsolated = false;
              session.draftNewIsolatedAt = 0;
              session.draftPromotedConvId = '';
              session.draftPromotedAt = 0;
              syncPersistedDraftState(session, config.token);
            }
            if (snapshot?.currentTargetId) session.targetId = snapshot.currentTargetId;
          }
          if (snapshot && snapshot.ok !== false) {
            const usageSummary = !snapshot.usageSummary ? await getCachedUsageSummary() : null;
            snapshot = enrichSnapshotPayload(snapshot, config, activeTunnelUrl, clientId, usageSummary);
          }
        }
        sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
          ...createdRes,
          navOk,
          navError,
          navResult,
          snapshot
        }));
      } catch (err) {
        const errHeaders = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
        if (err?.status === 413) errHeaders.Connection = 'close';
        res.writeHead(err?.status || 400, errHeaders);
        res.end(JSON.stringify({ ok: false, error: err?.message || '创建项目失败' }));
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/action') {
      try {
        const payload = await readJsonBody(req);
        const clientId = extractRequestClientId(req, urlObj, payload);
        const session = resolveClientSession(clientId, config.token);
        const effectiveTargetId = String(payload?.targetId || session?.targetId || '').trim();
        const actionName = String(payload?.action || '').trim();

        if (actionName === 'respond-prompt' || actionName === 'click-approval') {
          const hasAnyTrajectoryHint = Boolean(
            payload?.source === 'trajectory'
            || payload?.trajectoryId !== undefined
            || payload?.stepIndex !== undefined
            || payload?.askQuestionPayload !== undefined
            || payload?.askQuestion !== undefined
            || payload?.interactionType !== undefined
          );
          const fallbackCid = String(payload?.cascadeId || payload?.conversationId || session?.conversationId || '').trim();
          const rpcBody = buildCascadeUserInteractionRequest(actionName, payload, fallbackCid);
          if (hasAnyTrajectoryHint && !rpcBody) {
            sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
              ok: false,
              error: '轨迹交互缺少有效定位字段、权限范围越界或响应内容为空，已取消提交'
            }));
            return;
          }
          if (rpcBody) {
            const rpcOut = await callLsRpcDetailed('HandleCascadeUserInteraction', rpcBody, 4500);
            if (rpcOut?.ok) {
              historyManager.invalidateSession?.(rpcBody.cascadeId);
              const activeCatStore = options.catalogStore || defaultCatalogStore;
              activeCatStore.invalidateWaitingProbe?.(rpcBody.cascadeId);
              const freshSnap = await fetchSnapshot(effectiveTargetId, {
                conversationId: rpcBody.cascadeId,
                clientId,
                convLimit: 100,
                msgLimit: 30,
                bypassCache: true,
                bypassCatalogCache: true
              }).catch(() => null);
              let enriched = null;
              if (freshSnap && freshSnap.ok !== false) {
                const usageSummary = !freshSnap.usageSummary ? await getCachedUsageSummary() : null;
                enriched = enrichSnapshotPayload(freshSnap, config, activeTunnelUrl, clientId, usageSummary);
              }
              sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
                ok: true,
                actionResult: {
                  ok: true,
                  via: 'rpc',
                  action: actionName,
                  cascadeId: rpcBody.cascadeId,
                  stepIndex: rpcBody.interaction.stepIndex
                },
                ...(enriched ? { snapshot: enriched } : {})
              }));
              return;
            }
            sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
              ok: false,
              error: rpcOut?.error || '提交轨迹交互确认失败，请检查电脑端连接后重试'
            }));
            return;
          }
        }

        if (actionName === 'send-queued-messages' || actionName === 'delete-queued-message' || actionName === 'edit-queued-message') {
          const cascadeId = String(payload?.conversationId || session?.conversationId || '').trim();
          if (!cascadeId || cascadeId === '__new__' || cascadeId === 'new') {
            sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({ ok: false, error: '当前尚未打开有效会话，请先选择一个对话' }));
            return;
          }
          const rawMessageId = String(payload?.messageId || '').trim();
          const optDomMessageId = /^opt-/i.test(rawMessageId) ? rawMessageId : '';
          const messageId = optDomMessageId ? '' : rawMessageId;
          const messageIds = Array.isArray(payload?.messageIds)
            ? payload.messageIds.map((x) => String(x || '').trim()).filter((x) => x && !/^opt-/i.test(x))
            : [];
          const isDomQueueSource = payload?.source === 'dom' && !messageId;
          let rpcRes = null;
          let usedDomFallback = false;
          let deduplicatedRetry = false;
          let editedText = String(payload?.text || '');
          let editedAttachments = [];
          let recoveryKey = '';
          const hasMediaMarkerText = (s) => /\[(?:附带\s*\d+\s*张图片|图片附件|图片\s*×\d+)\]/.test(String(s || ''));
          const stripMediaMarkerForMatch = (s) => String(s || '')
            .replace(/(?:\s*\[附带\s*\d+\s*张图片\]|\s*\[图片附件\]|\s*\[图片\s*×\d+\])+$/g, '')
            .trim();
          const extractQueuedStepIdentityToken = (stepObj, uiObj) => String(
            stepObj?.id ||
            stepObj?.stepId ||
            stepObj?.step_id ||
            stepObj?.messageId ||
            stepObj?.message_id ||
            uiObj?.id ||
            uiObj?.clientMessageId ||
            uiObj?.client_message_id ||
            ''
          ).trim();
          const hasStepIdentityContinuity = (prevMeta, curMeta) => {
            if (!prevMeta || !curMeta) return false;
            const prevTok = String(prevMeta.stepIdentityToken || '').trim();
            const curTok = String(curMeta.stepIdentityToken || '').trim();
            // 必须具备可验证的协议级步骤唯一 ID 且前后严格一致；一旦步骤 ID 匹配，即使轨迹追加了无关步骤（总步数增长或索引变化）也允许安全重试，无 ID 或 ID 变化一律拒绝
            return Boolean(prevTok && curTok && prevTok === curTok);
          };
          const verifyStepIndexTargetIdentity = (targetUi, matchedQ, reqPayload) => {
            const rawReqText = typeof reqPayload?.text === 'string' ? reqPayload.text : '';
            const reqMediaSig = String(reqPayload?.mediaSig || '').trim();
            const hasClientIdentityHint = Boolean(rawReqText.trim() || reqPayload?.hasMedia === true || reqMediaSig);
            if (!hasClientIdentityHint) return { ok: true };
            const reqExpectsMedia = Boolean(reqPayload?.hasMedia === true || hasMediaMarkerText(rawReqText) || reqMediaSig);
            const reqTextNorm = stripDisplayMediaSuffixFromQueuedText(rawReqText, reqExpectsMedia).replace(/\s+/g, ' ').trim();
            const liveRawMedia = extractRawMediaEntriesFromUserInput(targetUi);
            const liveRawText = targetUi ? formatTrajectoryUserInput(targetUi) : String(matchedQ?.text || '');
            const liveHasMedia = Boolean(
              matchedQ?.hasMedia ||
              (Array.isArray(matchedQ?.images) && matchedQ.images.length > 0) ||
              liveRawMedia.length > 0 ||
              hasMediaMarkerText(liveRawText)
            );
            const liveTextNorm = stripDisplayMediaSuffixFromQueuedText(liveRawText, liveHasMedia).replace(/\s+/g, ' ').trim();
            if (reqTextNorm !== liveTextNorm || reqExpectsMedia !== liveHasMedia) {
              return {
                ok: false,
                error: '目标排队步骤内容或媒体形态已变化（索引已被其他消息占用），已取消操作以防误删'
              };
            }
            if (reqExpectsMedia && liveHasMedia) {
              const liveMediaSig = buildQueuedStepMediaSig(targetUi);
              if (reqMediaSig) {
                if (!liveMediaSig || reqMediaSig !== liveMediaSig) {
                  return {
                    ok: false,
                    error: '目标排队步骤的媒体附件签名已变化（索引已被同文异附件消息占用），已取消操作以防误删'
                  };
                }
              } else if (!reqTextNorm && !liveTextNorm) {
                return {
                  ok: false,
                  error: '纯媒体排队项缺少匹配的媒体身份标识（索引可能已被其他媒体项占用），已取消操作以防误删'
                };
              }
            }
            return { ok: true };
          };
          const buildQueuedStepFingerprint = (uiObj, fallbackTxt = '') => {
            const rawEntries = extractRawMediaEntriesFromUserInput(uiObj);
            const normTxt = stripDisplayMediaSuffixFromQueuedText(
              uiObj ? formatTrajectoryUserInput(uiObj) : String(fallbackTxt || ''),
              rawEntries.length > 0
            ).replace(/\s+/g, ' ').trim();
            const mediaSig = buildQueuedStepMediaSig(uiObj);
            return `${normTxt}||${mediaSig}`;
          };
          const collectQueuedStepFingerprints = (stepsArr, containerObj) => {
            const fps = [];
            const seenStepIdx = new Set();
            const extraArr = Array.isArray(containerObj?.queuedSteps)
              ? containerObj.queuedSteps
              : (Array.isArray(containerObj?.queued_steps) ? containerObj.queued_steps : []);
            for (const qs of extraArr) {
              if (!qs || typeof qs !== 'object') continue;
              const idxNum = Number(qs.stepIndex ?? qs.step_index);
              if (Number.isInteger(idxNum) && idxNum >= 0) seenStepIdx.add(idxNum);
              const uiObj = qs.userInput || qs.user_input || qs;
              fps.push({ stepIndex: Number.isInteger(idxNum) ? idxNum : -1, fp: buildQueuedStepFingerprint(uiObj, '') });
            }
            if (Array.isArray(stepsArr)) {
              for (let si = 0; si < stepsArr.length; si += 1) {
                if (seenStepIdx.has(si)) continue;
                const st = stepsArr[si];
                if (isQueuedTrajectoryUserStep(st)) {
                  fps.push({ stepIndex: si, fp: buildQueuedStepFingerprint(st?.userInput || st?.user_input || null, '') });
                }
              }
            }
            return fps;
          };
          const stageKey = makeStagedUploadKey(clientId, cascadeId);
          const restoreMediaAndDeleteQueued = async ({ rawUi, fallbackText, deleteMethod, deleteBody, dispatchKey, sourceKey: explicitSourceKey, pendingRetryMeta, checkPendingCollision, verifyOriginalStillQueued }) => {
            const rawEntries = extractRawMediaEntriesFromUserInput(rawUi);
            const mat = materializeQueuedAttachmentsForEdit(rawEntries, options.mediaOptions || {});
            if (!mat.ok || !mat.attachments.length) {
              return {
                ok: false,
                errorPayload: {
                  ok: false,
                  mediaRecoveryUnavailable: true,
                  error: mat.error || '该排队消息包含媒体附件，当前无法完整恢复附件数据，已取消撤回以避免丢失附件'
                }
              };
            }
            const sourceKey = String(explicitSourceKey || dispatchKey || '').trim();
            if (sourceKey) recoveryKey = sourceKey;
            const currentStagedList = getStagedEditUploads(stageKey);
            const existingPendingForSource = sourceKey
              ? currentStagedList.find((x) => String(x?._sourceKey || '') === sourceKey && x?._pendingRetry === true)
              : null;
            if (existingPendingForSource && typeof checkPendingCollision === 'function' && !checkPendingCollision(existingPendingForSource._pendingRetryMeta || null)) {
              return {
                ok: false,
                errorPayload: {
                  ok: false,
                  outcomeUnknown: true,
                  error: '当前会话存在同内容未确认撤回的暂存批次，无法确认本次编辑是否为原项重试，已取消删除以防覆盖已保留内容'
                }
              };
            }
            const existingOtherCount = currentStagedList.filter((x) => !(sourceKey && String(x?._sourceKey || '') === sourceKey && x?._pendingRetry === true)).length + getStagedComposerUploads(stageKey).length;
            if (existingOtherCount + mat.attachments.length > MAX_STAGED_EDIT_UPLOADS_PER_CONV) {
              return {
                ok: false,
                errorPayload: {
                  ok: false,
                  mediaRecoveryUnavailable: true,
                  error: `当前会话待重发暂存附件将超过上限（${MAX_STAGED_EDIT_UPLOADS_PER_CONV} 个），已取消撤回以避免丢失早期附件；请先发送或移除部分附件`
                }
              };
            }
            const cleanRestoredText = stripDisplayMediaSuffixFromQueuedText(fallbackText, true);
            const clientAttsMeta = mat.attachments.map(({ name, mimeType, size, isImage, previewUrl }) => ({
              name,
              mimeType,
              size,
              isImage,
              previewUrl
            }));
            const stageableItems = mat.attachments.map(({ name, mimeType, base64, size, isImage, previewUrl }) => ({
              name,
              mimeType,
              base64,
              size,
              isImage,
              previewUrl
            }));
            const delOutcome = await callLsRpcDetailed(deleteMethod, deleteBody, rpcTimeoutMs);
            if (delOutcome.ok) {
              appendStagedEditUploads(stageKey, stageableItems, { sourceKey });
              if (dispatchKey) dispatchedQueueDeletes.delete(dispatchKey);
              editedText = cleanRestoredText;
              editedAttachments = clientAttsMeta;
              return { ok: true, rpcRes: delOutcome.result };
            }
            if (delOutcome.confirmedNotExecuted) {
              return {
                ok: false,
                errorPayload: {
                  ok: false,
                  error: delOutcome.error || '删除原排队消息被服务端拒绝，已保留原排队项'
                }
              };
            }
            // 删除结果未知（超时/断连/null）：绝不盲目丢弃已恢复附件；核验原排队项真实状态后再决策
            const stillQueued = typeof verifyOriginalStillQueued === 'function'
              ? await verifyOriginalStillQueued().catch(() => null)
              : null;
            if (stillQueued === false) {
              appendStagedEditUploads(stageKey, stageableItems, { sourceKey });
              if (dispatchKey) dispatchedQueueDeletes.delete(dispatchKey);
              editedText = cleanRestoredText;
              editedAttachments = clientAttsMeta;
              return { ok: true, verifiedAfterUnknownDelete: true, rpcRes: { verifiedDeleted: true } };
            }
            if (stillQueued === true) {
              return {
                ok: false,
                errorPayload: {
                  ok: false,
                  error: delOutcome.error || '删除原排队消息响应超时，经核验原项仍在队列中，请重试'
                }
              };
            }
            // 核验亦不可得：保留暂存附件并回传前端（标记 pendingRetry: true 与连续性元数据供后续重试复用覆盖，已确认删除的独立批次不互相覆盖）
            appendStagedEditUploads(stageKey, stageableItems, { sourceKey, pendingRetry: true, pendingRetryMeta });
            editedText = cleanRestoredText;
            editedAttachments = clientAttsMeta;
            return {
              ok: false,
              errorPayload: {
                ok: false,
                outcomeUnknown: true,
                attachmentsPreserved: true,
                textPreserved: true,
                error: '删除原排队消息响应超时且无法确认原项状态，已保留恢复的文本与附件以避免丢失',
                actionResult: {
                  ok: false,
                  outcomeUnknown: true,
                  attachmentsPreserved: true,
                  textPreserved: true,
                  action: actionName,
                  cascadeId,
                  ...(sourceKey ? { recoveryKey: sourceKey } : {}),
                  editedText: cleanRestoredText,
                  editedAttachments: clientAttsMeta
                }
              }
            };
          };
          const deleteQueuedTextForEdit = async ({ text, deleteMethod, deleteBody, dispatchKey, sourceKey: explicitSourceKey, verifyOriginalStillQueued }) => {
            const restoredText = String(text || '');
            const recKey = String(explicitSourceKey || dispatchKey || '').trim();
            if (recKey) recoveryKey = recKey;
            const delOutcome = await callLsRpcDetailed(deleteMethod, deleteBody, rpcTimeoutMs);
            if (delOutcome.ok) {
              if (dispatchKey) dispatchedQueueDeletes.delete(dispatchKey);
              editedText = restoredText;
              return { ok: true, rpcRes: delOutcome.result };
            }
            if (delOutcome.confirmedNotExecuted) {
              return {
                ok: false,
                errorPayload: {
                  ok: false,
                  error: delOutcome.error || '删除原排队消息被服务端拒绝，已保留原排队项'
                }
              };
            }
            const stillQueued = typeof verifyOriginalStillQueued === 'function'
              ? await verifyOriginalStillQueued().catch(() => null)
              : null;
            if (stillQueued === false) {
              if (dispatchKey) dispatchedQueueDeletes.delete(dispatchKey);
              editedText = restoredText;
              return { ok: true, verifiedAfterUnknownDelete: true, rpcRes: { verifiedDeleted: true } };
            }
            if (stillQueued === true) {
              return {
                ok: false,
                errorPayload: {
                  ok: false,
                  error: delOutcome.error || '删除原排队消息响应超时，经核验原项仍在队列中，请重试'
                }
              };
            }
            editedText = restoredText;
            return {
              ok: false,
              errorPayload: {
                ok: false,
                outcomeUnknown: true,
                textPreserved: true,
                error: '删除原排队消息响应超时且无法确认原项状态，已保留恢复的文本以避免丢失',
                actionResult: {
                  ok: false,
                  outcomeUnknown: true,
                  textPreserved: true,
                  action: actionName,
                  cascadeId,
                  ...(recKey ? { recoveryKey: recKey } : {}),
                  editedText: restoredText
                }
              }
            };
          };
          const runQueuedDomFallback = async (domAct, sendAllFlag, overrides = {}) => {
            const rawIdx = overrides.domIndex !== undefined ? overrides.domIndex : payload?.domIndex;
            const hasExplicitIdx = rawIdx !== undefined && rawIdx !== null && rawIdx !== '' && Number.isInteger(Number(rawIdx));
            const resolvedDomIdx = hasExplicitIdx ? Number(rawIdx) : undefined;
            const rawExpCount = overrides.expectedQueueCount !== undefined ? overrides.expectedQueueCount : payload?.expectedQueueCount;
            const hasExpCount = rawExpCount !== undefined && rawExpCount !== null && rawExpCount !== '' && Number.isInteger(Number(rawExpCount)) && Number(rawExpCount) > 0;
            const resolvedText = overrides.text !== undefined ? String(overrides.text) : editedText;
            if (hasCascadeInflightQueueSend(cascadeId) || inflightDomQueueCascades.has(cascadeId)) {
              sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
                ok: false,
                outcomeUnknown: true,
                error: '当前会话存在正在派发中的排队操作，已阻止并发桌面端回退操作以避免重复发送或冲突'
              }));
              return false;
            }
            if (domAct === 'send-queued-dom') {
              const unresolved = getCascadeUnresolvedQueueSummary(cascadeId);
              if (unresolved.hasAny) {
                if (sendAllFlag !== false) {
                  sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
                    ok: false,
                    outcomeUnknown: true,
                    error: '当前会话存在发送结果未知或待移除的已发送排队项，已阻止桌面端全量回退发送以避免重复发送；请先核对或撤回对应排队项'
                  }));
                  return false;
                }
                const targetNormText = normalizeQueueDedupText(resolvedText);
                const hasProvenDistinctId = Boolean(
                  messageId &&
                  !/^opt-/i.test(messageId) &&
                  !unresolved.hasEvicted &&
                  !unresolved.hasNonMsgKey &&
                  !unresolved.msgIds.has(messageId) &&
                  (!targetNormText || !unresolved.normTexts.has(targetNormText))
                );
                if (!hasProvenDistinctId) {
                  sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
                    ok: false,
                    outcomeUnknown: true,
                    error: '当前会话存在未决排队发送状态且无法确认目标项独立身份，已阻止桌面端回退发送以避免重复发送'
                  }));
                  return false;
                }
              }
            }
            const recordDomSendUnknownIfNeeded = (confirmedNotExec) => {
              if (domAct !== 'send-queued-dom' || confirmedNotExec) return;
              if (sendAllFlag !== false) {
                if (cascadeId) addBoundedCascadeSet(cascadesWithUnknownDomSend, cascadeId);
              } else {
                const domUnknownKey = messageId
                  ? `${cascadeId}::msg:${messageId}`
                  : `${cascadeId}::dom:${optDomMessageId || (resolvedDomIdx !== undefined ? resolvedDomIdx : 'single')}`;
                markUnknownQueueSend(
                  domUnknownKey,
                  '此前桌面端队列立即发送响应超时或结果未知，已阻止重复发送，请先刷新核对会话消息',
                  resolvedText
                );
              }
            };
            inflightDomQueueCascades.add(cascadeId);
            let domRes = null;
            try {
              domRes = await performAction({
                action: domAct,
                clientId,
                targetId: effectiveTargetId || undefined,
                conversationId: cascadeId,
                ...((messageId || optDomMessageId) ? { messageId: messageId || optDomMessageId } : {}),
                ...(resolvedDomIdx !== undefined && resolvedDomIdx >= 0 ? { domIndex: resolvedDomIdx } : {}),
                ...(hasExpCount ? { expectedQueueCount: Number(rawExpCount) } : {}),
                ...(payload?.hasMedia ? { hasMedia: true } : {}),
                sendAll: sendAllFlag,
                text: resolvedText
              });
            } catch (domErr) {
              const errConfirmedNotExec = Boolean(domErr?.confirmedNotExecuted === true);
              recordDomSendUnknownIfNeeded(errConfirmedNotExec);
              sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
                ok: false,
                ...(domAct === 'send-queued-dom'
                  ? (errConfirmedNotExec ? { confirmedNotExecuted: true } : { outcomeUnknown: true })
                  : {}),
                error: domErr?.message || '桌面端队列操作失败'
              }));
              return false;
            } finally {
              inflightDomQueueCascades.delete(cascadeId);
            }
            if (!domRes?.ok) {
              const resConfirmedNotExec = Boolean(
                domRes?.confirmedNotExecuted === true ||
                domRes?.actionResult?.confirmedNotExecuted === true
              );
              recordDomSendUnknownIfNeeded(resConfirmedNotExec);
              sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
                ok: false,
                ...(domAct === 'send-queued-dom'
                  ? (resConfirmedNotExec ? { confirmedNotExecuted: true } : { outcomeUnknown: true })
                  : {}),
                ...(domRes?.mediaRecoveryUnavailable || domRes?.actionResult?.mediaRecoveryUnavailable ? { mediaRecoveryUnavailable: true } : {}),
                error: domRes?.error || domRes?.actionResult?.error || '电脑端队列操作未能生效，请重试'
              }));
              return false;
            }
            if (typeof domRes?.actionResult?.editedText === 'string') {
              editedText = domRes.actionResult.editedText;
            }
            if (Array.isArray(domRes?.actionResult?.editedAttachments)) {
              editedAttachments = domRes.actionResult.editedAttachments;
            }
            if (Array.isArray(domRes?.actionResult?.stageableAttachments) && domRes.actionResult.stageableAttachments.length) {
              const domSourceKey = messageId ? `${cascadeId}::msg:${messageId}` : '';
              appendStagedEditUploads(stageKey, domRes.actionResult.stageableAttachments, domSourceKey ? { sourceKey: domSourceKey } : {});
            }
            usedDomFallback = true;
            return true;
          };
          const respondPartialSendDeleteFailure = async (extraIds = {}, errMsg = '') => {
            historyManager.invalidateSession?.(cascadeId);
            const partialSnap = await fetchSnapshot(effectiveTargetId, {
              conversationId: cascadeId,
              clientId,
              convLimit: 100,
              msgLimit: 30,
              bypassCache: true,
              bypassCatalogCache: true
            }).catch(() => null);
            const usageSummary = (partialSnap && partialSnap.ok !== false && !partialSnap.usageSummary) ? await getCachedUsageSummary() : null;
            const enrichedPartial = enrichSnapshotPayload(partialSnap, config, activeTunnelUrl, clientId, usageSummary);
            const finalErr = errMsg || '消息已立即发送，但移除原排队项失败；再次点击将仅重试移除而不重复发送';
            sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
              ok: false,
              partialSuccess: true,
              sent: true,
              deleteFailed: true,
              error: finalErr,
              actionResult: {
                ok: false,
                partialSuccess: true,
                sent: true,
                deleteFailed: true,
                action: actionName,
                cascadeId,
                ...extraIds
              },
              snapshot: enrichedPartial
            }));
          };
          const sendSingleQueuedWithCheckedDelete = async ({ dispatchKey, text, hasMedia, deleteMethod, deleteBody, dispatchMeta }) => {
            if (inflightDomQueueCascades.has(cascadeId) || cascadesWithUnknownDomSend.has(cascadeId)) {
              return {
                ok: false,
                sendFailed: true,
                confirmedNotExecuted: false,
                outcomeUnknown: true,
                error: inflightDomQueueCascades.has(cascadeId)
                  ? '当前会话存在正在执行的桌面端队列发送操作，已阻止并发直发以避免重复发送'
                  : '当前会话此前桌面端队列发送响应超时或结果未知，已阻止重复发送，请先刷新核对会话消息'
              };
            }
            if (dispatchKey && inflightQueueDispatches.has(dispatchKey)) {
              const sharedOut = await inflightQueueDispatches.get(dispatchKey);
              if (sharedOut?.ok) {
                return { ...sharedOut, deduplicatedRetry: true };
              }
              if (sharedOut?.needsDomFallback || sharedOut?.confirmedNotExecuted) {
                return {
                  ok: false,
                  sendFailed: true,
                  confirmedNotExecuted: false,
                  deduplicatedInflight: true,
                  error: '同一排队消息已有并发发送请求正在处理，已阻止重复回退发送'
                };
              }
              return { ...sharedOut, deduplicatedInflight: true };
            }
            const runSingleDispatch = async () => {
              if (dispatchedQueueDeletes.has(dispatchKey)) {
                const delRetryOutcome = await callLsRpcDetailed(deleteMethod, deleteBody, rpcTimeoutMs);
                if (!delRetryOutcome.ok) {
                  return {
                    ok: false,
                    partialSuccess: true,
                    error: delRetryOutcome.error || '消息此前已发送，重试移除原排队项仍失败；请稍后再试，不会重复发送'
                  };
                }
                dispatchedQueueDeletes.delete(dispatchKey);
                unknownDispatchedQueueSends.delete(dispatchKey);
                return { ok: true, rpcRes: delRetryOutcome.result, deduplicatedRetry: true };
              }
              if (isEvictedDispatchedQueueDelete(dispatchKey)) {
                return {
                  ok: false,
                  sendFailed: true,
                  confirmedNotExecuted: false,
                  deduplicatedUnknownSend: true,
                  error: '该排队消息此前已发送但移除状态记录已归档，已阻止重复发送，请先撤回或核对会话消息'
                };
              }
              const priorUnknownErr = getUnknownQueueSendError(dispatchKey);
              if (priorUnknownErr) {
                return {
                  ok: false,
                  sendFailed: true,
                  confirmedNotExecuted: false,
                  deduplicatedUnknownSend: true,
                  error: priorUnknownErr
                };
              }
              if (hasMedia || !String(text || '').trim()) {
                return { ok: false, needsDomFallback: true };
              }
              const cascadeConfig = historyManager.getCachedUserConfig?.(cascadeId) || null;
              const sendOutcome = await callLsRpcDetailed(
                'SendUserCascadeMessage',
                {
                  cascadeId,
                  items: [{ text: String(text) }],
                  deliveryStrategy: 'MESSAGE_DELIVERY_STRATEGY_NEXT_INVOCATION',
                  ...(cascadeConfig ? { cascadeConfig } : {})
                },
                rpcTimeoutMs
              );
              if (!sendOutcome.ok) {
                if (!sendOutcome.confirmedNotExecuted) {
                  markUnknownQueueSend(
                    dispatchKey,
                    '该排队消息此前立即发送响应超时或结果未知，已阻止重复发送，请先刷新核对会话消息',
                    String(text)
                  );
                }
                return {
                  ok: false,
                  sendFailed: true,
                  confirmedNotExecuted: Boolean(sendOutcome.confirmedNotExecuted),
                  error: sendOutcome.error || '立即发送排队消息失败'
                };
              }
              const delOutcome = await callLsRpcDetailed(deleteMethod, deleteBody, rpcTimeoutMs);
              if (!delOutcome.ok) {
                markDispatchedQueueDelete(dispatchKey, String(text), dispatchMeta);
                return {
                  ok: false,
                  partialSuccess: true,
                  error: delOutcome.error || '消息已立即发送，但移除原排队项失败；再次点击将仅重试移除而不重复发送'
                };
              }
              dispatchedQueueDeletes.delete(dispatchKey);
              unknownDispatchedQueueSends.delete(dispatchKey);
              return { ok: true, rpcRes: sendOutcome.result, deduplicatedRetry: false };
            };
            if (!dispatchKey) {
              return await runSingleDispatch();
            }
            const dispatchPromise = runSingleDispatch();
            inflightQueueDispatches.set(dispatchKey, dispatchPromise);
            try {
              return await dispatchPromise;
            } finally {
              if (inflightQueueDispatches.get(dispatchKey) === dispatchPromise) {
                inflightQueueDispatches.delete(dispatchKey);
              }
            }
          };
          if (messageId) {
            const dispatchKey = `${cascadeId}::msg:${messageId}`;
            if (actionName === 'delete-queued-message') {
              rpcRes = await callLsRpc('DeleteAgentMessage', { messageId, recipient: cascadeId }, rpcTimeoutMs);
              if (rpcRes !== null && rpcRes !== false) {
                dispatchedQueueDeletes.delete(dispatchKey);
                unknownDispatchedQueueSends.delete(dispatchKey);
              }
            } else if (actionName === 'edit-queued-message') {
              const pendingRec = await historyManager.resolvePendingMessageForEdit(cascadeId, messageId, {
                localApiConnect: options.localApiConnect,
                fetchPendingAgentMessages: options.fetchPendingAgentMessages
              }).catch(() => null);
              const rawEntriesFromRec = pendingRec?.ui ? extractRawMediaEntriesFromUserInput(pendingRec.ui) : [];
              const baseEditText = String(pendingRec?.text || editedText || '');
              const itemHasMedia = Boolean(
                payload?.hasMedia ||
                pendingRec?.hasMedia ||
                rawEntriesFromRec.length > 0 ||
                hasMediaMarkerText(baseEditText)
              );
              const verifyMsgStillQueued = async () => {
                historyManager.invalidateSession?.(cascadeId);
                const freshList = await historyManager.fetchPendingAgentMessages?.(cascadeId, {
                  localApiConnect: options.localApiConnect,
                  fetchPendingAgentMessages: options.fetchPendingAgentMessages,
                  bypassCache: true
                }).catch(() => null);
                if (!Array.isArray(freshList)) return null;
                return freshList.some((item) => item && String(item.messageId || item.id || '').trim() === messageId);
              };
              if (itemHasMedia) {
                const recovered = await restoreMediaAndDeleteQueued({
                  rawUi: pendingRec?.ui || null,
                  fallbackText: baseEditText,
                  deleteMethod: 'DeleteAgentMessage',
                  deleteBody: { messageId, recipient: cascadeId },
                  dispatchKey,
                  verifyOriginalStillQueued: verifyMsgStillQueued
                });
                if (!recovered.ok) {
                  sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify(recovered.errorPayload));
                  return;
                }
                rpcRes = recovered.rpcRes;
              } else {
                const recoveredText = await deleteQueuedTextForEdit({
                  text: baseEditText,
                  deleteMethod: 'DeleteAgentMessage',
                  deleteBody: { messageId, recipient: cascadeId },
                  dispatchKey,
                  verifyOriginalStillQueued: verifyMsgStillQueued
                });
                if (!recoveredText.ok) {
                  sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify(recoveredText.errorPayload));
                  return;
                }
                rpcRes = recoveredText.rpcRes;
              }
            } else {
              const outcome = await sendSingleQueuedWithCheckedDelete({
                dispatchKey,
                text: editedText,
                hasMedia: Boolean(payload?.hasMedia),
                deleteMethod: 'DeleteAgentMessage',
                deleteBody: { messageId, recipient: cascadeId }
              });
              if (outcome.partialSuccess) {
                await respondPartialSendDeleteFailure({ messageId }, outcome.error);
                return;
              }
              if (outcome.ok) {
                rpcRes = outcome.rpcRes;
                deduplicatedRetry = Boolean(outcome.deduplicatedRetry);
              } else if (outcome.needsDomFallback || outcome.confirmedNotExecuted) {
                const okDom = await runQueuedDomFallback('send-queued-dom', false);
                if (!okDom) return;
              } else {
                sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
                  ok: false,
                  outcomeUnknown: true,
                  error: '立即发送请求超时或结果未知，已阻止自动补发以避免重复发送，请核对后再试'
                }));
                return;
              }
            }
          } else if (isDomQueueSource) {
            const domAct = actionName === 'delete-queued-message'
              ? 'delete-queued-dom'
              : (actionName === 'edit-queued-message' ? 'edit-queued-dom' : 'send-queued-dom');
            const okDom = await runQueuedDomFallback(domAct, actionName === 'send-queued-messages' ? (payload?.sendAll !== false) : undefined);
            if (!okDom) return;
          } else if (actionName === 'delete-queued-message') {
            const rawStep = payload?.stepIndex;
            const isValidStep = (typeof rawStep === 'number' && Number.isInteger(rawStep) && rawStep >= 0)
              || (typeof rawStep === 'string' && /^\d+$/.test(rawStep.trim()));
            const stepIndex = isValidStep ? Number(rawStep) : -1;
            if (!isValidStep || !Number.isSafeInteger(stepIndex) || stepIndex < 0) {
              sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({ ok: false, error: '缺少有效的排队标识 messageId 或 stepIndex' }));
              return;
            }
            const hasDelIdentityHint = Boolean(
              (typeof payload?.text === 'string' && payload.text.trim()) ||
              payload?.hasMedia === true ||
              String(payload?.mediaSig || '').trim()
            );
            if (hasDelIdentityHint) {
              const trajOutcome = await callLsRpcDetailed('GetCascadeTrajectory', { cascadeId, trajectoryVerbosity: 3 }, rpcTimeoutMs, { idempotent: true });
              const trajSteps = trajOutcome.ok ? trajOutcome.result?.trajectory?.steps : null;
              if (!trajOutcome.ok || !Array.isArray(trajSteps)) {
                sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
                  ok: false,
                  outcomeUnknown: true,
                  error: '无法验证目标排队步骤状态，已取消撤回以防误删'
                }));
                return;
              }
              const trajContainer = trajOutcome.result?.trajectory || trajOutcome.result;
              const qList = extractQueuedMessagesFromTrajectorySteps(trajSteps, trajContainer);
              const matchedQ = qList.find((q) => q && q.stepIndex === stepIndex) || null;
              const extraList = Array.isArray(trajContainer?.queuedSteps)
                ? trajContainer.queuedSteps
                : (Array.isArray(trajContainer?.queued_steps) ? trajContainer.queued_steps : []);
              const directExtraStep = extraList.find((qs) => qs && Number(qs.stepIndex ?? qs.step_index) === stepIndex) || null;
              const directQueuedStep = isQueuedTrajectoryUserStep(trajSteps[stepIndex]) ? trajSteps[stepIndex] : null;
              if (!matchedQ && !directQueuedStep && !directExtraStep) {
                sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
                  ok: false,
                  error: '目标步骤已不在排队中，已取消撤回'
                }));
                return;
              }
              const targetUi = directQueuedStep?.userInput || directExtraStep?.userInput || directExtraStep?.user_input || directExtraStep || null;
              const idCheck = verifyStepIndexTargetIdentity(targetUi, matchedQ, payload);
              if (!idCheck.ok) {
                sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
                  ok: false,
                  outcomeUnknown: true,
                  error: idCheck.error
                }));
                return;
              }
            }
            rpcRes = await callLsRpc('DeleteQueuedUserInputStep', { cascadeId, stepIndex }, rpcTimeoutMs);
            if (rpcRes !== null && rpcRes !== false) {
              dispatchedQueueDeletes.delete(`${cascadeId}::step:${stepIndex}`);
            }
          } else if (actionName === 'edit-queued-message') {
            const rawStep = payload?.stepIndex;
            const isValidStep = (typeof rawStep === 'number' && Number.isInteger(rawStep) && rawStep >= 0)
              || (typeof rawStep === 'string' && /^\d+$/.test(rawStep.trim()));
            const stepIndex = isValidStep ? Number(rawStep) : -1;
            if (!isValidStep || !Number.isSafeInteger(stepIndex) || stepIndex < 0) {
              sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({ ok: false, error: '缺少有效的排队标识 messageId 或 stepIndex' }));
              return;
            }
            const dispatchKey = `${cascadeId}::step:${stepIndex}`;
            const trajOutcome = await callLsRpcDetailed('GetCascadeTrajectory', { cascadeId, trajectoryVerbosity: 3 }, rpcTimeoutMs, { idempotent: true });
            const trajSteps = trajOutcome.ok ? trajOutcome.result?.trajectory?.steps : null;
            if (!trajOutcome.ok || !Array.isArray(trajSteps)) {
              sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
                ok: false,
                error: '无法验证目标排队步骤状态，已取消编辑以防误删'
              }));
              return;
            }
            const trajContainer = trajOutcome.result?.trajectory || trajOutcome.result;
            const qList = extractQueuedMessagesFromTrajectorySteps(trajSteps, trajContainer);
            const matchedQ = qList.find((q) => q && q.stepIndex === stepIndex) || null;
            const extraList = Array.isArray(trajContainer?.queuedSteps)
              ? trajContainer.queuedSteps
              : (Array.isArray(trajContainer?.queued_steps) ? trajContainer.queued_steps : []);
            const directExtraStep = extraList.find((qs) => qs && Number(qs.stepIndex ?? qs.step_index) === stepIndex) || null;
            const directQueuedStep = isQueuedTrajectoryUserStep(trajSteps[stepIndex]) ? trajSteps[stepIndex] : null;
            if (!matchedQ && !directQueuedStep && !directExtraStep) {
              sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
                ok: false,
                error: '目标步骤已不在排队中，已取消编辑'
              }));
              return;
            }
            const targetStepObj = directQueuedStep || directExtraStep || null;
            const targetUi = directQueuedStep?.userInput || directExtraStep?.userInput || directExtraStep?.user_input || directExtraStep || null;
            const idCheck = verifyStepIndexTargetIdentity(targetUi, matchedQ, payload);
            if (!idCheck.ok) {
              sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
                ok: false,
                outcomeUnknown: true,
                error: idCheck.error
              }));
              return;
            }
            const baseEditText = targetUi ? formatTrajectoryUserInput(targetUi) : String(matchedQ?.text || editedText || '');
            const rawEntriesFromStep = extractRawMediaEntriesFromUserInput(targetUi);
            const itemHasMedia = Boolean(
              payload?.hasMedia ||
              matchedQ?.hasMedia ||
              (Array.isArray(matchedQ?.images) && matchedQ.images.length > 0) ||
              rawEntriesFromStep.length > 0 ||
              hasMediaMarkerText(baseEditText)
            );
            const targetStepFp = buildQueuedStepFingerprint(targetUi, baseEditText);
            const stableStepRecoveryKey = `${cascadeId}::stepfp:${targetStepFp}`;
            const preDeleteFps = collectQueuedStepFingerprints(trajSteps, trajContainer);
            const preDeleteSameFpCount = preDeleteFps.filter((x) => x.fp === targetStepFp).length;
            const editStepIdentityToken = extractQueuedStepIdentityToken(targetStepObj, targetUi);
            const editContinuityMeta = {
              originalStepIndex: stepIndex,
              preSameFpCount: Math.max(1, preDeleteSameFpCount),
              preTotalSteps: trajSteps.length,
              stepIdentityToken: editStepIdentityToken
            };
            const verifyStepStillQueued = async () => {
              const recheck = await callLsRpcDetailed('GetCascadeTrajectory', { cascadeId, trajectoryVerbosity: 3 }, rpcTimeoutMs, { idempotent: true });
              const recheckSteps = recheck.ok ? recheck.result?.trajectory?.steps : null;
              if (!recheck.ok || !Array.isArray(recheckSteps)) return null;
              const recheckContainer = recheck.result?.trajectory || recheck.result;
              const postDeleteFps = collectQueuedStepFingerprints(recheckSteps, recheckContainer);
              const matchingPost = postDeleteFps.filter((x) => x.fp === targetStepFp);
              if (matchingPost.length === 0) return false;
              const stillAtSameIndex = matchingPost.some((x) => x.stepIndex === stepIndex);
              if (stillAtSameIndex && matchingPost.length >= Math.max(1, preDeleteSameFpCount)) {
                return true;
              }
              // 仍有同内容排队项存在（例如前序步骤并发删除导致原项前移，或存在同文副本无法唯一定位）→ 无法确认已删，返回未知以保留文本/附件
              return null;
            };
            if (itemHasMedia) {
              const recovered = await restoreMediaAndDeleteQueued({
                rawUi: targetUi,
                fallbackText: baseEditText,
                deleteMethod: 'DeleteQueuedUserInputStep',
                deleteBody: { cascadeId, stepIndex },
                dispatchKey,
                sourceKey: stableStepRecoveryKey,
                pendingRetryMeta: editContinuityMeta,
                checkPendingCollision: (prevMeta) => hasStepIdentityContinuity(prevMeta, {
                  stepIndex,
                  sameFpCount: preDeleteSameFpCount,
                  totalSteps: trajSteps.length,
                  stepIdentityToken: editStepIdentityToken
                }),
                verifyOriginalStillQueued: verifyStepStillQueued
              });
              if (!recovered.ok) {
                sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify(recovered.errorPayload));
                return;
              }
              rpcRes = recovered.rpcRes;
            } else {
              const recoveredText = await deleteQueuedTextForEdit({
                text: baseEditText || editedText,
                deleteMethod: 'DeleteQueuedUserInputStep',
                deleteBody: { cascadeId, stepIndex },
                dispatchKey,
                sourceKey: stableStepRecoveryKey,
                verifyOriginalStillQueued: verifyStepStillQueued
              });
              if (!recoveredText.ok) {
                sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify(recoveredText.errorPayload));
                return;
              }
              rpcRes = recoveredText.rpcRes;
            }
          } else if (actionName === 'send-queued-messages' && payload?.sendAll === false) {
            const rawStep = payload?.stepIndex;
            const isValidStep = (typeof rawStep === 'number' && Number.isInteger(rawStep) && rawStep >= 0)
              || (typeof rawStep === 'string' && /^\d+$/.test(rawStep.trim()));
            const stepIndex = isValidStep ? Number(rawStep) : -1;
            if (!isValidStep || !Number.isSafeInteger(stepIndex) || stepIndex < 0) {
              sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({ ok: false, error: '缺少有效的排队标识 messageId 或 stepIndex' }));
              return;
            }
            const reqTextNorm = stripDisplayMediaSuffixFromQueuedText(editedText, true).replace(/\s+/g, ' ').trim();
            let itemText = editedText.trim();
            let itemHasMedia = Boolean(payload?.hasMedia);
            let verifiedDomIdx = (payload?.domIndex !== undefined && payload?.domIndex !== null && payload?.domIndex !== '' && Number.isInteger(Number(payload.domIndex)))
              ? Number(payload.domIndex)
              : undefined;
            let expectedQueueCount = 0;
            // 无论首次发送还是部分成功重试，均先拉取最新轨迹核验目标步骤真实身份，防止索引被其他项占用误删或前移后重复发送
            const trajOutcome = await callLsRpcDetailed('GetCascadeTrajectory', { cascadeId, trajectoryVerbosity: 3 }, rpcTimeoutMs, { idempotent: true });
            const trajSteps = trajOutcome.ok ? trajOutcome.result?.trajectory?.steps : null;
            if (!trajOutcome.ok || !Array.isArray(trajSteps)) {
              sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
                ok: false,
                outcomeUnknown: true,
                error: '无法验证目标排队步骤状态，已取消操作以防误删或重复发送'
              }));
              return;
            }
            const trajContainer = trajOutcome.result?.trajectory || trajOutcome.result;
            const qList = extractQueuedMessagesFromTrajectorySteps(trajSteps, trajContainer);
            const qPos = qList.findIndex((q) => q && q.stepIndex === stepIndex);
            const matchedQ = qPos >= 0 ? qList[qPos] : null;
            const extraList = Array.isArray(trajContainer?.queuedSteps)
              ? trajContainer.queuedSteps
              : (Array.isArray(trajContainer?.queued_steps) ? trajContainer.queued_steps : []);
            const directExtraStep = extraList.find((qs) => qs && Number(qs.stepIndex ?? qs.step_index) === stepIndex) || null;
            const directQueuedStep = isQueuedTrajectoryUserStep(trajSteps[stepIndex]) ? trajSteps[stepIndex] : null;
            if (!matchedQ && !directQueuedStep && !directExtraStep) {
              sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
                ok: false,
                error: '目标步骤已不在排队中，已取消发送以防重复发送'
              }));
              return;
            }
            const targetUi = directQueuedStep?.userInput || directExtraStep?.userInput || directExtraStep?.user_input || directExtraStep || null;
            if (matchedQ) {
              const qText = String(matchedQ.text || '').trim();
              if (qText) itemText = qText;
              itemHasMedia = itemHasMedia || Boolean(matchedQ.hasMedia) || (Array.isArray(matchedQ.images) && matchedQ.images.length > 0);
              if (verifiedDomIdx === undefined && qPos >= 0) verifiedDomIdx = qPos;
              if (qPos >= 0) expectedQueueCount = qList.length;
            } else if (targetUi) {
              const dText = formatTrajectoryUserInput(targetUi);
              if (dText) itemText = dText;
              itemHasMedia = itemHasMedia || extractTrajectoryUserAttachments(targetUi).length > 0;
            }
            const sendIdCheck = verifyStepIndexTargetIdentity(targetUi, matchedQ, payload);
            if (!sendIdCheck.ok) {
              sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
                ok: false,
                outcomeUnknown: true,
                error: sendIdCheck.error
              }));
              return;
            }
            const targetStepObj = directQueuedStep || directExtraStep || null;
            const stepFp = buildQueuedStepFingerprint(targetUi, itemText);
            const liveFpsForSend = collectQueuedStepFingerprints(trajSteps, trajContainer);
            const liveSameFpCount = liveFpsForSend.filter((x) => x.fp === stepFp).length;
            const sendStepIdentityToken = extractQueuedStepIdentityToken(targetStepObj, targetUi);
            const dispatchKey = `${cascadeId}::stepfp:${stepFp}`;
            const existingDispatchedRec = getDispatchedQueueDelete(dispatchKey);
            if (existingDispatchedRec) {
              // 仅在具备原目标身份连续性证据时才允许仅重试删除；否则（多条同文、或原项已删新入队同内容 B 替换）一律停止删除防止误删未发送项
              const continuous = hasStepIdentityContinuity(existingDispatchedRec, {
                stepIndex,
                sameFpCount: liveSameFpCount,
                totalSteps: trajSteps.length,
                stepIdentityToken: sendStepIdentityToken
              });
              if (!continuous) {
                sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
                  ok: false,
                  outcomeUnknown: true,
                  error: '无法确认当前排队项与此前已发送待删项为同一消息（可能存在同内容新消息或并发变更），已停止操作以防误删或重复发送'
                }));
                return;
              }
            }
            if (!itemText && !itemHasMedia && !existingDispatchedRec) {
              sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({ ok: false, error: '未找到指定排队步骤或内容为空' }));
              return;
            }
            const outcome = await sendSingleQueuedWithCheckedDelete({
              dispatchKey,
              text: itemText,
              hasMedia: itemHasMedia,
              deleteMethod: 'DeleteQueuedUserInputStep',
              deleteBody: { cascadeId, stepIndex },
              dispatchMeta: {
                originalStepIndex: stepIndex,
                preSameFpCount: Math.max(1, liveSameFpCount),
                preTotalSteps: trajSteps.length,
                stepIdentityToken: sendStepIdentityToken
              }
            });
            if (outcome.partialSuccess) {
              await respondPartialSendDeleteFailure({ stepIndex }, outcome.error);
              return;
            }
            if (outcome.ok) {
              rpcRes = outcome.rpcRes;
              deduplicatedRetry = Boolean(outcome.deduplicatedRetry);
            } else if (outcome.needsDomFallback || outcome.confirmedNotExecuted) {
              const coreText = stripMediaMarkerForMatch(itemText);
              if (verifiedDomIdx === undefined && !coreText) {
                sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
                  ok: false,
                  error: '无法确认目标媒体排队项的桌面映射，已取消发送以防误发'
                }));
                return;
              }
              const okDom = await runQueuedDomFallback('send-queued-dom', false, {
                ...(verifiedDomIdx !== undefined ? { domIndex: verifiedDomIdx } : {}),
                ...(expectedQueueCount > 0 ? { expectedQueueCount } : {}),
                text: coreText || itemText
              });
              if (!okDom) return;
            } else {
              sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
                ok: false,
                outcomeUnknown: true,
                error: '立即发送请求超时或结果未知，已阻止自动补发以避免重复发送，请核对后再试'
              }));
              return;
            }
          } else {
            // 全部立即发送：优先保留 SendAllQueuedMessages 契约；
            // 当服务端明确返回 confirmedNotExecuted（如 Antigravity 2.35+ 报 deprecated (error ID: ...) / unimplemented）时：
            // 1) 若全部待发项均为具备真实服务端 messageId 的纯文本排队消息，优先逐条走与单条 → 一致的 SendUserCascadeMessage + DeleteAgentMessage 直发（支持隔离后台会话、无需切换桌面窗口）；
            // 2) 含媒体或仅携带 messageIds/hasDomQueued 时安全回退桌面端 send-queued-dom(sendAll:true)；
            // 3) 若返回 null/超时/未知错误，严格 fail-closed 严禁补发！
            if (inflightDomQueueCascades.has(cascadeId) || cascadesWithUnknownDomSend.has(cascadeId)) {
              sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
                ok: false,
                outcomeUnknown: true,
                error: inflightDomQueueCascades.has(cascadeId)
                  ? '当前会话存在正在执行的桌面端队列发送操作，已阻止并发全发以避免重复发送'
                  : '当前会话此前桌面端队列发送响应超时或结果未知，已阻止重复发送，请先刷新核对会话消息'
              }));
              return;
            }
            const sendAllOutcome = await callLsRpcDetailed('SendAllQueuedMessages', { cascadeId }, rpcTimeoutMs);
            if (sendAllOutcome.ok) {
              rpcRes = sendAllOutcome.result;
            } else if (sendAllOutcome.confirmedNotExecuted) {
              const rawQueuedItems = Array.isArray(payload?.queuedItems) ? payload.queuedItems.filter((it) => it && typeof it === 'object') : [];
              const canQueryLivePending = Boolean(
                typeof options.fetchPendingAgentMessages === 'function' ||
                options.localApiConnect ||
                globalThis.__AG_REMOTE_TEST_API__ ||
                !isCatalogTestEnv()
              );
              let pendingQueryFailed = false;
              const livePending = await historyManager.fetchPendingAgentMessages?.(cascadeId, {
                localApiConnect: options.localApiConnect,
                fetchPendingAgentMessages: options.fetchPendingAgentMessages,
                bypassCache: true
              }).catch(() => {
                pendingQueryFailed = true;
                return null;
              });
              if (pendingQueryFailed || (canQueryLivePending && !Array.isArray(livePending))) {
                sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
                  ok: false,
                  outcomeUnknown: true,
                  error: '无法实时核验服务端排队状态，已停止自动回退全发以避免重复发送'
                }));
                return;
              }
              if (Array.isArray(livePending)) {
                if (!livePending.length) {
                  if (payload?.hasDomQueued === true) {
                    const okDom = await runQueuedDomFallback('send-queued-dom', true);
                    if (!okDom) return;
                  } else {
                    sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
                      ok: false,
                      error: '当前已无待发送的排队消息（可能已被发送或撤回）'
                    }));
                    return;
                  }
                } else {
                  const allLivePureText = livePending.every((lp) => {
                    const mid = String(lp?.messageId || lp?.id || '').trim();
                    const txt = String(lp?.text || '').trim();
                    const hasMedia = Boolean(lp?.hasMedia || (Array.isArray(lp?.images) && lp.images.length > 0));
                    return Boolean(lp?.source === 'agent_state' && mid && !/^opt-/i.test(mid) && txt && !hasMedia);
                  });
                  if (allLivePureText && !payload?.hasDomQueued) {
                    let sentAny = false;
                    let directAllOk = true;
                    let fallbackDomAllowed = false;
                    let batchErrOutcome = null;
                    for (const lp of livePending) {
                      const itMid = String(lp.messageId || lp.id || '').trim();
                      const itTxt = String(lp.text || '');
                      const singleOut = await sendSingleQueuedWithCheckedDelete({
                        dispatchKey: `${cascadeId}::msg:${itMid}`,
                        text: itTxt,
                        hasMedia: false,
                        deleteMethod: 'DeleteAgentMessage',
                        deleteBody: { messageId: itMid, recipient: cascadeId }
                      });
                      if (singleOut.partialSuccess) {
                        await respondPartialSendDeleteFailure({ messageId: itMid }, singleOut.error);
                        return;
                      }
                      if (singleOut.ok) {
                        sentAny = true;
                        rpcRes = singleOut.rpcRes;
                        if (singleOut.deduplicatedRetry) deduplicatedRetry = true;
                        continue;
                      }
                      directAllOk = false;
                      batchErrOutcome = singleOut;
                      if (!sentAny && (singleOut.needsDomFallback || singleOut.confirmedNotExecuted)) {
                        fallbackDomAllowed = true;
                      }
                      break;
                    }
                    if (!directAllOk) {
                      if (fallbackDomAllowed) {
                        const okDom = await runQueuedDomFallback('send-queued-dom', true);
                        if (!okDom) return;
                      } else {
                        let partialFailSnap = null;
                        if (sentAny) {
                          historyManager.invalidateSession?.(cascadeId);
                          const rawPartialFailSnap = await fetchSnapshot(effectiveTargetId, {
                            conversationId: cascadeId,
                            clientId,
                            convLimit: 100,
                            msgLimit: 30,
                            bypassCache: true,
                            bypassCatalogCache: true
                          }).catch(() => null);
                          if (rawPartialFailSnap && rawPartialFailSnap.ok !== false) {
                            const partialUsage = !rawPartialFailSnap.usageSummary ? await getCachedUsageSummary() : null;
                            partialFailSnap = enrichSnapshotPayload(rawPartialFailSnap, config, activeTunnelUrl, clientId, partialUsage);
                          }
                        }
                        sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
                          ok: false,
                          ...(sentAny ? { partialSuccess: true, sent: true } : {}),
                          ...(batchErrOutcome?.confirmedNotExecuted ? {} : { outcomeUnknown: true }),
                          error: batchErrOutcome?.error || '立即发送排队消息超时或结果未知，已阻止继续自动补发以避免重复发送',
                          ...(partialFailSnap ? { snapshot: partialFailSnap } : {})
                        }));
                        return;
                      }
                    }
                  } else {
                    const okDom = await runQueuedDomFallback('send-queued-dom', true);
                    if (!okDom) return;
                  }
                }
              } else if (messageIds.length > 0 || payload?.hasDomQueued === true || rawQueuedItems.length > 0) {
                const okDom = await runQueuedDomFallback('send-queued-dom', true);
                if (!okDom) return;
              } else {
                sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
                  ok: false,
                  error: sendAllOutcome.error || '本机 LanguageServer 队列操作失败'
                }));
                return;
              }
            } else {
              sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
                ok: false,
                outcomeUnknown: true,
                error: '本机 LanguageServer 队列操作调用超时或结果未知，已阻止自动补发以避免重复发送'
              }));
              return;
            }
          }
          if (!usedDomFallback && (rpcRes === null || rpcRes === false)) {
            sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({ ok: false, error: '电脑端后台队列服务暂时无响应或超时，请稍后重试' }));
            return;
          }
          historyManager.invalidateSession?.(cascadeId);
          const snap = await fetchSnapshot(effectiveTargetId, {
            conversationId: cascadeId,
            clientId,
            convLimit: 100,
            msgLimit: 30,
            bypassCache: true,
            bypassCatalogCache: true
          });
          const usageSummary = (snap && snap.ok !== false && !snap.usageSummary) ? await getCachedUsageSummary() : null;
          const enriched = enrichSnapshotPayload(snap, config, activeTunnelUrl, clientId, usageSummary);
          const hasRemainingDomQueued = Boolean(
            actionName === 'send-queued-messages' &&
            payload?.hasDomQueued === true &&
            !usedDomFallback &&
            Array.isArray(snap?.queuedMessages) &&
            snap.queuedMessages.some((q) => q && q.source === 'dom')
          );
          sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
            ok: true,
            actionResult: {
              ok: true,
              action: actionName,
              cascadeId,
              ...(deduplicatedRetry ? { deduplicatedRetry: true } : {}),
              ...(actionName === 'edit-queued-message' && recoveryKey ? { recoveryKey } : {}),
              ...(actionName === 'edit-queued-message' ? { editedText } : {}),
              ...(actionName === 'edit-queued-message' && editedAttachments.length ? { editedAttachments } : {}),
              ...(hasRemainingDomQueued ? { hasRemainingDomQueued: true } : {})
            },
            snapshot: enriched
          }));
          return;
        }

        if (actionName === 'revert-message' || actionName === 'edit-sent-message') {
          const cascadeId = String(payload?.conversationId || session?.conversationId || '').trim();
          const SAFE_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;
          if (!cascadeId || cascadeId === '__new__' || cascadeId === 'new' || !SAFE_ID_RE.test(cascadeId)) {
            sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
              ok: false,
              error: '当前尚未打开有效会话，请先选择一个对话'
            }));
            return;
          }
          const rawStepIndex = payload?.stepIndex;
          const stepIndex = (typeof rawStepIndex === 'number' && Number.isInteger(rawStepIndex) && rawStepIndex >= 0)
            ? rawStepIndex
            : ((typeof rawStepIndex === 'string' && /^\d+$/.test(rawStepIndex.trim())) ? Number(rawStepIndex.trim()) : -1);
          if (!Number.isInteger(stepIndex) || stepIndex < 0) {
            sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
              ok: false,
              error: '缺少有效的消息步骤索引（stepIndex），无法撤回'
            }));
            return;
          }
          const nextText = actionName === 'edit-sent-message' ? String(payload?.text || '').trim() : '';
          if (actionName === 'edit-sent-message') {
            if (!nextText) {
              sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
                ok: false,
                error: '编辑后的消息内容不能为空'
              }));
              return;
            }
            if (nextText.length > 200000) {
              sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
                ok: false,
                error: '编辑后的消息内容过长（最多 200,000 字符）'
              }));
              return;
            }
          }
          const conversationOnly = payload?.conversationOnly !== false;
          if (!conversationOnly && payload?.confirmFileRollback !== true) {
            sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
              ok: false,
              error: '回滚本地代码改动需要明确二次确认'
            }));
            return;
          }
          const activeCatStore = options.catalogStore || defaultCatalogStore;
          const catOpts = options.catalogOptions || {};
          if (activeCatStore?.isSideQuestionId?.(cascadeId, catOpts)) {
            sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
              ok: false,
              error: '副问题不支持主会话撤回或编辑重发'
            }));
            return;
          }
          if (activeCatStore?.isSubagentId?.(cascadeId, catOpts)) {
            sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
              ok: false,
              error: '子任务会话不支持撤回或编辑重发'
            }));
            return;
          }
          const catListed = typeof activeCatStore?.listConversations === 'function'
            ? activeCatStore.listConversations({ ...catOpts, limit: 0, includeArchived: true })
            : null;
          const catConv = Array.isArray(catListed?.conversations)
            ? catListed.conversations.find((c) => c && c.id === cascadeId)
            : null;
          const cachedMeta = activeCatStore?.getCachedTrajectoryMeta?.(cascadeId) || null;
          if (catConv?.archived === true || cachedMeta?.archived === true) {
            sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
              ok: false,
              error: '已归档对话不支持撤回或编辑重发，请先恢复对话'
            }));
            return;
          }
          const stopBeforeRevert = payload?.stopBeforeRevert === true;
          if (!stopBeforeRevert && (catConv?.status === 'running' || cachedMeta?.status === 'running')) {
            sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
              ok: false,
              error: '智能体正在生成中，请等当前回复结束后再操作'
            }));
            return;
          }

          if (inflightRevertCascades.has(cascadeId)) {
            sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
              ok: false,
              error: '该会话已有正在进行的撤回或编辑重发操作，请稍候'
            }));
            return;
          }

          const actionPayload = {
            action: actionName,
            conversationId: cascadeId,
            stepIndex,
            conversationOnly,
            confirmFileRollback: payload?.confirmFileRollback === true,
            ...(stopBeforeRevert ? { stopBeforeRevert: true } : {}),
            ...(actionName === 'edit-sent-message' ? { text: nextText } : {}),
            targetId: effectiveTargetId || undefined,
            clientId,
            restoreDesktop: payload?.restoreDesktop !== false
          };
          inflightRevertCascades.add(cascadeId);
          let result = null;
          let actRes = null;
          let reverted = false;
          let actionOk = false;
          let actErrCode = '';
          let softRecallEligible = false;
          let enrichedSnap = null;
          try {
            result = await performAction(actionPayload);
            actRes = (result && typeof result.actionResult === 'object' && result.actionResult) ? result.actionResult : null;
            reverted = Boolean(actRes?.reverted);
            actionOk = Boolean(result && result.ok !== false && (!actRes || actRes.ok !== false));

            actErrCode = String(actRes?.errorCode || '').trim();
            softRecallEligible = Boolean(!actionOk && conversationOnly && actRes?.softRecallEligible === true);
            if (actionOk || reverted || (stopBeforeRevert && actErrCode === 'step_index_out_of_bounds')) {
              historyManager.invalidateSession?.(cascadeId);
              activeCatStore?.invalidateWaitingProbe?.(cascadeId);
              const refreshedRaw = await fetchSnapshot(effectiveTargetId, {
                conversationId: cascadeId,
                clientId,
                convLimit: 100,
                msgLimit: 30,
                bypassCache: true,
                bypassHistoryCache: true,
                bypassCatalogCache: true
              }).catch(() => null);
              if (refreshedRaw && refreshedRaw.ok !== false) {
                const usageSummary = !refreshedRaw.usageSummary ? await getCachedUsageSummary() : null;
                enrichedSnap = enrichSnapshotPayload(refreshedRaw, config, activeTunnelUrl, clientId, usageSummary);
              } else if (result?.snapshot && result.snapshot.ok !== false) {
                const usageSummary = !result.snapshot.usageSummary ? await getCachedUsageSummary() : null;
                enrichedSnap = enrichSnapshotPayload(result.snapshot, config, activeTunnelUrl, clientId, usageSummary);
              }
            }
          } finally {
            inflightRevertCascades.delete(cascadeId);
          }

          const errMsg = actionOk
            ? ''
            : String(actRes?.error || result?.error || (actionName === 'revert-message' ? '撤回消息失败，请稍后重试' : '编辑重发失败，请稍后重试'));
          sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
            ok: actionOk,
            reverted,
            ...(actRes?.resendFailed ? { resendFailed: true } : {}),
            ...(actRes?.stopFailed ? { stopFailed: true } : {}),
            ...(actErrCode ? { errorCode: actErrCode } : {}),
            ...(softRecallEligible ? { softRecallEligible: true } : {}),
            actionResult: actRes || { ok: actionOk, reverted },
            ...(errMsg ? { error: errMsg } : {}),
            ...(enrichedSnap ? { snapshot: enrichedSnap } : {})
          }));
          return;
        }

        const bumpNavEpoch = (sess) => {
          if (sess) sess.navEpoch = (sess.navEpoch || 0) + 1;
        };
        const clearDraftNew = (sess) => {
          if (!sess) return;
          sess.draftNewIsolated = false;
          sess.draftNewIsolatedAt = 0;
          sess.draftBlankWorkspace = false;
          sess.draftSendPending = false;
          sess.draftSendPendingAt = 0;
          sess.draftSendInflight = false;
          sess.draftProjectId = '';
          sess.draftProjectName = '';
          sess.draftPendingUploads = [];
          sess.draftModelSelection = null;
          sess.draftModelExplicit = false;
          sess.draftPromotedConvId = '';
          sess.draftPromotedAt = 0;
          syncPersistedDraftState(sess, config.token);
        };
        const hasActiveDraftPromotion = (sess) => Boolean(
          sess &&
          !sess.draftNewIsolated &&
          sess.draftPromotedConvId &&
          sess.conversationId === sess.draftPromotedConvId &&
          (Date.now() - (Number(sess.draftPromotedAt) || 0)) < 60000
        );
        const actNavSeq = Number(payload?.clientNavSeq) || 0;
        if (session && actNavSeq > (Number(session.clientNavSeq) || 0)) {
          session.clientNavSeq = actNavSeq;
        }

        const handleIsolatedNewDraftAction = async () => {
          const draftPid = String(payload?.projectId || '').trim();
          const draftName = String(payload?.projectName || '').trim();
          const draftBlank = Boolean(payload?.blankWorkspace === true && !draftPid);
          const uiPrefs = readRemoteExtendedUiPrefs();
          const isInheritMode = uiPrefs.newChatModelPolicy === 'inherit';
          if (session) {
            session.conversationId = '__new__';
            session.draftNewIsolated = true;
            session.draftNewIsolatedAt = Date.now();
            session.draftBlankWorkspace = draftBlank;
            session.draftSendPending = false;
            session.draftSendPendingAt = 0;
            session.draftSendInflight = false;
            session.draftProjectId = draftPid;
            session.draftProjectName = draftName;
            session.draftPendingUploads = [];
            session.draftModelSelection = null;
            session.draftModelExplicit = false;
            session.draftPromotedConvId = '';
            session.draftPromotedAt = 0;
            bumpNavEpoch(session);
            if (payload?.targetId) session.targetId = effectiveTargetId;
          }
          const baseSnap = await fetchSnapshot(effectiveTargetId, {
            conversationId: '__new__',
            clientId,
            convLimit: 100,
            msgLimit: 0
          });
          let initialDraftModel = null;
          let fallbackDefaultModel = null;
          if (isInheritMode) {
            initialDraftModel =
              session?.lastConvModelSelection ||
              sanitizeNewChatDefaultModel(payload?.prevModelSelection) ||
              extractModelSelectionFromSnapshot(baseSnap) ||
              null;
            if (session) {
              session.draftModelSelection = initialDraftModel;
              syncPersistedDraftState(session, config.token);
            }
          } else {
            if (session) syncPersistedDraftState(session, config.token);
            fallbackDefaultModel = resolveEffectivePresetFallbackModel(uiPrefs);
          }
          const draftSnap = buildIsolatedDraftSnapshot(
            baseSnap,
            draftPid,
            draftName,
            draftBlank,
            initialDraftModel,
            fallbackDefaultModel
          );
          const usageSummary = (draftSnap && draftSnap.ok !== false && !draftSnap.usageSummary) ? await getCachedUsageSummary() : null;
          const enriched = enrichSnapshotPayload(draftSnap, config, activeTunnelUrl, clientId, usageSummary);
          sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
            ok: Boolean(draftSnap && draftSnap.ok !== false),
            actionResult: { ok: Boolean(draftSnap && draftSnap.ok !== false), id: '__new__', projectId: draftPid, blankWorkspace: draftBlank, isolated: true, deferred: true },
            snapshot: enriched
          }));
        };

        if (actionName === 'switch-conversation' && (clientId || payload?.isolated === true)) {
          const nextId = String(payload?.id || '').trim();
          if (!nextId) {
            sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({ ok: false, error: '缺少会话 ID' }));
            return;
          }
          if (nextId === 'follow-desktop') {
            if (session) {
              session.conversationId = '';
              clearDraftNew(session);
              bumpNavEpoch(session);
            }
            const snap = await fetchSnapshot(effectiveTargetId, { clientId, convLimit: 100, msgLimit: 30, bypassCatalogCache: true });
            if (session && snap && snap.ok !== false && (snap.activeConversationId || snap.sessionId)) {
              session.conversationId = String(snap.activeConversationId || snap.sessionId || '');
              recordLastConvModelFromSnapshot(session, snap);
            }
            const usageSummary = (snap && snap.ok !== false && !snap.usageSummary) ? await getCachedUsageSummary() : null;
            const enriched = enrichSnapshotPayload(snap, config, activeTunnelUrl, clientId, usageSummary);
            sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
              ok: Boolean(snap && snap.ok !== false),
              actionResult: { ok: Boolean(snap && snap.ok !== false), id: enriched?.sessionId || '', isolated: false },
              snapshot: enriched
            }));
            return;
          }
          if (nextId !== 'new') {
            if (session) {
              session.conversationId = nextId;
              clearDraftNew(session);
              bumpNavEpoch(session);
              if (payload?.targetId) session.targetId = effectiveTargetId;
            }
            const activeCatStore = options.catalogStore || defaultCatalogStore;
            activeCatStore.markViewed(nextId, Date.now(), { ...(options.catalogOptions || {}), deferPersist: true });
            let snap = await fetchSnapshot(effectiveTargetId, {
              conversationId: nextId,
              clientId,
              convLimit: 100,
              msgLimit: 30
            });
            snap = await reconcileIsolatedMissingSnapshot(snap, nextId, session, 2000);
            if (session && snap && !snap.conversationMissing) recordLastConvModelFromSnapshot(session, snap);
            const usageSummary = (snap && snap.ok !== false && !snap.usageSummary) ? await getCachedUsageSummary() : null;
            const enriched = enrichSnapshotPayload(snap, config, activeTunnelUrl, clientId, usageSummary);
            sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
              ok: Boolean(snap && snap.ok !== false),
              actionResult: { ok: Boolean(snap && snap.ok !== false), id: nextId, isolated: true, ...(enriched?.conversationMissing ? { conversationMissing: true, staleRemoved: Boolean(enriched?.staleRemoved) } : {}) },
              snapshot: enriched
            }));
            return;
          }
          if (payload?.isolated === true) {
            await handleIsolatedNewDraftAction();
            return;
          }
          clearDraftNew(session);
          const newResult = await performAction({
            ...payload,
            clientId,
            targetId: effectiveTargetId || undefined,
            conversationId: '',
            restoreDesktop: false
          });
          if (session) {
            session.conversationId = String(newResult?.snapshot?.activeConversationId || newResult?.snapshot?.sessionId || '__new__');
          }
          if (newResult?.snapshot) {
            const usageSummary = !newResult.snapshot.usageSummary ? await getCachedUsageSummary() : null;
            newResult.snapshot = enrichSnapshotPayload(newResult.snapshot, config, activeTunnelUrl, clientId, usageSummary);
          }
          sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify(newResult));
          return;
        }

        if (actionName === 'new-conversation') {
          if (payload?.isolated === true) {
            await handleIsolatedNewDraftAction();
            return;
          }
          clearDraftNew(session);
          const newResult = await performAction({
            ...payload,
            clientId,
            targetId: effectiveTargetId || undefined,
            conversationId: '',
            restoreDesktop: false
          });
          if (session && newResult?.ok !== false) {
            const newSnapSid = String(newResult?.snapshot?.activeConversationId || newResult?.snapshot?.sessionId || '__new__');
            session.conversationId = newSnapSid;
            if (newSnapSid === '__new__' || newResult?.snapshot?.isNewConversation) {
              session.draftNewIsolated = true;
              session.draftNewIsolatedAt = Date.now();
              session.draftProjectId = String(payload?.projectId || '').trim();
              session.draftBlankWorkspace = !session.draftProjectId;
            }
            if (newResult?.snapshot?.currentTargetId) session.targetId = newResult.snapshot.currentTargetId;
          }
          if (newResult?.snapshot) {
            const usageSummary = !newResult.snapshot.usageSummary ? await getCachedUsageSummary() : null;
            newResult.snapshot = enrichSnapshotPayload(newResult.snapshot, config, activeTunnelUrl, clientId, usageSummary);
          }
          sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify(newResult));
          return;
        }

        if (actionName === 'switch-window') {
          const nextTargetId = String(payload?.targetId || '').trim();
          if (session) {
            session.targetId = nextTargetId;
            session.conversationId = '';
            clearDraftNew(session);
            bumpNavEpoch(session);
          }
          const snap = await fetchSnapshot(nextTargetId, { clientId, convLimit: 100, msgLimit: 30 });
          if (session && snap && snap.ok !== false && (snap.activeConversationId || snap.sessionId)) {
            session.conversationId = String(snap.activeConversationId || snap.sessionId || '');
          }
          const usageSummary = (snap && snap.ok !== false && !snap.usageSummary) ? await getCachedUsageSummary() : null;
          const enriched = enrichSnapshotPayload(snap, config, activeTunnelUrl, clientId, usageSummary);
          sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
            ok: Boolean(snap && snap.ok !== false),
            actionResult: { ok: Boolean(snap && snap.ok !== false), targetId: enriched?.currentTargetId || nextTargetId },
            snapshot: enriched
          }));
          return;
        }

        const effectiveConvId = String(payload?.conversationId || session?.conversationId || '').trim();
        const reqActionConvId = String(payload?.conversationId || '').trim();
        if (
          session &&
          !session.draftNewIsolated &&
          (reqActionConvId === '__new__' || (payload?.draftNewIsolated === true && (!effectiveConvId || effectiveConvId === '__new__' || effectiveConvId === 'new'))) &&
          !hasActiveDraftPromotion(session)
        ) {
          session.conversationId = '__new__';
          session.draftNewIsolated = true;
          session.draftNewIsolatedAt = Date.now();
          session.draftPromotedConvId = '';
          session.draftPromotedAt = 0;
          const healPid = String(payload?.draftProjectId || payload?.projectId || '').trim();
          const healName = String(payload?.draftProjectName || payload?.projectName || '').trim();
          const healBlank = Boolean(payload?.draftBlankWorkspace === true && !healPid);
          if (healPid) {
            session.draftProjectId = healPid;
            session.draftBlankWorkspace = false;
          } else if (healBlank) {
            session.draftProjectId = '';
            session.draftBlankWorkspace = true;
          }
          if (healName) session.draftProjectName = healName;
        }
        const isIsolatedDraftModelAction = Boolean(
          actionName === 'select-model' &&
          session?.draftNewIsolated &&
          (!effectiveConvId || effectiveConvId === '__new__' || effectiveConvId === 'new')
        );
        if (isIsolatedDraftModelAction) {
          const reqLabel = String(payload?.label || '').trim();
          const reqModelId = String(payload?.modelId || '').trim();
          const isOrchDraft = Boolean(payload?.orchestrator === true || payload?.plannerModelId || payload?.plannerLabel || Number(payload?.plannerValue || 0) > 0);
          const reqPlannerId = String(payload?.plannerModelId || '').trim();
          const reqPlannerLabel = String(payload?.plannerLabel || '').trim();
          const reqPlannerVal = Number(payload?.plannerValue || 0);
          const reqEffortKey = String(payload?.effortKey || '').trim().toLowerCase();
          if (!reqLabel && !reqModelId && !reqPlannerLabel && !reqPlannerId && !(Number.isFinite(reqPlannerVal) && reqPlannerVal > 0)) {
            sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
              ok: false,
              error: '缺少目标模型信息'
            }));
            return;
          }
          session.draftModelSelection = {
            ...(reqLabel ? { label: reqLabel } : {}),
            ...(reqModelId ? { modelId: reqModelId } : {}),
            orchestrator: isOrchDraft,
            ...(isOrchDraft && reqPlannerId ? { plannerModelId: reqPlannerId } : {}),
            ...(isOrchDraft && reqPlannerLabel ? { plannerLabel: reqPlannerLabel } : {}),
            ...(isOrchDraft && Number.isFinite(reqPlannerVal) && reqPlannerVal > 0 ? { plannerValue: reqPlannerVal } : {}),
            ...(isOrchDraft && reqEffortKey ? { effortKey: reqEffortKey } : {})
          };
          session.draftModelExplicit = true;
          syncPersistedDraftState(session, config.token);
          const baseSnap = await fetchSnapshot(effectiveTargetId, {
            conversationId: '__new__',
            clientId,
            convLimit: 100,
            msgLimit: 0
          }).catch(() => null);
          const draftPid = String(session.draftProjectId || '').trim();
          const draftSnap = (baseSnap && baseSnap.ok !== false)
            ? buildIsolatedDraftSnapshot(
                baseSnap,
                draftPid,
                session.draftProjectName || '',
                Boolean(session.draftBlankWorkspace && !draftPid),
                session.draftModelSelection
              )
            : null;
          const usageSummary = (draftSnap && draftSnap.ok !== false && !draftSnap.usageSummary) ? await getCachedUsageSummary() : null;
          const enriched = draftSnap ? enrichSnapshotPayload(draftSnap, config, activeTunnelUrl, clientId, usageSummary) : null;
          const resolvedModelTitle = String(enriched?.model || reqLabel || reqPlannerLabel || reqModelId || '').trim();
          const resolvedSelectedId = String(
            (isOrchDraft ? enriched?.orchestratorConfig?.orchestratorModelId : '') ||
            reqModelId ||
            ''
          ).trim();
          const resolvedPlannerId = isOrchDraft ? String(enriched?.orchestratorConfig?.pickedModelId || reqPlannerId || '').trim() : '';
          const resolvedPlannerVal = isOrchDraft ? Number(enriched?.orchestratorConfig?.pickedValue || reqPlannerVal || 0) : 0;
          sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
            ok: true,
            deferredDraftModel: true,
            actionResult: {
              ok: true,
              deferred: true,
              model: resolvedModelTitle,
              selectedModelId: resolvedSelectedId,
              orchestrator: isOrchDraft,
              ...(isOrchDraft ? { plannerModelId: resolvedPlannerId, plannerValue: resolvedPlannerVal } : {})
            },
            ...(enriched ? { snapshot: enriched } : {})
          }));
          return;
        }
        const isIsolatedDraftMediaAction = Boolean(
          (actionName === 'upload-image' || actionName === 'remove-uploaded-attachment') &&
          session?.draftNewIsolated &&
          (!effectiveConvId || effectiveConvId === '__new__' || effectiveConvId === 'new')
        );
        if (isIsolatedDraftMediaAction) {
          if (!Array.isArray(session.draftPendingUploads)) {
            session.draftPendingUploads = [];
          }
          if (actionName === 'upload-image') {
            const rawB64 = String(payload?.base64 || '').trim();
            if (!rawB64) {
              sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
                ok: false,
                error: '未能读取到该附件内容，其他内容不受影响，请重新选择文件上传'
              }));
              return;
            }
            if (session.draftPendingUploads.length >= MAX_STAGED_EDIT_UPLOADS_PER_CONV) {
              sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
                ok: false,
                error: `单次最多可附带 ${MAX_STAGED_EDIT_UPLOADS_PER_CONV} 个待发附件，前面已选的附件均完好保留；请先发送当前内容，或移除部分附件后再添加`
              }));
              return;
            }
            const attName = String(payload?.name || `draft-${Date.now()}`).trim();
            const attMime = String(payload?.mimeType || 'application/octet-stream').trim();
            session.draftPendingUploads.push({
              name: attName,
              mimeType: attMime,
              base64: rawB64,
              _navEpoch: session.navEpoch || 0
            });
            syncPersistedDraftState(session, config.token);
            sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
              ok: true,
              deferredDraftUpload: true,
              actionResult: {
                ok: true,
                deferred: true,
                name: attName,
                pendingCount: session.draftPendingUploads.length
              }
            }));
            return;
          }
          if (payload?.clearAll === true) {
            const removed = session.draftPendingUploads.length;
            session.draftPendingUploads = [];
            syncPersistedDraftState(session, config.token);
            sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
              ok: true,
              deferredDraftUpload: true,
              actionResult: { ok: true, deferred: true, removed }
            }));
            return;
          }
          const reqName = String(payload?.name || '').trim().toLowerCase();
          const reqIdx = Number.isInteger(payload?.index) ? payload.index : -1;
          let rmIdx = -1;
          if (reqName) {
            if (reqIdx >= 0 && reqIdx < session.draftPendingUploads.length && String(session.draftPendingUploads[reqIdx]?.name || '').trim().toLowerCase() === reqName) {
              rmIdx = reqIdx;
            } else {
              rmIdx = session.draftPendingUploads.findIndex((x) => String(x?.name || '').trim().toLowerCase() === reqName);
            }
          } else if (reqIdx >= 0 && reqIdx < session.draftPendingUploads.length) {
            rmIdx = reqIdx;
          }
          if (rmIdx < 0) {
            sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
              ok: false,
              error: '草稿中未找到指定附件'
            }));
            return;
          }
          session.draftPendingUploads.splice(rmIdx, 1);
          syncPersistedDraftState(session, config.token);
          sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
            ok: true,
            deferredDraftUpload: true,
            actionResult: { ok: true, deferred: true, removed: 1, pendingCount: session.draftPendingUploads.length }
          }));
          return;
        }
        const existingConvStageKey = (effectiveConvId && effectiveConvId !== '__new__' && effectiveConvId !== 'new')
          ? makeStagedUploadKey(clientId, effectiveConvId)
          : '';
        if (!isIsolatedDraftMediaAction && existingConvStageKey && actionName === 'upload-image') {
          const rawB64 = String(payload?.base64 || '').trim();
          if (!rawB64) {
            sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
              ok: false,
              error: '未能读取到该附件内容，其他内容不受影响，请重新选择文件上传'
            }));
            return;
          }
          const curTotal = getStagedEditUploads(existingConvStageKey).length + getStagedComposerUploads(existingConvStageKey).length;
          if (curTotal >= MAX_STAGED_EDIT_UPLOADS_PER_CONV) {
            sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
              ok: false,
              error: `单次最多可附带 ${MAX_STAGED_EDIT_UPLOADS_PER_CONV} 个待发附件，前面已选的附件均完好保留；请先发送当前内容，或移除部分附件后再添加`
            }));
            return;
          }
          const attName = String(payload?.name || `mobile-${Date.now()}.jpg`).trim();
          const attMime = String(payload?.mimeType || 'image/jpeg').trim() || 'image/jpeg';
          appendStagedComposerUpload(existingConvStageKey, {
            name: attName,
            mimeType: attMime,
            base64: rawB64
          });
          const pendingCount = getStagedEditUploads(existingConvStageKey).length + getStagedComposerUploads(existingConvStageKey).length;
          sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
            ok: true,
            stagedUpload: true,
            actionResult: {
              ok: true,
              staged: true,
              name: attName,
              pendingCount
            }
          }));
          return;
        }
        if (actionName === 'remove-uploaded-attachment' && existingConvStageKey) {
          const rmRes = removeStagedUploadUnified(existingConvStageKey, {
            clearAll: payload?.clearAll === true,
            name: payload?.name,
            index: payload?.index
          });
          if (rmRes.removed > 0) {
            sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
              ok: true,
              actionResult: { ok: true, staged: true, removed: rmRes.removed }
            }));
            return;
          }
        }
        const isDeferredDraftSend = Boolean(
          actionName === 'send' &&
          (session?.draftNewIsolated || payload?.draftNewIsolated === true) &&
          (!effectiveConvId || effectiveConvId === '__new__' || effectiveConvId === 'new')
        );
        if (
          isDeferredDraftSend &&
          session?.draftSendPending &&
          !session.draftSendInflight &&
          Number(session.draftSendPendingAt) > 0 &&
          (Date.now() - Number(session.draftSendPendingAt)) >= 15000
        ) {
          session.draftSendPending = false;
          session.draftSendPendingAt = 0;
        }
        if (isDeferredDraftSend && (session?.draftSendInflight || session?.draftSendPending)) {
          sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
            ok: false,
            pendingConfirmation: true,
            error: '首条消息正在发送或等待新会话 ID 确认，请稍候或切换会话后再试，避免重复发送'
          }));
          return;
        }
        const draftPidForSend = isDeferredDraftSend
          ? ((session?.draftBlankWorkspace && !session?.draftProjectId)
              ? ''
              : String(session?.draftProjectId || payload?.draftProjectId || payload?.projectId || '').trim())
          : '';
        const skipStagedUploads = payload?.skipStagedUploads === true;
        const draftUploadsForSend = (isDeferredDraftSend && !skipStagedUploads && Array.isArray(session?.draftPendingUploads) && session.draftPendingUploads.length)
          ? session.draftPendingUploads.slice()
          : [];
        const stagedEditForSend = (!isDeferredDraftSend && !skipStagedUploads && actionName === 'send' && existingConvStageKey)
          ? getStagedEditUploads(existingConvStageKey)
          : [];
        const stagedComposerForSend = (!isDeferredDraftSend && !skipStagedUploads && actionName === 'send' && existingConvStageKey)
          ? getStagedComposerUploads(existingConvStageKey)
          : [];
        const stagedUploadsForSend = stagedEditForSend.length || stagedComposerForSend.length
          ? stagedEditForSend.map((x) => ({ ...x, _pool: 'edit' }))
              .concat(stagedComposerForSend.map((x) => ({ ...x, _pool: 'composer' })))
              .sort((a, b) => (Number(a._seq || 0) - Number(b._seq || 0)))
          : [];
        const sendStartNavEpoch = session ? (session.navEpoch || 0) : 0;
        const sendStartTargetId = session ? String(session.targetId || effectiveTargetId || '') : effectiveTargetId;
        const sendStartConvId = session ? String(session.conversationId || '') : effectiveConvId;
        const isStillSameNav = () => !session || (
          (session.navEpoch || 0) === sendStartNavEpoch &&
          String(session.targetId || effectiveTargetId || '') === sendStartTargetId &&
          String(session.conversationId || '') === sendStartConvId &&
          Boolean(session.draftNewIsolated)
        );
        const isSendConfirmedNotExecuted = (obj) => {
          if (!obj || typeof obj !== 'object') return false;
          if (obj.confirmedNotExecuted === true || obj.actionResult?.confirmedNotExecuted === true) return true;
          if (obj.cdpDispatched === false) return true;
          return false;
        };
        const clientActionId = actionName === 'send' ? String(payload?.clientActionId || '').trim().slice(0, 96) : '';
        const sendDedupKey = clientActionId ? `${String(clientId || '__anon__')}::${clientActionId}` : '';
        if (sendDedupKey) {
          pruneRecentSendActions();
          const existingUnknownErr = getUnknownSendActionError(sendDedupKey);
          if (existingUnknownErr) {
            sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
              ok: false,
              outcomeUnknown: true,
              deduplicatedUnknownRetry: true,
              error: existingUnknownErr
            }));
            return;
          }
          const existingSendRec = recentSendActionCache.get(sendDedupKey);
          if (existingSendRec) {
            if (existingSendRec.inflight) {
              const sharedRes = await existingSendRec.inflight;
              sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify(sharedRes));
              return;
            }
            if (existingSendRec.result && existingSendRec.result.ok !== false) {
              sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
                ...existingSendRec.result,
                deduplicatedAction: true
              }));
              return;
            }
          }
          const archivedCompletedSend = getCompletedSendAction(sendDedupKey);
          if (archivedCompletedSend) {
            const snapConvId = archivedCompletedSend.conversationId || (effectiveConvId && effectiveConvId !== '__new__' ? effectiveConvId : '');
            const dedupRawSnap = await fetchSnapshot(effectiveTargetId, {
              ...(snapConvId ? { conversationId: snapConvId } : {}),
              clientId,
              convLimit: 100,
              msgLimit: 30
            }).catch(() => null);
            let dedupSnap = null;
            if (dedupRawSnap && dedupRawSnap.ok !== false) {
              const usageSummary = !dedupRawSnap.usageSummary ? await getCachedUsageSummary() : null;
              dedupSnap = enrichSnapshotPayload(dedupRawSnap, config, activeTunnelUrl, clientId, usageSummary);
            }
            sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
              ok: true,
              deduplicatedAction: true,
              actionResult: {
                ok: true,
                deduplicatedAction: true,
                ...(archivedCompletedSend.createdConversationId ? { createdConversationId: archivedCompletedSend.createdConversationId } : {})
              },
              ...(dedupSnap ? { snapshot: dedupSnap } : {})
            }));
            return;
          }
        }
        if (isDeferredDraftSend && session) {
          session.draftSendInflight = true;
        }
        let resolveSendInflight = null;
        if (sendDedupKey) {
          const inflightPromise = new Promise((resolve) => { resolveSendInflight = resolve; });
          recentSendActionCache.set(sendDedupKey, { at: getSendClockNow(), inflight: inflightPromise, result: null });
        }
        let result;
        try {
          const draftModelForSend = isDeferredDraftSend
            ? (session?.draftModelSelection || resolveEffectivePresetFallbackModel(readRemoteExtendedUiPrefs()))
            : null;
          result = await performAction({
            ...payload,
            clientId,
            targetId: effectiveTargetId || undefined,
            conversationId: isDeferredDraftSend ? '__new__' : (effectiveConvId || undefined),
            ...(isDeferredDraftSend ? {
              draftNewIsolated: true,
              draftProjectId: draftPidForSend,
              ...(draftPidForSend ? {} : { projectId: '' }),
              restoreDesktop: payload?.restoreDesktop !== false,
              ...(draftModelForSend ? { draftModelSelection: draftModelForSend } : {}),
              ...(draftUploadsForSend.length ? { draftPendingUploads: draftUploadsForSend.map(({ name, mimeType, base64 }) => ({ name, mimeType, base64 })) } : {})
            } : (stagedUploadsForSend.length ? {
              pendingUploads: stagedUploadsForSend.map(({ name, mimeType, base64 }) => ({ name, mimeType, base64 }))
            } : {}))
          });
          if (actionName === 'send' && result?.ok !== false) {
            if (existingConvStageKey && stagedEditForSend.length) {
              consumeStagedEditUploads(
                existingConvStageKey,
                stagedEditForSend.map((x) => x?._stagingId).filter(Boolean)
              );
            }
            if (existingConvStageKey && stagedComposerForSend.length) {
              consumeStagedComposerUploads(
                existingConvStageKey,
                stagedComposerForSend.map((x) => x?._stagingId).filter(Boolean)
              );
            }
            const sentSid = String(
              result?.snapshot?.activeConversationId ||
              result?.snapshot?.sessionId ||
              result?.actionResult?.createdConversationId ||
              effectiveConvId ||
              ''
            ).trim();
            if (sentSid && sentSid !== '__new__' && sentSid !== 'new' && (typeof options.performAction === 'function' || historyManager !== defaultHistoryManager)) {
              historyManager.invalidateSession?.(sentSid);
            }
          } else if (actionName === 'send' && existingConvStageKey && stagedComposerForSend.length && !isSendConfirmedNotExecuted(result)) {
            // 已派发到桌面但返回超时/状态未知：清理普通暂存附件，防止下次发消息重复注入旧图
            consumeStagedComposerUploads(
              existingConvStageKey,
              stagedComposerForSend.map((x) => x?._stagingId).filter(Boolean)
            );
            if (result && typeof result === 'object') result.stagedUploadsConsumed = true;
          }
          if (isDeferredDraftSend) {
            if (result?.ok === false) {
              if (!isStillSameNav()) {
                if (session && Array.isArray(session.draftPendingUploads)) {
                  session.draftPendingUploads = session.draftPendingUploads.filter((x) => x?._navEpoch !== sendStartNavEpoch);
                  syncPersistedDraftState(session, config.token);
                }
                result.snapshot = null;
                result.staleNavigation = true;
              } else if (result.snapshot && result.snapshot.sessionId && result.snapshot.sessionId !== '__new__') {
                result.snapshot = null;
              }
            } else {
              const createdCid = String(result?.actionResult?.createdConversationId || '').trim();
              if (!isStillSameNav()) {
                // 发送期间用户已切换会话/窗口/草稿：仅清理本次发起代次的草稿附件并丢弃旧快照防止覆盖前端当前视图
                if (session && Array.isArray(session.draftPendingUploads)) {
                  session.draftPendingUploads = session.draftPendingUploads.filter((x) => x?._navEpoch !== sendStartNavEpoch);
                  syncPersistedDraftState(session, config.token);
                }
                result.snapshot = null;
                result.staleNavigation = true;
              } else if (createdCid && createdCid !== '__new__') {
                let boundSnap = (result?.snapshot && result.snapshot.ok !== false && result.snapshot.sessionId === createdCid)
                  ? result.snapshot
                  : null;
                if (!boundSnap) {
                  const fetchedSnap = await fetchSnapshot(effectiveTargetId, {
                    conversationId: createdCid,
                    clientId,
                    convLimit: 100,
                    msgLimit: 30,
                    bypassCache: true,
                    bypassCatalogCache: true
                  }).catch(() => null);
                  if (fetchedSnap && fetchedSnap.ok !== false && fetchedSnap.sessionId === createdCid) {
                    boundSnap = fetchedSnap;
                  }
                }
                if (!isStillSameNav()) {
                  // 补拉快照期间用户切走：仅清理本次发起代次的草稿附件且不改写 session，并清空 snapshot 防止覆盖
                  if (session && Array.isArray(session.draftPendingUploads)) {
                    session.draftPendingUploads = session.draftPendingUploads.filter((x) => x?._navEpoch !== sendStartNavEpoch);
                    syncPersistedDraftState(session, config.token);
                  }
                  result.snapshot = null;
                  result.staleNavigation = true;
                } else {
                  clearDraftNew(session);
                  if (session) {
                    session.conversationId = createdCid;
                    session.draftPromotedConvId = createdCid;
                    session.draftPromotedAt = Date.now();
                  }
                  // 若补拉快照失败则置空 snapshot，严禁把桌面原会话 snapshot 返回给前端
                  result.snapshot = boundSnap ? { ...boundSnap, draftPromoted: true } : null;
                }
              } else {
                // 路由尚未确认新会话 ID：禁止清除草稿或回退绑定桌面旧会话，标记待确认以防重试重复发送
                if (session) {
                  session.draftPendingUploads = [];
                  session.draftSendPending = true;
                  session.draftSendPendingAt = Date.now();
                  syncPersistedDraftState(session, config.token);
                }
                if (result.actionResult && typeof result.actionResult === 'object') {
                  result.actionResult.pendingConfirmation = true;
                }
                result.snapshot = session
                  ? buildIsolatedDraftSnapshot(
                      result.snapshot || { ok: true, projects: [], conversations: [] },
                      draftPidForSend,
                      session.draftProjectName || '',
                      Boolean(session.draftBlankWorkspace && !draftPidForSend),
                      session.draftModelSelection || null,
                      resolveEffectivePresetFallbackModel(readRemoteExtendedUiPrefs())
                    )
                  : null;
              }
            }
          } else if (session && result?.snapshot && result.snapshot.ok !== false) {
            const respSid = String(result.snapshot.activeConversationId || result.snapshot.sessionId || '');
            if (respSid && respSid !== '__new__' && (effectiveConvId === '__new__' || !session.conversationId) && !session.draftNewIsolated) {
              session.conversationId = respSid;
            }
          }
        } catch (actErr) {
          let stagedUploadsConsumedInCatch = false;
          if (actionName === 'send' && existingConvStageKey && stagedComposerForSend.length && !isSendConfirmedNotExecuted(actErr)) {
            consumeStagedComposerUploads(
              existingConvStageKey,
              stagedComposerForSend.map((x) => x?._stagingId).filter(Boolean)
            );
            stagedUploadsConsumedInCatch = true;
            if (actErr && typeof actErr === 'object') actErr.stagedUploadsConsumed = true;
          }
          if (sendDedupKey) {
            const confirmedNotExec = isSendConfirmedNotExecuted(actErr);
            const errPayload = {
              ok: false,
              ...(confirmedNotExec ? { confirmedNotExecuted: true } : { outcomeUnknown: true }),
              ...(stagedUploadsConsumedInCatch ? { stagedUploadsConsumed: true } : {}),
              error: actErr?.message || '操作失败'
            };
            if (confirmedNotExec) {
              recentSendActionCache.delete(sendDedupKey);
            } else {
              markUnknownSendAction(
                sendDedupKey,
                '上次发送请求响应超时或结果未知，已阻止同一操作自动重发以避免重复入队，请先刷新确认'
              );
            }
            if (resolveSendInflight) {
              resolveSendInflight(errPayload);
              resolveSendInflight = null;
            }
          }
          throw actErr;
        } finally {
          if (isDeferredDraftSend && session && (session.navEpoch || 0) === sendStartNavEpoch) {
            session.draftSendInflight = false;
          }
        }
        if (
          !isDeferredDraftSend &&
          session?.draftNewIsolated &&
          (!effectiveConvId || effectiveConvId === '__new__' || effectiveConvId === 'new') &&
          result?.snapshot &&
          result.snapshot.ok !== false &&
          !result.snapshot.isNewConversation
        ) {
          result.snapshot = buildIsolatedDraftSnapshot(
            result.snapshot,
            String(session.draftProjectId || ''),
            String(session.draftProjectName || ''),
            Boolean(session.draftBlankWorkspace && !session.draftProjectId),
            session.draftModelSelection || null,
            resolveEffectivePresetFallbackModel(readRemoteExtendedUiPrefs())
          );
        }
        if (session && actionName === 'select-model' && result?.ok !== false && !isDeferredDraftSend && !isIsolatedDraftModelAction) {
          const fromAction = sanitizeNewChatDefaultModel(result?.actionResult);
          if (fromAction) {
            session.lastConvModelSelection = fromAction;
          } else if (result?.snapshot) {
            recordLastConvModelFromSnapshot(session, result.snapshot);
          }
        } else if (session && result?.snapshot) {
          recordLastConvModelFromSnapshot(session, result.snapshot);
        }
        if (result?.snapshot) {
          const usageSummary = !result.snapshot.usageSummary ? await getCachedUsageSummary() : null;
          result.snapshot = enrichSnapshotPayload(result.snapshot, config, activeTunnelUrl, clientId, usageSummary);
        }
        if (sendDedupKey) {
          if (result && result.ok !== false) {
            recentSendActionCache.set(sendDedupKey, { at: getSendClockNow(), inflight: null, result });
            const resolvedCompletedCid = String(
              result?.actionResult?.createdConversationId ||
              result?.snapshot?.activeConversationId ||
              result?.snapshot?.sessionId ||
              effectiveConvId ||
              ''
            ).trim();
            markCompletedSendAction(sendDedupKey, {
              conversationId: (resolvedCompletedCid && resolvedCompletedCid !== '__new__' && resolvedCompletedCid !== 'new') ? resolvedCompletedCid : '',
              createdConversationId: String(result?.actionResult?.createdConversationId || '').trim()
            });
          } else if (isSendConfirmedNotExecuted(result)) {
            recentSendActionCache.delete(sendDedupKey);
          } else {
            markUnknownSendAction(
              sendDedupKey,
              result?.error || result?.actionResult?.error || '上次发送结果未知，已阻止同一操作自动重发以避免重复入队'
            );
          }
          if (resolveSendInflight) resolveSendInflight(result);
        }
        sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify(result));
      } catch (err) {
        const errHeaders = { 'Content-Type': 'application/json; charset=utf-8' };
        if (err?.status === 413) errHeaders.Connection = 'close';
        res.writeHead(err?.status || 500, errHeaders);
        res.end(JSON.stringify({
          ok: false,
          ...(err?.stagedUploadsConsumed ? { stagedUploadsConsumed: true } : {}),
          error: err?.message || '操作失败'
        }));
      }
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
  };
  httpHandler.getMemoryDiagnostics = buildDebugMemoryPayload;
  httpHandler.pollPushState = refreshPushStateFromCatalog;
  httpHandler.startPushWatcher = startPushWatcher;
  httpHandler.stopPushWatcher = stopPushWatcher;
  httpHandler.webPushManager = webPushManager;
  httpHandler.lockWaitQueueController = lockWaitQueueController;
  httpHandler.startLockWaitQueueWatcher = startLockWaitQueueWatcher;
  httpHandler.stopLockWaitQueueWatcher = stopLockWaitQueueWatcher;
  return httpHandler;
}

function startMobileRemoteServer() {
  reapStaleCloudflaredPid();
  const config = loadOrCreateRemoteConfig();
  const tunnelCtrl = createCloudflareTunnelController(() => config.port);
  const handler = createRemoteHttpHandler(config, {
    getTunnelOrigin: () => tunnelCtrl.getStatus().publicUrl || '',
    mediaOptions: {
      strictProdRoots: true,
      getAllowedRoots: () => resolveProductionMediaAllowedRoots()
    }
  });
  const boundServers = new Map();
  let ifaceTimer = null;
  let stopped = false;
  let managedTailscaleServePort = 0;

  const tryBindAddress = (ip) => {
    if (stopped || boundServers.has(ip)) return Promise.resolve(false);
    return new Promise((resolve) => {
      const srv = http.createServer(handler);
      srv.keepAliveTimeout = 65000;
      srv.headersTimeout = 66000;
      srv.once('error', () => {
        try { srv.close(); } catch {}
        resolve(false);
      });
      srv.listen(config.port, ip, () => {
        boundServers.set(ip, srv);
        resolve(true);
      });
    });
  };

  const tryBindDualStackWildcard = () => {
    if (stopped || boundServers.has('::')) return Promise.resolve(false);
    return new Promise((resolve) => {
      const srv = http.createServer(handler);
      srv.keepAliveTimeout = 65000;
      srv.headersTimeout = 66000;
      srv.once('error', () => {
        try { srv.close(); } catch {}
        resolve(false);
      });
      srv.listen({ port: config.port, host: '::', ipv6Only: false }, () => {
        boundServers.set('::', srv);
        resolve(true);
      });
    });
  };

  const syncBindings = async () => {
    if (boundServers.has('::')) return;
    const { bindIps } = enumerateLocalAddresses();
    for (const ip of bindIps) {
      await tryBindAddress(ip);
    }
  };

  void tryBindDualStackWildcard().then(async (ok) => {
    if (stopped) return;
    if (ok) {
      const activeIps = enumerateLocalAddresses().bindIps;
      console.log(`Mobile Remote PWA ready on dual-stack [::]:${config.port} (${activeIps.join(', ')})`);
    } else {
      ifaceTimer = setInterval(() => {
        if (!stopped) void syncBindings();
      }, 15000);
      ifaceTimer.unref?.();
      await syncBindings();
      const activeIps = Array.from(boundServers.keys());
      if (activeIps.length) {
        console.log(`Mobile Remote PWA ready on port ${config.port} (${activeIps.join(', ')})`);
      }
    }
    const latestCfg = loadOrCreateRemoteConfig();
    if (!stopped && latestCfg.enabledChannels?.tailscale !== false && !latestCfg.tailscaleCustomHost && process.env.AG_REMOTE_SKIP_PROBES !== '1') {
      try {
        const tsServeRes = ensureTailscaleServeHttps(config.port);
        if (tsServeRes?.createdByUs) managedTailscaleServePort = config.port;
      } catch {}
    }
    if (!stopped && latestCfg.tunnelEnabled) {
      void tunnelCtrl.start(latestCfg);
    }
    if (!stopped && process.env.AG_REMOTE_SKIP_PROBES !== '1') {
      handler.startPushWatcher(6000);
      handler.startLockWaitQueueWatcher();
    }
  });

  const stop = async () => {
    stopped = true;
    handler.stopPushWatcher();
    handler.stopLockWaitQueueWatcher();
    if (ifaceTimer) clearInterval(ifaceTimer);
    for (const srv of boundServers.values()) {
      try { srv.close(); } catch {}
    }
    boundServers.clear();
    try { cdpBridge?.closeAllCdpSockets?.(); } catch {}
    if (managedTailscaleServePort > 0) {
      const cleanupPort = managedTailscaleServePort;
      managedTailscaleServePort = 0;
      try { cleanupTailscaleServeHttps(cleanupPort); } catch {}
    }
    await tunnelCtrl.stop();
  };

  process.once('exit', () => {
    try { void tunnelCtrl.stop(); } catch {}
  });

  return {
    config,
    getBoundAddresses: () => (boundServers.has('::') ? enumerateLocalAddresses().bindIps : Array.from(boundServers.keys())),
    getTunnelStatus: () => tunnelCtrl.getStatus(),
    ensureTunnelRunning: () => tunnelCtrl.ensureRunning(),
    configureTunnel: (patch) => tunnelCtrl.configure(patch),
    getMemoryDiagnostics: () => handler.getMemoryDiagnostics?.() || null,
    stop
  };
}

function collectFusedEndpointDescriptor(port, tunnelStatus = null, enabledChannels = null, options = {}) {
  const { tailscale, lan, physicalLan } = options.addresses || enumerateLocalAddresses();
  const primaryLan = physicalLan[0] || lan[0] || null;
  const secondaryLan = physicalLan[1] || null;
  const en = {
    lan: enabledChannels?.lan !== false,
    tailscale: enabledChannels?.tailscale !== false,
    bonjour: enabledChannels?.bonjour !== false,
    tunnel: enabledChannels?.tunnel !== false
  };
  const customTsHost = normalizeTailscaleCustomHost(options.tailscaleCustomHost || '');
  const meta = options.hostMeta || detectHostIdentityMeta({
    ...(options.execFileSync ? { execFileSync: options.execFileSync } : {}),
    skipTailscaleCli: !en.tailscale || Boolean(customTsHost)
  });

  let tsHttpsUrl = '';
  let tsHttpsHint = '';
  if (en.tailscale && !customTsHost && meta.tailscaleDnsName && meta.tailscaleRunning !== false) {
    const tsServe = options.tailscaleServe || ensureTailscaleServeHttps(port, {
      hostMeta: meta,
      execFileSync: options.execFileSync,
      readOnly: options.readOnly === true
    });
    if (tsServe?.enabled && tsServe?.url) tsHttpsUrl = tsServe.url;
    if (tsServe?.hint) tsHttpsHint = tsServe.hint;
  }

  const effectiveTailscale = [...tailscale];
  if (
    en.tailscale
    && customTsHost
    && !effectiveTailscale.some((x) => String(x?.address || '').toLowerCase() === customTsHost)
    && (!tsHttpsUrl || String(meta.tailscaleDnsName || '').toLowerCase() !== customTsHost)
  ) {
    effectiveTailscale.push({ iface: 'custom', address: customTsHost, kind: 'tailscale', custom: true });
  }

  const endpoints = [];
  const seenHosts = new Set();
  const addEp = (host, kind, priority, iface = '') => {
    const cleanHost = String(host || '').trim();
    if (!cleanHost || seenHosts.has(cleanHost) || endpoints.length >= 6) return;
    seenHosts.add(cleanHost);
    endpoints.push({
      url: `http://${formatHostForUrl(cleanHost)}:${port}`,
      host: cleanHost,
      kind,
      priority,
      iface
    });
  };

  if (en.lan && primaryLan) addEp(primaryLan.address, 'lan', 0, primaryLan.iface);
  if (en.lan && secondaryLan) addEp(secondaryLan.address, 'lan', 50, secondaryLan.iface);
  if (en.tailscale && tsHttpsUrl) {
    const tsHttpsHost = meta.tailscaleDnsName;
    seenHosts.add(`https://${tsHttpsHost}`);
    endpoints.push({
      url: tsHttpsUrl,
      host: tsHttpsHost,
      kind: 'tailscale',
      priority: 90,
      iface: effectiveTailscale[0]?.iface || 'utun0'
    });
  }
  if (en.tailscale && effectiveTailscale[0]) addEp(effectiveTailscale[0].address, 'tailscale', 100, effectiveTailscale[0].iface);
  if (en.tailscale && customTsHost) addEp(customTsHost, 'tailscale', 105, 'custom');
  if (en.tailscale && !tsHttpsUrl && tailscale.length > 0 && meta.tailscaleDnsName) {
    addEp(meta.tailscaleDnsName, 'tailscale', 150, tailscale[0]?.iface || 'utun0');
  }
  if (en.bonjour && meta.bonjourHost && primaryLan) {
    addEp(meta.bonjourHost, 'bonjour', 200, primaryLan.iface);
  }
  const tunnelUrl = String(tunnelStatus?.publicUrl || '').trim().replace(/\/+$/, '');
  if (en.tunnel && tunnelStatus?.enabled && tunnelStatus?.state === 'running' && /^https:\/\//i.test(tunnelUrl)) {
    try {
      const tu = new URL(tunnelUrl);
      if (!seenHosts.has(tu.host)) {
        seenHosts.add(tu.host);
        endpoints.push({
          url: tunnelUrl,
          host: tu.host,
          kind: 'tunnel',
          priority: 250,
          iface: 'cloudflare'
        });
      }
    } catch {}
  }
  const anyEnabled = en.lan || en.tailscale || en.bonjour || en.tunnel;
  if (endpoints.length === 0 && anyEnabled) {
    addEp('127.0.0.1', 'loopback', 900, 'lo0');
  }

  return {
    tailscale: effectiveTailscale,
    lan,
    primaryLan,
    deviceName: meta.deviceName,
    bonjourHost: meta.bonjourHost,
    tailscaleDnsName: meta.tailscaleDnsName,
    tailscaleCustomHost: customTsHost,
    tailscaleHttpsUrl: tsHttpsUrl,
    tailscaleHttpsHint: tsHttpsHint,
    hosts: endpoints.map((ep) => ep.host),
    endpoints: endpoints.map(({ url, kind, priority }) => ({ url, kind, priority }))
  };
}

function buildRemoteInfo({ resetToken = false, tunnelStatus = null, addresses = null, hostMeta = null, lite = false } = {}) {
  const prevToken = getTrackedDeviceToken();
  const cfg = loadOrCreateRemoteConfig({ resetToken });
  if (resetToken || (prevToken && cfg.token && prevToken !== cfg.token)) {
    clearQrSvgCache();
  }
  if (resetToken) {
    pairedDevicesMap.clear();
    remoteClientSessions.clear();
    setTrackedDeviceToken(cfg.token);
    try {
      purgeMismatchedPersistedDraftSessions(getStateDir(), cfg.token);
    } catch {}
  }
  const devSummary = getPairedDevicesSummary(cfg.token);
  const persisted = readPersistedTunnelStatus();
  const effTunnel = (tunnelStatus && typeof tunnelStatus === 'object')
    ? {
        enabled: tunnelStatus.enabled !== undefined ? Boolean(tunnelStatus.enabled) : Boolean(cfg.tunnelEnabled),
        mode: tunnelStatus.mode || cfg.tunnelMode,
        state: tunnelStatus.state || (cfg.tunnelEnabled ? persisted.state : 'stopped'),
        pid: tunnelStatus.pid || persisted.pid || null,
        publicUrl: (tunnelStatus.publicUrl || (cfg.tunnelEnabled ? persisted.publicUrl : '') || '').replace(/\/+$/, ''),
        error: tunnelStatus.error || '',
        binaryAvailable: tunnelStatus.binaryAvailable !== undefined ? Boolean(tunnelStatus.binaryAvailable) : Boolean(resolveCloudflaredBinary())
      }
    : persisted;

  const desc = collectFusedEndpointDescriptor(cfg.port, effTunnel, cfg.enabledChannels, {
    readOnly: true,
    tailscaleCustomHost: cfg.tailscaleCustomHost,
    ...(addresses ? { addresses } : {}),
    ...(hostMeta ? { hostMeta } : {})
  });

  const mkFused = (entryHost, entryBaseUrl = '') => buildFusedPairingUrl({
    entryBaseUrl,
    entryHost,
    port: cfg.port,
    token: cfg.token,
    name: desc.deviceName,
    hosts: desc.hosts,
    endpoints: desc.endpoints
  });

  const tsEntryHost = desc.tailscaleCustomHost || desc.tailscale[0]?.address || desc.tailscaleDnsName || '';
  const tsDisplayHost = desc.tailscaleCustomHost
    || ((desc.tailscale.length > 0 && desc.tailscaleDnsName)
      ? desc.tailscaleDnsName
      : (desc.tailscale[0]?.address || ''));
  const lanEntryHost = desc.primaryLan?.address || '';
  const bonjourEntryHost = (desc.bonjourHost && desc.primaryLan) ? desc.bonjourHost : '';

  const tunnelActiveUrl = (effTunnel.enabled && effTunnel.state === 'running' && /^https:\/\//i.test(effTunnel.publicUrl))
    ? effTunnel.publicUrl
    : '';
  let tunnelHostDisplay = '';
  if (tunnelActiveUrl) {
    try { tunnelHostDisplay = new URL(tunnelActiveUrl).host; } catch {}
  }

  const enCh = cfg.enabledChannels || { lan: true, tailscale: true, bonjour: true, tunnel: Boolean(cfg.tunnelEnabled) };
  const cloudflaredInstall = getCloudflaredInstallGuide();
  const tunnelChannel = {
    key: 'tunnel',
    label: 'Cloudflare 隧道',
    labelEn: 'Cloudflare Tunnel',
    enabled: Boolean(enCh.tunnel),
    detected: Boolean(effTunnel.binaryAvailable),
    available: Boolean(enCh.tunnel && tunnelActiveUrl),
    state: effTunnel.state || 'stopped',
    mode: cfg.tunnelMode || 'quick',
    binaryAvailable: Boolean(effTunnel.binaryAvailable),
    installCommand: cloudflaredInstall.command,
    hasTunnelToken: Boolean(cfg.tunnelToken),
    tunnelHostname: cfg.tunnelHostname || '',
    error: effTunnel.error || '',
    rawHost: tunnelHostDisplay,
    displayHost: !enCh.tunnel
      ? '已停用'
      : (tunnelHostDisplay
          ? (cfg.tunnelMode === 'external'
              ? `外部托管 · ${tunnelHostDisplay}`
              : (cfg.tunnelMode === 'named' ? tunnelHostDisplay : `随时随地 · ${tunnelHostDisplay}`))
          : (effTunnel.state === 'starting'
              ? '正在分配公网隧道…'
              : (effTunnel.error || '未就绪'))),
    entryHost: tunnelHostDisplay,
    entryBaseUrl: tunnelActiveUrl,
    iface: 'cloudflare'
  };

  const mkQrSafe = (entryHost, entryBaseUrl = '') => {
    const full = mkFused(entryHost, entryBaseUrl);
    if (lite === true) {
      return { url: full, qrSvg: '' };
    }
    try {
      return { url: full, qrSvg: renderQrSvg(full) };
    } catch {
      const compactEps = (desc.endpoints || []).filter((e) => e.kind === 'tunnel' || e.priority === 0 || e.priority === 90 || e.priority === 100);
      const compact = buildFusedPairingUrl({
        entryBaseUrl,
        entryHost,
        port: cfg.port,
        token: cfg.token,
        name: desc.deviceName,
        hosts: [],
        endpoints: compactEps
      });
      try {
        return { url: compact, qrSvg: renderQrSvg(compact) };
      } catch {
        const bare = entryBaseUrl
          ? `${entryBaseUrl.replace(/\/+$/, '')}/?token=${encodeURIComponent(cfg.token)}`
          : `http://${formatHostForUrl(entryHost)}:${cfg.port}/?token=${encodeURIComponent(cfg.token)}`;
        return { url: bare, qrSvg: renderQrSvg(bare) };
      }
    }
  };

  const channels = [
    {
      key: 'lan',
      label: '局域网',
      labelEn: 'LAN',
      enabled: Boolean(enCh.lan),
      detected: Boolean(desc.primaryLan),
      available: Boolean(enCh.lan && desc.primaryLan),
      rawHost: lanEntryHost,
      displayHost: enCh.lan ? lanEntryHost : (lanEntryHost ? `已停用 · ${lanEntryHost}` : '已停用'),
      entryHost: lanEntryHost,
      iface: desc.primaryLan?.iface || ''
    },
    {
      key: 'tailscale',
      label: 'Tailscale',
      labelEn: 'Tailscale',
      enabled: Boolean(enCh.tailscale),
      detected: desc.tailscale.length > 0 || Boolean(desc.tailscaleHttpsUrl) || Boolean(desc.tailscaleCustomHost),
      available: Boolean(enCh.tailscale && (desc.tailscale.length > 0 || Boolean(desc.tailscaleHttpsUrl) || Boolean(desc.tailscaleCustomHost))),
      rawHost: tsDisplayHost,
      displayHost: enCh.tailscale
        ? ((desc.tailscaleHttpsUrl && (!desc.tailscaleCustomHost || String(desc.tailscaleDnsName || '').toLowerCase() === desc.tailscaleCustomHost))
            ? `HTTPS · ${desc.tailscaleDnsName}`
            : tsDisplayHost)
        : (tsDisplayHost ? `已停用 · ${tsDisplayHost}` : '已停用'),
      entryHost: tsEntryHost,
      entryBaseUrl: (desc.tailscaleHttpsUrl && (!desc.tailscaleCustomHost || String(desc.tailscaleDnsName || '').toLowerCase() === desc.tailscaleCustomHost))
        ? desc.tailscaleHttpsUrl
        : '',
      httpsUrl: desc.tailscaleHttpsUrl || '',
      httpsHint: desc.tailscaleHttpsHint || '',
      customHost: cfg.tailscaleCustomHost || '',
      iface: desc.tailscale[0]?.iface || ''
    },
    {
      key: 'bonjour',
      label: 'Bonjour',
      labelEn: 'Bonjour',
      enabled: Boolean(enCh.bonjour),
      detected: Boolean(bonjourEntryHost),
      available: Boolean(enCh.bonjour && bonjourEntryHost),
      rawHost: bonjourEntryHost,
      displayHost: enCh.bonjour ? bonjourEntryHost : (bonjourEntryHost ? `已停用 · ${bonjourEntryHost}` : '已停用'),
      entryHost: bonjourEntryHost,
      iface: desc.primaryLan?.iface || ''
    },
    tunnelChannel
  ].map((ch) => {
    if (!ch.available || (!ch.entryHost && !ch.entryBaseUrl)) return { ...ch, url: '', qrSvg: '' };
    const { url, qrSvg } = mkQrSafe(ch.entryHost, ch.entryBaseUrl || '');
    return { ...ch, url, qrSvg };
  });

  const tailscaleUrls = enCh.tailscale ? desc.tailscale.map((x) => ({ ...x, ...mkQrSafe(x.address) })) : [];
  const lanUrls = enCh.lan ? desc.lan.map((x) => ({ ...x, ...mkQrSafe(x.address) })) : [];

  const isTailscaleHttpsCh = (c) => Boolean(
    c && c.key === 'tailscale' && c.available
    && (c.httpsUrl || (c.entryBaseUrl && String(c.entryBaseUrl).startsWith('https://')) || String(c.url || '').startsWith('https://'))
  );
  const pickedChannel = channels.find((c) => c.key === 'tunnel' && c.available && isFixedTunnelMode(c.mode))
    || channels.find((c) => isTailscaleHttpsCh(c))
    || channels.find((c) => c.key === 'lan' && c.available)
    || channels.find((c) => c.key === 'tailscale' && c.available)
    || channels.find((c) => c.key === 'tunnel' && c.available)
    || channels.find((c) => c.available);
  const localBuilt = mkQrSafe('127.0.0.1');
  const localUrl = localBuilt.url;
  const localhostUrl = mkQrSafe('localhost').url;
  const primary = pickedChannel
    ? { iface: pickedChannel.iface, address: pickedChannel.entryHost, kind: pickedChannel.key, url: pickedChannel.url, qrSvg: pickedChannel.qrSvg }
    : { iface: '', address: '', kind: 'none', url: '', qrSvg: '' };

  return {
    port: cfg.port,
    token: cfg.token,
    configPath: getRemoteConfigPath(),
    deviceName: desc.deviceName,
    bonjourHost: desc.bonjourHost,
    tailscaleDnsName: desc.tailscaleDnsName,
    tailscaleCustomHost: cfg.tailscaleCustomHost || '',
    enabledChannels: enCh,
    remoteDisplay: sanitizeRemoteDisplayConfig(cfg.remoteDisplay),
    tunnelEnabled: Boolean(cfg.tunnelEnabled),
    tunnelMode: cfg.tunnelMode,
    tunnelHostname: cfg.tunnelHostname || '',
    hasTunnelToken: Boolean(cfg.tunnelToken),
    tunnelStatus: {
      enabled: Boolean(cfg.tunnelEnabled),
      mode: cfg.tunnelMode,
      state: effTunnel.state,
      publicUrl: tunnelActiveUrl,
      error: effTunnel.error || '',
      binaryAvailable: Boolean(effTunnel.binaryAvailable),
      installCommand: cloudflaredInstall.command
    },
    cloudflaredInstall,
    hosts: desc.hosts,
    endpoints: desc.endpoints,
    channels,
    pairedCount: devSummary.pairedCount,
    onlineCount: devSummary.onlineCount,
    pairedDevices: devSummary.devices,
    fusedUrl: primary.url,
    primaryUrl: primary.url,
    primaryKind: primary.kind,
    qrSvg: primary.qrSvg,
    tailscaleUrls,
    lanUrls,
    localUrl,
    localhostUrl,
    tailscaleHttpsUrl: desc.tailscaleHttpsUrl || '',
    tailscaleHttpsHint: desc.tailscaleHttpsHint || ''
  };
}

function printRemoteCli({ resetToken = false, jsonMode = false, tunnelAction = '' } = {}) {
  if (tunnelAction === 'on' || tunnelAction === 'off') {
    saveRemoteTunnelConfig({ enabled: tunnelAction === 'on' });
    if (!jsonMode) {
      console.log(tunnelAction === 'on'
        ? '✅ 已开启 Cloudflare 远程公网隧道（若桌面端正在运行，点弹窗刷新或在弹窗开关切换即可生效）'
        : '⭕ 已关闭 Cloudflare 远程公网隧道');
    }
  }
  const info = buildRemoteInfo({ resetToken });
  if (jsonMode) {
    console.log(JSON.stringify(info, null, 2));
    return;
  }

  console.log('');
  console.log(`📱 Antigravity 手机远程操作面板（多通道融合 · ${info.deviceName}）`);
  if (resetToken) console.log('🔑 已重置并生成新的配对 Token（旧链接将自动失效）');
  console.log('');

  for (const ch of (info.channels || [])) {
    if (ch.available) {
      console.log(`✅ ${ch.label.padEnd(14, ' ')} ${ch.displayHost} (${ch.iface || 'auto'})`);
    } else {
      console.log(`⭕ ${ch.label.padEnd(14, ' ')} ${ch.key === 'tunnel' ? ch.displayHost : '未就绪'}`);
    }
  }
  console.log('');
  console.log(`🔗 配对链接: ${info.fusedUrl}`);
  console.log(`🖥️ 本机调试地址: ${info.localUrl}`);
  console.log('');
  console.log('📷 用 iPhone 相机扫描下方二维码即可打开：');
  console.log('');
  if (info.primaryUrl) {
    try {
      const primaryGrid = encodeQrCodeMatrix(info.primaryUrl);
      const cols = Number(process.stdout.columns || 0);
      const qrForTerminal = (cols > 0 && cols < primaryGrid.length + 6)
        ? `http://${(info.tailscaleUrls[0]?.address || info.lanUrls[0]?.address || '127.0.0.1')}:${info.port}/?token=${info.token}`
        : info.primaryUrl;
      console.log(renderTerminalQr(qrForTerminal));
    } catch (err) {
      console.log(`⚠️ 融合二维码字符过长已降级，请直接复制上方融合链接或缩短主机名后重试 (${err?.message || err})`);
    }
  } else {
    console.log('⚠️ 所有连接通道均已停用，请启用至少一种连接方式。');
  }
  console.log('');
  console.log('💡 使用提示：');
  console.log('   1. 扫码在 Safari 打开后，点击底部「分享」→「添加到主屏幕」');
  console.log('   2. 支持 ag-context-meter remote --tunnel on|off 开关 Cloudflare 公网隧道（免装 Tailscale）');
  console.log('   3. 在聊天区右滑即可拉出左侧会话抽屉，底部可直接切换模型/权限与拍照传图');
  console.log('');
}


  return {
    acceptsGzipEncoding,
    probeHintCache,
    parseTailscalePingOutput,
    probeClientPrivateReachability,
    extractCompactUsageSummary,
    createRemoteHttpHandler,
    startMobileRemoteServer,
    collectFusedEndpointDescriptor,
    buildRemoteInfo,
    printRemoteCli
  };
}

module.exports = { createHttpServerDomain };
