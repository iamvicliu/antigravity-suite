    let activeMsgSessionId = null;
    let activeMsgHistorySource = '';
    let msgCacheEpoch = 0;
    const sessionMsgsByIndex = new Map();
    const openThoughtIdxSet = new Set();
    const thoughtZhEnabledIdxSet = new Set();
    const thoughtTranslatingIdxSet = new Set();
    const thoughtTranslateErrorMap = new Map();
    const thoughtZhLruCache = new Map();
    const MAX_CLIENT_THOUGHT_ZH_ENTRIES = 200;
    const MAX_CLIENT_THOUGHT_AUTO_BOXES = 5;
    const activeThoughtTranslateCtrls = new Set();
    const EMPTY_REPLY_RECOVER_PROMPT = '你上一轮只输出了思考过程，没有输出给用户的正式正文。请直接基于你刚才的思考结论，完整输出正式回答。';
    let emptyReplyRecoverInflight = false;
    const emptyReplyRecoveredKeySet = new Set();
    const foldStateMap = new Map();
    const clientConvSnapCache = new Map();
    let activeInlineEditState = null;
    let msgRevertSubmitting = false;
    const INLINE_EDIT_RECOVERY_KEY = 'ag_remote_inline_edit_recovery';
    const SOFT_RECALLED_MSGS_KEY = 'ag_remote_soft_recalled_msgs_v1';
    const recalledNoticeByConv = new Map();
    const EDIT_ICON_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"></path><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"></path></svg>';
    const RECALL_ICON_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7v6h6"></path><path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13"></path></svg>';

    function readSoftRecalledMap() {
      try {
        const raw = localStorage.getItem(SOFT_RECALLED_MSGS_KEY);
        if (!raw) return {};
        const parsed = JSON.parse(raw);
        return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
      } catch {
        return {};
      }
    }

    function writeSoftRecalledMap(mapObj) {
      try {
        const keys = Object.keys(mapObj || {});
        if (!keys.length) {
          localStorage.removeItem(SOFT_RECALLED_MSGS_KEY);
          return;
        }
        const trimmed = {};
        const keepKeys = keys.slice(-32);
        for (const k of keepKeys) {
          if (Array.isArray(mapObj[k]) && mapObj[k].length) {
            trimmed[k] = mapObj[k].slice(-20);
          }
        }
        if (Object.keys(trimmed).length) {
          localStorage.setItem(SOFT_RECALLED_MSGS_KEY, JSON.stringify(trimmed));
        } else {
          localStorage.removeItem(SOFT_RECALLED_MSGS_KEY);
        }
      } catch {}
    }

    function recordSoftRecalledMessage(convId, stepIndex, origText) {
      const cid = String(convId || '').trim();
      const sIdx = parseNonNegativeInt(stepIndex);
      if (!cid || cid === '__new__' || sIdx === null) return;
      const cleanText = String(origText || '');
      const mapObj = readSoftRecalledMap();
      const list = Array.isArray(mapObj[cid]) ? mapObj[cid] : [];
      const prefix = cleanText.slice(0, 80);
      const filtered = list.filter((it) => !(it && parseNonNegativeInt(it.stepIndex) === sIdx && String(it.textPrefix || '') === prefix));
      filtered.push({
        stepIndex: sIdx,
        textPrefix: prefix,
        textLen: cleanText.length,
        hiddenAt: Date.now()
      });
      mapObj[cid] = filtered.slice(-20);
      writeSoftRecalledMap(mapObj);
    }

    function pruneSoftRecalledFromStep(convId, fromStepIndex) {
      const cid = String(convId || '').trim();
      const fromIdx = parseNonNegativeInt(fromStepIndex);
      if (!cid || fromIdx === null) return;
      const mapObj = readSoftRecalledMap();
      const list = Array.isArray(mapObj[cid]) ? mapObj[cid] : null;
      if (!list || !list.length) return;
      const kept = list.filter((it) => {
        const si = parseNonNegativeInt(it?.stepIndex);
        return si !== null && si < fromIdx;
      });
      if (kept.length) mapObj[cid] = kept;
      else delete mapObj[cid];
      writeSoftRecalledMap(mapObj);
    }

    function isMessageSoftRecalled(convId, m) {
      if (!m || m.role !== 'user') return false;
      const cid = String(convId || activeMsgSessionId || '').trim();
      if (!cid || cid === '__new__') return false;
      const sIdx = parseNonNegativeInt(m.stepIndex);
      if (sIdx === null) return false;
      const mapObj = readSoftRecalledMap();
      const list = Array.isArray(mapObj[cid]) ? mapObj[cid] : null;
      if (!list || !list.length) return false;
      const msgText = resolveCopyableMessageText(m);
      return list.some((rec) => {
        if (!rec || parseNonNegativeInt(rec.stepIndex) !== sIdx) return false;
        const recLen = Number(rec.textLen || 0);
        if (recLen > 0) {
          return msgText.length === recLen && msgText.slice(0, 80) === String(rec.textPrefix || '');
        }
        return msgText.length === 0;
      });
    }

    function isTailIsolatedUserMessage(convId, msgIdx, stepIdx) {
      const cid = String(convId || activeMsgSessionId || '').trim();
      const ordered = getOrderedSessionMessages().filter((x) => !isMessageSoftRecalled(cid, x));
      if (!ordered.length) return false;
      let targetPos = -1;
      for (let i = ordered.length - 1; i >= 0; i--) {
        const cur = ordered[i];
        if (!cur || cur.role !== 'user') continue;
        if (
          (msgIdx !== null && Number(cur.msgIndex) === Number(msgIdx)) ||
          (stepIdx !== null && parseNonNegativeInt(cur.stepIndex) === Number(stepIdx))
        ) {
          targetPos = i;
          break;
        }
      }
      if (targetPos < 0) return false;
      for (let j = targetPos + 1; j < ordered.length; j++) {
        const after = ordered[j];
        if (after && (after.role === 'assistant' || after.role === 'user')) {
          return false;
        }
      }
      return true;
    }

    function setRecalledMessageNotice(convId, info) {
      const cid = String(convId || activeMsgSessionId || '').trim();
      if (!cid || cid === '__new__' || !info || typeof info !== 'object') return;
      const visibleAfter = getOrderedSessionMessages().filter((m) => !isMessageSoftRecalled(cid, m));
      recalledNoticeByConv.set(cid, {
        convId: cid,
        stepIdx: parseNonNegativeInt(info.stepIdx),
        origText: String(info.origText || ''),
        mode: info.mode === 'soft' ? 'soft' : 'real',
        overwriteArmed: false,
        msgCountAfter: visibleAfter.length,
        at: Date.now()
      });
    }

    function clearRecalledMessageNotice(convId, opts = {}) {
      const cid = String(convId || activeMsgSessionId || selectedConversationId || '').trim();
      if (cid) recalledNoticeByConv.delete(cid);
      if (opts.rerender && latestSnap && typeof renderMessagesView === 'function') {
        renderMessagesView(latestSnap, { preserveAnchor: true });
      }
    }

    function handleRecalledNoticeReedit(convId) {
      const cid = String(convId || activeMsgSessionId || selectedConversationId || '').trim();
      const notice = cid ? recalledNoticeByConv.get(cid) : null;
      if (!notice || !notice.origText) {
        clearRecalledMessageNotice(cid, { rerender: true });
        return;
      }
      const curSid = String(selectedConversationId || activeMsgSessionId || '').trim();
      if (curSid && curSid !== cid) return;
      if (typeof ta === 'undefined' || !ta) return;
      const curVal = String(ta.value || '').trim();
      if (curVal && curVal !== notice.origText.trim() && !notice.overwriteArmed) {
        notice.overwriteArmed = true;
        if (latestSnap && typeof renderMessagesView === 'function') {
          renderMessagesView(latestSnap, { preserveAnchor: true });
        }
        showToast('输入框已有草稿，再点一次「确认替换草稿」将替换为撤回内容');
        return;
      }
      ta.value = notice.origText;
      if (typeof saveDraftForConv === 'function') saveDraftForConv(cid, notice.origText);
      if (typeof autoGrow === 'function') autoGrow();
      if (typeof syncSendButtonUI === 'function') syncSendButtonUI();
      try {
        ta.focus();
        const len = ta.value.length;
        ta.setSelectionRange?.(len, len);
      } catch {}
      recalledNoticeByConv.delete(cid);
      if (latestSnap && typeof renderMessagesView === 'function') {
        renderMessagesView(latestSnap, { preserveAnchor: true });
      }
      showToast('已将撤回内容放回输入框');
    }

    function renderRecalledNoticeHtml(convId) {
      const cid = String(convId || activeMsgSessionId || '').trim();
      const notice = cid ? recalledNoticeByConv.get(cid) : null;
      if (!notice) return '';
      const isSoft = notice.mode === 'soft';
      const hasOrig = Boolean(notice.origText && notice.origText.trim());
      const tagHtml = isSoft
        ? '<span class="msg-recalled-tag" title="Antigravity 底层暂不支持删除末尾无回复中断步，已在当前视图隐藏">本地隐藏</span>'
        : '';
      const reeditLabel = notice.overwriteArmed ? '确认替换草稿' : '重新编辑';
      const reeditHtml = hasOrig
        ? '<button type="button" class="msg-recalled-reedit-btn' + (notice.overwriteArmed ? ' is-armed' : '') + '" data-recalled-conv="' + esc(cid) + '">' + esc(reeditLabel) + '</button>'
        : '';
      return '<div class="msg-recalled-notice' + (isSoft ? ' is-soft' : '') + '" data-recalled-conv="' + esc(cid) + '" role="status">' +
        '<span class="msg-recalled-text">已撤回一条消息</span>' +
        tagHtml +
        reeditHtml +
        '<button type="button" class="msg-recalled-dismiss-btn" data-recalled-conv="' + esc(cid) + '" aria-label="忽略撤回提示" title="关闭">✕</button>' +
      '</div>';
    }

    function isCurrentConvArchivedForActions(snap) {
      const s = snap || latestSnap;
      if (!s || s.isNewConversation) return true;
      if (s.isArchived || s.archived || s.isArchivedConversation) return true;
      const sid = String(s.sessionId || s.activeConversationId || activeMsgSessionId || '').trim();
      if (!sid || sid === '__new__') return true;
      if (typeof archivedConvsCache !== 'undefined' && Array.isArray(archivedConvsCache) && archivedConvsCache.some((x) => x && x.id === sid)) return true;
      const conv = Array.isArray(s.conversations) ? s.conversations.find((c) => c && c.id === sid) : null;
      return Boolean(conv && conv.archived === true);
    }

    function resetMessageCacheAfterRevert(convId, fromStepIndex) {
      const cid = String(convId || activeMsgSessionId || '').trim();
      if (cid) {
        clientConvSnapCache.delete(cid);
        if (fromStepIndex !== undefined && fromStepIndex !== null) {
          pruneSoftRecalledFromStep(cid, fromStepIndex);
        }
      }
      msgCacheEpoch += 1;
      sessionMsgsByIndex.clear();
      clearThoughtUiState();
      foldStateMap.clear();
      loadingEarlierMsgs = false;
      backfillingMsgGaps = false;
      if (msgEl) msgEl.dataset.lastHtml = '';
    }
    const MAX_CLIENT_CONV_SNAP_CACHE = 10;
    const GLOBAL_LIVE_SNAP_KEYS = [
      'serverBootId', 'serverBootAt', 'snapSeq', 'currentTargetId', 'windows',
      'clientId', 'desktopSessionId', 'hosts', 'endpoints', 'enabledChannels',
      'projects', 'projectOrder', 'projectGroups', 'catalogRevision',
      'totalConversations', 'hasMoreConversations', 'archivedCount', 'completedUnreadCount',
      'displayConfig', 'showApiReferenceCost', 'longFold', 'transcriptSearch', 'quickPrompts',
      'pushPrefs', 'modelOptions', 'orchestratorConfig', 'permissionKey',
      'permissionLabel', 'permissionOptions', 'quota', 'usageSummary', 'autoAccept'
    ];
    function buildHydratedClientCacheSnap(cachedSnap, liveSnap, targetId, savedAt) {
      const out = Object.assign({}, cachedSnap);
      if (!liveSnap || liveSnap.ok === false) return out;
      for (const k of GLOBAL_LIVE_SNAP_KEYS) {
        if (Object.prototype.hasOwnProperty.call(liveSnap, k) && liveSnap[k] !== undefined) {
          out[k] = (k === 'orchestratorConfig' && liveSnap[k] && typeof liveSnap[k] === 'object')
            ? Object.assign({}, liveSnap[k])
            : liveSnap[k];
        }
      }
      let targetConv = null;
      if (Array.isArray(liveSnap.conversations)) {
        out.conversations = liveSnap.conversations.map((c) => {
          if (!c || typeof c !== 'object') return c;
          if (c.id === targetId) {
            const updated = Object.assign({}, c, { active: true, unread: false, completedUnread: false });
            targetConv = updated;
            return updated;
          }
          return c.active ? Object.assign({}, c, { active: false }) : c;
        });
      }
      if (!targetConv && Array.isArray(out.conversations)) {
        targetConv = out.conversations.find((c) => c && c.id === targetId) || null;
      }
      if (targetConv) {
        if (targetConv.title) out.title = targetConv.title;
        const projId = targetConv.projectId !== undefined ? targetConv.projectId : out.currentProjectId;
        if (projId !== undefined) out.currentProjectId = projId;
        const normProjId = typeof normalizeProjectId === 'function'
          ? normalizeProjectId(projId)
          : String(projId || '').trim().toLowerCase();
        const liveProjs = Array.isArray(liveSnap.projects) ? liveSnap.projects : [];
        const matchedProj = normProjId
          ? liveProjs.find((p) => p && (
            (typeof normalizeProjectId === 'function' ? normalizeProjectId(p.id) : String(p.id || '').trim().toLowerCase()) === normProjId
          ))
          : null;
        if (matchedProj) {
          if (matchedProj.name) out.currentProjectName = matchedProj.name;
          if (Array.isArray(matchedProj.workspacePaths) && matchedProj.workspacePaths.length) {
            out.currentWorkspacePaths = matchedProj.workspacePaths.slice();
            out.currentProjectPath = matchedProj.workspacePaths[0] || out.currentProjectPath || '';
          } else if (matchedProj.workspacePath) {
            out.currentWorkspacePaths = [matchedProj.workspacePath];
            out.currentProjectPath = matchedProj.workspacePath;
          }
        } else if (targetConv.projectName) {
          out.currentProjectName = targetConv.projectName;
        }
      }
      const liveDeskSid = String(liveSnap.desktopSessionId || '').trim();
      if (liveDeskSid) {
        out.isolated = Boolean(targetId && targetId !== liveDeskSid);
      }
      if (savedAt && (Date.now() - savedAt) > 15000) {
        out.pendingApprovals = [];
        out.pendingPrompts = [];
        out.queuedMessages = [];
      }
      return out;
    }
    function saveCurrentSessionToClientCache() {
      const sid = String(activeMsgSessionId || '').trim();
      if (!sid || sid === '__new__' || !latestSnap || latestSnap.ok === false || latestSnap.isolatedError) return;
      if (String(latestSnap.sessionId || '') !== sid) return;
      const snapSnapshot = Object.assign({}, latestSnap);
      if (latestSnap.orchestratorConfig && typeof latestSnap.orchestratorConfig === 'object') {
        snapSnapshot.orchestratorConfig = Object.assign({}, latestSnap.orchestratorConfig);
      }
      if (clientConvSnapCache.has(sid)) clientConvSnapCache.delete(sid);
      clientConvSnapCache.set(sid, {
        snap: snapSnapshot,
        msgs: Array.from(sessionMsgsByIndex.entries()),
        historySource: activeMsgHistorySource,
        foldEntries: Array.from(foldStateMap.entries()),
        openThoughtIds: Array.from(openThoughtIdxSet),
        thoughtZhEnabledIds: Array.from(thoughtZhEnabledIdxSet),
        savedAt: Date.now()
      });
      while (clientConvSnapCache.size > MAX_CLIENT_CONV_SNAP_CACHE) {
        const oldest = clientConvSnapCache.keys().next().value;
        if (oldest !== undefined) clientConvSnapCache.delete(oldest);
        else break;
      }
    }
    function restoreSessionFromClientCache(cid) {
      const targetId = String(cid || '').trim();
      if (!targetId) return false;
      const rec = clientConvSnapCache.get(targetId);
      if (!rec || !rec.snap || rec.snap.ok === false || rec.snap.isolatedError) return false;
      const hydratedSnap = buildHydratedClientCacheSnap(rec.snap, latestSnap, targetId, rec.savedAt);
      clientConvSnapCache.delete(targetId);
      clientConvSnapCache.set(targetId, rec);
      activeMsgSessionId = targetId;
      activeMsgHistorySource = rec.historySource || (hydratedSnap.historySource || 'dom');
      msgCacheEpoch += 1;
      sessionMsgsByIndex.clear();
      for (const [k, v] of (rec.msgs || [])) {
        sessionMsgsByIndex.set(k, v);
      }
      clearThoughtUiState();
      for (const id of (rec.openThoughtIds || [])) {
        openThoughtIdxSet.add(id);
      }
      for (const id of (rec.thoughtZhEnabledIds || [])) {
        thoughtZhEnabledIdxSet.add(id);
      }
      foldStateMap.clear();
      for (const [k, v] of (rec.foldEntries || [])) {
        foldStateMap.set(k, v);
      }
      loadingEarlierMsgs = false;
      backfillingMsgGaps = false;
      stickBottom = true;
      return Boolean(renderSnapshot(hydratedSnap, { isClientCacheRestore: true }));
    }
    let remoteLongFoldEnabled = true;
    var navLastFlashEl = null;
    var navFlashTimer = null;
    let loadingEarlierMsgs = false;
    let backfillingMsgGaps = false;

    function parseNonNegativeInt(v) {
      if (typeof v === 'number') return (Number.isSafeInteger(v) && v >= 0) ? v : null;
      if (typeof v === 'string') {
        const trimmed = v.trim();
        if (/^\d+$/.test(trimmed)) {
          const n = Number(trimmed);
          return (Number.isSafeInteger(n) && n >= 0) ? n : null;
        }
      }
      return null;
    }

    function clearThoughtUiState() {
      openThoughtIdxSet.clear();
      document.body?.classList?.remove?.('chat-nav-reveal-thinking');
      thoughtZhEnabledIdxSet.clear();
      thoughtTranslatingIdxSet.clear();
      thoughtTranslateErrorMap.clear();
      for (const ctrl of Array.from(activeThoughtTranslateCtrls)) {
        try { ctrl.abort(); } catch {}
      }
      activeThoughtTranslateCtrls.clear();
      emptyReplyRecoverInflight = false;
      emptyReplyRecoveredKeySet.clear();
    }

    function getEmptyReplyRecoverKey(m) {
      const sid = String(activeMsgSessionId || (typeof selectedConversationId !== 'undefined' ? selectedConversationId : '') || '').trim();
      const idxNum = Number(m?.msgIndex);
      const idxPart = Number.isFinite(idxNum) ? ('msg:' + idxNum) : String(m?.id || '').trim();
      const sigPart = getThoughtContentSig(m);
      return sid + '|' + idxPart + '|' + sigPart;
    }

    function isEmptyReplyRecoverQueued(snap) {
      const qList = Array.isArray(snap?.queuedMessages) ? snap.queuedMessages : [];
      return qList.some((q) => {
        const txt = String(q?.text || q?.content || '').trim();
        return txt.includes(EMPTY_REPLY_RECOVER_PROMPT);
      });
    }

    function resolveEmptyReplyRecoverBtnState(m, snap) {
      const key = getEmptyReplyRecoverKey(m);
      const isQueued = isEmptyReplyRecoverQueued(snap);
      const isRecovered = emptyReplyRecoveredKeySet.has(key);
      const isSendingNow = emptyReplyRecoverInflight || (typeof sending !== 'undefined' && Boolean(sending));
      if (emptyReplyRecoverInflight) {
        return { label: '发送中…', disabled: true, title: '正在请求模型补出正式正文' };
      }
      if (isQueued) {
        return { label: '已排队，等待输出', disabled: true, title: '补出正文请求已在发送队列中' };
      }
      if (isRecovered) {
        return { label: '已请求补出', disabled: true, title: '已触发补出正文请求，等待本轮响应' };
      }
      if (isSendingNow) {
        return { label: '发送中…', disabled: true, title: '当前有消息正在发送中' };
      }
      if (snap?.busy) {
        return { label: '排队补出正文', disabled: false, title: '模型正在忙碌，点击后将排队请求补出正式正文' };
      }
      return { label: '补出正文', disabled: false, title: '向模型发送提示，直接基于上方思考过程输出正式正文' };
    }

    function refreshAllEmptyReplyRecoverButtons() {
      if (!msgEl) return;
      const snapRef = typeof latestSnap !== 'undefined' ? latestSnap : null;
      msgEl.querySelectorAll?.('.empty-reply-recover-btn[data-recover-msg-idx]')?.forEach?.((btn) => {
        const idx = Number(btn.getAttribute('data-recover-msg-idx'));
        const m = Number.isFinite(idx) ? sessionMsgsByIndex.get(idx) : null;
        const st = resolveEmptyReplyRecoverBtnState(m, snapRef);
        btn.textContent = st.label;
        btn.disabled = st.disabled;
        btn.title = st.title;
      });
    }

    async function triggerEmptyReplyRecover(msgIdx, btnEl) {
      const idx = Number(msgIdx);
      const m = Number.isFinite(idx) ? sessionMsgsByIndex.get(idx) : null;
      const snapRef = typeof latestSnap !== 'undefined' ? latestSnap : null;
      const recoverKey = getEmptyReplyRecoverKey(m);
      if (
        emptyReplyRecoverInflight ||
        (typeof sending !== 'undefined' && sending) ||
        emptyReplyRecoveredKeySet.has(recoverKey) ||
        isEmptyReplyRecoverQueued(snapRef)
      ) {
        refreshAllEmptyReplyRecoverButtons();
        return null;
      }
      emptyReplyRecoverInflight = true;
      if (btnEl) {
        btnEl.disabled = true;
        btnEl.textContent = '发送中…';
      }
      refreshAllEmptyReplyRecoverButtons();
      try {
        if (typeof stickBottom !== 'undefined') stickBottom = true;
        const r = await apiAction({ action: 'send', text: EMPTY_REPLY_RECOVER_PROMPT, skipStagedUploads: true });
        if (r && r.ok !== false) {
          emptyReplyRecoveredKeySet.add(recoverKey);
          const msgQueued = Boolean(r?.queued || r?.actionResult?.queued || snapRef?.busy);
          if (typeof showToast === 'function') {
            showToast(msgQueued ? '已加入队列，将自动补出正式正文' : '已请求模型补出正式正文');
          }
          if (typeof schedulePoll === 'function') schedulePoll(350);
          return r;
        }
        if (typeof showToast === 'function') {
          showToast(r?.error || r?.actionResult?.error || '补出正文请求失败，请稍后重试');
        }
        return r;
      } catch (err) {
        if (typeof showToast === 'function') {
          showToast(typeof humanizeRemoteError === 'function' ? humanizeRemoteError(err?.message, '补出正文请求失败，请稍后重试') : '补出正文请求失败，请稍后重试');
        }
        return null;
      } finally {
        emptyReplyRecoverInflight = false;
        refreshAllEmptyReplyRecoverButtons();
      }
    }

    function getThoughtContentSig(m) {
      if (!m) return '';
      const txt = getThoughtFallbackText(m);
      const cnt = Array.isArray(m.thoughts) ? m.thoughts.length : 0;
      return cnt + ':' + txt.length + ':' + txt.slice(0, 32) + ':' + txt.slice(-32);
    }

    function getThoughtFallbackText(m) {
      if (!m) return '';
      if (m.thoughtText) return String(m.thoughtText);
      if (Array.isArray(m.thoughts) && m.thoughts.length) {
        return m.thoughts.map((t) => String(t || '').trim()).filter(Boolean).join('\n\n');
      }
      return '';
    }

    function shouldTranslateThoughtParagraph(text) {
      const s = String(text || '').trim();
      if (!s || s.length < 8) return false;
      const zhCount = (s.match(/[\u4e00-\u9fff]/g) || []).length;
      const enWords = (s.match(/\b[a-zA-Z]{2,}\b/g) || []).length;
      return zhCount < 2 && enWords >= 3;
    }

    function setThoughtZhCacheEntry(rawSrc, zhText) {
      const src = String(rawSrc || '').trim();
      const zh = String(zhText || '').trim();
      if (!src || !zh) return;
      if (thoughtZhLruCache.has(src)) thoughtZhLruCache.delete(src);
      thoughtZhLruCache.set(src, zh);
      while (thoughtZhLruCache.size > MAX_CLIENT_THOUGHT_ZH_ENTRIES) {
        const oldest = thoughtZhLruCache.keys().next().value;
        if (oldest === undefined) break;
        thoughtZhLruCache.delete(oldest);
      }
    }

    function getThoughtZhCacheEntry(rawSrc) {
      const src = String(rawSrc || '').trim();
      if (!src) return '';
      const hit = thoughtZhLruCache.get(src);
      if (!hit) return '';
      thoughtZhLruCache.delete(src);
      thoughtZhLruCache.set(src, hit);
      return hit;
    }

    function splitLongThoughtBlock(block, maxLen = 1200) {
      const s = String(block || '');
      if (s.length <= maxLen) return [s];
      const parts = [];
      let rest = s;
      while (rest.length > Math.floor(maxLen * 1.15)) {
        let cut = rest.lastIndexOf('\n', maxLen);
        if (cut < maxLen * 0.4) cut = rest.lastIndexOf('. ', maxLen);
        if (cut < maxLen * 0.4) cut = rest.lastIndexOf('; ', maxLen);
        if (cut < maxLen * 0.4) cut = rest.lastIndexOf(', ', maxLen);
        if (cut < maxLen * 0.4) cut = rest.lastIndexOf(' ', maxLen);
        if (cut < maxLen * 0.2) cut = maxLen;
        else cut += 1;
        parts.push(rest.slice(0, cut));
        rest = rest.slice(cut);
      }
      if (rest) parts.push(rest);
      return parts;
    }

    function splitThoughtParagraphs(rawText) {
      const text = String(rawText || '').replace(/\r\n?/g, '\n');
      if (!text.trim()) return [];
      const blocks = text.split(/\n{2,}/);
      const out = [];
      for (let bIdx = 0; bIdx < blocks.length; bIdx++) {
        const block = blocks[bIdx];
        if (bIdx > 0) out.push({ text: '\n\n', translatable: false });
        if (block.length > 1200 && block.includes('\n')) {
          const lines = block.split('\n');
          for (let lIdx = 0; lIdx < lines.length; lIdx++) {
            if (lIdx > 0) out.push({ text: '\n', translatable: false });
            const line = lines[lIdx];
            for (const seg of splitLongThoughtBlock(line, 1200)) {
              out.push({ text: seg, translatable: shouldTranslateThoughtParagraph(seg) });
            }
          }
        } else {
          for (const seg of splitLongThoughtBlock(block, 1200)) {
            out.push({ text: seg, translatable: shouldTranslateThoughtParagraph(seg) });
          }
        }
      }
      return out;
    }

    function collectThoughtEnglishParagraphs(m) {
      if (!m) return [];
      const sources = (Array.isArray(m.thoughts) && m.thoughts.length > 1)
        ? m.thoughts.map((t) => String(t || '').trim()).filter(Boolean)
        : [getThoughtFallbackText(m)].filter(Boolean);
      const out = [];
      const seen = new Set();
      for (const src of sources) {
        for (const seg of splitThoughtParagraphs(src)) {
          if (!seg.translatable) continue;
          const key = seg.text.trim();
          if (!key || seen.has(key)) continue;
          seen.add(key);
          out.push(key);
        }
      }
      return out;
    }

    function hasThoughtEnglishContent(m) {
      return collectThoughtEnglishParagraphs(m).length > 0;
    }

    function hasThoughtTranslatedCache(m) {
      const paras = collectThoughtEnglishParagraphs(m);
      return paras.some((p) => Boolean(getThoughtZhCacheEntry(p)));
    }

    function applyThoughtZhToText(rawText, useRaw) {
      const text = String(rawText || '');
      if (!text || useRaw) return text;
      const segs = splitThoughtParagraphs(text);
      if (!segs.length) return text;
      return segs.map((seg) => {
        if (!seg.translatable) return seg.text;
        const zh = getThoughtZhCacheEntry(seg.text);
        return zh || seg.text;
      }).join('');
    }

    function resolveThoughtLangBtnState(m, idx) {
      const isLoading = thoughtTranslatingIdxSet.has(idx);
      const isZhEnabled = thoughtZhEnabledIdxSet.has(idx);
      const hasTranslated = hasThoughtTranslatedCache(m);
      const errMsg = thoughtTranslateErrorMap.get(idx);
      if (isLoading) {
        return { label: '翻译中…', cls: ' is-loading', disabled: true, title: '正在将思考过程翻译为中文' };
      }
      if (isZhEnabled && errMsg) {
        return { label: '重译', cls: ' is-error', disabled: false, title: errMsg };
      }
      if (isZhEnabled && hasTranslated) {
        return { label: '原文', cls: ' is-zh', disabled: false, title: '切换回原始英文思考过程' };
      }
      return { label: '译文', cls: '', disabled: false, title: '点击将思考过程翻译为中文' };
    }

    function syncThoughtBoxDomAfterChange(idx) {
      const detailsEl = msgEl?.querySelector?.('.thought-box[data-thought-idx="' + idx + '"]');
      if (!detailsEl) return;
      const m = sessionMsgsByIndex.get(idx);
      if (!m) return;
      const langBtn = detailsEl.querySelector('.thought-lang-btn[data-thought-lang-idx]');
      if (langBtn) {
        const st = resolveThoughtLangBtnState(m, idx);
        langBtn.textContent = st.label;
        langBtn.title = st.title;
        langBtn.disabled = st.disabled;
        langBtn.classList?.toggle?.('is-loading', st.cls.includes('is-loading'));
        langBtn.classList?.toggle?.('is-zh', st.cls.includes('is-zh'));
        langBtn.classList?.toggle?.('is-error', st.cls.includes('is-error'));
      }
      const isOpen = Boolean(detailsEl.open || (typeof detailsEl.hasAttribute === 'function' && detailsEl.hasAttribute('open')));
      if (isOpen) {
        let bodyDiv = detailsEl.querySelector('.thought-body');
        if (!bodyDiv) {
          const fallbackTxt = getThoughtFallbackText(m);
          if (fallbackTxt || (Array.isArray(m?.thoughts) && m.thoughts.length)) {
            bodyDiv = document.createElement('div');
            bodyDiv.className = 'thought-body';
            detailsEl.appendChild(bodyDiv);
          }
        }
        if (bodyDiv) {
          const prevScrollTop = Number(bodyDiv.scrollTop || 0);
          bodyDiv.innerHTML = buildThoughtBodyInnerHtml(m);
          if (prevScrollTop > 0) bodyDiv.scrollTop = prevScrollTop;
        }
      }
    }

    async function translateThoughtIndices(indices, opts = {}) {
      const list = Array.isArray(indices) ? indices : [indices];
      const maxBoxes = Math.max(1, Number(opts.maxBoxes) || MAX_CLIENT_THOUGHT_AUTO_BOXES);
      const uniqueIndices = [];
      const seenIdx = new Set();
      for (const rawIdx of list) {
        const idx = Number(rawIdx);
        if (!Number.isFinite(idx) || seenIdx.has(idx)) continue;
        if (!thoughtZhEnabledIdxSet.has(idx)) continue;
        if (thoughtTranslatingIdxSet.has(idx)) continue;
        seenIdx.add(idx);
        uniqueIndices.push(idx);
      }
      const targetIndices = uniqueIndices.slice(-maxBoxes);
      const pendingTexts = [];
      const seenText = new Set();
      const activeIdxList = [];
      for (const idx of targetIndices) {
        const m = sessionMsgsByIndex.get(idx);
        if (!m) continue;
        const paras = collectThoughtEnglishParagraphs(m);
        let needsFetch = false;
        for (const p of paras) {
          if (getThoughtZhCacheEntry(p)) continue;
          needsFetch = true;
          if (!seenText.has(p) && pendingTexts.length < MAX_CLIENT_THOUGHT_ZH_ENTRIES) {
            seenText.add(p);
            pendingTexts.push(p);
          }
        }
        if (needsFetch && pendingTexts.length > 0) {
          activeIdxList.push(idx);
          thoughtTranslateErrorMap.delete(idx);
        } else {
          thoughtTranslateErrorMap.delete(idx);
          syncThoughtBoxDomAfterChange(idx);
        }
      }
      if (!pendingTexts.length || !activeIdxList.length) return;

      const reqEpoch = msgCacheEpoch;
      const reqSid = activeMsgSessionId;
      for (const idx of activeIdxList) {
        thoughtTranslatingIdxSet.add(idx);
        syncThoughtBoxDomAfterChange(idx);
      }
      const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
      if (ctrl) activeThoughtTranslateCtrls.add(ctrl);
      let hadError = false;
      let lastErrorMsg = '';
      try {
        const headers = { ...(typeof authHeaders === 'function' ? authHeaders() : {}), 'Content-Type': 'application/json' };
        for (let offset = 0; offset < pendingTexts.length; offset += 40) {
          if (ctrl?.signal?.aborted || reqEpoch !== msgCacheEpoch || reqSid !== activeMsgSessionId) break;
          const batchSlice = pendingTexts.slice(offset, offset + 40);
          const res = await fetchWithTimeout(
            (apiBase || '') + '/api/translate-thoughts',
            { method: 'POST', headers, body: JSON.stringify({ texts: batchSlice }), cache: 'no-store' },
            12000,
            ctrl
          );
          const data = res ? await res.json().catch(() => null) : null;
          if (!res || !res.ok) {
            hadError = true;
            lastErrorMsg = String(data?.error || '思考过程翻译失败，点击重试');
            continue;
          }
          if (reqEpoch !== msgCacheEpoch || reqSid !== activeMsgSessionId) return;
          if (Number(data?.stats?.rejected || 0) > 0 || Number(data?.stats?.failed || 0) > 0) {
            hadError = true;
            lastErrorMsg = Number(data?.stats?.rejected || 0) > 0
              ? '部分内容超限未能翻译，点击重试'
              : '部分段落翻译失败，点击重试';
          }
          const map = (data && data.translations && typeof data.translations === 'object') ? data.translations : {};
          for (const [src, zh] of Object.entries(map)) {
            if (typeof zh === 'string' && zh.trim()) {
              setThoughtZhCacheEntry(src, zh);
            }
          }
        }
      } catch {
        if (!ctrl?.signal?.aborted) {
          hadError = true;
          lastErrorMsg = '翻译请求失败，点击重试';
        }
      } finally {
        if (ctrl) activeThoughtTranslateCtrls.delete(ctrl);
        if (reqEpoch === msgCacheEpoch && reqSid === activeMsgSessionId) {
          for (const idx of activeIdxList) {
            thoughtTranslatingIdxSet.delete(idx);
            const m = sessionMsgsByIndex.get(idx);
            const hasMissing = m ? collectThoughtEnglishParagraphs(m).some((p) => !getThoughtZhCacheEntry(p)) : false;
            if (hadError && hasMissing) {
              thoughtTranslateErrorMap.set(idx, lastErrorMsg || '翻译失败，点击重试');
            } else {
              thoughtTranslateErrorMap.delete(idx);
            }
            syncThoughtBoxDomAfterChange(idx);
          }
        }
      }
    }

    function buildThoughtBodyInnerHtml(m) {
      if (!m) return '';
      const useRaw = !thoughtZhEnabledIdxSet.has(m.msgIndex);
      const steps = Array.isArray(m.thoughts) && m.thoughts.length > 1
        ? m.thoughts.map((t) => String(t || '').trim()).filter(Boolean)
        : [];
      if (steps.length > 1) {
        return steps.map((txt, idx) => (
          '<div class="thought-step"><div class="thought-step-hd">步骤 ' + (idx + 1) + '</div><div class="thought-step-txt">' + esc(applyThoughtZhToText(txt, useRaw)) + '</div></div>'
        )).join('');
      }
      return esc(applyThoughtZhToText(getThoughtFallbackText(m), useRaw));
    }

    function hydrateThoughtDetails(detailsEl) {
      if (!detailsEl) return;
      const idx = Number(detailsEl.getAttribute('data-thought-idx'));
      if (!Number.isFinite(idx)) return;
      const isOpen = Boolean(detailsEl.open || (typeof detailsEl.hasAttribute === 'function' && detailsEl.hasAttribute('open')));
      if (isOpen) {
        openThoughtIdxSet.add(idx);
        const m = sessionMsgsByIndex.get(idx);
        if (!detailsEl.querySelector('.thought-body')) {
          const fallbackTxt = getThoughtFallbackText(m);
          if (fallbackTxt || (Array.isArray(m?.thoughts) && m.thoughts.length)) {
            const bodyDiv = document.createElement('div');
            bodyDiv.className = 'thought-body';
            const useRaw = !thoughtZhEnabledIdxSet.has(idx);
            if (Array.isArray(m.thoughts) && m.thoughts.length > 1) {
              bodyDiv.innerHTML = buildThoughtBodyInnerHtml(m);
            } else {
              bodyDiv.textContent = applyThoughtZhToText(fallbackTxt, useRaw);
            }
            detailsEl.appendChild(bodyDiv);
          }
        }
      } else {
        openThoughtIdxSet.delete(idx);
      }
      if (typeof syncChatNavThinkState === 'function') syncChatNavThinkState();
    }

    function getAllThoughtBoxes(containerEl) {
      const root = containerEl || msgEl;
      if (!root) return [];
      return Array.from(root.querySelectorAll('.thought-box'));
    }

    function hasHiddenThoughtBoxes(boxes) {
      if (
        !document.body?.classList?.contains?.('hide-thinking')
        || document.body?.classList?.contains?.('chat-nav-reveal-thinking')
      ) {
        return false;
      }
      return Array.isArray(boxes) && boxes.some((b) => !b.closest?.('.msg.assistant.is-thought-only-final'));
    }

    function toggleAllThoughtBoxes(containerEl) {
      const boxes = getAllThoughtBoxes(containerEl);
      if (!boxes.length) return false;
      const hiddenByPref = hasHiddenThoughtBoxes(boxes);
      const shouldOpen = hiddenByPref || boxes.some((b) => !(b.open || (typeof b.hasAttribute === 'function' && b.hasAttribute('open'))));
      if (shouldOpen) {
        if (document.body?.classList?.contains?.('hide-thinking')) {
          document.body.classList.add('chat-nav-reveal-thinking');
        }
      } else {
        document.body?.classList?.remove?.('chat-nav-reveal-thinking');
      }
      for (const b of boxes) {
        b.open = shouldOpen;
        if (typeof b.setAttribute === 'function' && typeof b.removeAttribute === 'function') {
          if (shouldOpen) b.setAttribute('open', '');
          else b.removeAttribute('open');
        }
        hydrateThoughtDetails(b);
      }
      if (typeof syncChatNavThinkState === 'function') syncChatNavThinkState();
      return true;
    }

    function getOrderedSessionMessages() {
      return Array.from(sessionMsgsByIndex.values()).sort((a, b) => (a.msgIndex - b.msgIndex));
    }

    function findMissingMsgRanges(totalCount) {
      if (sessionMsgsByIndex.size === 0) return [];
      const keys = Array.from(sessionMsgsByIndex.keys()).sort((a, b) => a - b);
      const minIdx = keys[0];
      const maxKey = keys[keys.length - 1];
      const maxEnd = (Number.isFinite(totalCount) && totalCount > 0) ? Math.max(totalCount, maxKey + 1) : (maxKey + 1);
      const keySet = new Set(keys);
      const ranges = [];
      let gapStart = -1;
      for (let idx = minIdx; idx < maxEnd; idx++) {
        if (!keySet.has(idx)) {
          if (gapStart < 0) gapStart = idx;
        } else if (gapStart >= 0) {
          ranges.push([gapStart, idx]);
          gapStart = -1;
        }
      }
      if (gapStart >= 0) ranges.push([gapStart, maxEnd]);
      return ranges;
    }

    async function backfillMissingMsgGaps(expectedSid) {
      if (backfillingMsgGaps || !expectedSid || expectedSid === '__new__' || expectedSid !== activeMsgSessionId || activeMsgHistorySource !== 'trajectory') return;
      const reqEpoch = msgCacheEpoch;
      backfillingMsgGaps = true;
      try {
        while (reqEpoch === msgCacheEpoch && expectedSid === activeMsgSessionId && activeMsgHistorySource === 'trajectory') {
          const totalCount = parseNonNegativeInt(latestSnap?.totalMessages);
          if (totalCount === null) break;
          const ranges = findMissingMsgRanges(totalCount);
          if (!ranges.length) break;
          const [gapStart, gapEnd] = ranges[0];
          let cursorEnd = gapEnd;
          let progressed = false;
          while (cursorEnd > gapStart && reqEpoch === msgCacheEpoch && expectedSid === activeMsgSessionId && activeMsgHistorySource === 'trajectory') {
            const chunkLim = Math.max(1, Math.min(200, cursorEnd - gapStart));
            const q = '/api/messages?sessionId=' + encodeURIComponent(expectedSid) + '&before=' + cursorEnd + '&limit=' + chunkLim;
            const res = await fetchWithTimeout((apiBase || '') + q, { headers: authHeaders(), cache: 'no-store' }, 5000);
            if (res.status === 401) { location.reload(); return; }
            if (!res.ok) throw new Error('HTTP ' + res.status);
            const data = await res.json();
            if (reqEpoch !== msgCacheEpoch || expectedSid !== activeMsgSessionId || activeMsgHistorySource !== 'trajectory') return;
            const rows = Array.isArray(data?.messages) ? data.messages : [];
            if (!rows.length) break;
            const parsedStart = parseNonNegativeInt(data?.startIndex);
            const baseIdx = parsedStart !== null ? parsedStart : Math.max(0, cursorEnd - rows.length);
            for (let i = 0; i < rows.length; i++) {
              const m = rows[i];
              if (!m) continue;
              const parsedMIdx = parseNonNegativeInt(m.msgIndex);
              const mIdx = parsedMIdx !== null ? parsedMIdx : (baseIdx + i);
              sessionMsgsByIndex.set(mIdx, { ...m, msgIndex: mIdx });
              progressed = true;
            }
            renderMessagesView(latestSnap);
            if (baseIdx >= cursorEnd) break;
            cursorEnd = baseIdx;
          }
          if (!progressed) break;
        }
      } catch {
      } finally {
        if (reqEpoch === msgCacheEpoch) {
          backfillingMsgGaps = false;
        }
      }
    }

    function setMsgScrollTop(nextTop) {
      const maxScroll = Math.max(0, (msgEl.scrollHeight || 0) - (msgEl.clientHeight || 0));
      const clamped = (msgEl.scrollHeight > 0 && msgEl.clientHeight > 0)
        ? Math.max(0, Math.min(maxScroll, nextTop))
        : Math.max(0, nextTop);
      programmaticScrollTop = clamped;
      msgEl.scrollTop = clamped;
    }

    function measureMsgViewportMetrics(el) {
      if (!el || typeof el.offsetTop !== 'number') return null;
      const byOffset = el.offsetTop - msgEl.scrollTop;
      const er = typeof el.getBoundingClientRect === 'function' ? el.getBoundingClientRect() : null;
      const br = typeof msgEl.getBoundingClientRect === 'function' ? msgEl.getBoundingClientRect() : null;
      const h = (typeof el.offsetHeight === 'number' && el.offsetHeight > 0) ? el.offsetHeight : (er?.height || 0);
      if (er && br && Number.isFinite(er.top) && Number.isFinite(br.top) && Math.abs((er.top - br.top) - byOffset) < 4) {
        return { offset: er.top - br.top, height: er.height || h };
      }
      return { offset: byOffset, height: h };
    }

    function captureReadingAnchor() {
      const fallbackTop = msgEl.scrollTop;
      const nodes = msgEl.querySelectorAll('[data-msg-idx]');
      if (!nodes.length) return { msgIndex: null, viewportOffset: 0, fallbackTop };
      let chosen = null;
      let chosenMetrics = null;
      for (let i = 0; i < nodes.length; i++) {
        const m = measureMsgViewportMetrics(nodes[i]);
        if (!m) return { msgIndex: null, viewportOffset: 0, fallbackTop };
        chosen = nodes[i];
        chosenMetrics = m;
        if (m.offset + m.height > 0.5 || (m.height === 0 && m.offset >= 0)) {
          break;
        }
      }
      if (!chosen || !chosenMetrics) return { msgIndex: null, viewportOffset: 0, fallbackTop };
      const idx = Number(chosen.getAttribute('data-msg-idx'));
      if (!Number.isFinite(idx)) return { msgIndex: null, viewportOffset: 0, fallbackTop };
      return { msgIndex: idx, viewportOffset: chosenMetrics.offset, fallbackTop };
    }

    function restoreReadingAnchor(anchor) {
      if (!anchor) return;
      if (anchor.msgIndex !== null && anchor.msgIndex !== undefined) {
        const targetEl = msgEl.querySelector('[data-msg-idx="' + anchor.msgIndex + '"]');
        const curMetrics = measureMsgViewportMetrics(targetEl);
        if (curMetrics) {
          setMsgScrollTop(msgEl.scrollTop + (curMetrics.offset - anchor.viewportOffset));
          return;
        }
      }
      setMsgScrollTop(anchor.fallbackTop);
    }

    function formatMobileFoldLabel(kind, collapsed, lineCount) {
      if (kind === 'code') {
        if (collapsed) return lineCount > 1 ? ('▸ 展开代码（共 ' + lineCount + ' 行）') : '▸ 展开代码';
        return lineCount > 1 ? ('▾ 收起代码（共 ' + lineCount + ' 行）') : '▾ 收起代码';
      }
      if (kind === 'user') return collapsed ? '▸ 展开消息' : '▾ 收起消息';
      return collapsed ? '▸ 展开全文' : '▾ 收起长回复';
    }

    function insertMobileFoldBar(targetEl, foldKey, kind, state, lineCount, isUser) {
      if (!targetEl || !targetEl.parentElement) return;
      const collapsed = state === 'collapsed';
      targetEl.classList.toggle('foldable-collapsed', collapsed);
      targetEl.dataset.foldTargetKey = foldKey;
      const bar = document.createElement('div');
      bar.className = isUser ? 'fold-bar is-user' : 'fold-bar';
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'fold-btn';
      btn.dataset.foldKey = foldKey;
      btn.dataset.foldKind = kind;
      if (lineCount > 0) btn.dataset.foldLines = String(lineCount);
      btn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
      btn.textContent = formatMobileFoldLabel(kind, collapsed, lineCount);
      bar.appendChild(btn);
      targetEl.parentElement.insertBefore(bar, targetEl.nextSibling);
    }

    const COPY_ICON_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
    const CHECK_ICON_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>';

    function syncFallbackCopy(rawStr) {
      const str = String(rawStr ?? '');
      if (!str || typeof document === 'undefined' || !document.body) return false;
      const taTmp = document.createElement('textarea');
      taTmp.value = str;
      taTmp.setAttribute('readonly', '');
      taTmp.setAttribute('aria-hidden', 'true');
      taTmp.style.cssText = 'position:fixed;top:0;left:0;width:1px;height:1px;padding:0;border:0;opacity:0;font-size:16px;pointer-events:none;';
      const prevActive = document.activeElement;
      const sel = typeof window !== 'undefined' && typeof window.getSelection === 'function' ? window.getSelection() : null;
      const savedRanges = [];
      if (sel && sel.rangeCount > 0 && typeof sel.getRangeAt === 'function') {
        for (let i = 0; i < sel.rangeCount; i++) {
          try { savedRanges.push(sel.getRangeAt(i)); } catch {}
        }
      }
      document.body.appendChild(taTmp);
      let ok = false;
      try {
        if (typeof taTmp.focus === 'function') {
          try { taTmp.focus({ preventScroll: true }); } catch { try { taTmp.focus(); } catch {} }
        }
        if (typeof taTmp.select === 'function') {
          try { taTmp.select(); } catch {}
        }
        if (typeof taTmp.setSelectionRange === 'function') {
          try { taTmp.setSelectionRange(0, str.length); } catch {}
        }
        ok = Boolean(typeof document.execCommand === 'function' && document.execCommand('copy'));
        if (!ok && sel && typeof document.createRange === 'function' && typeof sel.removeAllRanges === 'function' && typeof sel.addRange === 'function') {
          try {
            const range = document.createRange();
            range.selectNodeContents(taTmp);
            sel.removeAllRanges();
            sel.addRange(range);
            ok = Boolean(typeof document.execCommand === 'function' && document.execCommand('copy'));
          } catch {}
        }
      } catch {
        ok = false;
      } finally {
        try { taTmp.remove(); } catch {}
        if (sel && typeof sel.removeAllRanges === 'function') {
          try {
            sel.removeAllRanges();
            for (const r of savedRanges) sel.addRange?.(r);
          } catch {}
        }
        if (prevActive && typeof prevActive.focus === 'function' && prevActive !== taTmp) {
          try { prevActive.focus({ preventScroll: true }); } catch { try { prevActive.focus(); } catch {} }
        }
      }
      return ok;
    }

    async function copyTextToClipboard(rawText) {
      const str = String(rawText ?? '');
      if (!str) return false;
      const canAsyncClipboard = Boolean(
        typeof window !== 'undefined' &&
        window.isSecureContext &&
        typeof navigator !== 'undefined' &&
        navigator.clipboard &&
        typeof navigator.clipboard.writeText === 'function'
      );
      if (!canAsyncClipboard) {
        return syncFallbackCopy(str);
      }
      try {
        await navigator.clipboard.writeText(str);
        return true;
      } catch {
        return syncFallbackCopy(str);
      }
    }

    function resolveCopyableMessageText(m) {
      if (!m || typeof m !== 'object') return '';
      if (m.role === 'user') {
        let userText = String(m.text || '');
        const atts = Array.isArray(m.attachments) ? m.attachments : [];
        const hasRenderedImgs = atts.some((att) => att && att.kind === 'image' && (att.inlineUrl || att.path));
        if (hasRenderedImgs) {
          userText = userText
            .replace(/\n?\[附带\s*\d+\s*张图片\]\s*$/g, '')
            .replace(/^\[图片附件\]$/g, '')
            .trim();
        }
        return userText.trim() || String(m.text || '').trim();
      }
      const mainText = String(m.text || '').trim();
      if (mainText) return mainText;
      return String(getThoughtFallbackText(m) || '').trim();
    }

    function flashCopyButtonState(btn, ok, defaultLabel) {
      if (ok) {
        if (btn) {
          if (btn._copyResetTimer) clearTimeout(btn._copyResetTimer);
          btn.classList?.add('is-copied');
          btn.innerHTML = CHECK_ICON_SVG + '<span>已复制</span>';
          btn._copyResetTimer = setTimeout(() => {
            btn.classList?.remove('is-copied');
            btn.innerHTML = COPY_ICON_SVG + '<span>' + esc(defaultLabel || '复制') + '</span>';
            btn._copyResetTimer = null;
          }, 1500);
        }
        showToast('已复制到剪贴板');
      } else {
        showToast('当前浏览器暂不支持一键复制，可直接长按文字手动选择复制');
      }
    }

    function clearMobileCopyActions() {
      if (!msgEl || typeof msgEl.querySelectorAll !== 'function') return;
      msgEl.querySelectorAll('.msg-copy-btn, .code-copy-btn').forEach((btn) => {
        if (btn._copyResetTimer) {
          clearTimeout(btn._copyResetTimer);
          btn._copyResetTimer = null;
        }
      });
      msgEl.querySelectorAll('.msg-actions, .code-copy-bar, .msg-inline-edit-box').forEach((el) => el.remove());
    }

    function buildUserMsgActionBar(idx, m, copyTxt, archivedConv) {
      const stepIdx = parseNonNegativeInt(m?.stepIndex);
      const curSessId = typeof activeMsgSessionId !== 'undefined' ? activeMsgSessionId : '';
      const canEditOrRecall = Boolean(
        idx !== null &&
        stepIdx !== null &&
        !archivedConv &&
        curSessId &&
        curSessId !== '__new__'
      );
      if (!copyTxt && !canEditOrRecall) return null;
      const bar = document.createElement('div');
      bar.className = 'msg-actions is-user';
      if (copyTxt) {
        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'msg-copy-btn';
        if (idx !== null) {
          copyBtn.dataset.msgCopyIdx = String(idx);
          copyBtn.setAttribute('data-msg-copy-idx', String(idx));
        }
        copyBtn.setAttribute('aria-label', '复制消息');
        copyBtn.innerHTML = COPY_ICON_SVG + '<span>复制</span>';
        bar.appendChild(copyBtn);
      }
      if (canEditOrRecall) {
        if (copyTxt) {
          const editBtn = document.createElement('button');
          editBtn.type = 'button';
          editBtn.className = 'msg-edit-btn';
          editBtn.dataset.msgEditIdx = String(idx);
          editBtn.dataset.stepIdx = String(stepIdx);
          editBtn.setAttribute('data-msg-edit-idx', String(idx));
          editBtn.setAttribute('data-step-idx', String(stepIdx));
          editBtn.setAttribute('aria-label', '编辑重发');
          editBtn.title = '编辑并重发（默认仅撤回对话，保留本地代码改动）';
          editBtn.innerHTML = EDIT_ICON_SVG + '<span>编辑重发</span>';
          bar.appendChild(editBtn);
        }
        const recallBtn = document.createElement('button');
        recallBtn.type = 'button';
        recallBtn.className = 'msg-recall-btn';
        recallBtn.dataset.msgRecallIdx = String(idx);
        recallBtn.dataset.stepIdx = String(stepIdx);
        recallBtn.setAttribute('data-msg-recall-idx', String(idx));
        recallBtn.setAttribute('data-step-idx', String(stepIdx));
        recallBtn.setAttribute('aria-label', '撤回消息');
        recallBtn.title = '撤回此条消息及后续对话记录（默认保留本地代码改动）';
        recallBtn.innerHTML = RECALL_ICON_SVG + '<span>撤回</span>';
        bar.appendChild(recallBtn);
      }
      return bar;
    }

    function attachMobileCopyActions() {
      if (!msgEl || typeof msgEl.querySelectorAll !== 'function') return;
      clearMobileCopyActions();
      msgEl.querySelectorAll('.msg.assistant').forEach((aEl) => {
        if (!aEl.classList?.contains('assistant')) return;
        const pres = Array.from(aEl.querySelectorAll('.md-body pre'));
        for (const pre of pres) {
          const codeEl = pre.querySelector('code');
          if (!String(codeEl?.textContent || '').trim()) continue;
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
        }
        const idx = parseNonNegativeInt(aEl.dataset?.msgIdx ?? aEl.getAttribute?.('data-msg-idx'));
        const m = idx !== null ? sessionMsgsByIndex.get(idx) : null;
        const copyTxt = m ? resolveCopyableMessageText(m) : String(aEl.querySelector('.md-body')?.textContent || '').trim();
        if (!copyTxt) return;
        const bar = document.createElement('div');
        bar.className = 'msg-actions';
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'msg-copy-btn';
        if (idx !== null) {
          btn.dataset.msgCopyIdx = String(idx);
          btn.setAttribute('data-msg-copy-idx', String(idx));
        }
        btn.setAttribute('aria-label', '复制回复');
        btn.innerHTML = COPY_ICON_SVG + '<span>复制</span>';
        bar.appendChild(btn);
        aEl.appendChild(bar);
      });

      const snapRef = typeof latestSnap !== 'undefined' ? latestSnap : null;
      const archivedConv = typeof isCurrentConvArchivedForActions === 'function'
        ? isCurrentConvArchivedForActions(snapRef)
        : Boolean(snapRef && (snapRef.isNewConversation || snapRef.isArchived || snapRef.archived));
      msgEl.querySelectorAll('.msg.user').forEach((uEl) => {
        if (!uEl.classList?.contains('user')) return;
        const group = uEl.closest?.('.msg-user-group');
        const idx = parseNonNegativeInt(uEl.dataset?.msgIdx ?? uEl.getAttribute?.('data-msg-idx') ?? group?.dataset?.msgIdx ?? group?.getAttribute?.('data-msg-idx'));
        const m = idx !== null ? sessionMsgsByIndex.get(idx) : null;
        const copyTxt = m ? resolveCopyableMessageText(m) : String(uEl.textContent || '').trim();
        const bar = buildUserMsgActionBar(idx, m, copyTxt, archivedConv);
        if (!bar) return;
        const nextEl = uEl.nextElementSibling;
        const anchor = (nextEl && nextEl.classList?.contains('fold-bar')) ? nextEl : uEl;
        if (!anchor.parentElement) return;
        anchor.parentElement.insertBefore(bar, anchor.nextSibling || null);
      });

      msgEl.querySelectorAll('.msg-user-group').forEach((group) => {
        if (group.querySelector('.msg.user') || group.querySelector('.msg-actions.is-user')) return;
        const idx = parseNonNegativeInt(group.dataset?.msgIdx ?? group.getAttribute?.('data-msg-idx'));
        const m = idx !== null ? sessionMsgsByIndex.get(idx) : null;
        const copyTxt = m ? resolveCopyableMessageText(m) : '';
        const bar = buildUserMsgActionBar(idx, m, copyTxt, archivedConv);
        if (bar) group.appendChild(bar);
      });
    }

    function closeInlineMsgEditBox(force = false) {
      if (msgRevertSubmitting && !force) return;
      activeInlineEditState = null;
      msgEl?.querySelectorAll?.('.msg-inline-edit-box')?.forEach?.((el) => el.remove());
    }

    function readInlineEditRecovery() {
      try {
        const raw = sessionStorage?.getItem?.(INLINE_EDIT_RECOVERY_KEY);
        if (!raw) return null;
        const trimmed = String(raw).trim();
        if (!trimmed) return null;
        if (trimmed.startsWith('{')) {
          const parsed = JSON.parse(trimmed);
          const text = String(parsed?.text || '').trim();
          const convId = String(parsed?.convId || '').trim();
          return text ? { convId, text } : null;
        }
        return { convId: '', text: String(raw) };
      } catch {
        return null;
      }
    }

    function saveInlineEditRecovery(convId, text) {
      try {
        if (!text) return;
        sessionStorage?.setItem?.(INLINE_EDIT_RECOVERY_KEY, JSON.stringify({
          convId: String(convId || '').trim(),
          text: String(text),
          at: Date.now()
        }));
      } catch {}
    }

    function clearInlineEditRecovery() {
      try { sessionStorage?.removeItem?.(INLINE_EDIT_RECOVERY_KEY); } catch {}
    }

    function hideInlineEditRecoveryBanner() {
      const existing = typeof $ === 'function'
        ? $('msg-edit-recovery-banner')
        : document.getElementById?.('msg-edit-recovery-banner');
      const hadClass = Boolean(document.body?.classList?.contains?.('has-recovery-banner'));
      if (!existing && !hadClass) return;
      if (existing && typeof existing.remove === 'function') existing.remove();
      document.body?.classList?.remove?.('has-recovery-banner');
      if (typeof syncComposerTextareaHeight === 'function') syncComposerTextareaHeight();
    }

    function showInlineEditRecoveryBanner(text, convId) {
      const recoveryText = String(text || '');
      if (!recoveryText.trim()) return;
      hideInlineEditRecoveryBanner();
      const dock = document.querySelector?.('.composer-dock') || msgEl?.parentElement || document.body;
      if (!dock) return;
      document.body?.classList?.add?.('has-recovery-banner');
      const banner = document.createElement('div');
      banner.id = 'msg-edit-recovery-banner';
      banner.className = 'msg-edit-recovery-banner';
      banner.setAttribute('role', 'region');
      banner.setAttribute('aria-label', '编辑草稿恢复提示');
      banner.dataset.recoveryConvId = String(convId || '');

      const head = document.createElement('div');
      head.className = 'msg-edit-recovery-head';
      head.textContent = '旧对话已撤回，但自动重发失败。请填入输入框或复制保存内容以免丢失：';

      const preview = document.createElement('div');
      preview.className = 'msg-edit-recovery-preview';
      preview.textContent = recoveryText;

      const acts = document.createElement('div');
      acts.className = 'msg-edit-recovery-acts';

      const fillBtn = document.createElement('button');
      fillBtn.type = 'button';
      fillBtn.className = 'conv-btn-primary msg-edit-recovery-fill';
      fillBtn.textContent = '填入输入框';
      fillBtn.addEventListener('click', () => {
        if (typeof ta !== 'undefined' && ta) {
          const cur = String(ta.value || '');
          ta.value = cur.trim() ? (cur.trimEnd() + '\n\n' + recoveryText) : recoveryText;
          if (typeof autoGrow === 'function') autoGrow();
          try { ta.focus(); } catch {}
        }
        clearInlineEditRecovery();
        hideInlineEditRecoveryBanner();
        showToast('已将编辑内容填入输入框');
      });

      const copyBtn = document.createElement('button');
      copyBtn.type = 'button';
      copyBtn.className = 'conv-btn-ghost msg-edit-recovery-copy';
      copyBtn.textContent = '复制内容';
      copyBtn.addEventListener('click', async () => {
        const ok = typeof copyTextToClipboard === 'function' ? await copyTextToClipboard(recoveryText) : false;
        if (ok) {
          clearInlineEditRecovery();
          hideInlineEditRecoveryBanner();
          showToast('已复制到剪贴板');
        } else {
          showToast('复制受限，请直接点击「填入输入框」或手动复制上方内容');
        }
      });

      const dismissBtn = document.createElement('button');
      dismissBtn.type = 'button';
      dismissBtn.className = 'conv-btn-ghost msg-edit-recovery-dismiss';
      dismissBtn.textContent = '关闭';
      dismissBtn.addEventListener('click', () => {
        clearInlineEditRecovery();
        hideInlineEditRecoveryBanner();
      });

      acts.appendChild(fillBtn);
      acts.appendChild(copyBtn);
      acts.appendChild(dismissBtn);
      banner.appendChild(head);
      banner.appendChild(preview);
      banner.appendChild(acts);

      const quoteBar = typeof $ === 'function' ? $('quote-bar') : document.getElementById?.('quote-bar');
      if (quoteBar && quoteBar.parentElement === dock && typeof dock.insertBefore === 'function') {
        dock.insertBefore(banner, quoteBar);
      } else {
        dock.appendChild(banner);
      }
      if (typeof syncComposerTextareaHeight === 'function') syncComposerTextareaHeight();
      if (msgEl && stickBottom) {
        const scrollBannerToBottom = () => {
          if (!msgEl || !stickBottom) return;
          if ((msgEl.scrollHeight || 0) > (msgEl.clientHeight || 0)) {
            setMsgScrollTop(msgEl.scrollHeight);
          } else {
            msgEl.scrollTop = msgEl.scrollHeight;
            programmaticScrollTop = msgEl.scrollTop;
          }
        };
        scrollBannerToBottom();
        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(scrollBannerToBottom);
        }
      }
    }

    function syncInlineEditRecoveryFromStorage() {
      if (msgRevertSubmitting) return;
      const rec = readInlineEditRecovery();
      if (!rec) {
        hideInlineEditRecoveryBanner();
        return;
      }
      const curSid = String(activeMsgSessionId || selectedConversationId || '').trim();
      if (rec.convId && (!curSid || curSid === '__new__' || rec.convId !== curSid)) {
        hideInlineEditRecoveryBanner();
        return;
      }
      const existing = typeof $ === 'function'
        ? $('msg-edit-recovery-banner')
        : document.getElementById?.('msg-edit-recovery-banner');
      if (existing && existing.querySelector?.('.msg-edit-recovery-preview')?.textContent === rec.text) {
        return;
      }
      showInlineEditRecoveryBanner(rec.text, rec.convId);
    }

    async function submitInlineMsgEdit() {
      const st = activeInlineEditState;
      if (!st || msgRevertSubmitting) return;
      const nextText = String(st.draftText || '').trim();
      if (!nextText) {
        st.errorText = '消息内容不能为空';
        syncActiveInlineEditMount(true);
        return;
      }
      if (latestSnap?.busy) {
        st.errorText = '智能体正在生成中，请先停止生成或等当前回复结束后再编辑重发';
        syncActiveInlineEditMount(false);
        return;
      }
      const curSid = String(selectedConversationId || activeMsgSessionId || '').trim();
      if (st.convId && curSid && curSid !== st.convId) {
        st.errorText = '当前已切换到其他会话，为防止误撤回已中止操作';
        syncActiveInlineEditMount(false);
        return;
      }
      if (!st.conversationOnly && !st.dangerArmed) {
        st.dangerArmed = true;
        st.errorText = '警告：已取消「仅撤回对话」，确认后将连同此轮之后的本地文件修改一并回滚！请再次点击确认。';
        syncActiveInlineEditMount(false);
        return;
      }
      msgRevertSubmitting = true;
      st.submitting = true;
      st.errorText = '';
      syncActiveInlineEditMount(false);
      try {
        saveInlineEditRecovery(st.convId, nextText);
        const res = await apiAction({
          action: 'edit-sent-message',
          conversationId: st.convId,
          stepIndex: st.stepIdx,
          text: nextText,
          conversationOnly: st.conversationOnly !== false,
          confirmFileRollback: st.conversationOnly === false
        }, { skipAutoRender: true });
        if (res?.ok) {
          clearInlineEditRecovery();
          hideInlineEditRecoveryBanner();
          activeInlineEditState = null;
          resetMessageCacheAfterRevert(st.convId, st.stepIdx);
          if (res.snapshot) {
            renderSnapshot(res.snapshot, { advanceFloorOnApply: true });
            invalidateInflightSnapshotPolls();
          } else if (typeof fetchSnapshot === 'function') {
            void fetchSnapshot({ manualRetry: true });
          }
          showToast('已撤回并重新发送');
        } else if (res?.reverted) {
          activeInlineEditState = null;
          resetMessageCacheAfterRevert(st.convId, st.stepIdx);
          if (res.snapshot) {
            renderSnapshot(res.snapshot, { advanceFloorOnApply: true });
            invalidateInflightSnapshotPolls();
          } else if (typeof fetchSnapshot === 'function') {
            void fetchSnapshot({ manualRetry: true });
          }
          const sameConv = String(selectedConversationId || activeMsgSessionId || '').trim() === st.convId;
          if (sameConv && typeof ta !== 'undefined' && ta && !String(ta.value || '').trim()) {
            ta.value = nextText;
            if (typeof autoGrow === 'function') autoGrow();
            try { ta.focus(); } catch {}
            clearInlineEditRecovery();
            hideInlineEditRecoveryBanner();
            showToast(res?.error || '旧对话已撤回，但自动重发失败；修改内容已放回输入框');
          } else {
            const copied = typeof copyTextToClipboard === 'function' ? await copyTextToClipboard(nextText) : false;
            if (copied) {
              clearInlineEditRecovery();
              hideInlineEditRecoveryBanner();
              showToast('旧对话已撤回，但自动重发失败；修改内容已复制到剪贴板');
            } else {
              saveInlineEditRecovery(st.convId, nextText);
              showInlineEditRecoveryBanner(nextText, st.convId);
              showToast(res?.error || '旧对话已撤回，但自动重发失败；请通过下方恢复条取回修改内容');
            }
          }
        } else {
          clearInlineEditRecovery();
          st.submitting = false;
          st.errorText = String(res?.error || res?.actionResult?.error || '未能撤回该条消息，原对话记录和本地代码均未受影响，请稍后重试');
          syncActiveInlineEditMount(false);
        }
      } catch (err) {
        if (activeInlineEditState === st) {
          st.submitting = false;
          st.errorText = humanizeRemoteError(err?.message, '编辑重发请求失败，请检查电脑端连接后重试');
          syncActiveInlineEditMount(false);
        }
      } finally {
        msgRevertSubmitting = false;
        if (activeInlineEditState === st) {
          st.submitting = false;
          syncActiveInlineEditMount(false);
        }
      }
    }

    function syncActiveInlineEditMount(restoreFocus) {
      if (!msgEl || typeof msgEl.querySelectorAll !== 'function') return;
      const st = activeInlineEditState;
      if (!st) {
        msgEl.querySelectorAll('.msg-inline-edit-box').forEach((el) => el.remove());
        return;
      }
      const curSid = String(activeMsgSessionId || selectedConversationId || '').trim();
      if (!curSid || curSid === '__new__' || curSid !== st.convId || isCurrentConvArchivedForActions(latestSnap)) {
        msgEl.querySelectorAll('.msg-inline-edit-box').forEach((el) => el.remove());
        if (!st.submitting) activeInlineEditState = null;
        return;
      }
      const existingBox = msgEl.querySelector('.msg-inline-edit-box');
      if (
        existingBox &&
        String(existingBox.dataset?.msgIdx ?? '') === String(st.msgIdx) &&
        String(existingBox.dataset?.stepIdx ?? '') === String(st.stepIdx) &&
        typeof existingBox._syncInlineEditUi === 'function'
      ) {
        existingBox._syncInlineEditUi();
        return;
      }
      msgEl.querySelectorAll('.msg-inline-edit-box').forEach((el) => el.remove());
      const targetEl = msgEl.querySelector('[data-msg-idx="' + st.msgIdx + '"]');
      if (!targetEl) return;
      let anchor = null;
      if (targetEl.classList?.contains('msg-user-group')) {
        anchor = targetEl.querySelector('.msg-actions.is-user') || targetEl.lastElementChild || targetEl;
      } else {
        let cur = targetEl.nextElementSibling;
        while (cur && cur.classList?.contains('fold-bar')) cur = cur.nextElementSibling;
        anchor = (cur && cur.classList?.contains('msg-actions') && cur.classList?.contains('is-user')) ? cur : targetEl;
      }
      if (!anchor || !anchor.parentElement) return;

      const box = document.createElement('div');
      box.className = 'msg-inline-edit-box';
      box.dataset.msgIdx = String(st.msgIdx);
      box.dataset.stepIdx = String(st.stepIdx);

      const tip = document.createElement('div');
      tip.className = 'msg-inline-edit-tip';
      tip.textContent = '重发会撤回此条之后的全部对话记录，再按新内容重新生成（默认保留本地代码改动）';

      const taEdit = document.createElement('textarea');
      taEdit.className = 'msg-inline-edit-ta';
      taEdit.rows = 3;
      taEdit.setAttribute('aria-label', '编辑已发消息内容');
      taEdit.value = st.draftText;
      taEdit.disabled = Boolean(st.submitting);

      const errEl = document.createElement('div');
      errEl.className = 'msg-inline-edit-err' + (st.dangerArmed ? ' is-danger-warn' : '');
      errEl.hidden = !st.errorText;
      errEl.textContent = st.errorText || '';

      const bar = document.createElement('div');
      bar.className = 'msg-inline-edit-bar';

      const optLbl = document.createElement('label');
      optLbl.className = 'msg-inline-edit-opt';
      const chk = document.createElement('input');
      chk.type = 'checkbox';
      chk.className = 'msg-inline-edit-chk';
      chk.checked = st.conversationOnly !== false;
      chk.disabled = Boolean(st.submitting);
      const optSpan = document.createElement('span');
      optSpan.textContent = '仅撤回对话记录，保留本地代码改动（取消勾选将同时回滚文件）';
      optLbl.appendChild(chk);
      optLbl.appendChild(optSpan);

      const btns = document.createElement('div');
      btns.className = 'msg-inline-edit-btns';
      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'conv-btn-ghost msg-inline-edit-cancel';
      cancelBtn.textContent = '取消';
      cancelBtn.disabled = Boolean(st.submitting);

      const submitBtn = document.createElement('button');
      submitBtn.type = 'button';
      submitBtn.className = (st.dangerArmed ? 'conv-btn-danger' : 'conv-btn-primary') + ' msg-inline-edit-submit';
      submitBtn.textContent = st.submitting
        ? '重发中…'
        : (st.dangerArmed ? '确认同时回滚本地代码并重发' : '保存并重发');
      submitBtn.disabled = Boolean(st.submitting);

      const syncDangerUi = () => {
        taEdit.disabled = Boolean(st.submitting);
        chk.checked = st.conversationOnly !== false;
        chk.disabled = Boolean(st.submitting);
        cancelBtn.disabled = Boolean(st.submitting);
        submitBtn.disabled = Boolean(st.submitting);
        submitBtn.className = (st.dangerArmed ? 'conv-btn-danger' : 'conv-btn-primary') + ' msg-inline-edit-submit';
        submitBtn.textContent = st.submitting
          ? '重发中…'
          : (st.dangerArmed ? '确认同时回滚本地代码并重发' : '保存并重发');
        errEl.className = 'msg-inline-edit-err' + (st.dangerArmed ? ' is-danger-warn' : '');
        errEl.hidden = !st.errorText;
        errEl.textContent = st.errorText || '';
      };
      box._syncInlineEditUi = syncDangerUi;

      taEdit.addEventListener('input', () => {
        st.draftText = taEdit.value;
        if (st.dangerArmed) {
          st.dangerArmed = false;
          if (st.errorText.includes('警告：')) st.errorText = '';
          syncDangerUi();
        } else if (st.errorText && !st.dangerArmed) {
          st.errorText = '';
          syncDangerUi();
        }
      });
      taEdit.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          closeInlineMsgEditBox();
        } else if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          void submitInlineMsgEdit();
        }
      });
      chk.addEventListener('change', () => {
        st.conversationOnly = Boolean(chk.checked);
        if (st.conversationOnly && st.dangerArmed) {
          st.dangerArmed = false;
          if (st.errorText.includes('警告：')) st.errorText = '';
          syncDangerUi();
        }
      });
      cancelBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        closeInlineMsgEditBox();
      });
      submitBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        void submitInlineMsgEdit();
      });

      btns.appendChild(cancelBtn);
      btns.appendChild(submitBtn);
      bar.appendChild(optLbl);
      bar.appendChild(btns);
      box.appendChild(tip);
      box.appendChild(taEdit);
      box.appendChild(errEl);
      box.appendChild(bar);
      anchor.parentElement.insertBefore(box, anchor.nextSibling || null);

      if (restoreFocus) {
        setTimeout(() => {
          try {
            taEdit.focus();
            const len = taEdit.value.length;
            const sPos = Number.isInteger(st.selStart) ? Math.min(len, st.selStart) : len;
            const ePos = Number.isInteger(st.selEnd) ? Math.min(len, st.selEnd) : len;
            taEdit.setSelectionRange(sPos, ePos);
          } catch {}
        }, 0);
      }
    }

    function openInlineMsgEdit(msgIdx, stepIdxHint) {
      if (latestSnap?.busy) {
        showToast('智能体正在生成中，请先停止生成或等当前回复结束后再编辑重发');
        return;
      }
      if (msgRevertSubmitting) {
        showToast('正在处理上一条操作，请稍候…');
        return;
      }
      if (isCurrentConvArchivedForActions(latestSnap)) {
        showToast('已归档对话不支持编辑重发，请先恢复对话');
        return;
      }
      const m = sessionMsgsByIndex.get(msgIdx);
      const stepIdx = stepIdxHint !== null && stepIdxHint !== undefined ? stepIdxHint : parseNonNegativeInt(m?.stepIndex);
      if (!m || stepIdx === null) {
        showToast('该消息缺少步骤索引，暂不支持编辑重发');
        return;
      }
      const convId = String(activeMsgSessionId || selectedConversationId || '').trim();
      if (!convId || convId === '__new__') {
        showToast('请先选择有效对话后再编辑重发');
        return;
      }
      const origText = resolveCopyableMessageText(m);
      activeInlineEditState = {
        convId,
        msgIdx,
        stepIdx,
        origText,
        draftText: origText,
        conversationOnly: true,
        dangerArmed: false,
        submitting: false,
        errorText: '',
        selStart: origText.length,
        selEnd: origText.length
      };
      syncActiveInlineEditMount(true);
      try {
        msgEl.querySelector('.msg-inline-edit-box')?.scrollIntoView?.({ behavior: 'smooth', block: 'nearest' });
      } catch {}
    }

    function openRecallMsgDialog(msgIdx, stepIdxHint) {
      if (msgRevertSubmitting) {
        showToast('正在处理上一条操作，请稍候…');
        return;
      }
      if (isCurrentConvArchivedForActions(latestSnap)) {
        showToast('已归档对话不支持撤回，请先恢复对话');
        return;
      }
      const m = sessionMsgsByIndex.get(msgIdx);
      const stepIdx = stepIdxHint !== null && stepIdxHint !== undefined ? stepIdxHint : parseNonNegativeInt(m?.stepIndex);
      if (!m || stepIdx === null) {
        showToast('该消息缺少步骤索引，暂不支持撤回');
        return;
      }
      const convId = String(activeMsgSessionId || selectedConversationId || '').trim();
      if (!convId || convId === '__new__') {
        showToast('请先选择有效对话后再撤回');
        return;
      }
      const isBusyNow = Boolean(latestSnap?.busy);
      const origText = resolveCopyableMessageText(m);
      const previewText = origText
        ? (origText.length > 120 ? (origText.slice(0, 120) + '…') : origText)
        : '（附件消息）';
      const opened = typeof openConvDialogBackdrop === 'function' ? openConvDialogBackdrop('dialog') : null;
      if (!opened) return;
      const { bd, token } = opened;
      bd.classList.remove('is-sheet-bottom');
      const busyNoteHtml = isBusyNow
        ? '<div class="conv-dialog-busy-note">当前对话正在生成中，确认撤回将先自动停止当前生成，再执行撤回。</div>'
        : '';
      const defaultConfirmLabel = isBusyNow ? '停止并撤回' : '确认撤回';
      bd.innerHTML =
        '<div class="conv-dialog-card" role="dialog" aria-modal="true" aria-label="撤回已发消息">' +
          '<div class="conv-dialog-head">' +
            '<div class="conv-dialog-title-row">' +
              '<span class="conv-dialog-icon">' + RECALL_ICON_SVG + '</span>' +
              '<h3 class="conv-dialog-title">撤回已发消息</h3>' +
            '</div>' +
            '<button class="conv-dialog-close" type="button" data-conv-dialog-close="1" aria-label="关闭">✕</button>' +
          '</div>' +
          '<div class="conv-dialog-target">' +
            '<div class="conv-dialog-target-title">' + esc(previewText) + '</div>' +
            '<div class="conv-dialog-target-meta">步骤 #' + stepIdx + '</div>' +
          '</div>' +
          busyNoteHtml +
          '<p class="conv-dialog-desc">撤回后将移除此条消息及之后的全部对话记录，并在底部保留「重新编辑」入口（不会自动覆盖输入框）。</p>' +
          '<label class="conv-dialog-check">' +
            '<input id="recall-conv-only-chk" type="checkbox" checked />' +
            '<span>仅撤回对话记录，保留本地代码改动（取消勾选将同时回滚文件）</span>' +
          '</label>' +
          '<div id="recall-dialog-err" class="msg-inline-edit-err" hidden></div>' +
          '<div class="conv-dialog-actions">' +
            '<button class="conv-btn-ghost" type="button" data-conv-dialog-close="1">取消</button>' +
            '<button id="recall-confirm-btn" class="conv-btn-primary" type="button">' + defaultConfirmLabel + '</button>' +
          '</div>' +
        '</div>';
      bd.hidden = false;

      const card = bd.querySelector('.conv-dialog-card');
      const chk = bd.querySelector('#recall-conv-only-chk');
      const errEl = bd.querySelector('#recall-dialog-err');
      const confirmBtn = bd.querySelector('#recall-confirm-btn');
      const cancelBtn = bd.querySelector('.conv-dialog-actions .conv-btn-ghost');
      const closeBtn = bd.querySelector('.conv-dialog-close');
      let dangerArmed = false;

      const resetDanger = () => {
        dangerArmed = false;
        card?.classList?.remove?.('is-danger');
        if (confirmBtn) {
          confirmBtn.className = 'conv-btn-primary';
          confirmBtn.textContent = defaultConfirmLabel;
        }
        if (errEl) {
          errEl.hidden = true;
          errEl.classList.remove('is-danger-warn');
          errEl.textContent = '';
        }
      };
      chk?.addEventListener('change', () => {
        if (chk.checked) resetDanger();
      });

      const submitRecall = async () => {
        if (msgRevertSubmitting) return;
        const conversationOnly = chk ? Boolean(chk.checked) : true;
        if (!conversationOnly && !dangerArmed) {
          dangerArmed = true;
          card?.classList?.add?.('is-danger');
          if (confirmBtn) {
            confirmBtn.className = 'conv-btn-danger';
            confirmBtn.textContent = isBusyNow ? '确认停止并同时回滚本地代码' : '确认同时回滚本地代码并撤回';
          }
          if (errEl) {
            errEl.classList.add('is-danger-warn');
            errEl.textContent = '警告：已取消「仅撤回对话」，确认后将连同此轮之后的本地文件修改一并回滚！请再次点击确认。';
            errEl.hidden = false;
          }
          return;
        }
        const shouldStopFirst = Boolean(isBusyNow || latestSnap?.busy);
        msgRevertSubmitting = true;
        if (chk) chk.disabled = true;
        if (cancelBtn) cancelBtn.disabled = true;
        if (closeBtn) closeBtn.disabled = true;
        if (confirmBtn) {
          confirmBtn.disabled = true;
          confirmBtn.textContent = shouldStopFirst ? '停止并撤回中…' : '撤回中…';
        }
        if (errEl) errEl.hidden = true;
        try {
          const res = await apiAction({
            action: 'revert-message',
            conversationId: convId,
            stepIndex: stepIdx,
            conversationOnly,
            confirmFileRollback: !conversationOnly,
            ...(shouldStopFirst ? { stopBeforeRevert: true } : {})
          }, { skipAutoRender: true });
          if (res?.ok) {
            if (typeof closeConvDialog === 'function') closeConvDialog(token);
            if (activeInlineEditState && activeInlineEditState.convId === convId) {
              activeInlineEditState = null;
            }
            resetMessageCacheAfterRevert(convId, stepIdx);
            if (res.snapshot) {
              renderSnapshot(res.snapshot, { advanceFloorOnApply: true });
              invalidateInflightSnapshotPolls();
            } else if (typeof fetchSnapshot === 'function') {
              void fetchSnapshot({ manualRetry: true });
            }
            setRecalledMessageNotice(convId, { stepIdx, origText, mode: 'real' });
            if (latestSnap && typeof renderMessagesView === 'function') {
              renderMessagesView(latestSnap);
            }
            showToast(origText ? '已撤回一条消息，可点击底部「重新编辑」取回原文' : '已撤回此条及后续对话记录');
          } else {
            const rawErr = String(res?.error || res?.actionResult?.error || '未能撤回该条消息，原对话记录和本地代码均未受影响，请稍后重试');
            const isStepOob = Boolean(
              res?.errorCode === 'step_index_out_of_bounds' ||
              res?.softRecallEligible === true ||
              /step[_\s-]?index\s+out\s+of\s+bounds/i.test(rawErr)
            );
            if (conversationOnly && isStepOob && isTailIsolatedUserMessage(convId, msgIdx, stepIdx)) {
              recordSoftRecalledMessage(convId, stepIdx, origText);
              if (typeof closeConvDialog === 'function') closeConvDialog(token);
              if (activeInlineEditState && activeInlineEditState.convId === convId) {
                activeInlineEditState = null;
              }
              if (res?.snapshot) {
                renderSnapshot(res.snapshot, { advanceFloorOnApply: true });
                invalidateInflightSnapshotPolls();
              } else if (latestSnap && shouldStopFirst) {
                latestSnap = Object.assign({}, latestSnap, { busy: false });
              }
              setRecalledMessageNotice(convId, { stepIdx, origText, mode: 'soft' });
              if (latestSnap && typeof renderMessagesView === 'function') {
                renderMessagesView(latestSnap);
              }
              showToast(origText ? '已撤回并隐藏该中断消息，可点底部「重新编辑」取回原文' : '已撤回并隐藏该中断消息');
              return;
            }
            if (errEl) {
              errEl.classList.remove('is-danger-warn');
              errEl.textContent = rawErr;
              errEl.hidden = false;
            }
            if (confirmBtn) confirmBtn.textContent = dangerArmed ? (isBusyNow ? '确认停止并同时回滚本地代码' : '确认同时回滚本地代码并撤回') : defaultConfirmLabel;
          }
        } catch (err) {
          const msg = humanizeRemoteError(err?.message, '撤回请求失败，请检查电脑端连接后重试');
          if (errEl) {
            errEl.classList.remove('is-danger-warn');
            errEl.textContent = msg;
            errEl.hidden = false;
          }
          if (confirmBtn) confirmBtn.textContent = dangerArmed ? (isBusyNow ? '确认停止并同时回滚本地代码' : '确认同时回滚本地代码并撤回') : defaultConfirmLabel;
        } finally {
          msgRevertSubmitting = false;
          if (chk) chk.disabled = false;
          if (cancelBtn) cancelBtn.disabled = false;
          if (closeBtn) closeBtn.disabled = false;
          if (confirmBtn) confirmBtn.disabled = false;
        }
      };

      if (confirmBtn) confirmBtn.onclick = submitRecall;
      setTimeout(() => { try { confirmBtn?.focus?.(); } catch {} }, 10);
    }

    function clearMobileLongFolds() {
      if (!msgEl) return;
      msgEl.querySelectorAll('.fold-bar').forEach((bar) => bar.remove());
      msgEl.querySelectorAll('.foldable-collapsed, [data-fold-target-key]').forEach((el) => {
        el.classList.remove('foldable-collapsed');
        delete el.dataset.foldTargetKey;
      });
    }

    function applyMobileLongFolds(snap) {
      if (!msgEl) return;
      clearMobileCopyActions();
      clearMobileLongFolds();
      if (!remoteLongFoldEnabled) return;
      const isBusy = Boolean(snap?.busy);
      const assistantEls = Array.from(msgEl.querySelectorAll('.msg.assistant'));
      const lastAssistant = assistantEls.length ? assistantEls[assistantEls.length - 1] : null;
      const userEls = Array.from(msgEl.querySelectorAll('.msg.user'));
      const lastUser = userEls.length ? userEls[userEls.length - 1] : null;

      // 阶段 1 纯测量：批量读取几何尺寸与文本，避免循环内读写交替触发布局抖动
      const pendingFolds = [];
      assistantEls.forEach((aEl, aIdx) => {
        const msgIdx = aEl.dataset.msgIdx || String(aIdx);
        const isLastA = aEl === lastAssistant;
        const pres = Array.from(aEl.querySelectorAll('.md-body pre'));
        pres.forEach((pre, cIdx) => {
          if (pre.classList?.contains('md-svg-src')) return;
          const text = String(pre.textContent || '').trim();
          const lineCount = text ? text.split(/\r?\n/).length : 0;
          const h = Math.max(Number(pre.scrollHeight || 0), Number(pre.getBoundingClientRect?.().height || 0));
          if (!(lineCount > 18 || h > 280)) return;
          const key = 'c:' + msgIdx + ':' + cIdx;
          const state = foldStateMap.get(key) || ((isBusy && isLastA) ? 'expanded' : 'collapsed');
          pendingFolds.push({ el: pre, key, kind: 'code', state, lineCount, isUser: false });
        });

        const mdBody = aEl.querySelector('.md-body');
        if (mdBody) {
          const h = Math.max(Number(mdBody.scrollHeight || 0), Number(mdBody.getBoundingClientRect?.().height || 0));
          const text = String(mdBody.textContent || '').trim();
          const lines = text ? text.split(/\r?\n/).length : 0;
          if (h > 460 || (h === 0 && text.length > 900 && lines > 14)) {
            const key = 'm:' + msgIdx;
            const state = foldStateMap.get(key) || (isLastA ? 'expanded' : 'collapsed');
            pendingFolds.push({ el: mdBody, key, kind: 'markdown', state, lineCount: lines, isUser: false });
          }
        }
      });

      userEls.forEach((uEl, uIdx) => {
        const group = uEl.closest('.msg-user-group');
        const msgIdx = uEl.dataset.msgIdx || group?.dataset?.msgIdx || String(uIdx);
        const isLastU = uEl === lastUser;
        const text = String(uEl.textContent || '').trim();
        const lines = text ? text.split(/\r?\n/).length : 0;
        const h = Math.max(Number(uEl.scrollHeight || 0), Number(uEl.getBoundingClientRect?.().height || 0));
        if (!(h > 240 || text.length > 360 || lines > 10)) return;
        const key = 'u:' + msgIdx;
        const state = foldStateMap.get(key) || (isLastU ? 'expanded' : 'collapsed');
        pendingFolds.push({ el: uEl, key, kind: 'user', state, lineCount: lines, isUser: true });
      });

      // 阶段 2 纯写入：统一插入折叠按钮与切换类名
      for (const item of pendingFolds) {
        insertMobileFoldBar(item.el, item.key, item.kind, item.state, item.lineCount, item.isUser);
      }
    }

    function applyRemoteLongFoldPref(snap) {
      if (typeof snap?.longFold !== 'boolean') return;
      if (snap.longFold === remoteLongFoldEnabled) return;
      remoteLongFoldEnabled = snap.longFold;
      if (!remoteLongFoldEnabled) {
        clearMobileLongFolds();
      } else {
        applyMobileLongFolds(snap);
      }
      attachMobileCopyActions();
      syncChatNavFloat();
    }

    function hideChatNavFloat() {
      const navEl = typeof $ === 'function' ? $('chat-nav-float') : null;
      if (navEl) {
        navEl.hidden = true;
        navEl.classList?.remove?.('is-compact');
      }
      document.body?.classList?.remove?.('has-chat-nav');
    }

    function getUserTurnElements() {
      if (!msgEl) return [];
      return Array.from(msgEl.children || []).filter((el) => (
        el && (el.classList?.contains('msg-user-group') || (el.classList?.contains('msg') && el.classList?.contains('user')))
      ));
    }

    function getMsgElementScrollTop(el) {
      if (!el || !msgEl) return 0;
      const m = typeof measureMsgViewportMetrics === 'function' ? measureMsgViewportMetrics(el) : null;
      if (m && Number.isFinite(m.offset)) return Math.max(0, (msgEl.scrollTop || 0) + m.offset);
      return Math.max(0, Number(el.offsetTop) || 0);
    }

    function getPreferredScrollBehavior() {
      try {
        if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches) {
          return 'auto';
        }
      } catch {}
      return 'smooth';
    }

    function getLogicalScrollTop() {
      if (programmaticScrollTop !== null && Date.now() < smoothScrollUntil) {
        return Math.max(0, Number(programmaticScrollTop) || 0);
      }
      return Math.max(0, Number(msgEl?.scrollTop) || 0);
    }

    function flashNavTarget(el) {
      if (!el) return;
      if (navLastFlashEl) navLastFlashEl.classList?.remove?.('msg-rail-flash');
      clearTimeout(navFlashTimer);
      el.classList?.add?.('msg-rail-flash');
      navLastFlashEl = el;
      navFlashTimer = setTimeout(() => {
        if (navLastFlashEl) navLastFlashEl.classList?.remove?.('msg-rail-flash');
        navLastFlashEl = null;
      }, 700);
    }

    function scrollMsgContainerTo(targetTop, opts = {}) {
      if (!msgEl) return;
      const maxScroll = Math.max(0, (msgEl.scrollHeight || 0) - (msgEl.clientHeight || 0));
      const clamped = (msgEl.scrollHeight > 0 && msgEl.clientHeight > 0)
        ? Math.max(0, Math.min(maxScroll, targetTop))
        : Math.max(0, targetTop);
      if (typeof opts.stickBottom === 'boolean') stickBottom = opts.stickBottom;
      const behavior = opts.instant ? 'auto' : getPreferredScrollBehavior();
      if (behavior === 'smooth' && typeof msgEl.scrollTo === 'function') {
        programmaticScrollTop = clamped;
        smoothScrollUntil = Math.max(smoothScrollUntil, Date.now() + 650);
        try {
          msgEl.scrollTo({ top: clamped, behavior: 'smooth' });
        } catch {
          setMsgScrollTop(clamped);
        }
      } else {
        setMsgScrollTop(clamped);
      }
      if (typeof syncFloatingScrollBtns === 'function') syncFloatingScrollBtns();
    }

    function scrollChatToTop() {
      scrollMsgContainerTo(0, { stickBottom: false });
    }

    function scrollChatToPrevTurn() {
      if (!msgEl) return;
      const curTop = getLogicalScrollTop();
      const turns = getUserTurnElements();
      let targetEl = null;
      let targetTop = 0;
      for (const el of turns) {
        const relTop = getMsgElementScrollTop(el);
        if (relTop < curTop - 16) {
          targetEl = el;
          targetTop = Math.max(0, relTop - 10);
        }
      }
      scrollMsgContainerTo(targetTop, { stickBottom: false });
      if (targetEl) flashNavTarget(targetEl);
    }

    function scrollChatToNextTurn() {
      if (!msgEl) return;
      const curTop = getLogicalScrollTop();
      const maxScroll = Math.max(0, (msgEl.scrollHeight || 0) - (msgEl.clientHeight || 0));
      if (maxScroll > 0 && curTop >= maxScroll - 2) {
        scrollChatToBottom();
        return;
      }
      const turns = getUserTurnElements();
      for (const el of turns) {
        const relTop = getMsgElementScrollTop(el);
        const destTop = Math.max(0, relTop - 10);
        const clampedDest = maxScroll > 0 ? Math.min(maxScroll, destTop) : destTop;
        if (relTop > curTop + 24 && clampedDest > curTop + 2) {
          scrollMsgContainerTo(destTop, { stickBottom: false });
          flashNavTarget(el);
          return;
        }
      }
      scrollChatToBottom();
    }

    function scrollChatToBottom() {
      if (!msgEl) return;
      const maxScroll = Math.max(0, (msgEl.scrollHeight || 0) - (msgEl.clientHeight || 0));
      scrollMsgContainerTo(maxScroll, { stickBottom: true });
    }

    function syncChatNavThinkState() {
      const thinkBtn = $('chat-nav-think');
      if (!thinkBtn) return;
      const boxes = getAllThoughtBoxes(msgEl);
      const hiddenByPref = hasHiddenThoughtBoxes(boxes);
      const allOpen = !hiddenByPref && boxes.length > 0 && boxes.every((b) => Boolean(b.open || (typeof b.hasAttribute === 'function' && b.hasAttribute('open'))));
      const labelText = allOpen ? '收起思考' : '展开思考';
      const labelEl = thinkBtn.querySelector?.('.chat-nav-label');
      if (labelEl && labelEl.textContent !== labelText) labelEl.textContent = labelText;
      thinkBtn.title = allOpen ? '一键收起当前对话全部思考过程' : '一键展开当前对话全部思考过程';
      thinkBtn.setAttribute('aria-label', labelText);
      thinkBtn.setAttribute('aria-pressed', allOpen ? 'true' : 'false');
      thinkBtn.classList?.toggle?.('is-active', allOpen);
    }

    function toggleChatNavThinking() {
      if (!toggleAllThoughtBoxes(msgEl)) {
        showToast('当前对话暂无可展开的思考块');
        syncChatNavThinkState();
        return false;
      }
      return true;
    }

    function syncChatNavFloat() {
      const navEl = typeof $ === 'function' ? $('chat-nav-float') : null;
      if (!navEl || !msgEl) return;
      if (typeof getLocalRemotePrefs === 'function' && getLocalRemotePrefs().showMsgRail === false) {
        hideChatNavFloat();
        return;
      }
      const kbOpen = Boolean(appEl?.classList?.contains?.('kb-open') || document.body?.classList?.contains?.('kb-open'));
      if (kbOpen) {
        hideChatNavFloat();
        return;
      }
      const rawNodes = Array.from(msgEl.children || []).filter((el) => (
        el && (el.classList?.contains('msg') || el.classList?.contains('msg-user-group'))
      ));
      if (!rawNodes.length) {
        hideChatNavFloat();
        return;
      }
      const stageH = Number(msgEl.clientHeight || navEl.parentElement?.clientHeight || 0);
      if (stageH > 0 && stageH < 120) {
        hideChatNavFloat();
        return;
      }
      navEl.classList?.toggle?.('is-compact', stageH > 0 && stageH < 210);
      navEl.hidden = false;
      document.body?.classList?.add?.('has-chat-nav');
      syncChatNavThinkState();
    }

    {
      const navEl = typeof $ === 'function' ? $('chat-nav-float') : null;
      if (navEl) {
        navEl._refreshOnResize = syncChatNavFloat;
        const navBindings = [
          ['chat-nav-top', scrollChatToTop],
          ['chat-nav-prev', scrollChatToPrevTurn],
          ['chat-nav-next', scrollChatToNextTurn],
          ['chat-nav-bottom', scrollChatToBottom],
          ['chat-nav-think', toggleChatNavThinking]
        ];
        for (const [btnId, handler] of navBindings) {
          const btn = $(btnId);
          if (!btn) continue;
          btn.addEventListener('mousedown', (e) => { e?.preventDefault?.(); });
          btn.addEventListener('click', () => { handler(); });
        }
      }
    }

    function renderMessagesView(snap, opts = {}) {
      const curRenderConvId = String(activeMsgSessionId || snap?.activeConversationId || snap?.sessionId || '').trim();
      const rawMsgs = getOrderedSessionMessages();
      const msgs = curRenderConvId && curRenderConvId !== '__new__'
        ? rawMsgs.filter((m) => !isMessageSoftRecalled(curRenderConvId, m))
        : rawMsgs;
      const activeRecalledNotice = curRenderConvId ? recalledNoticeByConv.get(curRenderConvId) : null;
      if (activeRecalledNotice) {
        const noticeAgeMs = Date.now() - Number(activeRecalledNotice.at || 0);
        if (msgs.length > Number(activeRecalledNotice.msgCountAfter || 0) || (snap?.busy && noticeAgeMs > 3500)) {
          recalledNoticeByConv.delete(curRenderConvId);
        }
      }
      const recalledNoticeHtml = curRenderConvId ? renderRecalledNoticeHtml(curRenderConvId) : '';
      if (!msgs.length && !snap?.busy) {
        const isNewProj = Boolean(snap?.isNewConversation && snap?.currentProjectName);
        const canOpenDrawer = !isLeftSidebarDocked() || document.body.classList.contains('sidebar-collapsed');
        const isIsoErr = Boolean(snap?.isolatedError && !snap?.isNewConversation);
        const isoTitle = snap?.conversationMissing ? '该对话本地记录已移出或不存在' : '暂时无法读取该对话历史';
        const rawIsoWarn = String(snap?.isolationWarning || '').trim();
        const isoDesc = snap?.conversationMissing
          ? '该会话的本地数据库文件可能已被归档移出或删除，可切换至其他历史对话'
          : (rawIsoWarn || '请检查电脑端连接状态后重试加载');
        const emptyHtml = isIsoErr
          ? renderPanelStateHtml({
              isError: true,
              title: isoTitle,
              desc: isoDesc,
              actionId: snap?.conversationMissing
                ? (canOpenDrawer ? 'empty-open-drawer-btn' : '')
                : 'empty-retry-snap-btn',
              actionLabel: snap?.conversationMissing
                ? (canOpenDrawer ? '浏览历史会话' : '')
                : '重试加载'
            }) + recalledNoticeHtml
          : renderPanelStateHtml({
              icon: EMPTY_CHAT_ICON_SVG,
              title: isNewProj ? ('在「' + snap.currentProjectName + '」开始新对话') : '暂无对话消息',
              desc: isNewProj
                ? '在下方输入问题、上传图片或文件，或点选快捷提示词即可开始'
                : ('在下方输入消息即可开始' + (isLeftSidebarDocked() ? '，或在左侧列表切换历史会话' : '，或右滑切换历史会话')),
              actionId: (!isNewProj && canOpenDrawer) ? 'empty-open-drawer-btn' : '',
              actionLabel: (!isNewProj && canOpenDrawer) ? '浏览历史会话' : ''
            }) + recalledNoticeHtml;
        if (msgEl.dataset.lastHtml !== emptyHtml) {
          setMessagesInnerHtmlPreservingPrompt(emptyHtml);
          msgEl.dataset.lastHtml = emptyHtml;
        }
        hideChatNavFloat();
        if (typeof syncFloatingScrollBtns === 'function') syncFloatingScrollBtns();
        return;
      }

      const earliestIdx = msgs.length ? Math.max(0, Number(msgs[0].msgIndex) || 0) : 0;
      let html = '';
      if (earliestIdx > 0) {
        html += '<button class="load-earlier-btn" id="btn-load-earlier" data-before="' + earliestIdx + '" type="button"' +
          (loadingEarlierMsgs ? ' disabled' : '') + '>' +
          (loadingEarlierMsgs ? '正在加载更早内容…' : ('↑ 加载更早的对话内容（前 ' + earliestIdx + ' 条）')) + '</button>';
      }
      html += msgs.map((m, msgPos) => {
        if (m.role === 'system-notice') {
          if (m.noticeKind === 'stop-hook') {
            const detail = String(m.detail || '').trim();
            return '<details class="stop-hook-notice" data-msg-idx="' + m.msgIndex + '"><summary><span class="stop-hook-caret">▸</span><span>' + esc(m.text || 'Stop hook blocked termination') + '</span></summary>' +
              (detail ? '<div class="stop-hook-detail">' + esc(detail) + '</div>' : '') + '</details>';
          }
          if (m.noticeKind === 'ask-question-answered') {
            const items = Array.isArray(m.askAnswers) ? m.askAnswers : [];
            const rowsHtml = items.length
              ? items.map((it) => {
                  const ansText = it.skipped ? '已跳过' : (Array.isArray(it.answers) && it.answers.length ? it.answers.join('、') : '已确认');
                  return '<div class="ask-answered-row">' +
                    (it.question ? '<div class="ask-answered-q">' + esc(it.question) + '</div>' : '') +
                    '<div class="ask-answered-a">✓ ' + esc(ansText) + '</div></div>';
                }).join('')
              : ('<div class="ask-answered-a">' + esc(m.text || '已确认') + '</div>');
            return '<div class="ask-answered-card" data-msg-idx="' + m.msgIndex + '"><div class="ask-answered-head">已回答确认</div>' + rowsHtml + '</div>';
          }
          return '<div class="compact-done-pill" data-msg-idx="' + m.msgIndex + '">' + esc(m.text || '✓ 上下文已完成压缩') + '</div>';
        }
        if (m.role === 'user') {
          const atts = Array.isArray(m.attachments) ? m.attachments : [];
          let attHtml = '';
          let renderedImgCount = 0;
          const getShortExt = (name) => {
            const rawName = String(name || '').trim();
            const dot = rawName.lastIndexOf('.');
            if (dot > 0 && dot < rawName.length - 1) return rawName.slice(dot + 1).slice(0, 6).toUpperCase();
            return 'FILE';
          };
          if (atts.length) {
            const tiles = atts.map((att) => {
              const safeInline = (typeof att.inlineUrl === 'string' && /^data:image\/(?:png|jpeg|jpg|webp|gif);base64,/i.test(att.inlineUrl)) ? att.inlineUrl : '';
              if (att.kind === 'image' && (safeInline || att.path)) {
                renderedImgCount += 1;
                const mediaSrc = safeInline || ((apiBase || '') + '/api/media?path=' + encodeURIComponent(att.path) + (apiBase && pairState.token ? ('&token=' + encodeURIComponent(pairState.token)) : ''));
                const label = att.name || '图片';
                return '<img class="msg-att-img" src="' + esc(mediaSrc) + '" alt="' + esc(label) + '" title="' + esc(label) + '" loading="lazy" data-preview-src="' + esc(mediaSrc) + '" />';
              }
              const fName = att.name || '附件';
              const ext = getShortExt(fName);
              return '<button class="msg-att-file" type="button" data-file-path="' + esc(att.path || '') + '" title="' + esc(att.path || fName) + '" aria-label="' + esc(fName) + '"><span class="attach-file-icon" aria-hidden="true">📄</span><span class="att-ext">' + esc(ext) + '</span></button>';
            }).join('');
            if (tiles) attHtml = '<div class="msg-atts above-user">' + tiles + '</div>';
          }
          let userText = String(m.text || '');
          if (renderedImgCount > 0) {
            userText = userText
              .replace(/\n?\[附带\s*\d+\s*张图片\]\s*$/g, '')
              .replace(/^\[图片附件\]$/g, '')
              .trim();
          }
          const renderUserMessageInnerHtml = (rawTxt) => {
            const normTxt = String(rawTxt || '').replace(/\r\n?/g, '\n');
            const lines = normTxt.split('\n');
            const quoteLines = [];
            let i = 0;
            while (i < lines.length && /^>(?:[ \t]|$)/.test(lines[i])) {
              quoteLines.push(lines[i].replace(/^>(?:[ \t]|$)/, ''));
              i++;
            }
            const quoteBody = quoteLines.join('\n').trim();
            if (!quoteBody) {
              return '<div>' + esc(normTxt) + '</div>';
            }
            while (i < lines.length && !lines[i].trim()) i++;
            const replyBody = lines.slice(i).join('\n').trim();
            return '<div class="msg-user-quote"><div class="msg-user-quote-label">引用回复</div><div class="msg-user-quote-text">' + esc(quoteBody) + '</div></div>' +
              (replyBody ? ('<div class="msg-user-body">' + esc(replyBody) + '</div>') : '');
          };
          if (attHtml) {
            const bubbleHtml = userText ? ('<div class="msg user">' + renderUserMessageInnerHtml(userText) + '</div>') : '';
            return '<div class="msg-user-group" data-msg-idx="' + m.msgIndex + '">' + attHtml + bubbleHtml + '</div>';
          }
          return '<div class="msg user" data-msg-idx="' + m.msgIndex + '">' + (userText ? renderUserMessageInnerHtml(userText) : '') + '</div>';
        }
        const risk = m.highRisk ? '<span class="risk-tag">' + esc(m.riskText || '🛡️ 检测到高危命令，请人工核对') + '</span>' : '';
        const hasBodyText = Boolean(String(m.html || '').trim() || String(m.text || '').trim());
        const hasThoughtBody = Boolean(m.thoughtText || (Array.isArray(m.thoughts) && m.thoughts.length));
        const isEmptyReplyAnomaly = Boolean(m.emptyReplyAnomaly === true && !hasBodyText && hasThoughtBody);
        const isThoughtOnly = Boolean(!hasBodyText && !m.highRisk && (m.thoughtLabel || hasThoughtBody));
        const isLastRenderedMsg = msgPos === msgs.length - 1;
        const isThoughtOnlyFinal = Boolean((isThoughtOnly && hasThoughtBody && (!snap?.busy || !isLastRenderedMsg)) || isEmptyReplyAnomaly);
        const isThoughtOpen = Boolean(hasThoughtBody && openThoughtIdxSet.has(m.msgIndex));
        const tCount = Math.max(Number(m.thoughtCount) || 0, Array.isArray(m.thoughts) ? m.thoughts.length : 0);
        const stepBadge = tCount > 1 ? (' · 共 ' + tCount + ' 步') : '';
        const rawThoughtLabel = String(m.thoughtLabel || '').trim();
        const displayThoughtLabel = (isThoughtOnlyFinal && (!rawThoughtLabel || rawThoughtLabel === '思考过程'))
          ? '思考过程（无正文输出）'
          : (rawThoughtLabel || '思考过程');
        const langBtnHtml = (hasThoughtBody && hasThoughtEnglishContent(m))
          ? (() => {
              const st = resolveThoughtLangBtnState(m, m.msgIndex);
              return '<button class="thought-lang-btn' + st.cls + '" type="button" data-thought-lang-idx="' + m.msgIndex + '" title="' + esc(st.title) + '"' + (st.disabled ? ' disabled' : '') + '>' + esc(st.label) + '</button>';
            })()
          : '';
        const anomalyBannerHtml = isEmptyReplyAnomaly
          ? (() => {
              const btnSt = resolveEmptyReplyRecoverBtnState(m, snap);
              return '<div class="empty-reply-banner" role="alert"><span class="empty-reply-banner-text">⚠️ 本轮模型仅输出了思考过程，未输出正式正文</span>' +
                '<button class="empty-reply-recover-btn" type="button" data-recover-msg-idx="' + m.msgIndex + '" title="' + esc(btnSt.title) + '"' + (btnSt.disabled ? ' disabled' : '') + '>' + esc(btnSt.label) + '</button></div>';
            })()
          : '';
        const thought = (m.thoughtLabel || hasThoughtBody)
          ? '<details class="thought-box" data-thought-idx="' + m.msgIndex + '"' + (isThoughtOpen ? ' open' : '') + '><summary>' +
              '<span class="thought-sum-left"><span class="thought-caret">▸</span><span>💡 ' + esc(displayThoughtLabel) + stepBadge + '</span>' +
              (hasThoughtBody ? '<span class="thought-sum-meta"><span class="thought-cue-open">展开</span><span class="thought-cue-close">收起</span></span>' : '') +
              '</span>' +
              (hasThoughtBody ? '<span class="thought-sum-actions">' + langBtnHtml + '<button class="thought-all-btn" type="button" title="一键展开或收起当前会话的全部思考过程">全部</button></span>' : '') +
            '</summary>' +
            (isThoughtOpen ? '<div class="thought-body">' + buildThoughtBodyInnerHtml(m) + '</div>' : '') + '</details>'
          : '';
        const bodyHtml = hasBodyText
          ? (m.html ? '<div class="md-body">' + m.html + '</div>' : '<div class="md-body">' + renderMarkdownSafe(m.text || '') + '</div>')
          : '';
        const thoughtOnlyCls = isThoughtOnly ? (' is-thought-only' + (isThoughtOnlyFinal ? ' is-thought-only-final' : '')) : '';
        const anomalyCls = isEmptyReplyAnomaly ? ' is-empty-reply-anomaly' : '';
        return '<div class="msg assistant' + (m.highRisk ? ' is-risk' : '') + thoughtOnlyCls + anomalyCls + '" data-msg-idx="' + m.msgIndex + '">' + risk + anomalyBannerHtml + thought + bodyHtml + '</div>';
      }).join('');
      if (optimisticAskFeedback) {
        const optAgeMs = Date.now() - Number(optimisticAskFeedback.submittedAt || 0);
        const baseMaxIdx = Number.isFinite(Number(optimisticAskFeedback.baseMaxMsgIndex))
          ? Number(optimisticAskFeedback.baseMaxMsgIndex)
          : -1;
        const hasRealAnswerOrNextMsg = msgs.some((m) => {
          if (!m) return false;
          if (optimisticAskFeedback.stepIndex >= 0 && m.id === ('t-ask-done-' + optimisticAskFeedback.stepIndex)) return true;
          const mIdx = Number.isFinite(Number(m.msgIndex)) ? Number(m.msgIndex) : -1;
          if (mIdx <= baseMaxIdx) return false;
          if (m.role === 'system-notice' && m.noticeKind === 'ask-question-answered') return true;
          return m.role === 'assistant' || m.role === 'user';
        });
        if (optimisticAskFeedback.sessionId !== String(activeMsgSessionId || '') || optAgeMs > 30000 || hasRealAnswerOrNextMsg) {
          optimisticAskFeedback = null;
        }
      }
      if (optimisticAskFeedback) {
        const optItems = Array.isArray(optimisticAskFeedback.items) ? optimisticAskFeedback.items : [];
        const optRowsHtml = optItems.length
          ? optItems.map((it) => {
              const ansText = it.skipped ? '已跳过' : (Array.isArray(it.answers) && it.answers.length ? it.answers.join('、') : '已确认');
              return '<div class="ask-answered-row">' +
                (it.question ? '<div class="ask-answered-q">' + esc(it.question) + '</div>' : '') +
                '<div class="ask-answered-a">✓ ' + esc(ansText) + '</div></div>';
            }).join('')
          : '<div class="ask-answered-a">✓ 已提交确认</div>';
        html += '<div class="ask-answered-card is-optimistic" data-optimistic-ask="1"><div class="ask-answered-head">已回答确认 · 处理中…</div>' + optRowsHtml + '</div>';
      }
      if (snap?.busy) {
        html += '<div class="busy-pill" role="status" aria-live="polite"><span class="busy-spark"></span><span>正在思考与执行…</span></div>';
      } else if (optimisticAskFeedback) {
        html += '<div class="busy-pill" role="status" aria-live="polite"><span class="busy-spark"></span><span>已提交确认，Agent 正在处理…</span></div>';
      } else if (msgs.length) {
        const lastM = msgs[msgs.length - 1];
        const compactBlocked = Boolean(
          snap?.ok === false
          || snap?.error
          || snap?.lastError
          || snap?.status === 'error'
          || (Array.isArray(snap?.pendingApprovals) && snap.pendingApprovals.length)
          || (Array.isArray(snap?.pendingPrompts) && snap.pendingPrompts.length)
        );
        if (!compactBlocked && lastM && lastM.role === 'user' && /^\/compact(?:\s|$)/i.test(String(lastM.text || '').trim())) {
          html += '<div class="compact-done-pill">✓ 上下文已完成压缩</div>';
        }
      }
      if (recalledNoticeHtml) {
        html += recalledNoticeHtml;
      }

      if (activeInlineEditState && activeInlineEditState.convId !== String(activeMsgSessionId || selectedConversationId || '').trim() && !activeInlineEditState.submitting) {
        activeInlineEditState = null;
      }
      if (msgEl.dataset.lastHtml !== html) {
        const curEditTa = msgEl.querySelector('.msg-inline-edit-ta');
        const wasEditFocused = Boolean(curEditTa && document.activeElement === curEditTa);
        if (activeInlineEditState && curEditTa) {
          activeInlineEditState.draftText = curEditTa.value;
          if (typeof curEditTa.selectionStart === 'number') activeInlineEditState.selStart = curEditTa.selectionStart;
          if (typeof curEditTa.selectionEnd === 'number') activeInlineEditState.selEnd = curEditTa.selectionEnd;
        }
        const shouldPreserve = !stickBottom || Boolean(opts.preserveAnchor);
        const anchor = shouldPreserve ? captureReadingAnchor() : null;
        setMessagesInnerHtmlPreservingPrompt(html);
        msgEl.dataset.lastHtml = html;
        if (typeof hideQuotePop === 'function' && Date.now() >= quotePopPressGuardUntil) {
          hideQuotePop();
        }
        applyMobileLongFolds(snap);
        attachMobileCopyActions();
        if (activeInlineEditState) {
          syncActiveInlineEditMount(wasEditFocused);
        }
        syncInlineEditRecoveryFromStorage();
        if (!shouldPreserve) {
          setMsgScrollTop(msgEl.scrollHeight);
          if (typeof requestAnimationFrame === 'function') {
            requestAnimationFrame(() => {
              if (!msgEl || !stickBottom) return;
              setMsgScrollTop(msgEl.scrollHeight);
            });
          }
        } else if (anchor) {
          restoreReadingAnchor(anchor);
        }
        syncChatNavFloat();
      } else {
        if (activeInlineEditState && !msgEl.querySelector('.msg-inline-edit-box')) {
          syncActiveInlineEditMount(false);
        }
        syncInlineEditRecoveryFromStorage();
        syncChatNavFloat();
      }
      if (typeof syncFloatingScrollBtns === 'function') syncFloatingScrollBtns();
    }

    function syncFloatingScrollBtns() {
      const jumpPromptBtn = $('btn-jump-prompt');
      const kbOpen = Boolean(appEl?.classList?.contains?.('kb-open') || document.body?.classList?.contains?.('kb-open'));
      if (jumpPromptBtn) {
        const inlineHost = $('inline-prompt-host');
        let showPromptJump = false;
        if (!kbOpen && inlineHost && !inlineHost.hidden && String(inlineHost.innerHTML || '').trim() && msgEl) {
          const m = typeof measureMsgViewportMetrics === 'function' ? measureMsgViewportMetrics(inlineHost) : null;
          const viewH = Number(msgEl.clientHeight) || 0;
          if (m && Number.isFinite(m.offset) && viewH > 0) {
            showPromptJump = m.offset > (viewH - 36);
          } else if (viewH > 0) {
            showPromptJump = ((Number(inlineHost.offsetTop) || 0) - (Number(msgEl.scrollTop) || 0)) > (viewH - 36);
          }
        }
        jumpPromptBtn.hidden = !showPromptJump;
      }
    }

    {
      const jumpPromptBtn = $('btn-jump-prompt');
      if (jumpPromptBtn) {
        jumpPromptBtn.onclick = () => {
          const inlineHost = $('inline-prompt-host');
          if (!inlineHost || inlineHost.hidden || !msgEl) return;
          scrollChatToBottom();
        };
      }
    }

    async function loadEarlierMessages() {
      const msgs = getOrderedSessionMessages();
      const earliestIdx = msgs.length ? Math.max(0, Number(msgs[0].msgIndex) || 0) : 0;
      const reqSid = activeMsgSessionId;
      if (loadingEarlierMsgs || !reqSid || reqSid === '__new__' || activeMsgHistorySource !== 'trajectory' || !(earliestIdx > 0)) return;
      const reqEpoch = msgCacheEpoch;
      loadingEarlierMsgs = true;
      const btn = $('btn-load-earlier');
      if (btn) {
        btn.disabled = true;
        btn.textContent = '正在加载更早内容…';
      }
      try {
        const q = '/api/messages?sessionId=' + encodeURIComponent(reqSid) + '&before=' + earliestIdx + '&limit=30';
        const res = await fetchWithTimeout((apiBase || '') + q, { headers: authHeaders(), cache: 'no-store' }, 5000);
        if (res.status === 401) {
          if (reqEpoch === msgCacheEpoch) loadingEarlierMsgs = false;
          location.reload();
          return;
        }
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const data = await res.json();
        if (reqEpoch !== msgCacheEpoch || reqSid !== activeMsgSessionId || activeMsgHistorySource !== 'trajectory') return;
        const rows = Array.isArray(data?.messages) ? data.messages : [];
        const parsedStart = parseNonNegativeInt(data?.startIndex);
        const baseIdx = parsedStart !== null ? parsedStart : Math.max(0, earliestIdx - rows.length);
        stickBottom = false;
        for (let i = 0; i < rows.length; i++) {
          const m = rows[i];
          if (!m) continue;
          const parsedMIdx = parseNonNegativeInt(m.msgIndex);
          const mIdx = parsedMIdx !== null ? parsedMIdx : (baseIdx + i);
          sessionMsgsByIndex.set(mIdx, { ...m, msgIndex: mIdx });
        }
        loadingEarlierMsgs = false;
        renderMessagesView(latestSnap, { preserveAnchor: true });
      } catch (err) {
        if (reqEpoch === msgCacheEpoch && reqSid === activeMsgSessionId) {
          loadingEarlierMsgs = false;
          msgEl.dataset.lastHtml = '';
          renderMessagesView(latestSnap);
          showToast(err?.message || '加载更早消息失败');
        }
      }
    }

    function openPermPicker() {
      const curKey = resolvePermKey(latestSnap?.permissionKey, latestSnap?.permissionLabel);
      const cur = (latestSnap?.permissionLabel || '').toLowerCase();
      const opts = (latestSnap?.permissionOptions || [
        { key: 'turbo', label: '⚡ 无限 (Turbo)' },
        { key: 'auto', label: '🛡️ 自动 (Auto)' },
        { key: 'default', label: '🔒 默认 (Default)' },
        { key: 'request_review', label: '👁️ 请求审核 (Review)' }
      ]).map((p) => ({
        key: p.key,
        label: p.label,
        active: curKey !== 'unknown' ? (p.key === curKey) : Boolean(cur && p.label.toLowerCase().includes(cur))
      }));
      openSheet('切换权限预设', opts, async (opt) => {
        showToast('正在切换权限…');
        try {
          const r = await apiAction({ action: 'select-permission', preset: opt.key });
          if (r?.ok) {
            syncPermInlineUi(r.actionResult?.permissionKey || opt.key, r.actionResult?.permissionLabel || opt.label);
            showToast('已切换权限: ' + (r.actionResult?.permissionLabel || opt.label));
          } else {
            showToast(r?.error || r?.actionResult?.error || '切换权限失败，请确认电脑端窗口在线后重试');
          }
        } catch (err) {
          showToast(humanizeRemoteError(err?.message, '切换权限失败，请确认电脑端窗口在线后重试'));
        }
      });
    }

    function bindButtonClick(el, fn) {
      if (!el || typeof fn !== 'function') return;
      const seenEvents = typeof WeakSet === 'function' ? new WeakSet() : null;
      const isNativeTarget = typeof EventTarget === 'function' && el instanceof EventTarget;
      const wrapped = (e) => {
        if (e && typeof e === 'object') {
          if (seenEvents) {
            if (seenEvents.has(e)) return;
            seenEvents.add(e);
          } else if (e.__agClickHandled) {
            return;
          } else {
            try { e.__agClickHandled = true; } catch {}
          }
        }
        return fn(e);
      };
      el.onclick = wrapped;
      if (!isNativeTarget && typeof el.addEventListener === 'function') {
        el.addEventListener('click', wrapped);
      }
    }

    bindButtonClick($('btn-model-inline'), openModelPicker);
    bindButtonClick($('btn-perm-inline'), openPermPicker);

    const THEME_STORAGE_KEY = 'ag_remote_theme_v1';
    const lightSchemeMq = typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-color-scheme: light)')
      : null;

    function normalizeThemePref(raw) {
      return raw === 'light' || raw === 'dark' || raw === 'system' ? raw : 'system';
    }
    function readStoredThemePref() {
      try { return normalizeThemePref(localStorage.getItem(THEME_STORAGE_KEY)); } catch { return 'system'; }
    }
    let activeThemePref = readStoredThemePref();
    let lastAppliedThemeEffective = '';
    function pokeAppleTopBarColorSampler(bgHex) {
      try {
        if (!(isAppleStandalonePwa || isStandalonePwa)) return;
        if (!document.body || typeof requestAnimationFrame !== 'function') return;
        const prevProbe = $('ag-pwa-sampler-probe');
        if (prevProbe) prevProbe.remove();
        const probe = document.createElement('div');
        probe.id = 'ag-pwa-sampler-probe';
        probe.setAttribute('aria-hidden', 'true');
        probe.style.cssText = 'position:fixed;top:0;left:0;right:0;width:100%;height:12px;z-index:2147483647;pointer-events:none;background-color:' + bgHex + ';';
        document.body.appendChild(probe);
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            try { probe.remove(); } catch {}
          });
        });
      } catch {}
    }
    function resolveEffectiveTheme(pref) {
      if (pref === 'light' || pref === 'dark') return pref;
      return lightSchemeMq && lightSchemeMq.matches ? 'light' : 'dark';
    }
    function applyTheme(rawPref, persist = false) {
      const pref = normalizeThemePref(rawPref);
      activeThemePref = pref;
      if (persist) {
        try { localStorage.setItem(THEME_STORAGE_KEY, pref); } catch {}
      }
      const effective = resolveEffectiveTheme(pref);
      const bgHex = effective === 'light' ? '#f8fafc' : '#09090b';
      const docEl = document.documentElement;
      docEl.setAttribute('data-theme', effective);
      docEl.setAttribute('data-theme-pref', pref);
      docEl.style.colorScheme = effective;
      const metaColor = $('meta-theme-color');
      if (metaColor) metaColor.setAttribute('content', bgHex);
      const bootBgStyle = $('ag-boot-bg-style');
      if (bootBgStyle) {
        bootBgStyle.textContent = 'html,body,.pwa-top-cap{background-color:' + bgHex + ';}';
      }
      if (lastAppliedThemeEffective && lastAppliedThemeEffective !== effective) {
        pokeAppleTopBarColorSampler(bgHex);
      }
      lastAppliedThemeEffective = effective;

      const seg = $('theme-seg');
      if (seg) {
        seg.querySelectorAll('.theme-seg-btn').forEach((btn) => {
          const active = btn.getAttribute('data-theme-mode') === pref;
          btn.classList.toggle('active', active);
          btn.setAttribute('aria-checked', active ? 'true' : 'false');
        });
      }
      const themeLbl = $('rset-theme-cur-label');
      if (themeLbl) {
        themeLbl.textContent = pref === 'system' ? ('跟随系统 · ' + (effective === 'light' ? '浅色' : '深色')) : (pref === 'light' ? '固定浅色' : '固定深色');
      }
      if (typeof refreshEmbeddedAgentThemes === 'function') refreshEmbeddedAgentThemes(effective);
      return { pref, effective };
    }
    function selectThemePref(nextPref) {
      const { pref, effective } = applyTheme(nextPref, true);
      const effText = effective === 'light' ? '浅色' : '深色';
      showToast(pref === 'system' ? ('已设为跟随系统（当前' + effText + '）') : ('已切换为固定' + effText));
    }
    const themeSegEl = $('theme-seg');
    if (themeSegEl) {
      themeSegEl.addEventListener('click', (e) => {
        const btn = e.target?.closest?.('.theme-seg-btn');
        const mode = btn?.getAttribute?.('data-theme-mode');
        if (!mode) return;
        selectThemePref(mode);
      });
    }
    const pushSettingsBtnEl = $('btn-push-settings');
    if (pushSettingsBtnEl) {
      pushSettingsBtnEl.addEventListener('click', () => {
        void openPushSettingsSheet();
      });
      void refreshPushButtonState();
    }
    if (lightSchemeMq) {
      const onSystemSchemeChange = () => {
        if (activeThemePref === 'system') applyTheme('system', false);
      };
      if (typeof lightSchemeMq.addEventListener === 'function') lightSchemeMq.addEventListener('change', onSystemSchemeChange);
      else if (typeof lightSchemeMq.addListener === 'function') lightSchemeMq.addListener(onSystemSchemeChange);
    }
    window.addEventListener('storage', (e) => {
      if (!e) return;
      if (e.key === THEME_STORAGE_KEY) applyTheme(e.newValue, false);
      if (e.key === REMOTE_LOCAL_PREFS_KEY) {
        try { localRemotePrefs = sanitizeLocalRemotePrefs(e.newValue ? JSON.parse(e.newValue) : null); } catch {}
        applyAllLocalRemotePrefs();
      }
      if (e.key === QUICK_DIRECT_MODE_KEY) {
        quickDirectMode = e.newValue !== '0';
        const chipsEl = $('chips');
        if (chipsEl) chipsEl.dataset.sig = '';
        renderQuickChipsBar(latestSnap);
        if (typeof syncRemoteSettingsModalUi === 'function') syncRemoteSettingsModalUi();
      }
    });
    applyTheme(activeThemePref, false);

    // [#68] 远程端统一设置面板控制器
    let remoteSettingsTab = 'appearance';
    let remoteSettingsServerData = null;
    let remoteSettingsSaving = false;
    const remoteSettingsWriteQueue = [];
    let remoteSettingsInflightJob = null;
    let remoteSettingsDraining = false;
    let remoteSettingsStateEpoch = 0;
    let remoteQpSeq = 0;
    let editingQuickPromptIdx = -1;
    let clearCacheConfirmArmed = false;
    let clearCacheConfirmTimer = 0;

    function getCurrentServerDisplayConfig() {
      return remoteSettingsServerData?.remoteDisplay || latestSnap?.displayConfig || latestDisplayConfig || {
        showContextPanel: true,
        showUsagePanel: true,
        showQuotaPill: true,
        showChannelMeta: true,
        showSidebar: true,
        showThinking: false,
        showQuickChips: true,
        showComposerTools: true,
        showApprovals: true
      };
    }

    function getCurrentServerUiPrefs() {
      const srv = remoteSettingsServerData?.uiPreferences || {};
      return {
        longFold: typeof srv.longFold === 'boolean' ? srv.longFold : (typeof latestSnap?.longFold === 'boolean' ? latestSnap.longFold : true),
        showApiReferenceCost: typeof srv.showApiReferenceCost === 'boolean' ? srv.showApiReferenceCost : (typeof latestSnap?.showApiReferenceCost === 'boolean' ? latestSnap.showApiReferenceCost : true),
        transcriptSearch: typeof srv.transcriptSearch === 'boolean' ? srv.transcriptSearch : (typeof latestSnap?.transcriptSearch === 'boolean' ? latestSnap.transcriptSearch : true),
        autoCompact: typeof srv.autoCompact === 'boolean' ? srv.autoCompact : (typeof latestSnap?.autoCompact === 'boolean' ? latestSnap.autoCompact : true),
        autoAccept: typeof srv.autoAccept === 'boolean' ? srv.autoAccept : (typeof latestSnap?.autoAccept === 'boolean' ? latestSnap.autoAccept : false),
        quickAutoSendBuiltin: typeof srv.quickAutoSendBuiltin === 'boolean' ? srv.quickAutoSendBuiltin : (typeof latestSnap?.quickAutoSendBuiltin === 'boolean' ? latestSnap.quickAutoSendBuiltin : true),
        quickPool: (srv.quickPool && typeof srv.quickPool === 'object') ? srv.quickPool : ((latestSnap?.quickPool && typeof latestSnap.quickPool === 'object') ? latestSnap.quickPool : {}),
        quickPrompts: Array.isArray(srv.quickPrompts) && srv.quickPrompts.length
          ? srv.quickPrompts
          : (Array.isArray(latestSnap?.quickPrompts) && latestSnap.quickPrompts.length ? latestSnap.quickPrompts : DEFAULT_CLIENT_QUICK_PROMPTS),
        newChatModelPolicy: (srv.newChatModelPolicy === 'inherit' || (!srv.newChatModelPolicy && latestSnap?.newChatModelPolicy === 'inherit')) ? 'inherit' : 'preset',
        newChatDefaultModel: (srv.newChatDefaultModel !== undefined)
          ? srv.newChatDefaultModel
          : (latestSnap?.newChatDefaultModel !== undefined ? latestSnap.newChatDefaultModel : null)
      };
    }

    function applyAllLocalRemotePrefs() {
      applyFontDensityPref();
      if (typeof syncInputPlaceholders === 'function') syncInputPlaceholders();
      applyRemoteDisplayConfig(latestSnap);
      const chipsEl = $('chips');
      if (chipsEl) chipsEl.dataset.sig = '';
      renderQuickChipsBar(latestSnap);
      if (localRemotePrefs.showMsgRail === false) {
        if (typeof hideChatNavFloat === 'function') hideChatNavFloat();
      } else if (typeof syncChatNavFloat === 'function') {
        syncChatNavFloat();
      }
      if (localRemotePrefs.enableQuotePop === false && typeof hideQuotePop === 'function') {
        hideQuotePop();
      }
      if (latestSnap && typeof renderConversationList === 'function') {
        renderConversationList(latestSnap, { forceList: true, skipNotifications: true });
      }
      if (typeof syncRemoteSettingsModalUi === 'function') syncRemoteSettingsModalUi();
    }

    async function fetchRemoteSettingsFromServer() {
      const reqEpoch = remoteSettingsStateEpoch;
      try {
        const res = await fetchWithTimeout((apiBase || '') + '/api/remote-settings', { headers: authHeaders(), cache: 'no-store' }, 5000);
        if (!res.ok) return null;
        const data = await res.json().catch(() => null);
        if (data && data.ok) {
          if (reqEpoch !== remoteSettingsStateEpoch || remoteSettingsDraining || remoteSettingsWriteQueue.length > 0 || remoteSettingsInflightJob) {
            return data;
          }
          remoteSettingsServerData = data;
          if (data.waitQueueSummary && typeof applyLatestWaitqSummary === 'function') {
            applyLatestWaitqSummary(data.waitQueueSummary, { skipModalSync: true, renderPanel: false });
          } else if (remoteSettingsServerData && typeof getLatestWaitqSummary === 'function') {
            const latestW = getLatestWaitqSummary();
            if (latestW) remoteSettingsServerData.waitQueueSummary = latestW;
          }
          if (data.remoteDisplay) latestDisplayConfig = data.remoteDisplay;
          if (latestSnap && typeof latestSnap === 'object') {
            if (data.remoteDisplay) latestSnap.displayConfig = data.remoteDisplay;
            if (Array.isArray(data.quickPrompts)) latestSnap.quickPrompts = data.quickPrompts;
            if (data.uiPreferences) {
              latestSnap.longFold = data.uiPreferences.longFold;
              latestSnap.showApiReferenceCost = data.uiPreferences.showApiReferenceCost;
              latestSnap.transcriptSearch = data.uiPreferences.transcriptSearch;
              latestSnap.autoCompact = data.uiPreferences.autoCompact;
              latestSnap.autoAccept = data.uiPreferences.autoAccept;
              latestSnap.quickPool = data.uiPreferences.quickPool;
              latestSnap.newChatModelPolicy = data.uiPreferences.newChatModelPolicy === 'inherit' ? 'inherit' : 'preset';
              latestSnap.newChatDefaultModel = data.uiPreferences.newChatDefaultModel || null;
              latestSnap.enableProjectGroups = data.uiPreferences.enableProjectGroups === true;
              latestSnap.enableConversationFolders = data.uiPreferences.enableConversationFolders === true;
              if (typeof syncRemoteSidebarOrgFromSnap === 'function') syncRemoteSidebarOrgFromSnap(latestSnap);
            }
          }
          syncRemoteSettingsModalUi();
          return data;
        }
      } catch {}
      return null;
    }

    function findQuickPromptIndex(list, target) {
      if (!Array.isArray(list) || !list.length || !target) return -1;
      const targetId = String(target.id || '').trim();
      if (targetId) {
        return list.findIndex((item) => item && item.id === targetId);
      }
      const targetText = String(target.text || '').trim();
      if (targetText) {
        return list.findIndex((item) => item && String(item.text || '').trim() === targetText);
      }
      if (typeof target.idx === 'number' && target.idx >= 0 && target.idx < list.length) {
        return target.idx;
      }
      return -1;
    }

    function filterCustomQuickPrompts(baseList) {
      const src = Array.isArray(baseList) ? baseList : DEFAULT_CLIENT_QUICK_PROMPTS;
      const poolDefs = Array.isArray(remoteSettingsServerData?.builtinPoolDefs) ? remoteSettingsServerData.builtinPoolDefs : CLIENT_BUILTIN_POOL_DEFS;
      const poolIdSet = new Set(poolDefs.map((d) => d.id));
      const customRows = src.filter((item) => item && !poolIdSet.has(item.id)).map((item) => ({ ...item }));
      return customRows.length ? customRows : DEFAULT_CLIENT_QUICK_PROMPTS.map((item) => ({ ...item }));
    }

    function getCommittedEditableQuickPromptsList() {
      const uiPrefs = getCurrentServerUiPrefs();
      return filterCustomQuickPrompts(uiPrefs.quickPrompts);
    }

    function applyQuickPromptOpToList(baseList, op) {
      const list = Array.isArray(baseList) ? baseList.map((item) => ({ ...item })) : [];
      if (!op || !op.type) return list;
      if (op.type === 'reset') {
        return DEFAULT_CLIENT_QUICK_PROMPTS.map((item) => ({ ...item }));
      }
      if (op.type === 'add') {
        if (!op.item || list.length >= 16) return list;
        const txt = String(op.item.text || '').trim();
        if (!txt || txt === '/compact' || list.some((it) => it && String(it.text || '').trim() === txt)) {
          return list;
        }
        list.push({ ...op.item });
        return list;
      }
      const ti = findQuickPromptIndex(list, op.target);
      if (ti < 0) return list;
      if (op.type === 'toggle') {
        list[ti] = { ...list[ti], autoSend: !list[ti].autoSend };
        return list;
      }
      if (op.type === 'edit') {
        if (op.item) {
          list[ti] = { ...list[ti], ...op.item };
        }
        return list;
      }
      if (op.type === 'del') {
        list.splice(ti, 1);
        return list;
      }
      return list;
    }

    function getPendingQuickPromptOps() {
      const ops = [];
      if (remoteSettingsInflightJob?.qpOp) ops.push(remoteSettingsInflightJob.qpOp);
      for (const qJob of remoteSettingsWriteQueue) {
        if (qJob?.qpOp) ops.push(qJob.qpOp);
      }
      return ops;
    }

    function getEditableQuickPromptsList() {
      let cur = getCommittedEditableQuickPromptsList();
      for (const op of getPendingQuickPromptOps()) {
        cur = applyQuickPromptOpToList(cur, op);
        if (cur.length === 0) {
          cur = DEFAULT_CLIENT_QUICK_PROMPTS.map((item) => ({ ...item }));
        }
      }
      return cur;
    }

    function getPendingQuickPoolState() {
      const pool = { ...(getCurrentServerUiPrefs().quickPool || {}) };
      if (remoteSettingsInflightJob?.poolPid) {
        pool[remoteSettingsInflightJob.poolPid] = !(pool[remoteSettingsInflightJob.poolPid] === true);
      }
      for (const qJob of remoteSettingsWriteQueue) {
        if (qJob?.poolPid) {
          pool[qJob.poolPid] = !(pool[qJob.poolPid] === true);
        }
      }
      return pool;
    }

    function buildQuickPromptPatchFromCommitted(op) {
      if (!op || !op.type) return null;
      if (op.type === 'reset') {
        return { uiPreferences: { quickPrompts: null } };
      }
      const base = getCommittedEditableQuickPromptsList();
      if (op.type === 'add') {
        if (!op.item || base.length >= 16) return null;
        const txt = String(op.item.text || '').trim();
        if (!txt || txt === '/compact' || base.some((it) => it && String(it.text || '').trim() === txt)) {
          return null;
        }
        return { uiPreferences: { quickPrompts: [...base, { ...op.item }] } };
      }
      const ti = findQuickPromptIndex(base, op.target);
      if (ti < 0) return null;
      if (op.type === 'del') {
        base.splice(ti, 1);
        return { uiPreferences: { quickPrompts: base.length ? base : null } };
      }
      if (op.type === 'toggle') {
        base[ti] = { ...base[ti], autoSend: !base[ti].autoSend };
        return { uiPreferences: { quickPrompts: base } };
      }
      if (op.type === 'edit') {
        if (!op.item) return null;
        base[ti] = { ...base[ti], ...op.item };
        return { uiPreferences: { quickPrompts: base } };
      }
      return null;
    }

    async function drainRemoteSettingsWriteQueue() {
      if (remoteSettingsDraining) return;
      remoteSettingsDraining = true;
      remoteSettingsSaving = true;
      try {
        while (remoteSettingsWriteQueue.length > 0) {
          const job = remoteSettingsWriteQueue.shift();
          remoteSettingsInflightJob = job;
          remoteSettingsStateEpoch++;
          let result = null;
          let reqPatch = null;
          try {
            if (job.qpOp) {
              reqPatch = buildQuickPromptPatchFromCommitted(job.qpOp);
            } else if (job.poolPid) {
              const curPool = getCurrentServerUiPrefs().quickPool || {};
              reqPatch = { uiPreferences: { quickPool: { [job.poolPid]: !(curPool[job.poolPid] === true) } } };
            } else if (typeof job.buildPatch === 'function') {
              reqPatch = job.buildPatch();
            } else {
              reqPatch = job.patch || {};
            }
            if (!reqPatch || typeof reqPatch !== 'object' || Object.keys(reqPatch).length === 0) {
              remoteSettingsInflightJob = null;
              syncRemoteSettingsModalUi();
              try { job.resolve(null); } catch {}
              continue;
            }
            const res = await fetchWithTimeout((apiBase || '') + '/api/remote-settings', {
              method: 'POST',
              headers: authHeaders({ 'Content-Type': 'application/json' }),
              body: JSON.stringify(reqPatch)
            }, 6000);
            const data = await res.json().catch(() => null);
            remoteSettingsInflightJob = null;
            remoteSettingsStateEpoch++;
            if (!res.ok || !data?.ok) {
              showToast(data?.error || '保存远程设置失败，请检查电脑端连接');
              syncRemoteSettingsModalUi();
              result = null;
            } else {
              remoteSettingsServerData = data;
              if (data.waitQueueSummary && typeof applyLatestWaitqSummary === 'function') {
                applyLatestWaitqSummary(data.waitQueueSummary, { skipModalSync: true, renderPanel: false });
              } else if (remoteSettingsServerData && typeof getLatestWaitqSummary === 'function') {
                const latestW = getLatestWaitqSummary();
                if (latestW) remoteSettingsServerData.waitQueueSummary = latestW;
              }
              if (data.remoteDisplay) latestDisplayConfig = data.remoteDisplay;
              if (latestSnap && typeof latestSnap === 'object') {
                if (data.remoteDisplay) latestSnap.displayConfig = data.remoteDisplay;
                if (Array.isArray(data.quickPrompts)) latestSnap.quickPrompts = data.quickPrompts;
                if (data.uiPreferences) {
                  latestSnap.longFold = data.uiPreferences.longFold;
                  latestSnap.showApiReferenceCost = data.uiPreferences.showApiReferenceCost;
                  latestSnap.transcriptSearch = data.uiPreferences.transcriptSearch;
                  latestSnap.autoCompact = data.uiPreferences.autoCompact;
                  latestSnap.autoAccept = data.uiPreferences.autoAccept;
                  latestSnap.quickPool = data.uiPreferences.quickPool;
                  latestSnap.newChatModelPolicy = data.uiPreferences.newChatModelPolicy === 'inherit' ? 'inherit' : 'preset';
                  latestSnap.newChatDefaultModel = data.uiPreferences.newChatDefaultModel || null;
                  latestSnap.enableProjectGroups = data.uiPreferences.enableProjectGroups === true;
                  latestSnap.enableConversationFolders = data.uiPreferences.enableConversationFolders === true;
                  if (typeof syncRemoteSidebarOrgFromSnap === 'function') syncRemoteSidebarOrgFromSnap(latestSnap);
                }
              }
              if (typeof data.uiPreferences?.longFold === 'boolean' && typeof applyRemoteLongFoldPref === 'function') {
                applyRemoteLongFoldPref({ ...(latestSnap || {}), longFold: data.uiPreferences.longFold });
              }
              applyRemoteDisplayConfig(latestSnap || { displayConfig: data.remoteDisplay, ...data.uiPreferences });
              const chipsEl = $('chips');
              if (chipsEl) chipsEl.dataset.sig = '';
              renderQuickChipsBar(latestSnap || { quickPrompts: data.quickPrompts });
              syncRemoteSettingsModalUi();
              if (
                reqPatch?.uiPreferences &&
                (Object.prototype.hasOwnProperty.call(reqPatch.uiPreferences, 'newChatModelPolicy') ||
                  Object.prototype.hasOwnProperty.call(reqPatch.uiPreferences, 'newChatDefaultModel')) &&
                (latestSnap?.isNewConversation || selectedConversationId === '__new__') &&
                typeof fetchSnapshot === 'function'
              ) {
                void fetchSnapshot({ manualRetry: true });
              }
              const okText = typeof job.toastOkMsg === 'function' ? job.toastOkMsg(reqPatch, data) : job.toastOkMsg;
              if (okText) showToast(okText);
              result = data;
            }
          } catch (err) {
            remoteSettingsInflightJob = null;
            remoteSettingsStateEpoch++;
            showToast(humanizeRemoteError(err?.message, '保存远程设置失败，请稍后重试'));
            syncRemoteSettingsModalUi();
            result = null;
          }
          try { job.resolve(result); } catch {}
        }
      } finally {
        remoteSettingsInflightJob = null;
        remoteSettingsDraining = false;
        remoteSettingsSaving = false;
      }
    }

    function postRemoteSettingsPatch(patchOrSpec, toastOkMsg) {
      return new Promise((resolve) => {
        const isSpec = Boolean(
          patchOrSpec &&
          typeof patchOrSpec === 'object' &&
          (patchOrSpec.qpOp || patchOrSpec.poolPid || typeof patchOrSpec.buildPatch === 'function')
        );
        const job = isSpec
          ? { ...patchOrSpec, toastOkMsg: patchOrSpec.toastOkMsg ?? toastOkMsg, resolve }
          : { patch: patchOrSpec || {}, toastOkMsg, resolve };
        remoteSettingsStateEpoch++;
        remoteSettingsWriteQueue.push(job);
        void drainRemoteSettingsWriteQueue();
      });
    }

    function renderRemoteSettingsQuickPrompts(forceListRerender) {
      const listEl = $('rset-qp-list');
      const poolEl = $('rset-pool-grid');
      const poolDefs = Array.isArray(remoteSettingsServerData?.builtinPoolDefs) ? remoteSettingsServerData.builtinPoolDefs : CLIENT_BUILTIN_POOL_DEFS;
      const poolObj = getPendingQuickPoolState();
      if (listEl) {
        if (forceListRerender || editingQuickPromptIdx < 0) {
          const rowsToShow = getEditableQuickPromptsList();
          if (editingQuickPromptIdx >= rowsToShow.length) editingQuickPromptIdx = -1;
          listEl.innerHTML = rowsToShow.map((qp, idx) => {
            const qidAttr = ' data-qp-id="' + esc(qp.id || '') + '"';
            if (idx === editingQuickPromptIdx) {
              return '<div class="rset-qp-item is-editing" data-qp-idx="' + idx + '"' + qidAttr + '>' +
                '<div class="rset-qp-edit-fields">' +
                  '<input class="rset-input" type="text" maxlength="24" data-rset-qp-edit-label="1" value="' + esc(qp.label || '') + '" placeholder="短标签">' +
                  '<input class="rset-input" type="text" maxlength="400" data-rset-qp-edit-text="1" value="' + esc(qp.text || '') + '" placeholder="提示词正文">' +
                '</div>' +
                '<div class="rset-qp-edit-acts">' +
                  '<button class="rset-pill-btn' + (qp.autoSend ? ' primary' : '') + '" type="button" data-rset-qp-act="edit-autosend" data-qp-idx="' + idx + '"' + qidAttr + ' data-autosend="' + (qp.autoSend ? '1' : '0') + '">' + (qp.autoSend ? '⚡直发' : '✎填入') + '</button>' +
                  '<button class="rset-pill-btn" type="button" data-rset-qp-act="cancel-edit" data-qp-idx="' + idx + '"' + qidAttr + '>取消</button>' +
                  '<button class="rset-pill-btn primary" type="button" data-rset-qp-act="save-edit" data-qp-idx="' + idx + '"' + qidAttr + '>保存</button>' +
                '</div>' +
              '</div>';
            }
            return '<div class="rset-qp-item" data-qp-idx="' + idx + '"' + qidAttr + '>' +
              '<div class="rset-qp-info">' +
                '<span class="rset-qp-lbl">' + esc(qp.label || '') + '</span>' +
                '<span class="rset-qp-txt" title="' + esc(qp.text || '') + '">' + esc(qp.text || '') + '</span>' +
              '</div>' +
              '<button class="rset-pill-btn' + (qp.autoSend ? ' primary' : '') + '" type="button" data-rset-qp-act="toggle" data-qp-idx="' + idx + '"' + qidAttr + '>' + (qp.autoSend ? '⚡直发' : '✎填入') + '</button>' +
              '<button class="rset-pill-btn" type="button" data-rset-qp-act="edit" data-qp-idx="' + idx + '"' + qidAttr + ' aria-label="编辑快捷提示词">编辑</button>' +
              '<button class="rset-pill-btn" type="button" data-rset-qp-act="del" data-qp-idx="' + idx + '"' + qidAttr + ' aria-label="删除快捷提示词">✕</button>' +
            '</div>';
          }).join('');
        }
      }
      if (poolEl) {
        poolEl.innerHTML = poolDefs.map((def) => {
          const on = poolObj[def.id] === true;
          return '<button class="rset-pool-chip' + (on ? ' active' : '') + '" type="button" data-rset-pool-id="' + esc(def.id) + '" aria-pressed="' + (on ? 'true' : 'false') + '">' + esc(def.label) + '</button>';
        }).join('');
      }
    }

    function renderRemoteSettingsDisplayToggles() {
      const box = $('rset-display-toggles');
      if (!box) return;
      const effCfg = getEffectiveDisplayConfig(latestSnap);
      const ov = localRemotePrefs.displayOverrides || {};
      const srvUi = getCurrentServerUiPrefs();
      const effApiCost = typeof ov.showApiReferenceCost === 'boolean' ? ov.showApiReferenceCost : srvUi.showApiReferenceCost;
      box.innerHTML = REMOTE_DISPLAY_TOGGLE_DEFS.map((def, idx) => {
        const checked = def.key === 'showApiReferenceCost' ? Boolean(effApiCost) : Boolean(effCfg[def.key]);
        const hasOv = typeof ov[def.key] === 'boolean';
        return '<div class="rset-row' + (idx === 0 ? '' : '') + '">' +
          '<div class="rset-meta">' +
            '<span class="rset-name">' + esc(def.name) + (hasOv ? ' <span class="rset-scope-badge">本机覆盖</span>' : '') + '</span>' +
            '<span class="rset-sub">' + esc(def.desc) + '</span>' +
          '</div>' +
          '<label class="rset-switch"><input type="checkbox" data-rset-disp-key="' + esc(def.key) + '"' + (checked ? ' checked' : '') + '><span class="rset-switch-track"></span></label>' +
        '</div>';
      }).join('');
    }

    const rsetNewChatModelSpecMap = new Map();

    function buildRemoteNewChatModelKey(spec) {
      if (!spec || typeof spec !== 'object') return '';
      if (spec.orchestrator) {
        return 'orch:' + (spec.plannerModelId || '') + ':' + (Number(spec.plannerValue || 0) || 0) + ':' + (spec.modelId || '');
      }
      return 'model:' + (spec.modelId || spec.label || '');
    }

    function extractRemoteSnapModelSpec(snapObj) {
      if (!snapObj || typeof snapObj !== 'object' || snapObj.ok === false || snapObj.isNewConversation || snapObj.sessionId === '__new__') {
        return null;
      }
      const orch = snapObj.orchestratorConfig;
      if (orch && typeof orch === 'object' && orch.active === true) {
        const pickedPlanner = Array.isArray(orch.planners) ? orch.planners.find((p) => p && p.selected) : null;
        const selectedOpt = Array.isArray(snapObj.modelOptions) ? snapObj.modelOptions.find((m) => m && m.selected) : null;
        const modelId = String(orch.orchestratorModelId || selectedOpt?.modelId || '').trim();
        const plannerModelId = String(pickedPlanner?.modelId || orch.pickedModelId || '').trim();
        const plannerLabel = String(pickedPlanner?.label || orch.pickedLabel || '').trim();
        const plannerValue = Number(pickedPlanner?.value || orch.pickedValue || 0) || 0;
        const label = String(snapObj.model || '').trim();
        if (!label && !modelId && !plannerModelId && !plannerLabel && plannerValue <= 0) return null;
        return {
          ...(label ? { label } : {}),
          ...(modelId ? { modelId } : {}),
          orchestrator: true,
          ...(plannerModelId ? { plannerModelId } : {}),
          ...(plannerLabel ? { plannerLabel } : {}),
          ...(plannerValue > 0 ? { plannerValue } : {})
        };
      }
      const selectedOpt = Array.isArray(snapObj.modelOptions) ? snapObj.modelOptions.find((m) => m && m.selected) : null;
      const label = String(selectedOpt?.label || snapObj.model || '').trim();
      const modelId = String(selectedOpt?.modelId || snapObj.selectedModelId || '').trim();
      if (!label && !modelId) return null;
      return {
        ...(label ? { label } : {}),
        ...(modelId ? { modelId } : {}),
        orchestrator: false
      };
    }

    function renderRemoteNewChatModelOptions(savedSpec) {
      const sel = $('rset-new-chat-default-model');
      if (!sel) return;
      const items = [];
      const seen = new Set();
      const pushItem = (spec, text) => {
        if (!spec || typeof spec !== 'object') return;
        const key = buildRemoteNewChatModelKey(spec);
        if (!key || seen.has(key)) return;
        seen.add(key);
        items.push({ key, spec, text: text || spec.label || spec.plannerLabel || spec.modelId || key });
      };
      const orchCfg = latestSnap?.orchestratorConfig;
      const planners = Array.isArray(orchCfg?.planners) ? orchCfg.planners : [];
      const modelOpts = Array.isArray(latestSnap?.modelOptions) ? latestSnap.modelOptions : [];
      const primaryOrchId = String(orchCfg?.orchestratorModelId || 'gemini-pro-orchestrator-neon');

      for (const p of planners) {
        if (!p || !p.label || !(Number(p.value) > 0)) continue;
        const shortName = String(p.label || '')
          .replace(/^Gemini\s+4\s+/i, '')
          .replace(/^Claude\s+/i, '')
          .replace(/\(XHigh\)/i, '(Extra High)')
          .trim();
        const disp = 'Orchestrator · ' + shortName;
        pushItem({
          label: disp,
          modelId: primaryOrchId,
          orchestrator: true,
          plannerModelId: String(p.modelId || ''),
          plannerLabel: String(p.label || ''),
          plannerValue: Number(p.value)
        }, disp);
      }

      for (const m of modelOpts) {
        if (!m || !m.label) continue;
        if (/orchestrator/i.test((m.modelId || '') + ' ' + (m.label || '')) && planners.length > 0) continue;
        pushItem({
          label: String(m.label || ''),
          modelId: String(m.modelId || ''),
          orchestrator: false
        }, String(m.label || m.modelId));
      }

      if (savedSpec && typeof savedSpec === 'object') {
        const sk = buildRemoteNewChatModelKey(savedSpec);
        if (sk && !seen.has(sk)) {
          pushItem(savedSpec, savedSpec.label || savedSpec.plannerLabel || savedSpec.modelId);
        }
      }

      rsetNewChatModelSpecMap.clear();
      sel.innerHTML = '<option value="">跟随客户端默认 · 不指定</option>';
      for (const it of items) {
        rsetNewChatModelSpecMap.set(it.key, it.spec);
        const opt = document.createElement('option');
        opt.value = it.key;
        opt.textContent = it.text;
        sel.appendChild(opt);
      }
      const savedKey = buildRemoteNewChatModelKey(savedSpec);
      sel.value = savedKey && rsetNewChatModelSpecMap.has(savedKey) ? savedKey : '';
    }

    function syncRemoteSettingsModalUi() {
      const modal = $('remote-settings-modal');
      if (!modal) return;
      const prefs = getLocalRemotePrefs();
      const effCfg = getEffectiveDisplayConfig(latestSnap);
      const srvUi = getCurrentServerUiPrefs();

      modal.querySelectorAll('[data-rset-tab]').forEach((btn) => {
        const active = btn.getAttribute('data-rset-tab') === remoteSettingsTab;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      ['appearance', 'display', 'behavior', 'desktop', 'notify'].forEach((t) => {
        const pane = $('rset-pane-' + t);
        if (pane) pane.hidden = t !== remoteSettingsTab;
      });

      modal.querySelectorAll('[data-rset-local]').forEach((btn) => {
        const key = btn.getAttribute('data-rset-local');
        const val = btn.getAttribute('data-val');
        if (!key || val === null) return;
        const active = String(prefs[key]) === String(val);
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      });

      modal.querySelectorAll('[data-rset-quick-direct]').forEach((btn) => {
        const isDirectBtn = btn.getAttribute('data-rset-quick-direct') === '1';
        const active = Boolean(quickDirectMode) === isDirectBtn;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      });

      const showChipsEl = $('rset-show-chips');
      if (showChipsEl) showChipsEl.checked = Boolean(effCfg.showQuickChips);
      const modeToggleEl = $('rset-chips-mode-toggle');
      if (modeToggleEl) modeToggleEl.checked = prefs.showChipsModeToggle !== false;

      const customRow = $('rset-placeholder-custom-row');
      if (customRow) customRow.hidden = prefs.placeholderMode !== 'custom';
      const customInp = $('rset-placeholder-custom-input');
      if (customInp && document.activeElement !== customInp) {
        customInp.value = prefs.placeholderCustom || '';
      }

      const msgRailCb = $('rset-show-msg-rail');
      if (msgRailCb) msgRailCb.checked = prefs.showMsgRail !== false;
      const leftDockCb = $('rset-left-dock');
      if (leftDockCb) leftDockCb.checked = typeof isLeftSidebarDocked === 'function' ? isLeftSidebarDocked() : Boolean(leftDockPref);
      const rightDockCb = $('rset-right-dock');
      if (rightDockCb) rightDockCb.checked = typeof isRightSidebarDocked === 'function' ? isRightSidebarDocked() : Boolean(rightDockPref);

      const emptyProjCb = $('rset-collapse-empty-proj');
      if (emptyProjCb) emptyProjCb.checked = prefs.collapseEmptyProjects !== false;
      const quotePopCb = $('rset-enable-quote-pop');
      if (quotePopCb) quotePopCb.checked = prefs.enableQuotePop !== false;

      const longFoldCb = $('rset-sync-long-fold');
      if (longFoldCb) longFoldCb.checked = srvUi.longFold !== false;
      const searchCb = $('rset-sync-transcript-search');
      if (searchCb) searchCb.checked = srvUi.transcriptSearch !== false;
      const projGroupsCb = $('rset-sync-project-groups');
      if (projGroupsCb) projGroupsCb.checked = (srvUi.enableProjectGroups === true) || (srvUi.enableProjectGroups === undefined && latestSnap?.enableProjectGroups === true);
      const convFoldersCb = $('rset-sync-conv-folders');
      if (convFoldersCb) convFoldersCb.checked = (srvUi.enableConversationFolders === true) || (srvUi.enableConversationFolders === undefined && latestSnap?.enableConversationFolders === true);
      const autoCompactCb = $('rset-sync-auto-compact');
      if (autoCompactCb) autoCompactCb.checked = srvUi.autoCompact !== false;
      const autoAcceptCb = $('rset-sync-auto-accept');
      if (autoAcceptCb) autoAcceptCb.checked = srvUi.autoAccept === true;

      const newChatPolicy = srvUi.newChatModelPolicy === 'inherit' ? 'inherit' : 'preset';
      modal.querySelectorAll('[data-rset-new-chat-policy]').forEach((btn) => {
        const active = btn.getAttribute('data-rset-new-chat-policy') === newChatPolicy;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      const newChatModelRow = $('rset-new-chat-model-row');
      if (newChatModelRow) newChatModelRow.hidden = newChatPolicy === 'inherit';
      const useCurModelBtn = $('rset-new-chat-model-use-current');
      if (useCurModelBtn) useCurModelBtn.hidden = newChatPolicy === 'inherit';
      renderRemoteNewChatModelOptions(srvUi.newChatDefaultModel || null);

      const wSum = (typeof getLatestWaitqSummary === 'function' ? getLatestWaitqSummary() : null) || latestSnap?.waitQueueSummary || remoteSettingsServerData?.waitQueueSummary || null;
      const wBadge = $('rset-waitq-badge');
      const wToggle = $('rset-waitq-toggle-btn');
      if (wBadge) {
        if (!wSum || !wSum.configured) wBadge.textContent = '未配置';
        else if (wSum.paused) wBadge.textContent = '已暂停 · ' + (wSum.waitingCount || 0) + ' 排队';
        else wBadge.textContent = '运行中 · ' + (wSum.waitingCount || 0) + ' 排队';
        wBadge.classList.toggle('is-sync', Boolean(wSum && wSum.configured && !wSum.paused));
      }
      if (wToggle) {
        wToggle.textContent = wSum?.paused ? '恢复续跑' : '暂停';
        wToggle.disabled = !wSum?.configured;
      }

      const pushSumEl = $('rset-push-summary');
      if (pushSumEl) {
        const localNotifyOn = typeof isLocalNotifyEnabled === 'function' && isLocalNotifyEnabled() && typeof Notification === 'function' && Notification.permission === 'granted';
        pushSumEl.textContent = (cachedHasActiveWebPush || localNotifyOn)
          ? '当前已开启通知提醒，点击调整完成/待审批提醒与隐私摘要'
          : '当前未开启通知提醒，点击开启后台推送或桌面未读角标';
      }
      const chSumEl = $('rset-channel-summary');
      if (chSumEl) {
        const curLbl = $('channel-pill-label')?.textContent || '自动通道';
        chSumEl.textContent = '当前连接：' + curLbl + '（点击可测速并切换局域网 / Tailscale / 隧道）';
      }

      renderRemoteSettingsQuickPrompts();
      renderRemoteSettingsDisplayToggles();
    }

    function openRemoteSettingsModal(initialTab) {
      const bd = $('remote-settings-backdrop');
      if (!bd) return;
      if (initialTab && ['appearance', 'display', 'behavior', 'desktop', 'notify'].includes(initialTab)) {
        remoteSettingsTab = initialTab;
      }
      if (!isLeftSidebarDocked() && typeof closeDrawer === 'function') closeDrawer();
      bd.hidden = false;
      const triggerBtn = $('btn-remote-settings');
      if (triggerBtn) {
        triggerBtn.classList.add('active');
        triggerBtn.setAttribute('aria-expanded', 'true');
      }
      syncRemoteSettingsModalUi();
      void fetchRemoteSettingsFromServer();
    }

    function closeRemoteSettingsModal() {
      const bd = $('remote-settings-backdrop');
      if (bd) bd.hidden = true;
      const triggerBtn = $('btn-remote-settings');
      if (triggerBtn) {
        triggerBtn.classList.remove('active');
        triggerBtn.setAttribute('aria-expanded', 'false');
      }
      editingQuickPromptIdx = -1;
      clearCacheConfirmArmed = false;
      clearTimeout(clearCacheConfirmTimer);
      const clrBtn = $('rset-clear-cache-btn');
      if (clrBtn) clrBtn.textContent = '清理缓存';
    }

    $('btn-remote-settings')?.addEventListener('click', () => {
      openRemoteSettingsModal();
    });
    $('rset-close-btn')?.addEventListener('click', closeRemoteSettingsModal);
    $('remote-settings-backdrop')?.addEventListener('click', (e) => {
      if (e.target === $('remote-settings-backdrop')) closeRemoteSettingsModal();
    });
    $('rset-tabs')?.addEventListener('click', (e) => {
      const btn = e.target?.closest?.('[data-rset-tab]');
      const tab = btn?.getAttribute?.('data-rset-tab');
      if (!tab) return;
      remoteSettingsTab = tab;
      syncRemoteSettingsModalUi();
    });
    $('remote-settings-modal')?.addEventListener('click', (e) => {
      const localBtn = e.target?.closest?.('[data-rset-local]');
      if (localBtn) {
        const key = localBtn.getAttribute('data-rset-local');
        const rawVal = localBtn.getAttribute('data-val');
        if (!key || rawVal === null) return;
        const nextVal = key === 'projAutoCollapseHours' ? Number(rawVal) : rawVal;
        saveLocalRemotePrefs({ [key]: nextVal });
        applyAllLocalRemotePrefs();
        return;
      }
      const directBtn = e.target?.closest?.('[data-rset-quick-direct]');
      if (directBtn) {
        quickDirectMode = directBtn.getAttribute('data-rset-quick-direct') === '1';
        try { localStorage.setItem(QUICK_DIRECT_MODE_KEY, quickDirectMode ? '1' : '0'); } catch {}
        const chipsEl = $('chips');
        if (chipsEl) chipsEl.dataset.sig = '';
        renderQuickChipsBar(latestSnap);
        syncRemoteSettingsModalUi();
        showToast(quickDirectMode ? '已切换为「⚡直发」模式' : '已切换为「✎填入」模式');
        return;
      }
      const qpBtn = e.target?.closest?.('[data-rset-qp-act]');
      if (qpBtn) {
        const act = qpBtn.getAttribute('data-rset-qp-act');
        const qpId = qpBtn.getAttribute('data-qp-id') || '';
        const rawIdx = Number.parseInt(qpBtn.getAttribute('data-qp-idx') || '-1', 10);
        const curList = getEditableQuickPromptsList();
        const idx = findQuickPromptIndex(curList, { id: qpId, idx: rawIdx });
        if (idx < 0 || idx >= curList.length) return;
        const target = { id: curList[idx].id || '', text: curList[idx].text || '', idx };
        if (act === 'edit') {
          editingQuickPromptIdx = idx;
          renderRemoteSettingsQuickPrompts(true);
          return;
        }
        if (act === 'cancel-edit') {
          editingQuickPromptIdx = -1;
          renderRemoteSettingsQuickPrompts(true);
          return;
        }
        if (act === 'edit-autosend') {
          const nextAuto = qpBtn.getAttribute('data-autosend') !== '1';
          qpBtn.setAttribute('data-autosend', nextAuto ? '1' : '0');
          qpBtn.textContent = nextAuto ? '⚡直发' : '✎填入';
          qpBtn.classList.toggle('primary', nextAuto);
          return;
        }
        if (act === 'save-edit') {
          const rowEl = qpBtn.closest?.('.rset-qp-item') || $('rset-qp-list')?.querySelector?.('[data-qp-idx="' + rawIdx + '"]');
          const lblInp = rowEl?.querySelector?.('[data-rset-qp-edit-label]');
          const txtInp = rowEl?.querySelector?.('[data-rset-qp-edit-text]');
          const autoBtn = rowEl?.querySelector?.('[data-rset-qp-act="edit-autosend"]');
          const nextLabel = String(lblInp?.value || '').trim();
          const nextText = String(txtInp?.value || '').trim();
          if (!nextLabel || !nextText) {
            showToast('请填写快捷提示词的短标签与正文');
            return;
          }
          if (nextText === '/compact') {
            showToast('/compact 为系统保留指令，请改用其他内容');
            return;
          }
          const nextItem = {
            label: nextLabel.slice(0, 24),
            text: String(txtInp?.value || '').slice(0, 2000),
            autoSend: autoBtn ? autoBtn.getAttribute('data-autosend') === '1' : Boolean(curList[idx].autoSend)
          };
          void (async () => {
            const saved = await postRemoteSettingsPatch(
              { qpOp: { type: 'edit', target, item: nextItem } },
              '已保存快捷提示词修改并同步桌面端'
            );
            if (saved && saved.ok) {
              const curEditing = editingQuickPromptIdx >= 0 ? getEditableQuickPromptsList()[editingQuickPromptIdx] : null;
              if (editingQuickPromptIdx >= 0 && (!target.id || curEditing?.id === target.id || editingQuickPromptIdx === rawIdx)) {
                editingQuickPromptIdx = -1;
                renderRemoteSettingsQuickPrompts(true);
              }
            }
          })();
          return;
        }
        if (act === 'toggle') {
          const nextAuto = !Boolean(curList[idx].autoSend);
          qpBtn.textContent = nextAuto ? '⚡直发' : '✎填入';
          qpBtn.classList.toggle('primary', nextAuto);
          void postRemoteSettingsPatch(
            { qpOp: { type: 'toggle', target } },
            '已更新快捷提示词发送模式'
          );
        } else if (act === 'del') {
          editingQuickPromptIdx = -1;
          void postRemoteSettingsPatch(
            { qpOp: { type: 'del', target } },
            curList.length > 1 ? '已删除快捷提示词' : '已恢复默认快捷提示词'
          );
          renderRemoteSettingsQuickPrompts(true);
        }
        return;
      }
      const poolChip = e.target?.closest?.('[data-rset-pool-id]');
      if (poolChip) {
        const pid = poolChip.getAttribute('data-rset-pool-id');
        if (!pid) return;
        const nextOn = !(getPendingQuickPoolState()[pid] === true);
        poolChip.classList.toggle('active', nextOn);
        poolChip.setAttribute('aria-pressed', nextOn ? 'true' : 'false');
        void postRemoteSettingsPatch(
          { poolPid: pid },
          (patch) => (patch?.uiPreferences?.quickPool?.[pid] ? '已启用内置指令' : '已关闭内置指令')
        );
      }
    });

    $('rset-show-chips')?.addEventListener('change', (e) => {
      const checked = Boolean(e.target?.checked);
      const prefs = getLocalRemotePrefs();
      if (prefs.displayScope === 'sync') {
        const nextOv = { ...(prefs.displayOverrides || {}) };
        delete nextOv.showQuickChips;
        saveLocalRemotePrefs({ displayOverrides: nextOv });
        void postRemoteSettingsPatch({ remoteDisplay: { showQuickChips: checked } }, checked ? '已开启提示条（双端同步）' : '已隐藏提示条（双端同步）');
      } else {
        saveLocalRemotePrefs({ displayOverrides: { ...(prefs.displayOverrides || {}), showQuickChips: checked } });
        applyAllLocalRemotePrefs();
      }
    });
    $('rset-chips-mode-toggle')?.addEventListener('change', (e) => {
      saveLocalRemotePrefs({ showChipsModeToggle: Boolean(e.target?.checked) });
      applyAllLocalRemotePrefs();
    });
    $('rset-placeholder-custom-input')?.addEventListener('input', (e) => {
      saveLocalRemotePrefs({ placeholderCustom: String(e.target?.value || '') });
      if (typeof syncInputPlaceholders === 'function') syncInputPlaceholders();
    });
    $('rset-qp-autosend-toggle')?.addEventListener('click', () => {
      const btn = $('rset-qp-autosend-toggle');
      if (!btn) return;
      const next = btn.getAttribute('data-autosend') !== '1';
      btn.setAttribute('data-autosend', next ? '1' : '0');
      btn.textContent = next ? '⚡直发' : '✎填入';
      btn.classList.toggle('primary', next);
    });
    $('rset-qp-add-btn')?.addEventListener('click', async () => {
      const lblEl = $('rset-qp-label');
      const txtEl = $('rset-qp-text');
      const autoBtn = $('rset-qp-autosend-toggle');
      const label = String(lblEl?.value || '').trim();
      const rawText = String(txtEl?.value || '');
      const text = rawText.trim();
      if (!label || !text) {
        showToast('请填写快捷提示词的短标签与内容');
        return;
      }
      if (text === '/compact') {
        showToast('/compact 为系统保留指令，请改用其他内容');
        return;
      }
      const curList = getEditableQuickPromptsList();
      if (curList.length >= 16) {
        showToast('最多支持保存 16 条快捷提示词');
        return;
      }
      const newItem = {
        id: 'remote-' + Date.now().toString(36) + '-' + (++remoteQpSeq),
        label: label.slice(0, 24),
        text: rawText.slice(0, 2000),
        autoSend: autoBtn?.getAttribute('data-autosend') === '1'
      };
      const saved = await postRemoteSettingsPatch(
        { qpOp: { type: 'add', item: newItem } },
        '已添加快捷提示词并同步桌面端'
      );
      if (saved && saved.ok) {
        if (lblEl) lblEl.value = '';
        if (txtEl) txtEl.value = '';
      }
    });
    $('rset-qp-reset-btn')?.addEventListener('click', () => {
      editingQuickPromptIdx = -1;
      void postRemoteSettingsPatch({ qpOp: { type: 'reset' } }, '已恢复默认快捷提示词');
      renderRemoteSettingsQuickPrompts(true);
    });

    $('rset-display-toggles')?.addEventListener('change', (e) => {
      const inp = e.target?.closest?.('[data-rset-disp-key]');
      if (!inp) return;
      const key = inp.getAttribute('data-rset-disp-key');
      const checked = Boolean(inp.checked);
      if (!key || key === 'showSidebar') return;
      const prefs = getLocalRemotePrefs();
      if (prefs.displayScope === 'sync') {
        const nextOv = { ...(prefs.displayOverrides || {}) };
        delete nextOv[key];
        saveLocalRemotePrefs({ displayOverrides: nextOv });
        if (key === 'showApiReferenceCost') {
          void postRemoteSettingsPatch({ uiPreferences: { showApiReferenceCost: checked } }, '已同步更新 API 参考费用显示');
        } else {
          void postRemoteSettingsPatch({ remoteDisplay: { [key]: checked } }, '已同步更新远程界面显示配置');
        }
      } else {
        saveLocalRemotePrefs({ displayOverrides: { ...(prefs.displayOverrides || {}), [key]: checked } });
        applyAllLocalRemotePrefs();
      }
    });
    $('rset-display-reset-btn')?.addEventListener('click', () => {
      saveLocalRemotePrefs({ displayOverrides: {} });
      applyAllLocalRemotePrefs();
      showToast('已恢复跟随电脑端默认显示配置');
    });
    $('rset-show-msg-rail')?.addEventListener('change', (e) => {
      saveLocalRemotePrefs({ showMsgRail: Boolean(e.target?.checked) });
      applyAllLocalRemotePrefs();
    });
    $('rset-left-dock')?.addEventListener('change', (e) => {
      const next = Boolean(e.target?.checked);
      leftDockPref = next;
      writeStoredDockPref(LEFT_DOCK_STORAGE_KEY, next);
      if (typeof syncSidebarDockLayout === 'function') syncSidebarDockLayout();
      syncRemoteSettingsModalUi();
    });
    $('rset-right-dock')?.addEventListener('change', (e) => {
      const next = Boolean(e.target?.checked);
      rightDockPref = next;
      writeStoredDockPref(RIGHT_DOCK_STORAGE_KEY, next);
      if (typeof syncSidebarDockLayout === 'function') syncSidebarDockLayout();
      syncRemoteSettingsModalUi();
    });

    $('rset-reset-proj-fold-btn')?.addEventListener('click', () => {
      try {
        localStorage.removeItem(COLLAPSED_PROJ_KEY);
        localStorage.removeItem(EXPANDED_PROJ_KEY);
      } catch {}
      if (typeof collapsedProjMap === 'object' && collapsedProjMap) {
        Object.keys(collapsedProjMap).forEach((k) => { delete collapsedProjMap[k]; });
      }
      if (typeof expandedProjMap === 'object' && expandedProjMap) {
        Object.keys(expandedProjMap).forEach((k) => { delete expandedProjMap[k]; });
      }
      if (latestSnap && typeof renderConversationList === 'function') {
        renderConversationList(latestSnap, { forceList: true, skipNotifications: true });
      }
      showToast('已重置手动折叠与展开记忆');
    });
    $('rset-collapse-empty-proj')?.addEventListener('change', (e) => {
      saveLocalRemotePrefs({ collapseEmptyProjects: Boolean(e.target?.checked) });
      applyAllLocalRemotePrefs();
    });
    $('rset-enable-quote-pop')?.addEventListener('change', (e) => {
      saveLocalRemotePrefs({ enableQuotePop: Boolean(e.target?.checked) });
      applyAllLocalRemotePrefs();
    });
    $('rset-sync-long-fold')?.addEventListener('change', (e) => {
      const checked = Boolean(e.target?.checked);
      if (typeof applyRemoteLongFoldPref === 'function') applyRemoteLongFoldPref({ ...(latestSnap || {}), longFold: checked });
      void postRemoteSettingsPatch({ uiPreferences: { longFold: checked } }, checked ? '已开启长消息折叠（双端同步）' : '已关闭长消息折叠（双端同步）');
    });
    $('rset-sync-transcript-search')?.addEventListener('change', (e) => {
      const checked = Boolean(e.target?.checked);
      void postRemoteSettingsPatch({ uiPreferences: { transcriptSearch: checked } }, checked ? '已开启侧边栏全文检索（双端同步）' : '已关闭侧边栏全文检索（双端同步）');
    });
    $('rset-sync-project-groups')?.addEventListener('change', (e) => {
      const checked = Boolean(e.target?.checked);
      if (latestSnap && typeof latestSnap === 'object') latestSnap.enableProjectGroups = checked;
      if (remoteSettingsServerData?.uiPreferences) remoteSettingsServerData.uiPreferences.enableProjectGroups = checked;
      if (typeof syncRemoteSidebarOrgFromSnap === 'function') syncRemoteSidebarOrgFromSnap(latestSnap || { enableProjectGroups: checked });
      if (checked && typeof hydrateRemoteProjectGroups === 'function') void hydrateRemoteProjectGroups();
      if (latestSnap && typeof renderConversationList === 'function') renderConversationList(latestSnap, { forceList: true, skipNotifications: true });
      void postRemoteSettingsPatch({ uiPreferences: { enableProjectGroups: checked } }, checked ? '已开启项目分组管理（双端同步）' : '已关闭项目分组管理（双端同步）');
    });
    $('rset-sync-conv-folders')?.addEventListener('change', (e) => {
      const checked = Boolean(e.target?.checked);
      if (latestSnap && typeof latestSnap === 'object') latestSnap.enableConversationFolders = checked;
      if (remoteSettingsServerData?.uiPreferences) remoteSettingsServerData.uiPreferences.enableConversationFolders = checked;
      if (typeof syncRemoteSidebarOrgFromSnap === 'function') syncRemoteSidebarOrgFromSnap(latestSnap || { enableConversationFolders: checked });
      if (checked && typeof hydrateRemoteConvFolders === 'function') void hydrateRemoteConvFolders();
      if (latestSnap && typeof renderConversationList === 'function') renderConversationList(latestSnap, { forceList: true, skipNotifications: true });
      void postRemoteSettingsPatch({ uiPreferences: { enableConversationFolders: checked } }, checked ? '已开启跨项目对话文件夹（双端同步）' : '已关闭跨项目对话文件夹（双端同步）');
    });
    $('rset-sync-auto-compact')?.addEventListener('change', (e) => {
      const checked = Boolean(e.target?.checked);
      void postRemoteSettingsPatch({ uiPreferences: { autoCompact: checked } }, checked ? '已开启 240K 自动压缩（双端同步）' : '已关闭 240K 自动压缩（双端同步）');
    });
    $('rset-sync-auto-accept')?.addEventListener('change', (e) => {
      const checked = Boolean(e.target?.checked);
      void postRemoteSettingsPatch({ uiPreferences: { autoAccept: checked } }, checked ? '已开启自动确认安全操作（高危与提问卡仍拦截）' : '已关闭自动确认安全操作');
    });
    $('remote-settings-modal')?.addEventListener('click', (e) => {
      const polBtn = e.target?.closest?.('[data-rset-new-chat-policy]');
      if (!polBtn) return;
      const nextPolicy = polBtn.getAttribute('data-rset-new-chat-policy') === 'inherit' ? 'inherit' : 'preset';
      if (latestSnap && typeof latestSnap === 'object') latestSnap.newChatModelPolicy = nextPolicy;
      if (remoteSettingsServerData?.uiPreferences) remoteSettingsServerData.uiPreferences.newChatModelPolicy = nextPolicy;
      syncRemoteSettingsModalUi();
      void postRemoteSettingsPatch(
        { uiPreferences: { newChatModelPolicy: nextPolicy } },
        nextPolicy === 'inherit' ? '新对话已设为：继承上个对话模型（双端同步）' : '新对话已设为：使用设定默认方案（双端同步）'
      );
    });
    $('rset-new-chat-default-model')?.addEventListener('change', (e) => {
      const key = String(e.target?.value || '').trim();
      const spec = key ? (rsetNewChatModelSpecMap.get(key) || null) : null;
      if (latestSnap && typeof latestSnap === 'object') latestSnap.newChatDefaultModel = spec;
      if (remoteSettingsServerData?.uiPreferences) remoteSettingsServerData.uiPreferences.newChatDefaultModel = spec;
      void postRemoteSettingsPatch(
        { uiPreferences: { newChatDefaultModel: spec } },
        spec ? ('默认模型已设为：' + (spec.label || spec.modelId) + '（双端同步）') : '已设为跟随客户端默认（双端同步）'
      );
    });
    $('rset-new-chat-model-use-current')?.addEventListener('click', () => {
      const curSpec = extractRemoteSnapModelSpec(latestSnap);
      if (!curSpec) {
        showToast('当前未处于已有对话，请先打开一个对话或直接从下拉框选择');
        return;
      }
      if (latestSnap && typeof latestSnap === 'object') {
        latestSnap.newChatModelPolicy = 'preset';
        latestSnap.newChatDefaultModel = curSpec;
      }
      if (remoteSettingsServerData?.uiPreferences) {
        remoteSettingsServerData.uiPreferences.newChatModelPolicy = 'preset';
        remoteSettingsServerData.uiPreferences.newChatDefaultModel = curSpec;
      }
      syncRemoteSettingsModalUi();
      void postRemoteSettingsPatch(
        { uiPreferences: { newChatModelPolicy: 'preset', newChatDefaultModel: curSpec } },
        '已将当前模型设为新对话默认（双端同步）'
      );
    });
    $('rset-waitq-toggle-btn')?.addEventListener('click', async () => {
      const wSum = (typeof getLatestWaitqSummary === 'function' ? getLatestWaitqSummary() : null) || latestSnap?.waitQueueSummary || remoteSettingsServerData?.waitQueueSummary || null;
      if (!wSum?.configured) return;
      const nextPaused = !Boolean(wSum.paused);
      if (typeof toggleWaitqPausedState === 'function') {
        await toggleWaitqPausedState(nextPaused);
      }
    });
    $('rset-waitq-open-btn')?.addEventListener('click', () => {
      closeRemoteSettingsModal();
      if (typeof openWaitqPanel === 'function') openWaitqPanel();
    });
    $('rset-open-push-btn')?.addEventListener('click', () => {
      closeRemoteSettingsModal();
      void openPushSettingsSheet();
    });
    $('rset-open-channel-btn')?.addEventListener('click', () => {
      closeRemoteSettingsModal();
      if (typeof openModeSwitcherSheet === 'function') openModeSwitcherSheet();
    });
    $('rset-clear-cache-btn')?.addEventListener('click', () => {
      const btn = $('rset-clear-cache-btn');
      if (!clearCacheConfirmArmed) {
        clearCacheConfirmArmed = true;
        if (btn) btn.textContent = '确认清理？';
        clearTimeout(clearCacheConfirmTimer);
        clearCacheConfirmTimer = setTimeout(() => {
          clearCacheConfirmArmed = false;
          if (btn) btn.textContent = '清理缓存';
        }, 4000);
        return;
      }
      clearCacheConfirmArmed = false;
      clearTimeout(clearCacheConfirmTimer);
      if (btn) btn.textContent = '清理缓存';
      try {
        localStorage.removeItem(REMOTE_LOCAL_PREFS_KEY);
        localStorage.removeItem(QUICK_DIRECT_MODE_KEY);
        localStorage.removeItem(COLLAPSED_PROJ_KEY);
        localStorage.removeItem(EXPANDED_PROJ_KEY);
        localStorage.removeItem(LEFT_DOCK_STORAGE_KEY);
        localStorage.removeItem(RIGHT_DOCK_STORAGE_KEY);
        const sessKeysToDel = [];
        for (let i = 0; i < (sessionStorage.length || 0); i++) {
          const k = typeof sessionStorage.key === 'function' ? sessionStorage.key(i) : null;
          if (k && (k.startsWith(DRAFT_SESSION_PREFIX) || k.startsWith(QUOTE_SESSION_PREFIX))) {
            sessKeysToDel.push(k);
          }
        }
        sessKeysToDel.forEach((k) => { sessionStorage.removeItem(k); });
        if (selectedConversationId) {
          sessionStorage.removeItem(DRAFT_SESSION_PREFIX + selectedConversationId);
          sessionStorage.removeItem(QUOTE_SESSION_PREFIX + getQuoteStoreKey(selectedConversationId));
        }
        sessionStorage.removeItem(DRAFT_SESSION_PREFIX + '__desktop__');
        sessionStorage.removeItem(QUOTE_SESSION_PREFIX + '__default__');
      } catch {}
      if (typeof draftTextByConv !== 'undefined' && typeof draftTextByConv.clear === 'function') draftTextByConv.clear();
      if (typeof draftRevByConv !== 'undefined' && typeof draftRevByConv.clear === 'function') draftRevByConv.clear();
      if (typeof ta !== 'undefined' && ta) {
        ta.value = '';
        if (typeof syncComposerTextareaHeight === 'function') syncComposerTextareaHeight();
        if (typeof syncSendButtonUI === 'function') syncSendButtonUI();
      }
      if (typeof quotesByConv !== 'undefined' && typeof quotesByConv.clear === 'function') quotesByConv.clear();
      if (typeof quoteRevByConv !== 'undefined' && typeof quoteRevByConv.clear === 'function') quoteRevByConv.clear();
      if (typeof activeQuoteText !== 'undefined') activeQuoteText = '';
      if (typeof renderQuoteBar === 'function') renderQuoteBar();
      if (typeof hideQuotePop === 'function') hideQuotePop();
      if (typeof collapsedProjMap === 'object' && collapsedProjMap) {
        Object.keys(collapsedProjMap).forEach((k) => { delete collapsedProjMap[k]; });
      }
      if (typeof expandedProjMap === 'object' && expandedProjMap) {
        Object.keys(expandedProjMap).forEach((k) => { delete expandedProjMap[k]; });
      }
      if (typeof leftDockPref !== 'undefined') leftDockPref = null;
      if (typeof rightDockPref !== 'undefined') rightDockPref = null;
      if (typeof syncSidebarDockLayout === 'function') syncSidebarDockLayout();
      if (typeof syncDockToggleButtonsUi === 'function') syncDockToggleButtonsUi();
      editingQuickPromptIdx = -1;
      localRemotePrefs = sanitizeLocalRemotePrefs(null);
      quickDirectMode = true;
      applyAllLocalRemotePrefs();
      showToast('已清理本机草稿与偏好缓存（配对凭证已保留）');
    });

    // 拍照/传图压缩并注入桌面端输入框
    let uploadedNames = [];
    function compressAndReadImage(file) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onerror = () => reject(new Error('读取图片失败'));
        reader.onload = () => {
          const dataUrl = String(reader.result || '');
          const lowType = String(file.type || '').toLowerCase();
          if (file.size <= 350 * 1024 && ['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'image/gif'].includes(lowType)) {
            resolve({ name: file.name || 'image.jpg', mimeType: file.type, base64: dataUrl });
            return;
          }
          const img = new Image();
          img.onerror = () => resolve({ name: file.name || 'image.jpg', mimeType: file.type || 'image/jpeg', base64: dataUrl });
          img.onload = () => {
            const maxDim = 1920;
            let w = img.naturalWidth || img.width;
            let h = img.naturalHeight || img.height;
            if (w > maxDim || h > maxDim) {
              const scale = maxDim / Math.max(w, h);
              w = Math.round(w * scale);
              h = Math.round(h * scale);
            }
            const canvas = document.createElement('canvas');
            canvas.width = w;
            canvas.height = h;
            canvas.getContext('2d').drawImage(img, 0, 0, w, h);
            const outUrl = canvas.toDataURL('image/jpeg', 0.85);
            const baseName = (file.name || 'mobile').replace(/\.[^.]+$/, '') + '.jpg';
            resolve({ name: baseName, mimeType: 'image/jpeg', base64: outUrl });
          };
          img.src = dataUrl;
        };
        reader.readAsDataURL(file);
      });
    }

    let uploadedAttachments = [];
    const attachmentsByConv = new Map();
    const attachEpochByConv = new Map();
    let activeUploadChain = Promise.resolve();
    const getConvAttachKey = (cid) => {
      const curSid = typeof selectedConversationId !== 'undefined' ? selectedConversationId : '';
      return String(cid || curSid || '__default__').trim() || '__default__';
    };
    const getConvAttachEpoch = (cid) => attachEpochByConv.get(getConvAttachKey(cid)) || 0;
    const bumpConvAttachEpoch = (cid) => {
      const k = getConvAttachKey(cid);
      const next = (attachEpochByConv.get(k) || 0) + 1;
      attachEpochByConv.set(k, next);
      return next;
    };
    const clearConvAttachmentsUi = (cid) => {
      const k = getConvAttachKey(cid);
      bumpConvAttachEpoch(k);
      attachmentsByConv.delete(k);
      if (typeof selectedConversationId === 'undefined' || k === getConvAttachKey(selectedConversationId)) {
        uploadedNames = [];
        uploadedAttachments = [];
        if (typeof renderAttachHintStrip === 'function') renderAttachHintStrip();
        if (typeof syncSendButtonUI === 'function') syncSendButtonUI();
      }
    };
    const quotesByConv = new Map();
    let activeQuoteText = '';
    let pendingSelectionQuoteText = '';
    let quotePopTimer = null;
    let quotePopPressGuardUntil = 0;
