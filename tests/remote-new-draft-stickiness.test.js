'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const {
  createRemoteHttpHandler,
  buildMobileAppHtml,
  clearRemoteClientSessionsForTests
} = require('../mobile-remote');

function makeTempDir(prefix = 'ag-draft-sticky-') {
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

function createBaseDesktopSnap() {
  return {
    ok: true,
    sessionId: 'conv-desktop-a',
    activeConversationId: 'conv-desktop-a',
    title: 'Desktop Conv A',
    currentProjectId: 'proj-a',
    currentProjectName: 'proj-a',
    currentProjectPath: '/Users/demo/proj-a',
    currentWorkspacePaths: ['/Users/demo/proj-a'],
    model: 'Gemini 4 Neon (Medium)',
    projects: [
      { id: 'proj-a', name: 'proj-a', path: '/Users/demo/proj-a', workspacePaths: ['/Users/demo/proj-a'] },
      { id: 'proj-b', name: 'proj-b', path: '/Users/demo/proj-b', workspacePaths: ['/Users/demo/proj-b'] }
    ],
    conversations: [
      { id: 'conv-desktop-a', title: 'Desktop Conv A', projectId: 'proj-a', active: true, status: 'idle', updatedAt: Date.now() }
    ],
    projectGroups: [
      { id: 'proj-a', name: 'proj-a', conversations: [{ id: 'conv-desktop-a', title: 'Desktop Conv A', projectId: 'proj-a', active: true }] },
      { id: 'proj-b', name: 'proj-b', conversations: [] }
    ],
    messages: [{ id: 'm-desk-1', role: 'user', text: 'desktop message', stepIndex: 0, msgIndex: 0 }]
  };
}

test('服务端草稿粘性: 内存会话清空(热重载/重启)后 __new__ 轮询与首次操作自愈，绝不跳回桌面会话', async () => {
  clearRemoteClientSessionsForTests();
  const tmpDir = makeTempDir();
  const token = 'tok-sticky-1';
  const clientId = 'agb-sticky-heal-1';
  const performCalls = [];
  let srv = null;

  try {
    const handler = createRemoteHttpHandler(
      { token, configDir: tmpDir },
      {
        configDir: tmpDir,
        fetchSnapshot: async () => createBaseDesktopSnap(),
        performAction: async (payload) => {
          performCalls.push(payload);
          if (payload.action === 'send' && payload.draftNewIsolated) {
            return {
              ok: true,
              actionResult: { ok: true, createdConversationId: 'conv-new-healed' },
              snapshot: {
                ...createBaseDesktopSnap(),
                sessionId: 'conv-new-healed',
                activeConversationId: 'conv-new-healed',
                currentProjectId: payload.draftProjectId || 'proj-b',
                currentProjectName: payload.draftProjectId || 'proj-b'
              }
            };
          }
          return { ok: true, actionResult: { ok: true }, snapshot: createBaseDesktopSnap() };
        }
      }
    );

    srv = http.createServer(handler);
    await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
    const port = srv.address().port;
    const headers = { 'X-AG-Remote-Token': token, Origin: `http://127.0.0.1:${port}`, 'X-AG-Client-Id': clientId };

    // 1. 新建 proj-b 的隔离草稿
    const newRes = await requestJson(port, '/api/action', {
      method: 'POST',
      headers,
      body: { action: 'new-conversation', isolated: true, projectId: 'proj-b', projectName: 'proj-b', clientNavSeq: 1 }
    });
    assert.equal(newRes.json?.ok, true);
    assert.equal(newRes.json?.snapshot?.isNewConversation, true);
    assert.equal(newRes.json?.snapshot?.sessionId, '__new__');

    // 2. 模拟服务热加载/重启导致内存会话表清空
    clearRemoteClientSessionsForTests();

    // 3. 客户端继续轮询 /api/snapshot?conversationId=__new__&draftProjectId=proj-b
    const snapAfterRestart = await requestJson(
      port,
      '/api/snapshot?conversationId=__new__&draftProjectId=proj-b&draftProjectName=proj-b&clientNavSeq=1',
      { headers }
    );
    assert.equal(snapAfterRestart.json?.isNewConversation, true, '重启后 __new__ 轮询不得跳回桌面 conv-desktop-a');
    assert.equal(snapAfterRestart.json?.sessionId, '__new__');
    assert.equal(snapAfterRestart.json?.currentProjectId, 'proj-b');

    // /api/context?conversationId=__new__ 也必须保持新对话
    const ctxAfterRestart = await requestJson(port, '/api/context?conversationId=__new__', { headers });
    assert.equal(ctxAfterRestart.json?.isNewConversation, true);
    assert.equal(ctxAfterRestart.json?.conversationId, '__new__');

    // 4. 在未再次点击新建的情况下，草稿内执行 select-permission 也不得泄漏桌面会话
    const permRes = await requestJson(port, '/api/action', {
      method: 'POST',
      headers,
      body: { action: 'select-permission', conversationId: '__new__', draftNewIsolated: true, draftProjectId: 'proj-b', preset: 'auto' }
    });
    assert.equal(permRes.json?.snapshot?.isNewConversation, true, '草稿态非发送操作返回快照必须保持新对话');
    assert.equal(permRes.json?.snapshot?.sessionId, '__new__');

    // 5. 清空会话表后直接发送首条消息仍必须作为隔离草稿创建新对话
    clearRemoteClientSessionsForTests();
    const sendRes = await requestJson(port, '/api/action', {
      method: 'POST',
      headers,
      body: {
        action: 'send',
        conversationId: '__new__',
        draftNewIsolated: true,
        draftProjectId: 'proj-b',
        draftProjectName: 'proj-b',
        text: 'hello healed draft'
      }
    });
    assert.equal(sendRes.json?.ok, true);
    assert.equal(performCalls.at(-1)?.draftNewIsolated, true);
    assert.equal(performCalls.at(-1)?.draftProjectId, 'proj-b');
    assert.equal(sendRes.json?.snapshot?.sessionId, 'conv-new-healed');
    assert.equal(sendRes.json?.snapshot?.draftPromoted, true);
  } finally {
    try { clearRemoteClientSessionsForTests(); } catch {}
    try { srv?.closeAllConnections?.(); } catch {}
    try { if (srv) await new Promise((r) => srv.close(r)); } catch {}
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});

test('服务端草稿粘性: 迟到的旧会话轮询不得清掉 draftNewIsolated，且仅真实晋升后才重定向 __new__', async () => {
  clearRemoteClientSessionsForTests();
  const tmpDir = makeTempDir();
  const token = 'tok-sticky-2';
  const clientId = 'agb-sticky-race-2';
  const fetchedConvIds = [];
  let srv = null;

  try {
    const handler = createRemoteHttpHandler(
      { token, configDir: tmpDir },
      {
        configDir: tmpDir,
        fetchSnapshot: async (_t, opts = {}) => {
          fetchedConvIds.push(opts.conversationId || '');
          const base = createBaseDesktopSnap();
          if (opts.conversationId === 'conv-promoted-1') {
            return {
              ...base,
              sessionId: 'conv-promoted-1',
              activeConversationId: 'conv-promoted-1',
              currentProjectId: 'proj-b',
              currentProjectName: 'proj-b',
              title: 'Promoted Chat'
            };
          }
          return base;
        },
        performAction: async (payload) => {
          if (payload.action === 'send' && payload.draftNewIsolated) {
            return {
              ok: true,
              actionResult: { ok: true, createdConversationId: 'conv-promoted-1' },
              snapshot: {
                ...createBaseDesktopSnap(),
                sessionId: 'conv-promoted-1',
                activeConversationId: 'conv-promoted-1',
                currentProjectId: 'proj-b',
                currentProjectName: 'proj-b'
              }
            };
          }
          return { ok: true, actionResult: { ok: true }, snapshot: createBaseDesktopSnap() };
        }
      }
    );

    srv = http.createServer(handler);
    await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
    const port = srv.address().port;
    const headers = { 'X-AG-Remote-Token': token, Origin: `http://127.0.0.1:${port}`, 'X-AG-Client-Id': clientId };

    // 1. 先停留在桌面旧会话 conv-desktop-a（navSeq=1）
    await requestJson(port, '/api/snapshot?conversationId=conv-desktop-a&clientNavSeq=1', { headers });

    // 2. 新建隔离草稿（navSeq=2）
    const newRes = await requestJson(port, '/api/action', {
      method: 'POST',
      headers,
      body: { action: 'new-conversation', isolated: true, projectId: 'proj-b', projectName: 'proj-b', clientNavSeq: 2 }
    });
    assert.equal(newRes.json?.snapshot?.isNewConversation, true);

    // 3. 迟到旧轮询（携带 conv-desktop-a & clientNavSeq=1）抵达
    await requestJson(port, '/api/snapshot?conversationId=conv-desktop-a&clientNavSeq=1', { headers });

    // 4. 下一次正常轮询 ?conversationId=__new__&clientNavSeq=2 必须仍保持 __new__（绝不被旧轮询清掉草稿态）
    const nextNewPoll = await requestJson(port, '/api/snapshot?conversationId=__new__&clientNavSeq=2', { headers });
    assert.equal(nextNewPoll.json?.isNewConversation, true, '迟到旧轮询不得清除 draftNewIsolated');
    assert.equal(nextNewPoll.json?.sessionId, '__new__');

    // 5. 在草稿态发出首条消息晋升为 conv-promoted-1 后，迟到 __new__ 轮询仍应重定向至 conv-promoted-1（保持 P0 #57）
    const sendRes = await requestJson(port, '/api/action', {
      method: 'POST',
      headers,
      body: { action: 'send', conversationId: '__new__', text: 'first prompt' }
    });
    assert.equal(sendRes.json?.ok, true);
    assert.equal(sendRes.json?.actionResult?.createdConversationId, 'conv-promoted-1');

    fetchedConvIds.length = 0;
    const staleNewAfterSend = await requestJson(port, '/api/snapshot?conversationId=__new__', { headers });
    assert.equal(staleNewAfterSend.json?.sessionId, 'conv-promoted-1');
    assert.equal(staleNewAfterSend.json?.draftPromoted, true);
    assert.equal(fetchedConvIds.includes('conv-promoted-1'), true);
  } finally {
    try { clearRemoteClientSessionsForTests(); } catch {}
    try { srv?.closeAllConnections?.(); } catch {}
    try { if (srv) await new Promise((r) => srv.close(r)); } catch {}
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});

test('服务端草稿粘性: POST /api/projects 进入空项目新对话后轮询保持新对话', async () => {
  clearRemoteClientSessionsForTests();
  const tmpDir = makeTempDir();
  const cfgDir = path.join(tmpDir, 'config');
  const projectsDir = path.join(cfgDir, 'projects');
  const projDir = path.join(tmpDir, 'proj-empty');
  fs.mkdirSync(projectsDir, { recursive: true });
  fs.mkdirSync(projDir, { recursive: true });
  const token = 'tok-sticky-3';
  const clientId = 'agb-sticky-proj-3';
  let srv = null;

  try {
    const mockConnect = async () => ({
      call: async (method, body = {}) => {
        if (method === 'ListProjects') return { projects: [] };
        if (method === 'CreateProject') {
          const proj = body.project;
          fs.writeFileSync(path.join(projectsDir, `${proj.id}.json`), JSON.stringify(proj, null, 2), 'utf8');
          return { project: proj };
        }
        if (method === 'ReadProject') {
          const pFile = path.join(projectsDir, `${body.id}.json`);
          if (fs.existsSync(pFile)) return { project: JSON.parse(fs.readFileSync(pFile, 'utf8')) };
        }
        return {};
      }
    });
    const handler = createRemoteHttpHandler(
      { token, configDir: cfgDir },
      {
        homeDir: tmpDir,
        configDir: cfgDir,
        localApiConnect: mockConnect,
        fetchSnapshot: async () => createBaseDesktopSnap(),
        performAction: async (payload) => {
          if (payload.action === 'new-conversation') {
            return {
              ok: true,
              actionResult: { ok: true, id: '__new__' },
              snapshot: {
                ...createBaseDesktopSnap(),
                isolated: true,
                isNewConversation: true,
                sessionId: '__new__',
                activeConversationId: '',
                currentProjectId: payload.projectId || '',
                messages: []
              }
            };
          }
          return { ok: true, actionResult: { ok: true }, snapshot: createBaseDesktopSnap() };
        }
      }
    );

    srv = http.createServer(handler);
    await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
    const port = srv.address().port;
    const headers = { 'X-AG-Remote-Token': token, Origin: `http://127.0.0.1:${port}`, 'X-AG-Client-Id': clientId };

    const createRes = await requestJson(port, '/api/projects', {
      method: 'POST',
      headers,
      body: { name: 'Empty Proj', folderPath: projDir }
    });
    assert.equal(createRes.json?.ok, true);
    assert.equal(createRes.json?.navOk, true);

    const pollRes = await requestJson(port, '/api/snapshot', { headers });
    assert.equal(pollRes.json?.isNewConversation, true);
    assert.equal(pollRes.json?.sessionId, '__new__');
  } finally {
    try { clearRemoteClientSessionsForTests(); } catch {}
    try { srv?.closeAllConnections?.(); } catch {}
    try { if (srv) await new Promise((r) => srv.close(r)); } catch {}
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});

function mountRemoteUiHarness(onFetch) {
  const html = buildMobileAppHtml({ deviceName: 'DemoHost' });
  const mainMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  const bodyMatch = html.match(/<body>([\s\S]*?)<script>/);
  assert.ok(mainMatch && bodyMatch);

  const makeEl = (tag = 'div') => {
    const attrs = new Map();
    const listeners = new Map();
    const el = {
      tagName: String(tag).toUpperCase(),
      children: [],
      childNodes: [],
      style: { setProperty() {}, removeProperty() {}, getPropertyValue: () => '' },
      hidden: false,
      value: '',
      dataset: {},
      scrollHeight: 100,
      clientHeight: 100,
      offsetHeight: 40,
      scrollTop: 0,
      get id() { return attrs.get('id') || ''; },
      set id(v) { attrs.set('id', String(v || '')); },
      get className() { return attrs.get('class') || ''; },
      set className(v) { attrs.set('class', String(v || '')); },
      textContent: '',
      innerHTML: '',
      classList: {
        add(...ls) { const cur = new Set(el.className.split(/\s+/).filter(Boolean)); ls.forEach((c) => c && cur.add(c)); el.className = Array.from(cur).join(' '); },
        remove(...ls) { const rm = new Set(ls); el.className = el.className.split(/\s+/).filter((c) => c && !rm.has(c)).join(' '); },
        toggle(c, f) { if (f === true) { el.classList.add(c); return true; } if (f === false) { el.classList.remove(c); return false; } return false; },
        contains(c) { return el.className.split(/\s+/).includes(c); }
      },
      setAttribute(k, v) { attrs.set(String(k), String(v ?? '')); if (k === 'hidden') el.hidden = true; },
      getAttribute(k) { return attrs.has(String(k)) ? attrs.get(String(k)) : null; },
      hasAttribute(k) { return attrs.has(String(k)); },
      removeAttribute(k) { attrs.delete(String(k)); if (k === 'hidden') el.hidden = false; },
      appendChild(ch) { if (ch) { el.children.push(ch); el.childNodes.push(ch); ch.parentElement = el; ch.parentNode = el; } return ch; },
      insertBefore(ch) { return el.appendChild(ch); },
      remove() {},
      contains() { return false; },
      matches() { return false; },
      closest() { return null; },
      querySelectorAll() { return []; },
      querySelector() { return null; },
      getElementById(id) { return byId.get(id) || null; },
      addEventListener(t, fn) { if (!listeners.has(t)) listeners.set(t, []); listeners.get(t).push(fn); },
      removeEventListener() {},
      dispatchEvent(ev = {}) { for (const fn of (listeners.get(ev.type) || [])) fn.call(el, ev); if (ev.type === 'click' && el.onclick) el.onclick(ev); },
      click() { el.dispatchEvent({ type: 'click' }); },
      focus() {},
      blur() {},
      scrollIntoView() {},
      scrollTo() {},
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 320, height: 48, right: 320, bottom: 48 })
    };
    return el;
  };

  const byId = new Map();
  for (const m of bodyMatch[1].matchAll(/<([a-zA-Z0-9-]+)[^>]*\bid="([^"]+)"/g)) {
    const node = makeEl(m[1]);
    node.id = m[2];
    byId.set(m[2], node);
  }
  const headEl = makeEl('head');
  const bodyEl = makeEl('body');
  const doc = {
    documentElement: makeEl('html'),
    head: headEl,
    body: bodyEl,
    activeElement: bodyEl,
    createElement: (t) => makeEl(t),
    createDocumentFragment: () => makeEl('#fragment'),
    getElementById: (id) => byId.get(id) || null,
    querySelector: (sel) => (sel.startsWith('#') ? (byId.get(sel.slice(1)) || null) : makeEl('div')),
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {},
    execCommand: () => false
  };
  const makeStorage = (init = {}) => {
    const m = new Map(Object.entries(init));
    return {
      get length() { return m.size; },
      key: (i) => Array.from(m.keys())[i] ?? null,
      getItem: (k) => (m.has(k) ? m.get(k) : null),
      setItem: (k, v) => m.set(String(k), String(v)),
      removeItem: (k) => m.delete(String(k))
    };
  };
  const ls = makeStorage({ ag_remote_last_conv_v1: 'conv-desktop-a' });
  const ss = makeStorage({ ag_remote_conv_id_v1: 'conv-desktop-a' });
  const uiTimers = new Set();
  const uiIntervals = new Set();
  let stopped = false;

  const win = {
    document: doc,
    innerWidth: 390,
    innerHeight: 844,
    visualViewport: { height: 844, offsetTop: 0, addEventListener() {} },
    navigator: { userAgent: 'iPhone', platform: 'iPhone', maxTouchPoints: 5 },
    location: { pathname: '/', search: '?token=tok-ui-1', protocol: 'https:', origin: 'https://demo.local', reload() {} },
    history: { replaceState() {} },
    localStorage: ls,
    sessionStorage: ss,
    AbortController,
    URL,
    URLSearchParams,
    matchMedia: () => ({ matches: false, addEventListener() {}, addListener() {} }),
    addEventListener() {},
    removeEventListener() {},
    getSelection: () => null,
    requestAnimationFrame: (fn) => setTimeout(() => fn(Date.now()), 0)
  };
  win.window = win;
  win.self = win;

  const jsonHeaders = { get: (k) => (String(k).toLowerCase() === 'content-type' ? 'application/json' : '') };
  const sandbox = vm.createContext({
    ...win,
    console, Date, Math, JSON, Map, Set, WeakSet, Promise, Error, Number, String, Boolean, Array, Object, RegExp,
    parseInt, parseFloat, isNaN, isFinite, encodeURIComponent, decodeURIComponent,
    CSS: { escape: (v) => String(v || '') },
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
    fetch: (rawUrl, init = {}) => onFetch(new URL(String(rawUrl || ''), 'https://demo.local'), init, jsonHeaders)
  });

  const instrumented = mainMatch[1].replace(
    /\}\)\(\);\s*$/,
    'window.__draftHooks = { getSelected: () => selectedConversationId, renderSnapshot: (s, o) => renderSnapshot(s, o), fetchSnapshot: () => fetchSnapshot() };\n})();\n'
  );
  const cleanup = () => {
    stopped = true;
    for (const t of uiTimers) clearTimeout(t);
    for (const iv of uiIntervals) clearInterval(iv);
    uiTimers.clear();
    uiIntervals.clear();
  };
  return {
    win,
    doc,
    ls,
    ss,
    boot: () => vm.runInContext(instrumented, sandbox),
    cleanup
  };
}

