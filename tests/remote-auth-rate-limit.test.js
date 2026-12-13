'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const { createRemoteHttpHandler } = require('../mobile-remote');

function makeTempStateDir(prefix = 'ag-auth-rl-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function invokeHttp(handler, { method = 'GET', url = '/', headers = {}, remoteAddress = '127.0.0.1' } = {}) {
  return new Promise((resolve) => {
    const chunks = [];
    const headerBag = new Map();
    let statusCode = 200;
    const req = {
      method,
      url,
      headers: {
        host: '127.0.0.1:18765',
        ...headers
      },
      socket: { remoteAddress },
      on(ev, cb) {
        if (ev === 'end') setImmediate(cb);
      },
      destroy() {}
    };
    const res = {
      setHeader(k, v) {
        headerBag.set(String(k).toLowerCase(), v);
      },
      getHeader(k) {
        return headerBag.get(String(k).toLowerCase());
      },
      writeHead(code, extraHeaders) {
        statusCode = code;
        if (extraHeaders && typeof extraHeaders === 'object') {
          for (const [k, v] of Object.entries(extraHeaders)) {
            headerBag.set(String(k).toLowerCase(), v);
          }
        }
      },
      end(chunk) {
        if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
        const rawBuf = Buffer.concat(chunks);
        const text = rawBuf.toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch { json = null; }
        resolve({ statusCode, headers: headerBag, rawBuf, text, json });
      }
    };
    handler(req, res);
  });
}

function makeTestHandler(tmpDir, token = 'tok-valid-demo-0001-abcdef123456') {
  const cfg = {
    enabled: true,
    port: 18765,
    token,
    tunnelEnabled: true,
    tunnelMode: 'external',
    tunnelHostname: 'https://demo.example.com',
    enabledChannels: { lan: true, tailscale: true, bonjour: true, tunnel: true }
  };
  fs.writeFileSync(path.join(tmpDir, 'remote-config.json'), JSON.stringify(cfg));
  return createRemoteHttpHandler(cfg, {
    fetchSnapshot: async () => ({ ok: true, status: 'idle', messages: [] }),
    execAction: async () => ({ ok: true }),
    catalogOptions: { stateDir: tmpDir }
  });
}

