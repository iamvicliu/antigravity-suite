const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { buildMobileAppHtml } = require('../mobile-remote');

function createRemoteQuotaSandbox(usagePayload) {
  const lsStore = new Map();
  const ssStore = new Map();
  const byId = {};

  const parseTabButtons = (htmlStr) => {
    const out = [];
    const re = /data-quota-tab="([^"]+)"/g;
    let m;
    while ((m = re.exec(htmlStr)) !== null) out.push(m[1]);
    return out;
  };
  const parseAttrButtons = (htmlStr, attr) => {
    const out = [];
    const re = new RegExp(`${attr}="([^"]+)"`, 'g');
    let m;
    while ((m = re.exec(htmlStr)) !== null) out.push(m[1]);
    return out;
  };

    const parseAttrMatches = (htmlStr, attr) => {
      const out = [];
      const re = new RegExp(`${attr}="([^"]+)"`, 'g');
      let m;
      while ((m = re.exec(htmlStr)) !== null) out.push(m[1]);
      return out;
    };
    const makeEl = (id = '', extra = {}) => {
      const listeners = new Map();
      const el = {
        id,
        hidden: Boolean(extra.hidden),
        innerHTML: '',
        textContent: '',
        value: '',
        dataset: {},
        style: { setProperty() {}, removeProperty() {}, getPropertyValue: () => '' },
        attrs: {},
        classList: {
          _set: new Set(),
          add(c) { this._set.add(c); },
          remove(c) { this._set.delete(c); },
          toggle(c, f) { if (f === undefined) { if (this._set.has(c)) this._set.delete(c); else this._set.add(c); } else if (f) this._set.add(c); else this._set.delete(c); },
          contains(c) { return this._set.has(c); }
        },
        setAttribute(k, v) { el.attrs[k] = String(v); },
        getAttribute(k) { return el.attrs[k] ?? null; },
        contains: () => false,
        closest: () => null,
        appendChild() {},
        insertBefore() {},
        remove() {},
        querySelector: () => null,
        querySelectorAll(sel) {
          if (!el.innerHTML) return [];
          const attrMap = {
            '[data-quota-tab]': 'data-quota-tab',
            '.usage-src-btn': 'data-src',
            '[data-proj-range]': 'data-proj-range',
            '[data-proj-id]': 'data-proj-id',
            '[data-proj-more]': 'data-proj-more'
          };
          const attr = attrMap[sel];
          if (!attr) return [];
          return parseAttrMatches(el.innerHTML, attr).map((val) => {
            const cacheKey = `${el.id}:${sel}:${val}`;
            if (!byId[cacheKey]) {
              byId[cacheKey] = makeEl(cacheKey);
              byId[cacheKey].setAttribute(attr, val);
            }
            return byId[cacheKey];
          });
        },
        addEventListener(ev, fn) {
          if (!listeners.has(ev)) listeners.set(ev, []);
          listeners.get(ev).push(fn);
        },
        removeEventListener() {},
        dispatchEvent(evObj) {
          for (const fn of (listeners.get(evObj?.type) || [])) fn(evObj);
        },
        click() {
          const ev = { type: 'click', target: el, stopPropagation() {}, preventDefault() {} };
          if (typeof el.onclick === 'function') el.onclick(ev);
          el.dispatchEvent(ev);
        }
      };
      return el;
    };

  for (const id of [
    'status-dot', 'conv-title', 'conv-project-badge', 'sub-meta', 'conn-banner', 'conn-banner-msg',
    'quota-main', 'ctx-badge', 'ctx-top-val', 'model-inline-label', 'perm-inline-label',
    'btn-new-chat', 'new-chat-label', 'btn-follow-desktop', 'btn-context-panel',
    'btn-quota', 'btn-drawer', 'btn-left-dock-toggle', 'fv-dock-btn', 'btw-dock-btn', 'agents-dock-btn',
    'fv-close-btn', 'btw-close-btn', 'agents-close-btn', 'btn-files-panel',
    'chips', 'approval-dock', 'queue-dock', 'messages', 'conv-list',
    'context-drawer', 'quota-drawer', 'drawer-backdrop', 'drawer-panel',
    'file-viewer-backdrop', 'btw-backdrop', 'agents-backdrop', 'btn-btw-panel', 'btn-agents-panel',
    'sheet-backdrop', 'proj-modal-backdrop', 'channel-pill-label', 'btn-channel-pill',
    'prompt', 'btn-send', 'toast', 'btn-proj-toggle-archived'
  ]) {
    byId[id] = makeEl(id, {
      hidden: ['context-drawer', 'quota-drawer', 'file-viewer-backdrop', 'btw-backdrop', 'agents-backdrop', 'sheet-backdrop', 'proj-modal-backdrop', 'conn-banner', 'toast'].includes(id)
    });
  }

  const timers = new Set();
  const sandbox = {
    console, URL, URLSearchParams, Math, Date, JSON, Promise, Set, Map, RegExp, Array, Object, Number, String, Boolean,
    encodeURIComponent, decodeURIComponent, parseInt, parseFloat, isNaN, isFinite,
    navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', maxTouchPoints: 5, serviceWorker: null },
    location: { origin: 'http://127.0.0.1:18765', href: 'http://127.0.0.1:18765/?t=tokp', search: '?t=tokp', pathname: '/', hash: '', protocol: 'http:', reload() {} },
    history: { replaceState() {} },
    localStorage: {
      getItem: (k) => (lsStore.has(k) ? lsStore.get(k) : null),
      setItem: (k, v) => { lsStore.set(String(k), String(v)); },
      removeItem: (k) => { lsStore.delete(String(k)); }
    },
    sessionStorage: {
      getItem: (k) => (ssStore.has(k) ? ssStore.get(k) : null),
      setItem: (k, v) => { ssStore.set(String(k), String(v)); },
      removeItem: (k) => { ssStore.delete(String(k)); }
    },
    document: {
      documentElement: makeEl('html'),
      body: makeEl('body'),
      activeElement: null,
      getElementById: (id) => {
        if (!byId[id]) byId[id] = makeEl(id);
        return byId[id];
      },
      querySelector: () => makeEl('__q'),
      querySelectorAll: () => [],
      createElement: (tag) => makeEl(tag),
      addEventListener() {},
      removeEventListener() {}
    },
    matchMedia: () => ({ matches: false, addEventListener() {}, addListener() {} }),
    innerWidth: 390,
    innerHeight: 844,
    visualViewport: null,
    setTimeout: (fn, ms) => { const t = setTimeout(fn, Math.min(Number(ms) || 0, 20)); if (t.unref) t.unref(); timers.add(t); return t; },
    clearTimeout: (t) => clearTimeout(t),
    setInterval: (fn, ms) => { const t = setInterval(fn, Math.max(Number(ms) || 50, 50)); if (t.unref) t.unref(); timers.add(t); return t; },
    clearInterval: (t) => clearInterval(t),
    fetch: async (reqUrl) => {
      const u = String(reqUrl || '');
      if (u.includes('/api/usage')) {
        return { ok: true, status: 200, json: async () => ({ ok: true, data: usagePayload }) };
      }
      return { ok: true, status: 200, json: async () => ({ ok: true, entries: [], items: [] }) };
    }
  };
  sandbox.window = sandbox;
  sandbox.addEventListener = () => {};
  sandbox.removeEventListener = () => {};

  const html = buildMobileAppHtml();
  const mainScript = html.match(/<script>([\s\S]*?)<\/script>/)[1];
  const tailIdx = mainScript.lastIndexOf('})();');
  const hookedScript = mainScript.slice(0, tailIdx) +
    '\nglobalThis.__testProj = { openTopDrawer, renderSnapshot, applyRemoteDisplayConfig, getQuotaTab: () => quotaDrawerTab, computeProjectUsageView };\n' +
    mainScript.slice(tailIdx);
  vm.runInNewContext(hookedScript, sandbox);

  return {
    byId,
    api: sandbox.__testProj,
    dispose() {
      for (const t of timers) clearTimeout(t);
      for (const t of timers) clearInterval(t);
    }
  };
}

