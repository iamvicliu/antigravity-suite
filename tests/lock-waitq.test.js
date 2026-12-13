'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');

const {
  normalizeScopeStr,
  scopesOverlap,
  parseProjectLockYaml,
  canAcquireLock,
  buildAutoResumePrompt,
  resolveGitCommonRepoRoot,
  discoverProjectRegistry,
  resolveCanonicalProjectId,
  detectLockConflictInReply,
  readWaitQueueFile,
  writeWaitQueueFileAtomic,
  sanitizeLockWaitQueueConfig,
  compareWaitItemsByTime,
  withProjectWaitqLockSync,
  withProjectWaitqLockAsync,
  acquireReapDirAsync,
  releaseReapDirAsync,
  createLockWaitQueueController
} = require('../lock-waitq');

const {
  createRemoteHttpHandler,
  buildMobileAppHtml
} = require('../mobile-remote');

function makeTempDirs() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-waitq-test-'));
  const locksDir = path.join(root, 'locks');
  const waitqDir = path.join(root, 'waitq');
  fs.mkdirSync(locksDir, { recursive: true });
  fs.mkdirSync(waitqDir, { recursive: true });
  return { root, locksDir, waitqDir };
}

function makeLockYaml({ project = 'proj-a', mode = 'exclusive', holders = [] } = {}) {
  if (!holders.length) {
    return [
      `project: ${project}`,
      'mode: exclusive',
      'holders: []',
      'since: 2026-12-03T00:00:00+08:00',
      'expires: 2026-12-03T00:00:00+08:00'
    ].join('\n') + '\n';
  }
  const lines = [`project: ${project}`, `mode: ${mode}`, 'holders:'];
  for (const h of holders) {
    lines.push(`  - agent: ${h.agent}`);
    lines.push(`    host: ${h.host}`);
    lines.push(`    task: ${h.task}`);
    lines.push(`    scope: "${h.scope || '*'}"`);
    lines.push(`    since: ${h.since || '2026-12-03T00:00:00+08:00'}`);
    lines.push(`    expires: ${h.expires || '2099-01-01T00:00:00+08:00'}`);
  }
  lines.push('since: 2026-12-03T00:00:00+08:00');
  lines.push('expires: 2099-01-01T00:00:00+08:00');
  return lines.join('\n') + '\n';
}

function makeWaitItem(overrides = {}) {
  const nowMs = Date.now();
  return {
    id: overrides.id || 'W-261203-demo',
    project: overrides.project || 'proj-a',
    scope: overrides.scope || '*',
    host: overrides.host || 'host-a',
    client: overrides.client || 'antigravity',
    sessionId: overrides.sessionId || 'conv-demo-1',
    repo: overrides.repo || '/Users/demo/proj-a',
    title: overrides.title || 'Sample Task',
    blockedByTask: overrides.blockedByTask || 'T-260101-abcd',
    resumePrompt: overrides.resumePrompt || '',
    status: overrides.status || 'waiting',
    createdAt: overrides.createdAt || new Date(nowMs).toISOString(),
    updatedAt: overrides.updatedAt || new Date(nowMs).toISOString(),
    expiresAt: overrides.expiresAt || new Date(nowMs + 4 * 3600 * 1000).toISOString(),
    claimedAt: null,
    claimedBy: null,
    dispatchedAt: null,
    retryCount: 0,
    lastError: null
  };
}

function requestJson(baseUrl, method, reqPath, body = null, headers = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(reqPath, baseUrl);
    const payload = body !== null ? JSON.stringify(body) : null;
    const reqHeaders = { ...headers };
    if (payload !== null && !reqHeaders['Content-Type']) {
      reqHeaders['Content-Type'] = 'application/json';
    }
    if (payload !== null) {
      reqHeaders['Content-Length'] = String(Buffer.byteLength(payload));
    }
    const req = http.request(
      {
        hostname: u.hostname,
        port: u.port,
        path: u.pathname + u.search,
        method,
        headers: reqHeaders
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const raw = Buffer.concat(chunks).toString('utf8');
          let json = null;
          try { json = JSON.parse(raw); } catch {}
          resolve({ status: res.statusCode, raw, json });
        });
      }
    );
    req.on('error', reject);
    if (payload !== null) req.write(payload);
    req.end();
  });
}

test('lock-waitq: 锁 YAML 解析、scope 重叠与安全闸门校验', () => {
  assert.equal(normalizeScopeStr('./src/ui/'), 'src/ui');
  assert.equal(scopesOverlap('src/ui', 'src/ui/btn.js'), true);
  assert.equal(scopesOverlap('src/ui', 'docs'), false);
  assert.equal(scopesOverlap('*', 'docs'), true);

  const nowMs = Date.parse('2026-12-03T12:00:00Z');
  const emptyLock = parseProjectLockYaml(makeLockYaml({ holders: [] }), nowMs);
  assert.equal(emptyLock.parseError, null);
  assert.equal(canAcquireLock(emptyLock, '*', 'antigravity', 'host-a'), true);

  const exclLock = parseProjectLockYaml(
    makeLockYaml({
      mode: 'exclusive',
      holders: [{ agent: 'antigravity', host: 'host-a', task: 'T-260101-1111', scope: '*', expires: '2026-12-03T20:00:00Z' }]
    }),
    nowMs
  );
  assert.equal(canAcquireLock(exclLock, 'docs', 'antigravity', 'host-a'), false);

  const sharedLock = parseProjectLockYaml(
    makeLockYaml({
      mode: 'shared',
      holders: [{ agent: 'antigravity', host: 'host-a', task: 'T-260101-1111', scope: 'src', expires: '2026-12-03T20:00:00Z' }]
    }),
    nowMs
  );
  assert.equal(canAcquireLock(sharedLock, 'docs', 'antigravity', 'host-a'), true);
  assert.equal(canAcquireLock(sharedLock, 'src/main.js', 'antigravity', 'host-a'), false);
  assert.equal(canAcquireLock(sharedLock, 'docs', 'codex', 'host-a'), false);

  const expiredLock = parseProjectLockYaml(
    makeLockYaml({
      mode: 'exclusive',
      holders: [{ agent: 'antigravity', host: 'host-a', task: 'T-260101-1111', scope: '*', expires: '2026-12-03T11:00:00Z' }]
    }),
    nowMs
  );
  assert.equal(expiredLock.hasExpiredHolder, true);
  assert.equal(canAcquireLock(expiredLock, '*', 'antigravity', 'host-a'), false);

  const badLock = parseProjectLockYaml('not: a: valid: lock', nowMs);
  assert.ok(badLock.parseError);
  assert.equal(canAcquireLock(badLock, '*', 'antigravity', 'host-a'), false);

  const cfg = sanitizeLockWaitQueueConfig({ enabled: false }, { AG_LOCK_WAITQ_ENABLED: '1', AG_WAITQ_CLIENT_ID: 'Antigravity' });
  assert.equal(cfg.enabled, true);
  assert.equal(cfg.clientId, 'antigravity');
});

test('lock-waitq: 自动续跑、惊群冷静期、跨客户端全局 FIFO 与活跃会话自动取消', async () => {
  let dirs = null;
  let ctrl = null;
  try {
    dirs = makeTempDirs();
    const { locksDir, waitqDir } = dirs;
    fs.writeFileSync(
      path.join(locksDir, 'proj-a.lock'),
      makeLockYaml({
        mode: 'exclusive',
        holders: [{ agent: 'antigravity', host: 'host-a', task: 'T-260101-0001', scope: '*' }]
      })
    );

    const t0 = Date.parse('2026-12-03T12:00:00Z');
    let fakeNow = t0;
    const itemCodex = makeWaitItem({
      id: 'W-261203-0001',
      client: 'codex',
      sessionId: 'codex-sess-1',
      title: 'Codex First',
      createdAt: new Date(t0 + 1000).toISOString(),
      expiresAt: new Date(t0 + 3600 * 1000).toISOString()
    });
    const itemAgActive = makeWaitItem({
      id: 'W-261203-0002',
      client: 'antigravity',
      sessionId: 'conv-already-running',
      title: 'Already Running',
      createdAt: new Date(t0 + 2000).toISOString(),
      expiresAt: new Date(t0 + 3600 * 1000).toISOString()
    });
    const itemAg1 = makeWaitItem({
      id: 'W-261203-0003',
      client: 'antigravity',
      sessionId: 'conv-wait-1',
      title: 'AG Wait 1',
      createdAt: new Date(t0 + 3000).toISOString(),
      expiresAt: new Date(t0 + 3600 * 1000).toISOString()
    });
    const itemAg2 = makeWaitItem({
      id: 'W-261203-0004',
      client: 'antigravity',
      sessionId: 'conv-wait-2',
      title: 'AG Wait 2',
      createdAt: new Date(t0 + 4000).toISOString(),
      expiresAt: new Date(t0 + 3600 * 1000).toISOString()
    });

    const qPath = path.join(waitqDir, 'proj-a.waitq.json');
    writeWaitQueueFileAtomic(qPath, {
      project: 'proj-a',
      items: [itemCodex, itemAgActive, itemAg1, itemAg2]
    });

    const resumedCalls = [];
    const pushEvents = [];
    ctrl = createLockWaitQueueController({
      now: () => fakeNow,
      getConfig: () => ({
        enabled: true,
        paused: false,
        locksDir,
        waitQueueDir: waitqDir,
        hostId: 'host-a',
        clientId: 'antigravity',
        dispatchCooldownMs: 30000
      }),
      isConversationBusy: async (sid) => (sid === 'conv-already-running' ? 'running' : 'idle'),
      resumeConversation: async (sid, prompt, entry) => {
        resumedCalls.push({ sid, prompt, id: entry.id });
        return { ok: true };
      },
      onDispatched: async (entry) => {
        pushEvents.push(entry.id);
      }
    });

    // 1) Locked: nothing dispatched
    await ctrl.tickNow();
    assert.equal(resumedCalls.length, 0);

    // 2) Unlock: head is codex, so antigravity MUST NOT skip ahead!
    fs.writeFileSync(path.join(locksDir, 'proj-a.lock'), makeLockYaml({ holders: [] }));
    await ctrl.tickNow();
    assert.equal(resumedCalls.length, 0);

    // 3) Cancel codex head: next is conv-already-running (auto-cancelled) -> resumes conv-wait-1, NOT conv-wait-2!
    ctrl.cancelItem('proj-a', 'W-261203-0001');
    await ctrl.tickNow();
    assert.equal(resumedCalls.length, 1);
    assert.equal(resumedCalls[0].sid, 'conv-wait-1');
    assert.ok(resumedCalls[0].prompt.includes('git status'));
    assert.deepEqual(pushEvents, ['W-261203-0003']);

    // 4) Inside 30s cooldown: conv-wait-2 does NOT fire
    fakeNow += 10000;
    await ctrl.tickNow();
    assert.equal(resumedCalls.length, 1);

    // 5) Past cooldown: conv-wait-2 fires
    fakeNow += 25000;
    await ctrl.tickNow();
    assert.equal(resumedCalls.length, 2);
    assert.equal(resumedCalls[1].sid, 'conv-wait-2');

    const finalData = readWaitQueueFile(qPath);
    const byId = new Map(finalData.items.map((x) => [x.id, x]));
    assert.equal(byId.get('W-261203-0001').status, 'cancelled');
    assert.equal(byId.get('W-261203-0002').status, 'cancelled');
    assert.equal(byId.get('W-261203-0002').lastError, 'conversation_already_active');
    assert.equal(byId.get('W-261203-0003').status, 'dispatched');
    assert.equal(byId.get('W-261203-0004').status, 'dispatched');
  } finally {
    try { ctrl?.stop?.(); } catch {}
    if (dirs?.root) {
      try { fs.rmSync(dirs.root, { recursive: true, force: true }); } catch {}
    }
  }
});

