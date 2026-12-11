'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const remoteUi = require('../src/remote/ui');
const remoteServer = require('../src/remote/server');
const mobileRemote = require('../mobile-remote');
const { COMMON_FILES } = require('../scripts/package-release');

test('src/remote/ui: 所有声明的静态资源与按域拆分脚本文件均存在且非空', () => {
  assert.ok(Array.isArray(remoteUi.UI_ASSET_FILES) && remoteUi.UI_ASSET_FILES.length >= 15);
  for (const relPath of remoteUi.UI_ASSET_FILES) {
    const absPath = path.join(ROOT, relPath);
    assert.ok(fs.existsSync(absPath), `缺少前端拆分资源文件: ${relPath}`);
    const content = fs.readFileSync(absPath, 'utf8');
    assert.ok(content.trim().length > 0, `前端拆分资源文件不应为空: ${relPath}`);
  }
});

test('src/remote/ui: 运行时拼装的移动端主 HTML、SW、Manifest、SVG 与未授权页完整且无占位符残留', () => {
  remoteUi.clearRemoteUiCache();

  const iconSvg = remoteUi.buildMobileIconSvg();
  assert.ok(iconSvg.startsWith('<svg ') && iconSvg.includes('</svg>'), 'icon.svg 应为有效 SVG');

  const manifestRaw = mobileRemote.buildManifestJson();
  const manifest = JSON.parse(manifestRaw);
  assert.equal(manifest.short_name, 'AG Remote');
  assert.equal(manifest.display, 'standalone');

  const swJs = mobileRemote.buildServiceWorkerJs();
  assert.doesNotThrow(() => new vm.Script(swJs, { filename: 'sw.js' }), 'sw.js 语法必须合法');
  assert.ok(swJs.includes('ag-remote-recovery-v1'), 'sw.js 应包含恢复缓存键');

  const unauthHtml = remoteUi.buildUnauthorizedHtml();
  assert.ok(unauthHtml.includes('<!DOCTYPE html>') && unauthHtml.includes('ag-context-meter remote'));

  const appHtml = mobileRemote.buildMobileAppHtml();
  assert.ok(appHtml.startsWith('<!DOCTYPE html>'), '主 HTML 应以 DOCTYPE 开头');
  assert.ok(appHtml.endsWith('</html>'), '主 HTML 应以 </html> 结尾');

  const forbiddenPlaceholders = [
    '/* @INJECT_STYLES */',
    '/* @INJECT_SCRIPT */',
    '{{MOBILE_UI_VERSION}}',
    '{{DT:',
    '{{LT:',
    '__AG_DEFAULT_CLIENT_QUICK_PROMPTS__',
    '__AG_CLIENT_BUILTIN_POOL_DEFS__',
    '__AG_SANDBOX_HOST_TOKEN_FALLBACKS__',
    '__AG_CLIENT_BUILTIN_SLASH__'
  ];
  for (const token of forbiddenPlaceholders) {
    assert.equal(appHtml.includes(token), false, `拼装后的主 HTML 不应残留占位符: ${token}`);
  }

  // 校验主脚本整体语法合法（无转义遗漏或拼接错位）
  const scriptMatches = [...appHtml.matchAll(/<script(?:\s+[^>]*)?>([\s\S]*?)<\/script>/g)];
  assert.ok(scriptMatches.length >= 2, '主 HTML 应至少包含 theme-boot 与主应用两段 script');
  for (let i = 0; i < scriptMatches.length; i++) {
    const code = scriptMatches[i][1];
    assert.doesNotThrow(
      () => new vm.Script(code, { filename: `mobile-app-inline-${i}.js` }),
      `主 HTML 第 ${i + 1} 段内联脚本存在语法错误`
    );
  }
});

test('src/remote/ui: 主题变量与服务端注入常量正确落地，向后兼容导出不缺失', () => {
  assert.equal(mobileRemote.REMOTE_HOST_THEME_TOKENS, remoteUi.REMOTE_HOST_THEME_TOKENS);
  assert.equal(mobileRemote.SANDBOX_TAILWIND_CDN_URL, remoteUi.SANDBOX_TAILWIND_CDN_URL);

  const html = mobileRemote.buildMobileAppHtml();
  assert.ok(html.includes(`--accent:${remoteUi.REMOTE_HOST_THEME_TOKENS.dark['--accent']};`));
  assert.ok(html.includes(`--accent:${remoteUi.REMOTE_HOST_THEME_TOKENS.light['--accent']};`));
  assert.ok(html.includes('const DEFAULT_CLIENT_QUICK_PROMPTS = ['));
  assert.ok(html.includes('const CLIENT_BUILTIN_POOL_DEFS = ['));
  assert.ok(html.includes('const SANDBOX_HOST_TOKEN_FALLBACKS = {'));
  assert.ok(html.includes('const CLIENT_BUILTIN_SLASH = ['));
});

