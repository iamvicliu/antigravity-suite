const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..');
const {
  extractMessagesFromTrajectorySteps,
  createSessionCatalogStore,
  createConversationHistoryManager,
  createRemoteHttpHandler,
  buildMobileAppHtml
} = require('../mobile-remote');

function makeTempDir(prefix = 'ag-edit-recall-') {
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

  function makeNode(tagName = 'div') {
    const attrs = new Map();
    const listeners = new Map();
    const props = new Map();
    let ownText = '';
    let ownValue = '';
    const style = {
      display: '',
      height: '',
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
      getBoundingClientRect() { return { left: 16, top: 64, width: 320, height: 48, right: 336, bottom: 112 }; }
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
    location: { pathname: '/', search: '?token=demo-tok-123', protocol: 'https:', origin: 'https://demo.local', reload() {} },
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
    encodeURIComponent,
    decodeURIComponent,
    CSS: { escape: (v) => String(v || '').replace(/["\\]/g, '\\$&') }
  });
  return { doc, win, sandbox, lsMap, ssMap };
}

test('extractMessagesFromTrajectorySteps: 为已发送用户消息透传权威 stepIndex 并跳过排队消息', () => {
  const steps = [
    {
      type: 'CORTEX_STEP_TYPE_USER_INPUT',
      metadata: { sourceTrajectoryStepInfo: { stepIndex: 10 } },
      userInput: { userResponse: 'first sample prompt' }
    },
    {
      type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
      status: 'CORTEX_STEP_STATUS_DONE',
      plannerResponse: { modifiedResponse: 'first sample reply' }
    },
    {
      type: 'CORTEX_STEP_TYPE_USER_INPUT',
      stepIndex: 12,
      userInput: { userResponse: 'second sample prompt' }
    },
    {
      type: 'CORTEX_STEP_TYPE_USER_INPUT',
      status: 'CORTEX_STEP_STATUS_QUEUED',
      userInput: { userResponse: 'queued sample prompt' }
    }
  ];
  const msgs = extractMessagesFromTrajectorySteps(steps, { stepOffset: 4 });
  assert.equal(msgs.length, 3);
  assert.equal(msgs[0].role, 'user');
  assert.equal(msgs[0].stepIndex, 10);
  assert.equal(msgs[2].role, 'user');
  assert.equal(msgs[2].stepIndex, 12);

  const fallbackMsgs = extractMessagesFromTrajectorySteps([
    {
      type: 'CORTEX_STEP_TYPE_USER_INPUT',
      userInput: { userResponse: 'offset prompt' }
    }
  ], { stepOffset: 7 });
  assert.equal(fallbackMsgs.length, 1);
  assert.equal(fallbackMsgs[0].stepIndex, 7);
});

test('POST /api/action (revert-message & edit-sent-message): 鉴权、参数/状态/二次确认门禁、缓存失效与部分失败保护', async () => {
  const tmpDir = makeTempDir('ag-http-revert-');
  const demoToken = 'demo-revert-token-0123456789';
  let catStatus = 'idle';
  let catArchived = false;
  let invalidatedIds = [];
  let performedPayloads = [];
  let nextPerformResult = null;
  let currentMessages = [
    { role: 'user', text: 'first message', stepIndex: 0, msgIndex: 0 },
    { role: 'assistant', text: 'first reply', msgIndex: 1 },
    { role: 'user', text: 'second message', stepIndex: 2, msgIndex: 2 },
    { role: 'assistant', text: 'second reply', msgIndex: 3 }
  ];

  const catStore = {
    isSideQuestionId: () => false,
    isSubagentId: () => false,
    listConversations: () => ({
      conversations: [
        { id: 'conv-1', title: 'Chat A', projectId: 'proj-a', status: catStatus, archived: catArchived }
      ]
    }),
    getCachedTrajectoryMeta: () => ({ status: catStatus, archived: catArchived }),
    invalidateWaitingProbe: () => {}
  };
  const historyManager = {
    invalidateSession: (cid) => { invalidatedIds.push(cid); }
  };
  const handler = createRemoteHttpHandler(
    { port: 0, token: demoToken, hostName: 'demo-host' },
    {
      allowPrivateOnly: true,
      configDir: tmpDir,
      catalogStore: catStore,
      historyManager,
      performAction: async (p) => {
        performedPayloads.push(p);
        return nextPerformResult || { ok: true, actionResult: { ok: true, reverted: true } };
      },
      fetchSnapshot: async () => ({
        ok: true,
        sessionId: 'conv-1',
        activeConversationId: 'conv-1',
        historySource: 'trajectory',
        totalMessages: currentMessages.length,
        messagesStartIndex: 0,
        projects: [{ id: 'proj-a', name: 'proj-a', workspacePaths: ['/Users/demo/proj-a'] }],
        conversations: [{ id: 'conv-1', title: 'Chat A', projectId: 'proj-a', active: true, status: catStatus, archived: catArchived }],
        messages: currentMessages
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

    // 1. 未鉴权 401
    const unauth = await requestJson(port, '/api/action', {
      method: 'POST',
      body: { action: 'revert-message', conversationId: 'conv-1', stepIndex: 2 }
    });
    assert.equal(unauth.status, 401);

    // 2. 非法会话 ID / 缺少 stepIndex / 编辑空正文
    const badCid = await requestJson(port, '/api/action', {
      method: 'POST',
      headers: authHeaders,
      body: { action: 'revert-message', conversationId: '__new__', stepIndex: 0 }
    });
    assert.equal(badCid.json?.ok, false);

    const badStep = await requestJson(port, '/api/action', {
      method: 'POST',
      headers: authHeaders,
      body: { action: 'revert-message', conversationId: 'conv-1', stepIndex: -1 }
    });
    assert.equal(badStep.json?.ok, false);

    const emptyEdit = await requestJson(port, '/api/action', {
      method: 'POST',
      headers: authHeaders,
      body: { action: 'edit-sent-message', conversationId: 'conv-1', stepIndex: 2, text: '   ' }
    });
    assert.equal(emptyEdit.json?.ok, false);

    // 3. 回滚本地代码改动缺少 confirmFileRollback 二次确认门禁
    const noConfirm = await requestJson(port, '/api/action', {
      method: 'POST',
      headers: authHeaders,
      body: { action: 'revert-message', conversationId: 'conv-1', stepIndex: 2, conversationOnly: false }
    });
    assert.equal(noConfirm.json?.ok, false);
    assert.match(noConfirm.json?.error || '', /二次确认/);
    assert.equal(performedPayloads.length, 0);

    // 4. 运行中与已归档拦截（未显式携带 stopBeforeRevert 时拦停，携带 stopBeforeRevert: true 放行并透传）
    catStatus = 'running';
    const whileRunning = await requestJson(port, '/api/action', {
      method: 'POST',
      headers: authHeaders,
      body: { action: 'revert-message', conversationId: 'conv-1', stepIndex: 2 }
    });
    assert.equal(whileRunning.json?.ok, false);
    assert.match(whileRunning.json?.error || '', /生成中/);

    const whileRunningWithStop = await requestJson(port, '/api/action', {
      method: 'POST',
      headers: authHeaders,
      body: { action: 'revert-message', conversationId: 'conv-1', stepIndex: 2, stopBeforeRevert: true }
    });
    assert.equal(whileRunningWithStop.json?.ok, true);
    assert.equal(performedPayloads.at(-1).stopBeforeRevert, true);
    catStatus = 'idle';

    // 4b. step_index_out_of_bounds 透传 errorCode 与 softRecallEligible（仅 conversationOnly=true 为真）
    nextPerformResult = {
      ok: false,
      actionResult: {
        ok: false,
        reverted: false,
        errorCode: 'step_index_out_of_bounds',
        softRecallEligible: true,
        error: '该消息在助手回复前已中断，Antigravity 底层暂不支持删除末尾无回复步骤'
      }
    };
    const oobConvOnly = await requestJson(port, '/api/action', {
      method: 'POST',
      headers: authHeaders,
      body: { action: 'revert-message', conversationId: 'conv-1', stepIndex: 10, conversationOnly: true }
    });
    assert.equal(oobConvOnly.json?.ok, false);
    assert.equal(oobConvOnly.json?.errorCode, 'step_index_out_of_bounds');
    assert.equal(oobConvOnly.json?.softRecallEligible, true);

    const oobWithFiles = await requestJson(port, '/api/action', {
      method: 'POST',
      headers: authHeaders,
      body: { action: 'revert-message', conversationId: 'conv-1', stepIndex: 10, conversationOnly: false, confirmFileRollback: true }
    });
    assert.equal(oobWithFiles.json?.ok, false);
    assert.equal(oobWithFiles.json?.errorCode, 'step_index_out_of_bounds');
    assert.equal(oobWithFiles.json?.softRecallEligible, undefined);
    nextPerformResult = { ok: true, actionResult: { ok: true, reverted: true } };
    invalidatedIds.length = 0;

    catArchived = true;
    const whileArch = await requestJson(port, '/api/action', {
      method: 'POST',
      headers: authHeaders,
      body: { action: 'edit-sent-message', conversationId: 'conv-1', stepIndex: 2, text: 'new text' }
    });
    assert.equal(whileArch.json?.ok, false);
    assert.match(whileArch.json?.error || '', /归档/);
    catArchived = false;

    // 5. 正常撤回（含 stepIndex: 0 边界与默认 conversationOnly=true）
    currentMessages = [];
    const okRevert = await requestJson(port, '/api/action', {
      method: 'POST',
      headers: authHeaders,
      body: { action: 'revert-message', conversationId: 'conv-1', stepIndex: 0 }
    });
    assert.equal(okRevert.json?.ok, true);
    assert.equal(okRevert.json?.reverted, true);
    assert.equal(performedPayloads.at(-1).stepIndex, 0);
    assert.equal(performedPayloads.at(-1).conversationOnly, true);
    assert.deepEqual(invalidatedIds, ['conv-1']);
    assert.equal(okRevert.json?.snapshot?.totalMessages, 0);

    // 6. 正常编辑重发 + 显式确认回滚本地代码
    currentMessages = [
      { role: 'user', text: 'edited sample message', stepIndex: 0, msgIndex: 0 }
    ];
    nextPerformResult = { ok: true, actionResult: { ok: true, reverted: true, resent: true } };
    const okEdit = await requestJson(port, '/api/action', {
      method: 'POST',
      headers: authHeaders,
      body: {
        action: 'edit-sent-message',
        conversationId: 'conv-1',
        stepIndex: 0,
        text: 'edited sample message',
        conversationOnly: false,
        confirmFileRollback: true
      }
    });
    assert.equal(okEdit.json?.ok, true);
    assert.equal(okEdit.json?.reverted, true);
    assert.equal(performedPayloads.at(-1).conversationOnly, false);
    assert.equal(performedPayloads.at(-1).confirmFileRollback, true);
    assert.equal(performedPayloads.at(-1).text, 'edited sample message');
    assert.equal(okEdit.json?.snapshot?.messages?.[0]?.text, 'edited sample message');

    // 7. 部分失败（已撤回但重发失败）：仍需失效缓存并透传 reverted=true, resendFailed=true
    nextPerformResult = {
      ok: false,
      actionResult: { ok: false, reverted: true, resendFailed: true, error: '旧对话已撤回，但自动重发失败' }
    };
    const partialRes = await requestJson(port, '/api/action', {
      method: 'POST',
      headers: authHeaders,
      body: { action: 'edit-sent-message', conversationId: 'conv-1', stepIndex: 0, text: 'retry text' }
    });
    assert.equal(partialRes.json?.ok, false);
    assert.equal(partialRes.json?.reverted, true);
    assert.equal(partialRes.json?.resendFailed, true);
    assert.equal(invalidatedIds.length, 3);
  } finally {
    try { srv.closeAllConnections?.(); } catch {}
    try { await new Promise((resolve) => srv.close(() => resolve())); } catch {}
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});

test('远程端 UI: 已发消息操作栏渲染、原位编辑重发、撤回弹窗、轮询保活与不新增常驻停止按钮', async () => {
  const html = buildMobileAppHtml({ deviceName: 'DemoHost' });
  const mainMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  const bodyMatch = html.match(/<body>([\s\S]*?)<script>/);
  assert.ok(mainMatch && bodyMatch);

  // 确认未新增独立常驻停止按钮
  assert.ok(!bodyMatch[1].includes('id="btn-stop"'), '不得新增独立常驻停止按钮');

  const env = createMiniDomEnv();
  const uiTimers = new Set();
  const uiIntervals = new Set();
  let stopped = false;
  let mockArchived = false;
  let mockBusy = false;
  let mockMessages = [
    { id: 't-u-0', role: 'user', text: 'first sample question', stepIndex: 0, msgIndex: 0 },
    { id: 't-a-1', role: 'assistant', text: 'first sample answer', html: '<p>first sample answer</p>', msgIndex: 1 },
    { id: 't-u-2', role: 'user', text: 'second sample question', stepIndex: 2, msgIndex: 2 },
    { id: 't-a-3', role: 'assistant', text: 'second sample answer', html: '<p>second sample answer</p>', msgIndex: 3 }
  ];
  const postedActions = [];

  const makeSnap = () => ({
    ok: true,
    sessionId: 'conv-ui-1',
    activeConversationId: 'conv-ui-1',
    currentProjectId: 'proj-a',
    currentProjectName: 'proj-a',
    currentWorkspacePaths: ['/Users/demo/proj-a'],
    title: 'Sample Chat',
    busy: mockBusy,
    isArchived: mockArchived,
    historySource: 'trajectory',
    totalMessages: mockMessages.length,
    messagesStartIndex: 0,
    quota: { gemini: { remainingFraction: 0.8 }, claude: { remainingFraction: 0.7 } },
    projects: [{ id: 'proj-a', name: 'proj-a', path: '/Users/demo/proj-a', conversationCount: 1, lastConvUpdatedAt: Date.now() }],
    conversations: [{ id: 'conv-ui-1', title: 'Sample Chat', projectId: 'proj-a', projectName: 'proj-a', active: true, status: mockBusy ? 'running' : 'idle', archived: mockArchived, updatedAt: Date.now() }],
    messages: mockMessages.map((m) => ({ ...m }))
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
    fetch: async (rawUrl, init = {}) => {
      const u = new URL(String(rawUrl || ''), 'https://demo.local');
      const jsonHeaders = { get: (k) => (String(k).toLowerCase() === 'content-type' ? 'application/json' : '') };
      if (u.pathname === '/api/snapshot') {
        return { ok: true, status: 200, headers: jsonHeaders, json: async () => makeSnap() };
      }
      if (u.pathname === '/api/action') {
        const payload = JSON.parse(String(init.body || '{}'));
        postedActions.push(payload);
        if (payload.action === 'edit-sent-message') {
          mockMessages = [
            { id: 't-u-0', role: 'user', text: 'first sample question', stepIndex: 0, msgIndex: 0 },
            { id: 't-a-1', role: 'assistant', text: 'first sample answer', html: '<p>first sample answer</p>', msgIndex: 1 },
            { id: 't-u-2', role: 'user', text: payload.text, stepIndex: 2, msgIndex: 2 }
          ];
          return {
            ok: true,
            status: 200,
            headers: jsonHeaders,
            json: async () => ({ ok: true, reverted: true, actionResult: { ok: true, reverted: true, resent: true }, snapshot: makeSnap() })
          };
        }
        if (payload.action === 'revert-message') {
          mockMessages = [];
          return {
            ok: true,
            status: 200,
            headers: jsonHeaders,
            json: async () => ({ ok: true, reverted: true, actionResult: { ok: true, reverted: true }, snapshot: makeSnap() })
          };
        }
        return { ok: true, status: 200, headers: jsonHeaders, json: async () => ({ ok: true, snapshot: makeSnap() }) };
      }
      return { ok: true, status: 200, headers: jsonHeaders, json: async () => ({ ok: true, items: [], threads: [], subagents: [], tasks: [], entries: [] }) };
    }
  });

  env.doc.body.innerHTML = bodyMatch[1];

  try {
    vm.runInContext(mainMatch[1], env.sandbox);
    await new Promise((r) => setTimeout(r, 60));

    // 1. 活跃会话用户消息下方同时显示 复制 / 编辑重发 / 撤回（包含 stepIndex: 0）
    const editBtns = env.doc.querySelectorAll('.msg-edit-btn');
    const recallBtns = env.doc.querySelectorAll('.msg-recall-btn');
    assert.equal(editBtns.length, 2);
    assert.equal(recallBtns.length, 2);
    assert.equal(editBtns[0].dataset.stepIdx, '0');
    assert.equal(editBtns[1].dataset.stepIdx, '2');

    // 2. 点击「编辑重发」展开原位编辑框
    editBtns[1].click();
    let editBox = env.doc.querySelector('.msg-inline-edit-box');
    assert.ok(editBox, '点击编辑重发应挂载 .msg-inline-edit-box');
    let editTa = editBox.querySelector('.msg-inline-edit-ta');
    assert.equal(editTa.value, 'second sample question');
    editTa.value = 'edited question text';
    editTa.dispatchEvent({ type: 'input' });

    // 取消勾选“仅撤回对话记录”触发二次危险确认门禁
    const editChk = editBox.querySelector('.msg-inline-edit-chk');
    editChk.checked = false;
    editChk.dispatchEvent({ type: 'change' });
    const submitBtn = editBox.querySelector('.msg-inline-edit-submit');
    submitBtn.click();
    assert.equal(postedActions.length, 0, '首次点击仅进入危险二次确认，不得直接提交');
    assert.match(submitBtn.textContent, /确认同时回滚/);

    // 再次点击确认发送 edit-sent-message
    submitBtn.click();
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(postedActions.length, 1);
    assert.equal(postedActions[0].action, 'edit-sent-message');
    assert.equal(postedActions[0].stepIndex, 2);
    assert.equal(postedActions[0].text, 'edited question text');
    assert.equal(postedActions[0].conversationOnly, false);
    assert.equal(postedActions[0].confirmFileRollback, true);
    assert.equal(env.doc.querySelector('.msg-inline-edit-box'), null, '提交成功后应关闭编辑框');
    assert.ok(env.doc.getElementById('messages').textContent.includes('edited question text'));

    // 3. 撤回消息流程：微信式撤回不自动覆盖主输入框草稿，底部显示「已撤回一条消息 · 重新编辑」，草稿非空需二次确认替换
    const mainInput = env.doc.getElementById('input');
    mainInput.value = 'unsent user draft';
    const recallBtn0 = env.doc.querySelectorAll('.msg-recall-btn')[0];
    recallBtn0.click();
    const bd = env.doc.getElementById('conv-dialog-backdrop');
    assert.equal(bd.hidden, false);
    const confirmBtn = bd.querySelector('#recall-confirm-btn');
    assert.ok(confirmBtn);
    confirmBtn.click();
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(postedActions.length, 2);
    assert.equal(postedActions[1].action, 'revert-message');
    assert.equal(postedActions[1].stepIndex, 0);
    assert.equal(postedActions[1].conversationOnly, true);
    assert.equal(mainInput.value, 'unsent user draft', '主输入框已有草稿时撤回不得覆盖');
    assert.equal(bd.hidden, true);
    let reeditBtn = env.doc.querySelector('.msg-recalled-reedit-btn');
    assert.ok(reeditBtn, '撤回成功后应显示底部微信式重新编辑入口');
    // 主输入框已有其他草稿时，首次点击「重新编辑」只进入二次确认，不直接覆盖草稿
    reeditBtn.click();
    assert.equal(mainInput.value, 'unsent user draft');
    reeditBtn = env.doc.querySelector('.msg-recalled-reedit-btn');
    assert.match(reeditBtn.textContent, /确认替换草稿/);
    // 第二次点击才替换草稿并关闭提示条
    reeditBtn.click();
    assert.equal(mainInput.value, 'first sample question');
    assert.equal(env.doc.querySelector('.msg-recalled-notice'), null);

    // 4. 若主输入框为空，撤回后依然保持输入框干净，仅在点击「重新编辑」后才放回原消息正文
    mockMessages = [
      { id: 't-u-0', role: 'user', text: 'restore me into composer', stepIndex: 0, msgIndex: 0 }
    ];
    mainInput.value = '';
    env.doc.getElementById('btn-follow-desktop')?.click();
    await new Promise((r) => setTimeout(r, 40));
    const recallRestoreBtn = env.doc.querySelectorAll('.msg-recall-btn')[0];
    assert.ok(recallRestoreBtn);
    recallRestoreBtn.click();
    env.doc.getElementById('conv-dialog-backdrop').querySelector('#recall-confirm-btn').click();
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(mainInput.value, '', '撤回后不应直接将原内容塞入空输入框');
    const reeditBtnEmpty = env.doc.querySelector('.msg-recalled-reedit-btn');
    assert.ok(reeditBtnEmpty, '即使撤回最后一条消息清空会话，也应保留「重新编辑」入口');
    reeditBtnEmpty.click();
    assert.equal(mainInput.value, 'restore me into composer');
    assert.equal(env.doc.querySelector('.msg-recalled-notice'), null);

    // 5. 运行中(busy)：编辑重发保持拦截，但撤回允许打开「停止并撤回」弹窗并携带 stopBeforeRevert: true；已归档会话不渲染按钮
    mockMessages = [
      { id: 't-u-0', role: 'user', text: 'busy msg', stepIndex: 0, msgIndex: 0 }
    ];
    mockBusy = true;
    env.doc.getElementById('btn-follow-desktop')?.click();
    await new Promise((r) => setTimeout(r, 40));
    const actCountBeforeBusy = postedActions.length;
    env.doc.querySelectorAll('.msg-edit-btn')[0].click();
    assert.equal(env.doc.querySelector('.msg-inline-edit-box'), null, '生成中不得打开编辑框');
    assert.equal(postedActions.length, actCountBeforeBusy);

    env.doc.querySelectorAll('.msg-recall-btn')[0].click();
    assert.equal(bd.hidden, false, '生成中点击撤回应直接弹出「停止并撤回」确认框');
    assert.ok(bd.querySelector('.conv-dialog-busy-note'), '生成中撤回弹窗应提示将先自动停止生成');
    const stopRecallBtn = bd.querySelector('#recall-confirm-btn');
    assert.equal(stopRecallBtn.textContent, '停止并撤回');
    stopRecallBtn.click();
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(postedActions.at(-1).action, 'revert-message');
    assert.equal(postedActions.at(-1).stopBeforeRevert, true);
    assert.equal(bd.hidden, true);

    mockBusy = false;
    mockArchived = true;
    env.doc.getElementById('btn-follow-desktop')?.click();
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(env.doc.querySelectorAll('.msg-edit-btn').length, 0, '已归档会话不得渲染编辑重发按钮');
    assert.equal(env.doc.querySelectorAll('.msg-recall-btn').length, 0, '已归档会话不得渲染撤回按钮');
  } finally {
    stopped = true;
    for (const t of uiTimers) clearTimeout(t);
    for (const iv of uiIntervals) clearInterval(iv);
    uiTimers.clear();
    uiIntervals.clear();
  }
});

test('远程端 UI: 部分失败且输入框已有草稿与剪贴板失败时保留可恢复入口，且重载后从 sessionStorage 自动恢复', async () => {
  const html = buildMobileAppHtml({ deviceName: 'DemoHost' });
  const mainMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  const bodyMatch = html.match(/<body>([\s\S]*?)<script>/);
  assert.ok(mainMatch && bodyMatch);

  const runScenario = async (initialRecoveryRaw) => {
    const env = createMiniDomEnv();
    if (initialRecoveryRaw) {
      env.ssMap.set('ag_remote_inline_edit_recovery', initialRecoveryRaw);
    }
    const uiTimers = new Set();
    const uiIntervals = new Set();
    let stopped = false;
    let mockMessages = [
      { id: 't-u-0', role: 'user', text: 'original sample prompt', stepIndex: 0, msgIndex: 0 },
      { id: 't-a-1', role: 'assistant', text: 'original sample reply', html: '<p>original sample reply</p>', msgIndex: 1 }
    ];
    const makeSnap = () => ({
      ok: true,
      sessionId: 'conv-rec-1',
      activeConversationId: 'conv-rec-1',
      currentProjectId: 'proj-a',
      currentProjectName: 'proj-a',
      currentWorkspacePaths: ['/Users/demo/proj-a'],
      title: 'Recovery Chat',
      busy: false,
      isArchived: false,
      historySource: 'trajectory',
      totalMessages: mockMessages.length,
      messagesStartIndex: 0,
      quota: { gemini: { remainingFraction: 0.8 }, claude: { remainingFraction: 0.7 } },
      projects: [{ id: 'proj-a', name: 'proj-a', path: '/Users/demo/proj-a', conversationCount: 1, lastConvUpdatedAt: Date.now() }],
      conversations: [{ id: 'conv-rec-1', title: 'Recovery Chat', projectId: 'proj-a', projectName: 'proj-a', active: true, status: 'idle', archived: false, updatedAt: Date.now() }],
      messages: mockMessages.map((m) => ({ ...m }))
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
      fetch: async (rawUrl, init = {}) => {
        const u = new URL(String(rawUrl || ''), 'https://demo.local');
        const jsonHeaders = { get: (k) => (String(k).toLowerCase() === 'content-type' ? 'application/json' : '') };
        if (u.pathname === '/api/snapshot') {
          return { ok: true, status: 200, headers: jsonHeaders, json: async () => makeSnap() };
        }
        if (u.pathname === '/api/action') {
          const payload = JSON.parse(String(init.body || '{}'));
          if (payload.action === 'edit-sent-message') {
            mockMessages = [];
            return {
              ok: true,
              status: 200,
              headers: jsonHeaders,
              json: async () => ({
                ok: false,
                reverted: true,
                resendFailed: true,
                error: '旧对话已撤回，但自动重发失败',
                snapshot: makeSnap()
              })
            };
          }
        }
        return { ok: true, status: 200, headers: jsonHeaders, json: async () => ({ ok: true, items: [], threads: [], subagents: [], tasks: [], entries: [] }) };
      }
    });
    env.doc.body.innerHTML = bodyMatch[1];
    vm.runInContext(mainMatch[1], env.sandbox);
    await new Promise((r) => setTimeout(r, 60));
    return {
      env,
      cleanup: () => {
        stopped = true;
        for (const t of uiTimers) clearTimeout(t);
        for (const iv of uiIntervals) clearInterval(iv);
        uiTimers.clear();
        uiIntervals.clear();
      }
    };
  };

  // 场景 A: 输入框已有草稿 + 剪贴板写入失败时，保留 sessionStorage 恢复键并展示可点击恢复条
  const s1 = await runScenario('');
  try {
    const mainInput = s1.env.doc.getElementById('input');
    mainInput.value = 'existing unsent draft';
    s1.env.doc.querySelectorAll('.msg-edit-btn')[0].click();
    const editBox = s1.env.doc.querySelector('.msg-inline-edit-box');
    const editTa = editBox.querySelector('.msg-inline-edit-ta');
    editTa.value = 'important edited prompt to keep';
    editTa.dispatchEvent({ type: 'input' });
    editBox.querySelector('.msg-inline-edit-submit').click();
    await new Promise((r) => setTimeout(r, 60));

    const persistedRaw = s1.env.ssMap.get('ag_remote_inline_edit_recovery');
    assert.ok(persistedRaw && persistedRaw.includes('important edited prompt to keep'), '剪贴板与自动回填均未成功时必须保留 sessionStorage 恢复内容');
    const banner = s1.env.doc.getElementById('msg-edit-recovery-banner');
    assert.ok(banner, '必须渲染可见的编辑恢复横幅 #msg-edit-recovery-banner');
    assert.equal(s1.env.doc.body.classList.contains('has-recovery-banner'), true, '展示恢复横幅时 body 必须启用 has-recovery-banner 底部留白类');
    assert.equal(banner.querySelector('.msg-edit-recovery-preview').textContent, 'important edited prompt to keep');
    const msgBoxEl = s1.env.doc.getElementById('messages');
    assert.equal(msgBoxEl.scrollTop, msgBoxEl.scrollHeight, '展示恢复横幅后消息区必须自动同步滚动到底部避免裁断末尾消息');

    // 点击「填入输入框」合并保留既有草稿与恢复内容，并清理 sessionStorage 与横幅
    banner.querySelector('.msg-edit-recovery-fill').click();
    assert.ok(mainInput.value.includes('existing unsent draft'));
    assert.ok(mainInput.value.includes('important edited prompt to keep'));
    assert.equal(s1.env.ssMap.has('ag_remote_inline_edit_recovery'), false);
    assert.equal(s1.env.doc.getElementById('msg-edit-recovery-banner'), null);
    assert.equal(s1.env.doc.body.classList.contains('has-recovery-banner'), false);
  } finally {
    s1.cleanup();
  }

  // 场景 B: 页面重载/重连时，自动读取 INLINE_EDIT_RECOVERY_KEY 并恢复展示可操作横幅
  const s2 = await runScenario(JSON.stringify({ convId: 'conv-rec-1', text: 'reloaded recovery prompt' }));
  try {
    const banner = s2.env.doc.getElementById('msg-edit-recovery-banner');
    assert.ok(banner, '重载后检测到 sessionStorage 恢复键时必须自动挂载恢复横幅');
    assert.equal(s2.env.doc.body.classList.contains('has-recovery-banner'), true);
    assert.equal(banner.querySelector('.msg-edit-recovery-preview').textContent, 'reloaded recovery prompt');
    banner.querySelector('.msg-edit-recovery-dismiss').click();
    assert.equal(s2.env.ssMap.has('ag_remote_inline_edit_recovery'), false);
    assert.equal(s2.env.doc.getElementById('msg-edit-recovery-banner'), null);
    assert.equal(s2.env.doc.body.classList.contains('has-recovery-banner'), false);
  } finally {
    s2.cleanup();
  }
});

test('桌面增强层 ag-enhancer-overlay.js: 直接调用桥接验证 confirmFileRollback、原始 stepIndex 与未确认会话 ID 门禁', async () => {
  const src = fs.readFileSync(path.join(ROOT, 'ag-enhancer-overlay.js'), 'utf8');
  const findHandlerStart = src.indexOf('function findStepHandlerFromPage()');
  const findHandlerEnd = src.indexOf('// ---- 1) 桌面端全文检索增强 ----', findHandlerStart);
  const execCoreStart = src.indexOf('async function executeMobileActionCore(action, payload)');
  const execCoreEnd = src.indexOf("if (action === 'toggle-auto-accept')", execCoreStart);
  assert.ok(findHandlerStart > 0 && findHandlerEnd > findHandlerStart);
  assert.ok(execCoreStart > 0 && execCoreEnd > execCoreStart);

  const execSnippet = [
    src.slice(findHandlerStart, findHandlerEnd),
    src.slice(execCoreStart, execCoreEnd) + '\n  return { ok: false, error: "unhandled" };\n}'
  ].join('\n');

  const revertCalls = [];
  let curPathname = '/c/11111111-2222-3333-4444-555555555555';
  let busyFlag = false;
  let viewOnlyFlag = false;
  let submitResult = { ok: true };
  let fillResult = true;
  let hasStepHandler = true;

  const stepHandlerObj = {
    isViewOnlyMode: () => viewOnlyFlag,
    revertToIndex: async (cid, stepIdx, opts) => {
      revertCalls.push({ cid, stepIdx, opts });
    }
  };
  const fakeNode = { __reactFiber$mock: { memoizedProps: { value: { stepHandler: stepHandlerObj } }, return: null } };

  const ctx = vm.createContext({
    Promise,
    Date,
    Number,
    String,
    Boolean,
    setTimeout,
    document: {
      querySelector: () => (hasStepHandler ? fakeNode : null)
    },
    get location() {
      return { pathname: curPathname };
    },
    getSessionIdFromLocation: () => {
      const m = String(curPathname || '').match(/\/c\/([0-9a-fA-F-]{8,})/);
      return m ? m[1] : null;
    },
    findReactFiberNode: (el) => (el ? el.__reactFiber$mock : null),
    isAssistantBusy: () => busyFlag,
    fillComposerText: async () => fillResult,
    submitCurrentComposer: async () => submitResult
  });
  vm.runInContext(execSnippet + '\nglobalThis.__execMobileAction = executeMobileActionCore;', ctx);
  const runAction = ctx.__execMobileAction;
  const validCid = '11111111-2222-3333-4444-555555555555';

  // 1. 当 conversationOnly === false 时，缺失或伪真值 confirmFileRollback 均严禁触发 revertToIndex
  for (const badConfirm of [undefined, null, false, 'true', 1, {}, 'yes']) {
    const r = await runAction('revert-message', {
      conversationId: validCid,
      stepIndex: 0,
      conversationOnly: false,
      confirmFileRollback: badConfirm
    });
    assert.equal(r.ok, false);
    assert.equal(r.reverted, false);
    assert.match(r.error, /二次确认/);
  }
  assert.equal(revertCalls.length, 0);

  // 2. 严格校验原始 stepIndex，拒绝 null、空字符串、空格、布尔值与负数
  for (const badStep of [null, undefined, '', '   ', true, false, -1, 1.5, '1abc', {}]) {
    const r = await runAction('revert-message', {
      conversationId: validCid,
      stepIndex: badStep,
      conversationOnly: true
    });
    assert.equal(r.ok, false);
    assert.equal(r.reverted, false);
  }
  assert.equal(revertCalls.length, 0);

  // 3. 当前桌面会话 ID 无法确认时必须拒绝回滚
  curPathname = '/';
  const rNoLoc = await runAction('revert-message', {
    conversationId: validCid,
    stepIndex: 0,
    conversationOnly: true
  });
  assert.equal(rNoLoc.ok, false);
  assert.equal(rNoLoc.reverted, false);
  assert.equal(revertCalls.length, 0);

  // 4. 恢复有效桌面会话路径 + 显式 confirmFileRollback: true 可正常触发 revertToIndex（按官方 GTb 语义传入 stepIndex - 1）
  curPathname = `/c/${validCid}`;
  const rOk = await runAction('revert-message', {
    conversationId: validCid,
    stepIndex: 0,
    conversationOnly: false,
    confirmFileRollback: true
  });
  assert.equal(rOk.ok, true);
  assert.equal(rOk.reverted, true);
  assert.equal(rOk.stepIndex, 0);
  assert.equal(rOk.revertedToIndex, -1);
  assert.deepEqual(JSON.parse(JSON.stringify(revertCalls)), [{ cid: validCid, stepIdx: -1, opts: { conversationOnly: false } }]);

  // 5. edit-sent-message 撤回成功但重发失败返回 reverted: true, resendFailed: true，且传参同样为 stepIndex - 1
  submitResult = { ok: false, error: 'send failed' };
  const rPartial = await runAction('edit-sent-message', {
    conversationId: validCid,
    stepIndex: 2,
    text: 'edited bridge text',
    conversationOnly: true
  });
  assert.equal(rPartial.ok, false);
  assert.equal(rPartial.reverted, true);
  assert.equal(rPartial.resendFailed, true);
  assert.equal(revertCalls.length, 2);
  assert.equal(revertCalls.at(-1).stepIdx, 1);

  // 6. 生成中：默认拒绝；携带 stopBeforeRevert: true 先点击停止按钮等待退出忙态再执行 revertToIndex
  busyFlag = true;
  const rBusyBlocked = await runAction('revert-message', {
    conversationId: validCid,
    stepIndex: 4,
    conversationOnly: true
  });
  assert.equal(rBusyBlocked.ok, false);
  assert.match(rBusyBlocked.error, /生成中/);

  let stopClickCount = 0;
  let stopReleasesBusy = true;
  const fakeCancelBtn = {
    disabled: false,
    click: () => {
      stopClickCount += 1;
      if (stopReleasesBusy) {
        setTimeout(() => { busyFlag = false; }, 20);
      }
    }
  };
  ctx.document = {
    querySelector: (sel) => {
      if (String(sel).includes('input-cancel-button')) return fakeCancelBtn;
      return hasStepHandler ? fakeNode : null;
    }
  };
  const rStopOk = await runAction('revert-message', {
    conversationId: validCid,
    stepIndex: 4,
    conversationOnly: true,
    stopBeforeRevert: true,
    _testStopWaitMs: 300
  });
  assert.equal(rStopOk.ok, true);
  assert.equal(rStopOk.reverted, true);
  assert.equal(rStopOk.stepIndex, 4);
  assert.equal(rStopOk.revertedToIndex, 3);
  assert.equal(stopClickCount, 1);
  assert.equal(revertCalls.at(-1).stepIdx, 3);

  // 停止超时应返回 stopFailed: true 且不误调用 revertToIndex
  busyFlag = true;
  stopReleasesBusy = false;
  const beforeTimeoutReverts = revertCalls.length;
  const rStopTimeout = await runAction('revert-message', {
    conversationId: validCid,
    stepIndex: 4,
    conversationOnly: true,
    stopBeforeRevert: true,
    _testStopWaitMs: 60
  });
  assert.equal(rStopTimeout.ok, false);
  assert.equal(rStopTimeout.stopFailed, true);
  assert.equal(revertCalls.length, beforeTimeoutReverts);
  busyFlag = false;

  // 7. step_index out of bounds 识别：conversationOnly=true 返回 softRecallEligible=true，conversationOnly=false 返回 false
  stepHandlerObj.revertToIndex = async () => {
    throw new Error('[unknown] step_index out of bounds: 399 (error ID: deadbeef)');
  };
  const rOobConvOnly = await runAction('revert-message', {
    conversationId: validCid,
    stepIndex: 399,
    conversationOnly: true
  });
  assert.equal(rOobConvOnly.ok, false);
  assert.equal(rOobConvOnly.errorCode, 'step_index_out_of_bounds');
  assert.equal(rOobConvOnly.softRecallEligible, true);
  assert.match(rOobConvOnly.error, /末尾无回复步骤/);

  const rOobWithFiles = await runAction('revert-message', {
    conversationId: validCid,
    stepIndex: 399,
    conversationOnly: false,
    confirmFileRollback: true
  });
  assert.equal(rOobWithFiles.ok, false);
  assert.equal(rOobWithFiles.errorCode, 'step_index_out_of_bounds');
  assert.equal(rOobWithFiles.softRecallEligible, false);
  assert.match(rOobWithFiles.error, /不支持对该末尾步骤执行文件回滚/);

  // 8. 多轮消息（如 stepIndex: 1120）编辑重发与撤回传给 revertToIndex 必须为 1119（不会保留旧记录造成重复气泡）
  stepHandlerObj.revertToIndex = async (cid, stepIdx, opts) => {
    revertCalls.push({ cid, stepIdx, opts });
  };
  submitResult = { ok: true };
  const rMidRevert = await runAction('revert-message', {
    conversationId: validCid,
    stepIndex: 1120,
    conversationOnly: true
  });
  assert.equal(rMidRevert.ok, true);
  assert.equal(rMidRevert.stepIndex, 1120);
  assert.equal(rMidRevert.revertedToIndex, 1119);
  assert.equal(revertCalls.at(-1).stepIdx, 1119);

  const rMidEdit = await runAction('edit-sent-message', {
    conversationId: validCid,
    stepIndex: 1120,
    text: 'resent prompt without duplicate',
    conversationOnly: true
  });
  assert.equal(rMidEdit.ok, true);
  assert.equal(rMidEdit.resent, true);
  assert.equal(rMidEdit.stepIndex, 1120);
  assert.equal(rMidEdit.revertedToIndex, 1119);
  assert.equal(revertCalls.at(-1).stepIdx, 1119);
});

test('桌面增强层 ag-enhancer-overlay.js: 桌面端原地编辑重发同样向 revertToIndex 传入 stepIndex - 1', async () => {
  const src = fs.readFileSync(path.join(ROOT, 'ag-enhancer-overlay.js'), 'utf8');
  const openEditStart = src.indexOf('function openInlineEditForStep(stepEl)');
  const openEditEnd = src.indexOf('function scanInlineMessageEditButtons()', openEditStart);
  assert.ok(openEditStart > 0 && openEditEnd > openEditStart);

  const desktopRevertCalls = [];
  const validCid = '11111111-2222-3333-4444-555555555555';
  const makeEl = (tag) => {
    const listeners = new Map();
    const attrs = new Map();
    return {
      tagName: tag.toUpperCase(),
      className: '',
      id: '',
      value: '',
      textContent: '',
      checked: false,
      disabled: false,
      hidden: false,
      children: [],
      appendChild(c) { this.children.push(c); return c; },
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.get(k) ?? null; },
      removeAttribute(k) { attrs.delete(k); },
      addEventListener(ev, fn) {
        if (!listeners.has(ev)) listeners.set(ev, []);
        listeners.get(ev).push(fn);
      },
      async dispatch(ev) {
        const res = [];
        for (const fn of (listeners.get(ev) || [])) res.push(fn({ stopPropagation() {}, preventDefault() {}, key: 'Enter', metaKey: true }));
        await Promise.all(res);
      },
      focus() {}
    };
  };

  let mountedBox = null;
  const fakeStepEl = {
    appendChild(el) { mountedBox = el; return el; },
    nextElementSibling: null
  };
  const ctx = vm.createContext({
    Promise,
    Date,
    Number,
    String,
    Boolean,
    setTimeout,
    inlineMessageEditEnabled: true,
    inlineEditSubmitting: false,
    INLINE_EDIT_BOX_ID: 'ag-inline-edit-box',
    tr: (zh) => zh,
    ensureDocStyle: () => {},
    closeInlineEditBox: () => { mountedBox = null; },
    getMeterHostAndShadow: () => ({ host: null }),
    resolveSurfaceTheme: () => 'dark',
    getSessionIdFromLocation: () => validCid,
    isAssistantBusy: () => false,
    getComposerDraftText: () => '',
    fillComposerText: async () => true,
    submitCurrentComposer: async () => ({ ok: true }),
    showQuickToast: () => {},
    copyToClipboard: async () => true,
    showInlineEditRecoveryBanner: () => {},
    inspectUserStepFiber: () => ({
      cascadeId: validCid,
      stepIndex: 1120,
      rawText: 'original desktop prompt',
      stepHandler: {
        revertToIndex: async (cid, stepIdx, opts) => {
          desktopRevertCalls.push({ cid, stepIdx, opts });
        }
      }
    }),
    document: {
      createElement: makeEl
    }
  });

  vm.runInContext(src.slice(openEditStart, openEditEnd) + '\nglobalThis.__openInlineEditForStep = openInlineEditForStep;', ctx);
  ctx.__openInlineEditForStep(fakeStepEl);
  assert.ok(mountedBox, '应挂载桌面原地编辑框');

  const findByClass = (root, cls) => {
    if (!root) return null;
    if (root.className === cls) return root;
    for (const c of (root.children || [])) {
      const hit = findByClass(c, cls);
      if (hit) return hit;
    }
    return null;
  };
  const taEl = findByClass(mountedBox, 'ag-inline-edit-ta');
  const submitBtn = findByClass(mountedBox, 'ag-inline-edit-submit');
  assert.ok(taEl && submitBtn);
  taEl.value = 'updated desktop prompt';
  await submitBtn.dispatch('click');

  assert.equal(desktopRevertCalls.length, 1);
  assert.equal(desktopRevertCalls[0].cid, validCid);
  assert.equal(desktopRevertCalls[0].stepIdx, 1119);
  assert.deepEqual(JSON.parse(JSON.stringify(desktopRevertCalls[0].opts)), { conversationOnly: true });
});

test('远程端 UI: 末尾中断步命中 step_index_out_of_bounds 时本地隐藏并支持重新编辑，不隐藏同 stepIndex 新消息且不伪造文件回滚', async () => {
  const html = buildMobileAppHtml({ deviceName: 'DemoHost' });
  const mainMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  const bodyMatch = html.match(/<body>([\s\S]*?)<script>/);
  assert.ok(mainMatch && bodyMatch);

  const env = createMiniDomEnv();
  const uiTimers = new Set();
  const uiIntervals = new Set();
  let stopped = false;
  let mockMessages = [
    { id: 't-u-0', role: 'user', text: 'earlier question', stepIndex: 0, msgIndex: 0 },
    { id: 't-a-1', role: 'assistant', text: 'earlier answer', html: '<p>earlier answer</p>', msgIndex: 1 },
    { id: 't-u-399', role: 'user', text: 'interrupted tail message', stepIndex: 399, msgIndex: 2 }
  ];

  const makeSnap = () => ({
    ok: true,
    sessionId: 'conv-oob-1',
    activeConversationId: 'conv-oob-1',
    currentProjectId: 'proj-a',
    currentProjectName: 'proj-a',
    currentWorkspacePaths: ['/Users/demo/proj-a'],
    title: 'Sample OOB Chat',
    busy: false,
    isArchived: false,
    historySource: 'trajectory',
    totalMessages: mockMessages.length,
    messagesStartIndex: 0,
    quota: { gemini: { remainingFraction: 0.8 }, claude: { remainingFraction: 0.7 } },
    projects: [{ id: 'proj-a', name: 'proj-a', path: '/Users/demo/proj-a', conversationCount: 1, lastConvUpdatedAt: Date.now() }],
    conversations: [{ id: 'conv-oob-1', title: 'Sample OOB Chat', projectId: 'proj-a', projectName: 'proj-a', active: true, status: 'idle', archived: false, updatedAt: Date.now() }],
    messages: mockMessages.map((m) => ({ ...m }))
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
    fetch: async (rawUrl, init = {}) => {
      const u = new URL(String(rawUrl || ''), 'https://demo.local');
      const jsonHeaders = { get: (k) => (String(k).toLowerCase() === 'content-type' ? 'application/json' : '') };
      if (u.pathname === '/api/snapshot') {
        return { ok: true, status: 200, headers: jsonHeaders, json: async () => makeSnap() };
      }
      if (u.pathname === '/api/action') {
        const payload = JSON.parse(String(init.body || '{}'));
        if (payload.action === 'revert-message' && payload.stepIndex === 399) {
          return {
            ok: true,
            status: 200,
            headers: jsonHeaders,
            json: async () => ({
              ok: false,
              reverted: false,
              errorCode: 'step_index_out_of_bounds',
              ...(payload.conversationOnly !== false ? { softRecallEligible: true } : {}),
              error: payload.conversationOnly !== false
                ? '该消息在助手回复前已中断，Antigravity 底层暂不支持删除末尾无回复步骤'
                : '该消息在助手回复前已中断，Antigravity 底层不支持对该末尾步骤执行文件回滚（原对话与本地代码均未受影响）'
            })
          };
        }
        return { ok: true, status: 200, headers: jsonHeaders, json: async () => ({ ok: true, snapshot: makeSnap() }) };
      }
      return { ok: true, status: 200, headers: jsonHeaders, json: async () => ({ ok: true, items: [], threads: [], subagents: [], tasks: [], entries: [] }) };
    }
  });

  env.doc.body.innerHTML = bodyMatch[1];

  try {
    vm.runInContext(mainMatch[1], env.sandbox);
    await new Promise((r) => setTimeout(r, 60));

    // 1. 取消勾选仅撤回对话（要求回滚本地文件）时命中越界：严禁软隐藏，弹窗如实报错
    const recallBtns = env.doc.querySelectorAll('.msg-recall-btn');
    assert.equal(recallBtns.length, 2);
    recallBtns[1].click();
    const bd = env.doc.getElementById('conv-dialog-backdrop');
    const chk = bd.querySelector('#recall-conv-only-chk');
    chk.checked = false;
    chk.dispatchEvent({ type: 'change' });
    const confirmBtn = bd.querySelector('#recall-confirm-btn');
    confirmBtn.click(); // 一次点击进入危险确认
    confirmBtn.click(); // 二次确认提交
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(bd.hidden, false, '文件回滚失败时弹窗应保持打开并如实报错');
    assert.match(bd.querySelector('#recall-dialog-err').textContent, /不支持对该末尾步骤执行文件回滚/);
    assert.ok(env.doc.getElementById('messages').textContent.includes('interrupted tail message'), '文件回滚失败不得隐藏原消息');

    // 2. 勾选仅撤回对话（默认模式）提交：自动软隐藏原消息并持久化到 localStorage，同时渲染微信式本地隐藏重新编辑条
    chk.checked = true;
    chk.dispatchEvent({ type: 'change' });
    confirmBtn.click();
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(bd.hidden, true);
    assert.ok(!env.doc.getElementById('messages').textContent.includes('interrupted tail message'), '软撤回后发错的中断消息必须从对话视图消失');
    assert.ok(env.lsMap.get('ag_remote_soft_recalled_msgs_v1'), '软撤回记录应持久化到 localStorage');
    const notice = env.doc.querySelector('.msg-recalled-notice.is-soft');
    assert.ok(notice, '应显示带「本地隐藏」标注的微信式撤回提示条');
    assert.ok(notice.textContent.includes('本地隐藏'));

    // 3. 再次刷新快照：该中断消息仍保持隐藏，不复现污染眼睛
    env.doc.getElementById('btn-follow-desktop')?.click();
    await new Promise((r) => setTimeout(r, 40));
    assert.ok(!env.doc.getElementById('messages').textContent.includes('interrupted tail message'));

    // 4. 点击「重新编辑」才把原文放回输入框
    const mainInput = env.doc.getElementById('input');
    assert.equal(mainInput.value, '');
    env.doc.querySelector('.msg-recalled-reedit-btn').click();
    assert.equal(mainInput.value, 'interrupted tail message');

    // 5. 若后续真实撤回重用 stepIndex=399 且正文变为新内容，绝不误藏新消息
    mockMessages = [
      { id: 't-u-0', role: 'user', text: 'earlier question', stepIndex: 0, msgIndex: 0 },
      { id: 't-a-1', role: 'assistant', text: 'earlier answer', html: '<p>earlier answer</p>', msgIndex: 1 },
      { id: 't-u-399', role: 'user', text: 'brand new message at step 399', stepIndex: 399, msgIndex: 2 }
    ];
    env.doc.getElementById('btn-follow-desktop')?.click();
    await new Promise((r) => setTimeout(r, 40));
    assert.ok(env.doc.getElementById('messages').textContent.includes('brand new message at step 399'), '同 stepIndex 不同正文的新消息绝不得被旧软撤回记录误藏');
  } finally {
    stopped = true;
    for (const t of uiTimers) clearTimeout(t);
    for (const iv of uiIntervals) clearInterval(iv);
    uiTimers.clear();
    uiIntervals.clear();
  }
});

test('PR #29 / #30 P1 修复回归：编辑撤回补传 stepIdx、并发互斥锁、后台等待对齐与新对话模型池禁缓存探测', () => {
  const uiSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'remote', 'ui', 'scripts', '06-messages-settings.js'), 'utf8');
  assert.ok(!/resetMessageCacheAfterRevert\(st\.convId\);/.test(uiSrc), 'submitInlineMsgEdit 不得漏传 st.stepIdx');
  const stepIdxCalls = uiSrc.match(/resetMessageCacheAfterRevert\(st\.convId,\s*st\.stepIdx\)/g) || [];
  assert.equal(stepIdxCalls.length, 2, 'submitInlineMsgEdit 的 ok 与 reverted 分支均应传入 st.stepIdx');

  const httpSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'remote', 'server', 'http-server.js'), 'utf8');
  assert.ok(httpSrc.includes('inflightRevertCascades'), 'http-server 应对撤回/编辑维护按会话并发互斥集合');
  assert.ok(httpSrc.includes('inflightRevertCascades.has(cascadeId)'), '重复并发撤回/编辑请求必须被互斥拦截');

  const overlaySrc = fs.readFileSync(path.join(__dirname, '..', 'ag-enhancer-overlay.js'), 'utf8');
  assert.ok(
    overlaySrc.includes("const pool = modelCtx ? resolveSelectableModelPool(modelCtx, { allowCache: false }) : { options: [] };"),
    'tickNewChatModelPolicy 探测实时模型列表必须禁用缓存，避免瞬时空列表提前放弃重试'
  );
  assert.ok(
    overlaySrc.includes("action === 'select-model' || action === 'revert-message' || action === 'edit-sent-message'"),
    'revert-message / edit-sent-message 后台切会话等待超时应对齐 select-model'
  );
});
