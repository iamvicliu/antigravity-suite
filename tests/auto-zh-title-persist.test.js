'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const {
  shouldAutoTranslateConversationTitle,
  sanitizeLocalizedConversationTitle
} = require('../live-host');

function createEnhancerSandbox({
  trajectories = {},
  translations = {},
  activeCid = '',
  visibleRows = [],
  csrfToken = 'csrf-demo-token',
  uiLang = 'zh-CN',
  autoPersistPref = true,
  fallbackOnAnnotationsRpc = false,
  failUpdate = false
} = {}) {
  const storage = new Map();
  storage.set('ag_suite_locale', uiLang);
  storage.set('ag_suite_auto_persist_zh_title', autoPersistPref ? 'true' : 'false');

  class MiniEl {
    constructor(tag) {
      this.tagName = String(tag || 'div').toUpperCase();
      this.nodeType = 1;
      this.children = [];
      this.childNodes = [];
      this.attrs = new Map();
      this.listeners = new Map();
      this.parentElement = null;
      this.style = {};
      this.classList = {
        add: () => {},
        remove: () => {},
        contains: () => false,
        toggle: () => {}
      };
      this._id = '';
      this._className = '';
      this._text = '';
    }
    get id() { return this._id; }
    set id(v) { this._id = String(v || ''); this.attrs.set('id', this._id); }
    get className() { return this._className; }
    set className(v) { this._className = String(v || ''); this.attrs.set('class', this._className); }
    get textContent() {
      if (this.children.length === 0) {
        if (this.childNodes.length > 0) {
          return this.childNodes.map((n) => (n.nodeType === 3 ? String(n.nodeValue || '') : String(n.textContent || ''))).join('');
        }
        return this._text;
      }
      return this._text + this.children.map((c) => c.textContent).join('');
    }
    set textContent(v) {
      this._text = String(v || '');
      this.children = [];
      this.childNodes = this._text ? [{ nodeType: 3, nodeValue: this._text }] : [];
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
      this.childNodes.push(ch);
      return ch;
    }
    removeChild(ch) {
      const idx = this.children.indexOf(ch);
      if (idx >= 0) {
        this.children.splice(idx, 1);
        const cnIdx = this.childNodes.indexOf(ch);
        if (cnIdx >= 0) this.childNodes.splice(cnIdx, 1);
        ch.parentElement = null;
      }
      return ch;
    }
    remove() { this.parentElement?.removeChild?.(this); }
    addEventListener(t, fn) {
      if (!this.listeners.has(t)) this.listeners.set(t, []);
      this.listeners.get(t).push(fn);
    }
    removeEventListener() {}
    dispatchEvent(ev) {
      for (const fn of (this.listeners.get(ev?.type) || [])) fn(ev);
    }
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
      if (sel.startsWith('[') && sel.includes('][')) {
        const nextIdx = sel.indexOf('][');
        return this.matchesSimple(sel.slice(0, nextIdx + 1)) && this.matchesSimple(sel.slice(nextIdx + 1));
      }
      if (sel.startsWith('#')) return this._id === sel.slice(1);
      if (sel.startsWith('.')) return this._className.split(/\s+/).includes(sel.slice(1));
      const dotIdx = sel.indexOf('.');
      if (dotIdx > 0) {
        return this.matchesSimple(sel.slice(0, dotIdx)) && this.matchesSimple(sel.slice(dotIdx));
      }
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

  const doc = {
    hidden: false,
    createElement: (tag) => new MiniEl(tag),
    createTreeWalker: () => ({ nextNode: () => null }),
    addEventListener: () => {},
    removeEventListener: () => {},
    querySelector: (sel) => doc.documentElement.querySelector(sel),
    querySelectorAll: (sel) => doc.documentElement.querySelectorAll(sel),
    getElementById: (id) => doc.documentElement.querySelector(`#${id}`)
  };
  doc.documentElement = new MiniEl('html');
  doc.head = new MiniEl('head');
  doc.body = new MiniEl('body');
  doc.documentElement.appendChild(doc.head);
  doc.documentElement.appendChild(doc.body);

  const rowMap = new Map();
  for (const item of visibleRows) {
    const row = doc.createElement('div');
    row.setAttribute('data-testid', 'conversation-row-sidebar');
    row.setAttribute('data-cascade-id', item.id);
    const link = doc.createElement('a');
    link.setAttribute('href', `/c/${item.id}`);
    const span = doc.createElement('span');
    span.className = 'truncate';
    span.textContent = item.title;
    span.__reactProps$test = { children: item.title };
    link.appendChild(span);
    row.appendChild(link);
    if (item.editing) {
      const inp = doc.createElement('input');
      row.appendChild(inp);
    }
    doc.body.appendChild(row);
    rowMap.set(item.id, { row, span });
  }

  const calls = {
    localize: [],
    updateAnnotations: [],
    updateConversation: []
  };

  const fetchMock = async (url, opts = {}) => {
    const u = String(url);
    const body = opts.body ? JSON.parse(String(opts.body)) : {};
    const headers = opts.headers || {};

    if (u.includes('/GetAllCascadeTrajectories')) {
      return { ok: true, status: 200, json: async () => ({ trajectorySummaries: trajectories }) };
    }
    if (u.includes('/localize-conversations')) {
      calls.localize.push(body);
      const titles = {};
      for (const it of (body.items || [])) {
        if (translations[it.title]) titles[it.id] = translations[it.title];
      }
      return { ok: true, status: 200, json: async () => ({ ok: true, titles }) };
    }
    if (u.includes('/UpdateConversationAnnotations')) {
      calls.updateAnnotations.push({ body, headers });
      if (fallbackOnAnnotationsRpc) {
        return { ok: false, status: 404, json: async () => ({ code: 'unimplemented', message: 'not found' }) };
      }
      if (failUpdate) {
        return { ok: false, status: 500, json: async () => ({ message: 'internal error' }) };
      }
      if (trajectories[body.cascadeId]) {
        trajectories[body.cascadeId].annotations = {
          ...(trajectories[body.cascadeId].annotations || {}),
          ...body.annotations
        };
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    if (u.includes('/product.v1.ConversationService/UpdateConversation')) {
      calls.updateConversation.push({ body, headers });
      if (failUpdate) {
        return { ok: false, status: 500, json: async () => ({ message: 'internal error' }) };
      }
      if (trajectories[body.conversationId]) {
        trajectories[body.conversationId].annotations = {
          ...(trajectories[body.conversationId].annotations || {}),
          ...body.annotations
        };
      }
      return { ok: true, status: 200, json: async () => ({ ok: true }) };
    }
    return { ok: true, status: 200, json: async () => ({ ok: true }) };
  };

  const sandbox = {
    document: doc,
    location: {
      pathname: activeCid ? `/c/${activeCid}` : '/',
      origin: 'https://127.0.0.1:40000'
    },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k)
    },
    innerWidth: 1280,
    innerHeight: 800,
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => {},
    __AGContextMeterLive: { port: 40001, token: 'tok-demo' },
    __APP_CONFIG__: csrfToken ? { csrfToken } : {},
    fetch: fetchMock,
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval: () => {},
    MutationObserver: class { observe() {} disconnect() {} },
    Node: { TEXT_NODE: 3, ELEMENT_NODE: 1 },
    NodeFilter: { SHOW_TEXT: 4 },
    CSS: { escape: (x) => String(x) },
    CustomEvent: class { constructor(t, d) { this.type = t; this.detail = d?.detail; } },
    AbortController,
    console
  };
  sandbox.window = sandbox;
  sandbox.self = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  const src = fs.readFileSync(path.join(__dirname, '..', 'ag-enhancer-overlay.js'), 'utf8');
  vm.runInContext(src, sandbox);
  return { enh: sandbox.__AGEnhancer, calls, rowMap, storage, sandbox };
}

describe('自动将英文对话标题持久化转为中文', () => {
  it('live-host 标题判定与译文清洗逻辑', () => {
    assert.equal(shouldAutoTranslateConversationTitle('Fix Login'), true);
    assert.equal(shouldAutoTranslateConversationTitle('Refactor auth middleware'), true);
    assert.equal(shouldAutoTranslateConversationTitle('Update docs/guide.md config'), true);

    assert.equal(shouldAutoTranslateConversationTitle(''), false);
    assert.equal(shouldAutoTranslateConversationTitle('修复登录模块'), false);
    assert.equal(shouldAutoTranslateConversationTitle('Antigravity'), false);
    assert.equal(shouldAutoTranslateConversationTitle('README.md'), false);
    assert.equal(shouldAutoTranslateConversationTitle('https://example.com/docs'), false);
    assert.equal(shouldAutoTranslateConversationTitle('11111111-2222-3333-4444-555566667777'), false);

    assert.equal(sanitizeLocalizedConversationTitle('"修复登录错误"', 'Fix Login Bug'), '修复登录错误');
    assert.equal(sanitizeLocalizedConversationTitle('“重构认证模块”', 'Refactor auth module'), '重构认证模块');
    assert.equal(sanitizeLocalizedConversationTitle('Fix Login Bug', 'Fix Login Bug'), '');
    assert.equal(sanitizeLocalizedConversationTitle('Refactor only ASCII', 'Refactor only ASCII'), '');
  });

  it('持久化未设 annotations.title 的英文标题，且绝不覆盖已有手动标题/旧会话/子代理', async () => {
    const now = Date.now();
    const recentIso = new Date(now - 60 * 60 * 1000).toISOString();
    const oldIso = new Date(now - 20 * 24 * 60 * 60 * 1000).toISOString();

    const trajectories = {
      'conv-active': {
        summary: 'Refactor auth module',
        annotations: { title: '' },
        lastModifiedTime: recentIso
      },
      'conv-manual': {
        summary: 'Debug payment flow',
        annotations: { title: 'My Custom Title' },
        lastModifiedTime: recentIso
      },
      'conv-subagent': {
        summary: 'Inspect test suite',
        annotations: { title: '' },
        trajectoryMetadata: { isSubagent: true },
        lastModifiedTime: recentIso
      },
      'conv-archived': {
        summary: 'Archive cleanup task',
        annotations: { title: '', archived: true },
        lastModifiedTime: recentIso
      },
      'conv-old-hidden': {
        summary: 'Old background refactor',
        annotations: { title: '' },
        lastModifiedTime: oldIso
      }
    };

    const { enh, calls, rowMap } = createEnhancerSandbox({
      trajectories,
      activeCid: 'conv-active',
      visibleRows: [{ id: 'conv-active', title: 'Refactor auth module' }],
      translations: {
        'Refactor auth module': '重构认证模块',
        'Debug payment flow': '调试支付流程',
        'Old background refactor': '旧后台重构'
      },
      autoPersistPref: false // 先手动关闭初始化自动调度，再精确触发
    });

    try {
      enh.setAutoPersistZhTitle(true);
      await enh.refreshCascadeTrajectorySummaries();
      const res = await enh.persistChineseConversationTitles();
      assert.equal(res.updated, 1);

      assert.equal(calls.updateAnnotations.length, 1);
      const writeCall = calls.updateAnnotations[0];
      assert.equal(writeCall.body.cascadeId, 'conv-active');
      assert.deepEqual(writeCall.body.annotations, { title: '重构认证模块' });
      assert.equal(writeCall.headers['x-codeium-csrf-token'], 'csrf-demo-token');
      assert.equal(writeCall.headers['x-antigravity-csrf-token'], 'csrf-demo-token');

      // DOM 侧边栏行也同步更新为中文且移除旧英文 tooltip
      assert.equal(rowMap.get('conv-active').span.textContent, '重构认证模块');
      assert.equal(rowMap.get('conv-active').span.getAttribute('title'), null);

      // 手动英文标题、子代理、归档、超过 7 天且不在侧边栏的旧会话均未被覆盖
      assert.equal(trajectories['conv-manual'].annotations.title, 'My Custom Title');
      assert.equal(trajectories['conv-subagent'].annotations.title, '');
      assert.equal(trajectories['conv-archived'].annotations.title, '');
      assert.equal(trajectories['conv-old-hidden'].annotations.title, '');
    } finally {
      enh.dispose();
    }
  });

  it('UpdateConversationAnnotations 不可用时自动回退 ConversationService/UpdateConversation', async () => {
    const recentIso = new Date().toISOString();
    const trajectories = {
      'conv-fallback': {
        summary: 'Fix Sidebar',
        annotations: {},
        lastModifiedTime: recentIso
      }
    };
    const { enh, calls } = createEnhancerSandbox({
      trajectories,
      activeCid: 'conv-fallback',
      translations: { 'Fix Sidebar': '修复侧边栏' },
      fallbackOnAnnotationsRpc: true,
      autoPersistPref: false
    });

    try {
      enh.setAutoPersistZhTitle(true);
      await enh.refreshCascadeTrajectorySummaries();
      const res = await enh.persistChineseConversationTitles();
      assert.equal(res.updated, 1);
      assert.equal(calls.updateAnnotations.length, 1);
      assert.equal(calls.updateConversation.length, 1);
      assert.equal(calls.updateConversation[0].body.conversationId, 'conv-fallback');
      assert.deepEqual(calls.updateConversation[0].body.annotations, { title: '修复侧边栏' });
      assert.equal(trajectories['conv-fallback'].annotations.title, '修复侧边栏');
    } finally {
      enh.dispose();
    }
  });

  it('关闭开关或英文模式下不触发写回，失败后进入冷却期防重复重试', async () => {
    const recentIso = new Date().toISOString();
    const trajectories = {
      'conv-err': {
        summary: 'Optimize cache lookup',
        annotations: {},
        lastModifiedTime: recentIso
      }
    };

    const offCtx = createEnhancerSandbox({
      trajectories,
      activeCid: 'conv-err',
      translations: { 'Optimize cache lookup': '优化缓存查找' },
      autoPersistPref: false
    });
    try {
      await offCtx.enh.refreshCascadeTrajectorySummaries();
      const resOff = await offCtx.enh.persistChineseConversationTitles();
      assert.equal(resOff.attempted, 0);
      assert.equal(offCtx.calls.updateAnnotations.length, 0);
    } finally {
      offCtx.enh.dispose();
    }

    const enCtx = createEnhancerSandbox({
      trajectories,
      activeCid: 'conv-err',
      translations: { 'Optimize cache lookup': '优化缓存查找' },
      uiLang: 'en',
      autoPersistPref: true
    });
    try {
      await enCtx.enh.refreshCascadeTrajectorySummaries();
      const resEn = await enCtx.enh.persistChineseConversationTitles();
      assert.equal(resEn.attempted, 0);
      assert.equal(enCtx.calls.updateAnnotations.length, 0);
    } finally {
      enCtx.enh.dispose();
    }

    const failCtx = createEnhancerSandbox({
      trajectories,
      activeCid: 'conv-err',
      translations: { 'Optimize cache lookup': '优化缓存查找' },
      failUpdate: true,
      autoPersistPref: false
    });
    try {
      failCtx.enh.setAutoPersistZhTitle(true);
      await failCtx.enh.refreshCascadeTrajectorySummaries();
      const r1 = await failCtx.enh.persistChineseConversationTitles();
      const r2 = await failCtx.enh.persistChineseConversationTitles();
      assert.equal(r1.attempted, 1);
      assert.equal(r1.updated, 0);
      assert.equal(r2.attempted, 0, '失败后应进入冷却期，连续调用不再重试');
      assert.equal(failCtx.calls.updateAnnotations.length, 1);
    } finally {
      failCtx.enh.dispose();
    }
  });
});
