(function () {
  'use strict';
  if ((location.protocol !== 'https:' && location.protocol !== 'http:') || location.hostname !== '127.0.0.1') return;
  globalThis.__AGContextMeter?.dispose();
  const {
    summarize,
    parseGeneratorCall,
    calculateRequestApiCost,
    normalizeModelId,
    getLvlForRange,
    getDailyModelCost,
    calculateIntervalCost,
    convertToCNY,
    resolveEffectivePlanStatus
  } = (globalThis.__AGContextMeterCore || {});
  const host = document.createElement('div');
  host.id = 'ag-context-meter';
  host.setAttribute('data-layout', 'wide');
  host.setAttribute('data-dock', 'fixed');
  host.setAttribute('data-window-active', 'true');
  const shadow = host.attachShadow({ mode: 'open' });

  // Antigravity 本地真实 Token 统计基准数据（纯净初始状态，启动时由宿主实时扫描本地实际账本注入）
  const ANTIGRAVITY_TOKEN_DATA = {
    updatedAt: "",
    firstUseDate: null,
    summary: {
      grandTotalTokens: 0,
      totalInputTokens: 0,
      totalOutputTokens: 0,
      totalCacheTokens: 0,
      todayTokens: 0,
      monthTokens: 0,
      yearTokens: 0,
      totalSteps: 0,
      totalConversations: 0,
      firstUseDate: null,
      activeDaysCount: 0
    },
    dailyMap: {}
  };

  const RING_RADIUS = 6.5;
  const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

  /* @INSERT_STYLES_AND_TEMPLATE */

  (document.body || document.documentElement).appendChild(host);
  const el = id => shadow.getElementById(id);
  const fmt = v => v == null ? '—' : Math.round(v).toLocaleString('en-US');
  const short = v => {
    if (v == null) return '—';
    if (v >= 1e9) return `${parseFloat((v / 1e9).toFixed(2))}B`;
    if (v >= 1e6) return `${parseFloat((v / 1e6).toFixed(2))}M`;
    if (v >= 1000) return `${parseFloat((v / 1000).toFixed(1))}K`;
    return fmt(v);
  };
  // 悬停信息气泡专用紧凑计数格式（如 37k、475k、1.05M）
  const fmtBubbleToken = v => {
    if (v == null) return '未知';
    if (v >= 1e9) return `${parseFloat((v / 1e9).toFixed(2))}B`;
    if (v >= 1e6) return `${parseFloat((v / 1e6).toFixed(2))}M`;
    if (v >= 1000) {
      const k = v / 1000;
      return k >= 10 ? `${Math.round(k)}k` : `${parseFloat(k.toFixed(1))}k`;
    }
    return String(Math.round(v));
  };
  const range = value => value ? `≈ ${short(value.low)}–${short(value.high)}` : '—';
  const token = value => value == null ? '未提供' : `${fmt(value)} tokens`;
  const state = {
    route: null, count: 0, scanGeneratorCount: -1, latest: null, requestAt: 0, lastPollOkAt: 0, lastTailCpCheckAt: 0, requestError: '',
    requestBusy: false, requestNext: 0, scanBusy: false, scanSilent: false, scanNext: 0,
    scanError: '', scan: null, generation: 0, controllers: new Set(),
    disposed: false, layoutMode: 'wide', tooltipOpen: false,
    reportedFinalCallIds: new Set(), reportedFinalCallOutputs: new Map()
  };
  const route = () => location.pathname.match(/^\/c\/([a-f\d-]{36})(?:\/|$)/i)?.[1] || null;
  let activeHeatView = 'daily';
  let heatPageOffset = 0;
  let heatMonthOffset = 0;
  let heatYearOffset = 0;
  let activeCostModel = 'gemini-3.8-flash';
  let activeCostMode = 'ref';
  let autoCheckUpdate = false;
  let cachedLatestRelease = null;

  /* @INSERT_COLORS_MODULE */
  // =========================================================================
  // 模块 2: 宿主布局挂载、右上角原生窗口控制区预留、渐进式宽度收缩与悬浮层定位
  // =========================================================================
  let resizeObserver = null;
  let hostDomObserver = null;
  let domMutationThrottleTimer = null;
  let observedTitlebar = null;
  let layoutRaf = 0;
  let cachedMeasuredAvailWidth = null;
  let cachedMeasuredAvailAt = 0;
  let cachedMeasuredWinWidth = 0;

  function findHostTitlebar() {
    try {
      if (typeof document.querySelector !== 'function') return null;
      return document.querySelector('[class*="@container/titlebar"]');
    } catch {
      return null;
    }
  }

  function isTopRightToolbarCluster(el) {
    if (!el || typeof el.getAttribute !== 'function') return false;
    const cls = el.className || '';
    if (typeof cls !== 'string') return false;
    const classList = typeof el.classList?.contains === 'function'
      ? el.classList
      : { contains: c => cls.split(/\s+/).includes(c) };
    if (!classList.contains('absolute') || !classList.contains('right-0')) return false;

    const styleTop = el.style?.top || el.getAttribute('style') || '';
    const hasTopClass = classList.contains('top-0');
    const hasTopStyle = /(?:^|;)\s*top:\s*0(?:px)?(?:\s*;|$)/i.test(styleTop);
    const rectTop = el.getBoundingClientRect ? el.getBoundingClientRect().top : 0;
    if (el.getBoundingClientRect && rectTop >= 20) return false;
    const isAtTop = hasTopClass || hasTopStyle || (rectTop <= 10 && rectTop >= 0);
    if (!isAtTop) return false;

    // 排除明显非顶栏容器（右侧全高抽屉、全屏浮层或带有明确非零高度下沉定位的浮层）
    if (classList.contains('bottom-0') || classList.contains('h-screen') || classList.contains('h-full')) {
      return false;
    }

    // 排除右侧滚动条滑槽（特征：包含 top-0.5 / bottom-0.5 / w-3 等滚动条特征）
    if (classList.contains('w-3') || classList.contains('right-0.5')) {
      return false;
    }

    // 必须符合顶栏控制按钮容器特征：
    // a) 包含右侧栏切换按钮
    // b) 或包含 z-50 并具有 flex / items-center 水平布局
    const hasAuxToggle = Boolean(el.querySelector && el.querySelector('[data-testid="toggle-aux-sidebar"]'));
    const hasToolbarLayout = classList.contains('z-50') && (classList.contains('items-center') || classList.contains('flex'));

    return hasAuxToggle || hasToolbarLayout;
  }

  function findTopRightCluster() {
    try {
      if (typeof document.querySelector !== 'function') return null;
      // 1. 优先从右侧栏切换按钮向上寻找最近的顶栏容器
      const auxToggle = document.querySelector('[data-testid="toggle-aux-sidebar"]');
      if (auxToggle?.closest) {
        // 先尝试带 top-0 的经典结构（Antigravity 1.x）
        let cluster = auxToggle.closest('div.absolute.right-0.top-0');
        if (cluster && isTopRightToolbarCluster(cluster)) return cluster;
        // 兼容 Antigravity 2.x（top: 0px 写在内联 style，class 无 top-0）
        cluster = auxToggle.closest('div.absolute.right-0');
        if (cluster && isTopRightToolbarCluster(cluster)) return cluster;
      }

      // 2. 备用安全探测：当 auxToggle 尚未挂载或被动态卸载时，精确匹配顶栏容器
      // 严格检查顶部坐标与容器特征，绝不误伤滚动条、侧栏抽屉或模态弹窗
      const selectors = [
        'div.h-screen.w-screen > div.flex-1 > div.absolute.right-0.top-0.z-50',
        'div.h-screen.w-screen > div.flex-1 > div.absolute.right-0.z-50',
        'div.absolute.right-0.z-50'
      ];
      for (const sel of selectors) {
        const el = document.querySelector(sel);
        if (el && isTopRightToolbarCluster(el)) return el;
      }
      return null;
    } catch {
      return null;
    }
  }

  // 动态计算右上角原生窗口控制区（Minimize / Maximize / Close）独占宽度（CSS px）
  function computeWindowControlsWidth(topRight) {
    if (!topRight) return 0;
    try {
      const plat = (typeof navigator !== 'undefined' && navigator.platform) || '';
      if (/^Mac|iPhone|iPad/i.test(plat)) return 0;
      if (topRight?.getBoundingClientRect) {
        const tr = topRight.getBoundingClientRect();
        // 若顶部已单独渲染菜单栏（top >= 20），则 40px 工具栏不在窗口顶边，无需重复留白
        if (tr.height > 0 && tr.top >= 20) return 0;
      }
      const vw = (typeof window !== 'undefined' && window.innerWidth) || 0;
      // 优先 1: 标准 WCO 接口 navigator.windowControlsOverlay
      const wco = typeof navigator !== 'undefined' ? navigator.windowControlsOverlay : null;
      if (wco?.visible && typeof wco.getTitlebarAreaRect === 'function') {
        const rect = wco.getTitlebarAreaRect();
        if (rect && rect.width > 0 && vw > 0 && rect.width < vw) {
          return Math.max(0, Math.ceil(vw - rect.right));
        }
      }
      // 优先 2: 根据 Electron titleBarOverlay 几何规格（Windows 3 颗原生控制按钮共 138 OS DIP）与实时缩放比动态换算
      let zoomFactor = 1;
      if (typeof window !== 'undefined') {
        const nativeZoom = window.electronNative?.getZoomLevel?.();
        if (typeof nativeZoom === 'number' && nativeZoom >= 0.25 && nativeZoom <= 5) {
          zoomFactor = nativeZoom;
        } else if (window.outerWidth > 0 && window.innerWidth > 0) {
          const ratio = window.outerWidth / window.innerWidth;
          if (ratio >= 0.25 && ratio <= 5) zoomFactor = ratio;
        }
      }
      const rawCssWidth = Math.ceil(138 / zoomFactor);
      let existingSpacerWidth = 0;
      if (topRight?.querySelectorAll) {
        const spacers = topRight.querySelectorAll('div[aria-hidden="true"]');
        for (const sp of spacers) {
          if (sp.id !== 'ag-wco-spacer' && sp.getBoundingClientRect) {
            existingSpacerWidth += Math.round(sp.getBoundingClientRect().width || parseFloat(sp.style?.width) || 0);
          }
        }
      }
      return Math.max(0, rawCssWidth - existingSpacerWidth);
    } catch {
      return 98;
    }
  }

  function syncWindowControlsOverlay() {
    if (state.disposed) return;
    try {
      const topRight = findTopRightCluster();
      const wcoWidth = computeWindowControlsWidth(topRight);
      const spacer = typeof document.getElementById === 'function' ? document.getElementById('ag-wco-spacer') : null;
      if (topRight && typeof document.createElement === 'function' && wcoWidth > 0) {
        let activeSpacer = spacer;
        if (!activeSpacer || activeSpacer.parentElement !== topRight) {
          activeSpacer?.remove?.();
          activeSpacer = document.createElement('div');
          activeSpacer.id = 'ag-wco-spacer';
          activeSpacer.setAttribute('aria-hidden', 'true');
          topRight.appendChild(activeSpacer);
        }
        const targetCss = `width:${wcoWidth}px;height:100%;flex-shrink:0;pointer-events:none;`;
        if (activeSpacer.style.cssText !== targetCss) {
          activeSpacer.style.cssText = targetCss;
        }
      } else {
        if (spacer) {
          spacer.remove();
        }
        if (topRight?.querySelectorAll) {
          const oldSpacers = topRight.querySelectorAll('#ag-wco-spacer');
          for (const s of oldSpacers) {
            s.remove?.();
          }
        }
      }

      if (typeof document.head !== 'undefined' && document.head && typeof document.createElement === 'function') {
        let styleEl = typeof document.getElementById === 'function' ? document.getElementById('ag-topbar-host-fix') : null;
        if (!styleEl) {
          styleEl = document.createElement('style');
          styleEl.id = 'ag-topbar-host-fix';
          document.head.appendChild(styleEl);
        }
        const cssText = [
          '[data-aux-pane-focus-scope="true"] > div[data-active-tab-id] {',
          '  padding-right: calc(var(--right-cluster-width, 140px) - 4px) !important;',
          '}',
          wcoWidth > 0 ? [
            '[class*="@container/titlebar"],',
            '[data-aux-pane-focus-scope="true"] > div[data-active-tab-id],',
            'div[role="navigation"][aria-label] > div.shrink-0:first-child {',
            '  -webkit-app-region: drag;',
            '}',
            '[class*="@container/titlebar"] button,',
            '[class*="@container/titlebar"] a,',
            '[class*="@container/titlebar"] input,',
            '[class*="@container/titlebar"] [role="button"],',
            '[data-testid="pane-titlebar-toolbar"] > *,',
            '[data-aux-pane-focus-scope="true"] > div[data-active-tab-id] button,',
            '[data-aux-pane-focus-scope="true"] > div[data-active-tab-id] [data-tab-id],',
            'div[role="navigation"][aria-label] > div.shrink-0:first-child button,',
            'div[role="navigation"][aria-label] > div.shrink-0:first-child a,',
            '#ag-context-meter {',
            '  -webkit-app-region: no-drag;',
            '}'
          ].join('\n') : ''
        ].join('\n');
        if (styleEl.textContent !== cssText) {
          styleEl.textContent = cssText;
        }
      }
      syncNativeOverlayTheme();
    } catch {}
  }

  function isSearchOrFilterTextbox(node) {
    if (!node) return false;
    try {
      const type = String(node.type || node.getAttribute?.('type') || '').toLowerCase();
      if (type === 'search') return true;
      const meta = [
        node.getAttribute?.('placeholder'),
        node.getAttribute?.('aria-label'),
        node.getAttribute?.('name'),
        node.getAttribute?.('data-testid')
      ].filter(Boolean).join(' ').toLowerCase();
      if (/\b(search|filter|find|extension|plugin|marketplace)\b|搜索|过滤|筛选|扩展|插件/.test(meta)) return true;
      if (node.closest?.('[data-testid*="customization"], [data-testid*="marketplace"], [class*="customization"], [class*="marketplace"]')) {
        return true;
      }
    } catch {}
    return false;
  }

  function hasRealChatComposer() {
    try {
      const selectors = '[data-testid="composer"], [data-testid="chat-input"], [data-testid="prompt-input"], textarea, [contenteditable="true"], [role="textbox"]';
      let candidates = [];
      if (typeof document?.querySelectorAll === 'function') {
        candidates = Array.from(document.querySelectorAll(selectors) || []);
      }
      if (!candidates.length && typeof document?.querySelector === 'function') {
        for (const singleSel of selectors.split(',')) {
          const hit = document.querySelector(singleSel.trim());
          if (hit) candidates.push(hit);
        }
      }
      for (const node of candidates) {
        if (!node) continue;
        if (typeof host?.contains === 'function' && host.contains(node)) continue;
        if (node.closest?.('#ag-context-meter')) continue;
        if (isSearchOrFilterTextbox(node)) continue;
        if (typeof node.getBoundingClientRect === 'function') {
          const rect = node.getBoundingClientRect();
          if (rect && Number(rect.width) === 0 && Number(rect.height) === 0) continue;
        }
        return true;
      }
    } catch {}
    return false;
  }

  function isHostNavOrSideUtilityNode(node) {
    if (!node) return false;
    try {
      if (typeof host?.contains === 'function' && host.contains(node)) return true;
      if (node.closest?.('#ag-context-meter')) return true;
      if (node.closest?.('nav, aside, [data-side-panel-open], [data-side-panel-focus-scope]')) return true;
      if (node.tagName === 'A' && node.getAttribute?.('href')) return true;
    } catch {}
    return false;
  }

  function hasActiveConversationContentInDom() {
    try {
      if (typeof document?.querySelector !== 'function') return false;
      return Boolean(
        document.querySelector('[data-testid="conversation-view"], [data-testid="cascade-system-message-toolbar"], .ag-cm-turn-footer')
      );
    } catch { return false; }
  }

  function isHostMarketplaceActive() {
    try {
      const locPath = String(typeof location !== 'undefined' ? (location.pathname || '') : '');
      const locHash = String(typeof location !== 'undefined' ? (location.hash || '') : '');
      const locCombined = `${locPath} ${locHash}`.toLowerCase();
      if (/(?:^|\/|#|\s)(?:extensions|marketplace|customizations|installed|plugin|plugins)(?:\/|$|\?|#|\s)/i.test(locCombined)) {
        return true;
      }
      if (typeof document?.querySelectorAll === 'function' || typeof document?.querySelector === 'function') {
        const navSelectors = '[data-testid*="customization"], [data-testid*="marketplace"], [data-testid*="installed"], [aria-label*="自定义"], [aria-label*="Customization"]';
        const navCandidates = typeof document?.querySelectorAll === 'function'
          ? Array.from(document.querySelectorAll(navSelectors) || [])
          : (document.querySelector(navSelectors) ? [document.querySelector(navSelectors)] : []);
        const hasActiveCustomNav = navCandidates.some(node => {
          if (!node || host?.contains?.(node) || node.closest?.('#ag-context-meter')) return false;
          return Boolean(
            node.classList?.contains?.('active') ||
            node.getAttribute?.('aria-selected') === 'true' ||
            node.getAttribute?.('aria-current') === 'page'
          );
        });
        if (hasActiveCustomNav) return true;
      }

      if (hasRealChatComposer()) return false;

      const headings = typeof document?.querySelectorAll === 'function'
        ? Array.from(document.querySelectorAll('h1, h2, h3, [role="heading"], [aria-selected="true"]') || [])
        : [];
      const CUSTOMIZATION_TITLES = new Set([
        '自定义扩展', '插件市场', '已安装', '自定义扩展与技能',
        'Marketplace', 'Customizations', 'Customizations & Skills', 'Installed', 'Plugins', 'Extensions',
        'Browse the Marketplace'
      ]);
      const hasHeading = headings.some(node => {
        if (!node || isHostNavOrSideUtilityNode(node)) return false;
        const txt = String(node.textContent || '').trim();
        return CUSTOMIZATION_TITLES.has(txt);
      });
      if (hasHeading) return true;

      // 防止无输入框的已归档历史会话 (/c/...) 被宽松全局 Back 误锁
      if (hasActiveConversationContentInDom()) return false;

      const backCandidates = typeof document?.querySelectorAll === 'function'
        ? Array.from(document.querySelectorAll('[aria-label*="Back"], [aria-label*="返回"], [data-testid*="back"]') || [])
        : (document.querySelector?.('[aria-label*="Back"], [aria-label*="返回"], [data-testid*="back"]')
          ? [document.querySelector('[aria-label*="Back"], [aria-label*="返回"], [data-testid*="back"]')]
          : []);
      const hasHostBack = backCandidates.some(btn => {
        if (!btn || isHostNavOrSideUtilityNode(btn)) return false;
        return btn.tagName === 'BUTTON' || btn.getAttribute?.('role') === 'button' || String(btn.getAttribute?.('data-testid') || '').toLowerCase().includes('back');
      });
      if (hasHostBack) {
        const customContainerNodes = typeof document?.querySelectorAll === 'function'
          ? Array.from(document.querySelectorAll('[data-testid*="customization"], [class*="customization"], [data-testid*="marketplace"], [class*="marketplace"]'))
          : [];
        if (customContainerNodes.some(node => node && !isHostNavOrSideUtilityNode(node))) {
          return true;
        }
        const actionNodes = typeof document?.querySelectorAll === 'function'
          ? Array.from(document.querySelectorAll('button, [role="button"]'))
          : [];
        const hasPluginDetailAction = actionNodes.some(btn => {
          if (!btn || isHostNavOrSideUtilityNode(btn)) return false;
          const label = String(btn.textContent || '').trim();
          return /^(Install|Uninstall|Enable|Disable|Configure|Connect|\+\s*Add|Details|安装|卸载|启用|禁用|移除|配置|详情)$/i.test(label);
        });
        if (hasPluginDetailAction && !document.querySelector('[data-testid="conversation-view"]')) {
          return true;
        }
      }
      return false;
    } catch { return false; }
  }

  function enforceMarketplaceAvoidance(forceActive) {
    const active = typeof forceActive === 'boolean' ? forceActive : isHostMarketplaceActive();
    if (active && host.getAttribute?.('data-marketplace-active') === 'true') return true;
    try {
      if (active) {
        host.setAttribute('data-marketplace-active', 'true');
        state.tooltipOpen = false;
        for (const id of ['panel', 'panel-tokens', 'overflow-menu']) {
          const node = el(id);
          if (node) node.hidden = true;
        }
        const tip = el('context-tooltip');
        if (tip) tip.setAttribute('data-visible', 'false');
        const upPop = el('update-popover');
        if (upPop && upPop.style) upPop.style.display = 'none';
        const heatPop = el('popover');
        if (heatPop && heatPop.style) heatPop.style.display = 'none';
        for (const bid of ['badge', 'badge-speed', 'badge-tokens', 'badge-overflow']) {
          el(bid)?.setAttribute?.('aria-expanded', 'false');
        }
        try {
          globalThis.__AGEnhancer?.closeQuotaPopover?.();
          globalThis.__AGEnhancer?.closeRemotePopover?.();
        } catch {}
        if (typeof syncHostStackingElevation === 'function') syncHostStackingElevation(false);
      } else if (host.getAttribute?.('data-marketplace-active') === 'true') {
        host.removeAttribute('data-marketplace-active');
      }
    } catch {}
    return active;
  }

  function ensureHostDocked() {
    if (state.disposed) return;
    syncWindowControlsOverlay();
    const titlebar = findHostTitlebar();
    if (titlebar) {
      // 自愈保护：若主对话区（div.flex[style*="min-width"]）的 inline flex-grow 被意外清空，立即恢复为 1，绝不覆写其他分栏属性
      try {
        const convPane = titlebar.closest?.('div.flex[style*="min-width"]');
        if (convPane?.style && (!convPane.style.flexGrow || convPane.style.flexGrow === '0')) {
          convPane.style.flexGrow = '1';
        }
      } catch {}

      let targetContainer = titlebar;
      try {
        const rightGroup = titlebar.querySelector(':scope > div.shrink-0') || titlebar.lastElementChild;
        if (rightGroup && rightGroup !== titlebar.firstElementChild) {
          targetContainer = rightGroup;
        }
      } catch {}

      if (host.parentElement !== targetContainer) {
        if (targetContainer.firstChild && targetContainer !== titlebar) {
          targetContainer.insertBefore(host, targetContainer.firstChild);
        } else {
          targetContainer.appendChild(host);
        }
      }
      host.setAttribute('data-dock', 'flow');
      try {
        host.style.removeProperty?.('right');
        host.style.removeProperty?.('top');
      } catch {}
      host.style.right = '';
      host.style.top = '';

      if (observedTitlebar !== titlebar) {
        observedTitlebar = titlebar;
        try {
          if (resizeObserver) {
            resizeObserver.disconnect();
            resizeObserver.observe(titlebar);
            if (document.body) resizeObserver.observe(document.body);
          }
        } catch {}
      }
    } else {
      const fallbackParent = document.body || document.documentElement;
      if (fallbackParent && host.parentElement !== fallbackParent) {
        fallbackParent.appendChild(host);
      }
      host.setAttribute('data-dock', 'fixed');
      updateFixedFallbackPosition();
    }
    enforceMarketplaceAvoidance();
    updateResponsiveLayout();
  }

  function findNativeTopRightAnchor() {
    try {
      if (typeof document.querySelector !== 'function') return null;
      const buttons = Array.from(document.querySelectorAll('button, a, [role="button"]'));
      const openIdeBtn = buttons.find(b => {
        const text = (b.textContent || '').trim();
        return (text === 'Open IDE' || text === '打开 IDE' || text.includes('Open IDE') || text.includes('打开 IDE')) && b.getBoundingClientRect?.().top < 50;
      });
      if (openIdeBtn) {
        const parentGroup = openIdeBtn.closest('div.flex.items-center, div.absolute.right-0') || openIdeBtn;
        return parentGroup;
      }
      const auxToggle = document.querySelector('[data-testid="toggle-aux-sidebar"]');
      if (auxToggle?.closest) {
        return auxToggle.closest('div.absolute.right-0.top-0') || auxToggle;
      }
      return document.querySelector('div.absolute.right-0.top-0');
    } catch {
      return null;
    }
  }

  function updateFixedFallbackPosition() {
    if (host.getAttribute?.('data-dock') === 'flow') {
      try {
        host.style.removeProperty?.('right');
        host.style.removeProperty?.('top');
      } catch {}
      host.style.right = '';
      host.style.top = '';
      return;
    }
    try {
      const vw = (typeof window !== 'undefined' && window.innerWidth) || 1280;
      let rightOffset = 144;
      const anchor = findNativeTopRightAnchor();
      if (anchor?.getBoundingClientRect) {
        const r = anchor.getBoundingClientRect();
        if (r.width > 0 && r.left > 0 && r.left < vw) {
          rightOffset = Math.max(144, Math.ceil(vw - r.left + 6));
        }
      }
      host.style.top = '6px';
      host.style.right = `${rightOffset}px`;
    } catch {}
  }

  // 带迟滞区间（Hysteresis）的四阶段渐进收缩计算，防止临界宽度抖动
  function computeNextLayoutMode(availWidth, currentMode) {
    // 阈值设计：
    // wide <-> compact: 收缩 < 195px, 恢复 >= 210px
    // compact <-> minimal: 收缩 < 135px, 恢复 >= 150px
    // minimal <-> ring-only: 收缩 < 68px, 恢复 >= 82px
    if (availWidth == null || Number.isNaN(availWidth)) return 'wide';
    if (currentMode === 'wide') {
      if (availWidth < 68) return 'ring-only';
      if (availWidth < 135) return 'minimal';
      if (availWidth < 195) return 'compact';
      return 'wide';
    }
    if (currentMode === 'compact') {
      if (availWidth >= 210) return 'wide';
      if (availWidth < 68) return 'ring-only';
      if (availWidth < 135) return 'minimal';
      return 'compact';
    }
    if (currentMode === 'minimal') {
      if (availWidth >= 210) return 'wide';
      if (availWidth >= 150) return 'compact';
      if (availWidth < 68) return 'ring-only';
      return 'minimal';
    }
    // currentMode === 'ring-only'
    if (availWidth >= 210) return 'wide';
    if (availWidth >= 150) return 'compact';
    if (availWidth >= 82) return 'minimal';
    return 'ring-only';
  }

  function measureAvailableWidth(force = false) {
    try {
      const now = Date.now();
      const curWinW = typeof window !== 'undefined' ? (window.innerWidth || 0) : 0;
      if (!force && cachedMeasuredAvailWidth !== null && curWinW === cachedMeasuredWinWidth && (now - cachedMeasuredAvailAt) < 350) {
        return cachedMeasuredAvailWidth;
      }
      const titlebar = findHostTitlebar();
      if (titlebar?.getBoundingClientRect) {
        const tbRect = titlebar.getBoundingClientRect();
        if (tbRect.width > 0) {
          const titleEl = titlebar.firstElementChild;
          const titleInner = titleEl?.firstElementChild;
          const contentStart = titleInner?.getBoundingClientRect
            ? Math.max(8, titleInner.getBoundingClientRect().left - tbRect.left)
            : (tbRect.left < 168 ? (168 - tbRect.left) : 12);
          const titleRealW = titleEl?.scrollWidth ? Math.min(320, titleEl.scrollWidth) : 160;
          const minTitleWidth = Math.max(150, titleRealW);
          let nativeButtonsWidth = 64;
          let rightPad = 8;
          const rightGroup = host.parentElement;
          if (rightGroup && rightGroup !== titlebar) {
            const auxOpen = typeof document.querySelector === 'function'
              && !!document.querySelector('[data-testid="aux-pane-sash"]');
            const root = typeof document.querySelector === 'function'
              ? document.querySelector('div.h-screen.w-screen')
              : null;
            const rightClusterVar = root?.style?.getPropertyValue?.('--right-cluster-width')?.trim() || '';
            if (auxOpen) {
              rightPad = 8;
            } else if (rightClusterVar) {
              rightPad = Math.max(8, (parseFloat(rightClusterVar) || 44) - 4);
            } else if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
              rightPad = parseFloat(window.getComputedStyle(rightGroup).paddingRight) || 0;
            }
            if (rightGroup.children) {
              let sum = 0;
              for (const child of rightGroup.children) {
                if (child !== host && child.getBoundingClientRect) {
                  sum += child.getBoundingClientRect().width;
                }
              }
              if (sum > 0) nativeButtonsWidth = sum + 6;
            }
          }
          const avail = tbRect.width - contentStart - minTitleWidth - rightPad - nativeButtonsWidth;
          cachedMeasuredAvailWidth = avail;
          cachedMeasuredAvailAt = now;
          cachedMeasuredWinWidth = curWinW;
          return avail;
        }
      }
      if (typeof window !== 'undefined' && window.innerWidth) {
        const avail = window.innerWidth - 360;
        cachedMeasuredAvailWidth = avail;
        cachedMeasuredAvailAt = now;
        cachedMeasuredWinWidth = curWinW;
        return avail;
      }
    } catch {}
    return 400;
  }

  function renderSessionCost() {
    const roundCostBar = el('round-cost-bar');
    const roundCostText = el('round-cost-text');
    const sessionCostText = el('session-cost-text');
    if (!roundCostText || !sessionCostText) return;
    const activeCalls = state.sessionCalls || [];
    const latestCall = activeCalls[activeCalls.length - 1];
    const sessTotal = state.sessionCostTotal || 0;
    if (latestCall && latestCall.isPriced) {
      const roundCost = latestCall.costUSD || 0;
      const roundCostStr = roundCost < 0.01 ? '<$0.01' : `≈$${roundCost.toFixed(4)}`;
      const estLabel = latestCall.status === 'streaming' ? '生成中暂估' : '按已返回用量估算';
      roundCostText.textContent = `最近调用 ${roundCostStr} · ${estLabel}`;
      roundCostText.title = `模型：${latestCall.model}\n输入：${fmt(latestCall.inputTokens)} tok\n缓存：${fmt(latestCall.cacheTokens)} tok\n输出：${fmt(latestCall.outputTokens)} tok\n参考金额：$${roundCost.toFixed(6)}`;
    } else if (latestCall) {
      roundCostText.textContent = '最近调用：模型费率未收录';
      roundCostText.title = latestCall.model ? `模型：${latestCall.model}（公开费率未收录）` : '缺少模型信息';
    } else {
      roundCostText.textContent = '最近调用估值：—';
      roundCostText.title = '';
    }
    sessionCostText.textContent = sessTotal > 0 ? `当前会话合计约 $${sessTotal.toFixed(4)}` : '当前会话合计：—';
  }

  function applyLayoutMode(nextMode) {
    if (!nextMode) return;
    const prev = state.layoutMode;
    state.layoutMode = nextMode;
    host.setAttribute('data-layout', nextMode);
    if (prev !== nextMode) {
      if (nextMode !== 'minimal') {
        const om = el('overflow-menu');
        if (om) om.hidden = true;
        el('badge-overflow')?.setAttribute('aria-expanded', 'false');
      }
      syncSpeedBadgeText();
    }
    renderSessionCost();
  }

  function updateResponsiveLayout(forceMeasure = false) {
    if (state.disposed) return;
    syncWindowControlsOverlay();
    const avail = measureAvailableWidth(forceMeasure);
    const nextMode = computeNextLayoutMode(avail, state.layoutMode);
    applyLayoutMode(nextMode);
    if (state.tooltipOpen) positionContextTooltip();
    if (isAnyPanelOpen() || !el('overflow-menu')?.hidden) positionFloatingPanels();
  }

  function scheduleLayoutSync() {
    if (state.disposed) return;
    if (typeof requestAnimationFrame === 'function') {
      if (layoutRaf) return;
      layoutRaf = requestAnimationFrame(() => {
        layoutRaf = 0;
        ensureHostDocked();
      });
    } else {
      ensureHostDocked();
    }
  }

  // 定位上下文悬停气泡：空间足够时优先在圆环上方，顶部空间不足时自动翻转至下方，左右防裁切
  function positionContextTooltip() {
    const tip = el('context-tooltip');
    const badge = el('badge');
    if (!tip || !badge || !badge.getBoundingClientRect) return;
    try {
      const bRect = badge.getBoundingClientRect();
      if (bRect.width === 0 && bRect.height === 0) return;
      const tRect = tip.getBoundingClientRect ? tip.getBoundingClientRect() : { width: 190, height: 66 };
      const tipW = tRect.width || 190;
      const tipH = tRect.height || 66;
      const vw = (typeof window !== 'undefined' && window.innerWidth) || 1280;
      const vh = (typeof window !== 'undefined' && window.innerHeight) || 800;
      const gap = 7;

      const spaceAbove = bRect.top;
      const spaceBelow = vh - bRect.bottom;
      let top;
      if (spaceAbove >= tipH + gap + 6 || spaceAbove > spaceBelow) {
        top = bRect.top - tipH - gap;
        tip.setAttribute('data-placement', 'top');
      } else {
        top = bRect.bottom + gap;
        tip.setAttribute('data-placement', 'bottom');
      }
      top = Math.max(6, Math.min(vh - tipH - 6, Math.round(top)));

      let left = Math.round(bRect.left + bRect.width / 2 - tipW / 2);
      left = Math.max(8, Math.min(vw - tipW - 8, left));

      tip.style.top = `${top}px`;
      tip.style.left = `${left}px`;
    } catch {}
  }

  function showContextTooltip() {
    const tip = el('context-tooltip');
    if (!tip || !el('panel')?.hidden) return;
    state.tooltipOpen = true;
    tip.setAttribute('data-visible', 'true');
    positionContextTooltip();
  }

  function hideContextTooltip() {
    const tip = el('context-tooltip');
    if (!tip) return;
    state.tooltipOpen = false;
    tip.setAttribute('data-visible', 'false');
  }

  let elevatedStackAncestors = [];

  function syncHostStackingElevation(elevate) {
    try {
      if (elevate) {
        host.setAttribute?.('data-elevated', 'true');
        let cur = host.parentElement || null;
        while (cur && cur !== document.body && cur !== document.documentElement) {
          let shouldElevate = false;
          try {
            const cs = typeof window !== 'undefined' && typeof window.getComputedStyle === 'function'
              ? window.getComputedStyle(cur)
              : null;
            if (cs && ((cs.position && cs.position !== 'static') || (cs.zIndex && cs.zIndex !== 'auto') || cs.isolation === 'isolate')) {
              shouldElevate = true;
            }
          } catch {}
          const cls = typeof cur.className === 'string' ? cur.className : '';
          if (!shouldElevate && /\b(relative|fixed|absolute|sticky|z-\d+)\b/.test(cls)) {
            shouldElevate = true;
          }
          if (shouldElevate && cur.style && !elevatedStackAncestors.some(item => item.el === cur)) {
            elevatedStackAncestors.push({ el: cur, prevZIndex: cur.style.zIndex || '' });
            cur.style.zIndex = '2147483646';
          }
          cur = cur.parentElement;
        }
        if (elevatedStackAncestors.length === 0) {
          const z0 = host.closest?.('div.relative.z-0');
          if (z0?.style) {
            elevatedStackAncestors.push({ el: z0, prevZIndex: z0.style.zIndex || '' });
            z0.style.zIndex = '2147483646';
          }
        }
      } else {
        const quotaOpen = Boolean(el('ag-quota-popover') && !el('ag-quota-popover').hidden)
          || Boolean(document?.getElementById?.('ag-quota-popover') && !document.getElementById('ag-quota-popover').hidden);
        if (!state.disposed && (isAnyPanelOpen() || (el('overflow-menu') && !el('overflow-menu').hidden) || quotaOpen)) {
          return;
        }
        host.removeAttribute?.('data-elevated');
        for (const item of elevatedStackAncestors) {
          try {
            if (item?.el?.style) item.el.style.zIndex = item.prevZIndex || '';
          } catch {}
        }
        elevatedStackAncestors = [];
      }
    } catch {}
  }

  function getLeftProjectSidebarRight(vw) {
    try {
      if (typeof document.querySelector === 'function') {
        const navEl = document.querySelector('div[role="navigation"]');
        if (navEl?.getBoundingClientRect) {
          const nr = navEl.getBoundingClientRect();
          if (nr.width > 0 && nr.left <= 8 && nr.right > 0 && nr.right < vw - 260) {
            return Math.ceil(nr.right);
          }
        }
      }
    } catch {}
    return 0;
  }

  let activeContextAnchor = null;

  function positionFloatingPanels() {
    if (!host.getBoundingClientRect) return;
    try {
      const hRect = host.getBoundingClientRect();
      if (hRect.width === 0 && hRect.height === 0) return;
      const vw = (typeof window !== 'undefined' && window.innerWidth) || 1280;
      const vh = (typeof window !== 'undefined' && window.innerHeight) || 800;
      const navRight = getLeftProjectSidebarRight(vw);
      const minLeft = navRight > 0 ? Math.max(12, navRight + 12) : 12;

      const placePanel = (panelEl, targetW, anchorBtn) => {
        if (!panelEl) return;
        const bRect = (anchorBtn && anchorBtn.getBoundingClientRect && anchorBtn !== host && anchorBtn.getBoundingClientRect().right > hRect.left)
          ? anchorBtn.getBoundingClientRect()
          : hRect;
        const top = Math.max(36, Math.min(vh - 120, Math.round((bRect.bottom || hRect.bottom) + 6)));
        const isCompact = panelEl.classList?.contains?.('cost-compact-view') || panelEl.getAttribute?.('class')?.includes?.('cost-compact-view');
        const effW = isCompact ? 400 : targetW;
        const maxAvailW = Math.max(260, vw - minLeft - 12);

        // 核心锚点：右侧精确对齐到触发按钮右边缘，展开时向左下自然伸展，收起时向右上自然收拢
        let left = Math.round(bRect.right - effW);
        left = Math.min(left, vw - effW - 12);
        left = Math.max(minLeft, left);

        panelEl.style.top = `${top}px`;
        panelEl.style.left = `${left}px`;
        panelEl.style.right = 'auto';
        panelEl.style.maxWidth = `${maxAvailW}px`;
        panelEl.style.transformOrigin = 'top right';
      };

      placePanel(el('panel'), 450, activeContextAnchor || el('badge'));
      placePanel(el('panel-tokens'), 730, el('badge-tokens'));
      placePanel(el('panel-settings'), 640, el('badge-settings') || el('badge-overflow') || el('badge'));
      placePanel(el('overflow-menu'), 220, el('badge-overflow'));
      positionColorPickerPopover();
    } catch {}
  }

  try {
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(() => updateResponsiveLayout(true));
      if (document.body) resizeObserver.observe(document.body);
    }
    if (typeof MutationObserver !== 'undefined' && document.body) {
      hostDomObserver = new MutationObserver(() => {
        if (!host.isConnected || host.getAttribute('data-dock') !== 'flow') {
          scheduleLayoutSync();
          return;
        }
        if (domMutationThrottleTimer) return;
        domMutationThrottleTimer = setTimeout(() => {
          domMutationThrottleTimer = null;
          if (state.disposed) return;
          if (!host.isConnected || host.getAttribute('data-dock') !== 'flow' || !findHostTitlebar()?.contains?.(host)) {
            scheduleLayoutSync();
          }
        }, 120);
      });
      hostDomObserver.observe(document.body, { childList: true, subtree: true });
    }
  } catch {}

  const onWindowResize = () => updateResponsiveLayout(true);
  const onWindowFocus = () => host.setAttribute('data-window-active', 'true');
  const onWindowBlur = () => host.setAttribute('data-window-active', 'false');
  try {
    window.addEventListener?.('resize', onWindowResize);
    window.addEventListener?.('focus', onWindowFocus);
    window.addEventListener?.('blur', onWindowBlur);
    navigator?.windowControlsOverlay?.addEventListener?.('geometrychange', onWindowResize);
  } catch {}

  ensureHostDocked();

  // =========================================================================
  // 模块 3: 面板、气泡与溢出菜单交互
  // =========================================================================
  function withStepError(value, metadata) {
    const error = state.scan?.session?.currentError;
    if (!error || value?.error) return value;
    if (value?.compressionDetected && typeof value?.lastCheckpointStepIdx === 'number' && value.lastCheckpointStepIdx >= error.index) return value;
    if (typeof value?.exactUsageStepIndex === 'number' && value.exactUsageStepIndex > error.index) return value;
    const lastStep = Math.max(-1, ...(metadata?.stepIndices || []), metadata?.chatModel?.chatStartMetadata?.startStepIndex ?? -1);
    if (lastStep > error.index) return value;
    const failure = summarize({ chatModel: { retryInfos: [{ error: error.text }] } }, {
      currentModel: value?.model || state.latest?.model || '',
      cascadeModelConfigs: state.cascadeModelConfigs || state.scan?.cascadeModelConfigs || [],
      previousValidContext: value
    });
    return {
      ...(value || {}),
      error: failure.error,
      errorClassification: failure.errorClassification,
      exceeded: failure.exceeded,
      network: failure.network,
      serviceLimit: failure.serviceLimit || value?.serviceLimit || null,
      status: failure.status,
      // 解耦：保留已有有效上下文数据，不归零、不清空
      used: value?.used ?? failure?.used ?? null,
      actual: failure.exceeded ? null : (value?.actual ?? null),
      estimate: value?.estimate ?? failure?.estimate ?? null,
      budget: value?.budget ?? failure?.budget ?? null,
      percent: failure.exceeded ? 100 : (value?.percent ?? null),
      estimated: value?.actual == null
    };
  }

  function isAnyPanelOpen() {
    return !el('panel').hidden || !el('panel-tokens').hidden || Boolean(el('panel-settings') && !el('panel-settings').hidden);
  }

  function showPanel(target) {
    if ((target === 'context' || target === 'tokens') && enforceMarketplaceAvoidance()) {
      return;
    }
    const pContext = el('panel');
    const pTokens = el('panel-tokens');
    const pSettings = el('panel-settings');
    const pOverflow = el('overflow-menu');
    const bContext = el('badge');
    const bSpeed = el('badge-speed');
    const bTokens = el('badge-tokens');
    const bSettings = el('badge-settings');
    const bOverflow = el('badge-overflow');

    hideUpdatePopover();
    try {
      globalThis.__AGEnhancer?.closeQuotaPopover?.();
      globalThis.__AGEnhancer?.closeRemotePopover?.();
      const pQuota = el('ag-quota-popover');
      if (pQuota && !pQuota.hidden) pQuota.hidden = true;
      el('badge-quota')?.setAttribute('aria-expanded', 'false');
      const pRemote = el('ag-remote-popover');
      if (pRemote && !pRemote.hidden) pRemote.hidden = true;
      el('badge-remote')?.setAttribute('aria-expanded', 'false');
    } catch {}
    if (pOverflow) pOverflow.hidden = true;
    bOverflow?.setAttribute('aria-expanded', 'false');
    if (target !== 'settings' && pSettings && !pSettings.hidden && typeof onSuiteSettingsClosed === 'function') {
      try { onSuiteSettingsClosed(); } catch {}
    }

    if (target === 'settings') {
      hideContextTooltip();
      closeColorPicker();
      setPlanDetailExpanded(false, { skipReposition: true });
      el('plan-summary-price-badge')?.setAttribute?.('aria-expanded', 'false');
      syncHostStackingElevation(true);
      positionFloatingPanels();
      pContext.hidden = true;
      pTokens.hidden = true;
      if (pSettings) pSettings.hidden = false;
      bContext.setAttribute('aria-expanded', 'false');
      bSpeed?.setAttribute('aria-expanded', 'false');
      bTokens.setAttribute('aria-expanded', 'false');
      bSettings?.setAttribute('aria-expanded', 'true');
    } else if (target === 'tokens') {
      hideContextTooltip();
      closeColorPicker();
      syncHostStackingElevation(true);
      positionFloatingPanels();
      pContext.hidden = true;
      if (pSettings) pSettings.hidden = true;
      pTokens.hidden = false;
      bContext.setAttribute('aria-expanded', 'false');
      bSpeed?.setAttribute('aria-expanded', 'false');
      bSettings?.setAttribute('aria-expanded', 'false');
      bTokens.setAttribute('aria-expanded', 'true');
      void syncTokenHistoryFromHost(false);
      renderActiveHeatView(true);
    } else if (target === 'context') {
      hideContextTooltip();
      closeColorPicker();
      setPlanDetailExpanded(false, { skipReposition: true });
      el('plan-summary-price-badge')?.setAttribute?.('aria-expanded', 'false');
      syncHostStackingElevation(true);
      positionFloatingPanels();
      pTokens.hidden = true;
      if (pSettings) pSettings.hidden = true;
      pContext.hidden = false;
      bContext.setAttribute('aria-expanded', 'true');
      bSpeed?.setAttribute('aria-expanded', 'true');
      bSettings?.setAttribute('aria-expanded', 'false');
      bTokens.setAttribute('aria-expanded', 'false');
      void refreshModulesDisplay();
    } else {
      setPlanDetailExpanded(false, { skipReposition: true });
      el('plan-summary-price-badge')?.setAttribute?.('aria-expanded', 'false');
      pContext.hidden = true;
      pTokens.hidden = true;
      if (pSettings) pSettings.hidden = true;
      bContext.setAttribute('aria-expanded', 'false');
      bSpeed?.setAttribute('aria-expanded', 'false');
      bSettings?.setAttribute('aria-expanded', 'false');
      bTokens.setAttribute('aria-expanded', 'false');
      closeColorPicker();
      hidePopover();
      syncHostStackingElevation(false);
    }
  }

  function toggle(open, tab = 'context') {
    if (!open) {
      showPanel('none');
    } else {
      showPanel(tab === 'tokens' ? 'tokens' : 'context');
    }
  }

  function toggleContext(anchorEl) {
    if (!el('panel').hidden) {
      showPanel('none');
    } else {
      activeContextAnchor = (anchorEl && anchorEl.getBoundingClientRect) ? anchorEl : el('badge');
      showPanel('context');
    }
  }

  function toggleTokens() {
    if (!el('panel-tokens').hidden) showPanel('none');
    else showPanel('tokens');
  }

  function toggleOverflowMenu() {
    const pOverflow = el('overflow-menu');
    if (!pOverflow) return;
    const willOpen = pOverflow.hidden;
    showPanel('none');
    hideContextTooltip();
    pOverflow.hidden = !willOpen;
    el('badge-overflow')?.setAttribute('aria-expanded', String(willOpen));
    syncHostStackingElevation(willOpen);
    if (willOpen) positionFloatingPanels();
  }

  // 外观调色按钮直接展开抽屉
  el('btn-panel-palette')?.addEventListener('click', () => toggleColorsDrawer());
  el('btn-panel-tokens-palette')?.addEventListener('click', () => toggleTokenColorsDrawer());

  // =========================================================================
  // 统一定制下拉组件控制器 (国家 / 订阅地区 / 币种 / 增强 Select)
  // =========================================================================
  const COUNTRY_OPTIONS = [
    { value: '未知', label: '🌐 未设置 / 自动', code: 'AUTO', aliases: ['自动', '未知', 'none'] },
    { value: '美国 (US)', label: '🇺🇸 美国 (US)', code: 'US', aliases: ['美国', 'united states', 'usa'] },
    { value: '日本 (JP)', label: '🇯🇵 日本 (JP)', code: 'JP', aliases: ['日本', 'japan'] },
    { value: '韩国 (KR)', label: '🇰🇷 韩国 (KR)', code: 'KR', aliases: ['韩国', 'korea', 'south korea'] },
    { value: '中国台湾 (TW)', label: '🇹🇼 中国台湾 (TW)', code: 'TW', aliases: ['台湾', 'taiwan', 'tw'] },
    { value: '中国香港 (HK)', label: '🇭🇰 中国香港 (HK)', code: 'HK', aliases: ['香港', 'hong kong', 'hk'] },
    { value: '澳大利亚 (AU)', label: '🇦🇺 澳大利亚 (AU)', code: 'AU', aliases: ['澳大利亚', '澳洲', 'australia', 'au'] },
    { value: '新加坡 (SG)', label: '🇸🇬 新加坡 (SG)', code: 'SG', aliases: ['新加坡', 'singapore', 'sg'] },
    { value: '英国 (UK)', label: '🇬🇧 英国 (UK)', code: 'UK', aliases: ['英国', 'united kingdom', 'uk', 'gb', 'britain'] },
    { value: '德国 (DE)', label: '🇩🇪 德国 (DE)', code: 'DE', aliases: ['德国', 'germany', 'de'] },
    { value: '加拿大 (CA)', label: '🇨🇦 加拿大 (CA)', code: 'CA', aliases: ['加拿大', 'canada', 'ca'] },
    { value: '土耳其 (TR)', label: '🇹🇷 土耳其 (TR)', code: 'TR', aliases: ['土耳其', 'turkey', 'tr'] },
    { value: '尼日利亚 (NG)', label: '🇳🇬 尼日利亚 (NG)', code: 'NG', aliases: ['尼日利亚', 'nigeria', 'ng'] },
    { value: '菲律宾 (PH)', label: '🇵🇭 菲律宾 (PH)', code: 'PH', aliases: ['菲律宾', 'philippines', 'ph'] },
    { value: '印度 (IN)', label: '🇮🇳 印度 (IN)', code: 'IN', aliases: ['印度', 'india', 'in'] },
    { value: '马来西亚 (MY)', label: '🇲🇾 马来西亚 (MY)', code: 'MY', aliases: ['马来西亚', 'malaysia', 'my'] },
    { value: '巴西 (BR)', label: '🇧🇷 巴西 (BR)', code: 'BR', aliases: ['巴西', 'brazil', 'br'] },
    { value: '中国大陆 (CN)', label: '🇨🇳 中国大陆 (CN)', code: 'CN', aliases: ['中国大陆', '中国', 'china', 'cn'] }
  ];

  const CURRENCY_OPTIONS = [
    { value: 'USD', code: 'USD', symbol: '$', name: '美元', label: 'USD ($ 美元)', aliases: ['美元', 'usd', '$', 'dollar'] },
    { value: 'KRW', code: 'KRW', symbol: '₩', name: '韩元', label: 'KRW (₩ 韩元)', aliases: ['韩元', 'krw', '₩', 'won'] },
    { value: 'AUD', code: 'AUD', symbol: 'AU$', name: '澳元', label: 'AUD (AU$ 澳元)', aliases: ['澳元', '澳洲', 'aud', 'au$', 'australian'] },
    { value: 'JPY', code: 'JPY', symbol: '¥', name: '日元', label: 'JPY (¥ 日元)', aliases: ['日元', '日本', 'jpy', '¥', 'yen'] },
    { value: 'HKD', code: 'HKD', symbol: 'HK$', name: '港币', label: 'HKD (HK$ 港币)', aliases: ['港币', '香港', 'hkd', 'hk$'] },
    { value: 'TWD', code: 'TWD', symbol: 'NT$', name: '台币', label: 'TWD (NT$ 台币)', aliases: ['台币', '台湾', 'twd', 'ntd', 'nt$'] },
    { value: 'TRY', code: 'TRY', symbol: '₺', name: '里拉', label: 'TRY (₺ 里拉)', aliases: ['里拉', '土耳其', 'try', '₺', 'lira'] },
    { value: 'NGN', code: 'NGN', symbol: '₦', name: '奈拉', label: 'NGN (₦ 奈拉)', aliases: ['奈拉', '尼日利亚', 'ngn', '₦', 'naira'] },
    { value: 'CNY', code: 'CNY', symbol: '¥', name: '人民币', label: 'CNY (¥ 人民币)', aliases: ['人民币', '中国', 'cny', 'rmb', '¥', 'yuan'] },
    { value: 'EUR', code: 'EUR', symbol: '€', name: '欧元', label: 'EUR (€ 欧元)', aliases: ['欧元', '欧洲', 'eur', '€', 'euro'] },
    { value: 'GBP', code: 'GBP', symbol: '£', name: '英镑', label: 'GBP (£ 英镑)', aliases: ['英镑', '英国', 'gbp', '£', 'pound'] },
    { value: 'SGD', code: 'SGD', symbol: 'S$', name: '新元', label: 'SGD (S$ 新元)', aliases: ['新元', '新加坡', 'sgd', 's$'] },
    { value: 'CAD', code: 'CAD', symbol: 'CA$', name: '加元', label: 'CAD (CA$ 加元)', aliases: ['加元', '加拿大', 'cad', 'ca$'] },
    { value: 'PHP', code: 'PHP', symbol: '₱', name: '比索', label: 'PHP (₱ 比索)', aliases: ['比索', '菲律宾', 'php', '₱', 'peso'] },
    { value: 'INR', code: 'INR', symbol: '₹', name: '卢比', label: 'INR (₹ 卢比)', aliases: ['卢比', '印度', 'inr', '₹', 'rupee'] },
    { value: 'MYR', code: 'MYR', symbol: 'RM', name: '令吉', label: 'MYR (RM 令吉)', aliases: ['令吉', '马来西亚', 'myr', 'rm', 'ringgit'] },
    { value: 'BRL', code: 'BRL', symbol: 'R$', name: '雷亚尔', label: 'BRL (R$ 雷亚尔)', aliases: ['雷亚尔', '巴西', 'brl', 'r$', 'real'] }
  ];

  function hasClass(node, cls) {
    if (!node) return false;
    if (node.classList?.contains) return node.classList.contains(cls);
    return String(node.className || '').split(/\s+/).includes(cls);
  }
  function addClass(node, cls) {
    if (!node) return;
    if (node.classList?.add) { node.classList.add(cls); return; }
    const cur = String(node.className || '').trim();
    if (!cur.split(/\s+/).includes(cls)) node.className = cur ? `${cur} ${cls}` : cls;
  }
  function removeClass(node, cls) {
    if (!node) return;
    if (node.classList?.remove) { node.classList.remove(cls); return; }
    const parts = String(node.className || '').split(/\s+/).filter(c => c !== cls);
    node.className = parts.join(' ');
  }

  // 纯同步 UI 控件回填防护守卫（仅在纯同步赋值代码块内开启，严禁跨越 await）
  let isHydratingUiControls = false;
  function runWithUiHydration(fn) {
    const prev = isHydratingUiControls;
    isHydratingUiControls = true;
    try {
      return fn();
    } finally {
      isHydratingUiControls = prev;
    }
  }

  // 兼容老调用声明
  let isRestoringSettings = false;

  // 异步时序保护：用户主动修改序列号、恢复请求版本号与在途保存计数
  let userActionSeq = 0;
  let restoreRequestSeq = 0;
  let suitePrefsSaveInFlight = 0;

  /* @INSERT_DROPDOWN_MODULE */
  function renderPlanSummaryPriceBadge(targetSymbol, targetNum, targetCycle, targetCnyText, options = {}) {
    const priceValEl = el('plan-summary-price-val');
    const priceCnyEl = el('plan-summary-price-cny');
    const badgeEl = el('plan-summary-price-badge');
    if (!priceValEl) return;

    if (activeBadgeTimerId) {
      clearTimeout(activeBadgeTimerId);
      activeBadgeTimerId = null;
    }
    if (activeCnyTimerId) {
      clearTimeout(activeCnyTimerId);
      activeCnyTimerId = null;
    }
    if (activeBadgeRafId && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(activeBadgeRafId);
      activeBadgeRafId = null;
    }

    const formattedFinalNum = targetNum !== null && targetNum !== undefined
      ? (Number(targetNum) % 1 === 0 ? String(Number(targetNum)) : Number(targetNum).toFixed(2))
      : '';

    // 轻量模拟环境安全兼容
    if (typeof priceValEl.querySelector !== 'function') {
      priceValEl.textContent = `${targetSymbol}${formattedFinalNum}${targetCycle}`;
      if (priceCnyEl) priceCnyEl.textContent = targetCnyText;
      lastBadgePriceState = {
        symbol: targetSymbol,
        num: targetNum !== null ? Number(targetNum) : 0,
        cycle: targetCycle,
        cnyText: targetCnyText
      };
      return;
    }

    const hasRaf = typeof requestAnimationFrame === 'function';
    const forceDirect = options.forceDirect || !hasRaf || !lastBadgePriceState;

    if (forceDirect) {
      priceValEl.innerHTML = `<span class="badge-symbol-anim">${targetSymbol}</span><span class="badge-num-anim">${formattedFinalNum}</span><span class="badge-cycle-anim">${targetCycle}</span>`;
      if (priceCnyEl) priceCnyEl.textContent = targetCnyText;
      lastBadgePriceState = {
        symbol: targetSymbol,
        num: targetNum !== null ? Number(targetNum) : 0,
        cycle: targetCycle,
        cnyText: targetCnyText
      };
      return;
    }

    const startNum = (lastBadgePriceState && Number.isFinite(lastBadgePriceState.num))
      ? lastBadgePriceState.num
      : (Number(targetNum) || 0);
    const endNum = targetNum !== null ? Number(targetNum) : 0;
    const startSymbol = lastBadgePriceState?.symbol || targetSymbol;
    const endSymbol = targetSymbol;

    // 确保内部 DOM 结构完整
    let symbolEl = priceValEl.querySelector?.('.badge-symbol-anim');
    let numEl = priceValEl.querySelector?.('.badge-num-anim');
    let cycleEl = priceValEl.querySelector?.('.badge-cycle-anim');

    if (!symbolEl || !numEl || !cycleEl) {
      priceValEl.innerHTML = `<span class="badge-symbol-anim">${startSymbol}</span><span class="badge-num-anim">${formattedFinalNum}</span><span class="badge-cycle-anim">${targetCycle}</span>`;
      symbolEl = priceValEl.querySelector?.('.badge-symbol-anim');
      numEl = priceValEl.querySelector?.('.badge-num-anim');
      cycleEl = priceValEl.querySelector?.('.badge-cycle-anim');
    }

    if (cycleEl) cycleEl.textContent = targetCycle;

    // 1. 货币符号消散再切换动画 (Symbol Dissolve & Crossfade)
    if (startSymbol !== endSymbol && symbolEl && symbolEl.classList) {
      symbolEl.classList.remove('is-entering');
      symbolEl.classList.add('is-dissolving');

      activeBadgeTimerId = setTimeout(() => {
        symbolEl.textContent = endSymbol;
        symbolEl.classList.remove('is-dissolving');
        symbolEl.classList.add('is-entering');
        try { void symbolEl.offsetWidth; } catch {}
        setTimeout(() => {
          symbolEl.classList?.remove?.('is-entering');
        }, 180);
        activeBadgeTimerId = null;
      }, 160);
    } else if (symbolEl) {
      symbolEl.textContent = endSymbol;
    }

    // 2. CNY 折合平滑渐变
    if (priceCnyEl && priceCnyEl.textContent !== targetCnyText) {
      try {
        priceCnyEl.style.transition = 'opacity 0.18s ease';
        priceCnyEl.style.opacity = '0.2';
        activeCnyTimerId = setTimeout(() => {
          priceCnyEl.textContent = targetCnyText;
          priceCnyEl.style.opacity = '0.85';
          activeCnyTimerId = null;
        }, 140);
      } catch {
        priceCnyEl.textContent = targetCnyText;
      }
    }

    // 3. 数字滚动/递减递增动画 (Rolling Numeric Count Tween)
    if (targetNum !== null && targetNum !== undefined && startNum !== endNum && numEl) {
      if (badgeEl && badgeEl.classList) badgeEl.classList.add('is-animating');

      const startTime = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
      const duration = 500;
      const easeOut = t => 1 - Math.pow(1 - t, 4);

      const step = now => {
        const elapsed = Math.max(0, now - startTime);
        const progress = Math.min(1, elapsed / duration);
        const eased = easeOut(progress);
        const currentVal = startNum + (endNum - startNum) * eased;

        if (progress < 1) {
          if (endNum % 1 !== 0) {
            numEl.textContent = currentVal >= 100 ? String(Math.round(currentVal)) : currentVal.toFixed(2);
          } else {
            numEl.textContent = String(Math.round(currentVal));
          }
          activeBadgeRafId = requestAnimationFrame(step);
        } else {
          numEl.textContent = formattedFinalNum;
          if (badgeEl && badgeEl.classList) badgeEl.classList.remove('is-animating');
          activeBadgeRafId = null;
        }
      };

      activeBadgeRafId = requestAnimationFrame(step);
    } else if (numEl) {
      numEl.textContent = formattedFinalNum;
    }

    lastBadgePriceState = {
      symbol: targetSymbol,
      num: endNum,
      cycle: targetCycle,
      cnyText: targetCnyText
    };
  }

  function renderPlanDetail(ps) {
    if (!ps) return;
    const isCustomTier = Boolean(ps.sources?.tier === 'custom' || (ps.planTierOverride && ps.planTierOverride !== 'auto'));
    const sumTxt = el('plan-summary-text');
    if (sumTxt) {
      if (ps.ultraSubTierSpec) {
        const subModeTxt = (isCustomTier || ps.ultraSubTierSource === 'custom') ? '自定义' : '已自动识别';
        sumTxt.textContent = `${ps.tierName} · ${ps.ultraSubTierSpec.quotaMultiplierText} · ${subModeTxt}`;
      } else {
        const modeTxt = isCustomTier
          ? '自定义生效'
          : (ps.status === 'identified' ? '已自动识别' : ps.hasCustomSettings ? '自定义生效' : '未识别/默认');
        sumTxt.textContent = `${ps.tierName || 'Pro'} · ${modeTxt} · 刚刚更新`;
      }
    }
    // 实时联动顶部订阅费与汇率胶囊
    const curSymbol = ps.currencySymbol || '$';
    let targetSymbol = '$';
    let targetNum = 19.99;
    let targetCycle = '/月';
    let targetCny = '(≈ ¥134.3 CNY)';

    if (ps.actualPricePaid === 0 || ps.isZeroExtraCost) {
      targetSymbol = curSymbol;
      targetNum = 0;
      targetCycle = '/月';
      targetCny = ps.tierKey === 'free' ? '(免费版)' : '(随套餐免费)';
    } else if (ps.actualPricePaid !== null && ps.actualPricePaid !== undefined) {
      targetSymbol = curSymbol;
      targetNum = Number(ps.actualPricePaid);
      targetCycle = '/月';
      if (ps.currency === 'CNY') {
        targetCny = '';
      } else if (ps.cnyFormatted) {
        targetCny = '(' + ps.cnyFormatted.replace('折合 ', '') + ')';
      } else {
        targetCny = '';
      }
    } else if (ps.officialPriceMonthly !== null && ps.officialPriceMonthly !== undefined) {
      targetSymbol = '$';
      targetNum = Number(ps.officialPriceMonthly);
      targetCycle = '/月';
      const cnyVal = typeof convertToCNY === 'function' ? convertToCNY(targetNum, 'USD') : Number((targetNum * 6.72).toFixed(2));
      targetCny = cnyVal !== null ? `(≈ ¥${cnyVal.toFixed(1)} CNY)` : '';
    } else if (ps.tierKey === 'ultra') {
      targetSymbol = '$99.99~199.99';
      targetNum = null;
      targetCycle = '/月';
      targetCny = '(待选子档)';
    } else {
      targetSymbol = '$';
      targetNum = 19.99;
      targetCycle = '/月';
      targetCny = '(≈ ¥134.3 CNY)';
    }

    renderPlanSummaryPriceBadge(targetSymbol, targetNum, targetCycle, targetCny, targetNum === null ? { forceDirect: true } : {});

    const detName = el('p-det-name');
    if (detName) detName.textContent = ps.tierName || 'Google AI Pro';
    const tagTier = el('p-det-tier-tag');
    if (tagTier) {
      if (isCustomTier) {
        tagTier.style.display = 'inline-block';
        tagTier.textContent = '自定义';
      } else if (ps.status === 'identified') {
        tagTier.style.display = 'inline-block';
        tagTier.textContent = '自动识别';
      } else {
        tagTier.style.display = 'none';
        tagTier.textContent = '';
      }
    }
    if (typeof refreshDirectTierDisplay === 'function') {
      refreshDirectTierDisplay(ps);
    }

    const isUltraPlan = ps.tierKey === 'ultra' || Boolean(ps.ultraSubTier);
    const summarySubWrap = el('summary-subtier-wrap');
    if (summarySubWrap) {
      summarySubWrap.style.display = isUltraPlan ? 'inline-flex' : 'none';
    }
    const dtSub = el('p-dt-subtier');
    const ddSub = el('p-dd-subtier');
    const tagSub = el('p-det-subtier-tag');
    const dtSubSpecs = el('p-dt-subtier-specs');
    const ddSubSpecs = el('p-det-subtier-specs');
    if (dtSub && ddSub) {
      dtSub.style.display = isUltraPlan ? 'block' : 'none';
      ddSub.style.display = isUltraPlan ? 'flex' : 'none';
    }
    if (tagSub) {
      if (isUltraPlan && ps.ultraSubTier) {
        tagSub.style.display = 'inline-block';
        tagSub.textContent = ps.ultraSubTierSource === 'live' ? '自动识别' : '自定义';
      } else {
        tagSub.style.display = 'none';
        tagSub.textContent = '';
      }
    }
    if (dtSubSpecs && ddSubSpecs) {
      if (isUltraPlan) {
        dtSubSpecs.style.display = 'block';
        ddSubSpecs.style.display = 'block';
        if (ps.ultraSubTierSpec) {
          const spec = ps.ultraSubTierSpec;
          ddSubSpecs.textContent = `配额倍率：${spec.quotaMultiplier}× Pro 基准额度（5h 滚动窗口 + 周上限）｜Google Flow：${spec.flowCreditsMonthly.toLocaleString('en-US')} 积分/月｜开发者抵扣金：$${spec.developerCreditsMonthlyUSD}/月｜云存储：${spec.storageTB} TB｜美区公开参考价：$${spec.officialPriceMonthly}/月`;
        } else {
          ddSubSpecs.textContent = '官方本地接口仅返回 Google AI Ultra，未下发 5x / 20x 子档；请在上方下拉菜单选择您的实际子档以展示对应配额倍率与权益数据。';
        }
      } else {
        dtSubSpecs.style.display = 'none';
        ddSubSpecs.style.display = 'none';
      }
    }
    if (typeof refreshDirectSubTierDisplay === 'function') {
      refreshDirectSubTierDisplay(ps.ultraSubTier || '');
    }

    const detAcc = el('p-det-account');
    if (detAcc) detAcc.textContent = ps.email || '未识别当前登录邮箱';

    // 守卫：若当前不在 Token 统计视图或详情处于收起状态，严禁异步返回时撑开详情面板
    const cardEl = el('plan-detail-card');
    if (cardEl && (activeTokenView !== 'tokens' || !planDetailExpanded)) {
      cardEl.style.display = 'none';
      cardEl.classList?.remove?.('is-expanded');
    }

    const detCountry = el('p-det-country');
    const tagCountry = el('p-det-country-tag');
    const directCountrySel = el('direct-country-select');
    const countryText = (ps.country && !String(ps.country).includes('未知')) ? String(ps.country).trim() : '未知';
    if (detCountry) detCountry.textContent = countryText;
    if (tagCountry) {
      tagCountry.style.display = ps.countrySource === 'custom' ? 'inline-block' : 'none';
      tagCountry.textContent = ps.countrySource === 'custom' ? '自定义' : '';
    }

    const detReg = el('p-det-region');
    const tagReg = el('p-det-region-tag');
    let regText = ps.subscriptionRegion || ps.region || '未知';
    if (regText.includes('未在当前会话中获取') || regText.trim() === '未知') regText = '未知';
    if (detReg) detReg.textContent = regText;
    if (tagReg) {
      tagReg.style.display = ps.regionSource === 'custom' ? 'inline-block' : 'none';
      tagReg.textContent = ps.regionSource === 'custom' ? '自定义' : '';
    }

    const detCur = el('p-det-currency');
    const tagCur = el('p-det-currency-tag');
    const directCurSel = el('direct-currency-select');
    const curText = ps.currency || 'USD';
    if (detCur) detCur.textContent = curText;
    if (tagCur) {
      tagCur.style.display = ps.currencySource === 'custom' ? 'inline-block' : 'none';
      tagCur.textContent = ps.currencySource === 'custom' ? '自定义' : '';
    }

    // 使用纯同步回填守卫同步更新详情面板内的下拉控件值
    runWithUiHydration(() => {
      if (directCountrySel) {
        if (countryText !== '未知' && directCountrySel.options) {
          const exists = Array.from(directCountrySel.options).some(o => o.value === countryText);
          if (!exists && typeof document.createElement === 'function') {
            const opt = document.createElement('option');
            opt.value = countryText;
            opt.textContent = '🌐 ' + countryText;
            directCountrySel.appendChild?.(opt);
          }
        }
        directCountrySel.value = countryText;
      }
      if (directCurSel) {
        directCurSel.value = curText === 'NTD' ? 'TWD' : curText;
      }
    });

    // 刷新国家、订阅地区与币种直接选择器标签与选中高亮
    if (typeof refreshDirectCountryDisplay === 'function') {
      refreshDirectCountryDisplay(countryText);
    }
    if (typeof refreshDirectRegionDisplay === 'function') {
      refreshDirectRegionDisplay(regText);
    }
    if (typeof refreshDirectCurrencyDisplay === 'function') {
      refreshDirectCurrencyDisplay(curText);
    }
    if (el('plan-custom-form')?.getAttribute?.('data-in-settings') === 'true' && typeof syncPlanCustomFormFields === 'function') {
      syncPlanCustomFormFields(ps, { skipFocused: true, enhance: false });
    }

    const detAcq = el('p-det-acq');
    const tagAcq = el('p-det-acq-tag');
    if (detAcq) detAcq.textContent = ps.acquisitionSourceName || '正常付费订阅';
    if (tagAcq) {
      const isPromo = ps.acquisitionSource && ps.acquisitionSource !== 'normal_paid';
      tagAcq.style.display = isPromo ? 'inline-block' : 'none';
      tagAcq.textContent = isPromo ? '活动权益' : '';
    }

    const detPrice = el('p-det-price');
    const tagPrice = el('p-det-price-tag');
    const isPresetMode = ps.priceMode === 'preset';
    const btnModePreset = el('btn-mode-preset');
    const btnModeCustom = el('btn-mode-custom');
    if (btnModePreset) setPillActive(btnModePreset, isPresetMode);
    if (btnModeCustom) setPillActive(btnModeCustom, !isPresetMode);

    if (detPrice) {
      if (ps.actualPricePaid === 0 || ps.isZeroExtraCost) {
        detPrice.textContent = `${curSymbol}0 · ${ps.billingCycle || '随套餐包含'}`;
      } else if (ps.actualPricePaid !== null && ps.actualPricePaid !== undefined) {
        const cnyPart = (ps.currency !== 'CNY' && ps.cnyFormatted) ? ` (${ps.cnyFormatted})` : '';
        const paidFormatted = Number(ps.actualPricePaid) % 1 === 0 ? Number(ps.actualPricePaid) : Number(ps.actualPricePaid).toFixed(2);
        detPrice.textContent = `${curSymbol}${paidFormatted} · ${ps.billingCycle || '月付'}${cnyPart}`;
      } else if (ps.priceRangeNote && ps.priceRangeNote !== '未知') {
        detPrice.textContent = ps.priceRangeNote.replace(/[（\(][^）\)]*[）\)]/g, '').trim();
      } else if (ps.officialPriceMonthly !== null && ps.officialPriceMonthly !== undefined) {
        detPrice.textContent = `公开参考价 $${ps.officialPriceMonthly}/月`;
      } else {
        detPrice.textContent = '未知';
      }
    }
    if (tagPrice) {
      tagPrice.style.display = 'inline-block';
      if (ps.actualPricePaid === 0 || ps.isZeroExtraCost) {
        tagPrice.textContent = '手动确认 · 免费';
      } else if (ps.priceMode === 'custom' || ps.priceSource === 'custom') {
        tagPrice.textContent = '用户实付';
      } else if (ps.priceSource === 'preset_region' || isPresetMode) {
        tagPrice.textContent = '官方定价';
      } else {
        tagPrice.textContent = '公开参考价';
      }
    }

    const dtVal = el('p-dt-validity');
    const ddVal = el('p-det-validity');
    if (dtVal && ddVal) {
      if (ps.validEndDate) {
        dtVal.style.display = 'block';
        ddVal.style.display = 'block';
        ddVal.textContent = `至 ${ps.validEndDate}${ps.isExpired ? ' · ⚠️ 权益已到期' : ' · 有效期内'}`;
        ddVal.style.color = ps.isExpired ? 'var(--ag-text-danger,#f87171)' : 'var(--ag-text-secondary)';
      } else {
        dtVal.style.display = 'none';
        ddVal.style.display = 'none';
      }
    }

    const dtNote = el('p-dt-note');
    const ddNote = el('p-det-note');
    if (dtNote && ddNote) {
      if (ps.customNote) {
        dtNote.style.display = 'block';
        ddNote.style.display = 'block';
        ddNote.textContent = String(ps.customNote);
      } else {
        dtNote.style.display = 'none';
        ddNote.style.display = 'none';
      }
    }

    const core = typeof __AGContextMeterCore !== 'undefined' ? __AGContextMeterCore : null;
    const qpd = ps.quotaPoolDisplay || (core?.resolvePlanQuotaPools ? core.resolvePlanQuotaPools(ps) : null);
    const pPrompt = el('p-det-prompt-credits');
    const pFlow = el('p-det-flow-credits');
    if (pPrompt) {
      const promptTxt = qpd?.promptPoolText || (ps.promptCredits ? `${ps.promptCredits.available ?? '—'} 可用 / ${ps.promptCredits.monthly ?? '—'} 月额度` : '—');
      pPrompt.textContent = promptTxt;
      const pLegacy = el('p-det-credits');
      if (pLegacy) pLegacy.textContent = promptTxt;
    }
    if (pFlow) {
      const flowTxt = qpd?.flowPoolText || (ps.ultraSubTierSpec
        ? `${ps.ultraSubTierSpec.flowCreditsMonthly.toLocaleString('en-US')} 套餐月积分 / 月`
        : (ps.flowCredits ? `${ps.flowCredits.available ?? '—'} 可用 / ${ps.flowCredits.monthly ?? '—'} 月额度` : '—'));
      pFlow.textContent = flowTxt;
    }
    const sumSubRo = el('summary-subtier-readonly');
    const detSubRo = el('p-det-subtier-readonly');
    const roText = isUltraPlan
      ? (ps.ultraSubTier === '20x' ? '🚀 Ultra 20x' : (ps.ultraSubTier === '5x' ? '⚡ Ultra 5x' : '🌐 子档: 未设'))
      : '';
    if (sumSubRo) {
      sumSubRo.style.display = isUltraPlan ? 'inline-flex' : 'none';
      sumSubRo.textContent = roText;
    }
    if (detSubRo) {
      detSubRo.textContent = isUltraPlan
        ? (ps.ultraSubTier === '20x' ? '🚀 Ultra 20x · 20× Pro 配额 ($199.99/月)' : (ps.ultraSubTier === '5x' ? '⚡ Ultra 5x · 5× Pro 配额 ($99.99/月)' : '🌐 未设置 / 自动识别'))
        : '—';
    }
    const detTime = el('p-det-time');
    if (detTime) {
      const timeStr = ps.updatedAt ? new Date(ps.updatedAt).toLocaleString() : '—';
      const verifyStr = ps.pricingTableVerifiedDate ? ` · 价表核对：${ps.pricingTableVerifiedDate}` : '';
      detTime.textContent = `${timeStr}${verifyStr}`;
    }
    if (typeof syncSettingsSubPreview === 'function') {
      syncSettingsSubPreview();
    }
  }

  function setPillActive(node, active) {
    if (!node) return;
    node.classList?.toggle?.('active', active);
    const cur = node.getAttribute('class') || 'switch-pill-btn';
    if (active) {
      if (!cur.includes('active')) node.setAttribute('class', (cur + ' active').trim());
    } else {
      node.setAttribute('class', cur.replace(/\bactive\b/g, '').trim());
    }
  }

  // 数据源切换（全部 / 桌面 / CLI）
  let activeTokenSource = 'all';
  function switchTokenSource(src) {
    activeTokenSource = src;
    try { localStorage?.setItem('ag_token_source_v1', src); } catch {}
    setPillActive(el('src-tab-all'), src === 'all');
    setPillActive(el('src-tab-desktop'), src === 'desktop');
    setPillActive(el('src-tab-cli'), src === 'cli');

    if (ANTIGRAVITY_TOKEN_DATA.rawPayload) {
      applyTokenHistoryPayload(ANTIGRAVITY_TOKEN_DATA.rawPayload);
    } else {
      const bySrc = ANTIGRAVITY_TOKEN_DATA.dailyMapBySource || {};
      const srcMap = bySrc[src] || bySrc.all || ANTIGRAVITY_TOKEN_DATA.dailyMap;
      ANTIGRAVITY_TOKEN_DATA.dailyMap = srcMap;
      renderActiveHeatView(true);
      renderActiveCostEstimateView();
      renderProjectUsageView();
    }
  }
  el('src-tab-all')?.addEventListener('click', () => switchTokenSource('all'));
  el('src-tab-desktop')?.addEventListener('click', () => switchTokenSource('desktop'));
  el('src-tab-cli')?.addEventListener('click', () => switchTokenSource('cli'));

  // 视图切换（Token 统计 / 按项目 / API 等值估算）
  let activeTokenView = 'tokens';
  let activeProjectRange = 'all';
  let includeArchivedProjects = true;
  let projectSearchQuery = '';
  const expandedProjectUsageIds = new Set();
  const expandedProjectConvShowAll = new Set();

  function escProjHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function fmtProjNumShort(n) {
    const v = Number(n) || 0;
    if (v >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
    if (v >= 1e6) return `${(v / 1e6).toFixed(1)}M`;
    if (v >= 1e3) return `${(v / 1e3).toFixed(1)}K`;
    return String(Math.round(v));
  }

  function fmtProjCostShort(usd) {
    const n = Number(usd) || 0;
    if (!(n > 0)) return '';
    return n < 0.01 ? '<$0.01' : `$${n.toFixed(2)}`;
  }

  function renderProjectUsageView() {
    const listEl = el('proj-usage-list');
    if (!listEl) return;

    const pu = ANTIGRAVITY_TOKEN_DATA.projectUsage || ANTIGRAVITY_TOKEN_DATA.rawPayload?.projectUsage || null;
    const rawProjects = Array.isArray(pu?.projects) ? pu.projects : [];
    const src = (activeTokenSource === 'desktop' || activeTokenSource === 'cli') ? activeTokenSource : 'all';
    const rKey = (activeProjectRange === 'month' || activeProjectRange === 'week7' || activeProjectRange === 'today') ? activeProjectRange : 'all';
    const query = String(projectSearchQuery || '').trim().toLowerCase();
    const rangeTagMap = { all: '全量历史', month: '本月', week7: '近 7 天', today: '今日' };
    const showCost = typeof suiteEnhancerPrefs !== 'undefined' ? (suiteEnhancerPrefs?.showApiReferenceCost !== false) : true;

    if (el('proj-sum-range-tag')) el('proj-sum-range-tag').textContent = rangeTagMap[rKey] || '全量历史';
    for (const rk of ['all', 'month', 'week7', 'today']) {
      setPillActive(el(`proj-range-${rk}`), rKey === rk);
    }
    const archBtn = el('proj-toggle-archived');
    if (archBtn) {
      setPillActive(archBtn, includeArchivedProjects);
      archBtn.setAttribute?.('aria-pressed', includeArchivedProjects ? 'true' : 'false');
    }

    let grandTotal = 0;
    let totalConvs = 0;
    let totalArchConvs = 0;
    let archProjCount = 0;
    const projects = [];

    for (const proj of rawProjects) {
      if (!proj) continue;
      const projNameLower = String(proj.name || '').toLowerCase();
      const projMatchesQuery = !query || projNameLower.includes(query);
      const convList = [];
      let pTotal = 0, pInput = 0, pCache = 0, pOutput = 0, pSteps = 0, pCost = 0, pArch = 0;

      for (const conv of (Array.isArray(proj.conversations) ? proj.conversations : [])) {
        if (!conv) continue;
        if (src !== 'all' && conv.source !== src) continue;
        const isArch = Boolean(conv.archived || proj.archived);
        if (!includeArchivedProjects && isArch) continue;
        if (query && !projMatchesQuery && !String(conv.title || '').toLowerCase().includes(query)) continue;
        const stats = conv.ranges?.[rKey];
        const tot = Number(stats?.total || 0);
        if (tot <= 0) continue;

        const inp = Number(stats?.input || 0);
        const ca = Number(stats?.cache || 0);
        const outp = Number(stats?.output || 0);
        const steps = Number(stats?.steps || 0);
        const costUSD = Number(stats?.costUSD || 0);

        pTotal += tot;
        pInput += inp;
        pCache += ca;
        pOutput += outp;
        pSteps += steps;
        pCost += costUSD;
        if (isArch) pArch += 1;

        convList.push({
          id: conv.id,
          title: conv.title || `对话 ${String(conv.id || '').slice(0, 8)}`,
          source: conv.source === 'cli' ? 'cli' : 'desktop',
          archived: isArch,
          subagentCount: Number(conv.subagentCount || 0),
          lastActiveDate: conv.lastActiveDate || '',
          total: tot,
          input: inp,
          cache: ca,
          output: outp,
          steps,
          costUSD
        });
      }

      if (pTotal <= 0 || !convList.length) continue;
      convList.sort((a, b) => (b.total - a.total) || String(b.lastActiveDate || '').localeCompare(String(a.lastActiveDate || '')));
      grandTotal += pTotal;
      totalConvs += convList.length;
      totalArchConvs += pArch;
      if (proj.archived) archProjCount += 1;
      projects.push({
        id: proj.id,
        name: proj.name || proj.id,
        archived: Boolean(proj.archived),
        total: pTotal,
        input: pInput,
        cache: pCache,
        output: pOutput,
        steps: pSteps,
        costUSD: pCost,
        archivedCount: pArch,
        conversations: convList
      });
    }

    projects.sort((a, b) => (b.total - a.total) || String(a.name || '').localeCompare(String(b.name || '')));
    const totalCostUSD = projects.reduce((acc, p) => acc + p.costUSD, 0);

    if (el('proj-sum-tokens')) el('proj-sum-tokens').textContent = fmtProjNumShort(grandTotal);
    if (el('proj-sum-cost')) {
      el('proj-sum-cost').textContent = showCost && totalCostUSD > 0
        ? `API 折算 ≈ ${fmtProjCostShort(totalCostUSD)}`
        : `${grandTotal.toLocaleString('en-US')} Tokens`;
    }
    if (el('proj-sum-projects')) el('proj-sum-projects').textContent = String(projects.length);
    if (el('proj-sum-projects-sub')) {
      el('proj-sum-projects-sub').textContent = archProjCount > 0 ? `含 ${archProjCount} 个已归档项目` : '含活跃与历史项目';
    }
    if (el('proj-sum-convs')) el('proj-sum-convs').textContent = String(totalConvs);
    if (el('proj-sum-convs-sub')) {
      el('proj-sum-convs-sub').textContent = includeArchivedProjects ? `含归档 ${totalArchConvs} 条` : '仅活跃对话';
    }

    if (!pu) {
      listEl.innerHTML = '<div class="proj-usage-empty">正在读取各项目（含归档对话）Token 登记记录…</div>';
      return;
    }
    if (!projects.length) {
      listEl.innerHTML = '<div class="proj-usage-empty">当前筛选条件下暂无匹配的项目 Token 记录</div>';
      return;
    }

    const maxProjTok = Math.max(1, projects[0].total);
    listEl.innerHTML = projects.map((p) => {
      const isExp = expandedProjectUsageIds.has(p.id) || Boolean(query && !String(p.name || '').toLowerCase().includes(query));
      const sharePct = grandTotal > 0 ? ((p.total / grandTotal) * 100) : 0;
      const shareText = sharePct >= 1 ? `${Math.round(sharePct)}%` : (sharePct > 0 ? '<1%' : '0%');
      const barW = Math.max(3, Math.round((p.total / maxProjTok) * 100));
      const costSuffix = showCost && p.costUSD > 0 ? `<span data-cost-metric="true"> · 约 ${escProjHtml(fmtProjCostShort(p.costUSD))}</span>` : '';
      const archBadge = p.archived ? '<span class="proj-usage-badge">已归档</span>' : '';
      const subLineHtml = `入 ${escProjHtml(fmtProjNumShort(p.input))} · 缓 ${escProjHtml(fmtProjNumShort(p.cache))} · 出 ${escProjHtml(fmtProjNumShort(p.output))} · ${p.conversations.length} 对话${p.archivedCount > 0 ? ` (含归档 ${p.archivedCount})` : ''}${costSuffix}`;

      let convsHtml = '';
      if (isExp) {
        const showAll = expandedProjectConvShowAll.has(p.id);
        const limit = showAll ? p.conversations.length : 25;
        const slice = p.conversations.slice(0, limit);
        const maxConvTok = Math.max(1, p.conversations[0]?.total || 1);
        convsHtml = '<div class="proj-usage-convs">' +
          slice.map((c) => {
            const cw = Math.max(3, Math.round((c.total / maxConvTok) * 100));
            const tags = [];
            if (c.archived) tags.push('<span class="proj-usage-badge">归档</span>');
            if (c.source === 'cli') tags.push('<span class="proj-usage-badge">CLI</span>');
            if (c.subagentCount > 0) tags.push(`<span class="proj-usage-badge">+${c.subagentCount}子代理</span>`);
            const cCost = showCost && c.costUSD > 0 ? `<span data-cost-metric="true"> · ${escProjHtml(fmtProjCostShort(c.costUSD))}</span>` : '';
            return '<div class="proj-usage-conv-row">' +
              `<div class="proj-usage-conv-top"><span class="proj-usage-conv-title" title="${escProjHtml(c.title)}">${escProjHtml(c.title)}</span><span class="proj-usage-conv-val">${escProjHtml(fmtProjNumShort(c.total))}</span></div>` +
              `<div class="proj-usage-conv-meta"><span class="proj-usage-conv-badges">${tags.join('')}${c.lastActiveDate ? `<span>${escProjHtml(c.lastActiveDate)}</span>` : ''}</span><span>入 ${escProjHtml(fmtProjNumShort(c.input))} · 缓 ${escProjHtml(fmtProjNumShort(c.cache))} · 出 ${escProjHtml(fmtProjNumShort(c.output))}${cCost}</span></div>` +
              `<div class="proj-usage-meter"><div class="proj-usage-meter-fill" style="width:${cw}%"></div></div>` +
            '</div>';
          }).join('') +
          (p.conversations.length > 25
            ? `<button class="proj-usage-more-btn" type="button" data-proj-more="${escProjHtml(p.id)}">${showAll ? '收起部分对话' : `展开剩余 ${p.conversations.length - 25} 条对话`}</button>`
            : '') +
        '</div>';
      }

      return `<div class="proj-usage-card${isExp ? ' is-expanded' : ''}">` +
        `<button class="proj-usage-row" type="button" data-proj-id="${escProjHtml(p.id)}" aria-expanded="${isExp ? 'true' : 'false'}">` +
          `<div class="proj-usage-row-top"><span class="proj-usage-name"><span class="proj-usage-caret">${isExp ? '▾' : '▸'}</span><span class="proj-usage-name-txt">${escProjHtml(p.name)}</span>${archBadge}</span><span class="proj-usage-val">${escProjHtml(fmtProjNumShort(p.total))} <small>(${escProjHtml(shareText)})</small></span></div>` +
          `<div class="proj-usage-row-sub">${subLineHtml}</div>` +
          `<div class="proj-usage-meter"><div class="proj-usage-meter-fill" style="width:${barW}%"></div></div>` +
        '</button>' +
        convsHtml +
      '</div>';
    }).join('');
  }

  // 费用面板紧凑摘要与展开详情切换
  let costDetailsExpanded = false;
  function toggleCostDetails(expand) {
    if (expand === undefined) costDetailsExpanded = !costDetailsExpanded;
    else costDetailsExpanded = Boolean(expand);

    const pane = el('cost-details-pane');
    const btn = el('btn-cost-details-toggle');
    const pTokens = el('panel-tokens');

    if (pane) {
      pane.style.display = costDetailsExpanded ? 'block' : 'none';
      if (costDetailsExpanded) pane.style.animation = 'agFadeIn .2s cubic-bezier(0.16,1,0.3,1)';
    }
    if (btn) btn.textContent = costDetailsExpanded ? '收起详情 ▲' : '展开详情 ▼';
    if (pTokens) {
      const isCompact = activeTokenView === 'cost' && !costDetailsExpanded;
      pTokens.classList?.toggle?.('cost-compact-view', isCompact);
      const curCls = pTokens.getAttribute?.('class') || '';
      if (isCompact) {
        if (!curCls.includes('cost-compact-view')) pTokens.setAttribute?.('class', (curCls + ' cost-compact-view').trim());
      } else {
        pTokens.setAttribute?.('class', curCls.replace(/\bcost-compact-view\b/g, '').trim());
      }
    }
    positionFloatingPanels();
  }
  el('cost-details-pane');
  el('cost-non-paid-badge');
  el('cost-scope-desc');
  el('tokens-main-view');
  el('btn-cost-details-toggle')?.addEventListener('click', () => toggleCostDetails());
  el('btn-cost-details-collapse')?.addEventListener('click', () => toggleCostDetails(false));
  el('btn-cost-fill-sub')?.addEventListener('click', () => {
    if (el('plan-custom-form')?.getAttribute?.('data-in-settings') === 'true' && typeof openSuiteSettings === 'function') {
      openSuiteSettings('subscription');
    } else {
      switchTokenView('tokens');
      setPlanDetailExpanded(true);
      togglePlanCustomForm(true);
    }
  });
  toggleCostDetails(false);

  function switchTokenView(v) {
    activeTokenView = v;
    // 离开 Token 统计视图时关闭订阅详情与表单
    if (v !== 'tokens') {
      setPlanDetailExpanded(false, { skipReposition: true });
    } else {
      setPlanDetailExpanded(false, { skipReposition: true });
    }
    el('plan-summary-price-badge')?.setAttribute?.('aria-expanded', 'false');
    setPillActive(el('tok-view-tokens'), v === 'tokens');
    setPillActive(el('tok-view-projects'), v === 'projects');
    setPillActive(el('tok-view-cost'), v === 'cost');
    const costCard = el('cost-estimate-card');
    const tokensMain = el('tokens-main-view');
    const projectsView = el('projects-usage-view');
    const statCards = el('token-stat-cards');
    const planBar = el('plan-summary-bar');
    const titleTokens = el('panel-tokens-title');
    const pTokens = el('panel-tokens');

    if (costCard) {
      costCard.style.display = v === 'cost' ? 'block' : 'none';
      if (v === 'cost') costCard.style.animation = 'agFadeIn .18s cubic-bezier(0.16,1,0.3,1)';
    }
    if (tokensMain) {
      tokensMain.style.display = v === 'tokens' ? 'block' : 'none';
      if (v === 'tokens') tokensMain.style.animation = 'agFadeIn .18s cubic-bezier(0.16,1,0.3,1)';
    }
    if (projectsView) {
      projectsView.style.display = v === 'projects' ? 'block' : 'none';
      if (v === 'projects') {
        projectsView.style.animation = 'agFadeIn .18s cubic-bezier(0.16,1,0.3,1)';
        renderProjectUsageView();
      }
    }
    if (statCards) statCards.style.display = v === 'tokens' ? 'grid' : 'none';
    if (planBar) planBar.style.display = v === 'tokens' ? 'flex' : 'none';
    if (titleTokens) {
      titleTokens.textContent = v === 'cost' ? 'API 价格折算' : (v === 'projects' ? '按项目统计 Token' : '本机已记录用量');
    }

    if (pTokens) {
      const isCompact = v === 'cost' && !costDetailsExpanded;
      pTokens.classList?.toggle?.('cost-compact-view', isCompact);
      const curCls = pTokens.getAttribute?.('class') || '';
      if (isCompact) {
        if (!curCls.includes('cost-compact-view')) pTokens.setAttribute?.('class', (curCls + ' cost-compact-view').trim());
      } else {
        pTokens.setAttribute?.('class', curCls.replace(/\bcost-compact-view\b/g, '').trim());
      }
    }
    positionFloatingPanels();
  }
  el('tok-view-tokens')?.addEventListener('click', () => switchTokenView('tokens'));
  el('tok-view-projects')?.addEventListener('click', () => switchTokenView('projects'));
  el('tok-view-cost')?.addEventListener('click', () => switchTokenView('cost'));
  for (const rk of ['all', 'month', 'week7', 'today']) {
    el(`proj-range-${rk}`)?.addEventListener('click', () => {
      activeProjectRange = rk;
      renderProjectUsageView();
    });
  }
  el('proj-toggle-archived')?.addEventListener('click', () => {
    includeArchivedProjects = !includeArchivedProjects;
    renderProjectUsageView();
  });
  el('proj-search-input')?.addEventListener('input', (e) => {
    projectSearchQuery = String(e?.target?.value || '');
    renderProjectUsageView();
  });
  el('proj-usage-list')?.addEventListener('click', (e) => {
    const moreBtn = e?.target?.closest?.('[data-proj-more]');
    if (moreBtn) {
      const pid = moreBtn.getAttribute('data-proj-more') || '';
      if (pid) {
        if (expandedProjectConvShowAll.has(pid)) expandedProjectConvShowAll.delete(pid);
        else expandedProjectConvShowAll.add(pid);
        renderProjectUsageView();
      }
      return;
    }
    const rowBtn = e?.target?.closest?.('[data-proj-id]');
    if (rowBtn) {
      const pid = rowBtn.getAttribute('data-proj-id') || '';
      if (pid) {
        if (expandedProjectUsageIds.has(pid)) expandedProjectUsageIds.delete(pid);
        else expandedProjectUsageIds.add(pid);
        renderProjectUsageView();
      }
    }
  });

  // =========================================================================
  // 一键启动 CLI 模式（当前项目目录绑定 + 中文/空格路径兼容 + 错误提示）
  // =========================================================================
  let cliLaunchBusy = false;
  let cliToastTimer = null;
  let lastCliLaunchResult = null;

  function showCliToast(message, isError = false) {
    const toast = el('cli-launch-toast');
    if (!toast) return;
    if (cliToastTimer) {
      clearTimeout(cliToastTimer);
      cliToastTimer = null;
    }
    toast.hidden = false;
    toast.setAttribute('data-tone', isError ? 'error' : 'info');
    toast.textContent = message;
    cliToastTimer = setTimeout(() => {
      toast.hidden = true;
      cliToastTimer = null;
    }, isError ? 5200 : 3200);
  }

  async function invokeHostBridge(liveRoute, payload, ipcMethod) {
    const fetchFn = typeof fetch === 'function'
      ? fetch
      : (typeof window !== 'undefined' && typeof window.fetch === 'function' ? window.fetch.bind(window) : null);
    if (typeof window !== 'undefined' && window.__AGContextMeterLive?.port && fetchFn) {
      try {
        const live = window.__AGContextMeterLive;
        const r = await fetchFn(`http://127.0.0.1:${live.port}${liveRoute}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-AG-Context-Token': live.token },
          body: JSON.stringify(payload ?? {})
        });
        if (r && r.ok) {
          const json = await r.json().catch(() => null);
          if (json !== null) return json;
        }
      } catch {}
    }
    if (typeof window !== 'undefined' && typeof window.contextMeterAPI?.[ipcMethod] === 'function') {
      return await window.contextMeterAPI[ipcMethod](payload);
    }
    return null;
  }

  async function triggerLaunchCli(customOpts = {}) {
    if (cliLaunchBusy) {
      showCliToast('CLI 正在启动中，请稍候…', false);
      return { ok: false, error: 'CLI 正在启动中，请稍候' };
    }
    cliLaunchBusy = true;
    const btn = el('badge-cli');
    const label = el('cli-label');
    btn?.setAttribute('data-busy', 'true');
    if (label) label.textContent = '…';
    try {
      if (typeof document !== 'undefined' && document.activeElement?.blur) {
        document.activeElement.blur();
      }
    } catch {}

    const hostBounds = {
      x: typeof window !== 'undefined' ? (window.screenX || 0) : 0,
      y: typeof window !== 'undefined' ? (window.screenY || 0) : 0,
      width: typeof window !== 'undefined' ? (window.outerWidth || window.innerWidth || 1200) : 1200,
      height: typeof window !== 'undefined' ? (window.outerHeight || window.innerHeight || 800) : 800
    };

    const termOpts = typeof getSuiteTerminalSettings === 'function' ? getSuiteTerminalSettings() : {};
    const hasCustomModel = customOpts && Object.prototype.hasOwnProperty.call(customOpts, 'model');
    const reqOpts = {
      cascadeId: state.route || undefined,
      cwd: customOpts.cwd !== undefined ? customOpts.cwd : (state.scan?.workspacePath || undefined),
      hostBounds,
      ...termOpts,
      ...customOpts
    };
    if (hasCustomModel && customOpts.noModel === undefined) {
      const mStr = typeof customOpts.model === 'string' ? customOpts.model.trim() : '';
      reqOpts.noModel = !mStr;
    }
    try {
      let res = await invokeHostBridge('/launch-cli', reqOpts, 'launchCli');
      if (res === null && !window?.contextMeterAPI?.launchCli) {
        res = { ok: false, code: 'NO_BRIDGE', error: '未能连接到本地服务：请完全退出并重启 Antigravity 客户端（或运行 ag-context-meter live）后重试' };
      }

      lastCliLaunchResult = res;
      if (res && res.ok) {
        const om = el('overflow-menu');
        if (om) om.hidden = true;
        const hostNote = reqOpts.muxHost ? ` · 主机：${reqOpts.muxHost}` : '';
        showCliToast(`✔ 已启动 Antigravity CLI（目录：${res.cwd || '默认'}${hostNote}）`, false);
        return res;
      } else {
        const errMsg = res?.error || '未检测到可用的 Antigravity CLI (agy)，请检查安装路径';
        showCliToast(`✖ 启动 CLI 失败：${errMsg}`, true);
        return res || { ok: false, error: errMsg };
      }
    } catch (err) {
      const errMsg = err?.message || '启动 CLI 发生异常';
      lastCliLaunchResult = { ok: false, error: errMsg };
      showCliToast(`✖ 启动 CLI 失败：${errMsg}`, true);
      return lastCliLaunchResult;
    } finally {
      cliLaunchBusy = false;
      btn?.removeAttribute('data-busy');
      btn?.removeAttribute('data-pressed');
      if (label) label.textContent = 'CLI';
    }
  }

  const badgeCliEl = el('badge-cli');
  if (badgeCliEl) {
    const releasePress = () => {
      badgeCliEl.removeAttribute('data-pressed');
    };
    badgeCliEl.addEventListener('pointerdown', () => {
      badgeCliEl.setAttribute('data-pressed', 'true');
    });
    badgeCliEl.addEventListener('pointerup', releasePress);
    badgeCliEl.addEventListener('pointercancel', releasePress);
    badgeCliEl.addEventListener('mouseleave', releasePress);
    badgeCliEl.addEventListener('blur', releasePress);
    badgeCliEl.addEventListener('click', () => {
      releasePress();
      void triggerLaunchCli();
    });
  }
  el('overflow-cli-btn')?.addEventListener('click', () => { void triggerLaunchCli(); });

  el('badge').addEventListener('click', () => toggleContext(el('badge')));
  el('badge-speed')?.addEventListener('click', e => {
    e?.stopPropagation?.();
    toggleContext(el('badge'));
  });
  el('badge-tokens').addEventListener('click', toggleTokens);
  el('badge-overflow')?.addEventListener('click', toggleOverflowMenu);
  el('overflow-speed-btn')?.addEventListener('click', () => {
    activeContextAnchor = el('badge-overflow') || el('badge');
    showPanel('context');
  });
  el('overflow-tokens-btn')?.addEventListener('click', () => showPanel('tokens'));
  el('close').addEventListener('click', () => showPanel('none'));
  el('close-tokens')?.addEventListener('click', () => showPanel('none'));

  // 上下文圆环悬停与键盘聚焦气泡（面板打开时不通过悬停误切，必须通过显式左键点击切换）
  el('badge').addEventListener('mouseenter', () => {
    if (!isAnyPanelOpen()) {
      showContextTooltip();
    }
  });
  el('badge').addEventListener('mouseleave', () => {
    hideContextTooltip();
  });
  el('badge').addEventListener('focus', () => {
    if (!isAnyPanelOpen()) showContextTooltip();
  });
  el('badge').addEventListener('blur', () => {
    hideContextTooltip();
  });

  el('theme-toggle')?.addEventListener('click', cycleTheme);
  el('theme-toggle-tokens')?.addEventListener('click', cycleTheme);
  el('badge').addEventListener('contextmenu', e => { e.preventDefault(); cycleTheme(); });
  el('badge-tokens').addEventListener('contextmenu', e => { e.preventDefault(); cycleTheme(); });
  el('badge-speed')?.addEventListener('contextmenu', e => { e.preventDefault(); cycleTheme(); });

  // -------------------------------------------------------------
  // 模块 2: 客户端界面汉化 (AntigravityChinese)
  // -------------------------------------------------------------
  const btnToggleChinese = el('btn-toggle-chinese');
  const chineseDrawerBody = el('chinese-drawer-body');
  const chineseDrawerArrow = el('chinese-drawer-arrow');
  const chineseBadge = el('chinese-badge');
  const chineseStatusDesc = el('chinese-status-desc');
  const btnToggleChineseModule = el('btn-toggle-chinese-module');

  let isChineseExpanded = false;
  let currentChineseEnabled = false;

  btnToggleChinese?.addEventListener('click', () => {
    isChineseExpanded = !isChineseExpanded;
    if (chineseDrawerBody) chineseDrawerBody.style.display = isChineseExpanded ? 'block' : 'none';
    if (chineseDrawerArrow) chineseDrawerArrow.textContent = isChineseExpanded ? '▲ 收起' : '▼ 展开';
    btnToggleChinese?.setAttribute('aria-expanded', String(isChineseExpanded));
    if (isChineseExpanded) {
      void refreshModulesDisplay();
    }
  });

  // -------------------------------------------------------------
  // 模块 3: 免 TUN 网络直连 (AntigravityProxyNoTun)
  // -------------------------------------------------------------
  const btnToggleProxy = el('btn-toggle-proxy');
  const proxyDrawerBody = el('proxy-drawer-body');
  const proxyDrawerArrow = el('proxy-drawer-arrow');
  const proxyBadge = el('proxy-badge');
  const proxyStatusDesc = el('proxy-status-desc');
  const inputProxyUrl = el('input-proxy-url');
  const inputProxyBypass = el('input-proxy-bypass');
  const btnTestProxy = el('btn-test-proxy');
  const btnToggleProxyModule = el('btn-toggle-proxy-module');
  const proxyTestResult = el('proxy-test-result');

  let isProxyExpanded = false;
  let currentProxyEnabled = false;

  btnToggleProxy?.addEventListener('click', () => {
    isProxyExpanded = !isProxyExpanded;
    if (proxyDrawerBody) proxyDrawerBody.style.display = isProxyExpanded ? 'block' : 'none';
    if (proxyDrawerArrow) proxyDrawerArrow.textContent = isProxyExpanded ? '▲ 收起' : '▼ 展开';
    btnToggleProxy?.setAttribute('aria-expanded', String(isProxyExpanded));
  });

  async function invokeModuleApi(action, payload = {}) {
    const api = typeof window !== 'undefined' ? window.contextMeterAPI : null;
    if (action === 'status' && typeof api?.getModulesStatus === 'function') {
      return await api.getModulesStatus();
    }
    if (action === 'toggle' && typeof api?.toggleModule === 'function') {
      return await api.toggleModule(payload.name, payload.enable, payload.opts);
    }
    if (action === 'test-proxy' && typeof api?.testProxy === 'function') {
      return await api.testProxy(payload.proxyUrl);
    }
    if (typeof window !== 'undefined' && window.__AGContextMeterLive?.port) {
      const live = window.__AGContextMeterLive;
      const routeMap = {
        status: '/modules-status',
        toggle: '/toggle-module',
        'test-proxy': '/test-proxy'
      };
      const route = routeMap[action];
      if (route) {
        const r = await fetch(`http://127.0.0.1:${live.port}${route}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-AG-Context-Token': live.token },
          body: JSON.stringify(payload)
        });
        return await r.json().catch(() => ({ ok: false, error: `HTTP ${r.status}` }));
      }
    }
    return { ok: false, error: '未能连接到本地服务：请完全退出并重启 Antigravity 客户端（或运行 ag-context-meter live）后重试' };
  }

  async function refreshModulesDisplay() {
    try {
      const res = await invokeModuleApi('status');
      if (!res || !res.ok || !res.data) {
        const errMsg = (res && res.error) ? res.error : '模块状态返回异常';
        if (chineseBadge) {
          chineseBadge.textContent = '⚠️ 读取失败';
          chineseBadge.className = 'key-pill pill-danger';
        }
        if (chineseStatusDesc) {
          chineseStatusDesc.textContent = `检测汉化状态失败: ${errMsg}`;
        }
        if (proxyBadge) {
          proxyBadge.textContent = '⚠️ 读取失败';
          proxyBadge.className = 'key-pill pill-danger';
        }
        if (proxyStatusDesc) {
          proxyStatusDesc.textContent = `检测代理设置失败: ${errMsg}`;
        }
        return;
      }
      const cfg = res.data;

      currentChineseEnabled = Boolean(cfg.modules?.chinese?.enabled);
      // 判定宿主界面是否已翻译：定向检查系统导航、活动栏、菜单及操作按钮等固有系统壳层（排除用户消息内容区域）
      const isDomTranslated = (() => {
        if (typeof window.__AGY_I18N_DATA__ !== 'undefined' || typeof window.__AGY_TRANSLATE_EL__ !== 'undefined') {
          return true;
        }
        try {
          const systemContainers = document.querySelectorAll(
            "div[role='navigation'], nav, header, [role='banner'], aside, [data-testid*='sidebar'], [data-testid*='navigation'], [class*='@container/titlebar'], .monaco-workbench, .activitybar"
          );
          const systemKeywords = ['新建对话', '新建会话', '新建', '设置', '账户', '项目', '关于', '帮助', '工作区', '管理', '自定义扩展', '资源管理器', '活动栏'];
          for (let i = 0; i < systemContainers.length; i++) {
            const container = systemContainers[i];
            if (container.closest && container.closest('.chat-session, .conversation-view, .monaco-list-row, .markdown, [data-testid*="chat"], [data-testid*="message"]')) {
              continue; // 严格排除用户聊天内容区
            }
            const labeledNodes = container.querySelectorAll ? container.querySelectorAll('button, a, [role="button"], [aria-label], [title], span') : [];
            for (let j = 0; j < Math.min(labeledNodes.length, 40); j++) {
              const node = labeledNodes[j];
              const label = (node.getAttribute && (node.getAttribute('aria-label') || node.getAttribute('title'))) || '';
              if (label && systemKeywords.some(kw => label.includes(kw))) return true;
              const text = (node.textContent || '').trim();
              if (text && systemKeywords.some(kw => text.includes(kw))) return true;
            }
            const txt = container.innerText || '';
            if (systemKeywords.some(kw => txt.includes(kw))) return true;
          }
          const nav = document.querySelector("div[role='navigation'], nav");
          if (nav && nav.innerText && systemKeywords.some(kw => nav.innerText.includes(kw))) {
            return true;
          }
        } catch {}
        return false;
      })();
      const disk = res.disk || {};

      if (chineseBadge) {
        if (!currentChineseEnabled) {
          if (isDomTranslated) {
            chineseBadge.textContent = '⏳ 需重启恢复英文';
            chineseBadge.className = 'key-pill pill-warn';
          } else {
            chineseBadge.textContent = disk.chinese ? '⚪ 已关闭 (就绪)' : '⚪ 未安装';
            chineseBadge.className = 'key-pill pill-muted';
          }
        } else if (isDomTranslated) {
          chineseBadge.textContent = '🟢 已翻译生效';
          chineseBadge.className = 'key-pill pill-ok';
        } else if (!disk.chinese) {
          chineseBadge.textContent = '⚠️ 待本地同步';
          chineseBadge.className = 'key-pill pill-danger';
        } else {
          chineseBadge.textContent = '⏳ 待重启客户端生效';
          chineseBadge.className = 'key-pill pill-warn';
        }
      }
      if (chineseStatusDesc) {
        if (!currentChineseEnabled) {
          if (isDomTranslated) {
            chineseStatusDesc.textContent = '汉化已关闭；当前界面仍保留着刚才的中文文本，请完全退出并重新打开 Antigravity 客户端以恢复官方原生英文界面。';
          } else {
            chineseStatusDesc.textContent = disk.chinese
              ? '客户端汉化已关闭（本地资源已就绪，开启上方开关并重启客户端即可生效）。'
              : '客户端汉化当前未开启，保持官方原生英文界面。';
          }
        } else if (isDomTranslated) {
          chineseStatusDesc.textContent = '汉化运行中：客户端左侧边栏与核心菜单已自动转为中文。';
        } else if (!disk.chinese) {
          chineseStatusDesc.textContent = '配置已开启，但本地尚未准备好汉化资源；请完全退出并重启 Antigravity 客户端（或运行 ag-context-meter live）完成自动同步后再试。';
        } else {
          chineseStatusDesc.textContent = '汉化资源已就绪且开关已开启；请完全退出并重新打开 Antigravity 客户端即可生效。';
        }
      }
      if (btnToggleChineseModule) {
        btnToggleChineseModule.textContent = currentChineseEnabled ? '关闭客户端汉化' : '开启客户端汉化';
      }

      currentProxyEnabled = Boolean(cfg.modules?.proxy?.enabled);
      if (proxyBadge) {
        if (currentProxyEnabled) {
          proxyBadge.textContent = '🟢 已启用';
          proxyBadge.className = 'key-pill pill-ok';
        } else {
          proxyBadge.textContent = '⚪ 未启用';
          proxyBadge.className = 'key-pill pill-muted';
        }
      }
      if (inputProxyUrl && cfg.modules?.proxy?.proxyUrl) {
        inputProxyUrl.value = cfg.modules.proxy.proxyUrl;
      }
      if (inputProxyBypass && cfg.modules?.proxy?.bypassList) {
        inputProxyBypass.value = cfg.modules.proxy.bypassList;
      }
      if (proxyStatusDesc) {
        if (currentProxyEnabled) {
          proxyStatusDesc.textContent = `已立即生效（当前地址: ${cfg.modules.proxy.proxyUrl || '未填写'}）。仅用于「>_ CLI」终端启动、检查套件更新与远程隧道；因当前采用零改包运行，Antigravity 客户端本体的对话联网仍跟随系统代理。`;
        } else {
          proxyStatusDesc.textContent = '未启用自定义代理。「>_ CLI」终端、检查更新与远程隧道将跟随系统网络设置；Antigravity 客户端本体的对话联网始终跟随系统代理。';
        }
      }
      if (btnToggleProxyModule) {
        btnToggleProxyModule.textContent = currentProxyEnabled ? '停用代理' : '启用代理';
      }
    } catch (err) {
      const errMsg = err?.message || String(err);
      if (chineseBadge) {
        chineseBadge.textContent = '⚠️ 读取异常';
        chineseBadge.className = 'key-pill pill-danger';
      }
      if (chineseStatusDesc) {
        chineseStatusDesc.textContent = `检测汉化状态异常: ${errMsg}`;
      }
      if (proxyBadge) {
        proxyBadge.textContent = '⚠️ 读取异常';
        proxyBadge.className = 'key-pill pill-danger';
      }
      if (proxyStatusDesc) {
        proxyStatusDesc.textContent = `检测代理设置异常: ${errMsg}`;
      }
    }
  }

  btnToggleChineseModule?.addEventListener('click', async () => {
    try {
      btnToggleChineseModule.disabled = true;
      btnToggleChineseModule.textContent = '正在处理…';
      const res = await invokeModuleApi('toggle', { name: 'chinese', enable: !currentChineseEnabled });
      if (!res || !res.ok) {
        alert(res?.error || '切换汉化模块失败');
      }
      await refreshModulesDisplay();
    } catch (e) {
      alert('切换汉化模块异常: ' + e.message);
    } finally {
      if (btnToggleChineseModule) {
        btnToggleChineseModule.disabled = false;
        btnToggleChineseModule.textContent = currentChineseEnabled ? '关闭客户端汉化' : '开启客户端汉化';
      }
    }
  });

  btnToggleProxyModule?.addEventListener('click', async () => {
    try {
      btnToggleProxyModule.disabled = true;
      btnToggleProxyModule.textContent = '正在处理…';
      const res = await invokeModuleApi('toggle', {
        name: 'proxy',
        enable: !currentProxyEnabled,
        opts: {
          proxyUrl: inputProxyUrl?.value?.trim(),
          bypassList: inputProxyBypass?.value?.trim()
        }
      });
      if (!res || !res.ok) {
        alert(res?.error || '切换代理模块失败');
      }
      await refreshModulesDisplay();
    } catch (e) {
      alert('切换代理模块异常: ' + e.message);
    } finally {
      if (btnToggleProxyModule) {
        btnToggleProxyModule.disabled = false;
        btnToggleProxyModule.textContent = currentProxyEnabled ? '停用代理' : '启用代理';
      }
    }
  });

  btnTestProxy?.addEventListener('click', async () => {
    try {
      btnTestProxy.disabled = true;
      btnTestProxy.textContent = '正在测试…';
      if (proxyTestResult) {
        proxyTestResult.style.display = 'block';
        proxyTestResult.textContent = '正在发起本地与网络连通性测试…';
      }
      const res = await invokeModuleApi('test-proxy', { proxyUrl: inputProxyUrl?.value?.trim() });
      if (proxyTestResult) {
        if (!res || !res.ok) {
          proxyTestResult.textContent = '❌ 测试失败: ' + (res?.error || '未知异常');
        } else {
          const d = res.data || {};
          proxyTestResult.textContent = '';
          const lines = [
            `配置格式: ${d.configValid ? '✅ 合法' : '❌ 无效'}`,
            `本地端口: ${d.proxyReachable ? '✅ 可连接' : '❌ 无法连接'}`,
            `公网连通: ${d.internetReachable ? '✅ 可访问' : '⚠️ 无法访问公网 (可能无境外连通)'}`,
            '作用范围: 仅用于 CLI 终端、检查更新与远程隧道（本体对话跟随系统代理）'
          ];
          lines.forEach((line) => {
            const row = document.createElement('div');
            row.textContent = line;
            proxyTestResult.appendChild(row);
          });
          if (d.error) {
            const errRow = document.createElement('div');
            errRow.style.color = 'var(--ag-text-danger,#f87171)';
            errRow.textContent = `⚠️ ${d.error}`;
            proxyTestResult.appendChild(errRow);
          }
        }
      }
    } catch (e) {
      if (proxyTestResult) proxyTestResult.textContent = '❌ 测试异常: ' + e.message;
    } finally {
      if (btnTestProxy) {
        btnTestProxy.disabled = false;
        btnTestProxy.textContent = '🔍 测试代理连接';
      }
    }
  });

  // 静默初始化检测各模块状态
  setTimeout(() => {
    void refreshModulesDisplay();
  }, 500);
  setTimeout(() => {
    if (currentChineseEnabled) {
      void refreshModulesDisplay();
    }
  }, 2000);

  // 二级抽屉 1（面板 B 内）: 指标与背景颜色自定义抽屉折叠展开
  const btnColors = el('btn-toggle-colors');
  const colorDrawerBody = el('color-drawer-body');
  const colorDrawerArrow = el('color-drawer-arrow');
  function toggleColorsDrawer(forceOpen) {
    if (!colorDrawerBody) return;
    const isHidden = colorDrawerBody.style.display === 'none' || !colorDrawerBody.style.display;
    const nextOpen = typeof forceOpen === 'boolean' ? forceOpen : isHidden;
    colorDrawerBody.style.display = nextOpen ? 'block' : 'none';
    if (colorDrawerArrow) colorDrawerArrow.textContent = nextOpen ? '▲ 收起设置' : '▼ 展开设置';
    btnColors?.setAttribute('aria-expanded', String(nextOpen));
    if (!nextOpen) {
      closeColorPicker();
    }
  }
  btnColors?.addEventListener('click', () => toggleColorsDrawer());

  // 二级抽屉 2（面板 B 内）: 底层技术抽屉折叠展开
  const btnDetails = el('btn-toggle-details');
  const drawerBody = el('drawer-body');
  const drawerArrow = el('drawer-arrow');
  btnDetails?.addEventListener('click', () => {
    if (!drawerBody) return;
    const isHidden = drawerBody.style.display === 'none' || !drawerBody.style.display;
    drawerBody.style.display = isHidden ? 'block' : 'none';
    if (drawerArrow) drawerArrow.textContent = isHidden ? '▲ 点击收起明细' : '▼ 点击展开明细';
    btnDetails.setAttribute('aria-expanded', String(isHidden));
  });

  // 二级抽屉 3（面板 A 内就近设置）: 热力图色阶与面板外观自定义抽屉折叠展开
  const btnTokenColors = el('btn-toggle-token-colors');
  const tokenColorDrawerBody = el('token-color-drawer-body');
  const tokenColorDrawerArrow = el('token-color-drawer-arrow');
  function toggleTokenColorsDrawer(forceOpen) {
    if (!tokenColorDrawerBody) return;
    const curHidden = tokenColorDrawerBody.style.display === 'none' || !tokenColorDrawerBody.style.display;
    const nextOpen = typeof forceOpen === 'boolean' ? forceOpen : curHidden;
    tokenColorDrawerBody.style.display = nextOpen ? 'block' : 'none';
    tokenColorDrawerBody.classList?.toggle?.('is-expanded', nextOpen);
    if (tokenColorDrawerArrow) tokenColorDrawerArrow.textContent = nextOpen ? '▲ 收起设置' : '▼ 展开设置';
    btnTokenColors?.setAttribute('aria-expanded', String(nextOpen));
    if (!nextOpen) {
      closeColorPicker(false);
    }
  }
  btnTokenColors?.addEventListener('click', () => toggleTokenColorsDrawer());
  el('heat-legend-scale')?.addEventListener('click', () => {
    if (typeof isRealShadowDomTree === 'function' && isRealShadowDomTree() && typeof openSuiteSettings === 'function') {
      openSuiteSettings('appearance');
    } else {
      toggleTokenColorsDrawer(true);
    }
  });

  // 热力图视图切换（每天 / 每周 / 累计总量）

  // 费用估算范围（默认本期：自然月）与估值模式（默认参考模型折算，首屏展示真实用量价值）
  let activeCostScope = 'period'; // 'period' | 'all'
  let costModelMode = 'ref'; // 'ref' | 'hybrid' | 'identified'
  let activeRefMode = 'all'; // 兼容旧接口 'all' | 'hybrid'

  function switchCostScope(scope) {
    activeCostScope = scope;
    setPillActive(el('cost-btn-scope-period'), scope === 'period');
    setPillActive(el('cost-btn-scope-all'), scope === 'all');
    renderActiveCostEstimateView();
  }
  el('cost-btn-scope-period')?.addEventListener('click', () => switchCostScope('period'));
  el('cost-btn-scope-all')?.addEventListener('click', () => switchCostScope('all'));

  function switchCostModelMode(mode) {
    costModelMode = mode;
    setPillActive(el('cost-btn-mode-ref'), mode === 'ref');
    setPillActive(el('cost-btn-mode-hybrid'), mode === 'hybrid');
    setPillActive(el('cost-btn-mode-identified'), mode === 'identified');
    renderActiveCostEstimateView();
  }
  el('cost-btn-mode-ref')?.addEventListener('click', () => switchCostModelMode('ref'));
  el('cost-btn-mode-hybrid')?.addEventListener('click', () => switchCostModelMode('hybrid'));
  el('cost-btn-mode-identified')?.addEventListener('click', () => switchCostModelMode('identified'));

  function toggleRefCostDrawer(forceOpen) {
    const body = el('ref-cost-drawer-body');
    const btn = el('btn-toggle-ref-cost-drawer');
    if (!body) return;
    const curHidden = body.style.display === 'none' || !body.style.display;
    const next = typeof forceOpen === 'boolean' ? forceOpen : curHidden;
    body.style.display = next ? 'block' : 'none';
    if (btn) btn.textContent = next ? '收起详情 ▲' : '展开详情 ▼';
  }
  el('btn-toggle-ref-cost-drawer')?.addEventListener('click', () => toggleRefCostDrawer());

  function switchRefMode(mode) {
    activeRefMode = mode;
    costModelMode = mode === 'hybrid' ? 'hybrid' : 'ref';
    setPillActive(el('btn-ref-mode-all'), mode === 'all');
    setPillActive(el('btn-ref-mode-hybrid'), mode === 'hybrid');
    renderActiveCostEstimateView();
  }
  el('btn-ref-mode-all')?.addEventListener('click', () => switchRefMode('all'));
  el('btn-ref-mode-hybrid')?.addEventListener('click', () => switchRefMode('hybrid'));

  function renderActiveCostEstimateView() {
    const isPeriod = activeCostScope === 'period';
    const titleEl = el('cost-card-title');
    const periodTag = el('cost-period-tag');
    const grandVal = el('cost-grand-val');
    const grandSub = el('cost-grand-sub');
    const covPill = el('cost-coverage-pill');
    const subSpendVal = el('cost-sub-spend-val');
    const subSpendLbl = el('cost-sub-spend-lbl');
    const subNote = el('cost-sub-compare-note');
    const usageSummary = el('cost-usage-summary');
    const diffSummary = el('cost-diff-summary');
    const breakdown = el('cost-breakdown-info');

    // 分类卡片 DOM
    const inVal = el('ref-cost-input-val');
    const inTok = el('ref-cost-input-tok');
    const caVal = el('ref-cost-cache-val');
    const caTok = el('ref-cost-cache-tok');
    const outVal = el('ref-cost-output-val');
    const outTok = el('ref-cost-output-tok');

    if (titleEl) titleEl.textContent = isPeriod ? '💰 本期 API 参考金额' : '💰 全量 API 参考金额';
    if (periodTag) {
      const pKey = ANTIGRAVITY_TOKEN_DATA.currentPeriod?.label || '本月自然月';
      periodTag.textContent = isPeriod ? pKey : '全历史累计';
    }

    // 1. 提取当前范围真实用量与折算数据
    const curIn = isPeriod
      ? Number(ANTIGRAVITY_TOKEN_DATA.summary?.currentMonthInput || 0)
      : Number(ANTIGRAVITY_TOKEN_DATA.summary?.totalInputTokens || 0);
    const curCa = isPeriod
      ? Number(ANTIGRAVITY_TOKEN_DATA.summary?.currentMonthCache || 0)
      : Number(ANTIGRAVITY_TOKEN_DATA.summary?.totalCacheTokens || 0);
    const curOut = isPeriod
      ? Number(ANTIGRAVITY_TOKEN_DATA.summary?.currentMonthOutput || 0)
      : Number(ANTIGRAVITY_TOKEN_DATA.summary?.totalOutputTokens || 0);
    const curTotal = isPeriod
      ? Number(ANTIGRAVITY_TOKEN_DATA.summary?.monthTokens || (curIn + curCa + curOut))
      : Number(ANTIGRAVITY_TOKEN_DATA.summary?.grandTotalTokens || (curIn + curCa + curOut));

    const refAll = ANTIGRAVITY_TOKEN_DATA.referenceCost?.all || {};
    const refMonth = ANTIGRAVITY_TOKEN_DATA.referenceCost?.currentMonth || {};
    const refHybridAll = ANTIGRAVITY_TOKEN_DATA.referenceCost?.hybrid || {};
    const refHybridMonth = ANTIGRAVITY_TOKEN_DATA.referenceCost?.currentMonthHybrid || refHybridAll;

    const curRef = isPeriod ? refMonth : refAll;
    const curHybrid = isPeriod ? refHybridMonth : refHybridAll;

    const ceSourceMap = ANTIGRAVITY_TOKEN_DATA.costEstimateBySource || {};
    const ceAll = ceSourceMap[activeTokenSource] || ceSourceMap.all || ANTIGRAVITY_TOKEN_DATA.costEstimate || {};
    const cePeriod = ANTIGRAVITY_TOKEN_DATA.costEstimateCurrentMonth || ceAll;
    const curIdentified = isPeriod ? cePeriod : ceAll;

    let apiCost = 0;
    let pillText = '100% 折算覆盖';
    let pillClass = 'key-pill pill-good';

    // 2. 估值模式计算
    let effectiveRef = curRef;
    if ((effectiveRef.totalCostUSD === undefined || effectiveRef.totalCostUSD === null) && curTotal > 0) {
      const core = typeof __AGContextMeterCore !== 'undefined' ? __AGContextMeterCore : null;
      if (core && core.calculateReferenceModelCost) {
        effectiveRef = core.calculateReferenceModelCost({
          inputTokens: curIn,
          outputTokens: curOut,
          cacheTokens: curCa,
          totalTokens: curTotal
        }, 'gemini-3.8-flash', { pricingDate: '2026-11-09', mode: 'all' });
      }
    }

    const rateIn = Number(effectiveRef.matchedTier?.inputPerMillion ?? 0.75);
    const rateCa = Number(effectiveRef.matchedTier?.cacheReadPerMillion ?? 0.075);
    const rateOut = Number(effectiveRef.matchedTier?.outputPerMillion ?? 3.75);

    // 更新小摘要来源与时间描述行及非实付常驻标识
    const scopeDescEl = el('cost-scope-desc');
    if (scopeDescEl) {
      const srcName = activeTokenSource === 'desktop' ? '桌面端' : activeTokenSource === 'cli' ? 'CLI' : '全部来源';
      const pLabel = isPeriod ? (ANTIGRAVITY_TOKEN_DATA.currentPeriod?.label || '本月自然月') : '全历史累计';
      scopeDescEl.textContent = `${srcName} · ${pLabel}`;
    }
    const nonPaidBadge = el('cost-non-paid-badge');
    if (nonPaidBadge) nonPaidBadge.textContent = 'API折算 · 非实付';

    if (costModelMode === 'ref') {
      apiCost = Number(effectiveRef.totalCostUSD || 0);
      if (grandVal) {
        if (apiCost > 0) {
          grandVal.textContent = `约 $${apiCost.toFixed(2)}`;
          grandVal.title = `参考费率折算值：$${apiCost.toFixed(4)}`;
        } else if (curTotal > 0 && curIn === 0 && curCa === 0 && curOut === 0) {
          grandVal.textContent = '数据未就绪';
          grandVal.title = '缺少有效分类统计数据';
        } else {
          grandVal.textContent = '$0.00';
          grandVal.title = '当前范围内暂无记录';
        }
      }
      if (grandSub) {
        grandSub.textContent = `统一按 ${effectiveRef.modelDisplayName || 'Gemini 3.8 Flash'} 估算 (输入 $${rateIn.toFixed(2)} / 缓存 $${rateCa.toFixed(3)} / 输出 $${rateOut.toFixed(2)} 每百万 Token)`;
      }
      pillText = '参考模型估算';
      pillClass = 'key-pill pill-muted';

      if (inVal) inVal.textContent = `$${Number(effectiveRef.inputCostUSD || (curIn * rateIn / 1e6)).toFixed(2)}`;
      if (inTok) inTok.textContent = `${fmtYi(curIn)} tok`;
      if (caVal) caVal.textContent = `$${Number(effectiveRef.cacheCostUSD || (curCa * rateCa / 1e6)).toFixed(2)}`;
      if (caTok) caTok.textContent = `${fmtYi(curCa)} tok (优惠)`;
      if (outVal) outVal.textContent = `$${Number(effectiveRef.outputCostUSD || (curOut * rateOut / 1e6)).toFixed(2)}`;
      if (outTok) outTok.textContent = `${fmtYi(curOut)} tok`;
    } else if (costModelMode === 'hybrid') {
      const h = curHybrid.hybrid || {};
      apiCost = Number(h.combinedTotalUSD || effectiveRef.totalCostUSD || 0);
      if (grandVal) {
        grandVal.textContent = `约 $${apiCost.toFixed(2)}`;
        grandVal.title = `混合模式：已识别 $${h.knownCostUSD || 0} + 未知折算 $${h.unpricedResidualCostUSD || 0}`;
      }
      if (grandSub) {
        grandSub.textContent = `混合模式：已识别 $${Number(h.knownCostUSD || 0).toFixed(2)} + 未知折算 $${Number(h.unpricedResidualCostUSD || 0).toFixed(2)}`;
      }
      pillText = '混合模式折算';
      pillClass = 'key-pill pill-muted';

      const rb = h.residualTokensBreakdown || {};
      if (inVal) inVal.textContent = `$${Number(rb.inputCostUSD || (Number(rb.input || 0) * rateIn / 1e6)).toFixed(2)}`;
      if (inTok) inTok.textContent = `剩余 ${fmtYi(rb.input || 0)} tok`;
      if (caVal) caVal.textContent = `$${Number(rb.cacheCostUSD || (Number(rb.cache || 0) * rateCa / 1e6)).toFixed(2)}`;
      if (caTok) caTok.textContent = `剩余 ${fmtYi(rb.cache || 0)} tok`;
      if (outVal) outVal.textContent = `$${Number(rb.outputCostUSD || (Number(rb.output || 0) * rateOut / 1e6)).toFixed(2)}`;
      if (outTok) outTok.textContent = `剩余 ${fmtYi(rb.output || 0)} tok`;
    } else {
      // 仅已识别真实模型
      const pricedCount = Number(curIdentified.pricedRequestsCount || 0);
      const unpricedCount = Number(curIdentified.unpricedRequestsCount || 0);
      const totalCount = pricedCount + unpricedCount;
      apiCost = Number(curIdentified.pricedCostUSD || 0);

      if (grandVal) {
        if (totalCount === 0) {
          grandVal.textContent = '暂无记录';
        } else if (pricedCount === 0) {
          grandVal.textContent = '暂无法估值';
          grandVal.title = '当前范围内已扫描请求均缺少模型信息或费率未收录，未记为 $0';
        } else if (apiCost < 0.01 && apiCost > 0) {
          grandVal.textContent = '<$0.01';
          grandVal.title = `已识别模型价值：$${apiCost.toFixed(6)}`;
        } else {
          grandVal.textContent = `$${apiCost.toFixed(2)}`;
          grandVal.title = `已识别模型价值：$${apiCost.toFixed(4)}`;
        }
      }
      if (grandSub) {
        grandSub.textContent = pricedCount > 0
          ? `仅计入 ${pricedCount} 条已知真实模型调用`
          : '当前范围内请求缺少模型型号（未按 $0 计入）';
      }
      if (pricedCount === 0) {
        pillText = '0% 计价覆盖';
        pillClass = 'key-pill pill-warn';
      } else {
        const pct = curIdentified.coveragePercent != null ? curIdentified.coveragePercent : 0;
        pillText = `${pct}% 计价覆盖`;
        pillClass = `key-pill ${pct >= 100 ? 'pill-good' : 'pill-warn'}`;
      }

      if (inVal) inVal.textContent = `$${((curIdentified.byCategory?.inputTokens || 0) * rateIn / 1e6).toFixed(2)}`;
      if (inTok) inTok.textContent = `${fmtYi(curIdentified.byCategory?.inputTokens || 0)} tok`;
      if (caVal) caVal.textContent = `$${((curIdentified.byCategory?.cacheTokens || 0) * rateCa / 1e6).toFixed(2)}`;
      if (caTok) caTok.textContent = `${fmtYi(curIdentified.byCategory?.cacheTokens || 0)} tok`;
      if (outVal) outVal.textContent = `$${((curIdentified.byCategory?.outputTokens || 0) * rateOut / 1e6).toFixed(2)}`;
      if (outTok) outTok.textContent = `${fmtYi(curIdentified.byCategory?.outputTokens || 0)} tok`;
    }

    if (covPill) {
      covPill.textContent = pillText;
      covPill.className = pillClass;
      covPill.setAttribute?.('class', pillClass);
    }

    // 3. 用户实际支出渲染（首屏并列右栏）
    const ps = ANTIGRAVITY_TOKEN_DATA.planStatus || {};
    const curSymbol = ps.currencySymbol || '$';
    if (subSpendLbl) subSpendLbl.textContent = '本人同期实际支出';

    if (subSpendVal && subNote) {
      if (ps.actualPricePaid === 0 || ps.isZeroExtraCost) {
        subSpendVal.textContent = `${curSymbol}0`;
        subNote.textContent = `${ps.acquisitionSourceName || '免费活动'} · 用户确认 · 免费权益使用中${isPeriod ? '' : ' · 全量累计不直接对比单月支出'}`;
      } else if (ps.actualPricePaid !== null && ps.actualPricePaid !== undefined) {
        subSpendVal.textContent = `${curSymbol}${Number(ps.actualPricePaid).toFixed(2)}`;
        subNote.textContent = `${ps.acquisitionSourceName || '订阅支出'} · 实付 (${ps.billingCycle || '月付'})${ps.isExpired ? ' · ⚠️ 权益已到期' : ''}${isPeriod ? '' : ' · 全量累计不直接对比单月支出'}`;
      } else if (ps.officialPriceMonthly !== null && ps.officialPriceMonthly !== undefined) {
        subSpendVal.textContent = '实付未知';
        subNote.textContent = `公开参考价 $${ps.officialPriceMonthly}/月（实付未确认）${isPeriod ? '' : ' · 全量累计不直接对比单月支出'}`;
      } else {
        subSpendVal.textContent = '未知';
        subNote.textContent = '未获取到套餐与实付数据';
      }
    }

    const subLine = el('cost-sub-line');
    if (subLine) {
      if (ps.actualPricePaid === 0 || ps.isZeroExtraCost) {
        subLine.textContent = `订阅额外实付：${curSymbol}0 (${ps.acquisitionSourceName || '免费活动'} · 用户确认)`;
      } else if (ps.actualPricePaid !== null && ps.actualPricePaid !== undefined) {
        const cnyPart = (ps.currency !== 'CNY' && ps.cnyFormatted) ? ` (${ps.cnyFormatted})` : '';
        subLine.textContent = `订阅实付：${curSymbol}${Number(ps.actualPricePaid).toFixed(2)}${cnyPart} (${ps.billingCycle || '月付'}${ps.isExpired ? ' · ⚠️ 权益已到期' : ''})`;
      } else {
        subLine.textContent = '订阅实付：未填写';
      }
    }

    // 4. 用量与参考差额指标条（注明累计处理 Token，含缓存读取）
    if (usageSummary) {
      usageSummary.textContent = `累计处理 Token: ${fmtYi(curTotal)} (含 ${fmtYi(curCa)} 缓存读取)`;
    }
    if (diffSummary) {
      if (!isPeriod) {
        diffSummary.textContent = '全量累计不直接与单月费用做差额比较 · 避免跨月虚高';
      } else if (ps.actualPricePaid === 0 || ps.isZeroExtraCost) {
        diffSummary.textContent = `与此 API 方案参考差额 约 +$${apiCost.toFixed(2)} (免费权益使用中 · 不计算无限倍数)`;
      } else if (ps.actualPricePaid !== null && ps.currency === 'USD') {
        const diff = apiCost - Number(ps.actualPricePaid);
        diffSummary.textContent = `与此 API 方案参考差额 ${diff >= 0 ? '+' : ''}$${diff.toFixed(2)} (API折算 - 实际支出 · 仅供参考比较)`;
      } else {
        diffSummary.textContent = '跨币种或实付未知 · 并列展示不计算差额';
      }
    }

    // 5. 详细未计价原因说明
    if (breakdown) {
      const modelKeys = Object.keys(curIdentified.byModel || {});
      const modelDetails = modelKeys.map(k => `${k}: $${curIdentified.byModel[k].costUSD} (${fmt(curIdentified.byModel[k].tokens)} tok)`).join('； ');
      const unpricedReasons = curIdentified.unpricedReasons || {};
      const reasonParts = [];
      if (unpricedReasons.missingModel) reasonParts.push(`${unpricedReasons.missingModel} 条日志缺少模型型号`);
      if (unpricedReasons.unsupportedModel) reasonParts.push(`${unpricedReasons.unsupportedModel} 条模型未收录公开费率`);
      if (unpricedReasons.missingUsage) reasonParts.push(`${unpricedReasons.missingUsage} 条缺少用量数据`);
      const unpricedTokensStr = curIdentified.unpricedTokens > 0 ? `，涉及约 ${fmtYi(curIdentified.unpricedTokens)} 未估值 Token` : '';
      const unpricedNote = reasonParts.length ? `；未识别部分：${reasonParts.join('，')}${unpricedTokensStr}（已按所选参考模型价表折算）` : '';
      breakdown.textContent = `已识别真实模型明细：${modelDetails || '暂无已匹配真实模型'}${unpricedNote}。`;
    }

    // 6. 兼容性辅助隐藏层同步
    const refGrand = el('ref-cost-grand-val');
    if (refGrand) refGrand.textContent = `约 $${Number(curRef.totalCostUSD || 0).toFixed(2)}`;
  }

  const heatPop = el('heat-pop');
  const heatPopDate = el('heat-pop-date');
  const heatPopVal = el('heat-pop-val');
  const heatPopDet = el('heat-pop-det');

  function hidePopover() {
    if (heatPop) heatPop.style.opacity = '0';
  }

  function updateHeatTabThumb() {
    const thumb = el('heat-tab-thumb');
    const tabsBar = el('heat-tabs-bar');
    const activeBtn = el(`h-tab-${activeHeatView}`);
    if (!thumb || !tabsBar || !activeBtn) return;

    const offsetLeft = activeBtn.offsetLeft || 0;
    const offsetWidth = activeBtn.offsetWidth || 0;
    thumb.style.transform = `translateX(${offsetLeft}px)`;
    thumb.style.width = `${offsetWidth}px`;

    const thumbColor = typeof getEffectiveSlotColor === 'function' ? getEffectiveSlotColor('tokenAccent') : (customColors.tokenAccent || '#a78bfa');
    thumb.style.setProperty('--ag-tab-thumb-bg', thumbColor);
  }

  function renderActiveHeatView(forceRebuild = false) {
    if (activeHeatView === 'weekly') {
      renderHeatmapWeekly();
    } else if (activeHeatView === 'monthly') {
      renderHeatmapMonthly();
    } else if (activeHeatView === 'yearly') {
      renderHeatmapYearly();
    } else if (activeHeatView === 'cum') {
      renderHeatmapCum();
    } else {
      renderHeatmapGrid(forceRebuild);
    }
    computeTimelineWindow();
    updateHeatTabThumb();
  }

  function switchHeatView(view, save = true) {
    if (!['daily', 'weekly', 'monthly', 'yearly', 'cum'].includes(view)) view = 'daily';
    activeHeatView = view;

    const views = ['daily', 'weekly', 'monthly', 'yearly', 'cum'];
    views.forEach(v => {
      const tabBtn = el(`h-tab-${v}`);
      const box = el(`h-${v}-box`);
      const isActive = (v === view);
      if (tabBtn) {
        if (tabBtn.classList) {
          if (isActive) tabBtn.classList.add('active');
          else tabBtn.classList.remove('active');
        } else {
          const cls = (tabBtn.className || '').split(/\s+/).filter(c => c && c !== 'active');
          if (isActive) cls.push('active');
          tabBtn.className = cls.join(' ');
        }
        tabBtn.setAttribute('aria-selected', isActive ? 'true' : 'false');
        tabBtn.setAttribute('tabindex', isActive ? '0' : '-1');
      }
      if (box) {
        if (isActive) {
          box.style.display = (v === 'weekly' || v === 'monthly' || v === 'yearly') ? 'flex' : 'block';
        } else {
          box.style.display = 'none';
        }
      }
    });

    hidePopover();
    renderActiveHeatView(true);
    updateHeatTabThumb();

    if (save && typeof window !== 'undefined' && typeof window.contextMeterAPI?.saveSettings === 'function') {
      window.contextMeterAPI.saveSettings({ savedHeatView: view });
    }
  }

  ['daily', 'weekly', 'monthly', 'yearly', 'cum'].forEach(v => {
    el(`h-tab-${v}`)?.addEventListener('click', () => switchHeatView(v));
  });

  const tabsBarEl = el('heat-tabs-bar');
  tabsBarEl?.addEventListener('keydown', e => {
    const views = ['daily', 'weekly', 'monthly', 'yearly', 'cum'];
    const curIdx = views.indexOf(activeHeatView);
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      const nextIdx = (curIdx + 1) % views.length;
      switchHeatView(views[nextIdx]);
      el(`h-tab-${views[nextIdx]}`)?.focus();
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      const prevIdx = (curIdx - 1 + views.length) % views.length;
      switchHeatView(views[prevIdx]);
      el(`h-tab-${views[prevIdx]}`)?.focus();
    }
  });

  // 初始化默认热力图视图状态与药丸滑块
  switchHeatView('daily', false);

  el('h-page-prev')?.addEventListener('click', () => {
    if (activeHeatView === 'monthly') {
      heatMonthOffset -= 1;
    } else if (activeHeatView === 'yearly') {
      heatYearOffset -= 1;
    } else {
      heatPageOffset -= 1;
    }
    renderActiveHeatView(true);
  });
  el('h-page-next')?.addEventListener('click', () => {
    if (activeHeatView === 'monthly') {
      if (heatMonthOffset < 0) heatMonthOffset += 1;
    } else if (activeHeatView === 'yearly') {
      if (heatYearOffset < 0) heatYearOffset += 1;
    } else {
      if (heatPageOffset < 0) heatPageOffset += 1;
    }
    renderActiveHeatView(true);
  });

  el('refresh').addEventListener('click', () => { if (state.route && !state.scanBusy) void scan(state.generation, state.route, true); });
  const outside = e => {
    const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
    const pop = el('color-picker-popover');
    if (!path.includes(host)) {
      closeColorPicker(true);
      toggle(false);
      hideContextTooltip();
      const om = el('overflow-menu');
      if (om) om.hidden = true;
      syncHostStackingElevation(false);
      return;
    }
    const isClosingNow = pop?.classList ? pop.classList.contains('is-closing') : pop?.getAttribute('data-closing') === 'true';
    if (pop && !pop.hidden && !isClosingNow) {
      const isInsidePicker = path.includes(pop);
      const isSwatchBtn = path.some(n => n?.classList?.contains?.('color-swatch-btn') || n?.classList?.contains?.('heat-leg-swatch') || n?.id?.startsWith?.('swatch-') || n?.id?.startsWith?.('heat-leg-'));
      if (!isInsidePicker && !isSwatchBtn) {
        closeColorPicker();
      }
    }
  };
  const escape = e => {
    if (e.key === 'Escape') {
      const pop = el('color-picker-popover');
      const isEscClosing = pop?.classList ? pop.classList.contains('is-closing') : pop?.getAttribute('data-closing') === 'true';
      if (pop && !pop.hidden && !isEscClosing) {
        const returnFocus = activePickerAnchor;
        closeColorPicker();
        returnFocus?.focus?.();
        return;
      }
      const tokenDrawer = el('token-color-drawer-body');
      if (tokenDrawer && tokenDrawer.style.display !== 'none') {
        toggleTokenColorsDrawer(false);
        btnTokenColors?.focus?.();
        return;
      }
      const colorDrawer = el('color-drawer-body');
      if (colorDrawer && colorDrawer.style.display !== 'none') {
        toggleColorsDrawer(false);
        btnColors?.focus?.();
        return;
      }
      toggle(false);
      hideContextTooltip();
      const om = el('overflow-menu');
      if (om) om.hidden = true;
      syncHostStackingElevation(false);
      el('badge')?.focus?.();
    }
  };
  document.addEventListener('click', outside);
  document.addEventListener('keydown', escape);

  // =========================================================================
  // 模块 4: 数据渲染、完整本地 Token 历史读取与首次使用日起算时间轴
  // =========================================================================
  function renderFiles(session) {
    const parent = el('files'); parent.replaceChildren();
    if (!session) { const item = document.createElement('p'); item.textContent = '正在读取全量会话附件引用…'; parent.appendChild(item); return; }
    if (!session.attachments.length) { const item = document.createElement('p'); item.textContent = '归档中没有上传附件引用。'; parent.appendChild(item); return; }
    for (const file of session.attachments) {
      const item = document.createElement('div'); item.className = 'file';
      const name = document.createElement('div'); name.className = 'file-name'; name.textContent = `${file.name} ${file.references > 1 ? `（引用 ${file.references} 次）` : ''}`;
      const detail = document.createElement('div'); detail.className = 'file-detail';
      const sizeInfo = file.width && file.height
        ? `${file.width}×${file.height} 像素`
        : (typeof file.chars === 'number' && file.chars > 0 ? `${fmt(file.chars)} 字符` : '');
      const tokenInfo = range(file) ? `${range(file)} token` : '内容 token 未知';
      detail.textContent = `${file.source === 'assistant' ? '模型输出附件 · ' : ''}${tokenInfo}${sizeInfo ? ` · ${sizeInfo}` : ''}${file.sheets != null ? ` · ${file.sheets} 个工作表，${fmt(file.cells)} 个单元格` : ''}${file.hiddenSheets ? `（含 ${file.hiddenSheets} 个隐藏表）` : ''}`;
      item.appendChild(name); item.appendChild(detail);
      if (file.unknownParts?.length) { const unknown = document.createElement('div'); unknown.className = 'file-unknown'; unknown.textContent = '未计全：' + file.unknownParts.join('；'); item.appendChild(unknown); }
      parent.appendChild(item);
    }
  }

  function setHoverExtra(text) {
    const extra = el('hover-extra');
    if (extra && extra.textContent !== text) {
      extra.textContent = text;
    }
  }

  function fmtYi(n) {
    if (!n || n <= 0) return '0';
    if (n >= 1e9) return `${parseFloat((n / 1e9).toFixed(2))}B`;
    if (n >= 1e6) return `${parseFloat((n / 1e6).toFixed(2))}M`;
    if (n >= 1e3) return `${parseFloat((n / 1e3).toFixed(1))}K`;
    return n.toLocaleString('en-US');
  }

  function getLvl(t) {
    if (!t || t <= 0) return 0;
    if (t < 3e6) return 1;
    if (t < 15e6) return 2;
    if (t < 60e6) return 3;
    return 4;
  }

  function parseLocalYmd(ymd) {
    if (!ymd || typeof ymd !== 'string') return null;
    const m = ymd.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return null;
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  }

  function formatLocalYmd(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function formatDotYmd(d) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}.${m}.${day}`;
  }

  function formatZhYmd(ymd) {
    const d = parseLocalYmd(ymd);
    if (!d) return ymd || '—';
    return `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
  }

  function addDays(baseDate, deltaDays) {
    const d = new Date(baseDate.getFullYear(), baseDate.getMonth(), baseDate.getDate());
    d.setDate(d.getDate() + deltaDays);
    return d;
  }

  function getFirstUseDateStr() {
    const map = ANTIGRAVITY_TOKEN_DATA.dailyMap || {};
    const keys = Object.keys(map).filter(k => /^\d{4}-\d{2}-\d{2}$/.test(k) && (map[k]?.total > 0)).sort();
    const declared = ANTIGRAVITY_TOKEN_DATA.firstUseDate;
    if (declared && /^\d{4}-\d{2}-\d{2}$/.test(declared)) {
      if (keys.length && keys[0] < declared) return keys[0];
      return declared;
    }
    if (keys.length) return keys[0];
    return formatLocalYmd(new Date());
  }

  // 计算从「实际首次使用日」起算的 12 个月（52 周 = 364 天）展示窗口，绝不展示首次使用日之前的日期
  function computeTimelineWindow() {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const firstStr = getFirstUseDateStr();
    const firstDate = parseLocalYmd(firstStr) || today;
    const totalDays = 52 * 7; // 364 天（12 个月 / 52 周）
    const elapsedDays = Math.max(0, Math.floor((today.getTime() - firstDate.getTime()) / 86400000)) + 1;

    let winStart;
    let winEnd;
    let canPrev = false;
    let canNext = false;

    if (elapsedDays <= totalDays) {
      // 使用未满一年：起点固定为实际首次使用日，向后铺满 12 个月（前置空白为 0）
      heatPageOffset = 0;
      winStart = new Date(firstDate.getFullYear(), firstDate.getMonth(), firstDate.getDate());
      winEnd = addDays(winStart, totalDays - 1);
    } else {
      // 使用满一年后：默认窗口滚动为「以今天结尾的最近 12 个月」，且起点永不早于首次使用日；支持 ‹ / › 翻页回看更早归档
      const latestStart = addDays(today, -(totalDays - 1));
      const stepDays = 26 * 7; // 每次翻页半年度（26 周）
      let candidateStart = addDays(latestStart, heatPageOffset * stepDays);
      if (candidateStart.getTime() <= firstDate.getTime()) {
        candidateStart = new Date(firstDate.getFullYear(), firstDate.getMonth(), firstDate.getDate());
        const maxBackSteps = -Math.ceil((latestStart.getTime() - firstDate.getTime()) / (stepDays * 86400000));
        if (heatPageOffset < maxBackSteps) heatPageOffset = maxBackSteps;
      }
      winStart = candidateStart;
      winEnd = addDays(winStart, totalDays - 1);
      canPrev = winStart.getTime() > firstDate.getTime();
      canNext = heatPageOffset < 0;
    }

    const firstBadge = el('first-use-badge');
    if (firstBadge) firstBadge.textContent = `首次使用：${formatZhYmd(firstStr)}`;
    const rangeEl = el('h-win-range');
    const prevBtn = el('h-page-prev');
    const nextBtn = el('h-page-next');

    if (activeHeatView === 'monthly') {
      const targetMonthDate = new Date(today.getFullYear(), today.getMonth() + heatMonthOffset, 1);
      const targetY = targetMonthDate.getFullYear();
      const targetM = targetMonthDate.getMonth();
      const firstY = firstDate.getFullYear();
      const firstM = firstDate.getMonth();
      const targetMonthKey = targetY * 12 + targetM;
      const firstMonthKey = firstY * 12 + firstM;
      canPrev = targetMonthKey > firstMonthKey;
      canNext = heatMonthOffset < 0;
      if (rangeEl) rangeEl.textContent = `${targetY}年${targetM + 1}月`;
    } else if (activeHeatView === 'yearly') {
      const thisY = today.getFullYear();
      const targetY = thisY + heatYearOffset;
      const firstY = firstDate.getFullYear();
      canPrev = targetY > firstY;
      canNext = heatYearOffset < 0;
      if (rangeEl) {
        rangeEl.textContent = (targetY === thisY) ? `${targetY}年（1月1日–今天）` : `${targetY}年`;
      }
    } else {
      if (rangeEl) rangeEl.textContent = `${formatDotYmd(winStart)} – ${formatDotYmd(winEnd)}`;
    }

    if (prevBtn) prevBtn.disabled = !canPrev;
    if (nextBtn) nextBtn.disabled = !canNext;

    return { firstStr, firstDate, today, winStart, winEnd, totalDays, canPrev, canNext };
  }

  function applyTokenHistoryPayload(payload) {
    if (!payload || typeof payload !== 'object') return false;
    if (payload.loading) {
      if (Number(ANTIGRAVITY_TOKEN_DATA.summary?.grandTotalTokens) > 0) return false;
    }

    const hasExistingData = Number(ANTIGRAVITY_TOKEN_DATA.summary?.grandTotalTokens) > 0;
    const incomingKeys = Object.keys(payload.dailyMap || {});
    const incomingTotal = Number(payload.summary?.grandTotalTokens) || incomingKeys.reduce((acc, k) => acc + (Number(payload.dailyMap[k]?.total) || 0), 0);
    const hasIncomingRefCost = Boolean(payload.referenceCost?.currentMonth?.totalCostUSD || payload.referenceCost?.all?.totalCostUSD);
    const hasIncomingPayloadContent = incomingKeys.length > 0 || incomingTotal > 0 || hasIncomingRefCost || Boolean(payload.projectUsage?.projects?.length);
    if (hasExistingData && !hasIncomingPayloadContent && !payload.isAccountSwitched && !payload.forceReset) {
      return false;
    }

    ANTIGRAVITY_TOKEN_DATA.rawPayload = payload;
    if (payload.revision) ANTIGRAVITY_TOKEN_DATA.revision = String(payload.revision);
    if (payload.accountKey !== undefined) {
      ANTIGRAVITY_TOKEN_DATA.accountKey = payload.accountKey ? String(payload.accountKey) : '';
    }

    const core = typeof __AGContextMeterCore !== 'undefined' ? __AGContextMeterCore : null;
    const todayStr = formatLocalYmd(new Date());
    const normalized = core && typeof core.normalizeTokenHistoryPayload === 'function'
      ? core.normalizeTokenHistoryPayload(payload, { source: activeTokenSource, todayStr })
      : null;

    if (normalized) {
      ANTIGRAVITY_TOKEN_DATA.dailyMap = normalized.dailyMap;
      ANTIGRAVITY_TOKEN_DATA.dailyMapBySource = normalized.dailyMapBySource;
      ANTIGRAVITY_TOKEN_DATA.summary = normalized.summary;
      ANTIGRAVITY_TOKEN_DATA.referenceCost = normalized.referenceCost;
      ANTIGRAVITY_TOKEN_DATA.currentPeriod = normalized.currentPeriod;
      ANTIGRAVITY_TOKEN_DATA.projectUsage = normalized.projectUsage || payload.projectUsage || null;
      if (normalized.firstUseDate) ANTIGRAVITY_TOKEN_DATA.firstUseDate = normalized.firstUseDate;
      if (normalized.updatedAt) ANTIGRAVITY_TOKEN_DATA.updatedAt = normalized.updatedAt;
    } else {
      ANTIGRAVITY_TOKEN_DATA.projectUsage = payload.projectUsage || null;
      const newMap = {};
      if (payload.dailyMap && typeof payload.dailyMap === 'object') {
        for (const [dKey, rec] of Object.entries(payload.dailyMap)) {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(dKey) || !rec) continue;
          newMap[dKey] = {
            total: Number(rec.total) || 0,
            input: Number(rec.input) || 0,
            output: Number(rec.output) || 0,
            cache: Number(rec.cache) || 0,
            steps: Number(rec.steps) || 0
          };
        }
      }
      ANTIGRAVITY_TOKEN_DATA.dailyMap = newMap;
      if (payload.dailyMapBySource) ANTIGRAVITY_TOKEN_DATA.dailyMapBySource = payload.dailyMapBySource;
      if (payload.firstUseDate) ANTIGRAVITY_TOKEN_DATA.firstUseDate = payload.firstUseDate;
      if (payload.updatedAt) ANTIGRAVITY_TOKEN_DATA.updatedAt = payload.updatedAt;
      if (payload.currentPeriod) ANTIGRAVITY_TOKEN_DATA.currentPeriod = payload.currentPeriod;
      if (payload.referenceCost) ANTIGRAVITY_TOKEN_DATA.referenceCost = payload.referenceCost;

      const keys = Object.keys(newMap).filter(k => /^\d{4}-\d{2}-\d{2}$/.test(k) && newMap[k]?.total > 0).sort();
      const monthPrefix = todayStr.slice(0, 7);
      const yearPrefix = todayStr.slice(0, 4);
      let totalTokens = 0, todayTokens = 0, monthTokens = 0, yearTokens = 0, monthDays = 0;
      let totalInput = 0, totalOutput = 0, totalCache = 0;
      let curMonthInput = 0, curMonthOutput = 0, curMonthCache = 0;
      for (const k of keys) {
        const r = newMap[k];
        const t = Number(r.total) || 0;
        totalTokens += t;
        totalInput += Number(r.input) || 0;
        totalOutput += Number(r.output) || 0;
        totalCache += Number(r.cache) || 0;
        if (k === todayStr) todayTokens += t;
        if (k.startsWith(monthPrefix)) {
          monthTokens += t;
          curMonthInput += Number(r.input) || 0;
          curMonthOutput += Number(r.output) || 0;
          curMonthCache += Number(r.cache) || 0;
          monthDays += 1;
        }
        if (k.startsWith(yearPrefix)) yearTokens += t;
      }
      const rawSum = payload.summary || {};
      ANTIGRAVITY_TOKEN_DATA.summary = {
        grandTotalTokens: Math.max(totalTokens, Number(rawSum.grandTotalTokens) || 0),
        totalTokens: Math.max(totalTokens, Number(rawSum.grandTotalTokens) || 0),
        todayTokens: todayTokens > 0 ? todayTokens : (Number(rawSum.todayTokens) || 0),
        monthTokens: Math.max(monthTokens, Number(rawSum.monthTokens) || 0),
        yearTokens: Math.max(yearTokens, Number(rawSum.yearTokens) || 0),
        totalInputTokens: Math.max(totalInput, Number(rawSum.totalInputTokens) || 0),
        totalOutputTokens: Math.max(totalOutput, Number(rawSum.totalOutputTokens) || 0),
        totalCacheTokens: Math.max(totalCache, Number(rawSum.totalCacheTokens) || 0),
        currentMonthInput: Math.max(curMonthInput, Number(rawSum.currentMonthInput) || 0),
        currentMonthOutput: Math.max(curMonthOutput, Number(rawSum.currentMonthOutput) || 0),
        currentMonthCache: Math.max(curMonthCache, Number(rawSum.currentMonthCache) || 0),
        totalDays: keys.length,
        totalConversations: Number(rawSum.totalConversations) || keys.length,
        firstUseDate: payload.firstUseDate || rawSum.firstUseDate || null
      };
    }

    if (payload.planStatus || payload.customPlanSettings) {
      let mergedPlan = payload.planStatus || ANTIGRAVITY_TOKEN_DATA.planStatus || {};
      try {
        const email = mergedPlan.email || 'default';
        let customObj = lastSavedCustomPlan || payload.customPlanSettings || null;
        if (!customObj && typeof window !== 'undefined' && window.__AGContextMeterSettings?.customPlan) {
          customObj = window.__AGContextMeterSettings.customPlan;
        }
        if (!customObj) {
          const savedCustomRaw = localStorage?.getItem('ag_custom_plan_' + email.toLowerCase()) || localStorage?.getItem('ag_custom_plan_default');
          if (savedCustomRaw) customObj = JSON.parse(savedCustomRaw);
        }
        if (customObj && typeof customObj === 'object') {
          lastSavedCustomPlan = { ...customObj };
          try {
            const jsonStr = JSON.stringify(customObj);
            if (email && email !== 'default') localStorage?.setItem('ag_custom_plan_' + email.toLowerCase(), jsonStr);
            localStorage?.setItem('ag_custom_plan_default', jsonStr);
          } catch {}
          if (core && core.resolveEffectivePlanStatus) {
            mergedPlan = core.resolveEffectivePlanStatus(payload.rawPlanStatus || payload.planStatus, customObj, { currentEmail: email });
          }
        }
      } catch {}
      ANTIGRAVITY_TOKEN_DATA.planStatus = mergedPlan;
      ANTIGRAVITY_TOKEN_DATA.rawPlanStatus = payload.rawPlanStatus || payload.planStatus || mergedPlan;
      renderPlanDetail(mergedPlan);
    }

    if (payload.costEstimate) {
      ANTIGRAVITY_TOKEN_DATA.costEstimate = payload.costEstimate;
    }
    if (payload.costEstimateCurrentMonth) {
      ANTIGRAVITY_TOKEN_DATA.costEstimateCurrentMonth = payload.costEstimateCurrentMonth;
    }
    if (payload.costEstimateBySource) {
      ANTIGRAVITY_TOKEN_DATA.costEstimateBySource = payload.costEstimateBySource;
    } else if (payload.costEstimate) {
      ANTIGRAVITY_TOKEN_DATA.costEstimateBySource = {
        all: payload.costEstimate,
        desktop: payload.costEstimate,
        cli: { pricedCostUSD: 0, pricedRequestsCount: 0, unpricedRequestsCount: 0, coveragePercent: null, byModel: {} }
      };
    }

    // 重新汇总卡片统计与顶栏
    const sum = ANTIGRAVITY_TOKEN_DATA.summary;
    const totalTokens = sum.grandTotalTokens;
    const shownToday = sum.todayTokens;
    const monthTokens = sum.monthTokens;
    const yearTokens = sum.yearTokens;
    const convCount = sum.totalConversations;
    const totalDays = sum.totalDays || Object.keys(ANTIGRAVITY_TOKEN_DATA.dailyMap).length;
    const avgMonth = Math.round(monthTokens / Math.max(1, totalDays));

    const fmtCardM = v => {
      const n = Number(v) || 0;
      if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
      if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
      if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
      return String(n);
    };
    const badgeAmt = el('token-amount');
    const badgeExtra = el('token-hover-extra');
    const overAmt = el('overflow-tokens-val');
    if (badgeAmt) badgeAmt.textContent = fmtCardM(totalTokens);
    if (badgeExtra) badgeExtra.textContent = `· 今日 ${fmtCardM(shownToday)}`;
    if (overAmt) overAmt.textContent = fmtCardM(totalTokens);

    const tTotalVal = el('t-total-val');
    const tTotalSub = el('t-total-sub');
    const tTodayVal = el('t-today-val');
    const tTodaySub = el('t-today-sub');
    const tMonthVal = el('t-month-val');
    const tMonthSub = el('t-month-sub');
    const tYearVal = el('t-year-val');
    const tYearSub = el('t-year-sub');

    if (tTotalVal) tTotalVal.textContent = fmtCardM(totalTokens);
    if (tTotalSub) tTotalSub.textContent = `${totalTokens.toLocaleString('en-US')} Tokens`;
    if (tTodayVal) tTodayVal.textContent = fmtCardM(shownToday);
    if (tTodaySub) tTodaySub.textContent = `${convCount} 会话实时累加`;
    if (tMonthVal) tMonthVal.textContent = fmtCardM(monthTokens);
    if (tMonthSub) tMonthSub.textContent = `日均约 ${fmtCardM(avgMonth)}`;
    if (tYearVal) tYearVal.textContent = fmtCardM(yearTokens);
    if (tYearSub) tYearSub.textContent = `${totalDays} 天活动记录`;

    // 聚合全周期各区间预估费用
    const allDateKeys = Object.keys(ANTIGRAVITY_TOKEN_DATA.dailyMap || {});
    const nowYmd = todayStr;
    const thisMonthPrefix = nowYmd.slice(0, 7);
    const thisYearPrefix = nowYmd.slice(0, 4);

    const todayCostInfo = getDailyModelCost(ANTIGRAVITY_TOKEN_DATA.dailyMap[nowYmd], nowYmd, activeCostModel, { mode: activeCostMode });
    const todayCostCny = convertToCNY(todayCostInfo.costUSD, 'USD');

    const totalCostAgg = calculateIntervalCost(ANTIGRAVITY_TOKEN_DATA.dailyMap, allDateKeys, activeCostModel, { mode: activeCostMode, todayStr: nowYmd });
    const totalCostCny = convertToCNY(totalCostAgg.totalCostUSD, 'USD');

    const monthKeys = allDateKeys.filter(k => k.startsWith(thisMonthPrefix) && k <= nowYmd);
    const monthCostAgg = calculateIntervalCost(ANTIGRAVITY_TOKEN_DATA.dailyMap, monthKeys, activeCostModel, { mode: activeCostMode, todayStr: nowYmd });
    const monthCostCny = convertToCNY(monthCostAgg.totalCostUSD, 'USD');

    const yearKeys = allDateKeys.filter(k => k.startsWith(thisYearPrefix) && k <= nowYmd);
    const yearCostAgg = calculateIntervalCost(ANTIGRAVITY_TOKEN_DATA.dailyMap, yearKeys, activeCostModel, { mode: activeCostMode, todayStr: nowYmd });
    const yearCostCny = convertToCNY(yearCostAgg.totalCostUSD, 'USD');

    const tTotalCost = el('t-total-cost');
    const tTodayCost = el('t-today-cost');
    const tMonthCost = el('t-month-cost');
    const tYearCost = el('t-year-cost');

    if (tTotalCost) {
      tTotalCost.textContent = `≈ $${totalCostAgg.totalCostUSD.toFixed(2)}${totalCostCny !== null ? ` (¥${totalCostCny.toFixed(2)})` : ''} · 日均 $${totalCostAgg.dailyAverageUSD.toFixed(2)}`;
    }
    if (tTodayCost) {
      tTodayCost.textContent = `≈ $${todayCostInfo.costUSD.toFixed(2)}${todayCostCny !== null ? ` (¥${todayCostCny.toFixed(2)})` : ''}`;
    }
    if (tMonthCost) {
      tMonthCost.textContent = `≈ $${monthCostAgg.totalCostUSD.toFixed(2)}${monthCostCny !== null ? ` (¥${monthCostCny.toFixed(2)})` : ''} · 日均 $${monthCostAgg.dailyAverageUSD.toFixed(2)}`;
    }
    if (tYearCost) {
      tYearCost.textContent = `≈ $${yearCostAgg.totalCostUSD.toFixed(2)}${yearCostCny !== null ? ` (¥${yearCostCny.toFixed(2)})` : ''} · 日均 $${yearCostAgg.dailyAverageUSD.toFixed(2)}`;
    }

    // 规范化已完整保留输入/缓存/输出分类，执行费用视图渲染
    renderActiveCostEstimateView();

    computeTimelineWindow();
    renderActiveHeatView(true);
    renderProjectUsageView();
    return true;
  }


  async function recordModelCallsRemote(calls) {
    if (!calls || !calls.length) return;
    let changed = false;
    const hasFinalCall = calls.some(c => c?.status === 'final');
    try {
      if (typeof window !== 'undefined' && typeof window.contextMeterAPI?.recordCalls === 'function') {
        const res = await window.contextMeterAPI.recordCalls(calls);
        if (res && res.ok === false) {
          console.warn('Context Meter: 记录调用入账失败', res.error);
        } else if (res?.changed) {
          changed = true;
        }
      } else if (typeof window !== 'undefined' && window.__AGContextMeterLive?.port) {
        const live = window.__AGContextMeterLive;
        const resp = await fetch(`http://127.0.0.1:${live.port}/record-calls`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-AG-Context-Token': live.token },
          body: JSON.stringify({ calls })
        });
        if (!resp.ok) {
          console.warn(`Context Meter: 实时通道 record-calls 响应异常 HTTP ${resp.status}`);
        } else {
          const res = await resp.json().catch(() => null);
          if (res && res.ok === false) {
            console.warn('Context Meter: 实时通道 record-calls 失败', res.error);
          } else if (res?.changed) {
            changed = true;
          }
        }
      }
      if (changed || hasFinalCall) {
        schedulePostRecordHistorySync();
      }
    } catch (err) {
      console.warn('Context Meter: 调用入账发生异常', err);
    }
  }

  async function restoreSettingsFromHost() {
    if (state.disposed || suitePrefsSaveInFlight > 0) return;
    const thisSeq = ++restoreRequestSeq;
    const startActionSeq = userActionSeq;
    try {
      let settingsRes = null;
      const currentEmail = ANTIGRAVITY_TOKEN_DATA.planStatus?.email || 'default';

      // 权威配置同步：热注入实时桥接优先，未开启实时桥接时走宿主 IPC 或启动快照
      settingsRes = await invokeHostBridge('/get-settings', { email: currentEmail }, 'getSettings');
      if (!settingsRes && typeof window !== 'undefined' && window.__AGContextMeterSettings?.ok) {
        settingsRes = window.__AGContextMeterSettings;
      }

      // 若在网络等待期间有更新的恢复请求完成、用户发生了主动修改或仍有设置在途保存，丢弃旧回包！
      if (thisSeq < restoreRequestSeq || userActionSeq > startActionSeq || suitePrefsSaveInFlight > 0) {
        return;
      }

      if (settingsRes?.ok) {
        const savedView = settingsRes.savedHeatView || settingsRes.uiPreferences?.savedHeatView;
        if (savedView && ['daily', 'weekly', 'monthly', 'yearly', 'cum'].includes(savedView)) {
          switchHeatView(savedView, false);
        }
        // 隐藏检查更新与自动更新后，启动时禁止自动请求上游 GitHub Releases
        autoCheckUpdate = false;
        const chk = el('check-auto-update');
        if (chk) chk.checked = false;
        if (settingsRes.uiPreferences && typeof settingsRes.uiPreferences === 'object' && typeof window !== 'undefined') {
          window.__AGContextMeterSettings = {
            ...(window.__AGContextMeterSettings || {}),
            ok: true,
            uiPreferences: { ...settingsRes.uiPreferences }
          };
        }
        if (typeof applyHostUiPreferences === 'function' && settingsRes.uiPreferences) {
          applyHostUiPreferences(settingsRes.uiPreferences, {
            fromPoll: true,
            sidebarOrgFlags: settingsRes.sidebarOrgFlags || null
          });
        }
      }

      if (settingsRes?.ok && settingsRes.customPlan && typeof settingsRes.customPlan === 'object') {
        lastSavedCustomPlan = { ...settingsRes.customPlan };
        if (typeof window !== 'undefined') {
          window.__AGContextMeterSettings = { ...(window.__AGContextMeterSettings || {}), ok: true, customPlan: { ...settingsRes.customPlan } };
        }

        const email = ANTIGRAVITY_TOKEN_DATA.planStatus?.email || settingsRes.customPlan?.account || currentEmail || 'default';
        try {
          const jsonStr = JSON.stringify(settingsRes.customPlan);
          if (email && email !== 'default') localStorage?.setItem('ag_custom_plan_' + String(email).toLowerCase(), jsonStr);
          localStorage?.setItem('ag_custom_plan_default', jsonStr);
        } catch {}
        applyCustomPlanObjectLocally(settingsRes.customPlan, email);
      } else {
        // 回退检查 localStorage
        const email = ANTIGRAVITY_TOKEN_DATA.planStatus?.email || 'default';
        const key = email && email !== 'default' ? 'ag_custom_plan_' + String(email).toLowerCase() : 'ag_custom_plan_default';
        const savedRaw = localStorage?.getItem(key) || localStorage?.getItem('ag_custom_plan_default');
        if (savedRaw) {
          const parsed = JSON.parse(savedRaw);
          if (parsed && typeof parsed === 'object') {
            lastSavedCustomPlan = { ...parsed };
            applyCustomPlanObjectLocally(parsed, parsed.account || email);
          }
        }
      }
    } catch {}
  }

  let historySyncBusy = false;
  let pendingHistoryForce = false;
  let postRecordHistorySyncTimer = null;
  let lastPostRecordHistorySyncAt = 0;
  function schedulePostRecordHistorySync() {
    if (state.disposed || postRecordHistorySyncTimer) return;
    const elapsed = Date.now() - lastPostRecordHistorySyncAt;
    const delayMs = elapsed >= 15000 ? 800 : Math.max(800, 15000 - elapsed);
    postRecordHistorySyncTimer = setTimeout(() => {
      postRecordHistorySyncTimer = null;
      if (state.disposed) return;
      lastPostRecordHistorySyncAt = Date.now();
      void syncTokenHistoryFromHost(false);
    }, delayMs);
  }
  async function syncTokenHistoryFromHost(force = false) {
    if (state.disposed) return;
    if (force && postRecordHistorySyncTimer) {
      clearTimeout(postRecordHistorySyncTimer);
      postRecordHistorySyncTimer = null;
    }
    if (historySyncBusy) {
      if (force) {
        pendingHistoryForce = true;
      }
      return;
    }
    historySyncBusy = true;
    try {
      await restoreSettingsFromHost();
      if (typeof window !== 'undefined' && window.__AGContextMeterHistory) {
        if (!ANTIGRAVITY_TOKEN_DATA.updatedAt && !ANTIGRAVITY_TOKEN_DATA.summary?.grandTotalTokens) {
          applyTokenHistoryPayload(window.__AGContextMeterHistory);
        }
      }
      if (typeof window !== 'undefined' && typeof window.contextMeterAPI?.getTokenHistory === 'function') {
        const res = await window.contextMeterAPI.getTokenHistory(Boolean(force));
        if (res?.ok && res.data) {
          if (typeof window !== 'undefined') window.__AGContextMeterHistory = res.data;
          applyTokenHistoryPayload(res.data);
        }
      } else if (typeof window !== 'undefined' && window.__AGContextMeterLive?.port) {
        const live = window.__AGContextMeterLive;
        const cachedRev = ANTIGRAVITY_TOKEN_DATA?.revision || ANTIGRAVITY_TOKEN_DATA?.rawPayload?.revision || window.__AGContextMeterHistory?.revision || '';
        const cachedAccKey = ANTIGRAVITY_TOKEN_DATA?.accountKey ?? ANTIGRAVITY_TOKEN_DATA?.rawPayload?.accountKey ?? window.__AGContextMeterHistory?.accountKey ?? '';
        const knownRevision = (!force && cachedRev) ? String(cachedRev) : '';
        const knownAccountKey = (!force && cachedAccKey) ? String(cachedAccKey) : '';
        const r = await fetch(`http://127.0.0.1:${live.port}/token-history`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-AG-Context-Token': live.token },
          body: JSON.stringify({
            force: Boolean(force),
            ...(knownRevision ? { knownRevision } : {}),
            ...(knownAccountKey ? { knownAccountKey } : {})
          })
        });
        if (r.ok) {
          const j = await r.json();
          if (j?.ok && j.data) {
            if (typeof window !== 'undefined') window.__AGContextMeterHistory = j.data;
            applyTokenHistoryPayload(j.data);
          }
        }
      }
    } catch {}
    finally {
      historySyncBusy = false;
      if (pendingHistoryForce) {
        pendingHistoryForce = false;
        void syncTokenHistoryFromHost(true);
      }
      if (autoCheckUpdate) {
        setTimeout(() => { void checkAppUpdate(false); }, 1200);
      }
    }
  }

  function openGithubRepo(pathSuffix = '') {
    const url = 'https://github.com/elviscjn-cjn/antigravity-context-viewer' + pathSuffix;
    if (typeof window !== 'undefined' && typeof window.contextMeterAPI?.openExternal === 'function') {
      window.contextMeterAPI.openExternal(url);
    } else {
      window.open?.(url, '_blank');
    }
  }

  let currentUpdateTrigger = 'tokens';

  function positionUpdatePopover(trigger = currentUpdateTrigger) {
    const pop = el('update-popover');
    if (!pop) return;
    const triggerBtn = trigger === 'ctx' ? el('btn-check-update-ctx') : el('btn-check-update');
    if (!triggerBtn || typeof triggerBtn.getBoundingClientRect !== 'function') return;
    const rect = triggerBtn.getBoundingClientRect();
    const winW = typeof window !== 'undefined' ? (window.innerWidth || 1024) : 1024;
    const winH = typeof window !== 'undefined' ? (window.innerHeight || 768) : 768;
    let right = Math.max(14, winW - rect.right);
    let top = rect.bottom + 8;
    if (top + 220 > winH) {
      top = Math.max(10, rect.top - 230);
    }
    pop.style.position = 'fixed';
    pop.style.top = `${Math.round(top)}px`;
    pop.style.right = `${Math.round(right)}px`;
    pop.style.left = 'auto';
  }

  function showUpdatePopover(trigger = currentUpdateTrigger) {
    const pop = el('update-popover');
    if (!pop) return;
    currentUpdateTrigger = trigger;
    positionUpdatePopover(trigger);
    pop.style.display = 'block';
  }

  function hideUpdatePopover() {
    const pop = el('update-popover');
    if (pop) pop.style.display = 'none';
  }

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('resize', () => {
      const pop = el('update-popover');
      if (pop && pop.style.display === 'block') {
        positionUpdatePopover();
      }
    });
  }

  async function checkAppUpdate(manual = false, trigger = currentUpdateTrigger) {
    const dot = el('update-badge-dot');
    const dotCtx = el('update-badge-dot-ctx');
    const pop = el('update-popover');
    const titleEl = el('up-pop-title');
    const bodyEl = el('up-pop-body');
    const verEl = el('up-pop-ver');
    const statusEl = el('up-pop-status');
    const applyBtn = el('btn-apply-update');

    // 检查桥接是否存在；若缺失则直接判定为更新功能不可用，严禁显示“最新”
    const currentVer = typeof METER_VERSION !== 'undefined' ? METER_VERSION : '0.8.2';
    const hasBridge = typeof window !== 'undefined' && typeof window.contextMeterAPI?.checkUpdate === 'function';
    if (!hasBridge) {
      cachedLatestRelease = null;
      if (dot) dot.style.display = 'none';
      if (dotCtx) dotCtx.style.display = 'none';
      if (titleEl) titleEl.textContent = 'ℹ️ 更新不可用';
      if (verEl) verEl.textContent = `v${currentVer} (更新不可用)`;
      if (bodyEl) bodyEl.textContent = '当前环境未提供更新桥接接口（如纯前端调试或免安装热挂载模式），无法在线检查更新。请前往 GitHub Releases 页面查看最新发布。';
      if (statusEl) { statusEl.style.display = 'none'; statusEl.textContent = ''; }
      if (applyBtn) { applyBtn.style.display = 'none'; applyBtn.disabled = true; }
      if (manual) showUpdatePopover(trigger);
      return;
    }

    if (manual) {
      cachedLatestRelease = null;
      showUpdatePopover(trigger);
      if (titleEl) titleEl.textContent = '🔄 检查更新中';
      if (verEl) verEl.textContent = `v${currentVer} (正在检查…)`;
      if (bodyEl) bodyEl.textContent = '正在连接 GitHub 检测最新版本…';
      if (statusEl) { statusEl.style.display = 'none'; statusEl.textContent = ''; }
      if (applyBtn) { applyBtn.style.display = 'none'; applyBtn.disabled = true; }
    }

    try {
      const res = await window.contextMeterAPI.checkUpdate({ force: manual, currentVersion: currentVer });

      // 返回 null、非对象或 ok: false 均为检查失败，严禁显示“最新”
      if (!res || res.ok === false) {
        cachedLatestRelease = null;
        if (dot) dot.style.display = 'none';
        if (dotCtx) dotCtx.style.display = 'none';
        if (titleEl) titleEl.textContent = '⚠️ 检查更新失败';
        if (verEl) verEl.textContent = `v${currentVer} (检查失败)`;
        const errMsg = res?.error || '未能获取有效的版本数据';
        if (bodyEl) bodyEl.textContent = `检查更新失败: ${errMsg}。请检查网络代理设置或前往 GitHub 查看。`;
        if (applyBtn) { applyBtn.style.display = 'none'; applyBtn.disabled = true; }
        if (manual) showUpdatePopover(trigger);
        return;
      }

      if (res.hasUpdate && res.latestVersion) {
        cachedLatestRelease = res;
        if (dot) dot.style.display = 'block';
        if (dotCtx) dotCtx.style.display = 'block';
        if (titleEl) titleEl.textContent = '🚀 发现新版本';
        if (verEl) verEl.textContent = `v${res.currentVersion || currentVer} → v${res.latestVersion}`;
        if (bodyEl) {
          bodyEl.textContent = `发现新版本 v${res.latestVersion}！\n\n更新说明：\n${res.releaseNotes || '性能优化与体验改进'}`;
        }
        if (applyBtn) {
          applyBtn.disabled = false;
          applyBtn.textContent = '立即更新';
          applyBtn.style.display = 'inline-block';
        }
        if (manual) showUpdatePopover(trigger);
      } else {
        cachedLatestRelease = null;
        if (dot) dot.style.display = 'none';
        if (dotCtx) dotCtx.style.display = 'none';
        if (titleEl) titleEl.textContent = '✅ 已是最新版本';
        const effectiveCurrent = res.installedVersion || res.currentVersion || currentVer;
        if (verEl) verEl.textContent = `v${effectiveCurrent} (已是最新)`;
        const updateStatusText = res.diskPendingRestart
          ? `已完成磁盘安装至最新版本 (v${effectiveCurrent})，待重启客户端后主进程完整生效。`
          : `当前已是最新版本 (v${effectiveCurrent})。已通过 GitHub Releases 确认。`;
        if (bodyEl) bodyEl.textContent = updateStatusText;
        if (applyBtn) { applyBtn.style.display = 'none'; applyBtn.disabled = true; }
        if (manual) showUpdatePopover(trigger);
      }
    } catch (err) {
      cachedLatestRelease = null;
      if (dot) dot.style.display = 'none';
      if (dotCtx) dotCtx.style.display = 'none';
      if (titleEl) titleEl.textContent = '⚠️ 检查更新失败';
      if (verEl) verEl.textContent = `v${currentVer} (检查失败)`;
      if (bodyEl) bodyEl.textContent = `检查更新失败: ${err.message}。请检查网络连接或稍后重试。`;
      if (applyBtn) { applyBtn.style.display = 'none'; applyBtn.disabled = true; }
      if (manual) showUpdatePopover(trigger);
    }
  }

  async function applyAppUpdate() {
    const pop = el('update-popover');
    const applyBtn = el('btn-apply-update');
    const statusEl = el('up-pop-status');
    const titleEl = el('up-pop-title');
    const bodyEl = el('up-pop-body');
    const verEl = el('up-pop-ver');
    const dot = el('update-badge-dot');
    const dotCtx = el('update-badge-dot-ctx');
    if (!cachedLatestRelease) return;

    if (applyBtn) {
      applyBtn.disabled = true;
      applyBtn.textContent = '正在更新...';
    }
    if (statusEl) {
      statusEl.style.display = 'block';
      statusEl.textContent = '正在下载安装包并校验 SHA-256...';
    }

    try {
      let res = null;
      if (typeof window !== 'undefined' && typeof window.contextMeterAPI?.applyUpdate === 'function') {
        res = await window.contextMeterAPI.applyUpdate({ version: cachedLatestRelease.latestVersion });
      } else {
        throw new Error('更新接口不可用');
      }
      if (res && res.ok) {
        const targetVer = res.version || res.installedVersion || cachedLatestRelease?.latestVersion || currentVer;
        currentVer = targetVer;
        const vEl = el('v');
        if (vEl) vEl.textContent = `v${currentVer}`;

        const dot = el('update-badge-dot');
        const dotCtx = el('update-badge-dot-ctx');
        if (dot) dot.style.display = 'none';
        if (dotCtx) dotCtx.style.display = 'none';

        if (titleEl) titleEl.textContent = '🎉 更新已完成';
        if (verEl) verEl.textContent = `v${currentVer} (已是最新)`;
        if (bodyEl) {
          bodyEl.textContent = res.liveInjected
            ? `已成功在线更新至 v${currentVer}。界面组件已完成热注入即时生效；主进程核心常驻模块待完全重启客户端后完整生效。`
            : `已成功完成 v${currentVer} 磁盘更新，需完全重启 Antigravity 后生效。`;
        }
        if (applyBtn) {
          applyBtn.textContent = '已更新';
          applyBtn.disabled = false;
        }

        if (res.liveInjected) {
          if (statusEl) statusEl.textContent = `🎉 磁盘更新成功 (v${currentVer})！已完成热注入即时生效（界面已刷新，主进程待重启完整生效）。`;
        } else {
          const detail = res.diskInstalled ? '已完成磁盘安装' : '更新已完成';
          if (statusEl) statusEl.textContent = `✅ ${detail} (v${currentVer})，需完全重启 Antigravity 后生效。`;
        }
        setTimeout(() => {
          if (pop) pop.style.display = 'none';
        }, 3500);
      } else {
        if (statusEl) statusEl.textContent = `✖ 更新失败: ${res?.error || '未知错误'}`;
        if (applyBtn) { applyBtn.disabled = false; applyBtn.textContent = '重试更新'; }
      }
    } catch (err) {
      if (statusEl) statusEl.textContent = `✖ 更新异常: ${err.message}`;
      if (applyBtn) { applyBtn.disabled = false; applyBtn.textContent = '重试更新'; }
    }
  }

  el('btn-github-repo')?.addEventListener('click', () => openGithubRepo());
  el('btn-github-repo-ctx')?.addEventListener('click', () => openGithubRepo());
  el('btn-check-update')?.addEventListener('click', () => {
    const pop = el('update-popover');
    if (pop && pop.style.display === 'block' && currentUpdateTrigger === 'tokens') {
      pop.style.display = 'none';
    } else {
      void checkAppUpdate(true, 'tokens');
    }
  });
  el('btn-check-update-ctx')?.addEventListener('click', () => {
    const pop = el('update-popover');
    if (pop && pop.style.display === 'block' && currentUpdateTrigger === 'ctx') {
      pop.style.display = 'none';
    } else {
      void checkAppUpdate(true, 'ctx');
    }
  });
  el('btn-close-update-pop')?.addEventListener('click', () => {
    const pop = el('update-popover');
    if (pop) pop.style.display = 'none';
  });
  el('btn-update-later')?.addEventListener('click', () => {
    const pop = el('update-popover');
    if (pop) pop.style.display = 'none';
  });
  el('btn-view-release-page')?.addEventListener('click', () => {
    openGithubRepo(cachedLatestRelease?.tagName ? `/releases/tag/${cachedLatestRelease.tagName}` : '/releases');
  });
  el('btn-apply-update')?.addEventListener('click', () => void applyAppUpdate());

  el('check-auto-update')?.addEventListener('change', e => {
    autoCheckUpdate = e.target.checked;
    if (typeof window !== 'undefined' && typeof window.contextMeterAPI?.saveSettings === 'function') {
      window.contextMeterAPI.saveSettings({ autoCheckUpdate });
    }
  });

  /* @INSERT_HEATMAP_MODULE */
  function updateRingAndBubble(d, session, pct, danger, stale, incomplete) {
    const ringFill = el('ring-fill');
    const tipTitle = el('ctx-tip-title');
    const tipPct = el('ctx-tip-pct');
    const tipDetail = el('ctx-tip-detail');

    // 区分常态颜色与高占用告警状态
    let occupancy = 'normal';
    if (danger || (pct != null && pct >= 90)) {
      occupancy = 'danger';
    } else if ((pct != null && pct >= 75) || stale) {
      occupancy = 'warn';
    }
    host.setAttribute('data-occupancy', occupancy);

    // 1. 圆环进度与未知容量状态表达（未知容量绝不画成 0% 或 100%）
    if (ringFill) {
      if (d?.exceeded) {
        ringFill.setAttribute('data-ring-state', 'exceeded');
        ringFill.setAttribute('stroke-dasharray', `${RING_CIRCUMFERENCE.toFixed(2)} ${RING_CIRCUMFERENCE.toFixed(2)}`);
        ringFill.style.opacity = '1';
      } else if (pct != null) {
        ringFill.setAttribute('data-ring-state', 'determinate');
        if (pct <= 0) {
          ringFill.setAttribute('stroke-dasharray', `0 ${RING_CIRCUMFERENCE.toFixed(2)}`);
          ringFill.style.opacity = '0';
        } else {
          const arcLen = Math.max(1.8, (Math.min(100, pct) / 100) * RING_CIRCUMFERENCE);
          ringFill.setAttribute('stroke-dasharray', `${arcLen.toFixed(2)} ${RING_CIRCUMFERENCE.toFixed(2)}`);
          ringFill.style.opacity = '1';
        }
      } else {
        // 容量未知 / 仅估算 / 尚未就绪：使用均匀虚线环段表示非确定比例，不画成 0% 空环或 100% 满环
        ringFill.setAttribute('data-ring-state', d?.estimated ? 'estimated' : 'unknown');
        ringFill.setAttribute('stroke-dasharray', '3.2 4.97');
        ringFill.style.opacity = '0.55';
      }
    }

    // 2. 悬停信息气泡三层文案（标题 — 使用比例 — 用量与容量）
    if (!tipTitle || !tipPct || !tipDetail) return;

    const disp = resolveDisplayStatus(d, session);
    if (disp.isError || disp.kind === 'canceled') {
      tipTitle.textContent = disp.tipTitle;
      tipPct.textContent = disp.tipPct;
      tipDetail.textContent = disp.tipDetail;
    } else if (stale && d?.actual != null && d?.budget) {
      const usedRound = Math.min(100, Math.max(0, Math.round((d.actual / d.budget) * 100)));
      const remRound = Math.max(0, 100 - usedRound);
      tipTitle.textContent = '上下文窗口（数据过期）：';
      tipPct.textContent = `${usedRound}% 已用（剩余 ${remRound}% · 统计延迟）`;
      tipDetail.textContent = `已用 ${fmtBubbleToken(d.actual)} token，共 ${fmtBubbleToken(d.budget)}`;
    } else if (stale) {
      tipTitle.textContent = '上下文窗口（数据过期）：';
      tipPct.textContent = '统计读取延迟（剩余未知）';
      tipDetail.textContent = session
        ? `会话估算 ≈ ${fmtBubbleToken(session.total.low)}–${fmtBubbleToken(session.total.high)} token`
        : '正在等待后台更新统计数据';
    } else if (d?.actual != null && d?.budget) {
      const rawPct = pct != null ? pct : (d.actual / d.budget) * 100;
      const usedRound = rawPct > 0 && rawPct < 1 ? 1 : Math.min(100, Math.max(0, Math.round(rawPct)));
      const remRound = Math.max(0, 100 - usedRound);
      if (rawPct >= 90) {
        tipTitle.textContent = '上下文窗口（高占用告警）：';
        tipPct.textContent = `${usedRound}% 已用（剩余 ${remRound}% · 接近上限）`;
      } else if (rawPct >= 75) {
        tipTitle.textContent = '上下文窗口（占用偏高）：';
        tipPct.textContent = `${usedRound}% 已用（剩余 ${remRound}% · 占用偏高）`;
      } else {
        tipTitle.textContent = '上下文窗口：';
        tipPct.textContent = `${usedRound}% 已用（剩余 ${remRound}%）`;
      }
      tipDetail.textContent = `已用 ${fmtBubbleToken(d.actual)} token，共 ${fmtBubbleToken(d.budget)}${incomplete ? '（含未知附件）' : ''}`;
    } else if (d?.actual != null && !d?.budget) {
      tipTitle.textContent = '上下文窗口：';
      tipPct.textContent = '容量未知（未返回上限）';
      tipDetail.textContent = `已用 ${fmtBubbleToken(d.actual)} token，总容量未知`;
    } else if (d?.estimated || d?.estimate != null) {
      tipTitle.textContent = '上下文窗口（本地估算）：';
      tipPct.textContent = '真实占比未知（仅估算）';
      tipDetail.textContent = `已用 ≈ ${fmtBubbleToken(d.estimate)} token${d.budget ? `，共 ${fmtBubbleToken(d.budget)}` : '，总容量未知'}`;
    } else if (session) {
      tipTitle.textContent = '上下文窗口（本地估算）：';
      tipPct.textContent = '等待请求统计（仅归档估算）';
      tipDetail.textContent = `会话累计 ≈ ${fmtBubbleToken(session.total.low)}–${fmtBubbleToken(session.total.high)} token`;
    } else {
      tipTitle.textContent = '上下文窗口：';
      tipPct.textContent = '数据尚未就绪';
      tipDetail.textContent = '正在读取当前会话上下文用量…';
    }

    if (state.tooltipOpen) positionContextTooltip();
  }

  function syncSpeedBadgeText() {
    const sp = state.latest?.speed;
    const bSpeed = el('badge-speed');
    const waitSvgWrap = el('badge-speed-wait-svg');
    const speedAmount = el('speed-amount');
    const overflowSpeedVal = el('overflow-speed-val');
    if (!speedAmount) return;
    const isCompact = state.layoutMode === 'compact';
    if (sp?.tps != null) {
      bSpeed?.removeAttribute?.('data-speed-phase');
      if (waitSvgWrap) waitSvgWrap.hidden = true;
      speedAmount.textContent = isCompact ? `${sp.tps}` : `${sp.tps} tok/s`;
      if (overflowSpeedVal) overflowSpeedVal.textContent = `${sp.tps} tok/s`;
    } else if (state.requestBusy && !(state.latest?.compressionDetected && !state.latest?.speed)) {
      bSpeed?.setAttribute?.('data-speed-phase', 'waiting');
      if (waitSvgWrap) waitSvgWrap.hidden = false;
      speedAmount.textContent = '';
      if (overflowSpeedVal) overflowSpeedVal.textContent = '计算中…';
    } else {
      bSpeed?.removeAttribute?.('data-speed-phase');
      if (waitSvgWrap) waitSvgWrap.hidden = true;
      speedAmount.textContent = isCompact ? '--' : '-- tok/s';
      if (overflowSpeedVal) overflowSpeedVal.textContent = '-- tok/s';
    }
  }

  // 渲染上下文与全局状态（无论在主页 / 还是会话页 /c/<id>，始终保持插件栏挂载与可用）
  function render() {
    host.hidden = false;
    host.setAttribute('data-has-session', state.route ? 'true' : 'false');
    ensureHostDocked();
    if (!state.route) {
      hideContextTooltip();
      const barFill = el('bar-fill');
      if (barFill) barFill.style.width = '0%';
      const badgePctVal = el('badge-pct-val');
      if (badgePctVal) badgePctVal.textContent = '--%';
      el('amount').textContent = '未打开会话';
      setHoverExtra(' · 点击查看或启动 CLI');
      syncSpeedBadgeText();
      el('badge-tokens').title = 'Token 用量一览（点击展开详情）';
      return;
    }
    renderSessionCost();

    const d = state.latest, session = state.scan?.session;
    const disp = resolveDisplayStatus(d, session);
    const lastOkAt = Math.max(state.requestAt || 0, state.lastPollOkAt || 0);
    const stale = state.requestError || lastOkAt && Date.now() - lastOkAt > 20000;
    const incomplete = session?.unknownFiles > 0;
    const danger = disp.isError || d?.exceeded;

    let pct = null;
    if (d?.exceeded) {
      pct = 100;
    } else if (d?.percent != null && !danger && !stale) {
      pct = Math.min(100, Math.max(0, d.percent));
    } else if (d?.actual != null && d?.budget && !danger && !stale) {
      pct = Math.min(100, Math.max(0, (d.actual / d.budget) * 100));
    }

    const barColor = danger ? 'var(--ag-text-danger,#f87171)' : pct != null && pct >= 90 ? 'var(--ag-text-danger,#f87171)' : pct != null && pct >= 75 || stale || incomplete ? 'var(--ag-text-warn,#fbbf24)' : 'var(--ag-custom-token-accent,var(--ag-token-accent-default,#a78bfa))';
    const tone = danger ? 'var(--ag-text-danger,#f87171)' : stale || incomplete || d?.estimated ? 'var(--ag-text-warn,#fbbf24)' : 'var(--ag-custom-token-accent,var(--ag-token-accent-default,#a78bfa))';
    host.style.setProperty('--tone', tone);
    host.style.setProperty('--bar-color', barColor);

    const barFill = el('bar-fill');
    if (barFill) barFill.style.width = pct != null ? `${pct}%` : (d?.exceeded ? '100%' : '0%');

    updateRingAndBubble(d, session, pct, danger, stale, incomplete);

    const status = disp.isError
      ? disp.statusText
      : stale ? '最近请求统计读取异常或延迟，不能判断剩余空间。'
      : state.scanError ? '全会话扫描未完成：' + state.scanError
      : incomplete ? `存在 ${session.unknownFiles} 个附件含未知内容；会话总量仍未计全，不能据此保证不会超限。`
      : d?.estimated ? '只有客户端估算，附件等内容可能未计全；当前请求真实占用未知。'
      : '请求用量与会话累计分别统计；会话 token 数始终为本地估算。';
    el('status').textContent = status;

    const corpus = session ? `会话${range(session.total)}${incomplete ? '＋未知' : ''}` : state.scanBusy ? '会话扫描中…' : '会话待扫描';

    const badgePctVal = el('badge-pct-val');
    if (disp.isError || disp.kind === 'canceled') {
      el('amount').textContent = disp.amountText;
      if (badgePctVal) badgePctVal.textContent = disp.badgeText;
      setHoverExtra(disp.hoverExtra);
    } else if (stale) {
      el('amount').textContent = '统计延迟';
      if (badgePctVal) badgePctVal.textContent = pct != null ? `${pct.toFixed(0)}%` : '--%';
      setHoverExtra(` · ${corpus}`);
    } else if (d?.actual != null) {
      const pctStr = pct != null ? ` (${pct.toFixed(0)}%)` : '';
      el('amount').textContent = `${short(d.actual)}${pctStr}`;
      if (badgePctVal) badgePctVal.textContent = pct != null ? `${pct.toFixed(0)}%` : '--%';
      const budgetStr = d?.budget ? ` / ${short(d.budget)}` : '';
      setHoverExtra(`${budgetStr} · ${corpus}`);
    } else {
      el('amount').textContent = '真实量未知';
      if (badgePctVal) badgePctVal.textContent = '--%';
      setHoverExtra(` · ${corpus}`);
    }

    el('badge-tokens').title = 'Token 用量一览（点击展开详情）';

    // 渲染输出速度 (统一使用 tok/s)
    const sp = d?.speed;
    const speedBadge = el('badge-speed');
    const speedHoverExtra = el('speed-hover-extra');
    syncSpeedBadgeText();
    if (speedBadge) {
      if (sp?.tps != null) {
        if (speedHoverExtra) {
          speedHoverExtra.textContent = `${sp.duration ? ` · ${sp.duration}s` : ''}${sp.outputTokens ? ` · ${short(sp.outputTokens)} tok` : ''}`;
        }
        speedBadge.title = `最新模型输出速度：${sp.tps} tok/s${sp.streamingTps ? ` (流式 ${sp.streamingTps} tok/s)` : ''}\n总耗时：${sp.duration || '—'}s (首字 ${sp.ttft || '—'}s + 流式 ${sp.streamingSec || '—'}s)\n本次产出：${fmt(sp.outputTokens)} tokens`;
      } else if (state.requestBusy) {
        if (speedHoverExtra) speedHoverExtra.textContent = '';
        speedBadge.title = '正在等待模型返回或计算生成指标…';
      } else {
        if (speedHoverExtra) speedHoverExtra.textContent = ' · 待生成';
        speedBadge.title = '模型输出速度与耗时 (tok/s)';
      }
    }

    if (el('key-summary')) {
      const keyBar = el('key-bar-fill');
      const keyBadge = el('key-badge');
      const keyUsed = el('key-used');
      const keyLimit = el('key-limit');
      const keyRemaining = el('key-remaining');
      const keyTakeaway = el('key-takeaway');

      if (keyBar) keyBar.style.width = pct != null ? `${pct}%` : (d?.exceeded ? '100%' : '0%');

      if (disp.isError || disp.kind === 'canceled') {
        if (keyBadge) {
          keyBadge.textContent = disp.keyBadgeText;
          keyBadge.className = disp.pillClass;
        }

        const usedTokenCount = d?.actual != null ? d.actual : (d?.used != null ? d.used : (d?.estimate != null ? d.estimate : (session?.total?.low ?? null)));
        const budgetTokenCount = d?.budget || (d?.serviceLimit ? d.serviceLimit : 512000);

        if (disp.isOverflow) {
          if (keyUsed) keyUsed.textContent = d.serviceLimit ? `>${short(d.serviceLimit)}` : '超限';
          if (keyLimit) keyLimit.textContent = d.serviceLimit ? short(d.serviceLimit) : short(budgetTokenCount);
          if (keyRemaining) keyRemaining.textContent = '0 (已溢出)';
        } else {
          // 非超限错误：保留已有上下文用量，标明其状态，不归零、不清空
          if (keyUsed) {
            keyUsed.textContent = usedTokenCount != null ? (d?.actual != null ? `${short(usedTokenCount)}${pct != null ? ` (${pct.toFixed(1)}%)` : ''}` : `约 ${short(usedTokenCount)} (估算)`) : '—';
          }
          if (keyLimit) keyLimit.textContent = budgetTokenCount ? short(budgetTokenCount) : '—';
          if (keyRemaining) {
            if (usedTokenCount != null && budgetTokenCount) {
              const rem = Math.max(0, budgetTokenCount - usedTokenCount);
              const remP = Math.max(0, 100 - (pct || ((usedTokenCount / budgetTokenCount) * 100)));
              keyRemaining.textContent = `${short(rem)} (${remP.toFixed(1)}%)`;
            } else {
              keyRemaining.textContent = '待确认';
            }
          }
        }
        if (keyTakeaway) keyTakeaway.textContent = disp.keyTakeaway;
      } else if (d?.actual != null && pct != null) {
        const limitVal = d.budget || 256000;
        const remainVal = Math.max(0, limitVal - d.actual);
        const remainPct = Math.max(0, 100 - pct);

        if (keyBadge) {
          if (d.cacheDropDetected) { keyBadge.textContent = '缓存脱落'; keyBadge.className = 'key-pill pill-danger'; }
          else if (pct >= 90) { keyBadge.textContent = '紧张'; keyBadge.className = 'key-pill pill-danger'; }
          else if (pct >= 75) { keyBadge.textContent = '偏高'; keyBadge.className = 'key-pill pill-warn'; }
          else if (d.actual >= 328000) { keyBadge.textContent = '建议压缩'; keyBadge.className = 'key-pill pill-warn'; }
          else { keyBadge.textContent = '正常'; keyBadge.className = 'key-pill pill-good'; }
        }
        if (keyUsed) keyUsed.textContent = `${short(d.actual)} (${pct.toFixed(1)}%)`;
        if (keyLimit) keyLimit.textContent = short(limitVal);
        if (keyRemaining) keyRemaining.textContent = `${short(remainVal)} (${remainPct.toFixed(1)}%)`;
        if (keyTakeaway) {
          const autoCompactOn = typeof localStorage === 'undefined' || localStorage.getItem('ag_suite_auto_compact') !== 'false';
          const autoCompactHint = autoCompactOn
            ? '（已开启 240K 自动压缩，本轮回答结束后将自动执行 /compact；可在套件设置关闭）'
            : '（可在套件设置中开启 240K 自动压缩）';
          if (d.cacheDropDetected) {
            keyTakeaway.textContent = `⚠ 缓存已脱落（命中率 ${(d.cacheHitRate ?? 0).toFixed(1)}%），本步全量重算 ${short(d.uncachedInput || d.input)} tokens！已使用 ${pct.toFixed(1)}%，极易引发 4~5 分钟卡顿与配额加速消耗，建议立即执行 /compact。${autoCompactHint}`;
          } else if (pct >= 90) {
            keyTakeaway.textContent = `⚠ 上下文已消耗 ${pct.toFixed(1)}%，仅剩约 ${short(remainVal)} tokens，接近预算上限！建议清理冗余上下文。`;
          } else if (pct >= 75) {
            keyTakeaway.textContent = `⚡ 已使用 ${pct.toFixed(1)}%，剩余可用空间约 ${short(remainVal)} tokens，注意大文件或长输出。`;
          } else if (d.actual >= 328000) {
            keyTakeaway.textContent = `⚡ 当前已达 ${short(d.actual)}（${pct.toFixed(1)}%，已超过 328K 风险线）；官方要到 512K 才压缩，一旦停顿超 3 分钟就会重新全量计算并卡顿 4~5 分钟，建议尽快执行 /compact。${autoCompactHint}`;
          } else if (d.actual >= 240000) {
            keyTakeaway.textContent = `✔ 当前用量正常（${pct.toFixed(1)}%，已达 ${short(d.actual)}），处于 240K+ 长上下文区间，提前执行 /compact 可避开 300K+ 缓存过期卡顿。${autoCompactHint}`;
          } else {
            keyTakeaway.textContent = `✔ 当前用量健康（${pct.toFixed(1)}%），剩余可用空间充足（约 ${short(remainVal)} tokens），可正常继续对话。`;
          }
        }
      } else {
        if (keyBadge) { keyBadge.textContent = d?.estimated ? '估算' : '读取中'; keyBadge.className = 'key-pill pill-muted'; }
        if (keyUsed) keyUsed.textContent = d?.estimate ? `约 ${short(d.estimate)}` : (session ? short(session.total.low) : '—');
        if (keyLimit) keyLimit.textContent = d?.budget ? short(d.budget) : '—';
        if (keyRemaining) keyRemaining.textContent = '待确认';
        if (keyTakeaway) keyTakeaway.textContent = 'ℹ 当前主要依赖本地估算或待服务端返回实际统计，暂不计算精确剩余空间。';
      }
    }

    if (el('speed-summary')) {
      const spBadge = el('speed-badge');
      const spVal = el('speed-val');
      const spDur = el('speed-duration');
      const spTtft = el('speed-ttft');
      const spTokens = el('speed-tokens');
      const spTakeaway = el('speed-takeaway');

      if (sp?.tps != null) {
        if (spBadge) {
          if (sp.tps >= 80) { spBadge.textContent = '极速'; spBadge.className = 'key-pill pill-good'; }
          else if (sp.tps >= 35) { spBadge.textContent = '流畅'; spBadge.className = 'key-pill pill-good'; }
          else if (sp.tps >= 15) { spBadge.textContent = '良好'; spBadge.className = 'key-pill pill-warn'; }
          else { spBadge.textContent = '偏慢'; spBadge.className = 'key-pill pill-danger'; }
        }
        if (spVal) spVal.textContent = `${sp.tps} tok/s`;
        if (spDur) spDur.textContent = sp.duration ? `${sp.duration}s` : '—';
        if (spTtft) spTtft.textContent = sp.ttft ? `${sp.ttft}s` : '—';
        if (spTokens) spTokens.textContent = `${fmt(sp.outputTokens)} tok`;
        if (spTakeaway) {
          const modelStr = d?.model ? `（${d.model}）` : '';
          const streamInfo = sp.streamingTps ? `，纯流式传输达 ${sp.streamingTps} tok/s` : '';
          if (sp.ttft != null && sp.ttft >= 30 && (d?.cacheDropDetected || (d?.uncachedInput || 0) >= 150000)) {
            spTakeaway.textContent = `⚠ 本步首字等待达 ${sp.ttft}s，因缓存失效触发了全量重算（输出 ${sp.tps} tok/s，总耗时 ${sp.duration}s${modelStr}），建议立即执行 /compact。`;
          } else {
            spTakeaway.textContent = `✔ 输出${sp.tps >= 35 ? '流畅' : '平稳'}（${sp.tps} tok/s${streamInfo}），总耗时 ${sp.duration}s 内生成 ${fmt(sp.outputTokens)} tokens${modelStr}。`;
          }
        }
      } else {
        if (spBadge) { spBadge.textContent = state.requestBusy ? '计算中' : '待生成'; spBadge.className = 'key-pill pill-muted'; }
        if (spVal) spVal.textContent = '—';
        if (spDur) spDur.textContent = '—';
        if (spTtft) spTtft.textContent = '—';
        if (spTokens) spTokens.textContent = '—';
        if (spTakeaway) spTakeaway.textContent = 'ℹ 等待当前或下一次模型输出完成，将自动计算精确输出速度 (tok/s)、首字延迟与总耗时。';
      }
    }

    el('model').textContent = d?.model?.startsWith('MODEL_PLACEHOLDER') ? '模型标识：' + d.model : d?.model || '未返回模型信息';
    el('request-status').textContent = d?.exceeded ? '输入超限（已失败）' : d?.network ? '网络故障（非超限）' : d?.error ? '已失败' : d?.status === 'reported' ? '已返回实际统计' : d?.status === 'estimated' ? '只有本地估算' : '等待统计，未确认执行状态';
    el('actual').textContent = d?.actual != null ? token(d.actual) : d?.exceeded ? `>${fmt(d.serviceLimit || 0)}（实际总数未返回）` : '真实用量未知';
    if (d?.exceeded && !d.serviceLimit) el('actual').textContent = '已超限；实际数值未知';
    el('estimate').textContent = d?.estimate ? `约 ${fmt(d.estimate)} · ${d.exceeded ? '已证实低估' : '仅供参考'}` : '未提供';
    el('budget').textContent = token(d?.budget);
    el('service-limit').textContent = d?.serviceLimit ? `${fmt(d.serviceLimit)}（仅该次错误证据）` : '本次没有服务端限制证据';
    el('percent').textContent = d?.percent != null && !danger && !stale ? `${d.percent.toFixed(1)}%（非 1M 总容量）` : '不提供安全余量百分比';
    el('session-total').textContent = session ? range(session.total) + (incomplete ? ' ＋ 未知内容' : '') : state.scanError ? '扫描未完成' : '扫描中…';
    el('characters').textContent = session ? fmt(session.total.chars) : '—';
    for (const name of ['user', 'assistant', 'thinking', 'tools', 'summaries']) el(name).textContent = session ? range(session.groups[name]) : '—';
    el('system').textContent = session ? range({ low: (session.groups.system?.low || 0) + (session.groups.definitions?.low || 0), high: (session.groups.system?.high || 0) + (session.groups.definitions?.high || 0) }) : '—';
    el('attachment-total').textContent = session ? range(session.attachmentTotal) + (incomplete ? ' ＋ 未知' : '') : '—';
    el('steps').textContent = session ? `${fmt(session.steps)} 条；${session.userMessages} 条用户消息／${session.assistantMessages} 条回复` : '尚未完成全量读取';
    const showScanBusy = state.scanBusy && !state.scanSilent;
    el('coverage').textContent = session ? `${session.attachments.length} 个附件条目（${session.attachments.filter(f => f.source === 'user').length} 个上传、${session.attachments.filter(f => f.source === 'assistant').length} 个模型/工具输出）；${session.attachments.filter(f => f.chars > 0).length} 个已读到文本，${session.unknownFiles} 个含未计内容。${showScanBusy ? ' 正在重新扫描…' : ''}${state.scanError ? ' 最近重扫失败，当前为旧结果：' + state.scanError : ''}` : state.scanError || '正在扫描整段归档，不依赖页面已加载的聊天条数。';
    el('updated').textContent = `请求统计 ${state.requestAt ? new Date(state.requestAt).toLocaleTimeString() : '未读取'} · 全量扫描 ${state.scan ? new Date(state.scan.scannedAt).toLocaleTimeString() : '未完成'}`;
    el('refresh').disabled = showScanBusy;
  }

  function resolveSessionCsrfToken() {
    const direct = String(window.__APP_CONFIG__?.csrfToken || '').trim();
    if (direct) return direct;
    try {
      return String(localStorage.getItem('agy_session_csrf_token') || '').trim();
    } catch {
      return '';
    }
  }

  async function requestPoll(generation, id) {
    state.requestBusy = true;
    const startedAt = Date.now();
    const controller = new AbortController(); state.controllers.add(controller);
    const timeoutMs = state.count > 0 ? 12000 : 25000;
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const csrf = resolveSessionCsrfToken(); if (!csrf) throw new Error('后台尚未就绪');
      const offset = Math.max(0, state.count - 3);
      const response = await fetch('/exa.language_server_pb.LanguageServerService/GetCascadeTrajectoryGeneratorMetadata', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Connect-Protocol-Version': '1', 'x-codeium-csrf-token': csrf }, body: JSON.stringify({ cascadeId: id, generatorMetadataOffset: offset, includeMessages: false }), signal: controller.signal });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json(); if (generation !== state.generation || state.disposed) return;
      const rows = data.generatorMetadata || [];
      const prevGenCount = state.count;
      state.count = rows.length ? offset + rows.length : 0;
      if (!state.sessionCallsMap) state.sessionCallsMap = new Map();
      const parsedCalls = [];
      for (let i = 0; i < rows.length; i++) {
        const call = parseGeneratorCall ? parseGeneratorCall(rows[i], id, 'desktop') : null;
        if (call && call.callId) {
          state.sessionCallsMap.set(call.callId, call);
          parsedCalls.push(call);
        }
      }
      state.sessionCalls = Array.from(state.sessionCallsMap.values());
      state.sessionCostTotal = state.sessionCalls.reduce((sum, c) => sum + (c.isPriced ? (c.costUSD || 0) : 0), 0);
      if (parsedCalls.length) {
        if (!state.reportedFinalCallIds) state.reportedFinalCallIds = new Set();
        if (!state.reportedFinalCallOutputs) state.reportedFinalCallOutputs = new Map();
        const callsToReport = [];
        for (const call of parsedCalls) {
          if (call && call.status === 'final' && call.callId) {
            const lastOutput = state.reportedFinalCallOutputs.get(call.callId);
            const currentOutput = call.outputTokens || 0;
            if (!state.reportedFinalCallIds.has(call.callId) || (lastOutput != null && currentOutput > lastOutput)) {
              callsToReport.push(call);
            }
          }
        }
        if (callsToReport.length) {
          for (const call of callsToReport) {
            state.reportedFinalCallIds.add(call.callId);
            state.reportedFinalCallOutputs.set(call.callId, call.outputTokens || 0);
          }
          void recordModelCallsRemote(callsToReport);
        }
      }
      let latestVal = null;
      let latestIdx = -1;
      for (let i = rows.length - 1; i >= 0; i--) {
        const value = summarize(rows[i]);
        if (value) { latestVal = withStepError(value, rows[i]); latestIdx = i; break; }
      }
      if (latestVal) {
        const hadPriorHighCache = rows.slice(0, Math.max(0, latestIdx)).some(r => {
          const s = summarize(r);
          return (s?.cached || 0) >= 50000;
        }) || (state.sessionCalls || []).slice(0, -1).some(c => (c?.cacheReadTokens || 0) >= 50000);
        const totalIn = Number(latestVal.input || 0);
        const uncachedIn = Number(latestVal.uncachedInput ?? Math.max(0, totalIn - Number(latestVal.cached || 0)));
        const hitRate = latestVal.cacheHitRate;
        latestVal.cacheDropDetected = Boolean(
          totalIn >= 150000 && hitRate != null && hitRate < 25 && (hadPriorHighCache || uncachedIn >= 240000)
        );
        latestVal.cacheCliffRisk = (latestVal.actual || 0) >= 328000
          ? 'critical'
          : ((latestVal.actual || 0) >= 240000 ? 'warn' : 'none');
        latestVal.runtimeBudget = latestVal.budget || null;
        try {
          const cp = window.__AGContextMeterSettings?.customPlan;
          if (cp && typeof cp === 'object') {
            let customLim = 0;
            if (cp.contextScopeMode !== 'per_model') {
              if (cp.contextUnifiedPreference?.mode === 'fixed' && Number(cp.contextUnifiedPreference.limitTokens) > 0) {
                customLim = Math.round(Number(cp.contextUnifiedPreference.limitTokens));
              }
            } else if (cp.contextPreferences && typeof cp.contextPreferences === 'object') {
              const cands = [latestVal.modelId, latestVal.modelRaw, latestVal.model].map(v => String(v || '').trim().toLowerCase()).filter(Boolean);
              for (const [k, ent] of Object.entries(cp.contextPreferences)) {
                if (!ent || ent.mode !== 'fixed' || !(Number(ent.limitTokens) > 0)) continue;
                const ek = [k, ent.modelId, ent.label].map(v => String(v || '').trim().toLowerCase()).filter(Boolean);
                if (cands.some(c => ek.includes(c))) { customLim = Math.round(Number(ent.limitTokens)); break; }
              }
            }
            if (customLim > 0) {
              latestVal.budget = customLim;
              if (latestVal.actual != null && !latestVal.exceeded) {
                latestVal.percent = (latestVal.actual / customLim) * 100;
              }
            }
          }
        } catch {}
        const matchedRow = latestIdx >= 0 ? rows[latestIdx] : null;
        let matchedMaxStepIdx = -1;
        const rawStepCandidates = Array.isArray(matchedRow?.stepIndices) && matchedRow.stepIndices.length > 0
          ? matchedRow.stepIndices
          : ((matchedRow?.stepIndex != null && matchedRow.stepIndex !== '') || (matchedRow?.step_index != null && matchedRow.step_index !== '')
            ? [matchedRow.stepIndex ?? matchedRow.step_index]
            : []);
        const validMatchedSteps = rawStepCandidates
          .filter((v) => v !== null && v !== '' && typeof v !== 'boolean')
          .map(Number)
          .filter((n) => Number.isFinite(n) && n >= 0);
        if (validMatchedSteps.length > 0) {
          matchedMaxStepIdx = Math.max(...validMatchedSteps);
          latestVal.stepCount = matchedMaxStepIdx + 1;
        }
        latestVal.speedStepIndex = latestVal.speed ? matchedMaxStepIdx : -1;
        latestVal.speedCreatedAtMs = 0;
        latestVal.speedUsageSignature = '';
        latestVal.metaMaxStepIndex = matchedMaxStepIdx;
        latestVal.exactUsageStepIndex = matchedMaxStepIdx;
        latestVal.updatedAtMs = Date.now();
        const pf = state.postCompactFloor;
        const curExact = typeof state.latest?.exactUsageStepIndex === 'number' ? state.latest.exactUsageStepIndex : -1;
        const pfExact = (pf && pf.route === id && typeof pf.latest?.exactUsageStepIndex === 'number') ? pf.latest.exactUsageStepIndex : -1;
        const knownExact = Math.max(curExact, pfExact);
        const knownStepCount = Math.max(Number(state.latest?.stepCount || 0), pf && pf.route === id ? Number(pf.latest?.stepCount || 0) : 0);
        const rowHasTrailingScanSteps = matchedMaxStepIdx >= 0 && matchedMaxStepIdx === knownExact && knownStepCount > matchedMaxStepIdx + 1;
        const rowProvenAfterCp = Boolean(
          pf && pf.route === id && matchedMaxStepIdx >= 0 && pf.lastCheckpointStepIdx >= 0 &&
          matchedMaxStepIdx > pf.lastCheckpointStepIdx && matchedMaxStepIdx >= knownExact && !rowHasTrailingScanSteps
        );
        const sameScannedUnindexed = matchedMaxStepIdx < 0 && state.scanGeneratorCount >= 0 && state.count <= state.scanGeneratorCount && Number(state.latest?.stepCount) > 0;
        const rowBehindKnownStep = (knownExact >= 0 && (matchedMaxStepIdx < 0 || matchedMaxStepIdx < knownExact || rowHasTrailingScanSteps)) || sameScannedUnindexed;
        const rowPredatesFloorCp = Boolean(pf && pf.route === id && matchedMaxStepIdx >= 0 && pf.lastCheckpointStepIdx >= 0 && matchedMaxStepIdx <= pf.lastCheckpointStepIdx);
        let adoptedLatest = false;
        if (rowBehindKnownStep) {
          if (pf && pf.route === id && state.count > pf.generatorCount) pf.generatorCount = state.count;
          if (pf && pf.route === id && pf.latest && pfExact >= curExact) state.latest = pf.latest;
        } else if (pf && pf.route === id && !rowProvenAfterCp && (rowPredatesFloorCp || (matchedMaxStepIdx < 0 && pf.lastCheckpointStepIdx >= 0 && knownExact > pf.lastCheckpointStepIdx) || (state.count <= pf.generatorCount && (latestVal.actual || 0) > ((pf.latest?.actual || 0) + 5000)))) {
          if ((rowPredatesFloorCp || matchedMaxStepIdx < 0) && state.count > pf.generatorCount) pf.generatorCount = state.count;
          state.latest = pf.latest;
        } else {
          if (pf && (rowProvenAfterCp || state.count > pf.generatorCount)) state.postCompactFloor = null;
          state.latest = latestVal;
          adoptedLatest = true;
        }
        if (adoptedLatest) state.requestAt = Date.now();
      } else {
        state.requestAt = Date.now();
      }
      state.requestError = '';
      state.lastPollOkAt = Date.now();
      // 当 generatorMetadata 未新增时（例如 /compact 仅追加 CHECKPOINT 步骤），定期对已知尾部步骤做 O(1) 轻量探测
      const pollKnownStepCount = Math.max(
        Number(state.latest?.stepCount || 0),
        Number(state.scan?.session?.steps || 0),
        Number(state.postCompactFloor?.latest?.stepCount || 0)
      );
      const latestAdopted = Boolean(latestVal && state.latest === latestVal);
      if (typeof document !== 'undefined' && !document.hidden && !state.scanBusy && pollKnownStepCount > 0 && (Date.now() - (state.lastTailCpCheckAt || 0)) >= 6000 && (!latestAdopted || state.count <= prevGenCount)) {
        state.lastTailCpCheckAt = Date.now();
        void (async () => {
          const cpCtrl = new AbortController();
          state.controllers.add(cpCtrl);
          const cpTimer = setTimeout(() => cpCtrl.abort(), 3500);
          try {
            let tailCursor = Math.max(0, pollKnownStepCount - 1);
            let foundCompletedCpIdx = -1;
            for (let page = 0; page < 3; page++) {
              const tailResp = await fetch('/exa.language_server_pb.LanguageServerService/GetCascadeTrajectorySteps', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Connect-Protocol-Version': '1', 'x-codeium-csrf-token': csrf },
                body: JSON.stringify({ cascadeId: id, stepOffset: tailCursor, trajectoryVerbosity: 3 }),
                signal: cpCtrl.signal
              });
              if (!tailResp?.ok) break;
              const tailData = await tailResp.json().catch(() => null);
              if (generation !== state.generation || state.disposed) return;
              const tailSteps = Array.isArray(tailData?.steps) ? tailData.steps : [];
              if (!tailSteps.length) break;
              for (let si = tailSteps.length - 1; si >= 0; si--) {
                const st = tailSteps[si];
                const isCp = Boolean(st && typeof st === 'object' && ((st.checkpoint && typeof st.checkpoint === 'object') || /CHECKPOINT/i.test(String(st.type || ''))));
                if (!isCp || st.checkpoint?.modelSummarizationFailed === true) continue;
                const rawStatus = String(st.status || st.metadata?.status || '').trim().toUpperCase();
                if (rawStatus && /(?:^|_)(?:RUNNING|PENDING|GENERATING|IN_PROGRESS|STREAMING|QUEUED|ERROR|FAILED|CANCELED|CANCELLED|ABORTED)$/.test(rawStatus)) continue;
                foundCompletedCpIdx = Math.max(foundCompletedCpIdx, tailCursor + si);
                break;
              }
              tailCursor += tailSteps.length;
              if (tailSteps.length < 20) break;
            }
            const knownCpIdx = Math.max(
              typeof state.latest?.lastCheckpointStepIdx === 'number' ? state.latest.lastCheckpointStepIdx : -1,
              typeof state.scan?.latest?.lastCheckpointStepIdx === 'number' ? state.scan.latest.lastCheckpointStepIdx : -1,
              typeof state.postCompactFloor?.lastCheckpointStepIdx === 'number' ? state.postCompactFloor.lastCheckpointStepIdx : -1
            );
            const curExactStep = typeof state.latest?.exactUsageStepIndex === 'number' ? state.latest.exactUsageStepIndex : -1;
            if (foundCompletedCpIdx >= 0 && foundCompletedCpIdx > Math.max(knownCpIdx, curExactStep) && !state.scanBusy) {
              void scan(generation, id, false, { bypassShortCache: true, silent: true });
            }
          } catch {}
          finally { clearTimeout(cpTimer); state.controllers.delete(cpCtrl); }
        })();
      }
    } catch (e) {
      if (generation === state.generation && !state.disposed && !(state.requestAt > startedAt && state.latest)) {
        state.requestError = e.name === 'AbortError' ? '读取超时' : e.message;
      }
    }
    finally { clearTimeout(timeout); state.controllers.delete(controller); if (generation === state.generation && !state.disposed) { state.requestBusy = false; state.requestNext = Date.now() + (document.hidden ? 15000 : 3000); render(); } }
  }

  async function scan(generation, id, force = false, scanOpts = {}) {
    const isSilent = Boolean(scanOpts?.silent);
    state.scanBusy = true;
    state.scanSilent = isSilent;
    if (!isSilent) render();
    try {
      let result;
      if (window.contextMeterAPI?.scan) {
        result = (scanOpts && Object.keys(scanOpts).length > 0)
          ? await window.contextMeterAPI.scan(id, force, scanOpts)
          : await window.contextMeterAPI.scan(id, force);
      } else if (window.__AGContextMeterLive) {
        const live = window.__AGContextMeterLive, controller = new AbortController(); state.controllers.add(controller);
        const timeout = setTimeout(() => controller.abort(), 180000);
        try { const response = await fetch(`http://127.0.0.1:${live.port}/scan`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-AG-Context-Token': live.token }, body: JSON.stringify({ id, force, bypassShortCache: Boolean(scanOpts?.bypassShortCache) }), signal: controller.signal }); if (!response.ok) throw new Error('刷新会话统计失败（不影响当前对话），稍后将自动重试'); result = await response.json(); }
        finally { clearTimeout(timeout); state.controllers.delete(controller); }
      } else throw new Error('完整重启 Antigravity 后启用附件扫描');
      if (generation !== state.generation || state.disposed) return;
      if (!result?.ok) throw new Error(result?.error || '扫描未返回有效结果');
      state.scan = result.data; state.scanError = '';
      const genCount = Number(result.data.generatorCount);
      if (Number.isFinite(genCount) && genCount > state.count) {
        state.count = genCount;
      }
      const scanLat = result.data.latest;
      const curExact = typeof state.latest?.exactUsageStepIndex === 'number' ? state.latest.exactUsageStepIndex : -1;
      const scanExact = typeof scanLat?.exactUsageStepIndex === 'number' ? scanLat.exactUsageStepIndex : -1;
      const scanCp = typeof scanLat?.lastCheckpointStepIdx === 'number' ? scanLat.lastCheckpointStepIdx : -1;
      const staleCompactScan = Boolean(
        scanLat?.compressionDetected && scanCp >= 0 && curExact > scanCp &&
        (scanExact < 0 || curExact > scanExact || (curExact === scanExact && !state.latest?.compressionDetected))
      );
      const scanBehindCur = scanExact >= 0 && curExact >= 0 && scanExact < curExact;
      const scanBlockedByFloor = Boolean(state.postCompactFloor && state.postCompactFloor.route === id && state.postCompactFloor.lastCheckpointStepIdx >= 0 && scanExact < 0 && !scanLat?.compressionDetected);
      if (!staleCompactScan && scanLat?.compressionDetected && scanLat?.postCompactAtGeneratorCount != null) {
        state.scanGeneratorCount = Number.isFinite(genCount) ? Math.max(genCount, state.count) : state.count;
        state.postCompactFloor = { route: id, generatorCount: scanLat.postCompactAtGeneratorCount, lastCheckpointStepIdx: scanCp, latest: scanLat };
        state.latest = scanLat;
        state.requestAt = result.data.scannedAt || Date.now();
        state.lastPollOkAt = Date.now();
        state.requestError = '';
      } else if (!staleCompactScan && !scanBehindCur && !scanBlockedByFloor && scanLat && (scanExact > curExact || result.data.scannedAt >= state.requestAt)) {
        state.scanGeneratorCount = Number.isFinite(genCount) ? Math.max(genCount, state.count) : state.count;
        if (state.postCompactFloor && state.postCompactFloor.route === id && scanExact > state.postCompactFloor.lastCheckpointStepIdx) state.postCompactFloor = null;
        state.latest = scanLat;
        state.requestAt = Math.max(state.requestAt, result.data.scannedAt || Date.now());
        state.lastPollOkAt = Date.now();
        state.requestError = '';
      }
      state.latest = withStepError(state.latest);
      renderFiles(result.data.session);
    } catch (e) {
      if (generation === state.generation && !state.disposed) {
        const rawErrMsg = String(e?.message || '').trim();
        state.scanError = (!rawErrMsg || /^(?:Failed to fetch|NetworkError|Load failed|AbortError|TypeError|HTTP\s*\d+)/i.test(rawErrMsg))
          ? '刷新会话统计失败（不影响当前对话），稍后将自动重试'
          : rawErrMsg;
      }
    }
    finally {
      if (generation === state.generation && !state.disposed) {
        state.scanBusy = false;
        state.scanSilent = false;
        const stepCntNow = Number(state.scan?.latest?.stepCount || state.scan?.session?.steps || state.latest?.stepCount || 0);
        const fgScanIntervalMs = stepCntNow >= 1000 ? 180000 : 20000;
        state.scanNext = Date.now() + (document.hidden ? Math.max(60000, fgScanIntervalMs) : (state.scanError && !state.scan ? 4000 : fgScanIntervalMs));
        render();
      }
    }
  }

  let lastHistorySync = 0;
  function tick() {
    if (!state.disposed && !host.isConnected) {
      ensureHostDocked();
    } else if (!state.disposed) {
      enforceMarketplaceAvoidance();
    }
    const id = route();
    if (id !== state.route) {
      for (const controller of state.controllers) controller.abort(); state.controllers.clear(); state.generation++;
      if (state.sessionCallsMap) state.sessionCallsMap.clear();
      if (state.reportedFinalCallIds) state.reportedFinalCallIds.clear();
      if (state.reportedFinalCallOutputs) state.reportedFinalCallOutputs.clear();
      Object.assign(state, {
        route: id, count: 0, scanGeneratorCount: -1, latest: null, postCompactFloor: null, sessionCalls: [], sessionCostTotal: 0,
        requestAt: 0, lastPollOkAt: 0, lastTailCpCheckAt: 0, requestError: '', requestBusy: false, requestNext: 0,
        scanBusy: false, scanSilent: false, scanNext: 0, scanError: '', scan: null,
        reportedFinalCallIds: state.reportedFinalCallIds || new Set(),
        reportedFinalCallOutputs: state.reportedFinalCallOutputs || new Map()
      });
      toggle(false); hideContextTooltip(); renderFiles(null); render();
      void syncTokenHistoryFromHost(false);
    }
    if (id && !state.requestBusy && Date.now() >= state.requestNext) void requestPoll(state.generation, id);
    if (id && !state.scanBusy && Date.now() >= state.scanNext) void scan(state.generation, id, false, { silent: Boolean(state.scan) });
    const isTokensOpen = Boolean(typeof el === 'function' && el('panel-tokens') && !el('panel-tokens').hidden);
    const historySyncIntervalMs = (typeof document !== 'undefined' && document.hidden)
      ? 120000
      : (isTokensOpen ? 30000 : 60000);
    if (Date.now() - lastHistorySync > historySyncIntervalMs) {
      lastHistorySync = Date.now();
      void syncTokenHistoryFromHost(false);
    }
  }

  const timer = setInterval(tick, 500);
  /* @INSERT_SUITE_SETTINGS_MODULE */
  globalThis.__AGContextMeter = window.__AGContextMeter = {
    version: typeof METER_VERSION !== 'undefined' ? METER_VERSION : '0.8.2',
    ensureAlive: () => {
      if (state.disposed) return false;
      ensureHostDocked();
      render();
      return true;
    },
    theme: () => resolveTheme(),
    setTheme: mode => {
      currentThemeMode = mode;
      try { localStorage.setItem('ag_theme_mode', mode); } catch {}
      applyTheme();
      if (typeof syncSettingsThemePills === 'function') syncSettingsThemePills();
      if (typeof dispatchSuitePrefsChanged === 'function') dispatchSuitePrefsChanged();
      if (typeof saveSuiteUiPrefs === 'function') void saveSuiteUiPrefs({ themeMode: mode });
    },
    getCustomColors: () => ({ ...customColors }),
    setCustomColor,
    resetCustomColors,
    resetHeatmapLevels,
    getHeatPreset: () => heatPreset,
    setHeatPreset,
    getHeatPalette: () => getEffectiveHeatmapScale(),
    getActivePickerSlot: () => activePickerSlot,
    openColorPicker,
    closeColorPicker,
    applyTokenHistoryPayload,
    applyPickerHex,
    setTokenHistoryForTest: payload => applyTokenHistoryPayload(payload),
    getPlanDetailExpanded: () => planDetailExpanded,
    setPlanDetailExpanded,
    switchTokenView,
    switchHeatView: view => switchHeatView(view),
    getActiveHeatView: () => activeHeatView,
    renderHeatmapMonthly: () => renderHeatmapMonthly(),
    renderHeatmapYearly: () => renderHeatmapYearly(),
    checkUpdate: manual => checkAppUpdate(manual),
    applyUpdate: () => applyAppUpdate(),
    getLatestRelease: () => cachedLatestRelease,
    openGithubRepo: path => openGithubRepo(path),
    updateHeatTabThumb: () => updateHeatTabThumb(),
    getPlanSettings: () => ({
      tierKey: ANTIGRAVITY_TOKEN_DATA.planStatus?.tierKey || null,
      tierName: ANTIGRAVITY_TOKEN_DATA.planStatus?.tierName || '未知',
      planTierOverride: ANTIGRAVITY_TOKEN_DATA.planStatus?.planTierOverride || null,
      ultraSubTier: ANTIGRAVITY_TOKEN_DATA.planStatus?.ultraSubTier || null,
      country: ANTIGRAVITY_TOKEN_DATA.planStatus?.country || '未知',
      subscriptionRegion: ANTIGRAVITY_TOKEN_DATA.planStatus?.subscriptionRegion || ANTIGRAVITY_TOKEN_DATA.planStatus?.region || '未知',
      region: ANTIGRAVITY_TOKEN_DATA.planStatus?.region || '未知',
      currency: ANTIGRAVITY_TOKEN_DATA.planStatus?.currency || 'USD',
      currencySymbol: ANTIGRAVITY_TOKEN_DATA.planStatus?.currencySymbol || '$',
      actualPricePaid: ANTIGRAVITY_TOKEN_DATA.planStatus?.actualPricePaid ?? null,
      lastSaveResult
    }),
    setCountry: val => applyDirectCountrySelection(val),
    setCurrency: val => applyDirectCurrencySelection(val),
    setUltraSubTier: val => applyDirectSubTierSelection(val),
    setPlanTierOverride: val => applyDirectTierSelection(val),
    isMarketplaceActiveForTest: () => isHostMarketplaceActive(),
    restoreSettingsFromHost,
    openSettings: tab => openSuiteSettings(tab),
    getTerminalSettings: () => getSuiteTerminalSettings(),
    setTerminalSettings: (app, customPath, muxHost) => setSuiteTerminalSettings(app, customPath, muxHost),
    getCliSettings: () => getSuiteCliSettings(),
    setCliSettings: opts => setSuiteCliSettings(opts),
    getSupportedLocales: () => getSupportedLocales(),
    registerLocale: def => registerSuiteLocale(def),
    getLocale: () => getSuiteLocale(),
    setLocale: (code, opts) => setSuiteLocale(code, opts),
    getFeatureFlags: () => getSuiteFeatureFlags(),
    setFeatureFlags: (flags, opts) => setSuiteFeatureFlags(flags, opts),
    getQuickPrompts: () => getSuiteQuickPrompts(),
    setQuickPrompts: (list, opts) => setSuiteQuickPrompts(list, opts),
    resetQuickPrompts: () => resetSuiteQuickPrompts(),
    getQuickPool: () => getSuiteQuickPool(),
    setQuickPool: (partial, opts) => setSuiteQuickPool(partial, opts),
    toggleQuickPoolItem: (id, opts) => toggleSuiteQuickPoolItem(id, opts),
    getQuickBuiltinAutoSend: () => getSuiteQuickBuiltinAutoSend(),
    setQuickBuiltinAutoSend: (val, opts) => setSuiteQuickBuiltinAutoSend(val, opts),
    getContextDisplayPrefs: () => getContextDisplayPrefs(),
    setContextDisplayPrefs: (prefs, opts) => setContextDisplayPrefs(prefs, opts),
    getRemoteDisplayConfig: () => getRemoteDisplayConfig(),
    setRemoteDisplayConfig: cfg => setRemoteDisplayConfig(cfg),
    setHostElevated: flag => syncHostStackingElevation(Boolean(flag)),
    launchCli: opts => triggerLaunchCli(opts),
    getLastCliLaunchResult: () => lastCliLaunchResult,
    getTimelineWindow: () => {
      const w = computeTimelineWindow();
      return {
        firstUseDate: w.firstStr,
        winStart: formatLocalYmd(w.winStart),
        winEnd: formatLocalYmd(w.winEnd),
        totalDays: w.totalDays,
        canPrev: w.canPrev,
        canNext: w.canNext
      };
    },
    repositionPanelsForTest: () => positionFloatingPanels(),
    getLayoutMode: () => state.layoutMode,
    setAvailableWidthForTest: width => {
      const next = computeNextLayoutMode(width, state.layoutMode);
      applyLayoutMode(next);
      return state.layoutMode;
    },
    findTopRightClusterForTest: () => findTopRightCluster(),
    syncWindowControlsOverlayForTest: () => syncWindowControlsOverlay(),
    computeWindowControlsWidthForTest: el => computeWindowControlsWidth(el),
    invalidateAfterCompact: (cascadeId, compactInfo) => {
      if (state.disposed || !compactInfo || typeof compactInfo !== 'object') return false;
      const liveId = route();
      if (liveId && liveId !== state.route) tick();
      if (!state.route) return false;
      const norm = v => String(v || '').trim().split('/').pop() || '';
      if (cascadeId && norm(cascadeId) !== norm(state.route)) return false;
      const compactCpIdx = typeof compactInfo.lastCheckpointStepIdx === 'number' ? compactInfo.lastCheckpointStepIdx : (state.latest?.lastCheckpointStepIdx ?? -1);
      const curExactStep = typeof state.latest?.exactUsageStepIndex === 'number' ? state.latest.exactUsageStepIndex : (typeof state.latest?.metaMaxStepIndex === 'number' ? state.latest.metaMaxStepIndex : -1);
      if (compactCpIdx >= 0 && curExactStep > compactCpIdx) return false;
      const compactedUsed = Math.max(0, Math.round(Number(compactInfo.contextUsed ?? compactInfo.usedTokens ?? compactInfo.actual ?? 0) || 0));
      if (!compactedUsed) return false;
      const curActual = Number(state.latest?.actual ?? state.latest?.used ?? 0) || 0;
      const regrown = Number(compactInfo.compressionAfter || 0) > 0 && compactedUsed > Number(compactInfo.compressionAfter) + 50000;
      if (regrown) return false;
      const hasProvenNewerCp = compactCpIdx >= 0 && (curExactStep < 0 || compactCpIdx >= curExactStep);
      if (curActual > 0 && !state.latest?.compressionDetected && !(hasProvenNewerCp && compactInfo.compressionDetected && compactedUsed < curActual) && curActual <= compactedUsed + 5000) return false;
      const effBudget = Math.round(Number(compactInfo.contextLimit ?? compactInfo.limitTokens ?? state.latest?.budget ?? 512000) || 512000);
      const inTok = Math.max(0, Math.round(Number(compactInfo.inputTokens ?? 0) || 0));
      const cRead = Math.max(0, Math.round(Number(compactInfo.cacheReadTokens ?? 0) || 0));
      const outTok = Math.max(0, Math.round(Number(compactInfo.outputTokens ?? 0) || 0));
      const totalIn = (inTok + cRead) || compactedUsed;
      const postTps = Number(compactInfo.tokPerSec || 0) > 0 ? Number(Number(compactInfo.tokPerSec).toFixed(1)) : 0;
      const nextLatest = {
        ...(state.latest || {}),
        used: compactedUsed, actual: compactedUsed, estimate: compactedUsed, budget: effBudget,
        runtimeBudget: Number(compactInfo.runtimeBudget || state.latest?.runtimeBudget || 0) || null,
        physicalMaxTokens: Number(compactInfo.physicalMaxTokens || state.latest?.physicalMaxTokens || 0) || null,
        estimated: false, exceeded: false, network: false, error: '', errorClassification: { kind: 'none' },
        input: totalIn, cached: cRead, cacheCreation: 0, uncachedInput: inTok,
        cacheHitRate: typeof compactInfo.cacheHitRate === 'number' ? Number(compactInfo.cacheHitRate.toFixed(1)) : (totalIn > 0 ? Number(((cRead / totalIn) * 100).toFixed(1)) : 100),
        output: outTok,
        speed: postTps > 0 ? {
          tps: postTps, streamingTps: postTps, duration: Number(compactInfo.lastDurationSec || 0) || null,
          ttft: Number(compactInfo.ttftSec || 0) || null, streamingSec: null, outputTokens: outTok, thinkingTokens: 0, responseTokens: outTok
        } : null,
        speedStepIndex: postTps > 0 ? Math.max(0, Number(compactInfo.stepCount || 1) - 1) : -1,
        speedCreatedAtMs: 0, speedUsageSignature: '',
        metaMaxStepIndex: -1, exactUsageStepIndex: compactCpIdx,
        percent: effBudget > 0 ? (compactedUsed / effBudget) * 100 : null,
        model: compactInfo.modelDisplayName || state.latest?.model || '', modelId: compactInfo.modelId || state.latest?.modelId || null,
        status: 'reported', compressionDetected: true,
        compressionBefore: Number(compactInfo.compressionBefore || curActual || 0) || 0,
        compressionAfter: Number(compactInfo.compressionAfter || compactedUsed) || compactedUsed,
        compressionDrop: Math.max(0, Number(compactInfo.compressionDrop || ((compactInfo.compressionBefore || curActual || 0) - compactedUsed)) || 0),
        cacheDropDetected: false, cacheCliffRisk: compactedUsed >= 328000 ? 'critical' : (compactedUsed >= 240000 ? 'warn' : 'none'),
        postCompactAtGeneratorCount: state.count, lastCheckpointStepIdx: compactCpIdx,
        stepCount: Number(compactInfo.stepCount || state.latest?.stepCount || 0) || 0,
        updatedAtMs: Number(compactInfo.updatedAtMs || Date.now())
      };
      state.postCompactFloor = { route: state.route, generatorCount: state.count, lastCheckpointStepIdx: nextLatest.lastCheckpointStepIdx, latest: nextLatest };
      state.latest = nextLatest;
      state.requestAt = Date.now();
      state.lastPollOkAt = Date.now();
      state.requestError = '';
      render();
      return true;
    },
    refresh: () => {
      if (state.disposed) return false;
      const liveId = route();
      if (liveId && liveId !== state.route) tick();
      if (!state.route) return false;
      state.requestNext = 0;
      state.scanNext = 0;
      return Promise.allSettled([scan(state.generation, state.route, true), requestPoll(state.generation, state.route)]);
    },
    snapshot: () => ({ route: state.route, count: state.count, latest: state.latest, scan: state.scan, requestError: state.requestError, scanError: state.scanError, scanBusy: state.scanBusy, layoutMode: state.layoutMode, sessionCalls: state.sessionCalls, sessionCostTotal: state.sessionCostTotal }),
    dispose() {
      state.disposed = true;
      if (postRecordHistorySyncTimer) {
        clearTimeout(postRecordHistorySyncTimer);
        postRecordHistorySyncTimer = null;
      }
      for (const controller of state.controllers) controller.abort();
      clearInterval(timer);
      if (layoutRaf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(layoutRaf);
      syncHostStackingElevation(false);
      try { themeObserver?.disconnect(); } catch {}
      try { resizeObserver?.disconnect(); } catch {}
      if (domMutationThrottleTimer) { clearTimeout(domMutationThrottleTimer); domMutationThrottleTimer = null; }
      try { hostDomObserver?.disconnect(); } catch {}
      try {
        window.removeEventListener?.('resize', onWindowResize);
        window.removeEventListener?.('focus', onWindowFocus);
        window.removeEventListener?.('blur', onWindowBlur);
        window.removeEventListener?.('mousemove', onPointerMove);
        window.removeEventListener?.('mouseup', onPointerUp);
        navigator?.windowControlsOverlay?.removeEventListener?.('geometrychange', onWindowResize);
      } catch {}
      document.removeEventListener('click', outside);
      document.removeEventListener('keydown', escape);
      try { document.getElementById('ag-wco-spacer')?.remove?.(); } catch {}
      try { document.getElementById('ag-topbar-host-fix')?.remove?.(); } catch {}
      host.remove();
    }
  };
  el('plan-summary-price-badge')?.addEventListener?.('keydown', e => {
    if (e && (e.key === 'Enter' || e.key === ' ')) {
      e.preventDefault?.();
      el('plan-summary-price-badge')?.click?.();
    }
  });

  void restoreSettingsFromHost();
  render();
  tick();
})();