test('lock-waitq: 发送失败重试上限标记 failed 且 TTL 超时自动过期', async () => {
  let dirs = null;
  let ctrl = null;
  try {
    dirs = makeTempDirs();
    const { locksDir, waitqDir } = dirs;
    fs.writeFileSync(path.join(locksDir, 'proj-b.lock'), makeLockYaml({ project: 'proj-b', holders: [] }));

    let fakeNow = Date.parse('2026-12-03T12:00:00Z');
    const qPath = path.join(waitqDir, 'proj-b.waitq.json');
    writeWaitQueueFileAtomic(qPath, {
      project: 'proj-b',
      items: [
        makeWaitItem({
          id: 'W-261203-fail',
          project: 'proj-b',
          sessionId: 'conv-fail-1',
          createdAt: new Date(fakeNow).toISOString(),
          expiresAt: new Date(fakeNow + 3600 * 1000).toISOString()
        }),
        makeWaitItem({
          id: 'W-261203-exp',
          project: 'proj-b',
          sessionId: 'conv-exp-1',
          createdAt: new Date(fakeNow + 1000).toISOString(),
          expiresAt: new Date(fakeNow - 1000).toISOString()
        })
      ]
    });

    let attempts = 0;
    ctrl = createLockWaitQueueController({
      now: () => fakeNow,
      getConfig: () => ({
        enabled: true,
        paused: false,
        locksDir,
        waitQueueDir: waitqDir,
        hostId: 'host-a',
        clientId: 'antigravity'
      }),
      isConversationBusy: async () => 'idle',
      resumeConversation: async () => {
        attempts += 1;
        throw new Error('rpc_down');
      }
    });

    await ctrl.tickNow();
    assert.equal(attempts, 1);

    // Within 5s backoff: should not retry immediately
    fakeNow += 2000;
    await ctrl.tickNow();
    assert.equal(attempts, 1);

    // After 5s backoff: second failure hits MAX_RETRY_COUNT=2 -> failed
    fakeNow += 5000;
    await ctrl.tickNow();
    assert.equal(attempts, 2);

    const data = readWaitQueueFile(qPath);
    const byId = new Map(data.items.map((x) => [x.id, x]));
    assert.equal(byId.get('W-261203-fail').status, 'failed');
    assert.equal(byId.get('W-261203-fail').retryCount, 2);
    assert.equal(byId.get('W-261203-exp').status, 'expired');
  } finally {
    try { ctrl?.stop?.(); } catch {}
    if (dirs?.root) {
      try { fs.rmSync(dirs.root, { recursive: true, force: true }); } catch {}
    }
  }
});

test('lock-waitq HTTP API: /api/waitq* 与 /api/local/resume-conversation 完整鉴权与路由', async () => {
  let dirs = null;
  let srv = null;
  let handler = null;
  try {
    dirs = makeTempDirs();
    const { locksDir, waitqDir } = dirs;
    fs.writeFileSync(
      path.join(locksDir, 'proj-a.lock'),
      makeLockYaml({
        project: 'proj-a',
        mode: 'exclusive',
        holders: [{ agent: 'antigravity', host: 'host-a', task: 'T-260101-9999', scope: '*' }]
      })
    );

    const rpcCalls = [];
    const token = 'test-token-waitq-1234567890abcdef';
    handler = createRemoteHttpHandler(
      {
        port: 0,
        token,
        tunnelEnabled: false,
        enabledChannels: { lan: true, tailscale: false, bonjour: false, tunnel: false }
      },
      {
        lockWaitQueueConfig: {
          enabled: true,
          paused: false,
          locksDir,
          waitQueueDir: waitqDir,
          hostId: 'host-a',
          clientId: 'antigravity'
        },
        callLanguageServer: async (method, body) => {
          rpcCalls.push({ method, body });
          return { ok: true };
        },
        fetchSnapshot: async () => ({
          ok: true,
          sessionId: '11111111-1111-4111-8111-111111111111',
          activeConversationId: '11111111-1111-4111-8111-111111111111',
          title: 'Demo Session',
          conversations: [
            { id: '11111111-1111-4111-8111-111111111111', status: 'idle', title: 'Demo Session' }
          ],
          messages: []
        })
      }
    );

    srv = http.createServer(handler);
    await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
    const addr = srv.address();
    const baseUrl = `http://127.0.0.1:${addr.port}`;
    const authHeaders = { 'X-AG-Remote-Token': token };

    // 1) Enqueue via API
    const enqRes = await requestJson(baseUrl, 'POST', '/api/waitq/enqueue', {
      project: 'proj-a',
      conversationId: '11111111-1111-4111-8111-111111111111',
      title: 'Demo Task'
    }, authHeaders);
    assert.equal(enqRes.status, 200);
    assert.equal(enqRes.json.ok, true);
    const wid = enqRes.json.item.id;

    // 2) GET /api/waitq
    const listRes = await requestJson(baseUrl, 'GET', '/api/waitq', null, authHeaders);
    assert.equal(listRes.status, 200);
    assert.equal(listRes.json.waitingCount, 1);

    // 3) GET /api/snapshot includes waitQueueSummary
    const snapRes = await requestJson(baseUrl, 'GET', '/api/snapshot', null, authHeaders);
    assert.equal(snapRes.status, 200);
    assert.equal(snapRes.json.waitQueueSummary.configured, true);
    assert.equal(snapRes.json.waitQueueSummary.waitingCount, 1);

    // 4) POST /api/waitq/config pause & resume
    const pauseRes = await requestJson(baseUrl, 'POST', '/api/waitq/config', { paused: true }, authHeaders);
    assert.equal(pauseRes.status, 200);
    assert.equal(pauseRes.json.paused, true);

    // 5) POST /api/waitq/resume-now
    const resumeNowRes = await requestJson(baseUrl, 'POST', '/api/waitq/resume-now', {
      project: 'proj-a',
      id: wid
    }, authHeaders);
    assert.equal(resumeNowRes.status, 200);
    assert.equal(resumeNowRes.json.item.status, 'dispatched');
    assert.equal(rpcCalls.length, 1);
    assert.equal(rpcCalls[0].method, 'SendUserCascadeMessage');

    // 6) Enqueue again and cancel
    const enq2 = await requestJson(baseUrl, 'POST', '/api/waitq/enqueue', {
      project: 'proj-a',
      conversationId: '11111111-1111-4111-8111-111111111111'
    }, authHeaders);
    const canRes = await requestJson(baseUrl, 'POST', '/api/waitq/cancel', {
      project: 'proj-a',
      id: enq2.json.item.id
    }, authHeaders);
    assert.equal(canRes.status, 200);
    assert.equal(canRes.json.cancelled.length, 1);

    // 7) /api/local/resume-conversation security gates
    const unauthLocal = await requestJson(baseUrl, 'POST', '/api/local/resume-conversation', {
      conversationId: '11111111-1111-4111-8111-111111111111',
      text: 'hi'
    });
    assert.equal(unauthLocal.status, 401);

    const proxiedLocal = await requestJson(baseUrl, 'POST', '/api/local/resume-conversation', {
      conversationId: '11111111-1111-4111-8111-111111111111',
      text: 'hi'
    }, { ...authHeaders, 'x-forwarded-for': '203.0.113.10' });
    assert.equal(proxiedLocal.status, 403);

    const okLocal = await requestJson(baseUrl, 'POST', '/api/local/resume-conversation', {
      conversationId: '11111111-1111-4111-8111-111111111111',
      text: 'resume from local dispatcher'
    }, authHeaders);
    assert.equal(okLocal.status, 200);
    assert.equal(okLocal.json.ok, true);
    assert.equal(rpcCalls.length, 2);
  } finally {
    try { handler?.stopPushWatcher?.(); } catch {}
    try { handler?.stopLockWaitQueueWatcher?.(); } catch {}
    try { srv?.closeAllConnections?.(); } catch {}
    try { srv?.close?.(); } catch {}
    if (dirs?.root) {
      try { fs.rmSync(dirs.root, { recursive: true, force: true }); } catch {}
    }
  }
});

test('mobile-remote UI: 等锁排队面板标记存在且严格遵守紫色主题变量约束', () => {
  const html = buildMobileAppHtml();
  assert.ok(html.includes('id="btn-waitq-panel"'));
  assert.ok(html.includes('id="waitq-panel"'));
  assert.ok(html.includes('id="waitq-top-count"'));
  assert.ok(html.includes('id="waitq-known-projects"'));
  assert.ok(html.includes('id="waitq-input-hint"'));
  assert.ok(html.includes('resolveWaitqWorkspacePathsForConv'));

  const wsStepIdx = html.indexOf('2. 工作区目录 basename 优先于显示项目名');
  const dispStepIdx = html.indexOf('3. 回退到显示项目名与已知项目标题/ID映射');
  assert.ok(wsStepIdx > 0 && dispStepIdx > wsStepIdx);

  const waitqCssStart = html.indexOf('.waitq-top-count{');
  const waitqCssEnd = html.indexOf('.waitq-enq-btn{');
  assert.ok(waitqCssStart > 0 && waitqCssEnd > waitqCssStart);
  const waitqCssSlice = html.slice(waitqCssStart, waitqCssEnd + 360);
  const forbiddenColors = /#10b981|#34d399|#059669|rgba\(\s*16\s*,\s*185\s*,\s*129|#38bdf8|#7dd3fc|rgba\(\s*56\s*,\s*189\s*,\s*248/i;
  assert.equal(forbiddenColors.test(waitqCssSlice), false);
});

