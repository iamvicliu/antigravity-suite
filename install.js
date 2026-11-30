'use strict';
/**
 * Antigravity Context Meter 运行态零改包 CDP 热注入与热清理引擎
 * 本模块绝不修改、解包或重打包官方 app.asar 或客户端二进制文件。
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { getStateDir, findAsarPath, resolveActiveCdpTarget } = require('./asar-engine');

async function tryHotDispose() {
  try {
    const appData = process.env.APPDATA || (process.platform === 'darwin'
      ? path.join(os.homedir(), 'Library', 'Application Support')
      : path.join(os.homedir(), '.config'));

    // 严格安全隔离门禁：若处于测试模式，严禁连接真实运行环境的 AppData/DevTools 端口！
    if (process.env.AG_METER_TEST_MODE === '1' || process.env.NODE_ENV === 'test') {
      const isIsolatedTemp = appData.toLowerCase().includes(os.tmpdir().toLowerCase());
      if (!isIsolatedTemp) return false;
    }

    const { targets } = await resolveActiveCdpTarget({ timeoutMs: 2500 });
    for (const target of targets) {
      let ws = null;
      try {
        ws = new WebSocket(target.webSocketDebuggerUrl);
        await new Promise((resolve, reject) => {
          ws.addEventListener('open', resolve, { once: true });
          ws.addEventListener('error', reject, { once: true });
        });
        ws.send(JSON.stringify({
          id: 1,
          method: 'Runtime.evaluate',
          params: {
            expression: 'try { window.__AGEnhancer?.dispose?.(); } catch {} try { window.__AGY_CTX_CAPSULE_DISPOSE__?.(); window.__AGY_CTX_CAPSULE_ACTIVE__ = false; } catch {} try { window.__antigravityZhPatchCleanup?.(); } catch {} try { window.__AGContextMeter?.dispose?.(); } catch {}'
          }
        }));
        await new Promise(r => setTimeout(r, 100));
      } catch {} finally {
        if (ws) { try { ws.close(); } catch {} }
      }
    }
    return targets.length > 0;
  } catch {
    return false;
  }
}

// findAsarPath 由 ./asar-engine 纯路径共享模块提供并导出

const hotAssetFileCache = new Map();
let hotBundleCache = { sig: '', bundle: '' };
let hotExactCache = { sig: '', latestExact: {}, latestExactJson: '{}' };
let hotHansMetaCache = { sig: '', expectedHansFp: '' };
let hotEnhancerMetaCache = { sig: '', expectedEnhancerVer: '' };
let hotPulseMetaCache = { sig: '', expectedPulseVer: '' };

function readCachedAssetText(filePath) {
  const absPath = path.resolve(filePath);
  try {
    const st = fs.statSync(absPath);
    const sig = `${absPath}|${st.mtimeMs}:${st.size}`;
    const cached = hotAssetFileCache.get(absPath);
    if (cached && cached.sig === sig) {
      return { sig, content: cached.content, exists: true };
    }
    const content = fs.readFileSync(absPath, 'utf8');
    hotAssetFileCache.set(absPath, { sig, content });
    return { sig, content, exists: true };
  } catch {
    hotAssetFileCache.delete(absPath);
    return { sig: `${absPath}|missing`, content: '', exists: false };
  }
}

function loadHotInjectAssets(baseDir) {
  const coreEntry = readCachedAssetText(path.join(baseDir, 'meter-core.js'));
  const rendererEntry = readCachedAssetText(path.join(baseDir, 'meter-renderer.js'));
  const bundleSig = `${coreEntry.sig}|${rendererEntry.sig}`;
  if (hotBundleCache.sig !== bundleSig) {
    hotBundleCache = {
      sig: bundleSig,
      bundle: [coreEntry.content, rendererEntry.content].join('\n')
    };
  }

  const hansEntry = readCachedAssetText(path.join(baseDir, 'antigravity-hans-overlay.js'));
  const hansOverlay = hansEntry.content;
  if (hotHansMetaCache.sig !== hansEntry.sig) {
    const hansFpMatch = hansOverlay.match(/const\s+PATCH_FINGERPRINT\s*=\s*['"]([^'"]+)['"]/);
    hotHansMetaCache = { sig: hansEntry.sig, expectedHansFp: hansFpMatch ? hansFpMatch[1] : '' };
  }
  const expectedHansFp = hotHansMetaCache.expectedHansFp;

  const enhancerEntry = readCachedAssetText(path.join(baseDir, 'ag-enhancer-overlay.js'));
  const enhancerOverlay = enhancerEntry.content;
  if (hotEnhancerMetaCache.sig !== enhancerEntry.sig) {
    const enhancerVerMatch = enhancerOverlay.match(/globalThis\.__AGEnhancer\s*=\s*\{[\s\S]*?version\s*:\s*['"]([^'"]+)['"]/);
    hotEnhancerMetaCache = { sig: enhancerEntry.sig, expectedEnhancerVer: enhancerVerMatch ? enhancerVerMatch[1] : '' };
  }
  const expectedEnhancerVer = hotEnhancerMetaCache.expectedEnhancerVer;

  const pulseEntry = readCachedAssetText(path.join(baseDir, 'pulse-capsule-overlay.js'));
  const pulseOverlay = pulseEntry.content;
  if (hotPulseMetaCache.sig !== pulseEntry.sig) {
    const pulseVerMatch = pulseOverlay.match(/const\s+CAPSULE_VERSION\s*=\s*['"]([^'"]+)['"]/);
    hotPulseMetaCache = { sig: pulseEntry.sig, expectedPulseVer: pulseVerMatch ? pulseVerMatch[1] : '' };
  }
  const expectedPulseVer = hotPulseMetaCache.expectedPulseVer;

  const i18nExactPath = path.join(baseDir, 'i18n', 'zh-CN.json');
  const exactEntry = readCachedAssetText(i18nExactPath);
  if (hotExactCache.sig !== exactEntry.sig) {
    let latestExact = {};
    if (exactEntry.exists && exactEntry.content) {
      try {
        const parsedExact = JSON.parse(exactEntry.content);
        if (parsedExact && parsedExact.exact && typeof parsedExact.exact === 'object') {
          latestExact = parsedExact.exact;
        }
      } catch {}
    }
    const latestExactJson = JSON.stringify(latestExact)
      .replace(/</g, '\\u003c')
      .replace(/\u2028/g, '\\u2028')
      .replace(/\u2029/g, '\\u2029');
    hotExactCache = { sig: exactEntry.sig, latestExact, latestExactJson };
  }

  return {
    bundle: hotBundleCache.bundle,
    hansOverlay,
    expectedHansFp,
    hansSig: hansEntry.sig,
    enhancerOverlay,
    expectedEnhancerVer,
    pulseOverlay,
    expectedPulseVer,
    exactSig: hotExactCache.sig,
    latestExactJson: hotExactCache.latestExactJson
  };
}

async function tryHotInject(options = {}) {
  try {
    const appData = process.env.APPDATA || (process.platform === 'darwin'
      ? path.join(os.homedir(), 'Library', 'Application Support')
      : path.join(os.homedir(), '.config'));

    // 严格安全隔离门禁：若处于测试模式，严禁连接真实运行环境的 AppData/DevTools 端口！
    if (process.env.AG_METER_TEST_MODE === '1' || process.env.NODE_ENV === 'test') {
      const isIsolatedTemp = appData.toLowerCase().includes(os.tmpdir().toLowerCase());
      if (!isIsolatedTemp) return false;
    }

    const { targets } = await resolveActiveCdpTarget({ timeoutMs: 2500 });
    if (!targets.length) return false;

    const stateDir = getStateDir();
    const livePath = fs.existsSync(path.join(stateDir, '.live-session.json'))
      ? path.join(stateDir, '.live-session.json')
      : path.join(__dirname, '.live-session.json');
    const liveInfo = fs.existsSync(livePath) ? JSON.parse(fs.readFileSync(livePath, 'utf8')) : null;
    const {
      bundle,
      hansOverlay,
      expectedHansFp,
      hansSig,
      enhancerOverlay,
      expectedEnhancerVer,
      pulseOverlay,
      expectedPulseVer,
      exactSig,
      latestExactJson
    } = loadHotInjectAssets(__dirname);

    const isolatedBridgeExpr = `(function() {
      if (!window.__AGY_I18N_DATA__) return false;
      var latestExact = ${latestExactJson};
      window.__AGY_ISOLATED_EXACT_SIG__ = ${JSON.stringify(exactSig)};
      if (window.__AGY_I18N_DATA__.exact && latestExact) {
        try { Object.assign(window.__AGY_I18N_DATA__.exact, latestExact); } catch (e) {}
      }
      if (window.__AGY_CACHE__) {
        try {
          if (typeof Map !== 'undefined' && window.__AGY_CACHE__ instanceof Map && Map.prototype && typeof Map.prototype.clear === 'function') {
            Map.prototype.clear.call(window.__AGY_CACHE__);
          } else if (typeof window.__AGY_CACHE__.clear === 'function') {
            window.__AGY_CACHE__.clear();
          }
        } catch (e) {}
      }
      if (window.__AGY_ISOLATED_LIVE_BRIDGE__ === '2.2.0') {
        try { window.__AGY_UPGRADE_STALE_ZH__ && window.__AGY_UPGRADE_STALE_ZH__(); } catch (e) {}
        try { window.__AGY_SYNC_ISOLATED_LOCALE__ && window.__AGY_SYNC_ISOLATED_LOCALE__(); } catch (e) {}
        return true;
      }
      window.__AGY_ISOLATED_LIVE_BRIDGE__ = '2.2.0';
      var exact = (window.__AGY_I18N_DATA__ && window.__AGY_I18N_DATA__.exact) || {};
      var rev = Object.create(null);
      var canon = {
        '新增': 'New',
        '新建': 'New',
        '新建会话': 'New Conversation',
        '自动化': 'Automations',
        '自定义扩展': 'Customizations',
        '项目列表': 'Projects',
        '设置': 'Settings',
        '扩展': 'Extensions',
        '扩展插件': 'Extensions',
        '收件箱': 'Inbox',
        '文件列表': 'Files',
        '概览': 'Overview',
        '极速': 'Turbo',
        '极速模式': 'Turbo mode',
        '智能体权限预设选择器，当前：极速': 'Agent permissions preset selector, current: Turbo',
        '无限': 'Turbo',
        '无限模式': 'Turbo mode',
        '智能规划': 'Planning',
        '快速执行': 'Fast',
        '标准': 'Default',
        '自动': 'Auto',
        '请求审核': 'Request Review',
        '始终继续': 'Always Proceed'
      };
      function scoreKey(k) {
        var s = 0;
        if (/^[A-Z][a-z]/.test(k)) s += 4;
        if (/[a-z]/.test(k) && !/^[a-z]/.test(k)) s += 2;
        if (k.length <= 32) s += 1;
        return s;
      }
      for (var ek in exact) {
        if (!Object.prototype.hasOwnProperty.call(exact, ek)) continue;
        var zv = exact[ek];
        if (!zv || typeof zv !== 'string') continue;
        var tz = zv.trim();
        var prev = rev[tz];
        if (!prev || scoreKey(ek) > scoreKey(prev)) rev[tz] = ek;
      }
      for (var ck in canon) rev[ck] = canon[ck];
      function isZhEnabled() {
        try {
          var ah = String(document.documentElement && document.documentElement.getAttribute ? (document.documentElement.getAttribute('data-ag-hans-lang') || '') : '').trim();
          if (/^en/i.test(ah)) return false;
          if (/^zh/i.test(ah)) return true;
          var as = String(document.documentElement && document.documentElement.getAttribute ? (document.documentElement.getAttribute('data-ag-suite-locale') || '') : '').trim();
          if (as && !/^(?:zh|cn)/i.test(as)) return false;
          var hl = String(localStorage.getItem('antigravityHansLang') || '').trim();
          if (/^en/i.test(hl)) return false;
          var sl = String(localStorage.getItem('ag_suite_locale') || '').trim();
          if (sl && !/^(?:zh|cn)/i.test(sl)) return false;
        } catch (e) {}
        return true;
      }
      var cache = window.__AGY_CACHE__;
      if (cache && !cache.__agWrappedByLiveBridge) {
        cache.__agWrappedByLiveBridge = true;
        var origHas = cache.has.bind(cache);
        var origGet = cache.get.bind(cache);
        cache.has = function(k) { return !isZhEnabled() ? true : origHas(k); };
        cache.get = function(k) { return !isZhEnabled() ? null : origGet(k); };
      }
      var ATTRS = ['title', 'placeholder', 'aria-label', 'data-tooltip', 'alt', 'aria-description'];
      var SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'CODE', 'PRE', 'NOSCRIPT', 'SVG', 'PATH', 'CANVAS', 'IFRAME', 'VIDEO', 'AUDIO']);
      function shouldSkipEl(el) {
        if (!el || el.nodeType !== 1) return false;
        if (SKIP_TAGS.has(el.tagName)) return true;
        if (el.id === 'ag-context-meter' || el.id === 'ag-quick-capsule-bar' || el.id === 'ag-quota-popover' || el.id === 'ag-chat-nav-float') return true;
        if (el.closest && el.closest('#ag-context-meter, #ag-quick-capsule-bar, #ag-quota-popover, #ag-chat-nav-float, [data-agy-context-capsule], #__agy_ctx_capsule_tooltip__, [data-testid="user-input-step"], [aria-label="User message"], [aria-label="用户消息"], [data-testid="conversation-row-sidebar"] span.truncate')) return true;
        return false;
      }
      function lookupRev(str) {
        if (!str || typeof str !== 'string') return null;
        var t = str.trim();
        if (!t || !/[\\u4e00-\\u9fa5]/.test(t)) return null;
        if (Object.prototype.hasOwnProperty.call(rev, t)) return rev[t];
        var pm = t.match(/^(.+?)([：:…\\.？\\?!！]+)$/);
        if (pm) {
          var base = pm[1].trim();
          var punc = pm[2] === '：' ? ':' : pm[2];
          if (Object.prototype.hasOwnProperty.call(rev, base)) return rev[base] + punc;
        }
        return null;
      }
      function revertIsolatedDom() {
        function visit(el) {
          if (!el || el.nodeType !== 1 || shouldSkipEl(el)) return;
          el._agyScanId = 0;
          for (var i = 0; i < ATTRS.length; i++) {
            var attr = ATTRS[i];
            var val = el.getAttribute && el.getAttribute(attr);
            if (val) {
              var enA = lookupRev(val);
              if (enA) el.setAttribute(attr, enA);
            }
            el['_agyDone_' + attr] = undefined;
          }
          for (var ch = el.firstChild; ch; ch = ch.nextSibling) {
            if (ch.nodeType === 3) {
              if (typeof ch._agySourceEn === 'string' && ch._agySourceEn !== ch.nodeValue) {
                ch.nodeValue = ch._agySourceEn;
              } else if (ch.nodeValue) {
                var enT = lookupRev(ch.nodeValue);
                if (enT) {
                  var lead = ch.nodeValue.match(/^\\s*/)[0];
                  var tail = ch.nodeValue.match(/\\s*$/)[0];
                  ch.nodeValue = lead + enT + tail;
                }
              }
              ch._agyOriginal = ch.nodeValue;
            } else if (ch.nodeType === 1) {
              visit(ch);
            }
          }
        }
        if (document.documentElement) {
          visit(document.documentElement);
          if (document.documentElement.lang && /^zh/i.test(document.documentElement.lang)) {
            document.documentElement.lang = 'en';
          }
        }
      }
      function clearIsolatedMarks(el) {
        if (!el || el.nodeType !== 1) return;
        el._agyScanId = 0;
        for (var i = 0; i < ATTRS.length; i++) el['_agyDone_' + ATTRS[i]] = undefined;
        for (var ch = el.firstChild; ch; ch = ch.nextSibling) {
          if (ch.nodeType === 3) ch._agyOriginal = undefined;
          else if (ch.nodeType === 1) clearIsolatedMarks(ch);
        }
      }
      var STALE_ZH_UPGRADES = {
        '极速': { zh: '无限', en: 'Turbo' },
        '极速模式': { zh: '无限模式', en: 'Turbo mode' },
        '智能体权限预设选择器，当前：极速': {
          zh: '智能体权限预设选择器，当前：无限',
          en: 'Agent permissions preset selector, current: Turbo'
        }
      };
      function shouldSkipStaleEl(el) {
        if (!el || el.nodeType !== 1) return true;
        var tag = el.tagName;
        if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'TEXTAREA' || tag === 'INPUT' || tag === 'CODE' || tag === 'PRE') return true;
        if (el.id === 'ag-context-meter' || el.id === 'ag-suite-capsule' || el.id === 'ag-suite-settings-panel') return true;
        if (el.isContentEditable) return true;
        if (el.getAttribute && (el.getAttribute('data-testid') === 'user-input-step' || el.getAttribute('data-ag-enhancer') != null)) return true;
        return false;
      }
      function upgradeStaleZhTerms() {
        if (!isZhEnabled() || !document.documentElement) return;
        function walkUpgrade(el) {
          if (shouldSkipStaleEl(el)) return;
          for (var i = 0; i < ATTRS.length; i++) {
            var attr = ATTRS[i];
            if (!el.hasAttribute || !el.hasAttribute(attr)) continue;
            var rawAttr = el.getAttribute(attr);
            if (!rawAttr) continue;
            var attrTrim = rawAttr.trim();
            var attrSpec = STALE_ZH_UPGRADES[attrTrim];
            if (attrSpec) {
              var aLead = rawAttr.match(/^\\s*/)[0];
              var aTail = rawAttr.match(/\\s*$/)[0];
              el.setAttribute(attr, aLead + attrSpec.zh + aTail);
              el['_agySrcAttr_' + attr] = attrSpec.en;
              el['_agyDone_' + attr] = undefined;
              el._agyScanId = 0;
            }
          }
          var inMenuPopup = Boolean(
            el.closest && el.closest('[role="menu"], [role="listbox"], [role="menuitem"], [role="option"], [data-radix-popper-content-wrapper]')
          );
          for (var ch = el.firstChild; ch; ch = ch.nextSibling) {
            if (ch.nodeType === 3 && ch.nodeValue) {
              var rawTxt = ch.nodeValue;
              var txtTrim = rawTxt.trim();
              var txtSpec = STALE_ZH_UPGRADES[txtTrim] || (inMenuPopup && txtTrim === '新建' ? { zh: '新增', en: 'New' } : null);
              if (txtSpec) {
                var tLead = rawTxt.match(/^\\s*/)[0];
                var tTail = rawTxt.match(/\\s*$/)[0];
                ch.nodeValue = tLead + txtSpec.zh + tTail;
                ch._agySourceEn = txtSpec.en;
                ch._agyOriginal = undefined;
                el._agyScanId = 0;
              }
            } else if (ch.nodeType === 1) {
              walkUpgrade(ch);
            }
          }
        }
        walkUpgrade(document.documentElement);
      }
      window.__AGY_UPGRADE_STALE_ZH__ = upgradeStaleZhTerms;
      var lastZh = null;
      function syncIsolatedLocale() {
        var nextZh = isZhEnabled();
        if (lastZh !== null && nextZh === lastZh) return;
        if (!nextZh) {
          revertIsolatedDom();
        } else if (lastZh === false || lastZh === null) {
          if (document.documentElement) {
            clearIsolatedMarks(document.documentElement);
            document.documentElement.lang = 'zh-CN';
          }
          upgradeStaleZhTerms();
          try { if (typeof window.__AGY_RUN_FULL_SCAN__ === 'function') window.__AGY_RUN_FULL_SCAN__(); } catch (e) {}
        }
        lastZh = nextZh;
      }
      window.__AGY_SYNC_ISOLATED_LOCALE__ = syncIsolatedLocale;
      if (window.__AGY_ISOLATED_LOCALE_OBS__ && typeof window.__AGY_ISOLATED_LOCALE_OBS__.disconnect === 'function') {
        try { window.__AGY_ISOLATED_LOCALE_OBS__.disconnect(); } catch (e) {}
      }
      if (document.documentElement && typeof MutationObserver === 'function') {
        var obs = new MutationObserver(syncIsolatedLocale);
        obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-ag-hans-lang', 'data-ag-suite-locale'] });
        window.__AGY_ISOLATED_LOCALE_OBS__ = obs;
      }
      if (window.__AGY_ISOLATED_STORAGE_FN__ && window.removeEventListener) {
        window.removeEventListener('storage', window.__AGY_ISOLATED_STORAGE_FN__);
      }
      window.__AGY_ISOLATED_STORAGE_FN__ = syncIsolatedLocale;
      if (window.addEventListener) window.addEventListener('storage', syncIsolatedLocale);
      syncIsolatedLocale();
      return true;
    })()`;

    let injectedCount = 0;
    for (const target of targets) {
      let ws = null;
      try {
        ws = new WebSocket(target.webSocketDebuggerUrl);
        await new Promise((resolve, reject) => {
          ws.addEventListener('open', resolve, { once: true });
          ws.addEventListener('error', reject, { once: true });
        });
        let seq = 0;
        const execContexts = [];
        const onContextEvent = ev => {
          try {
            const msg = JSON.parse(ev.data);
            if (msg.method === 'Runtime.executionContextCreated' && msg.params?.context) {
              execContexts.push(msg.params.context);
            }
          } catch {}
        };
        ws.addEventListener('message', onContextEvent);
        const sendCdp = (method, params = {}) => new Promise((resolve, reject) => {
          const id = ++seq;
          const timer = setTimeout(() => {
            ws.removeEventListener('message', handler);
            reject(new Error(`CDP ${method} timeout`));
          }, 5000);
          const handler = ev => {
            const d = JSON.parse(ev.data);
            if (d.id === id) {
              clearTimeout(timer);
              ws.removeEventListener('message', handler);
              resolve(d);
            }
          };
          ws.addEventListener('message', handler);
          ws.send(JSON.stringify({ id, method, params }));
        });
        const evalExpr = (expression, contextId) => {
          const params = { expression, returnByValue: true, awaitPromise: true };
          if (typeof contextId === 'number') params.contextId = contextId;
          return sendCdp('Runtime.evaluate', params);
        };
        try {
          await sendCdp('Runtime.enable');
          const targetOrigin = new URL(target.url).origin;
          const exactSigJson = JSON.stringify(exactSig);
          const preloadCheckExpr = options?.onlyMissing
            ? `Boolean(window.__AGY_I18N_DATA__ && !(window.__AGY_ISOLATED_LIVE_BRIDGE__ === '2.2.0' && window.__AGY_ISOLATED_EXACT_SIG__ === ${exactSigJson}))`
            : 'Boolean(window.__AGY_I18N_DATA__)';
          for (const ctx of execContexts) {
            if (ctx?.auxData?.type === 'isolated' && ctx.origin === targetOrigin) {
              const shouldInjectPreload = await evalExpr(preloadCheckExpr, ctx.id).catch(() => null);
              if (shouldInjectPreload?.result?.result?.value === true) {
                await evalExpr(isolatedBridgeExpr, ctx.id).catch(() => null);
              }
            }
          }
        } catch {}
        ws.removeEventListener('message', onContextEvent);
        if (hansOverlay) {
          const hansFpExpr = expectedHansFp ? ` && window.__antigravityZhPatchFingerprint === ${JSON.stringify(expectedHansFp)}` : '';
          const hansSigExpr = hansSig ? ` && window.__antigravityZhPatchContentSig === ${JSON.stringify(hansSig)}` : '';
          const hansCheck = await evalExpr(`Boolean(window.__antigravityZhPatchInstalled === true && window.__observedDocument === document${hansFpExpr}${hansSigExpr} && !document.querySelector('[data-agy-hans-ui]'))`);
          if (hansCheck?.result?.result?.value !== true) {
            await evalExpr(`try { window.__antigravityZhPatchFingerprint = ''; window.__antigravityZhPatchContentSig = ''; } catch {}`);
            const hansRes = await evalExpr(hansOverlay);
            if (hansSig && hansRes && !hansRes.error && !hansRes.result?.exceptionDetails) {
              await evalExpr(`try { window.__antigravityZhPatchContentSig = ${JSON.stringify(hansSig)}; } catch {}`);
            }
          }
        }
        if (pulseOverlay) {
          const pulseVerExpr = expectedPulseVer ? ` && window.__AGY_CTX_CAPSULE_VERSION__ === ${JSON.stringify(expectedPulseVer)}` : '';
          const pulseCheck = await evalExpr(`Boolean(window.__AGY_CTX_CAPSULE_ACTIVE__ === true${pulseVerExpr} && document.querySelector(\'[data-agy-context-capsule="1"]\'))`);
          if (pulseCheck?.result?.result?.value !== true) {
            await evalExpr('try { window.__AGY_CTX_CAPSULE_DISPOSE__?.(); } catch {} window.__AGY_CTX_CAPSULE_ACTIVE__ = false;');
            await evalExpr(pulseOverlay);
          }
        }
        if (options && options.onlyMissing) {
          const enhancerCond = enhancerOverlay
            ? `window.__AGEnhancer${expectedEnhancerVer ? ` && window.__AGEnhancer.version === ${JSON.stringify(expectedEnhancerVer)}` : ''} && typeof window.__AGEnhancer.isAlive === "function" && window.__AGEnhancer.isAlive()`
            : 'true';
          const checkRes = await evalExpr(`Boolean(window.__AGContextMeter && window.__AGContextMeterLive && window.__AGContextMeterLive.port === ${Number(liveInfo?.port || 0)} && (${enhancerCond}))`);
          if (checkRes?.result?.result?.value === true) {
            injectedCount++;
            continue;
          }
          // 若主看板与桥接仍正常且仅缺少增强挂件，就地补注而不重绘主看板（即使挂件失败也不得重绘主看板，避免误关闭已打开浮窗）
          const baseOk = await evalExpr(`Boolean(window.__AGContextMeter && window.__AGContextMeterLive && window.__AGContextMeterLive.port === ${Number(liveInfo?.port || 0)})`);
          if (baseOk?.result?.result?.value === true) {
            if (enhancerOverlay) {
              const enhRes = await evalExpr(enhancerOverlay);
              if (enhRes && !enhRes.error && !enhRes.result?.exceptionDetails) {
                injectedCount++;
              }
            }
            continue;
          }
        }
        if (liveInfo && liveInfo.origin === new URL(target.url).origin) {
          await evalExpr('window.__AGContextMeterLive=' + JSON.stringify({ port: liveInfo.port, token: liveInfo.token }));
        }
        try {
          const { collectTokenHistoryAsync, getPluginSettings } = require('./meter-collector');
          const settingsSnap = getPluginSettings();
          if (settingsSnap && settingsSnap.ok) {
            await evalExpr('window.__AGContextMeterSettings=' + JSON.stringify(settingsSnap));
          }
          const historyData = await collectTokenHistoryAsync({ force: true });
          if (historyData && !historyData.loading) {
            await evalExpr('window.__AGContextMeterHistory=' + JSON.stringify(historyData));
          }
        } catch {}
        const evalRes = await evalExpr(bundle);
        if (evalRes && !evalRes.error && !evalRes.result?.exceptionDetails) {
          if (enhancerOverlay) {
            await evalExpr(enhancerOverlay);
          }
          injectedCount++;
        }
      } catch {} finally {
        if (ws) {
          try { ws.close(); } catch {}
        }
      }
    }
    return injectedCount > 0;
  } catch {
    return false;
  }
}


if (require.main === module) {
  console.error("❌ 本套件采用 100% 零改包架构，已移除 app.asar 改包功能；请改用 node cli.js live。");
  process.exitCode = 1;
}

module.exports = { findAsarPath, tryHotInject, tryHotDispose };
