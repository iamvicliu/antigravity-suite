'use strict';

function createBtwDomain({ catalog, workspaceFs, trajectoryHistory }) {
  const {
    normalizeTrajectoryStatus,
    statusToLabel,
    parseIsoTimestampMs,
    isSideQuestionTrajectory,
    isInternalHiddenTrajectory,
    defaultCatalogStore
  } = catalog;
  const {
    validateRemoteConversationId,
    resolveRpcAuthErrorStatus,
    isRpcMethodFallbackableError,
    invokeConversationLsRpc
  } = workspaceFs;
  const {
    extractInteractionsFromTrajectorySteps,
    extractMessagesFromTrajectorySteps,
    ensureMessagesHtmlRendered
  } = trajectoryHistory;

// ==================== BTW / Side Question 副问题模式 ====================

function sliceSideQuestionOwnSteps(allSteps, sideQuestionId, baseOffset = 0) {
  const list = Array.isArray(allSteps) ? allSteps : [];
  const sqId = String(sideQuestionId || '').trim();
  const base = Math.max(0, Number(baseOffset) || 0);
  if (!sqId || !list.length) {
    return { steps: [], startOffset: base, sliced: false };
  }
  let firstOwnIdx = -1;
  for (let i = 0; i < list.length; i += 1) {
    const srcCid = String(list[i]?.metadata?.sourceTrajectoryStepInfo?.cascadeId || '').trim();
    if (srcCid === sqId) {
      firstOwnIdx = i;
      break;
    }
  }
  if (firstOwnIdx < 0) {
    return { steps: [], startOffset: base, sliced: false };
  }
  const ownSteps = [];
  for (let i = firstOwnIdx; i < list.length; i += 1) {
    const st = list[i];
    if (!st || typeof st !== 'object') continue;
    const srcCid = String(st?.metadata?.sourceTrajectoryStepInfo?.cascadeId || '').trim();
    if (srcCid && srcCid !== sqId) continue;
    ownSteps.push(st);
  }
  return { steps: ownSteps, startOffset: base + firstOwnIdx, sliced: true };
}

function deriveSideQuestionFallbackTitle(steps) {
  const list = Array.isArray(steps) ? steps : [];
  for (const st of list) {
    if (!st || typeof st !== 'object') continue;
    const ui = st.userInput;
    if (!ui || typeof ui !== 'object') continue;
    const raw = String(
      ui.userResponse ||
      ui.text ||
      (Array.isArray(ui.items) ? ui.items.map((it) => String(it?.text || '')).join(' ') : '') ||
      ''
    ).replace(/[\r\n\0]+/g, ' ').trim();
    if (raw) return raw.slice(0, 48);
  }
  return '副问题';
}

function resolveSideQuestionErrorStatus(outcome) {
  const auth = resolveRpcAuthErrorStatus(outcome);
  if (auth) return auth;
  if (outcome?.kind === 'unavailable') return 503;
  if (outcome?.kind === 'timeout') return 504;
  return /not[_\s]?found|does\s+not\s+exist/i.test(String(outcome?.error || '')) ? 404 : 502;
}

async function listSideQuestionsForParent(parentId, options = {}) {
  const pid = validateRemoteConversationId(parentId);
  const catStore = options.catalogStore || defaultCatalogStore;
  const catOpts = options.catalogOptions || options;
  let items = typeof catStore?.getSideQuestionsForParent === 'function'
    ? catStore.getSideQuestionsForParent(pid, catOpts)
    : [];
  const trajRes = await invokeConversationLsRpc('GetAllCascadeTrajectories', {}, options, 3000);
  const sums = trajRes?.ok ? trajRes.result?.trajectorySummaries : null;
  const parentTraj = (sums && typeof sums === 'object') ? sums[pid] : null;
  if (sums && typeof sums === 'object') {
    const annIds = Array.isArray(parentTraj?.annotations?.sideQuestionCascadeIds)
      ? parentTraj.annotations.sideQuestionCascadeIds.map((x) => String(x || '').trim()).filter(Boolean)
      : [];
    const annTitles = (parentTraj?.annotations?.sideQuestionTitles && typeof parentTraj.annotations.sideQuestionTitles === 'object')
      ? parentTraj.annotations.sideQuestionTitles
      : {};
    const prevById = new Map(items.map((x) => [x.id, x]));
    const liveIds = new Set(annIds);
    for (const sqId of Object.keys(annTitles)) {
      if (sqId) liveIds.add(sqId);
    }
    const nowMs = Date.now();
    for (const prev of items) {
      if (prev?.id && !liveIds.has(prev.id) && !sums[prev.id] && (nowMs - (Number(prev.createdAt || prev.updatedAt) || 0)) < 15000) {
        liveIds.add(prev.id);
      }
    }
    const merged = [];
    for (const sqId of liveIds) {
      const sum = sums[sqId];
      if (sum?.annotations?.archived === true) continue;
      const prev = prevById.get(sqId);
      if (!sum && !prev) continue;
      const st = sum
        ? normalizeTrajectoryStatus(sum.status, sum.latestExecutorTerminationReason, { fallbackStatus: prev?.status })
        : (prev?.status || 'idle');
      merged.push({
        id: sqId,
        parentId: pid,
        title: String(annTitles[sqId] || prev?.title || '').trim() || '副问题',
        status: st,
        statusLabel: statusToLabel(st),
        updatedAt: Math.max(parseIsoTimestampMs(sum?.lastModifiedTime), Number(prev?.updatedAt) || 0),
        lastViewedAt: Number(prev?.lastViewedAt) || 0,
        unread: (st === 'idle' || st === 'error') ? Boolean(prev?.unread) : false,
        stepCount: Math.max(0, Number(sum?.stepCount ?? prev?.stepCount ?? 0) || 0)
      });
    }
    items = merged;
  }
  return {
    ok: true,
    parentId: pid,
    sideQuestions: items.map((x) => ({ ...x, title: x.title || '副问题' }))
  };
}

async function assertSideQuestionOwnership(sqId, rawExpectedParentId, options = {}) {
  const expectedParentId = String(rawExpectedParentId || '').trim();
  const catStore = options.catalogStore || defaultCatalogStore;
  const catOpts = options.catalogOptions || options;
  const catSnap = typeof catStore?.getCatalogSnapshotForDir === 'function'
    ? catStore.getCatalogSnapshotForDir(catOpts)
    : null;
  const isKnownSq = Boolean(catSnap?.sideQuestionIds?.has(sqId));
  const knownParent = String(catSnap?.sideQuestionParents?.get(sqId) || '').trim();
  if (expectedParentId && knownParent && knownParent !== expectedParentId) {
    throw Object.assign(new Error('副问题与指定父对话不匹配'), { status: 403 });
  }
  const trajRes = await invokeConversationLsRpc('GetAllCascadeTrajectories', {}, options, 2500);
  const sums = trajRes?.ok && trajRes.result?.trajectorySummaries && typeof trajRes.result.trajectorySummaries === 'object'
    ? trajRes.result.trajectorySummaries
    : null;
  if (!sums) {
    throw Object.assign(new Error(trajRes?.error || '无法校验副问题归属，请稍后重试'), {
      status: resolveSideQuestionErrorStatus(trajRes)
    });
  }
  const sqSum = sums[sqId];
  if (sqSum && !isSideQuestionTrajectory(sqSum, null)) {
    throw Object.assign(new Error('目标对话不是副问题，禁止通过副问题接口操作主对话'), { status: 400 });
  }
  if (!sqSum && !isKnownSq) {
    throw Object.assign(new Error('未找到目标副问题对话'), { status: 404 });
  }
  const doesParentOwnSq = (parentSum) => {
    if (!parentSum || isInternalHiddenTrajectory(parentSum)) return false;
    const annIds = Array.isArray(parentSum.annotations?.sideQuestionCascadeIds) ? parentSum.annotations.sideQuestionCascadeIds : [];
    const annTitles = parentSum.annotations?.sideQuestionTitles || {};
    return annIds.includes(sqId) || Object.prototype.hasOwnProperty.call(annTitles, sqId);
  };
  if (expectedParentId) {
    const parentSum = sums[expectedParentId];
    if (!parentSum || isInternalHiddenTrajectory(parentSum)) {
      throw Object.assign(new Error('未找到指定的父对话'), { status: 404 });
    }
    if (!doesParentOwnSq(parentSum)) {
      throw Object.assign(new Error('副问题与指定父对话不匹配'), { status: 403 });
    }
    return expectedParentId;
  }
  for (const [cid, sum] of Object.entries(sums)) {
    if (cid !== sqId && doesParentOwnSq(sum)) {
      return cid;
    }
  }
  if (knownParent) {
    const knownSum = sums[knownParent];
    if (!knownSum || isInternalHiddenTrajectory(knownSum)) {
      throw Object.assign(new Error('未找到指定的父对话'), { status: 404 });
    }
    throw Object.assign(new Error('副问题与父对话归属关联已失效'), { status: 403 });
  }
  if (!sqSum) {
    throw Object.assign(new Error('未找到目标副问题对话'), { status: 404 });
  }
  throw Object.assign(new Error('未找到有效的副问题归属父对话'), { status: 403 });
}

async function fetchSideQuestionDetail(sideQuestionId, options = {}) {
  const sqId = validateRemoteConversationId(sideQuestionId);
  const verifiedParentId = await assertSideQuestionOwnership(sqId, options.parentId, options);
  const outcome = await invokeConversationLsRpc(
    'GetCascadeTrajectory',
    { cascadeId: sqId, trajectoryVerbosity: 3 },
    options,
    4500
  );
  if (!outcome.ok) {
    throw Object.assign(new Error(outcome.error || '读取副问题对话失败'), { status: resolveSideQuestionErrorStatus(outcome) });
  }
  const traj = outcome.result?.trajectory;
  if (!traj || typeof traj !== 'object') {
    throw Object.assign(new Error('未找到该副问题对话'), { status: 404 });
  }
  const firstSteps = Array.isArray(traj.steps) ? traj.steps : [];
  const totalSteps = Math.max(firstSteps.length, Number(outcome.result?.numTotalSteps || traj.numTotalSteps || 0));
  let slicedRes;
  if (totalSteps <= firstSteps.length) {
    slicedRes = sliceSideQuestionOwnSteps(firstSteps, sqId, 0);
  } else {
    const chunkSize = 120;
    const chunks = [];
    let cursorEnd = totalSteps;
    let windowStart = totalSteps;
    for (let page = 0; page < 10 && cursorEnd > 0; page += 1) {
      const stepOffset = Math.max(0, cursorEnd - chunkSize);
      const stepRes = await invokeConversationLsRpc(
        'GetCascadeTrajectorySteps',
        { cascadeId: sqId, stepOffset, trajectoryVerbosity: 3 },
        options,
        3500
      );
      if (!stepRes.ok) break;
      const chunk = Array.isArray(stepRes.result?.steps) ? stepRes.result.steps : [];
      if (!chunk.length) break;
      chunks.unshift(chunk);
      windowStart = stepOffset;
      cursorEnd = stepOffset;
      const firstSrc = String(chunk[0]?.metadata?.sourceTrajectoryStepInfo?.cascadeId || '').trim();
      if (firstSrc && firstSrc !== sqId) break;
    }
    const combined = [].concat(...chunks);
    slicedRes = combined.length
      ? sliceSideQuestionOwnSteps(combined, sqId, windowStart)
      : sliceSideQuestionOwnSteps(firstSteps, sqId, 0);
  }

  const rawMsgs = extractMessagesFromTrajectorySteps(slicedRes.steps);
  const messages = ensureMessagesHtmlRendered(rawMsgs, rawMsgs);
  const trajId = String(traj.trajectoryId || outcome.result?.trajectoryId || '').trim();
  const trajInteractions = extractInteractionsFromTrajectorySteps(slicedRes.steps, {
    cascadeId: sqId,
    trajectoryId: trajId,
    stepOffset: slicedRes.startOffset
  });
  const catStore = options.catalogStore || defaultCatalogStore;
  const catOpts = options.catalogOptions || options;
  const catSnap = typeof catStore?.getCatalogSnapshotForDir === 'function'
    ? catStore.getCatalogSnapshotForDir(catOpts)
    : null;
  const parentId = String(options.parentId || verifiedParentId || catSnap?.sideQuestionParents?.get(sqId) || '').trim();
  const catEntry = (parentId && typeof catStore?.getSideQuestionsForParent === 'function')
    ? catStore.getSideQuestionsForParent(parentId, catOpts).find((x) => x.id === sqId)
    : null;
  const hasRunningOwnStep = slicedRes.steps.some((st) => /RUNNING|PENDING|GENERATING/i.test(String(st?.status || '')));
  const status = normalizeTrajectoryStatus(traj.status, traj.latestExecutorTerminationReason, {
    stepWaiting: trajInteractions.hasWaitingStep,
    fallbackStatus: (catEntry?.status && catEntry.status !== 'unknown') ? catEntry.status : (hasRunningOwnStep ? 'running' : 'idle')
  });
  const busy = Boolean(status === 'running' && !trajInteractions.hasWaitingStep);
  const title = String(options.knownTitle || catEntry?.title || deriveSideQuestionFallbackTitle(slicedRes.steps)).trim();
  if ((status === 'idle' || status === 'error') && options.markViewed !== false) {
    catStore.markSideQuestionRead?.(sqId, { ...catOpts, parentId, viewedAt: Date.now() });
  }

  return {
    ok: true,
    id: sqId,
    parentId,
    title,
    status,
    statusLabel: statusToLabel(status) || (status === 'idle' ? '空闲' : ''),
    busy,
    unread: false,
    messages,
    pendingApprovals: trajInteractions.pendingApprovals,
    pendingPrompts: trajInteractions.pendingPrompts,
    stepCount: totalSteps,
    updatedAt: Date.now()
  };
}

const parentSideQuestionAnnotationLocks = new Map();

async function withParentSideQuestionAnnotationLock(parentId, task) {
  const key = String(parentId || '').trim();
  if (!key) return task();
  const prev = parentSideQuestionAnnotationLocks.get(key) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => { release = resolve; });
  const tail = prev.then(() => current);
  parentSideQuestionAnnotationLocks.set(key, tail);
  await prev;
  try {
    return await task();
  } finally {
    release();
    if (parentSideQuestionAnnotationLocks.get(key) === tail) {
      parentSideQuestionAnnotationLocks.delete(key);
    }
  }
}