test('lock-waitq: unknown/异常会话状态不盲发续跑，仅明确 idle 时才派发', async () => {
  let dirs = null;
  let ctrl = null;
  try {
    dirs = makeTempDirs();
    const { locksDir, waitqDir } = dirs;
    fs.writeFileSync(path.join(locksDir, 'proj-a.lock'), makeLockYaml({ holders: [] }));
    const qPath = path.join(waitqDir, 'proj-a.waitq.json');
    writeWaitQueueFileAtomic(qPath, {
      project: 'proj-a',
      items: [makeWaitItem({ id: 'W-261203-unk1', sessionId: 'conv-unk-1' })]
    });

    let probeState = 'unknown';
    const resumed = [];
    ctrl = createLockWaitQueueController({
      getConfig: () => ({
        enabled: true,
        paused: false,
        locksDir,
        waitQueueDir: waitqDir,
        hostId: 'host-a',
        clientId: 'antigravity'
      }),
      isConversationBusy: async () => {
        if (probeState === 'throw') throw new Error('probe_failed');
        return probeState;
      },
      resumeConversation: async (sid) => {
        resumed.push(sid);
        return { ok: true };
      }
    });

    await ctrl.tickNow();
    assert.equal(resumed.length, 0);
    assert.equal(readWaitQueueFile(qPath).items[0].status, 'waiting');

    probeState = 'throw';
    await ctrl.tickNow();
    assert.equal(resumed.length, 0);
    assert.equal(readWaitQueueFile(qPath).items[0].status, 'waiting');

    probeState = 'idle';
    await ctrl.tickNow();
    assert.deepEqual(resumed, ['conv-unk-1']);
    assert.equal(readWaitQueueFile(qPath).items[0].status, 'dispatched');
  } finally {
    try { ctrl?.stop?.(); } catch {}
    if (dirs?.root) {
      try { fs.rmSync(dirs.root, { recursive: true, force: true }); } catch {}
    }
  }
});

test('lock-waitq: 混合时区时间戳 FIFO 排序、并发目录锁与过期锁恢复', async () => {
  let dirs = null;
  let ctrl = null;
  let child = null;
  try {
    dirs = makeTempDirs();
    const { locksDir, waitqDir } = dirs;
    fs.writeFileSync(path.join(locksDir, 'proj-a.lock'), makeLockYaml({ holders: [] }));

    // 2025-12-02T12:00:00+08:00 == 04:00Z, which is earlier than 05:00Z even though '12' > '05' lexicographically
    const itemUtcLater = makeWaitItem({
      id: 'W-261203-utc',
      sessionId: 'conv-utc-later',
      createdAt: '2025-12-02T05:00:00Z',
      expiresAt: '2099-01-01T00:00:00Z'
    });
    const itemOffsetEarlier = makeWaitItem({
      id: 'W-261203-off',
      sessionId: 'conv-offset-earlier',
      createdAt: '2025-12-02T12:00:00+08:00',
      expiresAt: '2099-01-01T00:00:00+08:00'
    });
    assert.ok(compareWaitItemsByTime(itemOffsetEarlier, itemUtcLater) < 0);

    const qPath = path.join(waitqDir, 'proj-a.waitq.json');
    writeWaitQueueFileAtomic(qPath, {
      project: 'proj-a',
      items: [itemUtcLater, itemOffsetEarlier]
    });

    // Simulate a stale .waitq.dlock (>15s old) left by a crashed process
    const staleDlock = path.join(waitqDir, 'proj-a.waitq.dlock');
    fs.mkdirSync(staleDlock, { mode: 0o700 });
    fs.writeFileSync(path.join(staleDlock, 'owner.json'), JSON.stringify({ pid: 999999, ts: Date.now() - 25000 }));

    const resumed = [];
    ctrl = createLockWaitQueueController({
      getConfig: () => ({
        enabled: true,
        paused: false,
        locksDir,
        waitQueueDir: waitqDir,
        hostId: 'host-a',
        clientId: 'antigravity',
        dispatchCooldownMs: 60000
      }),
      isConversationBusy: async () => 'idle',
      resumeConversation: async (sid) => {
        resumed.push(sid);
        return { ok: true };
      }
    });

    // Simulate a separate child process holding .waitq.dlock briefly while parent runs enqueue + tick
    const { spawn } = require('node:child_process');
    const lockScript = `
      const { withProjectWaitqLockAsync } = require(${JSON.stringify(path.resolve(__dirname, '..', 'lock-waitq.js'))});
      withProjectWaitqLockAsync(${JSON.stringify(waitqDir)}, 'proj-a', async () => {
        await new Promise((r) => setTimeout(r, 80));
      }).catch((e) => { console.error(e); process.exit(1); });
    `;
    child = spawn(process.execPath, ['-e', lockScript], { stdio: 'ignore' });
    const childDone = new Promise((resolve, reject) => {
      child.once('exit', (code) => (code === 0 ? resolve() : reject(new Error(`child exit ${code}`))));
    });
    await new Promise((r) => setTimeout(r, 20));

    await Promise.all([
      childDone,
      ctrl.tickNow(),
      ctrl.tickNow(),
      Promise.resolve().then(() => {
        ctrl.enqueueItem({ project: 'proj-a', conversationId: 'conv-c1', title: 'C1' });
        ctrl.enqueueItem({ project: 'proj-a', conversationId: 'conv-c2', title: 'C2' });
      })
    ]);

    assert.deepEqual(resumed, ['conv-offset-earlier']);
    const after = readWaitQueueFile(qPath);
    const sids = new Set(after.items.map((x) => x.sessionId));
    assert.equal(sids.has('conv-c1'), true);
    assert.equal(sids.has('conv-c2'), true);
    assert.equal(fs.existsSync(staleDlock), false);
  } finally {
    if (child && child.exitCode === null) {
      try { child.kill('SIGTERM'); } catch {}
    }
    try { ctrl?.stop?.(); } catch {}
    if (dirs?.root) {
      try { fs.rmSync(dirs.root, { recursive: true, force: true }); } catch {}
    }
  }
});

