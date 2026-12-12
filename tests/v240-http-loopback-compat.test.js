'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');

const { resolveActiveCdpTarget } = require('../asar-engine');
const { collect, collectTurnStats } = require('../meter-collector');

function startMockCdpServer(pages) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify(pages));
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      resolve({
        server,
        port: server.address().port,
        close: () => new Promise((r) => {
          try { server.closeAllConnections?.(); } catch {}
          server.close(() => r());
        })
      });
    });
  });
}

test('asar-engine.resolveActiveCdpTarget 兼容 v2.40.0 http://127.0.0.1 与 <=v2.39.0 https://127.0.0.1 且拦截非回环页面', async () => {
  const prevAppData = process.env.APPDATA;
  const prevCdpPort = process.env.AG_CDP_PORT;
  const tmpAppData = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-v240-cdp-'));
  let mockHttp = null;
  let mockHttps = null;
  try {
    process.env.APPDATA = tmpAppData;
    const httpUrl = 'http://127.0.0.1:62176/c/00000000-0000-0000-0000-000000000001';
    mockHttp = await startMockCdpServer([
      { id: 'splash', type: 'page', title: 'splash', url: 'data:text/html,loading' },
      { id: 'ext', type: 'page', title: 'external', url: 'http://example.com:62176/c/1' },
      { id: 'bg', type: 'background_page', title: 'bg', url: 'http://127.0.0.1:62176/bg' },
      { id: 'main-v240', type: 'page', title: 'Antigravity v2.40.0', url: httpUrl, webSocketDebuggerUrl: 'ws://127.0.0.1:62171/devtools/page/main-v240' }
    ]);
    process.env.AG_CDP_PORT = String(mockHttp.port);
    const resHttp = await resolveActiveCdpTarget({ timeoutMs: 1200 });
    assert.equal(resHttp.port, mockHttp.port);
    assert.equal(resHttp.targets.length, 1);
    assert.equal(resHttp.targets[0].id, 'main-v240');
    assert.equal(resHttp.targets[0].url, httpUrl);
    await mockHttp.close();
    mockHttp = null;

    const httpsUrl = 'https://127.0.0.1:55432/c/00000000-0000-0000-0000-000000000002';
    mockHttps = await startMockCdpServer([
      { id: 'main-v239', type: 'page', title: 'Antigravity v2.39.0', url: httpsUrl, webSocketDebuggerUrl: 'ws://127.0.0.1:55430/devtools/page/main-v239' }
    ]);
    process.env.AG_CDP_PORT = String(mockHttps.port);
    const resHttps = await resolveActiveCdpTarget({ timeoutMs: 1200 });
    assert.equal(resHttps.port, mockHttps.port);
    assert.equal(resHttps.targets.length, 1);
    assert.equal(resHttps.targets[0].id, 'main-v239');
  } finally {
    if (mockHttp) await mockHttp.close().catch(() => {});
    if (mockHttps) await mockHttps.close().catch(() => {});
    if (prevAppData === undefined) delete process.env.APPDATA;
    else process.env.APPDATA = prevAppData;
    if (prevCdpPort === undefined) delete process.env.AG_CDP_PORT;
    else process.env.AG_CDP_PORT = prevCdpPort;
    fs.rmSync(tmpAppData, { recursive: true, force: true });
  }
});

test('meter-collector.collect 与 collectTurnStats 允许 http://127.0.0.1 且继续拦截非回环或非法协议', async () => {
  const sampleId = '00000000-0000-0000-0000-000000000010';
  for (const badOrigin of [
    'http://example.com:62176',
    'https://localhost:62176',
    'file://127.0.0.1:62176',
    'ftp://127.0.0.1:21',
    'http://127.0.0.1'
  ]) {
    await assert.rejects(() => collect(badOrigin, sampleId), /无效本机会话/, `collect 必须拦截 ${badOrigin}`);
    await assert.rejects(() => collectTurnStats(badOrigin, sampleId), /无效本机会话/, `collectTurnStats 必须拦截 ${badOrigin}`);
  }

  let server = null;
  try {
    server = http.createServer((req, res) => {
      if (req.method === 'GET') {
        res.setHeader('Content-Type', 'text/html');
        res.end('<script>window.__APP_CONFIG__={"csrfToken":"test-token"};</script>');
        return;
      }
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ trajectory: { steps: [] }, generatorMetadata: [] }));
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const httpOrigin = `http://127.0.0.1:${server.address().port}`;
    const turnRes = await collectTurnStats(httpOrigin, sampleId, { force: true });
    assert.equal(turnRes.ok, true);
    const collectRes = await collect(httpOrigin, sampleId, { force: true });
    assert.equal(collectRes.conversation, sampleId);
  } finally {
    if (server) {
      try { server.closeAllConnections?.(); } catch {}
      await new Promise((r) => server.close(() => r()));
    }
  }
});

test('src/renderer/main.js、meter-renderer.js 与 cdp-bridge.js 兼容 http/https 127.0.0.1 且不放宽外域', () => {
  const root = path.resolve(__dirname, '..');
  const mainJs = fs.readFileSync(path.join(root, 'src/renderer/main.js'), 'utf8');
  const builtJs = fs.readFileSync(path.join(root, 'meter-renderer.js'), 'utf8');
  const cdpBridgeJs = fs.readFileSync(path.join(root, 'src/remote/server/cdp-bridge.js'), 'utf8');

  const expectedGuard = "if ((location.protocol !== 'https:' && location.protocol !== 'http:') || location.hostname !== '127.0.0.1') return;";
  assert.ok(mainJs.includes(expectedGuard), 'src/renderer/main.js 应允许 127.0.0.1 的 http:/https: 协议');
  assert.ok(builtJs.includes(expectedGuard), 'meter-renderer.js 构建产物应包含更新后的协议守卫');
  assert.ok(cdpBridgeJs.includes('/^https?:\\/\\/127\\.0\\.0\\.1:\\d+\\//.test(url)'), 'cdp-bridge.js 应允许 http:// 与 https:// 127.0.0.1 窗口');
});
