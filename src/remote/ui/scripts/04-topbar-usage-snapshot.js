    const draftRevByConv = new Map();
    const draftTextByConv = new Map();

    function getDraftRevForConv(convId) {
      return draftRevByConv.get(DRAFT_SESSION_PREFIX + (convId || '__desktop__')) || 0;
    }

    function saveDraftForConv(convId, text, opts) {
      const key = DRAFT_SESSION_PREFIX + (convId || '__desktop__');
      const nextText = String(text || '');
      let prevText = '';
      if (draftTextByConv.has(key)) {
        prevText = String(draftTextByConv.get(key) || '');
      } else {
        try { prevText = String(sessionStorage.getItem(key) || ''); } catch { prevText = ''; }
      }
      if ((!opts || opts.bumpRev !== false) && nextText !== prevText) {
        draftRevByConv.set(key, (draftRevByConv.get(key) || 0) + 1);
      }
      if (nextText) draftTextByConv.set(key, nextText);
      else draftTextByConv.delete(key);
      try {
        if (nextText) sessionStorage.setItem(key, nextText);
        else sessionStorage.removeItem(key);
      } catch {}
    }

    function loadDraftForConv(convId) {
      const key = DRAFT_SESSION_PREFIX + (convId || '__desktop__');
      try {
        const stored = sessionStorage.getItem(key) || '';
        if (stored) draftTextByConv.set(key, stored);
        else draftTextByConv.delete(key);
        return stored;
      } catch {
        return draftTextByConv.get(key) || '';
      }
    }

    const QUOTE_SESSION_PREFIX = 'ag_remote_quote_v1:';
    const quoteRevByConv = new Map();
    function getQuoteStoreKey(convId) {
      return typeof getConvAttachKey === 'function' ? getConvAttachKey(convId) : (String(convId || '__default__').trim() || '__default__');
    }
    function getQuoteRevForConv(convId) {
      return quoteRevByConv.get(getQuoteStoreKey(convId)) || 0;
    }
    function bumpQuoteRevForConv(convId) {
      const storeKey = getQuoteStoreKey(convId);
      const next = (quoteRevByConv.get(storeKey) || 0) + 1;
      quoteRevByConv.set(storeKey, next);
      return next;
    }
    function saveQuoteForConv(convId, text) {
      const storeKey = getQuoteStoreKey(convId);
      const q = String(text || '').replace(/\r\n?/g, '\n').trim().slice(0, 2000);
      if (typeof quotesByConv !== 'undefined') {
        if (q) quotesByConv.set(storeKey, q);
        else quotesByConv.delete(storeKey);
      }
      try {
        if (q) sessionStorage.setItem(QUOTE_SESSION_PREFIX + storeKey, q);
        else sessionStorage.removeItem(QUOTE_SESSION_PREFIX + storeKey);
      } catch {}
    }
    function loadQuoteForConv(convId) {
      const storeKey = getQuoteStoreKey(convId);
      if (typeof quotesByConv !== 'undefined' && quotesByConv.has(storeKey)) {
        return String(quotesByConv.get(storeKey) || '');
      }
      try {
        const stored = String(sessionStorage.getItem(QUOTE_SESSION_PREFIX + storeKey) || '').trim();
        if (stored && typeof quotesByConv !== 'undefined') quotesByConv.set(storeKey, stored);
        return stored;
      } catch {
        return '';
      }
    }

    function applySelectedConversation(nextId, opts) {
      const oldId = selectedConversationId;
      const shouldResetNewDraft = Boolean(opts?.resetNewDraft === true && nextId === '__new__');
      if (oldId !== nextId && typeof ta !== 'undefined' && ta && !opts?.skipSaveOldDraft) {
        saveDraftForConv(oldId, ta.value || '', { bumpRev: false });
      }
      if (oldId !== nextId && typeof attachmentsByConv !== 'undefined' && !opts?.skipSaveOldAttachments) {
        const oldKey = getConvAttachKey(oldId);
        if (uploadedNames.length || uploadedAttachments.length) {
          attachmentsByConv.set(oldKey, {
            names: uploadedNames.slice(),
            items: uploadedAttachments.slice()
          });
        } else {
          attachmentsByConv.delete(oldKey);
        }
      }
      if (oldId !== nextId && typeof saveQuoteForConv === 'function' && !opts?.skipSaveOldQuote) {
        saveQuoteForConv(oldId, typeof activeQuoteText === 'string' ? activeQuoteText : '');
      }
      if (shouldResetNewDraft) {
        saveDraftForConv('__new__', '');
        if (typeof clearActiveQuote === 'function') {
          clearActiveQuote('__new__');
        } else if (typeof quotesByConv !== 'undefined') {
          quotesByConv.delete(getConvAttachKey('__new__'));
        }
      }
      selectedConversationId = nextId || '';
      if (selectedConversationId && selectedConversationId !== '__new__' && typeof clearNewDraftMeta === 'function') {
        clearNewDraftMeta();
      }
      try {
        if (selectedConversationId) sessionStorage.setItem(CONV_ID_SESSION_KEY, selectedConversationId);
        else sessionStorage.removeItem(CONV_ID_SESSION_KEY);
        if (isPersistableConversationId(selectedConversationId)) {
          localStorage.setItem(CONV_ID_LOCAL_KEY, selectedConversationId);
        } else if (opts?.clearPersisted === true) {
          localStorage.removeItem(CONV_ID_LOCAL_KEY);
        }
      } catch {}
      if (oldId !== selectedConversationId) {
        recentModelSwitchLock = null;
        if (typeof closeComposerAcMenu === 'function') closeComposerAcMenu();
        if (typeof attachmentsByConv !== 'undefined') {
          const nextRec = attachmentsByConv.get(getConvAttachKey(selectedConversationId));
          uploadedNames = nextRec?.names ? nextRec.names.slice() : [];
          uploadedAttachments = nextRec?.items ? nextRec.items.slice() : [];
          if (typeof renderAttachHintStrip === 'function') renderAttachHintStrip();
          if (typeof syncSendButtonUI === 'function') syncSendButtonUI();
        }
        if (typeof loadQuoteForConv === 'function' && typeof quotesByConv !== 'undefined') {
          activeQuoteText = loadQuoteForConv(selectedConversationId);
          if (typeof renderQuoteBar === 'function') renderQuoteBar();
          if (typeof hideQuotePop === 'function') hideQuotePop();
          if (typeof syncSendButtonUI === 'function') syncSendButtonUI();
        }
        if (typeof bumpFvRequestEpoch === 'function') {
          bumpFvRequestEpoch();
        }
        if (typeof fvState === 'object' && fvState) {
          fvState.contextKey = '';
          fvState.curDir = '';
          fvState.activeRoot = '';
          fvState.previewItem = null;
          const fvBd = $('file-viewer-backdrop');
          if (fvBd && !fvBd.hidden) {
            const rawTarget = (fvState.viewingFile || fvState.tab === 'preview') ? (fvState.returnTab || 'tree') : (fvState.tab || 'tree');
            const targetTab = rawTarget === 'changes' ? 'changes' : 'tree';
            fvState.viewingFile = false;
            fvState.tab = targetTab;
            if (typeof syncFvChrome === 'function') syncFvChrome();
            const fvTitle = $('fv-title');
            if (fvTitle) fvTitle.textContent = targetTab === 'changes' ? '本会话变更与产物' : '项目文件';
            const fvBody = $('fv-body');
            if (fvBody && typeof renderSkeletonRowsHtml === 'function') fvBody.innerHTML = renderSkeletonRowsHtml(5);
          } else {
            fvState.viewingFile = false;
            fvState.tab = 'tree';
            fvState.returnTab = 'tree';
          }
        }
        if (typeof ta !== 'undefined' && ta) {
          if (opts?.preserveComposerDraft) {
            saveDraftForConv(selectedConversationId, ta.value || '');
          } else {
            ta.value = shouldResetNewDraft ? '' : loadDraftForConv(selectedConversationId);
          }
          if (typeof autoGrow === 'function') autoGrow();
        }
        if (typeof syncWaitqProjectInputForCurrentConv === 'function') {
          syncWaitqProjectInputForCurrentConv(true);
        }
      } else if (shouldResetNewDraft) {
        if (typeof ta !== 'undefined' && ta && ta.value) {
          ta.value = '';
          if (typeof autoGrow === 'function') autoGrow();
        }
      }
    }

    function getEffectiveDisplayConfig(snap) {
      const raw = snap?.displayConfig || latestDisplayConfig || {};
      const base = {
        showContextPanel: raw.showContextPanel !== false,
        showUsagePanel: raw.showUsagePanel !== false,
        showQuotaPill: raw.showQuotaPill !== false,
        showChannelMeta: raw.showChannelMeta !== false,
        showSidebar: raw.showSidebar !== false,
        showThinking: raw.showThinking === true,
        showQuickChips: raw.showQuickChips !== false,
        showComposerTools: raw.showComposerTools !== false,
        showApprovals: raw.showApprovals !== false
      };
      const ov = (typeof getLocalRemotePrefs === 'function' ? getLocalRemotePrefs()?.displayOverrides : null) || {};
      for (const k of ['showContextPanel', 'showUsagePanel', 'showQuotaPill', 'showChannelMeta', 'showThinking', 'showQuickChips', 'showComposerTools', 'showApprovals']) {
        if (typeof ov[k] === 'boolean') base[k] = ov[k];
      }
      return base;
    }

    let quotaDrawerTab = 'quota';
    let projectUsageRange = (() => {
      try {
        const s = sessionStorage.getItem(PROJ_USAGE_RANGE_SESSION_KEY);
        return (s === 'month' || s === 'week7' || s === 'today') ? s : 'all';
      } catch {
        return 'all';
      }
    })();
    let projectUsageIncludeArchived = (() => {
      try {
        const s = sessionStorage.getItem(PROJ_USAGE_ARCH_SESSION_KEY);
        return s === '0' ? false : true;
      } catch {
        return true;
      }
    })();
    const expandedProjectUsageIds = new Set();
    const expandedProjectConvShowAll = new Set();

    function resolveEffectiveQuotaTab(cfg) {
      const c = cfg || getEffectiveDisplayConfig(latestSnap);
      if (c.showQuotaPill && !c.showUsagePanel) return 'quota';
      if (!c.showQuotaPill && c.showUsagePanel) {
        return quotaDrawerTab === 'projects' ? 'projects' : 'usage';
      }
      if (quotaDrawerTab === 'usage' || quotaDrawerTab === 'projects') return quotaDrawerTab;
      return 'quota';
    }

    function computeChipsBarVisible(snap, cfg) {
      const effCfg = cfg || getEffectiveDisplayConfig(snap || latestSnap);
      if (!effCfg.showQuickChips) return false;
      const prefs = typeof getLocalRemotePrefs === 'function' ? getLocalRemotePrefs() : null;
      const rule = prefs?.chipsRule || 'always';
      if (rule === 'idle' && Boolean((snap || latestSnap)?.busy)) return false;
      if (rule === 'empty') {
        const inp = $('input');
        if (inp && String(inp.value || '').trim()) return false;
      }
      return true;
    }

    function syncChipsBarVisibility(snap, cfg) {
      const chipsEl = $('chips');
      if (!chipsEl) return;
      const visible = computeChipsBarVisible(snap, cfg);
      const isEmpty = chipsEl.dataset?.empty === '1';
      chipsEl.hidden = !visible || isEmpty;
    }

    function getEffectiveShowApiRefCost(snap, ctxRes) {
      const ov = (typeof getLocalRemotePrefs === 'function' ? getLocalRemotePrefs()?.displayOverrides : null) || {};
      if (typeof ov.showApiReferenceCost === 'boolean') return ov.showApiReferenceCost;
      if (typeof snap?.showApiReferenceCost === 'boolean') return snap.showApiReferenceCost;
      if (typeof remoteShowApiRefCost === 'boolean') return remoteShowApiRefCost;
      if (typeof ctxRes?.showApiReferenceCost === 'boolean') return ctxRes.showApiReferenceCost;
      return true;
    }

    function applyRemoteDisplayConfig(snap) {
      if (snap?.displayConfig) latestDisplayConfig = snap.displayConfig;
      const nextApiCost = getEffectiveShowApiRefCost(snap, cachedContextResp);
      remoteShowApiRefCost = nextApiCost;
      if (cachedContextResp && typeof cachedContextResp === 'object') {
        cachedContextResp.showApiReferenceCost = nextApiCost;
      }
      const cfg = getEffectiveDisplayConfig(snap);
      const ctxBtn = $('btn-context-panel');
      const quotaBtn = $('btn-quota');
      const subMeta = $('sub-meta');
      const drawerBtn = $('btn-drawer');
      const dockEl = $('approval-dock');

      if (ctxBtn) ctxBtn.hidden = !cfg.showContextPanel;
      if (!cfg.showContextPanel && $('context-drawer') && !$('context-drawer').hidden) {
        $('context-drawer').hidden = true;
        ctxBtn?.classList.remove('active');
      } else if ($('context-drawer') && !$('context-drawer').hidden && typeof renderContextDrawer === 'function') {
        renderContextDrawer(latestSnap, cachedContextResp);
      }
      const showQuotaEntry = Boolean(cfg.showQuotaPill || cfg.showUsagePanel);
      if (quotaBtn) quotaBtn.hidden = !showQuotaEntry;
      const prevQuotaTab = quotaDrawerTab;
      quotaDrawerTab = resolveEffectiveQuotaTab(cfg);
      if (!showQuotaEntry && $('quota-drawer') && !$('quota-drawer').hidden) {
        $('quota-drawer').hidden = true;
        quotaBtn?.classList.remove('active');
      }
      if ($('quota-main') && !cfg.showQuotaPill && cfg.showUsagePanel) {
        const totTok = Number(cachedUsageData?.summary?.grandTotalTokens ?? cachedUsageData?.summary?.totalTokens ?? latestSnap?.usageSummary?.grandTotalTokens ?? latestSnap?.usageSummary?.totalTokens ?? 0) || 0;
        $('quota-main').textContent = totTok > 0 ? ('用量 ' + fmtNumShort(totTok)) : '用量';
      }
      if ($('quota-drawer') && !$('quota-drawer').hidden) {
        renderQuotaDrawer(latestSnap);
        if ((quotaDrawerTab === 'usage' || quotaDrawerTab === 'projects') && prevQuotaTab !== quotaDrawerTab && !cachedUsageData) {
          void fetchUsageData(false);
        }
      }
      if (subMeta) subMeta.hidden = !(subMetaNoticeActive && cfg.showChannelMeta);
      if (drawerBtn) drawerBtn.hidden = !cfg.showSidebar;
      if (!cfg.showSidebar && typeof closeDrawer === 'function') closeDrawer();
      const searchWrapEl = $('conv-search-wrap');
      if (searchWrapEl) {
        const searchDisabled = snap?.transcriptSearch === false;
        searchWrapEl.hidden = searchDisabled;
        if (searchDisabled && typeof resetConvSearchAndRestoreList === 'function') {
          resetConvSearchAndRestoreList(false);
        }
      }
      if (document.body?.classList) {
        document.body.classList.toggle('has-ctx-btn', Boolean(cfg.showContextPanel));
        document.body.classList.toggle('hide-thinking', !cfg.showThinking);
        document.body.classList.toggle('hide-composer-tools', !cfg.showComposerTools);
      }
      syncChipsBarVisibility(snap, cfg);
      if (dockEl && !cfg.showApprovals) dockEl.hidden = true;
      return cfg;
    }

    function syncTopbarDrawerButtons() {
      $('btn-context-panel')?.classList.toggle('active', Boolean($('context-drawer') && !$('context-drawer').hidden));
      $('btn-quota')?.classList.toggle('active', Boolean($('quota-drawer') && !$('quota-drawer').hidden));
    }

    let contextRefreshing = false;
    let usageRefreshing = false;
    let quotaRefreshing = false;

    async function fetchContextPanelData() {
      if (contextRefreshing) return null;
      if (selectedConversationId === '__new__' || latestSnap?.isNewConversation) {
        cachedContextResp = null;
        renderContextDrawer(latestSnap, null);
        return null;
      }
      contextRefreshing = true;
      renderContextDrawer(latestSnap, cachedContextResp);
      const qs = [];
      if (currentTargetId) qs.push('targetId=' + encodeURIComponent(currentTargetId));
      if (selectedConversationId) qs.push('conversationId=' + encodeURIComponent(selectedConversationId));
      const q = qs.length ? '?' + qs.join('&') : '';
      try {
        const res = await fetchWithTimeout((apiBase || '') + '/api/context' + q, { headers: authHeaders(), cache: 'no-store' }, 4500);
        if (res.status === 401) { location.reload(); return null; }
        const data = await res.json().catch(() => null);
        if (data?.ok) {
          cachedContextResp = data;
          const ov = (typeof getLocalRemotePrefs === 'function' ? getLocalRemotePrefs()?.displayOverrides : null) || {};
          if (typeof ov.showApiReferenceCost === 'boolean') {
            remoteShowApiRefCost = ov.showApiReferenceCost;
            cachedContextResp.showApiReferenceCost = ov.showApiReferenceCost;
          } else if (typeof data.showApiReferenceCost === 'boolean') {
            remoteShowApiRefCost = data.showApiReferenceCost;
          }
        }
        return data;
      } catch {
        return null;
      } finally {
        contextRefreshing = false;
        renderContextDrawer(latestSnap, cachedContextResp);
      }
    }

    async function fetchUsageData(force) {
      if (usageRefreshing) return null;
      usageRefreshing = true;
      renderUsageDrawer(cachedUsageData);
      const q = force ? '?force=1' : '';
      try {
        const res = await fetchWithTimeout((apiBase || '') + '/api/usage' + q, { headers: authHeaders(), cache: 'no-store' }, 15000);
        if (res.status === 401) { location.reload(); return null; }
        const json = await res.json().catch(() => null);
        if (json?.ok && json.data) {
          cachedUsageData = json.data;
          const cfg = getEffectiveDisplayConfig(latestSnap);
          const usageTot = Number(cachedUsageData.summary?.grandTotalTokens ?? cachedUsageData.summary?.totalTokens ?? 0) || 0;
          if ($('quota-main') && !cfg.showQuotaPill && cfg.showUsagePanel && usageTot > 0) {
            $('quota-main').textContent = '用量 ' + fmtNumShort(usageTot);
          }
        }
        return json;
      } catch {
        return null;
      } finally {
        usageRefreshing = false;
        renderUsageDrawer(cachedUsageData);
      }
    }

    function closeTopDrawers() {
      const ctxBox = $('context-drawer');
      const quotaBox = $('quota-drawer');
      if (ctxBox) ctxBox.hidden = true;
      if (quotaBox) quotaBox.hidden = true;
      syncTopbarDrawerButtons();
    }

    function positionTopDrawer(targetBox) {
      if (!targetBox || !targetBox.style) return;
      try {
        const topbarEl = document.querySelector?.('.topbar');
        const archivedBannerEl = $('archived-banner');
        const bannerEl = $('conn-banner');
        let maxBottom = 0;
        if (topbarEl && typeof topbarEl.getBoundingClientRect === 'function') {
          const r = topbarEl.getBoundingClientRect();
          if (r && Number.isFinite(r.bottom) && r.bottom > maxBottom) maxBottom = r.bottom;
        }
        if (archivedBannerEl && !archivedBannerEl.hidden && typeof archivedBannerEl.getBoundingClientRect === 'function') {
          const ra = archivedBannerEl.getBoundingClientRect();
          if (ra && Number.isFinite(ra.height) && ra.height > 0 && Number.isFinite(ra.bottom) && ra.bottom > maxBottom) maxBottom = ra.bottom;
        }
        if (bannerEl && !bannerEl.hidden && typeof bannerEl.getBoundingClientRect === 'function') {
          const rb = bannerEl.getBoundingClientRect();
          if (rb && Number.isFinite(rb.height) && rb.height > 0 && Number.isFinite(rb.bottom) && rb.bottom > maxBottom) maxBottom = rb.bottom;
        }
        if (maxBottom > 0) {
          targetBox.style.top = Math.round(maxBottom + 6) + 'px';
        } else {
          targetBox.style.top = '';
        }
      } catch {}
    }

    function openTopDrawer(kind) {
      const ctxBox = $('context-drawer');
      const quotaBox = $('quota-drawer');
      const cfg = getEffectiveDisplayConfig(latestSnap);
      const isQuotaLike = kind === 'quota' || kind === 'usage' || kind === 'projects';
      const targetBox = kind === 'context' ? ctxBox : (isQuotaLike ? quotaBox : null);
      if (kind === 'usage') quotaDrawerTab = 'usage';
      else if (kind === 'projects') quotaDrawerTab = 'projects';
      else if (kind === 'quota') quotaDrawerTab = resolveEffectiveQuotaTab(cfg);
      const willOpen = Boolean(targetBox && targetBox.hidden);

      if (isQuotaLike && willOpen && quotaDrawerTab === 'quota' && !latestSnap) {
        closeTopDrawers();
        showToast('正在连接电脑端，暂未获取配额');
        return;
      }

      if (ctxBox) ctxBox.hidden = true;
      if (quotaBox) quotaBox.hidden = true;

      if (willOpen && targetBox) {
        targetBox.hidden = false;
        positionTopDrawer(targetBox);
        if (kind === 'context') {
          renderContextDrawer(latestSnap, cachedContextResp);
          void fetchContextPanelData();
        } else if (isQuotaLike) {
          renderQuotaDrawer(latestSnap);
          if ((quotaDrawerTab === 'usage' || quotaDrawerTab === 'projects') && !cachedUsageData) {
            void fetchUsageData(false);
          }
        }
      }
      syncTopbarDrawerButtons();
    }

    function renderContextDrawer(snap, ctxRes) {
      const box = $('context-drawer');
      if (!box || box.hidden) return;
      const effectiveCtxRes = (snap?.isNewConversation && !ctxRes?.isNewConversation) ? null : ctxRes;
      const cp = snap?.isNewConversation ? {} : (effectiveCtxRes?.contextPanel || snap?.contextPanel || {});
      const pct = typeof cp.usagePercent === 'number' ? Math.max(0, Math.min(100, cp.usagePercent)) : null;
      const usedStr = cp.usedText || (cp.usedTokens ? fmtNumShort(cp.usedTokens) : '—');
      const limitStr = cp.limitText || (cp.limitTokens ? fmtNumShort(cp.limitTokens) : '—');
      const remainStr = cp.remainingText || (cp.limitTokens && cp.usedTokens != null ? fmtNumShort(Math.max(0, cp.limitTokens - cp.usedTokens)) : '—');
      const speedStr = cp.speedText || (cp.tokPerSec != null ? cp.tokPerSec + ' tok/s' : '—');
      const cacheStr = cp.cacheHitRate != null ? cp.cacheHitRate + '%' : '—';
      const durStr = cp.durationText || (cp.lastDurationSec != null ? cp.lastDurationSec + 's' : '—');
      const modelStr = cp.modelDisplayName || effectiveCtxRes?.model || snap?.model || '—';
      const barCol = pct == null ? 'var(--accent)' : (pct >= 85 ? 'var(--red)' : (pct >= 65 ? 'var(--amber)' : 'var(--green)'));
      const isolatedTag = snap?.isolated ? '<span class="isolated-badge" title="当前仅在本页浏览其他会话，不会改变电脑端屏幕">仅本页</span>' : '';
      const physMaxNum = Number(cp.physicalMaxTokens || 0);
      const limitNum = Number(cp.limitTokens || 0);
      const physShort = physMaxNum >= 1000000 ? '1M' : (physMaxNum > 0 ? fmtNumShort(physMaxNum) : '');
      const physNoteHtml = (physMaxNum > limitNum && limitNum > 0 && physShort)
        ? '<div class="qreset" data-ctx-phys-note="1" style="margin-top:4px">模型物理上限：' + esc(physShort) + '（当前按 ' + esc(limitStr) + ' 自动压缩线计算）</div>'
        : '';
      const showRefCost = Boolean(
        typeof getEffectiveShowApiRefCost === 'function'
          ? getEffectiveShowApiRefCost(snap, effectiveCtxRes)
          : (typeof snap?.showApiReferenceCost === 'boolean'
              ? snap.showApiReferenceCost
              : (typeof remoteShowApiRefCost === 'boolean' ? remoteShowApiRefCost : Boolean(effectiveCtxRes?.showApiReferenceCost)))
      );

      box.innerHTML =
        '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;gap:8px">' +
          '<div style="display:flex;align-items:center;gap:6px;min-width:0"><strong style="font-size:13.5px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">上下文窗口面板</strong>' + isolatedTag + '</div>' +
          '<button id="btn-refresh-context" class="icon-btn drawer-refresh-btn' + (contextRefreshing ? ' is-spinning' : '') + '" type="button"' + (contextRefreshing ? ' disabled' : '') + '>' + REFRESH_ICON_SVG + '<span>' + (contextRefreshing ? '刷新中' : '刷新') + '</span></button>' +
        '</div>' +
        '<div class="qcard">' +
          '<div class="qhead"><span>' + esc(effectiveCtxRes?.title || snap?.title || '当前会话') + '</span><span style="color:' + barCol + '">' + (pct != null ? pct.toFixed(1) + '%' : '--%') + '</span></div>' +
          '<div class="qbar"><div class="qfill" style="width:' + (pct != null ? pct.toFixed(1) : 0) + '%;background:' + barCol + '"></div></div>' +
          '<div class="qreset" style="margin-top:5px">模型：' + esc(modelStr) + '</div>' +
          physNoteHtml +
        '</div>' +
        '<div class="ctx-drawer-grid">' +
          '<div class="ctx-stat-box"><div class="ctx-stat-lbl">当前已用 / 压缩上限</div><div class="ctx-stat-val">' + esc(usedStr) + ' / ' + esc(limitStr) + '</div></div>' +
          '<div class="ctx-stat-box"><div class="ctx-stat-lbl">剩余可用</div><div class="ctx-stat-val">' + esc(remainStr) + '</div></div>' +
          '<div class="ctx-stat-box"><div class="ctx-stat-lbl">输出速度 · 耗时</div><div class="ctx-stat-val">' + esc(speedStr) + ' · ' + esc(durStr) + '</div></div>' +
          '<div class="ctx-stat-box"><div class="ctx-stat-lbl">缓存命中率</div><div class="ctx-stat-val">' + esc(cacheStr) + '</div></div>' +
        '</div>' +
        (showRefCost && cp.sessionCostText ? '<div class="qreset" data-ctx-cost-line="1" style="margin-top:6px">' + esc(cp.roundCostText ? cp.roundCostText + ' · ' : '') + esc(cp.sessionCostText) + '</div>' : '');

      const refBtn = $('btn-refresh-context');
      if (refBtn) refBtn.onclick = () => { void fetchContextPanelData(); };
    }

    function fmtUsageLocalDateKey(dt) {
      const y = dt.getFullYear();
      const m = String(dt.getMonth() + 1).padStart(2, '0');
      const d = String(dt.getDate()).padStart(2, '0');
      return y + '-' + m + '-' + d;
    }

    function parseUsageDateKey(k) {
      if (typeof k !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(k)) return null;
      const parts = k.split('-');
      const dt = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]));
      return Number.isNaN(dt.getTime()) ? null : dt;
    }

    function getUsageDayEntry(rec) {
      if (!rec || typeof rec !== 'object') return { total: 0, input: 0, output: 0, cache: 0, steps: 0 };
      const input = Number(rec.input ?? rec.inputTokens ?? 0) || 0;
      const output = Number(rec.output ?? rec.outputTokens ?? 0) || 0;
      const cache = Number(rec.cache ?? rec.cacheTokens ?? 0) || 0;
      const rawTotal = Number(rec.totalTokens ?? rec.total ?? 0) || 0;
      const total = rawTotal > 0 ? rawTotal : (input + output + cache);
      const steps = Number(rec.steps ?? rec.totalSteps ?? 0) || 0;
      return { total, input, output, cache, steps };
    }

    function computeUsageMetricsAndBuckets(usageData, fallbackSummary, sourceFilter, periodMode, nowRef) {
      const summary = (usageData?.summary && typeof usageData.summary === 'object')
        ? usageData.summary
        : (fallbackSummary && typeof fallbackSummary === 'object' ? fallbackSummary : {});
      const hasSrcMap = Boolean(usageData?.dailyMapBySource && typeof usageData.dailyMapBySource === 'object');
      const allMap = (usageData?.dailyMap && typeof usageData.dailyMap === 'object')
        ? usageData.dailyMap
        : (hasSrcMap && usageData.dailyMapBySource.all && typeof usageData.dailyMapBySource.all === 'object' ? usageData.dailyMapBySource.all : {});
      const activeMap = sourceFilter === 'desktop'
        ? (hasSrcMap ? (usageData.dailyMapBySource.desktop || {}) : {})
        : (sourceFilter === 'cli'
          ? (hasSrcMap ? (usageData.dailyMapBySource.cli || {}) : {})
          : allMap);

      const now = nowRef instanceof Date ? nowRef : new Date();
      const todayKey = fmtUsageLocalDateKey(now);
      const monthPrefix = todayKey.slice(0, 7);
      const sevenCutoffKey = fmtUsageLocalDateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6));
      const thirtyCutoffKey = fmtUsageLocalDateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 29));
      const weekOffset = (now.getDay() + 6) % 7;
      const thisWeekStartKey = fmtUsageLocalDateKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() - weekOffset));

      const validKeys = Object.keys(activeMap || {}).filter((k) => /^\d{4}-\d{2}-\d{2}$/.test(k)).sort();
      const nonZeroKeys = [];
      let todayTokens = 0;
      let todaySteps = 0;
      let sevenDayTokens = 0;
      let thisWeekTokens = 0;
      let monthTokens = 0;
      let thirtyDayTokens = 0;
      let mapTotal = 0;
      let totalInput = 0;
      let totalOutput = 0;
      let totalCache = 0;
      let totalSteps = 0;
      let activeDays = 0;

      for (const k of validKeys) {
        const e = getUsageDayEntry(activeMap[k]);
        mapTotal += e.total;
        totalInput += e.input;
        totalOutput += e.output;
        totalCache += e.cache;
        totalSteps += e.steps;
        if (e.total > 0) {
          activeDays += 1;
          nonZeroKeys.push(k);
        }
        if (k === todayKey) {
          todayTokens += e.total;
          todaySteps += e.steps;
        }
        if (k >= sevenCutoffKey && k <= todayKey) sevenDayTokens += e.total;
        if (k >= thisWeekStartKey && k <= todayKey) thisWeekTokens += e.total;
        if (k.startsWith(monthPrefix)) monthTokens += e.total;
        if (k >= thirtyCutoffKey && k <= todayKey) thirtyDayTokens += e.total;
      }

      const isAllSource = sourceFilter !== 'desktop' && sourceFilter !== 'cli';
      const summaryGrandTotal = Number(summary.grandTotalTokens ?? summary.totalTokens ?? 0) || 0;
      let totalTokens = mapTotal;
      if (isAllSource) {
        totalTokens = mapTotal > 0 ? Math.max(mapTotal, summaryGrandTotal) : summaryGrandTotal;
        if (validKeys.length === 0) {
          todayTokens = Number(summary.todayTokens ?? 0) || 0;
          sevenDayTokens = Number(summary.sevenDayTokens ?? 0) || 0;
          monthTokens = Number(summary.monthTokens ?? 0) || 0;
          thirtyDayTokens = Number(summary.thirtyDayTokens ?? summary.monthTokens ?? 0) || 0;
          totalInput = Number(summary.totalInputTokens ?? 0) || 0;
          totalOutput = Number(summary.totalOutputTokens ?? 0) || 0;
          totalCache = Number(summary.totalCacheTokens ?? 0) || 0;
          totalSteps = Number(summary.totalSteps ?? 0) || 0;
          activeDays = Number(summary.activeDaysCount ?? 0) || 0;
        }
      }

      // API 参考等值按来源独立映射（costEstimateBySource / costEstimate / referenceCost）
      const ceBySrc = usageData?.costEstimateBySource && typeof usageData.costEstimateBySource === 'object'
        ? usageData.costEstimateBySource
        : null;
      const pickValidCe = (candidates) => {
        for (const cand of candidates) {
          if (cand && typeof cand === 'object' && (Number(cand.pricedCostUSD ?? cand.totalUsd ?? 0) || 0) > 0) {
            return cand;
          }
        }
        return candidates.find((cand) => cand && typeof cand === 'object') || null;
      };
      const srcCe = isAllSource
        ? pickValidCe([ceBySrc?.all, usageData?.costEstimate, summary?.costEstimate])
        : (ceBySrc ? (ceBySrc[sourceFilter] || null) : null);
      const pricedUsd = Number(srcCe?.pricedCostUSD ?? srcCe?.totalUsd ?? 0) || 0;
      let costNum = 0;
      let isApproxCost = false;
      let costSub = '';

      if (pricedUsd > 0) {
        costNum = pricedUsd;
        isApproxCost = false;
        const covPct = srcCe?.coveragePercent;
        const covStr = (covPct !== null && covPct !== undefined && Number.isFinite(Number(covPct)))
          ? ('已计价覆盖 ' + Math.round(Number(covPct)) + '%')
          : '已识别模型参考折算';
        const curMonthUsd = isAllSource ? (Number(usageData?.costEstimateCurrentMonth?.pricedCostUSD ?? 0) || 0) : 0;
        costSub = covStr + (curMonthUsd > 0 ? (' · 本月 $' + curMonthUsd.toFixed(2)) : '');
      } else if (isAllSource) {
        const hybridUsd = Number(usageData?.referenceCost?.hybrid?.hybrid?.combinedTotalUSD ?? 0) || 0;
        const refAllUsd = Number(usageData?.referenceCost?.all?.totalCostUSD ?? 0) || 0;
        const legacyUsd = [
          usageData?.referenceCost?.totalUsd,
          usageData?.costEstimate?.totalUsd,
          summary?.pricedCostUSD,
          summary?.totalCostUsd
        ].map((v) => Number(v) || 0).find((n) => n > 0) || 0;
        if (hybridUsd > 0) {
          costNum = hybridUsd;
          isApproxCost = true;
          costSub = '混合参考折算 · 非实付';
        } else if (refAllUsd > 0) {
          costNum = refAllUsd;
          isApproxCost = true;
          costSub = '参考模型折算 · 非实付';
        } else if (legacyUsd > 0) {
          costNum = legacyUsd;
          isApproxCost = false;
          costSub = '参考模型折算 · 非实付';
        } else {
          costSub = totalTokens > 0 ? '缺少可用费率模型明细' : '暂无用量记录';
        }
      } else if (totalTokens > 0 && (totalInput > 0 || totalOutput > 0 || totalCache > 0)) {
        const tier = usageData?.referenceCost?.all?.matchedTier || {};
        const rIn = Number(tier.inputPerMillion ?? 0.75);
        const rCa = Number(tier.cacheReadPerMillion ?? 0.075);
        const rOut = Number(tier.outputPerMillion ?? 3.75);
        costNum = (totalInput * rIn + totalCache * rCa + totalOutput * rOut) / 1000000;
        isApproxCost = costNum > 0;
        costSub = (sourceFilter === 'desktop' ? '桌面端' : 'CLI') + '参考折算 · 非实付';
      } else {
        costSub = '该来源暂无记录';
      }

      const costStr = costNum <= 0
        ? '—'
        : (costNum < 0.01 ? ((isApproxCost ? '约 ' : '') + '<$0.01') : ((isApproxCost ? '约 $' : '$') + costNum.toFixed(2)));

      // 构建日 / 周 / 月趋势桶；若当前窗口全 0 但存在历史数据则重锚至最新有记录日期
      const buildBuckets = (anchorDt) => {
        const buckets = [];
        if (periodMode === 'week') {
          const anchorOff = (anchorDt.getDay() + 6) % 7;
          const anchorMon = new Date(anchorDt.getFullYear(), anchorDt.getMonth(), anchorDt.getDate() - anchorOff);
          for (let i = 11; i >= 0; i--) {
            const mon = new Date(anchorMon.getFullYear(), anchorMon.getMonth(), anchorMon.getDate() - i * 7);
            const sun = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + 6);
            const key = fmtUsageLocalDateKey(mon);
            let total = 0, input = 0, output = 0, cache = 0, steps = 0, days = 0;
            for (let dIdx = 0; dIdx < 7; dIdx++) {
              const dk = fmtUsageLocalDateKey(new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + dIdx));
              const e = getUsageDayEntry(activeMap[dk]);
              total += e.total; input += e.input; output += e.output; cache += e.cache; steps += e.steps;
              if (e.total > 0) days += 1;
            }
            const monLbl = String(mon.getMonth() + 1).padStart(2, '0') + '/' + String(mon.getDate()).padStart(2, '0');
            const sunLbl = String(sun.getMonth() + 1).padStart(2, '0') + '/' + String(sun.getDate()).padStart(2, '0');
            buckets.push({
              key,
              shortLabel: monLbl,
              rangeLabel: (key === thisWeekStartKey ? '本周 · ' : '') + monLbl + ' ~ ' + sunLbl,
              total, input, output, cache, steps, activeDays: days
            });
          }
          return buckets;
        }
        if (periodMode === 'month') {
          const anchorYm = new Date(anchorDt.getFullYear(), anchorDt.getMonth(), 1);
          const monthAgg = new Map();
          for (const k of validKeys) {
            const ym = k.slice(0, 7);
            const e = getUsageDayEntry(activeMap[k]);
            const cur = monthAgg.get(ym) || { total: 0, input: 0, output: 0, cache: 0, steps: 0, activeDays: 0 };
            cur.total += e.total; cur.input += e.input; cur.output += e.output; cur.cache += e.cache; cur.steps += e.steps;
            if (e.total > 0) cur.activeDays += 1;
            monthAgg.set(ym, cur);
          }
          for (let i = 11; i >= 0; i--) {
            const md = new Date(anchorYm.getFullYear(), anchorYm.getMonth() - i, 1);
            const ym = md.getFullYear() + '-' + String(md.getMonth() + 1).padStart(2, '0');
            const agg = monthAgg.get(ym) || { total: 0, input: 0, output: 0, cache: 0, steps: 0, activeDays: 0 };
            buckets.push({
              key: ym,
              shortLabel: (md.getMonth() + 1) + '月',
              rangeLabel: ym + (ym === monthPrefix ? ' (本月)' : ''),
              ...agg
            });
          }
          return buckets;
        }
        for (let i = 13; i >= 0; i--) {
          const dt = new Date(anchorDt.getFullYear(), anchorDt.getMonth(), anchorDt.getDate() - i);
          const dk = fmtUsageLocalDateKey(dt);
          const e = getUsageDayEntry(activeMap[dk]);
          buckets.push({
            key: dk,
            shortLabel: dk.slice(5),
            rangeLabel: dk + (dk === todayKey ? ' (今日)' : ''),
            ...e,
            activeDays: e.total > 0 ? 1 : 0
          });
        }
        return buckets;
      };

      let buckets = buildBuckets(now);
      const windowSum = buckets.reduce((acc, b) => acc + b.total, 0);
      if (windowSum === 0 && nonZeroKeys.length > 0) {
        const latestNonZeroDt = parseUsageDateKey(nonZeroKeys[nonZeroKeys.length - 1]);
        if (latestNonZeroDt) buckets = buildBuckets(latestNonZeroDt);
      }

      return {
        todayTokens,
        todaySteps,
        sevenDayTokens,
        thisWeekTokens,
        monthTokens,
        thirtyDayTokens,
        totalTokens,
        totalInput,
        totalOutput,
        totalCache,
        totalSteps,
        activeDays,
        costNum,
        costStr,
        costSub,
        hasMapKeys: validKeys.length > 0,
        buckets
      };
    }

    function renderUsageBodyHtml(usageData) {
      const m = computeUsageMetricsAndBuckets(usageData, latestSnap?.usageSummary || {}, usageSourceFilter, usagePeriodMode, new Date());
      const showRefCost = Boolean(
        typeof getEffectiveShowApiRefCost === 'function'
          ? getEffectiveShowApiRefCost(latestSnap, cachedContextResp)
          : (typeof latestSnap?.showApiReferenceCost === 'boolean' ? latestSnap.showApiReferenceCost : remoteShowApiRefCost)
      );

      // 输入 / 缓存 / 输出构成
      const ioSum = m.totalInput + m.totalCache + m.totalOutput;
      const inPct = ioSum > 0 ? Math.round((m.totalInput / ioSum) * 100) : 0;
      const caPct = ioSum > 0 ? Math.round((m.totalCache / ioSum) * 100) : 0;
      const outPct = ioSum > 0 ? Math.max(0, 100 - inPct - caPct) : 0;
      const hitBase = m.totalInput + m.totalCache;
      const cacheShareStr = hitBase > 0 ? ('缓存占比 ' + Math.round((m.totalCache / hitBase) * 100) + '%') : (m.totalSteps > 0 ? (fmtNumShort(m.totalSteps) + ' 步') : '暂无明细');
      const breakdownHtml = '<div class="usage-breakdown-card">' +
        '<div class="usage-card-head">' +
          '<span class="usage-card-title">Token 构成</span>' +
          '<span class="usage-card-sub">' + esc(cacheShareStr) + '</span>' +
        '</div>' +
        '<div class="usage-stack-bar" aria-hidden="true">' +
          (ioSum > 0
            ? '<span class="usage-seg-in" style="width:' + inPct + '%"></span><span class="usage-seg-cache" style="width:' + caPct + '%"></span><span class="usage-seg-out" style="width:' + outPct + '%"></span>'
            : '') +
        '</div>' +
        '<div class="usage-breakdown-legend">' +
          '<div class="usage-leg-item"><div class="usage-leg-lbl"><i class="usage-leg-dot in"></i><span>输入</span></div><div class="usage-leg-val">' + esc(fmtNumShort(m.totalInput)) + (ioSum > 0 ? ' (' + inPct + '%)' : '') + '</div></div>' +
          '<div class="usage-leg-item"><div class="usage-leg-lbl"><i class="usage-leg-dot cache"></i><span>缓存</span></div><div class="usage-leg-val">' + esc(fmtNumShort(m.totalCache)) + (ioSum > 0 ? ' (' + caPct + '%)' : '') + '</div></div>' +
          '<div class="usage-leg-item"><div class="usage-leg-lbl"><i class="usage-leg-dot out"></i><span>输出</span></div><div class="usage-leg-val">' + esc(fmtNumShort(m.totalOutput)) + (ioSum > 0 ? ' (' + outPct + '%)' : '') + '</div></div>' +
        '</div>' +
      '</div>';

      // 多维度趋势与明细（按日 / 按周 / 按月）
      const buckets = m.buckets || [];
      const hasAnyBucketVal = buckets.some((b) => b.total > 0);
      let maxVal = 1;
      for (const b of buckets) {
        if (b.total > maxVal) maxVal = b.total;
      }
      let activeBucket = buckets.find((b) => b.key === selectedUsageBucketKey) || null;
      if (!activeBucket && buckets.length) {
        for (let i = buckets.length - 1; i >= 0; i--) {
          if (buckets[i].total > 0) { activeBucket = buckets[i]; break; }
        }
        if (!activeBucket) activeBucket = buckets[buckets.length - 1];
      }
      if (activeBucket) selectedUsageBucketKey = activeBucket.key;

      const periodTitle = usagePeriodMode === 'week' ? '近 12 周趋势' : (usagePeriodMode === 'month' ? '近 12 月趋势' : '近 14 天趋势');
      const windowTotal = buckets.reduce((acc, b) => acc + b.total, 0);
      let trendBodyHtml = '';
      if (m.hasMapKeys || hasAnyBucketVal) {
        const midBucket = buckets[Math.floor(buckets.length / 2)];
        const barsHtml = '<div class="usage-bars" role="list" aria-label="' + esc(periodTitle) + '">' +
          buckets.map((b) => {
            const h = b.total > 0 ? Math.max(10, Math.round((b.total / maxVal) * 100)) : 6;
            const isSel = activeBucket && activeBucket.key === b.key;
            const cls = 'usage-bar-col' + (isSel ? ' is-selected' : '') + (b.total <= 0 ? ' is-zero' : '');
            return '<button class="' + cls + '" type="button" data-usage-bucket="' + esc(b.key) + '" style="height:' + h + '%" title="' + esc(b.rangeLabel + ': ' + fmtNumShort(b.total)) + '" aria-label="' + esc(b.rangeLabel + ' ' + fmtNumShort(b.total)) + '"></button>';
          }).join('') +
        '</div>' +
        (buckets.length >= 3
          ? '<div class="usage-axis"><span>' + esc(buckets[0].shortLabel) + '</span><span>' + esc(midBucket.shortLabel) + '</span><span>' + esc(buckets[buckets.length - 1].shortLabel) + '</span></div>'
          : '');

        const focusSub = activeBucket
          ? ('入 ' + fmtNumShort(activeBucket.input) + ' · 缓 ' + fmtNumShort(activeBucket.cache) + ' · 出 ' + fmtNumShort(activeBucket.output) + (activeBucket.activeDays > 1 ? (' · 活跃 ' + activeBucket.activeDays + ' 天') : (activeBucket.steps > 0 ? (' · ' + activeBucket.steps + ' 步') : '')))
          : '';
        const focusHtml = activeBucket
          ? '<div class="usage-bucket-focus">' +
              '<div class="usage-focus-top"><span>' + esc(activeBucket.rangeLabel) + '</span><span>' + esc(fmtNumShort(activeBucket.total)) + ' tok</span></div>' +
              '<div class="usage-focus-sub">' + esc(focusSub) + '</div>' +
            '</div>'
          : '';

        const nonZeroDesc = buckets.filter((b) => b.total > 0).slice().reverse();
        const detailRows = (nonZeroDesc.length ? nonZeroDesc : buckets.slice().reverse()).slice(0, 5);
        const detailHtml = '<div class="usage-detail-list">' +
          detailRows.map((b) => {
            const isSel = activeBucket && activeBucket.key === b.key;
            const wPct = b.total > 0 ? Math.max(4, Math.round((b.total / maxVal) * 100)) : 0;
            return '<button class="usage-detail-row' + (isSel ? ' is-selected' : '') + '" type="button" data-usage-bucket="' + esc(b.key) + '">' +
              '<div class="usage-detail-top"><span class="usage-detail-lbl">' + esc(b.rangeLabel) + '</span><span class="usage-detail-val">' + esc(fmtNumShort(b.total)) + '</span></div>' +
              '<div class="usage-detail-sub">入 ' + esc(fmtNumShort(b.input)) + ' · 缓 ' + esc(fmtNumShort(b.cache)) + ' · 出 ' + esc(fmtNumShort(b.output)) + (b.activeDays > 1 ? (' · ' + b.activeDays + ' 天') : '') + '</div>' +
              '<div class="usage-detail-meter"><div class="usage-detail-fill" style="width:' + wPct + '%"></div></div>' +
            '</button>';
          }).join('') +
        '</div>';

        trendBodyHtml = barsHtml + focusHtml + detailHtml;
      } else {
        trendBodyHtml = '<div class="qreset">' + (usageSourceFilter === 'all' ? '点击右上角刷新同步完整日/周/月统计' : '该来源暂无日/周/月记录') + '</div>';
      }

      const trendCardHtml = '<div class="usage-trend-card">' +
        '<div class="usage-trend-head">' +
          '<div><div class="usage-card-title">' + esc(periodTitle) + '</div>' + (windowTotal > 0 ? '<div class="usage-card-sub">区间合计 ' + esc(fmtNumShort(windowTotal)) + '</div>' : '') + '</div>' +
          '<div class="usage-period-tabs" role="tablist" aria-label="统计维度切换">' +
            [['day', '按日'], ['week', '按周'], ['month', '按月']].map(([k, lbl]) =>
              '<button class="usage-period-btn' + (usagePeriodMode === k ? ' active' : '') + '" data-period="' + k + '" type="button" role="tab" aria-selected="' + (usagePeriodMode === k ? 'true' : 'false') + '">' + lbl + '</button>'
            ).join('') +
          '</div>' +
        '</div>' +
        trendBodyHtml +
      '</div>';

      return '<div class="usage-src-tabs">' +
          [['all', '全部'], ['desktop', '桌面端'], ['cli', 'CLI']].map(([k, lbl]) =>
            '<button class="usage-src-btn' + (usageSourceFilter === k ? ' active' : '') + '" data-src="' + k + '" type="button">' + lbl + '</button>'
          ).join('') +
        '</div>' +
        '<div class="usage-kpi-grid">' +
          '<div class="ctx-stat-box"><div class="ctx-stat-lbl">今日用量</div><div class="ctx-stat-val">' + esc(fmtNumShort(m.todayTokens)) + '</div>' + (m.todaySteps > 0 ? '<div class="usage-kpi-sub">' + esc(String(m.todaySteps)) + ' 步</div>' : '') + '</div>' +
          '<div class="ctx-stat-box"><div class="ctx-stat-lbl">近 7 天</div><div class="ctx-stat-val">' + esc(fmtNumShort(m.sevenDayTokens)) + '</div><div class="usage-kpi-sub">本周 ' + esc(fmtNumShort(m.thisWeekTokens)) + '</div></div>' +
          '<div class="ctx-stat-box"><div class="ctx-stat-lbl">本月用量</div><div class="ctx-stat-val">' + esc(fmtNumShort(m.monthTokens)) + '</div><div class="usage-kpi-sub">近 30 天 ' + esc(fmtNumShort(m.thirtyDayTokens)) + '</div></div>' +
          '<div class="ctx-stat-box"><div class="ctx-stat-lbl">累计总用量</div><div class="ctx-stat-val">' + esc(fmtNumShort(m.totalTokens)) + '</div><div class="usage-kpi-sub">' + (m.activeDays > 0 ? ('活跃 ' + m.activeDays + ' 天') : '全历史统计') + '</div></div>' +
        '</div>' +
        (showRefCost
          ? '<div class="ctx-stat-box usage-cost-box" data-usage-cost-box="1"><div class="usage-cost-left"><div class="ctx-stat-lbl">API 参考等值</div><div class="usage-kpi-sub">' + esc(m.costSub) + '</div></div><div class="usage-cost-val">' + esc(m.costStr) + '</div></div>'
          : '') +
        breakdownHtml +
        trendCardHtml;
    }

    function computeProjectUsageView(usageData, sourceFilter, rangeKey, includeArchived) {
      const pu = usageData?.projectUsage;
      const rawProjects = Array.isArray(pu?.projects) ? pu.projects : [];
      const src = (sourceFilter === 'desktop' || sourceFilter === 'cli') ? sourceFilter : 'all';
      const rKey = (rangeKey === 'month' || rangeKey === 'week7' || rangeKey === 'today') ? rangeKey : 'all';
      const incArch = includeArchived !== false;

      let grandTotal = 0;
      let totalConvs = 0;
      let totalArchivedConvs = 0;
      const projects = [];

      for (const proj of rawProjects) {
        if (!proj) continue;
        const convList = [];
        let pTotal = 0, pInput = 0, pCache = 0, pOutput = 0, pSteps = 0, pCost = 0;
        let pArchCount = 0;

        for (const conv of (Array.isArray(proj.conversations) ? proj.conversations : [])) {
          if (!conv) continue;
          if (src !== 'all' && conv.source !== src) continue;
          const isArch = Boolean(conv.archived || proj.archived);
          if (!incArch && isArch) continue;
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
          if (isArch) pArchCount += 1;

          convList.push({
            id: conv.id,
            title: conv.title || ('对话 ' + String(conv.id || '').slice(0, 8)),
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
        totalArchivedConvs += pArchCount;
        projects.push({
          id: proj.id,
          name: proj.name || proj.id,
          archived: Boolean(proj.archived),
          special: Boolean(proj.special),
          total: pTotal,
          input: pInput,
          cache: pCache,
          output: pOutput,
          steps: pSteps,
          costUSD: pCost,
          archivedCount: pArchCount,
          conversations: convList
        });
      }

      projects.sort((a, b) => (b.total - a.total) || String(a.name || '').localeCompare(String(b.name || '')));
      return {
        hasData: Boolean(pu && Array.isArray(pu.projects)),
        grandTotal,
        totalConvs,
        totalArchivedConvs,
        projects
      };
    }

    function fmtProjCostStr(usd) {
      const n = Number(usd || 0);
      if (!(n > 0)) return '';
      return n < 0.01 ? '<$0.01' : ('$' + n.toFixed(2));
    }

    function renderProjectUsageBodyHtml(usageData) {
      const view = computeProjectUsageView(usageData, usageSourceFilter, projectUsageRange, projectUsageIncludeArchived);
      const showRefCost = Boolean(
        typeof getEffectiveShowApiRefCost === 'function'
          ? getEffectiveShowApiRefCost(latestSnap, cachedContextResp)
          : (typeof latestSnap?.showApiReferenceCost === 'boolean' ? latestSnap.showApiReferenceCost : remoteShowApiRefCost)
      );
      const rangeLabels = { all: '全量历史', month: '本月', week7: '近 7 天', today: '今日' };

      const srcTabsHtml = '<div class="usage-src-tabs">' +
        [['all', '全部'], ['desktop', '桌面端'], ['cli', 'CLI']].map(([k, lbl]) =>
          '<button class="usage-src-btn' + (usageSourceFilter === k ? ' active' : '') + '" data-src="' + k + '" type="button">' + lbl + '</button>'
        ).join('') +
      '</div>';

      const filterBarHtml = '<div class="proj-usage-filter-bar">' +
        '<div class="proj-usage-range-tabs" role="tablist" aria-label="项目统计时间范围">' +
          [['all', '全部'], ['month', '本月'], ['week7', '近7天'], ['today', '今日']].map(([k, lbl]) =>
            '<button class="proj-usage-range-btn' + (projectUsageRange === k ? ' active' : '') + '" data-proj-range="' + k + '" type="button" role="tab" aria-selected="' + (projectUsageRange === k ? 'true' : 'false') + '">' + lbl + '</button>'
          ).join('') +
        '</div>' +
        '<button id="btn-proj-toggle-archived" class="proj-usage-arch-btn' + (projectUsageIncludeArchived ? ' active' : '') + '" type="button" aria-pressed="' + (projectUsageIncludeArchived ? 'true' : 'false') + '">含归档</button>' +
      '</div>';

      const kpiHtml = '<div class="usage-kpi-grid">' +
        '<div class="ctx-stat-box"><div class="ctx-stat-lbl">' + esc(rangeLabels[projectUsageRange] || '全量历史') + '总用量</div><div class="ctx-stat-val">' + esc(fmtNumShort(view.grandTotal)) + '</div><div class="usage-kpi-sub">' + esc(String(view.projects.length)) + ' 个项目</div></div>' +
        '<div class="ctx-stat-box"><div class="ctx-stat-lbl">统计对话数</div><div class="ctx-stat-val">' + esc(String(view.totalConvs)) + '</div><div class="usage-kpi-sub">' + (projectUsageIncludeArchived ? ('含归档 ' + view.totalArchivedConvs + ' 条') : '仅活跃对话') + '</div></div>' +
      '</div>';

      let listHtml = '';
      if (!usageData && usageRefreshing) {
        listHtml = '<div class="qreset">正在统计各项目（含归档对话）Token 用量…</div>';
      } else if (!view.hasData) {
        listHtml = '<div class="qreset">点击右上角刷新同步按项目统计明细</div>';
      } else if (!view.projects.length) {
        listHtml = '<div class="qreset">当前筛选条件下暂无项目 Token 记录</div>';
      } else {
        const maxProjTok = Math.max(1, view.projects[0].total);
        listHtml = '<div class="proj-usage-list">' +
          view.projects.map((p) => {
            const isExp = expandedProjectUsageIds.has(p.id);
            const sharePct = view.grandTotal > 0 ? ((p.total / view.grandTotal) * 100) : 0;
            const shareText = sharePct >= 1 ? Math.round(sharePct) + '%' : (sharePct > 0 ? '<1%' : '0%');
            const barW = Math.max(4, Math.round((p.total / maxProjTok) * 100));
            const costBadge = showRefCost && p.costUSD > 0 ? (' · 约 ' + fmtProjCostStr(p.costUSD)) : '';
            const archBadge = p.archived ? '<span class="proj-usage-badge">已归档</span>' : '';
            const subLine = '入 ' + fmtNumShort(p.input) + ' · 缓 ' + fmtNumShort(p.cache) + ' · 出 ' + fmtNumShort(p.output) +
              ' · ' + p.conversations.length + ' 对话' + (p.archivedCount > 0 ? (' (含归档 ' + p.archivedCount + ')') : '') + costBadge;

            let convsHtml = '';
            if (isExp) {
              const showAll = expandedProjectConvShowAll.has(p.id);
              const limit = showAll ? p.conversations.length : 25;
              const slice = p.conversations.slice(0, limit);
              const maxConvTok = Math.max(1, p.conversations[0]?.total || 1);
              convsHtml = '<div class="proj-usage-convs">' +
                slice.map((c) => {
                  const cw = Math.max(4, Math.round((c.total / maxConvTok) * 100));
                  const tags = [];
                  if (c.archived) tags.push('<span class="proj-usage-badge">归档</span>');
                  if (c.source === 'cli') tags.push('<span class="proj-usage-badge">CLI</span>');
                  if (c.subagentCount > 0) tags.push('<span class="proj-usage-badge">+' + c.subagentCount + '子代理</span>');
                  const cCost = showRefCost && c.costUSD > 0 ? (' · ' + fmtProjCostStr(c.costUSD)) : '';
                  return '<div class="proj-usage-conv-row">' +
                    '<div class="proj-usage-conv-top">' +
                      '<span class="proj-usage-conv-title" title="' + esc(c.title) + '">' + esc(c.title) + '</span>' +
                      '<span class="proj-usage-conv-val">' + esc(fmtNumShort(c.total)) + '</span>' +
                    '</div>' +
                    '<div class="proj-usage-conv-meta">' +
                      '<span class="proj-usage-conv-badges">' + tags.join('') + (c.lastActiveDate ? '<span>' + esc(c.lastActiveDate) + '</span>' : '') + '</span>' +
                      '<span>入 ' + esc(fmtNumShort(c.input)) + ' · 缓 ' + esc(fmtNumShort(c.cache)) + ' · 出 ' + esc(fmtNumShort(c.output)) + esc(cCost) + '</span>' +
                    '</div>' +
                    '<div class="usage-detail-meter"><div class="usage-detail-fill" style="width:' + cw + '%"></div></div>' +
                  '</div>';
                }).join('') +
                (p.conversations.length > 25
                  ? '<button class="proj-usage-more-btn" type="button" data-proj-more="' + esc(p.id) + '">' + (showAll ? '收起部分对话' : ('展开剩余 ' + (p.conversations.length - 25) + ' 条对话')) + '</button>'
                  : '') +
              '</div>';
            }

            return '<div class="proj-usage-card' + (isExp ? ' is-expanded' : '') + '">' +
              '<button class="proj-usage-row" type="button" data-proj-id="' + esc(p.id) + '" aria-expanded="' + (isExp ? 'true' : 'false') + '">' +
                '<div class="proj-usage-row-top">' +
                  '<span class="proj-usage-name"><span class="proj-usage-caret">' + (isExp ? '▾' : '▸') + '</span><span class="proj-usage-name-txt">' + esc(p.name) + '</span>' + archBadge + '</span>' +
                  '<span class="proj-usage-val">' + esc(fmtNumShort(p.total)) + ' <small>(' + esc(shareText) + ')</small></span>' +
                '</div>' +
                '<div class="proj-usage-row-sub">' + esc(subLine) + '</div>' +
                '<div class="usage-detail-meter"><div class="usage-detail-fill" style="width:' + barW + '%"></div></div>' +
              '</button>' +
              convsHtml +
            '</div>';
          }).join('') +
        '</div>';
      }

      return srcTabsHtml + filterBarHtml + kpiHtml + listHtml;
    }

    function renderUsageDrawer(usageData) {
      const box = $('quota-drawer');
      if (!box || box.hidden) return;
      const tab = resolveEffectiveQuotaTab(getEffectiveDisplayConfig(latestSnap));
      if (tab === 'usage' || tab === 'projects') {
        renderQuotaDrawer(latestSnap, usageData);
      }
    }

    function renderQuotaDrawer(snap, explicitUsageData) {
      const box = $('quota-drawer');
      if (!box || box.hidden) return;
      const cfg = getEffectiveDisplayConfig(snap || latestSnap);
      const activeTab = resolveEffectiveQuotaTab(cfg);
      quotaDrawerTab = activeTab;
      const tabHtmlParts = [];
      if (cfg.showQuotaPill) {
        tabHtmlParts.push('<button class="quota-drawer-tab' + (activeTab === 'quota' ? ' active' : '') + '" data-quota-tab="quota" type="button" role="tab" aria-selected="' + (activeTab === 'quota' ? 'true' : 'false') + '">配额</button>');
      }
      if (cfg.showUsagePanel) {
        tabHtmlParts.push('<button class="quota-drawer-tab' + (activeTab === 'usage' ? ' active' : '') + '" data-quota-tab="usage" type="button" role="tab" aria-selected="' + (activeTab === 'usage' ? 'true' : 'false') + '">用量</button>');
        tabHtmlParts.push('<button class="quota-drawer-tab' + (activeTab === 'projects' ? ' active' : '') + '" data-quota-tab="projects" type="button" role="tab" aria-selected="' + (activeTab === 'projects' ? 'true' : 'false') + '">项目</button>');
      }
      const showTabs = tabHtmlParts.length > 1;

      const headerLeftHtml = showTabs
        ? '<div class="quota-drawer-tabs" role="tablist" aria-label="配额与用量切换">' +
            tabHtmlParts.join('') +
          '</div>'
        : '<strong style="font-size:13.5px;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' + (activeTab === 'projects' ? '按项目用量' : (activeTab === 'usage' ? '本机已记录用量' : '双窗口剩余配额')) + '</strong>';

      const isUsageKind = activeTab === 'usage' || activeTab === 'projects';
      const refreshBtnId = isUsageKind ? 'btn-refresh-usage' : 'btn-refresh-quota';
      const isSpin = isUsageKind ? usageRefreshing : quotaRefreshing;
      const refreshBtnHtml = '<button id="' + refreshBtnId + '" class="icon-btn drawer-refresh-btn' + (isSpin ? ' is-spinning' : '') + '" type="button"' + (isSpin ? ' disabled' : '') + '>' + REFRESH_ICON_SVG + '<span>' + (isSpin ? '刷新中' : '刷新') + '</span></button>';

      let bodyHtml = '';
      if (activeTab === 'projects') {
        bodyHtml = renderProjectUsageBodyHtml(explicitUsageData !== undefined ? explicitUsageData : cachedUsageData);
      } else if (activeTab === 'usage') {
        bodyHtml = renderUsageBodyHtml(explicitUsageData !== undefined ? explicitUsageData : cachedUsageData);
      } else {
        const computeWindowPace = (b, windowMs, windowLabel) => {
          if (!b || b.disabled || typeof b.remainingFraction !== 'number' || !Number.isFinite(b.remainingFraction) || !b.resetTime || !(windowMs > 0)) return null;
          const resetMs = new Date(b.resetTime).getTime();
          if (!Number.isFinite(resetMs)) return null;
          const remainingMs = resetMs - Date.now();
          if (remainingMs <= 0 || remainingMs > windowMs + 60000) return null;
          const expectedPct = Math.max(0, Math.min(100, (remainingMs / windowMs) * 100));
          const actualPct = Math.max(0, Math.min(100, b.remainingFraction * 100));
          const elapsedPct = Math.max(0, Math.min(100, 100 - expectedPct));
          const deltaPct = actualPct - expectedPct;
          const expRound = Math.round(expectedPct);
          const absRound = Math.round(Math.abs(deltaPct));
          let level = 'ok';
          let text = absRound === 0 ? ('应剩 ' + expRound + '% · 同步') : ('应剩 ' + expRound + '% · 富余 ' + absRound + '%');
          if (deltaPct < -0.05 && deltaPct > -10) {
            level = 'warn';
            text = '应剩 ' + expRound + '% · 偏快 ' + Math.max(1, absRound) + '%';
          } else if (deltaPct <= -10) {
            level = 'over';
            text = '应剩 ' + expRound + '% · 超标 ' + absRound + '%';
          }
          const tip = '按 ' + windowLabel + '匀速：周期已过 ' + elapsedPct.toFixed(1) + '%，此刻应剩 ' + expectedPct.toFixed(1) + '%；当前剩 ' + actualPct.toFixed(1) + '%，' + (deltaPct >= 0 ? '富余 ' : '超标 ') + Math.abs(deltaPct).toFixed(1) + '%';
          return { expectedPct, level, text, tip };
        };
        const renderPool = (title, pool) => {
          const rows = [];
          if (pool?.fiveHour) {
            rows.push(['5 小时限额', pool.fiveHour, 5 * 60 * 60 * 1000, '5 小时']);
          }
          if (pool?.weekly) {
            rows.push(['每周限额', pool.weekly, 7 * 24 * 60 * 60 * 1000, '7 天']);
          }
          if (!rows.length && pool) {
            rows.push(['当前额度', pool, 0, '']);
          }
          const hasDual = Boolean(pool?.fiveHour || pool?.weekly);
          return '<div class="qcard"><div class="qhead"><span>' + esc(title) + '</span>' + (hasDual ? '' : ('<span style="color:' + qColor(pool?.remainingFraction) + '">' + fmtPctOne(pool?.remainingFraction) + '</span>')) + '</div>' +
            rows.map(([label, b, windowMs, windowLabel]) => {
              const pct = typeof b.remainingFraction === 'number' ? Math.max(0, Math.min(100, b.remainingFraction * 100)) : 0;
              const col = qColor(b.remainingFraction);
              const pace = windowMs > 0 ? computeWindowPace(b, windowMs, windowLabel) : null;
              return '<div class="qsub"' + (pace ? ' title="' + esc(pace.tip) + '"' : '') + '><div class="qsub-row"><span>' + esc(label) + '</span><strong style="color:' + col + '">' + fmtPctOne(b.remainingFraction) + '</strong></div>' +
                '<div class="qbar"><div class="qbar-track"><div class="qfill" style="width:' + pct.toFixed(1) + '%;background:' + col + '"></div></div>' +
                (pace ? '<div class="qpace-marker is-' + pace.level + '" style="left:' + pace.expectedPct.toFixed(1) + '%"></div>' : '') +
                '</div>' +
                '<div class="qreset-row"><span class="qreset">' + esc(fmtReset(b.resetTime)) + '</span>' +
                (pace ? '<span class="qpace-tag is-' + pace.level + '">' + esc(pace.text) + '</span>' : '') +
                '</div></div>';
            }).join('') + '</div>';
        };
        const effSnap = snap || latestSnap;
        bodyHtml = effSnap
          ? (renderPool('Gemini 4 / 3.8', effSnap?.quota?.gemini) + renderPool('Claude 5.5 / GPT', effSnap?.quota?.claude))
          : '<div class="qreset">正在连接电脑端获取配额…</div>';
      }

      box.innerHTML =
        '<div class="quota-drawer-head">' +
          headerLeftHtml +
          refreshBtnHtml +
        '</div>' +
        bodyHtml;

      box.querySelectorAll?.('[data-quota-tab]')?.forEach?.((tabBtn) => {
        tabBtn.onclick = (e) => {
          e?.stopPropagation?.();
          const rawTab = tabBtn.getAttribute('data-quota-tab');
          const nextTab = (rawTab === 'usage' || rawTab === 'projects') ? rawTab : 'quota';
          if (nextTab === quotaDrawerTab) return;
          quotaDrawerTab = nextTab;
          renderQuotaDrawer(latestSnap);
          if ((nextTab === 'usage' || nextTab === 'projects') && !cachedUsageData) {
            void fetchUsageData(false);
          }
        };
      });

      if (activeTab === 'projects') {
        box.querySelectorAll?.('.usage-src-btn')?.forEach?.((btn) => {
          btn.onclick = (e) => {
            e?.stopPropagation?.();
            usageSourceFilter = btn.getAttribute('data-src') || 'all';
            try { sessionStorage.setItem(USAGE_SRC_SESSION_KEY, usageSourceFilter); } catch {}
            renderQuotaDrawer(latestSnap, cachedUsageData);
          };
        });
        box.querySelectorAll?.('[data-proj-range]')?.forEach?.((btn) => {
          btn.onclick = (e) => {
            e?.stopPropagation?.();
            const r = btn.getAttribute('data-proj-range') || 'all';
            projectUsageRange = (r === 'month' || r === 'week7' || r === 'today') ? r : 'all';
            try { sessionStorage.setItem(PROJ_USAGE_RANGE_SESSION_KEY, projectUsageRange); } catch {}
            renderQuotaDrawer(latestSnap, cachedUsageData);
          };
        });
        const archBtn = $('btn-proj-toggle-archived');
        if (archBtn) {
          archBtn.onclick = (e) => {
            e?.stopPropagation?.();
            projectUsageIncludeArchived = !projectUsageIncludeArchived;
            try { sessionStorage.setItem(PROJ_USAGE_ARCH_SESSION_KEY, projectUsageIncludeArchived ? '1' : '0'); } catch {}
            renderQuotaDrawer(latestSnap, cachedUsageData);
          };
        }
        box.querySelectorAll?.('[data-proj-id]')?.forEach?.((btn) => {
          btn.onclick = (e) => {
            e?.stopPropagation?.();
            const pid = btn.getAttribute('data-proj-id') || '';
            if (!pid) return;
            if (expandedProjectUsageIds.has(pid)) expandedProjectUsageIds.delete(pid);
            else expandedProjectUsageIds.add(pid);
            renderQuotaDrawer(latestSnap, cachedUsageData);
          };
        });
        box.querySelectorAll?.('[data-proj-more]')?.forEach?.((btn) => {
          btn.onclick = (e) => {
            e?.stopPropagation?.();
            const pid = btn.getAttribute('data-proj-more') || '';
            if (!pid) return;
            if (expandedProjectConvShowAll.has(pid)) expandedProjectConvShowAll.delete(pid);
            else expandedProjectConvShowAll.add(pid);
            renderQuotaDrawer(latestSnap, cachedUsageData);
          };
        });
        const refUsage = $('btn-refresh-usage');
        if (refUsage) {
          refUsage.onclick = (e) => {
            e?.stopPropagation?.();
            void fetchUsageData(true);
          };
        }
      } else if (activeTab === 'usage') {
        box.querySelectorAll?.('.usage-src-btn')?.forEach?.((btn) => {
          btn.onclick = (e) => {
            e?.stopPropagation?.();
            usageSourceFilter = btn.getAttribute('data-src') || 'all';
            selectedUsageBucketKey = '';
            try { sessionStorage.setItem(USAGE_SRC_SESSION_KEY, usageSourceFilter); } catch {}
            renderQuotaDrawer(latestSnap, cachedUsageData);
          };
        });
        box.querySelectorAll?.('.usage-period-btn')?.forEach?.((btn) => {
          btn.onclick = (e) => {
            e?.stopPropagation?.();
            const nextPeriod = btn.getAttribute('data-period') || 'day';
            usagePeriodMode = (nextPeriod === 'week' || nextPeriod === 'month') ? nextPeriod : 'day';
            selectedUsageBucketKey = '';
            try { sessionStorage.setItem(USAGE_PERIOD_SESSION_KEY, usagePeriodMode); } catch {}
            renderQuotaDrawer(latestSnap, cachedUsageData);
          };
        });
        box.querySelectorAll?.('[data-usage-bucket]')?.forEach?.((btn) => {
          btn.onclick = (e) => {
            e?.stopPropagation?.();
            const key = btn.getAttribute('data-usage-bucket') || '';
            if (!key) return;
            selectedUsageBucketKey = key;
            renderQuotaDrawer(latestSnap, cachedUsageData);
          };
        });
        const refUsage = $('btn-refresh-usage');
        if (refUsage) {
          refUsage.onclick = (e) => {
            e?.stopPropagation?.();
            void fetchUsageData(true);
          };
        }
      } else {
        const refQuota = $('btn-refresh-quota');
        if (refQuota) {
          refQuota.onclick = async (e) => {
            e?.stopPropagation?.();
            if (quotaRefreshing) return;
            quotaRefreshing = true;
            renderQuotaDrawer(latestSnap);
            try {
              const r = await apiAction({ action: 'refresh-quota' });
              if (r?.ok) showToast('已刷新配额');
              else showToast(r?.error || r?.actionResult?.error || '刷新额度失败，请检查网络或稍后重试');
            } catch (err) {
              showToast(humanizeRemoteError(err?.message, '刷新额度失败，请检查网络或稍后重试'));
            } finally {
              quotaRefreshing = false;
              renderQuotaDrawer(latestSnap);
            }
          };
        }
      }
    }

    let selectedProjectId = null;
    let selectedProjectFallbackName = '';
    let selectedProjectEpoch = 0;
    let clientSyncEpoch = 0;
    let minAcceptableReqStartEpoch = 0;
    let lastRenderedServerBootId = '';
    let lastRenderedServerBootAt = 0;
    let lastRenderedServerSnapSeq = 0;
    const retiredServerBootIds = new Set();
    let lastNavActionSeq = 0;

    function isNonProjectBucket(raw) {
      const pid = String(raw || '').trim();
      return !pid || pid === 'ungrouped' || pid === 'outside-of-project' || pid === 'standalone' || pid === 'default' || pid === 'pinned' || /^dom:/i.test(pid) || /^name:/i.test(pid);
    }

    function normalizeProjectId(raw) {
      const pid = String(raw || '').trim();
      return isNonProjectBucket(pid) ? '' : pid;
    }

    function setUserSelectedProject(rawPid, fallbackName) {
      selectedProjectId = normalizeProjectId(rawPid);
      selectedProjectFallbackName = selectedProjectId ? String(fallbackName || '').trim() : '';
      selectedProjectEpoch = ++clientSyncEpoch;
      return selectedProjectEpoch;
    }

    // 方案 A：仅首次加载按宿主初始化选中项目；之后完全由手机端操作决定，不因桌面切换或后台轮询反向改写
    function syncSelectedProjectFromSnapshot(snap) {
      if (!snap || snap.ok === false) return;
      const snapPid = normalizeProjectId(snap.currentProjectId);
      const projects = Array.isArray(snap.projects) ? snap.projects : null;
      const hasProj = (pid) => Boolean(pid && (!projects || projects.some((p) => p && p.id === pid)));
      if (selectedProjectId === null) {
        selectedProjectId = hasProj(snapPid) ? snapPid : '';
        return;
      }
      if (selectedProjectId && !hasProj(selectedProjectId)) {
        selectedProjectId = '';
        selectedProjectFallbackName = '';
      }
    }

    function getEffectiveSelectedProject(snap) {
      const projects = Array.isArray(snap?.projects) ? snap.projects : [];
      const pid = selectedProjectId !== null
        ? selectedProjectId
        : normalizeProjectId(snap?.currentProjectId);
      if (!pid) return { id: '', name: '' };
      const matched = projects.find((p) => p && p.id === pid);
      const name = String(
        matched?.name ||
        (pid === normalizeProjectId(snap?.currentProjectId) ? snap?.currentProjectName : '') ||
        selectedProjectFallbackName ||
        ''
      ).trim();
      return { id: pid, name };
    }

    function resolveConversationProjectName(snap) {
      if (!snap || snap.ok === false) return '';
      if (snap.isNewConversation) {
        return getEffectiveSelectedProject(snap).name || '';
      }
      const isPlaceholderLabel = (v) => {
        const s = String(v || '').trim();
        return !s || s === '默认项目' || s === '未归属项目' || s === '独立对话' || s === '未命名项目';
      };
      const rawCurPid = String(snap.currentProjectId || '').trim();
      if (rawCurPid === 'ungrouped' || rawCurPid === 'outside-of-project' || rawCurPid === 'standalone') {
        return '';
      }
      const projects = Array.isArray(snap.projects) ? snap.projects : [];
      const curPid = normalizeProjectId(snap.currentProjectId);
      const directName = String(snap.currentProjectName || '').trim();
      if (!isPlaceholderLabel(directName)) return directName;
      if (curPid) {
        const matchedProj = projects.find((p) => p && p.id === curPid && !isPlaceholderLabel(p.name));
        if (matchedProj?.name) return String(matchedProj.name).trim();
      }
      const activeCid = String(snap.activeConversationId || snap.sessionId || '').trim();
      if (activeCid) {
        const matchedConv = Array.isArray(snap.conversations)
          ? snap.conversations.find((c) => c && c.id === activeCid)
          : null;
        const matchedArch = !matchedConv && Array.isArray(archivedConvsCache)
          ? archivedConvsCache.find((c) => c && c.id === activeCid)
          : null;
        const resolvedConv = matchedConv || matchedArch;
        if (resolvedConv) {
          const rawConvPid = String(resolvedConv.projectId || '').trim();
          if (rawConvPid === 'ungrouped' || rawConvPid === 'outside-of-project' || rawConvPid === 'standalone') {
            return '';
          }
          const convProjName = String(resolvedConv.projectName || '').trim();
          if (!isPlaceholderLabel(convProjName)) return convProjName;
          const convPid = normalizeProjectId(resolvedConv.projectId);
          if (convPid) {
            const pByConv = projects.find((p) => p && p.id === convPid && !isPlaceholderLabel(p.name));
            if (pByConv?.name) return String(pByConv.name).trim();
          }
        }
      }
      return '';
    }

    function syncTopbarProjectBadge(projectName) {
      const el = $('conv-project-badge');
      if (!el) return;
      const clean = String(projectName || '').trim();
      el.textContent = clean;
      el.title = clean ? ('所属项目：' + clean) : '';
      el.hidden = !clean;
    }

    function syncNewChatButtonUi(snap) {
      void snap;
      const newChatLabelEl = $('new-chat-label');
      if (newChatLabelEl) newChatLabelEl.textContent = '＋对话';
      const newChatBtnEl = $('btn-new-chat');
      if (newChatBtnEl) {
        newChatBtnEl.title = '新建空白默认对话';
      }
    }

    function setConnBannerVisible(visible, msg) {
      const el = $('conn-banner');
      if (!el) return;
      if (visible && msg) {
        const msgElBanner = $('conn-banner-msg');
        if (msgElBanner) msgElBanner.textContent = msg;
      }
      el.hidden = !visible;
      for (const boxId of ['context-drawer', 'usage-drawer', 'quota-drawer']) {
        const box = $(boxId);
        if (box && !box.hidden) positionTopDrawer(box);
      }
    }

    function renderSnapshot(snap, opts) {
      if (!snap || snap.ok === false) {
        $('status-dot').className = 'dot err';
        syncChannelPillUi('offline');
        $('conv-title').textContent = humanizeRemoteError(snap?.error, '连接暂时异常');
        subMetaNoticeActive = true;
        if ($('sub-meta')) {
          $('sub-meta').textContent = '连接异常 · 点击切换连接方式';
          $('sub-meta').hidden = !getEffectiveDisplayConfig(latestSnap).showChannelMeta;
        }
        if (latestSnap) {
          setConnBannerVisible(true, humanizeRemoteError(snap?.error, '与电脑端的连接暂时异常（电脑上任务不受影响），可点击重试或切换连接方式'));
        }
        return false;
      }
      const isClientCacheRestore = Boolean(opts?.isClientCacheRestore);
      const reqEpoch = (!isClientCacheRestore && typeof opts?.reqStartEpoch === 'number') ? opts.reqStartEpoch : null;
      if (!isClientCacheRestore) {
        if (reqEpoch !== null && reqEpoch < minAcceptableReqStartEpoch) {
          return false;
        }
        const bootId = String(snap.serverBootId || '').trim();
        const bootAt = Number(snap.serverBootAt) || 0;
        const snapSeqNum = Number.isInteger(snap.snapSeq) && snap.snapSeq > 0 ? snap.snapSeq : 0;
        if (bootId) {
          if (retiredServerBootIds.has(bootId)) {
            return false;
          }
          if (lastRenderedServerBootId && bootId !== lastRenderedServerBootId) {
            if (bootAt > 0 && lastRenderedServerBootAt > 0 && bootAt < lastRenderedServerBootAt) {
              return false;
            }
            if (lastRenderedServerBootAt > 0 && bootAt <= 0) {
              return false;
            }
          } else if (snapSeqNum > 0 && snapSeqNum < lastRenderedServerSnapSeq) {
            return false;
          }
        } else if (snapSeqNum > 0 && snapSeqNum < lastRenderedServerSnapSeq) {
          return false;
        }
        if (reqEpoch !== null) {
          minAcceptableReqStartEpoch = opts?.advanceFloorOnApply
            ? Math.max(minAcceptableReqStartEpoch, ++clientSyncEpoch)
            : Math.max(minAcceptableReqStartEpoch, reqEpoch);
        }
        if (bootId) {
          if (lastRenderedServerBootId && bootId !== lastRenderedServerBootId) {
            retiredServerBootIds.add(lastRenderedServerBootId);
            lastRenderedServerBootId = bootId;
            lastRenderedServerBootAt = bootAt > 0 ? bootAt : lastRenderedServerBootAt;
            lastRenderedServerSnapSeq = snapSeqNum;
          } else {
            if (!lastRenderedServerBootId) lastRenderedServerBootId = bootId;
            if (bootAt > lastRenderedServerBootAt) lastRenderedServerBootAt = bootAt;
            if (snapSeqNum > lastRenderedServerSnapSeq) lastRenderedServerSnapSeq = snapSeqNum;
          }
        } else if (snapSeqNum > lastRenderedServerSnapSeq) {
          lastRenderedServerSnapSeq = snapSeqNum;
        }
      }
      if (
        !isClientCacheRestore &&
        selectedConversationId === '__new__' &&
        !snap.isNewConversation &&
        snap.draftPromoted !== true &&
        opts?.allowNewPromotion !== true &&
        opts?.requestedConvId === '__new__'
      ) {
        const dMeta = typeof loadNewDraftMeta === 'function' ? loadNewDraftMeta() : null;
        const keepPid = dMeta?.blankWorkspace
          ? ''
          : String(dMeta?.projectId || (typeof selectedProjectId === 'string' ? selectedProjectId : '') || '').trim();
        const keepPname = dMeta?.blankWorkspace
          ? ''
          : String(dMeta?.projectName || (typeof selectedProjectFallbackName === 'string' ? selectedProjectFallbackName : '') || '').trim();
        snap = Object.assign({}, snap, {
          isolated: true,
          isNewConversation: true,
          sessionId: '__new__',
          activeConversationId: '',
          title: '新对话',
          currentProjectId: keepPid,
          currentProjectName: keepPname,
          contextBadge: '--%',
          contextPanel: null,
          pulseText: '',
          suggestions: [],
          messages: [],
          totalMessages: 0,
          hasEarlierMessages: false,
          pendingApprovals: [],
          pendingPrompts: [],
          queuedMessages: [],
          busy: false
        });
      }
      if (!isClientCacheRestore && recentModelSwitchLock && typeof snap === 'object') {
        const snapConvId = snap.isNewConversation ? '__new__' : String(snap.activeConversationId || snap.sessionId || '');
        const lockConvId = String(recentModelSwitchLock.conversationId || '');
        const lockMatchesConv = !lockConvId || !snapConvId || snapConvId === lockConvId;
        if (Date.now() >= recentModelSwitchLock.until || (lockMatchesConv && snap.model && snap.model === recentModelSwitchLock.model)) {
          recentModelSwitchLock = null;
        } else if (lockMatchesConv) {
          snap = applyModelSwitchLockToSnap(snap, recentModelSwitchLock);
        }
      }
      if (!isClientCacheRestore && snap && typeof snap === 'object' && latestSnap && typeof latestSnap === 'object') {
        if ((!Array.isArray(snap.modelOptions) || snap.modelOptions.length === 0) && Array.isArray(latestSnap.modelOptions) && latestSnap.modelOptions.length > 0) {
          const targetId = String(snap.selectedModelId || '').trim().toLowerCase();
          const targetLbl = String(snap.model || '').trim().toLowerCase();
          const restoredOpts = latestSnap.modelOptions.map((mo) => {
            if (!mo || typeof mo !== 'object') return mo;
            const moId = String(mo.modelId || '').trim().toLowerCase();
            const moLbl = String(mo.label || '').trim().toLowerCase();
            const matched = Boolean((targetId && moId === targetId) || (targetLbl && moLbl === targetLbl));
            return { ...mo, selected: matched };
          });
          snap = Object.assign({}, snap, { modelOptions: restoredOpts });
          if (!snap.orchestratorConfig && latestSnap.orchestratorConfig && typeof latestSnap.orchestratorConfig === 'object') {
            const prevOrch = latestSnap.orchestratorConfig;
            const rawModelText = String(snap.model || '').trim();
            const isOrchModel = /^orchestrator\b/i.test(rawModelText);
            const rawPlanners = Array.isArray(prevOrch.planners) ? prevOrch.planners : [];
            const normOrchLbl = (s) => String(s || '').trim().replace(/\(Extra\s+High\)/i, '(XHigh)').toLowerCase();
            const displayFromPlanner = (p) => {
              const lbl = String(p?.label || '').trim();
              const effM = lbl.match(/^(.*?)\s*\((Extra\s+High|XHigh|High|Medium|Low|Max)\)\s*$/i);
              const base = (effM ? effM[1] : lbl).replace(/^Gemini\s+4\s+/i, '').replace(/^Claude\s+/i, '').trim();
              const eff = effM ? effM[2].replace(/^XHigh$/i, 'Extra High') : '';
              return normOrchLbl(eff ? ('Orchestrator · ' + base + ' (' + eff + ')') : ('Orchestrator · ' + base));
            };
            let matchedPlanner = null;
            if (isOrchModel && rawPlanners.length > 0) {
              const targetSnapOrch = normOrchLbl(rawModelText);
              matchedPlanner = rawPlanners.find((p) => p && displayFromPlanner(p) === targetSnapOrch) || null;
            }
            const rebuiltPlanners = rawPlanners.map((p) => {
              if (!p || typeof p !== 'object') return p;
              const isHit = Boolean(matchedPlanner && (
                (matchedPlanner.modelId && p.modelId === matchedPlanner.modelId) ||
                (matchedPlanner.value && Number(p.value) === Number(matchedPlanner.value)) ||
                (matchedPlanner.label && p.label === matchedPlanner.label)
              ));
              return Object.assign({}, p, { selected: isHit });
            });
            snap.orchestratorConfig = {
              enabled: Boolean(prevOrch.enabled),
              canSelectPlanner: Boolean(prevOrch.canSelectPlanner),
              active: isOrchModel,
              pickedValue: matchedPlanner ? (Number(matchedPlanner.value || 0) || 0) : 0,
              pickedModelId: matchedPlanner ? String(matchedPlanner.modelId || '') : '',
              pickedLabel: matchedPlanner ? String(matchedPlanner.label || '') : '',
              defaultModelId: String(prevOrch.defaultModelId || ''),
              orchestratorModelId: isOrchModel
                ? String(snap.selectedModelId || prevOrch.orchestratorModelId || '')
                : String(prevOrch.orchestratorModelId || ''),
              orchestratorLabel: String(prevOrch.orchestratorLabel || 'Orchestrator'),
              tagTitle: String(prevOrch.tagTitle || ''),
              isNew: Boolean(prevOrch.isNew),
              planners: rebuiltPlanners
            };
          }
        }
        if ((!snap.permissionKey || snap.permissionKey === 'unknown') && latestSnap.permissionKey && latestSnap.permissionKey !== 'unknown') {
          snap = Object.assign({}, snap, {
            permissionKey: latestSnap.permissionKey,
            permissionLabel: latestSnap.permissionLabel || snap.permissionLabel
          });
        }
      }
      latestSnap = snap;
      setConnBannerVisible(false);
      syncChannelPillUi('online');
      syncSelectedProjectFromSnapshot(snap);
      const followBtn = $('btn-follow-desktop');
      if (followBtn) {
        const isIso = Boolean(snap.isolated);
        followBtn.hidden = false;
        followBtn.classList.toggle('is-isolated', isIso);
        followBtn.setAttribute('data-isolated', isIso ? '1' : '0');
        followBtn.title = isIso ? '当前已脱离桌面焦点，点击同步桌面当前会话' : '已与桌面同步，点击刷新同步桌面当前会话';
      }
      if (!isClientCacheRestore) {
        if (snap.currentTargetId) {
          currentTargetId = snap.currentTargetId;
          try { sessionStorage.setItem(TARGET_ID_SESSION_KEY, currentTargetId); } catch {}
        }
        if (Array.isArray(snap.endpoints) && snap.endpoints.length) {
          const curApiClean = String(apiBase || location.origin || '').replace(/\/+$/, '');
          const curPageClean = String(location.origin || '').replace(/\/+$/, '');
          const fromSameOrApprovedOrigin = !curApiClean || curApiClean === curPageClean || serverApprovedOrigins.has(curApiClean);
          const nextEps = fromSameOrApprovedOrigin
            ? registerServerApprovedEndpoints(snap.endpoints)
            : snap.endpoints.filter((x) => x && typeof x.url === 'string' && isAllowedClientEndpointUrl(x.url));
          if (nextEps.length) {
            snap.endpoints = nextEps;
            pairState.endpoints = snap.endpoints;
            if (Array.isArray(snap.hosts) && snap.hosts.length) pairState.hosts = snap.hosts;
            saveStoredPair(pairState);
          }
          if (!manualLocked && !isAutoSwitched && !autoSwitchChecked && getEnabledModeEntries().length > 1) {
            autoSwitchChecked = true;
            void runSpeedTest({ autoSwitch: true, silent: true });
          }
        }
      }

      subMetaNoticeActive = false;
      if (snap.pushPrefs && typeof syncLocalNotifyPrefs === 'function') syncLocalNotifyPrefs(snap.pushPrefs);
      const displayCfg = applyRemoteDisplayConfig(snap);
      if (typeof applyRemoteLongFoldPref === 'function') applyRemoteLongFoldPref(snap);
      if (typeof syncRemoteSidebarOrgFromSnap === 'function') syncRemoteSidebarOrgFromSnap(snap);
      const activeConvItem = (!snap.isNewConversation && snap.sessionId && Array.isArray(snap.conversations))
        ? snap.conversations.find((c) => c && c.id === String(snap.sessionId))
        : null;
      const activeIsArchived = Boolean(!snap.isNewConversation && (snap.isArchived || archivedConvsCache.some((x) => x && x.id === String(snap.sessionId || ''))));
      const effRunningPhase = (!snap.isNewConversation && !activeIsArchived)
        ? String(snap.runningPhase || activeConvItem?.runningPhase || '').trim()
        : '';
      const hasRunningPhaseBadge = effRunningPhase === 'background' || effRunningPhase === 'handoff' || effRunningPhase === 'post_hook';
      $('status-dot').className = (snap.busy || hasRunningPhaseBadge) ? 'dot busy' : 'dot';
      $('conv-title').textContent = snap.title || 'Antigravity';
      if ($('conv-phase-pill')) {
        const phasePill = $('conv-phase-pill');
        const phaseLabelEl = $('conv-phase-label');
        if (hasRunningPhaseBadge) {
          const phaseText = effRunningPhase === 'background'
            ? '后台等待中'
            : (effRunningPhase === 'handoff' ? '等待子代理' : '收尾检查中');
          const bgTaskTitle = String(snap.activeBgTaskTitle || activeConvItem?.activeBgTaskTitle || '').trim();
          const phaseTitle = (effRunningPhase === 'background' && bgTaskTitle)
            ? (phaseText + ' · ' + bgTaskTitle)
            : phaseText;
          phasePill.hidden = false;
          phasePill.dataset.phase = effRunningPhase;
          phasePill.title = phaseTitle;
          phasePill.setAttribute('aria-label', phaseTitle);
          if (phaseLabelEl) phaseLabelEl.textContent = phaseText;
        } else {
          phasePill.hidden = true;
          phasePill.dataset.phase = '';
        }
      }
      if ($('conv-archived-pill')) $('conv-archived-pill').hidden = !activeIsArchived;
      if ($('btn-restore-archived')) $('btn-restore-archived').hidden = !activeIsArchived;
      const archivedBannerEl = $('archived-banner');
      const prevArchivedBannerHidden = archivedBannerEl ? archivedBannerEl.hidden : true;
      if (archivedBannerEl) archivedBannerEl.hidden = !activeIsArchived;
      document.body?.classList?.toggle?.('is-archived-conv', activeIsArchived);
      if (archivedBannerEl && prevArchivedBannerHidden !== archivedBannerEl.hidden) {
        for (const boxId of ['context-drawer', 'usage-drawer', 'quota-drawer']) {
          const box = $(boxId);
          if (box && !box.hidden) positionTopDrawer(box);
        }
      }
      if (typeof syncArchiveBadgeUi === 'function') syncArchiveBadgeUi(snap);
      if (typeof syncBtwStateFromSnapshot === 'function') syncBtwStateFromSnapshot(snap);
      if (typeof syncAgentsStateFromSnapshot === 'function') syncAgentsStateFromSnapshot(snap);
      if (typeof syncWaitqStateFromSnapshot === 'function') syncWaitqStateFromSnapshot(snap);
      syncTopbarProjectBadge(resolveConversationProjectName(snap));
      const fvCtxChanged = typeof ensureFvContextFresh === 'function' && ensureFvContextFresh();
      if (typeof maybeAutoDockWidePreviewSidebar === 'function' && maybeAutoDockWidePreviewSidebar()) {
        // 首次在桌面宽屏工作台自动展开右侧常驻预览边栏并加载当前项目目录
      } else if (fvCtxChanged && typeof syncFvModalOnContextChange === 'function') {
        syncFvModalOnContextChange();
      } else if (typeof syncFvPersistentWsBar === 'function') {
        syncFvPersistentWsBar();
      }
      if ($('sub-meta')) {
        $('sub-meta').textContent = '';
        $('sub-meta').hidden = true;
      }

      const resolveTopbarQuotaFraction = (pool) => (
        typeof pool?.weekly?.remainingFraction === 'number' && Number.isFinite(pool.weekly.remainingFraction)
          ? pool.weekly.remainingFraction
          : pool?.remainingFraction
      );
      const gStr = fmtPct(resolveTopbarQuotaFraction(snap.quota?.gemini));
      const cStr = fmtPct(resolveTopbarQuotaFraction(snap.quota?.claude));
      const dispCfg = getEffectiveDisplayConfig(snap);
      if (!dispCfg.showQuotaPill && dispCfg.showUsagePanel) {
        const totTok = Number(cachedUsageData?.summary?.grandTotalTokens ?? cachedUsageData?.summary?.totalTokens ?? snap.usageSummary?.grandTotalTokens ?? snap.usageSummary?.totalTokens ?? 0) || 0;
        $('quota-main').textContent = totTok > 0 ? ('用量 ' + fmtNumShort(totTok)) : '用量';
      } else {
        $('quota-main').textContent = 'G ' + gStr + ' · C ' + cStr;
      }
      if (snap.isNewConversation) {
        cachedContextResp = null;
      } else if (!isClientCacheRestore) {
        const resolvedSnapId = String(snap.activeConversationId || snap.sessionId || '').trim();
        if (snap.isolatedError && snap.conversationMissing === true && isPersistableConversationId(selectedConversationId)) {
          if (missingFallbackAttemptedId !== selectedConversationId) {
            const missingId = selectedConversationId;
            missingFallbackAttemptedId = missingId;
            const convPool = Array.isArray(snap.conversations) ? snap.conversations : [];
            const fallbackConv = convPool.find((c) => c && isPersistableConversationId(c.id) && c.id !== missingId && !c.archived) || null;
            if (fallbackConv) {
              applySelectedConversation(fallbackConv.id);
              showToast('原对话已不存在，已切换至最近对话');
            } else {
              applySelectedConversation('', { clearPersisted: true });
              if (typeof apiAction === 'function') {
                void apiAction({ action: 'switch-conversation', conversationId: '' }, { skipAutoRender: true }).catch(() => {});
              }
            }
            setTimeout(() => { void fetchSnapshot(); }, 0);
          }
        } else if (!snap.isolatedError) {
          if (selectedConversationId === '__new__' && snap.sessionId && snap.sessionId !== '__new__') {
            if (snap.draftPromoted === true || opts?.allowNewPromotion === true) {
              applySelectedConversation(resolvedSnapId);
            }
          } else if (!selectedConversationId && isPersistableConversationId(resolvedSnapId)) {
            applySelectedConversation(resolvedSnapId);
          }
          if (resolvedSnapId && resolvedSnapId === selectedConversationId) {
            missingFallbackAttemptedId = '';
          }
        }
      }
      const effCtxBadge = snap.isNewConversation ? '--%' : (snap.contextBadge || '--%');
      const cp = snap.isNewConversation ? {} : (snap.contextPanel || {});
      const ctxPctMatch = String(effCtxBadge || '').match(/(\d+(?:\.\d+)?)%/);
      const ctxPctNum = snap.isNewConversation
        ? '--%'
        : (typeof cp.usagePercent === 'number'
          ? Math.round(cp.usagePercent) + '%'
          : (ctxPctMatch ? ctxPctMatch[1] + '%' : '--%'));
      if ($('ctx-top-val')) $('ctx-top-val').textContent = ctxPctNum;
      $('model-inline-label').textContent = snap.model || '切换模型';
      syncPermInlineUi(snap.permissionKey, snap.permissionLabel);
      syncNewChatButtonUi(snap);

      renderQuotaDrawer(snap);
      if ($('context-drawer') && !$('context-drawer').hidden) renderContextDrawer(snap, cachedContextResp);
      syncSendButtonUI();

      // Messages (full history + upward pagination + gap backfill + scroll anchor)
      msgEl.classList.remove('is-switching');
      const snapSid = snap.isNewConversation ? '__new__' : String(snap.sessionId || '');
      const nextHistSource = snap.historySource === 'trajectory'
        ? 'trajectory'
        : (snap.historySource === 'dom' || snap.historySource === 'isolated_error' ? snap.historySource : '');
      const totalMsgs = parseNonNegativeInt(snap.totalMessages);
      const hasValidTotalMsgs = totalMsgs !== null;
      if (snapSid !== activeMsgSessionId) {
        activeMsgSessionId = snapSid;
        activeMsgHistorySource = hasValidTotalMsgs ? (nextHistSource || 'dom') : 'dom';
        msgCacheEpoch += 1;
        sessionMsgsByIndex.clear();
        openThoughtIdxSet.clear();
        promptDraftState.clear();
        if (typeof promptDockExpandState !== 'undefined' && promptDockExpandState && typeof promptDockExpandState.clear === 'function') promptDockExpandState.clear();
        if (optimisticAskFeedback && optimisticAskFeedback.sessionId !== activeMsgSessionId) {
          optimisticAskFeedback = null;
        }
        foldStateMap.clear();
        loadingEarlierMsgs = false;
        backfillingMsgGaps = false;
        stickBottom = true;
      } else if (!hasValidTotalMsgs) {
        // 缺失或无效 totalMessages（如 undefined/null/''/NaN/负数），即使显式携带原有 historySource（含 'trajectory'），
        // 也一律视为降级回退快照，在写入前先清空旧索引缓存，防止旧轨迹键与回退键混排重复
        msgCacheEpoch += 1;
        sessionMsgsByIndex.clear();
        openThoughtIdxSet.clear();
        foldStateMap.clear();
        loadingEarlierMsgs = false;
        backfillingMsgGaps = false;
        activeMsgHistorySource = 'dom';
      } else if (activeMsgHistorySource === 'dom' && nextHistSource === 'trajectory') {
        // RPC 偶发降级 domTail（写入 0..59 临时键）后恢复全量轨迹时，清空旧临时键防止前 60 条重复错序
        msgCacheEpoch += 1;
        sessionMsgsByIndex.clear();
        openThoughtIdxSet.clear();
        foldStateMap.clear();
        loadingEarlierMsgs = false;
        backfillingMsgGaps = false;
        activeMsgHistorySource = 'trajectory';
      } else if (activeMsgHistorySource === 'isolated_error' && nextHistSource === 'trajectory') {
        msgCacheEpoch += 1;
        sessionMsgsByIndex.clear();
        openThoughtIdxSet.clear();
        foldStateMap.clear();
        loadingEarlierMsgs = false;
        backfillingMsgGaps = false;
        activeMsgHistorySource = 'trajectory';
      } else if (activeMsgHistorySource === 'trajectory' && nextHistSource !== 'trajectory') {
        // 轨迹显式降级至 DOM / isolated_error 或缺失来源时清空旧轨迹索引键，防止双源键混排重复
        msgCacheEpoch += 1;
        sessionMsgsByIndex.clear();
        openThoughtIdxSet.clear();
        foldStateMap.clear();
        loadingEarlierMsgs = false;
        backfillingMsgGaps = false;
        activeMsgHistorySource = nextHistSource || 'dom';
      } else if (nextHistSource) {
        activeMsgHistorySource = nextHistSource;
      }
      const rawMsgs = Array.isArray(snap.messages) ? snap.messages : [];
      if (hasValidTotalMsgs) {
        for (const k of Array.from(sessionMsgsByIndex.keys())) {
          if (totalMsgs === 0 || k >= totalMsgs) sessionMsgsByIndex.delete(k);
        }
      }
      const parsedBaseIdx = hasValidTotalMsgs ? parseNonNegativeInt(snap.messagesStartIndex) : null;
      const baseIdx = parsedBaseIdx !== null ? parsedBaseIdx : 0;
      for (let idx = 0; idx < rawMsgs.length; idx++) {
        const m = rawMsgs[idx];
        if (!m) continue;
        const parsedMsgIdx = hasValidTotalMsgs ? parseNonNegativeInt(m.msgIndex) : null;
        const mIdx = parsedMsgIdx !== null ? parsedMsgIdx : (baseIdx + idx);
        sessionMsgsByIndex.set(mIdx, { ...m, msgIndex: mIdx });
      }
      if (typeof reconcilePendingOptimisticMsgs === 'function' && snapSid) {
        const realOrdered = getOrderedSessionMessages();
        const stillPending = reconcilePendingOptimisticMsgs(snapSid, realOrdered, snap.queuedMessages);
        if (stillPending.length > 0) {
          const maxRealIdx = realOrdered.length ? realOrdered[realOrdered.length - 1].msgIndex : -1;
          let nextOptIdx = Math.max(hasValidTotalMsgs ? totalMsgs : 0, maxRealIdx + 1);
          for (const opt of stillPending) {
            if (realOrdered.some((m) => m && m.id === opt.id)) continue;
            sessionMsgsByIndex.set(nextOptIdx, {
              id: opt.id,
              msgIndex: nextOptIdx,
              role: 'user',
              text: opt.text,
              ...(opt.attachments ? { attachments: opt.attachments } : {}),
              optimistic: true
            });
            nextOptIdx += 1;
          }
        }
      }
      renderMessagesView(snap);
      if (!isClientCacheRestore && hasValidTotalMsgs && activeMsgHistorySource === 'trajectory' && snapSid && snapSid !== '__new__' && findMissingMsgRanges(totalMsgs).length > 0) {
        void backfillMissingMsgGaps(snapSid);
      }

      // Pending Prompts (交互式单选/多选确认框) & Pending Approvals (按钮审批)
      const prompts = Array.isArray(snap.pendingPrompts) ? snap.pendingPrompts : [];
      const approvals = Array.isArray(snap.pendingApprovals) ? snap.pendingApprovals : [];
      const dock = $('approval-dock');
      const apDock = dock;
      const inlineHost = (typeof $ === 'function' ? $('inline-prompt-host') : null) || (typeof inlinePromptHostNode !== 'undefined' ? inlinePromptHostNode : null);
      const clearInlineHost = () => {
        if (!inlineHost) return;
        inlineHost.hidden = true;
        inlineHost.innerHTML = '';
        if (inlineHost.dataset) inlineHost.dataset.promptSig = '';
      };
      const clearDockHost = () => {
        apDock.hidden = true;
        apDock.innerHTML = '';
        apDock.dataset.promptSig = '';
      };
      const curActiveHost = (inlineHost && !inlineHost.hidden && inlineHost.dataset?.promptSig) ? inlineHost : apDock;
      const curDockSid = String(curActiveHost.dataset?.promptSig || '').split('::')[0];
      const suppressNow = Date.now();
      const suppressMap = (typeof submittedPromptSuppressMap !== 'undefined' && submittedPromptSuppressMap && typeof submittedPromptSuppressMap.entries === 'function')
        ? submittedPromptSuppressMap
        : null;
      if (suppressMap) {
        for (const [sKey, ts] of suppressMap.entries()) {
          if ((suppressNow - ts) >= 5000) suppressMap.delete(sKey);
        }
      }
      const effectivePrompts = (suppressMap && suppressMap.size)
        ? prompts.filter((p) => {
            const pKey = String(p?.promptKey || p?.id || '');
            const supTs = suppressMap.get(String(snapSid || '') + '::' + pKey);
            return !(supTs && (suppressNow - supTs) < 5000);
          })
        : prompts;
      const keepPromptDuringUpload = Boolean(
        displayCfg.showApprovals &&
        !effectivePrompts.length &&
        !approvals.length &&
        !curActiveHost.hidden &&
        curActiveHost.dataset?.promptSig &&
        curDockSid === String(snapSid || '__default__') &&
        (typeof attachmentUploadInflight === 'number' && attachmentUploadInflight > 0 || (typeof lastAttachmentUploadAt === 'number' && (Date.now() - lastAttachmentUploadAt) < 1500))
      );
      if (keepPromptDuringUpload) {
        // 粘贴/上传图片期间桌面端瞬态重绘可能短暂漏检选择框，保留当前已挂载的选择框避免闪烁消失
      } else if (!displayCfg.showApprovals || (!effectivePrompts.length && !approvals.length)) {
        clearDockHost();
        clearInlineHost();
        promptSubmittingSig = '';
        approvalSubmittingSig = '';
        promptDraftState.clear();
        if (typeof promptDockExpandState !== 'undefined' && promptDockExpandState && typeof promptDockExpandState.clear === 'function') promptDockExpandState.clear();
        if (typeof syncFloatingScrollBtns === 'function') syncFloatingScrollBtns();
      } else if (effectivePrompts.length > 0) {
        const activePrompt = effectivePrompts[0];
        const activePromptKey = String(activePrompt.promptKey || activePrompt.id || '');
        const highRiskApprovals = approvals.filter((a) => a && a.highRisk);
        const isPromptRisk = Boolean(activePrompt.highRisk);
        const useInlinePrompt = Boolean(inlineHost && !isPromptRisk);
        const dock = useInlinePrompt ? inlineHost : apDock;
        const coexistTarget = (useInlinePrompt && highRiskApprovals.length > 0) ? apDock : dock;
        if (useInlinePrompt) {
          inlineHost.hidden = false;
          if (!highRiskApprovals.length) clearDockHost();
          else apDock.hidden = false;
        } else {
          clearInlineHost();
          apDock.hidden = false;
        }
        const isTrajAsk = Boolean(activePrompt.source === 'trajectory' && Array.isArray(activePrompt.questions) && activePrompt.questions.length > 0);
        const promptSig = String(snapSid || '__default__') + '::' + activePromptKey + '|' + String(activePrompt.title || '') + '|'
          + String(activePrompt.description || '') + '|'
          + (isTrajAsk
            ? activePrompt.questions.map((q) => q.question + ':' + (q.options || []).map((o) => o.label).join(',')).join(';;')
            : (activePrompt.options || []).map((o) => o.label).join(',')) + '|'
          + (activePrompt.actions || []).map((a) => a.label + (a.isPersistentAllow ? ':pa' : '')).join(',')
          + '|' + (isPromptRisk ? ('risk:' + String(activePrompt.riskText || '')) : '')
          + '|' + highRiskApprovals.map((a) => String(a.index) + ':' + String(a.label || '')).join(',')
          + '|' + String(activePrompt.progressText || '');
        if (!promptDraftState.has(promptSig)) {
          const initSelected = new Set(
            (activePrompt.options || []).filter((o) => o.selected).map((o) => Number(o.index))
          );
          promptDraftState.clear();
          promptDraftState.set(promptSig, {
            selected: initSelected,
            otherText: String(activePrompt.otherValue || ''),
            activeQIdx: 0,
            qAnswers: isTrajAsk
              ? activePrompt.questions.map(() => ({ selectedIds: new Set(), otherText: '', skipped: false }))
              : []
          });
        }
        const draft = promptDraftState.get(promptSig);
        const renderTrajAskPrompt = () => {
          const qs = activePrompt.questions;
          const qIdx = Math.max(0, Math.min(qs.length - 1, Number(draft.activeQIdx) || 0));
          draft.activeQIdx = qIdx;
          const curQ = qs[qIdx];
          const curAns = draft.qAnswers[qIdx] || (draft.qAnswers[qIdx] = { selectedIds: new Set(), otherText: '', skipped: false });
          const isInlineMode = typeof useInlinePrompt !== 'undefined' ? Boolean(useInlinePrompt) : false;
          const riskHost = (typeof coexistTarget !== 'undefined' && coexistTarget) ? coexistTarget : dock;
          const hasExpandStore = typeof promptDockExpandState !== 'undefined' && promptDockExpandState && typeof promptDockExpandState.has === 'function';
          const isExpanded = isInlineMode ? true : ((!hasExpandStore || !promptDockExpandState.has(promptSig)) ? true : Boolean(promptDockExpandState.get(promptSig)));
          const safeHighRiskApprovals = (typeof highRiskApprovals !== 'undefined' && Array.isArray(highRiskApprovals)) ? highRiskApprovals : [];
          const safeApprovals = (typeof approvals !== 'undefined' && Array.isArray(approvals)) ? approvals : [];
          const hasCoexistRisk = safeHighRiskApprovals.length > 0;
          if (!isExpanded) {
            let answeredCnt = 0;
            for (let qi = 0; qi < qs.length; qi++) {
              const qa = draft.qAnswers[qi];
              if (qa && ((qa.selectedIds && qa.selectedIds.size > 0) || String(qa.otherText || '').trim())) answeredCnt++;
            }
            const progressLabel = hasCoexistRisk
              ? '高危待确认'
              : (answeredCnt > 0 ? ('已答 ' + answeredCnt + '/' + qs.length) : (qs.length + ' 题待答'));
            dock.innerHTML = '<button class="prompt-collapsed-bar' + (hasCoexistRisk ? ' is-risk' : '') + '" type="button" aria-expanded="false">'
              + (hasCoexistRisk ? '<span class="prompt-collapsed-icon" aria-hidden="true">🛡️</span>' : '<span class="prompt-collapsed-dot" aria-hidden="true"></span>')
              + '<span class="prompt-collapsed-text">' + esc(curQ.question || activePrompt.title || '需要你的确认') + '</span>'
              + '<span class="prompt-collapsed-meta">' + esc(progressLabel) + '</span>'
              + '<span class="prompt-expand-pill">展开 ▴</span>'
              + '</button>';
            const expandBtn = dock.querySelector('.prompt-collapsed-bar');
            if (expandBtn) {
              expandBtn.onclick = () => {
                if (hasExpandStore) promptDockExpandState.set(promptSig, true);
                renderTrajAskPrompt();
              };
            }
            return;
          }
          const modeLabel = curQ.isMultiSelect ? '多选确认' : '单选确认';
          const tabsHtml = qs.length > 1
            ? ('<div class="prompt-q-tabs">' + qs.map((q, qi) => {
                const qa = draft.qAnswers[qi];
                const answered = Boolean(qa && (qa.selectedIds.size > 0 || String(qa.otherText || '').trim()));
                const isSkipped = Boolean(qa && qa.skipped && !answered);
                return '<button class="prompt-q-tab' + (qi === qIdx ? ' active' : '') + (answered ? ' answered' : '') + '" data-q-idx="' + qi + '" type="button">'
                  + (answered ? '✓ ' : (isSkipped ? '↷ ' : '')) + '问题 ' + (qi + 1) + '/' + qs.length + '</button>';
              }).join('') + '</div>')
            : '';
          const optsHtml = (curQ.options || []).length
            ? ('<div class="prompt-opts">' + curQ.options.map((opt) => {
                const oid = String(opt.id ?? (opt.index + 1));
                const isSel = curAns.selectedIds.has(oid);
                const mark = curQ.isMultiSelect ? (isSel ? '☑' : '☐') : (isSel ? '●' : '○');
                const rawLabel = String(opt.label || '');
                const isRec = Boolean(opt.recommended) || /[\(\uFF08]\s*(?:Recommended|推荐)\s*[\)\uFF09]/i.test(rawLabel);
                const cleanLabel = rawLabel.replace(/\s*[\(\uFF08]\s*(?:Recommended|推荐)\s*[\)\uFF09]\s*/gi, ' ').replace(/\s{2,}/g, ' ').trim() || rawLabel;
                const recHtml = isRec ? '<span class="prompt-rec-pill">推荐</span>' : '';
                return '<button class="prompt-opt' + (isSel ? ' selected' : '') + '" data-opt-id="' + esc(oid) + '" data-opt-idx="' + opt.index + '" type="button">'
                  + '<span class="prompt-opt-mark">' + mark + '</span>'
                  + '<span class="prompt-opt-label">' + esc(cleanLabel) + '</span>'
                  + recHtml + '</button>';
              }).join('') + '</div>')
            : '';
          const rawTrajOtherPh = String(activePrompt.otherPlaceholder || '').trim();
          const trajOtherPh = (!rawTrajOtherPh || /^(?:other|type\s+your|write\s+your|enter\s+custom)/i.test(rawTrajOtherPh))
            ? '其他（输入自定义回答）'
            : rawTrajOtherPh;
          const otherHtml = '<input class="prompt-other-input" type="text" placeholder="' + esc(trajOtherPh) + '" value="' + esc(curAns.otherText || '') + '" />';
          const actsHtml = '<div class="approval-btns">'
            + '<button class="ap-btn skip secondary prompt-act-btn" data-act-idx="0" data-act-type="skip" data-act-label="Skip" data-orig-label="跳过" type="button">跳过</button>'
            + '<button class="ap-btn approve prompt-act-btn" data-act-idx="1" data-act-type="submit" data-act-label="Submit" data-orig-label="提交" type="button">提交</button>'
            + '</div>';
          const coexistRiskHtml = safeHighRiskApprovals.length
            ? ('<div class="approval-card is-risk" style="margin-top:6px">'
              + '<div style="font-size:12px;font-weight:700;color:var(--risk-fg)">' + esc(safeHighRiskApprovals[0].riskText || '🛡️ 高危操作确认') + '</div>'
              + '<div class="approval-ctx">' + esc(safeHighRiskApprovals[0].contextText || '桌面端存在高危操作等待你的确认') + '</div>'
              + '<div class="approval-btns">' + safeApprovals.map((a) =>
                  '<button class="ap-btn ' + (a.kind === 'reject' ? 'reject' : 'approve') + ' ap-coexist-btn" data-idx="' + a.index + '" data-label="' + esc(a.label) + '" type="button">'
                  + (a.kind === 'reject' ? '❌ ' : '✅ ') + esc(a.label) + '</button>'
                ).join('') + '</div></div>')
            : '';
          const trajCollapseHtml = isInlineMode ? '' : '<button class="prompt-collapse-btn" type="button" aria-expanded="true">收起 ▾</button>';
          dock.innerHTML = '<div class="prompt-card">'
            + '<div class="prompt-head"><span class="prompt-title">' + esc(curQ.question || activePrompt.title || '需要你的确认') + '</span>'
            + '<span class="prompt-badges"><span class="prompt-badge">' + esc(modeLabel) + '</span>'
            + trajCollapseHtml + '</span></div>'
            + tabsHtml
            + '<div class="prompt-body">' + optsHtml + otherHtml + '</div>'
            + actsHtml + '</div>' + (isInlineMode ? '' : coexistRiskHtml);
          if (isInlineMode && safeHighRiskApprovals.length && riskHost && riskHost !== dock) {
            riskHost.hidden = false;
            riskHost.dataset.promptSig = promptSig + '::coexist';
            riskHost.innerHTML = coexistRiskHtml;
          }

          const isPromptBusy = typeof promptSubmittingSig !== 'undefined' && promptSubmittingSig === promptSig;
          if (isPromptBusy) {
            dock.querySelectorAll('.prompt-act-btn').forEach((b) => {
              b.disabled = true;
              if (b.dataset.actType === 'submit') b.classList?.add?.('is-loading');
            });
          }
          const curApprovalLocked = typeof approvalSubmittingSig !== 'undefined' && approvalSubmittingSig === promptSig;
          if (curApprovalLocked) {
            riskHost.querySelectorAll('.ap-coexist-btn').forEach((b) => { b.disabled = true; b.classList?.add?.('is-loading'); });
          }
          riskHost.querySelectorAll('.ap-coexist-btn').forEach((btn) => {
            btn.onclick = async () => {
              if (typeof approvalSubmittingSig !== 'undefined' && approvalSubmittingSig === promptSig) return;
              if (typeof approvalSubmittingSig !== 'undefined') approvalSubmittingSig = promptSig;
              riskHost.querySelectorAll('.ap-coexist-btn').forEach((b) => { b.disabled = true; });
              btn.classList?.add?.('is-loading');
              try {
                const idxNum = Number(btn.dataset.idx);
                const matchedAp = safeApprovals.find((a) => Number(a.index) === idxNum) || null;
                const res = await apiAction({
                  action: 'click-approval',
                  index: idxNum,
                  label: btn.dataset.label,
                  ...(matchedAp?.source === 'trajectory' ? {
                    source: 'trajectory',
                    interactionType: matchedAp.interactionType || 'permission',
                    isolated: Boolean(snap?.isolated),
                    cascadeId: matchedAp.cascadeId || snapSid,
                    trajectoryId: matchedAp.trajectoryId || '',
                    stepIndex: matchedAp.stepIndex,
                    allow: matchedAp.allow,
                    scope: matchedAp.scope || 1
                  } : {})
                });
                if (res?.ok) showToast('已确认：' + (btn.dataset.label || '完成'));
                else {
                  showToast(humanizeRemoteError(res?.error || res?.actionResult?.error, '操作未生效，请检查电脑端状态后重试'));
                }
              } catch (e) {
                showToast(humanizeRemoteError(e?.message, '操作未生效，请检查电脑端状态后重试'));
              } finally {
                if (typeof approvalSubmittingSig !== 'undefined' && approvalSubmittingSig === promptSig) approvalSubmittingSig = '';
                if (dock.dataset.promptSig === promptSig) {
                  riskHost.querySelectorAll('.ap-coexist-btn').forEach((b) => { b.disabled = false; b.classList?.remove?.('is-loading'); });
                }
              }
            };
          });

          const collapseBtn = dock.querySelector('.prompt-collapse-btn');
          if (collapseBtn && hasExpandStore) {
            collapseBtn.onclick = () => {
              promptDockExpandState.set(promptSig, false);
              renderTrajAskPrompt();
            };
          }

          dock.querySelectorAll('.prompt-q-tab').forEach((tb) => {
            tb.onclick = () => {
              draft.activeQIdx = Number(tb.dataset.qIdx) || 0;
              renderTrajAskPrompt();
            };
          });
          dock.querySelectorAll('.prompt-opt').forEach((optBtn) => {
            optBtn.onclick = () => {
              const oid = String(optBtn.dataset.optId || '').trim();
              if (!oid) return;
              if (curQ.isMultiSelect) {
                if (curAns.selectedIds.has(oid)) curAns.selectedIds.delete(oid);
                else curAns.selectedIds.add(oid);
              } else {
                curAns.selectedIds.clear();
                curAns.selectedIds.add(oid);
                curAns.otherText = '';
                const inp = dock.querySelector('.prompt-other-input');
                if (inp) inp.value = '';
              }
              curAns.skipped = false;
              dock.querySelectorAll('.prompt-opt').forEach((b) => {
                const sel = curAns.selectedIds.has(String(b.dataset.optId || ''));
                b.classList.toggle('selected', sel);
                const mk = b.querySelector('.prompt-opt-mark');
                if (mk) mk.textContent = curQ.isMultiSelect ? (sel ? '☑' : '☐') : (sel ? '●' : '○');
              });
            };
          });
          const otherInp = dock.querySelector('.prompt-other-input');
          if (otherInp) {
            otherInp.onfocus = () => {
              if (typeof setTimeout === 'function') {
                setTimeout(() => { try { otherInp.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }); } catch {} }, 180);
              }
            };
            otherInp.oninput = () => {
              curAns.otherText = String(otherInp.value || '');
              if (curAns.otherText.trim()) curAns.skipped = false;
              if (!curQ.isMultiSelect && curAns.otherText.trim()) {
                curAns.selectedIds.clear();
                dock.querySelectorAll('.prompt-opt').forEach((b) => {
                  b.classList.remove('selected');
                  const mk = b.querySelector('.prompt-opt-mark');
                  if (mk) mk.textContent = '○';
                });
              }
            };
          }
          const isQuestionAnswered = (qa) => Boolean(qa && ((qa.selectedIds && qa.selectedIds.size > 0) || String(qa.otherText || '').trim()));
          const findFirstUnresolvedIdx = () => {
            for (let qi = 0; qi < qs.length; qi++) {
              const qa = draft.qAnswers[qi];
              if (!isQuestionAnswered(qa) && !qa?.skipped) return qi;
            }
            return -1;
          };
          dock.querySelectorAll('.prompt-act-btn').forEach((actBtn) => {
            actBtn.onclick = async () => {
              if (promptSubmittingSig === promptSig) return;
              const actType = String(actBtn.dataset.actType || 'submit');
              const isSkip = actType === 'skip';
              if (isSkip) {
                curAns.selectedIds.clear();
                curAns.otherText = '';
                curAns.skipped = true;
                const nextUnresolved = findFirstUnresolvedIdx();
                if (nextUnresolved >= 0) {
                  draft.activeQIdx = nextUnresolved;
                  renderTrajAskPrompt();
                  showToast('已跳过问题 ' + (qIdx + 1) + '，请继续回答问题 ' + (nextUnresolved + 1));
                  return;
                }
              } else {
                const missingIdx = findFirstUnresolvedIdx();
                if (missingIdx >= 0) {
                  draft.activeQIdx = missingIdx;
                  renderTrajAskPrompt();
                  showToast('请先回答或跳过问题 ' + (missingIdx + 1));
                  return;
                }
              }
              const responses = qs.map((q, qi) => {
                const qa = draft.qAnswers[qi] || { selectedIds: new Set(), otherText: '', skipped: false };
                const opts = (q.options || []).map((o, oi) => ({ id: String(o.id ?? (oi + 1)), text: String(o.label || '') }));
                if (qa.skipped) {
                  return { question: q.question, isMultiSelect: Boolean(q.isMultiSelect), options: opts, selectedOptionIds: [], writeInResponse: '', skipped: true };
                }
                const selIds = Array.from(qa.selectedIds || []);
                const writeIn = (!q.isMultiSelect && selIds.length > 0) ? '' : String(qa.otherText || '').trim();
                return { question: q.question, isMultiSelect: Boolean(q.isMultiSelect), options: opts, selectedOptionIds: selIds, writeInResponse: writeIn, skipped: false };
              });
              promptSubmittingSig = promptSig;
              dock.querySelectorAll('.prompt-act-btn').forEach((b) => { b.disabled = true; });
              const prevBtnLabel = actBtn.textContent;
              actBtn.classList?.add?.('is-loading');
              actBtn.textContent = isSkip ? '正在跳过…' : '正在提交…';
              const submitSid = String(snapSid || '');
              let baseMaxMsgIndex = -1;
              if (typeof sessionMsgsByIndex !== 'undefined' && sessionMsgsByIndex && typeof sessionMsgsByIndex.keys === 'function') {
                for (const k of sessionMsgsByIndex.keys()) {
                  if (typeof k === 'number' && k > baseMaxMsgIndex) baseMaxMsgIndex = k;
                }
              }
              try {
                const res = await apiAction({
                  action: 'respond-prompt',
                  source: 'trajectory',
                  isolated: Boolean(snap?.isolated),
                  cascadeId: activePrompt.cascadeId || snapSid,
                  trajectoryId: activePrompt.trajectoryId || '',
                  stepIndex: activePrompt.stepIndex,
                  promptKey: activePromptKey,
                  promptIndex: Number(activePrompt.index) || 0,
                  actionType: actType,
                  actionLabel: actBtn.dataset.actLabel,
                  askQuestionPayload: { responses, cancelled: false }
                });
                if (res?.ok) {
                  if (typeof submittedPromptSuppressMap !== 'undefined' && submittedPromptSuppressMap && typeof submittedPromptSuppressMap.set === 'function') {
                    submittedPromptSuppressMap.set(submitSid + '::' + activePromptKey, Date.now());
                  }
                  const curActiveSid = typeof activeMsgSessionId !== 'undefined' ? String(activeMsgSessionId || '') : submitSid;
                  const stillSameSession = curActiveSid === submitSid;
                  if (stillSameSession) {
                    if (typeof optimisticAskFeedback !== 'undefined') {
                      optimisticAskFeedback = {
                        sessionId: submitSid,
                        promptKey: activePromptKey,
                        stepIndex: Number.isFinite(Number(activePrompt.stepIndex)) ? Number(activePrompt.stepIndex) : -1,
                        submittedAt: Date.now(),
                        baseMaxMsgIndex,
                        items: responses.map((r) => {
                          const optMap = new Map((r.options || []).map((o) => {
                            const t = String(o.text || '');
                            const clean = t.replace(/\s*[\(\uFF08]\s*(?:Recommended|推荐)\s*[\)\uFF09]\s*/gi, ' ').replace(/\s{2,}/g, ' ').trim() || t;
                            return [String(o.id), clean];
                          }));
                          const answers = (r.selectedOptionIds || []).map((id) => optMap.get(String(id)) || String(id)).filter(Boolean);
                          if (r.writeInResponse) answers.push(r.writeInResponse);
                          return { question: r.question || '', skipped: Boolean(r.skipped), answers };
                        })
                      };
                    }
                    if (dock.dataset.promptSig === promptSig) {
                      dock.hidden = true;
                      dock.innerHTML = '';
                      dock.dataset.promptSig = '';
                      if (typeof promptDraftState !== 'undefined' && promptDraftState && typeof promptDraftState.clear === 'function') {
                        promptDraftState.clear();
                      }
                      if (typeof syncUpperDockStackState === 'function') syncUpperDockStackState();
                      else if (typeof syncDockTopRule === 'function') syncDockTopRule();
                      if (typeof syncFloatingScrollBtns === 'function') syncFloatingScrollBtns();
                    }
                    if (typeof stickBottom !== 'undefined') stickBottom = true;
                    if (typeof renderMessagesView === 'function') {
                      renderMessagesView((typeof latestSnap !== 'undefined' && latestSnap) ? latestSnap : snap);
                    }
                  }
                  showToast(isSkip && qs.length === 1 ? '已跳过确认' : '已提交确认');
                } else {
                  showToast(humanizeRemoteError(res?.error || res?.actionResult?.error, '提交失败，请检查电脑端连接后重试'));
                }
              } catch (e) {
                showToast(humanizeRemoteError(e?.message, '提交失败，请检查电脑端连接后重试'));
              } finally {
                if (promptSubmittingSig === promptSig) promptSubmittingSig = '';
                if (dock.dataset.promptSig === promptSig) {
                  dock.querySelectorAll('.prompt-act-btn').forEach((b) => { b.disabled = false; });
                }
                if (dock.dataset.promptSig === promptSig) {
                  actBtn.classList?.remove?.('is-loading');
                  actBtn.textContent = prevBtnLabel || actBtn.dataset.origLabel || (isSkip ? '跳过' : '提交');
                }
              }
            };
          });
        };
        // 同一提示框在连续轮询中直接复用已挂载 DOM，保留长列表滚动位置、输入框焦点及提交中按钮禁用锁
        if (dock.dataset.promptSig !== promptSig) {
          dock.dataset.promptSig = promptSig;
          promptSubmittingSig = '';
          approvalSubmittingSig = '';
          if (isTrajAsk) {
            if (!useInlinePrompt && !promptDockExpandState.has(promptSig)) {
              promptDockExpandState.set(promptSig, true);
            }
            renderTrajAskPrompt();
          } else {
            const hasExpandStoreDom = typeof promptDockExpandState !== 'undefined' && promptDockExpandState && typeof promptDockExpandState.has === 'function';
            if (!useInlinePrompt && hasExpandStoreDom && !promptDockExpandState.has(promptSig)) {
              promptDockExpandState.set(promptSig, true);
            }
            const formatPromptActionDisplayLabel = (rawLabel) => {
              const s = String(rawLabel || '').trim();
              const map = {
                skip: '跳过',
                submit: '提交',
                continue: '继续',
                confirm: '确认',
                allow: '允许',
                deny: '拒绝'
              };
              return map[s.toLowerCase()] || s;
            };
            const renderDomPrompt = () => {
              const isDomExpanded = useInlinePrompt ? true : ((!hasExpandStoreDom || !promptDockExpandState.has(promptSig)) ? true : Boolean(promptDockExpandState.get(promptSig)));
              const domIsRisk = Boolean(isPromptRisk || highRiskApprovals.length > 0);
              if (!isDomExpanded) {
                const hasDraftAns = draft.selected.size > 0 || Boolean(String(draft.otherText || '').trim());
                const metaLbl = domIsRisk ? '高危待确认' : (hasDraftAns ? '已选待提交' : '待确认');
                dock.innerHTML = '<button class="prompt-collapsed-bar' + (domIsRisk ? ' is-risk' : '') + '" type="button" aria-expanded="false">'
                  + (domIsRisk ? '<span class="prompt-collapsed-icon" aria-hidden="true">🛡️</span>' : '<span class="prompt-collapsed-dot" aria-hidden="true"></span>')
                  + '<span class="prompt-collapsed-text">' + esc(activePrompt.title || '需要你的确认') + '</span>'
                  + '<span class="prompt-collapsed-meta">' + esc(metaLbl) + '</span>'
                  + '<span class="prompt-expand-pill">展开 ▴</span>'
                  + '</button>';
                const expBtn = dock.querySelector('.prompt-collapsed-bar');
                if (expBtn && hasExpandStoreDom) {
                  expBtn.onclick = () => {
                    promptDockExpandState.set(promptSig, true);
                    renderDomPrompt();
                  };
                }
                return;
              }
              const modeLabel = activePrompt.options?.length
                ? (activePrompt.multiSelect ? '多选确认' : '单选确认')
                : '系统确认';
              const progressBadgeHtml = activePrompt.progressText
                ? '<span class="prompt-badge prompt-progress-badge">' + esc(activePrompt.progressText) + '</span>'
                : '';
              const optsHtml = (activePrompt.options || []).length
                ? ('<div class="prompt-opts">' + activePrompt.options.map((opt) => {
                    const isSel = draft.selected.has(Number(opt.index));
                    const mark = activePrompt.multiSelect ? (isSel ? '☑' : '☐') : (isSel ? '●' : '○');
                    const rawLabel = String(opt.label || '');
                    const isRec = Boolean(opt.recommended) || /[\(\uFF08]\s*(?:Recommended|推荐)\s*[\)\uFF09]/i.test(rawLabel);
                    const cleanLabel = rawLabel.replace(/\s*[\(\uFF08]\s*(?:Recommended|推荐)\s*[\)\uFF09]\s*/gi, ' ').replace(/\s{2,}/g, ' ').trim() || rawLabel;
                    const recHtml = isRec ? '<span class="prompt-rec-pill">推荐</span>' : '';
                    return '<button class="prompt-opt' + (isSel ? ' selected' : '') + '" data-opt-idx="' + opt.index + '" aria-pressed="' + (isSel ? 'true' : 'false') + '" type="button">'
                      + '<span class="prompt-opt-mark">' + mark + '</span>'
                      + '<span class="prompt-opt-label">' + esc(cleanLabel) + '</span>'
                      + recHtml + '</button>';
                  }).join('') + '</div>')
                : '';
              const rawOtherPh = String(activePrompt.otherPlaceholder || '').trim();
              const otherPh = (!rawOtherPh || /^(?:other|type\s+your|write\s+your|enter\s+custom)/i.test(rawOtherPh))
                ? '其他（输入自定义回答）'
                : rawOtherPh;
              const otherHtml = activePrompt.hasOtherInput
                ? '<input class="prompt-other-input" type="text" placeholder="' + esc(otherPh) + '" aria-label="自定义回答" value="' + esc(draft.otherText) + '" />'
                : '';
              const actionsList = Array.isArray(activePrompt.actions) ? activePrompt.actions : [];
              const actsHtml = actionsList.length
                ? ('<div class="approval-btns">' + actionsList.map((act) => {
                    const isPersistRisk = Boolean(act.isPersistentAllow && isPromptRisk);
                    const cls = (act.isSkip ? 'skip' : (act.kind === 'reject' ? 'reject' : (act.kind === 'primary' ? 'approve' : 'secondary'))) + (isPersistRisk ? ' is-persistent-risk' : '');
                    const displayLabel = formatPromptActionDisplayLabel(act.label);
                    return '<button class="ap-btn ' + cls + ' prompt-act-btn" data-act-idx="' + act.index + '" data-act-label="' + esc(act.label) + '" data-orig-label="' + esc(displayLabel) + '" data-act-kind="' + esc(act.kind || '') + '" data-act-skip="' + (act.isSkip ? '1' : '') + '" data-init-disabled="' + (act.disabled ? '1' : '') + '"'
                      + (isPersistRisk ? ' data-persistent-risk="1"' : '') + ' type="button">'
                      + esc(displayLabel) + '</button>';
                  }).join('') + '</div>')
                : '';
              const riskTagHtml = isPromptRisk
                ? ('<div class="risk-tag">' + esc(activePrompt.riskText || '🛡️ 检测到高危操作，请人工核对') + '</div>')
                : '';
              const coexistRiskHtml = highRiskApprovals.length
                ? ('<div class="approval-card is-risk" style="margin-top:6px">'
                  + '<div style="font-size:12px;font-weight:700;color:var(--risk-fg)">' + esc(highRiskApprovals[0].riskText || '🛡️ 高危操作确认') + '</div>'
                  + '<div class="approval-ctx">' + esc(highRiskApprovals[0].contextText || '桌面端存在高危操作等待你的确认') + '</div>'
                  + '<div class="approval-btns">' + approvals.map((a) =>
                      '<button class="ap-btn ' + (a.kind === 'reject' ? 'reject' : 'approve') + ' ap-coexist-btn" data-idx="' + a.index + '" data-label="' + esc(a.label) + '" type="button">'
                      + (a.kind === 'reject' ? '❌ ' : '✅ ') + esc(a.label) + '</button>'
                    ).join('') + '</div></div>')
                : '';
              const domCollapseHtml = useInlinePrompt ? '' : '<button class="prompt-collapse-btn" type="button" aria-expanded="true">收起 ▾</button>';
              dock.innerHTML = (isPromptRisk ? '<div class="prompt-card is-risk">' : '<div class="prompt-card">')
                + '<div class="prompt-head"><span class="prompt-title">' + esc(activePrompt.title || '需要你的确认') + '</span>'
                + '<span class="prompt-badges">' + progressBadgeHtml + '<span class="prompt-badge">' + esc(modeLabel) + '</span>'
                + domCollapseHtml + '</span></div>'
                + '<div class="prompt-body">'
                + riskTagHtml
                + (activePrompt.description ? '<div class="prompt-desc">' + esc(activePrompt.description) + '</div>' : '')
                + optsHtml + otherHtml
                + '</div>'
                + actsHtml + '</div>' + (useInlinePrompt ? '' : coexistRiskHtml);
              if (useInlinePrompt && highRiskApprovals.length) {
                apDock.hidden = false;
                apDock.dataset.promptSig = promptSig + '::coexist';
                apDock.innerHTML = coexistRiskHtml;
              }

              const domCollapseBtn = dock.querySelector('.prompt-collapse-btn');
              if (domCollapseBtn) {
                domCollapseBtn.onclick = () => {
                  promptDockExpandState.set(promptSig, false);
                  renderDomPrompt();
                };
              }

            const otherInp = dock.querySelector('.prompt-other-input');
            const syncPromptOptDom = () => {
              dock.querySelectorAll('.prompt-opt').forEach((b) => {
                const bIdx = Number(b.dataset.optIdx);
                const sel = draft.selected.has(bIdx);
                b.classList.toggle('selected', sel);
                b.setAttribute('aria-pressed', sel ? 'true' : 'false');
                const mk = b.querySelector('.prompt-opt-mark');
                if (mk) mk.textContent = activePrompt.multiSelect ? (sel ? '☑' : '☐') : (sel ? '●' : '○');
              });
            };
            const getSelectedLabels = () => (activePrompt.options || [])
              .filter((o) => draft.selected.has(Number(o.index)))
              .map((o) => o.label);
            const hasSkipAct = actionsList.some((a) => a && a.isSkip);
            const syncPromptSubmitState = () => {
              if (promptSubmittingSig === promptSig) {
                dock.querySelectorAll('.prompt-act-btn').forEach((b) => { b.disabled = true; });
                dock.querySelectorAll('.prompt-opt').forEach((b) => { b.disabled = true; });
                if (otherInp) otherInp.disabled = true;
                return;
              }
              const hasAnswer = draft.selected.size > 0 || Boolean(String(draft.otherText || '').trim());
              const hasOpts = Boolean((activePrompt.options || []).length);
              dock.querySelectorAll('.prompt-act-btn').forEach((btn) => {
                if (btn.dataset.actKind === 'primary' && btn.dataset.actSkip !== '1' && btn.dataset.confirmArmed !== '1') {
                  const needAnswer = hasOpts && (btn.dataset.initDisabled === '1' || activePrompt.source === 'trajectory' || hasSkipAct);
                  if (needAnswer) btn.disabled = !hasAnswer;
                }
              });
            };
            syncPromptSubmitState();

            dock.querySelectorAll('.prompt-opt').forEach((optBtn) => {
              optBtn.onclick = async () => {
                if (promptSubmittingSig === promptSig) return;
                const idx = Number(optBtn.dataset.optIdx);
                if (!Number.isInteger(idx)) return;
                if (activePrompt.multiSelect) {
                  if (draft.selected.has(idx)) draft.selected.delete(idx);
                  else draft.selected.add(idx);
                } else {
                  draft.selected.clear();
                  draft.selected.add(idx);
                  if (draft.otherText) {
                    draft.otherText = '';
                    if (otherInp) otherInp.value = '';
                  }
                }
                syncPromptOptDom();
                syncPromptSubmitState();
                if (!actionsList.length && !activePrompt.multiSelect) {
                  optBtn.disabled = true;
                  try {
                    const res = await apiAction({
                      action: 'respond-prompt',
                      promptKey: activePromptKey,
                      promptIndex: Number(activePrompt.index) || 0,
                      selectedIndices: Array.from(draft.selected),
                      selectedLabels: getSelectedLabels(),
                      promptSource: activePrompt.source || 'dom',
                      ...(activePrompt.promptMatch ? { promptMatch: activePrompt.promptMatch } : {})
                    });
                    if (res?.ok) showToast('已选择确认项');
                    else showToast(res?.error || res?.actionResult?.error || '选择未生效，请重试或检查电脑端窗口');
                  } catch (e) {
                    showToast(humanizeRemoteError(e?.message, '选择未生效，请重试或检查电脑端窗口'));
                  } finally {
                    optBtn.disabled = false;
                  }
                }
              };
            });

            if (otherInp) {
              otherInp.onfocus = () => {
                if (typeof setTimeout === 'function') {
                  setTimeout(() => { try { otherInp.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }); } catch {} }, 180);
                }
              };
              otherInp.oninput = () => {
                draft.otherText = String(otherInp.value || '');
                if (!activePrompt.multiSelect && draft.otherText.trim() && draft.selected.size > 0) {
                  draft.selected.clear();
                  syncPromptOptDom();
                }
                syncPromptSubmitState();
              };
            }

            dock.querySelectorAll('.prompt-act-btn').forEach((actBtn) => {
              actBtn.onclick = async () => {
                if (promptSubmittingSig === promptSig) return;
                if (actBtn.dataset.persistentRisk === '1' && actBtn.dataset.confirmArmed !== '1') {
                  actBtn.dataset.confirmArmed = '1';
                  actBtn.textContent = '⚠️ 再次点击确认: ' + (actBtn.dataset.origLabel || actBtn.dataset.actLabel || '');
                  showToast('高危持久放行：请再次点击确认');
                  return;
                }
                promptSubmittingSig = promptSig;
                dock.querySelectorAll('.prompt-act-btn').forEach((b) => { b.disabled = true; });
                dock.querySelectorAll('.prompt-opt').forEach((b) => { b.disabled = true; });
                if (otherInp) otherInp.disabled = true;
                actBtn.textContent = '提交中…';
                try {
                  const res = await apiAction({
                    action: 'respond-prompt',
                    promptKey: activePromptKey,
                    promptIndex: Number(activePrompt.index) || 0,
                    selectedIndices: Array.from(draft.selected),
                    selectedLabels: getSelectedLabels(),
                    otherText: activePrompt.hasOtherInput ? draft.otherText : undefined,
                    actionIndex: Number(actBtn.dataset.actIdx),
                    actionLabel: actBtn.dataset.actLabel,
                    promptSource: activePrompt.source || 'dom',
                    ...(activePrompt.promptMatch ? { promptMatch: activePrompt.promptMatch } : {})
                  });
                  if (res?.ok) {
                    showToast(actBtn.dataset.actSkip === '1' ? '已跳过当前问题' : ('已提交：' + (actBtn.dataset.origLabel || actBtn.dataset.actLabel)));
                  } else {
                    showToast(humanizeRemoteError(res?.error || res?.actionResult?.error, '提交失败，请检查电脑端连接后重试'));
                  }
                } catch (e) {
                  showToast(humanizeRemoteError(e?.message, '提交失败，请检查电脑端连接后重试'));
                } finally {
                  if (promptSubmittingSig === promptSig) {
                    promptSubmittingSig = '';
                  }
                  if (dock.dataset.promptSig === promptSig) {
                    dock.querySelectorAll('.prompt-act-btn').forEach((b) => {
                      b.disabled = false;
                      if (b.dataset.confirmArmed !== '1') {
                        b.textContent = b.dataset.origLabel || b.dataset.actLabel || '';
                      }
                    });
                    dock.querySelectorAll('.prompt-opt').forEach((b) => { b.disabled = false; });
                    if (otherInp) otherInp.disabled = false;
                    syncPromptSubmitState();
                  }
                }
              };
            });

            if (typeof approvalSubmittingSig !== 'undefined' && approvalSubmittingSig === promptSig) {
              coexistTarget.querySelectorAll('.ap-coexist-btn').forEach((b) => { b.disabled = true; b.classList?.add?.('is-loading'); });
            }
            coexistTarget.querySelectorAll('.ap-coexist-btn').forEach((btn) => {
              btn.onclick = async () => {
                if (typeof approvalSubmittingSig !== 'undefined' && approvalSubmittingSig === promptSig) return;
                if (typeof approvalSubmittingSig !== 'undefined') approvalSubmittingSig = promptSig;
                coexistTarget.querySelectorAll('.ap-coexist-btn').forEach((b) => { b.disabled = true; });
                btn.classList?.add?.('is-loading');
                try {
                  const idxNum = Number(btn.dataset.idx);
                  const matchedAp = approvals.find((a) => Number(a.index) === idxNum) || null;
                  const res = await apiAction({
                    action: 'click-approval',
                    index: idxNum,
                    label: btn.dataset.label,
                    ...(matchedAp?.source === 'trajectory' ? {
                      source: 'trajectory',
                      interactionType: matchedAp.interactionType || 'permission',
                      isolated: Boolean(snap?.isolated),
                      cascadeId: matchedAp.cascadeId || snapSid,
                      trajectoryId: matchedAp.trajectoryId || '',
                      stepIndex: matchedAp.stepIndex,
                      allow: matchedAp.allow,
                      scope: matchedAp.scope || 1
                    } : {})
                  });
                  if (res?.ok) showToast('已确认：' + (btn.dataset.label || '完成'));
                  else {
                    showToast(humanizeRemoteError(res?.error || res?.actionResult?.error, '操作未生效，请检查电脑端状态后重试'));
                  }
                } catch (e) {
                  showToast(humanizeRemoteError(e?.message, '操作未生效，请检查电脑端状态后重试'));
                } finally {
                  if (typeof approvalSubmittingSig !== 'undefined' && approvalSubmittingSig === promptSig) approvalSubmittingSig = '';
                  if (dock.dataset.promptSig === promptSig) {
                    coexistTarget.querySelectorAll('.ap-coexist-btn').forEach((b) => { b.disabled = false; b.classList?.remove?.('is-loading'); });
                  }
                }
              };
            });
            };
            renderDomPrompt();
          }
          if (useInlinePrompt && typeof stickBottom !== 'undefined' && stickBottom && typeof msgEl !== 'undefined' && msgEl) {
            if (typeof setMsgScrollTop === 'function') {
              setMsgScrollTop(msgEl.scrollHeight);
            } else {
              msgEl.scrollTop = msgEl.scrollHeight;
            }
          }
          if (typeof syncFloatingScrollBtns === 'function') syncFloatingScrollBtns();
        }
      } else {
        dock.hidden = false;
        clearInlineHost();
        promptDraftState.clear();
        const firstRisk = approvals.some((a) => a.highRisk);
        const ctx = approvals[0]?.contextText || '桌面端正在等待你的操作确认';
        const approvalSig = String(snapSid || '__default__') + '::ap::' + (firstRisk ? '1' : '0') + '|' + String(ctx) + '|'
          + approvals.map((a) => String(a.index) + ':' + String(a.label || '')).join(',');
        if (dock.dataset.promptSig !== approvalSig) {
          dock.dataset.promptSig = approvalSig;
          approvalSubmittingSig = '';
          if (!promptDockExpandState.has(approvalSig)) {
            promptDockExpandState.set(approvalSig, true);
          }
          const renderApprovalCard = () => {
            const isApExpanded = Boolean(promptDockExpandState.get(approvalSig));
            if (!isApExpanded) {
              dock.innerHTML = '<button class="prompt-collapsed-bar' + (firstRisk ? ' is-risk' : '') + '" type="button" aria-expanded="false">'
                + (firstRisk ? '<span class="prompt-collapsed-icon" aria-hidden="true">🛡️</span>' : '<span class="prompt-collapsed-dot" aria-hidden="true"></span>')
                + '<span class="prompt-collapsed-text">' + esc(ctx) + '</span>'
                + '<span class="prompt-collapsed-meta">' + (firstRisk ? '高危待确认' : '待审批') + '</span>'
                + '<span class="prompt-expand-pill">展开 ▴</span>'
                + '</button>';
              const expBtn = dock.querySelector('.prompt-collapsed-bar');
              if (expBtn) {
                expBtn.onclick = () => {
                  promptDockExpandState.set(approvalSig, true);
                  renderApprovalCard();
                };
              }
              return;
            }
            dock.innerHTML = '<div class="approval-card' + (firstRisk ? ' is-risk' : '') + '">'
              + '<div class="prompt-head"><span class="prompt-title">' + (firstRisk ? esc(approvals[0].riskText || '🛡️ 高危操作确认') : '权限操作确认') + '</span>'
              + '<span class="prompt-badges"><span class="prompt-badge">' + (firstRisk ? '高危审批' : '权限审批') + '</span>'
              + '<button class="prompt-collapse-btn" type="button" aria-expanded="true">收起 ▾</button></span></div>'
              + '<div class="approval-ctx">' + esc(ctx) + '</div>'
              + '<div class="approval-btns">' + approvals.map((a) =>
                '<button class="ap-btn ' + (a.kind === 'reject' ? 'reject' : 'approve') + '" data-idx="' + a.index + '" data-label="' + esc(a.label) + '" type="button">'
                + (a.kind === 'reject' ? '❌ ' : '✅ ') + esc(a.label) + '</button>'
              ).join('') + '</div></div>';
            const apCollapseBtn = dock.querySelector('.prompt-collapse-btn');
            if (apCollapseBtn) {
              apCollapseBtn.onclick = () => {
                promptDockExpandState.set(approvalSig, false);
                renderApprovalCard();
              };
            }
            if (typeof approvalSubmittingSig !== 'undefined' && approvalSubmittingSig === approvalSig) {
              dock.querySelectorAll('.ap-btn').forEach((b) => { b.disabled = true; b.classList?.add?.('is-loading'); });
            }
            dock.querySelectorAll('.ap-btn').forEach((btn) => {
              btn.onclick = async () => {
                if (typeof approvalSubmittingSig !== 'undefined' && approvalSubmittingSig === approvalSig) return;
                if (typeof approvalSubmittingSig !== 'undefined') approvalSubmittingSig = approvalSig;
                dock.querySelectorAll('.ap-btn').forEach((b) => { b.disabled = true; });
                btn.classList?.add?.('is-loading');
                try {
                  const idxNum = Number(btn.dataset.idx);
                  const matchedAp = approvals.find((a) => Number(a.index) === idxNum) || null;
                  const res = await apiAction({
                    action: 'click-approval',
                    index: idxNum,
                    label: btn.dataset.label,
                    ...(matchedAp?.source === 'trajectory' ? {
                      source: 'trajectory',
                      interactionType: matchedAp.interactionType || 'permission',
                      isolated: Boolean(snap?.isolated),
                      cascadeId: matchedAp.cascadeId || snapSid,
                      trajectoryId: matchedAp.trajectoryId || '',
                      stepIndex: matchedAp.stepIndex,
                      allow: matchedAp.allow,
                      scope: matchedAp.scope || 1
                    } : {})
                  });
                  if (res?.ok) showToast('已确认：' + (btn.dataset.label || '完成'));
                  else {
                    showToast(humanizeRemoteError(res?.error || res?.actionResult?.error, '操作未生效，请检查电脑端状态后重试'));
                  }
                } catch (e) {
                  showToast(humanizeRemoteError(e?.message, '操作未生效，请检查电脑端状态后重试'));
                } finally {
                  if (typeof approvalSubmittingSig !== 'undefined' && approvalSubmittingSig === approvalSig) approvalSubmittingSig = '';
                  if (dock.dataset.promptSig === approvalSig) {
                    dock.querySelectorAll('.ap-btn').forEach((b) => { b.disabled = false; b.classList?.remove?.('is-loading'); });
                  }
                }
              };
            });
          };
          renderApprovalCard();
        }
      }

      // Queued Messages (排队中消息展示、立即发送、编辑回填与撤回删除)
      const qDock = $('queue-dock');
      if (qDock) {
        const queuedList = Array.isArray(snap.queuedMessages) ? snap.queuedMessages : [];
        if (!queuedList.length) {
          qDock.hidden = true;
          qDock.innerHTML = '';
          qDock.dataset.queueSig = '';
        } else {
          qDock.hidden = false;
          const hasDomQueued = queuedList.some((q) => q && q.source === 'dom');
          const isDomQueuedList = queuedList.every((q) => q && q.source === 'dom');
          const hasOnlyOptimistic = queuedList.every((q) => q && q.source === 'optimistic');
          const agentMsgIds = queuedList
            .map((q) => String(q?.messageId || q?.id || '').trim())
            .filter((id) => id && !/^opt-/i.test(id));
          const sendableQueuedItems = queuedList
            .filter((q) => q && q.source !== 'optimistic')
            .map((q, qi) => {
              const mid = String(q?.messageId || q?.id || '').trim();
              const sIdx = Number(q?.stepIndex);
              const dIdx = Number(q?.domIndex);
              return {
                ...(mid ? { messageId: mid } : {}),
                ...(Number.isInteger(sIdx) && sIdx >= 0 ? { stepIndex: sIdx } : {}),
                domIndex: Number.isInteger(dIdx) && dIdx >= 0 ? dIdx : qi,
                source: String(q?.source || 'traj'),
                text: String(q?.text || ''),
                ...(q?.hasMedia || (Array.isArray(q?.images) && q.images.length > 0) ? { hasMedia: true } : {})
              };
            });
          const qRouteKey = String(apiBase || '') + '|' + (apiBase && pairState?.token ? fnv1aClientHex(pairState.token) : '');
          const qSig = qRouteKey + '::' + String(snapSid || '') + '::' + queuedList.map((q, qi) => {
            const imgKey = (q.hasMedia ? '1' : '0') + '|' + String(q.mediaSig || '') + '|' + (Array.isArray(q.images) ? q.images.slice(0, 3).map((im) => (typeof im === 'string' ? im : (String(im?.src || '') + '#' + String(im?.alt || '')))).join(',') : '');
            return String(q.source || 'traj') + ':' + String(q.messageId || q.id || '') + ':' + String(q.stepIndex ?? qi) + ':' + String(q.domIndex ?? qi) + ':' + String(q.text || '') + ':' + imgKey;
          }).join('');
          if (qDock.dataset.queueSig !== qSig) {
            qDock.dataset.queueSig = qSig;
            qDock.innerHTML = '<div class="queue-card">'
              + '<div class="queue-head">'
              + '<span class="queue-title"><span>排队中</span><span class="queue-count">' + queuedList.length + '</span></span>'
              + '<button class="queue-send-all" type="button"' + ((queueActionBusy || hasOnlyOptimistic) ? ' disabled' : '') + '>⚡ 立即发送</button>'
              + '</div>'
              + '<div class="queue-list">' + queuedList.map((q, qi) => {
                const imgsHtml = (Array.isArray(q.images) && q.images.length)
                  ? ('<span class="queue-thumbs">' + q.images.slice(0, 3).map((im) => {
                      const rawSrc = typeof im === 'string' ? im : String(im?.src || '');
                      const qSrc = rawSrc.startsWith('/api/media?')
                        ? ((apiBase || '') + rawSrc + (apiBase && pairState.token ? ('&token=' + encodeURIComponent(pairState.token)) : ''))
                        : rawSrc;
                      const qAlt = typeof im === 'string' ? '' : String(im?.alt || '');
                      return '<img class="queue-thumb" src="' + esc(qSrc) + '" alt="' + esc(qAlt) + '" />';
                    }).join('') + '</span>')
                  : '';
                const stepAttr = Number.isInteger(Number(q.stepIndex)) ? Number(q.stepIndex) : -1;
                const domAttr = Number.isInteger(Number(q.domIndex)) ? Number(q.domIndex) : qi;
                const msgIdAttr = String(q.messageId || q.id || '').trim();
                const srcAttr = q.source === 'dom' ? 'dom' : (q.source === 'agent_state' ? 'agent_state' : (q.source === 'optimistic' ? 'optimistic' : 'traj'));
                const hasMediaAttr = (q.hasMedia || (Array.isArray(q.images) && q.images.length > 0)) ? '1' : '';
                const mediaSigAttr = String(q.mediaSig || (Array.isArray(q.images) ? q.images.map((im) => (typeof im === 'string' ? im : String(im?.alt || im?.src || ''))).filter(Boolean).sort().join('|') : '')).trim();
                const itemBtnDisabled = (queueActionBusy || srcAttr === 'optimistic') ? ' disabled' : '';
                const dataAttrs = 'data-step-idx="' + esc(String(stepAttr)) + '" data-dom-idx="' + esc(String(domAttr)) + '" data-queue-source="' + esc(srcAttr) + '" data-msg-id="' + esc(msgIdAttr) + '" data-queue-text="' + esc(String(q.text || '')) + '" data-has-media="' + esc(hasMediaAttr) + '" data-media-sig="' + esc(mediaSigAttr) + '"';
                return '<div class="queue-item" ' + dataAttrs + '>'
                  + imgsHtml
                  + '<span class="queue-item-text">' + esc(q.text || '') + '</span>'
                  + '<span class="queue-actions">'
                  + '<button class="queue-op-btn send queue-item-send" type="button" title="立即发送" aria-label="立即发送" ' + dataAttrs + itemBtnDisabled + '>→</button>'
                  + '<button class="queue-op-btn edit queue-item-edit" type="button" title="编辑此条排队消息" aria-label="编辑此条排队消息" ' + dataAttrs + itemBtnDisabled + '>✎</button>'
                  + '<button class="queue-del-btn" type="button" title="撤回此条排队消息" aria-label="撤回此条排队消息" ' + dataAttrs + itemBtnDisabled + '>×</button>'
                  + '</span></div>';
              }).join('') + '</div></div>';

            const setQueueBtnsDisabled = (disabled) => {
              qDock.querySelectorAll('.queue-send-all').forEach((b) => { b.disabled = disabled || hasOnlyOptimistic; });
              qDock.querySelectorAll('.queue-op-btn, .queue-del-btn').forEach((b) => {
                b.disabled = disabled || b.dataset.queueSource === 'optimistic';
              });
            };
            const buildQueueItemPayload = (el, extra = {}) => {
              const src = String(el.dataset.queueSource || 'traj');
              const msgId = String(el.dataset.msgId || '').trim();
              const stepIdx = Number(el.dataset.stepIdx);
              const domIdx = Number(el.dataset.domIdx);
              const text = String(el.dataset.queueText || '');
              const hasMedia = el.dataset.hasMedia === '1';
              const mediaSig = String(el.dataset.mediaSig || '').trim();
              return {
                conversationId: String(snap.activeConversationId || snap.sessionId || ''),
                ...(msgId ? { messageId: msgId } : {}),
                ...(text ? { text } : {}),
                ...(hasMedia ? { hasMedia: true } : {}),
                ...(mediaSig ? { mediaSig } : {}),
                ...(src === 'dom' ? {
                  source: 'dom',
                  domIndex: Number.isInteger(domIdx) ? domIdx : 0,
                  ...(isDomQueuedList ? { expectedQueueCount: queuedList.length } : {})
                } : {}),
                ...(src !== 'dom' && Number.isInteger(stepIdx) && stepIdx >= 0 ? { stepIndex: stepIdx } : {}),
                ...extra
              };
            };
            const sendAllBtn = qDock.querySelector('.queue-send-all');
            if (sendAllBtn) {
              sendAllBtn.onclick = async () => {
                if (queueActionBusy) return;
                if (hasOnlyOptimistic) return;
                queueActionBusy = true;
                setQueueBtnsDisabled(true);
                try {
                  const res = await apiAction({
                    action: 'send-queued-messages',
                    conversationId: String(snap.activeConversationId || snap.sessionId || ''),
                    ...(agentMsgIds.length ? { messageIds: agentMsgIds } : {}),
                    ...(sendableQueuedItems.length ? { queuedItems: sendableQueuedItems } : {}),
                    ...(isDomQueuedList ? { source: 'dom', sendAll: true } : (hasDomQueued ? { hasDomQueued: true } : {}))
                  });
                  if (res?.ok) {
                    showToast(res?.actionResult?.hasRemainingDomQueued
                      ? '已发送排队中的消息，电脑端输入框内若还有未发消息请留意核对'
                      : '已立即发送排队消息');
                  } else showToast(res?.error || res?.actionResult?.error || '发送排队消息失败，请检查电脑端连接后重试');
                } catch (e) {
                  showToast(humanizeRemoteError(e?.message, '发送排队消息失败，请检查电脑端连接后重试'));
                } finally {
                  queueActionBusy = false;
                  setQueueBtnsDisabled(false);
                }
              };
            }
            qDock.querySelectorAll('.queue-item-send').forEach((sendOneBtn) => {
              sendOneBtn.onclick = async () => {
                if (queueActionBusy) return;
                if (String(sendOneBtn.dataset.queueSource || '') === 'optimistic') return;
                queueActionBusy = true;
                setQueueBtnsDisabled(true);
                try {
                  const reqBody = buildQueueItemPayload(sendOneBtn, { action: 'send-queued-messages', sendAll: false });
                  const res = await apiAction(reqBody);
                  if (res?.ok) showToast('已立即发送此条排队消息');
                  else showToast(res?.error || res?.actionResult?.error || '发送排队消息失败');
                } catch (e) {
                  showToast(e?.message || '发送排队消息失败');
                } finally {
                  queueActionBusy = false;
                  setQueueBtnsDisabled(false);
                }
              };
            });
            qDock.querySelectorAll('.queue-item-edit').forEach((editBtn) => {
              editBtn.onclick = async () => {
                if (queueActionBusy) return;
                const src = String(editBtn.dataset.queueSource || 'traj');
                if (src === 'optimistic') return;
                const qText = String(editBtn.dataset.queueText || '');
                const msgId = String(editBtn.dataset.msgId || '').trim();
                const stepIdx = Number(editBtn.dataset.stepIdx);
                if (!msgId && src !== 'dom' && (!Number.isInteger(stepIdx) || stepIdx < 0)) return;
                const reqPayload = buildQueueItemPayload(editBtn, { action: 'edit-queued-message' });
                const editOriginConvId = String(reqPayload.conversationId || selectedConversationId || '').trim();
                queueActionBusy = true;
                setQueueBtnsDisabled(true);
                try {
                  const res = await apiAction(reqPayload);
                  if (res?.ok || res?.attachmentsPreserved || res?.textPreserved) {
                    const curConvId = String(selectedConversationId || latestSnap?.activeConversationId || latestSnap?.sessionId || '').trim();
                    const switchedConvAway = Boolean(editOriginConvId && curConvId && editOriginConvId !== curConvId);
                    const restoredAtts = Array.isArray(res?.actionResult?.editedAttachments)
                      ? res.actionResult.editedAttachments
                      : [];
                    const isPendingRetryRestore = Boolean(!res?.ok && (res?.attachmentsPreserved || res?.textPreserved));
                    const serverRecoveryKey = String(res?.actionResult?.recoveryKey || '').trim();
                    const restoreSourceKey = msgId
                      ? ('msg:' + msgId)
                      : (serverRecoveryKey || (Number.isInteger(stepIdx) && stepIdx >= 0 ? ('step:' + stepIdx) : ''));
                    const hasServerText = Boolean(res?.actionResult && typeof res.actionResult.editedText === 'string');
                    const fillVal = hasServerText ? res.actionResult.editedText : qText;
                    const textRestoreKey = restoreSourceKey ? ((editOriginConvId || '') + '::' + restoreSourceKey) : '';
                    const alreadyRestoredText = Boolean(textRestoreKey && restoredQueueEditTextKeys.has(textRestoreKey));
                    if (switchedConvAway) {
                      if (fillVal && !alreadyRestoredText && editOriginConvId) {
                        const prevOriginDraft = typeof draftByConv === 'object' && draftByConv ? String(draftByConv[editOriginConvId] || '') : '';
                        const mergedOriginDraft = prevOriginDraft.trim() ? (prevOriginDraft.trimEnd() + '\n' + fillVal) : fillVal;
                        saveDraftForConv(editOriginConvId, mergedOriginDraft);
                        if (textRestoreKey && isPendingRetryRestore) restoredQueueEditTextKeys.add(textRestoreKey);
                      }
                      if (textRestoreKey && res?.ok) restoredQueueEditTextKeys.delete(textRestoreKey);
                      showToast('已撤回原会话排队消息并暂存至原会话草稿，切回原会话可继续编辑');
                      return;
                    }
                    if (restoreSourceKey && restoredAtts.length) {
                      for (let ri = uploadedAttachments.length - 1; ri >= 0; ri -= 1) {
                        if (
                          uploadedAttachments[ri] &&
                          uploadedAttachments[ri]._sourceKey === restoreSourceKey &&
                          uploadedAttachments[ri]._pendingRetry === true
                        ) {
                          uploadedAttachments.splice(ri, 1);
                          uploadedNames.splice(ri, 1);
                        }
                      }
                    }
                    for (const att of restoredAtts) {
                      if (!att || typeof att !== 'object') continue;
                      const rawPrev = String(att.previewUrl || '');
                      const safePrev = rawPrev.startsWith('/api/media?')
                        ? ((apiBase || '') + rawPrev + (apiBase && pairState.token ? ('&token=' + encodeURIComponent(pairState.token)) : ''))
                        : rawPrev;
                      const attName = String(att.name || (att.isImage ? 'image.png' : 'attachment'));
                      uploadedNames.push(attName);
                      uploadedAttachments.push({
                        name: attName,
                        size: Number(att.size) || 0,
                        isImage: Boolean(att.isImage),
                        previewUrl: safePrev,
                        ...(restoreSourceKey ? { _sourceKey: restoreSourceKey } : {}),
                        ...(isPendingRetryRestore ? { _pendingRetry: true } : {})
                      });
                    }
                    if (restoredAtts.length) {
                      renderAttachHintStrip();
                    }
                    if (fillVal && !alreadyRestoredText) {
                      ta.value = ta.value.trim() ? (ta.value.trimEnd() + '\n' + fillVal) : fillVal;
                      saveDraftForConv(editOriginConvId || selectedConversationId, ta.value);
                      if (typeof syncComposerTextareaHeight === 'function') {
                        syncComposerTextareaHeight({ force: true });
                      } else {
                        ta.style.height = 'auto';
                        const maxH = isDesktopLayout() ? 180 : 112;
                        ta.style.height = Math.min(maxH, Math.max(28, ta.scrollHeight)) + 'px';
                      }
                      ta.focus();
                      if (textRestoreKey && !res?.ok && (res?.attachmentsPreserved || res?.textPreserved)) {
                        restoredQueueEditTextKeys.add(textRestoreKey);
                      }
                    } else if (restoredAtts.length || alreadyRestoredText) {
                      ta.focus();
                    }
                    if (textRestoreKey && res?.ok) {
                      restoredQueueEditTextKeys.delete(textRestoreKey);
                    }
                    syncSendButtonUI();
                    if (!res?.ok && (res?.attachmentsPreserved || res?.textPreserved)) {
                      showToast(res?.error || '原排队消息状态待确认，已保留恢复的文本与附件');
                    } else {
                      showToast(restoredAtts.length
                        ? ('已撤回至输入区（含 ' + restoredAtts.length + ' 个附件），修改后重新发送')
                        : '已撤回至输入框，修改后重新发送');
                    }
                  } else showToast(res?.error || res?.actionResult?.error || '编辑排队消息失败');
                } catch (e) {
                  showToast(e?.message || '编辑排队消息失败');
                } finally {
                  queueActionBusy = false;
                  setQueueBtnsDisabled(false);
                }
              };
            });
            qDock.querySelectorAll('.queue-del-btn').forEach((delBtn) => {
              delBtn.onclick = async () => {
                if (queueActionBusy) return;
                const src = String(delBtn.dataset.queueSource || 'traj');
                if (src === 'optimistic') return;
                const stepIdx = Number(delBtn.dataset.stepIdx);
                const msgId = String(delBtn.dataset.msgId || '').trim();
                if (!msgId && src !== 'dom' && (!Number.isInteger(stepIdx) || stepIdx < 0)) return;
                queueActionBusy = true;
                setQueueBtnsDisabled(true);
                try {
                  const res = await apiAction(buildQueueItemPayload(delBtn, { action: 'delete-queued-message' }));
                  if (res?.ok) showToast('已撤回排队消息');
                  else showToast(res?.error || res?.actionResult?.error || '撤回排队消息失败，请检查电脑端连接后重试');
                } catch (e) {
                  showToast(humanizeRemoteError(e?.message, '撤回排队消息失败，请检查电脑端连接后重试'));
                } finally {
                  queueActionBusy = false;
                  setQueueBtnsDisabled(false);
                }
              };
            });
          }
        }
      }

      // 同步上层停靠区栈顶单线状态（避免 approval-dock / queue-dock / composer-dock 叠加多层分隔线与阴影）
      if (typeof syncUpperDockStackState === 'function') syncUpperDockStackState();

      // 轻盈下一步建议 & 快捷提示词 & 快捷操作胶囊（模型/权限已并入输入卡片内部工具栏）
      renderQuickChipsBar(snap);

      // Drawer Conversations & Multi-Project Grouping (with projectGroups drilldown fallback)
      const useDrilldownDrawer = shouldUseDrilldownDrawer(snap);
      const navBarEl = $('drawer-nav-bar');
      const convToolbarEl = document.querySelector('.conv-toolbar');
      if (navBarEl) navBarEl.hidden = !useDrilldownDrawer;
      if (convToolbarEl) convToolbarEl.hidden = useDrilldownDrawer;
      if (useDrilldownDrawer) {
        renderDrawerProjectsAndConversations(snap);
      } else {
        if (
          !isClientCacheRestore &&
          localOptimisticProjectOrder &&
          projOrderInflightCount === 0 &&
          !pendingQueuedOrderJob &&
          ((reqEpoch !== null && reqEpoch > lastProjectOrderSettledEpoch) ||
            (pendingOrderAckRev && String(snap.catalogRevision || '') === pendingOrderAckRev))
        ) {
          localOptimisticProjectOrder = null;
          lastConfirmedProjectOrder = null;
          pendingOrderAckRev = '';
        }
        reconcileExtraConversations(snap);
        renderConversationList(snap, isClientCacheRestore ? { skipNotifications: true } : undefined);
      }
      return true;
    }

    function syncUpperDockStackState() {
      const apEl = $('approval-dock');
      const qEl = $('queue-dock');
      const apVisible = Boolean(apEl && !apEl.hidden);
      const qVisible = Boolean(qEl && !qEl.hidden);
      try {
        document.body?.classList?.toggle?.('has-approval-dock', apVisible);
        document.body?.classList?.toggle?.('has-upper-dock', apVisible || qVisible);
      } catch {}
      const readDockH = (el, visible) => {
        if (!visible || !el) return 0;
        const r = typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : null;
        return Math.round((r && Number.isFinite(r.height) && r.height > 0) ? r.height : (Number(el.offsetHeight) || 0));
      };
      const nextSig = [apVisible ? 1 : 0, readDockH(apEl, apVisible), qVisible ? 1 : 0, readDockH(qEl, qVisible)].join(':');
      if (nextSig !== syncUpperDockStackState._lastSig) {
        syncUpperDockStackState._lastSig = nextSig;
        if (typeof syncComposerTextareaHeight === 'function') syncComposerTextareaHeight();
      }
      if (typeof syncFloatingScrollBtns === 'function') syncFloatingScrollBtns();
    }

    function renderQuickChipsBar(snap) {
      const chips = $('chips');
      if (!chips) return;
      const prefs = typeof getLocalRemotePrefs === 'function' ? getLocalRemotePrefs() : null;
      const chipsSource = prefs?.chipsSource || 'all';
      const showModeToggle = prefs ? prefs.showChipsModeToggle !== false : true;
      const items = [];
      if (showModeToggle) {
        items.push({
          cls: 'chip chip-mode-toggle' + (quickDirectMode ? ' active' : ''),
          text: quickDirectMode ? '⚡直发' : '✎填入',
          raw: quickDirectMode ? 'direct' : 'insert',
          isModeToggle: true,
          act: () => {
            quickDirectMode = !quickDirectMode;
            try { localStorage.setItem(QUICK_DIRECT_MODE_KEY, quickDirectMode ? '1' : '0'); } catch {}
            chips.dataset.sig = '';
            renderQuickChipsBar(latestSnap || snap);
            if (typeof syncRemoteSettingsModalUi === 'function') syncRemoteSettingsModalUi();
            showToast(quickDirectMode ? '已切换为「⚡直发」模式（固定快捷提示词点一下立即发送）' : '已切换为「✎填入」模式（点一下先填进输入框）');
            return { ok: true };
          }
        });
      }

      const quickList = (Array.isArray(snap?.quickPrompts) && snap.quickPrompts.length)
        ? snap.quickPrompts
        : DEFAULT_CLIENT_QUICK_PROMPTS;
      const quickItems = [];
      const quickNormSet = new Set();
      if (chipsSource !== 'suggestions') {
        for (const qp of quickList) {
          if (!qp || !qp.label || !qp.text) continue;
          const normText = String(qp.text).trim().toLowerCase();
          const normLabel = String(qp.label).trim().toLowerCase();
          if (normText) quickNormSet.add(normText);
          if (normLabel) quickNormSet.add(normLabel);
          const isDirect = Boolean(quickDirectMode && qp.autoSend);
          quickItems.push({
            cls: isDirect ? 'chip quick-prompt direct' : 'chip quick-prompt',
            text: (isDirect ? '⚡ ' : '✎ ') + qp.label,
            raw: qp.text,
            qpLabel: qp.label,
            qpAutoSend: Boolean(qp.autoSend),
            isQuickPrompt: true
          });
        }
      }

      if (chipsSource !== 'prompts' && !snap?.busy) {
        const seenSuggest = new Set();
        for (const s of (snap?.suggestions || [])) {
          const clean = String(s || '').trim();
          if (!clean) continue;
          const norm = clean.toLowerCase();
          if (seenSuggest.has(norm) || quickNormSet.has(norm)) continue;
          seenSuggest.add(norm);
          items.push({ cls: 'chip suggest', text: '✦ ' + clean, raw: clean, isSuggest: true });
        }
      }

      for (const qi of quickItems) {
        items.push(qi);
      }

      if (chipsSource !== 'suggestions') {
        items.push({ cls: 'chip', text: '/compact', act: () => apiAction({ action: 'send', text: '/compact', skipStagedUploads: true }) });
        items.push({
          cls: 'chip',
          text: '展开/收起思考',
          act: () => {
            const boxes = Array.from(document.querySelectorAll('#messages .thought-box'));
            if (!boxes.length) { showToast('当前消息暂无思考过程'); return { ok: true }; }
            const anyClosed = boxes.some((b) => !(b.open || (typeof b.hasAttribute === 'function' && b.hasAttribute('open'))));
            boxes.forEach((b) => {
              b.open = anyClosed;
              if (typeof b.setAttribute === 'function' && typeof b.removeAttribute === 'function') {
                if (anyClosed) b.setAttribute('open', '');
                else b.removeAttribute('open');
              }
              hydrateThoughtDetails(b);
            });
            return { ok: true };
          }
        });
      }

      const hasActionableChip = items.some((it) => !it.isModeToggle);
      chips.dataset.empty = hasActionableChip ? '0' : '1';
      syncChipsBarVisibility(snap);

      const chipsSig = JSON.stringify([quickDirectMode, showModeToggle, chipsSource, items.map((it) => [it.cls, it.text, it.raw || ''])]);
      if (chips.dataset.sig !== chipsSig) {
        chips.dataset.sig = chipsSig;
        chips.innerHTML = '';
        for (const it of items) {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = it.cls;
          b.textContent = it.text;
          if (it.isModeToggle) {
            b.dataset.role = 'quick-mode-toggle';
            b.setAttribute('aria-pressed', quickDirectMode ? 'true' : 'false');
            b.title = '切换快捷提示词点击模式：⚡直发 / ✎填入';
          } else if (it.isSuggest) {
            b.dataset.role = 'quick-suggest';
            b.title = quickDirectMode ? ('⚡ 建议直发：' + it.raw) : ('✎ 建议填入：' + it.raw);
          } else if (it.isQuickPrompt) {
            b.dataset.role = 'quick-prompt';
            b.title = (quickDirectMode && it.qpAutoSend) ? ('⚡ 直发：' + it.raw) : ('✎ 填入：' + it.raw);
          }
          bindButtonClick(b, async () => {
            try {
              if (it.isSuggest || it.isQuickPrompt) {
                const taEl = $('input');
                const supportsDirect = it.isSuggest ? true : Boolean(it.qpAutoSend);
                const displayLabel = it.qpLabel || it.raw;
                const hasAttachments = typeof uploadedNames !== 'undefined' && Array.isArray(uploadedNames) && uploadedNames.length > 0;
                const hasDraft = Boolean(taEl && taEl.value.trim());
                const hasDraftOrAttach = hasDraft || hasAttachments;
                if (quickDirectMode && supportsDirect && !hasDraftOrAttach) {
                  const nowTs = Date.now();
                  if ((nowTs - lastQuickSendAt) < 800) return;
                  lastQuickSendAt = nowTs;
                  stickBottom = true;
                  const r = await apiAction({ action: 'send', text: it.raw });
                  if (r?.ok) showToast('⚡ 已直发：' + displayLabel);
                  else showToast(r?.error || r?.actionResult?.error || '发送失败，请检查电脑端连接或网络后重试');
                } else {
                  if (taEl) {
                    const prev = taEl.value || '';
                    const insertText = String(it.raw || '');
                    if (!prev.trim()) {
                      taEl.value = insertText;
                    } else {
                      const sep = /[\s\n]$/.test(prev) ? '' : ' ';
                      taEl.value = prev + sep + insertText;
                    }
                    if (typeof autoGrow === 'function') autoGrow();
                    taEl.focus();
                  }
                  showToast((hasDraftOrAttach && quickDirectMode && supportsDirect)
                    ? ('已有草稿，已改为追加填入：' + displayLabel)
                    : ('已填入：' + displayLabel));
                }
              } else if (it.act) {
                const r = await it.act();
                if (r && !r.ok) showToast(r.error || r.actionResult?.error || '操作未生效，请检查电脑端状态后重试');
              }
            } catch (e) {
              showToast(humanizeRemoteError(e?.message, '操作未生效，请检查电脑端状态后重试'));
            }
          });
          chips.appendChild(b);
        }
      }
    }

