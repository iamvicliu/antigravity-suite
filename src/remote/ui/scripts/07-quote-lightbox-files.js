    function formatQuotedMessagePayload(quoteText, followUpText) {
      const q = String(quoteText || '').replace(/\r\n?/g, '\n').trim().slice(0, 2000);
      const body = String(followUpText || '').replace(/\r\n?/g, '\n').trim();
      if (!q) return body;
      const quoted = q.split('\n').map((line) => '> ' + line).join('\n');
      return body ? (quoted + '\n\n' + body) : quoted;
    }
    function renderQuoteBar() {
      const bar = $('quote-bar');
      if (!bar) return;
      const q = String(activeQuoteText || '').trim();
      if (!q) {
        bar.hidden = true;
        bar.innerHTML = '';
        if (typeof syncComposerTextareaHeight === 'function') syncComposerTextareaHeight();
        return;
      }
      const preview = q.replace(/\s+/g, ' ').trim();
      bar.innerHTML =
        '<div class="quote-bar-body">' +
          '<div class="quote-bar-label">引用回复</div>' +
          '<div class="quote-bar-text">' + esc(preview) + '</div>' +
        '</div>' +
        '<button id="quote-bar-clear" class="quote-bar-clear" type="button" title="取消引用" aria-label="取消引用">×</button>';
      bar.hidden = false;
      if (typeof syncComposerTextareaHeight === 'function') syncComposerTextareaHeight();
    }
    function setActiveQuote(text, opts = {}) {
      const q = String(text || '').replace(/\r\n?/g, '\n').trim().slice(0, 2000);
      const curCid = typeof selectedConversationId !== 'undefined' ? selectedConversationId : '';
      if (typeof bumpQuoteRevForConv === 'function') bumpQuoteRevForConv(curCid);
      activeQuoteText = q;
      if (typeof saveQuoteForConv === 'function') {
        saveQuoteForConv(curCid, q);
      } else {
        const key = getConvAttachKey();
        if (q) quotesByConv.set(key, q);
        else quotesByConv.delete(key);
      }
      renderQuoteBar();
      if (typeof syncSendButtonUI === 'function') syncSendButtonUI();
      const inputEl = typeof ta !== 'undefined' ? ta : $('input');
      if (opts?.focus && inputEl) {
        try {
          inputEl.focus();
          const endPos = String(inputEl.value || '').length;
          if (typeof inputEl.setSelectionRange === 'function') {
            inputEl.setSelectionRange(endPos, endPos);
          }
        } catch {}
      }
    }
    function clearActiveQuote(cid, opts = {}) {
      const targetCid = cid !== undefined ? cid : (typeof selectedConversationId !== 'undefined' ? selectedConversationId : '');
      const key = getConvAttachKey(targetCid);
      const curCidKey = getConvAttachKey(typeof selectedConversationId !== 'undefined' ? selectedConversationId : '');
      if (opts && opts.expectedRev !== undefined && typeof getQuoteRevForConv === 'function') {
        if (getQuoteRevForConv(targetCid) !== opts.expectedRev) return false;
      }
      if (opts && opts.expectedQuoteText !== undefined) {
        const curQuote = key === curCidKey
          ? String(activeQuoteText || '')
          : (typeof loadQuoteForConv === 'function' ? loadQuoteForConv(targetCid) : String(quotesByConv.get(key) || ''));
        if (curQuote !== opts.expectedQuoteText) return false;
      }
      if (typeof bumpQuoteRevForConv === 'function') bumpQuoteRevForConv(targetCid);
      if (typeof saveQuoteForConv === 'function') {
        saveQuoteForConv(targetCid, '');
      } else {
        quotesByConv.delete(key);
      }
      if (typeof selectedConversationId === 'undefined' || key === curCidKey) {
        activeQuoteText = '';
        renderQuoteBar();
        if (typeof syncSendButtonUI === 'function') syncSendButtonUI();
      }
      return true;
    }
    function hideQuotePop(opts) {
      if (opts && opts.fromSelectionChange && Date.now() < quotePopPressGuardUntil) {
        return;
      }
      clearTimeout(quotePopTimer);
      quotePopTimer = null;
      pendingSelectionQuoteText = '';
      const popBtn = $('quote-pop-btn');
      if (popBtn) popBtn.hidden = true;
    }
    const FORBIDDEN_QUOTE_SEL = '.msg-actions, .msg-copy-btn, .msg-edit-btn, .msg-recall-btn, .msg-inline-edit-box, .msg-recalled-notice, .msg-recalled-reedit-btn, .msg-recalled-dismiss-btn, .code-copy-bar, .code-copy-btn, .msg-think-head, .thought-box, .fold-bar';
    function updateQuotePopoverFromSelection(opts) {
      const hideOpts = opts && opts.fromSelectionChange ? { fromSelectionChange: true } : undefined;
      const popBtn = $('quote-pop-btn');
      const mRoot = typeof msgEl !== 'undefined' && msgEl ? msgEl : $('messages');
      if (typeof getLocalRemotePrefs === 'function' && getLocalRemotePrefs().enableQuotePop === false) {
        hideQuotePop();
        return;
      }
      if (!popBtn || !mRoot || typeof window.getSelection !== 'function') {
        hideQuotePop(hideOpts);
        return;
      }
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount <= 0) {
        hideQuotePop(hideOpts);
        return;
      }
      const rawText = String(sel.toString() || '').replace(/\r\n?/g, '\n').trim();
      if (!rawText) {
        hideQuotePop(hideOpts);
        return;
      }
      const range = sel.getRangeAt(0);
      const toElem = (node) => (node && node.nodeType === 1 ? node : node?.parentElement || null);
      const startEl = toElem(range.startContainer);
      const endEl = toElem(range.endContainer);
      if (!startEl || !endEl || !mRoot.contains(startEl) || !mRoot.contains(endEl)) {
        hideQuotePop(hideOpts);
        return;
      }
      const startMsg = startEl.closest?.('.msg');
      const endMsg = endEl.closest?.('.msg');
      if (!startMsg || !endMsg || startMsg !== endMsg || !startMsg.classList?.contains('assistant')) {
        hideQuotePop(hideOpts);
        return;
      }
      if (startEl.closest?.(FORBIDDEN_QUOTE_SEL) || endEl.closest?.(FORBIDDEN_QUOTE_SEL)) {
        hideQuotePop(hideOpts);
        return;
      }
      if (typeof range.intersectsNode === 'function' && typeof startMsg.querySelectorAll === 'function') {
        const forbiddenNodes = startMsg.querySelectorAll(FORBIDDEN_QUOTE_SEL);
        for (const fn of forbiddenNodes) {
          try {
            if (range.intersectsNode(fn)) {
              hideQuotePop(hideOpts);
              return;
            }
          } catch {}
        }
      }
      const rects = typeof range.getClientRects === 'function' ? range.getClientRects() : null;
      let rect = typeof range.getBoundingClientRect === 'function' ? range.getBoundingClientRect() : null;
      if ((!rect || (rect.width === 0 && rect.height === 0)) && rects && rects.length > 0) {
        rect = rects[0];
      }
      if (!rect || (rect.width === 0 && rect.height === 0)) {
        hideQuotePop(hideOpts);
        return;
      }
      pendingSelectionQuoteText = rawText.slice(0, 2000);
      popBtn.hidden = false;
      const vw = window.innerWidth || document.documentElement?.clientWidth || 390;
      const vh = window.innerHeight || document.documentElement?.clientHeight || 844;
      const dockEl = document.querySelector?.('.composer-dock');
      const dockTop = (dockEl && typeof dockEl.getBoundingClientRect === 'function')
        ? (dockEl.getBoundingClientRect().top || vh)
        : vh;
      const maxBottomY = Math.max(96, Math.min(vh - 12, dockTop - 8));
      const btnW = popBtn.offsetWidth || 104;
      const btnH = popBtn.offsetHeight || 34;
      const isCoarse = Boolean(typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches);
      let left = Math.round((rect.left + rect.right) / 2 - btnW / 2);
      left = Math.max(10, Math.min(vw - btnW - 10, left));
      let top = isCoarse ? Math.round(rect.bottom + 10) : Math.round(rect.top - btnH - 8);
      if (isCoarse && (top + btnH > maxBottomY)) {
        top = Math.round(rect.top - btnH - 10);
      } else if (!isCoarse && top < 54) {
        top = Math.round(rect.bottom + 10);
      }
      top = Math.max(54, Math.min(maxBottomY - btnH, top));
      popBtn.style.left = left + 'px';
      popBtn.style.top = top + 'px';
    }
    const scheduleQuotePopoverCheck = (delayMs = 80, opts) => {
      clearTimeout(quotePopTimer);
      quotePopTimer = setTimeout(() => {
        updateQuotePopoverFromSelection(opts);
      }, delayMs);
    };
    if (typeof document !== 'undefined' && document && typeof document.addEventListener === 'function') {
      document.addEventListener('selectionchange', () => scheduleQuotePopoverCheck(80, { fromSelectionChange: true }));
    }
    if (typeof msgEl !== 'undefined' && msgEl && typeof msgEl.addEventListener === 'function') {
      msgEl.addEventListener('mouseup', () => scheduleQuotePopoverCheck(16));
      msgEl.addEventListener('touchend', () => scheduleQuotePopoverCheck(120), { passive: true });
      msgEl.addEventListener('scroll', () => hideQuotePop(), { passive: true });
    }
    if (typeof $ === 'function') {
      $('quote-bar')?.addEventListener?.('click', (e) => {
        if (e.target?.closest?.('#quote-bar-clear')) {
          clearActiveQuote();
        }
      });
      const popBtnEl = $('quote-pop-btn');
      const armQuotePopPressGuard = () => {
        if (!pendingSelectionQuoteText) return;
        quotePopPressGuardUntil = Date.now() + 800;
        clearTimeout(quotePopTimer);
        quotePopTimer = null;
      };
      popBtnEl?.addEventListener?.('pointerdown', armQuotePopPressGuard);
      popBtnEl?.addEventListener?.('touchstart', armQuotePopPressGuard, { passive: true });
      popBtnEl?.addEventListener?.('mousedown', (e) => {
        armQuotePopPressGuard();
        e.preventDefault();
      });
      popBtnEl?.addEventListener?.('click', () => {
        quotePopPressGuardUntil = 0;
        const picked = pendingSelectionQuoteText;
        if (!picked) {
          hideQuotePop();
          return;
        }
        try { window.getSelection?.()?.removeAllRanges?.(); } catch {}
        hideQuotePop();
        setActiveQuote(picked, { focus: true });
      });
    }
    const restoredQueueEditTextKeys = new Set();
    let attachmentUploadInflight = 0;
    let lastAttachmentUploadAt = 0;
    function formatFileSizeShort(bytes) {
      const n = Number(bytes) || 0;
      if (n < 1024) return n + ' B';
      if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
      return (n / (1024 * 1024)).toFixed(1) + ' MB';
    }
    function isRasterImageFilePath(rawPath) {
      const cleanPath = String(rawPath || '').split(/[?#]/)[0].trim();
      return /.(?:png|jpe?g|webp|gif|bmp|ico)$/i.test(cleanPath);
    }
    function buildRemoteMediaUrl(filePath, opts = {}) {
      const qDownload = opts?.download ? '&download=1' : '';
      return (typeof apiBase !== 'undefined' && apiBase ? apiBase : '') + '/api/media?path=' + encodeURIComponent(String(filePath || '')) + (typeof apiBase !== 'undefined' && apiBase && pairState.token ? ('&token=' + encodeURIComponent(pairState.token)) : '') + qDownload;
    }
    const LIGHTBOX_ZOOM_STEPS = [0.5, 0.75, 1, 1.5, 2, 3, 4];
    const lightboxState = {
      filePath: '',
      fallbackToSidebarOnError: false,
      scale: 1,
      tx: 0,
      ty: 0,
      dragging: false,
      moved: false,
      suppressClick: false,
      pointerId: null,
      startX: 0,
      startY: 0,
      originTx: 0,
      originTy: 0
    };
    function applyLightboxTransform() {
      const lb = $('media-lightbox');
      const img = $('media-lightbox-img');
      const resetBtn = $('media-lightbox-zoom-reset');
      const scale = Math.max(0.5, Math.min(4, Number(lightboxState.scale) || 1));
      lightboxState.scale = scale;
      if (scale <= 1.01) {
        lightboxState.tx = 0;
        lightboxState.ty = 0;
      }
      if (img && img.style) {
        img.style.transform = (Math.abs(scale - 1) < 0.01 && lightboxState.tx === 0 && lightboxState.ty === 0)
          ? ''
          : ('translate3d(' + Math.round(lightboxState.tx) + 'px,' + Math.round(lightboxState.ty) + 'px,0) scale(' + Number(scale.toFixed(3)) + ')');
      }
      lb?.classList?.toggle?.('is-zoomed', scale > 1.01);
      lb?.classList?.toggle?.('is-dragging', Boolean(lightboxState.dragging));
      if (resetBtn) {
        resetBtn.textContent = Math.abs(scale - 1) < 0.01 ? '适配' : (Math.round(scale * 100) + '%');
      }
    }
    function setLightboxScale(nextScale) {
      lightboxState.scale = Math.max(0.5, Math.min(4, Number(nextScale) || 1));
      applyLightboxTransform();
    }
    function stepLightboxZoom(dir) {
      const cur = lightboxState.scale || 1;
      if (dir > 0) {
        const next = LIGHTBOX_ZOOM_STEPS.find((s) => s > cur + 0.02);
        setLightboxScale(next !== undefined ? next : LIGHTBOX_ZOOM_STEPS[LIGHTBOX_ZOOM_STEPS.length - 1]);
      } else {
        const reversed = LIGHTBOX_ZOOM_STEPS.slice().reverse();
        const next = reversed.find((s) => s < cur - 0.02);
        setLightboxScale(next !== undefined ? next : LIGHTBOX_ZOOM_STEPS[0]);
      }
    }
    function resetLightboxZoom() {
      lightboxState.scale = 1;
      lightboxState.tx = 0;
      lightboxState.ty = 0;
      lightboxState.dragging = false;
      applyLightboxTransform();
    }
    function openMediaLightbox(src, alt, opts = {}) {
      const lb = $('media-lightbox');
      const img = $('media-lightbox-img');
      if (!lb || !img || !src) return;
      const filePath = String(opts?.filePath || '');
      lightboxState.filePath = filePath;
      lightboxState.fallbackToSidebarOnError = Boolean(opts?.fallbackToSidebarOnError && filePath);
      lightboxState.scale = 1;
      lightboxState.tx = 0;
      lightboxState.ty = 0;
      lightboxState.dragging = false;
      lightboxState.moved = false;
      lightboxState.suppressClick = false;
      lightboxState.pointerId = null;
      img.src = src;
      img.alt = alt || '图片预览';
      const titleEl = $('media-lightbox-title');
      if (titleEl) {
        const fallbackName = filePath ? (filePath.split(/[\/]/).pop() || '') : '';
        titleEl.textContent = alt || fallbackName || '图片预览';
        titleEl.title = filePath || alt || '';
      }
      const sidebarBtn = $('media-lightbox-sidebar-btn');
      if (sidebarBtn) {
        sidebarBtn.hidden = !(opts && opts.showSidebarBtn && filePath);
      }
      applyLightboxTransform();
      lb.hidden = false;
    }
    function closeMediaLightbox() {
      const lb = $('media-lightbox');
      lightboxState.dragging = false;
      lightboxState.moved = false;
      lightboxState.suppressClick = false;
      lightboxState.pointerId = null;
      lightboxState.fallbackToSidebarOnError = false;
      lightboxState.scale = 1;
      lightboxState.tx = 0;
      lightboxState.ty = 0;
      applyLightboxTransform();
      if (lb) lb.hidden = true;
    }
    $('media-lightbox-close')?.addEventListener?.('click', closeMediaLightbox);
    $('media-lightbox-zoom-in')?.addEventListener?.('click', () => stepLightboxZoom(1));
    $('media-lightbox-zoom-out')?.addEventListener?.('click', () => stepLightboxZoom(-1));
    $('media-lightbox-zoom-reset')?.addEventListener?.('click', resetLightboxZoom);
    $('media-lightbox-sidebar-btn')?.addEventListener?.('click', () => {
      const targetPath = lightboxState.filePath;
      closeMediaLightbox();
      if (targetPath && typeof openFilePreviewModal === 'function') {
        void openFilePreviewModal(targetPath, 0);
      }
    });
    $('media-lightbox')?.addEventListener?.('click', (e) => {
      if (lightboxState.suppressClick) {
        lightboxState.suppressClick = false;
        return;
      }
      if (e.target === $('media-lightbox') || e.target === $('media-lightbox-stage')) closeMediaLightbox();
    });
    const mediaLightboxImgEl = $('media-lightbox-img');
    mediaLightboxImgEl?.addEventListener?.('click', (e) => {
      e?.stopPropagation?.();
      if (lightboxState.suppressClick) {
        lightboxState.suppressClick = false;
        return;
      }
      if (lightboxState.scale > 1.01) resetLightboxZoom();
      else setLightboxScale(2);
    });
    mediaLightboxImgEl?.addEventListener?.('pointerdown', (e) => {
      if (lightboxState.scale <= 1.01) return;
      if (e.button !== undefined && e.button !== 0) return;
      e.preventDefault?.();
      lightboxState.dragging = true;
      lightboxState.moved = false;
      lightboxState.pointerId = e.pointerId ?? null;
      lightboxState.startX = Number(e.clientX) || 0;
      lightboxState.startY = Number(e.clientY) || 0;
      lightboxState.originTx = lightboxState.tx;
      lightboxState.originTy = lightboxState.ty;
      try { mediaLightboxImgEl.setPointerCapture?.(e.pointerId); } catch {}
      applyLightboxTransform();
    });
    mediaLightboxImgEl?.addEventListener?.('pointermove', (e) => {
      if (!lightboxState.dragging) return;
      if (lightboxState.pointerId !== null && e.pointerId !== undefined && e.pointerId !== lightboxState.pointerId) return;
      const dx = (Number(e.clientX) || 0) - lightboxState.startX;
      const dy = (Number(e.clientY) || 0) - lightboxState.startY;
      if (Math.hypot(dx, dy) > 5) lightboxState.moved = true;
      lightboxState.tx = lightboxState.originTx + dx;
      lightboxState.ty = lightboxState.originTy + dy;
      applyLightboxTransform();
    });
    const finishLightboxDrag = (e) => {
      if (!lightboxState.dragging) return;
      if (lightboxState.pointerId !== null && e?.pointerId !== undefined && e.pointerId !== lightboxState.pointerId) return;
      const hadMove = lightboxState.moved;
      lightboxState.dragging = false;
      lightboxState.moved = false;
      lightboxState.pointerId = null;
      if (hadMove) lightboxState.suppressClick = true;
      applyLightboxTransform();
    };
    mediaLightboxImgEl?.addEventListener?.('pointerup', finishLightboxDrag);
    mediaLightboxImgEl?.addEventListener?.('pointercancel', finishLightboxDrag);
    mediaLightboxImgEl?.addEventListener?.('error', () => {
      const lb = $('media-lightbox');
      if (!lb || lb.hidden || !lightboxState.fallbackToSidebarOnError || !lightboxState.filePath) return;
      const targetPath = lightboxState.filePath;
      lightboxState.fallbackToSidebarOnError = false;
      closeMediaLightbox();
      if (typeof openFilePreviewModal === 'function') {
        void openFilePreviewModal(targetPath, 0);
      }
    });
    $('media-lightbox-stage')?.addEventListener?.('wheel', (e) => {
      const lb = $('media-lightbox');
      if (!lb || lb.hidden) return;
      e.preventDefault?.();
      const factor = (Number(e.deltaY) || 0) < 0 ? 1.15 : (1 / 1.15);
      setLightboxScale((lightboxState.scale || 1) * factor);
    }, { passive: false });
    msgEl.addEventListener('click', (e) => {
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
        const rawIdx = parseNonNegativeInt(msgCopyBtn.dataset?.msgCopyIdx ?? msgCopyBtn.getAttribute?.('data-msg-copy-idx'));
        const msgObj = rawIdx !== null ? sessionMsgsByIndex.get(rawIdx) : null;
        let copyTxt = msgObj ? resolveCopyableMessageText(msgObj) : '';
        if (!copyTxt) {
          let msgNode = msgCopyBtn.closest?.('.msg.assistant') || msgCopyBtn.closest?.('.msg-user-group')?.querySelector?.('.msg.user') || null;
          if (!msgNode) {
            let prev = msgCopyBtn.closest?.('.msg-actions')?.previousElementSibling || msgCopyBtn.previousElementSibling;
            while (prev && prev.classList?.contains('fold-bar')) {
              prev = prev.previousElementSibling;
            }
            msgNode = prev;
          }
          const bodyNode = msgNode?.querySelector?.('.md-body') || msgNode;
          if (bodyNode && typeof bodyNode.cloneNode === 'function') {
            const cloned = bodyNode.cloneNode(true);
            cloned.querySelectorAll?.('.code-copy-bar, .fold-bar, .msg-actions').forEach((el) => el.remove());
            copyTxt = String(cloned.textContent || '').trim();
          } else {
            copyTxt = String(bodyNode?.textContent || '').trim();
          }
        }
        void copyTextToClipboard(copyTxt).then((ok) => {
          flashCopyButtonState(msgCopyBtn, ok, '复制');
        });
        return;
      }
      const msgEditBtn = e.target?.closest?.('.msg-edit-btn');
      if (msgEditBtn) {
        e.preventDefault();
        e.stopPropagation();
        const rawIdx = parseNonNegativeInt(msgEditBtn.dataset?.msgEditIdx ?? msgEditBtn.getAttribute?.('data-msg-edit-idx'));
        const rawStepIdx = parseNonNegativeInt(msgEditBtn.dataset?.stepIdx ?? msgEditBtn.getAttribute?.('data-step-idx'));
        if (rawIdx !== null && typeof openInlineMsgEdit === 'function') {
          openInlineMsgEdit(rawIdx, rawStepIdx);
        }
        return;
      }
      const msgRecallBtn = e.target?.closest?.('.msg-recall-btn');
      if (msgRecallBtn) {
        e.preventDefault();
        e.stopPropagation();
        const rawIdx = parseNonNegativeInt(msgRecallBtn.dataset?.msgRecallIdx ?? msgRecallBtn.getAttribute?.('data-msg-recall-idx'));
        const rawStepIdx = parseNonNegativeInt(msgRecallBtn.dataset?.stepIdx ?? msgRecallBtn.getAttribute?.('data-step-idx'));
        if (rawIdx !== null && typeof openRecallMsgDialog === 'function') {
          openRecallMsgDialog(rawIdx, rawStepIdx);
        }
        return;
      }
      const recalledReeditBtn = e.target?.closest?.('.msg-recalled-reedit-btn');
      if (recalledReeditBtn) {
        e.preventDefault();
        e.stopPropagation();
        const targetConv = recalledReeditBtn.dataset?.recalledConv || recalledReeditBtn.getAttribute?.('data-recalled-conv') || '';
        if (typeof handleRecalledNoticeReedit === 'function') {
          handleRecalledNoticeReedit(targetConv);
        }
        return;
      }
      const recalledDismissBtn = e.target?.closest?.('.msg-recalled-dismiss-btn');
      if (recalledDismissBtn) {
        e.preventDefault();
        e.stopPropagation();
        const targetConv = recalledDismissBtn.dataset?.recalledConv || recalledDismissBtn.getAttribute?.('data-recalled-conv') || '';
        if (typeof clearRecalledMessageNotice === 'function') {
          clearRecalledMessageNotice(targetConv, { rerender: true });
        }
        return;
      }
      const foldBtn = e.target?.closest?.('.fold-btn[data-fold-key]');
      if (foldBtn) {
        e.preventDefault();
        e.stopPropagation();
        const key = foldBtn.dataset.foldKey;
        const kind = foldBtn.dataset.foldKind || 'markdown';
        const lineCount = Number(foldBtn.dataset.foldLines || 0);
        const bar = foldBtn.closest('.fold-bar');
        const target = bar?.previousElementSibling;
        if (target && key) {
          const nextCollapsed = !target.classList.contains('foldable-collapsed');
          const nextState = nextCollapsed ? 'collapsed' : 'expanded';
          foldStateMap.set(key, nextState);
          target.classList.toggle('foldable-collapsed', nextCollapsed);
          foldBtn.setAttribute('aria-expanded', nextCollapsed ? 'false' : 'true');
          foldBtn.textContent = formatMobileFoldLabel(kind, nextCollapsed, lineCount);
          if (nextCollapsed) {
            try {
              const msgRect = msgEl.getBoundingClientRect?.();
              const tRect = target.getBoundingClientRect?.();
              if (msgRect && tRect && tRect.top < msgRect.top) {
                target.scrollIntoView?.({ block: 'nearest' });
              }
            } catch {}
          }
          if (typeof syncFloatingScrollBtns === 'function') syncFloatingScrollBtns();
        }
        return;
      }
      if (e.target?.closest?.('#empty-open-drawer-btn')) {
        $('btn-drawer')?.click?.();
        return;
      }
      if (e.target?.closest?.('#empty-retry-snap-btn')) {
        if (typeof fetchSnapshot === 'function') {
          showToast('正在重新读取对话…');
          void fetchSnapshot({ manualRetry: true });
        }
        return;
      }
      const img = e.target?.closest?.('.msg-att-img, .md-inline-img');
      if (img) {
        openMediaLightbox(
          img.dataset?.previewSrc || img.getAttribute?.('data-preview-src') || img.src || img.getAttribute?.('src'),
          img.alt || img.getAttribute?.('alt') || ''
        );
        return;
      }
      const fileLink = e.target?.closest?.('.md-file-link, .msg-att-file');
      const targetPath = fileLink ? String(fileLink.dataset?.filePath || fileLink.getAttribute?.('data-file-path') || '') : '';
      if (fileLink && targetPath) {
        e.preventDefault();
        if (isRasterImageFilePath(targetPath)) {
          const fileName = targetPath.split(/[\/]/).pop() || '图片预览';
          openMediaLightbox(buildRemoteMediaUrl(targetPath), fileName, {
            filePath: targetPath,
            showSidebarBtn: true,
            fallbackToSidebarOnError: true
          });
          return;
        }
        const targetLine = Number(fileLink.dataset?.fileLine || fileLink.getAttribute?.('data-file-line') || 0);
        void openFilePreviewModal(targetPath, targetLine);
      }
    });

    const FV_WIDTH_STORAGE_KEY = 'ag_remote_fv_width_v1';
    const FV_OPEN_STORAGE_KEY = 'ag_remote_fv_open_v1';
    const FV_DEFAULT_WIDTH = 420;
    const FV_MIN_WIDTH = 300;
    const FV_MAX_WIDTH = 680;
    const fvWinRef = typeof window !== 'undefined' ? window : null;
    const fvDocRef = typeof document !== 'undefined' ? document : null;

    function clampFvSidebarWidth(raw) {
      if (raw === null || raw === undefined || typeof raw === 'boolean') return FV_DEFAULT_WIDTH;
      if (typeof raw === 'string' && raw.trim() === '') return FV_DEFAULT_WIDTH;
      const n = Math.round(Number(raw));
      if (!Number.isFinite(n)) return FV_DEFAULT_WIDTH;
      return Math.max(FV_MIN_WIDTH, Math.min(FV_MAX_WIDTH, n));
    }

    function readStoredFvSidebarWidth() {
      try {
        const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(FV_WIDTH_STORAGE_KEY) : null;
        return clampFvSidebarWidth(raw);
      } catch {
        return FV_DEFAULT_WIDTH;
      }
    }

    function readStoredFvOpenPref() {
      try {
        const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(FV_OPEN_STORAGE_KEY) : null;
        if (raw === '0') return false;
        if (raw === '1') return true;
        return null;
      } catch {
        return null;
      }
    }

    const fvState = {
      tab: 'tree',
      curDir: '',
      activeRoot: '',
      showRootList: false,
      contextKey: '',
      reqSeq: 0,
      viewingFile: false,
      returnTab: 'tree',
      previewItem: null,
      previewMode: 'render',
      sandboxRefreshNonce: 0,
      sidebarWidth: readStoredFvSidebarWidth(),
      autoDockInitialized: false,
      openedExplicitly: false,
      userClosedDesktop: readStoredFvOpenPref() === false
    };

    function applyFvSidebarWidth(rawPx, persist = false) {
      const w = clampFvSidebarWidth(rawPx);
      fvState.sidebarWidth = w;
      const bd = $('file-viewer-backdrop');
      if (bd?.style?.setProperty) bd.style.setProperty('--fv-sidebar-w', w + 'px');
      else if (bd?.style) bd.style.width = w + 'px';
      fvDocRef?.documentElement?.style?.setProperty?.('--fv-sidebar-w', w + 'px');
      if (persist) {
        try { if (typeof localStorage !== 'undefined') localStorage.setItem(FV_WIDTH_STORAGE_KEY, String(w)); } catch {}
      }
      if (typeof syncSidebarDockLayout === 'function') syncSidebarDockLayout();
      return w;
    }
    applyFvSidebarWidth(fvState.sidebarWidth, false);

    function bumpFvRequestEpoch() {
      fvState.reqSeq = (Number(fvState.reqSeq) || 0) + 1;
      return fvState.reqSeq;
    }

    function syncFvSidebarButtonsAndA11y() {
      const bd = $('file-viewer-backdrop');
      const isOpen = Boolean(bd && !bd.hidden);
      const isDocked = isRightSidebarDocked();
      $('btn-files-panel')?.classList?.toggle?.('active', isOpen);
      $('btn-files-panel')?.setAttribute?.('aria-expanded', isOpen ? 'true' : 'false');
      const closeBtn = $('fv-close-btn');
      if (closeBtn) {
        closeBtn.textContent = isDocked ? '⇥ 收起' : '✕ 关闭';
        closeBtn.title = isDocked ? '收起右侧常驻预览边栏' : '关闭预览抽屉';
      }
      fvDocRef?.body?.classList?.toggle?.('fv-docked-open', Boolean(isOpen && isDocked));
      syncDockToggleButtonsUi();
    }

    function formatMediaDuration(rawSec) {
      const total = Math.floor(Number(rawSec) || 0);
      if (!Number.isFinite(total) || total <= 0) return '';
      const h = Math.floor(total / 3600);
      const m = Math.floor((total % 3600) / 60);
      const s = total % 60;
      const pad2 = (n) => (n < 10 ? '0' + n : String(n));
      return h > 0 ? (h + ':' + pad2(m) + ':' + pad2(s)) : (pad2(m) + ':' + pad2(s));
    }
    function stopFvActiveMediaPlayback() {
      const body = $('fv-body');
      if (!body) return;
      const mediaEls = Array.from(body.querySelectorAll?.('video, audio') || []);
      for (const el of mediaEls) {
        try { if (typeof el.pause === 'function') el.pause(); } catch {}
        try { el.removeAttribute?.('src'); } catch {}
        try { if (typeof el.load === 'function') el.load(); } catch {}
      }
    }
    function destroyFvSandboxIframes() {
      stopFvActiveMediaPlayback();
      const body = $('fv-body');
      if (!body) return;
      const frames = Array.from(body.querySelectorAll?.('iframe') || []);
      if (!frames.length) return;
      for (const f of frames) {
        try { f.removeAttribute?.('srcdoc'); f.removeAttribute?.('src'); } catch {}
        const wrap = f.closest?.('.fv-sandbox-wrap');
        if (wrap && typeof wrap.remove === 'function') wrap.remove();
        else if (wrap && wrap.parentElement && typeof wrap.parentElement.removeChild === 'function') wrap.parentElement.removeChild(wrap);
        else if (typeof f.remove === 'function') f.remove();
      }
      if ((body.querySelectorAll?.('iframe') || []).length > 0) {
        body.innerHTML = '';
      }
    }

    function closeFileViewerModal() {
      bumpFvRequestEpoch();
      destroyFvSandboxIframes();
      const bd = $('file-viewer-backdrop');
      if (bd) bd.hidden = true;
      fvState.openedExplicitly = false;
      if (isRightSidebarDocked()) {
        fvState.userClosedDesktop = true;
        try { if (typeof localStorage !== 'undefined') localStorage.setItem(FV_OPEN_STORAGE_KEY, '0'); } catch {}
      }
      syncSidebarDockLayout();
    }

    function openFvWorkbenchContainer() {
      const bd = $('file-viewer-backdrop');
      if (!bd) return false;
      const btwBd = $('btw-backdrop');
      if (btwBd && !btwBd.hidden && typeof closeBtwPanel === 'function') closeBtwPanel();
      const agentsBd = $('agents-backdrop');
      if (agentsBd && !agentsBd.hidden && typeof closeAgentsPanel === 'function') closeAgentsPanel();
      const waitqBd = $('waitq-backdrop');
      if (waitqBd && !waitqBd.hidden && typeof closeWaitqPanel === 'function') closeWaitqPanel();
      bd.hidden = false;
      fvState.openedExplicitly = true;
      if (isRightSidebarDocked()) {
        fvState.userClosedDesktop = false;
        try { if (typeof localStorage !== 'undefined') localStorage.setItem(FV_OPEN_STORAGE_KEY, '1'); } catch {}
      }
      applyFvSidebarWidth(fvState.sidebarWidth, false);
      syncSidebarDockLayout();
      if (fvState.tab === 'preview' && fvState.previewItem && fvState.previewMode !== 'source' && !$('fv-body')?.querySelector?.('iframe')) {
        if (fvState.previewItem.kind === 'html' || fvState.previewItem.kind === 'svg') {
          renderFvPreviewCurrentItem();
        }
      }
      return true;
    }

    function maybeAutoDockWidePreviewSidebar() {
      if (!isWideDesktopWorkbench() || !isRightSidebarDocked()) {
        const bd = $('file-viewer-backdrop');
        if (bd && !bd.hidden && !fvState.openedExplicitly) {
          bumpFvRequestEpoch();
          destroyFvSandboxIframes();
          bd.hidden = true;
          fvState.autoDockInitialized = false;
          syncSidebarDockLayout();
        }
        return false;
      }
      if (!latestSnap) {
        return false;
      }
      if (fvState.autoDockInitialized) return false;
      fvState.autoDockInitialized = true;
      if (fvState.userClosedDesktop) {
        syncSidebarDockLayout();
        return false;
      }
      const btwOpen = Boolean(btwPanelOpen && $('btw-backdrop') && !$('btw-backdrop').hidden);
      const agentsOpen = Boolean(agentsPanelOpen && $('agents-backdrop') && !$('agents-backdrop').hidden);
      const waitqOpen = Boolean(waitqPanelOpen && $('waitq-backdrop') && !$('waitq-backdrop').hidden);
      if (btwOpen || agentsOpen || waitqOpen) {
        syncSidebarDockLayout();
        return false;
      }
      const bd = $('file-viewer-backdrop');
      if (!bd) return false;
      if (bd.hidden) {
        bd.hidden = false;
        fvState.openedExplicitly = false;
        applyFvSidebarWidth(fvState.sidebarWidth, false);
        syncSidebarDockLayout();
        ensureFvContextFresh();
        void loadProjectTreeView('');
        return true;
      }
      syncSidebarDockLayout();
      return false;
    }

    function trimTrailingSlashes(raw) {
      let s = String(raw || '').trim();
      while (s.length > 1 && s.endsWith('/')) s = s.slice(0, -1);
      return s;
    }
    function resolveCurrentProjectWorkspacePaths() {
      const snap = latestSnap;
      if (!snap) return [];
      const rawCurPid = String(snap.currentProjectId || '').trim();
      if (rawCurPid === 'ungrouped' || rawCurPid === 'outside-of-project' || rawCurPid === 'standalone') {
        return Array.isArray(snap.currentWorkspacePaths)
          ? snap.currentWorkspacePaths.map((p) => trimTrailingSlashes(p)).filter(Boolean)
          : [];
      }
      const pid = normalizeProjectId(snap.currentProjectId);
      const projs = Array.isArray(snap.projects) ? snap.projects : [];
      const matched = pid ? projs.find((p) => p && p.id === pid) : null;
      const rawList = [];
      if (Array.isArray(snap.currentWorkspacePaths) && snap.currentWorkspacePaths.length > 0) {
        rawList.push(...snap.currentWorkspacePaths);
      } else if (Array.isArray(matched?.workspacePaths) && matched.workspacePaths.length > 0) {
        rawList.push(...matched.workspacePaths);
      } else if (matched?.path || matched?.workspacePath) {
        rawList.push(matched.path || matched.workspacePath);
      } else if (pid && snap.currentProjectPath) {
        rawList.push(snap.currentProjectPath);
      }
      const seen = new Set();
      const out = [];
      for (const item of rawList) {
        const clean = trimTrailingSlashes(item);
        if (!clean || seen.has(clean)) continue;
        seen.add(clean);
        out.push(clean);
      }
      return out;
    }
    function resolveCurrentProjectRootDir() {
      const list = resolveCurrentProjectWorkspacePaths();
      return list[0] || '';
    }
    function isPathInsideWorkspaceRoot(targetPath, rootPath) {
      const t = trimTrailingSlashes(targetPath);
      const r = trimTrailingSlashes(rootPath);
      if (!t || !r) return false;
      return t === r || t.startsWith(r + '/');
    }
    function formatWorkspaceChipLabel(wsPath, allPaths) {
      const clean = trimTrailingSlashes(wsPath);
      const parts = clean.split('/').filter(Boolean);
      const base = parts[parts.length - 1] || clean;
      const dupCount = (allPaths || []).filter((p) => {
        const sp = trimTrailingSlashes(p).split('/').filter(Boolean);
        return (sp[sp.length - 1] || p) === base;
      }).length;
      if (dupCount > 1 && parts.length >= 2) {
        return parts[parts.length - 2] + '/' + base;
      }
      return base;
    }
    function syncFvPersistentWsBar(customRoots) {
      const bar = $('fv-ws-persistent-bar');
      if (!bar) return;
      const roots = Array.isArray(customRoots) && customRoots.length > 0
        ? customRoots
        : resolveCurrentProjectWorkspacePaths();
      if (!Array.isArray(roots) || roots.length <= 1) {
        bar.hidden = true;
        bar.innerHTML = '';
        return;
      }
      bar.hidden = false;
      const curActRoot = String(fvState.activeRoot || '').trim();
      const curDir = String(fvState.curDir || '').trim();
      const isOverview = Boolean(fvState.showRootList || (!curActRoot && !curDir));
      bar.innerHTML =
        '<button class="fv-ws-chip fv-ws-top-all' + (isOverview ? ' active' : '') + '" id="fv-ws-top-all" type="button">全部 (' + roots.length + ')</button>'
        + roots.map((wr) => {
          const isAct = !isOverview && (curActRoot ? (wr === curActRoot) : isPathInsideWorkspaceRoot(curDir, wr));
          return '<button class="fv-ws-chip fv-ws-top-switch' + (isAct ? ' active' : '') + '" type="button" data-ws-root="' + esc(wr) + '" title="' + esc(wr) + '">'
            + '📁 ' + esc(formatWorkspaceChipLabel(wr, roots))
            + '</button>';
        }).join('');
      bar.querySelector('#fv-ws-top-all')?.addEventListener('click', () => {
        renderWorkspaceRootsOverview(roots);
      });
      bar.querySelectorAll('.fv-ws-top-switch').forEach((chip) => {
        chip.addEventListener('click', () => {
          const root = chip.getAttribute('data-ws-root') || chip.dataset?.wsRoot || '';
          if (!root) return;
          fvState.activeRoot = root;
          fvState.curDir = root;
          fvState.showRootList = false;
          void loadProjectTreeView(root, { workspaceRoot: root });
        });
      });
    }
    function syncFvChrome() {
      const tabsEl = $('fv-tabs');
      const backBtn = $('fv-back-btn');
      const toolbarEl = $('fv-preview-toolbar');
      if (tabsEl) tabsEl.hidden = false;
      if (backBtn) backBtn.hidden = !(fvState.tab === 'preview' && fvState.viewingFile);
      if (toolbarEl && fvState.tab !== 'preview') {
        toolbarEl.hidden = true;
        toolbarEl.innerHTML = '';
      }
      $('fv-tab-tree')?.classList.toggle('active', fvState.tab === 'tree');
      $('fv-tab-changes')?.classList.toggle('active', fvState.tab === 'changes');
      $('fv-tab-preview')?.classList.toggle('active', fvState.tab === 'preview');
      syncFvPersistentWsBar();
      syncFvSidebarButtonsAndA11y();
    }
    function computeFvContextKey() {
      const cid = String(latestSnap?.activeConversationId || latestSnap?.sessionId || selectedConversationId || '').trim();
      const pid = String(latestSnap?.currentProjectId || '').trim();
      const wsSig = resolveCurrentProjectWorkspacePaths().join(';');
      return cid + '|' + pid + '|' + wsSig;
    }
    function resetFvDirectoryContext(forceOverviewForMulti = false) {
      bumpFvRequestEpoch();
      const wsPaths = resolveCurrentProjectWorkspacePaths();
      const nextKey = computeFvContextKey();
      if (fvState.previewItem && fvState.previewItem.contextKey !== nextKey) {
        fvState.previewItem = null;
      }
      fvState.contextKey = nextKey;
      if (wsPaths.length === 1) {
        fvState.activeRoot = wsPaths[0];
        fvState.curDir = wsPaths[0];
        fvState.showRootList = false;
      } else if (wsPaths.length > 1) {
        fvState.activeRoot = '';
        fvState.curDir = '';
        fvState.showRootList = true;
      } else {
        fvState.activeRoot = '';
        fvState.curDir = '';
        fvState.showRootList = false;
      }
      if (forceOverviewForMulti && wsPaths.length > 1) {
        fvState.showRootList = true;
        fvState.curDir = '';
        fvState.activeRoot = '';
      }
    }
    function ensureFvContextFresh() {
      const nextKey = computeFvContextKey();
      const wsPaths = resolveCurrentProjectWorkspacePaths();
      const curValid = Boolean(fvState.curDir && wsPaths.some((r) => isPathInsideWorkspaceRoot(fvState.curDir, r)));
      if (fvState.contextKey !== nextKey || (fvState.curDir && !curValid)) {
        resetFvDirectoryContext(false);
        return true;
      }
      return false;
    }
    function syncFvModalOnContextChange() {
      fvState.previewItem = null;
      const fvBd = $('file-viewer-backdrop');
      if (!fvBd || fvBd.hidden) {
        destroyFvSandboxIframes();
        fvState.viewingFile = false;
        fvState.tab = 'tree';
        fvState.returnTab = 'tree';
        syncFvSidebarButtonsAndA11y();
        return;
      }
      const rawTarget = (fvState.viewingFile || fvState.tab === 'preview') ? (fvState.returnTab || 'tree') : (fvState.tab || 'tree');
      const targetTab = rawTarget === 'changes' ? 'changes' : 'tree';
      fvState.viewingFile = false;
      fvState.tab = targetTab;
      syncFvChrome();
      if (targetTab === 'changes') {
        void loadSessionChangesView();
      } else {
        void loadProjectTreeView('');
      }
    }
    function renderCodeWithLineNumbers(text, hlLine) {
      const lines = String(text || '').split(/\r?\n/);
      return '<pre class="fv-code">' + lines.map((ln, idx) => {
        const n = idx + 1;
        const isHl = hlLine > 0 && n === hlLine;
        return '<span class="fv-code-line' + (isHl ? ' hl' : '') + '" data-ln="' + n + '"><span class="fv-ln">' + n + '</span>' + esc(ln) + '</span>';
      }).join('\n') + '</pre>';
    }
    function renderUnifiedDiffHtml(diffText) {
      const lines = String(diffText || '').split(/\r?\n/);
      return '<pre class="fv-code">' + lines.map((ln) => {
        const cls = ln.startsWith('+') && !ln.startsWith('+++') ? ' fv-diff-add'
          : (ln.startsWith('-') && !ln.startsWith('---') ? ' fv-diff-del'
            : (ln.startsWith('@@') || ln.startsWith('diff ') ? ' fv-diff-hdr' : ''));
        return '<span class="fv-code-line' + cls + '">' + esc(ln) + '</span>';
      }).join('\n') + '</pre>';
    }
    function buildSvgPreviewSrcdoc(svgMarkup) {
      return '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
        + '<style>html,body{margin:0;padding:12px;display:flex;align-items:center;justify-content:center;min-height:calc(100vh - 24px);background:#fff;overflow:auto}svg{max-width:100%;height:auto}</style>'
        + '</head><body>' + String(svgMarkup || '') + '</body></html>';
    }
    function scrubParentLocationSecrets() {
      try {
        const winRef = typeof fvWinRef !== 'undefined' ? fvWinRef : (typeof window !== 'undefined' ? window : null);
        if (!winRef || !winRef.location) return true;
        const loc = winRef.location;
        const hasSearchOrHash = Boolean((loc.search && loc.search.length > 0) || (loc.hash && loc.hash.length > 0));
        if (hasSearchOrHash && winRef.history && typeof winRef.history.replaceState === 'function') {
          winRef.history.replaceState(null, '', loc.pathname || '/');
        }
        const combined = String(loc.href || '') + ' ' + String(loc.search || '') + ' ' + String(loc.hash || '');
        const activeTok = String(pairState?.token || urlToken || '').trim();
        if (activeTok && combined.includes(activeTok)) return false;
        if (/[?#&](?:token|passcode|endpoints|spd)=/i.test(combined)) return false;
        return true;
      } catch {
        return false;
      }
    }
    const SANDBOX_HOST_TOKEN_FALLBACKS = __AG_SANDBOX_HOST_TOKEN_FALLBACKS__;
    function getSandboxEffectiveTheme() {
      try {
        const docEl = typeof document !== 'undefined' ? document.documentElement : null;
        if (docEl && typeof docEl.getAttribute === 'function') {
          const attr = docEl.getAttribute('data-theme');
          if (attr === 'light' || attr === 'dark') return attr;
        }
      } catch {}
      return 'dark';
    }
    function buildSandboxThemeBridgeHtml() {
      const effective = getSandboxEffectiveTheme();
      const isLight = effective === 'light';
      const fb = (typeof SANDBOX_HOST_TOKEN_FALLBACKS !== 'undefined' && SANDBOX_HOST_TOKEN_FALLBACKS[effective]) || {};
      const docEl = typeof document !== 'undefined' ? document.documentElement : null;
      let cs = null;
      try {
        if (docEl && typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
          cs = window.getComputedStyle(docEl);
        }
      } catch {}
      const pickHost = (hostVar, extraFallback = '') => {
        try {
          if (cs && typeof cs.getPropertyValue === 'function') {
            const liveVal = String(cs.getPropertyValue(hostVar) || '').trim();
            if (liveVal && !/[;{}<>]/.test(liveVal)) return liveVal;
          }
        } catch {}
        return String(fb[hostVar] || extraFallback || '').trim();
      };
      const tokenPairs = [
        ['--background', pickHost('--bg')],
        ['--content', pickHost('--card')],
        ['--card', pickHost('--card')],
        ['--sidebar', pickHost('--sidebar-bg')],
        ['--card-border', pickHost('--border-subtle')],
        ['--border', pickHost('--border')],
        ['--foreground', pickHost('--fg')],
        ['--muted-foreground', pickHost('--muted')],
        ['--placeholder', pickHost('--placeholder')],
        ['--code-foreground', pickHost('--fg-secondary')],
        ['--primary', pickHost('--accent')],
        ['--primary-foreground', pickHost(isLight ? '--user-fg' : '--send-ready-fg')],
        ['--secondary', pickHost('--card2')],
        ['--secondary-foreground', pickHost('--fg')],
        ['--accent', pickHost('--accent')],
        ['--link', pickHost('--accent-fg')],
        ['--success', pickHost('--green')],
        ['--warning', pickHost('--amber')],
        ['--error', pickHost('--red')],
        ['--chart-1', pickHost('--accent')],
        ['--chart-2', pickHost('--accent-fg')],
        ['--chart-3', pickHost('--green')],
        ['--chart-4', pickHost('--perm-review')],
        ['--chart-5', pickHost('--amber')],
        ['--chart-6', pickHost('--unread-dot')]
      ];
      const vars = tokenPairs.map(([k, v]) => k + ':' + v + ';').join('');
      const bridgeCss = '<style data-ag-embed-theme="1">:root{' + vars + '}html{color-scheme:' + (isLight ? 'light' : 'dark') + ';background:var(--background);padding:12px;box-sizing:border-box;}body{margin:0;color:var(--foreground);font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text","Segoe UI",Roboto,sans-serif;font-size:14px;line-height:1.5;}</style>';
      const bridgeJs = '<script>(function(){try{var d=document.documentElement;if(d){d.setAttribute("data-theme",' + JSON.stringify(effective) + ');' + (isLight ? 'd.classList.add("light");' : 'd.classList.remove("light");') + '}}catch{}})();<' + '/script>';
      return bridgeCss + bridgeJs;
    }
    let sandboxTailwindScriptText = '';
    let sandboxTailwindFetchPromise = null;
    async function ensureSandboxTailwindInlineScript() {
      if (sandboxTailwindScriptText) return sandboxTailwindScriptText;
      if (sandboxTailwindFetchPromise) return await sandboxTailwindFetchPromise;
      sandboxTailwindFetchPromise = (async () => {
        try {
          const headers = typeof authHeaders === 'function' ? authHeaders() : {};
          const url = (typeof apiBase === 'string' ? apiBase : '') + '/api/sandbox-tailwind';
          const res = typeof fetchWithTimeout === 'function'
            ? await fetchWithTimeout(url, { headers, cache: 'force-cache' }, 4500)
            : await fetch(url, { headers, cache: 'force-cache' });
          if (!res || !res.ok) return '';
          const txt = await res.text();
          if (txt && txt.length <= 2 * 1024 * 1024 && !/^\s*</.test(txt)) {
            sandboxTailwindScriptText = txt;
          }
          return sandboxTailwindScriptText;
        } catch {
          return '';
        } finally {
          sandboxTailwindFetchPromise = null;
        }
      })();
      return await sandboxTailwindFetchPromise;
    }
    function injectSandboxIsolatedBase(rawHtml, kind, opts = null) {
      let cleaned = String(rawHtml || '').replace(/<base\b[^>]*>/gi, '');
      if (kind !== 'svg' && opts && opts.tailwindInlineScript) {
        const safeTwJs = String(opts.tailwindInlineScript).replace(/<\/script/gi, '<\\/scr' + 'ipt');
        cleaned = cleaned.replace(
          /<script\b[^>]*\bsrc\s*=\s*(?:"https:\/\/www\.gstatic\.com\/antigravity\/web\/dev\/tailwindcss\.min\.js"|'https:\/\/www\.gstatic\.com\/antigravity\/web\/dev\/tailwindcss\.min\.js')[^>]*>\s*<\/script>/gi,
          () => '<script>' + safeTwJs + '<' + '/script>'
        );
      }
      const cspPolicy = kind === 'svg'
        ? "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; script-src 'none'; connect-src 'none'; form-action 'none'; base-uri 'none'"
        : "default-src 'none'; script-src 'unsafe-inline' https://www.gstatic.com/antigravity/; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; form-action 'none'; base-uri 'none'";
      const bridgeHead = kind === 'svg' ? '' : buildSandboxThemeBridgeHtml();
      const metaTag = '<meta http-equiv="Content-Security-Policy" content="' + cspPolicy + '">' + bridgeHead;
      let pos = 0;
      const len = cleaned.length;
      while (pos < len) {
        while (pos < len && /\s/.test(cleaned[pos])) pos += 1;
        if (cleaned.slice(pos, pos + 4) === '<!--') {
          const endC = cleaned.indexOf('-->', pos + 4);
          if (endC < 0) break;
          pos = endC + 3;
          continue;
        }
        const dt = /^<!doctype\b[^>]*>/i.exec(cleaned.slice(pos));
        if (dt) {
          pos += dt[0].length;
          continue;
        }
        break;
      }
      const tail = cleaned.slice(pos);
      const headOpen = /^((?:\s|<\!--[\s\S]*?-->)*<head\b[^>]*>)/i.exec(tail);
      if (headOpen) {
        return cleaned.slice(0, pos) + headOpen[1] + metaTag + tail.slice(headOpen[1].length);
      }
      const htmlOpen = /^((?:\s|<\!--[\s\S]*?-->)*<html\b[^>]*>)/i.exec(tail);
      if (htmlOpen) {
        const afterHtml = tail.slice(htmlOpen[1].length);
        const nestedHead = /^((?:\s|<\!--[\s\S]*?-->)*<head\b[^>]*>)/i.exec(afterHtml);
        if (nestedHead) {
          return cleaned.slice(0, pos) + htmlOpen[1] + nestedHead[1] + metaTag + afterHtml.slice(nestedHead[1].length);
        }
        return cleaned.slice(0, pos) + htmlOpen[1] + '<head>' + metaTag + '</head>' + afterHtml;
      }
      return cleaned.slice(0, pos) + '<head>' + metaTag + '</head>' + tail;
    }
    function mountIsolatedSandboxIframe(containerEl, item) {
      if (!containerEl || !item) return null;
      const urlClean = scrubParentLocationSecrets();
      containerEl.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'fv-sandbox-wrap';
      wrap.setAttribute('data-sandbox-kind', item.kind === 'svg' ? 'svg' : 'html');
      const frame = document.createElement('iframe');
      frame.className = 'fv-sandbox-iframe';
      // 严禁授予同源权限，强制 opaque null origin 隔离父页面 localStorage / Cookie / 鉴权口令；SVG 彻底禁用脚本
      frame.setAttribute('sandbox', item.kind === 'svg' ? '' : 'allow-scripts');
      frame.setAttribute('referrerpolicy', 'no-referrer');
      frame.setAttribute('title', String(item.name || 'HTML') + ' 沙盒预览');
      frame.setAttribute('data-sandbox-nonce', String(fvState.sandboxRefreshNonce || 0));
      frame.setAttribute('data-url-scrubbed', urlClean ? '1' : '0');
      const rawDoc = item.kind === 'svg' ? buildSvgPreviewSrcdoc(item.content || '') : String(item.content || '');
      const inlineTw = (urlClean && item.kind === 'html' && (item.tailwindInlineScript || sandboxTailwindScriptText))
        ? String(item.tailwindInlineScript || sandboxTailwindScriptText)
        : '';
      const isolatedDoc = injectSandboxIsolatedBase(rawDoc, item.kind, inlineTw ? { tailwindInlineScript: inlineTw } : null);
      if (urlClean) {
        try { frame.srcdoc = isolatedDoc; } catch {}
        frame.setAttribute('srcdoc', isolatedDoc);
      } else {
        // 极端环境若 history.replaceState 被阻断导致父 URL 仍含口令参数，自动降级至独立 data: 文档彻底切断 srcdoc baseURI 继承
        const dataUri = 'data:text/html;charset=utf-8,' + encodeURIComponent(isolatedDoc);
        try { frame.src = dataUri; } catch {}
        frame.setAttribute('src', dataUri);
      }
      wrap.appendChild(frame);
      containerEl.appendChild(wrap);
      return frame;
    }
    function estimateEmbeddedSvgHeightPx(svgCode, containerWidthPx = 0) {
      const s = String(svgCode || '');
      const cw = (Number(containerWidthPx) > 0 && Number.isFinite(Number(containerWidthPx)))
        ? Math.max(240, Math.min(820, Number(containerWidthPx)))
        : 640;
      const vb = /viewBox\s*=\s*["']\s*[-\d.]+[,\s]+[-\d.]+[,\s]+([\d.]+)[,\s]+([\d.]+)\s*["']/i.exec(s);
      if (vb) {
        const w = Number(vb[1]);
        const h = Number(vb[2]);
        if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
          const scaled = Math.round((h / w) * cw) + 28;
          return Math.max(120, Math.min(680, scaled));
        }
      }
      const wm = /<svg[^>]*\bwidth\s*=\s*["']\s*([\d.]+)(?:px)?\s*["']/i.exec(s);
      const hm = /<svg[^>]*\bheight\s*=\s*["']\s*([\d.]+)(?:px)?\s*["']/i.exec(s);
      if (wm && hm) {
        const w = Number(wm[1]);
        const h = Number(hm[1]);
        if (Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0) {
          return Math.max(120, Math.min(680, Math.round((h / w) * cw) + 28));
        }
      }
      if (hm) {
        const h = Number(hm[1]);
        if (Number.isFinite(h) && h > 0) return Math.max(120, Math.min(680, Math.round(h) + 28));
      }
      return 260;
    }
    function mountEmbeddedSvgBlocks(containerEl) {
      if (!containerEl) return 0;
      const cards = containerEl.querySelectorAll('.md-svg-card');
      if (!cards || !cards.length) return 0;
      const urlClean = scrubParentLocationSecrets();
      let mounted = 0;
      cards.forEach((card) => {
        const stage = card.querySelector('.md-svg-stage');
        const srcPre = card.querySelector('.md-svg-src');
        const rawSvg = srcPre?.querySelector('code')?.textContent || '';
        if (!stage || !rawSvg) return;
        const frame = document.createElement('iframe');
        frame.className = 'md-svg-iframe';
        frame.setAttribute('sandbox', '');
        frame.setAttribute('referrerpolicy', 'no-referrer');
        frame.setAttribute('title', 'Markdown 内嵌 SVG 沙盒预览');
        const syncHeight = (explicitWidth) => {
          const w = Number(explicitWidth) || Number(stage.clientWidth) || Number(containerEl.clientWidth) || 640;
          frame.style.height = estimateEmbeddedSvgHeightPx(rawSvg, w) + 'px';
        };
        syncHeight();
        card._syncSvgHeight = syncHeight;
        const isolatedDoc = injectSandboxIsolatedBase(buildSvgPreviewSrcdoc(rawSvg), 'svg');
        if (urlClean) {
          try { frame.srcdoc = isolatedDoc; } catch {}
          frame.setAttribute('srcdoc', isolatedDoc);
        } else {
          const dataUri = 'data:text/html;charset=utf-8,' + encodeURIComponent(isolatedDoc);
          try { frame.src = dataUri; } catch {}
          frame.setAttribute('src', dataUri);
        }
        stage.innerHTML = '';
        stage.appendChild(frame);
        if (typeof ResizeObserver === 'function') {
          try {
            const ro = new ResizeObserver((entries) => {
              const w = entries?.[0]?.contentRect?.width || stage.clientWidth || 0;
              if (w > 0) syncHeight(w);
            });
            ro.observe(stage);
          } catch {}
        }
        mounted += 1;
        card.querySelectorAll('.md-svg-tab').forEach((btn) => {
          btn.onclick = () => {
            const wantSource = btn.dataset.svgMode === 'source';
            stage.hidden = wantSource;
            if (srcPre) srcPre.hidden = !wantSource;
            card.querySelectorAll('.md-svg-tab').forEach((t) => {
              t.classList.toggle('active', t === btn);
            });
            if (!wantSource) syncHeight();
          };
        });
      });
      return mounted;
    }
    function refreshEmbeddedAgentThemes(_effectiveTheme) {
      try {
        if (typeof fvState !== 'undefined' && fvState.viewingFile && fvState.previewItem?.kind === 'html' && fvState.previewMode !== 'source') {
          if (typeof renderFvPreviewCurrentItem === 'function') renderFvPreviewCurrentItem();
        }
      } catch {}
    }
    function mountEmbeddedCarousels(containerEl) {
      if (!containerEl) return 0;
      const carousels = containerEl.querySelectorAll('.md-carousel');
      if (!carousels || !carousels.length) return 0;
      let mounted = 0;
      carousels.forEach((car) => {
        const slides = Array.from(car.querySelectorAll(':scope > .md-carousel-body > .md-carousel-slide'));
        const prevBtn = car.querySelector(':scope > .md-carousel-nav > .md-carousel-btn[data-carousel-act="prev"]');
        const nextBtn = car.querySelector(':scope > .md-carousel-nav > .md-carousel-btn[data-carousel-act="next"]');
        const dots = Array.from(car.querySelectorAll(':scope > .md-carousel-nav .md-carousel-dot'));
        if (!slides.length) return;
        let activeIdx = 0;
        const setActive = (nextIdx) => {
          const clamped = Math.max(0, Math.min(slides.length - 1, Number(nextIdx) || 0));
          activeIdx = clamped;
          car.dataset.carouselActive = String(clamped);
          slides.forEach((sl, i) => {
            const isCur = i === clamped;
            sl.hidden = !isCur;
            if (isCur && typeof sl.querySelectorAll === 'function') {
              sl.querySelectorAll('.md-svg-card').forEach((card) => {
                if (typeof card._syncSvgHeight === 'function') card._syncSvgHeight();
              });
            }
          });
          if (prevBtn) prevBtn.disabled = clamped <= 0;
          if (nextBtn) nextBtn.disabled = clamped >= slides.length - 1;
          dots.forEach((d, i) => {
            const isCur = i === clamped;
            d.classList.toggle('active', isCur);
            if (isCur) d.setAttribute('aria-current', 'true');
            else d.removeAttribute('aria-current');
          });
        };
        if (prevBtn) prevBtn.onclick = () => setActive(activeIdx - 1);
        if (nextBtn) nextBtn.onclick = () => setActive(activeIdx + 1);
        dots.forEach((d, i) => {
          d.onclick = () => setActive(i);
        });
        setActive(0);
        mounted += 1;
      });
      return mounted;
    }
    function renderFvPreviewCurrentItem() {
      stopFvActiveMediaPlayback();
      const body = $('fv-body');
      const title = $('fv-title');
      const toolbar = $('fv-preview-toolbar');
      if (!body) return;
      const item = fvState.previewItem;
      if (!item || (item.contextKey && item.contextKey !== computeFvContextKey())) {
        fvState.previewItem = null;
        fvState.viewingFile = false;
        if (toolbar) {
          toolbar.hidden = true;
          toolbar.innerHTML = '';
        }
        if (title) title.textContent = '文件预览';
        body.innerHTML = renderPanelStateHtml({
          icon: EMPTY_CHANGES_ICON_SVG,
          compact: true,
          title: '尚未选择预览文件',
          desc: '在「目录」或「产物」中点选任意代码、Markdown 文档、图片、音视频或 HTML/SVG 网页文件即可在此查看',
          actionId: 'fv-preview-go-tree',
          actionLabel: '浏览项目目录'
        });
        body.querySelector('#fv-preview-go-tree')?.addEventListener('click', () => {
          void loadProjectTreeView(fvState.showRootList ? '' : fvState.curDir, { workspaceRoot: fvState.activeRoot });
        });
        return;
      }

      if (title) title.textContent = item.name || item.path || '文件预览';
      const canToggleRender = item.kind === 'markdown' || item.kind === 'html' || item.kind === 'svg';
      const isSandboxKind = item.kind === 'html' || item.kind === 'svg';
      const isMediaKind = item.kind === 'video' || item.kind === 'audio';
      const showDownloadBtn = Boolean(item.path) && (isMediaKind || item.kind === 'binary');
      const mode = canToggleRender ? (fvState.previewMode === 'source' ? 'source' : 'render') : 'source';
      const hlLine = Number(item.hlLine) || 0;

      if (toolbar) {
        if (canToggleRender || item.path || item.kind === 'image' || isMediaKind) {
          toolbar.hidden = false;
          const jumpPillHtml = (canToggleRender && hlLine > 0 && mode === 'render')
            ? ('<button id="fv-jump-line-btn" class="fv-line-jump-pill" type="button" data-target-line="' + hlLine + '">定位第 L' + hlLine + ' 行</button>')
            : '';
          const imageFullBtnHtml = item.kind === 'image'
            ? '<button id="fv-image-fullscreen-btn" class="fv-line-jump-pill" type="button" title="全屏居中放大预览">⛶ 全屏预览</button>'
            : '';
          const downloadBtnHtml = showDownloadBtn
            ? '<a id="fv-media-download-btn" class="fv-line-jump-pill fv-media-download-link" href="' + esc(buildRemoteMediaUrl(item.path, { download: true })) + '" download="' + esc(item.name || 'file') + '" title="下载原文件">⬇ 下载</a>'
            : '';
          const segHtml = canToggleRender
            ? ('<div class="fv-seg-group" role="group" aria-label="预览模式切换">'
              + '<button id="fv-mode-render" class="fv-seg-btn' + (mode === 'render' ? ' active' : '') + '" type="button" data-fv-mode="render">预览</button>'
              + '<button id="fv-mode-source" class="fv-seg-btn' + (mode === 'source' ? ' active' : '') + '" type="button" data-fv-mode="source">源码</button>'
              + (isSandboxKind ? '<button id="fv-refresh-sandbox" class="fv-seg-btn" type="button" title="刷新沙盒预览">↻ 刷新</button>' : '')
              + '</div>')
            : '';
          toolbar.innerHTML =
            '<div class="fv-preview-meta">'
            + '<span class="fv-preview-path" title="' + esc(item.path || item.name || '') + '">' + esc(item.path || item.name || '') + '</span>'
            + jumpPillHtml
            + '</div>'
            + imageFullBtnHtml
            + downloadBtnHtml
            + segHtml;

          toolbar.querySelector('#fv-image-fullscreen-btn')?.addEventListener('click', () => {
            openMediaLightbox(buildRemoteMediaUrl(item.path), item.name || '', {
              filePath: item.path || '',
              showSidebarBtn: false
            });
          });

          toolbar.querySelector('#fv-mode-render')?.addEventListener('click', () => {
            if (fvState.previewMode === 'render') return;
            fvState.previewMode = 'render';
            renderFvPreviewCurrentItem();
          });
          toolbar.querySelector('#fv-mode-source')?.addEventListener('click', () => {
            if (fvState.previewMode === 'source') return;
            fvState.previewMode = 'source';
            renderFvPreviewCurrentItem();
          });
          toolbar.querySelector('#fv-jump-line-btn')?.addEventListener('click', () => {
            fvState.previewMode = 'source';
            renderFvPreviewCurrentItem();
          });
          toolbar.querySelector('#fv-refresh-sandbox')?.addEventListener('click', () => {
            fvState.sandboxRefreshNonce = (Number(fvState.sandboxRefreshNonce) || 0) + 1;
            fvState.previewMode = 'render';
            if (item.path) {
              void openFilePreviewModal(item.path, hlLine, { preserveReturnTab: true, forceMode: 'render' });
            } else {
              renderFvPreviewCurrentItem();
            }
          });
        } else {
          toolbar.hidden = true;
          toolbar.innerHTML = '';
        }
      }

      if (item.kind === 'image') {
        const mediaSrc = buildRemoteMediaUrl(item.path);
        body.innerHTML =
          '<div class="fv-image-stage">'
          + '<img class="fv-preview-img" src="' + esc(mediaSrc) + '" data-preview-src="' + esc(mediaSrc) + '" data-file-path="' + esc(item.path || '') + '" alt="' + esc(item.name || '') + '" title="点击全屏预览" />'
          + '<div class="fv-image-hint">点击图片可全屏居中放大预览</div>'
          + '</div>';
        return;
      }
      if (item.kind === 'video') {
        const mediaSrc = buildRemoteMediaUrl(item.path);
        const sizeLabel = formatFileSizeShort(item.size);
        body.innerHTML =
          '<div class="fv-media-stage fv-video-stage">'
          + '<video class="fv-preview-video" controls playsinline webkit-playsinline preload="metadata" src="' + esc(mediaSrc) + '"></video>'
          + '<div class="fv-media-meta">'
          + '<span>视频 · ' + esc(sizeLabel) + '</span>'
          + '<span class="fv-media-status">正在加载元信息…</span>'
          + '</div>'
          + '</div>';
        const videoEl = body.querySelector('.fv-preview-video');
        const statusEl = body.querySelector('.fv-media-status');
        if (videoEl && statusEl) {
          videoEl.addEventListener('loadedmetadata', () => {
            const parts = [];
            if (videoEl.videoWidth > 0 && videoEl.videoHeight > 0) parts.push(videoEl.videoWidth + '×' + videoEl.videoHeight);
            const dur = formatMediaDuration(videoEl.duration);
            if (dur) parts.push(dur);
            statusEl.classList.remove('is-error');
            statusEl.textContent = parts.length ? parts.join(' · ') : '就绪';
          });
          videoEl.addEventListener('error', () => {
            statusEl.classList.add('is-error');
            statusEl.textContent = '当前浏览器可能不支持该视频编码，可点击上方「下载」保存到本地播放';
          });
        }
        return;
      }
      if (item.kind === 'audio') {
        const mediaSrc = buildRemoteMediaUrl(item.path);
        const sizeLabel = formatFileSizeShort(item.size);
        body.innerHTML =
          '<div class="fv-media-stage fv-audio-stage">'
          + '<div class="fv-audio-card">'
          + '<div class="fv-audio-title">🎵 ' + esc(item.name || '音频文件') + '</div>'
          + '<div class="fv-audio-sub">音频 · ' + esc(sizeLabel) + '</div>'
          + '<audio class="fv-preview-audio" controls preload="metadata" src="' + esc(mediaSrc) + '"></audio>'
          + '<div class="fv-media-status">正在加载元信息…</div>'
          + '</div>'
          + '</div>';
        const audioEl = body.querySelector('.fv-preview-audio');
        const statusEl = body.querySelector('.fv-media-status');
        if (audioEl && statusEl) {
          audioEl.addEventListener('loadedmetadata', () => {
            const dur = formatMediaDuration(audioEl.duration);
            statusEl.classList.remove('is-error');
            statusEl.textContent = dur ? ('时长 ' + dur) : '就绪';
          });
          audioEl.addEventListener('error', () => {
            statusEl.classList.add('is-error');
            statusEl.textContent = '当前浏览器可能不支持该音频编码，可点击上方「下载」保存到本地播放';
          });
        }
        return;
      }
      if (item.kind === 'binary') {
        body.innerHTML = renderPanelStateHtml({
          icon: EMPTY_CHANGES_ICON_SVG,
          title: '暂不支持直接预览该文件',
          desc: item.error || ('该文件为二进制或体积较大 (' + formatFileSizeShort(item.size) + ')，暂不支持纯文本预览')
        });
        return;
      }
      if (item.kind === 'diff') {
        body.innerHTML = renderUnifiedDiffHtml(item.diff || '');
        return;
      }
      if (item.kind === 'markdown' && mode === 'render') {
        const itemPathStr = String(item.path || '').split(String.fromCharCode(92)).join('/');
        const lastSlash = itemPathStr.lastIndexOf('/');
        const mdBaseDir = lastSlash > 0 ? itemPathStr.slice(0, lastSlash) : '';
        const htmlContent = renderMarkdownSafe(item.content || '', 0, { enableSvgEmbed: true, baseDir: mdBaseDir });
        body.innerHTML = '<div class="md-body fv-md-preview">' + htmlContent + '</div>';
        mountEmbeddedSvgBlocks(body);
        mountEmbeddedCarousels(body);
        return;
      }
      if ((item.kind === 'html' || item.kind === 'svg') && mode === 'render') {
        mountIsolatedSandboxIframe(body, item);
        return;
      }

      body.innerHTML = renderCodeWithLineNumbers(item.content || '', hlLine);
      if (hlLine > 0) {
        const target = body.querySelector('[data-ln="' + hlLine + '"]');
        if (target && typeof target.scrollIntoView === 'function') target.scrollIntoView({ block: 'center' });
      }
    }
    async function openFilePreviewModal(filePath, hlLine = 0, previewOpts = {}) {
      const bd = $('file-viewer-backdrop');
      const body = $('fv-body');
      const title = $('fv-title');
      if (!bd || !body || !filePath) return;
      ensureFvContextFresh();
      const reqEpoch = bumpFvRequestEpoch();
      const reqContextKey = computeFvContextKey();
      const reqActiveRoot = String(fvState.activeRoot || '').trim();
      if (!previewOpts.preserveReturnTab && fvState.tab !== 'preview') {
        fvState.returnTab = fvState.tab || 'tree';
      }
      fvState.tab = 'preview';
      fvState.viewingFile = true;
      openFvWorkbenchContainer();
      syncFvChrome();
      const toolbar = $('fv-preview-toolbar');
      if (toolbar) {
        toolbar.hidden = true;
        toolbar.innerHTML = '';
      }
      if (title) title.textContent = String(filePath).split('/').pop() || filePath;
      stopFvActiveMediaPlayback();
      body.innerHTML = renderSkeletonRowsHtml(6);
      const isFileReqStale = () => (
        reqEpoch !== fvState.reqSeq ||
        computeFvContextKey() !== reqContextKey ||
        !fvState.viewingFile ||
        fvState.tab !== 'preview' ||
        Boolean($('file-viewer-backdrop')?.hidden) ||
        Boolean(reqActiveRoot && fvState.activeRoot && fvState.activeRoot !== reqActiveRoot)
      );
      const showFileErr = (errMsg) => {
        if (isFileReqStale()) return;
        body.innerHTML = renderPanelStateHtml({
          isError: true,
          title: '无法读取文件内容',
          desc: humanizeRemoteError(errMsg, '读取文件失败，请确认文件存在且处于允许访问的目录内', { context: 'file' }),
          actionId: 'fv-file-retry',
          actionLabel: '重试读取'
        });
        const retryBtn = $('fv-file-retry');
        if (retryBtn) retryBtn.addEventListener('click', () => { void openFilePreviewModal(filePath, hlLine, previewOpts); });
      };
      try {
        const res = await fetchWithTimeout((apiBase || '') + '/api/file-content?path=' + encodeURIComponent(filePath), { headers: authHeaders(), cache: 'no-store' }, 6000);
        if (isFileReqStale()) return;
        const data = await res.json().catch(() => null);
        if (isFileReqStale()) return;
        if (!res.ok || !data?.ok) {
          showFileErr(data?.error || ('HTTP ' + res.status));
          return;
        }
        const resolvedName = data.name || String(filePath).split('/').pop() || filePath;
        const resolvedPath = data.path || filePath;
        const extLow = String(data.ext || resolvedName.slice(resolvedName.lastIndexOf('.')) || '').toLowerCase();
        const isSvgFile = Boolean(data.isSvg || extLow === '.svg');
        const isHtmlFile = Boolean(data.isHtml || extLow === '.html' || extLow === '.htm');
        const isMdFile = Boolean(data.isMarkdown || extLow === '.md' || extLow === '.markdown');

        let kind = 'code';
        if (data.isImage && !isSvgFile) kind = 'image';
        else if (data.isVideo) kind = 'video';
        else if (data.isAudio) kind = 'audio';
        else if (data.isBinary || data.isTooLargeForText) kind = 'binary';
        else if (isMdFile) kind = 'markdown';
        else if (isHtmlFile) kind = 'html';
        else if (isSvgFile) kind = 'svg';

        fvState.previewItem = {
          kind,
          name: resolvedName,
          path: resolvedPath,
          contentType: String(data.contentType || ''),
          content: String(data.content || ''),
          renderedHtml: typeof data.renderedHtml === 'string' ? data.renderedHtml : '',
          size: Number(data.size) || 0,
          error: data.error || '',
          hlLine: Number(hlLine) || 0,
          contextKey: reqContextKey
        };
        if (previewOpts.forceMode === 'source' || previewOpts.forceMode === 'render') {
          fvState.previewMode = previewOpts.forceMode;
        } else if (kind === 'markdown' || kind === 'html' || kind === 'svg') {
          // Markdown（含聊天内 #L109 行号锚点）与 HTML/SVG 默认进入可视化预览，可随时一键切至源码定位行号
          fvState.previewMode = 'render';
        } else {
          fvState.previewMode = 'source';
        }
        if (kind === 'html' && fvState.previewMode !== 'source' && /https:\/\/www\.gstatic\.com\/antigravity\/web\/dev\/tailwindcss\.min\.js/i.test(fvState.previewItem.content)) {
          await ensureSandboxTailwindInlineScript();
          if (isFileReqStale()) return;
        }
        renderFvPreviewCurrentItem();
      } catch (err) {
        showFileErr(err?.message);
      }
    }
    function renderWorkspaceRootsOverview(wsPaths) {
      stopFvActiveMediaPlayback();
      const body = $('fv-body');
      const title = $('fv-title');
      if (!body) return;
      bumpFvRequestEpoch();
      fvState.tab = 'tree';
      fvState.viewingFile = false;
      fvState.showRootList = true;
      fvState.curDir = '';
      fvState.activeRoot = '';
      syncFvChrome();
      const projLabel = resolveConversationProjectName(latestSnap);
      if (title) title.textContent = projLabel ? ('项目文件 · ' + projLabel) : '项目文件';
      const rows = wsPaths.map((wp) => {
        const shortName = formatWorkspaceChipLabel(wp, wsPaths);
        return '<button class="fv-row fv-ws-root-row" type="button" data-ws-root="' + esc(wp) + '">'
          + '<span class="fv-row-name">📁 ' + esc(shortName) + '<span class="fv-row-sub">' + esc(wp) + '</span></span>'
          + '<span class="fv-row-meta">进入 ›</span>'
          + '</button>';
      }).join('');
      body.innerHTML = '<div class="fv-path-bar"><span>该项目共挂载 ' + wsPaths.length + ' 个工作区文件夹，请选择要浏览的目录</span></div>'
        + '<div class="fv-list">' + rows + '</div>';
      body.querySelectorAll('.fv-ws-root-row').forEach((btn) => {
        btn.addEventListener('click', () => {
          const root = btn.getAttribute('data-ws-root') || btn.dataset?.wsRoot || '';
          if (!root) return;
          fvState.activeRoot = root;
          fvState.curDir = root;
          fvState.showRootList = false;
          void loadProjectTreeView(root, { workspaceRoot: root });
        });
      });
    }
    async function loadProjectTreeView(targetDir, navOpts = {}) {
      stopFvActiveMediaPlayback();
      const body = $('fv-body');
      const title = $('fv-title');
      if (!body) return;
      ensureFvContextFresh();
      fvState.tab = 'tree';
      fvState.viewingFile = false;
      syncFvChrome();
      const projLabel = resolveConversationProjectName(latestSnap);
      if (title) title.textContent = projLabel ? ('项目文件 · ' + projLabel) : '项目文件';

      const wsPaths = resolveCurrentProjectWorkspacePaths();
      if (!targetDir && wsPaths.length === 0) {
        bumpFvRequestEpoch();
        fvState.curDir = '';
        fvState.activeRoot = '';
        syncFvPersistentWsBar([]);
        body.innerHTML = renderPanelStateHtml({
          icon: EMPTY_FOLDER_ICON_SVG,
          compact: true,
          title: '当前对话未关联项目文件夹',
          desc: '该对话不属于任何本地项目目录，或所属项目尚未挂载工作区文件夹'
        });
        return;
      }
      if (!targetDir && wsPaths.length > 1 && (fvState.showRootList || !fvState.curDir)) {
        renderWorkspaceRootsOverview(wsPaths);
        return;
      }

      const dirParam = targetDir || fvState.curDir || (wsPaths.length === 1 ? wsPaths[0] : '');
      let matchedRoot = String(navOpts.workspaceRoot || '').trim();
      if (!matchedRoot) {
        for (const r of wsPaths) {
          if (isPathInsideWorkspaceRoot(dirParam, r) && r.length > matchedRoot.length) {
            matchedRoot = r;
          }
        }
      }
      if (!matchedRoot && fvState.activeRoot && isPathInsideWorkspaceRoot(dirParam, fvState.activeRoot)) {
        matchedRoot = fvState.activeRoot;
      }
      if (matchedRoot) {
        fvState.activeRoot = matchedRoot;
        fvState.showRootList = false;
      }
      syncFvPersistentWsBar(wsPaths);

      const buildWsBarHtml = (roots, curActiveRoot, curDirPath) => {
        if (!Array.isArray(roots) || roots.length <= 1) return '';
        return '<div class="fv-ws-bar">'
          + '<button class="fv-ws-chip" id="fv-ws-all-btn" type="button">全部目录 (' + roots.length + ')</button>'
          + roots.map((wr) => {
            const isAct = curActiveRoot ? (wr === curActiveRoot) : isPathInsideWorkspaceRoot(curDirPath, wr);
            return '<button class="fv-ws-chip fv-ws-switch' + (isAct ? ' active' : '') + '" type="button" data-ws-root="' + esc(wr) + '" title="' + esc(wr) + '">'
              + '📁 ' + esc(formatWorkspaceChipLabel(wr, roots))
              + '</button>';
          }).join('')
          + '</div>';
      };
      const bindWsBarEvents = (roots) => {
        if (!Array.isArray(roots) || roots.length <= 1) return;
        $('fv-ws-all-btn')?.addEventListener('click', () => {
          renderWorkspaceRootsOverview(roots);
        });
        body.querySelectorAll('.fv-ws-switch').forEach((chip) => {
          chip.addEventListener('click', () => {
            const root = chip.getAttribute('data-ws-root') || chip.dataset?.wsRoot || '';
            if (!root) return;
            fvState.activeRoot = root;
            fvState.curDir = root;
            fvState.showRootList = false;
            void loadProjectTreeView(root, { workspaceRoot: root });
          });
        });
      };

      const reqEpoch = bumpFvRequestEpoch();
      const reqContextKey = computeFvContextKey();
      const reqExpectedRoot = matchedRoot;
      body.innerHTML = buildWsBarHtml(wsPaths, matchedRoot, dirParam) + renderSkeletonRowsHtml(6);
      bindWsBarEvents(wsPaths);

      const isTreeReqStale = () => (
        reqEpoch !== fvState.reqSeq ||
        computeFvContextKey() !== reqContextKey ||
        fvState.tab !== 'tree' ||
        fvState.viewingFile ||
        fvState.showRootList ||
        Boolean($('file-viewer-backdrop')?.hidden) ||
        Boolean(reqExpectedRoot && fvState.activeRoot && fvState.activeRoot !== reqExpectedRoot)
      );

      const showTreeErr = (errMsg) => {
        if (isTreeReqStale()) return;
        body.innerHTML = buildWsBarHtml(wsPaths, matchedRoot, dirParam) + renderPanelStateHtml({
          isError: true,
          title: '读取项目文件失败',
          desc: humanizeRemoteError(errMsg, '无法加载项目目录，请检查电脑端连接后重试', { context: 'file' }),
          actionId: 'fv-tree-retry',
          actionLabel: '重试加载'
        });
        bindWsBarEvents(wsPaths);
        const retryBtn = $('fv-tree-retry');
        if (retryBtn) retryBtn.addEventListener('click', () => { void loadProjectTreeView(targetDir, navOpts); });
      };
      try {
        const qParts = [];
        if (dirParam) qParts.push('dir=' + encodeURIComponent(dirParam));
        const cid = String(latestSnap?.activeConversationId || latestSnap?.sessionId || selectedConversationId || '').trim();
        const rawPid = String(latestSnap?.currentProjectId || '').trim();
        if (cid) qParts.push('conversationId=' + encodeURIComponent(cid));
        if (rawPid) qParts.push('projectId=' + encodeURIComponent(rawPid));
        if (matchedRoot) qParts.push('workspaceRoot=' + encodeURIComponent(matchedRoot));
        const qs = qParts.length ? ('?' + qParts.join('&')) : '';
        const res = await fetchWithTimeout((apiBase || '') + '/api/project-tree' + qs, { headers: authHeaders(), cache: 'no-store' }, 6000);
        if (isTreeReqStale()) return;
        const data = await res.json().catch(() => null);
        if (isTreeReqStale()) return;
        if (!res.ok || !data?.ok) {
          showTreeErr(data?.error || ('HTTP ' + res.status));
          return;
        }
        if (title) title.textContent = projLabel ? ('项目文件 · ' + projLabel) : '项目文件';
        if (data.emptyProject) {
          fvState.curDir = '';
          fvState.activeRoot = '';
          syncFvPersistentWsBar([]);
          body.innerHTML = renderPanelStateHtml({
            icon: EMPTY_FOLDER_ICON_SVG,
            compact: true,
            title: '当前对话未关联项目文件夹',
            desc: '该对话不属于任何本地项目目录，或所属项目尚未挂载工作区文件夹'
          });
          return;
        }
        fvState.curDir = data.dir || '';
        const effectiveRoots = (Array.isArray(data.workspaceRoots) && data.workspaceRoots.length > 0)
          ? data.workspaceRoots
          : wsPaths;
        const effectiveActiveRoot = String(data.activeRoot || fvState.activeRoot || '').trim();
        if (effectiveActiveRoot) fvState.activeRoot = effectiveActiveRoot;
        syncFvPersistentWsBar(effectiveRoots);

        const safeParentDir = (data.parentDir && (!effectiveActiveRoot || isPathInsideWorkspaceRoot(data.parentDir, effectiveActiveRoot)))
          ? data.parentDir
          : '';
        const upBtn = safeParentDir ? '<button class="fv-up-btn" id="fv-tree-up" type="button">↑ 上级</button>' : '';
        const wsBarHtml = buildWsBarHtml(effectiveRoots, effectiveActiveRoot, fvState.curDir);
        const resolveTreeEntryIcon = (ent) => {
          if (ent.isDir) return '📁 ';
          const extOrName = String(ent.ext || ent.name || '');
          if (/\.(?:mp4|m4v|mov|webm|ogv)$/i.test(extOrName)) return '🎬 ';
          if (/\.(?:mp3|wav|m4a|aac|ogg|flac)$/i.test(extOrName)) return '🎵 ';
          if (/\.(?:png|jpe?g|webp|gif|bmp|ico|svg)$/i.test(extOrName)) return '🖼️ ';
          return '📄 ';
        };
        const rows = (data.entries || []).map((ent) =>
          '<button class="fv-row" type="button" data-is-dir="' + (ent.isDir ? '1' : '0') + '" data-path="' + esc(ent.path) + '">'
          + '<span class="fv-row-name">' + resolveTreeEntryIcon(ent) + esc(ent.name) + '</span>'
          + '<span class="fv-row-meta">' + (ent.isDir ? '›' : esc(formatFileSizeShort(ent.size))) + '</span>'
          + '</button>'
        ).join('');
        const emptyDirHtml = renderPanelStateHtml({
          icon: EMPTY_FOLDER_ICON_SVG,
          compact: true,
          title: '当前目录为空',
          desc: '该文件夹下暂无文件或子目录',
          actionId: safeParentDir ? 'fv-empty-up-btn' : '',
          actionLabel: safeParentDir ? '返回上级目录' : ''
        });
        body.innerHTML = wsBarHtml
          + '<div class="fv-path-bar">' + upBtn + '<span>' + esc(data.dir || '') + '</span></div>'
          + '<div class="fv-list">' + (rows || emptyDirHtml) + '</div>';
        bindWsBarEvents(effectiveRoots);
        $('fv-tree-up')?.addEventListener('click', () => { void loadProjectTreeView(safeParentDir, { workspaceRoot: effectiveActiveRoot }); });
        $('fv-empty-up-btn')?.addEventListener('click', () => { void loadProjectTreeView(safeParentDir, { workspaceRoot: effectiveActiveRoot }); });
        body.querySelectorAll('.fv-row').forEach((row) => {
          row.addEventListener('click', () => {
            const p = row.getAttribute('data-path') || row.dataset?.path || '';
            if (!p) return;
            const isDir = (row.getAttribute('data-is-dir') || row.dataset?.isDir) === '1';
            if (isDir) void loadProjectTreeView(p, { workspaceRoot: effectiveActiveRoot });
            else void openFilePreviewModal(p, 0);
          });
        });
      } catch (err) {
        showTreeErr(err?.message);
      }
    }
    async function loadSessionChangesView() {
      stopFvActiveMediaPlayback();
      const body = $('fv-body');
      const title = $('fv-title');
      if (!body) return;
      ensureFvContextFresh();
      const reqEpoch = bumpFvRequestEpoch();
      const reqContextKey = computeFvContextKey();
      fvState.tab = 'changes';
      fvState.viewingFile = false;
      syncFvChrome();
      if (title) title.textContent = '本会话变更与产物';
      body.innerHTML = renderSkeletonRowsHtml(5);
      const cid = String(latestSnap?.activeConversationId || latestSnap?.sessionId || selectedConversationId || '').trim();
      const isChangesReqStale = () => (
        reqEpoch !== fvState.reqSeq ||
        computeFvContextKey() !== reqContextKey ||
        fvState.tab !== 'changes' ||
        fvState.viewingFile ||
        Boolean($('file-viewer-backdrop')?.hidden)
      );
      const showChangesErr = (errMsg) => {
        if (isChangesReqStale()) return;
        body.innerHTML = renderPanelStateHtml({
          isError: true,
          title: '读取会话变更失败',
          desc: humanizeRemoteError(errMsg, '无法读取本次对话的改动与产物，请检查电脑端连接后重试'),
          actionId: 'fv-changes-retry',
          actionLabel: '重试加载'
        });
        const retryBtn = $('fv-changes-retry');
        if (retryBtn) retryBtn.addEventListener('click', () => { void loadSessionChangesView(); });
      };
      try {
        const res = await fetchWithTimeout((apiBase || '') + '/api/session-files?conversationId=' + encodeURIComponent(cid), { headers: authHeaders(), cache: 'no-store' }, 6000);
        if (isChangesReqStale()) return;
        const data = await res.json().catch(() => null);
        if (isChangesReqStale()) return;
        if (!res.ok || !data?.ok) {
          showChangesErr(data?.error || ('HTTP ' + res.status));
          return;
        }
        const diffs = Array.isArray(data.diffs) ? data.diffs : [];
        const artifacts = Array.isArray(data.artifacts) ? data.artifacts : [];
        if (!diffs.length && !artifacts.length) {
          body.innerHTML = renderPanelStateHtml({
            icon: EMPTY_CHANGES_ICON_SVG,
            title: '当前会话暂无代码改动或产物',
            desc: '当 AI 修改了项目文件或生成了文档产物，会自动汇总到这里',
            actionId: 'fv-go-tree-btn',
            actionLabel: '浏览项目文件'
          });
          $('fv-go-tree-btn')?.addEventListener('click', () => { void loadProjectTreeView(fvState.curDir); });
          return;
        }
        let htmlOut = '';
        if (artifacts.length) {
          htmlOut += '<div style="font-size:12px;font-weight:700;color:var(--muted);margin:4px 0 6px">生成文档与产物 (' + artifacts.length + ')</div><div class="fv-list" style="margin-bottom:12px">'
            + artifacts.map((art, idx) =>
              '<button class="fv-row fv-art-row" type="button" data-art-idx="' + idx + '"><span class="fv-row-name">✨ ' + esc(art.name || art.path || ('生成产物 ' + (idx + 1))) + '</span><span class="fv-row-meta">打开 ›</span></button>'
            ).join('') + '</div>';
        }
        if (diffs.length) {
          htmlOut += '<div style="font-size:12px;font-weight:700;color:var(--muted);margin:4px 0 6px">修改的文件 (' + diffs.length + ')</div><div class="fv-list">'
            + diffs.map((df, idx) =>
              '<button class="fv-row fv-diff-row" type="button" data-diff-idx="' + idx + '"><span class="fv-row-name">📝 ' + esc(df.name || df.path || ('文件 ' + (idx + 1))) + '</span><span class="fv-row-meta">查看改动 ›</span></button>'
            ).join('') + '</div>';
        }
        body.innerHTML = htmlOut;
        body.querySelectorAll('.fv-art-row').forEach((btn) => {
          btn.addEventListener('click', () => {
            const idx = Number(btn.getAttribute('data-art-idx') || btn.dataset?.artIdx);
            const art = artifacts[idx];
            if (!art) return;
            if (art.path) { void openFilePreviewModal(art.path, 0); return; }
            bumpFvRequestEpoch();
            const artName = String(art.name || '生成产物');
            const artExt = artName.toLowerCase();
            const artKind = (artExt.endsWith('.html') || artExt.endsWith('.htm')) ? 'html' : (artExt.endsWith('.svg') ? 'svg' : 'markdown');
            fvState.returnTab = 'changes';
            fvState.tab = 'preview';
            fvState.viewingFile = true;
            fvState.previewMode = 'render';
            fvState.previewItem = {
              kind: artKind,
              name: artName,
              path: '',
              content: String(art.content || ''),
              hlLine: 0,
              contextKey: computeFvContextKey()
            };
            syncFvChrome();
            renderFvPreviewCurrentItem();
          });
        });
        body.querySelectorAll('.fv-diff-row').forEach((btn) => {
          btn.addEventListener('click', () => {
            const idx = Number(btn.getAttribute('data-diff-idx') || btn.dataset?.diffIdx);
            const df = diffs[idx];
            if (!df) return;
            if (df.diff) {
              bumpFvRequestEpoch();
              fvState.returnTab = 'changes';
              fvState.tab = 'preview';
              fvState.viewingFile = true;
              fvState.previewMode = 'source';
              fvState.previewItem = {
                kind: 'diff',
                name: df.name || df.path || '文件改动',
                path: df.path || '',
                diff: String(df.diff || ''),
                hlLine: 0,
                contextKey: computeFvContextKey()
              };
              syncFvChrome();
              renderFvPreviewCurrentItem();
            } else if (df.path) {
              void openFilePreviewModal(df.path, 0);
            }
          });
        });
      } catch (err) {
        showChangesErr(err?.message);
      }
    }
    $('fv-body')?.addEventListener('click', (e) => {
      const previewImg = e.target?.closest?.('.fv-preview-img, .md-inline-img');
      if (previewImg) {
        e.preventDefault();
        openMediaLightbox(
          previewImg.dataset?.previewSrc || previewImg.getAttribute?.('data-preview-src') || previewImg.src || previewImg.getAttribute?.('src'),
          previewImg.alt || previewImg.getAttribute?.('alt') || '',
          {
            filePath: previewImg.dataset?.filePath || previewImg.getAttribute?.('data-file-path') || '',
            showSidebarBtn: false
          }
        );
        return;
      }
      const fLink = e.target?.closest?.('.md-file-link');
      const fPath = fLink ? (fLink.dataset?.filePath || fLink.getAttribute?.('data-file-path') || '') : '';
      if (fLink && fPath) {
        e.preventDefault();
        void openFilePreviewModal(fPath, Number(fLink.dataset?.fileLine || fLink.getAttribute?.('data-file-line') || 0));
      }
    });
    $('btn-files-panel')?.addEventListener('click', () => {
      if (!openFvWorkbenchContainer()) return;
      ensureFvContextFresh();
      void loadProjectTreeView('');
    });
    $('fv-close-btn')?.addEventListener('click', closeFileViewerModal);
    $('fv-dock-btn')?.addEventListener('click', (e) => {
      e?.stopPropagation?.();
      toggleRightSidebarDock();
    });
    $('file-viewer-backdrop')?.addEventListener('click', (e) => {
      if (!isRightSidebarDocked() && e.target === $('file-viewer-backdrop')) closeFileViewerModal();
    });
    $('fv-back-btn')?.addEventListener('click', () => {
      if (fvState.returnTab === 'changes') void loadSessionChangesView();
      else void loadProjectTreeView(fvState.showRootList ? '' : fvState.curDir, { workspaceRoot: fvState.activeRoot });
    });
    $('fv-tab-tree')?.addEventListener('click', () => {
      ensureFvContextFresh();
      void loadProjectTreeView(fvState.showRootList ? '' : fvState.curDir, { workspaceRoot: fvState.activeRoot });
    });
    $('fv-tab-changes')?.addEventListener('click', () => { void loadSessionChangesView(); });
    $('fv-tab-preview')?.addEventListener('click', () => {
      bumpFvRequestEpoch();
      ensureFvContextFresh();
      if (fvState.tab !== 'preview') fvState.returnTab = fvState.tab || 'tree';
      fvState.tab = 'preview';
      fvState.viewingFile = Boolean(fvState.previewItem);
      syncFvChrome();
      renderFvPreviewCurrentItem();
    });

    let fvResizeDragState = null;
    const fvResizeHandleEl = $('fv-resize-handle');
    if (fvResizeHandleEl) {
      fvResizeHandleEl.addEventListener('pointerdown', (e) => {
        if (!isRightSidebarDocked()) return;
        e.preventDefault?.();
        e.stopPropagation?.();
        try { fvResizeHandleEl.setPointerCapture?.(e.pointerId); } catch {}
        fvResizeDragState = {
          pointerId: e.pointerId,
          startX: Number(e.clientX) || 0,
          startWidth: fvState.sidebarWidth || FV_DEFAULT_WIDTH
        };
        fvResizeHandleEl.classList.add('is-resizing');
        fvDocRef?.body?.classList?.add?.('fv-resizing');
      });
    }
    fvWinRef?.addEventListener?.('pointermove', (e) => {
      if (!fvResizeDragState || (e?.pointerId !== undefined && e.pointerId !== fvResizeDragState.pointerId)) return;
      const dx = (Number(e.clientX) || 0) - fvResizeDragState.startX;
      const { w } = getViewportDims();
      const leftW = (isLeftSidebarDocked() && !document.body?.classList?.contains?.('sidebar-collapsed')) ? 268 : 0;
      const maxAllow = w > 0 ? Math.min(FV_MAX_WIDTH, Math.max(FV_MIN_WIDTH, w - leftW - 360)) : FV_MAX_WIDTH;
      const targetW = Math.min(maxAllow, fvResizeDragState.startWidth - dx);
      applyFvSidebarWidth(targetW, false);
    });
    const finishFvResizeDrag = (e) => {
      if (!fvResizeDragState || (e?.pointerId !== undefined && e.pointerId !== fvResizeDragState.pointerId)) return;
      fvResizeDragState = null;
      fvResizeHandleEl?.classList?.remove?.('is-resizing');
      fvDocRef?.body?.classList?.remove?.('fv-resizing');
      applyFvSidebarWidth(fvState.sidebarWidth, true);
      syncSidebarDockLayout();
    };
    fvWinRef?.addEventListener?.('pointerup', finishFvResizeDrag);
    fvWinRef?.addEventListener?.('pointercancel', finishFvResizeDrag);

    try {
      if (fvWinRef) {
        fvWinRef.__fvWorkbenchHooks = {
          getState: () => fvState,
          isWideDesktopWorkbench,
          canDockLeftSidebar,
          isLeftSidebarDocked,
          canDockRightSidebar,
          isRightSidebarDocked,
          computeEffectiveDockedRightWidth,
          syncSidebarDockLayout,
          toggleLeftSidebarDock,
          toggleRightSidebarDock,
          clampFvSidebarWidth,
          applyFvSidebarWidth,
          openFilePreviewModal,
          openMediaLightbox,
          closeMediaLightbox,
          loadProjectTreeView,
          loadSessionChangesView,
          closeFileViewerModal,
          renderMarkdownSafe,
          renderSnapshot
        };
      }
    } catch {}

    function readAttachmentFile(file) {
      if ((file?.size || 0) > 15 * 1024 * 1024) {
        return Promise.reject(new Error('单个文件不能超过 15MB'));
      }
      const isImg = /^image\//i.test(String(file?.type || '')) && !/svg/i.test(String(file?.type || ''));
      if (isImg) {
        return compressAndReadImage(file).then((res) => ({
          ...res,
          size: file.size || 0,
          isImage: true,
          previewUrl: res.base64
        }));
      }
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('读取文件失败'));
        reader.onload = () => {
          resolve({
            name: file.name || ('file-' + Date.now()),
            mimeType: file.type || 'application/octet-stream',
            base64: String(reader.result || ''),
            size: file.size || 0,
            isImage: false,
            previewUrl: ''
          });
        };
        reader.readAsDataURL(file);
      });
    }

    function renderAttachHintStrip() {
      const syncAttachBtnState = (count, inflightCountArg) => {
        const btn = typeof $ === 'function' ? $('btn-img') : null;
        if (!btn) return;
        const n = Math.max(0, Number(count) || 0);
        const inflight = Math.max(0, Number(inflightCountArg) || 0);
        btn.classList?.toggle?.('has-attachments', n > 0);
        btn.setAttribute?.('aria-label', n > 0 ? ('上传图片或文件（已选 ' + n + ' 个）') : (inflight > 0 ? '上传图片或文件（正在上传）' : '上传图片或文件'));
        const badge = typeof $ === 'function' ? $('btn-img-badge') : null;
        if (badge) {
          badge.textContent = n > 0 ? (n > 9 ? '9+' : String(n)) : '';
          badge.hidden = n <= 0;
        }
      };
      const hint = $('attach-hint');
      const inflightCount = typeof attachmentUploadInflight === 'number' ? attachmentUploadInflight : 0;
      if (!hint) {
        syncAttachBtnState(uploadedAttachments.length, inflightCount);
        return;
      }
      const safeCurConvId = () => (typeof selectedConversationId !== 'undefined' ? selectedConversationId : '');
      const safeAttachKey = (cid) => (typeof getConvAttachKey === 'function' ? getConvAttachKey(cid) : (String(cid || safeCurConvId() || '__default__').trim() || '__default__'));
      const safeHumanizeErr = (raw, fb) => (typeof humanizeRemoteError === 'function' ? humanizeRemoteError(raw, fb) : (raw || fb));
      if (!uploadedAttachments.length && inflightCount <= 0) {
        hint.hidden = true;
        hint.innerHTML = '';
        syncAttachBtnState(0, 0);
        if (typeof syncComposerTextareaHeight === 'function') syncComposerTextareaHeight();
        return;
      }
      if (!uploadedAttachments.length && inflightCount > 0) {
        hint.innerHTML = '<div class="attach-strip"><div class="attach-pending-chip"><span class="mini-spin"></span><span>附件上传中…</span></div></div>';
        hint.hidden = false;
        syncAttachBtnState(0, inflightCount);
        if (typeof syncComposerTextareaHeight === 'function') syncComposerTextareaHeight();
        return;
      }
      const getTileExt = (name) => {
        const s = String(name || '').trim();
        const dot = s.lastIndexOf('.');
        if (dot > 0 && dot < s.length - 1) return s.slice(dot + 1).slice(0, 6).toUpperCase();
        return 'FILE';
      };
      const stripHtml = uploadedAttachments.map((att, idx) => {
        if (att.isImage && att.previewUrl) {
          return '<span class="attach-thumb-wrap" data-att-idx="' + idx + '" title="' + esc(att.name) + '">'
            + '<img class="attach-thumb" src="' + esc(att.previewUrl) + '" alt="' + esc(att.name) + '" title="' + esc(att.name) + '" data-att-idx="' + idx + '" />'
            + '<button type="button" class="attach-item-rm" data-rm-idx="' + idx + '" title="移除 ' + esc(att.name) + '" aria-label="移除此图片">×</button>'
            + '</span>';
        }
        const ext = getTileExt(att.name);
        const tip = att.size ? (att.name + ' (' + formatFileSizeShort(att.size) + ')') : att.name;
        return '<span class="attach-file-chip" data-att-idx="' + idx + '" title="' + esc(tip) + '" aria-label="' + esc(att.name) + '">'
          + '<span class="attach-file-icon" aria-hidden="true">📄</span>'
          + '<span class="attach-file-ext">' + esc(ext) + '</span>'
          + '<button type="button" class="attach-item-rm" data-rm-idx="' + idx + '" title="移除 ' + esc(att.name) + '" aria-label="移除此文件">×</button>'
          + '</span>';
      }).join('');
      const clearAllHtml = uploadedAttachments.length >= 2
        ? '<button type="button" class="attach-clear-btn" title="清空全部附件">清空</button>'
        : '';
      hint.innerHTML = '<div class="attach-strip">' + stripHtml + '</div>' + clearAllHtml;
      syncAttachBtnState(uploadedAttachments.length, inflightCount);
      const enqueueAttachSync = (taskFn) => {
        const hostObj = typeof globalThis !== 'undefined' ? globalThis : {};
        const base = hostObj.__agAttachDelQ && typeof hostObj.__agAttachDelQ.then === 'function'
          ? hostObj.__agAttachDelQ
          : Promise.resolve();
        const next = base.then(taskFn);
        hostObj.__agAttachDelQ = next.catch(() => {});
        return next;
      };
      hint.querySelectorAll('.attach-thumb').forEach((imgEl) => {
        imgEl.onclick = () => {
          const item = uploadedAttachments[Number(imgEl.dataset.attIdx)];
          if (item?.previewUrl) openMediaLightbox(item.previewUrl, item.name);
        };
      });
      hint.querySelectorAll('.attach-item-rm').forEach((rmBtn) => {
        rmBtn.onclick = (ev) => {
          ev.stopPropagation();
          const originConvId = safeCurConvId();
          const curKey = safeAttachKey(originConvId);
          const idx = Number(rmBtn.dataset.rmIdx);
          if (!Number.isInteger(idx) || idx < 0 || idx >= uploadedAttachments.length) return;
          const removed = uploadedAttachments.splice(idx, 1)[0];
          let removedNameIdx = -1;
          if (removed && uploadedNames[idx] === removed.name) {
            removedNameIdx = idx;
            uploadedNames.splice(idx, 1);
          } else {
            const nameIdx = removed ? uploadedNames.indexOf(removed.name) : idx;
            if (nameIdx >= 0) {
              removedNameIdx = nameIdx;
              uploadedNames.splice(nameIdx, 1);
            }
          }
          renderAttachHintStrip();
          syncSendButtonUI();
          const rollbackOne = (errMsg) => {
            if (removed) {
              if (safeAttachKey() === curKey || typeof attachmentsByConv === 'undefined') {
                uploadedAttachments.splice(Math.min(idx, uploadedAttachments.length), 0, removed);
                if (removedNameIdx >= 0) {
                  uploadedNames.splice(Math.min(removedNameIdx, uploadedNames.length), 0, removed.name);
                } else {
                  uploadedNames.push(removed.name);
                }
                renderAttachHintStrip();
                syncSendButtonUI();
              } else {
                const old = attachmentsByConv.get(curKey) || { names: [], items: [] };
                const nextItems = old.items.slice();
                const nextNames = old.names.slice();
                nextItems.splice(Math.min(idx, nextItems.length), 0, removed);
                if (removedNameIdx >= 0) nextNames.splice(Math.min(removedNameIdx, nextNames.length), 0, removed.name);
                else nextNames.push(removed.name);
                attachmentsByConv.set(curKey, { names: nextNames, items: nextItems });
              }
            }
            showToast(errMsg || '暂时无法移除该附件，已为你保留在待发列表中，请稍后重试');
          };
          void enqueueAttachSync(() => apiAction({
            ...(originConvId ? { conversationId: originConvId } : {}),
            action: 'remove-uploaded-attachment',
            name: removed?.name || '',
            index: idx
          }, { skipAutoRender: true }).then((r) => {
            if (!r || r.ok === false) {
              rollbackOne(safeHumanizeErr(r?.error || r?.actionResult?.error, '暂时无法移除该附件，已为你保留在待发列表中，请稍后重试'));
            }
          }).catch((err) => {
            rollbackOne(safeHumanizeErr(err?.message, '暂时无法移除该附件，已为你保留在待发列表中，请稍后重试'));
          }));
        };
      });
      const clearBtn = hint.querySelector('.attach-clear-btn');
      if (clearBtn) {
        clearBtn.onclick = () => {
          const originConvId = safeCurConvId();
          const prevAtts = uploadedAttachments.slice();
          const prevNames = uploadedNames.slice();
          const curKey = safeAttachKey(originConvId);
          if (typeof bumpConvAttachEpoch === 'function') bumpConvAttachEpoch(curKey);
          if (typeof attachmentsByConv !== 'undefined') attachmentsByConv.delete(curKey);
          uploadedNames = [];
          uploadedAttachments = [];
          renderAttachHintStrip();
          syncSendButtonUI();
          const rollbackAll = (errMsg) => {
            if (safeAttachKey() === curKey || typeof attachmentsByConv === 'undefined') {
              uploadedAttachments = [...prevAtts, ...uploadedAttachments];
              uploadedNames = [...prevNames, ...uploadedNames];
              renderAttachHintStrip();
              syncSendButtonUI();
            } else {
              const old = attachmentsByConv.get(curKey) || { names: [], items: [] };
              attachmentsByConv.set(curKey, {
                names: [...prevNames, ...old.names],
                items: [...prevAtts, ...old.items]
              });
            }
            showToast(errMsg || '暂时无法清空附件，已为你保留原有附件，请检查电脑端连接后重试');
          };
          void enqueueAttachSync(() => apiAction({
            ...(originConvId ? { conversationId: originConvId } : {}),
            action: 'remove-uploaded-attachment',
            clearAll: true
          }, { skipAutoRender: true }).then((r) => {
            if (!r || r.ok === false) {
              rollbackAll(safeHumanizeErr(r?.error || r?.actionResult?.error, '暂时无法清空附件，已为你保留原有附件，请检查电脑端连接后重试'));
            }
          }).catch((err) => {
            rollbackAll(safeHumanizeErr(err?.message, '暂时无法清空附件，已为你保留原有附件，请检查电脑端连接后重试'));
          }));
        };
      }
      hint.hidden = false;
      if (typeof syncComposerTextareaHeight === 'function') syncComposerTextareaHeight();
    }

    async function uploadImageFiles(rawFiles) {
      const files = Array.from(rawFiles || []).filter(Boolean);
      if (!files.length) return;
      const startConvId = typeof selectedConversationId !== 'undefined' ? selectedConversationId : '';
      const fmtErr = (raw, fb) => (typeof humanizeRemoteError === 'function' ? humanizeRemoteError(raw, fb) : (raw || fb));
      const startConvKey = getConvAttachKey(startConvId);
      const startEpoch = getConvAttachEpoch(startConvKey);
      showToast('正在上传 ' + files.length + ' 个附件…');
      attachmentUploadInflight += 1;
      lastAttachmentUploadAt = Date.now();
      renderAttachHintStrip();
      syncSendButtonUI();
      const runBatch = async () => {
        let okCount = 0;
        try {
          for (const f of files) {
            try {
              const payload = await readAttachmentFile(f);
              if (getConvAttachEpoch(startConvKey) !== startEpoch) {
                continue;
              }
              const r = await apiAction({ ...(startConvId ? { conversationId: startConvId } : {}), action: 'upload-image', name: payload.name, mimeType: payload.mimeType, base64: payload.base64 }, { skipAutoRender: true });
              lastAttachmentUploadAt = Date.now();
              if (r?.ok) {
                if (getConvAttachEpoch(startConvKey) !== startEpoch) {
                  void apiAction({
                    ...(startConvId ? { conversationId: startConvId } : {}),
                    action: 'remove-uploaded-attachment',
                    name: payload.name
                  }, { skipAutoRender: true }).catch(() => {});
                  continue;
                }
                const attItem = {
                  name: payload.name,
                  size: payload.size,
                  isImage: payload.isImage,
                  previewUrl: payload.previewUrl
                };
                if (getConvAttachKey() === startConvKey) {
                  uploadedNames.push(payload.name);
                  uploadedAttachments.push(attItem);
                  renderAttachHintStrip();
                  syncSendButtonUI();
                } else {
                  const prevRec = attachmentsByConv.get(startConvKey) || { names: [], items: [] };
                  prevRec.names.push(payload.name);
                  prevRec.items.push(attItem);
                  attachmentsByConv.set(startConvKey, prevRec);
                }
                okCount += 1;
              } else {
                showToast(fmtErr(r?.error || r?.actionResult?.error, '附件上传失败，草稿和其他附件不受影响，请检查网络后重新选择'));
              }
            } catch (err) {
              showToast(fmtErr(err?.message, '附件上传失败，草稿和其他附件不受影响，请检查网络后重新选择'));
            }
          }
        } finally {
          attachmentUploadInflight = Math.max(0, attachmentUploadInflight - 1);
          lastAttachmentUploadAt = Date.now();
          renderAttachHintStrip();
          syncSendButtonUI();
        }
        if (okCount > 0 && getConvAttachEpoch(startConvKey) === startEpoch) {
          if (getConvAttachKey() === startConvKey && uploadedAttachments.length) {
            renderAttachHintStrip();
            syncSendButtonUI();
          }
          showToast(
            getConvAttachKey() === startConvKey
              ? (okCount > 1 ? ('已添加 ' + okCount + ' 个待发附件') : '已添加到待发附件')
              : '附件已上传完成，已保留在原对话的待发列表中'
          );
        }
      };
      const nextChain = activeUploadChain.catch(() => {}).then(runBatch);
      activeUploadChain = nextChain.catch(() => {});
      return await nextChain;
    }

    $('btn-img').onclick = () => $('img-input').click();
    $('img-input').onchange = (e) => {
      const files = Array.from(e.target.files || []);
      e.target.value = '';
      void uploadImageFiles(files);
    };

    const composerCardEl = document.querySelector('.composer-card');
    let dragDepth = 0;
    const hasDraggedFiles = (e) => Boolean(e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files'));
    if (composerCardEl) {
      composerCardEl.addEventListener('dragenter', (e) => {
        if (!hasDraggedFiles(e)) return;
        e.preventDefault();
        dragDepth += 1;
        composerCardEl.classList.add('drag-over');
      });
      composerCardEl.addEventListener('dragover', (e) => {
        if (!hasDraggedFiles(e)) return;
        e.preventDefault();
        composerCardEl.classList.add('drag-over');
      });
      composerCardEl.addEventListener('dragleave', () => {
        dragDepth = Math.max(0, dragDepth - 1);
        if (dragDepth === 0) composerCardEl.classList.remove('drag-over');
      });
      composerCardEl.addEventListener('drop', (e) => {
        dragDepth = 0;
        composerCardEl.classList.remove('drag-over');
        if (!hasDraggedFiles(e)) return;
        e.preventDefault();
        e.stopPropagation();
        const droppedFiles = Array.from(e.dataTransfer?.files || []).filter(Boolean);
        if (droppedFiles.length) void uploadImageFiles(droppedFiles);
      });
    }
    document.addEventListener('dragover', (e) => {
      if (hasDraggedFiles(e)) e.preventDefault();
    });
    document.addEventListener('drop', (e) => {
      dragDepth = 0;
      if (composerCardEl) composerCardEl.classList.remove('drag-over');
      if (hasDraggedFiles(e)) e.preventDefault();
    });

    if ($('btn-context-panel')) {
      $('btn-context-panel').onclick = (e) => {
        e.stopPropagation();
        openTopDrawer('context');
      };
    }
    $('btn-quota').onclick = (e) => {
      e.stopPropagation();
      openTopDrawer('quota');
    };
    document.addEventListener('click', (e) => {
      const t = e.target;
      const pairs = [
        ['context-drawer', 'btn-context-panel'],
        ['quota-drawer', 'btn-quota']
      ];
      for (const [drawerId, btnId] of pairs) {
        const box = $(drawerId);
        const btn = $(btnId);
        if (box && !box.hidden && !box.contains(t) && t !== btn && !btn?.contains?.(t)) {
          box.hidden = true;
        }
      }
      syncTopbarDrawerButtons();
    });

    const backdropEl = $('drawer-backdrop');
    const drawerEl = $('drawer-panel');
    function syncSidebarA11y() {
      const bdEl = $('drawer-backdrop');
      if (!bdEl) return;
      const btnDrawer = $('btn-drawer');
      const visible = isLeftSidebarDocked()
        ? !document.body.classList.contains('sidebar-collapsed')
        : bdEl.classList.contains('open');
      if (!visible && bdEl.contains(document.activeElement)) {
        try { document.activeElement.blur(); } catch {}
      }
      bdEl.setAttribute('aria-hidden', visible ? 'false' : 'true');
      if ('inert' in bdEl) bdEl.inert = !visible;
      if (btnDrawer) btnDrawer.setAttribute('aria-expanded', visible ? 'true' : 'false');
    }
