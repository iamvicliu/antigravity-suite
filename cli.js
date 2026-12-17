#!/usr/bin/env node
'use strict';
process.noAsar = true;

/**
 * Antigravity Context Meter CLI
 * Cross-platform installer, live CDP hot-injector, and lifecycle manager
 * Format aligned with antigravity-chinese for one-command human & AI Agent execution.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn, spawnSync } = require('child_process');
const { readAsarFileReadOnly, getStateDir, getDevToolsPort, resolveActiveCdpTarget, inspectAntigravityHostProcess } = require('./asar-engine');
const { findAsarPath, tryHotInject, tryHotDispose } = require('./install');
const { resolvePython } = require('./meter-collector');

async function queryLiveWindow() {
  try {
    const { port, targets } = await resolveActiveCdpTarget({ timeoutMs: 2500 });
    if (!port) {
      const hostProc = inspectAntigravityHostProcess();
      return {
        running: false,
        hostProcessRunning: Boolean(hostProc.running),
        hostPid: hostProc.pid || null,
        cdpDisabled: Boolean(hostProc.running && !hostProc.hasDebugSwitch),
        elapsedSec: hostProc.elapsedSec ?? null
      };
    }
    const target = targets[0];
    if (!target) return { running: true, cdpPort: port, pageFound: false };
    const origin = new URL(target.url).origin;

    const ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((resolve, reject) => {
      ws.addEventListener('open', resolve, { once: true });
      ws.addEventListener('error', reject, { once: true });
    });
    const status = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timeout')), 4000);
      ws.addEventListener('message', ev => {
        const d = JSON.parse(ev.data);
        if (d.id === 1) {
          clearTimeout(timer);
          resolve(d.result?.result?.value || null);
        }
      });
      ws.send(JSON.stringify({
        id: 1,
        method: 'Runtime.evaluate',
        params: {
          expression: `(() => {
            const s = window.__AGContextMeter?.snapshot();
            const root = document.getElementById('ag-context-meter')?.shadowRoot;
            return {
              active: Boolean(window.__AGContextMeter),
              hansActive: Boolean(window.__antigravityZhPatchInstalled === true && window.__observedDocument === document),
              enhancerActive: Boolean(window.__AGEnhancer && typeof window.__AGEnhancer.isAlive === 'function' && window.__AGEnhancer.isAlive()),
              quotaBadgeText: root?.getElementById('ag-quota-text')?.textContent?.trim() || null,
              quickBarActive: Boolean(document.getElementById('ag-quick-capsule-bar')),
              pulseActive: Boolean(window.__AGY_CTX_CAPSULE_ACTIVE__ === true && document.querySelector('[data-agy-context-capsule="1"]')),
              pulseText: document.querySelector('[data-agy-context-capsule="1"]')?.textContent?.trim() || null,
              version: window.__AGContextMeter?.version || null,
              hasIpcBridge: Boolean(window.contextMeterAPI?.scan && window.contextMeterAPI?.saveSettings && window.contextMeterAPI?.launchCli),
              hasLiveBridge: Boolean(window.__AGContextMeterLive?.port),
              badgeText: root?.getElementById('amount')?.textContent || null,
              route: s?.route || null,
              latest: s?.latest || null
            };
          })()`,
          returnByValue: true
        }
      }));
    });
    ws.close();
    return { running: true, cdpPort: port, pageFound: true, origin, ...status };
  } catch (e) {
    return { running: false, error: e.message };
  }
}

async function ensureLiveBridgeIfNeeded(options = {}) {
  const forceFreshBridge = options.forceFreshBridge === true;
  const noRemote = options.noRemote === true || process.env.AG_DISABLE_MOBILE_REMOTE === '1';
  const live = await queryLiveWindow();
  if (!live.running || !live.pageFound) return;
  if (live.hasIpcBridge && !forceFreshBridge) return;
  const stateDir = getStateDir();
  const statePath = path.join(stateDir, '.live-session.json');
  const legacyPath = path.join(__dirname, '.live-session.json');
  const liveSessionPath = fs.existsSync(statePath) ? statePath : legacyPath;

  const backendModules = [
    'live-host.js',
    'mobile-remote.js',
    'macos-dock-badge.js',
    'scripts/macos-dock-overlay.swift',
    'local-api.js',
    'meter-collector.js',
    'meter-cli-launcher.js',
    'meter-terminals.js',
    'meter-core.js',
    'meter-search.js',
    'meter-proxy.js',
    'modules-config.js'
  ];
  let latestBackendMtime = 0;
  for (const modName of backendModules) {
    try {
      const mtimeMs = fs.statSync(path.join(__dirname, modName)).mtimeMs || 0;
      if (mtimeMs > latestBackendMtime) latestBackendMtime = mtimeMs;
    } catch {}
  }

  let alive = false;
  let existingInfo = null;
  if (fs.existsSync(liveSessionPath)) {
    try {
      const info = JSON.parse(fs.readFileSync(liveSessionPath, 'utf8'));
      existingInfo = info;
      process.kill(info.pid, 0);
      const startedAt = Number(info.startedAt || 0);
      const originMatches = !live.origin || info.origin === live.origin;
      const remoteMatches = Boolean(info.remoteDisabled) === noRemote;
      const isUpToDate = startedAt >= latestBackendMtime;
      if (originMatches && remoteMatches && (info.embedded === true || (isUpToDate && !forceFreshBridge))) {
        alive = true;
      }
    } catch {}
  }
  if (!alive) {
    if (existingInfo?.pid && existingInfo.embedded !== true && existingInfo.pid !== process.pid) {
      try { process.kill(existingInfo.pid); } catch {}
      const exitDeadline = Date.now() + 600;
      while (Date.now() < exitDeadline) {
        try {
          process.kill(existingInfo.pid, 0);
          await new Promise(r => setTimeout(r, 50));
        } catch {
          break;
        }
      }
    }
    try { if (fs.existsSync(statePath)) fs.unlinkSync(statePath); } catch {}
    try { if (fs.existsSync(legacyPath)) fs.unlinkSync(legacyPath); } catch {}

    const childEnv = { ...process.env };
    if (noRemote) childEnv.AG_DISABLE_MOBILE_REMOTE = '1';
    else delete childEnv.AG_DISABLE_MOBILE_REMOTE;
    const child = spawn(process.execPath, [path.join(__dirname, 'live-host.js')], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
      env: childEnv
    });
    child.unref();

    const maxWaitMs = 5000;
    const intervalMs = 150;
    const deadline = Date.now() + maxWaitMs;
    while (Date.now() < deadline) {
      await new Promise(r => setTimeout(r, intervalMs));
      const checkPath = fs.existsSync(statePath) ? statePath : (fs.existsSync(legacyPath) ? legacyPath : null);
      if (checkPath) {
        try {
          const info = JSON.parse(fs.readFileSync(checkPath, 'utf8'));
          if (info && info.pid === child.pid && (!live.origin || info.origin === live.origin)) {
            process.kill(info.pid, 0);
            alive = true;
            break;
          }
        } catch {}
      }
    }
  }
}

async function fetchLiveBridgeMemory(liveSessionPath, origin) {
  try {
    if (!liveSessionPath || !fs.existsSync(liveSessionPath)) return null;
    const info = JSON.parse(fs.readFileSync(liveSessionPath, 'utf8'));
    if (!info || !info.pid || !info.port || !info.token) return null;
    process.kill(info.pid, 0);
    let psRssMB = null;
    if (process.platform !== 'win32') {
      try {
        const out = spawnSync('ps', ['-o', 'rss=', '-p', String(info.pid)], { encoding: 'utf8', timeout: 1500 });
        const kb = Number.parseInt(String(out.stdout || '').trim(), 10);
        if (Number.isFinite(kb) && kb > 0) psRssMB = Number((kb / 1024).toFixed(2));
      } catch {}
    }
    const reqOrigin = origin || info.origin || `http://127.0.0.1:${info.port}`;
    const bridgeDiag = await new Promise((resolve) => {
      const req = http.request({
        hostname: '127.0.0.1',
        port: info.port,
        path: '/debug-memory',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Origin': reqOrigin,
          'X-AG-Context-Token': info.token
        },
        timeout: 2000
      }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          try {
            const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            resolve(data && data.ok ? data : null);
          } catch {
            resolve(null);
          }
        });
      });
      req.on('error', () => resolve(null));
      req.on('timeout', () => { req.destroy(); resolve(null); });
      req.end('{}');
    });
    return {
      pid: info.pid,
      psRssMB,
      ...(bridgeDiag || {})
    };
  } catch {
    return null;
  }
}

async function cmdStatus(customPath, opts = {}) {
  let asarPath = null;
  let version = null;
  let asarPatched = false;
  try {
    asarPath = findAsarPath(customPath);
    version = JSON.parse(readAsarFileReadOnly(asarPath, 'package.json').toString('utf8')).version;
    const utilsSource = readAsarFileReadOnly(asarPath, 'dist/utils.js').toString('utf8');
    asarPatched = utilsSource.includes('__AGContextMeter') || utilsSource.includes('AG_CONTEXT_METER') || utilsSource.includes('context-meter:');
  } catch {}

  const live = await queryLiveWindow();
  const py = resolvePython();
  const statePath = path.join(getStateDir(), '.live-session.json');
  const legacyPath = path.join(__dirname, '.live-session.json');
  const liveSessionPath = fs.existsSync(statePath) ? statePath : (fs.existsSync(legacyPath) ? legacyPath : null);
  const liveBridgeMemory = opts.showMemory || liveSessionPath
    ? await fetchLiveBridgeMemory(liveSessionPath, live.origin)
    : null;
  const report = {
    asarPath,
    antigravityVersion: version,
    asarPatched,
    liveWindow: live,
    pythonAttachmentScanner: py || 'unavailable (optional)',
    ...(liveBridgeMemory ? {
      liveBridgeMemory: opts.showMemory
        ? liveBridgeMemory
        : { pid: liveBridgeMemory.pid, psRssMB: liveBridgeMemory.psRssMB, memory: liveBridgeMemory.memory || null }
    } : {})
  };
  console.log(JSON.stringify(report, null, 2));
  return report;
}

async function cmdCheck(customPath) {
  console.log('🔍 [Antigravity 对话上下文查看器] 正在执行环境预检...');
  console.log(`  - Node.js 运行时: ${process.version} (${process.execPath})`);
  try {
    const asarPath = findAsarPath(customPath);
    const version = JSON.parse(readAsarFileReadOnly(asarPath, 'package.json').toString('utf8')).version;
    console.log(`  - Antigravity 路径: ${asarPath} (v${version})`);
  } catch (e) {
    console.error(`  ❌ Antigravity 路径探测失败: ${e.message}`);
    process.exitCode = 1;
    return;
  }
  const py = resolvePython();
  console.log(`  - Python 附件深度解析器: ${py || '未检测到（基础上下文统计不受影响）'}`);
  const live = await queryLiveWindow();
  const cdpDesc = live.running
    ? `已连接 (端口 ${live.cdpPort})`
    : (live.cdpDisabled
      ? '客户端已运行 (v2.33.0+ 默认未开启远程调试端口)，请退出后重开一次或在外部终端运行 ag-context-meter restart'
      : '客户端未运行或未开启调试端口');
  console.log(`  - 运行中窗口 CDP 状态: ${cdpDesc}`);
  console.log('✅ 环境预检通过！');
}

async function main() {
  const args = process.argv.slice(2);
  const rawPositional = args.find(a => !a.startsWith('-'));
  const wantsHelp = args.includes('--help') || args.includes('-h');
  const cmd = (wantsHelp && !rawPositional) ? 'help' : (rawPositional || 'live').toLowerCase();
  const pathIdx = args.indexOf('--path');
  const customPath = pathIdx >= 0 ? args[pathIdx + 1] : null;
  const noRemote = args.includes('--no-remote') || process.env.AG_DISABLE_MOBILE_REMOTE === '1';
  const noDockBadge = args.includes('--no-dock-badge') || process.env.AG_DISABLE_DOCK_BADGE === '1';
  if (noDockBadge) process.env.AG_DISABLE_DOCK_BADGE = '1';

  if (cmd === 'live') {
    await ensureLiveBridgeIfNeeded({ forceFreshBridge: true, noRemote });
    const ok = await tryHotInject();
    if (!ok) {
      const hostProc = inspectAntigravityHostProcess();
      if (hostProc.running && !hostProc.hasDebugSwitch) {
        throw new Error('检测到 Antigravity 已运行但未开启远程调试端口（v2.33.0+ 默认关闭）；请在外部终端执行 ag-context-meter restart，或按 ⌘Q 退出后重新点开 Antigravity。');
      }
      throw new Error('未检测到运行中的 Antigravity 主窗口，请确认 Antigravity 已开启并带远程调试端口启动。');
    }
    console.log(`✅ 已通过 CDP 免改包热注入当前运行的 Antigravity 窗口！${noRemote ? '（已按请求禁用手机远程端口）' : ''}`);
  } else if (cmd === 'dispose') {
    const disposedOk = await tryHotDispose();
    console.log(disposedOk
      ? '✅ 已通过 CDP 即时卸载当前运行窗口中的热挂载界面组件（官方安装包未做任何磁盘修改）。'
      : 'ℹ️ 未检测到运行中的 Antigravity 调试窗口；本套件采用 100% 零改包架构，关闭窗口即自动退出。');
  } else if (cmd === 'proxy:test') {
    const { loadModulesConfig, testProxyHealth } = require('./modules-config');
    const cfg = loadModulesConfig();
    const urlToTest = args[1] && !args[1].startsWith('-') ? args[1] : cfg.modules.proxy.proxyUrl;
    console.log(`🔍 正在分层检测代理地址连通性: ${urlToTest}...`);
    const r = await testProxyHealth(urlToTest);
    console.log(`  - 1. 配置格式验证: ${r.configValid ? '✅ 合法' : '❌ 错误'}`);
    console.log(`  - 2. 本地代理端口: ${r.proxyReachable ? '✅ 可连接' : '❌ 无法连接'}`);
    console.log(`  - 3. 实际网络连通: ${r.internetReachable ? '✅ 可访问公网' : '⚠️ 无法访问公网 (可能节点无境外连接)'}`);
    console.log(`  - 4. 真实模型请求: 待通过真实在线会话验证 (分层标定)`);
    if (r.error) console.log(`  ⚠️ 诊断提示: ${r.error}`);
  } else if (cmd === 'status') {
    await cmdStatus(customPath, { showMemory: args.includes('--mem') });
  } else if (cmd === 'check') {
    await cmdCheck(customPath);
  } else if (cmd === 'remote') {
    const tIdx = args.indexOf('--tunnel');
    const tunnelAction = (tIdx >= 0 && args[tIdx + 1]) ? String(args[tIdx + 1]).trim().toLowerCase() : '';
    require('./mobile-remote').printRemoteCli({
      resetToken: args.includes('--reset-token'),
      jsonMode: args.includes('--json'),
      tunnelAction
    });
  } else if (cmd === 'update') {
    const { execFileSync } = require('child_process');
    if (!fs.existsSync(path.join(__dirname, '.git'))) {
      throw new Error('当前安装目录非 Git 仓库，请通过 git clone 安装后再执行 update');
    }
    const runGit = (gitArgs, timeout = 10000) => execFileSync('git', gitArgs, {
      cwd: __dirname,
      encoding: 'utf8',
      timeout,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true
    }).trim();
    const dirty = runGit(['status', '--porcelain', '--untracked-files=no'], 3000);
    if (dirty) {
      throw new Error('本地有未提交改动，已取消自动更新以避免覆盖');
    }
    let remote = 'origin';
    let branch = 'main';
    try {
      const upstream = runGit(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'], 2000);
      if (upstream && upstream.includes('/')) {
        const slash = upstream.indexOf('/');
        remote = upstream.slice(0, slash);
        branch = upstream.slice(slash + 1);
      }
    } catch {
      try {
        const cur = runGit(['rev-parse', '--abbrev-ref', 'HEAD'], 2000);
        if (cur && cur !== 'HEAD') branch = cur;
      } catch {}
    }
    const beforeSha = runGit(['rev-parse', '--short', 'HEAD'], 2500);
    console.log(`🔄 正在从 ${remote}/${branch} 检查并拉取最新代码（当前: ${beforeSha}）...`);
    runGit(['fetch', '--quiet', remote, branch], 10000);
    const pullOut = runGit(['pull', '--ff-only', remote, branch], 15000);
    const afterSha = runGit(['rev-parse', '--short', 'HEAD'], 2500);
    const pkgVer = JSON.parse(fs.readFileSync(path.join(__dirname, 'package.json'), 'utf8')).version;
    if (beforeSha === afterSha && /already up[- ]to[- ]date/i.test(pullOut)) {
      console.log(`✅ 当前已是最新版本：v${pkgVer} (${afterSha})`);
    } else {
      console.log(`✅ 代码已更新：${beforeSha} -> ${afterSha} (v${pkgVer})`);
    }
    const { resolveActiveCdpTarget } = require('./asar-engine');
    const cdpInfo = await resolveActiveCdpTarget({ timeoutMs: 2000 }).catch(() => ({ port: null, targets: [] }));
    if (cdpInfo && cdpInfo.targets && cdpInfo.targets.length > 0) {
      await ensureLiveBridgeIfNeeded({ forceFreshBridge: true, noRemote });
      const ok = await tryHotInject();
      if (ok) {
        console.log(`✅ 已自动热刷新当前 Antigravity 窗口！${noRemote ? '（已禁用手机远程端口）' : ''}`);
      }
    } else {
      console.log('ℹ️ 当前未检测到运行中的 Antigravity 窗口，下次启动时将自动加载最新版本。');
    }
  } else if (cmd === 'upstreams') {
    const cmdIdx = process.argv.indexOf('upstreams');
    const passthrough = cmdIdx >= 0 ? process.argv.slice(cmdIdx + 1) : [];
    const res = spawnSync(process.execPath, [path.join(__dirname, 'scripts', 'check-upstreams.js'), ...passthrough], {
      stdio: 'inherit'
    });
    if (typeof res.status === 'number' && res.status !== 0) {
      process.exitCode = res.status;
    }
  } else {
    const isHelp = cmd === 'help';
    if (!isHelp) {
      console.error(`❌ 未知命令: ${cmd}`);
      process.exitCode = 1;
    }
    console.log(`用法 (100% 零改包模式):
  node cli.js live [--no-remote]            免改盘 CDP 热挂载到当前运行窗口（默认命令；加 --no-remote 关闭手机远程监听）
  node cli.js dispose                       通过 CDP 热卸载当前运行窗口中的挂载组件
  node cli.js update [--no-remote]          从 GitHub 拉取最新代码并自动热刷新当前窗口
  node cli.js status [--mem]                 查看运行状态与官方安装包签名完整性（加 --mem 展开缓存内存明细）
  node cli.js remote [--tunnel on|off] [--reset-token] [--json]  打印手机「四通道」融合配对链接与终端二维码
  node cli.js check                         执行前置环境健康检查
  node cli.js upstreams [--json]            检查参考上游项目更新并与当前基线比对

说明:
  本套件采用 100% 零改包架构，不包含任何 app.asar 修改或二进制补丁代码；可通过环境变量 AG_DISABLE_MOBILE_REMOTE=1 关闭手机远程端口。`);
  }
}

if (require.main === module) {
  main().catch(error => {
    console.error('❌ 执行失败:', error.message);
    process.exitCode = 1;
  });
}

module.exports = { cmdStatus, cmdCheck, queryLiveWindow, ensureLiveBridgeIfNeeded };