async function updateParentSideQuestionAnnotations(parentId, sideQuestionId, mode, title, options = {}) {
  return withParentSideQuestionAnnotationLock(parentId, async () => {
    const trajRes = await invokeConversationLsRpc('GetAllCascadeTrajectories', {}, options, 2500);
    const sums = trajRes?.ok && trajRes.result?.trajectorySummaries && typeof trajRes.result.trajectorySummaries === 'object'
      ? trajRes.result.trajectorySummaries
      : null;
    if (!sums) {
      return { ok: false, res: trajRes, error: trajRes?.error || '读取父会话注释失败' };
    }
    const parentTraj = sums[parentId];
    if (!parentTraj || isInternalHiddenTrajectory(parentTraj)) {
      const notFoundRes = { ok: false, status: 404, error: '未找到指定的父对话' };
      return { ok: false, res: notFoundRes, error: notFoundRes.error };
    }
    const prevIds = Array.isArray(parentTraj.annotations?.sideQuestionCascadeIds)
      ? parentTraj.annotations.sideQuestionCascadeIds.map((x) => String(x || '').trim()).filter(Boolean)
      : [];
    const prevTitles = (parentTraj.annotations?.sideQuestionTitles && typeof parentTraj.annotations.sideQuestionTitles === 'object')
      ? { ...parentTraj.annotations.sideQuestionTitles }
      : {};

    let nextIds = prevIds.slice();
    const nextTitles = { ...prevTitles };
    if (mode === 'add') {
      if (!nextIds.includes(sideQuestionId)) nextIds.push(sideQuestionId);
      if (title) nextTitles[sideQuestionId] = title;
    } else if (mode === 'remove') {
      nextIds = nextIds.filter((id) => id !== sideQuestionId);
      delete nextTitles[sideQuestionId];
    }

    const annotations = { sideQuestionCascadeIds: nextIds, sideQuestionTitles: nextTitles };
    let res = await invokeConversationLsRpc(
      'UpdateConversationAnnotations',
      { cascadeId: parentId, annotations, mergeAnnotations: true },
      options,
      3500
    );
    if (!res.ok && isRpcMethodFallbackableError(res)) {
      res = await invokeConversationLsRpc(
        'product.v1.ConversationService/UpdateConversation',
        { conversationId: parentId, annotations },
        options,
        3500
      );
    }
    return { ok: Boolean(res.ok), nextIds, nextTitles, res, error: res.ok ? '' : (res.error || '更新父会话副问题注释失败') };
  });
}

