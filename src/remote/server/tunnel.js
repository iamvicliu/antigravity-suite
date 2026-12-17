'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawn } = require('child_process');
const { getStateDir } = require('../../../asar-engine');
const { safeReadJsonSync, safeWriteJsonSync } = require('../../../meter-storage');
const { detectProxyConfig } = require('../../../meter-proxy');
const { DEFAULT_REMOTE_PORT } = require('./settings');

function createTunnelDomain({ configSecurity }) {
  const {
    getRemoteConfigPath,
    getTunnelStatePath,
    normalizeTunnelMode,
    validateCloudflareTunnelToken,
    validateTunnelHostname,
    validateTailscaleCustomHost,
    loadOrCreateRemoteConfig,
    saveRemoteTunnelConfig
  } = configSecurity;

// ==================== Cloudflare Tunnel 管理 (免登录 Quick Tunnel + 自有账号 Named Tunnel) ====================

function getCloudflaredInstallGuide(platform = process.platform) {
  const commands = {
    darwin: 'brew install cloudflared',
    win32: 'winget install --id Cloudflare.cloudflared',
    linux: 'mkdir -p ~/.local/bin && curl -fsSL https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 -o ~/.local/bin/cloudflared && chmod +x ~/.local/bin/cloudflared'
  };
  const key = commands[platform] ? platform : 'linux';
  return {
    platform: key,
    command: commands[key],
    commands
  };
}

const cloudflaredBinCache = { key: null, path: '', checkedAt: 0 };

function resolveCloudflaredBinary() {
  const customEnv = String(process.env.AG_CLOUDFLARED_BIN || '').trim();
  const now = Date.now();
  if (cloudflaredBinCache.key === customEnv) {
    const ttl = cloudflaredBinCache.path ? 300000 : 60000;
    if ((now - cloudflaredBinCache.checkedAt) < ttl) {
      if (!cloudflaredBinCache.path || fs.existsSync(cloudflaredBinCache.path)) {
        return cloudflaredBinCache.path;
      }
    }
  }
  const cacheResult = (binPath) => {
    cloudflaredBinCache.key = customEnv;
    cloudflaredBinCache.path = binPath;
    cloudflaredBinCache.checkedAt = Date.now();
    return binPath;
  };
  const candidates = [];
  if (customEnv) candidates.push(customEnv);
  if (process.platform === 'win32') {
    candidates.push(
      path.join(process.env['ProgramFiles'] || 'C:\\Program Files', 'cloudflared', 'cloudflared.exe'),
      path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'cloudflared', 'cloudflared.exe'),
      path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WinGet', 'Links', 'cloudflared.exe')
    );
  } else {
    candidates.push(
      '/opt/homebrew/bin/cloudflared',
      '/usr/local/bin/cloudflared',
      path.join(os.homedir(), '.local', 'bin', 'cloudflared'),
      '/usr/bin/cloudflared'
    );
  }
  for (const p of candidates) {
    if (!p) continue;
    try {
      if (fs.existsSync(p) && fs.statSync(p).isFile()) return cacheResult(p);
    } catch {}
  }
  try {
    const cmd = process.platform === 'win32' ? 'where' : 'which';
    const out = execFileSync(cmd, ['cloudflared'], {
      timeout: 600,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true
    }).split(/\r?\n/)[0]?.trim();
    if (out && fs.existsSync(out)) return cacheResult(out);
  } catch {}
  return cacheResult('');
}

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function writeTunnelStateFile(payload) {
  const stPath = getTunnelStatePath();
  safeWriteJsonSync(stPath, payload, { indent: 2 });
  try {
    fs.chmodSync(stPath, 0o600);
  } catch {}
}

function removeTunnelStateFile() {
  try {
    const stPath = getTunnelStatePath();
    if (fs.existsSync(stPath)) fs.unlinkSync(stPath);
  } catch {}
}

