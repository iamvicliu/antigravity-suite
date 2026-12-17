    function openDrawer() {
      const bdEl = $('drawer-backdrop');
      const drEl = $('drawer-panel');
      if (!bdEl || !drEl) return;
      bdEl.classList.remove('dragging');
      drEl.style.transform = '';
      bdEl.style.backgroundColor = '';
      bdEl.classList.add('open');
      syncSidebarA11y();
    }
    function closeDrawer() {
      const bdEl = $('drawer-backdrop');
      const drEl = $('drawer-panel');
      if (!bdEl || !drEl) return;
      bdEl.classList.remove('dragging', 'open');
      drEl.style.transform = '';
      bdEl.style.backgroundColor = '';
      syncSidebarA11y();
    }

    async function startNewConversationInProject(projectId, projectName) {
      const mySelEpoch = setUserSelectedProject(projectId, projectName);
      const pid = selectedProjectId;
      syncNewChatButtonUi(latestSnap);
      if (latestSnap) renderConversationList(latestSnap);
      if (!isLeftSidebarDocked()) closeDrawer();
      stickBottom = true;
      const myNavSeqSnapshot = lastNavActionSeq;
      const prevConvId = selectedConversationId;
      const prevDraftMeta = typeof loadNewDraftMeta === 'function' ? loadNewDraftMeta() : null;
      let prevModelForNewChat = null;
      if (latestSnap && !latestSnap.isNewConversation && latestSnap.sessionId && latestSnap.sessionId !== '__new__') {
        if (latestSnap.orchestratorConfig?.active === true) {
          const pickedPl = Array.isArray(latestSnap.orchestratorConfig.planners)
            ? latestSnap.orchestratorConfig.planners.find((p) => p && p.selected)
            : null;
          const selMo = Array.isArray(latestSnap.modelOptions) ? latestSnap.modelOptions.find((m) => m && m.selected) : null;
          prevModelForNewChat = {
            ...(latestSnap.model ? { label: latestSnap.model } : {}),
            ...(latestSnap.orchestratorConfig.orchestratorModelId || selMo?.modelId ? { modelId: latestSnap.orchestratorConfig.orchestratorModelId || selMo?.modelId } : {}),
            orchestrator: true,
            ...(pickedPl?.modelId || latestSnap.orchestratorConfig.pickedModelId ? { plannerModelId: pickedPl?.modelId || latestSnap.orchestratorConfig.pickedModelId } : {}),
            ...(pickedPl?.label || latestSnap.orchestratorConfig.pickedLabel ? { plannerLabel: pickedPl?.label || latestSnap.orchestratorConfig.pickedLabel } : {}),
            ...(Number(pickedPl?.value || latestSnap.orchestratorConfig.pickedValue || 0) > 0 ? { plannerValue: Number(pickedPl?.value || latestSnap.orchestratorConfig.pickedValue) } : {})
          };
        } else {
          const selMo = Array.isArray(latestSnap.modelOptions) ? latestSnap.modelOptions.find((m) => m && m.selected) : null;
          const lbl = String(selMo?.label || latestSnap.model || '').trim();
          const mid = String(selMo?.modelId || latestSnap.selectedModelId || '').trim();
          if (lbl || mid) {
            prevModelForNewChat = { ...(lbl ? { label: lbl } : {}), ...(mid ? { modelId: mid } : {}), orchestrator: false };
          }
        }
      }
      if (typeof saveNewDraftMeta === 'function') {
        saveNewDraftMeta({ projectId: pid || '', projectName: projectName || '', blankWorkspace: !pid });
      }
      clearConvAttachmentsUi('__new__');
      applySelectedConversation('__new__', { resetNewDraft: true });
      try {
        const payload = { action: 'new-conversation', isolated: true };
        if (pid) {
          payload.projectId = pid;
        } else {
          payload.blankWorkspace = true;
        }
        if (projectName) payload.projectName = projectName;
        if (prevModelForNewChat) payload.prevModelSelection = prevModelForNewChat;
        const r = await apiAction(payload);
        const isCurrentNav = mySelEpoch === selectedProjectEpoch && lastNavActionSeq === myNavSeqSnapshot + 1;
        if (r?.ok) {
          if (isCurrentNav) {
            clearConvAttachmentsUi('__new__');
            const nextNewId = String(r?.snapshot?.activeConversationId || r?.snapshot?.sessionId || '__new__');
            if (nextNewId !== '__new__') {
              applySelectedConversation(nextNewId, { resetNewDraft: false });
            }
            showToast(projectName ? ('已在「' + projectName + '」中新建对话') : '已新建空白对话');
          }
          return { ok: true, id: String(r?.snapshot?.activeConversationId || r?.snapshot?.sessionId || '__new__') };
        }
        const errMsg = r?.error || r?.actionResult?.error || '新建对话失败，请确认电脑端窗口已打开后重试';
        if (isCurrentNav) {
          if (typeof saveNewDraftMeta === 'function') saveNewDraftMeta(prevDraftMeta);
          applySelectedConversation(prevConvId);
          showToast(errMsg);
        }
        return { ok: false, error: errMsg };
      } catch (err) {
        const errMsg = humanizeRemoteError(err?.message, '新建对话失败，请确认电脑端窗口已打开后重试');
        if (mySelEpoch === selectedProjectEpoch && lastNavActionSeq === myNavSeqSnapshot + 1) {
          if (typeof saveNewDraftMeta === 'function') saveNewDraftMeta(prevDraftMeta);
          applySelectedConversation(prevConvId);
          showToast(errMsg);
        }
        return { ok: false, error: errMsg };
      }
    }

    function normalizeClientFolderEntryPath(rawVal) {
      let s = String(rawVal || '').trim();
      if (!s) return '';
      if (/^file:\/\//i.test(s)) {
        try {
          const u = new URL(s);
          s = decodeURIComponent(u.pathname || '');
        } catch {
          s = s.replace(/^file:\/\/+/i, '/');
        }
      }
      if (s.length > 1) s = s.replace(/\/+$/, '');
      return s;
    }

    const projBrowserState = {
      mode: 'create',
      editingProjectId: '',
      detailSeq: 0,
      detailLoading: false,
      detailLoaded: false,
      detailError: '',
      selectedFolders: [],
      userTouchedFolders: false,
      userTouchedName: false,
      dirLoadSeq: 0,
      currentPath: '',
      parentPath: null,
      showHidden: false,
      isGitRepo: false,
      existingProject: null,
      navFailedError: '',
      justCreatedButNavFailed: false,
      loading: false,
      submitting: false,
      browserExpanded: true,
      lastEntries: [],
      lastTruncated: false
    };

    function getClientParentDirPath(rawPath) {
      const norm = normalizeClientFolderEntryPath(rawPath);
      if (!norm || norm === '/') return '';
      const idx = norm.lastIndexOf('/');
      if (idx <= 0) return '';
      return norm.slice(0, idx);
    }

    function syncProjBrowserSectionUi() {
      const bodyEl = $('proj-modal-body');
      const secEl = $('proj-browser-section');
      const isEdit = projBrowserState.mode === 'edit';
      if (bodyEl && bodyEl.classList) {
        bodyEl.classList.toggle('is-edit-mode', isEdit);
      }
      if (secEl) {
        secEl.hidden = isEdit && !projBrowserState.browserExpanded;
      }
    }

    function isPathInSelectedFolders(candidatePath) {
      const norm = normalizeClientFolderEntryPath(candidatePath);
      if (!norm) return false;
      return projBrowserState.selectedFolders.some((f) => normalizeClientFolderEntryPath(f.path) === norm);
    }

    function addFolderToProjSelection(rawPath, isGitHint) {
      if (projBrowserState.mode === 'edit' && (projBrowserState.detailLoading || !projBrowserState.detailLoaded)) {
        showToast(projBrowserState.detailError || '正在读取项目完整目录配置，请稍候');
        return false;
      }
      const norm = normalizeClientFolderEntryPath(rawPath);
      if (!norm) return false;
      if (isPathInSelectedFolders(norm)) {
        showToast('该目录已在项目目录列表中');
        return false;
      }
      projBrowserState.userTouchedFolders = true;
      projBrowserState.selectedFolders.push({
        path: norm,
        isGitRepo: Boolean(isGitHint)
      });
      if (projBrowserState.mode === 'create') {
        const nameIn = $('proj-name-input');
        if (nameIn && !String(nameIn.value || '').trim()) {
          const baseSeg = norm.split('/').filter(Boolean).pop() || '';
          if (baseSeg) nameIn.value = baseSeg;
        }
      }
      renderProjModalSummary();
      renderProjSelectedFoldersBox();
      renderProjDirListEntries();
      syncCreateProjectSubmitUi();
      return true;
    }

    function removeFolderFromProjSelection(idx) {
      if (projBrowserState.mode === 'edit' && (projBrowserState.detailLoading || !projBrowserState.detailLoaded)) {
        showToast(projBrowserState.detailError || '正在读取项目完整目录配置，请稍候');
        return false;
      }
      const i = Number(idx);
      if (!Number.isInteger(i) || i < 0 || i >= projBrowserState.selectedFolders.length) return false;
      if (projBrowserState.mode === 'edit' && projBrowserState.selectedFolders.length <= 1) {
        showToast('至少需要保留 1 个有效的项目目录');
        return false;
      }
      projBrowserState.userTouchedFolders = true;
      projBrowserState.selectedFolders.splice(i, 1);
      renderProjModalSummary();
      renderProjSelectedFoldersBox();
      renderProjDirListEntries();
      syncCreateProjectSubmitUi();
      return true;
    }

    function renderProjSelectedFoldersBox() {
      const boxEl = $('proj-folders-box');
      if (!boxEl) return;
      const isEdit = projBrowserState.mode === 'edit';
      const list = projBrowserState.selectedFolders;
      if (isEdit && projBrowserState.detailLoading) {
        boxEl.innerHTML =
          '<div class="proj-folders-hdr"><span>已绑定项目目录 · 正在读取完整配置…</span></div>' +
          '<div class="proj-folders-hint">正在从电脑端读取该项目的全部绑定目录，读取完成前暂不可修改或保存，以防丢失多目录配置。</div>';
        return;
      }
      if (isEdit && !projBrowserState.detailLoaded) {
        const errMsg = projBrowserState.detailError || '读取项目完整目录配置失败，请重试';
        boxEl.innerHTML =
          '<div class="proj-folders-hdr" style="display:flex;align-items:center;justify-content:space-between;gap:8px">' +
            '<span>无法读取完整绑定目录</span>' +
            '<button id="proj-detail-retry-btn" class="proj-add-folder-btn" type="button">重新读取详情</button>' +
          '</div>' +
          '<div class="proj-folders-hint">' + esc(errMsg) + '（完整详情读取成功前已禁止保存，避免误删其他已绑定目录）</div>';
        return;
      }
      if (!isEdit && list.length === 0) {
        boxEl.innerHTML =
          '<div class="proj-folders-hdr"><span>多目录工作区（可选）</span></div>' +
          '<div class="proj-folders-hint">点击上方「＋ 加入项目目录」可连续添加多个文件夹；未手动加入时默认使用当前浏览目录创建项目。</div>';
        return;
      }
      const titleLabel = isEdit
        ? ('已绑定项目目录 (' + list.length + ') · 至少保留 1 个')
        : ('已选项目目录 (' + list.length + ')');
      const lockRemove = isEdit && list.length <= 1;
      const rowsHtml = list.map((item, idx) => {
        const primaryBadge = idx === 0 ? '<span class="proj-folder-primary-pill">主目录</span>' : '';
        const rmTitle = lockRemove ? '至少保留 1 个有效项目目录' : '移除此目录';
        return '<div class="proj-folder-chip" data-proj-folder-row="' + idx + '">' +
          '<span class="proj-icon">' + FOLDER_SM_SVG + '</span>' +
          '<span class="proj-folder-chip-path" title="' + esc(item.path) + '">' + esc(item.path) + '</span>' +
          primaryBadge +
          '<button class="proj-folder-rm-btn" data-rm-proj-folder="' + idx + '" type="button" title="' + esc(rmTitle) + '" aria-label="' + esc(rmTitle) + '"' + (lockRemove ? ' disabled' : '') + '>×</button>' +
          '</div>';
      }).join('');
      const addToggleHtml = isEdit
        ? ('<button id="proj-toggle-browser-btn" class="proj-folders-add-btn" type="button"' + (projBrowserState.submitting ? ' disabled' : '') + '>' +
            esc(projBrowserState.browserExpanded ? '收起目录浏览' : '＋ 添加目录') +
          '</button>')
        : '';
      boxEl.innerHTML =
        '<div class="proj-folders-hdr proj-folders-hdr-row"><span>' + esc(titleLabel) + '</span>' + addToggleHtml + '</div>' +
        '<div class="proj-folders-list">' + rowsHtml + '</div>';
    }

    function renderProjModalSummary() {
      const sumEl = $('proj-selected-summary');
      if (!sumEl) return;
      if (projBrowserState.mode === 'create' && projBrowserState.navFailedError && projBrowserState.existingProject) {
        sumEl.classList.add('is-warn');
        const exName = projBrowserState.existingProject.name || $('proj-name-input')?.value || '';
        const headline = projBrowserState.justCreatedButNavFailed
          ? ('项目「' + exName + '」已创建，但未成功进入新对话')
          : ('未能进入已有项目「' + exName + '」');
        sumEl.innerHTML =
          '<div><strong>' + esc(headline) + '</strong></div>' +
          '<div>原因：' + esc(projBrowserState.navFailedError) + '（请点击下方按钮重试进入已有项目）</div>' +
          '<div class="proj-summary-path">' + esc(projBrowserState.currentPath) + '</div>';
        return;
      }
      sumEl.classList.remove('is-warn');
      const repoBadge = projBrowserState.isGitRepo ? 'Git 仓库' : '普通目录';
      const isEdit = projBrowserState.mode === 'edit';
      const canShowLinkedHint = !isEdit && projBrowserState.existingProject && (
        projBrowserState.selectedFolders.length === 0 ||
        (projBrowserState.selectedFolders.length === 1 &&
          normalizeClientFolderEntryPath(projBrowserState.selectedFolders[0]?.path) === normalizeClientFolderEntryPath(projBrowserState.currentPath))
      );
      const linkedHint = canShowLinkedHint
        ? (' · 已关联项目「' + projBrowserState.existingProject.name + '」')
        : '';
      const curPath = projBrowserState.currentPath;
      const alreadyAdded = Boolean(curPath && isPathInSelectedFolders(curPath));
      const editDetailNotReady = isEdit && (projBrowserState.detailLoading || !projBrowserState.detailLoaded);
      const addDisabled = !curPath || alreadyAdded || projBrowserState.submitting || editDetailNotReady;
      const addLabel = alreadyAdded ? '✓ 已在目录列表' : '＋ 加入项目目录';
      sumEl.innerHTML =
        '<div class="proj-summary-top">' +
          '<span><strong>当前浏览目录</strong> (' + esc(repoBadge + linkedHint) + ')</span>' +
          '<button id="proj-add-folder-btn" class="proj-add-folder-btn" type="button"' + (addDisabled ? ' disabled' : '') + '>' + esc(addLabel) + '</button>' +
        '</div>' +
        '<div class="proj-summary-path">' + esc(curPath || '正在读取电脑目录…') + '</div>';
    }

    function syncCreateProjectSubmitUi() {
      const submitBtn = $('proj-create-submit');
      if (!submitBtn) return;
      const typedName = String($('proj-name-input')?.value || '').trim();
      const isEdit = projBrowserState.mode === 'edit';
      if (isEdit) {
        if (projBrowserState.submitting) {
          submitBtn.disabled = true;
          submitBtn.textContent = '正在保存项目设置…';
          return;
        }
        if (projBrowserState.detailLoading) {
          submitBtn.disabled = true;
          submitBtn.textContent = '正在加载项目设置…';
          return;
        }
        if (!projBrowserState.detailLoaded) {
          submitBtn.disabled = true;
          submitBtn.textContent = '项目详情读取失败，无法保存';
          return;
        }
        const hasValidFolders = projBrowserState.selectedFolders.length >= 1;
        submitBtn.disabled = !hasValidFolders || !typedName;
        submitBtn.textContent = '保存项目设置';
        return;
      }
      const ex = projBrowserState.existingProject;
      const effectiveCount = projBrowserState.selectedFolders.length;
      const matchesExisting = Boolean(
        effectiveCount <= 1 &&
        ex &&
        typedName &&
        typedName.toLowerCase() === String(ex.name || '').toLowerCase() &&
        (!effectiveCount || normalizeClientFolderEntryPath(projBrowserState.selectedFolders[0]?.path) === normalizeClientFolderEntryPath(projBrowserState.currentPath))
      );
      if (projBrowserState.submitting) {
        submitBtn.disabled = true;
        submitBtn.textContent = (projBrowserState.navFailedError && matchesExisting)
          ? '正在重试进入项目…'
          : '正在创建并打开项目…';
        return;
      }
      const hasPath = Boolean(effectiveCount > 0 || projBrowserState.currentPath);
      submitBtn.disabled = !hasPath || !typedName;
      if (matchesExisting) {
        submitBtn.textContent = (projBrowserState.navFailedError ? '重试进入已有项目「' : '进入已有项目「') + ex.name + '」';
      } else if (effectiveCount > 1) {
        submitBtn.textContent = '创建多目录项目 (' + effectiveCount + ' 个目录) 并进入对话';
      } else {
        submitBtn.textContent = '创建项目并进入对话';
      }
    }

    function renderProjDirListEntries() {
      const listEl = $('proj-dir-list');
      if (!listEl) return;
      const entries = Array.isArray(projBrowserState.lastEntries) ? projBrowserState.lastEntries : [];
      if (!entries.length) {
        if (!projBrowserState.currentPath) return;
        listEl.innerHTML = renderPanelStateHtml({
          icon: EMPTY_FOLDER_ICON_SVG,
          compact: true,
          title: '当前目录下暂无子文件夹',
          desc: '可直接用当前目录创建项目，或点击上方「＋ 新建文件夹」'
        });
        return;
      }
      const isEdit = projBrowserState.mode === 'edit';
      const editNotReady = isEdit && (projBrowserState.detailLoading || !projBrowserState.detailLoaded);
      listEl.innerHTML = entries.map((d) => {
        const gitTag = d.isGitRepo ? '<span class="proj-tag git">Git</span>' : '';
        const linkedTag = d.existingProjectName ? ('<span class="proj-tag linked">已关联: ' + esc(d.existingProjectName) + '</span>') : '';
        const added = isPathInSelectedFolders(d.path);
        const addDisabled = added || projBrowserState.submitting || editNotReady;
        return '<div class="proj-dir-row">' +
          '<button class="proj-dir-item" data-dir-path="' + esc(d.path) + '" type="button">' +
            '<span class="proj-icon">' + FOLDER_SM_SVG + '</span>' +
            '<span class="proj-dir-label">' + esc(d.name) + '</span>' +
            '<span class="proj-dir-badges">' + gitTag + linkedTag + '</span>' +
            '<span style="color:var(--muted);font-size:13px">›</span>' +
          '</button>' +
          '<button class="proj-dir-inline-add' + (added ? ' is-added' : '') + '" data-inline-add-dir="' + esc(d.path) + '" data-inline-add-git="' + (d.isGitRepo ? '1' : '0') + '" type="button"' + (addDisabled ? ' disabled' : '') + '>' +
            (added ? '✓ 已绑定' : '＋ 添加') +
          '</button>' +
        '</div>';
      }).join('') + (projBrowserState.lastTruncated ? '<div style="text-align:center;font-size:11.5px;color:var(--muted);padding:4px 0">仅显示前 300 个子目录，可输入路径精确定位</div>' : '');
    }

    function renderDirBrowserData(data) {
      projBrowserState.currentPath = String(data?.path || '');
      projBrowserState.parentPath = data?.parentPath || null;
      projBrowserState.isGitRepo = Boolean(data?.isGitRepo);
      projBrowserState.existingProject = data?.existingProject || null;
      projBrowserState.navFailedError = '';
      projBrowserState.justCreatedButNavFailed = false;
      projBrowserState.showHidden = Boolean(data?.showHidden);
      projBrowserState.lastEntries = Array.isArray(data?.entries) ? data.entries : [];
      projBrowserState.lastTruncated = Boolean(data?.truncated);

      const pathIn = $('proj-path-input');
      if (pathIn) pathIn.value = projBrowserState.currentPath;
      const upBtn = $('proj-up-btn');
      if (upBtn) upBtn.disabled = !projBrowserState.parentPath || projBrowserState.loading;
      const hidBtn = $('proj-hidden-btn');
      if (hidBtn) hidBtn.classList.toggle('active', projBrowserState.showHidden);

      const rootsEl = $('proj-roots');
      if (rootsEl) {
        const roots = Array.isArray(data?.roots) ? data.roots : [];
        rootsEl.innerHTML = roots.map((r) => {
          const isCur = projBrowserState.currentPath === r.path;
          return '<button class="proj-root-pill' + (isCur ? ' active' : '') + '" data-root-path="' + esc(r.path) + '" type="button">' + esc(r.label) + '</button>';
        }).join('');
      }

      renderProjDirListEntries();
      renderProjModalSummary();
      renderProjSelectedFoldersBox();

      syncCreateProjectSubmitUi();
    }

    async function loadHostDirListing(targetPath, opts = {}) {
      const myDirSeq = ++projBrowserState.dirLoadSeq;
      projBrowserState.loading = true;
      const listEl = $('proj-dir-list');
      if (listEl && (!listEl.children.length || listEl.querySelector?.('.empty-state-card'))) {
        listEl.innerHTML = renderSkeletonRowsHtml(5);
      }
      try {
        const params = [];
        if (targetPath !== undefined && targetPath !== null && String(targetPath).trim()) {
          params.push('path=' + encodeURIComponent(String(targetPath).trim()));
        }
        if (projBrowserState.showHidden) params.push('showHidden=1');
        const q = '/api/fs/dirs' + (params.length ? ('?' + params.join('&')) : '');
        const res = await fetchWithTimeout((apiBase || '') + q, { headers: authHeaders(), cache: 'no-store' }, 5000);
        if (myDirSeq !== projBrowserState.dirLoadSeq) return false;
        if (res.status === 401) { location.reload(); return false; }
        const data = await res.json().catch(() => null);
        if (!res.ok || !data || data.ok === false) {
          throw new Error(data?.error || ('读取目录失败 (HTTP ' + res.status + ')'));
        }
        projBrowserState.loading = false;
        renderDirBrowserData(data);
        return data;
      } catch (err) {
        if (myDirSeq !== projBrowserState.dirLoadSeq) return false;
        projBrowserState.loading = false;
        const readableErr = humanizeRemoteError(err?.message, '读取电脑目录失败，请检查电脑端连接后重试', { context: 'file' });
        if (!opts?.silentError) {
          if (listEl && !projBrowserState.currentPath) {
            listEl.innerHTML = renderPanelStateHtml({
              isError: true,
              compact: true,
              title: '无法读取电脑目录',
              desc: readableErr,
              actionId: 'proj-dir-retry',
              actionLabel: '重新加载'
            });
            const retryBtn = $('proj-dir-retry');
            if (retryBtn) retryBtn.onclick = () => { void loadHostDirListing(targetPath); };
          }
          showToast(readableErr);
        }
        syncCreateProjectSubmitUi();
        return false;
      }
    }

    async function addHostPathDirectFromInput() {
      const val = String($('proj-path-input')?.value || '').trim();
      if (!val) {
        showToast('请先输入要添加的电脑目录路径');
        $('proj-path-input')?.focus?.();
        return false;
      }
      const data = await loadHostDirListing(val);
      if (!data || !data.path) return false;
      return addFolderToProjSelection(data.path, Boolean(data.isGitRepo));
    }

    async function openCreateProjectModal() {
      const backdrop = $('proj-modal-backdrop');
      if (!backdrop) return;
      if (typeof isLeftSidebarDocked === 'function' && !isLeftSidebarDocked() && typeof closeDrawer === 'function') closeDrawer();
      projBrowserState.mode = 'create';
      projBrowserState.editingProjectId = '';
      projBrowserState.detailSeq++;
      projBrowserState.detailLoading = false;
      projBrowserState.detailLoaded = false;
      projBrowserState.detailError = '';
      projBrowserState.selectedFolders = [];
      projBrowserState.userTouchedFolders = false;
      projBrowserState.userTouchedName = false;
      projBrowserState.navFailedError = '';
      projBrowserState.justCreatedButNavFailed = false;
      projBrowserState.browserExpanded = true;
      const titleEl = $('proj-modal-title');
      if (titleEl) titleEl.textContent = '新建项目 · 选择电脑目录';
      $('proj-modal-dialog')?.setAttribute?.('aria-label', '新建项目');
      if ($('proj-mkdir-row')) $('proj-mkdir-row').hidden = true;
      if ($('proj-mkdir-input')) $('proj-mkdir-input').value = '';
      if ($('proj-name-input')) $('proj-name-input').value = '';
      backdrop.hidden = false;
      syncProjBrowserSectionUi();
      resetModalSheetShift();
      syncViewportHeight();
      renderProjModalSummary();
      renderProjSelectedFoldersBox();
      syncCreateProjectSubmitUi();
      const initialPath = projBrowserState.currentPath || '';
      await loadHostDirListing(initialPath);
    }

    async function loadEditProjectDetail(projectId, initialBrowseHint) {
      const pid = String(projectId || '').trim();
      const backdrop = $('proj-modal-backdrop');
      if (!pid || !backdrop) return false;
      const myDetailSeq = ++projBrowserState.detailSeq;
      projBrowserState.detailLoading = true;
      projBrowserState.detailLoaded = false;
      projBrowserState.detailError = '';
      renderProjModalSummary();
      renderProjSelectedFoldersBox();
      syncCreateProjectSubmitUi();

      let browseSeedPath = String(initialBrowseHint || projBrowserState.currentPath || '').trim();
      try {
        const detRes = await fetchWithTimeout((apiBase || '') + '/api/projects/detail?id=' + encodeURIComponent(pid), {
          headers: authHeaders(),
          cache: 'no-store'
        }, 4000);
        if (detRes.status === 401) { location.reload(); return false; }
        const detJson = await detRes.json().catch(() => null);
        if (backdrop.hidden || myDetailSeq !== projBrowserState.detailSeq || projBrowserState.mode !== 'edit' || projBrowserState.editingProjectId !== pid) {
          return false;
        }
        if (!detRes.ok || !detJson?.ok || !detJson.project) {
          throw new Error(detJson?.error || ('读取项目详情失败 (HTTP ' + detRes.status + ')'));
        }
        const authFolders = Array.isArray(detJson.project.folders) && detJson.project.folders.length
          ? detJson.project.folders.map((f) => ({ path: normalizeClientFolderEntryPath(f.path), isGitRepo: Boolean(f.isGitRepo) })).filter((f) => f.path)
          : (Array.isArray(detJson.project.folderPaths) ? detJson.project.folderPaths.map((p) => ({ path: normalizeClientFolderEntryPath(p), isGitRepo: false })).filter((f) => f.path) : []);
        if (!authFolders.length) {
          throw new Error('该项目未包含有效的绑定目录，无法安全编辑');
        }
        projBrowserState.detailLoading = false;
        projBrowserState.detailLoaded = true;
        projBrowserState.detailError = '';
        projBrowserState.selectedFolders = authFolders;
        const primaryParent = getClientParentDirPath(authFolders[0].path);
        const hintParent = browseSeedPath ? getClientParentDirPath(browseSeedPath) : '';
        const targetSeed = primaryParent || hintParent || '';
        if (detJson.project.name && $('proj-name-input') && !projBrowserState.userTouchedName) {
          $('proj-name-input').value = String(detJson.project.name);
        }
        renderProjModalSummary();
        renderProjSelectedFoldersBox();
        syncCreateProjectSubmitUi();
        const loadedParent = targetSeed ? await loadHostDirListing(targetSeed, { silentError: true }) : false;
        if (!loadedParent && !backdrop.hidden && myDetailSeq === projBrowserState.detailSeq && projBrowserState.mode === 'edit') {
          await loadHostDirListing('', { silentError: true });
        }
        return true;
      } catch (err) {
        if (backdrop.hidden || myDetailSeq !== projBrowserState.detailSeq || projBrowserState.mode !== 'edit' || projBrowserState.editingProjectId !== pid) {
          return false;
        }
        const readableErr = humanizeRemoteError(err?.message, '读取项目完整目录配置失败，请重试');
        projBrowserState.detailLoading = false;
        projBrowserState.detailLoaded = false;
        projBrowserState.detailError = readableErr;
        projBrowserState.selectedFolders = [];
        renderProjModalSummary();
        renderProjSelectedFoldersBox();
        syncCreateProjectSubmitUi();
        showToast(readableErr);
        return false;
      }
    }

    async function openEditProjectModal(projectId) {
      const pid = String(projectId || '').trim();
      if (!pid || isNonProjectBucket(pid)) return;
      const backdrop = $('proj-modal-backdrop');
      if (!backdrop) return;
      if (typeof isLeftSidebarDocked === 'function' && !isLeftSidebarDocked() && typeof closeDrawer === 'function') closeDrawer();
      const snapProj = (Array.isArray(latestSnap?.projects) ? latestSnap.projects : []).find((p) => p && p.id === pid) || null;
      const browseHintRaw = (Array.isArray(snapProj?.workspacePaths) && snapProj.workspacePaths[0]) || snapProj?.path || '';
      const browseHint = normalizeClientFolderEntryPath(browseHintRaw);
      projBrowserState.mode = 'edit';
      projBrowserState.editingProjectId = pid;
      projBrowserState.detailLoading = true;
      projBrowserState.detailLoaded = false;
      projBrowserState.detailError = '';
      // 严禁在权威详情接口成功返回前用仅含 path 主目录的快照残留初始化可保存目录列表，彻底防止漏读或失败时误删其他已绑定目录
      projBrowserState.selectedFolders = [];
      projBrowserState.userTouchedFolders = false;
      projBrowserState.userTouchedName = false;
      projBrowserState.navFailedError = '';
      projBrowserState.justCreatedButNavFailed = false;
      projBrowserState.browserExpanded = false;
      const titleEl = $('proj-modal-title');
      if (titleEl) titleEl.textContent = '编辑项目设置';
      $('proj-modal-dialog')?.setAttribute?.('aria-label', '编辑项目设置');
      if ($('proj-mkdir-row')) $('proj-mkdir-row').hidden = true;
      if ($('proj-mkdir-input')) $('proj-mkdir-input').value = '';
      if ($('proj-name-input')) $('proj-name-input').value = String(snapProj?.name || '');
      backdrop.hidden = false;
      syncProjBrowserSectionUi();
      resetModalSheetShift();
      syncViewportHeight();
      await loadEditProjectDetail(pid, browseHint);
    }

    function closeCreateProjectModal() {
      projBrowserState.detailSeq++;
      projBrowserState.dirLoadSeq++;
      const backdrop = $('proj-modal-backdrop');
      if (backdrop && backdrop.contains(document.activeElement)) {
        try { document.activeElement.blur(); } catch {}
      }
      if (backdrop) backdrop.hidden = true;
      resetModalSheetShift();
      syncViewportHeight();
    }

    async function createNewSubdirInModal() {
      const nameIn = $('proj-mkdir-input');
      const dirName = String(nameIn?.value || '').trim();
      if (!dirName) {
        showToast('请输入新文件夹名称');
        nameIn?.focus?.();
        return;
      }
      try {
        const res = await fetchWithTimeout((apiBase || '') + '/api/fs/mkdir', {
          method: 'POST',
          headers: authHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ parentPath: projBrowserState.currentPath, name: dirName })
        }, 5000);
        if (res.status === 401) { location.reload(); return; }
        const data = await res.json().catch(() => null);
        if (!res.ok || !data || data.ok === false) {
          throw new Error(data?.error || '创建文件夹失败');
        }
        if (nameIn) nameIn.value = '';
        if ($('proj-mkdir-row')) $('proj-mkdir-row').hidden = true;
        showToast(data.existed ? ('已进入文件夹「' + data.name + '」') : ('已创建文件夹「' + data.name + '」'));
        await loadHostDirListing(data.path);
      } catch (err) {
        showToast(err?.message || '创建文件夹失败');
      }
    }

    async function submitCreateProjectModal() {
      if (projBrowserState.submitting) return;
      const projectName = String($('proj-name-input')?.value || '').trim();
      if (!projectName) {
        showToast('请输入项目名称');
        return;
      }

      if (projBrowserState.mode === 'edit') {
        if (projBrowserState.detailLoading || !projBrowserState.detailLoaded) {
          showToast(projBrowserState.detailError || '正在加载项目完整目录配置，完成前暂不可保存');
          return;
        }
        const editPid = String(projBrowserState.editingProjectId || '').trim();
        const folderPaths = projBrowserState.selectedFolders
          .map((f) => normalizeClientFolderEntryPath(f.path))
          .filter(Boolean);
        if (!editPid) {
          showToast('缺少目标项目 ID');
          return;
        }
        if (!folderPaths.length) {
          showToast('请至少保留 1 个有效的项目目录');
          return;
        }
        projBrowserState.submitting = true;
        syncCreateProjectSubmitUi();
        const editStartEpoch = ++clientSyncEpoch;
        invalidateInflightSnapshotPolls();
        try {
          const res = await fetchWithTimeout((apiBase || '') + '/api/projects/update', {
            method: 'POST',
            headers: authHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({
              id: editPid,
              name: projectName,
              folderPaths,
              targetId: currentTargetId || undefined
            })
          }, 8000);
          if (res.status === 401) { location.reload(); return; }
          const data = await res.json().catch(() => null);
          if (!res.ok || !data || data.ok === false) {
            throw new Error(data?.error || ('保存项目设置失败 (HTTP ' + res.status + ')'));
          }
          const updatedName = String(data.project?.name || projectName).trim();
          const updatedPaths = Array.isArray(data.project?.workspacePaths) && data.project.workspacePaths.length
            ? data.project.workspacePaths
            : folderPaths;
          if (latestSnap && Array.isArray(latestSnap.projects)) {
            for (const p of latestSnap.projects) {
              if (p && p.id === editPid) {
                p.name = updatedName;
                p.workspacePaths = updatedPaths.slice();
                p.path = updatedPaths[0] || '';
                p.workspacePath = updatedPaths[0] || '';
              }
            }
            if (latestSnap.currentProjectId === editPid) {
              latestSnap.currentProjectName = updatedName;
              latestSnap.currentWorkspacePaths = updatedPaths.slice();
              latestSnap.currentProjectPath = updatedPaths[0] || '';
            }
          }
          if (getEffectiveSelectedProject(latestSnap).id === editPid) {
            setUserSelectedProject(editPid, updatedName);
          }
          let appliedEditSnap = false;
          if (data.snapshot) {
            appliedEditSnap = renderSnapshot(data.snapshot, {
              reqStartEpoch: editStartEpoch,
              advanceFloorOnApply: true
            });
            if (appliedEditSnap) invalidateInflightSnapshotPolls();
          }
          if (!appliedEditSnap && latestSnap) {
            renderConversationList(latestSnap);
            syncNewChatButtonUi(latestSnap);
            if ($('conv-project-badge') && latestSnap.currentProjectId === editPid) {
              $('conv-project-badge').textContent = updatedName;
            }
          }
          closeCreateProjectModal();
          showToast('已保存项目「' + updatedName + '」设置');
        } catch (err) {
          showToast(err?.message || '保存项目设置失败');
        } finally {
          projBrowserState.submitting = false;
          syncCreateProjectSubmitUi();
          if (!snapshotInflight) schedulePoll();
        }
        return;
      }

      const explicitPaths = projBrowserState.selectedFolders
        .map((f) => normalizeClientFolderEntryPath(f.path))
        .filter(Boolean);
      const fallbackSingle = String(projBrowserState.currentPath || '').trim();
      const folderPaths = explicitPaths.length > 0 ? explicitPaths : (fallbackSingle ? [fallbackSingle] : []);
      const folderPath = folderPaths[0] || '';
      if (!folderPaths.length) {
        showToast('请先选择项目目录');
        return;
      }
      projBrowserState.submitting = true;
      syncCreateProjectSubmitUi();
      const createStartEpoch = ++clientSyncEpoch;
      const createSelEpochBefore = selectedProjectEpoch;
      const myNavSeq = ++lastNavActionSeq;
      invalidateInflightSnapshotPolls();
      try {
        const ex = (
          folderPaths.length === 1 &&
          projBrowserState.existingProject &&
          normalizeClientFolderEntryPath(folderPaths[0]) === normalizeClientFolderEntryPath(projBrowserState.currentPath)
        ) ? projBrowserState.existingProject : null;
        const forceNew = Boolean(ex && ex.name && projectName.toLowerCase() !== String(ex.name).toLowerCase());
        const res = await fetchWithTimeout((apiBase || '') + '/api/projects', {
          method: 'POST',
          headers: authHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            folderPath,
            folderPaths,
            name: projectName,
            forceNew,
            existingProjectId: (!forceNew && ex?.id) ? ex.id : undefined,
            targetId: currentTargetId || undefined
          })
        }, 8000);
        if (res.status === 401) { location.reload(); return; }
        const data = await res.json().catch(() => null);
        if (!res.ok || !data || data.ok === false) {
          throw new Error(data?.error || ('创建项目失败 (HTTP ' + res.status + ')'));
        }
        const createdName = data.project?.name || projectName;
        const createdId = String(data.project?.id || ex?.id || '').trim();
        const navFailed = (data.navOk === false) || Boolean(data.navResult && data.navResult.ok === false);
        let didSetCreatedSelection = false;
        if (!navFailed && createdId && selectedProjectEpoch === createSelEpochBefore) {
          setUserSelectedProject(createdId, createdName);
          didSetCreatedSelection = true;
        }
        if (!navFailed && myNavSeq === lastNavActionSeq) {
          clearConvAttachmentsUi('__new__');
          const createdTargetConvId = String(data?.snapshot?.activeConversationId || data?.snapshot?.sessionId || '__new__');
          if (createdTargetConvId === '__new__' && typeof saveNewDraftMeta === 'function') {
            saveNewDraftMeta({ projectId: createdId, projectName: createdName, blankWorkspace: !createdId });
          }
          applySelectedConversation(createdTargetConvId, { resetNewDraft: createdTargetConvId === '__new__' });
        }
        let appliedCreateSnap = false;
        if (data.snapshot && myNavSeq === lastNavActionSeq) {
          appliedCreateSnap = renderSnapshot(data.snapshot, {
            reqStartEpoch: createStartEpoch,
            advanceFloorOnApply: true
          });
          if (appliedCreateSnap) invalidateInflightSnapshotPolls();
        }
        if (!appliedCreateSnap) {
          if (didSetCreatedSelection) {
            syncNewChatButtonUi(latestSnap);
            if (latestSnap) renderConversationList(latestSnap);
          }
          if (!data.snapshot) void fetchSnapshot();
        }
        if (navFailed) {
          const reason = String(data.navError || data.navResult?.error || '桌面端未能进入新对话').trim();
          projBrowserState.existingProject = { id: createdId, name: createdName };
          projBrowserState.navFailedError = reason;
          projBrowserState.justCreatedButNavFailed = !data.alreadyExists;
          emptyProjectsExpanded = true;
          if (latestSnap) renderConversationList(latestSnap, { forceList: true, skipNotifications: true });
          const nameIn = $('proj-name-input');
          if (nameIn) nameIn.value = createdName;
          renderProjModalSummary();
          showToast(
            data.alreadyExists
              ? ('未能进入已有项目「' + createdName + '」：' + reason)
              : ('项目「' + createdName + '」已创建，但未成功进入对话：' + reason + '（可点击重试进入）')
          );
          return;
        }
        projBrowserState.navFailedError = '';
        projBrowserState.justCreatedButNavFailed = false;
        closeCreateProjectModal();
        if (!isLeftSidebarDocked()) closeDrawer();
        stickBottom = true;
        showToast(data.alreadyExists ? ('已进入项目「' + createdName + '」') : ('已创建并进入项目「' + createdName + '」'));
      } catch (err) {
        showToast(err?.message || '创建项目失败');
      } finally {
        projBrowserState.submitting = false;
        syncCreateProjectSubmitUi();
        if (myNavSeq === lastNavActionSeq && !snapshotInflight) schedulePoll();
      }
    }

    const newProjMiniBtn = $('btn-new-project');
    if (newProjMiniBtn) newProjMiniBtn.addEventListener('click', () => { void openCreateProjectModal(); });
    $('proj-modal-close')?.addEventListener('click', closeCreateProjectModal);
    $('proj-modal-backdrop')?.addEventListener('click', (e) => {
      if (e.target === $('proj-modal-backdrop')) closeCreateProjectModal();
    });
    $('proj-roots')?.addEventListener('click', (e) => {
      const btn = e.target?.closest?.('.proj-root-pill');
      const target = btn?.getAttribute?.('data-root-path');
      if (target) void loadHostDirListing(target);
    });
    $('proj-dir-list')?.addEventListener('click', (e) => {
      const inlineAddBtn = e.target?.closest?.('[data-inline-add-dir]');
      if (inlineAddBtn) {
        if (!inlineAddBtn.disabled && !inlineAddBtn.hasAttribute?.('disabled')) {
          const addPath = inlineAddBtn.getAttribute('data-inline-add-dir');
          const addGit = inlineAddBtn.getAttribute('data-inline-add-git') === '1';
          if (addPath) addFolderToProjSelection(addPath, addGit);
        }
        return;
      }
      const btn = e.target?.closest?.('.proj-dir-item');
      const target = btn?.getAttribute?.('data-dir-path');
      if (target) void loadHostDirListing(target);
    });
    $('proj-up-btn')?.addEventListener('click', () => {
      if (projBrowserState.parentPath) void loadHostDirListing(projBrowserState.parentPath);
    });
    $('proj-hidden-btn')?.addEventListener('click', () => {
      projBrowserState.showHidden = !projBrowserState.showHidden;
      void loadHostDirListing(projBrowserState.currentPath || '');
    });
    $('proj-mkdir-toggle')?.addEventListener('click', () => {
      const row = $('proj-mkdir-row');
      if (!row) return;
      row.hidden = !row.hidden;
      if (!row.hidden) $('proj-mkdir-input')?.focus?.();
    });
    function bindSafeImeEnter(el, onEnter, opts) {
      if (!el || typeof el.addEventListener !== 'function') return;
      let imeComposing = false;
      el.addEventListener('compositionstart', () => { imeComposing = true; });
      el.addEventListener('compositionend', () => { imeComposing = false; });
      el.addEventListener('keydown', (e) => {
        if (imeComposing || e.isComposing || e.keyCode === 229) return;
        if (e.key !== 'Enter') return;
        const needMod = typeof opts?.requireMod === 'function' ? Boolean(opts.requireMod()) : Boolean(opts?.requireMod);
        if (needMod) {
          if (!(e.metaKey || e.ctrlKey)) return;
        } else if (opts?.allowShiftNewline && e.shiftKey) {
          return;
        }
        e.preventDefault();
        onEnter(e);
      });
    }

    $('proj-mkdir-confirm')?.addEventListener('click', () => { void createNewSubdirInModal(); });
    bindSafeImeEnter($('proj-mkdir-input'), () => { void createNewSubdirInModal(); });
    $('proj-path-go')?.addEventListener('click', () => {
      const val = String($('proj-path-input')?.value || '').trim();
      if (val) void loadHostDirListing(val);
    });
    $('proj-path-add')?.addEventListener('click', () => {
      void addHostPathDirectFromInput();
    });
    bindSafeImeEnter($('proj-path-input'), () => {
      const val = String($('proj-path-input')?.value || '').trim();
      if (val) void loadHostDirListing(val);
    });
    $('proj-name-input')?.addEventListener('input', () => {
      projBrowserState.userTouchedName = true;
      const typedName = String($('proj-name-input')?.value || '').trim();
      const ex = projBrowserState.existingProject;
      if (projBrowserState.navFailedError && (!ex || typedName.toLowerCase() !== String(ex.name || '').toLowerCase())) {
        projBrowserState.navFailedError = '';
        projBrowserState.justCreatedButNavFailed = false;
        renderProjModalSummary();
      }
      syncCreateProjectSubmitUi();
    });
    $('proj-selected-summary')?.addEventListener('click', (e) => {
      const addBtn = e.target?.closest?.('#proj-add-folder-btn');
      if (addBtn && !addBtn.disabled && !addBtn.hasAttribute?.('disabled') && projBrowserState.currentPath) {
        addFolderToProjSelection(projBrowserState.currentPath, projBrowserState.isGitRepo);
      }
    });
    $('proj-folders-box')?.addEventListener('click', (e) => {
      const retryDetBtn = e.target?.closest?.('#proj-detail-retry-btn');
      if (retryDetBtn && projBrowserState.mode === 'edit' && projBrowserState.editingProjectId) {
        void loadEditProjectDetail(projBrowserState.editingProjectId);
        return;
      }
      const toggleBrowserBtn = e.target?.closest?.('#proj-toggle-browser-btn');
      if (toggleBrowserBtn && projBrowserState.mode === 'edit') {
        projBrowserState.browserExpanded = !projBrowserState.browserExpanded;
        syncProjBrowserSectionUi();
        renderProjSelectedFoldersBox();
        if (projBrowserState.browserExpanded) {
          if (!projBrowserState.currentPath) {
            const seed = getClientParentDirPath(projBrowserState.selectedFolders[0]?.path) || '';
            void loadHostDirListing(seed, { silentError: false });
          }
          const secEl = $('proj-browser-section');
          if (secEl && typeof secEl.scrollIntoView === 'function') {
            try { secEl.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); } catch {}
          }
        }
        return;
      }
      const rmBtn = e.target?.closest?.('[data-rm-proj-folder]');
      if (rmBtn && !rmBtn.disabled && !rmBtn.hasAttribute?.('disabled')) {
        removeFolderFromProjSelection(rmBtn.getAttribute('data-rm-proj-folder'));
      }
    });
    $('proj-create-submit')?.addEventListener('click', () => { void submitCreateProjectModal(); });

    $('btn-sort-projects')?.addEventListener('click', () => {
      if (convViewMode !== 'projects') return;
      setProjectSortMode(!projSortMode);
    });

    let lastReturnViewMode = (convViewMode === 'recent' ? 'recent' : 'projects');
    let convLongPressState = null;
    let suppressNextConvClick = false;

    function findConvByIdAny(cid) {
      const targetId = String(cid || '').trim();
      if (!targetId) return null;
      const fromActive = getMergedConversations(latestSnap).find((x) => x && x.id === targetId);
      if (fromActive) return fromActive;
      const fromArchived = archivedConvsCache.find((x) => x && x.id === targetId);
      if (fromArchived) return fromArchived;
      if (latestSnap && String(latestSnap.sessionId || '') === targetId) {
        return {
          id: targetId,
          title: latestSnap.title || targetId.slice(0, 8),
          projectId: latestSnap.currentProjectId || 'ungrouped',
          projectName: latestSnap.currentProjectName || '未归属项目',
          pinned: false,
          archived: Boolean(latestSnap.isArchived),
          updatedAt: Date.now()
        };
      }
      return null;
    }

    function invalidateArchivedAfterMutation(cid, action = '') {
      archivedLoadEpoch += 1;
      archivedViewLoading = false;
      archivedViewLoadingMore = false;
      if (cid && action === 'remove') {
        archivedConvsCache = archivedConvsCache.filter((x) => x && x.id !== cid);
      }
    }

    async function loadArchivedConversations(opts = {}) {
      const explicitCursor = typeof opts.cursor === 'string' ? opts.cursor.trim() : '';
      const isAppend = Boolean(!opts.reset && (opts.append || explicitCursor));
      const reqCursor = isAppend ? (explicitCursor || archivedNextCursor) : '';
      if (isAppend && !reqCursor) return null;
      if (!opts.force) {
        if (isAppend && (archivedViewLoading || archivedViewLoadingMore)) return null;
        if (!isAppend && archivedViewLoading) return null;
      }
      const myEpoch = isAppend ? archivedLoadEpoch : (++archivedLoadEpoch);
      const myReqSeq = ++archivedStartedReqSeq;
      if (isAppend) {
        archivedViewLoadingMore = true;
        archivedViewError = '';
      } else {
        archivedViewLoading = true;
        archivedViewLoadingMore = false;
        archivedViewError = '';
        archivedViewWarning = '';
        archivedViewPartial = false;
        archivedNextCursor = '';
      }
      if (convViewMode === 'archived' && latestSnap) {
        renderConversationList(latestSnap, { forceList: true, skipNotifications: true });
      }
      try {
        const reqUrl = '/api/conversations?archived=1&limit=0' + (reqCursor ? ('&cursor=' + encodeURIComponent(reqCursor)) : '');
        const data = await fetchPagedConversations(reqUrl);
        if (myEpoch !== archivedLoadEpoch || myReqSeq !== archivedStartedReqSeq) {
          return { stale: true, ignored: true };
        }
        if (!data || data.ok === false) {
          throw new Error(data?.error || '读取已归档对话失败');
        }
        const incoming = Array.isArray(data.conversations) ? data.conversations.map((c) => ({ ...c, archived: true })) : [];
        const mergedMap = new Map();
        if (isAppend) {
          for (const prev of archivedConvsCache) {
            if (prev && prev.id) mergedMap.set(prev.id, prev);
          }
        }
        for (const item of incoming) {
          if (!item || !item.id) continue;
          const prev = mergedMap.get(item.id);
          mergedMap.set(item.id, prev ? { ...prev, ...item, archived: true } : item);
        }
        archivedConvsCache = Array.from(mergedMap.values()).sort((a, b) => (
          ((Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0)) || String(a.id).localeCompare(String(b.id))
        ));
        archivedNextCursor = String(data.nextCursor || '').trim();
        archivedViewPartial = Boolean(data.partial || data.truncated || archivedNextCursor);
        archivedViewWarning = archivedViewPartial
          ? String(data.warning || '部分已归档对话未能完整拉取，可点击继续加载或重试')
          : '';
        archivedConvsTotal = Math.max(archivedConvsCache.length, Number(data.total) || 0);
        archivedViewLoadedOnce = true;
        archivedViewError = '';
        syncArchiveBadgeUi(latestSnap);
        return { ok: true, count: archivedConvsCache.length, nextCursor: archivedNextCursor };
      } catch (err) {
        if (myEpoch !== archivedLoadEpoch || myReqSeq !== archivedStartedReqSeq) {
          return { stale: true, ignored: true };
        }
        const errMsg = humanizeRemoteError(err?.message, '读取已归档对话失败，请重试');
        if (isAppend) {
          archivedViewPartial = true;
          archivedViewWarning = errMsg;
          if (!archivedNextCursor && reqCursor) archivedNextCursor = reqCursor;
        } else {
          archivedViewError = errMsg;
        }
        if (opts.toastOnError !== false) showToast(errMsg);
        return { ok: false, error: errMsg };
      } finally {
        if (myReqSeq === archivedStartedReqSeq && myEpoch === archivedLoadEpoch) {
          archivedViewLoading = false;
          archivedViewLoadingMore = false;
          if (latestSnap) renderConversationList(latestSnap, { forceList: true, skipNotifications: true });
        }
      }
    }

    function enterArchivedView() {
      if (convViewMode !== 'archived') {
        lastReturnViewMode = convViewMode === 'recent' ? 'recent' : 'projects';
      }
      convViewMode = 'archived';
      if (projSortMode) projSortMode = false;
      closeConvActionMenu();
      if (typeof resetConvSearchAndRestoreList === 'function' && convSearchQuery.trim()) {
        resetConvSearchAndRestoreList(false);
      }
      syncConvTabsUi();
      void loadArchivedConversations({ force: true });
    }

    function exitArchivedView(targetMode) {
      convViewMode = (targetMode === 'recent' || targetMode === 'projects') ? targetMode : (lastReturnViewMode || 'projects');
      saveConvUiPrefs();
      closeConvActionMenu();
      syncConvTabsUi();
      if (latestSnap) renderConversationList(latestSnap, { forceList: true, skipNotifications: true });
    }

    function buildConvMenuItemsHtml(c) {
      const isArch = Boolean(c?.archived);
      const cidAttr = esc(c.id);
      const copyIdBtnHtml = '<button class="conv-menu-item" data-conv-act="copy-id" data-cid="' + cidAttr + '" type="button">' + CONV_COPY_ID_SVG + '<span>复制会话 ID</span></button>';
      if (isArch) {
        return '<button class="conv-menu-item accent-item" data-conv-act="unarchive" data-cid="' + cidAttr + '" type="button">' + CONV_RESTORE_SVG + '<span>恢复到原项目</span></button>' +
          '<button class="conv-menu-item" data-conv-act="rename" data-cid="' + cidAttr + '" type="button">' + CONV_EDIT_SVG + '<span>重命名</span></button>' +
          copyIdBtnHtml +
          '<div class="conv-menu-divider"></div>' +
          '<button class="conv-menu-item danger-item" data-conv-act="delete" data-cid="' + cidAttr + '" type="button">' + CONV_TRASH_SVG + '<span>彻底删除…</span></button>';
      }
      const folderItemHtml = remoteEnableConversationFolders
        ? '<button class="conv-menu-item" data-conv-act="assign-folder" data-cid="' + cidAttr + '" type="button">' + FOLDER_ICON_SVG + '<span>加入文件夹…</span></button>'
        : '';
      return '<button class="conv-menu-item" data-conv-act="rename" data-cid="' + cidAttr + '" type="button">' + CONV_EDIT_SVG + '<span>重命名</span></button>' +
        '<button class="conv-menu-item" data-conv-act="toggle-pin" data-cid="' + cidAttr + '" type="button">' + CONV_PIN_OUTLINE_SVG + '<span>' + (c.pinned ? '取消置顶' : '置顶对话') + '</span></button>' +
        '<button class="conv-menu-item" data-conv-act="toggle-unread" data-cid="' + cidAttr + '" type="button">' + (c.unread ? (CONV_MARK_READ_SVG + '<span>标为已读</span>') : (CONV_MARK_UNREAD_SVG + '<span>标记未读</span>')) + '</button>' +
        folderItemHtml +
        copyIdBtnHtml +
        '<button class="conv-menu-item" data-conv-act="archive" data-cid="' + cidAttr + '" type="button">' + CONV_ARCHIVE_SVG + '<span>归档对话…</span></button>' +
        '<div class="conv-menu-divider"></div>' +
        '<button class="conv-menu-item danger-item" data-conv-act="delete" data-cid="' + cidAttr + '" type="button">' + CONV_TRASH_SVG + '<span>彻底删除…</span></button>';
    }

    let convDialogSeq = 0;

    function openConvDialogBackdrop(kind) {
      const bd = $('conv-dialog-backdrop');
      if (!bd) return null;
      const token = String(++convDialogSeq);
      bd.classList.remove('is-sheet-bottom', 'is-org-sheet');
      bd.dataset.kind = kind;
      bd.dataset.dialogToken = token;
      return { bd, token };
    }

    function closeConvDialog(expectedToken) {
      const bd = $('conv-dialog-backdrop');
      if (!bd) return;
      if (expectedToken !== undefined && expectedToken !== null && bd.dataset.dialogToken !== String(expectedToken)) return;
      if (bd.contains(document.activeElement)) {
        try { document.activeElement.blur(); } catch {}
      }
      bd.hidden = true;
      bd.innerHTML = '';
      bd.classList.remove('is-sheet-bottom', 'is-org-sheet');
      delete bd.dataset.kind;
      delete bd.dataset.dialogToken;
    }

    function closeConvActionMenu() {
      const hadMenu = Boolean(openMenuConvId);
      openMenuConvId = '';
      const pop = $('conv-popover');
      if (pop) {
        pop.hidden = true;
        pop.innerHTML = '';
      }
      const bd = $('conv-dialog-backdrop');
      if (bd && bd.dataset.kind === 'sheet') {
        closeConvDialog();
      }
      if (hadMenu) {
        $('conv-list')?.querySelectorAll?.('.conv-row-wrap.menu-open')?.forEach?.((el) => el.classList.remove('menu-open'));
      }
    }

    function openConvActionMenu(conv, anchorEl, clientPt) {
      if (!conv || !conv.id) return;
      openMenuConvId = conv.id;
      $('conv-list')?.querySelectorAll?.('.conv-row-wrap')?.forEach?.((el) => {
        el.classList.toggle('menu-open', el.getAttribute('data-row-cid') === conv.id);
      });

      const usePopover = isDesktopLayout() && isDesktopPointerFineEnv();
      if (!usePopover) {
        const pop = $('conv-popover');
        if (pop) { pop.hidden = true; pop.innerHTML = ''; }
        const opened = openConvDialogBackdrop('sheet');
        if (!opened) return;
        const bd = opened.bd;
        bd.classList.add('is-sheet-bottom');
        bd.innerHTML =
          '<div class="conv-action-sheet" role="dialog" aria-modal="true" aria-label="对话操作菜单">' +
            '<div class="conv-sheet-grab"></div>' +
            '<div class="conv-sheet-head">' +
              '<div class="conv-sheet-title">' + esc(conv.title || conv.id) + '</div>' +
              '<div class="conv-sheet-sub">' + esc(conv.projectName || '未归属项目') + (conv.archived ? ' · 已归档' : '') + '</div>' +
            '</div>' +
            buildConvMenuItemsHtml(conv) +
            '<div class="conv-menu-divider"></div>' +
            '<button class="conv-menu-item" data-conv-dialog-close="1" type="button" style="justify-content:center;color:var(--muted);font-weight:600">取消</button>' +
          '</div>';
        bd.hidden = false;
        return;
      }

      const pop = $('conv-popover');
      if (!pop) return;
      pop.innerHTML = buildConvMenuItemsHtml(conv);
      pop.hidden = false;
      const popW = pop.offsetWidth || 210;
      const popH = pop.offsetHeight || 230;
      const vw = window.innerWidth || 1024;
      const vh = window.innerHeight || 768;
      let left = 240;
      let top = 160;
      if (clientPt && Number.isFinite(clientPt.x) && Number.isFinite(clientPt.y)) {
        left = clientPt.x + 4;
        top = clientPt.y + 4;
      } else if (anchorEl && typeof anchorEl.getBoundingClientRect === 'function') {
        const rect = anchorEl.getBoundingClientRect();
        left = rect.right + 6;
        top = rect.top - 4;
        if (left + popW > vw - 10) {
          left = Math.max(10, rect.left - popW - 6);
        }
      }
      left = Math.min(Math.max(10, left), Math.max(10, vw - popW - 10));
      top = Math.min(Math.max(10, top), Math.max(10, vh - popH - 10));
      pop.style.left = left + 'px';
      pop.style.top = top + 'px';
    }

    async function postConversationApi(endpoint, payload, timeoutMs = 8000) {
      const res = await fetchWithTimeout((apiBase || '') + endpoint, {
        method: 'POST',
        headers: authHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          ...(payload && typeof payload === 'object' ? payload : {}),
          targetId: currentTargetId || undefined,
          clientId
        })
      }, timeoutMs);
      if (res.status === 401) { location.reload(); return null; }
      const data = await res.json().catch(() => null);
      if (!res.ok || !data || data.ok === false) {
        const err = new Error(data?.error || ('操作失败 (HTTP ' + res.status + ')'));
        err.data = data;
        err.status = res.status;
        throw err;
      }
      return data;
    }

    function applyLocalConvPatch(cid, patch) {
      if (extraConvMap.has(cid)) {
        const prev = extraConvMap.get(cid);
        if (prev) extraConvMap.set(cid, { ...prev, ...patch });
      }
      if (latestSnap && Array.isArray(latestSnap.conversations)) {
        for (const item of latestSnap.conversations) {
          if (item && item.id === cid) Object.assign(item, patch);
        }
      }
      let touchedArchived = false;
      for (const item of archivedConvsCache) {
        if (item && item.id === cid) {
          Object.assign(item, patch);
          touchedArchived = true;
        }
      }
      if (touchedArchived) invalidateArchivedAfterMutation(cid, 'patch');
      const cachedRec = clientConvSnapCache.get(cid);
      if (cachedRec?.snap && typeof patch.title === 'string') {
        cachedRec.snap.title = patch.title;
      }
      if (latestSnap && String(latestSnap.sessionId || '') === cid && typeof patch.title === 'string') {
        latestSnap.title = patch.title;
        if ($('conv-title')) $('conv-title').textContent = patch.title;
      }
    }

    function buildClearedDraftSnap(snap, removedId, forceDraft = false) {
      const base = (snap && typeof snap === 'object') ? snap : {};
      const filteredConvs = Array.isArray(base.conversations)
        ? base.conversations.filter((x) => x && x.id !== removedId)
        : [];
      const pointsToRemoved = Boolean(
        forceDraft ||
        !snap ||
        String(base.sessionId || '') === removedId ||
        String(base.activeConversationId || '') === removedId
      );
      if (!pointsToRemoved) {
        return { ...base, conversations: filteredConvs };
      }
      return {
        ...base,
        ok: true,
        sessionId: '__new__',
        activeConversationId: '__new__',
        isNewConversation: true,
        isArchived: false,
        isolated: true,
        title: '新对话',
        busy: false,
        messages: [],
        totalMessages: 0,
        historySource: 'dom',
        contextBadge: '--%',
        contextPanel: null,
        pendingPrompts: [],
        pendingApprovals: [],
        conversations: filteredConvs
      };
    }

    async function switchAwayFromRemovedConv(removedId, fallbackSnap) {
      clientConvSnapCache.delete(removedId);
      extraConvMap.delete(removedId);
      if (typeof quotesByConv !== 'undefined') {
        const qKey = typeof getConvAttachKey === 'function' ? getConvAttachKey(removedId) : (String(removedId || '__default__').trim() || '__default__');
        quotesByConv.delete(qKey);
        try {
          if (typeof QUOTE_SESSION_PREFIX === 'string') {
            sessionStorage.removeItem(QUOTE_SESSION_PREFIX + qKey);
          }
        } catch {}
      }
      try {
        if (localStorage.getItem(CONV_ID_LOCAL_KEY) === removedId) {
          localStorage.removeItem(CONV_ID_LOCAL_KEY);
        }
      } catch {}
      if (activeMsgSessionId === removedId) {
        activeMsgSessionId = '';
      }
      if (latestSnap && Array.isArray(latestSnap.conversations)) {
        latestSnap.conversations = latestSnap.conversations.filter((x) => x && x.id !== removedId);
      }
      const safeFallbackSnap = (fallbackSnap && fallbackSnap.ok !== false)
        ? buildClearedDraftSnap(fallbackSnap, removedId, false)
        : null;
      const curSelected = String(selectedConversationId || latestSnap?.sessionId || '');
      if (curSelected !== removedId) {
        if (safeFallbackSnap && String(safeFallbackSnap.sessionId || '') !== '__new__') {
          renderSnapshot(safeFallbackSnap, { advanceFloorOnApply: true });
        } else if (latestSnap) {
          if (safeFallbackSnap && Array.isArray(safeFallbackSnap.conversations)) {
            latestSnap.conversations = safeFallbackSnap.conversations;
          }
          renderConversationList(latestSnap, { forceList: true, skipNotifications: true });
        }
        return { ok: true, stayed: true };
      }
      const remaining = getMergedConversations(safeFallbackSnap || latestSnap).filter((x) => x && x.id && x.id !== removedId && !x.archived);
      if (remaining.length > 0) {
        const swRes = await switchConversationById(remaining[0].id);
        if (swRes && swRes.ok === false) {
          clientConvSnapCache.delete(removedId);
          extraConvMap.delete(removedId);
          if (activeMsgSessionId === removedId) activeMsgSessionId = '';
          const eff = getEffectiveSelectedProject(safeFallbackSnap || latestSnap);
          const draftRes = await startNewConversationInProject(eff.id, eff.name);
          if (!draftRes || draftRes.ok === false) {
            applySelectedConversation('__new__');
            const draftSnap = buildClearedDraftSnap(safeFallbackSnap || latestSnap, removedId, true);
            if (draftSnap && draftSnap.ok !== false) {
              renderSnapshot(draftSnap, { advanceFloorOnApply: true });
            } else if (latestSnap) {
              renderConversationList(latestSnap, { forceList: true, skipNotifications: true });
            }
          }
          showToast(humanizeRemoteError(swRes.error, '已移除当前对话，自动切换下一条失败，已进入新对话'));
          return { ok: false, switchedTo: remaining[0].id, fallbackToDraft: true, error: swRes.error || 'switch failed' };
        }
        return { ok: true, switchedTo: remaining[0].id };
      }
      const eff = getEffectiveSelectedProject(safeFallbackSnap || latestSnap);
      const draftRes = await startNewConversationInProject(eff.id, eff.name);
      if (!draftRes || draftRes.ok === false) {
        applySelectedConversation('__new__');
        try {
          if (localStorage.getItem(CONV_ID_LOCAL_KEY) === removedId) {
            localStorage.removeItem(CONV_ID_LOCAL_KEY);
          }
        } catch {}
        const draftSnap = buildClearedDraftSnap(safeFallbackSnap || latestSnap, removedId, true);
        if (draftSnap && draftSnap.ok !== false) {
          renderSnapshot(draftSnap, { advanceFloorOnApply: true });
        } else if (latestSnap) {
          renderConversationList(latestSnap, { forceList: true, skipNotifications: true });
        }
        return { ok: false, switchedTo: '__new__', error: draftRes?.error || 'new-conversation failed' };
      }
      return { ok: true, switchedTo: '__new__' };
    }

    function openRenameConvDialog(conv) {
      if (!conv || !conv.id) return;
      closeConvActionMenu();
      const opened = openConvDialogBackdrop('dialog');
      if (!opened) return;
      const bd = opened.bd;
      bd.classList.remove('is-sheet-bottom');
      bd.innerHTML =
        '<div class="conv-dialog-card" role="dialog" aria-modal="true" aria-label="重命名对话">' +
          '<div class="conv-dialog-head">' +
            '<div class="conv-dialog-title-row">' +
              '<span class="conv-dialog-icon">' + CONV_EDIT_SVG + '</span>' +
              '<h2 class="conv-dialog-title">重命名对话</h2>' +
            '</div>' +
            '<button class="conv-dialog-close" data-conv-dialog-close="1" type="button" aria-label="关闭">✕</button>' +
          '</div>' +
          '<div class="conv-dialog-label">新对话名称（' + esc(conv.projectName || '未归属项目') + '）</div>' +
          '<input id="conv-rename-input" class="conv-dialog-input" type="text" maxlength="120" value="' + esc(conv.title || '') + '" placeholder="输入对话名称…" autocomplete="off" />' +
          '<div class="conv-dialog-actions">' +
            '<button class="conv-btn-ghost" data-conv-dialog-close="1" type="button">取消</button>' +
            '<button id="conv-rename-submit" class="conv-btn-primary" type="button">保存名称</button>' +
          '</div>' +
        '</div>';
      bd.hidden = false;
      const inp = $('conv-rename-input');
      const saveBtn = $('conv-rename-submit');
      const syncValid = () => {
        if (saveBtn) saveBtn.disabled = convMutationBusy || !String(inp?.value || '').trim();
      };
      inp?.addEventListener('input', syncValid);
      const submitRename = async () => {
        if (convMutationBusy) return;
        const nextTitle = String(inp?.value || '').replace(/[\r\n\0]+/g, ' ').trim();
        if (!nextTitle) return;
        if (nextTitle === String(conv.title || '').trim()) {
          closeConvDialog();
          return;
        }
        convMutationBusy = true;
        if (saveBtn) {
          saveBtn.disabled = true;
          saveBtn.textContent = '保存中…';
        }
        try {
          const data = await postConversationApi('/api/conversations/update', {
            conversationId: conv.id,
            title: nextTitle,
            seedItem: conv
          });
          if (!data) return;
          applyLocalConvPatch(conv.id, { title: nextTitle });
          if (data.snapshot && data.snapshot.ok !== false) {
            renderSnapshot(data.snapshot, { advanceFloorOnApply: true });
          } else if (latestSnap) {
            renderConversationList(latestSnap, { forceList: true, skipNotifications: true });
          }
          closeConvDialog();
          showToast('已重命名为「' + nextTitle + '」');
        } catch (err) {
          if (err?.data?.staleRemoved) {
            closeConvDialog();
            await switchAwayFromRemovedConv(conv.id, err.data.snapshot);
            syncArchiveBadgeUi(err.data.snapshot || latestSnap);
            showToast(err.data.error || '该对话本地记录已移出或不存在，已从列表清理');
            return;
          }
          showToast(humanizeRemoteError(err?.message, '重命名对话失败，请重试', { context: 'conversation' }));
          if (saveBtn) {
            saveBtn.textContent = '保存名称';
            syncValid();
          }
        } finally {
          convMutationBusy = false;
        }
      };
      bindSafeImeEnter(inp, () => { void submitRename(); });
      saveBtn?.addEventListener('click', () => { void submitRename(); });
      setTimeout(() => { inp?.focus?.(); inp?.select?.(); syncValid(); }, 20);
    }

    async function togglePinConversation(conv) {
      if (!conv || !conv.id || convMutationBusy) return;
      closeConvActionMenu();
      const prevPinned = Boolean(conv.pinned);
      const nextPinned = !prevPinned;
      convMutationBusy = true;
      applyLocalConvPatch(conv.id, { pinned: nextPinned });
      if (latestSnap) renderConversationList(latestSnap, { forceList: true, skipNotifications: true });
      try {
        const data = await postConversationApi('/api/conversations/update', {
          conversationId: conv.id,
          pinned: nextPinned,
          seedItem: conv
        });
        if (!data) return;
        if (data.snapshot && data.snapshot.ok !== false) {
          renderSnapshot(data.snapshot, { advanceFloorOnApply: true });
        }
        showToast(nextPinned ? ('已置顶「' + (conv.title || '') + '」') : '已取消置顶');
      } catch (err) {
        if (err?.data?.staleRemoved) {
          await switchAwayFromRemovedConv(conv.id, err.data.snapshot);
          syncArchiveBadgeUi(err.data.snapshot || latestSnap);
          showToast(err.data.error || '该对话本地记录已移出或不存在，已从列表清理');
          return;
        }
        applyLocalConvPatch(conv.id, { pinned: prevPinned });
        if (latestSnap) renderConversationList(latestSnap, { forceList: true, skipNotifications: true });
        showToast(humanizeRemoteError(err?.message, '更新置顶状态失败，请重试', { context: 'conversation' }));
      } finally {
        convMutationBusy = false;
      }
    }

    async function toggleUnreadConversation(conv) {
      if (!conv || !conv.id || conv.archived || convMutationBusy) return;
      closeConvActionMenu();
      const prevUnread = Boolean(conv.unread);
      const prevCompletedUnread = Boolean(conv.completedUnread);
      const prevManualUnread = Boolean(conv.manualUnread);
      const nextUnread = !prevUnread;
      const nextCompletedUnread = Boolean(nextUnread && (conv.status || 'idle') === 'idle');
      const pid = conv.projectId || 'ungrouped';
      const findCurProj = () => (Array.isArray(latestSnap?.projects) ? latestSnap.projects : []).find((p) => p && p.id === pid) || null;
      const projObj = findCurProj();
      const prevProjUnreadCount = projObj ? Number(projObj.unreadCount || 0) : 0;
      const prevGlobalCompleted = latestSnap?.completedUnreadCount;
      const deltaProj = (nextUnread ? 1 : 0) - (prevUnread ? 1 : 0);

      convMutationBusy = true;
      applyLocalConvPatch(conv.id, {
        unread: nextUnread,
        completedUnread: nextCompletedUnread,
        manualUnread: nextUnread
      });
      if (projObj && deltaProj !== 0) {
        projObj.unreadCount = Math.max(0, prevProjUnreadCount + deltaProj);
      }
      if (latestSnap) {
        renderConversationList(latestSnap, { forceList: true, skipNotifications: true });
      } else {
        syncAppBadgeCount(nextCompletedUnread ? 1 : 0);
      }
      try {
        const data = await postConversationApi('/api/conversations/' + encodeURIComponent(conv.id) + '/unread', {
          unread: nextUnread
        });
        if (!data) return;
        applyLocalConvPatch(conv.id, {
          unread: Boolean(data.unread),
          completedUnread: Boolean(data.completedUnread),
          manualUnread: Boolean(data.manualUnread)
        });
        const liveProjObj = findCurProj();
        if (liveProjObj && typeof data.projectUnreadCount === 'number') {
          liveProjObj.unreadCount = data.projectUnreadCount;
        }
        if (latestSnap && typeof data.completedUnreadCount === 'number') {
          latestSnap.completedUnreadCount = data.completedUnreadCount;
        }
        if (latestSnap) {
          renderConversationList(latestSnap, { forceList: true, skipNotifications: true });
        }
        showToast(data.unread ? '已标记为未读' : '已标为已读');
      } catch (err) {
        applyLocalConvPatch(conv.id, {
          unread: prevUnread,
          completedUnread: prevCompletedUnread,
          manualUnread: prevManualUnread
        });
        const rollbackProjObj = findCurProj();
        if (rollbackProjObj) rollbackProjObj.unreadCount = prevProjUnreadCount;
        if (latestSnap && prevGlobalCompleted !== undefined) {
          latestSnap.completedUnreadCount = prevGlobalCompleted;
        }
        if (latestSnap) {
          renderConversationList(latestSnap, { forceList: true, skipNotifications: true });
        }
        showToast(humanizeRemoteError(err?.message, '更新未读状态失败，请重试', { context: 'conversation' }));
      } finally {
        convMutationBusy = false;
      }
    }

    function openArchiveConvConfirmDialog(conv) {
      if (!conv || !conv.id) return;
      closeConvActionMenu();
      const opened = openConvDialogBackdrop('dialog');
      if (!opened) return;
      const bd = opened.bd;
      bd.classList.remove('is-sheet-bottom');
      bd.innerHTML =
        '<div class="conv-dialog-card" role="dialog" aria-modal="true" aria-label="确认归档对话">' +
          '<div class="conv-dialog-head">' +
            '<div class="conv-dialog-title-row">' +
              '<span class="conv-dialog-icon">' + CONV_ARCHIVE_SVG + '</span>' +
              '<h2 class="conv-dialog-title">确认归档此对话？</h2>' +
            '</div>' +
            '<button class="conv-dialog-close" data-conv-dialog-close="1" type="button" aria-label="关闭">✕</button>' +
          '</div>' +
          '<div class="conv-dialog-target">' +
            '<div class="conv-dialog-target-title">' + esc(conv.title || conv.id) + '</div>' +
            '<div class="conv-dialog-target-meta">所属项目：' + esc(conv.projectName || '未归属项目') + '</div>' +
          '</div>' +
          '<p class="conv-dialog-desc">归档后将从活跃列表隐藏，聊天记录与文件变更完整保留。你随时可在侧边栏归档箱中查看或恢复到原项目。</p>' +
          '<div class="conv-dialog-actions">' +
            '<button class="conv-btn-ghost" data-conv-dialog-close="1" type="button">取消</button>' +
            '<button id="conv-archive-confirm" class="conv-btn-primary" type="button">确认归档</button>' +
          '</div>' +
        '</div>';
      bd.hidden = false;
      const btn = $('conv-archive-confirm');
      btn?.addEventListener('click', async () => {
        if (convMutationBusy) return;
        convMutationBusy = true;
        btn.disabled = true;
        btn.textContent = '归档中…';
        try {
          const data = await postConversationApi('/api/conversations/update', {
            conversationId: conv.id,
            archived: true,
            seedItem: conv
          });
          if (!data) return;
          if (data.staleRemoved) {
            invalidateArchivedAfterMutation(conv.id, 'remove');
            closeConvDialog();
            await switchAwayFromRemovedConv(conv.id, data.snapshot);
            syncArchiveBadgeUi(data.snapshot || latestSnap);
            showToast(data.notice || ('「' + (conv.title || '') + '」本地记录已移出，已从列表移除'));
            return;
          }
          invalidateArchivedAfterMutation(conv.id, 'archive');
          archivedConvsCache = [{ ...conv, archived: true, pinned: false, updatedAt: Date.now() }, ...archivedConvsCache.filter((x) => x && x.id !== conv.id)];
          archivedConvsTotal = Math.max(archivedConvsTotal + 1, archivedConvsCache.length);
          archivedViewLoadedOnce = true;
          closeConvDialog();
          await switchAwayFromRemovedConv(conv.id, data.snapshot);
          syncArchiveBadgeUi(data.snapshot || latestSnap);
          showToast('已归档「' + (conv.title || '') + '」，可在归档箱恢复');
        } catch (err) {
          showToast(humanizeRemoteError(err?.message, '归档对话失败，请重试', { context: 'conversation' }));
          btn.disabled = false;
          btn.textContent = '确认归档';
        } finally {
          convMutationBusy = false;
        }
      });
    }

    async function unarchiveConversation(conv) {
      if (!conv || !conv.id || convMutationBusy) return null;
      closeConvActionMenu();
      convMutationBusy = true;
      try {
        const data = await postConversationApi('/api/conversations/update', {
          conversationId: conv.id,
          archived: false,
          seedItem: conv
        });
        if (!data) return null;
        invalidateArchivedAfterMutation(conv.id, 'remove');
        archivedConvsTotal = Math.max(0, archivedConvsTotal - 1);
        const restoredItem = { ...conv, archived: false, status: 'idle', statusLabel: '空闲' };
        extraConvMap.set(conv.id, restoredItem);
        if (data.snapshot && data.snapshot.ok !== false) {
          renderSnapshot(data.snapshot, { advanceFloorOnApply: true });
        }
        syncArchiveBadgeUi(data.snapshot || latestSnap);
        if (convViewMode === 'archived') {
          exitArchivedView('projects');
        } else if (latestSnap) {
          renderConversationList(latestSnap, { forceList: true, skipNotifications: true });
        }
        showToast('已恢复「' + (conv.title || '') + '」到 ' + (conv.projectName || '原项目'));
        return { ok: true, id: conv.id };
      } catch (err) {
        if (err?.data?.staleRemoved) {
          invalidateArchivedAfterMutation(conv.id, 'remove');
          archivedConvsTotal = Math.max(0, archivedConvsTotal - 1);
          if (err.data.snapshot && err.data.snapshot.ok !== false) {
            renderSnapshot(err.data.snapshot, { advanceFloorOnApply: true });
          } else if (latestSnap) {
            renderConversationList(latestSnap, { forceList: true, skipNotifications: true });
          }
          syncArchiveBadgeUi(err.data.snapshot || latestSnap);
          const staleMsg = err.data.error || '该对话本地记录已移出或不存在，已从列表清理';
          showToast(staleMsg);
          return { ok: false, staleRemoved: true, error: staleMsg };
        }
        const msg = humanizeRemoteError(err?.message, '恢复对话失败，请重试', { context: 'conversation' });
        showToast(msg);
        return { ok: false, error: msg };
      } finally {
        convMutationBusy = false;
      }
    }

    async function deleteConversationConfirmed(conv) {
      if (!conv || !conv.id || convMutationBusy) return null;
      convMutationBusy = true;
      try {
        const data = await postConversationApi('/api/conversations/delete', {
          conversationId: conv.id,
          confirm: true
        }, 10000);
        if (!data) return null;
        invalidateArchivedAfterMutation(conv.id, 'remove');
        if (conv.archived) archivedConvsTotal = Math.max(0, archivedConvsTotal - 1);
        closeConvDialog();
        await switchAwayFromRemovedConv(conv.id, data.snapshot);
        syncArchiveBadgeUi(data.snapshot || latestSnap);
        showToast(data.staleRemoved ? (data.notice || ('「' + (conv.title || '') + '」本地记录已不存在，已从列表清理')) : ('已永久删除「' + (conv.title || '') + '」'));
        return { ok: true, id: conv.id, staleRemoved: Boolean(data.staleRemoved) };
      } finally {
        convMutationBusy = false;
      }
    }

    function openDeleteConvConfirmDialog(conv) {
      if (!conv || !conv.id) return;
      closeConvActionMenu();
      const opened = openConvDialogBackdrop('dialog');
      if (!opened) return;
      const bd = opened.bd;
      bd.classList.remove('is-sheet-bottom');
      bd.innerHTML =
        '<div class="conv-dialog-card is-danger" role="dialog" aria-modal="true" aria-label="永久删除对话确认">' +
          '<div class="conv-dialog-head">' +
            '<div class="conv-dialog-title-row">' +
              '<span class="conv-dialog-icon">' + CONV_WARN_SVG + '</span>' +
              '<h2 class="conv-dialog-title">永久删除对话？</h2>' +
            '</div>' +
            '<button class="conv-dialog-close" data-conv-dialog-close="1" type="button" aria-label="关闭">✕</button>' +
          '</div>' +
          '<div class="conv-dialog-target">' +
            '<div class="conv-dialog-target-title">' + esc(conv.title || conv.id) + '</div>' +
            '<div class="conv-dialog-target-meta">所属项目：' + esc(conv.projectName || '未归属项目') + (conv.archived ? ' · 当前处于已归档状态' : '') + '</div>' +
          '</div>' +
          '<p class="conv-dialog-desc"><strong>此操作不可恢复</strong>，将彻底清除该对话的全部消息轨迹与记录。如果只是想暂时清理列表，建议改用「归档」。</p>' +
          '<div class="conv-dialog-actions">' +
            (!conv.archived ? '<button id="conv-delete-to-archive" class="conv-btn-soft" type="button">改为归档</button>' : '') +
            '<button id="conv-delete-cancel" class="conv-btn-ghost" data-conv-dialog-close="1" type="button">取消</button>' +
            '<button id="conv-delete-confirm" class="conv-btn-danger" type="button">永久删除</button>' +
          '</div>' +
        '</div>';
      bd.hidden = false;
      $('conv-delete-to-archive')?.addEventListener('click', () => {
        openArchiveConvConfirmDialog(conv);
      });
      const delBtn = $('conv-delete-confirm');
      delBtn?.addEventListener('click', async () => {
        if (convMutationBusy) return;
        delBtn.disabled = true;
        delBtn.textContent = '删除中…';
        try {
          await deleteConversationConfirmed(conv);
        } catch (err) {
          showToast(humanizeRemoteError(err?.message, '永久删除对话失败，请重试', { context: 'conversation' }));
          delBtn.disabled = false;
          delBtn.textContent = '永久删除';
        }
      });
      setTimeout(() => { $('conv-delete-cancel')?.focus?.(); }, 20);
    }

    async function copyConversationId(conv) {
      const cid = String(conv?.id || '').trim();
      if (!cid) {
        closeConvActionMenu();
        showToast('当前会话缺少可用 ID');
        return false;
      }
      // 先同步触发剪贴板写入以保留用户点击手势激活，再关闭菜单并等待结果
      const copyPromise = copyTextToClipboard(cid);
      closeConvActionMenu();
      const ok = await copyPromise;
      if (ok) {
        const preview = cid.length > 20 ? (cid.slice(0, 8) + '…' + cid.slice(-6)) : cid;
        showToast('已复制会话 ID：' + preview);
      } else {
        showToast('复制失败，请检查剪贴板权限');
      }
      return ok;
    }

    function handleConvMenuAction(act, cid) {
      if (act === 'copy-id') {
        const targetId = String(cid || '').trim();
        void copyConversationId(targetId ? { id: targetId } : findConvByIdAny(cid));
        return;
      }
      const conv = findConvByIdAny(cid);
      if (!conv) {
        closeConvActionMenu();
        return;
      }
      if (act === 'rename') openRenameConvDialog(conv);
      else if (act === 'toggle-pin') void togglePinConversation(conv);
      else if (act === 'toggle-unread') void toggleUnreadConversation(conv);
      else if (act === 'assign-folder') openAssignConvToFoldersDialog(conv);
      else if (act === 'archive') openArchiveConvConfirmDialog(conv);
      else if (act === 'unarchive') void unarchiveConversation(conv);
      else if (act === 'delete') openDeleteConvConfirmDialog(conv);
    }

    const ORG_GROUP_ICON_SVG = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/></svg>';
    const ORG_SEARCH_ICON_SVG = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>';

    function wireOrgChecklistUi({ bd, listId, countId, clearId, filterId, emptyId }) {
      const listEl = $(listId);
      const countEl = $(countId);
      const clearEl = $(clearId);
      const filterEl = $(filterId);
      const emptyEl = $(emptyId);
      if (!listEl) return;
      const syncCheckedState = () => {
        const items = Array.from(listEl.querySelectorAll('.org-check-item'));
        let checkedCount = 0;
        for (const item of items) {
          const cb = item.querySelector('input[type="checkbox"]');
          const on = Boolean(cb && cb.checked);
          item.classList.toggle('is-checked', on);
          if (on) checkedCount += 1;
        }
        if (countEl) countEl.textContent = '已选 ' + checkedCount + ' 项';
        if (clearEl) clearEl.hidden = checkedCount === 0;
      };
      const applyFilter = () => {
        const kw = String(filterEl?.value || '').trim().toLowerCase();
        const items = Array.from(listEl.querySelectorAll('.org-check-item'));
        let visibleCount = 0;
        for (const item of items) {
          const hay = String(item.getAttribute('data-search') || '');
          const matched = !kw || hay.includes(kw);
          item.hidden = !matched;
          if (matched) visibleCount += 1;
        }
        if (emptyEl) emptyEl.hidden = visibleCount > 0 || items.length === 0;
      };
      listEl.addEventListener('change', (ev) => {
        if (ev.target && ev.target.matches('input[type="checkbox"]')) syncCheckedState();
      });
      clearEl?.addEventListener('click', () => {
        listEl.querySelectorAll('input[type="checkbox"]:checked').forEach((cb) => { cb.checked = false; });
        syncCheckedState();
      });
      filterEl?.addEventListener('input', applyFilter);
      syncCheckedState();
      applyFilter();
    }

    function openProjectGroupEditorDialog(opts = {}) {
      closeConvActionMenu();
      const mode = opts.mode || 'create';
      const existingGroup = mode !== 'create'
        ? remoteProjectGroupsData.groups.find((g) => g.id === opts.groupId)
        : null;
      if (mode !== 'create' && !existingGroup) return;
      const opened = openConvDialogBackdrop('dialog');
      if (!opened) return;
      const { bd, token } = opened;
      const realProjs = (Array.isArray(latestSnap?.projects) ? latestSnap.projects : [])
        .filter((p) => p && p.id && !isNonProjectBucket(p.id));
      const initialSet = new Set(existingGroup ? existingGroup.projectIds : (opts.initialProjectId ? [opts.initialProjectId] : []));
      const showNameInput = mode === 'create' || mode === 'rename';
      const showProjChecks = mode === 'create' || mode === 'manage';
      const titleText = mode === 'create' ? '新建项目分组' : (mode === 'rename' ? '重命名项目分组' : '管理分组项目');
      const subText = mode === 'manage'
        ? ('分组：' + existingGroup.name)
        : (mode === 'create' ? '将相关项目归类收纳，便于快速切换与查看' : '修改分组名称，组内项目保持不变');
      const projGroupOwnerMap = new Map();
      remoteProjectGroupsData.groups.forEach((g) => {
        if (existingGroup && g.id === existingGroup.id) return;
        g.projectIds.forEach((pid) => projGroupOwnerMap.set(pid, g.name));
      });
      const checkSectionHtml = showProjChecks ? (
        '<div class="org-section-wrap">' +
          '<div class="org-section-bar">' +
            '<span class="org-section-title">选择移入本组的项目</span>' +
            '<span class="org-section-right">' +
              '<span id="pgrp-selected-count" class="org-count-pill">已选 0 项</span>' +
              '<button id="pgrp-clear-all" class="org-clear-btn" type="button" hidden>清空</button>' +
            '</span>' +
          '</div>' +
          (realProjs.length >= 5
            ? '<div class="org-filter-wrap">' +
                '<span class="org-filter-icon">' + ORG_SEARCH_ICON_SVG + '</span>' +
                '<input id="pgrp-proj-filter" class="org-filter-input" type="search" placeholder="筛选项目名称…" autocomplete="off" spellcheck="false">' +
              '</div>'
            : '') +
          '<div class="org-check-list" id="pgrp-proj-checklist">' + (
            realProjs.length
              ? realProjs.map((p) => {
                  const owner = projGroupOwnerMap.get(p.id);
                  const checked = initialSet.has(p.id);
                  const searchKey = ((p.name || '') + ' ' + p.id + ' ' + (owner || '')).toLowerCase();
                  return '<label class="org-check-item' + (checked ? ' is-checked' : '') + '" data-search="' + esc(searchKey) + '">' +
                    '<input class="org-check-input" type="checkbox" value="' + esc(p.id) + '"' + (checked ? ' checked' : '') + '>' +
                    '<span class="org-check-meta">' +
                      '<span class="org-check-title">' + esc(p.name || p.id) + '</span>' +
                      (owner ? '<span class="org-check-sub"><span class="org-owner-tag">当前：' + esc(owner) + '</span><span>勾选将移入本组</span></span>' : '') +
                    '</span>' +
                  '</label>';
                }).join('')
              : '<div class="empty-tip" style="padding:14px 10px">暂无可分配项目</div>'
          ) +
          '<div id="pgrp-filter-empty" class="org-filter-empty" hidden>未找到匹配的项目</div>' +
          '</div>' +
        '</div>'
      ) : '';
      bd.classList.add('is-org-sheet');
      bd.innerHTML =
        '<div class="conv-dialog-card org-dialog-card" role="dialog" aria-modal="true" aria-label="' + esc(titleText) + '">' +
          '<div class="org-sheet-grab"></div>' +
          '<div class="conv-dialog-head">' +
            '<div class="conv-dialog-title-row">' +
              '<span class="conv-dialog-icon">' + ORG_GROUP_ICON_SVG + '</span>' +
              '<div class="org-dialog-title-meta">' +
                '<h2 class="conv-dialog-title">' + esc(titleText) + '</h2>' +
                '<div class="org-dialog-sub">' + esc(subText) + '</div>' +
              '</div>' +
            '</div>' +
            '<button class="conv-dialog-close" data-conv-dialog-close="1" type="button" aria-label="关闭">✕</button>' +
          '</div>' +
          (showNameInput
            ? '<div class="org-dialog-field">' +
                '<label class="conv-dialog-label" for="pgrp-name-input">分组名称</label>' +
                '<input id="pgrp-name-input" class="conv-dialog-input" type="text" maxlength="40" placeholder="输入分组名称（如：核心业务）" value="' + esc(existingGroup?.name || '') + '" autocomplete="off">' +
              '</div>'
            : '') +
          checkSectionHtml +
          '<div id="pgrp-dialog-err" class="conv-dialog-err" hidden></div>' +
          '<div class="conv-dialog-actions">' +
            '<button class="conv-btn-ghost" data-conv-dialog-close="1" type="button">取消</button>' +
            '<button id="pgrp-dialog-submit" class="conv-btn-primary" type="button">' + (mode === 'create' ? '创建分组' : '保存') + '</button>' +
          '</div>' +
        '</div>';
      bd.hidden = false;
      if (showProjChecks) {
        wireOrgChecklistUi({
          bd,
          listId: 'pgrp-proj-checklist',
          countId: 'pgrp-selected-count',
          clearId: 'pgrp-clear-all',
          filterId: 'pgrp-proj-filter',
          emptyId: 'pgrp-filter-empty'
        });
      }
      const submitBtn = $('pgrp-dialog-submit');
      const errEl = $('pgrp-dialog-err');
      const nameInp = $('pgrp-name-input');
      const handleSubmit = async () => {
        if (errEl) { errEl.hidden = true; errEl.textContent = ''; }
        const nextName = showNameInput ? String(nameInp?.value || '').trim().slice(0, 40) : existingGroup.name;
        if (!nextName) {
          if (errEl) { errEl.textContent = '请输入分组名称'; errEl.hidden = false; }
          nameInp?.focus?.();
          return;
        }
        const dup = remoteProjectGroupsData.groups.some((g) => g.name.toLowerCase() === nextName.toLowerCase() && (!existingGroup || g.id !== existingGroup.id));
        if (dup) {
          if (errEl) { errEl.textContent = '已存在同名分组'; errEl.hidden = false; }
          nameInp?.focus?.();
          return;
        }
        const selectedPids = showProjChecks
          ? Array.from(bd.querySelectorAll('#pgrp-proj-checklist input[type="checkbox"]:checked')).map((el) => el.value).filter(Boolean)
          : (existingGroup ? [...existingGroup.projectIds] : []);
        const selectedSet = new Set(selectedPids);
        const nextGroups = remoteProjectGroupsData.groups.map((g) => ({
          ...g,
          projectIds: g.projectIds.filter((pid) => !selectedSet.has(pid))
        }));
        if (mode === 'create') {
          nextGroups.push({
            id: 'grp_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6),
            name: nextName,
            collapsed: false,
            projectIds: selectedPids
          });
        } else {
          const target = nextGroups.find((g) => g.id === existingGroup.id);
          if (target) {
            target.name = nextName;
            if (showProjChecks) target.projectIds = selectedPids;
          }
        }
        closeConvDialog(token);
        await persistRemoteProjectGroups({ ...remoteProjectGroupsData, groups: nextGroups });
        showToast(mode === 'create' ? ('已创建分组「' + nextName + '」') : '已更新项目分组');
      };
      submitBtn?.addEventListener('click', () => { void handleSubmit(); });
      nameInp?.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') { ev.preventDefault(); void handleSubmit(); }
      });
      setTimeout(() => { nameInp?.focus?.(); }, 20);
    }

    function openProjectGroupActionMenu(groupId) {
      const idx = remoteProjectGroupsData.groups.findIndex((g) => g.id === groupId);
      const grp = idx >= 0 ? remoteProjectGroupsData.groups[idx] : null;
      if (!grp) return;
      closeConvActionMenu();
      const opened = openConvDialogBackdrop('sheet');
      if (!opened) return;
      const { bd, token } = opened;
      bd.classList.add('is-sheet-bottom');
      bd.innerHTML =
        '<div class="conv-action-sheet" role="dialog" aria-modal="true" aria-label="分组操作">' +
          '<div class="conv-sheet-grab"></div>' +
          '<div class="conv-sheet-head"><div class="conv-sheet-title">' + esc(grp.name) + '</div><div class="conv-sheet-sub">' + grp.projectIds.length + ' 个项目</div></div>' +
          '<button class="conv-menu-item" data-pgrp-sheet-act="manage" type="button"><span>管理组内项目</span></button>' +
          '<button class="conv-menu-item" data-pgrp-sheet-act="rename" type="button"><span>重命名分组</span></button>' +
          (idx > 0 ? '<button class="conv-menu-item" data-pgrp-sheet-act="up" type="button"><span>上移分组</span></button>' : '') +
          (idx < remoteProjectGroupsData.groups.length - 1 ? '<button class="conv-menu-item" data-pgrp-sheet-act="down" type="button"><span>下移分组</span></button>' : '') +
          '<div class="conv-menu-divider"></div>' +
          '<button class="conv-menu-item danger-item" data-pgrp-sheet-act="delete" type="button"><span>删除分组（保留项目）</span></button>' +
          '<div class="conv-menu-divider"></div>' +
          '<button class="conv-menu-item" data-conv-dialog-close="1" type="button" style="justify-content:center;color:var(--muted);font-weight:600">取消</button>' +
        '</div>';
      bd.hidden = false;
      bd.querySelectorAll('[data-pgrp-sheet-act]').forEach((btn) => {
        btn.addEventListener('click', async (ev) => {
          ev.stopPropagation();
          const act = btn.getAttribute('data-pgrp-sheet-act');
          closeConvDialog(token);
          if (act === 'manage') openProjectGroupEditorDialog({ mode: 'manage', groupId });
          else if (act === 'rename') openProjectGroupEditorDialog({ mode: 'rename', groupId });
          else if (act === 'up' || act === 'down') {
            const list = remoteProjectGroupsData.groups.map((g) => ({ ...g, projectIds: [...g.projectIds] }));
            const curI = list.findIndex((g) => g.id === groupId);
            const nextI = curI + (act === 'up' ? -1 : 1);
            if (curI >= 0 && nextI >= 0 && nextI < list.length) {
              const [moved] = list.splice(curI, 1);
              list.splice(nextI, 0, moved);
              await persistRemoteProjectGroups({ ...remoteProjectGroupsData, groups: list });
            }
          } else if (act === 'delete') {
            const nextGroups = remoteProjectGroupsData.groups.filter((g) => g.id !== groupId);
            await persistRemoteProjectGroups({ ...remoteProjectGroupsData, groups: nextGroups }, { allowEmpty: nextGroups.length === 0 });
            showToast('已删除分组「' + grp.name + '」');
          }
        });
      });
    }

    function openAssignProjectToGroupDialog(pid) {
      const proj = (latestSnap?.projects || []).find((p) => p && p.id === pid);
      const projName = proj?.name || pid;
      closeConvActionMenu();
      const opened = openConvDialogBackdrop('sheet');
      if (!opened) return;
      const { bd, token } = opened;
      const curGroup = remoteProjectGroupsData.groups.find((g) => g.projectIds.includes(pid));
      bd.classList.add('is-sheet-bottom');
      bd.innerHTML =
        '<div class="conv-action-sheet" role="dialog" aria-modal="true" aria-label="移动项目到分组">' +
          '<div class="conv-sheet-grab"></div>' +
          '<div class="conv-sheet-head"><div class="conv-sheet-title">' + esc(projName) + '</div><div class="conv-sheet-sub">' + (curGroup ? ('当前分组：' + esc(curGroup.name)) : '当前：未分组项目') + '</div></div>' +
          remoteProjectGroupsData.groups.map((g) => {
            const checked = Boolean(curGroup && curGroup.id === g.id);
            return '<button class="conv-menu-item' + (checked ? ' accent-item' : '') + '" data-assign-pgrp="' + esc(g.id) + '" type="button"><span>' + (checked ? '✓ ' : '') + esc(g.name) + ' (' + g.projectIds.length + ')</span></button>';
          }).join('') +
          (curGroup ? '<button class="conv-menu-item" data-assign-pgrp="__none__" type="button"><span>移出分组（放回未分组）</span></button>' : '') +
          '<div class="conv-menu-divider"></div>' +
          '<button class="conv-menu-item accent-item" data-assign-pgrp="__new__" type="button"><span>＋ 新建分组并移入</span></button>' +
          '<button class="conv-menu-item" data-assign-pgrp="__edit__" type="button"><span>✎ 编辑项目设置</span></button>' +
          '<div class="conv-menu-divider"></div>' +
          '<button class="conv-menu-item" data-conv-dialog-close="1" type="button" style="justify-content:center;color:var(--muted);font-weight:600">取消</button>' +
        '</div>';
      bd.hidden = false;
      bd.querySelectorAll('[data-assign-pgrp]').forEach((btn) => {
        btn.addEventListener('click', async (ev) => {
          ev.stopPropagation();
          const targetGid = btn.getAttribute('data-assign-pgrp');
          closeConvDialog(token);
          if (targetGid === '__edit__') {
            await openEditProjectModal(pid);
            return;
          }
          if (targetGid === '__new__') {
            openProjectGroupEditorDialog({ mode: 'create', initialProjectId: pid });
            return;
          }
          const nextGroups = remoteProjectGroupsData.groups.map((g) => ({
            ...g,
            projectIds: g.projectIds.filter((x) => x !== pid)
          }));
          if (targetGid && targetGid !== '__none__') {
            const target = nextGroups.find((g) => g.id === targetGid);
            if (target) {
              target.projectIds.unshift(pid);
              target.collapsed = false;
            }
          }
          await persistRemoteProjectGroups({ ...remoteProjectGroupsData, groups: nextGroups });
          showToast(targetGid === '__none__' ? ('已将 ' + projName + ' 移出分组') : ('已更新 ' + projName + ' 所属分组'));
        });
      });
    }

    function openRemoteFolderEditorDialog(opts = {}) {
      closeConvActionMenu();
      const mode = opts.mode || 'create';
      const existingFolder = mode !== 'create'
        ? remoteConvFoldersData.folders.find((f) => f.id === opts.folderId)
        : null;
      if (mode !== 'create' && !existingFolder) return;
      const opened = openConvDialogBackdrop('dialog');
      if (!opened) return;
      const { bd, token } = opened;
      const allConvs = getMergedConversations(latestSnap || {});
      const initialSet = new Set(existingFolder ? existingFolder.conversationIds : (opts.initialConvId ? [opts.initialConvId] : []));
      const showNameInput = mode === 'create' || mode === 'rename';
      const showConvChecks = mode === 'create' || mode === 'manage';
      const titleText = mode === 'create' ? '新建对话文件夹' : (mode === 'rename' ? '重命名文件夹' : '管理文件夹对话');
      const subText = mode === 'manage'
        ? ('文件夹：' + existingFolder.name)
        : (mode === 'create' ? '跨项目收纳重点对话，桌面与远程实时同步' : '修改文件夹名称，已收录对话保持不变');
      const checkSectionHtml = showConvChecks ? (
        '<div class="org-section-wrap">' +
          '<div class="org-section-bar">' +
            '<span class="org-section-title">选择加入文件夹的对话</span>' +
            '<span class="org-section-right">' +
              '<span id="rfld-selected-count" class="org-count-pill">已选 0 项</span>' +
              '<button id="rfld-clear-all" class="org-clear-btn" type="button" hidden>清空</button>' +
            '</span>' +
          '</div>' +
          (allConvs.length >= 5
            ? '<div class="org-filter-wrap">' +
                '<span class="org-filter-icon">' + ORG_SEARCH_ICON_SVG + '</span>' +
                '<input id="rfld-conv-filter" class="org-filter-input" type="search" placeholder="筛选对话标题或所属项目…" autocomplete="off" spellcheck="false">' +
              '</div>'
            : '') +
          '<div class="org-check-list" id="rfld-conv-checklist">' + (
            allConvs.length
              ? allConvs.slice(0, 120).map((c) => {
                  const checked = initialSet.has(c.id);
                  const searchKey = ((c.title || '') + ' ' + (c.projectName || '') + ' ' + c.id).toLowerCase();
                  return '<label class="org-check-item' + (checked ? ' is-checked' : '') + '" data-search="' + esc(searchKey) + '">' +
                    '<input class="org-check-input" type="checkbox" value="' + esc(c.id) + '" data-ctitle="' + esc(c.title || '') + '"' + (checked ? ' checked' : '') + '>' +
                    '<span class="org-check-meta">' +
                      '<span class="org-check-title">' + esc(c.title || c.id) + '</span>' +
                      (c.projectName ? '<span class="org-check-sub"><span class="org-owner-tag">' + esc(c.projectName) + '</span></span>' : '') +
                    '</span>' +
                  '</label>';
                }).join('')
              : '<div class="empty-tip" style="padding:14px 10px">暂无可添加对话</div>'
          ) +
          '<div id="rfld-filter-empty" class="org-filter-empty" hidden>未找到匹配的对话</div>' +
          '</div>' +
        '</div>'
      ) : '';
      bd.classList.add('is-org-sheet');
      bd.innerHTML =
        '<div class="conv-dialog-card org-dialog-card" role="dialog" aria-modal="true" aria-label="' + esc(titleText) + '">' +
          '<div class="org-sheet-grab"></div>' +
          '<div class="conv-dialog-head">' +
            '<div class="conv-dialog-title-row">' +
              '<span class="conv-dialog-icon">' + FOLDER_ICON_SVG + '</span>' +
              '<div class="org-dialog-title-meta">' +
                '<h2 class="conv-dialog-title">' + esc(titleText) + '</h2>' +
                '<div class="org-dialog-sub">' + esc(subText) + '</div>' +
              '</div>' +
            '</div>' +
            '<button class="conv-dialog-close" data-conv-dialog-close="1" type="button" aria-label="关闭">✕</button>' +
          '</div>' +
          (showNameInput
            ? '<div class="org-dialog-field">' +
                '<label class="conv-dialog-label" for="rfld-name-input">文件夹名称</label>' +
                '<input id="rfld-name-input" class="conv-dialog-input" type="text" maxlength="40" placeholder="输入文件夹名称（如：本周重点）" value="' + esc(existingFolder?.name || '') + '" autocomplete="off">' +
              '</div>'
            : '') +
          checkSectionHtml +
          '<div id="rfld-dialog-err" class="conv-dialog-err" hidden></div>' +
          '<div class="conv-dialog-actions">' +
            '<button class="conv-btn-ghost" data-conv-dialog-close="1" type="button">取消</button>' +
            '<button id="rfld-dialog-submit" class="conv-btn-primary" type="button">' + (mode === 'create' ? '创建文件夹' : '保存') + '</button>' +
          '</div>' +
        '</div>';
      bd.hidden = false;
      if (showConvChecks) {
        wireOrgChecklistUi({
          bd,
          listId: 'rfld-conv-checklist',
          countId: 'rfld-selected-count',
          clearId: 'rfld-clear-all',
          filterId: 'rfld-conv-filter',
          emptyId: 'rfld-filter-empty'
        });
      }
      const submitBtn = $('rfld-dialog-submit');
      const errEl = $('rfld-dialog-err');
      const nameInp = $('rfld-name-input');
      const handleSubmit = async () => {
        if (errEl) { errEl.hidden = true; errEl.textContent = ''; }
        const nextName = showNameInput ? String(nameInp?.value || '').trim().slice(0, 40) : existingFolder.name;
        if (!nextName) {
          if (errEl) { errEl.textContent = '请输入文件夹名称'; errEl.hidden = false; }
          nameInp?.focus?.();
          return;
        }
        const dup = remoteConvFoldersData.folders.some((f) => f.name.toLowerCase() === nextName.toLowerCase() && (!existingFolder || f.id !== existingFolder.id));
        if (dup) {
          if (errEl) { errEl.textContent = '已存在同名文件夹'; errEl.hidden = false; }
          nameInp?.focus?.();
          return;
        }
        const nextTitles = { ...(remoteConvFoldersData.titleCache || {}) };
        let nextCids = existingFolder ? [...existingFolder.conversationIds] : [];
        if (showConvChecks) {
          nextCids = [];
          bd.querySelectorAll('#rfld-conv-checklist input[type="checkbox"]:checked').forEach((el) => {
            if (!el.value) return;
            nextCids.push(el.value);
            const t = el.getAttribute('data-ctitle');
            if (t) nextTitles[el.value] = t;
          });
        }
        const nextFolders = remoteConvFoldersData.folders.map((f) => ({ ...f, conversationIds: [...f.conversationIds] }));
        if (mode === 'create') {
          nextFolders.push({
            id: 'fld_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6),
            name: nextName,
            collapsed: false,
            conversationIds: nextCids
          });
        } else {
          const target = nextFolders.find((f) => f.id === existingFolder.id);
          if (target) {
            target.name = nextName;
            if (showConvChecks) target.conversationIds = nextCids;
          }
        }
        closeConvDialog(token);
        await persistRemoteConvFolders({ ...remoteConvFoldersData, folders: nextFolders, titleCache: nextTitles });
        showToast(mode === 'create' ? ('已创建文件夹「' + nextName + '」') : '已更新文件夹');
      };
      submitBtn?.addEventListener('click', () => { void handleSubmit(); });
      nameInp?.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') { ev.preventDefault(); void handleSubmit(); }
      });
      setTimeout(() => { nameInp?.focus?.(); }, 20);
    }

    function openRemoteFolderActionMenu(folderId) {
      const idx = remoteConvFoldersData.folders.findIndex((f) => f.id === folderId);
      const fld = idx >= 0 ? remoteConvFoldersData.folders[idx] : null;
      if (!fld) return;
      closeConvActionMenu();
      const opened = openConvDialogBackdrop('sheet');
      if (!opened) return;
      const { bd, token } = opened;
      bd.classList.add('is-sheet-bottom');
      bd.innerHTML =
        '<div class="conv-action-sheet" role="dialog" aria-modal="true" aria-label="文件夹操作">' +
          '<div class="conv-sheet-grab"></div>' +
          '<div class="conv-sheet-head"><div class="conv-sheet-title">' + esc(fld.name) + '</div><div class="conv-sheet-sub">' + fld.conversationIds.length + ' 条对话</div></div>' +
          '<button class="conv-menu-item" data-rfld-sheet-act="manage" type="button"><span>管理文件夹对话</span></button>' +
          '<button class="conv-menu-item" data-rfld-sheet-act="rename" type="button"><span>重命名文件夹</span></button>' +
          (idx > 0 ? '<button class="conv-menu-item" data-rfld-sheet-act="up" type="button"><span>上移文件夹</span></button>' : '') +
          (idx < remoteConvFoldersData.folders.length - 1 ? '<button class="conv-menu-item" data-rfld-sheet-act="down" type="button"><span>下移文件夹</span></button>' : '') +
          '<div class="conv-menu-divider"></div>' +
          '<button class="conv-menu-item danger-item" data-rfld-sheet-act="delete" type="button"><span>删除文件夹（不删对话）</span></button>' +
          '<div class="conv-menu-divider"></div>' +
          '<button class="conv-menu-item" data-conv-dialog-close="1" type="button" style="justify-content:center;color:var(--muted);font-weight:600">取消</button>' +
        '</div>';
      bd.hidden = false;
      bd.querySelectorAll('[data-rfld-sheet-act]').forEach((btn) => {
        btn.addEventListener('click', async (ev) => {
          ev.stopPropagation();
          const act = btn.getAttribute('data-rfld-sheet-act');
          closeConvDialog(token);
          if (act === 'manage') openRemoteFolderEditorDialog({ mode: 'manage', folderId });
          else if (act === 'rename') openRemoteFolderEditorDialog({ mode: 'rename', folderId });
          else if (act === 'up' || act === 'down') {
            const list = remoteConvFoldersData.folders.map((f) => ({ ...f, conversationIds: [...f.conversationIds] }));
            const curI = list.findIndex((f) => f.id === folderId);
            const nextI = curI + (act === 'up' ? -1 : 1);
            if (curI >= 0 && nextI >= 0 && nextI < list.length) {
              const [moved] = list.splice(curI, 1);
              list.splice(nextI, 0, moved);
              await persistRemoteConvFolders({ ...remoteConvFoldersData, folders: list });
            }
          } else if (act === 'delete') {
            const nextFolders = remoteConvFoldersData.folders.filter((f) => f.id !== folderId);
            await persistRemoteConvFolders({ ...remoteConvFoldersData, folders: nextFolders }, { allowEmpty: nextFolders.length === 0 });
            showToast('已删除文件夹「' + fld.name + '」');
          }
        });
      });
    }

    function openAssignConvToFoldersDialog(conv) {
      const cid = String(conv?.id || '').trim();
      if (!cid) return;
      closeConvActionMenu();
      const opened = openConvDialogBackdrop('dialog');
      if (!opened) return;
      const { bd, token } = opened;
      const folders = remoteConvFoldersData.folders;
      bd.classList.add('is-org-sheet');
      bd.innerHTML =
        '<div class="conv-dialog-card org-dialog-card" role="dialog" aria-modal="true" aria-label="加入文件夹">' +
          '<div class="org-sheet-grab"></div>' +
          '<div class="conv-dialog-head">' +
            '<div class="conv-dialog-title-row">' +
              '<span class="conv-dialog-icon">' + FOLDER_ICON_SVG + '</span>' +
              '<div class="org-dialog-title-meta">' +
                '<h2 class="conv-dialog-title">加入文件夹</h2>' +
                '<div class="org-dialog-sub">' + esc(conv.title || cid.slice(0, 8)) + '</div>' +
              '</div>' +
            '</div>' +
            '<button class="conv-dialog-close" data-conv-dialog-close="1" type="button" aria-label="关闭">✕</button>' +
          '</div>' +
          '<div class="org-section-wrap">' +
            '<div class="org-section-bar">' +
              '<span class="org-section-title">勾选所属文件夹</span>' +
              '<span class="org-section-right">' +
                '<span id="rfld-assign-count" class="org-count-pill">已选 0 项</span>' +
                '<button id="rfld-assign-clear" class="org-clear-btn" type="button" hidden>清空</button>' +
              '</span>' +
            '</div>' +
            (folders.length >= 5
              ? '<div class="org-filter-wrap">' +
                  '<span class="org-filter-icon">' + ORG_SEARCH_ICON_SVG + '</span>' +
                  '<input id="rfld-assign-filter" class="org-filter-input" type="search" placeholder="筛选文件夹名称…" autocomplete="off" spellcheck="false">' +
                '</div>'
              : '') +
            '<div class="org-check-list" id="rfld-assign-list">' + (
              folders.length
                ? folders.map((f) => {
                    const checked = f.conversationIds.includes(cid);
                    return '<label class="org-check-item' + (checked ? ' is-checked' : '') + '" data-search="' + esc((f.name || '').toLowerCase()) + '">' +
                      '<input class="org-check-input" type="checkbox" value="' + esc(f.id) + '"' + (checked ? ' checked' : '') + '>' +
                      '<span class="org-check-meta">' +
                        '<span class="org-check-title">' + esc(f.name) + '</span>' +
                        '<span class="org-check-sub"><span class="org-owner-tag">' + f.conversationIds.length + ' 条对话</span></span>' +
                      '</span>' +
                    '</label>';
                  }).join('')
                : '<div class="empty-tip" style="padding:14px 10px">暂无文件夹，点击下方按钮新建</div>'
            ) +
            '<div id="rfld-assign-empty" class="org-filter-empty" hidden>未找到匹配的文件夹</div>' +
            '</div>' +
          '</div>' +
          '<div class="conv-dialog-actions">' +
            '<button id="rfld-assign-new" class="conv-btn-soft" type="button">＋ 新建文件夹</button>' +
            '<button class="conv-btn-ghost" data-conv-dialog-close="1" type="button">取消</button>' +
            '<button id="rfld-assign-save" class="conv-btn-primary" type="button">保存</button>' +
          '</div>' +
        '</div>';
      bd.hidden = false;
      wireOrgChecklistUi({
        bd,
        listId: 'rfld-assign-list',
        countId: 'rfld-assign-count',
        clearId: 'rfld-assign-clear',
        filterId: 'rfld-assign-filter',
        emptyId: 'rfld-assign-empty'
      });
      $('rfld-assign-new')?.addEventListener('click', () => {
        closeConvDialog(token);
        openRemoteFolderEditorDialog({ mode: 'create', initialConvId: cid });
      });
      $('rfld-assign-save')?.addEventListener('click', async () => {
        const chosenFids = new Set(Array.from(bd.querySelectorAll('#rfld-assign-list input[type="checkbox"]:checked')).map((el) => el.value));
        const nextFolders = remoteConvFoldersData.folders.map((f) => {
          const has = f.conversationIds.includes(cid);
          const want = chosenFids.has(f.id);
          let nextCids = [...f.conversationIds];
          if (want && !has) nextCids.unshift(cid);
          else if (!want && has) nextCids = nextCids.filter((x) => x !== cid);
          return { ...f, conversationIds: nextCids };
        });
        const nextTitles = { ...(remoteConvFoldersData.titleCache || {}) };
        if (conv.title) nextTitles[cid] = conv.title;
        closeConvDialog(token);
        await persistRemoteConvFolders({ ...remoteConvFoldersData, folders: nextFolders, titleCache: nextTitles });
        showToast('已更新文件夹归属');
      });
    }

    $('btn-archived-view')?.addEventListener('click', () => {
      if (convViewMode === 'archived') exitArchivedView();
      else enterArchivedView();
    });
    $('btn-archive-back')?.addEventListener('click', () => { exitArchivedView(); });
    $('btn-archive-refresh')?.addEventListener('click', () => { void loadArchivedConversations({ force: true }); });
    const handleRestoreActiveArchived = () => {
      const sid = String(latestSnap?.sessionId || selectedConversationId || '').trim();
      const conv = findConvByIdAny(sid);
      if (conv) void unarchiveConversation({ ...conv, archived: true });
    };
    $('btn-restore-archived')?.addEventListener('click', handleRestoreActiveArchived);
    $('btn-restore-archived-banner')?.addEventListener('click', handleRestoreActiveArchived);
    $('conv-popover')?.addEventListener('click', (e) => {
      const actBtn = e.target?.closest?.('[data-conv-act]');
      if (!actBtn) return;
      e.stopPropagation();
      handleConvMenuAction(actBtn.getAttribute('data-conv-act'), actBtn.getAttribute('data-cid'));
    });
    $('conv-dialog-backdrop')?.addEventListener('click', (e) => {
      const bd = $('conv-dialog-backdrop');
      if (e.target === bd || e.target?.closest?.('[data-conv-dialog-close]')) {
        closeConvActionMenu();
        closeConvDialog();
        return;
      }
      const actBtn = e.target?.closest?.('[data-conv-act]');
      if (actBtn) {
        e.stopPropagation();
        handleConvMenuAction(actBtn.getAttribute('data-conv-act'), actBtn.getAttribute('data-cid'));
      }
    });
    document.addEventListener('click', (e) => {
      if (openMenuConvId && !e.target?.closest?.('#conv-popover') && !e.target?.closest?.('.conv-more-trigger')) {
        const bd = $('conv-dialog-backdrop');
        if (!bd || bd.hidden) closeConvActionMenu();
      }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key !== 'Escape') return;
      if (openMenuConvId) closeConvActionMenu();
      const bd = $('conv-dialog-backdrop');
      if (bd && !bd.hidden) {
        closeConvDialog();
        e.stopImmediatePropagation();
        return;
      }
    });

    $('btn-new-proj-group')?.addEventListener('click', () => {
      openProjectGroupEditorDialog({ mode: 'create' });
    });

    const convViewTabsEl = $('conv-view-tabs');
    if (convViewTabsEl) {
      convViewTabsEl.addEventListener('click', (e) => {
        const tab = e.target?.closest?.('.conv-tab');
        if (!tab) return;
        const nextMode = tab.getAttribute('data-conv-view');
        if (nextMode !== 'projects' && nextMode !== 'recent' && !(nextMode === 'folders' && remoteEnableConversationFolders)) return;
        if (convViewMode === nextMode) return;
        convViewMode = nextMode;
        lastReturnViewMode = nextMode;
        if (convViewMode !== 'projects' && projSortMode) projSortMode = false;
        closeConvActionMenu();
        saveConvUiPrefs();
        if (typeof resetConvSearchAndRestoreList === 'function' && convSearchQuery.trim()) {
          resetConvSearchAndRestoreList(false);
        }
        if (nextMode === 'folders' && !remoteConvFoldersHydrated) {
          void hydrateRemoteConvFolders();
        }
        if (latestSnap) renderConversationList(latestSnap, { forceList: true, skipNotifications: true });
        else {
          syncConvTabsUi();
          syncSortProjectsButtonUi(0);
        }
      });
    }
    if ($('drawer-nav-bar')) {
      $('drawer-nav-bar').addEventListener('click', (e) => {
        const backBtn = e.target?.closest?.('#btn-drawer-back');
        if (!backBtn) return;
        activeDrawerProject = '';
        renderDrawerProjectsAndConversations(latestSnap, true);
      });
    }

    function clearProjectDragVisuals() {
      const listEl = $('conv-list');
      if (!listEl) return;
      listEl.querySelectorAll?.('.proj-group.is-dragging,.proj-group.drag-over-before,.proj-group.drag-over-after')?.forEach?.((el) => {
        el.classList.remove('is-dragging', 'drag-over-before', 'drag-over-after');
      });
    }

    function resolveDropTargetFromClientY(clientY, excludePid) {
      const listEl = $('conv-list');
      if (!listEl || !Number.isFinite(clientY)) return null;
      const groups = Array.from(listEl.querySelectorAll?.('.proj-group[data-orderable-proj="1"]') || []);
      for (const grp of groups) {
        const pid = grp.getAttribute('data-proj-group-id') || '';
        if (!pid || pid === excludePid) continue;
        const rect = grp.getBoundingClientRect?.();
        if (!rect || rect.height <= 0) continue;
        if (clientY >= rect.top && clientY <= rect.bottom) {
          const midY = rect.top + rect.height / 2;
          return { el: grp, pid, placement: clientY < midY ? 'before' : 'after' };
        }
      }
      return null;
    }

    $('conv-list').addEventListener('dragstart', (e) => {
      const grp = e.target?.closest?.('.proj-group[data-orderable-proj="1"]');
      if (!grp || !(projSortMode || isDesktopPointerFineEnv())) {
        e.preventDefault?.();
        return;
      }
      const pid = grp.getAttribute('data-proj-group-id') || '';
      if (!pid || isNonProjectBucket(pid)) {
        e.preventDefault?.();
        return;
      }
      activeDragProjectId = pid;
      grp.classList.add('is-dragging');
      try {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', pid);
      } catch {}
    });

    $('conv-list').addEventListener('dragover', (e) => {
      if (!activeDragProjectId) return;
      const hit = resolveDropTargetFromClientY(e.clientY, activeDragProjectId);
      clearProjectDragVisuals();
      const srcEl = $('conv-list')?.querySelector?.('.proj-group[data-proj-group-id="' + CSS.escape(activeDragProjectId) + '"]');
      srcEl?.classList?.add?.('is-dragging');
      if (!hit) return;
      e.preventDefault?.();
      try { e.dataTransfer.dropEffect = 'move'; } catch {}
      hit.el.classList.add(hit.placement === 'after' ? 'drag-over-after' : 'drag-over-before');
    });

    $('conv-list').addEventListener('drop', (e) => {
      if (!activeDragProjectId) return;
      e.preventDefault?.();
      const srcPid = activeDragProjectId;
      const hit = resolveDropTargetFromClientY(e.clientY, srcPid);
      activeDragProjectId = '';
      clearProjectDragVisuals();
      if (pendingConvListRerender) {
        pendingConvListRerender = false;
        if (latestSnap) renderConversationList(latestSnap);
      }
      if (hit && hit.pid && hit.pid !== srcPid) {
        void reorderProjectBeforeOrAfter(srcPid, hit.pid, hit.placement);
      }
    });

    $('conv-list').addEventListener('dragend', () => {
      activeDragProjectId = '';
      clearProjectDragVisuals();
      if (pendingConvListRerender) {
        pendingConvListRerender = false;
        if (latestSnap) renderConversationList(latestSnap);
      }
    });

    $('conv-list').addEventListener('pointerdown', (e) => {
      if (projSortMode) {
        const handleEl = e.target?.closest?.('[data-proj-drag-handle]');
        if (!handleEl) return;
        const pid = handleEl.getAttribute('data-proj-drag-handle') || '';
        if (!pid || isNonProjectBucket(pid)) return;
        e.preventDefault?.();
        e.stopPropagation?.();
        try { handleEl.setPointerCapture?.(e.pointerId); } catch {}
        const grp = handleEl.closest?.('.proj-group[data-orderable-proj="1"]');
        grp?.classList?.add?.('is-dragging');
        touchDragState = { pointerId: e.pointerId, srcPid: pid, targetPid: '', placement: 'before' };
        return;
      }
      if (e.target?.closest?.('.conv-more-trigger')) return;
      if (isDesktopPointerFineEnv() && e.pointerType === 'mouse') return;
      const convBtn = e.target?.closest?.('.conv-item');
      const cid = convBtn?.getAttribute?.('data-cid') || '';
      if (!convBtn || !cid) return;
      if (convLongPressState?.timer) clearTimeout(convLongPressState.timer);
      const startX = Number(e.clientX) || 0;
      const startY = Number(e.clientY) || 0;
      const timer = setTimeout(() => {
        convLongPressState = null;
        suppressNextConvClick = true;
        const conv = findConvByIdAny(cid);
        if (conv) openConvActionMenu(conv, convBtn);
      }, 420);
      convLongPressState = { pointerId: e.pointerId, startX, startY, timer };
    });

    $('conv-list').addEventListener('pointermove', (e) => {
      if (convLongPressState && e.pointerId === convLongPressState.pointerId) {
        const dx = Math.abs((Number(e.clientX) || 0) - convLongPressState.startX);
        const dy = Math.abs((Number(e.clientY) || 0) - convLongPressState.startY);
        if (dx > 8 || dy > 8) {
          clearTimeout(convLongPressState.timer);
          convLongPressState = null;
        }
      }
      if (!touchDragState || e.pointerId !== touchDragState.pointerId) return;
      e.preventDefault?.();
      const hit = resolveDropTargetFromClientY(e.clientY, touchDragState.srcPid);
      clearProjectDragVisuals();
      const srcGrp = Array.from($('conv-list')?.querySelectorAll?.('.proj-group[data-orderable-proj="1"]') || [])
        .find((el) => el.getAttribute('data-proj-group-id') === touchDragState.srcPid);
      srcGrp?.classList?.add?.('is-dragging');
      if (hit) {
        touchDragState.targetPid = hit.pid;
        touchDragState.placement = hit.placement;
        hit.el.classList.add(hit.placement === 'after' ? 'drag-over-after' : 'drag-over-before');
      } else {
        touchDragState.targetPid = '';
      }
    });

    const cancelConvLongPress = () => {
      if (convLongPressState?.timer) {
        clearTimeout(convLongPressState.timer);
        convLongPressState = null;
      }
    };
    const finishTouchProjectDrag = (e) => {
      cancelConvLongPress();
      if (!touchDragState || (e?.pointerId !== undefined && e.pointerId !== touchDragState.pointerId)) return;
      const { srcPid, targetPid, placement } = touchDragState;
      touchDragState = null;
      clearProjectDragVisuals();
      if (pendingConvListRerender) {
        pendingConvListRerender = false;
        if (latestSnap) renderConversationList(latestSnap);
      }
      if (srcPid && targetPid && srcPid !== targetPid) {
        void reorderProjectBeforeOrAfter(srcPid, targetPid, placement);
      }
    };
    $('conv-list').addEventListener('pointerup', finishTouchProjectDrag);
    $('conv-list').addEventListener('pointercancel', () => {
      cancelConvLongPress();
      touchDragState = null;
      clearProjectDragVisuals();
      if (pendingConvListRerender) {
        pendingConvListRerender = false;
        if (latestSnap) renderConversationList(latestSnap);
      }
    });
    $('conv-list').addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const btwPill = e.target?.closest?.('[data-open-btw-cid]');
      if (!btwPill) return;
      e.preventDefault();
      e.stopPropagation();
      btwPill.click();
    });
    $('conv-list').addEventListener('scroll', cancelConvLongPress, { passive: true });
    $('conv-list').addEventListener('contextmenu', (e) => {
      if (projSortMode) return;
      const convBtn = e.target?.closest?.('.conv-item');
      const cid = convBtn?.getAttribute?.('data-cid') || '';
      if (!convBtn || !cid) return;
      const conv = findConvByIdAny(cid);
      if (!conv) return;
      e.preventDefault?.();
      e.stopPropagation?.();
      openConvActionMenu(conv, convBtn, { x: e.clientX, y: e.clientY });
    });

    try {
      window.__projSortHooks = {
        getSortMode: () => projSortMode,
        setSortMode: setProjectSortMode,
        moveProjectOrderRelative,
        reorderProjectBeforeOrAfter,
        commitProjectOrder,
        getOrderedProjectIds: () => getCurrentOrderableProjectIds(latestSnap),
        renderSnapshot
      };
    } catch {}

    $('conv-list').addEventListener('click', async (e) => {
      const sortMoveBtn = e.target?.closest?.('.proj-sort-btn');
      if (sortMoveBtn) {
        e.stopPropagation();
        const pid = sortMoveBtn.getAttribute('data-proj-id') || '';
        const dir = sortMoveBtn.getAttribute('data-proj-move') || '';
        if (pid && dir && !sortMoveBtn.disabled) {
          await moveProjectOrderRelative(pid, dir);
        }
        return;
      }

      if (e.target?.closest?.('[data-proj-drag-handle]')) {
        e.stopPropagation();
        return;
      }

      const convMenuTrigger = e.target?.closest?.('.conv-more-trigger');
      if (convMenuTrigger) {
        e.stopPropagation();
        e.preventDefault();
        const cid = convMenuTrigger.getAttribute('data-conv-more-menu') || '';
        if (cid && openMenuConvId === cid) {
          closeConvActionMenu();
        } else if (cid) {
          const conv = findConvByIdAny(cid);
          if (conv) openConvActionMenu(conv, convMenuTrigger);
        }
        return;
      }

      const emptyActBtn = e.target?.closest?.('[data-empty-action]');
      if (emptyActBtn) {
        const act = emptyActBtn.getAttribute('data-empty-action');
        if (act === 'new-project') {
          void openCreateProjectModal();
        } else if (act === 'new-chat') {
          const eff = getEffectiveSelectedProject(latestSnap);
          await startNewConversationInProject(eff.id, eff.name);
        } else if (act === 'retry-archived') {
          void loadArchivedConversations({ force: true });
        } else if (act === 'back-projects') {
          exitArchivedView('projects');
        }
        return;
      }

      const pgrpCreateBtn = e.target?.closest?.('[data-pgrp-create]');
      if (pgrpCreateBtn) {
        e.stopPropagation();
        openProjectGroupEditorDialog({ mode: 'create' });
        return;
      }

      const pgrpManageBtn = e.target?.closest?.('[data-pgrp-manage]');
      if (pgrpManageBtn) {
        e.stopPropagation();
        openProjectGroupEditorDialog({ mode: 'manage', groupId: pgrpManageBtn.getAttribute('data-pgrp-manage') || '' });
        return;
      }

      const pgrpToggleBtn = e.target?.closest?.('[data-pgrp-toggle]');
      if (pgrpToggleBtn) {
        e.stopPropagation();
        const gid = pgrpToggleBtn.getAttribute('data-pgrp-toggle') || '';
        const nextGroups = remoteProjectGroupsData.groups.map((g) => (g.id === gid ? { ...g, collapsed: !g.collapsed } : g));
        await persistRemoteProjectGroups({ ...remoteProjectGroupsData, groups: nextGroups });
        return;
      }

      const pgrpMenuBtn = e.target?.closest?.('[data-pgrp-menu]');
      if (pgrpMenuBtn) {
        e.stopPropagation();
        openProjectGroupActionMenu(pgrpMenuBtn.getAttribute('data-pgrp-menu') || '');
        return;
      }

      const projMoveGroupBtn = e.target?.closest?.('[data-proj-group-move]');
      if (projMoveGroupBtn) {
        e.stopPropagation();
        const pid = projMoveGroupBtn.getAttribute('data-proj-group-move') || '';
        if (pid) openAssignProjectToGroupDialog(pid);
        return;
      }

      const rfldCreateBtn = e.target?.closest?.('[data-rfld-create]');
      if (rfldCreateBtn) {
        e.stopPropagation();
        openRemoteFolderEditorDialog({ mode: 'create' });
        return;
      }

      const rfldSortBtn = e.target?.closest?.('[data-rfld-sort-toggle]');
      if (rfldSortBtn) {
        e.stopPropagation();
        const nextSort = remoteConvFoldersData.sortMode === 'recent' ? 'manual' : 'recent';
        await persistRemoteConvFolders({ ...remoteConvFoldersData, sortMode: nextSort });
        showToast(nextSort === 'recent' ? '文件夹已切换为按最近活跃排序' : '文件夹已切换为手动排序');
        return;
      }

      const rfldToggleBtn = e.target?.closest?.('[data-rfld-toggle]');
      if (rfldToggleBtn) {
        e.stopPropagation();
        const fid = rfldToggleBtn.getAttribute('data-rfld-toggle') || '';
        const nextFolders = remoteConvFoldersData.folders.map((f) => (f.id === fid ? { ...f, collapsed: !f.collapsed } : f));
        await persistRemoteConvFolders({ ...remoteConvFoldersData, folders: nextFolders });
        return;
      }

      const rfldManageBtn = e.target?.closest?.('[data-rfld-manage]');
      if (rfldManageBtn) {
        e.stopPropagation();
        openRemoteFolderEditorDialog({ mode: 'manage', folderId: rfldManageBtn.getAttribute('data-rfld-manage') || '' });
        return;
      }

      const rfldMenuBtn = e.target?.closest?.('[data-rfld-menu]');
      if (rfldMenuBtn) {
        e.stopPropagation();
        openRemoteFolderActionMenu(rfldMenuBtn.getAttribute('data-rfld-menu') || '');
        return;
      }

      const rfldRemoveBtn = e.target?.closest?.('[data-rfld-remove]');
      if (rfldRemoveBtn) {
        e.stopPropagation();
        const cid = rfldRemoveBtn.getAttribute('data-rfld-remove') || '';
        const fid = rfldRemoveBtn.getAttribute('data-rfld-id') || '';
        if (cid && fid) {
          const nextFolders = remoteConvFoldersData.folders.map((f) => (
            f.id === fid ? { ...f, conversationIds: f.conversationIds.filter((x) => x !== cid) } : f
          ));
          await persistRemoteConvFolders({ ...remoteConvFoldersData, folders: nextFolders });
          showToast('已从文件夹移出');
        }
        return;
      }

      const btwPill = e.target?.closest?.('[data-open-btw-cid]');
      if (btwPill) {
        e.stopPropagation();
        e.preventDefault();
        const targetCid = btwPill.getAttribute('data-open-btw-cid') || '';
        const targetSqId = btwPill.getAttribute('data-open-btw-sqid') || '';
        if (targetCid) {
          const curSid = String((typeof selectedConversationId === 'string' && selectedConversationId) || latestSnap?.sessionId || '').trim();
          if (curSid === targetCid) {
            if (typeof openBtwPanel === 'function') openBtwPanel({ sideQuestionId: targetSqId });
            if (!isLeftSidebarDocked() && typeof closeDrawer === 'function') closeDrawer();
          } else {
            pendingOpenBtwTarget = { parentId: targetCid, sqId: targetSqId };
            if (!isLeftSidebarDocked() && typeof closeDrawer === 'function') closeDrawer();
            if (typeof switchConversationById === 'function') {
              void switchConversationById(targetCid);
            }
          }
        }
        return;
      }

      const rfldConvRow = e.target?.closest?.('.rfld-conv-row[data-conv-id]');
      if (rfldConvRow) {
        e.stopPropagation();
        const cid = rfldConvRow.getAttribute('data-conv-id') || '';
        if (cid) {
          await switchConversationById(cid);
          if (typeof closeDrawer === 'function') closeDrawer();
        }
        return;
      }

      const editProjBtn = e.target?.closest?.('.proj-edit-btn');
      if (editProjBtn) {
        e.stopPropagation();
        const pid = editProjBtn.getAttribute('data-edit-proj') || '';
        if (pid) await openEditProjectModal(pid);
        return;
      }

      const newProjBtn = e.target?.closest?.('.proj-new-btn');
      if (newProjBtn) {
        e.stopPropagation();
        const pid = newProjBtn.getAttribute('data-new-proj') || '';
        if (!pid) return;
        const matchedProj = (latestSnap?.projects || []).find((p) => p.id === pid);
        await startNewConversationInProject(pid, matchedProj?.name || '');
        return;
      }

      const emptySecToggle = e.target?.closest?.('[data-proj-empty-toggle]');
      if (emptySecToggle) {
        e.stopPropagation();
        emptyProjectsExpanded = !emptyProjectsExpanded;
        if (latestSnap) renderConversationList(latestSnap, { forceList: true, skipNotifications: true });
        return;
      }

      const toggleBtn = e.target?.closest?.('.proj-toggle') || e.target?.closest?.('.proj-head')?.querySelector?.('.proj-toggle');
      if (toggleBtn) {
        const pid = toggleBtn.getAttribute('data-proj-toggle') || '';
        if (!pid) return;
        if (projSortMode) return;
        const wasSelected = getEffectiveSelectedProject(latestSnap).id === pid;
        const clickedChev = Boolean(e.target?.closest?.('.proj-chev'));
        const isEmptyGroup = Boolean(toggleBtn.closest?.('.proj-group')?.classList?.contains('is-empty'));
        const matchedProj = (latestSnap?.projects || []).find((p) => p && p.id === pid);
        setUserSelectedProject(pid, matchedProj?.name || '');
        syncNewChatButtonUi(latestSnap);
        const isCurrentlyCollapsed = toggleBtn.getAttribute('aria-expanded') === 'false' || Boolean(collapsedProjMap[pid]);
        const isAutoCollapsed = toggleBtn.closest?.('.proj-group')?.getAttribute('data-auto-collapsed') === '1';
        if (!isEmptyGroup) {
          if (isCurrentlyCollapsed) {
            delete collapsedProjMap[pid];
            if (isAutoCollapsed) {
              expandedProjMap[pid] = true;
            }
            saveConvUiPrefs();
          } else if (wasSelected || clickedChev || isNonProjectBucket(pid)) {
            delete expandedProjMap[pid];
            collapsedProjMap[pid] = true;
            saveConvUiPrefs();
          }
        }
        if (latestSnap) renderConversationList(latestSnap);
        return;
      }

      const moreBtn = e.target?.closest?.('.conv-more-btn');
      if (moreBtn) {
        if (moreBtn.getAttribute('data-arch-more') === '1') {
          await loadArchivedConversations({ append: true, cursor: archivedNextCursor });
          return;
        }
        const projMorePid = moreBtn.getAttribute('data-proj-more') || '';
        if (projMorePid) {
          await loadMoreConversations({ projectId: projMorePid });
        } else {
          const merged = getMergedConversations(latestSnap);
          const totalCount = Math.max(merged.length, Number(latestSnap?.totalConversations) || 0);
          if (merged.length < totalCount) {
            await loadMoreConversations({ projectId: '' });
          } else {
            recentDisplayLimit = Math.max(recentDisplayLimit + 150, totalCount);
            if (latestSnap) renderConversationList(latestSnap);
          }
        }
        return;
      }

      function applyOptimisticSidebarConvClick(clickedBtn) {
        const convListEl = $('conv-list');
        if (!convListEl || !clickedBtn) return;
        convListEl.querySelectorAll('.conv-row-wrap').forEach((el) => {
          el.classList.remove('active');
        });
        convListEl.querySelectorAll('.conv-item').forEach((el) => {
          if (el !== clickedBtn) el.classList.remove('active');
        });
        clickedBtn.closest?.('.conv-row-wrap')?.classList?.add?.('active');
        clickedBtn.classList.add('active');
        clickedBtn.classList.remove('is-unread');
        clickedBtn.querySelector?.('.conv-unread-dot')?.remove?.();
        const effId = getEffectiveSelectedProject(latestSnap).id;
        convListEl.querySelectorAll('.proj-group').forEach((grp) => {
          const grpPid = grp.querySelector('.proj-toggle')?.getAttribute('data-proj-toggle') || '';
          grp.classList.toggle('is-current', Boolean(effId && grpPid === effId));
        });
        convListEl.dataset.lastHtml = '';
      }

      const projBtn = e.target?.closest?.('.proj-item');
      if (projBtn && projBtn.dataset.projKey) {
        const projKey = projBtn.dataset.projKey;
        activeDrawerProject = projKey;
        renderDrawerProjectsAndConversations(latestSnap, true);
        const groups = normalizeProjectGroups(latestSnap);
        const pickedGrp = groups.find((g) => g.key === projKey);
        if (pickedGrp && pickedGrp.isCollapsed && !pickedGrp.conversations.length) {
          try {
            await apiAction({ action: 'expand-project', groupId: pickedGrp.id, name: pickedGrp.name });
          } catch {}
        }
        return;
      }

      if (suppressNextConvClick) {
        suppressNextConvClick = false;
        return;
      }
      const btn = e.target?.closest?.('.conv-item');
      const cid = btn?.getAttribute('data-cid') || btn?.dataset?.cid || '';
      if (!btn || !cid) return;
      const matchedConv = findConvByIdAny(cid);
      const mySwitchSelEpoch = matchedConv
        ? setUserSelectedProject(matchedConv.projectId, matchedConv.projectName)
        : selectedProjectEpoch;
      const wasActiveManualUnread = Boolean(matchedConv && matchedConv.unread && String(latestSnap?.sessionId || '') === cid);
      if (matchedConv) {
        matchedConv.unread = false;
        matchedConv.completedUnread = false;
        matchedConv.manualUnread = false;
        syncAppBadgeCount(computeClientCompletedUnreadCount(getMergedConversations(latestSnap)));
        syncNewChatButtonUi(latestSnap);
      }
      if (wasActiveManualUnread) {
        void postConversationApi('/api/conversations/' + encodeURIComponent(cid) + '/unread', { unread: false }).catch(() => null);
      }
      applyOptimisticSidebarConvClick(btn);
      const prevSessionIdBeforeSwitch = (
        latestSnap &&
        latestSnap.ok !== false &&
        !latestSnap.isolatedError &&
        latestSnap.sessionId &&
        latestSnap.sessionId !== '__new__'
      ) ? String(latestSnap.sessionId) : '';
      const prevSessionId = String(latestSnap?.sessionId || '');
      const isSwitchingToOther = Boolean(cid && prevSessionId && prevSessionId !== cid);
      const myNavSeqSnapshot = lastNavActionSeq;
      if (isSwitchingToOther) {
        saveCurrentSessionToClientCache();
      }
      const cacheHit = isSwitchingToOther ? restoreSessionFromClientCache(cid) : false;
      if (isSwitchingToOther && !cacheHit) {
        msgEl.classList.add('is-switching');
        if (matchedConv?.title) $('conv-title').textContent = matchedConv.title;
        if (matchedConv) syncTopbarProjectBadge(matchedConv.projectName || '');
        const dock = $('approval-dock');
        if (dock && !dock.hidden) {
          dock.hidden = true;
          dock.innerHTML = '';
          dock.dataset.promptSig = '';
        }
        if (typeof hideChatNavFloat === 'function') hideChatNavFloat();
      }
      if (!isLeftSidebarDocked()) closeDrawer();
      stickBottom = true;
      if (!cacheHit) showToast('正在切换会话…');
      try {
        applySelectedConversation(cid);
        const r = await apiAction({ action: 'switch-conversation', id: cid, isolated: true });
        if (!r) return;
        if (!r?.ok && mySwitchSelEpoch === selectedProjectEpoch) {
          const clEl = $('conv-list');
          if (clEl) clEl.dataset.lastHtml = '';
          showToast(r?.error || r?.actionResult?.error || '切换会话失败，请检查电脑端连接或刷新重试');
          if (lastNavActionSeq === myNavSeqSnapshot + 1) {
            if (prevSessionIdBeforeSwitch && clientConvSnapCache.has(prevSessionIdBeforeSwitch)) {
              applySelectedConversation(prevSessionIdBeforeSwitch);
              restoreSessionFromClientCache(prevSessionIdBeforeSwitch);
            } else if (latestSnap) {
              $('conv-title').textContent = latestSnap.title || 'Antigravity';
              syncTopbarProjectBadge(resolveConversationProjectName(latestSnap));
            }
          }
        }
      } catch (err) {
        if (mySwitchSelEpoch === selectedProjectEpoch) {
          const clEl = $('conv-list');
          if (clEl) clEl.dataset.lastHtml = '';
          showToast(humanizeRemoteError(err?.message, '切换会话失败，请检查电脑端连接或刷新重试'));
          if (lastNavActionSeq === myNavSeqSnapshot + 1) {
            if (prevSessionIdBeforeSwitch && clientConvSnapCache.has(prevSessionIdBeforeSwitch)) {
              applySelectedConversation(prevSessionIdBeforeSwitch);
              restoreSessionFromClientCache(prevSessionIdBeforeSwitch);
            } else if (latestSnap) {
              $('conv-title').textContent = latestSnap.title || 'Antigravity';
              syncTopbarProjectBadge(resolveConversationProjectName(latestSnap));
            }
          }
        }
      } finally {
        if (lastNavActionSeq === myNavSeqSnapshot + 1) {
          msgEl.classList.remove('is-switching');
        }
      }
    });
    async function switchConversationById(cid) {
      const targetId = String(cid || '').trim();
      if (!targetId) return { ok: false, error: '缺少会话 ID' };
      const matchedConv = getMergedConversations(latestSnap).find((x) => x && x.id === targetId);
      if (matchedConv) {
        matchedConv.unread = false;
        matchedConv.completedUnread = false;
        syncAppBadgeCount(computeClientCompletedUnreadCount(getMergedConversations(latestSnap)));
      }
      saveCurrentSessionToClientCache();
      restoreSessionFromClientCache(targetId);
      applySelectedConversation(targetId);
      try {
        const r = await apiAction({ action: 'switch-conversation', id: targetId, isolated: true });
        if (!r || r.ok === false) {
          return { ok: false, error: r?.error || r?.actionResult?.error || '切换会话失败' };
        }
        return r;
      } catch (err) {
        return { ok: false, error: err?.message || '切换会话失败' };
      }
    }

    let convSearchQuery = '';
    let convSearchScope = 'all';
    let convSearchProjectId = '';
    let convSearchFacets = [];
    let convSearchKbIdx = -1;
    let convSearchTimer = 0;
    let convSearchAbort = null;
    let convSearchResults = [];
    let convSearchFlashTimer = 0;
    let convSearchLastFlashEl = null;

    function syncConvSearchUiControls() {
      const hasQ = Boolean(convSearchQuery.trim());
      const clr = $('conv-search-clear');
      const scopesEl = $('conv-search-scopes');
      const projsEl = $('conv-search-projects');
      if (clr) clr.hidden = !hasQ;
      if (scopesEl) scopesEl.hidden = !hasQ;
      if (projsEl) {
        if (!hasQ || (!convSearchFacets.length && !convSearchProjectId)) {
          projsEl.hidden = true;
          projsEl.innerHTML = '';
        } else {
          projsEl.hidden = false;
          const pills = [{ projectId: '', projectName: '全部项目', count: 0 }, ...convSearchFacets];
          if (convSearchProjectId && !pills.some((p) => p.projectId === convSearchProjectId)) {
            const matchedProj = (Array.isArray(latestSnap?.projects) ? latestSnap.projects : []).find((p) => p && p.id === convSearchProjectId);
            pills.push({ projectId: convSearchProjectId, projectName: matchedProj?.name || convSearchProjectId, count: 0 });
          }
          projsEl.innerHTML = pills.map((p) => {
            const act = p.projectId === convSearchProjectId;
            return '<button type="button" class="conv-search-proj-pill' + (act ? ' active' : '') + '" data-search-proj="' + esc(p.projectId) + '">' +
              esc(p.projectName || p.projectId) + (p.count > 0 ? ' (' + p.count + ')' : '') +
            '</button>';
          }).join('');
        }
      }
    }

    function resetConvSearchAndRestoreList(shouldRender = true) {
      const hadQuery = Boolean(convSearchQuery.trim());
      convSearchQuery = '';
      convSearchProjectId = '';
      convSearchFacets = [];
      convSearchKbIdx = -1;
      convSearchResults = [];
      clearTimeout(convSearchTimer);
      if (convSearchAbort) {
        try { convSearchAbort.abort(); } catch {}
        convSearchAbort = null;
      }
      const inp = $('conv-search-input');
      if (inp && inp.value) inp.value = '';
      syncConvSearchUiControls();
      const convList = $('conv-list');
      if (convList && hadQuery) convList.dataset.lastHtml = '';
      if (shouldRender && latestSnap) {
        renderConversationList(latestSnap, { forceList: true, skipNotifications: true });
      }
    }

    function formatInlineTextMatchHtml(rawText, idx, len) {
      const raw = String(rawText || '');
      if (!Number.isInteger(idx) || !Number.isInteger(len) || idx < 0 || len <= 0 || idx + len > raw.length) {
        return esc(raw);
      }
      const before = raw.slice(0, idx);
      const mid = raw.slice(idx, idx + len);
      const after = raw.slice(idx + len);
      return esc(before) + '<mark class="conv-search-mark">' + esc(mid) + '</mark>' + esc(after);
    }

    function formatSearchSnippetHtml(hit) {
      return formatInlineTextMatchHtml(hit?.snippet, Number(hit?.matchIndex), Number(hit?.matchLength));
    }

    function renderSearchResultsList(query, results, meta) {
      const convList = $('conv-list');
      if (!convList) return;
      convList.dataset.lastHtml = '';
      const kindMap = { prompt: '提问', response: '回复', code: '代码块', command: '命令', output: '输出' };
      const qRaw = String(query || '').trim();
      const qLower = qRaw.toLowerCase();
      const titleHits = [];
      if (convSearchScope === 'all' && qLower && !meta?.error) {
        const merged = getMergedConversations(latestSnap);
        for (const c of merged) {
          if (!c || !c.id) continue;
          if (convSearchProjectId && String(c.projectId || '') !== convSearchProjectId) continue;
          const t = String(c.title || '');
          const pos = t.toLowerCase().indexOf(qLower);
          if (pos >= 0 && titleHits.length < 8) {
            titleHits.push({
              conversationId: c.id,
              title: t,
              projectId: String(c.projectId || ''),
              projectName: String(c.projectName || ''),
              archived: Boolean(c.archived),
              titleMatchIndex: pos,
              titleMatchLength: qLower.length,
              kind: 'title',
              snippet: '匹配对话标题 · 点击打开',
              matchIndex: -1,
              matchLength: 0,
              turnIndex: -1,
              timestampMs: Number(c.updatedAt) || 0
            });
          }
        }
      }
      const combined = meta?.error ? [] : [...titleHits, ...(Array.isArray(results) ? results : [])];
      convSearchResults = combined;
      if (convSearchKbIdx >= combined.length) convSearchKbIdx = combined.length ? 0 : -1;
      if (meta?.error) {
        convList.innerHTML = renderPanelStateHtml({
          icon: EMPTY_CHAT_ICON_SVG,
          compact: true,
          isError: true,
          title: '暂时无法搜索历史对话',
          desc: meta.errorMessage || '连接电脑端检索服务失败，你的历史记录完好无损，请确认连接后重试',
          actionLabel: '重试搜索',
          actionAttr: 'data-search-retry="1"'
        });
        return;
      }
      if (!combined.length) {
        if (meta?.loading) {
          convList.innerHTML = renderPanelStateHtml({
            icon: EMPTY_CHAT_ICON_SVG,
            compact: true,
            title: '正在搜索历史对话…',
            desc: '正在检索标题、正文与代码块，请稍候'
          });
        } else {
          const shortQ = qRaw.length > 20 ? (qRaw.slice(0, 20) + '…') : qRaw;
          convList.innerHTML = renderPanelStateHtml({
            icon: EMPTY_CHAT_ICON_SVG,
            compact: true,
            title: '没找到包含“' + shortQ + '”的记录',
            desc: '换个关键词，或切换为「全部」范围再试试'
          });
        }
        return;
      }
      const metaText = '找到 ' + combined.length + ' 条'
        + (meta?.truncated ? '（仅展示前 30 条，可细化关键词）' : '')
        + (meta?.loading ? ' · 正在补充检索正文与代码…' : '');
      const itemsHtml = combined.map((hit, idx) => {
        const kLabel = hit.kind === 'title' ? '标题' : (kindMap[hit.kind] || '内容');
        const titleStr = hit.title || hit.conversationId || '';
        const titleHtml = (hit.kind === 'title' && Number.isInteger(hit.titleMatchIndex))
          ? formatInlineTextMatchHtml(titleStr, hit.titleMatchIndex, hit.titleMatchLength)
          : esc(titleStr);
        const rel = hit.timestampMs ? formatRelTime(hit.timestampMs) : '';
        return '<button class="conv-search-item' + (idx === convSearchKbIdx ? ' is-kb-selected' : '') + '" type="button" data-search-hit-idx="' + idx + '">' +
          '<div class="conv-search-head">' +
            '<span class="conv-search-title">' + titleHtml + '</span>' +
            (hit.projectName ? '<span class="conv-search-proj">' + esc(hit.projectName) + '</span>' : '') +
            (hit.archived ? '<span class="conv-search-arch">已归档</span>' : '') +
            '<span class="conv-search-kind">' + esc(kLabel) + '</span>' +
            (rel ? '<span class="conv-search-time">' + esc(rel) + '</span>' : '') +
          '</div>' +
          '<div class="conv-search-snippet">' + formatSearchSnippetHtml(hit) + '</div>' +
        '</button>';
      }).join('');
      convList.innerHTML = '<div class="conv-search-meta">' + esc(metaText) + '</div>' + itemsHtml;
    }

    function findMessageDomForSearchHit(hit) {
      if (!msgEl || !hit) return null;
      const nodes = Array.from(msgEl.querySelectorAll('[data-msg-idx]'));
      if (!nodes.length) return null;
      const needle = String(convSearchQuery || '').trim().toLowerCase();
      const rawSeg = String(hit.snippet || '').replace(/^…|…$/g, '').trim();
      const probe = rawSeg.slice(0, 28).toLowerCase();
      if (probe && probe.length >= 4) {
        const byProbe = nodes.find(n => (n.textContent || '').toLowerCase().includes(probe));
        if (byProbe) return byProbe;
      }
      if (needle) {
        const wantUser = hit.kind === 'prompt';
        const candidates = nodes.filter(n => (n.textContent || '').toLowerCase().includes(needle));
        const roleMatch = candidates.find(n => wantUser ? (n.classList.contains('user') || n.classList.contains('msg-user-group')) : n.classList.contains('assistant'));
        if (roleMatch) return roleMatch;
        if (candidates[0]) return candidates[0];
      }
      if (Number.isInteger(hit.turnIndex) && hit.turnIndex >= 0) {
        const userNodes = nodes.filter(n => n.classList.contains('user') || n.classList.contains('msg-user-group'));
        if (userNodes[hit.turnIndex]) return userNodes[hit.turnIndex];
      }
      return null;
    }

    async function jumpToSearchHit(hit) {
      if (!hit || !hit.conversationId) return;
      try { $('conv-search-input')?.blur?.(); } catch {}
      if (!isLeftSidebarDocked()) closeDrawer();
      await switchConversationById(hit.conversationId);
      if (hit.kind === 'title') return;
      let targetEl = findMessageDomForSearchHit(hit);
      if (!targetEl && activeMsgHistorySource === 'trajectory') {
        for (let pageTry = 0; pageTry < 2 && !targetEl; pageTry++) {
          const msgs = getOrderedSessionMessages();
          const earliestIdx = msgs.length ? Math.max(0, Number(msgs[0].msgIndex) || 0) : 0;
          if (!(earliestIdx > 0)) break;
          await loadEarlierMessages();
          targetEl = findMessageDomForSearchHit(hit);
        }
      }
      if (!targetEl && msgEl) {
        await new Promise(r => setTimeout(r, 220));
        targetEl = findMessageDomForSearchHit(hit);
      }
      if (targetEl && msgEl) {
        stickBottom = false;
        const m = measureMsgViewportMetrics(targetEl);
        if (m) {
          const top = Math.max(0, (msgEl.scrollTop || 0) + m.offset - 24);
          setMsgScrollTop(top);
        } else if (typeof targetEl.scrollIntoView === 'function') {
          targetEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
        if (convSearchFlashTimer) {
          clearTimeout(convSearchFlashTimer);
          convSearchFlashTimer = 0;
        }
        if (convSearchLastFlashEl && convSearchLastFlashEl !== targetEl) {
          try { convSearchLastFlashEl.classList.remove('msg-rail-flash'); } catch {}
        }
        convSearchLastFlashEl = targetEl;
        targetEl.classList.add('msg-rail-flash');
        convSearchFlashTimer = setTimeout(() => {
          convSearchFlashTimer = 0;
          try { targetEl.classList.remove('msg-rail-flash'); } catch {}
        }, 1600);
      } else {
        showToast('已打开该对话，该消息在更早历史中，请上滑加载更多');
      }
    }

    async function executeTranscriptSearchNow() {
      const q = convSearchQuery.trim();
      if (!q) {
        if (latestSnap) renderConversationList(latestSnap, { forceList: true, skipNotifications: true });
        return;
      }
      if (convSearchAbort) {
        try { convSearchAbort.abort(); } catch {}
      }
      const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
      convSearchAbort = ctrl;
      renderSearchResultsList(q, [], { loading: true });
      try {
        let url = (apiBase || '') + '/api/search/transcripts?q=' + encodeURIComponent(q) + '&scope=' + encodeURIComponent(convSearchScope) + '&limit=30';
        if (convSearchProjectId) url += '&projectId=' + encodeURIComponent(convSearchProjectId);
        const facetUrl = convSearchProjectId
          ? ((apiBase || '') + '/api/search/transcripts?q=' + encodeURIComponent(q) + '&scope=' + encodeURIComponent(convSearchScope) + '&limit=1')
          : '';
        const [res, facetRes] = await Promise.all([
          fetchWithTimeout(url, { headers: authHeaders(), cache: 'no-store' }, 8000, ctrl),
          facetUrl ? fetchWithTimeout(facetUrl, { headers: authHeaders(), cache: 'no-store' }, 8000, ctrl).catch(() => null) : Promise.resolve(null)
        ]);
        if (ctrl && convSearchAbort !== ctrl) return;
        if (res.status === 401) {
          location.reload();
          return;
        }
        let data = null;
        try { data = await res.json(); } catch {}
        let facetData = null;
        if (facetRes && facetRes.ok) {
          try { facetData = await facetRes.json(); } catch {}
        }
        if (q !== convSearchQuery.trim()) return;
        if (!res.ok || data?.ok === false) {
          renderSearchResultsList(q, [], {
            loading: false,
            error: true,
            errorMessage: typeof data?.error === 'string' ? data.error : ''
          });
          return;
        }
        const nextFacets = Array.isArray(facetData?.projectFacets)
          ? facetData.projectFacets
          : (!convSearchProjectId && Array.isArray(data?.projectFacets) ? data.projectFacets : null);
        if (nextFacets) {
          convSearchFacets = nextFacets;
          syncConvSearchUiControls();
        }
        renderSearchResultsList(q, Array.isArray(data?.results) ? data.results : [], {
          loading: false,
          truncated: Boolean(data?.truncated)
        });
      } catch (err) {
        if (err && err.name === 'AbortError') return;
        if (q === convSearchQuery.trim()) {
          renderSearchResultsList(q, [], { loading: false, error: true });
        }
      }
    }

    function setupDrawerSearchControls() {
      const inp = $('conv-search-input');
      const clr = $('conv-search-clear');
      const scopesEl = $('conv-search-scopes');
      const projsEl = $('conv-search-projects');
      const convList = $('conv-list');
      if (!inp) return;
      inp.addEventListener('input', () => {
        convSearchQuery = String(inp.value || '');
        convSearchKbIdx = -1;
        syncConvSearchUiControls();
        clearTimeout(convSearchTimer);
        if (!convSearchQuery.trim()) {
          resetConvSearchAndRestoreList(true);
          return;
        }
        convSearchTimer = setTimeout(() => { void executeTranscriptSearchNow(); }, 260);
      });
      inp.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          if (convSearchQuery.trim()) {
            e.preventDefault();
            e.stopPropagation();
            resetConvSearchAndRestoreList(true);
          }
          return;
        }
        if (!convSearchResults.length) return;
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          convSearchKbIdx = (convSearchKbIdx + 1) % convSearchResults.length;
          convList?.querySelectorAll('.conv-search-item').forEach((el, i) => {
            el.classList.toggle('is-kb-selected', i === convSearchKbIdx);
            if (i === convSearchKbIdx) try { el.scrollIntoView({ block: 'nearest' }); } catch {}
          });
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          convSearchKbIdx = (convSearchKbIdx - 1 + convSearchResults.length) % convSearchResults.length;
          convList?.querySelectorAll('.conv-search-item').forEach((el, i) => {
            el.classList.toggle('is-kb-selected', i === convSearchKbIdx);
            if (i === convSearchKbIdx) try { el.scrollIntoView({ block: 'nearest' }); } catch {}
          });
        } else if (e.key === 'Enter' && !e.isComposing) {
          const hit = convSearchResults[convSearchKbIdx >= 0 ? convSearchKbIdx : 0];
          if (hit) {
            e.preventDefault();
            void jumpToSearchHit(hit);
          }
        }
      });
      document.addEventListener('keydown', (e) => {
        if ((e.metaKey || e.ctrlKey) && String(e.key || '').toLowerCase() === 'k' && !e.shiftKey && !e.altKey) {
          e.preventDefault();
          if (!isLeftSidebarDocked() && !backdropEl.classList.contains('open')) openDrawer();
          else if (isLeftSidebarDocked() && document.body.classList.contains('sidebar-collapsed')) {
            document.body.classList.remove('sidebar-collapsed');
            syncSidebarDockLayout();
          }
          setTimeout(() => { try { inp.focus(); inp.select?.(); } catch {} }, 20);
        }
      });
      clr?.addEventListener('click', () => {
        resetConvSearchAndRestoreList(true);
      });
      projsEl?.addEventListener('click', (e) => {
        const pb = e.target?.closest?.('[data-search-proj]');
        if (!pb) return;
        convSearchProjectId = pb.getAttribute('data-search-proj') || '';
        convSearchKbIdx = -1;
        syncConvSearchUiControls();
        if (convSearchQuery.trim()) void executeTranscriptSearchNow();
      });
      scopesEl?.addEventListener('click', (e) => {
        const btn = e.target?.closest?.('[data-search-scope]');
        if (!btn) return;
        const sc = btn.getAttribute('data-search-scope') || 'all';
        convSearchScope = sc;
        scopesEl.querySelectorAll('[data-search-scope]').forEach((b) => {
          const act = b.getAttribute('data-search-scope') === sc;
          b.classList.toggle('active', act);
          b.setAttribute('aria-pressed', act ? 'true' : 'false');
        });
        if (convSearchQuery.trim()) {
          void executeTranscriptSearchNow();
        }
      });
      convList?.addEventListener('click', (e) => {
        const retryBtn = e.target?.closest?.('[data-search-retry="1"]');
        if (retryBtn) {
          e.stopPropagation();
          void executeTranscriptSearchNow();
          return;
        }
        const hitBtn = e.target?.closest?.('[data-search-hit-idx]');
        if (!hitBtn) return;
        e.stopPropagation();
        const idx = Number(hitBtn.getAttribute('data-search-hit-idx'));
        const hit = Number.isInteger(idx) ? convSearchResults[idx] : null;
        if (hit) void jumpToSearchHit(hit);
      });
    }
    setupDrawerSearchControls();

    if ($('btn-follow-desktop')) {
      $('btn-follow-desktop').onclick = async () => {
        if (!isLeftSidebarDocked()) closeDrawer();
        stickBottom = true;
        showToast('正在同步桌面端当前会话…');
        const prevConvId = selectedConversationId;
        try {
          applySelectedConversation('');
          const r = await apiAction({ action: 'switch-conversation', id: 'follow-desktop' });
          if (r?.ok) {
            const deskId = String(r?.snapshot?.activeConversationId || r?.snapshot?.sessionId || '').trim();
            if (isPersistableConversationId(deskId)) {
              applySelectedConversation(deskId);
            }
            showToast('已同步桌面当前会话');
          } else {
            if (isPersistableConversationId(prevConvId)) applySelectedConversation(prevConvId);
            showToast(r?.error || r?.actionResult?.error || '同步桌面会话失败，请检查连接状态后重试');
          }
        } catch (err) {
          if (isPersistableConversationId(prevConvId)) applySelectedConversation(prevConvId);
          showToast(humanizeRemoteError(err?.message, '同步桌面会话失败，请检查连接状态后重试'));
        }
      };
    }
    $('btn-left-dock-toggle')?.addEventListener('click', (e) => {
      e?.stopPropagation?.();
      toggleLeftSidebarDock();
    });
    $('btn-drawer').addEventListener('click', () => {
      if (isLeftSidebarDocked()) {
        document.body.classList.toggle('sidebar-collapsed');
        syncSidebarDockLayout();
      } else {
        openDrawer();
      }
    });
    backdropEl.addEventListener('click', (e) => { if (!isLeftSidebarDocked() && e.target === backdropEl) closeDrawer(); });
    $('btn-new-chat').addEventListener('click', async () => {
      await startNewConversationInProject('', '');
    });
    const handleLayoutChange = () => {
      syncSidebarDockLayout();
      if (latestSnap && typeof maybeAutoDockWidePreviewSidebar === 'function') {
        maybeAutoDockWidePreviewSidebar();
      }
      if (typeof autoGrow === 'function') autoGrow();
    };
    window.addEventListener('resize', handleLayoutChange);
    if (desktopMq) {
      if (typeof desktopMq.addEventListener === 'function') desktopMq.addEventListener('change', handleLayoutChange);
      else if (typeof desktopMq.addListener === 'function') desktopMq.addListener(handleLayoutChange);
    }
    if (wideWorkbenchMq) {
      if (typeof wideWorkbenchMq.addEventListener === 'function') wideWorkbenchMq.addEventListener('change', handleLayoutChange);
      else if (typeof wideWorkbenchMq.addListener === 'function') wideWorkbenchMq.addListener(handleLayoutChange);
    }
    for (const mq of [pointerFineHoverMq, pointerCoarseMq, hoverNoneMq]) {
      if (!mq) continue;
      if (typeof mq.addEventListener === 'function') mq.addEventListener('change', handleLayoutChange);
      else if (typeof mq.addListener === 'function') mq.addListener(handleLayoutChange);
    }
    syncSidebarDockLayout();

    // 全屏随手右滑打开左侧抽屉 & 左滑关闭抽屉（仅左侧抽屉非长驻模式启用）
    let swipeState = null;
    document.addEventListener('touchstart', (e) => {
      if (isLeftSidebarDocked() || e.touches.length !== 1) { swipeState = null; return; }
      const selStr = typeof window !== 'undefined' && typeof window.getSelection === 'function' ? String(window.getSelection()?.toString() || '').trim() : '';
      if (selStr.length > 0) { swipeState = null; return; }
      const t = e.touches[0];
      const isOpen = backdropEl.classList.contains('open');
      const target = e.target;
      if (touchDragState || activeDragProjectId || target?.closest?.('[data-proj-drag-handle], .proj-sort-actions')) {
        swipeState = null;
        return;
      }
      if (!isOpen) {
        if (
          !$('quota-drawer').hidden ||
          !$('context-drawer').hidden ||
          !$('sheet-backdrop').hidden ||
          !$('proj-modal-backdrop').hidden ||
          ($('conv-dialog-backdrop') && !$('conv-dialog-backdrop').hidden) ||
          ($('media-lightbox') && !$('media-lightbox').hidden) ||
          (!isRightSidebarDocked() && $('file-viewer-backdrop') && !$('file-viewer-backdrop').hidden) ||
          (!isRightSidebarDocked() && $('btw-backdrop') && !$('btw-backdrop').hidden) ||
          (!isRightSidebarDocked() && $('agents-backdrop') && !$('agents-backdrop').hidden) ||
          (!isRightSidebarDocked() && $('waitq-backdrop') && !$('waitq-backdrop').hidden)
        ) return;
        if (target?.closest?.('.topbar, .topbar-actions, .topbar-metrics, .btw-tabs, .conv-search-projects, pre, .md-table-wrap, .chips, textarea, select, #chat-nav-float, .fv-ws-bar, .fv-ws-persistent-bar, .fv-preview-toolbar, .fv-resize-handle')) return;
        if (t.clientX > window.innerWidth * 0.85) return;
      }
      swipeState = {
        startX: t.clientX,
        startY: t.clientY,
        startTime: Date.now(),
        isOpen,
        dragging: false,
        dx: 0
      };
    }, { passive: true });

    document.addEventListener('touchmove', (e) => {
      if (touchDragState || activeDragProjectId) { swipeState = null; return; }
      const selStr = typeof window !== 'undefined' && typeof window.getSelection === 'function' ? String(window.getSelection()?.toString() || '').trim() : '';
      if (selStr.length > 0) { swipeState = null; return; }
      if (!swipeState || isLeftSidebarDocked() || e.touches.length !== 1) return;
      const t = e.touches[0];
      const dx = t.clientX - swipeState.startX;
      const dy = t.clientY - swipeState.startY;
      swipeState.dx = dx;

      if (!swipeState.dragging) {
        if (Math.abs(dy) > 18 && Math.abs(dy) > Math.abs(dx)) {
          swipeState = null;
          return;
        }
        const wantOpenDrag = !swipeState.isOpen && dx > 14 && dx > Math.abs(dy) * 1.25;
        const wantCloseDrag = swipeState.isOpen && dx < -14 && Math.abs(dx) > Math.abs(dy) * 1.25;
        if (wantOpenDrag || wantCloseDrag) {
          swipeState.dragging = true;
          backdropEl.classList.add('dragging');
        }
      }

      if (swipeState.dragging) {
        const w = drawerEl.offsetWidth || 300;
        const progress = swipeState.isOpen
          ? Math.max(0, Math.min(1, 1 + dx / w))
          : Math.max(0, Math.min(1, dx / w));
        drawerEl.style.transform = 'translateX(' + ((progress - 1) * 100).toFixed(2) + '%)';
        const isLightTheme = document.documentElement.getAttribute('data-theme') === 'light';
        backdropEl.style.backgroundColor = (isLightTheme ? 'rgba(15,23,42,' : 'rgba(0,0,0,') + ((isLightTheme ? 0.36 : 0.58) * progress).toFixed(3) + ')';
      }
    }, { passive: true });

    const finishSwipe = () => {
      if (!swipeState) return;
      const st = swipeState;
      swipeState = null;
      if (!st.dragging) return;
      const elapsed = Math.max(1, Date.now() - st.startTime);
      const velocity = Math.abs(st.dx) / elapsed;
      if (!st.isOpen) {
        if (st.dx > 52 || (st.dx > 26 && velocity > 0.35)) openDrawer();
        else closeDrawer();
      } else {
        if (st.dx < -45 || (st.dx < -24 && velocity > 0.35)) closeDrawer();
        else openDrawer();
      }
    };
    document.addEventListener('touchend', finishSwipe, { passive: true });
    document.addEventListener('touchcancel', finishSwipe, { passive: true });

    const ta = $('input');
