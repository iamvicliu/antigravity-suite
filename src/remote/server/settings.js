'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { resolveSidebarOrgFlags } = require('../../shared/sidebar-organization');

function isCatalogTestEnv() {
  return process.env.AG_METER_TEST_MODE === '1' || process.env.NODE_ENV === 'test' || Boolean(process.env.NODE_TEST_CONTEXT);
}

const SENSITIVE_SYSTEM_PREFIXES = [
  '/System',
  '/usr',
  '/bin',
  '/sbin',
  '/etc',
  '/var',
  '/private/etc',
  '/private/var',
  '/Applications/Antigravity.app'
];
const SENSITIVE_DIR_SEGMENTS_RE = /(?:^|\/)(?:\.ssh|\.gnupg|\.aws|1Password|\.gemini|\.kube|\.docker|\.npmrc|\.netrc|keychains|\.claude|\.codex|\.gcloud|\.azure|\.password-store)(?:\/|$)/i;

function isSensitiveHostPath(absPath, options = {}) {
  const normalized = path.resolve(String(absPath || '')).replace(/\\/g, '/');
  if (!normalized) return true;
  if (SENSITIVE_DIR_SEGMENTS_RE.test(normalized)) {
    return true;
  }
  const normalizedLower = normalized.toLowerCase();
  const homeBase = String(options.homeDir || os.homedir() || '').trim();
  if (homeBase) {
    const homeNorm = path.resolve(homeBase).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
    let homeReal = homeNorm;
    try { homeReal = fs.realpathSync(homeBase).replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase(); } catch {}
    for (const h of (homeReal && homeReal !== homeNorm ? [homeNorm, homeReal] : [homeNorm])) {
      for (const sub of ['/library', '/.config/op', '/.config/gh', '/.config/gcloud', '/.config/hub']) {
        const sensitiveHomePrefix = `${h}${sub}`;
        if (normalizedLower === sensitiveHomePrefix || normalizedLower.startsWith(`${sensitiveHomePrefix}/`)) {
          return true;
        }
      }
    }
  }
  // 生产环境无条件屏蔽全部系统前缀（含 /var 与 /private/var，且大小写无关以覆盖 macOS APFS）；
  // 仅在自动化测试环境（NODE_TEST_CONTEXT）下对 os.tmpdir() 内的隔离临时沙箱放行 /var 前缀以便单测运行
  let inTestTmpDir = false;
  if (!options.forceProd && (isCatalogTestEnv() || Boolean(process.env.NODE_TEST_CONTEXT))) {
    const tmpLogical = path.resolve(os.tmpdir()).replace(/\\/g, '/').toLowerCase();
    let tmpReal = tmpLogical;
    try { tmpReal = fs.realpathSync(os.tmpdir()).replace(/\\/g, '/').toLowerCase(); } catch {}
    inTestTmpDir = normalizedLower === tmpLogical
      || normalizedLower.startsWith(`${tmpLogical}/`)
      || normalizedLower === tmpReal
      || normalizedLower.startsWith(`${tmpReal}/`);
  }
  for (const prefix of SENSITIVE_SYSTEM_PREFIXES) {
    const prefixLower = prefix.toLowerCase();
    if (inTestTmpDir && (prefixLower === '/var' || prefixLower === '/private/var')) continue;
    if (normalizedLower === prefixLower || normalizedLower.startsWith(`${prefixLower}/`)) {
      return true;
    }
  }
  return false;
}

const SENSITIVE_MEDIA_DIR_RE = /(?:^|[\\/])(?:\.ssh|\.gnupg|\.aws|1Password|\.kube|\.docker|keychains|\.claude|\.codex|\.gcloud|\.azure|\.password-store)(?:[\\/]|$)/i;
const SENSITIVE_MEDIA_FILE_RE = /^(?:\.env.*|id_rsa.*|id_ed25519.*|id_ecdsa.*|\.npmrc|\.netrc|\.pypirc|\.git-credentials|\.zsh_history|\.bash_history|\.sh_history|\.python_history|\.node_repl_history|\.mysql_history|\.psql_history|credentials\.json|token\.json|auth\.json|.*\.(?:pem|key|p12|pfx|jks|kdbx|ovpn))$/i;

