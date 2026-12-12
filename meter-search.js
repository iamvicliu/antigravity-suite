'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const CONVERSATION_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9_-]{3,127}$/;
const SKIP_DIRS = new Set(['steps', 'tasks', 'scratch', 'media', 'artifacts', 'node_modules', '.git', '__pycache__']);

const MAX_QUERY_LEN = 200;
const MAX_RESULTS_LIMIT = 50;
const MAX_PER_CONVERSATION_LIMIT = 5;
const MAX_TRANSCRIPT_READ_BYTES = 4 * 1024 * 1024;
const MAX_SCAN_DIRS = 2000;
const MAX_CACHE_FILES = 32;
const MAX_CACHE_BYTES = 12 * 1024 * 1024;
const SEARCH_CACHE_IDLE_MS = 5 * 60 * 1000;
const MAX_SINGLE_FILE_CACHE_BYTES = 2 * 1024 * 1024;
const MAX_CONCURRENT_SEARCHES = 3;
const MAX_CODE_FENCE_BLOCKS = 20;
const MAX_CODE_FENCE_CHARS = 8000;

const transcriptParseCache = new Map();
let transcriptCacheBytes = 0;
let searchCacheIdleTimer = null;
let activeSearches = 0;

function scheduleSearchCacheIdleClear() {
  if (searchCacheIdleTimer) {
    clearTimeout(searchCacheIdleTimer);
    searchCacheIdleTimer = null;
  }
  searchCacheIdleTimer = setTimeout(() => {
    searchCacheIdleTimer = null;
    transcriptParseCache.clear();
    transcriptCacheBytes = 0;
  }, SEARCH_CACHE_IDLE_MS);
  if (typeof searchCacheIdleTimer.unref === 'function') searchCacheIdleTimer.unref();
}

function isValidConversationId(id) {
  return typeof id === 'string' && CONVERSATION_ID_RE.test(id) && !id.includes('..');
}

function isLowSurrogate(code) {
  return code >= 0xDC00 && code <= 0xDFFF;
}

function isHighSurrogate(code) {
  return code >= 0xD800 && code <= 0xDBFF;
}

function safeSliceSurrogates(str, rawStart = 0, rawEnd = undefined) {
  const s = typeof str === 'string' ? str : String(str || '');
  const len = s.length;
  let start = Math.max(0, Math.min(len, Math.floor(Number(rawStart) || 0)));
  let end = rawEnd === undefined ? len : Math.max(start, Math.min(len, Math.floor(Number(rawEnd) || 0)));
  if (start > 0 && start < len && isLowSurrogate(s.charCodeAt(start)) && isHighSurrogate(s.charCodeAt(start - 1))) {
    start += 1;
  }
  if (end > start && end < len && isHighSurrogate(s.charCodeAt(end - 1))) {
    end -= 1;
  }
  if (end < start) end = start;
  return {
    text: s.slice(start, end),
    start,
    end
  };
}

function stripTaggedBlocks(raw, tagName) {
  const input = String(raw || '');
  if (!input) return '';
  const openTag = `<${tagName.toLowerCase()}>`;
  const closeTag = `</${tagName.toLowerCase()}>`;
  const lower = input.toLowerCase();
  let cursor = 0;
  let out = '';
  while (cursor < input.length) {
    const start = lower.indexOf(openTag, cursor);
    if (start < 0) {
      out += input.slice(cursor);
      break;
    }
    out += input.slice(cursor, start);
    const bodyStart = start + openTag.length;
    const end = lower.indexOf(closeTag, bodyStart);
    if (end < 0) {
      out += input.slice(start);
      break;
    }
    cursor = end + closeTag.length;
  }
  return out;
}

function extractUserRequestText(rawContent) {
  const raw = typeof rawContent === 'string' ? rawContent : '';
  if (!raw) return '';
  const lower = raw.toLowerCase();
  const openTag = '<user_request>';
  const closeTag = '</user_request>';
  const openIdx = lower.indexOf(openTag);
  if (openIdx >= 0) {
    const bodyStart = openIdx + openTag.length;
    const closeIdx = lower.indexOf(closeTag, bodyStart);
    if (closeIdx >= 0) {
      return raw.slice(bodyStart, closeIdx).trim();
    }
  }
  let cleaned = stripTaggedBlocks(raw, 'ADDITIONAL_METADATA');
  cleaned = stripTaggedBlocks(cleaned, 'SYSTEM_MESSAGE');
  cleaned = stripTaggedBlocks(cleaned, 'CONTEXT_SUMMARY');
  return cleaned.trim();
}

