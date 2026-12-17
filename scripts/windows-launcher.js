#!/usr/bin/env node
'use strict';
process.noAsar = true;

/**
 * Antigravity Suite Windows 一键合并启动与后台无感守望脚本
 * - launch: 启动 Antigravity（带动态空闲调试端口 --remote-debugging-port=0）并静默等待窗口就绪后自动热加载
 * - watch:  单实例轻量后台守望，检测到新开或升级重启后的 Antigravity 窗口未挂载增强时自动热加载
 * - auto-off / auto-on / stop-watch / watch-status: 开关与状态管理
 */

const fs = require('fs');
const path = require('path');
const { spawn, execFileSync } = require('child_process');
const { getStateDir, resolveActiveCdpTarget } = require('../asar-engine');
const { tryHotInject } = require('../install');
const { queryLiveWindow, ensureLiveBridgeIfNeeded } = require('../cli');

const ROOT_DIR = path.resolve(__dirname, '..');

function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

function getWatchPidPath() {
  return path.join(getStateDir(), 'win-watch.pid');
}

function getAutoDisabledPath() {
  return path.join(getStateDir(), 'win-auto-disabled');
}

function isPidAlive(pid) {
  const num = Number(pid);
  if (!Number.isInteger(num) || num <= 0) return false;
  try {
    process.kill(num, 0);
    return true;
  } catch {
    return false;
  }
}

function getWindowsProcessCommandLine(pid) {
  if (process.platform !== 'win32') return '';
  const num = Number(pid);
  if (!Number.isInteger(num) || num <= 0) return '';
  try {
    const out = execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `(Get-CimInstance Win32_Process -Filter "ProcessId=${num}" -ErrorAction SilentlyContinue).CommandLine`
      ],
      { encoding: 'utf8', timeout: 2500, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }
    );
    return String(out || '').trim();
  } catch {
    return '';
  }
}

function isWatchProcessAlive(pid) {
  if (!isPidAlive(pid)) return false;
  if (process.platform !== 'win32') return true;
  const cmd = getWindowsProcessCommandLine(pid);
  if (!cmd) return false;
  return cmd.toLowerCase().includes('windows-launcher.js');
}

function hasRunningAntigravityWithoutDebugPort() {
  if (process.platform !== 'win32') return false;
  try {
    const out = execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Get-CimInstance Win32_Process -Filter "Name='Antigravity.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.CommandLine -and $_.CommandLine -notmatch '--type=' -and $_.CommandLine -notmatch 'windows-launcher\\.js' -and $_.CommandLine -notmatch 'live-host\\.js' -and $_.CommandLine -notmatch 'cli\\.js' } | Select-Object -ExpandProperty CommandLine`
      ],
      { encoding: 'utf8', timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }
    );
    const lines = String(out || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    if (lines.length === 0) return false;
    return lines.every(line => !/--remote-debugging-port=/i.test(line));
  } catch {
    return false;
  }
}

