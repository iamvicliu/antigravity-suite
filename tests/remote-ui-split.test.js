'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const http = require('http');
const path = require('path');
const vm = require('vm');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const remoteUi = require('../src/remote/ui');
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
