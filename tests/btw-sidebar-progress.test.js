'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const vm = require('node:vm');

const {
  createSessionCatalogStore,
  createRemoteHttpHandler,
  buildMobileAppHtml
} = require('../mobile-remote');

function makeTempDir(prefix = 'ag-btw-sidebar-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function httpGetJson(port, reqPath, token) {
  return new Promise((resolve, reject) => {
    const sep = reqPath.includes('?') ? '&' : '?';
    const fullPath = token ? `${reqPath}${sep}token=${encodeURIComponent(token)}` : reqPath;
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: fullPath,
      method: 'GET'
    }, (res) => {
      let raw = '';
      res.on('data', (chunk) => { raw += chunk; });
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, json: JSON.parse(raw) });
        } catch {
          resolve({ status: res.statusCode, raw });
        }
      });
    });
    req.on('error', reject);
    req.end();
  });
}

function createMockElement(tagName = 'div', ownerDoc = null) {
  const attrs = new Map();
  const children = [];
  const listeners = new Map();
  let _innerHtml = '';
  let _textContent = '';
  let _rect = { width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0 };

  const matchSingleSelector = (node, sel) => {
    const s = String(sel || '').trim();
    if (!s || !node) return false;
    if (s.startsWith('#')) return node.id === s.slice(1);
    const attrMatches = [...s.matchAll(/\[([^=\^*$\]]+)(?:(\^|\*|\$)?="([^"]*)")?\]/g)];
    let base = s.replace(/\[[^\]]+\]/g, '');
    if (base.startsWith('.')) {
      const clsNeed = base.slice(1).split('.').filter(Boolean);
      const clsHave = String(node.className || '').split(/\s+/).filter(Boolean);
      if (!clsNeed.every((c) => clsHave.includes(c))) return false;
      base = '';
    } else if (base && base.includes('.')) {
      const [tPart, ...clsParts] = base.split('.');
      if (tPart && node.tagName !== tPart.toUpperCase()) return false;
      const clsHave = String(node.className || '').split(/\s+/).filter(Boolean);
      if (!clsParts.every((c) => clsHave.includes(c))) return false;
      base = '';
    } else if (base && node.tagName !== base.toUpperCase()) {
      return false;
    }
    for (const m of attrMatches) {
      const k = m[1];
      const op = m[2] || '';
      const v = m[3];
      if (!node.hasAttribute(k)) return false;
      if (v !== undefined) {
        const curVal = String(node.getAttribute(k) ?? '');
        if (op === '^' && !curVal.startsWith(v)) return false;
        else if (op === '*' && !curVal.includes(v)) return false;
        else if (op === '$' && !curVal.endsWith(v)) return false;
        else if (!op && curVal !== v) return false;
      }
    }
    return true;
  };

  const matchSelectorGroup = (node, selector) =>
    String(selector || '').split(',').some((part) => {
      const parts = part.trim().split(/\s+/).filter(Boolean);
      if (!parts.length) return false;
      if (parts.length === 1) return matchSingleSelector(node, parts[0]);
      const last = parts[parts.length - 1];
      if (!matchSingleSelector(node, last)) return false;
      let cur = node.parentElement;
      for (let i = parts.length - 2; i >= 0; i -= 1) {
        while (cur && !matchSingleSelector(cur, parts[i])) {
          cur = cur.parentElement;
        }
        if (!cur) return false;
        cur = cur.parentElement;
      }
      return true;
    });

  const el = {
    nodeType: 1,
    tagName: String(tagName || 'div').toUpperCase(),
    parentElement: null,
    children,
    style: { setProperty: () => {}, removeProperty: () => {} },
    hidden: false,
    classList: {
      add: (...names) => {
        const cur = new Set(String(el.className || '').split(/\s+/).filter(Boolean));
        for (const n of names) if (n) cur.add(n);
        el.className = Array.from(cur).join(' ');
      },
      remove: (...names) => {
        const cur = new Set(String(el.className || '').split(/\s+/).filter(Boolean));
        for (const n of names) cur.delete(n);
        el.className = Array.from(cur).join(' ');
      },
      contains: (name) => String(el.className || '').split(/\s+/).filter(Boolean).includes(name),
      toggle: (name, force) => {
        if (force === true) el.classList.add(name);
        else if (force === false) el.classList.remove(name);
        else if (el.classList.contains(name)) el.classList.remove(name);
        else el.classList.add(name);
      }
    },
    dataset: {},
    set id(val) { attrs.set('id', String(val)); },
    get id() { return attrs.get('id') || ''; },
    set className(val) { attrs.set('class', String(val)); },
    get className() { return attrs.get('class') || ''; },
    set title(val) { attrs.set('title', String(val)); },
    get title() { return attrs.get('title') || ''; },
    set innerHTML(val) {
      _innerHtml = String(val ?? '');
      children.length = 0;
    },
    get innerHTML() {
      if (children.length > 0 && !_innerHtml) {
        return children.map((ch) => ch.outerHTML || '').join('');
      }
      return _innerHtml;
    },
    get outerHTML() {
      const attrStr = Array.from(attrs.entries()).map(([k, v]) => ` ${k}="${v}"`).join('');
      const inner = el.innerHTML || _textContent || '';
      return `<${tagName.toLowerCase()}${attrStr}>${inner}</${tagName.toLowerCase()}>`;
    },
    set textContent(val) { _textContent = String(val ?? ''); },
    get textContent() {
      if (_textContent) return _textContent;
      return children.map((ch) => ch.textContent || '').join('');
    },
    get firstChild() { return children[0] || null; },
    get nextElementSibling() {
      if (!el.parentElement) return null;
      const sibs = el.parentElement.children;
      const idx = sibs.indexOf(el);
      return idx >= 0 && idx + 1 < sibs.length ? sibs[idx + 1] : null;
    },
    setBoundingClientRect: (r) => { _rect = { ..._rect, ...r }; },
    getBoundingClientRect: () => ({ ..._rect }),
    setAttribute: (k, v) => {
      const key = String(k);
      const str = String(v);
      attrs.set(key, str);
      if (key === 'hidden') el.hidden = true;
    },
    getAttribute: (k) => (attrs.has(String(k)) ? attrs.get(String(k)) : null),
    hasAttribute: (k) => attrs.has(String(k)),
    removeAttribute: (k) => {
      const key = String(k);
      attrs.delete(key);
      if (key === 'hidden') el.hidden = false;
    },
    appendChild: (child) => {
      if (!child) return child;
      if (child.parentElement && child.parentElement !== el) {
        const idx = child.parentElement.children.indexOf(child);
        if (idx >= 0) child.parentElement.children.splice(idx, 1);
      }
      child.parentElement = el;
      children.push(child);
      return child;
    },
    insertBefore: (newNode, refNode) => {
      if (!newNode) return newNode;
      if (newNode.parentElement) {
        const oldIdx = newNode.parentElement.children.indexOf(newNode);
        if (oldIdx >= 0) newNode.parentElement.children.splice(oldIdx, 1);
      }
      newNode.parentElement = el;
      const idx = refNode ? children.indexOf(refNode) : -1;
      if (idx >= 0) children.splice(idx, 0, newNode);
      else children.push(newNode);
      return newNode;
    },
    remove: () => {
      if (!el.parentElement) return;
      const idx = el.parentElement.children.indexOf(el);
      if (idx >= 0) el.parentElement.children.splice(idx, 1);
      el.parentElement = null;
    },
    _listeners: listeners,
    addEventListener: (ev, fn) => {
      if (!listeners.has(ev)) listeners.set(ev, []);
      listeners.get(ev).push(fn);
    },
    removeEventListener: (ev, fn) => {
      const arr = listeners.get(ev);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    },
    dispatchEvent: (ev) => {
      const event = typeof ev === 'string' ? { type: ev } : (ev || {});
      if (!event.target) event.target = el;
      let stopped = false;
      event.defaultPrevented = false;
      event.preventDefault = () => { event.defaultPrevented = true; };
      event.stopPropagation = () => { stopped = true; };
      let cur = el;
      while (cur && !stopped) {
        event.currentTarget = cur;
        const arr = cur._listeners?.get?.(event.type) || [];
        for (const fn of [...arr]) fn.call(cur, event);
        cur = cur.parentElement;
      }
      return !event.defaultPrevented;
    },
    click: () => el.dispatchEvent({ type: 'click' }),
    contains: (node) => {
      let cur = node;
      while (cur) {
        if (cur === el) return true;
        cur = cur.parentElement;
      }
      return false;
    },
    closest: (selector) => {
      let cur = el;
      while (cur) {
        if (matchSelectorGroup(cur, selector)) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
    querySelectorAll: (selector) => {
      const found = [];
      const walk = (node) => {
        for (const ch of node.children || []) {
          if (matchSelectorGroup(ch, selector)) found.push(ch);
          walk(ch);
        }
      };
      walk(el);
      return found;
    },
    querySelector: (selector) => {
      const list = el.querySelectorAll(selector);
      return list[0] || null;
    },
    getElementById: (id) => {
      if (el.id === id) return el;
      for (const ch of children) {
        const hit = ch.getElementById ? ch.getElementById(id) : null;
        if (hit) return hit;
      }
      return null;
    }
  };
  return el;
}

test('catalog.js: BTW 生命周期状态聚合、防历史误报、防父会话 waiting 传染、项目桶统计与消红隔离', async () => {
  const tmpDir = makeTempDir();
  try {
    const store = createSessionCatalogStore();
    let summariesState = {
      'conv-1': {
        trajectoryId: 'traj-1',
        status: 'CASCADE_RUN_STATUS_IDLE',
        stepCount: 4,
        lastModifiedTime: '2026-12-03T10:00:00.000Z',
        annotations: {
          title: 'Main Task One',
          lastUserViewTime: '2026-12-03T10:01:00.000Z',
          sideQuestionCascadeIds: ['sq-old', 'sq-run', 'sq-wait']
        },
        trajectoryMetadata: { projectId: 'proj-a', workspaceUris: ['file:///Users/demo/proj-a'] }
      },
      'sq-old': {
        trajectoryId: 'traj-sq-old',
        trajectoryType: 'CORTEX_TRAJECTORY_TYPE_SIDE_QUESTION',
        status: 'CASCADE_RUN_STATUS_IDLE',
        stepCount: 2,
        lastModifiedTime: '2026-12-03T09:30:00.000Z',
        annotations: { title: 'Old Completed BTW' }
      },
      'sq-run': {
        trajectoryId: 'traj-sq-run',
        trajectoryType: 'CORTEX_TRAJECTORY_TYPE_SIDE_QUESTION',
        status: 'CASCADE_RUN_STATUS_RUNNING',
        stepCount: 2,
        lastModifiedTime: '2026-12-03T10:00:05.000Z',
        annotations: { title: 'Running Side Question' }
      },
      'sq-wait': {
        trajectoryId: 'traj-sq-wait',
        trajectoryType: 'CORTEX_TRAJECTORY_TYPE_SIDE_QUESTION',
        status: 'CASCADE_RUN_STATUS_RUNNING',
        stepCount: 3,
        lastModifiedTime: '2026-12-03T10:00:08.000Z',
        annotations: { title: 'Inherited Waiting Check' }
      }
    };

    const mockApi = {
      call: async (method, params) => {
        if (method === 'ListProjects') return { projectIds: ['proj-a'] };
        if (method === 'GetAllCascadeTrajectories') return { trajectorySummaries: summariesState };
        if (method === 'GetCascadeTrajectorySteps') {
          if (params.cascadeId === 'sq-wait') {
            return {
              steps: [
                {
                  type: 'CORTEX_STEP_TYPE_RUN_COMMAND',
                  status: 'CORTEX_STEP_STATUS_WAITING',
                  metadata: { sourceTrajectoryStepInfo: { cascadeId: 'conv-1' } }
                },
                {
                  type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
                  status: 'CORTEX_STEP_STATUS_RUNNING',
                  metadata: { sourceTrajectoryStepInfo: { cascadeId: 'sq-wait' } }
                }
              ]
            };
          }
          return { steps: [] };
        }
        return {};
      }
    };

    const s1 = await store.enrichSnapshot(
      { ok: true, sessionId: 'conv-other', conversations: [] },
      { stateDir: tmpDir, localApiConnect: async () => mockApi, bypassCache: true }
    );
    const c1 = s1.conversations.find((c) => c.id === 'conv-1');
    assert.ok(c1);
    assert.equal(c1.sideQuestionCount, 3);
    assert.equal(c1.hasRunningSideQuestion, true);
    assert.equal(c1.hasWaitingSideQuestion, undefined, '父对话继承的 WAITING 步骤不得传染给 BTW');
    assert.equal(c1.hasUnreadSideQuestion, undefined, '冷启动历史 idle BTW 不得误标未读');
    assert.equal(c1.sideQuestionAttentionState, 'running');
    assert.equal(c1.completedUnread, false, '主对话本身已读时不得因 BTW 污染主对话 completedUnread');

    const proj1 = s1.projects.find((p) => p.id === 'proj-a');
    assert.equal(proj1.btwRunningCount, 1);
    assert.equal(proj1.btwWaitingCount, 0);
    assert.equal(proj1.btwUnreadCount, 0);

    // sq-run 完成（同时间戳），sq-wait 真正出现属于自己的 WAITING 步骤
    summariesState = {
      ...summariesState,
      'sq-run': {
        ...summariesState['sq-run'],
        status: 'CASCADE_RUN_STATUS_IDLE',
        stepCount: 3
      }
    };
    const mockApiWaiting = {
      call: async (method, params) => {
        if (method === 'GetCascadeTrajectorySteps' && params.cascadeId === 'sq-wait') {
          return {
            steps: [
              {
                type: 'CORTEX_STEP_TYPE_RUN_COMMAND',
                status: 'CORTEX_STEP_STATUS_WAITING',
                metadata: { sourceTrajectoryStepInfo: { cascadeId: 'sq-wait' } }
              }
            ]
          };
        }
        return mockApi.call(method, params);
      }
    };

    const s2 = await store.enrichSnapshot(
      { ok: true, sessionId: 'conv-other', conversations: [] },
      { stateDir: tmpDir, localApiConnect: async () => mockApiWaiting, bypassCache: true }
    );
    const c2 = s2.conversations.find((c) => c.id === 'conv-1');
    assert.equal(c2.hasWaitingSideQuestion, true);
    assert.equal(c2.hasUnreadSideQuestion, true);
    assert.equal(c2.sideQuestionUnreadCount, 1);
    assert.equal(c2.sideQuestionAttentionState, 'waiting', 'waiting 优先级应高于 unread');
    assert.equal(c2.sideQuestionAttentionId, 'sq-wait');

    // sq-wait 也变为完成，此时应汇总为 unread 且数量为 2
    summariesState = {
      ...summariesState,
      'sq-wait': {
        ...summariesState['sq-wait'],
        status: 'CASCADE_RUN_STATUS_IDLE',
        stepCount: 4,
        lastModifiedTime: '2026-12-03T10:02:00.000Z'
      }
    };
    const s3 = await store.enrichSnapshot(
      { ok: true, sessionId: 'conv-other', conversations: [] },
      { stateDir: tmpDir, localApiConnect: async () => mockApiWaiting, bypassCache: true }
    );
    const c3 = s3.conversations.find((c) => c.id === 'conv-1');
    assert.equal(c3.sideQuestionAttentionState, 'unread');
    assert.equal(c3.sideQuestionUnreadCount, 2);
    assert.equal(c3.sideQuestionAttentionId, 'sq-wait');
    assert.equal(s3.projects.find((p) => p.id === 'proj-a').btwUnreadCount, 1);

    // 仅查看父对话 conv-1 不得误清 BTW 未读
    store.markViewed('conv-1', Date.now(), { stateDir: tmpDir });
    const s4 = await store.enrichSnapshot(
      { ok: true, sessionId: 'conv-1', conversations: [] },
      { stateDir: tmpDir, localApiConnect: async () => mockApiWaiting, bypassCache: true }
    );
    const c4 = s4.conversations.find((c) => c.id === 'conv-1');
    assert.equal(c4.sideQuestionUnreadCount, 2, '切换父对话不能清除 BTW 未读');
    const revBeforeRead = s4.catalogRevision;

    // 查看单个 BTW 后精准消红一条，catalogRevision 立即改变
    const readOne = store.markSideQuestionRead('sq-wait', { parentId: 'conv-1', stateDir: tmpDir });
    assert.equal(readOne, true);
    const listedAfterOne = store.listConversations({ stateDir: tmpDir });
    const cAfterOne = listedAfterOne.conversations.find((c) => c.id === 'conv-1');
    assert.equal(cAfterOne.sideQuestionUnreadCount, 1);
    assert.equal(cAfterOne.sideQuestionAttentionId, 'sq-run');
    assert.notEqual(listedAfterOne.catalogRevision, revBeforeRead);

    // 手动将主对话标为已读，联动清除剩余已完成 BTW 未读
    const clearAllRes = store.setConversationUnread('conv-1', false, { stateDir: tmpDir });
    assert.equal(clearAllRes.ok, true);
    const cAfterAll = clearAllRes.items.find((c) => c.id === 'conv-1');
    assert.equal(cAfterAll.hasUnreadSideQuestion, undefined);
    assert.equal(cAfterAll.sideQuestionAttentionState, undefined);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('btw.js + http-server.js: GET /api/side-questions/:id/messages 自动标记已完成 BTW 为已读并反映在后续快照中', async () => {
  const tmpDir = makeTempDir();
  const demoToken = 'demo-btw-token-1234567890';
  let srv = null;
  try {
    const store = createSessionCatalogStore();
    const summaries = {
      'conv-1': {
        trajectoryId: 'traj-1',
        status: 'CASCADE_RUN_STATUS_IDLE',
        stepCount: 2,
        lastModifiedTime: '2026-12-03T10:00:00.000Z',
        annotations: {
          title: 'Main Chat',
          sideQuestionCascadeIds: ['sq-1'],
          sideQuestionTitles: { 'sq-1': 'Sample BTW Check' }
        },
        trajectoryMetadata: { projectId: 'proj-a', workspaceUris: ['file:///Users/demo/proj-a'] }
      },
      'sq-1': {
        trajectoryId: 'traj-sq-1',
        trajectoryType: 'CORTEX_TRAJECTORY_TYPE_SIDE_QUESTION',
        status: 'CASCADE_RUN_STATUS_RUNNING',
        stepCount: 1,
        lastModifiedTime: '2026-12-03T10:01:00.000Z'
      }
    };
    const mockApi = {
      call: async (method, params) => {
        if (method === 'ListProjects') return { projectIds: ['proj-a'] };
        if (method === 'GetAllCascadeTrajectories') return { trajectorySummaries: summaries };
        if (method === 'GetCascadeTrajectorySteps') return { steps: [] };
        if (method === 'GetCascadeTrajectory' && params.cascadeId === 'sq-1') {
          return {
            trajectory: {
              trajectoryId: 'traj-sq-1',
              status: summaries['sq-1'].status,
              steps: [
                {
                  type: 'CORTEX_STEP_TYPE_USER_INPUT',
                  status: 'CORTEX_STEP_STATUS_DONE',
                  metadata: { sourceTrajectoryStepInfo: { cascadeId: 'sq-1' } },
                  userInput: { userResponse: 'Sample BTW question' }
                },
                {
                  type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
                  status: 'CORTEX_STEP_STATUS_DONE',
                  metadata: { sourceTrajectoryStepInfo: { cascadeId: 'sq-1' } },
                  plannerResponse: { response: 'Sample BTW answer' }
                }
              ]
            }
          };
        }
        return {};
      }
    };

    // 先以 running 录入，再流转为 idle 产生未读进展
    await store.enrichSnapshot({ ok: true, sessionId: 'conv-other', conversations: [] }, {
      stateDir: tmpDir,
      localApiConnect: async () => mockApi,
      bypassCache: true
    });
    summaries['sq-1'].status = 'CASCADE_RUN_STATUS_IDLE';
    summaries['sq-1'].stepCount = 2;
    const beforeRead = await store.enrichSnapshot({ ok: true, sessionId: 'conv-other', conversations: [] }, {
      stateDir: tmpDir,
      localApiConnect: async () => mockApi,
      bypassCache: true
    });
    assert.equal(beforeRead.conversations.find((c) => c.id === 'conv-1').sideQuestionAttentionState, 'unread');

    const handler = createRemoteHttpHandler(
      { port: 0, token: demoToken, hostName: 'demo-host' },
      {
        allowPrivateOnly: true,
        catalogStore: store,
        catalogOptions: { stateDir: tmpDir },
        localApiConnect: async () => mockApi
      }
    );
    srv = http.createServer(handler);
    let port = 0;
    await new Promise((resolve, reject) => {
      srv.once('error', reject);
      srv.listen(0, '127.0.0.1', () => {
        port = srv.address().port;
        resolve();
      });
    });

    const res = await httpGetJson(port, '/api/side-questions/sq-1/messages?parentId=conv-1', demoToken);
    assert.equal(res.status, 200);
    assert.equal(res.json.ok, true);
    assert.equal(res.json.unread, false);

    const afterRead = await store.enrichSnapshot({ ok: true, sessionId: 'conv-other', conversations: [] }, {
      stateDir: tmpDir,
      localApiConnect: async () => mockApi,
      bypassCache: true
    });
    assert.equal(afterRead.conversations.find((c) => c.id === 'conv-1').sideQuestionAttentionState, undefined);
  } finally {
    try { srv?.closeAllConnections?.(); } catch {}
    try { if (srv) await new Promise((resolve) => srv.close(() => resolve())); } catch {}
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});

test('远程端 UI: 侧边栏 BTW 胶囊渲染、与主状态并存、冒泡项目/分组/文件夹点亮与点击直达', () => {
  const html = buildMobileAppHtml();
  assert.ok(html.includes('.c-btw-pill.is-waiting'), 'CSS 应包含 BTW 待确认样式');
  assert.ok(html.includes('.c-btw-pill.is-unread'), 'CSS 应包含 BTW 未读进展样式');
  assert.ok(html.includes('.btw-tab-dot.is-waiting'), 'CSS 应包含 BTW tab 点样式');

  const drawerSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'remote', 'ui', 'scripts', '05-drawer-conversations.js'), 'utf8');
  const actionsSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'remote', 'ui', 'scripts', '08-project-modal-conv-actions.js'), 'utf8');
  const btwUiSrc = fs.readFileSync(path.join(__dirname, '..', 'src', 'remote', 'ui', 'scripts', '09-composer-btw-agents-waitq.js'), 'utf8');

  // 独立抽取 05-drawer-conversations.js 的核心渲染逻辑做真 DOM 片段输出校验
  const mockElements = new Map();
  const getEl = (id) => {
    if (!mockElements.has(id)) {
      const el = createMockElement('div');
      el.id = id;
      mockElements.set(id, el);
    }
    return mockElements.get(id);
  };
  const drawerSandbox = {
    Date,
    Math,
    Map,
    Set,
    Array,
    Number,
    String,
    Boolean,
    Object,
    JSON,
    $: (id) => getEl(id),
    esc: (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
    formatRelTime: (ts) => (ts ? '1m' : ''),
    latestSnap: null,
    selectedConversationId: '',
    pendingOpenConvId: '',
    openMenuConvId: '',
    convSearchQuery: '',
    convViewMode: 'projects',
    projSortMode: false,
    emptyProjectsExpanded: false,
    recentDisplayLimit: 50,
    collapsedProjMap: {},
    expandedProjMap: {},
    remoteEnableConversationFolders: true,
    remoteEnableProjectGroups: true,
    remoteConvFoldersData: {
      sortMode: 'manual',
      folders: [{ id: 'fld-1', name: 'Focus', collapsed: true, conversationIds: ['conv-2'] }],
      titleCache: {}
    },
    remoteProjectGroupsData: {
      groups: [{ id: 'grp-1', name: 'Core', collapsed: true, projectIds: ['proj-b'] }]
    },
    getLocalRemotePrefs: () => ({ collapseEmptyProjects: true }),
    getEffectiveSelectedProject: () => ({ id: 'proj-a', name: 'Project A' }),
    isNonProjectBucket: (pid) => !pid || pid === 'ungrouped' || pid === 'outside-of-project' || pid === 'standalone',
    syncAppBadgeCount: () => {},
    computeClientCompletedUnreadCount: () => 0,
    syncConvTabsUi: () => {},
    syncArchiveBadgeUi: () => {},
    syncNewChatButtonUi: () => {},
    renderPanelStateHtml: () => '',
    renderSkeletonRowsHtml: () => '',
    isLocalNotifyEnabled: () => false,
    isLocalNotifyShowPreview: () => false,
    cachedHasActiveWebPush: false,
    CONV_PIN_SVG: '<pin/>',
    WAIT_Q_ICON_SVG: '<wait/>',
    CONV_DOTS_SVG: '<dots/>',
    CONV_ARCHIVE_SVG: '<arch/>',
    EMPTY_FOLDER_ICON_SVG: '<ef/>',
    EMPTY_CHAT_ICON_SVG: '<ec/>',
    PROJ_AUTO_COLLAPSE_INACTIVE_MS: 48 * 3600 * 1000,
    localStorage: { getItem: () => null, setItem: () => {} },
    setTimeout: () => 0,
    clearTimeout: () => {},
    closeSheet: () => {},
    document: { hidden: false, addEventListener: () => {}, removeEventListener: () => {} },
    window: { matchMedia: () => ({ matches: true }), addEventListener: () => {}, removeEventListener: () => {} }
  };
  vm.createContext(drawerSandbox);
  vm.runInContext(drawerSrc, drawerSandbox);
  vm.runInContext(`
    remoteEnableConversationFolders = true;
    remoteEnableProjectGroups = true;
    remoteConvFoldersData = {
      version: 1,
      sortMode: 'manual',
      folders: [{ id: 'fld-1', name: 'Focus', collapsed: true, conversationIds: ['conv-2'] }],
      titleCache: {}
    };
    remoteProjectGroupsData = {
      version: 1,
      groups: [{ id: 'grp-1', name: 'Core', collapsed: true, projectIds: ['proj-b'] }]
    };
  `, drawerSandbox);

  // 1) 主对话空闲 + BTW 新进展：渲染 BTW 胶囊，隐藏多余相对时间
  const idleWithBtwHtml = drawerSandbox.renderConvItemHtml({
    id: 'conv-1',
    title: 'Main Idle',
    status: 'idle',
    updatedAt: Date.now(),
    sideQuestionCount: 1,
    hasUnreadSideQuestion: true,
    sideQuestionUnreadCount: 2,
    sideQuestionAttentionState: 'unread',
    sideQuestionAttentionId: 'sq-1',
    sideQuestionAttentionTitle: 'Check Logs'
  }, false);
  assert.ok(idleWithBtwHtml.includes('c-btw-pill is-unread'));
  assert.ok(idleWithBtwHtml.includes('data-open-btw-cid="conv-1"'));
  assert.ok(idleWithBtwHtml.includes('data-open-btw-sqid="sq-1"'));
  assert.ok(idleWithBtwHtml.includes('BTW 2'));
  assert.ok(!idleWithBtwHtml.includes('c-time'), '有 BTW 提醒时空闲态应让位不展示次要时间');

  // 2) 主对话运行中 + BTW 待确认：两者在 .c-state-slot 内并排共存
  const runWithBtwWaitHtml = drawerSandbox.renderConvItemHtml({
    id: 'conv-2',
    title: 'Main Running',
    status: 'running',
    updatedAt: Date.now(),
    sideQuestionCount: 1,
    hasWaitingSideQuestion: true,
    hasRunningSideQuestion: true,
    sideQuestionAttentionState: 'waiting',
    sideQuestionAttentionId: 'sq-2',
    sideQuestionAttentionTitle: 'Need Confirm'
  }, false);
  assert.ok(runWithBtwWaitHtml.includes('c-btw-pill is-waiting'));
  assert.ok(runWithBtwWaitHtml.includes('conv-run-dots'));

  // 3) shouldAutoCollapseProject 不折叠含活跃 BTW 的项目
  const shouldCollapse = drawerSandbox.shouldAutoCollapseProject(
    { id: 'proj-old', lastConvUpdatedAt: Date.now() - 72 * 3600 * 1000 },
    [{ id: 'conv-old', updatedAt: Date.now() - 72 * 3600 * 1000, hasRunningSideQuestion: true }],
    { hasRunning: true, hasWaiting: false }
  );
  assert.equal(shouldCollapse, false);

  // 4) 折叠项目组头、文件夹折叠头均正确冒泡亮起 BTW 状态点
  const snap = {
    sessionId: 'conv-active',
    projects: [
      { id: 'proj-a', name: 'Project A', conversationCount: 1, btwUnreadCount: 1 },
      { id: 'proj-b', name: 'Project B', conversationCount: 1, btwWaitingCount: 1 }
    ],
    conversations: [
      {
        id: 'conv-1',
        title: 'Main Idle',
        projectId: 'proj-a',
        projectName: 'Project A',
        status: 'idle',
        updatedAt: Date.now(),
        hasUnreadSideQuestion: true,
        sideQuestionAttentionState: 'unread',
        sideQuestionAttentionId: 'sq-1'
      },
      {
        id: 'conv-2',
        title: 'Main Idle 2',
        projectId: 'proj-b',
        projectName: 'Project B',
        status: 'idle',
        updatedAt: Date.now(),
        hasWaitingSideQuestion: true,
        hasRunningSideQuestion: true,
        sideQuestionAttentionState: 'waiting',
        sideQuestionAttentionId: 'sq-2'
      }
    ]
  };
  drawerSandbox.renderConversationList(snap, { forceList: true, skipNotifications: true });
  const convListHtml = getEl('conv-list').innerHTML;
  assert.ok(convListHtml.includes('proj-stat-dot waiting'), '折叠项目分组应因 BTW 待确认亮起 waiting 点');
  assert.ok(convListHtml.includes('有 BTW 新进展'), '项目折叠应带 BTW 提示文案');

  // 切换至文件夹视图，折叠文件夹也应因 BTW 亮起，展开时显示紧凑 BTW 胶囊
  vm.runInContext("convViewMode = 'folders';", drawerSandbox);
  drawerSandbox.renderConversationList(snap, { forceList: true, skipNotifications: true });
  assert.ok(getEl('conv-list').innerHTML.includes('proj-stat-dot waiting'));
  vm.runInContext("remoteConvFoldersData.folders[0].collapsed = false;", drawerSandbox);
  drawerSandbox.renderConversationList(snap, { forceList: true, skipNotifications: true });
  assert.ok(getEl('conv-list').innerHTML.includes('c-btw-pill is-waiting is-compact'));

  // 校验点击直达与面板优先级代码落地
  assert.ok(actionsSrc.includes('pendingOpenBtwTarget = { parentId: targetCid, sqId: targetSqId }'));
  assert.ok(btwUiSrc.includes('function pickPriorityBtwId(list)'));
  assert.ok(btwUiSrc.includes('pendingOpenBtwTarget.parentId === nextParent'));
});

test('桌面端 ag-enhancer-overlay.js: 追踪 BTW 状态、注入原生侧边栏胶囊、文件夹/项目分组联动、可见面板自动消红与 dispose 清理', async () => {
  const storage = new Map();
  const doc = createMockElement('document');
  const htmlEl = createMockElement('html', doc);
  const headEl = createMockElement('head', doc);
  const bodyEl = createMockElement('body', doc);
  doc.appendChild(htmlEl);
  htmlEl.appendChild(headEl);
  htmlEl.appendChild(bodyEl);
  doc.head = headEl;
  doc.body = bodyEl;
  doc.documentElement = htmlEl;
  doc.hidden = false;
  doc.hasFocus = () => true;
  doc.getElementById = (id) => htmlEl.getElementById(id);
  doc.querySelectorAll = (sel) => htmlEl.querySelectorAll(sel);
  doc.querySelector = (sel) => htmlEl.querySelector(sel);
  doc.createElement = (tag) => createMockElement(tag, doc);

  const sidebar = createMockElement('div', doc);
  sidebar.className = 'bg-sidebar';
  const scrollBox = createMockElement('div', doc);
  scrollBox.className = 'overflow-y-auto flex-col';
  sidebar.appendChild(scrollBox);
  const nativeBox = createMockElement('div', doc);
  scrollBox.appendChild(nativeBox);

  const makeNativeRow = (cid, titleText) => {
    const row = createMockElement('div', doc);
    row.setAttribute('data-testid', 'conversation-row-sidebar');
    row.setAttribute('data-cascade-id', cid);
    const titleSpan = createMockElement('span', doc);
    titleSpan.className = 'truncate';
    titleSpan.textContent = titleText;
    const statusEl = createMockElement('div', doc);
    statusEl.className = 'agy-row-status';
    statusEl.textContent = '1m';
    const actionsEl = createMockElement('div', doc);
    actionsEl.className = 'agy-row-actions';
    row.appendChild(titleSpan);
    row.appendChild(statusEl);
    row.appendChild(actionsEl);
    return row;
  };
  const cid1 = '11111111-1111-4111-8111-111111111111';
  const cid2 = '22222222-2222-4222-8222-222222222222';
  const cidOther = '99999999-9999-4999-8999-999999999999';
  const row1 = makeNativeRow(cid1, 'Main Chat 1');
  const row2 = makeNativeRow(cid2, 'Main Chat 2');
  nativeBox.appendChild(row1);
  nativeBox.appendChild(row2);
  bodyEl.appendChild(sidebar);

  let trajSummaries = {
    [cid1]: {
      status: 'CASCADE_RUN_STATUS_IDLE',
      lastModifiedTime: '2026-12-03T10:00:00.000Z',
      annotations: {
        title: 'Main Chat 1',
        sideQuestionCascadeIds: ['sq-old', 'sq-1'],
        sideQuestionTitles: { 'sq-old': 'Old BTW', 'sq-1': 'Check Build' }
      },
      trajectoryMetadata: { projectId: 'proj-a' }
    },
    [cid2]: {
      status: 'CASCADE_RUN_STATUS_RUNNING',
      lastModifiedTime: '2026-12-03T10:00:10.000Z',
      annotations: {
        title: 'Main Chat 2',
        sideQuestionCascadeIds: ['sq-2'],
        sideQuestionTitles: { 'sq-2': 'Wait Approval' }
      },
      trajectoryMetadata: { projectId: 'proj-a' }
    },
    'sq-old': {
      trajectoryType: 'CORTEX_TRAJECTORY_TYPE_SIDE_QUESTION',
      status: 'CASCADE_RUN_STATUS_IDLE',
      stepCount: 2,
      lastModifiedTime: '2026-12-03T09:00:00.000Z'
    },
    'sq-1': {
      trajectoryType: 'CORTEX_TRAJECTORY_TYPE_SIDE_QUESTION',
      status: 'CASCADE_RUN_STATUS_RUNNING',
      stepCount: 1,
      lastModifiedTime: '2026-12-03T10:00:05.000Z'
    },
    'sq-2': {
      trajectoryType: 22,
      status: 'CASCADE_RUN_STATUS_WAITING_FOR_USER',
      stepCount: 2,
      lastModifiedTime: '2026-12-03T10:00:12.000Z'
    }
  };

  const locObj = { href: `http://127.0.0.1/c/${cidOther}`, pathname: `/c/${cidOther}` };
  const win = {
    location: locObj,
    __APP_CONFIG__: { csrfToken: 'csrf-demo' },
    __AGContextMeterLive: { port: 40001, token: 'tok' },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k)
    },
    innerWidth: 1280,
    innerHeight: 800,
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => {}
  };
  storage.set('ag_suite_feature_flags', JSON.stringify({ showSidebarFolders: true, showProjectGroups: true }));

  const fetchMock = async (url) => {
    const u = String(url);
    if (u.includes('GetAllCascadeTrajectories')) {
      return { ok: true, status: 200, json: async () => ({ trajectorySummaries: trajSummaries }) };
    }
    if (u.includes('/get-conversation-folders')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          data: { folders: [{ id: 'fld-1', name: 'Pinned', collapsed: false, conversationIds: [cid1, cid2] }] }
        })
      };
    }
    if (u.includes('/get-project-groups')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          data: { groups: [{ id: 'grp-1', name: 'Group A', collapsed: true, projectIds: ['proj-a'] }] }
        })
      };
    }
    if (u.includes('/get-project-catalog')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          projects: [{ id: 'proj-a', name: 'Project A', conversationCount: 2 }],
          conversations: [
            { id: cid1, title: 'Main Chat 1', projectId: 'proj-a', status: 'idle', unread: false },
            { id: cid2, title: 'Main Chat 2', projectId: 'proj-a', status: 'running', unread: false }
          ]
        })
      };
    }
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };

  const sandbox = {
    ...win,
    document: doc,
    window: null,
    self: null,
    globalThis: null,
    fetch: fetchMock,
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval: () => {},
    MutationObserver: class { observe() {} disconnect() {} },
    CSS: { escape: (x) => String(x) },
    CustomEvent: class { constructor(t, d) { this.type = t; this.detail = d?.detail; } },
    console
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  const enhancerSrc = fs.readFileSync(path.join(__dirname, '..', 'ag-enhancer-overlay.js'), 'utf8');
  vm.runInContext(enhancerSrc, sandbox);
  const enh = sandbox.__AGEnhancer;

  try {
    await enh.hydrateSidebarFoldersFromHost();
    await enh.hydrateSidebarProjectGroupsFromHost();
    await enh.refreshCascadeTrajectorySummaries();

    const attn1 = enh.getSideQuestionAttentionMapForTest();
    assert.equal(attn1.get(cid1)?.state, 'running', '冷启动历史 sq-old 不应误标未读，应只关注 sq-1 的 running');
    assert.equal(attn1.get(cid2)?.state, 'waiting');

    const badge1 = row1.querySelector('[data-ag-btw-badge]');
    const badge2 = row2.querySelector('[data-ag-btw-badge]');
    assert.ok(badge1 && badge1.getAttribute('data-btw-state') === 'running');
    assert.ok(badge2 && badge2.getAttribute('data-btw-state') === 'waiting');

    const sfSec = doc.getElementById('ag-sidebar-folders-section');
    assert.ok(sfSec.innerHTML.includes('ag-btw-pill') && sfSec.innerHTML.includes('data-btw-state="running"'));
    const pgSec = doc.getElementById('ag-sidebar-project-groups-section');
    assert.ok(pgSec.innerHTML.includes('data-state="waiting"'), '折叠项目分组头应冒泡 BTW waiting 点');

    // sq-1 完成，转为 unread；同时 sq-2 也完成
    trajSummaries = {
      ...trajSummaries,
      'sq-1': { ...trajSummaries['sq-1'], status: 'CASCADE_RUN_STATUS_IDLE', stepCount: 2 },
      'sq-2': { ...trajSummaries['sq-2'], status: 'CASCADE_RUN_STATUS_IDLE', stepCount: 3 }
    };
    await enh.refreshCascadeTrajectorySummaries();
    assert.equal(row1.querySelector('[data-ag-btw-badge]')?.getAttribute('data-btw-state'), 'unread');

    // 当用户切换到 cid1 且桌面端原生 BTW 面板正在显示 Check Build 时，自动消除 unread
    locObj.href = `http://127.0.0.1/c/${cid1}`;
    locObj.pathname = `/c/${cid1}`;
    const nativeBtwTitle = createMockElement('div', doc);
    nativeBtwTitle.setAttribute('data-testid', 'side-question-tab-header-title');
    nativeBtwTitle.textContent = 'Check Build';
    nativeBtwTitle.setBoundingClientRect({ width: 140, height: 24 });
    bodyEl.appendChild(nativeBtwTitle);

    await enh.refreshCascadeTrajectorySummaries();
    assert.equal(Boolean(row1.querySelector('[data-ag-btw-badge]')), false, '当前正查看匹配 BTW 标题时应自动消红');
  } finally {
    enh.dispose();
  }

  assert.equal(Boolean(doc.getElementById('ag-enh-btw-sidebar-style')), false, 'dispose 后应清理 BTW 样式表');
  assert.equal(Boolean(row2.querySelector('[data-ag-btw-badge]')), false, 'dispose 后应清理 BTW 注入胶囊');
});

