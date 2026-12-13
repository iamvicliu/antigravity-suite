'use strict';
const path = require('path');
const crypto = require('crypto');
const { getStateDir } = require('../../asar-engine');
const { safeReadJsonSync, safeWriteJsonSync } = require('../../meter-storage');

const MAX_CONVERSATION_FOLDERS = 100;
const MAX_FOLDER_NAME_LEN = 40;
const MAX_FOLDER_CONVERSATIONS = 500;
const MAX_FOLDER_TITLE_CACHE = 1000;

const MAX_PROJECT_GROUPS = 100;
const MAX_GROUP_NAME_LEN = 40;
const MAX_GROUP_PROJECTS = 500;

function resolveBaseStateDir(stateDir) {
  if (typeof stateDir === 'string' && stateDir.trim()) return stateDir.trim();
  return getStateDir();
}

function getConversationFoldersPath(stateDir) {
  return path.join(resolveBaseStateDir(stateDir), 'conversation-folders.json');
}

function getConversationFoldersBackupPath(stateDir) {
  return path.join(resolveBaseStateDir(stateDir), 'conversation-folders.bak.json');
}

function getProjectGroupsPath(stateDir) {
  return path.join(resolveBaseStateDir(stateDir), 'project-groups.json');
}

function getProjectGroupsBackupPath(stateDir) {
  return path.join(resolveBaseStateDir(stateDir), 'project-groups.bak.json');
}

function normalizeConversationFoldersData(raw) {
  const src = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
  const rawFolders = Array.isArray(src.folders) ? src.folders : [];
  const folders = [];
  const seenIds = new Set();
  const referencedCids = new Set();

  for (const item of rawFolders) {
    if (folders.length >= MAX_CONVERSATION_FOLDERS) break;
    if (!item || typeof item !== 'object') continue;
    const name = String(item.name || '').trim().slice(0, MAX_FOLDER_NAME_LEN);
    if (!name) continue;
    let id = String(item.id || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
    if (!id || seenIds.has(id)) {
      id = `fld_${crypto.randomBytes(4).toString('hex')}`;
      while (seenIds.has(id)) id = `fld_${crypto.randomBytes(4).toString('hex')}`;
    }
    seenIds.add(id);

    const rawCids = Array.isArray(item.conversationIds) ? item.conversationIds : [];
    const conversationIds = [];
    const seenCids = new Set();
    for (const cidVal of rawCids) {
      if (conversationIds.length >= MAX_FOLDER_CONVERSATIONS) break;
      const cid = String(cidVal || '').trim().slice(0, 128);
      if (!cid || seenCids.has(cid)) continue;
      seenCids.add(cid);
      conversationIds.push(cid);
      referencedCids.add(cid);
    }

    folders.push({
      id,
      name,
      collapsed: Boolean(item.collapsed),
      conversationIds
    });
  }

  const rawTitleCache = (src.titleCache && typeof src.titleCache === 'object' && !Array.isArray(src.titleCache))
    ? src.titleCache
    : {};
  const titleCache = {};
  const entries = Object.entries(rawTitleCache);
  for (const [k, v] of entries) {
    if (Object.keys(titleCache).length >= MAX_FOLDER_TITLE_CACHE) break;
    const cid = String(k || '').trim().slice(0, 128);
    if (!cid || typeof v !== 'string') continue;
    const cleanTitle = v.trim().slice(0, 160);
    if (!cleanTitle) continue;
    if (referencedCids.size === 0 || referencedCids.has(cid)) {
      titleCache[cid] = cleanTitle;
    }
  }
  for (const [k, v] of entries) {
    if (Object.keys(titleCache).length >= MAX_FOLDER_TITLE_CACHE) break;
    const cid = String(k || '').trim().slice(0, 128);
    if (!cid || cid in titleCache || typeof v !== 'string') continue;
    const cleanTitle = v.trim().slice(0, 160);
    if (cleanTitle) titleCache[cid] = cleanTitle;
  }

  const updatedAtNum = Number(src.updatedAt);
  return {
    version: 1,
    updatedAt: Number.isFinite(updatedAtNum) && updatedAtNum > 0 ? updatedAtNum : 0,
    sectionCollapsed: Boolean(src.sectionCollapsed),
    sortMode: src.sortMode === 'recent' ? 'recent' : 'manual',
    folders,
    titleCache
  };
}

function readConversationFolders(stateDir) {
  const loaded = safeReadJsonSync(getConversationFoldersPath(stateDir), null);
  if (!loaded || !loaded.ok || !loaded.data) {
    const bakLoaded = safeReadJsonSync(getConversationFoldersBackupPath(stateDir), null);
    if (bakLoaded && bakLoaded.ok && bakLoaded.data) {
      return normalizeConversationFoldersData(bakLoaded.data);
    }
    return normalizeConversationFoldersData(null);
  }
  return normalizeConversationFoldersData(loaded.data);
}

function saveConversationFolders(raw, options = {}) {
  const stateDir = options.stateDir;
  const existing = readConversationFolders(stateDir);
  const normalized = normalizeConversationFoldersData({
    ...(raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}),
    updatedAt: Date.now()
  });
  if (existing.folders.length > 0 && normalized.folders.length === 0 && !options.allowEmpty) {
    return { data: existing, preserved: true };
  }
  if (existing.folders.length > 0) {
    try {
      safeWriteJsonSync(getConversationFoldersBackupPath(stateDir), existing, {
        indent: 2,
        validate: (d) => Boolean(d && typeof d === 'object' && Array.isArray(d.folders) && d.folders.length > 0)
      });
    } catch {}
  }
  safeWriteJsonSync(getConversationFoldersPath(stateDir), normalized, {
    indent: 2,
    validate: (d) => Boolean(d && typeof d === 'object' && Array.isArray(d.folders))
  });
  return { data: normalized, preserved: false };
}

