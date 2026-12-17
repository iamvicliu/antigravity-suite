'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');

const { buildMobileAppHtml } = require('../mobile-remote');

function createScrollJumpDomEnv() {
  const VOID_TAGS = new Set([
    'area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr'
  ]);
  const docListeners = new Map();
  const winListeners = new Map();
  const vvListeners = new Map();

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

  function makeNode(tagName = 'div') {
    const attrs = new Map();
    const listeners = new Map();
    const props = new Map();
    let ownText = '';
    let ownValue = '';
    const style = {
      display: '',
      height: '',
      minHeight: '',
      transform: '',
      bottom: '',
      paddingBottom: '',
      setProperty(k, v) { props.set(String(k), String(v)); },
      removeProperty(k) { props.delete(String(k)); },
      getPropertyValue(k) { return props.get(String(k)) || ''; }
    };
    const dataset = new Proxy({}, {
      set(target, prop, val) {
        target[prop] = String(val ?? '');
        const kebab = 'data-' + String(prop).replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());
        attrs.set(kebab, String(val ?? ''));
        return true;
      },
      deleteProperty(target, prop) {
        delete target[prop];
        const kebab = 'data-' + String(prop).replace(/[A-Z]/g, (m) => '-' + m.toLowerCase());
        attrs.delete(kebab);
        return true;
      }
    });
    const node = {
      tagName: String(tagName).toUpperCase(),
      nodeType: tagName === '#text' ? 3 : 1,
      children: [],
      childNodes: [],
      parentNode: null,
      parentElement: null,
      style,
      hidden: false,
      checked: false,
      disabled: false,
      dataset,
      scrollHeight: 100,
      clientHeight: 100,
      clientWidth: 320,
      offsetHeight: 40,
      offsetWidth: 320,
      offsetTop: 0,
      scrollTop: 0,
      selectionStart: 0,
      selectionEnd: 0,
      get value() { return ownValue; },
      set value(v) { ownValue = String(v ?? ''); },
      get id() { return attrs.get('id') || ''; },
      set id(v) { attrs.set('id', String(v || '')); },
      get className() { return attrs.get('class') || ''; },
      set className(v) { attrs.set('class', String(v || '')); },
      get textContent() {
        if (node.tagName === '#text') return ownText;
        if (node.childNodes.length === 0) return ownText;
        return node.childNodes.map((ch) => ch.textContent || '').join('') || ownText;
      },
      set textContent(v) {
        ownText = String(v ?? '');
        node.children = [];
        node.childNodes = [];
      },
      get innerText() { return node.textContent; },
      set innerText(v) { node.textContent = v; },
      get innerHTML() {
        if (node.children.length === 0) return ownText;
        return node.childNodes.map((ch) => {
          if (ch.nodeType === 3) return ch.textContent || '';
          const cls = ch.className ? ` class="${ch.className}"` : '';
          const idAttr = ch.id ? ` id="${ch.id}"` : '';
          return `<${ch.tagName.toLowerCase()}${idAttr}${cls}>${ch.innerHTML}</${ch.tagName.toLowerCase()}>`;
        }).join('');
      },
      set innerHTML(htmlStr) {
        ownText = String(htmlStr || '');
        node.children = [];
        node.childNodes = [];
        parseHtmlInto(node, ownText);
      },
      classList: {
        add(...list) {
          const cur = (attrs.get('class') || '').split(/\s+/).filter(Boolean);
          for (const c of list) if (c && !cur.includes(c)) cur.push(c);
          attrs.set('class', cur.join(' '));
        },
        remove(...list) {
          const rm = new Set(list);
          attrs.set('class', (attrs.get('class') || '').split(/\s+/).filter((c) => c && !rm.has(c)).join(' '));
        },
        toggle(c, force) {
          if (force === true) { node.classList.add(c); return true; }
          if (force === false) { node.classList.remove(c); return false; }
          if (node.classList.contains(c)) { node.classList.remove(c); return false; }
          node.classList.add(c);
          return true;
        },
        contains(c) {
          return (attrs.get('class') || '').split(/\s+/).includes(c);
        }
      },
      setAttribute(k, v) {
        const key = String(k);
        const val = String(v ?? '');
        attrs.set(key, val);
        if (key === 'hidden') node.hidden = true;
        if (key === 'checked') node.checked = true;
        if (key === 'disabled') node.disabled = true;
        if (key === 'value') ownValue = val;
        if (key.startsWith('data-')) dataset[kebabToCamel(key.slice(5))] = val;
      },
      getAttribute(k) { return attrs.has(String(k)) ? attrs.get(String(k)) : null; },
      hasAttribute(k) { return attrs.has(String(k)); },
      removeAttribute(k) {
        const key = String(k);
        if (key === 'hidden') node.hidden = false;
        if (key === 'checked') node.checked = false;
        if (key === 'disabled') node.disabled = false;
        attrs.delete(key);
        if (key.startsWith('data-')) delete dataset[kebabToCamel(key.slice(5))];
      },
      appendChild(child) {
        if (!child) return child;
        if (child.parentNode && typeof child.remove === 'function') child.remove();
        child.parentNode = node;
        child.parentElement = node.nodeType === 11 ? null : node;
        node.childNodes.push(child);
        if (child.nodeType !== 3) node.children.push(child);
        return child;
      },
      insertBefore(newNode, refNode) {
        if (!refNode) return node.appendChild(newNode);
        if (newNode.parentNode && typeof newNode.remove === 'function') newNode.remove();
        newNode.parentNode = node;
        newNode.parentElement = node.nodeType === 11 ? null : node;
        const ci = node.children.indexOf(refNode);
        if (ci >= 0) node.children.splice(ci, 0, newNode);
        else node.children.push(newNode);
        const cni = node.childNodes.indexOf(refNode);
        if (cni >= 0) node.childNodes.splice(cni, 0, newNode);
        else node.childNodes.push(newNode);
        return newNode;
      },
      remove() {
        if (!node.parentNode) return;
        const p = node.parentNode;
        const ci = p.children.indexOf(node);
        if (ci >= 0) p.children.splice(ci, 1);
        const cni = p.childNodes.indexOf(node);
        if (cni >= 0) p.childNodes.splice(cni, 1);
        node.parentNode = null;
        node.parentElement = null;
      },
      get firstChild() { return node.childNodes[0] || null; },
      get firstElementChild() { return node.children[0] || null; },
      get lastElementChild() { return node.children[node.children.length - 1] || null; },
      get nextElementSibling() {
        if (!node.parentNode) return null;
        const sib = node.parentNode.children;
        const idx = sib.indexOf(node);
        return idx >= 0 && idx + 1 < sib.length ? sib[idx + 1] : null;
      },
      get previousElementSibling() {
        if (!node.parentNode) return null;
        const sib = node.parentNode.children;
        const idx = sib.indexOf(node);
        return idx > 0 ? sib[idx - 1] : null;
      },
      contains(target) {
        let cur = target;
        while (cur) {
          if (cur === node) return true;
          cur = cur.parentNode || cur.parentElement;
        }
        return false;
      },
      matches(sel) { return matchesSelector(node, sel); },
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
            if (matchesSelector(ch, sel)) out.push(ch);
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
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      removeEventListener(type, fn) {
        const arr = listeners.get(type);
        if (!arr) return;
        const idx = arr.indexOf(fn);
        if (idx >= 0) arr.splice(idx, 1);
      },
      _emitDirect(type, ev) {
        for (const fn of [...(listeners.get(type) || [])]) fn.call(node, ev);
        if (type === 'click' && typeof node.onclick === 'function') node.onclick(ev);
      },
      dispatchEvent(ev = {}) {
        ev.target = ev.target || node;
        ev.stopPropagation = ev.stopPropagation || (() => { ev._stopped = true; });
        ev.preventDefault = ev.preventDefault || (() => { ev._prevented = true; });
        let cur = node;
        while (cur && !ev._stopped) {
          ev.currentTarget = cur;
          cur._emitDirect(ev.type, ev);
          cur = cur.parentElement;
        }
        return !ev._prevented;
      },
      click() {
        node.dispatchEvent({ type: 'click' });
      },
      focus() { doc.activeElement = node; },
      blur() { if (doc.activeElement === node) doc.activeElement = doc.body; },
      setSelectionRange(s, e) { node.selectionStart = s; node.selectionEnd = e; },
      scrollIntoView() {},
      scrollTo(opts) { if (opts && typeof opts.top === 'number') node.scrollTop = opts.top; },
      getBoundingClientRect() {
        return { left: 0, top: 0, width: node.clientWidth || 390, height: node.offsetHeight || 48, right: node.clientWidth || 390, bottom: node.offsetHeight || 48 };
      }
    };
    return node;
  }

  function parseHtmlInto(rootNode, html) {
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
    _emit(type, ev = {}) {
      for (const fn of [...(docListeners.get(type) || [])]) fn.call(doc, ev);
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

  const vv = {
    height: 844,
    offsetTop: 0,
    addEventListener(type, fn) {
      if (!vvListeners.has(type)) vvListeners.set(type, []);
      vvListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const arr = vvListeners.get(type);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    },
    _emit(type, ev = {}) {
      for (const fn of [...(vvListeners.get(type) || [])]) fn.call(vv, ev);
    }
  };

  const win = {
    document: doc,
    innerWidth: 390,
    innerHeight: 844,
    visualViewport: vv,
    navigator: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)', platform: 'iPhone', maxTouchPoints: 5 },
    location: { pathname: '/', search: '?token=demo-tok-123', protocol: 'https:', origin: 'https://demo.local', reload() {} },
    history: { replaceState() {} },
    localStorage: makeStorage(lsMap),
    sessionStorage: makeStorage(ssMap),
    AbortController,
    URL,
    URLSearchParams,
    matchMedia: (q) => ({ matches: /pointer:\s*coarse|hover:\s*none/.test(q), media: q, addEventListener() {}, addListener() {} }),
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
    encodeURIComponent,
    decodeURIComponent,
    CSS: { escape: (v) => String(v || '').replace(/["\\]/g, '\\$&') }
  });
  return { doc, win, vv, sandbox, lsMap, ssMap };
}

function attachFlexScrollPhysics(doc, vv) {
  const appEl = doc.querySelector('.app');
  const topbarEl = doc.querySelector('.topbar');
  const dockEl = doc.querySelector('.composer-dock');
  const toolbarEl = doc.querySelector('.composer-toolbar');
  const inputEl = doc.getElementById('input');
  const msgEl = doc.getElementById('messages');

  topbarEl.offsetHeight = 56;
  toolbarEl.offsetHeight = 40;
  inputEl.clientWidth = 340;
  inputEl.offsetWidth = 340;

  let taRawHeight = '';
  let dockMinHeight = '';
  let msgRawScrollTop = 0;
  const metrics = {
    autoResetCount: 0,
    unprotectedCollapseCount: 0,
    minDockHeightDuringAuto: null,
    clampCount: 0
  };

  const measureTextareaContentHeight = () => {
    const lines = Math.max(1, String(inputEl.value || '').split('\n').length);
    return lines * 28;
  };
  const currentTaRenderedH = () => {
    if (taRawHeight === 'auto' || !taRawHeight) return 28;
    const n = parseFloat(taRawHeight);
    return Number.isFinite(n) && n > 0 ? n : 28;
  };
  const currentDockHeight = () => {
    const natural = 64 + currentTaRenderedH();
    const minN = parseFloat(dockMinHeight);
    return Number.isFinite(minN) && minN > natural ? minN : natural;
  };
  const recomputeMsgLayout = () => {
    const appH = Math.max(320, Number(vv.height) || 844);
    appEl.offsetHeight = appH;
    const dockH = currentDockHeight();
    dockEl.offsetHeight = dockH;
    const nextClientH = Math.max(120, appH - 56 - dockH);
    msgEl.clientHeight = nextClientH;
    const maxScroll = Math.max(0, (Number(msgEl.scrollHeight) || 0) - nextClientH);
    if (msgRawScrollTop > maxScroll) {
      msgRawScrollTop = maxScroll;
      metrics.clampCount += 1;
      msgEl.dispatchEvent({ type: 'scroll' });
    }
  };

  Object.defineProperty(inputEl, 'scrollHeight', {
    configurable: true,
    get() { return measureTextareaContentHeight(); }
  });
  Object.defineProperty(inputEl, 'offsetHeight', {
    configurable: true,
    get() { return currentTaRenderedH(); }
  });
  Object.defineProperty(inputEl.style, 'height', {
    configurable: true,
    get() { return taRawHeight; },
    set(val) {
      const next = String(val ?? '');
      const prevH = currentTaRenderedH();
      if (next === 'auto') {
        metrics.autoResetCount += 1;
        if (prevH > 28 && !dockMinHeight) {
          metrics.unprotectedCollapseCount += 1;
        }
        metrics.minDockHeightDuringAuto = dockMinHeight;
      }
      taRawHeight = next;
      recomputeMsgLayout();
    }
  });

  Object.defineProperty(dockEl.style, 'minHeight', {
    configurable: true,
    get() { return dockMinHeight; },
    set(val) {
      dockMinHeight = String(val ?? '');
      recomputeMsgLayout();
    }
  });
  dockEl.getBoundingClientRect = () => ({
    left: 0,
    top: (Number(vv.height) || 844) - currentDockHeight(),
    width: 390,
    height: currentDockHeight(),
    right: 390,
    bottom: Number(vv.height) || 844
  });

  msgEl.scrollHeight = 2400;
  Object.defineProperty(msgEl, 'scrollTop', {
    configurable: true,
    get() { return msgRawScrollTop; },
    set(val) {
      const maxScroll = Math.max(0, (Number(msgEl.scrollHeight) || 0) - (Number(msgEl.clientHeight) || 0));
      const next = Math.max(0, Math.min(maxScroll, Number(val) || 0));
      msgRawScrollTop = next;
    }
  });

  recomputeMsgLayout();
  return { appEl, dockEl, inputEl, msgEl, metrics, recomputeMsgLayout };
}

function bootMobileAppInEnv(env, { mockMessages } = {}) {
  const html = buildMobileAppHtml({ deviceName: 'DemoHost' });
  const mainMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  const bodyMatch = html.match(/<body>([\s\S]*?)<script>/);
  assert.ok(mainMatch && bodyMatch);

  const uiTimers = new Set();
  const uiIntervals = new Set();
  let stopped = false;
  let pollCounter = 0;

  const messagesList = mockMessages || [
    { id: 't-u-0', role: 'user', text: 'first sample prompt', stepIndex: 0, msgIndex: 0 },
    { id: 't-a-1', role: 'assistant', text: 'first sample reply', html: '<p>first sample reply</p>', msgIndex: 1 },
    { id: 't-u-2', role: 'user', text: 'second sample prompt', stepIndex: 2, msgIndex: 2 },
    { id: 't-a-3', role: 'assistant', text: 'second sample reply', html: '<p>second sample reply</p>', msgIndex: 3 }
  ];

  const makeSnap = () => ({
    ok: true,
    sessionId: 'conv-scroll-1',
    activeConversationId: 'conv-scroll-1',
    currentProjectId: 'proj-a',
    currentProjectName: 'proj-a',
    currentWorkspacePaths: ['/Users/demo/proj-a'],
    title: 'Sample Chat',
    busy: false,
    isArchived: false,
    historySource: 'trajectory',
    totalMessages: messagesList.length,
    messagesStartIndex: 0,
    quota: { gemini: { remainingFraction: 0.8 }, claude: { remainingFraction: 0.7 } },
    projects: [{ id: 'proj-a', name: 'proj-a', path: '/Users/demo/proj-a', conversationCount: 1, lastConvUpdatedAt: Date.now() }],
    conversations: [{ id: 'conv-scroll-1', title: 'Sample Chat', projectId: 'proj-a', projectName: 'proj-a', active: true, status: 'idle', archived: false, updatedAt: Date.now() }],
    messages: messagesList.map((m) => ({ ...m }))
  });

  Object.assign(env.sandbox, {
    setTimeout: (fn, ms) => {
      if (stopped) return 0;
      const t = setTimeout(() => { uiTimers.delete(t); if (!stopped) fn(); }, Math.min(Number(ms) || 0, 15));
      uiTimers.add(t);
      return t;
    },
    clearTimeout: (t) => { uiTimers.delete(t); clearTimeout(t); },
    setInterval: (fn, ms) => {
      if (stopped) return 0;
      const t = setInterval(() => { if (!stopped) fn(); }, Math.max(80, Number(ms) || 80));
      uiIntervals.add(t);
      return t;
    },
    clearInterval: (t) => { uiIntervals.delete(t); clearInterval(t); },
    fetch: async (rawUrl) => {
      const u = new URL(String(rawUrl || ''), 'https://demo.local');
      const jsonHeaders = { get: (k) => (String(k).toLowerCase() === 'content-type' ? 'application/json' : '') };
      if (u.pathname === '/api/snapshot') {
        pollCounter += 1;
        return { ok: true, status: 200, headers: jsonHeaders, json: async () => makeSnap() };
      }
      return { ok: true, status: 200, headers: jsonHeaders, json: async () => ({ ok: true, items: [], threads: [], subagents: [], tasks: [], entries: [] }) };
    }
  });

  env.doc.body.innerHTML = bodyMatch[1];
  const physics = attachFlexScrollPhysics(env.doc, env.vv);
  const instrumentedScript = mainMatch[1].replace(
    /\}\)\(\);\s*$/,
    'window.__testHooks = { getStickBottom: () => stickBottom, renderSnapshot: (s) => renderSnapshot(s), hideInlineEditRecoveryBanner: () => hideInlineEditRecoveryBanner(), syncInlineEditRecoveryFromStorage: () => syncInlineEditRecoveryFromStorage(), getLatestSnap: () => latestSnap };\n})();\n'
  );
  assert.notEqual(instrumentedScript, mainMatch[1], '测试脚本应成功注入 __testHooks');
  vm.runInContext(instrumentedScript, env.sandbox);

  return {
    physics,
    makeSnap,
    hooks: () => env.win.__testHooks,
    getPollCounter: () => pollCounter,
    cleanup: () => {
      stopped = true;
      for (const t of uiTimers) clearTimeout(t);
      for (const iv of uiIntervals) clearInterval(iv);
      uiTimers.clear();
      uiIntervals.clear();
    }
  };
}

