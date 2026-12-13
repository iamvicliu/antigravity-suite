    const SEND_ARROW_SVG = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M21 3L10 14"/><path d="M21 3L14.2 21L10 14L3 9.8L21 3Z"/></svg>';
    const STOP_SQUARE_SVG = '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor"><rect x="4" y="4" width="16" height="16" rx="3"/></svg>';

    function syncSendButtonUI() {
      const btn = $('btn-send');
      if (!btn) return;
      if (sending) {
        btn.disabled = true;
        btn.className = 'send-circle pending';
        btn.innerHTML = '<span class="mini-spin"></span>';
        btn.setAttribute('aria-busy', 'true');
        btn.setAttribute('aria-label', '正在处理…');
        return;
      }
      btn.removeAttribute?.('aria-busy');
      const hasQuote = typeof activeQuoteText === 'string' && Boolean(activeQuoteText);
      const hasContent = Boolean(ta.value.trim() || uploadedNames.length || attachmentUploadInflight > 0 || hasQuote);
      if (hasContent) {
        btn.disabled = false;
        btn.className = 'send-circle ready';
        btn.innerHTML = SEND_ARROW_SVG;
        btn.setAttribute('aria-label', '发送消息');
      } else if (latestSnap?.busy) {
        btn.disabled = false;
        btn.className = 'send-circle stop';
        btn.innerHTML = STOP_SQUARE_SVG;
        btn.setAttribute('aria-label', '停止生成');
      } else {
        btn.disabled = true;
        btn.className = 'send-circle';
        btn.innerHTML = SEND_ARROW_SVG;
        btn.setAttribute('aria-label', '发送消息');
      }
    }

    function computeComposerTextareaMaxHeight() {
      if (isDesktopLayout()) return 200;
      const kbActive = Boolean(appEl?.classList?.contains?.('kb-open'));
      const readRectH = (el) => {
        if (!el || el.hidden) return 0;
        const r = typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : null;
        return r && Number.isFinite(r.height) && r.height > 0 ? r.height : (Number(el.offsetHeight) || 0);
      };
      const appNode = appEl || document.querySelector?.('.app');
      const vvH = Number(window.visualViewport?.height) || 0;
      const appRectH = readRectH(appNode);
      const availTotalH = (vvH > 0 && appRectH > 0) ? Math.min(vvH, appRectH) : (vvH || appRectH || Number(window.innerHeight) || 0);
      if (!(availTotalH > 0)) return kbActive ? 96 : 148;
      const topbarH = readRectH(document.querySelector?.('.topbar'));
      const archivedH = readRectH($('archived-banner'));
      const connH = readRectH($('conn-banner'));
      const quickBarH = !kbActive ? readRectH($('quick-bar')) : 0;
      const attachH = readRectH($('attach-hint'));
      const quoteH = readRectH($('quote-bar'));
      const apH = readRectH($('approval-dock'));
      const qH = readRectH($('queue-dock'));
      const toolbarH = readRectH(document.querySelector?.('.composer-toolbar')) || 40;
      const chromeReserve = kbActive ? 46 : 52;
      const budget = Math.floor(availTotalH - topbarH - archivedH - connH - quickBarH - attachH - quoteH - apH - qH - toolbarH - chromeReserve);
      return Math.max(44, Math.min(148, budget));
    }

    function syncComposerTextareaHeight(opts = {}) {
      const inputEl = typeof $ === 'function' ? $('input') : null;
      if (!inputEl) return;
      const st = syncComposerTextareaHeight._state || (syncComposerTextareaHeight._state = { layoutKey: '', maxH: null, appliedH: '' });
      const maxH = computeComposerTextareaMaxHeight();
      if (maxH !== st.maxH) {
        try {
          document.documentElement?.style?.setProperty?.('--composer-ta-max-h', maxH + 'px');
        } catch {}
        st.maxH = maxH;
      }
      const kbFlag = appEl?.classList?.contains?.('kb-open') ? 1 : 0;
      const desktopFlag = isDesktopLayout() ? 1 : 0;
      const inputW = Math.round(Number(inputEl.clientWidth || inputEl.offsetWidth || 0));
      const layoutKey = [String(inputEl.value || ''), inputW, maxH, kbFlag, desktopFlag].join('\u0001');
      if (!opts?.force && layoutKey === st.layoutKey && st.appliedH && inputEl.style.height === st.appliedH) {
        return;
      }

      const prevInputH = parseFloat(inputEl.style.height) || Number(inputEl.offsetHeight) || 28;
      const dockEl = inputEl.closest?.('.composer-dock') || document.querySelector?.('.composer-dock') || null;
      const readBoxH = (el) => {
        if (!el) return 0;
        const r = typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : null;
        return r && Number.isFinite(r.height) && r.height > 0 ? Number(r.height) : (Number(el.offsetHeight) || 0);
      };
      const prevDockH = readBoxH(dockEl);
      const prevDockMinH = dockEl ? (dockEl.style.minHeight || '') : '';
      const hasMsgEl = Boolean(typeof msgEl !== 'undefined' && msgEl);
      const prevMsgScrollTop = hasMsgEl ? (Number(msgEl.scrollTop) || 0) : 0;
      const prevMsgClientH = hasMsgEl ? (Number(msgEl.clientHeight) || 0) : 0;
      const prevMsgScrollH = hasMsgEl ? (Number(msgEl.scrollHeight) || 0) : 0;
      const prevMsgMaxScroll = Math.max(0, prevMsgScrollH - prevMsgClientH);
      const prevStickBottom = typeof stickBottom !== 'undefined' ? Boolean(stickBottom) : false;
      const wasAtBottom = hasMsgEl && prevMsgScrollH > 0 && (prevStickBottom || (prevMsgMaxScroll - prevMsgScrollTop) <= 2);

      let measuredH = prevInputH;
      try {
        if (dockEl && prevDockH > 0) {
          dockEl.style.minHeight = Math.ceil(prevDockH) + 'px';
        }
        inputEl.style.height = 'auto';
        measuredH = Math.min(maxH, Math.max(28, inputEl.scrollHeight || 28));
        inputEl.style.height = measuredH + 'px';
        st.layoutKey = layoutKey;
        st.appliedH = measuredH + 'px';
      } finally {
        if (dockEl && prevDockH > 0) {
          dockEl.style.minHeight = prevDockMinH;
        }
      }

      if (hasMsgEl) {
        const curScrollTop = Number(msgEl.scrollTop) || 0;
        const restoreTop = (topVal) => {
          if (typeof setMsgScrollTop === 'function') setMsgScrollTop(topVal);
          else msgEl.scrollTop = topVal;
        };
        if (wasAtBottom && (measuredH > prevInputH || curScrollTop < prevMsgScrollTop)) {
          if (prevStickBottom && typeof stickBottom !== 'undefined') stickBottom = true;
          restoreTop(msgEl.scrollHeight);
        } else if (measuredH >= prevInputH && curScrollTop < prevMsgScrollTop) {
          restoreTop(prevMsgScrollTop);
        }
      }
      if (measuredH !== prevInputH) {
        if (typeof syncChatNavFloat === 'function') syncChatNavFloat();
      }
    }

    const autoGrow = () => {
      syncComposerTextareaHeight();
      saveDraftForConv(selectedConversationId, ta.value || '');
      syncSendButtonUI();
      if (typeof getLocalRemotePrefs === 'function' && getLocalRemotePrefs().chipsRule === 'empty') {
        syncChipsBarVisibility(latestSnap);
      }
    };
    {
      const initDraft = loadDraftForConv(selectedConversationId);
      if (initDraft) {
        ta.value = initDraft;
        autoGrow();
      }
      const initQuote = typeof loadQuoteForConv === 'function' ? loadQuoteForConv(selectedConversationId) : '';
      if (initQuote && typeof activeQuoteText !== 'undefined') {
        activeQuoteText = initQuote;
        if (typeof renderQuoteBar === 'function') renderQuoteBar();
        syncSendButtonUI();
      }
    }
    let mainInputEditRev = 0;

    let acOpen = false;
    let acTrigger = null;
    let acCategory = 'all';
    let acItems = [];
    let acActiveIdx = 0;
    let acFetchSeq = 0;
    let acDebounceTimer = 0;
    let acAbort = null;
    const CLIENT_BUILTIN_SLASH = __AG_CLIENT_BUILTIN_SLASH__;

    function detectComposerTrigger(text, cursorPos) {
      const val = String(text || '');
      const pos = Number.isFinite(cursorPos) ? Math.max(0, Math.min(val.length, cursorPos)) : val.length;
      const before = val.slice(0, pos);
      const m = before.match(/(?:^|[\s\n])([\/@])([^\s]*)$/);
      if (!m) return null;
      const trigger = m[1];
      const query = m[2] || '';
      const start = pos - query.length - 1;
      return { trigger, mode: trigger === '/' ? 'slash' : 'mention', query, start, end: pos };
    }

    function closeComposerAcMenu() {
      acOpen = false;
      acTrigger = null;
      acItems = [];
      acActiveIdx = 0;
      clearTimeout(acDebounceTimer);
      if (acAbort) { try { acAbort.abort(); } catch {} acAbort = null; }
      const menu = $('composer-ac-menu');
      if (menu) menu.hidden = true;
    }

    function renderComposerAcMenu(loading = false) {
      const menu = $('composer-ac-menu');
      const head = $('composer-ac-head');
      const list = $('composer-ac-list');
      if (!menu || !head || !list) return;
      if (!acOpen || !acTrigger) {
        menu.hidden = true;
        return;
      }
      menu.hidden = false;
      if (acTrigger.mode === 'slash') {
        head.innerHTML = '<span>斜杠指令与技能（↑↓ 选择，Enter / Tab 填入）</span>';
      } else {
        const cats = [
          ['all', '全部'],
          ['file', '文件'],
          ['conversation', '会话'],
          ['rule', '规则']
        ];
        head.innerHTML = '<span>@ 引用上下文</span><div class="composer-ac-cats">' + cats.map(([k, lbl]) => (
          '<button type="button" class="composer-ac-cat' + (acCategory === k ? ' active' : '') + '" data-ac-cat="' + k + '">' + lbl + '</button>'
        )).join('') + '</div>';
      }
      if (!acItems.length) {
        list.innerHTML = '<div class="composer-ac-empty">' + (loading ? '正在检索可用项…' : '暂无匹配项，可继续输入关键词') + '</div>';
        return;
      }
      const catTagMap = {
        command: '指令',
        skill: '技能',
        workflow: '工作流',
        file: '文件',
        conversation: '会话',
        rule: '规则'
      };
      if (acActiveIdx < 0 || acActiveIdx >= acItems.length) acActiveIdx = 0;
      list.innerHTML = acItems.map((it, idx) => {
        const tag = it.detail || catTagMap[it.category] || '';
        return '<button type="button" class="composer-ac-item' + (idx === acActiveIdx ? ' active' : '') + '" role="option" aria-selected="' + (idx === acActiveIdx ? 'true' : 'false') + '" data-ac-idx="' + idx + '">' +
          '<div class="composer-ac-main">' +
            '<span class="composer-ac-label">' + esc(it.label || '') + '</span>' +
            (it.description ? '<span class="composer-ac-desc">' + esc(it.description) + '</span>' : '') +
          '</div>' +
          (tag ? '<span class="composer-ac-tag">' + esc(tag) + '</span>' : '') +
        '</button>';
      }).join('');
      const actEl = list.querySelector('.composer-ac-item.active');
      if (actEl && typeof actEl.scrollIntoView === 'function') {
        try { actEl.scrollIntoView({ block: 'nearest' }); } catch {}
      }
    }

    function acceptComposerCompletion(idx) {
      const item = acItems[idx];
      if (!item || !acTrigger || !ta) return false;
      const val = String(ta.value || '');
      const insertText = String(item.insertText || item.label || '');
      const nextVal = val.slice(0, acTrigger.start) + insertText + val.slice(acTrigger.end);
      const nextPos = acTrigger.start + insertText.length;
      ta.value = nextVal;
      mainInputEditRev += 1;
      closeComposerAcMenu();
      try {
        ta.focus();
        ta.setSelectionRange(nextPos, nextPos);
      } catch {}
      autoGrow();
      return true;
    }

    async function fetchComposerCompletionsNow(trig) {
      if (!trig) return;
      const seq = ++acFetchSeq;
      if (acAbort) { try { acAbort.abort(); } catch {} }
      acAbort = typeof AbortController === 'function' ? new AbortController() : null;
      const qs = [
        'mode=' + encodeURIComponent(trig.mode),
        'q=' + encodeURIComponent(trig.query || '')
      ];
      if (trig.mode === 'mention') qs.push('category=' + encodeURIComponent(acCategory || 'all'));
      const curConv = String(selectedConversationId || latestSnap?.sessionId || '').trim();
      if (curConv) qs.push('conversationId=' + encodeURIComponent(curConv));
      const effProj = typeof getEffectiveSelectedProject === 'function' ? getEffectiveSelectedProject(latestSnap) : { id: '' };
      if (effProj?.id) qs.push('projectId=' + encodeURIComponent(effProj.id));
      try {
        const res = await fetchWithTimeout((apiBase || '') + '/api/composer-completions?' + qs.join('&'), { headers: authHeaders(), cache: 'no-store' }, 4500, acAbort);
        if (seq !== acFetchSeq || !acOpen) return;
        if (!res.ok) {
          if (trig.mode !== 'slash') acItems = [];
          acActiveIdx = 0;
          renderComposerAcMenu(false);
          return;
        }
        const data = await res.json().catch(() => null);
        if (seq !== acFetchSeq || !acOpen) return;
        if (!data || data.ok === false) {
          if (trig.mode !== 'slash') acItems = [];
          acActiveIdx = 0;
          renderComposerAcMenu(false);
          return;
        }
        acItems = Array.isArray(data.items) ? data.items : [];
        acActiveIdx = 0;
        renderComposerAcMenu(false);
      } catch (err) {
        if (err && err.name === 'AbortError') return;
        if (seq === acFetchSeq && acOpen) {
          if (trig.mode !== 'slash') acItems = [];
          acActiveIdx = 0;
          renderComposerAcMenu(false);
        }
      }
    }

    function updateComposerAutocompleteFromInput() {
      if (!ta) return;
      const trig = detectComposerTrigger(ta.value, ta.selectionStart);
      if (!trig) {
        if (acOpen) closeComposerAcMenu();
        return;
      }
      const modeChanged = !acTrigger || acTrigger.mode !== trig.mode;
      if (modeChanged) acCategory = 'all';
      acTrigger = trig;
      acOpen = true;
      if (trig.mode === 'slash') {
        const ql = trig.query.toLowerCase();
        acItems = CLIENT_BUILTIN_SLASH.filter((c) => !ql || c.label.toLowerCase().includes(ql) || (c.description || '').toLowerCase().includes(ql));
        acActiveIdx = 0;
      } else if (modeChanged) {
        acItems = [];
        acActiveIdx = 0;
      } else {
        const ql = trig.query.toLowerCase();
        if (ql && acItems.length) {
          acItems = acItems.filter((it) => (it.label || '').toLowerCase().includes(ql) || (it.description || '').toLowerCase().includes(ql));
          acActiveIdx = 0;
        }
      }
      renderComposerAcMenu(true);
      clearTimeout(acDebounceTimer);
      acDebounceTimer = setTimeout(() => { void fetchComposerCompletionsNow(trig); }, 75);
    }

    $('composer-ac-menu')?.addEventListener('click', (e) => {
      e.stopPropagation();
    });
    $('composer-ac-head')?.addEventListener('pointerdown', (e) => {
      if (e.target?.closest?.('[data-ac-cat]')) e.preventDefault();
    });
    $('composer-ac-head')?.addEventListener('click', (e) => {
      const catBtn = e.target?.closest?.('[data-ac-cat]');
      if (!catBtn || !acTrigger) return;
      e.stopPropagation();
      acCategory = catBtn.getAttribute('data-ac-cat') || 'all';
      acActiveIdx = 0;
      renderComposerAcMenu(true);
      void fetchComposerCompletionsNow(acTrigger);
    });
    $('composer-ac-list')?.addEventListener('pointerdown', (e) => {
      if (e.target?.closest?.('[data-ac-idx]')) e.preventDefault();
    });
    $('composer-ac-list')?.addEventListener('click', (e) => {
      const itemBtn = e.target?.closest?.('[data-ac-idx]');
      if (!itemBtn) return;
      e.stopPropagation();
      const idx = Number(itemBtn.getAttribute('data-ac-idx'));
      if (Number.isInteger(idx)) acceptComposerCompletion(idx);
    });
    document.addEventListener('click', (e) => {
      if (!acOpen) return;
      if (!e.target?.closest?.('.composer-card-wrap')) closeComposerAcMenu();
    });
    ta.addEventListener('keydown', (e) => {
      if (!acOpen) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        closeComposerAcMenu();
        return;
      }
      if (!acItems.length) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        e.stopImmediatePropagation();
        acActiveIdx = (acActiveIdx + 1) % acItems.length;
        renderComposerAcMenu(false);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        e.stopImmediatePropagation();
        acActiveIdx = (acActiveIdx - 1 + acItems.length) % acItems.length;
        renderComposerAcMenu(false);
      } else if ((e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey && !e.metaKey && !e.ctrlKey)) && !e.isComposing && e.keyCode !== 229) {
        e.preventDefault();
        e.stopImmediatePropagation();
        acceptComposerCompletion(acActiveIdx);
      }
    });
    ta.addEventListener('input', () => {
      mainInputEditRev += 1;
      autoGrow();
      updateComposerAutocompleteFromInput();
      if (typeof getLocalRemotePrefs === 'function' && getLocalRemotePrefs().chipsRule === 'empty') {
        syncChipsBarVisibility(latestSnap);
      }
    });
    ta.addEventListener('click', () => { updateComposerAutocompleteFromInput(); });
    ta.addEventListener('focus', () => { setTimeout(syncViewportHeight, 120); });
    ta.addEventListener('blur', () => { setTimeout(syncViewportHeight, 80); });
    ta.addEventListener('paste', (e) => {
      const items = Array.from(e.clipboardData?.items || []);
      const imgFiles = [];
      for (const it of items) {
        if (String(it.type || '').startsWith('image/')) {
          const f = it.getAsFile?.();
          if (f) imgFiles.push(f);
        }
      }
      if (!imgFiles.length) {
        const directFiles = Array.from(e.clipboardData?.files || []).filter((f) => String(f.type || '').startsWith('image/'));
        imgFiles.push(...directFiles);
      }
      if (imgFiles.length) {
        e.preventDefault();
        void uploadImageFiles(imgFiles);
      }
    });
    document.addEventListener('keydown', (e) => {
      const lb = $('media-lightbox');
      if (lb && !lb.hidden) {
        if (e.key === 'Escape') { e.preventDefault?.(); closeMediaLightbox(); return; }
        if (e.key === '+' || e.key === '=') { e.preventDefault?.(); stepLightboxZoom(1); return; }
        if (e.key === '-' || e.key === '_') { e.preventDefault?.(); stepLightboxZoom(-1); return; }
        if (e.key === '0') { e.preventDefault?.(); resetLightboxZoom(); return; }
      }
      if (e.key !== 'Escape') return;
      if ($('remote-settings-backdrop') && !$('remote-settings-backdrop').hidden) { closeRemoteSettingsModal(); return; }
      if (!$('proj-modal-backdrop').hidden) { closeCreateProjectModal(); return; }
      if (!$('sheet-backdrop').hidden) { closeSheet(); return; }
      if ($('btw-backdrop') && !$('btw-backdrop').hidden) { closeBtwPanel(); return; }
      if ($('agents-backdrop') && !$('agents-backdrop').hidden) { closeAgentsPanel(); return; }
      if ($('waitq-backdrop') && !$('waitq-backdrop').hidden) { closeWaitqPanel(); return; }
      if (!$('quota-drawer').hidden || ($('context-drawer') && !$('context-drawer').hidden)) {
        openTopDrawer(null);
        return;
      }
      if (!isLeftSidebarDocked() && backdropEl.classList.contains('open')) closeDrawer();
    });

    let btwParentId = '';
    let btwList = [];
    let activeBtwId = '';
    let btwComposeNew = false;
    let btwDetailCache = null;
    let btwFetchSeq = 0;
    let btwPollTimer = 0;
    let btwSending = false;
    let btwSendSeq = 0;
    let btwInputEditRev = 0;
    let btwRenderedKey = '';
    let btwRenderedHtml = '';
    let btwRenderedTabsHtml = '';
    let btwStickBottom = true;
    let btwForceScrollBottom = false;
    let btwPendingRenderAfterSelection = false;
    let btwRenderedMessages = [];

    function hasActiveTextSelectionIn(containerEl) {
      if (!containerEl || typeof window === 'undefined' || typeof window.getSelection !== 'function') return false;
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !String(sel.toString() || '').trim()) return false;
      const anchor = sel.anchorNode || null;
      const focus = sel.focusNode || null;
      return Boolean(
        (anchor && containerEl.contains?.(anchor)) ||
        (focus && containerEl.contains?.(focus))
      );
    }

    function attachBtwCodeCopyButtons(containerEl) {
      if (!containerEl || typeof containerEl.querySelectorAll !== 'function') return;
      containerEl.querySelectorAll('.md-body pre').forEach((pre) => {
        if (pre.querySelector('.code-copy-bar')) return;
        const codeEl = pre.querySelector('code');
        if (!String(codeEl?.textContent || '').trim()) return;
        const codeBar = document.createElement('div');
        codeBar.className = 'code-copy-bar';
        const codeBtn = document.createElement('button');
        codeBtn.type = 'button';
        codeBtn.className = 'code-copy-btn';
        codeBtn.setAttribute('aria-label', '复制代码');
        codeBtn.innerHTML = COPY_ICON_SVG + '<span>复制代码</span>';
        codeBar.appendChild(codeBtn);
        const firstRef = pre.firstChild || (pre.childNodes && pre.childNodes[0]) || null;
        pre.insertBefore(codeBar, firstRef);
      });
    }

    function clearBtwPollTimer() {
      if (btwPollTimer) {
        clearTimeout(btwPollTimer);
        btwPollTimer = 0;
      }
    }

    function scheduleBtwPoll() {
      clearBtwPollTimer();
      if (!btwPanelOpen || btwComposeNew || !activeBtwId) return;
      const activeItem = btwList.find((x) => x && x.id === activeBtwId);
      const isRun = Boolean(btwDetailCache?.busy || activeItem?.status === 'running');
      btwPollTimer = setTimeout(() => {
        if (btwPanelOpen && !btwComposeNew && activeBtwId) {
          void loadBtwMessages(activeBtwId, { quiet: true });
        }
      }, isRun ? 1200 : 3500);
    }

    function pickPriorityBtwId(list) {
      const arr = Array.isArray(list) ? list : [];
      if (!arr.length) return '';
      const waiting = arr.find((x) => x && x.status === 'waiting');
      if (waiting?.id) return waiting.id;
      const running = arr.find((x) => x && x.status === 'running');
      if (running?.id) return running.id;
      const err = arr.find((x) => x && x.status === 'error' && x.unread !== false);
      if (err?.id) return err.id;
      const unread = arr.find((x) => x && x.status === 'idle' && x.unread === true);
      if (unread?.id) return unread.id;
      return arr[0]?.id || '';
    }

    function updateBtwTopbarButton() {
      const btn = $('btn-btw-panel');
      const cntEl = $('btw-top-count');
      if (!btn) return;
      const curSid = String(selectedConversationId || latestSnap?.sessionId || '').trim();
      const canShow = Boolean(curSid && curSid !== '__new__' && !latestSnap?.isNewConversation);
      btn.hidden = !canShow;
      if (!canShow) return;
      const count = Array.isArray(btwList) ? btwList.length : 0;
      const hasWaiting = Array.isArray(btwList) && btwList.some((x) => x && x.status === 'waiting');
      const hasRun = Array.isArray(btwList) && btwList.some((x) => x && x.status === 'running');
      const hasErr = Array.isArray(btwList) && btwList.some((x) => x && x.status === 'error' && x.unread !== false);
      const hasUnread = Array.isArray(btwList) && btwList.some((x) => x && x.status === 'idle' && x.unread === true);
      btn.classList.toggle('active', btwPanelOpen);
      btn.classList.toggle('has-waiting', hasWaiting);
      btn.classList.toggle('is-running', hasRun || hasWaiting);
      btn.classList.toggle('has-error', !hasWaiting && !hasRun && hasErr);
      btn.classList.toggle('has-unread', !hasWaiting && !hasRun && !hasErr && hasUnread);
      if (cntEl) {
        cntEl.textContent = String(count);
        cntEl.hidden = count <= 0;
      }
    }

    function syncBtwSendButtonUi() {
      const sendBtn = $('btw-send-btn');
      const inp = $('btw-input');
      if (!sendBtn) return;
      const hasTxt = Boolean(inp && inp.value.trim());
      const activeRun = Boolean(!btwComposeNew && activeBtwId && (btwDetailCache?.busy || btwList.find((x) => x.id === activeBtwId)?.status === 'running'));
      if (btwSending) {
        sendBtn.disabled = true;
        sendBtn.className = 'send-circle pending';
        sendBtn.innerHTML = '<span class="mini-spin"></span>';
      } else if (hasTxt) {
        sendBtn.disabled = false;
        sendBtn.className = 'send-circle ready';
        sendBtn.innerHTML = SEND_ARROW_SVG;
        sendBtn.setAttribute('aria-label', btwComposeNew ? '发起副问题' : '发送追问');
      } else if (activeRun) {
        sendBtn.disabled = false;
        sendBtn.className = 'send-circle stop';
        sendBtn.innerHTML = STOP_SQUARE_SVG;
        sendBtn.setAttribute('aria-label', '停止副问题生成');
      } else {
        sendBtn.disabled = true;
        sendBtn.className = 'send-circle';
        sendBtn.innerHTML = SEND_ARROW_SVG;
      }
    }

    function renderBtwPanel(renderOpts) {
      const tabsEl = $('btw-tabs');
      const metaEl = $('btw-active-meta');
      const titleEl = $('btw-meta-title');
      const statusEl = $('btw-meta-status');
      const msgsEl = $('btw-messages');
      if (!msgsEl) return;

      if (tabsEl) {
        if (btwList.length > 0) {
          tabsEl.hidden = false;
          const nextTabsHtml = btwList.map((sq) => {
            const isAct = Boolean(!btwComposeNew && sq.id === activeBtwId);
            const isWait = sq.status === 'waiting';
            const isRun = sq.status === 'running';
            const isErr = sq.status === 'error' && sq.unread !== false;
            const isUnread = sq.status === 'idle' && sq.unread === true;
            const showDot = Boolean(isWait || isRun || isErr || isUnread);
            const dotCls = isWait ? ' is-waiting' : (isRun ? ' is-running' : (isErr ? ' is-error' : (isUnread ? ' is-unread' : '')));
            return '<button class="btw-tab' + (isAct ? ' active' : '') + '" data-btw-id="' + esc(sq.id) + '" type="button" role="tab" aria-selected="' + (isAct ? 'true' : 'false') + '" title="' + esc(sq.title || '副问题') + '">' +
              (showDot ? ('<span class="btw-tab-dot' + dotCls + '"></span>') : '') +
              '<span class="btw-tab-t">' + esc(sq.title || '副问题') + '</span>' +
            '</button>';
          }).join('');
          if (nextTabsHtml !== btwRenderedTabsHtml) {
            btwRenderedTabsHtml = nextTabsHtml;
            tabsEl.innerHTML = nextTabsHtml;
          }
        } else {
          tabsEl.hidden = true;
          if (btwRenderedTabsHtml !== '') {
            btwRenderedTabsHtml = '';
            tabsEl.innerHTML = '';
          }
        }
      }

      const activeItem = (!btwComposeNew && activeBtwId) ? btwList.find((x) => x.id === activeBtwId) : null;
      if (metaEl) {
        metaEl.hidden = Boolean(btwComposeNew || !activeItem);
      }
      if (activeItem && titleEl && statusEl) {
        titleEl.textContent = btwDetailCache?.title || activeItem.title || '副问题';
        statusEl.textContent = btwDetailCache?.statusLabel || activeItem.statusLabel || '空闲';
      }

      let nextKey = '';
      let nextHtml = '';
      let nextMsgs = [];

      if (btwComposeNew || !activeBtwId) {
        nextKey = 'compose';
        nextHtml = renderPanelStateHtml({
          icon: EMPTY_CHAT_ICON_SVG,
          compact: true,
          title: '发起副问题 (BTW)',
          desc: '基于当前对话上下文独立提问与查阅，不打断主对话流程。也可在主输入框直接发送 /btw 问题。'
        });
      } else {
        const detail = (btwDetailCache && btwDetailCache.id === activeBtwId) ? btwDetailCache : null;
        if (!detail) {
          nextKey = 'loading:' + activeBtwId;
          nextHtml = renderSkeletonRowsHtml(4);
        } else {
          const list = Array.isArray(detail.messages) ? detail.messages : [];
          if (!list.length) {
            nextKey = 'empty:' + activeBtwId + ':' + (detail.busy ? '1' : '0');
            nextHtml = renderPanelStateHtml({
              icon: EMPTY_CHAT_ICON_SVG,
              compact: true,
              title: detail.busy ? '正在生成副问题回复…' : '暂无副问题消息',
              desc: detail.busy ? '请稍候，回复生成后将自动显示' : '在下方继续输入追问内容'
            });
          } else {
            nextKey = 'msgs:' + activeBtwId;
            nextMsgs = list;
            nextHtml = list.map((m, idx) => {
              const role = String(m?.role || '');
              if (role === 'system-notice') {
                return '<div class="compact-done-pill">' + esc(m?.text || '✓ 上下文已完成压缩') + '</div>';
              }
              if (role === 'user') {
                return '<div class="msg-user-group"><div class="msg user" data-btw-msg-idx="' + idx + '"><div class="bubble">' + esc(m?.text || '') + '</div></div><div class="msg-actions is-user"><button type="button" class="msg-copy-btn" data-btw-copy-idx="' + idx + '" aria-label="复制消息">' + COPY_ICON_SVG + '<span>复制</span></button></div></div>';
              }
              const bodyHtml = m?.html || (typeof renderMarkdownSafe === 'function' ? renderMarkdownSafe(m?.text || '') : esc(m?.text || ''));
              return '<div class="msg assistant" data-btw-msg-idx="' + idx + '"><div class="md-body">' + bodyHtml + '</div><div class="msg-actions"><button type="button" class="msg-copy-btn" data-btw-copy-idx="' + idx + '" aria-label="复制回复">' + COPY_ICON_SVG + '<span>复制</span></button></div></div>';
            }).join('');
          }
        }
      }

      const wantForceScroll = Boolean(renderOpts?.forceScrollBottom || btwForceScrollBottom);
      if (nextKey === btwRenderedKey && nextHtml === btwRenderedHtml) {
        if (wantForceScroll && nextKey.startsWith('msgs:')) {
          msgsEl.scrollTop = msgsEl.scrollHeight;
          btwStickBottom = true;
        }
        btwForceScrollBottom = false;
        syncBtwSendButtonUi();
        return;
      }

      if (!renderOpts?.bypassSelectionGuard && nextKey === btwRenderedKey && hasActiveTextSelectionIn(msgsEl)) {
        btwPendingRenderAfterSelection = true;
        syncBtwSendButtonUi();
        return;
      }

      const prevKey = btwRenderedKey;
      const prevScrollTop = Number(msgsEl.scrollTop) || 0;
      const wasAtBottom = (msgsEl.scrollHeight - prevScrollTop - msgsEl.clientHeight) <= 48;

      btwRenderedKey = nextKey;
      btwRenderedHtml = nextHtml;
      btwRenderedMessages = nextMsgs;
      btwPendingRenderAfterSelection = false;
      msgsEl.innerHTML = nextHtml;
      if (nextKey.startsWith('msgs:')) {
        attachBtwCodeCopyButtons(msgsEl);
        if (wantForceScroll || nextKey !== prevKey) {
          msgsEl.scrollTop = msgsEl.scrollHeight;
          btwStickBottom = true;
        } else if (btwStickBottom || wasAtBottom) {
          msgsEl.scrollTop = msgsEl.scrollHeight;
          btwStickBottom = true;
        } else {
          msgsEl.scrollTop = Math.min(prevScrollTop, Math.max(0, msgsEl.scrollHeight - msgsEl.clientHeight));
        }
      }
      btwForceScrollBottom = false;
      syncBtwSendButtonUi();
    }

    async function loadBtwMessages(sqId, opts) {
      const targetSqId = String(sqId || activeBtwId || '').trim();
      const targetParent = btwParentId;
      if (!targetSqId || !targetParent) return null;
      const mySeq = ++btwFetchSeq;
      if (!opts?.quiet && (!btwDetailCache || btwDetailCache.id !== targetSqId)) {
        renderBtwPanel();
      }
      try {
        const activeItem = btwList.find((x) => x.id === targetSqId);
        const qs = 'parentId=' + encodeURIComponent(targetParent) + (activeItem?.title ? ('&title=' + encodeURIComponent(activeItem.title)) : '');
        const res = await fetchWithTimeout((apiBase || '') + '/api/side-questions/' + encodeURIComponent(targetSqId) + '/messages?' + qs, {
          headers: authHeaders(),
          cache: 'no-store'
        }, 6000);
        if (res.status === 401) { location.reload(); return null; }
        const data = await res.json().catch(() => null);
        if (mySeq !== btwFetchSeq || targetParent !== btwParentId || targetSqId !== activeBtwId || btwComposeNew) return null;
        if (data?.ok) {
          btwDetailCache = data;
          const idx = btwList.findIndex((x) => x.id === targetSqId);
          const isReadDone = (data.status === 'idle' || data.status === 'error');
          if (idx >= 0) {
            btwList[idx] = {
              ...btwList[idx],
              title: data.title || btwList[idx].title,
              status: data.status,
              statusLabel: data.statusLabel,
              ...(isReadDone ? { unread: false } : {})
            };
          }
          if (isReadDone && latestSnap && Array.isArray(latestSnap.conversations)) {
            const pConv = latestSnap.conversations.find((c) => c && c.id === targetParent);
            if (pConv) {
              const hasW = btwList.some((x) => x && x.status === 'waiting');
              const hasR = btwList.some((x) => x && x.status === 'running');
              const hasE = btwList.some((x) => x && x.status === 'error' && x.unread !== false);
              const unreadList = btwList.filter((x) => x && x.status === 'idle' && x.unread === true);
              pConv.hasWaitingSideQuestion = hasW;
              pConv.hasRunningSideQuestion = hasR || hasW;
              pConv.hasErrorSideQuestion = hasE;
              pConv.hasUnreadSideQuestion = unreadList.length > 0;
              pConv.sideQuestionUnreadCount = unreadList.length;
              pConv.sideQuestionAttentionState = hasW ? 'waiting' : (hasR ? 'running' : (hasE ? 'error' : (unreadList.length > 0 ? 'unread' : '')));
              if (typeof renderConversationList === 'function') {
                renderConversationList(latestSnap, { skipNotifications: true });
              }
            }
          }
          updateBtwTopbarButton();
          renderBtwPanel();
        } else if (!opts?.quiet && data?.error) {
          showToast(humanizeRemoteError(data.error, '读取副问题消息失败', { context: 'conversation' }));
        }
        return data;
      } catch (err) {
        if (!opts?.quiet && mySeq === btwFetchSeq && targetParent === btwParentId) {
          showToast(humanizeRemoteError(err?.message, '读取副问题消息失败', { context: 'conversation' }));
        }
        return null;
      } finally {
        if (mySeq === btwFetchSeq && targetParent === btwParentId && targetSqId === activeBtwId) {
          scheduleBtwPoll();
        }
      }
    }

    function openBtwPanel(opts) {
      const curSid = String(selectedConversationId || latestSnap?.sessionId || '').trim();
      if (!curSid || curSid === '__new__' || latestSnap?.isNewConversation) {
        showToast('请先打开一条具体对话再使用 BTW 副问题');
        return false;
      }
      if ($('file-viewer-backdrop') && !$('file-viewer-backdrop').hidden && typeof closeFileViewerModal === 'function') {
        closeFileViewerModal();
      }
      if ($('agents-backdrop') && !$('agents-backdrop').hidden && typeof closeAgentsPanel === 'function') {
        closeAgentsPanel();
      }
      if ($('waitq-backdrop') && !$('waitq-backdrop').hidden && typeof closeWaitqPanel === 'function') {
        closeWaitqPanel();
      }
      if (btwParentId !== curSid) {
        btwFetchSeq += 1;
        btwSendSeq += 1;
        btwSending = false;
      } else if (opts?.composeNew && !btwComposeNew) {
        btwFetchSeq += 1;
      }
      btwParentId = curSid;
      btwPanelOpen = true;
      const bd = $('btw-backdrop');
      if (bd) bd.hidden = false;
      syncSidebarDockLayout();
      if (opts?.composeNew) {
        btwComposeNew = true;
        activeBtwId = '';
        btwDetailCache = null;
      } else if (opts?.sideQuestionId && btwList.some((x) => x && x.id === opts.sideQuestionId)) {
        btwComposeNew = false;
        activeBtwId = opts.sideQuestionId;
      } else if (opts?.sideQuestionId && !btwList.length) {
        btwComposeNew = false;
        activeBtwId = opts.sideQuestionId;
        btwDetailCache = null;
      } else if (!btwList.length) {
        btwComposeNew = true;
        activeBtwId = '';
        btwDetailCache = null;
      } else {
        btwComposeNew = false;
        if (!activeBtwId || !btwList.some((x) => x.id === activeBtwId)) {
          activeBtwId = pickPriorityBtwId(btwList);
        }
      }
      updateBtwTopbarButton();
      btwStickBottom = true;
      btwForceScrollBottom = true;
      btwPendingRenderAfterSelection = false;
      renderBtwPanel({ forceScrollBottom: true, bypassSelectionGuard: true });
      if (!btwComposeNew && activeBtwId) {
        void loadBtwMessages(activeBtwId);
      } else if (isDesktopLayout()) {
        setTimeout(() => {
          const inp = $('btw-input');
          if (!inp || !btwPanelOpen || !btwComposeNew) return;
          try { inp.focus({ preventScroll: true }); } catch { try { inp.focus(); } catch {} }
        }, 30);
      }
      return true;
    }

    function closeBtwPanel() {
      btwPanelOpen = false;
      btwPendingRenderAfterSelection = false;
      clearBtwPollTimer();
      const bd = $('btw-backdrop');
      if (bd) bd.hidden = true;
      updateBtwTopbarButton();
      syncSidebarDockLayout();
    }

    function syncBtwStateFromSnapshot(snap) {
      const nextParent = (snap && !snap.isNewConversation && snap.sessionId && snap.sessionId !== '__new__')
        ? String(snap.sessionId)
        : '';
      const parentChanged = nextParent !== btwParentId;
      let needLoadActive = false;
      let stateSwitched = parentChanged;
      if (parentChanged) {
        btwParentId = nextParent;
        btwFetchSeq += 1;
        btwSendSeq += 1;
        btwSending = false;
        clearBtwPollTimer();
        btwDetailCache = null;
        btwList = Array.isArray(snap?.sideQuestions) ? snap.sideQuestions.slice() : [];
        activeBtwId = pickPriorityBtwId(btwList);
        btwComposeNew = !activeBtwId;
        if (!nextParent && btwPanelOpen) closeBtwPanel();
        else if (btwPanelOpen && !btwComposeNew && activeBtwId) needLoadActive = true;
      } else if (nextParent && Array.isArray(snap?.sideQuestions)) {
        btwList = snap.sideQuestions.slice();
        if (!btwComposeNew && activeBtwId && !btwList.some((x) => x.id === activeBtwId)) {
          activeBtwId = pickPriorityBtwId(btwList);
          btwComposeNew = !activeBtwId;
          btwDetailCache = null;
          btwFetchSeq += 1;
          btwSendSeq += 1;
          btwSending = false;
          stateSwitched = true;
          if (btwPanelOpen && !btwComposeNew && activeBtwId) needLoadActive = true;
        }
      }
      if (nextParent && typeof pendingOpenBtwTarget === 'object' && pendingOpenBtwTarget && pendingOpenBtwTarget.parentId === nextParent) {
        const targetSqId = pendingOpenBtwTarget.sqId || '';
        pendingOpenBtwTarget = null;
        openBtwPanel({ sideQuestionId: targetSqId });
        return;
      }
      updateBtwTopbarButton();
      if (stateSwitched) {
        btwStickBottom = true;
        btwForceScrollBottom = true;
        btwPendingRenderAfterSelection = false;
      }
      if (btwPanelOpen) {
        renderBtwPanel(stateSwitched ? { forceScrollBottom: true, bypassSelectionGuard: true } : undefined);
        if (stateSwitched) syncBtwSendButtonUi();
        if (needLoadActive) void loadBtwMessages(activeBtwId);
      }
    }

    async function sendBtwPrompt(explicitText) {
      const curSid = String(btwParentId || selectedConversationId || latestSnap?.sessionId || '').trim();
      if (!curSid || curSid === '__new__') {
        showToast('请先进入具体对话后再发起副问题');
        return false;
      }
      if (btwSending) return false;
      const inp = $('btw-input');
      const text = String(explicitText !== undefined ? explicitText : (inp?.value || '')).trim();
      const origBtwInputVal = String(inp?.value || '');
      const origBtwInputRev = btwInputEditRev;
      const isCreate = Boolean(explicitText !== undefined || btwComposeNew || !activeBtwId);
      const reqParentId = curSid;
      const reqSqId = isCreate ? '' : activeBtwId;
      if (!text) {
        if (!isCreate && reqSqId && (btwDetailCache?.busy || btwList.find((x) => x.id === reqSqId)?.status === 'running')) {
          const myStopSeq = ++btwSendSeq;
          btwSending = true;
          syncBtwSendButtonUi();
          try {
            await postConversationApi('/api/side-questions/' + encodeURIComponent(reqSqId) + '/stop', { parentId: reqParentId });
            if (myStopSeq !== btwSendSeq || btwParentId !== reqParentId || activeBtwId !== reqSqId || btwComposeNew) return false;
            showToast('已请求停止副问题生成');
            void loadBtwMessages(reqSqId, { quiet: true });
            return true;
          } catch (err) {
            if (myStopSeq === btwSendSeq && btwParentId === reqParentId && activeBtwId === reqSqId) {
              showToast(humanizeRemoteError(err?.message, '停止副问题失败', { context: 'conversation' }));
            }
          } finally {
            if (myStopSeq === btwSendSeq) {
              btwSending = false;
              syncBtwSendButtonUi();
            }
          }
        }
        return false;
      }
      const mySendSeq = ++btwSendSeq;
      btwSending = true;
      syncBtwSendButtonUi();
      try {
        if (isCreate) {
          const data = await postConversationApi('/api/side-questions', { parentId: reqParentId, text }, 10000);
          if (!data) return false;
          if (mySendSeq !== btwSendSeq || btwParentId !== reqParentId) return false;
          minAcceptableReqStartEpoch = Math.max(minAcceptableReqStartEpoch, ++clientSyncEpoch);
          btwFetchSeq += 1;
          if (explicitText === undefined && inp && btwInputEditRev === origBtwInputRev && inp.value === origBtwInputVal) {
            inp.value = '';
          }
          const created = { id: data.id, parentId: reqParentId, title: data.title || text.slice(0, 48), status: 'running', statusLabel: '运行中', updatedAt: Date.now() };
          btwList = [created, ...btwList.filter((x) => x.id !== data.id)];
          activeBtwId = data.id;
          btwComposeNew = false;
          btwDetailCache = null;
          btwStickBottom = true;
          btwForceScrollBottom = true;
          btwPendingRenderAfterSelection = false;
          updateBtwTopbarButton();
          renderBtwPanel({ forceScrollBottom: true, bypassSelectionGuard: true });
          void loadBtwMessages(data.id);
          return true;
        }
        const data = await postConversationApi('/api/side-questions/' + encodeURIComponent(reqSqId) + '/send', { parentId: reqParentId, text }, 10000);
        if (!data) return false;
        if (mySendSeq !== btwSendSeq || btwParentId !== reqParentId || activeBtwId !== reqSqId || btwComposeNew) return false;
        minAcceptableReqStartEpoch = Math.max(minAcceptableReqStartEpoch, ++clientSyncEpoch);
        btwFetchSeq += 1;
        if (inp && btwInputEditRev === origBtwInputRev && inp.value === origBtwInputVal) {
          inp.value = '';
        }
        if (btwDetailCache && btwDetailCache.id === reqSqId) {
          btwDetailCache.busy = true;
          btwDetailCache.status = 'running';
          btwDetailCache.statusLabel = '运行中';
          btwDetailCache.messages = [...(btwDetailCache.messages || []), { role: 'user', text }];
        }
        btwStickBottom = true;
        btwForceScrollBottom = true;
        btwPendingRenderAfterSelection = false;
        renderBtwPanel({ forceScrollBottom: true, bypassSelectionGuard: true });
        void loadBtwMessages(reqSqId, { quiet: true });
        return true;
      } catch (err) {
        if (btwParentId === reqParentId && mySendSeq === btwSendSeq) {
          showToast(humanizeRemoteError(err?.message, '发送副问题失败，请重试', { context: 'conversation' }));
        }
        return false;
      } finally {
        if (mySendSeq === btwSendSeq) {
          btwSending = false;
          syncBtwSendButtonUi();
        }
      }
    }

    function openDeleteBtwConfirmDialog(sq) {
      if (!sq || !sq.id) return;
      const delParentId = String(btwParentId || selectedConversationId || latestSnap?.sessionId || '').trim();
      const delSeq = btwSendSeq;
      const opened = openConvDialogBackdrop('dialog');
      if (!opened) return;
      const bd = opened.bd;
      const dialogToken = opened.token;
      bd.classList.remove('is-sheet-bottom');
      bd.innerHTML =
        '<div class="conv-dialog-card is-danger" role="dialog" aria-modal="true" aria-label="删除副问题确认">' +
          '<div class="conv-dialog-head">' +
            '<div class="conv-dialog-title-row"><span class="conv-dialog-icon">' + CONV_WARN_SVG + '</span><h2 class="conv-dialog-title">删除此副问题？</h2></div>' +
            '<button class="conv-dialog-close" data-conv-dialog-close="1" type="button" aria-label="关闭">✕</button>' +
          '</div>' +
          '<div class="conv-dialog-target"><div class="conv-dialog-target-title">' + esc(sq.title || '副问题') + '</div></div>' +
          '<p class="conv-dialog-desc">将从当前对话移除并删除该副问题轨迹，不影响主对话记录。</p>' +
          '<div class="conv-dialog-actions">' +
            '<button id="btw-del-cancel" class="conv-btn-ghost" data-conv-dialog-close="1" type="button">取消</button>' +
            '<button id="btw-del-confirm" class="conv-btn-danger" type="button">确认删除</button>' +
          '</div>' +
        '</div>';
      bd.hidden = false;
      $('btw-del-confirm')?.addEventListener('click', async () => {
        if (bd.dataset.dialogToken !== dialogToken || btwParentId !== delParentId || btwSendSeq !== delSeq) return;
        const delBtn = $('btw-del-confirm');
        if (delBtn) delBtn.disabled = true;
        try {
          await postConversationApi('/api/side-questions/' + encodeURIComponent(sq.id) + '/delete', {
            parentId: delParentId,
            confirm: true
          }, 8000);
          if (btwParentId !== delParentId || btwSendSeq !== delSeq) return;
          minAcceptableReqStartEpoch = Math.max(minAcceptableReqStartEpoch, ++clientSyncEpoch);
          btwFetchSeq += 1;
          closeConvDialog(dialogToken);
          btwList = btwList.filter((x) => x.id !== sq.id);
          if (activeBtwId === sq.id) {
            activeBtwId = btwList.length ? btwList[0].id : '';
            btwComposeNew = !activeBtwId;
            btwDetailCache = null;
          }
          updateBtwTopbarButton();
          renderBtwPanel();
          if (!btwComposeNew && activeBtwId) void loadBtwMessages(activeBtwId);
          showToast('已删除副问题');
        } catch (err) {
          if (btwParentId === delParentId && btwSendSeq === delSeq) {
            if (err?.data?.deleted === true) {
              minAcceptableReqStartEpoch = Math.max(minAcceptableReqStartEpoch, ++clientSyncEpoch);
              btwFetchSeq += 1;
              closeConvDialog(dialogToken);
              btwList = btwList.filter((x) => x.id !== sq.id);
              if (activeBtwId === sq.id) {
                activeBtwId = btwList.length ? btwList[0].id : '';
                btwComposeNew = !activeBtwId;
                btwDetailCache = null;
              }
              updateBtwTopbarButton();
              renderBtwPanel();
              if (!btwComposeNew && activeBtwId) void loadBtwMessages(activeBtwId);
              showToast('已从列表清理（远端记录已删除）');
              return;
            }
            if (delBtn && bd.dataset.dialogToken === dialogToken) delBtn.disabled = false;
            showToast(humanizeRemoteError(err?.message, '删除副问题失败，请重试', { context: 'conversation' }));
          }
        }
      });
    }

    $('btn-btw-panel')?.addEventListener('click', () => {
      if (btwPanelOpen) closeBtwPanel();
      else openBtwPanel();
    });
    $('btw-close-btn')?.addEventListener('click', () => { closeBtwPanel(); });
    $('btw-dock-btn')?.addEventListener('click', (e) => { e?.stopPropagation?.(); toggleRightSidebarDock(); });
    $('btw-backdrop')?.addEventListener('click', (e) => {
      if (!isRightSidebarDocked() && e.target === $('btw-backdrop')) closeBtwPanel();
    });
    $('btw-new-btn')?.addEventListener('click', () => { openBtwPanel({ composeNew: true }); });
    $('btw-refresh-btn')?.addEventListener('click', () => { if (activeBtwId) void loadBtwMessages(activeBtwId); });
    $('btw-delete-btn')?.addEventListener('click', () => {
      const sq = btwList.find((x) => x.id === activeBtwId);
      if (sq) openDeleteBtwConfirmDialog(sq);
    });
    $('btw-tabs')?.addEventListener('click', (e) => {
      const tabBtn = e.target?.closest?.('[data-btw-id]');
      if (!tabBtn) return;
      const nextId = tabBtn.getAttribute('data-btw-id') || '';
      if (!nextId) return;
      if (nextId !== activeBtwId || btwComposeNew) {
        btwFetchSeq += 1;
        btwSendSeq += 1;
        btwSending = false;
      }
      btwComposeNew = false;
      activeBtwId = nextId;
      btwDetailCache = null;
      btwStickBottom = true;
      btwForceScrollBottom = true;
      btwPendingRenderAfterSelection = false;
      renderBtwPanel({ forceScrollBottom: true, bypassSelectionGuard: true });
      void loadBtwMessages(nextId);
    });
    $('btw-messages')?.addEventListener('scroll', () => {
      const el = $('btw-messages');
      if (!el) return;
      btwStickBottom = (el.scrollHeight - el.scrollTop - el.clientHeight) <= 48;
    }, { passive: true });
    $('btw-messages')?.addEventListener('click', (e) => {
      const codeCopyBtn = e.target?.closest?.('.code-copy-btn');
      if (codeCopyBtn) {
        e.preventDefault();
        e.stopPropagation();
        const codeTxt = String(codeCopyBtn.closest?.('pre')?.querySelector?.('code')?.textContent || '');
        void copyTextToClipboard(codeTxt).then((ok) => {
          flashCopyButtonState(codeCopyBtn, ok, '复制代码');
        });
        return;
      }
      const msgCopyBtn = e.target?.closest?.('.msg-copy-btn');
      if (msgCopyBtn) {
        e.preventDefault();
        e.stopPropagation();
        const rawIdx = parseNonNegativeInt(msgCopyBtn.dataset?.btwCopyIdx ?? msgCopyBtn.getAttribute?.('data-btw-copy-idx'));
        const msgObj = rawIdx !== null ? (btwRenderedMessages[rawIdx] || null) : null;
        let copyTxt = msgObj ? resolveCopyableMessageText(msgObj) : '';
        if (!copyTxt) {
          const msgNode = msgCopyBtn.closest?.('.msg.assistant') || msgCopyBtn.closest?.('.msg-user-group')?.querySelector?.('.msg.user') || null;
          const bodyNode = msgNode?.querySelector?.('.md-body') || msgNode;
          if (bodyNode && typeof bodyNode.cloneNode === 'function') {
            const cloned = bodyNode.cloneNode(true);
            cloned.querySelectorAll?.('.code-copy-bar, .msg-actions').forEach((el) => el.remove());
            copyTxt = String(cloned.textContent || '').trim();
          } else {
            copyTxt = String(bodyNode?.textContent || '').trim();
          }
        }
        void copyTextToClipboard(copyTxt).then((ok) => {
          flashCopyButtonState(msgCopyBtn, ok, '复制');
        });
      }
    });
    document.addEventListener('selectionchange', () => {
      if (!btwPendingRenderAfterSelection || !btwPanelOpen) return;
      if (!hasActiveTextSelectionIn($('btw-messages'))) {
        btwPendingRenderAfterSelection = false;
        renderBtwPanel();
      }
    });
    $('btw-input')?.addEventListener('input', () => { btwInputEditRev += 1; syncBtwSendButtonUi(); });
    bindSafeImeEnter($('btw-input'), () => { void sendBtwPrompt(); }, { requireMod: () => getLocalRemotePrefs().sendKeyMode !== 'enter', allowShiftNewline: true });
    $('btw-send-btn')?.addEventListener('click', () => { void sendBtwPrompt(); });

    let agentsParentId = '';
    let agentsTab = 'subagents';
    let agentsSubList = [];
    let agentsTaskList = [];
    let activeSubagentId = '';
    let activeSubagentDetail = null;
    let agentsFetchSeq = 0;
    let agentsSubPollTimer = 0;
    let agentsTickTimer = 0;
    let agentsServerDeltaMs = 0;

    function clearAgentsTimers() {
      if (agentsSubPollTimer) { clearTimeout(agentsSubPollTimer); agentsSubPollTimer = 0; }
      if (agentsTickTimer) { clearInterval(agentsTickTimer); agentsTickTimer = 0; }
    }

    function parseCronFieldValues(fieldStr, minVal, maxVal) {
      const raw = String(fieldStr || '').trim();
      if (!raw) return null;
      const set = new Set();
      const parts = raw.split(',');
      for (const part of parts) {
        const seg = part.trim();
        if (!seg) continue;
        const slashIdx = seg.indexOf('/');
        const base = slashIdx >= 0 ? seg.slice(0, slashIdx) : seg;
        const step = slashIdx >= 0 ? Math.max(1, parseInt(seg.slice(slashIdx + 1), 10) || 1) : 1;
        let lo = minVal;
        let hi = maxVal;
        if (base !== '*') {
          const dashIdx = base.indexOf('-');
          if (dashIdx >= 0) {
            lo = parseInt(base.slice(0, dashIdx), 10);
            hi = parseInt(base.slice(dashIdx + 1), 10);
          } else {
            lo = parseInt(base, 10);
            hi = slashIdx >= 0 ? maxVal : lo;
          }
          if (!Number.isFinite(lo) || !Number.isFinite(hi) || lo < minVal || hi > maxVal || lo > hi) return null;
        }
        for (let v = lo; v <= hi; v += step) set.add(v);
      }
      return set.size ? set : null;
    }

    const cronNextCache = new Map();
    function computeNextCronMs(cronExpr, fromMs) {
      const exprKey = String(cronExpr || '').trim();
      const baseMs = Number(fromMs) || Date.now();
      if (!exprKey) return 0;
      const cached = cronNextCache.get(exprKey);
      if (cached && cached.nextMs > baseMs && (baseMs + 60000) >= cached.fromFloorMs) {
        return cached.nextMs;
      }
      const fields = exprKey.split(/\s+/);
      if (fields.length !== 5) return 0;
      const mins = parseCronFieldValues(fields[0], 0, 59);
      const hrs = parseCronFieldValues(fields[1], 0, 23);
      const doms = parseCronFieldValues(fields[2], 1, 31);
      const mons = parseCronFieldValues(fields[3], 1, 12);
      const dows = parseCronFieldValues(fields[4], 0, 7);
      if (!mins || !hrs || !doms || !mons || !dows) return 0;
      const domWild = fields[2].trim() === '*';
      const dowWild = fields[4].trim() === '*';
      const base = new Date(Math.floor(baseMs / 60000) * 60000 + 60000);
      let nextMs = 0;
      for (let i = 0; i < 60 * 24 * 32; i++) {
        const d = new Date(base.getTime() + i * 60000);
        if (!mons.has(d.getMonth() + 1) || !hrs.has(d.getHours()) || !mins.has(d.getMinutes())) continue;
        const dowVal = d.getDay();
        const dowHit = dows.has(dowVal) || (dowVal === 0 && dows.has(7));
        const domHit = doms.has(d.getDate());
        const dayOk = (domWild && dowWild) ? true : (domWild ? dowHit : (dowWild ? domHit : (domHit || dowHit)));
        if (dayOk) {
          nextMs = d.getTime();
          break;
        }
      }
      if (cronNextCache.size >= 64) cronNextCache.clear();
      cronNextCache.set(exprKey, { fromFloorMs: base.getTime() - 60000, nextMs });
      return nextMs;
    }

    function formatCountdownClock(ms) {
      const totalSec = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
      const h = Math.floor(totalSec / 3600);
      const m = Math.floor((totalSec % 3600) / 60);
      const s = totalSec % 60;
      const pad = (n) => (n < 10 ? '0' + n : String(n));
      return h > 0 ? (h + ':' + pad(m) + ':' + pad(s)) : (pad(m) + ':' + pad(s));
    }

    function updateAgentsTopbarButton() {
      const btn = $('btn-agents-panel');
      const cntEl = $('agents-top-count');
      if (!btn) return;
      const curSid = String(selectedConversationId || latestSnap?.sessionId || '').trim();
      const total = agentsSubList.length + agentsTaskList.length;
      const canShow = Boolean(curSid && curSid !== '__new__' && !latestSnap?.isNewConversation && (total > 0 || agentsPanelOpen));
      btn.hidden = !canShow;
      if (!canShow) return;
      const activeCnt = agentsSubList.filter((x) => x && (x.status === 'running' || x.status === 'waiting')).length
        + agentsTaskList.filter((t) => t && t.status === 'running').length;
      btn.classList.toggle('active', agentsPanelOpen);
      btn.classList.toggle('is-running', activeCnt > 0);
      if (cntEl) {
        cntEl.textContent = String(activeCnt > 0 ? activeCnt : total);
        cntEl.hidden = total <= 0;
      }
    }

    function renderAgentsTaskLiveTick() {
      if (!agentsPanelOpen || agentsTab !== 'tasks' || activeSubagentId) return;
      const body = $('agents-body');
      if (!body) return;
      const nowMs = Date.now() + agentsServerDeltaMs;
      body.querySelectorAll('[data-task-idx]').forEach((card) => {
        const idx = Number(card.getAttribute('data-task-idx'));
        const task = agentsTaskList[idx];
        if (!task) return;
        const clockEl = card.querySelector('.task-countdown-val');
        const fillEl = card.querySelector('.task-progress-fill');
        if (!clockEl) return;
        if (task.status === 'killed') {
          clockEl.textContent = '已终止';
          if (fillEl) fillEl.style.width = '0%';
          return;
        }
        if (task.kind === 'timer' && task.expiresAtMs > 0) {
          const rem = Math.max(0, task.expiresAtMs - nowMs);
          clockEl.textContent = rem > 0 ? ('剩余 ' + formatCountdownClock(rem)) : '即将触发 / 已到期';
          if (fillEl && task.durationSeconds > 0) {
            const pct = Math.max(0, Math.min(100, (rem / (task.durationSeconds * 1000)) * 100));
            fillEl.style.width = pct.toFixed(1) + '%';
          }
        } else if (task.kind === 'cron' && task.cronExpression) {
          const nextMs = computeNextCronMs(task.cronExpression, nowMs);
          clockEl.textContent = nextMs > nowMs ? ('下次 ' + formatCountdownClock(nextMs - nowMs)) : '调度中';
        } else if (task.startedAtMs > 0 && task.status === 'running') {
          const elapsed = Math.max(0, nowMs - task.startedAtMs);
          const rem = task.expiresAtMs > 0 ? Math.max(0, task.expiresAtMs - nowMs) : 0;
          clockEl.textContent = rem > 0
            ? ('已运行 ' + formatCountdownClock(elapsed) + ' · 超时 ' + formatCountdownClock(rem))
            : ('已运行 ' + formatCountdownClock(elapsed));
        } else {
          clockEl.textContent = task.status === 'error' ? '异常' : '已完成';
        }
      });
    }

    function ensureAgentsTickRunning() {
      if (agentsTickTimer) { clearInterval(agentsTickTimer); agentsTickTimer = 0; }
      if (!agentsPanelOpen) return;
      if (agentsTab === 'tasks' && !activeSubagentId && agentsTaskList.some((t) => t && t.status === 'running')) {
        agentsTickTimer = setInterval(renderAgentsTaskLiveTick, 1000);
      }
    }

    function scheduleAgentsSubPoll() {
      if (agentsSubPollTimer) { clearTimeout(agentsSubPollTimer); agentsSubPollTimer = 0; }
      if (!agentsPanelOpen || !activeSubagentId) return;
      const sa = agentsSubList.find((x) => x && x.id === activeSubagentId);
      const isRun = Boolean(activeSubagentDetail?.subagent?.status === 'running' || activeSubagentDetail?.subagent?.status === 'waiting' || sa?.status === 'running' || sa?.status === 'waiting');
      if (!isRun) return;
      agentsSubPollTimer = setTimeout(() => {
        if (agentsPanelOpen && activeSubagentId) {
          void loadSubagentDetail(activeSubagentId, { quiet: true });
        }
      }, 3000);
    }

    function renderAgentsPanel() {
      const subTab = $('agents-tab-subagents');
      const taskTab = $('agents-tab-tasks');
      const subCnt = $('agents-sub-count');
      const taskCnt = $('agents-task-count');
      const detailBar = $('agents-detail-bar');
      const detailTitle = $('agents-detail-title');
      const detailStatus = $('agents-detail-status');
      const body = $('agents-body');
      if (!body) return;
      if (subCnt) subCnt.textContent = '(' + agentsSubList.length + ')';
      if (taskCnt) taskCnt.textContent = '(' + agentsTaskList.length + ')';
      if (subTab) {
        subTab.classList.toggle('active', agentsTab === 'subagents');
        subTab.setAttribute('aria-selected', agentsTab === 'subagents' ? 'true' : 'false');
      }
      if (taskTab) {
        taskTab.classList.toggle('active', agentsTab === 'tasks');
        taskTab.setAttribute('aria-selected', agentsTab === 'tasks' ? 'true' : 'false');
      }

      if (agentsTab === 'subagents' && activeSubagentId) {
        const subMeta = activeSubagentDetail?.subagent || agentsSubList.find((x) => x.id === activeSubagentId) || { id: activeSubagentId };
        if (detailBar) detailBar.hidden = false;
        if (detailTitle) detailTitle.textContent = subMeta.role || subMeta.title || ('子代理 ' + activeSubagentId.slice(0, 8));
        if (detailStatus) detailStatus.textContent = subMeta.statusLabel || (subMeta.status === 'running' ? '运行中' : (subMeta.status === 'waiting' ? '待确认' : '空闲'));
        if (!activeSubagentDetail || activeSubagentDetail.subagent?.id !== activeSubagentId) {
          body.innerHTML = renderSkeletonRowsHtml(4);
          return;
        }
        const msgs = Array.isArray(activeSubagentDetail.messages) ? activeSubagentDetail.messages : [];
        const earlierBtn = activeSubagentDetail.hasEarlier
          ? '<button id="agents-load-earlier" class="load-earlier-btn" type="button">加载更早消息</button>'
          : '';
        if (!msgs.length) {
          body.innerHTML = renderPanelStateHtml({
            icon: EMPTY_CHAT_ICON_SVG,
            compact: true,
            title: '子代理暂无可展示消息',
            desc: subMeta.prompt ? ('任务：' + subMeta.prompt) : '正在同步子代理轨迹输出…'
          });
          return;
        }
        const msgsHtml = msgs.map((m) => {
          if (m.role === 'user') return '<div class="msg user"><div class="bubble">' + esc(m.text || '') + '</div></div>';
          if (m.role === 'system-notice') return '<div class="empty-tip">' + esc(m.text || '') + '</div>';
          const bodyHtml = m.html || (typeof renderMarkdownSafe === 'function' ? renderMarkdownSafe(m.text || '') : esc(m.text || ''));
          return '<div class="msg assistant"><div class="md-body">' + bodyHtml + '</div></div>';
        }).join('');
        body.innerHTML = earlierBtn + '<div class="agent-msg-list">' + msgsHtml + '</div>';
        return;
      }

      if (detailBar) detailBar.hidden = true;
      if (agentsTab === 'subagents') {
        if (!agentsSubList.length) {
          body.innerHTML = renderPanelStateHtml({
            icon: EMPTY_CHAT_ICON_SVG,
            compact: true,
            title: '当前对话暂无子代理',
            desc: '当主对话委派子代理执行并行任务时，可在此查看各自独立对话流。'
          });
          return;
        }
        body.innerHTML = agentsSubList.map((sa) => {
          const isRun = sa.status === 'running' || sa.status === 'waiting';
          const rel = sa.updatedAt ? formatRelTime(sa.updatedAt) : '';
          return '<button type="button" class="agent-card' + (isRun ? ' is-running' : '') + '" data-subagent-id="' + esc(sa.id) + '">' +
            '<div class="agent-card-head">' +
              '<span class="agent-card-title">' + esc(sa.role || sa.title || sa.id) + '</span>' +
              '<span class="c-badge ' + esc(sa.status || 'unknown') + '">' + esc(sa.statusLabel || '空闲') + '</span>' +
            '</div>' +
            (sa.prompt ? '<div class="conv-search-snippet">' + esc(sa.prompt) + '</div>' : '') +
            '<div class="agent-card-meta">' +
              (sa.stepCount > 0 ? '<span>' + sa.stepCount + ' 步</span>' : '') +
              (rel ? '<span>' + esc(rel) + '</span>' : '') +
              '<span>点击查看对话 ›</span>' +
            '</div>' +
          '</button>';
        }).join('');
        return;
      }

      if (!agentsTaskList.length) {
        body.innerHTML = renderPanelStateHtml({
          icon: EMPTY_CHAT_ICON_SVG,
          compact: true,
          title: '当前对话暂无后台任务',
          desc: '定时任务或后台命令运行后，将在此实时显示剩余倒计时。'
        });
        return;
      }
      const kindLabels = { timer: '定时器', cron: '周期任务', daemon: '常驻服务', command: '后台命令' };
      body.innerHTML = agentsTaskList.map((task, idx) => {
        const isRun = task.status === 'running';
        const hasBar = Boolean(task.kind === 'timer' && task.durationSeconds > 0 && task.expiresAtMs > 0);
        return '<div class="task-card' + (isRun ? ' is-running' : '') + '" data-task-idx="' + idx + '">' +
          '<div class="task-card-head">' +
            '<span class="task-card-title">' + esc(task.title || task.taskId || '后台任务') + '</span>' +
            '<span class="task-kind-pill">' + esc(kindLabels[task.kind] || '任务') + '</span>' +
          '</div>' +
          '<div class="task-card-meta">' +
            '<span class="task-countdown-val">--:--</span>' +
            (task.cronExpression ? '<span>执行周期：' + esc(task.cronExpression) + '</span>' : '') +
          '</div>' +
          (hasBar ? '<div class="task-progress-bar"><div class="task-progress-fill" style="width:100%"></div></div>' : '') +
        '</div>';
      }).join('');
      renderAgentsTaskLiveTick();
    }

    async function refreshAgentsPanelData(opts) {
      const parentId = String(agentsParentId || selectedConversationId || latestSnap?.sessionId || '').trim();
      if (!parentId || parentId === '__new__') return;
      const seq = ++agentsFetchSeq;
      try {
        const res = await fetchWithTimeout((apiBase || '') + '/api/subagents?parentId=' + encodeURIComponent(parentId), {
          headers: authHeaders(),
          cache: 'no-store'
        }, 6000);
        if (res.status === 401) { location.reload(); return; }
        const data = await res.json().catch(() => null);
        if (seq !== agentsFetchSeq || parentId !== agentsParentId || !data || data.ok === false) return;
        if (Number(data.serverNowMs) > 0) agentsServerDeltaMs = Number(data.serverNowMs) - Date.now();
        agentsSubList = Array.isArray(data.subagents) ? data.subagents : [];
        agentsTaskList = Array.isArray(data.backgroundTasks) ? data.backgroundTasks : [];
        updateAgentsTopbarButton();
        if (agentsPanelOpen && !activeSubagentId) {
          renderAgentsPanel();
          ensureAgentsTickRunning();
        }
      } catch (err) {
        if (!opts?.quiet) showToast(humanizeRemoteError(err?.message, '刷新子代理状态失败'));
      }
    }

    async function loadSubagentDetail(subId, opts) {
      const parentId = String(agentsParentId || selectedConversationId || latestSnap?.sessionId || '').trim();
      const targetSubId = String(subId || activeSubagentId || '').trim();
      if (!parentId || !targetSubId) return;
      const seq = ++agentsFetchSeq;
      if (!opts?.quiet) renderAgentsPanel();
      try {
        const qs = ['parentId=' + encodeURIComponent(parentId), 'limit=40'];
        if (opts?.before !== undefined) qs.push('before=' + encodeURIComponent(String(opts.before)));
        const res = await fetchWithTimeout((apiBase || '') + '/api/subagents/' + encodeURIComponent(targetSubId) + '/messages?' + qs.join('&'), {
          headers: authHeaders(),
          cache: 'no-store'
        }, 7000);
        if (res.status === 401) { location.reload(); return; }
        const data = await res.json().catch(() => null);
        if (seq !== agentsFetchSeq || parentId !== agentsParentId || targetSubId !== activeSubagentId) return;
        if (!res.ok || !data || data.ok === false) {
          if (!opts?.quiet) showToast(humanizeRemoteError(data?.error, '读取子代理对话失败'));
          return;
        }
        if (opts?.before !== undefined && activeSubagentDetail && activeSubagentDetail.subagent?.id === targetSubId) {
          const prevMsgs = Array.isArray(activeSubagentDetail.messages) ? activeSubagentDetail.messages : [];
          activeSubagentDetail = {
            ...data,
            messages: [...(Array.isArray(data.messages) ? data.messages : []), ...prevMsgs]
          };
        } else {
          activeSubagentDetail = data;
        }
        renderAgentsPanel();
        scheduleAgentsSubPoll();
      } catch (err) {
        if (!opts?.quiet) showToast(humanizeRemoteError(err?.message, '读取子代理对话失败'));
      }
    }

    function openAgentsPanel(preferredTab) {
      const curSid = String(selectedConversationId || latestSnap?.sessionId || '').trim();
      if (!curSid || curSid === '__new__' || latestSnap?.isNewConversation) {
        showToast('请先打开一条具体对话再查看子代理与后台任务');
        return false;
      }
      if ($('file-viewer-backdrop') && !$('file-viewer-backdrop').hidden && typeof closeFileViewerModal === 'function') {
        closeFileViewerModal();
      }
      if (btwPanelOpen && typeof closeBtwPanel === 'function') closeBtwPanel();
      if (waitqPanelOpen && typeof closeWaitqPanel === 'function') closeWaitqPanel();
      agentsParentId = curSid;
      agentsPanelOpen = true;
      const bd = $('agents-backdrop');
      if (bd) bd.hidden = false;
      syncSidebarDockLayout();
      if (preferredTab === 'tasks' || preferredTab === 'subagents') {
        agentsTab = preferredTab;
        activeSubagentId = '';
        activeSubagentDetail = null;
      } else if (!agentsSubList.length && agentsTaskList.length) {
        agentsTab = 'tasks';
      }
      updateAgentsTopbarButton();
      renderAgentsPanel();
      ensureAgentsTickRunning();
      void refreshAgentsPanelData({ quiet: true });
      if (activeSubagentId) {
        void loadSubagentDetail(activeSubagentId, { quiet: true });
      }
      return true;
    }

    $('conv-phase-pill')?.addEventListener('click', () => {
      const phase = String($('conv-phase-pill')?.dataset?.phase || '').trim();
      if (phase === 'background') {
        openAgentsPanel('tasks');
      } else if (phase === 'handoff') {
        openAgentsPanel('subagents');
      } else if (phase === 'post_hook') {
        showToast('对话正文已输出完毕，正在执行收尾检查…');
      }
    });

    function closeAgentsPanel() {
      agentsPanelOpen = false;
      clearAgentsTimers();
      const bd = $('agents-backdrop');
      if (bd) bd.hidden = true;
      updateAgentsTopbarButton();
      syncSidebarDockLayout();
    }

    function syncAgentsStateFromSnapshot(snap) {
      const nextParent = (snap && !snap.isNewConversation && snap.sessionId && snap.sessionId !== '__new__')
        ? String(snap.sessionId)
        : '';
      const parentChanged = nextParent !== agentsParentId;
      if (parentChanged) {
        agentsParentId = nextParent;
        agentsFetchSeq += 1;
        clearAgentsTimers();
        activeSubagentId = '';
        activeSubagentDetail = null;
        agentsSubList = Array.isArray(snap?.subagents) ? snap.subagents.slice() : [];
        agentsTaskList = Array.isArray(snap?.backgroundTasks) ? snap.backgroundTasks.slice() : [];
        if (!nextParent && agentsPanelOpen) closeAgentsPanel();
      } else if (nextParent) {
        if (Array.isArray(snap?.subagents)) agentsSubList = snap.subagents.slice();
        if (Array.isArray(snap?.backgroundTasks)) agentsTaskList = snap.backgroundTasks.slice();
      }
      updateAgentsTopbarButton();
      if (agentsPanelOpen && !activeSubagentId) {
        renderAgentsPanel();
        ensureAgentsTickRunning();
      }
    }

    $('btn-agents-panel')?.addEventListener('click', () => {
      if (agentsPanelOpen) closeAgentsPanel();
      else openAgentsPanel();
    });
    $('agents-close-btn')?.addEventListener('click', () => { closeAgentsPanel(); });
    $('agents-dock-btn')?.addEventListener('click', (e) => { e?.stopPropagation?.(); toggleRightSidebarDock(); });
    $('agents-backdrop')?.addEventListener('click', (e) => {
      if (!isRightSidebarDocked() && e.target === $('agents-backdrop')) closeAgentsPanel();
    });
    $('agents-refresh-btn')?.addEventListener('click', () => {
      if (activeSubagentId) void loadSubagentDetail(activeSubagentId);
      else void refreshAgentsPanelData();
    });
    $('agents-tabs')?.addEventListener('click', (e) => {
      const tb = e.target?.closest?.('[data-agents-tab]');
      if (!tb) return;
      const nextTab = tb.getAttribute('data-agents-tab') || 'subagents';
      if (nextTab === agentsTab && !activeSubagentId) return;
      agentsTab = nextTab;
      activeSubagentId = '';
      activeSubagentDetail = null;
      if (agentsSubPollTimer) { clearTimeout(agentsSubPollTimer); agentsSubPollTimer = 0; }
      renderAgentsPanel();
      ensureAgentsTickRunning();
    });
    $('agents-detail-back')?.addEventListener('click', () => {
      activeSubagentId = '';
      activeSubagentDetail = null;
      if (agentsSubPollTimer) { clearTimeout(agentsSubPollTimer); agentsSubPollTimer = 0; }
      renderAgentsPanel();
      ensureAgentsTickRunning();
    });
    $('agents-body')?.addEventListener('click', (e) => {
      const earlierBtn = e.target?.closest?.('#agents-load-earlier');
      if (earlierBtn && activeSubagentId && activeSubagentDetail) {
        void loadSubagentDetail(activeSubagentId, { before: activeSubagentDetail.startIndex });
        return;
      }
      const card = e.target?.closest?.('[data-subagent-id]');
      if (!card) return;
      const sid = card.getAttribute('data-subagent-id') || '';
      if (!sid) return;
      activeSubagentId = sid;
      activeSubagentDetail = null;
      ensureAgentsTickRunning();
      void loadSubagentDetail(sid);
    });

    let waitqSummaryState = { configured: false, enabled: false, paused: false, waitingCount: 0, items: [] };
    let waitqSummaryHydrated = false;

    function getLatestWaitqSummary() {
      if (waitqSummaryHydrated && waitqSummaryState) return waitqSummaryState;
      return latestSnap?.waitQueueSummary || remoteSettingsServerData?.waitQueueSummary || waitqSummaryState || null;
    }

    function applyLatestWaitqSummary(nextSum, opts = {}) {
      if (!nextSum || typeof nextSum !== 'object') return;
      if (waitqToggleInflight && !opts.fromToggle) return;
      const merged = {
        ...waitqSummaryState,
        ...nextSum,
        configured: Boolean(nextSum.configured),
        enabled: Boolean(nextSum.enabled),
        paused: Boolean(nextSum.paused),
        waitingCount: Math.max(0, Number(nextSum.waitingCount || 0)),
        items: Array.isArray(nextSum.items) ? nextSum.items : (Array.isArray(waitqSummaryState?.items) ? waitqSummaryState.items : []),
        knownProjects: Array.isArray(nextSum.knownProjects) ? nextSum.knownProjects : (Array.isArray(waitqSummaryState?.knownProjects) ? waitqSummaryState.knownProjects : [])
      };
      waitqSummaryState = merged;
      waitqSummaryHydrated = true;
      if (remoteSettingsServerData && typeof remoteSettingsServerData === 'object') {
        remoteSettingsServerData.waitQueueSummary = {
          configured: merged.configured,
          enabled: merged.enabled,
          paused: merged.paused,
          waitingCount: merged.waitingCount
        };
      }
      if (latestSnap && typeof latestSnap === 'object') {
        latestSnap.waitQueueSummary = {
          configured: merged.configured,
          enabled: merged.enabled,
          paused: merged.paused,
          waitingCount: merged.waitingCount
        };
      }
      updateWaitqTopbarButton();
      if (waitqPanelOpen && opts.renderPanel !== false) renderWaitqPanel();
      if (!opts.skipModalSync && typeof syncRemoteSettingsModalUi === 'function') {
        syncRemoteSettingsModalUi();
      }
    }
    let waitqFetchSeq = 0;
    let waitqToggleInflight = false;
    const waitqProjectInputByConv = new Map();
    let waitqBoundConvId = '';

    function normalizeWaitqProjectId(raw) {
      return String(raw || '').trim().toLowerCase().replace(/[^a-z0-9.-]+/g, '-').replace(/^-+|-+$/g, '');
    }

    function resolveWaitqConvRecord(convId, snap) {
      if (!convId) return null;
      const pools = [snap?.conversations, archivedConvsCache];
      for (const arr of pools) {
        if (Array.isArray(arr)) {
          const hit = arr.find((c) => c && c.id === convId);
          if (hit) return hit;
        }
      }
      if (typeof extraConversationsMap !== 'undefined' && extraConversationsMap && typeof extraConversationsMap.get === 'function') {
        return extraConversationsMap.get(convId) || null;
      }
      return null;
    }

    function resolveWaitqWorkspacePathsForConv(convId, snap) {
      const targetId = String(convId || '').trim();
      if (!targetId || targetId === '__new__') return [];
      const out = [];
      const pushPath = (raw) => {
        let s = String(raw || '').trim();
        if (!s) return;
        if (/^file:\/\//i.test(s)) {
          try {
            const u = new URL(s);
            if (u.protocol === 'file:') s = decodeURIComponent(u.pathname || '');
          } catch {}
        }
        s = s.replace(/[\/]+$/, '');
        if (s && !out.includes(s)) out.push(s);
      };
      const projects = Array.isArray(snap?.projects) ? snap.projects : [];
      const convRec = resolveWaitqConvRecord(targetId, snap);
      if (convRec) {
        if (Array.isArray(convRec.workspacePaths)) convRec.workspacePaths.forEach(pushPath);
        if (convRec.repo) pushPath(convRec.repo);
        const rawPid = String(convRec.projectId || '').trim();
        if (rawPid) {
          const matchedProj = projects.find((p) => p && String(p.id || '').trim() === rawPid);
          if (matchedProj) {
            if (Array.isArray(matchedProj.workspacePaths)) matchedProj.workspacePaths.forEach(pushPath);
            if (matchedProj.path) pushPath(matchedProj.path);
            if (matchedProj.workspacePath) pushPath(matchedProj.workspacePath);
          }
        }
      }
      if (snap && String(snap.sessionId || '').trim() === targetId) {
        if (Array.isArray(snap.currentWorkspacePaths)) snap.currentWorkspacePaths.forEach(pushPath);
        if (snap.currentProjectPath) pushPath(snap.currentProjectPath);
      }
      return out;
    }

    function resolveWaitqDefaultProjectForConv(convId, snap) {
      const targetId = String(convId || '').trim();
      if (!targetId || targetId === '__new__') return '';
      const isPlaceholderLabel = (v) => {
        const s = String(v || '').trim();
        return !s || s === '默认项目' || s === '未归属项目' || s === '独立对话' || s === '未命名项目';
      };
      const isSyntheticOrUuidPid = (v) => {
        const s = String(v || '').trim();
        if (!s) return true;
        if (['ungrouped', 'default', 'outside-of-project', 'standalone'].includes(s)) return true;
        if (/^ws:/i.test(s)) return true;
        return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);
      };
      const basenameFromPath = (p) => {
        const clean = String(p || '').trim().replace(/[\/]+$/, '');
        if (!clean) return '';
        const parts = clean.split(/[\/]/);
        return parts[parts.length - 1] || '';
      };

      const knownProjects = Array.isArray(waitqSummaryState?.knownProjects) ? waitqSummaryState.knownProjects : [];
      const wsPaths = resolveWaitqWorkspacePathsForConv(targetId, snap);

      // 1. 工作区路径精确匹配后端已知项目（projects/*.md / locksDir）
      for (const wp of wsPaths) {
        const cleanWp = String(wp || '').trim().replace(/[\/]+$/, '');
        if (!cleanWp) continue;
        const hit = knownProjects.find((kp) => {
          const kpPath = String(kp?.path || '').trim().replace(/[\/]+$/, '');
          return kpPath && (cleanWp === kpPath || cleanWp.startsWith(kpPath + '/'));
        });
        if (hit?.id) return hit.id;
      }

      // 2. 工作区目录 basename 优先于显示项目名（避免显示名与仓库名不一致导致虚名锁错配）
      for (const wp of wsPaths) {
        const normBase = normalizeWaitqProjectId(basenameFromPath(wp));
        if (normBase) {
          const hitByBase = knownProjects.find((kp) => kp && kp.id === normBase);
          return hitByBase ? hitByBase.id : normBase;
        }
      }

      // 3. 回退到显示项目名与已知项目标题/ID映射
      const projects = Array.isArray(snap?.projects) ? snap.projects : [];
      const convRec = resolveWaitqConvRecord(targetId, snap);
      const displayCandidates = [];
      if (convRec) {
        const rawPName = String(convRec.projectName || convRec.project || '').trim();
        if (!isPlaceholderLabel(rawPName)) displayCandidates.push(rawPName);
        const rawPid = String(convRec.projectId || '').trim();
        if (rawPid) {
          const matchedProj = projects.find((p) => p && String(p.id || '').trim() === rawPid);
          if (matchedProj && !isPlaceholderLabel(matchedProj.name)) {
            displayCandidates.push(String(matchedProj.name || '').trim());
          }
        }
      }
      if (snap && String(snap.sessionId || '').trim() === targetId) {
        const snapName = resolveConversationProjectName(snap);
        if (!isPlaceholderLabel(snapName)) displayCandidates.push(snapName);
      }

      for (const cand of displayCandidates) {
        const normCand = normalizeWaitqProjectId(cand);
        if (!normCand) continue;
        const matchedKnown = knownProjects.find((kp) => {
          if (!kp) return false;
          if (kp.id === normCand) return true;
          const t = String(kp.title || '').trim();
          const m = t.match(/^([a-zA-Z0-9][a-zA-Z0-9._-]*)/);
          const leadTok = m ? normalizeWaitqProjectId(m[1]) : '';
          return Boolean(leadTok && leadTok === normCand);
        });
        if (matchedKnown?.id) return matchedKnown.id;
        return normCand;
      }

      const rawPid = String(convRec?.projectId || '').trim();
      if (rawPid && !isSyntheticOrUuidPid(rawPid)) {
        const normPid = normalizeWaitqProjectId(rawPid);
        if (normPid) return normPid;
      }
      return '';
    }

    function renderWaitqKnownProjectsAndHint() {
      const datalist = $('waitq-known-projects');
      const hintEl = $('waitq-input-hint');
      const projInput = $('waitq-project-input');
      const known = Array.isArray(waitqSummaryState?.knownProjects) ? waitqSummaryState.knownProjects : [];
      if (datalist) {
        datalist.innerHTML = known.map((kp) => {
          const id = String(kp?.id || '').trim();
          if (!id) return '';
          const label = kp?.title ? (id + ' · ' + kp.title) : id;
          return '<option value="' + esc(id) + '" label="' + esc(label) + '"></option>';
        }).join('');
      }
      if (!hintEl || !projInput) return;
      const projVal = normalizeWaitqProjectId(projInput.value || '');
      if (!projVal) {
        hintEl.hidden = true;
        hintEl.textContent = '';
        hintEl.className = 'waitq-input-hint';
        return;
      }
      const kp = known.find((x) => x && x.id === projVal) || null;
      const lockObj = waitqSummaryState?.locks?.[projVal] || null;
      const holders = (Array.isArray(kp?.holders) && kp.holders.length) ? kp.holders : (Array.isArray(lockObj?.holders) ? lockObj.holders : []);
      if (holders.length > 0 || kp?.locked) {
        const h = holders[0];
        hintEl.textContent = '当前锁被 ' + (h?.task || h?.agent || '其他任务') + ' 持有 · 入队后将保持等待直到释锁';
        hintEl.className = 'waitq-input-hint is-locked';
        hintEl.hidden = false;
      } else if (kp?.lockExists || lockObj?.lockExists) {
        hintEl.textContent = '已匹配项目锁 ' + projVal + '（当前空闲 · 将自动检测同仓活跃对话）';
        hintEl.className = 'waitq-input-hint';
        hintEl.hidden = false;
      } else if (known.length > 0) {
        hintEl.textContent = '未检测到 ' + projVal + '.lock，请确认是否与真实仓库锁 ID 一致';
        hintEl.className = 'waitq-input-hint is-warn';
        hintEl.hidden = false;
      } else {
        hintEl.hidden = true;
        hintEl.textContent = '';
        hintEl.className = 'waitq-input-hint';
      }
    }

    function syncWaitqProjectInputForCurrentConv(forceRebind, snapOverride) {
      const projInput = $('waitq-project-input');
      if (!projInput) return;
      const snapRef = snapOverride || latestSnap;
      const curSid = String(selectedConversationId || snapRef?.sessionId || '').trim();
      const hasManual = Boolean(curSid && waitqProjectInputByConv.has(curSid));
      if (forceRebind || curSid !== waitqBoundConvId) {
        waitqBoundConvId = curSid;
        projInput.value = hasManual
          ? (waitqProjectInputByConv.get(curSid) || '')
          : resolveWaitqDefaultProjectForConv(curSid, snapRef);
        return;
      }
      if (!hasManual) {
        const guessed = resolveWaitqDefaultProjectForConv(curSid, snapRef);
        if (guessed && projInput.value !== guessed) {
          projInput.value = guessed;
        }
      }
    }

    function formatWaitqRemaining(expiresAt) {
      const expMs = Date.parse(expiresAt || '');
      if (!Number.isFinite(expMs)) return '--';
      const diffSec = Math.max(0, Math.floor((expMs - Date.now()) / 1000));
      if (diffSec <= 0) return '即将过期';
      const h = Math.floor(diffSec / 3600);
      const m = Math.floor((diffSec % 3600) / 60);
      return h > 0 ? (h + 'h ' + m + 'm') : (m + 'm');
    }

    function updateWaitqTopbarButton() {
      const btn = $('btn-waitq-panel');
      const cntEl = $('waitq-top-count');
      if (!btn) return;
      const configured = Boolean(waitqSummaryState?.configured);
      const enabled = Boolean(waitqSummaryState?.enabled);
      const count = Math.max(0, Number(waitqSummaryState?.waitingCount || 0));
      const canShow = Boolean(configured && (count > 0 || enabled || waitqPanelOpen));
      btn.hidden = !canShow;
      if (!canShow) return;
      btn.classList.toggle('active', waitqPanelOpen);
      btn.classList.toggle('has-waiting', count > 0);
      if (cntEl) {
        cntEl.textContent = String(count);
        cntEl.hidden = count <= 0;
      }
    }

    function renderWaitqPanel() {
      const pill = $('waitq-status-pill');
      const toggleBtn = $('waitq-toggle-btn');
      const body = $('waitq-body');
      const footer = $('waitq-footer');
      const projInput = $('waitq-project-input');
      if (!body) return;
      const enabled = Boolean(waitqSummaryState?.enabled);
      const paused = Boolean(waitqSummaryState?.paused);
      if (pill) {
        pill.classList.toggle('is-paused', !enabled || paused);
        pill.textContent = !enabled ? '自动续跑未开启' : (paused ? '自动续跑已暂停' : '自动续跑运行中');
      }
      if (toggleBtn) {
        toggleBtn.textContent = (!enabled || paused) ? '恢复自动续跑' : '暂停自动续跑';
      }
      const curSid = String(selectedConversationId || latestSnap?.sessionId || '').trim();
      const canEnqueueCurrent = Boolean(waitqSummaryState?.configured && curSid && curSid !== '__new__' && !latestSnap?.isNewConversation);
      if (footer) footer.hidden = !canEnqueueCurrent;
      if (canEnqueueCurrent) {
        syncWaitqProjectInputForCurrentConv(false);
      }
      renderWaitqKnownProjectsAndHint();

      const items = Array.isArray(waitqSummaryState?.items) ? waitqSummaryState.items : [];
      if (!items.length) {
        body.innerHTML = '<div class="empty-tip" style="padding:26px 12px">当前无等锁排队的会话</div>';
        return;
      }
      body.innerHTML = items.map((it) => {
        const requeuedN = Number(it.requeuedCount || 0);
        const stLabel = it.status === 'claimed'
          ? '续跑中'
          : (requeuedN > 0 ? ('撞锁已重排(' + requeuedN + ') · 等待锁释放') : '等待锁释放');
        const holder = Array.isArray(it.lockHolders) && it.lockHolders.length ? it.lockHolders[0] : null;
        const holderHint = holder
          ? ('当前持锁: ' + esc(holder.task || holder.agent))
          : (it.peerBlockedTitle
              ? ('同仓活跃对话: ' + esc(it.peerBlockedTitle))
              : (it.lockExists === false
                  ? '未检测到锁文件'
                  : (it.blockedByTask ? ('阻塞任务: ' + esc(it.blockedByTask)) : '等待放行')));
        const remText = formatWaitqRemaining(it.expiresAt);
        const canAct = it.status === 'waiting';
        return '<div class="waitq-card ' + (canAct ? 'is-waiting' : '') + '">'
          + '<div class="waitq-card-head">'
          + '<span class="waitq-card-title">' + esc(it.title || it.project || it.sessionId) + '</span>'
          + '<span class="waitq-pill">' + esc(it.client || 'antigravity') + '</span>'
          + '</div>'
          + '<div class="waitq-card-meta">'
          + '<span>项目: ' + esc(it.project) + '</span>'
          + '<span>·</span>'
          + '<span>' + esc(stLabel) + '</span>'
          + '<span>·</span>'
          + '<span>' + holderHint + '</span>'
          + '<span>·</span>'
          + '<span>剩余 ' + esc(remText) + '</span>'
          + '</div>'
          + (canAct
            ? '<div class="waitq-card-actions">'
              + '<button class="waitq-mini-btn primary" type="button" data-waitq-resume="' + esc(it.id) + '" data-waitq-proj="' + esc(it.project) + '">立即续跑</button>'
              + '<button class="waitq-mini-btn" type="button" data-waitq-cancel="' + esc(it.id) + '" data-waitq-proj="' + esc(it.project) + '">取消</button>'
              + '</div>'
            : '')
          + '</div>';
      }).join('');
    }

    async function refreshWaitqPanel(opts) {
      if (waitqToggleInflight) return;
      const seq = ++waitqFetchSeq;
      try {
        const res = await fetchWithTimeout((apiBase || '') + '/api/waitq', {
          headers: authHeaders(),
          cache: 'no-store'
        }, 6000);
        if (res.status === 401) { location.reload(); return; }
        const data = await res.json().catch(() => null);
        if (seq !== waitqFetchSeq || waitqToggleInflight || !data || data.ok === false) return;
        applyLatestWaitqSummary(data);
      } catch (err) {
        if (!opts?.quiet) showToast(humanizeRemoteError(err?.message, '读取等锁队列失败'));
      }
    }

    async function toggleWaitqPausedState(nextPaused) {
      if (waitqToggleInflight) return null;
      waitqToggleInflight = true;
      waitqFetchSeq += 1; // 立即作废切换前已发起的旧查询
      const panelToggleBtn = $('waitq-toggle-btn');
      const modalToggleBtn = $('rset-waitq-toggle-btn');
      if (panelToggleBtn) panelToggleBtn.disabled = true;
      if (modalToggleBtn) modalToggleBtn.disabled = true;
      try {
        const res = await fetchWithTimeout((apiBase || '') + '/api/waitq/config', {
          method: 'POST',
          headers: authHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ enabled: true, paused: Boolean(nextPaused) })
        }, 6000);
        const data = await res.json().catch(() => null);
        if (!res.ok || !data || data.ok === false) {
          showToast(humanizeRemoteError(data?.error, '切换等锁续跑状态失败'));
          return null;
        }
        waitqFetchSeq += 1;
        applyLatestWaitqSummary(data, { fromToggle: true });
        showToast(data.paused ? '已暂停等锁自动续跑' : '已恢复等锁自动续跑');
        return data;
      } catch (err) {
        showToast(humanizeRemoteError(err?.message, '切换等锁续跑状态失败'));
        return null;
      } finally {
        waitqToggleInflight = false;
        if (panelToggleBtn) panelToggleBtn.disabled = false;
        if (modalToggleBtn) modalToggleBtn.disabled = !Boolean(getLatestWaitqSummary()?.configured);
      }
    }

    function openWaitqPanel() {
      if ($('file-viewer-backdrop') && !$('file-viewer-backdrop').hidden && typeof closeFileViewerModal === 'function') {
        closeFileViewerModal();
      }
      if (btwPanelOpen && typeof closeBtwPanel === 'function') closeBtwPanel();
      if (agentsPanelOpen && typeof closeAgentsPanel === 'function') closeAgentsPanel();
      waitqPanelOpen = true;
      const bd = $('waitq-backdrop');
      if (bd) bd.hidden = false;
      syncSidebarDockLayout();
      updateWaitqTopbarButton();
      renderWaitqPanel();
      void refreshWaitqPanel({ quiet: true });
      return true;
    }

    function closeWaitqPanel() {
      waitqPanelOpen = false;
      const bd = $('waitq-backdrop');
      if (bd) bd.hidden = true;
      updateWaitqTopbarButton();
      syncSidebarDockLayout();
    }

    function syncWaitqStateFromSnapshot(snap) {
      const wSum = snap?.waitQueueSummary;
      if (wSum && typeof wSum === 'object' && !waitqToggleInflight) {
        applyLatestWaitqSummary(wSum, { renderPanel: false });
      }
      syncWaitqProjectInputForCurrentConv(false, snap);
      if (waitqPanelOpen) {
        if (wSum && typeof wSum === 'object' && !waitqToggleInflight) {
          renderWaitqKnownProjectsAndHint();
        }
        void refreshWaitqPanel({ quiet: true });
      }
    }

    $('btn-waitq-panel')?.addEventListener('click', () => {
      if (waitqPanelOpen) closeWaitqPanel();
      else openWaitqPanel();
    });
    $('waitq-close-btn')?.addEventListener('click', () => { closeWaitqPanel(); });
    $('waitq-dock-btn')?.addEventListener('click', (e) => { e?.stopPropagation?.(); toggleRightSidebarDock(); });
    $('waitq-backdrop')?.addEventListener('click', (e) => {
      if (!isRightSidebarDocked() && e.target === $('waitq-backdrop')) closeWaitqPanel();
    });
    $('waitq-refresh-btn')?.addEventListener('click', () => { void refreshWaitqPanel(); });
    $('waitq-project-input')?.addEventListener('input', (e) => {
      const curSid = String(selectedConversationId || latestSnap?.sessionId || '').trim();
      if (!curSid || curSid === '__new__') return;
      waitqBoundConvId = curSid;
      waitqProjectInputByConv.set(curSid, String(e?.target?.value ?? ''));
      renderWaitqKnownProjectsAndHint();
    });
    $('waitq-project-input')?.addEventListener('blur', () => {
      const curSid = String(selectedConversationId || latestSnap?.sessionId || '').trim();
      const el = $('waitq-project-input');
      if (!curSid || curSid === '__new__' || !el) return;
      if (!String(el.value || '').trim()) {
        waitqProjectInputByConv.delete(curSid);
        syncWaitqProjectInputForCurrentConv(true);
      }
      renderWaitqKnownProjectsAndHint();
    });
    $('waitq-toggle-btn')?.addEventListener('click', async () => {
      const nextPaused = Boolean(waitqSummaryState?.enabled && !waitqSummaryState?.paused);
      await toggleWaitqPausedState(nextPaused);
    });
    $('waitq-enqueue-btn')?.addEventListener('click', async () => {
      syncWaitqProjectInputForCurrentConv(false);
      const curSid = String(selectedConversationId || latestSnap?.sessionId || '').trim();
      const proj = String($('waitq-project-input')?.value || '').trim();
      if (!curSid || curSid === '__new__' || (!proj && !resolveWaitqWorkspacePathsForConv(curSid, latestSnap).length)) {
        showToast('请先打开具体对话并填写项目 ID');
        return;
      }
      const convRec = resolveWaitqConvRecord(curSid, latestSnap);
      const convTitle = String(convRec?.title || (latestSnap?.sessionId === curSid ? latestSnap?.title : '') || '').trim();
      const wsPaths = resolveWaitqWorkspacePathsForConv(curSid, latestSnap);
      const projectSource = (curSid && waitqProjectInputByConv.has(curSid)) ? 'manual' : 'auto';
      try {
        const res = await fetchWithTimeout((apiBase || '') + '/api/waitq/enqueue', {
          method: 'POST',
          headers: authHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            project: proj,
            conversationId: curSid,
            title: convTitle,
            repo: wsPaths[0] || '',
            workspacePaths: wsPaths,
            projectId: String(convRec?.projectId || '').trim(),
            projectSource
          })
        }, 6000);
        const data = await res.json().catch(() => null);
        if (!res.ok || !data || data.ok === false) {
          showToast(humanizeRemoteError(data?.error, '加入等锁队列失败'));
          return;
        }
        const resolvedProj = String(data?.resolvedProject || data?.item?.project || proj).trim();
        if (resolvedProj && resolvedProj !== proj) {
          const inp = $('waitq-project-input');
          if (inp) inp.value = resolvedProj;
          if (curSid && curSid !== '__new__') {
            waitqBoundConvId = curSid;
            waitqProjectInputByConv.set(curSid, resolvedProj);
          }
          showToast('已按仓库自动映射为 ' + resolvedProj + ' 并加入等锁队列');
        } else {
          showToast('已加入等锁续跑队列');
        }
        await refreshWaitqPanel({ quiet: true });
      } catch (err) {
        showToast(humanizeRemoteError(err?.message, '加入等锁队列失败'));
      }
    });
    $('waitq-body')?.addEventListener('click', async (e) => {
      const cancelBtn = e.target?.closest?.('[data-waitq-cancel]');
      const resumeBtn = e.target?.closest?.('[data-waitq-resume]');
      if (!cancelBtn && !resumeBtn) return;
      const isResume = Boolean(resumeBtn);
      const btn = resumeBtn || cancelBtn;
      const id = btn.getAttribute(isResume ? 'data-waitq-resume' : 'data-waitq-cancel') || '';
      const project = btn.getAttribute('data-waitq-proj') || '';
      if (!id) return;
      try {
        const endpoint = isResume ? '/api/waitq/resume-now' : '/api/waitq/cancel';
        const res = await fetchWithTimeout((apiBase || '') + endpoint, {
          method: 'POST',
          headers: authHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ id, project })
        }, 8000);
        const data = await res.json().catch(() => null);
        if (!res.ok || !data || data.ok === false) {
          showToast(humanizeRemoteError(data?.error, isResume ? '立即续跑失败' : '取消排队项失败'));
          return;
        }
        showToast(isResume ? '已发送续跑消息' : '已取消该排队项');
        await refreshWaitqPanel({ quiet: true });
      } catch (err) {
        showToast(humanizeRemoteError(err?.message, isResume ? '立即续跑失败' : '取消排队项失败'));
      }
    });

    async function sendInput() {
      if (sending) return;
      if (typeof closeComposerAcMenu === 'function') closeComposerAcMenu();
      const rawText = ta.value.trim();
      const hasQuoteAtStart = typeof activeQuoteText === 'string' && Boolean(activeQuoteText);
      const btwMatch = rawText.match(/^\/btw(?:\s+([\s\S]*))?$/i);
      if (btwMatch && !uploadedNames.length) {
        const rawBtwQuestion = String(btwMatch[1] || '').trim();
        const origQuoteText = (typeof activeQuoteText === 'string' && activeQuoteText) ? activeQuoteText : '';
        const btwQuestion = (origQuoteText && rawBtwQuestion)
          ? (typeof formatQuotedMessagePayload === 'function' ? formatQuotedMessagePayload(origQuoteText, rawBtwQuestion) : ('> ' + origQuoteText + '\n\n' + rawBtwQuestion))
          : rawBtwQuestion;
        if (btwQuestion && btwSending) return;
        const origDraftConvId = String(selectedConversationId || '').trim();
        const origParentId = String(selectedConversationId || latestSnap?.sessionId || '').trim();
        const origRawValue = String(ta.value || '');
        const origMainInputRev = mainInputEditRev;
        const origDraftRev = getDraftRevForConv(origDraftConvId);
        const origQuoteRev = typeof getQuoteRevForConv === 'function' ? getQuoteRevForConv(origDraftConvId) : 0;
        if (!openBtwPanel({ composeNew: true })) return;
        const clearOrigBtwInput = () => {
          const sameConv = String(selectedConversationId || '').trim() === origDraftConvId && btwParentId === origParentId;
          const inputUnchanged = mainInputEditRev === origMainInputRev && ta.value === origRawValue;
          if (sameConv && inputUnchanged) {
            ta.value = '';
            if (typeof syncComposerTextareaHeight === 'function') syncComposerTextareaHeight({ force: true });
            else ta.style.height = 'auto';
            syncSendButtonUI();
          }
          if (getDraftRevForConv(origDraftConvId) === origDraftRev && loadDraftForConv(origDraftConvId) === origRawValue && (!sameConv || inputUnchanged)) {
            saveDraftForConv(origDraftConvId, '');
          }
          if (origQuoteText && rawBtwQuestion) {
            if (typeof clearActiveQuote === 'function') {
              clearActiveQuote(origDraftConvId, { expectedRev: origQuoteRev, expectedQuoteText: origQuoteText });
            } else if (typeof quotesByConv !== 'undefined') {
              const qKey = typeof getConvAttachKey === 'function' ? getConvAttachKey(origDraftConvId) : (origDraftConvId || '__default__');
              if (String(quotesByConv.get(qKey) || '') === origQuoteText) quotesByConv.delete(qKey);
            }
          }
        };
        if (!btwQuestion) {
          clearOrigBtwInput();
          return;
        }
        sending = true;
        syncSendButtonUI();
        let sentOk = false;
        try {
          sentOk = await sendBtwPrompt(btwQuestion);
        } finally {
          sending = false;
          syncSendButtonUI();
        }
        if (sentOk) {
          clearOrigBtwInput();
        }
        return;
      }
      if (!rawText && !uploadedNames.length && !attachmentUploadInflight && !hasQuoteAtStart && latestSnap?.busy) {
        sending = true;
        syncSendButtonUI();
        try {
          const r = await apiAction({ action: 'stop' }, { skipAutoRender: true });
          if (r?.ok) showToast('已请求停止生成');
          else showToast(r?.error || r?.actionResult?.error || '停止生成失败，可重试或切换连接方式检查电脑端状态');
          sending = false;
          if (r?.snapshot) renderSnapshot(r.snapshot);
        } catch (err) {
          showToast(humanizeRemoteError(err?.message, '停止生成失败，可重试或切换连接方式检查电脑端状态'));
        } finally {
          sending = false;
          syncSendButtonUI();
        }
        return;
      }
      if (!rawText && !uploadedNames.length && attachmentUploadInflight <= 0 && !hasQuoteAtStart) return;
      const originConvKey = getConvAttachKey();
      sending = true;
      syncSendButtonUI();
      try {
        if (attachmentUploadInflight > 0) {
          await activeUploadChain.catch(() => {});
          if (getConvAttachKey() !== originConvKey) return;
        }
        const sendConvId = selectedConversationId;
        const sendConvKey = getConvAttachKey(sendConvId);
        const sentRawInput = String(ta.value || '');
        const finalRawText = sentRawInput.trim();
        const sentMainInputRev = typeof mainInputEditRev === 'number' ? mainInputEditRev : 0;
        const sentDraftRev = typeof getDraftRevForConv === 'function' ? getDraftRevForConv(sendConvId) : 0;
        const sentQuoteSnapshot = (typeof activeQuoteText === 'string' && activeQuoteText) ? activeQuoteText : '';
        const sentQuoteRev = typeof getQuoteRevForConv === 'function' ? getQuoteRevForConv(sendConvId) : 0;
        const baseText = finalRawText || (uploadedNames.length ? (uploadedAttachments.some((a) => !a.isImage) ? '请查看附件' : '请查看图片') : '');
        const text = sentQuoteSnapshot
          ? (typeof formatQuotedMessagePayload === 'function' ? formatQuotedMessagePayload(sentQuoteSnapshot, baseText) : ('> ' + sentQuoteSnapshot + (baseText ? '\n\n' + baseText : '')))
          : baseText;
        if (!text) return;
        stickBottom = true;
        const sentAttsSnapshot = uploadedAttachments.slice();
        const wasBusyWhenSent = Boolean(latestSnap?.busy);
        const preSendTotalMsgs = Number.isFinite(Number(latestSnap?.totalMessages))
          ? Number(latestSnap.totalMessages)
          : (Array.isArray(latestSnap?.messages) ? latestSnap.messages.length : 0);
        const preSendMsgs = Array.isArray(latestSnap?.messages) ? latestSnap.messages : [];
        const preSendLastMsgId = preSendMsgs.length ? String(preSendMsgs[preSendMsgs.length - 1]?.id || '') : '';
        const preSendTailMatchIds = new Set(
          preSendMsgs.slice(-4)
            .filter((m) => m && m.role === 'user')
            .map((m) => String(m.id || '').trim())
            .filter(Boolean)
        );
        const preSendQueued = Array.isArray(latestSnap?.queuedMessages) ? latestSnap.queuedMessages.slice() : [];
        const preSendQueuedIds = new Set(
          preSendQueued
            .map((q) => String(q?.messageId || q?.id || '').trim())
            .filter((id) => id && !/^opt-/i.test(id))
        );
        const r = await apiAction({ action: 'send', text }, {
          skipAutoRender: true,
          fromComposerSend: true,
          sentRawInput,
          sentMainInputRev
        });
        if (r?.ok) {
          if (typeof clearRecalledMessageNotice === 'function') clearRecalledMessageNotice(sendConvId);
          bumpConvAttachEpoch(sendConvKey);
          attachmentsByConv.delete(sendConvKey);
          if (sentQuoteSnapshot) {
            if (typeof clearActiveQuote === 'function') {
              clearActiveQuote(sendConvId, { expectedRev: sentQuoteRev, expectedQuoteText: sentQuoteSnapshot });
            } else if (typeof quotesByConv !== 'undefined' && String(quotesByConv.get(sendConvKey) || '') === sentQuoteSnapshot) {
              quotesByConv.delete(sendConvKey);
            }
          }
          const promotedCid = String(r?.actionResult?.createdConversationId || '').trim();
          const promotedFromNew = Boolean(
            sendConvId === '__new__' &&
            promotedCid &&
            promotedCid !== '__new__' &&
            selectedConversationId === promotedCid
          );
          const stillSameConv = getConvAttachKey() === sendConvKey;
          const renderTargetActive = stillSameConv || promotedFromNew;
          const inputUnchanged = stillSameConv
            && (typeof mainInputEditRev !== 'number' || mainInputEditRev === sentMainInputRev)
            && String(ta.value || '') === sentRawInput;
          const draftUnchanged = (typeof getDraftRevForConv !== 'function' || getDraftRevForConv(sendConvId) === sentDraftRev)
            && (typeof loadDraftForConv !== 'function' || loadDraftForConv(sendConvId) === sentRawInput);
          if (draftUnchanged && (!stillSameConv || inputUnchanged)) {
            saveDraftForConv(sendConvId, '');
          }
          if (stillSameConv) {
            uploadedNames = [];
            uploadedAttachments = [];
            renderAttachHintStrip();
            if (inputUnchanged) {
              ta.value = '';
              if (typeof syncComposerTextareaHeight === 'function') {
                syncComposerTextareaHeight({ force: true });
              } else {
                ta.style.height = 'auto';
                const maxH = isDesktopLayout() ? 180 : 112;
                ta.style.height = Math.min(maxH, Math.max(28, ta.scrollHeight)) + 'px';
              }
            }
          }
          const stripClientMediaSuffix = (s) => {
            const t = String(s || '').replace(/\r\n?/g, '\n').trim();
            if (/^(?:\[图片附件\]|\[图片\s*×\d+\])$/.test(t)) return '';
            return t
              .replace(/(?:\s*\[附带\s*\d+\s*张图片\]|\s*\[图片附件\]|\s*\[图片\s*×\d+\])+$/g, '')
              .trim();
          };
          const normQueueCmp = (s) => stripClientMediaSuffix(s).replace(/[⁦-⁩​-‍﻿]/g, '').replace(/\s+/g, ' ').trim();
          const hasSentMedia = sentAttsSnapshot.length > 0;
          const normTargetTxt = normQueueCmp(text);
          const isMatchingUserEntry = (q) => {
            if (!q || typeof q !== 'object') return false;
            const entryHasMedia = Boolean(
              q.hasMedia ||
              (Array.isArray(q.images) && q.images.length > 0) ||
              (Array.isArray(q.attachments) && q.attachments.length > 0)
            );
            if (normTargetTxt) {
              if (normQueueCmp(q?.text) === normTargetTxt) return true;
              if (hasSentMedia && !finalRawText && !sentQuoteSnapshot && !normQueueCmp(q?.text) && entryHasMedia) return true;
              return false;
            }
            return hasSentMedia && !normQueueCmp(q?.text) && entryHasMedia;
          };
          const hasServerSnap = Boolean(r?.snapshot && r.snapshot.ok !== false);
          const snapToRender = hasServerSnap
            ? r.snapshot
            : (renderTargetActive && latestSnap ? { ...latestSnap, messages: Array.isArray(latestSnap.messages) ? latestSnap.messages.slice() : [], queuedMessages: Array.isArray(latestSnap.queuedMessages) ? latestSnap.queuedMessages.slice() : [] } : null);
          if (renderTargetActive && snapToRender) {
            const snapQueued = Array.isArray(snapToRender.queuedMessages) ? snapToRender.queuedMessages : [];
            const preQueuedMatches = preSendQueued.filter((q) => isMatchingUserEntry(q)).length;
            const snapQueuedMatches = snapQueued.filter((q) => isMatchingUserEntry(q)).length;
            const hasNewQueuedIdMatch = snapQueued.some((q) => {
              const qid = String(q?.messageId || q?.id || '').trim();
              return Boolean(qid && !/^opt-/i.test(qid) && !preSendQueuedIds.has(qid) && isMatchingUserEntry(q));
            });
            const alreadyInQueued = hasServerSnap && (
              snapQueuedMatches > preQueuedMatches ||
              hasNewQueuedIdMatch
            );
            const snapMsgs = Array.isArray(snapToRender.messages) ? snapToRender.messages.slice() : [];
            const snapTotalMsgs = Number.isFinite(Number(snapToRender.totalMessages)) ? Number(snapToRender.totalMessages) : snapMsgs.length;
            const snapBaseIdx = Number.isFinite(Number(snapToRender.messagesStartIndex)) ? Number(snapToRender.messagesStartIndex) : Math.max(0, snapTotalMsgs - snapMsgs.length);
            const preSendUserMatchCount = preSendMsgs.filter((m) => m && m.role === 'user' && isMatchingUserEntry(m)).length;
            const snapUserMatchCount = snapMsgs.filter((m) => m && m.role === 'user' && isMatchingUserEntry(m)).length;
            const alreadyInMsgs = hasServerSnap && snapMsgs.slice(-4).some((m, idx, arr) => {
              if (!m || m.role !== 'user' || !isMatchingUserEntry(m)) return false;
              const absOffset = snapMsgs.length - arr.length + idx;
              const mIdx = Number.isFinite(Number(m.msgIndex)) ? Number(m.msgIndex) : (snapBaseIdx + absOffset);
              if (promotedFromNew) return true;
              if (snapTotalMsgs > preSendTotalMsgs && mIdx >= preSendTotalMsgs) return true;
              if (snapUserMatchCount > preSendUserMatchCount && absOffset >= snapMsgs.length - 2) return true;
              const mId = String(m.id || '').trim();
              if (mId && !preSendTailMatchIds.has(mId) && absOffset === snapMsgs.length - 1 && mId !== preSendLastMsgId) return true;
              return false;
            });
            if (alreadyInQueued || alreadyInMsgs) {
              renderSnapshot(snapToRender);
              const hasTransientQueued = alreadyInQueued && snapQueued.some((q) => {
                const qid = String(q?.messageId || q?.id || '').trim();
                return q && (q.source === 'dom' || /^opt-/i.test(qid));
              });
              if (hasTransientQueued) {
                setTimeout(() => { void fetchSnapshot(); }, 250);
              }
            } else {
              const expectQueued = Boolean(wasBusyWhenSent && !(hasServerSnap && snapToRender.busy === false));
              if (expectQueued) {
                const curQ = snapQueued.slice();
                curQ.push({
                  source: 'optimistic',
                  stepIndex: -1,
                  text,
                  ...(hasSentMedia ? { hasMedia: true } : {}),
                  status: 'queued'
                });
                snapToRender.queuedMessages = curQ;
                renderSnapshot(snapToRender);
                setTimeout(() => { void fetchSnapshot(); }, 250);
              } else {
                const optAtts = sentAttsSnapshot
                  .filter((a) => a && (a.previewUrl || a.name))
                  .map((a) => {
                    const rawUrl = String(a.previewUrl || '');
                    const isDataImg = /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,/i.test(rawUrl);
                    let mediaPath = '';
                    if (!isDataImg && rawUrl.includes('/api/media?')) {
                      try { mediaPath = new URL(rawUrl, location.origin).searchParams.get('path') || ''; } catch {}
                    }
                    return {
                      kind: a.isImage ? 'image' : 'file',
                      name: a.name || (a.isImage ? '图片' : '附件'),
                      ...(a.isImage && isDataImg ? { inlineUrl: rawUrl } : {}),
                      ...(a.isImage && !isDataImg && mediaPath ? { path: mediaPath } : {})
                    };
                  });
                const optId = 'opt-u-' + Date.now();
                const optTargetConvId = String(promotedCid || snapToRender.conversationId || sendConvId || '').trim();
                if (typeof pushPendingOptimisticMsg === 'function' && optTargetConvId) {
                  pushPendingOptimisticMsg(optTargetConvId, {
                    id: optId,
                    text,
                    attachments: optAtts,
                    baseUserCount: promotedFromNew ? 0 : preSendUserMatchCount
                  });
                }
                snapMsgs.push({
                  id: optId,
                  msgIndex: snapTotalMsgs,
                  role: 'user',
                  text,
                  ...(optAtts.length ? { attachments: optAtts } : {})
                });
                snapToRender.messages = snapMsgs;
                snapToRender.totalMessages = snapTotalMsgs + 1;
                snapToRender.busy = true;
                renderSnapshot(snapToRender);
                setTimeout(() => { void fetchSnapshot(); }, 300);
              }
            }
          }
        } else {
          if (r?.stagedUploadsConsumed || r?.outcomeUnknown) {
            clearConvAttachmentsUi(sendConvKey);
          }
          showToast(humanizeRemoteError(r?.error || r?.actionResult?.error, '发送失败，输入框中的内容已保留，请检查电脑端连接或网络后重试'));
          if (r?.snapshot) renderSnapshot(r.snapshot);
        }
      } catch (err) {
        if (err?.stagedUploadsConsumed || err?.outcomeUnknown) {
          clearConvAttachmentsUi(originConvKey);
        }
        showToast(humanizeRemoteError(err?.message, '发送失败，输入框中的内容已保留，请检查电脑端连接或网络后重试'));
      } finally {
        sending = false;
        syncSendButtonUI();
      }
    }
    bindButtonClick($('btn-send'), sendInput);
    syncSendButtonUI();
    bindSafeImeEnter(ta, () => { void sendInput(); }, { requireMod: () => getLocalRemotePrefs().sendKeyMode !== 'enter', allowShiftNewline: true });

    renderModeEntryGate(
      isManualEntry
        ? ('正在通过 ' + getActiveChannelLabel() + ' 连接电脑端…')
        : '正在自动测试并切换至最快通道，也可直接点击下方方式进入：'
    );
    if (isAutoSwitched) {
      const curKind = detectKindFromOrigin(location.origin);
      const curMs = speedTestState.results?.[curKind]?.ms;
      showToast('⚡ 已自动切换至最快通道：' + getActiveChannelLabel() + (Number.isFinite(curMs) ? ' (' + curMs + ' ms)' : ''));
      if (location.protocol !== 'https:') {
        const missingAny = getEnabledModeEntries().some((ep) => {
          const sr = speedTestState.results?.[ep.kind];
          return !sr || sr.via === 'server' || sr.reason === 'https_restricted';
        });
        if (missingAny) void runSpeedTest({ autoSwitch: false, silent: true });
      }
    } else if (!manualLocked && getEnabledModeEntries().length > 1) {
      autoSwitchChecked = true;
      void runSpeedTest({ autoSwitch: true, silent: true });
    } else if (speedTestState.testedAt === 0 || (location.protocol !== 'https:' && getEnabledModeEntries().some((ep) => {
      const sr = speedTestState.results?.[ep.kind];
      return !sr || sr.via === 'server' || sr.reason === 'https_restricted';
    }))) {
      void runSpeedTest({ autoSwitch: false, silent: true });
    }
    void fetchSnapshot();
