    function shouldUseDrilldownDrawer(snap) {
      return Boolean(
        (!Array.isArray(snap?.projects) || !snap.projects.length) &&
        Array.isArray(snap?.projectGroups) &&
        snap.projectGroups.length > 0
      );
    }

    const CONV_VIEW_KEY = 'ag_remote_conv_view_v1';
    const COLLAPSED_PROJ_KEY = 'ag_remote_collapsed_projects_v1';
    const EXPANDED_PROJ_KEY = 'ag_remote_expanded_projects_v1';
    const PROJ_AUTO_COLLAPSE_INACTIVE_MS = 48 * 60 * 60 * 1000;
    let convViewMode = (() => {
      try {
        const v = localStorage.getItem(CONV_VIEW_KEY);
        if (v === 'recent' || v === 'folders') return v;
        return 'projects';
      } catch {
        return 'projects';
      }
    })();
    let remoteEnableProjectGroups = false;
    let remoteEnableConversationFolders = false;
    let remoteProjectGroupsData = { version: 1, updatedAt: 0, sectionCollapsed: false, groups: [] };
    let remoteConvFoldersData = { version: 1, updatedAt: 0, sectionCollapsed: false, sortMode: 'manual', folders: [], titleCache: {} };
    let remoteProjectGroupsHydrated = false;
    let remoteConvFoldersHydrated = false;
    let remoteProjectGroupsMutatedAt = 0;
    let remoteConvFoldersMutatedAt = 0;

    function normalizeClientProjectGroups(raw) {
      const src = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
      const rawGroups = Array.isArray(src.groups) ? src.groups : [];
      const groups = [];
      const seenIds = new Set();
      const assignedPids = new Set();
      for (const item of rawGroups) {
        if (groups.length >= 100) break;
        if (!item || typeof item !== 'object') continue;
        const name = String(item.name || '').trim().slice(0, 40);
        if (!name) continue;
        let id = String(item.id || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
        if (!id || seenIds.has(id)) id = 'grp_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
        seenIds.add(id);
        const pids = [];
        for (const pv of (Array.isArray(item.projectIds) ? item.projectIds : [])) {
          const pid = String(pv || '').trim().slice(0, 160);
          if (!pid || pid === 'ungrouped' || assignedPids.has(pid)) continue;
          assignedPids.add(pid);
          pids.push(pid);
        }
        groups.push({ id, name, collapsed: Boolean(item.collapsed), projectIds: pids });
      }
      return {
        version: 1,
        updatedAt: Number(src.updatedAt) > 0 ? Number(src.updatedAt) : 0,
        sectionCollapsed: Boolean(src.sectionCollapsed),
        groups
      };
    }

    function normalizeClientConvFolders(raw) {
      const src = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
      const rawFolders = Array.isArray(src.folders) ? src.folders : [];
      const folders = [];
      const seenIds = new Set();
      for (const item of rawFolders) {
        if (folders.length >= 100) break;
        if (!item || typeof item !== 'object') continue;
        const name = String(item.name || '').trim().slice(0, 40);
        if (!name) continue;
        let id = String(item.id || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
        if (!id || seenIds.has(id)) id = 'fld_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
        seenIds.add(id);
        const cids = [];
        const seenC = new Set();
        for (const cv of (Array.isArray(item.conversationIds) ? item.conversationIds : [])) {
          const cid = String(cv || '').trim().slice(0, 128);
          if (!cid || seenC.has(cid)) continue;
          seenC.add(cid);
          cids.push(cid);
        }
        folders.push({ id, name, collapsed: Boolean(item.collapsed), conversationIds: cids });
      }
      const rawTitles = (src.titleCache && typeof src.titleCache === 'object' && !Array.isArray(src.titleCache)) ? src.titleCache : {};
      const titleCache = {};
      for (const [k, v] of Object.entries(rawTitles)) {
        const cid = String(k || '').trim().slice(0, 128);
        if (cid && typeof v === 'string' && v.trim()) titleCache[cid] = v.trim().slice(0, 160);
      }
      return {
        version: 1,
        updatedAt: Number(src.updatedAt) > 0 ? Number(src.updatedAt) : 0,
        sectionCollapsed: Boolean(src.sectionCollapsed),
        sortMode: src.sortMode === 'recent' ? 'recent' : 'manual',
        folders,
        titleCache
      };
    }

    function syncRemoteSidebarOrgFromSnap(snap) {
      if (!snap || typeof snap !== 'object') return;
      if (typeof snap.enableProjectGroups === 'boolean') {
        remoteEnableProjectGroups = snap.enableProjectGroups;
      }
      if (typeof snap.enableConversationFolders === 'boolean') {
        remoteEnableConversationFolders = snap.enableConversationFolders;
      }
      if (snap.projectGroupsData && typeof snap.projectGroupsData === 'object') {
        const incoming = normalizeClientProjectGroups(snap.projectGroupsData);
        if (!remoteProjectGroupsHydrated || incoming.updatedAt >= remoteProjectGroupsMutatedAt) {
          remoteProjectGroupsData = incoming;
          remoteProjectGroupsHydrated = true;
        }
      }
      if (snap.conversationFoldersData && typeof snap.conversationFoldersData === 'object') {
        const incoming = normalizeClientConvFolders(snap.conversationFoldersData);
        if (!remoteConvFoldersHydrated || incoming.updatedAt >= remoteConvFoldersMutatedAt) {
          remoteConvFoldersData = incoming;
          remoteConvFoldersHydrated = true;
        }
      }
      if (!remoteEnableConversationFolders && convViewMode === 'folders') {
        convViewMode = 'projects';
        saveConvUiPrefs();
      }
      const newGroupBtn = $('btn-new-proj-group');
      if (newGroupBtn) newGroupBtn.hidden = !remoteEnableProjectGroups;
      const folderTabBtn = $('tab-conv-folders');
      if (folderTabBtn) folderTabBtn.hidden = !remoteEnableConversationFolders;
      const tabsEl = $('conv-view-tabs');
      if (tabsEl) tabsEl.classList.toggle('has-folders-tab', Boolean(remoteEnableConversationFolders));
      const folderCntEl = $('tab-folder-count');
      if (folderCntEl) {
        const n = remoteConvFoldersData.folders.length;
        folderCntEl.textContent = n ? ('(' + n + ')') : '';
      }
      syncConvTabsUi();
    }

    async function hydrateRemoteProjectGroups() {
      try {
        const res = await fetchWithTimeout((apiBase || '') + '/api/project-groups', { headers: authHeaders(), cache: 'no-store' }, 5000);
        if (res.status === 401) { location.reload(); return null; }
        const json = await res.json().catch(() => null);
        if (json?.ok && json.data) {
          remoteProjectGroupsData = normalizeClientProjectGroups(json.data);
          remoteProjectGroupsHydrated = true;
          if (latestSnap) renderConversationList(latestSnap, { forceList: true, skipNotifications: true });
          return remoteProjectGroupsData;
        }
      } catch {}
      return null;
    }

    async function persistRemoteProjectGroups(nextRaw, opts = {}) {
      const normalized = normalizeClientProjectGroups({ ...(nextRaw || {}), updatedAt: Date.now() });
      remoteProjectGroupsData = normalized;
      remoteProjectGroupsHydrated = true;
      remoteProjectGroupsMutatedAt = normalized.updatedAt;
      if (latestSnap && typeof latestSnap === 'object') latestSnap.projectGroupsData = normalized;
      if (latestSnap) renderConversationList(latestSnap, { forceList: true, skipNotifications: true });
      try {
        const res = await fetchWithTimeout((apiBase || '') + '/api/project-groups', {
          method: 'POST',
          headers: authHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ data: normalized, allowEmpty: Boolean(opts.allowEmpty) })
        }, 6000);
        if (res.status === 401) { location.reload(); return null; }
        const json = await res.json().catch(() => null);
        if (json?.ok && json.data) {
          remoteProjectGroupsData = normalizeClientProjectGroups(json.data);
          remoteProjectGroupsMutatedAt = remoteProjectGroupsData.updatedAt || Date.now();
          if (latestSnap && typeof latestSnap === 'object') latestSnap.projectGroupsData = remoteProjectGroupsData;
          if (latestSnap) renderConversationList(latestSnap, { forceList: true, skipNotifications: true });
          return json;
        }
      } catch {
        showToast('保存项目分组失败，请重试');
      }
      return null;
    }

    async function hydrateRemoteConvFolders() {
      try {
        const res = await fetchWithTimeout((apiBase || '') + '/api/conversation-folders', { headers: authHeaders(), cache: 'no-store' }, 5000);
        if (res.status === 401) { location.reload(); return null; }
        const json = await res.json().catch(() => null);
        if (json?.ok && json.data) {
          remoteConvFoldersData = normalizeClientConvFolders(json.data);
          remoteConvFoldersHydrated = true;
          syncRemoteSidebarOrgFromSnap({ enableConversationFolders: remoteEnableConversationFolders, conversationFoldersData: remoteConvFoldersData });
          if (latestSnap) renderConversationList(latestSnap, { forceList: true, skipNotifications: true });
          return remoteConvFoldersData;
        }
      } catch {}
      return null;
    }

    async function persistRemoteConvFolders(nextRaw, opts = {}) {
      const normalized = normalizeClientConvFolders({ ...(nextRaw || {}), updatedAt: Date.now() });
      remoteConvFoldersData = normalized;
      remoteConvFoldersHydrated = true;
      remoteConvFoldersMutatedAt = normalized.updatedAt;
      if (latestSnap && typeof latestSnap === 'object') latestSnap.conversationFoldersData = normalized;
      syncRemoteSidebarOrgFromSnap({ enableConversationFolders: remoteEnableConversationFolders, conversationFoldersData: normalized });
      if (latestSnap) renderConversationList(latestSnap, { forceList: true, skipNotifications: true });
      try {
        const res = await fetchWithTimeout((apiBase || '') + '/api/conversation-folders', {
          method: 'POST',
          headers: authHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ data: normalized, allowEmpty: Boolean(opts.allowEmpty) })
        }, 6000);
        if (res.status === 401) { location.reload(); return null; }
        const json = await res.json().catch(() => null);
        if (json?.ok && json.data) {
          remoteConvFoldersData = normalizeClientConvFolders(json.data);
          remoteConvFoldersMutatedAt = remoteConvFoldersData.updatedAt || Date.now();
          if (latestSnap && typeof latestSnap === 'object') latestSnap.conversationFoldersData = remoteConvFoldersData;
          syncRemoteSidebarOrgFromSnap({ enableConversationFolders: remoteEnableConversationFolders, conversationFoldersData: remoteConvFoldersData });
          if (latestSnap) renderConversationList(latestSnap, { forceList: true, skipNotifications: true });
          return json;
        }
      } catch {
        showToast('保存对话文件夹失败，请重试');
      }
      return null;
    }
    let collapsedProjMap = (() => {
      try {
        const raw = localStorage.getItem(COLLAPSED_PROJ_KEY);
        const parsed = raw ? JSON.parse(raw) : null;
        return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
      } catch {
        return {};
      }
    })();
    let expandedProjMap = (() => {
      try {
        const raw = localStorage.getItem(EXPANDED_PROJ_KEY);
        const parsed = raw ? JSON.parse(raw) : null;
        return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
      } catch {
        return {};
      }
    })();
    for (const k of Object.keys(collapsedProjMap)) {
      if (collapsedProjMap[k]) delete expandedProjMap[k];
    }
    let emptyProjectsExpanded = false;
    let recentDisplayLimit = 50;
    let nextGlobalOffset = 0;
    const projOffsetMap = new Map();
    const extraConvMap = new Map();
    let loadingMoreConvs = false;
    let lastSyncedCatalogRev = '';
    let syncingExtraConvs = false;
    let pendingCatalogRev = '';
    let archivedConvsCache = [];
    let archivedConvsTotal = 0;
    let archivedViewLoading = false;
    let archivedViewLoadingMore = false;
    let archivedViewError = '';
    let archivedViewWarning = '';
    let archivedViewPartial = false;
    let archivedNextCursor = '';
    let archivedLoadEpoch = 0;
    let archivedStartedReqSeq = 0;
    let archivedViewLoadedOnce = false;
    let openMenuConvId = '';
    let convMutationBusy = false;
    const ORDER_SEQ_SESSION_KEY = 'ag_remote_proj_order_seq_v1';
    let projSortMode = false;
    let localOptimisticProjectOrder = null;
    let lastConfirmedProjectOrder = null;
    let pendingOrderAckRev = '';
    let projOrderSaveSeq = (() => {
      try {
        const saved = Number.parseInt(sessionStorage.getItem(ORDER_SEQ_SESSION_KEY) || '0', 10);
        return Number.isSafeInteger(saved) && saved > 0 ? saved : 0;
      } catch {
        return 0;
      }
    })();
    let projOrderInflightCount = 0;
    let pendingQueuedOrderJob = null;
    let orderDrainLoopPromise = null;
    let lastProjectOrderSettledEpoch = 0;
    let activeDragProjectId = '';
    let touchDragState = null;

    function isDesktopPointerFineEnv() {
      try {
        return Boolean(window.matchMedia && window.matchMedia('(hover: hover) and (pointer: fine)').matches);
      } catch {
        return false;
      }
    }

    function computeOrderedProjectsForView(rawProjects, convs) {
      const projMap = new Map();
      const grouped = new Map();
      for (const p of (Array.isArray(rawProjects) ? rawProjects : [])) {
        if (!p || !p.id) continue;
        projMap.set(p.id, p);
        grouped.set(p.id, []);
      }
      for (const c of (Array.isArray(convs) ? convs : [])) {
        if (!c) continue;
        const pid = c.projectId || 'ungrouped';
        if (!projMap.has(pid)) {
          projMap.set(pid, {
            id: pid,
            name: (pid === 'outside-of-project' || pid === 'standalone')
              ? '独立对话'
              : (c.projectName || (pid === 'ungrouped' ? '未归属项目' : pid)),
            conversationCount: 0,
            runningCount: 0,
            waitingCount: 0,
            isEmpty: false
          });
        }
        if (!grouped.has(pid)) grouped.set(pid, []);
        grouped.get(pid).push(c);
      }
      const visibleProjects = Array.from(projMap.values()).filter((p) =>
        !isNonProjectBucket(p.id) || (p.conversationCount > 0) || ((grouped.get(p.id)?.length || 0) > 0)
      );
      const realProjs = [];
      const nonProjs = [];
      for (const p of visibleProjects) {
        if (isNonProjectBucket(p.id)) nonProjs.push(p);
        else realProjs.push(p);
      }
      let orderedReal = realProjs;
      if (Array.isArray(localOptimisticProjectOrder) && localOptimisticProjectOrder.length > 0) {
        const optIdxMap = new Map();
        localOptimisticProjectOrder.forEach((id, idx) => {
          if (id && !optIdxMap.has(id)) optIdxMap.set(id, idx);
        });
        const unlistedNew = [];
        const listedExisting = [];
        for (const p of realProjs) {
          if (optIdxMap.has(p.id)) listedExisting.push(p);
          else unlistedNew.push(p);
        }
        listedExisting.sort((a, b) => optIdxMap.get(a.id) - optIdxMap.get(b.id));
        orderedReal = unlistedNew.concat(listedExisting);
      }
      return {
        projMap,
        grouped,
        orderedReal,
        orderedProjects: orderedReal.concat(nonProjs)
      };
    }

    function getCurrentOrderableProjectIds(snap) {
      const targetSnap = snap || latestSnap;
      if (!targetSnap) return [];
      const convs = getMergedConversations(targetSnap);
      return computeOrderedProjectsForView(targetSnap.projects, convs).orderedReal.map((p) => p.id);
    }

    function syncSortProjectsButtonUi(orderableCount) {
      const sortBtn = $('btn-sort-projects');
      if (!sortBtn) return;
      if (convViewMode !== 'projects') {
        if (projSortMode) projSortMode = false;
        sortBtn.hidden = true;
        sortBtn.classList.remove('active');
        sortBtn.setAttribute('aria-pressed', 'false');
        const lbl = $('sort-projects-label');
        if (lbl) lbl.textContent = '排序';
        return;
      }
      sortBtn.hidden = false;
      const count = Number.isFinite(orderableCount) ? orderableCount : getCurrentOrderableProjectIds(latestSnap).length;
      if (!projSortMode && count < 2) {
        sortBtn.disabled = true;
      } else {
        sortBtn.disabled = false;
      }
      sortBtn.classList.toggle('active', projSortMode);
      sortBtn.setAttribute('aria-pressed', projSortMode ? 'true' : 'false');
      sortBtn.title = projSortMode ? '完成并锁定项目顺序' : '手动调整项目顺序';
      const lbl = $('sort-projects-label');
      if (lbl) lbl.textContent = projSortMode ? '完成' : '排序';
    }

    let pendingConvListRerender = false;
    function setProjectSortMode(nextFlag) {
      const want = Boolean(nextFlag) && convViewMode === 'projects';
      if (projSortMode === want) return projSortMode;
      projSortMode = want;
      pendingConvListRerender = false;
      if (latestSnap) renderConversationList(latestSnap);
      else syncSortProjectsButtonUi(0);
      return projSortMode;
    }

    function ensureOrderDrainLoop() {
      if (orderDrainLoopPromise) return orderDrainLoopPromise;
      projOrderInflightCount = 1;
      orderDrainLoopPromise = (async () => {
        try {
          while (pendingQueuedOrderJob) {
            const job = pendingQueuedOrderJob;
            pendingQueuedOrderJob = null;
            try {
              const res = await fetchWithTimeout((apiBase || '') + '/api/projects/order', {
                method: 'POST',
                headers: authHeaders({ 'Content-Type': 'application/json' }),
                body: JSON.stringify({
                  projectOrder: job.cleaned,
                  orderScopeId: pageOrderScopeId,
                  clientPageEpoch,
                  clientOrderSeq: job.seq
                })
              }, 6000);
              let data = null;
              try { data = await res.json(); } catch {}
              if (!res.ok || !data || data.ok === false) {
                throw new Error(data?.error || ('HTTP ' + res.status));
              }
              const confirmed = (Array.isArray(data.projectOrder) && data.projectOrder.length)
                ? data.projectOrder.filter((id) => id && !isNonProjectBucket(id))
                : job.cleaned.slice();
              lastConfirmedProjectOrder = confirmed.slice();
              if (!pendingQueuedOrderJob) {
                localOptimisticProjectOrder = confirmed.slice();
                pendingOrderAckRev = String(data.catalogRevision || '');
                lastProjectOrderSettledEpoch = ++clientSyncEpoch;
                if (latestSnap) renderConversationList(latestSnap);
              }
              const out = {
                ok: true,
                projectOrder: confirmed,
                catalogRevision: data.catalogRevision || '',
                ...(data.staleIgnored ? { staleIgnored: true } : {})
              };
              for (const fn of job.resolvers) fn(out);
            } catch (err) {
              const errMsg = err?.message || '保存项目顺序失败';
              if (!pendingQueuedOrderJob) {
                localOptimisticProjectOrder = Array.isArray(lastConfirmedProjectOrder) && lastConfirmedProjectOrder.length
                  ? lastConfirmedProjectOrder.slice()
                  : null;
                pendingOrderAckRev = '';
                lastProjectOrderSettledEpoch = ++clientSyncEpoch;
                if (latestSnap) renderConversationList(latestSnap);
                showToast(humanizeRemoteError(errMsg, '保存项目顺序失败，已恢复原顺序'));
                void fetchSnapshot();
              }
              const failOut = { ok: false, error: errMsg };
              for (const fn of job.resolvers) fn(failOut);
            }
          }
        } finally {
          projOrderInflightCount = 0;
          orderDrainLoopPromise = null;
        }
      })();
      return orderDrainLoopPromise;
    }

    function commitProjectOrder(nextIds) {
      const cleaned = [];
      const seen = new Set();
      for (const rawId of (Array.isArray(nextIds) ? nextIds : [])) {
        const id = String(rawId || '').trim();
        if (!id || isNonProjectBucket(id) || seen.has(id)) continue;
        seen.add(id);
        cleaned.push(id);
      }
      if (cleaned.length < 2) return Promise.resolve({ ok: false, noop: true });
      const currentIds = getCurrentOrderableProjectIds(latestSnap);
      if (
        !pendingQueuedOrderJob &&
        projOrderInflightCount === 0 &&
        currentIds.length === cleaned.length &&
        currentIds.every((id, i) => id === cleaned[i])
      ) {
        return Promise.resolve({ ok: true, noop: true, projectOrder: cleaned });
      }
      if (!localOptimisticProjectOrder && currentIds.length >= 2) {
        lastConfirmedProjectOrder = currentIds.slice();
      }
      const mySaveSeq = ++projOrderSaveSeq;
      try { sessionStorage.setItem(ORDER_SEQ_SESSION_KEY, String(mySaveSeq)); } catch {}
      localOptimisticProjectOrder = cleaned.slice();
      pendingOrderAckRev = '';
      lastProjectOrderSettledEpoch = ++clientSyncEpoch;
      if (latestSnap) renderConversationList(latestSnap);
      return new Promise((resolve) => {
        if (pendingQueuedOrderJob) {
          pendingQueuedOrderJob.cleaned = cleaned.slice();
          pendingQueuedOrderJob.seq = mySaveSeq;
          pendingQueuedOrderJob.resolvers.push(resolve);
        } else {
          pendingQueuedOrderJob = {
            cleaned: cleaned.slice(),
            seq: mySaveSeq,
            resolvers: [resolve]
          };
        }
        void ensureOrderDrainLoop();
      });
    }

    function moveProjectOrderRelative(projectId, direction) {
      const pid = String(projectId || '').trim();
      if (!pid || isNonProjectBucket(pid)) return Promise.resolve({ ok: false, noop: true });
      const ids = getCurrentOrderableProjectIds(latestSnap);
      const idx = ids.indexOf(pid);
      if (idx < 0 || ids.length < 2) return Promise.resolve({ ok: false, noop: true });
      const next = ids.slice();
      if (direction === 'top') {
        if (idx === 0) return Promise.resolve({ ok: true, noop: true });
        next.splice(idx, 1);
        next.unshift(pid);
      } else if (direction === 'up') {
        if (idx <= 0) return Promise.resolve({ ok: true, noop: true });
        const tmp = next[idx - 1];
        next[idx - 1] = next[idx];
        next[idx] = tmp;
      } else if (direction === 'down') {
        if (idx >= next.length - 1) return Promise.resolve({ ok: true, noop: true });
        const tmp = next[idx + 1];
        next[idx + 1] = next[idx];
        next[idx] = tmp;
      } else {
        return Promise.resolve({ ok: false, noop: true });
      }
      return commitProjectOrder(next);
    }

    function reorderProjectBeforeOrAfter(srcPid, targetPid, placement) {
      const fromId = String(srcPid || '').trim();
      const toId = String(targetPid || '').trim();
      if (!fromId || !toId || fromId === toId || isNonProjectBucket(fromId) || isNonProjectBucket(toId)) {
        return Promise.resolve({ ok: false, noop: true });
      }
      const ids = getCurrentOrderableProjectIds(latestSnap);
      if (!ids.includes(fromId) || !ids.includes(toId) || ids.length < 2) {
        return Promise.resolve({ ok: false, noop: true });
      }
      const filtered = ids.filter((id) => id !== fromId);
      const targetIdx = filtered.indexOf(toId);
      if (targetIdx < 0) return Promise.resolve({ ok: false, noop: true });
      const insertAt = placement === 'after' ? targetIdx + 1 : targetIdx;
      filtered.splice(insertAt, 0, fromId);
      return commitProjectOrder(filtered);
    }

    function saveConvUiPrefs() {
      try {
        if (convViewMode === 'projects' || convViewMode === 'recent' || convViewMode === 'folders') {
          localStorage.setItem(CONV_VIEW_KEY, convViewMode);
        }
        localStorage.setItem(COLLAPSED_PROJ_KEY, JSON.stringify(collapsedProjMap));
        localStorage.setItem(EXPANDED_PROJ_KEY, JSON.stringify(expandedProjMap));
      } catch {}
    }

    function syncArchiveBadgeUi(snap) {
      const navTitle = $('archive-nav-title');
      if (!navTitle) return;
      const snapCnt = Number(snap?.archivedCount);
      const count = archivedViewLoadedOnce
        ? Math.max(archivedConvsCache.length, Number(archivedConvsTotal) || 0)
        : (Number.isFinite(snapCnt) && snapCnt >= 0 ? snapCnt : Math.max(archivedConvsCache.length, Number(archivedConvsTotal) || 0));
      navTitle.textContent = count > 0 ? ('已归档对话 (' + count + ')') : '已归档对话';
    }

    function syncConvTabsUi() {
      const tabsEl = $('conv-view-tabs');
      if (tabsEl) {
        tabsEl.querySelectorAll('.conv-tab').forEach((btn) => {
          const isActive = btn.getAttribute('data-conv-view') === convViewMode;
          btn.classList.toggle('active', isActive);
          btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
        });
      }
      const archBtn = $('btn-archived-view');
      if (archBtn) archBtn.classList.toggle('active', convViewMode === 'archived');
      const archNav = $('archive-nav-bar');
      if (archNav) archNav.hidden = convViewMode !== 'archived';
    }

    function getMergedConversations(snap) {
      const merged = new Map();
      for (const [id, c] of extraConvMap.entries()) {
        if (id && c) merged.set(id, c);
      }
      for (const c of (Array.isArray(snap?.conversations) ? snap.conversations : [])) {
        if (c && c.id) merged.set(c.id, c);
      }
      return Array.from(merged.values()).sort((a, b) =>
        (Number(Boolean(b.pinned)) - Number(Boolean(a.pinned))) ||
        ((Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0)) ||
        String(a.id).localeCompare(String(b.id))
      );
    }

    async function fetchPagedConversations(url) {
      const res = await fetchWithTimeout((apiBase || '') + url, { headers: authHeaders(), cache: 'no-store' }, 5000);
      if (res.status === 401) { location.reload(); return null; }
      if (!res.ok) throw new Error('HTTP ' + res.status);
      return await res.json();
    }

    async function triggerRefreshExtraConversations(rev) {
      const targetRev = String(rev || '').trim();
      if (!targetRev || targetRev === lastSyncedCatalogRev) return;
      pendingCatalogRev = targetRev;
      if (syncingExtraConvs) return;
      syncingExtraConvs = true;
      try {
        while (pendingCatalogRev && pendingCatalogRev !== lastSyncedCatalogRev) {
          const reqRev = pendingCatalogRev;
          const rebuilt = new Map();
          let globalCoveredAll = false;
          let latestRespRev = '';

          if (nextGlobalOffset > 0) {
            const lim = Math.max(nextGlobalOffset, extraConvMap.size, 150);
            const data = await fetchPagedConversations('/api/conversations?offset=0&limit=' + lim);
            if (!data) break;
            const rows = Array.isArray(data.conversations) ? data.conversations : [];
            for (const c of rows) {
              if (c && c.id) rebuilt.set(c.id, c);
            }
            globalCoveredAll = !data.hasMore;
            const tot = Number(data.total);
            nextGlobalOffset = Math.min(Math.max(nextGlobalOffset, rows.length), Number.isFinite(tot) ? tot : rows.length);
            if (data.catalogRevision) latestRespRev = String(data.catalogRevision);
          }

          if (!globalCoveredAll && projOffsetMap.size > 0) {
            for (const [pid, pOff] of Array.from(projOffsetMap.entries())) {
              if (!(pOff > 0)) continue;
              const lim = Math.max(pOff, 150);
              const data = await fetchPagedConversations('/api/conversations?offset=0&limit=' + lim + '&projectId=' + encodeURIComponent(pid));
              if (!data) continue;
              const rows = Array.isArray(data.conversations) ? data.conversations : [];
              for (const c of rows) {
                if (c && c.id) rebuilt.set(c.id, c);
              }
              const tot = Number(data.total);
              projOffsetMap.set(pid, Math.min(Math.max(pOff, rows.length), Number.isFinite(tot) ? tot : rows.length));
              if (data.catalogRevision) latestRespRev = String(data.catalogRevision);
            }
          }

          const curSid = String(latestSnap?.sessionId || '');
          extraConvMap.clear();
          for (const [id, c] of rebuilt.entries()) {
            const isAct = Boolean(curSid && id === curSid);
            extraConvMap.set(id, { ...c, active: isAct, unread: isAct ? false : Boolean(c.unread) });
          }
          lastSyncedCatalogRev = latestRespRev || reqRev;
          if (pendingCatalogRev === reqRev || pendingCatalogRev === lastSyncedCatalogRev) {
            pendingCatalogRev = '';
          }
          if (latestSnap) renderConversationList(latestSnap);
        }
      } catch {
      } finally {
        syncingExtraConvs = false;
      }
    }

    function reconcileExtraConversations(snap) {
      const rev = String(snap?.catalogRevision || '').trim();
      if (extraConvMap.size === 0 && nextGlobalOffset === 0 && projOffsetMap.size === 0) {
        if (rev) lastSyncedCatalogRev = rev;
        return;
      }
      const activeSid = String(snap?.sessionId || '');
      const snapConvs = Array.isArray(snap?.conversations) ? snap.conversations : [];
      for (const c of snapConvs) {
        if (c && c.id && extraConvMap.has(c.id)) {
          extraConvMap.set(c.id, c);
        }
      }
      for (const [id, c] of extraConvMap.entries()) {
        if (!c) continue;
        const isAct = Boolean(activeSid && id === activeSid);
        if (Boolean(c.active) !== isAct || (isAct && c.unread)) {
          extraConvMap.set(id, { ...c, active: isAct, unread: isAct ? false : Boolean(c.unread) });
        }
      }
      if (rev && rev !== lastSyncedCatalogRev) {
        void triggerRefreshExtraConversations(rev);
      }
    }

    async function loadMoreConversations(opts = {}) {
      if (loadingMoreConvs) return;
      loadingMoreConvs = true;
      try {
        const wasEmpty = extraConvMap.size === 0 && nextGlobalOffset === 0 && projOffsetMap.size === 0;
        const pid = String(opts.projectId || '').trim();
        const offset = pid ? (projOffsetMap.get(pid) || 0) : nextGlobalOffset;
        const limit = 150;
        let q = '/api/conversations?offset=' + offset + '&limit=' + limit;
        if (pid) q += '&projectId=' + encodeURIComponent(pid);
        const data = await fetchPagedConversations(q);
        if (!data) return;
        const rows = Array.isArray(data?.conversations) ? data.conversations : [];
        const curSid = String(latestSnap?.sessionId || '');
        for (const c of rows) {
          if (!c || !c.id) continue;
          const isAct = Boolean(curSid && c.id === curSid);
          extraConvMap.set(c.id, { ...c, active: isAct, unread: isAct ? false : Boolean(c.unread) });
        }
        if (pid) {
          projOffsetMap.set(pid, offset + rows.length);
        } else {
          nextGlobalOffset = offset + rows.length;
          recentDisplayLimit = Math.max(recentDisplayLimit + rows.length, extraConvMap.size);
        }
        if (wasEmpty && data?.catalogRevision) {
          lastSyncedCatalogRev = String(data.catalogRevision);
        }
        if (latestSnap) renderConversationList(latestSnap);
      } catch (err) {
        showToast(humanizeRemoteError(err?.message, '加载更多会话失败，请重试'));
      } finally {
        loadingMoreConvs = false;
      }
    }

    function formatRelTime(ts) {
      const n = Number(ts) || 0;
      if (!n || n <= 0) return '';
      const diff = Math.max(0, Date.now() - n);
      const mins = Math.floor(diff / 60000);
      if (mins < 2) return '刚刚';
      if (mins < 60) return mins + 'm';
      const hrs = Math.floor(mins / 60);
      if (hrs < 24) return hrs + 'h';
      const days = Math.floor(hrs / 24);
      return days + 'd';
    }

    const WAIT_Q_ICON_SVG = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9.5"/><path d="M9.5 9.2a2.6 2.6 0 0 1 5 .9c0 1.7-2.5 2.2-2.5 3.6"/><circle cx="12" cy="17.2" r="0.8" fill="currentColor" stroke="none"/></svg>';
    const CONV_PIN_SVG = '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>';
    const CONV_PIN_OUTLINE_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/></svg>';
    const CONV_DOTS_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>';
    const CONV_EDIT_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z"/></svg>';
    const CONV_COPY_ID_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2" ry="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';
    const CONV_ARCHIVE_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="4" rx="1"/><path d="M5 8v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8"/><path d="M10 12h4"/></svg>';
    const CONV_RESTORE_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>';
    const CONV_MARK_UNREAD_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4" fill="currentColor"/><circle cx="12" cy="12" r="9"/></svg>';
    const CONV_MARK_READ_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"/></svg>';
    const CONV_TRASH_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><line x1="10" y1="11" x2="10" y2="17"/><line x1="14" y1="11" x2="14" y2="17"/></svg>';
    const CONV_WARN_SVG = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>';

    const FOLDER_XS_SVG = '<svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';

    function getRemoteFoldersForConversation(cid) {
      const targetCid = String(cid || '').trim();
      const enabled = typeof remoteEnableConversationFolders !== 'undefined' && Boolean(remoteEnableConversationFolders);
      if (!enabled || !targetCid) return [];
      const foldersData = typeof remoteConvFoldersData !== 'undefined' ? remoteConvFoldersData : null;
      const folders = Array.isArray(foldersData?.folders) ? foldersData.folders : [];
      return folders.filter((f) => Array.isArray(f?.conversationIds) && f.conversationIds.includes(targetCid));
    }

    function renderConvFolderTagsHtml(cid) {
      const matched = getRemoteFoldersForConversation(cid);
      if (!matched.length) return '';
      const tagsHtml = matched.map((f) =>
        '<span class="c-folder-tag" data-folder-tag-id="' + esc(f.id) + '" title="所属文件夹：' + esc(f.name) + '">' +
          FOLDER_XS_SVG +
          '<span class="c-folder-tag-name">' + esc(f.name) + '</span>' +
        '</span>'
      ).join('');
      return '<div class="c-folder-tags" aria-label="所属文件夹：' + esc(matched.map((f) => f.name).join('、')) + '">' + tagsHtml + '</div>';
    }

    function resolveConvBtwAttentionState(c) {
      if (!c) return '';
      const explicit = String(c.sideQuestionAttentionState || '').trim();
      if (explicit === 'waiting' || explicit === 'running' || explicit === 'error' || explicit === 'unread') {
        return explicit;
      }
      if (c.hasWaitingSideQuestion) return 'waiting';
      if (c.hasRunningSideQuestion) return 'running';
      if (c.hasErrorSideQuestion) return 'error';
      if (c.hasUnreadSideQuestion) return 'unread';
      return '';
    }

    function renderConvBtwBadgeHtml(c, opts) {
      const state = resolveConvBtwAttentionState(c);
      if (!state) return '';
      const sqTitle = String(c.sideQuestionAttentionTitle || '').trim();
      const unreadCnt = Math.max(0, Number(c.sideQuestionUnreadCount) || 0);
      const baseLbl = state === 'waiting'
        ? 'BTW 待确认'
        : (state === 'running' ? 'BTW 运行中' : (state === 'error' ? 'BTW 异常' : 'BTW 新进展'));
      const tip = sqTitle ? (baseLbl + ' · ' + sqTitle) : baseLbl;
      const text = (state === 'unread' && unreadCnt > 1 && !opts?.compact) ? ('BTW ' + unreadCnt) : 'BTW';
      const sqIdAttr = c.sideQuestionAttentionId ? (' data-open-btw-sqid="' + esc(c.sideQuestionAttentionId) + '"') : '';
      return '<span class="c-btw-pill is-' + esc(state) + (opts?.compact ? ' is-compact' : '') + '" role="button" tabindex="0" data-open-btw-cid="' + esc(c.id) + '"' + sqIdAttr + ' title="' + esc(tip) + '" aria-label="' + esc(tip) + '"><i class="c-btw-dot" aria-hidden="true"></i><span>' + esc(text) + '</span></span>';
    }

    function renderConvItemHtml(c, showProjectName, opts) {
      const isArchivedView = Boolean(opts?.archivedView || c.archived);
      const isUnreadCompleted = Boolean(!isArchivedView && (c.completedUnread ?? c.unread) && c.status !== 'running' && c.status !== 'waiting' && c.status !== 'error' && c.status !== 'unknown');
      const btwBadgeHtml = !isArchivedView ? renderConvBtwBadgeHtml(c) : '';
      const isMenuOpen = typeof openMenuConvId !== 'undefined' && Boolean(openMenuConvId && openMenuConvId === c.id);
      const rowCls = 'conv-row-wrap' + (c.active ? ' active' : '') + (isMenuOpen ? ' menu-open' : '');
      const cls = 'conv-item in-row-wrap' + (c.active ? ' active' : '') + (c.unread ? ' is-unread' : '') + (btwBadgeHtml ? ' has-btw-progress' : '');
      const rawTitle = String(c.title || c.id || '');
      const rel = formatRelTime(c.updatedAt);
      const pinHtml = (!isArchivedView && c.pinned)
        ? '<span class="c-pin-ico" title="已置顶">' + CONV_PIN_SVG + '</span>'
        : '';
      let stateHtml = '';
      if (!isArchivedView) {
        if (c.status === 'waiting') {
          stateHtml = '<span class="conv-wait-indicator" title="' + esc(c.statusLabel || '待确认 / 待审批') + '" aria-label="待用户确认或审批">' + WAIT_Q_ICON_SVG + '<i class="conv-wait-dot"></i></span>';
        } else if (c.status === 'running') {
          const rPhase = String(c.runningPhase || '').trim();
          if (rPhase === 'background' || rPhase === 'handoff' || rPhase === 'post_hook') {
            const shortTxt = rPhase === 'background' ? '后台' : (rPhase === 'handoff' ? '子代理' : '收尾');
            const baseLbl = c.statusLabel || (rPhase === 'background' ? '后台等待中' : (rPhase === 'handoff' ? '等待子代理' : '收尾检查中'));
            const tipTxt = (rPhase === 'background' && c.activeBgTaskTitle) ? (baseLbl + ' · ' + c.activeBgTaskTitle) : baseLbl;
            stateHtml = '<span class="c-badge phase-run" title="' + esc(tipTxt) + '" aria-label="' + esc(tipTxt) + '"><i class="c-phase-dot" aria-hidden="true"></i>' + shortTxt + '</span>';
          } else {
            stateHtml = '<span class="conv-run-dots" title="' + esc(c.statusLabel || '运行中') + '" aria-label="运行中"><i></i><i></i><i></i><i></i></span>';
          }
        } else if (c.status === 'error') {
          stateHtml = '<span class="c-badge error">' + esc(c.statusLabel || '异常') + '</span>';
        } else if (c.status === 'unknown') {
          stateHtml = '<span class="c-badge unknown">' + esc(c.statusLabel || '未知') + '</span>';
        } else if (isUnreadCompleted) {
          stateHtml = '<span class="conv-unread-dot" title="已完成 · 有新产出" aria-label="未读新产出"></span>';
        } else if (rel && !btwBadgeHtml) {
          stateHtml = '<span class="c-time">' + esc(rel) + '</span>';
        }
      }
      const combinedStateHtml = btwBadgeHtml + stateHtml;
      const folderTagsHtml = (!opts?.hideFolderTags) ? renderConvFolderTagsHtml(c.id) : '';
      const archMetaHtml = isArchivedView
        ? '<div class="c-arch-meta"><span class="c-proj-pill">' + esc(c.projectName || '未归属项目') + '</span>' + (rel ? '<span>' + esc(rel) + '</span>' : '') + '</div>'
        : '';
      const btnTitle = (showProjectName && c.projectName)
        ? (String(c.projectName) + ' · ' + rawTitle)
        : rawTitle;
      const cidAttr = esc(c.id);
      return '<div class="' + rowCls + '" data-row-cid="' + cidAttr + '">' +
        '<button class="' + cls + '" data-cid="' + cidAttr + '" title="' + esc(btnTitle) + '" type="button">' +
          '<div class="c-row">' + pinHtml + '<span class="c-title">' + esc(rawTitle) + '</span>' + (combinedStateHtml ? ('<span class="c-state-slot">' + combinedStateHtml + '</span>') : '') + '</div>' +
          folderTagsHtml +
          archMetaHtml +
        '</button>' +
        '<button class="conv-more-trigger" data-conv-more-menu="' + cidAttr + '" type="button" title="对话操作" aria-label="对话操作 · ' + esc(rawTitle) + '">' + CONV_DOTS_SVG + '</button>' +
      '</div>';
    }

    const FOLDER_ICON_SVG = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';
    const FOLDER_SM_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/></svg>';
    const PROJ_EDIT_ICON_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z"/></svg>';

    let clientPrevConvStatus = new Map();
    let clientSentNotifyTurnKeys = new Map();
    let clientNotifyBootstrapped = false;
    function maybeTriggerLocalNotifications(convs) {
      if (!Array.isArray(convs)) return;
      if (!clientNotifyBootstrapped) {
        for (const c of convs) {
          if (c && c.id) {
            clientPrevConvStatus.set(c.id, { status: c.status || 'unknown', updatedAt: Number(c.updatedAt) || 0 });
          }
        }
        clientNotifyBootstrapped = true;
        return;
      }
      const canPop = !cachedHasActiveWebPush && isLocalNotifyEnabled() && typeof Notification === 'function' && Notification.permission === 'granted';
      const showPreview = isLocalNotifyShowPreview();
      const activeIds = new Set();
      for (const c of convs) {
        if (!c || !c.id) continue;
        activeIds.add(c.id);
        const prevRec = clientPrevConvStatus.get(c.id);
        const cur = c.status || 'unknown';
        const curUpdatedAt = Number(c.updatedAt) || 0;
        clientPrevConvStatus.set(c.id, { status: cur, updatedAt: curUpdatedAt });
        if (!canPop || !prevRec) continue;
        let eventType = '';
        if (prevRec.status === 'running' && cur === 'idle' && (c.completedUnread === true || curUpdatedAt > prevRec.updatedAt)) {
          eventType = 'completed';
        } else if (prevRec.status !== 'waiting' && cur === 'waiting') {
          eventType = 'waiting';
        }
        if (!eventType) continue;
        if (eventType === 'completed' && !isLocalNotifyCompleted()) continue;
        if (eventType === 'waiting' && !isLocalNotifyWaiting()) continue;
        const fmt = formatClientNotification(c, eventType, showPreview);
        const dedupKey = eventType + ':' + c.id;
        const updAlias = curUpdatedAt > 0 ? ('u' + Math.floor(curUpdatedAt)) : '';
        let sentSet = clientSentNotifyTurnKeys.get(dedupKey);
        if (fmt.turnKey && sentSet) {
          if (sentSet.has(fmt.turnKey)) continue;
          if (updAlias && fmt.turnKey !== updAlias && sentSet.has('unstepped:' + updAlias)) {
            sentSet.add(fmt.turnKey);
            continue;
          }
          if (updAlias && fmt.turnKey === updAlias && sentSet.has('stepped:' + updAlias)) {
            sentSet.add(fmt.turnKey);
            continue;
          }
        }
        if (fmt.turnKey) {
          if (!sentSet) {
            sentSet = new Set();
            clientSentNotifyTurnKeys.set(dedupKey, sentSet);
          }
          sentSet.add(fmt.turnKey);
          if (updAlias) {
            sentSet.add(fmt.turnKey === updAlias ? ('unstepped:' + updAlias) : ('stepped:' + updAlias));
          }
          while (sentSet.size > 32) {
            const oldestK = sentSet.values().next().value;
            if (oldestK === undefined) break;
            sentSet.delete(oldestK);
          }
        }
        showLocalSystemNotification(fmt.title, fmt.body, c.id, fmt.tag);
      }
      for (const id of Array.from(clientPrevConvStatus.keys())) {
        if (!activeIds.has(id)) {
          clientPrevConvStatus.delete(id);
        }
      }
      while (clientSentNotifyTurnKeys.size > 500) {
        const oldestKey = clientSentNotifyTurnKeys.keys().next().value;
        if (oldestKey === undefined) break;
        clientSentNotifyTurnKeys.delete(oldestKey);
      }
    }

    function shouldAutoCollapseProject(p, list, opts = {}) {
      if (!p) return false;
      const {
        isEmptyProj = false,
        isCurrentProj = false,
        hasActiveConv = false,
        hasRunning = false,
        hasWaiting = false,
        nowMs = Date.now(),
        manualExpandedMap = null
      } = opts;
      if (isEmptyProj || isCurrentProj || hasActiveConv || hasRunning || hasWaiting) return false;
      if (manualExpandedMap && manualExpandedMap[p.id]) return false;
      let latestConvAt = Number(p.lastConvUpdatedAt) || 0;
      if (Array.isArray(list)) {
        for (const c of list) {
          const ts = Number(c?.updatedAt) || 0;
          if (ts > latestConvAt) latestConvAt = ts;
        }
      }
      if (latestConvAt < 1e12) return false;
      const thresholdHours = opts.thresholdHours !== undefined
        ? Number(opts.thresholdHours)
        : (typeof getProjAutoCollapseHours === 'function' ? getProjAutoCollapseHours() : 48);
      if (!Number.isFinite(thresholdHours) || thresholdHours <= 0) return false;
      const thresholdMs = thresholdHours === 48 ? PROJ_AUTO_COLLAPSE_INACTIVE_MS : (thresholdHours * 60 * 60 * 1000);
      return (nowMs - latestConvAt) >= thresholdMs;
    }

    function renderConversationList(snap, opts) {
      const convList = $('conv-list');
      if (!convList || !snap) return;
      if (typeof convSearchQuery === 'string' && convSearchQuery.trim() && !opts?.forceList) {
        return;
      }
      const convs = getMergedConversations(snap);
      syncAppBadgeCount(computeClientCompletedUnreadCount(convs));
      if (!opts?.skipNotifications) {
        maybeTriggerLocalNotifications(convs);
      }
      if (pendingOpenConvId && convs.some((c) => c && c.id === pendingOpenConvId)) {
        const targetOpenId = pendingOpenConvId;
        pendingOpenConvId = '';
        if (typeof switchConversationById === 'function') {
          void switchConversationById(targetOpenId);
        }
      }
      const totalAllCount = Math.max(convs.length, Number(snap.totalConversations) || 0);
      const { projMap, grouped, orderedReal, orderedProjects } = computeOrderedProjectsForView(snap.projects, convs);

      let nonEmptyProjCount = 0;
      for (const p of orderedProjects) {
        if (!p || !p.id) continue;
        const pList = grouped.get(p.id) || [];
        const pTotal = Math.max(pList.length, Number(p.conversationCount) || 0);
        if (pTotal > 0) nonEmptyProjCount += 1;
      }

      const projCountEl = $('tab-proj-count');
      const convCountEl = $('tab-conv-count');
      const folderCountEl = $('tab-folder-count');
      if (projCountEl) projCountEl.textContent = nonEmptyProjCount ? ('(' + nonEmptyProjCount + ')') : '';
      if (convCountEl) convCountEl.textContent = totalAllCount ? ('(' + totalAllCount + ')') : '';
      if (folderCountEl) {
        const fCnt = remoteConvFoldersData.folders.length;
        folderCountEl.textContent = fCnt ? ('(' + fCnt + ')') : '';
      }
      if (!remoteEnableConversationFolders && convViewMode === 'folders') {
        convViewMode = 'projects';
      }
      syncConvTabsUi();
      syncArchiveBadgeUi(snap);
      syncSortProjectsButtonUi(convViewMode === 'projects' ? orderedReal.length : 0);
      convList.classList?.toggle?.('is-proj-sorting', Boolean(projSortMode && convViewMode === 'projects'));

      let html = '';
      if (convViewMode === 'archived') {
        const curSid = String(snap?.sessionId || '');
        const warnHtml = archivedViewWarning
          ? '<div class="arch-partial-warn" style="padding:7px 9px;border-radius:9px;border:1px solid var(--warn-card-border);background:var(--warn-card-bg);color:var(--warn-card-fg);font-size:11.5px;line-height:1.45;margin-bottom:6px">' + esc(archivedViewWarning) + '</div>'
          : '';
        const loadMoreArchHtml = archivedNextCursor
          ? '<button class="conv-more-btn" id="btn-load-more-archived" data-arch-more="1" type="button"' + (archivedViewLoadingMore ? ' disabled' : '') + '>' + (archivedViewLoadingMore ? '正在继续加载已归档…' : '继续加载更多已归档') + '</button>'
          : '';
        if (archivedViewLoading && !archivedConvsCache.length) {
          html = typeof renderSkeletonRowsHtml === 'function'
            ? renderSkeletonRowsHtml(5)
            : '<div class="empty-tip">正在加载已归档对话…</div>';
        } else if (archivedViewError && !archivedConvsCache.length) {
          html = renderPanelStateHtml({
            icon: CONV_ARCHIVE_SVG,
            compact: true,
            title: '加载已归档对话失败',
            desc: archivedViewError,
            actionLabel: '重新加载',
            actionAttr: 'data-empty-action="retry-archived"'
          });
        } else if (!archivedConvsCache.length && (archivedViewPartial || archivedViewWarning || archivedNextCursor)) {
          const incompleteDesc = archivedViewWarning || '部分已归档对话暂不可用，未获取完整列表';
          html = warnHtml + (
            archivedNextCursor
              ? '<div class="empty-tip" style="padding:10px 8px">' + esc(incompleteDesc) + '</div>' + loadMoreArchHtml
              : renderPanelStateHtml({
                  icon: CONV_ARCHIVE_SVG,
                  compact: true,
                  title: '未能完整获取已归档对话',
                  desc: incompleteDesc,
                  actionLabel: '重新加载',
                  actionAttr: 'data-empty-action="retry-archived"'
                })
          );
        } else if (!archivedConvsCache.length) {
          html = renderPanelStateHtml({
            icon: CONV_ARCHIVE_SVG,
            compact: true,
            title: '暂无已归档对话',
            desc: '归档后的历史对话会集中保存在这里，可随时查阅或恢复',
            actionLabel: '返回项目列表',
            actionAttr: 'data-empty-action="back-projects"'
          });
        } else {
          html = warnHtml + archivedConvsCache.map((c) => renderConvItemHtml({
            ...c,
            archived: true,
            active: Boolean(curSid && c.id === curSid)
          }, true, { archivedView: true })).join('') + loadMoreArchHtml;
        }
      } else if (convViewMode === 'folders' && remoteEnableConversationFolders) {
        const convById = new Map();
        for (const c of convs) {
          if (c && c.id) convById.set(c.id, c);
        }
        const curSid = String((typeof selectedConversationId === 'string' && selectedConversationId) || snap?.sessionId || '');
        const folders = Array.isArray(remoteConvFoldersData.folders) ? remoteConvFoldersData.folders : [];
        const sortMode = remoteConvFoldersData.sortMode === 'recent' ? 'recent' : 'manual';
        const toolbarHtml =
          '<div class="rfld-toolbar">' +
            '<span>与桌面端实时同步</span>' +
            '<div class="rfld-toolbar-acts">' +
              '<button type="button" class="rfld-pill-btn" data-rfld-sort-toggle="1">排序：' + (sortMode === 'recent' ? '最近' : '手动') + '</button>' +
              '<button type="button" class="rfld-pill-btn primary" data-rfld-create="1">＋ 文件夹</button>' +
            '</div>' +
          '</div>';
        if (!folders.length) {
          html = toolbarHtml + renderPanelStateHtml({
            icon: EMPTY_FOLDER_ICON_SVG,
            compact: true,
            title: '暂无对话文件夹',
            desc: '跨项目收纳当前重点关注的对话，桌面端与远程端自动同步',
            actionLabel: '＋ 新建文件夹',
            actionAttr: 'data-rfld-create="1"'
          });
        } else {
          const cardsHtml = folders.map((f) => {
            const cids = Array.isArray(f.conversationIds) ? [...f.conversationIds] : [];
            if (sortMode === 'recent' && cids.length > 1) {
              cids.sort((a, b) => {
                const ca = convById.get(a);
                const cb = convById.get(b);
                return (Number(cb?.updatedAt) || 0) - (Number(ca?.updatedAt) || 0);
              });
            }
            let hasWaiting = false;
            let hasRunning = false;
            let hasUnread = false;
            for (const cid of cids) {
              const c = convById.get(cid);
              if (!c) continue;
              const btwSt = resolveConvBtwAttentionState(c);
              if (c.status === 'waiting' || btwSt === 'waiting') hasWaiting = true;
              else if (c.status === 'running' || btwSt === 'running') hasRunning = true;
              else if (c.unread || btwSt === 'unread' || btwSt === 'error') hasUnread = true;
            }
            const aggDot = f.collapsed
              ? (hasWaiting ? '<span class="proj-stat-dot waiting" title="有待确认操作"></span>' : (hasRunning ? '<span class="proj-stat-dot running" title="有运行中对话"></span>' : (hasUnread ? '<span class="proj-stat-dot unread" title="有未读对话"></span>' : '')))
              : '';
            const bodyHtml = f.collapsed ? '' : (
              '<div class="rfld-body">' + (
                cids.length === 0
                  ? '<div class="pgrp-empty" data-rfld-manage="' + esc(f.id) + '">空文件夹 · 点击添加对话</div>'
                  : cids.map((cid) => {
                      const c = convById.get(cid);
                      const title = String(c?.title || remoteConvFoldersData.titleCache?.[cid] || ('对话 ' + cid.slice(0, 8)));
                      const projSub = String(c?.projectName || '');
                      const isActive = Boolean(curSid && curSid === cid);
                      const btwBadgeHtml = c ? renderConvBtwBadgeHtml(c, { compact: true }) : '';
                      const stDot = c?.status === 'waiting'
                        ? '<span class="proj-stat-dot waiting" title="等待确认"></span>'
                        : (c?.status === 'running' ? '<span class="proj-stat-dot running" title="运行中"></span>' : (c?.unread ? '<span class="proj-stat-dot unread" title="未读"></span>' : ''));
                      return '<div class="rfld-conv-row' + (isActive ? ' active' : '') + '" data-conv-id="' + esc(cid) + '">' +
                        '<div class="rfld-conv-main">' +
                          '<span class="rfld-conv-title">' + esc(title) + '</span>' +
                          (projSub ? ('<span class="rfld-conv-sub">' + esc(projSub) + '</span>') : '') +
                        '</div>' +
                        btwBadgeHtml +
                        stDot +
                        '<button type="button" class="rfld-conv-remove" data-rfld-remove="' + esc(cid) + '" data-rfld-id="' + esc(f.id) + '" title="从文件夹移出" aria-label="从文件夹移出">×</button>' +
                      '</div>';
                    }).join('')
              ) + '</div>'
            );
            return '<div class="rfld-section" data-rfld-sec="' + esc(f.id) + '">' +
              '<div class="rfld-head">' +
                '<button type="button" class="rfld-toggle" data-rfld-toggle="' + esc(f.id) + '" aria-expanded="' + (f.collapsed ? 'false' : 'true') + '">' +
                  '<span class="pgrp-chev">' + (f.collapsed ? '▸' : '▾') + '</span>' +
                  '<span class="proj-icon">' + FOLDER_ICON_SVG + '</span>' +
                  '<span class="pgrp-name">' + esc(f.name) + '</span>' +
                  aggDot +
                  '<span class="pgrp-count">' + cids.length + '</span>' +
                '</button>' +
                '<button type="button" class="pgrp-more-btn" data-rfld-menu="' + esc(f.id) + '" title="管理文件夹" aria-label="管理文件夹">⋯</button>' +
              '</div>' +
              bodyHtml +
            '</div>';
          }).join('');
          html = toolbarHtml + cardsHtml;
        }
      } else if (convViewMode === 'recent') {
        if (!convs.length && !totalAllCount) {
          html = renderPanelStateHtml({
            icon: EMPTY_CHAT_ICON_SVG,
            compact: true,
            title: '暂无历史对话',
            desc: '新建一条对话即可开始使用',
            actionLabel: '＋ 新建对话',
            actionAttr: 'data-empty-action="new-chat"'
          });
        } else {
          const shown = convs.slice(0, recentDisplayLimit);
          html = shown.map((c) => renderConvItemHtml(c, true)).join('');
          if (shown.length < totalAllCount || snap.hasMoreConversations) {
            html += '<button class="conv-more-btn" data-conv-more="1" type="button">加载更多历史对话 (' + shown.length + '/' + totalAllCount + ')</button>';
          }
        }
      } else {
        const effProj = getEffectiveSelectedProject(snap);
        const allowDesktopHeadDrag = Boolean(projSortMode || isDesktopPointerFineEnv());
        const orderIdxById = new Map();
        orderedReal.forEach((p, idx) => orderIdxById.set(p.id, idx));
        const orderableTotal = orderedReal.length;

        if (!orderedProjects.length) {
          html = renderPanelStateHtml({
            icon: EMPTY_FOLDER_ICON_SVG,
            compact: true,
            title: '暂无项目与对话',
            desc: '选择电脑目录新建项目，或直接发起对话',
            actionLabel: '新建项目',
            actionAttr: 'data-empty-action="new-project"'
          });
        } else {
          const isProjectGroupEmpty = (p) => {
            if (!p || isNonProjectBucket(p.id)) return false;
            const list = grouped.get(p.id) || [];
            const projTotal = Math.max(list.length, Number(p.conversationCount) || 0);
            return projTotal === 0 && list.length === 0;
          };
          const activeSid = String((typeof selectedConversationId === 'string' && selectedConversationId) || snap?.sessionId || '');
          const renderProjectGroupHtml = (p, renderOpts = {}) => {
            const list = grouped.get(p.id) || [];
            const projTotal = Math.max(list.length, Number(p.conversationCount) || 0);
            const isEmptyProj = projTotal === 0 && list.length === 0;
            const hasMainRunning = (p.runningCount > 0) || list.some((x) => x.status === 'running');
            const hasBtwRunning = (p.btwRunningCount > 0) || list.some((x) => resolveConvBtwAttentionState(x) === 'running');
            const hasRunning = hasMainRunning || hasBtwRunning;
            const hasMainWaiting = (p.waitingCount > 0) || list.some((x) => x.status === 'waiting');
            const hasBtwWaiting = (p.btwWaitingCount > 0) || list.some((x) => resolveConvBtwAttentionState(x) === 'waiting');
            const hasWaiting = hasMainWaiting || hasBtwWaiting;
            const hasMainUnread = (p.unreadCount > 0) || list.some((x) => x.unread);
            const hasBtwUnread = (p.btwUnreadCount > 0) || list.some((x) => {
              const st = resolveConvBtwAttentionState(x);
              return st === 'unread' || st === 'error';
            });
            const hasUnread = hasMainUnread || hasBtwUnread;
            const isCurrentProj = Boolean(effProj.id && p.id === effProj.id);
            const hasActiveConv = Boolean(activeSid && list.some((x) => x && (x.active || x.id === activeSid)));
            const autoCollapsed = !projSortMode && !isEmptyProj && !Boolean(collapsedProjMap[p.id]) && shouldAutoCollapseProject(p, list, {
              isEmptyProj,
              isCurrentProj,
              hasActiveConv,
              hasRunning,
              hasWaiting,
              manualExpandedMap: expandedProjMap
            });
            const collapsed = projSortMode ? true : (!isEmptyProj && (Boolean(collapsedProjMap[p.id]) || autoCollapsed));
            const isUngroupedProj = isNonProjectBucket(p.id);
            const isAutomationProj = Boolean(p.isAutomation);
            const isStandaloneProj = p.id === 'outside-of-project' || p.id === 'standalone';
            const displayProjName = isStandaloneProj ? '独立对话' : p.name;
            const insideEmptySec = Boolean(renderOpts.insideEmptySec);
            const groupCls = 'proj-group' + (isCurrentProj ? ' is-current' : '') + (isUngroupedProj ? ' is-ungrouped' : '') + (isEmptyProj ? ' is-empty' : '') + (autoCollapsed ? ' is-auto-collapsed' : '');
            const groupAttrs = (!isUngroupedProj && !insideEmptySec)
              ? (' data-proj-group-id="' + esc(p.id) + '" data-orderable-proj="1"' + (autoCollapsed ? ' data-auto-collapsed="1"' : ''))
              : (' data-proj-group-id="' + esc(p.id) + '"' + (autoCollapsed ? ' data-auto-collapsed="1"' : ''));
            const headDragAttr = (!isUngroupedProj && !insideEmptySec && allowDesktopHeadDrag && orderableTotal >= 2) ? ' draggable="true"' : '';
            const waitTip = hasBtwWaiting && !hasMainWaiting ? '有 BTW 待确认操作' : (hasBtwWaiting ? '有待确认操作（含 BTW）' : '有待确认操作');
            const runTip = hasBtwRunning && !hasMainRunning ? '有 BTW 运行中' : (hasBtwRunning ? '有运行中对话（含 BTW）' : '有运行中对话');
            const unreadTip = hasBtwUnread && !hasMainUnread ? '有 BTW 新进展' : (hasBtwUnread ? '有未读对话（含 BTW）' : '有未读对话');
            const statDot = hasWaiting
              ? '<span class="proj-stat-dot waiting" title="' + waitTip + '"></span>'
              : (hasRunning ? '<span class="proj-stat-dot running" title="' + runTip + '"></span>' : (hasUnread ? '<span class="proj-stat-dot unread" title="' + unreadTip + '"></span>' : ''));
            const dragHandleHtml = (!isUngroupedProj && !insideEmptySec && orderableTotal >= 2)
              ? '<span class="proj-drag-handle" data-proj-drag-handle="' + esc(p.id) + '" title="拖拽调整项目顺序" aria-hidden="true">≡</span>'
              : '';
            const fixedTagHtml = (isUngroupedProj && projSortMode) ? '<span class="proj-fixed-tag">固定垫底</span>' : '';
            const moveGroupBtnHtml = (remoteEnableProjectGroups && !isUngroupedProj && !isAutomationProj && !projSortMode)
              ? '<button class="proj-move-group-btn" data-proj-group-move="' + esc(p.id) + '" type="button" title="项目分组与编辑" aria-label="项目 ' + esc(displayProjName) + ' 分组与设置">⋯</button>'
              : '';
            const editBtnHtml = (!remoteEnableProjectGroups && !isUngroupedProj && !isAutomationProj && !projSortMode)
              ? '<button class="proj-edit-btn" data-edit-proj="' + esc(p.id) + '" type="button" title="编辑项目设置" aria-label="编辑项目 ' + esc(displayProjName) + '">' + PROJ_EDIT_ICON_SVG + '</button>'
              : '';
            const canNewChatInBucket = !isAutomationProj && (!isUngroupedProj || isStandaloneProj);
            const newBtnHtml = canNewChatInBucket
              ? '<button class="proj-new-btn" data-new-proj="' + esc(p.id) + '" type="button" title="在 ' + esc(displayProjName) + ' 中新建对话" aria-label="在 ' + esc(displayProjName) + ' 中新建对话">+</button>'
              : '';
            const projMoreHtml = list.length < projTotal
              ? '<button class="conv-more-btn" data-proj-more="' + esc(p.id) + '" type="button">加载该项目更多对话 (' + list.length + '/' + projTotal + ')</button>'
              : '';
            const itemsHtml = (projSortMode || isEmptyProj || collapsed) ? '' : ('<div class="proj-body">' + list.map((c) => renderConvItemHtml(c, false)).join('') + projMoreHtml + '</div>');
            const chevChar = projSortMode ? '·' : (isEmptyProj ? '·' : (collapsed ? '▸' : '▾'));
            const expandedAttr = (projSortMode || isEmptyProj) ? '' : (' aria-expanded="' + (collapsed ? 'false' : 'true') + '"');
            return '<div class="' + groupCls + '"' + groupAttrs + '>' +
              '<div class="proj-head"' + headDragAttr + '>' +
                dragHandleHtml +
                '<button class="proj-toggle" data-proj-toggle="' + esc(p.id) + '" type="button"' + expandedAttr + '>' +
                  '<span class="proj-chev">' + chevChar + '</span>' +
                  '<span class="proj-icon">' + FOLDER_ICON_SVG + '</span>' +
                  '<span class="proj-name">' + esc(displayProjName) + '</span>' +
                  statDot +
                  '<span class="proj-count">' + projTotal + '</span>' +
                '</button>' +
                fixedTagHtml +
                moveGroupBtnHtml +
                editBtnHtml +
                newBtnHtml +
              '</div>' +
              itemsHtml +
            '</div>';
          };

          if (projSortMode) {
            html = orderedProjects.map((p) => renderProjectGroupHtml(p)).join('');
          } else {
            const collapseEmptyOn = typeof getLocalRemotePrefs === 'function'
              ? getLocalRemotePrefs().collapseEmptyProjects !== false
              : true;
            const activeProjects = [];
            const emptyProjects = [];
            orderedProjects.forEach((p) => {
              const isCurSelectedProj = Boolean(effProj.id && p.id === effProj.id);
              if (collapseEmptyOn && isProjectGroupEmpty(p) && !isCurSelectedProj) emptyProjects.push(p);
              else activeProjects.push(p);
            });
            if (remoteEnableProjectGroups) {
              const groups = Array.isArray(remoteProjectGroupsData.groups) ? remoteProjectGroupsData.groups : [];
              if (!groups.length) {
                html = '<div class="pgrp-hint-bar"><span>已开启项目分组，点上方「＋分组」整理项目</span><button type="button" class="rfld-pill-btn primary" data-pgrp-create="1">＋ 新建分组</button></div>' +
                  activeProjects.map((p) => renderProjectGroupHtml(p)).join('');
              } else {
                const activeById = new Map();
                activeProjects.forEach((p) => activeById.set(p.id, p));
                const allRealById = new Map();
                orderedProjects.forEach((p) => allRealById.set(p.id, p));
                const placedIds = new Set();
                const groupSectionsHtml = groups.map((g) => {
                  const members = [];
                  for (const pid of (Array.isArray(g.projectIds) ? g.projectIds : [])) {
                    const projObj = allRealById.get(pid);
                    if (projObj && !placedIds.has(pid)) {
                      placedIds.add(pid);
                      members.push(projObj);
                    }
                  }
                  let gWaiting = false;
                  let gRunning = false;
                  let gUnread = false;
                  for (const mp of members) {
                    const mList = grouped.get(mp.id) || [];
                    if ((mp.waitingCount > 0) || (mp.btwWaitingCount > 0) || mList.some((x) => x.status === 'waiting' || resolveConvBtwAttentionState(x) === 'waiting')) gWaiting = true;
                    else if ((mp.runningCount > 0) || (mp.btwRunningCount > 0) || mList.some((x) => x.status === 'running' || resolveConvBtwAttentionState(x) === 'running')) gRunning = true;
                    else if ((mp.unreadCount > 0) || (mp.btwUnreadCount > 0) || mList.some((x) => {
                      if (x.unread) return true;
                      const bSt = resolveConvBtwAttentionState(x);
                      return bSt === 'unread' || bSt === 'error';
                    })) gUnread = true;
                  }
                  const gDot = g.collapsed
                    ? (gWaiting ? '<span class="proj-stat-dot waiting" title="组内有待确认"></span>' : (gRunning ? '<span class="proj-stat-dot running" title="组内有运行中"></span>' : (gUnread ? '<span class="proj-stat-dot unread" title="组内有未读"></span>' : '')))
                    : '';
                  const gBodyHtml = g.collapsed ? '' : (
                    '<div class="pgrp-body">' + (
                      members.length
                        ? members.map((mp) => renderProjectGroupHtml(mp)).join('')
                        : '<div class="pgrp-empty" data-pgrp-manage="' + esc(g.id) + '">空分组 · 点击添加项目</div>'
                    ) + '</div>'
                  );
                  return '<div class="pgrp-section" data-pgrp-id="' + esc(g.id) + '">' +
                    '<div class="pgrp-head">' +
                      '<button type="button" class="pgrp-toggle" data-pgrp-toggle="' + esc(g.id) + '" aria-expanded="' + (g.collapsed ? 'false' : 'true') + '">' +
                        '<span class="pgrp-chev">' + (g.collapsed ? '▸' : '▾') + '</span>' +
                        '<span class="pgrp-name">' + esc(g.name) + '</span>' +
                        '<span class="pgrp-count">' + members.length + '</span>' +
                        gDot +
                      '</button>' +
                      '<button type="button" class="pgrp-more-btn" data-pgrp-menu="' + esc(g.id) + '" title="管理分组" aria-label="管理分组">⋯</button>' +
                    '</div>' +
                    gBodyHtml +
                  '</div>';
                }).join('');
                const ungroupedActive = activeProjects.filter((p) => !placedIds.has(p.id));
                const ungroupedHtml = ungroupedActive.length
                  ? '<div class="pgrp-section is-ungrouped-sec">' +
                      '<div class="pgrp-head"><span class="pgrp-toggle" style="cursor:default;color:var(--muted)"><span class="pgrp-name">未分组项目</span><span class="pgrp-count">' + ungroupedActive.length + '</span></span></div>' +
                      '<div class="pgrp-body">' + ungroupedActive.map((p) => renderProjectGroupHtml(p)).join('') + '</div>' +
                    '</div>'
                  : '';
                html = groupSectionsHtml + ungroupedHtml;
                // 从空项目折叠区移除已经被显式分进组的空项目，避免重复展示
                for (let ei = emptyProjects.length - 1; ei >= 0; ei -= 1) {
                  if (placedIds.has(emptyProjects[ei].id)) emptyProjects.splice(ei, 1);
                }
              }
            } else {
              html = activeProjects.map((p) => renderProjectGroupHtml(p)).join('');
            }
            if (emptyProjects.length > 0) {
              const emptyChev = emptyProjectsExpanded ? '▾' : '▸';
              const emptyBodyHtml = emptyProjectsExpanded
                ? ('<div class="proj-empty-body">' + emptyProjects.map((p) => renderProjectGroupHtml(p, { insideEmptySec: true })).join('') + '</div>')
                : '';
              html += '<div class="proj-empty-sec" data-empty-expanded="' + (emptyProjectsExpanded ? '1' : '0') + '">' +
                '<button class="proj-empty-toggle" type="button" data-proj-empty-toggle="1" aria-expanded="' + (emptyProjectsExpanded ? 'true' : 'false') + '">' +
                  '<span class="proj-chev">' + emptyChev + '</span>' +
                  '<span class="proj-icon">' + FOLDER_ICON_SVG + '</span>' +
                  '<span class="proj-empty-label">空项目</span>' +
                  '<span class="proj-count">' + emptyProjects.length + '</span>' +
                '</button>' +
                emptyBodyHtml +
              '</div>';
            }
          }
        }
      }

      if (opts?.forceList || convList.dataset.lastHtml !== html) {
        if (touchDragState || activeDragProjectId) {
          pendingConvListRerender = true;
          return;
        }
        pendingConvListRerender = false;
        convList.innerHTML = html;
        convList.dataset.lastHtml = html;
      }
    }

    function normalizeProjectGroups(snap) {
      const rawGroups = Array.isArray(snap?.projectGroups) ? snap.projectGroups : [];
      if (rawGroups.length) {
        return rawGroups.map((g, idx) => {
          const convs = Array.isArray(g.conversations) ? g.conversations : [];
          const name = String(g.name || '未命名项目').trim() || '未命名项目';
          const key = String(g.key || g.id || ('proj:' + idx + ':' + name));
          return {
            id: String(g.id || ''),
            key,
            name,
            count: Math.max(Number(g.count) || 0, convs.length),
            isCollapsed: Boolean(g.isCollapsed),
            active: Boolean(g.active || convs.some((c) => c.active)),
            conversations: convs
          };
        });
      }
      const convs = Array.isArray(snap?.conversations) ? snap.conversations : [];
      const map = new Map();
      for (const c of convs) {
        if (!c || !c.id) continue;
        const rawProjLabel = String(c.projectName || c.project || '').trim();
        const pName = (!rawProjLabel || rawProjLabel === '默认项目') ? '未归属项目' : rawProjLabel;
        if (!map.has(pName)) {
          map.set(pName, {
            id: '',
            key: 'proj:' + pName,
            name: pName,
            count: 0,
            isCollapsed: false,
            active: false,
            conversations: []
          });
        }
        const g = map.get(pName);
        g.conversations.push(c);
        g.count = g.conversations.length;
        if (c.active) g.active = true;
      }
      return Array.from(map.values());
    }

    function renderDrawerProjectsAndConversations(snap, animate) {
      const convList = $('conv-list');
      const navBar = $('drawer-nav-bar');
      if (!convList) return;
      const groups = normalizeProjectGroups(snap);
      let selectedGroup = activeDrawerProject
        ? groups.find((g) => g.key === activeDrawerProject || g.id === activeDrawerProject || g.name === activeDrawerProject)
        : null;
      if (activeDrawerProject && !selectedGroup) {
        activeDrawerProject = '';
      }

      if (animate && convList.classList) {
        convList.classList.remove('anim-enter');
        try { void convList.offsetWidth; } catch {}
        convList.classList.add('anim-enter');
      }

      if (selectedGroup) {
        if (navBar) {
          const navHtml = '<button id="btn-drawer-back" class="drawer-back-btn" type="button">‹ 返回项目</button>'
            + '<span class="drawer-proj-title" title="' + esc(selectedGroup.name) + '">📁 ' + esc(selectedGroup.name) + '</span>';
          if (navBar.dataset.lastHtml !== navHtml) {
            navBar.innerHTML = navHtml;
            navBar.dataset.lastHtml = navHtml;
          }
        }
        const convHtml = selectedGroup.conversations.length
          ? selectedGroup.conversations.map((c) =>
              '<button class="conv-item' + (c.active ? ' active' : '') + '" data-cid="' + esc(c.id) + '" type="button">' + esc(c.title) + '</button>'
            ).join('')
          : renderPanelStateHtml({
              icon: EMPTY_CHAT_ICON_SVG,
              compact: true,
              title: '该项目暂无可切换会话',
              desc: '点击上方「新建对话」即可在该项目下开始'
            });
        if (convList.dataset.lastHtml !== convHtml) {
          convList.innerHTML = convHtml;
          convList.dataset.lastHtml = convHtml;
        }
        return;
      }

      if (navBar) {
        const navHtml = '<span class="drawer-sub">项目列表 (' + groups.length + ')</span>';
        if (navBar.dataset.lastHtml !== navHtml) {
          navBar.innerHTML = navHtml;
          navBar.dataset.lastHtml = navHtml;
        }
      }
      const projHtml = groups.length
        ? groups.map((g) =>
            '<button class="proj-item' + (g.active ? ' active' : '') + '" data-proj-key="' + esc(g.key) + '" type="button">'
            + '<span class="proj-item-left"><span>📁</span><span class="proj-item-name">' + esc(g.name) + '</span>'
            + (g.active ? '<span class="mode-pill cur">当前</span>' : '')
            + '</span>'
            + '<span class="proj-item-right"><span class="lat-badge muted">' + esc(g.count) + '</span><span>›</span></span>'
            + '</button>'
          ).join('')
        : renderPanelStateHtml({
            icon: EMPTY_FOLDER_ICON_SVG,
            compact: true,
            title: '暂无历史项目',
            desc: '桌面端打开项目后会自动同步到此处'
          });
      if (convList.dataset.lastHtml !== projHtml) {
        convList.innerHTML = projHtml;
        convList.dataset.lastHtml = projHtml;
      }
    }

    let snapshotFailStreak = 0;
    let lastFailoverAt = 0;
    let lastResumeAt = 0;
    let pendingFastRetryMs = 0;

    async function fetchSnapshot(opts) {
      const isManualRetry = Boolean(opts && opts.manualRetry);
      if (snapshotInflight) {
        if (!isManualRetry) return;
        invalidateInflightSnapshotPolls({ skipReschedule: true, keepRetryBusy: true });
      }
      snapshotInflight = true;
      const mySeq = ++snapshotSeq;
      const fetchStartEpoch = ++clientSyncEpoch;
      const reqConvIdAtFetch = selectedConversationId;
      const reqNavSeqAtFetch = typeof lastNavActionSeq === 'number' ? lastNavActionSeq : 0;
      const qs = [];
      if (currentTargetId) qs.push('targetId=' + encodeURIComponent(currentTargetId));
      if (reqConvIdAtFetch) qs.push('conversationId=' + encodeURIComponent(reqConvIdAtFetch));
      if (reqNavSeqAtFetch > 0) qs.push('clientNavSeq=' + encodeURIComponent(String(reqNavSeqAtFetch)));
      if (reqConvIdAtFetch === '__new__') {
        const dMeta = typeof loadNewDraftMeta === 'function' ? loadNewDraftMeta() : null;
        const dPid = String(dMeta?.projectId || (typeof selectedProjectId === 'string' ? selectedProjectId : '') || '').trim();
        const dName = String(dMeta?.projectName || (typeof selectedProjectFallbackName === 'string' ? selectedProjectFallbackName : '') || '').trim();
        if (dPid) {
          qs.push('draftProjectId=' + encodeURIComponent(dPid));
        } else if (dMeta?.blankWorkspace || selectedProjectId === '') {
          qs.push('draftBlank=1');
        }
        if (dName) qs.push('draftProjectName=' + encodeURIComponent(dName));
      }
      const q = qs.length ? '?' + qs.join('&') : '';
      const doFetch = () => {
        if (activeSnapAbort) { try { activeSnapAbort.abort(); } catch {} }
        activeSnapAbort = typeof AbortController === 'function' ? new AbortController() : null;
        return fetchWithTimeout((apiBase || '') + '/api/snapshot' + q, { headers: authHeaders(), cache: 'no-store' }, latestSnap ? 10000 : 12000, activeSnapAbort);
      };
      try {
        let res = await doFetch();
        if (mySeq !== snapshotSeq) return;
        if (res.status === 401) { location.reload(); return; }
        if (res.status === 403) throw new Error('channel_disabled');
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const data = await res.json();
        if (mySeq === snapshotSeq) {
          snapshotFailStreak = 0;
          pendingFastRetryMs = 0;
          renderSnapshot(data, { reqStartEpoch: fetchStartEpoch, requestedConvId: reqConvIdAtFetch });
        }
      } catch (err) {
        if (mySeq !== snapshotSeq) return;
        const isChannelDisabled = String(err?.message || '') === 'channel_disabled';
        snapshotFailStreak += 1;
        // 首次瞬断或唤醒 4 秒宽限期内：静默快速重试，不弹断联黄条也不盲目全通道切换
        if (latestSnap && !isChannelDisabled && !isManualRetry && (snapshotFailStreak === 1 || (snapshotFailStreak === 2 && (Date.now() - lastResumeAt) < 4000))) {
          pendingFastRetryMs = 800;
          return;
        }
        // 连续失败 >= 2 次：先对当前通道做一次轻量 /api/ping 探活，避免在 5G 下因后端慢响应而盲测失效局域网
        if (latestSnap && !isChannelDisabled && !isManualRetry) {
          const curActiveUrl = String(apiBase || location.origin || '').replace(/\/+$/, '');
          const curKind = detectKindFromOrigin(curActiveUrl);
          const curProbe = curActiveUrl ? await probeEndpointLatency({ url: curActiveUrl, kind: curKind }, 1500) : null;
          if (mySeq !== snapshotSeq) return;
          if (curProbe && curProbe.ok) {
            $('status-dot').className = 'dot busy';
            syncChannelPillUi('connecting');
            if (snapshotFailStreak >= 3) {
              setConnBannerVisible(true, '电脑端响应较慢（任务仍在运行），正在自动重试…');
            }
            pendingFastRetryMs = 1500;
            return;
          }
        }
        const canRunFailover = isManualRetry || isChannelDisabled || !latestSnap || (Date.now() - lastFailoverAt) >= 30000;
        if (canRunFailover) {
          syncChannelPillUi('connecting');
          if ($('sub-meta')) {
            $('sub-meta').textContent = '连接中断 · 正在切换连接方式…';
            if (typeof getEffectiveDisplayConfig === 'function') {
              $('sub-meta').hidden = !getEffectiveDisplayConfig(latestSnap).showChannelMeta;
            }
          }
          if (latestSnap) {
            setConnBannerVisible(true, '与电脑端暂时断联（电脑上任务不受影响），正在尝试切换连接方式…');
          } else {
            renderModeEntryGate('正在自动尝试备用连接方式，也可直接点击已开启的方式立即进入：');
          }
          lastFailoverAt = Date.now();
          const switched = await tryFailoverEndpoint();
          if (mySeq !== snapshotSeq) return;
          if (switched && !navigatingAway) {
            try {
              const retryRes = await doFetch();
              if (mySeq !== snapshotSeq) return;
              if (retryRes.status === 401) { location.reload(); return; }
              if (retryRes.status === 403) throw new Error('channel_disabled');
              if (!retryRes.ok) throw new Error('HTTP ' + retryRes.status);
              const retryData = await retryRes.json();
              if (mySeq === snapshotSeq) {
                snapshotFailStreak = 0;
                pendingFastRetryMs = 0;
                renderSnapshot(retryData, { reqStartEpoch: fetchStartEpoch, requestedConvId: reqConvIdAtFetch });
              }
              return;
            } catch {}
          }
        }
        if (navigatingAway || mySeq !== snapshotSeq) return;
        $('status-dot').className = 'dot err';
        syncChannelPillUi('offline');
        if ($('sub-meta')) {
          $('sub-meta').textContent = '连接中断，点击可切换连接方式';
          if (typeof getEffectiveDisplayConfig === 'function') {
            $('sub-meta').hidden = !getEffectiveDisplayConfig(latestSnap).showChannelMeta;
          }
        }
        const fallbackHintEp = pickDirectFallbackHintEndpoint();
        const isCurrentQuickTunnel = String(apiBase || location.origin || '').toLowerCase().includes('.trycloudflare.com');
        if (latestSnap) {
          const bannerHint = isCurrentQuickTunnel
            ? (fallbackHintEp
                ? ('当前临时地址可能已在电脑更新/重启/休眠后失效（电脑上任务不受影响），建议点击「切换连接方式」切往 ' + formatKindLabel(fallbackHintEp.kind) + '，或回电脑端重新扫码')
                : '当前临时地址为一次性网址，电脑重启、更新或休眠后旧网址会失效（电脑上任务不受影响），请回电脑端「远程」重新扫码获取新地址')
            : (fallbackHintEp
                ? ('当前连接方式 (' + getActiveChannelLabel() + ') 已断开（电脑上任务不受影响），建议点击「切换连接方式」切往 ' + formatKindLabel(fallbackHintEp.kind))
                : '与电脑端暂时断联（电脑上任务不受影响），可点击重试或切换连接方式');
          setConnBannerVisible(true, bannerHint);
        } else {
          renderModeEntryGate('当前连接方式暂未连通，请点击下方已开启的方式直接进入：');
        }
      } finally {
        if (mySeq === snapshotSeq) {
          snapshotInflight = false;
          activeSnapAbort = null;
          if (typeof resetConnRetryButton === 'function') {
            resetConnRetryButton();
          } else {
            const retryBtnEl = $('conn-retry-btn');
            if (retryBtnEl) { retryBtnEl.disabled = false; retryBtnEl.textContent = '立即重试'; }
          }
          schedulePoll();
        }
      }
    }

    if ($('conn-retry-btn')) {
      $('conn-retry-btn').onclick = () => {
        const retryBtnEl = $('conn-retry-btn');
        if (retryBtnEl) { retryBtnEl.disabled = true; retryBtnEl.textContent = '重试中…'; }
        void fetchSnapshot({ manualRetry: true });
      };
    }
    if ($('conn-switch-btn')) {
      $('conn-switch-btn').onclick = () => {
        closeTopDrawers();
        openModeSwitcherSheet();
      };
    }

    function schedulePoll() {
      clearTimeout(pollTimer);
      if (document.hidden || navigatingAway) return;
      const ms = pendingFastRetryMs > 0 ? pendingFastRetryMs : (latestSnap?.busy ? 900 : 2500);
      pendingFastRetryMs = 0;
      pollTimer = setTimeout(fetchSnapshot, ms);
    }

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) {
        lastResumeAt = Date.now();
        void fetchSnapshot();
        if (typeof btwPanelOpen !== 'undefined' && btwPanelOpen && typeof btwComposeNew !== 'undefined' && !btwComposeNew && typeof activeBtwId !== 'undefined' && activeBtwId && typeof scheduleBtwPoll === 'function') {
          scheduleBtwPoll();
        }
        if (typeof agentsPanelOpen !== 'undefined' && agentsPanelOpen) {
          if (typeof ensureAgentsTickRunning === 'function') ensureAgentsTickRunning();
          if (typeof activeSubagentId !== 'undefined' && activeSubagentId && typeof scheduleAgentsSubPoll === 'function') {
            scheduleAgentsSubPoll();
          }
        }
      } else {
        invalidateInflightSnapshotPolls({ skipReschedule: true });
        if (typeof clearBtwPollTimer === 'function') clearBtwPollTimer();
        if (typeof clearAgentsTimers === 'function') clearAgentsTimers();
      }
    });
    window.addEventListener('pageshow', () => {
      lastResumeAt = Date.now();
      void fetchSnapshot();
    });
    window.addEventListener('online', () => {
      lastResumeAt = Date.now();
      snapshotFailStreak = 0;
      if (!document.hidden && !navigatingAway) void fetchSnapshot();
    });

    async function handleSheetListClick(e) {
      const btn = e?.target?.closest?.('.sheet-opt');
      if (!btn || !activeSheetState) return;
      const idx = Number(btn.getAttribute('data-idx'));
      const opt = activeSheetState.options[idx];
      if (!opt || opt.disabled) return;
      const onSelect = activeSheetState.onSelect;
      activeSheetState = null;
      closeSheet();
      if (opt && typeof onSelect === 'function') await onSelect(opt);
    }
    const sheetListEl = $('sheet-list');
    sheetListEl.onclick = handleSheetListClick;
    if (!(typeof EventTarget === 'function' && sheetListEl instanceof EventTarget) && typeof sheetListEl.addEventListener === 'function') {
      sheetListEl.addEventListener('click', handleSheetListClick);
    }
    function openSheet(title, options, onSelect) {
      configureSheetChrome({
        kind: 'generic',
        title,
        subText: '',
        showSpeed: false,
        onBack: null
      });
      const listEl = $('sheet-list');
      activeSheetState = { options, onSelect };
      listEl.innerHTML = options.map((o, idx) =>
        '<button class="sheet-opt' + (o.active ? ' active' : '') + (o.disabled ? ' disabled' : '') + '" data-idx="' + idx + '" type="button"' + (o.disabled ? ' disabled' : '') + '>' +
        '<span style="display:flex;flex-direction:column;align-items:flex-start;gap:2px;text-align:left">' +
        '<span>' + esc(o.label) + '</span>' +
        (o.sub ? '<span style="font-size:11.5px;color:var(--muted);font-weight:400;line-height:1.4">' + esc(o.sub) + '</span>' : '') +
        '</span>' +
        (o.active ? '<span>✓</span>' : '') + '</button>'
      ).join('');
      listEl.onclick = handleSheetListClick;
      $('sheet-backdrop').hidden = false;
      syncViewportHeight();
    }
    $('sheet-close').onclick = closeSheet;
    $('sheet-backdrop').onclick = (e) => {
      if (e.target === $('sheet-backdrop')) closeSheet();
    };

    const EFFORT_META = {
      low: { label: 'Low', short: 'Low', rank: 1 },
      medium: { label: 'Medium', short: 'Medium', rank: 2 },
      high: { label: 'High', short: 'High', rank: 3 },
      xhigh: { label: 'Extra High', short: 'Extra High', rank: 4 },
      max: { label: 'Max', short: 'Max', rank: 5 }
    };

    function parseClientModelVariant(rawLabelInput, rawModelIdInput) {
      const rawLabel = String(rawLabelInput || '').trim();
      const rawModelId = String(rawModelIdInput || '').trim();
      const idMatch = rawModelId.match(/^(.*?)-(xhigh|high|medium|low|max)$/i);
      const lblMatch = rawLabel.match(/^(.*?)\s*\((Extra\s+High|XHigh|High|Medium|Low|Max)\)\s*$/i);
      const rawEffort = idMatch
        ? idMatch[2].toLowerCase()
        : (lblMatch ? lblMatch[2].toLowerCase().replace(/\s+/g, '') : '');
      const effortKey = rawEffort === 'extrahigh' ? 'xhigh' : rawEffort;
      const baseModelId = idMatch
        ? idMatch[1].toLowerCase()
        : (rawModelId || (lblMatch ? lblMatch[1].trim() : rawLabel)).toLowerCase();
      const baseLabel = lblMatch ? lblMatch[1].trim() : rawLabel;
      const meta = EFFORT_META[effortKey] || { label: effortKey || rawLabel, short: effortKey || '', rank: 9 };
      return { rawLabel, rawModelId, baseModelId, baseLabel, effortKey, meta };
    }

    function pickPreferredGroupEffort(variants, defaultEffortKey) {
      if (!Array.isArray(variants) || !variants.length) return '';
      const activeVar = variants.find((v) => v.active);
      if (activeVar?.effortShort) return activeVar.effortShort;
      const defKey = String(defaultEffortKey || '').trim().toLowerCase();
      const byDef = defKey ? variants.find((v) => v.effortKey === defKey) : null;
      if (byDef?.effortShort) return byDef.effortShort;
      const byPref = variants.find((v) => v.effortKey === 'high')
        || variants.find((v) => v.effortKey === 'medium')
        || variants[variants.length - 1];
      return byPref?.effortShort || '';
    }

    function shortenOrchestratorSubLabel(baseLabel) {
      return String(baseLabel || '')
        .replace(/^Gemini\s+4\s+/i, '')
        .replace(/^Claude\s+/i, '')
        .trim() || String(baseLabel || '').trim();
    }

    function groupModelsByBaseId(modelOptions, currentModelLabel, orchestratorConfig) {
      const regularGroups = [];
      const regularMap = new Map();
      const rawOrchEntries = [];
      const curLblText = String(currentModelLabel || '').trim();
      const curIsOrch = Boolean(orchestratorConfig?.active || /^orchestrator\b/i.test(curLblText));

      for (const m of (modelOptions || [])) {
        if (!m || !m.label) continue;
        const rawLabel = String(m.label).trim();
        const rawModelId = String(m.modelId || '').trim();
        const isNewFlag = Boolean(m.isNew || /^new$/i.test(String(m.tagTitle || '').trim()));
        const isOrchItem = /orchestrator/i.test(rawModelId + ' ' + rawLabel);
        if (isOrchItem) {
          rawOrchEntries.push({
            label: rawLabel,
            modelId: rawModelId,
            isNew: isNewFlag,
            active: Boolean(m.selected || rawLabel === curLblText)
          });
          continue;
        }
        const parsed = parseClientModelVariant(rawLabel, rawModelId);
        const isActive = !curIsOrch && Boolean(m.selected || rawLabel === curLblText);

        if (!regularMap.has(parsed.baseModelId)) {
          const g = {
            baseModelId: parsed.baseModelId,
            baseLabel: parsed.baseLabel,
            active: false,
            isNew: false,
            isOrchestrator: false,
            hasSubModels: false,
            hasEffortChoice: false,
            variants: [],
            subModels: []
          };
          regularMap.set(parsed.baseModelId, g);
          regularGroups.push(g);
        }
        const grp = regularMap.get(parsed.baseModelId);
        if (isActive) grp.active = true;
        if (isNewFlag) grp.isNew = true;
        if (m.defaultEffort && !grp.defaultEffort) grp.defaultEffort = String(m.defaultEffort);
        grp.variants.push({
          label: rawLabel,
          modelId: rawModelId,
          effortKey: parsed.effortKey,
          effortLabel: parsed.meta.label,
          effortShort: parsed.meta.short,
          rank: parsed.meta.rank,
          active: isActive
        });
      }

      for (const grp of regularGroups) {
        grp.variants.sort((a, b) => a.rank - b.rank);
        grp.hasEffortChoice = grp.variants.length > 1;
        grp.summaryText = pickPreferredGroupEffort(grp.variants, grp.defaultEffort);
      }

      const explicitPlanners = (orchestratorConfig?.canSelectPlanner !== false && Array.isArray(orchestratorConfig?.planners))
        ? orchestratorConfig.planners.filter((p) => p && p.label && typeof p.value === 'number' && p.value > 0)
        : [];
      const hasMultiTierOrch = explicitPlanners.length > 0 || rawOrchEntries.length > 1;

      if (hasMultiTierOrch) {
        const primaryOrchModelId = String(
          orchestratorConfig?.orchestratorModelId ||
          rawOrchEntries.find((o) => o.active)?.modelId ||
          rawOrchEntries[0]?.modelId ||
          'gemini-pro-orchestrator-neon'
        );
        const subMap = new Map();
        const subModels = [];
        const resolveOrchModelIdForSlug = (baseId) => {
          const slugMatch = String(baseId || '').match(/(neon|argon|carbon|hydrogen)/i);
          const slug = slugMatch ? slugMatch[1].toLowerCase() : '';
          if (slug === 'carbon') {
            return rawOrchEntries.find((o) => /^gemini-pro-orchestrator$/i.test(o.modelId))?.modelId || primaryOrchModelId;
          }
          if (slug) {
            return rawOrchEntries.find((o) => o.modelId.toLowerCase().includes('orchestrator-' + slug))?.modelId || primaryOrchModelId;
          }
          return primaryOrchModelId;
        };

        if (explicitPlanners.length > 0) {
          const pickedPlannerId = String(orchestratorConfig?.pickedModelId || '').trim();
          const defaultPlannerId = String(orchestratorConfig?.defaultModelId || '').trim();
          for (const p of explicitPlanners) {
            const parsed = parseClientModelVariant(p.label, p.modelId);
            const isPlannerNew = Boolean(p.isNew || /^new$/i.test(String(p.tagTitle || '').trim()));
            const isPlannerActive = Boolean(curIsOrch && (p.selected || (pickedPlannerId && parsed.rawModelId === pickedPlannerId)));
            if (!subMap.has(parsed.baseModelId)) {
              const sm = {
                baseModelId: parsed.baseModelId,
                baseLabel: parsed.baseLabel,
                shortName: shortenOrchestratorSubLabel(parsed.baseLabel),
                isNew: false,
                active: false,
                hasEffortChoice: false,
                variants: []
              };
              subMap.set(parsed.baseModelId, sm);
              subModels.push(sm);
            }
            const sm = subMap.get(parsed.baseModelId);
            if (isPlannerNew) sm.isNew = true;
            if (isPlannerActive) sm.active = true;
            const dispTitle = 'Orchestrator · ' + sm.shortName + (parsed.meta.short ? (' (' + parsed.meta.short + ')') : '');
            sm.variants.push({
              label: dispTitle,
              modelId: resolveOrchModelIdForSlug(parsed.baseModelId),
              orchestrator: true,
              plannerModelId: parsed.rawModelId,
              plannerLabel: parsed.rawLabel,
              plannerValue: Number(p.value),
              effortKey: parsed.effortKey,
              effortLabel: parsed.meta.label,
              effortShort: parsed.meta.short,
              rank: parsed.meta.rank,
              isDefault: Boolean(defaultPlannerId && parsed.rawModelId === defaultPlannerId),
              active: isPlannerActive
            });
          }
        } else {
          // 无 orchestratorPlanners / orchestratorPick 时，严禁借常规模型伪造不可执行的推理强度选项，仅展示真实可直选的 Orchestrator 基座
          for (const oe of rawOrchEntries) {
            const slugM = oe.label.match(/Orchestrator\s*\(([^)]+)\)/i) || oe.modelId.match(/orchestrator-(neon|argon|carbon|hydrogen)/i);
            const famHint = slugM ? slugM[1].trim() : oe.label;
            subModels.push({
              baseModelId: oe.modelId || famHint.toLowerCase(),
              baseLabel: oe.label,
              shortName: famHint,
              isNew: Boolean(oe.isNew),
              active: Boolean(oe.active),
              hasEffortChoice: false,
              variants: [{
                label: oe.label,
                modelId: oe.modelId,
                orchestrator: false,
                effortKey: '',
                effortLabel: '',
                effortShort: '',
                rank: 1,
                active: Boolean(oe.active)
              }]
            });
          }
        }

        const PREFERRED_SUB_ORDER = ['neon', 'carbon', 'argon', 'opus', 'sonnet', 'hydrogen'];
        subModels.sort((a, b) => {
          const idxA = PREFERRED_SUB_ORDER.findIndex((k) => a.baseModelId.includes(k));
          const idxB = PREFERRED_SUB_ORDER.findIndex((k) => b.baseModelId.includes(k));
          const rA = idxA >= 0 ? idxA : 99;
          const rB = idxB >= 0 ? idxB : 99;
          return rA - rB;
        });
        for (const sm of subModels) {
          sm.variants.sort((a, b) => a.rank - b.rank);
          sm.hasEffortChoice = sm.variants.length > 1;
          sm.summaryText = pickPreferredGroupEffort(sm.variants);
        }

        const activeSub = subModels.find((sm) => sm.active) || subModels[0] || null;
        const activeSubVar = activeSub?.variants?.find((v) => v.active)
          || activeSub?.variants?.find((v) => v.isDefault)
          || activeSub?.variants?.find((v) => v.effortKey === 'high')
          || activeSub?.variants?.[activeSub.variants.length - 1]
          || null;
        const orchSummary = activeSub
          ? (activeSub.shortName + (activeSubVar?.effortShort ? (' · ' + activeSubVar.effortShort) : ''))
          : '';
        regularGroups.push({
          baseModelId: primaryOrchModelId,
          baseLabel: 'Orchestrator',
          active: Boolean(curIsOrch || rawOrchEntries.some((o) => o.active)),
          isNew: Boolean(orchestratorConfig?.isNew || rawOrchEntries.some((o) => o.isNew) || subModels.some((sm) => sm.isNew)),
          isOrchestrator: true,
          hasSubModels: subModels.length > 0,
          hasEffortChoice: false,
          summaryText: orchSummary,
          variants: [],
          subModels
        });
      } else if (rawOrchEntries.length === 1) {
        const singleOrch = rawOrchEntries[0];
        regularGroups.push({
          baseModelId: singleOrch.modelId || 'orchestrator',
          baseLabel: singleOrch.label,
          active: Boolean(singleOrch.active),
          isNew: Boolean(singleOrch.isNew),
          isOrchestrator: false,
          hasSubModels: false,
          hasEffortChoice: false,
          summaryText: '',
          variants: [{
            label: singleOrch.label,
            modelId: singleOrch.modelId,
            effortKey: '',
            effortLabel: singleOrch.label,
            effortShort: '',
            rank: 1,
            active: Boolean(singleOrch.active)
          }],
          subModels: []
        });
      }

      return regularGroups;
    }

    function applyModelSwitchLockToSnap(snapObj, lock) {
      if (!snapObj || typeof snapObj !== 'object' || !lock || !lock.model) return snapObj;
      const patched = { ...snapObj, model: lock.model };
      if (Array.isArray(snapObj.modelOptions)) {
        patched.modelOptions = snapObj.modelOptions.map((mo) => {
          if (!mo || typeof mo !== 'object') return mo;
          return {
            ...mo,
            selected: Boolean(
              (lock.selectedModelId && mo.modelId === lock.selectedModelId) ||
              (!lock.orchestrator && lock.model && mo.label === lock.model)
            )
          };
        });
      }
      if (snapObj.orchestratorConfig && typeof snapObj.orchestratorConfig === 'object') {
        const nextOrch = { ...snapObj.orchestratorConfig, active: Boolean(lock.orchestrator) };
        if (lock.orchestrator) {
          if (lock.plannerModelId) nextOrch.pickedModelId = lock.plannerModelId;
          if (lock.plannerValue > 0) nextOrch.pickedValue = lock.plannerValue;
          if (lock.selectedModelId) nextOrch.orchestratorModelId = lock.selectedModelId;
          if (Array.isArray(snapObj.orchestratorConfig.planners)) {
            nextOrch.planners = snapObj.orchestratorConfig.planners.map((pl) => {
              if (!pl || typeof pl !== 'object') return pl;
              return {
                ...pl,
                selected: Boolean(
                  (lock.plannerModelId && pl.modelId === lock.plannerModelId) ||
                  (lock.plannerValue > 0 && Number(pl.value) === lock.plannerValue)
                )
              };
            });
          }
        } else if (Array.isArray(snapObj.orchestratorConfig.planners)) {
          nextOrch.planners = snapObj.orchestratorConfig.planners.map((pl) => (pl && typeof pl === 'object' ? { ...pl, selected: false } : pl));
        }
        patched.orchestratorConfig = nextOrch;
      }
      return patched;
    }

    async function applyModelSelection(opt) {
      if (!opt) return;
      showToast('正在切换至 ' + opt.label + '…');
      try {
        const reqBody = {
          action: 'select-model',
          label: opt.label,
          modelId: opt.modelId
        };
        if (opt.orchestrator) {
          reqBody.orchestrator = true;
          if (opt.plannerModelId) reqBody.plannerModelId = opt.plannerModelId;
          if (opt.plannerLabel) reqBody.plannerLabel = opt.plannerLabel;
          if (opt.plannerValue) reqBody.plannerValue = opt.plannerValue;
          if (opt.effortKey) reqBody.effortKey = opt.effortKey;
        }
        const r = await apiAction(reqBody, { skipAutoRender: true });
        if (r?.ok) {
          const nextModelTitle = String(r.actionResult?.model || opt.label || '').trim();
          const selId = String(r.actionResult?.selectedModelId || opt.modelId || '').trim();
          const pId = String(r.actionResult?.plannerModelId || opt.plannerModelId || '').trim();
          const pVal = Number(r.actionResult?.plannerValue || opt.plannerValue || 0);
          const activeModelLockConvId = String(
            (typeof selectedConversationId === 'string' ? selectedConversationId : '') ||
            (latestSnap?.isNewConversation ? '__new__' : (latestSnap?.activeConversationId || latestSnap?.sessionId || ''))
          );
          recentModelSwitchLock = nextModelTitle
            ? {
                conversationId: activeModelLockConvId,
                model: nextModelTitle,
                selectedModelId: selId,
                orchestrator: Boolean(opt.orchestrator),
                plannerModelId: pId,
                plannerValue: pVal,
                until: Date.now() + 2500
              }
            : null;
          invalidateInflightSnapshotPolls();
          minAcceptableReqStartEpoch = Math.max(minAcceptableReqStartEpoch, ++clientSyncEpoch);
          if (r.snapshot && typeof renderSnapshot === 'function') {
            renderSnapshot(r.snapshot, { advanceFloorOnApply: true });
          } else {
            if (latestSnap && typeof latestSnap === 'object' && recentModelSwitchLock) {
              latestSnap = applyModelSwitchLockToSnap(latestSnap, recentModelSwitchLock);
            }
            if ($('model-inline-label') && nextModelTitle) {
              $('model-inline-label').textContent = nextModelTitle;
            }
          }
          if ($('model-inline-label') && nextModelTitle) {
            $('model-inline-label').textContent = nextModelTitle;
          }
          showToast('已切换到 ' + (nextModelTitle || opt.label));
        } else {
          showToast(r?.error || r?.actionResult?.error || '切换模型失败，请确认电脑端窗口在线后重试');
        }
      } catch (err) {
        showToast(humanizeRemoteError(err?.message, '切换模型失败，请确认电脑端窗口在线后重试'));
      }
    }

    function readConfiguredDefaultModelSpec() {
      let raw = null;
      if (typeof getCurrentServerUiPrefs === 'function') {
        raw = getCurrentServerUiPrefs()?.newChatDefaultModel ?? null;
      } else if (
        typeof remoteSettingsServerData !== 'undefined' &&
        remoteSettingsServerData?.uiPreferences &&
        Object.prototype.hasOwnProperty.call(remoteSettingsServerData.uiPreferences, 'newChatDefaultModel')
      ) {
        raw = remoteSettingsServerData.uiPreferences.newChatDefaultModel ?? null;
      } else {
        raw = latestSnap?.newChatDefaultModel ?? null;
      }
      if (!raw || typeof raw !== 'object') return null;
      const label = String(raw.label || '').trim();
      const modelId = String(raw.modelId || '').trim();
      const plannerModelId = String(raw.plannerModelId || '').trim();
      const plannerLabel = String(raw.plannerLabel || '').trim();
      const plannerValue = Number(raw.plannerValue || 0) || 0;
      if (!label && !modelId && !plannerModelId && !plannerLabel && plannerValue <= 0) return null;
      return {
        ...(label ? { label } : {}),
        ...(modelId ? { modelId } : {}),
        orchestrator: Boolean(raw.orchestrator),
        ...(plannerModelId ? { plannerModelId } : {}),
        ...(plannerLabel ? { plannerLabel } : {}),
        ...(plannerValue > 0 ? { plannerValue } : {})
      };
    }

    function resolveDefaultModelQuickSwitch(groups) {
      const spec = readConfiguredDefaultModelSpec();
      if (!spec) {
        return { configured: false, isCurrent: false, displayLabel: '', targetOpt: null };
      }
      const allVariants = [];
      for (const g of (Array.isArray(groups) ? groups : [])) {
        if (!g || typeof g !== 'object') continue;
        for (const v of (Array.isArray(g.variants) ? g.variants : [])) {
          if (v && typeof v === 'object') allVariants.push(v);
        }
        for (const sm of (Array.isArray(g.subModels) ? g.subModels : [])) {
          if (!sm || typeof sm !== 'object') continue;
          for (const v of (Array.isArray(sm.variants) ? sm.variants : [])) {
            if (v && typeof v === 'object') allVariants.push(v);
          }
        }
      }

      let matched = null;
      const specLabelLower = String(spec.label || '').trim().toLowerCase();
      const specModelIdLower = String(spec.modelId || '').trim().toLowerCase();
      const specPlannerModelIdLower = String(spec.plannerModelId || '').trim().toLowerCase();
      const specPlannerLabelLower = String(spec.plannerLabel || '').trim().toLowerCase();

      if (spec.orchestrator) {
        const orchVariants = allVariants.filter((v) => v.orchestrator === true);
        matched = (
          (specPlannerModelIdLower && orchVariants.find((v) => String(v.plannerModelId || '').trim().toLowerCase() === specPlannerModelIdLower)) ||
          (spec.plannerValue > 0 && orchVariants.find((v) => Number(v.plannerValue || 0) === spec.plannerValue)) ||
          (specPlannerLabelLower && orchVariants.find((v) => String(v.plannerLabel || '').trim().toLowerCase() === specPlannerLabelLower)) ||
          (specLabelLower && orchVariants.find((v) => String(v.label || '').trim().toLowerCase() === specLabelLower)) ||
          null
        );
        if (!matched) {
          const singleOrchVariants = allVariants.filter((v) => !v.orchestrator);
          matched = (
            (specModelIdLower && singleOrchVariants.find((v) => String(v.modelId || '').trim().toLowerCase() === specModelIdLower)) ||
            (specLabelLower && singleOrchVariants.find((v) => String(v.label || '').trim().toLowerCase() === specLabelLower)) ||
            null
          );
        }
      } else {
        const regularVariants = allVariants.filter((v) => !v.orchestrator);
        matched = (
          (specModelIdLower && regularVariants.find((v) => String(v.modelId || '').trim().toLowerCase() === specModelIdLower)) ||
          (specLabelLower && regularVariants.find((v) => String(v.label || '').trim().toLowerCase() === specLabelLower)) ||
          null
        );
      }

      if (matched) {
        return {
          configured: true,
          isCurrent: Boolean(matched.active),
          displayLabel: String(matched.label || spec.label || spec.plannerLabel || spec.modelId || '').trim(),
          targetOpt: matched
        };
      }

      const fallbackOpt = {
        label: spec.label || spec.plannerLabel || spec.modelId,
        modelId: spec.modelId || '',
        orchestrator: Boolean(spec.orchestrator),
        ...(spec.orchestrator ? {
          ...(spec.plannerModelId ? { plannerModelId: spec.plannerModelId } : {}),
          ...(spec.plannerLabel ? { plannerLabel: spec.plannerLabel } : {}),
          ...(spec.plannerValue > 0 ? { plannerValue: spec.plannerValue } : {})
        } : {})
      };
      const displayLabel = String(fallbackOpt.label || spec.modelId || '').trim();
      const displayLabelLower = displayLabel.toLowerCase();
      const curOrchActive = Boolean(latestSnap?.orchestratorConfig?.active);
      let isCurrent = false;
      if (spec.orchestrator) {
        isCurrent = curOrchActive && Boolean(
          (specPlannerModelIdLower && String(latestSnap?.orchestratorConfig?.pickedModelId || '').trim().toLowerCase() === specPlannerModelIdLower) ||
          (spec.plannerValue > 0 && Number(latestSnap?.orchestratorConfig?.pickedValue || 0) === spec.plannerValue) ||
          (displayLabelLower && String(latestSnap?.model || '').trim().toLowerCase() === displayLabelLower)
        );
      } else {
        isCurrent = !curOrchActive && Boolean(
          (specModelIdLower && String(latestSnap?.selectedModelId || '').trim().toLowerCase() === specModelIdLower) ||
          (displayLabelLower && String(latestSnap?.model || '').trim().toLowerCase() === displayLabelLower)
        );
      }
      return { configured: true, isCurrent, displayLabel, targetOpt: fallbackOpt };
    }

    function openModelPicker() {
      activeSheetState = null;
      const groups = groupModelsByBaseId(
        latestSnap?.modelOptions || [],
        latestSnap?.model || '',
        latestSnap?.orchestratorConfig || null
      );
      if (!groups.length) {
        showToast('未检测到可用模型列表');
        return;
      }
      const defaultSwitchInfo = resolveDefaultModelQuickSwitch(groups);
      const defaultRootSubText = defaultSwitchInfo.configured && defaultSwitchInfo.displayLabel
        ? ('默认：' + defaultSwitchInfo.displayLabel)
        : '';
      const defaultActionChrome = (defaultSwitchInfo.configured && defaultSwitchInfo.targetOpt)
        ? {
            showAction: true,
            actionDisabled: Boolean(defaultSwitchInfo.isCurrent),
            actionHtml: defaultSwitchInfo.isCurrent ? '已用默认' : '切到默认',
            actionVariant: 'primary',
            actionTitle: (defaultSwitchInfo.isCurrent ? '当前已使用默认模型：' : '一键切换到默认模型：') + defaultSwitchInfo.displayLabel,
            onActionClick: defaultSwitchInfo.isCurrent
              ? null
              : async (ev) => {
                  ev?.stopPropagation?.();
                  closeSheet();
                  await applyModelSelection(defaultSwitchInfo.targetOpt);
                }
          }
        : {
            showAction: true,
            actionDisabled: false,
            actionHtml: '设默认模型',
            actionVariant: 'secondary',
            actionTitle: '尚未配置默认模型方案，点击前往设置',
            onActionClick: (ev) => {
              ev?.stopPropagation?.();
              closeSheet();
              if (typeof openRemoteSettingsModal === 'function') {
                openRemoteSettingsModal('desktop');
                $('rset-card-new-chat-model')?.scrollIntoView?.({ block: 'nearest' });
              }
            }
          };
      configureSheetChrome({
        kind: 'model',
        title: '切换模型',
        subText: defaultRootSubText,
        showSpeed: false,
        ...defaultActionChrome,
        onBack: null
      });
      const listEl = $('sheet-list');
      const groupsHtml = '<div class="model-col-hdr">1. 选择模型</div>' + groups.map((g, gIdx) => {
        const hasNextStep = Boolean(g.hasSubModels || g.hasEffortChoice);
        const checkHtml = '<span class="model-opt-check">' + (g.active ? '✓' : '') + '</span>';
        const newBadge = g.isNew ? '<span class="mode-pill cur model-new-pill">New</span>' : '';
        const summaryHtml = g.summaryText
          ? (g.active
            ? '<span class="mode-pill cur">' + esc(g.summaryText) + '</span>'
            : '<span class="model-effort-hint">' + esc(g.summaryText) + '</span>')
          : '';
        const arrowHtml = hasNextStep ? '<span class="model-opt-arrow">›</span>' : '';
        const dividerHtml = (g.isOrchestrator && g.hasSubModels && gIdx > 0)
          ? '<div class="model-picker-divider" role="separator"></div>'
          : '';
        return dividerHtml
          + '<button class="sheet-opt' + (g.active ? ' active' : '') + '" data-group-idx="' + gIdx + '" type="button">'
          + '<span class="sheet-opt-left">'
          + '<span class="sheet-opt-top">' + checkHtml + '<span>' + esc(g.baseLabel) + '</span>' + newBadge + '</span>'
          + '</span>'
          + '<span class="sheet-opt-right">' + summaryHtml + arrowHtml + '</span>'
          + '</button>';
      }).join('');

      listEl.innerHTML =
        '<div class="sheet-stage-viewport">'
        + '<div id="sheet-stage-track" class="sheet-stage-track">'
        + '<div id="model-group-pane" class="sheet-stage-pane">' + groupsHtml + '</div>'
        + '<div id="model-submodel-pane" class="sheet-stage-pane" hidden></div>'
        + '<div id="model-effort-pane" class="sheet-stage-pane is-empty-col"></div>'
        + '</div>'
        + '</div>';

      const findPane = (id) => $(id) || listEl.querySelector?.('#' + id) || null;
      const readIdxAttr = (el, attrName, dsKey) => {
        if (!el) return NaN;
        const raw = el.getAttribute?.(attrName) ?? el.dataset?.[dsKey];
        return raw !== undefined && raw !== null && raw !== '' ? Number(raw) : NaN;
      };
      const clearSlidingInPane = (pane) => {
        pane?.querySelectorAll?.('.sheet-opt.sliding-out')?.forEach?.((el) => el.classList.remove('sliding-out'));
      };
      const scheduleDeferredPaneClear = (trackEl, clearFn) => {
        cancelDeferredStageCleanup();
        if (isDesktopLayout() || !trackEl || typeof trackEl.addEventListener !== 'function') {
          clearFn();
          return;
        }
        const myCleanSeq = stageCleanupSeq;
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          if (stageCleanupTimer) {
            clearTimeout(stageCleanupTimer);
            stageCleanupTimer = null;
          }
          try { trackEl.removeEventListener?.('transitionend', onEnd); } catch {}
          if (myCleanSeq === stageCleanupSeq) clearFn();
        };
        const onEnd = (ev) => {
          if (!ev || ev.target === trackEl) finish();
        };
        try { trackEl.addEventListener('transitionend', onEnd); } catch {}
        stageCleanupTimer = setTimeout(finish, 260);
      };
      const renderEffortOptionsHtml = (variants, gIdx, subIdx, colTitle) => {
        const hdr = '<div class="model-col-hdr">' + esc(colTitle || '推理强度') + '</div>';
        return hdr + variants.map((v, vIdx) =>
          '<button class="sheet-opt' + (v.active ? ' active' : '') + '" data-group-idx="' + gIdx + '"'
          + (Number.isInteger(subIdx) && subIdx >= 0 ? (' data-submodel-idx="' + subIdx + '"') : '')
          + ' data-variant-idx="' + vIdx + '" type="button">'
          + '<span class="sheet-opt-left">'
          + '<span class="sheet-opt-top"><span class="model-opt-check">' + (v.active ? '✓' : '') + '</span><span>' + esc(v.effortLabel) + '</span>' + (v.active ? '<span class="mode-pill cur">当前</span>' : '') + '</span>'
          + '</span>'
          + '<span class="sheet-opt-right"></span>'
          + '</button>'
        ).join('');
      };
      const resetToRootStage = () => {
        cancelDeferredStageCleanup();
        const trackEl = findPane('sheet-stage-track');
        const groupPane = findPane('model-group-pane');
        const subPane = findPane('model-submodel-pane');
        const effortPane = findPane('model-effort-pane');
        if (trackEl) {
          trackEl.classList.remove('step-effort');
          trackEl.classList.remove('step-submodel');
          trackEl.classList.remove('is-three-stage');
        }
        clearSlidingInPane(groupPane);
        scheduleDeferredPaneClear(trackEl, () => {
          if (subPane) {
            subPane.hidden = true;
            subPane.innerHTML = '';
          }
          if (effortPane) {
            effortPane.innerHTML = '';
            effortPane.classList.add('is-empty-col');
          }
        });
        configureSheetChrome({
          kind: 'model',
          title: '切换模型',
          subText: defaultRootSubText,
          showSpeed: false,
          ...defaultActionChrome,
          onBack: null
        });
      };
      const openOrchestratorSubmodelStage = (g, gIdx, grpBtn) => {
        cancelDeferredStageCleanup();
        const trackEl = findPane('sheet-stage-track');
        const groupPane = findPane('model-group-pane');
        const subPane = findPane('model-submodel-pane');
        const effortPane = findPane('model-effort-pane');
        clearSlidingInPane(groupPane);
        grpBtn?.classList?.add?.('sliding-out');
        if (subPane) {
          subPane.hidden = false;
          subPane.innerHTML = '<div class="model-col-hdr">2. Orchestrator 编排模型</div>' + g.subModels.map((sm, smIdx) => {
            const checkHtml = '<span class="model-opt-check">' + (sm.active ? '✓' : '') + '</span>';
            const newBadge = sm.isNew ? '<span class="mode-pill cur model-new-pill">New</span>' : '';
            const sumHtml = sm.summaryText
              ? (sm.active
                ? '<span class="mode-pill cur">' + esc(sm.summaryText) + '</span>'
                : '<span class="model-effort-hint">' + esc(sm.summaryText) + '</span>')
              : '';
            const arrowHtml = sm.hasEffortChoice ? '<span class="model-opt-arrow">›</span>' : '';
            return '<button class="sheet-opt' + (sm.active ? ' active' : '') + '" data-group-idx="' + gIdx + '" data-submodel-idx="' + smIdx + '" type="button">'
              + '<span class="sheet-opt-left">'
              + '<span class="sheet-opt-top">' + checkHtml + '<span>' + esc(sm.baseLabel) + '</span>' + newBadge + '</span>'
              + '</span>'
              + '<span class="sheet-opt-right">' + sumHtml + arrowHtml + '</span>'
              + '</button>';
          }).join('');
        }
        if (effortPane) {
          effortPane.innerHTML = '';
          effortPane.classList.add('is-empty-col');
        }
        if (trackEl) {
          trackEl.classList.remove('step-effort');
          trackEl.classList.add('is-three-stage');
          trackEl.classList.add('step-submodel');
        }
        configureSheetChrome({
          kind: 'model-submodel',
          title: 'Orchestrator',
          subText: '选择候选编排模型',
          showSpeed: false,
          ...defaultActionChrome,
          onBack: resetToRootStage
        });
      };

      listEl.onclick = async (e) => {
        const varBtn = e.target?.closest?.('[data-variant-idx]');
        if (varBtn) {
          const gIdx = readIdxAttr(varBtn, 'data-group-idx', 'groupIdx');
          const subIdx = readIdxAttr(varBtn, 'data-submodel-idx', 'submodelIdx');
          const vIdx = readIdxAttr(varBtn, 'data-variant-idx', 'variantIdx');
          const g = groups[gIdx];
          const v = (Number.isInteger(subIdx) && subIdx >= 0)
            ? g?.subModels?.[subIdx]?.variants?.[vIdx]
            : g?.variants?.[vIdx];
          closeSheet();
          if (v) await applyModelSelection(v);
          return;
        }
        const subBtn = e.target?.closest?.('[data-submodel-idx]');
        if (subBtn) {
          const gIdx = readIdxAttr(subBtn, 'data-group-idx', 'groupIdx');
          const subIdx = readIdxAttr(subBtn, 'data-submodel-idx', 'submodelIdx');
          const g = groups[gIdx];
          const sm = g?.subModels?.[subIdx];
          if (!g || !sm) return;
          if (!sm.hasEffortChoice) {
            closeSheet();
            if (sm.variants[0]) await applyModelSelection(sm.variants[0]);
            return;
          }
          cancelDeferredStageCleanup();
          const trackEl = findPane('sheet-stage-track');
          const subPane = findPane('model-submodel-pane');
          const effortPane = findPane('model-effort-pane');
          clearSlidingInPane(subPane);
          subBtn.classList?.add?.('sliding-out');
          if (effortPane) {
            effortPane.classList.remove('is-empty-col');
            effortPane.innerHTML = renderEffortOptionsHtml(sm.variants, gIdx, subIdx, '3. 推理强度');
          }
          if (trackEl) {
            trackEl.classList.remove('step-submodel');
            trackEl.classList.add('is-three-stage');
            trackEl.classList.add('step-effort');
          }
          configureSheetChrome({
            kind: 'model-orch-effort',
            title: sm.baseLabel,
            subText: 'Orchestrator · 选择推理强度',
            showSpeed: false,
            ...defaultActionChrome,
            onBack: () => {
              if (trackEl) {
                trackEl.classList.remove('step-effort');
                trackEl.classList.add('is-three-stage');
                trackEl.classList.add('step-submodel');
              }
              clearSlidingInPane(subPane);
              scheduleDeferredPaneClear(trackEl, () => {
                if (effortPane) {
                  effortPane.innerHTML = '';
                  effortPane.classList.add('is-empty-col');
                }
              });
              configureSheetChrome({
                kind: 'model-submodel',
                title: 'Orchestrator',
                subText: '选择候选编排模型',
                showSpeed: false,
                ...defaultActionChrome,
                onBack: resetToRootStage
              });
            }
          });
          return;
        }
        const grpBtn = e.target?.closest?.('[data-group-idx]');
        if (!grpBtn) return;
        const gIdx = readIdxAttr(grpBtn, 'data-group-idx', 'groupIdx');
        const g = groups[gIdx];
        if (!g) return;
        if (g.hasSubModels) {
          openOrchestratorSubmodelStage(g, gIdx, grpBtn);
          return;
        }
        if (!g.hasEffortChoice) {
          closeSheet();
          await applyModelSelection(g.variants[0]);
          return;
        }
        cancelDeferredStageCleanup();
        const trackEl = findPane('sheet-stage-track');
        const groupPane = findPane('model-group-pane');
        const subPane = findPane('model-submodel-pane');
        const effortPane = findPane('model-effort-pane');
        clearSlidingInPane(groupPane);
        grpBtn.classList?.add?.('sliding-out');
        if (subPane) {
          subPane.hidden = true;
          subPane.innerHTML = '';
        }
        if (effortPane) {
          effortPane.classList.remove('is-empty-col');
          effortPane.innerHTML = renderEffortOptionsHtml(g.variants, gIdx, -1, '2. 推理强度');
        }
        if (trackEl) {
          trackEl.classList.remove('is-three-stage');
          trackEl.classList.remove('step-submodel');
          trackEl.classList.add('step-effort');
        }
        configureSheetChrome({
          kind: 'model-effort',
          title: g.baseLabel,
          subText: '选择推理强度',
          showSpeed: false,
          ...defaultActionChrome,
          onBack: resetToRootStage
        });
      };
      $('sheet-backdrop').hidden = false;
    }

    const PERM_ICONS = {
      turbo: '<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><path d="M13 2L4 14h6l-1 8 9-12h-6l1-8z"/></svg>',
      auto: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><polyline points="9 12 11.2 14.2 15.5 10"/></svg>',
      default: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>',
      request_review: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6z"/><circle cx="12" cy="12" r="2.8"/></svg>',
      unknown: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>'
    };

    function resolvePermKey(rawKey, rawLabel) {
      const k = String(rawKey || '').trim().toLowerCase();
      if (k === 'turbo' || k === 'auto' || k === 'default' || k === 'request_review') return k;
      const lbl = String(rawLabel || '').trim().toLowerCase();
      if (!lbl) return 'unknown';
      if (/(?:turbo|无限|unrestricted)/i.test(lbl)) return 'turbo';
      if (/(?:request_review|review|请求审核|请求审查|审核|审查)/i.test(lbl)) return 'request_review';
      if (/(?:auto|自动)/i.test(lbl)) return 'auto';
      if (/(?:default|默认)/i.test(lbl)) return 'default';
      return 'unknown';
    }

    function syncPermInlineUi(rawKey, rawLabel) {
      const mode = resolvePermKey(rawKey, rawLabel);
      const displayLabel = String(rawLabel || '').trim() || ({ turbo: '无限', auto: '自动', default: '默认', request_review: '请求审核' }[mode]) || '权限';
      const btnEl = $('btn-perm-inline');
      if (btnEl) {
        if (btnEl.dataset) btnEl.dataset.permMode = mode;
        btnEl.setAttribute('data-perm-mode', mode);
        btnEl.setAttribute('aria-label', '切换权限预设：' + displayLabel);
      }
      const lblEl = $('perm-inline-label');
      if (lblEl) {
        lblEl.textContent = displayLabel;
      }
      const icoEl = $('perm-inline-icon');
      if (icoEl) {
        icoEl.className = 'perm-ico ' + mode;
        icoEl.setAttribute('data-perm-mode', mode);
        const svgHtml = PERM_ICONS[mode] || PERM_ICONS.unknown;
        if (icoEl.dataset.svgMode !== mode) {
          icoEl.innerHTML = svgHtml;
          icoEl.dataset.svgMode = mode;
        }
      }
    }

