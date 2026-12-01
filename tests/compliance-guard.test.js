const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { checkRendererSync } = require('../scripts/build-renderer');

const ROOT = path.resolve(__dirname, '..');

test('Google 合规门禁 1: 严禁存在二进制解锁与 ASAR 改包遗留文件', () => {
  const forbiddenFiles = [
    'meter-context-unlock.js',
    'meter-enhance.js',
    'meter-main.js',
    'modular-installer.js',
    'restore.js'
  ];
  for (const rel of forbiddenFiles) {
    assert.equal(fs.existsSync(path.join(ROOT, rel)), false, `磁盘不得存在红线文件: ${rel}`);
  }
  const tracked = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' })
    .split(/\r?\n/)
    .map(s => s.trim())
    .filter(Boolean);
  const deleted = new Set(
    execFileSync('git', ['ls-files', '--deleted'], { cwd: ROOT, encoding: 'utf8' })
      .split(/\r?\n/)
      .map(s => s.trim())
      .filter(Boolean)
  );
  for (const rel of forbiddenFiles) {
    assert.equal(tracked.includes(rel) && !deleted.has(rel), false, `工作区受控文件不得包含红线文件: ${rel}`);
  }
});

test('Google 合规门禁 2: asar-engine 与发布打包配置严禁包含写入、解包或重打包能力', () => {
  const asarEngineSrc = fs.readFileSync(path.join(ROOT, 'asar-engine.js'), 'utf8');
  for (const forbiddenSym of [
    'builtinAsar',
    'loadAsarEngine',
    'createPackageWithOptions',
    'extractAll',
    '@electron/asar'
  ]) {
    assert.equal(asarEngineSrc.includes(forbiddenSym), false, `asar-engine.js 不得包含 ${forbiddenSym}`);
  }

  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  for (const badScript of ['install-patch', 'uninstall-patch', 'install-meter', 'restore']) {
    assert.equal(Object.prototype.hasOwnProperty.call(pkg.scripts || {}, badScript), false, `package.json scripts 不得包含 ${badScript}`);
  }
  assert.equal((pkg.keywords || []).includes('electron-patch'), false, 'package.json keywords 不得包含 electron-patch');

  const pkgJsSrc = fs.readFileSync(path.join(ROOT, 'scripts', 'package-release.js'), 'utf8');
  const pkgPySrc = fs.readFileSync(path.join(ROOT, 'scripts', 'package-release.py'), 'utf8');
  const legacyNames = ['restore.js', 'meter-main.js', 'meter-context-unlock.js', 'modular-installer.js', 'meter-enhance.js', 'i18n-runtime.js'];
  for (const name of legacyNames) {
    assert.equal(pkgJsSrc.includes(name), false, `package-release.js COMMON_FILES 不得包含 ${name}`);
    assert.equal(pkgPySrc.includes(name), false, `package-release.py COMMON_FILES 不得包含 ${name}`);
  }
});

test('Google 合规门禁 3: 全仓源码、脚本与文档严禁残留二进制补丁与 ASAR 改包逃生舱特征', () => {
  const tracked = execFileSync('git', ['ls-files'], { cwd: ROOT, encoding: 'utf8' })
    .split(/\r?\n/)
    .map(s => s.trim())
    .filter(Boolean);
  const scanExts = new Set(['.js', '.mjs', '.cjs', '.py', '.sh', '.bat', '.md', '.json', '.html', '.css']);
  const skipFiles = new Set(['tests/compliance-guard.test.js', 'scripts/upstreams.json', 'scripts/verify-isolated-update-sync.js']);
  const forbiddenPatterns = [
    { name: '.gopclntab', re: /\.gopclntab/i },
    { name: 'findPclntab', re: /\bfindPclntab\b/ },
    { name: 'parsePeEmbedTemplates', re: /\bparsePeEmbedTemplates\b/ },
    { name: 'applyPromptTierToBuffer', re: /\bapplyPromptTierToBuffer\b/ },
    { name: 'applyChineseTitlePatchToBuffer', re: /\bapplyChineseTitlePatchToBuffer\b/ },
    { name: 'applyUnlock', re: /\bapplyUnlock(?:Async)?\b/ },
    { name: 'restoreUnlock', re: /\brestoreUnlock(?:Async)?\b/ },
    { name: 'applyEnhancePatch', re: /\bapplyEnhancePatch\b/ },
    { name: 'allow-asar-patch', re: /--allow-asar-patch|allowAsarPatch/ },
    { name: 'createPackageWithOptions', re: /\bcreatePackageWithOptions\b/ },
    { name: '@electron/asar', re: /@electron\/asar/ },
    { name: 'installContextMeter', re: /\binstallContextMeter\b/ },
    { name: 'generateMeterPreloadCode', re: /\bgenerateMeterPreloadCode\b/ },
    { name: 'generateMeterUtilsCode', re: /\bgenerateMeterUtilsCode\b/ },
    { name: 'codesign-remove', re: /codesign\s+--remove-signature/ }
  ];

  const violations = [];
  for (const rel of tracked) {
    if (skipFiles.has(rel)) continue;
    const ext = path.extname(rel).toLowerCase();
    if (!scanExts.has(ext) && rel !== 'bin/ag-context-meter') continue;
    const fullPath = path.join(ROOT, rel);
    if (!fs.existsSync(fullPath)) continue;
    const content = fs.readFileSync(fullPath, 'utf8');
    for (const pat of forbiddenPatterns) {
      if (pat.re.test(content)) {
        violations.push(`${rel} -> ${pat.name}`);
      }
    }
  }
  assert.deepEqual(violations, [], `检测到禁止的二进制补丁或 ASAR 改包特征:\n${violations.join('\n')}`);

  const liveHostSrc = fs.readFileSync(path.join(ROOT, 'live-host.js'), 'utf8');
  for (const deadRoute of ['/context-unlock-status', '/context-unlock-apply', '/context-unlock-restore', '/enhance-status', '/enhance-apply', '/enhance-restore']) {
    assert.equal(liveHostSrc.includes(deadRoute), false, `live-host.js 不得继续注册红线路由 ${deadRoute}`);
  }
});

