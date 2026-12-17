'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { execFileSync } = require('child_process');

const {
  LAUNCHER_APP_NAME,
  LAUNCHER_BUNDLE_ID,
  buildLauncherScriptContent,
  createMacosDockLauncherManager
} = require('../macos-dock-launcher');
const { startEmbeddedLiveBridge } = require('../live-host');

function postBridgeJson(port, route, token, origin, body = {}) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: route,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload),
        'Origin': origin,
        'X-AG-Context-Token': token,
        'Connection': 'close'
      }
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        try {
          resolve({ status: res.statusCode, json: JSON.parse(text) });
        } catch {
          resolve({ status: res.statusCode, text });
        }
      });
    });
    req.on('error', reject);
    req.write(payload);
    req.end();
  });
}

test('非 macOS 平台安全降级并返回 supported: false', async () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-launcher-nonmac-'));
  try {
    const mgr = createMacosDockLauncherManager({
      platform: 'win32',
      homeDir: tmpHome,
      appDir: '/Users/demo/suite'
    });
    const st = mgr.getStatus();
    assert.equal(st.ok, true);
    assert.equal(st.supported, false);
    assert.equal(st.installed, false);
    assert.equal(st.pinned, false);
    assert.equal(st.dockIndex, -1);

    const ins = await mgr.installAndPin();
    assert.equal(ins.ok, false);
    assert.equal(ins.supported, false);
    assert.equal(ins.errorCode, 'UNSUPPORTED_PLATFORM');

    const rem = await mgr.removeAndUninstall();
    assert.equal(rem.ok, false);
    assert.equal(rem.supported, false);
    assert.equal(rem.errorCode, 'UNSUPPORTED_PLATFORM');

    const rev = mgr.revealLauncherApp();
    assert.equal(rev.ok, false);
    assert.equal(rev.supported, false);
    assert.equal(rev.errorCode, 'UNSUPPORTED_PLATFORM');
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('getStatus 准确识别未创建、仅创建未固定、以及已固定到 Dock 的状态', () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-launcher-status-'));
  try {
    let dockEntries = [
      { 'tile-data': { 'file-data': { _CFURLString: 'file:///Applications/Antigravity.app/' } }, 'tile-type': 'file-tile' }
    ];
    const mockExec = (cmd, args) => {
      if (cmd === 'defaults' && args[0] === 'export' && args[2] === '-') {
        return Buffer.from('mock-plist');
      }
      if (cmd === 'python3' && args[0] === '-c') {
        return JSON.stringify(dockEntries.map((item) => ({
          bundleId: item['tile-data']?.['bundle-identifier'] || '',
          url: item['tile-data']?.['file-data']?._CFURLString || ''
        })));
      }
      return '';
    };

    const mgr = createMacosDockLauncherManager({
      platform: 'darwin',
      homeDir: tmpHome,
      appDir: path.resolve(__dirname, '..'),
      execFileSync: mockExec
    });

    const st0 = mgr.getStatus();
    assert.equal(st0.ok, true);
    assert.equal(st0.supported, true);
    assert.equal(st0.installed, false);
    assert.equal(st0.pinned, false);
    assert.equal(st0.dockIndex, -1);
    assert.equal(st0.launchMode, 'none');

    // 创建应用包但未固定到 Dock
    const appPath = path.join(tmpHome, 'Applications', LAUNCHER_APP_NAME);
    fs.mkdirSync(path.join(appPath, 'Contents', 'MacOS'), { recursive: true });
    fs.mkdirSync(path.join(appPath, 'Contents', 'Resources'), { recursive: true });
    fs.writeFileSync(path.join(appPath, 'Contents', 'MacOS', 'launcher'), 'stub');
    fs.writeFileSync(path.join(appPath, 'Contents', 'Resources', 'icon.icns'), 'icns');

    const st1 = mgr.getStatus();
    assert.equal(st1.installed, true);
    assert.equal(st1.pinned, false);
    assert.equal(st1.hasCustomIcon, true);
    assert.equal(st1.launchMode, 'mach-o');

    // URL 编码后固定到 Dock
    dockEntries.push({
      'tile-data': {
        'bundle-identifier': LAUNCHER_BUNDLE_ID,
        'file-data': { _CFURLString: `file://${tmpHome}/Applications/Antigravity%20%E5%A2%9E%E5%BC%BA%E5%90%AF%E5%8A%A8%E5%99%A8.app/` }
      },
      'tile-type': 'file-tile'
    });

    const st2 = mgr.getStatus();
    assert.equal(st2.installed, true);
    assert.equal(st2.pinned, true);
    assert.equal(st2.dockIndex, 1);
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('installAndPin 支持 osacompile 降级方案、幂等写入 Dock，且 removeAndUninstall 同步删除 .app', async () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-launcher-ops-'));
  try {
    const fakeTargetApp = path.join(tmpHome, 'Target', 'Antigravity.app');
    const siblingApp = path.join(tmpHome, 'Applications', 'OtherDemo.app');
    fs.mkdirSync(path.join(fakeTargetApp, 'Contents', 'Resources'), { recursive: true });
    fs.writeFileSync(path.join(fakeTargetApp, 'Contents', 'Resources', 'icon.icns'), 'FAKE_ICNS_DATA');
    fs.mkdirSync(siblingApp, { recursive: true });

    let dockEntries = [
      { 'tile-data': { 'file-data': { _CFURLString: 'file:///System/Applications/Notes.app/' } }, 'tile-type': 'file-tile' },
      { 'tile-data': { 'file-data': { _CFURLString: 'file:///Applications/Antigravity.app/' } }, 'tile-type': 'file-tile' },
      { 'tile-data': { 'file-data': { _CFURLString: 'file:///Applications/Warp.app/' } }, 'tile-type': 'file-tile' }
    ];
    let killallCalls = 0;
    let revealedTarget = '';

    // 模拟缺 clang/swift（仅提供 osacompile）时的自动降级路径，并用真实 python3 校验 plist 脚本（若无 python3 则回退 JS）
    const mockExec = (cmd, args, opts) => {
      if (cmd === 'which') {
        const target = args[0];
        if (target === 'osacompile') return '/usr/bin/osacompile';
        throw new Error(`not found: ${target}`);
      }
      if (cmd === 'osacompile') {
        const outIdx = args.indexOf('-o');
        const outApp = args[outIdx + 1];
        fs.mkdirSync(path.join(outApp, 'Contents', 'MacOS'), { recursive: true });
        fs.writeFileSync(path.join(outApp, 'Contents', 'MacOS', 'applet'), 'MOCK_OSA_APPLET');
        return '';
      }
      if (cmd === 'defaults' && args[0] === 'export') {
        if (args[2] === '-') {
          return Buffer.from('mock-dock-plist');
        }
        fs.writeFileSync(args[2], JSON.stringify({ 'persistent-apps': dockEntries }), 'utf8');
        return '';
      }
      if (cmd === 'python3' && args[0] === '-c') {
        const script = args[1];
        if (opts && opts.input && args.length === 2) {
          return JSON.stringify(dockEntries.map((item) => ({
            bundleId: item['tile-data']?.['bundle-identifier'] || '',
            url: item['tile-data']?.['file-data']?._CFURLString || ''
          })));
        }
        const exportPath = args[2];
        const updatedPath = args[3];
        const current = JSON.parse(fs.readFileSync(exportPath, 'utf8'));
        const apps = current['persistent-apps'] || [];
        if (script.includes('ALREADY_PINNED')) {
          const launcherPath = args[4];
          const appName = args[5];
          const exists = apps.some((item) => {
            const u = String(item?.['tile-data']?.['file-data']?._CFURLString || '');
            return decodeURIComponent(u).includes(appName);
          });
          if (exists) return 'ALREADY_PINNED\n';
          const agIdx = apps.findIndex((item) => String(item?.['tile-data']?.['file-data']?._CFURLString || '').includes('/Applications/Antigravity.app'));
          const insertIdx = agIdx >= 0 ? agIdx + 1 : apps.length;
          apps.splice(insertIdx, 0, {
            'tile-data': { 'file-data': { _CFURLString: launcherPath, _CFURLStringType: 0 } },
            'tile-type': 'file-tile'
          });
          fs.writeFileSync(updatedPath, JSON.stringify({ 'persistent-apps': apps }), 'utf8');
          return 'PINNED\n';
        }
        const appName = args[4];
        const kept = apps.filter((item) => !decodeURIComponent(String(item?.['tile-data']?.['file-data']?._CFURLString || '')).includes(appName));
        const removed = apps.length - kept.length;
        if (removed > 0) {
          fs.writeFileSync(updatedPath, JSON.stringify({ 'persistent-apps': kept }), 'utf8');
        }
        return `${removed}\n`;
      }
      if (cmd === 'defaults' && args[0] === 'import') {
        const parsed = JSON.parse(fs.readFileSync(args[2], 'utf8'));
        dockEntries = parsed['persistent-apps'];
        return '';
      }
      if (cmd === 'killall' && args[0] === 'Dock') {
        killallCalls += 1;
        return '';
      }
      if (cmd === 'open' && args[0] === '-R') {
        revealedTarget = args[1];
        return '';
      }
      return '';
    };

    const mgr = createMacosDockLauncherManager({
      platform: 'darwin',
      homeDir: tmpHome,
      appDir: '/Users/demo/suite',
      binPath: '/Users/demo/.local/bin/ag-context-meter',
      targetAppPath: fakeTargetApp,
      execFileSync: mockExec
    });

    // 未安装时 reveal 应返回 NOT_INSTALLED
    const revMissing = mgr.revealLauncherApp();
    assert.equal(revMissing.ok, false);
    assert.equal(revMissing.errorCode, 'NOT_INSTALLED');

    // 首次安装：生成降级 applet + launch.sh + icon.icns 并插在 Antigravity 右侧（index 2）
    const res1 = await mgr.installAndPin();
    assert.equal(res1.ok, true);
    assert.equal(res1.action, 'installed');
    assert.equal(res1.installed, true);
    assert.equal(res1.pinned, true);
    assert.equal(res1.dockIndex, 2);
    assert.equal(res1.launchMode, 'applescript');
    assert.equal(res1.hasCustomIcon, true);
    assert.equal(killallCalls, 1);

    const appPath = path.join(tmpHome, 'Applications', LAUNCHER_APP_NAME);
    const launchSh = path.join(appPath, 'Contents', 'MacOS', 'launch.sh');
    assert.ok(fs.existsSync(launchSh));
    if (process.platform !== 'win32') {
      execFileSync('bash', ['-n', launchSh]);
    }
    const plistText = fs.readFileSync(path.join(appPath, 'Contents', 'Info.plist'), 'utf8');
    assert.ok(plistText.includes('<string>applet</string>'));
    assert.ok(plistText.includes(`<string>${LAUNCHER_BUNDLE_ID}</string>`));

    // 二次调用幂等：不重复插入 Dock 条目
    const res2 = await mgr.installAndPin();
    assert.equal(res2.ok, true);
    assert.equal(res2.action, 'refreshed');
    assert.equal(dockEntries.length, 4);
    assert.equal(killallCalls, 2);

    // reveal 正常定位
    const revOk = mgr.revealLauncherApp();
    assert.equal(revOk.ok, true);
    assert.equal(revealedTarget, appPath);

    // 移出程序坞：同时清除 Dock 条目与 .app 包，并保留兄弟应用
    const remRes = await mgr.removeAndUninstall();
    assert.equal(remRes.ok, true);
    assert.equal(remRes.removedFromDock, true);
    assert.equal(remRes.deletedApp, true);
    assert.equal(remRes.installed, false);
    assert.equal(remRes.pinned, false);
    assert.equal(dockEntries.length, 3);
    assert.equal(fs.existsSync(appPath), false);
    assert.equal(fs.existsSync(siblingApp), true, '不得误删 ~/Applications 下的其他应用');
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test('buildLauncherScriptContent 构造的脚本通过 bash 语法校验且覆盖 3 种启动状态', () => {
  const script = buildLauncherScriptContent({
    nodeBinDir: '/Users/demo/.nvm/versions/node/v22.4.0/bin',
    binPath: '/Users/demo/.local/bin/ag-context-meter',
    targetAppPath: '/Applications/Antigravity.app'
  });
  assert.ok(script.includes('status --json'));
  assert.ok(script.includes('"running": true'));
  assert.ok(script.includes('"hostProcessRunning": true'));
  assert.ok(script.includes('restart --force'));
  const tmpSh = path.join(os.tmpdir(), `ag-launcher-syntax-${process.pid}-${Date.now()}.sh`);
  try {
    fs.writeFileSync(tmpSh, script, 'utf8');
    if (process.platform !== 'win32') {
      execFileSync('bash', ['-n', tmpSh]);
    }
  } finally {
    try { fs.unlinkSync(tmpSh); } catch {}
  }
});

test('live-host 路由集成：/dock-launcher-status /install /remove /reveal 与请求体校验', async () => {
  const calls = [];
  const stubMgr = {
    getStatus: () => {
      calls.push('status');
      return { ok: true, supported: true, installed: false, pinned: false, appPath: '/Users/demo/Applications/Antigravity 增强启动器.app', dockIndex: -1, hasCustomIcon: false, launchMode: 'none' };
    },
    installAndPin: () => {
      calls.push('install');
      return { ok: true, supported: true, installed: true, pinned: true, appPath: '/Users/demo/Applications/Antigravity 增强启动器.app', dockIndex: 3, hasCustomIcon: true, launchMode: 'mach-o', action: 'installed' };
    },
    removeAndUninstall: () => {
      calls.push('remove');
      return { ok: true, supported: true, installed: false, pinned: false, appPath: '/Users/demo/Applications/Antigravity 增强启动器.app', dockIndex: -1, hasCustomIcon: false, launchMode: 'none', removedFromDock: true, deletedApp: true };
    },
    revealLauncherApp: () => {
      calls.push('reveal');
      return { ok: true, supported: true, appPath: '/Users/demo/Applications/Antigravity 增强启动器.app' };
    }
  };

  const origin = 'https://127.0.0.1:19456';
  let bridge = null;
  try {
    bridge = await startEmbeddedLiveBridge({
      origin,
      writeStamp: false,
      skipMobileRemote: true,
      disableDockBadge: true,
      dockLauncherManager: stubMgr
    });

    const badReq = await postBridgeJson(bridge.port, '/dock-launcher-status', bridge.token, origin, []);
    assert.equal(badReq.status, 400);
    assert.equal(badReq.json.ok, false);

    const stRes = await postBridgeJson(bridge.port, '/dock-launcher-status', bridge.token, origin, {});
    assert.equal(stRes.status, 200);
    assert.equal(stRes.json.pinned, false);

    const inRes = await postBridgeJson(bridge.port, '/dock-launcher-install', bridge.token, origin, {});
    assert.equal(inRes.status, 200);
    assert.equal(inRes.json.pinned, true);
    assert.equal(inRes.json.dockIndex, 3);

    const revRes = await postBridgeJson(bridge.port, '/dock-launcher-reveal', bridge.token, origin, {});
    assert.equal(revRes.status, 200);
    assert.equal(revRes.json.ok, true);

    const remRes = await postBridgeJson(bridge.port, '/dock-launcher-remove', bridge.token, origin, {});
    assert.equal(remRes.status, 200);
    assert.equal(remRes.json.removedFromDock, true);
    assert.equal(remRes.json.deletedApp, true);

    assert.deepEqual(calls, ['status', 'install', 'reveal', 'remove']);
  } finally {
    try { await bridge?.stop?.({ preserveStamp: true }); } catch {}
  }
});

test('设置面板源码、渲染构建产物与主题配色一致性静态校验', () => {
  const root = path.resolve(__dirname, '..');
  const html = fs.readFileSync(path.join(root, 'src/renderer/suite-settings.html'), 'utf8');
  const css = fs.readFileSync(path.join(root, 'src/renderer/suite-settings.css'), 'utf8');
  const js = fs.readFileSync(path.join(root, 'src/renderer/suite-settings.js'), 'utf8');
  const built = fs.readFileSync(path.join(root, 'meter-renderer.js'), 'utf8');
  const pkgJs = fs.readFileSync(path.join(root, 'scripts/package-release.js'), 'utf8');
  const pkgPy = fs.readFileSync(path.join(root, 'scripts/package-release.py'), 'utf8');

  for (const id of [
    'settings-card-dock-launcher',
    'btn-dock-launcher-install',
    'btn-dock-launcher-reveal',
    'btn-dock-launcher-remove',
    'dock-launcher-status-note'
  ]) {
    assert.ok(html.includes(id), `suite-settings.html 应包含 ${id}`);
    assert.ok(built.includes(id), `meter-renderer.js 构建产物应包含 ${id}`);
  }

  // 严禁硬编码野生绿/天蓝色
  const launcherCssMatch = css.match(/#btn-test-dock-badge[\s\S]*?\.dock-launcher-meta-list[\s\S]*?\}/);
  assert.ok(launcherCssMatch, 'suite-settings.css 应包含程序坞启动器样式定义');
  const forbiddenColors = /#10b981|#34d399|#059669|rgba\(\s*16\s*,\s*185\s*,\s*129|#38bdf8|#7dd3fc|rgba\(\s*56\s*,\s*189\s*,\s*248/i;
  assert.equal(forbiddenColors.test(launcherCssMatch[0]), false, '新增样式严禁硬编码野生绿/天蓝色');
  assert.ok(css.includes('--ag-custom-token-accent'), '应绑定动态紫色主题变量');

  for (const route of ['/dock-launcher-status', '/dock-launcher-install', '/dock-launcher-remove', '/dock-launcher-reveal']) {
    assert.ok(js.includes(route), `suite-settings.js 应调用 ${route}`);
  }
  assert.ok(js.includes("'macOS 程序坞增强启动器': 'macOS Dock Enhanced Launcher'"));
  assert.ok(js.includes("'移出程序坞': 'Remove from Dock'"));
  assert.ok(pkgJs.includes("'macos-dock-launcher.js'"));
  assert.ok(pkgPy.includes('"macos-dock-launcher.js"'));
});

test('getStatus 可解析含二进制 <data> bookmark 的真实 Dock 二进制 plist', (t) => {
  let hasPython3 = false;
  try {
    execFileSync('python3', ['-c', 'import plistlib'], { stdio: 'ignore' });
    hasPython3 = true;
  } catch {}
  if (!hasPython3) {
    t.skip('python3 plistlib unavailable');
    return;
  }

  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-launcher-bplist-'));
  try {
    const rawPlist = execFileSync('python3', [
      '-c',
      `import plistlib, sys
data = {
  "persistent-apps": [
    {"tile-data": {"file-data": {"_CFURLString": "file:///Applications/Antigravity.app/", "_CFURLStringType": 15}, "bookmark": b"\\x00\\x01\\x02binary-bookmark"}, "tile-type": "file-tile"},
    {"tile-data": {"file-data": {"_CFURLString": "file:///Users/demo/Applications/Antigravity%20%E5%A2%9E%E5%BC%BA%E5%90%AF%E5%8A%A8%E5%99%A8.app/", "_CFURLStringType": 15}, "bookmark": b"\\xff\\xfe\\x00"}, "tile-type": "file-tile"}
  ]
}
sys.stdout.buffer.write(plistlib.dumps(data, fmt=plistlib.FMT_BINARY))`
    ]);

    const mgr = createMacosDockLauncherManager({
      platform: 'darwin',
      homeDir: tmpHome,
      appDir: path.resolve(__dirname, '..'),
      execFileSync: (cmd, args, opts) => {
        if (cmd === 'defaults' && args[0] === 'export' && args[2] === '-') return rawPlist;
        return execFileSync(cmd, args, opts);
      }
    });

    const st = mgr.getStatus();
    assert.equal(st.ok, true);
    assert.equal(st.pinned, true);
    assert.equal(st.dockIndex, 1);
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});
