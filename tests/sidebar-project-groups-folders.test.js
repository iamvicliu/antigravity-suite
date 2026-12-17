'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const vm = require('vm');

const {
  normalizeProjectGroupsData,
  readProjectGroups,
  saveProjectGroups,
  normalizeConversationFoldersData,
  readConversationFolders,
  saveConversationFolders,
  hasExistingConversationFolders,
  resolveSidebarOrgFlags,
  getProjectGroupsBackupPath,
  getConversationFoldersBackupPath
} = require('../src/shared/sidebar-organization');
const { savePluginSettings, getPluginSettings } = require('../meter-collector');
const { createRemoteHttpHandler } = require('../mobile-remote');
const { buildMobileAppHtml } = require('../src/remote/ui');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function httpJson(port, method, reqPath, bodyObj, token) {
  return new Promise((resolve, reject) => {
    const payload = bodyObj !== undefined ? JSON.stringify(bodyObj) : null;
    const sep = reqPath.includes('?') ? '&' : '?';
    const fullPath = token ? `${reqPath}${sep}token=${encodeURIComponent(token)}` : reqPath;
    const req = http.request({
      hostname: '127.0.0.1',
      port,
      path: fullPath,
      method,
      headers: {
        ...(payload ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } : {})
      }
    }, (res) => {
      let raw = '';
      res.on('data', (c) => { raw += c; });
      res.on('end', () => {
        try {
          resolve({ status: res.statusCode, json: JSON.parse(raw) });
        } catch {
          resolve({ status: res.statusCode, raw });
        }
      });
    });
    req.on('error', reject);
    if (payload) req.write(payload);
    req.end();
  });
}