test('远程端 UI: 多行输入时滑到底部后持续轮询与视口抖动不得触发输入框塌陷及消息区往前跳', async () => {
  const env = createScrollJumpDomEnv();
  const app = bootMobileAppInEnv(env);
  try {
    await new Promise((r) => setTimeout(r, 60));
    const { inputEl, msgEl, metrics } = app.physics;

    // 1. 聚焦输入 3 行文本（高度 84px），模拟键盘弹起后视口缩至 480px
    inputEl.focus();
    env.vv.height = 480;
    env.vv._emit('resize');
    inputEl.value = 'line 1\nline 2\nline 3';
    inputEl.dispatchEvent({ type: 'input' });
    assert.equal(inputEl.style.height, '84px');

    // 2. 用户滑动上方消息区到最底部
    msgEl.scrollHeight = 2400;
    const bottomTop = msgEl.scrollHeight - msgEl.clientHeight;
    msgEl.scrollTop = bottomTop;
    msgEl.dispatchEvent({ type: 'scroll' });
    assert.equal(app.hooks().getStickBottom(), true);

    const autoBeforePoll = metrics.autoResetCount;
    const clampBeforePoll = metrics.clampCount;

    // 3. 连续触发多轮快照轮询与 visualViewport.scroll 抖动
    for (let i = 0; i < 4; i++) {
      app.hooks().renderSnapshot(app.hooks().getLatestSnap());
      env.vv._emit('scroll');
      await new Promise((r) => setTimeout(r, 25));
    }

    assert.equal(metrics.autoResetCount, autoBeforePoll, '无变化轮询不得反复将 #input.style.height 置为 auto');
    assert.equal(metrics.unprotectedCollapseCount, 0, '不得发生未锁定 composer-dock 的高度塌陷');
    assert.equal(metrics.clampCount, clampBeforePoll, 'msgEl.scrollTop 不得被浏览器向下钳制');
    assert.equal(msgEl.scrollTop, bottomTop, '滑到最底下后消息区不得往前跳');
    assert.equal(app.hooks().getStickBottom(), true, 'stickBottom 应保持为 true');
  } finally {
    app.cleanup();
  }
});