test('桌面端 ag-enhancer-overlay.js: 悬停不隐藏胶囊、多 BTW 精确消红不误伤、点击直达目标 BTW', async () => {
  const storage = new Map();
  const doc = createMockElement('document');
  const htmlEl = createMockElement('html', doc);
  const headEl = createMockElement('head', doc);
  const bodyEl = createMockElement('body', doc);
  doc.appendChild(htmlEl);
  htmlEl.appendChild(headEl);
  htmlEl.appendChild(bodyEl);
  doc.head = headEl;
  doc.body = bodyEl;
  doc.documentElement = htmlEl;
  doc.hidden = false;
  doc.hasFocus = () => true;
  doc.getElementById = (id) => htmlEl.getElementById(id);
  doc.querySelectorAll = (sel) => htmlEl.querySelectorAll(sel);
  doc.querySelector = (sel) => htmlEl.querySelector(sel);
  doc.createElement = (tag) => createMockElement(tag, doc);

  const sidebar = createMockElement('div', doc);
  sidebar.className = 'bg-sidebar';
  const scrollBox = createMockElement('div', doc);
  scrollBox.className = 'overflow-y-auto flex-col';
  sidebar.appendChild(scrollBox);
  const nativeBox = createMockElement('div', doc);
  scrollBox.appendChild(nativeBox);

  const cid1 = 'aaaa1111-1111-4111-8111-111111111111';
  const cid2 = 'bbbb2222-2222-4222-8222-222222222222';
  const locObj = { href: `http://127.0.0.1/c/${cid1}`, pathname: `/c/${cid1}` };

  const makeRow = (cid, titleText) => {
    const row = createMockElement('div', doc);
    row.setAttribute('data-testid', 'conversation-row-sidebar');
    row.setAttribute('data-cascade-id', cid);
    const titleSpan = createMockElement('span', doc);
    titleSpan.className = 'truncate';
    titleSpan.textContent = titleText;
    const statusEl = createMockElement('div', doc);
    statusEl.className = 'agy-row-status';
    statusEl.textContent = '2m';
    row.appendChild(titleSpan);
    row.appendChild(statusEl);
    row.addEventListener('click', () => {
      locObj.href = `http://127.0.0.1/c/${cid}`;
      locObj.pathname = `/c/${cid}`;
    });
    return row;
  };
  const row1 = makeRow(cid1, 'Alpha Task');
  const row2 = makeRow(cid2, 'Beta Task');
  nativeBox.appendChild(row1);
  nativeBox.appendChild(row2);
  bodyEl.appendChild(sidebar);

  let trajSummaries = {
    [cid1]: {
      status: 'CASCADE_RUN_STATUS_IDLE',
      lastModifiedTime: '2026-12-03T10:00:00.000Z',
      annotations: {
        title: 'Alpha Task',
        sideQuestionCascadeIds: ['sq-short', 'sq-long', 'sq-dup-1', 'sq-dup-2'],
        sideQuestionTitles: {
          'sq-short': 'Check',
          'sq-long': 'Check Build',
          'sq-dup-1': 'Same Title',
          'sq-dup-2': 'Same Title'
        }
      },
      trajectoryMetadata: { projectId: 'proj-a' }
    },
    [cid2]: {
      status: 'CASCADE_RUN_STATUS_IDLE',
      lastModifiedTime: '2026-12-03T10:00:10.000Z',
      annotations: {
        title: 'Beta Task',
        sideQuestionCascadeIds: ['sq-beta-1', 'sq-beta-2'],
        sideQuestionTitles: { 'sq-beta-1': 'Inspect API', 'sq-beta-2': 'Check Logs' }
      },
      trajectoryMetadata: { projectId: 'proj-a' }
    },
    'sq-short': { trajectoryType: 'CORTEX_TRAJECTORY_TYPE_SIDE_QUESTION', status: 'CASCADE_RUN_STATUS_RUNNING', stepCount: 1, lastModifiedTime: '2026-12-03T10:01:00.000Z' },
    'sq-long': { trajectoryType: 'CORTEX_TRAJECTORY_TYPE_SIDE_QUESTION', status: 'CASCADE_RUN_STATUS_RUNNING', stepCount: 1, lastModifiedTime: '2026-12-03T10:01:01.000Z' },
    'sq-dup-1': { trajectoryType: 'CORTEX_TRAJECTORY_TYPE_SIDE_QUESTION', status: 'CASCADE_RUN_STATUS_RUNNING', stepCount: 1, lastModifiedTime: '2026-12-03T10:01:02.000Z' },
    'sq-dup-2': { trajectoryType: 'CORTEX_TRAJECTORY_TYPE_SIDE_QUESTION', status: 'CASCADE_RUN_STATUS_RUNNING', stepCount: 1, lastModifiedTime: '2026-12-03T10:01:03.000Z' },
    'sq-beta-1': { trajectoryType: 'CORTEX_TRAJECTORY_TYPE_SIDE_QUESTION', status: 'CASCADE_RUN_STATUS_RUNNING', stepCount: 1, lastModifiedTime: '2026-12-03T10:01:04.000Z' },
    'sq-beta-2': { trajectoryType: 'CORTEX_TRAJECTORY_TYPE_SIDE_QUESTION', status: 'CASCADE_RUN_STATUS_RUNNING', stepCount: 1, lastModifiedTime: '2026-12-03T10:01:05.000Z' }
  };

  const sandbox = {
    location: locObj,
    __APP_CONFIG__: { csrfToken: 'csrf-demo' },
    __AGContextMeterLive: { port: 40001, token: 'tok' },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k)
    },
    document: doc,
    window: null,
    self: null,
    globalThis: null,
    innerWidth: 1280,
    innerHeight: 800,
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => {},
    fetch: async (url) => {
      const u = String(url);
      if (u.includes('GetAllCascadeTrajectories')) {
        return { ok: true, status: 200, json: async () => ({ trajectorySummaries: trajSummaries }) };
      }
      if (u.includes('/get-conversation-folders')) {
        return { ok: true, status: 200, json: async () => ({ ok: true, data: { folders: [{ id: 'fld-1', name: 'Pinned', collapsed: false, conversationIds: [cid2] }] } }) };
      }
      if (u.includes('/get-project-groups')) {
        return { ok: true, status: 200, json: async () => ({ ok: true, data: { groups: [{ id: 'grp-1', name: 'Group A', collapsed: false, projectIds: ['proj-a'] }] } }) };
      }
      if (u.includes('/get-project-catalog')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            ok: true,
            projects: [{ id: 'proj-a', name: 'Project A', conversationCount: 2 }],
            conversations: [
              { id: cid1, title: 'Alpha Task', projectId: 'proj-a', status: 'idle', unread: false },
              { id: cid2, title: 'Beta Task', projectId: 'proj-a', status: 'idle', unread: false }
            ]
          })
        };
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    },
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval: () => {},
    MutationObserver: class { observe() {} disconnect() {} },
    CSS: { escape: (x) => String(x) },
    CustomEvent: class { constructor(t, d) { this.type = t; this.detail = d?.detail; } },
    console
  };
  storage.set('ag_suite_feature_flags', JSON.stringify({ showSidebarFolders: true, showProjectGroups: true }));
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  const enhancerSrc = fs.readFileSync(path.join(__dirname, '..', 'ag-enhancer-overlay.js'), 'utf8');
  vm.runInContext(enhancerSrc, sandbox);
  const enh = sandbox.__AGEnhancer;

  try {
    await enh.hydrateSidebarFoldersFromHost();
    await enh.hydrateSidebarProjectGroupsFromHost();
    await enh.refreshCascadeTrajectorySummaries();

    // 1. 校验样式不会在 hover 时隐藏胶囊，且文件夹与分组均渲染可点击 BTW 胶囊
    const btwStyleText = doc.getElementById('ag-enh-btw-sidebar-style')?.textContent || '';
    assert.equal(btwStyleText.includes('conversation-row-sidebar"]:hover .ag-btw-pill'), false, '悬停原生行不应隐藏 BTW 胶囊');
    const sfStyleText = doc.getElementById('ag-sidebar-folders-style')?.textContent || '';
    assert.ok(sfStyleText.includes('.ag-sf-cstatus > :not(.ag-btw-pill)'), '文件夹行 hover 应排除 .ag-btw-pill 避免被隐藏');
    const sfHtml = doc.getElementById('ag-sidebar-folders-section')?.innerHTML || '';
    const pgHtml = doc.getElementById('ag-sidebar-project-groups-section')?.innerHTML || '';
    assert.ok(sfHtml.includes(`data-ag-btw-cid="${cid2}"`) && sfHtml.includes('role="button"'), '文件夹 BTW 胶囊应可交互');
    assert.ok(pgHtml.includes(`data-ag-btw-cid="${cid1}"`) && pgHtml.includes('role="button"'), '项目分组 BTW 胶囊应可交互');

    // 全部 BTW 转为完成未读，并且让当前会话处于未定位任何 BTW 面板的状态（仅一个草稿标题）
    for (const id of ['sq-short', 'sq-long', 'sq-dup-1', 'sq-dup-2', 'sq-beta-1', 'sq-beta-2']) {
      trajSummaries[id] = { ...trajSummaries[id], status: 'CASCADE_RUN_STATUS_IDLE', stepCount: 2 };
    }
    const headerTitle = createMockElement('div', doc);
    headerTitle.setAttribute('data-testid', 'side-question-tab-header-title');
    headerTitle.setBoundingClientRect({ width: 120, height: 24 });
    headerTitle.textContent = 'New side question';
    bodyEl.appendChild(headerTitle);

    await enh.refreshCascadeTrajectorySummaries();
    assert.equal(enh.getSideQuestionAttentionMapForTest().get(cid1)?.unreadCount, 4, '草稿标题且无激活 tab ID 时不得误清任何未读 BTW');

    // 2. 精确标题匹配：仅 Check 匹配，不能用 includes 误伤 Check Build
    headerTitle.textContent = 'Check';
    await enh.refreshCascadeTrajectorySummaries();
    assert.equal(enh.getSideQuestionAttentionMapForTest().get(cid1)?.unreadCount, 3, '精确标题 Check 只应清除 sq-short，保留 sq-long(Check Build)');

    // 3. 重名标题在无 tab ID 时不得歧义消红
    headerTitle.textContent = 'Same Title';
    await enh.refreshCascadeTrajectorySummaries();
    assert.equal(enh.getSideQuestionAttentionMapForTest().get(cid1)?.unreadCount, 3, '重名标题且无 tab ID 时不得歧义清除');

    // 4. 明确选中 tab button[data-tab-id="side_question__sq-dup-2"][aria-selected="true"] 时只清除 sq-dup-2
    headerTitle.textContent = '';
    const tabDup1 = createMockElement('button', doc);
    tabDup1.setAttribute('data-tab-id', 'side_question__sq-dup-1');
    tabDup1.setAttribute('aria-selected', 'false');
    tabDup1.setBoundingClientRect({ width: 80, height: 24 });
    const tabDup2 = createMockElement('button', doc);
    tabDup2.setAttribute('data-tab-id', 'side_question__sq-dup-2');
    tabDup2.setAttribute('aria-selected', 'true');
    tabDup2.setBoundingClientRect({ width: 80, height: 24 });
    bodyEl.appendChild(tabDup1);
    bodyEl.appendChild(tabDup2);

    await enh.refreshCascadeTrajectorySummaries();
    assert.equal(enh.getSideQuestionAttentionMapForTest().get(cid1)?.unreadCount, 2, '精确 tab ID 仅应清除 sq-dup-2，保留 sq-long 与 sq-dup-1');

    // 4b. 同名 BTW“一已读(sq-dup-2)、一未读(sq-dup-1)”且无激活 tab ID 时，查看已读条目（仅剩 Same Title 标题）不得误清未读的 sq-dup-1
    tabDup2.setAttribute('aria-selected', 'false');
    headerTitle.textContent = 'Same Title';
    await enh.refreshCascadeTrajectorySummaries();
    assert.equal(enh.getSideQuestionAttentionMapForTest().get(cid1)?.unreadCount, 2, '同名一已读一未读时，在全量 BTW 中确认非唯一后不得误清另一条未读');
    headerTitle.textContent = '';

    // 5. 点击 cid2 原生行上的 BTW 胶囊：切到 cid2 并点亮目标 BTW tab（sq-beta-1），且只消除 sq-beta-1 的未读（保留 sq-beta-2）
    const tabBeta1 = createMockElement('button', doc);
    tabBeta1.setAttribute('data-tab-id', 'side_question__sq-beta-1');
    tabBeta1.setAttribute('aria-selected', 'false');
    tabBeta1.setBoundingClientRect({ width: 80, height: 24 });
    let activatedBeta1 = false;
    tabBeta1.addEventListener('click', () => {
      activatedBeta1 = true;
      tabBeta1.setAttribute('aria-selected', 'true');
    });
    const tabBeta2 = createMockElement('button', doc);
    tabBeta2.setAttribute('data-tab-id', 'side_question__sq-beta-2');
    tabBeta2.setAttribute('aria-selected', 'false');
    tabBeta2.setBoundingClientRect({ width: 80, height: 24 });
    bodyEl.appendChild(tabBeta1);
    bodyEl.appendChild(tabBeta2);

    const badge2 = row2.querySelector('[data-ag-btw-badge]');
    assert.ok(badge2, 'row2 应存在 BTW 胶囊');
    assert.equal(badge2.getAttribute('role'), 'button');
    assert.equal(badge2.getAttribute('data-ag-btw-cid'), cid2);
    assert.equal(badge2.getAttribute('data-ag-btw-sqid'), 'sq-beta-2', '按最新 mtime 优先定位到 sq-beta-2');

    // 通过 openDesktopSideQuestion(cid2, 'sq-beta-1') 测试从文件夹/分组点击指定 sqId 的跨会话直达与精确消红
    const opened = await enh.openDesktopSideQuestion(cid2, 'sq-beta-1');
    assert.equal(opened?.ok, true);
    assert.equal(opened?.opened, true);
    assert.equal(opened?.byId, true);
    assert.equal(locObj.pathname, `/c/${cid2}`, '点击跨会话 BTW 胶囊应先切换至父会话');
    assert.equal(activatedBeta1, true, '切换后应激活目标 BTW tab');
    assert.equal(enh.getSideQuestionAttentionMapForTest().get(cid2)?.unreadCount, 1, '直达 sq-beta-1 只应消除 sq-beta-1 未读，保留 sq-beta-2');

    // 也验证重新渲染后的 badge2 点击：在 cid2 仍剩 1 个未读 (sq-beta-2) 时点击新胶囊应激活 sq-beta-2 并清零剩余未读
    const freshBadge2 = row2.querySelector('[data-ag-btw-badge]');
    assert.ok(freshBadge2, '仅阅读 sq-beta-1 后 row2 仍应保留 sq-beta-2 的胶囊');
    assert.equal(freshBadge2.getAttribute('data-ag-btw-sqid'), 'sq-beta-2');
    let activatedBeta2 = false;
    tabBeta2.addEventListener('click', () => {
      activatedBeta2 = true;
      tabBeta2.setAttribute('aria-selected', 'true');
    });
    freshBadge2.click();
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(activatedBeta2, true, '直接点击原生胶囊应触发目标 BTW tab 激活');
    assert.equal(Boolean(enh.getSideQuestionAttentionMapForTest().get(cid2)), false, '两个 BTW 都查看后 cid2 未读徽标应全部消红');

    // 验证文件夹行 .ag-btw-pill 点击也能触发直达与清除未读
    const folderPill = doc.createElement('span');
    folderPill.className = 'ag-btw-pill';
    folderPill.setAttribute('role', 'button');
    folderPill.setAttribute('tabindex', '0');
    folderPill.setAttribute('data-ag-btw-cid', cid1);
    folderPill.setAttribute('data-ag-btw-sqid', 'sq-long');
    const sfSection = doc.getElementById('ag-sidebar-folders-section');
    sfSection.appendChild(folderPill);
    const tabLong = createMockElement('button', doc);
    tabLong.setAttribute('data-tab-id', 'side_question__sq-long');
    tabLong.setAttribute('aria-selected', 'false');
    tabLong.setBoundingClientRect({ width: 80, height: 24 });
    let activatedLong = false;
    tabLong.addEventListener('click', () => {
      activatedLong = true;
      tabLong.setAttribute('aria-selected', 'true');
    });
    bodyEl.appendChild(tabLong);
    folderPill.click();
    for (let i = 0; i < 30 && !activatedLong; i += 1) {
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.equal(locObj.pathname, `/c/${cid1}`, '点击文件夹 BTW 胶囊应切换回 cid1');
    assert.equal(activatedLong, true, '点击文件夹 BTW 胶囊应激活 sq-long');
    assert.equal(enh.getSideQuestionAttentionMapForTest().get(cid1)?.unreadCount, 1, '查看 sq-long 后 cid1 只剩 sq-dup-1 未读');
  } finally {
    enh.dispose();
  }
});