test('前端 UI: 新建对话立即乐观锁定 __new__ 并拦截非晋升桌面快照，合法晋升后切至新会话', async () => {
  const fetchedUrls = [];
  let releaseNewConvReq = null;
  const newConvGate = new Promise((r) => { releaseNewConvReq = r; });

  const ui = mountRemoteUiHarness(async (u, init, jsonHeaders) => {
    fetchedUrls.push(u.pathname + u.search);
    if (u.pathname === '/api/action') {
      const body = JSON.parse(String(init.body || '{}'));
      if (body.action === 'new-conversation') {
        await newConvGate;
        return {
          ok: true,
          status: 200,
          headers: jsonHeaders,
          json: async () => ({
            ok: true,
            snapshot: {
              ...createBaseDesktopSnap(),
              isolated: true,
              isNewConversation: true,
              sessionId: '__new__',
              activeConversationId: '',
              messages: []
            }
          })
        };
      }
    }
    if (u.pathname === '/api/snapshot') {
      return { ok: true, status: 200, headers: jsonHeaders, json: async () => createBaseDesktopSnap() };
    }
    return { ok: true, status: 200, headers: jsonHeaders, json: async () => ({ ok: true, items: [], threads: [], subagents: [], tasks: [], entries: [] }) };
  });

  try {
    ui.boot();
    await new Promise((r) => setTimeout(r, 40));

    // 点击新建对话，在 API 请求未返回之前就应该乐观锁定 '__new__'
    ui.doc.getElementById('btn-new-chat').click();
    assert.equal(ui.win.__draftHooks.getSelected(), '__new__', '点击新建对话必须立即乐观切换至 __new__');
    assert.equal(ui.ss.getItem('ag_remote_conv_id_v1'), '__new__');

    releaseNewConvReq();
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(ui.win.__draftHooks.getSelected(), '__new__');

    // 触发一轮异常返回非隔离桌面快照的轮询：前端必须拦截，绝不跳回 conv-desktop-a
    await ui.win.__draftHooks.fetchSnapshot();
    assert.equal(ui.win.__draftHooks.getSelected(), '__new__', '非晋升非草稿桌面快照不得劫持 __new__');
    assert.ok(fetchedUrls.some((u) => u.includes('/api/snapshot') && u.includes('conversationId=__new__') && u.includes('clientNavSeq=')), '轮询应携带 conversationId=__new__ 与 clientNavSeq');

    // 模拟真实晋升后的快照（draftPromoted: true）应正常切换至新会话 ID
    const applied = ui.win.__draftHooks.renderSnapshot({
      ...createBaseDesktopSnap(),
      sessionId: 'conv-new-promoted',
      activeConversationId: 'conv-new-promoted',
      draftPromoted: true
    }, { requestedConvId: '__new__' });
    assert.equal(applied, true);
    assert.equal(ui.win.__draftHooks.getSelected(), 'conv-new-promoted');
  } finally {
    ui.cleanup();
  }
});