test('远程端 UI: 多行输入继续换行增高时锁定 composer-dock 高度且结束后贴底不断裂', async () => {
  const env = createScrollJumpDomEnv();
  const app = bootMobileAppInEnv(env);
  try {
    await new Promise((r) => setTimeout(r, 60));
    const { dockEl, inputEl, msgEl, metrics } = app.physics;

    // 先输入 2 行（56px）并滑到最底部
    inputEl.value = 'line 1\nline 2';
    inputEl.dispatchEvent({ type: 'input' });
    assert.equal(inputEl.style.height, '56px');

    msgEl.scrollHeight = 2400;
    msgEl.scrollTop = msgEl.scrollHeight - msgEl.clientHeight;
    msgEl.dispatchEvent({ type: 'scroll' });
    assert.equal(app.hooks().getStickBottom(), true);

    // 继续输入第 3 行（84px）
    inputEl.value = 'line 1\nline 2\nline 3';
    inputEl.dispatchEvent({ type: 'input' });

    assert.equal(inputEl.style.height, '84px');
    assert.equal(dockEl.style.minHeight, '', '重测完成后应清除临时 minHeight 锁定');
    assert.equal(metrics.unprotectedCollapseCount, 0, 'textarea 设为 auto 测量期间必须锁定 composer-dock 最小高度');
    const newBottomTop = msgEl.scrollHeight - msgEl.clientHeight;
    assert.equal(msgEl.scrollTop, newBottomTop, '输入框增高后仍应紧密贴底');
    assert.equal(app.hooks().getStickBottom(), true);
  } finally {
    app.cleanup();
  }
});