async function createSideQuestion(payload = {}, options = {}) {
  const parentId = validateRemoteConversationId(payload?.parentId || payload?.parentConversationId);
  if (parentId === '__new__' || parentId === 'new') {
    throw Object.assign(new Error('请先创建并进入具体对话后再发起副问题'), { status: 400 });
  }
  const text = String(payload?.text || payload?.question || '').trim();
  if (!text) {
    throw Object.assign(new Error('请输入副问题内容'), { status: 400 });
  }
  if (text.length > 20000) {
    throw Object.assign(new Error('副问题内容过长（最多 20000 字符）'), { status: 400 });
  }
  const sideQuestionId = String(typeof options.generateId === 'function' ? options.generateId() : crypto.randomUUID()).trim();
  const title = String(payload?.title || text).replace(/[\r\n\0]+/g, ' ').trim().slice(0, 48) || '副问题';

  const startOutcome = await invokeConversationLsRpc(
    'StartCascade',
    {
      cascadeId: sideQuestionId,
      trajectoryType: 'CORTEX_TRAJECTORY_TYPE_SIDE_QUESTION',
      source: 'CORTEX_TRAJECTORY_SOURCE_CASCADE_CLIENT',
      baseTrajectoryIdentifier: { cascadeId: parentId }
    },
    options,
    5000
  );
  if (!startOutcome.ok) {
    throw Object.assign(new Error(startOutcome.error || '创建副问题会话失败，请重试'), { status: resolveSideQuestionErrorStatus(startOutcome) });
  }

  const annResult = await updateParentSideQuestionAnnotations(parentId, sideQuestionId, 'add', title, options);
  if (!annResult.ok) {
    const delRes = await invokeConversationLsRpc('DeleteCascadeTrajectory', { cascadeId: sideQuestionId }, options, 3500)
      .catch((err) => ({ ok: false, error: err?.message }));
    const msg = (annResult.error || '写入父会话副问题注释失败，请重试') + (delRes?.ok ? '' : '（且清理临时副问题轨迹失败）');
    throw Object.assign(new Error(msg), {
      status: Number(annResult.res?.status) || resolveSideQuestionErrorStatus(annResult.res),
      annotationWriteFailed: true,
      rollbackDeleteFailed: !delRes?.ok
    });
  }

  const cascadeConfig = options.cascadeConfig || options.historyManager?.getCachedUserConfig?.(parentId) || null;
  const sendOutcome = await invokeConversationLsRpc(
    'SendUserCascadeMessage',
    {
      cascadeId: sideQuestionId,
      items: [{ text }],
      ...(cascadeConfig ? { cascadeConfig } : {})
    },
    options,
    5000
  );
  if (!sendOutcome.ok) {
    const rbAnn = await updateParentSideQuestionAnnotations(parentId, sideQuestionId, 'remove', '', options)
      .catch((err) => ({ ok: false, error: err?.message }));
    const rbDel = await invokeConversationLsRpc('DeleteCascadeTrajectory', { cascadeId: sideQuestionId }, options, 3500)
      .catch((err) => ({ ok: false, error: err?.message }));
    const suffix = (!rbAnn?.ok ? '（同步主对话记录失败）' : '') + (!rbDel?.ok ? '（清理临时副问题记录失败）' : '');
    throw Object.assign(new Error((sendOutcome.error || '发送副问题消息失败，请重试') + suffix), {
      status: resolveSideQuestionErrorStatus(sendOutcome),
      rollbackAnnotationFailed: !rbAnn?.ok,
      rollbackDeleteFailed: !rbDel?.ok
    });
  }

  const catStore = options.catalogStore || defaultCatalogStore;
  catStore.upsertSideQuestion?.(parentId, {
    id: sideQuestionId,
    title,
    status: 'running',
    createdAt: Date.now(),
    updatedAt: Date.now()
  }, options.catalogOptions || options);

  return {
    ok: true,
    id: sideQuestionId,
    parentId,
    title,
    status: 'running',
    statusLabel: statusToLabel('running')
  };
}

