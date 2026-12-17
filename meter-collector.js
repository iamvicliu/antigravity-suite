'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const http = require('http');
const https = require('https');
const { fileURLToPath } = require('url');
const { spawn, spawnSync } = require('child_process');
const { Worker, isMainThread, parentPort, workerData } = require('worker_threads');
const origDateNow = Date.now;
const origFsMethods = {
  readFileSync: fs.readFileSync,
  writeFileSync: fs.writeFileSync,
  copyFileSync: fs.copyFileSync,
  renameSync: fs.renameSync,
  readdirSync: fs.readdirSync,
  statSync: fs.statSync,
  existsSync: fs.existsSync
};
const { safeWriteJsonSync, safeReadJsonSync, withFileLockSync, withFileLockAsync } = require('./meter-storage');
const {
  resolveProjectRegistryContextAsync,
  buildAndPersistProjectUsage
} = require('./project-usage-registry');
const { buildCliProxyEnv, detectProxyConfig, parseAndValidateProxyUrl, matchesNoProxy } = require('./meter-proxy');
const {
  conversationWorkspaces,
  extractWorkspacePathFromUri,
  extractWorkspaceFromTrajectory,
  extractWorkspaceFromTranscriptFile,
  resolveCliExecutable,
  resolveCliWorkspace,
  launchCliSession: rawLaunchCliSession
} = require('./meter-cli-launcher');
const {
  detectAvailableTerminals,
  pickTerminalExecutableDialog
} = require('./meter-terminals');
const DEFAULT_CHECKPOINT_TOKENS = 256000;
const MIN_CONTEXT_PREF_TOKENS = 16384;
const MAX_CONTEXT_PREF_TOKENS = 2097152;
function validateContextLimit(rawInput) {
  let num = null;
  if (typeof rawInput === 'number') {
    if (!Number.isSafeInteger(rawInput) || rawInput <= 0) {
      return { ok: false, error: '上下文长度必须为正安全整数（tokens）', min: MIN_CONTEXT_PREF_TOKENS, max: MAX_CONTEXT_PREF_TOKENS };
    }
    num = rawInput;
  } else if (typeof rawInput === 'string') {
    const trimmed = rawInput.trim().replace(/[,\s_]/g, '');
    if (!/^\d+$/.test(trimmed)) {
      return { ok: false, error: '上下文长度必须为纯正整数（tokens）', min: MIN_CONTEXT_PREF_TOKENS, max: MAX_CONTEXT_PREF_TOKENS };
    }
    num = Number(trimmed);
  } else {
    return { ok: false, error: '无效的上下文长度输入类型', min: MIN_CONTEXT_PREF_TOKENS, max: MAX_CONTEXT_PREF_TOKENS };
  }
  if (!Number.isSafeInteger(num) || num < MIN_CONTEXT_PREF_TOKENS || num > MAX_CONTEXT_PREF_TOKENS) {
    return { ok: false, error: `上下文长度超出允许范围 (${MIN_CONTEXT_PREF_TOKENS} ~ ${MAX_CONTEXT_PREF_TOKENS})`, min: MIN_CONTEXT_PREF_TOKENS, max: MAX_CONTEXT_PREF_TOKENS };
  }
  return { ok: true, limitTokens: num, warnings: [] };
}
const {
  analyzeSteps,
  extractGeneratorMaxStep,
  isCheckpointNewerThanGenerator,
  buildPostCompactSummary,
  summarize,
  add,
  empty,
  measure,
  summarizeApiCost,
  calculateReferenceModelCost,
  resolveEffectivePlanStatus,
  SUBSCRIPTION_ACQUISITION_PRESETS,
  CURRENCY_SYMBOLS,
  parseUserPlanStatus,
  normalizeUltraSubTier,
  buildModelQuotaSnapshot,
  isDecorativeBadgeTagTitle,
  getModelPoolKey,
  getSharedQuotaGroupKey,
  extractCallId,
  parseGeneratorCall,
  buildTurnStats,
  extractModelString,
  normalizeModelId,
  resolveStableModelId,
  isValidSpeedSample,
  MAX_SPEED_SAMPLES_PER_MODEL,
  calculateRequestApiCost,
  filterReleases,
  findReleaseAsset,
  compareVersions
} = require('./meter-core');

let cachedPython = undefined;
function resolvePython() {
  if (cachedPython !== undefined) return cachedPython;
  const home = os.homedir();
  const candidates = [];
  if (process.env.AG_METER_PYTHON) candidates.push(process.env.AG_METER_PYTHON);
  candidates.push(
    path.join(home, '.cache', 'codex-runtimes', 'codex-primary-runtime', 'dependencies', 'python', process.platform === 'win32' ? 'python.exe' : 'bin/python3')
  );
  if (process.platform === 'win32') {
    const localPrograms = path.join(process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local'), 'Programs', 'Python');
    if (fs.existsSync(localPrograms)) {
      for (const dir of fs.readdirSync(localPrograms).sort().reverse()) {
        candidates.push(path.join(localPrograms, dir, 'python.exe'));
      }
    }
  }
  for (const p of candidates) {
    try {
      if (p && fs.existsSync(p) && fs.statSync(p).size > 0) {
        cachedPython = p;
        return cachedPython;
      }
    } catch { }
  }
  for (const cmd of process.platform === 'win32' ? ['python', 'python3', 'py'] : ['python3', 'python']) {
    try {
      const check = spawnSync(cmd, ['-c', 'import sys; print(sys.executable)'], { encoding: 'utf8', timeout: 3000, windowsHide: true });
      if (check.status === 0 && check.stdout.trim()) {
        cachedPython = check.stdout.trim().split(/\r?\n/)[0];
        return cachedPython;
      }
    } catch { }
  }
  cachedPython = null;
  return null;
}

/**
 * 规范化模型标识符（小写且去掉 proto 常见 MODEL_ 前缀）
 * @param {string} raw
 * @returns {string}
 */
function normalizeModelKeyForCap(raw) {
  if (raw === null || raw === undefined) return '';
  return String(raw).trim().toLowerCase().replace(/^model_/, '');
}

/**
 * 读取正整数能力数值；非正数或非法值统一返回 null
 * @param {unknown} v
 * @returns {number|null}
 */
function toPositiveIntOrNull(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/**
 * 读取非负整数能力数值（如 minThinkingBudget/maxOutputTokens 为 0）
 * @param {unknown} v
 * @returns {number|null}
 */
function toNonNegativeIntOrNull(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

/**
 * 解析 LanguageServerService.GetAvailableModels 响应为安全能力映射表
 * 仅提取数值/枚举/标签元数据，绝不保留敏感或无关负载
 * @param {object|null|undefined} raw
 * @returns {Record<string, object>}
 */
function parseAvailableModelsResponse(raw) {
  const out = Object.create(null);
  const modelsObj = raw?.response?.models || raw?.models || (raw && typeof raw === 'object' && !Array.isArray(raw) && !raw.userStatus ? raw : null);
  if (!modelsObj || typeof modelsObj !== 'object') return out;

  const entries = Array.isArray(modelsObj)
    ? modelsObj.map(item => [item?.model || item?.modelId || item?.id || '', item])
    : Object.entries(modelsObj);

  for (const [entryKey, d] of entries) {
    if (!d || typeof d !== 'object') continue;
    const rawId = String(d.model || d.modelId || entryKey || '').trim();
    if (!rawId) continue;
    const normKey = normalizeModelKeyForCap(rawId);
    const entry = {
      modelId: rawId,
      normalizedId: normKey,
      displayName: typeof d.displayName === 'string' && d.displayName.trim() ? d.displayName.trim() : null,
      maxTokens: toPositiveIntOrNull(d.maxTokens ?? d.max_tokens),
      maxOutputTokens: toNonNegativeIntOrNull(d.maxOutputTokens ?? d.max_output_tokens),
      thinkingBudget: toNonNegativeIntOrNull(d.thinkingBudget ?? d.thinking_budget),
      minThinkingBudget: toNonNegativeIntOrNull(d.minThinkingBudget ?? d.min_thinking_budget),
      thinkingLevel: typeof (d.thinkingLevel ?? d.thinking_level) === 'string' ? (d.thinkingLevel ?? d.thinking_level) : null,
      supportsModelInfoOverride: typeof (d.supportsModelInfoOverride ?? d.supports_model_info_override) === 'boolean'
        ? Boolean(d.supportsModelInfoOverride ?? d.supports_model_info_override)
        : null,
      modelProvider: typeof (d.modelProvider ?? d.model_provider) === 'string' ? (d.modelProvider ?? d.model_provider) : null,
      disabled: typeof d.disabled === 'boolean' ? d.disabled : null,
      recommended: typeof d.recommended === 'boolean' ? d.recommended : null,
      tagTitle: typeof (d.tagTitle ?? d.tag_title) === 'string' ? (d.tagTitle ?? d.tag_title).trim() : null,
      tagDescription: typeof (d.tagDescription ?? d.tag_description) === 'string' ? (d.tagDescription ?? d.tag_description).trim() : null,
      capabilitySource: 'get_available_models'
    };
    if (normKey) out[normKey] = entry;
    if (entryKey && normalizeModelKeyForCap(entryKey) && !out[normalizeModelKeyForCap(entryKey)]) {
      out[normalizeModelKeyForCap(entryKey)] = entry;
    }
  }
  return out;
}

/**
 * 从会话 steps[].metadata.modelInfo 中提取实测上报的模型能力元数据
 * 严格隐私边界：仅提取 ModelInfo 数值与枚举标识，绝不读取/存储任何用户消息文本或令牌
 * @param {Array<object>} steps
 * @returns {Record<string, object>}
 */
function extractObservedModelInfoFromSteps(steps) {
  const out = Object.create(null);
  if (!Array.isArray(steps)) return out;
  for (const s of steps) {
    const md = s?.metadata;
    const mi = md?.modelInfo || md?.model_info;
    if (!mi || typeof mi !== 'object') continue;
    const rawId = String(
      mi.modelId || mi.model_id || md.requestedModel?.model || md.generatorModel?.model || ''
    ).trim();
    const normKey = normalizeModelKeyForCap(rawId);
    const maxTokens = toPositiveIntOrNull(mi.maxTokens ?? mi.max_tokens);
    const maxOutputTokens = toNonNegativeIntOrNull(mi.maxOutputTokens ?? mi.max_output_tokens);
    if (!normKey || (!maxTokens && maxOutputTokens === null)) continue;
    out[normKey] = {
      modelId: rawId,
      normalizedId: normKey,
      displayName: typeof (mi.displayName ?? mi.display_name) === 'string' ? (mi.displayName ?? mi.display_name).trim() : null,
      maxTokens,
      maxOutputTokens,
      thinkingBudget: toNonNegativeIntOrNull(mi.thinkingBudget ?? mi.thinking_budget),
      minThinkingBudget: toNonNegativeIntOrNull(mi.minThinkingBudget ?? mi.min_thinking_budget),
      thinkingLevel: typeof (mi.thinkingLevel ?? mi.thinking_level) === 'string' ? (mi.thinkingLevel ?? mi.thinking_level) : null,
      capabilitySource: 'step_model_info'
    };
  }
  return out;
}

/**
 * 将 GetAvailableModels 与 Step.metadata.modelInfo 的能力字段安全合并到 cascadeModelConfigs
 * 不做按模型名称猜上限；缺失能力保持 null
 */
function mergeModelCapabilitiesIntoConfigs(configs, availableMap = null, stepCapsMap = null) {
  const list = Array.isArray(configs) ? configs.slice() : [];
  const availEntries = availableMap && typeof availableMap === 'object' ? Object.values(availableMap) : [];
  const stepEntries = stepCapsMap && typeof stepCapsMap === 'object' ? Object.values(stepCapsMap) : [];

  const lookupCap = (candidates, label) => {
    for (const c of candidates) {
      const k = normalizeModelKeyForCap(c);
      if (!k) continue;
      if (availableMap?.[k]) return availableMap[k];
      if (stepCapsMap?.[k]) return stepCapsMap[k];
    }
    const cleanLbl = typeof label === 'string' ? label.trim().toLowerCase() : '';
    if (cleanLbl) {
      const aMatches = availEntries.filter(e => e?.displayName && e.displayName.toLowerCase() === cleanLbl);
      if (aMatches.length === 1) return aMatches[0];
      const sMatches = stepEntries.filter(e => e?.displayName && e.displayName.toLowerCase() === cleanLbl);
      if (sMatches.length === 1) return sMatches[0];
    }
    return null;
  };

  const merged = list.map(cfg => {
    if (!cfg || typeof cfg !== 'object') return cfg;
    const cap = lookupCap([cfg.modelId, cfg.model, cfg.modelOrAlias?.model, cfg.modelOrAlias?.alias], cfg.label || cfg.modelDisplayName);
    if (!cap) return cfg;
    const next = { ...cfg };
    if (next.maxTokens == null && cap.maxTokens != null) next.maxTokens = cap.maxTokens;
    if (next.maxOutputTokens == null && cap.maxOutputTokens != null) next.maxOutputTokens = cap.maxOutputTokens;
    if (next.thinkingBudget == null && cap.thinkingBudget != null) next.thinkingBudget = cap.thinkingBudget;
    if (next.minThinkingBudget == null && cap.minThinkingBudget != null) next.minThinkingBudget = cap.minThinkingBudget;
    if (!next.thinkingLevel && cap.thinkingLevel) next.thinkingLevel = cap.thinkingLevel;
    if (next.supportsModelInfoOverride == null && cap.supportsModelInfoOverride != null) {
      next.supportsModelInfoOverride = cap.supportsModelInfoOverride;
    }
    if (!next.modelProvider && cap.modelProvider) next.modelProvider = cap.modelProvider;
    if (!next.capabilitySource && cap.capabilitySource) next.capabilitySource = cap.capabilitySource;
    if (next.disabled === undefined && cap.disabled !== null) next.disabled = cap.disabled;
    if (!next.tagTitle && cap.tagTitle) next.tagTitle = cap.tagTitle;
    if (!next.tagDescription && cap.tagDescription) next.tagDescription = cap.tagDescription;
    return next;
  });

  return merged;
}

function sanitizeCascadeModelConfig(c) {
  if (!c || typeof c !== 'object') return null;
  const tagTitle = typeof c.tagTitle === 'string' ? c.tagTitle.trim() : '';
  const tagDesc = typeof c.tagDescription === 'string' ? c.tagDescription.trim() : '';
  const isTagUnavailable = /unavailable|disabled|不可用|无权限|無權限/i.test(tagTitle);
  const decorativeTag = isDecorativeBadgeTagTitle(tagTitle);
  const fallbackTagReason = decorativeTag ? null : (tagTitle || null);
  const isUnavail = Boolean(
    c.unavailable === true ||
    c.isUnavailable === true ||
    c.status === 'unavailable' ||
    c.disabled === true ||
    c.enabled === false ||
    isTagUnavailable
  );
  const isHist = Boolean(
    c.isHistorical === true ||
    c.historical === true ||
    c.deprecated === true ||
    c.isDeprecated === true ||
    (typeof c.label === 'string' && /\(legacy\)|\(deprecated\)|\(old\)/i.test(c.label))
  );
  return {
    modelId: c.modelId || c.model || '',
    label: c.label || c.modelDisplayName || c.modelId || '',
    modelOrAlias: c.modelOrAlias || null,
    value: c.value !== undefined ? c.value : undefined,
    modelAlias: c.modelAlias !== undefined ? c.modelAlias : undefined,
    quotaInfo: c.quotaInfo ? {
      remainingFraction: typeof c.quotaInfo.remainingFraction === 'number' ? c.quotaInfo.remainingFraction : null,
      resetTime: c.quotaInfo.resetTime || null
    } : null,
    tagTitle: tagTitle || null,
    tagDescription: tagDesc || null,
    contextWindowOptions: Array.isArray(c.contextWindowOptions) ? c.contextWindowOptions : undefined,
    maxTokens: toPositiveIntOrNull(c.maxTokens ?? c.max_tokens),
    maxOutputTokens: toNonNegativeIntOrNull(c.maxOutputTokens ?? c.max_output_tokens),
    thinkingBudget: toNonNegativeIntOrNull(c.thinkingBudget ?? c.thinking_budget),
    minThinkingBudget: toNonNegativeIntOrNull(c.minThinkingBudget ?? c.min_thinking_budget),
    thinkingLevel: typeof (c.thinkingLevel ?? c.thinking_level) === 'string' ? (c.thinkingLevel ?? c.thinking_level) : null,
    supportsModelInfoOverride: typeof (c.supportsModelInfoOverride ?? c.supports_model_info_override) === 'boolean'
      ? Boolean(c.supportsModelInfoOverride ?? c.supports_model_info_override)
      : null,
    modelProvider: typeof (c.modelProvider ?? c.model_provider) === 'string' ? (c.modelProvider ?? c.model_provider) : null,
    capabilitySource: typeof c.capabilitySource === 'string' ? c.capabilitySource : null,
    disabled: c.disabled === true,
    allowedTiers: Array.isArray(c.allowedTiers) ? c.allowedTiers.slice() : undefined,
    unavailable: isUnavail,
    unavailabilityReason: c.unavailabilityReason || c.disabledReason || c.reason || (isUnavail ? (tagDesc || fallbackTagReason) : null),
    notice: c.notice || c.clientNotice || c.warning || (!isUnavail && (tagDesc || (!decorativeTag && tagTitle)) ? `${(!decorativeTag && tagTitle) ? tagTitle : ''}${tagDesc ? `${(!decorativeTag && tagTitle) ? '：' : ''}${tagDesc}` : ''}` : null),
    isHistorical: isHist,
    releaseDate: c.releaseDate || null,
    family: c.family || null,
    effort: c.effort || null
  };
}

const FILES_CACHE_MAX_ENTRIES = 128;
const CONVERSATIONS_CACHE_MAX_ENTRIES = 8;
const TRANSCRIPT_FILE_CACHE_MAX_ENTRIES = 16;
const COLD_TRANSCRIPT_SUMMARY_MAX_ENTRIES = 2000;
const COLD_TRANSCRIPT_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_LOCAL_RESPONSE_BYTES = 256 * 1024 * 1024;
const filesCache = new Map();
const conversations = new Map();
const csrfTokenByOrigin = new Map();
let pythonQueue = Promise.resolve();

function setBoundedMap(map, key, val, maxEntries) {
  if (map.has(key)) map.delete(key);
  map.set(key, val);
  while (map.size > maxEntries) {
    const oldest = map.keys().next().value;
    map.delete(oldest);
  }
}

function request(origin, method, body, token, signal = null, reqOptions = {}) {
  const url = method ? `${origin}/exa.language_server_pb.LanguageServerService/${method}` : origin + '/';
  const maxBytes = (Number.isFinite(reqOptions?.maxBytes) && reqOptions.maxBytes > 0)
    ? reqOptions.maxBytes
    : MAX_LOCAL_RESPONSE_BYTES;
  const timeoutMs = (Number.isFinite(reqOptions?.timeoutMs) && reqOptions.timeoutMs > 0)
    ? reqOptions.timeoutMs
    : 45000;
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      const err = new Error('请求已取消');
      err.name = 'AbortError';
      reject(err);
      return;
    }
    let settled = false;
    const fail = err => {
      if (settled) return;
      settled = true;
      reject(err);
    };
    const succeed = val => {
      if (settled) return;
      settled = true;
      resolve(val);
    };
    const isHttp = String(url || '').startsWith('http://');
    const reqOpts = {
      method: method ? 'POST' : 'GET',
      headers: method ? { 'Content-Type': 'application/json', 'Connect-Protocol-Version': '1', 'x-codeium-csrf-token': token } : {},
      ...(signal ? { signal } : {})
    };
    if (!isHttp) reqOpts.rejectUnauthorized = false;
    const req = (isHttp ? http : https).request(url, reqOpts, response => {
      const chunks = [];
      let size = 0;
      response.on('error', fail);
      response.on('data', chunk => {
        if (settled) return;
        size += chunk.length;
        if (size > maxBytes) {
          fail(new Error('本地响应过大，扫描不完整'));
          try { response.destroy(); } catch {}
          try { req.destroy(); } catch {}
          return;
        }
        chunks.push(chunk);
      });
      response.on('end', () => {
        if (settled) return;
        if (signal?.aborted) {
          const err = new Error('请求已取消');
          err.name = 'AbortError';
          fail(err);
          return;
        }
        try {
          const text = Buffer.concat(chunks).toString();
          if (response.statusCode !== 200) fail(new Error(`本机接口 HTTP ${response.statusCode}`));
          else succeed(method ? JSON.parse(text) : text);
        } catch (e) {
          fail(e);
        }
      });
    });
    req.setTimeout(timeoutMs, () => {
      fail(new Error('本机接口读取超时'));
      try { req.destroy(); } catch {}
    });
    req.on('error', fail);
    req.end(method ? JSON.stringify(body) : undefined);
  });
}

function pythonScan(items, signal = null) {
  const task = pythonQueue.then(() => {
    if (signal?.aborted) return items.map(item => ({ key: item.key, ...empty(), status: 'unknown', unknownParts: ['扫描已切换会话取消'] }));
    return runPythonScan(items, signal);
  });
  pythonQueue = task.catch(() => { });
  return task;
}

function runPythonScan(items, signal = null) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return resolve(items.map(item => ({ key: item.key, ...empty(), status: 'unknown', unknownParts: ['扫描已切换会话取消'] })));
    const py = resolvePython();
    if (!py) return reject(new Error('本地 Python 解析环境不可用'));
    const source = fs.readFileSync(path.join(__dirname, 'attachment_scan.py'), 'utf8');
    const child = spawn(py, ['-I', '-c', source, '--json-lines'], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    let output = '', errors = '', timedOut = false, aborted = false;
    const completed = [];
    const onAbort = () => { aborted = true; try { child.kill(); } catch { } };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => { timedOut = true; child.kill(); }, 120000);
    child.stdout.on('data', chunk => { output += chunk; let at; while ((at = output.indexOf('\n')) >= 0) { const line = output.slice(0, at).trim(); output = output.slice(at + 1); if (line) { try { completed.push(JSON.parse(line)); } catch { } } } }); child.stderr.on('data', chunk => { if (errors.length < 1000) errors += chunk; });
    child.on('error', e => { clearTimeout(timer); if (signal) signal.removeEventListener('abort', onAbort); reject(e); });
    child.on('close', code => { clearTimeout(timer); if (signal) signal.removeEventListener('abort', onAbort); const reason = aborted ? '扫描已切换会话取消' : timedOut ? '扫描超时，未完成部分不计为零' : code !== 0 ? '解析进程失败：' + errors.slice(0, 160) : '附件没有返回解析结果'; const done = new Set(completed.map(v => v.key)); for (const item of items) if (!done.has(item.key)) completed.push({ key: item.key, ...empty(), status: 'unknown', unknownParts: [reason] }); resolve(completed); });
    child.stdin.on('error', () => { }); child.stdin.end(JSON.stringify(items));
  });
}

function getImageDimensions(buf) {
  try {
    if (buf.length >= 24 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47) {
      return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    }
    if (buf.length >= 10 && (buf.toString('ascii', 0, 6) === 'GIF87a' || buf.toString('ascii', 0, 6) === 'GIF89a')) {
      return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
    }
    if (buf.length >= 26 && buf[0] === 0x42 && buf[1] === 0x4D) {
      return { width: Math.abs(buf.readInt32LE(18)), height: Math.abs(buf.readInt32LE(22)) };
    }
    if (buf.length >= 16 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
      const chunk = buf.toString('ascii', 12, 16);
      if (chunk === 'VP8 ' && buf.length >= 30) {
        if ((buf[20] & 0x01) === 0 && buf[23] === 0x9D && buf[24] === 0x01 && buf[25] === 0x2A) {
          const width = buf.readUInt16LE(26) & 0x3FFF;
          const height = buf.readUInt16LE(28) & 0x3FFF;
          if (width > 0 && height > 0) return { width, height };
        }
      } else if (chunk === 'VP8L' && buf.length >= 25 && buf[20] === 0x2F) {
        const packed = buf.readUInt32LE(21);
        const width = (packed & 0x3FFF) + 1;
        const height = ((packed >>> 14) & 0x3FFF) + 1;
        if (width > 0 && height > 0) return { width, height };
      } else if (chunk === 'VP8X' && buf.length >= 30) {
        const width = buf.readUIntLE(24, 3) + 1;
        const height = buf.readUIntLE(27, 3) + 1;
        if (width > 0 && height > 0) return { width, height };
      }
    }
    if (buf.length >= 4 && buf[0] === 0xFF && buf[1] === 0xD8) {
      let offset = 2;
      while (offset < buf.length - 8) {
        if (buf[offset] === 0xFF && [0xC0, 0xC1, 0xC2, 0xC3].includes(buf[offset + 1])) {
          return { height: buf.readUInt16BE(offset + 5), width: buf.readUInt16BE(offset + 7) };
        } else if (buf[offset] === 0xFF) {
          const len = buf.readUInt16BE(offset + 2);
          offset += 2 + len;
        } else {
          offset++;
        }
      }
    }
  } catch { }
  return { width: null, height: null };
}

const INLINE_IMAGE_DIMS_CACHE = new Map();
const MAX_INLINE_IMAGE_DIMS_CACHE = 512;

/**
 * 解析并缓存内联 Base64 图片尺寸与字节长度，优先仅解码前 128 个字符以降低大图片内存分配（来自 PR #36）
 */
function inspectInlineImageMeta(uri, mime, b64) {
  const safeUri = String(uri || '');
  const safeMime = String(mime || '').toLowerCase();
  const raw = String(b64 || '');
  const cacheKey = raw.length <= 256
    ? `${safeMime}|${raw}`
    : `${safeUri}|${safeMime}|${raw.length}|${raw.slice(0, 64)}|${raw.slice(-64)}`;

  if (INLINE_IMAGE_DIMS_CACHE.has(cacheKey)) {
    return { ...INLINE_IMAGE_DIMS_CACHE.get(cacheKey), cacheHit: true };
  }

  let dims = { width: null, height: null };
  let bytes = 0;
  const hasWhitespace = raw.indexOf('\n') !== -1 || raw.indexOf('\r') !== -1 || raw.indexOf(' ') !== -1 || raw.indexOf('\t') !== -1;

  if (!hasWhitespace && raw.length > 128) {
    const headDims = getImageDimensions(Buffer.from(raw.slice(0, 128), 'base64'));
    if (headDims.width && headDims.height) {
      dims = headDims;
      bytes = Buffer.byteLength(raw, 'base64');
    } else {
      const fullBuf = Buffer.from(raw, 'base64');
      dims = getImageDimensions(fullBuf);
      bytes = fullBuf.length;
    }
  } else {
    const fullBuf = Buffer.from(raw, 'base64');
    dims = getImageDimensions(fullBuf);
    bytes = fullBuf.length;
  }

  const meta = { width: dims.width, height: dims.height, bytes };
  if (INLINE_IMAGE_DIMS_CACHE.size >= MAX_INLINE_IMAGE_DIMS_CACHE && !INLINE_IMAGE_DIMS_CACHE.has(cacheKey)) {
    const oldest = INLINE_IMAGE_DIMS_CACHE.keys().next().value;
    if (oldest !== undefined) INLINE_IMAGE_DIMS_CACHE.delete(oldest);
  }
  INLINE_IMAGE_DIMS_CACHE.set(cacheKey, meta);
  return { ...meta, cacheHit: false };
}

function calcImageTokens(w, h) {
  if (!w || !h) return [258, 1120];
  if (w <= 384 && h <= 384) return [258, 258];
  const tiles = Math.ceil(w / 768) * Math.ceil(h / 768);
  const tok = tiles * 258;
  return [tok, Math.max(tok, (w > 384 || h > 384) ? 1120 : 258)];
}

async function scanFiles(media, scanOptions = {}) {
  const signal = scanOptions?.signal || null;
  const results = new Map(), work = [];
  for (const item of media) {
    if (signal?.aborted) break;
    try {
      if (item.inlineData) {
        const mime = String(item.mime || '').toLowerCase();
        if (mime.startsWith('image/')) {
          const meta = inspectInlineImageMeta(item.uri, mime, item.inlineData);
          const [low, high] = calcImageTokens(meta.width, meta.height);
          results.set(item.uri, {
            status: 'parsed',
            width: meta.width,
            height: meta.height,
            chars: 0,
            dimensions: meta.width ? `${meta.width}×${meta.height}` : null,
            bytes: meta.bytes,
            low,
            high,
            unknownParts: []
          });
          continue;
        }
        const buf = Buffer.from(item.inlineData, 'base64');
        if (mime.startsWith('text/') || mime === 'application/json' || mime === 'text/csv') {
          const text = buf.toString('utf8');
          const m = measure(text);
          results.set(item.uri, {
            status: 'parsed',
            chars: text.length,
            bytes: buf.length,
            low: m.low,
            high: m.high,
            unknownParts: []
          });
          continue;
        } else {
          const est = Math.ceil(buf.length / 4);
          results.set(item.uri, {
            status: 'parsed',
            chars: buf.length,
            bytes: buf.length,
            low: Math.ceil(est * 0.7),
            high: Math.ceil(est * 1.4),
            unknownParts: []
          });
          continue;
        }
      }
      if (!item.uri || /^https?:/i.test(item.uri)) throw new Error('无可用本地附件，内容未知');
      const targetPath = item.uri.startsWith('file:') ? fileURLToPath(item.uri) : item.uri;
      let target;
      let stat;
      try {
        target = await fs.promises.realpath(targetPath);
        stat = await fs.promises.stat(target);
      } catch (fsErr) {
        if (fsErr && (fsErr.code === 'ENOENT' || fsErr.code === 'ENOTDIR')) {
          throw new Error('附件文件不存在或已移动');
        }
        throw fsErr;
      }
      if (!stat.isFile()) throw new Error('附件不是普通文件');
      const key = `${target.toLowerCase()}|${stat.size}|${stat.mtimeMs}`;
      if (filesCache.has(key)) {
        const hit = filesCache.get(key);
        setBoundedMap(filesCache, key, hit, FILES_CACHE_MAX_ENTRIES);
        results.set(item.uri, hit);
      } else {
        work.push({ key: item.uri, path: target, cacheKey: key });
      }
    } catch (e) { results.set(item.uri, { ...empty(), status: 'unknown', unknownParts: [item.reason || e.message] }); }
  }
  if (work.length && !signal?.aborted) {
    try {
      const parsed = await pythonScan(work.map(({ key, path }) => ({ key, path })), signal);
      for (const result of parsed) {
        const job = work.find(w => w.key === result.key);
        if (job) {
          if (result && result.status !== 'unknown') {
            setBoundedMap(filesCache, job.cacheKey, result, FILES_CACHE_MAX_ENTRIES);
          }
          results.set(job.key, result);
        }
      }
    } catch (e) { for (const job of work) results.set(job.key, { ...empty(), status: 'unknown', unknownParts: [e.message] }); }
  }
  return media.map(item => ({ ...item, ...(results.get(item.uri) || { ...empty(), status: 'unknown', unknownParts: ['未返回附件统计'] }), uri: undefined, key: undefined }));
}

let collectSeqCounter = 0;
const latestCollectSeqByOrigin = new Map();

/**
 * Antigravity v2.34.0+ 中页面 __APP_CONFIG__.csrfToken 可能为空，
 * 此时从 ~/.gemini/(antigravity|antigravity-ide)/daemon/*.json 按端口与存活 PID 匹配语言服务令牌。
 */
function resolveCsrfFromDaemonFiles(origin, options = {}) {
  let targetPort = null;
  try {
    const parsedOrigin = new URL(origin);
    targetPort = Number(parsedOrigin.port) || null;
  } catch { }
  const daemonDirs = Array.isArray(options?.daemonDirs) && options.daemonDirs.length
    ? options.daemonDirs
    : ['antigravity', 'antigravity-ide'].map(dir => path.join(os.homedir(), '.gemini', dir, 'daemon'));
  const isPidAlive = typeof options?.isPidAlive === 'function'
    ? options.isPidAlive
    : (pid) => {
      if (!Number.isInteger(pid) || pid <= 0) return false;
      try {
        process.kill(pid, 0);
        return true;
      } catch (err) {
        return err?.code === 'EPERM';
      }
    };
  const candidates = [];
  for (const dirPath of daemonDirs) {
    let entries;
    try {
      entries = fs.readdirSync(dirPath);
    } catch {
      continue;
    }
    for (const name of entries) {
      if (!/\.json$/i.test(name)) continue;
      const fullPath = path.join(dirPath, name);
      try {
        const stat = fs.statSync(fullPath);
        if (!stat.isFile()) continue;
        const parsed = JSON.parse(fs.readFileSync(fullPath, 'utf8'));
        const token = typeof parsed?.csrfToken === 'string' ? parsed.csrfToken.trim() : '';
        if (!token) continue;
        const httpsPort = Number(parsed?.httpsPort || 0) || null;
        const httpPort = Number(parsed?.httpPort || 0) || null;
        const portMatched = Boolean(targetPort && (httpsPort === targetPort || httpPort === targetPort));
        const rawPid = parsed?.pid;
        const pidNum = (rawPid != null && rawPid !== '') ? Number(rawPid) : NaN;
        const aliveRank = (Number.isInteger(pidNum) && pidNum > 0) ? (isPidAlive(pidNum) ? 2 : 0) : 1;
        candidates.push({ portMatched: portMatched ? 1 : 0, aliveRank, mtimeMs: stat.mtimeMs || 0, token });
      } catch { }
    }
  }
  candidates.sort((a, b) => (b.portMatched - a.portMatched) || (b.aliveRank - a.aliveRank) || (b.mtimeMs - a.mtimeMs));
  return candidates[0]?.token || '';
}

function resolveOriginCsrfToken(origin, html, options = {}) {
  let token = '';
  try {
    const match = typeof html === 'string' ? html.match(/window\.__APP_CONFIG__\s*=\s*(\{[\s\S]*?\})\s*;/) : null;
    if (match && match[1]) {
      token = String(JSON.parse(match[1])?.csrfToken || '').trim();
    }
  } catch { }
  if (!token) {
    token = resolveCsrfFromDaemonFiles(origin, options);
  }
  if (!token) throw new Error('后台鉴权信息尚未就绪');
  return token;
}

async function resolveCollectCsrfToken(origin, signal, options = {}, isSuperseded = null) {
  let html = '';
  let htmlFetchErr = null;
  try {
    html = await request(origin, null, null, null, signal);
    if (typeof isSuperseded === 'function' && isSuperseded()) return '';
  } catch (err) {
    if (err?.name === 'AbortError' || signal?.aborted) throw err;
    htmlFetchErr = err;
  }

  const canFallback = !htmlFetchErr || /HTTP 40[13]\b/.test(String(htmlFetchErr.message || ''));
  if (canFallback) {
    try {
      const tok = resolveOriginCsrfToken(origin, html, options);
      if (tok) return tok;
    } catch { }
    try {
      const { resolveOriginCsrfToken: resolveLocalApiToken } = require('./local-api');
      const apiTok = resolveLocalApiToken(origin, options);
      if (apiTok) return apiTok;
    } catch { }
  }

  if (htmlFetchErr) throw htmlFetchErr;
  throw new Error('后台鉴权信息尚未就绪');
}

function isCheckpointTrajectoryStep(step) {
  return Boolean(step && typeof step === 'object' && ((step.checkpoint && typeof step.checkpoint === 'object') || /CHECKPOINT/i.test(String(step.type || ''))));
}

function isCompletedCheckpointStep(step) {
  if (!isCheckpointTrajectoryStep(step)) return false;
  if (step.checkpoint && step.checkpoint.modelSummarizationFailed === true) return false;
  const rawStatus = String(step.status || step.metadata?.status || '').trim().toUpperCase();
  if (rawStatus && /(?:^|_)(?:RUNNING|PENDING|GENERATING|IN_PROGRESS|STREAMING|QUEUED|ERROR|FAILED|CANCELED|CANCELLED|ABORTED)$/.test(rawStatus)) {
    return false;
  }
  return true;
}

function extractGeneratorRowMaxStepIndex(row) {
  if (!row || typeof row !== 'object') return -1;
  let maxIdx = -1;
  if (Array.isArray(row.stepIndices)) {
    for (const v of row.stepIndices) if (Number.isFinite(Number(v)) && Number(v) > maxIdx) maxIdx = Math.trunc(Number(v));
  }
  const single = row.stepIndex ?? row.step_index;
  return (single !== undefined && single !== null && Number.isFinite(Number(single))) ? Math.max(maxIdx, Math.trunc(Number(single))) : maxIdx;
}

function parseTrajectoryTimestampMs(val) {
  if (!val) return 0;
  if (typeof val === 'number' && Number.isFinite(val)) {
    const ms = val < 1e11 ? val * 1000 : val;
    return ms > 946684800000 ? ms : 0;
  }
  if (typeof val === 'string') {
    const t = Date.parse(val.trim().replace(/(\.\d{3})\d+(Z|[+-]\d{2}:?\d{2})$/, '$1$2'));
    return Number.isFinite(t) && t > 946684800000 ? t : 0;
  }
  if (typeof val === 'object') {
    const sec = Number(val.seconds ?? val.unixSeconds ?? val.secs ?? 0);
    const nanos = Number(val.nanos ?? 0);
    if (Number.isFinite(sec) && sec > 946684800) return Math.round(sec * 1000 + (Number.isFinite(nanos) ? nanos / 1e6 : 0));
  }
  return 0;
}

function estimateTokensQuick(text) {
  if (!text || typeof text !== 'string') return 0;
  let ascii = 0, nonAscii = 0;
  for (let i = 0, len = Math.min(text.length, 250000); i < len; i++) {
    if (text.charCodeAt(i) < 128) ascii++; else nonAscii++;
  }
  return Math.ceil(ascii / 4 + nonAscii / 1.5);
}

function estimatePostCheckpointStepText(step) {
  if (!step || typeof step !== 'object') return '';
  const parts = [];
  const pushUniq = (s) => { if (typeof s === 'string' && s && !parts.includes(s)) parts.push(s); };
  const pushCalls = (list) => {
    if (!Array.isArray(list)) return;
    for (const tc of list) {
      if (!tc) continue;
      const args = tc.argumentsJson ?? tc.arguments ?? tc.args ?? tc.function?.arguments;
      pushUniq(typeof args === 'string' ? args : (args && typeof args === 'object' ? JSON.stringify(args) : ''));
    }
  };
  if (step.checkpoint && typeof step.checkpoint === 'object') {
    const sum = step.checkpoint.sessionSummary || step.checkpoint.summary || '';
    if (typeof sum === 'string' && sum) parts.push(sum);
  } else if (/CHECKPOINT/i.test(String(step.type || ''))) {
    const topSum = step.sessionSummary || step.summary || '';
    if (typeof topSum === 'string' && topSum) parts.push(topSum);
  }
  if (step.userInput) {
    const u = step.userInput;
    if (typeof u.userResponse === 'string' && u.userResponse) parts.push(u.userResponse);
    if (typeof u.text === 'string' && u.text && u.text !== u.userResponse) parts.push(u.text);
    if (Array.isArray(u.items)) for (const it of u.items) pushUniq(it?.text);
  }
  if (step.plannerResponse) {
    const pr = step.plannerResponse;
    const mainResp = (typeof pr.modifiedResponse === 'string' && pr.modifiedResponse) ? pr.modifiedResponse : (typeof pr.response === 'string' ? pr.response : '');
    if (mainResp) parts.push(mainResp);
    if (typeof pr.thinking === 'string' && pr.thinking) parts.push(pr.thinking);
    if (typeof pr.text === 'string' && pr.text && pr.text !== mainResp) parts.push(pr.text);
    pushCalls(pr.toolCalls);
  }
  pushUniq(step.metadata?.toolCall?.argumentsJson);
  if (typeof step.content === 'string' && step.content) parts.push(step.content);
  else if (Array.isArray(step.content)) {
    for (const c of step.content) {
      if (typeof c === 'string' && c) parts.push(c);
      else if (c && typeof c.text === 'string' && c.text) parts.push(c.text);
    }
  }
  for (const k of ['text', 'thinking', 'response', 'message']) pushUniq(step[k]);
  pushCalls(step.toolCalls || step.tool_calls);
  return parts.join('\n');
}

function isCollectorShadowOrImageModel(modelId) {
  if (!modelId) return false;
  const s = String(modelId).toUpperCase();
  return s.includes('_M50') || s === 'M50' || s.includes('FLASH_LITE') || s.includes('_M21') || s === 'M21' || s.includes('IMAGE') || s.includes('BANANA');
}

function parseCollectorDurationSec(raw) {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) return raw;
  if (!raw) return 0;
  if (typeof raw === 'string') {
    const m = raw.trim().match(/^(\d+(?:\.\d+)?)\s*(ms|s)?$/i);
    if (!m) return 0;
    const val = Number(m[1]);
    return (Number.isFinite(val) && val >= 0) ? (String(m[2] || '').toLowerCase() === 'ms' ? val / 1000 : val) : 0;
  }
  if (typeof raw === 'object' && raw.seconds != null) {
    const sec = Number(raw.seconds || 0);
    return Number.isFinite(sec) && sec >= 0 ? sec + Number(raw.nanos || 0) / 1e9 : 0;
  }
  return 0;
}

function extractCollectorOutputTokens(mu) {
  if (!mu || typeof mu !== 'object') return 0;
  const direct = Math.max(0, parseInt(mu.outputTokens ?? mu.completionTokens ?? '0', 10) || 0);
  if (direct > 0) return direct;
  return Math.max(0, parseInt(mu.thinkingOutputTokens ?? '0', 10) || 0) + Math.max(0, parseInt(mu.responseOutputTokens ?? '0', 10) || 0);
}

function extractUsageTriplet(mu) {
  if (!mu || typeof mu !== 'object') return '';
  let i = Math.max(0, parseInt(mu.inputTokens ?? mu.promptTokens ?? '0', 10) || 0);
  const c = Math.max(0, parseInt(mu.cacheReadTokens ?? mu.cachedTokens ?? '0', 10) || 0);
  const cr = Math.max(0, parseInt(mu.cacheCreationTokens ?? '0', 10) || 0);
  const o = extractCollectorOutputTokens(mu);
  if ((i + c + cr + o) === 0 && mu.totalTokens !== undefined) i = Math.max(0, parseInt(mu.totalTokens || '0', 10) || 0);
  return (i + c + cr + o) > 0 ? `${i}:${c}:${cr}:${o}` : '';
}

function doesMetaMatchPostCheckpointStep(metaUsageObj, steps, cpIdx) {
  const sig = extractUsageTriplet(metaUsageObj);
  if (!sig || !Array.isArray(steps) || cpIdx < 0) return false;
  const matchStep = (st) => {
    if (!st || typeof st !== 'object' || isCheckpointTrajectoryStep(st)) return false;
    const meta = st.metadata || st;
    const mu = meta.modelUsage || st.modelUsage || st.usage || null;
    const m = (mu && (mu.model || mu.modelId)) || meta.generatorModel || st.model || '';
    return !isCollectorShadowOrImageModel(m) && extractUsageTriplet(mu) === sig;
  };
  return !steps.slice(0, cpIdx).some(matchStep) && steps.slice(cpIdx + 1).some(matchStep);
}

function evaluatePostCheckpointSlice(postSlice, startIsCheckpoint = true, options = {}) {
  let baseUsed = 0, baseIn = 0, baseCached = 0, baseCreate = 0, baseOut = 0, deltaTok = 0;
  let hasExactUsage = false, postSpeed = null, postSpeedStepOffset = -1, postSpeedCreatedMs = 0, postSpeedUsageSig = '', exactRelIdx = 0;
  const priorUsed = Number(options?.priorUsed || 0) || 0;

  for (let idx = 0; idx < postSlice.length; idx++) {
    const st = postSlice[idx];
    if (!st || typeof st !== 'object') continue;
    const meta = st.metadata || st;
    const isAnyCp = (idx === 0 && startIsCheckpoint) || isCheckpointTrajectoryStep(st);
    const isCp = (idx === 0 && startIsCheckpoint) || isCompletedCheckpointStep(st);
    // 进行中或失败的 CHECKPOINT 不参与上下文基线或增量统计，严禁采纳其摘要器账单
    if (isAnyCp && !isCp) continue;
    // 真实 Language Server 的 CHECKPOINT.metadata.modelUsage 记录的是摘要器读取旧历史的账单，绝不能混作压缩后占用
    const mu = isCp
      ? (st.checkpoint?.modelUsage || st.checkpoint?.usage || meta.checkpoint?.modelUsage || meta.checkpoint?.usage || null)
      : (meta.modelUsage || st.modelUsage || st.usage || null);
    const stepModel = isCp
      ? ((mu && (mu.model || mu.modelId)) || '')
      : ((mu && (mu.model || mu.modelId)) || meta.generatorModel || st.model || '');
    const hasFields = Boolean(mu && typeof mu === 'object' && (
      mu.inputTokens !== undefined || mu.promptTokens !== undefined || mu.cacheReadTokens !== undefined || mu.cachedTokens !== undefined ||
      mu.cacheCreationTokens !== undefined || mu.outputTokens !== undefined || mu.completionTokens !== undefined ||
      mu.thinkingOutputTokens !== undefined || mu.responseOutputTokens !== undefined || mu.totalTokens !== undefined
    ));
    if (isCp) { postSpeed = null; postSpeedStepOffset = -1; postSpeedCreatedMs = 0; postSpeedUsageSig = ''; }
    let adoptedMu = false;
    if (hasFields && !isCollectorShadowOrImageModel(stepModel)) {
      let inTok = Math.max(0, parseInt(mu.inputTokens ?? mu.promptTokens ?? '0', 10) || 0);
      const cRead = Math.max(0, parseInt(mu.cacheReadTokens ?? mu.cachedTokens ?? '0', 10) || 0);
      const cCreate = Math.max(0, parseInt(mu.cacheCreationTokens ?? '0', 10) || 0);
      const outTok = extractCollectorOutputTokens(mu);
      let tot = inTok + cRead + cCreate + outTok;
      if (tot === 0 && mu.totalTokens !== undefined) {
        const totFallback = Math.max(0, parseInt(mu.totalTokens || '0', 10) || 0);
        if (totFallback > 0) { inTok = totFallback; tot = totFallback; }
      }
      // 防倒挂守卫：CHECKPOINT 子字段若仍高于等于压缩前占用，视为无效并回落至摘要估算
      if (tot > 0 && !(isCp && priorUsed > 0 && tot >= priorUsed)) {
        baseIn = inTok; baseCached = cRead; baseCreate = cCreate; baseOut = outTok; baseUsed = tot; deltaTok = 0;
        hasExactUsage = true; adoptedMu = true; exactRelIdx = idx;
        if (!isCp) {
          postSpeed = null; postSpeedStepOffset = -1; postSpeedCreatedMs = 0; postSpeedUsageSig = '';
          if (outTok >= 30) {
            const streamSec = parseCollectorDurationSec(meta.streamingDuration ?? st.streamingDuration ?? mu.streamingDuration);
            const ttftSec = parseCollectorDurationSec(meta.timeToFirstToken ?? st.timeToFirstToken ?? mu.timeToFirstToken);
            const tStart = parseTrajectoryTimestampMs(meta.createdAt || meta.created_at || meta.startedAt || st.createdAt || st.created_at);
            const tEnd = parseTrajectoryTimestampMs(meta.finishedGeneratingAt || meta.completedAt || meta.updatedAt || st.finishedGeneratingAt || st.completedAt || st.updatedAt);
            const wallDur = (tStart > 0 && tEnd > tStart) ? (tEnd - tStart) / 1000 : 0;
            const totalDur = (ttftSec > 0 && streamSec > 0) ? (ttftSec + streamSec) : (wallDur > 0 ? wallDur : streamSec);
            const denom = streamSec >= 1.0 ? streamSec : (streamSec === 0 && totalDur >= 1.0 ? totalDur : 0);
            if (denom >= 1.0 && denom < 600) {
              const streamTps = Number((outTok / denom).toFixed(1));
              postSpeed = {
                tps: totalDur > 0 ? Number((outTok / totalDur).toFixed(1)) : streamTps,
                streamingTps: streamSec >= 1.0 ? streamTps : null,
                duration: Number((totalDur || denom).toFixed(2)),
                ttft: ttftSec > 0 ? Number(ttftSec.toFixed(2)) : null,
                streamingSec: streamSec > 0 ? Number(streamSec.toFixed(2)) : null,
                outputTokens: outTok, thinkingTokens: 0, responseTokens: outTok
              };
              postSpeedStepOffset = idx;
              postSpeedCreatedMs = tEnd || tStart || 0;
              postSpeedUsageSig = `${inTok}:${cRead}:${cCreate}:${outTok}`;
            }
          }
        }
      }
    }
    if (adoptedMu) continue;
    if (isCp) {
      const summaryTok = estimateTokensQuick(estimatePostCheckpointStepText(st));
      baseCached = 12500; baseIn = summaryTok; baseCreate = 0; baseOut = 0; baseUsed = 12500 + summaryTok; deltaTok = 0;
      continue;
    }
    if (isCollectorShadowOrImageModel(stepModel) && hasFields) continue;
    const stepType = String(st.type || st.role || (st.plannerResponse ? 'PLANNER_RESPONSE' : '')).toUpperCase();
    const isPlanner = stepType.includes('PLANNER') || stepType.includes('MODEL') || stepType.includes('ASSISTANT') || Boolean(st.plannerResponse);
    if (isPlanner) {
      postSpeed = null; postSpeedStepOffset = -1; postSpeedCreatedMs = 0; postSpeedUsageSig = '';
    }
    const estText = estimatePostCheckpointStepText(st);
    if (estText) {
      const stepTok = estimateTokensQuick(estText);
      deltaTok += stepTok;
      if (isPlanner) {
        const tStart = parseTrajectoryTimestampMs(meta.createdAt || meta.created_at || meta.startedAt || st.createdAt || st.created_at);
        const tEnd = parseTrajectoryTimestampMs(meta.finishedGeneratingAt || meta.completedAt || meta.updatedAt || st.finishedGeneratingAt || st.completedAt || st.updatedAt);
        const durSec = (tStart > 0 && tEnd > tStart) ? (tEnd - tStart) / 1000 : 0;
        if (stepTok > 5 && durSec >= 0.2 && durSec < 600) {
          postSpeed = {
            tps: Number((stepTok / durSec).toFixed(1)), streamingTps: null, duration: Number(durSec.toFixed(2)),
            ttft: null, streamingSec: null, outputTokens: stepTok, thinkingTokens: 0, responseTokens: stepTok
          };
          postSpeedStepOffset = idx;
          postSpeedCreatedMs = tEnd || tStart || 0;
          postSpeedUsageSig = '';
        }
      }
    }
  }

  const totIn = baseIn + baseCached + baseCreate;
  return {
    postUsed: baseUsed + deltaTok,
    postInput: totIn + deltaTok,
    postCached: baseCached,
    postCacheCreate: baseCreate,
    postOutput: baseOut,
    postHitRate: totIn > 0 ? Number(((baseCached / totIn) * 100).toFixed(1)) : 100,
    postSpeed,
    postSpeedStepOffset,
    postSpeedCreatedMs,
    postSpeedUsageSig,
    exactRelIdx,
    hasExactUsage
  };
}

function resolveCollectorContextLimits(modelStr, modelId, mergedConfigs, capabilitiesById, observedRuntimeBudget) {
  const combined = `${modelId || ''} ${modelStr || ''}`.trim();
  const upper = combined.toUpperCase();
  let physicalMaxTokens = 0;
  if (capabilitiesById && typeof capabilitiesById === 'object') {
    for (const [k, cap] of Object.entries(capabilitiesById)) {
      const mx = Number(cap?.maxTokens || 0);
      if (mx > 0 && combined && (k.toLowerCase() === String(modelId || '').toLowerCase() || k.toLowerCase() === String(modelStr || '').toLowerCase())) {
        physicalMaxTokens = mx; break;
      }
    }
  }
  if (!physicalMaxTokens && Array.isArray(mergedConfigs)) {
    for (const cfg of mergedConfigs) {
      if (!cfg) continue;
      const cid = String(cfg.modelId || cfg.modelOrAlias?.model || cfg.model || '').toLowerCase();
      const lbl = String(cfg.label || '').toLowerCase();
      if ((modelId && cid === String(modelId).toLowerCase()) || (modelStr && (lbl === String(modelStr).toLowerCase() || cid === String(modelStr).toLowerCase()))) {
        const mx = Number(cfg.maxTokens || 0);
        if (mx > 0) { physicalMaxTokens = mx; break; }
      }
    }
  }
  if (!physicalMaxTokens) {
    if (upper.includes('GPT_OSS') || upper.includes('GPT-OSS') || upper.includes('120B')) physicalMaxTokens = 131072;
    else if (upper.includes('CLAUDE') || upper.includes('OPUS') || upper.includes('SONNET')) physicalMaxTokens = /5[._-]5|M40[0-5]/.test(upper) ? 1000000 : 200000;
    else if (upper.includes('GEMINI') || upper.includes('NEON') || upper.includes('CARBON') || upper.includes('ARGON') || upper.includes('HYDROGEN') || upper.includes('ORCHESTRATOR') || upper.includes('FLASH') || /M41[789]|M427|M43[78]|M52[5-9]|M53[0-7]|M578|M66[7-9]|M670|M681|M31[89]|M32[0-2]/.test(upper)) physicalMaxTokens = 1048576;
    else if (combined) physicalMaxTokens = 256000;
  }

  let customFixed = 0;
  try {
    const customSettings = loadCustomPlanSettings();
    if (customSettings?.contextScopeMode !== 'per_model') {
      if (customSettings?.contextUnifiedPreference?.mode === 'fixed' && Number(customSettings.contextUnifiedPreference.limitTokens) > 0) {
        customFixed = Math.round(Number(customSettings.contextUnifiedPreference.limitTokens));
      }
    } else if (customSettings?.contextPreferences && typeof customSettings.contextPreferences === 'object') {
      const candKeys = [modelId, modelStr, resolveStableModelId(modelId, mergedConfigs), resolveStableModelId(modelStr, mergedConfigs)]
        .map((v) => String(v || '').trim().toLowerCase()).filter(Boolean);
      for (const [k, entry] of Object.entries(customSettings.contextPreferences)) {
        if (!entry || entry.mode !== 'fixed' || !(Number(entry.limitTokens) > 0)) continue;
        const entryKeys = [k, entry.modelId, entry.label].map((v) => String(v || '').trim().toLowerCase()).filter(Boolean);
        if (candKeys.some((ck) => entryKeys.includes(ck))) { customFixed = Math.round(Number(entry.limitTokens)); break; }
      }
    }
  } catch { }

  const rtBudget = Number(observedRuntimeBudget) > 0 ? Math.round(Number(observedRuntimeBudget)) : 0;
  const compressionBudget = customFixed > 0
    ? customFixed
    : (rtBudget > 0 ? rtBudget : (physicalMaxTokens > 0 && physicalMaxTokens < 512000 ? physicalMaxTokens : (physicalMaxTokens >= 512000 ? 512000 : (combined ? 256000 : 0))));
  return {
    compressionBudget: compressionBudget || null,
    runtimeBudget: rtBudget || null,
    customFixedLimit: customFixed || null,
    physicalMaxTokens: physicalMaxTokens || null
  };
}

async function collect(origin, id, options = {}) {
  if (!isValidLocalLoopbackOrigin(origin) || !STRICT_UUID_RE.test(String(id || ''))) throw new Error('无效本机会话');
  const key = `${origin}/${id}`;
  const supersede = options.supersedePrevious === true;
  const mySeq = supersede ? (++collectSeqCounter) : 0;
  const abortController = supersede ? new AbortController() : null;
  if (supersede) {
    const prevLatest = latestCollectSeqByOrigin.get(origin);
    if (prevLatest && prevLatest.id !== id && prevLatest.abortController) {
      try { prevLatest.abortController.abort(); } catch { }
    }
    latestCollectSeqByOrigin.set(origin, { seq: mySeq, id, abortController });
  }
  const isSuperseded = () => {
    if (!supersede) return false;
    const latest = latestCollectSeqByOrigin.get(origin);
    return Boolean((latest && latest.seq > mySeq && latest.id !== id) || abortController?.signal?.aborted);
  };
  const previous = conversations.get(key);
  if (previous?.pending) return previous.pending;
  if (options.force) filesCache.clear();
  const prevStepCount = Number(previous?.result?.latest?.stepCount ?? previous?.result?.session?.steps ?? 0);
  const isVeryLongConversation = prevStepCount >= 1000;
  const isLongConversation = prevStepCount >= 120 || Boolean(previous?.result?.session?.skippedLargeArchive);
  const defaultShortTtlMs = isVeryLongConversation ? 15000 : (isLongConversation ? 15000 : 12000);
  const shortCacheTtlMs = (typeof options.shortCacheTtlMs === 'number' && Number.isFinite(options.shortCacheTtlMs) && options.shortCacheTtlMs >= 0)
    ? options.shortCacheTtlMs
    : defaultShortTtlMs;
  if (!options.force && previous?.result && Date.now() - previous.at < shortCacheTtlMs) return previous.result;
  const task = (async () => {
    const signal = abortController?.signal || null;
    try {
      let token = !options.force ? csrfTokenByOrigin.get(origin) : null;
      if (!token) {
        token = await resolveCollectCsrfToken(origin, signal, options, isSuperseded);
        if (isSuperseded()) return { version: '0.8.5', conversation: id, abortedStale: true, scannedAt: Date.now(), errors: [] };
        csrfTokenByOrigin.set(origin, token);
      }
      const reqOpts = { maxBytes: options.maxResponseBytes, timeoutMs: options.requestTimeoutMs };
      const call = async (method, body) => {
        try {
          return await request(origin, method, body, token, signal, reqOpts);
        } catch (err) {
          if (err && /HTTP 40[13]/.test(String(err.message || '')) && !signal?.aborted) {
            csrfTokenByOrigin.delete(origin);
            token = await resolveCollectCsrfToken(origin, signal, options, isSuperseded);
            if (isSuperseded()) return { version: '0.8.5', conversation: id, abortedStale: true, scannedAt: Date.now(), errors: [] };
            csrfTokenByOrigin.set(origin, token);
            return await request(origin, method, body, token, signal, reqOpts);
          }
          throw err;
        }
      };

      const fetchTailStepsForProbe = async (startOffset, maxPages = 3) => {
        const tailSteps = [];
        let eofOk = true;
        let reachedEof = false;
        let pageCount = 0;
        let stepCursor = Math.max(0, startOffset);
        let firstCall = true;
        while (pageCount < maxPages) {
          pageCount += 1;
          const pageRes = await call('GetCascadeTrajectorySteps', {
            cascadeId: id,
            stepOffset: stepCursor,
            trajectoryVerbosity: 3
          }).catch(() => null);
          if (isSuperseded()) return { aborted: true, supported: false, eofOk: false, steps: [] };
          const pageSteps = Array.isArray(pageRes?.steps) ? pageRes.steps : null;
          if (!pageSteps) {
            if (firstCall) return { aborted: false, supported: false, eofOk: false, steps: [] };
            eofOk = false;
            break;
          }
          firstCall = false;
          if (pageSteps.length === 0) {
            reachedEof = true;
            break;
          }
          tailSteps.push(...pageSteps);
          stepCursor += pageSteps.length;
          if (pageSteps.length < 20) {
            const eofCheck = await call('GetCascadeTrajectorySteps', {
              cascadeId: id,
              stepOffset: stepCursor,
              trajectoryVerbosity: 3
            }).catch(() => null);
            if (isSuperseded()) return { aborted: true, supported: false, eofOk: false, steps: [] };
            const moreSteps = Array.isArray(eofCheck?.steps) ? eofCheck.steps : null;
            if (!moreSteps) { eofOk = false; break; }
            if (!moreSteps.length) {
              reachedEof = true;
              break;
            }
            tailSteps.push(...moreSteps);
            stepCursor += moreSteps.length;
          }
        }
        return { aborted: false, supported: true, eofOk: eofOk && reachedEof, steps: tailSteps };
      };

      const prevResult = previous?.result;
      const prevGenCount = Number(prevResult?.generatorCount || 0);
      const probeReuseWindowMs = isVeryLongConversation ? 600000 : 120000;
      const canProbeReuse = Boolean(
        !options.force &&
        prevResult &&
        !prevResult.abortedStale &&
        !prevResult.latest?.error &&
        prevGenCount > 0 &&
        (Date.now() - Number(previous?.at || 0)) < probeReuseWindowMs
      );
      if (canProbeReuse) {
        try {
          const probe = await call('GetCascadeTrajectoryGeneratorMetadata', {
            cascadeId: id,
            generatorMetadataOffset: Math.max(0, prevGenCount - 1),
            includeMessages: false
          });
          if (isSuperseded()) return { version: '0.8.5', conversation: id, abortedStale: true, scannedAt: Date.now(), errors: [] };
          const probeRows = Array.isArray(probe?.generatorMetadata) ? probe.generatorMetadata : null;
          if (probeRows && probeRows.length <= 1) {
            const latestRow = probeRows[probeRows.length - 1] || null;
            const probeCallMeta = latestRow
              ? parseGeneratorCall(latestRow, id, 'desktop', { cascadeModelConfigs: prevResult.cascadeModelConfigs || [] })
              : null;
            const probeCallId = probeCallMeta?.callId || null;
            const prevCallId = prevResult.latestCallId || null;
            let usageMatches = false;
            if (probeCallId && prevCallId) {
              usageMatches = probeCallId === prevCallId;
            } else if (!probeCallId && !prevCallId && latestRow && prevResult.latest) {
              const probeSum = summarize(latestRow, { cascadeModelConfigs: prevResult.cascadeModelConfigs || [] });
              usageMatches = Boolean(
                probeSum &&
                Number(probeSum.actual ?? probeSum.used ?? 0) === Number(prevResult.latest.actual ?? prevResult.latest.used ?? 0) &&
                Number(probeSum.input ?? 0) === Number(prevResult.latest.input ?? 0) &&
                Number(probeSum.output ?? 0) === Number(prevResult.latest.output ?? 0)
              );
            }
            if (usageMatches) {
              let shouldReuseCached = true;
              if (prevStepCount > 0) {
                const tailStart = Math.max(0, prevStepCount - 1);
                const probeTail = await fetchTailStepsForProbe(tailStart);
                if (probeTail.aborted) return { version: '0.8.5', conversation: id, abortedStale: true, scannedAt: Date.now(), errors: [] };
                if (probeTail.supported) {
                  const tailSteps = probeTail.steps;
                  const addedSteps = tailSteps.length > 0 ? tailSteps.slice(1) : [];
                  const nextStepCount = Math.max(prevStepCount, tailStart + tailSteps.length);
                  let lastCpLocalIdx = -1;
                  for (let i = tailSteps.length - 1; i >= 0; i--) {
                    if (isCompletedCheckpointStep(tailSteps[i])) { lastCpLocalIdx = i; break; }
                  }
                  const absCpIdx = lastCpLocalIdx >= 0 ? (tailStart + lastCpLocalIdx) : -1;
                  const prevCpIdx = Number(prevResult.latest?.lastCheckpointStepIdx ?? -1);
                  const hasNewCompletedCp = absCpIdx >= 0 && absCpIdx > prevCpIdx;
                  if (hasNewCompletedCp) {
                    if (isVeryLongConversation && probeTail.eofOk && prevResult.latest) {
                      const cfgs = prevResult.cascadeModelConfigs || [];
                      const priorUsed = Number(prevResult.latest.actual ?? prevResult.latest.used ?? 0) || 0;
                      const postEval = evaluatePostCheckpointSlice(tailSteps.slice(lastCpLocalIdx), true, { priorUsed });
                      const { postUsed, postInput, postCached, postCacheCreate, postOutput, postHitRate, postSpeed, postSpeedStepOffset, postSpeedCreatedMs, postSpeedUsageSig, exactRelIdx } = postEval;
                      const activeModelStr = prevResult.latest.model || '';
                      const activeModelId = prevResult.latest.modelId || prevResult.latest.modelRaw || '';
                      const resolvedFastLimits = resolveCollectorContextLimits(
                        activeModelStr,
                        activeModelId,
                        cfgs,
                        prevResult.modelCapabilitiesById || null,
                        prevResult.latest.runtimeBudget ?? prevResult.latest.budget
                      );
                      const effBudget = resolvedFastLimits.compressionBudget || prevResult.latest.budget || 512000;
                      const postPct = effBudget > 0 ? (postUsed / effBudget) * 100 : null;
                      const scannedNow = Date.now();
                      const updatedLatest = {
                        ...prevResult.latest,
                        used: postUsed,
                        actual: postUsed,
                        estimate: postUsed,
                        budget: effBudget,
                        runtimeBudget: resolvedFastLimits.runtimeBudget,
                        physicalMaxTokens: resolvedFastLimits.physicalMaxTokens,
                        estimated: false,
                        exceeded: false,
                        network: false,
                        error: '',
                        errorClassification: { kind: 'none' },
                        input: postInput,
                        cached: postCached,
                        cacheCreation: postCacheCreate || 0,
                        uncachedInput: Math.max(0, postInput - postCached),
                        cacheHitRate: postHitRate,
                        output: postOutput,
                        speed: postSpeed,
                        speedStepIndex: postSpeed && postSpeedStepOffset >= 0 ? (absCpIdx + postSpeedStepOffset) : -1,
                        speedCreatedAtMs: postSpeed ? postSpeedCreatedMs : 0,
                        speedUsageSignature: postSpeed ? postSpeedUsageSig : '',
                        metaMaxStepIndex: -1,
                        exactUsageStepIndex: absCpIdx + exactRelIdx,
                        percent: postPct,
                        status: 'reported',
                        compressionDetected: true,
                        compressionBefore: priorUsed > postUsed ? priorUsed : 0,
                        compressionAfter: postUsed,
                        compressionDrop: priorUsed > postUsed ? (priorUsed - postUsed) : 0,
                        cacheDropDetected: false,
                        cacheCliffRisk: postUsed >= 328000 ? 'critical' : (postUsed >= 240000 ? 'warn' : 'none'),
                        postCompactAtGeneratorCount: prevGenCount,
                        lastCheckpointStepIdx: absCpIdx,
                        stepCount: nextStepCount,
                        updatedAtMs: scannedNow
                      };
                      const nextSession = prevResult.session ? { ...prevResult.session, steps: nextStepCount } : prevResult.session;
                      if (nextSession?.currentError && Number(nextSession.currentError.index) <= absCpIdx) {
                        nextSession.currentError = null;
                      }
                      const refreshed = {
                        ...prevResult,
                        latest: updatedLatest,
                        preCompactLatest: prevResult.preCompactLatest || prevResult.latest,
                        session: nextSession,
                        scannedAt: scannedNow
                      };
                      setBoundedMap(conversations, key, { result: refreshed, at: scannedNow }, CONVERSATIONS_CACHE_MAX_ENTRIES);
                      return refreshed;
                    }
                    shouldReuseCached = false;
                  } else {
                    const prevCpRevoked = Boolean(
                      prevResult.latest?.compressionDetected &&
                      prevCpIdx >= tailStart &&
                      !isCompletedCheckpointStep(tailSteps[prevCpIdx - tailStart])
                    );
                    const hasAddedError = addedSteps.some((s) => Boolean(s?.errorMessage || s?.plannerResponse?.error || /ERROR/i.test(String(s?.type || ''))));
                    const hasAddedMedia = addedSteps.some((s) => Boolean(
                      s?.userInput?.media?.length || s?.userInput?.attachments?.length ||
                      s?.userInput?.files?.length || s?.userInput?.images?.length
                    ));
                    const hasAddedInlineUsage = addedSteps.some((s) => {
                      if (isCheckpointTrajectoryStep(s)) return false;
                      const m = s?.metadata || s;
                      const mu = m?.modelUsage || s?.modelUsage || s?.usage || null;
                      const sm = (mu && (mu.model || mu.modelId)) || m?.generatorModel || s?.model || '';
                      return Boolean(extractUsageTriplet(mu) && !isCollectorShadowOrImageModel(sm));
                    });
                    const hasPostCompactTextGrowth = Boolean(
                      prevResult.latest?.compressionDetected &&
                      addedSteps.some((s) => !isCheckpointTrajectoryStep(s) && Boolean(estimatePostCheckpointStepText(s)))
                    );
                    if (prevCpRevoked || !probeTail.eofOk || !tailSteps.length || hasAddedError || hasAddedMedia || hasAddedInlineUsage || hasPostCompactTextGrowth || (!isVeryLongConversation && addedSteps.length > 0)) {
                      shouldReuseCached = false;
                    } else if (addedSteps.length > 0) {
                      const nextLatestSync = prevResult.latest ? { ...prevResult.latest, stepCount: nextStepCount } : prevResult.latest;
                      const nextSessionSync = prevResult.session ? { ...prevResult.session, steps: nextStepCount } : prevResult.session;
                      const refreshedAdded = { ...prevResult, latest: nextLatestSync, session: nextSessionSync, scannedAt: Date.now() };
                      setBoundedMap(conversations, key, { result: refreshedAdded, at: Date.now() }, CONVERSATIONS_CACHE_MAX_ENTRIES);
                      return refreshedAdded;
                    }
                  }
                }
              }
              if (shouldReuseCached) {
                const refreshed = { ...prevResult, scannedAt: Date.now() };
                setBoundedMap(conversations, key, { result: refreshed, at: Date.now() }, CONVERSATIONS_CACHE_MAX_ENTRIES);
                return refreshed;
              }
            }
          }
          // 超长会话 (>= 1000 steps) 活跃期新增模型调用：只做 O(1) 尾部步骤检查，无 checkpoint/新增媒体/错误则原地刷新 latest，避免重扫 173MB
          const firstProbeMeta = probeRows && probeRows.length >= 1
            ? parseGeneratorCall(probeRows[0], id, 'desktop', { cascadeModelConfigs: prevResult.cascadeModelConfigs || [] })
            : null;
          let probeAnchorMatches = false;
          if (probeRows && probeRows.length >= 1) {
            if (prevResult.latestCallId && firstProbeMeta?.callId) {
              probeAnchorMatches = firstProbeMeta.callId === prevResult.latestCallId;
            } else if (!prevResult.latestCallId && !firstProbeMeta?.callId && prevResult.latest) {
              const firstSum = summarize(probeRows[0], { cascadeModelConfigs: prevResult.cascadeModelConfigs || [] });
              probeAnchorMatches = Boolean(
                firstSum &&
                Number(firstSum.actual ?? firstSum.used ?? 0) === Number(prevResult.latest.actual ?? prevResult.latest.used ?? 0) &&
                Number(firstSum.input ?? 0) === Number(prevResult.latest.input ?? 0) &&
                Number(firstSum.output ?? 0) === Number(prevResult.latest.output ?? 0)
              );
            }
          }
          if (isVeryLongConversation && probeAnchorMatches && probeRows.length >= 1 && prevResult.latest && !prevResult.latest.compressionDetected) {
            const probeTail = await fetchTailStepsForProbe(Math.max(0, prevStepCount - 1));
            if (probeTail.aborted) return { version: '0.8.5', conversation: id, abortedStale: true, scannedAt: Date.now(), errors: [] };
            const tailSteps = probeTail.steps;
            const tailFetchOk = probeTail.supported && probeTail.eofOk;
            const addedSteps = tailSteps.length > 0 ? tailSteps.slice(1) : null;
            const hasSpecialTail = !tailFetchOk || !tailSteps.length || tailSteps.some((s) => (
              isCheckpointTrajectoryStep(s)
              || Boolean(s?.errorMessage || s?.plannerResponse?.error)
              || /ERROR/i.test(String(s?.type || ''))
            )) || Boolean(addedSteps && addedSteps.some((s) => (
              (Array.isArray(s?.userInput?.media) && s.userInput.media.length > 0)
              || (Array.isArray(s?.media) && s.media.length > 0)
            )));
            if (!hasSpecialTail) {
              const allProbeRows = probeRows.slice();
              let genCursor = Math.max(0, prevGenCount - 1) + probeRows.length;
              let genPagesOk = true;
              let genPageCount = 0;
              while (genPageCount < 3) {
                genPageCount += 1;
                const nextGenRes = await call('GetCascadeTrajectoryGeneratorMetadata', {
                  cascadeId: id,
                  generatorMetadataOffset: genCursor,
                  includeMessages: false
                }).catch(() => null);
                if (isSuperseded()) return { version: '0.8.5', conversation: id, abortedStale: true, scannedAt: Date.now(), errors: [] };
                const moreRows = Array.isArray(nextGenRes?.generatorMetadata) ? nextGenRes.generatorMetadata : null;
                if (!moreRows) { genPagesOk = false; break; }
                if (!moreRows.length) break;
                allProbeRows.push(...moreRows);
                genCursor += moreRows.length;
              }
              if (genPageCount >= 3 && allProbeRows.length > probeRows.length + 100) {
                genPagesOk = false;
              }
              const cfgs = prevResult.cascadeModelConfigs || [];
              const lastRowIdx = allProbeRows.length - 1;
              const lastRawRow = lastRowIdx >= 0 ? allProbeRows[lastRowIdx] : null;
              const lastCand = lastRawRow ? summarize(lastRawRow, { cascadeModelConfigs: cfgs }) : null;
              // 绝不吞掉最新的溢出/报错/压缩，出现时立即放弃快路径回落全量扫描
              const lastHasSpecialState = Boolean(lastCand && (lastCand.exceeded || lastCand.error || lastCand.compressionDetected));
              if (genPagesOk && !lastHasSpecialState && lastCand && lastRawRow) {
                const nextLatest = lastCand;
                const nextMetaRow = lastRawRow;
                const nextCallMeta = parseGeneratorCall(nextMetaRow, id, 'desktop', { cascadeModelConfigs: cfgs });
                const resolvedFastLimits = resolveCollectorContextLimits(
                  nextLatest.model || prevResult.latest.model || '',
                  nextLatest.modelId || nextLatest.modelRaw || prevResult.latest.modelId || '',
                  cfgs,
                  prevResult.modelCapabilitiesById || null,
                  nextLatest.budget ?? prevResult.latest.budget
                );
                const effBudget = resolvedFastLimits.compressionBudget || nextLatest.budget || prevResult.latest.budget || null;
                const nextStepCount = Math.max(prevStepCount, Math.max(0, prevStepCount - 1) + tailSteps.length);
                const nextMetaMaxStep = extractGeneratorRowMaxStepIndex(nextMetaRow);
                const gmSigFast = extractUsageTriplet(nextMetaRow?.chatModel?.usage || nextMetaRow?.usage);
                const gmTimeMsFast = parseTrajectoryTimestampMs(nextMetaRow?.chatModel?.chatStartMetadata?.createdAt || nextMetaRow?.createdAt);
                const totalInFast = Number(nextLatest.input || 0);
                const uncachedInFast = Number(nextLatest.uncachedInput ?? Math.max(0, totalInFast - Number(nextLatest.cached || 0)));
                const hadPriorHighCacheFast = allProbeRows.slice(0, lastRowIdx).some((r) => {
                  const s = summarize(r, { cascadeModelConfigs: cfgs });
                  return (s?.cached || 0) >= 50000;
                }) || ((prevResult.latest.cached || 0) >= 50000);
                const nextCacheDropDetected = Boolean(
                  totalInFast >= 150000 && nextLatest.cacheHitRate != null && nextLatest.cacheHitRate < 25 && (hadPriorHighCacheFast || uncachedInFast >= 240000)
                );
                const nextCacheCliffRisk = (nextLatest.actual || 0) >= 328000 ? 'critical' : ((nextLatest.actual || 0) >= 240000 ? 'warn' : 'none');
                const exactIdxFast = nextMetaMaxStep >= 0
                  ? nextMetaMaxStep
                  : Math.max(prevResult.latest.exactUsageStepIndex ?? -1, nextStepCount - 1);
                const keepSpeedFast = Boolean(nextLatest.speed);
                const updatedLatest = {
                  ...prevResult.latest,
                  ...nextLatest,
                  budget: effBudget,
                  runtimeBudget: resolvedFastLimits.runtimeBudget,
                  physicalMaxTokens: resolvedFastLimits.physicalMaxTokens,
                  percent: (nextLatest.actual != null && effBudget > 0) ? (nextLatest.actual / effBudget) * 100 : nextLatest.percent,
                  cacheDropDetected: nextCacheDropDetected,
                  cacheCliffRisk: nextCacheCliffRisk,
                  speed: keepSpeedFast ? nextLatest.speed : null,
                  speedStepIndex: keepSpeedFast ? exactIdxFast : -1,
                  speedCreatedAtMs: keepSpeedFast ? gmTimeMsFast : 0,
                  speedUsageSignature: keepSpeedFast ? gmSigFast : '',
                  metaMaxStepIndex: nextMetaMaxStep,
                  exactUsageStepIndex: exactIdxFast,
                  stepCount: nextStepCount,
                  updatedAtMs: Date.now()
                };
                const refreshed = {
                  ...prevResult,
                  latest: updatedLatest,
                  latestCallId: nextCallMeta?.callId || prevResult.latestCallId || null,
                  generatorCount: Math.max(prevGenCount, Math.max(0, prevGenCount - 1) + allProbeRows.length),
                  session: prevResult.session ? { ...prevResult.session, steps: nextStepCount } : prevResult.session,
                  scannedAt: Date.now()
                };
                setBoundedMap(conversations, key, { result: refreshed, at: Date.now() }, CONVERSATIONS_CACHE_MAX_ENTRIES);
                return refreshed;
              }
            }
          }
        } catch {
          // 轻量探针失败或测试 mock 未实现该调用时，静默回落至完整扫描路径
        }
      }
      let full = null;
      let largeTrajectoryFallbackReason = '';
      try {
        full = await call('GetCascadeTrajectory', { cascadeId: id, trajectoryVerbosity: 3 });
      } catch (err) {
        const msg = String(err?.message || err || '');
        if (/本地响应过大|本机接口读取超时|Cannot create a string longer|ERR_STRING_TOO_LONG/i.test(msg) && !isSuperseded() && !signal?.aborted) {
          largeTrajectoryFallbackReason = msg;
        } else {
          throw err;
        }
      }
      if (isSuperseded()) return { version: '0.8.5', conversation: id, abortedStale: true, scannedAt: Date.now(), errors: [] };

      let wsPath = null;
      let session = null;
      let stepCapabilities = {};
      let steps = [];
      let fallbackTailSteps = [];
      let fallbackTailBaseOffset = 0;
      let attachments = [];
      const attachmentTotal = empty();
      const postCheckpointAttachmentTotal = empty();
      let total = null;
      let count = 0;
      let tail = null;

      if (!largeTrajectoryFallbackReason) {
        const trajectory = full.trajectory;
        if (!trajectory) throw new Error('未取得会话历史，无法完整统计');
        wsPath = extractWorkspaceFromTrajectory(trajectory);
        if (wsPath) conversationWorkspaces.set(id.toLowerCase(), wsPath);
        steps = trajectory.steps || [];
        const expected = Number(full.numTotalSteps ?? steps.length);
        while (steps.length < expected) {
          if (isSuperseded()) return { version: '0.8.5', conversation: id, abortedStale: true, scannedAt: Date.now(), errors: [] };
          const page = await call('GetCascadeTrajectorySteps', { cascadeId: id, stepOffset: steps.length, trajectoryVerbosity: 3 });
          if (!page.steps?.length) throw new Error(`历史仅取得 ${steps.length}/${expected} 步，扫描未完成`);
          steps.push(...page.steps);
        }
        if (isSuperseded()) return { version: '0.8.5', conversation: id, abortedStale: true, scannedAt: Date.now(), errors: [] };
        session = analyzeSteps(steps);
        stepCapabilities = extractObservedModelInfoFromSteps(steps);
        attachments = await scanFiles(session.media, { signal });
        if (isSuperseded()) return { version: '0.8.5', conversation: id, abortedStale: true, scannedAt: Date.now(), errors: [] };
        for (const a of attachments) { const n = a.references || 1; add(attachmentTotal, Object.fromEntries(['chars', 'bytes', 'low', 'high'].map(k => [k, (a[k] || 0) * n]))); }
        if (session.postCheckpoint?.mediaRefs) {
          for (let idx = 0; idx < attachments.length; idx++) {
            const origMedia = session.media[idx];
            const a = attachments[idx];
            const postRefs = origMedia?.uri ? (session.postCheckpoint.mediaRefs[origMedia.uri] || 0) : 0;
            if (postRefs > 0 && a) {
              add(postCheckpointAttachmentTotal, Object.fromEntries(['chars', 'bytes', 'low', 'high'].map(k => [k, (a[k] || 0) * postRefs])));
            }
          }
        }
        total = add({ ...session.total }, attachmentTotal);
        count = Number(full.numTotalGeneratorMetadata ?? trajectory.generatorMetadata?.length ?? 0);
        tail = await call('GetCascadeTrajectoryGeneratorMetadata', { cascadeId: id, generatorMetadataOffset: Math.max(0, count - 3), includeMessages: false });
      } else {
        // 超大会话归档突破响应阈值时，直接拉取 metadata 尾部保留精确上下文用量，并补拉尾部 40 步兜底识别新增 CHECKPOINT
        wsPath = conversationWorkspaces.get(id.toLowerCase()) || null;
        session = analyzeSteps([]);
        total = { ...session.total };
        const prevGenCount = Number(previous?.result?.generatorCount || 0);
        if (prevGenCount > 0) {
          const tryOffset = Math.max(0, prevGenCount - 3);
          const tryTail = await call('GetCascadeTrajectoryGeneratorMetadata', { cascadeId: id, generatorMetadataOffset: tryOffset, includeMessages: false });
          const tryRows = Array.isArray(tryTail?.generatorMetadata) ? tryTail.generatorMetadata : [];
          if (tryRows.length > 0) {
            tail = tryTail;
            count = tryOffset + tryRows.length;
          } else {
            tail = await call('GetCascadeTrajectoryGeneratorMetadata', { cascadeId: id, generatorMetadataOffset: 0, includeMessages: false });
            count = Array.isArray(tail?.generatorMetadata) ? tail.generatorMetadata.length : 0;
          }
        } else {
          tail = await call('GetCascadeTrajectoryGeneratorMetadata', { cascadeId: id, generatorMetadataOffset: 0, includeMessages: false });
          count = Array.isArray(tail?.generatorMetadata) ? tail.generatorMetadata.length : 0;
        }
        const metaProbe = await call('GetCascadeTrajectory', { cascadeId: id, trajectoryVerbosity: 0 }).catch(() => null);
        if (isSuperseded()) return { version: '0.8.5', conversation: id, abortedStale: true, scannedAt: Date.now(), errors: [] };
        const probeGenTotal = Number(metaProbe?.numTotalGeneratorMetadata || 0) || 0;
        if (probeGenTotal > count) {
          const gmOff = Math.max(0, probeGenTotal - 3);
          const tailNew = await call('GetCascadeTrajectoryGeneratorMetadata', { cascadeId: id, generatorMetadataOffset: gmOff, includeMessages: false }).catch(() => null);
          if (isSuperseded()) return { version: '0.8.5', conversation: id, abortedStale: true, scannedAt: Date.now(), errors: [] };
          const tailNewRows = Array.isArray(tailNew?.generatorMetadata) ? tailNew.generatorMetadata : [];
          if (tailNewRows.length > 0) {
            tail = tailNew;
            count = gmOff + tailNewRows.length;
          }
        }
        const fallbackTotalSteps = (Number(metaProbe?.numTotalSteps || 0) || 0) || prevStepCount;
        if (fallbackTotalSteps > 0) {
          const tailOff = Math.max(0, fallbackTotalSteps - 40);
          const tailProbe = await fetchTailStepsForProbe(tailOff, 4);
          if (tailProbe.aborted) return { version: '0.8.5', conversation: id, abortedStale: true, scannedAt: Date.now(), errors: [] };
          if (tailProbe.supported && tailProbe.steps.length > 0) {
            fallbackTailSteps = tailProbe.steps;
            fallbackTailBaseOffset = tailOff;
            session.steps = Math.max(fallbackTotalSteps, tailOff + tailProbe.steps.length);
          } else {
            session.steps = fallbackTotalSteps;
          }
        }
      }

      let latest = null;
      let knownCascadeConfigs = Array.isArray(cachedHostUserStatus?.cascadeModelConfigs) ? cachedHostUserStatus.cascadeModelConfigs : [];
      const hasAnyCap = knownCascadeConfigs.some(c => Number.isFinite(c?.maxTokens) && c.maxTokens > 0);
      if (!knownCascadeConfigs.length || !hasAnyCap) {
        try {
          const freshStatus = await fetchUserStatusFromHost();
          if (Array.isArray(freshStatus?.cascadeModelConfigs) && freshStatus.cascadeModelConfigs.length) {
            knownCascadeConfigs = freshStatus.cascadeModelConfigs;
          }
        } catch { }
      }
      const mergedCascadeConfigs = mergeModelCapabilitiesIntoConfigs(
        knownCascadeConfigs,
        cachedHostUserStatus?.availableModelDetails || null,
        stepCapabilities
      );
      const modelCapabilitiesById = {
        ...(cachedHostUserStatus?.availableModelDetails || {}),
        ...stepCapabilities
      };
      const tailRows = Array.isArray(tail.generatorMetadata) ? tail.generatorMetadata : [];
      let latestModel = null;
      let latestGeneratorMeta = null;
      let latestCallId = null;
      let latestMetaRow = null;
      let latestRowIdx = -1;
      const reversedTail = tailRows.slice().reverse();
      for (let rIdx = tailRows.length - 1; rIdx >= 0; rIdx--) {
        const m = tailRows[rIdx];
        latest = summarize(m, { cascadeModelConfigs: mergedCascadeConfigs });
        if (latest) {
          latestGeneratorMeta = m;
          latestModel = m.chatModel;
          latestMetaRow = m;
          latestRowIdx = rIdx;
          const callMeta = parseGeneratorCall(m, id, 'desktop', { cascadeModelConfigs: mergedCascadeConfigs });
          latestCallId = callMeta?.callId || null;
          break;
        }
      }
      const cpScanSteps = !largeTrajectoryFallbackReason ? steps : fallbackTailSteps;
      const cpScanBaseOffset = !largeTrajectoryFallbackReason ? 0 : fallbackTailBaseOffset;
      let localCpIdx = -1;
      for (let sIdx = cpScanSteps.length - 1; sIdx >= 0; sIdx--) {
        if (isCompletedCheckpointStep(cpScanSteps[sIdx])) {
          localCpIdx = sIdx;
          break;
        }
      }
      const lastCheckpointStepIdx = localCpIdx >= 0 ? (cpScanBaseOffset + localCpIdx) : -1;
      const effectiveCpIdx = !largeTrajectoryFallbackReason ? session.lastCheckpointIndex : lastCheckpointStepIdx;
      const referenceLatest = latest ? { ...latest } : null;
      let referenceChatModel = latestModel;
      if (effectiveCpIdx >= 0 && reversedTail.length > 1) {
        const isSummarizerMeta = latestGeneratorMeta && extractGeneratorMaxStep(latestGeneratorMeta) === effectiveCpIdx;
        for (const m of reversedTail) {
          if (m === latestGeneratorMeta) continue;
          const candSum = summarize(m, { cascadeModelConfigs: mergedCascadeConfigs });
          if (!candSum) continue;
          if (referenceLatest && !referenceLatest.budget && candSum.budget) referenceLatest.budget = candSum.budget;
          if (isSummarizerMeta) {
            if (candSum.model) {
              referenceLatest.model = candSum.model;
              referenceLatest.modelId = candSum.modelId || referenceLatest.modelId;
              referenceLatest.modelRaw = candSum.modelRaw || referenceLatest.modelRaw;
            }
            if (m.chatModel && (!referenceChatModel?.tools?.length && m.chatModel.tools?.length)) referenceChatModel = m.chatModel;
          }
          if (referenceLatest?.budget && (!isSummarizerMeta || referenceChatModel?.tools?.length)) break;
        }
      }
      if (latest && latestRowIdx >= 0) {
        const hadPriorHighCache = tailRows.slice(0, latestRowIdx).some((r) => {
          const s = summarize(r, { cascadeModelConfigs: mergedCascadeConfigs });
          return (s?.cached || 0) >= 50000;
        });
        const totalIn = Number(latest.input || 0);
        const uncachedIn = Number(latest.uncachedInput ?? Math.max(0, totalIn - Number(latest.cached || 0)));
        latest.cacheDropDetected = Boolean(
          totalIn >= 150000 && latest.cacheHitRate != null && latest.cacheHitRate < 25 && (hadPriorHighCache || uncachedIn >= 240000)
        );
        latest.cacheCliffRisk = (latest.actual || 0) >= 328000 ? 'critical' : ((latest.actual || 0) >= 240000 ? 'warn' : 'none');
      }
      const systemSourceModel = referenceChatModel || latestModel;
      const system = systemSourceModel ? measure((systemSourceModel.promptSections || []).map(p => p.content || '').join('\n') || systemSourceModel.systemPrompt || '') : empty();
      const definitions = systemSourceModel ? measure(JSON.stringify(systemSourceModel.tools || [])) : empty();
      session.groups.system = system; session.groups.definitions = definitions;
      if (total) { add(total, system); add(total, definitions); }
      const postCompactActiveTotal = (!largeTrajectoryFallbackReason && session.postCheckpoint)
        ? add(add(add({ ...session.postCheckpoint.textTotal }, postCheckpointAttachmentTotal), system), definitions)
        : null;

      // 检测最新已完成 CHECKPOINT（/compact）步骤：若最新 GeneratorMetadata 早于 CHECKPOINT，立即废弃压缩前旧值并回落至压缩后有效基线（优先精确用量，否则摘要估算）
      const scannedNow = Date.now();
      const fallbackStepModel = (() => {
        for (let sIdx = cpScanSteps.length - 1; sIdx >= 0; sIdx--) {
          const st = cpScanSteps[sIdx];
          if (isCheckpointTrajectoryStep(st)) continue;
          const mid = st?.metadata?.modelUsage?.model || st?.modelUsage?.model || st?.metadata?.generatorModel || st?.userInput?.userConfig?.plannerConfig?.planModel || '';
          if (mid) return String(mid);
        }
        return '';
      })();
      const activeModelStr = referenceLatest?.model || latest?.model || latestModel?.modelDisplayName || latestModel?.model || fallbackStepModel || '';
      const activeModelId = referenceLatest?.modelId || latest?.modelId || latest?.modelRaw || fallbackStepModel || '';
      const resolvedLimits = resolveCollectorContextLimits(
        activeModelStr,
        activeModelId,
        mergedCascadeConfigs,
        modelCapabilitiesById,
        referenceLatest?.budget ?? latest?.budget
      );

      const inspectStepsBySig = (sig, scanList = steps, baseOff = 0) => {
        if (!sig || !Array.isArray(scanList) || !scanList.length) return { index: -1, count: 0 };
        let hit = -1;
        let hitCount = 0;
        for (let sIdx = 0; sIdx < scanList.length; sIdx++) {
          const st = scanList[sIdx];
          if (isCheckpointTrajectoryStep(st)) continue;
          const meta = st?.metadata || st;
          const mu = meta?.modelUsage || st?.modelUsage || st?.usage || null;
          const sm = (mu && (mu.model || mu.modelId)) || meta?.generatorModel || st?.model || '';
          if (!isCollectorShadowOrImageModel(sm) && extractUsageTriplet(mu) === sig) {
            hitCount += 1;
            if (hitCount === 1) hit = baseOff + sIdx;
            else hit = -1;
          }
        }
        return { index: hitCount === 1 ? hit : -1, count: hitCount };
      };
      const resolveUniqueStepBySig = (sig) => inspectStepsBySig(sig, cpScanSteps, cpScanBaseOffset).index;

      if (localCpIdx >= 0 && lastCheckpointStepIdx >= 0) {
        const rawMetaStep = extractGeneratorRowMaxStepIndex(latestMetaRow);
        const metaUsageObj = latestModel?.usage || latestMetaRow?.usage || null;
        const metaMaxStep = rawMetaStep >= 0 ? rawMetaStep : resolveUniqueStepBySig(extractUsageTriplet(metaUsageObj));
        const cpStep = cpScanSteps[localCpIdx];
        const cpTimeMs = parseTrajectoryTimestampMs(cpStep?.metadata?.createdAt || cpStep?.createdAt || cpStep?.metadata?.completedAt);
        const metaTimeMs = parseTrajectoryTimestampMs(latestModel?.chatStartMetadata?.createdAt || latestMetaRow?.createdAt);
        const metaPredatesCheckpoint = !latestMetaRow || (
          metaMaxStep >= 0
            ? metaMaxStep <= lastCheckpointStepIdx
            : ((metaTimeMs > 0 && cpTimeMs > 0) ? metaTimeMs <= cpTimeMs : !doesMetaMatchPostCheckpointStep(metaUsageObj, cpScanSteps, localCpIdx))
        );
        if (metaPredatesCheckpoint) {
          const priorUsed = Number(latest?.actual ?? latest?.used ?? 0) || 0;
          const postEval = evaluatePostCheckpointSlice(cpScanSteps.slice(localCpIdx), true, { priorUsed });
          const { postUsed, postInput, postCached, postCacheCreate, postOutput, postHitRate, postSpeed, postSpeedStepOffset, postSpeedCreatedMs, postSpeedUsageSig, exactRelIdx } = postEval;
          const effBudget = resolvedLimits.compressionBudget || 512000;
          const postPct = effBudget > 0 ? (postUsed / effBudget) * 100 : null;
          latest = {
            ...(latest || {}),
            used: postUsed, actual: postUsed, estimate: postUsed, budget: effBudget,
            runtimeBudget: resolvedLimits.runtimeBudget, physicalMaxTokens: resolvedLimits.physicalMaxTokens,
            estimated: false, exceeded: false, network: false, error: '', errorClassification: { kind: 'none' },
            input: postInput, cached: postCached, cacheCreation: postCacheCreate || 0, uncachedInput: Math.max(0, postInput - postCached),
            cacheHitRate: postHitRate, output: postOutput, speed: postSpeed,
            speedStepIndex: postSpeed && postSpeedStepOffset >= 0 ? (lastCheckpointStepIdx + postSpeedStepOffset) : -1,
            speedCreatedAtMs: postSpeed ? postSpeedCreatedMs : 0, speedUsageSignature: postSpeed ? postSpeedUsageSig : '',
            metaMaxStepIndex: -1, exactUsageStepIndex: lastCheckpointStepIdx + exactRelIdx, percent: postPct,
            model: activeModelStr,
            modelId: referenceLatest?.modelId || latest?.modelId || resolveStableModelId(activeModelId || activeModelStr, mergedCascadeConfigs) || null,
            modelRaw: referenceLatest?.modelRaw || latest?.modelRaw || activeModelId || activeModelStr,
            status: 'reported', compressionDetected: true,
            compressionBefore: priorUsed > postUsed ? priorUsed : 0, compressionAfter: postUsed,
            compressionDrop: priorUsed > postUsed ? (priorUsed - postUsed) : 0,
            cacheDropDetected: false, cacheCliffRisk: postUsed >= 328000 ? 'critical' : (postUsed >= 240000 ? 'warn' : 'none'),
            postCompactAtGeneratorCount: count, lastCheckpointStepIdx,
            stepCount: largeTrajectoryFallbackReason ? Number(session.steps || 0) : steps.length,
            updatedAtMs: scannedNow
          };
        }
      }

      if (latest && !latest.compressionDetected) {
        const effBudget = resolvedLimits.compressionBudget || latest.budget || null;
        const rawGmStep = extractGeneratorRowMaxStepIndex(latestMetaRow);
        const gmTimeMs = parseTrajectoryTimestampMs(latestModel?.chatStartMetadata?.createdAt || latestMetaRow?.createdAt);
        const gmSig = extractUsageTriplet(latestModel?.usage || latestMetaRow?.usage);
        const gmSigMatch = inspectStepsBySig(gmSig, cpScanSteps, cpScanBaseOffset);
        const gmMaxStep = rawGmStep >= 0 ? rawGmStep : gmSigMatch.index;
        let lastInlineUsageIdx = -1, plannerTurnCount = 0;
        if (!largeTrajectoryFallbackReason) {
          for (let sIdx = Math.max(0, lastCheckpointStepIdx + 1); sIdx < steps.length; sIdx++) {
            const st = steps[sIdx];
            if (isCheckpointTrajectoryStep(st)) continue;
            const meta = st?.metadata || st, mu = meta?.modelUsage || st?.modelUsage || st?.usage || null;
            const sm = (mu && (mu.model || mu.modelId)) || meta?.generatorModel || st?.model || '';
            if (extractUsageTriplet(mu) && !isCollectorShadowOrImageModel(sm)) { lastInlineUsageIdx = sIdx; plannerTurnCount += 1; continue; }
            const sType = String(st?.type || st?.role || (st?.plannerResponse ? 'PLANNER_RESPONSE' : '')).toUpperCase();
            if (sType.includes('PLANNER') || sType.includes('MODEL') || sType.includes('ASSISTANT') || Boolean(st?.plannerResponse)) plannerTurnCount += 1;
          }
        }
        let laterUsageIdx = -1;
        if (!largeTrajectoryFallbackReason && gmMaxStep >= 0) {
          for (let sIdx = gmMaxStep + 1; sIdx < steps.length; sIdx++) {
            const st = steps[sIdx];
            if (isCheckpointTrajectoryStep(st)) continue;
            const meta = st?.metadata || st, mu = meta?.modelUsage || st?.modelUsage || st?.usage || null;
            const sm = (mu && (mu.model || mu.modelId)) || meta?.generatorModel || st?.model || '';
            if (extractUsageTriplet(mu) && !isCollectorShadowOrImageModel(sm)) { laterUsageIdx = sIdx; break; }
          }
          if (laterUsageIdx < 0 && gmMaxStep < steps.length - 1) {
            const stAtGm = steps[gmMaxStep], metaAtGm = stAtGm?.metadata || stAtGm;
            const muAtGm = metaAtGm?.modelUsage || stAtGm?.modelUsage || stAtGm?.usage || null;
            if (extractUsageTriplet(muAtGm) && steps.slice(gmMaxStep + 1).some((s) => !isCheckpointTrajectoryStep(s) && Boolean(estimatePostCheckpointStepText(s)))) {
              laterUsageIdx = gmMaxStep;
            }
          }
        } else if (!largeTrajectoryFallbackReason && rawGmStep < 0 && gmMaxStep < 0 && gmSigMatch.count >= 2 && lastInlineUsageIdx >= 0) {
          // 仅当无步骤索引且用量签名在多轮重复出现（>= 2 次）导致归属不唯一时，回退至最新步骤切片重新计算并清空不可证旧速度
          laterUsageIdx = lastInlineUsageIdx;
        }
        if (laterUsageIdx >= 0 && (gmMaxStep < 0 || laterUsageIdx > gmMaxStep || (laterUsageIdx === gmMaxStep && gmMaxStep < steps.length - 1))) {
          const ev = evaluatePostCheckpointSlice(steps.slice(laterUsageIdx), false);
          latest = {
            ...latest,
            used: ev.postUsed, actual: ev.postUsed, estimate: ev.postUsed,
            budget: effBudget, runtimeBudget: resolvedLimits.runtimeBudget, physicalMaxTokens: resolvedLimits.physicalMaxTokens,
            input: ev.postInput, cached: ev.postCached, cacheCreation: ev.postCacheCreate || 0, uncachedInput: Math.max(0, ev.postInput - ev.postCached),
            cacheHitRate: ev.postHitRate, output: ev.postOutput, speed: ev.postSpeed,
            speedStepIndex: ev.postSpeed && ev.postSpeedStepOffset >= 0 ? (laterUsageIdx + ev.postSpeedStepOffset) : -1,
            speedCreatedAtMs: ev.postSpeed ? ev.postSpeedCreatedMs : 0, speedUsageSignature: ev.postSpeed ? ev.postSpeedUsageSig : '',
            metaMaxStepIndex: rawGmStep, exactUsageStepIndex: laterUsageIdx + ev.exactRelIdx,
            percent: effBudget > 0 && !latest.exceeded ? (ev.postUsed / effBudget) * 100 : latest.percent,
            lastCheckpointStepIdx, stepCount: steps.length, updatedAtMs: scannedNow
          };
        } else {
          const unprovenUnindexedSpeed = !largeTrajectoryFallbackReason && rawGmStep < 0 && gmMaxStep < 0 && (lastCheckpointStepIdx >= 0 || plannerTurnCount > 1);
          const keepSpeed = Boolean(latest.speed && !unprovenUnindexedSpeed);
          latest = {
            ...latest, budget: effBudget, runtimeBudget: resolvedLimits.runtimeBudget, physicalMaxTokens: resolvedLimits.physicalMaxTokens,
            percent: (latest.actual != null && effBudget > 0 && !latest.exceeded) ? (latest.actual / effBudget) * 100 : latest.percent,
            speed: keepSpeed ? latest.speed : null,
            speedStepIndex: keepSpeed ? gmMaxStep : -1, speedCreatedAtMs: keepSpeed ? gmTimeMs : 0, speedUsageSignature: keepSpeed ? gmSig : '',
            metaMaxStepIndex: rawGmStep, exactUsageStepIndex: gmMaxStep, lastCheckpointStepIdx, stepCount: largeTrajectoryFallbackReason ? Number(session.steps || 0) : steps.length, updatedAtMs: scannedNow
          };
        }
      }

      if (session.currentError && (!latest?.compressionDetected || session.currentError.index > lastCheckpointStepIdx)) {
        const fromStep = summarize({ chatModel: { retryInfos: [{ error: session.currentError.text }] } }, {
          currentModel: latest?.model || latestModel?.modelDisplayName || latestModel?.model || '',
          cascadeModelConfigs: mergedCascadeConfigs,
          previousValidContext: latest
        });
        if (fromStep?.error) {
          latest = {
            ...(latest || {}),
            error: fromStep.error,
            errorClassification: fromStep.errorClassification,
            exceeded: fromStep.exceeded,
            network: fromStep.network,
            serviceLimit: fromStep.serviceLimit || latest?.serviceLimit || null,
            status: fromStep.status,
            actual: fromStep.exceeded ? null : (latest?.actual ?? null),
            percent: fromStep.exceeded ? null : (latest?.percent ?? null),
            estimated: latest?.actual == null
          };
        }
      }
    const unknownFiles = attachments.filter(a => a.status !== 'parsed').length;
    const compactCascadeConfigs = mergedCascadeConfigs.map(sanitizeCascadeModelConfig).filter(Boolean);
    const result = {
      version: '0.8.5',
      conversation: id,
      workspacePath: wsPath || null,
      latest,
      preCompactLatest: referenceLatest || null,
      latestCallId,
      generatorCount: count,
      cascadeModelConfigs: compactCascadeConfigs,
      modelCapabilitiesById,
      session: {
        ...session,
        media: undefined,
        attachmentTotal,
        postCheckpointAttachmentTotal,
        postCompactActiveTotal,
        total,
        attachments,
        unknownFiles,
        complete: largeTrajectoryFallbackReason ? false : (unknownFiles === 0),
        skippedLargeArchive: Boolean(largeTrajectoryFallbackReason),
        scope: largeTrajectoryFallbackReason
          ? '会话归档体积超出单次扫描上限，已保留精确上下文用量并跳过全量历史正文估算'
          : '全量可读取历史 + 上传附件 + 当前系统提示与工具定义；不将每轮重复输入累加；非服务端分词结果'
      },
      scannedAt: scannedNow,
      errors: largeTrajectoryFallbackReason ? [largeTrajectoryFallbackReason] : []
    };
    if (isSuperseded()) {
      conversations.delete(key);
      steps = null;
      full = null;
      return { version: '0.8.5', conversation: id, abortedStale: true, scannedAt: Date.now(), errors: [] };
    }
    steps = null;
    full = null;
    setBoundedMap(conversations, key, { result, at: Date.now() }, CONVERSATIONS_CACHE_MAX_ENTRIES);
    return result;
    } catch (err) {
      if (isSuperseded() || (err && err.name === 'AbortError' && signal?.aborted)) {
        return { version: '0.8.5', conversation: id, abortedStale: true, scannedAt: Date.now(), errors: [] };
      }
      throw err;
    }
  })();
  setBoundedMap(conversations, key, { ...previous, pending: task }, CONVERSATIONS_CACHE_MAX_ENTRIES);
  try { return await task; } catch (e) { conversations.delete(key); throw e; }
}

let cachedTokenHistory = null;
let cachedTokenHistoryAt = 0;

function formatLocalDateKey(dateObj) {
  const y = dateObj.getFullYear();
  const m = String(dateObj.getMonth() + 1).padStart(2, '0');
  const d = String(dateObj.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

// 检查是否为 SQLite 伴生文件或临时文件
function isCompanionOrTempFile(fileName) {
  const lower = fileName.toLowerCase();
  return lower.endsWith('-wal') ||
    lower.endsWith('-shm') ||
    lower.endsWith('-journal') ||
    lower.endsWith('.tmp') ||
    lower.endsWith('.lock') ||
    lower.endsWith('.bak');
}

// 尝试安全读取 LanguageServer 的 GetUserStatus

// ============================================================================
// 逐请求已计价账本持久化、合成数据隔离与幂等入账
// ============================================================================
const ledgerCacheByPath = new Map();

function normalizeLedgerKey(filePath) {
  const resolved = path.resolve(filePath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function isSyntheticCall(callId, call = {}) {
  if (!callId) return false;
  const sId = String(callId).toLowerCase();
  const cId = String(call?.cascadeId || '').toLowerCase();
  return sId.startsWith('test_') ||
    sId.startsWith('fixture_') ||
    sId.startsWith('synthetic_') ||
    sId.includes('desktop_response_001') ||
    cId.includes('verify') ||
    cId.includes('test') ||
    cId.includes('mock');
}

function getPricingLedgerPath(overridePathOrDir) {
  if (overridePathOrDir) {
    if (overridePathOrDir.endsWith('.json')) return overridePathOrDir;
    return path.join(overridePathOrDir, 'pricing_ledger_v1.json');
  }
  if (process.env.AG_DIR) {
    return path.join(process.env.AG_DIR, 'pricing_ledger_v1.json');
  }
  const home = process.env.USERPROFILE || os.homedir();
  return path.join(home, '.gemini', 'antigravity', 'pricing_ledger_v1.json');
}

function createUnreadableLedger(filePath, error, isCorrupted = false, phase = 'unreadable_guard', code = undefined) {
  return {
    version: '1.0.0',
    updatedAt: '',
    calls: {},
    ...(isCorrupted ? { __corrupted: true } : {}),
    __unreadable: true,
    __guardPhase: phase,
    ...(code ? { __code: code } : {}),
    __corruptedPath: filePath,
    __error: error || '账本文件当前不可读'
  };
}

function quarantineSyntheticCalls(overridePathOrDir, options = {}) {
  const fsImpl = (options && options.fs) || fs;
  const p = path.resolve(getPricingLedgerPath(overridePathOrDir));
  const cacheKey = normalizeLedgerKey(p);
  const qPath = p.replace('pricing_ledger_v1.json', 'pricing_ledger_quarantine.json');

  try {
    const readRes = safeReadJsonSync(p, null, { fs: fsImpl });
    if (!readRes.exists || !readRes.ok || !readRes.data || typeof readRes.data !== 'object') {
      return { quarantinedCount: 0 };
    }
    const raw = readRes.data;
    const calls = raw.calls || {};
    const quarantined = {};
    const kept = {};

    for (const [id, call] of Object.entries(calls)) {
      if (isSyntheticCall(id, call)) {
        quarantined[id] = call;
      } else {
        kept[id] = call;
      }
    }

    const qCount = Object.keys(quarantined).length;
    if (qCount > 0) {
      let qData = { version: '1.0.0', quarantinedAt: new Date().toISOString(), calls: {} };
      const qRead = safeReadJsonSync(qPath, null, { fs: fsImpl });
      if (qRead.exists && qRead.ok && qRead.data && typeof qRead.data === 'object') {
        qData = qRead.data;
      }
      qData.calls = { ...qData.calls, ...quarantined };
      safeWriteJsonSync(qPath, qData, { fs: fsImpl });

      raw.calls = kept;
      raw.updatedAt = new Date().toISOString();
      const saveRes = safeWriteJsonSync(p, raw, { fs: fsImpl });
      if (saveRes.ok) {
        ledgerCacheByPath.delete(cacheKey);
      }
    }
    return { quarantinedCount: qCount };
  } catch {
    return { quarantinedCount: 0 };
  }
}

function loadPricingLedger(overridePathOrDir, options = {}) {
  const fsImpl = (options && options.fs) || fs;
  const p = path.resolve(getPricingLedgerPath(overridePathOrDir));
  const cacheKey = normalizeLedgerKey(p);
  const def = { version: '1.0.0', updatedAt: '', calls: {} };

  let st = null;
  try {
    st = fsImpl.statSync(p);
  } catch (statErr) {
    ledgerCacheByPath.delete(cacheKey);
    if (statErr && statErr.code === 'ENOENT') {
      return def;
    }
    return createUnreadableLedger(p, statErr?.message || '检查账本文件状态失败', false, 'unreadable_guard', statErr?.code);
  }

  if (!st || typeof st.isFile !== 'function' || !st.isFile()) {
    ledgerCacheByPath.delete(cacheKey);
    const nonFileCode = (st && typeof st.isDirectory === 'function' && st.isDirectory()) ? 'EISDIR' : 'EINVAL';
    return createUnreadableLedger(p, '账本目标路径不是普通文件', false, 'unreadable_guard', nonFileCode);
  }

  if (!options?.fs) {
    const cached = ledgerCacheByPath.get(cacheKey);
    if (
      cached &&
      !cached.ledger?.__corrupted &&
      !cached.ledger?.__unreadable &&
      cached.ino === st.ino &&
      cached.mtimeMs === st.mtimeMs &&
      cached.size === st.size
    ) {
      return cached.ledger;
    }
  }

  const bakPath = p.replace(/\.json$/i, '') + '.bak.json';
  const readRes = safeReadJsonSync(p, null, {
    fs: fsImpl,
    backupPath: bakPath,
    quarantineCorrupt: !options?.readOnly,
    validate: (data) => data && typeof data === 'object' && typeof data.calls === 'object'
  });

  if (!readRes.exists) {
    ledgerCacheByPath.delete(cacheKey);
    // statSync 已确认文件存在，后续读取却返回 exists: false 时必须阻断写入，防止瞬态异常清空账本
    return createUnreadableLedger(p, readRes.error || '账本文件状态不一致（stat 存在但读取返回不存在）', false, 'unreadable_guard', readRes.code || 'ENOENT');
  }

  if (readRes.corrupted && !readRes.recoveredFromBackup) {
    ledgerCacheByPath.delete(cacheKey);
    // 文件存在但损坏且无备份可恢复，绝不能当作正常空数据覆盖
    return createUnreadableLedger(p, readRes.error, true, 'corrupted_guard', readRes.code);
  }

  if (!readRes.ok || !readRes.data || typeof readRes.data !== 'object') {
    ledgerCacheByPath.delete(cacheKey);
    return createUnreadableLedger(p, readRes.error || '读取账本文件失败', false, 'unreadable_guard', readRes.code);
  }

  const raw = readRes.data;
  const ledger = { version: raw.version || '1.0.0', updatedAt: raw.updatedAt || '', calls: { ...(raw.calls || {}) } };
  let hasSynthetic = false;
  for (const [id, call] of Object.entries(ledger.calls)) {
    if (isSyntheticCall(id, call)) {
      hasSynthetic = true;
      break;
    }
  }
  if (hasSynthetic && !options?.readOnly) {
    quarantineSyntheticCalls(overridePathOrDir, options);
    const cleanedRes = safeReadJsonSync(p, null, { fs: fsImpl });
    if (cleanedRes.exists && cleanedRes.ok && cleanedRes.data && typeof cleanedRes.data === 'object') {
      ledger.calls = { ...(cleanedRes.data.calls || {}) };
      ledger.updatedAt = cleanedRes.data.updatedAt || '';
    }
  }

  // 读取阶段在内存态自动消解可确认为同一调用的历史双键 (responseId + cascadeId#stepIndex)，不在纯读路径写盘
  if (reconcileConfirmableDuplicateStepCalls(ledger.calls)) {
    Object.defineProperty(ledger, '__hadDuplicateStepKeys', { value: true, configurable: true });
  }

  // 正常落盘数据建立自动滚动备份（限 10 分钟以上且文件实际变化才更新 .bak；只读模式绝不写盘）
  if (!readRes.corrupted && !options?.readOnly) {
    try {
      let shouldCopyBak = !fsImpl.existsSync(bakPath);
      if (!shouldCopyBak && st) {
        const bakSt = fsImpl.statSync(bakPath);
        const bakAgeMs = Date.now() - (bakSt.mtimeMs || 0);
        const fileChanged = (st.mtimeMs > (bakSt.mtimeMs || 0)) || (st.size !== bakSt.size);
        if (bakAgeMs >= 600000 && fileChanged) {
          shouldCopyBak = true;
        }
      }
      if (shouldCopyBak) {
        fsImpl.copyFileSync(p, bakPath);
      }
    } catch { }
  }

  if (readRes.ok && !hasSynthetic && !options?.fs) {
    try {
      const stAfter = fsImpl.statSync(p);
      if (stAfter.isFile() && stAfter.ino === st.ino && stAfter.mtimeMs === st.mtimeMs && stAfter.size === st.size) {
        ledgerCacheByPath.set(cacheKey, { ledger, ino: stAfter.ino, mtimeMs: stAfter.mtimeMs, size: stAfter.size });
      } else {
        ledgerCacheByPath.delete(cacheKey);
      }
    } catch {
      ledgerCacheByPath.delete(cacheKey);
    }
  }
  return ledger;
}

function savePricingLedger(ledger, overridePathOrDir, options = {}) {
  const fsImpl = (options && options.fs) || fs;
  if (ledger && (ledger.__corrupted || ledger.__unreadable)) {
    const errMsg = ledger.__corrupted
      ? '原账本数据已损坏且未从备份恢复，已阻止以空数据覆盖原有历史'
      : `原账本当前不可读 (${ledger.__error || 'I/O 异常'})，已阻止写入覆盖原有历史`;
    return {
      ok: false,
      phase: ledger.__guardPhase || (ledger.__corrupted ? 'corrupted_guard' : 'unreadable_guard'),
      ...(ledger.__code ? { code: ledger.__code } : {}),
      error: errMsg
    };
  }
  const p = path.resolve(getPricingLedgerPath(overridePathOrDir));
  const cacheKey = normalizeLedgerKey(p);
  const res = safeWriteJsonSync(p, ledger, {
    fs: fsImpl,
    validate: (data) => data && typeof data === 'object' && typeof data.calls === 'object'
  });
  if (res.ok && !options?.fs) {
    try {
      const st = fsImpl.statSync(p);
      if (st.isFile()) {
        const cachedCopy = {
          version: ledger.version || '1.0.0',
          updatedAt: ledger.updatedAt || '',
          calls: { ...(ledger.calls || {}) }
        };
        if (reconcileConfirmableDuplicateStepCalls(cachedCopy.calls)) {
          Object.defineProperty(cachedCopy, '__hadDuplicateStepKeys', { value: true, configurable: true });
        }
        ledgerCacheByPath.set(cacheKey, { ledger: cachedCopy, ino: st.ino, mtimeMs: st.mtimeMs, size: st.size });
      }
    } catch { }
  }
  return res;
}

const MAX_LEDGER_REPAIR_BACKUPS = 3;
const LEDGER_BACKUP_CLEANUP_MARKER_VERSION = '0.8.9';

/**
 * 列出指定账本对应的 .bak-pre-elv89-* 备份文件（仅普通文件、防符号链接并按时间从新到旧排序）
 */
function listLedgerRepairBackups(resolvedLedgerPath, fsImpl = fs) {
  const dir = path.dirname(resolvedLedgerPath);
  const prefix = `${path.basename(resolvedLedgerPath)}.bak-pre-elv89-`;
  if (!fsImpl.existsSync(dir)) return [];
  const entries = fsImpl.readdirSync(dir, { withFileTypes: true });
  const items = [];
  for (const entry of entries) {
    const name = typeof entry === 'string' ? entry : entry.name;
    if (typeof name !== 'string' || !name.startsWith(prefix) || path.basename(name) !== name) continue;
    if (typeof entry !== 'string' && typeof entry.isFile === 'function' && !entry.isFile()) continue;
    const fullPath = path.join(dir, name);
    const suffix = name.slice(prefix.length);
    const numericTs = /^\d{10,16}$/.test(suffix) ? Number(suffix) : NaN;
    let mtimeMs = 0;
    let size = 0;
    try {
      const lst = typeof fsImpl.lstatSync === 'function' ? fsImpl.lstatSync(fullPath) : fsImpl.statSync(fullPath);
      if (lst && ((typeof lst.isSymbolicLink === 'function' && lst.isSymbolicLink()) || (typeof lst.isFile === 'function' && !lst.isFile()))) {
        continue;
      }
      mtimeMs = Number(lst.mtimeMs) || 0;
      size = Number(lst.size) || 0;
    } catch {
      continue;
    }
    items.push({ name, path: fullPath, numericTs, mtimeMs, size });
  }
  items.sort((a, b) => {
    const aHasTs = Number.isFinite(a.numericTs);
    const bHasTs = Number.isFinite(b.numericTs);
    if (aHasTs && bHasTs && b.numericTs !== a.numericTs) return b.numericTs - a.numericTs;
    if (b.mtimeMs !== a.mtimeMs) return b.mtimeMs - a.mtimeMs;
    return b.name.localeCompare(a.name);
  });
  return items;
}

/**
 * 裁剪同一账本的历史备份，只保留最新的 keep 份
 */
function pruneLedgerRepairBackups(resolvedLedgerPath, { keep = MAX_LEDGER_REPAIR_BACKUPS, fs: fsImpl = fs } = {}) {
  const keepCount = Math.max(0, Number.isFinite(Number(keep)) ? Math.floor(Number(keep)) : MAX_LEDGER_REPAIR_BACKUPS);
  const all = listLedgerRepairBackups(resolvedLedgerPath, fsImpl);
  const kept = all.slice(0, keepCount);
  const toRemove = all.slice(keepCount);
  const removed = [];
  let removedBytes = 0;
  for (const item of toRemove) {
    try {
      fsImpl.unlinkSync(item.path);
      removed.push(item.path);
      removedBytes += item.size;
    } catch { }
  }
  return {
    totalBefore: all.length,
    keptCount: kept.length,
    keptPaths: kept.map(x => x.path),
    removedCount: removed.length,
    removedPaths: removed,
    removedBytes
  };
}

/**
 * 升级时清理历史堆积的 .bak-pre-elv89-* 备份，只保留最新 1 份
 */
function cleanupUpgradeLedgerBackups({
  agDir = null,
  ledgerPath = null,
  stateDir = null,
  keep = 1,
  force = false,
  readOnly = false,
  fs: fsImpl = fs
} = {}) {
  const targetDir = ledgerPath || agDir;
  const resolvedLedgerPath = path.resolve(getPricingLedgerPath(targetDir));
  if (readOnly) {
    return { ok: true, skipped: true, reason: 'read_only', ledgerPath: resolvedLedgerPath, removedCount: 0 };
  }
  const markerDir = stateDir || path.dirname(resolvedLedgerPath);
  const markerPath = path.join(markerDir, '.pricing_ledger_backup_cleanup_v1.json');

  try {
    if (!force && fsImpl.existsSync(markerPath)) {
      const parsed = JSON.parse(fsImpl.readFileSync(markerPath, 'utf8'));
      if (parsed && parsed.cleanedVersion === LEDGER_BACKUP_CLEANUP_MARKER_VERSION &&
        parsed.ledgerPath === resolvedLedgerPath) {
        return { ok: true, skipped: true, reason: 'already_cleaned', ledgerPath: resolvedLedgerPath, removedCount: 0 };
      }
    }
  } catch { }

  const existing = listLedgerRepairBackups(resolvedLedgerPath, fsImpl);
  if (existing.length <= Math.max(1, keep) && !force) {
    return {
      ok: true,
      skipped: false,
      ledgerPath: resolvedLedgerPath,
      totalBefore: existing.length,
      keptCount: existing.length,
      removedCount: 0,
      removedPaths: [],
      removedBytes: 0
    };
  }

  const pruneRes = pruneLedgerRepairBackups(resolvedLedgerPath, { keep, fs: fsImpl });
  try {
    fsImpl.mkdirSync(markerDir, { recursive: true });
    fsImpl.writeFileSync(markerPath, JSON.stringify({
      cleanedVersion: LEDGER_BACKUP_CLEANUP_MARKER_VERSION,
      ledgerPath: resolvedLedgerPath,
      cleanedAt: new Date().toISOString(),
      keptPaths: pruneRes.keptPaths,
      removedCount: pruneRes.removedCount
    }, null, 2));
  } catch { }

  return {
    ok: true,
    skipped: false,
    ledgerPath: resolvedLedgerPath,
    ...pruneRes
  };
}

function createRecordResult(ok, changed, error, phase, code) {
  return {
    ok: !!ok,
    changed: !!changed,
    error: error || undefined,
    phase: phase || undefined,
    ...(code ? { code } : {}),
    valueOf() { return this.changed; }
  };
}

function hasSpeedMetrics(rec) {
  if (!rec || typeof rec !== 'object') return false;
  return rec.durationSec != null || rec.tps != null || rec.ttftSec != null || rec.streamingSec != null;
}

function getCallSortTimestamp(rec) {
  if (!rec) return 0;
  if (Number.isFinite(Number(rec.timestamp)) && Number(rec.timestamp) > 0) return Number(rec.timestamp);
  if (rec.created_at) {
    const t = Date.parse(rec.created_at);
    if (Number.isFinite(t) && t > 0) return t;
  }
  if (rec.date) {
    const t = Date.parse(rec.date);
    if (Number.isFinite(t) && t > 0) return t;
  }
  return Number(rec.updatedAt) || 0;
}

/**
 * 每个准确模型 ID 最多保留最近 200 条速度样本；超出的只清除速度字段，计费与 token 数据保留不动
 */
function pruneExcessSpeedSamples(draftCalls, limit = MAX_SPEED_SAMPLES_PER_MODEL || 200) {
  if (!draftCalls || typeof draftCalls !== 'object') return false;
  const byModel = new Map();
  for (const [callId, rec] of Object.entries(draftCalls)) {
    if (!rec || !hasSpeedMetrics(rec)) continue;
    const exactId = String(rec.modelExactId || resolveStableModelId(rec) || rec.model || '').trim().toLowerCase();
    if (!exactId) continue;
    if (!byModel.has(exactId)) byModel.set(exactId, []);
    byModel.get(exactId).push({ callId, ts: getCallSortTimestamp(rec) });
  }
  let pruned = false;
  for (const entries of byModel.values()) {
    if (entries.length <= limit) continue;
    entries.sort((a, b) => b.ts - a.ts);
    for (let i = limit; i < entries.length; i++) {
      const rec = draftCalls[entries[i].callId];
      if (!rec) continue;
      const copy = { ...rec };
      delete copy.ttftSec;
      delete copy.streamingSec;
      delete copy.durationSec;
      delete copy.tps;
      delete copy.origin;
      draftCalls[entries[i].callId] = copy;
      pruned = true;
    }
  }
  return pruned;
}

function parseStepFallbackKey(callId, cascadeId) {
  if (typeof callId !== 'string' || !callId.includes('#')) return null;
  const hashIdx = callId.lastIndexOf('#');
  if (hashIdx <= 0) return null;
  const idPart = callId.slice(0, hashIdx);
  const stepPart = callId.slice(hashIdx + 1);
  if (!/^\d+$/.test(stepPart)) return null;
  if (cascadeId && idPart.toLowerCase() !== String(cascadeId).toLowerCase()) return null;
  return { cascadeId: cascadeId ? String(cascadeId) : idPart, stepIndex: Number(stepPart) };
}

function isStepFallbackCallId(callId, cascadeId) {
  return parseStepFallbackKey(callId, cascadeId) !== null;
}

function extractCallStepNumbers(c, fallbackKey = null) {
  const steps = [];
  if (!c) return steps;
  if (c.stepIndex !== null && c.stepIndex !== undefined && c.stepIndex !== '' && Number.isInteger(Number(c.stepIndex)) && Number(c.stepIndex) >= 0) {
    steps.push(Number(c.stepIndex));
  }
  if (Array.isArray(c.stepIndices)) {
    for (const s of c.stepIndices) {
      if (s !== null && s !== undefined && s !== '' && Number.isInteger(Number(s)) && Number(s) >= 0 && !steps.includes(Number(s))) {
        steps.push(Number(s));
      }
    }
  }
  if (!steps.length) {
    const parsed = parseStepFallbackKey(c.callId || fallbackKey, c.cascadeId);
    if (parsed) steps.push(parsed.stepIndex);
  }
  return steps;
}

function getCallTokenBreakdown(c) {
  if (!c || typeof c !== 'object') return { inp: 0, cap: 0, out: 0, think: 0, tot: 0 };
  const inp = Number(c.inputTokens ?? c.input_tokens ?? c.input ?? 0) || 0;
  const cap = Number(c.cacheTokens ?? c.cacheReadTokens ?? c.cache_read_tokens ?? c.cached ?? 0) || 0;
  const out = Number(c.outputTokens ?? c.output_tokens ?? c.output ?? 0) || 0;
  const think = Number(c.thinkingTokens ?? c.thinking_output_tokens ?? c.thinking ?? 0) || 0;
  const computedTot = inp + cap + out;
  const rawTot = Number(c.totalTokens ?? 0) || 0;
  return { inp, cap, out, think, tot: computedTot > 0 ? computedTot : rawTot };
}

function isPlaceholderModel(raw) {
  if (!raw || typeof raw !== 'string') return false;
  return /^model_placeholder_/i.test(raw.trim());
}

function getCollectorModelRank(raw) {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s) return 0;
  if (isPlaceholderModel(s)) return 1;
  if (!normalizeModelId(s)) return 2;
  return 3;
}

function areModelsCompatible(mA, mB) {
  const a = typeof mA === 'string' ? mA.trim() : '';
  const b = typeof mB === 'string' ? mB.trim() : '';
  if (!a || !b || isPlaceholderModel(a) || isPlaceholderModel(b)) return true;
  if (a.toLowerCase() === b.toLowerCase()) return true;
  const normA = normalizeModelId(a);
  const normB = normalizeModelId(b);
  if (normA && normB) return normA === normB;
  return false;
}

function pickRicherModel(primaryModel, secondaryModel) {
  const a = typeof primaryModel === 'string' ? primaryModel.trim() : '';
  const b = typeof secondaryModel === 'string' ? secondaryModel.trim() : '';
  if (!a) return b;
  if (!b) return a;
  const rankA = getCollectorModelRank(a);
  const rankB = getCollectorModelRank(b);
  if (rankB > rankA) return b;
  if (rankA > rankB) return a;
  return a;
}

function extractNormalizedDateInfo(e) {
  if (!e || typeof e !== 'object') {
    return { rank: 0, date: null, created_at: null, dateSource: null, dateIsProvisional: true };
  }
  const rawDate = (e.date && /^\d{4}-\d{2}-\d{2}/.test(String(e.date))) ? String(e.date).slice(0, 10) : null;
  const isProv = e.dateIsProvisional === true || e.dateSource === 'provisional';
  if (isProv) {
    return {
      rank: rawDate ? 1 : 0,
      date: rawDate,
      created_at: null,
      dateSource: rawDate ? 'provisional' : null,
      dateIsProvisional: true
    };
  }
  let parsedLocalFromCreated = null;
  if (e.created_at) {
    const dt = new Date(e.created_at);
    if (!Number.isNaN(dt.getTime())) {
      parsedLocalFromCreated = formatLocalDateKey(dt);
    }
  }
  if (e.dateSource === 'transcript' && (rawDate || parsedLocalFromCreated)) {
    return {
      rank: 4,
      date: parsedLocalFromCreated || rawDate,
      created_at: e.created_at ? String(e.created_at) : null,
      dateSource: 'transcript',
      dateIsProvisional: false
    };
  }
  if (parsedLocalFromCreated) {
    return {
      rank: 3,
      date: parsedLocalFromCreated,
      created_at: String(e.created_at),
      dateSource: e.dateSource || 'created_at',
      dateIsProvisional: false
    };
  }
  if (rawDate) {
    return {
      rank: 2,
      date: rawDate,
      created_at: null,
      dateSource: e.dateSource || 'explicit_date',
      dateIsProvisional: false
    };
  }
  return { rank: 0, date: null, created_at: null, dateSource: null, dateIsProvisional: true };
}

function compareCallUsage(uA, uB) {
  if (uA.tot !== uB.tot) return uA.tot - uB.tot;
  return uA.out - uB.out;
}

function extractSourceRevision(entry) {
  if (!entry || typeof entry !== 'object') return null;
  const raw = entry.sourceRevision ?? entry.revision ?? entry.metadataRevision;
  if (raw !== undefined && raw !== null && raw !== '') {
    const num = Number(raw);
    if (Number.isFinite(num)) return num;
  }
  const rawUpdated = entry.updated_at ?? entry.sourceUpdatedAt;
  if (rawUpdated !== undefined && rawUpdated !== null && rawUpdated !== '') {
    const ts = typeof rawUpdated === 'number' ? rawUpdated : Date.parse(String(rawUpdated));
    if (Number.isFinite(ts)) return ts;
  }
  return null;
}

function compareSourceRevision(incRev, baseRev) {
  const a = typeof incRev === 'number' && Number.isFinite(incRev) ? incRev : null;
  const b = typeof baseRev === 'number' && Number.isFinite(baseRev) ? baseRev : null;
  if (a === null && b === null) return 0;
  if (a !== null && b === null) return 1;
  if (a === null && b !== null) return -1;
  if (a === b) return 0;
  return a > b ? 1 : -1;
}

function shouldAdoptSameRankAuthDate(baseEntry, incomingEntry, baseDateInfo, incDateInfo, usageCmp, revCmp, forceIncomingDate = false) {
  const incomingIsStaleStatus = baseEntry.status === 'final' && Boolean(incomingEntry.status) && incomingEntry.status !== 'final';
  if (incomingIsStaleStatus || !incDateInfo.date) return false;
  if (!baseDateInfo.date) return true;
  if (forceIncomingDate) return true;
  if (baseEntry.status !== 'final' && incomingEntry.status === 'final' && usageCmp >= 0 && revCmp >= 0) return true;
  if (revCmp > 0 && usageCmp >= 0) return true;
  if (usageCmp > 0 && revCmp >= 0) return true;
  return false;
}

function mergeSameCallRecords(baseEntry, incomingEntry, canonicalKey, explicitStep = null, preferIncomingModel = false, preferIncomingDate = false) {
  const uBase = getCallTokenBreakdown(baseEntry);
  const uInc = getCallTokenBreakdown(incomingEntry);
  const baseRev = extractSourceRevision(baseEntry);
  const incRev = extractSourceRevision(incomingEntry);
  const usageCmp = compareCallUsage(uInc, uBase);
  const revCmp = compareSourceRevision(incRev, baseRev);
  const incomingIsStaleStatus = baseEntry.status === 'final' && Boolean(incomingEntry.status) && incomingEntry.status !== 'final';
  const takeIncUsage = !incomingIsStaleStatus && (usageCmp > 0 || (usageCmp === 0 && revCmp > 0));

  const inp = takeIncUsage ? uInc.inp : uBase.inp;
  const cap = takeIncUsage ? uInc.cap : uBase.cap;
  const out = takeIncUsage ? uInc.out : uBase.out;
  const think = takeIncUsage ? (uInc.out < uBase.out ? Math.min(uInc.out, uInc.think) : Math.max(uBase.think, uInc.think)) : uBase.think;
  const tot = takeIncUsage ? uInc.tot : uBase.tot;

  const mergedModel = preferIncomingModel && !incomingIsStaleStatus
    ? pickRicherModel(incomingEntry.model, baseEntry.model)
    : pickRicherModel(baseEntry.model, incomingEntry.model);

  const resolvedStep = explicitStep
    ?? baseEntry.stepIndex
    ?? incomingEntry.stepIndex
    ?? extractCallStepNumbers(baseEntry)[0]
    ?? extractCallStepNumbers(incomingEntry)[0]
    ?? null;

  const resolvedCascadeId = baseEntry.cascadeId
    || incomingEntry.cascadeId
    || parseStepFallbackKey(baseEntry.callId, null)?.cascadeId
    || parseStepFallbackKey(incomingEntry.callId, null)?.cascadeId
    || undefined;

  const baseDateInfo = extractNormalizedDateInfo(baseEntry);
  const incDateInfo = extractNormalizedDateInfo(incomingEntry);
  const adoptSameRankDate = incDateInfo.rank >= 2 &&
    incDateInfo.rank === baseDateInfo.rank &&
    shouldAdoptSameRankAuthDate(baseEntry, incomingEntry, baseDateInfo, incDateInfo, usageCmp, revCmp, preferIncomingDate);
  let chosenDateInfo;
  if (incDateInfo.rank > baseDateInfo.rank) {
    chosenDateInfo = incDateInfo;
  } else if (baseDateInfo.rank > incDateInfo.rank) {
    chosenDateInfo = baseDateInfo;
  } else if (adoptSameRankDate) {
    chosenDateInfo = incDateInfo;
  } else if (incDateInfo.rank === 1 && baseDateInfo.date && incDateInfo.date) {
    chosenDateInfo = baseDateInfo.date <= incDateInfo.date ? baseDateInfo : incDateInfo;
  } else {
    chosenDateInfo = baseDateInfo.date ? baseDateInfo : incDateInfo;
  }

  const mergedStatus = (baseEntry.status === 'final' || incomingEntry.status === 'final')
    ? 'final'
    : (incomingEntry.status || baseEntry.status || 'final');
  const mergedRev = !incomingIsStaleStatus && revCmp >= 0 ? (incRev ?? baseRev) : baseRev;

  // 保护已有测速指标与精确模型元数据不被无测速的后续校准覆盖
  const preservedExactId = incomingEntry.modelExactId || baseEntry.modelExactId;
  const preservedLabel = incomingEntry.modelLabel || baseEntry.modelLabel;
  const preservedEffort = incomingEntry.effort || baseEntry.effort;
  const keepSpeed = (!hasSpeedMetrics(baseEntry) && hasSpeedMetrics(incomingEntry) && isValidSpeedSample(incomingEntry))
    ? {
      ...(incomingEntry.ttftSec != null ? { ttftSec: incomingEntry.ttftSec } : {}),
      ...(incomingEntry.streamingSec != null ? { streamingSec: incomingEntry.streamingSec } : {}),
      ...(incomingEntry.durationSec != null ? { durationSec: incomingEntry.durationSec } : {}),
      ...(incomingEntry.tps != null ? { tps: incomingEntry.tps } : {}),
      ...(incomingEntry.origin ? { origin: incomingEntry.origin } : {})
    }
    : (hasSpeedMetrics(baseEntry)
      ? {
        ...(baseEntry.ttftSec != null ? { ttftSec: baseEntry.ttftSec } : {}),
        ...(baseEntry.streamingSec != null ? { streamingSec: baseEntry.streamingSec } : {}),
        ...(baseEntry.durationSec != null ? { durationSec: baseEntry.durationSec } : {}),
        ...(baseEntry.tps != null ? { tps: baseEntry.tps } : {}),
        ...(baseEntry.origin ? { origin: baseEntry.origin } : {})
      }
      : {});

  const merged = {
    ...baseEntry,
    ...(!incomingIsStaleStatus && takeIncUsage ? incomingEntry : {}),
    ...(chosenDateInfo === incDateInfo && incomingEntry.timestamp !== undefined ? { timestamp: incomingEntry.timestamp } : {}),
    callId: canonicalKey,
    source: baseEntry.source || incomingEntry.source || 'desktop',
    ...(resolvedCascadeId ? { cascadeId: resolvedCascadeId } : {}),
    stepIndex: resolvedStep,
    model: mergedModel,
    ...(preservedExactId ? { modelExactId: preservedExactId } : {}),
    ...(preservedLabel ? { modelLabel: preservedLabel } : {}),
    ...(preservedEffort ? { effort: preservedEffort } : {}),
    inputTokens: inp,
    cacheTokens: cap,
    cacheReadTokens: cap,
    outputTokens: out,
    thinkingTokens: think,
    totalTokens: tot,
    status: mergedStatus,
    date: chosenDateInfo.date,
    created_at: chosenDateInfo.created_at,
    ...(chosenDateInfo.dateSource ? { dateSource: chosenDateInfo.dateSource } : {}),
    dateIsProvisional: Boolean(chosenDateInfo.dateIsProvisional),
    ...(mergedRev !== null ? { sourceRevision: mergedRev } : {}),
    ...keepSpeed,
    updatedAt: Date.now()
  };
  if (!chosenDateInfo.dateSource) {
    delete merged.dateSource;
  }
  if (mergedRev === null) {
    delete merged.sourceRevision;
  }

  const costCalc = calculateRequestApiCost(merged);
  if (costCalc.isPriced) {
    merged.modelKey = costCalc.modelKey;
    merged.isPriced = true;
    merged.costUSD = costCalc.costUSD ?? 0;
  } else {
    merged.modelKey = costCalc.modelKey || normalizeModelId(merged.model) || null;
    merged.isPriced = false;
    merged.costUSD = 0;
  }
  merged.isEstimated = Boolean(baseEntry.isEstimated && incomingEntry.isEstimated);
  return merged;
}

// 判定跨键单候选 (real, syn) 是否有充分证据确认为同一调用：已完成的非零真实记录严禁接受跨键异构 ID 的用量改写
function isConfirmableSingleStepMatch(real, syn) {
  if (!real || !syn) return false;
  if (!areModelsCompatible(real.model, syn.model)) return false;
  const uReal = getCallTokenBreakdown(real);
  const uSyn = getCallTokenBreakdown(syn);
  if (uReal.inp === uSyn.inp && uReal.cap === uSyn.cap && uReal.out === uSyn.out) {
    return true;
  }
  if (real.status === 'streaming' || uReal.tot === 0) {
    return true;
  }
  if ((syn.status === 'streaming' || uSyn.tot === 0) && compareCallUsage(uSyn, uReal) <= 0) {
    return true;
  }
  return false;
}

function callSemanticSignature(c) {
  if (!c || typeof c !== 'object') return '';
  const u = getCallTokenBreakdown(c);
  const rev = extractSourceRevision(c);
  return [
    String(c.callId || ''),
    String(c.source || 'desktop'),
    String(c.cascadeId || ''),
    c.stepIndex ?? '',
    String(c.model || ''),
    String(c.modelKey || ''),
    String(c.modelExactId || ''),
    String(c.status || ''),
    Boolean(c.isEstimated),
    Boolean(c.isPriced),
    Number(c.costUSD || 0),
    u.inp,
    u.cap,
    u.out,
    u.think,
    u.tot,
    c.durationSec ?? '',
    c.tps ?? '',
    String(c.date || ''),
    String(c.created_at || ''),
    String(c.dateSource || ''),
    Boolean(c.dateIsProvisional),
    rev ?? ''
  ].join('|');
}

function hasCallsMapChanged(beforeCalls = {}, afterCalls = {}) {
  const bKeys = Object.keys(beforeCalls);
  const aKeys = Object.keys(afterCalls);
  if (bKeys.length !== aKeys.length) return true;
  for (const k of aKeys) {
    if (!Object.prototype.hasOwnProperty.call(beforeCalls, k)) return true;
    if (callSemanticSignature(beforeCalls[k]) !== callSemanticSignature(afterCalls[k])) return true;
  }
  return false;
}

function reconcileConfirmableDuplicateStepCalls(callsObj) {
  if (!callsObj || typeof callsObj !== 'object') return false;
  const synItems = [];
  const realItems = [];

  for (const [key, entry] of Object.entries(callsObj)) {
    if (!entry || typeof entry !== 'object') continue;
    const parsedKey = parseStepFallbackKey(key, entry.cascadeId);
    if (parsedKey) {
      synItems.push({
        synKey: key,
        syn: entry,
        synSrc: entry.source || 'desktop',
        synCid: parsedKey.cascadeId.toLowerCase(),
        synStep: parsedKey.stepIndex
      });
    } else {
      realItems.push({ realKey: key, real: entry });
    }
  }

  if (!synItems.length || !realItems.length) return false;

  // 按 (source, cascadeId) 建立局部哈希索引，将 O(syn * real) 降至线性 O(syn + real)
  const synCidSet = new Set();
  for (let i = 0; i < synItems.length; i++) {
    synCidSet.add(`${synItems[i].synSrc}\0${synItems[i].synCid}`);
  }
  const ruleAIndex = new Map();
  const ruleBIndex = new Map();
  for (let i = 0; i < realItems.length; i++) {
    const item = realItems[i];
    const { realKey, real } = item;
    const src = real.source || 'desktop';
    const cid = String(real.cascadeId || '').toLowerCase();
    const srcCid = `${src}\0${cid}`;
    if (!synCidSet.has(srcCid)) continue;
    const stepNums = extractCallStepNumbers(real, realKey);
    if (stepNums.length > 0) {
      for (let j = 0; j < stepNums.length; j++) {
        const aKey = `${srcCid}\0${stepNums[j]}`;
        let list = ruleAIndex.get(aKey);
        if (!list) { list = []; ruleAIndex.set(aKey, list); }
        list.push(item);
      }
    } else {
      const uReal = getCallTokenBreakdown(real);
      const bKey = `${srcCid}\0${uReal.inp}:${uReal.cap}:${uReal.out}`;
      let list = ruleBIndex.get(bKey);
      if (!list) { list = []; ruleBIndex.set(bKey, list); }
      list.push(item);
    }
  }

  let reconciled = false;
  const usedRealKeys = new Set();
  const unmatchedSyn = [];

  // Rule A: 同 (source, cascadeId) 下显式包含相同 stepIndex 且模型兼容的真实 responseId 记录
  for (const sItem of synItems) {
    const { synKey, syn, synSrc, synCid, synStep } = sItem;
    const indexedA = ruleAIndex.get(`${synSrc}\0${synCid}\0${synStep}`);
    const cands = indexedA ? indexedA.filter(({ realKey, real }) => {
      if (usedRealKeys.has(realKey) || !callsObj[realKey]) return false;
      return areModelsCompatible(real.model, syn.model);
    }) : [];

    let matchedRealKey = null;
    if (cands.length === 1) {
      if (isConfirmableSingleStepMatch(cands[0].real, syn)) {
        matchedRealKey = cands[0].realKey;
      }
    } else if (cands.length > 1) {
      const uSyn = getCallTokenBreakdown(syn);
      if (uSyn.inp + uSyn.cap + uSyn.out > 0) {
        const exactCands = cands.filter(({ real }) => {
          const uReal = getCallTokenBreakdown(real);
          return uReal.inp === uSyn.inp && uReal.cap === uSyn.cap && uReal.out === uSyn.out;
        });
        if (exactCands.length === 1) {
          matchedRealKey = exactCands[0].realKey;
        }
      }
    }

    if (matchedRealKey && callsObj[matchedRealKey]) {
      callsObj[matchedRealKey] = mergeSameCallRecords(callsObj[matchedRealKey], syn, matchedRealKey, synStep, false);
      delete callsObj[synKey];
      usedRealKeys.add(matchedRealKey);
      reconciled = true;
    } else {
      unmatchedSyn.push(sItem);
    }
  }

  // Rule B: 遗留 stepIndex == null 的真实记录，按唯一非零 (source, cascadeId, inp, cap, out) + 兼容模型 1-to-1 消重
  if (unmatchedSyn.length) {
    const synByUsage = new Map();
    for (const sItem of unmatchedSyn) {
      const uSyn = getCallTokenBreakdown(sItem.syn);
      if (uSyn.inp + uSyn.cap + uSyn.out <= 0) continue;
      const uKey = `${sItem.synSrc}:${sItem.synCid}:${uSyn.inp}:${uSyn.cap}:${uSyn.out}`;
      let list = synByUsage.get(uKey);
      if (!list) { list = []; synByUsage.set(uKey, list); }
      list.push(sItem);
    }

    for (const [, synGroup] of synByUsage.entries()) {
      if (synGroup.length !== 1) continue;
      const { synKey, syn, synSrc, synCid, synStep } = synGroup[0];
      const uSyn = getCallTokenBreakdown(syn);
      const indexedB = ruleBIndex.get(`${synSrc}\0${synCid}\0${uSyn.inp}:${uSyn.cap}:${uSyn.out}`);
      const cands = indexedB ? indexedB.filter(({ realKey, real }) => {
        if (usedRealKeys.has(realKey) || !callsObj[realKey]) return false;
        return areModelsCompatible(real.model, syn.model);
      }) : [];

      if (cands.length === 1) {
        const matchedRealKey = cands[0].realKey;
        callsObj[matchedRealKey] = mergeSameCallRecords(callsObj[matchedRealKey], syn, matchedRealKey, synStep, false);
        delete callsObj[synKey];
        usedRealKeys.add(matchedRealKey);
        reconciled = true;
      }
    }
  }

  return reconciled;
}

function buildRecordModelCallsExecutor(newCalls = [], options = {}, resolvedLedgerPath, targetDir, fsOpt) {
  return () => {
    const ledger = loadPricingLedger(targetDir, fsOpt);

    if (ledger.__corrupted || ledger.__unreadable) {
      const prefix = ledger.__corrupted
        ? '账本已损坏，阻止空覆盖'
        : `账本当前不可读 (${ledger.__error || 'I/O 异常'})，阻止覆盖`;
      return createRecordResult(
        false,
        false,
        `${prefix} (${ledger.__corruptedPath})`,
        ledger.__guardPhase || (ledger.__corrupted ? 'corrupted_guard' : 'unreadable_guard'),
        ledger.__code
      );
    }

    // 第一阶段：每条传入记录仅按自身 targetKey 入表或同键合并，避免逐条贪心跨键绑定引发输入顺序依赖
    const beforeCalls = ledger.calls || {};
    const draftCalls = { ...beforeCalls };

    for (const call of newCalls) {
      if (!call || !call.callId) continue;
      // 默认阻止测试样例和合成调用污染生产账本
      if (!options.allowSynthetic && isSyntheticCall(call.callId, call)) continue;

      const targetKey = String(call.callId);
      const incomingFallback = parseStepFallbackKey(targetKey, call.cascadeId);
      const callCidRaw = call.cascadeId || incomingFallback?.cascadeId;
      const existing = draftCalls[targetKey];

      if (!existing) {
        const normalizedStep = extractCallStepNumbers(call, targetKey)[0] ?? null;
        const uInc = getCallTokenBreakdown(call);
        const dInfo = extractNormalizedDateInfo(call);
        const incRev = extractSourceRevision(call);
        const nextEntry = {
          ...call,
          callId: targetKey,
          ...(callCidRaw && !call.cascadeId ? { cascadeId: callCidRaw } : {}),
          ...(normalizedStep !== null && call.stepIndex == null ? { stepIndex: normalizedStep } : {}),
          ...(call.totalTokens == null && uInc.tot > 0 ? { totalTokens: uInc.tot } : {}),
          ...(dInfo.date ? { date: dInfo.date } : {}),
          ...(dInfo.created_at ? { created_at: dInfo.created_at } : (dInfo.dateIsProvisional ? { created_at: null } : {})),
          ...(dInfo.dateSource ? { dateSource: dInfo.dateSource } : {}),
          dateIsProvisional: Boolean(dInfo.dateIsProvisional),
          ...(incRev !== null ? { sourceRevision: incRev } : {}),
          updatedAt: Date.now()
        };
        if (incRev === null) {
          delete nextEntry.sourceRevision;
        }
        if (dInfo.date && dInfo.date !== call.date) {
          const recalc = calculateRequestApiCost(nextEntry);
          if (recalc.isPriced) {
            nextEntry.modelKey = recalc.modelKey;
            nextEntry.isPriced = true;
            nextEntry.costUSD = recalc.costUSD ?? 0;
          }
        }
        draftCalls[targetKey] = nextEntry;
        continue;
      }

      const uExist = getCallTokenBreakdown(existing);
      const uCall = getCallTokenBreakdown(call);
      const usageCmp = compareCallUsage(uCall, uExist);
      const existRev = extractSourceRevision(existing);
      const callRev = extractSourceRevision(call);
      const revCmp = compareSourceRevision(callRev, existRev);
      const incomingIsStaleStatus = existing.status === 'final' && Boolean(call.status) && call.status !== 'final';
      const isUsageRollback = incomingIsStaleStatus || (existing.status === 'final' && usageCmp < 0);
      const existDateInfo = extractNormalizedDateInfo(existing);
      const callDateInfo = extractNormalizedDateInfo(call);
      const trustIncomingTranscriptDate = Boolean(options.trustTranscriptDate && callDateInfo.dateSource === 'transcript');
      const adoptIncomingSameRankDate = callDateInfo.rank >= 2 &&
        callDateInfo.rank === existDateInfo.rank &&
        shouldAdoptSameRankAuthDate(existing, call, existDateInfo, callDateInfo, usageCmp, revCmp, trustIncomingTranscriptDate);
      const sameRankAuthDateProgressed = adoptIncomingSameRankDate && (
        callDateInfo.date !== existDateInfo.date ||
        (callDateInfo.rank >= 3 && Boolean(callDateInfo.created_at) && callDateInfo.created_at !== existDateInfo.created_at)
      );
      const dateProgressed = (
        callDateInfo.rank > existDateInfo.rank ||
        sameRankAuthDateProgressed ||
        (existing.date && existDateInfo.date && existing.date !== existDateInfo.date)
      ) && Boolean(callDateInfo.date || existDateInfo.date);
      const stateProgressed = existing.status !== 'final' && call.status === 'final';
      const usageProgressed = !incomingIsStaleStatus && usageCmp > 0;
      const revisionUsageProgressed = !isUsageRollback && usageCmp === 0 && revCmp > 0 && (
        uCall.inp !== uExist.inp || uCall.cap !== uExist.cap || uCall.think !== uExist.think
      );
      const revisionMetaProgressed = !isUsageRollback && revCmp > 0 && callRev !== existRev;
      const modelProgressed = getCollectorModelRank(call.model) > getCollectorModelRank(existing.model);
      const speedProgressed = !hasSpeedMetrics(existing) && hasSpeedMetrics(call) && isValidSpeedSample(call);
      const modelExactProgressed = !existing.modelExactId && Boolean(call.modelExactId);
      const recalcExist = calculateRequestApiCost(existing);
      const costOutOfSync = Boolean(recalcExist.isPriced) !== Boolean(existing.isPriced)
        || (recalcExist.isPriced && Number(existing.costUSD || 0) !== Number(recalcExist.costUSD || 0));
      const pricingProgressed = costOutOfSync || ((!existing.isPriced || !existing.costUSD) && Boolean((call.isPriced && call.costUSD > 0) || normalizeModelId(call.model || existing.model)));
      const resolvedStepIndex = existing.stepIndex ?? call.stepIndex ?? extractCallStepNumbers(existing, targetKey)[0] ?? extractCallStepNumbers(call, targetKey)[0] ?? null;
      const metaProgressed = (existing.stepIndex == null && resolvedStepIndex != null) || (!existing.cascadeId && Boolean(callCidRaw)) || modelExactProgressed;

      if (modelProgressed || metaProgressed || dateProgressed || (!isUsageRollback && (stateProgressed || usageProgressed || revisionUsageProgressed || revisionMetaProgressed || pricingProgressed || speedProgressed))) {
        draftCalls[targetKey] = mergeSameCallRecords(
          existing,
          call,
          targetKey,
          resolvedStepIndex,
          !isUsageRollback && revCmp >= 0,
          adoptIncomingSameRankDate
        );
      }
    }

    // 第二阶段：在完整候选集（既有记录 + 整批新入账记录）上统一执行无顺序依赖的充分证据跨键消解
    reconcileConfirmableDuplicateStepCalls(draftCalls);
    pruneExcessSpeedSamples(draftCalls);

    const changed = Boolean(ledger.__hadDuplicateStepKeys) || hasCallsMapChanged(beforeCalls, draftCalls);

    if (changed) {
      const draftLedger = {
        ...ledger,
        calls: draftCalls,
        updatedAt: new Date().toISOString()
      };
      const saveRes = savePricingLedger(draftLedger, targetDir, fsOpt);
      if (!saveRes.ok) {
        if (!fsOpt) ledgerCacheByPath.delete(normalizeLedgerKey(resolvedLedgerPath));
        return createRecordResult(false, false, saveRes.error || '保存账本落盘失败', saveRes.phase, saveRes.code);
      }
      if (!targetDir) {
        softExpireHostHistoryCache();
      }
    }

    return createRecordResult(true, changed);
  };
}

function recordModelCalls(newCalls = [], options = {}) {
  if (!Array.isArray(newCalls) || !newCalls.length) return createRecordResult(true, false);
  const targetDir = typeof options === 'string' ? options : (options.ledgerPath || options.agDir);
  const fsOpt = (options && typeof options === 'object' && options.fs) ? { fs: options.fs } : undefined;
  const resolvedLedgerPath = path.resolve(getPricingLedgerPath(targetDir));
  const executeLocked = buildRecordModelCallsExecutor(newCalls, options, resolvedLedgerPath, targetDir, fsOpt);

  if (fsOpt) {
    return executeLocked();
  }
  return withFileLockSync(resolvedLedgerPath, executeLocked);
}

// ============================================================================
// 用户自定义订阅配置与插件栏偏好持久化（按账号隔离 + default 回退 + 损坏自愈）
// ============================================================================
function getCustomPlanPath(overridePathOrDir) {
  if (overridePathOrDir) {
    if (overridePathOrDir.endsWith('.json')) return overridePathOrDir;
    return path.join(overridePathOrDir, 'custom_plan_v1.json');
  }
  if (process.env.AG_DIR) {
    return path.join(process.env.AG_DIR, 'custom_plan_v1.json');
  }
  const home = process.env.USERPROFILE || os.homedir();
  return path.join(home, '.gemini', 'antigravity', 'custom_plan_v1.json');
}

function sanitizeAccountPlanEntry(entry, accountKey = 'default') {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
  const out = { ...entry };
  out.account = String(entry.account || accountKey || 'default').trim().toLowerCase();

  // 1. 账号所在地区 (accountRegion / country)：独立保留，仅修改本地记录
  const rawAccReg = (typeof out.accountRegion === 'string' && out.accountRegion.trim())
    ? out.accountRegion.trim()
    : ((typeof out.country === 'string' && out.country.trim()) ? out.country.trim() : '');
  if (rawAccReg && !rawAccReg.includes('未知')) {
    out.accountRegion = rawAccReg;
    out.country = rawAccReg;
  } else {
    delete out.accountRegion;
    delete out.country;
  }

  // 2. 订阅国家 (subscriptionCountry / subscriptionRegion / region)：独立保留，可与账号所在地区不同
  const rawSubCountry = (typeof out.subscriptionCountry === 'string' && out.subscriptionCountry.trim())
    ? out.subscriptionCountry.trim()
    : ((typeof out.subscriptionRegion === 'string' && out.subscriptionRegion.trim())
      ? out.subscriptionRegion.trim()
      : ((typeof out.region === 'string' && out.region.trim()) ? out.region.trim() : ''));
  if (rawSubCountry && !rawSubCountry.includes('未知')) {
    out.subscriptionCountry = rawSubCountry;
    out.subscriptionRegion = rawSubCountry;
    out.region = rawSubCountry;
  } else {
    delete out.subscriptionCountry;
    delete out.subscriptionRegion;
    delete out.region;
  }

  // 3. 订阅币种 (subscriptionCurrency / currency)：独立保留，支持标记手动(custom)或自动(auto)来源
  const rawCur = (typeof out.subscriptionCurrency === 'string' && out.subscriptionCurrency.trim())
    ? out.subscriptionCurrency.trim()
    : ((typeof out.currency === 'string' && out.currency.trim()) ? out.currency.trim() : '');
  if (rawCur) {
    let cur = rawCur.toUpperCase();
    if (cur === 'NTD') cur = 'TWD';
    if (CURRENCY_SYMBOLS[cur]) {
      out.subscriptionCurrency = cur;
      out.currency = cur;
      if (!out.currencySymbol) out.currencySymbol = CURRENCY_SYMBOLS[cur];
    } else {
      delete out.subscriptionCurrency;
      delete out.currency;
      delete out.currencySymbol;
    }
  } else {
    delete out.subscriptionCurrency;
    delete out.currency;
    delete out.currencySymbol;
  }

  if (out.currencySource) {
    out.currencySource = String(out.currencySource).trim();
  }

  // 1. 先清洗校验实付金额 (actualPricePaid)
  if (out.actualPricePaid !== undefined && out.actualPricePaid !== null && out.actualPricePaid !== '') {
    const num = Number(out.actualPricePaid);
    if (Number.isFinite(num) && num >= 0) {
      out.actualPricePaid = num;
    } else {
      out.actualPricePaid = null;
    }
  } else {
    out.actualPricePaid = null;
  }

  // 2. 校验价格模式 (priceMode)
  if (out.priceMode === 'custom' || out.priceMode === 'preset') {
    // 保持用户显式模式
  } else if (out.priceSource === 'preset_region') {
    out.priceMode = 'preset';
  } else if (out.actualPricePaid !== null) {
    out.priceMode = 'custom';
  } else {
    out.priceMode = 'preset';
  }

  if (out.priceMode === 'custom' && out.actualPricePaid !== null) {
    out.customActualPrice = out.actualPricePaid;
  }

  if (out.customActualPrice !== undefined && out.customActualPrice !== null && out.customActualPrice !== '') {
    const cNum = Number(out.customActualPrice);
    if (Number.isFinite(cNum) && cNum >= 0) {
      out.customActualPrice = cNum;
    } else {
      delete out.customActualPrice;
    }
  }

  const normSub = normalizeUltraSubTier(out.ultraSubTier || out.subTier);
  if (normSub) {
    out.ultraSubTier = normSub;
    delete out.subTier;
  } else {
    delete out.ultraSubTier;
    delete out.subTier;
  }

  const VALID_PLAN_TIER_OVERRIDES = new Set(['auto', 'free', 'plus', 'pro', 'ultra_5x', 'ultra_20x', 'ultra']);
  if (out.planTierOverride !== undefined) {
    const rawTier = String(out.planTierOverride || '').trim().toLowerCase();
    if (!rawTier || rawTier === 'auto' || !VALID_PLAN_TIER_OVERRIDES.has(rawTier)) {
      delete out.planTierOverride;
    } else {
      out.planTierOverride = rawTier;
    }
  }

  return out;
}

function sanitizeContextPreferenceEntry(raw, fallbackModelId = null) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const isProductScope = raw.scope === 'product' || (typeof raw.productKey === 'string' && raw.productKey.trim()) || (typeof fallbackModelId === 'string' && fallbackModelId.startsWith('product:'));
  const rawModelId = isProductScope ? (raw.productKey || raw.modelId || fallbackModelId) : (raw.modelId || fallbackModelId);
  if (!rawModelId || typeof rawModelId !== 'string') return null;
  const stableKey = isProductScope
    ? rawModelId.trim().toLowerCase()
    : (resolveStableModelId(rawModelId) || rawModelId.trim().toLowerCase());
  if (!stableKey) return null;

  const modeRaw = String(raw.mode || 'default').trim().toLowerCase();
  if (modeRaw !== 'default' && modeRaw !== 'fixed' && modeRaw !== 'dynamic') {
    return null;
  }

  let limitTokens = null;
  if (modeRaw === 'default') {
    limitTokens = DEFAULT_CHECKPOINT_TOKENS;
  } else if (modeRaw === 'fixed') {
    const val = validateContextLimit(raw.limitTokens);
    if (!val.ok) return null;
    limitTokens = val.limitTokens;
  }

  const out = {
    modelId: stableKey,
    label: typeof raw.label === 'string' && raw.label.trim() ? raw.label.trim() : String(rawModelId).trim(),
    mode: modeRaw,
    limitTokens,
    updatedAt: typeof raw.updatedAt === 'string' && raw.updatedAt ? raw.updatedAt : new Date().toISOString()
  };
  if (isProductScope) {
    out.scope = 'product';
    out.productKey = stableKey;
  }
  return out;
}

function sanitizeContextPreferencesMap(rawMap) {
  const out = {};
  if (!rawMap || typeof rawMap !== 'object' || Array.isArray(rawMap)) return out;
  for (const [k, v] of Object.entries(rawMap)) {
    const clean = sanitizeContextPreferenceEntry(v, k);
    if (clean) out[clean.modelId] = clean;
  }
  return out;
}

function loadCustomPlanSettings(overridePathOrDir) {
  const p = getCustomPlanPath(overridePathOrDir);
  const def = {
    version: '1.1.0',
    updatedAt: '',
    lastAccount: 'default',
    accounts: {},
    uiPreferences: {},
    contextPreferences: {},
    contextScopeMode: 'unified',
    contextUnifiedPreference: { mode: 'default', limitTokens: null }
  };
  try {
    if (!fs.existsSync(p)) return def;
    const content = fs.readFileSync(p, 'utf8');
    if (!content.trim()) return def;
    let raw;
    try {
      raw = JSON.parse(content);
    } catch (parseErr) {
      // 配置文件损坏时自动隔离备份并恢复默认结构，防止崩溃
      try {
        const bakCorrupt = p.replace(/\.json$/i, '') + '.corrupt.bak.json';
        fs.copyFileSync(p, bakCorrupt);
      } catch { }
      return { ...def, recoveredFromCorruption: true };
    }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { ...def, recoveredFromCorruption: true };
    }

    const accounts = {};
    // 兼容旧版直接平铺在顶层的配置结构
    if (!raw.accounts && (raw.region || raw.subscriptionRegion || raw.country || raw.currency || raw.actualPricePaid !== undefined)) {
      const legacyEntry = sanitizeAccountPlanEntry(raw, raw.email || raw.account || 'default');
      if (legacyEntry) {
        accounts[legacyEntry.account] = legacyEntry;
        accounts['default'] = { ...legacyEntry, account: 'default' };
      }
    } else if (raw.accounts && typeof raw.accounts === 'object' && !Array.isArray(raw.accounts)) {
      for (const [k, v] of Object.entries(raw.accounts)) {
        const cleanKey = String(k).trim().toLowerCase();
        const sanitized = sanitizeAccountPlanEntry(v, cleanKey);
        if (sanitized) accounts[cleanKey] = sanitized;
      }
    }

    const uiPreferences = (raw.uiPreferences && typeof raw.uiPreferences === 'object' && !Array.isArray(raw.uiPreferences))
      ? { ...raw.uiPreferences }
      : {};
    const contextPreferences = sanitizeContextPreferencesMap(raw.contextPreferences);

    // 默认使用统一模式，但升级时若已保存非默认模型偏好则保留分别模式，不覆盖用户选择
    let contextScopeMode = 'unified';
    if (raw.contextScopeMode === 'per_model' || raw.contextScopeMode === 'unified') {
      contextScopeMode = raw.contextScopeMode;
    } else if (Object.keys(contextPreferences).length > 0) {
      contextScopeMode = 'per_model';
    }

    const contextUnifiedPreference = raw.contextUnifiedPreference && typeof raw.contextUnifiedPreference === 'object'
      ? (sanitizeContextPreferenceEntry({ ...raw.contextUnifiedPreference, modelId: 'unified' }) || { mode: 'default', limitTokens: null })
      : { mode: 'default', limitTokens: null };

    return {
      version: raw.version || '1.1.0',
      updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : '',
      lastAccount: typeof raw.lastAccount === 'string' ? raw.lastAccount : 'default',
      accounts,
      uiPreferences,
      contextPreferences,
      contextScopeMode,
      contextUnifiedPreference
    };
  } catch {
    return def;
  }
}

function saveCustomPlanSettingsDetailed(settings, overridePathOrDir) {
  const p = getCustomPlanPath(overridePathOrDir);
  const res = safeWriteJsonSync(p, settings, {
    validate: (data) => data && typeof data === 'object' && !Array.isArray(data)
  });
  if (!res.ok) {
    return { ok: false, error: res.error || '写入配置文件失败', phase: res.phase, path: p };
  }
  return { ok: true, path: p };
}

function saveCustomPlanSettings(settings, overridePathOrDir) {
  return saveCustomPlanSettingsDetailed(settings, overridePathOrDir).ok;
}

function setCustomPlanForAccount(accountKey, customData = {}, overridePathOrDir) {
  if (!accountKey) return false;
  const settings = loadCustomPlanSettings(overridePathOrDir);
  const key = String(accountKey).trim().toLowerCase();
  const merged = sanitizeAccountPlanEntry({
    ...(settings.accounts[key] || {}),
    ...customData,
    account: key,
    updatedAt: new Date().toISOString()
  }, key);
  if (!merged) return false;
  settings.accounts[key] = merged;
  // 同步 default 槽位与最近活跃账号，供启动早期尚未取得邮箱时读取
  settings.accounts['default'] = {
    ...(settings.accounts['default'] || {}),
    ...merged,
    account: 'default'
  };
  if (key !== 'default') settings.lastAccount = key;
  settings.updatedAt = new Date().toISOString();
  return saveCustomPlanSettings(settings, overridePathOrDir);
}

function clearCustomPlanForAccount(accountKey, overridePathOrDir) {
  if (!accountKey) return false;
  const settings = loadCustomPlanSettings(overridePathOrDir);
  const key = String(accountKey).trim().toLowerCase();
  delete settings.accounts[key];
  delete settings.accounts['default'];
  settings.updatedAt = new Date().toISOString();
  return saveCustomPlanSettings(settings, overridePathOrDir);
}

function resolveAccountCustomPlan(customSettingsAll, currentAccountKey) {
  if (!customSettingsAll || !customSettingsAll.accounts) return null;
  const accMap = customSettingsAll.accounts;
  if (currentAccountKey) {
    const k = String(currentAccountKey).trim().toLowerCase();
    if (accMap[k]) return accMap[k];
    // 账号隔离：明确指定了账号（非 default），但在配置中不存在该账号记录时，绝不回退到 default 或 lastAccount
    if (k !== 'default') return null;
  }
  // 仅在未指定账号（启动早期）或明确是 default 时，才允许检查 lastAccount 或 default
  if (!currentAccountKey || currentAccountKey === 'default') {
    if (customSettingsAll.lastAccount && accMap[customSettingsAll.lastAccount]) {
      return accMap[customSettingsAll.lastAccount];
    }
    if (accMap['default']) return accMap['default'];
  }
  return null;
}

function getPluginSettings(options = {}) {
  const targetDir = typeof options === 'string' ? options : options?.agDir;
  const settings = loadCustomPlanSettings(targetDir);
  const email = options?.email || cachedTokenHistory?.planStatus?.email || null;
  const customPlan = resolveAccountCustomPlan(settings, email);
  const uiPrefs = settings.uiPreferences || {};
  const { resolveSidebarOrgFlags } = require('./src/shared/sidebar-organization');
  const sidebarOrgFlags = resolveSidebarOrgFlags(uiPrefs, targetDir || undefined);
  const contextPreferences = settings.contextPreferences || {};
  return {
    ok: true,
    customPlan,
    uiPreferences: uiPrefs,
    sidebarOrgFlags,
    contextPreferences,
    contextScopeMode: settings.contextScopeMode || 'unified',
    contextUnifiedPreference: settings.contextUnifiedPreference || { mode: 'default', limitTokens: null },
    savedHeatView: uiPrefs.savedHeatView,
    autoCheckUpdate: uiPrefs.autoCheckUpdate,
    panelLanguage: uiPrefs.panelLanguage || 'zh-CN',
    accounts: settings.accounts || {},
    updatedAt: settings.updatedAt || '',
    recoveredFromCorruption: Boolean(settings.recoveredFromCorruption)
  };
}

function savePluginSettings(payload = {}, options = {}) {
  if (!payload || typeof payload !== 'object') {
    return { ok: false, error: '无效的设置参数' };
  }
  const targetDir = typeof options === 'string' ? options : (options?.targetDir || options?.agDir || payload?.targetDir || payload?.agDir);
  const settings = loadCustomPlanSettings(targetDir);
  const rawKey = payload.account || payload.email || cachedTokenHistory?.planStatus?.email || settings.lastAccount || 'default';
  const key = String(rawKey).trim().toLowerCase() || 'default';

  if (payload.clearPlan === true) {
    delete settings.accounts[key];
    if (key === 'default' || settings.lastAccount === key) {
      delete settings.accounts['default'];
      settings.lastAccount = 'default';
    }
  } else if (payload.customPlan && typeof payload.customPlan === 'object') {
    // 账号隔离约束：新账号独立初始化，禁止从默认配置继承以避免跨账号数据污染
    const prev = settings.accounts[key] || {};
    const inputPlan = payload.customPlan;
    const mergedRaw = {
      ...prev,
      ...inputPlan,
      account: key,
      updatedAt: new Date().toISOString()
    };

    // 兼容层双向同步：若更新了兼容字段（如 currency），同步更新规范字段，防止被 prev 中的旧规范字段覆盖
    if (inputPlan.currency && !inputPlan.subscriptionCurrency) {
      mergedRaw.subscriptionCurrency = inputPlan.currency;
    }
    if (inputPlan.subscriptionCurrency && !inputPlan.currency) {
      mergedRaw.currency = inputPlan.subscriptionCurrency;
    }
    if (inputPlan.country && !inputPlan.accountRegion) {
      mergedRaw.accountRegion = inputPlan.country;
    }
    if (inputPlan.accountRegion && !inputPlan.country) {
      mergedRaw.country = inputPlan.accountRegion;
    }
    if (inputPlan.subscriptionRegion && !inputPlan.subscriptionCountry) {
      mergedRaw.subscriptionCountry = inputPlan.subscriptionRegion;
    }
    if (inputPlan.subscriptionCountry && !inputPlan.subscriptionRegion) {
      mergedRaw.subscriptionRegion = inputPlan.subscriptionCountry;
      mergedRaw.region = inputPlan.subscriptionCountry;
    }

    // 传入 null 或空字符串时，从合并对象中删除对应字段
    if (inputPlan.country === null || inputPlan.country === '' || inputPlan.accountRegion === null || inputPlan.accountRegion === '') {
      delete mergedRaw.country;
      delete mergedRaw.accountRegion;
    }
    if (inputPlan.subscriptionRegion === null || inputPlan.subscriptionRegion === '' || inputPlan.subscriptionCountry === null || inputPlan.subscriptionCountry === '' || inputPlan.region === null || inputPlan.region === '') {
      delete mergedRaw.subscriptionRegion;
      delete mergedRaw.subscriptionCountry;
      delete mergedRaw.region;
    }
    if (inputPlan.currency === null || inputPlan.currency === '' || inputPlan.subscriptionCurrency === null || inputPlan.subscriptionCurrency === '') {
      delete mergedRaw.currency;
      delete mergedRaw.subscriptionCurrency;
      delete mergedRaw.currencySymbol;
    }
    if (Object.prototype.hasOwnProperty.call(inputPlan, 'ultraSubTier')) {
      const normSub = normalizeUltraSubTier(inputPlan.ultraSubTier);
      if (normSub) {
        mergedRaw.ultraSubTier = normSub;
      } else {
        delete mergedRaw.ultraSubTier;
        delete mergedRaw.subTier;
      }
    }
    if (Object.prototype.hasOwnProperty.call(inputPlan, 'planTierOverride')) {
      const rawOverride = inputPlan.planTierOverride == null ? '' : String(inputPlan.planTierOverride).trim().toLowerCase();
      if (!rawOverride || rawOverride === 'auto') {
        delete mergedRaw.planTierOverride;
      } else {
        mergedRaw.planTierOverride = rawOverride;
        if (rawOverride === 'ultra_5x') {
          mergedRaw.ultraSubTier = '5x';
        } else if (rawOverride === 'ultra_20x') {
          mergedRaw.ultraSubTier = '20x';
        } else if (rawOverride === 'free' || rawOverride === 'plus' || rawOverride === 'pro' || rawOverride === 'ultra') {
          delete mergedRaw.ultraSubTier;
          delete mergedRaw.subTier;
        }
      }
    }

    const sanitized = sanitizeAccountPlanEntry(mergedRaw, key);
    if (!sanitized) {
      return { ok: false, error: '订阅设置格式无效' };
    }
    settings.accounts[key] = sanitized;
    if (key === 'default') {
      settings.accounts['default'] = { ...sanitized, account: 'default' };
    } else {
      settings.lastAccount = key;
      settings.accounts['default'] = { ...sanitized, account: 'default' };
    }
  }

  const topLevelUiPrefs = {};
  if (typeof payload.savedHeatView === 'string' && payload.savedHeatView) {
    topLevelUiPrefs.savedHeatView = payload.savedHeatView;
  }
  const isValidPanelLanguage = v => typeof v === 'string' && /^[a-z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$/.test(v.trim());
  if (typeof payload.autoCheckUpdate === 'boolean') {
    topLevelUiPrefs.autoCheckUpdate = payload.autoCheckUpdate;
  }
  if (isValidPanelLanguage(payload.panelLanguage)) {
    topLevelUiPrefs.panelLanguage = payload.panelLanguage.trim();
  }
  const incomingUiPrefs = (payload.uiPreferences && typeof payload.uiPreferences === 'object' && !Array.isArray(payload.uiPreferences))
    ? { ...payload.uiPreferences, ...topLevelUiPrefs }
    : (Object.keys(topLevelUiPrefs).length > 0 ? topLevelUiPrefs : null);

  if (incomingUiPrefs) {
    if (incomingUiPrefs.panelLanguage !== undefined && !isValidPanelLanguage(incomingUiPrefs.panelLanguage)) {
      delete incomingUiPrefs.panelLanguage;
    } else if (typeof incomingUiPrefs.panelLanguage === 'string') {
      incomingUiPrefs.panelLanguage = incomingUiPrefs.panelLanguage.trim();
    }
    if (Object.prototype.hasOwnProperty.call(incomingUiPrefs, 'newChatModelPolicy')) {
      incomingUiPrefs.newChatModelPolicy = incomingUiPrefs.newChatModelPolicy === 'inherit' ? 'inherit' : 'preset';
    }
    const prevUi = (settings.uiPreferences && typeof settings.uiPreferences === 'object' && !Array.isArray(settings.uiPreferences))
      ? settings.uiPreferences
      : {};
    const prevFlags = (prevUi.featureFlags && typeof prevUi.featureFlags === 'object' && !Array.isArray(prevUi.featureFlags))
      ? { ...prevUi.featureFlags }
      : {};
    const incomingFlags = (incomingUiPrefs.featureFlags && typeof incomingUiPrefs.featureFlags === 'object' && !Array.isArray(incomingUiPrefs.featureFlags))
      ? { ...incomingUiPrefs.featureFlags }
      : null;
    const mergedFlags = incomingFlags ? { ...prevFlags, ...incomingFlags } : { ...prevFlags };
    let hasFlagMirror = Boolean(incomingFlags);
    if (typeof incomingUiPrefs.enableProjectGroups === 'boolean') {
      mergedFlags.showProjectGroups = incomingUiPrefs.enableProjectGroups;
      hasFlagMirror = true;
    } else if (incomingFlags && typeof incomingFlags.showProjectGroups === 'boolean') {
      incomingUiPrefs.enableProjectGroups = incomingFlags.showProjectGroups;
    }
    if (typeof incomingUiPrefs.enableConversationFolders === 'boolean') {
      mergedFlags.showSidebarFolders = incomingUiPrefs.enableConversationFolders;
      hasFlagMirror = true;
    } else if (incomingFlags && typeof incomingFlags.showSidebarFolders === 'boolean') {
      incomingUiPrefs.enableConversationFolders = incomingFlags.showSidebarFolders;
    }
    const nextUi = {
      ...prevUi,
      ...incomingUiPrefs,
      ...(hasFlagMirror ? { featureFlags: mergedFlags } : {}),
      updatedAt: new Date().toISOString()
    };
    if (nextUi.restartVerification === null) {
      delete nextUi.restartVerification;
    }
    if (nextUi.quickPrompts === null) {
      delete nextUi.quickPrompts;
    }
    if (nextUi.newChatDefaultModel === null || nextUi.newChatDefaultModel === '') {
      delete nextUi.newChatDefaultModel;
    }
    settings.uiPreferences = nextUi;
  }

  if (!settings.contextPreferences || typeof settings.contextPreferences !== 'object') {
    settings.contextPreferences = {};
  }

  if (Array.isArray(payload.clearContextPreferences)) {
    for (const rawKey of payload.clearContextPreferences) {
      if (typeof rawKey !== 'string' || !rawKey.trim()) continue;
      const kNorm = rawKey.trim().toLowerCase();
      delete settings.contextPreferences[kNorm];
      const resolvedK = resolveStableModelId(rawKey);
      if (resolvedK) delete settings.contextPreferences[resolvedK];
    }
  }

  if (payload.clearContextPreference === true) {
    const rawTargetModel = payload.productKey || payload.modelId || payload.contextPreference?.productKey || payload.contextPreference?.modelId;
    if (!rawTargetModel || typeof rawTargetModel !== 'string' || !rawTargetModel.trim()) {
      return { ok: false, error: '恢复模型默认偏好时缺少模型标识' };
    }
    const trimmed = rawTargetModel.trim().toLowerCase();
    delete settings.contextPreferences[trimmed];
    if (!trimmed.startsWith('product:')) {
      const stableKey = resolveStableModelId(rawTargetModel);
      if (stableKey) delete settings.contextPreferences[stableKey];
    }
  } else if (payload.contextPreference !== undefined) {
    const cp = payload.contextPreference;
    if (!cp || typeof cp !== 'object' || Array.isArray(cp)) {
      return { ok: false, error: '无效的模型上下文偏好参数格式' };
    }
    const isProd = cp.scope === 'product' || (typeof cp.productKey === 'string' && cp.productKey.trim());
    const idField = isProd ? (cp.productKey || cp.modelId) : cp.modelId;
    if (!idField || typeof idField !== 'string' || !idField.trim()) {
      return { ok: false, error: '按模型保存偏好时必须提供模型标识' };
    }
    const modeRaw = String(cp.mode || 'default').trim().toLowerCase();
    if (modeRaw !== 'default' && modeRaw !== 'fixed' && modeRaw !== 'dynamic') {
      return { ok: false, error: `不支持的上下文偏好模式: ${cp.mode}` };
    }
    if (modeRaw === 'fixed') {
      const valCheck = validateContextLimit(cp.limitTokens);
      if (!valCheck.ok) {
        return { ok: false, error: valCheck.error };
      }
    }
    const sanitizedPref = sanitizeContextPreferenceEntry({
      ...cp,
      modelId: idField,
      mode: modeRaw,
      updatedAt: new Date().toISOString()
    });
    if (!sanitizedPref) {
      return { ok: false, error: '模型上下文偏好参数校验失败' };
    }
    if (Array.isArray(cp.clearLegacyKeys)) {
      for (const lk of cp.clearLegacyKeys) {
        if (typeof lk !== 'string' || !lk.trim()) continue;
        delete settings.contextPreferences[lk.trim().toLowerCase()];
        const rk = resolveStableModelId(lk);
        if (rk) delete settings.contextPreferences[rk];
      }
    }
    settings.contextPreferences[sanitizedPref.modelId] = sanitizedPref;
  }

  if (payload.contextScopeMode === 'unified' || payload.contextScopeMode === 'per_model') {
    settings.contextScopeMode = payload.contextScopeMode;
  }
  if (payload.contextUnifiedPreference !== undefined) {
    if (payload.contextUnifiedPreference === null) {
      delete settings.contextUnifiedPreference;
    } else if (typeof payload.contextUnifiedPreference === 'object') {
      const sanitizedUnified = sanitizeContextPreferenceEntry({
        ...payload.contextUnifiedPreference,
        modelId: 'unified',
        updatedAt: new Date().toISOString()
      });
      if (sanitizedUnified) {
        settings.contextUnifiedPreference = sanitizedUnified;
      }
    }
  }

  delete settings.recoveredFromCorruption;
  settings.updatedAt = new Date().toISOString();
  const writeRes = saveCustomPlanSettingsDetailed(settings, targetDir);
  if (!writeRes.ok) {
    return { ok: false, error: writeRes.error || '配置落盘失败' };
  }

  const activeCustom = resolveAccountCustomPlan(settings, key === 'default' ? null : key);
  const baseLive = cachedTokenHistory?.rawPlanStatus || cachedTokenHistory?.planStatus || null;
  const effectivePlanStatus = resolveEffectivePlanStatus(baseLive, activeCustom, {
    cachedLivePlan: baseLive,
    currentEmail: key === 'default' ? (baseLive?.email || null) : key
  });

  // 同步更新内存缓存与 v2 归档中的 planStatus，确保刷新或重启即刻一致
  if (!targetDir && cachedTokenHistory) {
    cachedTokenHistory.planStatus = effectivePlanStatus;
    cachedTokenHistory.customPlanSettings = activeCustom;
    cachedTokenHistory.uiPreferences = settings.uiPreferences;
  }
  let archiveSyncWarning = null;
  let archiveSynced = false;
  try {
    const home = process.env.USERPROFILE || os.homedir();
    const agDir = targetDir && !targetDir.endsWith('.json') ? targetDir : (process.env.AG_DIR || path.join(home, '.gemini', 'antigravity'));
    const archivePathV2 = path.join(agDir, 'token_usage_archive_v2.json');
    if (fs.existsSync(archivePathV2)) {
      const readRes = safeReadJsonSync(archivePathV2, null);
      if (readRes.ok && readRes.data && typeof readRes.data === 'object') {
        const v2Raw = { ...readRes.data };
        v2Raw.planStatus = effectivePlanStatus;
        v2Raw.customPlanSettings = activeCustom;
        const writeArch = safeWriteJsonSync(archivePathV2, v2Raw);
        if (!writeArch.ok) {
          archiveSyncWarning = writeArch.error || '写入 v2 归档文件失败';
        } else {
          archiveSynced = true;
        }
      } else if (readRes.corrupted) {
        archiveSyncWarning = 'v2 归档文件内容已损坏，已阻止回写覆盖以保护原始数据';
      }
    }
  } catch (err) {
    archiveSyncWarning = err?.message || '同步派生归档时发生未知异常';
  }

  return {
    ok: true,
    partial: archiveSyncWarning !== null,
    warning: archiveSyncWarning ? `主配置已保存，但派生归档同步失败: ${archiveSyncWarning}` : undefined,
    archiveSynced,
    path: writeRes.path,
    savedAt: settings.updatedAt,
    customPlan: activeCustom,
    planStatus: effectivePlanStatus,
    uiPreferences: settings.uiPreferences,
    contextPreferences: settings.contextPreferences || {},
    contextScopeMode: settings.contextScopeMode || 'unified',
    contextUnifiedPreference: settings.contextUnifiedPreference || null
  };
}

let cachedHostUserStatus = null;
let cachedHostUserStatusAt = 0;
let lastHostAccountScopeKey = null;

function buildAccountScopeKey(emailOrId) {
  const raw = typeof emailOrId === 'string' ? emailOrId.trim().toLowerCase() : '';
  if (!raw) return 'anonymous';
  return 'acct_' + crypto.createHash('sha256').update(raw).digest('hex').slice(0, 16);
}

let cachedQuotaState = null;
let activeQuotaFetchPromise = null;

function resetQuotaHostCacheForTest() {
  cachedHostUserStatus = null;
  cachedHostUserStatusAt = 0;
  lastHostAccountScopeKey = null;
  cachedQuotaState = null;
  activeQuotaFetchPromise = null;
}

function classifyQuotaFetchError(err) {
  const msg = String(err?.message || err || '未知错误').trim();
  const lower = msg.toLowerCase();
  if (/timeout|timed out|etimedout|deadline/i.test(lower)) {
    return { kind: 'timeout', message: '请求语言服务超时' };
  }
  if (/econnrefused|econnreset|enotfound|not running|unreachable|network|socket|connect/i.test(lower)) {
    return { kind: 'network', message: '未能连接到 Antigravity 本地服务' };
  }
  if (/unauthorized|forbidden|401|403|csrf/i.test(lower)) {
    return { kind: 'auth', message: '本地鉴权失败或已失效' };
  }
  return { kind: 'network', message: msg || '额度数据获取失败' };
}

/**
 * 并发拉取宿主模型额度池与可用模型详情，带并发去重、短缓存、失败分级及账号切换检测
 * @param {Object} options - 支持 force / userStatus / quotaSummary / connect 等测试注入参数
 */
async function fetchQuotaSnapshotFromHost(options = {}) {
  const nowMs = Number.isFinite(Number(options.nowMs)) ? Number(options.nowMs) : Date.now();
  const force = options.force === true;
  const hasStaticFixture = options.userStatus !== undefined || options.quotaSummary !== undefined || options.error !== undefined;

  // 短缓存防刷（仅在非强制刷新且无静态测试桩时生效，15s 内复用结果）
  if (!force && !hasStaticFixture && !options.agDir && cachedQuotaState && (nowMs - cachedQuotaState.fetchedAtMs < 15000)) {
    return cachedQuotaState;
  }

  // 如果已有相同请求进行中，直接合并等待，避免重复请求
  if (!hasStaticFixture && activeQuotaFetchPromise) {
    if (!force) return activeQuotaFetchPromise;
    try { await activeQuotaFetchPromise; } catch { }
  }

  const runFetch = async () => {
    let userStatusRes = null;
    let quotaSummaryRes = null;
    let fetchError = null;
    let errorKind = null;

    if (options.error) {
      const classified = classifyQuotaFetchError(options.error);
      fetchError = classified.message;
      errorKind = classified.kind;
    } else if (options.userStatus !== undefined || options.quotaSummary !== undefined) {
      userStatusRes = options.userStatus || null;
      quotaSummaryRes = options.quotaSummary || null;
    } else {
      try {
        const connector = typeof options.connect === 'function' ? options.connect : require('./local-api').connect;
        const api = await connector();
        const [uRes, qRes] = await Promise.allSettled([
          api.call('GetUserStatus', {}),
          api.call('RetrieveUserQuotaSummary', {})
        ]);
        if (uRes.status === 'fulfilled' && uRes.value) {
          userStatusRes = uRes.value;
        }
        if (qRes.status === 'fulfilled' && qRes.value) {
          quotaSummaryRes = qRes.value;
        }
        if (!userStatusRes && !quotaSummaryRes) {
          const firstErr = uRes.status === 'rejected' ? uRes.reason : (qRes.status === 'rejected' ? qRes.reason : new Error('宿主未返回额度数据'));
          const classified = classifyQuotaFetchError(firstErr);
          fetchError = classified.message;
          errorKind = classified.kind;
        }
      } catch (e) {
        const classified = classifyQuotaFetchError(e);
        fetchError = classified.message;
        errorKind = classified.kind;
      }
    }

    const doneAtMs = Number.isFinite(Number(options.nowMs)) ? Number(options.nowMs) : Date.now();
    const rawConfigs = userStatusRes?.userStatus?.cascadeModelConfigData?.clientModelConfigs
      || userStatusRes?.cascadeModelConfigData?.clientModelConfigs
      || [];
    const sanitizedConfigs = Array.isArray(rawConfigs)
      ? rawConfigs.map(sanitizeCascadeModelConfig).filter(Boolean)
      : [];
    const parsedPlan = userStatusRes ? parseUserPlanStatus(userStatusRes) : null;
    const rawEmail = parsedPlan?.email || userStatusRes?.userStatus?.email || '';
    const nextScopeKey = rawEmail ? buildAccountScopeKey(rawEmail) : (cachedQuotaState?.accountScopeKey || 'anonymous');

    // 账号切换检测：一旦发现账号作用域变化，立即清掉旧账号缓存，绝不跨账号残留旧额度
    const accountSwitched = Boolean(
      rawEmail &&
      lastHostAccountScopeKey &&
      nextScopeKey !== lastHostAccountScopeKey
    );
    if (accountSwitched) {
      cachedQuotaState = null;
      cachedHostUserStatus = null;
      cachedHostUserStatusAt = 0;
    }
    if (rawEmail) {
      lastHostAccountScopeKey = nextScopeKey;
    }

    if (fetchError) {
      // 保留同账号最后一次有效原始响应以产出 stale 状态（而非误报耗尽）；无旧数据时产出 error 状态
      const prevRaw = (!accountSwitched && cachedQuotaState?._raw) ? cachedQuotaState._raw : null;
      const snapshot = buildModelQuotaSnapshot({
        cascadeModelConfigs: prevRaw?.cascadeModelConfigs || [],
        quotaSummaryRes: prevRaw?.quotaSummaryRes || null,
        planStatus: prevRaw?.planStatus || null,
        currentModel: options.currentModel || null,
        browsePoolKey: options.browsePoolKey || null,
        fetchMeta: {
          fetchedAtMs: prevRaw?.fetchedAtMs || null,
          error: fetchError,
          errorKind
        },
        nowMs: doneAtMs
      });
      const out = {
        ok: false,
        accountScopeKey: prevRaw?.accountScopeKey || nextScopeKey,
        accountSwitched,
        fetchedAtMs: doneAtMs,
        lastSuccessAtMs: prevRaw?.fetchedAtMs || null,
        error: fetchError,
        errorKind,
        snapshot,
        _raw: prevRaw
      };
      if (!hasStaticFixture && !options.agDir && cachedQuotaState) {
        cachedQuotaState = { ...cachedQuotaState, error: fetchError, errorKind, snapshot };
      }
      return out;
    }

    const rawRecord = {
      cascadeModelConfigs: sanitizedConfigs,
      quotaSummaryRes,
      planStatus: parsedPlan,
      fetchedAtMs: doneAtMs,
      accountScopeKey: nextScopeKey
    };

    const snapshot = buildModelQuotaSnapshot({
      cascadeModelConfigs: sanitizedConfigs,
      quotaSummaryRes,
      planStatus: parsedPlan,
      currentModel: options.currentModel || null,
      browsePoolKey: options.browsePoolKey || null,
      fetchMeta: {
        fetchedAtMs: doneAtMs,
        error: null,
        errorKind: null
      },
      nowMs: doneAtMs
    });

    const out = {
      ok: true,
      accountScopeKey: nextScopeKey,
      accountSwitched,
      fetchedAtMs: doneAtMs,
      lastSuccessAtMs: doneAtMs,
      error: null,
      errorKind: null,
      snapshot,
      cascadeModelConfigs: sanitizedConfigs,
      _raw: rawRecord
    };

    if (!hasStaticFixture && !options.agDir) {
      cachedQuotaState = out;
    }
    return out;
  };

  if (!hasStaticFixture) {
    const p = runFetch().finally(() => {
      if (activeQuotaFetchPromise === p) activeQuotaFetchPromise = null;
    });
    activeQuotaFetchPromise = p;
    return p;
  }
  return runFetch();
}

async function fetchUserStatusFromHost(options = {}) {
  if (options && options.userStatus !== undefined) {
    if (!options.userStatus) return null;
    const parsed = parseUserPlanStatus(options.userStatus);
    const configs = options.userStatus?.userStatus?.cascadeModelConfigData?.clientModelConfigs || options.userStatus?.cascadeModelConfigData?.clientModelConfigs || [];
    const availMap = options.availableModels ? parseAvailableModelsResponse(options.availableModels) : {};
    if (parsed) {
      if (Object.keys(availMap).length) parsed.availableModelDetails = availMap;
      if (configs.length) parsed.cascadeModelConfigs = mergeModelCapabilitiesIntoConfigs(configs, availMap);
    }
    return parsed;
  }
  if (!options.agDir && !options.force && cachedHostUserStatus && Date.now() - cachedHostUserStatusAt < 60000) {
    return cachedHostUserStatus;
  }
  try {
    const { connect } = require('./local-api');
    const api = await connect();
    const [res, availRes] = await Promise.all([
      api.call('GetUserStatus', {}),
      api.call('GetAvailableModels', { forceRefresh: false }).catch(() => null)
    ]);
    const parsed = parseUserPlanStatus(res);
    const rawEmail = parsed?.email || res?.userStatus?.email || '';
    if (rawEmail) {
      const nextScopeKey = buildAccountScopeKey(rawEmail);
      if (lastHostAccountScopeKey && nextScopeKey !== lastHostAccountScopeKey) {
        cachedQuotaState = null;
        cachedHostUserStatus = null;
        cachedHostUserStatusAt = 0;
      }
      lastHostAccountScopeKey = nextScopeKey;
    }
    const configs = res?.userStatus?.cascadeModelConfigData?.clientModelConfigs || [];
    const availMap = availRes ? parseAvailableModelsResponse(availRes) : {};
    if (parsed) {
      if (Object.keys(availMap).length) parsed.availableModelDetails = availMap;
      if (configs.length) parsed.cascadeModelConfigs = mergeModelCapabilitiesIntoConfigs(configs, availMap);
    }
    if (parsed && !options.agDir) {
      cachedHostUserStatus = parsed;
      cachedHostUserStatusAt = Date.now();
    }
    return parsed;
  } catch {
    return cachedHostUserStatus || null;
  }
}

let activeScanPromise = null;
let activeScanScope = '';
let cachedTokenHistoryScope = '';
let currentScanSequence = 0;
const TRANSCRIPT_SKIP_DIRS = new Set(['steps', 'tasks', 'scratch', 'media', 'artifacts', 'node_modules', '.git', '__pycache__']);
const transcriptFileCache = new Map();
const coldTranscriptSummaryCache = new Map();

function parseEventDurSec(rawDur) {
  if (rawDur == null) return null;
  if (typeof rawDur === 'number' && Number.isFinite(rawDur) && rawDur >= 0) return Number(rawDur.toFixed(4));
  if (typeof rawDur === 'string') {
    const m = rawDur.trim().match(/^(\d+(?:\.\d+)?)\s*s$/i);
    if (m) return Number(Number(m[1]).toFixed(4));
    const n = Number(rawDur);
    if (Number.isFinite(n) && n >= 0) return Number(n.toFixed(4));
  } else if (typeof rawDur === 'object') {
    const sec = Number(rawDur.seconds || 0) + Number(rawDur.nanos || 0) / 1e9;
    if (Number.isFinite(sec) && sec >= 0) return Number(sec.toFixed(4));
  }
  return null;
}

function extractRequestedModelRawCompat(val) {
  if (!val) return '';
  if (typeof val === 'string') return val.trim();
  if (typeof val === 'object') {
    return String(val.model || val.alias || val.modelOrAlias?.model || val.choice?.value || val.modelId || '').trim();
  }
  return '';
}

function parseTranscriptLineRecord(line, fallbackLineIdx, jobPath, brainMatch) {
  if (!line) return null;
  const cleanLine = line.charCodeAt(0) === 0xFEFF ? line.slice(1) : line;
  if (!cleanLine.trim()) return null;
  let event = null;
  try {
    event = JSON.parse(cleanLine);
  } catch {
    return null;
  }

  let hasValidCreatedAt = false;
  if (event && event.created_at) {
    const d = new Date(event.created_at);
    if (!Number.isNaN(d.getTime())) {
      hasValidCreatedAt = true;
    }
  }
  if (!hasValidCreatedAt) return null;

  let inp = 0, outp = 0, cap = 0, thinking = 0;
  const model = event.chatModel?.modelDisplayName || event.chatModel?.responseModel || event.chatModel?.model || event.model || event.modelId || '';
  const modelExactId = event.chatModel?.modelId || event.modelId || '';
  const modelLabel = event.chatModel?.modelDisplayName || '';
  const requestedModelRaw = extractRequestedModelRawCompat(
    event.requestedModel
    || event.requested_model
    || event.metadata?.requestedModel
    || event.chatModel?.requestedModel
    || event.chatModel?.modelOrAlias
    || ((event.chatModel?.model && event.chatModel?.responseModel && event.chatModel.model !== event.chatModel.responseModel) ? event.chatModel.model : '')
  );

  if (event.input_tokens != null || event.output_tokens != null || event.cache_read_tokens != null) {
    inp = Number(event.input_tokens || 0);
    outp = Number(event.output_tokens || 0);
    cap = Number(event.cache_read_tokens || 0);
    thinking = Number(event.thinking_output_tokens || 0);
  } else if (event.chatModel?.usage) {
    const u = event.chatModel.usage;
    inp = Number(u.inputTokens || 0);
    outp = Number(u.outputTokens || 0);
    cap = Number(u.cacheReadTokens || 0);
    thinking = Number(u.thinkingOutputTokens || 0);
  }

  const tot = inp + outp + cap;
  const cascadeIdMeta = String(event.cascadeId || (brainMatch ? brainMatch[1] : path.basename(jobPath, '.jsonl')));
  if (tot > 0) {
    const cascadeId = cascadeIdMeta;
    const rawStep = event.step_index ?? event.stepIndex;
    const parsedStep = rawStep !== undefined && rawStep !== null && rawStep !== '' ? Number(rawStep) : NaN;
    const stepIndex = Number.isInteger(parsedStep) && parsedStep >= 0 ? parsedStep : null;
    const fallbackScope = (event.cascadeId || brainMatch) ? cascadeId : jobPath;
    const eventId = extractCallId(event, fallbackScope, stepIndex ?? fallbackLineIdx);
    const evTtft = parseEventDurSec(event.chatModel?.timeToFirstToken ?? event.ttftSec);
    const evStream = parseEventDurSec(event.chatModel?.streamingDuration ?? event.streamingSec);
    const evError = event.error ? String(event.error).slice(0, 200) : '';
    const evStatus = event.status === 'RUNNING' ? 'streaming' : 'final';

    return {
      eventId,
      cascadeId,
      stepIndex,
      ...(requestedModelRaw ? { requestedModel: requestedModelRaw } : {}),
      model,
      ...(modelExactId ? { modelExactId } : {}),
      ...(modelLabel ? { modelLabel } : {}),
      ...(evTtft !== null ? { ttftSec: evTtft } : {}),
      ...(evStream !== null ? { streamingSec: evStream } : {}),
      ...(evError ? { error: evError } : {}),
      status: evStatus,
      inp,
      outp,
      cap,
      thinking,
      tot,
      created_at: event.created_at,
      _hasExplicitId: !isStepFallbackCallId(eventId, cascadeId)
    };
  }

  return {
    tot: 0,
    cascadeId: cascadeIdMeta,
    created_at: event.created_at
  };
}

function cloneStepStateMap(srcMap) {
  const copy = new Map();
  if (!srcMap || !(srcMap instanceof Map)) return copy;
  for (const [step, list] of srcMap.entries()) {
    copy.set(step, list.map(item => ({ ...item })));
  }
  return copy;
}

/**
 * 为缺失显式 responseId/callId 的记录分配确定性 step 键：
 * 同步重复镜像或流式增量更新复用原 eventId，而回退/编辑/重发在同 stepIndex 产生的独立调用则分配 @2/@3 后缀防止碰撞。
 */
function assignDeterministicStepEventId(rec, stepStateMap) {
  if (!rec || !(rec.tot > 0) || rec.stepIndex === null || rec._hasExplicitId) return rec;
  const normModel = String(normalizeModelId(rec.model) || rec.model || '').trim().toLowerCase();
  const tsMs = Date.parse(rec.created_at);
  let list = stepStateMap.get(rec.stepIndex);
  let matchedPrev = null;

  if (list) {
    for (let i = list.length - 1; i >= 0; i--) {
      const prev = list[i];
      const exactSamePayload =
        prev.normModel === normModel &&
        prev.inp === rec.inp &&
        prev.cap === rec.cap &&
        prev.out === rec.outp &&
        prev.created_at === rec.created_at;
      if (exactSamePayload) {
        matchedPrev = prev;
        break;
      }
      const modelsCompat = !prev.normModel || !normModel || prev.normModel === normModel || areModelsCompatible(prev.rawModel, rec.model);
      const timeClose = Number.isFinite(tsMs) && Number.isFinite(prev.tsMs)
        ? Math.abs(tsMs - prev.tsMs) <= 120000
        : prev.created_at === rec.created_at;
      if (modelsCompat && timeClose) {
        if (prev.status === 'streaming') {
          matchedPrev = prev;
          break;
        }
        if (rec.status === 'final' && prev.inp === rec.inp && prev.cap === rec.cap && rec.outp >= prev.out && prev.created_at === rec.created_at) {
          matchedPrev = prev;
          break;
        }
      }
    }
  }

  if (matchedPrev) {
    rec.eventId = matchedPrev.eventId;
    if (rec.tot > matchedPrev.tot || (rec.tot === matchedPrev.tot && rec.outp >= matchedPrev.out) || rec.status === 'final') {
      matchedPrev.inp = rec.inp;
      matchedPrev.cap = rec.cap;
      matchedPrev.out = rec.outp;
      matchedPrev.tot = rec.tot;
      matchedPrev.status = rec.status;
      matchedPrev.created_at = rec.created_at;
      if (Number.isFinite(tsMs)) matchedPrev.tsMs = tsMs;
      if (normModel && (!matchedPrev.normModel || getCollectorModelRank(rec.model) > getCollectorModelRank(matchedPrev.rawModel))) {
        matchedPrev.normModel = normModel;
        matchedPrev.rawModel = rec.model;
      }
    }
    return rec;
  }

  if (!list) {
    list = [];
    stepStateMap.set(rec.stepIndex, list);
  }
  const occ = list.length + 1;
  rec.eventId = occ === 1
    ? `${rec.cascadeId}#${rec.stepIndex}`
    : `${rec.cascadeId}#${rec.stepIndex}@${occ}`;
  list.push({
    eventId: rec.eventId,
    created_at: rec.created_at,
    tsMs,
    normModel,
    rawModel: rec.model,
    inp: rec.inp,
    cap: rec.cap,
    out: rec.outp,
    tot: rec.tot,
    status: rec.status
  });
  return rec;
}

function readFdExactRange(fd, offset, length) {
  if (length <= 0) return Buffer.alloc(0);
  const buf = Buffer.allocUnsafe(length);
  let totalRead = 0;
  while (totalRead < length) {
    const n = fs.readSync(fd, buf, totalRead, length - totalRead, offset + totalRead);
    if (!n) break;
    totalRead += n;
  }
  return totalRead < length ? buf.subarray(0, totalRead) : buf;
}

/**
 * 按字节偏移增量读取并结构化解析 JSONL transcript（整合 PR #36 + Issue #77 确定性防撞）
 */
function loadIncrementalTranscriptRecords(jobPath, st, cacheMap = transcriptFileCache) {
  if (!st) return { records: [], mode: 'full', bytesRead: 0, cachedEntry: null };
  const brainMatch = String(jobPath).match(/[\\/]brain[\\/]([^\\/]+)[\\/]/i);
  if (isFsMonkeyPatched()) {
    const content = fs.readFileSync(jobPath, 'utf8');
    const stepStateMap = new Map();
    const records = [];
    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const rec = parseTranscriptLineRecord(lines[i], i, jobPath, brainMatch);
      if (rec) {
        assignDeterministicStepEventId(rec, stepStateMap);
        records.push(rec);
      }
    }
    return { records, mode: 'full', bytesRead: Buffer.byteLength(content, 'utf8'), cachedEntry: null };
  }
  const cachedFile = cacheMap.get(jobPath);
  const sameIno = st.ino == null || cachedFile?.ino == null || cachedFile.ino === st.ino;
  if (cachedFile && cachedFile.size === st.size && cachedFile.mtimeMs === st.mtimeMs && sameIno) {
    cacheMap.delete(jobPath);
    cacheMap.set(jobPath, cachedFile);
    return { records: cachedFile.records, mode: 'cache-hit', bytesRead: 0, cachedEntry: cachedFile };
  }

  let canResume = Boolean(
    cachedFile &&
    sameIno &&
    Number.isFinite(cachedFile.parsedOffset) &&
    cachedFile.parsedOffset >= 0 &&
    st.size >= cachedFile.parsedOffset &&
    Array.isArray(cachedFile.committedRecords) &&
    (cachedFile.parsedOffset === 0 || (Buffer.isBuffer(cachedFile.anchorBuf) && cachedFile.anchorBuf.length > 0))
  );

  let committedRecords = canResume ? cachedFile.committedRecords : [];
  let committedLineCount = canResume ? (cachedFile.committedLineCount || 0) : 0;
  let committedStepState = canResume ? cloneStepStateMap(cachedFile.committedStepState) : new Map();
  let startOffset = canResume ? cachedFile.parsedOffset : 0;
  let newHeadBuf = (canResume && Buffer.isBuffer(cachedFile?.headBuf) && cachedFile.headBuf.length > 0)
    ? cachedFile.headBuf
    : Buffer.alloc(0);
  let newAnchorBuf = (canResume && Buffer.isBuffer(cachedFile?.anchorBuf))
    ? cachedFile.anchorBuf
    : Buffer.alloc(0);

  let bytesRead = 0;
  let chunkBuf = Buffer.alloc(0);
  let fullHeadCandidate = null;
  let fullAnchorPrefix = null;

  const fd = fs.openSync(jobPath, 'r');
  try {
    if (canResume && cachedFile.parsedOffset > 0) {
      if (Buffer.isBuffer(cachedFile.headBuf) && cachedFile.headBuf.length > 0) {
        const curHead = readFdExactRange(fd, 0, cachedFile.headBuf.length);
        bytesRead += curHead.length;
        if (!curHead.equals(cachedFile.headBuf)) {
          canResume = false;
        }
      }
      if (canResume) {
        const anchorLen = cachedFile.anchorBuf.length;
        const curAnchor = readFdExactRange(fd, cachedFile.parsedOffset - anchorLen, anchorLen);
        bytesRead += curAnchor.length;
        if (!curAnchor.equals(cachedFile.anchorBuf)) {
          canResume = false;
        } else {
          fullAnchorPrefix = curAnchor;
        }
      }
    }

    if (canResume) {
      chunkBuf = readFdExactRange(fd, startOffset, st.size - startOffset);
      bytesRead += chunkBuf.length;
      if (newHeadBuf.length === 0 && startOffset === 0 && chunkBuf.length > 0) {
        fullHeadCandidate = Buffer.from(chunkBuf.subarray(0, Math.min(256, chunkBuf.length)));
      }
    } else {
      startOffset = 0;
      committedRecords = [];
      committedLineCount = 0;
      committedStepState = new Map();
      newHeadBuf = Buffer.alloc(0);
      newAnchorBuf = Buffer.alloc(0);
      chunkBuf = readFdExactRange(fd, 0, st.size);
      bytesRead += chunkBuf.length;
      if (chunkBuf.length > 0) {
        fullHeadCandidate = Buffer.from(chunkBuf.subarray(0, Math.min(256, chunkBuf.length)));
      }
    }
  } finally {
    fs.closeSync(fd);
  }

  const lastNl = chunkBuf.lastIndexOf(0x0A);
  const newCommittedRecords = committedRecords.slice();
  const newCommittedStepState = committedStepState;
  let newParsedOffset = startOffset;
  let newCommittedLineCount = committedLineCount;

  if (lastNl >= 0) {
    const committedText = chunkBuf.subarray(0, lastNl + 1).toString('utf8');
    const trimmedText = committedText.endsWith('\r\n') ? committedText.slice(0, -2) : committedText.slice(0, -1);
    const committedLines = trimmedText.split(/\r?\n/);
    for (let i = 0; i < committedLines.length; i++) {
      const rec = parseTranscriptLineRecord(committedLines[i], newCommittedLineCount + i, jobPath, brainMatch);
      if (rec) {
        assignDeterministicStepEventId(rec, newCommittedStepState);
        newCommittedRecords.push(rec);
      }
    }
    newParsedOffset = startOffset + lastNl + 1;
    newCommittedLineCount += committedLines.length;
    if (fullHeadCandidate) {
      newHeadBuf = fullHeadCandidate;
    } else if (newHeadBuf.length === 0 && startOffset === 0) {
      newHeadBuf = Buffer.from(chunkBuf.subarray(0, Math.min(256, chunkBuf.length)));
    }
    const committedSlice = chunkBuf.subarray(0, lastNl + 1);
    if (committedSlice.length >= 32) {
      newAnchorBuf = Buffer.from(committedSlice.subarray(committedSlice.length - 32));
    } else if (fullAnchorPrefix && fullAnchorPrefix.length > 0) {
      const combined = Buffer.concat([fullAnchorPrefix, committedSlice]);
      newAnchorBuf = Buffer.from(combined.subarray(Math.max(0, combined.length - 32)));
    } else {
      newAnchorBuf = Buffer.from(committedSlice);
    }
  } else if (!canResume && fullHeadCandidate) {
    newHeadBuf = fullHeadCandidate;
  }

  const tailStart = lastNl >= 0 ? lastNl + 1 : 0;
  let fileRecords = newCommittedRecords;
  if (tailStart < chunkBuf.length) {
    const tailStr = chunkBuf.subarray(tailStart).toString('utf8');
    const tailLines = tailStr.split(/\r?\n/);
    const tailRecords = [];
    const tailStepState = cloneStepStateMap(newCommittedStepState);
    for (let i = 0; i < tailLines.length; i++) {
      const rec = parseTranscriptLineRecord(tailLines[i], newCommittedLineCount + i, jobPath, brainMatch);
      if (rec) {
        assignDeterministicStepEventId(rec, tailStepState);
        tailRecords.push(rec);
      }
    }
    if (tailRecords.length > 0) {
      fileRecords = [...newCommittedRecords, ...tailRecords];
    }
  }

  if (cacheMap.has(jobPath)) cacheMap.delete(jobPath);
  while (cacheMap.size >= TRANSCRIPT_FILE_CACHE_MAX_ENTRIES) {
    const oldestKey = cacheMap.keys().next().value;
    if (oldestKey !== undefined) cacheMap.delete(oldestKey);
    else break;
  }
  const cacheEntry = {
    size: st.size,
    mtimeMs: st.mtimeMs,
    ino: st.ino ?? null,
    headBuf: newHeadBuf,
    parsedOffset: newParsedOffset,
    committedLineCount: newCommittedLineCount,
    anchorBuf: newAnchorBuf,
    committedRecords: newCommittedRecords,
    committedStepState: newCommittedStepState,
    records: fileRecords
  };
  cacheMap.set(jobPath, cacheEntry);

  return {
    records: fileRecords,
    mode: canResume ? 'incremental' : 'full',
    bytesRead,
    cachedEntry: cacheEntry
  };
}

function getEffectiveScanScopeKey(options = {}) {
  const home = process.env.USERPROFILE || os.homedir();
  const agDir = path.resolve(options.agDir || process.env.AG_DIR || path.join(home, '.gemini', 'antigravity'));
  const agCliDir = path.resolve(options.agCliDir || process.env.AG_CLI_DIR || path.join(home, '.gemini', 'antigravity-cli'));
  return process.platform === 'win32'
    ? `${agDir.toLowerCase()}|${agCliDir.toLowerCase()}`
    : `${agDir}|${agCliDir}`;
}

function isFsMonkeyPatched() {
  return fs.readFileSync !== origFsMethods.readFileSync ||
    fs.writeFileSync !== origFsMethods.writeFileSync ||
    fs.copyFileSync !== origFsMethods.copyFileSync ||
    fs.renameSync !== origFsMethods.renameSync ||
    fs.readdirSync !== origFsMethods.readdirSync ||
    fs.statSync !== origFsMethods.statSync ||
    fs.existsSync !== origFsMethods.existsSync;
}

function captureCollectorEnvSnapshot() {
  const snap = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (typeof v === 'string') snap[k] = v;
  }
  return snap;
}

function cloneCollectorOptionsForWorker(options = {}) {
  const out = {};
  if (!options || typeof options !== 'object') return out;
  for (const [k, v] of Object.entries(options)) {
    if (k === '_inWorker' || k === 'fs' || k === 'hostFetcher' || k === 'callLanguageServer') continue;
    if (typeof v === 'function' || typeof v === 'symbol' || v === undefined) continue;
    out[k] = v;
  }
  return out;
}

function canUseHistoryWorker(options = {}) {
  if (!isMainThread || typeof Worker !== 'function') return false;
  if (historyWorkerDisabled || options.useWorker === false || options._inWorker) return false;
  if (options.fs || options.hostFetcher) return false;
  if (Date.now !== origDateNow || isFsMonkeyPatched()) return false;
  return true;
}

let historyWorkerDisabled = false;
let historyWorkerConsecutiveErrors = 0;
let historyWorkerInstance = null;
let historyWorkerScriptPath = __filename;
let historyWorkerIdleTimer = null;
let historyWorkerReqId = 1;
const historyWorkerPending = new Map();
const HISTORY_WORKER_IDLE_MS = 15000;
const DEFAULT_HISTORY_WORKER_TIMEOUT_MS = 45000;

function clearAllHistoryWorkerPending(targetWorker = null, errReason = null) {
  for (const [id, entry] of historyWorkerPending.entries()) {
    if (targetWorker && entry.worker !== targetWorker) continue;
    historyWorkerPending.delete(id);
    if (entry.timer) clearTimeout(entry.timer);
    entry.resolve(errReason ? { _workerHandled: false, error: errReason } : null);
  }
}

function scheduleHistoryWorkerIdleCleanup() {
  if (historyWorkerIdleTimer) {
    clearTimeout(historyWorkerIdleTimer);
    historyWorkerIdleTimer = null;
  }
  if (!historyWorkerInstance || historyWorkerPending.size > 0) return;
  try { historyWorkerInstance.unref?.(); } catch { }
  const idleMs = process.env.NODE_TEST_CONTEXT ? 120 : HISTORY_WORKER_IDLE_MS;
  historyWorkerIdleTimer = setTimeout(() => {
    historyWorkerIdleTimer = null;
    if (historyWorkerInstance && historyWorkerPending.size === 0) {
      const w = historyWorkerInstance;
      historyWorkerInstance = null;
      try { w.terminate(); } catch { }
    }
  }, idleMs);
  if (typeof historyWorkerIdleTimer.unref === 'function') historyWorkerIdleTimer.unref();
}

function getOrStartHistoryWorker(workerEntry = __filename) {
  const targetScript = workerEntry || __filename;
  if (historyWorkerInstance && historyWorkerScriptPath === targetScript) return historyWorkerInstance;
  if (historyWorkerInstance && historyWorkerScriptPath !== targetScript) {
    const oldW = historyWorkerInstance;
    historyWorkerInstance = null;
    clearAllHistoryWorkerPending(oldW, 'worker_replaced');
    try { oldW.terminate(); } catch { }
  }
  historyWorkerScriptPath = targetScript;
  const w = new Worker(targetScript, {
    workerData: { agCollectorHistoryWorker: true }
  });
  w.unref();
  w.on('message', (msg) => {
    if (!msg || !msg.id) return;
    const entry = historyWorkerPending.get(msg.id);
    if (!entry) return;
    historyWorkerPending.delete(msg.id);
    if (entry.timer) clearTimeout(entry.timer);
    historyWorkerConsecutiveErrors = 0;
    scheduleHistoryWorkerIdleCleanup();
    if (msg.ok) entry.resolve({ _workerHandled: true, result: msg.result });
    else entry.resolve({ _workerHandled: false, error: msg.error || 'Worker 执行失败' });
  });
  w.on('error', (err) => {
    historyWorkerConsecutiveErrors++;
    if (historyWorkerConsecutiveErrors >= 3) {
      historyWorkerDisabled = true;
    }
    if (historyWorkerInstance === w) historyWorkerInstance = null;
    clearAllHistoryWorkerPending(w, err?.message || 'worker_error');
    try { w.terminate(); } catch { }
  });
  w.on('exit', (code) => {
    if (code !== 0) {
      let hadPending = false;
      for (const entry of historyWorkerPending.values()) {
        if (entry.worker === w) { hadPending = true; break; }
      }
      if (hadPending) {
        historyWorkerConsecutiveErrors++;
        if (historyWorkerConsecutiveErrors >= 3) {
          historyWorkerDisabled = true;
        }
      }
    }
    if (historyWorkerInstance === w) historyWorkerInstance = null;
    clearAllHistoryWorkerPending(w, code !== 0 ? `worker_exit_${code}` : null);
  });
  historyWorkerInstance = w;
  return w;
}

let recordCallsAsyncQueue = Promise.resolve();
let pendingDefaultRecordCalls = [];
let pendingDefaultRecordWaiters = [];
let defaultRecordFlushScheduled = false;

function softExpireHostHistoryCache() {
  if (process.env.NODE_TEST_CONTEXT) {
    cachedTokenHistoryAt = 0;
    return;
  }
  if (cachedTokenHistoryAt > 0) {
    cachedTokenHistoryAt = Math.min(cachedTokenHistoryAt, Date.now() - 30000);
  }
}

function invalidateHostLedgerAndHistoryCaches() {
  ledgerCacheByPath.clear();
  softExpireHostHistoryCache();
}

function canBatchDefaultRecordCalls(optsObj) {
  return !optsObj.fs && !optsObj.agDir && !optsObj.ledgerPath && !optsObj.lockOptions && !optsObj._historyWorkerScript && !optsObj.workerTimeoutMs && !optsObj.allowSynthetic;
}

/**
 * 异步入账模型调用记录（优先交由后台 Worker 线程执行大账本读写与合并，保持串行无竞态并零阻塞主进程事件循环；并发同路径入账自动合批）
 * @param {Array<object>} newCalls
 * @param {object|string} options
 */
async function recordModelCallsAsync(newCalls = [], options = {}) {
  if (!Array.isArray(newCalls) || !newCalls.length) return { ok: true, changed: false };
  const optsObj = typeof options === 'string' ? { agDir: options } : (options && typeof options === 'object' ? options : {});
  const runSingle = async (callsToWrite, callOpts) => {
    if (canUseHistoryWorker(callOpts)) {
      const workerResp = await runHistoryWorkerTask({
        newCalls: callsToWrite,
        options: cloneCollectorOptionsForWorker(callOpts)
      }, 'recordModelCalls', callOpts);
      if (workerResp && workerResp._workerHandled) {
        const res = workerResp.result;
        if (res && res.changed) {
          invalidateHostLedgerAndHistoryCaches();
        }
        return res;
      }
    }
    const targetDir = typeof options === 'string' ? options : (callOpts.ledgerPath || callOpts.agDir);
    const fsOpt = callOpts.fs ? { fs: callOpts.fs } : undefined;
    const resolvedLedgerPath = path.resolve(getPricingLedgerPath(targetDir));
    const executeLocked = buildRecordModelCallsExecutor(callsToWrite, callOpts, resolvedLedgerPath, targetDir, fsOpt);
    const res = fsOpt
      ? executeLocked()
      : await withFileLockAsync(resolvedLedgerPath, executeLocked, callOpts.lockOptions);
    if (res && res.changed) {
      invalidateHostLedgerAndHistoryCaches();
    }
    return res;
  };

  if (canBatchDefaultRecordCalls(optsObj)) {
    pendingDefaultRecordCalls.push(...newCalls);
    return new Promise((resolve, reject) => {
      pendingDefaultRecordWaiters.push({ resolve, reject });
      if (!defaultRecordFlushScheduled) {
        defaultRecordFlushScheduled = true;
        const flushTask = recordCallsAsyncQueue.then(async () => {
          defaultRecordFlushScheduled = false;
          const batchCalls = pendingDefaultRecordCalls;
          const waiters = pendingDefaultRecordWaiters;
          pendingDefaultRecordCalls = [];
          pendingDefaultRecordWaiters = [];
          if (!batchCalls.length) {
            for (const w of waiters) w.resolve({ ok: true, changed: false });
            return { ok: true, changed: false };
          }
          try {
            const res = await runSingle(batchCalls, {});
            for (const w of waiters) w.resolve(res);
            return res;
          } catch (err) {
            for (const w of waiters) w.reject(err);
            throw err;
          }
        });
        recordCallsAsyncQueue = flushTask.catch(() => {});
      }
    });
  }

  const task = recordCallsAsyncQueue.then(() => runSingle(newCalls, optsObj));
  recordCallsAsyncQueue = task.catch(() => { });
  return task;
}

async function runHistoryWorkerTask(payload, cmd = 'collectTokenHistory', taskOptions = {}) {
  try {
    if (historyWorkerIdleTimer) {
      clearTimeout(historyWorkerIdleTimer);
      historyWorkerIdleTimer = null;
    }
    const workerEntry = (taskOptions && taskOptions._historyWorkerScript) || __filename;
    const timeoutMs = Number.isFinite(Number(taskOptions?.workerTimeoutMs)) && Number(taskOptions.workerTimeoutMs) > 0
      ? Number(taskOptions.workerTimeoutMs)
      : DEFAULT_HISTORY_WORKER_TIMEOUT_MS;
    const w = getOrStartHistoryWorker(workerEntry);
    const id = historyWorkerReqId++;
    return await new Promise((resolve) => {
      const entry = { resolve, timer: null, worker: w };
      entry.timer = setTimeout(() => {
        if (!historyWorkerPending.has(id)) return;
        historyWorkerPending.delete(id);
        if (historyWorkerInstance === w) historyWorkerInstance = null;
        clearAllHistoryWorkerPending(w, `Worker 任务超时 (${timeoutMs}ms)`);
        try { w.terminate(); } catch { }
        resolve({ _workerHandled: false, error: `Worker 任务超时 (${timeoutMs}ms)`, timedOut: true });
      }, timeoutMs);
      if (typeof entry.timer.unref === 'function') entry.timer.unref();
      historyWorkerPending.set(id, entry);
      try {
        try { w.ref?.(); } catch { }
        w.postMessage({ id, cmd, payload, env: captureCollectorEnvSnapshot() });
      } catch {
        historyWorkerPending.delete(id);
        if (entry.timer) clearTimeout(entry.timer);
        if (historyWorkerPending.size === 0) scheduleHistoryWorkerIdleCleanup();
        resolve(null);
      }
    });
  } catch {
    return null;
  }
}

/**
 * 历史用量与账本聚合核心逻辑（支持在 Worker 线程或主线程直接运行）
 * @param {object} options
 * @param {object} extraContext
 */
async function collectTokenHistoryCoreAsync(options = {}, extraContext = {}) {
  const home = process.env.USERPROFILE || os.homedir();
  const agDir = options.agDir || process.env.AG_DIR || path.join(home, '.gemini', 'antigravity');
  const agCliDir = options.agCliDir || process.env.AG_CLI_DIR || path.join(home, '.gemini', 'antigravity-cli');

  const brainDir = path.join(agDir, 'brain');
  const convDir = path.join(agDir, 'conversations');
  const archivePathV1 = path.join(agDir, 'token_usage_archive_v1.json');
  const archivePathV2 = path.join(agDir, 'token_usage_archive_v2.json');

  // 1. 读取旧 v1 归档（并在首次迁移时自动生成 .bak 备份）
  const bakPathV1 = path.join(agDir, 'token_usage_archive_v1.bak.json');
  const readV1 = safeReadJsonSync(archivePathV1, null, { backupPath: bakPathV1 });
  let legacyV1Archive = { firstUseDate: null, dailyMap: {}, maxConversations: 0 };
  if (readV1.exists) {
    if (readV1.ok && readV1.data && typeof readV1.data === 'object') {
      legacyV1Archive = readV1.data;
      if (!fs.existsSync(bakPathV1)) {
        try { fs.copyFileSync(archivePathV1, bakPathV1); } catch { }
      }
    }
  }

  // 2. 读取已有的 v2 归档
  const bakPathV2 = path.join(agDir, 'token_usage_archive_v2.bak.json');
  const readV2 = safeReadJsonSync(archivePathV2, null, { backupPath: bakPathV2 });
  let archiveV2 = {
    version: '2.0.0',
    firstUseDate: legacyV1Archive.firstUseDate || null,
    planStatus: null,
    dailyMapBySource: {
      desktop: {},
      cli: {},
      legacyUnallocated: legacyV1Archive.dailyMap || {}
    }
  };
  if (readV2.exists) {
    if (readV2.ok && readV2.data && typeof readV2.data === 'object') {
      archiveV2 = { ...archiveV2, ...readV2.data };
      if (!fs.existsSync(bakPathV2)) {
        try { fs.copyFileSync(archivePathV2, bakPathV2); } catch { }
      }
    }
  }

  let earliestDate = archiveV2.firstUseDate || legacyV1Archive.firstUseDate || null;
  const registerDate = (dateStr) => {
    if (dateStr && /^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      if (!earliestDate || dateStr < earliestDate) earliestDate = dateStr;
    }
  };

  // 3. 扫描桌面端与 CLI 会话文件（忽略 -wal/-shm/-journal 等伴生文件）
  let desktopPbCount = 0;
  let cliPbCount = 0;
  const scanSessionDir = (dir, isCli = false) => {
    let count = 0;
    try {
      if (!fs.existsSync(dir)) return 0;
      for (const name of fs.readdirSync(dir)) {
        if (isCompanionOrTempFile(name)) continue;
        if (!name.endsWith('.pb') && !name.endsWith('.db')) continue;
        const p = path.join(dir, name);
        try {
          const st = fs.statSync(p);
          if (st.isFile()) {
            count++;
            const ts = st.birthtimeMs && st.birthtimeMs > 946684800000 ? Math.min(st.birthtimeMs, st.mtimeMs) : st.mtimeMs;
            if (ts > 946684800000) registerDate(formatLocalDateKey(new Date(ts)));
          }
        } catch { }
      }
    } catch { }
    return count;
  };

  desktopPbCount = scanSessionDir(convDir, false);
  if (fs.existsSync(path.join(agCliDir, 'conversations'))) {
    cliPbCount = scanSessionDir(path.join(agCliDir, 'conversations'), true);
  }

  // 4. 双目录遍历扫描 transcript.jsonl（跳过 steps/scratch 重型目录，软链接与环路去重）
  const visitedRealDirs = new Set();
  const transcriptJobs = [];

  const walkTranscripts = (dir, sourceName, depth = 0) => {
    if (depth > 4) return;
    try {
      if (!fs.existsSync(dir)) return;
      const normDir = path.resolve(dir);
      if (visitedRealDirs.has(normDir)) return;
      visitedRealDirs.add(normDir);

      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (TRANSCRIPT_SKIP_DIRS.has(entry.name)) continue;
        const fullPath = path.join(dir, entry.name);
        if (entry.isSymbolicLink()) {
          try {
            const realTarget = fs.realpathSync(fullPath);
            const st = fs.statSync(realTarget);
            if (st.isDirectory()) {
              if (!visitedRealDirs.has(realTarget)) {
                walkTranscripts(realTarget, sourceName, depth + 1);
              }
            } else if (entry.name === 'transcript.jsonl') {
              transcriptJobs.push({ path: realTarget, source: sourceName });
            }
          } catch { }
        } else if (entry.isDirectory()) {
          if (depth === 0) {
            const stdLogPath = path.join(fullPath, '.system_generated', 'logs', 'transcript.jsonl');
            const directLogPath = path.join(fullPath, 'transcript.jsonl');
            let matchedFast = false;
            if (fs.existsSync(stdLogPath)) {
              transcriptJobs.push({ path: stdLogPath, source: sourceName });
              matchedFast = true;
            }
            if (fs.existsSync(directLogPath)) {
              transcriptJobs.push({ path: directLogPath, source: sourceName });
              matchedFast = true;
            }
            if (matchedFast) continue;
          }
          walkTranscripts(fullPath, sourceName, depth + 1);
        } else if (entry.name === 'transcript.jsonl') {
          transcriptJobs.push({ path: fullPath, source: sourceName });
        }
      }
    } catch { }
  };

  walkTranscripts(brainDir, 'desktop');
  if (fs.existsSync(path.join(agCliDir, 'brain'))) {
    walkTranscripts(path.join(agCliDir, 'brain'), 'cli');
  }

  // 5. 结构化 JSON 解析 transcript.jsonl（基于 size+mtimeMs 单文件增量缓存，去重并汇总）
  const scannedBySource = {
    desktop: {},
    cli: {}
  };
  const seenEvents = new Set();
  const recentRequests = [];

  const nowColdCheckMs = Date.now();
  const canUseColdSummaryCache = !options.fs && !isFsMonkeyPatched();

  const buildColdTranscriptSummary = (jobPath, st, sourceName) => {
    const incRes = loadIncrementalTranscriptRecords(jobPath, st, new Map());
    const fileRecords = incRes.records || [];
    const dateKeysSet = new Set();
    const tokenEvents = [];
    for (let rIdx = 0; rIdx < fileRecords.length; rIdx++) {
      const rec = fileRecords[rIdx];
      const parsedDate = new Date(rec.created_at);
      if (Number.isNaN(parsedDate.getTime())) continue;
      const dateKey = formatLocalDateKey(parsedDate);
      dateKeysSet.add(dateKey);
      if (!rec.tot || !rec.eventId) continue;
      tokenEvents.push({
        eventId: rec.eventId,
        cascadeId: rec.cascadeId,
        stepIndex: rec.stepIndex,
        requestedModel: rec.requestedModel,
        model: rec.model,
        modelExactId: rec.modelExactId,
        modelLabel: rec.modelLabel,
        ttftSec: rec.ttftSec,
        streamingSec: rec.streamingSec,
        error: rec.error,
        inp: rec.inp,
        outp: rec.outp,
        cap: rec.cap,
        thinking: rec.thinking,
        tot: rec.tot,
        created_at: rec.created_at,
        dateKey,
        timestamp: parsedDate.getTime()
      });
    }
    return {
      size: st.size,
      mtimeMs: st.mtimeMs,
      ino: st.ino ?? null,
      source: sourceName,
      dateKeys: Array.from(dateKeysSet),
      tokenEvents
    };
  };

  for (let jIdx = 0; jIdx < transcriptJobs.length; jIdx++) {
    const job = transcriptJobs[jIdx];
    if (jIdx > 0 && jIdx % 15 === 0) {
      await new Promise(resolve => setImmediate(resolve));
    }
    try {
      const st = fs.statSync(job.path);
      const isColdFile = canUseColdSummaryCache && Number.isFinite(st.mtimeMs) && (nowColdCheckMs - st.mtimeMs) > COLD_TRANSCRIPT_AGE_MS;
      if (isColdFile) {
        let coldEntry = coldTranscriptSummaryCache.get(job.path);
        const sameIno = st.ino == null || coldEntry?.ino == null || coldEntry.ino === st.ino;
        if (!coldEntry || coldEntry.size !== st.size || coldEntry.mtimeMs !== st.mtimeMs || !sameIno || coldEntry.source !== job.source) {
          coldEntry = buildColdTranscriptSummary(job.path, st, job.source);
          setBoundedMap(coldTranscriptSummaryCache, job.path, coldEntry, COLD_TRANSCRIPT_SUMMARY_MAX_ENTRIES);
        } else {
          coldTranscriptSummaryCache.delete(job.path);
          coldTranscriptSummaryCache.set(job.path, coldEntry);
        }
        for (const dk of coldEntry.dateKeys) {
          registerDate(dk);
        }
        for (const ev of coldEntry.tokenEvents) {
          if (seenEvents.has(ev.eventId)) continue;
          seenEvents.add(ev.eventId);

          const srcMap = scannedBySource[job.source] || scannedBySource.desktop;
          if (!srcMap[ev.dateKey]) {
            srcMap[ev.dateKey] = { total: 0, input: 0, output: 0, cache: 0, steps: 0 };
          }
          srcMap[ev.dateKey].total += ev.tot;
          srcMap[ev.dateKey].input += ev.inp;
          srcMap[ev.dateKey].output += ev.outp;
          srcMap[ev.dateKey].cache += ev.cap;
          srcMap[ev.dateKey].steps += 1;

          const modelKey = normalizeModelId(ev.model);
          const reqObj = {
            callId: ev.eventId,
            source: job.source,
            cascadeId: ev.cascadeId,
            stepIndex: ev.stepIndex,
            model: ev.model,
            modelKey,
            inputTokens: ev.inp,
            cacheTokens: ev.cap,
            cacheReadTokens: ev.cap,
            outputTokens: ev.outp,
            thinkingTokens: ev.thinking,
            totalTokens: ev.tot,
            status: 'final',
            isEstimated: false,
            date: ev.dateKey,
            dateSource: 'transcript',
            dateIsProvisional: false,
            created_at: ev.created_at || null,
            timestamp: ev.timestamp
          };
          const costCalc = calculateRequestApiCost(reqObj);
          reqObj.isPriced = costCalc.isPriced;
          reqObj.costUSD = costCalc.costUSD ?? 0;

          recentRequests.push(reqObj);
        }
        continue;
      }

      const incRes = loadIncrementalTranscriptRecords(job.path, st, transcriptFileCache);
      const fileRecords = incRes.records || [];

      for (let rIdx = 0; rIdx < fileRecords.length; rIdx++) {
        const rec = fileRecords[rIdx];
        const parsedDate = new Date(rec.created_at);
        if (Number.isNaN(parsedDate.getTime())) continue;
        const dateKey = formatLocalDateKey(parsedDate);
        registerDate(dateKey);
        if (!rec.tot || !rec.eventId) continue;
        if (seenEvents.has(rec.eventId)) continue;
        seenEvents.add(rec.eventId);

        const srcMap = scannedBySource[job.source] || scannedBySource.desktop;
        if (!srcMap[dateKey]) {
          srcMap[dateKey] = { total: 0, input: 0, output: 0, cache: 0, steps: 0 };
        }
        srcMap[dateKey].total += rec.tot;
        srcMap[dateKey].input += rec.inp;
        srcMap[dateKey].output += rec.outp;
        srcMap[dateKey].cache += rec.cap;
        srcMap[dateKey].steps += 1;

        const modelKey = normalizeModelId(rec.model);
        const reqObj = {
          callId: rec.eventId,
          source: job.source,
          cascadeId: rec.cascadeId,
          stepIndex: rec.stepIndex,
          model: rec.model,
          modelKey,
          inputTokens: rec.inp,
          cacheTokens: rec.cap,
          cacheReadTokens: rec.cap,
          outputTokens: rec.outp,
          thinkingTokens: rec.thinking,
          totalTokens: rec.tot,
          status: 'final',
          isEstimated: false,
          date: dateKey,
          dateSource: 'transcript',
          dateIsProvisional: false,
          created_at: rec.created_at || null,
          timestamp: parsedDate.getTime()
        };
        const costCalc = calculateRequestApiCost(reqObj);
        reqObj.isPriced = costCalc.isPriced;
        reqObj.costUSD = costCalc.costUSD ?? 0;

        recentRequests.push(reqObj);
      }
    } catch { }
  }

  // 6. 与旧归档做差异合并，防止简单相加或 Math.max 抹杀 CLI 增量
  // 规则：若 (desktop + cli) < legacyV1，则把差额保留为 legacyUnallocated；否则认为已被新日志完全覆盖
  const legacyDaily = legacyV1Archive.dailyMap || {};
  const mergedDesktop = { ...(archiveV2.dailyMapBySource?.desktop || {}), ...scannedBySource.desktop };
  const mergedCli = { ...(archiveV2.dailyMapBySource?.cli || {}), ...scannedBySource.cli };
  const mergedLegacyUnallocated = {};

  const allDateKeys = new Set([
    ...Object.keys(legacyDaily),
    ...Object.keys(mergedDesktop),
    ...Object.keys(mergedCli)
  ]);

  const dailyMapAll = {};
  for (const k of Array.from(allDateKeys).sort()) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(k)) continue;
    registerDate(k);
    const dRec = mergedDesktop[k] || { total: 0, input: 0, output: 0, cache: 0, steps: 0 };
    const cRec = mergedCli[k] || { total: 0, input: 0, output: 0, cache: 0, steps: 0 };
    const lRec = legacyDaily[k] || { total: 0, input: 0, output: 0, cache: 0, steps: 0 };

    const scannedSum = (dRec.total || 0) + (cRec.total || 0);
    let unallocatedDiff = Math.max(0, (lRec.total || 0) - scannedSum);

    if (unallocatedDiff > 0) {
      mergedLegacyUnallocated[k] = {
        total: unallocatedDiff,
        input: Math.max(0, (lRec.input || 0) - (dRec.input || 0) - (cRec.input || 0)),
        output: Math.max(0, (lRec.output || 0) - (dRec.output || 0) - (cRec.output || 0)),
        cache: Math.max(0, (lRec.cache || 0) - (dRec.cache || 0) - (cRec.cache || 0)),
        steps: Math.max(0, (lRec.steps || 0) - (dRec.steps || 0) - (cRec.steps || 0))
      };
    }

    const unRec = mergedLegacyUnallocated[k] || { total: 0, input: 0, output: 0, cache: 0, steps: 0 };
    dailyMapAll[k] = {
      total: (dRec.total || 0) + (cRec.total || 0) + (unRec.total || 0),
      input: (dRec.input || 0) + (cRec.input || 0) + (unRec.input || 0),
      output: (dRec.output || 0) + (cRec.output || 0) + (unRec.output || 0),
      cache: (dRec.cache || 0) + (cRec.cache || 0) + (unRec.cache || 0),
      steps: (dRec.steps || 0) + (cRec.steps || 0) + (unRec.steps || 0)
    };
  }

  // 7. 计算各项聚合统计指标
  const now = new Date();
  const todayKey = formatLocalDateKey(now);
  const monthPrefix = todayKey.slice(0, 7);
  const yearPrefix = todayKey.slice(0, 4);
  if (!earliestDate) earliestDate = todayKey;

  let grandTotalTokens = 0, totalInputTokens = 0, totalOutputTokens = 0, totalCacheTokens = 0, totalSteps = 0;
  let todayTokens = 0, monthTokens = 0, yearTokens = 0;

  for (const [k, v] of Object.entries(dailyMapAll)) {
    if (!v) continue;
    grandTotalTokens += v.total || 0;
    totalInputTokens += v.input || 0;
    totalOutputTokens += v.output || 0;
    totalCacheTokens += v.cache || 0;
    totalSteps += v.steps || 0;
    if (k === todayKey) todayTokens += v.total || 0;
    if (k.startsWith(monthPrefix)) monthTokens += v.total || 0;
    if (k.startsWith(yearPrefix)) yearTokens += v.total || 0;
  }

  // 计算本期（本月自然月）分类汇总与步骤数
  let currentMonthInput = 0, currentMonthOutput = 0, currentMonthCache = 0, currentMonthSteps = 0;
  for (const [k, v] of Object.entries(dailyMapAll)) {
    if (k.startsWith(monthPrefix) && v) {
      currentMonthInput += v.input || 0;
      currentMonthOutput += v.output || 0;
      currentMonthCache += v.cache || 0;
      currentMonthSteps += v.steps || 0;
    }
  }

  const totalConversations = Math.max(
    legacyV1Archive.maxConversations || 0,
    transcriptJobs.length,
    desktopPbCount + cliPbCount
  );

  // 8. 自动识别套餐与用户自定义设置合并（实际读取优先于自定义优先于未知）
  let livePlanStatus = Object.prototype.hasOwnProperty.call(extraContext, 'livePlanStatus')
    ? extraContext.livePlanStatus
    : await fetchUserStatusFromHost(options);
  if (!livePlanStatus) {
    livePlanStatus = archiveV2.planStatus || parseUserPlanStatus(null);
  }

  const customSettingsAll = loadCustomPlanSettings(agDir);
  const currentAccountKey = livePlanStatus?.email || archiveV2.planStatus?.email || null;
  const currentCustom = resolveAccountCustomPlan(customSettingsAll, currentAccountKey);

  const effectivePlanStatus = resolveEffectivePlanStatus(livePlanStatus, currentCustom, {
    cachedLivePlan: archiveV2.planStatus,
    currentEmail: currentAccountKey
  });

  // 结合持久化逐请求账本与本次扫描调用：先与既有账本做双阶段 1-to-1 对齐与富化，再仅将未匹配的已计价扫描请求落盘
  const initialCallsMap = loadPricingLedger(agDir).calls || {};
  const matchedTranscriptReqs = new Set();
  const matchedLedgerKeys = new Set();
  const callEffectiveDate = new Map();
  const reqsByCallId = new Map();
  const reqsByStepKey = new Map();

  for (const r of recentRequests) {
    if (r.callId) {
      const rId = String(r.callId);
      let list = reqsByCallId.get(rId);
      if (!list) { list = []; reqsByCallId.set(rId, list); }
      list.push(r);
    }
    if (r.cascadeId && r.stepIndex !== null && r.stepIndex !== undefined) {
      const sKey = `${r.source || 'desktop'}:${String(r.cascadeId).toLowerCase()}#${r.stepIndex}`;
      let list = reqsByStepKey.get(sKey);
      if (!list) { list = []; reqsByStepKey.set(sKey, list); }
      list.push(r);
    }
  }

  // 统计每个 (source, cascadeId, stepIndex) 上的非合成账本调用数量，避免同步骤多条独立 responseId 错绑其它调用的用量
  const realLedgerCountByStepKey = new Map();
  for (const [ledgerKey, c] of Object.entries(initialCallsMap)) {
    if (!c || !c.cascadeId) continue;
    const cidKey = String(c.callId || ledgerKey);
    if (isStepFallbackCallId(ledgerKey, c.cascadeId) || isStepFallbackCallId(cidKey, c.cascadeId)) continue;
    const cSrc = c.source || 'desktop';
    const cCid = String(c.cascadeId).toLowerCase();
    for (const stIdx of extractCallStepNumbers(c, ledgerKey)) {
      const sKey = `${cSrc}:${cCid}#${stIdx}`;
      realLedgerCountByStepKey.set(sKey, (realLedgerCountByStepKey.get(sKey) || 0) + 1);
    }
  }

  const takeUnmatchedReq = (list, predicate = null) => {
    if (!list) return null;
    for (const item of list) {
      if (matchedTranscriptReqs.has(item)) continue;
      if (predicate && !predicate(item)) continue;
      matchedTranscriptReqs.add(item);
      return item;
    }
    return null;
  };

  // 严格规则：仅允许“合成键 <-> 真实 ID”（或合成键之间）通过 stepIndex / 用量指纹兜底关联，严禁两条不同真实 ID 跨绑
  const canFallbackLink = (ledgerKey, c, cidKey, reqItem) => {
    const cIsFallback = isStepFallbackCallId(ledgerKey, c.cascadeId) || isStepFallbackCallId(cidKey, c.cascadeId);
    const rId = String(reqItem.callId || '');
    const rIsFallback = !rId || isStepFallbackCallId(rId, reqItem.cascadeId);
    return cIsFallback || rIsFallback;
  };

  const ledgerEnrichmentCalls = [];
  const inMemoryEnrichments = new Map();

  const applyTranscriptMatch = (ledgerKey, c, cidKey, matched) => {
    const cIsFallback = isStepFallbackCallId(ledgerKey, c.cascadeId) || isStepFallbackCallId(cidKey, c.cascadeId);
    const mId = String(matched.callId || '');
    const mIsFallback = !mId || isStepFallbackCallId(mId, matched.cascadeId);
    const targetCallId = (cIsFallback && !mIsFallback) ? mId : cidKey;

    const uC = getCallTokenBreakdown(c);
    const merged = mergeSameCallRecords(c, matched, targetCallId, null, false, true);
    const uMerged = getCallTokenBreakdown(merged);

    const keyChanged = targetCallId !== ledgerKey;
    const modelEnriched = getCollectorModelRank(merged.model) > getCollectorModelRank(c.model);
    const usageEnriched = uMerged.tot > uC.tot || (uMerged.tot === uC.tot && uMerged.out > uC.out);
    const stepEnriched = (c.stepIndex === null || c.stepIndex === undefined) && merged.stepIndex !== null && merged.stepIndex !== undefined;
    const cascadeEnriched = !c.cascadeId && Boolean(merged.cascadeId);
    const dateEnriched = String(c.date || '') !== String(merged.date || '')
      || String(c.created_at || '') !== String(merged.created_at || '')
      || Boolean(c.dateIsProvisional) !== Boolean(merged.dateIsProvisional);
    const statusEnriched = String(c.status || '') !== String(merged.status || '');
    const pricingEnriched = Boolean(c.isPriced) !== Boolean(merged.isPriced) || Number(c.costUSD || 0) !== Number(merged.costUSD || 0);

    if (keyChanged || modelEnriched || usageEnriched || stepEnriched || cascadeEnriched || dateEnriched || statusEnriched || pricingEnriched) {
      ledgerEnrichmentCalls.push(merged);
      inMemoryEnrichments.set(ledgerKey, { targetCallId, merged });
    }
    const effectiveDateVal = merged.date || matched.date || c.date || null;
    matchedLedgerKeys.add(ledgerKey);
    callEffectiveDate.set(ledgerKey, effectiveDateVal);
    if (targetCallId !== ledgerKey) {
      matchedLedgerKeys.add(targetCallId);
      callEffectiveDate.set(targetCallId, effectiveDateVal);
    }
  };

  // Pass 1A: 优先在全量账本记录上完成精确 callId 对齐，避免同键记录被其它同步骤记录抢先消费
  const unmatchedAfterExactId = [];
  for (const [ledgerKey, c] of Object.entries(initialCallsMap)) {
    if (!c) continue;
    const cidKey = String(c.callId || ledgerKey);
    let matched = takeUnmatchedReq(reqsByCallId.get(cidKey));
    if (!matched && cidKey !== ledgerKey) {
      matched = takeUnmatchedReq(reqsByCallId.get(ledgerKey));
    }
    if (matched) {
      applyTranscriptMatch(ledgerKey, c, cidKey, matched);
    } else {
      unmatchedAfterExactId.push([ledgerKey, c]);
    }
  }

  // Pass 1B: 跨键 stepIndex 对齐（施加充分证据门禁：两条均含模型且用量不同的最终态调用绝不跨键误合并）
  const unmatchedLedgerPass2 = [];
  for (const [ledgerKey, c] of unmatchedAfterExactId) {
    const cidKey = String(c.callId || ledgerKey);
    let matched = null;
    if (c.cascadeId) {
      const cSrc = c.source || 'desktop';
      const cCid = String(c.cascadeId).toLowerCase();
      const candSteps = extractCallStepNumbers(c, ledgerKey);
      const uC = getCallTokenBreakdown(c);
      for (const stIdx of candSteps) {
        const sKey = `${cSrc}:${cCid}#${stIdx}`;
        const multiRealAtStep = (realLedgerCountByStepKey.get(sKey) || 0) > 1;
        if (multiRealAtStep && (uC.inp + uC.cap + uC.out) > 0) {
          matched = takeUnmatchedReq(reqsByStepKey.get(sKey), (item) => {
            if (!canFallbackLink(ledgerKey, c, cidKey, item)) return false;
            if (!areModelsCompatible(c.model, item.model)) return false;
            const uItem = getCallTokenBreakdown(item);
            return uItem.inp === uC.inp && uItem.cap === uC.cap && uItem.out === uC.out;
          });
        } else if (!multiRealAtStep) {
          const cIsFallback = isStepFallbackCallId(ledgerKey, c.cascadeId) || isStepFallbackCallId(cidKey, c.cascadeId);
          matched = takeUnmatchedReq(reqsByStepKey.get(sKey), (item) => {
            if (!canFallbackLink(ledgerKey, c, cidKey, item)) return false;
            const rId = String(item.callId || '');
            const rIsFallback = !rId || isStepFallbackCallId(rId, item.cascadeId);
            return (cIsFallback && !rIsFallback)
              ? isConfirmableSingleStepMatch(item, c)
              : isConfirmableSingleStepMatch(c, item);
          });
        }
        if (matched) break;
      }
    }
    if (matched) {
      applyTranscriptMatch(ledgerKey, c, cidKey, matched);
    } else {
      unmatchedLedgerPass2.push([ledgerKey, c]);
    }
  }

  // Pass 2: 兼容尚未记录 stepIndex 的历史账本条目，按同会话精确非零用量指纹 + 兼容模型双边唯一（1-to-1）匹配
  if (unmatchedLedgerPass2.length) {
    const reqsByUsageKey = new Map();
    for (const r of recentRequests) {
      if (matchedTranscriptReqs.has(r) || !r.cascadeId) continue;
      const uR = getCallTokenBreakdown(r);
      if (uR.inp + uR.cap + uR.out <= 0) continue;
      const uKey = `${r.source || 'desktop'}:${String(r.cascadeId).toLowerCase()}:${uR.inp}:${uR.cap}:${uR.out}`;
      let list = reqsByUsageKey.get(uKey);
      if (!list) { list = []; reqsByUsageKey.set(uKey, list); }
      list.push(r);
    }
    const ledgerCandsByUsageKey = new Map();
    for (const [ledgerKey, c] of unmatchedLedgerPass2) {
      if (!c.cascadeId) continue;
      if (c.stepIndex !== null && c.stepIndex !== undefined) continue;
      if (extractCallStepNumbers(c, ledgerKey).length > 0) continue;
      const uC = getCallTokenBreakdown(c);
      if (uC.inp + uC.cap + uC.out <= 0) continue;
      const uKey = `${c.source || 'desktop'}:${String(c.cascadeId).toLowerCase()}:${uC.inp}:${uC.cap}:${uC.out}`;
      let list = ledgerCandsByUsageKey.get(uKey);
      if (!list) { list = []; ledgerCandsByUsageKey.set(uKey, list); }
      list.push([ledgerKey, c, String(c.callId || ledgerKey)]);
    }
    for (const [uKey, ledgerGroup] of ledgerCandsByUsageKey.entries()) {
      const reqCandidates = (reqsByUsageKey.get(uKey) || []).filter(item => !matchedTranscriptReqs.has(item));
      if (!reqCandidates.length) continue;
      const reqToCompatibleLedgers = new Map();
      const ledgerToCompatibleReqs = new Map();
      for (const lEntry of ledgerGroup) {
        const [ledgerKey, c, cidKey] = lEntry;
        const compatReqs = reqCandidates.filter(
          item => canFallbackLink(ledgerKey, c, cidKey, item) && areModelsCompatible(c.model, item.model)
        );
        ledgerToCompatibleReqs.set(lEntry, compatReqs);
        for (const rItem of compatReqs) {
          let lList = reqToCompatibleLedgers.get(rItem);
          if (!lList) { lList = []; reqToCompatibleLedgers.set(rItem, lList); }
          lList.push(lEntry);
        }
      }
      for (const lEntry of ledgerGroup) {
        const compatReqs = ledgerToCompatibleReqs.get(lEntry) || [];
        if (compatReqs.length !== 1) continue;
        const targetReq = compatReqs[0];
        if ((reqToCompatibleLedgers.get(targetReq) || []).length !== 1) continue;
        if (matchedTranscriptReqs.has(targetReq)) continue;
        matchedTranscriptReqs.add(targetReq);
        const [ledgerKey, c, cidKey] = lEntry;
        applyTranscriptMatch(ledgerKey, c, cidKey, targetReq);
      }
    }
  }

  // 向账本写入既有记录的富化更新（补齐 model / 最新完整用量 / stepIndex）以及未匹配的已计价扫描调用
  const unmatchedPricedTranscriptReqs = recentRequests.filter(r => !matchedTranscriptReqs.has(r) && r.isPriced && r.callId);
  const ledgerUpdates = [...ledgerEnrichmentCalls, ...unmatchedPricedTranscriptReqs];
  if (ledgerUpdates.length) {
    recordModelCalls(ledgerUpdates, { agDir, trustTranscriptDate: true });
  }

  const effectiveCallsMap = { ...(loadPricingLedger(agDir).calls || {}) };
  for (const [origKey, { targetCallId, merged }] of inMemoryEnrichments.entries()) {
    if (effectiveCallsMap[targetCallId]) {
      effectiveCallsMap[targetCallId] = mergeSameCallRecords(effectiveCallsMap[targetCallId], merged, targetCallId, merged.stepIndex, false, true);
    } else if (effectiveCallsMap[origKey]) {
      if (targetCallId !== origKey) delete effectiveCallsMap[origKey];
      effectiveCallsMap[targetCallId] = merged;
    }
  }

  const finalRealKeysByStep = new Map();
  for (const [ledgerKey, c] of Object.entries(effectiveCallsMap)) {
    if (!c || !c.cascadeId) continue;
    if (isStepFallbackCallId(ledgerKey, c.cascadeId)) continue;
    const src = c.source || 'desktop';
    const cid = String(c.cascadeId).toLowerCase();
    for (const st of extractCallStepNumbers(c, ledgerKey)) {
      const sKey = `${src}:${cid}#${st}`;
      let list = finalRealKeysByStep.get(sKey);
      if (!list) { list = []; finalRealKeysByStep.set(sKey, list); }
      list.push(ledgerKey);
    }
  }
  for (const r of unmatchedPricedTranscriptReqs) {
    const rKey = String(r.callId);
    let persistedKey = effectiveCallsMap[rKey] ? rKey : null;
    if (!persistedKey && isStepFallbackCallId(rKey, r.cascadeId) && r.cascadeId && r.stepIndex !== null && r.stepIndex !== undefined) {
      const cands = (finalRealKeysByStep.get(`${r.source || 'desktop'}:${String(r.cascadeId).toLowerCase()}#${r.stepIndex}`) || [])
        .filter(k => effectiveCallsMap[k] && areModelsCompatible(effectiveCallsMap[k].model, r.model));
      if (cands.length === 1) {
        if (isConfirmableSingleStepMatch(effectiveCallsMap[cands[0]], r)) {
          persistedKey = cands[0];
        }
      } else if (cands.length > 1) {
        const uR = getCallTokenBreakdown(r);
        if (uR.inp + uR.cap + uR.out > 0) {
          const exact = cands.filter(k => {
            const uK = getCallTokenBreakdown(effectiveCallsMap[k]);
            return uK.inp === uR.inp && uK.cap === uR.cap && uK.out === uR.out;
          });
          if (exact.length === 1) persistedKey = exact[0];
        }
      }
    }
    if (!persistedKey && !isSyntheticCall(rKey, r)) {
      effectiveCallsMap[rKey] = r;
      persistedKey = rKey;
    }
    if (persistedKey) {
      matchedTranscriptReqs.add(r);
      matchedLedgerKeys.add(persistedKey);
      callEffectiveDate.set(persistedKey, r.date || effectiveCallsMap[persistedKey].date || null);
    }
  }

  const finalCallsEntries = Object.entries(effectiveCallsMap);
  const mergedCalls = finalCallsEntries.map(([, c]) => c);

  const resolveLedgerCallDate = (ledgerKey, c) => {
    const mapped = callEffectiveDate.get(ledgerKey);
    if (mapped) return String(mapped).slice(0, 10);
    const dInfo = extractNormalizedDateInfo(c);
    if (dInfo.date) return dInfo.date;
    return null;
  };

  // 按来源与日期汇总未匹配任何实时 transcript 的账本调用，用于抵扣 v2 / v1 历史归档中已被账本覆盖的份额
  const unmatchedLedgerBySourceDate = new Map();
  for (const [ledgerKey, c] of finalCallsEntries) {
    if (!c || matchedLedgerKeys.has(ledgerKey)) continue;
    const effDate = resolveLedgerCallDate(ledgerKey, c);
    if (!effDate || !/^\d{4}-\d{2}-\d{2}$/.test(effDate)) continue;
    const cSrc = c.source === 'cli' ? 'cli' : 'desktop';
    const cInp = Number(c.inputTokens ?? c.input_tokens ?? c.input ?? 0);
    const cCap = Number(c.cacheTokens ?? c.cacheReadTokens ?? c.cache_read_tokens ?? c.cached ?? 0);
    const cOut = Number(c.outputTokens ?? c.output_tokens ?? c.output ?? 0);
    const cTok = cInp + cCap + cOut;
    const mapKey = `${cSrc}:${effDate}`;
    const prev = unmatchedLedgerBySourceDate.get(mapKey) || { tokens: 0, steps: 0 };
    prev.tokens += cTok;
    prev.steps += 1;
    unmatchedLedgerBySourceDate.set(mapKey, prev);
  }

  let archDeskUncovSteps = 0, archDeskUncovTokens = 0;
  let archCliUncovSteps = 0, archCliUncovTokens = 0;
  let archMonthUncovSteps = 0, archMonthUncovTokens = 0;

  for (const k of Array.from(allDateKeys).sort()) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(k)) continue;

    const v2OnlyDeskTok = Math.max(0, (mergedDesktop[k]?.total || 0) - (scannedBySource.desktop[k]?.total || 0));
    const v2OnlyDeskSteps = Math.max(0, (mergedDesktop[k]?.steps || 0) - (scannedBySource.desktop[k]?.steps || 0));
    const covDesk = unmatchedLedgerBySourceDate.get(`desktop:${k}`) || { tokens: 0, steps: 0 };
    const v2UncovDeskTok = Math.max(0, v2OnlyDeskTok - covDesk.tokens);
    const v2UncovDeskSteps = v2UncovDeskTok > 0
      ? Math.max(1, v2OnlyDeskSteps - covDesk.steps)
      : Math.max(0, v2OnlyDeskSteps - covDesk.steps);
    const excessDeskTok = Math.max(0, covDesk.tokens - v2OnlyDeskTok);
    const excessDeskSteps = Math.max(0, covDesk.steps - v2OnlyDeskSteps);

    const v2OnlyCliTok = Math.max(0, (mergedCli[k]?.total || 0) - (scannedBySource.cli[k]?.total || 0));
    const v2OnlyCliSteps = Math.max(0, (mergedCli[k]?.steps || 0) - (scannedBySource.cli[k]?.steps || 0));
    const covCli = unmatchedLedgerBySourceDate.get(`cli:${k}`) || { tokens: 0, steps: 0 };
    const v2UncovCliTok = Math.max(0, v2OnlyCliTok - covCli.tokens);
    const v2UncovCliSteps = v2UncovCliTok > 0
      ? Math.max(1, v2OnlyCliSteps - covCli.steps)
      : Math.max(0, v2OnlyCliSteps - covCli.steps);
    const excessCliTok = Math.max(0, covCli.tokens - v2OnlyCliTok);
    const excessCliSteps = Math.max(0, covCli.steps - v2OnlyCliSteps);

    const rawV1Tok = mergedLegacyUnallocated[k]?.total || 0;
    const rawV1Steps = mergedLegacyUnallocated[k]?.steps || 0;
    const excessTok = excessDeskTok + excessCliTok;
    const excessSteps = excessDeskSteps + excessCliSteps;
    const v1UncovTok = Math.max(0, rawV1Tok - excessTok);
    const v1UncovSteps = v1UncovTok > 0
      ? Math.max(1, rawV1Steps - excessSteps)
      : Math.max(0, rawV1Steps - excessSteps);

    archDeskUncovTokens += v2UncovDeskTok + v1UncovTok;
    archDeskUncovSteps += v2UncovDeskSteps + v1UncovSteps;
    archCliUncovTokens += v2UncovCliTok;
    archCliUncovSteps += v2UncovCliSteps;
    if (k.startsWith(monthPrefix)) {
      archMonthUncovTokens += v2UncovDeskTok + v2UncovCliTok + v1UncovTok;
      archMonthUncovSteps += v2UncovDeskSteps + v2UncovCliSteps + v1UncovSteps;
    }
  }

  // 分来源与全量动态统计未被账本覆盖的剩余未计价请求与原因
  const unmatchedRecentUnpriced = recentRequests.filter(r => !matchedTranscriptReqs.has(r) && !r.isPriced);
  const desktopRecentUnpriced = unmatchedRecentUnpriced.filter(r => r.source === 'desktop');
  const cliRecentUnpriced = unmatchedRecentUnpriced.filter(r => r.source === 'cli');

  function aggregateUnpriced(items, extraCount = 0, extraTokens = 0) {
    const reasons = { missingModel: extraCount, unsupportedModel: 0, missingUsage: 0 };
    let tokens = extraTokens;
    for (const it of items) {
      tokens += (it.inputTokens + it.cacheTokens + it.outputTokens);
      if (!it.model) reasons.missingModel++;
      else if ((it.inputTokens + it.cacheTokens + it.outputTokens) === 0) reasons.missingUsage++;
      else reasons.unsupportedModel++;
    }
    return { count: items.length + extraCount, tokens, reasons };
  }

  const deskUnpriced = aggregateUnpriced(desktopRecentUnpriced, archDeskUncovSteps, archDeskUncovTokens);
  const cliUnpriced = aggregateUnpriced(cliRecentUnpriced, archCliUncovSteps, archCliUncovTokens);

  const totalUnpricedCount = deskUnpriced.count + cliUnpriced.count;
  const totalUnpricedTokens = deskUnpriced.tokens + cliUnpriced.tokens;
  const totalUnpricedReasons = {
    missingModel: deskUnpriced.reasons.missingModel + cliUnpriced.reasons.missingModel,
    unsupportedModel: deskUnpriced.reasons.unsupportedModel + cliUnpriced.reasons.unsupportedModel,
    missingUsage: deskUnpriced.reasons.missingUsage + cliUnpriced.reasons.missingUsage
  };

  const costEstimateAll = summarizeApiCost(mergedCalls, totalUnpricedCount, totalUnpricedReasons, totalUnpricedTokens);
  const costEstimateDesktop = summarizeApiCost(mergedCalls.filter(c => (c.source || 'desktop') === 'desktop'), deskUnpriced.count, deskUnpriced.reasons, deskUnpriced.tokens);
  const costEstimateCli = summarizeApiCost(mergedCalls.filter(c => c.source === 'cli'), cliUnpriced.count, cliUnpriced.reasons, cliUnpriced.tokens);

  // 本期 (本月自然月) 账本过滤与计价分析（仅追加未被账本覆盖的本月剩余步骤与 v2/v1 遗留差额）
  const currentMonthCalls = finalCallsEntries
    .filter(([ledgerKey, c]) => {
      if (!c) return false;
      const effDate = resolveLedgerCallDate(ledgerKey, c);
      return effDate && effDate.startsWith(monthPrefix);
    })
    .map(([, c]) => c);
  const currentMonthUnmatchedReqs = unmatchedRecentUnpriced.filter(r => r.date && String(r.date).startsWith(monthPrefix));
  const monthUnpriced = aggregateUnpriced(currentMonthUnmatchedReqs, archMonthUncovSteps, archMonthUncovTokens);
  const costEstimateCurrentMonth = summarizeApiCost(
    currentMonthCalls,
    monthUnpriced.count,
    monthUnpriced.reasons,
    monthUnpriced.tokens
  );

  // 9. 参考模型折算（官方标准价格表 2026-11-08）
  const referenceCostAll = calculateReferenceModelCost({
    inputTokens: totalInputTokens,
    outputTokens: totalOutputTokens,
    cacheTokens: totalCacheTokens,
    totalTokens: grandTotalTokens
  }, 'gemini-3.8-flash', {
    pricingDate: '2026-11-08',
    mode: 'all'
  });

  const referenceCostCurrentMonth = calculateReferenceModelCost({
    inputTokens: currentMonthInput,
    outputTokens: currentMonthOutput,
    cacheTokens: currentMonthCache,
    totalTokens: monthTokens
  }, 'gemini-3.8-flash', {
    pricingDate: '2026-11-08',
    mode: 'all'
  });

  const referenceCostHybrid = calculateReferenceModelCost({
    inputTokens: totalInputTokens,
    outputTokens: totalOutputTokens,
    cacheTokens: totalCacheTokens,
    totalTokens: grandTotalTokens
  }, 'gemini-3.8-flash', {
    pricingDate: '2026-11-09',
    mode: 'unpriced_only',
    knownUsage: {
      byCategory: costEstimateAll.byCategory,
      costUSD: costEstimateAll.pricedCostUSD
    }
  });

  const referenceCostCurrentMonthHybrid = calculateReferenceModelCost({
    inputTokens: currentMonthInput,
    outputTokens: currentMonthOutput,
    cacheTokens: currentMonthCache,
    totalTokens: monthTokens
  }, 'gemini-3.8-flash', {
    pricingDate: '2026-11-09',
    mode: 'unpriced_only',
    knownUsage: {
      byCategory: costEstimateCurrentMonth.byCategory,
      costUSD: costEstimateCurrentMonth.pricedCostUSD
    }
  });

  const costEstimate = costEstimateAll;

  const speedRecords = mergedCalls
    .filter(c => isValidSpeedSample(c))
    .map(c => ({
      callId: c.callId,
      model: c.model,
      modelExactId: c.modelExactId || resolveStableModelId(c, livePlanStatus?.cascadeModelConfigs || []) || null,
      modelLabel: c.modelLabel || c.model || null,
      effort: c.effort || null,
      inputTokens: c.inputTokens,
      cacheReadTokens: c.cacheReadTokens ?? c.cacheTokens ?? 0,
      outputTokens: c.outputTokens,
      ttftSec: c.ttftSec ?? null,
      streamingSec: c.streamingSec ?? null,
      durationSec: c.durationSec,
      tps: c.tps ?? null,
      origin: c.origin === 'speed-test' ? 'speed-test' : 'chat',
      status: c.status,
      isEstimated: Boolean(c.isEstimated),
      date: c.date || null,
      created_at: c.created_at || null,
      timestamp: getCallSortTimestamp(c) || null
    }));

  const compactModelConfigs = Array.isArray(livePlanStatus?.cascadeModelConfigs)
    ? livePlanStatus.cascadeModelConfigs.map(sanitizeCascadeModelConfig).filter(Boolean)
    : [];

  // 汇总最近 8 天各共享额度池真实消耗事件（供 5h / weekly 双周期剩余 Token 约数校准使用）
  // 统计口径：原始 inputTokens + cacheReadTokens + outputTokens 之和；同时计算全历史最小已知调用时间戳以判断周期起点覆盖完整性
  const quotaNowMs = Date.now();
  const quotaCutoffMs = quotaNowMs - 8 * 86400000;
  const quotaRecentCutoffMs = quotaNowMs - 86400000;
  const seenQuotaCallIds = new Set();
  const recentModelUsage = [];
  const olderQuotaBuckets = new Map();
  let allKnownCallsMinTs = null;
  const pushQuotaUsageCall = (call) => {
    if (!call || typeof call !== 'object') return;
    if (call.callId && seenQuotaCallIds.has(call.callId)) return;
    const rawTs = getCallSortTimestamp(call) ?? call.timestamp ?? (call.created_at ? new Date(call.created_at).getTime() : NaN);
    const ts = Number(rawTs);
    if (!Number.isFinite(ts) || ts <= 0 || ts > quotaNowMs + 60000) return;
    if (allKnownCallsMinTs === null || ts < allKnownCallsMinTs) {
      allKnownCallsMinTs = ts;
    }
    if (ts < quotaCutoffMs) return;
    const rawModel = call.modelExactId || extractModelString(call) || call.model || '';
    const poolKey = typeof getModelPoolKey === 'function' ? getModelPoolKey(rawModel, call.modelLabel || '') : 'unknown';
    const sharedGroupKey = typeof getSharedQuotaGroupKey === 'function' ? getSharedQuotaGroupKey(rawModel || poolKey) : 'unknown';
    if ((!poolKey || poolKey === 'unknown') && (!sharedGroupKey || sharedGroupKey === 'unknown')) return;
    const inp = Math.max(0, Number(call.inputTokens || 0));
    const cache = Math.max(0, Number(call.cacheTokens ?? call.cacheReadTokens ?? 0));
    const outp = Math.max(0, Number(call.outputTokens || 0));
    const sumParts = inp + cache + outp;
    const totalTokens = Number(call.totalTokens ?? sumParts);
    if (!Number.isFinite(totalTokens) || totalTokens <= 0) return;
    if (call.callId) seenQuotaCallIds.add(call.callId);
    if (ts >= quotaRecentCutoffMs) {
      recentModelUsage.push({
        id: call.callId || null,
        poolKey,
        sharedGroupKey,
        ts,
        inputTokens: inp,
        cacheTokens: cache,
        outputTokens: outp,
        totalTokens
      });
    } else {
      const bTs = Math.floor(ts / 900000) * 900000;
      const bKey = `${sharedGroupKey}:${poolKey}:${bTs}`;
      const existingB = olderQuotaBuckets.get(bKey);
      if (existingB) {
        existingB.inputTokens += inp;
        existingB.cacheTokens += cache;
        existingB.outputTokens += outp;
        existingB.totalTokens += totalTokens;
      } else {
        olderQuotaBuckets.set(bKey, {
          poolKey,
          sharedGroupKey,
          ts: bTs,
          inputTokens: inp,
          cacheTokens: cache,
          outputTokens: outp,
          totalTokens
        });
      }
    }
  };
  for (const c of mergedCalls) pushQuotaUsageCall(c);
  for (const c of recentRequests) pushQuotaUsageCall(c);
  for (const b of olderQuotaBuckets.values()) recentModelUsage.push(b);
  const quotaUsageCoverageStartMs = allKnownCallsMinTs !== null ? Math.max(quotaCutoffMs, allKnownCallsMinTs) : null;

  // 按项目统计与持久化登记：合并全部真实 transcript 调用 + 未被 transcript 覆盖的账本历史调用（零重复计算）
  const projectCalls = [];
  for (const r of recentRequests) {
    if (r && r.cascadeId) projectCalls.push(r);
  }
  for (const [ledgerKey, c] of finalCallsEntries) {
    if (!c || matchedLedgerKeys.has(ledgerKey) || !c.cascadeId) continue;
    const effDate = resolveLedgerCallDate(ledgerKey, c);
    if (!effDate || !/^\d{4}-\d{2}-\d{2}$/.test(effDate)) continue;
    const inp = Math.max(0, Number(c.inputTokens ?? c.input_tokens ?? c.input ?? 0) || 0);
    const cache = Math.max(0, Number(c.cacheTokens ?? c.cacheReadTokens ?? c.cache_read_tokens ?? c.cached ?? 0) || 0);
    const outp = Math.max(0, Number(c.outputTokens ?? c.output_tokens ?? c.output ?? 0) || 0);
    const tot = Number(c.totalTokens ?? (inp + cache + outp)) || 0;
    if (tot <= 0) continue;
    projectCalls.push({
      cascadeId: c.cascadeId,
      source: c.source === 'cli' ? 'cli' : 'desktop',
      date: effDate,
      inputTokens: inp,
      cacheTokens: cache,
      outputTokens: outp,
      totalTokens: tot,
      costUSD: Number(c.costUSD) || 0,
      created_at: c.created_at || null,
      timestamp: getCallSortTimestamp(c) || 0
    });
  }
  let projectUsage = null;
  try {
    const projectRegistryContext = Object.prototype.hasOwnProperty.call(extraContext, 'projectRegistryContext')
      ? extraContext.projectRegistryContext
      : await resolveProjectRegistryContextAsync(options);
    projectUsage = buildAndPersistProjectUsage({
      agDir,
      calls: projectCalls,
      projectRegistryContext,
      todayKey,
      homeDir: options.homeDir,
      persist: options.persistProjectRegistry !== false
    });
  } catch {
    projectUsage = null;
  }

  const prevAccountEmail = Object.prototype.hasOwnProperty.call(extraContext, 'prevAccountEmail')
    ? extraContext.prevAccountEmail
    : (collectTokenHistoryAsync._lastAccountEmail || null);
  const out = {
    schemaVersion: '0.8.5',
    version: '0.8.5',
    accountScopeKey: currentAccountKey ? buildAccountScopeKey(currentAccountKey) : null,
    isAccountSwitched: Boolean(
      currentAccountKey &&
      prevAccountEmail &&
      String(prevAccountEmail).toLowerCase() !== String(currentAccountKey).toLowerCase()
    ),
    updatedAt: `${todayKey} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`,
    firstUseDate: earliestDate,
    quotaUsageCoverageStartMs,
    quotaUsageAccounting: 'raw_input_cache_output',
    projectUsage,
    recentModelUsage,
    speedRecords,
    cascadeModelConfigs: compactModelConfigs,
    modelCapabilitiesById: livePlanStatus?.availableModelDetails || null,
    currentPeriod: {
      key: monthPrefix,
      label: `${monthPrefix} (自然月)`,
      isCurrentMonth: true
    },
    sources: {
      desktop: {
        conversationsCount: desktopPbCount,
        transcriptsCount: transcriptJobs.filter(j => j.source === 'desktop').length
      },
      cli: {
        dirExists: fs.existsSync(agCliDir),
        conversationsCount: cliPbCount,
        transcriptsCount: transcriptJobs.filter(j => j.source === 'cli').length
      }
    },
    planStatus: effectivePlanStatus,
    rawPlanStatus: livePlanStatus,
    customPlanSettings: currentCustom,
    uiPreferences: customSettingsAll.uiPreferences || {},
    costEstimate,
    costEstimateCurrentMonth,
    costEstimateBySource: {
      all: costEstimateAll,
      desktop: costEstimateDesktop,
      cli: costEstimateCli
    },
    referenceCost: {
      all: referenceCostAll,
      currentMonth: referenceCostCurrentMonth,
      hybrid: referenceCostHybrid,
      currentMonthHybrid: referenceCostCurrentMonthHybrid
    },
    summary: {
      grandTotalTokens,
      totalInputTokens,
      totalOutputTokens,
      totalCacheTokens,
      todayTokens,
      monthTokens,
      yearTokens,
      currentMonthInput,
      currentMonthOutput,
      currentMonthCache,
      totalSteps,
      totalConversations,
      firstUseDate: earliestDate,
      activeDaysCount: Object.keys(dailyMapAll).length,
      costEstimate,
      costEstimateCurrentMonth,
      referenceCost: {
        all: referenceCostAll,
        currentMonth: referenceCostCurrentMonth,
        hybrid: referenceCostHybrid,
        currentMonthHybrid: referenceCostCurrentMonthHybrid
      }
    },
    dailyMap: dailyMapAll,
    dailyMapBySource: {
      all: dailyMapAll,
      desktop: mergedDesktop,
      cli: mergedCli,
      legacyUnallocated: mergedLegacyUnallocated
    }
  };

  const archiveSig = `${agDir}|${earliestDate}|${totalConversations}|${grandTotalTokens}|${totalSteps}|${effectivePlanStatus?.tierKey || ''}|${effectivePlanStatus?.tierId || ''}|${effectivePlanStatus?.teamsTier || ''}|${effectivePlanStatus?.actualPricePaid ?? ''}|${effectivePlanStatus?.currency || ''}|${costEstimate?.pricedCostUSD ?? ''}`;
  const isStaleCheck = typeof extraContext.isStale === 'function' ? extraContext.isStale : null;
  if (isStaleCheck && isStaleCheck()) {
    return { out, archiveSig: null, accountKey: currentAccountKey || null, stale: true };
  }

  // 持久化保存到 v2 与 v1 归档（仅在数据变化或文件不存在时原子写入，减少高频磁盘 I/O）
  const prevArchiveSig = Object.prototype.hasOwnProperty.call(extraContext, 'prevArchiveSig')
    ? extraContext.prevArchiveSig
    : collectTokenHistoryAsync._lastArchiveSig;
  try {
    const shouldWriteArchive = options.agDir || archiveSig !== prevArchiveSig || !fs.existsSync(archivePathV2) || !fs.existsSync(archivePathV1);
    if (shouldWriteArchive) {
      const v2Payload = {
        version: '2.0.0',
        firstUseDate: earliestDate,
        updatedAt: out.updatedAt,
        maxConversations: totalConversations,
        planStatus: effectivePlanStatus,
        costEstimate,
        costEstimateCurrentMonth,
        referenceCost: out.referenceCost,
        dailyMapBySource: out.dailyMapBySource
      };
      safeWriteJsonSync(archivePathV2, v2Payload);

      // 同时写回 v1 格式以保持向下完全兼容
      const v1Payload = {
        firstUseDate: earliestDate,
        maxConversations: totalConversations,
        updatedAt: out.updatedAt,
        dailyMap: dailyMapAll
      };
      safeWriteJsonSync(archivePathV1, v1Payload);
    }
  } catch { }

  const resolvedAccountKey = currentAccountKey ? String(currentAccountKey) : null;
  out.accountKey = resolvedAccountKey;
  const { updatedAt: _collectedAt, ...visibleHistory } = out;
  out.revision = crypto
    .createHash('sha256')
    .update(String(resolvedAccountKey || '') + '|' + JSON.stringify(visibleHistory))
    .digest('hex');

  return {
    out,
    archiveSig,
    accountKey: resolvedAccountKey,
    stale: false
  };
}

/**
 * PR #90：/token-history 重复回包跳过判据
 */
function shouldSkipTokenHistoryRefresh({ force, knownRevision, revision, knownAccountKey, accountKey } = {}) {
  if (force === true) return false;
  if (typeof knownRevision !== 'string' || !knownRevision) return false;
  if (!revision || knownRevision !== revision) return false;
  if (typeof knownAccountKey === 'string' && knownAccountKey) {
    if (!accountKey) return false;
    if (knownAccountKey !== accountKey) return false;
  }
  return true;
}

async function getTokenHistoryResponse({ force = false, knownRevision, knownAccountKey } = {}) {
  const data = await collectTokenHistoryAsync({ force });
  const accountKey = data?.accountKey ? String(data.accountKey) : null;
  if (shouldSkipTokenHistoryRefresh({
    force,
    knownRevision,
    revision: data?.revision,
    knownAccountKey,
    accountKey
  })) {
    return { ok: true, unchanged: true, revision: data.revision, accountKey };
  }
  return { ok: true, data };
}

/**
 * 异步收集历史 Token 用量与成本汇总（优先后台 Worker 线程执行，避免阻塞宿主主进程事件循环）
 * @param {object} options
 */
async function collectTokenHistoryAsync(options = {}) {
  const scopeKey = getEffectiveScanScopeKey(options);
  if (!options.force && !options.agDir && cachedTokenHistory && cachedTokenHistoryScope === scopeKey && Date.now() - cachedTokenHistoryAt < 45000) {
    return cachedTokenHistory;
  }
  if (!options.force && !options.agDir && activeScanPromise && activeScanScope === scopeKey) {
    return activeScanPromise;
  }

  const thisScanSeq = ++currentScanSequence;
  const runner = (async () => {
    const [livePlanStatus, projectRegistryContext] = await Promise.all([
      fetchUserStatusFromHost(options),
      resolveProjectRegistryContextAsync(options).catch(() => null)
    ]);
    const prevAccountEmail = collectTokenHistoryAsync._lastAccountEmail || null;
    const prevArchiveSig = collectTokenHistoryAsync._lastArchiveSig || null;

    let result = null;
    if (canUseHistoryWorker(options)) {
      const workerResp = await runHistoryWorkerTask({
        options: cloneCollectorOptionsForWorker(options),
        livePlanStatus,
        projectRegistryContext,
        prevAccountEmail,
        prevArchiveSig
      }, 'collectTokenHistory', options);
      if (workerResp && workerResp._workerHandled && workerResp.result && workerResp.result.out) {
        result = workerResp.result;
      }
    }

    if (!result) {
      result = await collectTokenHistoryCoreAsync(options, {
        livePlanStatus,
        projectRegistryContext,
        prevAccountEmail,
        prevArchiveSig,
        isStale: () => !options.agDir && thisScanSeq !== currentScanSequence
      });
    }

    if (!options.agDir && thisScanSeq !== currentScanSequence) {
      return result.out;
    }
    if (result.archiveSig) {
      collectTokenHistoryAsync._lastArchiveSig = result.archiveSig;
    }
    if (!options.agDir) {
      if (result.accountKey) collectTokenHistoryAsync._lastAccountEmail = result.accountKey;
      cachedTokenHistory = result.out;
      cachedTokenHistoryScope = scopeKey;
      cachedTokenHistoryAt = Date.now();
    }
    return result.out;
  })();

  if (!options.agDir) {
    activeScanScope = scopeKey;
    const tracked = runner.finally(() => {
      if (activeScanPromise === tracked) {
        activeScanPromise = null;
        activeScanScope = '';
      }
    });
    activeScanPromise = tracked;
    return tracked;
  }
  return runner;
}

if (!isMainThread && workerData && workerData.agCollectorHistoryWorker && parentPort) {
  let workerMsgQueue = Promise.resolve();
  const handleWorkerMessage = async (msg) => {
    const { id, cmd, payload, env } = msg || {};
    const prevEnv = {};
    if (env && typeof env === 'object') {
      for (const [k, v] of Object.entries(env)) {
        prevEnv[k] = process.env[k];
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
    try {
      if (cmd === 'collectTokenHistory') {
        const opts = { ...(payload?.options || {}), _inWorker: true };
        const result = await collectTokenHistoryCoreAsync(opts, {
          livePlanStatus: payload?.livePlanStatus ?? null,
          projectRegistryContext: payload?.projectRegistryContext ?? null,
          prevAccountEmail: payload?.prevAccountEmail ?? null,
          prevArchiveSig: payload?.prevArchiveSig ?? null
        });
        parentPort.postMessage({ id, ok: true, result });
      } else if (cmd === 'recordModelCalls') {
        const opts = { ...(payload?.options || {}), _inWorker: true };
        const result = recordModelCalls(payload?.newCalls || [], opts);
        // createRecordResult 附带 valueOf 函数，跨 Worker 边界时须剥离函数属性避免 StructuredClone 抛 DataCloneError
        const plainResult = {
          ok: result ? result.ok !== false : false,
          changed: Boolean(result && result.changed),
          ...(result?.error ? { error: result.error } : {}),
          ...(result?.phase ? { phase: result.phase } : {}),
          ...(result?.code ? { code: result.code } : {})
        };
        parentPort.postMessage({ id, ok: true, result: plainResult });
      } else {
        throw new Error(`Unknown collector worker command: ${cmd}`);
      }
    } catch (err) {
      parentPort.postMessage({ id, ok: false, error: err?.message || String(err) });
    } finally {
      for (const [k, oldV] of Object.entries(prevEnv)) {
        if (oldV === undefined) delete process.env[k];
        else process.env[k] = oldV;
      }
    }
  };
  parentPort.on('message', (msg) => {
    workerMsgQueue = workerMsgQueue.then(() => handleWorkerMessage(msg)).catch(() => {});
  });
}

function collectTokenHistory(options = {}) {
  const scopeKey = getEffectiveScanScopeKey(options);
  // 同步封装：如果缓存可用直接返回，否则启动异步刷新并返回缓存或空壳
  if (!options.force && !options.agDir && cachedTokenHistory && cachedTokenHistoryScope === scopeKey && Date.now() - cachedTokenHistoryAt < 45000) {
    return cachedTokenHistory;
  }
  // 触发异步更新
  void collectTokenHistoryAsync(options);
  return (cachedTokenHistory && cachedTokenHistoryScope === scopeKey) ? cachedTokenHistory : {
    schemaVersion: '0.8.5',
    version: '0.8.5',
    loading: true,
    updatedAt: '',
    firstUseDate: null,
    planStatus: parseUserPlanStatus(null),
    costEstimate: { pricedCostUSD: 0, coveragePercent: 0, byModel: {} },
    summary: { grandTotalTokens: 0, todayTokens: 0, monthTokens: 0, yearTokens: 0, totalConversations: 0, activeDaysCount: 0 },
    quotaUsageCoverageStartMs: null,
    quotaUsageAccounting: 'raw_input_cache_output',
    projectUsage: null,
    recentModelUsage: [],
    dailyMap: {},
    dailyMapBySource: { all: {}, desktop: {}, cli: {} }
  };
}

// ============================================================================
// 一键启动 CLI 模式已抽离至 meter-cli-launcher.js，当前文件保持完全兼容导出
// ============================================================================

// ============================================================================
// 在线更新模块 (GitHub Releases 探测、SHA-256 校验与零依赖热安装)
// ============================================================================

const OFFICIAL_REPO = 'elviscjn-cjn/antigravity-context-viewer';
const OFFICIAL_RELEASES_API = `https://api.github.com/repos/${OFFICIAL_REPO}/releases`;
const OFFICIAL_RELEASES_WEB_BASE = `https://github.com/${OFFICIAL_REPO}/releases`;
const OFFICIAL_RELEASES_ATOM = `${OFFICIAL_RELEASES_WEB_BASE}.atom`;
const OFFICIAL_RELEASES_LATEST = `${OFFICIAL_RELEASES_WEB_BASE}/latest`;
const MAX_GITHUB_TEXT_BYTES = 4 * 1024 * 1024;
const MAX_GITHUB_STREAM_BYTES = 100 * 1024 * 1024;

let cachedUpdateCheck = null;
let cachedUpdateCheckAt = 0;
let isApplyingUpdate = false;

/**
 * 校验下载重定向地址是否属于受信任的 GitHub / 官方资产 CDN（支持相对路径按 baseUrl 解析）
 */
function isAllowedDownloadRedirectUrl(targetUrlStr, baseUrlStr = null) {
  try {
    if (!targetUrlStr || typeof targetUrlStr !== 'string') return false;
    const u = baseUrlStr ? new URL(targetUrlStr, baseUrlStr) : new URL(targetUrlStr);
    if (u.protocol !== 'https:') return false;
    if (u.username || u.password) return false;
    const host = u.hostname.toLowerCase();
    if (host === 'github.com' || host.endsWith('.github.com')) return true;
    if (host === 'objects.githubusercontent.com' || host.endsWith('.githubusercontent.com')) return true;
    if (host.endsWith('.amazonaws.com') && host.includes('github-production-release-asset')) return true;
    return false;
  } catch {
    return false;
  }
}

/**
 * 严格校验资产下载地址是否归属于官方仓库发布路径，禁止路径穿越与外站跳转
 */
function isOfficialAssetDownloadUrl(urlStr, filename, expectedTag = null) {
  if (!urlStr || typeof urlStr !== 'string') return false;
  if (urlStr.includes('\\') || urlStr.includes('..') || /%2e%2e|%2f|%5c/i.test(urlStr)) return false;
  try {
    const u = new URL(urlStr);
    if (u.protocol !== 'https:' || u.hostname !== 'github.com') return false;
    if (u.username || u.password || u.search || u.hash) return false;
    const expectedPrefix = `/${OFFICIAL_REPO}/releases/download/`;
    if (!u.pathname.startsWith(expectedPrefix)) return false;
    const rest = u.pathname.slice(expectedPrefix.length);
    const segments = rest.split('/');
    if (segments.length !== 2 || !segments[0] || !segments[1]) return false;
    if (segments.some(seg => seg === '.' || seg === '..' || seg.includes('..'))) return false;
    if (expectedTag && decodeURIComponent(segments[0]) !== expectedTag && segments[0] !== expectedTag) return false;
    if (filename && segments[1] !== filename) return false;
    return true;
  } catch {
    return false;
  }
}

/**
 * 区分 Node 与 Electron 运行环境，解析可用的 Node CLI 执行环境
 */
function resolveNodeRuntime() {
  const isElectron = Boolean(process.versions && process.versions.electron);
  if (isElectron) {
    return {
      runtime: process.execPath,
      args: [],
      env: Object.assign({}, process.env, { ELECTRON_RUN_AS_NODE: '1' }),
      isElectron: true
    };
  }
  const cleanEnv = Object.assign({}, process.env);
  delete cleanEnv.ELECTRON_RUN_AS_NODE;
  return {
    runtime: process.execPath || 'node',
    args: [],
    env: cleanEnv,
    isElectron: false
  };
}

/**
 * 通过 SOCKS5 (RFC 1928 / 1929) 建立到目标主机端口的 TCP 隧道（支持无认证及用户名密码认证）。
 * 握手失败或超时后立即销毁底层 socket 并抛出明确错误。
 */
function openSocks5Tunnel(proxyParsed, targetHost, targetPort, timeoutMs) {
  return new Promise((resolve, reject) => {
    const net = require('net');
    const socket = net.connect({ host: proxyParsed.hostname, port: proxyParsed.port });
    let settled = false;
    let stage = 'greeting';
    let recvBuf = Buffer.alloc(0);

    const timer = setTimeout(() => {
      fail(new Error(`SOCKS5 代理握手超时 (${proxyParsed.hostname}:${proxyParsed.port}, ${timeoutMs}ms)`));
    }, timeoutMs);

    function cleanupListeners() {
      clearTimeout(timer);
      socket.removeListener('connect', onConnect);
      socket.removeListener('data', onData);
      socket.removeListener('error', onError);
      socket.removeListener('close', onClose);
    }

    function fail(err) {
      if (settled) return;
      settled = true;
      cleanupListeners();
      try { socket.destroy(); } catch { }
      reject(err);
    }

    function succeed(leftover) {
      if (settled) return;
      settled = true;
      cleanupListeners();
      if (leftover && leftover.length > 0) {
        socket.unshift(leftover);
      }
      resolve(socket);
    }

    function sendConnectRequest() {
      stage = 'connect';
      const portBuf = Buffer.allocUnsafe(2);
      portBuf.writeUInt16BE(Number(targetPort) || 443, 0);
      let addrPart;
      if (net.isIPv4(targetHost)) {
        const octets = targetHost.split('.').map(n => Number(n));
        addrPart = Buffer.from([0x01, ...octets]);
      } else {
        const hostBuf = Buffer.from(String(targetHost), 'utf8');
        if (hostBuf.length === 0 || hostBuf.length > 255) {
          return fail(new Error(`SOCKS5 目标主机名长度非法: ${targetHost}`));
        }
        addrPart = Buffer.concat([Buffer.from([0x03, hostBuf.length]), hostBuf]);
      }
      const reqPacket = Buffer.concat([Buffer.from([0x05, 0x01, 0x00]), addrPart, portBuf]);
      socket.write(reqPacket);
    }

    function onConnect() {
      const hasAuth = Boolean(proxyParsed.username || proxyParsed.password);
      const greeting = hasAuth
        ? Buffer.from([0x05, 0x02, 0x00, 0x02])
        : Buffer.from([0x05, 0x01, 0x00]);
      socket.write(greeting);
    }

    function onData(chunk) {
      recvBuf = recvBuf.length ? Buffer.concat([recvBuf, chunk]) : chunk;
      while (!settled) {
        if (stage === 'greeting') {
          if (recvBuf.length < 2) return;
          const ver = recvBuf[0];
          const method = recvBuf[1];
          recvBuf = recvBuf.subarray(2);
          if (ver !== 0x05) {
            return fail(new Error(`SOCKS5 代理版本响应异常: 0x${ver.toString(16)}`));
          }
          if (method === 0x00) {
            sendConnectRequest();
            continue;
          }
          if (method === 0x02) {
            stage = 'auth';
            const uBuf = Buffer.from(decodeURIComponent(proxyParsed.username || ''), 'utf8');
            const pBuf = Buffer.from(decodeURIComponent(proxyParsed.password || ''), 'utf8');
            if (uBuf.length > 255 || pBuf.length > 255) {
              return fail(new Error('SOCKS5 认证用户名或密码过长'));
            }
            const authPacket = Buffer.concat([
              Buffer.from([0x01, uBuf.length]),
              uBuf,
              Buffer.from([pBuf.length]),
              pBuf
            ]);
            socket.write(authPacket);
            continue;
          }
          return fail(new Error(`SOCKS5 代理拒绝认证协商 (method=0x${method.toString(16)})`));
        }

        if (stage === 'auth') {
          if (recvBuf.length < 2) return;
          const authVer = recvBuf[0];
          const status = recvBuf[1];
          recvBuf = recvBuf.subarray(2);
          if (authVer !== 0x01 || status !== 0x00) {
            return fail(new Error(`SOCKS5 代理用户名密码认证失败 (status=${status})`));
          }
          sendConnectRequest();
          continue;
        }

        if (stage === 'connect') {
          if (recvBuf.length < 4) return;
          const ver = recvBuf[0];
          const rep = recvBuf[1];
          const atyp = recvBuf[3];
          if (ver !== 0x05) {
            return fail(new Error(`SOCKS5 响应版本异常: 0x${ver.toString(16)}`));
          }
          if (rep !== 0x00) {
            return fail(new Error(`SOCKS5 代理 CONNECT 失败 (reply=0x${rep.toString(16)})`));
          }
          let totalReplyLen = 0;
          if (atyp === 0x01) totalReplyLen = 4 + 4 + 2;
          else if (atyp === 0x04) totalReplyLen = 4 + 16 + 2;
          else if (atyp === 0x03) {
            if (recvBuf.length < 5) return;
            totalReplyLen = 4 + 1 + recvBuf[4] + 2;
          } else {
            return fail(new Error(`SOCKS5 响应地址类型未知: 0x${atyp.toString(16)}`));
          }
          if (recvBuf.length < totalReplyLen) return;
          const leftover = recvBuf.subarray(totalReplyLen);
          succeed(leftover);
          return;
        }
        return;
      }
    }

    function onError(err) {
      fail(new Error(`SOCKS5 代理连接失败: ${err?.message || String(err)}`));
    }
    function onClose() {
      fail(new Error('SOCKS5 代理连接在握手完成前意外关闭'));
    }

    socket.on('connect', onConnect);
    socket.on('data', onData);
    socket.on('error', onError);
    socket.on('close', onClose);
  });
}

/**
 * 通过 HTTP / HTTPS 代理 CONNECT 方法建立 TLS 隧道。
 * CONNECT 失败、返回非 200 或超时均直接 reject，不静默回落直连。
 */
function openHttpConnectTunnel(proxyParsed, targetHost, targetPort, timeoutMs, proxyTlsOpts = {}) {
  return new Promise((resolve, reject) => {
    const httpMod = proxyParsed.protocol === 'https:' ? https : require('http');
    let settled = false;
    const reqHeaders = {};
    if (proxyParsed.username || proxyParsed.password) {
      const cred = `${decodeURIComponent(proxyParsed.username || '')}:${decodeURIComponent(proxyParsed.password || '')}`;
      reqHeaders['Proxy-Authorization'] = `Basic ${Buffer.from(cred, 'utf8').toString('base64')}`;
    }
    const connectOpts = {
      host: proxyParsed.hostname,
      port: proxyParsed.port,
      method: 'CONNECT',
      path: `${targetHost}:${targetPort}`,
      headers: reqHeaders
    };
    if (proxyParsed.protocol === 'https:') {
      if (proxyTlsOpts.ca) connectOpts.ca = proxyTlsOpts.ca;
      if (typeof proxyTlsOpts.rejectUnauthorized === 'boolean') {
        connectOpts.rejectUnauthorized = proxyTlsOpts.rejectUnauthorized;
      }
    }

    const connectReq = httpMod.request(connectOpts);
    const finishErr = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    connectReq.on('connect', (res, socket) => {
      if (settled) {
        try { socket.destroy(); } catch { }
        return;
      }
      if (res.statusCode === 200) {
        settled = true;
        resolve(socket);
      } else {
        try { socket.destroy(); } catch { }
        finishErr(new Error(`HTTP 代理 CONNECT 失败: HTTP ${res.statusCode}`));
      }
    });
    connectReq.on('error', err => {
      finishErr(new Error(`HTTP 代理连接失败: ${err?.message || String(err)}`));
    });
    connectReq.setTimeout(timeoutMs, () => {
      try { connectReq.destroy(); } catch { }
      finishErr(new Error(`HTTP 代理 CONNECT 超时 (${timeoutMs}ms)`));
    });
    connectReq.end();
  });
}

function requestGithubUrl(rawUrl, options = {}) {
  return new Promise((resolve, reject) => {
    try {
      const timeoutMs = options.timeout || 8000;
      const redirectCount = options.redirectCount || 0;
      const parsedUrl = new URL(rawUrl);
      const isApiHost = parsedUrl.hostname.toLowerCase() === 'api.github.com';
      const maxBytes = Number.isFinite(options.maxBytes) && options.maxBytes > 0
        ? options.maxBytes
        : (options.streamTo ? MAX_GITHUB_STREAM_BYTES : MAX_GITHUB_TEXT_BYTES);

      // 认证信息仅允许发送至 api.github.com，绝不透传给网页、重定向目标或外部 CDN
      const rawHeaders = Object.assign({}, options.headers || {});
      for (const hKey of Object.keys(rawHeaders)) {
        if (!isApiHost && hKey.toLowerCase() === 'authorization') {
          delete rawHeaders[hKey];
        }
      }
      const headers = Object.assign({
        'User-Agent': 'AntigravityContextMeter/0.8.5',
        'Accept': isApiHost ? 'application/vnd.github.v3+json' : (options.accept || '*/*')
      }, rawHeaders);
      const token = options.token || process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
      if (isApiHost && token && !Object.keys(headers).some(k => k.toLowerCase() === 'authorization')) {
        headers.Authorization = `Bearer ${String(token).trim()}`;
      }

      let settledOuter = false;
      const finishResolve = val => {
        if (settledOuter) return;
        settledOuter = true;
        resolve(val);
      };
      const finishReject = err => {
        if (settledOuter) return;
        settledOuter = true;
        reject(err);
      };

      const proxyInfo = options.useProxy === false
        ? null
        : detectProxyConfig(options.proxyConfigOptions || {});

      if (proxyInfo && proxyInfo.enabled && proxyInfo.httpProxy && !matchesNoProxy(parsedUrl.hostname, proxyInfo.noProxy)) {
        const parsedProxy = parseAndValidateProxyUrl(proxyInfo.httpProxy);
        if (!parsedProxy.ok) {
          return finishReject(new Error(`代理配置无效: ${parsedProxy.error || '无法解析代理地址'}`));
        }
        const targetPort = Number(parsedUrl.port) || 443;
        const tunnelPromise = (parsedProxy.protocol === 'socks5:' || parsedProxy.protocol === 'socks5h:')
          ? openSocks5Tunnel(parsedProxy, parsedUrl.hostname, targetPort, timeoutMs)
          : openHttpConnectTunnel(parsedProxy, parsedUrl.hostname, targetPort, timeoutMs, {
              ca: options.proxyCa || options.ca,
              rejectUnauthorized: options.proxyRejectUnauthorized
            });
        // 代理已启用且未命中绕过规则时，隧道失败必须立即报错，绝不静默改走直连
        tunnelPromise.then(
          socket => doRequest(socket),
          err => finishReject(err)
        );
        return;
      }

      doRequest(null);

      function doRequest(tunnelSocket) {
        let tunnelConsumed = false;
        const releaseUnusedTunnel = () => {
          if (tunnelSocket && !tunnelConsumed && !tunnelSocket.destroyed) {
            try { tunnelSocket.destroy(); } catch { }
          }
        };
        const settleResolve = val => {
          releaseUnusedTunnel();
          finishResolve(val);
        };
        const settleReject = err => {
          releaseUnusedTunnel();
          finishReject(err);
        };
        const reqOpts = {
          hostname: parsedUrl.hostname,
          port: parsedUrl.port || 443,
          path: parsedUrl.pathname + parsedUrl.search,
          method: options.method || 'GET',
          headers
        };
        if (options.ca) reqOpts.ca = options.ca;
        if (typeof options.rejectUnauthorized === 'boolean') {
          reqOpts.rejectUnauthorized = options.rejectUnauthorized;
        }
        if (tunnelSocket) {
          const tls = require('tls');
          // Node https.request 在 agent:false 时会忽略 reqOpts.createConnection，必须绑定专属 Agent
          const tunnelAgent = new https.Agent({ keepAlive: false });
          tunnelAgent.createConnection = () => {
            tunnelConsumed = true;
            const tlsOpts = { socket: tunnelSocket, servername: parsedUrl.hostname };
            if (options.ca) tlsOpts.ca = options.ca;
            if (typeof options.rejectUnauthorized === 'boolean') {
              tlsOpts.rejectUnauthorized = options.rejectUnauthorized;
            }
            return tls.connect(tlsOpts);
          };
          reqOpts.agent = tunnelAgent;
        }

        const req = https.request(reqOpts, res => {
          if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
            const rawLocation = String(res.headers.location);
            let nextUrlStr = null;
            try {
              nextUrlStr = new URL(rawLocation, parsedUrl).toString();
            } catch {
              nextUrlStr = null;
            }
            res.resume();
            if (redirectCount >= 5) {
              if (options.streamTo) { try { options.streamTo.destroy(); } catch { } }
              return settleReject(new Error('GitHub 请求重定向次数过多 (>5)'));
            }
            const redirectOk = typeof options._isAllowedRedirectUrl === 'function'
              ? options._isAllowedRedirectUrl(nextUrlStr, parsedUrl.toString())
              : isAllowedDownloadRedirectUrl(nextUrlStr, parsedUrl.toString());
            if (!nextUrlStr || !redirectOk) {
              if (options.streamTo) { try { options.streamTo.destroy(); } catch { } }
              return settleReject(new Error(`下载重定向地址不受信任或协议不安全: ${rawLocation}`));
            }
            // 剥离旧 headers 与 Authorization，按新目标域名重新决定是否附带凭据与代理绕过
            const nextHeaders = Object.assign({}, options.headers || {});
            for (const hKey of Object.keys(nextHeaders)) {
              if (hKey.toLowerCase() === 'authorization') delete nextHeaders[hKey];
            }
            const nextOptions = Object.assign({}, options, {
              headers: nextHeaders,
              redirectCount: redirectCount + 1
            });
            releaseUnusedTunnel();
            return requestGithubUrl(nextUrlStr, nextOptions).then(finishResolve, finishReject);
          }
          if (res.statusCode !== 200) {
            if (options.streamTo) { try { options.streamTo.destroy(); } catch { } }
            let errBody = '';
            res.on('data', c => {
              if (errBody.length < 1024) errBody += c;
            });
            res.on('end', () => {
              const err = new Error(`GitHub HTTP ${res.statusCode}: ${errBody.slice(0, 150)}`);
              err.statusCode = res.statusCode;
              err.responseBody = errBody;
              settleReject(err);
            });
            return;
          }
          let totalBytes = 0;
          let abortedOrInvalid = false;
          const rawContentLen = !res.headers['content-encoding'] ? res.headers['content-length'] : null;
          const expectedContentLen = (rawContentLen != null && /^\d+$/.test(String(rawContentLen).trim()))
            ? Number(String(rawContentLen).trim())
            : null;

          const validateResponseComplete = () => {
            if (res.complete === false || res.aborted) {
              return new Error('响应流未完整结束，连接可能已提前中断');
            }
            if (expectedContentLen !== null && totalBytes !== expectedContentLen) {
              return new Error(`响应长度不完整 (期望 ${expectedContentLen} 字节，实际接收 ${totalBytes} 字节)`);
            }
            return null;
          };

          if (options.streamTo) {
            let resEnded = false;
            let streamFinished = false;
            const tryResolveStream = () => {
              if (abortedOrInvalid || !resEnded || !streamFinished) return;
              const integrityErr = validateResponseComplete();
              if (integrityErr) {
                abortedOrInvalid = true;
                try { options.streamTo.destroy(integrityErr); } catch { }
                return settleReject(integrityErr);
              }
              settleResolve();
            };

            res.on('data', chunk => {
              totalBytes += chunk.length;
              if (totalBytes > maxBytes && !abortedOrInvalid) {
                abortedOrInvalid = true;
                const err = new Error(`响应体超出大小限制 (>${maxBytes} 字节)`);
                err.code = 'RESPONSE_TOO_LARGE';
                if (typeof res.destroy === 'function') res.destroy(err);
                try { options.streamTo.destroy(err); } catch { }
                settleReject(err);
              }
            });
            res.on('aborted', () => {
              if (abortedOrInvalid) return;
              abortedOrInvalid = true;
              const err = new Error('下载响应流意外中断 (aborted)');
              try { options.streamTo.destroy(err); } catch { }
              settleReject(err);
            });
            res.on('end', () => {
              resEnded = true;
              tryResolveStream();
            });
            res.on('close', () => {
              if (!resEnded && !abortedOrInvalid && !res.complete) {
                abortedOrInvalid = true;
                const err = new Error('下载连接未完整结束即关闭');
                try { options.streamTo.destroy(err); } catch { }
                settleReject(err);
              }
            });
            res.on('error', err => {
              abortedOrInvalid = true;
              try { options.streamTo.destroy(err); } catch { }
              settleReject(err);
            });
            options.streamTo.on('finish', () => {
              streamFinished = true;
              tryResolveStream();
            });
            options.streamTo.on('error', err => {
              abortedOrInvalid = true;
              settleReject(err);
            });
            res.pipe(options.streamTo);
          } else {
            const chunks = [];
            res.on('data', chunk => {
              const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
              totalBytes += buf.length;
              if (totalBytes > maxBytes) {
                abortedOrInvalid = true;
                const err = new Error(`响应体超出大小限制 (>${maxBytes} 字节)`);
                err.code = 'RESPONSE_TOO_LARGE';
                if (typeof res.destroy === 'function') res.destroy(err);
                settleReject(err);
                return;
              }
              chunks.push(buf);
            });
            res.on('aborted', () => {
              if (abortedOrInvalid) return;
              abortedOrInvalid = true;
              settleReject(new Error('响应流意外中断 (aborted)'));
            });
            res.on('end', () => {
              if (abortedOrInvalid) return;
              const integrityErr = validateResponseComplete();
              if (integrityErr) {
                abortedOrInvalid = true;
                return settleReject(integrityErr);
              }
              const data = Buffer.concat(chunks).toString('utf8');
              if (options.resolveWithMeta) {
                settleResolve({ data, finalUrl: parsedUrl.toString(), statusCode: res.statusCode });
              } else {
                settleResolve(data);
              }
            });
            res.on('close', () => {
              if (!abortedOrInvalid && !res.complete) {
                abortedOrInvalid = true;
                settleReject(new Error('响应连接未完整结束即关闭'));
              }
            });
            res.on('error', err => {
              if (!abortedOrInvalid) settleReject(err);
            });
          }
        });

        req.setTimeout(timeoutMs, () => {
          if (options.streamTo) { try { options.streamTo.destroy(); } catch { } }
          req.destroy(new Error(`请求超时 (${timeoutMs}ms)`));
        });
        req.on('error', err => {
          if (options.streamTo) { try { options.streamTo.destroy(); } catch { } }
          settleReject(err);
        });
        if (options.body) req.write(options.body);
        req.end();
      }
    } catch (e) {
      reject(e);
    }
  });
}

function getInstalledMeterVersion(options = {}) {
  try {
    if (options && options.installedVersion) return String(options.installedVersion);
    const { getStateDir, findAsarPath } = require('./asar-engine');
    const stateDir = getStateDir();

    let targetAsar = null;
    try {
      targetAsar = options.asarPath || findAsarPath(options.customPath || null);
    } catch { }

    const candidatePaths = [
      options && options.installationJsonPath,
      path.join(stateDir, 'installation.json'),
      path.join(__dirname, 'installation.json')
    ].filter(Boolean);

    for (const p of candidatePaths) {
      if (fs.existsSync(p)) {
        const manifest = JSON.parse(fs.readFileSync(p, 'utf8'));
        if (manifest && manifest.meterVersion) {
          // 严格核对清单中记录的安装目标是否与当前宿主目标一致
          if (targetAsar && manifest.installed) {
            try {
              const manifestTarget = path.resolve(manifest.installed).toLowerCase();
              const currentTarget = path.resolve(targetAsar).toLowerCase();
              if (manifestTarget !== currentTarget) {
                continue; // 属于其他宿主路径的陈旧记录，严禁采信
              }
            } catch {
              continue;
            }
          }
          if (manifest.installed && !fs.existsSync(manifest.installed)) {
            continue; // 记录的物理文件已不存在，属于失效记录
          }
          return String(manifest.meterVersion);
        }
      }
    }
  } catch { }
  return null;
}

function decodeHtmlEntities(str) {
  return String(str || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/gi, ' ')
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number(dec);
      return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = Number.parseInt(hex, 16);
      return Number.isInteger(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&amp;/g, '&');
}

function stripHtmlToPlainText(rawHtml) {
  const decoded = decodeHtmlEntities(rawHtml);
  return decoded
    .replace(/<\s*br\s*\/?>/gi, '\n')
    .replace(/<\/\s*(?:p|div|li|h[1-6]|tr)\s*>/gi, '\n')
    .replace(/<\s*li[^>]*>/gi, '- ')
    .replace(/<[^>]+>/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function parseReleasesAtom(xmlText) {
  if (!xmlText || typeof xmlText !== 'string' || !/<feed\b/i.test(xmlText) || !/<entry\b/i.test(xmlText)) {
    throw new Error('releases.atom 响应结构异常，未能解析版本条目');
  }
  const releases = [];
  const entryRegex = /<entry\b[^>]*>([\s\S]*?)<\/entry>/gi;
  let match;
  while ((match = entryRegex.exec(xmlText)) !== null) {
    const entryXml = match[1];
    const linkMatch = entryXml.match(/<link\b[^>]*href=["']([^"']+)["'][^>]*>/i);
    const titleMatch = entryXml.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
    const idMatch = entryXml.match(/<id\b[^>]*>([\s\S]*?)<\/id>/i);
    const updatedMatch = entryXml.match(/<updated\b[^>]*>([\s\S]*?)<\/updated>/i);
    const contentMatch = entryXml.match(/<content\b[^>]*>([\s\S]*?)<\/content>/i);

    let tagName = '';
    let htmlUrl = '';
    if (linkMatch) {
      try {
        const u = new URL(decodeHtmlEntities(linkMatch[1]), 'https://github.com');
        const expectedPrefix = `/${OFFICIAL_REPO}/releases/tag/`;
        if (u.protocol === 'https:' && u.hostname === 'github.com' && u.pathname.startsWith(expectedPrefix)) {
          tagName = decodeURIComponent(u.pathname.slice(expectedPrefix.length).split('/')[0] || '').trim();
          htmlUrl = `${OFFICIAL_RELEASES_WEB_BASE}/tag/${encodeURIComponent(tagName)}`;
        }
      } catch { }
    }
    if (!tagName && idMatch) {
      const idText = decodeHtmlEntities(idMatch[1]).trim();
      const parts = idText.split('/');
      const cand = parts[parts.length - 1]?.trim();
      if (cand && /^v?\d+\.\d+\.\d+/.test(cand)) tagName = cand;
    }
    if (!tagName && titleMatch) {
      const titleText = decodeHtmlEntities(titleMatch[1]).trim();
      const verToken = titleText.match(/\bv?\d+\.\d+\.\d+\b/);
      if (verToken) tagName = verToken[0];
    }
    if (!tagName) continue;
    if (!htmlUrl) htmlUrl = `${OFFICIAL_RELEASES_WEB_BASE}/tag/${encodeURIComponent(tagName)}`;

    const title = titleMatch ? decodeHtmlEntities(titleMatch[1]).trim() : tagName;
    const body = contentMatch ? stripHtmlToPlainText(contentMatch[1]) : '';
    const publishedAt = updatedMatch ? decodeHtmlEntities(updatedMatch[1]).trim() : '';
    const isPre = /alpha|beta|rc|pre-?release|draft/i.test(tagName) || /pre-?release/i.test(title);
    releases.push({
      tag_name: tagName,
      name: title,
      html_url: htmlUrl,
      body,
      published_at: publishedAt,
      draft: false,
      prerelease: isPre,
      assets: []
    });
  }
  if (!releases.length) {
    throw new Error('releases.atom 未包含有效的官方版本条目');
  }
  return releases;
}

function parseLatestReleaseHtml(htmlText, finalUrl = '') {
  const candidates = [];
  if (finalUrl) candidates.push(String(finalUrl));
  if (htmlText && typeof htmlText === 'string') {
    const canonicalMatch = htmlText.match(/<link\b[^>]*rel=["']canonical["'][^>]*href=["']([^"']+)["']/i);
    if (canonicalMatch) candidates.push(decodeHtmlEntities(canonicalMatch[1]));
    const ogMatch = htmlText.match(/<meta\b[^>]*property=["']og:url["'][^>]*content=["']([^"']+)["']/i);
    if (ogMatch) candidates.push(decodeHtmlEntities(ogMatch[1]));
    const tagLinkRegex = new RegExp(`href=["'](?:https://github\\.com)?/${OFFICIAL_REPO}/releases/tag/([^"'?#\\s]+)["']`, 'i');
    const tagLinkMatch = htmlText.match(tagLinkRegex);
    if (tagLinkMatch) candidates.push(`https://github.com/${OFFICIAL_REPO}/releases/tag/${tagLinkMatch[1]}`);
  }
  const expectedPrefix = `/${OFFICIAL_REPO}/releases/tag/`;
  for (const cand of candidates) {
    try {
      const u = new URL(cand, 'https://github.com');
      if (u.protocol === 'https:' && u.hostname === 'github.com' && u.pathname.startsWith(expectedPrefix)) {
        const rawTag = u.pathname.slice(expectedPrefix.length).split('/')[0];
        const tagName = decodeURIComponent(rawTag || '').trim();
        if (tagName && !tagName.includes('..') && tagName !== 'latest') {
          return [{
            tag_name: tagName,
            name: tagName,
            html_url: `${OFFICIAL_RELEASES_WEB_BASE}/tag/${encodeURIComponent(tagName)}`,
            body: '',
            published_at: '',
            draft: false,
            prerelease: /alpha|beta|rc|pre-?release/i.test(tagName),
            assets: []
          }];
        }
      }
    } catch { }
  }
  throw new Error('releases/latest 页面结构异常，未能解析最新版本号');
}

function parseExpandedAssetsHtml(htmlText, tagName) {
  if (!htmlText || typeof htmlText !== 'string' || !tagName) {
    throw new Error('expanded_assets 响应为空或缺少版本标签');
  }
  const assets = [];
  const seen = new Set();
  const hrefRegex = /<a\b[^>]*\bhref=["']([^"']+)["'][^>]*>/gi;
  let match;
  while ((match = hrefRegex.exec(htmlText)) !== null) {
    const rawHref = decodeHtmlEntities(match[1]).trim();
    if (!rawHref) continue;
    let absUrl;
    try {
      absUrl = new URL(rawHref, 'https://github.com').toString();
    } catch {
      continue;
    }
    const u = new URL(absUrl);
    if (u.protocol !== 'https:' || u.hostname !== 'github.com') continue;
    const expectedPrefix = `/${OFFICIAL_REPO}/releases/download/`;
    if (!u.pathname.startsWith(expectedPrefix)) continue;
    const rest = u.pathname.slice(expectedPrefix.length);
    const segments = rest.split('/');
    if (segments.length !== 2) continue;
    const fileName = segments[1];
    if (!isOfficialAssetDownloadUrl(absUrl, fileName, tagName)) continue;
    if (seen.has(absUrl)) continue;
    seen.add(absUrl);
    assets.push({
      name: fileName,
      browser_download_url: absUrl
    });
  }
  return assets;
}

function shouldUseWebFallback(err, rawData) {
  if (err) {
    if (err.statusCode === 403 || err.statusCode === 429) return true;
    if (/403|429|rate limit|HTTP (?:403|429|5\d\d)|ENOTFOUND|ECONN|ETIMEDOUT|超时/i.test(String(err.message || ''))) {
      return true;
    }
    return true;
  }
  try {
    const parsed = typeof rawData === 'string' ? JSON.parse(rawData) : rawData;
    return !Array.isArray(parsed);
  } catch {
    return true;
  }
}

async function fetchOfficialReleasesWithFallback(options = {}) {
  const effectiveCurrentVersion = options.currentVersion || '0.8.5';
  const fetcher = options._requestGithubUrl || requestGithubUrl;
  const timeout = options.timeout || 8000;
  let primaryErr = null;
  let usedSource = 'api';
  let releasesList = null;

  try {
    const rawData = await fetcher(OFFICIAL_RELEASES_API, { timeout });
    const parsed = typeof rawData === 'string' ? JSON.parse(rawData) : rawData;
    if (Array.isArray(parsed)) {
      releasesList = parsed;
    } else {
      primaryErr = new Error(parsed?.message ? `GitHub API 返回异常: ${parsed.message}` : 'GitHub API 未返回版本列表');
    }
  } catch (err) {
    primaryErr = err;
  }

  if (!releasesList && shouldUseWebFallback(primaryErr)) {
    const fallbackErrors = [];
    try {
      const atomXml = await fetcher(OFFICIAL_RELEASES_ATOM, { timeout, accept: 'application/atom+xml, application/xml, text/xml, */*' });
      const atomText = typeof atomXml === 'object' && atomXml?.data ? atomXml.data : atomXml;
      releasesList = parseReleasesAtom(atomText);
      usedSource = 'atom';
    } catch (atomErr) {
      fallbackErrors.push(`releases.atom: ${atomErr.message}`);
    }

    if (!releasesList) {
      try {
        const latestRes = await fetcher(OFFICIAL_RELEASES_LATEST, {
          timeout,
          accept: 'text/html, */*',
          resolveWithMeta: true
        });
        const htmlBody = typeof latestRes === 'object' && latestRes !== null ? (latestRes.data || '') : latestRes;
        const finalUrl = typeof latestRes === 'object' && latestRes !== null ? (latestRes.finalUrl || '') : '';
        releasesList = parseLatestReleaseHtml(htmlBody, finalUrl);
        usedSource = 'latest';
      } catch (latestErr) {
        fallbackErrors.push(`releases/latest: ${latestErr.message}`);
      }
    }

    if (!releasesList) {
      const primaryMsg = primaryErr ? primaryErr.message : 'GitHub REST API 不可用';
      throw new Error(`${primaryMsg}（官方网页通道回退亦失败: ${fallbackErrors.join('; ')}；请前往发布页手动下载）`);
    }
  } else if (!releasesList) {
    throw primaryErr || new Error('未能获取有效的官方版本列表');
  }

  const valid = filterReleases(releasesList, effectiveCurrentVersion);
  return {
    releases: valid,
    source: usedSource,
    rawCount: Array.isArray(releasesList) ? releasesList.length : 0
  };
}

async function resolveAssetsForWebRelease(targetRelease, fetcher, timeout = 8000) {
  if (!targetRelease || !targetRelease.tagName) return targetRelease;
  if (Array.isArray(targetRelease.assets) && targetRelease.assets.length > 0) return targetRelease;
  const assetsUrl = `${OFFICIAL_RELEASES_WEB_BASE}/expanded_assets/${encodeURIComponent(targetRelease.tagName)}`;
  const rawHtml = await fetcher(assetsUrl, { timeout, accept: 'text/html, */*' });
  const htmlBody = typeof rawHtml === 'object' && rawHtml?.data ? rawHtml.data : rawHtml;
  const parsedAssets = parseExpandedAssetsHtml(htmlBody, targetRelease.tagName);
  if (!parsedAssets.length) {
    throw new Error(`发布页资产列表解析为空或结构异常 (${targetRelease.tagName})，请前往官方发布页手动下载`);
  }
  return Object.assign({}, targetRelease, { assets: parsedAssets });
}

async function checkUpdateAsync(options = {}) {
  const runtimeVersion = options.currentVersion || '0.8.5';
  const diskVersion = getInstalledMeterVersion(options);
  const effectiveCurrentVersion = (diskVersion && compareVersions(diskVersion, runtimeVersion) > 0)
    ? diskVersion
    : runtimeVersion;
  const installedVersion = diskVersion || runtimeVersion;

  const now = Date.now();
  const cacheTtl = 6 * 3600 * 1000;
  if (!options.force && cachedUpdateCheck && (now - cachedUpdateCheckAt < cacheTtl)) {
    // 若当前运行时版本与缓存中的运行时版本不一致（例如重启后运行版本对齐），缓存立即失效
    if (cachedUpdateCheck.currentVersion && cachedUpdateCheck.currentVersion !== runtimeVersion) {
      cachedUpdateCheck = null;
      cachedUpdateCheckAt = 0;
    } else if (cachedUpdateCheck.hasUpdate && cachedUpdateCheck.latestVersion) {
      // 若当前磁盘或生效版本已追平或超越缓存的最新发布版本，该缓存必须即刻失效
      if (compareVersions(effectiveCurrentVersion, cachedUpdateCheck.latestVersion) >= 0) {
        cachedUpdateCheck = null;
        cachedUpdateCheckAt = 0;
      } else {
        return cachedUpdateCheck;
      }
    } else {
      return cachedUpdateCheck;
    }
  }

  try {
    const fetcher = options._requestGithubUrl || requestGithubUrl;
    const { releases: valid, source } = await fetchOfficialReleasesWithFallback({
      currentVersion: effectiveCurrentVersion,
      _requestGithubUrl: fetcher,
      timeout: 8000
    });
    if (valid.length > 0) {
      let latest = valid[0];
      let assetsWarning = null;
      if (source !== 'api' && (!latest.assets || latest.assets.length === 0)) {
        try {
          latest = await resolveAssetsForWebRelease(latest, fetcher, 8000);
        } catch (assetErr) {
          assetsWarning = assetErr.message;
        }
      }
      const bodyLines = (latest.body || '').split(/\r?\n/).slice(0, 8).join('\n');
      cachedUpdateCheck = {
        ok: true,
        hasUpdate: true,
        currentVersion: runtimeVersion,
        installedVersion,
        latestVersion: latest.version,
        tagName: latest.tagName,
        releaseNotes: bodyLines,
        htmlUrl: latest.htmlUrl || `${OFFICIAL_RELEASES_WEB_BASE}/tag/${encodeURIComponent(latest.tagName)}`,
        publishedAt: latest.publishedAt,
        assets: latest.assets,
        source,
        ...(assetsWarning ? { assetsWarning } : {})
      };
      cachedUpdateCheckAt = now;
      return cachedUpdateCheck;
    }
    cachedUpdateCheck = {
      ok: true,
      hasUpdate: false,
      currentVersion: runtimeVersion,
      installedVersion,
      latestVersion: effectiveCurrentVersion,
      diskPendingRestart: compareVersions(installedVersion, runtimeVersion) > 0,
      source
    };
    cachedUpdateCheckAt = now;
    return cachedUpdateCheck;
  } catch (err) {
    return {
      ok: false,
      hasUpdate: false,
      currentVersion: runtimeVersion,
      installedVersion,
      htmlUrl: OFFICIAL_RELEASES_WEB_BASE,
      error: err.message
    };
  }
}

function safeCloseStream(stream) {
  return new Promise(resolve => {
    if (!stream || stream.destroyed || stream.closed) {
      return setImmediate(resolve);
    }
    let resolved = false;
    const done = () => {
      if (!resolved) {
        resolved = true;
        resolve();
      }
    };
    const timer = setTimeout(done, 1500);
    stream.once('close', () => { clearTimeout(timer); done(); });
    stream.once('error', () => { clearTimeout(timer); done(); });
    try {
      stream.destroy();
    } catch {
      clearTimeout(timer);
      done();
    }
  });
}

/**
 * 等待可写文件流完成刷盘与自动关闭，避免测试替身或自定义下载器提前返回导致读取竞态。
 * @param {import('fs').WriteStream} stream
 * @returns {Promise<void>}
 */
function waitWritableStreamClose(stream) {
  return new Promise((resolve, reject) => {
    if (!stream || stream.closed || stream.destroyed) {
      return resolve();
    }
    const onClose = () => {
      cleanup();
      resolve();
    };
    const onError = (err) => {
      cleanup();
      reject(err);
    };
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, 3000);
    function cleanup() {
      clearTimeout(timer);
      stream.removeListener('close', onClose);
      stream.removeListener('error', onError);
    }
    stream.once('close', onClose);
    stream.once('error', onError);
    if (stream.writableFinished && !stream.closed) {
      // writableFinished 为 true 时 autoClose 会紧接着 emit close
    }
  });
}

async function applyUpdateAsync(options = {}) {
  if (isApplyingUpdate) {
    return { ok: false, error: '更新任务正在执行中，请勿重复操作' };
  }
  isApplyingUpdate = true;

  const currentVersion = options.currentVersion || '0.8.5';
  let tmpDir = null;
  let checksumStream = null;
  let zipStream = null;

  try {
    // 渲染层仅传版本标识，不传递外部资产 URL 或下载地址
    const requestedVersion = typeof options === 'string'
      ? options
      : (options?.version || options?.release?.latestVersion || null);

    const fetcher = options._requestGithubUrl || requestGithubUrl;
    let releaseQuery;
    try {
      releaseQuery = await fetchOfficialReleasesWithFallback({
        currentVersion,
        _requestGithubUrl: fetcher,
        timeout: 10000
      });
    } catch (e) {
      return { ok: false, error: `查询官方发布信息失败: ${e.message}`, htmlUrl: OFFICIAL_RELEASES_WEB_BASE };
    }

    const validReleases = releaseQuery.releases;
    if (!validReleases || validReleases.length === 0) {
      return { ok: false, error: '未获取到可用的官方发布版本', htmlUrl: OFFICIAL_RELEASES_WEB_BASE };
    }

    let targetRelease = null;
    if (requestedVersion) {
      targetRelease = validReleases.find(r => r.version === requestedVersion || r.tagName === requestedVersion || r.tagName === `v${requestedVersion}`);
      if (!targetRelease) {
        return { ok: false, error: `未在官方仓库中找到版本 ${requestedVersion}`, htmlUrl: OFFICIAL_RELEASES_WEB_BASE };
      }
    } else {
      targetRelease = validReleases[0];
    }

    if (releaseQuery.source !== 'api' && (!targetRelease.assets || targetRelease.assets.length === 0)) {
      try {
        targetRelease = await resolveAssetsForWebRelease(targetRelease, fetcher, 10000);
      } catch (assetErr) {
        return {
          ok: false,
          error: assetErr.message,
          htmlUrl: targetRelease.htmlUrl || OFFICIAL_RELEASES_WEB_BASE
        };
      }
    }

    const effectivePlatform = options.platform || options._platform || process.platform;
    const effectiveArch = options.arch || options._arch || process.arch;
    const { packageAsset, checksumAsset, targetOs, targetArch } = findReleaseAsset(targetRelease.assets, effectivePlatform, effectiveArch);
    if (!packageAsset || !checksumAsset) {
      return {
        ok: false,
        error: '当前版本未提供对应系统架构资产或缺少 checksums.txt 校验文件，请前往发布页手动下载',
        htmlUrl: targetRelease.htmlUrl || `https://github.com/${OFFICIAL_REPO}/releases`
      };
    }

    // 严格验证资产文件名是否符合规范（对齐官方打包脚本，同时向下兼容带 v 前缀）
    if (checksumAsset.name !== 'checksums.txt') {
      return { ok: false, error: '校验资产文件名异常，拒绝安装', htmlUrl: targetRelease.htmlUrl };
    }
    const standardPackageName = `antigravity-context-viewer_${targetRelease.version}_${targetOs}_${targetArch}.zip`;
    const legacyPackageName = `antigravity-context-viewer_v${targetRelease.version}_${targetOs}_${targetArch}.zip`;
    if (packageAsset.name !== standardPackageName && packageAsset.name !== legacyPackageName) {
      return { ok: false, error: `安装包文件名 (${packageAsset.name}) 不符合官方命名规范 (${standardPackageName})，拒绝安装`, htmlUrl: targetRelease.htmlUrl };
    }

    // 严格验证下载地址的官方仓库归属
    if (!isOfficialAssetDownloadUrl(checksumAsset.browser_download_url, 'checksums.txt')) {
      return { ok: false, error: '校验文件下载地址不属于官方仓库，拒绝安装', htmlUrl: targetRelease.htmlUrl };
    }
    if (!isOfficialAssetDownloadUrl(packageAsset.browser_download_url, packageAsset.name)) {
      return { ok: false, error: '安装包下载地址不属于官方仓库，拒绝安装', htmlUrl: targetRelease.htmlUrl };
    }

    const crypto = require('crypto');
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-meter-update-'));
    const zipPath = path.join(tmpDir, packageAsset.name);
    const checksumPath = path.join(tmpDir, 'checksums.txt');
    const extractDir = path.join(tmpDir, 'extracted');

    checksumStream = fs.createWriteStream(checksumPath);
    checksumStream.on('error', () => { });
    await fetcher(checksumAsset.browser_download_url, { timeout: 15000, streamTo: checksumStream });
    await waitWritableStreamClose(checksumStream);

    zipStream = fs.createWriteStream(zipPath);
    zipStream.on('error', () => { });
    await fetcher(packageAsset.browser_download_url, { timeout: 60000, streamTo: zipStream });
    await waitWritableStreamClose(zipStream);

    const checksumContent = fs.readFileSync(checksumPath, 'utf8');
    const lines = checksumContent.split(/\r?\n/);
    let expectedSha = null;
    for (const line of lines) {
      const parts = line.trim().split(/\s+/);
      if (parts.length >= 2 && parts[1] === packageAsset.name) {
        const candSha = parts[0].toLowerCase();
        if (/^[0-9a-f]{64}$/.test(candSha)) {
          expectedSha = candSha;
        }
        break;
      }
    }
    if (!expectedSha) {
      return { ok: false, error: 'checksums.txt 中未找到合法的 64 位 SHA-256 校验记录，拒绝安装', htmlUrl: targetRelease.htmlUrl };
    }

    const fileBuf = fs.readFileSync(zipPath);
    const actualSha = crypto.createHash('sha256').update(fileBuf).digest('hex').toLowerCase();
    if (actualSha !== expectedSha) {
      return { ok: false, error: `SHA-256 校验失败 (期望: ${expectedSha}, 实际: ${actualSha})，拒绝安装`, htmlUrl: targetRelease.htmlUrl };
    }

    fs.mkdirSync(extractDir, { recursive: true });
    let extractRes;
    if (typeof options._extractZip === 'function') {
      try {
        extractRes = await options._extractZip(zipPath, extractDir);
        if (extractRes === undefined) extractRes = { status: 0 };
      } catch (err) {
        extractRes = { status: 1, error: err };
      }
    } else if (process.platform === 'win32') {
      extractRes = spawnSync('tar', ['-xf', zipPath, '-C', extractDir], { stdio: 'ignore', windowsHide: true });
    } else {
      extractRes = spawnSync('unzip', ['-q', zipPath, '-d', extractDir], { stdio: 'ignore' });
    }
    if (extractRes && extractRes.status !== 0) {
      return { ok: false, error: '解压更新安装包失败，终止安装', htmlUrl: targetRelease.htmlUrl };
    }

    const cliPath = path.join(extractDir, 'cli.js');
    if (!fs.existsSync(cliPath)) {
      return { ok: false, error: '解压包中缺少 cli.js 安装入口', htmlUrl: targetRelease.htmlUrl };
    }

    const runtimeResolver = options._resolveNodeRuntime || resolveNodeRuntime;
    const runtimeInfo = runtimeResolver();
    const subArgs = [...runtimeInfo.args, cliPath, 'install'];

    // 检查是否存在已记录的自定义安装路径，确保更新子进程继续更新原目标
    let recordedInstalledPath = options.targetPath || null;
    if (!recordedInstalledPath) {
      try {
        const { getStateDir } = require('./asar-engine');
        const stateDir = getStateDir();
        const candidatePaths = [
          path.join(stateDir, 'installation.json'),
          path.join(__dirname, 'installation.json')
        ];
        for (const p of candidatePaths) {
          if (fs.existsSync(p)) {
            const manifestData = JSON.parse(fs.readFileSync(p, 'utf8'));
            if (manifestData && manifestData.installed && typeof manifestData.installed === 'string') {
              recordedInstalledPath = manifestData.installed;
              break;
            }
          }
        }
      } catch { }
    }
    if (recordedInstalledPath && typeof recordedInstalledPath === 'string') {
      subArgs.push('--path', recordedInstalledPath);
    }

    const spawner = options._spawn || spawn;
    const execRes = await new Promise((resolve, reject) => {
      let child;
      let stdout = '';
      let stderr = '';
      let timedOut = false;
      const timeoutMs = options._timeoutMs || 45000;
      const timer = setTimeout(() => {
        timedOut = true;
        if (child) {
          try { child.kill('SIGKILL'); } catch { }
          const closeGraceTimer = setTimeout(() => {
            reject(new Error(`更新安装子进程执行超时 (${timeoutMs}ms)`));
          }, 3000);
          child.once('close', () => {
            clearTimeout(closeGraceTimer);
            reject(new Error(`更新安装子进程执行超时 (${timeoutMs}ms)`));
          });
        } else {
          reject(new Error(`更新安装子进程执行超时 (${timeoutMs}ms)`));
        }
      }, timeoutMs);

      try {
        child = spawner(runtimeInfo.runtime, subArgs, {
          cwd: extractDir,
          env: runtimeInfo.env,
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true
        });
      } catch (err) {
        clearTimeout(timer);
        return reject(err);
      }

      child.stdout?.on('data', d => { stdout += d.toString('utf8'); });
      child.stderr?.on('data', d => { stderr += d.toString('utf8'); });
      child.on('error', err => {
        clearTimeout(timer);
        reject(err);
      });
      child.on('close', (code, signal) => {
        clearTimeout(timer);
        if (timedOut) return;
        resolve({ code, signal, stdout, stderr });
      });
    });

    if (execRes.code !== 0) {
      const detail = (execRes.stderr || execRes.stdout || `退出码 ${execRes.code}`).trim();
      return { ok: false, error: `热安装执行失败: ${detail}` };
    }

    cachedUpdateCheck = null;
    cachedUpdateCheckAt = 0;

    const liveInjected = execRes.stdout.includes('已即时生效（无需重启）') || execRes.stdout.includes('"liveInjected": true');
    const finalInstalledVer = getInstalledMeterVersion(options) || targetRelease.version;
    return {
      ok: true,
      diskInstalled: true,
      liveInjected: Boolean(liveInjected),
      version: targetRelease.version,
      installedVersion: finalInstalledVer
    };
  } catch (err) {
    return { ok: false, error: `更新安装异常: ${err.message}` };
  } finally {
    isApplyingUpdate = false;
    try {
      if (checksumStream) await safeCloseStream(checksumStream);
      if (zipStream) await safeCloseStream(zipStream);
      if (tmpDir && fs.existsSync(tmpDir)) {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      }
    } catch { }
  }
}

async function launchCliSession(options = {}, ownerHwnd = 0) {
  const safeOpts = (options && typeof options === 'object') ? { ...options } : {};
  const isIsolatedTestRun = Boolean(
    process.env.NODE_TEST_CONTEXT
    || process.env.AG_METER_TEST_MODE === '1'
    || process.env.NODE_ENV === 'test'
    || (Array.isArray(process.execArgv) && process.execArgv.some(a => String(a).startsWith('--test')))
  );
  if (safeOpts.agDir || process.env.AG_DIR || !isIsolatedTestRun) {
    try {
      const settings = loadCustomPlanSettings(safeOpts.agDir);
      const uiPrefs = settings?.uiPreferences || {};
      if (!safeOpts.terminalApp && typeof uiPrefs.terminalApp === 'string' && uiPrefs.terminalApp.trim()) {
        safeOpts.terminalApp = uiPrefs.terminalApp.trim();
      }
      if (safeOpts.customTerminalPath === undefined && typeof uiPrefs.customTerminalPath === 'string' && uiPrefs.customTerminalPath.trim()) {
        safeOpts.customTerminalPath = uiPrefs.customTerminalPath.trim();
      }
      if (safeOpts.muxHost === undefined && typeof uiPrefs.cliMuxHost === 'string') {
        safeOpts.muxHost = uiPrefs.cliMuxHost.trim();
      }
      if (safeOpts.skipPermissions === undefined && typeof uiPrefs.cliSkipPermissions === 'boolean') {
        safeOpts.skipPermissions = uiPrefs.cliSkipPermissions;
      }
      if (safeOpts.model === undefined && safeOpts.noModel === undefined && uiPrefs.cliDefaultModel !== undefined) {
        const savedModel = String(uiPrefs.cliDefaultModel || '').trim();
        if (!savedModel || ['none', 'default', 'auto'].includes(savedModel.toLowerCase())) {
          safeOpts.model = '';
          safeOpts.noModel = true;
        } else {
          safeOpts.model = savedModel;
        }
      }
    } catch {}
  }
  return rawLaunchCliSession(safeOpts, ownerHwnd);
}

const TURN_STATS_CACHE_MAX = 8;
const turnStatsCache = new Map();
const turnStatsInFlight = new Map();
const STRICT_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isValidLocalLoopbackOrigin(origin) {
  try {
    const u = new URL(String(origin || ''));
    if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.hostname !== '127.0.0.1') return false;
    const p = Number(u.port);
    return Number.isInteger(p) && p >= 1 && p <= 65535;
  } catch {
    return false;
  }
}

function extractTurnUserHead(userInput) {
  if (!userInput || typeof userInput !== 'object') return '';
  const direct = String(userInput.userResponse || userInput.text || '').trim();
  if (direct) return direct.slice(0, 24);
  if (Array.isArray(userInput.items)) {
    const parts = [];
    for (const item of userInput.items) {
      if (typeof item === 'string') parts.push(item);
      else if (item && typeof item === 'object') {
        if (typeof item.text === 'string') parts.push(item.text);
        else if (typeof item.content === 'string') parts.push(item.content);
        else if (item.item && typeof item.item.value === 'string') parts.push(item.item.value);
      }
      if (parts.join('').length >= 24) break;
    }
    return parts.join('').trim().slice(0, 24);
  }
  return '';
}

function getTurnStepFingerprint(s) {
  if (!s || typeof s !== 'object') return 'none';
  const srcIdx = s.metadata?.sourceTrajectoryStepInfo?.stepIndex ?? '';
  const typ = String(s.type || '');
  const userHead = extractTurnUserHead(s.userInput);
  const created = String(s.metadata?.createdAt || '');
  return `${typ}:${srcIdx}:${userHead}:${created}`;
}

function getTurnGenAnchorId(row) {
  if (!row || typeof row !== 'object') return 'none';
  const u = row.chatModel?.usage || row.usage || {};
  const cid = String(u.responseId || u.response_id || row.response_id || row.responseId || u.messageId || row.messageId || row.callId || row.call_id || '');
  const firstIdx = Array.isArray(row.stepIndices) && row.stepIndices.length ? row.stepIndices[0] : (row.stepIndex ?? row.step_index ?? '');
  if (cid) return `${cid}:${firstIdx}`;
  const modelStr = String(row.chatModel?.modelDisplayName || row.chatModel?.model || row.model || '');
  const created = String(row.chatModel?.chatStartMetadata?.createdAt || row.createdAt || '');
  return `${modelStr}:${created}:${firstIdx}`;
}

function getTurnGenValueSig(row) {
  if (!row || typeof row !== 'object') return 'none';
  const u = row.chatModel?.usage || row.usage || {};
  const inTok = Number(u.inputTokens ?? row.inputTokens ?? row.input_tokens ?? 0);
  const outTok = Number(u.outputTokens ?? row.outputTokens ?? row.output_tokens ?? 0);
  const cachedTok = Number(u.cacheReadTokens ?? u.cachedTokens ?? row.cacheReadTokens ?? 0);
  const createTok = Number(u.cacheCreationInputTokens ?? row.cacheCreationInputTokens ?? 0);
  const dur = String(row.chatModel?.streamingDuration ?? row.streamingDuration ?? row.duration ?? '');
  return `${inTok}:${outTok}:${cachedTok}:${createTok}:${dur}`;
}

function getTurnGenFingerprint(row) {
  if (!row || typeof row !== 'object') return 'none';
  return `${getTurnGenAnchorId(row)}|${getTurnGenValueSig(row)}`;
}

function compactTurnStep(s) {
  if (!s || typeof s !== 'object') return null;
  const srcIdx = s.metadata?.sourceTrajectoryStepInfo?.stepIndex;
  const createdAt = s.metadata?.createdAt;
  const plannerCfg = s.userInput?.userConfig?.plannerConfig || s.userInput?.lastUserConfig?.plannerConfig || null;
  const out = { type: s.type || '' };
  if (srcIdx !== undefined || createdAt !== undefined) {
    out.metadata = {
      ...(srcIdx !== undefined ? { sourceTrajectoryStepInfo: { stepIndex: srcIdx } } : {}),
      ...(createdAt !== undefined ? { createdAt } : {})
    };
  }
  if (s.checkpoint && typeof s.checkpoint === 'object') {
    out.checkpoint = {};
  }
  if (s.userInput && typeof s.userInput === 'object') {
    const uHead = String(s.userInput.userResponse || s.userInput.text || '').slice(0, 32);
    out.userInput = {
      ...(uHead ? { userResponse: uHead } : {}),
      ...(plannerCfg && typeof plannerCfg === 'object' ? {
        userConfig: {
          plannerConfig: {
            ...(plannerCfg.planModel ? { planModel: plannerCfg.planModel } : {}),
            ...(plannerCfg.planExecuteConfig?.executionModel ? {
              planExecuteConfig: { executionModel: plannerCfg.planExecuteConfig.executionModel }
            } : {})
          }
        }
      } : {})
    };
  }
  return out;
}

function compactTurnGenRow(row) {
  if (!row || typeof row !== 'object') return row;
  const copy = { ...row };
  delete copy.messages;
  delete copy.promptSections;
  delete copy.systemPrompt;
  delete copy.tools;
  delete copy.responseText;
  if (copy.chatModel && typeof copy.chatModel === 'object') {
    const cm = { ...copy.chatModel };
    delete cm.messages;
    delete cm.promptSections;
    delete cm.systemPrompt;
    delete cm.tools;
    delete cm.responseText;
    copy.chatModel = cm;
  }
  return copy;
}

function buildStepPrefixSig(steps, count) {
  if (!Array.isArray(steps) || !Number.isInteger(count) || count <= 0 || count > steps.length) return '';
  return `${count}|${getTurnStepFingerprint(steps[0])}|${getTurnStepFingerprint(steps[count - 1])}`;
}

async function collectTurnStats(origin, id, options = {}) {
  if (!isValidLocalLoopbackOrigin(origin) || !STRICT_UUID_RE.test(String(id || ''))) {
    throw new Error('无效本机会话');
  }
  const cacheKey = `${origin}/${id}`;
  const cacheTtlMs = (typeof options.cacheTtlMs === 'number' && Number.isFinite(options.cacheTtlMs) && options.cacheTtlMs >= 0)
    ? options.cacheTtlMs
    : 4000;
  const cachedEarly = !options.force ? turnStatsCache.get(cacheKey) : null;
  if (cachedEarly && (Date.now() - cachedEarly.updatedAt) < cacheTtlMs) {
    setBoundedMap(turnStatsCache, cacheKey, cachedEarly, TURN_STATS_CACHE_MAX);
    if (options.knownRevision && cachedEarly.revision === options.knownRevision) {
      return { ok: true, id, unchanged: true, revision: cachedEarly.revision };
    }
    return { ok: true, id, unchanged: false, revision: cachedEarly.revision, turns: cachedEarly.turns };
  }

  const inFlightKey = `${cacheKey}:${options.force ? 'f' : 'n'}`;
  const existingPromise = turnStatsInFlight.get(inFlightKey);
  if (existingPromise) {
    const sharedRes = await existingPromise;
    if (!options.force && options.knownRevision && sharedRes?.revision === options.knownRevision) {
      return { ok: true, id, unchanged: true, revision: sharedRes.revision };
    }
    return sharedRes;
  }

  const runCollect = async () => {
    const startedAt = Date.now();
    const TOTAL_BUDGET_MS = 15000;
    const MAX_STEP_PAGES = 50;
    const MAX_STEPS = 20000;
    const MAX_META_PAGES = 40;
    const maxMetaRows = 8000;

    let token = !options.force ? csrfTokenByOrigin.get(origin) : null;
    if (!token) {
      token = await resolveCollectCsrfToken(origin, null, options, () => false);
      csrfTokenByOrigin.set(origin, token);
    }
    const reqOpts = { maxBytes: options.maxResponseBytes, timeoutMs: options.requestTimeoutMs };
    const call = async (method, body) => {
      try {
        return await request(origin, method, body, token, null, reqOpts);
      } catch (err) {
        if (err && /HTTP 40[13]/.test(String(err.message || ''))) {
          csrfTokenByOrigin.delete(origin);
          token = await resolveCollectCsrfToken(origin, null, options, () => false);
          csrfTokenByOrigin.set(origin, token);
          return await request(origin, method, body, token, null, reqOpts);
        }
        throw err;
      }
    };

    const cached = !options.force ? turnStatsCache.get(cacheKey) : null;
    const cascadeConfigs = Array.isArray(cachedHostUserStatus?.cascadeModelConfigs)
      ? cachedHostUserStatus.cascadeModelConfigs
      : [];

    // O(1) 尾部增量探针：长会话未全量重拉前先验证末尾 step 与末尾 gen 是否连续，0~few KB 即完成校验与增量追加
    if (
      cached &&
      !cached.truncated &&
      cached.stepCount > 0 &&
      Array.isArray(cached.compactSteps) &&
      Array.isArray(cached.compactGeneratorRows) &&
      cached.totalGenCount === cached.compactGeneratorRows.length
    ) {
      try {
        const [probeStepRes, probeGenRes] = await Promise.all([
          call('GetCascadeTrajectorySteps', {
            cascadeId: id,
            stepOffset: cached.stepCount - 1,
            trajectoryVerbosity: 3
          }).catch(() => null),
          call('GetCascadeTrajectoryGeneratorMetadata', {
            cascadeId: id,
            generatorMetadataOffset: cached.totalGenCount > 0 ? (cached.totalGenCount - 1) : 0,
            includeMessages: false
          }).catch(() => null)
        ]);
        const probeSteps = Array.isArray(probeStepRes?.steps) ? probeStepRes.steps : null;
        const probeGens = Array.isArray(probeGenRes?.generatorMetadata) ? probeGenRes.generatorMetadata : null;
        const stepAnchorMatch = Boolean(
          probeSteps && probeSteps.length >= 1 && getTurnStepFingerprint(probeSteps[0]) === cached.tailStepFingerprint
        );
        const genAnchorIdMatch = cached.totalGenCount > 0
          ? Boolean(probeGens && probeGens.length >= 1 && getTurnGenAnchorId(probeGens[0]) === cached.tailGenAnchorId)
          : Boolean(probeGens !== null);

        if (stepAnchorMatch && genAnchorIdMatch) {
          const addedRawSteps = probeSteps.slice(1);
          const addedRawGens = cached.totalGenCount > 0 ? probeGens.slice(1) : (probeGens || []);
          const tailGenUpdated = cached.totalGenCount > 0 && probeGens.length >= 1
            && getTurnGenValueSig(probeGens[0]) !== cached.tailGenValueSig;
          if (!addedRawSteps.length && !addedRawGens.length && !tailGenUpdated) {
            cached.updatedAt = Date.now();
            setBoundedMap(turnStatsCache, cacheKey, cached, TURN_STATS_CACHE_MAX);
            return { ok: true, id, unchanged: false, revision: cached.revision, turns: cached.turns };
          }
          const nextCompactSteps = [...cached.compactSteps];
          for (const st of addedRawSteps) {
            if (nextCompactSteps.length >= MAX_STEPS) break;
            const cs = compactTurnStep(st);
            if (cs) nextCompactSteps.push(cs);
          }
          let stepCursor = cached.stepCount + addedRawSteps.length;
          let stepsTruncated = nextCompactSteps.length >= MAX_STEPS;
          if (addedRawSteps.length > 0 && !stepsTruncated) {
            let stepPages = 0;
            while (nextCompactSteps.length < MAX_STEPS && stepPages < MAX_STEP_PAGES && (Date.now() - startedAt) < TOTAL_BUDGET_MS) {
              stepPages++;
              const prevCursor = stepCursor;
              const page = await call('GetCascadeTrajectorySteps', {
                cascadeId: id,
                stepOffset: stepCursor,
                trajectoryVerbosity: 3
              });
              if (!Array.isArray(page?.steps) || !page.steps.length) break;
              for (const st of page.steps) {
                if (nextCompactSteps.length >= MAX_STEPS) { stepsTruncated = true; break; }
                const cs = compactTurnStep(st);
                if (cs) nextCompactSteps.push(cs);
              }
              stepCursor += page.steps.length;
              if (stepCursor <= prevCursor) break;
            }
            if (stepPages >= MAX_STEP_PAGES || (Date.now() - startedAt) >= TOTAL_BUDGET_MS) {
              stepsTruncated = true;
            }
          }

          let nextTotalGen = cached.totalGenCount + addedRawGens.length;
          const nextGeneratorRows = [...cached.compactGeneratorRows];
          if (tailGenUpdated && nextGeneratorRows.length > 0 && probeGens?.[0]) {
            nextGeneratorRows[nextGeneratorRows.length - 1] = compactTurnGenRow(probeGens[0]);
          }
          let lastGenRow = addedRawGens.length
            ? addedRawGens[addedRawGens.length - 1]
            : (tailGenUpdated && probeGens?.[0] ? probeGens[0] : null);
          for (const gr of addedRawGens) {
            nextGeneratorRows.push(compactTurnGenRow(gr));
          }
          let genTruncated = false;
          if (addedRawGens.length > 0) {
            let metaPages = 0;
            while (nextGeneratorRows.length < maxMetaRows && metaPages < MAX_META_PAGES && (Date.now() - startedAt) < TOTAL_BUDGET_MS) {
              metaPages++;
              const prevOffset = nextTotalGen;
              const metaPage = await call('GetCascadeTrajectoryGeneratorMetadata', {
                cascadeId: id,
                generatorMetadataOffset: nextTotalGen,
                includeMessages: false
              });
              const rows = Array.isArray(metaPage?.generatorMetadata) ? metaPage.generatorMetadata : [];
              if (!rows.length) break;
              nextTotalGen += rows.length;
              lastGenRow = rows[rows.length - 1];
              for (const gr of rows) {
                nextGeneratorRows.push(compactTurnGenRow(gr));
              }
              if (nextTotalGen <= prevOffset) break;
            }
            if (metaPages >= MAX_META_PAGES || (Date.now() - startedAt) >= TOTAL_BUDGET_MS) {
              genTruncated = true;
            }
          }
          if (nextGeneratorRows.length > maxMetaRows) {
            nextGeneratorRows.splice(0, nextGeneratorRows.length - maxMetaRows);
            genTruncated = true;
          }

          const tailGenRow = lastGenRow || nextGeneratorRows[nextGeneratorRows.length - 1] || null;
          const nextTailGenAnchorId = tailGenRow ? getTurnGenAnchorId(tailGenRow) : cached.tailGenAnchorId;
          const nextTailGenValueSig = tailGenRow ? getTurnGenValueSig(tailGenRow) : cached.tailGenValueSig;
          const nextTailGenFp = tailGenRow ? getTurnGenFingerprint(tailGenRow) : cached.tailGenFingerprint;
          const stepPrefixTailSig = buildStepPrefixSig(nextCompactSteps, nextCompactSteps.length);
          const nextRevision = `${id}:${nextCompactSteps.length}:${nextTotalGen}:${stepPrefixTailSig}:${nextTailGenValueSig}`;
          const nextTurns = buildTurnStats(nextCompactSteps, nextGeneratorRows, {
            cascadeId: id,
            cascadeModelConfigs: cascadeConfigs
          });
          setBoundedMap(turnStatsCache, cacheKey, {
            revision: nextRevision,
            stepCount: nextCompactSteps.length,
            totalGenCount: nextTotalGen,
            truncated: Boolean(stepsTruncated || genTruncated),
            tailStepFingerprint: nextCompactSteps.length ? getTurnStepFingerprint(nextCompactSteps[nextCompactSteps.length - 1]) : '',
            tailGenAnchorId: nextTailGenAnchorId,
            tailGenValueSig: nextTailGenValueSig,
            tailGenFingerprint: nextTailGenFp,
            compactSteps: nextCompactSteps,
            compactGeneratorRows: nextGeneratorRows,
            turns: nextTurns,
            updatedAt: Date.now()
          }, TURN_STATS_CACHE_MAX);
          return { ok: true, id, unchanged: false, revision: nextRevision, turns: nextTurns };
        }
      } catch {
        // 尾探针异常时安全回退全量路径
      }
    }

    const full = await call('GetCascadeTrajectory', { cascadeId: id, trajectoryVerbosity: 3 });
    const trajectory = full?.trajectory;
    if (!trajectory) {
      return { ok: true, id, unchanged: false, revision: `${id}:0:0`, turns: [] };
    }
    const compactSteps = [];
    for (const s of (Array.isArray(trajectory.steps) ? trajectory.steps : [])) {
      const cs = compactTurnStep(s);
      if (cs) compactSteps.push(cs);
    }
    const expectedSteps = Math.min(MAX_STEPS, Number(full.numTotalSteps ?? compactSteps.length) || 0);
    let stepPages = 0;
    let fullStepCursor = Array.isArray(trajectory.steps) ? trajectory.steps.length : compactSteps.length;
    while (compactSteps.length < expectedSteps && stepPages < MAX_STEP_PAGES && (Date.now() - startedAt) < TOTAL_BUDGET_MS) {
      stepPages++;
      const prevCursor = fullStepCursor;
      const page = await call('GetCascadeTrajectorySteps', { cascadeId: id, stepOffset: fullStepCursor, trajectoryVerbosity: 3 });
      if (!Array.isArray(page?.steps) || !page.steps.length) break;
      for (const s of page.steps) {
        if (compactSteps.length >= expectedSteps) break;
        const cs = compactTurnStep(s);
        if (cs) compactSteps.push(cs);
      }
      fullStepCursor += page.steps.length;
      if (fullStepCursor <= prevCursor) break;
    }

    const totalGen = Number(full.numTotalGeneratorMetadata ?? trajectory.generatorMetadata?.length ?? 0);
    let generatorRows = (Array.isArray(trajectory.generatorMetadata) ? trajectory.generatorMetadata : []).map(compactTurnGenRow);
    let tailGenRow = generatorRows.length ? generatorRows[generatorRows.length - 1] : null;
    let collectedTotalGen = generatorRows.length;
    let coldTruncated = compactSteps.length >= MAX_STEPS;
    if (totalGen > generatorRows.length) {
      const canReusePrefix = Boolean(
        cached &&
        !cached.truncated &&
        compactSteps.length >= cached.stepCount &&
        cached.compactSteps &&
        buildStepPrefixSig(compactSteps, cached.stepCount) === buildStepPrefixSig(cached.compactSteps, cached.stepCount) &&
        Array.isArray(cached.compactGeneratorRows) &&
        cached.compactGeneratorRows.length > 0 &&
        cached.totalGenCount === cached.compactGeneratorRows.length &&
        cached.compactGeneratorRows.length <= totalGen
      );
      const startOffset = canReusePrefix ? cached.compactGeneratorRows.length : 0;
      const collected = canReusePrefix ? [...cached.compactGeneratorRows] : generatorRows;
      let offset = canReusePrefix ? startOffset : generatorRows.length;
      if (!canReusePrefix && generatorRows.length === 0) offset = 0;
      let metaPages = 0;
      while (offset < totalGen && metaPages < MAX_META_PAGES && (Date.now() - startedAt) < TOTAL_BUDGET_MS) {
        metaPages++;
        const prevOffset = offset;
        const metaPage = await call('GetCascadeTrajectoryGeneratorMetadata', {
          cascadeId: id,
          generatorMetadataOffset: offset,
          includeMessages: false
        });
        const rows = Array.isArray(metaPage?.generatorMetadata) ? metaPage.generatorMetadata : [];
        if (!rows.length) break;
        tailGenRow = rows[rows.length - 1];
        for (const r of rows) {
          collected.push(compactTurnGenRow(r));
        }
        offset += rows.length;
        if (collected.length > maxMetaRows * 2) {
          collected.splice(0, collected.length - maxMetaRows);
          coldTruncated = true;
        }
        if (offset <= prevOffset) break;
      }
      if (offset < totalGen) coldTruncated = true;
      if (collected.length > maxMetaRows) {
        collected.splice(0, collected.length - maxMetaRows);
        coldTruncated = true;
      }
      generatorRows = collected;
      collectedTotalGen = offset;
    } else if (generatorRows.length > maxMetaRows) {
      generatorRows = generatorRows.slice(-maxMetaRows);
      coldTruncated = true;
    }

    const tailGenAnchorId = tailGenRow ? getTurnGenAnchorId(tailGenRow) : '';
    const tailGenValueSig = tailGenRow ? getTurnGenValueSig(tailGenRow) : '';
    const tailGenFp = tailGenRow ? getTurnGenFingerprint(tailGenRow) : '';
    const stepPrefixTailSig = buildStepPrefixSig(compactSteps, compactSteps.length);
    const revision = `${id}:${compactSteps.length}:${totalGen}:${stepPrefixTailSig}:${tailGenValueSig}`;

    if (cached && cached.revision === revision) {
      cached.updatedAt = Date.now();
      setBoundedMap(turnStatsCache, cacheKey, cached, TURN_STATS_CACHE_MAX);
      return { ok: true, id, unchanged: false, revision, turns: cached.turns };
    }

    const turns = buildTurnStats(compactSteps, generatorRows, {
      cascadeId: id,
      cascadeModelConfigs: cascadeConfigs
    });

    setBoundedMap(turnStatsCache, cacheKey, {
      revision,
      stepCount: compactSteps.length,
      totalGenCount: Math.max(collectedTotalGen, generatorRows.length),
      truncated: coldTruncated,
      tailStepFingerprint: compactSteps.length ? getTurnStepFingerprint(compactSteps[compactSteps.length - 1]) : '',
      tailGenAnchorId,
      tailGenValueSig,
      tailGenFingerprint: tailGenFp,
      compactSteps,
      compactGeneratorRows: generatorRows,
      turns,
      updatedAt: Date.now()
    }, TURN_STATS_CACHE_MAX);

    return { ok: true, id, unchanged: false, revision, turns };
  };

  const p = runCollect().finally(() => {
    if (turnStatsInFlight.get(inFlightKey) === p) {
      turnStatsInFlight.delete(inFlightKey);
    }
  });
  turnStatsInFlight.set(inFlightKey, p);
  const fullResult = await p;
  if (!options.force && options.knownRevision && fullResult?.revision === options.knownRevision) {
    return { ok: true, id, unchanged: true, revision: fullResult.revision };
  }
  return fullResult;
}

function getCollectorCacheStats() {
  return {
    filesCacheSize: filesCache.size,
    filesCacheMax: FILES_CACHE_MAX_ENTRIES,
    conversationsCacheSize: conversations.size,
    conversationsCacheMax: CONVERSATIONS_CACHE_MAX_ENTRIES,
    transcriptFileCacheSize: transcriptFileCache.size,
    transcriptFileCacheMax: TRANSCRIPT_FILE_CACHE_MAX_ENTRIES,
    coldTranscriptSummarySize: coldTranscriptSummaryCache.size,
    coldTranscriptSummaryMax: COLD_TRANSCRIPT_SUMMARY_MAX_ENTRIES,
    turnStatsCacheSize: turnStatsCache.size,
    turnStatsCacheMax: TURN_STATS_CACHE_MAX,
    historyWorkerAlive: Boolean(historyWorkerInstance),
    historyWorkerIdleMs: HISTORY_WORKER_IDLE_MS
  };
}

module.exports = {
  sanitizeCascadeModelConfig,
  parseAvailableModelsResponse,
  extractObservedModelInfoFromSteps,
  mergeModelCapabilitiesIntoConfigs,
  fetchUserStatusFromHost,
  fetchQuotaSnapshotFromHost,
  buildAccountScopeKey,
  resetQuotaHostCacheForTest,
  resolveOriginCsrfToken,
  MAX_LOCAL_RESPONSE_BYTES,
  collect,
  collectTurnStats,
  collectTokenHistory,
  collectTokenHistoryAsync,
  getTokenHistoryResponse,
  shouldSkipTokenHistoryRefresh,
  loadIncrementalTranscriptRecords,
  INLINE_IMAGE_DIMS_CACHE,
  inspectInlineImageMeta,
  MAX_LEDGER_REPAIR_BACKUPS,
  listLedgerRepairBackups,
  pruneLedgerRepairBackups,
  cleanupUpgradeLedgerBackups,
  scanFiles,
  pythonScan,
  resolvePython,
  isCompanionOrTempFile,
  formatLocalDateKey,
  recordModelCalls,
  recordModelCallsAsync,
  loadPricingLedger,
  savePricingLedger,
  getPricingLedgerPath,
  isSyntheticCall,
  quarantineSyntheticCalls,
  getCustomPlanPath,
  sanitizeAccountPlanEntry,
  loadCustomPlanSettings,
  saveCustomPlanSettings,
  saveCustomPlanSettingsDetailed,
  setCustomPlanForAccount,
  clearCustomPlanForAccount,
  resolveAccountCustomPlan,
  getPluginSettings,
  savePluginSettings,
  sanitizeContextPreferenceEntry,
  resolveCliExecutable,
  resolveCliWorkspace,
  buildCliProxyEnv,
  launchCliSession,
  detectAvailableTerminals,
  pickTerminalExecutableDialog,
  SUBSCRIPTION_ACQUISITION_PRESETS,
  checkUpdateAsync,
  applyUpdateAsync,
  parseReleasesAtom,
  parseLatestReleaseHtml,
  parseExpandedAssetsHtml,
  requestGithubUrl,
  isAllowedDownloadRedirectUrl,
  isOfficialAssetDownloadUrl,
  OFFICIAL_RELEASES_API,
  OFFICIAL_RELEASES_ATOM,
  OFFICIAL_RELEASES_LATEST,
  OFFICIAL_RELEASES_WEB_BASE,
  getCollectorCacheStats,
  resolveNodeRuntime,
  OFFICIAL_REPO
};