test('远程端 UI: 消息区停留在中间阅读位置时，输入多行或轮询不得往前跳也不得强行拉回底部', async () => {
  const env = createScrollJumpDomEnv();
  const app = bootMobileAppInEnv(env);
  try {
    await new Promise((r) => setTimeout(r, 60));
    const { inputEl, msgEl, metrics } = app.physics;

    msgEl.scrollHeight = 2400;
    const middleTop = 620;
    msgEl.scrollTop = middleTop;
    msgEl.dispatchEvent({ type: 'scroll' });
    assert.equal(app.hooks().getStickBottom(), false);

    // 停在中间时输入 3 行文本并触发快照轮询
    inputEl.value = 'line 1\nline 2\nline 3';
    inputEl.dispatchEvent({ type: 'input' });
    app.hooks().renderSnapshot(app.hooks().getLatestSnap());
    env.vv._emit('scroll');
    await new Promise((r) => setTimeout(r, 30));

    assert.equal(metrics.unprotectedCollapseCount, 0);
    assert.equal(msgEl.scrollTop, middleTop, '中间阅读位置不得跳动或被强拉到底部');
    assert.equal(app.hooks().getStickBottom(), false);
  } finally {
    app.cleanup();
  }
});

test('远程端 UI: 键盘弹出时向上轻滑（仍在 80px 内）触发 visualViewport scroll 抖动不得强行拽回底部', async () => {
  const env = createScrollJumpDomEnv();
  const app = bootMobileAppInEnv(env);
  try {
    await new Promise((r) => setTimeout(r, 60));
    const { inputEl, msgEl } = app.physics;

    inputEl.focus();
    env.vv.height = 480;
    env.vv._emit('resize');
    inputEl.value = 'line 1\nline 2\nline 3';
    inputEl.dispatchEvent({ type: 'input' });

    msgEl.scrollHeight = 2400;
    const maxScroll = msgEl.scrollHeight - msgEl.clientHeight;
    const slightlyUpTop = maxScroll - 40;
    msgEl.scrollTop = slightlyUpTop;
    msgEl.dispatchEvent({ type: 'scroll' });
    assert.equal(app.hooks().getStickBottom(), true);

    // 高度和键盘态均未发生变化，仅 visualViewport.scroll 触发（例如 iOS 手指拖拽边缘抖动）
    env.vv.offsetTop = 2;
    env.vv._emit('scroll');

    assert.equal(msgEl.scrollTop, slightlyUpTop, '无高度变化的 visualViewport.scroll 不得强行把用户拉回最底');
  } finally {
    app.cleanup();
  }
});

