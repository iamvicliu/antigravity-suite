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

  const waitqCssStart = html.indexOf('.waitq-top-count{');
  const waitqCssEnd = html.indexOf('.waitq-enq-btn{');
  assert.ok(waitqCssStart > 0 && waitqCssEnd > waitqCssStart);
  const waitqCssSlice = html.slice(waitqCssStart, waitqCssEnd + 200);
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
