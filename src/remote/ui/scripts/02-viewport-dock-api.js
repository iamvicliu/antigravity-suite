    function getLogicalScreenHeight() {
      const scr = typeof window !== 'undefined' ? window.screen : null;
      const sw = Number(scr && scr.width) || 0;
      const sh = Number(scr && scr.height) || 0;
      if (!sw || !sh) return 0;
      const isLandscape = (window.innerWidth || 0) > (window.innerHeight || 0);
      return isLandscape ? Math.min(sw, sh) : Math.max(sw, sh);
    }

    function measureSafeAreaInsetTop() {
      try {
        if (!appEl || typeof window.getComputedStyle !== 'function') return 0;
        return parseFloat(window.getComputedStyle(appEl).paddingTop) || 0;
      } catch {
        return 0;
      }
    }

    function computeLegacyStandaloneFullHeight(curH, kbOpen) {
      if (!isStandalonePwa || kbOpen) return 0;
      const safeTop = measureSafeAreaInsetTop();
      if (!(safeTop > 20)) return 0;
      const screenH = getLogicalScreenHeight();
      const winH = Number(window.innerHeight || curH || 0);
      if (!(screenH > winH)) return 0;
      const diff = screenH - winH;
      // 兼容旧版已固化 black-translucent 的 iOS 桌面图标：视口短缺约等于顶部状态栏高度（误差 <= 8px）时补偿至真实屏幕高度
      if (Math.abs(diff - safeTop) <= 8) {
        return Math.round(screenH);
      }
      return 0;
    }

    function getFullLayoutHeight() {
      const vvH = window.visualViewport ? window.visualViewport.height : 0;
      const winH = window.innerHeight || 0;
      const docH = document.documentElement?.clientHeight || 0;
      if (isStandalonePwa) {
        return Math.round(Math.max(vvH, winH, docH));
      }
      return Math.round(vvH || winH || docH);
    }

    let maxVvHeight = window.visualViewport ? window.visualViewport.height : window.innerHeight;
    let lockedModalBaseH = getFullLayoutHeight();
    let lastLayoutWidth = window.innerWidth || 0;
    let lastTextBlurAt = 0;
    let activeShiftedSheet = null;
    let activeModalSheetShiftY = 0;
    let activeSheetLockedHeight = 0;
    let activeScrolledModalBody = null;
    let activeModalBodyScrollY = 0;
    let viewportSyncTimers = [];

    const desktopMq = typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width:860px) and (min-height:521px) and (hover:hover) and (pointer:fine)')
      : null;
    const wideWorkbenchMq = typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 1180px)')
      : null;
    const pointerFineHoverMq = typeof window.matchMedia === 'function'
      ? window.matchMedia('(hover: hover) and (pointer: fine)')
      : null;
    const pointerCoarseMq = typeof window.matchMedia === 'function'
      ? window.matchMedia('(pointer: coarse)')
      : null;
    const hoverNoneMq = typeof window.matchMedia === 'function'
      ? window.matchMedia('(hover: none)')
      : null;
    const matchMediaSafe = (query) => {
      try {
        return Boolean(typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query)?.matches);
      } catch {
        return false;
      }
    };
    const isTouchOrMobileInputDevice = () => {
      if (matchMediaSafe('(hover: hover) and (pointer: fine)')) return false;
      if (matchMediaSafe('(pointer: coarse)') || matchMediaSafe('(hover: none)')) return true;
      const ua = String(typeof navigator !== 'undefined' ? (navigator.userAgent || '') : '');
      if (/Android|iPhone|iPad|iPod|Mobile|HarmonyOS|MicroMessenger/i.test(ua)) return true;
      if (typeof navigator !== 'undefined' && Number(navigator.maxTouchPoints || 0) > 1 && /Mac/i.test(String(navigator.platform || ''))) {
        return true;
      }
      return false;
    };
    const RESPONSIVE_PLACEHOLDER_INPUTS = [
      { id: 'input', desktop: '发消息… (Cmd/Ctrl + Enter 发送)', mobile: '发消息…' },
      { id: 'btw-input', desktop: '向当前对话提一个副问题… (Cmd/Ctrl + Enter 发送)', mobile: '向当前对话提一个副问题…' }
    ];
    function syncInputPlaceholders() {
      const compact = isTouchOrMobileInputDevice();
      const prefs = typeof getLocalRemotePrefs === 'function' ? getLocalRemotePrefs() : null;
      const mode = prefs?.placeholderMode || 'auto';
      const customText = String(prefs?.placeholderCustom || '').trim();
      const enterSends = prefs?.sendKeyMode === 'enter';
      const resolvePlaceholder = (el, fallbackDesktop, fallbackMobile, isMainInput) => {
        if (mode === 'hidden') return '';
        const mobileText = el?.getAttribute?.('data-placeholder-mobile') || fallbackMobile;
        if (mode === 'compact') return mobileText;
        if (mode === 'custom') return isMainInput ? (customText || mobileText) : mobileText;
        if (compact) return mobileText;
        const desktopBase = el?.getAttribute?.('data-placeholder-desktop') || fallbackDesktop;
        if (enterSends) {
          return desktopBase.replace(/\(Cmd\/Ctrl \+ Enter 发送\)/, '(Enter 发送)');
        }
        return desktopBase;
      };
      for (const item of RESPONSIVE_PLACEHOLDER_INPUTS) {
        const el = $(item.id);
        if (!el) continue;
        const nextPh = resolvePlaceholder(el, item.desktop, item.mobile, item.id === 'input');
        if (el.getAttribute?.('placeholder') !== nextPh) {
          el.setAttribute?.('placeholder', nextPh);
        }
      }
      try {
        document.querySelectorAll?.('[data-placeholder-mobile][data-placeholder-desktop]')?.forEach?.((el) => {
          if (el.id === 'input' || el.id === 'btw-input') return;
          const nextPh = resolvePlaceholder(
            el,
            el.getAttribute('data-placeholder-desktop') || '',
            el.getAttribute('data-placeholder-mobile') || '',
            false
          );
          if (nextPh !== null && el.getAttribute('placeholder') !== nextPh) {
            el.setAttribute('placeholder', nextPh);
          }
        });
      } catch {}
      return !compact;
    }
    const isDesktopLayout = () => {
      if (desktopMq) return desktopMq.matches;
      const fine = typeof window.matchMedia === 'function' && window.matchMedia('(pointer:fine)').matches;
      return window.innerWidth >= 860 && window.innerHeight > 520 && (fine || Number(navigator.maxTouchPoints || 0) <= 1);
    };

    const LEFT_DOCK_STORAGE_KEY = 'ag_remote_left_dock_v1';
    const RIGHT_DOCK_STORAGE_KEY = 'ag_remote_right_dock_v1';
    function readStoredDockPref(key) {
      try {
        const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
        if (raw === '1') return true;
        if (raw === '0') return false;
        return null;
      } catch {
        return null;
      }
    }
    function writeStoredDockPref(key, val) {
      try {
        if (typeof localStorage !== 'undefined') localStorage.setItem(key, val ? '1' : '0');
      } catch {}
    }
    let leftDockPref = readStoredDockPref(LEFT_DOCK_STORAGE_KEY);
    let rightDockPref = readStoredDockPref(RIGHT_DOCK_STORAGE_KEY);

    function getViewportDims() {
      const w = Number(window.innerWidth || document.documentElement?.clientWidth || 0) || 0;
      const h = Number(window.innerHeight || document.documentElement?.clientHeight || 0) || 0;
      return { w, h };
    }

    function canDockLeftSidebar() {
      const { w, h } = getViewportDims();
      if (w > 0) return w >= 768 && (h <= 0 || h >= 520);
      return isDesktopLayout();
    }

    function isLeftSidebarDocked() {
      if (!canDockLeftSidebar()) return false;
      if (leftDockPref !== null) return leftDockPref;
      return isDesktopLayout();
    }

    function isWideDesktopWorkbench() {
      const { w } = getViewportDims();
      if (w > 0) return w >= 1180;
      return Boolean(wideWorkbenchMq?.matches);
    }

    function canDockRightSidebar() {
      const { w, h } = getViewportDims();
      if (w > 0) {
        const leftW = (isLeftSidebarDocked() && !document.body?.classList?.contains?.('sidebar-collapsed')) ? 268 : 0;
        if (w >= 1180) return (w - leftW) >= 660;
        if (w < 768 || (h > 0 && h < 520)) return false;
        return (w - leftW) >= 660;
      }
      return Boolean(wideWorkbenchMq?.matches);
    }

    function isRightSidebarDocked() {
      if (!canDockRightSidebar()) return false;
      if (rightDockPref !== null) return rightDockPref;
      return isWideDesktopWorkbench();
    }

    const DOCK_PIN_ICON_SVG = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>';

    function syncDockToggleButtonsUi() {
      const leftCap = canDockLeftSidebar();
      const leftDocked = isLeftSidebarDocked();
      const leftBtn = $('btn-left-dock-toggle');
      if (leftBtn) {
        leftBtn.hidden = !leftCap;
        leftBtn.classList?.toggle?.('is-pinned', leftDocked);
        leftBtn.setAttribute?.('aria-pressed', leftDocked ? 'true' : 'false');
        leftBtn.innerHTML = DOCK_PIN_ICON_SVG + '<span>' + (leftDocked ? '已常驻' : '常驻') + '</span>';
        leftBtn.title = leftDocked ? '取消左边栏常驻（切为悬浮抽屉）' : '固定左边栏为常驻分栏';
      }

      const rightCanShow = canDockLeftSidebar() || isWideDesktopWorkbench();
      const rightCap = canDockRightSidebar();
      const rightDocked = isRightSidebarDocked();
      for (const btnId of ['fv-dock-btn', 'btw-dock-btn', 'agents-dock-btn', 'waitq-dock-btn']) {
        const rb = $(btnId);
        if (!rb) continue;
        rb.hidden = !rightCanShow;
        rb.classList?.toggle?.('is-pinned', rightDocked);
        rb.setAttribute?.('aria-pressed', rightDocked ? 'true' : 'false');
        rb.setAttribute?.('aria-disabled', rightCap ? 'false' : 'true');
        rb.innerHTML = DOCK_PIN_ICON_SVG + '<span>' + (rightDocked ? '已常驻' : '常驻') + '</span>';
        rb.title = !rightCap
          ? '当前宽度不足三栏，收起左边栏或横屏后可常驻'
          : (rightDocked ? '取消右边栏常驻（切为悬浮抽屉）' : '固定右边栏为常驻分栏');
      }
    }

    let btwPanelOpen = false;
    let agentsPanelOpen = false;
    let waitqPanelOpen = false;

    function computeEffectiveDockedRightWidth(vw, leftW, kind) {
      const w = Number(vw) || 0;
      const lw = Number(leftW) || 0;
      const safeMaxWithLeft = w > 0 ? Math.max(300, w - lw - 360) : 680;
      if (kind === 'fv') {
        const rawFv = (typeof fvState !== 'undefined' && fvState?.sidebarWidth) ? Number(fvState.sidebarWidth) : 420;
        const desiredFv = Number.isFinite(rawFv) ? Math.max(300, Math.min(680, Math.round(rawFv))) : 420;
        const cssCap = w > 0 ? (lw > 0 ? safeMaxWithLeft : Math.max(300, w - 380)) : 680;
        return Math.min(desiredFv, cssCap);
      }
      const desiredSide = w > 0 ? Math.max(300, Math.min(380, w * 0.34)) : 340;
      return Math.min(desiredSide, safeMaxWithLeft);
    }

    function syncSidebarDockLayout() {
      const leftCap = canDockLeftSidebar();
      const leftDocked = isLeftSidebarDocked();
      const rightCap = canDockRightSidebar();
      const rightDocked = isRightSidebarDocked();
      const desktopFine = isDesktopLayout();
      const wideBench = isWideDesktopWorkbench();

      const fvOpen = Boolean($('file-viewer-backdrop') && !$('file-viewer-backdrop').hidden);
      const btwOpen = Boolean(btwPanelOpen && $('btw-backdrop') && !$('btw-backdrop').hidden);
      const agentsOpen = Boolean(agentsPanelOpen && $('agents-backdrop') && !$('agents-backdrop').hidden);
      const waitqOpen = Boolean(waitqPanelOpen && $('waitq-backdrop') && !$('waitq-backdrop').hidden);
      const anyRightOpen = fvOpen || btwOpen || agentsOpen || waitqOpen;

      const { w } = getViewportDims();
      const leftW = (leftDocked && !document.body?.classList?.contains?.('sidebar-collapsed')) ? 268 : 0;
      const rightW = (rightDocked && anyRightOpen)
        ? computeEffectiveDockedRightWidth(w, leftW, fvOpen ? 'fv' : 'side')
        : 0;
      const compactTopbar = Boolean((rightDocked && anyRightOpen) || (w > 0 && (w - leftW - rightW) < 680));

      if (document.body?.classList) {
        document.body.classList.toggle('left-dock-capable', leftCap);
        document.body.classList.toggle('left-sidebar-docked', leftDocked);
        document.body.classList.toggle('left-sidebar-float', desktopFine && !leftDocked);
        document.body.classList.toggle('right-dock-capable', rightCap);
        document.body.classList.toggle('right-sidebar-docked', rightDocked);
        document.body.classList.toggle('right-sidebar-float', wideBench && !rightDocked);
        document.body.classList.toggle('compact-topbar', compactTopbar);
      }

      if (leftDocked && $('drawer-backdrop')?.classList?.contains?.('open') && typeof closeDrawer === 'function') {
        closeDrawer();
      }
      syncDockToggleButtonsUi();
      syncInputPlaceholders();
      if (typeof syncSidebarA11y === 'function') syncSidebarA11y();
      if (typeof syncFvSidebarButtonsAndA11y === 'function') syncFvSidebarButtonsAndA11y();
    }

    function toggleLeftSidebarDock() {
      if (!canDockLeftSidebar()) return;
      const next = !isLeftSidebarDocked();
      leftDockPref = next;
      writeStoredDockPref(LEFT_DOCK_STORAGE_KEY, next);
      if (next) {
        document.body?.classList?.remove?.('sidebar-collapsed');
      } else if ($('drawer-backdrop')?.classList?.contains?.('open') && typeof closeDrawer === 'function') {
        closeDrawer();
      }
      syncSidebarDockLayout();
      if (typeof showToast === 'function') {
        showToast(next ? '已开启左边栏常驻分栏' : '左边栏已切换为悬浮抽屉');
      }
    }

    function toggleRightSidebarDock() {
      if (!canDockRightSidebar()) {
        if (typeof showToast === 'function') {
          showToast('当前宽度不足三栏，收起左边栏或旋转横屏后可常驻');
        }
        return;
      }
      const next = !isRightSidebarDocked();
      rightDockPref = next;
      writeStoredDockPref(RIGHT_DOCK_STORAGE_KEY, next);
      if (typeof fvState !== 'undefined') {
        const fvOpenNow = Boolean($('file-viewer-backdrop') && !$('file-viewer-backdrop').hidden);
        if (fvOpenNow) fvState.openedExplicitly = true;
        fvState.userClosedDesktop = !next && !fvOpenNow;
      }
      syncSidebarDockLayout();
      if (typeof showToast === 'function') {
        showToast(next ? '已开启右边栏常驻分栏' : '右边栏已切换为悬浮抽屉');
      }
    }

    function isTextEntryElement(el) {
      if (!el || el === document.body || el === document.documentElement) return false;
      const tag = String(el.tagName || '').toUpperCase();
      if (tag === 'TEXTAREA') return !el.disabled && !el.readOnly;
      if (tag === 'INPUT') {
        const type = String(el.type || 'text').toLowerCase();
        if (['button', 'checkbox', 'color', 'file', 'hidden', 'image', 'radio', 'range', 'reset', 'submit'].includes(type)) {
          return false;
        }
        return !el.disabled && !el.readOnly;
      }
      return Boolean(el.isContentEditable);
    }

    function getOpenModalBackdrop() {
      const projBackdrop = $('proj-modal-backdrop');
      if (projBackdrop && !projBackdrop.hidden) return projBackdrop;
      const sheetBackdrop = $('sheet-backdrop');
      if (sheetBackdrop && !sheetBackdrop.hidden) return sheetBackdrop;
      return null;
    }

    function clearScrollBodyOffset(bodyEl) {
      if (!bodyEl) return;
      // 仅移除临时 paddingBottom，保留 bodyEl.scrollTop 避免把用户手动滚动定位的已填输入框滚出视野
      bodyEl.style.paddingBottom = '';
    }

    function resetModalSheetShift() {
      if (activeShiftedSheet) {
        activeShiftedSheet.style.transform = '';
        activeShiftedSheet.style.height = '';
      }
      clearScrollBodyOffset(activeScrolledModalBody);
      const openBackdrop = getOpenModalBackdrop();
      const sheetEl = openBackdrop?.querySelector?.('.sheet');
      if (sheetEl) {
        if (sheetEl !== activeShiftedSheet) {
          sheetEl.style.transform = '';
          sheetEl.style.height = '';
        }
        const bodyEl = sheetEl.querySelector?.('.proj-modal-body');
        if (bodyEl && bodyEl !== activeScrolledModalBody) {
          clearScrollBodyOffset(bodyEl);
        }
      }
      activeShiftedSheet = null;
      activeModalSheetShiftY = 0;
      activeSheetLockedHeight = 0;
      activeScrolledModalBody = null;
      activeModalBodyScrollY = 0;
    }

    function computeModalSheetShiftY(metrics) {
      const rawTop = Number(metrics?.rawTop);
      const rawBottom = Number(metrics?.rawBottom);
      const sheetRawTop = metrics?.sheetRawTop !== undefined && metrics?.sheetRawTop !== null
        ? Number(metrics.sheetRawTop)
        : null;
      const vvTop = Number(metrics?.vvTop) || 0;
      const vvHeight = Number(metrics?.vvHeight) || 0;
      const safeTopGap = Number.isFinite(metrics?.safeTopGap) ? Number(metrics.safeTopGap) : 12;
      const safeBottomGap = Number.isFinite(metrics?.safeBottomGap) ? Number(metrics.safeBottomGap) : 14;
      const hasScrollBody = Boolean(metrics?.hasScrollBody);
      if (!Number.isFinite(rawTop) || !Number.isFinite(rawBottom) || !(vvHeight > 0)) return 0;

      const vvBottom = vvTop + vvHeight;
      const minTop = vvTop + safeTopGap;
      const maxBottom = vvBottom - safeBottomGap;
      const hasSheetTop = sheetRawTop !== null && Number.isFinite(sheetRawTop);
      const sheetTopOk = (!hasSheetTop || vvTop <= 0) ? true : (sheetRawTop >= minTop);

      // 只要聚焦输入框和弹窗顶边（在正向视觉偏移下）均已完整处于可视安全区内，严格禁止任何位移
      if (rawBottom <= maxBottom && rawTop >= minTop && sheetTopOk) return 0;

      const minShiftForSheetTop = hasSheetTop ? Math.ceil(minTop - sheetRawTop) : -Infinity;
      const minShiftForInputTop = Math.ceil(minTop - rawTop);
      const maxShiftForInputBottom = Math.floor(maxBottom - rawBottom);

      if (hasScrollBody) {
        if (rawBottom > maxBottom && minShiftForSheetTop <= 0) {
          return Math.max(maxShiftForInputBottom, minShiftForSheetTop);
        }
        const needDownShift = Math.max(0, hasSheetTop ? minShiftForSheetTop : 0, minShiftForInputTop);
        if (needDownShift > 0) return needDownShift;
        return Math.max(maxShiftForInputBottom, minShiftForSheetTop);
      }

      if (rawBottom > maxBottom) {
        return Math.max(maxShiftForInputBottom, minShiftForSheetTop, minShiftForInputTop);
      }
      const downTarget = Math.max(0, hasSheetTop ? minShiftForSheetTop : 0, minShiftForInputTop);
      return Math.max(minShiftForInputTop, Math.min(downTarget, Math.max(0, maxShiftForInputBottom)));
    }

    function syncModalKeyboardOffset() {
      const openBackdrop = getOpenModalBackdrop();
      const activeEl = document.activeElement;
      if (!openBackdrop || isDesktopLayout() || !isTextEntryElement(activeEl) || !openBackdrop.contains(activeEl)) {
        resetModalSheetShift();
        return;
      }
      const sheetEl = openBackdrop.querySelector('.sheet');
      if (!sheetEl || typeof activeEl.getBoundingClientRect !== 'function' || typeof sheetEl.getBoundingClientRect !== 'function') {
        resetModalSheetShift();
        return;
      }
      if (activeShiftedSheet && activeShiftedSheet !== sheetEl) {
        resetModalSheetShift();
      }
      const vv = window.visualViewport;
      const vvTop = vv ? (Number(vv.offsetTop) || 0) : 0;
      const vvHeight = vv ? (Number(vv.height) || window.innerHeight || 0) : (window.innerHeight || 0);
      const baseH = Math.max(maxVvHeight || 0, lockedModalBaseH || 0, window.innerHeight || 0);
      const kbLikelyOpen = Boolean(vv && ((baseH - vvHeight > 60) || vvTop > 2));
      if (!kbLikelyOpen) {
        resetModalSheetShift();
        return;
      }

      const scrollBody = sheetEl.querySelector('.proj-modal-body') || sheetEl.querySelector('.sheet-list') || null;
      const hasScrollBody = Boolean(scrollBody && scrollBody.contains(activeEl));
      const appliedShift = activeShiftedSheet === sheetEl ? activeModalSheetShiftY : 0;
      // 仅补偿本逻辑自身施加的滚动增量（activeModalBodyScrollY），不得叠加用户手动下滑的 scrollTop 导致偏移过大
      const bodyScroll = (hasScrollBody && activeScrolledModalBody === scrollBody) ? (Number(activeModalBodyScrollY) || 0) : 0;
      const sheetRect = sheetEl.getBoundingClientRect();
      const bodyRect = scrollBody && typeof scrollBody.getBoundingClientRect === 'function' ? scrollBody.getBoundingClientRect() : null;
      const rect = activeEl.getBoundingClientRect();

      const sheetRawTop = sheetRect.top - appliedShift;
      const sheetRawHeight = (activeShiftedSheet === sheetEl && activeSheetLockedHeight > 0) ? activeSheetLockedHeight : sheetRect.height;
      const bodyRawTop = bodyRect ? (bodyRect.top - appliedShift) : sheetRawTop;
      const rawTop = rect.top - appliedShift + bodyScroll;
      const rawBottom = rect.bottom - appliedShift + bodyScroll;
      const minTop = vvTop + 12;
      const maxBottom = vvTop + vvHeight - 14;
      const sheetTopOk = vvTop <= 0 ? true : (sheetRawTop >= minTop);

      if (rawBottom <= maxBottom && rawTop >= minTop && sheetTopOk) {
        resetModalSheetShift();
        return;
      }

      if (vvTop > 0 && (rawTop < minTop || !sheetTopOk) && typeof window.scrollTo === 'function') {
        try { window.scrollTo(0, 0); } catch {}
      }

      const nextShift = computeModalSheetShiftY({
        rawTop,
        rawBottom,
        sheetRawTop,
        vvTop,
        vvHeight,
        safeTopGap: 12,
        safeBottomGap: 14,
        hasScrollBody
      });

      const remainingOverlap = Math.max(0, Math.ceil((rawBottom + nextShift) - maxBottom));
      sheetEl.style.transform = nextShift ? ('translateY(' + nextShift + 'px)') : '';

      if (remainingOverlap > 0 && hasScrollBody) {
        if (sheetRawHeight > 0) {
          sheetEl.style.height = sheetRawHeight + 'px';
          activeSheetLockedHeight = sheetRawHeight;
        }
        const maxBodyScroll = Math.max(0, Math.floor(rawTop - bodyRawTop - 4));
        const targetScroll = Math.max(0, Math.min(remainingOverlap, maxBodyScroll));
        const prevApplied = activeScrolledModalBody === scrollBody ? (Number(activeModalBodyScrollY) || 0) : 0;
        const userBaseScroll = Math.max(0, (Number(scrollBody.scrollTop) || 0) - prevApplied);
        scrollBody.style.paddingBottom = (targetScroll + 28) + 'px';
        scrollBody.scrollTop = userBaseScroll + targetScroll;
        activeScrolledModalBody = scrollBody;
        activeModalBodyScrollY = targetScroll;
      } else {
        sheetEl.style.height = '';
        activeSheetLockedHeight = 0;
        clearScrollBodyOffset(activeScrolledModalBody);
        if (scrollBody && scrollBody !== activeScrolledModalBody) {
          clearScrollBodyOffset(scrollBody);
        }
        activeScrolledModalBody = null;
        activeModalBodyScrollY = 0;
      }

      activeShiftedSheet = (nextShift || remainingOverlap > 0) ? sheetEl : null;
      activeModalSheetShiftY = nextShift;
    }

    let prevSyncedViewportH = null;
    let prevKbOpenForComposer = null;

    function syncViewportHeight() {
      const vv = window.visualViewport;
      const curH = vv ? vv.height : (window.innerHeight || document.documentElement?.clientHeight || 0);
      const curW = window.innerWidth || 0;
      const desktop = isDesktopLayout();
      const activeEl = document.activeElement;
      const anyTextFocused = isTextEntryElement(activeEl);
      const openModal = getOpenModalBackdrop();
      const isRightDrawerInputFocused = !isRightSidebarDocked() && (activeEl === $('btw-input') || activeEl === $('waitq-project-input'));
      const isComposerFocused = !openModal && (activeEl === $('input') || isRightDrawerInputFocused || Boolean(activeEl?.closest?.('#approval-dock, #inline-prompt-host')));

      const recentlyBlurred = (Date.now() - lastTextBlurAt) < 380;
      if (!anyTextFocused && Math.abs(curW - lastLayoutWidth) > 2) {
        lastLayoutWidth = curW;
        maxVvHeight = curH;
        lockedModalBaseH = Math.round(curH);
      } else if (!anyTextFocused && curH > maxVvHeight) {
        maxVvHeight = curH;
      } else if (!anyTextFocused && !openModal && !recentlyBlurred && Math.abs((window.innerHeight || curH) - curH) <= 2 && curH > 0) {
        // Safari 底部工具栏重新出现导致 innerHeight 与 visualViewport.height 同步回落时，同步收敛 maxVvHeight 避免残留底部死区
        maxVvHeight = curH;
      }

      const refFullH = Math.max(maxVvHeight || 0, window.innerHeight || 0, lockedModalBaseH || 0);
      const kbLikelyActive = Boolean(vv && ((refFullH - curH > 60) || ((Number(vv.offsetTop) || 0) > 2)));
      const legacyFullH = computeLegacyStandaloneFullHeight(curH, kbLikelyActive);
      const freezeModalShrink = !desktop && (anyTextFocused || kbLikelyActive || recentlyBlurred);
      const modalCandH = isStandalonePwa ? Math.max(getFullLayoutHeight(), legacyFullH) : Math.round(curH || 0);
      if (desktop || !freezeModalShrink || modalCandH >= lockedModalBaseH) {
        lockedModalBaseH = modalCandH;
      }
      const modalBaseH = Math.max(lockedModalBaseH || 0, modalCandH);
      document.documentElement.style.setProperty('--modal-h', modalBaseH + 'px');

      const baseH = Math.max(maxVvHeight || 0, window.innerHeight || 0);
      const kbOpenForComposer = Boolean(!desktop && !openModal && vv && (baseH - curH > 60) && (isComposerFocused || !anyTextFocused));
      if (kbOpenForComposer) {
        const top = vv.offsetTop || 0;
        document.documentElement.style.height = '';
        document.body.style.bottom = 'auto';
        document.body.style.height = Math.round(curH) + 'px';
        document.documentElement.style.setProperty('--app-h', Math.round(curH) + 'px');
        document.body.style.transform = top ? 'translateY(' + top + 'px)' : '';
        appEl?.classList.add('kb-open');
        document.body?.classList?.add?.('kb-open');
      } else {
        if (legacyFullH > 0) {
          // 填平旧版 black-translucent WebClip 底部被裁掉的 59pt 死区
          document.documentElement.style.height = legacyFullH + 'px';
          document.body.style.bottom = 'auto';
          document.body.style.height = legacyFullH + 'px';
          document.documentElement.style.setProperty('--app-h', legacyFullH + 'px');
        } else {
          document.documentElement.style.height = '';
          document.body.style.bottom = '0';
          // 普通浏览器与新版 iOS 独立 PWA 在无键盘及键盘收起时均清除内联 height，让 position:fixed;inset:0;height:auto 严格贴满物理底边
          document.body.style.height = '';
          const appHeightPx = (!desktop && openModal && (anyTextFocused || kbLikelyActive || recentlyBlurred))
            ? modalBaseH
            : getFullLayoutHeight();
          document.documentElement.style.setProperty('--app-h', appHeightPx + 'px');
        }
        document.body.style.transform = '';
        appEl?.classList.remove('kb-open');
        document.body?.classList?.remove?.('kb-open');
      }
      const roundedCurH = Math.round(curH || 0);
      const viewportLayoutChanged = prevSyncedViewportH === null
        || Math.abs(roundedCurH - prevSyncedViewportH) > 1
        || kbOpenForComposer !== prevKbOpenForComposer;
      prevSyncedViewportH = roundedCurH;
      prevKbOpenForComposer = kbOpenForComposer;

      syncModalKeyboardOffset();
      if (typeof syncComposerTextareaHeight === 'function') syncComposerTextareaHeight();
      if (viewportLayoutChanged && typeof syncChatNavFloat === 'function') {
        syncChatNavFloat();
      }
      if (viewportLayoutChanged && !openModal && !isRightDrawerInputFocused && stickBottom) {
        if (typeof setMsgScrollTop === 'function') setMsgScrollTop(msgEl.scrollHeight);
        else msgEl.scrollTop = msgEl.scrollHeight;
      }
      if (typeof syncFloatingScrollBtns === 'function') syncFloatingScrollBtns();
    }

    function scheduleViewportSyncBurst() {
      for (const tid of viewportSyncTimers) clearTimeout(tid);
      viewportSyncTimers = [];
      for (const delay of [60, 180, 320]) {
        viewportSyncTimers.push(setTimeout(() => { syncViewportHeight(); }, delay));
      }
    }

    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', syncViewportHeight);
      window.visualViewport.addEventListener('scroll', syncViewportHeight);
    }
    window.addEventListener('resize', syncViewportHeight);
    document.addEventListener('focusin', (e) => {
      if (isTextEntryElement(e?.target || document.activeElement)) {
        syncViewportHeight();
        scheduleViewportSyncBurst();
      }
    });
    document.addEventListener('focusout', (e) => {
      if (isTextEntryElement(e?.target)) {
        lastTextBlurAt = Date.now();
        setTimeout(syncViewportHeight, 16);
        scheduleViewportSyncBurst();
      }
    });
    window.addEventListener('orientationchange', () => {
      const nextH = window.visualViewport ? window.visualViewport.height : window.innerHeight;
      maxVvHeight = nextH;
      lockedModalBaseH = Math.round(nextH || 0);
      lastLayoutWidth = window.innerWidth || 0;
      setTimeout(() => {
        const settledH = window.visualViewport ? window.visualViewport.height : window.innerHeight;
        maxVvHeight = settledH;
        lockedModalBaseH = Math.round(settledH || 0);
        lastLayoutWidth = window.innerWidth || 0;
        syncViewportHeight();
        if (typeof syncSidebarA11y === 'function') syncSidebarA11y();
        if (typeof syncChatNavFloat === 'function') syncChatNavFloat();
      }, 150);
    });
    syncViewportHeight();

    const markUserScrollIntent = () => {
      userScrollIntentUntil = Date.now() + 800;
    };
    msgEl.addEventListener('wheel', markUserScrollIntent, { passive: true });
    msgEl.addEventListener('touchstart', markUserScrollIntent, { passive: true });
    msgEl.addEventListener('touchmove', markUserScrollIntent, { passive: true });
    msgEl.addEventListener('pointerdown', markUserScrollIntent, { passive: true });

    msgEl.addEventListener('scroll', () => {
      const now = Date.now();
      const hasUserIntent = now <= userScrollIntentUntil;
      if (isMutatingMessagesDom) {
        return;
      }
      if (programmaticScrollTop !== null && Math.abs(msgEl.scrollTop - programmaticScrollTop) <= 2) {
        programmaticScrollTop = null;
        if (typeof syncFloatingScrollBtns === 'function') syncFloatingScrollBtns();
        return;
      }
      // smooth 跳底动画窗口内且无用户主动交互时，不覆写 stickBottom 也不误触加载更早历史
      if (!hasUserIntent && now < smoothScrollUntil) {
        if (typeof syncFloatingScrollBtns === 'function') syncFloatingScrollBtns();
        return;
      }
      programmaticScrollTop = null;
      stickBottom = (msgEl.scrollHeight - msgEl.scrollTop - msgEl.clientHeight) < 120;
      if (hasUserIntent && msgEl.scrollTop <= 50 && !stickBottom && msgEl.scrollHeight > msgEl.clientHeight + 40) {
        void loadEarlierMessages();
      }
      if (typeof syncFloatingScrollBtns === 'function') syncFloatingScrollBtns();
    });
    msgEl.addEventListener('toggle', (e) => {
      const target = e?.target;
      if (target && target.classList && target.classList.contains('thought-box')) {
        hydrateThoughtDetails(target);
      }
    }, true);
    msgEl.addEventListener('click', (e) => {
      if (e.target?.closest?.('#btn-load-earlier')) {
        void loadEarlierMessages();
        return;
      }
      const recoverBtn = e.target?.closest?.('.empty-reply-recover-btn[data-recover-msg-idx]');
      if (recoverBtn) {
        e.preventDefault();
        e.stopPropagation();
        const rIdx = Number(recoverBtn.getAttribute('data-recover-msg-idx'));
        if (Number.isFinite(rIdx) && typeof triggerEmptyReplyRecover === 'function') {
          void triggerEmptyReplyRecover(rIdx, recoverBtn);
        }
        return;
      }
      const langBtn = e.target?.closest?.('.thought-lang-btn[data-thought-lang-idx]');
      if (langBtn) {
        e.preventDefault();
        e.stopPropagation();
        const idx = Number(langBtn.getAttribute('data-thought-lang-idx'));
        if (Number.isFinite(idx)) {
          const detailsEl = langBtn.closest('.thought-box') || msgEl.querySelector('.thought-box[data-thought-idx="' + idx + '"]');
          const m = sessionMsgsByIndex.get(idx);
          const hasError = thoughtTranslateErrorMap.has(idx);
          const isZhEnabled = thoughtZhEnabledIdxSet.has(idx);
          const hasTranslated = hasThoughtTranslatedCache(m);
          thoughtTranslateErrorMap.delete(idx);
          if (hasError || !isZhEnabled || !hasTranslated) {
            thoughtZhEnabledIdxSet.add(idx);
            if (detailsEl && !(detailsEl.open || (typeof detailsEl.hasAttribute === 'function' && detailsEl.hasAttribute('open')))) {
              detailsEl.open = true;
              if (typeof detailsEl.setAttribute === 'function') detailsEl.setAttribute('open', '');
              hydrateThoughtDetails(detailsEl);
            }
            syncThoughtBoxDomAfterChange(idx);
            void translateThoughtIndices([idx]);
          } else {
            thoughtZhEnabledIdxSet.delete(idx);
            syncThoughtBoxDomAfterChange(idx);
          }
        }
        return;
      }
      const allBtn = e.target?.closest?.('.thought-all-btn');
      if (allBtn) {
        e.preventDefault();
        e.stopPropagation();
        toggleAllThoughtBoxes(msgEl);
        return;
      }
      const sum = e.target?.closest?.('summary');
      const detailsEl = sum?.parentElement;
      if (detailsEl && detailsEl.classList?.contains?.('thought-box')) {
        setTimeout(() => hydrateThoughtDetails(detailsEl), 0);
      }
    });

    function showToast(txt) {
      const el = $('toast');
      el.textContent = txt;
      el.hidden = false;
      clearTimeout(toastTimer);
      toastTimer = setTimeout(() => { el.hidden = true; }, 2200);
    }

    function esc(s) {
      return String(s ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }

    const REFRESH_ICON_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg>';
    const EMPTY_CHAT_ICON_SVG = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" fill="currentColor" fill-opacity=".14"/></svg>';
    const EMPTY_FOLDER_ICON_SVG = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" fill="currentColor" fill-opacity=".14"/></svg>';
    const EMPTY_CHANGES_ICON_SVG = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" fill="currentColor" fill-opacity=".14"/><polyline points="14 2 14 8 20 8"/><line x1="9" y1="15" x2="15" y2="15"/></svg>';
    const ERROR_ALERT_ICON_SVG = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="currentColor" fill-opacity=".14"/><line x1="12" y1="8" x2="12" y2="13"/><line x1="12" y1="16.5" x2="12.01" y2="16.5"/></svg>';

    function humanizeRemoteError(rawMsg, fallbackMsg, opts) {
      const msg = String(rawMsg || '').trim();
      const fb = String(fallbackMsg || '加载失败，请稍后重试');
      const ctx = String(opts?.context || '').trim();
      if (!msg) return fb;
      if (/channel_disabled|403|forbidden/i.test(msg)) return '当前连接方式未启用或无权访问，请检查电脑端设置';
      if (ctx === 'file' || /ENOENT|no such file|文件路径|目标目录/i.test(msg)) {
        if (/404|ENOENT|no such file/i.test(msg)) return '找不到目标路径或文件，可能已被移动或删除';
      }
      if (/[一-龥]/.test(msg) && ctx === 'conversation' && /404|not[_\s]?found|does not exist/i.test(msg)) {
        if (!/^HTTP\s*404/i.test(msg) && !/not[_\s]?found/i.test(msg)) return msg;
        return '目标对话不存在或不支持该操作';
      }
      if (ctx === 'conversation' && /404|not[_\s]?found|does not exist/i.test(msg)) {
        return '目标对话不存在或不支持该操作';
      }
      if (/404|ENOENT|no such file/i.test(msg)) return '找不到目标路径或文件，可能已被移动或删除';
      if (/EACCES|permission/i.test(msg)) return '没有访问该路径的权限，请检查系统目录权限';
      if (/aborted|AbortError|timeout|timed out|ETIMEDOUT/i.test(msg)) return '请求超时，可能是当前网络较慢或电脑端忙，请重试';
      if (/ECONNREFUSED|ECONNRESET|socket hang up|ConnectError|UNAVAILABLE|Failed to fetch|NetworkError|Load failed|fetch/i.test(msg)) return '无法连接电脑端，请检查网络或切换连接方式后重试';
      if (/^HTTP\s*5\d\d/i.test(msg)) return '电脑端服务暂时异常，请稍后重试';
      if (/^HTTP\s*\d+/i.test(msg)) return fb + '，请检查连接后重试';
      if (!/[\u4e00-\u9fff]/.test(msg) && /^[\x20-\x7E\r\n\t]+$/.test(msg)) return fb;
      return msg;
    }

    function renderPanelStateHtml(opts) {
      const o = opts || {};
      const icon = o.icon || (o.isError ? ERROR_ALERT_ICON_SVG : EMPTY_FOLDER_ICON_SVG);
      const cls = 'empty-state-card' + (o.isError ? ' is-error' : '') + (o.compact ? ' compact' : '');
      const actAttr = o.actionAttr ? (' ' + o.actionAttr) : '';
      const actIdAttr = o.actionId ? (' id="' + esc(o.actionId) + '"') : '';
      const btnHtml = o.actionLabel
        ? ('<button class="empty-state-btn"' + actIdAttr + actAttr + ' type="button">' + esc(o.actionLabel) + '</button>')
        : '';
      return '<div class="' + cls + '">'
        + '<div class="empty-state-ico">' + icon + '</div>'
        + '<div class="empty-state-title">' + esc(o.title || '') + '</div>'
        + (o.desc ? '<div class="empty-state-desc">' + esc(o.desc) + '</div>' : '')
        + btnHtml
        + '</div>';
    }

    function renderSkeletonRowsHtml(count) {
      const n = Number(count) > 0 ? Number(count) : 5;
      const widths = ['w-lg', 'w-md', 'w-sm', 'w-lg', 'w-md'];
      let out = '<div class="ag-skel-list" aria-hidden="true">';
      for (let i = 0; i < n; i++) {
        out += '<div class="ag-skel-row ' + widths[i % widths.length] + '"></div>';
      }
      return out + '</div>';
    }

    function fmtPct(frac) {
      return typeof frac === 'number' ? Math.round(Math.max(0, Math.min(1, frac)) * 100) + '%' : '--%';
    }
    function fmtPctOne(frac) {
      return typeof frac === 'number' ? (Math.max(0, Math.min(1, frac)) * 100).toFixed(1) + '%' : '--%';
    }
    function fmtReset(iso) {
      if (!iso) return '重置时间未知';
      const d = new Date(iso);
      if (isNaN(d.getTime())) return iso;
      const diffMin = Math.floor((d.getTime() - Date.now()) / 60000);
      const hhmm = String(d.getHours()).padStart(2,'0') + ':' + String(d.getMinutes()).padStart(2,'0');
      if (diffMin <= 0) return '即将重置 · ' + hhmm;
      const days = Math.floor(diffMin / 1440);
      const hrs = Math.floor((diffMin % 1440) / 60);
      const mins = diffMin % 60;
      const cd = days > 0 ? days + '天' + hrs + 'h' : (hrs > 0 ? hrs + 'h' + mins + 'm' : mins + 'm');
      return cd + '后重置 · ' + (d.getMonth()+1) + '/' + d.getDate() + ' ' + hhmm;
    }
    function qColor(frac) {
      if (typeof frac !== 'number') return 'var(--muted)';
      const p = frac * 100;
      return p >= 50 ? 'var(--green)' : (p >= 20 ? 'var(--amber)' : 'var(--red)');
    }

    function resetConnRetryButton() {
      const retryBtnEl = $('conn-retry-btn');
      if (retryBtnEl) {
        retryBtnEl.disabled = false;
        retryBtnEl.textContent = '立即重试';
      }
    }

    let snapshotInflight = false;
    let snapshotSeq = 0;
    let activeNavAbort = null;
    function invalidateInflightSnapshotPolls(opts) {
      snapshotSeq += 1;
      snapshotInflight = false;
      clearTimeout(pollTimer);
      if (activeSnapAbort) {
        try { activeSnapAbort.abort(); } catch {}
        activeSnapAbort = null;
      }
      if (!opts?.keepRetryBusy) {
        resetConnRetryButton();
      }
      if (!opts || (!opts.skipReschedule && !opts.skipSchedule)) {
        schedulePoll();
      }
    }

    async function apiAction(payload, opts) {
      const act = String(payload?.action || '').trim();
      const isNavAction = act === 'new-conversation' || act === 'switch-conversation';
      const actionStartEpoch = ++clientSyncEpoch;
      const myNavSeq = isNavAction ? (++lastNavActionSeq) : 0;
      let navCtrl = null;
      if (isNavAction) {
        invalidateInflightSnapshotPolls({ skipReschedule: true });
        if (activeNavAbort) {
          try { activeNavAbort.abort(); } catch {}
          activeNavAbort = null;
        }
        if (typeof AbortController === 'function') {
          navCtrl = new AbortController();
          activeNavAbort = navCtrl;
        }
      }
      const autoActionId = (act === 'send' && !payload?.clientActionId)
        ? ('act-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10))
        : '';
      const isDraftStickyAction = Boolean(!isNavAction && selectedConversationId === '__new__');
      const draftMetaForAction = (isDraftStickyAction && typeof loadNewDraftMeta === 'function')
        ? loadNewDraftMeta()
        : null;
      const bodyPayload = {
        targetId: currentTargetId || undefined,
        conversationId: (isNavAction ? undefined : selectedConversationId) || undefined,
        clientId: clientId || undefined,
        ...(isNavAction ? { clientNavSeq: myNavSeq } : {}),
        ...(isDraftStickyAction ? {
          draftNewIsolated: true,
          ...(draftMetaForAction?.projectId ? { draftProjectId: draftMetaForAction.projectId } : {}),
          ...(draftMetaForAction?.projectName ? { draftProjectName: draftMetaForAction.projectName } : {}),
          ...(draftMetaForAction?.blankWorkspace && !draftMetaForAction?.projectId ? { draftBlankWorkspace: true } : {})
        } : {}),
        ...(autoActionId ? { clientActionId: autoActionId } : {}),
        ...payload
      };
      const doPost = () => fetchWithTimeout((apiBase || '') + '/api/action', {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify(bodyPayload)
      }, (act === 'send' || act === 'revert-message' || act === 'edit-sent-message') ? 16000 : (act === 'respond-prompt' ? 12000 : 8000), navCtrl);
      try {
        let res;
        try {
          res = await doPost();
          if (res.status === 403) throw new Error('channel_disabled');
        } catch (err) {
          if (isNavAction && myNavSeq !== lastNavActionSeq) return null;
          if (await tryFailoverEndpoint()) {
            if (isNavAction && myNavSeq !== lastNavActionSeq) return null;
            res = await doPost();
          } else {
            throw err;
          }
        }
        if (res.status === 401) {
          location.reload();
          return null;
        }
        const ctype = String(res.headers.get('content-type') || '').toLowerCase();
        let data = null;
        if (ctype.includes('application/json')) {
          data = await res.json().catch(() => null);
        }
        if (!data) {
          if (!res.ok) throw new Error('HTTP ' + res.status);
          const text = await res.text().catch(() => '');
          throw new Error(text ? text.slice(0, 80) : '响应格式异常');
        }
        if (!res.ok && data.ok !== false) {
          data = Object.assign({ ok: false, error: 'HTTP ' + res.status }, data);
        }
        if (act === 'send' && data?.ok !== false && !data?.staleNavigation) {
          const createdCid = String(data?.actionResult?.createdConversationId || '').trim();
          if (createdCid && createdCid !== '__new__' && selectedConversationId === '__new__') {
            if (opts?.fromComposerSend) {
              const composerUnchanged =
                (typeof mainInputEditRev !== 'number' || mainInputEditRev === opts.sentMainInputRev) &&
                String(ta?.value || '') === String(opts.sentRawInput || '');
              saveDraftForConv('__new__', '');
              applySelectedConversation(createdCid, {
                skipSaveOldDraft: true,
                skipSaveOldAttachments: true,
                skipSaveOldQuote: true,
                preserveComposerDraft: !composerUnchanged
              });
            } else {
              applySelectedConversation(createdCid);
            }
            invalidateInflightSnapshotPolls();
          }
        }
        const isStateMutAct = isNavAction || act === 'select-model' || act === 'select-permission';
        const isRevertAct = act === 'revert-message' || act === 'edit-sent-message';
        if (data?.snapshot && !opts?.skipAutoRender && (!isNavAction || myNavSeq === lastNavActionSeq)) {
          const reqConvForRender = isNavAction
            ? ((act === 'new-conversation' || payload?.id === 'new') ? '__new__' : String(payload?.id || ''))
            : selectedConversationId;
          const snapApplied = renderSnapshot(data.snapshot, {
            reqStartEpoch: actionStartEpoch,
            advanceFloorOnApply: isStateMutAct || isRevertAct,
            requestedConvId: reqConvForRender
          });
          if (snapApplied && isStateMutAct) invalidateInflightSnapshotPolls({ skipReschedule: isNavAction });
          if (snapApplied && isRevertAct) invalidateInflightSnapshotPolls({ skipReschedule: false });
        }
        return data;
      } catch (err) {
        if (isNavAction && myNavSeq !== lastNavActionSeq) return null;
        throw err;
      } finally {
        if (navCtrl && activeNavAbort === navCtrl) activeNavAbort = null;
        if (isNavAction && myNavSeq === lastNavActionSeq && !snapshotInflight) {
          schedulePoll();
        }
      }
    }

