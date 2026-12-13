'use strict';

const fs = require('fs');
const path = require('path');
const { getStateDir } = require('../../asar-engine');
const { safeReadJsonSync, safeWriteJsonSync } = require('../../meter-storage');

const DEFAULT_MAX_CACHE_ENTRIES = 3000;
const DEFAULT_PRUNE_KEEP_ENTRIES = 2500;
const DEFAULT_MAX_CACHE_BYTES = 2 * 1024 * 1024;
const MAX_TRANSLATE_BATCH = 40;
const MAX_TRANSLATE_ITEM_CHARS = 4000;
const DEFAULT_TRANSLATE_CONCURRENCY = 4;

function splitTextForTranslate(text, maxLen = 1200) {
  const s = String(text || '');
  if (s.length <= maxLen) return [s];
  const chunks = [];
  let rest = s;
  while (rest.length > maxLen) {
    let cut = rest.lastIndexOf('\n', maxLen);
    if (cut < maxLen * 0.4) cut = rest.lastIndexOf('. ', maxLen);
    if (cut < maxLen * 0.4) cut = rest.lastIndexOf(' ', maxLen);
    if (cut < maxLen * 0.2) cut = maxLen;
    else cut += 1;
    chunks.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  if (rest) chunks.push(rest);
  return chunks;
}

function shouldTranslateEnglishParagraph(text) {
  const s = String(text || '').trim();
  if (!s || s.length < 8) return false;
  const zhCount = (s.match(/[\u4e00-\u9fff]/g) || []).length;
  const enWords = (s.match(/\b[a-zA-Z]{2,}\b/g) || []).length;
  return zhCount < 2 && enWords >= 3;
}

function shouldAutoTranslateConversationTitle(rawTitle) {
  const title = String(rawTitle || '').replace(/\s+/g, ' ').trim();
  if (!title) return false;
  if (/[\u4e00-\u9fff]/.test(title)) return false;
  if (/^https?:\/\/\S+$/i.test(title)) return false;
  if (/^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(title)) return false;
  if (!/\s/.test(title)) return false;
  const cleaned = title
    .split(/\s+/)
    .filter((tok) => tok && !/[\\/]/.test(tok))
    .map((tok) => tok.replace(/\.(?:js|mjs|cjs|ts|tsx|jsx|json|md|html|css|py|sh|yml|yaml|swift|cs|txt|log)$/i, ''))
    .join(' ');
  const enWords = (cleaned.match(/\b[a-zA-Z]{2,}\b/g) || []).length;
  return enWords >= 2;
}

function sanitizeLocalizedConversationTitle(rawZh, sourceTitle = '') {
  let s = String(rawZh || '').replace(/\s+/g, ' ').trim().slice(0, 120).trim();
  if (!s) return '';
  const src = String(sourceTitle || '').replace(/\s+/g, ' ').trim();
  const srcQuoted = /^["'“‘].*["'”’]$/.test(src);
  if (!srcQuoted) {
    s = s.replace(/^(?:"([^"]+)"|'([^']+)'|“([^”]+)”|‘([^’]+)’)$/, (_, a, b, c, d) => (a || b || c || d || '').trim());
  }
  s = s.replace(/\s+/g, ' ').trim().slice(0, 120).trim();
  if (!s || !/[\u4e00-\u9fff]/.test(s) || s === src) return '';
  return s;
}

async function mapConcurrent(items, limit, worker) {
  if (!Array.isArray(items) || items.length === 0) return [];
  const results = new Array(items.length);
  let nextIdx = 0;
  const count = Math.min(Math.max(1, limit), items.length);
  const runners = Array.from({ length: count }, async () => {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      results[idx] = await worker(items[idx], idx);
    }
  });
  await Promise.all(runners);
  return results;
}

async function defaultTranslateSingleChunkToZh(chunk) {
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=zh-CN&dt=t&q=${encodeURIComponent(chunk)}`;
  const resp = await fetch(url, {
    method: 'GET',
    headers: { 'User-Agent': 'AntigravityContextMeter/1.0' },
    signal: AbortSignal.timeout(8000)
  });
  if (!resp.ok) throw new Error(`翻译接口 HTTP ${resp.status}`);
  const data = await resp.json();
  if (!Array.isArray(data) || !Array.isArray(data[0])) return null;
  return data[0].map((seg) => (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : '')).join('');
}

const BASE_JSON_OVERHEAD_BYTES = 3; // "{}\n"

function measureEntryBytes(key, val) {
  // JSON.stringify 完整计入双引号、反斜杠、换行、Unicode 等转义开销，
  // 再加上 safeWriteJsonSync(indent: 2) 每条记录的缩进("  ")、": "、逗号与换行共 6 字节。
  return Buffer.byteLength(JSON.stringify(String(key || '')), 'utf8')
    + Buffer.byteLength(JSON.stringify(String(val || '')), 'utf8')
    + 6;
}

/**
 * 创建带条目数 + 字节硬上限与跨进程磁盘感知的轻量中译器。
 */
function createZhTranslator(options = {}) {
  const cachePath = options.cachePath
    ? String(options.cachePath)
    : path.join(getStateDir(), 'zh-translation-cache.json');
  const fetchChunk = typeof options.fetchChunk === 'function'
    ? options.fetchChunk
    : defaultTranslateSingleChunkToZh;
  const maxEntries = Math.max(1, Number(options.maxEntries) || DEFAULT_MAX_CACHE_ENTRIES);
  const pruneKeepEntries = Math.max(
    1,
    Math.min(maxEntries, Number(options.pruneKeepEntries) || Math.min(DEFAULT_PRUNE_KEEP_ENTRIES, maxEntries))
  );
  const maxBytes = Math.max(128, Number(options.maxBytes) || DEFAULT_MAX_CACHE_BYTES);
  const defaultConcurrency = Math.max(1, Number(options.concurrency) || DEFAULT_TRANSLATE_CONCURRENCY);

  const cacheMap = new Map();
  let cacheBytes = 0;
  const inFlight = new Map();
  let lastDiskMtimeMs = 0;
  let lastDiskCheckAt = 0;

  function setMapEntry(key, val) {
    if (!key || typeof val !== 'string' || !val) return;
    if (cacheMap.has(key)) {
      cacheBytes -= measureEntryBytes(key, cacheMap.get(key));
      cacheMap.delete(key);
    }
    cacheMap.set(key, val);
    cacheBytes += measureEntryBytes(key, val);
  }

  function deleteMapEntry(key) {
    if (!cacheMap.has(key)) return;
    cacheBytes -= measureEntryBytes(key, cacheMap.get(key));
    if (cacheBytes < 0) cacheBytes = 0;
    cacheMap.delete(key);
  }

  function enforceCacheLimits() {
    if (cacheMap.size > maxEntries) {
      const dropCount = cacheMap.size - pruneKeepEntries;
      let dropped = 0;
      for (const k of Array.from(cacheMap.keys())) {
        if (dropped >= dropCount) break;
        deleteMapEntry(k);
        dropped += 1;
      }
    }
    while ((cacheMap.size > 0 ? cacheBytes + BASE_JSON_OVERHEAD_BYTES : BASE_JSON_OVERHEAD_BYTES) > maxBytes && cacheMap.size > 1) {
      const oldestKey = cacheMap.keys().next().value;
      if (oldestKey === undefined) break;
      deleteMapEntry(oldestKey);
    }
    if ((cacheMap.size > 0 ? cacheBytes + BASE_JSON_OVERHEAD_BYTES : BASE_JSON_OVERHEAD_BYTES) > maxBytes && cacheMap.size === 1) {
      const onlyKey = cacheMap.keys().next().value;
      if (onlyKey !== undefined) deleteMapEntry(onlyKey);
    }
  }

  function loadInitialFromDisk() {
    try {
      const st = fs.statSync(cachePath);
      lastDiskMtimeMs = st.mtimeMs || 0;
    } catch {
      lastDiskMtimeMs = 0;
    }
    try {
      const loaded = safeReadJsonSync(cachePath, {});
      if (loaded.ok && loaded.data && typeof loaded.data === 'object' && !Array.isArray(loaded.data)) {
        for (const [k, v] of Object.entries(loaded.data)) {
          if (typeof k === 'string' && k && typeof v === 'string' && v) {
            setMapEntry(k, v);
          }
        }
        enforceCacheLimits();
      }
    } catch {}
  }

  loadInitialFromDisk();

  function reloadFromDiskIfChanged(force = false, opts = {}) {
    const now = Date.now();
    const preserveInMemory = Boolean(opts && opts.preserveInMemory);
    if (!force && (now - lastDiskCheckAt) < 1500) return false;
    lastDiskCheckAt = now;
    try {
      const st = fs.statSync(cachePath);
      const mtime = st.mtimeMs || 0;
      if (!mtime || mtime === lastDiskMtimeMs) return false;
      const loaded = safeReadJsonSync(cachePath, {});
      if (loaded.ok && loaded.data && typeof loaded.data === 'object' && !Array.isArray(loaded.data)) {
        for (const [k, v] of Object.entries(loaded.data)) {
          if (typeof k === 'string' && k && typeof v === 'string' && v) {
            if (preserveInMemory && cacheMap.has(k)) continue;
            setMapEntry(k, v);
          }
        }
        enforceCacheLimits();
        lastDiskMtimeMs = mtime;
        return true;
      }
    } catch {}
    return false;
  }

  function getCachedTranslation(rawText, opts = {}) {
    const text = String(rawText || '').trim();
    if (!text) return '';
    if (opts.checkDisk !== false) reloadFromDiskIfChanged(false);
    const hit = cacheMap.get(text);
    if (!hit) return '';
    // LRU touch
    cacheMap.delete(text);
    cacheMap.set(text, hit);
    return hit;
  }

  function setCachedTranslation(rawText, zhText) {
    const text = String(rawText || '').trim();
    const zh = String(zhText || '').trim();
    if (!text || !zh) return false;
    if ((measureEntryBytes(text, zh) + BASE_JSON_OVERHEAD_BYTES) > maxBytes) return false;
    setMapEntry(text, zh);
    enforceCacheLimits();
    return true;
  }

  function persistCache() {
    try {
      reloadFromDiskIfChanged(true, { preserveInMemory: true });
      enforceCacheLimits();
      const obj = {};
      for (const [k, v] of cacheMap.entries()) {
        obj[k] = v;
      }
      // 按实际序列化字节数兜底裁剪，确保落盘文件严格不超过 maxBytes
      while (cacheMap.size > 0 && Buffer.byteLength(JSON.stringify(obj, null, 2) + '\n', 'utf8') > maxBytes) {
        const oldestKey = cacheMap.keys().next().value;
        if (oldestKey === undefined) break;
        deleteMapEntry(oldestKey);
        delete obj[oldestKey];
      }
      safeWriteJsonSync(cachePath, obj, {
        indent: 2,
        validate: (d) => d && typeof d === 'object' && !Array.isArray(d)
      });
      try {
        lastDiskMtimeMs = fs.statSync(cachePath).mtimeMs || Date.now();
      } catch {}
      return true;
    } catch {
      return false;
    }
  }

  async function translateToZh(rawText) {
    const text = String(rawText || '').trim();
    if (!text) return '';
    const cached = getCachedTranslation(text);
    if (cached) return cached;
    if (inFlight.has(text)) {
      return inFlight.get(text);
    }
    const job = (async () => {
      try {
        const chunks = splitTextForTranslate(text);
        const parts = [];
        for (const ch of chunks) {
          const zh = await fetchChunk(ch);
          if (zh) parts.push(zh);
        }
        const merged = parts.join('').trim();
        if (merged) {
          setCachedTranslation(text, merged);
          return merged;
        }
        return null;
      } catch {
        return null;
      } finally {
        inFlight.delete(text);
      }
    })();
    inFlight.set(text, job);
    return job;
  }

  async function translateBatchToZh(rawList, batchOpts = {}) {
    const list = Array.isArray(rawList) ? rawList : [];
    const maxBatch = Math.max(1, Number(batchOpts.maxBatch) || MAX_TRANSLATE_BATCH);
    const maxItemChars = Math.max(100, Number(batchOpts.maxItemChars) || MAX_TRANSLATE_ITEM_CHARS);
    const concurrency = Math.max(1, Number(batchOpts.concurrency) || defaultConcurrency);
    const uniqueTexts = [];
    const seen = new Set();
    const rejected = [];
    const seenRejected = new Set();
    for (const item of list) {
      if (typeof item !== 'string') continue;
      const trimmed = item.trim();
      if (!trimmed) continue;
      if (trimmed.length > maxItemChars) {
        if (!seenRejected.has(trimmed)) {
          seenRejected.add(trimmed);
          rejected.push(trimmed);
        }
        continue;
      }
      if (seen.has(trimmed)) continue;
      seen.add(trimmed);
      uniqueTexts.push(trimmed);
      if (uniqueTexts.length >= maxBatch) break;
    }
    const translations = {};
    const pending = [];
    let cachedCount = 0;
    for (const text of uniqueTexts) {
      const hit = getCachedTranslation(text);
      if (hit) {
        translations[text] = hit;
        cachedCount += 1;
      } else {
        pending.push(text);
      }
    }
    let translatedCount = 0;
    let failedCount = 0;
    if (pending.length) {
      const results = await mapConcurrent(pending, concurrency, async (text) => {
        const zh = await translateToZh(text);
        return [text, zh];
      });
      for (const [text, zh] of results) {
        if (zh) {
          translations[text] = zh;
          translatedCount += 1;
        } else {
          failedCount += 1;
        }
      }
      if (translatedCount > 0) {
        persistCache();
      }
    }
    const rejectedCount = rejected.length;
    return {
      translations,
      rejectedCount,
      stats: {
        total: uniqueTexts.length,
        cached: cachedCount,
        translated: translatedCount,
        failed: failedCount + rejectedCount,
        rejected: rejectedCount
      }
    };
  }

  function getCacheStats() {
    return {
      entries: cacheMap.size,
      approxBytes: cacheMap.size > 0 ? (cacheBytes + BASE_JSON_OVERHEAD_BYTES) : BASE_JSON_OVERHEAD_BYTES,
      maxEntries,
      maxBytes
    };
  }

  return {
    cachePath,
    reloadFromDiskIfChanged,
    enforceCacheLimits,
    getCachedTranslation,
    setCachedTranslation,
    persistCache,
    translateToZh,
    translateBatchToZh,
    getCacheStats
  };
}

let defaultTranslator = null;
function getDefaultZhTranslator() {
  if (!defaultTranslator) {
    defaultTranslator = createZhTranslator();
  }
  return defaultTranslator;
}

module.exports = {
  DEFAULT_MAX_CACHE_ENTRIES,
  DEFAULT_PRUNE_KEEP_ENTRIES,
  DEFAULT_MAX_CACHE_BYTES,
  MAX_TRANSLATE_BATCH,
  MAX_TRANSLATE_ITEM_CHARS,
  splitTextForTranslate,
  shouldTranslateEnglishParagraph,
  shouldAutoTranslateConversationTitle,
  sanitizeLocalizedConversationTitle,
  mapConcurrent,
  createZhTranslator,
  getDefaultZhTranslator
};