async function sendSideQuestionMessage(sideQuestionId, payload = {}, options = {}) {
  const sqId = validateRemoteConversationId(sideQuestionId);
  const text = String(payload?.text || '').trim();
  if (!text) {
    throw Object.assign(new Error('请输入副问题消息内容'), { status: 400 });
  }
  if (text.length > 20000) {
    throw Object.assign(new Error('副问题消息过长（最多 20000 字符）'), { status: 400 });
  }
  const catStore = options.catalogStore || defaultCatalogStore;
  const catOpts = options.catalogOptions || options;
  const parentId = await assertSideQuestionOwnership(sqId, payload?.parentId, options);
  const cascadeConfig = options.cascadeConfig || (parentId ? options.historyManager?.getCachedUserConfig?.(parentId) : null) || null;
  const outcome = await invokeConversationLsRpc(
    'SendUserCascadeMessage',
    {
      cascadeId: sqId,
      items: [{ text }],
      ...(cascadeConfig ? { cascadeConfig } : {})
    },
    options,
    5000
  );
  if (!outcome.ok) {
    throw Object.assign(new Error(outcome.error || '发送副问题消息失败，请重试'), { status: resolveSideQuestionErrorStatus(outcome) });
  }
  if (parentId) {
    const prevEntry = catStore.getSideQuestionsForParent?.(parentId, catOpts)?.find((x) => x.id === sqId);
    catStore.upsertSideQuestion?.(parentId, {
      id: sqId,
      title: prevEntry?.title || text.replace(/[\r\n\0]+/g, ' ').trim().slice(0, 48),
      status: 'running',
      updatedAt: Date.now()
    }, catOpts);
  }
  return {
    ok: true,
    id: sqId,
    parentId,
    status: 'running',
    statusLabel: statusToLabel('running')
  };
}