function showWindowsNotice(title, message) {
  if (process.platform !== 'win32') return;
  try {
    const safeTitle = String(title || 'Antigravity Suite').replace(/'/g, "''");
    const safeMsg = String(message || '').replace(/'/g, "''");
    execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Add-Type -AssemblyName PresentationFramework; [System.Windows.MessageBox]::Show('${safeMsg}', '${safeTitle}', 'OK', 'Information') | Out-Null`
      ],
      { timeout: 15000, stdio: 'ignore', windowsHide: true }
    );
  } catch {}
}

function findAntigravityExe() {
  const candidates = [
    process.env.ANTIGRAVITY_EXE,
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Programs', 'antigravity', 'Antigravity.exe') : '',
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'Programs', 'Antigravity', 'Antigravity.exe') : '',
    process.env.ProgramFiles ? path.join(process.env.ProgramFiles, 'Antigravity', 'Antigravity.exe') : '',
    process.env['ProgramFiles(x86)'] ? path.join(process.env['ProgramFiles(x86)'], 'Antigravity', 'Antigravity.exe') : ''
  ].filter(Boolean);

  for (const p of candidates) {
    try {
      if (fs.existsSync(p) && fs.statSync(p).isFile()) return p;
    } catch {}
  }
  return '';
}

function spawnAntigravityWithDebugPort(exePath) {
  const childEnv = { ...process.env };
  // 防止未安装 Node.js 时由外壳注入的 ELECTRON_RUN_AS_NODE=1 泄漏给 GUI 宿主进程
  delete childEnv.ELECTRON_RUN_AS_NODE;
  const child = spawn(exePath, ['--remote-debugging-port=0'], {
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
    env: childEnv
  });
  child.unref();
  return child.pid || null;
}

async function waitAndInject(options = {}) {
  const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 35000;
  const pollIntervalMs = Number(options.pollIntervalMs) > 0 ? Number(options.pollIntervalMs) : 600;
  const noRemote = options.noRemote === true || process.env.AG_DISABLE_MOBILE_REMOTE === '1';
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    const cdp = await resolveActiveCdpTarget({ timeoutMs: 1200 }).catch(() => ({ port: null, targets: [] }));
    if (cdp && cdp.port && Array.isArray(cdp.targets) && cdp.targets.length > 0) {
      await ensureLiveBridgeIfNeeded({ forceFreshBridge: false, noRemote });
      const ok = await tryHotInject();
      if (ok) {
        return { ok: true, cdpPort: cdp.port };
      }
    }
    await sleep(pollIntervalMs);
  }
  return { ok: false, reason: 'timeout' };
}

async function cmdLaunch(options = {}) {
  const noRemote = options.noRemote === true || process.env.AG_DISABLE_MOBILE_REMOTE === '1';
  const existing = await resolveActiveCdpTarget({ timeoutMs: 1000 }).catch(() => ({ port: null, targets: [] }));

  if (!existing || !existing.port || !Array.isArray(existing.targets) || existing.targets.length === 0) {
    if (hasRunningAntigravityWithoutDebugPort()) {
      const msg = '检测到 Antigravity 已在运行但未开启调试端口（官方软件与数据完好）。\n\n请先彻底退出当前 Antigravity（包括右下角系统托盘图标），再重新双击桌面图标即可一步到位加载增强。';
      console.log(`ℹ️ ${msg.replace(/\n+/g, ' ')}`);
      showWindowsNotice('Antigravity 增强启动提示', msg);
      return;
    }

    const exePath = findAntigravityExe();
    if (!exePath) {
      const msg = '未在默认目录找到 Antigravity.exe（您的软件与数据未受影响）。\n\n请确认已安装 Google Antigravity；若安装在自定义目录，可设置环境变量 ANTIGRAVITY_EXE 指向程序路径后重试。';
      showWindowsNotice('Antigravity 增强启动提示', msg);
      throw new Error(msg.replace(/\n+/g, ' '));
    }
    spawnAntigravityWithDebugPort(exePath);
  }

  const res = await waitAndInject({ timeoutMs: 35000, pollIntervalMs: 600, noRemote });
  if (!res.ok) {
    const msg = '等待 Antigravity 主窗口就绪超时（官方软件与数据未受影响）。\n\n请确认已彻底退出旧窗口（含托盘图标），然后重新双击图标，或在终端运行 ag-context-meter status 查看状态。';
    showWindowsNotice('Antigravity 增强加载超时', msg);
    throw new Error(msg.replace(/\n+/g, ' '));
  }
  console.log(`✅ Antigravity 已启动并完成增强加载（调试端口 ${res.cdpPort}）。`);
}

function readRunningWatchPid() {
  const pidPath = getWatchPidPath();
  if (!fs.existsSync(pidPath)) return null;
  try {
    const raw = JSON.parse(fs.readFileSync(pidPath, 'utf8'));
    const pid = Number(raw?.pid);
    if (pid && pid !== process.pid && isWatchProcessAlive(pid)) {
      return pid;
    }
  } catch {}
  return null;
}

function stopWatchProcess() {
  const pid = readRunningWatchPid();
  if (pid) {
    try { process.kill(pid); } catch {}
  }
  try { fs.unlinkSync(getWatchPidPath()); } catch {}
  return Boolean(pid);
}

async function cmdWatch(options = {}) {
  const existingPid = readRunningWatchPid();
  if (existingPid) {
    console.log(`ℹ️ 后台守望已在运行中（进程号 ${existingPid}），跳过重复启动。`);
    return;
  }

  const pidPath = getWatchPidPath();
  fs.mkdirSync(path.dirname(pidPath), { recursive: true });
  fs.writeFileSync(pidPath, JSON.stringify({
    pid: process.pid,
    rootDir: ROOT_DIR,
    startedAt: Date.now()
  }, null, 2), 'utf8');

  const cleanup = () => {
    try {
      const cur = JSON.parse(fs.readFileSync(pidPath, 'utf8'));
      if (Number(cur?.pid) === process.pid) fs.unlinkSync(pidPath);
    } catch {}
  };
  process.on('exit', cleanup);
  process.on('SIGINT', () => { cleanup(); process.exit(0); });
  process.on('SIGTERM', () => { cleanup(); process.exit(0); });

  const noRemote = options.noRemote === true || process.env.AG_DISABLE_MOBILE_REMOTE === '1';
  const pollMs = Math.max(3000, Number(process.env.AG_WIN_WATCH_INTERVAL_MS || 6000));
  let cooldownUntil = 0;

  while (true) {
    try {
      const now = Date.now();
      if (!fs.existsSync(getAutoDisabledPath()) && now >= cooldownUntil) {
        const live = await queryLiveWindow();
        if (live && live.running && live.pageFound && !live.active) {
          await ensureLiveBridgeIfNeeded({ forceFreshBridge: false, noRemote });
          const ok = await tryHotInject();
          cooldownUntil = Date.now() + (ok ? 8000 : 25000);
        }
      }
    } catch {
      cooldownUntil = Date.now() + 25000;
    }
    await sleep(pollMs);
  }
}

async function main() {
  const args = process.argv.slice(2);
  const cmd = String(args.find(a => !a.startsWith('-')) || 'launch').toLowerCase();
  const noRemote = args.includes('--no-remote') || process.env.AG_DISABLE_MOBILE_REMOTE === '1';
  const jsonMode = args.includes('--json');

  if (cmd === 'launch') {
    await cmdLaunch({ noRemote });
  } else if (cmd === 'watch') {
    await cmdWatch({ noRemote });
  } else if (cmd === 'stop-watch') {
    const stopped = stopWatchProcess();
    console.log(stopped ? '✅ 已停止 Windows 后台守望进程。' : 'ℹ️ 当前未检测到运行中的后台守望进程。');
  } else if (cmd === 'auto-off') {
    fs.mkdirSync(getStateDir(), { recursive: true });
    fs.writeFileSync(getAutoDisabledPath(), String(Date.now()), 'utf8');
    console.log('✅ 已关闭 Windows 自动加载（下次打开 Antigravity 不再自动挂载增强；官方软件不受影响）。');
  } else if (cmd === 'auto-on') {
    try { fs.unlinkSync(getAutoDisabledPath()); } catch {}
    console.log('✅ 已恢复 Windows 自动加载。');
  } else if (cmd === 'watch-status') {
    const pid = readRunningWatchPid();
    const disabled = fs.existsSync(getAutoDisabledPath());
    const exe = findAntigravityExe() || null;
    if (jsonMode) {
      console.log(JSON.stringify({
        watchRunning: Boolean(pid),
        watchPid: pid,
        autoLoadEnabled: !disabled,
        antigravityExe: exe
      }, null, 2));
    } else {
      console.log('Antigravity 增强 Windows 守望状态：');
      console.log(`  - 后台守望：${pid ? `✅ 运行中（进程号 ${pid}）` : '⏸️ 未运行'}`);
      console.log(`  - 自动加载：${disabled ? '⏸️ 已暂停（运行 ag-context-meter auto-on 可恢复）' : '✅ 已开启'}`);
      console.log(`  - 客户端路径：${exe || '未检测到（可设置环境变量 ANTIGRAVITY_EXE 指定）'}`);
    }
  } else {
    console.error(`❌ 暂不支持该操作：${cmd}。请使用 launch / watch / stop-watch / auto-off / auto-on / watch-status。`);
    process.exitCode = 1;
  }
}

if (require.main === module) {
  main().catch(err => {
    console.error(`❌ 操作未完成（官方软件与数据完好）：${err?.message || '未知错误'}。请重试或运行 ag-context-meter check 排查。`);
    process.exitCode = 1;
  });
}

module.exports = { findAntigravityExe, waitAndInject, readRunningWatchPid, stopWatchProcess };