function extractCodeFencesLinear(text) {
  const src = typeof text === 'string' ? text : '';
  if (!src || !src.includes('```')) return [];
  const lines = src.split(/\r?\n/);
  const blocks = [];
  let inFence = false;
  let buf = [];
  let bufChars = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trimStart();
    if (trimmed.startsWith('```')) {
      if (!inFence) {
        inFence = true;
        buf = [];
        bufChars = 0;
      } else {
        const joined = buf.join('\n').trim();
        if (joined) {
          blocks.push(joined.length > MAX_CODE_FENCE_CHARS ? safeSliceSurrogates(joined, 0, MAX_CODE_FENCE_CHARS).text : joined);
          if (blocks.length >= MAX_CODE_FENCE_BLOCKS) break;
        }
        inFence = false;
        buf = [];
        bufChars = 0;
      }
      continue;
    }
    if (inFence && bufChars < MAX_CODE_FENCE_CHARS) {
      buf.push(line);
      bufChars += line.length + 1;
    }
  }
  return blocks;
}

function stripCodeFencesLinear(text) {
  const src = typeof text === 'string' ? text : '';
  if (!src || !src.includes('```')) return src;
  const lines = src.split(/\r?\n/);
  const kept = [];
  let inFence = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line.trimStart().startsWith('```')) {
      inFence = !inFence;
      continue;
    }
    if (!inFence) kept.push(line);
  }
  return inFence ? src : kept.join('\n');
}

function parseCommandArg(value) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('"')) {
    try { return String(JSON.parse(trimmed)); } catch {}
  }
  return trimmed;
}

function normalizeTextForSearch(text) {
  return String(text || '')
    .replace(/\x1B\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/data:image\/[a-zA-Z0-9.+-]+;base64,[A-Za-z0-9+/=]{32,}/gi, '[图片]')
    .replace(/\s+/g, ' ')
    .trim();
}

function redactSensitiveText(text) {
  return String(text || '')
    .replace(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*/g, '[REDACTED]')
    .replace(/\bsk-[A-Za-z0-9_-]{16,}/g, '[REDACTED]')
    .replace(/\bgh[pousr]_[A-Za-z0-9]{20,}/g, '[REDACTED]')
    .replace(/\bAIza[0-9A-Za-z_-]{20,}/g, '[REDACTED]')
    .replace(/\b(Bearer)\s+[A-Za-z0-9._~+/=-]{12,}/gi, '$1 [REDACTED]')
    .replace(/\b(password|passwd|secret|api[_-]?key|access[_-]?token|refresh[_-]?token)\s*([:=])\s*['"]?[^\s'",;]{6,}['"]?/gi, '$1$2[REDACTED]');
}

function buildSearchSnippet(source, needleLower, maxChars = 200, redactSecrets = false) {
  const clean = normalizeTextForSearch(source);
  if (!clean) return null;
  const lower = clean.toLowerCase();
  const idx = lower.indexOf(needleLower);
  if (idx < 0) return null;
  const half = Math.max(24, Math.floor((maxChars - needleLower.length) / 2));
  let rawStart = Math.max(0, idx - half);
  let rawEnd = Math.min(clean.length, rawStart + maxChars);
  if (rawEnd - rawStart < maxChars && rawStart > 0) rawStart = Math.max(0, rawEnd - maxChars);
  const sliced = safeSliceSurrogates(clean, rawStart, rawEnd);
  const prefix = sliced.start > 0 ? '…' : '';
  const suffix = sliced.end < clean.length ? '…' : '';
  let body = sliced.text;
  let matchOffset = Math.max(0, idx - sliced.start);
  if (redactSecrets) {
    body = redactSensitiveText(body);
    const reIdx = body.toLowerCase().indexOf(needleLower);
    if (reIdx < 0) return null;
    matchOffset = reIdx;
  }
  const snippet = prefix + body + suffix;
  return {
    snippet,
    matchIndex: prefix.length + matchOffset,
    matchLength: needleLower.length
  };
}