test('Google 合规门禁 4: CLI 运行时拒绝 install / unlock / restore 等历史改包命令', () => {
  const cliPath = path.join(ROOT, 'cli.js');
  for (const args of [
    ['install'],
    ['install', '--allow-asar-patch'],
    ['unlock'],
    ['unlock-status'],
    ['unlock-restore'],
    ['restore']
  ]) {
    const res = spawnSync(process.execPath, [cliPath, ...args], {
      cwd: ROOT,
      encoding: 'utf8',
      env: { ...process.env, AG_METER_TEST_MODE: '1' }
    });
    assert.notEqual(res.status, 0, `node cli.js ${args.join(' ')} 必须返回非 0 退出码`);
  }
  const helpRes = spawnSync(process.execPath, [cliPath, 'help'], {
    cwd: ROOT,
    encoding: 'utf8',
    env: { ...process.env, AG_METER_TEST_MODE: '1' }
  });
  assert.equal(helpRes.status, 0);
  assert.equal(helpRes.stdout.includes('--allow-asar-patch'), false);
  assert.equal(helpRes.stdout.includes('cli.js unlock'), false);
});

test('Google 合规门禁 5: runAutoAcceptTick 严格排除 interaction-takeover-card 与交互确认框', () => {
  const vm = require('node:vm');
  const overlaySrc = fs.readFileSync(path.join(ROOT, 'ag-enhancer-overlay.js'), 'utf8');
  const fnStart = overlaySrc.indexOf('function runAutoAcceptTick()');
  assert.ok(fnStart > 0, 'ag-enhancer-overlay.js 应包含 runAutoAcceptTick');
  const fnSlice = overlaySrc.slice(fnStart, fnStart + 1800);
  assert.ok(fnSlice.includes('[data-testid="interaction-takeover-card"]'), 'runAutoAcceptTick 必须显式排除 interaction-takeover-card');
  assert.ok(fnSlice.includes('[data-testid="inline-permission-card"]'), 'runAutoAcceptTick 必须显式排除 inline-permission-card');

  // 最小 DOM 行为验证：即便手动开启 autoAccept，也不得自动点击交互提问卡或权限卡上的 Continue / Allow once / Accept
  const storageMap = new Map([['ag_suite_auto_accept', 'true']]);
  let clickedCount = 0;
  const mkNode = (tag) => {
    const attrs = new Map();
    let ownText = '';
    const n = {
      tagName: tag.toUpperCase(),
      nodeType: 1,
      children: [],
      childNodes: [],
      parentElement: null,
      shadowRoot: null,
      style: { setProperty() {}, removeProperty() {}, getPropertyValue: () => '' },
      classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
      offsetWidth: 100,
      offsetHeight: 32,
      disabled: false,
      get id() { return attrs.get('id') || ''; },
      set id(v) { attrs.set('id', String(v || '')); },
      get textContent() { return n.children.length ? n.children.map(c => c.textContent).join('') : ownText; },
      set textContent(v) { ownText = String(v ?? ''); },
      innerHTML: '',
      value: '',
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.get(k) ?? null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); },
      appendChild(ch) { if (ch) { ch.parentElement = n; n.children.push(ch); n.childNodes.push(ch); } return ch; },
      remove() {},
      closest(sel) {
        const parts = String(sel).split(',').map(s => s.trim()).filter(Boolean);
        let cur = n;
        while (cur) {
          for (const p of parts) {
            const m = p.match(/^\[([^=\]]+)="([^"]+)"\]$/);
            if (m && cur.getAttribute?.(m[1]) === m[2]) return cur;
            if (p.startsWith('#') && cur.id === p.slice(1)) return cur;
          }
          cur = cur.parentElement;
        }
        return null;
      },
      querySelectorAll(sel) {
        const res = [];
        const parts = String(sel).split(',').map(s => s.trim());
        const walk = (c) => {
          for (const ch of c.children || []) {
            if (parts.includes(ch.tagName.toLowerCase())) res.push(ch);
            walk(ch);
          }
        };
        walk(n);
        return res;
      },
      querySelector(sel) { return n.querySelectorAll(sel)[0] || null; },
      getElementById(id) {
        const walk = (c) => {
          for (const ch of c.children || []) {
            if (ch.id === id) return ch;
            const r = walk(ch);
            if (r) return r;
          }
          return null;
        };
        return walk(n);
      },
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent() {},
      click() { clickedCount += 1; }
    };
    return n;
  };
  const body = mkNode('body');
  const main = mkNode('main');
  const takeover = mkNode('div');
  takeover.setAttribute('data-testid', 'interaction-takeover-card');
  const continueBtn = mkNode('button');
  continueBtn.textContent = 'Continue';
  const allowBtn = mkNode('button');
  allowBtn.textContent = 'Allow once';
  const acceptBtn = mkNode('button');
  acceptBtn.textContent = 'Accept';
  takeover.appendChild(continueBtn);
  takeover.appendChild(allowBtn);
  takeover.appendChild(acceptBtn);
  main.appendChild(takeover);
  body.appendChild(main);

  const doc = {
    body,
    head: mkNode('head'),
    documentElement: body,
    hidden: false,
    createElement: mkNode,
    getElementById: (id) => body.getElementById(id),
    querySelectorAll: (sel) => body.querySelectorAll(sel),
    querySelector: (sel) => body.querySelector(sel),
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {}
  };
  const sandbox = {
    window: {
      __APP_CONFIG__: {},
      contextMeterAPI: { getSettings: () => Promise.resolve({ uiPreferences: { autoAccept: true } }) },
      localStorage: { getItem: k => storageMap.get(k) ?? null, setItem() {}, removeItem() {} },
      matchMedia: () => ({ matches: false, addEventListener() {} }),
      getComputedStyle: () => ({ getPropertyValue: () => '' }),
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent() {},
      innerWidth: 1280,
      innerHeight: 800,
      navigator: { platform: 'MacIntel', userAgent: 'Macintosh' }
    },
    document: doc,
    location: { protocol: 'https:', hostname: '127.0.0.1', pathname: '/c/11111111-1111-1111-1111-111111111111' },
    localStorage: { getItem: k => storageMap.get(k) ?? null, setItem() {}, removeItem() {} },
    MutationObserver: class { observe() {} disconnect() {} },
    Node: function Node() {},
    HTMLElement: function HTMLElement() {},
    Element: function Element() {},
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
    __AGContextMeterCore: require('../meter-core'),
    CustomEvent: class { constructor(t, i) { this.type = t; this.detail = i?.detail; } },
    Event: class { constructor(t) { this.type = t; } },
    setTimeout: () => 1,
    clearTimeout() {},
    setInterval: () => 1,
    clearInterval() {},
    requestAnimationFrame: () => 1,
    cancelAnimationFrame() {},
    fetch: () => Promise.resolve({ ok: false }),
    AbortController,
    Date,
    URL,
    console
  };
  sandbox.self = sandbox.window;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(overlaySrc, sandbox);
  sandbox.__AGEnhancer.setAutoAccept(true);
  assert.equal(sandbox.__AGEnhancer.getAutoAccept(), true);
  assert.equal(clickedCount, 0, '即使开启 autoAccept，也不得自动点击 interaction-takeover-card 内任何确认/继续按钮');
});