test('发布打包清单同步: package-release.js 与 package-release.py 均包含全部 src/remote/ui 文件', () => {
  for (const relPath of remoteUi.UI_ASSET_FILES) {
    assert.ok(COMMON_FILES.includes(relPath), `package-release.js COMMON_FILES 缺少 ${relPath}`);
  }
  for (const relPath of remoteServer.SERVER_MODULE_FILES) {
    assert.ok(COMMON_FILES.includes(relPath), `package-release.js COMMON_FILES 缺少 ${relPath}`);
  }

  const pyOut = execFileSync(
    'python3',
    [
      '-c',
      'import json, sys; sys.path.insert(0, "scripts"); import importlib.util; '
      + 'spec = importlib.util.spec_from_file_location("pkg_rel", "scripts/package-release.py"); '
      + 'mod = importlib.util.module_from_spec(spec); spec.loader.exec_module(mod); '
      + 'print(json.dumps(mod.COMMON_FILES))'
    ],
    { cwd: ROOT, encoding: 'utf8' }
  );
  const pyFiles = JSON.parse(pyOut);
  for (const relPath of remoteUi.UI_ASSET_FILES) {
    assert.ok(pyFiles.includes(relPath), `package-release.py COMMON_FILES 缺少 ${relPath}`);
  }
  for (const relPath of remoteServer.SERVER_MODULE_FILES) {
    assert.ok(pyFiles.includes(relPath), `package-release.py COMMON_FILES 缺少 ${relPath}`);
  }
});