test('桌面端 ag-enhancer-overlay.js: 通用打开按钮返回后继续轮询异步挂载目标 Tab，并识别原生 side-panel-strip 开关态', async () => {
  const storage = new Map();
  const doc = createMockElement('document');
  const htmlEl = createMockElement('html', doc);
  const headEl = createMockElement('head', doc);
  const bodyEl = createMockElement('body', doc);
  doc.appendChild(htmlEl);
  htmlEl.appendChild(headEl);
  htmlEl.appendChild(bodyEl);
  doc.head = headEl;
  doc.body = bodyEl;
  doc.documentElement = htmlEl;
  doc.hidden = false;
  doc.hasFocus = () => true;
  doc.getElementById = (id) => htmlEl.getElementById(id);
  doc.querySelectorAll = (sel) => htmlEl.querySelectorAll(sel);
  doc.querySelector = (sel) => htmlEl.querySelector(sel);
  doc.createElement = (tag) => createMockElement(tag, doc);

  const cidA = 'cccc1111-1111-4111-8111-111111111111';
  const cidB = 'dddd2222-2222-4222-8222-222222222222';
  const locObj = { href: `http://127.0.0.1/c/${cidA}`, pathname: `/c/${cidA}` };

  const sidebar = createMockElement('div', doc);
  sidebar.className = 'bg-sidebar';
  const rowA = createMockElement('div', doc);
  rowA.setAttribute('data-testid', 'conversation-row-sidebar');
  rowA.setAttribute('data-cascade-id', cidA);
  const rowB = createMockElement('div', doc);
  rowB.setAttribute('data-testid', 'conversation-row-sidebar');
  rowB.setAttribute('data-cascade-id', cidB);
  const linkB = createMockElement('a', doc);
  linkB.setAttribute('href', `/c/${cidB}`);
  linkB.addEventListener('click', () => {
    locObj.href = `http://127.0.0.1/c/${cidB}`;
    locObj.pathname = `/c/${cidB}`;
  });
  rowB.appendChild(linkB);
  sidebar.appendChild(rowA);
  sidebar.appendChild(rowB);
  bodyEl.appendChild(sidebar);

  // 原生右侧 Aux Panel 结构：初始收起（data-side-panel-open="false"），含 data-side-panel-strip
  const auxHost = createMockElement('div', doc);
  auxHost.setAttribute('data-side-panel-open', 'false');
  auxHost.setAttribute('data-aux-pane-open', 'false');
  const strip = createMockElement('div', doc);
  strip.setAttribute('data-side-panel-strip', 'true');
  strip.setAttribute('data-active-tab-id', 'side_question__sq-a-unread');
  strip.setBoundingClientRect({ width: 260, height: 40 });
  const tabA = createMockElement('button', doc);
  tabA.setAttribute('data-tab-id', 'side_question__sq-a-unread');
  tabA.setBoundingClientRect({ width: 120, height: 28 });
  strip.appendChild(tabA);
  auxHost.appendChild(strip);
  bodyEl.appendChild(auxHost);

  let triggerClicks = 0;
  let asyncTabActivated = false;
  const auxToggleBtn = createMockElement('button', doc);
  auxToggleBtn.setAttribute('data-testid', 'toggle-aux-sidebar');
  auxToggleBtn.setAttribute('aria-label', '切换侧边栏面板');
  auxToggleBtn.addEventListener('click', () => {
    triggerClicks += 1;
    auxHost.setAttribute('data-side-panel-open', 'true');
    auxHost.setAttribute('data-aux-pane-open', 'true');
    // 模拟真实客户端延迟 260ms 后异步挂载目标 BTW tab（sq-b-target）
    setTimeout(() => {
      const delayedTab = createMockElement('button', doc);
      delayedTab.setAttribute('data-tab-id', 'side_question__sq-b-target');
      delayedTab.setBoundingClientRect({ width: 130, height: 28 });
      delayedTab.addEventListener('click', () => {
        asyncTabActivated = true;
        strip.setAttribute('data-active-tab-id', 'side_question__sq-b-target');
      });
      strip.appendChild(delayedTab);
    }, 260);
  });
  bodyEl.appendChild(auxToggleBtn);

  const trajSummaries = {
    [cidA]: {
      status: 'CASCADE_RUN_STATUS_IDLE',
      lastModifiedTime: '2026-12-03T10:00:00.000Z',
      annotations: {
        title: 'Conv A',
        sideQuestionCascadeIds: ['sq-a-unread'],
        sideQuestionTitles: { 'sq-a-unread': 'Panel Closed Check' }
      }
    },
    [cidB]: {
      status: 'CASCADE_RUN_STATUS_IDLE',
      lastModifiedTime: '2026-12-03T10:00:10.000Z',
      annotations: {
        title: 'Conv B',
        sideQuestionCascadeIds: ['sq-b-target', 'sq-b-other'],
        sideQuestionTitles: { 'sq-b-target': 'Delayed Tab', 'sq-b-other': 'Sibling Tab' }
      }
    },
    'sq-a-unread': { trajectoryType: 'CORTEX_TRAJECTORY_TYPE_SIDE_QUESTION', status: 'CASCADE_RUN_STATUS_RUNNING', stepCount: 1, lastModifiedTime: '2026-12-03T10:00:20.000Z' },
    'sq-b-target': { trajectoryType: 'CORTEX_TRAJECTORY_TYPE_SIDE_QUESTION', status: 'CASCADE_RUN_STATUS_RUNNING', stepCount: 1, lastModifiedTime: '2026-12-03T10:00:21.000Z' },
    'sq-b-other': { trajectoryType: 'CORTEX_TRAJECTORY_TYPE_SIDE_QUESTION', status: 'CASCADE_RUN_STATUS_RUNNING', stepCount: 1, lastModifiedTime: '2026-12-03T10:00:22.000Z' }
  };

  const sandbox = {
    location: locObj,
    __APP_CONFIG__: { csrfToken: 'csrf-demo' },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k)
    },
    document: doc,
    window: null,
    self: null,
    globalThis: null,
    innerWidth: 1280,
    innerHeight: 800,
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => {},
    fetch: async (url) => {
      if (String(url).includes('GetAllCascadeTrajectories')) {
        return { ok: true, status: 200, json: async () => ({ trajectorySummaries: trajSummaries }) };
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    },
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval: () => {},
    MutationObserver: class { observe() {} disconnect() {} },
    CSS: { escape: (x) => String(x) },
    CustomEvent: class { constructor(t, d) { this.type = t; this.detail = d?.detail; } },
    console
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  const enhancerSrc = fs.readFileSync(path.join(__dirname, '..', 'ag-enhancer-overlay.js'), 'utf8');
  vm.runInContext(enhancerSrc, sandbox);
  const enh = sandbox.__AGEnhancer;

  try {
    await enh.refreshCascadeTrajectorySummaries();
    for (const id of ['sq-a-unread', 'sq-b-target', 'sq-b-other']) {
      trajSummaries[id] = { ...trajSummaries[id], status: 'CASCADE_RUN_STATUS_IDLE', stepCount: 2 };
    }
    await enh.refreshCascadeTrajectorySummaries();

    // 1. 面板处于 data-side-panel-open="false" 时，即使 DOM width > 0 且 active-tab-id 指向 sq-a-unread，也不得误消红
    assert.equal(enh.getSideQuestionAttentionMapForTest().get(cidA)?.unreadCount, 1, '右侧面板收起态不得误清 sq-a-unread');

    // 展开面板后，通过原生 data-side-panel-strip[data-active-tab-id]（无 aria-selected）精确清除 sq-a-unread
    auxHost.setAttribute('data-side-panel-open', 'true');
    auxHost.setAttribute('data-aux-pane-open', 'true');
    await enh.refreshCascadeTrajectorySummaries();
    assert.equal(Boolean(enh.getSideQuestionAttentionMapForTest().get(cidA)), false, '面板展开且 active-tab-id 命中后应精准消红');

    // 重新收起面板，测试跨会话点击 cidB 的 sq-b-target：通用打开按钮触发一次后必须持续轮询直到 260ms 异步 tab 挂载并精准激活
    auxHost.setAttribute('data-side-panel-open', 'false');
    auxHost.setAttribute('data-aux-pane-open', 'false');
    const res = await enh.openDesktopSideQuestion(cidB, 'sq-b-target');
    assert.equal(triggerClicks, 1, '通用打开按钮只应点击一次，不能重复点击把面板关回');
    assert.equal(asyncTabActivated, true, '面板异步挂载目标 tab 后应持续轮询并精准激活 sq-b-target');
    assert.equal(res?.ok, true);
    assert.equal(res?.opened, true);
    assert.equal(res?.byId, true);
    assert.equal(locObj.pathname, `/c/${cidB}`);
    assert.equal(enh.getSideQuestionAttentionMapForTest().get(cidB)?.unreadCount, 1, '应仅清除 sq-b-target 未读，保留同会话 sq-b-other');
  } finally {
    enh.dispose();
  }
});