test('远程鉴权防误封: 空口令与重复同一错误口令不锁 IP，12 个不同错误口令立即触发 429 且防暴力破解未弱化', async () => {
  const tmpDir = makeTempStateDir();
  const prevState = process.env.AG_CONTEXT_METER_STATE_DIR;
  const prevMeter = process.env.AG_METER_STATE_DIR;
  process.env.AG_CONTEXT_METER_STATE_DIR = tmpDir;
  process.env.AG_METER_STATE_DIR = tmpDir;

  let handler = null;
  try {
    const validToken = 'tok-valid-demo-0001-abcdef123456';
    handler = makeTestHandler(tmpDir, validToken);

    // 1. 静态图标与 robots.txt 无需认证且返回 200（含 HEAD）
    for (const staticPath of ['/favicon.ico', '/apple-touch-icon.png', '/apple-touch-icon-180x180.png', '/apple-touch-icon-precomposed.png', '/robots.txt']) {
      const rGet = await invokeHttp(handler, {
        method: 'GET',
        url: staticPath,
        headers: { 'cf-connecting-ip': '198.51.100.10' }
      });
      assert.equal(rGet.statusCode, 200, `${staticPath} GET 应返回 200`);
      assert.ok(rGet.rawBuf.length > 0, `${staticPath} 应返回非空内容`);
      const rHead = await invokeHttp(handler, {
        method: 'HEAD',
        url: staticPath,
        headers: { 'cf-connecting-ip': '198.51.100.10' }
      });
      assert.equal(rHead.statusCode, 200, `${staticPath} HEAD 应返回 200`);
      assert.equal(rHead.rawBuf.length, 0, `${staticPath} HEAD 不应返回响应体`);
    }
    const robots = await invokeHttp(handler, { url: '/robots.txt' });
    assert.match(robots.text, /Disallow:\s*\//);

    // 2. 连续 20 次无口令请求均返回 401，但绝不触发 429 误封
    for (let i = 0; i < 20; i += 1) {
      const r = await invokeHttp(handler, {
        url: i % 2 === 0 ? '/api/snapshot' : '/',
        headers: { 'cf-connecting-ip': '198.51.100.10' }
      });
      assert.equal(r.statusCode, 401);
    }
    const okAfterMissing = await invokeHttp(handler, {
      url: '/api/ping',
      headers: { 'cf-connecting-ip': '198.51.100.10', 'x-ag-remote-token': validToken }
    });
    assert.equal(okAfterMissing.statusCode, 200, '大量空口令 401 不应连坐封锁同出口 IP 合法会话');

    // 3. 同一过期错误口令连续重试 20 次均返回 401，去重计数仅为 1，绝不连坐封锁同 IP 合法会话
    for (let i = 0; i < 20; i += 1) {
      const r = await invokeHttp(handler, {
        url: '/api/snapshot',
        headers: {
          'cf-connecting-ip': '198.51.100.11',
          'x-ag-remote-token': 'tok-stale-old-device-9999'
        }
      });
      assert.equal(r.statusCode, 401);
    }
    const okAfterStaleLoop = await invokeHttp(handler, {
      url: '/api/ping',
      headers: { 'cf-connecting-ip': '198.51.100.11', 'x-ag-remote-token': validToken }
    });
    assert.equal(okAfterStaleLoop.statusCode, 200, '旧设备反复重试同一过期口令不应锁死同出口 IP');

    // 4. 60 秒内 12 个不同错误口令 -> 第 13 次请求立即触发 429（即使携带正确口令也必须被 429 拦截）
    const attackerIp = '203.0.113.20';
    for (let i = 1; i <= 12; i += 1) {
      const r = await invokeHttp(handler, {
        url: '/api/ping',
        headers: { 'cf-connecting-ip': attackerIp, 'x-ag-remote-token': `tok-guess-${i}` }
      });
      assert.equal(r.statusCode, 401, `第 ${i} 次不同错误尝试应返回 401`);
    }

    // 4a. API 请求命中 429 返回结构化 JSON 与动态 Retry-After
    const apiBlocked = await invokeHttp(handler, {
      url: '/api/ping',
      headers: { 'cf-connecting-ip': attackerIp, 'x-ag-remote-token': validToken }
    });
    assert.equal(apiBlocked.statusCode, 429, '满 12 个不同错误口令后，即使正确口令也须先被 429 拦截');
    assert.match(String(apiBlocked.headers.get('content-type') || ''), /application\/json/);
    const retrySec = Number(apiBlocked.headers.get('retry-after'));
    assert.ok(retrySec >= 1 && retrySec <= 60, `Retry-After 应在 1..60 秒之间，实际=${retrySec}`);
    assert.equal(apiBlocked.json?.ok, false);
    assert.equal(apiBlocked.json?.rateLimited, true);
    assert.equal(apiBlocked.json?.retryAfterSec, retrySec);

    // 4b. 浏览器 HTML 导航命中 429 返回友好倒计时自动重试页（符合紫色主调与 iOS/iPadOS PWA 防蒙版规范）
    const htmlBlocked = await invokeHttp(handler, {
      url: `/?token=${validToken}`,
      headers: {
        'cf-connecting-ip': attackerIp,
        accept: 'text/html,application/xhtml+xml,*/*;q=0.8'
      }
    });
    assert.equal(htmlBlocked.statusCode, 429);
    assert.match(String(htmlBlocked.headers.get('content-type') || ''), /text\/html/);
    assert.ok(htmlBlocked.text.includes('<!DOCTYPE html>'));
    assert.ok(htmlBlocked.text.includes('配对口令暂时限流'));
    assert.ok(htmlBlocked.text.includes('ios-top-shield'), '429 页面应包含 iOS/iPadOS 实体顶帽');
    assert.ok(htmlBlocked.text.includes('viewport-fit=cover'));
    assert.ok(htmlBlocked.text.includes('apple-mobile-web-app-capable'));
    assert.equal(htmlBlocked.text.includes('apple-mobile-web-app-status-bar-style'), false, '禁止写入 apple-mobile-web-app-status-bar-style');
    assert.ok(htmlBlocked.text.includes('#a78bfa') && htmlBlocked.text.includes('#7c3aed'), '429 页面应遵循项目紫色主调');
    assert.equal(htmlBlocked.text.includes('#38bdf8'), false, '禁止硬编码非主题天蓝色');
    assert.equal(htmlBlocked.text.includes('#10b981'), false, '禁止硬编码非主题绿色');
    const scripts = [...htmlBlocked.text.matchAll(/<script>([\s\S]*?)<\/script>/g)];
    assert.equal(scripts.length, 2, '429 HTML 应含首屏主题脚本与倒计时脚本');
    for (let i = 0; i < scripts.length; i += 1) {
      assert.doesNotThrow(() => new vm.Script(scripts[i][1], { filename: `rate-limit-inline-${i}.js` }));
    }

    // 4c. 其他出口 IP 不受攻击者 IP 封锁影响
    const otherIpOk = await invokeHttp(handler, {
      url: '/api/ping',
      headers: { 'cf-connecting-ip': '192.0.2.30', 'x-ag-remote-token': validToken }
    });
    assert.equal(otherIpOk.statusCode, 200);

    // 5. /api/debug/memory 脱敏诊断环缓不含明文 IP 与明文错误口令
    const dbg = await invokeHttp(handler, {
      url: '/api/debug/memory',
      headers: { 'cf-connecting-ip': '192.0.2.30', 'x-ag-remote-token': validToken }
    });
    assert.equal(dbg.statusCode, 200);
    const rlDiag = dbg.json?.caches?.http?.authRateLimit;
    assert.ok(rlDiag && Array.isArray(rlDiag.recentFailures));
    assert.ok(rlDiag.recentFailures.length > 0 && rlDiag.recentFailures.length <= 20);
    const diagStr = JSON.stringify(rlDiag);
    assert.equal(diagStr.includes(attackerIp), false, '诊断环缓严禁回显明文 IP');
    assert.equal(diagStr.includes('tok-guess-1'), false, '诊断环缓严禁回显明文错误口令');
    assert.equal(diagStr.includes(validToken), false, '诊断环缓严禁回显明文有效口令');
    assert.ok(rlDiag.recentFailures.some((e) => e.kind === 'rate_limited'));
    assert.ok(rlDiag.recentFailures.some((e) => e.kind === 'invalid_token' && /^[a-f0-9]{8}$/.test(e.tokenHash)));
  } finally {
    try { handler?.stopPushWatcher?.(); } catch {}
    try { handler?.stopLockWaitQueueWatcher?.(); } catch {}
    if (prevState === undefined) delete process.env.AG_CONTEXT_METER_STATE_DIR;
    else process.env.AG_CONTEXT_METER_STATE_DIR = prevState;
    if (prevMeter === undefined) delete process.env.AG_METER_STATE_DIR;
    else process.env.AG_METER_STATE_DIR = prevMeter;
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});

test('远程鉴权自愈: X-AG-Remote-Token 请求头鉴权成功且缺失 Cookie 时自动补种 HttpOnly Cookie', async () => {
  const tmpDir = makeTempStateDir('ag-cookie-heal-');
  const prevState = process.env.AG_CONTEXT_METER_STATE_DIR;
  const prevMeter = process.env.AG_METER_STATE_DIR;
  process.env.AG_CONTEXT_METER_STATE_DIR = tmpDir;
  process.env.AG_METER_STATE_DIR = tmpDir;

  let handler = null;
  let srv = null;
  try {
    const validToken = 'tok-header-heal-0002-abcdef123456';
    handler = makeTestHandler(tmpDir, validToken);
    srv = http.createServer(handler);
    await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
    const { port } = srv.address();

    const doReq = (reqPath, headers = {}) => new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, path: reqPath, method: 'GET', headers }, (res) => {
        const bufs = [];
        res.on('data', (c) => bufs.push(c));
        res.on('end', () => resolve({
          statusCode: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(bufs).toString('utf8')
        }));
      });
      req.on('error', reject);
      req.end();
    });

    // 1. 仅凭 X-AG-Remote-Token（HTTPS 反代下且无 Cookie）应自动补种带 Secure 的 HttpOnly Cookie
    const r1 = await doReq('/api/ping', {
      'X-AG-Remote-Token': validToken,
      'X-Forwarded-Proto': 'https'
    });
    assert.equal(r1.statusCode, 200);
    const setCookies1 = Array.isArray(r1.headers['set-cookie']) ? r1.headers['set-cookie'] : [];
    assert.ok(setCookies1.some((c) => c.includes(`ag_remote_token=${validToken}`) && c.includes('HttpOnly') && c.includes('SameSite=Lax') && c.includes('Secure')));

    // 2. 已携带匹配的 ag_remote_token Cookie 时不再重复下发 Set-Cookie
    const r2 = await doReq('/api/ping', {
      'X-AG-Remote-Token': validToken,
      'X-Forwarded-Proto': 'https',
      Cookie: `ag_remote_token=${validToken}`
    });
    assert.equal(r2.statusCode, 200);
    assert.equal(r2.headers['set-cookie'], undefined, '已有匹配 Cookie 时无需重复下发 Set-Cookie');

    // 3. 携带旧/错 Cookie + 正确 Header 时自动覆写修正为新 Cookie
    const r3 = await doReq('/api/ping', {
      'X-AG-Remote-Token': validToken,
      Cookie: 'ag_remote_token=tok-expired-0000'
    });
    assert.equal(r3.statusCode, 200);
    const setCookies3 = Array.isArray(r3.headers['set-cookie']) ? r3.headers['set-cookie'] : [];
    assert.ok(setCookies3.some((c) => c.includes(`ag_remote_token=${validToken}`) && c.includes('HttpOnly')));
  } finally {
    try { srv?.closeAllConnections?.(); } catch {}
    try { if (srv) await new Promise((resolve) => srv.close(() => resolve())); } catch {}
    try { handler?.stopPushWatcher?.(); } catch {}
    try { handler?.stopLockWaitQueueWatcher?.(); } catch {}
    if (prevState === undefined) delete process.env.AG_CONTEXT_METER_STATE_DIR;
    else process.env.AG_CONTEXT_METER_STATE_DIR = prevState;
    if (prevMeter === undefined) delete process.env.AG_METER_STATE_DIR;
    else process.env.AG_METER_STATE_DIR = prevMeter;
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});