async function resumeRemoteConversation(conversationId, text, options = {}) {
  const cid = validateRemoteConversationId(conversationId);
  const msg = String(text || '').trim();
  if (!msg) {
    throw Object.assign(new Error('续跑消息内容不能为空'), { status: 400 });
  }
  if (msg.length > 20000) {
    throw Object.assign(new Error('续跑消息过长（最多 20000 字符）'), { status: 400 });
  }
  const cascadeConfig = options.cascadeConfig || options.historyManager?.getCachedUserConfig?.(cid) || null;
  const outcome = await invokeConversationLsRpc(
    'SendUserCascadeMessage',
    {
      cascadeId: cid,
      items: [{ text: msg }],
      ...(cascadeConfig ? { cascadeConfig } : {})
    },
    options,
    8000
  );
  if (!outcome.ok) {
    throw Object.assign(new Error(outcome.error || '发送续跑消息失败，请重试'), {
      status: resolveSideQuestionErrorStatus(outcome)
    });
  }
  return {
    ok: true,
    conversationId: cid
  };
}

async function stopSideQuestion(sideQuestionId, options = {}) {
  const sqId = validateRemoteConversationId(sideQuestionId);
  await assertSideQuestionOwnership(sqId, options.parentId, options);
  const outcome = await invokeConversationLsRpc('CancelCascadeInvocation', { cascadeId: sqId }, options, 4000);
  if (!outcome.ok) {
    throw Object.assign(new Error(outcome.error || '停止副问题生成失败'), { status: resolveSideQuestionErrorStatus(outcome) });
  }
  return { ok: true, id: sqId, stopped: true };
}