test('src/remote/server: 所有后端拆分模块存在、语法合法、严格无循环依赖且 mobile-remote 导出完整', () => {
  assert.ok(Array.isArray(remoteServer.SERVER_MODULE_FILES) && remoteServer.SERVER_MODULE_FILES.length >= 10);
  const graph = new Map();
  for (const relPath of remoteServer.SERVER_MODULE_FILES) {
    const absPath = path.join(ROOT, relPath);
    assert.ok(fs.existsSync(absPath), `缺少后端拆分模块: ${relPath}`);
    const content = fs.readFileSync(absPath, 'utf8');
    assert.ok(content.trim().length > 0, `后端拆分模块不应为空: ${relPath}`);
    assert.doesNotThrow(() => new vm.Script(content, { filename: relPath }), `后端模块语法错误: ${relPath}`);

    const deps = [];
    for (const m of content.matchAll(/require\(\s*['"](\.\/[^'"]+)['"]\s*\)/g)) {
      const target = m[1].endsWith('.js') ? m[1] : `${m[1]}.js`;
      deps.push(path.posix.normalize(path.posix.join(path.posix.dirname(relPath), target)));
    }
    graph.set(relPath, deps);
  }

  // DFS 拓扑环检测：严禁 src/remote/server/ 内部出现循环依赖
  const state = new Map(); // 0=unvisited, 1=visiting, 2=done
  const dfs = (node, trail) => {
    state.set(node, 1);
    for (const next of (graph.get(node) || [])) {
      if (!graph.has(next)) continue;
      if (state.get(next) === 1) {
        assert.fail(`检测到后端模块循环依赖: ${[...trail, next].join(' -> ')}`);
      }
      if (!state.get(next)) dfs(next, [...trail, next]);
    }
    state.set(node, 2);
  };
  for (const node of graph.keys()) {
    if (!state.get(node)) dfs(node, [node]);
  }

  // 校验 mobile-remote.js 薄入口行数与全部 130 项基线导出键名及类型精确一致
  const entryLines = fs.readFileSync(path.join(ROOT, 'mobile-remote.js'), 'utf8').split('\n').length;
  assert.ok(entryLines < 250, `mobile-remote.js 应保持薄入口 (<250 行)，当前 ${entryLines} 行`);

  const EXPECTED_MOBILE_REMOTE_EXPORTS = {
    DEFAULT_REMOTE_PORT: 'number',
    loadOrCreateRemoteConfig: 'function',
    saveRemoteTunnelConfig: 'function',
    saveRemoteLockWaitQueueConfig: 'function',
    resumeRemoteConversation: 'function',
    extractCloudflareTunnelToken: 'function',
    validateCloudflareTunnelToken: 'function',
    validateTunnelHostname: 'function',
    normalizeTunnelHostname: 'function',
    validateTailscaleCustomHost: 'function',
    normalizeTailscaleCustomHost: 'function',
    getCloudflaredInstallGuide: 'function',
    resolveCloudflaredBinary: 'function',
    createCloudflareTunnelController: 'function',
    isAllowedPrivateAddress: 'function',
    isAllowedPrivateOrigin: 'function',
    detectRequestChannel: 'function',
    parseTailscalePingOutput: 'function',
    getLocalHostIpSet: 'function',
    isIpInLocalPhysicalLanSubnet: 'function',
    probeClientPrivateReachability: 'function',
    clearPairedDevicesForTests: 'function',
    DEFAULT_REMOTE_DISPLAY_CONFIG: 'object',
    sanitizeRemoteDisplayConfig: 'function',
    DEFAULT_REMOTE_QUICK_PROMPTS: 'object',
    REMOTE_BUILTIN_POOL_DEFS: 'object',
    sanitizeRemoteQuickPool: 'function',
    sanitizeRemoteQuickPromptsList: 'function',
    sanitizeRemoteSettingsPatch: 'function',
    buildRemoteQuickPrompts: 'function',
    resolveCachedRemoteUiPrefs: 'function',
    invalidateRemoteSettingsCache: 'function',
    clearRemoteUiPrefsCacheForTests: 'function',
    getRemoteClientSession: 'function',
    clearRemoteClientSessionsForTests: 'function',
    buildIsolatedDraftSnapshot: 'function',
    enumerateLocalAddresses: 'function',
    encodeEndpointsParam: 'function',
    decodeEndpointsParam: 'function',
    buildFusedPairingUrl: 'function',
    encodeQrCodeMatrix: 'function',
    renderTerminalQr: 'function',
    renderQrSvg: 'function',
    clearQrSvgCache: 'function',
    buildMobileAppHtml: 'function',
    extractCompactUsageSummary: 'function',
    REMOTE_HOST_THEME_TOKENS: 'object',
    SANDBOX_TAILWIND_CDN_URL: 'string',
    resolveSafeAgentEmbedTarget: 'function',
    buildManifestJson: 'function',
    buildServiceWorkerJs: 'function',
    normalizeTrajectoryStatus: 'function',
    statusToLabel: 'function',
    renderSafeMarkdownToHtml: 'function',
    isStepWaitingForUser: 'function',
    extractInteractionsFromTrajectorySteps: 'function',
    buildCascadeUserInteractionRequest: 'function',
    extractMessagesFromTrajectorySteps: 'function',
    extractSubagentsAndTasksFromSteps: 'function',
    inspectTrajectoryTailActivity: 'function',
    mergeSubagentsWithHints: 'function',
    extractQueuedMessagesFromTrajectorySteps: 'function',
    extractPendingPromptsFromTrajectorySteps: 'function',
    extractPendingAgentMessagesFromUpdate: 'function',
    extractTrajectoryUserAttachments: 'function',
    extractRawMediaEntriesFromUserInput: 'function',
    buildQueuedStepMediaSig: 'function',
    materializeQueuedAttachmentsForEdit: 'function',
    stripDisplayMediaSuffixFromQueuedText: 'function',
    classifyLanguageServerRpcError: 'function',
    mergeUniqueQueuedLists: 'function',
    collapseConsecutiveDomThinking: 'function',
    normPlainMatchText: 'function',
    mergeTrajectoryAndDomMessages: 'function',
    matchWorkspaceToProjectId: 'function',
    resolveProductionMediaAllowedRoots: 'function',
    resolveMediaAllowedRoots: 'function',
    resolveSafeLocalMediaPath: 'function',
    listSafeProjectTree: 'function',
    buildComposerCompletions: 'function',
    readSafeTextFilePreview: 'function',
    createSessionCatalogStore: 'function',
    createConversationHistoryManager: 'function',
    enrichSnapshotWithCatalog: 'function',
    listCatalogConversations: 'function',
    setCatalogProjectOrder: 'function',
    getConversationMessagesPage: 'function',
    warmConversationSession: 'function',
    isSensitiveHostPath: 'function',
    resolveAllowedHostRoots: 'function',
    assertSafeHostDirectoryPath: 'function',
    listHostDirectories: 'function',
    createHostSubdirectory: 'function',
    collectSafePreboundProjectFolders: 'function',
    createRemoteProject: 'function',
    readRemoteProjectDetail: 'function',
    updateRemoteProject: 'function',
    validateRemoteConversationId: 'function',
    isRpcMethodFallbackableError: 'function',
    updateRemoteConversation: 'function',
    deleteRemoteConversation: 'function',
    listArchivedRemoteConversations: 'function',
    isSideQuestionTrajectory: 'function',
    sliceSideQuestionOwnSteps: 'function',
    listSideQuestionsForParent: 'function',
    fetchSideQuestionDetail: 'function',
    createSideQuestion: 'function',
    sendSideQuestionMessage: 'function',
    stopSideQuestion: 'function',
    deleteSideQuestion: 'function',
    evalInCdpTarget: 'function',
    evalInPickedTarget: 'function',
    buildEnrichFallbackSnapshot: 'function',
    fetchSnapshotFromTarget: 'function',
    performActionInTarget: 'function',
    acceptsGzipEncoding: 'function',
    readJsonBody: 'function',
    createRemoteHttpHandler: 'function',
    recordPairedDeviceAccess: 'function',
    getPairedDevicesSummary: 'function',
    startMobileRemoteServer: 'function',
    resolveEmptyCloudflaredConfigPath: 'function',
    buildRemoteInfo: 'function',
    shouldSkipTailscaleCliProbe: 'function',
    resolveTailscaleCliCandidates: 'function',
    detectHostIdentityMeta: 'function',
    ensureTailscaleServeHttps: 'function',
    cleanupTailscaleServeHttps: 'function',
    collectFusedEndpointDescriptor: 'function',
    printRemoteCli: 'function'
  };

  const actualExportMap = {};
  for (const k of Object.keys(mobileRemote)) {
    actualExportMap[k] = typeof mobileRemote[k];
  }
  assert.deepEqual(
    Object.keys(actualExportMap).sort(),
    Object.keys(EXPECTED_MOBILE_REMOTE_EXPORTS).sort(),
    'mobile-remote.js 导出键集合必须与重构前 130 项基线完全一致'
  );
  assert.deepEqual(
    actualExportMap,
    EXPECTED_MOBILE_REMOTE_EXPORTS,
    'mobile-remote.js 每个导出项的 typeof 必须与重构前基线逐项一致'
  );
});