function pruneConversationIdsFromFolders(staleIds, options = {}) {
  const stateDir = options.stateDir;
  const idSet = new Set();
  if (typeof staleIds === 'string') {
    const clean = staleIds.trim();
    if (clean) idSet.add(clean);
  } else if (staleIds && typeof staleIds[Symbol.iterator] === 'function') {
    for (const raw of staleIds) {
      const clean = String(raw || '').trim();
      if (clean) idSet.add(clean);
    }
  }
  if (idSet.size === 0) {
    return { changed: false, removedFromFolders: 0, removedFromTitleCache: 0, data: null };
  }
  const primaryLoaded = safeReadJsonSync(getConversationFoldersPath(stateDir), null);
  let rawExisting = (primaryLoaded && primaryLoaded.ok && primaryLoaded.data) ? primaryLoaded.data : null;
  if (!rawExisting) {
    const bakLoaded = safeReadJsonSync(getConversationFoldersBackupPath(stateDir), null);
    if (bakLoaded && bakLoaded.ok && bakLoaded.data) {
      rawExisting = bakLoaded.data;
    }
  }
  if (!rawExisting || typeof rawExisting !== 'object' || Array.isArray(rawExisting)) {
    return { changed: false, removedFromFolders: 0, removedFromTitleCache: 0, data: null };
  }
  const existing = normalizeConversationFoldersData(rawExisting);
  let removedFromFolders = 0;
  let removedFromTitleCache = 0;
  const nextFolders = existing.folders.map((folder) => {
    const prevIds = Array.isArray(folder.conversationIds) ? folder.conversationIds : [];
    const nextIds = prevIds.filter((cid) => {
      if (idSet.has(cid)) {
        removedFromFolders += 1;
        return false;
      }
      return true;
    });
    return { ...folder, conversationIds: nextIds };
  });
  const nextTitleCache = {};
  for (const [cid, title] of Object.entries(existing.titleCache || {})) {
    if (idSet.has(cid)) {
      removedFromTitleCache += 1;
      continue;
    }
    nextTitleCache[cid] = title;
  }
  if (removedFromFolders === 0 && removedFromTitleCache === 0) {
    return { changed: false, removedFromFolders: 0, removedFromTitleCache: 0, data: existing };
  }
  const saved = saveConversationFolders({
    ...existing,
    folders: nextFolders,
    titleCache: nextTitleCache
  }, { stateDir, allowEmpty: existing.folders.length === 0 });
  return {
    changed: !saved.preserved,
    removedFromFolders,
    removedFromTitleCache,
    data: saved.data
  };
}

