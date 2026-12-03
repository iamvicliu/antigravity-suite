'use strict';
/**
 * 移动端远程 PWA 静态资源与按域拆分模块运行时加载器（纯 Node.js 零外部依赖）
 *
 * 职责：
 * - 从 src/remote/ui/ 读取独立维护的 SVG、Manifest、Service Worker、未授权页、
 *   CSS 样式切片、HTML 模板与浏览器端 JS 业务模块；
 * - 在服务端内存缓存并拼装最终响应，不生成提交态单文件构建产物，避免多人并行修改 UI 冲突。
 */
const fs = require('fs');
const path = require('path');

const UI_DIR = __dirname;
const STYLES_DIR = path.join(UI_DIR, 'styles');
const SCRIPTS_DIR = path.join(UI_DIR, 'scripts');

const SANDBOX_TAILWIND_CDN_URL = 'https://www.gstatic.com/antigravity/web/dev/tailwindcss.min.js';

const REMOTE_HOST_THEME_TOKENS = {
  dark: {
    '--bg': '#09090b',
    '--card': '#18181b',
    '--card2': '#27272a',
    '--sidebar-bg': '#111114',
    '--border': 'rgba(255,255,255,.11)',
    '--border-subtle': 'rgba(255,255,255,.08)',
    '--fg': '#f4f4f5',
    '--fg-secondary': '#e4e4e7',
    '--muted': '#a1a1aa',
    '--placeholder': '#8e8e98',
    '--accent': '#a78bfa',
    '--accent-fg': '#c4b5fd',
    '--green': '#34d399',
    '--amber': '#fbbf24',
    '--red': '#f87171',
    '--user-fg': '#f8fafc',
    '--send-ready-fg': '#1e1038',
    '--perm-review': '#c084fc',
    '--unread-dot': '#3b82f6'
  },
  light: {
    '--bg': '#f8fafc',
    '--card': '#ffffff',
    '--card2': '#e2e8f0',
    '--sidebar-bg': '#f1f5f9',
    '--border': 'rgba(15,23,42,.13)',
    '--border-subtle': 'rgba(15,23,42,.08)',
    '--fg': '#18181b',
    '--fg-secondary': '#27272a',
    '--muted': '#52525b',
    '--placeholder': '#64748b',
    '--accent': '#7c3aed',
    '--accent-fg': '#6d28d9',
    '--green': '#059669',
    '--amber': '#d97706',
    '--red': '#dc2626',
    '--user-fg': '#ffffff',
    '--send-ready-fg': '#ffffff',
    '--perm-review': '#7c3aed',
    '--unread-dot': '#2563eb'
  }
};

const STYLE_FILES = [
  '01-tokens.css',
  '02-layout.css',
  '03-overlays-responsive.css'
];

const SCRIPT_FILES = [
  '01-bootstrap-push-prefs.js',
  '02-viewport-dock-api.js',
  '03-markdown.js',
  '04-topbar-usage-snapshot.js',
  '05-drawer-conversations.js',
  '06-messages-settings.js',
  '07-quote-lightbox-files.js',
  '08-project-modal-conv-actions.js',
  '09-composer-btw-agents-waitq.js'
];

const UI_ASSET_FILES = [
  'src/remote/ui/index.js',
  'src/remote/ui/icon.svg',
  'src/remote/ui/manifest.json',
  'src/remote/ui/sw.js',
  'src/remote/ui/unauthorized.html',
  'src/remote/ui/template.html',
  ...STYLE_FILES.map((f) => `src/remote/ui/styles/${f}`),
  ...SCRIPT_FILES.map((f) => `src/remote/ui/scripts/${f}`)
];

const cache = {
  iconSvg: null,
  manifestJson: null,
  swJs: null,
  unauthorizedHtml: null,
  templateHtml: null,
  stylesCss: null,
  scriptTemplate: null
};

function stripSingleTrailingNewline(text) {
  return text.endsWith('\n') ? text.slice(0, -1) : text;
}

function readUtf8(filePath) {
  return fs.readFileSync(filePath, 'utf8');
}

function clearRemoteUiCache() {
  cache.iconSvg = null;
  cache.manifestJson = null;
  cache.swJs = null;
  cache.unauthorizedHtml = null;
  cache.templateHtml = null;
  cache.stylesCss = null;
  cache.scriptTemplate = null;
}