function isWithinRealRoot(targetPath, realRoot) {
  try {
    const resolved = fs.realpathSync(targetPath);
    if (resolved === realRoot) return false;
    const prefix = realRoot.endsWith(path.sep) ? realRoot : realRoot + path.sep;
    return resolved.startsWith(prefix) ? resolved : false;
  } catch {
    return false;
  }
}

function readTranscriptContentBounded(filePath) {
  const oNoFollow = fs.constants.O_NOFOLLOW || 0;
  let fd;
  try {
    fd = fs.openSync(filePath, fs.constants.O_RDONLY | oNoFollow);
  } catch (err) {
    if (oNoFollow && (err?.code === 'EINVAL' || err?.code === 'ENOTSUP')) {
      fd = fs.openSync(filePath, fs.constants.O_RDONLY);
    } else {
      throw err;
    }
  }
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile() || st.size <= 0) return '';
    const length = Math.min(st.size, MAX_TRANSCRIPT_READ_BYTES);
    const offset = Math.max(0, st.size - length);
    const buf = Buffer.alloc(length);
    let totalRead = 0;
    while (totalRead < length) {
      const n = fs.readSync(fd, buf, totalRead, length - totalRead, offset + totalRead);
      if (n <= 0) break;
      totalRead += n;
    }
    const text = buf.toString('utf8', 0, totalRead);
    if (offset > 0) {
      const nl = text.indexOf('\n');
      return nl >= 0 ? text.slice(nl + 1) : text;
    }
    return text;
  } finally {
    try { fs.closeSync(fd); } catch {}
  }
}

function parseEntryTimeMs(entry, fallbackMs) {
  const raw = entry?.created_at || entry?.createdAt || entry?.timestamp;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw > 1e12 ? raw : raw * 1000;
  }
  if (typeof raw === 'string' && raw) {
    const ms = Date.parse(raw);
    if (Number.isFinite(ms)) return ms;
  }
  return fallbackMs;
}

function estimateParsedRecordBytes(record) {
  let chars = (record.inferredTitle || '').length + (record.sig || '').length;
  for (const e of record.entries) {
    chars += (e.text || '').length;
    for (const b of e.codeBlocks) chars += b.length;
    for (const c of e.commands) chars += c.length;
    chars += 64;
  }
  return chars * 2;
}

function setBoundedParseCache(filePath, record) {
  const existing = transcriptParseCache.get(filePath);
  if (existing) {
    transcriptCacheBytes = Math.max(0, transcriptCacheBytes - (existing.approxBytes || 0));
    transcriptParseCache.delete(filePath);
  }
  const approxBytes = estimateParsedRecordBytes(record);
  if (approxBytes > MAX_SINGLE_FILE_CACHE_BYTES) {
    return;
  }
  record.approxBytes = approxBytes;
  transcriptParseCache.set(filePath, record);
  transcriptCacheBytes += approxBytes;
  scheduleSearchCacheIdleClear();

  while (transcriptParseCache.size > MAX_CACHE_FILES || transcriptCacheBytes > MAX_CACHE_BYTES) {
    const oldestKey = transcriptParseCache.keys().next().value;
    if (!oldestKey) break;
    const oldVal = transcriptParseCache.get(oldestKey);
    transcriptCacheBytes = Math.max(0, transcriptCacheBytes - (oldVal?.approxBytes || 0));
    transcriptParseCache.delete(oldestKey);
  }
}