function normalizeProjectGroupsData(raw) {
  const src = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
  const rawGroups = Array.isArray(src.groups) ? src.groups : [];
  const groups = [];
  const seenIds = new Set();
  // 项目互斥归组：同一 projectId 仅归属首次出现的分组
  const globalAssignedProjects = new Set();

  for (const item of rawGroups) {
    if (groups.length >= MAX_PROJECT_GROUPS) break;
    if (!item || typeof item !== 'object') continue;
    const name = String(item.name || '').trim().slice(0, MAX_GROUP_NAME_LEN);
    if (!name) continue;
    let id = String(item.id || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
    if (!id || seenIds.has(id)) {
      id = `grp_${crypto.randomBytes(4).toString('hex')}`;
      while (seenIds.has(id)) id = `grp_${crypto.randomBytes(4).toString('hex')}`;
    }
    seenIds.add(id);

    const rawPids = Array.isArray(item.projectIds) ? item.projectIds : [];
    const projectIds = [];
    for (const pidVal of rawPids) {
      if (projectIds.length >= MAX_GROUP_PROJECTS) break;
      const pid = String(pidVal || '').trim().slice(0, 160);
      if (!pid || pid === 'ungrouped' || globalAssignedProjects.has(pid)) continue;
      globalAssignedProjects.add(pid);
      projectIds.push(pid);
    }

    groups.push({
      id,
      name,
      collapsed: Boolean(item.collapsed),
      projectIds
    });
  }

  const updatedAtNum = Number(src.updatedAt);
  return {
    version: 1,
    updatedAt: Number.isFinite(updatedAtNum) && updatedAtNum > 0 ? updatedAtNum : 0,
    sectionCollapsed: Boolean(src.sectionCollapsed),
    groups
  };
}

function readProjectGroups(stateDir) {
  const loaded = safeReadJsonSync(getProjectGroupsPath(stateDir), null);
  if (!loaded || !loaded.ok || !loaded.data) {
    const bakLoaded = safeReadJsonSync(getProjectGroupsBackupPath(stateDir), null);
    if (bakLoaded && bakLoaded.ok && bakLoaded.data) {
      return normalizeProjectGroupsData(bakLoaded.data);
    }
    return normalizeProjectGroupsData(null);
  }
  return normalizeProjectGroupsData(loaded.data);
}

function saveProjectGroups(raw, options = {}) {
  const stateDir = options.stateDir;
  const existing = readProjectGroups(stateDir);
  const normalized = normalizeProjectGroupsData({
    ...(raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}),
    updatedAt: Date.now()
  });
  if (existing.groups.length > 0 && normalized.groups.length === 0 && !options.allowEmpty) {
    return { data: existing, preserved: true };
  }
  if (existing.groups.length > 0) {
    try {
      safeWriteJsonSync(getProjectGroupsBackupPath(stateDir), existing, {
        indent: 2,
        validate: (d) => Boolean(d && typeof d === 'object' && Array.isArray(d.groups) && d.groups.length > 0)
      });
    } catch {}
  }
  safeWriteJsonSync(getProjectGroupsPath(stateDir), normalized, {
    indent: 2,
    validate: (d) => Boolean(d && typeof d === 'object' && Array.isArray(d.groups))
  });
  return { data: normalized, preserved: false };
}

function hasExistingConversationFolders(stateDir) {
  try {
    const data = readConversationFolders(stateDir);
    return Array.isArray(data.folders) && data.folders.length > 0;
  } catch {
    return false;
  }
}

function resolveSidebarOrgFlags(uiPrefs, stateDir) {
  const ui = (uiPrefs && typeof uiPrefs === 'object' && !Array.isArray(uiPrefs)) ? uiPrefs : {};
  const ff = (ui.featureFlags && typeof ui.featureFlags === 'object' && !Array.isArray(ui.featureFlags)) ? ui.featureFlags : {};

  let enableProjectGroups = false;
  if (typeof ui.enableProjectGroups === 'boolean') {
    enableProjectGroups = ui.enableProjectGroups;
  } else if (typeof ff.showProjectGroups === 'boolean') {
    enableProjectGroups = ff.showProjectGroups;
  }

  let enableConversationFolders = false;
  let legacyFoldersInherited = false;
  if (typeof ui.enableConversationFolders === 'boolean') {
    enableConversationFolders = ui.enableConversationFolders;
  } else if (typeof ff.showSidebarFolders === 'boolean') {
    enableConversationFolders = ff.showSidebarFolders;
  } else if (hasExistingConversationFolders(stateDir)) {
    enableConversationFolders = true;
    legacyFoldersInherited = true;
  }

  return {
    enableProjectGroups,
    enableConversationFolders,
    legacyFoldersInherited
  };
}

module.exports = {
  MAX_CONVERSATION_FOLDERS,
  MAX_FOLDER_NAME_LEN,
  MAX_FOLDER_CONVERSATIONS,
  MAX_FOLDER_TITLE_CACHE,
  MAX_PROJECT_GROUPS,
  MAX_GROUP_NAME_LEN,
  MAX_GROUP_PROJECTS,
  getConversationFoldersPath,
  getConversationFoldersBackupPath,
  getProjectGroupsPath,
  getProjectGroupsBackupPath,
  normalizeConversationFoldersData,
  readConversationFolders,
  saveConversationFolders,
  pruneConversationIdsFromFolders,
  normalizeProjectGroupsData,
  readProjectGroups,
  saveProjectGroups,
  hasExistingConversationFolders,
  resolveSidebarOrgFlags
};
