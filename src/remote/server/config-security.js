'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { getStateDir } = require('../../../asar-engine');
const { safeReadJsonSync, safeWriteJsonSync } = require('../../../meter-storage');
const { sanitizeLockWaitQueueConfig } = require('../../../lock-waitq');
const {
  DEFAULT_REMOTE_PORT,
  MAX_ACTION_BODY_BYTES,
  CONFIG_FILE_NAME,
  TUNNEL_STATE_FILE_NAME,
  DEFAULT_REMOTE_DISPLAY_CONFIG,
  sanitizeRemoteDisplayConfig
} = require('./settings');

function createConfigSecurityDomain() {
let cachedTailscaleBin = '';
function getCachedTailscaleBin() {
  return cachedTailscaleBin;
}
function setCachedTailscaleBin(val) {
  cachedTailscaleBin = String(val || '');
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
    if (resetToken) {
      purgeMismatchedPersistedDraftSessions(getStateDir(), token);
    }
  }

  return next;
}

// ==================== 已关联远程设备追踪（内存级，随 Token 隔离） ====================

const DEVICE_ONLINE_TTL_MS = 15000;
const MAX_PAIRED_DEVICES = 50;
const MAX_CLIENT_SESSIONS = 128;
const CLIENT_SESSION_TTL_MS = 24 * 3600 * 1000;
const DRAFT_SESSIONS_FILE_NAME = 'remote-draft-sessions.json';
const MAX_PERSISTED_DRAFT_UPLOADS = 10;
const MAX_PERSISTED_DRAFT_UPLOAD_BYTES_PER_CLIENT = 12 * 1024 * 1024;
const MAX_PERSISTED_DRAFT_TOTAL_BYTES = 24 * 1024 * 1024;
let trackedDeviceToken = '';
const pairedDevicesMap = new Map();
const remoteClientSessions = new Map();
const purgedDraftTokenHashByDir = new Map();
let actionQueueTail = Promise.resolve();

function normalizeDraftStateDir(stateDir) {
  if (typeof stateDir !== 'string' || !stateDir.trim()) return '';
  const trimmed = stateDir.trim();
  let resolved = trimmed;
  try {
    resolved = path.resolve(trimmed);
  } catch {
    return trimmed;
  }
  try {
    return fs.realpathSync(resolved);
  } catch {
    return resolved;
  }
}

function makeClientSessionMapKey(cleanId, normStateDir = '') {
  return normStateDir ? `${normStateDir}\0${cleanId}` : cleanId;
}

function getDraftSessionsFilePath(stateDir) {
  const dir = normalizeDraftStateDir(stateDir) || getStateDir();
  return path.join(dir, DRAFT_SESSIONS_FILE_NAME);
}

function hashDraftSessionToken(activeToken) {
  const clean = String(activeToken || '').trim();
  if (!clean) return '';
  return crypto.createHash('sha256').update(clean).digest('hex').slice(0, 16);
}