test('前端 UI: serverBootId 变化(热重载/重启)后异常非隔离桌面快照不得劫持 __new__ 草稿或显示桌面消息，且保留合法晋升', async () => {
  const snapshotUrls = [];
  let serverBootId = 'boot-before-reload';
  let serverBootAt = 1000;
  let snapSeq = 1;
  let nextPollSnap = null;

  const makeSnapForBoot = (extra = {}) => ({
    ...createBaseDesktopSnap(),
    serverBootId,
    serverBootAt,
    snapSeq,
    ...extra
  });

  const ui = mountRemoteUiHarness(async (u, init, jsonHeaders) => {
    if (u.pathname === '/api/snapshot') {
      snapshotUrls.push(u.pathname + u.search);
      return { ok: true, status: 200, headers: jsonHeaders, json: async () => (nextPollSnap || makeSnapForBoot()) };
    }
    if (u.pathname === '/api/action') {
      const body = JSON.parse(String(init.body || '{}'));
      if (body.action === 'new-conversation') {
        return {
          ok: true,
          status: 200,
          headers: jsonHeaders,
          json: async () => ({
            ok: true,
            snapshot: makeSnapForBoot({
              isolated: true,
              isNewConversation: true,
              sessionId: '__new__',
              activeConversationId: '',
              title: '新对话',
              messages: []
            })
          })
        };
      }
    }
    return { ok: true, status: 200, headers: jsonHeaders, json: async () => ({ ok: true, items: [], threads: [], subagents: [], tasks: [], entries: [] }) };
  });

  try {
    ui.boot();
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(ui.doc.getElementById('conv-title')?.textContent, 'Desktop Conv A');

    // 1. 新建空白对话，进入 __new__ 草稿态
    ui.doc.getElementById('btn-new-chat').click();
    await new Promise((r) => setTimeout(r, 40));
    assert.equal(ui.win.__draftHooks.getSelected(), '__new__');
    assert.equal(ui.doc.getElementById('conv-title')?.textContent, '新对话');

    // 2. 模拟服务重启/热重载：serverBootId 变为新非空值 boot-after-reload，且异常返回未标记 draftPromoted 的非隔离桌面快照
    serverBootId = 'boot-after-reload';
    serverBootAt = 2000;
    snapSeq = 1;
    nextPollSnap = makeSnapForBoot({
      isolated: false,
      isNewConversation: false,
      sessionId: 'conv-desktop-a',
      activeConversationId: 'conv-desktop-a',
      title: 'Desktop Conv A After Reload',
      messages: [{ id: 'm-desk-leak', role: 'assistant', stepIndex: 0, msgIndex: 0, text: 'desktop secret after reload' }],
      totalMessages: 1
    });

    snapshotUrls.length = 0;
    await ui.win.__draftHooks.fetchSnapshot();

    assert.equal(ui.win.__draftHooks.getSelected(), '__new__', 'serverBootId 变化后异常桌面快照不得触发 applySelectedConversation');
    assert.equal(ui.ss.getItem('ag_remote_conv_id_v1'), '__new__');
    assert.ok(ui.ss.getItem('ag_remote_draft_meta_v1'), '草稿元数据不得被清除');
    assert.equal(ui.doc.getElementById('conv-title')?.textContent, '新对话', '不得将草稿标题替换为桌面标题');
    const msgsHtmlAfterReload = ui.doc.getElementById('messages')?.innerHTML || '';
    assert.equal(msgsHtmlAfterReload.includes('desktop secret after reload'), false, '不得在草稿界面展示桌面消息');

    // 同时校验不经 fetchSnapshot 直接 renderSnapshot(..., { requestedConvId: '__new__' }) 同样完全隔离；
    // 且即使无参 renderSnapshot(nextPollSnap) 也绝不触发 applySelectedConversation 改变选中态
    ui.win.__draftHooks.renderSnapshot(nextPollSnap, { requestedConvId: '__new__' });
    assert.equal(ui.win.__draftHooks.getSelected(), '__new__');
    assert.equal(ui.doc.getElementById('conv-title')?.textContent, '新对话');
    assert.equal((ui.doc.getElementById('messages')?.innerHTML || '').includes('desktop secret after reload'), false);

    ui.win.__draftHooks.renderSnapshot(nextPollSnap);
    assert.equal(ui.win.__draftHooks.getSelected(), '__new__', '无 draftPromoted 的异常桌面快照绝不得改写 selectedConversationId');

    // 紧接着再发起一次轮询，确认仍以 conversationId=__new__ 发起请求并将视图投影回空白草稿
    await ui.win.__draftHooks.fetchSnapshot();
    assert.equal(ui.doc.getElementById('conv-title')?.textContent, '新对话');
    assert.equal((ui.doc.getElementById('messages')?.innerHTML || '').includes('desktop secret after reload'), false);
    assert.equal(snapshotUrls.length >= 2, true);
    assert.equal(snapshotUrls.every((url) => url.includes('conversationId=__new__')), true, '连续轮询必须继续携带 conversationId=__new__');

    // 3. 验证在同一新 serverBootId 下合法首条发送晋升（draftPromoted: true）依然正常切到新会话
    const promotedSnap = makeSnapForBoot({
      isolated: true,
      draftPromoted: true,
      isNewConversation: false,
      sessionId: 'conv-promoted-after-boot',
      activeConversationId: 'conv-promoted-after-boot',
      title: 'Promoted After Reload',
      messages: [{ id: 'm-prom-1', role: 'user', stepIndex: 0, msgIndex: 0, text: 'first prompt after reload' }],
      totalMessages: 1
    });
    const applied = ui.win.__draftHooks.renderSnapshot(promotedSnap, { requestedConvId: '__new__' });
    assert.equal(applied, true);
    assert.equal(ui.win.__draftHooks.getSelected(), 'conv-promoted-after-boot');
    assert.equal(ui.doc.getElementById('conv-title')?.textContent, 'Promoted After Reload');
    assert.equal((ui.doc.getElementById('messages')?.innerHTML || '').includes('first prompt after reload'), true);

    snapshotUrls.length = 0;
    nextPollSnap = promotedSnap;
    await ui.win.__draftHooks.fetchSnapshot();
    assert.equal(snapshotUrls.some((url) => url.includes('conversationId=conv-promoted-after-boot')), true);
  } finally {
    ui.cleanup();
  }
});