test('remote #quota-drawer supports 3-tab Quota/Usage/Projects, 2-tab Usage/Projects, filtering and conversation expansion', async () => {
  const usagePayload = {
    summary: { todayTokens: 500, totalTokens: 1500 },
    dailyMap: { '2026-12-10': { total: 500, input: 100, cache: 300, output: 100, steps: 2 } },
    projectUsage: {
      version: '1.0.0',
      todayKey: '2026-12-10',
      projects: [
        {
          id: 'proj-alpha',
          name: 'proj-alpha',
          archived: false,
          special: false,
          conversations: [
            {
              id: 'conv-1',
              title: 'Alpha live chat',
              source: 'desktop',
              archived: false,
              subagentCount: 2,
              lastActiveDate: '2026-12-10',
              ranges: {
                all: { total: 500, input: 100, cache: 300, output: 100, steps: 2, costUSD: 0.01 },
                today: { total: 500, input: 100, cache: 300, output: 100, steps: 2, costUSD: 0.01 }
              }
            },
            {
              id: 'conv-2',
              title: 'Alpha archived cli chat',
              source: 'cli',
              archived: true,
              subagentCount: 0,
              lastActiveDate: '2026-12-01',
              ranges: {
                all: { total: 400, input: 200, cache: 100, output: 100, steps: 1, costUSD: 0.02 }
              }
            }
          ]
        },
        {
          id: 'proj-beta',
          name: 'proj-beta',
          archived: true,
          special: false,
          conversations: [
            {
              id: 'conv-3',
              title: 'Beta legacy task',
              source: 'desktop',
              archived: true,
              subagentCount: 0,
              lastActiveDate: '2026-11-10',
              ranges: {
                all: { total: 600, input: 300, cache: 200, output: 100, steps: 3, costUSD: 0.03 }
              }
            }
          ]
        }
      ]
    }
  };

  const env = createRemoteQuotaSandbox(usagePayload);
  try {
    const baseSnap = {
      ok: true,
      sessionId: 'conv-1',
      title: 'Alpha live chat',
      quota: { gemini: { remainingFraction: 0.8 }, claude: { remainingFraction: 0.9 } },
      displayConfig: { showQuotaPill: true, showUsagePanel: true, showContextPanel: true },
      showApiReferenceCost: true,
      projects: [{ id: 'proj-alpha', name: 'proj-alpha', folderPaths: ['/Users/demo/proj-alpha'] }],
      conversations: [{ id: 'conv-1', title: 'Alpha live chat', projectId: 'proj-alpha', projectName: 'proj-alpha', status: 'idle' }],
      messages: []
    };
    env.api.renderSnapshot(baseSnap);
    env.byId['btn-quota'].click();

    const drawer = env.byId['quota-drawer'];
    assert.ok(drawer.innerHTML.includes('data-quota-tab="quota"'));
    assert.ok(drawer.innerHTML.includes('data-quota-tab="usage"'));
    assert.ok(drawer.innerHTML.includes('data-quota-tab="projects"'));

    // 切换到「项目」Tab 并触发 /api/usage 拉取
    const projTabBtn = drawer.querySelectorAll('[data-quota-tab]').find((b) => b.getAttribute('data-quota-tab') === 'projects');
    projTabBtn.click();
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(env.api.getQuotaTab(), 'projects');
    assert.ok(drawer.innerHTML.includes('proj-alpha'));
    assert.ok(drawer.innerHTML.includes('proj-beta'));
    assert.ok(drawer.innerHTML.includes('已归档'));

    // 点击项目行展开名下对话（含归档与子代理徽标）
    const projBtn = drawer.querySelectorAll('[data-proj-id]').find((b) => b.getAttribute('data-proj-id') === 'proj-alpha');
    projBtn.click();
    assert.ok(drawer.innerHTML.includes('Alpha live chat'));
    assert.ok(drawer.innerHTML.includes('Alpha archived cli chat'));
    assert.ok(drawer.innerHTML.includes('+2子代理'));

    // 切换时间范围到「今日」 -> 仅保留 conv-1
    const todayBtn = drawer.querySelectorAll('[data-proj-range]').find((b) => b.getAttribute('data-proj-range') === 'today');
    todayBtn.click();
    assert.ok(drawer.innerHTML.includes('Alpha live chat'));
    assert.equal(drawer.innerHTML.includes('proj-beta'), false);

    // 切回「全部」，点击「含归档」关闭归档对话
    const allBtn = drawer.querySelectorAll('[data-proj-range]').find((b) => b.getAttribute('data-proj-range') === 'all');
    allBtn.click();
    env.byId['btn-proj-toggle-archived'].click();
    assert.equal(drawer.innerHTML.includes('Alpha archived cli chat'), false);
    assert.equal(drawer.innerHTML.includes('proj-beta'), false);

    // 关闭配额胶囊仅留用量面板 -> 保留「用量 | 项目」2 个 Tab
    env.api.applyRemoteDisplayConfig({ ...baseSnap, displayConfig: { showQuotaPill: false, showUsagePanel: true } });
    assert.equal(drawer.innerHTML.includes('data-quota-tab="quota"'), false);
    assert.ok(drawer.innerHTML.includes('data-quota-tab="usage"'));
    assert.ok(drawer.innerHTML.includes('data-quota-tab="projects"'));
  } finally {
    env.dispose();
  }
});
