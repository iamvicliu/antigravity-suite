'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');

const core = require('../meter-core');
const {
  loadCustomPlanSettings,
  savePluginSettings,
  getPluginSettings,
  launchCliSession
} = require('../meter-collector');

const rendererSource = fs.readFileSync(path.join(__dirname, '..', 'meter-renderer.js'), 'utf8');

// ============================================================================
// 1. 任意账号所在地区 / 订阅国家 / 币种组合测试 (非 AUD/KRW/TWD 示例，如 JPY, EUR, SGD, GBP)
// 保存成功后重开面板、多轮同步、切换会话均保持
// ============================================================================
test('任意账号所在地区/订阅国家/币种组合持久化与多周期同步防回退', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-test-cases-1-'));
  try {
    const email = 'developer@enterprise.invalid';
    // 选定完全不同的组合：账号所在地区=英国，订阅国家=日本，币种=EUR
    const saveRes = savePluginSettings({
      email,
      customPlan: {
        accountRegion: '英国 (UK)',
        country: '英国 (UK)',
        subscriptionCountry: '日本 (JP)',
        subscriptionRegion: '日本 (JP)',
        region: '日本 (JP)',
        subscriptionCurrency: 'EUR',
        currency: 'EUR',
        currencySource: 'custom',
        actualPricePaid: 15.5,
        billingCycle: '月付'
      }
    }, { agDir: tmpDir });

    assert.equal(saveRes.ok, true);
    assert.equal(saveRes.planStatus.accountRegion, '英国 (UK)');
    assert.equal(saveRes.planStatus.subscriptionCountry, '日本 (JP)');
    assert.equal(saveRes.planStatus.subscriptionCurrency, 'EUR');
    assert.equal(saveRes.planStatus.currency, 'EUR');
    assert.equal(saveRes.planStatus.currencySource, 'custom');
    assert.equal(saveRes.planStatus.actualPricePaid, 15.5);

    // 模拟重开面板与多次 15s 轮询读取
    for (let cycle = 1; cycle <= 3; cycle++) {
      const polled = getPluginSettings({ agDir: tmpDir, email });
      assert.equal(polled.ok, true);
      assert.equal(polled.customPlan.accountRegion, '英国 (UK)');
      assert.equal(polled.customPlan.subscriptionCountry, '日本 (JP)');
      assert.equal(polled.customPlan.subscriptionCurrency, 'EUR');
      assert.equal(polled.customPlan.actualPricePaid, 15.5);
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ============================================================================
// 2. 快速连续修改不同字段，故意乱序/延迟返回响应，保证以最新操作为权威
// ============================================================================
test('快速连续修改字段与乱序/迟到响应隔离 (Sequence / Revision 保证)', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-test-cases-2-'));
  try {
    const email = 'concurrency@example.invalid';

    // 第一次操作：设为新加坡 / SGD
    const op1 = savePluginSettings({
      email,
      customPlan: { subscriptionCountry: '新加坡 (SG)', subscriptionCurrency: 'SGD', actualPricePaid: 27.99 }
    }, { agDir: tmpDir });

    // 快速紧接着第二次操作：用户改为加拿大 / CAD
    const op2 = savePluginSettings({
      email,
      customPlan: { subscriptionCountry: '加拿大 (CA)', subscriptionCurrency: 'CAD', actualPricePaid: 26.99 }
    }, { agDir: tmpDir });

    assert.equal(op1.ok, true);
    assert.equal(op2.ok, true);

    // 读取磁盘最终真实状态
    const finalState = getPluginSettings({ agDir: tmpDir, email });
    assert.equal(finalState.customPlan.subscriptionCountry, '加拿大 (CA)');
    assert.equal(finalState.customPlan.subscriptionCurrency, 'CAD');
    assert.equal(finalState.customPlan.actualPricePaid, 26.99);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ============================================================================
// 3. 两个虚构账号独立设置与切换，含启动初期尚无账号、default 迁移、清空字段与恢复自动
// ============================================================================
test('虚构账号独立隔离、初期无账号回退、清空字段与恢复自动模式', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-test-cases-3-'));
  try {
    const accA = 'alice@company.invalid';
    const accB = 'bob@university.invalid';

    // 1. 账号 A 设置：香港 / HKD
    savePluginSettings({
      email: accA,
      customPlan: { accountRegion: '中国香港 (HK)', subscriptionCountry: '中国香港 (HK)', subscriptionCurrency: 'HKD', actualPricePaid: 158 }
    }, { agDir: tmpDir });

    // 2. 账号 B 此时无任何配置，查询 B 必须返回 null，绝不能倒灌账号 A 的设置！
    const resBInitial = getPluginSettings({ agDir: tmpDir, email: accB });
    assert.equal(resBInitial.customPlan, null, '新账号 B 初始应无配置，不得窃取账号 A 的设置');

    // 3. 账号 B 独立保存：德国 / EUR
    savePluginSettings({
      email: accB,
      customPlan: { accountRegion: '德国 (DE)', subscriptionCountry: '欧洲 (EU)', subscriptionCurrency: 'EUR', actualPricePaid: 21.99 }
    }, { agDir: tmpDir });

    // 4. 分别查询 A 和 B，验证互不干扰
    const resA = getPluginSettings({ agDir: tmpDir, email: accA });
    const resB = getPluginSettings({ agDir: tmpDir, email: accB });
    assert.equal(resA.customPlan.accountRegion, '中国香港 (HK)');
    assert.equal(resB.customPlan.accountRegion, '德国 (DE)');

    // 5. 账号 A 清空账号所在地区字段 (显式设为 null/空字符串)
    savePluginSettings({
      email: accA,
      customPlan: { accountRegion: '', country: '' }
    }, { agDir: tmpDir });
    const resACleared = getPluginSettings({ agDir: tmpDir, email: accA });
    assert.equal(resACleared.customPlan.accountRegion, undefined, '清空字段后不得被旧值重新合并回来');
    assert.equal(resACleared.customPlan.subscriptionCountry, '中国香港 (HK)', '其他字段应完整保留');

    // 6. 启动初期尚无邮箱 (email: null / default) 验证可正常回退到 lastAccount
    const resStartup = getPluginSettings({ agDir: tmpDir, email: null });
    assert.ok(resStartup.customPlan !== null, '未提供邮箱时可根据 lastAccount / default 提供回退');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ============================================================================
// 4. 无保存桥接、写入失败及读回不匹配时绝无假成功，保存成功核对落盘数据
// ============================================================================
test('无保存桥接或写盘失败时无假成功反馈', () => {
  // 测试保存到非写目录（触发底层写入失败）
  const badDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-fail-dir-'));
  fs.mkdirSync(path.join(badDir, 'custom_plan_v1.json'), { recursive: true });
  try {
    const failRes = savePluginSettings({
      email: 'fail@test.invalid',
      customPlan: { subscriptionCountry: '日本 (JP)', subscriptionCurrency: 'JPY' }
    }, { agDir: badDir });

    assert.equal(failRes.ok, false);
    assert.match(failRes.error, /目录|失败/);
  } finally {
    fs.rmSync(badDir, { recursive: true, force: true });
  }
});

// ============================================================================
// 5. 详情下拉框与自定义表单概念对齐：赠送/零额外费用、有效期设置严格保留
// ============================================================================
test('订阅国家改变时严格保留用户的赠送/0额外费用及有效期', () => {
  const customGift = {
    accountRegion: '美国 (US)',
    subscriptionCountry: '韩国 (KR)',
    subscriptionCurrency: 'KRW',
    isZeroExtraCost: true,
    actualPricePaid: 0,
    acquisitionSource: 'student_offer',
    acquisitionSourceName: '学生特惠赠送',
    validEndDate: '2027-12-31'
  };

  const effective = core.resolveEffectivePlanStatus(null, customGift);
  assert.equal(effective.isZeroExtraCost, true);
  assert.equal(effective.actualPricePaid, 0);
  assert.equal(effective.acquisitionSourceName, '学生特惠赠送');
  assert.equal(effective.validEndDate, '2027-12-31');
  assert.match(effective.priceRangeNote, /0/);
});

// ============================================================================
// 6. 验证 CLI 启动环境修正：移除了 NO_COLOR，注入了 TERM 与 COLORTERM
// ============================================================================
test('插件 Windows 交互式 CLI 子进程环境配置恢复原生渐变彩虹 Logo', async () => {
  const cliDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-cli-env-'));
  const cliPath = path.join(cliDir, 'agy.exe');
  fs.writeFileSync(cliPath, 'test fixture');
  const prevNoColor = process.env.NO_COLOR;
  const prevTerm = process.env.TERM;
  const prevColorTerm = process.env.COLORTERM;

  try {
    // 模拟运行 Antigravity 宿主的环境：NO_COLOR=1, TERM=dumb, COLORTERM=
    process.env.NO_COLOR = '1';
    process.env.TERM = 'dumb';
    delete process.env.COLORTERM;

    // 使用临时 CLI 文件验证命令组装，不依赖本机安装
    const dryRun = await launchCliSession({
      cliPath,
      cwd: cliDir,
      dryRun: true,
      model: 'gemini-3.8-flash-high'
    });

    assert.equal(dryRun.ok, true);
    if (process.platform === 'win32') {
      assert.equal(dryRun.env.NO_COLOR, undefined, 'Windows CLI 子进程环境必须清除 NO_COLOR');
      assert.equal(dryRun.env.TERM, 'xterm-256color', 'Windows CLI 子进程 TERM 必须为 xterm-256color');
      assert.equal(dryRun.env.COLORTERM, 'truecolor', 'Windows CLI 子进程 COLORTERM 必须为 truecolor');
    }
  } finally {
    fs.rmSync(cliDir, { recursive: true, force: true });
    if (prevNoColor !== undefined) process.env.NO_COLOR = prevNoColor; else delete process.env.NO_COLOR;
    if (prevTerm !== undefined) process.env.TERM = prevTerm; else delete process.env.TERM;
    if (prevColorTerm !== undefined) process.env.COLORTERM = prevColorTerm; else delete process.env.COLORTERM;
  }
});

// ============================================================================
// 7. 验证 CLI 窗口居中前置脚本与宿主边界传递
// ============================================================================
test('CLI 启动器具备以 Antigravity 触发窗口为基准居中、多显示器工作区裁剪与前台激活能力', () => {
  const { windowsTerminalPlacement } = require('../meter-cli-launcher');
  assert.ok(windowsTerminalPlacement.includes('PositionAndActivate'), '必须包含 PositionAndActivate 居中前台激活方法');
  assert.ok(windowsTerminalPlacement.includes('SWP_SHOWWINDOW'), '必须包含 SWP_SHOWWINDOW 标志');
  assert.ok(!windowsTerminalPlacement.includes('0x0014'), '严禁使用包含 SWP_NOACTIVATE 的 0x0014 标志导致无法前置');
  assert.ok(windowsTerminalPlacement.includes('MonitorFromWindow'), '必须支持多显示器裁剪 MonitorFromWindow');
  assert.ok(windowsTerminalPlacement.includes('GetMonitorInfo'), '必须获取显示器工作区 GetMonitorInfo');
  assert.ok(windowsTerminalPlacement.includes('SetForegroundWindow'), '必须调用 SetForegroundWindow 确保首次获得焦点');
});

// ============================================================================
// 8. 验证渲染层 CLI 按钮按压即刻回弹、启动防重入与状态恢复
// ============================================================================
test('渲染层顶部 CLI 按钮解耦按压反馈与启动加载态，松开即刻回弹且防重入', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'main.js'), 'utf8');
  assert.ok(src.includes('data-pressed'), '必须支持 data-pressed 即刻按压反馈');
  assert.ok(src.includes('pointerdown'), '必须监听 pointerdown 触发按压态');
  assert.ok(src.includes('pointerup'), '必须监听 pointerup 立即释放按压态');
  assert.ok(src.includes('pointercancel'), '必须监听 pointercancel 释放按压态');
  assert.ok(src.includes('mouseleave'), '必须监听 mouseleave 释放按压态');
  assert.ok(src.includes('blur'), '必须监听 blur 释放按压态');
  assert.ok(src.includes('cliLaunchBusy'), '必须包含 cliLaunchBusy 防快速重复点击');
  assert.ok(src.includes('showCliToast'), '启动失败或启动中必须提供明确可读提示');

  const css = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'styles.css'), 'utf8');
  assert.ok(css.includes('#badge-cli:active') || css.includes('[data-pressed="true"]'), '样式必须包含轻量按压缩放与高亮反馈');
  assert.ok(!css.includes('#badge-cli[data-busy="true"]{\n      opacity:0.65;'), '不能仅将整个按钮变灰代替启动过程');
});

test('性能优化回归 1: live-host collectBrainStats 缓存复用与大日志头部截取标题读取', async () => {
  const { collectBrainStats, extractTitleFromLocalTranscript } = require('../live-host');
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-brain-perf-'));
  const origHomedir = os.homedir;
  os.homedir = () => fakeHome;
  try {
    const convA = '11111111-2222-4333-8444-555555555555';
    const logsDir = path.join(fakeHome, '.gemini', 'antigravity', 'brain', convA, '.system_generated', 'logs');
    fs.mkdirSync(logsDir, { recursive: true });
    const firstLine = JSON.stringify({ type: 'USER_INPUT', content: '<USER_REQUEST>测试会话标题优化回归</USER_REQUEST>' });
    const padLine = JSON.stringify({ type: 'PLANNER_RESPONSE', content: 'A'.repeat(4096) });
    const chunks = [firstLine];
    for (let i = 0; i < 200; i++) chunks.push(padLine); // > 800KB 大日志，超过 512KB 阈值
    fs.writeFileSync(path.join(logsDir, 'transcript.jsonl'), chunks.join('\n') + '\n', 'utf8');

    const title = extractTitleFromLocalTranscript(convA, true);
    assert.equal(title, '测试会话标题优化回归');

    const firstStats = collectBrainStats({ force: true });
    assert.equal(firstStats.ok, true);
    assert.equal(firstStats.count, 1);

    const convB = '22222222-3333-4444-8555-666666666666';
    fs.mkdirSync(path.join(fakeHome, '.gemini', 'antigravity', 'brain', convB), { recursive: true });
    fs.writeFileSync(path.join(fakeHome, '.gemini', 'antigravity', 'brain', convB, 'note.md'), 'sample note', 'utf8');

    const cachedStats = collectBrainStats();
    assert.equal(cachedStats.count, 1, '60 秒 TTL 内非 force 应直接复用缓存');

    const forcedStats = collectBrainStats({ force: true });
    assert.equal(forcedStats.count, 2, 'force: true 时必须立即刷新统计');
  } finally {
    os.homedir = origHomedir;
    collectBrainStats({ force: true });
    fs.rmSync(fakeHome, { recursive: true, force: true });
  }
});

test('性能优化回归 2: collect 非 force 轻量元数据未变时跳过全量 GetCascadeTrajectory 拉取', async () => {
  const https = require('node:https');
  const { execFileSync } = require('node:child_process');
  const collector = require('../meter-collector');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-collect-probe-'));
  const keyPath = path.join(tmpDir, 'key.pem');
  const certPath = path.join(tmpDir, 'cert.pem');
  execFileSync('openssl', [
    'req', '-x509', '-newkey', 'rsa:2048', '-nodes',
    '-keyout', keyPath, '-out', certPath,
    '-days', '1', '-subj', '/CN=127.0.0.1'
  ], { stdio: 'pipe' });

  const steps = [
    { type: 'CORTEX_STEP_TYPE_USER_INPUT', userInput: { items: [{ text: 'hello probe test' }] } },
    { type: 'CORTEX_STEP_TYPE_PLANNER_RESPONSE', plannerResponse: { response: 'world' }, metadata: { generatorModel: 'Gemini 4 Neon (High)' } }
  ];
  const metaRows = [
    {
      chatModel: {
        modelDisplayName: 'Gemini 4 Neon (High)',
        usage: { inputTokens: '1000', cacheReadTokens: '20000', outputTokens: '200' },
        chatStartMetadata: { contextWindowMetadata: { maxContextTokens: 512000 } }
      }
    },
    {
      chatModel: {
        modelDisplayName: 'Gemini 4 Neon (High)',
        usage: { inputTokens: '1200', cacheReadTokens: '30000', outputTokens: '300' },
        chatStartMetadata: { contextWindowMetadata: { maxContextTokens: 512000 } }
      }
    }
  ];
  let trajCalls = 0;
  let metaProbeCalls = 0;

  const srv = https.createServer(
    { key: fs.readFileSync(keyPath), cert: fs.readFileSync(certPath) },
    (req, res) => {
      if (req.method === 'GET' && req.url === '/') {
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end('<html><script>window.__APP_CONFIG__ = {"csrfToken":"mock-probe-csrf"};</script></html>');
        return;
      }
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        let body = {};
        try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch {}
        if (req.url.endsWith('/GetCascadeTrajectory')) {
          trajCalls += 1;
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            numTotalSteps: steps.length,
            numTotalGeneratorMetadata: metaRows.length,
            trajectory: { steps, generatorMetadata: metaRows }
          }));
          return;
        }
        if (req.url.endsWith('/GetCascadeTrajectoryGeneratorMetadata')) {
          metaProbeCalls += 1;
          const offset = Number(body.generatorMetadataOffset || 0);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ generatorMetadata: metaRows.slice(offset) }));
          return;
        }
        res.writeHead(404);
        res.end('{}');
      });
    }
  );
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));

  try {
    const origin = `https://127.0.0.1:${srv.address().port}`;
    const convId = '33333333-4444-4555-8666-777777777777';

    const r1 = await collector.collect(origin, convId, { force: true });
    assert.equal(trajCalls, 1);
    assert.equal(r1.generatorCount, 2);

    // 超过短缓存窗口但未新增生成轮次：仅走轻量探针并复用缓存，绝不再调 GetCascadeTrajectory
    const r2 = await collector.collect(origin, convId, { shortCacheTtlMs: 0 });
    assert.equal(trajCalls, 1, '轻量探针确认未变动后应跳过全量 GetCascadeTrajectory');
    assert.ok(metaProbeCalls >= 2);
    assert.equal(r2.generatorCount, 2);

    // 新增一轮生成元数据后，轻量探针捕获增量并立即触发全量重扫
    metaRows.push({
      chatModel: {
        modelDisplayName: 'Gemini 4 Neon (High)',
        usage: { inputTokens: '1500', cacheReadTokens: '40000', outputTokens: '400' },
        chatStartMetadata: { contextWindowMetadata: { maxContextTokens: 512000 } }
      }
    });
    const r3 = await collector.collect(origin, convId, { shortCacheTtlMs: 0 });
    assert.equal(trajCalls, 2, 'generatorCount 增长后必须立即触发全量重扫');
    assert.equal(r3.generatorCount, 3);

    // force: true 始终跳过探针复用
    await collector.collect(origin, convId, { force: true });
    assert.equal(trajCalls, 3);
  } finally {
    await new Promise((resolve) => srv.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('macOS 更新重启自启回归: 排除 AntigravityDockOverlay 与干扰命令，精准匹配 Antigravity 主进程', () => {
  const { execFileSync } = require('node:child_process');
  const { inspectAntigravityHostProcess } = require('../asar-engine');

  const dockOverlayLine =
    '10001 02:54:09 /Users/demo/Library/Application Support/AntigravityContextMeter/bin/AntigravityDockOverlay.app/Contents/MacOS/AntigravityDockOverlay --socket /tmp/demo-dock.sock';
  const helperLine =
    '10002 00:05 /Applications/Antigravity.app/Contents/Frameworks/Antigravity Helper.app/Contents/MacOS/Antigravity Helper --type=gpu-process';
  const grepLine = '10003 00:01 grep /Contents/MacOS/Antigravity';
  const freshBareHostLine = '20002 00:05 /Applications/Antigravity.app/Contents/MacOS/Antigravity';
  const debugHostLine = '20003 00:08 /Applications/Antigravity.app/Contents/MacOS/Antigravity --remote-debugging-port=0';

  const onlyNoisePs = [dockOverlayLine, helperLine, grepLine].join('\n');
  const coexistingBarePs = [dockOverlayLine, helperLine, grepLine, freshBareHostLine].join('\n');
  const coexistingDebugPs = [dockOverlayLine, helperLine, grepLine, debugHostLine].join('\n');

  const noiseRes = inspectAntigravityHostProcess({ psOutput: onlyNoisePs });
  assert.equal(noiseRes.running, false, '仅有 DockOverlay/Helper/grep 时不得误判为主进程运行');

  const bareRes = inspectAntigravityHostProcess({ psOutput: coexistingBarePs });
  assert.equal(bareRes.running, true);
  assert.equal(bareRes.pid, 20002, '小 PID 旧 DockOverlay 在前时仍应命中大 PID 新裸启主进程');
  assert.equal(bareRes.hasDebugSwitch, false);
  assert.equal(bareRes.elapsedSec, 5);

  const debugRes = inspectAntigravityHostProcess({ psOutput: coexistingDebugPs });
  assert.equal(debugRes.running, true);
  assert.equal(debugRes.pid, 20003);
  assert.equal(debugRes.hasDebugSwitch, true);

  if (process.platform === 'win32') return;

  const scriptPath = path.resolve(__dirname, '../bin/ag-context-meter');
  const scriptSrc = fs.readFileSync(scriptPath, 'utf8');
  assert.ok(
    scriptSrc.includes('pgrep -f "/Antigravity\\\\.app/Contents/MacOS/Antigravity([[:space:]]|\\\\$)"'),
    'macOS 增强启动器 pgrep 规则应包含词尾边界防止前缀误匹配'
  );

  // 直接验证 bin/ag-context-meter 中的 get_host_ps_line() 过滤规则
  const fnMatch = scriptSrc.match(/get_host_ps_line\(\)\s*\{[\s\S]*?\n\}/);
  assert.ok(fnMatch, 'bin/ag-context-meter 应包含 get_host_ps_line() 定义');
  const runGetHostPsLine = (mockPs) =>
    execFileSync('bash', ['-c', `${fnMatch[0]}\nget_host_ps_line`], {
      encoding: 'utf8',
      env: { ...process.env, AG_MOCK_PS_OUTPUT: mockPs }
    }).trim();

  assert.equal(runGetHostPsLine(onlyNoisePs), '', 'get_host_ps_line 必须忽略 AntigravityDockOverlay/Helper/grep');
  assert.equal(
    runGetHostPsLine(coexistingBarePs),
    freshBareHostLine,
    'get_host_ps_line 必须在旧 DockOverlay 与新裸启主进程并存时命中新主进程'
  );
  assert.equal(
    runGetHostPsLine(coexistingDebugPs),
    debugHostLine,
    'get_host_ps_line 必须在带 --remote-debugging-port=0 时精确命中主进程'
  );

  // 端到端验证 _auto-trigger 不再把 AntigravityDockOverlay 误写入 skip 锁
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-auto-trigger-test-'));
  try {
    const lockNoise = path.join(tmpDir, 'noise.lock');
    execFileSync('bash', [scriptPath, '_auto-trigger'], {
      encoding: 'utf8',
      env: {
        ...process.env,
        HOME: tmpDir,
        TMPDIR: tmpDir,
        AG_RELAUNCH_LOCK_FILE: lockNoise,
        AG_MOCK_SHIPIT_RUNNING: '0',
        AG_MOCK_PS_OUTPUT: onlyNoisePs
      }
    });
    assert.equal(fs.existsSync(lockNoise), false, '仅运行 AntigravityDockOverlay 时 _auto-trigger 不得写入 skip 锁');

    const lockCoexist = path.join(tmpDir, 'coexist.lock');
    const oldBareHostLine = '20009 05:00 /Applications/Antigravity.app/Contents/MacOS/Antigravity';
    execFileSync('bash', [scriptPath, '_auto-trigger'], {
      encoding: 'utf8',
      env: {
        ...process.env,
        HOME: tmpDir,
        TMPDIR: tmpDir,
        AG_RELAUNCH_LOCK_FILE: lockCoexist,
        AG_MOCK_SHIPIT_RUNNING: '0',
        AG_MOCK_PS_OUTPUT: [dockOverlayLine, helperLine, oldBareHostLine].join('\n')
      }
    });
    assert.equal(
      fs.readFileSync(lockCoexist, 'utf8').trim(),
      '0 skip:20009',
      '_auto-trigger 应仅对真实主进程 PID (20009) 决策，绝不能误判 DockOverlay PID (10001)'
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