const DEFAULT_REMOTE_PORT = 18765;
const MAX_ACTION_BODY_BYTES = 15 * 1024 * 1024;
const activeCompletedSendSpillPaths = new Set();
let completedSpillExitHookRegistered = false;
function registerCompletedSendSpillFile(filePath) {
  if (!filePath) return;
  activeCompletedSendSpillPaths.add(filePath);
  if (completedSpillExitHookRegistered) return;
  completedSpillExitHookRegistered = true;
  process.once('exit', () => {
    for (const fp of activeCompletedSendSpillPaths) {
      try { fs.rmSync(fp, { force: true }); } catch {}
    }
    activeCompletedSendSpillPaths.clear();
  });
}
const CONFIG_FILE_NAME = 'remote-config.json';
const TUNNEL_STATE_FILE_NAME = '.cloudflared-tunnel-state.json';
const MOBILE_UI_VERSION = '2.1.0';
const PING_GIF_BUFFER = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
const DEFAULT_REMOTE_DISPLAY_CONFIG = {
  showContextPanel: true,
  showUsagePanel: true,
  showQuotaPill: true,
  showChannelMeta: true,
  showSidebar: true,
  showThinking: false,
  showQuickChips: true,
  showComposerTools: true,
  showApprovals: true
};

function sanitizeRemoteDisplayConfig(raw) {
  const src = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
  const out = {};
  for (const [k, defVal] of Object.entries(DEFAULT_REMOTE_DISPLAY_CONFIG)) {
    out[k] = typeof src[k] === 'boolean' ? src[k] : defVal;
  }
  return out;
}

const DEFAULT_REMOTE_QUICK_PROMPTS = [
  { id: 'tpl-continue', label: '继续', text: '继续', autoSend: true },
  { id: 'tpl-zh', label: '用中文回答', text: '用中文回答', autoSend: true },
  { id: 'tpl-run', label: '跑一下', text: '跑一下', autoSend: true },
  { id: 'tpl-implement', label: '直接实现', text: '直接实现', autoSend: true },
  { id: 'tpl-fix-err', label: '修复这个报错', text: '修复这个报错：\n', autoSend: false },
  { id: 'tpl-optimize', label: '优化一下', text: '优化一下', autoSend: true }
];

const REMOTE_BUILTIN_POOL_DEFS = [
  { id: 'plan', label: '/plan 规划', text: '/plan ', supportsAutoSend: false },
  { id: 'grill-me', label: '/grill-me 追问', text: '/grill-me ', supportsAutoSend: false },
  { id: 'btw', label: '/btw 旁路提问', text: '/btw ', supportsAutoSend: false },
  { id: 'learn', label: '/learn 沉淀', text: '/learn ', supportsAutoSend: false },
  { id: 'goal', label: '/goal 持续到底', text: '/goal ', supportsAutoSend: false },
  { id: 'boost', label: '/boost 深度攻坚', text: '/boost ', supportsAutoSend: false },
  { id: 'swarm', label: '/swarm 蜂群', text: '/swarm ', supportsAutoSend: false },
  { id: 'teamwork', label: '/teamwork 团队', text: '/teamwork ', supportsAutoSend: false },
  { id: 'browser', label: '/browser 浏览器', text: '/browser ', supportsAutoSend: false },
  { id: 'schedule', label: '/schedule 定时', text: '/schedule ', supportsAutoSend: false },
  { id: 'reload', label: '重载规则', text: '重新读取 AGENTS', supportsAutoSend: true }
];

function buildRemoteQuickPrompts(uiPrefs = null) {
  const rawList = uiPrefs && Array.isArray(uiPrefs.quickPrompts) ? uiPrefs.quickPrompts : null;
  const baseList = [];
  const seenText = new Set();
  if (rawList) {
    for (let i = 0; i < rawList.length; i++) {
      const item = rawList[i];
      if (!item || typeof item !== 'object') continue;
      const label = String(item.label ?? '').trim();
      const text = String(item.text ?? '');
      if (!label || !text.trim()) continue;
      const trimmed = text.trim();
      if (trimmed === '/compact' || seenText.has(trimmed)) continue;
      seenText.add(trimmed);
      const rawId = String(item.id || '').trim();
      baseList.push({
        id: rawId && /^[a-zA-Z0-9_-]{1,32}$/.test(rawId) ? rawId : `custom-${i}`,
        label: label.slice(0, 24),
        text: text.slice(0, 2000),
        autoSend: Boolean(item.autoSend)
      });
      if (baseList.length >= 16) break;
    }
  }
  if (!baseList.length) {
    for (const def of DEFAULT_REMOTE_QUICK_PROMPTS) {
      const trimmed = def.text.trim();
      if (!seenText.has(trimmed)) {
        seenText.add(trimmed);
        baseList.push({ ...def });
      }
    }
  }

  const poolObj = uiPrefs && uiPrefs.quickPool && typeof uiPrefs.quickPool === 'object' ? uiPrefs.quickPool : null;
  if (poolObj && baseList.length < 16) {
    const autoSendBuiltin = uiPrefs.quickAutoSendBuiltin !== false;
    for (const p of REMOTE_BUILTIN_POOL_DEFS) {
      if (baseList.length >= 16) break;
      if (poolObj[p.id] !== true) continue;
      const trimmed = p.text.trim();
      if (seenText.has(trimmed)) continue;
      seenText.add(trimmed);
      baseList.push({
        id: p.id,
        label: p.label,
        text: p.text,
        autoSend: Boolean(p.supportsAutoSend && autoSendBuiltin)
      });
    }
  }
  return baseList.slice(0, 16);
}