function extractEntriesFromTranscript(filePath, stat) {
  const sig = `${stat.ino || 0}:${stat.size}:${Math.round(stat.mtimeMs || 0)}`;
  const cached = transcriptParseCache.get(filePath);
  if (cached && cached.sig === sig) {
    transcriptParseCache.delete(filePath);
    transcriptParseCache.set(filePath, cached);
    return cached;
  }

  const rawText = readTranscriptContentBounded(filePath);
  const lines = rawText.split(/\r?\n/);
  const entries = [];
  let turnIndex = -1;
  let inferredTitle = '';

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    let obj;
    try { obj = JSON.parse(line); } catch { continue; }
    if (!obj || typeof obj !== 'object') continue;

    const rawStep = obj.step_index ?? obj.stepIndex;
    const stepIndex = Number.isInteger(Number(rawStep)) && Number(rawStep) >= 0 ? Number(rawStep) : null;
    const timestampMs = parseEntryTimeMs(obj, Math.round(stat.mtimeMs || 0));
    const type = String(obj.type || '').toUpperCase();

    if (type === 'USER_INPUT') {
      turnIndex++;
      const prompt = extractUserRequestText(obj.content);
      if (!prompt || /^Error:\s*The stream was interrupted/i.test(prompt)) continue;
      if (!inferredTitle) {
        const cleanTitle = normalizeTextForSearch(stripCodeFencesLinear(prompt));
        inferredTitle = safeSliceSurrogates(cleanTitle, 0, 48).text;
      }
      const codeBlocks = extractCodeFencesLinear(prompt);
      entries.push({
        kind: 'prompt',
        text: prompt,
        codeBlocks,
        commands: [],
        stepIndex,
        turnIndex,
        timestampMs
      });
      continue;
    }

    if (type === 'PLANNER_RESPONSE') {
      const content = typeof obj.content === 'string' ? obj.content : '';
      const commands = [];
      if (Array.isArray(obj.tool_calls)) {
        for (const call of obj.tool_calls) {
          if (!call || typeof call !== 'object') continue;
          if (/run_command/i.test(String(call.name || ''))) {
            const cmd = parseCommandArg(call.args?.CommandLine || call.args?.command);
            if (cmd) commands.push(cmd);
          }
        }
      }
      const codeBlocks = content ? extractCodeFencesLinear(content) : [];
      if (!content && !commands.length) continue;
      entries.push({
        kind: 'response',
        text: content,
        codeBlocks,
        commands,
        stepIndex,
        turnIndex: Math.max(0, turnIndex),
        timestampMs
      });
      continue;
    }

    if (type === 'GENERIC') {
      const content = typeof obj.content === 'string' ? obj.content : '';
      if (!content) continue;
      const markerIdx = content.indexOf('Command output:');
      if (markerIdx >= 0) {
        const slicedBody = safeSliceSurrogates(content, markerIdx + 15, markerIdx + 4015).text.trim();
        if (slicedBody) {
          entries.push({
            kind: 'output',
            text: '',
            codeBlocks: [slicedBody],
            commands: [],
            stepIndex,
            turnIndex: Math.max(0, turnIndex),
            timestampMs
          });
        }
      }
    }
  }

  const record = { sig, entries, inferredTitle, approxBytes: 0 };
  setBoundedParseCache(filePath, record);
  return record;
}

