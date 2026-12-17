'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  createConversationHistoryManager,
  createSessionCatalogStore,
  createRemoteHttpHandler
} = require('../mobile-remote');
const { createSettingsDomain } = require('../src/remote/server/settings');
const { createConfigSecurityDomain } = require('../src/remote/server/config-security');
const { createCatalogDomain } = require('../src/remote/server/catalog');
const { createTrajectoryHistoryDomain } = require('../src/remote/server/trajectory-history');
const { createCdpBridgeDomain } = require('../src/remote/server/cdp-bridge');
const {
  collectTokenHistoryAsync,
  getCollectorCacheStats
} = require('../meter-collector');
const { getSearchCacheStats } = require('../meter-search');

function makeTempDir(prefix = 'ag-phase1-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function invokeHttpGet(handler, reqPath, token) {
  return new Promise((resolve) => {
    const chunks = [];
    let statusCode = 200;
    const req = {
      method: 'GET',
      url: reqPath,
      headers: {
        host: '127.0.0.1:18992',
        'x-ag-remote-token': token
      },
      socket: { remoteAddress: '127.0.0.1' },
      on(ev, cb) {
        if (ev === 'end') cb();
      },
      destroy() {}
    };
    const res = {
      setHeader() {},
      getHeader() { return undefined; },
      writeHead(code) { statusCode = code; },
      end(chunk) {
        if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
        const raw = Buffer.concat(chunks).toString('utf8');
        let body = null;
        try { body = JSON.parse(raw); } catch { body = raw; }
        resolve({ statusCode, body });
      }
    };
    handler(req, res);
  });
}

test('Phase 1 (trajectory-history): 6 会话 / 字节预算 LRU、联动淘汰与 HTML 不回写缓存', async () => {
  const hm = createConversationHistoryManager();
  assert.equal(hm.getCacheStats().maxEntries, 6);

  const makeMockApi = (textSize = 40) => async () => ({
    call: async (method) => {
      if (method === 'GetCascadeTrajectory') {
        return {
          numTotalSteps: 2,
          trajectory: {
            trajectoryId: 'traj-1',
            steps: [
              {
                type: 'CORTEX_STEP_TYPE_USER_INPUT',
                userInput: {
                  userResponse: 'Hello ' + 'u'.repeat(textSize),
                  userConfig: { model: 'demo-model' }
                }
              },
              {
                type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE',
                plannerResponse: {
                  response: '**Reply** ' + 'a'.repeat(textSize)
                }
              }
            ]
          }
        };
      }
      return {};
    }
  });

  for (let i = 1; i <= 10; i++) {
    const sid = `conv-lru-${i}`;
    hm.setPromptOverride(sid, [{ title: `Q${i}`, options: [{ label: 'Ok' }] }], `IDLE|2|t${i}`);
    await hm.enrichMessages(
      { ok: true, sessionId: sid, busy: false, messages: [], _activeTrajSig: `CASCADE_RUN_STATUS_IDLE|2|t${i}` },
      { msgLimit: 30, localApiConnect: makeMockApi(40) }
    );
  }

  const stats = hm.getCacheStats();
  assert.equal(stats.entries, 6, '活跃轨迹缓存条目上限应严格限制为 6');
  assert.ok(stats.lastUserConfigEntries <= 6, 'lastUserConfigMap 应随 LRU 同步淘汰');
  assert.ok(stats.promptOverrideEntries <= 6, 'promptOverrideCache 应随 evictSession 同步淘汰');
  assert.equal(hm.getCachedUserConfig('conv-lru-1'), null, '最早淘汰会话的 userConfig 必须被联动清除');
  assert.ok(hm.getCachedUserConfig('conv-lru-10'), '最近活跃会话的 userConfig 应保留');

  // 字节预算约束淘汰
  const hmBytes = createConversationHistoryManager({ maxCacheEntries: 6, maxCacheBytes: 96 * 1024 });
  for (let i = 1; i <= 4; i++) {
    await hmBytes.enrichMessages(
      { ok: true, sessionId: `conv-big-${i}`, busy: false, messages: [], _activeTrajSig: `CASCADE_RUN_STATUS_IDLE|2|b${i}` },
      { msgLimit: 30, localApiConnect: makeMockApi(16000) }
    );
  }
  const byteStats = hmBytes.getCacheStats();
  assert.ok(byteStats.entries <= 2, `字节预算 96KB 下应主动淘汰旧会话，实际 entries=${byteStats.entries}`);
  assert.ok(byteStats.approxBytes <= 96 * 1024, `总字节应控制在预算内，实际 approxBytes=${byteStats.approxBytes}`);

  // ensureMessagesHtmlRendered 绝不原地污染缓存对象
  const settingsDom = createSettingsDomain();
  const cfgSecDom = createConfigSecurityDomain(settingsDom);
  const cdpDom = createCdpBridgeDomain();
  const catDom = createCatalogDomain({ getHistoryDeps: () => ({}) });
  const histDom = createTrajectoryHistoryDomain({ catalog: catDom, configSecurity: cfgSecDom, cdpBridge: cdpDom });
  const cachedSource = [
    { id: 'msg-1', role: 'assistant', text: '**bold** text', html: null }
  ];
  const rendered = histDom.ensureMessagesHtmlRendered(cachedSource, cachedSource);
  assert.equal(cachedSource[0].html, null, '原始缓存消息对象不得被回写 html');
  assert.ok(String(rendered[0].html || '').includes('<strong>bold</strong>'), '返回对象应包含渲染后的 HTML');
});

