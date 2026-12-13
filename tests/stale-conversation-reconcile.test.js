'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const {
  createSessionCatalogStore,
  createRemoteHttpHandler,
  buildMobileAppHtml
} = require('../mobile-remote');
const { createCatalogDomain } = require('../src/remote/server/catalog');
const {
  readConversationFolders,
  saveConversationFolders,
  pruneConversationIdsFromFolders,
  getConversationFoldersPath,
  getConversationFoldersBackupPath
} = require('../src/shared/sidebar-organization');

function makeTempDir(prefix = 'ag-stale-reconcile-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function invokeHttp(handler, { method = 'GET', url = '/', token = '', body = null } = {}) {
  return new Promise((resolve) => {
    const chunks = [];
    let statusCode = 200;
    const rawBody = body !== null && body !== undefined
      ? (typeof body === 'string' ? body : JSON.stringify(body))
      : '';
    const listeners = {};
    const req = {
      method,
      url,
      headers: {
        host: '127.0.0.1:18995',
        ...(token ? { 'x-ag-remote-token': token } : {}),
        ...(rawBody ? { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(rawBody)) } : {})
      },
      socket: { remoteAddress: '127.0.0.1' },
      on(ev, cb) {
        listeners[ev] = listeners[ev] || [];
        listeners[ev].push(cb);
        if (ev === 'end') {
          setImmediate(() => {
            if (rawBody && listeners.data) {
              for (const fn of listeners.data) fn(Buffer.from(rawBody, 'utf8'));
            }
            for (const fn of listeners.end) fn();
          });
        }
      },
      destroy() {}
    };
    const res = {
      setHeader() {},
      getHeader() { return undefined; },
      writeHead(code) { statusCode = code; },
      end(chunk) {
        if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
        const text = Buffer.concat(chunks).toString('utf8');
        let parsed = null;
        try { parsed = JSON.parse(text); } catch { parsed = text; }
        resolve({ statusCode, body: parsed });
      }
    };
    handler(req, res);
  });
}

test('isConversationNotFoundError: 精准识别 404 not_found 且绝不误判超时/501/路由404', () => {
  const catDom = createCatalogDomain({ getHistoryDeps: () => ({}) });
  const fn = catDom.isConversationNotFoundError;
  assert.equal(typeof fn, 'function');

  assert.equal(fn(new Error('HTTP 404: {"code":"not_found","message":"not_found: trajectory not found: not found"}')), true);
  assert.equal(fn(new Error('HTTP 404: {"code":"not_found","message":"not_found: conversation conv-1 not found: trajectory conv-1 not found in any store: file does not exist"}')), true);
  assert.equal(fn({ ok: false, kind: 'confirmed_not_executed', error: 'HTTP 404: {"code":"not_found","message":"conversation conv-1 not found"}' }), true);
  assert.equal(fn({ cascadeNotFound: true }), true);
  assert.equal(fn('该对话的本地记录已移出或不存在'), true);

  // 非 not_found 场景必须返回 false
  assert.equal(fn(new Error('HTTP 404: 404 page not found')), false);
  assert.equal(fn(new Error('HTTP 501: {"code":"unimplemented","message":"method not implemented"}')), false);
  assert.equal(fn(new Error('HTTP 500: {"code":"internal","message":"internal error"}')), false);
  assert.equal(fn(new Error('HTTP 401: {"code":"unauthenticated","message":"unauthorized"}')), false);
  assert.equal(fn({ ok: false, kind: 'timeout', error: 'GetConversation 响应超时' }), false);
  assert.equal(fn({ ok: false, kind: 'unavailable', error: 'LanguageServer 未连接' }), false);
  assert.equal(fn('未取得目标会话历史'), false);
});