function reapStaleCloudflaredPid() {
  const stPath = getTunnelStatePath();
  const loaded = safeReadJsonSync(stPath, null);
  if (!loaded.ok || !loaded.data || !Number.isInteger(loaded.data.pid)) {
    removeTunnelStateFile();
    return false;
  }
  const pid = loaded.data.pid;
  if (!isPidAlive(pid)) {
    removeTunnelStateFile();
    return false;
  }
  let shouldKill = process.platform === 'win32';
  if (!shouldKill) {
    try {
      const cmdline = execFileSync('ps', ['-p', String(pid), '-o', 'command='], {
        timeout: 600,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore']
      }).trim();
      shouldKill = /cloudflared/i.test(cmdline);
    } catch {}
  }
  if (shouldKill) {
    try { process.kill(pid, 'SIGTERM'); } catch {}
  }
  removeTunnelStateFile();
  return shouldKill;
}

function readPersistedTunnelStatus() {
  const cfg = loadOrCreateRemoteConfig();
  if (!cfg.tunnelEnabled) {
    return {
      enabled: false,
      mode: cfg.tunnelMode,
      state: 'stopped',
      pid: null,
      publicUrl: '',
      error: '',
      binaryAvailable: Boolean(resolveCloudflaredBinary())
    };
  }
  if (cfg.tunnelMode === 'external') {
    const hostCheck = validateTunnelHostname(cfg.tunnelHostname);
    if (hostCheck.ok) {
      return {
        enabled: true,
        mode: 'external',
        state: 'running',
        pid: null,
        publicUrl: hostCheck.origin,
        error: '',
        binaryAvailable: Boolean(resolveCloudflaredBinary())
      };
    }
    return {
      enabled: true,
      mode: 'external',
      state: 'error',
      pid: null,
      publicUrl: '',
      error: hostCheck.error || '请先填写有效的外部托管固定域名 (https://...)',
      binaryAvailable: Boolean(resolveCloudflaredBinary())
    };
  }
  const loaded = safeReadJsonSync(getTunnelStatePath(), null);
  if (loaded.ok && loaded.data && Number.isInteger(loaded.data.pid) && isPidAlive(loaded.data.pid)) {
    return {
      enabled: true,
      mode: normalizeTunnelMode(loaded.data.mode),
      state: loaded.data.state || 'running',
      pid: loaded.data.pid,
      publicUrl: String(loaded.data.publicUrl || ''),
      error: String(loaded.data.error || ''),
      binaryAvailable: Boolean(resolveCloudflaredBinary())
    };
  }
  return {
    enabled: true,
    mode: cfg.tunnelMode,
    state: 'stopped',
    pid: null,
    publicUrl: '',
    error: '',
    binaryAvailable: Boolean(resolveCloudflaredBinary())
  };
}