const REMOTE_BUILTIN_POOL_ID_SET = new Set(REMOTE_BUILTIN_POOL_DEFS.map((d) => d.id));

function sanitizeRemoteQuickPool(raw) {
  const src = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
  const out = {};
  for (const def of REMOTE_BUILTIN_POOL_DEFS) {
    if (typeof src[def.id] === 'boolean') {
      out[def.id] = src[def.id];
    }
  }
  return out;
}

function sanitizeRemoteQuickPromptsList(raw) {
  if (raw === null) return null;
  if (!Array.isArray(raw)) return undefined;
  const out = [];
  const seenText = new Set();
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!item || typeof item !== 'object') continue;
    const label = String(item.label ?? '').trim();
    const text = String(item.text ?? '');
    if (!label || !text.trim()) continue;
    const trimmed = text.trim();
    if (trimmed === '/compact' || seenText.has(trimmed)) continue;
    seenText.add(trimmed);
    const rawId = String(item.id || '').trim();
    out.push({
      id: rawId && /^[a-zA-Z0-9_-]{1,32}$/.test(rawId) ? rawId : `custom-${out.length}`,
      label: label.slice(0, 24),
      text: text.slice(0, 2000),
      autoSend: Boolean(item.autoSend)
    });
    if (out.length >= 16) break;
  }
  return out;
}

function normalizeNewChatModelPolicy(raw) {
  const val = String(raw || '').trim().toLowerCase();
  if (val === 'inherit' || val === 'inherit_last') return 'inherit';
  return 'preset';
}

function sanitizeNewChatDefaultModel(raw) {
  if (!raw || raw === '__client_default__') return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) return null;
  const label = String(raw.label || raw.model || '').trim().slice(0, 120);
  const modelId = String(raw.modelId || raw.selectedModelId || '').trim().slice(0, 120);
  const plannerModelId = String(raw.plannerModelId || '').trim().slice(0, 120);
  const plannerLabel = String(raw.plannerLabel || '').trim().slice(0, 120);
  const rawVal = Number(raw.plannerValue || 0);
  const plannerValue = (Number.isFinite(rawVal) && rawVal > 0) ? Math.round(rawVal) : 0;
  const effortKey = String(raw.effortKey || '').trim().toLowerCase().slice(0, 16);
  const orchestrator = Boolean(raw.orchestrator === true || plannerModelId || plannerLabel || plannerValue > 0);
  if (!label && !modelId && !plannerModelId && !plannerLabel && plannerValue <= 0) {
    return null;
  }
  return {
    ...(label ? { label } : {}),
    ...(modelId ? { modelId } : {}),
    orchestrator,
    ...(orchestrator && plannerModelId ? { plannerModelId } : {}),
    ...(orchestrator && plannerLabel ? { plannerLabel } : {}),
    ...(orchestrator && plannerValue > 0 ? { plannerValue } : {}),
    ...(orchestrator && effortKey ? { effortKey } : {})
  };
}