test('src/remote/server: 删除入口 require.cache 重载时新旧实例状态、旧 HTTP handler 与全部缓存完全隔离', async () => {
  const entryPath = require.resolve('../mobile-remote');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-reload-iso-'));
  const prevStateDir = process.env.AG_METER_STATE_DIR;
  const prevCtxStateDir = process.env.AG_CONTEXT_METER_STATE_DIR;
  const prevCfBin = process.env.AG_CLOUDFLARED_BIN;

  const sendSnapReq = (port, token, clientId, ua = 'Mozilla/5.0 (iPhone)') => new Promise((resolve, reject) => {
    const req = http.request({
      host: '127.0.0.1',
      port,
      path: '/api/snapshot',
      method: 'GET',
      headers: {
        'X-AG-Remote-Token': token,
        'X-AG-Client-Id': clientId,
        'User-Agent': ua
      }
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.end();
  });

  let srv1 = null;
  let cdpSrv = null;
  const prevCdpPort = process.env.AG_CDP_PORT;
  const prevNodeEnv = process.env.NODE_ENV;
  const prevNodeTestCtx = process.env.NODE_TEST_CONTEXT;
  const prevTestMode = process.env.AG_METER_TEST_MODE;
  const origBufferFrom = Buffer.from;
  try {
    const tok1 = 'tok-reload-iso-1-0123456789abcdef';
    process.env.AG_METER_STATE_DIR = tmpDir;
    process.env.AG_CONTEXT_METER_STATE_DIR = tmpDir;
    fs.writeFileSync(
      path.join(tmpDir, 'remote-config.json'),
      JSON.stringify({ port: 0, token: tok1, hostName: 'demo-host-1' }),
      'utf8'
    );
    fs.writeFileSync(
      path.join(tmpDir, 'settings.json'),
      JSON.stringify({ uiPreferences: { longFold: false } }),
      'utf8'
    );
    const fakeCfBin = path.join(tmpDir, 'fake-cloudflared');
    fs.writeFileSync(fakeCfBin, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    process.env.AG_CLOUDFLARED_BIN = fakeCfBin;

    delete require.cache[entryPath];
    const mod1 = require(entryPath);
    const bootSeqBefore = Number(globalThis.__AG_REMOTE_BOOT_SEQ || 0);

    // 1. 在旧实例 mod1 上通过真实 HTTP 请求创建真实客户端会话 + 记录配对设备
    const handler1 = mod1.createRemoteHttpHandler(
      { port: 0, token: tok1, hostName: 'demo-host-1' },
      {
        allowPrivateOnly: true,
        fetchSnapshot: async () => ({ ok: true, sessionId: 'conv-iso-1', conversations: [], messages: [] })
      }
    );
    srv1 = http.createServer(handler1);
    let port1 = 0;
    await new Promise((resolve, reject) => {
      srv1.once('error', reject);
      srv1.listen(0, '127.0.0.1', () => { port1 = srv1.address().port; resolve(); });
    });

    const res1 = await sendSnapReq(port1, tok1, 'cli-real-session-1');
    assert.equal(res1.status, 200);
    assert.ok(mod1.getRemoteClientSession('cli-real-session-1'), 'mod1 应已创建真实客户端会话 cli-real-session-1');
    assert.equal(mod1.getPairedDevicesSummary(tok1).pairedCount, 1, 'mod1 应记录 1 台已配对设备');

    // 1b. 重载前使 mod1 的 settings 缓存、tunnel 二进制缓存、QR 缓存与 CDP 缓存均实际产生命中内容
    const prefsMod1First = mod1.resolveCachedRemoteUiPrefs();
    assert.equal(mod1.resolveCachedRemoteUiPrefs(), prefsMod1First, 'mod1 二次读取应命中自身 settings 缓存引用');
    const cfMod1First = mod1.resolveCloudflaredBinary();
    assert.equal(cfMod1First, fakeCfBin, 'mod1 应解析并缓存 fakeCfBin');

    const qrTestUrl = 'https://example.com/entry-qr-behavior-iso';
    let qrEncodeCalls = 0;
    Buffer.from = function patchedBufferFrom(val, ...rest) {
      if (val === qrTestUrl) qrEncodeCalls += 1;
      return origBufferFrom.call(Buffer, val, ...rest);
    };
    const svgM1BeforeReload = mod1.renderQrSvg(qrTestUrl);
    assert.ok(svgM1BeforeReload.includes('<svg'));
    assert.equal(qrEncodeCalls, 1, '重载前 mod1 首次 renderQrSvg 应执行编码并写入自身 QR 缓存');
    qrEncodeCalls = 0;
    assert.equal(mod1.renderQrSvg(qrTestUrl), svgM1BeforeReload);
    assert.equal(qrEncodeCalls, 0, '重载前 mod1 二次 renderQrSvg 应直接命中自身 QR 缓存');

    let cdpJsonListHits = 0;
    let mockCdpTargets = [
      { id: 'win-1', type: 'page', title: 'Antigravity Win 1', url: 'https://127.0.0.1:59001/index.html', webSocketDebuggerUrl: 'ws://127.0.0.1:59001/devtools/page/win-1' }
    ];
    cdpSrv = http.createServer((req, res) => {
      if (req.url === '/json/list') {
        cdpJsonListHits += 1;
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(mockCdpTargets));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    await new Promise((resolve, reject) => {
      cdpSrv.once('error', reject);
      cdpSrv.listen(0, '127.0.0.1', () => resolve());
    });
    process.env.AG_CDP_PORT = String(cdpSrv.address().port);
    // 临时退出 test-env 短路以启用真实的 cachedCdpTargets TTL 缓存路径
    delete process.env.NODE_ENV;
    delete process.env.NODE_TEST_CONTEXT;
    delete process.env.AG_METER_TEST_MODE;
    const rCdp1BeforeA = await mod1.evalInPickedTarget('', '1', 1000, { evalInTarget: async (t) => t.id });
    assert.equal(rCdp1BeforeA.value, 'win-1');
    assert.equal(cdpJsonListHits, 1, '重载前 mod1 首次应请求 /json/list 并缓存 win-1');
    const rCdp1BeforeB = await mod1.evalInPickedTarget('', '1', 1000, { evalInTarget: async (t) => t.id });
    assert.equal(rCdp1BeforeB.value, 'win-1');
    assert.equal(cdpJsonListHits, 1, '重载前 mod1 二次应零请求命中自身 CDP 缓存');

    // 2. 仅删除入口 mobile-remote.js 的 require.cache 后加载新实例 mod2
    delete require.cache[entryPath];
    const mod2 = require(entryPath);

    assert.equal(
      Number(globalThis.__AG_REMOTE_BOOT_SEQ || 0),
      bootSeqBefore + 1,
      '重载 mobile-remote.js 应递增 globalThis.__AG_REMOTE_BOOT_SEQ'
    );

    // 3. 验证旧实例 mod1 仍保留自身状态（不被 mod2 初始化清空），且新实例 mod2 为干净隔离态
    assert.ok(mod1.getRemoteClientSession('cli-real-session-1'), '重载后旧实例 mod1 仍应保留其真实会话');
    assert.equal(mod1.getPairedDevicesSummary(tok1).pairedCount, 1, '重载后旧实例 mod1 仍应保留其设备表');
    assert.equal(mod2.getRemoteClientSession('cli-real-session-1'), null, '新实例 mod2 不得看到旧实例会话 cli-real-session-1');
    assert.equal(mod2.getPairedDevicesSummary(tok1).pairedCount, 0, '新实例 mod2 设备表应初始为空');

    // 3b. 重载后再次向保留的旧 HTTP handler (srv1) 发起真实请求，验证其仍操作 mod1 且不影响 mod2
    const resAfterReload = await sendSnapReq(port1, tok1, 'cli-after-reload-old-handler', 'Mozilla/5.0 (Macintosh)');
    assert.equal(resAfterReload.status, 200);
    assert.ok(mod1.getRemoteClientSession('cli-after-reload-old-handler'), '重载后旧 HTTP handler 应继续写入 mod1 会话表');
    assert.equal(mod2.getRemoteClientSession('cli-after-reload-old-handler'), null, '重载后旧 HTTP handler 的请求不得写入 mod2 会话表');
    assert.equal(mod2.getPairedDevicesSummary(tok1).pairedCount, 0, '重载后旧 HTTP handler 的设备访问不得污染 mod2');

    // 4. 在新实例 mod2 上写入设备记录，验证与旧实例 mod1 互不串台
    const tok2 = 'tok-reload-iso-2';
    mod2.recordPairedDeviceAccess(
      { headers: { 'user-agent': 'Mozilla/5.0 (iPad)', host: '127.0.0.1:18765' }, socket: { remoteAddress: '127.0.0.1' } },
      tok2,
      Date.now()
    );
    assert.equal(mod2.getPairedDevicesSummary(tok2).pairedCount, 1);
    assert.equal(mod1.getPairedDevicesSummary(tok2).pairedCount, 0, 'mod2 写入的设备记录不得污染 mod1');

    // 5. 入口级 settings 缓存隔离：mod2 拥有独立缓存引用，且 mod2.invalidateRemoteSettingsCache() 不影响 mod1 缓存命中
    const prefsMod2First = mod2.resolveCachedRemoteUiPrefs();
    assert.notEqual(prefsMod2First, prefsMod1First, 'mod2 应持有独立 settings 缓存对象而非复用 mod1 缓存');
    mod2.invalidateRemoteSettingsCache();
    const prefsMod2AfterInv = mod2.resolveCachedRemoteUiPrefs();
    assert.notEqual(prefsMod2AfterInv, prefsMod2First, 'mod2 失效缓存后应重新构建新对象');
    assert.equal(mod1.resolveCachedRemoteUiPrefs(), prefsMod1First, 'mod2 失效 settings 缓存不得影响 mod1 既有缓存引用');

    // 6. 入口级 Tunnel 二进制缓存隔离：mod2 写入另一 key 不覆盖 mod1 的 cloudflaredBinCache，mod1 仍零 statSync 命中缓存
    const fakeCfBin2 = path.join(tmpDir, 'fake-cloudflared-2');
    fs.writeFileSync(fakeCfBin2, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    process.env.AG_CLOUDFLARED_BIN = fakeCfBin2;
    assert.equal(mod2.resolveCloudflaredBinary(), fakeCfBin2, 'mod2 应缓存 fakeCfBin2');
    process.env.AG_CLOUDFLARED_BIN = fakeCfBin;
    const origStatSync = fs.statSync;
    let statSyncCalls = 0;
    fs.statSync = (...args) => { statSyncCalls += 1; return origStatSync(...args); };
    try {
      assert.equal(mod1.resolveCloudflaredBinary(), fakeCfBin, 'mod1 应仍返回 fakeCfBin');
      assert.equal(statSyncCalls, 0, 'mod1 应直接命中自身 cloudflaredBinCache（未被 mod2 覆盖），不触发重新探测');
      assert.equal(mod2.resolveCloudflaredBinary(), fakeCfBin, 'mod2 切换 env 后应独立探测 fakeCfBin');
      assert.ok(statSyncCalls >= 1, 'mod2 缓存 key 仍为 fakeCfBin2，切换后应独立触发探测而非共享 mod1 缓存');
    } finally {
      fs.statSync = origStatSync;
    }

    // 7. 入口级 QR 缓存重载后隔离验证：先验证重载后 mod1 仍零编码命中，再验证 mod2 首次独立编码且填充/清空不影响 mod1
    qrEncodeCalls = 0;
    const svgM1AfterReload = mod1.renderQrSvg(qrTestUrl);
    assert.equal(svgM1AfterReload, svgM1BeforeReload);
    assert.equal(qrEncodeCalls, 0, '重载加载 mod2 后，mod1 对 qrTestUrl 应仍零编码直接命中自身缓存');

    qrEncodeCalls = 0;
    const svgM2a = mod2.renderQrSvg(qrTestUrl);
    assert.equal(svgM2a, svgM1BeforeReload);
    assert.equal(qrEncodeCalls, 1, '重载后的 mod2 初始 QR 缓存必须为空，首次调用应独立编码');

    mod2.clearQrSvgCache();
    qrEncodeCalls = 0;
    mod1.renderQrSvg(qrTestUrl);
    assert.equal(qrEncodeCalls, 0, 'mod2.clearQrSvgCache() 不得清空 mod1 的 QR 缓存');

    qrEncodeCalls = 0;
    mod2.renderQrSvg(qrTestUrl);
    assert.equal(qrEncodeCalls, 1, 'mod2.clearQrSvgCache() 应仅清空 mod2 自身缓存，再次调用重新编码');

    // 8. 入口级 CDP 缓存重载后隔离验证：切换模拟服务为 win-2，先验证重载后 mod1 仍返回 win-1 且零新增请求，再验证 mod2 填充与失效刷新不影响 mod1
    mockCdpTargets = [
      { id: 'win-2', type: 'page', title: 'Antigravity Win 2', url: 'https://127.0.0.1:59002/index.html', webSocketDebuggerUrl: 'ws://127.0.0.1:59002/devtools/page/win-2' }
    ];
    const rCdp1AfterReload = await mod1.evalInPickedTarget('', '1', 1000, { evalInTarget: async (t) => t.id });
    assert.equal(rCdp1AfterReload.value, 'win-1', '重载加载 mod2 并切换模拟服务为 win-2 后，mod1 应仍命中自身 win-1 缓存');
    assert.equal(cdpJsonListHits, 1, '重载后 mod1 命中缓存不得新增 /json/list HTTP 请求');

    const rCdp2a = await mod2.evalInPickedTarget('', '1', 1000, { evalInTarget: async (t) => t.id });
    assert.equal(rCdp2a.value, 'win-2');
    assert.equal(cdpJsonListHits, 2, 'mod2 初始 CDP 缓存为空，应独立拉取 win-2');
    const rCdp1c = await mod1.evalInPickedTarget('', '1', 1000, { evalInTarget: async (t) => t.id });
    assert.equal(rCdp1c.value, 'win-1', 'mod2 填充 CDP 缓存不得覆盖 mod1 的 win-1 缓存');
    assert.equal(cdpJsonListHits, 2);

    // 8c. 触发 mod2 失败重试路径（invalidateCdpTargetsCache + force: true 刷新缓存至 win-3），验证 mod1 仍命中 win-1 且不受 mod2 失效影响
    mockCdpTargets = [
      { id: 'win-3', type: 'page', title: 'Antigravity Win 3', url: 'https://127.0.0.1:59003/index.html', webSocketDebuggerUrl: 'ws://127.0.0.1:59003/devtools/page/win-3' }
    ];
    let failOnce = true;
    const rCdp2b = await mod2.evalInPickedTarget('', '1', 1000, {
      idempotent: true,
      evalInTarget: async (t) => {
        if (failOnce) { failOnce = false; throw new Error('CDP WebSocket 连接失败'); }
        return t.id;
      }
    });
    assert.equal(rCdp2b.value, 'win-3', 'mod2 失效重探后应更新自身缓存为 win-3');
    assert.equal(cdpJsonListHits, 3);
    const rCdp1d = await mod1.evalInPickedTarget('', '1', 1000, { evalInTarget: async (t) => t.id });
    assert.equal(rCdp1d.value, 'win-1', 'mod2 刷新/失效 CDP 缓存不得影响 mod1 既有缓存');
    assert.equal(cdpJsonListHits, 3);
  } finally {
    Buffer.from = origBufferFrom;
    if (prevCdpPort === undefined) delete process.env.AG_CDP_PORT;
    else process.env.AG_CDP_PORT = prevCdpPort;
    if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = prevNodeEnv;
    if (prevNodeTestCtx === undefined) delete process.env.NODE_TEST_CONTEXT;
    else process.env.NODE_TEST_CONTEXT = prevNodeTestCtx;
    if (prevTestMode === undefined) delete process.env.AG_METER_TEST_MODE;
    else process.env.AG_METER_TEST_MODE = prevTestMode;
    try { cdpSrv?.closeAllConnections?.(); } catch {}
    try { if (cdpSrv) await new Promise((resolve) => cdpSrv.close(() => resolve())); } catch {}
    try { srv1?.closeAllConnections?.(); } catch {}
    try { if (srv1) await new Promise((resolve) => srv1.close(() => resolve())); } catch {}
    if (prevStateDir === undefined) delete process.env.AG_METER_STATE_DIR;
    else process.env.AG_METER_STATE_DIR = prevStateDir;
    if (prevCtxStateDir === undefined) delete process.env.AG_CONTEXT_METER_STATE_DIR;
    else process.env.AG_CONTEXT_METER_STATE_DIR = prevCtxStateDir;
    if (prevCfBin === undefined) delete process.env.AG_CLOUDFLARED_BIN;
    else process.env.AG_CLOUDFLARED_BIN = prevCfBin;
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});

test('HTTP 路由端到端验证: 保留鉴权且携带有效 Cookie 时 / 返回 200 与完整主 HTML', async () => {
  const demoToken = 'demo-test-token-0123456789abcdef';
  const handler = mobileRemote.createRemoteHttpHandler(
    { port: 0, token: demoToken, hostName: 'demo-host' },
    { allowPrivateOnly: true }
  );
  const srv = http.createServer(handler);
  let port = 0;

  const getLocal = (reqPath, headers = {}) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: reqPath, method: 'GET', headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.end();
  });

  try {
    await new Promise((resolve, reject) => {
      srv.once('error', reject);
      srv.listen(0, '127.0.0.1', () => {
        port = srv.address().port;
        resolve();
      });
    });

    const unauth = await getLocal('/');
    assert.equal(unauth.status, 401, '未鉴权访问 / 应保持 401');
    assert.equal(unauth.body, remoteUi.buildUnauthorizedHtml());

    const authed = await getLocal('/', { Cookie: `ag_remote_token=${demoToken}` });
    assert.equal(authed.status, 200, '携带有效鉴权访问 / 应返回 200');
    assert.equal(authed.body, mobileRemote.buildMobileAppHtml());

    const manifest = await getLocal('/manifest.json');
    assert.equal(manifest.status, 200);
    assert.equal(manifest.body, mobileRemote.buildManifestJson());

    const sw = await getLocal('/sw.js');
    assert.equal(sw.status, 200);
    assert.equal(sw.body, mobileRemote.buildServiceWorkerJs());

    const icon = await getLocal('/icon.svg');
    assert.equal(icon.status, 200);
    assert.equal(icon.body, remoteUi.buildMobileIconSvg());
  } finally {
    try { srv.closeAllConnections?.(); } catch {}
    try { await new Promise((resolve) => srv.close(() => resolve())); } catch {}
  }
});

test('iPad/iOS standalone PWA 顶帽防回归: 保留 >=12px z-index:15 顶帽且停靠边栏抬升至 z-index:16', () => {
  const html = mobileRemote.buildMobileAppHtml();

  assert.doesNotMatch(
    html,
    /apple-mobile-web-app-status-bar-style/i,
    '禁止包含 apple-mobile-web-app-status-bar-style，否则会触发 WebKit 26+ 顶边渐进模糊'
  );
  assert.match(html, /<meta[^>]+name="viewport"[^>]+viewport-fit=cover/i);
  assert.match(html, /<meta[^>]+name="apple-mobile-web-app-capable"[^>]+content="yes"/i);
  assert.match(html, /<meta[^>]+id="meta-theme-color"[^>]+name="theme-color"/i);

  assert.match(
    html,
    /\.pwa-top-cap\{[^}]*height:max\(env\(safe-area-inset-top,0px\),12px\)[^}]*z-index:15/,
    'standalone 模式顶帽应使用 max(env(safe-area-inset-top,0px),12px) 与 z-index:15'
  );
  assert.doesNotMatch(
    html,
    /\.pwa-top-cap\s*\{[^}]*display\s*:\s*none\s*!important/i,
    '禁止在停靠侧栏或精细指针媒体查询中用 display:none!important 隐藏 .pwa-top-cap'
  );

  // 所有停靠态侧边栏都应置于 z-index:16（高于 .pwa-top-cap 15，低于 .topbar 20）
  assert.match(html, /@media\s*\(min-width:860px\)[\s\S]*?\.drawer-backdrop\{[^}]*z-index:16/);
  assert.match(html, /@media\s*\(min-width:1180px\)\{[\s\S]*?\.fv-backdrop\{[^}]*z-index:16/);
  assert.match(html, /@media\s*\(min-width:1180px\)\{\.btw-backdrop,\.agents-backdrop,\.waitq-backdrop\{[^}]*z-index:16/);
  assert.match(html, /body\.left-sidebar-docked\s+\.drawer-backdrop\{[^}]*z-index:16/);
  assert.match(html, /body\.right-sidebar-docked\s+\.fv-backdrop\{[^}]*z-index:16/);
  assert.match(html, /body\.right-sidebar-docked\s+\.btw-backdrop,body\.right-sidebar-docked\s+\.agents-backdrop,body\.right-sidebar-docked\s+\.waitq-backdrop\{[^}]*z-index:16/);

  // 首帧与动态切色防回归：iPadOS desktop UA 检测、ag-boot-bg-style、2-rAF 12px 探针
  assert.match(html, /apple-standalone/);
  assert.match(html, /MacIntel[\s\S]{0,60}maxTouchPoints/);
  assert.match(html, /ag-boot-bg-style/);
  assert.match(html, /ag-pwa-sampler-probe[\s\S]*height:12px/);
});

test('手机端与窄三栏归档对话布局（方案 A）：独立下方紧凑横条释放标题宽度且宽屏保持同行', () => {
  const html = mobileRemote.buildMobileAppHtml();

  // 1. 紧凑归档横条位于 </header> 之后、#conn-banner 之前，默认 hidden
  const headerCloseIdx = html.indexOf('</header>');
  const archivedBannerIdx = html.indexOf('id="archived-banner"');
  const connBannerIdx = html.indexOf('id="conn-banner"');
  assert.ok(headerCloseIdx > 0, 'HTML 应包含 </header>');
  assert.ok(archivedBannerIdx > headerCloseIdx, '#archived-banner 应位于 </header> 之后');
  assert.ok(connBannerIdx > archivedBannerIdx, '#archived-banner 应位于 #conn-banner 之前');
  assert.match(html, /<div id="archived-banner" class="archived-banner" role="status" hidden>/);
  assert.match(html, /<button id="btn-restore-archived-banner" class="top-restore-btn archived-banner-btn" type="button">恢复对话<\/button>/);

  // 2. 默认（宽屏桌面）隐藏 .archived-banner；手机端 (<=859px) 与窄三栏 (body.compact-topbar) 隐藏行内标签/按钮并显示横条，同时释放标题第 1 行可用宽度并支持最多 2 行完整展示
  assert.match(html, /\.archived-banner\{[\s\S]*?display:none;[\s\S]*?background:var\(--topbar-bg\);/);
  assert.match(html, /\.archived-banner\[hidden\]\{display:none!important\}/);
  assert.match(
    html,
    /@media\s*\(max-width:859px\)\{[\s\S]*?\.title-row\{grid-column:2 \/ -1;[\s\S]*?margin-right:86px\}[\s\S]*?\.title-row \.conv-title\{white-space:normal;[\s\S]*?-webkit-line-clamp:2;[\s\S]*?\.title-row \.conv-archived-pill,\.title-row \.top-restore-btn\{display:none!important\}[\s\S]*?\.archived-banner\{display:flex\}/
  );
  assert.match(
    html,
    /body\.compact-topbar \.title-row\{grid-column:2 \/ -1;[\s\S]*?body\.compact-topbar \.title-row \.conv-title\{white-space:normal;[\s\S]*?-webkit-line-clamp:2;[\s\S]*?body\.compact-topbar \.title-row \.conv-archived-pill,body\.compact-topbar \.title-row \.top-restore-btn\{display:none!important\}[\s\S]*?body\.compact-topbar \.archived-banner\{display:flex\}/
  );
  assert.match(
    html,
    /@media\s*\(min-width:860px\) and \(min-height:521px\) and \(hover:hover\) and \(pointer:fine\)\{[\s\S]*?body\.compact-topbar \.title-row\{grid-column:2;margin-right:0\}/
  );

  // 3. 联动逻辑：快照同步 #archived-banner、抽屉定位与输入框高度预算计入横条、横条恢复按钮复用恢复逻辑
  assert.match(html, /archivedBannerEl\.hidden\s*=\s*!activeIsArchived/);
  assert.match(html, /classList\?\.toggle\?\.\('is-archived-conv',\s*activeIsArchived\)/);
  assert.match(html, /const archivedBannerEl = \$\('archived-banner'\);[\s\S]*?ra\.height > 0[\s\S]*?ra\.bottom > maxBottom/);
  assert.match(html, /\$\('btn-restore-archived'\)\?\.addEventListener\('click',\s*handleRestoreActiveArchived\)/);
  assert.match(html, /\$\('btn-restore-archived-banner'\)\?\.addEventListener\('click',\s*handleRestoreActiveArchived\)/);
  assert.match(html, /const archivedH = readRectH\(\$\('archived-banner'\)\);/);
});