function resolveEmptyCloudflaredConfigPath(options = {}) {
  const plat = options.platform || process.platform;
  if (plat !== 'win32') {
    if (fs.existsSync('/dev/null')) {
      return { ok: true, path: '/dev/null', error: '' };
    }
  }
  const baseDir = options.baseDir || path.dirname(getRemoteConfigPath());
  const candidates = [path.join(baseDir, '.cloudflared-empty.yml')];
  if (options.fallbackDir !== null) {
    const fbDir = options.fallbackDir || os.tmpdir();
    if (fbDir && fbDir !== baseDir) {
      candidates.push(path.join(fbDir, 'ag-cloudflared-empty.yml'));
    }
  }
  let lastErr = '';
  for (const emptyPath of candidates) {
    try {
      const dir = path.dirname(emptyPath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(emptyPath, '', 'utf8');
      const st = fs.statSync(emptyPath);
      if (st.isFile() && st.size === 0) {
        return { ok: true, path: emptyPath, error: '' };
      }
      lastErr = `隔离配置文件非空 (size=${st.size})`;
    } catch (err) {
      lastErr = err?.message || String(err || 'unknown error');
    }
  }
  return {
    ok: false,
    path: '',
    error: `无法创建 cloudflared 隔离空配置文件（${lastErr || '写入失败'}），已中止启动以避免误读宿主机 ~/.cloudflared/config.yml`
  };
}

function createCloudflareTunnelController(getPort) {
  let child = null;
  let state = 'stopped';
  let publicUrl = '';
  let errorMsg = '';
  let mode = 'quick';
  let killEscalationTimer = null;
  let autoRetryTimer = null;
  let consecutiveFailures = 0;
  let lastAutoRetryAt = 0;

  const clearAutoRetryTimer = () => {
    if (autoRetryTimer) {
      clearTimeout(autoRetryTimer);
      autoRetryTimer = null;
    }
  };

  const scheduleAutoRetry = () => {
    clearAutoRetryTimer();
    if (process.env.AG_REMOTE_SKIP_PROBES === '1' || state === 'stopped') return;
    const cfgNow = loadOrCreateRemoteConfig();
    if (!cfgNow.tunnelEnabled) return;
    if (/(?:Token 无效|请先填写有效|未检测到 cloudflared|隔离空配置文件)/i.test(errorMsg || '')) return;
    if (consecutiveFailures >= 5) return;
    const delay = Math.min(30000, 3000 * Math.pow(2, consecutiveFailures));
    consecutiveFailures += 1;
    autoRetryTimer = setTimeout(() => {
      autoRetryTimer = null;
      if (state !== 'error') return;
      const curCfg = loadOrCreateRemoteConfig();
      if (!curCfg.tunnelEnabled) return;
      lastAutoRetryAt = Date.now();
      void start(curCfg);
    }, delay);
    autoRetryTimer.unref?.();
  };

  const getStatus = () => {
    const cfg = loadOrCreateRemoteConfig();
    return {
      enabled: Boolean(cfg.tunnelEnabled),
      mode: cfg.tunnelMode || mode,
      state,
      pid: (child && child.pid && isPidAlive(child.pid)) ? child.pid : null,
      publicUrl: state === 'running' ? publicUrl : '',
      error: errorMsg,
      binaryAvailable: Boolean(resolveCloudflaredBinary())
    };
  };

  const stop = async () => {
    clearAutoRetryTimer();
    consecutiveFailures = 0;
    if (killEscalationTimer) {
      clearTimeout(killEscalationTimer);
      killEscalationTimer = null;
    }
    const target = child;
    child = null;
    state = 'stopped';
    publicUrl = '';
    errorMsg = '';
    removeTunnelStateFile();
    if (target && !target.killed) {
      await new Promise((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          resolve();
        };
        target.once('exit', finish);
        try { target.kill('SIGTERM'); } catch { finish(); }
        killEscalationTimer = setTimeout(() => {
          try { target.kill('SIGKILL'); } catch {}
          finish();
        }, 450);
        killEscalationTimer.unref?.();
      });
    }
    return getStatus();
  };

  const start = async (overrideCfg = null) => {
    clearAutoRetryTimer();
    let cfg = overrideCfg || loadOrCreateRemoteConfig();
    mode = normalizeTunnelMode(cfg.tunnelMode);
    if (!cfg.tunnelEnabled) {
      return await stop();
    }
    if (mode === 'external') {
      if (child) await stop();
      mode = 'external';
      const hostCheck = validateTunnelHostname(cfg.tunnelHostname);
      if (!hostCheck.ok) {
        state = 'error';
        publicUrl = '';
        errorMsg = !String(cfg.tunnelHostname || '').trim()
          ? '请先填写有效的外部托管固定域名 (https://...)'
          : hostCheck.error;
        removeTunnelStateFile();
        return getStatus();
      }
      state = 'running';
      publicUrl = hostCheck.origin;
      errorMsg = '';
      consecutiveFailures = 0;
      writeTunnelStateFile({
        pid: null,
        mode: 'external',
        state: 'running',
        publicUrl,
        error: '',
        startedAt: Date.now()
      });
      return getStatus();
    }
    const bin = resolveCloudflaredBinary();
    if (!bin) {
      const installGuide = getCloudflaredInstallGuide();
      state = 'error';
      publicUrl = '';
      errorMsg = `未检测到 cloudflared（可执行 ${installGuide.command} 安装）`;
      return getStatus();
    }
    if (mode === 'named') {
      const hostCheck = validateTunnelHostname(cfg.tunnelHostname);
      if (!hostCheck.ok) {
        state = 'error';
        publicUrl = '';
        errorMsg = !String(cfg.tunnelHostname || '').trim()
          ? '请先填写有效的 Cloudflare 固定域名 (https://...) 与 Tunnel Token'
          : hostCheck.error;
        return getStatus();
      }
      const tokCheck = validateCloudflareTunnelToken(cfg.tunnelToken);
      if (!tokCheck.ok) {
        state = 'error';
        publicUrl = '';
        errorMsg = !String(cfg.tunnelToken || '').trim()
          ? '请先填写有效的 Cloudflare 固定域名 (https://...) 与 Tunnel Token'
          : tokCheck.error;
        return getStatus();
      }
      if (tokCheck.token && tokCheck.token !== cfg.tunnelToken) {
        cfg = { ...cfg, tunnelToken: tokCheck.token };
      }
    }

    if (child) await stop();
    mode = normalizeTunnelMode(cfg.tunnelMode);
    state = 'starting';
    publicUrl = '';
    errorMsg = '';

    const port = Number(typeof getPort === 'function' ? getPort() : cfg.port) || DEFAULT_REMOTE_PORT;
    const emptyCfg = resolveEmptyCloudflaredConfigPath();
    if (!emptyCfg.ok || !emptyCfg.path) {
      state = 'error';
      publicUrl = '';
      errorMsg = emptyCfg.error || '无法创建 cloudflared 隔离空配置文件，已中止启动';
      return getStatus();
    }
    const args = mode === 'named'
      ? ['tunnel', '--config', emptyCfg.path, '--no-autoupdate', '--edge-ip-version', '4', '--protocol', 'http2', 'run']
      : ['tunnel', '--config', emptyCfg.path, '--no-autoupdate', '--edge-ip-version', '4', '--protocol', 'http2', '--url', `http://127.0.0.1:${port}`];

    const childEnv = { ...process.env };
    const appendNoProxy = (cur) => {
      const base = String(cur || '').trim();
      const parts = base ? base.split(',').map((s) => s.trim()).filter(Boolean) : [];
      for (const local of ['127.0.0.1', 'localhost', '::1']) {
        if (!parts.includes(local)) parts.push(local);
      }
      return parts.join(',');
    };
    childEnv.NO_PROXY = appendNoProxy(childEnv.NO_PROXY);
    childEnv.no_proxy = appendNoProxy(childEnv.no_proxy);
    try {
      const proxyCfg = detectProxyConfig();
      const proxyUrl = proxyCfg?.httpProxy || proxyCfg?.allProxy || proxyCfg?.url;
      if (proxyCfg?.enabled && proxyUrl && !childEnv.HTTPS_PROXY && !childEnv.https_proxy) {
        childEnv.HTTPS_PROXY = proxyUrl;
        childEnv.HTTP_PROXY = proxyUrl;
      }
    } catch {}
    if (mode === 'named') {
      childEnv.TUNNEL_TOKEN = cfg.tunnelToken;
    }

    return await new Promise((resolve) => {
      let settled = false;
      let quickUrlCandidate = '';
      let quickRegistered = false;
      const markQuickRunning = (urlStr) => {
        if (!urlStr || child !== spawned) return;
        publicUrl = urlStr;
        state = 'running';
        errorMsg = '';
        consecutiveFailures = 0;
        writeTunnelStateFile({
          pid: spawned.pid,
          mode,
          state,
          publicUrl,
          error: '',
          startedAt: Date.now()
        });
        clearTimeout(waitTimer);
        settle();
      };
      const settle = () => {
        if (settled) return;
        if (mode === 'quick' && quickUrlCandidate && state === 'starting' && child === spawned && !errorMsg) {
          publicUrl = quickUrlCandidate;
          state = 'running';
          consecutiveFailures = 0;
          writeTunnelStateFile({
            pid: spawned.pid,
            mode,
            state,
            publicUrl,
            error: '',
            startedAt: Date.now()
          });
        }
        settled = true;
        resolve(getStatus());
      };

      const waitTimer = setTimeout(settle, 9000);
      waitTimer.unref?.();

      const spawned = spawn(bin, args, {
        stdio: ['ignore', 'pipe', 'pipe'],
        env: childEnv,
        windowsHide: true
      });
      child = spawned;
      let lastErrLine = '';

      const handleChunk = (buf) => {
        if (child !== spawned) return;
        const text = String(buf || '');
        const cleanLines = text
          .replace(/\x1b\[[0-9;]*m/g, '')
          .replace(/\beyJ[A-Za-z0-9+/_-]{8,}=*(?:\.[A-Za-z0-9+/_-]+=*)*/g, '[REDACTED]')
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
        for (const line of cleanLines) {
          if (/\b(?:ERR|FTL|FATAL)\b/i.test(line) || /\bfailed to\b/i.test(line)) {
            lastErrLine = line.replace(/^\d{4}-\d{2}-\d{2}T\S+\s+(?:ERR|FTL)\s*/i, '').slice(0, 180);
          }
        }
        if (mode === 'quick') {
          const m = text.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com\b/i);
          if (m) {
            quickUrlCandidate = m[0];
          }
          if (/Registered tunnel connection|Connection [0-9a-f-]+ registered/i.test(text)) {
            quickRegistered = true;
          }
          if (quickUrlCandidate && quickRegistered) {
            markQuickRunning(quickUrlCandidate);
          } else {
            const mErr = text.match(/failed to request quick Tunnel:\s*([^\r\n]+)/i);
            if (mErr) errorMsg = `Cloudflare 临时隧道连接失败: ${mErr[1].trim()}`;
          }
        } else {
          if (/Registered tunnel connection|Connection [0-9a-f-]+ registered/i.test(text)) {
            publicUrl = cfg.tunnelHostname;
            state = 'running';
            errorMsg = '';
            consecutiveFailures = 0;
            writeTunnelStateFile({
              pid: spawned.pid,
              mode,
              state,
              publicUrl,
              error: '',
              startedAt: Date.now()
            });
            clearTimeout(waitTimer);
            settle();
          } else if (/(?:failed to unmarshal|Provided Tunnel token is not valid|Unauthorized|ERR .*token)/i.test(text)) {
            errorMsg = 'Cloudflare Tunnel Token 无效或已被吊销';
          }
        }
      };

      spawned.stdout?.on('data', handleChunk);
      spawned.stderr?.on('data', handleChunk);

      spawned.once('error', (err) => {
        if (child !== spawned) return;
        child = null;
        const wasStopped = state === 'stopped';
        state = 'error';
        publicUrl = '';
        errorMsg = err?.message || '启动 cloudflared 失败';
        removeTunnelStateFile();
        clearTimeout(waitTimer);
        settle();
        if (!wasStopped) scheduleAutoRetry();
      });

      spawned.once('exit', (code) => {
        if (child !== spawned) return;
        child = null;
        const wasStopped = state === 'stopped';
        if (!wasStopped) {
          state = 'error';
          publicUrl = '';
          if (!errorMsg) {
            errorMsg = lastErrLine
              ? `cloudflared 异常退出: ${lastErrLine}`
              : `cloudflared 意外退出 (code=${code ?? 'signal'})`;
          }
        }
        removeTunnelStateFile();
        clearTimeout(waitTimer);
        settle();
        if (!wasStopped) scheduleAutoRetry();
      });
    });
  };

  const ensureRunning = () => {
    const cfg = loadOrCreateRemoteConfig();
    if (!cfg.tunnelEnabled) return getStatus();
    if (state === 'running' || state === 'starting') return getStatus();
    const now = Date.now();
    if (state === 'error' && now - lastAutoRetryAt < 8000) return getStatus();
    lastAutoRetryAt = now;
    void start(cfg);
    return getStatus();
  };

  return {
    start,
    stop,
    getStatus,
    ensureRunning,
    configure: async (patch = {}) => {
      if (patch.tailscaleCustomHost !== undefined && String(patch.tailscaleCustomHost || '').trim()) {
        const tsCheck = validateTailscaleCustomHost(patch.tailscaleCustomHost);
        if (!tsCheck.ok) {
          return { ...getStatus(), validationError: tsCheck.error };
        }
      }
      const prevCfg = loadOrCreateRemoteConfig();
      const patchCh = (patch.enabledChannels && typeof patch.enabledChannels === 'object') ? patch.enabledChannels : {};
      const nextTunnelEnabled = patch.enabled !== undefined
        ? Boolean(patch.enabled)
        : (patch.tunnelEnabled !== undefined
            ? Boolean(patch.tunnelEnabled)
            : (typeof patchCh.tunnel === 'boolean' ? patchCh.tunnel : prevCfg.tunnelEnabled));
      const nextModeRaw = patch.tunnelMode !== undefined ? patch.tunnelMode : prevCfg.tunnelMode;
      const nextMode = normalizeTunnelMode(nextModeRaw);
      const touchesTunnel = patch.enabled !== undefined
        || patch.tunnelEnabled !== undefined
        || patch.tunnelMode !== undefined
        || patch.tunnelHostname !== undefined
        || patch.tunnelToken !== undefined
        || typeof patchCh.tunnel === 'boolean';

      let validationError = '';
      if (nextMode !== 'external' && patch.tunnelToken !== undefined && String(patch.tunnelToken || '').trim()) {
        const tokCheck = validateCloudflareTunnelToken(patch.tunnelToken);
        if (!tokCheck.ok) validationError = tokCheck.error;
      }
      if (!validationError && touchesTunnel && nextTunnelEnabled && nextMode === 'external') {
        const hostRaw = patch.tunnelHostname !== undefined ? patch.tunnelHostname : prevCfg.tunnelHostname;
        const hostCheck = validateTunnelHostname(hostRaw);
        if (!hostCheck.ok) {
          validationError = !String(hostRaw || '').trim()
            ? '请先填写有效的外部托管固定域名 (https://...)'
            : hostCheck.error;
        }
      }
      if (!validationError && touchesTunnel && nextTunnelEnabled && nextMode === 'named') {
        const hostRaw = patch.tunnelHostname !== undefined ? patch.tunnelHostname : prevCfg.tunnelHostname;
        const hostCheck = validateTunnelHostname(hostRaw);
        if (!hostCheck.ok) {
          validationError = hostCheck.error;
        } else {
          const effTokenRaw = patch.tunnelToken !== undefined ? patch.tunnelToken : prevCfg.tunnelToken;
          const tokCheck = validateCloudflareTunnelToken(effTokenRaw);
          if (!tokCheck.ok) {
            validationError = !String(effTokenRaw || '').trim()
              ? '请粘贴 Cloudflare Tunnel Token 或 cloudflared service install 命令'
              : tokCheck.error;
          }
        }
      }
      if (validationError) {
        if (child) await stop();
        state = 'error';
        publicUrl = '';
        errorMsg = validationError;
        return getStatus();
      }

      const nextCfg = saveRemoteTunnelConfig(patch);
      if (!nextCfg.tunnelEnabled) {
        await stop();
        return getStatus();
      }
      const tunnelConfigChanged = prevCfg.tunnelEnabled !== nextCfg.tunnelEnabled
        || prevCfg.tunnelMode !== nextCfg.tunnelMode
        || prevCfg.tunnelHostname !== nextCfg.tunnelHostname
        || prevCfg.tunnelToken !== nextCfg.tunnelToken;
      if (!tunnelConfigChanged && (state === 'running' || state === 'starting')) {
        errorMsg = '';
        return getStatus();
      }
      if (!touchesTunnel && !tunnelConfigChanged) {
        return getStatus();
      }
      await stop();
      return await start(nextCfg);
    }
  };
}


  return {
    getCloudflaredInstallGuide,
    resolveCloudflaredBinary,
    isPidAlive,
    writeTunnelStateFile,
    removeTunnelStateFile,
    reapStaleCloudflaredPid,
    readPersistedTunnelStatus,
    resolveEmptyCloudflaredConfigPath,
    createCloudflareTunnelController
  };
}

module.exports = { createTunnelDomain };
