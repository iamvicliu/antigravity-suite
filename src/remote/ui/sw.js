'use strict';
const RECOVERY_CACHE = 'ag-remote-recovery-v1';
const RECOVERY_META_KEY = '/__ag_recovery_meta__';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

function escHtmlSw(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizeRecoveryPayload(raw) {
  const src = (raw && typeof raw === 'object') ? raw : {};
  const list = Array.isArray(src.endpoints) ? src.endpoints : [];
  const cleanEps = [];
  for (const ep of list) {
    if (!ep || typeof ep.url !== 'string' || !/^https?:\/\//i.test(ep.url)) continue;
    cleanEps.push({
      url: String(ep.url).replace(/\/+$/, ''),
      kind: String(ep.kind || 'lan'),
      priority: Number.isFinite(Number(ep.priority)) ? Number(ep.priority) : 100
    });
  }
  return {
    endpoints: cleanEps,
    encodedEndpoints: typeof src.encodedEndpoints === 'string' ? src.encodedEndpoints : '',
    token: typeof src.token === 'string' ? src.token : '',
    name: typeof src.name === 'string' ? src.name : ''
  };
}

async function readRecoveryMeta() {
  try {
    if (!self.caches) return null;
    const cache = await self.caches.open(RECOVERY_CACHE);
    const res = await cache.match(RECOVERY_META_KEY);
    if (!res) return null;
    const data = await res.json().catch(() => null);
    return sanitizeRecoveryPayload(data);
  } catch {
    return null;
  }
}

function sortRecoveryEndpoints(endpoints, currentOrigin) {
  const rankKind = (ep) => {
    const u = String(ep?.url || '').toLowerCase();
    const k = String(ep?.kind || 'lan');
    if (k === 'tailscale' && u.startsWith('https://')) return 0;
    if (u.startsWith('https://') && k !== 'tunnel') return 1;
    if (k === 'lan') return 2;
    if (k === 'tailscale') return 3;
    if (k === 'bonjour') return 4;
    if (k === 'tunnel') return 5;
    return 8;
  };
  const curClean = String(currentOrigin || '').replace(/\/+$/, '');
  return [...(endpoints || [])]
    .filter((ep) => ep && ep.url && ep.url !== curClean && String(ep.kind || '') !== 'loopback')
    .sort((a, b) => (rankKind(a) - rankKind(b)) || ((Number(a.priority) || 999) - (Number(b.priority) || 999)));
}

function kindTitleSw(ep) {
  const k = String(ep?.kind || '');
  const u = String(ep?.url || '').toLowerCase();
  if (k === 'tailscale') return u.startsWith('https://') ? 'Tailscale HTTPS' : 'Tailscale 直连';
  if (k === 'tunnel') return 'Cloudflare 隧道';
  if (k === 'bonjour') return 'Bonjour (mDNS)';
  return '局域网直连';
}

function buildRecoveryShellHtml(meta, statusCode) {
  const curOrigin = String(self.location?.origin || '').replace(/\/+$/, '');
  const candidates = sortRecoveryEndpoints(meta?.endpoints || [], curOrigin);
  const safeStatus = Number(statusCode) || 0;
  const is1033 = safeStatus === 530;
  const reasonText = is1033
    ? '当前免登录 Cloudflare 临时隧道域名已失效（Error 1033）。临时域名是一次性的，电脑热更新、live 重载、重启软件或休眠断网后旧网址会永久作废并换新域名；可点击下方备用通道直连，或回电脑端「远程」重新扫码（长期使用推荐 Tailscale HTTPS 或固定域名）。'
    : '当前远程地址暂时无法连接到电脑端。';
  const btnsHtml = candidates.length > 0
    ? candidates.map((ep, idx) => {
        let hostText = ep.url;
        try { hostText = new URL(ep.url).host; } catch {}
        return '<button class="ep-btn" data-idx="' + idx + '" type="button">'
          + '<span class="ep-left"><span class="ep-name">' + escHtmlSw(kindTitleSw(ep)) + '</span>'
          + '<span class="ep-host">' + escHtmlSw(hostText) + '</span></span>'
          + '<span class="ep-go">切过去 →</span></button>';
      }).join('')
    : '<div class="empty-tip">暂未缓存其他备用通道，请在电脑端 Antigravity 右上角「远程」重新扫码打开。</div>';
  const inlineData = JSON.stringify({
    candidates: candidates.map((c) => c.url),
    token: String(meta?.token || ''),
    name: String(meta?.name || ''),
    encodedEndpoints: String(meta?.encodedEndpoints || '')
  }).replace(/</g, '\\u003c');

  return '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">'
    + '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">'
    + '<title>通道已中断 · 切换可用连接</title><style>'
    + ':root{color-scheme:light dark}*{box-sizing:border-box;-webkit-tap-highlight-color:transparent}'
    + 'body{margin:0;min-height:100dvh;display:flex;align-items:center;justify-content:center;padding:20px;background:#09090b;color:#f4f4f5;font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","PingFang SC",sans-serif;line-height:1.5}'
    + '.card{width:100%;max-width:420px;padding:22px 18px;border-radius:18px;background:#111114;border:1px solid rgba(255,255,255,.12)}'
    + 'h1{margin:0 0 8px;font-size:17px;font-weight:700}p{margin:0 0 14px;font-size:13.5px;color:#a1a1aa}'
    + '.list{display:flex;flex-direction:column;gap:8px;margin-bottom:14px}'
    + '.ep-btn{appearance:none;width:100%;padding:11px 12px;border-radius:12px;border:1px solid rgba(56,189,248,.35);background:rgba(56,189,248,.1);color:#f4f4f5;display:flex;align-items:center;justify-content:space-between;gap:10px;text-align:left;cursor:pointer}'
    + '.ep-left{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1}'
    + '.ep-name{font-size:14px;font-weight:600}.ep-host{font-family:ui-monospace,Menlo,monospace;font-size:11.5px;color:#a1a1aa;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}'
    + '.ep-go{font-size:12px;font-weight:600;color:#7dd3fc;flex-shrink:0}'
    + '.reload-btn{appearance:none;width:100%;min-height:40px;border-radius:10px;border:1px solid rgba(255,255,255,.16);background:rgba(255,255,255,.06);color:#f4f4f5;font-size:13.5px;font-weight:600;cursor:pointer}'
    + '.empty-tip{padding:12px;border-radius:10px;background:rgba(255,255,255,.04);font-size:13px;color:#a1a1aa}'
    + '.hint{margin-top:12px;font-size:12px;color:#71717a;text-align:center}'
    + '@media (prefers-color-scheme:light){body{background:#f8fafc;color:#18181b}.card{background:#fff;border-color:rgba(15,23,42,.12)}p,.ep-host,.empty-tip,.hint{color:#52525b}.ep-btn{background:rgba(2,132,199,.08);color:#09090b;border-color:rgba(2,132,199,.35)}.ep-go{color:#0369a1}.reload-btn{background:#f1f5f9;border-color:rgba(15,23,42,.15);color:#18181b}}'
    + '</style></head><body><div class="card">'
    + '<h1>远程通道暂时无法连接</h1>'
    + '<p>' + escHtmlSw(reasonText) + '</p>'
    + '<div class="list" id="ep-list">' + btnsHtml + '</div>'
    + '<button class="reload-btn" id="btn-reload" type="button">重新加载当前页</button>'
    + '<div class="hint">如仍无法连接，请在电脑端重新扫码或点击「远程设置」刷新</div>'
    + '</div><script>(function(){var d=' + inlineData + ';'
    + 'var bs=document.querySelectorAll(".ep-btn");'
    + 'for(var i=0;i<bs.length;i++){bs[i].onclick=function(){var u=d.candidates[Number(this.getAttribute("data-idx"))];if(!u)return;'
    + 'var ps=["manual=1"];if(d.token)ps.push("token="+encodeURIComponent(d.token));'
    + 'if(d.name)ps.push("name="+encodeURIComponent(d.name));'
    + 'if(d.encodedEndpoints)ps.push("endpoints="+encodeURIComponent(d.encodedEndpoints));'
    + 'location.replace(u+"/?"+ps.join("&"));};}'
    + 'var rb=document.getElementById("btn-reload");if(rb)rb.onclick=function(){location.reload();};'
    + '})();<' + '/script></body></html>';
}

self.addEventListener('message', (event) => {
  const msg = event && event.data;
  if (!msg || msg.type !== 'ag-cache-endpoints') return;
  const payload = sanitizeRecoveryPayload(msg);
  if (!payload.endpoints.length || !self.caches) return;
  event.waitUntil(
    self.caches.open(RECOVERY_CACHE)
      .then((cache) => cache.put(
        RECOVERY_META_KEY,
        new Response(JSON.stringify(payload), { headers: { 'content-type': 'application/json' } })
      ))
      .catch(() => {})
  );
});

self.addEventListener('fetch', (event) => {
  const req = event && event.request;
  if (!req || req.mode !== 'navigate' || req.method !== 'GET') return;
  try {
    const reqUrl = new URL(req.url);
    if (reqUrl.origin !== self.location.origin) return;
  } catch {
    return;
  }
  event.respondWith((async () => {
    let statusCode = 0;
    try {
      const res = await fetch(req);
      if (res && ![502, 503, 504, 530].includes(res.status)) {
        return res;
      }
      statusCode = res ? res.status : 503;
    } catch {
      statusCode = 0;
    }
    const meta = await readRecoveryMeta();
    return new Response(buildRecoveryShellHtml(meta, statusCode), {
      status: 503,
      headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }
    });
  })());
});

function updateSwBadge(count) {
  const n = Math.max(0, Math.floor(Number(count) || 0));
  try {
    if (self.navigator && typeof self.navigator.setAppBadge === 'function') {
      if (n > 0) return self.navigator.setAppBadge(n).catch(() => {});
      if (typeof self.navigator.clearAppBadge === 'function') {
        return self.navigator.clearAppBadge().catch(() => {});
      }
      return self.navigator.setAppBadge(0).catch(() => {});
    }
  } catch {}
  return Promise.resolve();
}

self.addEventListener('push', (event) => {
  event.waitUntil((async () => {
    let data = {};
    try {
      data = event.data ? event.data.json() : {};
    } catch {
      try {
        data = { body: event.data ? event.data.text() : '' };
      } catch {
        data = {};
      }
    }
    if (typeof data.completedUnreadCount === 'number' && Number.isFinite(data.completedUnreadCount)) {
      await updateSwBadge(data.completedUnreadCount);
      try {
        const winList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        for (const client of winList) {
          if (client && typeof client.postMessage === 'function') {
            client.postMessage({ type: 'ag-push-badge-updated', completedUnreadCount: data.completedUnreadCount });
          }
        }
      } catch {}
    }
    if (data.silent) return;
    const title = String(data.title || 'Antigravity 远程通知');
    const body = String(data.body || '有新的会话状态更新');
    const tag = String(data.tag || ('ag-push-' + Date.now()));
    const url = String(data.url || '/');
    const conversationId = String(data.conversationId || '');
    await self.registration.showNotification(title, {
      body,
      icon: '/icon-192.png',
      badge: '/icon-180.png',
      tag,
      renotify: true,
      data: { url, conversationId }
    });
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const payload = (event.notification && event.notification.data) || {};
  const conversationId = String(payload.conversationId || '');
  const targetUrl = String(payload.url || (conversationId ? ('/?conversationId=' + encodeURIComponent(conversationId)) : '/'));
  event.waitUntil((async () => {
    const winList = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const client of winList) {
      try {
        if (client && 'focus' in client) {
          await client.focus();
          if (conversationId && typeof client.postMessage === 'function') {
            client.postMessage({ type: 'ag-open-conversation', conversationId });
          }
          return;
        }
      } catch {}
    }
    if (self.clients && typeof self.clients.openWindow === 'function') {
      await self.clients.openWindow(targetUrl);
    }
  })());
});
