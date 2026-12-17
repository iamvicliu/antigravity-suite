    const PAIR_STORAGE_KEY = 'ag_remote_pair_v1';
    const DEVICE_ID_STORAGE_KEY = 'ag_remote_device_id_v1';
    const CLIENT_ID_SESSION_KEY = 'ag_remote_client_id_v1';
    const CONV_ID_SESSION_KEY = 'ag_remote_conv_id_v1';
    const CONV_ID_LOCAL_KEY = 'ag_remote_last_conv_v1';
    const DRAFT_META_SESSION_KEY = 'ag_remote_draft_meta_v1';
    const TARGET_ID_SESSION_KEY = 'ag_remote_target_id_v1';
    const USAGE_SRC_SESSION_KEY = 'ag_remote_usage_src_v1';
    const USAGE_PERIOD_SESSION_KEY = 'ag_remote_usage_period_v1';
    const PROJ_USAGE_RANGE_SESSION_KEY = 'ag_remote_proj_usage_range_v1';
    const PROJ_USAGE_ARCH_SESSION_KEY = 'ag_remote_proj_usage_arch_v1';
    const DRAFT_SESSION_PREFIX = 'ag_remote_draft_v1:';
    const SPEED_STORAGE_KEY = 'ag_remote_speed_v1';
    const MANUAL_LOCK_SESSION_KEY = 'ag_remote_manual_lock_v1';
    const urlParams = new URLSearchParams(location.search);
    const urlToken = urlParams.get('token') || '';
    const urlName = urlParams.get('name') || '';
    const urlDid = String(urlParams.get('did') || '').trim();
    const urlBcid = String(urlParams.get('bcid') || '').trim();
    const isManualEntry = urlParams.get('manual') === '1';
    const isAutoSwitched = urlParams.get('autosw') === '1';

    const deviceId = (() => {
      try {
        if ((isAutoSwitched || isManualEntry) && /^dev-[a-z0-9_-]{6,60}$/i.test(urlDid)) {
          localStorage.setItem(DEVICE_ID_STORAGE_KEY, urlDid);
          return urlDid;
        }
        let id = localStorage.getItem(DEVICE_ID_STORAGE_KEY) || '';
        if (!id) {
          id = 'dev-' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
          localStorage.setItem(DEVICE_ID_STORAGE_KEY, id);
        }
        return id;
      } catch {
        return (isAutoSwitched || isManualEntry) && /^dev-[a-z0-9_-]{6,60}$/i.test(urlDid) ? urlDid : '';
      }
    })();

    const clientId = (() => {
      try {
        if (isAutoSwitched && /^agb-[a-z0-9_-]{4,64}$/i.test(urlBcid)) {
          sessionStorage.setItem(CLIENT_ID_SESSION_KEY, urlBcid);
          return urlBcid;
        }
        let cid = sessionStorage.getItem(CLIENT_ID_SESSION_KEY) || '';
        if (!/^agb-[a-z0-9_-]{4,64}$/i.test(cid)) {
          cid = 'agb-' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
          sessionStorage.setItem(CLIENT_ID_SESSION_KEY, cid);
        }
        return cid;
      } catch {
        return 'agb-' + Math.random().toString(36).slice(2, 10);
      }
    })();

    const PAGE_EPOCH_SESSION_KEY = 'ag_remote_page_epoch_v1';
    const clientPageEpoch = (() => {
      const nowMs = Date.now();
      try {
        const prev = Number.parseInt(sessionStorage.getItem(PAGE_EPOCH_SESSION_KEY) || '0', 10) || 0;
        const next = Math.max(nowMs, prev + 1);
        sessionStorage.setItem(PAGE_EPOCH_SESSION_KEY, String(next));
        return next;
      } catch {
        return nowMs;
      }
    })();
    const pageOrderScopeId = clientId + ':' + clientPageEpoch.toString(36) + '-' + Math.random().toString(36).slice(2, 8);

    const deviceFp = (() => {
      try {
        const scr = (typeof screen === 'object' && screen) ? screen : {};
        const swRaw = Number(scr.width) || 0;
        const shRaw = Number(scr.height) || 0;
        const sw = Math.min(swRaw, shRaw);
        const sh = Math.max(swRaw, shRaw);
        const dpr = Math.round((Number(window.devicePixelRatio) || 1) * 100);
        const plat = String(navigator.platform || '');
        const cores = Number(navigator.hardwareConcurrency || 0);
        let tz = '';
        try { tz = String(Intl.DateTimeFormat().resolvedOptions().timeZone || ''); } catch {}
        const raw = [sw + 'x' + sh, dpr, plat, cores, tz].join('|');
        let h = 2166136261;
        for (let i = 0; i < raw.length; i++) {
          h ^= raw.charCodeAt(i);
          h = Math.imul(h, 16777619) >>> 0;
        }
        return 'fp-' + h.toString(16) + '-' + sw + 'x' + sh;
      } catch {
        return '';
      }
    })();

    function b64UrlDecodeJson(raw) {
      if (!raw) return null;
      try {
        let b64 = String(raw).replace(/-/g, '+').replace(/_/g, '/');
        while (b64.length % 4) b64 += '=';
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const json = typeof TextDecoder === 'function' ? new TextDecoder().decode(bytes) : decodeURIComponent(escape(bin));
        return JSON.parse(json);
      } catch {
        return null;
      }
    }
    function b64UrlEncodeJson(obj) {
      try {
        const json = JSON.stringify(obj);
        let bin = '';
        if (typeof TextEncoder === 'function') {
          const bytes = new TextEncoder().encode(json);
          for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
        } else {
          bin = unescape(encodeURIComponent(json));
        }
        return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      } catch {
        return '';
      }
    }
    const serverApprovedOrigins = new Set();
    function isPrivateOrLocalEndpointHost(rawHost) {
      const h = String(rawHost || '').replace(/^\[|\]$/g, '').trim().toLowerCase();
      if (!h) return false;
      if (h === 'localhost' || h === '127.0.0.1' || h === '::1') return true;
      if (h.endsWith('.local') || h.endsWith('.ts.net') || h.endsWith('.trycloudflare.com')) return true;
      const m4 = h.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
      if (m4) {
        const a = Number(m4[1]), b = Number(m4[2]), c = Number(m4[3]), d = Number(m4[4]);
        if ([a, b, c, d].some((n) => n < 0 || n > 255)) return false;
        if (a === 10 || a === 127) return true;
        if (a === 172 && b >= 16 && b <= 31) return true;
        if (a === 192 && b === 168) return true;
        if (a === 100 && b >= 64 && b <= 127) return true;
        return false;
      }
      if (h.includes(':')) {
        return /^(?:fe80:|fc[0-9a-f]{2}:|fd[0-9a-f]{2}:|::1$)/i.test(h);
      }
      return false;
    }
    function isAllowedClientEndpointUrl(rawUrl) {
      try {
        const s = String(rawUrl || '').trim();
        if (!s || !/^https?:\/\//i.test(s)) return false;
        const u = new URL(s);
        if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
        if (u.username || u.password) return false;
        if ((u.pathname && u.pathname !== '/') || u.search || u.hash) return false;
        const cleanOrigin = u.origin.replace(/\/+$/, '');
        const pageOrigin = (typeof location === 'object' && location && location.origin)
          ? String(location.origin).replace(/\/+$/, '')
          : '';
        if (pageOrigin && cleanOrigin === pageOrigin) return true;
        if (serverApprovedOrigins.has(cleanOrigin)) return true;
        return isPrivateOrLocalEndpointHost(u.hostname);
      } catch {
        return false;
      }
    }
    function registerServerApprovedEndpoints(list) {
      if (!Array.isArray(list)) return [];
      const out = [];
      for (const item of list) {
        if (!item || typeof item.url !== 'string') continue;
        try {
          const u = new URL(item.url.trim());
          if ((u.protocol === 'http:' || u.protocol === 'https:') && !u.username && !u.password && (!u.pathname || u.pathname === '/') && !u.search && !u.hash) {
            const cleanOrigin = u.origin.replace(/\/+$/, '');
            serverApprovedOrigins.add(cleanOrigin);
            out.push(Object.assign({}, item, { url: cleanOrigin }));
          }
        } catch {}
      }
      return out;
    }
    function decodeEndpointsClient(raw) {
      const list = b64UrlDecodeJson(raw);
      if (!Array.isArray(list)) return [];
      return list
        .filter((x) => x && typeof x.url === 'string' && isAllowedClientEndpointUrl(x.url))
        .map((x) => Object.assign({}, x, { url: String(x.url).trim().replace(/\/+$/, '') }));
    }
    function encodeEndpointsClient(list) {
      return b64UrlEncodeJson(Array.isArray(list) ? list : []);
    }
    function decodeSpeedTestClient(raw) {
      const parsed = b64UrlDecodeJson(raw);
      if (!parsed || typeof parsed !== 'object' || !parsed.results || typeof parsed.results !== 'object') return null;
      return {
        running: false,
        testedAt: Number(parsed.testedAt) || 0,
        results: parsed.results
      };
    }
    function encodeSpeedTestClient(st) {
      if (!st || !st.testedAt || !st.results || typeof st.results !== 'object') return '';
      const compactResults = {};
      for (const [k, v] of Object.entries(st.results)) {
        if (!v || typeof v !== 'object') continue;
        compactResults[k] = {
          ok: Boolean(v.ok),
          ms: Number.isFinite(v.ms) ? v.ms : null,
          reason: String(v.reason || ''),
          via: String(v.via || ''),
          url: String(v.url || '')
        };
      }
      return b64UrlEncodeJson({ testedAt: st.testedAt, results: compactResults });
    }

    function detectKindFromOrigin(rawUrl) {
      const origin = String(rawUrl || '').toLowerCase();
      if (origin.includes('.ts.net') || origin.startsWith('http://100.') || origin.startsWith('https://100.')) return 'tailscale';
      if (origin.includes('.trycloudflare.com') || origin.startsWith('https://')) return 'tunnel';
      if (origin.includes('.local:') || origin.endsWith('.local')) return 'bonjour';
      return 'lan';
    }
    function isTrustedSecureOrigin(rawUrl) {
      const s = String(rawUrl || '').trim().toLowerCase();
      if (!s) return false;
      if (s.startsWith('https://')) return true;
      return /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/i.test(s);
    }
    function shouldBlockInsecureDowngrade(curOrigin, targetUrl, standaloneFlag) {
      if (isTrustedSecureOrigin(targetUrl)) return false;
      return Boolean(standaloneFlag || isTrustedSecureOrigin(curOrigin));
    }
    function formatKindLabel(kind) {
      if (kind === 'tunnel') return 'Cloudflare 隧道';
      if (kind === 'tailscale') return 'Tailscale';
      if (kind === 'bonjour') return 'Bonjour';
      return '局域网';
    }
    function isRawIpHost(host) {
      const h = String(host || '').replace(/^\[|\]$/g, '').toLowerCase();
      if (!h) return false;
      return /^\d+\.\d+\.\d+\.\d+$/.test(h) || h.includes(':');
    }
    function loadStoredPair() {
      try {
        const raw = localStorage.getItem(PAIR_STORAGE_KEY);
        if (!raw) return null;
        const p = JSON.parse(raw);
        return (p && typeof p === 'object') ? p : null;
      } catch {
        return null;
      }
    }
    let swRegistrationPromise = null;
    let swLastError = '';
    function syncEndpointsToServiceWorker(st) {
      try {
        const src = st || (typeof pairState === 'object' ? pairState : null);
        if (!src || !Array.isArray(src.endpoints) || !src.endpoints.length) return;
        if (typeof navigator === 'undefined' || !('serviceWorker' in navigator) || !navigator.serviceWorker) return;
        const msg = {
          type: 'ag-cache-endpoints',
          endpoints: src.endpoints,
          encodedEndpoints: encodeEndpointsClient(src.endpoints),
          token: src.token || '',
          name: src.name || ''
        };
        if (navigator.serviceWorker.controller && typeof navigator.serviceWorker.controller.postMessage === 'function') {
          navigator.serviceWorker.controller.postMessage(msg);
        }
        if (swRegistrationPromise && typeof swRegistrationPromise.then === 'function') {
          swRegistrationPromise.then((reg) => {
            const target = reg?.active || navigator.serviceWorker?.controller || null;
            if (target && typeof target.postMessage === 'function') target.postMessage(msg);
          }).catch(() => {});
        }
      } catch {}
    }
    function saveStoredPair(st) {
      const targetState = st || pairState;
      try {
        localStorage.setItem(PAIR_STORAGE_KEY, JSON.stringify({
          token: targetState.token || '',
          name: targetState.name || '',
          hosts: Array.isArray(targetState.hosts) ? targetState.hosts : [],
          endpoints: Array.isArray(targetState.endpoints) ? targetState.endpoints : []
        }));
      } catch {}
      syncEndpointsToServiceWorker(targetState);
    }
    function loadStoredSpeed() {
      try {
        const raw = localStorage.getItem(SPEED_STORAGE_KEY);
        if (!raw) return null;
        const p = JSON.parse(raw);
        if (!p || typeof p !== 'object' || typeof p.results !== 'object') return null;
        return { running: false, testedAt: Number(p.testedAt) || 0, results: p.results || {} };
      } catch {
        return null;
      }
    }
    function saveStoredSpeed(st) {
      try {
        const compactResults = {};
        for (const [k, v] of Object.entries(st?.results || {})) {
          if (!v || typeof v !== 'object') continue;
          compactResults[k] = {
            ok: Boolean(v.ok),
            ms: Number.isFinite(v.ms) ? v.ms : null,
            reason: String(v.reason || ''),
            via: String(v.via || ''),
            url: String(v.url || ''),
            testedAt: Number(v.testedAt) || 0
          };
        }
        localStorage.setItem(SPEED_STORAGE_KEY, JSON.stringify({
          testedAt: Number(st?.testedAt) || 0,
          results: compactResults
        }));
      } catch {}
    }

    const urlHosts = (urlParams.get('hosts') || '').split(',').map((s) => s.trim()).filter(Boolean);
    const urlEndpoints = decodeEndpointsClient(urlParams.get('endpoints') || '');
    const urlSpeed = decodeSpeedTestClient(urlParams.get('spd') || '');
    const storedPair = loadStoredPair() || {};
    const pairState = {
      token: urlToken || storedPair.token || '',
      name: urlName || storedPair.name || '',
      hosts: urlHosts.length ? urlHosts : (Array.isArray(storedPair.hosts) ? storedPair.hosts : []),
      endpoints: urlEndpoints.length ? urlEndpoints : (Array.isArray(storedPair.endpoints) ? storedPair.endpoints : [])
    };
    if (isManualEntry) {
      try { sessionStorage.setItem(MANUAL_LOCK_SESSION_KEY, '1'); } catch {}
    } else if (urlToken && !isAutoSwitched) {
      try { sessionStorage.removeItem(MANUAL_LOCK_SESSION_KEY); } catch {}
    }
    let manualLocked = isManualEntry || (() => {
      try { return sessionStorage.getItem(MANUAL_LOCK_SESSION_KEY) === '1'; } catch { return false; }
    })();

    const storedSpeed = loadStoredSpeed();
    let speedTestState = (urlSpeed && urlSpeed.testedAt >= (storedSpeed?.testedAt || 0))
      ? urlSpeed
      : (storedSpeed || { running: false, testedAt: 0, results: {} });
    if (urlSpeed && urlSpeed.testedAt) saveStoredSpeed(speedTestState);

    const urlOpenConvId = String(urlParams.get('conversationId') || '').trim();
    const hasUrlHashSecret = typeof location !== 'undefined' && /[?#&](?:token|passcode|endpoints|spd|hosts|did|bcid)=/i.test(String(location.hash || ''));
    if (urlToken || urlEndpoints.length || urlHosts.length || urlDid || urlBcid || urlSpeed || isManualEntry || isAutoSwitched || urlOpenConvId || hasUrlHashSecret) {
      saveStoredPair(pairState);
      try { history.replaceState(null, '', location.pathname || '/'); } catch {}
    }
    if (isTrustedSecureOrigin(location.origin) && navigator?.serviceWorker && typeof navigator.serviceWorker.register === 'function') {
      swRegistrationPromise = navigator.serviceWorker.register('/sw.js', { scope: '/' }).then((reg) => {
        if (reg) syncEndpointsToServiceWorker(pairState);
        return reg;
      }).catch((err) => {
        swLastError = err?.message || String(err || 'register failed');
        return null;
      });
      if (typeof navigator.serviceWorker.addEventListener === 'function') {
        navigator.serviceWorker.addEventListener('message', (ev) => {
          const msg = ev && ev.data;
          if (msg && msg.type === 'ag-open-conversation' && msg.conversationId && typeof switchConversationById === 'function') {
            void switchConversationById(String(msg.conversationId));
          } else if (msg && msg.type === 'ag-push-badge-updated' && latestSnap) {
            syncAppBadgeCount(computeClientCompletedUnreadCount(getMergedConversations(latestSnap)));
          }
        });
      }
    }
    let pendingOpenConvId = urlOpenConvId;
    let pendingOpenBtwTarget = null;

    function computeClientCompletedUnreadCount(convs) {
      if (!Array.isArray(convs)) return 0;
      let count = 0;
      for (const c of convs) {
        if (!c || c.archived === true) continue;
        if (c.status === 'idle' && c.completedUnread === true) count += 1;
      }
      return count;
    }

    function syncAppBadgeCount(count) {
      const n = Math.max(0, Math.floor(Number(count) || 0));
      try {
        if (navigator && typeof navigator.setAppBadge === 'function') {
          if (n > 0) void navigator.setAppBadge(n).catch(() => {});
          else if (typeof navigator.clearAppBadge === 'function') void navigator.clearAppBadge().catch(() => {});
          else void navigator.setAppBadge(0).catch(() => {});
        }
      } catch {}
      try {
        document.title = n > 0 ? ('(' + n + ') Antigravity Remote') : 'Antigravity Remote';
      } catch {}
      return n;
    }

    function urlBase64ToUint8Array(base64String) {
      const padding = '='.repeat((4 - (String(base64String || '').length % 4)) % 4);
      const base64 = (String(base64String || '') + padding).replace(/-/g, '+').replace(/_/g, '/');
      const rawData = atob(base64);
      const output = new Uint8Array(rawData.length);
      for (let i = 0; i < rawData.length; i++) output[i] = rawData.charCodeAt(i);
      return output;
    }

    function pushApiRequest(apiPath, method, bodyObj) {
      const m = String(method || 'GET').toUpperCase();
      const extraHeaders = m !== 'GET' ? { 'Content-Type': 'application/json' } : {};
      const opts = {
        method: m,
        headers: authHeaders(extraHeaders)
      };
      if (m !== 'GET' && bodyObj !== undefined) {
        opts.body = JSON.stringify(bodyObj);
      }
      return fetchWithTimeout((apiBase || '') + apiPath, opts, 8000);
    }

    const LOCAL_NOTIFY_STORAGE_KEY = 'ag_remote_local_notify_v1';
    const LOCAL_NOTIFY_PREVIEW_KEY = 'ag_remote_notify_preview_v1';
    const LOCAL_NOTIFY_COMPLETED_KEY = 'ag_remote_notify_completed_v1';
    const LOCAL_NOTIFY_WAITING_KEY = 'ag_remote_notify_waiting_v1';
    function isLocalNotifyEnabled() {
      try { return localStorage.getItem(LOCAL_NOTIFY_STORAGE_KEY) === '1'; } catch { return false; }
    }
    function setLocalNotifyEnabled(on) {
      try {
        if (on) localStorage.setItem(LOCAL_NOTIFY_STORAGE_KEY, '1');
        else localStorage.removeItem(LOCAL_NOTIFY_STORAGE_KEY);
      } catch {}
    }
    function isLocalNotifyShowPreview() {
      try { return localStorage.getItem(LOCAL_NOTIFY_PREVIEW_KEY) !== '0'; } catch { return true; }
    }
    function setLocalNotifyShowPreview(on) {
      try { localStorage.setItem(LOCAL_NOTIFY_PREVIEW_KEY, on ? '1' : '0'); } catch {}
    }
    function isLocalNotifyCompleted() {
      try { return localStorage.getItem(LOCAL_NOTIFY_COMPLETED_KEY) !== '0'; } catch { return true; }
    }
    function setLocalNotifyCompleted(on) {
      try { localStorage.setItem(LOCAL_NOTIFY_COMPLETED_KEY, on ? '1' : '0'); } catch {}
    }
    function isLocalNotifyWaiting() {
      try { return localStorage.getItem(LOCAL_NOTIFY_WAITING_KEY) !== '0'; } catch { return true; }
    }
    function setLocalNotifyWaiting(on) {
      try { localStorage.setItem(LOCAL_NOTIFY_WAITING_KEY, on ? '1' : '0'); } catch {}
    }
    function syncLocalNotifyPrefs(p) {
      if (!p || typeof p !== 'object') return;
      if (typeof p.showPreview === 'boolean') setLocalNotifyShowPreview(p.showPreview);
      if (typeof p.notifyCompleted === 'boolean') setLocalNotifyCompleted(p.notifyCompleted);
      if (typeof p.notifyWaiting === 'boolean') setLocalNotifyWaiting(p.notifyWaiting);
    }

    function fnv1aClientHex(input) {
      const str = String(input || '');
      let h = 0x811c9dc5;
      for (let i = 0; i < str.length; i++) {
        h ^= str.charCodeAt(i);
        h = Math.imul(h, 0x01000193) >>> 0;
      }
      return h.toString(16).padStart(8, '0');
    }

    function clientUtf8ByteLen(str) {
      const s = String(str || '');
      try {
        if (typeof TextEncoder === 'function') return new TextEncoder().encode(s).length;
      } catch {}
      try {
        return unescape(encodeURIComponent(s)).length;
      } catch {
        return s.length * 3;
      }
    }

    function truncateClientPreview(text, maxChars, maxUtf8Bytes) {
      const str = String(text || '').trim();
      if (!str) return '';
      const charLim = Number(maxChars) > 0 ? Number(maxChars) : 150;
      const byteLim = Number(maxUtf8Bytes) > 0 ? Number(maxUtf8Bytes) : 420;
      const cps = Array.from(str);
      const sliced = cps.length > charLim ? cps.slice(0, Math.max(1, charLim - 1)) : cps.slice();
      let truncated = cps.length > charLim;
      while (sliced.length > 0) {
        const candidate = sliced.join('') + (truncated ? '…' : '');
        if (clientUtf8ByteLen(candidate) <= byteLim) return candidate;
        truncated = true;
        sliced.pop();
      }
      return '';
    }

    function sanitizeClientNotifyPreview(rawText, maxChars) {
      if (rawText === null || rawText === undefined) return '';
      let s = String(rawText).replace(/\r\n?/g, '\n');
      if (!s.trim()) return '';
      s = s.replace(/\x60{3}[a-zA-Z0-9_+-]*\n?([\s\S]*?)\x60{3}/g, (_m, inner) => {
        const b = String(inner || '').trim();
        return b ? ('\n' + b + '\n') : ' [代码片段] ';
      });
      s = s.replace(/!\[([^\]]*)\]\([^)]*\)/g, (_m, alt) => (alt ? ('[图片: ' + alt + ']') : '[图片]'));
      s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
      s = s.replace(/\x60([^\x60\n]+)\x60/g, '$1');
      s = s.replace(/<[^>]+>/g, ' ');
      s = s
        .split('\n')
        .map((line) => line
          .replace(/^\s*#{1,6}\s+/, '')
          .replace(/^\s*>\s?/, '')
          .replace(/^\s*[-*+]\s+(?:\[[ xX]\]\s+)?/, '')
          .replace(/^\s*\d+\.\s+/, '')
          .replace(/(\*\*|__|~~)/g, '')
          .replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:;]|$)/g, '$1$2')
          .replace(/[ \t]+/g, ' ')
          .trim())
        .filter(Boolean)
        .join('\n');
      return truncateClientPreview(s, maxChars || 150, 420);
    }

    function resolveClientNotifyTurnKey(item) {
      if (!item || typeof item !== 'object') return '';
      const explicit = String(item.turnSig || '').trim();
      if (explicit) return /^[a-z0-9_-]{1,20}$/i.test(explicit) ? explicit : fnv1aClientHex(explicit);
      const stepCnt = Number(item.stepCount);
      if (Number.isInteger(stepCnt) && stepCnt > 0) return 's' + stepCnt;
      const upd = Number(item.updatedAt);
      if (Number.isFinite(upd) && upd > 0) return 'u' + Math.floor(upd);
      return '';
    }

    function formatClientNotification(c, eventType, showPreview) {
      const item = c && typeof c === 'object' ? c : {};
      const allowPreview = showPreview !== false;
      const rawTitle = String(item.title || 'Antigravity 对话').replace(/\s+/g, ' ').trim() || 'Antigravity 对话';
      const titleText = truncateClientPreview(rawTitle, 60, 180) || 'Antigravity 对话';
      const rawProj = String(item.projectName || '').replace(/\s+/g, ' ').trim();
      const hasRealProj = Boolean(rawProj && rawProj !== '未归属项目' && rawProj !== '独立对话');
      const projText = hasRealProj ? truncateClientPreview(rawProj, 28, 84) : '';
      const turnKey = resolveClientNotifyTurnKey(item);
      const cid = String(item.id || '').trim();
      if (eventType === 'waiting') {
        const waitSummary = allowPreview ? sanitizeClientNotifyPreview(item.waitingSummary || item.pendingSummary || '', 150) : '';
        return {
          title: '需要确认 · ' + titleText,
          body: waitSummary || (projText ? (projText + ' · 正在等待你的确认或输入') : '正在等待你的确认或输入'),
          tag: turnKey ? ('ag-waiting-' + cid + '-' + turnKey) : ('ag-waiting-' + cid),
          turnKey
        };
      }
      const replyPreview = allowPreview ? sanitizeClientNotifyPreview(item.lastReplyPreview || item.replyPreview || '', 150) : '';
      return {
        title: projText ? (titleText + ' · ' + projText) : titleText,
        body: replyPreview || '本轮回复已完成',
        tag: turnKey ? ('ag-completed-' + cid + '-' + turnKey) : ('ag-completed-' + cid),
        turnKey
      };
    }

    function showLocalSystemNotification(title, body, conversationId, customTag) {
      try {
        if (typeof Notification !== 'function' || Notification.permission !== 'granted') return false;
        const n = new Notification(String(title || 'Antigravity 远程通知'), {
          body: String(body || ''),
          icon: '/icon-192.png',
          tag: String(customTag || (conversationId ? ('ag-local-' + conversationId) : ('ag-local-' + Date.now())))
        });
        n.onclick = () => {
          try { window.focus(); } catch {}
          if (conversationId && typeof switchConversationById === 'function') {
            void switchConversationById(String(conversationId));
          }
        };
        return true;
      } catch {
        return false;
      }
    }

    async function waitForSwActive(reg, timeoutMs) {
      if (!reg) return null;
      if (reg.active && reg.active.state === 'activated') return reg;
      const worker = reg.installing || reg.waiting || reg.active;
      if (!worker) return reg;
      await new Promise((resolve) => {
        let done = false;
        const finish = () => { if (!done) { done = true; resolve(); } };
        const t = setTimeout(finish, timeoutMs || 4000);
        const onState = () => {
          if (worker.state === 'activated' || worker.state === 'redundant') {
            clearTimeout(t);
            finish();
          }
        };
        if (typeof worker.addEventListener === 'function') {
          worker.addEventListener('statechange', onState);
        }
        onState();
      });
      return reg;
    }

    async function resolveSwRegistration(allowRegister) {
      if (!('serviceWorker' in navigator)) {
        swLastError = '当前环境不支持 serviceWorker';
        return null;
      }
      try {
        if (swRegistrationPromise) {
          const existing = await Promise.race([
            swRegistrationPromise,
            new Promise((r) => setTimeout(() => r(null), 1500))
          ]);
          if (existing) return allowRegister ? await waitForSwActive(existing, 4000) : existing;
        }
        if (typeof navigator.serviceWorker.getRegistration === 'function') {
          const reg = await navigator.serviceWorker.getRegistration('/')
            || await navigator.serviceWorker.getRegistration();
          if (reg) return allowRegister ? await waitForSwActive(reg, 4000) : reg;
        }
        if (allowRegister && isTrustedSecureOrigin(location.origin)) {
          swLastError = '';
          swRegistrationPromise = navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch((err) => {
            swLastError = err?.message || String(err || 'register failed');
            return null;
          });
          const reg = await Promise.race([
            swRegistrationPromise,
            new Promise((r) => setTimeout(() => r(null), 4000))
          ]);
          if (reg) return await waitForSwActive(reg, 4000);
          const readyReg = await Promise.race([
            navigator.serviceWorker.ready.catch(() => null),
            new Promise((r) => setTimeout(() => r(null), 2000))
          ]);
          if (readyReg) return readyReg;
        }
      } catch (err) {
        swLastError = err?.message || String(err || 'unknown');
      }
      return null;
    }

    async function getActivePushSubscription() {
      try {
        if (!('serviceWorker' in navigator) || !('PushManager' in window)) return null;
        const reg = await resolveSwRegistration(false);
        if (!reg || !reg.pushManager) return null;
        return await reg.pushManager.getSubscription();
      } catch {
        return null;
      }
    }

    let cachedHasActiveWebPush = false;
    async function refreshPushButtonState() {
      const btn = $('btn-push-settings');
      const sub = await getActivePushSubscription();
      cachedHasActiveWebPush = Boolean(sub);
      if (!btn) return;
      const localOn = isLocalNotifyEnabled() && typeof Notification === 'function' && Notification.permission === 'granted';
      btn.classList.toggle('active', Boolean(sub || localOn));
    }

    async function openPushSettingsSheet() {
      if (!isLeftSidebarDocked()) closeDrawer();
      const isSecure = isTrustedSecureOrigin(location.origin);
      const isIos = /iPhone|iPad|iPod/i.test(navigator.userAgent || '');
      const hasNotifApi = typeof window !== 'undefined' && 'Notification' in window;
      const hasPushApi = hasNotifApi && 'PushManager' in window && 'serviceWorker' in navigator;
      const isQuickTunnel = String(location.hostname || '').toLowerCase().endsWith('.trycloudflare.com');
      let serverInfo = null;
      try {
        const res = await pushApiRequest('/api/push/vapid-key', 'GET');
        if (res.ok) serverInfo = await res.json();
      } catch {}
      const sub = hasPushApi ? await getActivePushSubscription() : null;
      const localOn = isLocalNotifyEnabled() && hasNotifApi && Notification.permission === 'granted';
      if (serverInfo && serverInfo.prefs) {
        syncLocalNotifyPrefs(serverInfo.prefs);
      }
      const prefs = (serverInfo && serverInfo.prefs) || {
        enabled: true,
        notifyCompleted: isLocalNotifyCompleted(),
        notifyWaiting: isLocalNotifyWaiting(),
        showPreview: isLocalNotifyShowPreview()
      };

      const rows = [];
      if (!isSecure) {
        rows.push({
          label: '需要 HTTPS 安全上下文',
          sub: '当前为明文 HTTP 地址，请通过 https://<机器名>.ts.net、固定域名隧道或 localhost 打开后再开启推送。',
          disabled: true
        });
      } else if (isIos && !isStandalonePwa) {
        rows.push({
          label: 'iOS 需先「添加到主屏幕」',
          sub: 'iOS 16.4+ 要求在 Safari 点击分享 → 添加到主屏幕，从桌面图标打开后才能开启 Web Push 与图标未读角标。',
          disabled: true
        });
      } else if (!hasNotifApi) {
        rows.push({
          label: '当前浏览器不支持系统通知',
          sub: '桌面未读角标与页面未读提示仍会在前台自动更新。',
          disabled: true
        });
      } else if (!sub && !localOn) {
        rows.push({
          label: '🔔 开启本机消息推送与未读角标',
          sub: isQuickTunnel
            ? '提示：Quick Tunnel 随机域名变更后需重新订阅；推荐使用 Tailscale HTTPS 获得长期稳定推送。'
            : '后台对话完成或待审批时推送通知，并同步桌面应用图标未读数。',
          value: 'enable'
        });
      } else {
        rows.push({
          label: '🔕 关闭本机消息推送',
          sub: sub
            ? ('已启用 Web Push 后台推送（本机已关联 ' + (serverInfo?.subscriptionCount || 1) + ' 台设备）')
            : '已启用本地系统通知（页面开启时即时弹出通知并同步角标）',
          value: 'disable'
        });
        rows.push({
          label: (prefs.notifyCompleted ? '✓ ' : '○ ') + '对话运行完成提醒',
          sub: prefs.notifyCompleted ? '已开启：对话结束且有新产出时推送' : '已关闭',
          value: 'toggle-completed'
        });
        rows.push({
          label: (prefs.notifyWaiting ? '✓ ' : '○ ') + '待审批 / 等待确认提醒',
          sub: prefs.notifyWaiting ? '已开启：触发权限或提问卡时高优推送' : '已关闭',
          value: 'toggle-waiting'
        });
        rows.push({
          label: (prefs.showPreview !== false ? '✓ ' : '○ ') + '在通知中显示回复内容摘要',
          sub: prefs.showPreview !== false ? '已开启：通知正文显示最新 AI 回复或待确认内容摘要' : '已关闭：仅提示会话状态，隐藏具体内容（隐私保护）',
          value: 'toggle-preview'
        });
        rows.push({
          label: '📤 发送测试通知',
          sub: '立即发送一条测试通知并刷新桌面未读角标',
          value: 'test'
        });
      }

      openSheet('消息推送与未读角标', rows, async (item) => {
        if (!item || !item.value || item.disabled) return;
        if (item.value === 'enable') {
          try {
            const perm = await Notification.requestPermission();
            if (perm !== 'granted') {
              showToast('通知权限未授予，请在系统/浏览器设置中允许通知');
              return;
            }
            if (!serverInfo || !serverInfo.publicKey) {
              const retryKey = await pushApiRequest('/api/push/vapid-key', 'GET').catch(() => null);
              if (retryKey && retryKey.ok) serverInfo = await retryKey.json().catch(() => null);
            }
            const reg = hasPushApi ? await resolveSwRegistration(true) : null;
            if (!reg || !reg.pushManager || !serverInfo || !serverInfo.publicKey) {
              setLocalNotifyEnabled(true);
              await refreshPushButtonState();
              const reason = swLastError || (!reg ? 'SW 未注册' : (!reg.pushManager ? '浏览器无 pushManager' : '缺少 VAPID 公钥'));
              showLocalSystemNotification('Antigravity 通知已开启', '已启用本地系统通知（后台 Web Push 不可用：' + reason + '）', '');
              showToast('已开启本地系统通知（Web Push：' + reason + '）');
              return;
            }
            try {
              const nextSub = await reg.pushManager.subscribe({
                userVisibleOnly: true,
                applicationServerKey: urlBase64ToUint8Array(serverInfo.publicKey)
              });
              const subJson = typeof nextSub.toJSON === 'function' ? nextSub.toJSON() : nextSub;
              const saveRes = await pushApiRequest('/api/push/subscribe', 'POST', {
                subscription: subJson,
                origin: location.origin,
                label: (navigator.platform || 'Device').slice(0, 40)
              });
              const saveData = await saveRes.json().catch(() => ({}));
              if (!saveRes.ok || !saveData.ok) {
                await nextSub.unsubscribe().catch(() => {});
                cachedHasActiveWebPush = false;
                await refreshPushButtonState();
                showToast('保存订阅失败：' + (saveData.error || saveRes.status));
                return;
              }
              cachedHasActiveWebPush = true;
              setLocalNotifyEnabled(false);
              await refreshPushButtonState();
              showToast('已开启消息推送与未读角标');
            } catch (subErr) {
              setLocalNotifyEnabled(true);
              await refreshPushButtonState();
              const msg = subErr?.message || '推送服务不可达';
              showLocalSystemNotification('Antigravity 本地通知已开启', '后台推送订阅受限（' + msg + '），已自动切换本地系统通知。', '');
              showToast('已切换本地系统通知（' + msg + '）');
            }
          } catch (err) {
            showToast('开启推送失败：' + (err?.message || '未知错误'));
          }
          return;
        }
        if (item.value === 'disable') {
          try {
            setLocalNotifyEnabled(false);
            cachedHasActiveWebPush = false;
            if (sub) {
              const ep = sub.endpoint;
              await sub.unsubscribe().catch(() => {});
              await pushApiRequest('/api/push/unsubscribe', 'POST', { endpoint: ep }).catch(() => {});
            }
            await refreshPushButtonState();
            showToast('已关闭本机消息推送');
          } catch {
            showToast('关闭推送失败');
          }
          return;
        }
        if (item.value === 'toggle-completed' || item.value === 'toggle-waiting' || item.value === 'toggle-preview') {
          const nextShowPreview = !(prefs.showPreview !== false);
          const nextCompleted = !prefs.notifyCompleted;
          const nextWaiting = !prefs.notifyWaiting;
          const patch = item.value === 'toggle-completed'
            ? { notifyCompleted: nextCompleted }
            : (item.value === 'toggle-waiting'
                ? { notifyWaiting: nextWaiting }
                : { showPreview: nextShowPreview });
          const prevShowPreview = isLocalNotifyShowPreview();
          const prevCompleted = isLocalNotifyCompleted();
          const prevWaiting = isLocalNotifyWaiting();
          if (item.value === 'toggle-preview') setLocalNotifyShowPreview(nextShowPreview);
          else if (item.value === 'toggle-completed') setLocalNotifyCompleted(nextCompleted);
          else setLocalNotifyWaiting(nextWaiting);
          try {
            const prefRes = await pushApiRequest('/api/push/prefs', 'POST', patch);
            if (!prefRes.ok) {
              if (!sub) {
                showToast('推送偏好已在本地更新');
                return;
              }
              setLocalNotifyShowPreview(prevShowPreview);
              setLocalNotifyCompleted(prevCompleted);
              setLocalNotifyWaiting(prevWaiting);
              showToast('更新推送偏好失败（HTTP ' + prefRes.status + '）');
              return;
            }
            showToast('推送偏好已更新');
          } catch {
            if (!sub) {
              showToast('推送摘要偏好已在本地更新');
              return;
            }
            setLocalNotifyShowPreview(prevShowPreview);
            setLocalNotifyCompleted(prevCompleted);
            setLocalNotifyWaiting(prevWaiting);
            showToast('更新推送偏好失败，请检查网络连接');
          }
          return;
        }
        if (item.value === 'test') {
          if (sub) {
            const testRes = await pushApiRequest('/api/push/test', 'POST', {}).catch(() => null);
            const testData = testRes ? await testRes.json().catch(() => ({})) : {};
            if (testRes && testRes.ok && testData.ok && Number(testData.sent || 0) > 0) {
              showToast('测试推送已发送（送达 ' + testData.sent + ' 台设备）');
              return;
            }
          }
          const popped = showLocalSystemNotification('Antigravity 远程通知测试', '通知通道正常，桌面应用未读角标将随已完成未读数自动同步。', '');
          showToast(popped ? '已弹出本地系统测试通知' : '测试通知未送达，请检查系统通知权限');
        }
      });
    }

    let apiBase = '';
    let activeSheetKind = '';
    let activeSheetState = null;
    let activeDrawerProject = '';
    let autoSwitchChecked = false;
    let navigatingAway = false;
    let currentTargetId = (() => {
      try { return sessionStorage.getItem(TARGET_ID_SESSION_KEY) || ''; } catch { return ''; }
    })();
    function isPersistableConversationId(id) {
      const s = String(id || '').trim();
      return Boolean(s && s !== '__new__' && s !== 'new' && s !== 'follow-desktop');
    }
    function saveNewDraftMeta(meta) {
      try {
        if (!meta || typeof meta !== 'object') {
          sessionStorage.removeItem(DRAFT_META_SESSION_KEY);
          return;
        }
        const pid = String(meta.projectId || '').trim();
        const pname = String(meta.projectName || '').trim();
        const blank = Boolean(meta.blankWorkspace && !pid);
        sessionStorage.setItem(DRAFT_META_SESSION_KEY, JSON.stringify({ projectId: pid, projectName: pname, blankWorkspace: blank }));
      } catch {}
    }
    function loadNewDraftMeta() {
      try {
        const raw = sessionStorage.getItem(DRAFT_META_SESSION_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return null;
        return {
          projectId: String(parsed.projectId || '').trim(),
          projectName: String(parsed.projectName || '').trim(),
          blankWorkspace: Boolean(parsed.blankWorkspace)
        };
      } catch {
        return null;
      }
    }
    function clearNewDraftMeta() {
      try { sessionStorage.removeItem(DRAFT_META_SESSION_KEY); } catch {}
    }
    let selectedConversationId = (() => {
      try {
        const sessId = String(sessionStorage.getItem(CONV_ID_SESSION_KEY) || '').trim();
        if (sessId) return sessId;
        const savedId = String(localStorage.getItem(CONV_ID_LOCAL_KEY) || '').trim();
        if (isPersistableConversationId(savedId)) {
          try { sessionStorage.setItem(CONV_ID_SESSION_KEY, savedId); } catch {}
          return savedId;
        }
        return '';
      } catch {
        return '';
      }
    })();
    let missingFallbackAttemptedId = '';
    let usageSourceFilter = (() => {
      try {
        const s = sessionStorage.getItem(USAGE_SRC_SESSION_KEY) || 'all';
        return (s === 'desktop' || s === 'cli' || s === 'all') ? s : 'all';
      } catch { return 'all'; }
    })();
    let usagePeriodMode = (() => {
      try {
        const p = sessionStorage.getItem(USAGE_PERIOD_SESSION_KEY) || 'day';
        return (p === 'week' || p === 'month' || p === 'day') ? p : 'day';
      } catch { return 'day'; }
    })();
    let selectedUsageBucketKey = '';
    let cachedUsageData = null;
    let cachedContextResp = null;
    let latestDisplayConfig = null;
    let latestSnap = null;
    const QUICK_DIRECT_MODE_KEY = 'ag_remote_quick_direct_v1';
    const REMOTE_LOCAL_PREFS_KEY = 'ag_remote_local_prefs_v1';
    const DEFAULT_CLIENT_QUICK_PROMPTS = __AG_DEFAULT_CLIENT_QUICK_PROMPTS__;
    const CLIENT_BUILTIN_POOL_DEFS = __AG_CLIENT_BUILTIN_POOL_DEFS__;
    const REMOTE_DISPLAY_TOGGLE_DEFS = [
      { key: 'showContextPanel', name: '顶部上下文窗口按钮', desc: '在顶栏显示上下文占用进度环与详情抽屉入口' },
      { key: 'showQuotaPill', name: '顶部模型配额胶囊', desc: '在顶栏显示 Gemini / Claude 剩余额度摘要' },
      { key: 'showUsagePanel', name: '顶部历史用量统计', desc: '在配额/用量面板中展示历史 Token 与趋势统计' },
      { key: 'showChannelMeta', name: '顶部连接方式提示', desc: '在标题下方显示当前连接状态与提示信息' },
      { key: 'showThinking', name: 'AI 思考过程折叠区', desc: '开启后在消息流中展示可展开的思考过程（默认隐藏）' },
      { key: 'showComposerTools', name: '输入区底部工具栏', desc: '显示输入框左下方的附件上传与模型切换按钮' },
      { key: 'showApprovals', name: '待审批操作提醒横幅', desc: '在输入框上方停靠显示待确认提问卡与权限审批' },
      { key: 'showApiReferenceCost', name: 'API 参考估算费用 ($)', desc: '在上下文与历史用量面板中显示按公开 API 折算的参考金额' }
    ];
    const DEFAULT_REMOTE_LOCAL_PREFS = {
      fontDensity: 'normal',
      chipsRule: 'always',
      chipsSource: 'all',
      showChipsModeToggle: true,
      placeholderMode: 'auto',
      placeholderCustom: '',
      sendKeyMode: 'mod-enter',
      displayScope: 'local',
      displayOverrides: {},
      showMsgRail: true,
      projAutoCollapseHours: 48,
      collapseEmptyProjects: true,
      enableQuotePop: true
    };
    function sanitizeLocalRemotePrefs(raw) {
      const src = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
      const out = {
        fontDensity: (src.fontDensity === 'compact' || src.fontDensity === 'comfortable') ? src.fontDensity : 'normal',
        chipsRule: (src.chipsRule === 'idle' || src.chipsRule === 'empty') ? src.chipsRule : 'always',
        chipsSource: (src.chipsSource === 'prompts' || src.chipsSource === 'suggestions') ? src.chipsSource : 'all',
        showChipsModeToggle: src.showChipsModeToggle !== false,
        placeholderMode: (src.placeholderMode === 'compact' || src.placeholderMode === 'hidden' || src.placeholderMode === 'custom') ? src.placeholderMode : 'auto',
        placeholderCustom: String(src.placeholderCustom || '').slice(0, 80),
        sendKeyMode: src.sendKeyMode === 'enter' ? 'enter' : 'mod-enter',
        displayScope: src.displayScope === 'sync' ? 'sync' : 'local',
        displayOverrides: {},
        showMsgRail: src.showMsgRail !== false,
        projAutoCollapseHours: [0, 24, 48, 168].includes(Number(src.projAutoCollapseHours)) ? Number(src.projAutoCollapseHours) : 48,
        collapseEmptyProjects: src.collapseEmptyProjects !== false,
        enableQuotePop: src.enableQuotePop !== false
      };
      if (src.displayOverrides && typeof src.displayOverrides === 'object' && !Array.isArray(src.displayOverrides)) {
        const allowDispKeys = new Set(['showContextPanel', 'showUsagePanel', 'showQuotaPill', 'showChannelMeta', 'showThinking', 'showQuickChips', 'showComposerTools', 'showApprovals', 'showApiReferenceCost']);
        for (const [k, v] of Object.entries(src.displayOverrides)) {
          if (allowDispKeys.has(k) && typeof v === 'boolean') {
            out.displayOverrides[k] = v;
          }
        }
      }
      return out;
    }
    let localRemotePrefs = (() => {
      try {
        const raw = localStorage.getItem(REMOTE_LOCAL_PREFS_KEY);
        return sanitizeLocalRemotePrefs(raw ? JSON.parse(raw) : null);
      } catch {
        return sanitizeLocalRemotePrefs(null);
      }
    })();
    function getLocalRemotePrefs() {
      return localRemotePrefs;
    }
    function saveLocalRemotePrefs(patch) {
      const nextRaw = {
        ...localRemotePrefs,
        ...(patch && typeof patch === 'object' ? patch : {})
      };
      if (patch && patch.displayOverrides !== undefined) {
        nextRaw.displayOverrides = patch.displayOverrides;
      }
      localRemotePrefs = sanitizeLocalRemotePrefs(nextRaw);
      try { localStorage.setItem(REMOTE_LOCAL_PREFS_KEY, JSON.stringify(localRemotePrefs)); } catch {}
      applyFontDensityPref();
      return localRemotePrefs;
    }
    function applyFontDensityPref() {
      try {
        const d = localRemotePrefs.fontDensity || 'normal';
        if (document.documentElement?.dataset) {
          document.documentElement.dataset.fontDensity = d;
        } else {
          document.documentElement?.setAttribute?.('data-font-density', d);
        }
      } catch {}
    }
    applyFontDensityPref();
    function getProjAutoCollapseHours() {
      return Number(localRemotePrefs?.projAutoCollapseHours ?? 48);
    }
    let quickDirectMode = (() => {
      try { return localStorage.getItem(QUICK_DIRECT_MODE_KEY) !== '0'; } catch { return true; }
    })();
    let lastQuickSendAt = 0;
    const promptDraftState = new Map();
    const promptDockExpandState = new Map();
    let recentModelSwitchLock = null;
    let promptSubmittingSig = '';
    let approvalSubmittingSig = '';
    let optimisticAskFeedback = null;
    const submittedPromptSuppressMap = new Map();
    let queueActionBusy = false;
    let wakeLock = null;
    let wakeWanted = false;
    let pollTimer = null;
    let toastTimer = null;
    let sending = false;
    let stickBottom = true;
    let programmaticScrollTop = null;
    let isMutatingMessagesDom = false;
    let smoothScrollUntil = 0;
    let userScrollIntentUntil = 0;

    // 独立乐观用户消息保活队列：防止发消息后 300ms 轮询尚未落步时被 totalMessages 清理误删
    const pendingOptimisticMsgsByConv = new Map();
    const OPTIMISTIC_MSG_TTL_MS = 25000;
    function normOptimisticText(s) {
      return String(s || '')
        .replace(/\r\n?/g, '\n')
        .replace(/(?:\s*\[附带\s*\d+\s*张图片\]|\s*\[图片附件\]|\s*\[图片\s*×\d+\])+$/g, '')
        .replace(/[\u2066-\u2069\u200b-\u200d\ufeff]/g, '')
        .replace(/\s+/g, ' ')
        .trim();
    }
    function pushPendingOptimisticMsg(convId, entry) {
      const cid = String(convId || '').trim();
      if (!cid || !entry) return;
      const list = pendingOptimisticMsgsByConv.get(cid) || [];
      const normText = normOptimisticText(entry.text);
      const now = Date.now();
      const filtered = list.filter((it) => it && (now - (it.createdAt || 0)) < OPTIMISTIC_MSG_TTL_MS && it.id !== entry.id);
      filtered.push({
        id: entry.id || ('opt-u-' + now),
        role: 'user',
        text: String(entry.text || ''),
        normText,
        ...(Array.isArray(entry.attachments) && entry.attachments.length ? { attachments: entry.attachments } : {}),
        createdAt: now,
        baseUserCount: Number.isFinite(Number(entry.baseUserCount)) ? Number(entry.baseUserCount) : 0
      });
      pendingOptimisticMsgsByConv.set(cid, filtered);
    }
    function reconcilePendingOptimisticMsgs(convId, realMsgs, queuedMsgs) {
      const cid = String(convId || '').trim();
      if (!cid) return [];
      const list = pendingOptimisticMsgsByConv.get(cid);
      if (!Array.isArray(list) || !list.length) return [];
      const now = Date.now();
      const rMsgs = Array.isArray(realMsgs) ? realMsgs : [];
      const qMsgs = Array.isArray(queuedMsgs) ? queuedMsgs : [];
      const kept = [];
      for (const item of list) {
        if (!item || (now - (item.createdAt || 0)) >= OPTIMISTIC_MSG_TTL_MS) continue;
        const matchInReal = rMsgs.filter((m) => m && m.role === 'user' && !/^opt-/i.test(String(m.id || '')) && (
          item.normText ? normOptimisticText(m.text) === item.normText : (Array.isArray(m.attachments) && m.attachments.length > 0)
        )).length;
        const matchInQueued = qMsgs.some((q) => q && !/^opt-/i.test(String(q.messageId || q.id || '')) && (
          item.normText ? normOptimisticText(q.text) === item.normText : Boolean(q.hasMedia || (Array.isArray(q.attachments) && q.attachments.length > 0))
        ));
        if (matchInReal > (item.baseUserCount || 0) || matchInQueued) {
          continue;
        }
        kept.push(item);
      }
      if (kept.length) pendingOptimisticMsgsByConv.set(cid, kept);
      else pendingOptimisticMsgsByConv.delete(cid);
      return kept;
    }

    const $ = (id) => document.getElementById(id);
    const msgEl = $('messages');
    let activeSnapAbort = null;
    const inlinePromptHostNode = $('inline-prompt-host');
    function setMessagesInnerHtmlPreservingPrompt(htmlStr) {
      if (!msgEl) return;
      const host = $('inline-prompt-host') || inlinePromptHostNode;
      const activeEl = document.activeElement;
      const restoreFocus = Boolean(host && activeEl && typeof host.contains === 'function' && host.contains(activeEl));
      const selStart = restoreFocus && typeof activeEl.selectionStart === 'number' ? activeEl.selectionStart : null;
      const selEnd = restoreFocus && typeof activeEl.selectionEnd === 'number' ? activeEl.selectionEnd : null;
      if (host && host.parentNode === msgEl && typeof host.remove === 'function') {
        host.remove();
      }
      isMutatingMessagesDom = true;
      try {
        msgEl.innerHTML = htmlStr;
      } finally {
        isMutatingMessagesDom = false;
      }
      if (host && typeof msgEl.appendChild === 'function') {
        msgEl.appendChild(host);
        if (restoreFocus && typeof activeEl.focus === 'function') {
          try {
            try { activeEl.focus({ preventScroll: true }); } catch { activeEl.focus(); }
            if (selStart !== null && selEnd !== null && typeof activeEl.setSelectionRange === 'function') {
              activeEl.setSelectionRange(selStart, selEnd);
            }
          } catch {}
        }
      }
    }
    try {
      const topbarEl = document.querySelector?.('.topbar');
      if (topbarEl && typeof topbarEl.addEventListener === 'function') {
        topbarEl.addEventListener('touchmove', (e) => {
          if (e && e.cancelable !== false && typeof e.preventDefault === 'function') {
            e.preventDefault();
          }
        }, { passive: false });
      }
    } catch {}

    const isIpadDesktopUa = (() => {
      try {
        return Number(navigator.maxTouchPoints || 0) > 1 && /Mac/i.test(String(navigator.platform || ''));
      } catch {
        return false;
      }
    })();
    function authHeaders(extra) {
      const h = Object.assign({}, extra || {});
      if (pairState.token) h['X-AG-Remote-Token'] = pairState.token;
      if (clientId) h['X-AG-Client-Id'] = clientId;
      if (pageOrderScopeId) h['X-AG-Order-Scope'] = pageOrderScopeId;
      if (deviceId) h['X-AG-Device-Id'] = deviceId;
      if (deviceFp) h['X-AG-Device-Fp'] = deviceFp;
      if (isIpadDesktopUa) h['X-AG-Device-Hint'] = 'iPad';
      return h;
    }

    function fetchWithTimeout(url, init, timeoutMs, externalCtrl) {
      const ms = Number(timeoutMs) > 0 ? Number(timeoutMs) : 5000;
      const ctrl = externalCtrl || (typeof AbortController === 'function' ? new AbortController() : null);
      const timer = ctrl ? setTimeout(() => { try { ctrl.abort(); } catch {} }, ms) : null;
      const opts = Object.assign({}, init || {}, ctrl ? { signal: ctrl.signal } : {});
      return fetch(url, opts).finally(() => {
        if (timer) clearTimeout(timer);
      });
    }

    function nowPerfMs() {
      return (typeof performance === 'object' && typeof performance.now === 'function') ? performance.now() : Date.now();
    }

    async function probeEndpointOnce(ep, timeoutMs) {
      const isHttpsPage = location.protocol === 'https:';
      const cleanUrl = String(ep?.url || '').replace(/\/+$/, '');
      if (!isAllowedClientEndpointUrl(cleanUrl)) {
        return { ok: false, ms: null, reason: 'untrusted', data: null };
      }
      const epIsHttp = cleanUrl.toLowerCase().startsWith('http://');
      const effectiveTimeout = (isHttpsPage && epIsHttp) ? Math.min(600, timeoutMs) : timeoutMs;
      const nonce = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
      const t0 = nowPerfMs();
      try {
        const r = await fetchWithTimeout(cleanUrl + '/api/ping?probe=1&_n=' + encodeURIComponent(nonce) + '&_t=' + Date.now(), {
          headers: authHeaders({ 'X-AG-Probe': '1' }),
          cache: 'no-store'
        }, effectiveTimeout);
        if (r.status === 403) return { ok: false, ms: null, reason: 'disabled', data: null };
        if (!r.ok) return { ok: false, ms: null, reason: (isHttpsPage && epIsHttp) ? 'https_restricted' : 'unreachable', data: null };
        const d = await r.json().catch(() => null);
        if (!d || d.ok !== true) {
          return { ok: false, ms: null, reason: (isHttpsPage && epIsHttp) ? 'https_restricted' : 'unreachable', data: null };
        }
        if (d.nonce && d.nonce !== nonce) {
          return { ok: false, ms: null, reason: 'unreachable', data: null };
        }
        if (d.service !== 'ag-mobile-remote' && !Array.isArray(d.endpoints) && typeof d.port !== 'number') {
          return { ok: false, ms: null, reason: 'unreachable', data: null };
        }
        const ms = Math.max(1, Math.round(nowPerfMs() - t0));
        return { ok: true, ms, reason: 'ok', data: d };
      } catch {
        return { ok: false, ms: null, reason: (isHttpsPage && epIsHttp) ? 'https_restricted' : 'unreachable', data: null };
      }
    }

    async function fetchServerProbeHints(force) {
      try {
        const url = (apiBase || '') + '/api/probe-hints?probe=1' + (force ? '&force=1' : '') + '&_t=' + Date.now();
        const r = await fetchWithTimeout(url, {
          headers: authHeaders({ 'X-AG-Probe': '1' }),
          cache: 'no-store'
        }, 2400);
        if (!r.ok) return null;
        const d = await r.json().catch(() => null);
        return (d && d.ok && d.hints && typeof d.hints === 'object') ? d.hints : null;
      } catch {
        return null;
      }
    }

    function mergeServerHintIntoProbe(res, serverHints, nowTs) {
      const sh = (!res.ok && serverHints && typeof serverHints === 'object') ? serverHints[res.kind] : null;
      if (sh && sh.ok && Number.isFinite(sh.ms)) {
        return {
          kind: res.kind,
          url: res.url,
          ok: true,
          ms: sh.ms,
          reason: 'server_hint',
          via: 'server',
          data: res.data || null,
          testedAt: nowTs
        };
      }
      if (sh && sh.ok === false && sh.reason === 'unreachable') {
        return {
          kind: res.kind,
          url: res.url,
          ok: false,
          ms: null,
          reason: 'unreachable',
          via: 'server',
          data: null,
          testedAt: nowTs
        };
      }
      return {
        kind: res.kind,
        url: res.url,
        ok: Boolean(res.ok),
        ms: res.ok && Number.isFinite(res.ms) ? res.ms : null,
        reason: res.reason || (res.ok ? 'ok' : 'unreachable'),
        via: String(res.via || ''),
        data: res.data || null,
        testedAt: res.testedAt || nowTs
      };
    }

    async function probeEndpointLatency(ep, timeoutMs) {
      const tMs = Number(timeoutMs) > 0 ? Number(timeoutMs) : 1500;
      const p1 = await probeEndpointOnce(ep, tMs);
      if (!p1.ok) {
        return {
          kind: ep.kind,
          url: ep.url,
          ok: false,
          ms: null,
          reason: p1.reason || 'unreachable',
          data: null,
          testedAt: Date.now()
        };
      }
      let bestMs = p1.ms;
      let latestData = p1.data;
      if (p1.ms < 900) {
        const p2 = await probeEndpointOnce(ep, Math.min(700, tMs));
        if (p2.ok && Number.isFinite(p2.ms)) {
          bestMs = Math.min(bestMs, p2.ms);
          if (p2.data) latestData = p2.data;
        }
      }
      return {
        kind: ep.kind,
        url: ep.url,
        ok: true,
        ms: bestMs,
        reason: 'ok',
        data: latestData,
        testedAt: Date.now()
      };
    }

    function isServerHintResult(r) {
      return Boolean(r && (r.via === 'server' || r.reason === 'server_hint'));
    }

    function pickFastestReachable(resultsMap, entries) {
      const order = { lan: 0, tailscale: 1, bonjour: 2, tunnel: 3, loopback: 9 };
      const list = [];
      for (const ep of (entries || [])) {
        if (!ep || !ep.kind) continue;
        const r = resultsMap && resultsMap[ep.kind];
        if (r && r.ok && Number.isFinite(r.ms) && !isServerHintResult(r)) {
          list.push({ kind: ep.kind, url: r.url || ep.url, ms: r.ms, data: r.data || null });
        }
      }
      list.sort((a, b) => (a.ms - b.ms) || ((order[a.kind] ?? 5) - (order[b.kind] ?? 5)));
      return list;
    }

    let navigatingAwayTimer = null;
    function resetNavigationGuard(resumePoll) {
      const wasNavigating = navigatingAway;
      navigatingAway = false;
      clearTimeout(navigatingAwayTimer);
      navigatingAwayTimer = null;
      if (resumePoll && wasNavigating && !document.hidden) {
        schedulePoll();
      }
    }
    function navigateEntryUrl(targetUrl, useReplace) {
      if (navigatingAway) return;
      try {
        const baseHref = (typeof location === 'object' && location && location.href) ? location.href : 'http://localhost/';
        const parsed = new URL(String(targetUrl || ''), baseHref);
        if (!isAllowedClientEndpointUrl(parsed.origin)) return;
      } catch {
        return;
      }
      navigatingAway = true;
      clearTimeout(pollTimer);
      clearTimeout(navigatingAwayTimer);
      navigatingAwayTimer = setTimeout(() => {
        resetNavigationGuard(true);
      }, 6000);
      if (useReplace && typeof location.replace === 'function') {
        location.replace(targetUrl);
      } else {
        location.href = targetUrl;
      }
    }
    try {
      window.addEventListener('pageshow', () => {
        resetNavigationGuard(true);
      });
    } catch {}

    let speedTestBusy = null;
    async function runSpeedTest(opts) {
      const o = opts || {};
      const wantAutoSwitch = Boolean(o.autoSwitch);
      const silent = Boolean(o.silent);
      if (speedTestBusy) {
        await speedTestBusy;
        return speedTestState;
      }
      speedTestBusy = (async () => {
        const entries = getEnabledModeEntries();
        speedTestState.running = true;
        renderModeSwitcherSheet();
        if (!latestSnap) {
          renderModeEntryGate(
            isManualEntry
              ? ('正在通过 ' + getActiveChannelLabel() + ' 连接电脑端…')
              : '正在检测各可用通道速度，自动选择最快通道…'
          );
        }
        const needServerHints = location.protocol === 'https:'
          && entries.some((ep) => String(ep.url || '').toLowerCase().startsWith('http://'));
        const [probed, serverHints] = await Promise.all([
          Promise.all(entries.map((ep) => probeEndpointLatency(ep, o.timeoutMs || 1500))),
          needServerHints ? fetchServerProbeHints(!silent) : Promise.resolve(null)
        ]);
        const nextResults = {};
        let refreshedMeta = false;
        const nowTs = Date.now();
        for (const res of probed) {
          if (!res || !res.kind) continue;
          const merged = mergeServerHintIntoProbe(res, serverHints, nowTs);
          nextResults[merged.kind] = {
            ok: merged.ok,
            ms: merged.ms,
            reason: merged.reason,
            via: merged.via,
            url: merged.url,
            testedAt: merged.testedAt
          };
          const cleanProbeOrigin = String(res.url || '').replace(/\/+$/, '');
          const curPageOrigin = String(location.origin || '').replace(/\/+$/, '');
          const probeTrustedAuthority = Boolean(cleanProbeOrigin && (cleanProbeOrigin === curPageOrigin || serverApprovedOrigins.has(cleanProbeOrigin)));
          if (probeTrustedAuthority && res.data && Array.isArray(res.data.endpoints) && res.data.endpoints.length) {
            const approvedEps = registerServerApprovedEndpoints(res.data.endpoints);
            if (approvedEps.length) {
              pairState.endpoints = approvedEps;
              if (Array.isArray(res.data.hosts)) pairState.hosts = res.data.hosts;
              refreshedMeta = true;
            }
          }
        }
        if (refreshedMeta) saveStoredPair(pairState);
        speedTestState = {
          running: false,
          testedAt: Date.now(),
          results: nextResults
        };
        saveStoredSpeed(speedTestState);
        renderModeSwitcherSheet();

        const ranked = pickFastestReachable(nextResults, entries);
        const best = ranked[0] || null;
        if (!silent) {
          if (best) {
            showToast('⚡ 测速完成：' + formatKindLabel(best.kind) + ' 最快 (' + best.ms + ' ms)');
          } else {
            showToast('测速未连通，请检查当前网络');
          }
        }

        const pageOrigin = String(location.origin || '').replace(/\/+$/, '');
        const curOrigin = String(apiBase || pageOrigin).replace(/\/+$/, '');
        const curKind = detectKindFromOrigin(curOrigin);
        const exactCurRes = Object.values(nextResults).find((r) => r && r.url === curOrigin) || null;
        const kindRes = nextResults[curKind] || null;
        const curRes = exactCurRes || (kindRes && kindRes.url === curOrigin ? kindRes : null);
        const curReachable = Boolean((curRes && curRes.ok) || (!curRes && (isTrustedSecureOrigin(pageOrigin) || isStandalonePwa)));
        const switchOrigin = isTrustedSecureOrigin(pageOrigin) ? pageOrigin : curOrigin;
        const eligibleRanked = ranked.filter(
          (ep) => ep && !isServerHintResult(ep) && !shouldBlockInsecureDowngrade(switchOrigin, ep.url, isStandalonePwa)
        );
        const switchBest = eligibleRanked[0] || null;

        if (wantAutoSwitch && !manualLocked && !isAutoSwitched && switchBest) {
          const sameEntry = switchBest.url === curOrigin || switchBest.kind === curKind;
          const downgradeBlocked = shouldBlockInsecureDowngrade(switchOrigin, switchBest.url, isStandalonePwa);
          const significantlyFaster = !curReachable
            || (curRes && curRes.ok && curKind === 'tunnel' && switchBest.kind !== 'tunnel' && (!curRes.ms || switchBest.ms < curRes.ms))
            || (curRes && curRes.ok && Number.isFinite(curRes.ms) && (curRes.ms - switchBest.ms >= 15) && switchBest.ms <= curRes.ms * 0.75);
          if (!sameEntry && !downgradeBlocked && significantlyFaster) {
            invalidateInflightSnapshotPolls({ skipReschedule: true });
            const targetUrl = buildClientEntryUrl(switchBest.url, { autoSwitched: true });
            navigateEntryUrl(targetUrl, true);
            return speedTestState;
          }
        }

        if (!latestSnap) {
          renderModeEntryGate(
            isManualEntry
              ? ('正在通过 ' + getActiveChannelLabel() + ' 连接电脑端…')
              : (best ? ('最快通道：' + formatKindLabel(best.kind) + ' (' + best.ms + ' ms)，可直接点击进入：') : '当前入口暂未连通，请点击下方已开启的连接方式直接进入：')
          );
        }
        return speedTestState;
      })();
      try {
        return await speedTestBusy;
      } finally {
        speedTestBusy = null;
      }
    }

    let failoverBusy = null;
    async function tryFailoverEndpoint() {
      if (failoverBusy) return failoverBusy;
      const startModeSeq = modeSwitchSeq;
      failoverBusy = (async () => {
        const entries = getEnabledModeEntries();
        const extra = [];
        const seenUrls = new Set(entries.map((e) => e.url));
        for (const ep of (pairState.endpoints || [])) {
          const clean = String(ep?.url || '').replace(/\/+$/, '');
          if (clean && !seenUrls.has(clean)) {
            seenUrls.add(clean);
            extra.push({ url: clean, kind: ep.kind || detectKindFromOrigin(clean) });
          }
        }
        const candidates = entries.concat(extra);
        if (candidates.length <= 1 && !apiBase) return false;
        const needServerHints = location.protocol === 'https:'
          && candidates.some((ep) => String(ep.url || '').toLowerCase().startsWith('http://'));
        const [probed, serverHints] = await Promise.all([
          Promise.all(candidates.map((ep) => probeEndpointLatency(ep, 1600))),
          needServerHints ? fetchServerProbeHints(true) : Promise.resolve(null)
        ]);
        if (startModeSeq !== modeSwitchSeq) return false;
        const nextResults = Object.assign({}, speedTestState.results || {});
        const nowTs = Date.now();
        const mergedList = [];
        for (const res of probed) {
          if (!res || !res.kind) continue;
          const merged = mergeServerHintIntoProbe(res, serverHints, nowTs);
          mergedList.push(merged);
          if (merged.ok || !nextResults[merged.kind]) {
            nextResults[merged.kind] = {
              ok: merged.ok,
              ms: merged.ms,
              reason: merged.reason,
              via: merged.via,
              url: merged.url,
              testedAt: merged.testedAt
            };
          }
        }
        speedTestState = { running: false, testedAt: Date.now(), results: nextResults };
        saveStoredSpeed(speedTestState);
        renderModeSwitcherSheet();

        const order = { lan: 0, tailscale: 1, bonjour: 2, tunnel: 3, loopback: 9 };
        const curOriginFail = String(location.origin || '').replace(/\/+$/, '');
        const winners = mergedList
          .filter((r) => r && r.ok && Number.isFinite(r.ms) && !isServerHintResult(r))
          .sort((a, b) => {
            const aBlock = shouldBlockInsecureDowngrade(curOriginFail, a.url, isStandalonePwa) ? 1 : 0;
            const bBlock = shouldBlockInsecureDowngrade(curOriginFail, b.url, isStandalonePwa) ? 1 : 0;
            if (aBlock !== bBlock) return aBlock - bBlock;
            return (a.ms - b.ms) || ((order[a.kind] ?? 5) - (order[b.kind] ?? 5));
          });
        const winner = winners[0] || null;
        if (!winner) return false;

        if (startModeSeq !== modeSwitchSeq) return false;
        const cleanWinnerOrigin = String(winner.url || '').replace(/\/+$/, '');
        const winnerTrustedAuthority = Boolean(cleanWinnerOrigin && (cleanWinnerOrigin === curOriginFail || serverApprovedOrigins.has(cleanWinnerOrigin)));
        if (winnerTrustedAuthority && Array.isArray(winner.data?.endpoints) && winner.data.endpoints.length) {
          const approvedEps = registerServerApprovedEndpoints(winner.data.endpoints);
          if (approvedEps.length) {
            pairState.endpoints = approvedEps;
            if (Array.isArray(winner.data.hosts)) pairState.hosts = winner.data.hosts;
          }
        }
        saveStoredPair(pairState);
        if (winner.url !== curOriginFail && shouldBlockInsecureDowngrade(curOriginFail, winner.url, isStandalonePwa)) {
          return false;
        }
        if (startModeSeq !== modeSwitchSeq) return false;
        if (location.protocol === 'https:' && winner.url.toLowerCase().startsWith('http://')) {
          navigateEntryUrl(buildClientEntryUrl(winner.url, { autoSwitched: true }), true);
          return true;
        }
        const nextBase = winner.url === String(location.origin || '').replace(/\/+$/, '') ? '' : winner.url;
        const changed = nextBase !== apiBase;
        apiBase = nextBase;
        if (changed) {
          showToast('已自动切至最快通道：' + formatKindLabel(winner.kind) + ' (' + winner.ms + ' ms)');
        }
        return true;
      })();
      try {
        return await failoverBusy;
      } finally {
        failoverBusy = null;
      }
    }

    function getActiveChannelLabel() {
      return formatKindLabel(detectKindFromOrigin(apiBase || location.origin || ''));
    }

    function rankModeEntry(ep) {
      const k = String(ep?.kind || '');
      const u = String(ep?.url || '').toLowerCase();
      if (k === 'tunnel' && !u.includes('.trycloudflare.com')) return 0;
      if (k === 'tailscale' && u.startsWith('https://')) return 1;
      if (k === 'lan') return 2;
      if (k === 'tailscale') return 3;
      if (k === 'bonjour') return 4;
      if (k === 'tunnel') return 5;
      if (k === 'loopback') return 9;
      return 6;
    }

    function getEnabledModeEntries() {
      const byKind = new Map();
      const sorted = [...(pairState.endpoints || [])].sort((a, b) => (Number(a?.priority) || 999) - (Number(b?.priority) || 999));
      const curOriginClean = String(location.origin || '').replace(/\/+$/, '');
      const curOriginKind = detectKindFromOrigin(curOriginClean);
      for (const ep of sorted) {
        if (!ep || !ep.url) continue;
        const k = ep.kind || detectKindFromOrigin(ep.url);
        if (k === 'loopback' && sorted.length > 1 && curOriginKind !== 'loopback') continue;
        if (!byKind.has(k)) {
          byKind.set(k, { url: String(ep.url).replace(/\/+$/, ''), kind: k });
        }
      }
      if (curOriginKind === 'loopback' && curOriginClean && !byKind.has('loopback')) {
        byKind.set('loopback', { url: curOriginClean, kind: 'loopback' });
      }
      if (byKind.size === 0) {
        const curKind = detectKindFromOrigin(location.origin);
        byKind.set(curKind, { url: String(location.origin || '').replace(/\/+$/, ''), kind: curKind });
      }
      return Array.from(byKind.values()).sort((a, b) => rankModeEntry(a) - rankModeEntry(b));
    }

    function formatClockTime(ts) {
      if (!ts) return '';
      const d = new Date(ts);
      if (isNaN(d.getTime())) return '';
      return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') + ':' + String(d.getSeconds()).padStart(2, '0');
    }

    function formatLatencyBadge(kind) {
      if (speedTestState.running) {
        return { cls: 'pending', html: '<span class="mini-spin"></span><span>测速中</span>', serverHint: false };
      }
      const r = speedTestState.results ? speedTestState.results[kind] : null;
      if (!r) return { cls: 'muted', html: '未测速', serverHint: false };
      if (r.ok && Number.isFinite(r.ms)) {
        if (isServerHintResult(r)) {
          return { cls: 'muted', html: esc('仅电脑端参考 · ' + r.ms + ' ms'), serverHint: true };
        }
        const cls = r.ms < 80 ? 'fast' : (r.ms <= 250 ? 'mid' : 'slow');
        return { cls, html: esc(r.ms + ' ms'), serverHint: false };
      }
      if (r.reason === 'https_restricted') return { cls: 'muted', html: '仅电脑端参考（未验证本机直连）', serverHint: true };
      if (r.reason === 'disabled') return { cls: 'err', html: '已停用', serverHint: false };
      return { cls: 'err', html: '不可达', serverHint: false };
    }

    function buildClientEntryUrl(targetBaseUrl, opts) {
      const o = opts || {};
      const cleanBase = String(targetBaseUrl || '').replace(/\/+$/, '');
      const params = [];
      if (pairState.token) params.push('token=' + encodeURIComponent(pairState.token));
      if (pairState.name) params.push('name=' + encodeURIComponent(pairState.name));
      if (deviceId) params.push('did=' + encodeURIComponent(deviceId));
      if (o.autoSwitched && clientId) params.push('bcid=' + encodeURIComponent(clientId));
      if (pairState.hosts?.length) params.push('hosts=' + encodeURIComponent(pairState.hosts.join(',')));
      const encEps = encodeEndpointsClient(pairState.endpoints || []);
      if (encEps) params.push('endpoints=' + encodeURIComponent(encEps));
      if (!o.omitSpeed) {
        const encSpd = encodeSpeedTestClient(speedTestState);
        if (encSpd) params.push('spd=' + encodeURIComponent(encSpd));
      }
      if (o.autoSwitched) {
        params.push('autosw=1');
      } else if (o.manual !== false) {
        params.push('manual=1');
      }
      return cleanBase + '/?' + params.join('&');
    }

    let modeSwitchSeq = 0;
    async function enterConnectionMode(ep) {
      if (!ep || !ep.url) return false;
      const mySeq = ++modeSwitchSeq;
      saveStoredPair(pairState);
      const cleanTarget = String(ep.url).replace(/\/+$/, '');
      if (!isAllowedClientEndpointUrl(cleanTarget)) {
        showToast('已拦截不受信任的目标连接地址');
        return false;
      }
      const cleanPageOrigin = String(location.origin || '').replace(/\/+$/, '');
      const cleanActiveOrigin = String(apiBase || cleanPageOrigin).replace(/\/+$/, '');
      const targetKind = ep.kind || detectKindFromOrigin(cleanTarget);
      const modeName = formatKindLabel(targetKind);
      const isCrossProtocolDowngrade = location.protocol === 'https:' && cleanTarget.toLowerCase().startsWith('http://');

      if (cleanTarget === cleanActiveOrigin && latestSnap) {
        manualLocked = true;
        try { sessionStorage.setItem(MANUAL_LOCK_SESSION_KEY, '1'); } catch {}
        showToast('当前已连接 ' + modeName);
        return true;
      }

      if (isCrossProtocolDowngrade) {
        if (isStandalonePwa) {
          showToast('独立应用窗口内禁止从安全 HTTPS 盲跳至未验证的明文 HTTP（' + modeName + '），以免断连锁死页面');
          return false;
        }
        const targetUrl = buildClientEntryUrl(cleanTarget, { manual: true, omitSpeed: true });
        if (typeof window.open === 'function') {
          try {
            window.open(targetUrl, '_blank', 'noopener,noreferrer');
          } catch {
            showToast('浏览器拦截了新标签页，请允许弹窗后重试（已保留当前连接）');
            return false;
          }
          showToast('已在新标签页打开 ' + modeName + ' 验证（若未弹出请允许弹窗），原页面保留作退路');
          return true;
        }
        if (latestSnap) {
          showToast('当前环境不支持新标签页打开，已保留当前连接');
          return false;
        }
        invalidateInflightSnapshotPolls({ skipReschedule: true });
        lastNavActionSeq += 1;
        if (activeNavAbort) {
          try { activeNavAbort.abort(); } catch {}
          activeNavAbort = null;
        }
        manualLocked = true;
        try { sessionStorage.setItem(MANUAL_LOCK_SESSION_KEY, '1'); } catch {}
        navigateEntryUrl(targetUrl, false);
        return true;
      }

      if (!latestSnap) {
        renderModeEntryGate('正在验证 ' + modeName + ' 连通性…');
      } else {
        showToast('正在验证 ' + modeName + ' 连通性…');
      }
      const probe = await probeEndpointOnce({ url: cleanTarget, kind: targetKind }, 2600);
      if (mySeq !== modeSwitchSeq) return false;
      speedTestState = {
        running: false,
        testedAt: Date.now(),
        results: Object.assign({}, speedTestState.results || {}, {
          [targetKind]: {
            ok: Boolean(probe.ok),
            ms: probe.ok && Number.isFinite(probe.ms) ? probe.ms : null,
            reason: probe.reason || (probe.ok ? 'ok' : 'unreachable'),
            via: 'client',
            url: cleanTarget,
            testedAt: Date.now()
          }
        })
      };
      saveStoredSpeed(speedTestState);
      if (!probe.ok) {
        renderModeSwitcherSheet();
        const curLabel = getActiveChannelLabel();
        const errToast = probe.reason === 'disabled'
          ? (modeName + ' 通道已停用，仍保持当前连接（' + curLabel + '）')
          : ('无法连通 ' + modeName + '，已保留当前连接（' + curLabel + '）');
        showToast(errToast);
        if (!latestSnap) {
          renderModeEntryGate('无法连通 ' + modeName + '，请选择其他可用通道：');
        }
        return false;
      }

      if (probe.data && Array.isArray(probe.data.endpoints) && probe.data.endpoints.length) {
        pairState.endpoints = probe.data.endpoints;
        if (Array.isArray(probe.data.hosts)) pairState.hosts = probe.data.hosts;
      }
      saveStoredPair(pairState);
      manualLocked = true;
      try { sessionStorage.setItem(MANUAL_LOCK_SESSION_KEY, '1'); } catch {}
      invalidateInflightSnapshotPolls({ skipReschedule: true });
      lastNavActionSeq += 1;
      if (activeNavAbort) {
        try { activeNavAbort.abort(); } catch {}
        activeNavAbort = null;
      }
      apiBase = cleanTarget === cleanPageOrigin ? '' : cleanTarget;
      subMetaNoticeActive = true;
      if ($('sub-meta')) {
        $('sub-meta').textContent = '正在通过 ' + modeName + ' 连接…';
        $('sub-meta').hidden = !getEffectiveDisplayConfig(latestSnap).showChannelMeta;
      }
      syncChannelPillUi('online');
      renderModeSwitcherSheet();
      if (latestSnap) {
        showToast('已切换至 ' + modeName + (probe.ms ? ' (' + probe.ms + ' ms)' : ''));
      } else {
        renderModeEntryGate('正在通过 ' + modeName + ' 连接电脑端…');
      }
      void fetchSnapshot();
      return true;
    }

    function renderModeEntryGate(statusText) {
      if (latestSnap) return;
      const entries = getEnabledModeEntries();
      const curOrigin = String(apiBase || location.origin || '').replace(/\/+$/, '');
      const ranked = pickFastestReachable(speedTestState.results, entries);
      const fastestKind = (entries.length > 1 && ranked.length > 0) ? ranked[0].kind : '';
      const btnsHtml = entries.map((ep, idx) => {
        let hostText = ep.url;
        try { hostText = new URL(ep.url).host; } catch {}
        const isCurrent = ep.url === curOrigin;
        const badge = formatLatencyBadge(ep.kind);
        if (badge.serverHint) hostText += ' · 未验证本机直连';
        const fastPill = (fastestKind && ep.kind === fastestKind && !badge.serverHint) ? ' <span class="mode-pill fast">最快</span>' : '';
        return '<button class="mode-entry-btn' + (isCurrent ? ' active' : '') + '" data-mode-idx="' + idx + '" type="button">'
          + '<span class="mode-entry-left">'
          + '<span class="mode-entry-name">' + esc(formatKindLabel(ep.kind)) + fastPill + '</span>'
          + '<span class="mode-entry-host">' + esc(hostText) + '</span>'
          + '</span>'
          + '<span class="mode-entry-right">'
          + '<span class="lat-badge ' + badge.cls + '">' + badge.html + '</span>'
          + '<span class="mode-entry-tag">' + (isCurrent ? '当前 →' : '进入 →') + '</span>'
          + '</span>'
          + '</button>';
      }).join('');
      const modeInlineHost = $('inline-prompt-host') || inlinePromptHostNode;
      if (modeInlineHost) {
        modeInlineHost.hidden = true;
        modeInlineHost.innerHTML = '';
        if (modeInlineHost.dataset) modeInlineHost.dataset.promptSig = '';
      }
      setMessagesInnerHtmlPreservingPrompt('<div id="mode-entry-panel" class="mode-entry-card">'
        + '<div id="mode-entry-status" class="mode-entry-title">' + esc(statusText || '请选择或等待连接方式进入：') + '</div>'
        + '<div class="mode-entry-list">' + btnsHtml + '</div>'
        + '</div>');
      msgEl.querySelectorAll('.mode-entry-btn').forEach((btn) => {
        btn.onclick = () => {
          const ep = entries[Number(btn.dataset.modeIdx)];
          if (ep) enterConnectionMode(ep);
        };
      });
    }

    function configureSheetChrome(cfg) {
      const c = cfg || {};
      activeSheetKind = c.kind || '';
      const sheetCardEl = $('sheet-backdrop')?.querySelector?.('.sheet') || null;
      if (sheetCardEl) {
        sheetCardEl.setAttribute?.('data-sheet-kind', activeSheetKind);
        sheetCardEl.classList?.toggle?.('model-picker-sheet', /^model/.test(activeSheetKind));
      }
      $('sheet-title-text').textContent = c.title || '选择选项';
      const subEl = $('sheet-sub-text');
      if (subEl) {
        if (c.subText) {
          subEl.hidden = false;
          subEl.textContent = c.subText;
        } else {
          subEl.hidden = true;
          subEl.textContent = '';
        }
      }
      const backBtn = $('sheet-back-btn');
      if (backBtn) {
        if (typeof c.onBack === 'function') {
          backBtn.hidden = false;
          backBtn.onclick = (ev) => {
            ev?.stopPropagation?.();
            c.onBack();
          };
        } else {
          backBtn.hidden = true;
          backBtn.onclick = null;
        }
      }
      const actBtn = $('sheet-action-btn');
      if (actBtn) {
        if (c.showSpeed) {
          actBtn.hidden = false;
          actBtn.disabled = Boolean(c.speedDisabled);
          actBtn.innerHTML = c.speedHtml || '⚡ 测速';
          actBtn.onclick = typeof c.onSpeedClick === 'function' ? c.onSpeedClick : null;
        } else {
          actBtn.hidden = true;
          actBtn.disabled = false;
          actBtn.onclick = null;
        }
      }
      const defBtn = $('sheet-default-model-btn');
      if (defBtn) {
        if (c.showAction) {
          defBtn.hidden = false;
          defBtn.disabled = Boolean(c.actionDisabled);
          defBtn.innerHTML = c.actionHtml || '切到默认';
          defBtn.classList?.toggle?.('is-secondary', c.actionVariant === 'secondary');
          if (c.actionTitle) {
            defBtn.title = String(c.actionTitle);
            defBtn.setAttribute?.('aria-label', String(c.actionAriaLabel || c.actionTitle));
          } else {
            defBtn.title = '';
            defBtn.removeAttribute?.('aria-label');
          }
          defBtn.onclick = typeof c.onActionClick === 'function' ? c.onActionClick : null;
        } else {
          defBtn.hidden = true;
          defBtn.disabled = false;
          defBtn.classList?.remove?.('is-secondary');
          defBtn.title = '';
          defBtn.removeAttribute?.('aria-label');
          defBtn.onclick = null;
        }
      }
    }

    let stageCleanupSeq = 0;
    let stageCleanupTimer = null;
    function cancelDeferredStageCleanup() {
      stageCleanupSeq += 1;
      if (stageCleanupTimer) {
        clearTimeout(stageCleanupTimer);
        stageCleanupTimer = null;
      }
    }

    function closeSheet() {
      cancelDeferredStageCleanup();
      activeSheetKind = '';
      activeSheetState = null;
      const backBtn = $('sheet-back-btn');
      if (backBtn) {
        backBtn.hidden = true;
        backBtn.onclick = null;
      }
      const actBtn = $('sheet-action-btn');
      if (actBtn) {
        actBtn.hidden = true;
        actBtn.disabled = false;
        actBtn.onclick = null;
      }
      const defBtn = $('sheet-default-model-btn');
      if (defBtn) {
        defBtn.hidden = true;
        defBtn.disabled = false;
        defBtn.classList?.remove?.('is-secondary');
        defBtn.title = '';
        defBtn.removeAttribute?.('aria-label');
        defBtn.onclick = null;
      }
      const listEl = $('sheet-list');
      if (listEl && typeof handleSheetListClick === 'function') {
        listEl.onclick = handleSheetListClick;
      }
      const backdrop = $('sheet-backdrop');
      if (backdrop && backdrop.contains(document.activeElement)) {
        try { document.activeElement.blur(); } catch {}
      }
      if (backdrop) backdrop.hidden = true;
      if (typeof resetModalSheetShift === 'function') resetModalSheetShift();
      if (typeof syncViewportHeight === 'function') syncViewportHeight();
    }

    function renderModeSwitcherSheet() {
      const backdrop = $('sheet-backdrop');
      if (!backdrop || backdrop.hidden || activeSheetKind !== 'mode') return;
      const entries = getEnabledModeEntries();
      const curOrigin = String(apiBase || location.origin || '').replace(/\/+$/, '');
      const ranked = pickFastestReachable(speedTestState.results, entries);
      const fastestKind = (entries.length > 1 && ranked.length > 0) ? ranked[0].kind : '';

      const subMsg = speedTestState.running
        ? '⏳ 正在检测各通道延迟…'
        : (speedTestState.testedAt > 0
            ? ('最近测速 ' + formatClockTime(speedTestState.testedAt) + ' · 延迟仅供参考')
            : '尚未测速 · 点击右侧「测速」获取延迟参考');

      configureSheetChrome({
        kind: 'mode',
        title: '切换连接方式',
        subText: subMsg,
        showSpeed: true,
        speedDisabled: Boolean(speedTestState.running),
        speedHtml: speedTestState.running ? '<span class="mini-spin"></span><span>测速中…</span>' : '⚡ 测速',
        onSpeedClick: (ev) => {
          ev.stopPropagation();
          void runSpeedTest({ autoSwitch: false, silent: false });
        },
        onBack: null
      });

      const listEl = $('sheet-list');
      let hasQuickTunnel = false;
      const rowsHtml = entries.map((ep, idx) => {
        let hostText = ep.url;
        try { hostText = new URL(ep.url).host; } catch {}
        const isCurrent = ep.url === curOrigin;
        const isQuickTunnelEp = ep.kind === 'tunnel' && String(hostText || '').toLowerCase().endsWith('.trycloudflare.com');
        if (isQuickTunnelEp) hasQuickTunnel = true;
        const badge = formatLatencyBadge(ep.kind);
        if (badge.serverHint) hostText += ' · 未验证本机直连';
        const pills = ((fastestKind && ep.kind === fastestKind && !badge.serverHint) ? '<span class="mode-pill fast">最快</span>' : '')
          + (isCurrent ? '<span class="mode-pill cur">当前</span>' : '')
          + (isQuickTunnelEp ? '<span class="mode-pill warn">临时域名</span>' : '');
        return '<button class="sheet-opt' + (isCurrent ? ' active' : '') + '" data-idx="' + idx + '" type="button">'
          + '<span class="sheet-opt-left">'
          + '<span class="sheet-opt-top"><span>' + esc(formatKindLabel(ep.kind)) + '</span>' + pills + '</span>'
          + '<span class="sheet-opt-host">' + esc(hostText) + '</span>'
          + '</span>'
          + '<span class="sheet-opt-right">'
          + '<span class="lat-badge ' + badge.cls + '">' + badge.html + '</span>'
          + (isCurrent ? '<span>✓</span>' : '')
          + '</span>'
          + '</button>';
      }).join('');
      const footNoteHtml = hasQuickTunnel
        ? '<div class="sheet-foot-note">提示：.trycloudflare.com 为免登录一次性临时域名，电脑热更新、重启或休眠断网后旧网址会永久失效并换新；长期使用建议优先选 Tailscale HTTPS、局域网或自定义固定域名。</div>'
        : '';
      listEl.innerHTML = rowsHtml + footNoteHtml;
      listEl.onclick = (e) => {
        const btn = e.target?.closest?.('.sheet-opt');
        if (!btn) return;
        const ep = entries[Number(btn.dataset.idx)];
        closeSheet();
        if (ep) enterConnectionMode(ep);
      };
    }

    function formatShortChannelLabel(rawUrl) {
      const u = String(rawUrl || '').trim().toLowerCase();
      const k = detectKindFromOrigin(u);
      if (k === 'tailscale') return u.startsWith('https://') ? 'TS HTTPS' : 'Tailscale';
      if (k === 'tunnel') return '隧道';
      if (k === 'bonjour') return 'Bonjour';
      return '局域网';
    }

    function syncChannelPillUi(state) {
      const btn = $('btn-channel-pill');
      const lbl = $('channel-pill-label');
      if (!btn || !lbl) return;
      const st = state || (latestSnap ? 'online' : 'connecting');
      btn.classList?.toggle?.('is-offline', st === 'offline');
      btn.classList?.toggle?.('is-connecting', st === 'connecting');
      const curOrigin = apiBase || location.origin || '';
      if (st === 'offline') {
        lbl.textContent = '切通道';
        btn.title = '连接已断开，点击切换连接方式';
        btn.setAttribute?.('aria-label', '连接已断开，点击切换连接方式');
      } else if (st === 'connecting') {
        lbl.textContent = '连接中';
        btn.title = '正在连接，点击切换连接方式 (' + formatKindLabel(detectKindFromOrigin(curOrigin)) + ')';
        btn.setAttribute?.('aria-label', '切换连接方式');
      } else {
        const shortName = formatShortChannelLabel(curOrigin);
        lbl.textContent = shortName;
        btn.title = '当前通道：' + formatKindLabel(detectKindFromOrigin(curOrigin)) + '，点击切换';
        btn.setAttribute?.('aria-label', '当前通道：' + shortName + '，点击切换');
      }
    }

    function pickDirectFallbackHintEndpoint() {
      const curOrigin = String(apiBase || location.origin || '').replace(/\/+$/, '');
      const entries = getEnabledModeEntries().filter((ep) => ep && ep.url && ep.url !== curOrigin);
      if (!entries.length) return null;
      const rank = (ep) => {
        const u = String(ep.url || '').toLowerCase();
        if (ep.kind === 'tailscale' && u.startsWith('https://')) return 0;
        if (ep.kind === 'lan') return 1;
        if (ep.kind === 'tailscale') return 2;
        if (ep.kind === 'bonjour') return 3;
        return 9;
      };
      entries.sort((a, b) => rank(a) - rank(b));
      const best = entries[0];
      return best && best.kind !== 'tunnel' ? best : null;
    }

    function openModeSwitcherSheet() {
      closeTopDrawers();
      const entries = getEnabledModeEntries();
      if (!entries.length) return;
      activeSheetKind = 'mode';
      $('sheet-backdrop').hidden = false;
      renderModeSwitcherSheet();
      if (speedTestState.testedAt === 0 && !speedTestState.running) {
        void runSpeedTest({ autoSwitch: false, silent: true });
      }
    }

    let subMetaNoticeActive = true;
    let remoteShowApiRefCost = true;
    $('sub-meta').textContent = '正在连接 · ' + getActiveChannelLabel();
    $('sub-meta').hidden = false;
    $('sub-meta').onclick = openModeSwitcherSheet;
    syncChannelPillUi('connecting');
    if ($('btn-channel-pill')) {
      $('btn-channel-pill').onclick = () => {
        closeTopDrawers();
        openModeSwitcherSheet();
      };
    }
    if ($('btn-mode-switcher')) {
      $('btn-mode-switcher').addEventListener('click', () => {
        if (!isLeftSidebarDocked()) closeDrawer();
        openModeSwitcherSheet();
      });
    }

    const appEl = document.querySelector('.app');
    function isAppleTouchWebKit() {
      try {
        const nav = window.navigator || {};
        const ua = String(nav.userAgent || '');
        if (/iPhone|iPad|iPod/i.test(ua)) return true;
        if (nav.platform === 'MacIntel' && Number(nav.maxTouchPoints || 0) > 1) return true;
        if (nav.standalone === true) return true;
      } catch {}
      return false;
    }
    let isStandalonePwa = false;
    let isAppleStandalonePwa = false;
    try {
      isStandalonePwa = Boolean(
        window.navigator?.standalone === true ||
        (typeof window.matchMedia === 'function' && window.matchMedia('(display-mode: standalone)').matches)
      );
      isAppleStandalonePwa = Boolean(isStandalonePwa && isAppleTouchWebKit());
      document.documentElement?.classList?.toggle?.('is-standalone', isStandalonePwa);
      document.documentElement?.classList?.toggle?.('apple-standalone', isAppleStandalonePwa);
      document.body?.classList?.toggle?.('is-standalone', isStandalonePwa);
    } catch {}

