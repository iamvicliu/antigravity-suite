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


  return {
    listElectronWebContentsTargets,
    invalidateCdpTargetsCache,
    listAntigravityCdpTargets,
    evalInElectronWebContents,
    evalInTarget,
    evalInCdpTarget,
    pickCdpTarget,
    evalInPickedTarget
  };
}

module.exports = { createCdpBridgeDomain };