test('lock-waitq: 多进程同时回收陈旧 dlock 互斥与归属校验', async () => {
  let dirs = null;
  const children = [];
  const spawnNode = (script, args = []) => {
    const proc = spawn(process.execPath, ['-e', script, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    children.push(proc);
    return new Promise((resolve, reject) => {
      let stdout = '';
      let stderr = '';
      proc.stdout.on('data', (d) => { stdout += String(d); });
      proc.stderr.on('data', (d) => { stderr += String(d); });
      proc.once('error', reject);
      proc.once('exit', (code) => {
        if (code === 0) resolve({ stdout, stderr });
        else reject(new Error(`child exit ${code}: ${stderr || stdout}`));
      });
    });
  };
  try {
    dirs = makeTempDirs();
    const { waitqDir } = dirs;
    const lockWaitqPath = path.resolve(__dirname, '..', 'lock-waitq.js');
    const counterPath = path.join(waitqDir, 'counter.json');
    fs.writeFileSync(counterPath, JSON.stringify({ count: 0 }), 'utf8');

    const staleDlock = path.join(waitqDir, 'proj-a.waitq.dlock');
    fs.mkdirSync(staleDlock, { mode: 0o700 });
    fs.writeFileSync(
      path.join(staleDlock, 'owner.json'),
      JSON.stringify({ token: 'stale-token-001', pid: 999999, ts: Date.now() - 30000, client: 'node' })
    );

    const workerScript = `
      const fs = require('node:fs');
      const path = require('node:path');
      const { withProjectWaitqLockAsync } = require(process.argv[1]);
      const waitqDir = process.argv[2];
      const counterPath = process.argv[3];
      const flagPath = path.join(waitqDir, '.inside-lock-flag');
      withProjectWaitqLockAsync(waitqDir, 'proj-a', async () => {
        if (fs.existsSync(flagPath)) {
          throw new Error('concurrent lock overlap detected');
        }
        fs.writeFileSync(flagPath, String(process.pid));
        try {
          const cur = JSON.parse(fs.readFileSync(counterPath, 'utf8'));
          await new Promise((r) => setTimeout(r, 15));
          fs.writeFileSync(counterPath, JSON.stringify({ count: cur.count + 1 }));
        } finally {
          if (fs.existsSync(flagPath)) fs.unlinkSync(flagPath);
        }
      }).catch((e) => { console.error(e); process.exit(1); });
    `;

    await Promise.all(
      Array.from({ length: 5 }, () => spawnNode(workerScript, [lockWaitqPath, waitqDir, counterPath]))
    );

    const finalCounter = JSON.parse(fs.readFileSync(counterPath, 'utf8'));
    assert.equal(finalCounter.count, 5);
    const leftovers = fs.readdirSync(waitqDir).filter((n) => n.includes('.waitq.dlock'));
    assert.deepEqual(leftovers, []);

    // Ownership verification with same staleMs=200 and explicit sync signals proving B takes over BEFORE A exits
    const sigAAcquired = path.join(waitqDir, 'sig-a-acquired.json');
    const sigBTookOver = path.join(waitqDir, 'sig-b-took-over.json');
    const sigAExited = path.join(waitqDir, 'sig-a-exited.txt');
    const projBOwnerPath = path.join(waitqDir, 'proj-b.waitq.dlock', 'owner.json');
    const slowHolderScript = `
      const fs = require('node:fs');
      const { withProjectWaitqLockAsync } = require(process.argv[1]);
      const waitqDir = process.argv[2];
      const ownerPath = process.argv[3];
      const sigAcq = process.argv[4];
      const sigB = process.argv[5];
      const sigExited = process.argv[6];
      (async () => {
        await withProjectWaitqLockAsync(waitqDir, 'proj-b', async () => {
          const aMeta = JSON.parse(fs.readFileSync(ownerPath, 'utf8'));
          fs.writeFileSync(sigAcq, JSON.stringify({ token: aMeta.token }));
          const waitUntil = Date.now() + 5000;
          while (!fs.existsSync(sigB) && Date.now() < waitUntil) {
            await new Promise((r) => setTimeout(r, 15));
          }
          if (!fs.existsSync(sigB)) throw new Error('timeout waiting for B takeover signal');
        }, { staleMs: 200, timeoutMs: 3000 });
        fs.writeFileSync(sigExited, 'exited');
      })().catch((e) => { console.error(e); process.exit(1); });
    `;
    const slowDone = spawnNode(slowHolderScript, [
      lockWaitqPath, waitqDir, projBOwnerPath, sigAAcquired, sigBTookOver, sigAExited
    ]);
    const waitSigStart = Date.now();
    while (!fs.existsSync(sigAAcquired) && Date.now() - waitSigStart < 3000) {
      await new Promise((r) => setTimeout(r, 15));
    }
    assert.equal(fs.existsSync(sigAAcquired), true);
    const aToken = JSON.parse(fs.readFileSync(sigAAcquired, 'utf8')).token;
    await new Promise((r) => setTimeout(r, 260));

    let bToken = '';
    let ownerAfterSlowExit = '';
    await withProjectWaitqLockAsync(waitqDir, 'proj-b', async () => {
      // Prove B completed stale takeover BEFORE A exited
      assert.equal(fs.existsSync(sigAExited), false);
      bToken = JSON.parse(fs.readFileSync(projBOwnerPath, 'utf8')).token;
      assert.ok(bToken);
      assert.notEqual(bToken, aToken);
      fs.writeFileSync(sigBTookOver, JSON.stringify({ token: bToken }));
      await slowDone;
      assert.equal(fs.existsSync(sigAExited), true);
      assert.equal(fs.existsSync(projBOwnerPath), true);
      ownerAfterSlowExit = JSON.parse(fs.readFileSync(projBOwnerPath, 'utf8')).token;
    }, { staleMs: 200, timeoutMs: 3000 });

    assert.equal(ownerAfterSlowExit, bToken);
    assert.deepEqual(fs.readdirSync(waitqDir).filter((n) => n.includes('.waitq.dlock')), []);
  } finally {
    for (const proc of children) {
      if (proc && proc.exitCode === null) {
        try { proc.kill('SIGTERM'); } catch {}
      }
    }
    if (dirs?.root) {
      try { fs.rmSync(dirs.root, { recursive: true, force: true }); } catch {}
    }
  }
});

test('lock-waitq: .reap 锁自身并发陈旧回收互斥、慢 .reap 归属校验与释放无法取互斥时安全退出', async () => {
  let dirs = null;
  const children = [];
  const spawnNode = (script, args = []) => {
    const proc = spawn(process.execPath, ['-e', script, ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
    children.push(proc);
    return new Promise((resolve, reject) => {
      let stdout = '';
      let stderr = '';
      proc.stdout.on('data', (d) => { stdout += String(d); });
      proc.stderr.on('data', (d) => { stderr += String(d); });
      proc.once('error', reject);
      proc.once('exit', (code) => {
        if (code === 0) resolve({ stdout, stderr });
        else reject(new Error(`child exit ${code}: ${stderr || stdout}`));
      });
    });
  };
  try {
    dirs = makeTempDirs();
    const { waitqDir } = dirs;
    const lockWaitqPath = path.resolve(__dirname, '..', 'lock-waitq.js');

    // 1) Pre-seed BOTH stale proj-c.waitq.dlock AND stale .proj-c.waitq.dlock.reap
    const staleDlock = path.join(waitqDir, 'proj-c.waitq.dlock');
    const staleReap = path.join(waitqDir, '.proj-c.waitq.dlock.reap');
    fs.mkdirSync(staleDlock, { mode: 0o700 });
    fs.mkdirSync(staleReap, { mode: 0o700 });
    fs.writeFileSync(
      path.join(staleDlock, 'owner.json'),
      JSON.stringify({ token: 'stale-dlock-c', pid: 999998, ts: Date.now() - 30000, client: 'node' })
    );
    fs.writeFileSync(
      path.join(staleReap, 'owner.json'),
      JSON.stringify({ token: 'stale-reap-c', pid: 999999, ts: Date.now() - 30000, client: 'node' })
    );
    const counterPath = path.join(waitqDir, 'counter-c.json');
    fs.writeFileSync(counterPath, JSON.stringify({ count: 0 }), 'utf8');

    const reapWorkerScript = `
      const fs = require('node:fs');
      const path = require('node:path');
      const { withProjectWaitqLockAsync } = require(process.argv[1]);
      const waitqDir = process.argv[2];
      const counterPath = process.argv[3];
      const flagPath = path.join(waitqDir, '.inside-reap-test-flag');
      withProjectWaitqLockAsync(waitqDir, 'proj-c', async () => {
        if (fs.existsSync(flagPath)) throw new Error('concurrent overlap after stale .reap');
        fs.writeFileSync(flagPath, String(process.pid));
        try {
          const cur = JSON.parse(fs.readFileSync(counterPath, 'utf8'));
          await new Promise((r) => setTimeout(r, 15));
          fs.writeFileSync(counterPath, JSON.stringify({ count: cur.count + 1 }));
        } finally {
          if (fs.existsSync(flagPath)) fs.unlinkSync(flagPath);
        }
      }).catch((e) => { console.error(e); process.exit(1); });
    `;
    await Promise.all(
      Array.from({ length: 5 }, () => spawnNode(reapWorkerScript, [lockWaitqPath, waitqDir, counterPath]))
    );
    assert.equal(JSON.parse(fs.readFileSync(counterPath, 'utf8')).count, 5);
    assert.deepEqual(fs.readdirSync(waitqDir).filter((n) => n.includes('.waitq.dlock')), []);

    // 2) Slow .reap holder R1 reaped by R2 before R1 exits -> R1 release MUST NOT delete R2's fresh .reap
    const reapTargetDlock = path.join(waitqDir, 'proj-reap.waitq.dlock');
    const reapOwnerPath = path.join(waitqDir, '.proj-reap.waitq.dlock.reap', 'owner.json');
    const sigR1Acq = path.join(waitqDir, 'sig-r1-acq.json');
    const sigR2Took = path.join(waitqDir, 'sig-r2-took.json');
    const sigR1Exited = path.join(waitqDir, 'sig-r1-exited.txt');
    const slowReapScript = `
      const fs = require('node:fs');
      const { acquireReapDirAsync, releaseReapDirAsync } = require(process.argv[1]);
      const dlockDir = process.argv[2];
      const ownerPath = process.argv[3];
      const sigAcq = process.argv[4];
      const sigR2 = process.argv[5];
      const sigExited = process.argv[6];
      (async () => {
        const tok = await acquireReapDirAsync(dlockDir, 200, 1000);
        if (!tok) throw new Error('R1 failed to acquire reap');
        fs.writeFileSync(sigAcq, JSON.stringify({ token: tok }));
        const waitUntil = Date.now() + 5000;
        while (!fs.existsSync(sigR2) && Date.now() < waitUntil) {
          await new Promise((r) => setTimeout(r, 15));
        }
        if (!fs.existsSync(sigR2)) throw new Error('timeout waiting for R2 signal');
        await releaseReapDirAsync(dlockDir, tok, 200);
        fs.writeFileSync(sigExited, 'exited');
      })().catch((e) => { console.error(e); process.exit(1); });
    `;
    const r1Done = spawnNode(slowReapScript, [
      lockWaitqPath, reapTargetDlock, reapOwnerPath, sigR1Acq, sigR2Took, sigR1Exited
    ]);
    const waitR1Start = Date.now();
    while (!fs.existsSync(sigR1Acq) && Date.now() - waitR1Start < 3000) {
      await new Promise((r) => setTimeout(r, 15));
    }
    assert.equal(fs.existsSync(sigR1Acq), true);
    const r1Tok = JSON.parse(fs.readFileSync(sigR1Acq, 'utf8')).token;
    await new Promise((r) => setTimeout(r, 260));

    const r2Tok = await acquireReapDirAsync(reapTargetDlock, 200, 2000);
    assert.ok(r2Tok);
    assert.notEqual(r2Tok, r1Tok);
    assert.equal(fs.existsSync(sigR1Exited), false);
    fs.writeFileSync(sigR2Took, JSON.stringify({ token: r2Tok }));
    await r1Done;
    assert.equal(fs.existsSync(sigR1Exited), true);
    assert.equal(fs.existsSync(reapOwnerPath), true);
    assert.equal(JSON.parse(fs.readFileSync(reapOwnerPath, 'utf8')).token, r2Tok);
    await releaseReapDirAsync(reapTargetDlock, r2Tok, 200);
    assert.deepEqual(fs.readdirSync(waitqDir).filter((n) => n.includes('.waitq.dlock')), []);

    // 3) releaseDlockDirAsync & releaseDlockDirSync safely abort without deleting dlock when .reap cannot be acquired
    for (const [projName, mode] of [['proj-d', 'async'], ['proj-e', 'sync']]) {
      const dDir = path.join(waitqDir, `${projName}.waitq.dlock`);
      const dOwner = path.join(dDir, 'owner.json');
      const rDir = path.join(waitqDir, `.${projName}.waitq.dlock.reap`);
      let capturedToken = '';
      const preOccupyReap = () => {
        capturedToken = JSON.parse(fs.readFileSync(dOwner, 'utf8')).token;
        fs.mkdirSync(rDir, { mode: 0o700 });
        fs.writeFileSync(
          path.join(rDir, 'owner.json'),
          JSON.stringify({ token: 'ext-reap-hold', pid: process.pid, ts: Date.now(), client: 'node' })
        );
      };
      if (mode === 'async') {
        await withProjectWaitqLockAsync(waitqDir, projName, async () => { preOccupyReap(); }, { staleMs: 120, timeoutMs: 2000 });
      } else {
        withProjectWaitqLockSync(waitqDir, projName, () => { preOccupyReap(); }, { staleMs: 120, timeoutMs: 2000 });
      }
      assert.equal(fs.existsSync(dOwner), true);
      assert.equal(JSON.parse(fs.readFileSync(dOwner, 'utf8')).token, capturedToken);
      fs.rmSync(rDir, { recursive: true, force: true });
      fs.rmSync(dDir, { recursive: true, force: true });
    }

    // 4) Interleaved replacement while .reap is held: B takes over with 'b-new-token', A's aborted release preserves B
    const interDlock = path.join(waitqDir, 'proj-f.waitq.dlock');
    const interOwner = path.join(interDlock, 'owner.json');
    const interReap = path.join(waitqDir, '.proj-f.waitq.dlock.reap');
    await withProjectWaitqLockAsync(waitqDir, 'proj-f', async () => {
      fs.mkdirSync(interReap, { mode: 0o700 });
      fs.writeFileSync(
        path.join(interReap, 'owner.json'),
        JSON.stringify({ token: 'ext-reap-inter', pid: process.pid, ts: Date.now(), client: 'node' })
      );
      fs.writeFileSync(
        interOwner,
        JSON.stringify({ token: 'b-new-token', pid: process.pid, ts: Date.now(), client: 'node' })
      );
    }, { staleMs: 120, timeoutMs: 2000 });
    assert.equal(fs.existsSync(interOwner), true);
    assert.equal(JSON.parse(fs.readFileSync(interOwner, 'utf8')).token, 'b-new-token');
    fs.rmSync(interReap, { recursive: true, force: true });
    fs.rmSync(interDlock, { recursive: true, force: true });
  } finally {
    for (const proc of children) {
      if (proc && proc.exitCode === null) {
        try { proc.kill('SIGTERM'); } catch {}
      }
    }
    if (dirs?.root) {
      try { fs.rmSync(dirs.root, { recursive: true, force: true }); } catch {}
    }
  }
});

test('lock-waitq: dispatchClaimedEntry 在 RPC 期间被取消时不覆盖 cancelled（成功与失败双分支）', async () => {
  let dirs = null;
  let ctrl = null;
  try {
    dirs = makeTempDirs();
    const { locksDir, waitqDir } = dirs;
    fs.writeFileSync(path.join(locksDir, 'proj-a.lock'), makeLockYaml({ project: 'proj-a', holders: [] }));
    fs.writeFileSync(path.join(locksDir, 'proj-b.lock'), makeLockYaml({ project: 'proj-b', holders: [] }));

    let fakeNow = Date.parse('2026-12-03T12:00:00Z');
    const qPathA = path.join(waitqDir, 'proj-a.waitq.json');
    writeWaitQueueFileAtomic(qPathA, {
      project: 'proj-a',
      items: [makeWaitItem({
        id: 'W-cancel-ok',
        project: 'proj-a',
        sessionId: 'conv-cancel-ok',
        createdAt: new Date(fakeNow).toISOString(),
        expiresAt: new Date(fakeNow + 3600 * 1000).toISOString()
      })]
    });

    const dispatchedIds = [];
    const errorIds = [];
    let rpcMode = 'resolve';
    let attempts = 0;

    ctrl = createLockWaitQueueController({
      now: () => fakeNow,
      getConfig: () => ({
        enabled: true,
        paused: false,
        locksDir,
        waitQueueDir: waitqDir,
        hostId: 'host-a',
        clientId: 'antigravity',
        dispatchCooldownMs: 30000
      }),
      isConversationBusy: async () => 'idle',
      resumeConversation: async (_sid, _prompt, entry) => {
        attempts += 1;
        // Simulate user cancelling the claimed entry while RPC is in-flight
        ctrl.cancelItem(entry.project, entry.id);
        if (rpcMode === 'reject') {
          throw new Error('rpc_failed_after_cancel');
        }
        return { ok: true };
      },
      onDispatched: async (entry) => { dispatchedIds.push(entry.id); },
      onError: (_err, entry) => { errorIds.push(entry.id); }
    });

    // Branch 1: cancel during in-flight RPC -> RPC resolves
    await ctrl.tickNow();
    assert.equal(attempts, 1);
    assert.deepEqual(dispatchedIds, []);
    const afterA = readWaitQueueFile(qPathA).items.find((x) => x.id === 'W-cancel-ok');
    assert.equal(afterA.status, 'cancelled');
    assert.equal(afterA.dispatchedAt, null);

    // Branch 2: cancel during in-flight RPC -> RPC rejects
    fs.unlinkSync(qPathA);
    const qPathB = path.join(waitqDir, 'proj-b.waitq.json');
    writeWaitQueueFileAtomic(qPathB, {
      project: 'proj-b',
      items: [makeWaitItem({
        id: 'W-cancel-fail',
        project: 'proj-b',
        sessionId: 'conv-cancel-fail',
        createdAt: new Date(fakeNow).toISOString(),
        expiresAt: new Date(fakeNow + 3600 * 1000).toISOString()
      })]
    });
    rpcMode = 'reject';
    await ctrl.tickNow();
    assert.equal(attempts, 2);
    assert.deepEqual(errorIds, []);
    const afterB = readWaitQueueFile(qPathB).items.find((x) => x.id === 'W-cancel-fail');
    assert.equal(afterB.status, 'cancelled');
    assert.equal(afterB.retryCount, 0);

    // Subsequent tick past retry backoff must NOT re-dispatch cancelled item
    fakeNow += 15000;
    await ctrl.tickNow();
    assert.equal(attempts, 2);
    assert.equal(readWaitQueueFile(qPathB).items.find((x) => x.id === 'W-cancel-fail').status, 'cancelled');
  } finally {
    try { ctrl?.stop?.(); } catch {}
    if (dirs?.root) {
      try { fs.rmSync(dirs.root, { recursive: true, force: true }); } catch {}
    }
  }
});

test('lock-waitq: 两个独立调度器并发 tickNow 接力互斥与跨实例冷静期', async () => {
  let dirs = null;
  let ctrl1 = null;
  let ctrl2 = null;
  try {
    dirs = makeTempDirs();
    const { locksDir, waitqDir } = dirs;
    fs.writeFileSync(path.join(locksDir, 'proj-a.lock'), makeLockYaml({ project: 'proj-a', holders: [] }));

    let fakeNow = Date.parse('2026-12-03T12:00:00Z');
    const qPath = path.join(waitqDir, 'proj-a.waitq.json');
    writeWaitQueueFileAtomic(qPath, {
      project: 'proj-a',
      items: [
        makeWaitItem({
          id: 'W-relay-1',
          sessionId: 'conv-relay-1',
          createdAt: new Date(fakeNow).toISOString(),
          expiresAt: new Date(fakeNow + 3600 * 1000).toISOString()
        }),
        makeWaitItem({
          id: 'W-relay-2',
          sessionId: 'conv-relay-2',
          createdAt: new Date(fakeNow + 1000).toISOString(),
          expiresAt: new Date(fakeNow + 3600 * 1000).toISOString()
        })
      ]
    });

    const cfg = () => ({
      enabled: true,
      paused: false,
      locksDir,
      waitQueueDir: waitqDir,
      hostId: 'host-a',
      clientId: 'antigravity',
      dispatchCooldownMs: 30000
    });

    let markRpcStarted;
    const rpcStartedPromise = new Promise((resolve) => { markRpcStarted = resolve; });
    let releaseRpc;
    const rpcGatePromise = new Promise((resolve) => { releaseRpc = resolve; });

    const ctrl1Calls = [];
    const ctrl2Calls = [];

    ctrl1 = createLockWaitQueueController({
      now: () => fakeNow,
      getConfig: cfg,
      isConversationBusy: async () => 'idle',
      resumeConversation: async (sid) => {
        ctrl1Calls.push(sid);
        markRpcStarted();
        await rpcGatePromise;
        return { ok: true };
      }
    });

    ctrl2 = createLockWaitQueueController({
      now: () => fakeNow,
      getConfig: cfg,
      isConversationBusy: async () => 'idle',
      resumeConversation: async (sid) => {
        ctrl2Calls.push(sid);
        return { ok: true };
      }
    });

    const p1 = ctrl1.tickNow();
    await rpcStartedPromise;
    // While W-relay-1 is claimed & in-flight on ctrl1, independent ctrl2 MUST NOT claim/dispatch W-relay-2
    await ctrl2.tickNow();
    assert.deepEqual(ctrl1Calls, ['conv-relay-1']);
    assert.deepEqual(ctrl2Calls, []);
    const midItems = new Map(readWaitQueueFile(qPath).items.map((x) => [x.id, x]));
    assert.equal(midItems.get('W-relay-1').status, 'claimed');
    assert.equal(midItems.get('W-relay-2').status, 'waiting');

    releaseRpc();
    await p1;
    const afterFirst = new Map(readWaitQueueFile(qPath).items.map((x) => [x.id, x]));
    assert.equal(afterFirst.get('W-relay-1').status, 'dispatched');
    assert.equal(afterFirst.get('W-relay-2').status, 'waiting');

    // Within cooldown: ctrl2 (empty in-memory cooldown map) respects persisted dispatchedAt cooldown
    fakeNow += 10000;
    await ctrl2.tickNow();
    assert.deepEqual(ctrl2Calls, []);
    assert.equal(readWaitQueueFile(qPath).items.find((x) => x.id === 'W-relay-2').status, 'waiting');

    // Past cooldown: ctrl2 resumes W-relay-2
    fakeNow += 25000;
    await ctrl2.tickNow();
    assert.deepEqual(ctrl2Calls, ['conv-relay-2']);
    assert.equal(readWaitQueueFile(qPath).items.find((x) => x.id === 'W-relay-2').status, 'dispatched');
  } finally {
    try { ctrl1?.stop?.(); } catch {}
    try { ctrl2?.stop?.(); } catch {}
    if (dirs?.root) {
      try { fs.rmSync(dirs.root, { recursive: true, force: true }); } catch {}
    }
  }
});

test('lock-waitq: 项目 ID 规范化（路径注册表、worktree、标题别名与 HTTP /api/waitq/enqueue 映射）', async () => {
  let dirs = null;
  let srv = null;
  let handler = null;
  try {
    dirs = makeTempDirs();
    const { root, locksDir, waitqDir } = dirs;
    const projectsDir = path.join(root, 'projects');
    fs.mkdirSync(projectsDir, { recursive: true });

    const repoA = path.join(root, 'workspaces', 'proj-repo-a');
    const repoB = path.join(root, 'workspaces', 'proj-repo-b');
    const wtA = path.join(root, 'worktrees', 'wt-a');
    fs.mkdirSync(path.join(repoA, '.git', 'worktrees', 'wt-a'), { recursive: true });
    fs.mkdirSync(repoB, { recursive: true });
    fs.mkdirSync(wtA, { recursive: true });
    fs.writeFileSync(path.join(repoA, '.git', 'worktrees', 'wt-a', 'commondir'), '../..\n');
    fs.writeFileSync(path.join(wtA, '.git'), `gitdir: ${path.join(repoA, '.git', 'worktrees', 'wt-a')}\n`);

    fs.writeFileSync(
      path.join(locksDir, 'proj-repo-a.lock'),
      makeLockYaml({
        project: 'proj-repo-a',
        mode: 'exclusive',
        holders: [{ agent: 'antigravity', host: 'host-a', task: 'T-260101-1111', scope: '*' }]
      })
    );
    fs.writeFileSync(
      path.join(locksDir, 'proj-repo-b.lock'),
      makeLockYaml({ project: 'proj-repo-b', mode: 'exclusive', holders: [] })
    );
    fs.writeFileSync(
      path.join(projectsDir, 'proj-repo-a.md'),
      `---\nid: proj-repo-a\ntitle: Display App A (Demo)\npath: ${repoA}\n---\n`
    );

    // 1) Pure registry + worktree resolution
    assert.equal(resolveGitCommonRepoRoot(wtA), fs.realpathSync(repoA).startsWith('/private') ? path.resolve(repoA) : path.resolve(repoA));
    const reg = discoverProjectRegistry(locksDir);
    assert.equal(reg.byId.has('proj-repo-a'), true);
    assert.equal(reg.byId.get('proj-repo-a').locked, true);

    const byPathRes = resolveCanonicalProjectId({
      project: 'Display App A',
      repo: repoA,
      locksDir
    });
    assert.equal(byPathRes.project, 'proj-repo-a');
    assert.equal(byPathRes.matchedBy, 'registry_path');
    assert.equal(byPathRes.lockExists, true);

    const byWorktreeRes = resolveCanonicalProjectId({
      project: 'display-app-a',
      workspacePaths: [wtA],
      locksDir
    });
    assert.equal(byWorktreeRes.project, 'proj-repo-a');
    assert.equal(byWorktreeRes.matchedBy, 'registry_path');

    const byBasenameLock = resolveCanonicalProjectId({
      project: 'Display App B',
      repo: repoB,
      locksDir
    });
    assert.equal(byBasenameLock.project, 'proj-repo-b');
    assert.equal(byBasenameLock.matchedBy, 'repo_basename_lock');

    const byTitleAlias = resolveCanonicalProjectId({
      project: 'Display',
      locksDir
    });
    assert.equal(byTitleAlias.project, 'proj-repo-a');
    assert.equal(byTitleAlias.matchedBy, 'registry_title');

    // 2) HTTP /api/waitq/enqueue resolves canonical project & writes to real queue
    const token = 'test-token-canon-1234567890abcdef';
    handler = createRemoteHttpHandler(
      {
        port: 0,
        token,
        tunnelEnabled: false,
        enabledChannels: { lan: true, tailscale: false, bonjour: false, tunnel: false }
      },
      {
        lockWaitQueueConfig: {
          enabled: true,
          paused: false,
          locksDir,
          waitQueueDir: waitqDir,
          hostId: 'host-a',
          clientId: 'antigravity'
        },
        fetchSnapshot: async () => ({ ok: true, sessionId: 'conv-canon-1', conversations: [], messages: [] })
      }
    );
    srv = http.createServer(handler);
    await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
    const baseUrl = `http://127.0.0.1:${srv.address().port}`;
    const enqRes = await requestJson(
      baseUrl,
      'POST',
      '/api/waitq/enqueue',
      {
        project: 'Display App A',
        conversationId: '11111111-1111-4111-8111-222222222222',
        repo: repoA,
        title: 'Canon Mapping Task'
      },
      { 'X-AG-Remote-Token': token }
    );
    assert.equal(enqRes.status, 200);
    assert.equal(enqRes.json.resolvedProject, 'proj-repo-a');
    assert.equal(enqRes.json.item.project, 'proj-repo-a');
    assert.equal(enqRes.json.lockExists, true);
    assert.equal(fs.existsSync(path.join(waitqDir, 'proj-repo-a.waitq.json')), true);
    assert.equal(fs.existsSync(path.join(waitqDir, 'Display App A.waitq.json')), false);
  } finally {
    try { handler?.stopPushWatcher?.(); } catch {}
    try { handler?.stopLockWaitQueueWatcher?.(); } catch {}
    try { srv?.closeAllConnections?.(); } catch {}
    try { srv?.close?.(); } catch {}
    if (dirs?.root) {
      try { fs.rmSync(dirs.root, { recursive: true, force: true }); } catch {}
    }
  }
});

test('lock-waitq: 撞锁后自动重排闭环（确定性旧锁回队、零误判与跨项目纠偏）', async () => {
  let dirs = null;
  let ctrl = null;
  try {
    dirs = makeTempDirs();
    const { locksDir, waitqDir } = dirs;
    const lockPathA = path.join(locksDir, 'proj-a.lock');
    const lockPathReal = path.join(locksDir, 'proj-real.lock');

    // Scenario A: Deterministic pre-existing holder -> resumeItemNow while locked -> running -> idle -> auto-requeue -> unlock -> auto-dispatch
    fs.writeFileSync(
      lockPathA,
      makeLockYaml({
        project: 'proj-a',
        mode: 'exclusive',
        holders: [{ agent: 'antigravity', host: 'host-a', task: 'T-260101-old1', scope: '*' }]
      })
    );

    let fakeNow = Date.parse('2026-12-03T12:00:00Z');
    let convState = 'idle';
    let replyMode = 'none';
    const resumedCalls = [];
    let onNewLockAcquire = false;

    ctrl = createLockWaitQueueController({
      now: () => fakeNow,
      getConfig: () => ({
        enabled: true,
        paused: false,
        locksDir,
        waitQueueDir: waitqDir,
        hostId: 'host-a',
        clientId: 'antigravity',
        dispatchCooldownMs: 1000,
        dispatchVerifyWindowMs: 120000,
        verifyIdleGraceMs: 5000
      }),
      isConversationBusy: async () => convState,
      inspectDispatchedOutcome: async (_item, ctx) => {
        if (replyMode === 'conflict-same') {
          return detectLockConflictInReply('已检查当前仓库状态，仍未开工、未修改任何文件。原因：独占锁仍被其他任务持有，继续停下等待。', ctx.lockedProjectIds);
        }
        if (replyMode === 'conflict-cross') {
          return detectLockConflictInReply('仍未开工，因为当前代码仓库 proj-real 的独占锁仍被持有，已继续停下等待。', ctx.lockedProjectIds);
        }
        return { conflict: false, mentionedProject: '', reason: '' };
      },
      resumeConversation: async (sid, prompt, entry) => {
        resumedCalls.push({ sid, project: entry.project, id: entry.id, prompt });
        if (onNewLockAcquire) {
          fs.writeFileSync(
            lockPathA,
            makeLockYaml({
              project: 'proj-a',
              mode: 'exclusive',
              holders: [{
                agent: 'antigravity',
                host: 'host-a',
                task: 'T-260101-self',
                scope: '*',
                since: new Date(fakeNow + 1000).toISOString(),
                expires: '2099-01-01T00:00:00Z'
              }]
            })
          );
        }
        return { ok: true };
      }
    });

    const enqA = ctrl.enqueueItem({ project: 'proj-a', conversationId: 'conv-requeue-1', title: 'Task A' });
    const qPathA = path.join(waitqDir, 'proj-a.waitq.json');
    await ctrl.resumeItemNow('proj-a', enqA.item.id);
    assert.equal(resumedCalls.length, 1);

    // Agent wakes up (running) then stops (idle) due to lock conflict
    convState = 'running';
    fakeNow += 1000;
    await ctrl.tickNow();
    convState = 'idle';
    fakeNow += 1000;
    await ctrl.tickNow();

    let afterA = readWaitQueueFile(qPathA).items.find((x) => x.id === enqA.item.id);
    assert.equal(afterA.status, 'waiting');
    assert.equal(afterA.requeuedCount, 1);
    assert.equal(afterA.lastError, 'lock_conflict_requeued');
    assert.equal(afterA.blockedByTask, 'T-260101-old1');

    // While lock still held, must remain waiting and not re-dispatch
    fakeNow += 10000;
    await ctrl.tickNow();
    assert.equal(resumedCalls.length, 1);

    // Lock released -> auto-dispatches again
    fs.writeFileSync(lockPathA, makeLockYaml({ project: 'proj-a', holders: [] }));
    fakeNow += 6000;
    await ctrl.tickNow();
    assert.equal(resumedCalls.length, 2);

    // Scenario B: Agent acquires its OWN fresh lock -> finishes -> must NOT falsely requeue
    onNewLockAcquire = true;
    const enqB = ctrl.enqueueItem({ project: 'proj-a', conversationId: 'conv-self-2', title: 'Task B' });
    fakeNow += 2000;
    await ctrl.tickNow();
    assert.equal(resumedCalls.length, 3);
    convState = 'running';
    fakeNow += 1000;
    await ctrl.tickNow();
    convState = 'idle';
    fakeNow += 1000;
    await ctrl.tickNow();
    const afterB = readWaitQueueFile(qPathA).items.find((x) => x.id === enqB.item.id);
    assert.equal(afterB.status, 'dispatched');
    assert.equal(afterB.verifySettled, true);
    assert.equal(Number(afterB.requeuedCount || 0), 0);

    // Scenario C: Cross-project reply conflict migration (alias-proj -> proj-real)
    onNewLockAcquire = false;
    fs.writeFileSync(lockPathA, makeLockYaml({ project: 'proj-a', holders: [] }));
    fs.writeFileSync(path.join(locksDir, 'alias-proj.lock'), makeLockYaml({ project: 'alias-proj', holders: [] }));
    fs.writeFileSync(
      lockPathReal,
      makeLockYaml({
        project: 'proj-real',
        mode: 'exclusive',
        holders: [{ agent: 'antigravity', host: 'host-a', task: 'T-260101-real', scope: '*' }]
      })
    );
    const enqC = ctrl.enqueueItem({ project: 'alias-proj', conversationId: 'conv-cross-3', title: 'Task C' });
    replyMode = 'conflict-cross';
    fakeNow += 2000;
    await ctrl.tickNow();
    assert.equal(resumedCalls.length, 4);
    assert.equal(resumedCalls[3].project, 'alias-proj');

    // Beyond verifyIdleGraceMs=5000, inspectDispatchedOutcome detects proj-real conflict and migrates
    fakeNow += 7000;
    await ctrl.tickNow();
    const aliasItem = readWaitQueueFile(path.join(waitqDir, 'alias-proj.waitq.json')).items.find((x) => x.id === enqC.item.id);
    assert.equal(aliasItem.verifySettled, true);
    assert.equal(aliasItem.lastError, 'requeued_to_proj-real');

    const realQueue = readWaitQueueFile(path.join(waitqDir, 'proj-real.waitq.json')).items;
    assert.equal(realQueue.length, 1);
    assert.equal(realQueue[0].status, 'waiting');
    assert.equal(realQueue[0].sessionId, 'conv-cross-3');
    assert.equal(realQueue[0].blockedByTask, 'T-260101-real');

    // Release proj-real.lock and pass backoff -> dispatches from proj-real!
    fs.writeFileSync(lockPathReal, makeLockYaml({ project: 'proj-real', holders: [] }));
    replyMode = 'none';
    fakeNow += 6000;
    await ctrl.tickNow();
    assert.equal(resumedCalls.length, 5);
    assert.equal(resumedCalls[4].project, 'proj-real');
    assert.equal(resumedCalls[4].sid, 'conv-cross-3');
  } finally {
    try { ctrl?.stop?.(); } catch {}
    if (dirs?.root) {
      try { fs.rmSync(dirs.root, { recursive: true, force: true }); } catch {}
    }
  }
});

test('lock-waitq: 全仓 scope(*) 避让同仓活跃对话，非 * scope 不受阻', async () => {
  let dirs = null;
  let ctrl = null;
  try {
    dirs = makeTempDirs();
    const { locksDir, waitqDir } = dirs;
    fs.writeFileSync(path.join(locksDir, 'proj-a.lock'), makeLockYaml({ project: 'proj-a', holders: [] }));

    let fakeNow = Date.parse('2026-12-03T12:00:00Z');
    let peerBusy = true;
    const resumed = [];
    ctrl = createLockWaitQueueController({
      now: () => fakeNow,
      getConfig: () => ({
        enabled: true,
        paused: false,
        locksDir,
        waitQueueDir: waitqDir,
        hostId: 'host-a',
        clientId: 'antigravity',
        dispatchCooldownMs: 1000
      }),
      isConversationBusy: async () => 'idle',
      hasActivePeerConversation: async () => (peerBusy ? { busy: true, peerId: 'conv-peer-1', peerTitle: 'Peer Task' } : false),
      resumeConversation: async (sid) => {
        resumed.push(sid);
        return { ok: true };
      }
    });

    ctrl.enqueueItem({ project: 'proj-a', conversationId: 'conv-star-1', title: 'Star Task', scope: '*' });
    await ctrl.tickNow();
    assert.deepEqual(resumed, []);
    const sumBlocked = ctrl.getSummary();
    assert.equal(sumBlocked.items[0].status, 'waiting');
    assert.equal(sumBlocked.items[0].peerBlockedTitle, 'Peer Task');

    // Non-* scope does not get blocked by peer check
    const enqDocs = ctrl.enqueueItem({ project: 'proj-a', conversationId: 'conv-docs-2', title: 'Docs Task', scope: 'docs' });
    ctrl.cancelItem('proj-a', sumBlocked.items[0].id);
    await ctrl.tickNow();
    assert.deepEqual(resumed, ['conv-docs-2']);
    assert.equal(enqDocs.item.scope, 'docs');

    // Re-test * item unblocked when peer becomes idle and cooldown elapses
    ctrl.enqueueItem({ project: 'proj-a', conversationId: 'conv-star-3', title: 'Star Task 2', scope: '*' });
    peerBusy = false;
    fakeNow += 1500;
    await ctrl.tickNow();
    assert.deepEqual(resumed, ['conv-docs-2', 'conv-star-3']);
  } finally {
    try { ctrl?.stop?.(); } catch {}
    if (dirs?.root) {
      try { fs.rmSync(dirs.root, { recursive: true, force: true }); } catch {}
    }
  }
});

test('lock-waitq HTTP 集成: 默认同仓活跃对话避让与回复撞锁检测', async () => {
  let dirs = null;
  let handler = null;
  try {
    dirs = makeTempDirs();
    const { root, locksDir, waitqDir } = dirs;
    const repoA = path.join(root, 'workspaces', 'proj-a');
    fs.mkdirSync(repoA, { recursive: true });
    const lockPath = path.join(locksDir, 'proj-a.lock');
    fs.writeFileSync(lockPath, makeLockYaml({ project: 'proj-a', holders: [] }));

    let peerStatus = 'running';
    let replyLocked = true;
    const rpcCalls = [];
    handler = createRemoteHttpHandler(
      {
        port: 0,
        token: 'test-token-http-int-1234567890ab',
        tunnelEnabled: false,
        enabledChannels: { lan: true, tailscale: false, bonjour: false, tunnel: false }
      },
      {
        lockWaitQueueConfig: {
          enabled: true,
          paused: false,
          locksDir,
          waitQueueDir: waitqDir,
          hostId: 'host-a',
          clientId: 'antigravity',
          verifyIdleGraceMs: 0,
          dispatchCooldownMs: 500
        },
        callLanguageServer: async (method, body) => {
          rpcCalls.push({ method, body });
          return { ok: true };
        },
        fetchSnapshot: async () => ({
          ok: true,
          sessionId: 'conv-wait-http',
          conversations: [
            { id: 'conv-wait-http', status: 'idle', title: 'Wait Task', projectId: 'p-a', workspacePaths: [repoA] },
            { id: 'conv-peer-http', status: peerStatus, title: 'Peer Running Task', projectId: 'p-a', workspacePaths: [repoA] }
          ],
          projects: [{ id: 'p-a', name: 'Proj A', path: repoA, workspacePaths: [repoA] }],
          messages: []
        }),
        historyManager: {
          invalidateSession: () => {},
          getMessagesPage: async () => {
            const lastSent = rpcCalls.length ? String(rpcCalls[rpcCalls.length - 1]?.body?.items?.[0]?.text || '') : '[自动续跑]';
            return {
              ok: true,
              messages: replyLocked
                ? [
                    { role: 'user', text: lastSent },
                    { role: 'assistant', text: '已检查当前仓库状态，仍未开工、未修改任何文件。原因：仓库锁仍被持有，继续停下等待。' }
                  ]
                : [{ role: 'user', text: 'hello' }]
            };
          }
        }
      }
    );

    const ctrl = handler.lockWaitQueueController;
    const enq = ctrl.enqueueItem({ project: 'proj-a', conversationId: 'conv-wait-http', repo: repoA, title: 'Wait Task' });

    // 1) Peer is running -> blocked before dispatch
    await ctrl.tickNow();
    assert.equal(rpcCalls.length, 0);
    assert.equal(ctrl.getSummary().items[0].peerBlockedTitle, 'Peer Running Task');

    // 2) Peer becomes idle, but suppose lock got held right as resume-now was triggered -> reply conflict requeues
    peerStatus = 'idle';
    fs.writeFileSync(
      lockPath,
      makeLockYaml({
        project: 'proj-a',
        mode: 'exclusive',
        holders: [{
          agent: 'antigravity',
          host: 'host-a',
          task: 'T-260101-race',
          scope: '*',
          since: new Date(Date.now() + 5000).toISOString(),
          expires: '2099-01-01T00:00:00Z'
        }]
      })
    );
    await ctrl.resumeItemNow('proj-a', enq.item.id);
    assert.equal(rpcCalls.length, 1);

    await ctrl.tickNow();
    const afterRequeue = readWaitQueueFile(path.join(waitqDir, 'proj-a.waitq.json')).items[0];
    assert.equal(afterRequeue.status, 'waiting');
    assert.equal(afterRequeue.requeuedCount, 1);
    assert.equal(afterRequeue.lastError, 'lock_conflict_requeued');
  } finally {
    try { handler?.stopPushWatcher?.(); } catch {}
    try { handler?.stopLockWaitQueueWatcher?.(); } catch {}
    if (dirs?.root) {
      try { fs.rmSync(dirs.root, { recursive: true, force: true }); } catch {}
    }
  }
});

test('lock-waitq: 跨项目迁移在目标锁刚释放或目标队列损坏时绝不丢失待续跑条目', async () => {
  let dirs = null;
  let ctrl = null;
  try {
    dirs = makeTempDirs();
    const { locksDir, waitqDir } = dirs;
    fs.writeFileSync(path.join(locksDir, 'alias-proj.lock'), makeLockYaml({ project: 'alias-proj', holders: [] }));
    const lockRealPath = path.join(locksDir, 'proj-real.lock');
    fs.writeFileSync(
      lockRealPath,
      makeLockYaml({
        project: 'proj-real',
        mode: 'exclusive',
        holders: [{ agent: 'antigravity', host: 'host-a', task: 'T-260101-real', scope: '*' }]
      })
    );

    let fakeNow = Date.parse('2026-12-03T12:00:00Z');
    const resumed = [];
    let inspectCount = 0;

    ctrl = createLockWaitQueueController({
      now: () => fakeNow,
      getConfig: () => ({
        enabled: true,
        paused: false,
        locksDir,
        waitQueueDir: waitqDir,
        hostId: 'host-a',
        clientId: 'antigravity',
        dispatchCooldownMs: 500,
        dispatchVerifyWindowMs: 120000,
        verifyIdleGraceMs: 0
      }),
      isConversationBusy: async () => 'idle',
      inspectDispatchedOutcome: async (_item, ctx) => {
        inspectCount += 1;
        if (inspectCount === 1) {
          // Simulate target lock releasing right after conflict detection, before target enqueue commits
          const res = detectLockConflictInReply('仍未开工，proj-real 的独占锁仍被持有，停下等待。', ctx.lockedProjectIds);
          fs.writeFileSync(lockRealPath, makeLockYaml({ project: 'proj-real', holders: [] }));
          return res;
        }
        return { conflict: false, pending: false, mentionedProject: '', reason: 'done' };
      },
      resumeConversation: async (sid, _prompt, entry) => {
        resumed.push({ sid, project: entry.project });
        return { ok: true };
      }
    });

    // Case 1: Target lock released mid-migration -> still enqueued in proj-real, source settled, next tick dispatches
    const enq1 = ctrl.enqueueItem({ project: 'alias-proj', conversationId: 'conv-mig-1', title: 'Mig 1' });
    await ctrl.tickNow();
    assert.equal(resumed.length, 1);

    await ctrl.tickNow();
    const srcAfter1 = readWaitQueueFile(path.join(waitqDir, 'alias-proj.waitq.json')).items.find((x) => x.id === enq1.item.id);
    const dstQueue1 = readWaitQueueFile(path.join(waitqDir, 'proj-real.waitq.json')).items;
    assert.equal(srcAfter1.verifySettled, true);
    assert.equal(srcAfter1.lastError, 'requeued_to_proj-real');
    assert.equal(dstQueue1.length, 1);
    assert.equal(dstQueue1[0].status, 'waiting');

    fakeNow += 6000;
    await ctrl.tickNow();
    assert.equal(resumed.length, 2);
    assert.equal(resumed[1].project, 'proj-real');

    // Case 2: Target waitq file is corrupt -> migration fails -> source item requeues to waiting (NOT lost!)
    fs.writeFileSync(
      lockRealPath,
      makeLockYaml({
        project: 'proj-real',
        mode: 'exclusive',
        holders: [{ agent: 'antigravity', host: 'host-a', task: 'T-260101-real2', scope: '*' }]
      })
    );
    fs.writeFileSync(path.join(waitqDir, 'proj-real.waitq.json'), '{not-valid-json');
    inspectCount = 0;
    const enq2 = ctrl.enqueueItem({ project: 'alias-proj', conversationId: 'conv-mig-2', title: 'Mig 2' });
    fakeNow += 2000;
    await ctrl.tickNow();
    assert.equal(resumed.length, 3);

    await ctrl.tickNow();
    const srcAfter2 = readWaitQueueFile(path.join(waitqDir, 'alias-proj.waitq.json')).items.find((x) => x.id === enq2.item.id);
    assert.equal(srcAfter2.status, 'waiting');
    assert.equal(srcAfter2.lastError, 'target_migrate_failed_requeued');
    assert.equal(srcAfter2.requeuedCount, 1);
  } finally {
    try { ctrl?.stop?.(); } catch {}
    if (dirs?.root) {
      try { fs.rmSync(dirs.root, { recursive: true, force: true }); } catch {}
    }
  }
});

test('lock-waitq HTTP 集成: 旧回复残留忽略、回复延迟不误结算与正常持锁不误回队', async () => {
  let dirs = null;
  let handler = null;
  try {
    dirs = makeTempDirs();
    const { root, locksDir, waitqDir } = dirs;
    const repoA = path.join(root, 'workspaces', 'proj-a');
    fs.mkdirSync(repoA, { recursive: true });
    const lockPath = path.join(locksDir, 'proj-a.lock');

    let fakeNow = Date.parse('2026-12-03T12:00:00Z');
    const rpcCalls = [];
    let messagesScenario = 'stale-only';

    handler = createRemoteHttpHandler(
      {
        port: 0,
        token: 'test-token-http-edge-1234567890a',
        tunnelEnabled: false,
        enabledChannels: { lan: true, tailscale: false, bonjour: false, tunnel: false }
      },
      {
        lockWaitQueueConfig: {
          enabled: true,
          paused: false,
          locksDir,
          waitQueueDir: waitqDir,
          hostId: 'host-a',
          clientId: 'antigravity',
          verifyIdleGraceMs: 0,
          dispatchCooldownMs: 500
        },
        callLanguageServer: async (method, body) => {
          rpcCalls.push({ method, body });
          if (messagesScenario === 'normal-self-lock') {
            fs.writeFileSync(
              lockPath,
              makeLockYaml({
                project: 'proj-a',
                mode: 'exclusive',
                holders: [{
                  agent: 'antigravity',
                  host: 'host-a',
                  task: 'T-260101-self',
                  scope: '*',
                  since: new Date(Date.now() + 5000).toISOString(),
                  expires: '2099-01-01T00:00:00Z'
                }]
              })
            );
          } else {
            fs.writeFileSync(
              lockPath,
              makeLockYaml({
                project: 'proj-a',
                mode: 'exclusive',
                holders: [{
                  agent: 'antigravity',
                  host: 'host-a',
                  task: 'T-260101-race',
                  scope: '*',
                  since: new Date(Date.now() + 5000).toISOString(),
                  expires: '2099-01-01T00:00:00Z'
                }]
              })
            );
          }
          return { ok: true };
        },
        fetchSnapshot: async () => ({
          ok: true,
          sessionId: 'conv-edge-1',
          conversations: [{ id: 'conv-edge-1', status: 'idle', title: 'Edge Task', projectId: 'p-a', workspacePaths: [repoA] }],
          projects: [{ id: 'p-a', name: 'Proj A', path: repoA, workspacePaths: [repoA] }],
          messages: []
        }),
        historyManager: {
          invalidateSession: () => {},
          getMessagesPage: async () => {
            const latestPrompt = rpcCalls.length ? String(rpcCalls[rpcCalls.length - 1]?.body?.items?.[0]?.text || '') : '';
            if (messagesScenario === 'stale-only') {
              return {
                ok: true,
                messages: [
                  { role: 'user', text: '[自动续跑] 项目 proj-a 的执行锁已释放。 [批次:W-old#0]', timestamp: fakeNow - 120000 },
                  { role: 'assistant', text: '已检查当前仓库状态，仍未开工、未修改任何文件。独占锁仍被持有，停下等待。', timestamp: fakeNow - 115000 }
                ]
              };
            }
            if (messagesScenario === 'delayed-empty') {
              return {
                ok: true,
                messages: [
                  { role: 'user', text: '[自动续跑] 项目 proj-a 的执行锁已释放。 [批次:W-old#0]', timestamp: fakeNow - 120000 },
                  { role: 'assistant', text: '仍未开工，独占锁仍被持有。', timestamp: fakeNow - 115000 },
                  { role: 'user', text: latestPrompt }
                ]
              };
            }
            if (messagesScenario === 'delayed-conflict') {
              return {
                ok: true,
                messages: [
                  { role: 'user', text: latestPrompt },
                  { role: 'assistant', text: '已检查当前仓库状态，仍未开工、未修改任何文件。独占锁仍被持有，继续停下等待。' }
                ]
              };
            }
            return {
              ok: true,
              messages: [
                { role: 'user', text: latestPrompt },
                { role: 'assistant', text: '已完成全部修改并提交审核。' }
              ]
            };
          }
        }
      }
    );

    const ctrl = handler.lockWaitQueueController;
    const qPath = path.join(waitqDir, 'proj-a.waitq.json');

    // 1) Stale old conflict reply must NOT trigger false requeue AND must NOT prematurely settle!
    fs.writeFileSync(lockPath, makeLockYaml({ project: 'proj-a', holders: [] }));
    const enq1 = ctrl.enqueueItem({ project: 'proj-a', conversationId: 'conv-edge-1', repo: repoA, title: 'Edge 1' });
    await ctrl.resumeItemNow('proj-a', enq1.item.id);
    assert.equal(rpcCalls.length, 1);

    await ctrl.tickNow();
    let item1 = readWaitQueueFile(qPath).items.find((x) => x.id === enq1.item.id);
    assert.equal(item1.status, 'dispatched');
    assert.equal(item1.verifySettled, false);
    assert.equal(Number(item1.requeuedCount || 0), 0);

    // 2) Delayed reply: prompt appears without assistant text -> stays pending (not settled!)
    messagesScenario = 'delayed-empty';
    await ctrl.tickNow();
    item1 = readWaitQueueFile(qPath).items.find((x) => x.id === enq1.item.id);
    assert.equal(item1.status, 'dispatched');
    assert.equal(item1.verifySettled, false);

    // 3) Delayed conflict reply finally arrives -> requeues back to waiting!
    messagesScenario = 'delayed-conflict';
    await ctrl.tickNow();
    item1 = readWaitQueueFile(qPath).items.find((x) => x.id === enq1.item.id);
    assert.equal(item1.status, 'waiting');
    assert.equal(item1.requeuedCount, 1);

    // 4) Lock clears, item settles/cancels and test normal self-lock + non-conflict reply -> settles without requeue
    ctrl.cancelItem('proj-a', enq1.item.id);
    fs.writeFileSync(lockPath, makeLockYaml({ project: 'proj-a', holders: [] }));
    messagesScenario = 'normal-self-lock';
    const enq2 = ctrl.enqueueItem({ project: 'proj-a', conversationId: 'conv-edge-1', repo: repoA, title: 'Edge 2' });
    await ctrl.tickNow();
    assert.equal(rpcCalls.length, 2);

    await ctrl.tickNow();
    const item2 = readWaitQueueFile(qPath).items.find((x) => x.id === enq2.item.id);
    assert.equal(item2.status, 'dispatched');
    assert.equal(item2.verifySettled, true);
    assert.equal(Number(item2.requeuedCount || 0), 0);
  } finally {
    try { handler?.stopPushWatcher?.(); } catch {}
    try { handler?.stopLockWaitQueueWatcher?.(); } catch {}
    if (dirs?.root) {
      try { fs.rmSync(dirs.root, { recursive: true, force: true }); } catch {}
    }
  }
});

test('detectLockConflictInReply: 忽略否定与澄清锁语句，保留真实阻塞与混合锁冲突识别', () => {
  const lockedIds = ['proj-a', 'proj-real'];

  // 1. 纯澄清/否定语句不得误判为锁冲突或触发跨仓迁移
  const clarify1 = detectLockConflictInReply(
    '本对话目标仓库并非 proj-a，本次仅做只读分析，暂未改动代码，未申请仓库锁，也没有锁冲突，无需加锁，不涉及项目锁占用。',
    lockedIds
  );
  assert.equal(clarify1.conflict, false);
  assert.equal(clarify1.mentionedProject, '');

  const clarify2 = detectLockConflictInReply(
    '说明：当前未遇到锁冲突，并未发生撞锁，也未持有独占锁，因此暂不修改任何文件。',
    lockedIds
  );
  assert.equal(clarify2.conflict, false);

  // 2. 混合句子（前句否定 + 后句真实锁阻塞）必须仍判 conflict=true 并准确提取目标项目
  const mixedReal = detectLockConflictInReply(
    '本对话尚未加锁，但检测到 proj-real 的独占锁仍被 T-261201-9999 持有，无法获取仓库锁且未强行抢锁，暂未改动代码，已先停下等待释放。',
    lockedIds
  );
  assert.equal(mixedReal.conflict, true);
  assert.equal(mixedReal.mentionedProject, 'proj-real');

  // 3. "没有获取到仓库锁" 为真实抢锁失败，不得被否定规则误剥离
  const acqFail = detectLockConflictInReply(
    '当前没有获取到 proj-a 的仓库锁，暂不修改文件，保持等待。',
    lockedIds
  );
  assert.equal(acqFail.conflict, true);
  assert.equal(acqFail.mentionedProject, 'proj-a');
});