function collectTranscriptCandidates(roots, filterConvId, allowedSet = null) {
  const found = [];
  const visitedRealDirs = new Set();
  let scannedDirs = 0;

  for (const rootDir of roots) {
    if (scannedDirs >= MAX_SCAN_DIRS) break;
    if (!rootDir || !fs.existsSync(rootDir)) continue;
    let realRoot;
    try {
      realRoot = fs.realpathSync(rootDir);
    } catch {
      continue;
    }
    let dirEntries = [];
    try {
      dirEntries = fs.readdirSync(realRoot, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of dirEntries) {
      if (scannedDirs >= MAX_SCAN_DIRS) break;
      if (!ent || ent.name.startsWith('.')) continue;
      if (SKIP_DIRS.has(ent.name)) continue;
      if (!isValidConversationId(ent.name)) continue;
      if (filterConvId && ent.name !== filterConvId) continue;
      if (allowedSet && !allowedSet.has(ent.name)) continue;
      scannedDirs++;

      const convPath = path.join(realRoot, ent.name);
      const realConv = isWithinRealRoot(convPath, realRoot);
      if (!realConv || visitedRealDirs.has(realConv)) continue;
      visitedRealDirs.add(realConv);

      let convStat;
      try { convStat = fs.statSync(realConv); } catch { continue; }
      if (!convStat.isDirectory()) continue;

      const relCandidates = [
        path.join('.system_generated', 'logs', 'transcript.jsonl'),
        path.join('.system_generated', 'logs', 'transcript_full.jsonl'),
        'transcript.jsonl'
      ];
      for (const rel of relCandidates) {
        const candidateFile = path.join(realConv, rel);
        const realFile = isWithinRealRoot(candidateFile, realConv);
        if (!realFile) continue;
        let st;
        try { st = fs.statSync(realFile); } catch { continue; }
        if (!st.isFile() || st.size <= 0) continue;
        found.push({
          conversationId: ent.name,
          filePath: realFile,
          stat: st,
          mtimeMs: st.mtimeMs || 0
        });
        break;
      }
    }
  }

  found.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return found;
}

function resolveBrainRoots(options = {}) {
  if (Array.isArray(options.brainDirs) && options.brainDirs.length) {
    return options.brainDirs.map(d => path.resolve(String(d)));
  }
  const home = os.homedir();
  const agDir = options.agDir
    ? path.resolve(String(options.agDir))
    : (process.env.AG_DIR ? path.resolve(process.env.AG_DIR) : path.join(home, '.gemini', 'antigravity'));
  if (options.includeCli === false) {
    return [path.join(agDir, 'brain')];
  }
  const agCliDir = options.agCliDir
    ? path.resolve(String(options.agCliDir))
    : (process.env.AG_CLI_DIR ? path.resolve(process.env.AG_CLI_DIR) : path.join(home, '.gemini', 'antigravity-cli'));
  return [path.join(agDir, 'brain'), path.join(agCliDir, 'brain')];
}

async function searchTranscripts(query, options = {}) {
  const rawQuery = typeof query === 'string' ? query.trim() : '';
  const scopeRaw = typeof options.scope === 'string' ? options.scope.trim().toLowerCase() : 'all';
  const scope = (scopeRaw === 'text' || scopeRaw === 'code') ? scopeRaw : 'all';

  if (!rawQuery || rawQuery.length > MAX_QUERY_LEN) {
    return {
      ok: true,
      query: rawQuery.slice(0, MAX_QUERY_LEN),
      scope,
      results: [],
      scannedConversations: 0,
      truncated: false
    };
  }

  const filterConvId = options.conversationId ? String(options.conversationId).trim() : '';
  if (filterConvId && !isValidConversationId(filterConvId)) {
    return {
      ok: false,
      error: '会话 ID 格式无效',
      query: rawQuery,
      scope,
      results: [],
      scannedConversations: 0,
      truncated: false
    };
  }

  if (activeSearches >= MAX_CONCURRENT_SEARCHES) {
    return {
      ok: false,
      busy: true,
      error: '检索繁忙，请稍后重试',
      query: rawQuery,
      scope,
      results: [],
      scannedConversations: 0,
      truncated: false
    };
  }

  activeSearches++;
  try {
    const limitRaw = Number(options.limit);
    const limit = Number.isFinite(limitRaw) && limitRaw > 0
      ? Math.min(MAX_RESULTS_LIMIT, Math.round(limitRaw))
      : 30;
    const maxPerConvRaw = Number(options.maxPerConversation);
    const maxPerConv = Number.isFinite(maxPerConvRaw) && maxPerConvRaw > 0
      ? Math.min(MAX_PER_CONVERSATION_LIMIT, Math.round(maxPerConvRaw))
      : 3;
    const timeoutMsRaw = Number(options.timeoutMs);
    const timeoutMs = Number.isFinite(timeoutMsRaw) && timeoutMsRaw > 0
      ? Math.min(15000, timeoutMsRaw)
      : 4500;

    const titleMap = options.titleMap && typeof options.titleMap === 'object' ? options.titleMap : {};
    const projectMap = options.projectMap && typeof options.projectMap === 'object' ? options.projectMap : {};
    const filterProjectId = options.projectId ? String(options.projectId).trim() : '';
    const allowedSet = options.allowedConversationIds instanceof Set
      ? options.allowedConversationIds
      : (Array.isArray(options.allowedConversationIds) ? new Set(options.allowedConversationIds.map(String)) : null);
    const includeCommandOutput = options.includeCommandOutput !== false;
    const redactSecrets = Boolean(options.redactSecrets);
    const needleLower = rawQuery.toLowerCase();
    const wantText = scope === 'all' || scope === 'text';
    const wantCode = scope === 'all' || scope === 'code';

    const roots = resolveBrainRoots(options);
    const files = collectTranscriptCandidates(roots, filterConvId, allowedSet);

    const startedAt = Date.now();
    const results = [];
    const projectFacetMap = new Map();
    let scannedConversations = 0;
    let truncated = false;

    for (let i = 0; i < files.length; i++) {
      if (Date.now() - startedAt > timeoutMs || results.length >= limit) {
        truncated = true;
        break;
      }
      if (i > 0 && i % 2 === 0) {
        await new Promise(resolve => setImmediate(resolve));
      }

      const fileMeta = files[i];
      const projInfo = Object.prototype.hasOwnProperty.call(projectMap, fileMeta.conversationId)
        ? projectMap[fileMeta.conversationId]
        : null;
      const convProjectId = String(projInfo?.projectId || '').trim();
      const convProjectName = String(projInfo?.projectName || '').trim();
      const convArchived = Boolean(projInfo?.archived);
      if (filterProjectId && !options.facetsAll && convProjectId !== filterProjectId) {
        continue;
      }
      let parsed;
      try {
        parsed = extractEntriesFromTranscript(fileMeta.filePath, fileMeta.stat);
      } catch {
        continue;
      }
      scannedConversations++;

      const hasCustomTitle = Object.prototype.hasOwnProperty.call(titleMap, fileMeta.conversationId);
      const customTitle = hasCustomTitle && typeof titleMap[fileMeta.conversationId] === 'string'
        ? titleMap[fileMeta.conversationId].trim()
        : '';
      const rawConvTitle = customTitle || parsed.inferredTitle || fileMeta.conversationId.slice(0, 8);
      const convTitle = redactSecrets ? redactSensitiveText(rawConvTitle) : rawConvTitle;
      const hits = [];

      for (let j = parsed.entries.length - 1; j >= 0; j--) {
        if (hits.length >= maxPerConv) break;
        const entry = parsed.entries[j];
        if (!includeCommandOutput && entry.kind === 'output') continue;
        let matched = null;
        let hitKind = entry.kind;

        if (wantCode) {
          if (includeCommandOutput) {
            for (let k = 0; k < entry.commands.length; k++) {
              if (entry.commands[k].toLowerCase().includes(needleLower)) {
                matched = buildSearchSnippet(entry.commands[k], needleLower, 200, redactSecrets);
                if (matched) {
                  hitKind = 'command';
                  break;
                }
              }
            }
          }
          if (!matched) {
            for (let k = 0; k < entry.codeBlocks.length; k++) {
              if (entry.codeBlocks[k].toLowerCase().includes(needleLower)) {
                matched = buildSearchSnippet(entry.codeBlocks[k], needleLower, 200, redactSecrets);
                if (matched) {
                  hitKind = entry.kind === 'output' ? 'output' : 'code';
                  break;
                }
              }
            }
          }
        }

        if (!matched && wantText && entry.text && entry.text.toLowerCase().includes(needleLower)) {
          matched = buildSearchSnippet(entry.text, needleLower, 200, redactSecrets);
          if (matched) hitKind = entry.kind;
        }

        if (!matched) continue;
        hits.push({
          conversationId: fileMeta.conversationId,
          title: convTitle,
          projectId: convProjectId,
          projectName: convProjectName,
          archived: convArchived,
          stepIndex: entry.stepIndex,
          turnIndex: entry.turnIndex,
          kind: hitKind,
          snippet: matched.snippet,
          matchIndex: matched.matchIndex,
          matchLength: matched.matchLength,
          timestampMs: entry.timestampMs
        });
      }

      if (hits.length && convProjectId) {
        const prevFacet = projectFacetMap.get(convProjectId) || {
          projectId: convProjectId,
          projectName: convProjectName || convProjectId,
          count: 0
        };
        prevFacet.count += hits.length;
        projectFacetMap.set(convProjectId, prevFacet);
      }

      if (filterProjectId && convProjectId !== filterProjectId) {
        continue;
      }

      for (const hit of hits) {
        if (results.length >= limit) {
          truncated = true;
          break;
        }
        results.push(hit);
      }
    }

    const projectFacets = Array.from(projectFacetMap.values())
      .sort((a, b) => (b.count - a.count) || a.projectName.localeCompare(b.projectName));

    return {
      ok: true,
      query: rawQuery,
      scope,
      projectId: filterProjectId,
      results,
      projectFacets,
      scannedConversations,
      truncated
    };
  } finally {
    activeSearches = Math.max(0, activeSearches - 1);
  }
}

function getSearchCacheStats() {
  return {
    files: transcriptParseCache.size,
    bytes: transcriptCacheBytes,
    maxFiles: MAX_CACHE_FILES,
    maxBytes: MAX_CACHE_BYTES
  };
}

function _getCacheStatsForTest() {
  return getSearchCacheStats();
}

module.exports = {
  searchTranscripts,
  isValidConversationId,
  extractUserRequestText,
  redactSensitiveText,
  safeSliceSurrogates,
  getSearchCacheStats,
  _getCacheStatsForTest
};