test('单源构建防漂移门禁 6: meter-renderer.js 必须与 src/renderer/ 构建结果逐字节一致', () => {
  // 1. 正向校验：仓库当前产物与 src/renderer/ 拼装结果逐字节一致
  const res = checkRendererSync();
  assert.equal(
    res.ok,
    true,
    `检测到渲染层源/产物漂移（首处差异第 ${res.firstDiffLine || '?'} 行），请先将改动同步到 src/renderer/ 后运行 npm run build:renderer`
  );

  // 2. CLI 校验：node scripts/build-renderer.js --check 返回 0
  const cliCheck = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'build-renderer.js'), '--check'], {
    cwd: ROOT,
    encoding: 'utf8'
  });
  assert.equal(cliCheck.status, 0, `build-renderer --check 应返回 0，实际输出:\n${cliCheck.stdout}\n${cliCheck.stderr}`);

  // 3. 反向校验：人为篡改临时副本应立刻被门禁拦截并定位首处差异行号
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ag-renderer-drift-'));
  try {
    const driftedFile = path.join(tmpDir, 'meter-renderer.js');
    const cleanContent = fs.readFileSync(path.join(ROOT, 'meter-renderer.js'), 'utf8');
    const lines = cleanContent.split(/\r?\n/);
    lines.splice(Math.min(5, lines.length), 0, '// synthetic drift line');
    fs.writeFileSync(driftedFile, lines.join('\n'), 'utf8');

    const driftedRes = checkRendererSync({ targetFile: driftedFile });
    assert.equal(driftedRes.ok, false, '篡改副本必须触发防漂移拦截');
    assert.equal(driftedRes.reason, 'drift');
    assert.ok(driftedRes.firstDiffLine >= 1, '应精确定位首个差异行号');
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }
});
