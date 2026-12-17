'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const {
  createZhTranslator,
  splitTextForTranslate,
  shouldTranslateEnglishParagraph
} = require('../src/shared/zh-translator');
const {
  createRemoteHttpHandler,
  buildMobileAppHtml,
  extractMessagesFromTrajectorySteps,
  createConversationHistoryManager
} = require('../mobile-remote');
const { createWebPushManager } = require('../remote-web-push');

function makeTempDir(prefix = 'ag-thought-tr-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function requestJson(port, reqPath, { method = 'GET', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const rawBody = body !== null ? (typeof body === 'string' ? body : JSON.stringify(body)) : null;
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path: reqPath,
        method,
        headers: {
          ...(rawBody !== null ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(rawBody) } : {}),
          ...headers
        }
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try { json = JSON.parse(text); } catch {}
          resolve({ status: res.statusCode, text, json });
        });
      }
    );
    req.on('error', reject);
    if (rawBody !== null) req.write(rawBody);
    req.end();
  });
}

function createMiniDomEnv() {
  const VOID_TAGS = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
  const docListeners = new Map();
  const winListeners = new Map();
  const kebabToCamel = (k) => k.replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());

  function parseAttrs(raw) {
    const map = new Map();
    const re = /([:@\w-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>/]+)))?/g;
    let m;
    while ((m = re.exec(raw)) !== null) {
      map.set(m[1], m[2] ?? m[3] ?? m[4] ?? '');
    }
    return map;
  }

  function decodeHtmlEntities(s) {
    return String(s || '')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&amp;/g, '&');
  }

  function matchSingleSelector(node, sel) {
    if (!node || !node.tagName || node.tagName === '#text' || node.tagName === '#root') return false;
    const s = sel.trim();
    if (!s) return false;
    const parts = s.match(/([#.]?[A-Za-z0-9_-]+|\[[^\]]+\])/g);
    if (!parts || parts.join('') !== s) return false;
    for (const part of parts) {
      if (part.startsWith('#')) {
        if (node.id !== part.slice(1)) return false;
      } else if (part.startsWith('.')) {
        if (!node.classList.contains(part.slice(1))) return false;
      } else if (part.startsWith('[')) {
        const inner = part.slice(1, -1);
        const eqIdx = inner.indexOf('=');
        if (eqIdx < 0) {
          if (!node.hasAttribute(inner.trim())) return false;
        } else {
          const k = inner.slice(0, eqIdx).trim();
          const v = inner.slice(eqIdx + 1).trim().replace(/^["']|["']$/g, '');
          const actual = k === 'class' ? node.className : node.getAttribute(k);
          if (actual !== v) return false;
        }
      } else if (node.tagName.toLowerCase() !== part.toLowerCase()) {
        return false;
      }
    }
    return true;
  }

  function matchesSelector(node, selector) {
    if (!node || !selector) return false;
    return String(selector).split(',').map((x) => x.trim()).filter(Boolean).some((part) => {
      if (!part.includes(' ')) return matchSingleSelector(node, part);
      const segs = part.split(/\s+/).filter(Boolean);
      if (!matchSingleSelector(node, segs[segs.length - 1])) return false;
      let anc = node.parentElement;
      let idx = segs.length - 2;
      while (anc && idx >= 0) {
        if (matchSingleSelector(anc, segs[idx])) idx--;
        anc = anc.parentElement;
      }
      return idx < 0;
    });
  }

  let inParseDepth = 0;

  function makeNode(tagName) {
    const attrs = new Map();
    const listeners = new Map();
    const classSet = new Set();
    let innerHtmlVal = '';
    let textVal = '';
    let openVal = false;
    let toggleQueued = false;
    function scheduleDetailsToggle(prev, next) {
      if (prev === next || inParseDepth > 0 || tagName.toUpperCase() !== 'DETAILS') return;
      if (toggleQueued) return;
      toggleQueued = true;
      Promise.resolve().then(() => {
        toggleQueued = false;
        if (!node.parentElement) return;
        node.dispatchEvent({ type: 'toggle', target: node, bubbles: false });
      });
    }
    const datasetObj = new Proxy({}, {
      get(_, prop) {
        const attrKey = 'data-' + String(prop).replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());
        return attrs.has(attrKey) ? attrs.get(attrKey) : undefined;
      },
      set(_, prop, val) {
        const attrKey = 'data-' + String(prop).replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());
        attrs.set(attrKey, String(val));
        return true;
      }
    });
    const styleObj = new Proxy({}, {
      get(target, prop) {
        if (prop === 'setProperty') return (k, v) => { target[k] = String(v); };
        if (prop === 'removeProperty') return (k) => { delete target[k]; };
        return target[prop] ?? '';
      },
      set(target, prop, val) { target[prop] = String(val); return true; }
    });

    const node = {
      nodeType: tagName === '#text' ? 3 : 1,
      tagName: tagName.toUpperCase(),
      children: [],
      parentElement: null,
      style: styleObj,
      dataset: datasetObj,
      scrollTop: 0,
      scrollHeight: 600,
      clientHeight: 500,
      offsetTop: 0,
      offsetHeight: 40,
      value: '',
      get disabled() { return attrs.has('disabled'); },
      set disabled(v) { if (v) attrs.set('disabled', ''); else attrs.delete('disabled'); },
      checked: false,
      get id() { return attrs.get('id') || ''; },
      set id(v) { attrs.set('id', String(v || '')); },
      get className() { return Array.from(classSet).join(' '); },
      set className(v) {
        classSet.clear();
        for (const c of String(v || '').split(/\s+/).filter(Boolean)) classSet.add(c);
        attrs.set('class', node.className);
      },
      get hidden() { return attrs.has('hidden'); },
      set hidden(v) { if (v) attrs.set('hidden', ''); else attrs.delete('hidden'); },
      get open() { return openVal; },
      set open(v) {
        const prev = openVal;
        openVal = Boolean(v);
        if (openVal) attrs.set('open', '');
        else attrs.delete('open');
        scheduleDetailsToggle(prev, openVal);
      },
      classList: {
        add(...names) { names.forEach((n) => n && classSet.add(n)); attrs.set('class', node.className); },
        remove(...names) { names.forEach((n) => classSet.delete(n)); attrs.set('class', node.className); },
        toggle(name, force) {
          const on = force === undefined ? !classSet.has(name) : Boolean(force);
          if (on) classSet.add(name); else classSet.delete(name);
          attrs.set('class', node.className);
          return on;
        },
        contains(name) { return classSet.has(name); }
      },
      setAttribute(k, v) {
        const key = String(k);
        const val = String(v ?? '');
        attrs.set(key, val);
        if (key === 'class') node.className = val;
        if (key === 'open') {
          const prev = openVal;
          openVal = true;
          scheduleDetailsToggle(prev, true);
        }
      },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) {
        attrs.delete(k);
        if (k === 'open') {
          const prev = openVal;
          openVal = false;
          scheduleDetailsToggle(prev, false);
        }
        if (k === 'class') classSet.clear();
      },
      appendChild(ch) {
        if (!ch) return ch;
        if (ch.nodeType === 11) {
          for (const item of [...ch.children]) node.appendChild(item);
          ch.children = [];
          return ch;
        }
        ch.parentElement = node;
        node.children.push(ch);
        return ch;
      },
      insertBefore(newNode, refNode) {
        if (!refNode) return node.appendChild(newNode);
        const idx = node.children.indexOf(refNode);
        if (idx < 0) return node.appendChild(newNode);
        newNode.parentElement = node;
        node.children.splice(idx, 0, newNode);
        return newNode;
      },
      remove() {
        if (!node.parentElement) return;
        const idx = node.parentElement.children.indexOf(node);
        if (idx >= 0) node.parentElement.children.splice(idx, 1);
        node.parentElement = null;
      },
      get nextSibling() {
        if (!node.parentElement) return null;
        const idx = node.parentElement.children.indexOf(node);
        return (idx >= 0 && idx + 1 < node.parentElement.children.length) ? node.parentElement.children[idx + 1] : null;
      },
      get nextElementSibling() {
        let cur = node.nextSibling;
        while (cur && cur.nodeType !== 1) cur = cur.nextSibling;
        return cur || null;
      },
      get textContent() {
        if (node.nodeType === 3) return textVal;
        if (!node.children.length) return textVal;
        return node.children.map((c) => c.textContent).join('');
      },
      set textContent(v) {
        textVal = String(v ?? '');
        node.children = [];
      },
      get innerText() { return node.textContent; },
      set innerText(v) { node.textContent = v; },
      get innerHTML() {
        if (node.children.length) {
          return node.children.map((c) => c.outerHTML || c.textContent).join('');
        }
        return innerHtmlVal;
      },
      set innerHTML(html) {
        innerHtmlVal = String(html ?? '');
        node.children = [];
        textVal = '';
        parseHtmlInto(node, innerHtmlVal);
      },
      get outerHTML() {
        if (node.nodeType === 3) return textVal;
        const t = node.tagName.toLowerCase();
        const attrStr = Array.from(attrs.entries()).map(([k, v]) => ` ${k}="${v}"`).join('');
        return `<${t}${attrStr}>${node.innerHTML}</${t}>`;
      },
      closest(sel) {
        let cur = node;
        while (cur) {
          if (matchesSelector(cur, sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = (cur) => {
          for (const ch of cur.children) {
            if (ch.nodeType === 1 && matchesSelector(ch, sel)) out.push(ch);
            walk(ch);
          }
        };
        walk(node);
        return out;
      },
      querySelector(sel) { return node.querySelectorAll(sel)[0] || null; },
      getElementById(id) {
        const walk = (cur) => {
          for (const ch of cur.children) {
            if (ch.id === id) return ch;
            const hit = walk(ch);
            if (hit) return hit;
          }
          return null;
        };
        return walk(node);
      },
      addEventListener(type, fn, opts) {
        const capture = typeof opts === 'boolean' ? opts : Boolean(opts && opts.capture);
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push({ fn, capture });
      },
      removeEventListener(type, fn, opts) {
        const capture = typeof opts === 'boolean' ? opts : Boolean(opts && opts.capture);
        const arr = listeners.get(type);
        if (!arr) return;
        const idx = arr.findIndex((item) => item.fn === fn && item.capture === capture);
        if (idx >= 0) arr.splice(idx, 1);
      },
      _emitDirect(type, ev, phaseCapture = false) {
        for (const entry of [...(listeners.get(type) || [])]) {
          if (Boolean(entry.capture) === Boolean(phaseCapture)) {
            entry.fn.call(node, ev);
          }
        }
        if (!phaseCapture && type === 'click' && typeof node.onclick === 'function') node.onclick(ev);
      },
      dispatchEvent(ev = {}) {
        const target = ev.target || node;
        ev.target = target;
        ev.stopPropagation = ev.stopPropagation || (() => { ev._stopped = true; });
        ev.preventDefault = ev.preventDefault || (() => { ev._prevented = true; });
        const path = [];
        let cur = target;
        while (cur) {
          path.push(cur);
          cur = cur.parentElement;
        }
        for (let i = path.length - 1; i >= 0 && !ev._stopped; i--) {
          ev.currentTarget = path[i];
          path[i]._emitDirect(ev.type, ev, true);
        }
        if (ev.bubbles !== false) {
          for (let i = 0; i < path.length && !ev._stopped; i++) {
            ev.currentTarget = path[i];
            path[i]._emitDirect(ev.type, ev, false);
          }
        } else if (!ev._stopped) {
          ev.currentTarget = target;
          target._emitDirect(ev.type, ev, false);
        }
        return !ev._prevented;
      },
      click() { node.dispatchEvent({ type: 'click' }); },
      focus() { doc.activeElement = node; },
      blur() { if (doc.activeElement === node) doc.activeElement = doc.body; },
      scrollIntoView() {},
      scrollTo(opts) { if (opts && typeof opts.top === 'number') node.scrollTop = opts.top; },
      getBoundingClientRect() { return { left: 16, top: 64, width: 320, height: 48, right: 336, bottom: 112 }; }
    };
    return node;
  }

  function parseHtmlInto(rootNode, html) {
    inParseDepth += 1;
    try {
      const cleaned = String(html || '').replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');
      const tokenRe = /<!--[\s\S]*?-->|<\/([a-zA-Z0-9-]+)\s*>|<([a-zA-Z0-9-]+)([^>]*?)(\/?)>|([^<]+)/g;
      const stack = [rootNode];
      let m;
      while ((m = tokenRe.exec(cleaned)) !== null) {
        if (m[0].startsWith('<!--')) continue;
        if (m[1]) {
          const closeTag = m[1].toLowerCase();
          for (let i = stack.length - 1; i >= 1; i--) {
            if (stack[i].tagName.toLowerCase() === closeTag) {
              stack.length = i;
              break;
            }
          }
          continue;
        }
        if (m[2]) {
          const tag = m[2].toLowerCase();
          const el = makeNode(tag);
          const attrMap = parseAttrs(m[3] || '');
          for (const [k, v] of attrMap.entries()) el.setAttribute(k, decodeHtmlEntities(v));
          stack[stack.length - 1].appendChild(el);
          if (!m[4] && !VOID_TAGS.has(tag)) stack.push(el);
          continue;
        }
        if (m[5]) {
          const txtNode = makeNode('#text');
          txtNode.textContent = decodeHtmlEntities(m[5]);
          stack[stack.length - 1].appendChild(txtNode);
        }
      }
    } finally {
      inParseDepth -= 1;
    }
  }

  const doc = {
    documentElement: makeNode('html'),
    head: makeNode('head'),
    body: makeNode('body'),
    activeElement: null,
    createElement(tag) { return makeNode(tag); },
    createDocumentFragment() {
      const f = makeNode('#fragment');
      f.nodeType = 11;
      return f;
    },
    getElementById(id) { return doc.body.getElementById(id) || doc.head.getElementById(id); },
    querySelector(sel) { return doc.body.querySelector(sel) || doc.head.querySelector(sel); },
    querySelectorAll(sel) { return doc.body.querySelectorAll(sel); },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const arr = docListeners.get(type);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    },
    execCommand() { return false; }
  };
  doc.activeElement = doc.body;
  doc.documentElement.appendChild(doc.head);
  doc.documentElement.appendChild(doc.body);

  const lsMap = new Map();
  const ssMap = new Map();
  const makeStorage = (map) => ({
    get length() { return map.size; },
    key(i) { return Array.from(map.keys())[i] ?? null; },
    getItem(k) { return map.has(k) ? map.get(k) : null; },
    setItem(k, v) { map.set(String(k), String(v)); },
    removeItem(k) { map.delete(String(k)); }
  });

  const win = {
    document: doc,
    innerWidth: 1280,
    innerHeight: 800,
    visualViewport: { height: 800, offsetTop: 0, addEventListener() {} },
    navigator: { userAgent: 'Macintosh', platform: 'MacIntel', maxTouchPoints: 0 },
    location: { pathname: '/', search: '?token=demo-tok-1', protocol: 'http:', origin: 'http://127.0.0.1:0', reload() {} },
    history: { replaceState() {} },
    localStorage: makeStorage(lsMap),
    sessionStorage: makeStorage(ssMap),
    AbortController,
    URL,
    URLSearchParams,
    matchMedia: (q) => ({ matches: /pointer:\s*fine|hover:\s*hover|min-width/.test(q), media: q, addEventListener() {}, addListener() {} }),
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const arr = winListeners.get(type);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    },
    getSelection() { return null; },
    requestAnimationFrame(fn) { return setTimeout(() => fn(Date.now()), 0); }
  };
  win.window = win;
  win.self = win;

  const sandbox = vm.createContext({
    ...win,
    console,
    Date,
    Math,
    JSON,
    Map,
    Set,
    WeakSet,
    Promise,
    Error,
    Number,
    String,
    Boolean,
    Array,
    Object,
    RegExp,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
    setTimeout,
    clearTimeout,
    encodeURIComponent,
    decodeURIComponent,
    CSS: { escape: (v) => String(v || '').replace(/["\\]/g, '\\$&') }
  });
  return { doc, win, sandbox, lsMap, ssMap };
}

test('zh-translator: 共享缓存命中、去重、分片拼装与条目/字节硬上限淘汰', async () => {
  const tmpDir = makeTempDir('ag-zh-mod-');
  const cachePath = path.join(tmpDir, 'zh-translation-cache.json');
  let fetchCalls = 0;

  try {
    assert.equal(shouldTranslateEnglishParagraph('Sample English reasoning paragraph here.'), true);
    assert.equal(shouldTranslateEnglishParagraph('已经有足够中文了 English ok'), false);
    assert.equal(splitTextForTranslate('a'.repeat(2500), 1200).length, 3);

    const trA = createZhTranslator({
      cachePath,
      maxEntries: 5,
      pruneKeepEntries: 4,
      maxBytes: 260,
      fetchChunk: async (chunk) => {
        fetchCalls += 1;
        return `译:${chunk}`;
      }
    });

    const batch1 = await trA.translateBatchToZh([
      'First sample reasoning block for unit test.',
      'First sample reasoning block for unit test.',
      'Second sample reasoning block for unit test.'
    ]);
    assert.equal(fetchCalls, 2);
    assert.equal(batch1.stats.cached, 0);
    assert.equal(batch1.stats.translated, 2);
    assert.equal(batch1.translations['First sample reasoning block for unit test.'], '译:First sample reasoning block for unit test.');

    // 另一实例自动读取持久化缓存，不重复发起外部翻译
    const trB = createZhTranslator({
      cachePath,
      maxEntries: 5,
      pruneKeepEntries: 4,
      maxBytes: 260,
      fetchChunk: async () => {
        fetchCalls += 1;
        return 'should-not-call';
      }
    });
    const batch2 = await trB.translateBatchToZh(['First sample reasoning block for unit test.']);
    assert.equal(fetchCalls, 2);
    assert.equal(batch2.stats.cached, 1);

    // 触发字节上限淘汰：包含引号、反斜杠与换行等高转义开销字符，并校验实际落盘文件字节大小严格 <= maxBytes
    await trA.translateBatchToZh([
      'Third "quoted" \\backslash\\\nline break sample paragraph.',
      'Fourth "escaped"\t\n"block" \\path\\sample\\paragraph text.',
      'Fifth "nested" \\escaped\\\nparagraph text with newlines.'
    ]);
    const stats = trA.getCacheStats();
    const diskBytes = fs.statSync(cachePath).size;
    assert.ok(diskBytes <= 260, `实际序列化落盘字节 ${diskBytes} 不得超过硬上限 260`);
    assert.equal(stats.approxBytes, diskBytes, '内存统计字节应与实际 JSON 序列化磁盘字节完全一致');
    assert.ok(stats.entries >= 1 && stats.entries <= 4);

    // 超过 maxItemChars (4000) 时严禁静默截断充当返回键/缓存键
    const hugeSingleLine = 'Longword '.repeat(560).trim(); // > 4500 字符
    assert.ok(hugeSingleLine.length > 4000);
    const rejRes = await trA.translateBatchToZh([hugeSingleLine]);
    assert.equal(rejRes.stats.rejected, 1);
    assert.equal(rejRes.stats.total, 0);
    assert.equal(Object.keys(rejRes.translations).length, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('POST /api/translate-thoughts & 通知摘要纯思考兜底: 鉴权、CSRF/参数校验与缓存复用', async () => {
  const tmpDir = makeTempDir('ag-http-tr-');
  const cachePath = path.join(tmpDir, 'zh-translation-cache.json');
  const demoToken = 'demo-tr-token-0123456789';
  let translateCalls = 0;

  const zhTranslator = createZhTranslator({
    cachePath,
    fetchChunk: async (chunk) => {
      translateCalls += 1;
      if (chunk.includes('FAIL_CASE')) throw new Error('upstream timeout');
      return `中文(${chunk})`;
    }
  });
  zhTranslator.setCachedTranslation('Cached reasoning summary from desktop.', '来自桌面的缓存思考摘要。');

  const convList = [
    { id: 'conv-thought-only', title: 'Thought Only Chat', projectId: 'proj-a', status: 'idle', stepCount: 4, updatedAt: Date.now(), completedUnread: true }
  ];
  const catStore = {
    isSideQuestionId: () => false,
    isSubagentId: () => false,
    listConversations: () => ({ conversations: convList }),
    getCachedTrajectoryMeta: () => ({ status: 'idle', archived: false }),
    invalidateWaitingProbe: () => {}
  };

  let sentPushEvents = [];
  const handler = createRemoteHttpHandler(
    { port: 0, token: demoToken, hostName: 'demo-host' },
    {
      allowPrivateOnly: true,
      configDir: tmpDir,
      catalogStore: catStore,
      zhTranslator,
      callLanguageServer: async (method) => {
        if (method === 'GetCascadeTrajectorySteps') {
          return {
            steps: [
              { type: 'CORTEX_STEP_TYPE_USER_INPUT', userInput: { userResponse: 'sample question' } },
              {
                type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
                status: 'CORTEX_STEP_STATUS_DONE',
                plannerResponse: {
                  thinking: 'Cached reasoning summary from desktop.',
                  response: '\n'
                }
              }
            ]
          };
        }
        return {};
      },
      fetchSnapshot: async () => ({
        ok: true,
        sessionId: 'conv-thought-only',
        activeConversationId: 'conv-thought-only',
        historySource: 'trajectory',
        totalMessages: 2,
        messagesStartIndex: 0,
        projects: [{ id: 'proj-a', name: 'proj-a', workspacePaths: ['/Users/demo/proj-a'] }],
        conversations: convList,
        messages: [
          { msgIndex: 0, role: 'user', text: 'sample question' },
          { msgIndex: 1, role: 'assistant', text: '', thoughtLabel: '思考过程', thoughtText: 'Cached reasoning summary from desktop.' }
        ]
      }),
      sendWebPushNotification: async (ev) => { sentPushEvents.push(ev); }
    }
  );
  const srv = http.createServer(handler);
  let port = 0;

  try {
    await new Promise((resolve, reject) => {
      srv.once('error', reject);
      srv.listen(0, '127.0.0.1', () => {
        port = srv.address().port;
        resolve();
      });
    });

    // 1. 未鉴权 401
    const unauth = await requestJson(port, '/api/translate-thoughts', {
      method: 'POST',
      body: { texts: ['Sample English paragraph for testing.'] }
    });
    assert.equal(unauth.status, 401);

    // 2. CSRF 跨源 Cookie 拦截 403
    const csrfBad = await requestJson(port, '/api/translate-thoughts', {
      method: 'POST',
      headers: { Cookie: `ag_remote_token=${demoToken}`, Origin: 'https://evil.example.com' },
      body: { texts: ['Sample English paragraph for testing.'] }
    });
    assert.equal(csrfBad.status, 403);

    const authHeaders = { Cookie: `ag_remote_token=${demoToken}`, Origin: `http://127.0.0.1:${port}` };

    // 3. 参数校验 400
    const badBody = await requestJson(port, '/api/translate-thoughts', {
      method: 'POST',
      headers: authHeaders,
      body: { texts: 'invalid' }
    });
    assert.equal(badBody.status, 400);

    // 4. 正常翻译 + 去重 + 40 条上限 + 单项失败降级
    const longInput = Array.from({ length: 45 }, (_, i) => `Sample thought segment number ${i}.`);
    longInput.push('Sample thought segment number 0.');
    const okRes = await requestJson(port, '/api/translate-thoughts', {
      method: 'POST',
      headers: authHeaders,
      body: { texts: longInput }
    });
    assert.equal(okRes.status, 200);
    assert.equal(okRes.json?.ok, true);
    assert.equal(okRes.json?.stats?.total, 40);
    assert.equal(translateCalls, 40);
    assert.equal(okRes.json?.translations?.['Sample thought segment number 0.'], '中文(Sample thought segment number 0.)');

    // 失败降级不崩溃
    const failRes = await requestJson(port, '/api/translate-thoughts', {
      method: 'POST',
      headers: authHeaders,
      body: { texts: ['FAIL_CASE English paragraph here.'] }
    });
    assert.equal(failRes.status, 200);
    assert.equal(failRes.json?.stats?.failed, 1);

    // 超 4000 字符单段明确返回 400 拒绝，不返回截断错位键
    const overLimitRes = await requestJson(port, '/api/translate-thoughts', {
      method: 'POST',
      headers: authHeaders,
      body: { texts: ['Sentence without newline '.repeat(200).trim()] }
    });
    assert.equal(overLimitRes.status, 400);
    assert.equal(overLimitRes.json?.ok, false);
    assert.equal(overLimitRes.json?.stats?.rejected, 1);

    // 5. 纯思考无正文轮触发通知摘要兜底（优先使用已缓存中文）
    const snapRes = await requestJson(port, `/api/snapshot?token=${demoToken}`, { headers: authHeaders });
    assert.equal(snapRes.status, 200);
    const matchedConv = (snapRes.json?.conversations || []).find((c) => c.id === 'conv-thought-only');
    assert.ok(matchedConv?.lastReplyPreview?.includes('思考：来自桌面的缓存思考摘要。'), `实际摘要: ${matchedConv?.lastReplyPreview}`);
  } finally {
    try { srv.closeAllConnections?.(); } catch {}
    try { await new Promise((r) => srv.close(r)); } catch {}
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('通知与 Web Push 摘要: 上一轮正文 + 本轮用户输入 + 本轮空正文纯思考时严格按最新轮次返回缓存中文思考摘要且零外网请求', async () => {
  const tmpDir = makeTempDir('ag-push-turn-');
  const cachePath = path.join(tmpDir, 'zh-translation-cache.json');
  const pushStatePath = path.join(tmpDir, 'remote-push-state.json');
  const demoToken = 'demo-push-turn-tok-1';
  let externalFetchCount = 0;

  const zhTranslator = createZhTranslator({
    cachePath,
    fetchChunk: async () => {
      externalFetchCount += 1;
      throw new Error('should not call external translate API during notification preview');
    }
  });
  const activeThoughtEn = 'Current turn reasoning conclusion without visible reply.';
  const activeThoughtZh = '本轮思考结论（无正文输出，来自中文缓存）。';
  const bgThoughtEn = 'Background conversation turn two reasoning without body.';
  const bgThoughtZh = '后台会话第二轮中文缓存思考摘要。';
  zhTranslator.setCachedTranslation(activeThoughtEn, activeThoughtZh);
  zhTranslator.setCachedTranslation(bgThoughtEn, bgThoughtZh);

  const webPushManager = createWebPushManager({
    getStateFilePath: () => pushStatePath
  });
  // 开启 Web Push 通知开关与预览
  webPushManager.updatePrefs({ enabled: true, showPreview: true, notifyCompleted: true, notifyWaiting: true });
  const observedEvents = [];
  const origObserve = webPushManager.observeCatalogItems.bind(webPushManager);
  const spyWebPushManager = {
    ...webPushManager,
    observeCatalogItems(items, nowMs, callOpts) {
      const res = origObserve(items, nowMs, callOpts);
      if (Array.isArray(res?.events) && res.events.length) {
        observedEvents.push(...res.events);
      }
      return res;
    }
  };

  let nowTs = Date.now();
  let bgConvState = {
    id: 'conv-bg-turn2',
    title: 'Background Turn 2',
    projectId: 'proj-a',
    status: 'running',
    stepCount: 3,
    updatedAt: nowTs,
    completedUnread: false
  };
  let useEmptyUserStep = false;
  let activeMsgsVariant = 'with-user';

  const catStore = {
    isSideQuestionId: () => false,
    isSubagentId: () => false,
    listConversations: () => ({ conversations: [] }),
    getCachedTrajectoryMeta: () => ({ status: 'idle', archived: false }),
    invalidateWaitingProbe: () => {}
  };

  const handler = createRemoteHttpHandler(
    { port: 0, token: demoToken, hostName: 'demo-host' },
    {
      allowPrivateOnly: true,
      configDir: tmpDir,
      catalogStore: catStore,
      zhTranslator,
      webPushManager: spyWebPushManager,
      callLanguageServer: async (method, params) => {
        if (method === 'GetCascadeTrajectorySteps' && params?.cascadeId === 'conv-bg-turn2') {
          return {
            steps: [
              {
                type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
                status: 'CORTEX_STEP_STATUS_DONE',
                plannerResponse: { response: 'Old turn body reply should never leak.' }
              },
              useEmptyUserStep
                ? { type: 'CORTEX_STEP_TYPE_USER_INPUT', userInput: {} }
                : { type: 'CORTEX_STEP_TYPE_USER_INPUT', userInput: { userResponse: 'Turn 2 question' } },
              {
                type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
                status: 'CORTEX_STEP_STATUS_DONE',
                plannerResponse: { thinking: bgThoughtEn, response: '\n' }
              }
            ]
          };
        }
        return {};
      },
      fetchSnapshot: async () => ({
        ok: true,
        sessionId: 'conv-active-turn2',
        activeConversationId: 'conv-active-turn2',
        historySource: 'trajectory',
        totalMessages: activeMsgsVariant === 'with-user' ? 4 : 2,
        messagesStartIndex: 0,
        projects: [{ id: 'proj-a', name: 'proj-a', workspacePaths: ['/Users/demo/proj-a'] }],
        conversations: [
          {
            id: 'conv-active-turn2',
            title: 'Active Turn 2',
            projectId: 'proj-a',
            status: 'idle',
            stepCount: 4,
            updatedAt: nowTs,
            completedUnread: true
          },
          { ...bgConvState }
        ],
        messages: activeMsgsVariant === 'with-user'
          ? [
              { msgIndex: 0, role: 'user', text: 'Turn 1 question' },
              { msgIndex: 1, role: 'assistant', text: 'Previous turn body text.' },
              { msgIndex: 2, role: 'user', text: 'Turn 2 question' },
              { msgIndex: 3, role: 'assistant', text: '', thoughtLabel: '思考过程', thoughtText: activeThoughtEn, thoughts: [activeThoughtEn] }
            ]
          : [
              { msgIndex: 0, role: 'assistant', text: 'Previous turn body text.' },
              { msgIndex: 1, role: 'assistant', text: '', thoughtLabel: '思考过程', thoughtText: activeThoughtEn, thoughts: [activeThoughtEn] }
            ]
      })
    }
  );
  const srv = http.createServer(handler);
  let port = 0;

  try {
    await new Promise((resolve, reject) => {
      srv.once('error', reject);
      srv.listen(0, '127.0.0.1', () => {
        port = srv.address().port;
        resolve();
      });
    });

    const authHeaders = { Cookie: `ag_remote_token=${demoToken}`, Origin: `http://127.0.0.1:${port}` };

    // 1. 首次轮询：建立 running 基线，同时验证活跃会话「上一轮正文 + 本轮用户输入 + 本轮空正文纯思考」只提取本轮思考摘要
    const snap1 = await requestJson(port, `/api/snapshot?token=${demoToken}`, { headers: authHeaders });
    assert.equal(snap1.status, 200);
    const activeConv1 = (snap1.json?.conversations || []).find((c) => c.id === 'conv-active-turn2');
    assert.equal(activeConv1?.lastReplyPreview, `思考：${activeThoughtZh}`);
    assert.equal(activeConv1?.lastReplyPreview?.includes('Previous turn body text.'), false);

    // 1b. 即便消息列表中缺少 user 边界，最新空正文纯思考也不会被前一条助手正文覆盖
    activeMsgsVariant = 'without-user';
    const snap1b = await requestJson(port, `/api/snapshot?token=${demoToken}`, { headers: authHeaders });
    assert.equal(snap1b.status, 200);
    const activeConv1b = (snap1b.json?.conversations || []).find((c) => c.id === 'conv-active-turn2');
    assert.equal(activeConv1b?.lastReplyPreview, `思考：${activeThoughtZh}`);

    // 2. 后台会话从 running 转为 idle + completedUnread: true（含上一轮正文 + 本轮用户输入 + 本轮纯思考步骤）
    bgConvState = {
      ...bgConvState,
      status: 'idle',
      stepCount: 4,
      updatedAt: nowTs + 2000,
      completedUnread: true
    };
    const snap2 = await requestJson(port, `/api/snapshot?token=${demoToken}`, { headers: authHeaders });
    assert.equal(snap2.status, 200);
    const bgConv2 = (snap2.json?.conversations || []).find((c) => c.id === 'conv-bg-turn2');
    assert.equal(bgConv2?.lastReplyPreview, `思考：${bgThoughtZh}`);
    assert.equal(bgConv2?.lastReplyPreview?.includes('Old turn body reply should never leak.'), false);

    // 验证真实 Web Push 完成事件负载已采用本轮中文思考摘要
    const completedEvt = observedEvents.find((ev) => ev?.conversationId === 'conv-bg-turn2' && ev?.type === 'completed');
    assert.ok(completedEvt, 'running -> idle 应触发 completed Web Push 事件');
    assert.ok(
      String(completedEvt.body || '').includes(`思考：${bgThoughtZh}`),
      `Web Push 通知正文应命中本轮缓存中文思考摘要，实际: ${completedEvt.body}`
    );
    assert.equal(String(completedEvt.body || '').includes('Old turn body reply should never leak.'), false);

    // 3. 当 step 中 USER_INPUT 为空壳触发原始 step 回扫路径时，仍不得越界返回上一轮正文
    useEmptyUserStep = true;
    bgConvState = {
      ...bgConvState,
      stepCount: 5,
      updatedAt: nowTs + 4000,
      completedUnread: true
    };
    const snap3 = await requestJson(port, `/api/snapshot?token=${demoToken}`, { headers: authHeaders });
    assert.equal(snap3.status, 200);
    const bgConv3 = (snap3.json?.conversations || []).find((c) => c.id === 'conv-bg-turn2');
    assert.equal(bgConv3?.lastReplyPreview, `思考：${bgThoughtZh}`);
    assert.equal(externalFetchCount, 0, '通知与推送摘要构造全过程严禁发起外网翻译请求');
  } finally {
    try { srv.closeAllConnections?.(); } catch {}
    try { await new Promise((r) => srv.close(r)); } catch {}
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('前端 UI 交互: 全部思考默认折叠且按需点击译文、纯思考无正文豁免隐藏、原文切换与切会话中止', async () => {
  const html = buildMobileAppHtml();
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  const bodyMatch = html.match(/<body>([\s\S]*?)<script>/);
  assert.ok(scriptMatch && bodyMatch);
  assert.doesNotThrow(() => new vm.Script(scriptMatch[1]));

  const env = createMiniDomEnv();
  env.doc.body.innerHTML = bodyMatch[1];

  let timerSeq = 1;
  const activeTimers = new Map();
  env.sandbox.setTimeout = (fn, ms) => {
    const id = timerSeq++;
    activeTimers.set(id, { fn, ms });
    return id;
  };
  env.sandbox.clearTimeout = (id) => { activeTimers.delete(id); };
  env.win.setTimeout = env.sandbox.setTimeout;
  env.win.clearTimeout = env.sandbox.clearTimeout;

  let activeConvId = 'sess-1';
  let translateRequests = [];
  let holdTranslate = null;
  let translatedAbortedCount = 0;

  const sess1Snap = {
    ok: true,
    serverBootId: 'boot-tr-1',
    serverBootAt: 1000,
    snapSeq: 1,
    sessionId: 'sess-1',
    activeConversationId: 'sess-1',
    historySource: 'trajectory',
    busy: false,
    displayConfig: { showThinking: false, showContextPanel: true, showUsagePanel: true, showQuotaPill: true, showChannelMeta: true, showSidebar: true, showQuickChips: true, showComposerTools: true, showApprovals: true },
    totalMessages: 2,
    messagesStartIndex: 0,
    projects: [{ id: 'proj-a', name: 'proj-a', workspacePaths: ['/Users/demo/proj-a'] }],
    conversations: [
      { id: 'sess-1', projectId: 'proj-a', title: 'Chat 1', active: true, status: 'idle', updatedAt: 2000 },
      { id: 'sess-2', projectId: 'proj-a', title: 'Chat 2', active: false, status: 'idle', updatedAt: 1500 }
    ],
    messages: [
      {
        msgIndex: 0,
        role: 'assistant',
        text: 'Normal reply text.',
        html: '<p>Normal reply text.</p>',
        thoughtLabel: '思考过程',
        thoughtText: 'First ordinary thinking block for normal reply.',
        thoughts: ['First ordinary thinking block for normal reply.'],
        thoughtCount: 1
      },
      {
        msgIndex: 1,
        role: 'assistant',
        text: '',
        html: '',
        thoughtLabel: '思考过程',
        thoughtText: 'Step one analytical reasoning output here.\n\nStep two final answer inside thought.',
        thoughts: ['Step one analytical reasoning output here.', 'Step two final answer inside thought.'],
        thoughtCount: 2
      }
    ]
  };

  const sess2Snap = {
    ...sess1Snap,
    snapSeq: 2,
    sessionId: 'sess-2',
    activeConversationId: 'sess-2',
    title: 'Chat 2',
    conversations: [
      { id: 'sess-1', projectId: 'proj-a', title: 'Chat 1', active: false, status: 'idle', updatedAt: 2000 },
      { id: 'sess-2', projectId: 'proj-a', title: 'Chat 2', active: true, status: 'idle', updatedAt: 2500 }
    ],
    messages: [
      {
        msgIndex: 0,
        role: 'assistant',
        text: '',
        html: '',
        thoughtLabel: '思考过程',
        thoughtText: 'Session two thought-only content pending translation.',
        thoughts: ['Session two thought-only content pending translation.'],
        thoughtCount: 1
      }
    ]
  };

  env.sandbox.fetch = async (url, init = {}) => {
    const u = new URL(String(url), 'http://127.0.0.1');
    const headers = { get: (k) => (String(k).toLowerCase() === 'content-type' ? 'application/json' : '') };
    if (u.pathname === '/api/snapshot') {
      return { ok: true, status: 200, headers, json: async () => (activeConvId === 'sess-1' ? sess1Snap : sess2Snap) };
    }
    if (u.pathname === '/api/translate-thoughts') {
      const body = JSON.parse(String(init.body || '{}'));
      translateRequests.push(body.texts || []);
      const sig = init.signal;
      if (sig && typeof sig.addEventListener === 'function') {
        sig.addEventListener('abort', () => { translatedAbortedCount += 1; });
      }
      if (holdTranslate) {
        const g = holdTranslate;
        holdTranslate = null;
        await Promise.race([
          g.promise,
          new Promise((_, rej) => {
            if (sig?.aborted) rej(new Error('Aborted'));
            else sig?.addEventListener?.('abort', () => rej(new Error('Aborted')));
          })
        ]);
      }
      if (sig?.aborted) {
        throw new Error('Aborted');
      }
      const out = {};
      for (const t of (body.texts || [])) {
        out[t] = `【译文】${t}`;
      }
      return { ok: true, status: 200, headers, json: async () => ({ ok: true, translations: out }) };
    }
    if (u.pathname === '/api/action') {
      const body = JSON.parse(String(init.body || '{}'));
      if (body.action === 'switch-conversation') {
        if (body.id === 'sess-2') {
          activeConvId = 'sess-2';
          sess2Snap.snapSeq = 11;
          return { ok: true, status: 200, headers, json: async () => ({ ok: true, actionResult: { ok: true }, snapshot: sess2Snap }) };
        }
        if (body.id === 'sess-1') {
          activeConvId = 'sess-1';
          sess1Snap.snapSeq = 12;
          return { ok: true, status: 200, headers, json: async () => ({ ok: true, actionResult: { ok: true }, snapshot: sess1Snap }) };
        }
      }
      return { ok: true, status: 200, headers, json: async () => ({ ok: true, actionResult: { ok: true } }) };
    }
    return { ok: true, status: 200, headers, json: async () => ({ ok: true }) };
  };

  vm.runInContext(scriptMatch[1], env.sandbox);
  await new Promise((r) => setTimeout(r, 40));

  // 1. body 处于 hide-thinking，msgIndex=1 为 .is-thought-only-final（豁免隐藏摘要），但所有思考框均默认折叠且零自动翻译请求
  assert.equal(env.doc.body.classList.contains('hide-thinking'), true);
  const msgEl = env.doc.getElementById('messages');
  const cards = msgEl.querySelectorAll('.msg.assistant');
  assert.equal(cards.length, 2);
  assert.equal(cards[0].classList.contains('is-thought-only-final'), false);
  assert.equal(cards[1].classList.contains('is-thought-only-final'), true);

  const normalBox = cards[0].querySelector('.thought-box');
  assert.equal(normalBox.open, false);
  assert.equal(normalBox.querySelector('.thought-body'), null);

  const finalBox = cards[1].querySelector('.thought-box');
  assert.equal(finalBox.open, false, '纯思考无正文兜底卡也应默认折叠');
  assert.equal(finalBox.querySelector('.thought-body'), null);
  assert.ok(finalBox.querySelector('summary').textContent.includes('思考过程（无正文输出）'));
  const langBtn = finalBox.querySelector('.thought-lang-btn');
  assert.equal(langBtn.textContent, '译文');
  assert.equal(translateRequests.length, 0, '首屏加载严禁自动发起翻译请求');

  // 2. 手动展开 .is-thought-only-final：仅显示英文原文，不自动触发翻译
  finalBox.open = true;
  msgEl.dispatchEvent({ type: 'toggle', target: finalBox });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(translateRequests.length, 0, '仅展开思考框时不得自动发起翻译请求');
  const rawBodyText = finalBox.querySelector('.thought-body')?.textContent || '';
  assert.ok(rawBodyText.includes('Step one analytical reasoning output here.'));
  assert.equal(rawBodyText.includes('【译文】'), false);
  assert.equal(langBtn.textContent, '译文');

  // 3. 手动点击「译文」触发翻译并显示中文，再切「原文」/「译文」（命中本地 LRU 不重复发请求）
  langBtn.click();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(translateRequests.length, 1);
  assert.deepEqual(translateRequests[0], [
    'Step one analytical reasoning output here.',
    'Step two final answer inside thought.'
  ]);
  const finalBodyText = finalBox.querySelector('.thought-body')?.textContent || '';
  assert.ok(finalBodyText.includes('【译文】Step one analytical reasoning output here.'), `实际内容: ${finalBodyText}`);
  assert.ok(finalBodyText.includes('【译文】Step two final answer inside thought.'));
  assert.equal(langBtn.textContent, '原文');

  langBtn.click();
  assert.equal(langBtn.textContent, '译文');
  assert.ok(finalBox.querySelector('.thought-body').textContent.includes('Step one analytical reasoning output here.'));
  assert.equal(finalBox.querySelector('.thought-body').textContent.includes('【译文】'), false);

  langBtn.click();
  assert.equal(langBtn.textContent, '原文');
  assert.ok(finalBox.querySelector('.thought-body').textContent.includes('【译文】'));
  assert.equal(translateRequests.length, 1);

  // 4. 手动收起后刷新，以及展开普通思考框：保持收起记忆，展开普通框仅显示原文不自动请求翻译
  finalBox.open = false;
  msgEl.dispatchEvent({ type: 'toggle', target: finalBox });
  const snapTimer = Array.from(activeTimers.values()).find((t) => t.ms === 2500 || t.ms === 900);
  assert.ok(snapTimer);
  sess1Snap.snapSeq = 10;
  await snapTimer.fn();
  const afterRefreshFinalBox = msgEl.querySelectorAll('.msg.assistant')[1].querySelector('.thought-box');
  assert.equal(afterRefreshFinalBox.open, false, '手动收起后刷新应保持收起');

  const latestNormalBox = msgEl.querySelectorAll('.msg.assistant')[0].querySelector('.thought-box');
  latestNormalBox.open = true;
  msgEl.dispatchEvent({ type: 'toggle', target: latestNormalBox });
  assert.ok(latestNormalBox.querySelector('.thought-body'));
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(translateRequests.length, 1, '点开普通思考框只展示原文，不自动发翻译请求');
  assert.ok(latestNormalBox.querySelector('.thought-body').textContent.includes('First ordinary thinking block for normal reply.'));
  assert.equal(latestNormalBox.querySelector('.thought-body').textContent.includes('【译文】'), false);

  // 5. 切会话后默认折叠且不自动请求；手动点击「译文」发起在途请求，切回 sess-1 应中止在途翻译请求
  const convItem2 = env.doc.getElementById('conv-list').querySelector('.conv-item[data-cid="sess-2"]');
  assert.ok(convItem2);
  convItem2.click();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(translateRequests.length, 1, '切会话到 sess-2 后默认折叠，不自动翻译');

  let releaseHold;
  holdTranslate = { promise: new Promise((r) => { releaseHold = r; }) };
  const sess2LangBtn = msgEl.querySelector('.thought-box .thought-lang-btn');
  assert.ok(sess2LangBtn);
  sess2LangBtn.click();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(translateRequests.length, 2, '手动点击 sess-2 译文按钮应发起翻译请求');

  const convItem1 = env.doc.getElementById('conv-list').querySelector('.conv-item[data-cid="sess-1"]');
  assert.ok(convItem1);
  convItem1.click();
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(translatedAbortedCount >= 1, '切换会话应中止在途翻译请求');
  releaseHold();
  await new Promise((r) => setTimeout(r, 20));
  for (const id of Array.from(activeTimers.keys())) {
    activeTimers.delete(id);
  }
});

test('前端 UI 交互: 点击全部展开与快照刷新均保持英文原文不自动翻译，仅手动点击译文按单条按需翻译', async () => {
  const html = buildMobileAppHtml();
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  const bodyMatch = html.match(/<body>([\s\S]*?)<script>/);
  const env = createMiniDomEnv();
  env.doc.body.innerHTML = bodyMatch[1];

  let batchTimerSeq = 1;
  const batchTimers = new Map();
  env.sandbox.setTimeout = (fn, ms) => {
    const id = batchTimerSeq++;
    batchTimers.set(id, { fn, ms });
    return id;
  };
  env.sandbox.clearTimeout = (id) => { batchTimers.delete(id); };
  env.win.setTimeout = env.sandbox.setTimeout;
  env.win.clearTimeout = env.sandbox.clearTimeout;

  const batchRequests = [];
  const messages = Array.from({ length: 7 }, (_, i) => ({
    msgIndex: i,
    role: 'assistant',
    text: `Reply body ${i}.`,
    html: `<p>Reply body ${i}.</p>`,
    thoughtLabel: '思考过程',
    thoughtText: `Unique batch thinking paragraph index ${i} here.`,
    thoughts: [`Unique batch thinking paragraph index ${i} here.`],
    thoughtCount: 1
  }));
  const snap = {
    ok: true,
    serverBootId: 'boot-tr-batch',
    serverBootAt: 1000,
    snapSeq: 1,
    sessionId: 'sess-batch',
    activeConversationId: 'sess-batch',
    historySource: 'trajectory',
    busy: false,
    displayConfig: { showThinking: true, showContextPanel: true, showUsagePanel: true, showQuotaPill: true, showChannelMeta: true, showSidebar: true, showQuickChips: true, showComposerTools: true, showApprovals: true },
    totalMessages: messages.length,
    messagesStartIndex: 0,
    projects: [{ id: 'proj-a', name: 'proj-a', workspacePaths: ['/Users/demo/proj-a'] }],
    conversations: [{ id: 'sess-batch', projectId: 'proj-a', title: 'Batch Chat', active: true, status: 'idle', updatedAt: Date.now() }],
    messages
  };

  env.sandbox.fetch = async (url, init = {}) => {
    const u = new URL(String(url), 'http://127.0.0.1');
    const headers = { get: (k) => (String(k).toLowerCase() === 'content-type' ? 'application/json' : '') };
    if (u.pathname === '/api/snapshot') {
      return { ok: true, status: 200, headers, json: async () => snap };
    }
    if (u.pathname === '/api/translate-thoughts') {
      const body = JSON.parse(String(init.body || '{}'));
      batchRequests.push(body.texts || []);
      const out = {};
      for (const t of (body.texts || [])) out[t] = `【译文】${t}`;
      return { ok: true, status: 200, headers, json: async () => ({ ok: true, translations: out }) };
    }
    return { ok: true, status: 200, headers, json: async () => ({ ok: true }) };
  };

  vm.runInContext(scriptMatch[1], env.sandbox);
  await new Promise((r) => setTimeout(r, 40));

  const boxesBefore = env.doc.getElementById('messages').querySelectorAll('.thought-box');
  assert.equal(boxesBefore.length, 7);
  for (const b of boxesBefore) {
    assert.equal(b.open, false, '即使开启 showThinking，所有思考框也应默认折叠');
  }

  const firstAllBtn = env.doc.getElementById('messages').querySelector('.thought-all-btn');
  assert.ok(firstAllBtn);
  firstAllBtn.click();
  await new Promise((r) => setTimeout(r, 50));

  const boxesAfterAll = env.doc.getElementById('messages').querySelectorAll('.thought-box');
  for (const b of boxesAfterAll) {
    assert.equal(b.open, true);
    assert.ok(b.querySelector('.thought-body')?.textContent.includes('Unique batch thinking paragraph index'));
    assert.equal(b.querySelector('.thought-body')?.textContent.includes('【译文】'), false);
  }
  assert.equal(batchRequests.length, 0, '全部展开不得触发自动批量翻译');

  const snapTimer = Array.from(batchTimers.values()).find((t) => t.ms === 2500 || t.ms === 900);
  if (snapTimer) {
    snap.snapSeq = 2;
    await snapTimer.fn();
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(batchRequests.length, 0, '快照刷新后仍不得自动触发翻译');
  }

  // 手动点击第 6 条的「译文」，仅翻译第 6 条本身
  const boxes = env.doc.getElementById('messages').querySelectorAll('.thought-box');
  const btn6 = boxes[6].querySelector('.thought-lang-btn');
  assert.equal(btn6.textContent, '译文');
  btn6.click();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(batchRequests.length, 1);
  assert.deepEqual(batchRequests[0], ['Unique batch thinking paragraph index 6 here.']);
  assert.ok(boxes[6].querySelector('.thought-body').textContent.includes('【译文】Unique batch thinking paragraph index 6 here.'));
  assert.equal(btn6.textContent, '原文');
  assert.equal(boxes[5].querySelector('.thought-body').textContent.includes('【译文】'), false);
});

test('前端 UI 交互: 手动点击译文对 >4000 字符单行超长段落分段完整重组，及接口失败显式提示重试且不循环重试', async () => {
  const html = buildMobileAppHtml();
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  const bodyMatch = html.match(/<body>([\s\S]*?)<script>/);
  const env = createMiniDomEnv();
  env.doc.body.innerHTML = bodyMatch[1];

  let timerSeq = 1;
  const timers = new Map();
  env.sandbox.setTimeout = (fn, ms) => {
    const id = timerSeq++;
    timers.set(id, { fn, ms });
    return id;
  };
  env.sandbox.clearTimeout = (id) => { timers.delete(id); };
  env.win.setTimeout = env.sandbox.setTimeout;
  env.win.clearTimeout = env.sandbox.clearTimeout;

  // 构造不含换行、超 4000 字符的单行长英文思考段落（约 5200 字符）
  const singleLineLongThought = Array.from(
    { length: 120 },
    (_, i) => `Reasoning clause ${i} explains cache limits and boundary guarantees without breaks.`
  ).join(' ');
  assert.ok(singleLineLongThought.length > 4500 && !singleLineLongThought.includes('\n'));

  const translateBatches = [];
  let failMode = false;
  const snap = {
    ok: true,
    serverBootId: 'boot-long-1',
    serverBootAt: 1000,
    snapSeq: 1,
    sessionId: 'sess-long',
    activeConversationId: 'sess-long',
    historySource: 'trajectory',
    busy: false,
    displayConfig: { showThinking: false, showContextPanel: true, showUsagePanel: true, showQuotaPill: true, showChannelMeta: true, showSidebar: true, showQuickChips: true, showComposerTools: true, showApprovals: true },
    totalMessages: 2,
    messagesStartIndex: 0,
    projects: [{ id: 'proj-a', name: 'proj-a', workspacePaths: ['/Users/demo/proj-a'] }],
    conversations: [{ id: 'sess-long', projectId: 'proj-a', title: 'Long Thought Chat', active: true, status: 'idle', updatedAt: Date.now() }],
    messages: [
      {
        msgIndex: 0,
        role: 'assistant',
        text: '',
        html: '',
        thoughtLabel: '思考过程',
        thoughtText: singleLineLongThought,
        thoughts: [singleLineLongThought],
        thoughtCount: 1
      },
      {
        msgIndex: 1,
        role: 'assistant',
        text: 'Answer with failing thought.',
        html: '<p>Answer with failing thought.</p>',
        thoughtLabel: '思考过程',
        thoughtText: 'Failure scenario paragraph for retry button validation.',
        thoughts: ['Failure scenario paragraph for retry button validation.'],
        thoughtCount: 1
      }
    ]
  };

  env.sandbox.fetch = async (url, init = {}) => {
    const u = new URL(String(url), 'http://127.0.0.1');
    const headers = { get: (k) => (String(k).toLowerCase() === 'content-type' ? 'application/json' : '') };
    if (u.pathname === '/api/snapshot') {
      return { ok: true, status: 200, headers, json: async () => snap };
    }
    if (u.pathname === '/api/translate-thoughts') {
      const body = JSON.parse(String(init.body || '{}'));
      translateBatches.push(body.texts || []);
      if (failMode) {
        return { ok: false, status: 500, headers, json: async () => ({ ok: false, error: '服务暂时不可用' }) };
      }
      const out = {};
      for (const seg of (body.texts || [])) {
        assert.ok(seg.length <= 1500, `分片长度不应超限: ${seg.length}`);
        out[seg] = `[中]${seg}`;
      }
      return { ok: true, status: 200, headers, json: async () => ({ ok: true, translations: out }) };
    }
    return { ok: true, status: 200, headers, json: async () => ({ ok: true }) };
  };

  vm.runInContext(scriptMatch[1], env.sandbox);
  await new Promise((r) => setTimeout(r, 40));

  // msgIndex=0 默认折叠且零自动请求；点击「译文」后自动展开并分段翻译拼接显示
  const msgEl = env.doc.getElementById('messages');
  const card0 = msgEl.querySelectorAll('.msg.assistant')[0];
  const box0 = card0.querySelector('.thought-box');
  assert.equal(box0.open, false);
  assert.equal(translateBatches.length, 0);

  const langBtn0 = card0.querySelector('.thought-lang-btn');
  assert.equal(langBtn0.textContent, '译文');
  langBtn0.click();
  await new Promise((r) => setTimeout(r, 40));

  assert.equal(box0.open, true, '折叠状态下点击译文应同时展开思考框');
  const body0 = card0.querySelector('.thought-body').textContent;
  assert.ok(translateBatches.length === 1 && translateBatches[0].length >= 4);
  assert.ok(body0.includes('[中]Reasoning clause 0'), '首段应已中译');
  assert.ok(body0.includes('Reasoning clause 119 explains cache limits and boundary guarantees without breaks.'), '末尾分片应已重组完成');
  assert.equal(langBtn0.textContent, '原文');
  langBtn0.click();
  assert.equal(langBtn0.textContent, '译文');
  langBtn0.click();
  assert.equal(langBtn0.textContent, '原文');
  assert.equal(translateBatches.length, 1, '切原文再切译文命中 LRU 不重复请求');

  // 展开普通思考框不自动请求；手动点击「译文」触发接口失败并显示重译按钮，刷新不循环重试
  failMode = true;
  const box1 = msgEl.querySelectorAll('.msg.assistant')[1].querySelector('.thought-box');
  box1.open = true;
  msgEl.dispatchEvent({ type: 'toggle', target: box1 });
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(translateBatches.length, 1, '展开 box1 不得自动发起翻译');

  const errBtn = box1.querySelector('.thought-lang-btn');
  errBtn.click();
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(translateBatches.length, 2);
  assert.equal(errBtn.textContent, '重译');
  assert.equal(errBtn.classList.contains('is-error'), true);

  const snapTimer = Array.from(timers.values()).find((t) => t.ms === 2500 || t.ms === 900);
  if (snapTimer) {
    snap.snapSeq = 2;
    await snapTimer.fn();
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(translateBatches.length, 2, '错误状态下快照轮询不得自动无限重发');
  }
});

test('前端 UI 交互: 超过 200 个唯一段落触发 200 条 LRU 边界后，连续多轮快照刷新不出现淘汰循环重译', async () => {
  const html = buildMobileAppHtml();
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  const bodyMatch = html.match(/<body>([\s\S]*?)<script>/);
  const env = createMiniDomEnv();
  env.doc.body.innerHTML = bodyMatch[1];

  let timerSeq = 1;
  const timers = new Map();
  env.sandbox.setTimeout = (fn, ms) => {
    const id = timerSeq++;
    timers.set(id, { fn, ms });
    return id;
  };
  env.sandbox.clearTimeout = (id) => { timers.delete(id); };
  env.win.setTimeout = env.sandbox.setTimeout;
  env.win.clearTimeout = env.sandbox.clearTimeout;

  // 构造 2 组已打开的纯思考无正文卡片，合计 225 个唯一英文段落（超过前端 200 条 LRU 上限）
  const parasA = Array.from({ length: 120 }, (_, i) => `Massive paragraph A-${i} verifying LRU eviction does not loop.`);
  const parasB = Array.from({ length: 105 }, (_, i) => `Massive paragraph B-${i} verifying LRU eviction does not loop.`);

  const requests = [];
  const snap = {
    ok: true,
    serverBootId: 'boot-lru-225',
    serverBootAt: 1000,
    snapSeq: 1,
    sessionId: 'sess-lru-225',
    activeConversationId: 'sess-lru-225',
    historySource: 'trajectory',
    busy: false,
    displayConfig: { showThinking: false, showContextPanel: true, showUsagePanel: true, showQuotaPill: true, showChannelMeta: true, showSidebar: true, showQuickChips: true, showComposerTools: true, showApprovals: true },
    totalMessages: 2,
    messagesStartIndex: 0,
    projects: [{ id: 'proj-a', name: 'proj-a', workspacePaths: ['/Users/demo/proj-a'] }],
    conversations: [{ id: 'sess-lru-225', projectId: 'proj-a', title: 'LRU Limit Chat', active: true, status: 'idle', updatedAt: Date.now() }],
    messages: [
      {
        msgIndex: 0,
        role: 'assistant',
        text: '',
        html: '',
        thoughtLabel: '思考过程',
        thoughtText: parasA.join('\n\n'),
        thoughts: [parasA.join('\n\n')],
        thoughtCount: 1
      },
      {
        msgIndex: 1,
        role: 'assistant',
        text: '',
        html: '',
        thoughtLabel: '思考过程',
        thoughtText: parasB.join('\n\n'),
        thoughts: [parasB.join('\n\n')],
        thoughtCount: 1
      }
    ]
  };

  env.sandbox.fetch = async (url, init = {}) => {
    const u = new URL(String(url), 'http://127.0.0.1');
    const headers = { get: (k) => (String(k).toLowerCase() === 'content-type' ? 'application/json' : '') };
    if (u.pathname === '/api/snapshot') {
      return { ok: true, status: 200, headers, json: async () => snap };
    }
    if (u.pathname === '/api/translate-thoughts') {
      const body = JSON.parse(String(init.body || '{}'));
      requests.push(body.texts || []);
      const out = {};
      for (const t of (body.texts || [])) out[t] = `[中]${t}`;
      return { ok: true, status: 200, headers, json: async () => ({ ok: true, translations: out, stats: { total: (body.texts || []).length, cached: 0, translated: (body.texts || []).length, failed: 0 } }) };
    }
    return { ok: true, status: 200, headers, json: async () => ({ ok: true }) };
  };

  vm.runInContext(scriptMatch[1], env.sandbox);
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(requests.length, 0, '首屏加载不自动请求译文');

  // 分别手动点击两张卡片的「译文」，合计 225 段分 6 批（3+3）翻译，超过前端 200 条 LRU 上限
  const langBtns = env.doc.getElementById('messages').querySelectorAll('.thought-lang-btn');
  assert.equal(langBtns.length, 2);
  langBtns[0].click();
  await new Promise((r) => setTimeout(r, 40));
  langBtns[1].click();
  await new Promise((r) => setTimeout(r, 40));

  assert.equal(requests.length, 6);
  const totalFetchedFirstRound = requests.reduce((acc, arr) => acc + arr.length, 0);
  assert.equal(totalFetchedFirstRound, 225);

  // 连续触发 3 轮快照刷新，均不得因 200 条 LRU 淘汰旧段落而出现循环重译请求
  const snapTimer = Array.from(timers.values()).find((t) => t.ms === 2500 || t.ms === 900);
  assert.ok(snapTimer);
  for (const seq of [2, 3, 4]) {
    snap.snapSeq = seq;
    await snapTimer.fn();
    await new Promise((r) => setTimeout(r, 40));
  }
  assert.equal(requests.length, 6, '超过 200 个唯一段落后连续多轮快照刷新不得出现淘汰循环请求');
});

test('前端 UI 交互: 部分段落成功部分失败显示「重译」，点击后优先重试且仅请求缺失段落补齐译文', async () => {
  const html = buildMobileAppHtml();
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  const bodyMatch = html.match(/<body>([\s\S]*?)<script>/);
  const env = createMiniDomEnv();
  env.doc.body.innerHTML = bodyMatch[1];

  let pTimerSeq = 1;
  const pTimers = new Map();
  env.sandbox.setTimeout = (fn, ms) => {
    const id = pTimerSeq++;
    pTimers.set(id, { fn, ms });
    return id;
  };
  env.sandbox.clearTimeout = (id) => { pTimers.delete(id); };
  env.win.setTimeout = env.sandbox.setTimeout;
  env.win.clearTimeout = env.sandbox.clearTimeout;

  const paraOk = 'First paragraph translates successfully on first try.';
  const paraRetry = 'Second paragraph fails initially then succeeds on retry.';
  const requests = [];
  let retryRecovered = false;

  const snap = {
    ok: true,
    serverBootId: 'boot-partial-retry',
    serverBootAt: 1000,
    snapSeq: 1,
    sessionId: 'sess-partial',
    activeConversationId: 'sess-partial',
    historySource: 'trajectory',
    busy: false,
    displayConfig: { showThinking: false, showContextPanel: true, showUsagePanel: true, showQuotaPill: true, showChannelMeta: true, showSidebar: true, showQuickChips: true, showComposerTools: true, showApprovals: true },
    totalMessages: 1,
    messagesStartIndex: 0,
    projects: [{ id: 'proj-a', name: 'proj-a', workspacePaths: ['/Users/demo/proj-a'] }],
    conversations: [{ id: 'sess-partial', projectId: 'proj-a', title: 'Partial Failure Chat', active: true, status: 'idle', updatedAt: Date.now() }],
    messages: [
      {
        msgIndex: 0,
        role: 'assistant',
        text: '',
        html: '',
        thoughtLabel: '思考过程',
        thoughtText: `${paraOk}\n\n${paraRetry}`,
        thoughts: [paraOk, paraRetry],
        thoughtCount: 2
      }
    ]
  };

  env.sandbox.fetch = async (url, init = {}) => {
    const u = new URL(String(url), 'http://127.0.0.1');
    const headers = { get: (k) => (String(k).toLowerCase() === 'content-type' ? 'application/json' : '') };
    if (u.pathname === '/api/snapshot') {
      return { ok: true, status: 200, headers, json: async () => snap };
    }
    if (u.pathname === '/api/translate-thoughts') {
      const body = JSON.parse(String(init.body || '{}'));
      const texts = body.texts || [];
      requests.push(texts);
      const out = {};
      let failed = 0;
      for (const t of texts) {
        if (t === paraRetry && !retryRecovered) {
          failed += 1;
          continue;
        }
        out[t] = `【中】${t}`;
      }
      return {
        ok: true,
        status: 200,
        headers,
        json: async () => ({
          ok: true,
          translations: out,
          stats: { total: texts.length, cached: 0, translated: Object.keys(out).length, failed, rejected: 0 }
        })
      };
    }
    return { ok: true, status: 200, headers, json: async () => ({ ok: true }) };
  };

  vm.runInContext(scriptMatch[1], env.sandbox);
  await new Promise((r) => setTimeout(r, 40));

  const msgEl = env.doc.getElementById('messages');
  const box = msgEl.querySelector('.thought-box');
  const langBtn = box.querySelector('.thought-lang-btn');
  assert.equal(box.open, false);
  assert.equal(requests.length, 0);
  assert.equal(langBtn.textContent, '译文');

  // 点击「译文」手动触发翻译（自动展开），部分成功部分失败
  langBtn.click();
  await new Promise((r) => setTimeout(r, 40));
  const bodyBefore = box.querySelector('.thought-body').textContent;

  assert.equal(box.open, true);
  assert.equal(requests.length, 1);
  assert.deepEqual(requests[0], [paraOk, paraRetry]);
  assert.equal(langBtn.textContent, '重译', '部分失败时即便存在已译段落也应显示「重译」');
  assert.equal(langBtn.classList.contains('is-error'), true);
  assert.ok(bodyBefore.includes(`【中】${paraOk}`), '已成功段落应先显示译文');
  assert.ok(bodyBefore.includes(paraRetry) && !bodyBefore.includes(`【中】${paraRetry}`), '失败段落暂保留原文');

  // 修复上游并点击「重译」，必须发起新请求且仅请求缺失的 paraRetry，不重切原文
  retryRecovered = true;
  langBtn.click();
  await new Promise((r) => setTimeout(r, 40));

  assert.equal(requests.length, 2, '部分成功后点击「重译」应发起重试请求而非切回原文');
  assert.deepEqual(requests[1], [paraRetry], '重试请求应仅包含缺失段落 paraRetry');
  assert.equal(langBtn.textContent, '原文');
  assert.equal(langBtn.classList.contains('is-error'), false);
  const bodyAfter = box.querySelector('.thought-body').textContent;
  assert.ok(bodyAfter.includes(`【中】${paraOk}`));
  assert.ok(bodyAfter.includes(`【中】${paraRetry}`), '重译完成后缺失段落应补齐中文译文');
});

test('后端轨迹检测: 终态无工具调用空正文纯思考消息标记 emptyReplyAnomaly: true 及其边界', async () => {
  const userStep = { type: 'CORTEX_STEP_TYPE_USER_INPUT', userInput: { userResponse: '请分析并回答' } };
  const anomalyPlanner = {
    type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
    status: 'CORTEX_STEP_STATUS_DONE',
    plannerResponse: {
      thinking: 'All analysis and final conclusions written only inside thinking block.',
      response: '\n'
    }
  };

  // 1. 终态 IDLE / DONE + 无工具调用 + 空正文 + non-empty thinking -> emptyReplyAnomaly: true
  for (const st of ['CASCADE_RUN_STATUS_IDLE', 'CASCADE_RUN_STATUS_DONE', 'IDLE', 'DONE']) {
    const msgs = extractMessagesFromTrajectorySteps([userStep, anomalyPlanner], { trajectoryStatus: st });
    assert.equal(msgs.length, 2);
    assert.equal(msgs[1].emptyReplyAnomaly, true, `状态 ${st} 下应标记 emptyReplyAnomaly: true`);
  }

  // 2. 运行中或未知态，以及显式 isTerminal: false（即使同时传入终态 trajectoryStatus，如有限历史窗口）-> 不标记
  const runningMsgs = extractMessagesFromTrajectorySteps([userStep, anomalyPlanner], { trajectoryStatus: 'CASCADE_RUN_STATUS_RUNNING' });
  assert.equal(Boolean(runningMsgs[1].emptyReplyAnomaly), false);
  const noStatusMsgs = extractMessagesFromTrajectorySteps([userStep, anomalyPlanner]);
  assert.equal(Boolean(noStatusMsgs[1].emptyReplyAnomaly), false);
  const explicitNonTerminalMsgs = extractMessagesFromTrajectorySteps([userStep, anomalyPlanner], {
    trajectoryStatus: 'CASCADE_RUN_STATUS_IDLE',
    isTerminal: false
  });
  assert.equal(Boolean(explicitNonTerminalMsgs[1].emptyReplyAnomaly), false, '显式 isTerminal: false 必须覆盖 trajectoryStatus 终态');

  // 3. 带 toolCalls -> 不标记
  const toolPlanner = {
    type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
    status: 'CORTEX_STEP_STATUS_DONE',
    plannerResponse: {
      thinking: 'Need to inspect file first.',
      response: '',
      toolCalls: [{ name: 'read_file' }]
    }
  };
  const toolMsgs = extractMessagesFromTrajectorySteps([userStep, toolPlanner], { trajectoryStatus: 'CASCADE_RUN_STATUS_IDLE' });
  assert.equal(Boolean(toolMsgs[1].emptyReplyAnomaly), false);

  // 4. 有可见正文 -> 不标记
  const bodyPlanner = {
    type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
    status: 'CORTEX_STEP_STATUS_DONE',
    plannerResponse: {
      thinking: 'Thought text.',
      response: 'Formal visible reply.'
    }
  };
  const bodyMsgs = extractMessagesFromTrajectorySteps([userStep, bodyPlanner], { trajectoryStatus: 'CASCADE_RUN_STATUS_IDLE' });
  assert.equal(Boolean(bodyMsgs[1].emptyReplyAnomaly), false);

  // 5. 历史上一轮纯思考之后已有新一轮 USER_INPUT 与正常回复 -> 均不标记
  const laterUser = { type: 'CORTEX_STEP_TYPE_USER_INPUT', userInput: { userResponse: '补出正文' } };
  const multiTurnMsgs = extractMessagesFromTrajectorySteps(
    [userStep, anomalyPlanner, laterUser, bodyPlanner],
    { trajectoryStatus: 'CASCADE_RUN_STATUS_IDLE' }
  );
  assert.equal(Boolean(multiTurnMsgs[1].emptyReplyAnomaly), false, '非本轮末尾的历史纯思考消息不应标记异常');
  assert.equal(Boolean(multiTurnMsgs[3].emptyReplyAnomaly), false);

  // 6. 通过 createConversationHistoryManager().enrichMessages 端到端链路验证透传状态
  const mgr = createConversationHistoryManager();
  const enriched = await mgr.enrichMessages(
    {
      ok: true,
      sessionId: 'conv-anomaly-1',
      busy: false,
      messages: [],
      conversations: [{ id: 'conv-anomaly-1', title: 'Anomaly Chat', status: 'idle' }],
      _activeTrajSig: 'CASCADE_RUN_STATUS_IDLE|2|2026-12-13T10:00:00.000Z'
    },
    {
      bypassCache: true,
      localApiConnect: {
        call: async (method) => {
          if (method === 'GetCascadeTrajectory') {
            return {
              numTotalSteps: 2,
              trajectory: {
                status: 'CASCADE_RUN_STATUS_IDLE',
                trajectoryId: 'traj-anomaly-1',
                steps: [userStep, anomalyPlanner]
              }
            };
          }
          return {};
        }
      }
    }
  );
  assert.equal(enriched.messages.length, 2);
  assert.equal(enriched.messages[1].emptyReplyAnomaly, true);

  // 7. 终态会话读取非末尾有限历史窗口（before 翻页加载前窗，windowEndStep < total）：不得误标 emptyReplyAnomaly
  const mgrPaged = createConversationHistoryManager();
  const pagedMockApi = {
    call: async (method, params) => {
      if (method === 'GetCascadeTrajectorySteps') {
        const off = Number(params?.stepOffset || 0);
        if (off === 0) {
          return { steps: [userStep, anomalyPlanner] };
        }
        return { steps: [laterUser, bodyPlanner] };
      }
      return {};
    }
  };
  const tailWin = await mgrPaged.getMessagesPage({
    sessionId: 'conv-anomaly-paged',
    limit: 10,
    windowStartStep: 2,
    trajSig: 'CASCADE_RUN_STATUS_IDLE|4|2026-12-13T10:05:00.000Z',
    localApiConnect: pagedMockApi
  });
  assert.equal(tailWin.ok, true);
  assert.equal(tailWin.hasEarlier, true);
  const earlierWin = await mgrPaged.getMessagesPage({
    sessionId: 'conv-anomaly-paged',
    before: 0,
    limit: 10,
    localApiConnect: pagedMockApi
  });
  assert.equal(earlierWin.ok, true);
  assert.equal(earlierWin.messages.length, 2);
  assert.equal(Boolean(earlierWin.messages[1].emptyReplyAnomaly), false, '终态会话读取非末尾历史窗口不得误标 emptyReplyAnomaly');
});

test('前端 UI 交互: emptyReplyAnomaly 异常提示条、默认折叠、手动译文、防连点「补出正文」与排队状态兼容', async () => {
  const html = buildMobileAppHtml();
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  const bodyMatch = html.match(/<body>([\s\S]*?)<script>/);
  const env = createMiniDomEnv();
  env.doc.body.innerHTML = bodyMatch[1];

  let rTimerSeq = 1;
  const rTimers = new Map();
  env.sandbox.setTimeout = (fn, ms) => {
    const id = rTimerSeq++;
    rTimers.set(id, { fn, ms });
    return id;
  };
  env.sandbox.clearTimeout = (id) => { rTimers.delete(id); };
  env.win.setTimeout = env.sandbox.setTimeout;
  env.win.clearTimeout = env.sandbox.clearTimeout;

  const sentActions = [];
  const translateRequests = [];
  let holdAction = null;
  let actionShouldFail = false;

  const snap = {
    ok: true,
    serverBootId: 'boot-anomaly-1',
    serverBootAt: 1000,
    snapSeq: 1,
    sessionId: 'sess-anomaly',
    activeConversationId: 'sess-anomaly',
    historySource: 'trajectory',
    busy: false,
    queuedMessages: [],
    displayConfig: { showThinking: false, showContextPanel: true, showUsagePanel: true, showQuotaPill: true, showChannelMeta: true, showSidebar: true, showQuickChips: true, showComposerTools: true, showApprovals: true },
    totalMessages: 2,
    messagesStartIndex: 0,
    projects: [{ id: 'proj-a', name: 'proj-a', workspacePaths: ['/Users/demo/proj-a'] }],
    conversations: [{ id: 'sess-anomaly', projectId: 'proj-a', title: 'Empty Reply Anomaly Chat', active: true, status: 'idle', updatedAt: Date.now() }],
    messages: [
      { msgIndex: 0, role: 'user', text: 'Analyze this issue.' },
      {
        msgIndex: 1,
        role: 'assistant',
        id: 't-think-end',
        text: '',
        html: '',
        thoughtLabel: '思考过程',
        thoughtText: 'Detailed reasoning written only inside thinking block.',
        thoughts: ['Detailed reasoning written only inside thinking block.'],
        thoughtCount: 1,
        emptyReplyAnomaly: true
      }
    ]
  };

  env.sandbox.fetch = async (url, init = {}) => {
    const u = new URL(String(url), 'http://127.0.0.1');
    const headers = { get: (k) => (String(k).toLowerCase() === 'content-type' ? 'application/json' : '') };
    if (u.pathname === '/api/snapshot') {
      return { ok: true, status: 200, headers, json: async () => snap };
    }
    if (u.pathname === '/api/translate-thoughts') {
      const body = JSON.parse(String(init.body || '{}'));
      translateRequests.push(body.texts || []);
      const out = {};
      for (const t of (body.texts || [])) out[t] = `【译】${t}`;
      return { ok: true, status: 200, headers, json: async () => ({ ok: true, translations: out }) };
    }
    if (u.pathname === '/api/action') {
      const body = JSON.parse(String(init.body || '{}'));
      sentActions.push(body);
      if (holdAction) {
        await holdAction.promise;
      }
      if (actionShouldFail) {
        return { ok: false, status: 500, headers, json: async () => ({ ok: false, error: '连接暂时断开' }) };
      }
      return { ok: true, status: 200, headers, json: async () => ({ ok: true, actionResult: { ok: true } }) };
    }
    return { ok: true, status: 200, headers, json: async () => ({ ok: true }) };
  };

  vm.runInContext(scriptMatch[1], env.sandbox);
  await new Promise((r) => setTimeout(r, 40));

  const msgEl = env.doc.getElementById('messages');
  const anomalyCard = msgEl.querySelector('.msg.assistant.is-empty-reply-anomaly');
  assert.ok(anomalyCard, 'emptyReplyAnomaly: true 时应渲染异常提示样式类');
  const anomalyBox = anomalyCard.querySelector('.thought-box');
  assert.equal(anomalyBox?.open, false, '即使 emptyReplyAnomaly: true，思考框也应默认折叠');
  assert.equal(translateRequests.length, 0, '异常思考卡默认也不得自动发翻译请求');
  const banner = anomalyCard.querySelector('.empty-reply-banner');
  assert.ok(banner && banner.textContent.includes('仅输出了思考过程，未输出正式正文'));
  const recoverBtn = anomalyCard.querySelector('.empty-reply-recover-btn');
  assert.ok(recoverBtn);
  assert.equal(recoverBtn.textContent, '补出正文');
  assert.equal(recoverBtn.disabled, false);

  // 点击折叠状态的「译文」按钮：展开并翻译异常思考框
  const anomalyLangBtn = anomalyBox.querySelector('.thought-lang-btn');
  assert.equal(anomalyLangBtn.textContent, '译文');
  anomalyLangBtn.click();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(anomalyBox.open, true);
  assert.equal(translateRequests.length, 1);
  assert.ok(anomalyBox.querySelector('.thought-body')?.textContent.includes('【译】Detailed reasoning written only inside thinking block.'));
  assert.equal(anomalyLangBtn.textContent, '原文');

  // 1. 先测试失败可恢复 + 在途防连点
  actionShouldFail = true;
  let releaseHold;
  holdAction = { promise: new Promise((r) => { releaseHold = r; }) };
  recoverBtn.click();
  // 在途期间按钮应禁用，重复点击不得发起第二次请求
  assert.equal(recoverBtn.disabled, true);
  assert.equal(recoverBtn.textContent, '发送中…');
  recoverBtn.click();
  assert.equal(sentActions.length, 1);

  holdAction = null;
  releaseHold();
  await new Promise((r) => setTimeout(r, 30));
  // 失败后按钮恢复可点，支持用户重试
  assert.equal(recoverBtn.disabled, false);
  assert.equal(recoverBtn.textContent, '补出正文');

  // 2. 重试成功并防重复提交
  actionShouldFail = false;
  recoverBtn.click();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(sentActions.length, 2);
  assert.equal(sentActions[1].action, 'send');
  assert.equal(sentActions[1].skipStagedUploads, true);
  assert.ok(sentActions[1].text.includes('思考结论') && sentActions[1].text.includes('正式回答'));
  assert.equal(recoverBtn.disabled, true);
  assert.equal(recoverBtn.textContent, '已请求补出');
  recoverBtn.click();
  assert.equal(sentActions.length, 2, '已请求成功后再次点击不得重复发送');

  // 3. 当系统进入忙碌且 queuedMessages 已包含补出正文提示时，展示排队状态并锁定按钮
  const snapTimer = Array.from(rTimers.values()).find((t) => t.ms === 2500 || t.ms === 900);
  assert.ok(snapTimer);
  snap.snapSeq = 2;
  snap.busy = true;
  snap.queuedMessages = [{ id: 'q-rec-1', text: sentActions[1].text }];
  await snapTimer.fn();
  await new Promise((r) => setTimeout(r, 30));
  const queuedBtn = msgEl.querySelector('.empty-reply-recover-btn');
  assert.ok(queuedBtn);
  assert.equal(queuedBtn.disabled, true);
  assert.equal(queuedBtn.textContent, '已排队，等待输出');

  // 4. 同一会话进入第 2 轮异常且后端继续复用 id: 't-think-end'：必须可独立恢复，同时保留本轮防连点
  snap.snapSeq = 3;
  snap.busy = false;
  snap.queuedMessages = [];
  snap.totalMessages = 4;
  snap.messages = [
    { msgIndex: 0, role: 'user', text: 'Analyze this issue.' },
    {
      msgIndex: 1,
      role: 'assistant',
      id: 't-think-1',
      text: '',
      html: '',
      thoughtLabel: '思考过程',
      thoughtText: 'Detailed reasoning written only inside thinking block.',
      thoughts: ['Detailed reasoning written only inside thinking block.'],
      thoughtCount: 1
    },
    { msgIndex: 2, role: 'user', text: sentActions[1].text },
    {
      msgIndex: 3,
      role: 'assistant',
      id: 't-think-end',
      text: '',
      html: '',
      thoughtLabel: '思考过程',
      thoughtText: 'Second turn also ended with thinking only reusing t-think-end.',
      thoughts: ['Second turn also ended with thinking only reusing t-think-end.'],
      thoughtCount: 1,
      emptyReplyAnomaly: true
    }
  ];
  await snapTimer.fn();
  await new Promise((r) => setTimeout(r, 30));

  const round2Btn = msgEl.querySelector('.msg.assistant[data-msg-idx="3"] .empty-reply-recover-btn');
  assert.ok(round2Btn);
  assert.equal(round2Btn.disabled, false, '下一轮复用 t-think-end 时恢复按钮不得被上一轮锁死');
  assert.equal(round2Btn.textContent, '补出正文');

  let releaseHold2;
  holdAction = { promise: new Promise((r) => { releaseHold2 = r; }) };
  round2Btn.click();
  assert.equal(round2Btn.disabled, true);
  assert.equal(round2Btn.textContent, '发送中…');
  round2Btn.click();
  assert.equal(sentActions.length, 3, '第 2 轮在途防连点必须拦截第二次点击');

  holdAction = null;
  releaseHold2();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(round2Btn.disabled, true);
  assert.equal(round2Btn.textContent, '已请求补出');
  round2Btn.click();
  assert.equal(sentActions.length, 3, '第 2 轮已请求补出后再次点击不得重复提交');
});