function buildMobileIconSvg() {
  if (cache.iconSvg == null) {
    cache.iconSvg = readUtf8(path.join(UI_DIR, 'icon.svg'));
  }
  return cache.iconSvg;
}

function buildManifestJson() {
  if (cache.manifestJson == null) {
    const parsed = JSON.parse(readUtf8(path.join(UI_DIR, 'manifest.json')));
    cache.manifestJson = JSON.stringify(parsed);
  }
  return cache.manifestJson;
}

function buildServiceWorkerJs() {
  if (cache.swJs == null) {
    cache.swJs = readUtf8(path.join(UI_DIR, 'sw.js'));
  }
  return cache.swJs;
}

function buildUnauthorizedHtml() {
  if (cache.unauthorizedHtml == null) {
    cache.unauthorizedHtml = readUtf8(path.join(UI_DIR, 'unauthorized.html'));
  }
  return cache.unauthorizedHtml;
}

function loadAssembledStylesCss() {
  if (cache.stylesCss == null) {
    const dt = REMOTE_HOST_THEME_TOKENS.dark;
    const lt = REMOTE_HOST_THEME_TOKENS.light;
    const parts = STYLE_FILES.map((fileName) => {
      let raw = stripSingleTrailingNewline(readUtf8(path.join(STYLES_DIR, fileName)));
      if (fileName === '01-tokens.css') {
        raw = raw
          .replace(/\{\{DT:([^}]+)\}\}/g, (_, key) => dt[key])
          .replace(/\{\{LT:([^}]+)\}\}/g, (_, key) => lt[key]);
      }
      return raw;
    });
    cache.stylesCss = parts.join('\n');
  }
  return cache.stylesCss;
}

function loadAssembledScriptTemplate() {
  if (cache.scriptTemplate == null) {
    const parts = SCRIPT_FILES.map((fileName) =>
      stripSingleTrailingNewline(readUtf8(path.join(SCRIPTS_DIR, fileName)))
    );
    cache.scriptTemplate = parts.join('\n');
  }
  return cache.scriptTemplate;
}

function loadTemplateHtml() {
  if (cache.templateHtml == null) {
    cache.templateHtml = readUtf8(path.join(UI_DIR, 'template.html'));
  }
  return cache.templateHtml;
}

function safeInlineJson(value) {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

function buildMobileAppHtml({
  mobileUiVersion = '2.1.0',
  defaultQuickPrompts = [],
  builtinPoolDefs = [],
  builtinSlashCommands = []
} = {}) {
  const dt = REMOTE_HOST_THEME_TOKENS.dark;
  const lt = REMOTE_HOST_THEME_TOKENS.light;
  const sandboxFallbackJson = JSON.stringify({
    dark: { ...dt, '--amber': '#f59e0b' },
    light: lt
  });

  const styles = loadAssembledStylesCss();
  const script = loadAssembledScriptTemplate()
    .replace('__AG_DEFAULT_CLIENT_QUICK_PROMPTS__', () => safeInlineJson(defaultQuickPrompts))
    .replace('__AG_CLIENT_BUILTIN_POOL_DEFS__', () => safeInlineJson(builtinPoolDefs))
    .replace('__AG_SANDBOX_HOST_TOKEN_FALLBACKS__', () => sandboxFallbackJson)
    .replace('__AG_CLIENT_BUILTIN_SLASH__', () => safeInlineJson(builtinSlashCommands));

  return loadTemplateHtml()
    .replace('/* @INJECT_STYLES */', () => styles)
    .replace('{{MOBILE_UI_VERSION}}', () => String(mobileUiVersion))
    .replace('/* @INJECT_SCRIPT */', () => script);
}

module.exports = {
  SANDBOX_TAILWIND_CDN_URL,
  REMOTE_HOST_THEME_TOKENS,
  STYLE_FILES,
  SCRIPT_FILES,
  UI_ASSET_FILES,
  clearRemoteUiCache,
  buildMobileIconSvg,
  buildManifestJson,
  buildServiceWorkerJs,
  buildUnauthorizedHtml,
  buildMobileAppHtml
};