function sanitizeRemoteSettingsPatch(raw) {
  const src = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
  const result = { hasDisplayPatch: false, remoteDisplay: null, hasUiPrefsPatch: false, uiPreferences: null };
  const rawDisp = src.remoteDisplay !== undefined ? src.remoteDisplay : src.displayConfig;
  if (rawDisp && typeof rawDisp === 'object' && !Array.isArray(rawDisp)) {
    const dispPatch = {};
    for (const k of Object.keys(DEFAULT_REMOTE_DISPLAY_CONFIG)) {
      if (k === 'showSidebar') continue; // fail-closed: 禁止远程设置隐藏侧边栏导致唯一设置入口锁死
      if (typeof rawDisp[k] === 'boolean') {
        dispPatch[k] = rawDisp[k];
      }
    }
    if (Object.keys(dispPatch).length > 0) {
      result.hasDisplayPatch = true;
      result.remoteDisplay = dispPatch;
    }
  }
  const rawUi = (src.uiPreferences && typeof src.uiPreferences === 'object' && !Array.isArray(src.uiPreferences))
    ? src.uiPreferences
    : src;
  const uiPatch = {};
  for (const boolKey of ['longFold', 'showApiReferenceCost', 'transcriptSearch', 'autoCompact', 'autoAccept', 'quickAutoSendBuiltin', 'enableProjectGroups', 'enableConversationFolders']) {
    if (typeof rawUi[boolKey] === 'boolean') {
      uiPatch[boolKey] = rawUi[boolKey];
    }
  }
  if (rawUi.quickPool && typeof rawUi.quickPool === 'object' && !Array.isArray(rawUi.quickPool)) {
    const cleanPool = sanitizeRemoteQuickPool(rawUi.quickPool);
    if (Object.keys(cleanPool).length > 0) {
      uiPatch.quickPool = cleanPool;
    }
  }
  if (rawUi.quickPrompts !== undefined) {
    const cleanPrompts = sanitizeRemoteQuickPromptsList(rawUi.quickPrompts);
    if (cleanPrompts !== undefined) {
      uiPatch.quickPrompts = cleanPrompts;
    }
  }
  if (typeof rawUi.newChatModelPolicy === 'string') {
    uiPatch.newChatModelPolicy = normalizeNewChatModelPolicy(rawUi.newChatModelPolicy);
  }
  if (Object.prototype.hasOwnProperty.call(rawUi, 'newChatDefaultModel')) {
    uiPatch.newChatDefaultModel = sanitizeNewChatDefaultModel(rawUi.newChatDefaultModel);
  }
  if (Object.keys(uiPatch).length > 0) {
    result.hasUiPrefsPatch = true;
    result.uiPreferences = uiPatch;
  }
  return result;
}