test('远程端 UI: 无编辑恢复横幅时 hideInlineEditRecoveryBanner 必须空操作且不重测输入框高度', async () => {
  const env = createScrollJumpDomEnv();
  const app = bootMobileAppInEnv(env);
  try {
    await new Promise((r) => setTimeout(r, 60));
    const { inputEl, metrics } = app.physics;

    inputEl.value = 'line 1\nline 2\nline 3';
    inputEl.dispatchEvent({ type: 'input' });
    const autoBefore = metrics.autoResetCount;

    assert.equal(env.doc.getElementById('msg-edit-recovery-banner'), null);
    app.hooks().hideInlineEditRecoveryBanner();
    app.hooks().syncInlineEditRecoveryFromStorage();

    assert.equal(metrics.autoResetCount, autoBefore, '无恢复横幅时不得触发 syncComposerTextareaHeight');
    assert.equal(inputEl.style.height, '84px');
  } finally {
    app.cleanup();
  }
});

test('远程端 UI: 右侧统一 5 键悬浮导航栏支持短视口紧凑态、软键盘隐藏与开关控制', async () => {
  const manyMsgs = [];
  for (let i = 0; i < 6; i++) {
    manyMsgs.push({ id: `u-${i}`, role: 'user', text: `sample q ${i}`, stepIndex: i * 2, msgIndex: i * 2 });
    manyMsgs.push({ id: `a-${i}`, role: 'assistant', text: `sample a ${i}`, html: `<p>sample a ${i}</p>`, msgIndex: i * 2 + 1 });
  }
  const env = createScrollJumpDomEnv();
  const app = bootMobileAppInEnv(env, { mockMessages: manyMsgs });
  try {
    await new Promise((r) => setTimeout(r, 60));
    const navEl = env.doc.getElementById('chat-nav-float');
    const stageEl = env.doc.querySelector('.messages-stage');
    assert.ok(navEl && stageEl);
    assert.equal(navEl.parentElement, stageEl, '#chat-nav-float 必须挂载在 .messages-stage 内部');
    assert.equal(env.doc.getElementById('msg-rail'), null, '旧点阵导览条 #msg-rail 应已移除');
    assert.equal(env.doc.getElementById('btn-jump-last-user'), null, '旧回到上次提问圆钮应已移除');
    assert.ok(env.doc.getElementById('btn-jump-prompt'), '应保留底部待选问题提示胶囊');
    assert.equal(navEl.querySelectorAll('.chat-nav-btn').length, 5, '应渲染 5 枚统一导航按钮');
    assert.equal(navEl.hidden, false);
    assert.equal(env.doc.body.classList.contains('has-chat-nav'), true);
    assert.equal(navEl.classList.contains('is-compact'), false);

    // 1. 短视口（140px）：切为紧凑态并保持可见
    stageEl.clientHeight = 140;
    app.physics.msgEl.clientHeight = 140;
    app.hooks().renderSnapshot(app.hooks().getLatestSnap());
    assert.equal(navEl.hidden, false);
    assert.equal(navEl.classList.contains('is-compact'), true, '短视口下应切为紧凑态避免裁切');

    // 2. 软键盘弹出（kb-open）：自动隐藏并清除 has-chat-nav
    app.physics.appEl.classList.add('kb-open');
    app.hooks().renderSnapshot(app.hooks().getLatestSnap());
    assert.equal(navEl.hidden, true, '软键盘弹出时应自动隐藏悬浮导航栏');
    assert.equal(env.doc.body.classList.contains('has-chat-nav'), false);
    app.physics.appEl.classList.remove('kb-open');

    // 3. 恢复正常高度并在设置中关闭开关
    stageEl.clientHeight = 620;
    app.physics.msgEl.clientHeight = 620;
    app.hooks().renderSnapshot(app.hooks().getLatestSnap());
    assert.equal(navEl.hidden, false);
    assert.equal(navEl.classList.contains('is-compact'), false);

    const toggleCb = env.doc.getElementById('rset-show-msg-rail');
    assert.ok(toggleCb);
    toggleCb.checked = false;
    toggleCb.dispatchEvent({ type: 'change', target: toggleCb });
    assert.equal(navEl.hidden, true, '关闭设置开关后应立即隐藏悬浮导航栏');
    assert.equal(env.doc.body.classList.contains('has-chat-nav'), false);

    toggleCb.checked = true;
    toggleCb.dispatchEvent({ type: 'change', target: toggleCb });
    assert.equal(navEl.hidden, false, '重新开启设置开关后应恢复显示悬浮导航栏');
  } finally {
    app.cleanup();
  }
});