function sanitizePersistedDraftModelSelection(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const label = String(raw.label || raw.model || '').trim().slice(0, 160);
  const modelId = String(raw.modelId || raw.selectedModelId || '').trim().slice(0, 160);
  const plannerModelId = String(raw.plannerModelId || '').trim().slice(0, 160);
  const plannerLabel = String(raw.plannerLabel || '').trim().slice(0, 160);
  const plannerValNum = Number(raw.plannerValue || 0);
  const plannerValue = (Number.isFinite(plannerValNum) && plannerValNum > 0) ? Math.floor(plannerValNum) : 0;
  const effortKey = String(raw.effortKey || '').trim().toLowerCase().slice(0, 32);
  const orchestrator = Boolean(raw.orchestrator === true || plannerModelId || plannerLabel || plannerValue > 0);
  if (!label && !modelId && !plannerModelId && !plannerLabel && !plannerValue) return null;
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

function sanitizePersistedDraftUploads(rawUploads, maxBytes = MAX_PERSISTED_DRAFT_UPLOAD_BYTES_PER_CLIENT) {
  if (!Array.isArray(rawUploads) || rawUploads.length === 0) {
    return { uploads: [], bytes: 0, truncated: false };
  }
  const uploads = [];
  let bytes = 0;
  let truncated = false;
  for (const item of rawUploads) {
    if (uploads.length >= MAX_PERSISTED_DRAFT_UPLOADS) {
      truncated = true;
      break;
    }
    if (!item || typeof item !== 'object') continue;
    const base64 = String(item.base64 || '').trim();
    if (!base64) continue;
    const itemBytes = Buffer.byteLength(base64, 'utf8');
    if (maxBytes > 0 && (bytes + itemBytes) > maxBytes) {
      truncated = true;
      continue;
    }
    const name = String(item.name || `draft-${uploads.length + 1}`).trim().slice(0, 255) || `draft-${uploads.length + 1}`;
    const mimeType = String(item.mimeType || 'application/octet-stream').trim().slice(0, 120) || 'application/octet-stream';
    uploads.push({ name, mimeType, base64 });
    bytes += itemBytes;
  }
  return { uploads, bytes, truncated };
}

function readPersistedDraftSessionsFile(stateDir) {
  const filePath = getDraftSessionsFilePath(stateDir);
  if (!fs.existsSync(filePath)) return null;
  const loaded = safeReadJsonSync(filePath, null);
  if (!loaded || !loaded.ok || !loaded.data || typeof loaded.data !== 'object') return null;
  const rawEntries = (loaded.data.entries && typeof loaded.data.entries === 'object' && !Array.isArray(loaded.data.entries))
    ? loaded.data.entries
    : {};
  return { filePath, entries: rawEntries };
}

function writePersistedDraftSessionsFile(stateDir, entriesObj, now = Date.now()) {
  const filePath = getDraftSessionsFilePath(stateDir);
  safeWriteJsonSync(filePath, {
    version: 1,
    updatedAt: now,
    entries: entriesObj
  }, {
    indent: 2,
    validate: (d) => Boolean(d && typeof d === 'object' && d.entries && typeof d.entries === 'object' && !Array.isArray(d.entries))
  });
  try {
    fs.chmodSync(filePath, 0o600);
  } catch {}
}

function normalizeAndPrunePersistedDraftEntries(rawEntries, activeTokenHash, now, maxTotalBytes = MAX_PERSISTED_DRAFT_TOTAL_BYTES) {
  const list = [];
  let droppedAny = false;
  for (const [rawId, rawRec] of Object.entries(rawEntries || {})) {
    const cid = String(rawId || '').trim();
    if (!/^[A-Za-z0-9._:-]{4,64}$/.test(cid) || !rawRec || typeof rawRec !== 'object' || Array.isArray(rawRec)) {
      droppedAny = true;
      continue;
    }
    const updatedAt = Number(rawRec.updatedAt) || 0;
    if (updatedAt <= 0 || (now - updatedAt) > CLIENT_SESSION_TTL_MS) {
      droppedAny = true;
      continue;
    }
    const recHash = String(rawRec.tokenHash || '').trim();
    if (activeTokenHash && recHash !== activeTokenHash) {
      droppedAny = true;
      continue;
    }
    const draftModelSelection = sanitizePersistedDraftModelSelection(rawRec.draftModelSelection);
    const uploadRes = sanitizePersistedDraftUploads(rawRec.draftPendingUploads);
    if (!draftModelSelection && uploadRes.uploads.length === 0) {
      droppedAny = true;
      continue;
    }
    const draftProjectId = String(rawRec.draftProjectId || '').trim().slice(0, 160);
    const draftProjectName = String(rawRec.draftProjectName || '').trim().slice(0, 160);
    const draftBlankWorkspace = Boolean(rawRec.draftBlankWorkspace && !draftProjectId);
    const rawIsolatedAt = Number(rawRec.draftNewIsolatedAt) || updatedAt;
    list.push({
      cid,
      updatedAt,
      uploadBytes: uploadRes.bytes,
      entry: {
        tokenHash: recHash,
        updatedAt,
        draftNewIsolatedAt: Math.min(now, rawIsolatedAt > 0 ? rawIsolatedAt : updatedAt),
        draftProjectId,
        draftProjectName,
        draftBlankWorkspace,
        draftModelSelection,
        draftModelExplicit: Boolean(rawRec.draftModelExplicit && draftModelSelection),
        draftPendingUploads: uploadRes.uploads
      }
    });
  }
  list.sort((a, b) => b.updatedAt - a.updatedAt);
  if (list.length > MAX_CLIENT_SESSIONS) {
    list.length = MAX_CLIENT_SESSIONS;
    droppedAny = true;
  }
  let usedTotalBytes = 0;
  const entries = {};
  for (const item of list) {
    if (item.uploadBytes > 0 && (usedTotalBytes + item.uploadBytes) > maxTotalBytes) {
      droppedAny = true;
      if (item.entry.draftModelSelection) {
        item.entry.draftPendingUploads = [];
      } else {
        continue;
      }
    } else {
      usedTotalBytes += item.uploadBytes;
    }
    entries[item.cid] = item.entry;
  }
  return { entries, droppedAny };
}

function buildDraftEntrySemanticSig(entry) {
  if (!entry || typeof entry !== 'object') return '';
  return JSON.stringify({
    tokenHash: entry.tokenHash || '',
    draftProjectId: entry.draftProjectId || '',
    draftProjectName: entry.draftProjectName || '',
    draftBlankWorkspace: Boolean(entry.draftBlankWorkspace),
    draftModelSelection: entry.draftModelSelection || null,
    draftModelExplicit: Boolean(entry.draftModelExplicit),
    draftPendingUploads: Array.isArray(entry.draftPendingUploads) ? entry.draftPendingUploads : []
  });
}

function purgeMismatchedPersistedDraftSessions(stateDir, activeToken, now = Date.now()) {
  const normDir = normalizeDraftStateDir(stateDir);
  if (!normDir) return { purged: false };
  const activeTokenHash = hashDraftSessionToken(activeToken);
  if (!activeTokenHash) return { purged: false };
  const loaded = readPersistedDraftSessionsFile(normDir);
  if (!loaded) {
    purgedDraftTokenHashByDir.set(normDir, activeTokenHash);
    return { purged: false };
  }
  const { entries, droppedAny } = normalizeAndPrunePersistedDraftEntries(loaded.entries, activeTokenHash, now);
  purgedDraftTokenHashByDir.set(normDir, activeTokenHash);
  if (!droppedAny) return { purged: false };
  try {
    writePersistedDraftSessionsFile(normDir, entries, now);
    return { purged: true };
  } catch {
    return { purged: false };
  }
}

function clearPersistedClientDraftSession(clientId, options = {}) {
  const cleanId = String(clientId || '').trim();
  if (!/^[A-Za-z0-9._:-]{4,64}$/.test(cleanId)) return { cleared: false };
  const stateDir = normalizeDraftStateDir(options.stateDir) || options.stateDir;
  const loaded = readPersistedDraftSessionsFile(stateDir);
  if (!loaded) return { cleared: false };
  const now = Number(options.now) > 0 ? Number(options.now) : Date.now();
  const activeTokenHash = hashDraftSessionToken(options.activeToken);
  const hadKey = Object.prototype.hasOwnProperty.call(loaded.entries, cleanId);
  const nextRaw = { ...loaded.entries };
  if (hadKey) delete nextRaw[cleanId];
  const { entries, droppedAny } = normalizeAndPrunePersistedDraftEntries(nextRaw, activeTokenHash, now);
  if (!hadKey && !droppedAny) return { cleared: false };
  try {
    writePersistedDraftSessionsFile(stateDir, entries, now);
    return { cleared: hadKey };
  } catch {
    return { cleared: false };
  }
}

function persistClientDraftSession(session, activeToken, options = {}) {
  if (!session || typeof session !== 'object') return { persisted: false };
  const cleanId = String(session.clientId || '').trim();
  if (!/^[A-Za-z0-9._:-]{4,64}$/.test(cleanId)) return { persisted: false };
  const now = Number(options.now) > 0 ? Number(options.now) : Date.now();
  const stateDir = normalizeDraftStateDir(options.stateDir || session.stateDir) || options.stateDir;
  const maxPerClientBytes = Number(options.maxUploadBytesPerClient) > 0
    ? Number(options.maxUploadBytesPerClient)
    : MAX_PERSISTED_DRAFT_UPLOAD_BYTES_PER_CLIENT;
  const maxTotalBytes = Number(options.maxTotalUploadBytes) > 0
    ? Number(options.maxTotalUploadBytes)
    : MAX_PERSISTED_DRAFT_TOTAL_BYTES;
  const cleanModel = session.draftNewIsolated ? sanitizePersistedDraftModelSelection(session.draftModelSelection) : null;
  const uploadRes = session.draftNewIsolated
    ? sanitizePersistedDraftUploads(session.draftPendingUploads, maxPerClientBytes)
    : { uploads: [], bytes: 0, truncated: false };
  if (!session.draftNewIsolated || (!cleanModel && uploadRes.uploads.length === 0)) {
    clearPersistedClientDraftSession(cleanId, { stateDir, activeToken, now });
    return { persisted: false, uploadCount: 0, uploadsTruncated: false };
  }
  const activeTokenHash = hashDraftSessionToken(activeToken);
  const draftProjectId = String(session.draftProjectId || '').trim().slice(0, 160);
  const draftProjectName = String(session.draftProjectName || '').trim().slice(0, 160);
  const draftBlankWorkspace = Boolean(session.draftBlankWorkspace && !draftProjectId);
  const rawIsolatedAt = Number(session.draftNewIsolatedAt) || now;
  const nextEntry = {
    tokenHash: activeTokenHash,
    updatedAt: now,
    draftNewIsolatedAt: Math.min(now, rawIsolatedAt > 0 ? rawIsolatedAt : now),
    draftProjectId,
    draftProjectName,
    draftBlankWorkspace,
    draftModelSelection: cleanModel,
    draftModelExplicit: Boolean(session.draftModelExplicit && cleanModel),
    draftPendingUploads: uploadRes.uploads
  };
  const loaded = readPersistedDraftSessionsFile(stateDir);
  const rawExisting = loaded ? loaded.entries : {};
  const prevEntry = rawExisting[cleanId];
  const mergedRaw = { ...rawExisting, [cleanId]: nextEntry };
  const { entries, droppedAny } = normalizeAndPrunePersistedDraftEntries(mergedRaw, activeTokenHash, now, maxTotalBytes);
  if (
    loaded &&
    !droppedAny &&
    prevEntry &&
    buildDraftEntrySemanticSig(prevEntry) === buildDraftEntrySemanticSig(entries[cleanId])
  ) {
    return {
      persisted: true,
      skippedWrite: true,
      uploadCount: entries[cleanId]?.draftPendingUploads?.length || 0,
      uploadsTruncated: uploadRes.truncated
    };
  }
  try {
    writePersistedDraftSessionsFile(stateDir, entries, now);
    return {
      persisted: true,
      skippedWrite: false,
      uploadCount: entries[cleanId]?.draftPendingUploads?.length || 0,
      uploadsTruncated: uploadRes.truncated
    };
  } catch {
    return { persisted: false, uploadCount: 0, uploadsTruncated: uploadRes.truncated };
  }
}

function hydrateClientSessionFromDisk(clientId, activeToken, now, stateDir) {
  const normDir = normalizeDraftStateDir(stateDir);
  if (!normDir) return null;
  const loaded = readPersistedDraftSessionsFile(normDir);
  if (!loaded) return null;
  const activeTokenHash = hashDraftSessionToken(activeToken);
  const { entries, droppedAny } = normalizeAndPrunePersistedDraftEntries(loaded.entries, activeTokenHash, now);
  if (droppedAny) {
    try {
      writePersistedDraftSessionsFile(normDir, entries, now);
    } catch {}
  }
  if (activeTokenHash) {
    purgedDraftTokenHashByDir.set(normDir, activeTokenHash);
  }
  const raw = entries[clientId];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const draftModelSelection = sanitizePersistedDraftModelSelection(raw.draftModelSelection);
  const uploadRes = sanitizePersistedDraftUploads(raw.draftPendingUploads);
  if (!draftModelSelection && uploadRes.uploads.length === 0) return null;
  const draftProjectId = String(raw.draftProjectId || '').trim().slice(0, 160);
  const draftProjectName = String(raw.draftProjectName || '').trim().slice(0, 160);
  const draftBlankWorkspace = Boolean(raw.draftBlankWorkspace && !draftProjectId);
  const rawIsolatedAt = Number(raw.draftNewIsolatedAt) || Number(raw.updatedAt) || now;
  return {
    draftNewIsolatedAt: Math.min(now, rawIsolatedAt > 0 ? rawIsolatedAt : now),
    draftProjectId,
    draftProjectName,
    draftBlankWorkspace,
    draftModelSelection,
    draftModelExplicit: Boolean(raw.draftModelExplicit && draftModelSelection),
    draftPendingUploads: uploadRes.uploads
  };
}

function enqueueRemoteAction(task) {
  const next = actionQueueTail.then(task, task);
  actionQueueTail = next.catch(() => {});
  return next;
}

function syncTrackedDeviceToken(activeToken, stateDir = '', now = Date.now()) {
  const clean = String(activeToken || '');
  const normDir = normalizeDraftStateDir(stateDir);
  const activeTokenHash = hashDraftSessionToken(clean);
  if (clean && clean !== trackedDeviceToken) {
    pairedDevicesMap.clear();
    if (normDir) {
      for (const [k, s] of Array.from(remoteClientSessions.entries())) {
        if (!s || !s.stateDir || s.stateDir === normDir) {
          remoteClientSessions.delete(k);
        }
      }
    } else {
      remoteClientSessions.clear();
    }
    trackedDeviceToken = clean;
  }
  if (normDir && activeTokenHash && purgedDraftTokenHashByDir.get(normDir) !== activeTokenHash) {
    for (const [k, s] of Array.from(remoteClientSessions.entries())) {
      if (s && s.stateDir === normDir && s.tokenHash && s.tokenHash !== activeTokenHash) {
        remoteClientSessions.delete(k);
      }
    }
    purgeMismatchedPersistedDraftSessions(normDir, clean, now);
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

function getOrCreateClientSession(clientId, activeToken, now = Date.now(), options = {}) {
  const cleanId = String(clientId || '').trim();
  if (!/^[A-Za-z0-9._:-]{4,64}$/.test(cleanId)) return null;
  const normDir = normalizeDraftStateDir(options?.stateDir);
  const activeTokenHash = hashDraftSessionToken(activeToken);
  syncTrackedDeviceToken(activeToken, normDir, now);
  const mapKey = makeClientSessionMapKey(cleanId, normDir);
  if (remoteClientSessions.has(mapKey)) {
    const existing = remoteClientSessions.get(mapKey);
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
  const hydrated = normDir
    ? hydrateClientSessionFromDisk(cleanId, activeToken, now, normDir)
    : null;
  const created = {
    clientId: cleanId,
    stateDir: normDir,
    tokenHash: activeTokenHash,
    conversationId: hydrated ? '__new__' : '',
    targetId: '',
    draftNewIsolated: Boolean(hydrated),
    draftNewIsolatedAt: hydrated ? hydrated.draftNewIsolatedAt : 0,
    draftProjectId: hydrated ? hydrated.draftProjectId : '',
    draftProjectName: hydrated ? hydrated.draftProjectName : '',
    draftBlankWorkspace: hydrated ? hydrated.draftBlankWorkspace : false,
    draftPendingUploads: hydrated ? hydrated.draftPendingUploads.map((u) => ({ ...u, _navEpoch: 0 })) : [],
    draftModelSelection: hydrated && hydrated.draftModelSelection ? { ...hydrated.draftModelSelection } : null,
    draftPromotedConvId: '',
    draftPromotedAt: 0,
    draftModelExplicit: hydrated ? hydrated.draftModelExplicit : false,
    lastConvModelSelection: null,
    clientNavSeq: 0,
    createdAt: now,
    lastSeenAt: now
  };
  remoteClientSessions.set(mapKey, created);
  return created;
}

function getRemoteClientSession(clientId, options = {}) {
  const cleanId = String(clientId || '').trim();
  if (!cleanId) return null;
  const normDir = normalizeDraftStateDir(options?.stateDir);
  if (normDir) {
    const scoped = remoteClientSessions.get(makeClientSessionMapKey(cleanId, normDir));
    return scoped ? { ...scoped } : null;
  }
  const direct = remoteClientSessions.get(cleanId);
  if (direct) return { ...direct };
  let latest = null;
  for (const s of remoteClientSessions.values()) {
    if (s && s.clientId === cleanId) {
      if (!latest || (s.lastSeenAt || 0) >= (latest.lastSeenAt || 0)) {
        latest = s;
      }
    }
  }
  return latest ? { ...latest } : null;
}

function clearRemoteClientSessionsForTests(options = {}) {
  const normDir = normalizeDraftStateDir(options?.stateDir);
  if (normDir) {
    for (const [k, s] of Array.from(remoteClientSessions.entries())) {
      if (s && s.stateDir === normDir) {
        remoteClientSessions.delete(k);
      }
    }
    purgedDraftTokenHashByDir.delete(normDir);
    return;
  }
  remoteClientSessions.clear();
  purgedDraftTokenHashByDir.clear();
}

function applyModelSelectionOverrideToSnapshot(snapObj, modelSel) {
  if (!snapObj || typeof snapObj !== 'object' || !modelSel || typeof modelSel !== 'object') return snapObj;
  const normLbl = (s) => String(s || '').trim().replace(/\(Extra\s+High\)/i, '(XHigh)').toLowerCase();
  const isOrch = Boolean(modelSel.orchestrator === true || modelSel.plannerModelId || modelSel.plannerLabel || Number(modelSel.plannerValue || 0) > 0);
  const reqModelId = String(modelSel.selectedModelId || modelSel.modelId || '').trim();
  const reqLabel = String(modelSel.model || modelSel.label || '').trim();
  const reqPlannerId = String(modelSel.plannerModelId || '').trim();
  const reqPlannerLbl = String(modelSel.plannerLabel || '').trim();
  const reqPlannerVal = Number(modelSel.plannerValue || 0);

  const patched = { ...snapObj };
  if (isOrch && snapObj.orchestratorConfig && typeof snapObj.orchestratorConfig === 'object') {
    const rawPlanners = Array.isArray(snapObj.orchestratorConfig.planners) ? snapObj.orchestratorConfig.planners : [];
    const matchedPlanner = rawPlanners.find((pl) =>
      pl && typeof pl === 'object' && (
        (Number.isFinite(reqPlannerVal) && reqPlannerVal > 0 && Number(pl.value) === reqPlannerVal) ||
        (reqPlannerId && String(pl.modelId || '') === reqPlannerId) ||
        (reqPlannerLbl && normLbl(pl.label) === normLbl(reqPlannerLbl))
      )
    ) || rawPlanners.find((pl) => pl && typeof pl === 'object' && (
      snapObj.orchestratorConfig.defaultModelId && String(pl.modelId || '') === String(snapObj.orchestratorConfig.defaultModelId)
    )) || rawPlanners[0] || null;
    const pickedPlannerId = String(matchedPlanner?.modelId || reqPlannerId || '');
    const pickedPlannerVal = Number(matchedPlanner?.value || reqPlannerVal || 0);
    const pickedPlannerLabel = String(matchedPlanner?.label || reqPlannerLbl || '');
    const orchBaseId = reqModelId || String(snapObj.orchestratorConfig.orchestratorModelId || '');
    patched.orchestratorConfig = {
      ...snapObj.orchestratorConfig,
      active: true,
      ...(orchBaseId ? { orchestratorModelId: orchBaseId } : {}),
      ...(pickedPlannerVal > 0 ? { pickedValue: pickedPlannerVal } : {}),
      ...(pickedPlannerId ? { pickedModelId: pickedPlannerId } : {}),
      ...(pickedPlannerLabel ? { pickedLabel: pickedPlannerLabel } : {}),
      planners: rawPlanners.map((pl) => {
        if (!pl || typeof pl !== 'object') return pl;
        return {
          ...pl,
          selected: Boolean(matchedPlanner && (
            (pl.modelId && pl.modelId === matchedPlanner.modelId) ||
            (Number(pl.value || 0) > 0 && Number(pl.value) === Number(matchedPlanner.value || 0)) ||
            (pl.label && pl.label === matchedPlanner.label)
          ))
        };
      })
    };
    if (Array.isArray(snapObj.modelOptions)) {
      patched.modelOptions = snapObj.modelOptions.map((mo) => {
        if (!mo || typeof mo !== 'object') return mo;
        return {
          ...mo,
          selected: Boolean(orchBaseId && mo.modelId === orchBaseId)
        };
      });
    }
    if (reqLabel && /^orchestrator/i.test(reqLabel)) {
      patched.model = reqLabel;
    } else if (pickedPlannerLabel) {
      const shortPlanner = pickedPlannerLabel
        .replace(/^Gemini\s+4\s+/i, '')
        .replace(/^Claude\s+/i, '')
        .replace(/\(XHigh\)/i, '(Extra High)')
        .trim();
      patched.model = `Orchestrator · ${shortPlanner}`;
    } else if (reqLabel) {
      patched.model = reqLabel;
    }
    return patched;
  }

  let matchedOpt = null;
  if (Array.isArray(snapObj.modelOptions)) {
    matchedOpt = snapObj.modelOptions.find((mo) =>
      mo && typeof mo === 'object' && (
        (reqModelId && String(mo.modelId || '') === reqModelId) ||
        (reqLabel && (mo.label === reqLabel || normLbl(mo.label) === normLbl(reqLabel)))
      )
    ) || null;
    patched.modelOptions = snapObj.modelOptions.map((mo) => {
      if (!mo || typeof mo !== 'object') return mo;
      return {
        ...mo,
        selected: Boolean(matchedOpt && (
          (matchedOpt.modelId && mo.modelId === matchedOpt.modelId) ||
          (!matchedOpt.modelId && mo.label === matchedOpt.label)
        ))
      };
    });
  }
  if (snapObj.orchestratorConfig && typeof snapObj.orchestratorConfig === 'object') {
    patched.orchestratorConfig = {
      ...snapObj.orchestratorConfig,
      active: false,
      pickedValue: 0,
      ...(Array.isArray(snapObj.orchestratorConfig.planners)
        ? { planners: snapObj.orchestratorConfig.planners.map((pl) => (pl && typeof pl === 'object' ? { ...pl, selected: false } : pl)) }
        : {})
    };
  }
  const finalLabel = String(matchedOpt?.label || reqLabel || '').trim();
  if (finalLabel) {
    patched.model = finalLabel;
  }
  return patched;
}

function extractModelSelectionFromSnapshot(snapObj) {
  if (!snapObj || typeof snapObj !== 'object' || snapObj.ok === false || snapObj.isNewConversation || snapObj.sessionId === '__new__') {
    return null;
  }
  const orch = snapObj.orchestratorConfig;
  if (orch && typeof orch === 'object' && orch.active === true) {
    const pickedPlanner = Array.isArray(orch.planners)
      ? orch.planners.find((p) => p && typeof p === 'object' && p.selected)
      : null;
    const selectedOpt = Array.isArray(snapObj.modelOptions)
      ? snapObj.modelOptions.find((m) => m && typeof m === 'object' && m.selected)
      : null;
    const modelId = String(orch.orchestratorModelId || selectedOpt?.modelId || '').trim();
    const plannerModelId = String(pickedPlanner?.modelId || orch.pickedModelId || '').trim();
    const plannerLabel = String(pickedPlanner?.label || orch.pickedLabel || '').trim();
    const rawPlannerVal = Number(pickedPlanner?.value || orch.pickedValue || 0);
    const plannerValue = (Number.isFinite(rawPlannerVal) && rawPlannerVal > 0) ? Math.round(rawPlannerVal) : 0;
    const label = String(snapObj.model || '').trim();
    if (!label && !modelId && !plannerModelId && !plannerLabel && plannerValue <= 0) return null;
    return {
      ...(label ? { label } : {}),
      ...(modelId ? { modelId } : {}),
      orchestrator: true,
      ...(plannerModelId ? { plannerModelId } : {}),
      ...(plannerLabel ? { plannerLabel } : {}),
      ...(plannerValue > 0 ? { plannerValue } : {})
    };
  }
  const selectedOpt = Array.isArray(snapObj.modelOptions)
    ? snapObj.modelOptions.find((m) => m && typeof m === 'object' && m.selected)
    : null;
  const label = String(selectedOpt?.label || snapObj.model || '').trim();
  const modelId = String(selectedOpt?.modelId || snapObj.selectedModelId || '').trim();
  if (!label && !modelId) return null;
  return {
    ...(label ? { label } : {}),
    ...(modelId ? { modelId } : {}),
    orchestrator: false
  };
}

function buildIsolatedDraftSnapshot(baseSnap, draftPid, draftName, isBlankWorkspace = false, draftModelSelection = null, fallbackDefaultModel = null) {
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
  const rawDraft = {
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
  const effectiveModelSpec = (draftModelSelection && typeof draftModelSelection === 'object')
    ? draftModelSelection
    : ((fallbackDefaultModel && typeof fallbackDefaultModel === 'object')
      ? fallbackDefaultModel
      : ((baseSnap.defaultModelSnapshot && typeof baseSnap.defaultModelSnapshot === 'object') ? baseSnap.defaultModelSnapshot : null));
  return effectiveModelSpec ? applyModelSelectionOverrideToSnapshot(rawDraft, effectiveModelSpec) : rawDraft;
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
          stdio: ['ignore', 'pipe', 'ignore'],
          windowsHide: true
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
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
    });
    const inspected = inspectTailscaleServe443Target(statusRaw, numPort);
    if (!inspected.parsed || !inspected.occupiedBySelf) return false;
    execFn(bin, ['serve', '--https=443', 'off'], {
      timeout: 2000,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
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
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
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
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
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
    fromHeader: Boolean(!queryToken && headerToken),
    fromCookie: Boolean(!queryToken && !headerToken && cookieToken),
    cookieToken,
    uiVersion: cookies.ag_ui_ver || ''
  };
}


function getTrackedDeviceToken() {
  return trackedDeviceToken;
}
function setTrackedDeviceToken(val) {
  trackedDeviceToken = String(val || '');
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


  return {
    getCachedTailscaleBin,
    setCachedTailscaleBin,
    getTrackedDeviceToken,
    setTrackedDeviceToken,
    getRemoteConfigPath,
    getTunnelStatePath,
    normalizeTunnelMode,
    isFixedTunnelMode,
    extractCloudflareTunnelToken,
    validateCloudflareTunnelToken,
    validateTunnelHostname,
    normalizeTunnelHostname,
    validateTailscaleCustomHost,
    normalizeTailscaleCustomHost,
    loadOrCreateRemoteConfig,
    pairedDevicesMap,
    remoteClientSessions,
    enqueueRemoteAction,
    extractRequestClientId,
    getOrCreateClientSession,
    getRemoteClientSession,
    clearRemoteClientSessionsForTests,
    getDraftSessionsFilePath,
    normalizeDraftStateDir,
    sanitizePersistedDraftModelSelection,
    persistClientDraftSession,
    clearPersistedClientDraftSession,
    purgeMismatchedPersistedDraftSessions,
    applyModelSelectionOverrideToSnapshot,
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
    decodeEndpointsParam,
    formatHostForUrl,
    buildFusedPairingUrl,
    timingSafeTokenMatch,
    extractRequestToken,
    readJsonBody,
    isAllowedPrivateOrigin
  };
}

module.exports = { createConfigSecurityDomain };