async function deleteSideQuestion(sideQuestionId, payload = {}, options = {}) {
  const sqId = validateRemoteConversationId(sideQuestionId);
  if (payload?.confirm !== true) {
    throw Object.assign(new Error('删除副问题必须经过确认（confirm: true）'), { status: 400 });
  }
  const verifiedParentId = await assertSideQuestionOwnership(sqId, payload?.parentId, options);
  const delOutcome = await invokeConversationLsRpc('DeleteCascadeTrajectory', { cascadeId: sqId }, options, 5000);
  if (!delOutcome.ok) {
    throw Object.assign(new Error(delOutcome.error || '删除副问题失败，请重试'), { status: resolveSideQuestionErrorStatus(delOutcome) });
  }
  const catStore = options.catalogStore || defaultCatalogStore;
  const catOpts = options.catalogOptions || options;
  const rmRes = catStore.removeSideQuestion?.(sqId, { ...catOpts, parentId: verifiedParentId || payload?.parentId }) || { parentId: '' };
  const parentId = String(verifiedParentId || payload?.parentId || rmRes.parentId || '').trim();
  if (parentId) {
    const annClean = await updateParentSideQuestionAnnotations(parentId, sqId, 'remove', '', options)
      .catch((err) => ({ ok: false, error: err?.message }));
    if (!annClean?.ok) {
      const msg = annClean?.error
        ? ('副问题轨迹已删除，但清理父会话注释失败：' + annClean.error)
        : '副问题轨迹已删除，但清理父会话注释失败，请刷新重试';
      throw Object.assign(new Error(msg), {
        status: 502,
        partialSuccess: true,
        deleted: true,
        annotationCleanupFailed: true,
        id: sqId,
        parentId
      });
    }
  }
  return {
    ok: true,
    id: sqId,
    parentId,
    deleted: true
  };
}


  return {
    sliceSideQuestionOwnSteps,
    listSideQuestionsForParent,
    fetchSideQuestionDetail,
    createSideQuestion,
    sendSideQuestionMessage,
    resumeRemoteConversation,
    stopSideQuestion,
    deleteSideQuestion
  };
}

module.exports = { createBtwDomain };