function createSettingsDomain() {
let cachedRemoteQuickPrompts = null;
let cachedRemoteQuickPromptsAt = 0;

let cachedRemoteUiPrefs = null;
let cachedRemoteUiPrefsAt = 0;
let cachedRemoteUiPrefsStatSig = '';
let cachedRemoteExtPrefs = null;
let cachedRemoteExtPrefsAt = 0;
let cachedRemoteExtPrefsStatSig = '';

function invalidateRemoteSettingsCache() {
  cachedRemoteQuickPrompts = null;
  cachedRemoteQuickPromptsAt = 0;
  cachedRemoteUiPrefs = null;
  cachedRemoteUiPrefsAt = 0;
  cachedRemoteUiPrefsStatSig = '';
  cachedRemoteExtPrefs = null;
  cachedRemoteExtPrefsAt = 0;
  cachedRemoteExtPrefsStatSig = '';
}

function resolveCachedRemoteQuickPrompts() {
  const now = Date.now();
  if (cachedRemoteQuickPrompts && (now - cachedRemoteQuickPromptsAt) < 2000) {
    return cachedRemoteQuickPrompts;
  }
  let next = DEFAULT_REMOTE_QUICK_PROMPTS;
  try {
    const collector = require('../../../meter-collector');
    const res = collector && typeof collector.getPluginSettings === 'function'
      ? collector.getPluginSettings()
      : null;
    next = buildRemoteQuickPrompts(res?.uiPreferences || null);
  } catch {
    next = DEFAULT_REMOTE_QUICK_PROMPTS;
  }
  cachedRemoteQuickPrompts = next;
  cachedRemoteQuickPromptsAt = now;
  return next;
}

function resolveCachedRemoteUiPrefs() {
  const now = Date.now();
  let curStatSig = '';
  try {
    const collector = require('../../../meter-collector');
    if (collector && typeof collector.getCustomPlanPath === 'function') {
      const st = fs.statSync(collector.getCustomPlanPath());
      curStatSig = `${st.mtimeMs}:${st.size}`;
    }
  } catch {
    curStatSig = '';
  }
  if (
    cachedRemoteUiPrefs
    && (now - cachedRemoteUiPrefsAt) < 2000
    && curStatSig === cachedRemoteUiPrefsStatSig
  ) {
    return cachedRemoteUiPrefs;
  }
  let next = { longFold: true, showApiReferenceCost: true, transcriptSearch: true };
  try {
    const collector = require('../../../meter-collector');
    const res = collector && typeof collector.getPluginSettings === 'function'
      ? collector.getPluginSettings()
      : null;
    const uiPrefs = res?.uiPreferences;
    next = {
      longFold: uiPrefs?.longFold !== false,
      showApiReferenceCost: uiPrefs?.showApiReferenceCost !== false,
      transcriptSearch: uiPrefs?.transcriptSearch !== false
    };
  } catch {
    next = { longFold: true, showApiReferenceCost: true, transcriptSearch: true };
  }
  cachedRemoteUiPrefs = next;
  cachedRemoteUiPrefsAt = now;
  cachedRemoteUiPrefsStatSig = curStatSig;
  return next;
}

function resolveCachedRemoteExtendedPrefs() {
  const now = Date.now();
  let curStatSig = '';
  try {
    const collector = require('../../../meter-collector');
    if (collector && typeof collector.getCustomPlanPath === 'function') {
      const st = fs.statSync(collector.getCustomPlanPath());
      curStatSig = `${st.mtimeMs}:${st.size}`;
    }
  } catch {
    curStatSig = '';
  }
  if (
    cachedRemoteExtPrefs
    && (now - cachedRemoteExtPrefsAt) < 2000
    && curStatSig === cachedRemoteExtPrefsStatSig
  ) {
    return cachedRemoteExtPrefs;
  }
  const base = resolveCachedRemoteUiPrefs();
  let next = {
    ...base,
    autoCompact: true,
    autoAccept: false,
    quickAutoSendBuiltin: true,
    quickPool: {},
    customQuickPrompts: null,
    newChatModelPolicy: 'preset',
    newChatDefaultModel: null,
    enableProjectGroups: false,
    enableConversationFolders: false
  };
  try {
    const collector = require('../../../meter-collector');
    const res = collector && typeof collector.getPluginSettings === 'function'
      ? collector.getPluginSettings()
      : null;
    const uiPrefs = res?.uiPreferences;
    const orgFlags = resolveSidebarOrgFlags(uiPrefs);
    const cleanCustom = Array.isArray(uiPrefs?.quickPrompts)
      ? sanitizeRemoteQuickPromptsList(uiPrefs.quickPrompts)
      : null;
    next = {
      ...base,
      autoCompact: uiPrefs?.autoCompact !== false,
      autoAccept: uiPrefs?.autoAccept === true,
      quickAutoSendBuiltin: uiPrefs?.quickAutoSendBuiltin !== false,
      quickPool: sanitizeRemoteQuickPool(uiPrefs?.quickPool),
      customQuickPrompts: (Array.isArray(cleanCustom) && cleanCustom.length > 0) ? cleanCustom : null,
      newChatModelPolicy: normalizeNewChatModelPolicy(uiPrefs?.newChatModelPolicy),
      newChatDefaultModel: sanitizeNewChatDefaultModel(uiPrefs?.newChatDefaultModel),
      enableProjectGroups: orgFlags.enableProjectGroups,
      enableConversationFolders: orgFlags.enableConversationFolders
    };
  } catch {}
  cachedRemoteExtPrefs = next;
  cachedRemoteExtPrefsAt = now;
  cachedRemoteExtPrefsStatSig = curStatSig;
  return next;
}

  return {
    isCatalogTestEnv,
    SENSITIVE_SYSTEM_PREFIXES,
    SENSITIVE_DIR_SEGMENTS_RE,
    isSensitiveHostPath,
    SENSITIVE_MEDIA_DIR_RE,
    SENSITIVE_MEDIA_FILE_RE,
    DEFAULT_REMOTE_PORT,
    MAX_ACTION_BODY_BYTES,
    registerCompletedSendSpillFile,
    CONFIG_FILE_NAME,
    TUNNEL_STATE_FILE_NAME,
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
  };
}

module.exports = {
  createSettingsDomain,
  isCatalogTestEnv,
  SENSITIVE_SYSTEM_PREFIXES,
  SENSITIVE_DIR_SEGMENTS_RE,
  isSensitiveHostPath,
  SENSITIVE_MEDIA_DIR_RE,
  SENSITIVE_MEDIA_FILE_RE,
  DEFAULT_REMOTE_PORT,
  MAX_ACTION_BODY_BYTES,
  registerCompletedSendSpillFile,
  CONFIG_FILE_NAME,
  TUNNEL_STATE_FILE_NAME,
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
  sanitizeRemoteSettingsPatch
};
