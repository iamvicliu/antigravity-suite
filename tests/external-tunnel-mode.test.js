'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  loadOrCreateRemoteConfig,
  saveRemoteTunnelConfig,
  createCloudflareTunnelController,
  buildRemoteInfo
} = require('../mobile-remote.js');

test('AGY Remote 外部托管隧道模式（tunnelMode: external）免 Token 生效、跨进程读状态且不启动内置 cloudflared', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-ext-tunnel-'));
  const prevStateDir = process.env.AG_CONTEXT_METER_STATE_DIR;
  const prevMeterDir = process.env.AG_METER_STATE_DIR;
  process.env.AG_CONTEXT_METER_STATE_DIR = tmpDir;
  process.env.AG_METER_STATE_DIR = tmpDir;

  try {
    const ctrl = createCloudflareTunnelController(() => 18765);

    // 1. 留空 Token、仅传合法外部固定域名应直接进入 running 且 pid 为 null
    const st = await ctrl.configure({
      enabled: true,
      tunnelMode: 'external',
      tunnelHostname: 'app.example.com'
    });
    assert.equal(st.enabled, true);
    assert.equal(st.mode, 'external');
    assert.equal(st.state, 'running');
    assert.equal(st.pid, null, '外部托管模式不得拉起内置 cloudflared 子进程');
    assert.equal(st.publicUrl, 'https://app.example.com');
    assert.equal(st.error, '');

    const saved = loadOrCreateRemoteConfig();
    assert.equal(saved.tunnelMode, 'external');
    assert.equal(saved.tunnelHostname, 'https://app.example.com');
    assert.equal(saved.tunnelToken, '');

    // 2. 跨进程读取状态：不传 tunnelStatus 时 buildRemoteInfo 通过 readPersistedTunnelStatus 恢复 external running 状态
    const stateFile = path.join(tmpDir, '.cloudflared-tunnel-state.json');
    assert.ok(fs.existsSync(stateFile), '应持久化写入 .cloudflared-tunnel-state.json');
    const persistedJson = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    assert.equal(persistedJson.mode, 'external');
    assert.equal(persistedJson.state, 'running');
    assert.equal(persistedJson.pid, null);
    assert.equal(persistedJson.publicUrl, 'https://app.example.com');

    const info = buildRemoteInfo({ resetToken: false });
    assert.equal(info.tunnelMode, 'external');
    assert.equal(info.tunnelStatus.state, 'running');
    assert.equal(info.tunnelStatus.publicUrl, 'https://app.example.com');
    const tch = info.channels.find((c) => c.key === 'tunnel');
    assert.ok(tch, '应包含 tunnel 通道');
    assert.equal(tch.available, true);
    assert.equal(tch.mode, 'external');
    assert.ok(tch.displayHost.includes('app.example.com'));
    assert.ok(tch.url.startsWith('https://app.example.com/?token='), `配对链接应以固定域名开头: ${tch.url}`);
    assert.equal(info.primaryKind, 'tunnel', '外部托管固定域名应优先被选为主通道');
    assert.ok(info.primaryUrl.startsWith('https://app.example.com/?token='));

    // 3. 即使状态文件被清理，跨进程 buildRemoteInfo 仍能根据持久化配置中的 external 模式直接恢复 running
    fs.rmSync(stateFile, { force: true });
    const recoveredInfo = buildRemoteInfo({ resetToken: false });
    assert.equal(recoveredInfo.tunnelStatus.mode, 'external');
    assert.equal(recoveredInfo.tunnelStatus.state, 'running');
    assert.equal(recoveredInfo.tunnelStatus.publicUrl, 'https://app.example.com');

    // 4. 非法域名应被拒绝且不覆盖已保存的合法外部域名
    const badHttp = await ctrl.configure({
      enabled: true,
      tunnelMode: 'external',
      tunnelHostname: 'http://insecure.example.com'
    });
    assert.equal(badHttp.state, 'error');
    assert.equal(loadOrCreateRemoteConfig().tunnelHostname, 'https://app.example.com');

    const badEmpty = await ctrl.configure({
      enabled: true,
      tunnelMode: 'external',
      tunnelHostname: ''
    });
    assert.equal(badEmpty.state, 'error');
    assert.equal(loadOrCreateRemoteConfig().tunnelHostname, 'https://app.example.com');

    // 5. 关闭隧道应恢复 stopped
    const stopped = await ctrl.configure({ enabled: false });
    assert.equal(stopped.enabled, false);
    assert.equal(stopped.state, 'stopped');

    // 6. named 模式与 quick 模式向后兼容（含已有 Token 切到 external 清空旧 Token）
    const fakeToken = 'eyJhIjoiZGVtby1hY2NvdW50IiwidCI6ImRlbW8tdHVubmVsIiwicyI6ImRlbW8tc2VjcmV0In0=';
    const namedCfg = saveRemoteTunnelConfig({
      enabled: false,
      tunnelMode: 'named',
      tunnelHostname: 'named.example.com',
      tunnelToken: fakeToken
    });
    assert.equal(namedCfg.tunnelMode, 'named');
    assert.equal(namedCfg.tunnelHostname, 'https://named.example.com');
    assert.equal(namedCfg.tunnelToken, fakeToken);

    const switchedExt = await ctrl.configure({
      enabled: true,
      tunnelMode: 'external',
      tunnelHostname: 'ext.example.com',
      tunnelToken: ''
    });
    assert.equal(switchedExt.mode, 'external');
    assert.equal(switchedExt.state, 'running');
    assert.equal(switchedExt.publicUrl, 'https://ext.example.com');
    assert.equal(loadOrCreateRemoteConfig().tunnelToken, '', '切回 external 并传入空 Token 时应清理旧 Token');

    const qCfg = saveRemoteTunnelConfig({ enabled: false, tunnelMode: 'quick' });
    assert.equal(qCfg.tunnelMode, 'quick');
    const qStopped = await ctrl.configure({ enabled: false, tunnelMode: 'quick' });
    assert.equal(qStopped.mode, 'quick');
    assert.equal(qStopped.state, 'stopped');
  } finally {
    if (prevStateDir === undefined) delete process.env.AG_CONTEXT_METER_STATE_DIR;
    else process.env.AG_CONTEXT_METER_STATE_DIR = prevStateDir;
    if (prevMeterDir === undefined) delete process.env.AG_METER_STATE_DIR;
    else process.env.AG_METER_STATE_DIR = prevMeterDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('UI 渲染源码、构建产物与浮窗脚本已支持 external 外部托管模式且无 cloudflared 时不误报', () => {
  const root = path.resolve(__dirname, '..');
  const settingsSrc = fs.readFileSync(path.join(root, 'src/renderer/suite-settings.js'), 'utf8');
  const renderer = fs.readFileSync(path.join(root, 'meter-renderer.js'), 'utf8');
  const overlay = fs.readFileSync(path.join(root, 'ag-enhancer-overlay.js'), 'utf8');
  const remoteSrc = fs.readFileSync(path.join(root, 'src/remote/server/tunnel.js'), 'utf8');

  assert.ok(settingsSrc.includes("tunnelMode: useExternal ? 'external' : 'named'"), 'suite-settings.js 应支持留空 Token 自动切换 external 模式');
  assert.ok(renderer.includes("tunnelMode: useExternal ? 'external' : 'named'"), 'meter-renderer.js 应与源码同步支持 external 模式');
  assert.ok(renderer.includes('ag-rp-cf-external'), 'meter-renderer.js 应包含已有 Token 时切换外部托管的按钮');
  assert.ok(renderer.includes("tunnelCh?.mode !== 'external' && tunnelCh?.binaryAvailable === false"), 'external 模式下不应误报缺少 cloudflared');
  assert.ok(overlay.includes("c.mode === 'external'"), 'ag-enhancer-overlay.js 应优先识别 external 模式为固定域名');
  assert.ok(overlay.includes("tunnelCh.mode !== 'external'"), 'ag-enhancer-overlay.js 不应对 external 模式显示临时隧道警告');
  assert.ok(remoteSrc.includes("if (mode === 'external') {\n      if (child) await stop();"), '切入 external 模式前必须停止旧内置 cloudflared 子进程');
});