test('catalog 对账: 自动清理已移出 DB 的幽灵活跃/归档会话，零唤醒冷会话且绝不误删正常旧对话', async () => {
  const tmpDir = makeTempDir('ag-cat-reconcile-');
  try {
    const t0 = Date.parse('2026-12-14T03:00:00.000Z');
    const oldTs = t0 - 20 * 24 * 60 * 60 * 1000;
    const freshTs = t0 - 5 * 1000;

    // 预置持久化目录：模拟历史已有缓存，其中部分会话的 .db 已被移出
    fs.writeFileSync(path.join(tmpDir, 'remote-session-catalog.json'), JSON.stringify({
      version: 1,
      updatedAt: oldTs,
      projectOrderInitialized: true,
      rpcTrajSeeded: true,
      rpcListSeeded: true,
      projectOrder: ['proj-a', 'proj-b'],
      projectNames: { 'proj-a': 'Project A', 'proj-b': 'Project B' },
      conversations: [
        { id: 'conv-active-live', title: 'Live Active', projectId: 'proj-a', projectName: 'Project A', archived: false, updatedAt: t0 - 120000, status: 'idle', stepCount: 10 },
        { id: 'conv-old-valid', title: 'Old Valid Kept', projectId: 'proj-a', projectName: 'Project A', archived: false, updatedAt: oldTs, status: 'idle', stepCount: 30 },
        { id: 'conv-desktop-archived', title: 'Archived On Desktop', projectId: 'proj-a', projectName: 'Project A', archived: false, updatedAt: oldTs, status: 'idle', stepCount: 15 },
        { id: 'conv-ghost-active', title: 'Moved DB Active', projectId: 'proj-b', projectName: 'Project B', archived: false, updatedAt: oldTs, status: 'idle', stepCount: 200 },
        { id: 'conv-ghost-archived', title: 'Moved DB Archived', projectId: 'proj-b', projectName: 'Project B', archived: true, updatedAt: oldTs, status: 'idle', stepCount: 90 },
        { id: 'conv-fresh-creating', title: 'Just Created', projectId: 'proj-a', projectName: 'Project A', archived: false, updatedAt: freshTs, status: 'idle', stepCount: 1 },
        { id: 'conv-transient-err', title: 'Transient Error Kept', projectId: 'proj-a', projectName: 'Project A', archived: false, updatedAt: oldTs, status: 'idle', stepCount: 12 }
      ]
    }), 'utf8');

    const store = createSessionCatalogStore();
    const getConvCalls = [];
    let fullTrajCalls = 0;
    const stepCids = [];

    const mockApi = {
      call: async (method, params) => {
        if (method === 'ListProjects') return { projectIds: ['proj-a', 'proj-b'] };
        if (method === 'GetAllCascadeTrajectories') {
          return {
            trajectorySummaries: {
              'conv-active-live': {
                trajectoryId: 'traj-live',
                status: 'CASCADE_RUN_STATUS_IDLE',
                stepCount: 10,
                lastModifiedTime: new Date(t0 - 120000).toISOString(),
                annotations: { title: 'Live Active' },
                trajectoryMetadata: { projectId: 'proj-a' }
              }
            }
          };
        }
        if (method === 'product.v1.ConversationService/ListConversations') {
          if (!params?.pageToken) {
            return {
              conversations: [
                { id: 'conv-active-live', annotations: { title: 'Live Active', archived: false } },
                { id: 'conv-old-valid', annotations: { title: 'Old Valid Kept', archived: false } }
              ],
              nextPageToken: 'page-2'
            };
          }
          return {
            conversations: [
              { id: 'conv-desktop-archived', annotations: { title: 'Archived On Desktop', archived: true } }
            ],
            nextPageToken: ''
          };
        }
        if (method === 'product.v1.ConversationService/GetConversation') {
          getConvCalls.push(params.conversationId);
          if (params.conversationId === 'conv-ghost-active' || params.conversationId === 'conv-ghost-archived') {
            throw new Error(`HTTP 404: {"code":"not_found","message":"not_found: conversation ${params.conversationId} not found: trajectory ${params.conversationId} not found in any store: file does not exist"}`);
          }
          if (params.conversationId === 'conv-transient-err') {
            throw new Error('HTTP 503: service temporarily unavailable');
          }
          return { id: params.conversationId };
        }
        if (method === 'GetCascadeTrajectory') {
          fullTrajCalls += 1;
          return {};
        }
        if (method === 'GetCascadeTrajectorySteps') {
          stepCids.push(params?.cascadeId || '');
          return { steps: [] };
        }
        return {};
      }
    };

    const snap = await store.enrichSnapshot(
      { ok: true, sessionId: 'conv-active-live', busy: false, conversations: [] },
      {
        stateDir: tmpDir,
        configDir: tmpDir,
        localApiConnect: () => mockApi,
        bypassCatalogCache: true,
        nowMs: t0
      }
    );

    const activeIds = new Set((snap.conversations || []).map((c) => c.id));
    assert.equal(activeIds.has('conv-active-live'), true, '在线活跃会话应保留');
    assert.equal(activeIds.has('conv-old-valid'), true, '不在 GetAllCascadeTrajectories 但在 ListConversations 中的正常旧会话绝不能误删');
    assert.equal(activeIds.has('conv-fresh-creating'), true, '宽限期内的新建会话不应被误清');
    assert.equal(activeIds.has('conv-transient-err'), true, 'GetConversation 临时 503 时绝不能误删');
    assert.equal(activeIds.has('conv-desktop-archived'), false, '桌面端已归档但不在 GetAllCascadeTrajectories 中的会话应同步归档状态');
    assert.equal(activeIds.has('conv-ghost-active'), false, '已移出 DB 且确认 404 的幽灵活跃会话必须自动清理');

    // 验证冷会话零唤醒
    assert.equal(fullTrajCalls, 0, '目录对账严禁调用 GetCascadeTrajectory');
    assert.equal(
      stepCids.some((id) => ['conv-old-valid', 'conv-desktop-archived', 'conv-ghost-active', 'conv-ghost-archived', 'conv-transient-err'].includes(id)),
      false,
      '目录对账严禁对冷/旧/幽灵会话调用 GetCascadeTrajectorySteps'
    );
    assert.equal(getConvCalls.includes('conv-old-valid'), false, '在 ListConversations 里的正常旧会话不应触发 GetConversation');
    assert.equal(getConvCalls.includes('conv-fresh-creating'), false, '60s 宽限期内会话不应触发 GetConversation');
    assert.equal(getConvCalls.includes('conv-ghost-active'), true);
    assert.equal(getConvCalls.includes('conv-ghost-archived'), true);

    // 验证落盘 JSON 已同步清理幽灵活跃条目与幽灵归档墓碑
    const persisted = JSON.parse(fs.readFileSync(path.join(tmpDir, 'remote-session-catalog.json'), 'utf8'));
    const persistedById = new Map((persisted.conversations || []).map((c) => [c.id, c]));
    assert.equal(persistedById.has('conv-ghost-active'), false, '落盘目录不得残留活跃幽灵会话');
    assert.equal(persistedById.has('conv-ghost-archived'), false, '落盘目录不得残留已移出 DB 的归档幽灵墓碑');
    assert.equal(persistedById.get('conv-desktop-archived')?.archived, true, '桌面端归档状态应落盘');
    assert.equal(persistedById.has('conv-old-valid'), true);

    // proj-b 下幽灵会话清理后应变为 0 会话空项目
    const projB = (snap.projects || []).find((p) => p.id === 'proj-b');
    assert.equal(projB?.conversationCount, 0);
    assert.equal(projB?.isEmpty, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('catalog 对账安全性: ListConversations 未实现或分页中途失败时零误删', async () => {
  const tmpDir = makeTempDir('ag-cat-reconcile-safe-');
  try {
    const t0 = Date.parse('2026-12-14T03:00:00.000Z');
    const oldTs = t0 - 15 * 24 * 60 * 60 * 1000;
    fs.writeFileSync(path.join(tmpDir, 'remote-session-catalog.json'), JSON.stringify({
      version: 1,
      updatedAt: oldTs,
      projectOrderInitialized: true,
      projectOrder: ['proj-a'],
      projectNames: { 'proj-a': 'Project A' },
      conversations: [
        { id: 'conv-keep-1', title: 'Keep 1', projectId: 'proj-a', projectName: 'Project A', archived: false, updatedAt: oldTs, status: 'idle', stepCount: 8 }
      ]
    }), 'utf8');

    const store = createSessionCatalogStore();
    let getConvCalls = 0;

    // 1) ListConversations 未实现（返回 {}）
    const snap1 = await store.enrichSnapshot(
      { ok: true, sessionId: '', busy: false, conversations: [] },
      {
        stateDir: tmpDir,
        configDir: tmpDir,
        localApiConnect: () => ({
          call: async (method) => {
            if (method === 'ListProjects') return { projectIds: ['proj-a'] };
            if (method === 'GetAllCascadeTrajectories') return { trajectorySummaries: {} };
            if (method === 'product.v1.ConversationService/GetConversation') { getConvCalls += 1; }
            return {};
          }
        }),
        bypassCatalogCache: true,
        nowMs: t0
      }
    );
    assert.equal(snap1.conversations.some((c) => c.id === 'conv-keep-1'), true);
    assert.equal(getConvCalls, 0);

    // 2) ListConversations 第二页中途失败
    const snap2 = await store.enrichSnapshot(
      { ok: true, sessionId: '', busy: false, conversations: [] },
      {
        stateDir: tmpDir,
        configDir: tmpDir,
        localApiConnect: () => ({
          call: async (method, params) => {
            if (method === 'ListProjects') return { projectIds: ['proj-a'] };
            if (method === 'GetAllCascadeTrajectories') return { trajectorySummaries: {} };
            if (method === 'product.v1.ConversationService/ListConversations') {
              if (!params?.pageToken) return { conversations: [], nextPageToken: 'tok-2' };
              throw new Error('HTTP 503: mid-page failure');
            }
            if (method === 'product.v1.ConversationService/GetConversation') { getConvCalls += 1; }
            return {};
          }
        }),
        bypassCatalogCache: true,
        nowMs: t0 + 1000
      }
    );
    assert.equal(snap2.conversations.some((c) => c.id === 'conv-keep-1'), true, '分页不完整时严禁删除任何缓存会话');
    assert.equal(getConvCalls, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('http-server 404 自愈: 归档/删除/重命名与 snapshot/switch-conversation 遇缺失 DB 会话平滑摘除', async () => {
  const tmpDir = makeTempDir('ag-http-stale-');
  try {
    const oldTs = Date.now() - 20 * 24 * 60 * 60 * 1000;
    fs.writeFileSync(path.join(tmpDir, 'remote-session-catalog.json'), JSON.stringify({
      version: 1,
      updatedAt: oldTs,
      projectOrderInitialized: true,
      projectOrder: ['proj-a'],
      projectNames: { 'proj-a': 'Project A' },
      conversations: [
        { id: 'conv-live', title: 'Live Chat', projectId: 'proj-a', projectName: 'Project A', archived: false, updatedAt: Date.now() - 1000, status: 'idle', stepCount: 5 },
        { id: 'conv-ghost-arch', title: 'Ghost Archive', projectId: 'proj-a', projectName: 'Project A', archived: false, updatedAt: oldTs, status: 'idle', stepCount: 100 },
        { id: 'conv-ghost-ren', title: 'Ghost Rename', projectId: 'proj-a', projectName: 'Project A', archived: false, updatedAt: oldTs, status: 'idle', stepCount: 50 },
        { id: 'conv-ghost-del', title: 'Ghost Delete', projectId: 'proj-a', projectName: 'Project A', archived: false, updatedAt: oldTs, status: 'idle', stepCount: 40 },
        { id: 'conv-ghost-open', title: 'Ghost Open', projectId: 'proj-a', projectName: 'Project A', archived: false, updatedAt: oldTs, status: 'idle', stepCount: 60 },
        { id: 'conv-ghost-legacy', title: 'Ghost Legacy Warn', projectId: 'proj-a', projectName: 'Project A', archived: false, updatedAt: oldTs, status: 'idle', stepCount: 70 },
        { id: 'conv-err-500', title: 'Real Chat Transient', projectId: 'proj-a', projectName: 'Project A', archived: false, updatedAt: oldTs, status: 'idle', stepCount: 10 }
      ]
    }), 'utf8');

    const catStore = createSessionCatalogStore();
    const catOpts = { stateDir: tmpDir, configDir: tmpDir };
    const fetchOptsLog = [];

    const buildMockSnap = (convId) => {
      const cat = catStore.listConversations({ ...catOpts, limit: 0 });
      const convs = cat.conversations || [];
      const projA = { id: 'proj-a', name: 'Project A', conversationCount: convs.length, unreadCount: 0, isEmpty: convs.length === 0 };
      if (convId === 'conv-ghost-open') {
        return {
          ok: true,
          sessionId: convId,
          activeConversationId: convId,
          isolated: true,
          isolatedError: true,
          cascadeNotFound: true,
          conversationNotFound: true,
          isolationWarning: '该对话的本地记录已移出或不存在',
          messages: [],
          conversations: convs,
          projects: [projA],
          totalConversations: convs.length
        };
      }
      if (convId === 'conv-ghost-legacy') {
        return {
          ok: true,
          sessionId: convId,
          activeConversationId: convId,
          isolated: true,
          isolatedError: true,
          isolationWarning: '未取得目标会话历史',
          messages: [],
          conversations: convs,
          projects: [projA],
          totalConversations: convs.length
        };
      }
      return {
        ok: true,
        sessionId: 'conv-live',
        activeConversationId: 'conv-live',
        messages: [],
        conversations: convs,
        projects: [projA],
        totalConversations: convs.length
      };
    };

    const handler = createRemoteHttpHandler({
      enabled: true,
      port: 18995,
      token: 'tok-stale-test',
      enabledChannels: { lan: true, tailscale: false, bonjour: false, tunnel: false }
    }, {
      catalogStore: catStore,
      catalogOptions: catOpts,
      fetchSnapshot: async (_tid, opts) => {
        fetchOptsLog.push(opts || {});
        return buildMockSnap(opts?.conversationId || '');
      },
      callLanguageServer: async (method, body) => {
        const cid = body?.conversationId || body?.cascadeId || '';
        if (cid.startsWith('conv-ghost-')) {
          throw new Error(`HTTP 404: {"code":"not_found","message":"not_found: conversation ${cid} not found: file does not exist"}`);
        }
        if (cid === 'conv-err-500') {
          throw new Error('HTTP 500: internal server error');
        }
        return { ok: true };
      }
    });

    // 1) 归档已移出 DB 的幽灵会话：返回 200 + staleRemoved: true 并从目录摘除
    const archRes = await invokeHttp(handler, {
      method: 'POST',
      url: '/api/conversations/update',
      token: 'tok-stale-test',
      body: { conversationId: 'conv-ghost-arch', archived: true, clientId: 'client-stale-1' }
    });
    assert.equal(archRes.statusCode, 200);
    assert.equal(archRes.body?.ok, true);
    assert.equal(archRes.body?.staleRemoved, true);
    assert.equal(archRes.body?.snapshot?.conversations?.some((c) => c.id === 'conv-ghost-arch'), false);
    assert.equal(catStore.listConversations({ ...catOpts, limit: 0 }).conversations.some((c) => c.id === 'conv-ghost-arch'), false);

    // 2) 重命名已移出 DB 的幽灵会话：返回 404 + staleRemoved: true 并清理目录
    const renRes = await invokeHttp(handler, {
      method: 'POST',
      url: '/api/conversations/update',
      token: 'tok-stale-test',
      body: { conversationId: 'conv-ghost-ren', title: 'Renamed', clientId: 'client-stale-1' }
    });
    assert.equal(renRes.statusCode, 404);
    assert.equal(renRes.body?.ok, false);
    assert.equal(renRes.body?.notFound, true);
    assert.equal(renRes.body?.staleRemoved, true);
    assert.equal(catStore.listConversations({ ...catOpts, limit: 0 }).conversations.some((c) => c.id === 'conv-ghost-ren'), false);

    // 3) 永久删除已移出 DB 的幽灵会话：幂等返回 200 + staleRemoved: true 并清理目录
    const delRes = await invokeHttp(handler, {
      method: 'POST',
      url: '/api/conversations/delete',
      token: 'tok-stale-test',
      body: { conversationId: 'conv-ghost-del', confirm: true, clientId: 'client-stale-1' }
    });
    assert.equal(delRes.statusCode, 200);
    assert.equal(delRes.body?.ok, true);
    assert.equal(delRes.body?.deleted, true);
    assert.equal(delRes.body?.staleRemoved, true);
    assert.equal(catStore.listConversations({ ...catOpts, limit: 0 }).conversations.some((c) => c.id === 'conv-ghost-del'), false);

    // 4) 临时 500 错误：必须返回 502 且绝不误删目录中的正常会话
    const errRes = await invokeHttp(handler, {
      method: 'POST',
      url: '/api/conversations/update',
      token: 'tok-stale-test',
      body: { conversationId: 'conv-err-500', archived: true, clientId: 'client-stale-1' }
    });
    assert.equal(errRes.statusCode, 502);
    assert.equal(catStore.listConversations({ ...catOpts, limit: 0 }).conversations.some((c) => c.id === 'conv-err-500'), true);

    // 5) switch-conversation 切到已移出 DB 的会话：自动摘除幽灵并返回 conversationMissing + staleRemoved
    const swRes = await invokeHttp(handler, {
      method: 'POST',
      url: '/api/action',
      token: 'tok-stale-test',
      body: { action: 'switch-conversation', id: 'conv-ghost-open', isolated: true, clientId: 'client-stale-1' }
    });
    assert.equal(swRes.statusCode, 200);
    assert.equal(swRes.body?.snapshot?.conversationMissing, true);
    assert.equal(swRes.body?.snapshot?.staleRemoved, true);
    assert.equal(swRes.body?.snapshot?.conversations?.some((c) => c.id === 'conv-ghost-open'), false);
    assert.equal(catStore.listConversations({ ...catOpts, limit: 0 }).conversations.some((c) => c.id === 'conv-ghost-open'), false);

    // 6) GET /api/snapshot 旧版模糊 isolatedError 文案：服务端通过 GetConversation 二次核验 404 并自愈清理
    const legRes = await invokeHttp(handler, {
      method: 'GET',
      url: '/api/snapshot?conversationId=conv-ghost-legacy&clientId=client-stale-1',
      token: 'tok-stale-test'
    });
    assert.equal(legRes.statusCode, 200);
    assert.equal(legRes.body?.conversationMissing, true);
    assert.equal(legRes.body?.staleRemoved, true);
    assert.equal(legRes.body?.conversations?.some((c) => c.id === 'conv-ghost-legacy'), false);
    assert.equal(catStore.listConversations({ ...catOpts, limit: 0 }).conversations.some((c) => c.id === 'conv-ghost-legacy'), false);

    // 7) follow-desktop（同步按钮）必须穿透目录缓存触发对账
    fetchOptsLog.length = 0;
    const syncRes = await invokeHttp(handler, {
      method: 'POST',
      url: '/api/action',
      token: 'tok-stale-test',
      body: { action: 'switch-conversation', id: 'follow-desktop', clientId: 'client-stale-1' }
    });
    assert.equal(syncRes.statusCode, 200);
    assert.equal(
      fetchOptsLog.some((o) => o && o.clientId === 'client-stale-1' && o.bypassCatalogCache === true),
      true,
      'follow-desktop 同步应传入 bypassCatalogCache: true 触发目录对账'
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('http-server 冷会话保护: GetConversation 确认存在的冷会话即使不在快照与 GetAllCascadeTrajectories 也不得误判 missing 或清空选中', async () => {
  const tmpDir = makeTempDir('ag-http-cold-keep-');
  try {
    const oldTs = Date.now() - 25 * 24 * 60 * 60 * 1000;
    fs.writeFileSync(path.join(tmpDir, 'remote-session-catalog.json'), JSON.stringify({
      version: 1,
      updatedAt: oldTs,
      projectOrderInitialized: true,
      projectOrder: ['proj-a'],
      projectNames: { 'proj-a': 'Project A' },
      conversations: [
        { id: 'conv-hot-1', title: 'Hot Chat', projectId: 'proj-a', projectName: 'Project A', archived: false, updatedAt: Date.now() - 1000, status: 'idle', stepCount: 5 },
        { id: 'conv-cold-exists', title: 'Cold Existing Chat', projectId: 'proj-a', projectName: 'Project A', archived: false, updatedAt: oldTs, status: 'idle', stepCount: 80 }
      ]
    }), 'utf8');

    const catStore = createSessionCatalogStore();
    const catOpts = { stateDir: tmpDir, configDir: tmpDir };
    const requestedConvIds = [];
    let allTrajCalls = 0;

    const handler = createRemoteHttpHandler({
      enabled: true,
      port: 18996,
      token: 'tok-cold-keep',
      enabledChannels: { lan: true, tailscale: false, bonjour: false, tunnel: false }
    }, {
      catalogStore: catStore,
      catalogOptions: catOpts,
      fetchSnapshot: async (_tid, opts) => {
        const cid = String(opts?.conversationId || '').trim();
        if (opts?.clientId === 'client-cold-1') {
          requestedConvIds.push(cid);
        }
        // 模拟 convLimit 分页截断：conversations 中仅包含 conv-hot-1，不含 conv-cold-exists
        const hotOnlyList = [
          { id: 'conv-hot-1', title: 'Hot Chat', projectId: 'proj-a', projectName: 'Project A', status: 'idle', updatedAt: Date.now() - 1000 }
        ];
        if (cid === 'conv-cold-exists') {
          return {
            ok: true,
            sessionId: 'conv-cold-exists',
            activeConversationId: 'conv-cold-exists',
            isolated: true,
            isolatedError: true,
            isolationWarning: '未取得目标会话历史',
            messages: [],
            conversations: hotOnlyList,
            projects: [{ id: 'proj-a', name: 'Project A', conversationCount: 2, unreadCount: 0, isEmpty: false }],
            totalConversations: 2
          };
        }
        return {
          ok: true,
          sessionId: 'conv-hot-1',
          activeConversationId: 'conv-hot-1',
          messages: [],
          conversations: hotOnlyList,
          projects: [{ id: 'proj-a', name: 'Project A', conversationCount: 2, unreadCount: 0, isEmpty: false }],
          totalConversations: 2
        };
      },
      callLanguageServer: async (method, body) => {
        if (method === 'product.v1.ConversationService/GetConversation' && body?.conversationId === 'conv-cold-exists') {
          return { id: 'conv-cold-exists', annotations: { title: 'Cold Existing Chat' } };
        }
        if (method === 'GetAllCascadeTrajectories') {
          allTrajCalls += 1;
          // 模拟冷会话不在 GetAllCascadeTrajectories 中
          return { trajectorySummaries: { 'conv-hot-1': { status: 'CASCADE_RUN_STATUS_IDLE', stepCount: 5 } } };
        }
        return {};
      }
    });

    // 1) switch-conversation 切到已确认存在的冷会话：不得设 conversationMissing，不得清目录或清 session.conversationId
    const swRes = await invokeHttp(handler, {
      method: 'POST',
      url: '/api/action',
      token: 'tok-cold-keep',
      body: { action: 'switch-conversation', id: 'conv-cold-exists', isolated: true, clientId: 'client-cold-1' }
    });
    assert.equal(swRes.statusCode, 200);
    assert.equal(swRes.body?.snapshot?.isolatedError, true);
    assert.notEqual(swRes.body?.snapshot?.conversationMissing, true, 'GetConversation 确认存在的冷会话不得误判 conversationMissing');
    assert.notEqual(swRes.body?.snapshot?.staleRemoved, true, '确认存在的冷会话不得标记 staleRemoved');
    assert.equal(allTrajCalls, 0, 'GetConversation 已确认存在时不得再回退到 GetAllCascadeTrajectories 误判缺失');
    assert.equal(
      catStore.listConversations({ ...catOpts, limit: 0 }).conversations.some((c) => c.id === 'conv-cold-exists'),
      true,
      '确认存在的冷会话必须保留在本地目录中'
    );

    // 2) 后续不带 conversationId 的 GET /api/snapshot：验证服务端 session.conversationId 未被清空，仍指向 conv-cold-exists
    requestedConvIds.length = 0;
    const pollRes = await invokeHttp(handler, {
      method: 'GET',
      url: '/api/snapshot?clientId=client-cold-1',
      token: 'tok-cold-keep'
    });
    assert.equal(pollRes.statusCode, 200);
    assert.equal(requestedConvIds[0], 'conv-cold-exists', '服务端 session.conversationId 必须保持选中该冷会话');
    assert.notEqual(pollRes.body?.conversationMissing, true, 'GET /api/snapshot 对已确认存在的冷会话也不得误判 conversationMissing');
    assert.equal(allTrajCalls, 0, 'GET /api/snapshot 也不得回退到 GetAllCascadeTrajectories 误判缺失');
    assert.equal(
      catStore.listConversations({ ...catOpts, limit: 0 }).conversations.some((c) => c.id === 'conv-cold-exists'),
      true
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('overlay 与前端 UI 契约: 保留 404 语义、错误态卡片非空白提示、staleRemoved 不污染归档箱', () => {
  const overlaySrc = fs.readFileSync(path.join(__dirname, '..', 'ag-enhancer-overlay.js'), 'utf8');
  const fnMatch = overlaySrc.match(/function isIsolatedRpcNotFoundError\(err\)\s*\{[\s\S]*?\n  \}/);
  assert.ok(fnMatch, 'ag-enhancer-overlay.js 必须定义 isIsolatedRpcNotFoundError');
  const isNotFound = vm.runInNewContext(`(${fnMatch[0]})`);
  assert.equal(isNotFound(new Error('HTTP 404: {"code":"not_found","message":"not_found: trajectory not found"}')), true);
  assert.equal(isNotFound(new Error('HTTP 404: 404 page not found')), false);
  assert.equal(isNotFound(new Error('HTTP 501: {"code":"unimplemented"}')), false);
  assert.equal(isNotFound(new Error('Request timed out')), false);
  assert.ok(overlaySrc.includes('cascadeNotFound: true'), 'overlay 应透传 cascadeNotFound');

  const html = buildMobileAppHtml();
  assert.ok(html.includes('该对话本地记录已移出或不存在'), '前端错误态文案应包含本地记录已移出提示');
  assert.ok(html.includes('暂时无法读取该对话历史'), '前端 isolatedError 应渲染独立错误态而非暂无对话消息');
  assert.ok(html.includes('empty-retry-snap-btn'), '前端瞬时读取失败应提供重试按钮');
  assert.ok(html.includes('data.staleRemoved'), '归档/删除交互应区分 staleRemoved 避免污染归档箱缓存');
});

test('sidebar-organization: pruneConversationIdsFromFolders 零写入快路径、保留空文件夹并同步清理 titleCache 与备份', () => {
  const tmpDir = makeTempDir('ag-folder-prune-unit-');
  try {
    // 1) 无文件夹文件时零写入
    const emptyRes = pruneConversationIdsFromFolders(['conv-dead-1'], { stateDir: tmpDir });
    assert.equal(emptyRes.changed, false);
    assert.equal(fs.existsSync(getConversationFoldersPath(tmpDir)), false, '原文件不存在时不得创建新文件');

    // 2) 初始化 2 个文件夹 + titleCache
    saveConversationFolders({
      folders: [
        { id: 'fld_a', name: 'Folder A', collapsed: false, conversationIds: ['conv-alive-1', 'conv-dead-1'] },
        { id: 'fld_b', name: 'Folder B', collapsed: true, conversationIds: ['conv-dead-2'] }
      ],
      titleCache: {
        'conv-alive-1': 'Alive Chat',
        'conv-dead-1': 'Dead Chat 1',
        'conv-dead-2': 'Dead Chat 2',
        'conv-dead-3': 'Orphan Title'
      }
    }, { stateDir: tmpDir });

    const beforeData = readConversationFolders(tmpDir);
    const beforeStat = fs.statSync(getConversationFoldersPath(tmpDir));

    // 3) 传入无关 ID：零写入快路径，不刷新 updatedAt
    const noopRes = pruneConversationIdsFromFolders(['conv-unrelated'], { stateDir: tmpDir });
    assert.equal(noopRes.changed, false);
    assert.equal(noopRes.removedFromFolders, 0);
    assert.equal(noopRes.removedFromTitleCache, 0);
    assert.equal(readConversationFolders(tmpDir).updatedAt, beforeData.updatedAt);
    assert.equal(fs.statSync(getConversationFoldersPath(tmpDir)).mtimeMs, beforeStat.mtimeMs);

    // 4) 清理确认失效 ID：移除 conversationIds 与 titleCache，保留变空的 Folder B 且写出 .bak.json
    const prunedRes = pruneConversationIdsFromFolders(['conv-dead-1', 'conv-dead-2', 'conv-dead-3'], { stateDir: tmpDir });
    assert.equal(prunedRes.changed, true);
    assert.equal(prunedRes.removedFromFolders, 2);
    assert.equal(prunedRes.removedFromTitleCache, 3);

    const after = readConversationFolders(tmpDir);
    assert.equal(after.folders.length, 2, '不得删除用户创建的文件夹本身');
    assert.deepEqual(after.folders.find((f) => f.id === 'fld_a')?.conversationIds, ['conv-alive-1']);
    assert.deepEqual(after.folders.find((f) => f.id === 'fld_b')?.conversationIds, [], '空文件夹应保留为空数组');
    assert.deepEqual(after.titleCache, { 'conv-alive-1': 'Alive Chat' });
    assert.equal(fs.existsSync(getConversationFoldersBackupPath(tmpDir)), true, '更新前应保留 .bak.json 备份');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('catalog 对账与移除联动清理 conversation-folders.json：含仅残留于文件夹的失效 ID、冷会话零唤醒与临时错误防误删', async () => {
  const tmpDir = makeTempDir('ag-folder-reconcile-');
  try {
    const oldTs = Date.now() - 10 * 60 * 1000;
    const catFile = path.join(tmpDir, 'remote-session-catalog.json');
    fs.writeFileSync(catFile, JSON.stringify({
      version: 1,
      items: [
        { id: 'conv-live-1', title: 'Live Chat', projectId: 'proj-a', status: 'idle', archived: false, updatedAt: oldTs },
        { id: 'conv-ghost-both', title: 'Ghost In Both', projectId: 'proj-a', status: 'idle', archived: false, updatedAt: oldTs }
      ]
    }, null, 2));

    // conv-ghost-folder-only 已不在 catalog 中，但仍残留在 conversation-folders.json；
    // conv-cold-valid / conv-transient-err 均需受保护不得误删
    saveConversationFolders({
      folders: [
        {
          id: 'fld_main',
          name: 'Work Folder',
          collapsed: false,
          conversationIds: ['conv-live-1', 'conv-ghost-both', 'conv-ghost-folder-only', 'conv-cold-valid', 'conv-transient-err']
        }
      ],
      titleCache: {
        'conv-live-1': 'Live Chat',
        'conv-ghost-both': 'Ghost In Both',
        'conv-ghost-folder-only': 'Ghost Folder Only',
        'conv-cold-valid': 'Cold Valid',
        'conv-transient-err': 'Transient Error'
      }
    }, { stateDir: tmpDir });

    const domain = createCatalogDomain();
    const store = domain.createSessionCatalogStore();
    const calledMethods = [];
    const getConvCalls = [];

    const mockApi = {
      async call(method, body) {
        calledMethods.push(method);
        if (method === 'GetAllCascadeTrajectories') {
          return {
            trajectorySummaries: {
              'conv-live-1': { status: 'CASCADE_RUN_STATUS_IDLE', stepCount: 3, annotations: { title: 'Live Chat' } }
            }
          };
        }
        if (method === 'product.v1.ConversationService/ListConversations') {
          return {
            conversations: [
              { id: 'conv-live-1', annotations: { title: 'Live Chat', archived: false } }
            ],
            nextPageToken: ''
          };
        }
        if (method === 'product.v1.ConversationService/GetConversation') {
          const cid = String(body?.conversationId || '');
          getConvCalls.push(cid);
          if (cid === 'conv-ghost-both' || cid === 'conv-ghost-folder-only') {
            throw new Error('HTTP 404: {"code":"not_found","message":"conversation not found"}');
          }
          if (cid === 'conv-cold-valid') {
            return { id: 'conv-cold-valid', annotations: { title: 'Cold Valid' } };
          }
          if (cid === 'conv-transient-err') {
            throw new Error('HTTP 503: temporary upstream failure');
          }
        }
        return {};
      }
    };

    await store.enrichSnapshot({
      ok: true,
      sessionId: 'conv-live-1',
      conversations: [],
      projects: [{ id: 'proj-a', name: 'proj-a', path: '/Users/demo/proj-a' }]
    }, {
      dataDir: tmpDir,
      stateDir: tmpDir,
      bypassCatalogCache: true,
      reconcileGraceMs: 0,
      reconcileListTtlMs: 0,
      localApiConnect: () => mockApi
    });

    assert.equal(calledMethods.includes('GetCascadeTrajectory'), false, '对账严禁调用 GetCascadeTrajectory 唤醒冷会话');
    assert.ok(getConvCalls.includes('conv-ghost-both'));
    assert.ok(getConvCalls.includes('conv-ghost-folder-only'));
    assert.ok(getConvCalls.includes('conv-cold-valid'));
    assert.ok(getConvCalls.includes('conv-transient-err'));

    const foldersAfter = readConversationFolders(tmpDir);
    assert.deepEqual(
      foldersAfter.folders[0].conversationIds,
      ['conv-live-1', 'conv-cold-valid', 'conv-transient-err'],
      '仅应清理 GetConversation 显式确认 not_found 的失效 ID，冷会话与临时报错条目必须保留'
    );
    assert.equal(foldersAfter.titleCache['conv-ghost-both'], undefined);
    assert.equal(foldersAfter.titleCache['conv-ghost-folder-only'], undefined);
    assert.equal(foldersAfter.titleCache['conv-cold-valid'], 'Cold Valid');
    assert.equal(foldersAfter.titleCache['conv-transient-err'], 'Transient Error');

    // 验证 removeConversationFromCatalog 同步清理文件夹（含已不在目录中的条目）
    const rmRes = store.removeConversationFromCatalog('conv-transient-err', { dataDir: tmpDir, stateDir: tmpDir });
    assert.equal(rmRes.ok, true);
    assert.equal(rmRes.folderPruned, true);
    assert.deepEqual(readConversationFolders(tmpDir).folders[0].conversationIds, ['conv-live-1', 'conv-cold-valid']);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('http-server: 删除或 404 自愈同步清理 conversation-folders.json 并在返回快照中立即生效', async () => {
  const tmpDir = makeTempDir('ag-http-folder-prune-');
  try {
    const catStore = createSessionCatalogStore();
    const catOpts = { dataDir: tmpDir, stateDir: tmpDir };
    const catFile = path.join(tmpDir, 'remote-session-catalog.json');
    fs.writeFileSync(catFile, JSON.stringify({
      version: 1,
      items: [
        { id: 'conv-keep-1', title: 'Keep Chat', projectId: 'proj-a', status: 'idle', archived: false, updatedAt: Date.now() },
        { id: 'conv-del-1', title: 'Delete Chat', projectId: 'proj-a', status: 'idle', archived: false, updatedAt: Date.now() - 1000 },
        { id: 'conv-404-1', title: 'Missing Chat', projectId: 'proj-a', status: 'idle', archived: false, updatedAt: Date.now() - 2000 }
      ]
    }, null, 2));

    saveConversationFolders({
      folders: [
        { id: 'fld_1', name: 'Pinned', collapsed: false, conversationIds: ['conv-keep-1', 'conv-del-1', 'conv-404-1'] }
      ],
      titleCache: {
        'conv-keep-1': 'Keep Chat',
        'conv-del-1': 'Delete Chat',
        'conv-404-1': 'Missing Chat'
      }
    }, { stateDir: tmpDir });

    const handler = createRemoteHttpHandler({ token: 'tok-folder-http', configDir: tmpDir }, {
      configDir: tmpDir,
      stateDir: tmpDir,
      catalogStore: catStore,
      catalogOptions: catOpts,
      getRemoteSettings: () => ({ uiPreferences: { enableConversationFolders: true } }),
      fetchSnapshot: async () => ({
        ok: true,
        sessionId: 'conv-keep-1',
        activeConversationId: 'conv-keep-1',
        conversations: catStore.listConversations({ ...catOpts, limit: 0 }).conversations,
        projects: [{ id: 'proj-a', name: 'proj-a', path: '/Users/demo/proj-a' }]
      }),
      callLanguageServer: async (method, body) => {
        if (method === 'product.v1.ConversationService/DeleteConversation' && body?.conversationId === 'conv-del-1') {
          return {};
        }
        if (method === 'product.v1.ConversationService/UpdateConversation' && body?.conversationId === 'conv-404-1') {
          throw new Error('HTTP 404: {"code":"not_found","message":"not_found: conversation missing"}');
        }
        return {};
      }
    });

    // 1) 删除 conv-del-1 → 文件夹同步清理，且返回快照 conversationFoldersData 立即不含 conv-del-1
    const delRes = await invokeHttp(handler, {
      method: 'POST',
      url: '/api/conversations/delete',
      token: 'tok-folder-http',
      body: { conversationId: 'conv-del-1', confirm: true }
    });
    assert.equal(delRes.statusCode, 200);
    assert.equal(delRes.body?.ok, true);
    assert.deepEqual(delRes.body?.snapshot?.conversationFoldersData?.folders?.[0]?.conversationIds, ['conv-keep-1', 'conv-404-1']);
    assert.deepEqual(readConversationFolders(tmpDir).folders[0].conversationIds, ['conv-keep-1', 'conv-404-1']);

    // 2) 归档 conv-404-1 遇 not_found 自愈 → 文件夹同步清理，且返回快照立即不含 conv-404-1
    const archRes = await invokeHttp(handler, {
      method: 'POST',
      url: '/api/conversations/update',
      token: 'tok-folder-http',
      body: { conversationId: 'conv-404-1', archived: true }
    });
    assert.equal(archRes.statusCode, 200);
    assert.equal(archRes.body?.staleRemoved, true);
    assert.deepEqual(archRes.body?.snapshot?.conversationFoldersData?.folders?.[0]?.conversationIds, ['conv-keep-1']);
    assert.deepEqual(readConversationFolders(tmpDir).folders[0].conversationIds, ['conv-keep-1']);
    assert.deepEqual(readConversationFolders(tmpDir).titleCache, { 'conv-keep-1': 'Keep Chat' });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