describe('侧栏项目分组与对话文件夹双独立开关（双端同步）', () => {
  it('项目分组归一化支持互斥去重、防误清空保护与 .bak.json 双备份恢复', () => {
    const tmpDir = makeTempDir('ag-proj-grp-');
    try {
      const normalized = normalizeProjectGroupsData({
        groups: [
          { id: 'grp_core', name: '核心业务', collapsed: false, projectIds: ['proj-alpha', 'proj-beta', 'ungrouped'] },
          { id: 'grp_tools', name: '工具效率', collapsed: true, projectIds: ['proj-beta', 'kit-cli'] }
        ]
      });
      assert.equal(normalized.groups.length, 2);
      assert.deepEqual(normalized.groups[0].projectIds, ['proj-alpha', 'proj-beta']);
      // proj-beta 已在首组出现，互斥去重后不会重复留在第二组
      assert.deepEqual(normalized.groups[1].projectIds, ['kit-cli']);

      const saved1 = saveProjectGroups(normalized, { stateDir: tmpDir });
      assert.equal(saved1.preserved, false);
      assert.equal(readProjectGroups(tmpDir).groups.length, 2);

      // 未传 allowEmpty 时传入空数组触发防误清空保护
      const guarded = saveProjectGroups({ groups: [] }, { stateDir: tmpDir });
      assert.equal(guarded.preserved, true);
      assert.equal(guarded.data.groups.length, 2);

      // 再次正常保存应写入 .bak.json 备份
      const saved2 = saveProjectGroups({
        groups: [{ id: 'grp_core', name: '核心业务', collapsed: false, projectIds: ['proj-alpha'] }]
      }, { stateDir: tmpDir });
      assert.equal(saved2.preserved, false);
      assert.equal(fs.existsSync(getProjectGroupsBackupPath(tmpDir)), true);

      // 显式 allowEmpty 允许清空
      const cleared = saveProjectGroups({ groups: [] }, { stateDir: tmpDir, allowEmpty: true });
      assert.equal(cleared.preserved, false);
      assert.equal(cleared.data.groups.length, 0);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('开源默认双关，且已有非空 conversation-folders.json 的老用户自动继承开启', () => {
    const emptyDir = makeTempDir('ag-org-empty-');
    const legacyDir = makeTempDir('ag-org-legacy-');
    try {
      const freshFlags = resolveSidebarOrgFlags({}, emptyDir);
      assert.equal(freshFlags.enableProjectGroups, false);
      assert.equal(freshFlags.enableConversationFolders, false);
      assert.equal(freshFlags.legacyFoldersInherited, false);

      saveConversationFolders({
        folders: [{ id: 'fld_1', name: '重点任务', collapsed: false, conversationIds: ['conv-1'] }]
      }, { stateDir: legacyDir });
      assert.equal(hasExistingConversationFolders(legacyDir), true);
      assert.equal(fs.existsSync(getConversationFoldersBackupPath(legacyDir)), false);

      // 老用户未显式保存开关时，自动继承开启对话文件夹，项目分组仍默认关闭
      const inherited = resolveSidebarOrgFlags({}, legacyDir);
      assert.equal(inherited.enableProjectGroups, false);
      assert.equal(inherited.enableConversationFolders, true);
      assert.equal(inherited.legacyFoldersInherited, true);

      // 老用户显式关闭后，严格遵循显式配置
      const explicitOff = resolveSidebarOrgFlags({ enableConversationFolders: false }, legacyDir);
      assert.equal(explicitOff.enableConversationFolders, false);
      assert.equal(explicitOff.legacyFoldersInherited, false);

      // 两个开关可以同时开启
      const bothOn = resolveSidebarOrgFlags({ enableProjectGroups: true, enableConversationFolders: true }, emptyDir);
      assert.equal(bothOn.enableProjectGroups, true);
      assert.equal(bothOn.enableConversationFolders, true);
    } finally {
      fs.rmSync(emptyDir, { recursive: true, force: true });
      fs.rmSync(legacyDir, { recursive: true, force: true });
    }
  });

  it('meter-collector.savePluginSettings 双向镜像顶层开关与 featureFlags，不覆写其他模块开关', () => {
    const tmpAgDir = makeTempDir('ag-collector-flags-');
    try {
      savePluginSettings({
        uiPreferences: {
          featureFlags: { showTopbarQuota: false, showQuickBar: true }
        }
      }, tmpAgDir);

      // 远程样式写入顶层布尔项
      savePluginSettings({
        uiPreferences: {
          enableProjectGroups: true,
          enableConversationFolders: false
        }
      }, tmpAgDir);

      const res1 = getPluginSettings(tmpAgDir);
      assert.equal(res1.uiPreferences.enableProjectGroups, true);
      assert.equal(res1.uiPreferences.enableConversationFolders, false);
      assert.equal(res1.uiPreferences.featureFlags.showProjectGroups, true);
      assert.equal(res1.uiPreferences.featureFlags.showSidebarFolders, false);
      assert.equal(res1.uiPreferences.featureFlags.showTopbarQuota, false);
      assert.equal(res1.sidebarOrgFlags.enableProjectGroups, true);
      assert.equal(res1.sidebarOrgFlags.enableConversationFolders, false);

      // 桌面端样式写入 featureFlags 同步镜像回顶层
      savePluginSettings({
        uiPreferences: {
          featureFlags: { showProjectGroups: false, showSidebarFolders: true }
        }
      }, tmpAgDir);
      const res2 = getPluginSettings(tmpAgDir);
      assert.equal(res2.uiPreferences.enableProjectGroups, false);
      assert.equal(res2.uiPreferences.enableConversationFolders, true);
      assert.equal(res2.uiPreferences.featureFlags.showTopbarQuota, false);
    } finally {
      fs.rmSync(tmpAgDir, { recursive: true, force: true });
    }
  });

  it('远程 HTTP 服务支持 /api/project-groups、/api/conversation-folders、/api/remote-settings 与 /api/snapshot 双开关联动', async () => {
    const tmpDir = makeTempDir('ag-remote-org-');
    let server = null;
    try {
      let uiPrefsState = {};
      const token = 'test-org-token-123456';
      const handler = createRemoteHttpHandler(
        {
          port: 0,
          token,
          tunnelEnabled: false,
          enabledChannels: { lan: true, bonjour: false, tailscale: false, tunnel: false }
        },
        {
          configDir: tmpDir,
          stateDir: tmpDir,
          getRemoteSettings: () => ({ uiPreferences: uiPrefsState }),
          saveRemoteSettings: (patch) => {
            uiPrefsState = { ...uiPrefsState, ...(patch || {}) };
          },
          fetchSnapshot: async () => ({
            ok: true,
            sessionId: 'conv-1',
            title: '优化接口鉴权',
            projects: [
              { id: 'proj-alpha', name: 'proj-alpha', conversationCount: 2 },
              { id: 'proj-beta', name: 'proj-beta', conversationCount: 1 },
              { id: 'docs-site', name: 'docs-site', conversationCount: 1 }
            ],
            conversations: [
              { id: 'conv-1', title: '优化接口鉴权', projectId: 'proj-alpha', projectName: 'proj-alpha', status: 'running', updatedAt: Date.now() },
              { id: 'conv-2', title: '补充边界测试', projectId: 'proj-beta', projectName: 'proj-beta', status: 'idle', updatedAt: Date.now() - 1000 }
            ]
          })
        }
      );
      server = http.createServer(handler);

      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
      const port = server.address().port;

      // 1. 初始默认双关
      const set0 = await httpJson(port, 'GET', '/api/remote-settings', undefined, token);
      assert.equal(set0.status, 200);
      assert.equal(set0.json.uiPreferences.enableProjectGroups, false);
      assert.equal(set0.json.uiPreferences.enableConversationFolders, false);

      const snap0 = await httpJson(port, 'GET', '/api/snapshot', undefined, token);
      assert.equal(snap0.status, 200);
      assert.equal(snap0.json.enableProjectGroups, false);
      assert.equal(snap0.json.enableConversationFolders, false);
      assert.equal(snap0.json.projectGroupsData, undefined);
      assert.equal(snap0.json.conversationFoldersData, undefined);

      // 2. 开启双开关并保存项目分组与对话文件夹
      const set1 = await httpJson(port, 'POST', '/api/remote-settings', {
        uiPreferences: { enableProjectGroups: true, enableConversationFolders: true }
      }, token);
      assert.equal(set1.status, 200);
      assert.equal(set1.json.uiPreferences.enableProjectGroups, true);
      assert.equal(set1.json.uiPreferences.enableConversationFolders, true);

      const saveGrp = await httpJson(port, 'POST', '/api/project-groups', {
        data: {
          groups: [
            { id: 'grp_core', name: '核心业务', collapsed: false, projectIds: ['proj-alpha', 'proj-beta'] }
          ]
        }
      }, token);
      assert.equal(saveGrp.status, 200);
      assert.equal(saveGrp.json.ok, true);
      assert.equal(saveGrp.json.data.groups.length, 1);

      const saveFld = await httpJson(port, 'POST', '/api/conversation-folders', {
        data: {
          sortMode: 'manual',
          folders: [
            { id: 'fld_focus', name: '本周重点', collapsed: false, conversationIds: ['conv-1'] }
          ],
          titleCache: { 'conv-1': '优化接口鉴权' }
        }
      }, token);
      assert.equal(saveFld.status, 200);
      assert.equal(saveFld.json.ok, true);
      assert.equal(saveFld.json.data.folders.length, 1);

      // 3. snapshot 自动携带最新双开关与数据
      const snap1 = await httpJson(port, 'GET', '/api/snapshot', undefined, token);
      assert.equal(snap1.status, 200);
      assert.equal(snap1.json.enableProjectGroups, true);
      assert.equal(snap1.json.enableConversationFolders, true);
      assert.equal(snap1.json.projectGroupsData.groups[0].name, '核心业务');
      assert.equal(snap1.json.conversationFoldersData.folders[0].name, '本周重点');

      // 4. 非法格式返回 400
      const badGrp = await httpJson(port, 'POST', '/api/project-groups', { invalid: true }, token);
      assert.equal(badGrp.status, 400);
      const badFld = await httpJson(port, 'POST', '/api/conversation-folders', { invalid: true }, token);
      assert.equal(badFld.status, 400);
    } finally {
      if (server) {
        try { server.closeAllConnections?.(); } catch {}
        try { await new Promise((resolve) => server.close(resolve)); } catch {}
      }
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
    }
  });

  it('远程端装配 HTML 与桌面端源码包含定稿顶栏、Tab 文案与双开关控件', () => {
    const html = buildMobileAppHtml({ version: 'test' });
    assert.match(html, /id="new-chat-label"[^>]*>＋对话</);
    assert.match(html, /id="btn-new-project"[^>]*>[\s\S]*?＋项目/);
    assert.match(html, /id="btn-new-proj-group"[^>]*hidden[^>]*>[\s\S]*?＋分组/);
    assert.match(html, /data-conv-view="projects"[^>]*>项目 /);
    assert.match(html, /id="tab-conv-folders"[^>]*hidden[^>]*>文件夹 /);
    assert.match(html, /id="rset-sync-project-groups"/);
    assert.match(html, /id="rset-sync-conv-folders"/);
    assert.equal(normalizeConversationFoldersData({ folders: [] }).folders.length, 0);

    const deskSettingsHtml = fs.readFileSync(path.join(__dirname, '..', 'src/renderer/suite-settings.html'), 'utf8');
    assert.match(deskSettingsHtml, /id="set-feat-proj-groups"/);
    assert.match(deskSettingsHtml, /id="set-feat-folders"/);
    assert.doesNotMatch(deskSettingsHtml, /id="set-feat-folders"[^>]*checked/);
  });

  it('远程端分组/文件夹弹窗采用实体卡片、底部 Sheet 适配与 268px 桌面侧栏按钮对齐', () => {
    const html = buildMobileAppHtml({ version: 'test' });
    assert.match(html, /class="conv-dialog-card org-dialog-card"/);
    assert.match(html, /\.conv-dialog-err\{/);
    assert.match(html, /\.org-check-input\{/);
    assert.match(html, /\.org-count-pill\{/);
    assert.match(html, /\.org-filter-input\{/);
    assert.match(html, /\.conv-dialog-backdrop\.is-org-sheet/);
    assert.match(html, /\.org-check-list::-webkit-scrollbar/);
    assert.match(html, /width:268px;height:100%;flex-shrink:0/);
    assert.match(html, /\.new-chat-btn,\.new-chat-sub-btn\{height:34px;min-height:34px;padding:0 5px;font-size:12px;border-radius:10px\}/);
    assert.match(html, /\.follow-desk-btn\{height:34px;min-height:34px;padding:0 7px;gap:3\.5px;font-size:12px;border-radius:10px\}/);
    assert.doesNotMatch(html, /class="conv-dialog"/);
    assert.doesNotMatch(html, /class="conv-dialog-btn/);
  });

  async function bootDesktopOptionA({
    groups = [{ id: 'grp_core', name: '核心业务', collapsed: false, projectIds: ['proj-alpha'] }],
    projects = [
      { id: 'proj-alpha', name: 'proj-alpha' },
      { id: 'docs-site', name: 'docs-site' }
    ],
    conversations = [
      { id: 'aaaa1111-2222-3333-4444-555566667771', title: '实现分组接管', projectId: 'proj-alpha', projectName: 'proj-alpha', mtime: 200 },
      { id: 'aaaa1111-2222-3333-4444-555566667772', title: '修复样式层级', projectId: 'proj-alpha', projectName: 'proj-alpha', mtime: 100 },
      { id: 'aaaa1111-2222-3333-4444-555566667773', title: '更新使用文档', projectId: 'docs-site', projectName: 'docs-site', mtime: 50 }
    ],
    activeCid = 'aaaa1111-2222-3333-4444-555566667771',
    showSidebarFolders = false,
    folders = [],
    csrfToken = '',
    extraFetch = null
  } = {}) {
    const makeDom = () => {
      const storage = new Map([
        ['ag_suite_feature_flags', JSON.stringify({ showProjectGroups: true, showSidebarFolders: Boolean(showSidebarFolders) })]
      ]);
      class MiniEl {
        constructor(tag, doc) {
          this.tagName = String(tag || 'div').toUpperCase();
          this.nodeType = 1;
          this.ownerDocument = doc;
          this.parentElement = null;
          this.children = [];
          this.attrs = new Map();
          this.style = {};
          this.listeners = new Map();
          this._id = '';
          this._className = '';
          this._text = '';
          this._innerHTML = '';
        }
        get id() { return this._id; }
        set id(v) { this._id = String(v || ''); }
        get className() { return this._className; }
        set className(v) { this._className = String(v || ''); }
        get firstChild() { return this.children[0] || null; }
        get firstElementChild() { return this.children[0] || null; }
        get nextElementSibling() {
          if (!this.parentElement) return null;
          const idx = this.parentElement.children.indexOf(this);
          return idx >= 0 ? (this.parentElement.children[idx + 1] || null) : null;
        }
        get textContent() {
          if (this._text) return this._text;
          return this.children.map((c) => c.textContent).join(' ');
        }
        set textContent(v) {
          this._text = String(v ?? '');
          this.children = [];
        }
        get innerHTML() { return this._innerHTML; }
        set innerHTML(v) {
          this._innerHTML = String(v ?? '');
          this._text = '';
          this.children = [];
          const voidTags = new Set(['br', 'hr', 'img', 'input', 'path', 'circle', 'rect', 'line', 'polygon', 'polyline']);
          const stack = [this];
          const re = /<!--[\s\S]*?-->|<\/([a-zA-Z0-9-]+)\s*>|<([a-zA-Z0-9-]+)([^>]*?)(\/?)\s*>|([^<]+)/g;
          let m;
          while ((m = re.exec(this._innerHTML))) {
            const parent = stack[stack.length - 1] || this;
            if (m[1]) {
              const closeTag = m[1].toUpperCase();
              for (let i = stack.length - 1; i > 0; i -= 1) {
                if (stack[i].tagName === closeTag) {
                  stack.length = i;
                  break;
                }
              }
            } else if (m[2]) {
              const tag = m[2];
              const attrStr = m[3] || '';
              const selfClose = Boolean(m[4]) || voidTags.has(tag.toLowerCase());
              const el = new MiniEl(tag, this.ownerDocument);
              const attrRe = /([a-zA-Z0-9_:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>/]+)))?/g;
              let am;
              while ((am = attrRe.exec(attrStr))) {
                const val = am[2] ?? am[3] ?? am[4] ?? '';
                el.setAttribute(am[1], val);
              }
              parent.appendChild(el);
              if (!selfClose) stack.push(el);
            } else if (m[5]) {
              const txt = m[5].replace(/\s+/g, ' ').trim();
              if (txt) parent._text = parent._text ? `${parent._text} ${txt}` : txt;
            }
          }
        }
        setAttribute(k, v) {
          const val = String(v);
          if (k === 'id') this._id = val;
          else if (k === 'class') this._className = val;
          this.attrs.set(k, val);
        }
        getAttribute(k) {
          if (k === 'id') return this._id || null;
          if (k === 'class') return this._className || null;
          return this.attrs.has(k) ? this.attrs.get(k) : null;
        }
        hasAttribute(k) { return this.attrs.has(k); }
        removeAttribute(k) {
          if (k === 'id') this._id = '';
          this.attrs.delete(k);
        }
        appendChild(ch) {
          if (!ch) return ch;
          if (ch.parentElement) ch.parentElement.removeChild(ch);
          ch.parentElement = this;
          this.children.push(ch);
          return ch;
        }
        insertBefore(ch, ref) {
          if (!ch) return ch;
          if (ch.parentElement) ch.parentElement.removeChild(ch);
          const idx = ref ? this.children.indexOf(ref) : -1;
          ch.parentElement = this;
          if (idx >= 0) this.children.splice(idx, 0, ch);
          else this.children.push(ch);
          return ch;
        }
        removeChild(ch) {
          const idx = this.children.indexOf(ch);
          if (idx >= 0) {
            this.children.splice(idx, 1);
            ch.parentElement = null;
          }
          return ch;
        }
        remove() { this.parentElement?.removeChild?.(this); }
        contains(n) {
          let cur = n;
          while (cur) {
            if (cur === this) return true;
            cur = cur.parentElement;
          }
          return false;
        }
        addEventListener(t, fn) {
          if (!this.listeners.has(t)) this.listeners.set(t, []);
          this.listeners.get(t).push(fn);
        }
        removeEventListener() {}
        dispatchEvent(ev) {
          const list = this.listeners.get(ev?.type) || [];
          for (const fn of list) fn(ev);
        }
        getBoundingClientRect() { return { left: 10, top: 20, right: 200, bottom: 50, width: 190, height: 30 }; }
        matchesSimple(sel) {
          if (sel.includes(' ')) {
            const parts = sel.trim().split(/\s+/);
            if (!this.matchesSimple(parts[parts.length - 1])) return false;
            let anc = this.parentElement;
            let idx = parts.length - 2;
            while (anc && idx >= 0) {
              if (anc.matchesSimple(parts[idx])) idx -= 1;
              anc = anc.parentElement;
            }
            return idx < 0;
          }
          const attrIdx = sel.indexOf('[');
          if (attrIdx > 0) {
            return this.matchesSimple(sel.slice(0, attrIdx)) && this.matchesSimple(sel.slice(attrIdx));
          }
          const dotIdx = sel.indexOf('.');
          if (dotIdx > 0) {
            return this.matchesSimple(sel.slice(0, dotIdx)) && this.matchesSimple(sel.slice(dotIdx));
          }
          if (sel.startsWith('#')) return this._id === sel.slice(1);
          if (sel.startsWith('.')) return this._className.split(/\s+/).includes(sel.slice(1));
          const m = sel.match(/^\[([^=\]]+)(?:=["']?([^"'\]]+)["']?)?\]$/);
          if (m) return m[2] !== undefined ? this.getAttribute(m[1]) === m[2] : this.hasAttribute(m[1]);
          return this.tagName.toLowerCase() === sel.toLowerCase();
        }
        closest(sel) {
          const parts = sel.split(',').map((s) => s.trim()).filter(Boolean);
          let cur = this;
          while (cur && cur.nodeType === 1) {
            if (parts.some((p) => cur.matchesSimple(p))) return cur;
            cur = cur.parentElement;
          }
          return null;
        }
        querySelectorAll(sel) {
          const out = [];
          const parts = sel.split(',').map((s) => s.trim()).filter(Boolean);
          const walk = (n) => {
            for (const ch of n.children) {
              if (parts.some((p) => ch.matchesSimple(p))) out.push(ch);
              walk(ch);
            }
          };
          walk(this);
          return out;
        }
        querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
      }

      const listeners = new Map();
      const doc = {
        createElement: (tag) => new MiniEl(tag, doc),
        addEventListener: (t, fn) => {
          if (!listeners.has(t)) listeners.set(t, []);
          listeners.get(t).push(fn);
        },
        removeEventListener: () => {},
        querySelector: (sel) => doc.documentElement.querySelector(sel),
        querySelectorAll: (sel) => doc.documentElement.querySelectorAll(sel),
        getElementById: (id) => doc.documentElement.querySelector(`#${id}`)
      };
      doc.documentElement = new MiniEl('html', doc);
      doc.head = new MiniEl('head', doc);
      doc.body = new MiniEl('body', doc);
      doc.documentElement.appendChild(doc.head);
      doc.documentElement.appendChild(doc.body);

      const sidebar = doc.createElement('div');
      sidebar.className = 'bg-sidebar';
      const host = doc.createElement('div');
      host.setAttribute('data-testid', 'sidebar-folders-host');
      host.className = 'flex-1 overflow-y-auto flex flex-col';
      const nativeBox = doc.createElement('div');
      nativeBox.className = 'w-full relative flex-1 min-h-0 h-full';
      const nativeConvList = doc.createElement('div');
      nativeConvList.setAttribute('data-testid', 'conversation-list-sidebar');
      nativeConvList.__reactFiber$test = {
        memoizedProps: {
          items: [
            { type: 'header', id: 'header-proj-alpha', label: 'proj-alpha', count: 2, isCollapsed: false },
            { type: 'row', cascadeId: activeCid, groupId: 'proj-alpha' },
            { type: 'header', id: 'header-docs-site', label: 'docs-site', count: 1, isCollapsed: false },
            { type: 'row', cascadeId: 'aaaa1111-2222-3333-4444-555566667773', groupId: 'docs-site' }
          ]
        },
        return: null
      };
      const row1 = doc.createElement('div');
      row1.setAttribute('data-testid', 'conversation-row-sidebar');
      row1.setAttribute('data-cascade-id', activeCid);
      const link1 = doc.createElement('a');
      link1.setAttribute('href', `/c/${activeCid}`);
      const sp1 = doc.createElement('span');
      sp1.className = 'truncate';
      sp1.textContent = (conversations.find((c) => c.id === activeCid)?.title) || '实现分组接管';
      link1.appendChild(sp1);
      row1.appendChild(link1);
      nativeConvList.appendChild(row1);
      nativeBox.appendChild(nativeConvList);
      host.appendChild(nativeBox);
      sidebar.appendChild(host);
      doc.body.appendChild(sidebar);

      const win = {
        document: doc,
        location: { pathname: `/c/${activeCid}`, origin: 'https://127.0.0.1:40000' },
        localStorage: {
          getItem: (k) => (storage.has(k) ? storage.get(k) : null),
          setItem: (k, v) => storage.set(k, String(v)),
          removeItem: (k) => storage.delete(k)
        },
        innerWidth: 1280,
        innerHeight: 800,
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => {}
      };
      return { doc, win, host, nativeBox, nativeConvList, row1, sp1, storage };
    };

    const { doc, win, nativeBox, nativeConvList, row1, sp1, storage } = makeDom();
    const savedPayloads = [];
    win.__AGContextMeterLive = { port: 40001, token: 'tok' };
    if (csrfToken) win.__APP_CONFIG__ = { csrfToken };
    const fetchMock = async (url, opts) => {
      if (typeof extraFetch === 'function') {
        const custom = await extraFetch(url, opts);
        if (custom) return custom;
      }
      if (String(url).includes('/get-project-groups')) {
        return { ok: true, status: 200, json: async () => ({ ok: true, data: { groups } }) };
      }
      if (String(url).includes('/get-conversation-folders')) {
        return { ok: true, status: 200, json: async () => ({ ok: true, data: { folders } }) };
      }
      if (String(url).includes('/get-project-catalog')) {
        return { ok: true, status: 200, json: async () => ({ ok: true, projects, conversations }) };
      }
      if (String(url).includes('/save-project-groups')) {
        savedPayloads.push(JSON.parse(String(opts?.body || '{}')));
        return { ok: true, status: 200, json: async () => ({ ok: true, data: JSON.parse(String(opts?.body || '{}')) }) };
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    };
    const sandbox = {
      ...win,
      window: null,
      self: null,
      globalThis: null,
      fetch: fetchMock,
      setTimeout,
      clearTimeout,
      setInterval: () => 0,
      clearInterval: () => {},
      MutationObserver: class { observe() {} disconnect() {} },
      CSS: { escape: (x) => String(x) },
      CustomEvent: class { constructor(t, d) { this.type = t; this.detail = d?.detail; } },
      console
    };
    sandbox.window = sandbox;
    sandbox.self = sandbox;
    sandbox.globalThis = sandbox;
    vm.createContext(sandbox);
    const enhancerSrc = fs.readFileSync(path.join(__dirname, '..', 'ag-enhancer-overlay.js'), 'utf8');
    vm.runInContext(enhancerSrc, sandbox);
    const enh = sandbox.__AGEnhancer;
    await enh.hydrateSidebarProjectGroupsFromHost();
    enh.syncSidebarProjectGroupsUi({ force: true });
    return { doc, nativeBox, nativeConvList, row1, sp1, storage, savedPayloads, enh };
  }

  it('桌面端方案 A: 项目分组开启后接管隐藏原生容器、融合数据/快捷键/未分组兜底，切回原生或 dispose 时无损恢复', async () => {
    const { doc, nativeBox, storage, savedPayloads, enh } = await bootDesktopOptionA();
    try {
      const pgSec = doc.getElementById('ag-sidebar-project-groups-section');
      assert.ok(pgSec, '应挂载项目分组区块');
      assert.equal(pgSec.getAttribute('data-view-mode'), 'grouped');
      assert.equal(nativeBox.getAttribute('data-ag-pgrp-hidden'), '1', '接管态必须安全隐藏官方原生项目容器');
      assert.ok(pgSec.innerHTML.includes('核心业务'), '应渲染已建分组');
      assert.ok(pgSec.innerHTML.includes('未分组项目') && pgSec.innerHTML.includes('docs-site'), '未归组项目应兜底显示');
      assert.ok(pgSec.innerHTML.includes('实现分组接管'), '活跃项目应自动展开其下对话');

      // 验证快捷键分配（活跃项目自动展开的 2 条对话应顺序获得 ⌘1/⌘2）与注入样式含快捷键徽标规则
      const shortcutRows = pgSec.querySelectorAll('.ag-pg-crow[data-ag-shortcut]');
      assert.equal(shortcutRows.length, 2, '默认自动展开的活跃项目下 2 条对话应顺序获得 ⌘1-⌘2 快捷键');
      assert.equal(shortcutRows[0].getAttribute('data-ag-shortcut'), '⌘1');
      assert.equal(shortcutRows[1].getAttribute('data-ag-shortcut'), '⌘2');
      const docStyleText = doc.getElementById('ag-enhancer-doc-style')?.textContent || '';
      assert.ok(docStyleText.includes('#ag-sidebar-project-groups-section .ag-pg-crow[data-ag-shortcut]::after'));

      // 分配未分组项目 docs-site 到 核心业务 并持久化
      const assignRes = enh.assignDesktopProjectToGroup('docs-site', 'grp_core');
      assert.equal(assignRes.ok, true);
      assert.equal(savedPayloads.length > 0, true);
      assert.ok(enh.getSidebarProjectGroupsState().groups[0].projectIds.includes('docs-site'));

      // 切回原生视图：必须无损恢复原生容器显示
      enh.setSidebarProjectGroupsNativeView(true, { silent: true });
      assert.equal(pgSec.getAttribute('data-view-mode'), 'native');
      assert.equal(nativeBox.getAttribute('data-ag-pgrp-hidden'), null, '切回原生视图必须取消隐藏原生项目容器');
      assert.equal(storage.get('ag_suite_pgrp_native_view_v1'), '1');

      // 切回分组视图再 dispose：必须清理隐藏属性
      enh.setSidebarProjectGroupsNativeView(false, { silent: true });
      assert.equal(nativeBox.getAttribute('data-ag-pgrp-hidden'), '1');
    } finally {
      enh.dispose();
    }
    assert.equal(nativeBox.getAttribute('data-ag-pgrp-hidden'), null, 'dispose 时必须恢复原生项目容器显示');
    assert.equal(doc.getElementById('ag-sidebar-project-groups-section'), null);
  });

  it('桌面端方案 A: 渲染签名感知标题/状态/列表实时刷新，且超 15 条时保底露出越界活跃会话并支持展开全部历史对话', async () => {
    // 1) 同项目数、同活跃会话 ID 下，无需 force，标题/状态/新增对话均能实时触发渲染签名失效并更新 DOM
    const h1 = await bootDesktopOptionA();
    try {
      const pgSec = h1.doc.getElementById('ag-sidebar-project-groups-section');
      h1.sp1.textContent = '实时标题变更测试';
      h1.enh.syncSidebarProjectGroupsUi(); // 无 force
      assert.ok(pgSec.innerHTML.includes('实时标题变更测试'), '同项目数同活跃会话修改标题应命中签名更新');

      const spinner = h1.doc.createElement('span');
      spinner.setAttribute('data-testid', 'status-loading-spinner');
      h1.row1.appendChild(spinner);
      h1.enh.syncSidebarProjectGroupsUi(); // 无 force
      const rowEl = pgSec.querySelector('.ag-pg-crow[data-cid="aaaa1111-2222-3333-4444-555566667771"]');
      assert.equal(rowEl?.getAttribute('data-status'), 'running', '运行状态变化应实时更新 data-status');

      h1.nativeConvList.__reactFiber$test.memoizedProps.items.push({
        type: 'row',
        cascadeId: 'aaaa1111-2222-3333-4444-555566667799',
        groupId: 'proj-alpha'
      });
      h1.enh.syncSidebarProjectGroupsUi(); // 无 force
      assert.ok(
        pgSec.querySelector('.ag-pg-crow[data-cid="aaaa1111-2222-3333-4444-555566667799"]'),
        '同项目下新增对话应触发渲染签名更新并渲染新行'
      );
    } finally {
      h1.enh.dispose();
    }

    // 2) 超过 15 条对话（共 18 条）且当前活跃会话是第 18 条（位于前 15 截取窗口外）：
    //    活跃会话必须直接可见且高亮，并提供「显示更多对话」按钮展开其余历史对话及「收起较早对话」
    const activeOldCid = 'bbbb1111-2222-3333-4444-555566660018';
    const manyConvs = Array.from({ length: 18 }, (_, i) => {
      const num = String(i + 1).padStart(2, '0');
      const cid = i === 17 ? activeOldCid : `bbbb1111-2222-3333-4444-5555666600${num}`;
      return {
        id: cid,
        title: `历史任务条目-${num}`,
        projectId: 'proj-alpha',
        projectName: 'proj-alpha',
        mtime: 10000 - i * 100
      };
    });
    const h2 = await bootDesktopOptionA({
      projects: [{ id: 'proj-alpha', name: 'proj-alpha' }],
      conversations: manyConvs,
      activeCid: activeOldCid
    });
    try {
      const pgSec = h2.doc.getElementById('ag-sidebar-project-groups-section');
      const initRows = pgSec.querySelectorAll('.ag-pg-crow');
      assert.equal(initRows.length, 16, '前 15 条 + 截取窗口外活跃第 18 条应全部可见且不重复');
      const activeRows = initRows.filter((r) => r.getAttribute('data-cid') === activeOldCid);
      assert.equal(activeRows.length, 1, '越界活跃会话只应渲染 1 次');
      assert.equal(activeRows[0].getAttribute('data-active'), 'true', '越界活跃会话必须保留活跃高亮');

      const moreBtn = pgSec.querySelector('[data-pg-act="more-convs"]');
      assert.ok(moreBtn, '超过 15 条时必须显示加载更多对话入口');
      assert.ok(moreBtn.textContent.includes('2'), '应提示剩余未显示的 2 条对话');

      pgSec.dispatchEvent({ type: 'click', target: moreBtn, preventDefault() {}, stopPropagation() {} });
      const expandedRows = pgSec.querySelectorAll('.ag-pg-crow');
      assert.equal(expandedRows.length, 18, '点击显示更多后全部 18 条历史对话均应可访问');
      assert.ok(pgSec.querySelector('.ag-pg-crow[data-cid="bbbb1111-2222-3333-4444-555566660016"]'), '第 16 条历史对话应可见');
      assert.ok(pgSec.querySelector('.ag-pg-crow[data-cid="bbbb1111-2222-3333-4444-555566660017"]'), '第 17 条历史对话应可见');

      const lessBtn = pgSec.querySelector('[data-pg-act="less-convs"]');
      assert.ok(lessBtn, '全部展开后应提供收起较早对话入口');
      pgSec.dispatchEvent({ type: 'click', target: lessBtn, preventDefault() {}, stopPropagation() {} });
      assert.equal(pgSec.querySelectorAll('.ag-pg-crow').length, 16, '点击收起后恢复前 15 条 + 越界活跃会话');
    } finally {
      h2.enh.dispose();
    }
  });

  it('桌面端方案 A: 严格过滤已归档、子代理与 battle-fork 会话，支持取消归档恢复与归档后即时移除', async () => {
    const activeCid = 'cccc1111-2222-3333-4444-555566660001';
    const archivedAnnoCid = 'cccc1111-2222-3333-4444-555566660002';
    const archivedMetaCid = 'cccc1111-2222-3333-4444-555566660003';
    const subagentCid = 'cccc1111-2222-3333-4444-555566660004';
    const battleForkCid = 'cccc1111-2222-3333-4444-555566660005';
    let unarchivedFirst = false;

    const h = await bootDesktopOptionA({
      projects: [{ id: 'proj-alpha', name: 'proj-alpha' }],
      conversations: [
        { id: activeCid, title: '正常活跃对话', projectId: 'proj-alpha', projectName: 'proj-alpha', mtime: 500 },
        // 模拟 session-catalog 尚未刷新的陈旧归档条目
        { id: archivedAnnoCid, title: '已归档历史对话A', projectId: 'proj-alpha', projectName: 'proj-alpha', mtime: 400 }
      ],
      activeCid,
      csrfToken: 'csrf-test-token',
      extraFetch: async (url) => {
        if (String(url).includes('/GetAllCascadeTrajectories')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              trajectorySummaries: {
                [activeCid]: {
                  summary: '正常活跃对话',
                  trajectoryMetadata: { projectId: 'proj-alpha' },
                  annotations: { archived: false },
                  lastModifiedTime: '2026-12-10T10:00:00Z'
                },
                [archivedAnnoCid]: {
                  summary: '已归档历史对话A',
                  trajectoryMetadata: { projectId: 'proj-alpha' },
                  annotations: { archived: !unarchivedFirst },
                  lastModifiedTime: '2026-12-10T09:00:00Z'
                },
                [archivedMetaCid]: {
                  summary: '已归档历史对话B',
                  trajectoryMetadata: { projectId: 'proj-alpha', archived: true },
                  lastModifiedTime: '2026-12-10T08:00:00Z'
                },
                [subagentCid]: {
                  summary: '内部子代理轨迹',
                  trajectoryMetadata: { projectId: 'proj-alpha', parentConversationId: activeCid },
                  lastModifiedTime: '2026-12-10T07:00:00Z'
                },
                [battleForkCid]: {
                  summary: '对比分支内部轨迹',
                  trajectoryMetadata: { projectId: 'proj-alpha', isBattleModeFork: true },
                  lastModifiedTime: '2026-12-10T06:00:00Z'
                }
              }
            })
          };
        }
        return null;
      }
    });

    try {
      await h.enh.refreshCascadeTrajectorySummaries();
      const pgSec = h.doc.getElementById('ag-sidebar-project-groups-section');
      const rows1 = pgSec.querySelectorAll('.ag-pg-crow');
      assert.equal(rows1.length, 1, '已归档、子代理与 battle-fork 会话均不得出现在项目分组列表中');
      assert.equal(rows1[0].getAttribute('data-cid'), activeCid);
      assert.ok(!pgSec.innerHTML.includes('已归档历史对话A'), '即便 catalog 含陈旧条目也须按实时轨迹过滤');
      assert.ok(!pgSec.innerHTML.includes('已归档历史对话B'));
      assert.ok(!pgSec.innerHTML.includes('内部子代理轨迹'));
      assert.ok(!pgSec.innerHTML.includes('对比分支内部轨迹'));

      // 取消归档后重新拉取轨迹摘要应自动恢复显示
      unarchivedFirst = true;
      await h.enh.refreshCascadeTrajectorySummaries();
      assert.ok(
        pgSec.querySelector(`.ag-pg-crow[data-cid="${archivedAnnoCid}"]`),
        '取消归档的对话刷新轨迹摘要后应自动恢复显示'
      );

      // 右键归档当前对话应立即从项目分组列表移除，无需等待重新拉取 catalog
      const archRes = await h.enh.archiveSidebarConversation(archivedAnnoCid);
      assert.equal(archRes.ok, true);
      assert.equal(
        pgSec.querySelector(`.ag-pg-crow[data-cid="${archivedAnnoCid}"]`),
        null,
        '归档操作成功后须立即从项目分组列表中移除'
      );
    } finally {
      h.enh.dispose();
    }
  });

  it('远程端已归入文件夹的对话在标题下方渲染纯展示微胶囊标签，支持多文件夹且不重复污染文件夹视图', () => {
    const html = buildMobileAppHtml({ version: 'test' });
    assert.match(html, /\.c-folder-tags\{/);
    assert.match(html, /\.c-folder-tag\{/);
    assert.match(html, /\.c-folder-tag-name\{/);

    const drawerSrc = fs.readFileSync(path.join(__dirname, '..', 'src/remote/ui/scripts/05-drawer-conversations.js'), 'utf8');
    const renderStart = drawerSrc.indexOf('const FOLDER_XS_SVG =');
    const renderMidEnd = drawerSrc.indexOf('const FOLDER_ICON_SVG =', renderStart);
    const listStart = drawerSrc.indexOf('function shouldAutoCollapseProject(');
    const listEnd = drawerSrc.indexOf('function normalizeProjectGroups(', listStart);
    assert.ok(renderStart > 0 && renderMidEnd > renderStart);
    assert.ok(listStart > 0 && listEnd > listStart);

    const els = new Map();
    const makeNode = (id) => ({
      id,
      hidden: false,
      disabled: false,
      title: '',
      innerHTML: '',
      textContent: '',
      dataset: {},
      classList: {
        _set: new Set(),
        toggle(k, f) { if (f) this._set.add(k); else this._set.delete(k); },
        contains(k) { return this._set.has(k); }
      },
      setAttribute() {},
      querySelectorAll() { return []; }
    });
    for (const id of ['conv-list', 'tab-proj-count', 'tab-conv-count', 'tab-folder-count', 'conv-view-tabs', 'btn-archived-view', 'archive-nav-bar', 'archive-nav-title', 'btn-sort-projects', 'sort-projects-label']) {
      els.set(id, makeNode(id));
    }

    const sandbox = {
      esc: (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
      $: (id) => els.get(id) || null,
      formatRelTime: () => '2h',
      CONV_PIN_SVG: '<svg></svg>',
      WAIT_Q_ICON_SVG: '<svg></svg>',
      CONV_DOTS_SVG: '<svg></svg>',
      EMPTY_CHAT_ICON_SVG: '<svg></svg>',
      EMPTY_FOLDER_ICON_SVG: '<svg></svg>',
      FOLDER_ICON_SVG: '<svg></svg>',
      PROJ_EDIT_ICON_SVG: '<svg></svg>',
      PROJ_AUTO_COLLAPSE_INACTIVE_MS: 48 * 60 * 60 * 1000,
      extraConvMap: new Map(),
      archivedConvsCache: [],
      archivedConvsTotal: 0,
      archivedViewLoading: false,
      archivedViewLoadingMore: false,
      archivedViewError: '',
      archivedViewWarning: '',
      archivedViewPartial: false,
      archivedNextCursor: '',
      archivedViewLoadedOnce: false,
      openMenuConvId: '',
      projSortMode: false,
      emptyProjectsExpanded: false,
      recentDisplayLimit: 50,
      collapsedProjMap: {},
      expandedProjMap: {},
      touchDragState: null,
      activeDragProjectId: '',
      pendingOpenConvId: '',
      selectedConversationId: 'conv-1',
      convSearchQuery: '',
      remoteEnableProjectGroups: false,
      remoteProjectGroupsData: { groups: [] },
      remoteEnableConversationFolders: true,
      remoteConvFoldersData: {
        version: 1,
        sortMode: 'manual',
        folders: [
          { id: 'fld_1', name: '重要跟进', collapsed: false, conversationIds: ['conv-1', 'conv-2'] },
          { id: 'fld_2', name: '待复查', collapsed: false, conversationIds: ['conv-1'] }
        ],
        titleCache: {}
      },
      convViewMode: 'projects',
      isNonProjectBucket: (pid) => pid === 'ungrouped',
      getMergedConversations: (snap) => snap.conversations || [],
      computeOrderedProjectsForView: (projects, convs) => {
        const projMap = new Map((projects || []).map((p) => [p.id, p]));
        const grouped = new Map((projects || []).map((p) => [p.id, []]));
        for (const c of convs) grouped.get(c.projectId)?.push(c);
        return { projMap, grouped, orderedReal: projects || [], orderedProjects: projects || [] };
      },
      getEffectiveSelectedProject: () => ({ id: 'proj-a', name: 'proj-a' }),
      isDesktopPointerFineEnv: () => false,
      syncAppBadgeCount: () => {},
      computeClientCompletedUnreadCount: () => 0,
      maybeTriggerLocalNotifications: () => {},
      syncConvTabsUi: () => {},
      syncArchiveBadgeUi: () => {},
      syncSortProjectsButtonUi: () => {},
      getLocalRemotePrefs: () => ({ collapseEmptyProjects: false }),
      getProjAutoCollapseHours: () => 0,
      renderPanelStateHtml: () => '<div>empty</div>'
    };

    vm.createContext(sandbox);
    vm.runInContext(
      drawerSrc.slice(renderStart, renderMidEnd) + '\n' + drawerSrc.slice(listStart, listEnd),
      sandbox
    );

    // 1. 单元级校验：多标签、单标签、无标签、hideFolderTags（同行紧跟标题渲染，不单独换行）
    const htmlMulti = sandbox.renderConvItemHtml({ id: 'conv-1', title: '任务A', updatedAt: 100, active: true }, false);
    assert.match(htmlMulti, /<div class="c-row">[\s\S]*<span class="c-title">任务A<\/span><span class="c-folder-tags"/, '文件夹标签应位于 .c-row 内紧跟标题同行');
    const matchesMulti = [...htmlMulti.matchAll(/class="c-folder-tag-name">([^<]+)</g)].map((m) => m[1]);
    assert.deepEqual(matchesMulti, ['重要跟进', '待复查'], '多文件夹对话应按文件夹顺序渲染多枚标签');
    assert.doesNotMatch(htmlMulti, /<button[^>]*class="conv-item"[\s\S]*<button/, '微胶囊不得在 .conv-item 按钮内嵌套 button');

    const htmlSingle = sandbox.renderConvItemHtml({ id: 'conv-2', title: '任务B', updatedAt: 90 }, false);
    const matchesSingle = [...htmlSingle.matchAll(/class="c-folder-tag-name">([^<]+)</g)].map((m) => m[1]);
    assert.deepEqual(matchesSingle, ['重要跟进']);

    const htmlNone = sandbox.renderConvItemHtml({ id: 'conv-3', title: '任务C', updatedAt: 80 }, false);
    assert.doesNotMatch(htmlNone, /c-folder-tags/);

    const htmlHidden = sandbox.renderConvItemHtml({ id: 'conv-1', title: '任务A', updatedAt: 100 }, false, { hideFolderTags: true });
    assert.doesNotMatch(htmlHidden, /c-folder-tags/);

    // 2. 视图级校验：projects / recent 同行展示标签，folders 不重复贴标签
    const snap = {
      sessionId: 'conv-1',
      projects: [{ id: 'proj-a', name: 'proj-a', conversationCount: 3 }],
      conversations: [
        { id: 'conv-1', title: '任务A', projectId: 'proj-a', projectName: 'proj-a', updatedAt: 100, active: true },
        { id: 'conv-2', title: '任务B', projectId: 'proj-a', projectName: 'proj-a', updatedAt: 90 },
        { id: 'conv-3', title: '任务C', projectId: 'proj-a', projectName: 'proj-a', updatedAt: 80 }
      ]
    };

    sandbox.convViewMode = 'projects';
    sandbox.renderConversationList(snap, { forceList: true, skipNotifications: true });
    const projHtml = els.get('conv-list').innerHTML;
    assert.match(projHtml, /data-folder-tag-id="fld_1"[\s\S]*重要跟进/);
    assert.match(projHtml, /data-folder-tag-id="fld_2"[\s\S]*待复查/);

    sandbox.convViewMode = 'recent';
    sandbox.renderConversationList(snap, { forceList: true, skipNotifications: true });
    assert.match(els.get('conv-list').innerHTML, /c-folder-tags/);

    sandbox.convViewMode = 'folders';
    sandbox.renderConversationList(snap, { forceList: true, skipNotifications: true });
    assert.doesNotMatch(els.get('conv-list').innerHTML, /c-folder-tags/, '文件夹视图内部不应重复贴标签');

    // 3. 关闭文件夹开关后标签立即消失
    sandbox.remoteEnableConversationFolders = false;
    sandbox.convViewMode = 'projects';
    sandbox.renderConversationList(snap, { forceList: true, skipNotifications: true });
    assert.doesNotMatch(els.get('conv-list').innerHTML, /c-folder-tags/);

    // 4. 顶部「项目 (N)」Tab 计数必须排除空项目，仅统计有活跃对话的非空项目（含分页截断但服务端计数 > 0 的活跃项目）
    sandbox.getLocalRemotePrefs = () => ({ collapseEmptyProjects: true });
    const mixedSnap = {
      sessionId: 'conv-1',
      totalConversations: 5,
      projects: [
        { id: 'proj-a', name: 'proj-a', conversationCount: 2 },
        { id: 'proj-paged', name: 'proj-paged', conversationCount: 3 },
        { id: 'proj-empty-1', name: 'proj-empty-1', conversationCount: 0, isEmpty: true },
        { id: 'proj-empty-2', name: 'proj-empty-2', conversationCount: 0, isEmpty: true }
      ],
      conversations: [
        { id: 'conv-1', title: '任务A', projectId: 'proj-a', projectName: 'proj-a', updatedAt: 100, active: true },
        { id: 'conv-2', title: '任务B', projectId: 'proj-a', projectName: 'proj-a', updatedAt: 90 }
      ]
    };
    sandbox.renderConversationList(mixedSnap, { forceList: true, skipNotifications: true });
    assert.equal(els.get('tab-proj-count').textContent, '(2)', '顶部项目计数应排除空项目并保留分页活跃项目');
    assert.match(els.get('conv-list').innerHTML, /空项目[\s\S]*proj-count">2</, '底部空项目折叠区仍应展示 2 个空项目');

    // 5. 全部项目均为空项目时，顶部不显示 (0)
    const allEmptySnap = {
      sessionId: '',
      totalConversations: 0,
      projects: [
        { id: 'proj-empty-1', name: 'proj-empty-1', conversationCount: 0, isEmpty: true },
        { id: 'proj-empty-2', name: 'proj-empty-2', conversationCount: 0, isEmpty: true }
      ],
      conversations: []
    };
    sandbox.renderConversationList(allEmptySnap, { forceList: true, skipNotifications: true });
    assert.equal(els.get('tab-proj-count').textContent, '', '全为空项目时顶部项目计数应为空字符串');
  });

  it('桌面端已归入文件夹的对话在项目分组视图与原生侧栏行标题右侧同行跟随渲染微胶囊标签，支持同步更新与无损清理', async () => {
    const cid1 = 'aaaa1111-2222-3333-4444-555566667771';
    const cid2 = 'aaaa1111-2222-3333-4444-555566667772';
    const cid3 = 'aaaa1111-2222-3333-4444-555566667773';
    const h = await bootDesktopOptionA({
      showSidebarFolders: true,
      folders: [
        { id: 'fld_1', name: '重要跟进', collapsed: false, conversationIds: [cid1, cid2] },
        { id: 'fld_2', name: '待复查', collapsed: false, conversationIds: [cid1] }
      ]
    });
    try {
      // 模拟真实原生行双层结构（div.grow > div.flex > span.truncate）与单层结构并存
      const row2 = h.doc.createElement('div');
      row2.setAttribute('data-testid', 'conversation-row-sidebar');
      row2.setAttribute('data-cascade-id', cid2);
      const grow2 = h.doc.createElement('div');
      grow2.className = 'relative flex gap-2 grow min-w-0 items-center';
      const flex2 = h.doc.createElement('div');
      flex2.className = 'flex items-center gap-1.5 min-w-0 w-full';
      const sp2 = h.doc.createElement('span');
      sp2.className = 'truncate';
      sp2.textContent = '修复样式层级';
      flex2.appendChild(sp2);
      grow2.appendChild(flex2);
      row2.appendChild(grow2);
      h.nativeConvList.appendChild(row2);

      await h.enh.hydrateSidebarFoldersFromHost();
      h.enh.syncSidebarFoldersUi({ force: true });
      h.enh.syncSidebarProjectGroupsUi({ force: true });

      const pgSec = h.doc.getElementById('ag-sidebar-project-groups-section');
      const pgRow1 = pgSec.querySelector(`.ag-pg-crow[data-cid="${cid1}"]`);
      const pgRow2 = pgSec.querySelector(`.ag-pg-crow[data-cid="${cid2}"]`);
      const pgRow3 = pgSec.querySelector(`.ag-pg-crow[data-cid="${cid3}"]`);
      assert.ok(pgRow1 && pgRow2);
      assert.deepEqual(
        pgRow1.querySelectorAll('.ag-pg-crow-main [data-ag-folder-tags="1"] .ag-sf-ftag-name').map((n) => n.textContent.trim()),
        ['重要跟进', '待复查'],
        '项目分组视图多文件夹对话应在主标题同行渲染对应顺序多枚标签'
      );
      assert.deepEqual(
        pgRow2.querySelectorAll('.ag-pg-crow-main [data-ag-folder-tags="1"] .ag-sf-ftag-name').map((n) => n.textContent.trim()),
        ['重要跟进']
      );
      if (pgRow3) {
        assert.equal(pgRow3.querySelectorAll('.ag-sf-ftag-name').length, 0);
      }

      // 原生行验证（统一为 inline 同行跟随模式，挂载于 span.truncate 所在父容器内紧随其后）
      const nativeTags1 = h.row1.querySelectorAll('[data-ag-folder-tags="1"] .ag-sf-ftag-name').map((n) => n.textContent.trim());
      assert.deepEqual(nativeTags1, ['重要跟进', '待复查']);
      assert.equal(h.sp1.parentElement.getAttribute('data-ag-ftags-host'), 'inline');

      const nativeTags2 = row2.querySelectorAll('[data-ag-folder-tags="1"] .ag-sf-ftag-name').map((n) => n.textContent.trim());
      assert.deepEqual(nativeTags2, ['重要跟进']);
      assert.equal(flex2.getAttribute('data-ag-ftags-host'), 'inline');
      assert.equal(grow2.hasAttribute('data-ag-ftags-host'), false);

      // 标题读取不被标签污染
      assert.equal(h.sp1.textContent.trim(), '实现分组接管');
      assert.equal(sp2.textContent.trim(), '修复样式层级');

      // 重命名文件夹后，双视图同行标签应同步刷新
      const renRes = h.enh.renameSidebarFolder('fld_2', '待确认');
      assert.equal(renRes.ok, true);
      assert.deepEqual(
        pgSec.querySelector(`.ag-pg-crow[data-cid="${cid1}"]`).querySelectorAll('.ag-sf-ftag-name').map((n) => n.textContent.trim()),
        ['重要跟进', '待确认']
      );
      assert.deepEqual(
        h.row1.querySelectorAll('[data-ag-folder-tags="1"] .ag-sf-ftag-name').map((n) => n.textContent.trim()),
        ['重要跟进', '待确认']
      );

      // dispose 后原生行上的标签节点与宿主属性须完整清除
      h.enh.dispose();
      assert.equal(h.row1.querySelector('[data-ag-folder-tags]'), null);
      assert.equal(row2.querySelector('[data-ag-folder-tags]'), null);
      assert.equal(flex2.hasAttribute('data-ag-ftags-host'), false);
      assert.equal(grow2.hasAttribute('data-ag-ftags-host'), false);
    } finally {
      try { h.enh.dispose(); } catch {}
    }
  });
});