test('Phase 1 (trajectory-history): >=300 步长会话首屏只拉尾部 260 步并支持向上翻页按需加载', async () => {
  const hm = createConversationHistoryManager();
  const totalSteps = 1000;
  const allSteps = [];
  for (let i = 0; i < totalSteps; i++) {
    allSteps.push(
      i % 2 === 0
        ? { type: 'CORTEX_STEP_TYPE_USER_INPUT', userInput: { userResponse: `Turn ${i}` } }
        : { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', plannerResponse: { response: `Reply ${i}` } }
    );
  }

  let fullCalls = 0;
  const stepOffsets = [];
  const mockConnect = async () => ({
    call: async (method, params) => {
      if (method === 'GetCascadeTrajectory') {
        fullCalls += 1;
        return { numTotalSteps: allSteps.length, trajectory: { steps: allSteps } };
      }
      if (method === 'GetCascadeTrajectorySteps') {
        const off = Number(params?.stepOffset || 0);
        stepOffsets.push(off);
        return { steps: allSteps.slice(off, off + 300) };
      }
      return {};
    }
  });

  const snap = await hm.enrichMessages(
    { ok: true, sessionId: 'conv-tail-win', busy: false, messages: [], _activeTrajSig: 'CASCADE_RUN_STATUS_IDLE|1000|t1' },
    { msgLimit: 30, enableTailWindow: true, localApiConnect: mockConnect }
  );

  assert.equal(fullCalls, 0, '长会话首屏尾窗加载严禁调用全量 GetCascadeTrajectory');
  assert.equal(stepOffsets[0], 740, '1000 步会话首屏应从 stepOffset=740 (1000-260) 开始拉取');
  assert.equal(snap.hasEarlierMessages, true, '尾部窗口截断时 hasEarlierMessages 必须为 true');
  assert.equal(snap.messages.length, 30);

  const pagePrev = await hm.getMessagesPage({
    sessionId: 'conv-tail-win',
    before: 0,
    limit: 30,
    localApiConnect: mockConnect
  });
  assert.equal(fullCalls, 0, '向上翻页加载更早窗口仍不得调用全量 GetCascadeTrajectory');
  assert.equal(pagePrev.ok, true);
  assert.ok(pagePrev.messages.length > 0, '跨过已加载窗口边界时应按需拉取并返回更早消息');
  assert.equal(pagePrev.hasEarlier, true, '前面仍有未加载步数时 hasEarlier 必须为 true');
  assert.ok(stepOffsets.includes(480), '向上翻页应请求前一个 260 步窗口 stepOffset=480');
});

test('Phase 1 (catalog): 5 分钟冷会话零唤醒、IDLE 批上限 4 且失败禁止回退全量 GetCascadeTrajectory', async () => {
  const tmpDir = makeTempDir('ag-phase1-cat-');
  try {
    const store = createSessionCatalogStore();
    const t0 = Date.parse('2026-12-10T12:00:00.000Z');
    const probedStepCids = [];
    let fullTrajCalls = 0;

    const mockApi = {
      call: async (method, params) => {
        if (method === 'ListProjects') return { projectIds: ['proj-a'] };
        if (method === 'GetAllCascadeTrajectories') {
          const summaries = {};
          for (let i = 1; i <= 6; i++) {
            summaries[`conv-warm-${i}`] = {
              trajectoryId: `traj-w-${i}`,
              status: 'CASCADE_RUN_STATUS_IDLE',
              stepCount: 20,
              lastModifiedTime: new Date(t0 - i * 30 * 1000).toISOString(),
              annotations: { title: `Warm ${i}` },
              trajectoryMetadata: { projectId: 'proj-a', workspaceUris: ['file:///Users/demo/proj-a'] }
            };
          }
          for (let i = 1; i <= 4; i++) {
            summaries[`conv-cold-${i}`] = {
              trajectoryId: `traj-c-${i}`,
              status: 'CASCADE_RUN_STATUS_IDLE',
              stepCount: 25,
              lastModifiedTime: new Date(t0 - (10 + i) * 60 * 1000).toISOString(),
              annotations: { title: `Cold ${i}` },
              trajectoryMetadata: { projectId: 'proj-a', workspaceUris: ['file:///Users/demo/proj-a'] }
            };
          }
          return { trajectorySummaries: summaries };
        }
        if (method === 'GetCascadeTrajectorySteps') {
          probedStepCids.push(params.cascadeId);
          // 模拟步骤探测失败，验证绝不回退 GetCascadeTrajectory
          throw new Error('simulated steps rpc failure');
        }
        if (method === 'GetCascadeTrajectory') {
          fullTrajCalls += 1;
          return {};
        }
        return {};
      }
    };

    const baseSnap = { ok: true, sessionId: 'other-conv', busy: false, conversations: [] };
    await store.enrichSnapshot(baseSnap, {
      stateDir: tmpDir,
      configDir: tmpDir,
      localApiConnect: () => mockApi,
      bypassCatalogCache: true,
      nowMs: t0
    });

    assert.equal(fullTrajCalls, 0, 'stepCount > 0 探测失败时严禁回退调用全量 GetCascadeTrajectory');
    assert.ok(probedStepCids.length <= 4, `单轮 IDLE 探测数不得超过 4，实际=${probedStepCids.length}`);
    assert.equal(
      probedStepCids.some((id) => id.startsWith('conv-cold-')),
      false,
      '超过 5 分钟的冷 IDLE 会话绝对不能被尾步探针唤醒'
    );

    const beforeSecondCount = probedStepCids.length;
    await store.enrichSnapshot(baseSnap, {
      stateDir: tmpDir,
      configDir: tmpDir,
      localApiConnect: () => mockApi,
      bypassCatalogCache: true,
      nowMs: t0 + 10000
    });
    // 第二轮仍应跳过之前进 60s 负缓存的 warm 会话，只覆盖剩余未探测的 2 个 warm 会话
    const newlyProbed = probedStepCids.slice(beforeSecondCount);
    assert.ok(newlyProbed.length <= 2, `失败进 60s 负缓存后不应重复探测失败会话，实际=${newlyProbed.length}`);
    assert.equal(fullTrajCalls, 0);
    const catStats = store.getCacheStats();
    assert.ok(catStats.waitingProbeCacheSize >= 4, '应记录负缓存命中条目');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Phase 1 (http-server): 通知摘要 2h 冷门禁、5 分钟用量 TTL 与 /api/debug/memory', async () => {
  const now = Date.now();
  const lsCalls = [];
  let usageCalls = 0;

  const handler = createRemoteHttpHandler({
    enabled: true,
    port: 18992,
    token: 'tok-phase1-http',
    enabledChannels: { lan: true, tailscale: false, bonjour: false, tunnel: false }
  }, {
    fetchSnapshot: async () => ({
      ok: true,
      sessionId: 'conv-active',
      activeConversationId: 'conv-active',
      busy: false,
      messages: [],
      conversations: [
        { id: 'conv-active', title: 'Active', status: 'idle', stepCount: 4, updatedAt: now - 5000 },
        { id: 'conv-cold-unread', title: 'Old Unread', status: 'idle', completedUnread: true, stepCount: 18, updatedAt: now - 3 * 60 * 60 * 1000 },
        { id: 'conv-recent-unread', title: 'Recent Unread', status: 'idle', completedUnread: true, stepCount: 20, updatedAt: now - 10 * 60 * 1000 }
      ]
    }),
    getUsageData: async () => {
      usageCalls += 1;
      return { requests: [], summary: { totalTokens: 500 }, updatedAt: Date.now() };
    },
    callLanguageServer: async (method, body) => {
      lsCalls.push({ method, cascadeId: body?.cascadeId });
      // 返回空步骤以验证不会回退全量 GetCascadeTrajectory
      return { steps: [] };
    }
  });

  try {
    const s1 = await invokeHttpGet(handler, '/api/snapshot', 'tok-phase1-http');
    assert.equal(s1.statusCode, 200);
    assert.equal(s1.body.ok, true);

    const s2 = await invokeHttpGet(handler, '/api/snapshot', 'tok-phase1-http');
    assert.equal(s2.statusCode, 200);
    assert.equal(usageCalls, 1, '5 分钟用量 TTL 内多次 /api/snapshot 不应重复触发 getUsageData');

    assert.equal(
      lsCalls.some((c) => c.cascadeId === 'conv-cold-unread'),
      false,
      '超过 2 小时的冷未读会话不得触发通知摘要反查'
    );
    assert.equal(
      lsCalls.some((c) => c.cascadeId === 'conv-recent-unread' && c.method === 'GetCascadeTrajectorySteps'),
      true,
      '2 小时内的近期未读会话应正常抓取尾步摘要'
    );
    assert.equal(
      lsCalls.some((c) => c.method === 'GetCascadeTrajectory'),
      false,
      '通知摘要抓取失败不得回退全量 GetCascadeTrajectory'
    );

    const memRes = await invokeHttpGet(handler, '/api/debug/memory', 'tok-phase1-http');
    assert.equal(memRes.statusCode, 200);
    assert.equal(memRes.body.ok, true);
    assert.ok(memRes.body.memory.rssMB > 0);
    assert.ok(memRes.body.caches.history);
    assert.ok(memRes.body.caches.catalog);
    assert.ok(memRes.body.caches.collector);
    assert.ok(memRes.body.caches.search);
    assert.ok(memRes.body.caches.http);
    assert.equal(typeof getSearchCacheStats().maxBytes, 'number');
  } finally {
    handler.stopPushWatcher();
    handler.stopLockWaitQueueWatcher();
  }
});

test('Phase 1 (meter-collector): >24h 冷 transcript 走摘要缓存且热文件 LRU <= 16', async () => {
  const tmpDir = makeTempDir('ag-phase1-col-');
  try {
    const now = Date.now();
    const coldTime = new Date(now - 48 * 60 * 60 * 1000);
    const hotTime = new Date(now - 10 * 60 * 1000);
    const evTs = new Date(now - 2 * 24 * 60 * 60 * 1000).toISOString();

    for (let i = 1; i <= 20; i++) {
      const logDir = path.join(tmpDir, 'brain', `conv-col-${i}`, '.system_generated', 'logs');
      fs.mkdirSync(logDir, { recursive: true });
      const logFile = path.join(logDir, 'transcript.jsonl');
      const lines = [
        JSON.stringify({ type: 'USER_INPUT', created_at: evTs, content: 'demo' }),
        JSON.stringify({
          created_at: evTs,
          cascadeId: `conv-col-${i}`,
          step_index: 1,
          chatModel: {
            modelDisplayName: 'Gemini 4 Neon (Low)',
            usage: { inputTokens: 100, outputTokens: 50, cacheReadTokens: 20 }
          }
        })
      ];
      fs.writeFileSync(logFile, lines.join('\n') + '\n', 'utf8');
      const mtime = i <= 18 ? coldTime : hotTime;
      fs.utimesSync(logFile, mtime, mtime);
    }

    const emptyCliDir = path.join(tmpDir, 'cli-empty');
    const r1 = await collectTokenHistoryAsync({ agDir: tmpDir, agCliDir: emptyCliDir, useWorker: false, force: true });
    const r2 = await collectTokenHistoryAsync({ agDir: tmpDir, agCliDir: emptyCliDir, useWorker: false, force: true });

    const stats = getCollectorCacheStats();
    assert.ok(stats.transcriptFileCacheSize <= 16, `热 transcriptFileCache 上限必须 <= 16，实际=${stats.transcriptFileCacheSize}`);
    assert.ok(stats.coldTranscriptSummarySize >= 18, `冷 transcript 应进入摘要缓存，实际=${stats.coldTranscriptSummarySize}`);
    assert.equal(r1.summary.grandTotalTokens, r2.summary.grandTotalTokens, '冷摘要缓存复算总 token 必须与首次完全一致');
    assert.equal(r1.summary.grandTotalTokens, 20 * 170);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Phase 1 (cdp-bridge): WebSocket 长连接复用池与彻底关闭释放', async () => {
  const cdp = createCdpBridgeDomain();
  let createdCount = 0;
  let closedCount = 0;

  class MockPoolWebSocket {
    constructor() {
      createdCount += 1;
      this.readyState = 0;
      this._listeners = { open: [], message: [], error: [], close: [] };
      queueMicrotask(() => {
        if (this.readyState !== 0) return;
        this.readyState = 1;
        this._emit('open', {});
      });
    }
    addEventListener(type, fn, opts) {
      if (!this._listeners[type]) this._listeners[type] = [];
      this._listeners[type].push({ fn, once: Boolean(opts?.once) });
    }
    _emit(type, arg) {
      const list = (this._listeners[type] || []).slice();
      this._listeners[type] = (this._listeners[type] || []).filter((x) => !x.once);
      for (const item of list) item.fn(arg);
    }
    send(raw) {
      const msg = JSON.parse(String(raw));
      queueMicrotask(() => {
        this._emit('message', {
          data: JSON.stringify({
            id: msg.id,
            result: { result: { value: `ok-${msg.id}` } }
          })
        });
      });
    }
    close() {
      if (this.readyState === 3) return;
      this.readyState = 3;
      closedCount += 1;
    }
  }

  try {
    const wsUrl = 'ws://127.0.0.1:9222/devtools/page/demo-page-1';
    const v1 = await cdp.evalInCdpTarget(wsUrl, '1+1', 1000, { WebSocket: MockPoolWebSocket, usePool: true });
    const v2 = await cdp.evalInCdpTarget(wsUrl, '2+2', 1000, { WebSocket: MockPoolWebSocket, usePool: true });
    const v3 = await cdp.evalInCdpTarget(wsUrl, '3+3', 1000, { WebSocket: MockPoolWebSocket, usePool: true });
    assert.equal(v1, 'ok-1');
    assert.equal(v2, 'ok-2');
    assert.equal(v3, 'ok-3');
    assert.equal(createdCount, 1, '同一 wsUrl 的多次调用应复用同一条 WebSocket 连接');

    const pStats = cdp.getPoolStats();
    assert.equal(pStats.poolSize, 1);
    assert.equal(pStats.totalConnects, 1);
    assert.equal(pStats.totalReusedCalls, 2);
  } finally {
    cdp.closeAllCdpSockets();
  }

  assert.equal(cdp.getPoolStats().poolSize, 0, 'closeAllCdpSockets 后连接池必须归零');
  assert.equal(closedCount, 1, '关闭连接池应实际关闭底层 WebSocket');
});
