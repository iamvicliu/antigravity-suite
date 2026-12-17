'use strict';
const http = require('http');
const { resolveActiveCdpTarget } = require('../../../asar-engine');
const { isCatalogTestEnv } = require('./settings');

function createCdpBridgeDomain() {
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
        return /^https?:\/\/127\.0\.0\.1:\d+\//.test(url);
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

const CDP_SOCKET_IDLE_MS = 60000;
const MAX_CDP_POOL_ENTRIES = 16;
const cdpSocketPool = new Map();
let totalPoolConnects = 0;
let totalPoolReusedCalls = 0;

function closePoolEntry(wsUrl, reasonErr = null) {
  const entry = cdpSocketPool.get(wsUrl);
  if (!entry) return;
  cdpSocketPool.delete(wsUrl);
  entry.closed = true;
  if (entry.idleTimer) {
    clearTimeout(entry.idleTimer);
    entry.idleTimer = null;
  }
  const baseMsg = reasonErr?.message || 'CDP 连接已关闭';
  for (const [, reqEntry] of entry.pending.entries()) {
    if (reqEntry.timer) clearTimeout(reqEntry.timer);
    const reqErr = new Error(baseMsg);
    reqErr.cdpDispatched = Boolean(reqEntry.sent);
    reqEntry.reject(reqErr);
  }
  entry.pending.clear();
  try { entry.ws.close(); } catch {}
}

function closeAllCdpSockets() {
  for (const wsUrl of Array.from(cdpSocketPool.keys())) {
    closePoolEntry(wsUrl, new Error('CDP 连接池已关闭'));
  }
}

function getPoolStats() {
  let pendingCount = 0;
  for (const e of cdpSocketPool.values()) {
    pendingCount += e.pending.size;
  }
  return {
    poolSize: cdpSocketPool.size,
    pendingCount,
    totalConnects: totalPoolConnects,
    totalReusedCalls: totalPoolReusedCalls
  };
}

function refreshPoolIdleTimer(entry) {
  if (!entry || entry.closed) return;
  if (entry.idleTimer) {
    clearTimeout(entry.idleTimer);
    entry.idleTimer = null;
  }
  if (entry.pending.size > 0) return;
  entry.idleTimer = setTimeout(() => {
    closePoolEntry(entry.wsUrl, new Error('CDP 空闲连接超时关闭'));
  }, entry.idleTtlMs || CDP_SOCKET_IDLE_MS);
  entry.idleTimer.unref?.();
}

function getOrCreatePoolEntry(wsUrl, options = {}) {
  const existing = cdpSocketPool.get(wsUrl);
  if (existing && !existing.closed && existing.ws && (existing.ws.readyState === 0 || existing.ws.readyState === 1 || existing.ws.readyState === undefined)) {
    cdpSocketPool.delete(wsUrl);
    cdpSocketPool.set(wsUrl, existing);
    if (existing.idleTimer) {
      clearTimeout(existing.idleTimer);
      existing.idleTimer = null;
    }
    return { entry: existing, reused: true };
  }
  if (existing) closePoolEntry(wsUrl);
  while (cdpSocketPool.size >= MAX_CDP_POOL_ENTRIES) {
    const oldestKey = cdpSocketPool.keys().next().value;
    if (oldestKey === undefined) break;
    closePoolEntry(oldestKey, new Error('CDP 连接池容量淘汰'));
  }
  const WsCtor = typeof options.WebSocket === 'function' ? options.WebSocket : WebSocket;
  const ws = new WsCtor(wsUrl);
  totalPoolConnects += 1;
  const entry = {
    wsUrl,
    ws,
    opened: ws.readyState === 1,
    openPromise: null,
    pending: new Map(),
    nextId: 1,
    idleTimer: null,
    idleTtlMs: Number(options.idleTtlMs) > 0 ? Number(options.idleTtlMs) : CDP_SOCKET_IDLE_MS,
    closed: false
  };
  entry.openPromise = new Promise((resolve, reject) => {
    if (entry.opened) {
      resolve();
      return;
    }
    const onOpen = () => {
      entry.opened = true;
      resolve();
    };
    const onEarlyClose = () => {
      reject(new Error('CDP WebSocket 连接失败'));
    };
    ws.addEventListener('open', onOpen, { once: true });
    ws.addEventListener('error', onEarlyClose, { once: true });
    ws.addEventListener('close', onEarlyClose, { once: true });
  });
  ws.addEventListener('message', (ev) => {
    try {
      const msg = JSON.parse(String(ev.data));
      const reqEntry = entry.pending.get(msg.id);
      if (!reqEntry) return;
      entry.pending.delete(msg.id);
      if (reqEntry.timer) clearTimeout(reqEntry.timer);
      refreshPoolIdleTimer(entry);
      if (msg.error) {
        reqEntry.reject(new Error(msg.error.message || 'CDP Runtime.evaluate 错误'));
      } else if (msg.result?.exceptionDetails) {
        const desc = msg.result.exceptionDetails.exception?.description || msg.result.exceptionDetails.text || '页面执行异常';
        reqEntry.reject(new Error(desc));
      } else {
        reqEntry.resolve(msg.result?.result?.value);
      }
    } catch {}
  });
  ws.addEventListener('error', () => {
    closePoolEntry(wsUrl, new Error('CDP 连接在执行期间断开'));
  });
  ws.addEventListener('close', () => {
    closePoolEntry(wsUrl, new Error('CDP 连接在执行期间断开'));
  });
  cdpSocketPool.set(wsUrl, entry);
  return { entry, reused: false };
}

function evalInTarget(target, expression, timeoutMs = 4500, options = {}) {
  if (target?.wc) {
    return evalInElectronWebContents(target.wc, expression, timeoutMs);
  }
  return evalInCdpTarget(target.wsUrl, expression, timeoutMs, options);
}

function evalInCdpTargetOneShot(wsUrl, expression, timeoutMs = 4500, options = {}) {
  return new Promise((resolve, reject) => {
    const WsCtor = typeof options.WebSocket === 'function' ? options.WebSocket : WebSocket;
    const ws = new WsCtor(wsUrl);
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
    timer.unref?.();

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

function evalInCdpTarget(wsUrl, expression, timeoutMs = 4500, options = {}) {
  const shouldUsePool = options.usePool === true || (!isCatalogTestEnv() && options.usePool !== false);
  if (!shouldUsePool) {
    return evalInCdpTargetOneShot(wsUrl, expression, timeoutMs, options);
  }
  const { entry, reused } = getOrCreatePoolEntry(wsUrl, options);
  if (reused) totalPoolReusedCalls += 1;
  return new Promise((resolve, reject) => {
    const reqId = entry.nextId++;
    let settled = false;
    const reqState = {
      sent: false,
      timer: null,
      resolve: (val) => {
        if (settled) return;
        settled = true;
        resolve(val);
      },
      reject: (err) => {
        if (settled) return;
        settled = true;
        if (err && err.cdpDispatched === undefined) err.cdpDispatched = reqState.sent;
        reject(err);
      }
    };
    reqState.timer = setTimeout(() => {
      entry.pending.delete(reqId);
      refreshPoolIdleTimer(entry);
      reqState.reject(new Error('CDP 请求超时'));
    }, timeoutMs);
    reqState.timer.unref?.();
    entry.pending.set(reqId, reqState);
    entry.openPromise
      .then(() => {
        if (settled || entry.closed) return;
        reqState.sent = true;
        entry.ws.send(JSON.stringify({
          id: reqId,
          method: 'Runtime.evaluate',
          params: {
            expression,
            awaitPromise: true,
            returnByValue: true
          }
        }));
      })
      .catch((err) => {
        entry.pending.delete(reqId);
        refreshPoolIdleTimer(entry);
        reqState.reject(err);
      });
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


  return {
    listElectronWebContentsTargets,
    invalidateCdpTargetsCache,
    listAntigravityCdpTargets,
    evalInElectronWebContents,
    evalInTarget,
    evalInCdpTarget,
    pickCdpTarget,
    evalInPickedTarget,
    closeAllCdpSockets,
    getPoolStats
  };
}

module.exports = { createCdpBridgeDomain };
