#!/usr/bin/env node
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const zlib = require('zlib');
const crypto = require('crypto');
const { pathToFileURL } = require('url');
const { execFile, execFileSync, spawn } = require('child_process');
const { getStateDir, resolveActiveCdpTarget } = require('./asar-engine');
const { safeReadJsonSync, safeWriteJsonSync } = require('./meter-storage');
const { detectProxyConfig } = require('./meter-proxy');
const { searchTranscripts } = require('./meter-search');
const {
  computeCompletedUnreadCount,
  sanitizeNotificationPreview,
  resolveNotificationTurnKey,
  formatPushNotificationEvent,
  createWebPushManager,
  buildPwaIconPng
} = require('./remote-web-push');
const {
  sanitizeLockWaitQueueConfig,
  isWaitQueueConfigured,
  createLockWaitQueueController
} = require('./lock-waitq');
const {
  SANDBOX_TAILWIND_CDN_URL,
  REMOTE_HOST_THEME_TOKENS,
  buildMobileIconSvg,
  buildManifestJson,
  buildServiceWorkerJs,
  buildUnauthorizedHtml,
  buildMobileAppHtml: buildMobileAppHtmlFromUi
} = require('./src/remote/ui');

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
  for (const boolKey of ['longFold', 'showApiReferenceCost', 'transcriptSearch', 'autoCompact', 'autoAccept', 'quickAutoSendBuiltin']) {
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
  if (Object.keys(uiPatch).length > 0) {
    result.hasUiPrefsPatch = true;
    result.uiPreferences = uiPatch;
  }
  return result;
}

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
    const collector = require('./meter-collector');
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
    const collector = require('./meter-collector');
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
    const collector = require('./meter-collector');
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
    const collector = require('./meter-collector');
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
    customQuickPrompts: null
  };
  try {
    const collector = require('./meter-collector');
    const res = collector && typeof collector.getPluginSettings === 'function'
      ? collector.getPluginSettings()
      : null;
    const uiPrefs = res?.uiPreferences;
    const cleanCustom = Array.isArray(uiPrefs?.quickPrompts)
      ? sanitizeRemoteQuickPromptsList(uiPrefs.quickPrompts)
      : null;
    next = {
      ...base,
      autoCompact: uiPrefs?.autoCompact !== false,
      autoAccept: uiPrefs?.autoAccept === true,
      quickAutoSendBuiltin: uiPrefs?.quickAutoSendBuiltin !== false,
      quickPool: sanitizeRemoteQuickPool(uiPrefs?.quickPool),
      customQuickPrompts: (Array.isArray(cleanCustom) && cleanCustom.length > 0) ? cleanCustom : null
    };
  } catch {}
  cachedRemoteExtPrefs = next;
  cachedRemoteExtPrefsAt = now;
  cachedRemoteExtPrefsStatSig = curStatSig;
  return next;
}

// ==================== 配置与内网安全校验 ====================

function getRemoteConfigPath() {
  return path.join(getStateDir(), CONFIG_FILE_NAME);
}

function getTunnelStatePath() {
  return path.join(getStateDir(), TUNNEL_STATE_FILE_NAME);
}

function normalizeTunnelMode(raw) {
  if (raw === 'named' || raw === 'external') return raw;
  return 'quick';
}

function isFixedTunnelMode(mode) {
  return mode === 'named' || mode === 'external';
}

function extractCloudflareTunnelToken(raw) {
  const text = String(raw || '').trim();
  if (!text) return '';
  const m = text.match(/\beyJ[A-Za-z0-9+/_-]{8,}=*(?:\.[A-Za-z0-9+/_-]+=*)*/);
  if (!m) return '';
  const matched = m[0];
  if (!matched.includes('.')) {
    const eqMatch = matched.match(/=+$/);
    if (eqMatch && eqMatch[0].length > 2) return '';
    const unpadded = matched.replace(/=+$/, '').replace(/-/g, '+').replace(/_/g, '/');
    if (unpadded.length % 4 === 1) return '';
    const padLen = (4 - (unpadded.length % 4)) % 4;
    return unpadded + '='.repeat(padLen);
  }
  const parts = matched.split('.');
  if (parts.length < 2 || parts.length > 3 || parts.some((p) => !p)) return '';
  return matched;
}

function decodeBase64JsonObject(seg) {
  const clean = String(seg || '').trim();
  if (!clean) return null;
  const eqMatch = clean.match(/=+$/);
  if (eqMatch && eqMatch[0].length > 2) return null;
  const normalized = clean.replace(/=+$/, '').replace(/-/g, '+').replace(/_/g, '/');
  if (!/^[A-Za-z0-9+/]+$/.test(normalized) || normalized.length % 4 === 1) return null;
  const padLen = (4 - (normalized.length % 4)) % 4;
  try {
    const decoded = Buffer.from(normalized + '='.repeat(padLen), 'base64').toString('utf8');
    const parsed = JSON.parse(decoded);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function validateCloudflareTunnelToken(raw) {
  const input = String(raw || '').trim();
  if (!input) {
    return {
      ok: false,
      token: '',
      error: '请粘贴 Cloudflare Tunnel Token 或 cloudflared service install 命令'
    };
  }
  const token = extractCloudflareTunnelToken(input);
  if (!token) {
    return {
      ok: false,
      token: '',
      error: '未能识别有效的 Cloudflare Tunnel Token（须以 eyJ 开头，或完整粘贴 cloudflared service install 命令）'
    };
  }
  if (!token.includes('.')) {
    const payload = decodeBase64JsonObject(token);
    if (!payload) {
      return {
        ok: false,
        token: '',
        error: 'Cloudflare Tunnel Token 格式损坏（Base64 JSON 解析失败，请检查是否截断或缺少结尾 =）'
      };
    }
    if (
      typeof payload.a !== 'string' || !payload.a.trim()
      || typeof payload.t !== 'string' || !payload.t.trim()
      || typeof payload.s !== 'string' || !payload.s.trim()
    ) {
      return {
        ok: false,
        token: '',
        error: 'Cloudflare Tunnel Token 缺少必要字段 (a/t/s)，请从 Zero Trust 控制台重新复制'
      };
    }
    return { ok: true, token, error: '' };
  }
  const parts = token.split('.');
  if (parts.length < 2 || parts.length > 3) {
    return { ok: false, token: '', error: 'Cloudflare Tunnel Token JWT 结构无效' };
  }
  const header = decodeBase64JsonObject(parts[0]);
  const payload = decodeBase64JsonObject(parts[1]);
  if (!header || !payload) {
    return {
      ok: false,
      token: '',
      error: 'Cloudflare Tunnel Token JWT 解析失败，请检查是否完整复制'
    };
  }
  return { ok: true, token, error: '' };
}

function validateTunnelHostname(raw) {
  let text = String(raw || '').trim();
  if (!text) {
    return {
      ok: false,
      origin: '',
      error: '请填写有效的 Cloudflare HTTPS 固定域名（例如 https://ag.example.com）'
    };
  }
  if (/^http:\/\//i.test(text)) {
    return {
      ok: false,
      origin: '',
      error: '固定域名必须使用 https://（不能使用 http://）；若无自有域名请点击「改用免登录临时隧道」'
    };
  }
  if (!/^https?:\/\//i.test(text)) text = `https://${text}`;
  try {
    const u = new URL(text);
    const host = String(u.hostname || '').replace(/^\[|\]$/g, '').toLowerCase();
    if (
      u.protocol !== 'https:'
      || !host
      || !host.includes('.')
      || u.username
      || u.password
      || u.search
      || u.hash
    ) {
      return {
        ok: false,
        origin: '',
        error: '请填写有效的 Cloudflare HTTPS 固定域名（不含凭据或查询参数，例如 https://ag.example.com）'
      };
    }
    const isIpv4Lit = /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host);
    const isIpv6Lit = host.includes(':');
    if (
      isIpv4Lit
      || isIpv6Lit
      || host === 'localhost'
      || host.endsWith('.localhost')
      || host.endsWith('.local')
      || host.endsWith('.internal')
    ) {
      return {
        ok: false,
        origin: '',
        error: '固定域名不支持 IP、localhost 或内网域名，请填写公网可解析的 HTTPS 域名'
      };
    }
    if (host === 'cloudflareaccess.com' || host.endsWith('.cloudflareaccess.com')) {
      return {
        ok: false,
        origin: '',
        error: '*.cloudflareaccess.com 是 Cloudflare Access 登录门户而非隧道公网域名（访问会停在 /#/NoAuth）；请填写隧道 Public Hostname 绑定的自有域名，若无自有域名请点「改用免登录临时隧道」'
      };
    }
    if (host === 'dash.cloudflare.com' || host === 'one.dash.cloudflare.com') {
      return {
        ok: false,
        origin: '',
        error: '请勿填写 Cloudflare 控制台地址；请填写隧道 Public Hostname 绑定的自有域名，或改用免登录临时隧道'
      };
    }
    if (host === 'trycloudflare.com' || host.endsWith('.trycloudflare.com')) {
      return {
        ok: false,
        origin: '',
        error: '*.trycloudflare.com 为临时随机域名，无需手填；请直接点击「改用免登录临时隧道」'
      };
    }
    return { ok: true, origin: u.origin, error: '' };
  } catch {
    return {
      ok: false,
      origin: '',
      error: '请填写有效的 Cloudflare HTTPS 固定域名（例如 https://ag.example.com）'
    };
  }
}

function normalizeTunnelHostname(raw) {
  const res = validateTunnelHostname(raw);
  return res.ok ? res.origin : '';
}

function validateTailscaleCustomHost(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return { ok: true, host: '', error: '' };
  if (/[\s\x00-\x1f\x7f]/.test(text)) {
    return {
      ok: false,
      host: '',
      error: '请填写有效的 Tailscale 节点 IP（100.64.0.0/10）或 MagicDNS 域名（*.ts.net）'
    };
  }
  let cleanHost = '';
  if (/^https?:\/\//i.test(text)) {
    try {
      const u = new URL(text);
      if (u.username || u.password || u.search || u.hash || (u.pathname && u.pathname !== '/')) {
        return {
          ok: false,
          host: '',
          error: 'Tailscale 节点地址仅填写 IP 或域名（无需附带路径或参数）'
        };
      }
      cleanHost = String(u.hostname || '').replace(/^\[|\]$/g, '').replace(/\.+$/, '').toLowerCase();
    } catch {
      return {
        ok: false,
        host: '',
        error: '请填写有效的 Tailscale 节点 IP（100.64.0.0/10）或 MagicDNS 域名（*.ts.net）'
      };
    }
  } else if (/^[a-z][a-z0-9+.-]*:\/\//i.test(text) || /[\/?#\\@]/.test(text)) {
    return {
      ok: false,
      host: '',
      error: '请填写有效的 Tailscale 节点 IP（100.64.0.0/10）或 MagicDNS 域名（*.ts.net）'
    };
  } else {
    const bracketMatch = text.match(/^\[([0-9a-fA-F:]+)\](?::(\d{1,5}))?$/);
    if (bracketMatch) {
      if (bracketMatch[2]) {
        const portNum = Number(bracketMatch[2]);
        if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
          return {
            ok: false,
            host: '',
            error: '请填写有效的 Tailscale 节点 IP（100.64.0.0/10）或 MagicDNS 域名（*.ts.net）'
          };
        }
      }
      cleanHost = bracketMatch[1].toLowerCase();
    } else {
      const singlePortMatch = text.match(/^([^:]+):(\d{1,5})$/);
      if (singlePortMatch) {
        const portNum = Number(singlePortMatch[2]);
        if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
          return {
            ok: false,
            host: '',
            error: '请填写有效的 Tailscale 节点 IP（100.64.0.0/10）或 MagicDNS 域名（*.ts.net）'
          };
        }
        cleanHost = singlePortMatch[1].replace(/\.+$/, '').toLowerCase();
      } else {
        cleanHost = text.replace(/\.+$/, '').toLowerCase();
      }
    }
  }

  const isCgnatV4 = isTailscaleCgnatIpv4(cleanHost);
  const v6Hextets = cleanHost.includes(':') ? expandIpv6Hextets(cleanHost) : null;
  const isTsUlaV6 = Boolean(
    v6Hextets && v6Hextets[0] === 0xfd7a && v6Hextets[1] === 0x115c && v6Hextets[2] === 0xa1e0
  );
  const isTsMagicDns = cleanHost.length <= 253
    && /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.ts\.net$/i.test(cleanHost);
  if (!isCgnatV4 && !isTsUlaV6 && !isTsMagicDns) {
    return {
      ok: false,
      host: '',
      error: '请填写有效的 Tailscale 节点 IP（100.64.0.0/10）或 MagicDNS 域名（*.ts.net）'
    };
  }
  return { ok: true, host: cleanHost, error: '' };
}

function normalizeTailscaleCustomHost(raw) {
  const res = validateTailscaleCustomHost(raw);
  return res.ok ? res.host : '';
}

function loadOrCreateRemoteConfig(options = {}) {
  const { resetToken = false } = options;
  const cfgPath = getRemoteConfigPath();
  const loaded = safeReadJsonSync(cfgPath, null);
  const existing = (loaded.ok && loaded.data && typeof loaded.data === 'object') ? loaded.data : {};

  const envPort = Number(process.env.AG_REMOTE_PORT);
  const port = (Number.isInteger(envPort) && envPort > 0 && envPort < 65536)
    ? envPort
    : ((Number.isInteger(existing.port) && existing.port > 0 && existing.port < 65536) ? existing.port : DEFAULT_REMOTE_PORT);

  let token = (!resetToken && typeof existing.token === 'string' && existing.token.length >= 24)
    ? existing.token
    : '';
  const rawCh = (existing.enabledChannels && typeof existing.enabledChannels === 'object') ? existing.enabledChannels : {};
  const defaultTunnelOn = typeof existing.tunnelEnabled === 'boolean'
    ? existing.tunnelEnabled
    : true;
  const tunnelEnabled = typeof rawCh.tunnel === 'boolean' ? rawCh.tunnel : defaultTunnelOn;
  const enabledChannels = {
    lan: typeof rawCh.lan === 'boolean' ? rawCh.lan : true,
    tailscale: typeof rawCh.tailscale === 'boolean' ? rawCh.tailscale : true,
    bonjour: typeof rawCh.bonjour === 'boolean' ? rawCh.bonjour : true,
    tunnel: tunnelEnabled
  };
  const tunnelMode = normalizeTunnelMode(existing.tunnelMode);
  const tunnelToken = typeof existing.tunnelToken === 'string'
    ? extractCloudflareTunnelToken(existing.tunnelToken)
    : '';
  const tunnelHostname = normalizeTunnelHostname(existing.tunnelHostname || '');
  const tailscaleCustomHost = normalizeTailscaleCustomHost(existing.tailscaleCustomHost || '');
  const remoteDisplay = sanitizeRemoteDisplayConfig(existing.remoteDisplay);
  const lockWaitQueue = sanitizeLockWaitQueueConfig(existing.lockWaitQueue, {});

  let changed = !loaded.ok || !existing.token || resetToken || existing.port !== port;

  if (!token) {
    token = crypto.randomBytes(24).toString('hex');
    changed = true;
  }

  const next = {
    ...existing,
    port,
    token,
    tunnelEnabled,
    enabledChannels,
    tunnelMode,
    tunnelToken,
    tunnelHostname,
    tailscaleCustomHost,
    remoteDisplay,
    lockWaitQueue,
    updatedAt: changed ? new Date().toISOString() : (existing.updatedAt || new Date().toISOString())
  };

  if (changed) {
    safeWriteJsonSync(cfgPath, next, {
      indent: 2,
      validate: (d) => d && typeof d.token === 'string' && d.token.length >= 24
    });
    try {
      fs.chmodSync(cfgPath, 0o600);
    } catch {}
  }

  return next;
}

// ==================== 已关联远程设备追踪（内存级，随 Token 隔离） ====================

const DEVICE_ONLINE_TTL_MS = 15000;
const MAX_PAIRED_DEVICES = 50;
const MAX_CLIENT_SESSIONS = 128;
const CLIENT_SESSION_TTL_MS = 24 * 3600 * 1000;
let trackedDeviceToken = '';
const pairedDevicesMap = new Map();
const remoteClientSessions = new Map();
let actionQueueTail = Promise.resolve();

function enqueueRemoteAction(task) {
  const next = actionQueueTail.then(task, task);
  actionQueueTail = next.catch(() => {});
  return next;
}

function syncTrackedDeviceToken(activeToken) {
  const clean = String(activeToken || '');
  if (clean && clean !== trackedDeviceToken) {
    pairedDevicesMap.clear();
    remoteClientSessions.clear();
    trackedDeviceToken = clean;
  }
}

function extractRequestClientId(req, urlObj = null, body = null) {
  const raw = String(
    req?.headers?.['x-ag-client-id']
    || urlObj?.searchParams?.get('clientId')
    || body?.clientId
    || ''
  ).trim().slice(0, 64);
  return /^[A-Za-z0-9._:-]{4,64}$/.test(raw) ? raw : '';
}

function getOrCreateClientSession(clientId, activeToken, now = Date.now()) {
  const cleanId = String(clientId || '').trim();
  if (!/^[A-Za-z0-9._:-]{4,64}$/.test(cleanId)) return null;
  syncTrackedDeviceToken(activeToken);
  if (remoteClientSessions.has(cleanId)) {
    const existing = remoteClientSessions.get(cleanId);
    existing.lastSeenAt = now;
    return existing;
  }
  for (const [k, s] of Array.from(remoteClientSessions.entries())) {
    if (!s || (now - (s.lastSeenAt || 0)) > CLIENT_SESSION_TTL_MS) {
      remoteClientSessions.delete(k);
    }
  }
  while (remoteClientSessions.size >= MAX_CLIENT_SESSIONS) {
    let oldestKey = null;
    let oldestSeen = Infinity;
    for (const [k, s] of remoteClientSessions.entries()) {
      if ((s?.lastSeenAt || 0) < oldestSeen) {
        oldestSeen = s?.lastSeenAt || 0;
        oldestKey = k;
      }
    }
    if (!oldestKey) break;
    remoteClientSessions.delete(oldestKey);
  }
  const created = {
    clientId: cleanId,
    conversationId: '',
    targetId: '',
    draftBlankWorkspace: false,
    createdAt: now,
    lastSeenAt: now
  };
  remoteClientSessions.set(cleanId, created);
  return created;
}

function getRemoteClientSession(clientId) {
  const cleanId = String(clientId || '').trim();
  const s = remoteClientSessions.get(cleanId);
  return s ? { ...s } : null;
}

function clearRemoteClientSessionsForTests() {
  remoteClientSessions.clear();
}

function buildIsolatedDraftSnapshot(baseSnap, draftPid, draftName, isBlankWorkspace = false) {
  if (!baseSnap || baseSnap.ok === false) return baseSnap;
  const cleanDraftPid = String(draftPid || '').trim();
  const isBlank = Boolean(isBlankWorkspace && !cleanDraftPid);
  const effDraftPid = isBlank ? '' : (cleanDraftPid || baseSnap.currentProjectId || '');
  const matchedProj = effDraftPid
    ? ((Array.isArray(baseSnap.projects) ? baseSnap.projects : []).find((p) => p && String(p.id || '') === effDraftPid)
      || (Array.isArray(baseSnap.projectGroups) ? baseSnap.projectGroups : []).find((g) => g && String(g.id || '') === effDraftPid))
    : null;
  const draftWsPaths = isBlank
    ? []
    : (Array.isArray(matchedProj?.workspacePaths)
      ? matchedProj.workspacePaths
      : ((matchedProj?.path || matchedProj?.workspacePath) ? [matchedProj.path || matchedProj.workspacePath] : (!cleanDraftPid && Array.isArray(baseSnap.currentWorkspacePaths) ? baseSnap.currentWorkspacePaths : [])));
  const draftPrimaryPath = isBlank ? '' : (draftWsPaths[0] || (!cleanDraftPid ? (baseSnap.currentProjectPath || '') : ''));
  const { currentProjectPath: _dropBaseDraftPath, ...baseWithoutDraftPath } = baseSnap;
  return {
    ...baseWithoutDraftPath,
    isolated: true,
    isNewConversation: true,
    sessionId: '__new__',
    activeConversationId: '',
    title: '新对话',
    currentProjectId: effDraftPid,
    currentProjectName: isBlank ? '' : String(draftName || matchedProj?.name || (!cleanDraftPid ? baseSnap.currentProjectName : '') || '').trim(),
    ...(draftPrimaryPath ? { currentProjectPath: draftPrimaryPath } : {}),
    currentWorkspacePaths: draftWsPaths,
    contextBadge: '--%',
    contextPanel: null,
    pulseText: '',
    suggestions: [],
    messages: [],
    totalMessages: 0,
    hasEarlierMessages: false,
    pendingApprovals: [],
    pendingPrompts: [],
    queuedMessages: [],
    busy: false,
    busySignal: '',
    strongDomBusy: false
  };
}

function parseDeviceLabel(rawUa, rawHint) {
  const hint = String(rawHint || '').trim();
  if (/^iPad$/i.test(hint)) return 'iPad';
  if (/^iPhone$/i.test(hint)) return 'iPhone';
  const ua = String(rawUa || '');
  if (/iPhone/i.test(ua)) return 'iPhone';
  if (/iPad/i.test(ua)) return 'iPad';
  if (/Android/i.test(ua)) return 'Android';
  if (/Macintosh|Mac OS X/i.test(ua)) return 'Mac';
  if (/Windows NT/i.test(ua)) return 'Windows';
  return '移动设备';
}

function recordPairedDeviceAccess(req, activeToken, now = Date.now(), activeTunnelUrl = '') {
  if (!req) return null;
  syncTrackedDeviceToken(activeToken);
  const headers = req.headers || {};
  let urlParams = null;
  if (typeof req.url === 'string' && req.url.includes('?')) {
    try {
      urlParams = new URL(req.url, 'http://localhost').searchParams;
    } catch {}
  }
  const queryProbe = urlParams?.get('probe') || '';
  if (queryProbe === '1' || String(headers['x-ag-probe'] || '').trim() === '1') {
    return null;
  }

  const rawDevId = String(headers['x-ag-device-id'] || urlParams?.get('did') || '').trim().slice(0, 64);
  const headerDevId = /^[A-Za-z0-9._:-]{4,64}$/.test(rawDevId) ? rawDevId : '';
  const rawFp = String(headers['x-ag-device-fp'] || urlParams?.get('fp') || '').trim().slice(0, 64);
  const deviceFp = /^[A-Za-z0-9._x@-]{4,64}$/.test(rawFp) ? rawFp : '';
  const deviceHint = String(headers['x-ag-device-hint'] || urlParams?.get('hint') || '').trim().slice(0, 24);
  const ua = String(headers['user-agent'] || '').trim();
  const label = parseDeviceLabel(ua, deviceHint);
  const cleanIp = normalizeRemoteIp(req.socket?.remoteAddress || req.ip || '');

  // 过滤本机非浏览器健康检查或 CLI 脚本探测，避免误计为关联设备（Cloudflare 隧道透传请求除外）
  const reqCh = detectRequestChannel(req, activeTunnelUrl);
  if (!headerDevId && reqCh === 'loopback' && !/Mozilla\/|Mobile|Safari|Chrome|Firefox/i.test(ua)) {
    return null;
  }

  const localHostIps = getLocalHostIpSet();
  const tsProxyIp = extractTailscaleProxyClientIp(req, reqCh, localHostIps);
  const isSelfIp = Boolean(cleanIp && localHostIps.has(cleanIp));
  const fallbackId = 'ua-' + crypto.createHash('sha1').update(`${cleanIp}|${ua}`).digest('hex').slice(0, 12);
  let finalId = headerDevId || fallbackId;
  let prev = pairedDevicesMap.get(finalId) || null;
  let earliestFirstSeen = prev?.firstSeenAt || now;
  let mergedFp = deviceFp || prev?.fp || '';
  const prevLanIp = (prev?.lastLanIp && !localHostIps.has(prev.lastLanIp)) ? prev.lastLanIp : '';
  const prevTsIp = (prev?.lastTailscaleIp && !localHostIps.has(prev.lastTailscaleIp)) ? prev.lastTailscaleIp : '';
  const freshLanHit = reqCh === 'lan' && !isSelfIp && isRfc1918Ipv4(cleanIp);
  const freshTsHit = Boolean(tsProxyIp) || (reqCh === 'tailscale' && !isSelfIp && isTailscaleCgnatIpv4(cleanIp));
  let lastLanIp = freshLanHit ? cleanIp : prevLanIp;
  let lastLanSeenAt = freshLanHit ? now : (prev?.lastLanSeenAt || 0);
  let lastTailscaleIp = tsProxyIp || (freshTsHit ? cleanIp : prevTsIp);
  let lastTailscaleSeenAt = freshTsHit ? now : (prev?.lastTailscaleSeenAt || 0);

  if (headerDevId && pairedDevicesMap.has(fallbackId)) {
    const fallbackEntry = pairedDevicesMap.get(fallbackId);
    if (fallbackEntry) {
      earliestFirstSeen = Math.min(earliestFirstSeen, fallbackEntry.firstSeenAt || now);
      if (!mergedFp && fallbackEntry.fp) mergedFp = fallbackEntry.fp;
      if (!lastLanIp && fallbackEntry.lastLanIp && !localHostIps.has(fallbackEntry.lastLanIp)) {
        lastLanIp = fallbackEntry.lastLanIp;
      }
      if ((fallbackEntry.lastLanSeenAt || 0) > lastLanSeenAt) lastLanSeenAt = fallbackEntry.lastLanSeenAt || 0;
      if (!lastTailscaleIp && fallbackEntry.lastTailscaleIp && !localHostIps.has(fallbackEntry.lastTailscaleIp)) {
        lastTailscaleIp = fallbackEntry.lastTailscaleIp;
      }
      if ((fallbackEntry.lastTailscaleSeenAt || 0) > lastTailscaleSeenAt) lastTailscaleSeenAt = fallbackEntry.lastTailscaleSeenAt || 0;
      if (!prev) prev = fallbackEntry;
    }
    pairedDevicesMap.delete(fallbackId);
  }

  // 同一物理设备跨通道（如 Cloudflare <-> Tailscale <-> LAN）或跨源切换时自动去重合并
  for (const [k, v] of Array.from(pairedDevicesMap.entries())) {
    if (k === finalId || !v) continue;
    if (v.label !== label || !ua || v.ua !== ua) continue;
    const fpCompatible = (mergedFp && v.fp) ? (mergedFp === v.fp) : true;
    if (!fpCompatible) continue;
    const exactFpMatch = Boolean(mergedFp && v.fp && mergedFp === v.fp);
    const matchesInitialNav = k.startsWith('ua-') || !headerDevId;
    const switchedInactiveChannel = v.channel !== reqCh && (now - (v.lastSeenAt || 0)) > 2500;
    if (!exactFpMatch && !matchesInitialNav && !switchedInactiveChannel) continue;

    earliestFirstSeen = Math.min(earliestFirstSeen, v.firstSeenAt || now);
    if (!mergedFp && v.fp) mergedFp = v.fp;
    if (!lastLanIp && v.lastLanIp && !localHostIps.has(v.lastLanIp)) lastLanIp = v.lastLanIp;
    if ((v.lastLanSeenAt || 0) > lastLanSeenAt) lastLanSeenAt = v.lastLanSeenAt || 0;
    if (!lastTailscaleIp && v.lastTailscaleIp && !localHostIps.has(v.lastTailscaleIp)) lastTailscaleIp = v.lastTailscaleIp;
    if ((v.lastTailscaleSeenAt || 0) > lastTailscaleSeenAt) lastTailscaleSeenAt = v.lastTailscaleSeenAt || 0;
    if (!headerDevId && !k.startsWith('ua-')) {
      finalId = k;
      prev = v;
    } else {
      if (!prev) prev = v;
      pairedDevicesMap.delete(k);
    }
  }

  if (finalId !== fallbackId && pairedDevicesMap.has(fallbackId)) {
    const fb = pairedDevicesMap.get(fallbackId);
    if (fb && fb.label === label && ua && fb.ua === ua) {
      earliestFirstSeen = Math.min(earliestFirstSeen, fb.firstSeenAt || now);
      if (!mergedFp && fb.fp) mergedFp = fb.fp;
      if (!lastLanIp && fb.lastLanIp && !localHostIps.has(fb.lastLanIp)) lastLanIp = fb.lastLanIp;
      if ((fb.lastLanSeenAt || 0) > lastLanSeenAt) lastLanSeenAt = fb.lastLanSeenAt || 0;
      if (!lastTailscaleIp && fb.lastTailscaleIp && !localHostIps.has(fb.lastTailscaleIp)) lastTailscaleIp = fb.lastTailscaleIp;
      if ((fb.lastTailscaleSeenAt || 0) > lastTailscaleSeenAt) lastTailscaleSeenAt = fb.lastTailscaleSeenAt || 0;
      pairedDevicesMap.delete(fallbackId);
    }
  }

  const record = {
    id: finalId,
    label,
    channel: reqCh,
    ip: cleanIp,
    ua,
    fp: mergedFp,
    lastLanIp,
    lastLanSeenAt,
    lastTailscaleIp,
    lastTailscaleSeenAt,
    firstSeenAt: earliestFirstSeen,
    lastSeenAt: now
  };
  pairedDevicesMap.set(finalId, record);

  if (pairedDevicesMap.size > MAX_PAIRED_DEVICES) {
    let oldestKey = null;
    let oldestSeen = Infinity;
    for (const [k, v] of pairedDevicesMap.entries()) {
      if ((v?.lastSeenAt || 0) < oldestSeen) {
        oldestSeen = v?.lastSeenAt || 0;
        oldestKey = k;
      }
    }
    if (oldestKey) pairedDevicesMap.delete(oldestKey);
  }
  return record;
}

function getPairedDevicesSummary(activeToken, now = Date.now()) {
  syncTrackedDeviceToken(activeToken);
  const devices = Array.from(pairedDevicesMap.values())
    .sort((a, b) => (b.lastSeenAt - a.lastSeenAt))
    .map((d) => ({
      id: d.id,
      label: d.label,
      channel: d.channel,
      ip: d.ip,
      firstSeenAt: d.firstSeenAt,
      lastSeenAt: d.lastSeenAt,
      online: (now - d.lastSeenAt) <= DEVICE_ONLINE_TTL_MS
    }));
  const onlineCount = devices.filter((d) => d.online).length;
  return {
    pairedCount: devices.length,
    onlineCount,
    devices
  };
}

function saveRemoteTunnelConfig(patch = {}) {
  const cur = loadOrCreateRemoteConfig();
  const patchCh = (patch.enabledChannels && typeof patch.enabledChannels === 'object') ? patch.enabledChannels : {};
  const nextTunnelEnabled = patch.enabled !== undefined
    ? Boolean(patch.enabled)
    : (patch.tunnelEnabled !== undefined
        ? Boolean(patch.tunnelEnabled)
        : (typeof patchCh.tunnel === 'boolean' ? patchCh.tunnel : cur.tunnelEnabled));
  const nextEnabledChannels = {
    lan: typeof patchCh.lan === 'boolean' ? patchCh.lan : cur.enabledChannels.lan,
    tailscale: typeof patchCh.tailscale === 'boolean' ? patchCh.tailscale : cur.enabledChannels.tailscale,
    bonjour: typeof patchCh.bonjour === 'boolean' ? patchCh.bonjour : cur.enabledChannels.bonjour,
    tunnel: nextTunnelEnabled
  };
  const nextModeRaw = patch.tunnelMode !== undefined ? patch.tunnelMode : cur.tunnelMode;
  const nextMode = normalizeTunnelMode(nextModeRaw);
  const nextToken = patch.tunnelToken !== undefined
    ? extractCloudflareTunnelToken(patch.tunnelToken)
    : cur.tunnelToken;
  const nextHost = patch.tunnelHostname !== undefined
    ? normalizeTunnelHostname(patch.tunnelHostname)
    : cur.tunnelHostname;
  const nextTailscaleCustomHost = patch.tailscaleCustomHost !== undefined
    ? normalizeTailscaleCustomHost(patch.tailscaleCustomHost)
    : normalizeTailscaleCustomHost(cur.tailscaleCustomHost || '');
  const rawDisplay = patch.remoteDisplay !== undefined
    ? patch.remoteDisplay
    : (patch.displayConfig !== undefined ? patch.displayConfig : null);
  const nextRemoteDisplay = rawDisplay && typeof rawDisplay === 'object'
    ? sanitizeRemoteDisplayConfig({ ...(cur.remoteDisplay || DEFAULT_REMOTE_DISPLAY_CONFIG), ...rawDisplay })
    : sanitizeRemoteDisplayConfig(cur.remoteDisplay);

  const next = {
    ...cur,
    tunnelEnabled: nextTunnelEnabled,
    enabledChannels: nextEnabledChannels,
    tunnelMode: nextMode,
    tunnelToken: nextToken,
    tunnelHostname: nextHost,
    tailscaleCustomHost: nextTailscaleCustomHost,
    remoteDisplay: nextRemoteDisplay,
    updatedAt: new Date().toISOString()
  };

  const cfgPath = getRemoteConfigPath();
  safeWriteJsonSync(cfgPath, next, {
    indent: 2,
    validate: (d) => d && typeof d.token === 'string' && d.token.length >= 24
  });
  try {
    fs.chmodSync(cfgPath, 0o600);
  } catch {}
  cachedHostMeta = null;
  cachedHostMetaAt = 0;
  cachedHostMetaKey = '';
  cachedTailscaleServe = { active: false, port: 0, url: '', hint: '', createdByUs: false, checkedAt: 0 };
  cachedTailscaleBin = '';
  return next;
}

function saveRemoteLockWaitQueueConfig(patch = {}) {
  const cur = loadOrCreateRemoteConfig();
  const prevWaitq = (cur.lockWaitQueue && typeof cur.lockWaitQueue === 'object') ? cur.lockWaitQueue : {};
  const nextWaitq = sanitizeLockWaitQueueConfig({ ...prevWaitq, ...patch }, {});
  const next = {
    ...cur,
    lockWaitQueue: nextWaitq,
    updatedAt: new Date().toISOString()
  };
  const cfgPath = getRemoteConfigPath();
  safeWriteJsonSync(cfgPath, next, {
    indent: 2,
    validate: (d) => d && typeof d.token === 'string' && d.token.length >= 24
  });
  try {
    fs.chmodSync(cfgPath, 0o600);
  } catch {}
  return next;
}

function normalizeRemoteIp(rawAddr) {
  let ip = String(rawAddr || '').trim();
  if (!ip) return '';
  if (ip.startsWith('::ffff:')) ip = ip.slice(7);
  const zoneIdx = ip.indexOf('%');
  if (zoneIdx !== -1) ip = ip.slice(0, zoneIdx);
  return ip.toLowerCase();
}

function parseIpv4Parts(ip) {
  const m = ip.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return null;
  const parts = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
  if (parts.some((n) => n < 0 || n > 255)) return null;
  return parts;
}

function ipv4ToInt(ip) {
  const p = parseIpv4Parts(String(ip || ''));
  if (!p) return null;
  return (((p[0] << 24) >>> 0) + (p[1] << 16) + (p[2] << 8) + p[3]) >>> 0;
}

function getLocalHostIpSet(netsMap = os.networkInterfaces()) {
  const set = new Set(['127.0.0.1', '::1']);
  for (const entries of Object.values(netsMap || {})) {
    for (const info of entries || []) {
      if (!info || !info.address) continue;
      const clean = normalizeRemoteIp(info.address);
      if (clean) set.add(clean);
    }
  }
  return set;
}

function isIpInLocalPhysicalLanSubnet(ip, netsMap = os.networkInterfaces()) {
  const targetInt = ipv4ToInt(ip);
  if (targetInt === null) return false;
  for (const [ifName, entries] of Object.entries(netsMap || {})) {
    if (isVirtualBridgeIface(ifName)) continue;
    for (const info of entries || []) {
      if (!info || info.internal || info.family !== 'IPv4') continue;
      if (!isRfc1918Ipv4(info.address) || !info.netmask) continue;
      if (String(info.address) === String(ip)) continue;
      const addrInt = ipv4ToInt(info.address);
      const maskInt = ipv4ToInt(info.netmask);
      if (addrInt === null || maskInt === null || maskInt === 0) continue;
      if ((addrInt & maskInt) === (targetInt & maskInt)) return true;
    }
  }
  return false;
}

function expandIpv6Hextets(rawIp) {
  let clean = String(rawIp || '').trim();
  if (!clean) return null;
  if (clean.startsWith('[') && clean.endsWith(']')) clean = clean.slice(1, -1);
  const zoneIdx = clean.indexOf('%');
  if (zoneIdx >= 0) clean = clean.slice(0, zoneIdx);
  if (!clean || clean.includes('.') || !/^[0-9a-fA-F:]+$/.test(clean)) return null;
  const parts = clean.split('::');
  if (parts.length > 2) return null;
  let hextets = [];
  if (parts.length === 2) {
    const left = parts[0] ? parts[0].split(':') : [];
    const right = parts[1] ? parts[1].split(':') : [];
    if (left.some((s) => !s || s.length > 4) || right.some((s) => !s || s.length > 4)) return null;
    const missing = 8 - (left.length + right.length);
    if (missing < 1) return null;
    hextets = [...left, ...new Array(missing).fill('0'), ...right];
  } else {
    const segs = clean.split(':');
    if (segs.length !== 8 || segs.some((s) => !s || s.length > 4)) return null;
    hextets = segs;
  }
  const nums = [];
  for (const h of hextets) {
    const v = parseInt(h, 16);
    if (!Number.isFinite(v) || v < 0 || v > 0xffff) return null;
    nums.push(v);
  }
  return nums.length === 8 ? nums : null;
}

function isIpv6InLocalPhysicalLanPrefix(ip, netsMap = os.networkInterfaces()) {
  const target = expandIpv6Hextets(ip);
  if (!target) return false;
  if (target.slice(0, 7).every((x) => x === 0) && target[7] <= 1) return false;
  if ((target[0] & 0xffc0) === 0xfe80) return true;
  for (const [ifName, entries] of Object.entries(netsMap || {})) {
    if (isVirtualBridgeIface(ifName)) continue;
    for (const info of entries || []) {
      const fam = String(info?.family || '').toUpperCase();
      if (!info || info.internal || (fam !== 'IPV6' && info.family !== 6)) continue;
      const selfH = expandIpv6Hextets(info.address);
      if (!selfH) continue;
      if ((selfH[0] & 0xffc0) === 0xfe80) continue;
      if (selfH.every((v, idx) => v === target[idx])) continue;
      if (
        selfH[0] === target[0]
        && selfH[1] === target[1]
        && selfH[2] === target[2]
        && selfH[3] === target[3]
      ) {
        return true;
      }
    }
  }
  return false;
}

function extractTailscaleProxyClientIp(req, reqCh, localHostIps = new Set()) {
  if (reqCh !== 'tailscale' || !req) return '';
  const headers = req.headers || {};
  const sockIp = normalizeRemoteIp(req.socket?.remoteAddress || req.ip || '');
  if (!sockIp || !isLoopbackIp(sockIp)) return '';
  const xffRaw = Array.isArray(headers['x-forwarded-for'])
    ? headers['x-forwarded-for'].join(',')
    : String(headers['x-forwarded-for'] || '');
  const xriRaw = Array.isArray(headers['x-real-ip'])
    ? headers['x-real-ip'].join(',')
    : String(headers['x-real-ip'] || '');
  const candidates = [];
  for (const rawPart of xffRaw.split(',')) {
    if (rawPart && rawPart.trim()) candidates.push(rawPart.trim());
  }
  for (const rawPart of xriRaw.split(',')) {
    if (rawPart && rawPart.trim()) candidates.push(rawPart.trim());
  }
  for (const rawIp of candidates) {
    const clean = normalizeRemoteIp(rawIp);
    if (clean && isTailscaleCgnatIpv4(clean) && !localHostIps.has(clean)) {
      return clean;
    }
  }
  return '';
}

function isTailscaleCgnatIpv4(ip) {
  const p = parseIpv4Parts(ip);
  return Boolean(p && p[0] === 100 && p[1] >= 64 && p[1] <= 127);
}

function isRfc1918Ipv4(ip) {
  const p = parseIpv4Parts(ip);
  if (!p) return false;
  if (p[0] === 10) return true;
  if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true;
  if (p[0] === 192 && p[1] === 168) return true;
  return false;
}

function isAllowedPrivateAddress(rawAddr) {
  const ip = normalizeRemoteIp(rawAddr);
  if (!ip) return false;
  if (ip === '127.0.0.1' || ip === '::1') return true;
  const p = parseIpv4Parts(ip);
  if (p) {
    if (p[0] === 127) return true;
    if (isRfc1918Ipv4(ip)) return true;
    if (isTailscaleCgnatIpv4(ip)) return true;
    return false;
  }
  // 链路本地 fe80::/10 与 ULA fc00::/7 (包含 Tailscale IPv6 fd7a:...)
  if (/^fe[89ab][0-9a-f]:/i.test(ip) || /^f[cd][0-9a-f]{2}:/i.test(ip)) return true;
  return false;
}

function parseHostHeaderHostname(rawHost) {
  const text = String(rawHost || '').trim();
  if (!text) return '';
  try {
    return new URL(`http://${text}`).hostname.replace(/^\[|\]$/g, '').toLowerCase();
  } catch {
    return text.replace(/:\d+$/, '').replace(/^\[|\]$/g, '').toLowerCase();
  }
}

function isTailscaleIp(rawAddr) {
  const ip = normalizeRemoteIp(rawAddr);
  if (!ip) return false;
  return isTailscaleCgnatIpv4(ip) || /^fd7a:115c:a1e0:/i.test(ip);
}

function isLoopbackIp(rawAddr) {
  const ip = normalizeRemoteIp(rawAddr);
  if (!ip) return false;
  if (ip === '127.0.0.1' || ip === '::1') return true;
  const p = parseIpv4Parts(ip);
  return Boolean(p && p[0] === 127);
}

function detectRequestChannel(reqOrIp, hostOrTunnelUrl = '', maybeTunnelUrl = '') {
  const isStringCall = typeof reqOrIp === 'string';
  const headers = (!isStringCall && reqOrIp && reqOrIp.headers) ? reqOrIp.headers : {};
  const remoteIp = normalizeRemoteIp(isStringCall ? reqOrIp : (reqOrIp?.socket?.remoteAddress || reqOrIp?.ip || ''));
  const localIp = isStringCall ? '' : normalizeRemoteIp(reqOrIp?.socket?.localAddress || '');
  const hostName = parseHostHeaderHostname(isStringCall ? hostOrTunnelUrl : (headers.host || ''));
  const activeTunnelUrl = isStringCall ? maybeTunnelUrl : hostOrTunnelUrl;
  let activeTunnelHost = '';
  if (activeTunnelUrl) {
    try { activeTunnelHost = new URL(activeTunnelUrl).hostname.toLowerCase(); } catch {}
  }
  if (
    (!remoteIp || isLoopbackIp(remoteIp))
    && (
      headers['cf-connecting-ip']
      || headers['cf-ray']
      || hostName.endsWith('.trycloudflare.com')
      || (activeTunnelHost && hostName === activeTunnelHost)
    )
  ) {
    return 'tunnel';
  }
  if (hostName.endsWith('.local')) {
    return 'bonjour';
  }
  if (
    hostName.endsWith('.ts.net')
    || isTailscaleIp(hostName)
    || isTailscaleIp(remoteIp)
    || isTailscaleIp(localIp)
  ) {
    return 'tailscale';
  }
  if (isLoopbackIp(remoteIp) && (!hostName || hostName === 'localhost' || isLoopbackIp(hostName))) {
    return 'loopback';
  }
  return 'lan';
}

const isVirtualBridgeIface = (name) => /^(?:bridge|vmenet|vmnet|vboxnet|docker|br-|veth|awdl|llw|utun)/i.test(String(name || ''));

function enumerateLocalAddresses() {
  const nets = os.networkInterfaces();
  const tailscale = [];
  const lan = [];
  const tailscaleIpv6 = [];
  const seen = new Set();

  for (const [ifName, entries] of Object.entries(nets)) {
    for (const info of entries || []) {
      if (!info || info.internal) continue;
      const addr = String(info.address || '').trim();
      if (!addr) continue;
      if (info.family === 'IPv6') {
        const cleanV6 = normalizeRemoteIp(addr);
        if (/^fd7a:115c:a1e0:/i.test(cleanV6) && !seen.has(cleanV6)) {
          seen.add(cleanV6);
          tailscaleIpv6.push(cleanV6);
        }
        continue;
      }
      if (info.family !== 'IPv4' || seen.has(addr)) continue;
      seen.add(addr);

      if (isTailscaleCgnatIpv4(addr)) {
        tailscale.push({ iface: ifName, address: addr, kind: 'tailscale' });
      } else if (isRfc1918Ipv4(addr)) {
        lan.push({ iface: ifName, address: addr, kind: 'lan' });
      }
    }
  }

  // 物理网卡 (en0 / en* / eth* / wlan*) 排在虚拟网桥 (bridge100 等) 之前
  lan.sort((a, b) => {
    const score = (x) => {
      if (isVirtualBridgeIface(x.iface)) return 3;
      if (x.iface === 'en0') return 0;
      if (/^(?:en|eth|wlan|wi-fi)/i.test(x.iface)) return 1;
      return 2;
    };
    return score(a) - score(b);
  });

  const physicalLan = lan.filter((x) => !isVirtualBridgeIface(x.iface));
  const bindIps = ['127.0.0.1', '::1', ...tailscale.map((x) => x.address), ...lan.map((x) => x.address), ...tailscaleIpv6];
  return { tailscale, lan, physicalLan, tailscaleIpv6, bindIps };
}

let cachedHostMeta = null;
let cachedHostMetaAt = 0;
let cachedHostMetaKey = '';

function readSavedTailscaleProbePolicy() {
  const cfgPath = getRemoteConfigPath();
  const loaded = safeReadJsonSync(cfgPath, null);
  const data = (loaded?.ok && loaded.data && typeof loaded.data === 'object') ? loaded.data : null;
  if (!data) {
    return { tailscaleCustomHost: '', tailscaleEnabled: true };
  }
  const rawCh = (data.enabledChannels && typeof data.enabledChannels === 'object') ? data.enabledChannels : {};
  return {
    tailscaleCustomHost: normalizeTailscaleCustomHost(data.tailscaleCustomHost || ''),
    tailscaleEnabled: typeof rawCh.tailscale === 'boolean' ? rawCh.tailscale : true
  };
}

function shouldSkipTailscaleCliProbe(options = {}) {
  if (typeof options?.skipTailscaleCli === 'boolean') {
    return options.skipTailscaleCli;
  }
  if (options?.enabledChannels && options.enabledChannels.tailscale === false) {
    return true;
  }
  if (normalizeTailscaleCustomHost(options?.tailscaleCustomHost || '')) {
    return true;
  }
  if (
    options?.ignoreSavedConfig !== true
    && typeof options?.execFileSync !== 'function'
    && typeof options?.execAsync !== 'function'
  ) {
    const policy = readSavedTailscaleProbePolicy();
    if (policy.tailscaleCustomHost || policy.tailscaleEnabled === false) {
      return true;
    }
  }
  return false;
}

function isMacTailscaleDaemonOrAppRunning() {
  try {
    if (fs.existsSync('/var/run/tailscaled.socket')) return true;
  } catch {}
  // 精确匹配进程名，避免误命中系统扩展或小组件进程
  for (const procName of ['Tailscale', 'tailscaled']) {
    try {
      execFileSync('pgrep', ['-x', procName], {
        timeout: 300,
        stdio: 'ignore'
      });
      return true;
    } catch {}
  }
  return false;
}

function resolveTailscaleCliCandidates(options = {}) {
  const {
    platform = process.platform,
    hasCustomExec = false,
    existsSync = fs.existsSync,
    isMacRunning = isMacTailscaleDaemonOrAppRunning
  } = options || {};
  if (hasCustomExec || platform !== 'darwin') {
    return ['tailscale'];
  }
  if (typeof isMacRunning === 'function' && !isMacRunning()) {
    return [];
  }
  // 仅使用纯 CLI 路径，严禁包含会拉起 GUI 菜单栏图标的 /Applications/Tailscale.app/Contents/MacOS/Tailscale
  const found = [];
  for (const binPath of ['/opt/homebrew/bin/tailscale', '/usr/local/bin/tailscale']) {
    try {
      if (existsSync(binPath) && !found.includes(binPath)) {
        found.push(binPath);
      }
    } catch {}
  }
  return found.length > 0 ? found : ['tailscale'];
}

function detectHostIdentityMeta(options = {}) {
  const skipProbes = process.env.AG_REMOTE_SKIP_PROBES === '1';
  const skipTsCli = shouldSkipTailscaleCliProbe(options);
  const cacheKey = `${skipProbes ? 'skip' : 'probe'}:${skipTsCli ? 'no-ts' : 'with-ts'}`;
  const hasCustomExec = typeof options?.execFileSync === 'function';
  const hasCustomRunningCheck = typeof options?.isTailscaleRunning === 'function';
  const force = Boolean(options?.force || options?.forceRefresh || hasCustomExec || hasCustomRunningCheck);
  const now = Date.now();
  if (!force && cachedHostMeta && cachedHostMetaKey === cacheKey && now - cachedHostMetaAt < 180000) {
    return cachedHostMeta;
  }
  let localHostLabel = '';
  if (!skipProbes && process.platform === 'darwin') {
    try {
      localHostLabel = execFileSync('scutil', ['--get', 'LocalHostName'], {
        timeout: 500,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore']
      }).trim();
    } catch {}
  }
  if (!localHostLabel) {
    localHostLabel = String(os.hostname() || '').trim();
  }
  localHostLabel = localHostLabel.replace(/\.+$/, '').replace(/\.local$/i, '').trim();
  const bonjourHost = localHostLabel ? `${localHostLabel}.local` : '';

  let tailscaleDnsName = '';
  let tailscaleNodeName = '';
  let tailscaleHttpsCapable = false;
  let tailscaleBin = '';
  let tailscaleRunning = false;
  let tailscaleBackendState = '';
  const execFn = hasCustomExec ? options.execFileSync : execFileSync;
  if (!skipTsCli && (!skipProbes || hasCustomExec)) {
    const tsBins = resolveTailscaleCliCandidates({
      hasCustomExec,
      isMacRunning: hasCustomRunningCheck ? options.isTailscaleRunning : isMacTailscaleDaemonOrAppRunning
    });
    for (const bin of tsBins) {
      try {
        const out = execFn(bin, ['status', '--json'], {
          timeout: 800,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'ignore']
        });
        const parsed = JSON.parse(out);
        tailscaleBackendState = String(parsed?.BackendState || '').trim();
        const selfOnline = parsed?.Self?.Online;
        const isRunning = (!tailscaleBackendState || tailscaleBackendState === 'Running') && selfOnline !== false;
        tailscaleBin = bin;
        if (isRunning) {
          const dns = String(parsed?.Self?.DNSName || '').trim().replace(/\.+$/, '');
          const hostName = String(parsed?.Self?.HostName || '').trim();
          const certDomains = Array.isArray(parsed?.CertDomains)
            ? parsed.CertDomains.map((d) => String(d || '').trim().replace(/\.+$/, '').toLowerCase()).filter(Boolean)
            : [];
          if (dns) tailscaleDnsName = dns;
          if (dns) tailscaleNodeName = dns.split('.')[0] || hostName;
          else if (hostName) tailscaleNodeName = hostName;
          tailscaleHttpsCapable = Boolean(tailscaleDnsName && certDomains.includes(tailscaleDnsName.toLowerCase()));
          tailscaleRunning = true;
        }
        break;
      } catch {}
    }
  }

  const deviceName = tailscaleNodeName || localHostLabel || 'antigravity-mac';
  const result = {
    localHostLabel,
    bonjourHost,
    tailscaleDnsName,
    tailscaleNodeName,
    tailscaleHttpsCapable,
    tailscaleRunning,
    tailscaleBackendState,
    tailscaleBin,
    deviceName
  };
  if (!hasCustomExec && !hasCustomRunningCheck) {
    cachedHostMeta = result;
    cachedHostMetaAt = now;
    cachedHostMetaKey = cacheKey;
  }
  return result;
}

let cachedTailscaleServe = { active: false, port: 0, url: '', hint: '', createdByUs: false, checkedAt: 0 };

function inspectTailscaleServe443Target(rawJson, numPort) {
  if (!rawJson || typeof rawJson !== 'string') {
    return { parsed: false, occupiedBySelf: false, occupiedByOther: false, existingProxy: '' };
  }
  let obj;
  try {
    obj = JSON.parse(rawJson);
  } catch {
    return { parsed: false, occupiedBySelf: false, occupiedByOther: false, existingProxy: '' };
  }
  if (!obj || typeof obj !== 'object') {
    return { parsed: false, occupiedBySelf: false, occupiedByOther: false, existingProxy: '' };
  }
  const webMap = (obj.Web && typeof obj.Web === 'object') ? obj.Web : {};
  const matchesSelfPort = (proxyStr) => {
    const s = String(proxyStr || '').trim();
    if (!s) return false;
    return new RegExp(`^https?://(?:127\\.0\\.0\\.1|localhost|\\[::1\\]):${numPort}(?:/|$)`, 'i').test(s);
  };
  let occupiedBySelf = false;
  let existingProxy = '';
  for (const [hostPort, cfg] of Object.entries(webMap)) {
    if (!/:443$/i.test(hostPort) && hostPort !== '443') continue;
    const handlers = cfg?.Handlers;
    if (!handlers || typeof handlers !== 'object') continue;
    for (const [mountPath, handlerObj] of Object.entries(handlers)) {
      const proxyTarget = String(handlerObj?.Proxy || handlerObj?.proxy || '').trim();
      if (!proxyTarget) continue;
      if (mountPath === '/' || mountPath === '') {
        if (matchesSelfPort(proxyTarget)) occupiedBySelf = true;
        else if (!existingProxy) existingProxy = proxyTarget;
      }
    }
  }
  const tcp443 = obj.TCP?.['443'];
  if (!occupiedBySelf && !existingProxy && tcp443 && tcp443.TCPForward) {
    const fwd = String(tcp443.TCPForward || '').trim();
    if (fwd) {
      if (fwd.endsWith(`:${numPort}`)) occupiedBySelf = true;
      else existingProxy = fwd;
    }
  }
  return {
    parsed: true,
    occupiedBySelf,
    occupiedByOther: Boolean(existingProxy && !occupiedBySelf),
    existingProxy
  };
}

function cleanupTailscaleServeHttps(port, options = {}) {
  const numPort = Number(port) || DEFAULT_REMOTE_PORT;
  const useCustomExec = typeof options.execFileSync === 'function';
  const metaBin = options.tailscaleBin || (useCustomExec ? '' : detectHostIdentityMeta().tailscaleBin);
  if (!useCustomExec && !metaBin) return false;
  const bin = String(metaBin || 'tailscale');
  const execFn = useCustomExec ? options.execFileSync : execFileSync;
  try {
    const statusRaw = execFn(bin, ['serve', 'status', '--json'], {
      timeout: 1500,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    });
    const inspected = inspectTailscaleServe443Target(statusRaw, numPort);
    if (!inspected.parsed || !inspected.occupiedBySelf) return false;
    execFn(bin, ['serve', '--https=443', 'off'], {
      timeout: 2000,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    });
    if (cachedTailscaleServe.port === numPort) {
      cachedTailscaleServe = { active: false, port: 0, url: '', hint: '', createdByUs: false, checkedAt: 0 };
    }
    return true;
  } catch {
    return false;
  }
}

function ensureTailscaleServeHttps(port, options = {}) {
  const numPort = Number(port) || DEFAULT_REMOTE_PORT;
  const now = Date.now();
  const useCustomExec = typeof options.execFileSync === 'function';
  const readOnly = options.readOnly === true;
  const explicitSkip = (
    options?.skipTailscaleCli === true
    || options?.enabledChannels?.tailscale === false
    || Boolean(normalizeTailscaleCustomHost(options?.tailscaleCustomHost || ''))
  );
  if (explicitSkip || (!options?.hostMeta && shouldSkipTailscaleCliProbe(options))) {
    return { enabled: false, url: '', hint: '', createdByUs: false };
  }
  if (!useCustomExec && !options.force && cachedTailscaleServe.port === numPort && (now - cachedTailscaleServe.checkedAt < 60000)) {
    if (!cachedTailscaleServe.readOnlyMiss || readOnly) {
      return {
        enabled: Boolean(cachedTailscaleServe.active && cachedTailscaleServe.url),
        url: cachedTailscaleServe.url,
        hint: cachedTailscaleServe.hint,
        createdByUs: Boolean(cachedTailscaleServe.createdByUs)
      };
    }
  }
  const meta = options.hostMeta || detectHostIdentityMeta({
    forceRefresh: Boolean(options.force || useCustomExec),
    execFileSync: options.execFileSync
  });
  if (!meta.tailscaleDnsName || meta.tailscaleRunning === false) {
    const empty = { active: false, port: numPort, url: '', hint: '', createdByUs: false, checkedAt: now };
    if (!useCustomExec) cachedTailscaleServe = empty;
    return { enabled: false, url: '', hint: '', createdByUs: false };
  }
  if (!meta.tailscaleHttpsCapable) {
    const hint = `在 Tailscale 控制台 DNS 页开启 HTTPS Certificates 后即可使用安全地址 https://${meta.tailscaleDnsName}`;
    const res = { active: false, port: numPort, url: '', hint, createdByUs: false, checkedAt: now };
    if (!useCustomExec) cachedTailscaleServe = res;
    return { enabled: false, url: '', hint, createdByUs: false };
  }
  const bin = meta.tailscaleBin || 'tailscale';
  const execFn = useCustomExec ? options.execFileSync : execFileSync;
  const targetUrl = `https://${meta.tailscaleDnsName}`;
  let inspected = { parsed: false, occupiedBySelf: false, occupiedByOther: false, existingProxy: '' };
  try {
    const statusRaw = execFn(bin, ['serve', 'status', '--json'], {
      timeout: 2000,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    });
    inspected = inspectTailscaleServe443Target(statusRaw, numPort);
  } catch {}
  if (inspected.parsed && inspected.occupiedBySelf) {
    const selfState = { active: true, port: numPort, url: targetUrl, hint: '', createdByUs: false, checkedAt: now };
    if (!useCustomExec) cachedTailscaleServe = selfState;
    return { enabled: true, url: targetUrl, hint: '', createdByUs: false, alreadyConfigured: true };
  }
  if (inspected.parsed && inspected.occupiedByOther) {
    const hint = `检测到 Tailscale HTTPS 443 端口已被其他服务 (${inspected.existingProxy}) 占用，为避免覆盖现有服务已跳过自动托管`;
    const conflictState = { active: false, port: numPort, url: '', hint, createdByUs: false, checkedAt: now };
    if (!useCustomExec) cachedTailscaleServe = conflictState;
    return { enabled: false, url: '', hint, createdByUs: false, conflict: true };
  }
  if (readOnly) {
    if (!useCustomExec) {
      cachedTailscaleServe = { active: false, port: numPort, url: '', hint: '', createdByUs: false, checkedAt: now, readOnlyMiss: true };
    }
    return { enabled: false, url: '', hint: '', createdByUs: false };
  }
  try {
    execFn(bin, ['serve', '--bg', String(numPort)], {
      timeout: 3000,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe']
    });
    const okState = { active: true, port: numPort, url: targetUrl, hint: '', createdByUs: true, checkedAt: now };
    if (!useCustomExec) cachedTailscaleServe = okState;
    return { enabled: true, url: targetUrl, hint: '', createdByUs: true };
  } catch {
    const hint = `请在 Tailscale 控制台开启 HTTPS Certificates 或运行 tailscale serve --bg ${numPort}`;
    const errState = { active: false, port: numPort, url: '', hint, createdByUs: false, checkedAt: now };
    if (!useCustomExec) cachedTailscaleServe = errState;
    return { enabled: false, url: '', hint, createdByUs: false };
  }
}

function encodeEndpointsParam(endpoints) {
  const compact = (Array.isArray(endpoints) ? endpoints : [])
    .filter((ep) => ep && typeof ep.url === 'string' && /^https?:\/\//i.test(ep.url))
    .map(({ url, kind, priority }) => ({
      url,
      kind: String(kind || 'lan'),
      priority: Number.isFinite(Number(priority)) ? Number(priority) : 100
    }));
  return Buffer.from(JSON.stringify(compact), 'utf8').toString('base64url');
}

function decodeEndpointsParam(raw) {
  if (!raw || typeof raw !== 'string') return [];
  try {
    const normalized = raw.replace(/-/g, '+').replace(/_/g, '/');
    const json = Buffer.from(normalized, 'base64').toString('utf8');
    const parsed = JSON.parse(json);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((ep) => ep && typeof ep.url === 'string' && /^https?:\/\//i.test(ep.url))
      .map((ep) => ({
        url: String(ep.url),
        kind: String(ep.kind || 'lan'),
        priority: Number.isFinite(Number(ep.priority)) ? Number(ep.priority) : 100
      }));
  } catch {
    return [];
  }
}

function formatHostForUrl(host) {
  const clean = String(host || '').trim();
  if (!clean) return '127.0.0.1';
  if (clean.includes(':') && !clean.startsWith('[')) return `[${clean}]`;
  return clean;
}

function buildFusedPairingUrl({ entryBaseUrl, entryHost, port, token, name, hosts, endpoints }) {
  let cleanBase = '';
  let authority = '';
  if (entryBaseUrl) {
    try {
      const u = new URL(String(entryBaseUrl));
      cleanBase = `${u.protocol}//${u.host}`;
      authority = u.host;
    } catch {}
  }
  if (!cleanBase) {
    authority = `${formatHostForUrl(entryHost)}:${port}`;
    cleanBase = `http://${authority}`;
  }
  const cleanHosts = Array.isArray(hosts) ? hosts.filter(Boolean) : [];
  const encodedEndpoints = encodeEndpointsParam(endpoints);
  return `${cleanBase}/?token=${encodeURIComponent(token || '')}`
    + `&address=${encodeURIComponent(authority)}`
    + `&name=${encodeURIComponent(name || 'antigravity-mac')}`
    + `&hosts=${encodeURIComponent(cleanHosts.join(','))}`
    + `&endpoints=${encodedEndpoints}`;
}

function timingSafeTokenMatch(candidate, expected) {
  if (typeof candidate !== 'string' || typeof expected !== 'string' || !expected) return false;
  const a = Buffer.from(candidate);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function parseCookies(cookieHeader) {
  const map = {};
  const raw = String(cookieHeader || '');
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) {
      try { map[k] = decodeURIComponent(v); } catch { map[k] = v; }
    }
  }
  return map;
}

function extractRequestToken(req, urlObj) {
  const queryToken = urlObj.searchParams.get('token') || '';
  const headerToken = String(req.headers['x-ag-remote-token'] || '').trim();
  const cookies = parseCookies(req.headers.cookie);
  const cookieToken = cookies.ag_remote_token || '';
  return {
    token: queryToken || headerToken || cookieToken,
    fromQuery: Boolean(queryToken),
    fromCookie: Boolean(!queryToken && !headerToken && cookieToken),
    uiVersion: cookies.ag_ui_ver || ''
  };
}

// ==================== 纯 JS 零依赖 QR Code 生成器 (Byte 模式, L 纠错) ====================

const QR_GF_EXP = new Uint8Array(512);
const QR_GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    QR_GF_EXP[i] = x;
    QR_GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) QR_GF_EXP[i] = QR_GF_EXP[i - 255];
})();

function qrGfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return QR_GF_EXP[QR_GF_LOG[a] + QR_GF_LOG[b]];
}

function qrRsGenPoly(ecLen) {
  let poly = [1];
  for (let i = 0; i < ecLen; i++) {
    const next = new Array(poly.length + 1).fill(0);
    const factor = QR_GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= qrGfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function qrRsEncode(dataBytes, ecLen) {
  const gen = qrRsGenPoly(ecLen);
  const res = new Uint8Array(dataBytes.length + ecLen);
  res.set(dataBytes, 0);
  for (let i = 0; i < dataBytes.length; i++) {
    const coef = res[i];
    if (coef !== 0) {
      for (let j = 0; j < gen.length; j++) {
        res[i + j] ^= qrGfMul(gen[j], coef);
      }
    }
  }
  return Array.from(res.slice(dataBytes.length));
}

// [version]: [totalDataBytes, ecBytesPerBlock, group1Blocks, group1Data, group2Blocks, group2Data, alignCenters]
const QR_SPECS_L = {
  1:  [19,   7, 1, 19, 0,  0, []],
  2:  [34,  10, 1, 34, 0,  0, [6, 18]],
  3:  [55,  15, 1, 55, 0,  0, [6, 22]],
  4:  [80,  20, 1, 80, 0,  0, [6, 26]],
  5:  [108, 26, 1, 108, 0, 0, [6, 30]],
  6:  [136, 18, 2, 68, 0,  0, [6, 34]],
  7:  [156, 20, 2, 78, 0,  0, [6, 22, 38]],
  8:  [194, 24, 2, 97, 0,  0, [6, 24, 42]],
  9:  [232, 30, 2, 116, 0, 0, [6, 26, 46]],
  10: [274, 18, 2, 68, 2, 69, [6, 28, 50]],
  11: [324, 20, 4, 81, 0,  0, [6, 30, 54]],
  12: [370, 24, 2, 92, 2, 93, [6, 32, 58]],
  13: [428, 26, 4, 107, 0, 0, [6, 34, 62]],
  14: [461, 30, 3, 115, 1, 116, [6, 26, 46, 66]],
  15: [523, 22, 5, 87, 1, 88, [6, 26, 48, 70]],
  16: [589, 24, 5, 98, 1, 99, [6, 26, 50, 74]],
  17: [647, 28, 1, 107, 5, 108, [6, 30, 54, 78]],
  18: [721, 30, 5, 120, 1, 121, [6, 30, 56, 82]],
  19: [795, 28, 3, 113, 4, 114, [6, 30, 58, 86]],
  20: [861, 28, 3, 107, 5, 108, [6, 34, 62, 90]],
  21: [932, 28, 4, 116, 4, 117, [6, 28, 50, 72, 94]],
  22: [1006, 28, 2, 111, 7, 112, [6, 26, 50, 74, 98]],
  23: [1094, 30, 4, 121, 5, 122, [6, 30, 54, 78, 102]],
  24: [1174, 30, 6, 117, 4, 118, [6, 28, 54, 80, 106]],
  25: [1276, 26, 8, 106, 4, 107, [6, 32, 58, 84, 110]]
};

function encodeQrCodeMatrix(text) {
  const bytes = Array.from(Buffer.from(String(text || ''), 'utf8'));
  let version = 0;
  for (let v = 1; v <= 25; v++) {
    const charCountBits = v <= 9 ? 8 : 16;
    const neededBits = 4 + charCountBits + bytes.length * 8;
    if (neededBits <= QR_SPECS_L[v][0] * 8) {
      version = v;
      break;
    }
  }
  if (!version) throw new Error('QR URL 过长');

  const [totalDataBytes, ecPerBlock, g1Count, g1Data, g2Count, g2Data, alignPos] = QR_SPECS_L[version];
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };

  pushBits(0b0100, 4); // Byte mode
  pushBits(bytes.length, version <= 9 ? 8 : 16);
  for (const b of bytes) pushBits(b, 8);

  const maxBits = totalDataBytes * 8;
  for (let i = 0; i < 4 && bits.length < maxBits; i++) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);
  const padBytes = [0xec, 0x11];
  for (let idx = 0; bits.length < maxBits; idx++) {
    pushBits(padBytes[idx % 2], 8);
  }

  const dataBytes = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byte = 0;
    for (let b = 0; b < 8; b++) byte = (byte << 1) | bits[i + b];
    dataBytes.push(byte);
  }

  const blocks = [];
  const ecBlocks = [];
  let offset = 0;
  for (let i = 0; i < g1Count; i++) {
    const blk = dataBytes.slice(offset, offset + g1Data);
    offset += g1Data;
    blocks.push(blk);
    ecBlocks.push(qrRsEncode(blk, ecPerBlock));
  }
  for (let i = 0; i < g2Count; i++) {
    const blk = dataBytes.slice(offset, offset + g2Data);
    offset += g2Data;
    blocks.push(blk);
    ecBlocks.push(qrRsEncode(blk, ecPerBlock));
  }

  const interleaved = [];
  const maxDataLen = Math.max(g1Data, g2Data);
  for (let i = 0; i < maxDataLen; i++) {
    for (const blk of blocks) {
      if (i < blk.length) interleaved.push(blk[i]);
    }
  }
  for (let i = 0; i < ecPerBlock; i++) {
    for (const ec of ecBlocks) interleaved.push(ec[i]);
  }

  const size = version * 4 + 17;
  const modules = Array.from({ length: size }, () => new Array(size).fill(false));
  const reserved = Array.from({ length: size }, () => new Array(size).fill(false));

  const setFixed = (r, c, val) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    modules[r][c] = val;
    reserved[r][c] = true;
  };

  const placeFinder = (top, left) => {
    for (let r = -1; r <= 7; r++) {
      for (let c = -1; c <= 7; c++) {
        const rr = top + r;
        const cc = left + c;
        if (rr < 0 || cc < 0 || rr >= size || cc >= size) continue;
        const onBorder = r >= 0 && r <= 6 && c >= 0 && c <= 6;
        const dark = onBorder && (
          r === 0 || r === 6 || c === 0 || c === 6 ||
          (r >= 2 && r <= 4 && c >= 2 && c <= 4)
        );
        setFixed(rr, cc, dark);
      }
    }
  };

  placeFinder(0, 0);
  placeFinder(0, size - 7);
  placeFinder(size - 7, 0);

  for (let i = 8; i < size - 8; i++) {
    const dark = i % 2 === 0;
    setFixed(6, i, dark);
    setFixed(i, 6, dark);
  }
  setFixed(size - 8, 8, true); // Dark module

  // Alignment patterns
  if (alignPos.length) {
    for (const r of alignPos) {
      for (const c of alignPos) {
        if ((r <= 8 && c <= 8) || (r <= 8 && c >= size - 9) || (r >= size - 9 && c <= 8)) continue;
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
            setFixed(r + dr, c + dc, dark);
          }
        }
      }
    }
  }

  // Reserve format info cells
  for (let i = 0; i <= 8; i++) {
    if (i !== 6) {
      reserved[8][i] = true;
      reserved[i][8] = true;
    }
    if (i < 8) {
      reserved[8][size - 1 - i] = true;
      reserved[size - 1 - i][8] = true;
    }
  }

  // Reserve & write 18-bit version info for v >= 7
  if (version >= 7) {
    let rem = version;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const vBits = (version << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const bit = ((vBits >>> i) & 1) === 1;
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      setFixed(a, b, bit);
      setFixed(b, a, bit);
    }
  }

  // Place data bits in zig-zag order
  const dataBits = [];
  for (const byte of interleaved) {
    for (let b = 7; b >= 0; b--) dataBits.push(((byte >>> b) & 1) === 1);
  }
  let bitIdx = 0;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (const c of [right, right - 1]) {
        if (!reserved[r][c]) {
          modules[r][c] = bitIdx < dataBits.length ? dataBits[bitIdx++] : false;
        }
      }
    }
    upward = !upward;
  }

  const maskFns = [
    (r, c) => (r + c) % 2 === 0,
    (r, _c) => r % 2 === 0,
    (_r, c) => c % 3 === 0,
    (r, c) => (r + c) % 3 === 0,
    (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
    (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
    (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
    (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0
  ];

  const writeFormat = (grid, maskId) => {
    const data = (0b01 << 3) | maskId; // ECC L = 01
    let rem = data;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const fmtBits = ((data << 10) | rem) ^ 0x5412;
    for (let i = 0; i < 15; i++) {
      const bit = ((fmtBits >>> i) & 1) === 1;
      if (i < 6) grid[i][8] = bit;
      else if (i < 8) grid[i + 1][8] = bit;
      else grid[size - 15 + i][8] = bit;

      if (i < 8) grid[8][size - 1 - i] = bit;
      else if (i < 9) grid[8][15 - i] = bit;
      else grid[8][15 - i - 1] = bit;
    }
  };

  const evalPenalty = (grid) => {
    let score = 0;
    for (let r = 0; r < size; r++) {
      let runCol = 1;
      let runRow = 1;
      for (let c = 1; c < size; c++) {
        if (grid[r][c] === grid[r][c - 1]) runRow++;
        else { if (runRow >= 5) score += 3 + (runRow - 5); runRow = 1; }
        if (grid[c][r] === grid[c - 1][r]) runCol++;
        else { if (runCol >= 5) score += 3 + (runCol - 5); runCol = 1; }
      }
      if (runRow >= 5) score += 3 + (runRow - 5);
      if (runCol >= 5) score += 3 + (runCol - 5);
    }
    for (let r = 0; r < size - 1; r++) {
      for (let c = 0; c < size - 1; c++) {
        const v = grid[r][c];
        if (v === grid[r][c + 1] && v === grid[r + 1][c] && v === grid[r + 1][c + 1]) score += 3;
      }
    }
    return score;
  };

  let bestGrid = null;
  let bestScore = Infinity;
  for (let m = 0; m < 8; m++) {
    const grid = modules.map((row, r) => row.map((v, c) => (reserved[r][c] ? v : (v ^ maskFns[m](r, c)))));
    writeFormat(grid, m);
    const sc = evalPenalty(grid);
    if (sc < bestScore) {
      bestScore = sc;
      bestGrid = grid;
    }
  }
  return bestGrid;
}

function renderTerminalQr(url) {
  const grid = encodeQrCodeMatrix(url);
  const size = grid.length;
  const pad = 2;
  const total = size + pad * 2;
  const isDark = (r, c) => {
    const rr = r - pad;
    const cc = c - pad;
    if (rr < 0 || cc < 0 || rr >= size || cc >= size) return false;
    return grid[rr][cc];
  };
  const lines = [];
  for (let r = 0; r < total; r += 2) {
    let row = '';
    for (let c = 0; c < total; c++) {
      // 白底黑码使用终端反色呈现（暗模块输出空格还是█按常规黑底白码反转以兼容所有终端）
      const top = isDark(r, c);
      const bot = r + 1 < total ? isDark(r + 1, c) : false;
      // 反色：浅色终端/深色终端下白边黑码更易识别
      if (!top && !bot) row += '█';
      else if (top && bot) row += ' ';
      else if (top && !bot) row += '▄';
      else row += '▀';
    }
    lines.push(row);
  }
  return lines.join('\n');
}

const qrSvgLruCache = new Map();
const MAX_QR_SVG_CACHE = 32;

function clearQrSvgCache() {
  qrSvgLruCache.clear();
}

function renderQrSvg(url) {
  const raw = String(url ?? '');
  const key = crypto.createHash('sha256').update(raw).digest('hex');
  if (qrSvgLruCache.has(key)) {
    const cachedSvg = qrSvgLruCache.get(key);
    qrSvgLruCache.delete(key);
    qrSvgLruCache.set(key, cachedSvg);
    return cachedSvg;
  }
  const grid = encodeQrCodeMatrix(raw);
  const size = grid.length;
  const pad = 3;
  const total = size + pad * 2;
  let pathData = '';
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if (grid[r][c]) {
        pathData += `M${c + pad} ${r + pad}h1v1h-1z`;
      }
    }
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="200" height="200" shape-rendering="crispEdges"><rect width="${total}" height="${total}" rx="2.5" fill="#ffffff"/><path d="${pathData}" fill="#09090b"/></svg>`;
  if (qrSvgLruCache.size >= MAX_QR_SVG_CACHE) {
    const oldest = qrSvgLruCache.keys().next().value;
    if (oldest !== undefined) qrSvgLruCache.delete(oldest);
  }
  qrSvgLruCache.set(key, svg);
  return svg;
}

// ==================== CDP 目标枚举与脚本求值 ====================

function listElectronWebContentsTargets() {
  try {
    const electron = require('electron');
    const all = electron?.webContents?.getAllWebContents?.();
    if (!Array.isArray(all) || !all.length) return [];
    return all
      .filter((wc) => {
        if (!wc || wc.isDestroyed?.()) return false;
        if (wc.hostWebContents) return false;
        const url = String(wc.getURL?.() || '');
        return /^https:\/\/127\.0\.0\.1:\d+\//.test(url);
      })
      .map((wc) => ({
        id: `wc-${wc.id}`,
        title: String(wc.getTitle?.() || 'Antigravity'),
        url: String(wc.getURL?.() || ''),
        wc
      }));
  } catch {
    return [];
  }
}

let cachedCdpTargets = null;
let cachedCdpTargetsAt = 0;
const CDP_TARGETS_CACHE_TTL_MS = 10000;

function invalidateCdpTargetsCache() {
  cachedCdpTargets = null;
  cachedCdpTargetsAt = 0;
}

async function listAntigravityCdpTargets(options = {}) {
  const electronTargets = listElectronWebContentsTargets();
  if (electronTargets.length) {
    return electronTargets;
  }

  const nowMs = Date.now();
  if (!isCatalogTestEnv() && !options.force && Array.isArray(cachedCdpTargets) && cachedCdpTargets.length && (nowMs - cachedCdpTargetsAt < CDP_TARGETS_CACHE_TTL_MS)) {
    return cachedCdpTargets;
  }

  const { port, targets } = await resolveActiveCdpTarget({ timeoutMs: 2500 });
  if (!port) {
    invalidateCdpTargetsCache();
    throw new Error('Antigravity 未运行或未开启远程调试端口');
  }
  const mapped = targets
    .filter((p) => p && p.webSocketDebuggerUrl)
    .map((p) => ({
      id: String(p.id),
      title: String(p.title || 'Antigravity'),
      url: String(p.url || ''),
      wsUrl: String(p.webSocketDebuggerUrl)
    }));
  if (!isCatalogTestEnv() && mapped.length) {
    cachedCdpTargets = mapped;
    cachedCdpTargetsAt = Date.now();
  } else {
    invalidateCdpTargetsCache();
  }
  return mapped;
}

function evalInElectronWebContents(wc, expression, timeoutMs = 4500) {
  if (!wc || wc.isDestroyed?.() || typeof wc.executeJavaScript !== 'function') {
    const err = new Error('目标窗口已关闭');
    err.cdpDispatched = false;
    return Promise.reject(err);
  }
  return new Promise((resolve, reject) => {
    let settled = false;
    let dispatched = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      const err = new Error('页面执行超时');
      err.cdpDispatched = dispatched;
      reject(err);
    }, timeoutMs);
    Promise.resolve()
      .then(() => {
        dispatched = true;
        return wc.executeJavaScript(expression, true);
      })
      .then((val) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(val);
      })
      .catch((err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        const wrapped = err instanceof Error ? err : new Error(String(err || '页面执行异常'));
        wrapped.cdpDispatched = dispatched;
        reject(wrapped);
      });
  });
}

function evalInTarget(target, expression, timeoutMs = 4500) {
  if (target?.wc) {
    return evalInElectronWebContents(target.wc, expression, timeoutMs);
  }
  return evalInCdpTarget(target.wsUrl, expression, timeoutMs);
}

function evalInCdpTarget(wsUrl, expression, timeoutMs = 4500) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let settled = false;
    let requestSent = false;
    let timer = null;

    const finish = (err, val) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      try { ws.close(); } catch {}
      if (err) {
        if (err.cdpDispatched === undefined) err.cdpDispatched = requestSent;
        reject(err);
      } else {
        resolve(val);
      }
    };

    timer = setTimeout(() => {
      finish(new Error('CDP 请求超时'));
    }, timeoutMs);

    ws.addEventListener('open', () => {
      requestSent = true;
      ws.send(JSON.stringify({
        id: 1,
        method: 'Runtime.evaluate',
        params: {
          expression,
          awaitPromise: true,
          returnByValue: true
        }
      }));
    });

    ws.addEventListener('message', (ev) => {
      try {
        const msg = JSON.parse(String(ev.data));
        if (msg.id !== 1) return;
        if (msg.error) {
          finish(new Error(msg.error.message || 'CDP Runtime.evaluate 错误'));
        } else if (msg.result?.exceptionDetails) {
          const desc = msg.result.exceptionDetails.exception?.description || msg.result.exceptionDetails.text || '页面执行异常';
          finish(new Error(desc));
        } else {
          finish(null, msg.result?.result?.value);
        }
      } catch (e) {
        finish(e);
      }
    });

    ws.addEventListener('error', () => finish(new Error(requestSent ? 'CDP 连接在执行期间断开' : 'CDP WebSocket 连接失败')));
    ws.addEventListener('close', () => finish(new Error(requestSent ? 'CDP 连接在执行期间断开' : 'CDP WebSocket 连接失败')));
  });
}

async function pickCdpTarget(requestedId, options = {}) {
  let targets = await listAntigravityCdpTargets(options);
  if (!targets.length) {
    invalidateCdpTargetsCache();
    if (!options.force) targets = await listAntigravityCdpTargets({ force: true });
  }
  if (!targets.length) {
    throw new Error('未找到激活的 Antigravity 对话窗口');
  }
  const cleanWindows = targets.map((t) => ({ id: t.id, title: t.title }));
  if (requestedId) {
    const found = targets.find((t) => t.id === requestedId);
    if (found) return { target: found, windows: cleanWindows };
  }
  return { target: targets[0], windows: cleanWindows };
}

async function evalInPickedTarget(requestedId, expression, timeoutMs = 4500, options = {}) {
  const idempotent = Boolean(options.idempotent);
  const pickFn = typeof options.pickTarget === 'function' ? options.pickTarget : pickCdpTarget;
  const evalFn = typeof options.evalInTarget === 'function' ? options.evalInTarget : evalInTarget;
  let picked = await pickFn(requestedId);
  try {
    const value = await evalFn(picked.target, expression, timeoutMs);
    return { value, target: picked.target, windows: picked.windows };
  } catch (err) {
    invalidateCdpTargetsCache();
    const msg = String(err?.message || '');
    const isTargetOrConnErr = /(?:CDP WebSocket 连接失败|CDP 连接在执行期间断开|目标窗口已关闭|未找到激活|CDP 请求超时|页面执行超时)/.test(msg);
    if (!isTargetOrConnErr) {
      throw err;
    }
    const mayHaveExecuted = Boolean(err?.cdpDispatched) || /(?:超时|执行期间断开)/.test(msg);
    if (!idempotent && mayHaveExecuted) {
      throw err;
    }
    picked = await pickFn(requestedId, { force: true });
    const value = await evalFn(picked.target, expression, timeoutMs);
    return { value, target: picked.target, windows: picked.windows };
  }
}

// ==================== 多项目融合目录、会话状态汇总与防缩水缓存 ====================

const SESSION_CATALOG_FILE_NAME = 'remote-session-catalog.json';
const MAX_ARCHIVED_TOMBSTONES = 500;
const INTERNAL_EMPTY_PROJECT_IDS = new Set(['outside-of-project', 'standalone']);
globalThis.__AG_REMOTE_BOOT_SEQ = (globalThis.__AG_REMOTE_BOOT_SEQ || 0) + 1;
const REMOTE_SERVER_BOOT_AT = Math.max(Date.now() * 1000, (Number(globalThis.__AG_REMOTE_LAST_BOOT_AT) || 0) + 1);
globalThis.__AG_REMOTE_LAST_BOOT_AT = REMOTE_SERVER_BOOT_AT;
const REMOTE_SERVER_BOOT_ID = `${REMOTE_SERVER_BOOT_AT}-${process.pid}-${globalThis.__AG_REMOTE_BOOT_SEQ.toString(36)}`;
let remoteServerSnapSeq = 0;

function isCatalogTestEnv() {
  return process.env.AG_METER_TEST_MODE === '1' || process.env.NODE_ENV === 'test' || Boolean(process.env.NODE_TEST_CONTEXT);
}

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
    if (isCatalogTestEnv()) return { metaMap: new Map(), excludedIds: new Set() };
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
        connectFn = require('./local-api').connect;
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
  const trajCache = { at: 0, data: null };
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
            return { ...sq, id: sid, parentId: String(pid) };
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
        lastSig: '',
        lastActiveSessionId: '',
        lastAuthoritativeTrajAt: 0,
        catalogRevision: ''
      };
      registryByDir.set(dir, entry);
    }
    return entry;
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
      const hasRunningSideQuestion = sqList.some((sq) => sq && (sq.status === 'running' || sq.status === 'waiting'));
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
        ...(sideQuestionCount > 0 ? { sideQuestionCount, hasRunningSideQuestion } : {})
      });
    }
    items.sort((a, b) => (Number(b.pinned) - Number(a.pinned)) || (b.updatedAt - a.updatedAt) || a.id.localeCompare(b.id));
    const projOrderKey = Array.isArray(store.projectOrder) ? store.projectOrder.join(',') : '';
    const sqRevDigest = Array.from(store.sideQuestionsByParent?.entries?.() || [])
      .map(([pid, arr]) => `${pid}:${(arr || []).map((x) => `${x.id}=${x.status}:${x.title}`).join(',')}`)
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
    if (!customConnect && !options.bypassCache && !options.bypassCatalogCache && trajCache.data && nowMs - trajCache.at < 2000) {
      return { ...trajCache.data, fromCache: true };
    }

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
      const data = {
        trajOk: hasSummaries,
        listOk: hasListProjects,
        authoritative: trajAuthoritative,
        fromCache: false,
        fetchedAt,
        summaries: hasSummaries ? trajRes.trajectorySummaries : {},
        projectIds: hasListProjects ? listProjRes.projectIds : []
      };
      if (!customConnect && hasSummaries && hasListProjects) {
        trajCache.at = fetchedAt;
        trajCache.data = data;
      }
      return data;
    } catch {
      return null;
    }
  }

  const waitingProbeCache = new Map();
  const waitingProbeInflight = new Map();
  const waitingProbeGen = new Map();
  const trackedActiveBgTasks = new Map();
  let waitingProbeGlobalEpoch = 0;
  let waitingProbeCursor = 0;
  const MAX_WAITING_PROBE_CACHE = 200;
  const MAX_WAITING_PROBE_BATCH = 12;
  const MAX_WAITING_PROBE_CONCURRENCY = 4;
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
      : (30 * 60 * 1000);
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
        const bgNeedsRefresh = Boolean((cached.hasActiveBgTask || hasTrackedBg) && cacheAgeMs >= bgActiveProbeTtlMs);
        const hookNeedsRefresh = Boolean(cached.pendingPostHookCheck && cacheAgeMs >= postHookReprobeTtlMs);
        const handoffNeedsRefresh = Boolean(cached.hasRecentSubagentHandoff && cacheAgeMs >= bgActiveProbeTtlMs);
        if (!bgNeedsRefresh && !hookNeedsRefresh && !handoffNeedsRefresh) {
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
    for (let i = 0; i < batchSize; i++) {
      const picked = candidates[(startIdx + i) % total];
      batch.push(picked);
      selectedCids.add(picked.cid);
    }
    waitingProbeCursor = (startIdx + batchSize) % total;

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
          if (!tailSteps) {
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
            }
          }
          if (Array.isArray(tailSteps)) {
            const probeNowMs = Number(options.nowMs) > 0 ? Number(options.nowMs) : Date.now();
            const activity = inspectTrajectoryTailActivity(tailSteps, {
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
              if (hasTerminalSignalForTaskInSteps(tailSteps, tid, tracked?.prompt || '')) {
                nextTracked.delete(tid);
                continue;
              }
              const absIdx = Number(tracked?.absStepIndex);
              if (Number.isInteger(absIdx) && absIdx >= tailOffset) {
                // 该任务步号在尾窗内：仅当该步完整返回且状态为明确终态（或一次性 timer 满足到期条件）时才清除
                const relIdx = absIdx - tailOffset;
                const inTailStep = (relIdx >= 0 && relIdx < tailSteps.length) ? tailSteps[relIdx] : null;
                if (isTrackedBgStepConfirmedTerminal(inTailStep, tracked, probeNowMs)) {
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
                if (isTrackedBgStepConfirmedTerminal(targetStep, tracked, probeNowMs)) {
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
        const sqModMs = Math.max(parseIsoTimestampMs(t?.lastModifiedTime), Number(prevSq?.updatedAt) || 0);
        const sqArchived = t?.annotations?.archived === true;
        if (parentId && !sqArchived && (t || (prevSq && !trajData?.trajOk))) {
          if (!freshSideQuestionsByParent.has(parentId)) freshSideQuestionsByParent.set(parentId, []);
          freshSideQuestionsByParent.get(parentId).push({
            id: cid,
            parentId,
            title: sqTitle,
            status: sqStatus,
            statusLabel: statusToLabel(sqStatus),
            updatedAt: sqModMs,
            stepCount: Math.max(0, Number(t?.stepCount ?? prevSq?.stepCount ?? 0) || 0)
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
      if ((projectId === 'outside-of-project' || projectId === 'standalone') && !projectNameMap.has(projectId)) {
        projectNameMap.set(projectId, '独立对话');
      }
      const projArchived = Boolean(projectId && archivedProjectIds?.has(projectId));

      const archived = (t?.annotations?.archived === true || projArchived)
        ? true
        : ((t && !projArchived) ? false : Boolean(prev?.archived));

      const snapTitle = String(sc?.title || '').trim();
      const isUsefulSnapTitle = Boolean(snapTitle && snapTitle !== id.slice(0, 8));
      const trajTitle = String(t?.annotations?.title || t?.summary || '').trim();
      const title = (isUsefulSnapTitle ? snapTitle : '') || trajTitle || prev?.title || snapTitle || id.slice(0, 8);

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
          : (t?.annotations?.pinned !== undefined ? t.annotations.pinned : prev?.pinned)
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

      const cleanScName = (!isSyntheticProjectName(sc?.projectName) && (!snapPid || snapPid === projectId))
        ? String(sc.projectName).trim()
        : '';
      const cleanPrevName = (!isSyntheticProjectName(prev?.projectName) && prevPid && prevPid === projectId)
        ? String(prev.projectName).trim()
        : '';
      const projectName = String(
        projectsMeta.get(projectId)?.name ||
        projectNameMap.get(projectId) ||
        cleanScName ||
        cleanPrevName ||
        (projectId ? projectId : '未归属项目')
      );

      if (projectId && !archived && !excludedProjectIds.has(projectId) && !projectNameMap.has(projectId)) {
        projectNameMap.set(projectId, projectName);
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
      const bucket = ensureProjBucket(pid, c.projectName || '未归属项目');
      bucket.conversationCount += 1;
      if (c.status === 'running') bucket.runningCount += 1;
      if (c.status === 'waiting') bucket.waitingCount += 1;
      if (c.unread) bucket.unreadCount += 1;
      const cUpdated = Number(c.updatedAt) || 0;
      if (cUpdated > bucket.lastActiveAt) bucket.lastActiveAt = cUpdated;
      if (cUpdated > bucket.lastConvUpdatedAt) bucket.lastConvUpdatedAt = cUpdated;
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

  function upsertSideQuestion(parentId, entry, options = {}) {
    const pid = String(parentId || '').trim();
    const sid = String(entry?.id || '').trim();
    if (!pid || !sid) return [];
    const store = getStickyStoreForDir(options.dataDir || options.stateDir || getStateDir());
    store.sideQuestionIds.add(sid);
    store.sideQuestionParents.set(sid, pid);
    store.map.delete(sid);
    const list = (store.sideQuestionsByParent.get(pid) || []).filter((x) => x && x.id !== sid);
    const nowMs = Date.now();
    const record = {
      id: sid,
      parentId: pid,
      title: String(entry.title || '').trim().slice(0, 100),
      status: String(entry.status || 'running'),
      statusLabel: statusToLabel(entry.status || 'running'),
      updatedAt: Number(entry.updatedAt) || nowMs,
      createdAt: Number(entry.createdAt) || nowMs,
      stepCount: Number(entry.stepCount) || 0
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
    if (!cid) return { ok: false, removed: false };
    const store = getStickyStoreForDir(options.stateDir || options.dataDir || getStateDir());
    if (store.sideQuestionIds?.has(cid) || store.subagentIds?.has(cid)) return { ok: false, removed: false };
    trajCache.at = 0;
    trajCache.data = null;
    invalidateWaitingProbe(cid);
    const hadItem = store.map.delete(cid);
    let removedSub = false;
    for (const [subId, subRec] of Array.from(store.subagentStates.entries())) {
      if (subRec && subRec.rootId === cid) {
        store.subagentStates.delete(subId);
        removedSub = true;
      }
    }
    if (store.lastActiveSessionId === cid) {
      store.lastActiveSessionId = '';
    }
    if (store.subagentsByRoot?.delete?.(cid)) {
      removedSub = true;
    }
    if (hadItem || removedSub) {
      store.lastSig = '';
      const { catalogRevision: nextRev } = buildActiveCatalogItems(store, store.lastActiveSessionId || '', null);
      store.catalogRevision = nextRev;
      persistCatalogStore(store, Date.now());
    }
    return { ok: true, removed: hadItem || removedSub, catalogRevision: store.catalogRevision };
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
    getCatalogSnapshotForDir
  };
}

const defaultCatalogStore = createSessionCatalogStore();

async function enrichSnapshotWithCatalog(snap, options = {}) {
  const withCatalog = await defaultCatalogStore.enrichSnapshot(snap, options);
  return await defaultHistoryManager.enrichMessages(withCatalog, options);
}

function listCatalogConversations(options = {}) {
  return defaultCatalogStore.listConversations(options);
}

function setCatalogProjectOrder(orderedIds, options = {}) {
  return defaultCatalogStore.setProjectOrder(orderedIds, options);
}

// ==================== 宿主机目录浏览、新建子目录与远程创建项目 ====================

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
      connectFn = require('./local-api').connect;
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

// ==================== BTW / Side Question 副问题模式 ====================

function sliceSideQuestionOwnSteps(allSteps, sideQuestionId, baseOffset = 0) {
  const list = Array.isArray(allSteps) ? allSteps : [];
  const sqId = String(sideQuestionId || '').trim();
  const base = Math.max(0, Number(baseOffset) || 0);
  if (!sqId || !list.length) {
    return { steps: [], startOffset: base, sliced: false };
  }
  let firstOwnIdx = -1;
  for (let i = 0; i < list.length; i += 1) {
    const srcCid = String(list[i]?.metadata?.sourceTrajectoryStepInfo?.cascadeId || '').trim();
    if (srcCid === sqId) {
      firstOwnIdx = i;
      break;
    }
  }
  if (firstOwnIdx < 0) {
    return { steps: [], startOffset: base, sliced: false };
  }
  const ownSteps = [];
  for (let i = firstOwnIdx; i < list.length; i += 1) {
    const st = list[i];
    if (!st || typeof st !== 'object') continue;
    const srcCid = String(st?.metadata?.sourceTrajectoryStepInfo?.cascadeId || '').trim();
    if (srcCid && srcCid !== sqId) continue;
    ownSteps.push(st);
  }
  return { steps: ownSteps, startOffset: base + firstOwnIdx, sliced: true };
}

function deriveSideQuestionFallbackTitle(steps) {
  const list = Array.isArray(steps) ? steps : [];
  for (const st of list) {
    if (!st || typeof st !== 'object') continue;
    const ui = st.userInput;
    if (!ui || typeof ui !== 'object') continue;
    const raw = String(
      ui.userResponse ||
      ui.text ||
      (Array.isArray(ui.items) ? ui.items.map((it) => String(it?.text || '')).join(' ') : '') ||
      ''
    ).replace(/[\r\n\0]+/g, ' ').trim();
    if (raw) return raw.slice(0, 48);
  }
  return '副问题';
}

function resolveSideQuestionErrorStatus(outcome) {
  const auth = resolveRpcAuthErrorStatus(outcome);
  if (auth) return auth;
  if (outcome?.kind === 'unavailable') return 503;
  if (outcome?.kind === 'timeout') return 504;
  return /not[_\s]?found|does\s+not\s+exist/i.test(String(outcome?.error || '')) ? 404 : 502;
}

async function listSideQuestionsForParent(parentId, options = {}) {
  const pid = validateRemoteConversationId(parentId);
  const catStore = options.catalogStore || defaultCatalogStore;
  const catOpts = options.catalogOptions || options;
  let items = typeof catStore?.getSideQuestionsForParent === 'function'
    ? catStore.getSideQuestionsForParent(pid, catOpts)
    : [];
  const trajRes = await invokeConversationLsRpc('GetAllCascadeTrajectories', {}, options, 3000);
  const sums = trajRes?.ok ? trajRes.result?.trajectorySummaries : null;
  const parentTraj = (sums && typeof sums === 'object') ? sums[pid] : null;
  if (sums && typeof sums === 'object') {
    const annIds = Array.isArray(parentTraj?.annotations?.sideQuestionCascadeIds)
      ? parentTraj.annotations.sideQuestionCascadeIds.map((x) => String(x || '').trim()).filter(Boolean)
      : [];
    const annTitles = (parentTraj?.annotations?.sideQuestionTitles && typeof parentTraj.annotations.sideQuestionTitles === 'object')
      ? parentTraj.annotations.sideQuestionTitles
      : {};
    const prevById = new Map(items.map((x) => [x.id, x]));
    const liveIds = new Set(annIds);
    for (const sqId of Object.keys(annTitles)) {
      if (sqId) liveIds.add(sqId);
    }
    const nowMs = Date.now();
    for (const prev of items) {
      if (prev?.id && !liveIds.has(prev.id) && !sums[prev.id] && (nowMs - (Number(prev.createdAt || prev.updatedAt) || 0)) < 15000) {
        liveIds.add(prev.id);
      }
    }
    const merged = [];
    for (const sqId of liveIds) {
      const sum = sums[sqId];
      if (sum?.annotations?.archived === true) continue;
      const prev = prevById.get(sqId);
      if (!sum && !prev) continue;
      const st = sum
        ? normalizeTrajectoryStatus(sum.status, sum.latestExecutorTerminationReason, { fallbackStatus: prev?.status })
        : (prev?.status || 'idle');
      merged.push({
        id: sqId,
        parentId: pid,
        title: String(annTitles[sqId] || prev?.title || '').trim() || '副问题',
        status: st,
        statusLabel: statusToLabel(st),
        updatedAt: Math.max(parseIsoTimestampMs(sum?.lastModifiedTime), Number(prev?.updatedAt) || 0),
        stepCount: Math.max(0, Number(sum?.stepCount ?? prev?.stepCount ?? 0) || 0)
      });
    }
    items = merged;
  }
  return {
    ok: true,
    parentId: pid,
    sideQuestions: items.map((x) => ({ ...x, title: x.title || '副问题' }))
  };
}

async function assertSideQuestionOwnership(sqId, rawExpectedParentId, options = {}) {
  const expectedParentId = String(rawExpectedParentId || '').trim();
  const catStore = options.catalogStore || defaultCatalogStore;
  const catOpts = options.catalogOptions || options;
  const catSnap = typeof catStore?.getCatalogSnapshotForDir === 'function'
    ? catStore.getCatalogSnapshotForDir(catOpts)
    : null;
  const isKnownSq = Boolean(catSnap?.sideQuestionIds?.has(sqId));
  const knownParent = String(catSnap?.sideQuestionParents?.get(sqId) || '').trim();
  if (expectedParentId && knownParent && knownParent !== expectedParentId) {
    throw Object.assign(new Error('副问题与指定父对话不匹配'), { status: 403 });
  }
  const trajRes = await invokeConversationLsRpc('GetAllCascadeTrajectories', {}, options, 2500);
  const sums = trajRes?.ok && trajRes.result?.trajectorySummaries && typeof trajRes.result.trajectorySummaries === 'object'
    ? trajRes.result.trajectorySummaries
    : null;
  if (!sums) {
    throw Object.assign(new Error(trajRes?.error || '无法校验副问题归属，请稍后重试'), {
      status: resolveSideQuestionErrorStatus(trajRes)
    });
  }
  const sqSum = sums[sqId];
  if (sqSum && !isSideQuestionTrajectory(sqSum, null)) {
    throw Object.assign(new Error('目标对话不是副问题，禁止通过副问题接口操作主对话'), { status: 400 });
  }
  if (!sqSum && !isKnownSq) {
    throw Object.assign(new Error('未找到目标副问题对话'), { status: 404 });
  }
  const doesParentOwnSq = (parentSum) => {
    if (!parentSum || isInternalHiddenTrajectory(parentSum)) return false;
    const annIds = Array.isArray(parentSum.annotations?.sideQuestionCascadeIds) ? parentSum.annotations.sideQuestionCascadeIds : [];
    const annTitles = parentSum.annotations?.sideQuestionTitles || {};
    return annIds.includes(sqId) || Object.prototype.hasOwnProperty.call(annTitles, sqId);
  };
  if (expectedParentId) {
    const parentSum = sums[expectedParentId];
    if (!parentSum || isInternalHiddenTrajectory(parentSum)) {
      throw Object.assign(new Error('未找到指定的父对话'), { status: 404 });
    }
    if (!doesParentOwnSq(parentSum)) {
      throw Object.assign(new Error('副问题与指定父对话不匹配'), { status: 403 });
    }
    return expectedParentId;
  }
  for (const [cid, sum] of Object.entries(sums)) {
    if (cid !== sqId && doesParentOwnSq(sum)) {
      return cid;
    }
  }
  if (knownParent) {
    const knownSum = sums[knownParent];
    if (!knownSum || isInternalHiddenTrajectory(knownSum)) {
      throw Object.assign(new Error('未找到指定的父对话'), { status: 404 });
    }
    throw Object.assign(new Error('副问题与父对话归属关联已失效'), { status: 403 });
  }
  if (!sqSum) {
    throw Object.assign(new Error('未找到目标副问题对话'), { status: 404 });
  }
  throw Object.assign(new Error('未找到有效的副问题归属父对话'), { status: 403 });
}

async function fetchSideQuestionDetail(sideQuestionId, options = {}) {
  const sqId = validateRemoteConversationId(sideQuestionId);
  const verifiedParentId = await assertSideQuestionOwnership(sqId, options.parentId, options);
  const outcome = await invokeConversationLsRpc(
    'GetCascadeTrajectory',
    { cascadeId: sqId, trajectoryVerbosity: 3 },
    options,
    4500
  );
  if (!outcome.ok) {
    throw Object.assign(new Error(outcome.error || '读取副问题对话失败'), { status: resolveSideQuestionErrorStatus(outcome) });
  }
  const traj = outcome.result?.trajectory;
  if (!traj || typeof traj !== 'object') {
    throw Object.assign(new Error('未找到该副问题对话'), { status: 404 });
  }
  const firstSteps = Array.isArray(traj.steps) ? traj.steps : [];
  const totalSteps = Math.max(firstSteps.length, Number(outcome.result?.numTotalSteps || traj.numTotalSteps || 0));
  let slicedRes;
  if (totalSteps <= firstSteps.length) {
    slicedRes = sliceSideQuestionOwnSteps(firstSteps, sqId, 0);
  } else {
    const chunkSize = 120;
    const chunks = [];
    let cursorEnd = totalSteps;
    let windowStart = totalSteps;
    for (let page = 0; page < 10 && cursorEnd > 0; page += 1) {
      const stepOffset = Math.max(0, cursorEnd - chunkSize);
      const stepRes = await invokeConversationLsRpc(
        'GetCascadeTrajectorySteps',
        { cascadeId: sqId, stepOffset, trajectoryVerbosity: 3 },
        options,
        3500
      );
      if (!stepRes.ok) break;
      const chunk = Array.isArray(stepRes.result?.steps) ? stepRes.result.steps : [];
      if (!chunk.length) break;
      chunks.unshift(chunk);
      windowStart = stepOffset;
      cursorEnd = stepOffset;
      const firstSrc = String(chunk[0]?.metadata?.sourceTrajectoryStepInfo?.cascadeId || '').trim();
      if (firstSrc && firstSrc !== sqId) break;
    }
    const combined = [].concat(...chunks);
    slicedRes = combined.length
      ? sliceSideQuestionOwnSteps(combined, sqId, windowStart)
      : sliceSideQuestionOwnSteps(firstSteps, sqId, 0);
  }

  const rawMsgs = extractMessagesFromTrajectorySteps(slicedRes.steps);
  const messages = ensureMessagesHtmlRendered(rawMsgs, rawMsgs);
  const trajId = String(traj.trajectoryId || outcome.result?.trajectoryId || '').trim();
  const trajInteractions = extractInteractionsFromTrajectorySteps(slicedRes.steps, {
    cascadeId: sqId,
    trajectoryId: trajId,
    stepOffset: slicedRes.startOffset
  });
  const catStore = options.catalogStore || defaultCatalogStore;
  const catOpts = options.catalogOptions || options;
  const catSnap = typeof catStore?.getCatalogSnapshotForDir === 'function'
    ? catStore.getCatalogSnapshotForDir(catOpts)
    : null;
  const parentId = String(options.parentId || verifiedParentId || catSnap?.sideQuestionParents?.get(sqId) || '').trim();
  const catEntry = (parentId && typeof catStore?.getSideQuestionsForParent === 'function')
    ? catStore.getSideQuestionsForParent(parentId, catOpts).find((x) => x.id === sqId)
    : null;
  const hasRunningOwnStep = slicedRes.steps.some((st) => /RUNNING|PENDING|GENERATING/i.test(String(st?.status || '')));
  const status = normalizeTrajectoryStatus(traj.status, traj.latestExecutorTerminationReason, {
    stepWaiting: trajInteractions.hasWaitingStep,
    fallbackStatus: (catEntry?.status && catEntry.status !== 'unknown') ? catEntry.status : (hasRunningOwnStep ? 'running' : 'idle')
  });
  const busy = Boolean(status === 'running' && !trajInteractions.hasWaitingStep);
  const title = String(options.knownTitle || catEntry?.title || deriveSideQuestionFallbackTitle(slicedRes.steps)).trim();

  return {
    ok: true,
    id: sqId,
    parentId,
    title,
    status,
    statusLabel: statusToLabel(status) || (status === 'idle' ? '空闲' : ''),
    busy,
    messages,
    pendingApprovals: trajInteractions.pendingApprovals,
    pendingPrompts: trajInteractions.pendingPrompts,
    stepCount: totalSteps,
    updatedAt: Date.now()
  };
}

const parentSideQuestionAnnotationLocks = new Map();

async function withParentSideQuestionAnnotationLock(parentId, task) {
  const key = String(parentId || '').trim();
  if (!key) return task();
  const prev = parentSideQuestionAnnotationLocks.get(key) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => { release = resolve; });
  const tail = prev.then(() => current);
  parentSideQuestionAnnotationLocks.set(key, tail);
  await prev;
  try {
    return await task();
  } finally {
    release();
    if (parentSideQuestionAnnotationLocks.get(key) === tail) {
      parentSideQuestionAnnotationLocks.delete(key);
    }
  }
}

async function updateParentSideQuestionAnnotations(parentId, sideQuestionId, mode, title, options = {}) {
  return withParentSideQuestionAnnotationLock(parentId, async () => {
    const trajRes = await invokeConversationLsRpc('GetAllCascadeTrajectories', {}, options, 2500);
    const sums = trajRes?.ok && trajRes.result?.trajectorySummaries && typeof trajRes.result.trajectorySummaries === 'object'
      ? trajRes.result.trajectorySummaries
      : null;
    if (!sums) {
      return { ok: false, res: trajRes, error: trajRes?.error || '读取父会话注释失败' };
    }
    const parentTraj = sums[parentId];
    if (!parentTraj || isInternalHiddenTrajectory(parentTraj)) {
      const notFoundRes = { ok: false, status: 404, error: '未找到指定的父对话' };
      return { ok: false, res: notFoundRes, error: notFoundRes.error };
    }
    const prevIds = Array.isArray(parentTraj.annotations?.sideQuestionCascadeIds)
      ? parentTraj.annotations.sideQuestionCascadeIds.map((x) => String(x || '').trim()).filter(Boolean)
      : [];
    const prevTitles = (parentTraj.annotations?.sideQuestionTitles && typeof parentTraj.annotations.sideQuestionTitles === 'object')
      ? { ...parentTraj.annotations.sideQuestionTitles }
      : {};

    let nextIds = prevIds.slice();
    const nextTitles = { ...prevTitles };
    if (mode === 'add') {
      if (!nextIds.includes(sideQuestionId)) nextIds.push(sideQuestionId);
      if (title) nextTitles[sideQuestionId] = title;
    } else if (mode === 'remove') {
      nextIds = nextIds.filter((id) => id !== sideQuestionId);
      delete nextTitles[sideQuestionId];
    }

    const annotations = { sideQuestionCascadeIds: nextIds, sideQuestionTitles: nextTitles };
    let res = await invokeConversationLsRpc(
      'UpdateConversationAnnotations',
      { cascadeId: parentId, annotations, mergeAnnotations: true },
      options,
      3500
    );
    if (!res.ok && isRpcMethodFallbackableError(res)) {
      res = await invokeConversationLsRpc(
        'product.v1.ConversationService/UpdateConversation',
        { conversationId: parentId, annotations },
        options,
        3500
      );
    }
    return { ok: Boolean(res.ok), nextIds, nextTitles, res, error: res.ok ? '' : (res.error || '更新父会话副问题注释失败') };
  });
}

async function createSideQuestion(payload = {}, options = {}) {
  const parentId = validateRemoteConversationId(payload?.parentId || payload?.parentConversationId);
  if (parentId === '__new__' || parentId === 'new') {
    throw Object.assign(new Error('请先创建并进入具体对话后再发起副问题'), { status: 400 });
  }
  const text = String(payload?.text || payload?.question || '').trim();
  if (!text) {
    throw Object.assign(new Error('请输入副问题内容'), { status: 400 });
  }
  if (text.length > 20000) {
    throw Object.assign(new Error('副问题内容过长（最多 20000 字符）'), { status: 400 });
  }
  const sideQuestionId = String(typeof options.generateId === 'function' ? options.generateId() : crypto.randomUUID()).trim();
  const title = String(payload?.title || text).replace(/[\r\n\0]+/g, ' ').trim().slice(0, 48) || '副问题';

  const startOutcome = await invokeConversationLsRpc(
    'StartCascade',
    {
      cascadeId: sideQuestionId,
      trajectoryType: 'CORTEX_TRAJECTORY_TYPE_SIDE_QUESTION',
      source: 'CORTEX_TRAJECTORY_SOURCE_CASCADE_CLIENT',
      baseTrajectoryIdentifier: { cascadeId: parentId }
    },
    options,
    5000
  );
  if (!startOutcome.ok) {
    throw Object.assign(new Error(startOutcome.error || '创建副问题会话失败，请重试'), { status: resolveSideQuestionErrorStatus(startOutcome) });
  }

  const annResult = await updateParentSideQuestionAnnotations(parentId, sideQuestionId, 'add', title, options);
  if (!annResult.ok) {
    const delRes = await invokeConversationLsRpc('DeleteCascadeTrajectory', { cascadeId: sideQuestionId }, options, 3500)
      .catch((err) => ({ ok: false, error: err?.message }));
    const msg = (annResult.error || '写入父会话副问题注释失败，请重试') + (delRes?.ok ? '' : '（且清理临时副问题轨迹失败）');
    throw Object.assign(new Error(msg), {
      status: Number(annResult.res?.status) || resolveSideQuestionErrorStatus(annResult.res),
      annotationWriteFailed: true,
      rollbackDeleteFailed: !delRes?.ok
    });
  }

  const cascadeConfig = options.cascadeConfig || options.historyManager?.getCachedUserConfig?.(parentId) || null;
  const sendOutcome = await invokeConversationLsRpc(
    'SendUserCascadeMessage',
    {
      cascadeId: sideQuestionId,
      items: [{ text }],
      ...(cascadeConfig ? { cascadeConfig } : {})
    },
    options,
    5000
  );
  if (!sendOutcome.ok) {
    const rbAnn = await updateParentSideQuestionAnnotations(parentId, sideQuestionId, 'remove', '', options)
      .catch((err) => ({ ok: false, error: err?.message }));
    const rbDel = await invokeConversationLsRpc('DeleteCascadeTrajectory', { cascadeId: sideQuestionId }, options, 3500)
      .catch((err) => ({ ok: false, error: err?.message }));
    const suffix = (!rbAnn?.ok ? '（同步主对话记录失败）' : '') + (!rbDel?.ok ? '（清理临时副问题记录失败）' : '');
    throw Object.assign(new Error((sendOutcome.error || '发送副问题消息失败，请重试') + suffix), {
      status: resolveSideQuestionErrorStatus(sendOutcome),
      rollbackAnnotationFailed: !rbAnn?.ok,
      rollbackDeleteFailed: !rbDel?.ok
    });
  }

  const catStore = options.catalogStore || defaultCatalogStore;
  catStore.upsertSideQuestion?.(parentId, {
    id: sideQuestionId,
    title,
    status: 'running',
    createdAt: Date.now(),
    updatedAt: Date.now()
  }, options.catalogOptions || options);

  return {
    ok: true,
    id: sideQuestionId,
    parentId,
    title,
    status: 'running',
    statusLabel: statusToLabel('running')
  };
}

async function sendSideQuestionMessage(sideQuestionId, payload = {}, options = {}) {
  const sqId = validateRemoteConversationId(sideQuestionId);
  const text = String(payload?.text || '').trim();
  if (!text) {
    throw Object.assign(new Error('请输入副问题消息内容'), { status: 400 });
  }
  if (text.length > 20000) {
    throw Object.assign(new Error('副问题消息过长（最多 20000 字符）'), { status: 400 });
  }
  const catStore = options.catalogStore || defaultCatalogStore;
  const catOpts = options.catalogOptions || options;
  const parentId = await assertSideQuestionOwnership(sqId, payload?.parentId, options);
  const cascadeConfig = options.cascadeConfig || (parentId ? options.historyManager?.getCachedUserConfig?.(parentId) : null) || null;
  const outcome = await invokeConversationLsRpc(
    'SendUserCascadeMessage',
    {
      cascadeId: sqId,
      items: [{ text }],
      ...(cascadeConfig ? { cascadeConfig } : {})
    },
    options,
    5000
  );
  if (!outcome.ok) {
    throw Object.assign(new Error(outcome.error || '发送副问题消息失败，请重试'), { status: resolveSideQuestionErrorStatus(outcome) });
  }
  if (parentId) {
    const prevEntry = catStore.getSideQuestionsForParent?.(parentId, catOpts)?.find((x) => x.id === sqId);
    catStore.upsertSideQuestion?.(parentId, {
      id: sqId,
      title: prevEntry?.title || text.replace(/[\r\n\0]+/g, ' ').trim().slice(0, 48),
      status: 'running',
      updatedAt: Date.now()
    }, catOpts);
  }
  return {
    ok: true,
    id: sqId,
    parentId,
    status: 'running',
    statusLabel: statusToLabel('running')
  };
}

async function resumeRemoteConversation(conversationId, text, options = {}) {
  const cid = validateRemoteConversationId(conversationId);
  const msg = String(text || '').trim();
  if (!msg) {
    throw Object.assign(new Error('续跑消息内容不能为空'), { status: 400 });
  }
  if (msg.length > 20000) {
    throw Object.assign(new Error('续跑消息过长（最多 20000 字符）'), { status: 400 });
  }
  const cascadeConfig = options.cascadeConfig || options.historyManager?.getCachedUserConfig?.(cid) || null;
  const outcome = await invokeConversationLsRpc(
    'SendUserCascadeMessage',
    {
      cascadeId: cid,
      items: [{ text: msg }],
      ...(cascadeConfig ? { cascadeConfig } : {})
    },
    options,
    8000
  );
  if (!outcome.ok) {
    throw Object.assign(new Error(outcome.error || '发送续跑消息失败，请重试'), {
      status: resolveSideQuestionErrorStatus(outcome)
    });
  }
  return {
    ok: true,
    conversationId: cid
  };
}

async function stopSideQuestion(sideQuestionId, options = {}) {
  const sqId = validateRemoteConversationId(sideQuestionId);
  await assertSideQuestionOwnership(sqId, options.parentId, options);
  const outcome = await invokeConversationLsRpc('CancelCascadeInvocation', { cascadeId: sqId }, options, 4000);
  if (!outcome.ok) {
    throw Object.assign(new Error(outcome.error || '停止副问题生成失败'), { status: resolveSideQuestionErrorStatus(outcome) });
  }
  return { ok: true, id: sqId, stopped: true };
}

async function deleteSideQuestion(sideQuestionId, payload = {}, options = {}) {
  const sqId = validateRemoteConversationId(sideQuestionId);
  if (payload?.confirm !== true) {
    throw Object.assign(new Error('删除副问题必须经过确认（confirm: true）'), { status: 400 });
  }
  const verifiedParentId = await assertSideQuestionOwnership(sqId, payload?.parentId, options);
  const delOutcome = await invokeConversationLsRpc('DeleteCascadeTrajectory', { cascadeId: sqId }, options, 5000);
  if (!delOutcome.ok) {
    throw Object.assign(new Error(delOutcome.error || '删除副问题失败，请重试'), { status: resolveSideQuestionErrorStatus(delOutcome) });
  }
  const catStore = options.catalogStore || defaultCatalogStore;
  const catOpts = options.catalogOptions || options;
  const rmRes = catStore.removeSideQuestion?.(sqId, { ...catOpts, parentId: verifiedParentId || payload?.parentId }) || { parentId: '' };
  const parentId = String(verifiedParentId || payload?.parentId || rmRes.parentId || '').trim();
  if (parentId) {
    const annClean = await updateParentSideQuestionAnnotations(parentId, sqId, 'remove', '', options)
      .catch((err) => ({ ok: false, error: err?.message }));
    if (!annClean?.ok) {
      const msg = annClean?.error
        ? ('副问题轨迹已删除，但清理父会话注释失败：' + annClean.error)
        : '副问题轨迹已删除，但清理父会话注释失败，请刷新重试';
      throw Object.assign(new Error(msg), {
        status: 502,
        partialSuccess: true,
        deleted: true,
        annotationCleanupFailed: true,
        id: sqId,
        parentId
      });
    }
  }
  return {
    ok: true,
    id: sqId,
    parentId,
    deleted: true
  };
}

// ==================== 全量会话轨迹读取、Markdown 渲染与向上分页 ====================

function escSafeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isSafeMarkdownLinkHref(rawHref) {
  const href = String(rawHref || '').trim();
  if (!href) return false;
  if (href.startsWith('#')) return true;
  return /^(?:https?:\/\/|mailto:)/i.test(href);
}

function trimBareMarkdownUrl(rawCandidate) {
  let url = String(rawCandidate || '');
  let suffix = '';
  const pairs = { ')': '(', ']': '[', '}': '{' };
  while (url.length > 0) {
    const ch = url.charAt(url.length - 1);
    if (/[.,;:!?~*\u2018-\u201f\u2026\u3000-\u303f\uff00-\uffef]/.test(ch)) {
      suffix = ch + suffix;
      url = url.slice(0, -1);
      continue;
    }
    if (pairs[ch]) {
      const openCh = pairs[ch];
      const openCnt = url.split(openCh).length - 1;
      const closeCnt = url.split(ch).length - 1;
      if (closeCnt > openCnt) {
        suffix = ch + suffix;
        url = url.slice(0, -1);
        continue;
      }
    }
    break;
  }
  return { url, suffix };
}

function splitGfmTableRowCells(line) {
  let trimmed = String(line || '').trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) trimmed = trimmed.slice(0, -1);
  const cells = [];
  let cur = '';
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (ch === '\\' && i + 1 < trimmed.length && trimmed[i + 1] === '|') {
      cur += '|';
      i++;
      continue;
    }
    if (ch === '|') {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

function parseGfmTableAlignments(sepLine, expectedCols) {
  const trimmed = String(sepLine || '').trim();
  if (!trimmed.includes('-')) return null;
  const rawCells = splitGfmTableRowCells(trimmed);
  if (rawCells.length < 1) return null;
  const aligns = [];
  for (const cell of rawCells) {
    if (!/^:?-{3,}:?$/.test(cell)) return null;
    const left = cell.startsWith(':');
    const right = cell.endsWith(':');
    aligns.push(left && right ? 'center' : (right ? 'right' : (left ? 'left' : '')));
  }
  if (expectedCols > 0 && aligns.length !== expectedCols) return null;
  return aligns;
}

function renderNestedMarkdownListEntries(entries, formatInlineFn) {
  if (!Array.isArray(entries) || !entries.length) return '';
  let pos = 0;
  const parseLevel = (baseIndent) => {
    if (pos >= entries.length) return '';
    const first = entries[pos];
    const tag = first.ordered ? 'ol' : 'ul';
    const items = [];
    let hasTask = false;
    while (pos < entries.length) {
      const cur = entries[pos];
      if (cur.indent < baseIndent) break;
      if (cur.indent === baseIndent && cur.ordered !== first.ordered && items.length > 0) break;
      if (cur.indent > baseIndent) {
        const subHtml = parseLevel(cur.indent);
        if (items.length > 0) {
          items[items.length - 1].subHtml += subHtml;
        } else {
          items.push({ isTask: false, checked: false, bodyHtml: '', subHtml });
        }
        continue;
      }
      pos += 1;
      if (cur.isTask) hasTask = true;
      let subHtml = '';
      while (pos < entries.length && entries[pos].indent >= cur.indent + 2) {
        subHtml += parseLevel(entries[pos].indent);
      }
      items.push({
        isTask: cur.isTask,
        checked: cur.checked,
        bodyHtml: formatInlineFn(cur.text),
        subHtml
      });
    }
    const cls = hasTask ? ' class="md-task-list"' : '';
    const startAttr = (first.ordered && Number.isSafeInteger(first.startNum) && first.startNum >= 0 && first.startNum <= 2147483647 && first.startNum !== 1)
      ? ` start="${first.startNum}"`
      : '';
    const liHtml = items.map((it) => {
      if (it.isTask) {
        return `<li class="md-task-item"><input type="checkbox" class="md-task-check" disabled${it.checked ? ' checked' : ''}><span>${it.bodyHtml}${it.subHtml}</span></li>`;
      }
      return `<li>${it.bodyHtml}${it.subHtml}</li>`;
    }).join('');
    return `<${tag}${startAttr}${cls}>${liHtml}</${tag}>`;
  };
  let outHtml = '';
  while (pos < entries.length) {
    outHtml += parseLevel(entries[pos].indent);
  }
  return outHtml;
}

function resolveSafeAgentEmbedTarget(rawSrc, baseDir = '') {
  const s = String(rawSrc || '').trim();
  if (!s || s.includes('\u0000') || /[\r\n]/.test(s)) return null;
  const cleanRaw = s.split(/[?#]/)[0];
  const low = cleanRaw.toLowerCase();
  if (cleanRaw.startsWith('//') || (/^[a-z][a-z0-9+.-]*:/i.test(cleanRaw) && !low.startsWith('file://'))) {
    return null;
  }
  const cleanBase = String(baseDir || '').trim().replace(/\\/g, '/');
  let localPath = '';
  if (low.startsWith('file://')) {
    localPath = normalizeLocalFileUriToPath(cleanRaw);
  } else if (cleanRaw.startsWith('/')) {
    let decAbs = cleanRaw;
    try { decAbs = decodeURIComponent(cleanRaw); } catch {}
    if (!decAbs.includes('\u0000')) {
      localPath = path.posix ? path.posix.resolve(decAbs) : decAbs;
    }
  } else if (cleanBase && cleanBase.startsWith('/') && !cleanBase.includes('\u0000') && !/[\r\n]/.test(cleanBase)) {
    let decRel = cleanRaw;
    try { decRel = decodeURIComponent(cleanRaw); } catch {}
    if (decRel && !decRel.includes('\u0000')) {
      localPath = path.posix ? path.posix.resolve(cleanBase, decRel) : `${cleanBase.replace(/\/+$/, '')}/${decRel}`;
    }
  } else {
    return null;
  }
  if (!localPath || !localPath.startsWith('/') || localPath.includes('\u0000')) return null;
  if (!/\.(?:html?|svg)$/i.test(localPath)) return null;
  const baseName = path.basename(localPath) || 'embed.html';
  return {
    path: localPath,
    name: baseName,
    kind: /\.svg$/i.test(localPath) ? 'svg' : 'html'
  };
}

function renderSafeAgentEmbedLinkHtml(target) {
  if (!target || !target.path) return '';
  const safePath = escSafeHtml(target.path);
  const safeName = escSafeHtml(target.name || 'embed.html');
  const safeKind = target.kind === 'svg' ? 'svg' : 'html';
  const hintText = safeKind === 'svg' ? '查看 SVG' : '查看网页';
  const iconSvg = '<svg class="md-embed-link-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="2.5" width="12" height="11" rx="2"/><path d="M2 5.5h12"/></svg>';
  return (
    `<button type="button" class="md-file-link md-embed-link" data-file-path="${safePath}" data-file-line="0" data-embed-kind="${safeKind}" title="${safePath}">` +
    iconSvg +
    `<span class="md-embed-link-name">${safeName}</span>` +
    `<span class="md-embed-link-hint">${hintText}</span>` +
    `</button>`
  );
}

function renderSafeMarkdownToHtml(rawMd, bqDepth = 0, mdOpts = null) {
  const src = String(rawMd || '').replace(/\u0000/g, '').replace(/\r\n?/g, '\n');
  if (!src.trim()) return '';
  const embedBaseDir = String(mdOpts?.baseDir || '').trim();

  const codeBlocks = [];
  const rawFenceLines = src.split('\n');
  const nonCodeLines = [];
  for (let li = 0; li < rawFenceLines.length; li++) {
    const openM = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(rawFenceLines[li]);
    if (openM && !(openM[1][0] === '`' && openM[2].includes('`'))) {
      const fenceCh = openM[1][0];
      const fenceMinLen = openM[1].length;
      const codeBuf = [];
      li += 1;
      while (li < rawFenceLines.length) {
        const closeM = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(rawFenceLines[li]);
        if (closeM && closeM[1][0] === fenceCh && closeM[1].length >= fenceMinLen) {
          break;
        }
        codeBuf.push(rawFenceLines[li]);
        li += 1;
      }
      const idx = codeBlocks.length;
      codeBlocks.push(`<pre><code>${escSafeHtml(codeBuf.join('\n'))}</code></pre>`);
      nonCodeLines.push('');
      nonCodeLines.push(`\u0000CB${idx}\u0000`);
      nonCodeLines.push('');
    } else {
      nonCodeLines.push(rawFenceLines[li]);
    }
  }
  const withCodePlaceholders = nonCodeLines.join('\n');

  const formatInline = (text) => {
    const inlineCodes = [];
    const tokens = [];
    let s = String(text || '').replace(/`([^`\n]+)`/g, (_m, c) => {
      const idx = inlineCodes.length;
      inlineCodes.push(`<code>${escSafeHtml(c)}</code>`);
      return `\u0000IC${idx}\u0000`;
    });
    s = s.replace(/!?\[([^\]\n]+)\]\(((?:[^()\s]|\([^()\s]*\))+)(?:\s+"[^"]*")?\)/g, (fullMatch, label, rawTarget) => {
      const isImgSyntax = fullMatch.startsWith('!');
      const rawTargetStr = String(rawTarget || '');
      const cleanTarget = rawTargetStr.trim().split(/\s+/)[0] || '';
      const labelHtml = escSafeHtml(label).replace(/\u0000IC(\d+)\u0000/g, (_2, ci) => inlineCodes[Number(ci)] || '');
      if (rawTargetStr.includes('\u0000') || cleanTarget.includes('\u0000')) {
        return labelHtml;
      }
      const idx = tokens.length;
      if (!isImgSyntax && isSafeMarkdownLinkHref(cleanTarget)) {
        const extAttrs = cleanTarget.startsWith('#') ? '' : ' target="_blank" rel="noopener noreferrer"';
        tokens.push(`<a href="${escSafeHtml(cleanTarget)}"${extAttrs}>${labelHtml}</a>`);
      } else if (!isImgSyntax && /^file:\/\//i.test(cleanTarget)) {
        const hashIdx = cleanTarget.indexOf('#');
        const uriPart = hashIdx >= 0 ? cleanTarget.slice(0, hashIdx) : cleanTarget;
        const hashPart = hashIdx >= 0 ? cleanTarget.slice(hashIdx + 1) : '';
        const lineMatch = hashPart.match(/^L(\d+)/i);
        const lineNum = lineMatch ? lineMatch[1] : '';
        const localPath = normalizeLocalFileUriToPath(uriPart);
        if (localPath) {
          tokens.push(`<button type="button" class="md-file-link" data-file-path="${escSafeHtml(localPath)}"${lineNum ? ` data-file-line="${escSafeHtml(lineNum)}"` : ''}><code class="md-pill">${labelHtml}</code></button>`);
        } else {
          tokens.push(`<code class="md-pill">${labelHtml}</code>`);
        }
      } else {
        tokens.push(labelHtml);
      }
      return `\u0000LN${idx}\u0000`;
    });
    s = s.replace(/<agent-embed\b([^>]{0,800})>(?:\s*<\/agent-embed>)?/gi, (fullTag, attrs) => {
      const srcM = /\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(String(attrs || ''));
      const target = srcM ? resolveSafeAgentEmbedTarget(srcM[1] ?? srcM[2] ?? '', embedBaseDir) : null;
      const idx = tokens.length;
      tokens.push(target ? renderSafeAgentEmbedLinkHtml(target) : escSafeHtml(fullTag));
      return `\u0000LN${idx}\u0000`;
    });
    s = s.replace(/<(https?:\/\/[^\s<>`\u0000"']+)>/gi, (fullMatch, rawUrl) => {
      const { url, suffix } = trimBareMarkdownUrl(rawUrl);
      if (!url || !/^https?:\/\/[^\s/?#]+/i.test(url) || !isSafeMarkdownLinkHref(url)) return fullMatch;
      const idx = tokens.length;
      const safeUrl = escSafeHtml(url);
      tokens.push(`<a href="${safeUrl}" target="_blank" rel="noopener noreferrer">${safeUrl}</a>`);
      return `\u0000LN${idx}\u0000${suffix}`;
    });
    s = s.replace(/(^|[^A-Za-z0-9_:=\/])(https?:\/\/[^\s<>`\u0000"'\u2018-\u201f\u2026\u3000-\u303f\uff00-\uffef]+)/gi, (fullMatch, prefix, rawUrl, offset, wholeStr) => {
      const beforeStart = wholeStr.slice(0, offset);
      if (/(?:^|[\s<])[a-zA-Z0-9_:-]+=\s*["']?$/.test(beforeStart + prefix)) return fullMatch;
      const lastLt = beforeStart.lastIndexOf('<');
      if (lastLt >= 0 && lastLt > beforeStart.lastIndexOf('>')) return fullMatch;
      const { url, suffix } = trimBareMarkdownUrl(rawUrl);
      if (!url || !/^https?:\/\/[^\s/?#]+/i.test(url) || !isSafeMarkdownLinkHref(url)) {
        return fullMatch;
      }
      const idx = tokens.length;
      const safeUrl = escSafeHtml(url);
      tokens.push(`<a href="${safeUrl}" target="_blank" rel="noopener noreferrer">${safeUrl}</a>`);
      return `${prefix}\u0000LN${idx}\u0000${suffix}`;
    });
    let escaped = escSafeHtml(s);
    escaped = escaped.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
    escaped = escaped.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    escaped = escaped.replace(/__([^_\n]+)__/g, '<strong>$1</strong>');
    escaped = escaped.replace(/(^|[^*])\*([^* \t\n][^*\n]*?[^* \t\n]|[^* \t\n])\*(?!\*)/g, '$1<em>$2</em>');
    escaped = escaped.replace(/\u0000(LN|IC)(\d+)\u0000/g, (_m, kind, idx) => (kind === 'LN' ? tokens : inlineCodes)[Number(idx)] || '');
    return escaped;
  };

  const lines = withCodePlaceholders.split('\n');
  const out = [];
  let para = [];
  let listEntries = [];

  const flushPara = () => {
    if (!para.length) return;
    out.push(`<p>${para.map((ln) => formatInline(ln)).join('<br>')}</p>`);
    para = [];
  };
  const flushList = () => {
    if (!listEntries.length) return;
    out.push(renderNestedMarkdownListEntries(listEntries, formatInline));
    listEntries = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) {
      flushPara();
      if (listEntries.length) {
        let k = i + 1;
        while (k < lines.length && !lines[k].trim()) k++;
        const nextLine = k < lines.length ? lines[k] : '';
        if (!/^([ \t]*)(?:[-*+]|\d+[.)])\s+/.test(nextLine)) {
          flushList();
        }
      }
      continue;
    }
    const cbMatch = trimmed.match(/^\u0000CB(\d+)\u0000$/);
    if (cbMatch) {
      flushPara();
      flushList();
      out.push(codeBlocks[Number(cbMatch[1])] || '');
      continue;
    }
    if (/^<agent-embed(?:\s|>|$)/i.test(trimmed)) {
      let combined = line;
      let endIdx = i;
      const maxEnd = Math.min(lines.length - 1, i + 12);
      while (endIdx < maxEnd && !/(?:<\/agent-embed>|\/>)\s*$/i.test(combined.trim()) && !combined.includes('>')) {
        endIdx += 1;
        combined += '\n' + lines[endIdx];
      }
      if (!/<\/agent-embed>\s*$/i.test(combined.trim()) && endIdx + 1 <= maxEnd && /^\s*<\/agent-embed>\s*$/i.test(lines[endIdx + 1])) {
        endIdx += 1;
        combined += '\n' + lines[endIdx];
      }
      const em = /^<agent-embed\b([^>]{0,800})>(?:\s*<\/agent-embed>)?\s*$/i.exec(combined.trim());
      const srcM = em ? /\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(em[1]) : null;
      const target = srcM ? resolveSafeAgentEmbedTarget(srcM[1] ?? srcM[2] ?? '', embedBaseDir) : null;
      if (target) {
        flushPara();
        flushList();
        out.push(`<p class="md-embed-link-row">${renderSafeAgentEmbedLinkHtml(target)}</p>`);
        i = endIdx;
        continue;
      }
    }
    const hMatch = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (hMatch) {
      flushPara();
      flushList();
      const lvl = hMatch[1].length;
      const hContent = hMatch[2].replace(/[ \t]+#+\s*$/, '').trim();
      out.push(`<h${lvl}>${formatInline(hContent)}</h${lvl}>`);
      continue;
    }
    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      flushPara();
      flushList();
      out.push('<hr>');
      continue;
    }
    if (/^ {0,3}>/.test(line)) {
      flushPara();
      flushList();
      const bqLines = [];
      while (i < lines.length && /^ {0,3}>/.test(lines[i])) {
        bqLines.push(lines[i].replace(/^ {0,3}> ?/, ''));
        i++;
      }
      i--;
      const firstTrimmed = String(bqLines[0] || '').trim();
      const isAlert = /^\[!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/i.test(firstTrimmed);
      const clsAttr = isAlert ? ' class="md-alert"' : '';
      const bqInnerHtml = bqDepth < 8
        ? renderSafeMarkdownToHtml(bqLines.join('\n'), bqDepth + 1, mdOpts)
        : `<p>${bqLines.map((l) => formatInline(l)).join('<br>')}</p>`;
      out.push(`<blockquote${clsAttr}>${bqInnerHtml}</blockquote>`);
      continue;
    }
    if (trimmed.includes('|') && i + 1 < lines.length) {
      const headers = splitGfmTableRowCells(trimmed);
      const aligns = parseGfmTableAlignments(lines[i + 1], headers.length);
      if (aligns) {
        flushPara();
        flushList();
        i += 2;
        const bodyRows = [];
        const isServerTableBlockInterrupt = (rawRow) => {
          const rt = String(rawRow || '').trim();
          if (!rt) return true;
          if (/^\u0000CB\d+\u0000$/.test(rt)) return true;
          if (/^ {0,3}(?:`{3,}|~{3,})/.test(rawRow)) return true;
          if (/^ {0,3}>/.test(rawRow)) return true;
          if (/^ {0,3}#{1,6}(?:\s|$)/.test(rawRow)) return true;
          if (/^ {0,3}(?:-{3,}|\*{3,}|_{3,})[ \t]*$/.test(rawRow)) return true;
          if (/^[ \t]*[-*+]\s+/.test(rawRow)) return true;
          if (/^[ \t]*\d+[.)]\s+/.test(rawRow)) return true;
          return false;
        };
        while (i < lines.length && !isServerTableBlockInterrupt(lines[i])) {
          bodyRows.push(splitGfmTableRowCells(lines[i]));
          i++;
        }
        i--;
        const alignAttr = (ci) => (aligns[ci] ? ` style="text-align:${aligns[ci]}"` : '');
        const thead = `<thead><tr>${headers.map((h, ci) => `<th${alignAttr(ci)}>${formatInline(h)}</th>`).join('')}</tr></thead>`;
        const tbody = bodyRows.length
          ? `<tbody>${bodyRows.map((row) => `<tr>${headers.map((_, ci) => `<td${alignAttr(ci)}>${formatInline(row[ci] || '')}</td>`).join('')}</tr>`).join('')}</tbody>`
          : '';
        out.push(`<div class="md-table-wrap"><table>${thead}${tbody}</table></div>`);
        continue;
      }
    }
    const ulMatch = line.match(/^([ \t]*)[-*+]\s+(.*)$/);
    if (ulMatch) {
      flushPara();
      const indent = ulMatch[1].replace(/\t/g, '  ').length;
      const tm = /^\[([ xX])\]\s+(.*)$/.exec(ulMatch[2]);
      listEntries.push({
        indent,
        ordered: false,
        isTask: Boolean(tm),
        checked: Boolean(tm && tm[1].toLowerCase() === 'x'),
        text: tm ? tm[2] : ulMatch[2]
      });
      continue;
    }
    const olMatch = line.match(/^([ \t]*)(\d+)[.)]\s+(.*)$/);
    if (olMatch) {
      flushPara();
      const indent = olMatch[1].replace(/\t/g, '  ').length;
      const startNum = Number.parseInt(olMatch[2], 10);
      const tm = /^\[([ xX])\]\s+(.*)$/.exec(olMatch[3].trim());
      listEntries.push({
        indent,
        ordered: true,
        startNum: Number.isFinite(startNum) ? startNum : 1,
        isTask: Boolean(tm),
        checked: Boolean(tm && tm[1].toLowerCase() === 'x'),
        text: tm ? tm[2] : olMatch[3]
      });
      continue;
    }
    flushList();
    para.push(line);
  }
  flushPara();
  flushList();
  return out.join('');
}

const LOCAL_MEDIA_MAX_BYTES = 20 * 1024 * 1024;
const SENSITIVE_MEDIA_DIR_RE = /(?:^|[\\/])(?:\.ssh|\.gnupg|\.aws|1Password|\.kube|\.docker|keychains|\.claude|\.codex|\.gcloud|\.azure|\.password-store)(?:[\\/]|$)/i;
const SENSITIVE_MEDIA_FILE_RE = /^(?:\.env.*|id_rsa.*|id_ed25519.*|id_ecdsa.*|\.npmrc|\.netrc|\.pypirc|\.git-credentials|\.zsh_history|\.bash_history|\.sh_history|\.python_history|\.node_repl_history|\.mysql_history|\.psql_history|credentials\.json|token\.json|auth\.json|.*\.(?:pem|key|p12|pfx|jks|kdbx|ovpn))$/i;

function resolveProductionMediaAllowedRoots(options = {}) {
  const roots = [];
  const pushDir = (rawDir) => {
    const clean = String(rawDir || '').trim();
    if (!clean) return;
    let real = '';
    try {
      real = fs.realpathSync(clean);
      if (!fs.statSync(real).isDirectory()) return;
    } catch {
      return;
    }
    if (!roots.includes(real)) roots.push(real);
  };

  try {
    const { metaMap } = loadProjectsMetaFromDisk({ configDir: options.configDir, bypassCache: true });
    for (const proj of metaMap.values()) {
      for (const wp of (Array.isArray(proj?.workspacePaths) ? proj.workspacePaths : [])) {
        if (!wp || isSensitiveHostPath(wp, options)) continue;
        pushDir(wp);
      }
    }
  } catch {}

  const homeBase = String(options.homeDir || os.homedir() || '').trim();
  if (homeBase) {
    pushDir(path.join(homeBase, '.gemini', 'antigravity', 'brain'));
  }
  return roots;
}

function resolveMediaAllowedRoots(options = {}) {
  let rawRoots = null;
  if (typeof options.getAllowedRoots === 'function') {
    const res = options.getAllowedRoots();
    rawRoots = Array.isArray(res) ? res : [];
  } else if (Array.isArray(options.allowedRoots) && (options.allowedRoots.length > 0 || options.strictProdRoots)) {
    rawRoots = options.allowedRoots;
  } else if (options.strictProdRoots === true || (!isCatalogTestEnv() && !process.env.NODE_TEST_CONTEXT)) {
    rawRoots = resolveProductionMediaAllowedRoots(options);
  } else {
    rawRoots = [os.homedir(), os.tmpdir()];
  }
  const realRoots = [];
  for (const r of rawRoots) {
    if (!r) continue;
    try {
      const rp = fs.realpathSync(String(r));
      if (!realRoots.includes(rp)) realRoots.push(rp);
    } catch {}
  }
  return realRoots;
}

function isAllowedBrainArtifactPath(absPath, realRoots = [], options = {}) {
  const norm = path.resolve(String(absPath || ''));
  const homeBase = String(options.homeDir || os.homedir() || '').trim();
  let homeReal = '';
  if (homeBase) {
    try { homeReal = fs.realpathSync(homeBase); } catch { homeReal = path.resolve(homeBase); }
  }
  const homeBrainRoot = homeReal ? path.join(homeReal, '.gemini', 'antigravity', 'brain') : '';
  const candidates = Array.isArray(realRoots) && realRoots.length ? realRoots : (homeReal ? [homeReal] : []);
  for (const r of candidates) {
    if (!r) continue;
    let realRoot = '';
    try { realRoot = fs.realpathSync(String(r)); } catch { realRoot = path.resolve(String(r)); }
    if (homeBrainRoot && realRoot === homeBrainRoot && (norm === homeBrainRoot || norm.startsWith(homeBrainRoot + path.sep))) {
      const rel = norm.slice(homeBrainRoot.length);
      return !SENSITIVE_MEDIA_DIR_RE.test(rel) && !isSensitiveHostPath(path.join(homeReal, rel), options);
    }
    if (isSensitiveHostPath(realRoot, options)) continue;
    const brainRoot = path.join(realRoot, '.gemini', 'antigravity', 'brain');
    if (norm === brainRoot || norm.startsWith(brainRoot + path.sep)) {
      const rel = norm.slice(brainRoot.length);
      return !SENSITIVE_MEDIA_DIR_RE.test(rel) && !isSensitiveHostPath(path.join(realRoot, rel), options);
    }
  }
  return false;
}
const SAFE_MEDIA_MIME_BY_EXT = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.log': 'text/plain; charset=utf-8',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav'
};
const FORCE_DOWNLOAD_EXTS = new Set(['.html', '.htm', '.svg', '.xhtml', '.xml', '.js', '.mjs', '.cjs', '.pdf']);

function normalizeLocalFileUriToPath(rawPath) {
  let s = String(rawPath || '').trim();
  if (!s) return '';
  if (/^file:\/\//i.test(s)) {
    try {
      const { fileURLToPath } = require('url');
      s = fileURLToPath(s);
    } catch {
      try {
        s = decodeURIComponent(s.replace(/^file:\/\//i, ''));
      } catch {
        s = s.replace(/^file:\/\//i, '');
      }
    }
  }
  return s.includes('\u0000') ? '' : s;
}

function resolveSafeLocalMediaPath(rawPath, options = {}) {
  const maxBytes = Number.isFinite(options.maxBytes) ? options.maxBytes : LOCAL_MEDIA_MAX_BYTES;
  const candidate = normalizeLocalFileUriToPath(rawPath);
  if (!candidate || !path.isAbsolute(candidate)) {
    return { ok: false, status: 400, error: '无效的本地文件路径' };
  }
  let realPath = '';
  try {
    realPath = fs.realpathSync(candidate);
  } catch {
    return { ok: false, status: 404, error: '文件不存在或无法读取' };
  }

  const realRoots = resolveMediaAllowedRoots(options);
  const inAllowedRoot = realRoots.some((root) => realPath === root || realPath.startsWith(root + path.sep));
  if (!inAllowedRoot) {
    return { ok: false, status: 403, error: '禁止访问受限目录之外的文件' };
  }
  if (SENSITIVE_MEDIA_DIR_RE.test(realPath) || (isSensitiveHostPath(realPath, options) && !isAllowedBrainArtifactPath(realPath, realRoots, options))) {
    return { ok: false, status: 403, error: '禁止访问敏感密钥或凭证目录' };
  }
  const baseName = path.basename(realPath);
  if (SENSITIVE_MEDIA_FILE_RE.test(baseName)) {
    return { ok: false, status: 403, error: '禁止访问敏感环境或私钥文件' };
  }

  let stat;
  try {
    stat = fs.statSync(realPath);
  } catch {
    return { ok: false, status: 404, error: '文件不存在' };
  }
  if (!stat.isFile()) {
    return { ok: false, status: 400, error: '目标不是常规文件' };
  }
  if (stat.size > maxBytes) {
    return { ok: false, status: 413, error: `文件体积超过限制 (${Math.round(maxBytes / (1024 * 1024))}MB)` };
  }

  const ext = path.extname(baseName).toLowerCase();
  const forceAttachment = FORCE_DOWNLOAD_EXTS.has(ext) || !SAFE_MEDIA_MIME_BY_EXT[ext];
  const contentType = SAFE_MEDIA_MIME_BY_EXT[ext] || 'application/octet-stream';
  return {
    ok: true,
    realPath,
    baseName,
    size: stat.size,
    ext,
    contentType,
    forceAttachment
  };
}

const TREE_HIDDEN_NOISE_DIRS = new Set(['.git', 'node_modules', '.next', '.nuxt', 'dist', 'build', '.cache', '__pycache__', '.venv']);

function listSafeProjectTree(rawDir, options = {}) {
  const showAll = Boolean(options.showAll);
  const realRoots = resolveMediaAllowedRoots(options);
  const scoped = options.scoped === true || Array.isArray(options.projectRoots);
  const trimmedRawDir = normalizeLocalFileUriToPath(rawDir || '');
  const rawWsRoot = String(options.workspaceRoot || '').trim();
  if (!realRoots.length) {
    if (scoped && !trimmedRawDir && !rawWsRoot) {
      return {
        ok: true,
        emptyProject: true,
        workspaceRoots: [],
        activeRoot: '',
        dir: '',
        parentDir: '',
        entries: [],
        truncated: false
      };
    }
    return { ok: false, status: 403, error: '当前暂无已注册项目工作区，已禁止默认浏览系统主目录' };
  }

  const projectRoots = [];
  if (Array.isArray(options.projectRoots)) {
    for (const pr of options.projectRoots) {
      const cleanPr = normalizeLocalFileUriToPath(pr);
      if (!cleanPr || !path.isAbsolute(cleanPr)) continue;
      try {
        const realPr = fs.realpathSync(cleanPr);
        if (!realRoots.some((root) => realPr === root || realPr.startsWith(root + path.sep))) continue;
        if (SENSITIVE_MEDIA_DIR_RE.test(realPr) || isSensitiveHostPath(realPr, options)) continue;
        if (fs.statSync(realPr).isDirectory() && !projectRoots.includes(realPr)) {
          projectRoots.push(realPr);
        }
      } catch {}
    }
  }

  if (scoped && !projectRoots.length) {
    if (trimmedRawDir || rawWsRoot) {
      return { ok: false, status: 403, error: '当前对话未绑定项目工作区目录，已拦截跨项目目录访问' };
    }
    return {
      ok: true,
      emptyProject: true,
      workspaceRoots: [],
      activeRoot: '',
      dir: '',
      parentDir: '',
      entries: [],
      truncated: false
    };
  }

  let explicitWorkspaceRoot = '';
  if (rawWsRoot) {
    const cleanWs = normalizeLocalFileUriToPath(rawWsRoot);
    if (!cleanWs || !path.isAbsolute(cleanWs)) {
      return { ok: false, status: 400, error: '无效的工作区根目录路径' };
    }
    let realWs = '';
    let wsStat = null;
    try {
      realWs = fs.realpathSync(cleanWs);
      wsStat = fs.statSync(realWs);
    } catch {
      return { ok: false, status: 404, error: '指定的工作区根目录不存在或无法访问' };
    }
    if (!wsStat.isDirectory()) {
      return { ok: false, status: 400, error: '指定的工作区根不是目录' };
    }
    if (SENSITIVE_MEDIA_DIR_RE.test(realWs) || isSensitiveHostPath(realWs, options)) {
      return { ok: false, status: 403, error: '禁止访问敏感密钥或凭证目录' };
    }
    const wsInRealRoots = realRoots.some((r) => realWs === r || realWs.startsWith(r + path.sep));
    const wsAllowed = wsInRealRoots && (scoped ? projectRoots.some((r) => realWs === r) : true);
    if (!wsAllowed) {
      return { ok: false, status: 403, error: '指定的工作区根目录不属于当前会话所属项目' };
    }
    explicitWorkspaceRoot = realWs;
  }

  // 严禁在 rawDir 为空时回退至全局 realRoots[0]（防止跨项目串台到排第一的其他仓库）
  const candidate = trimmedRawDir || explicitWorkspaceRoot || (scoped ? (projectRoots[0] || '') : '');
  if (!candidate) {
    return { ok: false, status: 400, error: '未指定要浏览的项目工作区目录' };
  }
  if (!path.isAbsolute(candidate)) {
    return { ok: false, status: 400, error: '无效的目录路径' };
  }
  let realDir = '';
  try {
    realDir = fs.realpathSync(candidate);
  } catch {
    return { ok: false, status: 404, error: '目录不存在或无法访问' };
  }
  const inAllowedRoot = realRoots.some((root) => realDir === root || realDir.startsWith(root + path.sep));
  if (!inAllowedRoot) {
    return { ok: false, status: 403, error: '禁止浏览受限目录之外的路径' };
  }
  if (scoped) {
    const inProjectRoot = projectRoots.some((root) => realDir === root || realDir.startsWith(root + path.sep));
    if (!inProjectRoot) {
      return { ok: false, status: 403, error: '禁止跨项目浏览非当前会话所属的工作区目录' };
    }
  }
  if (explicitWorkspaceRoot && !(realDir === explicitWorkspaceRoot || realDir.startsWith(explicitWorkspaceRoot + path.sep))) {
    return { ok: false, status: 403, error: '目标目录超出当前所选工作区根目录边界，禁止静默跨工作区访问' };
  }
  if (SENSITIVE_MEDIA_DIR_RE.test(realDir) || isSensitiveHostPath(realDir, options)) {
    return { ok: false, status: 403, error: '禁止浏览敏感密钥或凭证目录' };
  }
  let stat;
  try {
    stat = fs.statSync(realDir);
  } catch {
    return { ok: false, status: 404, error: '目录不存在' };
  }
  if (!stat.isDirectory()) {
    return { ok: false, status: 400, error: '目标不是目录' };
  }

  // 确定当前所选工作区根目录边界，严格锁死「↑ 上级」与目录内符号链接不得越出所选工作区根
  let activeRoot = '';
  if (explicitWorkspaceRoot) {
    activeRoot = explicitWorkspaceRoot;
  } else {
    const rootPool = scoped ? projectRoots : realRoots;
    for (const root of rootPool) {
      if (realDir === root || realDir.startsWith(root + path.sep)) {
        if (root.length > activeRoot.length) activeRoot = root;
      }
    }
  }

  let dirents = [];
  try {
    dirents = fs.readdirSync(realDir, { withFileTypes: true });
  } catch (err) {
    return { ok: false, status: 403, error: err?.message || '读取目录失败' };
  }

  const entries = [];
  const boundaryPool = scoped ? projectRoots : realRoots;
  for (const d of dirents) {
    const name = String(d.name || '');
    if (!name) continue;
    const fullPath = path.join(realDir, name);
    let realTarget = fullPath;
    let targetStat = null;
    try {
      realTarget = fs.realpathSync(fullPath);
      targetStat = fs.statSync(realTarget);
    } catch {
      continue;
    }
    const targetInAllowedRoot = realRoots.some((root) => realTarget === root || realTarget.startsWith(root + path.sep))
      && boundaryPool.some((root) => realTarget === root || realTarget.startsWith(root + path.sep))
      && (!activeRoot || realTarget === activeRoot || realTarget.startsWith(activeRoot + path.sep));
    if (!targetInAllowedRoot) continue;
    if (SENSITIVE_MEDIA_DIR_RE.test(realTarget) || isSensitiveHostPath(realTarget, options)) continue;
    const isDir = targetStat.isDirectory();
    if (isDir) {
      if (!showAll && TREE_HIDDEN_NOISE_DIRS.has(name)) continue;
    } else {
      if (SENSITIVE_MEDIA_FILE_RE.test(name) || SENSITIVE_MEDIA_FILE_RE.test(path.basename(realTarget))) continue;
    }
    entries.push({
      name,
      path: fullPath,
      isDir,
      size: isDir ? 0 : (targetStat.size || 0),
      ext: isDir ? '' : path.extname(name).toLowerCase()
    });
  }
  entries.sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name) : (a.isDir ? -1 : 1)));
  const parentCandidate = path.dirname(realDir);
  const canGoUp = parentCandidate !== realDir && (
    activeRoot
      ? (parentCandidate === activeRoot || parentCandidate.startsWith(activeRoot + path.sep))
      : realRoots.some((root) => parentCandidate === root || parentCandidate.startsWith(root + path.sep))
  );
  return {
    ok: true,
    dir: realDir,
    activeRoot,
    ...(scoped ? { workspaceRoots: projectRoots } : {}),
    parentDir: canGoUp ? parentCandidate : '',
    entries: entries.slice(0, 200),
    truncated: entries.length > 200
  };
}

function readSafeTextFilePreview(rawPath, options = {}) {
  const maxTextBytes = Number.isFinite(options.maxTextBytes) ? options.maxTextBytes : (512 * 1024);
  const checked = resolveSafeLocalMediaPath(rawPath, options);
  if (!checked.ok) return checked;
  const isSvgFile = checked.ext === '.svg';
  const isHtmlFile = checked.ext === '.html' || checked.ext === '.htm';
  const isMdFile = checked.ext === '.md' || checked.ext === '.markdown';
  if (/^image\//i.test(checked.contentType) && !isSvgFile) {
    return {
      ok: true,
      isImage: true,
      isBinary: false,
      isMarkdown: false,
      isHtml: false,
      isSvg: false,
      name: checked.baseName,
      path: checked.realPath,
      ext: checked.ext,
      size: checked.size
    };
  }
  if (checked.size > maxTextBytes) {
    return {
      ok: true,
      isImage: false,
      isBinary: false,
      isTooLargeForText: true,
      isMarkdown: isMdFile,
      isHtml: isHtmlFile,
      isSvg: isSvgFile,
      name: checked.baseName,
      path: checked.realPath,
      ext: checked.ext,
      size: checked.size,
      error: `文件较大 (${Math.round(checked.size / 1024)} KB)，超过文本预览上限 (${Math.round(maxTextBytes / 1024)} KB)`
    };
  }
  let buf;
  try {
    buf = fs.readFileSync(checked.realPath);
  } catch (err) {
    return { ok: false, status: 500, error: err?.message || '读取文件失败' };
  }
  const sampleLen = Math.min(buf.length, 4096);
  let hasNul = false;
  for (let i = 0; i < sampleLen; i++) {
    if (buf[i] === 0) { hasNul = true; break; }
  }
  if (hasNul) {
    return {
      ok: true,
      isImage: false,
      isBinary: true,
      isMarkdown: false,
      isHtml: false,
      isSvg: false,
      name: checked.baseName,
      path: checked.realPath,
      ext: checked.ext,
      size: checked.size
    };
  }
  const content = buf.toString('utf8');
  return {
    ok: true,
    isImage: false,
    isBinary: false,
    isMarkdown: isMdFile,
    isHtml: isHtmlFile,
    isSvg: isSvgFile,
    ...(isMdFile ? { renderedHtml: renderSafeMarkdownToHtml(content, 0, { baseDir: path.dirname(checked.realPath) }) } : {}),
    name: checked.baseName,
    path: checked.realPath,
    ext: checked.ext,
    size: checked.size,
    lineCount: content ? content.split(/\r?\n/).length : 0,
    content
  };
}

const BUILTIN_SLASH_COMMANDS = Object.freeze([
  { id: 'cmd-btw', label: '/btw', insertText: '/btw ', description: '旁路提问（不打断主对话）', category: 'command' },
  { id: 'cmd-compact', label: '/compact', insertText: '/compact ', description: '压缩当前对话上下文', category: 'command' },
  { id: 'cmd-plan', label: '/plan', insertText: '/plan ', description: '进入分步规划后再执行', category: 'command' },
  { id: 'cmd-goal', label: '/goal', insertText: '/goal ', description: '深度持续执行直至目标完成', category: 'command' },
  { id: 'cmd-schedule', label: '/schedule', insertText: '/schedule ', description: '设置定时或周期后台任务', category: 'command' },
  { id: 'cmd-browser', label: '/browser', insertText: '/browser ', description: '调用内置浏览器操作网页', category: 'command' },
  { id: 'cmd-grill-me', label: '/grill-me', insertText: '/grill-me ', description: '交互式追问对齐方案细节', category: 'command' },
  { id: 'cmd-teamwork', label: '/teamwork', insertText: '/teamwork ', description: '多代理协同拆解并行任务', category: 'command' },
  { id: 'cmd-learn', label: '/learn', insertText: '/learn ', description: '沉淀偏好与规则到长期记忆', category: 'command' },
  { id: 'cmd-boost', label: '/boost', insertText: '/boost ', description: '深度思考与多视角严格验证', category: 'command' }
]);

const COMPOSER_RULE_BASENAMES = new Set(['agents.md', 'claude.md', '.cursorrules', 'gemini.md']);
const slashSkillsCache = { key: '', at: 0, items: [] };
const workspaceFilesCache = { key: '', at: 0, items: [] };

function parseMarkdownFrontmatterMeta(filePath, fallbackName) {
  let name = String(fallbackName || '').trim();
  let description = '';
  try {
    const fd = fs.openSync(filePath, 'r');
    try {
      const buf = Buffer.alloc(4096);
      const n = fs.readSync(fd, buf, 0, 4096, 0);
      const text = buf.toString('utf8', 0, n);
      const fmMatch = text.match(/^---\r?\n([\s\S]{1,2048}?)\r?\n---/);
      if (fmMatch) {
        const lines = fmMatch[1].split(/\r?\n/);
        for (const line of lines) {
          const m = line.match(/^([a-zA-Z0-9_-]+)\s*:\s*(.+)$/);
          if (!m) continue;
          const k = m[1].toLowerCase();
          const v = m[2].trim().replace(/^['"]|['"]$/g, '');
          if (k === 'name' && v) name = v;
          else if (k === 'description' && v) description = v;
        }
      }
      if (!description) {
        const bodyLine = text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').split(/\r?\n/).find((l) => l.trim() && !l.trim().startsWith('#'));
        if (bodyLine) description = bodyLine.trim().slice(0, 72);
      }
    } finally {
      try { fs.closeSync(fd); } catch {}
    }
  } catch {}
  return { name, description: description.slice(0, 96) };
}

function collectSlashSkillItems(scopedRoots = [], options = {}) {
  const homeDir = String(options.homeDir || os.homedir() || '').trim();
  const rootList = Array.isArray(scopedRoots) ? scopedRoots.filter(Boolean) : [];
  const cacheKey = `${homeDir}\n${rootList.join('|')}`;
  const now = Date.now();
  if (slashSkillsCache.key === cacheKey && now - slashSkillsCache.at < 15000) {
    return slashSkillsCache.items;
  }
  const collected = [];
  const seenLabels = new Set();
  const pushEntry = (rawName, desc, category, source) => {
    const cleanName = String(rawName || '').trim().replace(/^\/+/, '').replace(/\s+/g, '-');
    if (!cleanName || cleanName.length > 64) return;
    const label = `/${cleanName}`;
    const lower = label.toLowerCase();
    if (seenLabels.has(lower)) return;
    seenLabels.add(lower);
    collected.push({
      id: `${category}-${cleanName}`,
      label,
      insertText: `${label} `,
      description: String(desc || '').trim() || (category === 'workflow' ? '工作流指令' : '技能指令'),
      category,
      detail: source || ''
    });
  };

  const isSensitiveResolvedPath = (resolvedPath, rawName = '') => {
    if (!resolvedPath) return true;
    const base = path.basename(resolvedPath);
    if (SENSITIVE_MEDIA_DIR_RE.test(resolvedPath)) return true;
    if (SENSITIVE_MEDIA_FILE_RE.test(base) || (rawName && SENSITIVE_MEDIA_FILE_RE.test(rawName))) return true;
    if (isSensitiveHostPath(resolvedPath, options)) return true;
    return false;
  };

  const scanSkillsDir = (skillsDir, allowedBase, sourceLabel) => {
    if (!skillsDir || !fs.existsSync(skillsDir)) return;
    let realDir = '';
    try {
      realDir = fs.realpathSync(skillsDir);
      if (allowedBase && !(realDir === allowedBase || realDir.startsWith(allowedBase + path.sep))) return;
      if (isSensitiveResolvedPath(realDir)) return;
      const entries = fs.readdirSync(realDir, { withFileTypes: true });
      for (const ent of entries) {
        if (collected.length >= 60) break;
        if (!ent || ent.name.startsWith('.')) continue;
        if (SENSITIVE_MEDIA_DIR_RE.test(ent.name)) continue;
        const skillSub = path.join(realDir, ent.name);
        let realSub = '';
        try {
          realSub = fs.realpathSync(skillSub);
          if (!(realSub === realDir || realSub.startsWith(realDir + path.sep))) continue;
          if (isSensitiveResolvedPath(realSub, ent.name)) continue;
          if (!fs.statSync(realSub).isDirectory()) continue;
        } catch { continue; }
        const skillMd = path.join(realSub, 'SKILL.md');
        try {
          const realMd = fs.realpathSync(skillMd);
          if (!(realMd === realSub || realMd.startsWith(realSub + path.sep))) continue;
          if (isSensitiveResolvedPath(realMd, 'SKILL.md')) continue;
          if (!fs.statSync(realMd).isFile()) continue;
          const meta = parseMarkdownFrontmatterMeta(realMd, ent.name);
          pushEntry(meta.name, meta.description, 'skill', sourceLabel);
        } catch {}
      }
    } catch {}
  };

  const scanWorkflowsDir = (wfDir, allowedBase, sourceLabel) => {
    if (!wfDir || !fs.existsSync(wfDir)) return;
    try {
      const realDir = fs.realpathSync(wfDir);
      if (allowedBase && !(realDir === allowedBase || realDir.startsWith(allowedBase + path.sep))) return;
      if (isSensitiveResolvedPath(realDir)) return;
      const entries = fs.readdirSync(realDir, { withFileTypes: true });
      for (const ent of entries) {
        if (collected.length >= 60) break;
        if (!ent || ent.name.startsWith('.') || !ent.name.endsWith('.md')) continue;
        if (SENSITIVE_MEDIA_FILE_RE.test(ent.name)) continue;
        const wfPath = path.join(realDir, ent.name);
        try {
          const realWf = fs.realpathSync(wfPath);
          if (!(realWf === realDir || realWf.startsWith(realDir + path.sep))) continue;
          if (isSensitiveResolvedPath(realWf, ent.name)) continue;
          if (!fs.statSync(realWf).isFile()) continue;
          const base = ent.name.replace(/\.md$/i, '');
          const meta = parseMarkdownFrontmatterMeta(realWf, base);
          pushEntry(base, meta.description, 'workflow', sourceLabel);
        } catch {}
      }
    } catch {}
  };

  for (const r of rootList) {
    let realRoot = '';
    try { realRoot = fs.realpathSync(r); } catch { continue; }
    if (SENSITIVE_MEDIA_DIR_RE.test(realRoot) || isSensitiveHostPath(realRoot, options)) continue;
    scanSkillsDir(path.join(realRoot, '.agents', 'skills'), realRoot, '项目技能');
    scanSkillsDir(path.join(realRoot, '.agent', 'skills'), realRoot, '项目技能');
    scanWorkflowsDir(path.join(realRoot, '.agents', 'workflows'), realRoot, '工作流');
    scanWorkflowsDir(path.join(realRoot, '.agent', 'workflows'), realRoot, '工作流');
  }
  if (homeDir) {
    let realHome = '';
    try { realHome = fs.realpathSync(homeDir); } catch {}
    if (realHome) {
      scanSkillsDir(path.join(realHome, '.agents', 'skills'), realHome, '全局技能');
      scanWorkflowsDir(path.join(realHome, '.agents', 'workflows'), realHome, '全局工作流');
    }
  }
  slashSkillsCache.key = cacheKey;
  slashSkillsCache.at = now;
  slashSkillsCache.items = collected;
  return collected;
}

function collectScopedWorkspaceFiles(scopedRoots = [], options = {}) {
  const rootList = Array.isArray(scopedRoots) ? scopedRoots.filter(Boolean) : [];
  if (!rootList.length) return [];
  const cacheKey = rootList.join('|');
  const now = Date.now();
  if (workspaceFilesCache.key === cacheKey && now - workspaceFilesCache.at < 10000) {
    return workspaceFilesCache.items;
  }
  const results = [];
  const MAX_FILES = 250;
  const MAX_DEPTH = 4;
  const multiRoot = rootList.length > 1;
  for (const rootDir of rootList) {
    if (results.length >= MAX_FILES) break;
    let realRoot = '';
    try {
      realRoot = fs.realpathSync(rootDir);
      if (!fs.statSync(realRoot).isDirectory()) continue;
      if (SENSITIVE_MEDIA_DIR_RE.test(realRoot) || isSensitiveHostPath(realRoot, options)) continue;
    } catch { continue; }
    const rootPrefix = multiRoot ? `${path.basename(realRoot)}/` : '';
    const walk = (dirPath, relDir, depth) => {
      if (results.length >= MAX_FILES || depth > MAX_DEPTH) return;
      let entries = [];
      try {
        entries = fs.readdirSync(dirPath, { withFileTypes: true });
      } catch { return; }
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const ent of entries) {
        if (results.length >= MAX_FILES) break;
        if (!ent || !ent.name || ent.name === '.' || ent.name === '..') continue;
        if (TREE_HIDDEN_NOISE_DIRS.has(ent.name)) continue;
        if (ent.name.startsWith('.') && ent.name !== '.agents' && ent.name !== '.agent' && ent.name !== '.cursorrules') continue;
        const fullPath = path.join(dirPath, ent.name);
        let realItem = '';
        let st = null;
        try {
          realItem = fs.realpathSync(fullPath);
          if (!(realItem === realRoot || realItem.startsWith(realRoot + path.sep))) continue;
          if (SENSITIVE_MEDIA_DIR_RE.test(realItem) || SENSITIVE_MEDIA_FILE_RE.test(ent.name) || SENSITIVE_MEDIA_FILE_RE.test(path.basename(realItem)) || isSensitiveHostPath(realItem, options)) continue;
          st = fs.statSync(realItem);
        } catch { continue; }
        const relPath = relDir ? `${relDir}/${ent.name}` : ent.name;
        if (st.isDirectory()) {
          walk(realItem, relPath, depth + 1);
        } else if (st.isFile()) {
          const lowerRel = relPath.toLowerCase();
          const lowerName = ent.name.toLowerCase();
          const isRule = COMPOSER_RULE_BASENAMES.has(lowerName)
            || /(?:^|\/)\.(?:agents|agent)\/rules\//i.test(lowerRel);
          results.push({
            relPath: rootPrefix + relPath,
            name: ent.name,
            isRule,
            rootName: path.basename(realRoot)
          });
        }
      }
    };
    walk(realRoot, '', 0);
  }
  workspaceFilesCache.key = cacheKey;
  workspaceFilesCache.at = now;
  workspaceFilesCache.items = results;
  return results;
}

function rankComposerQueryMatch(queryLower, primaryText, secondaryText = '') {
  if (!queryLower) return 1;
  const p = String(primaryText || '').toLowerCase();
  const s = String(secondaryText || '').toLowerCase();
  if (p === queryLower) return 100;
  if (p.startsWith(queryLower)) return 80;
  if (p.includes(queryLower)) return 50;
  if (s.includes(queryLower)) return 25;
  return 0;
}

function buildComposerCompletions(params = {}, options = {}) {
  const mode = String(params.mode || '').trim().toLowerCase() === 'mention' ? 'mention' : 'slash';
  const rawQ = String(params.q || '').trim().slice(0, 120);
  const qLower = rawQ.toLowerCase();
  const categoryRaw = String(params.category || 'all').trim().toLowerCase();
  const category = (categoryRaw === 'file' || categoryRaw === 'conversation' || categoryRaw === 'rule') ? categoryRaw : 'all';

  if (mode === 'slash') {
    const candidates = [];
    const seen = new Set();
    const addCandidate = (item) => {
      if (!item || !item.label) return;
      const key = String(item.label).toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      candidates.push(item);
    };
    BUILTIN_SLASH_COMMANDS.forEach(addCandidate);
    collectSlashSkillItems(options.scopedRoots || [], options).forEach(addCandidate);
    const quickList = Array.isArray(options.quickPrompts) ? options.quickPrompts : [];
    for (const qp of quickList) {
      const txt = String(qp?.text || '').trim();
      if (!txt.startsWith('/')) continue;
      const cmdTok = txt.split(/\s+/)[0];
      addCandidate({
        id: `qp-${cmdTok.slice(1)}`,
        label: cmdTok,
        insertText: txt.endsWith(' ') ? txt : `${txt} `,
        description: String(qp?.label || cmdTok).trim(),
        category: 'command',
        detail: '快捷口令'
      });
    }
    const ranked = [];
    for (const it of candidates) {
      const score = rankComposerQueryMatch(qLower, it.label.replace(/^\//, ''), `${it.description || ''} ${it.detail || ''}`);
      if (score <= 0) continue;
      ranked.push({ score, item: it });
    }
    ranked.sort((a, b) => (b.score - a.score) || a.item.label.localeCompare(b.item.label));
    return {
      ok: true,
      mode: 'slash',
      q: rawQ,
      items: ranked.slice(0, 30).map((r) => r.item)
    };
  }

  const candidates = [];
  const wantFiles = category === 'all' || category === 'file';
  const wantRules = category === 'all' || category === 'rule';
  const wantConvs = category === 'all' || category === 'conversation';

  if (wantFiles || wantRules) {
    const files = collectScopedWorkspaceFiles(options.scopedRoots || [], options);
    for (const f of files) {
      if (f.isRule && !wantRules) continue;
      if (!f.isRule && !wantFiles) continue;
      const cat = f.isRule ? 'rule' : 'file';
      const item = {
        id: `${cat}:${f.relPath}`,
        category: cat,
        label: f.name,
        description: f.relPath,
        insertText: `@${f.relPath} `,
        detail: f.isRule ? '规则/说明' : (f.rootName || '文件')
      };
      const score = rankComposerQueryMatch(qLower, f.name, f.relPath) + (f.isRule ? 5 : 0);
      if (score > 0) candidates.push({ score, item });
    }
  }

  if (wantConvs) {
    const convs = Array.isArray(options.conversations) ? options.conversations : [];
    for (const c of convs.slice(0, 50)) {
      if (!c || !c.id || c.archived || c.isSubagent || c.isSideQuestion) continue;
      const title = String(c.title || c.id.slice(0, 8)).trim();
      const proj = String(c.projectName || '').trim();
      const item = {
        id: `conv:${c.id}`,
        category: 'conversation',
        label: title,
        description: proj ? `${proj} · 历史对话` : '历史对话',
        insertText: `@${title} `,
        conversationId: c.id,
        detail: proj || '对话'
      };
      const score = rankComposerQueryMatch(qLower, title, proj);
      if (score > 0) candidates.push({ score, item });
    }
  }

  candidates.sort((a, b) => (b.score - a.score) || a.item.label.localeCompare(b.item.label));
  return {
    ok: true,
    mode: 'mention',
    category,
    q: rawQ,
    items: candidates.slice(0, 40).map((r) => r.item)
  };
}

const SAFE_INLINE_IMAGE_MIME_RE = /^image\/(?:png|jpeg|jpg|webp|gif)$/i;
const MAX_INLINE_IMAGE_DATA_URL_CHARS = 512 * 1024;

function buildSafeInlineImageDataUrl(rawData, rawMimeType = 'image/png') {
  const s = String(rawData || '').trim();
  if (!s) return '';
  if (/^data:/i.test(s)) {
    const m = s.match(/^data:([^;,\s]+);base64,([A-Za-z0-9+/=\s]+)$/i);
    if (!m) return '';
    const mime = m[1].toLowerCase();
    if (!SAFE_INLINE_IMAGE_MIME_RE.test(mime)) return '';
    const b64 = m[2].replace(/\s+/g, '');
    if (!b64 || b64.length > MAX_INLINE_IMAGE_DATA_URL_CHARS) return '';
    return `data:${mime};base64,${b64}`;
  }
  const mime = String(rawMimeType || 'image/png').trim().toLowerCase();
  if (!SAFE_INLINE_IMAGE_MIME_RE.test(mime)) return '';
  const b64 = s.replace(/\s+/g, '');
  if (!b64 || b64.length > MAX_INLINE_IMAGE_DATA_URL_CHARS || !/^[A-Za-z0-9+/=]+$/.test(b64)) return '';
  return `data:${mime};base64,${b64}`;
}

function extractTrajectoryUserAttachments(ui) {
  if (!ui || typeof ui !== 'object') return [];
  const attachments = [];
  const seen = new Set();
  const pushAtt = (att) => {
    const inlineSig = att.inlineUrl ? crypto.createHash('sha1').update(att.inlineUrl).digest('hex') : '';
    const key = `${att.kind}|${att.path || att.uri || inlineSig || att.name}`;
    if (seen.has(key)) return;
    seen.add(key);
    attachments.push(att);
  };
  if (Array.isArray(ui.media)) {
    for (const m of ui.media) {
      if (!m || typeof m !== 'object') continue;
      const rawUri = String(m.uri || m.fileUri || m.path || m.absoluteUri || '').trim();
      const localPath = normalizeLocalFileUriToPath(rawUri);
      const mimeType = String(m.mimeType || m.mime_type || 'image/png').trim();
      const rawInline = m.inlineData || m.inline_data || m.thumbnail || m.base64Data || m.base64_data || '';
      const inlineUrl = buildSafeInlineImageDataUrl(rawInline, mimeType);
      const isImg = Boolean(inlineUrl) || /^image\//i.test(mimeType) || /\.(?:png|jpe?g|webp|gif|bmp)$/i.test(localPath);
      const name = String(m.displayName || m.name || (localPath ? path.basename(localPath) : (isImg ? 'image.png' : 'attachment'))).trim();
      if (!localPath && !rawUri && !inlineUrl) continue;
      pushAtt({
        kind: isImg ? 'image' : 'file',
        name,
        mimeType,
        path: localPath,
        uri: rawUri,
        ...(inlineUrl ? { inlineUrl } : {})
      });
    }
  }
  if (Array.isArray(ui.images)) {
    for (const img of ui.images) {
      if (!img || typeof img !== 'object') continue;
      const rawUri = String(img.uri || img.fileUri || img.path || img.absoluteUri || '').trim();
      const localPath = normalizeLocalFileUriToPath(rawUri);
      const mimeType = String(img.mimeType || img.mime_type || 'image/png').trim();
      const rawInline = img.base64Data || img.base64_data || img.inlineData || img.inline_data || img.thumbnail || img.data || '';
      const inlineUrl = buildSafeInlineImageDataUrl(rawInline, mimeType);
      if (!localPath && !rawUri && !inlineUrl) continue;
      const name = String(img.displayName || img.name || (localPath ? path.basename(localPath) : 'image.png')).trim();
      pushAtt({
        kind: 'image',
        name,
        mimeType,
        path: localPath,
        uri: rawUri,
        ...(inlineUrl ? { inlineUrl } : {})
      });
    }
  }
  if (Array.isArray(ui.items)) {
    for (const it of ui.items) {
      const fileUri = String(it?.item?.file?.absoluteUri || '').trim();
      if (!fileUri) continue;
      const localPath = normalizeLocalFileUriToPath(fileUri);
      const name = localPath ? path.basename(localPath) : safeDecodeURIComponent(fileUri.split('/').pop() || fileUri);
      const isImg = /\.(?:png|jpe?g|webp|gif|bmp)$/i.test(name);
      pushAtt({
        kind: isImg ? 'image' : 'file',
        name,
        mimeType: isImg ? (SAFE_MEDIA_MIME_BY_EXT[path.extname(name).toLowerCase()] || 'image/png') : 'application/octet-stream',
        path: localPath,
        uri: fileUri
      });
    }
  }
  return attachments;
}

function stripDisplayMediaSuffixFromQueuedText(rawText, hasMedia = true) {
  const s = String(rawText || '');
  if (!hasMedia) return s;
  const trimmed = s.replace(/\r\n?/g, '\n').trim();
  if (/^(?:\[图片附件\]|\[图片\s*×\d+\])$/.test(trimmed)) return '';
  return s
    .replace(/\r\n?/g, '\n')
    .replace(/(?:\n+)?\[附带\s*\d+\s*张图片\]\s*$/g, '')
    .replace(/(?:\n+)?\[图片\s*×\d+\]\s*$/g, '')
    .trim();
}

function extractRawMediaEntriesFromUserInput(ui) {
  if (!ui || typeof ui !== 'object') return [];
  const entries = [];
  const seen = new Set();
  const pushRaw = (entry) => {
    const inlineHash = entry.inlineRaw
      ? crypto.createHash('sha256').update(entry.inlineRaw).digest('hex')
      : '';
    const identity = entry.localPath
      || entry.rawUri
      || (inlineHash ? `inline:${inlineHash}|${entry.name || ''}` : '')
      || (entry.hasThumbnailOnly ? `thumb:${entry.name || ''}` : (entry.name || ''));
    const key = `${entry.kind}|${identity}`;
    if (seen.has(key)) return;
    seen.add(key);
    entries.push({ ...entry, dedupKey: key });
  };
  const inspectMediaObj = (m, forceImage = false) => {
    if (!m || typeof m !== 'object') return;
    const rawUri = String(m.uri || m.fileUri || m.path || m.absoluteUri || '').trim();
    const localPath = normalizeLocalFileUriToPath(rawUri);
    const mimeType = String(m.mimeType || m.mime_type || 'image/png').trim() || 'image/png';
    const inlineRaw = String(m.inlineData || m.inline_data || m.base64Data || m.base64_data || m.data || '').trim();
    const hasThumbnailOnly = !inlineRaw && Boolean(String(m.thumbnail || '').trim());
    const isImage = forceImage || /^image\//i.test(mimeType) || /\.(?:png|jpe?g|webp|gif|bmp)$/i.test(localPath || String(m.displayName || m.name || ''));
    const name = String(m.displayName || m.name || (localPath ? path.basename(localPath) : (isImage ? 'image.png' : 'attachment'))).trim();
    if (!localPath && !rawUri && !inlineRaw && !hasThumbnailOnly) return;
    pushRaw({
      kind: isImage ? 'image' : 'file',
      name,
      mimeType,
      localPath,
      rawUri,
      inlineRaw,
      hasThumbnailOnly,
      isImage
    });
  };
  if (Array.isArray(ui.media)) {
    for (const m of ui.media) inspectMediaObj(m, false);
  }
  if (Array.isArray(ui.images)) {
    for (const img of ui.images) inspectMediaObj(img, true);
  }
  if (Array.isArray(ui.items)) {
    for (const it of ui.items) {
      const fileUri = String(it?.item?.file?.absoluteUri || '').trim();
      if (!fileUri) continue;
      const localPath = normalizeLocalFileUriToPath(fileUri);
      const name = localPath ? path.basename(localPath) : safeDecodeURIComponent(fileUri.split('/').pop() || fileUri);
      const ext = path.extname(name).toLowerCase();
      const isImage = /\.(?:png|jpe?g|webp|gif|bmp)$/i.test(name);
      const mimeType = SAFE_MEDIA_MIME_BY_EXT[ext] || (isImage ? 'image/png' : 'application/octet-stream');
      pushRaw({
        kind: isImage ? 'image' : 'file',
        name,
        mimeType,
        localPath,
        rawUri: fileUri,
        inlineRaw: '',
        hasThumbnailOnly: false,
        isImage
      });
    }
  }
  return entries;
}

function materializeQueuedAttachmentsForEdit(rawEntries, mediaOptions = {}) {
  const list = Array.isArray(rawEntries) ? rawEntries : [];
  if (!list.length) {
    return { ok: false, attachments: [], error: '未能获取排队消息的原始附件来源' };
  }
  const out = [];
  for (const item of list) {
    let resolvedBuf = null;
    let resolvedMime = String(item?.mimeType || 'image/png').split(';')[0].trim() || 'image/png';
    let resolvedName = String(item?.name || 'attachment').trim() || 'attachment';
    if (item?.localPath) {
      const checked = resolveSafeLocalMediaPath(item.localPath, mediaOptions);
      if (checked.ok) {
        try {
          resolvedBuf = fs.readFileSync(checked.realPath);
          resolvedName = checked.baseName || resolvedName;
          const cleanContentMime = String(checked.contentType || '').split(';')[0].trim();
          if (cleanContentMime && cleanContentMime !== 'application/octet-stream') {
            resolvedMime = cleanContentMime;
          }
        } catch {
          resolvedBuf = null;
        }
      }
    }
    if (!resolvedBuf && item?.inlineRaw) {
      const dataMatch = item.inlineRaw.match(/^data:([^;,\s]+);base64,([\s\S]+)$/i);
      const cleanB64 = (dataMatch ? dataMatch[2] : item.inlineRaw).replace(/\s+/g, '');
      if (cleanB64 && /^[A-Za-z0-9+/=]+$/.test(cleanB64)) {
        try {
          const decoded = Buffer.from(cleanB64, 'base64');
          const maxBytes = Number.isFinite(mediaOptions.maxBytes) ? mediaOptions.maxBytes : LOCAL_MEDIA_MAX_BYTES;
          if (decoded.length > 0 && decoded.length <= maxBytes) {
            resolvedBuf = decoded;
            if (dataMatch?.[1]) resolvedMime = dataMatch[1].toLowerCase();
          }
        } catch {}
      }
    }
    if (!resolvedBuf) {
      return {
        ok: false,
        attachments: [],
        error: item?.hasThumbnailOnly
          ? '排队媒体仅含缩略图且原始本地文件不可访问，已取消撤回以避免丢失原图'
          : '无法读取原始排队附件内容，已取消撤回以避免丢失附件'
      };
    }
    const isImage = Boolean(item?.isImage || /^image\//i.test(resolvedMime));
    const dataUrl = `data:${resolvedMime};base64,${resolvedBuf.toString('base64')}`;
    out.push({
      name: resolvedName,
      mimeType: resolvedMime,
      base64: dataUrl,
      size: resolvedBuf.length,
      isImage,
      previewUrl: isImage ? dataUrl : ''
    });
  }
  return { ok: true, attachments: out };
}

function formatTrajectoryUserInput(ui) {
  if (!ui || typeof ui !== 'object') return '';
  const pieces = [];
  if (Array.isArray(ui.items)) {
    for (const it of ui.items) {
      if (!it || typeof it !== 'object') continue;
      if (typeof it.text === 'string' && it.text) {
        pieces.push(it.text);
      } else if (it.item?.file?.absoluteUri) {
        const uri = String(it.item.file.absoluteUri);
        const base = safeDecodeURIComponent(uri.split('/').pop() || uri);
        pieces.push(`@${base}`);
      } else if (it.item?.directory?.absoluteUri) {
        const uri = String(it.item.directory.absoluteUri);
        const base = safeDecodeURIComponent(uri.replace(/\/+$/, '').split('/').pop() || uri);
        pieces.push(`@${base}`);
      } else if (it.item?.slashCommand?.info?.name) {
        pieces.push(`/${it.item.slashCommand.info.name}`);
      }
    }
  }
  let raw = pieces.join(' ').trim() || String(ui.userResponse || '').trim();
  const urMatch = raw.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i);
  if (urMatch) raw = urMatch[1];
  raw = raw
    .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, '')
    .replace(/<\/?USER_REQUEST>/gi, '')
    .trim();
  if (!raw || /^(?:<SYSTEM_MESSAGE>|<CONTEXT_SUMMARY>)/i.test(raw)) {
    raw = '';
  }
  if (!raw && Array.isArray(ui.media) && ui.media.length > 0) {
    raw = '[图片附件]';
  } else if (raw && Array.isArray(ui.media) && ui.media.length > 0) {
    raw += `\n[附带 ${ui.media.length} 张图片]`;
  }
  return raw;
}

function isQueuedTrajectoryUserStep(step) {
  if (!step || typeof step !== 'object') return false;
  if (step.hideFromUser === true || step.hide_from_user === true) return false;
  const type = String(step.type || '');
  if (type ? type !== 'CORTEX_STEP_TYPE_USER_INPUT' : !step.userInput) return false;
  const st = String(step.status || '').trim().toUpperCase();
  return st === 'CORTEX_STEP_STATUS_QUEUED'
    || step.queued === true
    || step.userInput?.queued === true
    || step.userInput?.isQueuedMessage === true
    || step.userInput?.is_queued_message === true
    || step.metadata?.queued === true;
}

function buildQueuedStepMediaSig(uiObj) {
  return extractRawMediaEntriesFromUserInput(uiObj)
    .map((e) => String(e?.dedupKey || e?.localPath || e?.rawUri || e?.name || '').trim())
    .filter(Boolean)
    .sort()
    .join('|');
}

function extractQueuedMessagesFromTrajectorySteps(steps, extraContainer = null, options = {}) {
  const baseOffset = Math.max(0, Number(options?.stepOffset) || 0);
  const queued = [];
  const seenKey = new Set();
  const pushQueued = (stepIndex, ui) => {
    const text = formatTrajectoryUserInput(ui);
    const atts = extractTrajectoryUserAttachments(ui);
    const mediaSig = buildQueuedStepMediaSig(ui);
    const images = atts
      .filter((a) => a.kind === 'image' && (a.inlineUrl || a.path))
      .map((a) => ({
        src: a.inlineUrl || `/api/media?path=${encodeURIComponent(a.path)}`,
        alt: a.name || (a.path ? path.basename(a.path) : '图片')
      }));
    if (!text && !images.length) return;
    const key = `${stepIndex}|${text}|${mediaSig}`;
    if (seenKey.has(key)) return;
    seenKey.add(key);
    queued.push({
      stepIndex,
      text,
      ...(images.length ? { images } : {}),
      ...(atts.length > 0 ? { hasMedia: true } : {}),
      ...(mediaSig ? { mediaSig } : {}),
      status: 'queued'
    });
  };
  if (Array.isArray(steps) && steps.length) {
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      if (!isQueuedTrajectoryUserStep(step)) continue;
      pushQueued(baseOffset + i, step.userInput);
    }
  }
  const extraList = Array.isArray(extraContainer?.queuedSteps)
    ? extraContainer.queuedSteps
    : (Array.isArray(extraContainer?.queued_steps) ? extraContainer.queued_steps : []);
  for (let j = 0; j < extraList.length; j++) {
    const qStep = extraList[j];
    if (!qStep || typeof qStep !== 'object') continue;
    if (qStep.hideFromUser === true || qStep.hide_from_user === true || qStep.systemMessage != null || qStep.system_message != null) continue;
    const qType = String(qStep.type || qStep.stepType || qStep.step_type || '').trim();
    if (qType && qType !== 'CORTEX_STEP_TYPE_USER_INPUT') continue;
    const ui = qStep.userInput || qStep.user_input || qStep;
    const idx = Number.isInteger(qStep.stepIndex) ? qStep.stepIndex : (Number.isInteger(qStep.step_index) ? qStep.step_index : (Array.isArray(steps) ? baseOffset + steps.length + j : baseOffset + j));
    pushQueued(idx, ui);
  }
  return queued;
}

function normalizeTrajectoryAskQuestionsList(rawQuestions) {
  if (!Array.isArray(rawQuestions)) return [];
  const out = [];
  for (const item of rawQuestions) {
    if (!item || typeof item !== 'object') continue;
    const question = String(item.question ?? item.Question ?? '').trim();
    if (!question) continue;
    const isMultiSelect = Boolean(item.isMultiSelect ?? item.is_multi_select ?? item.IsMultiSelect);
    const rawOpts = Array.isArray(item.options) ? item.options : (Array.isArray(item.Options) ? item.Options : []);
    const options = [];
    for (let idx = 0; idx < rawOpts.length; idx++) {
      const rawOpt = rawOpts[idx];
      if (typeof rawOpt === 'string') {
        const txt = rawOpt.trim();
        if (!txt) continue;
        options.push({ id: String(options.length + 1), text: txt });
      } else if (rawOpt && typeof rawOpt === 'object') {
        const oid = String(rawOpt.id ?? rawOpt.Id ?? (options.length + 1)).trim();
        const txt = String(rawOpt.text ?? rawOpt.Text ?? oid).trim();
        if (!txt) continue;
        options.push({ id: oid || String(options.length + 1), text: txt });
      }
    }
    const selectedIds = Array.isArray(item.selectedOptionIds)
      ? item.selectedOptionIds
      : (Array.isArray(item.selected_option_ids) ? item.selected_option_ids : []);
    const writeInResponse = String(item.writeInResponse ?? item.write_in_response ?? '').trim();
    const skipped = Boolean(item.skipped ?? item.Skipped);
    out.push({ question, isMultiSelect, options, selectedIds, writeInResponse, skipped });
  }
  return out;
}

function extractQuestionsFromTrajectoryStep(step) {
  if (!step || typeof step !== 'object') return [];
  const direct = normalizeTrajectoryAskQuestionsList(
    step.askQuestion?.questions ||
    step.ask_question?.questions ||
    step.userInteraction?.askQuestion?.questions ||
    step.userInteraction?.ask_question?.questions
  );
  if (direct.length) return direct;

  const req = step.requestedInteraction;
  if (req && typeof req === 'object') {
    const reqDirect = normalizeTrajectoryAskQuestionsList(req.askQuestion?.questions || req.ask_question?.questions);
    if (reqDirect.length) return reqDirect;
    if (req.interaction?.case === 'askQuestion') {
      const oneof = normalizeTrajectoryAskQuestionsList(req.interaction.value?.questions);
      if (oneof.length) return oneof;
    }
  }

  const tryParseQuestionsArg = (rawArgs) => {
    if (!rawArgs) return [];
    let obj = rawArgs;
    if (typeof obj === 'string') {
      try { obj = JSON.parse(obj); } catch { return []; }
    }
    if (!obj || typeof obj !== 'object') return [];
    const cand = obj.questions ?? obj.Questions ?? obj.Arguments ?? obj.ArgumentsJson;
    if (typeof cand === 'string') {
      try {
        const parsed = JSON.parse(cand);
        return normalizeTrajectoryAskQuestionsList(Array.isArray(parsed) ? parsed : parsed?.questions);
      } catch {
        return [];
      }
    }
    if (cand !== undefined && cand !== null) {
      return normalizeTrajectoryAskQuestionsList(Array.isArray(cand) ? cand : cand?.questions);
    }
    if (typeof obj.question === 'string' && obj.question.trim() && (Array.isArray(obj.options) || Array.isArray(obj.choices))) {
      return normalizeTrajectoryAskQuestionsList([obj]);
    }
    return [];
  };

  if (step.generic?.args) {
    const gq = tryParseQuestionsArg(step.generic.args);
    if (gq.length) return gq;
  }

  const tCall = step.metadata?.toolCall;
  const tName = String(tCall?.name || tCall?.toolName || '').trim();
  if (/^(?:default_api:)?ask_question$/i.test(tName)) {
    const tcQ = tryParseQuestionsArg(tCall.arguments || tCall.argumentsJson || tCall.args);
    if (tcQ.length) return tcQ;
  }

  const tcLists = [step.toolCalls, step.plannerResponse?.toolCalls];
  for (const list of tcLists) {
    if (!Array.isArray(list)) continue;
    for (const tc of list) {
      if (!tc || typeof tc !== 'object') continue;
      const name = String(tc.name || tc.toolName || '').trim();
      if (!/^(?:default_api:)?ask_question$/i.test(name)) continue;
      const parsed = tryParseQuestionsArg(tc.arguments || tc.argumentsJson || tc.args);
      if (parsed.length) return parsed;
    }
  }
  return [];
}

function extractPendingPromptsFromTrajectorySteps(steps, options = {}) {
  if (!Array.isArray(steps) || !steps.length) return [];
  const baseOffset = Math.max(0, Number(options?.stepOffset) || 0);
  for (let i = steps.length - 1; i >= 0; i--) {
    const st = steps[i];
    if (!st || typeof st !== 'object') continue;
    const stType = String(st.type || '').toUpperCase();
    const stStatus = String(st.status || '').toUpperCase();
    if ((st.userInput || stType.includes('USER_INPUT')) && !isQueuedTrajectoryUserStep(st) && !stStatus.includes('WAITING')) {
      break;
    }
    if (!stStatus.includes('WAITING')) continue;

    const completed = Array.isArray(st.completedInteractions) ? st.completedInteractions : [];
    const alreadyAnswered = completed.some((ci) => {
      const resp = ci?.response?.interaction || ci?.response;
      return Boolean(resp?.case === 'askQuestion' || resp?.askQuestion || resp?.ask_question);
    });
    if (alreadyAnswered) continue;

    const questions = extractQuestionsFromTrajectoryStep(st);
    if (!questions.length) continue;

    let qIdx = questions.findIndex((q) => !q.skipped && q.selectedIds.length === 0 && !q.writeInResponse);
    if (qIdx < 0) qIdx = 0;
    const q = questions[qIdx];
    const optLabels = q.options.map((o) => o.text);
    const stepIndex = Number.isInteger(st.metadata?.sourceTrajectoryStepInfo?.stepIndex)
      ? st.metadata.sourceTrajectoryStepInfo.stepIndex
      : (baseOffset + i);
    const totalQ = questions.length;
    const progressText = totalQ > 1 ? `${qIdx + 1}/${totalQ}` : '';
    const isLast = qIdx === totalQ - 1;
    const primaryLabel = isLast ? 'Submit' : 'Continue';
    const promptKey = `traj|ask|${stepIndex}|${qIdx}|${q.question}|${optLabels.join('\u001f')}`;

    return [{
      index: 0,
      id: promptKey,
      promptKey,
      source: 'trajectory',
      kind: 'choice',
      isPermission: false,
      progressText,
      questionIndex: qIdx,
      questionCount: totalQ,
      title: q.question.slice(0, 160),
      description: '',
      highRisk: false,
      riskText: '',
      multiSelect: Boolean(q.isMultiSelect),
      options: q.options.map((opt, idx) => ({
        index: idx,
        optionId: opt.id,
        label: opt.text.slice(0, 160),
        selected: false,
        kind: q.isMultiSelect ? 'checkbox' : 'radio'
      })),
      hasOtherInput: true,
      otherPlaceholder: '其他（输入自定义回答）',
      otherValue: '',
      actions: [
        { index: 0, label: 'Skip', kind: 'reject', disabled: false, isSkip: true, isPersistentAllow: false },
        { index: 1, label: primaryLabel, kind: 'primary', disabled: true, isSkip: false, isPersistentAllow: false }
      ],
      promptMatch: {
        title: q.question.slice(0, 160),
        optionLabels: optLabels.map((s) => s.slice(0, 160)),
        multiSelect: Boolean(q.isMultiSelect),
        questionIndex: qIdx,
        questionCount: totalQ
      }
    }];
  }
  return [];
}

function decodeProtoVarint(buf, offset) {
  let val = 0;
  let mult = 1;
  let pos = offset;
  while (pos < buf.length) {
    const b = buf[pos++];
    val += (b & 0x7f) * mult;
    if ((b & 0x80) === 0) return [val, pos];
    mult *= 128;
    if (pos - offset > 10) return null;
  }
  return null;
}

function parseProtoFields(buf) {
  if (!Buffer.isBuffer(buf) || !buf.length) return [];
  const fields = [];
  let pos = 0;
  while (pos < buf.length) {
    const tagRes = decodeProtoVarint(buf, pos);
    if (!tagRes) return null;
    const [tag, p1] = tagRes;
    const no = Math.floor(tag / 8);
    const wt = tag & 7;
    if (no <= 0) return null;
    pos = p1;
    if (wt === 0) {
      const valRes = decodeProtoVarint(buf, pos);
      if (!valRes) return null;
      fields.push({ no, wt, val: valRes[0] });
      pos = valRes[1];
    } else if (wt === 1) {
      if (pos + 8 > buf.length) return null;
      fields.push({ no, wt, val: buf.subarray(pos, pos + 8) });
      pos += 8;
    } else if (wt === 2) {
      const lenRes = decodeProtoVarint(buf, pos);
      if (!lenRes) return null;
      const [len, p2] = lenRes;
      if (len < 0 || !Number.isSafeInteger(len) || p2 + len > buf.length) return null;
      fields.push({ no, wt, val: buf.subarray(p2, p2 + len) });
      pos = p2 + len;
    } else if (wt === 5) {
      if (pos + 4 > buf.length) return null;
      fields.push({ no, wt, val: buf.subarray(pos, pos + 4) });
      pos += 4;
    } else {
      return null;
    }
  }
  return fields;
}

function decodePendingAgentStepPayload(rawStepPayload) {
  let buf = null;
  if (Buffer.isBuffer(rawStepPayload)) {
    buf = rawStepPayload;
  } else if (rawStepPayload instanceof Uint8Array) {
    buf = Buffer.from(rawStepPayload.buffer, rawStepPayload.byteOffset, rawStepPayload.byteLength);
  } else if (typeof rawStepPayload === 'string') {
    const clean = rawStepPayload.trim();
    if (!clean || !/^[A-Za-z0-9+/=_-]+$/.test(clean)) return null;
    const normalized = clean.replace(/-/g, '+').replace(/_/g, '/');
    buf = Buffer.from(normalized, 'base64');
  } else {
    return null;
  }
  if (!buf || !buf.length) return null;
  const stepFields = parseProtoFields(buf);
  if (!stepFields || !stepFields.length) return null;
  const userInputField = stepFields.find((f) => f.no === 19 && f.wt === 2);
  if (!userInputField) return { isUserInput: false, ui: null };
  const uiFields = parseProtoFields(userInputField.val);
  if (!uiFields) return { isUserInput: false, ui: null };
  const items = [];
  const media = [];
  let query = '';
  let userResponse = '';
  for (const f of uiFields) {
    if (f.wt !== 2) continue;
    if (f.no === 1 && !query) {
      query = f.val.toString('utf8');
    } else if (f.no === 2 && !userResponse) {
      userResponse = f.val.toString('utf8');
    } else if (f.no === 3) {
      const itemFields = parseProtoFields(f.val);
      const txtField = itemFields?.find((x) => x.no === 1 && x.wt === 2);
      if (txtField) {
        items.push({ text: txtField.val.toString('utf8') });
      }
    } else if (f.no === 9) {
      const mFields = parseProtoFields(f.val);
      if (!mFields) continue;
      const mimeType = mFields.find((x) => x.no === 1 && x.wt === 2)?.val.toString('utf8') || 'image/png';
      const inlineBuf = mFields.find((x) => x.no === 2 && x.wt === 2)?.val || null;
      const uri = mFields.find((x) => x.no === 5 && x.wt === 2)?.val.toString('utf8') || '';
      const thumbBuf = mFields.find((x) => x.no === 6 && x.wt === 2)?.val || null;
      const displayName = mFields.find((x) => x.no === 9 && x.wt === 2)?.val.toString('utf8') || '';
      media.push({
        mimeType,
        ...(inlineBuf?.length ? { inlineData: inlineBuf.toString('base64') } : {}),
        ...(uri ? { uri } : {}),
        ...(thumbBuf?.length ? { thumbnail: thumbBuf.toString('base64') } : {}),
        ...(displayName ? { displayName } : {})
      });
    }
  }
  if (!items.length && query) {
    items.push({ text: query });
  }
  return {
    isUserInput: true,
    ui: {
      items,
      ...(userResponse ? { userResponse } : {}),
      ...(media.length ? { media } : {})
    }
  };
}

function hasExplicitPendingAgentMessagesUpdate(stateUpdate) {
  if (!stateUpdate || typeof stateUpdate !== 'object') return false;
  const u = (stateUpdate.update && typeof stateUpdate.update === 'object') ? stateUpdate.update : null;
  const hasField = (obj) => Boolean(
    obj && (
      (obj.pendingAgentMessagesUpdate && typeof obj.pendingAgentMessagesUpdate === 'object') ||
      (obj.pending_agent_messages_update && typeof obj.pending_agent_messages_update === 'object') ||
      Array.isArray(obj.pendingAgentMessages) ||
      Array.isArray(obj.pending_agent_messages)
    )
  );
  return hasField(u) || hasField(stateUpdate);
}

function extractPendingAgentMessagesFromUpdate(stateUpdate, options = {}) {
  if (!stateUpdate || typeof stateUpdate !== 'object') return [];
  const rawList =
    stateUpdate?.update?.pendingAgentMessagesUpdate?.pendingAgentMessages ||
    stateUpdate?.update?.pendingAgentMessagesUpdate?.pending_agent_messages ||
    stateUpdate?.update?.pending_agent_messages_update?.pendingAgentMessages ||
    stateUpdate?.update?.pending_agent_messages_update?.pending_agent_messages ||
    stateUpdate?.pendingAgentMessagesUpdate?.pendingAgentMessages ||
    stateUpdate?.pending_agent_messages_update?.pending_agent_messages ||
    stateUpdate?.update?.pendingAgentMessages ||
    stateUpdate?.update?.pending_agent_messages ||
    stateUpdate?.pendingAgentMessages ||
    stateUpdate?.pending_agent_messages ||
    [];
  if (!Array.isArray(rawList) || !rawList.length) return [];

  const onRawRecord = typeof options?.onRawRecord === 'function' ? options.onRawRecord : null;
  const out = [];
  const seenIds = new Set();
  for (let i = 0; i < rawList.length; i++) {
    const msg = rawList[i];
    if (!msg || typeof msg !== 'object') continue;
    if (msg.hideFromUser === true || msg.hide_from_user === true) continue;
    const ds = msg.deliveryStrategy ?? msg.delivery_strategy;
    if (ds === 1 || ds === '1' || ds === 'NEXT_INVOCATION' || ds === 'MESSAGE_DELIVERY_STRATEGY_NEXT_INVOCATION') {
      continue;
    }
    // 拦截系统通知、工具或 sidecar 元数据标记的内部消息
    const sm = msg.sourceMetadata || msg.source_metadata || null;
    if (sm && typeof sm === 'object') {
      if (sm.hideFromConversationList === true || sm.hide_from_conversation_list === true) continue;
      const ck = String(sm.contentKind ?? sm.content_kind ?? '').trim().toUpperCase();
      if (ck === 'CONTENT_KIND_NOTICE' || ck === '2') continue;
      if (sm.tool != null || sm.sidecar != null) continue;
    }
    const messageId = String(msg.id || msg.messageId || msg.message_id || '').trim();
    const topType = String(msg.type || '').trim();
    if (topType.startsWith('CORTEX_STEP_TYPE_') && topType !== 'CORTEX_STEP_TYPE_USER_INPUT') {
      continue;
    }
    if (msg.payload && typeof msg.payload === 'object' && typeof msg.payload.case === 'string' && msg.payload.case !== 'stepPayload') {
      continue;
    }
    const rawStepPayload = msg.stepPayload ?? msg.step_payload ?? (msg.payload?.case === 'stepPayload' ? msg.payload.value : null);
    const hasStepObj = Boolean(msg.step && typeof msg.step === 'object' && !Array.isArray(msg.step));
    const hasDirectUi = Boolean((msg.userInput && typeof msg.userInput === 'object') || (msg.user_input && typeof msg.user_input === 'object'));
    const hasRawPayload = rawStepPayload != null && rawStepPayload !== '';
    // 纯 AgentMessage.content 内部文本通知（无 stepPayload/step/userInput）绝不当作用户排队消息
    if (!hasRawPayload && !hasStepObj && !hasDirectUi) {
      continue;
    }
    let ui = null;
    if (typeof rawStepPayload === 'string' || Buffer.isBuffer(rawStepPayload) || rawStepPayload instanceof Uint8Array) {
      const decoded = decodePendingAgentStepPayload(rawStepPayload);
      if (!decoded || decoded.isUserInput !== true || !decoded.ui) continue;
      ui = decoded.ui;
    }
    if (!ui) {
      const stepObj = (rawStepPayload && typeof rawStepPayload === 'object' && !Buffer.isBuffer(rawStepPayload) && !(rawStepPayload instanceof Uint8Array))
        ? rawStepPayload
        : (msg.step && typeof msg.step === 'object' ? msg.step : null);
      if (stepObj) {
        if (stepObj.hideFromUser === true || stepObj.hide_from_user === true) {
          continue;
        }
        const stType = String(stepObj.type || stepObj.stepType || stepObj.step_type || msg.stepType || msg.step_type || '').trim();
        if (stType && stType !== 'CORTEX_STEP_TYPE_USER_INPUT' && !/^user_?input$/i.test(stType)) {
          continue;
        }
        const stCase = String(stepObj.case || stepObj.stepCase || stepObj.step_case || stepObj.step?.case || '').trim();
        if (stCase && !/^user_?input$/i.test(stCase)) {
          continue;
        }
        const oneofUi = (stepObj.step?.case === 'userInput' || /^user_?input$/i.test(String(stepObj.step?.case || '')))
          ? stepObj.step?.value
          : null;
        const hasExplicitUserInput = Boolean(stepObj.userInput || stepObj.user_input || oneofUi || (Array.isArray(stepObj.items) && stepObj.items.length));
        const nonUserStepKeys = [
          'plannerResponse', 'planner_response', 'runCommand', 'run_command', 'commandStatus', 'command_status',
          'codeAction', 'code_action', 'checkpoint', 'viewFile', 'view_file', 'grepSearch', 'grep_search',
          'findByName', 'find_by_name', 'listDirectory', 'list_directory', 'notifyUser', 'notify_user',
          'taskBoundary', 'task_boundary', 'errorMessage', 'error_message', 'systemMessage', 'system_message'
        ];
        if (!hasExplicitUserInput && nonUserStepKeys.some((k) => stepObj[k] != null)) {
          continue;
        }
      }
      const stepOneofUi = (stepObj?.step?.case === 'userInput' || /^user_?input$/i.test(String(stepObj?.step?.case || '')))
        ? stepObj.step?.value
        : null;
      ui =
        msg.step?.userInput ||
        msg.step?.user_input ||
        stepOneofUi ||
        (rawStepPayload && typeof rawStepPayload === 'object' ? (rawStepPayload.userInput || rawStepPayload.user_input) : null) ||
        msg.userInput ||
        msg.user_input ||
        (stepObj && (Array.isArray(stepObj.items) || typeof stepObj.userResponse === 'string' || Array.isArray(stepObj.media)) ? stepObj : null);
      if (!ui || typeof ui !== 'object') continue;
    }
    let text = formatTrajectoryUserInput(ui);
    if (!text && !(Array.isArray(ui.items) && ui.items.length) && !ui.userResponse && typeof ui.text === 'string') {
      const uiTxt = ui.text.replace(/\r\n?/g, '\n').trim();
      if (uiTxt && !/^(?:<SYSTEM_MESSAGE>|<CONTEXT_SUMMARY>)/i.test(uiTxt)) {
        text = uiTxt;
      }
    }
    const atts = extractTrajectoryUserAttachments(ui);
    const images = atts
      .filter((a) => a.kind === 'image' && (a.inlineUrl || a.path))
      .map((a) => ({
        src: a.inlineUrl || `/api/media?path=${encodeURIComponent(a.path)}`,
        alt: a.name || (a.path ? path.basename(a.path) : '图片')
      }));
    if (!images.length && Array.isArray(ui?.media)) {
      for (const m of ui.media) {
        const inlineUrl = buildSafeInlineImageDataUrl(m?.inlineData || m?.thumbnail || m?.data || '', m?.mimeType || 'image/png');
        const p = normalizeLocalFileUriToPath(m?.uri || m?.url || '');
        if (inlineUrl || p) {
          images.push({
            src: inlineUrl || `/api/media?path=${encodeURIComponent(p)}`,
            alt: String(m?.displayName || m?.name || '图片')
          });
        }
      }
    }
    const hasMedia = images.length > 0 || (Array.isArray(ui?.media) && ui.media.length > 0) || atts.length > 0;
    if (!text && !images.length) continue;
    if (messageId) {
      if (seenIds.has(messageId)) continue;
      seenIds.add(messageId);
      if (onRawRecord) {
        try {
          onRawRecord({
            messageId,
            text,
            ui,
            hasMedia
          });
        } catch {}
      }
    }
    out.push({
      ...(messageId ? { id: messageId, messageId } : {}),
      stepIndex: -1,
      source: 'agent_state',
      text,
      ...(images.length ? { images } : {}),
      ...(hasMedia ? { hasMedia: true } : {}),
      status: 'queued'
    });
  }
  return out;
}

function isStepWaitingForUser(step) {
  if (!step || typeof step !== 'object') return false;
  const st = step.status;
  if (st === 9 || st === '9') return true;
  const s = String(st || '').trim().toUpperCase();
  return s === 'CORTEX_STEP_STATUS_WAITING';
}

function isReadableStopHookSystemStep(step) {
  if (!step || typeof step !== 'object') return false;
  const type = String(step.type || '');
  if (type && type !== 'CORTEX_STEP_TYPE_SYSTEM_MESSAGE') return false;
  const sysMsg = step.systemMessage;
  if (!sysMsg || typeof sysMsg !== 'object') return false;
  return /^\s*Stop hook blocked termination(?::|\b)/i.test(String(sysMsg.message || ''));
}

function normalizeAskQuestionOptions(rawOptions) {
  const list = Array.isArray(rawOptions) ? rawOptions : [];
  return list.map((opt, idx) => {
    if (opt && typeof opt === 'object') {
      const id = String(opt.id ?? (idx + 1)).trim() || String(idx + 1);
      const text = String(opt.text ?? opt.label ?? opt.value ?? '').trim();
      return {
        id,
        text,
        index: idx,
        label: text,
        recommended: /(?:\(|（)\s*(?:Recommended|推荐)\s*(?:\)|）)/i.test(text)
      };
    }
    const text = String(opt ?? '').trim();
    return {
      id: String(idx + 1),
      text,
      index: idx,
      label: text,
      recommended: /(?:\(|（)\s*(?:Recommended|推荐)\s*(?:\)|）)/i.test(text)
    };
  }).filter((o) => o.text);
}

function extractAskQuestionQuestions(step) {
  if (!step || typeof step !== 'object') return [];
  let rawQuestions = Array.isArray(step.askQuestion?.questions) ? step.askQuestion.questions : null;
  if ((!rawQuestions || !rawQuestions.length) && step.metadata?.toolCall) {
    const tc = step.metadata.toolCall;
    let args = tc.arguments && typeof tc.arguments === 'object' ? tc.arguments : null;
    if (!args && typeof tc.argumentsJson === 'string' && tc.argumentsJson.trim()) {
      try { args = JSON.parse(tc.argumentsJson); } catch {}
    }
    if (args && Array.isArray(args.questions)) {
      rawQuestions = args.questions;
    }
  }
  if (!Array.isArray(rawQuestions) || !rawQuestions.length) return [];
  return rawQuestions.map((q, qi) => {
    const questionText = String(q?.question || q?.prompt || q?.title || '').trim();
    const isMultiSelect = Boolean(q?.isMultiSelect || q?.is_multi_select || q?.multiSelect);
    const options = normalizeAskQuestionOptions(q?.options);
    return {
      index: qi,
      question: questionText,
      isMultiSelect,
      options
    };
  }).filter((q) => q.question || q.options.length > 0);
}

function extractAskQuestionCompletedResponses(step) {
  if (!step || typeof step !== 'object') return [];
  const completed = Array.isArray(step.completedInteractions) ? step.completedInteractions : [];
  for (let i = completed.length - 1; i >= 0; i--) {
    const resps = completed[i]?.response?.askQuestion?.responses || completed[i]?.askQuestion?.responses;
    if (Array.isArray(resps) && resps.length) return resps;
  }
  if (Array.isArray(step.askQuestion?.responses) && step.askQuestion.responses.length) {
    return step.askQuestion.responses;
  }
  return [];
}

function extractAskQuestionAnsweredSummary(step) {
  if (!step || typeof step !== 'object') return null;
  const st = String(step.status || '').trim().toUpperCase();
  if (
    isStepWaitingForUser(step) ||
    st === 'CORTEX_STEP_STATUS_RUNNING' ||
    st === 'CORTEX_STEP_STATUS_PENDING' ||
    st === 'CORTEX_STEP_STATUS_ERROR' ||
    st === 'CORTEX_STEP_STATUS_CANCELLED' ||
    st === 'CORTEX_STEP_STATUS_CANCELED'
  ) {
    return null;
  }
  const responses = extractAskQuestionCompletedResponses(step);
  if (!responses.length) return null;
  const questions = extractAskQuestionQuestions(step);
  const items = [];
  for (let i = 0; i < responses.length; i++) {
    const r = responses[i];
    if (!r || typeof r !== 'object') continue;
    const q = questions[i] || null;
    const qText = String(r.question || q?.question || '').trim();
    const opts = normalizeAskQuestionOptions(r.options?.length ? r.options : q?.options);
    const optById = new Map(opts.map((o) => [String(o.id), o.text]));
    const answers = [];
    const selIds = Array.isArray(r.selectedOptionIds) ? r.selectedOptionIds : [];
    for (const sid of selIds) {
      const key = String(sid ?? '').trim();
      if (!key) continue;
      const matched = optById.get(key) || opts[Number(key) - 1]?.text || key;
      if (matched && !answers.includes(matched)) answers.push(matched);
    }
    const writeIn = String(r.writeInResponse || '').trim();
    if (writeIn && !answers.includes(writeIn)) answers.push(writeIn);
    const skipped = Boolean(r.skipped);
    if (!answers.length && !skipped) continue;
    items.push({
      question: qText,
      answers,
      skipped
    });
  }
  if (!items.length) return null;
  const summaryLines = items.map((it) => {
    const ans = it.skipped ? '已跳过' : it.answers.join('、');
    return it.question ? `${it.question} → ${ans}` : ans;
  });
  return {
    items,
    text: summaryLines.join('\n')
  };
}

function parseValidRawStepIndex(raw) {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 0) return raw;
  if (typeof raw === 'string' && /^\d+$/.test(raw.trim())) return Number(raw.trim());
  return -1;
}

const SAFE_TRAJ_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;

function buildCascadeUserInteractionRequest(actionName, payload = {}, fallbackCascadeId = '') {
  const cascadeId = String(payload?.cascadeId || payload?.conversationId || fallbackCascadeId || '').trim();
  const trajectoryId = String(payload?.trajectoryId || '').trim();
  const stepIndex = parseValidRawStepIndex(payload?.stepIndex);
  if (!SAFE_TRAJ_ID_RE.test(cascadeId) || !SAFE_TRAJ_ID_RE.test(trajectoryId) || stepIndex < 0) {
    return null;
  }

  if (actionName === 'respond-prompt') {
    const rawAsk = payload?.askQuestionPayload || payload?.askQuestion || null;
    const rawResponses = Array.isArray(rawAsk?.responses) ? rawAsk.responses : [];
    const cancelled = Boolean(rawAsk?.cancelled ?? payload?.cancelled);
    const isSkipAction = String(payload?.actionType || '').toLowerCase() === 'skip'
      || /^skip$/i.test(String(payload?.actionLabel || '').trim());

    let responses = [];
    if (rawResponses.length > 0) {
      responses = rawResponses.map((r) => {
        const isMulti = Boolean(r?.isMultiSelect);
        const skipped = Boolean(r?.skipped);
        const options = Array.isArray(r?.options)
          ? r.options.map((o, oi) => ({
              id: String(o?.id ?? (oi + 1)),
              text: String(o?.text ?? o?.label ?? '')
            }))
          : [];
        if (skipped) {
          return {
            question: String(r?.question || ''),
            options,
            selectedOptionIds: [],
            writeInResponse: '',
            skipped: true
          };
        }
        let selectedOptionIds = Array.isArray(r?.selectedOptionIds)
          ? r.selectedOptionIds.map((x) => String(x || '').trim()).filter(Boolean)
          : [];
        let writeInResponse = String(r?.writeInResponse || '').trim();
        if (!isMulti && selectedOptionIds.length > 0) {
          selectedOptionIds = [selectedOptionIds[0]];
          writeInResponse = '';
        } else if (!isMulti && writeInResponse) {
          selectedOptionIds = [];
        }
        return {
          question: String(r?.question || ''),
          options,
          selectedOptionIds,
          writeInResponse,
          skipped: false
        };
      });
    } else if (Array.isArray(payload?.questions) && payload.questions.length > 0) {
      const selIdxSet = new Set(
        (Array.isArray(payload?.selectedIndices) ? payload.selectedIndices : [])
          .map((n) => Number(n))
          .filter((n) => Number.isInteger(n) && n >= 0)
      );
      const otherText = String(payload?.otherText || '').trim();
      responses = payload.questions.map((q, qi) => {
        const options = Array.isArray(q?.options)
          ? q.options.map((o, oi) => ({
              id: String(o?.id ?? (oi + 1)),
              text: String(o?.text ?? o?.label ?? '')
            }))
          : [];
        if (isSkipAction) {
          return {
            question: String(q?.question || ''),
            options,
            selectedOptionIds: [],
            writeInResponse: '',
            skipped: true
          };
        }
        const isMulti = Boolean(q?.isMultiSelect);
        let selectedOptionIds = qi === 0
          ? options.filter((_, oi) => selIdxSet.has(oi)).map((o) => o.id)
          : [];
        let writeInResponse = qi === 0 ? otherText : '';
        if (!isMulti && selectedOptionIds.length > 0) {
          selectedOptionIds = [selectedOptionIds[0]];
          writeInResponse = '';
        } else if (!isMulti && writeInResponse) {
          selectedOptionIds = [];
        }
        return {
          question: String(q?.question || ''),
          options,
          selectedOptionIds,
          writeInResponse,
          skipped: false
        };
      });
    }
    if (!responses.length && !cancelled) return null;
    return {
      cascadeId,
      interaction: {
        trajectoryId,
        stepIndex,
        askQuestion: {
          responses,
          cancelled
        }
      }
    };
  }

  if (actionName === 'click-approval') {
    const allow = typeof payload?.allow === 'boolean'
      ? payload.allow
      : (String(payload?.kind || '').toLowerCase() !== 'reject' && !/^(拒绝|reject|deny|cancel)/i.test(String(payload?.label || '').trim()));
    // K.PermissionScope = { UNSPECIFIED:0, ONCE:1, CONVERSATION:2, WORKSPACE:3, GLOBAL:4, PROJECT:5 }
    // 远程端仅允许 ONCE(1) / CONVERSATION(2) / WORKSPACE(3)，拒绝 GLOBAL/PROJECT/UNSPECIFIED 等永久提权
    const rawScope = (payload?.scope === undefined || payload?.scope === null || payload?.scope === '')
      ? 1
      : Number(payload.scope);
    if (!Number.isInteger(rawScope) || rawScope < 1 || rawScope > 3) {
      return null;
    }
    return {
      cascadeId,
      interaction: {
        trajectoryId,
        stepIndex,
        permission: {
          allow,
          scope: rawScope
        }
      }
    };
  }

  return null;
}

const TRAJ_HIGH_RISK_RULES = [
  /(?:^|[\s;|&`(])rm\s+(?:-[a-zA-Z]*[rRfF][a-zA-Z]*|--recursive|--force)\b/,
  /\bgit\s+reset\s+--hard\b/,
  /\bgit\s+clean\s+-[a-zA-Z]*f/,
  /\bgit\s+push\b/,
  /\bgit\s+(?:checkout\s+--|restore)\b/,
  /(?:^|[\s;|&`(])(?:sudo|mkfs(?:\.\w+)?)\b|\bdd\s+if=/,
  /(?:^|[\s;|&`(])(?:kill\s+-9|pkill|killall)\b/,
  /\bchmod\s+777\b|\bchown\s+-R\b/,
  /\b(?:DROP\s+(?:TABLE|DATABASE|SCHEMA)|TRUNCATE(?:\s+TABLE)?|DELETE\s+FROM)\b/i,
  /\bop\s+item\s+(?:delete|edit|create)\b/
];

function isTrajHighRiskCommand(cmdLine) {
  const s = String(cmdLine || '').trim();
  if (!s) return false;
  return TRAJ_HIGH_RISK_RULES.some((re) => re.test(s));
}

function extractInteractionsFromTrajectorySteps(steps, options = {}) {
  const list = Array.isArray(steps) ? steps : [];
  const defaultCascadeId = String(options.cascadeId || '').trim();
  const defaultTrajectoryId = String(options.trajectoryId || '').trim();
  const pendingPrompts = [];
  const pendingApprovals = [];
  let hasWaitingStep = false;

  for (let i = 0; i < list.length; i++) {
    const step = list[i];
    if (!step || typeof step !== 'object') continue;
    if (!isStepWaitingForUser(step)) continue;
    hasWaitingStep = true;
    const type = String(step.type || '').trim();
    const srcInfo = step.metadata?.sourceTrajectoryStepInfo || {};
    const stepCascadeId = String(srcInfo.cascadeId || defaultCascadeId || '').trim();
    const stepTrajectoryId = String(srcInfo.trajectoryId || defaultTrajectoryId || '').trim();
    const hasExplicitRawIdx = (srcInfo.stepIndex !== undefined) || (step.stepIndex !== undefined);
    const parsedSrcIdx = parseValidRawStepIndex(srcInfo.stepIndex);
    const parsedStepIdx = parsedSrcIdx >= 0 ? parsedSrcIdx : parseValidRawStepIndex(step.stepIndex);
    const hasReliableAbsoluteFallback = options.absoluteIndices !== false
      && (!hasExplicitRawIdx)
      && (options.stepOffset === undefined || (typeof options.stepOffset === 'number' && Number.isInteger(options.stepOffset) && options.stepOffset >= 0));
    const stepIndex = parsedStepIdx >= 0
      ? parsedStepIdx
      : (hasReliableAbsoluteFallback ? ((Number(options.stepOffset) || 0) + i) : null);

    if (type === 'CORTEX_STEP_TYPE_ASK_QUESTION' || step.askQuestion) {
      const questions = extractAskQuestionQuestions(step);
      if (questions.length > 0) {
        const firstQ = questions[0];
        const promptIdx = pendingPrompts.length;
        pendingPrompts.push({
          id: `traj-ask-${stepIndex}`,
          promptKey: `traj-ask:${stepTrajectoryId || stepCascadeId || 'local'}:${stepIndex}`,
          source: 'trajectory',
          interactionType: 'ask_question',
          cascadeId: stepCascadeId,
          trajectoryId: stepTrajectoryId,
          stepIndex,
          index: promptIdx,
          title: firstQ.question || (questions.length > 1 ? `需要你确认 (${questions.length} 题)` : '需要你的确认'),
          description: '',
          multiSelect: Boolean(firstQ.isMultiSelect),
          options: firstQ.options.map((o, oi) => ({
            index: oi,
            id: o.id,
            label: o.text,
            recommended: Boolean(o.recommended),
            selected: false
          })),
          questions: questions.map((q, qi) => ({
            index: qi,
            question: q.question,
            isMultiSelect: Boolean(q.isMultiSelect),
            options: q.options.map((o, oi) => ({
              index: oi,
              id: o.id,
              label: o.text,
              recommended: Boolean(o.recommended)
            }))
          })),
          hasOtherInput: true,
          otherPlaceholder: '其他（输入自定义回答）',
          otherValue: '',
          actions: [
            { index: 0, label: 'Skip', kind: 'secondary', actionType: 'skip' },
            { index: 1, label: 'Submit', kind: 'primary', actionType: 'submit' }
          ],
          highRisk: false,
          riskText: ''
        });
      }
      continue;
    }

    const rawReqInter = step.requestedInteraction;
    if (!rawReqInter || typeof rawReqInter !== 'object') continue;
    const reqInter = (rawReqInter.interaction && typeof rawReqInter.interaction === 'object')
      ? rawReqInter.interaction
      : rawReqInter;
    if (!reqInter.permission || typeof reqInter.permission !== 'object') continue;
    const interactionType = 'permission';
    const cmdLine = String(
      step.runCommand?.commandLine ||
      step.runCommand?.proposedCommandLine ||
      step.runCommand?.command ||
      reqInter.runCommand?.commandLine ||
      reqInter.permission?.commandLine ||
      reqInter.permission?.description ||
      reqInter.description ||
      ''
    ).trim();
    const toolName = String(step.metadata?.toolCall?.name || reqInter.permission?.toolName || '').trim();
    const contextText = cmdLine
      ? `待执行命令: ${cmdLine}`
      : (toolName ? `等待授权工具: ${toolName}` : '等待你的操作确认');
    const isHighRisk = isTrajHighRiskCommand(cmdLine);
    const baseIdx = pendingApprovals.length;
    pendingApprovals.push(
      {
        index: baseIdx,
        source: 'trajectory',
        interactionType,
        cascadeId: stepCascadeId,
        trajectoryId: stepTrajectoryId,
        stepIndex,
        allow: true,
        scope: 1,
        label: '允许执行',
        kind: 'approve',
        contextText,
        highRisk: isHighRisk,
        riskText: isHighRisk ? '🛡️ 检测到高危命令，请人工核对' : ''
      },
      {
        index: baseIdx + 1,
        source: 'trajectory',
        interactionType,
        cascadeId: stepCascadeId,
        trajectoryId: stepTrajectoryId,
        stepIndex,
        allow: false,
        scope: 1,
        label: '拒绝',
        kind: 'reject',
        contextText,
        highRisk: isHighRisk,
        riskText: isHighRisk ? '🛡️ 检测到高危命令，请人工核对' : ''
      }
    );
  }

  return { pendingPrompts, pendingApprovals, hasWaitingStep };
}

function isCollapsibleWorkStep(step) {
  if (!step || typeof step !== 'object') return false;
  const t = String(step.type || '').trim();
  if (!t) return false;
  if (
    t === 'CORTEX_STEP_TYPE_USER_INPUT' ||
    t === 'CORTEX_STEP_TYPE_PLANNER_RESPONSE' ||
    t === 'CORTEX_STEP_TYPE_SYSTEM_MESSAGE' ||
    t === 'CORTEX_STEP_TYPE_EPHEMERAL_MESSAGE' ||
    t === 'CORTEX_STEP_TYPE_ERROR_MESSAGE' ||
    t === 'CORTEX_STEP_TYPE_CHECKPOINT' ||
    t === 'CORTEX_STEP_TYPE_ASK_QUESTION' ||
    t === 'CORTEX_STEP_TYPE_CONVERSATION_HISTORY' ||
    t === 'CORTEX_STEP_TYPE_KNOWLEDGE_ARTIFACTS' ||
    t === 'CORTEX_STEP_TYPE_KI_INSERTION' ||
    t === 'CORTEX_STEP_TYPE_DIRECTORY_RULES'
  ) {
    return false;
  }
  return true;
}

// 按连续 executionId 分组（遇到非排队 USER_INPUT 断开）；组内存在工具工作步骤 [firstWork, lastWork] 时，
// 仅将夹在 firstWork..lastWork 之间的中间 Stop hook 系统步骤归入折叠工作区过滤，
// 保留全部有正文的 PLANNER_RESPONSE（避免官方折叠进 Worked for Xm 的有效回复正文在远程端丢失）。
function collectExecutionBodyStepIndices(steps) {
  const hidden = new Set();
  if (!Array.isArray(steps) || !steps.length) return hidden;
  let gStart = 0;
  while (gStart < steps.length) {
    const s0 = steps[gStart];
    const t0 = String(s0?.type || '');
    if (t0 === 'CORTEX_STEP_TYPE_USER_INPUT' && !isQueuedTrajectoryUserStep(s0)) {
      gStart += 1;
      continue;
    }
    const execId = String(s0?.metadata?.executionId || '').trim();
    let gEnd = gStart + 1;
    if (execId) {
      while (gEnd < steps.length) {
        const sg = steps[gEnd];
        const tg = String(sg?.type || '');
        if (tg === 'CORTEX_STEP_TYPE_USER_INPUT' && !isQueuedTrajectoryUserStep(sg)) break;
        if (String(sg?.metadata?.executionId || '').trim() !== execId) break;
        gEnd += 1;
      }
    }
    let firstWork = -1;
    let lastWork = -1;
    for (let k = gStart; k < gEnd; k++) {
      if (isCollapsibleWorkStep(steps[k])) {
        if (firstWork < 0) firstWork = k;
        lastWork = k;
      }
    }
    if (firstWork >= 0 && lastWork > firstWork) {
      for (let k = firstWork; k <= lastWork; k++) {
        hidden.add(k);
      }
    }
    gStart = gEnd;
  }
  return hidden;
}

function extractMessagesFromTrajectorySteps(steps, options = {}) {
  if (!Array.isArray(steps) || !steps.length) return [];
  const lazyHtml = Boolean(options?.lazyHtml);
  const bodyStepIndices = collectExecutionBodyStepIndices(steps);
  const baseOffset = Math.max(0, Number(options?.stepOffset) || 0);
  const endFlushTag = options?.endFlushTag !== undefined ? String(options.endFlushTag) : 'end';
  const messages = [];
  let turnThoughts = [];
  let turnAssistantIndices = [];

  const clearEarlierTurnThoughts = () => {
    for (const idx of turnAssistantIndices) {
      if (messages[idx]) {
        messages[idx].thoughtLabel = '';
        messages[idx].thoughtText = '';
        messages[idx].thoughts = [];
        messages[idx].thoughtCount = 0;
      }
    }
  };

  const flushPendingThoughtsOnly = (idxTag) => {
    if (!turnThoughts.length) {
      turnAssistantIndices = [];
      return;
    }
    const thoughts = turnThoughts.slice();
    if (turnAssistantIndices.length) {
      const lastIdx = turnAssistantIndices[turnAssistantIndices.length - 1];
      clearEarlierTurnThoughts();
      messages[lastIdx].thoughtLabel = '思考过程';
      messages[lastIdx].thoughtText = thoughts.join('\n\n');
      messages[lastIdx].thoughts = thoughts;
      messages[lastIdx].thoughtCount = thoughts.length;
    } else {
      messages.push({
        id: `t-think-${idxTag}`,
        role: 'assistant',
        text: '',
        html: '',
        thoughtLabel: '思考过程',
        thoughtText: thoughts.join('\n\n'),
        thoughts,
        thoughtCount: thoughts.length,
        highRisk: false,
        riskText: ''
      });
    }
    turnThoughts = [];
    turnAssistantIndices = [];
  };

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    if (!step || typeof step !== 'object') continue;
    const absIdx = baseOffset + i;
    const type = String(step.type || '');
    if (type === 'CORTEX_STEP_TYPE_USER_INPUT') {
      if (isQueuedTrajectoryUserStep(step)) continue;
      const userText = formatTrajectoryUserInput(step.userInput);
      const attachments = extractTrajectoryUserAttachments(step.userInput);
      if (!userText && !attachments.length) continue;
      flushPendingThoughtsOnly(absIdx);
      messages.push({
        id: `t-u-${absIdx}`,
        role: 'user',
        text: userText,
        ...(attachments.length ? { attachments } : {})
      });
      continue;
    }
    if (type === 'CORTEX_STEP_TYPE_CHECKPOINT' || /COMPACT|CONTEXT_SUMMARY/i.test(type) || step.checkpoint) {
      flushPendingThoughtsOnly(absIdx);
      const lastMsg = messages[messages.length - 1];
      if (!lastMsg || lastMsg.role !== 'system-notice' || lastMsg.noticeKind) {
        messages.push({
          id: `t-compact-${absIdx}`,
          role: 'system-notice',
          text: '✓ 上下文已完成压缩',
          html: ''
        });
      }
      continue;
    }
    if (type === 'CORTEX_STEP_TYPE_SYSTEM_MESSAGE') {
      if (!bodyStepIndices.has(i) && isReadableStopHookSystemStep(step)) {
        const sysText = String(step.systemMessage?.message || '').trim();
        messages.push({
          id: `t-sys-${i}`,
          role: 'system-notice',
          noticeKind: 'stop-hook',
          text: 'Stop hook blocked termination',
          detail: sysText,
          html: ''
        });
      }
      continue;
    }
    if (type === 'CORTEX_STEP_TYPE_ASK_QUESTION' || step.askQuestion) {
      if (!isStepWaitingForUser(step)) {
        const answered = extractAskQuestionAnsweredSummary(step);
        if (answered) {
          messages.push({
            id: `t-ask-done-${i}`,
            role: 'system-notice',
            noticeKind: 'ask-question-answered',
            text: answered.text,
            askAnswers: answered.items,
            html: ''
          });
        }
      }
      continue;
    }
    if (type === 'CORTEX_STEP_TYPE_PLANNER_RESPONSE') {
      if (String(step.status || '').trim() === 'CORTEX_STEP_STATUS_ERROR') continue;
      const pr = step.plannerResponse || {};
      const thought = String(pr.thinking || pr.thought || '').trim();
      if (thought) turnThoughts.push(thought);
      const replyRaw = String(pr.modifiedResponse ?? pr.response ?? '').trim();
      if (replyRaw) {
        clearEarlierTurnThoughts();
        const replyText = replyRaw;
        const thoughts = turnThoughts.slice();
        const thoughtText = thoughts.join('\n\n');
        messages.push({
          id: `t-a-${absIdx}`,
          role: 'assistant',
          text: replyText,
          html: lazyHtml ? null : renderSafeMarkdownToHtml(replyText),
          thoughtLabel: thoughtText ? '思考过程' : '',
          thoughtText,
          thoughts,
          thoughtCount: thoughts.length,
          highRisk: false,
          riskText: ''
        });
        turnAssistantIndices.push(messages.length - 1);
      }
    }
  }
  flushPendingThoughtsOnly(endFlushTag);
  return messages;
}

function parseStepTimestampMs(step, fallbackMs = 0) {
  const candidates = [
    step?.metadata?.createdAt,
    step?.metadata?.timestamp,
    step?.createdAt,
    step?.timestamp,
    step?.metadata?.updatedAt
  ];
  for (const raw of candidates) {
    if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
      return raw > 1e12 ? raw : raw * 1000;
    }
    if (typeof raw === 'string' && raw.trim()) {
      const ms = Date.parse(raw);
      if (Number.isFinite(ms) && ms > 0) return ms;
    }
  }
  return fallbackMs;
}

function parseToolCallArgsObj(call) {
  const raw = call?.args ?? call?.arguments ?? call?.argumentsJson;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw;
  if (typeof raw === 'string' && raw.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') return parsed;
    } catch {}
  }
  return {};
}

const EXPLICIT_TERMINAL_STEP_STATUSES = new Set([
  'CORTEX_STEP_STATUS_DONE',
  'CORTEX_STEP_STATUS_ERROR',
  'CORTEX_STEP_STATUS_CANCELLED',
  'CORTEX_STEP_STATUS_CANCELED'
]);
const EXPLICIT_ERROR_OR_CANCEL_STEP_STATUSES = new Set([
  'CORTEX_STEP_STATUS_ERROR',
  'CORTEX_STEP_STATUS_CANCELLED',
  'CORTEX_STEP_STATUS_CANCELED'
]);

function isTrackedBgStepConfirmedTerminal(targetStep, tracked, nowMs) {
  if (!targetStep || typeof targetStep !== 'object') return false;
  const stStatus = String(targetStep.status || '').trim();
  if (!stStatus) return false;
  if (tracked?.kind === 'timer') {
    if (EXPLICIT_ERROR_OR_CANCEL_STEP_STATUSES.has(stStatus)) return true;
    const expiresAtMs = Number(tracked?.expiresAtMs || 0);
    if (expiresAtMs > 0 && nowMs >= expiresAtMs && stStatus === 'CORTEX_STEP_STATUS_DONE') {
      return true;
    }
    return false;
  }
  return EXPLICIT_TERMINAL_STEP_STATUSES.has(stStatus);
}

function extractTaskIdsFromSystemMessageStep(step) {
  const ids = new Set();
  if (!step || step.type !== 'CORTEX_STEP_TYPE_SYSTEM_MESSAGE') return ids;
  const sm = step.systemMessage && typeof step.systemMessage === 'object' ? step.systemMessage : {};
  for (const raw of [sm.taskId, sm.scheduleId, sm.sender, step.metadata?.taskId]) {
    const v = String(raw || '').trim();
    if (v) ids.add(v);
  }
  const msg = String(sm.message || sm.text || sm.content || '');
  if (msg) {
    const patterns = [
      /(?:^|[\s[\](,;])sender=([^\s\]\),;"']+)/g,
      /Task id "([^"]+)"/g,
      /(?:^|[\s[\](,;])(?:taskId|task_id|scheduleId|schedule_id)=([^\s\]\),;"']+)/g
    ];
    for (const re of patterns) {
      let m;
      while ((m = re.exec(msg)) !== null) {
        const val = String(m[1] || '').trim();
        if (val) ids.add(val);
      }
    }
  }
  return ids;
}

function isSystemMessageForTask(step, taskId, promptText = '') {
  if (!step || step.type !== 'CORTEX_STEP_TYPE_SYSTEM_MESSAGE') return false;
  const sm = step.systemMessage && typeof step.systemMessage === 'object' ? step.systemMessage : {};
  const msg = String(sm.message || sm.text || sm.content || '');
  const foundIds = extractTaskIdsFromSystemMessageStep(step);
  const realTid = String(taskId || '').trim();
  const isSyntheticTid = !realTid || /^(?:sched|cmd|step)-/.test(realTid);
  if (!isSyntheticTid) {
    // 具备真实任务 ID 时仅做精确 ID 匹配，严禁前缀误匹配或回退 prompt 文本
    return foundIds.has(realTid);
  }
  // 缺失真实任务 ID 时，若消息已携带其他明确任务 ID 则直接排除；否则再走 prompt 兜底
  if (foundIds.size > 0) return false;
  const cleanPrompt = String(promptText || '').trim();
  if (cleanPrompt && msg && msg.includes(cleanPrompt) && /\[Message\]|timer|schedule|cron|triggered|fired|expired|completed/i.test(msg)) {
    return true;
  }
  return false;
}

function hasTerminalSignalForTaskInSteps(steps, taskId, promptText = '') {
  if (!Array.isArray(steps) || !steps.length) return false;
  const realTid = String(taskId || '').trim();
  for (const st of steps) {
    if (!st || typeof st !== 'object') continue;
    if (isSystemMessageForTask(st, realTid, promptText)) return true;
    const calls = [
      ...(Array.isArray(st.plannerResponse?.toolCalls) ? st.plannerResponse.toolCalls : []),
      ...(Array.isArray(st.toolCalls) ? st.toolCalls : [])
    ];
    for (const c of calls) {
      if (!c || typeof c !== 'object') continue;
      const name = String(c.name || c.toolName || '').trim().replace(/^default_api:/i, '').toLowerCase();
      const args = parseToolCallArgsObj(c);
      const resObj = (c.result && typeof c.result === 'object') ? c.result : {};
      if (name === 'manage_task') {
        const act = String(args.Action ?? args.action ?? '').trim().toLowerCase();
        const tid = String(args.TaskId ?? args.taskId ?? '').trim();
        if (act === 'kill' && realTid && tid === realTid) return true;
      } else if (name === 'command_status') {
        const tid = String(args.CommandId ?? args.commandId ?? args.TaskId ?? args.taskId ?? '').trim();
        const stStr = String(resObj.Status ?? resObj.status ?? '').trim().toUpperCase();
        if (realTid && tid === realTid && (stStr === 'DONE' || stStr === 'COMPLETED' || stStr === 'ERROR')) return true;
      }
    }
  }
  return false;
}

function extractSubagentsAndTasksFromSteps(steps, options = {}) {
  const nowMs = Number(options.nowMs) > 0 ? Number(options.nowMs) : Date.now();
  const stepOffset = Number.isInteger(Number(options.stepOffset)) && Number(options.stepOffset) >= 0
    ? Number(options.stepOffset)
    : 0;
  if (!Array.isArray(steps) || !steps.length) {
    return { subagentHints: [], backgroundTasks: [] };
  }
  const subagentHints = [];
  const tasksById = new Map();
  const toolCallIdToTaskKey = new Map();
  const taskList = [];
  let seq = 0;

  const replaceOrUpsertTask = (rec, linkedToolCallId = '') => {
    const key = String(rec.taskId || '').trim() || `step-${rec.stepIndex}-${seq++}`;
    const linkId = String(linkedToolCallId || '').trim();
    if (linkId && linkId !== key) {
      const oldKey = toolCallIdToTaskKey.get(linkId) || (tasksById.has(linkId) ? linkId : '');
      if (oldKey && oldKey !== key && tasksById.has(oldKey)) {
        const oldEntry = tasksById.get(oldKey);
        tasksById.delete(oldKey);
        if (tasksById.has(key)) {
          const existingTarget = tasksById.get(key);
          Object.assign(existingTarget, rec, { taskId: key, fromToolCall: false });
          const oldIdx = taskList.indexOf(oldEntry);
          if (oldIdx >= 0) taskList.splice(oldIdx, 1);
        } else {
          Object.assign(oldEntry, rec, { taskId: key, fromToolCall: false });
          tasksById.set(key, oldEntry);
        }
        toolCallIdToTaskKey.set(linkId, key);
        return;
      }
      toolCallIdToTaskKey.set(linkId, key);
    }
    const prev = tasksById.get(key);
    if (prev) {
      Object.assign(prev, rec, { taskId: key });
    } else {
      const entry = { ...rec, taskId: key };
      tasksById.set(key, entry);
      taskList.push(entry);
    }
  };

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    if (!step || typeof step !== 'object') continue;
    const absStepIndex = stepOffset + i;
    const type = String(step.type || '').trim();
    const stepStatus = String(step.status || '').trim();
    const isStepActive = stepStatus === 'CORTEX_STEP_STATUS_RUNNING' || stepStatus === 'CORTEX_STEP_STATUS_WAITING';
    const isStepError = stepStatus === 'CORTEX_STEP_STATUS_ERROR';
    const isStepCancelled = stepStatus === 'CORTEX_STEP_STATUS_CANCELLED' || stepStatus === 'CORTEX_STEP_STATUS_CANCELED';
    const startedAtMs = parseIsoTimestampMs(step.metadata?.startedAt) || parseStepTimestampMs(step, 0);

    // 1. 直接子代理/调度/命令步骤字段
    if (type === 'CORTEX_STEP_TYPE_SUBAGENT' || step.subagent) {
      const sa = step.subagent || {};
      const subCid = String(sa.conversationId || sa.cascadeId || sa.id || '').trim();
      subagentHints.push({
        id: subCid,
        role: String(sa.role || sa.typeName || '').trim(),
        typeName: String(sa.typeName || '').trim(),
        prompt: String(sa.prompt || '').trim().slice(0, 140),
        status: isStepActive ? 'running' : (isStepError ? 'error' : 'idle'),
        stepIndex: i,
        absStepIndex,
        updatedAt: startedAtMs || nowMs
      });
    }

    if (type === 'CORTEX_STEP_TYPE_SCHEDULE' || step.schedule) {
      const sc = step.schedule || {};
      const metaToolCall = step.metadata?.toolCall && typeof step.metadata.toolCall === 'object' ? step.metadata.toolCall : null;
      const metaArgs = metaToolCall ? parseToolCallArgsObj(metaToolCall) : {};
      const dur = Number(sc.durationSeconds || sc.DurationSeconds || metaArgs.DurationSeconds || metaArgs.durationSeconds || 0) || 0;
      const cronExpr = String(sc.cronExpression || sc.CronExpression || metaArgs.CronExpression || metaArgs.cronExpression || '').trim();
      const maxIter = Number(sc.maxIterations || sc.MaxIterations || metaArgs.MaxIterations || metaArgs.maxIterations || 0) || 0;
      const isDaemonSched = Boolean(sc.isDaemon || sc.IsDaemon || metaArgs.IsDaemon || metaArgs.isDaemon);
      const promptTxt = String(sc.prompt || sc.Prompt || metaArgs.Prompt || metaArgs.prompt || '').trim();
      const expiresAtMs = (dur > 0 && startedAtMs > 0) ? (startedAtMs + dur * 1000) : 0;
      const td = step.taskDetails && typeof step.taskDetails === 'object' ? step.taskDetails : null;
      const tid = String(td?.id || sc.taskId || sc.id || step.metadata?.taskId || metaToolCall?.id || `sched-${absStepIndex}`).trim();
      const hasLinkedTerminalWakeup = steps.slice(i + 1).some((s) => isSystemMessageForTask(s, tid, promptTxt));
      const isDoneByTime = Boolean(!cronExpr && expiresAtMs > 0 && nowMs >= expiresAtMs && !isStepActive);
      const kind = cronExpr ? 'cron' : 'timer';
      const isRunningSched = !isStepError && !isStepCancelled && !isDoneByTime && !hasLinkedTerminalWakeup && Boolean(
        isStepActive || cronExpr || (expiresAtMs > nowMs)
      );
      const blockingBackground = Boolean(
        kind === 'timer' &&
        !isDaemonSched &&
        !isStepError &&
        !isStepCancelled &&
        !hasLinkedTerminalWakeup &&
        (isStepActive || (expiresAtMs > nowMs))
      );
      replaceOrUpsertTask({
        taskId: tid,
        kind,
        title: String(td?.title || promptTxt || (cronExpr ? `周期调度 ${cronExpr}` : `定时任务 ${dur}s`)).trim().slice(0, 100),
        prompt: promptTxt.slice(0, 200),
        durationSeconds: dur,
        cronExpression: cronExpr,
        maxIterations: maxIter,
        isDaemon: isDaemonSched,
        blockingBackground,
        startedAtMs,
        expiresAtMs,
        status: isStepError ? 'error' : (isStepCancelled ? 'killed' : (isRunningSched ? 'running' : 'done')),
        stepIndex: i,
        absStepIndex
      }, String(metaToolCall?.id || '').trim());
    }

    if (type === 'CORTEX_STEP_TYPE_RUN_COMMAND' || step.runCommand) {
      const rc = step.runCommand || {};
      const td = step.taskDetails && typeof step.taskDetails === 'object' ? step.taskDetails : null;
      const metaToolCall = step.metadata?.toolCall && typeof step.metadata.toolCall === 'object' ? step.metadata.toolCall : null;
      const metaArgs = metaToolCall ? parseToolCallArgsObj(metaToolCall) : {};
      const cmd = String(rc.command || rc.CommandLine || rc.commandLine || metaArgs.CommandLine || metaArgs.command || '').trim();
      const summary = String(td?.title || rc.toolSummary || rc.summary || metaArgs.toolSummary || metaArgs.summary || cmd).trim().slice(0, 100);
      const isDaemon = Boolean(rc.isDaemon || rc.IsDaemon || metaArgs.IsDaemon || metaArgs.isDaemon);
      const notifyTimeout = Number(
        rc.notificationTimeoutSeconds || rc.NotificationTimeoutSeconds ||
        metaArgs.NotificationTimeoutSeconds || metaArgs.notificationTimeoutSeconds || 0
      ) || 0;
      const cmdId = String(td?.id || rc.commandId || rc.taskId || step.metadata?.taskId || metaToolCall?.id || '').trim();
      const movedToBackgroundAt = String(td?.movedToBackgroundAt || '').trim();
      const looksBackground = Boolean(isDaemon || isStepActive || movedToBackgroundAt || td?.id || notifyTimeout > 0 || (cmdId && !stepStatus));
      if (looksBackground && (cmd || summary)) {
        const expiresAtMs = (!isDaemon && notifyTimeout > 0 && startedAtMs > 0) ? (startedAtMs + notifyTimeout * 1000) : 0;
        const blockingBackground = Boolean(!isDaemon && isStepActive);
        replaceOrUpsertTask({
          taskId: cmdId || `cmd-${absStepIndex}`,
          kind: isDaemon ? 'daemon' : 'command',
          title: summary || '后台命令',
          command: cmd.slice(0, 200),
          durationSeconds: notifyTimeout,
          cronExpression: '',
          isDaemon,
          movedToBackgroundAt,
          blockingBackground,
          startedAtMs,
          expiresAtMs,
          status: isStepError ? 'error' : (isStepCancelled ? 'killed' : ((isStepActive || isDaemon) ? 'running' : 'done')),
          stepIndex: i,
          absStepIndex
        }, String(metaToolCall?.id || '').trim());
      }
    }

    // 2. plannerResponse.toolCalls / step.toolCalls 内的 invoke_subagent / schedule / run_command / manage_task
    const toolCalls = [
      ...(Array.isArray(step.plannerResponse?.toolCalls) ? step.plannerResponse.toolCalls : []),
      ...(Array.isArray(step.toolCalls) ? step.toolCalls : [])
    ];
    for (const call of toolCalls) {
      if (!call || typeof call !== 'object') continue;
      const rawName = String(call.name || call.toolName || '').trim();
      const toolName = rawName.replace(/^default_api:/i, '').toLowerCase();
      const args = parseToolCallArgsObj(call);
      const resObj = (call.result && typeof call.result === 'object') ? call.result : {};
      const callTid = String(call.taskId || resObj.taskId || resObj.TaskId || call.id || '').trim();

      if (toolName === 'invoke_subagent') {
        const subCid = String(resObj.conversationId || resObj.id || args.conversationId || '').trim();
        subagentHints.push({
          id: subCid,
          role: String(args.Role || args.role || args.TypeName || args.typeName || '').trim(),
          typeName: String(args.TypeName || args.typeName || '').trim(),
          prompt: String(args.Prompt || args.prompt || '').trim().slice(0, 140),
          status: isStepActive ? 'running' : (isStepError ? 'error' : 'idle'),
          stepIndex: i,
          absStepIndex,
          updatedAt: startedAtMs || nowMs
        });
      } else if (toolName === 'schedule') {
        if (callTid && toolCallIdToTaskKey.has(callTid)) continue;
        const dur = Number(args.DurationSeconds ?? args.durationSeconds ?? 0) || 0;
        const cronExpr = String(args.CronExpression ?? args.cronExpression ?? '').trim();
        const maxIter = Number(args.MaxIterations ?? args.maxIterations ?? 0) || 0;
        const isDaemonCron = Boolean(args.IsDaemon ?? args.isDaemon);
        const promptTxt = String(args.Prompt ?? args.prompt ?? '').trim();
        const expiresAtMs = (dur > 0 && startedAtMs > 0) ? (startedAtMs + dur * 1000) : 0;
        const taskKey = callTid || `sched-${absStepIndex}-${seq++}`;
        const hasLinkedTerminalWakeup = steps.slice(i + 1).some((s) => isSystemMessageForTask(s, taskKey, promptTxt));
        const isDoneByTime = Boolean(!cronExpr && expiresAtMs > 0 && nowMs >= expiresAtMs && !isStepActive);
        const kind = cronExpr ? 'cron' : 'timer';
        const isRunningSched = !isStepError && !isDoneByTime && !hasLinkedTerminalWakeup && Boolean(
          isStepActive || cronExpr || (expiresAtMs > nowMs)
        );
        replaceOrUpsertTask({
          taskId: taskKey,
          kind,
          title: promptTxt ? promptTxt.slice(0, 100) : (cronExpr ? `周期调度 ${cronExpr}` : `定时任务 ${dur}s`),
          prompt: promptTxt.slice(0, 200),
          durationSeconds: dur,
          cronExpression: cronExpr,
          maxIterations: maxIter,
          isDaemon: isDaemonCron,
          blockingBackground: Boolean(kind === 'timer' && !isDaemonCron && !isStepError && !hasLinkedTerminalWakeup && expiresAtMs > nowMs),
          fromToolCall: true,
          startedAtMs,
          expiresAtMs,
          status: isStepError ? 'error' : (isRunningSched ? 'running' : 'done'),
          stepIndex: i,
          absStepIndex
        });
        if (callTid) toolCallIdToTaskKey.set(callTid, taskKey);
      } else if (toolName === 'run_command') {
        if (callTid && toolCallIdToTaskKey.has(callTid)) continue;
        const cmd = String(args.CommandLine ?? args.command ?? '').trim();
        const summary = String(args.toolSummary ?? args.summary ?? cmd).trim().slice(0, 100);
        const isDaemon = Boolean(args.IsDaemon ?? args.isDaemon);
        const notifyTimeout = Number(args.NotificationTimeoutSeconds ?? args.notificationTimeoutSeconds ?? 0) || 0;
        if (isDaemon || notifyTimeout > 0) {
          const expiresAtMs = (!isDaemon && notifyTimeout > 0 && startedAtMs > 0) ? (startedAtMs + notifyTimeout * 1000) : 0;
          const taskKey = callTid || `cmd-${absStepIndex}-${seq++}`;
          replaceOrUpsertTask({
            taskId: taskKey,
            kind: isDaemon ? 'daemon' : 'command',
            title: summary || '后台命令',
            command: cmd.slice(0, 200),
            durationSeconds: notifyTimeout,
            cronExpression: '',
            isDaemon,
            blockingBackground: false,
            fromToolCall: true,
            startedAtMs,
            expiresAtMs,
            status: isStepError ? 'error' : (isDaemon ? 'running' : 'done'),
            stepIndex: i,
            absStepIndex
          });
          if (callTid) toolCallIdToTaskKey.set(callTid, taskKey);
        }
      } else if (toolName === 'manage_task') {
        const act = String(args.Action ?? args.action ?? '').trim().toLowerCase();
        const targetTid = String(args.TaskId ?? args.taskId ?? '').trim();
        const resolvedKey = toolCallIdToTaskKey.get(targetTid) || targetTid;
        if (act === 'kill' && resolvedKey && tasksById.has(resolvedKey)) {
          const killedTask = tasksById.get(resolvedKey);
          killedTask.status = 'killed';
          killedTask.blockingBackground = false;
        }
      } else if (toolName === 'command_status') {
        const targetTid = String(args.CommandId ?? args.commandId ?? args.TaskId ?? args.taskId ?? '').trim();
        const resolvedKey = toolCallIdToTaskKey.get(targetTid) || targetTid;
        const stStr = String(resObj.Status ?? resObj.status ?? '').trim().toUpperCase();
        if (resolvedKey && tasksById.has(resolvedKey) && (stStr === 'DONE' || stStr === 'COMPLETED' || stStr === 'ERROR')) {
          const doneTask = tasksById.get(resolvedKey);
          doneTask.status = stStr === 'ERROR' ? 'error' : 'done';
          doneTask.blockingBackground = false;
        }
      }
    }
  }

  taskList.sort((a, b) => {
    const ar = a.status === 'running' ? 0 : 1;
    const br = b.status === 'running' ? 0 : 1;
    if (ar !== br) return ar - br;
    return (Number(b.startedAtMs) || 0) - (Number(a.startedAtMs) || 0) || (b.stepIndex - a.stepIndex);
  });

  return {
    subagentHints: subagentHints.slice(0, 30),
    backgroundTasks: taskList.slice(0, 30)
  };
}

function inspectTrajectoryTailActivity(steps, options = {}) {
  const result = {
    hasWaitingStep: false,
    hasActiveBgTask: false,
    activeBgTaskTitle: '',
    activeBgTasks: [],
    hasRecentSubagentHandoff: false,
    isPostHookRunning: false,
    pendingPostHookCheck: false
  };
  if (!Array.isArray(steps) || !steps.length) return result;

  const nowMs = Number(options.nowMs) > 0 ? Number(options.nowMs) : Date.now();
  const postHookDelayMs = Number(options.postHookDelayMs) >= 0 ? Number(options.postHookDelayMs) : 2000;
  const stepOffset = Number.isInteger(Number(options.stepOffset)) && Number(options.stepOffset) >= 0
    ? Number(options.stepOffset)
    : 0;
  const trajStatus = String(options.trajStatus || '').trim();

  result.hasWaitingStep = steps.some((st) => isStepWaitingForUser(st));

  const extracted = extractSubagentsAndTasksFromSteps(steps, { nowMs, stepOffset });
  const activeBgList = (extracted.backgroundTasks || []).filter(
    (t) => t && t.status === 'running' && t.blockingBackground === true && !t.isDaemon && t.kind !== 'cron'
  );
  if (activeBgList.length > 0) {
    result.hasActiveBgTask = true;
    result.activeBgTaskTitle = String(activeBgList[0].title || '').trim().slice(0, 100);
    result.activeBgTasks = activeBgList.map((t) => ({
      taskId: String(t.taskId || '').trim(),
      title: String(t.title || '').trim().slice(0, 100),
      prompt: String(t.prompt || '').trim().slice(0, 200),
      kind: String(t.kind || 'command'),
      absStepIndex: Number.isInteger(Number(t.absStepIndex)) ? Number(t.absStepIndex) : (stepOffset + Number(t.stepIndex || 0)),
      expiresAtMs: Number(t.expiresAtMs || 0)
    }));
  }

  let boundaryIdx = -1;
  for (let i = steps.length - 1; i >= 0; i--) {
    const t = String(steps[i]?.type || '').trim();
    if (t === 'CORTEX_STEP_TYPE_USER_INPUT' || t === 'CORTEX_STEP_TYPE_SYSTEM_MESSAGE') {
      boundaryIdx = i;
      break;
    }
  }
  for (let i = boundaryIdx + 1; i < steps.length; i++) {
    const st = steps[i];
    if (!st || typeof st !== 'object') continue;
    const calls = [
      ...(Array.isArray(st.plannerResponse?.toolCalls) ? st.plannerResponse.toolCalls : []),
      ...(Array.isArray(st.toolCalls) ? st.toolCalls : [])
    ];
    for (const c of calls) {
      const name = String(c?.name || c?.toolName || '').trim().replace(/^default_api:/i, '').toLowerCase();
      if (name === 'invoke_subagent' || name === 'send_message') {
        result.hasRecentSubagentHandoff = true;
        break;
      }
    }
    if (result.hasRecentSubagentHandoff) break;
  }

  if (trajStatus === 'CASCADE_RUN_STATUS_RUNNING' && !result.hasWaitingStep) {
    const hasAnyActiveStep = steps.some((st) => {
      const s = String(st?.status || '').trim();
      return /RUNNING|GENERATING|PENDING|WAITING/i.test(s);
    });
    if (!hasAnyActiveStep) {
      const last = steps[steps.length - 1];
      const lastType = String(last?.type || '').trim();
      const lastStatus = String(last?.status || '').trim();
      const lastCalls = Array.isArray(last?.plannerResponse?.toolCalls) ? last.plannerResponse.toolCalls : [];
      if (lastType === 'CORTEX_STEP_TYPE_PLANNER_RESPONSE' && lastStatus === 'CORTEX_STEP_STATUS_DONE' && lastCalls.length === 0) {
        const doneMs = parseIsoTimestampMs(last?.metadata?.completedAt) || parseStepTimestampMs(last, 0);
        if (doneMs > 0) {
          const elapsed = nowMs - doneMs;
          if (elapsed >= postHookDelayMs) {
            result.isPostHookRunning = true;
          } else {
            result.pendingPostHookCheck = true;
          }
        }
      }
    }
  }

  return result;
}

function mergeSubagentsWithHints(catalogSubagents = [], hints = []) {
  const base = Array.isArray(catalogSubagents) ? catalogSubagents.map((s) => ({ ...s })) : [];
  const byId = new Map(base.filter((s) => s && s.id).map((s) => [s.id, s]));
  const hintList = Array.isArray(hints) ? hints : [];
  for (const h of hintList) {
    if (!h) continue;
    if (h.id && byId.has(h.id)) {
      const target = byId.get(h.id);
      if (h.role && !target.role) target.role = h.role;
      if (h.prompt && !target.prompt) target.prompt = h.prompt;
      continue;
    }
    if (h.role) {
      const match = base.find((s) => s && !s.prompt && (s.role === h.role || (s.title && s.title.includes(h.role))));
      if (match) {
        match.prompt = h.prompt || '';
        if (!match.role) match.role = h.role;
      }
    }
  }
  return base;
}

function ensureMessagesHtmlRendered(msgs, sourceList = null) {
  if (!Array.isArray(msgs)) return [];
  let srcById = null;
  for (const m of msgs) {
    if (!m || m.role !== 'assistant' || m.html !== null) continue;
    m.html = m.text ? renderSafeMarkdownToHtml(m.text) : '';
    if (Array.isArray(sourceList) && m.id) {
      if (!srcById) {
        srcById = new Map();
        for (const tm of sourceList) {
          if (tm && tm.id) srcById.set(tm.id, tm);
        }
      }
      const src = srcById.get(m.id);
      if (src && src.text === m.text) src.html = m.html;
    }
  }
  return msgs;
}

function normMsgPrefix(text) {
  return String(text || '').replace(/\s+/g, ' ').trim().slice(0, 80);
}

function stripTablePipesAndDelims(text, frozen, sentinel) {
  const TABLE_DELIM_RE = /^[ \t]*\|?(?:[ \t]*:?-{3,}:?[ \t]*\|)+[ \t]*:?-{3,}:?[ \t]*\|?[ \t]*$/;
  const SINGLE_COL_TABLE_DELIM_RE = /^[ \t]*\|[ \t]*:?-{3,}:?[ \t]*\|[ \t]*$/;
  const lines = String(text || '').split('\n');
  const isDelim = new Array(lines.length).fill(false);
  const isTableRow = new Array(lines.length).fill(false);

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!TABLE_DELIM_RE.test(line) && !SINGLE_COL_TABLE_DELIM_RE.test(line)) continue;
    if (!lines[i - 1].includes('|')) continue;
    isDelim[i] = true;
    isTableRow[i - 1] = true;
    for (let j = i + 1; j < lines.length; j++) {
      const row = lines[j];
      if (!row.trim() || !row.includes('|')) break;
      isTableRow[j] = true;
    }
  }

  const placeholderRe = (Array.isArray(frozen) && sentinel)
    ? new RegExp(`${sentinel}(\\d+)${sentinel}`, 'g')
    : null;

  for (let i = 0; i < lines.length; i++) {
    if (isDelim[i]) {
      lines[i] = '';
    } else if (isTableRow[i]) {
      lines[i] = lines[i].replace(/\|/g, ' ');
      if (placeholderRe) {
        lines[i].replace(placeholderRe, (_m, idxStr) => {
          const idx = Number(idxStr);
          if (typeof frozen[idx] === 'string') {
            frozen[idx] = frozen[idx].replace(/\\\|/g, '|');
          }
          return '';
        });
      }
    }
  }
  return lines.join('\n');
}

function normPlainMatchText(text) {
  let s = String(text || '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u200b-\u200d\ufeff]/g, '');
  if (!s.trim()) return '';

  let sentinel = '\u0000';
  while (s.includes(sentinel)) sentinel += '\u0001';
  const frozen = [];
  const freeze = (val) => {
    const idx = frozen.length;
    frozen.push(String(val));
    return `${sentinel}${idx}${sentinel}`;
  };

  // 1. 冻结围栏代码块正文（支持流式未闭合围栏），避免内部被后续 Markdown 正则破坏
  const rawLines = s.split('\n');
  const fenceOut = [];
  let inFence = null;
  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];
    if (!inFence) {
      const fm = line.match(/^[ \t]*(`{3,}|~{3,})(.*)$/);
      if (fm && (fm[1][0] !== '`' || !fm[2].includes('`'))) {
        inFence = { ch: fm[1][0], len: fm[1].length, body: [] };
        continue;
      }
      fenceOut.push(line);
    } else {
      const cm = line.match(/^[ \t]*(`{3,}|~{3,})[ \t]*$/);
      if (cm && cm[1][0] === inFence.ch && cm[1].length >= inFence.len) {
        fenceOut.push(freeze(inFence.body.join('\n')));
        inFence = null;
      } else {
        inFence.body.push(line);
      }
    }
  }
  if (inFence) {
    fenceOut.push(freeze(inFence.body.join('\n')));
  }
  s = fenceOut.join('\n');

  // 2. 冻结行内代码正文（兼容多反引号与文末流式未闭合反引号）
  s = s.replace(/(?<![`\\])(`+)(?!`)([\s\S]*?)(?<!`)\1(?!`)/g, (_m, _ticks, inner) => {
    let code = inner;
    if (code.length >= 2 && code.startsWith(' ') && code.endsWith(' ') && /[^ ]/.test(code)) {
      code = code.slice(1, -1);
    }
    return freeze(code);
  });
  s = s.replace(/(?<![`\\])(`+)(?!`)([^`\n]*)$/, (_m, _ticks, inner) => freeze(inner));

  // 3. 剥离引用链接定义与引用/GitHub Alert 前缀
  s = s.replace(/^[ \t]*\[[^\]]+\]:[ \t]*\S+.*$/gm, '');
  for (let i = 0; i < 2; i++) {
    s = s.replace(/^[ \t]*(?:>[ \t]*)+(?:\[!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*)?/gim, '');
  }

  // 4. 冻结 Markdown 反斜杠转义字符，防止还原后被链接/标题/强调规则误改写
  s = s.replace(/\\([\\`*_{}[\]()#+\-.!>|~$])/g, (_m, ch) => freeze(ch));

  // 5. 仅对确认 GFM 表格块剥离列竖线与对齐分隔行，保留代码/非表格竖线
  s = stripTablePipesAndDelims(s, frozen, sentinel);

  // 6. 仅对非冻结 Markdown 骨架执行常规语法剥离
  for (let i = 0; i < 3; i++) {
    const next = s.replace(
      /!?\[((?:[^\[\]]|\[[^\[\]]*\])*)\]\((?:<[^>\n]+>|(?:[^()\s]|\([^()\s]*\))+)(?:\s+(?:"[^"]*"|'[^']*'))?\)/g,
      '$1'
    );
    if (next === s) break;
    s = next;
  }
  s = s.replace(/(?<![\w$])!?\[((?:[^\[\]]|\[[^\[\]]*\])*)\]\[[^\]\n]*\]/g, '$1');
  s = s.replace(/<(https?:\/\/[^>\s]+|file:\/\/[^>\s]+|mailto:[^>\s]+)>/gi, '$1');
  s = s.replace(/<br\s*\/?>/gi, ' ');
  // 剥离常见安全内联排版 HTML 标签（严格限定白名单与合法属性语法，避免误伤 a<i && j>b、TypeScript 泛型 <T> 或正文 <tag>）
  s = s.replace(/<\/?(?:b|i|u)\s*\/?>/gi, '');
  s = s.replace(/<\/?(?:kbd|sub|sup|del|ins|strong|em|mark|small|span)(?:\s+[a-z][a-z0-9-]*(?:\s*=\s*(?:"[^"\n]*"|'[^'\n]*'|[^\s"'=<>`]+))?)*\s*\/?>/gi, '');
  // 解码非冻结区（代码外）的常见 HTML 实体，与桌面端 DOM 渲染文本对齐
  s = s.replace(/&(?:amp|lt|gt|quot|apos|nbsp|#39|#x27);/gi, (ent) => {
    const lower = ent.toLowerCase();
    if (lower === '&amp;') return '&';
    if (lower === '&lt;') return '<';
    if (lower === '&gt;') return '>';
    if (lower === '&quot;') return '"';
    if (lower === '&apos;' || lower === '&#39;' || lower === '&#x27;') return "'";
    if (lower === '&nbsp;') return ' ';
    return ent;
  });
  // 剥离块级（含标准多行 $$\n...\n$$ 与单行 $$...$$）与行内 KaTeX 数学定界符（反斜杠转义 \$ 与代码块已在第 1-4 步冻结，且严格避开货币金额与变量名）
  s = s.replace(/^[ \t]*\$\$[ \t]*\n((?:(?![ \t]*\$\$[ \t]*$)(?!\s*$)[^$\n]+\n)+)[ \t]*\$\$[ \t]*$/gm, '$1');
  s = s.replace(/\$\$(?!\s)((?:[^$\n]*?[^\s$])|[^$\s])\$\$/g, '$1');
  s = s.replace(
    /(^|[^\\$\w])\$(?!\s)(?!\d+(?:[.,]\d+)?(?:\s|$))([A-Za-z0-9_\\^{}()[\]+\-*/=.,:;<>|!?' \t]+?)(?<!\s)\$(?![A-Za-z0-9_])/g,
    (full, prefix, inner) => (/[A-Za-z\\=+\-*/^_{}]/.test(inner) ? (prefix + inner) : full)
  );
  s = s.replace(/^[ \t]*(?:={3,}|-{3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})[ \t]*$/gm, '');
  s = s.replace(/^[ \t]*#{1,6}[ \t]+([^\n]*?)(?:[ \t]+#+)?[ \t]*$/gm, '$1');
  s = s.replace(/^[ \t]*(?:[-*+]|\d{1,3}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/gm, '');
  s = s.replace(/^[ \t]*\[[ xX]\][ \t]+/gm, '');
  s = s.replace(/(^|[^\\\w)\]])\*\*\*(?!\s)((?:[^*\n]*?[^\s*])|[^*\s])\*\*\*(?=$|[^\\\w(\[])/g, '$1$2');
  for (let i = 0; i < 2; i++) {
    s = s.replace(/(^|[^\\\w)\]])\*\*(?!\s)((?:[^*\n]*?[^\s*])|[^*\s])\*\*(?=$|[^\\\w(\[])/g, '$1$2');
  }
  s = s.replace(/(^|\n|[ \t]|[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef])\*\*(?=[^\s*][^*\n]*$)/, '$1');
  for (let i = 0; i < 2; i++) {
    s = s.replace(/(^|[^\\\w)\]])~~(?!\s)((?:[^~\n]*?[^\s~])|[^~\s])~~(?=$|[^\\\w(\[])/g, '$1$2');
  }
  for (let i = 0; i < 2; i++) {
    s = s.replace(/(^|[^\w])__([^_\n]+?)__(?=$|[^\w])/g, '$1$2');
  }
  for (let i = 0; i < 2; i++) {
    s = s.replace(/(^|[^*\\\w)\]\n])\*(?!\s)((?:[^*\n]*?[^\s*])|[^*\s])\*(?!\*)(?=$|[^\\\w(\[])/g, '$1$2');
  }
  for (let i = 0; i < 2; i++) {
    s = s.replace(/(^|[^\w])_(?!\s)((?:[^_\n]*?[^\s_])|[^_\s])_(?=$|[^\w])/g, '$1$2');
  }

  // 7. 还原全部冻结代码与转义文本并折叠空白
  const restoreRe = new RegExp(`${sentinel}(\\d+)${sentinel}`, 'g');
  s = s.replace(restoreRe, (_m, idxStr) => frozen[Number(idxStr)] ?? '');
  return s.replace(/\s+/g, ' ').trim();
}

function normDomPlainText(text) {
  return String(text || '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripUserMediaMarkers(text) {
  return String(text || '')
    .replace(/\r\n?/g, '\n')
    .replace(/(?:\s*\[附带\s*\d+\s*张图片\]|\s*\[图片附件\]|\s*\[图片\s*×\d+\])+$/g, '')
    .trim();
}

function compactDomKey(text, options = {}) {
  const raw = options.stripUserMediaSuffix ? stripUserMediaMarkers(text) : String(text || '');
  return normDomPlainText(raw).replace(/\s+/g, '').toLowerCase();
}

function compactBaseKey(text, options = {}) {
  const raw = options.stripUserMediaSuffix ? stripUserMediaMarkers(text) : String(text || '');
  const compact = normPlainMatchText(raw).replace(/\s+/g, '').toLowerCase();
  if (compact) return compact;
  return raw.replace(/\s+/g, '').toLowerCase();
}

function stripTrailingEllipsis(s) {
  return String(s || '').replace(/(?:\.{3,}|…+)$/g, '');
}

const DOM_UI_CHROME_TOKEN = '(?:'
  + '(?:(?:javascript|typescript|python|bash|shell|zsh|sh|json|yaml|yml|html|css|scss|less|sql|golang|go|rust|java|cpp|c\\+\\+|csharp|c#|ruby|php|swift|kotlin|markdown|md|xml|toml|ini|diff|plaintext|text|txt|jsx|tsx|js|ts|py|rb|rs|cs|mermaid)?(?:copycode|copied|copy|复制代码|已复制|复制))'
  + '|(?:important|warning|caution|note|tip)'
  + '|(?:重要提示|提示信息|注意事项|警告提示)'
  + ')';
const DOM_UI_CHROME_STRICT_RE = new RegExp(`^(?:${DOM_UI_CHROME_TOKEN}[:：·•\\-|]*)+$`);
const DOM_UI_CHROME_COPY_ONLY_RE = /^(?:(?:copycode|copied|copy|复制代码|已复制|复制)[:：·•\-|]*)+$/;
const DOM_ALERT_CHROME_BY_TYPE = {
  note: /^(?:(?:note|提示信息)[:：·•\-|]*)+$/,
  tip: /^(?:(?:tip|提示信息)[:：·•\-|]*)+$/,
  important: /^(?:(?:important|重要提示|提示信息)[:：·•\-|]*)+$/,
  warning: /^(?:(?:warning|注意事项|警告提示)[:：·•\-|]*)+$/,
  caution: /^(?:(?:caution|注意事项|警告提示)[:：·•\-|]*)+$/
};

function buildBaseChromeSlots(markdownText) {
  const slots = new Map();
  const addSlot = (pos, slot) => {
    if (!Number.isInteger(pos) || pos < 0) return;
    let list = slots.get(pos);
    if (!list) {
      list = [];
      slots.set(pos, list);
    }
    list.push(slot);
  };
  const lines = String(markdownText || '').replace(/\r\n?/g, '\n').split('\n');
  let inFence = null;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!inFence) {
      const fm = line.match(/^[ \t]*(`{3,}|~{3,})[ \t]*([a-z0-9+#._-]{0,24})[^\n]*$/i);
      if (fm) {
        const lang = String(fm[2] || '').toLowerCase();
        const pos = stripTrailingEllipsis(compactBaseKey(lines.slice(0, i).join('\n'))).length;
        addSlot(pos, { kind: 'code', lang });
        inFence = { ch: fm[1][0], len: fm[1].length, lang };
        continue;
      }
      const am = line.match(/^[ \t]*(?:>[ \t]*)+\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:[ \t]+|$)/i);
      if (am) {
        const alertType = String(am[1] || '').toLowerCase();
        const pos = stripTrailingEllipsis(compactBaseKey(lines.slice(0, i).join('\n'))).length;
        addSlot(pos, { kind: 'alert', alertType });
      }
    } else {
      const cm = line.match(/^[ \t]*(`{3,}|~{3,})[ \t]*$/);
      if (cm && cm[1][0] === inFence.ch && cm[1].length >= inFence.len) {
        const endPos = stripTrailingEllipsis(compactBaseKey(lines.slice(0, i + 1).join('\n'))).length;
        addSlot(endPos, { kind: 'code-end', lang: inFence.lang });
        inFence = null;
      }
    }
  }
  return slots;
}

function hasDomRawBoundaryBetween(rawText, rawStartOffsets, gapEndIdx) {
  if (!rawText || !Array.isArray(rawStartOffsets) || gapEndIdx <= 0 || gapEndIdx >= rawStartOffsets.length) return true;
  const prevRaw = rawStartOffsets[gapEndIdx - 1];
  const nextRaw = rawStartOffsets[gapEndIdx];
  if (!Number.isInteger(prevRaw) || !Number.isInteger(nextRaw)) return true;
  if (nextRaw > prevRaw + 1) {
    const between = rawText.slice(prevRaw + 1, nextRaw);
    if (/[\s\n\r]/.test(between)) return true;
  }
  const prevCh = rawText[prevRaw] || '';
  const nextCh = rawText[nextRaw] || '';
  // 若前一个字符与后一个字符同为连续英文字母/数字且中间无空白分隔（如 notebook 中 note 与 book），不得拆词跳过
  if (/[a-z0-9]/i.test(prevCh) && /[a-z0-9]/i.test(nextCh)) return false;
  return true;
}

function decodeBasicHtmlEntities(str) {
  return String(str || '').replace(/&(?:amp|lt|gt|quot|apos|nbsp|#39|#x27);/gi, (ent) => {
    const lower = ent.toLowerCase();
    if (lower === '&amp;') return '&';
    if (lower === '&lt;') return '<';
    if (lower === '&gt;') return '>';
    if (lower === '&quot;') return '"';
    if (lower === '&apos;' || lower === '&#39;' || lower === '&#x27;') return "'";
    if (lower === '&nbsp;') return ' ';
    return ent;
  });
}

function extractDomCopyButtonCodeStarts(domMsg) {
  const html = String(domMsg?.html || '');
  if (!html || !/<button\b/i.test(html) || !/<code\b/i.test(html)) return null;
  const starts = [];
  const btnRe = /<button\b[^>]*>([\s\S]*?)<\/button>/gi;
  let m;
  while ((m = btnRe.exec(html)) !== null) {
    const btnText = decodeBasicHtmlEntities(String(m[1] || '').replace(/<[^>]+>/g, '')).trim();
    if (!/^(?:Copy(?:\s*Code)?|Copied|复制代码|已复制|复制)$/i.test(btnText)) continue;
    const rest = html.slice(btnRe.lastIndex);
    const nextCodeMatch = rest.match(/^(?:\s|<(?!\/?(?:button|code)\b)\/?[a-z][a-z0-9-]*(?:\s+[^>]*)?>)*<code\b[^>]*>([\s\S]*?)<\/code>/i);
    if (!nextCodeMatch) continue;
    const innerText = decodeBasicHtmlEntities(String(nextCodeMatch[1] || '').replace(/<[^>]+>/g, ''));
    const compactCode = stripTrailingEllipsis(compactDomKey(innerText));
    if (compactCode) starts.push(compactCode);
    if (starts.length >= 24) break;
  }
  return starts.length ? starts : null;
}

function matchesCopyButtonCodeEvidence(copyButtonCodeStarts, dClean, gapEndIdx) {
  if (!Array.isArray(copyButtonCodeStarts) || !copyButtonCodeStarts.length) return false;
  const after = String(dClean || '').slice(gapEndIdx);
  if (!after) return false;
  for (const codeCompact of copyButtonCodeStarts) {
    if (!codeCompact) continue;
    if (after.startsWith(codeCompact)) return true;
    const minPrefix = Math.min(16, codeCompact.length, after.length);
    if (minPrefix >= 6 && codeCompact.startsWith(after.slice(0, minPrefix)) && after.length <= codeCompact.length) {
      return true;
    }
  }
  return false;
}

function isGluedLangCopyChrome(rawGap, expectedLang = '') {
  const s = String(rawGap || '');
  // 仅当紧邻 <button>Copy</button> 后的 <code> 正文确以跳过后的代码起始（而非 pyCopyright 自身），
  // 且语言标签与 Copy/Copied/复制代码 之间无空白/标点分隔时才允许无词边界跳过。
  if (!s || /[\s:：·•\-|]/.test(s)) return false;
  if (expectedLang) {
    if (!s.toLowerCase().startsWith(String(expectedLang).toLowerCase())) return false;
    const tail = s.slice(String(expectedLang).length);
    return /^(?:CopyCode|Copy|Copied|复制代码|已复制|复制)$/.test(tail);
  }
  return /^[a-z0-9_+#.-]+(?:CopyCode|Copy|Copied|复制代码|已复制|复制)$/i.test(s)
    && /(?:CopyCode|Copy|Copied|复制代码|已复制|复制)$/.test(s);
}

function isAllowedDomChromeGapAt(gap, tiPos, chromeSlots, boundaryOk = true, rawGap = '', allowGluedCopyChrome = false) {
  if (!gap || gap.length > 48) return false;
  if (tiPos === 0 && DOM_UI_CHROME_STRICT_RE.test(gap)) {
    const hasLangAndCopyChrome = !DOM_UI_CHROME_COPY_ONLY_RE.test(gap) && /(?:copycode|copied|copy|复制代码|已复制|复制)[:：·•\-|]*$/.test(gap);
    if (boundaryOk || (allowGluedCopyChrome && hasLangAndCopyChrome && isGluedLangCopyChrome(rawGap))) return true;
    return false;
  }
  const list = chromeSlots?.get?.(tiPos);
  if (!Array.isArray(list) || !list.length) return false;
  for (const slot of list) {
    if (slot.kind === 'code') {
      // 代码块槽位必须包含明确的复制按钮铬（Copy/复制代码 等）与真实词边界；
      // 无后继词边界的紧贴复合铬仅在该处紧邻 <button>Copy</button> 后的 <code> 确以跳过后正文起始时放行，
      // 彻底杜绝将 <code> 内的 pyCopyright（即使同消息存在 <button>Copy</button>）误拆为按钮铬与 right。
      if (DOM_UI_CHROME_COPY_ONLY_RE.test(gap) && boundaryOk) return true;
      if (slot.lang && gap.startsWith(slot.lang)) {
        const rest = gap.slice(slot.lang.length).replace(/^[:：·•\-|]+/, '');
        if (rest && DOM_UI_CHROME_COPY_ONLY_RE.test(rest) && (boundaryOk || (allowGluedCopyChrome && isGluedLangCopyChrome(rawGap, slot.lang)))) return true;
      }
    } else if (slot.kind === 'code-end') {
      if (DOM_UI_CHROME_COPY_ONLY_RE.test(gap) && boundaryOk) return true;
    } else if (slot.kind === 'alert') {
      const re = DOM_ALERT_CHROME_BY_TYPE[slot.alertType];
      if (re && re.test(gap) && boundaryOk) return true;
    }
  }
  return false;
}

function consumeBaseFromDomWithChrome(tClean, dClean, startPos = 0, chromeSlots = null, domIndex = null, copyButtonCodeStarts = null) {
  if (!tClean || !dClean || startPos < 0 || startPos >= dClean.length) return -1;
  const rawDom = domIndex?.raw || '';
  const rawOffsets = domIndex?.rawStartOffsets || null;
  let ti = 0;
  let di = startPos;
  let skippedChrome = 0;
  const MAX_CHROME_GAPS = 24;
  while (ti < tClean.length && di < dClean.length) {
    if (tClean[ti] === dClean[di]) {
      ti += 1;
      di += 1;
      continue;
    }
    if (skippedChrome >= MAX_CHROME_GAPS) return -1;
    // 允许最多回退 12 个已匹配字符，处理 UI 铬与后续正文共享前缀的场景（如 shCopy 插在 sudoaptupdate 前先消费了 's'），且仅在对应结构槽位允许跳过
    const maxBack = Math.min(ti, 12);
    let matchedTi = -1;
    let matchedDi = -1;
    for (let back = 0; back <= maxBack; back += 1) {
      const ti2 = ti - back;
      const di2 = di - back;
      if (di2 < startPos) break;
      if (ti2 > 0 && !chromeSlots?.has?.(ti2)) continue;
      const remT = tClean.length - ti2;
      const probeLen = Math.min(8, remT);
      const probe = tClean.slice(ti2, ti2 + probeLen);
      const searchEnd = Math.min(dClean.length, di2 + 48);
      let searchFrom = di2 + 1;
      while (searchFrom < searchEnd) {
        const idx = dClean.indexOf(probe, searchFrom);
        if (idx < 0 || idx > searchEnd) break;
        const gap = dClean.slice(di2, idx);
        const boundaryOk = hasDomRawBoundaryBetween(rawDom, rawOffsets, idx);
        const rawGapStart = Array.isArray(rawOffsets) && Number.isInteger(rawOffsets[di2]) ? rawOffsets[di2] : -1;
        const rawGapEnd = Array.isArray(rawOffsets) && idx > 0 && Number.isInteger(rawOffsets[idx - 1]) ? (rawOffsets[idx - 1] + 1) : -1;
        const rawGap = (rawDom && rawGapStart >= 0 && rawGapEnd > rawGapStart) ? rawDom.slice(rawGapStart, rawGapEnd) : gap;
        const allowGluedAtSlot = !boundaryOk && matchesCopyButtonCodeEvidence(copyButtonCodeStarts, dClean, idx);
        if (isAllowedDomChromeGapAt(gap, ti2, chromeSlots, boundaryOk, rawGap, allowGluedAtSlot)) {
          matchedTi = ti2;
          matchedDi = idx;
          break;
        }
        searchFrom = idx + 1;
      }
      if (matchedDi >= 0) break;
    }
    if (matchedDi < 0) return -1;
    ti = matchedTi;
    di = matchedDi;
    skippedChrome += 1;
  }
  if (ti < tClean.length) return -1;
  if (di < dClean.length) {
    const trailing = dClean.slice(di);
    const rawTrailStart = Array.isArray(rawOffsets) && Number.isInteger(rawOffsets[di]) ? rawOffsets[di] : -1;
    const rawTrail = (rawDom && rawTrailStart >= 0) ? rawDom.slice(rawTrailStart) : trailing;
    if (isAllowedDomChromeGapAt(trailing, tClean.length, chromeSlots, true, rawTrail, false)) {
      di = dClean.length;
    }
  }
  return di;
}

function isMarkdownSourcedIncoming(msg, options = {}) {
  if (options.isolated || options.domIsMarkdown) return true;
  const id = String(msg?.id || '');
  return /^rpc-(?:u|a|e|think)-/.test(id);
}

function classifyAssistantMatchDetail(baseText, domText, options = {}) {
  if (options.domIsMarkdown && !options.baseIsDom) {
    const rawBase = String(baseText || '').trim();
    const rawDom = String(domText || '').trim();
    if (rawBase && rawDom) {
      if (rawBase === rawDom) return { tier: 3, hasStreamingGrowth: false };
      if (!options.exactOnly && String(domText || '').length >= 3900 && rawDom.length >= 3900 && rawBase.length > rawDom.length && rawBase.startsWith(rawDom)) {
        return { tier: 3, hasStreamingGrowth: false };
      }
    }
  }
  const tKey = (options.baseIsDom || options.domIsMarkdown) ? compactDomKey(baseText) : compactBaseKey(baseText);
  const dKey = (options.baseIsDom && options.domIsMarkdown) ? compactBaseKey(domText) : compactDomKey(domText);
  if (!tKey || !dKey) return { tier: 0, hasStreamingGrowth: false };

  const tClean = stripTrailingEllipsis(tKey);
  const dClean = stripTrailingEllipsis(dKey);
  if (!tClean || !dClean) return { tier: 0, hasStreamingGrowth: false };

  if (options.baseIsDom && !options.domIsMarkdown) {
    const bNorm = stripTrailingEllipsis(normDomPlainText(baseText).toLowerCase());
    const dNorm = stripTrailingEllipsis(normDomPlainText(domText).toLowerCase());
    if (bNorm === dNorm) return { tier: 3, hasStreamingGrowth: false };
    if (options.exactOnly) return { tier: 0, hasStreamingGrowth: false };
    const shorterN = bNorm.length <= dNorm.length ? bNorm : dNorm;
    const longerN = bNorm.length <= dNorm.length ? dNorm : bNorm;
    if (longerN.startsWith(shorterN) && (
      shorterN.length >= 10 ||
      (options.busy && shorterN.length >= 4) ||
      (options.allowCoveredPrefix && dNorm.startsWith(bNorm) && bNorm.length >= 4) ||
      (shorterN.length >= 6 && (shorterN.length / longerN.length) >= 0.6)
    )) {
      return { tier: 2, hasStreamingGrowth: dNorm.length > bNorm.length && dNorm.startsWith(bNorm) };
    }
    return { tier: 0, hasStreamingGrowth: false };
  }

  if (tKey === dKey || (tClean === dClean && Math.min(tClean.length, dClean.length) >= 8)) {
    return { tier: 3, hasStreamingGrowth: false };
  }
  if (options.exactOnly) return { tier: 0, hasStreamingGrowth: false };

  const shorter = tClean.length <= dClean.length ? tClean : dClean;
  const longer = tClean.length <= dClean.length ? dClean : tClean;
  if (longer.startsWith(shorter) && (
    shorter.length >= 10 ||
    (options.busy && shorter.length >= 4) ||
    (options.allowCoveredPrefix && dClean.startsWith(tClean) && tClean.length >= 4) ||
    (shorter.length >= 6 && (shorter.length / longer.length) >= 0.6)
  )) {
    return { tier: 2, hasStreamingGrowth: dClean.length > tClean.length && dClean.startsWith(tClean) };
  }

  // Tier 1 仅在轨迹 Markdown 对应的结构槽位（围栏代码块起止、GitHub Alert 头部及文首前缀）允许跳过可识别的桌面 UI 装饰
  if (!options.baseIsDom && !options.domIsMarkdown && tClean.length >= 12 && dClean.length > tClean.length) {
    const chromeSlots = buildBaseChromeSlots(baseText);
    const domIndex = buildCompactDomIndex(domText);
    const endPos = consumeBaseFromDomWithChrome(tClean, dClean, 0, chromeSlots, domIndex, options.copyButtonCodeStarts || null);
    if (endPos > 0) {
      const tailAfter = dClean.length - endPos;
      if (tailAfter === 0 || Boolean(options.busy) || Boolean(options.allowCoveredPrefix)) {
        return { tier: 1, hasStreamingGrowth: tailAfter > 0 };
      }
    }
  }
  return { tier: 0, hasStreamingGrowth: false };
}

function classifyAssistantMatch(baseText, domText, options = {}) {
  return classifyAssistantMatchDetail(baseText, domText, options).tier;
}

function hasUserAttachmentOrMediaMarker(msg) {
  if (!msg || typeof msg !== 'object') return false;
  if (Array.isArray(msg.attachments) && msg.attachments.length > 0) return true;
  if (Array.isArray(msg.images) && msg.images.length > 0) return true;
  if (msg.hasMedia) return true;
  return /\[(?:附带\s*\d+\s*张图片|图片附件|图片\s*×\d+)\]/.test(String(msg.text || ''));
}

function isSameUserMessage(baseMsg, domMsg, options = {}) {
  if (!baseMsg || !domMsg) return false;
  const bStripped = stripUserMediaMarkers(baseMsg.text);
  const dStripped = stripUserMediaMarkers(domMsg.text);
  const bRawKey = compactDomKey(bStripped);
  const bMdKey = options.baseIsDom ? bRawKey : compactBaseKey(bStripped);
  const dRawKey = compactDomKey(dStripped);
  const dMdKey = options.domIsMarkdown ? compactBaseKey(dStripped) : dRawKey;
  if ((bRawKey || bMdKey) && (dRawKey || dMdKey)) {
    if (
      bRawKey === dRawKey ||
      (!options.baseIsDom && !options.domIsMarkdown && bMdKey && bMdKey === dRawKey) ||
      (options.baseIsDom && options.domIsMarkdown && dMdKey && bRawKey === dMdKey)
    ) {
      return true;
    }
    if (
      options.domIsMarkdown &&
      String(domMsg.text || '').length >= 3900 &&
      dStripped.length >= 3900 &&
      bStripped.length > dStripped.length &&
      bStripped.startsWith(dStripped)
    ) {
      return true;
    }
    const domRawTrimmed = String(domMsg.text || '').trim();
    if (domRawTrimmed.endsWith('…') || dStripped.endsWith('…')) {
      const dClean = stripTrailingEllipsis(dRawKey);
      if (
        dClean.length >= 200 && (
          (bRawKey.length > dClean.length && bRawKey.startsWith(dClean)) ||
          (!options.baseIsDom && bMdKey.length > dClean.length && bMdKey.startsWith(dClean))
        )
      ) {
        return true;
      }
    }
    return false;
  }
  if (!bRawKey && !bMdKey && !dRawKey && !dMdKey) {
    return hasUserAttachmentOrMediaMarker(baseMsg) && hasUserAttachmentOrMediaMarker(domMsg);
  }
  return false;
}

function collapseConsecutiveDomThinking(domMessages) {
  const raw = Array.isArray(domMessages) ? domMessages.filter(Boolean) : [];
  const out = [];
  let turnThoughts = [];
  let turnLabel = '';
  let turnCount = 0;
  let turnAssistantIndices = [];

  const clearEarlierTurnThoughts = () => {
    for (const idx of turnAssistantIndices) {
      if (out[idx]) {
        out[idx].thoughtLabel = '';
        out[idx].thoughtText = '';
        out[idx].thoughts = [];
        out[idx].thoughtCount = 0;
      }
    }
  };

  const flush = (tag) => {
    if (!turnThoughts.length && !turnLabel) {
      turnAssistantIndices = [];
      return;
    }
    const thoughts = turnThoughts.slice();
    if (turnAssistantIndices.length) {
      const lastIdx = turnAssistantIndices[turnAssistantIndices.length - 1];
      clearEarlierTurnThoughts();
      out[lastIdx].thoughtLabel = turnLabel || '思考过程';
      out[lastIdx].thoughtText = thoughts.join('\n\n');
      out[lastIdx].thoughts = thoughts;
      out[lastIdx].thoughtCount = Math.max(thoughts.length, turnCount, 1);
    } else {
      out.push({
        id: `dom-think-${tag}`,
        role: 'assistant',
        text: '',
        html: '',
        thoughtLabel: turnLabel || '思考过程',
        thoughtText: thoughts.join('\n\n'),
        thoughts,
        thoughtCount: Math.max(thoughts.length, turnCount, 1),
        highRisk: false,
        riskText: ''
      });
    }
    turnThoughts = [];
    turnLabel = '';
    turnCount = 0;
    turnAssistantIndices = [];
  };
  for (let i = 0; i < raw.length; i++) {
    const m = raw[i];
    if (m.role === 'user') {
      flush(i);
      out.push(m);
      continue;
    }
    const hasBody = Boolean(normMsgPrefix(m.text) || String(m.html || '').trim() || m.highRisk);
    const mThoughts = Array.isArray(m.thoughts) && m.thoughts.length
      ? m.thoughts.map((t) => String(t || '').trim()).filter(Boolean)
      : (String(m.thoughtText || '').trim() ? [String(m.thoughtText).trim()] : []);
    if (mThoughts.length) turnThoughts.push(...mThoughts);
    if (m.thoughtLabel && !turnLabel) turnLabel = m.thoughtLabel;
    turnCount += Math.max(mThoughts.length, Number(m.thoughtCount) || (m.thoughtLabel ? 1 : 0));
    if (!hasBody) continue;
    clearEarlierTurnThoughts();
    const mergedThoughts = turnThoughts.slice();
    const mergedCount = Math.max(mergedThoughts.length, turnCount, turnLabel ? 1 : 0);
    const mergedLabel = turnLabel || (mergedThoughts.length ? '思考过程' : '');
    out.push({
      ...m,
      thoughtLabel: mergedLabel,
      thoughtText: mergedThoughts.join('\n\n') || String(m.thoughtText || ''),
      ...(mergedThoughts.length ? { thoughts: mergedThoughts } : {}),
      ...(mergedCount ? { thoughtCount: mergedCount } : {})
    });
    turnAssistantIndices.push(out.length - 1);
  }
  flush('end');
  return out;
}

function buildCompactDomIndex(rawText) {
  const raw = String(rawText || '');
  let compact = '';
  const rawStartOffsets = [];
  for (let i = 0; i < raw.length; ) {
    const cp = raw.codePointAt(i);
    const chLen = cp > 0xffff ? 2 : 1;
    const ch = raw.slice(i, i + chLen);
    if (!/[\s\u200b-\u200d\ufeff]/.test(ch)) {
      const lowered = ch.toLowerCase();
      for (let j = 0; j < lowered.length; j++) {
        rawStartOffsets.push(i);
      }
      compact += lowered;
    }
    i += chLen;
  }
  return { raw, compact, rawStartOffsets };
}

function matchConcatenatedTurnDom(dmText, baseEntries, baseOverwrittenByDom, allowBusyTail = false, allowCoveredTail = false, copyButtonCodeStarts = null) {
  if (!Array.isArray(baseEntries) || baseEntries.length < 2) return null;
  const textEntries = baseEntries.filter((entry) => {
    const item = entry?.item;
    if (!item || item.role !== 'assistant') return false;
    const bk = stripTrailingEllipsis(
      baseOverwrittenByDom?.has(item) ? compactDomKey(item.text) : compactBaseKey(item.text)
    );
    return Boolean(bk);
  });
  if (textEntries.length < 2) return null;
  const { raw, compact, rawStartOffsets } = buildCompactDomIndex(dmText);
  const dClean = stripTrailingEllipsis(compact);
  if (!dClean) return null;
  let pos = 0;
  let lastStartPos = 0;
  const matched = [];
  for (const entry of textEntries) {
    const item = entry.item;
    const bk = stripTrailingEllipsis(
      baseOverwrittenByDom?.has(item) ? compactDomKey(item.text) : compactBaseKey(item.text)
    );
    if (bk) {
      let nextPos = -1;
      if (dClean.startsWith(bk, pos)) {
        nextPos = pos + bk.length;
      } else if (!baseOverwrittenByDom?.has(item) && bk.length >= 12) {
        nextPos = consumeBaseFromDomWithChrome(bk, dClean, pos, buildBaseChromeSlots(item.text), { raw, compact, rawStartOffsets }, copyButtonCodeStarts);
      }
      if (nextPos > pos) {
        lastStartPos = pos;
        pos = nextPos;
        matched.push(entry);
      }
    }
  }
  if (matched.length >= 2 && pos === dClean.length) {
    return { matched, target: matched[matched.length - 1], streamingTailText: '' };
  }
  const lastEntry = textEntries[textEntries.length - 1];
  if ((allowBusyTail || allowCoveredTail) && matched.length >= 2 && matched[matched.length - 1] === lastEntry && pos < dClean.length) {
    const bkLast = stripTrailingEllipsis(
      baseOverwrittenByDom?.has(lastEntry.item) ? compactDomKey(lastEntry.item.text) : compactBaseKey(lastEntry.item.text)
    );
    if (bkLast.length >= 4 || pos >= 4) {
      const rawSliceStart = rawStartOffsets[lastStartPos];
      const streamingTailText = allowBusyTail && Number.isInteger(rawSliceStart)
        ? raw.slice(rawSliceStart).trim()
        : '';
      return { matched, target: lastEntry, streamingTailText };
    }
  }
  return null;
}

function findUserAnchorAlignment(baseList, domList, options = {}) {
  const baseUserIndices = [];
  for (let i = 0; i < baseList.length; i++) {
    if (baseList[i]?.role === 'user') baseUserIndices.push(i);
  }
  const domUserIndices = [];
  for (let i = 0; i < domList.length; i++) {
    if (domList[i]?.role === 'user') domUserIndices.push(i);
  }
  const M = baseUserIndices.length;
  const K = domUserIndices.length;
  if (!M || !K) return { startAppendIdx: -1, alignedTurnPairs: [] };

  const getTurnAssistants = (list, userIndices, pos, isDom) => {
    const start = userIndices[pos] + 1;
    const end = pos + 1 < userIndices.length ? userIndices[pos + 1] : list.length;
    const items = [];
    for (let i = start; i < end; i++) {
      const m = list[i];
      if (!m || m.role !== 'assistant') continue;
      const hasKey = isDom
        ? compactDomKey(m.text)
        : (options.isolated ? compactDomKey(m.text) : compactBaseKey(m.text));
      if (hasKey) items.push(m);
    }
    return items;
  };

  const scoreTurnAssistants = (baseTurnPos, domTurnPos) => {
    const bAsst = getTurnAssistants(baseList, baseUserIndices, baseTurnPos, false);
    const dAsst = getTurnAssistants(domList, domUserIndices, domTurnPos, true);
    if (!bAsst.length || !dAsst.length) return 0;
    const isActiveTail = Boolean(options.busy && baseTurnPos === M - 1 && domTurnPos === K - 1);
    for (const bm of bAsst) {
      for (const dm of dAsst) {
        if (classifyAssistantMatch(bm.text, dm.text, {
          busy: isActiveTail,
          domIsMarkdown: isMarkdownSourcedIncoming(dm, options),
          copyButtonCodeStarts: extractDomCopyButtonCodeStarts(dm)
        }) > 0) {
          return 1;
        }
      }
    }
    if (bAsst.length >= 2) {
      const baseAsEntries = bAsst.map((item) => ({ item }));
      for (const dm of dAsst) {
        if (isMarkdownSourcedIncoming(dm, options)) continue;
        if (matchConcatenatedTurnDom(dm.text, baseAsEntries, null, isActiveTail, true, extractDomCopyButtonCodeStarts(dm))) {
          return 1;
        }
      }
    }
    return -1;
  };

  const makeTurnPair = (bPos, dPos) => ({
    baseTurnStart: baseUserIndices[bPos] + 1,
    baseTurnEnd: (bPos + 1 < M ? baseUserIndices[bPos + 1] : baseList.length) - 1,
    domTurnStart: domUserIndices[dPos] + 1,
    domTurnEnd: (dPos + 1 < K ? domUserIndices[dPos + 1] : domList.length) - 1
  });

  const anchorUser = baseList[baseUserIndices[M - 1]];
  const candidates = [];
  let fallbackP = -1;

  for (let p = 0; p < K; p++) {
    const domIdx = domUserIndices[p];
    const domU = domList[domIdx];
    if (!isSameUserMessage(anchorUser, domU, { domIsMarkdown: isMarkdownSourcedIncoming(domU, options) })) continue;
    fallbackP = p;
    if (p > M - 1) continue;
    let allPrevMatch = true;
    for (let offset = 1; offset <= p; offset++) {
      const prevDomU = domList[domUserIndices[p - offset]];
      if (!isSameUserMessage(baseList[baseUserIndices[M - 1 - offset]], prevDomU, { domIsMarkdown: isMarkdownSourcedIncoming(prevDomU, options) })) {
        allPrevMatch = false;
        break;
      }
    }
    if (!allPrevMatch) continue;
    const userSpan = p + 1;
    let matchedAssistants = 0;
    let mismatchedAssistants = 0;
    for (let offset = 0; offset <= p; offset++) {
      const score = scoreTurnAssistants(M - 1 - offset, p - offset);
      if (score > 0) matchedAssistants += 1;
      else if (score < 0) mismatchedAssistants += 1;
    }
    const netScore = matchedAssistants - mismatchedAssistants;
    candidates.push({ p, domIdx, userSpan, matchedAssistants, mismatchedAssistants, netScore });
  }

  if (candidates.length) {
    candidates.sort((a, b) => (
      (b.netScore - a.netScore) ||
      (a.mismatchedAssistants - b.mismatchedAssistants) ||
      (b.matchedAssistants - a.matchedAssistants) ||
      (b.userSpan - a.userSpan) ||
      (b.p - a.p)
    ));
    const best = candidates[0];
    const alignedTurnPairs = [];
    for (let offset = best.p; offset >= 0; offset--) {
      alignedTurnPairs.push(makeTurnPair(M - 1 - offset, best.p - offset));
    }
    return { startAppendIdx: best.domIdx + 1, alignedTurnPairs };
  }

  if (fallbackP >= 0) {
    const alignedTurnPairs = [];
    for (let offset = 0; offset <= fallbackP && offset <= M - 1; offset++) {
      const bPos = M - 1 - offset;
      const dPos = fallbackP - offset;
      const dUser = domList[domUserIndices[dPos]];
      if (!isSameUserMessage(baseList[baseUserIndices[bPos]], dUser, { domIsMarkdown: isMarkdownSourcedIncoming(dUser, options) })) break;
      alignedTurnPairs.unshift(makeTurnPair(bPos, dPos));
    }
    return { startAppendIdx: domUserIndices[fallbackP] + 1, alignedTurnPairs };
  }
  return { startAppendIdx: -1, alignedTurnPairs: [] };
}

function mergeTrajectoryAndDomMessages(trajMsgs, domMessages, options = {}) {
  const domList = collapseConsecutiveDomThinking(domMessages);
  const baseList = Array.isArray(trajMsgs) ? trajMsgs.map((m) => ({ ...m })) : [];
  if (!baseList.length) {
    return domList.map((m, idx) => ({ ...m, msgIndex: idx }));
  }

  const trajHasAuthoritativeThoughts = new WeakSet();
  for (const m of baseList) {
    if (m && m.role === 'assistant' && String(m.thoughtText || '').trim()) {
      trajHasAuthoritativeThoughts.add(m);
    }
  }
  const baseOverwrittenByDom = new WeakSet();

  const mergeDomMetaIntoTarget = (target, src) => {
    if (!target || !src || target === src) return;
    if (src.highRisk) {
      target.highRisk = true;
      const srcRisk = String(src.riskText || '').trim();
      const curRisk = String(target.riskText || '').trim();
      if (srcRisk) {
        if (!curRisk) {
          target.riskText = srcRisk;
        } else if (!curRisk.includes(srcRisk)) {
          target.riskText = `${curRisk}\n${srcRisk}`;
        }
      }
    }
    if (!trajHasAuthoritativeThoughts.has(target)) {
      const srcThoughts = Array.isArray(src.thoughts) && src.thoughts.length
        ? src.thoughts.map((t) => String(t || '').trim()).filter(Boolean)
        : (String(src.thoughtText || '').trim() ? [String(src.thoughtText).trim()] : []);
      const curThoughts = Array.isArray(target.thoughts) && target.thoughts.length
        ? target.thoughts.map((t) => String(t || '').trim()).filter(Boolean)
        : (String(target.thoughtText || '').trim() ? [String(target.thoughtText).trim()] : []);
      if (srcThoughts.length) {
        const mergedThoughts = curThoughts.slice();
        for (const t of srcThoughts) {
          if (t && !mergedThoughts.includes(t)) mergedThoughts.push(t);
        }
        target.thoughts = mergedThoughts;
        target.thoughtText = mergedThoughts.join('\n\n');
        target.thoughtLabel = target.thoughtLabel || src.thoughtLabel || '思考过程';
        target.thoughtCount = Math.max(mergedThoughts.length, Number(target.thoughtCount) || 0, Number(src.thoughtCount) || 0);
      } else if (!target.thoughtLabel && src.thoughtLabel) {
        target.thoughtLabel = src.thoughtLabel;
        target.thoughtCount = Math.max(Number(target.thoughtCount) || 0, Number(src.thoughtCount) || 1);
      }
    }
  };

  const applyConcatenatedTurnHit = (hit, dm) => {
    if (!hit?.target?.item) return;
    const targetItem = hit.target.item;
    if (hit.streamingTailText) {
      const prevKeyLen = baseOverwrittenByDom.has(targetItem)
        ? compactDomKey(targetItem.text).length
        : compactBaseKey(targetItem.text).length;
      if (compactDomKey(hit.streamingTailText).length > prevKeyLen) {
        targetItem.text = hit.streamingTailText;
        targetItem.html = null;
        baseOverwrittenByDom.add(targetItem);
      }
    }
    mergeDomMetaIntoTarget(targetItem, dm);
  };

  // 先结合消息顺序与轮次结构定位轨迹最后一条用户消息在桌面 DOM 中的锚点位置
  let lastBaseUserIdx = -1;
  for (let i = baseList.length - 1; i >= 0; i--) {
    if (baseList[i].role === 'user') {
      lastBaseUserIdx = i;
      break;
    }
  }
  let lastDomUserIdx = -1;
  for (let i = domList.length - 1; i >= 0; i--) {
    if (domList[i]?.role === 'user') {
      lastDomUserIdx = i;
      break;
    }
  }
  const anchor = lastBaseUserIdx >= 0
    ? findUserAnchorAlignment(baseList, domList, options)
    : { startAppendIdx: -1, alignedTurnPairs: [] };
  const startAppendIdx = anchor.startAppendIdx;

  const consumedDomIndices = new Set();
  const consumedBaseIndices = new Set();

  const matchAndMergePool = (domIndices, baseIndices, poolOpts = {}) => {
    if (!domIndices.length || !baseIndices.length) return;
    const allowBusyOverwrite = Boolean(options.busy && poolOpts.isActiveTailTurn);
    const minStreamableBaseIdx = Number.isInteger(poolOpts.minStreamableBaseIdx) ? poolOpts.minStreamableBaseIdx : 0;
    let lastTextBiInPool = -1;
    for (let idx = baseIndices.length - 1; idx >= 0; idx--) {
      const bi = baseIndices[idx];
      const item = baseList[bi];
      const hasTextKey = item && (baseOverwrittenByDom.has(item) ? compactDomKey(item.text) : compactBaseKey(item.text));
      if (hasTextKey) {
        lastTextBiInPool = bi;
        break;
      }
    }
    let lastStreamableBi = -1;
    for (let idx = baseIndices.length - 1; idx >= 0; idx--) {
      const bi = baseIndices[idx];
      if (bi < minStreamableBaseIdx) break;
      const item = baseList[bi];
      const hasTextKey = item && (baseOverwrittenByDom.has(item) ? compactDomKey(item.text) : compactBaseKey(item.text));
      if (hasTextKey) {
        lastStreamableBi = bi;
        break;
      }
    }
    const domDesc = domIndices.slice().reverse();
    const baseDesc = baseIndices.slice().reverse();

    const runTierPass = (tiers) => {
      for (const minTier of tiers) {
        for (const di of domDesc) {
          if (consumedDomIndices.has(di)) continue;
          const dm = domList[di];
          const domIsMd = isMarkdownSourcedIncoming(dm, options);
          let bestBi = -1;
          let bestTier = 0;
          let bestHasGrowth = false;
          for (const bi of baseDesc) {
            if (consumedBaseIndices.has(bi)) continue;
            const matchTarget = baseList[bi];
            const detail = classifyAssistantMatchDetail(matchTarget.text, dm.text, {
              busy: allowBusyOverwrite && bi === lastStreamableBi,
              allowCoveredPrefix: Boolean(poolOpts.singleTurn && !poolOpts.isActiveTailTurn && !domIsMd && bi === lastTextBiInPool),
              baseIsDom: baseOverwrittenByDom.has(matchTarget),
              domIsMarkdown: domIsMd,
              copyButtonCodeStarts: extractDomCopyButtonCodeStarts(dm)
            });
            const tier = detail.tier;
            if (tier >= minTier && tier > bestTier) {
              bestTier = tier;
              bestBi = bi;
              bestHasGrowth = Boolean(detail.hasStreamingGrowth);
              if (tier === 3) break;
            }
          }
          if (bestBi >= 0) {
            consumedDomIndices.add(di);
            consumedBaseIndices.add(bestBi);
            const matchTarget = baseList[bestBi];
            const targetIsDom = baseOverwrittenByDom.has(matchTarget);
            const targetKeyLen = (targetIsDom || domIsMd)
              ? compactDomKey(matchTarget.text).length
              : compactBaseKey(matchTarget.text).length;
            const domKeyLen = (targetIsDom && domIsMd)
              ? compactBaseKey(dm.text).length
              : compactDomKey(dm.text).length;
            if (allowBusyOverwrite && bestBi === lastStreamableBi && bestHasGrowth && domKeyLen > targetKeyLen) {
              matchTarget.text = dm.text;
              matchTarget.html = dm.html || null;
              if (!domIsMd) baseOverwrittenByDom.add(matchTarget);
            }
            mergeDomMetaIntoTarget(matchTarget, dm);
          }
        }
      }
    };

    // 1. 精确 1-to-1 匹配
    runTierPass([3]);

    // 2. 桌面单轮多段聚合容器识别：防止将整轮拼合纯文本误当作单条回复或覆盖历史首条
    if (baseIndices.length >= 2) {
      const baseEntriesInPool = baseIndices.map((bi) => ({ item: baseList[bi], baseIdx: bi }));
      const concatPool = poolOpts.singleTurn
        ? baseEntriesInPool
        : baseEntriesInPool.filter((e) => e.baseIdx >= minStreamableBaseIdx);
      const canBusyConcat = allowBusyOverwrite && lastStreamableBi >= minStreamableBaseIdx;
      if (concatPool.length >= 2) {
        for (const di of domIndices) {
          if (consumedDomIndices.has(di)) continue;
          const dm = domList[di];
          if (isMarkdownSourcedIncoming(dm, options)) continue;
          const hit = matchConcatenatedTurnDom(
            dm.text,
            concatPool,
            baseOverwrittenByDom,
            canBusyConcat,
            canBusyConcat || Boolean(poolOpts.singleTurn),
            extractDomCopyButtonCodeStarts(dm)
          );
          if (hit) {
            consumedDomIndices.add(di);
            applyConcatenatedTurnHit(hit, dm);
          }
        }
      }
    }

    // 3. Tier 2/1 前缀续写与 UI 装饰包含匹配
    runTierPass([2, 1]);

    // 扫尾聚合：同池内未消费的重复 DOM 节点若与已消费基准项精确同文，合并其 highRisk/riskText/thoughts 后跳过
    for (const di of domIndices) {
      if (consumedDomIndices.has(di)) continue;
      const dm = domList[di];
      const domIsMd = isMarkdownSourcedIncoming(dm, options);
      for (const bi of baseDesc) {
        if (!consumedBaseIndices.has(bi)) continue;
        const matchTarget = baseList[bi];
        if (classifyAssistantMatch(matchTarget.text, dm.text, {
          busy: allowBusyOverwrite && bi === lastStreamableBi,
          exactOnly: true,
          baseIsDom: baseOverwrittenByDom.has(matchTarget),
          domIsMarkdown: domIsMd
        }) >= 3) {
          mergeDomMetaIntoTarget(matchTarget, dm);
          consumedDomIndices.add(di);
          break;
        }
      }
    }
  };

  const collectAssistantIndices = (list, from, to) => {
    const ids = [];
    for (let i = Math.max(0, from); i <= Math.min(list.length - 1, to); i++) {
      if (list[i]?.role === 'assistant') ids.push(i);
    }
    return ids;
  };

  if (startAppendIdx >= 0) {
    for (const pair of anchor.alignedTurnPairs) {
      const isActiveTailTurn =
        pair.baseTurnStart > lastBaseUserIdx &&
        pair.baseTurnEnd === baseList.length - 1 &&
        pair.domTurnStart > lastDomUserIdx &&
        pair.domTurnEnd === domList.length - 1;
      matchAndMergePool(
        collectAssistantIndices(domList, pair.domTurnStart, pair.domTurnEnd),
        collectAssistantIndices(baseList, pair.baseTurnStart, pair.baseTurnEnd),
        { isActiveTailTurn, minStreamableBaseIdx: lastBaseUserIdx + 1, singleTurn: true }
      );
    }
  } else {
    const hasTrailingBaseAssistants = lastBaseUserIdx < baseList.length - 1;
    const isActiveTailTurn = lastDomUserIdx < 0 && hasTrailingBaseAssistants;
    matchAndMergePool(
      collectAssistantIndices(domList, 0, domList.length - 1),
      collectAssistantIndices(baseList, Math.max(0, baseList.length - 12), baseList.length - 1),
      { isActiveTailTurn, minStreamableBaseIdx: lastBaseUserIdx + 1, singleTurn: false }
    );
  }

  // 如果桌面 DOM 末尾刚发送/流式生成了轨迹接口尚未索引的最新消息，无损补入尾部
  if (startAppendIdx >= 0) {
    let currentTurnStartIdx = lastBaseUserIdx;
    let currentTurnEntries = [];
    let seenNewDomUserInPass2 = false;
    for (let k = Math.max(0, lastBaseUserIdx + 1); k < baseList.length; k++) {
      currentTurnEntries.push({
        item: baseList[k],
        baseIdx: k,
        fromBase: true,
        fromMarkdown: !baseOverwrittenByDom.has(baseList[k])
      });
    }
    for (let j = startAppendIdx; j < domList.length; j++) {
      if (consumedDomIndices.has(j)) continue;
      const dm = domList[j];
      const dmIsMd = isMarkdownSourcedIncoming(dm, options);
      const dHasText = Boolean(normMsgPrefix(dm.text));
      if (dm.role === 'user') {
        const dupUser = currentTurnEntries.some((entry) => (
          entry.item.role === 'user' &&
          isSameUserMessage(entry.item, dm, {
            baseIsDom: !entry.fromMarkdown || baseOverwrittenByDom.has(entry.item),
            domIsMarkdown: dmIsMd
          })
        ));
        if (!dupUser) {
          const item = { ...dm, id: `dom-tail-${j}` };
          baseList.push(item);
          // 遇到新用户消息立即重置当前轮次范围，避免后续新轮思考被挂到旧轮回复
          currentTurnStartIdx = baseList.length - 1;
          currentTurnEntries = [];
          seenNewDomUserInPass2 = true;
        }
        continue;
      }
      if (dm.role === 'assistant' && /^rpc-e-/.test(String(dm.id || ''))) {
        let hasLaterDomReply = false;
        for (let k = j + 1; k < domList.length && domList[k]?.role !== 'user'; k++) {
          const nxt = domList[k];
          if (nxt && nxt.role === 'assistant' && !nxt.highRisk && !/^rpc-e-/.test(String(nxt.id || '')) && Boolean(normMsgPrefix(nxt.text))) {
            hasLaterDomReply = true;
            break;
          }
        }
        if (hasLaterDomReply) {
          continue;
        }
      }
      if (dm.role === 'assistant' && !dHasText && !dm.highRisk) {
        // 纯思考项（空正文）：不得向本轮已有回复或思考卡尾部追加空壳 dom-tail
        const lastTurnAssistant = [...currentTurnEntries].reverse().map((e) => e.item).find((bm) => bm.role === 'assistant');
        if (lastTurnAssistant) {
          if (!lastTurnAssistant.thoughtText && dm.thoughtText) {
            mergeDomMetaIntoTarget(lastTurnAssistant, dm);
          } else if (!normMsgPrefix(lastTurnAssistant.text) && dm.thoughtText && dm.thoughtText.length > String(lastTurnAssistant.thoughtText || '').length) {
            lastTurnAssistant.thoughtText = dm.thoughtText;
            if (Array.isArray(dm.thoughts) && dm.thoughts.length) {
              lastTurnAssistant.thoughts = dm.thoughts.slice();
              lastTurnAssistant.thoughtCount = dm.thoughts.length;
            }
          }
          continue;
        }
        // 本轮尚无任何 assistant 消息才追加唯一 1 条流式思考卡
        if (dm.thoughtLabel || dm.thoughtText) {
          const item = { ...dm, id: `dom-tail-${j}` };
          baseList.push(item);
          currentTurnEntries.push({ item, baseIdx: baseList.length - 1, fromBase: false, fromMarkdown: dmIsMd });
        }
        continue;
      }
      const isDomActiveTailTurn = j > lastDomUserIdx;
      const allowPass2Busy = Boolean(options.busy && isDomActiveTailTurn);
      if (dm.role === 'assistant' && dHasText && !dmIsMd) {
        const baseAsstEntries = currentTurnEntries.filter(
          (e) => e.fromBase && e.item?.role === 'assistant' && Boolean(normMsgPrefix(e.item.text))
        );
        if (baseAsstEntries.length >= 2) {
          const concatHit = matchConcatenatedTurnDom(dm.text, baseAsstEntries, baseOverwrittenByDom, allowPass2Busy, true, extractDomCopyButtonCodeStarts(dm));
          if (concatHit) {
            applyConcatenatedTurnHit(concatHit, dm);
            continue;
          }
        }
      }
      const lastBaseTextIdxInTurn = dHasText
        ? currentTurnEntries.reduce((acc, e) => (
            (e.fromBase && e.item?.role === 'assistant' && Boolean(normMsgPrefix(e.item.text)))
              ? Math.max(acc, e.baseIdx)
              : acc
          ), -1)
        : -1;
      const dupEntry = dHasText
        ? currentTurnEntries.find((entry) => {
            if (entry.item.role !== dm.role) return false;
            const exactOnly = !entry.fromBase || consumedBaseIndices.has(entry.baseIdx);
            const baseIsDom = !entry.fromMarkdown || baseOverwrittenByDom.has(entry.item);
            const allowEntryBusy = allowPass2Busy && (!entry.fromBase || lastBaseTextIdxInTurn < 0 || entry.baseIdx === lastBaseTextIdxInTurn);
            return classifyAssistantMatch(entry.item.text, dm.text, {
              busy: allowEntryBusy,
              allowCoveredPrefix: Boolean(!isDomActiveTailTurn && entry.fromBase && !dmIsMd && (lastBaseTextIdxInTurn < 0 || entry.baseIdx === lastBaseTextIdxInTurn)),
              exactOnly,
              baseIsDom,
              domIsMarkdown: dmIsMd,
              copyButtonCodeStarts: extractDomCopyButtonCodeStarts(dm)
            }) > 0;
          })
        : null;
      if (dupEntry) {
        mergeDomMetaIntoTarget(dupEntry.item, dm);
      } else {
        // 权威空闲轨迹保护：在语言服务与桌面端均确认空闲且轨迹已与当前空闲签名对齐时，
        // 同一已回复轮次内的非 Markdown 桌面 DOM 容器必为同一轮的渲染副本，仅合并元数据绝不重复追加 dom-tail
        if (
          options.authoritativeIdle === true &&
          !options.isolated &&
          !dmIsMd &&
          !seenNewDomUserInPass2 &&
          dm.role === 'assistant' &&
          dHasText
        ) {
          const lastBaseAsstEntry = [...currentTurnEntries]
            .reverse()
            .find((e) => e.fromBase && e.item?.role === 'assistant' && Boolean(normMsgPrefix(e.item.text)));
          if (lastBaseAsstEntry) {
            mergeDomMetaIntoTarget(lastBaseAsstEntry.item, dm);
            continue;
          }
        }
        // 流式纯思考卡转正文交接：若本轮末尾是无正文纯思考卡，合并其思考到新回复并移除临时卡
        const pendingThinkIdx = (dm.role === 'assistant' && dHasText)
          ? baseList.findIndex((bm, idx) => idx > currentTurnStartIdx && bm.role === 'assistant' && !normMsgPrefix(bm.text) && !bm.highRisk && (bm.thoughtLabel || bm.thoughtText))
          : -1;
        if (pendingThinkIdx >= 0) {
          const prevThink = baseList[pendingThinkIdx];
          const prevThoughts = Array.isArray(prevThink.thoughts) && prevThink.thoughts.length
            ? prevThink.thoughts
            : (prevThink.thoughtText ? [prevThink.thoughtText] : []);
          const nextThoughts = Array.isArray(dm.thoughts) && dm.thoughts.length
            ? dm.thoughts
            : (dm.thoughtText ? [dm.thoughtText] : []);
          const combinedThoughts = prevThoughts.slice();
          for (const t of nextThoughts) {
            if (t && !combinedThoughts.includes(t)) combinedThoughts.push(t);
          }
          const promoted = {
            ...dm,
            id: `dom-tail-${j}`,
            thoughtLabel: dm.thoughtLabel || prevThink.thoughtLabel || (combinedThoughts.length ? '思考过程' : ''),
            thoughtText: combinedThoughts.join('\n\n') || dm.thoughtText || prevThink.thoughtText || '',
            ...(combinedThoughts.length ? { thoughts: combinedThoughts, thoughtCount: combinedThoughts.length } : {})
          };
          baseList.splice(pendingThinkIdx, 1, promoted);
          const turnPos = currentTurnEntries.findIndex((e) => e.baseIdx === pendingThinkIdx || e.item === prevThink);
          if (turnPos >= 0) currentTurnEntries.splice(turnPos, 1, { item: promoted, baseIdx: pendingThinkIdx, fromBase: false, fromMarkdown: dmIsMd });
          else currentTurnEntries.push({ item: promoted, baseIdx: pendingThinkIdx, fromBase: false, fromMarkdown: dmIsMd });
        } else {
          const item = { ...dm, id: `dom-tail-${j}` };
          baseList.push(item);
          currentTurnEntries.push({ item, baseIdx: baseList.length - 1, fromBase: false, fromMarkdown: dmIsMd });
        }
      }
    }
  } else if (lastBaseUserIdx < 0 && domList.length) {
    for (let j = 0; j < domList.length; j++) {
      const dm = domList[j];
      if (dm.role === 'user') baseList.push({ ...dm, id: `dom-tail-${j}` });
    }
  }

  return baseList.map((m, idx) => ({ ...m, msgIndex: idx }));
}

function mergeUniqueQueuedLists(baseList, incomingList, mergeMeta = false) {
  if (!Array.isArray(baseList)) return [];
  if (!Array.isArray(incomingList) || !incomingList.length) return baseList;
  const getQImgCount = (q) => {
    if (Array.isArray(q?.images)) return q.images.length;
    if (Array.isArray(q?.attachments)) return q.attachments.length;
    if (Array.isArray(q?.media)) return q.media.length;
    return 0;
  };
  const hasQMedia = (q) => Boolean(
    q?.hasMedia ||
    getQImgCount(q) > 0 ||
    /\[(?:附带\s*\d+\s*张图片|图片附件|图片\s*×\d+)\]/.test(String(q?.text || ''))
  );
  const normQText = (q) => {
    const raw = typeof q === 'string' ? q : q?.text;
    const stripped = (q && typeof q === 'object' && hasQMedia(q))
      ? stripDisplayMediaSuffixFromQueuedText(raw, true)
      : stripUserMediaMarkers(raw);
    return String(stripped || '')
      .replace(/[\u2066-\u2069\u200B-\u200D\uFEFF]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  };
  const isOptimisticQueueId = (raw) => /^opt-/i.test(String(raw || '').trim());
  const getStableId = (q) => {
    const raw = String(q?.messageId || '').trim();
    return (raw && !isOptimisticQueueId(raw)) ? raw : '';
  };
  const getClientQueueId = (q) => {
    const explicitCid = String(q?.clientMessageId || '').trim();
    if (explicitCid) return explicitCid;
    const raw = String(q?.messageId || '').trim();
    return isOptimisticQueueId(raw) ? raw : '';
  };
  const queueMatchKey = (q) => `${normQText(q)}::img=${getQImgCount(q)}`;
  const mergeMatchedMeta = (target, incoming, overwriteDomIndex = false) => {
    if (!target || !incoming || !mergeMeta) return;
    if (Number.isInteger(incoming.domIndex) && (overwriteDomIndex || !Number.isInteger(target.domIndex))) {
      target.domIndex = incoming.domIndex;
    }
    if ((!Array.isArray(target.images) || !target.images.length) && Array.isArray(incoming.images) && incoming.images.length) {
      target.images = incoming.images;
    }
    if (!target.hasMedia && hasQMedia(incoming)) {
      target.hasMedia = true;
    }
  };

  const idMap = new Map();
  const clientIdMap = new Map();
  for (let i = 0; i < baseList.length; i++) {
    const bid = getStableId(baseList[i]);
    if (bid && !idMap.has(bid)) {
      idMap.set(bid, { item: baseList[i], idx: i });
    }
    const bcid = getClientQueueId(baseList[i]);
    if (bcid && !clientIdMap.has(bcid)) {
      clientIdMap.set(bcid, { item: baseList[i], idx: i });
    }
  }

  // 第一轮：优先按稳定服务端 messageId（或精确 clientMessageId）匹配并消耗对应基准项，防止同行额外无 ID/异 ID 项误用其文本配额
  const matchedBaseIndices = new Set();
  const handledIncomingIndices = new Set();
  for (let i = 0; i < incomingList.length; i++) {
    const iq = incomingList[i];
    if (!iq || typeof iq !== 'object') {
      handledIncomingIndices.add(i);
      continue;
    }
    const iqId = getStableId(iq);
    const iqClientId = getClientQueueId(iq);
    let hit = (iqId && idMap.get(iqId)) || null;
    if (!hit && iqClientId) {
      const cidHit = clientIdMap.get(iqClientId);
      if (cidHit && (!iqId || !getStableId(cidHit.item))) hit = cidHit;
    }
    if (hit && !matchedBaseIndices.has(hit.idx)) {
      matchedBaseIndices.add(hit.idx);
      handledIncomingIndices.add(i);
      mergeMatchedMeta(hit.item, iq, true);
      if (iqId && !getStableId(hit.item)) {
        hit.item.messageId = iqId;
        if (!hit.item.id || isOptimisticQueueId(hit.item.id)) hit.item.id = iqId;
        idMap.set(iqId, hit);
      }
    }
  }

  const unmatchedStableByKey = new Map();
  const unmatchedIdlessByKey = new Map();
  for (let i = 0; i < baseList.length; i++) {
    if (matchedBaseIndices.has(i)) continue;
    const bq = baseList[i];
    if (!bq || typeof bq !== 'object') continue;
    const k = queueMatchKey(bq);
    if (getStableId(bq)) {
      if (!unmatchedStableByKey.has(k)) unmatchedStableByKey.set(k, []);
      unmatchedStableByKey.get(k).push({ item: bq, idx: i });
    } else {
      if (!unmatchedIdlessByKey.has(k)) unmatchedIdlessByKey.set(k, []);
      unmatchedIdlessByKey.get(k).push({ item: bq, idx: i });
    }
  }

  const takeFirstUnmatched = (poolMap, k) => {
    const bucket = poolMap.get(k);
    if (!bucket || !bucket.length) return null;
    while (bucket.length) {
      const cand = bucket.shift();
      if (!matchedBaseIndices.has(cand.idx)) {
        matchedBaseIndices.add(cand.idx);
        return cand;
      }
    }
    return null;
  };

  const upgradeBoundBaseItem = (hit, iq, iqId) => {
    mergeMatchedMeta(hit.item, iq, true);
    hit.item.messageId = iqId;
    if (!hit.item.id || isOptimisticQueueId(hit.item.id)) hit.item.id = iqId;
    const upgradedRec = { item: hit.item, idx: hit.idx };
    idMap.set(iqId, upgradedRec);
    const iqCid = getClientQueueId(iq);
    if (iqCid && !clientIdMap.has(iqCid)) clientIdMap.set(iqCid, upgradedRec);
  };

  // Pass 2a-1：携带稳定 ID 的 incoming 优先按严格 queueMatchKey 绑定无 ID 基准项（绝不让在前的无 ID incoming 抢占合法绑定候选）
  for (let i = 0; i < incomingList.length; i++) {
    if (handledIncomingIndices.has(i)) continue;
    const iq = incomingList[i];
    const iqId = getStableId(iq);
    if (!iqId) continue;
    if (idMap.has(iqId)) {
      handledIncomingIndices.add(i);
      mergeMatchedMeta(idMap.get(iqId).item, iq, false);
      continue;
    }
    const k = queueMatchKey(iq);
    // 携带非空稳定 ID 时，绝不能因文本/图数相同而吞并另一个已有不同稳定 ID 的项；仅可绑定无 ID 项（如 traj 与 Fiber）
    const idlessHit = takeFirstUnmatched(unmatchedIdlessByKey, k);
    if (idlessHit) {
      handledIncomingIndices.add(i);
      upgradeBoundBaseItem(idlessHit, iq, iqId);
    }
  }

  // Pass 2a-2：无稳定 ID 的 incoming 先按严格 queueMatchKey 仅匹配「已有稳定 ID」基准项（不抢占无 ID 基准项，留给 Pass 2b-1 稳定 ID 绑定）
  for (let i = 0; i < incomingList.length; i++) {
    if (handledIncomingIndices.has(i)) continue;
    const iq = incomingList[i];
    if (getStableId(iq)) continue;
    const k = queueMatchKey(iq);
    const stableHit = takeFirstUnmatched(unmatchedStableByKey, k);
    if (stableHit) {
      handledIncomingIndices.add(i);
      mergeMatchedMeta(stableHit.item, iq, false);
    }
  }

  // Pass 2b：构建文本回退池（均检查 matchedBaseIndices）
  const unmatchedStableByTextOnly = new Map();
  const unmatchedIdlessByTextOnly = new Map();
  for (let i = 0; i < baseList.length; i++) {
    if (matchedBaseIndices.has(i)) continue;
    const bq = baseList[i];
    if (!bq || typeof bq !== 'object') continue;
    const txt = normQText(bq);
    if (!txt) continue;
    if (getStableId(bq)) {
      if (!unmatchedStableByTextOnly.has(txt)) unmatchedStableByTextOnly.set(txt, []);
      unmatchedStableByTextOnly.get(txt).push({ item: bq, idx: i });
    } else {
      if (!unmatchedIdlessByTextOnly.has(txt)) unmatchedIdlessByTextOnly.set(txt, []);
      unmatchedIdlessByTextOnly.get(txt).push({ item: bq, idx: i });
    }
  }

  const takeFirstMediaFallback = (poolMap, txt, iq) => {
    const bucket = poolMap.get(txt);
    if (!bucket || !bucket.length) return null;
    const iqImgCnt = getQImgCount(iq);
    const iqHasMedia = hasQMedia(iq);
    for (let bi = 0; bi < bucket.length; bi++) {
      const cand = bucket[bi];
      if (matchedBaseIndices.has(cand.idx)) continue;
      const bqImgCnt = getQImgCount(cand.item);
      const bqHasMedia = hasQMedia(cand.item);
      if ((iqImgCnt === 0 && bqHasMedia) || (bqImgCnt === 0 && iqHasMedia)) {
        bucket.splice(bi, 1);
        matchedBaseIndices.add(cand.idx);
        return cand;
      }
    }
    return null;
  };

  // Pass 2b-1：携带稳定 ID 的 incoming 在无 ID 项消耗无 ID 基准项之前，先完成单侧缺缩略图回退绑定
  for (let i = 0; i < incomingList.length; i++) {
    if (handledIncomingIndices.has(i)) continue;
    const iq = incomingList[i];
    const iqId = getStableId(iq);
    if (!iqId) continue;
    if (idMap.has(iqId)) {
      handledIncomingIndices.add(i);
      mergeMatchedMeta(idMap.get(iqId).item, iq, false);
      continue;
    }
    const txt = normQText(iq);
    const idlessFbHit = txt ? takeFirstMediaFallback(unmatchedIdlessByTextOnly, txt, iq) : null;
    if (idlessFbHit) {
      handledIncomingIndices.add(i);
      upgradeBoundBaseItem(idlessFbHit, iq, iqId);
    }
  }

  // Pass 2a-3：全部稳定 ID 绑定（严格+回退）完成后，无稳定 ID 的 incoming 再按严格 queueMatchKey 匹配剩余无 ID 基准项（保持无 ID 多重集 1 对 1 契约）
  for (let i = 0; i < incomingList.length; i++) {
    if (handledIncomingIndices.has(i)) continue;
    const iq = incomingList[i];
    if (getStableId(iq)) continue;
    const k = queueMatchKey(iq);
    const idlessExactHit = takeFirstUnmatched(unmatchedIdlessByKey, k);
    if (idlessExactHit) {
      handledIncomingIndices.add(i);
      mergeMatchedMeta(idlessExactHit.item, iq, false);
    }
  }

  // Pass 2b-2：无稳定 ID 的 incoming 回退媒体匹配（优先匹配已有稳定 ID 项，再匹配无 ID 项）
  for (let i = 0; i < incomingList.length; i++) {
    if (handledIncomingIndices.has(i)) continue;
    const iq = incomingList[i];
    if (getStableId(iq)) continue;
    const txt = normQText(iq);
    const anyFbHit = txt
      ? (takeFirstMediaFallback(unmatchedStableByTextOnly, txt, iq) || takeFirstMediaFallback(unmatchedIdlessByTextOnly, txt, iq))
      : null;
    if (anyFbHit) {
      handledIncomingIndices.add(i);
      mergeMatchedMeta(anyFbHit.item, iq, false);
    }
  }

  // Pass 3：按原始 incoming 顺序追加真正新增的未匹配项
  for (let i = 0; i < incomingList.length; i++) {
    if (handledIncomingIndices.has(i)) continue;
    const iq = incomingList[i];
    const iqId = getStableId(iq);
    if (iqId && idMap.has(iqId)) {
      mergeMatchedMeta(idMap.get(iqId).item, iq, false);
      continue;
    }
    baseList.push(iq);
    if (iqId) {
      idMap.set(iqId, { item: iq, idx: baseList.length - 1 });
    }
  }
  return baseList;
}

function createConversationHistoryManager() {
  const cache = new Map();
  const pendingMsgCache = new Map();
  const pendingRawUiCache = new Map();
  const lastUserConfigMap = new Map();
  const promptOverrideCache = new Map();
  const incrementalTailMetaMap = new Map();
  const inflightMap = new Map();
  const pendingInflightMap = new Map();
  const fetchGenMap = new Map();
  const invalidatedGenMap = new Map();
  const pendingFetchGenMap = new Map();
  const pendingInvalidatedGenMap = new Map();
  const MAX_CACHE_ENTRIES = 24;
  const MAX_FETCH_GEN_ENTRIES = 2000;
  let globalFetchSeq = 0;
  let globalPendingSeq = 0;

  function buildStepAnchorSig(step) {
    if (!step || typeof step !== 'object') return '';
    const attCount = extractTrajectoryUserAttachments(step.userInput).length;
    const createdAt = String(step.metadata?.createdAt || '').trim();
    return `${String(step.type || '')}|${attCount}|${createdAt}|${formatTrajectoryUserInput(step.userInput).slice(0, 80)}`;
  }

  function setIncrementalTailMeta(sid, meta) {
    if (!sid || !meta) return;
    if (incrementalTailMetaMap.has(sid)) incrementalTailMetaMap.delete(sid);
    incrementalTailMetaMap.set(sid, meta);
    while (incrementalTailMetaMap.size > MAX_CACHE_ENTRIES) {
      const oldestKey = incrementalTailMetaMap.keys().next().value;
      if (oldestKey !== undefined) incrementalTailMetaMap.delete(oldestKey);
      else break;
    }
  }

  function pickTurnAnchorInSteps(stepsList, minAbsoluteOffset = 200, baseOffset = 0) {
    if (!Array.isArray(stepsList) || stepsList.length < 2) return -1;
    const userIndices = [];
    for (let i = stepsList.length - 1; i >= 0; i--) {
      const st = stepsList[i];
      if (!st || st.type !== 'CORTEX_STEP_TYPE_USER_INPUT') continue;
      if (isQueuedTrajectoryUserStep(st)) continue;
      const hasMeaningfulInput = Boolean(formatTrajectoryUserInput(st.userInput) || extractTrajectoryUserAttachments(st.userInput).length > 0);
      if (!hasMeaningfulInput) continue;
      if ((baseOffset + i) >= minAbsoluteOffset && i < stepsList.length) {
        userIndices.push(i);
        if (userIndices.length >= 3) break;
      }
    }
    if (!userIndices.length) return -1;
    // 优先倒数第 3 个用户输入；若距末尾 > 600 步则退而取倒数第 2 个或最后一个
    for (let idx = userIndices.length - 1; idx >= 0; idx--) {
      const cand = userIndices[idx];
      if ((stepsList.length - cand) <= 600 || idx === 0) {
        return cand;
      }
    }
    return userIndices[0];
  }

  function nextPendingGen(sessionId) {
    const next = ++globalPendingSeq;
    if (pendingFetchGenMap.has(sessionId)) pendingFetchGenMap.delete(sessionId);
    pendingFetchGenMap.set(sessionId, next);
    while (pendingFetchGenMap.size > MAX_FETCH_GEN_ENTRIES) {
      const oldestKey = pendingFetchGenMap.keys().next().value;
      if (oldestKey !== undefined) pendingFetchGenMap.delete(oldestKey);
      else break;
    }
    return next;
  }

  function getCachedUserConfig(sessionId) {
    const sid = String(sessionId || '').trim();
    return sid ? (lastUserConfigMap.get(sid) || null) : null;
  }

  async function fetchPendingAgentMessages(sessionId, options = {}) {
    const sid = String(sessionId || '').trim();
    if (!sid || sid === '__new__' || sid === 'new') return null;
    if (typeof options.fetchPendingAgentMessages === 'function') {
      return await options.fetchPendingAgentMessages(sid, options);
    }
    const nowMs = Date.now();
    const forceBypass = Boolean(options.bypassCache || options.bypassHistoryCache);
    const pendingTtlMs = options.busy ? 900 : 2000;
    const cached = pendingMsgCache.get(sid);
    if (!forceBypass && cached && (nowMs - cached.at) < pendingTtlMs) {
      return cached.isNull ? null : cached.list;
    }
    if (!forceBypass && pendingInflightMap.has(sid)) {
      return await pendingInflightMap.get(sid);
    }
    const reqGen = nextPendingGen(sid);
    const workPromise = (async () => {
      const api = await resolveLocalApi(options);
      if (!api || typeof api.callStreamFirstFrame !== 'function') return null;
      const streamTimeoutMs = options.sendFastPath
        ? (options.busy ? 220 : 160)
        : (options.busy ? 750 : 450);
      try {
        const firstFrame = await api.callStreamFirstFrame(
          'StreamAgentStateUpdates',
          {
            conversationId: sid,
            subscriberId: `ag-remote-q-${nowMs}`,
            initialStepsPageBounds: { startIndex: 0, endIndexExclusive: 0 },
            initialGeneratorMetadatasPageBounds: { startIndex: 0, endIndexExclusive: 0 },
            initialExecutorMetadatasPageBounds: { startIndex: 0, endIndexExclusive: 0 }
          },
          streamTimeoutMs
        );
        const latestPendingGen = pendingFetchGenMap.get(sid) || 0;
        const invPendingGen = pendingInvalidatedGenMap.get(sid) || 0;
        const currentCached = pendingMsgCache.get(sid);
        if (
          reqGen < latestPendingGen ||
          reqGen <= invPendingGen ||
          (currentCached && (currentCached.gen || 0) > reqGen)
        ) {
          return (currentCached && (currentCached.gen || 0) > reqGen && !currentCached.isNull && Array.isArray(currentCached.list))
            ? currentCached.list
            : null;
        }
        if (!firstFrame || typeof firstFrame !== 'object' || !hasExplicitPendingAgentMessagesUpdate(firstFrame)) {
          if (pendingMsgCache.size >= MAX_CACHE_ENTRIES && !pendingMsgCache.has(sid)) {
            const oldest = pendingMsgCache.keys().next().value;
            if (oldest !== undefined) pendingMsgCache.delete(oldest);
          }
          const cacheAt = (!firstFrame || typeof firstFrame !== 'object')
            ? (Date.now() - Math.max(0, pendingTtlMs - 1200))
            : Date.now();
          pendingMsgCache.set(sid, { list: null, isNull: true, at: cacheAt, gen: reqGen });
          return null;
        }
        const rawMap = new Map();
        const list = extractPendingAgentMessagesFromUpdate(firstFrame, {
          onRawRecord: (rec) => {
            if (rec?.messageId) rawMap.set(rec.messageId, rec);
          }
        });
        if (invPendingGen > 0 && reqGen > invPendingGen) {
          pendingInvalidatedGenMap.delete(sid);
        }
        if (pendingMsgCache.size >= MAX_CACHE_ENTRIES && !pendingMsgCache.has(sid)) {
          const oldest = pendingMsgCache.keys().next().value;
          if (oldest !== undefined) pendingMsgCache.delete(oldest);
        }
        if (pendingRawUiCache.size >= MAX_CACHE_ENTRIES && !pendingRawUiCache.has(sid)) {
          const oldestRaw = pendingRawUiCache.keys().next().value;
          if (oldestRaw !== undefined) pendingRawUiCache.delete(oldestRaw);
        }
        pendingMsgCache.set(sid, { list, isNull: false, at: Date.now(), gen: reqGen });
        pendingRawUiCache.set(sid, rawMap);
        return list;
      } catch {
        return null;
      } finally {
        if (pendingInflightMap.get(sid) === workPromise) {
          pendingInflightMap.delete(sid);
        }
      }
    })();
    pendingInflightMap.set(sid, workPromise);
    return await workPromise;
  }

  async function resolvePendingMessageForEdit(sessionId, messageId, options = {}) {
    const sid = String(sessionId || '').trim();
    const mid = String(messageId || '').trim();
    if (!sid || !mid) return null;
    const cachedRaw = pendingRawUiCache.get(sid)?.get(mid);
    if (cachedRaw) return cachedRaw;
    const list = await fetchPendingAgentMessages(sid, { ...options, bypassCache: true }).catch(() => null);
    const afterFetchRaw = pendingRawUiCache.get(sid)?.get(mid);
    if (afterFetchRaw) return afterFetchRaw;
    if (Array.isArray(list)) {
      const hit = list.find((item) => item && (String(item.messageId || item.id || '').trim() === mid));
      if (hit) {
        return {
          messageId: mid,
          text: String(hit.text || ''),
          ui: hit.ui || ((Array.isArray(hit.media) || Array.isArray(hit.images) || Array.isArray(hit.items)) ? hit : null),
          hasMedia: Boolean(hit.hasMedia || (Array.isArray(hit.media) && hit.media.length) || (Array.isArray(hit.images) && hit.images.length))
        };
      }
    }
    return null;
  }

  function touchCache(sessionId, rec) {
    if (cache.has(sessionId)) cache.delete(sessionId);
    cache.set(sessionId, rec);
    if (cache.size > MAX_CACHE_ENTRIES) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey !== undefined) cache.delete(oldestKey);
    }
  }

  function nextFetchGen(sessionId) {
    // 使用全局单调递增序号，即使某 sessionId 被 LRU 淘汰后再次请求，也绝不会复用旧代次 1，彻底防止晚归旧请求覆盖新结果
    const next = ++globalFetchSeq;
    if (fetchGenMap.has(sessionId)) fetchGenMap.delete(sessionId);
    fetchGenMap.set(sessionId, next);
    while (fetchGenMap.size > MAX_FETCH_GEN_ENTRIES) {
      const oldestKey = fetchGenMap.keys().next().value;
      if (oldestKey !== undefined) fetchGenMap.delete(oldestKey);
      else break;
    }
    return next;
  }

  function findInflightBySession(sessionId) {
    const prefix = `${sessionId}\n`;
    for (const [key, entry] of inflightMap.entries()) {
      if (key.startsWith(prefix)) return entry;
    }
    return null;
  }

  async function fetchTrajectoryMessages(sessionId, options = {}) {
    const sid = String(sessionId || '').trim();
    if (!sid) return null;
    const customConnect = options.localApiConnect || globalThis.__AG_REMOTE_TEST_API__;
    if (!customConnect && isCatalogTestEnv()) return null;

    const reqSig = String(options.trajSig || '').trim();
    const reqStepCount = reqSig ? (Number(reqSig.split('|')[1]) || 0) : 0;
    const isHeavySession = reqStepCount >= 400 || Boolean(options.singleflightSession);
    const forceBypass = Boolean(options.bypassCache || options.bypassHistoryCache);
    const inflightKey = `${sid}\n${reqSig}`;
    if (!forceBypass) {
      const exactEntry = inflightMap.get(inflightKey);
      const invGen = invalidatedGenMap.get(sid) || 0;
      if (exactEntry && (exactEntry.gen || 0) > invGen) {
        return await exactEntry.promise;
      }
      const anyEntry = findInflightBySession(sid);
      const anyAgeMs = anyEntry ? (Date.now() - (anyEntry.startedAt || 0)) : 0;
      const waitingUpgrade = Boolean(options.waiting && anyEntry && !anyEntry.waiting);
      const canCoalesceCrossSig = Boolean(
        anyEntry &&
        !waitingUpgrade &&
        (anyEntry.gen || 0) > invGen &&
        anyAgeMs < 10000 &&
        (
          reqSig === '' ||
          anyEntry.heavy === true ||
          (isHeavySession && !incrementalTailMetaMap.has(sid)) ||
          (!customConnect && anyAgeMs >= 250)
        )
      );
      if (canCoalesceCrossSig) {
        return await anyEntry.promise;
      }
    }

    const gen = nextFetchGen(sid);
    const startedAt = Date.now();
    const enableTail = !customConnect || options.enableIncrementalTail === true;
    let entry = null;
    const promise = (async () => {
      try {
        if (enableTail && incrementalTailMetaMap.has(sid)) {
          const tailMeta = incrementalTailMetaMap.get(sid);
          if (tailMeta && Number.isInteger(tailMeta.anchorStep) && tailMeta.anchorStep >= 200 && Array.isArray(tailMeta.prefixMessages)) {
            const tailSteps = [];
            let nextOff = tailMeta.anchorStep;
            let reachedEof = false;
            let pageFailed = false;
            for (let page = 0; page < 32; page++) {
              const stepRes = await callLocalLanguageServer(
                'GetCascadeTrajectorySteps',
                { cascadeId: sid, stepOffset: nextOff, trajectoryVerbosity: 3 },
                4000,
                options
              ).catch(() => null);
              if (!stepRes || !Array.isArray(stepRes.steps)) {
                pageFailed = true;
                break;
              }
              const chunk = stepRes.steps;
              if (!chunk.length) {
                reachedEof = true;
                break;
              }
              tailSteps.push(...chunk);
              nextOff += chunk.length;
            }
            if (!pageFailed && reachedEof && (!reqStepCount || nextOff >= reqStepCount) && tailSteps.length > 0 && buildStepAnchorSig(tailSteps[0]) === tailMeta.anchorSig) {
              for (let i = tailSteps.length - 1; i >= 0; i--) {
                const uiCfg = tailSteps[i]?.userInput?.userConfig || tailSteps[i]?.userInput?.lastUserConfig;
                if (uiCfg && typeof uiCfg === 'object') {
                  if (lastUserConfigMap.size >= MAX_CACHE_ENTRIES && !lastUserConfigMap.has(sid)) {
                    const oldest = lastUserConfigMap.keys().next().value;
                    if (oldest !== undefined) lastUserConfigMap.delete(oldest);
                  }
                  lastUserConfigMap.set(sid, uiCfg);
                  break;
                }
              }
              const tailMsgs = extractMessagesFromTrajectorySteps(tailSteps, { lazyHtml: true, stepOffset: tailMeta.anchorStep });
              const queuedMessages = extractQueuedMessagesFromTrajectorySteps(tailSteps, null, { stepOffset: tailMeta.anchorStep });
              const tailInteractions = extractInteractionsFromTrajectorySteps(tailSteps, {
                cascadeId: sid,
                trajectoryId: tailMeta.trajectoryId || '',
                stepOffset: tailMeta.anchorStep
              });
              const pendingPrompts = tailInteractions.pendingPrompts.length > 0
                ? tailInteractions.pendingPrompts
                : extractPendingPromptsFromTrajectorySteps(tailSteps, { stepOffset: tailMeta.anchorStep });
              const tailSubTasks = extractSubagentsAndTasksFromSteps(tailSteps, { nowMs: Date.now() });
              const mergedSubMap = new Map();
              for (const sh of (Array.isArray(tailMeta.prefixSubagentHints) ? tailMeta.prefixSubagentHints : [])) {
                if (sh && sh.id) mergedSubMap.set(sh.id, sh);
              }
              for (const sh of (tailSubTasks.subagentHints || [])) {
                if (sh && sh.id) mergedSubMap.set(sh.id, sh);
              }
              const mergedTaskMap = new Map();
              for (const bt of (Array.isArray(tailMeta.prefixBackgroundTasks) ? tailMeta.prefixBackgroundTasks : [])) {
                const key = String(bt?.taskId || bt?.id || '');
                if (key) mergedTaskMap.set(key, bt);
              }
              for (const bt of (tailSubTasks.backgroundTasks || [])) {
                const key = String(bt?.taskId || bt?.id || '');
                if (key) mergedTaskMap.set(key, bt);
              }
              const fullMsgs = tailMeta.prefixMessages.concat(tailMsgs);
              if (tailSteps.length > 600) {
                const relAnchor = pickTurnAnchorInSteps(tailSteps, 200, tailMeta.anchorStep);
                if (relAnchor > 0) {
                  const promotedSteps = tailSteps.slice(0, relAnchor);
                  const promotedPrefix = tailMeta.prefixMessages.concat(
                    extractMessagesFromTrajectorySteps(promotedSteps, {
                      lazyHtml: true,
                      stepOffset: tailMeta.anchorStep,
                      endFlushTag: String(tailMeta.anchorStep + relAnchor)
                    })
                  );
                  const promotedSubTasks = extractSubagentsAndTasksFromSteps(promotedSteps, { nowMs: Date.now() });
                  const nextPrefSubMap = new Map();
                  for (const sh of (Array.isArray(tailMeta.prefixSubagentHints) ? tailMeta.prefixSubagentHints : [])) {
                    if (sh && sh.id) nextPrefSubMap.set(sh.id, sh);
                  }
                  for (const sh of (promotedSubTasks.subagentHints || [])) {
                    if (sh && sh.id) nextPrefSubMap.set(sh.id, sh);
                  }
                  const nextPrefTaskMap = new Map();
                  for (const bt of (Array.isArray(tailMeta.prefixBackgroundTasks) ? tailMeta.prefixBackgroundTasks : [])) {
                    const key = String(bt?.taskId || bt?.id || '');
                    if (key) nextPrefTaskMap.set(key, bt);
                  }
                  for (const bt of (promotedSubTasks.backgroundTasks || [])) {
                    const key = String(bt?.taskId || bt?.id || '');
                    if (key) nextPrefTaskMap.set(key, bt);
                  }
                  setIncrementalTailMeta(sid, {
                    anchorStep: tailMeta.anchorStep + relAnchor,
                    anchorSig: buildStepAnchorSig(tailSteps[relAnchor]),
                    trajectoryId: tailMeta.trajectoryId || '',
                    prefixMessages: promotedPrefix,
                    prefixSubagentHints: Array.from(nextPrefSubMap.values()),
                    prefixBackgroundTasks: Array.from(nextPrefTaskMap.values())
                  });
                }
              }
              return {
                messages: fullMsgs,
                queuedMessages,
                pendingPrompts,
                pendingApprovals: tailInteractions.pendingApprovals,
                hasWaitingStep: tailInteractions.hasWaitingStep,
                subagentHints: Array.from(mergedSubMap.values()),
                backgroundTasks: Array.from(mergedTaskMap.values()),
                fetchedSig: reqSig,
                gen,
                startedAt
              };
            }
            if (!pageFailed) {
              incrementalTailMetaMap.delete(sid);
            }
          } else {
            incrementalTailMetaMap.delete(sid);
          }
        }

        const res = await callLocalLanguageServer('GetCascadeTrajectory', { cascadeId: sid, trajectoryVerbosity: 3 }, 8000, options);
        const firstSteps = res?.trajectory?.steps;
        if (!Array.isArray(firstSteps)) {
          return { messages: null, queuedMessages: null, pendingPrompts: null, fetchedSig: reqSig, gen, startedAt };
        }
        const allSteps = firstSteps.slice();
        const totalSteps = Number(res?.numTotalSteps || res?.trajectory?.numTotalSteps || 0);
        if (totalSteps > allSteps.length) {
          const maxPages = Math.min(totalSteps + 1, 20000);
          let pagesFetched = 0;
          const probeRes = await callLocalLanguageServer(
            'GetCascadeTrajectorySteps',
            { cascadeId: sid, stepOffset: allSteps.length, trajectoryVerbosity: 3 },
            6000,
            options
          ).catch(() => null);
          const probeChunk = Array.isArray(probeRes?.steps) ? probeRes.steps : [];
          if (probeChunk.length > 0) {
            allSteps.push(...probeChunk);
            pagesFetched += 1;
            const pageSize = probeChunk.length;
            if (pageSize >= 20 && (totalSteps - allSteps.length) > pageSize && pagesFetched < maxPages) {
              const offsets = [];
              for (let off = allSteps.length; off < totalSteps && (pagesFetched + offsets.length) < maxPages; off += pageSize) {
                offsets.push(off);
              }
              if (offsets.length >= 2) {
                const results = new Array(offsets.length);
                let nextIdx = 0;
                const workerCount = Math.min(4, offsets.length);
                await Promise.all(Array.from({ length: workerCount }, async () => {
                  while (true) {
                    const i = nextIdx++;
                    if (i >= offsets.length) break;
                    const pageRes = await callLocalLanguageServer(
                      'GetCascadeTrajectorySteps',
                      { cascadeId: sid, stepOffset: offsets[i], trajectoryVerbosity: 3 },
                      6000,
                      options
                    ).catch(() => null);
                    results[i] = Array.isArray(pageRes?.steps) ? pageRes.steps : [];
                  }
                }));
                pagesFetched += offsets.length;
                for (let i = 0; i < results.length; i++) {
                  const chunk = results[i];
                  if (!chunk || chunk.length === 0) break;
                  allSteps.push(...chunk);
                  if (chunk.length < pageSize) break;
                }
              }
            }
            for (let page = pagesFetched; page < maxPages && allSteps.length < totalSteps; page++) {
              const stepOffset = allSteps.length;
              const pageRes = await callLocalLanguageServer(
                'GetCascadeTrajectorySteps',
                { cascadeId: sid, stepOffset, trajectoryVerbosity: 3 },
                6000,
                options
              ).catch(() => null);
              const chunk = Array.isArray(pageRes?.steps) ? pageRes.steps : [];
              if (!chunk.length) break;
              const prevLen = allSteps.length;
              allSteps.push(...chunk);
              if (allSteps.length <= prevLen) break;
            }
          }
        }
        for (let i = allSteps.length - 1; i >= 0; i--) {
          const uiCfg = allSteps[i]?.userInput?.userConfig || allSteps[i]?.userInput?.lastUserConfig;
          if (uiCfg && typeof uiCfg === 'object') {
            if (lastUserConfigMap.size >= MAX_CACHE_ENTRIES && !lastUserConfigMap.has(sid)) {
              const oldest = lastUserConfigMap.keys().next().value;
              if (oldest !== undefined) lastUserConfigMap.delete(oldest);
            }
            lastUserConfigMap.set(sid, uiCfg);
            break;
          }
        }
        const trajId = String(res?.trajectory?.trajectoryId || res?.trajectoryId || '').trim();
        const trajInteractions = extractInteractionsFromTrajectorySteps(allSteps, {
          cascadeId: sid,
          trajectoryId: trajId
        });
        const subTasksInfo = extractSubagentsAndTasksFromSteps(allSteps, { nowMs: Date.now() });
        const extractedMsgs = extractMessagesFromTrajectorySteps(allSteps, { lazyHtml: true });
        if (enableTail && allSteps.length >= 600) {
          const anchorStep = pickTurnAnchorInSteps(allSteps, 200, 0);
          if (anchorStep >= 200 && anchorStep < allSteps.length) {
            const prefixSlice = allSteps.slice(0, anchorStep);
            const prefixMessages = extractMessagesFromTrajectorySteps(prefixSlice, {
              lazyHtml: true,
              stepOffset: 0,
              endFlushTag: String(anchorStep)
            });
            const prefixSubTasks = extractSubagentsAndTasksFromSteps(prefixSlice, { nowMs: Date.now() });
            setIncrementalTailMeta(sid, {
              anchorStep,
              anchorSig: buildStepAnchorSig(allSteps[anchorStep]),
              trajectoryId: trajId,
              prefixMessages,
              prefixSubagentHints: prefixSubTasks.subagentHints,
              prefixBackgroundTasks: prefixSubTasks.backgroundTasks
            });
          }
        }
        const trajPendingPrompts = trajInteractions.pendingPrompts.length > 0
          ? trajInteractions.pendingPrompts
          : extractPendingPromptsFromTrajectorySteps(allSteps);
        return {
          messages: extractedMsgs,
          queuedMessages: extractQueuedMessagesFromTrajectorySteps(allSteps, res?.trajectory || res),
          pendingPrompts: trajPendingPrompts,
          pendingApprovals: trajInteractions.pendingApprovals,
          hasWaitingStep: trajInteractions.hasWaitingStep,
          subagentHints: subTasksInfo.subagentHints,
          backgroundTasks: subTasksInfo.backgroundTasks,
          fetchedSig: reqSig,
          gen,
          startedAt
        };
      } catch {
        return { messages: null, queuedMessages: null, pendingPrompts: null, pendingApprovals: null, hasWaitingStep: false, subagentHints: null, backgroundTasks: null, fetchedSig: reqSig, gen, startedAt };
      } finally {
        if (inflightMap.get(inflightKey) === entry) {
          inflightMap.delete(inflightKey);
        }
      }
    })();
    const entryHeavy = Boolean(
      options.singleflightSession ||
      (reqStepCount >= 400 && !incrementalTailMetaMap.has(sid))
    );
    entry = { promise, sig: reqSig, gen, startedAt, heavy: entryHeavy, waiting: Boolean(options.waiting) };
    inflightMap.set(inflightKey, entry);
    return await promise;
  }

  async function resolveFullMessages(sessionId, domMessages, options = {}) {
    const sid = String(sessionId || '').trim();
    const domTail = Array.isArray(domMessages) ? domMessages : [];
    if (!sid) {
      return { merged: domTail.map((m, idx) => ({ ...m, msgIndex: idx })), trajMsgs: null, queuedMessages: null, pendingPrompts: null };
    }
    const existing = cache.get(sid);
    const nowMs = Date.now();
    const ttl = options.busy ? 1000 : 3500;
    const trajSig = String(options.trajSig || '').trim();
    const trajStatusPrefix = trajSig ? trajSig.split('|')[0] : '';
    const isCredibleIdleTraj = CREDIBLE_TRAJ_IDLE_STATUSES.has(trajStatusPrefix);
    const knownOldSig = String(existing?.trajSig || '').trim();
    const observedOldSig = String(existing?.observedSig || '').trim();
    const sigMismatch = Boolean(
      trajSig && (
        (knownOldSig && knownOldSig !== trajSig) ||
        (!knownOldSig && observedOldSig && observedOldSig !== trajSig)
      )
    );
    const forceBypass = Boolean(options.bypassCache || options.bypassHistoryCache);
    const hasActiveCachedBgTask = Array.isArray(existing?.backgroundTasks) && existing.backgroundTasks.some(
      (t) => t && t.status === 'running' && t.blockingBackground === true && !t.isDaemon && t.kind !== 'cron'
    );
    const verifiedIdleMatch = Boolean(trajSig && knownOldSig && knownOldSig === trajSig && !options.busy && !hasActiveCachedBgTask);
    const withinTtl = Boolean(existing && existing.at > 0 && (nowMs - existing.at < ttl));
    const trajHit = !forceBypass &&
      Boolean(existing && Array.isArray(existing.trajMsgs)) &&
      !sigMismatch &&
      (verifiedIdleMatch || withinTtl);

    if (trajHit) {
      const trajMsgs = existing.trajMsgs;
      const merged = mergeTrajectoryAndDomMessages(trajMsgs, domTail, {
        busy: Boolean(options.busy),
        isolated: Boolean(options.isolated),
        authoritativeIdle: Boolean(!options.busy && !options.isolated && isCredibleIdleTraj && verifiedIdleMatch)
      });
      // Never extend `at` on cache hits: TTL must measure elapsed time since actual RPC fetch.
      // For unknown-signature warm entries (knownOldSig === ''), record observedSig without promoting it to trajSig.
      const nextObservedSig = knownOldSig ? '' : (observedOldSig || trajSig || '');
      const cachedQueued = Array.isArray(existing.queuedMessages) ? existing.queuedMessages : null;
      const cachedPrompts = Array.isArray(existing.pendingPrompts) ? existing.pendingPrompts : null;
      const cachedApprovals = Array.isArray(existing.pendingApprovals) ? existing.pendingApprovals : null;
      const cachedHasWaiting = Boolean(existing.hasWaitingStep);
      const cachedSubHints = Array.isArray(existing.subagentHints) ? existing.subagentHints : [];
      const cachedBgTasks = Array.isArray(existing.backgroundTasks) ? existing.backgroundTasks : [];
      touchCache(sid, {
        trajMsgs,
        queuedMessages: cachedQueued,
        pendingPrompts: cachedPrompts,
        pendingApprovals: cachedApprovals,
        hasWaitingStep: cachedHasWaiting,
        subagentHints: cachedSubHints,
        backgroundTasks: cachedBgTasks,
        trajSig: knownOldSig,
        observedSig: nextObservedSig,
        domTail: domTail.length ? domTail : (existing?.domTail || []),
        domTailIsolated: domTail.length ? Boolean(options.isolated) : Boolean(existing?.domTailIsolated),
        merged,
        at: existing.at || 0,
        gen: existing.gen || 0
      });
      return { merged, trajMsgs, queuedMessages: cachedQueued, pendingPrompts: cachedPrompts, pendingApprovals: cachedApprovals, hasWaitingStep: cachedHasWaiting, subagentHints: cachedSubHints, backgroundTasks: cachedBgTasks };
    }

    const commitFetchResult = (fetchRes) => {
      const latestExisting = cache.get(sid);
      const latestGen = fetchGenMap.get(sid) || 0;
      const isSuperseded = Boolean(
        !fetchRes ||
        fetchRes.gen < latestGen ||
        (latestExisting?.gen && latestExisting.gen > fetchRes.gen)
      );
      const fetchedMsgs = Array.isArray(fetchRes?.messages) ? fetchRes.messages : null;
      const fetchedQueued = Array.isArray(fetchRes?.queuedMessages) ? fetchRes.queuedMessages : null;
      const fetchedPrompts = Array.isArray(fetchRes?.pendingPrompts) ? fetchRes.pendingPrompts : null;
      const fetchedApprovals = Array.isArray(fetchRes?.pendingApprovals) ? fetchRes.pendingApprovals : null;
      const fetchedHasWaiting = Boolean(fetchRes?.hasWaitingStep);
      const fetchedSubHints = Array.isArray(fetchRes?.subagentHints) ? fetchRes.subagentHints : null;
      const fetchedBgTasks = Array.isArray(fetchRes?.backgroundTasks) ? fetchRes.backgroundTasks : null;
      const trajFetchedFresh = Boolean(fetchedMsgs && fetchRes.fetchedSig === trajSig);

      if (isSuperseded) {
        const invGen = invalidatedGenMap.get(sid) || 0;
        const wasInvalidated = Boolean(fetchRes && fetchRes.gen < invGen);
        const activeTrajMsgs = Array.isArray(latestExisting?.trajMsgs)
          ? latestExisting.trajMsgs
          : (wasInvalidated ? null : (fetchedMsgs || (Array.isArray(existing?.trajMsgs) ? existing.trajMsgs : null)));
        const activeQueued = Array.isArray(latestExisting?.queuedMessages)
          ? latestExisting.queuedMessages
          : (wasInvalidated ? [] : (Array.isArray(fetchedQueued) ? fetchedQueued : (Array.isArray(existing?.queuedMessages) ? existing.queuedMessages : null)));
        const activePrompts = Array.isArray(latestExisting?.pendingPrompts)
          ? latestExisting.pendingPrompts
          : (wasInvalidated ? [] : (fetchedPrompts || (Array.isArray(existing?.pendingPrompts) ? existing.pendingPrompts : null)));
        const activeApprovals = Array.isArray(latestExisting?.pendingApprovals)
          ? latestExisting.pendingApprovals
          : (wasInvalidated ? [] : (fetchedApprovals || (Array.isArray(existing?.pendingApprovals) ? existing.pendingApprovals : null)));
        const activeHasWaiting = latestExisting ? Boolean(latestExisting.hasWaitingStep) : (wasInvalidated ? false : fetchedHasWaiting);
        const activeSubHints = Array.isArray(latestExisting?.subagentHints) ? latestExisting.subagentHints : (fetchedSubHints || []);
        const activeBgTasks = Array.isArray(latestExisting?.backgroundTasks) ? latestExisting.backgroundTasks : (fetchedBgTasks || []);
        const merged = mergeTrajectoryAndDomMessages(activeTrajMsgs, domTail, {
          busy: Boolean(options.busy),
          isolated: Boolean(options.isolated)
        });
        return { merged, trajMsgs: activeTrajMsgs, queuedMessages: activeQueued, pendingPrompts: activePrompts, pendingApprovals: activeApprovals, hasWaitingStep: activeHasWaiting, subagentHints: activeSubHints, backgroundTasks: activeBgTasks };
      }

      const baseRec = latestExisting || existing;
      let trajMsgs = null;
      if (trajFetchedFresh) {
        trajMsgs = fetchedMsgs;
      } else if (baseRec && Array.isArray(baseRec.trajMsgs)) {
        trajMsgs = baseRec.trajMsgs;
      }
      const invGenAfter = invalidatedGenMap.get(sid) || 0;
      const isPendingInvalidation = Boolean(invGenAfter > 0);
      if (trajFetchedFresh && invGenAfter > 0 && fetchRes.gen > invGenAfter) {
        invalidatedGenMap.delete(sid);
      }
      const stillPendingInvalidation = Boolean((invalidatedGenMap.get(sid) || 0) > 0);
      const nextQueued = trajFetchedFresh
        ? (Array.isArray(fetchedQueued) ? fetchedQueued : [])
        : (Array.isArray(baseRec?.queuedMessages) ? baseRec.queuedMessages : (isPendingInvalidation ? [] : null));
      const nextPrompts = trajFetchedFresh
        ? (Array.isArray(fetchedPrompts) ? fetchedPrompts : [])
        : (Array.isArray(baseRec?.pendingPrompts) ? baseRec.pendingPrompts : (isPendingInvalidation ? [] : null));
      const nextApprovals = trajFetchedFresh
        ? (Array.isArray(fetchedApprovals) ? fetchedApprovals : [])
        : (Array.isArray(baseRec?.pendingApprovals) ? baseRec.pendingApprovals : (isPendingInvalidation ? [] : null));
      const nextHasWaiting = trajFetchedFresh
        ? fetchedHasWaiting
        : (isPendingInvalidation ? false : Boolean(baseRec?.hasWaitingStep));
      const nextSubHints = trajFetchedFresh
        ? (fetchedSubHints || [])
        : (Array.isArray(baseRec?.subagentHints) ? baseRec.subagentHints : []);
      const nextBgTasks = trajFetchedFresh
        ? (fetchedBgTasks || [])
        : (Array.isArray(baseRec?.backgroundTasks) ? baseRec.backgroundTasks : []);

      const merged = mergeTrajectoryAndDomMessages(trajMsgs, domTail, {
        busy: Boolean(options.busy),
        isolated: Boolean(options.isolated),
        authoritativeIdle: Boolean(!options.busy && !options.isolated && isCredibleIdleTraj && trajFetchedFresh && !stillPendingInvalidation)
      });
      const nextTrajSig = trajFetchedFresh ? trajSig : String(baseRec?.trajSig || '');
      const nextObservedSig = trajFetchedFresh ? '' : String(baseRec?.observedSig || '');
      const nextAt = trajFetchedFresh ? fetchRes.startedAt : (baseRec?.at || 0);
      const nextGen = trajFetchedFresh ? fetchRes.gen : (baseRec?.gen || 0);
      const persistedTrajMsgs = Array.isArray(trajMsgs)
        ? trajMsgs
        : (Array.isArray(baseRec?.trajMsgs) ? baseRec.trajMsgs : null);
      touchCache(sid, {
        trajMsgs: persistedTrajMsgs,
        queuedMessages: nextQueued,
        pendingPrompts: nextPrompts,
        pendingApprovals: nextApprovals,
        hasWaitingStep: nextHasWaiting,
        subagentHints: nextSubHints,
        backgroundTasks: nextBgTasks,
        trajSig: nextTrajSig,
        observedSig: nextObservedSig,
        domTail: domTail.length ? domTail : (baseRec?.domTail || []),
        domTailIsolated: domTail.length ? Boolean(options.isolated) : Boolean(baseRec?.domTailIsolated),
        merged,
        at: nextAt,
        gen: nextGen
      });
      return { merged, trajMsgs: persistedTrajMsgs, queuedMessages: nextQueued, pendingPrompts: nextPrompts, pendingApprovals: nextApprovals, hasWaitingStep: nextHasWaiting, subagentHints: nextSubHints, backgroundTasks: nextBgTasks };
    };

    const preExistingInflight = !forceBypass ? findInflightBySession(sid) : null;
    const inflightAgeMs = preExistingInflight ? (Date.now() - (preExistingInflight.startedAt || 0)) : 0;
    const fetchPromise = fetchTrajectoryMessages(sid, { ...options, trajSig })
      .then((fetchRes) => commitFetchResult(fetchRes));
    // 防止软预算超时提前返回后，后台拉取偶发异常变成 unhandledRejection
    fetchPromise.catch(() => {});

    const explicitSoftWait = Number(options.softWaitMs);
    let softWaitMs = 0;
    if (Number.isFinite(explicitSoftWait) && explicitSoftWait > 0) {
      softWaitMs = explicitSoftWait;
    } else if (
      !isCatalogTestEnv() &&
      !options.localApiConnect &&
      !globalThis.__AG_REMOTE_TEST_API__ &&
      !options.bypassCache
    ) {
      if (Array.isArray(existing?.trajMsgs)) {
        softWaitMs = 450;
      } else if (domTail.length > 0) {
        softWaitMs = inflightAgeMs >= 250 ? 120 : 500;
      }
      if (options.waiting && (!Array.isArray(existing?.pendingPrompts) || existing.pendingPrompts.length === 0) && softWaitMs > 0 && softWaitMs < 1500) {
        softWaitMs = 1500;
      }
    }

    if (!(softWaitMs > 0)) {
      return await fetchPromise;
    }

    const SOFT_TIMEOUT = Symbol('soft-timeout');
    let softTimer = null;
    const timeoutPromise = new Promise((resolve) => {
      softTimer = setTimeout(() => resolve(SOFT_TIMEOUT), softWaitMs);
      softTimer.unref?.();
    });
    try {
      const raceRes = await Promise.race([fetchPromise, timeoutPromise]);
      if (raceRes !== SOFT_TIMEOUT) {
        return raceRes;
      }
    } finally {
      if (softTimer) clearTimeout(softTimer);
    }

    // 软预算超时后立刻用现有缓存与最新 DOM 尾消息拼装返回，避免阻塞局域网首屏或轮询；后台完成后自动回填缓存
    const latestFallbackRec = cache.get(sid) || existing;
    const fallbackTrajMsgs = Array.isArray(latestFallbackRec?.trajMsgs) ? latestFallbackRec.trajMsgs : null;
    const fallbackQueued = Array.isArray(latestFallbackRec?.queuedMessages) ? latestFallbackRec.queuedMessages : null;
    const fallbackPrompts = Array.isArray(latestFallbackRec?.pendingPrompts) ? latestFallbackRec.pendingPrompts : null;
    const merged = mergeTrajectoryAndDomMessages(fallbackTrajMsgs, domTail, {
      busy: Boolean(options.busy),
      isolated: Boolean(options.isolated)
    });
    return { merged, trajMsgs: fallbackTrajMsgs, queuedMessages: fallbackQueued, pendingPrompts: fallbackPrompts };
  }

  async function warmSession(sessionId, options = {}) {
    const sid = String(sessionId || '').trim();
    if (!sid || sid === 'new') return;
    const existing = cache.get(sid);
    if (existing && Array.isArray(existing.trajMsgs)) return;
    const activeInflight = findInflightBySession(sid);
    if (activeInflight) {
      await activeInflight.promise;
      return;
    }
    const warmSig = String(options.trajSig || '').trim();
    const fetchRes = await fetchTrajectoryMessages(sid, { ...options, trajSig: warmSig });
    if (
      Array.isArray(fetchRes?.messages) &&
      fetchRes.gen === (fetchGenMap.get(sid) || 0) &&
      !cache.get(sid)?.trajMsgs
    ) {
      touchCache(sid, {
        trajMsgs: fetchRes.messages,
        queuedMessages: Array.isArray(fetchRes.queuedMessages) ? fetchRes.queuedMessages : [],
        pendingPrompts: Array.isArray(fetchRes.pendingPrompts) ? fetchRes.pendingPrompts : [],
        trajSig: fetchRes.fetchedSig || '',
        observedSig: '',
        domTail: [],
        domTailIsolated: false,
        merged: [],
        at: fetchRes.startedAt,
        gen: fetchRes.gen
      });
    }
  }

  function normalizePromptOverrideItems(rawPrompts, sid) {
    const list = Array.isArray(rawPrompts) ? rawPrompts : [];
    return list.map((p, idx) => {
      if (!p || typeof p !== 'object') return null;
      const optLabels = Array.isArray(p.options) ? p.options.map((o) => String(o?.label || '').trim()).filter(Boolean) : [];
      const key = p.promptKey && String(p.promptKey).startsWith('traj|')
        ? String(p.promptKey)
        : `traj|ovr|${sid}|${idx}|${String(p.title || '')}|${optLabels.join('\u001f')}`;
      return {
        ...p,
        index: idx,
        id: key,
        promptKey: key,
        source: 'trajectory',
        promptMatch: p.promptMatch || {
          title: String(p.title || ''),
          optionLabels: optLabels,
          multiSelect: Boolean(p.multiSelect)
        }
      };
    }).filter(Boolean);
  }

  function setPromptOverride(sessionId, prompts, trajSig = '') {
    const sid = String(sessionId || '').trim();
    if (!sid) return;
    const normalized = normalizePromptOverrideItems(prompts, sid);
    promptOverrideCache.set(sid, {
      prompts: normalized,
      trajSig: String(trajSig || '').trim(),
      at: Date.now(),
      isSubmittedSuppression: normalized.length === 0
    });
  }

  async function enrichMessages(snap, options = {}) {
    if (!snap || typeof snap !== 'object' || snap.ok === false) return snap;
    const { _activeTrajSig, ...cleanSnap } = snap;
    const sid = String(cleanSnap.sessionId || '').trim();
    const convMatch = sid && Array.isArray(cleanSnap.conversations)
      ? cleanSnap.conversations.find((c) => c && c.id === sid)
      : null;
    const isWaitingSession = Boolean(cleanSnap.status === 'waiting' || convMatch?.status === 'waiting');
    const [{ merged: fullMsgs, trajMsgs, queuedMessages, pendingPrompts: trajPendingPrompts, pendingApprovals: trajPendingApprovals, hasWaitingStep: trajHasWaiting, subagentHints: trajSubHints, backgroundTasks: trajBgTasks }, pendingAgentQueued] = await Promise.all([
      resolveFullMessages(sid, cleanSnap.messages, {
        ...options,
        trajSig: _activeTrajSig || '',
        busy: Boolean(cleanSnap.busy),
        waiting: isWaitingSession,
        isolated: Boolean(cleanSnap.isolated)
      }),
      (!cleanSnap.isNewConversation && !cleanSnap.isolatedError)
        ? fetchPendingAgentMessages(sid, { ...options, busy: Boolean(cleanSnap.busy) }).catch(() => null)
        : Promise.resolve(null)
    ]);
    const rawLimit = options.msgLimit === undefined ? 30 : Math.max(0, Number(options.msgLimit) || 0);
    const startIdx = (rawLimit > 0 && fullMsgs.length > rawLimit) ? (fullMsgs.length - rawLimit) : 0;
    const sliced = ensureMessagesHtmlRendered(fullMsgs.slice(startIdx), trajMsgs);
    const domQueued = (Array.isArray(cleanSnap.queuedMessages) ? cleanSnap.queuedMessages : []).filter((q) => q && q.source === 'dom');
    let effQueued;
    if (Array.isArray(pendingAgentQueued)) {
      const mergedQ = [...pendingAgentQueued];
      if (Array.isArray(queuedMessages) && queuedMessages.length) {
        mergeUniqueQueuedLists(mergedQ, queuedMessages, false);
      }
      if (domQueued.length) {
        mergeUniqueQueuedLists(mergedQ, domQueued, true);
      }
      effQueued = mergedQ;
    } else if (Array.isArray(queuedMessages)) {
      const mergedQ = [...queuedMessages];
      mergeUniqueQueuedLists(mergedQ, domQueued, true);
      effQueued = mergedQ;
    } else {
      effQueued = Array.isArray(cleanSnap.queuedMessages) ? cleanSnap.queuedMessages : [];
    }

    let effPendingPrompts = Array.isArray(cleanSnap.pendingPrompts) ? cleanSnap.pendingPrompts : [];
    const hasLiveTrajPrompts = Array.isArray(trajPendingPrompts) && trajPendingPrompts.length > 0;
    if (effPendingPrompts.length === 0 && sid) {
      const ov = promptOverrideCache.get(sid);
      if (ov) {
        const ageMs = Date.now() - Number(ov.at || 0);
        const expired = ov.isSubmittedSuppression ? ageMs > 3500 : ageMs > 300000;
        const sigChanged = Boolean(ov.trajSig && _activeTrajSig && ov.trajSig !== _activeTrajSig);
        if (expired || sigChanged || (!isWaitingSession && !hasLiveTrajPrompts)) {
          promptOverrideCache.delete(sid);
        } else {
          effPendingPrompts = ov.prompts;
        }
      }
      if (!promptOverrideCache.has(sid) && hasLiveTrajPrompts) {
        effPendingPrompts = trajPendingPrompts;
      }
    }
    const effPendingApprovals = (Array.isArray(trajPendingApprovals) && trajPendingApprovals.length > 0)
      ? trajPendingApprovals
      : (Array.isArray(cleanSnap.pendingApprovals) ? cleanSnap.pendingApprovals : []);
    const effHasWaiting = Boolean(trajHasWaiting || effPendingPrompts.length > 0 || effPendingApprovals.length > 0);
    const activeCatStore = options.catalogStore || defaultCatalogStore;
    const catSubagents = (!cleanSnap.isNewConversation && !cleanSnap.isolatedError && sid && typeof activeCatStore?.listSubagentsForRoot === 'function')
      ? activeCatStore.listSubagentsForRoot(sid, options)
      : [];
    const mergedSubagents = mergeSubagentsWithHints(catSubagents, Array.isArray(trajSubHints) ? trajSubHints : []);
    const effBgTasks = (!cleanSnap.isNewConversation && !cleanSnap.isolatedError && Array.isArray(trajBgTasks)) ? trajBgTasks : [];
    const effActiveBgTasks = effBgTasks.filter(
      (t) => t && t.status === 'running' && t.blockingBackground === true && !t.isDaemon && t.kind !== 'cron'
    );
    const effHasActiveBgTask = !effHasWaiting && effActiveBgTasks.length > 0;
    const effBgTitle = effHasActiveBgTask
      ? String(effActiveBgTasks[0]?.title || cleanSnap.activeBgTaskTitle || '').trim().slice(0, 100)
      : String(cleanSnap.activeBgTaskTitle || '').trim().slice(0, 100);
    let effRunningPhase = effHasWaiting
      ? ''
      : (RUNNING_PHASE_VALUES.has(cleanSnap.runningPhase) ? cleanSnap.runningPhase : (RUNNING_PHASE_VALUES.has(convMatch?.runningPhase) ? convMatch.runningPhase : ''));
    if (effHasActiveBgTask && !effRunningPhase && !cleanSnap.busy) {
      effRunningPhase = 'background';
    }
    let effConversations = cleanSnap.conversations;
    if (effHasWaiting && sid && Array.isArray(cleanSnap.conversations)) {
      effConversations = cleanSnap.conversations.map((c) => (
        c && c.id === sid && (c.status !== 'waiting' || c.runningPhase)
          ? { ...c, status: 'waiting', runningPhase: '', statusLabel: statusToLabel('waiting'), completedUnread: false }
          : c
      ));
    } else if (effHasActiveBgTask && sid && Array.isArray(cleanSnap.conversations)) {
      effConversations = cleanSnap.conversations.map((c) => (
        c && c.id === sid && (c.status === 'idle' || c.status === 'unknown')
          ? {
              ...c,
              status: 'running',
              runningPhase: 'background',
              ...(effBgTitle ? { activeBgTaskTitle: effBgTitle } : {}),
              statusLabel: statusToLabel('running', 'background'),
              completedUnread: false
            }
          : c
      ));
    }
    const effStatusLabel = effHasWaiting
      ? statusToLabel('waiting')
      : (effRunningPhase ? statusToLabel('running', effRunningPhase) : (cleanSnap.statusLabel || ''));
    return {
      ...cleanSnap,
      ...(effHasWaiting ? { busy: false } : {}),
      runningPhase: effRunningPhase,
      ...(effStatusLabel ? { statusLabel: effStatusLabel } : {}),
      ...(effHasActiveBgTask ? { activeBgTaskCount: effActiveBgTasks.length } : {}),
      ...(effRunningPhase === 'background' && effBgTitle ? { activeBgTaskTitle: effBgTitle } : {}),
      ...(effConversations !== cleanSnap.conversations ? { conversations: effConversations } : {}),
      totalMessages: fullMsgs.length,
      messagesStartIndex: startIdx,
      hasEarlierMessages: startIdx > 0,
      historySource: trajMsgs ? 'trajectory' : (cleanSnap.isolatedError ? 'isolated_error' : 'dom'),
      messages: sliced,
      pendingPrompts: effPendingPrompts,
      pendingApprovals: effPendingApprovals,
      queuedMessages: effQueued,
      subagents: mergedSubagents,
      backgroundTasks: effBgTasks
    };
  }

  function markSessionStale(sessionId) {
    const sid = String(sessionId || '').trim();
    if (!sid) return;
    pendingMsgCache.delete(sid);
    pendingRawUiCache.delete(sid);
    pendingInflightMap.delete(sid);
    const invPendingGen = nextPendingGen(sid);
    pendingInvalidatedGenMap.set(sid, invPendingGen);
    const invGen = nextFetchGen(sid);
    invalidatedGenMap.set(sid, invGen);
    const prefix = `${sid}\n`;
    for (const key of Array.from(inflightMap.keys())) {
      if (key.startsWith(prefix)) inflightMap.delete(key);
    }
    const existing = cache.get(sid);
    if (existing) {
      existing.at = 0;
      existing.trajSig = '';
      existing.observedSig = '';
    }
  }

  function invalidateSession(sessionId) {
    const sid = String(sessionId || '').trim();
    if (!sid) return;
    cache.delete(sid);
    incrementalTailMetaMap.delete(sid);
    pendingMsgCache.delete(sid);
    pendingRawUiCache.delete(sid);
    pendingInflightMap.delete(sid);
    const invPendingGen = nextPendingGen(sid);
    pendingInvalidatedGenMap.set(sid, invPendingGen);
    const invGen = nextFetchGen(sid);
    invalidatedGenMap.set(sid, invGen);
    const prefix = `${sid}\n`;
    for (const key of Array.from(inflightMap.keys())) {
      if (key.startsWith(prefix)) inflightMap.delete(key);
    }
  }

  async function getMessagesPage(options = {}) {
    const sid = String(options.sessionId || '').trim();
    if (!sid) return { ok: false, error: '缺少 sessionId 参数' };
    const limit = Math.max(1, Math.min(200, Number.parseInt(options.limit ?? 30, 10) || 30));
    const existing = cache.get(sid);
    const hasBefore = options.before !== undefined && options.before !== null && options.before !== '';
    const parsedBefore = hasBefore ? Number.parseInt(options.before, 10) : NaN;
    if (
      hasBefore &&
      !options.bypassCache &&
      !options.trajSig &&
      existing &&
      Array.isArray(existing.merged) &&
      existing.merged.length > 0 &&
      Number.isFinite(parsedBefore) &&
      parsedBefore > 0 &&
      parsedBefore <= existing.merged.length
    ) {
      const endIdx = parsedBefore;
      const startIdx = Math.max(0, endIdx - limit);
      return {
        ok: true,
        sessionId: sid,
        totalMessages: existing.merged.length,
        startIndex: startIdx,
        endIndex: endIdx,
        hasEarlier: startIdx > 0,
        messages: ensureMessagesHtmlRendered(existing.merged.slice(startIdx, endIdx), existing.trajMsgs)
      };
    }

    const { merged: fullMsgs, trajMsgs } = await resolveFullMessages(sid, existing?.domTail || [], {
      ...options,
      isolated: Boolean(options.isolated || existing?.domTailIsolated)
    });
    const total = fullMsgs.length;
    const rawBefore = hasBefore ? Number.parseInt(options.before, 10) : total;
    const endIdx = Math.max(0, Math.min(total, Number.isFinite(rawBefore) ? rawBefore : total));
    const startIdx = Math.max(0, endIdx - limit);
    return {
      ok: true,
      sessionId: sid,
      totalMessages: total,
      startIndex: startIdx,
      endIndex: endIdx,
      hasEarlier: startIdx > 0,
      messages: ensureMessagesHtmlRendered(fullMsgs.slice(startIdx, endIdx), trajMsgs)
    };
  }

  return {
    enrichMessages,
    getMessagesPage,
    warmSession,
    markSessionStale,
    invalidateSession,
    setPromptOverride,
    getCachedUserConfig,
    fetchPendingAgentMessages,
    resolvePendingMessageForEdit
  };
}

const defaultHistoryManager = createConversationHistoryManager();

function getConversationMessagesPage(options = {}) {
  return defaultHistoryManager.getMessagesPage(options);
}

function warmConversationSession(sessionId, options = {}) {
  return defaultHistoryManager.warmSession(sessionId, options);
}

function buildEnrichFallbackSnapshot(baseSnap) {
  const isIsolatedError = Boolean(baseSnap?.isolatedError);
  const rawMsgs = (!isIsolatedError && Array.isArray(baseSnap?.messages)) ? baseSnap.messages : [];
  const normalizedMsgs = [];
  for (const m of rawMsgs) {
    if (!m || typeof m !== 'object') continue;
    normalizedMsgs.push({
      ...m,
      msgIndex: normalizedMsgs.length
    });
  }
  return {
    ...baseSnap,
    messages: normalizedMsgs,
    historySource: isIsolatedError ? 'isolated_error' : 'dom',
    totalMessages: normalizedMsgs.length,
    messagesStartIndex: 0,
    hasEarlierMessages: false,
    serverBootId: REMOTE_SERVER_BOOT_ID,
    serverBootAt: REMOTE_SERVER_BOOT_AT,
    snapSeq: ++remoteServerSnapSeq
  };
}

async function fetchSnapshotFromTarget(requestedTargetId, snapOptions = {}) {
  const reqConvId = String(snapOptions?.conversationId || '').trim();
  const cachedMeta = (reqConvId && reqConvId !== '__new__' && typeof defaultCatalogStore?.getCachedTrajectoryMeta === 'function')
    ? defaultCatalogStore.getCachedTrajectoryMeta(reqConvId)
    : null;
  const serializedOpts = JSON.stringify({
    conversationId: reqConvId,
    clientId: String(snapOptions?.clientId || '').trim(),
    ...(cachedMeta?.trajSig ? { trajSig: cachedMeta.trajSig } : {}),
    ...(cachedMeta?.stepCount > 0 ? { knownStepCount: cachedMeta.stepCount } : {}),
    ...(cachedMeta?.status ? { knownStatus: cachedMeta.status } : {}),
    ...(cachedMeta?.title ? { knownTitle: cachedMeta.title } : {})
  });
  const expr = `(async () => {
    const fnAsync = window.__AGEnhancer?.getMobileSnapshotAsync;
    if (typeof fnAsync === 'function') {
      return await fnAsync(${serializedOpts});
    }
    const fn = window.__AGEnhancer?.getMobileSnapshot;
    if (typeof fn !== 'function') {
      return { ok: false, error: '电脑端增强组件尚未就绪，请在 Antigravity 窗口中重新开启套件或稍等 2 秒重试' };
    }
    return fn();
  })()`;
  const { value: snap, target, windows } = await evalInPickedTarget(requestedTargetId, expr, 7000, {
    idempotent: true,
    pickTarget: snapOptions?.pickTarget,
    evalInTarget: snapOptions?.evalInTarget
  });
  if (!snap || typeof snap !== 'object') {
    throw new Error('未能读取电脑端会话画面，请确认 Antigravity 已打开');
  }
  const baseSnap = {
    ...snap,
    currentTargetId: target.id,
    windows
  };
  const enrichFn = typeof snapOptions?.enrichSnapshot === 'function' ? snapOptions.enrichSnapshot : enrichSnapshotWithCatalog;
  try {
    return await enrichFn(baseSnap, snapOptions);
  } catch {
    return buildEnrichFallbackSnapshot(baseSnap);
  }
}

async function performActionInTarget(payload, options = {}) {
  return await enqueueRemoteAction(async () => {
    const act = String(payload?.action || '').trim();
    const warmId = (act === 'switch-conversation' && payload?.id && String(payload.id).trim() !== 'new' && String(payload.id).trim() !== 'follow-desktop')
      ? String(payload.id).trim()
      : '';
    const warmPromise = warmId
      ? defaultHistoryManager.warmSession(warmId).catch(() => null)
      : Promise.resolve();
    const serialized = JSON.stringify(payload || {});
    const expr = `(async () => {
      const fn = window.__AGEnhancer?.performMobileAction;
      if (typeof fn !== 'function') {
        return { ok: false, error: '电脑端远程控制暂未就绪，请确认 Antigravity 窗口已打开并重新加载套件' };
      }
      return await fn(${serialized});
    })()`;
    const defaultActionTimeoutMs = (act === 'respond-prompt' || act === 'send') ? 10000 : 6000;
    const actionTimeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : defaultActionTimeoutMs;
    const { value: actionResult, target } = await evalInPickedTarget(payload?.targetId, expr, actionTimeoutMs, {
      idempotent: false,
      pickTarget: options.pickTarget,
      evalInTarget: options.evalInTarget
    });
    if (act === 'upload-image' || act === 'remove-uploaded-attachment') {
      return {
        ok: Boolean(actionResult?.ok),
        actionResult: actionResult || null,
        snapshot: null
      };
    }
    const settleMs = (act === 'switch-conversation' || act === 'new-conversation')
      ? (actionResult?.verifiedState ? 45 : 180)
      : (act === 'select-model' ? 120 : (act === 'send' ? 30 : 80));
    await Promise.all([new Promise((r) => setTimeout(r, settleMs)), warmPromise]);
    const snapConvId = act === 'switch-conversation'
      ? (payload?.id && payload.id !== 'new' && payload.id !== 'follow-desktop' ? String(payload.id) : '')
      : (act === 'new-conversation'
        ? ''
        : (act === 'send' && actionResult?.createdConversationId
          ? String(actionResult.createdConversationId)
          : (payload?.conversationId ? String(payload.conversationId) : '')));
    const isPromptOrApprovalAct = act === 'respond-prompt' || act === 'click-approval';
    if (act === 'send' && snapConvId && snapConvId !== '__new__') {
      defaultHistoryManager.markSessionStale?.(snapConvId);
    } else if (isPromptOrApprovalAct && actionResult?.ok && snapConvId && snapConvId !== '__new__') {
      defaultHistoryManager.invalidateSession?.(snapConvId);
    }
    if (act === 'respond-prompt' && actionResult?.ok && snapConvId && snapConvId !== '__new__') {
      if (actionResult.isBackgroundSwitch || !Array.isArray(actionResult.nextPrompts) || actionResult.nextPrompts.length === 0) {
        const curMeta = defaultCatalogStore.getCachedTrajectoryMeta?.(snapConvId);
        const curSig = String(curMeta?.trajSig || '').trim();
        const nextList = Array.isArray(actionResult.nextPrompts) ? actionResult.nextPrompts : [];
        defaultHistoryManager.setPromptOverride?.(snapConvId, nextList, curSig);
      }
    }
    const snapshot = await fetchSnapshotFromTarget(target.id, {
      convLimit: 100,
      conversationId: snapConvId,
      clientId: payload?.clientId ? String(payload.clientId) : '',
      bypassCache: isPromptOrApprovalAct || act === 'select-model',
      bypassHistoryCache: act === 'send' || isPromptOrApprovalAct,
      bypassCatalogCache: act === 'switch-conversation' || act === 'new-conversation' || isPromptOrApprovalAct,
      ...(act === 'send' ? { softWaitMs: 280, sendFastPath: true } : {})
    }).catch(() => null);
    return {
      ok: Boolean(actionResult?.ok),
      actionResult: actionResult || null,
      snapshot
    };
  });
}

// ==================== 移动端极速 PWA HTML & 资源（已拆分至 src/remote/ui/ 运行时加载拼装） ====================

function buildMobileAppHtml() {
  return buildMobileAppHtmlFromUi({
    mobileUiVersion: MOBILE_UI_VERSION,
    defaultQuickPrompts: DEFAULT_REMOTE_QUICK_PROMPTS,
    builtinPoolDefs: REMOTE_BUILTIN_POOL_DEFS,
    builtinSlashCommands: BUILTIN_SLASH_COMMANDS
  });
}

// ==================== HTTP 服务器管理器（双栈监听，入口强制仅放行本机及内网私网/Tailscale 来源） ====================

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let len = 0;
    let settled = false;
    const finishErr = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };
    req.on('data', (chunk) => {
      if (settled) return;
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk));
      len += buf.length;
      if (len > MAX_ACTION_BODY_BYTES) {
        try { req.pause(); } catch {}
        finishErr(Object.assign(new Error('请求体过大'), { status: 413 }));
        return;
      }
      chunks.push(buf);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      try {
        const raw = chunks.length ? Buffer.concat(chunks, len).toString('utf8') : '';
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(Object.assign(new Error('JSON 格式错误'), { status: 400 }));
      }
    });
    req.on('close', () => {
      if (!settled && !req.complete) {
        finishErr(Object.assign(new Error('请求连接已中断'), { status: 400 }));
      }
    });
    req.on('error', finishErr);
  });
}

function isAllowedPrivateOrigin(rawOrigin, extraOrigin = '', allowedTailscaleDnsName = null) {
  if (!rawOrigin || typeof rawOrigin !== 'string') return false;
  try {
    const u = new URL(rawOrigin);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    const extraOrigins = Array.isArray(extraOrigin) ? extraOrigin : [extraOrigin];
    for (const eo of extraOrigins) {
      if (!eo) continue;
      try {
        const eu = new URL(eo);
        if (u.origin === eu.origin) return true;
      } catch {}
    }
    const cleanHost = String(u.hostname || '').replace(/^\[|\]$/g, '').toLowerCase();
    if (!cleanHost) return false;
    if (u.protocol === 'https:' && cleanHost.endsWith('.trycloudflare.com')) return true;
    if (cleanHost === 'localhost' || cleanHost.endsWith('.local')) return true;
    if (cleanHost.endsWith('.ts.net')) {
      const rawAllowed = (allowedTailscaleDnsName !== null && allowedTailscaleDnsName !== undefined)
        ? allowedTailscaleDnsName
        : detectHostIdentityMeta().tailscaleDnsName;
      const candidateList = Array.isArray(rawAllowed) ? rawAllowed : [rawAllowed];
      const normalizedSet = new Set(
        candidateList
          .map((item) => String(item || '').replace(/\.+$/, '').trim().toLowerCase())
          .filter(Boolean)
      );
      return normalizedSet.has(cleanHost);
    }
    return isAllowedPrivateAddress(cleanHost);
  } catch {
    return false;
  }
}

// ==================== Cloudflare Tunnel 管理 (免登录 Quick Tunnel + 自有账号 Named Tunnel) ====================

function getCloudflaredInstallGuide(platform = process.platform) {
  const commands = {
    darwin: 'brew install cloudflared',
    win32: 'winget install --id Cloudflare.cloudflared',
    linux: 'mkdir -p ~/.local/bin && curl -fsSL https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 -o ~/.local/bin/cloudflared && chmod +x ~/.local/bin/cloudflared'
  };
  const key = commands[platform] ? platform : 'linux';
  return {
    platform: key,
    command: commands[key],
    commands
  };
}

const cloudflaredBinCache = { key: null, path: '', checkedAt: 0 };

function resolveCloudflaredBinary() {
  const customEnv = String(process.env.AG_CLOUDFLARED_BIN || '').trim();
  const now = Date.now();
  if (cloudflaredBinCache.key === customEnv) {
    const ttl = cloudflaredBinCache.path ? 300000 : 60000;
    if ((now - cloudflaredBinCache.checkedAt) < ttl) {
      if (!cloudflaredBinCache.path || fs.existsSync(cloudflaredBinCache.path)) {
        return cloudflaredBinCache.path;
      }
    }
  }
  const cacheResult = (binPath) => {
    cloudflaredBinCache.key = customEnv;
    cloudflaredBinCache.path = binPath;
    cloudflaredBinCache.checkedAt = Date.now();
    return binPath;
  };
  const candidates = [];
  if (customEnv) candidates.push(customEnv);
  if (process.platform === 'win32') {
    candidates.push(
      path.join(process.env['ProgramFiles'] || 'C:\\Program Files', 'cloudflared', 'cloudflared.exe'),
      path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'cloudflared', 'cloudflared.exe'),
      path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WinGet', 'Links', 'cloudflared.exe')
    );
  } else {
    candidates.push(
      '/opt/homebrew/bin/cloudflared',
      '/usr/local/bin/cloudflared',
      path.join(os.homedir(), '.local', 'bin', 'cloudflared'),
      '/usr/bin/cloudflared'
    );
  }
  for (const p of candidates) {
    if (!p) continue;
    try {
      if (fs.existsSync(p) && fs.statSync(p).isFile()) return cacheResult(p);
    } catch {}
  }
  try {
    const cmd = process.platform === 'win32' ? 'where' : 'which';
    const out = execFileSync(cmd, ['cloudflared'], {
      timeout: 600,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore']
    }).split(/\r?\n/)[0]?.trim();
    if (out && fs.existsSync(out)) return cacheResult(out);
  } catch {}
  return cacheResult('');
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function writeTunnelStateFile(payload) {
  const stPath = getTunnelStatePath();
  safeWriteJsonSync(stPath, payload, { indent: 2 });
  try {
    fs.chmodSync(stPath, 0o600);
  } catch {}
}

function removeTunnelStateFile() {
  try {
    const stPath = getTunnelStatePath();
    if (fs.existsSync(stPath)) fs.unlinkSync(stPath);
  } catch {}
}

function reapStaleCloudflaredPid() {
  const stPath = getTunnelStatePath();
  const loaded = safeReadJsonSync(stPath, null);
  if (!loaded.ok || !loaded.data || !Number.isInteger(loaded.data.pid)) {
    removeTunnelStateFile();
    return false;
  }
  const pid = loaded.data.pid;
  if (!isPidAlive(pid)) {
    removeTunnelStateFile();
    return false;
  }
  let shouldKill = process.platform === 'win32';
  if (!shouldKill) {
    try {
      const cmdline = execFileSync('ps', ['-p', String(pid), '-o', 'command='], {
        timeout: 600,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore']
      }).trim();
      shouldKill = /cloudflared/i.test(cmdline);
    } catch {}
  }
  if (shouldKill) {
    try { process.kill(pid, 'SIGTERM'); } catch {}
  }
  removeTunnelStateFile();
  return shouldKill;
}

function readPersistedTunnelStatus() {
  const cfg = loadOrCreateRemoteConfig();
  if (!cfg.tunnelEnabled) {
    return {
      enabled: false,
      mode: cfg.tunnelMode,
      state: 'stopped',
      pid: null,
      publicUrl: '',
      error: '',
      binaryAvailable: Boolean(resolveCloudflaredBinary())
    };
  }
  if (cfg.tunnelMode === 'external') {
    const hostCheck = validateTunnelHostname(cfg.tunnelHostname);
    if (hostCheck.ok) {
      return {
        enabled: true,
        mode: 'external',
        state: 'running',
        pid: null,
        publicUrl: hostCheck.origin,
        error: '',
        binaryAvailable: Boolean(resolveCloudflaredBinary())
      };
    }
    return {
      enabled: true,
      mode: 'external',
      state: 'error',
      pid: null,
      publicUrl: '',
      error: hostCheck.error || '请先填写有效的外部托管固定域名 (https://...)',
      binaryAvailable: Boolean(resolveCloudflaredBinary())
    };
  }
  const loaded = safeReadJsonSync(getTunnelStatePath(), null);
  if (loaded.ok && loaded.data && Number.isInteger(loaded.data.pid) && isPidAlive(loaded.data.pid)) {
    return {
      enabled: true,
      mode: normalizeTunnelMode(loaded.data.mode),
      state: loaded.data.state || 'running',
      pid: loaded.data.pid,
      publicUrl: String(loaded.data.publicUrl || ''),
      error: String(loaded.data.error || ''),
      binaryAvailable: Boolean(resolveCloudflaredBinary())
    };
  }
  return {
    enabled: true,
    mode: cfg.tunnelMode,
    state: 'stopped',
    pid: null,
    publicUrl: '',
    error: '',
    binaryAvailable: Boolean(resolveCloudflaredBinary())
  };
}

function resolveEmptyCloudflaredConfigPath(options = {}) {
  const plat = options.platform || process.platform;
  if (plat !== 'win32') {
    if (fs.existsSync('/dev/null')) {
      return { ok: true, path: '/dev/null', error: '' };
    }
  }
  const baseDir = options.baseDir || path.dirname(getRemoteConfigPath());
  const candidates = [path.join(baseDir, '.cloudflared-empty.yml')];
  if (options.fallbackDir !== null) {
    const fbDir = options.fallbackDir || os.tmpdir();
    if (fbDir && fbDir !== baseDir) {
      candidates.push(path.join(fbDir, 'ag-cloudflared-empty.yml'));
    }
  }
  let lastErr = '';
  for (const emptyPath of candidates) {
    try {
      const dir = path.dirname(emptyPath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(emptyPath, '', 'utf8');
      const st = fs.statSync(emptyPath);
      if (st.isFile() && st.size === 0) {
        return { ok: true, path: emptyPath, error: '' };
      }
      lastErr = `隔离配置文件非空 (size=${st.size})`;
    } catch (err) {
      lastErr = err?.message || String(err || 'unknown error');
    }
  }
  return {
    ok: false,
    path: '',
    error: `无法创建 cloudflared 隔离空配置文件（${lastErr || '写入失败'}），已中止启动以避免误读宿主机 ~/.cloudflared/config.yml`
  };
}

function createCloudflareTunnelController(getPort) {
  let child = null;
  let state = 'stopped';
  let publicUrl = '';
  let errorMsg = '';
  let mode = 'quick';
  let killEscalationTimer = null;
  let autoRetryTimer = null;
  let consecutiveFailures = 0;
  let lastAutoRetryAt = 0;

  const clearAutoRetryTimer = () => {
    if (autoRetryTimer) {
      clearTimeout(autoRetryTimer);
      autoRetryTimer = null;
    }
  };

  const scheduleAutoRetry = () => {
    clearAutoRetryTimer();
    if (process.env.AG_REMOTE_SKIP_PROBES === '1' || state === 'stopped') return;
    const cfgNow = loadOrCreateRemoteConfig();
    if (!cfgNow.tunnelEnabled) return;
    if (/(?:Token 无效|请先填写有效|未检测到 cloudflared|隔离空配置文件)/i.test(errorMsg || '')) return;
    if (consecutiveFailures >= 5) return;
    const delay = Math.min(30000, 3000 * Math.pow(2, consecutiveFailures));
    consecutiveFailures += 1;
    autoRetryTimer = setTimeout(() => {
      autoRetryTimer = null;
      if (state !== 'error') return;
      const curCfg = loadOrCreateRemoteConfig();
      if (!curCfg.tunnelEnabled) return;
      lastAutoRetryAt = Date.now();
      void start(curCfg);
    }, delay);
    autoRetryTimer.unref?.();
  };

  const getStatus = () => {
    const cfg = loadOrCreateRemoteConfig();
    return {
      enabled: Boolean(cfg.tunnelEnabled),
      mode: cfg.tunnelMode || mode,
      state,
      pid: (child && child.pid && isPidAlive(child.pid)) ? child.pid : null,
      publicUrl: state === 'running' ? publicUrl : '',
      error: errorMsg,
      binaryAvailable: Boolean(resolveCloudflaredBinary())
    };
  };

  const stop = async () => {
    clearAutoRetryTimer();
    consecutiveFailures = 0;
    if (killEscalationTimer) {
      clearTimeout(killEscalationTimer);
      killEscalationTimer = null;
    }
    const target = child;
    child = null;
    state = 'stopped';
    publicUrl = '';
    errorMsg = '';
    removeTunnelStateFile();
    if (target && !target.killed) {
      await new Promise((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          resolve();
        };
        target.once('exit', finish);
        try { target.kill('SIGTERM'); } catch { finish(); }
        killEscalationTimer = setTimeout(() => {
          try { target.kill('SIGKILL'); } catch {}
          finish();
        }, 450);
        killEscalationTimer.unref?.();
      });
    }
    return getStatus();
  };

  const start = async (overrideCfg = null) => {
    clearAutoRetryTimer();
    let cfg = overrideCfg || loadOrCreateRemoteConfig();
    mode = normalizeTunnelMode(cfg.tunnelMode);
    if (!cfg.tunnelEnabled) {
      return await stop();
    }
    if (mode === 'external') {
      if (child) await stop();
      mode = 'external';
      const hostCheck = validateTunnelHostname(cfg.tunnelHostname);
      if (!hostCheck.ok) {
        state = 'error';
        publicUrl = '';
        errorMsg = !String(cfg.tunnelHostname || '').trim()
          ? '请先填写有效的外部托管固定域名 (https://...)'
          : hostCheck.error;
        removeTunnelStateFile();
        return getStatus();
      }
      state = 'running';
      publicUrl = hostCheck.origin;
      errorMsg = '';
      consecutiveFailures = 0;
      writeTunnelStateFile({
        pid: null,
        mode: 'external',
        state: 'running',
        publicUrl,
        error: '',
        startedAt: Date.now()
      });
      return getStatus();
    }
    const bin = resolveCloudflaredBinary();
    if (!bin) {
      const installGuide = getCloudflaredInstallGuide();
      state = 'error';
      publicUrl = '';
      errorMsg = `未检测到 cloudflared（可执行 ${installGuide.command} 安装）`;
      return getStatus();
    }
    if (mode === 'named') {
      const hostCheck = validateTunnelHostname(cfg.tunnelHostname);
      if (!hostCheck.ok) {
        state = 'error';
        publicUrl = '';
        errorMsg = !String(cfg.tunnelHostname || '').trim()
          ? '请先填写有效的 Cloudflare 固定域名 (https://...) 与 Tunnel Token'
          : hostCheck.error;
        return getStatus();
      }
      const tokCheck = validateCloudflareTunnelToken(cfg.tunnelToken);
      if (!tokCheck.ok) {
        state = 'error';
        publicUrl = '';
        errorMsg = !String(cfg.tunnelToken || '').trim()
          ? '请先填写有效的 Cloudflare 固定域名 (https://...) 与 Tunnel Token'
          : tokCheck.error;
        return getStatus();
      }
      if (tokCheck.token && tokCheck.token !== cfg.tunnelToken) {
        cfg = { ...cfg, tunnelToken: tokCheck.token };
      }
    }

    if (child) await stop();
    mode = normalizeTunnelMode(cfg.tunnelMode);
    state = 'starting';
    publicUrl = '';
    errorMsg = '';

    const port = Number(typeof getPort === 'function' ? getPort() : cfg.port) || DEFAULT_REMOTE_PORT;
    const emptyCfg = resolveEmptyCloudflaredConfigPath();
    if (!emptyCfg.ok || !emptyCfg.path) {
      state = 'error';
      publicUrl = '';
      errorMsg = emptyCfg.error || '无法创建 cloudflared 隔离空配置文件，已中止启动';
      return getStatus();
    }
    const args = mode === 'named'
      ? ['tunnel', '--config', emptyCfg.path, '--no-autoupdate', '--edge-ip-version', '4', '--protocol', 'http2', 'run']
      : ['tunnel', '--config', emptyCfg.path, '--no-autoupdate', '--edge-ip-version', '4', '--protocol', 'http2', '--url', `http://127.0.0.1:${port}`];

    const childEnv = { ...process.env };
    const appendNoProxy = (cur) => {
      const base = String(cur || '').trim();
      const parts = base ? base.split(',').map((s) => s.trim()).filter(Boolean) : [];
      for (const local of ['127.0.0.1', 'localhost', '::1']) {
        if (!parts.includes(local)) parts.push(local);
      }
      return parts.join(',');
    };
    childEnv.NO_PROXY = appendNoProxy(childEnv.NO_PROXY);
    childEnv.no_proxy = appendNoProxy(childEnv.no_proxy);
    try {
      const proxyCfg = detectProxyConfig();
      const proxyUrl = proxyCfg?.httpProxy || proxyCfg?.allProxy || proxyCfg?.url;
      if (proxyCfg?.enabled && proxyUrl && !childEnv.HTTPS_PROXY && !childEnv.https_proxy) {
        childEnv.HTTPS_PROXY = proxyUrl;
        childEnv.HTTP_PROXY = proxyUrl;
      }
    } catch {}
    if (mode === 'named') {
      childEnv.TUNNEL_TOKEN = cfg.tunnelToken;
    }

    return await new Promise((resolve) => {
      let settled = false;
      let quickUrlCandidate = '';
      let quickRegistered = false;
      const markQuickRunning = (urlStr) => {
        if (!urlStr || child !== spawned) return;
        publicUrl = urlStr;
        state = 'running';
        errorMsg = '';
        consecutiveFailures = 0;
        writeTunnelStateFile({
          pid: spawned.pid,
          mode,
          state,
          publicUrl,
          error: '',
          startedAt: Date.now()
        });
        clearTimeout(waitTimer);
        settle();
      };
      const settle = () => {
        if (settled) return;
        if (mode === 'quick' && quickUrlCandidate && state === 'starting' && child === spawned && !errorMsg) {
          publicUrl = quickUrlCandidate;
          state = 'running';
          consecutiveFailures = 0;
          writeTunnelStateFile({
            pid: spawned.pid,
            mode,
            state,
            publicUrl,
            error: '',
            startedAt: Date.now()
          });
        }
        settled = true;
        resolve(getStatus());
      };

      const waitTimer = setTimeout(settle, 9000);
      waitTimer.unref?.();

      const spawned = spawn(bin, args, {
        stdio: ['ignore', 'pipe', 'pipe'],
        env: childEnv,
        windowsHide: true
      });
      child = spawned;
      let lastErrLine = '';

      const handleChunk = (buf) => {
        if (child !== spawned) return;
        const text = String(buf || '');
        const cleanLines = text
          .replace(/\x1b\[[0-9;]*m/g, '')
          .replace(/\beyJ[A-Za-z0-9+/_-]{8,}=*(?:\.[A-Za-z0-9+/_-]+=*)*/g, '[REDACTED]')
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
        for (const line of cleanLines) {
          if (/\b(?:ERR|FTL|FATAL)\b/i.test(line) || /\bfailed to\b/i.test(line)) {
            lastErrLine = line.replace(/^\d{4}-\d{2}-\d{2}T\S+\s+(?:ERR|FTL)\s*/i, '').slice(0, 180);
          }
        }
        if (mode === 'quick') {
          const m = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com\b/i);
          if (m) {
            quickUrlCandidate = m[0];
          }
          if (/Registered tunnel connection|Connection [0-9a-f-]+ registered/i.test(text)) {
            quickRegistered = true;
          }
          if (quickUrlCandidate && quickRegistered) {
            markQuickRunning(quickUrlCandidate);
          } else {
            const mErr = text.match(/failed to request quick Tunnel:\s*([^\r\n]+)/i);
            if (mErr) errorMsg = `Cloudflare 临时隧道连接失败: ${mErr[1].trim()}`;
          }
        } else {
          if (/Registered tunnel connection|Connection [0-9a-f-]+ registered/i.test(text)) {
            publicUrl = cfg.tunnelHostname;
            state = 'running';
            errorMsg = '';
            consecutiveFailures = 0;
            writeTunnelStateFile({
              pid: spawned.pid,
              mode,
              state,
              publicUrl,
              error: '',
              startedAt: Date.now()
            });
            clearTimeout(waitTimer);
            settle();
          } else if (/(?:failed to unmarshal|Provided Tunnel token is not valid|Unauthorized|ERR .*token)/i.test(text)) {
            errorMsg = 'Cloudflare Tunnel Token 无效或已被吊销';
          }
        }
      };

      spawned.stdout?.on('data', handleChunk);
      spawned.stderr?.on('data', handleChunk);

      spawned.once('error', (err) => {
        if (child !== spawned) return;
        child = null;
        const wasStopped = state === 'stopped';
        state = 'error';
        publicUrl = '';
        errorMsg = err?.message || '启动 cloudflared 失败';
        removeTunnelStateFile();
        clearTimeout(waitTimer);
        settle();
        if (!wasStopped) scheduleAutoRetry();
      });

      spawned.once('exit', (code) => {
        if (child !== spawned) return;
        child = null;
        const wasStopped = state === 'stopped';
        if (!wasStopped) {
          state = 'error';
          publicUrl = '';
          if (!errorMsg) {
            errorMsg = lastErrLine
              ? `cloudflared 异常退出: ${lastErrLine}`
              : `cloudflared 意外退出 (code=${code ?? 'signal'})`;
          }
        }
        removeTunnelStateFile();
        clearTimeout(waitTimer);
        settle();
        if (!wasStopped) scheduleAutoRetry();
      });
    });
  };

  const ensureRunning = () => {
    const cfg = loadOrCreateRemoteConfig();
    if (!cfg.tunnelEnabled) return getStatus();
    if (state === 'running' || state === 'starting') return getStatus();
    const now = Date.now();
    if (state === 'error' && now - lastAutoRetryAt < 8000) return getStatus();
    lastAutoRetryAt = now;
    void start(cfg);
    return getStatus();
  };

  return {
    start,
    stop,
    getStatus,
    ensureRunning,
    configure: async (patch = {}) => {
      if (patch.tailscaleCustomHost !== undefined && String(patch.tailscaleCustomHost || '').trim()) {
        const tsCheck = validateTailscaleCustomHost(patch.tailscaleCustomHost);
        if (!tsCheck.ok) {
          return { ...getStatus(), validationError: tsCheck.error };
        }
      }
      const prevCfg = loadOrCreateRemoteConfig();
      const patchCh = (patch.enabledChannels && typeof patch.enabledChannels === 'object') ? patch.enabledChannels : {};
      const nextTunnelEnabled = patch.enabled !== undefined
        ? Boolean(patch.enabled)
        : (patch.tunnelEnabled !== undefined
            ? Boolean(patch.tunnelEnabled)
            : (typeof patchCh.tunnel === 'boolean' ? patchCh.tunnel : prevCfg.tunnelEnabled));
      const nextModeRaw = patch.tunnelMode !== undefined ? patch.tunnelMode : prevCfg.tunnelMode;
      const nextMode = normalizeTunnelMode(nextModeRaw);
      const touchesTunnel = patch.enabled !== undefined
        || patch.tunnelEnabled !== undefined
        || patch.tunnelMode !== undefined
        || patch.tunnelHostname !== undefined
        || patch.tunnelToken !== undefined
        || typeof patchCh.tunnel === 'boolean';

      let validationError = '';
      if (nextMode !== 'external' && patch.tunnelToken !== undefined && String(patch.tunnelToken || '').trim()) {
        const tokCheck = validateCloudflareTunnelToken(patch.tunnelToken);
        if (!tokCheck.ok) validationError = tokCheck.error;
      }
      if (!validationError && touchesTunnel && nextTunnelEnabled && nextMode === 'external') {
        const hostRaw = patch.tunnelHostname !== undefined ? patch.tunnelHostname : prevCfg.tunnelHostname;
        const hostCheck = validateTunnelHostname(hostRaw);
        if (!hostCheck.ok) {
          validationError = !String(hostRaw || '').trim()
            ? '请先填写有效的外部托管固定域名 (https://...)'
            : hostCheck.error;
        }
      }
      if (!validationError && touchesTunnel && nextTunnelEnabled && nextMode === 'named') {
        const hostRaw = patch.tunnelHostname !== undefined ? patch.tunnelHostname : prevCfg.tunnelHostname;
        const hostCheck = validateTunnelHostname(hostRaw);
        if (!hostCheck.ok) {
          validationError = hostCheck.error;
        } else {
          const effTokenRaw = patch.tunnelToken !== undefined ? patch.tunnelToken : prevCfg.tunnelToken;
          const tokCheck = validateCloudflareTunnelToken(effTokenRaw);
          if (!tokCheck.ok) {
            validationError = !String(effTokenRaw || '').trim()
              ? '请粘贴 Cloudflare Tunnel Token 或 cloudflared service install 命令'
              : tokCheck.error;
          }
        }
      }
      if (validationError) {
        if (child) await stop();
        state = 'error';
        publicUrl = '';
        errorMsg = validationError;
        return getStatus();
      }

      const nextCfg = saveRemoteTunnelConfig(patch);
      if (!nextCfg.tunnelEnabled) {
        await stop();
        return getStatus();
      }
      const tunnelConfigChanged = prevCfg.tunnelEnabled !== nextCfg.tunnelEnabled
        || prevCfg.tunnelMode !== nextCfg.tunnelMode
        || prevCfg.tunnelHostname !== nextCfg.tunnelHostname
        || prevCfg.tunnelToken !== nextCfg.tunnelToken;
      if (!tunnelConfigChanged && (state === 'running' || state === 'starting')) {
        errorMsg = '';
        return getStatus();
      }
      if (!touchesTunnel && !tunnelConfigChanged) {
        return getStatus();
      }
      await stop();
      return await start(nextCfg);
    }
  };
}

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
let cachedTailscaleBin = '';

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
          if (!customExec) cachedTailscaleBin = bin;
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
        const { collectTokenHistoryAsync } = require('./meter-collector');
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
  const getCachedUsageSummary = async () => {
    const now = Date.now();
    if (cachedUsageData && (now - cachedUsageAt) < 15000) {
      return extractCompactUsageSummary(cachedUsageData);
    }
    if (typeof options.getUsageData !== 'function' && typeof options.fetchSnapshot === 'function') {
      return null;
    }
    if (!usageRefreshPromise && (now - usageAttemptedAt) < 15000) {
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

  const extractReplyPreviewFromMessages = (messages) => {
    if (!Array.isArray(messages) || !messages.length) return '';
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (!m) continue;
      if (m.role === 'user') break;
      if (m.role === 'assistant' && String(m.text || '').trim()) {
        return sanitizeNotificationPreview(m.text, 150, 420);
      }
    }
    return '';
  };

  const extractReplyPreviewFromStepList = (steps) => {
    if (!Array.isArray(steps) || !steps.length) return '';
    const msgs = extractMessagesFromTrajectorySteps(steps, { lazyHtml: true });
    const fromMsgs = extractReplyPreviewFromMessages(msgs);
    if (fromMsgs) return fromMsgs;
    for (let i = steps.length - 1; i >= 0; i--) {
      const st = steps[i];
      if (!st || typeof st !== 'object') continue;
      if (st.userInput || String(st.type || '').toUpperCase().includes('USER_INPUT')) break;
      const pr = st.plannerResponse;
      if (pr && typeof pr === 'object') {
        if (String(st.status || '').trim() === 'CORTEX_STEP_STATUS_ERROR') continue;
        const raw = String(pr.modifiedResponse ?? pr.response ?? '').trim();
        if (raw) {
          return sanitizeNotificationPreview(raw, 150, 420);
        }
      }
    }
    return '';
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
    const priorityFetch = [];
    const secondaryFetch = [];
    const nowHydrate = Date.now();
    for (const c of convList) {
      if (!c || !c.id || c.id === '__new__') continue;
      if (c.lastReplyPreview || c.waitingSummary) continue;
      const isPendingTransition = pendingSet.has(c.id);
      const needsSummary = isPendingTransition || c.completedUnread === true || c.status === 'waiting';
      if (!needsSummary) continue;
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
    const toFetch = priorityFetch.concat(secondaryFetch);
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
            if (!tailSteps.length) {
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
              rememberConvNotifyNeg(turnKey, isPendingTrans ? 2000 : 12000);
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
    pushWatcherTimer = setInterval(() => {
      try {
        const info = webPushManager.getPublicInfo();
        if (!info.prefs?.enabled || info.subscriptionCount <= 0) return;
      } catch {
        return;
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
  const resolveWaitqConversationBusy = async (sessionId) => {
    if (typeof options.isConversationBusy === 'function') {
      return await options.isConversationBusy(sessionId);
    }
    const sid = String(sessionId || '').trim();
    if (!sid) return 'unknown';
    let convList = null;
    try {
      if (typeof options.pollConversations === 'function') {
        convList = await options.pollConversations({ force: false });
      } else if (typeof options.fetchSnapshot === 'function') {
        const snapObj = await options.fetchSnapshot({ bypassCache: false }).catch(() => null);
        if (snapObj && Array.isArray(snapObj.conversations)) convList = snapObj.conversations;
      } else {
        const enriched = await enrichSnapshotWithCatalog({ ok: true, conversations: [] }, {
          bypassCache: false,
          catalogStore: options.catalogStore
        }).catch(() => null);
        if (enriched && Array.isArray(enriched.conversations)) convList = enriched.conversations;
      }
    } catch {
      convList = null;
    }
    if (!Array.isArray(convList)) return 'unknown';
    const hit = convList.find((c) => c && c.id === sid);
    if (!hit) return 'unknown';
    if (hit.status === 'running') return 'running';
    if (hit.status === 'waiting') return 'waiting';
    if (hit.status === 'idle') return 'idle';
    return 'unknown';
  };
  const lockWaitQueueController = options.lockWaitQueueController || createLockWaitQueueController({
    getConfig: getEffectiveWaitqConfig,
    isConversationBusy: resolveWaitqConversationBusy,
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
    const readUiPrefsForRemote = () => {
      if (typeof options.getRemoteSettings === 'function') {
        const custom = options.getRemoteSettings() || {};
        const ui = (custom.uiPreferences && typeof custom.uiPreferences === 'object') ? custom.uiPreferences : custom;
        const cleanCustom = Array.isArray(ui.quickPrompts) ? sanitizeRemoteQuickPromptsList(ui.quickPrompts) : null;
        return {
          longFold: ui.longFold !== false,
          showApiReferenceCost: ui.showApiReferenceCost !== false,
          transcriptSearch: ui.transcriptSearch !== false,
          autoCompact: ui.autoCompact !== false,
          autoAccept: ui.autoAccept === true,
          quickAutoSendBuiltin: ui.quickAutoSendBuiltin !== false,
          quickPool: sanitizeRemoteQuickPool(ui.quickPool),
          customQuickPrompts: (Array.isArray(cleanCustom) && cleanCustom.length > 0) ? cleanCustom : null
        };
      }
      return resolveCachedRemoteExtendedPrefs();
    };
    const remoteUiPrefs = readUiPrefsForRemote();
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
      ...(pushPubInfo?.prefs ? { pushPrefs: pushPubInfo.prefs } : {}),
      waitQueueSummary: (() => {
        try {
          const wSum = lockWaitQueueController.getSummary();
          return {
            configured: Boolean(wSum?.configured),
            enabled: Boolean(wSum?.enabled),
            paused: Boolean(wSum?.paused),
            waitingCount: Number(wSum?.waitingCount || 0)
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

  // 按客户端 IP 统计失败 Token 次数（60 秒窗口内失败 12 次触发限流 429）
  const failedAuthMap = new Map();
  const RATE_LIMIT_WINDOW_MS = 60000;
  const RATE_LIMIT_MAX_FAILS = 12;

  const isRateLimited = (clientKey) => {
    const rec = failedAuthMap.get(clientKey);
    if (!rec) return false;
    if (Date.now() - rec.windowStart > RATE_LIMIT_WINDOW_MS) {
      failedAuthMap.delete(clientKey);
      return false;
    }
    return rec.count >= RATE_LIMIT_MAX_FAILS;
  };

  const recordAuthFailure = (clientKey) => {
    const now = Date.now();
    if (failedAuthMap.size > 512) {
      for (const [k, v] of failedAuthMap.entries()) {
        if (now - v.windowStart > RATE_LIMIT_WINDOW_MS) failedAuthMap.delete(k);
      }
    }
    const prev = failedAuthMap.get(clientKey);
    if (!prev || now - prev.windowStart > RATE_LIMIT_WINDOW_MS) {
      failedAuthMap.set(clientKey, { count: 1, windowStart: now });
    } else {
      prev.count += 1;
    }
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

  const httpHandler = async (req, res) => {
    const config = getActiveConfig();
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    const HTML_CSP = "default-src 'self'; script-src 'unsafe-inline'; worker-src 'self'; style-src 'unsafe-inline'; img-src 'self' data: blob: http: https:; frame-src 'self' blob: data:; connect-src 'self' http: https:; base-uri 'none'; frame-ancestors 'none'";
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
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-AG-Remote-Token, X-AG-Device-Id, X-AG-Client-Id, X-AG-Order-Scope, X-AG-Device-Hint, X-AG-Device-Fp, X-AG-Probe');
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

    const fromLoopback = !remoteIp || isLoopbackIp(remoteIp);
    const clientKey = String((fromLoopback && req.headers['cf-connecting-ip']) || normalizeRemoteIp(remoteIp) || 'unknown');
    if (isRateLimited(clientKey)) {
      res.writeHead(429, { 'Content-Type': 'application/json; charset=utf-8', 'Retry-After': '60' });
      res.end(JSON.stringify({ ok: false, error: '配对口令尝试失败次数过多，请等待 60 秒后再试。' }));
      return;
    }

    const { token, fromQuery, fromCookie, uiVersion } = extractRequestToken(req, urlObj);
    const authed = timingSafeTokenMatch(token, config.token);
    if (!authed) {
      recordAuthFailure(clientKey);
      if (pathname.startsWith('/api/')) {
        res.writeHead(401, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({ ok: false, error: '未授权，请在终端运行 ag-context-meter remote 重新扫码' }));
      } else {
        res.writeHead(401, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': HTML_CSP });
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

    const secureAttr = isHttpsForwarded ? '; Secure' : '';
    const cookiesToSet = [];
    if (fromQuery) {
      cookiesToSet.push(`ag_remote_token=${encodeURIComponent(config.token)}; Path=/; HttpOnly; SameSite=Lax${secureAttr}; Max-Age=31536000`);
    }

    const isProbeReq = urlObj.searchParams.get('probe') === '1' || String(req.headers['x-ag-probe'] || '').trim() === '1';
    if (!isProbeReq && (pathname === '/' || pathname === '/api/ping' || pathname === '/api/snapshot' || pathname === '/api/action')) {
      recordPairedDeviceAccess(req, config.token, Date.now(), activeTunnelUrl);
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

    if (req.method === 'GET' && pathname === '/api/media') {
      const rawMediaPath = urlObj.searchParams.get('path') || '';
      const checked = resolveSafeLocalMediaPath(rawMediaPath, options.mediaOptions || {});
      if (!checked.ok) {
        res.writeHead(checked.status || 403, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: false, error: checked.error }));
        return;
      }
      try {
        const buf = fs.readFileSync(checked.realPath);
        const asciiName = checked.baseName.replace(/[^\x20-\x7E]/g, '_').replace(/["\\\r\n]/g, '_') || 'file';
        const utf8Name = encodeURIComponent(checked.baseName);
        const disp = checked.forceAttachment
          ? `attachment; filename="${asciiName}"; filename*=UTF-8''${utf8Name}`
          : `inline; filename="${asciiName}"; filename*=UTF-8''${utf8Name}`;
        res.writeHead(200, {
          'Content-Type': checked.contentType,
          'Content-Length': String(buf.length),
          'Content-Disposition': disp,
          'Content-Security-Policy': "default-src 'none'; sandbox",
          'Cache-Control': 'private, max-age=300',
          'X-Content-Type-Options': 'nosniff'
        });
        res.end(buf);
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify({ ok: false, error: err?.message || '读取本地文件失败' }));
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
        const session = clientId ? getOrCreateClientSession(clientId, config.token) : null;
        const targetId = urlObj.searchParams.get('targetId') || session?.targetId || '';
        let convId = (urlObj.searchParams.get('conversationId') || session?.conversationId || '').trim();
        if (
          convId === '__new__' &&
          session &&
          !session.draftNewIsolated &&
          session.conversationId &&
          session.conversationId !== '__new__'
        ) {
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
        const session = clientId ? getOrCreateClientSession(clientId, config.token) : null;
        const hasExplicitTarget = urlObj.searchParams.has('targetId');
        const hasExplicitConv = urlObj.searchParams.has('conversationId');
        const targetId = hasExplicitTarget
          ? (urlObj.searchParams.get('targetId') || '')
          : (session?.targetId || '');
        let reqConvId = hasExplicitConv
          ? (urlObj.searchParams.get('conversationId') || '').trim()
          : (session?.conversationId || '');
        if (
          reqConvId === '__new__' &&
          session &&
          !session.draftNewIsolated &&
          session.conversationId &&
          session.conversationId !== '__new__'
        ) {
          reqConvId = session.conversationId;
        }
        if (session) {
          if (hasExplicitTarget && targetId !== session.targetId) {
            session.targetId = targetId;
            session.navEpoch = (session.navEpoch || 0) + 1;
          }
          if (hasExplicitConv) {
            if (reqConvId !== session.conversationId) {
              session.navEpoch = (session.navEpoch || 0) + 1;
            }
            session.conversationId = reqConvId;
            if (reqConvId !== '__new__') {
              session.draftNewIsolated = false;
              session.draftBlankWorkspace = false;
              session.draftSendPending = false;
              session.draftSendPendingAt = 0;
              session.draftSendInflight = false;
              session.draftProjectId = '';
              session.draftProjectName = '';
              session.draftPendingUploads = [];
            }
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
        const isIsolatedNewDraft = Boolean(session?.draftNewIsolated && reqConvId === '__new__');
        let snap = await fetchSnapshot(targetId, { conversationId: reqConvId, clientId, convLimit, msgLimit: isIsolatedNewDraft ? 0 : msgLimit });
        if (isIsolatedNewDraft && snap && snap.ok !== false) {
          const draftPid = String(session.draftProjectId || '').trim();
          let reconciledId = '';
          if (session.draftSendPending && !session.draftSendInflight) {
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
          if (reconciledId) {
            session.draftNewIsolated = false;
            session.draftBlankWorkspace = false;
            session.draftSendPending = false;
            session.draftSendPendingAt = 0;
            session.draftSendInflight = false;
            session.draftProjectId = '';
            session.draftProjectName = '';
            session.draftPendingUploads = [];
            session.conversationId = reconciledId;
            const boundSnap = await fetchSnapshot(targetId, {
              conversationId: reconciledId,
              clientId,
              convLimit,
              msgLimit,
              bypassCache: true,
              bypassCatalogCache: true
            }).catch(() => null);
            snap = (boundSnap && boundSnap.ok !== false)
              ? boundSnap
              : { ...snap, isolated: false, isNewConversation: false, sessionId: reconciledId, activeConversationId: reconciledId };
          } else {
            snap = buildIsolatedDraftSnapshot(
              snap,
              draftPid,
              session.draftProjectName || '',
              Boolean(session.draftBlankWorkspace && !draftPid)
            );
          }
        }
        if (session && snap && snap.ok !== false) {
          if (!session.targetId && snap.currentTargetId) session.targetId = snap.currentTargetId;
          if (!session.conversationId && (snap.activeConversationId || snap.sessionId)) {
            session.conversationId = String(snap.activeConversationId || snap.sessionId || '');
          }
        }
        if (snap && snap.ok !== false && Array.isArray(snap.conversations)) {
          snap = {
            ...snap,
            conversations: await hydrateConversationsForNotifications(snap.conversations, snap, { maxWaitMs: 450 })
          };
        }
        if (
          reqConvId &&
          reqConvId !== '__new__' &&
          reqConvId !== 'new' &&
          snap &&
          snap.ok !== false &&
          snap.isolatedError === true
        ) {
          const warnMsg = String(snap.isolationWarning || '');
          const isTransientErr = /timeout|timed?\s*out|busy|offline|econn|aborted|unavailable|not\s+ready|network(?:\s+error)?|net[_\s-]?error|socket(?:\s+hang\s+up)?|hang\s*up|disconnect(?:ed)?|fetch\s+failed|connection\s+(?:lost|reset|refused|closed|error)|etimedout|enotfound|ehostunreach|epipe|eai_again|未就绪|连接|暂未|超时|网络|断连|重启/i.test(warnMsg);
          if (!isTransientErr) {
            const isExplicitConvNotFound = Boolean(
              snap.cascadeNotFound === true ||
              snap.conversationNotFound === true ||
              /(?:\b(?:cascade|conversation|session|trajectory)\b[^.\n]{0,36}\b(?:not[_\s-]?found|does\s+not\s+exist|deleted)\b|(?:未找到|不存在|已删除)(?:目标|该)?(?:对话|会话)|(?:目标|该)?(?:对话|会话)(?:不存在|已删除|未找到))/i.test(warnMsg)
            );
            let missingInCatalog = false;
            if (!isExplicitConvNotFound && Array.isArray(snap.conversations) && snap.conversations.length > 0) {
              const inActiveList = snap.conversations.some((c) => c && c.id === reqConvId);
              if (!inActiveList) {
                let liveTrajChecked = false;
                const liveOutcome = await callLsRpcDetailed('GetAllCascadeTrajectories', {}, Math.min(2000, rpcTimeoutMs), { idempotent: true });
                if (liveOutcome && liveOutcome.ok && liveOutcome.result && typeof liveOutcome.result === 'object') {
                  liveTrajChecked = true;
                  if (isAuthoritativeTrajectoryResponse(liveOutcome.result)) {
                    const liveSummaries = liveOutcome.result.trajectorySummaries || liveOutcome.result.trajectories;
                    if (!Object.prototype.hasOwnProperty.call(liveSummaries, reqConvId)) {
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
                      const inCatalog = fullCat.conversations.some((c) => c.id === reqConvId);
                      if (!inCatalog) missingInCatalog = true;
                    }
                  }
                }
              }
            }
            if (isExplicitConvNotFound || missingInCatalog) {
              snap = { ...snap, conversationMissing: true };
              if (session && session.conversationId === reqConvId) {
                session.conversationId = '';
                session.navEpoch = (session.navEpoch || 0) + 1;
              }
            }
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
        const session = clientId ? getOrCreateClientSession(clientId, config.token) : null;
        const activeCatStore = options.catalogStore || defaultCatalogStore;
        const catOpts = options.catalogOptions || {};
        const rawTargetCid = String(payload?.conversationId || payload?.id || '').trim();
        if (rawTargetCid && activeCatStore.isSideQuestionId?.(rawTargetCid, catOpts)) {
          throw Object.assign(new Error('副问题不支持在主会话列表修改或归档，请在父会话的 BTW 面板中查看或删除'), { status: 400 });
        }
        if (rawTargetCid && activeCatStore.isSubagentId?.(rawTargetCid, catOpts)) {
          throw Object.assign(new Error('子任务会话不支持从主会话列表单独修改或归档'), { status: 400 });
        }
        const result = await updateRemoteConversation(payload, {
          ...(options.localApiConnect ? { localApiConnect: options.localApiConnect } : {}),
          ...(typeof options.callLanguageServer === 'function' ? { callLanguageServer: options.callLanguageServer } : {})
        });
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
        const session = clientId ? getOrCreateClientSession(clientId, config.token) : null;
        const activeCatStore = options.catalogStore || defaultCatalogStore;
        const catOpts = options.catalogOptions || {};
        const rawTargetCid = String(payload?.conversationId || payload?.id || '').trim();
        if (rawTargetCid && activeCatStore.isSideQuestionId?.(rawTargetCid, catOpts)) {
          throw Object.assign(new Error('副问题请在父会话的 BTW 面板中删除'), { status: 400 });
        }
        if (rawTargetCid && activeCatStore.isSubagentId?.(rawTargetCid, catOpts)) {
          throw Object.assign(new Error('子任务会话不支持从主会话列表单独删除'), { status: 400 });
        }
        const result = await deleteRemoteConversation(payload, {
          ...(options.localApiConnect ? { localApiConnect: options.localApiConnect } : {}),
          ...(typeof options.callLanguageServer === 'function' ? { callLanguageServer: options.callLanguageServer } : {})
        });
        const cid = result.conversationId;
        activeCatStore.removeConversationFromCatalog?.(cid, options.catalogOptions || {});
        historyManager.invalidateSession?.(cid);
        for (const s of remoteClientSessions.values()) {
          if (s && s.conversationId === cid) {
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
        const session = clientId ? getOrCreateClientSession(clientId, config.token) : null;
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
        const result = lockWaitQueueController.enqueueItem(payload || {});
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
      let uiPrefs;
      if (typeof options.getRemoteSettings === 'function') {
        const custom = options.getRemoteSettings() || {};
        const src = (custom.uiPreferences && typeof custom.uiPreferences === 'object') ? custom.uiPreferences : custom;
        const cleanCustom = Array.isArray(src.quickPrompts) ? sanitizeRemoteQuickPromptsList(src.quickPrompts) : null;
        uiPrefs = {
          longFold: src.longFold !== false,
          showApiReferenceCost: src.showApiReferenceCost !== false,
          transcriptSearch: src.transcriptSearch !== false,
          autoCompact: src.autoCompact !== false,
          autoAccept: src.autoAccept === true,
          quickAutoSendBuiltin: src.quickAutoSendBuiltin !== false,
          quickPool: sanitizeRemoteQuickPool(src.quickPool),
          customQuickPrompts: (Array.isArray(cleanCustom) && cleanCustom.length > 0) ? cleanCustom : null
        };
      } else {
        uiPrefs = resolveCachedRemoteExtendedPrefs();
      }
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
          isDefaultQuickPrompts: !uiPrefs.customQuickPrompts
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
            const collector = require('./meter-collector');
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
        const session = clientId ? getOrCreateClientSession(clientId, config.token) : null;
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
            session.conversationId = String(snapshot?.activeConversationId || snapshot?.sessionId || '__new__');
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
        const session = clientId ? getOrCreateClientSession(clientId, config.token) : null;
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

        const bumpNavEpoch = (sess) => {
          if (sess) sess.navEpoch = (sess.navEpoch || 0) + 1;
        };
        const clearDraftNew = (sess) => {
          if (!sess) return;
          sess.draftNewIsolated = false;
          sess.draftBlankWorkspace = false;
          sess.draftSendPending = false;
          sess.draftSendPendingAt = 0;
          sess.draftSendInflight = false;
          sess.draftProjectId = '';
          sess.draftProjectName = '';
          sess.draftPendingUploads = [];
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
            const snap = await fetchSnapshot(effectiveTargetId, { clientId, convLimit: 100, msgLimit: 30 });
            if (session && snap && snap.ok !== false && (snap.activeConversationId || snap.sessionId)) {
              session.conversationId = String(snap.activeConversationId || snap.sessionId || '');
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
            const snap = await fetchSnapshot(effectiveTargetId, {
              conversationId: nextId,
              clientId,
              convLimit: 100,
              msgLimit: 30
            });
            const usageSummary = (snap && snap.ok !== false && !snap.usageSummary) ? await getCachedUsageSummary() : null;
            const enriched = enrichSnapshotPayload(snap, config, activeTunnelUrl, clientId, usageSummary);
            sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
              ok: Boolean(snap && snap.ok !== false),
              actionResult: { ok: Boolean(snap && snap.ok !== false), id: nextId, isolated: true },
              snapshot: enriched
            }));
            return;
          }
          if (payload?.isolated === true) {
            const draftPid = String(payload?.projectId || '').trim();
            const draftName = String(payload?.projectName || '').trim();
            const draftBlank = Boolean(payload?.blankWorkspace === true && !draftPid);
            if (session) {
              session.conversationId = '__new__';
              session.draftNewIsolated = true;
              session.draftBlankWorkspace = draftBlank;
              session.draftSendPending = false;
              session.draftSendPendingAt = 0;
              session.draftSendInflight = false;
              session.draftProjectId = draftPid;
              session.draftProjectName = draftName;
              session.draftPendingUploads = [];
              bumpNavEpoch(session);
              if (payload?.targetId) session.targetId = effectiveTargetId;
            }
            const baseSnap = await fetchSnapshot(effectiveTargetId, {
              conversationId: '__new__',
              clientId,
              convLimit: 100,
              msgLimit: 0
            });
            const draftSnap = buildIsolatedDraftSnapshot(baseSnap, draftPid, draftName, draftBlank);
            const usageSummary = (draftSnap && draftSnap.ok !== false && !draftSnap.usageSummary) ? await getCachedUsageSummary() : null;
            const enriched = enrichSnapshotPayload(draftSnap, config, activeTunnelUrl, clientId, usageSummary);
            sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
              ok: Boolean(draftSnap && draftSnap.ok !== false),
              actionResult: { ok: Boolean(draftSnap && draftSnap.ok !== false), id: '__new__', projectId: draftPid, blankWorkspace: draftBlank, isolated: true, deferred: true },
              snapshot: enriched
            }));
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
            const draftPid = String(payload?.projectId || '').trim();
            const draftName = String(payload?.projectName || '').trim();
            const draftBlank = Boolean(payload?.blankWorkspace === true && !draftPid);
            if (session) {
              session.conversationId = '__new__';
              session.draftNewIsolated = true;
              session.draftBlankWorkspace = draftBlank;
              session.draftSendPending = false;
              session.draftSendPendingAt = 0;
              session.draftSendInflight = false;
              session.draftProjectId = draftPid;
              session.draftProjectName = draftName;
              session.draftPendingUploads = [];
              bumpNavEpoch(session);
              if (payload?.targetId) session.targetId = effectiveTargetId;
            }
            const baseSnap = await fetchSnapshot(effectiveTargetId, {
              conversationId: '__new__',
              clientId,
              convLimit: 100,
              msgLimit: 0
            });
            const draftSnap = buildIsolatedDraftSnapshot(baseSnap, draftPid, draftName, draftBlank);
            const usageSummary = (draftSnap && draftSnap.ok !== false && !draftSnap.usageSummary) ? await getCachedUsageSummary() : null;
            const enriched = enrichSnapshotPayload(draftSnap, config, activeTunnelUrl, clientId, usageSummary);
            sendPayload(req, res, 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, JSON.stringify({
              ok: Boolean(draftSnap && draftSnap.ok !== false),
              actionResult: { ok: Boolean(draftSnap && draftSnap.ok !== false), id: '__new__', projectId: draftPid, blankWorkspace: draftBlank, isolated: true, deferred: true },
              snapshot: enriched
            }));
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
            session.conversationId = String(newResult?.snapshot?.activeConversationId || newResult?.snapshot?.sessionId || '__new__');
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
                  }
                  result.snapshot = null;
                  result.staleNavigation = true;
                } else {
                  clearDraftNew(session);
                  if (session) session.conversationId = createdCid;
                  // 若补拉快照失败则置空 snapshot，严禁把桌面原会话 snapshot 返回给前端
                  result.snapshot = boundSnap || null;
                }
              } else {
                // 路由尚未确认新会话 ID：禁止清除草稿或回退绑定桌面旧会话，标记待确认以防重试重复发送
                if (session) {
                  session.draftPendingUploads = [];
                  session.draftSendPending = true;
                  session.draftSendPendingAt = Date.now();
                }
                if (result.actionResult && typeof result.actionResult === 'object') {
                  result.actionResult.pendingConfirmation = true;
                }
                result.snapshot = session
                  ? buildIsolatedDraftSnapshot(
                      result.snapshot || { ok: true, projects: [], conversations: [] },
                      draftPidForSend,
                      session.draftProjectName || '',
                      Boolean(session.draftBlankWorkspace && !draftPidForSend)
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
  const prevToken = trackedDeviceToken;
  const cfg = loadOrCreateRemoteConfig({ resetToken });
  if (resetToken || (prevToken && cfg.token && prevToken !== cfg.token)) {
    clearQrSvgCache();
  }
  if (resetToken) {
    pairedDevicesMap.clear();
    remoteClientSessions.clear();
    trackedDeviceToken = cfg.token;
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

if (require.main === module) {
  const rawArgs = process.argv.slice(2);
  const args = new Set(rawArgs);
  const tIdx = rawArgs.indexOf('--tunnel');
  const tunnelAction = (tIdx >= 0 && rawArgs[tIdx + 1]) ? String(rawArgs[tIdx + 1]).trim().toLowerCase() : '';
  if (args.has('--print-info')) {
    printRemoteCli({
      resetToken: args.has('--reset-token'),
      jsonMode: args.has('--json'),
      tunnelAction
    });
  } else {
    startMobileRemoteServer();
  }
}

module.exports = {
  DEFAULT_REMOTE_PORT,
  loadOrCreateRemoteConfig,
  saveRemoteTunnelConfig,
  saveRemoteLockWaitQueueConfig,
  resumeRemoteConversation,
  extractCloudflareTunnelToken,
  validateCloudflareTunnelToken,
  validateTunnelHostname,
  normalizeTunnelHostname,
  validateTailscaleCustomHost,
  normalizeTailscaleCustomHost,
  getCloudflaredInstallGuide,
  resolveCloudflaredBinary,
  createCloudflareTunnelController,
  isAllowedPrivateAddress,
  isAllowedPrivateOrigin,
  detectRequestChannel,
  parseTailscalePingOutput,
  getLocalHostIpSet,
  isIpInLocalPhysicalLanSubnet,
  probeClientPrivateReachability,
  clearPairedDevicesForTests: () => {
    pairedDevicesMap.clear();
    remoteClientSessions.clear();
    probeHintCache.clear();
  },
  DEFAULT_REMOTE_DISPLAY_CONFIG,
  sanitizeRemoteDisplayConfig,
  DEFAULT_REMOTE_QUICK_PROMPTS,
  REMOTE_BUILTIN_POOL_DEFS,
  sanitizeRemoteQuickPool,
  sanitizeRemoteQuickPromptsList,
  sanitizeRemoteSettingsPatch,
  buildRemoteQuickPrompts,
  resolveCachedRemoteUiPrefs,
  invalidateRemoteSettingsCache,
  clearRemoteUiPrefsCacheForTests: () => {
    invalidateRemoteSettingsCache();
  },
  getRemoteClientSession,
  clearRemoteClientSessionsForTests,
  buildIsolatedDraftSnapshot,
  enumerateLocalAddresses,
  encodeEndpointsParam,
  decodeEndpointsParam,
  buildFusedPairingUrl,
  encodeQrCodeMatrix,
  renderTerminalQr,
  renderQrSvg,
  clearQrSvgCache,
  buildMobileAppHtml,
  extractCompactUsageSummary,
  REMOTE_HOST_THEME_TOKENS,
  SANDBOX_TAILWIND_CDN_URL,
  resolveSafeAgentEmbedTarget,
  buildManifestJson,
  buildServiceWorkerJs,
  normalizeTrajectoryStatus,
  statusToLabel,
  renderSafeMarkdownToHtml,
  isStepWaitingForUser,
  extractInteractionsFromTrajectorySteps,
  buildCascadeUserInteractionRequest,
  extractMessagesFromTrajectorySteps,
  extractSubagentsAndTasksFromSteps,
  inspectTrajectoryTailActivity,
  mergeSubagentsWithHints,
  extractQueuedMessagesFromTrajectorySteps,
  extractPendingPromptsFromTrajectorySteps,
  extractPendingAgentMessagesFromUpdate,
  extractTrajectoryUserAttachments,
  extractRawMediaEntriesFromUserInput,
  buildQueuedStepMediaSig,
  materializeQueuedAttachmentsForEdit,
  stripDisplayMediaSuffixFromQueuedText,
  classifyLanguageServerRpcError,
  mergeUniqueQueuedLists,
  collapseConsecutiveDomThinking,
  normPlainMatchText,
  mergeTrajectoryAndDomMessages,
  matchWorkspaceToProjectId,
  resolveProductionMediaAllowedRoots,
  resolveMediaAllowedRoots,
  resolveSafeLocalMediaPath,
  listSafeProjectTree,
  buildComposerCompletions,
  readSafeTextFilePreview,
  createSessionCatalogStore,
  createConversationHistoryManager,
  enrichSnapshotWithCatalog,
  listCatalogConversations,
  setCatalogProjectOrder,
  getConversationMessagesPage,
  warmConversationSession,
  isSensitiveHostPath,
  resolveAllowedHostRoots,
  assertSafeHostDirectoryPath,
  listHostDirectories,
  createHostSubdirectory,
  collectSafePreboundProjectFolders,
  createRemoteProject,
  readRemoteProjectDetail,
  updateRemoteProject,
  validateRemoteConversationId,
  isRpcMethodFallbackableError,
  updateRemoteConversation,
  deleteRemoteConversation,
  listArchivedRemoteConversations,
  isSideQuestionTrajectory,
  sliceSideQuestionOwnSteps,
  listSideQuestionsForParent,
  fetchSideQuestionDetail,
  createSideQuestion,
  sendSideQuestionMessage,
  stopSideQuestion,
  deleteSideQuestion,
  evalInCdpTarget,
  evalInPickedTarget,
  buildEnrichFallbackSnapshot,
  fetchSnapshotFromTarget,
  performActionInTarget,
  acceptsGzipEncoding,
  readJsonBody,
  createRemoteHttpHandler,
  recordPairedDeviceAccess,
  getPairedDevicesSummary,
  startMobileRemoteServer,
  resolveEmptyCloudflaredConfigPath,
  buildRemoteInfo,
  shouldSkipTailscaleCliProbe,
  resolveTailscaleCliCandidates,
  detectHostIdentityMeta,
  ensureTailscaleServeHttps,
  cleanupTailscaleServeHttps,
  collectFusedEndpointDescriptor,
  isAllowedPrivateOrigin,
  printRemoteCli
};