test('远程端 UI: 5 键悬浮导航支持顶部、逐轮上下跳转（含连点）、底部及展开/收起思考同步', async () => {
  const msgs = [
    { id: 'u-0', role: 'user', text: 'sample prompt 1', stepIndex: 0, msgIndex: 0 },
    { id: 'a-1', role: 'assistant', text: 'sample reply 1', html: '<p>sample reply 1</p>', thoughtText: 'sample thought 1', msgIndex: 1 },
    { id: 'u-2', role: 'user', text: 'sample prompt 2', stepIndex: 2, msgIndex: 2 },
    { id: 'a-3', role: 'assistant', text: 'sample reply 2', html: '<p>sample reply 2</p>', thoughtText: 'sample thought 2', msgIndex: 3 },
    { id: 'u-4', role: 'user', text: 'sample prompt 3', stepIndex: 4, msgIndex: 4 },
    { id: 'a-5', role: 'assistant', text: 'sample reply 3', html: '<p>sample reply 3</p>', msgIndex: 5 }
  ];
  const env = createScrollJumpDomEnv();
  const app = bootMobileAppInEnv(env, { mockMessages: msgs });
  try {
    await new Promise((r) => setTimeout(r, 60));
    const { msgEl } = app.physics;
    msgEl.scrollHeight = 1800;
    msgEl.clientHeight = 500;
    const maxScroll = msgEl.scrollHeight - msgEl.clientHeight;

    const userEls = Array.from(msgEl.children).filter((el) => (
      el.classList?.contains('msg-user-group') || (el.classList?.contains('msg') && el.classList?.contains('user'))
    ));
    assert.equal(userEls.length, 3);
    userEls[0].offsetTop = 20;
    userEls[1].offsetTop = 480;
    userEls[2].offsetTop = 980;

    const btnTop = env.doc.getElementById('chat-nav-top');
    const btnPrev = env.doc.getElementById('chat-nav-prev');
    const btnNext = env.doc.getElementById('chat-nav-next');
    const btnBottom = env.doc.getElementById('chat-nav-bottom');
    const btnThink = env.doc.getElementById('chat-nav-think');

    // 从底部连续点击「上一轮」：第 3 轮 -> 第 2 轮 -> 第 1 轮 -> 顶部 0
    msgEl.scrollTop = maxScroll;
    btnPrev.dispatchEvent({ type: 'click' });
    assert.equal(msgEl.scrollTop, 970);
    assert.equal(app.hooks().getStickBottom(), false);
    assert.equal(userEls[2].classList.contains('msg-rail-flash'), true);

    btnPrev.dispatchEvent({ type: 'click' });
    assert.equal(msgEl.scrollTop, 470);
    assert.equal(userEls[1].classList.contains('msg-rail-flash'), true);

    btnPrev.dispatchEvent({ type: 'click' });
    assert.equal(msgEl.scrollTop, 10);
    assert.equal(userEls[0].classList.contains('msg-rail-flash'), true);

    btnPrev.dispatchEvent({ type: 'click' });
    assert.equal(msgEl.scrollTop, 0);

    // 从顶部连续点击「下一轮」：第 2 轮 -> 第 3 轮 -> 底部（恢复 stickBottom）
    btnNext.dispatchEvent({ type: 'click' });
    assert.equal(msgEl.scrollTop, 470);
    btnNext.dispatchEvent({ type: 'click' });
    assert.equal(msgEl.scrollTop, 970);
    btnNext.dispatchEvent({ type: 'click' });
    assert.equal(msgEl.scrollTop, maxScroll);
    assert.equal(app.hooks().getStickBottom(), true);

    // 「顶部」与「底部」直达
    btnTop.dispatchEvent({ type: 'click' });
    assert.equal(msgEl.scrollTop, 0);
    assert.equal(app.hooks().getStickBottom(), false);
    btnBottom.dispatchEvent({ type: 'click' });
    assert.equal(msgEl.scrollTop, maxScroll);
    assert.equal(app.hooks().getStickBottom(), true);

    // 「展开思考 / 收起思考」联动切换（即使默认 showThinking=false 隐藏思考区也能一键揭示并展开）
    const thoughtBoxes = Array.from(msgEl.querySelectorAll('.thought-box'));
    assert.equal(thoughtBoxes.length, 2);
    assert.equal(env.doc.body.classList.contains('hide-thinking'), true);
    assert.equal(env.doc.body.classList.contains('chat-nav-reveal-thinking'), false);
    assert.equal(btnThink.getAttribute('aria-pressed'), 'false');
    assert.equal(btnThink.classList.contains('is-active'), false);
    assert.equal(btnThink.querySelector('.chat-nav-label').textContent, '展开思考');

    btnThink.dispatchEvent({ type: 'click' });
    assert.equal(env.doc.body.classList.contains('chat-nav-reveal-thinking'), true, '默认隐藏思考区时点击灯泡应临时揭示思考块');
    assert.equal(thoughtBoxes.every((b) => Boolean(b.open)), true);
    assert.equal(btnThink.getAttribute('aria-pressed'), 'true');
    assert.equal(btnThink.classList.contains('is-active'), true);
    assert.equal(btnThink.querySelector('.chat-nav-label').textContent, '收起思考');

    btnThink.dispatchEvent({ type: 'click' });
    assert.equal(env.doc.body.classList.contains('chat-nav-reveal-thinking'), false, '再次点击收起思考应恢复隐藏态');
    assert.equal(thoughtBoxes.every((b) => !b.open), true);
    assert.equal(btnThink.getAttribute('aria-pressed'), 'false');
    assert.equal(btnThink.classList.contains('is-active'), false);
    assert.equal(btnThink.querySelector('.chat-nav-label').textContent, '展开思考');

    // 底部快捷栏不再出现重复的「展开/收起思考」按钮
    const chipsText = Array.from(env.doc.getElementById('chips').children).map((c) => String(c.textContent || ''));
    assert.equal(chipsText.includes('展开/收起思考'), false, '底部快捷栏不应重复展示「展开/收起思考」');
    assert.equal(chipsText.includes('/compact'), true, '底部快捷栏应保留 /compact');
  } finally {
    app.cleanup();
  }
});
