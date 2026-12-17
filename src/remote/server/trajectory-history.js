'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { getStateDir } = require('../../../asar-engine');
const {
  isCatalogTestEnv,
  isSensitiveHostPath,
  SENSITIVE_MEDIA_DIR_RE,
  SENSITIVE_MEDIA_FILE_RE
} = require('./settings');

function createTrajectoryHistoryDomain({ catalog, configSecurity, cdpBridge }) {
  const { enqueueRemoteAction } = configSecurity;
  const { evalInTarget, evalInPickedTarget } = cdpBridge;
  const {
    REMOTE_SERVER_BOOT_AT,
    REMOTE_SERVER_BOOT_ID,
    nextRemoteServerSnapSeq,
    CREDIBLE_TRAJ_IDLE_STATUSES,
    RUNNING_PHASE_VALUES,
    statusToLabel,
    parseIsoTimestampMs,
    safeDecodeURIComponent,
    loadProjectsMetaFromDisk,
    resolveLocalApi,
    callLocalLanguageServer,
    isAuthoritativeTrajectoryResponse,
    defaultCatalogStore,
    enrichSnapshotWithCatalog
  } = catalog;

// ==================== 全量会话轨迹读取、Markdown 渲染与向上分页 ====================

function escSafeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isSafeMarkdownLinkHref(rawHref) {
  const href = String(rawHref || '').trim();
  if (!href) return false;
  if (href.startsWith('#')) return true;
  return /^(?:https?:\/\/|mailto:)/i.test(href);
}

function trimBareMarkdownUrl(rawCandidate) {
  let url = String(rawCandidate || '');
  let suffix = '';
  const pairs = { ')': '(', ']': '[', '}': '{' };
  while (url.length > 0) {
    const ch = url.charAt(url.length - 1);
    if (/[.,;:!?~*\u2018-\u201f\u2026\u3000-\u303f\uff00-\uffef]/.test(ch)) {
      suffix = ch + suffix;
      url = url.slice(0, -1);
      continue;
    }
    if (pairs[ch]) {
      const openCh = pairs[ch];
      const openCnt = url.split(openCh).length - 1;
      const closeCnt = url.split(ch).length - 1;
      if (closeCnt > openCnt) {
        suffix = ch + suffix;
        url = url.slice(0, -1);
        continue;
      }
    }
    break;
  }
  return { url, suffix };
}

function splitGfmTableRowCells(line) {
  let trimmed = String(line || '').trim();
  if (trimmed.startsWith('|')) trimmed = trimmed.slice(1);
  if (trimmed.endsWith('|') && !trimmed.endsWith('\\|')) trimmed = trimmed.slice(0, -1);
  const cells = [];
  let cur = '';
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (ch === '\\' && i + 1 < trimmed.length && trimmed[i + 1] === '|') {
      cur += '|';
      i++;
      continue;
    }
    if (ch === '|') {
      cells.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

function parseGfmTableAlignments(sepLine, expectedCols) {
  const trimmed = String(sepLine || '').trim();
  if (!trimmed.includes('-')) return null;
  const rawCells = splitGfmTableRowCells(trimmed);
  if (rawCells.length < 1) return null;
  const aligns = [];
  for (const cell of rawCells) {
    if (!/^:?-{3,}:?$/.test(cell)) return null;
    const left = cell.startsWith(':');
    const right = cell.endsWith(':');
    aligns.push(left && right ? 'center' : (right ? 'right' : (left ? 'left' : '')));
  }
  if (expectedCols > 0 && aligns.length !== expectedCols) return null;
  return aligns;
}

function renderNestedMarkdownListEntries(entries, formatInlineFn) {
  if (!Array.isArray(entries) || !entries.length) return '';
  let pos = 0;
  const parseLevel = (baseIndent) => {
    if (pos >= entries.length) return '';
    const first = entries[pos];
    const tag = first.ordered ? 'ol' : 'ul';
    const items = [];
    let hasTask = false;
    while (pos < entries.length) {
      const cur = entries[pos];
      if (cur.indent < baseIndent) break;
      if (cur.indent === baseIndent && cur.ordered !== first.ordered && items.length > 0) break;
      if (cur.indent > baseIndent) {
        const subHtml = parseLevel(cur.indent);
        if (items.length > 0) {
          items[items.length - 1].subHtml += subHtml;
        } else {
          items.push({ isTask: false, checked: false, bodyHtml: '', subHtml });
        }
        continue;
      }
      pos += 1;
      if (cur.isTask) hasTask = true;
      let subHtml = '';
      while (pos < entries.length && entries[pos].indent >= cur.indent + 2) {
        subHtml += parseLevel(entries[pos].indent);
      }
      items.push({
        isTask: cur.isTask,
        checked: cur.checked,
        bodyHtml: formatInlineFn(cur.text),
        subHtml
      });
    }
    const cls = hasTask ? ' class="md-task-list"' : '';
    const startAttr = (first.ordered && Number.isSafeInteger(first.startNum) && first.startNum >= 0 && first.startNum <= 2147483647 && first.startNum !== 1)
      ? ` start="${first.startNum}"`
      : '';
    const liHtml = items.map((it) => {
      if (it.isTask) {
        return `<li class="md-task-item"><input type="checkbox" class="md-task-check" disabled${it.checked ? ' checked' : ''}><span>${it.bodyHtml}${it.subHtml}</span></li>`;
      }
      return `<li>${it.bodyHtml}${it.subHtml}</li>`;
    }).join('');
    return `<${tag}${startAttr}${cls}>${liHtml}</${tag}>`;
  };
  let outHtml = '';
  while (pos < entries.length) {
    outHtml += parseLevel(entries[pos].indent);
  }
  return outHtml;
}

function resolveSafeAgentEmbedTarget(rawSrc, baseDir = '') {
  const s = String(rawSrc || '').trim();
  if (!s || s.includes('\u0000') || /[\r\n]/.test(s)) return null;
  const cleanRaw = s.split(/[?#]/)[0];
  const low = cleanRaw.toLowerCase();
  if (cleanRaw.startsWith('//') || (/^[a-z][a-z0-9+.-]*:/i.test(cleanRaw) && !low.startsWith('file://'))) {
    return null;
  }
  const cleanBase = String(baseDir || '').trim().replace(/\\/g, '/');
  let localPath = '';
  if (low.startsWith('file://')) {
    localPath = normalizeLocalFileUriToPath(cleanRaw);
  } else if (cleanRaw.startsWith('/')) {
    let decAbs = cleanRaw;
    try { decAbs = decodeURIComponent(cleanRaw); } catch {}
    if (!decAbs.includes('\u0000')) {
      localPath = path.posix ? path.posix.resolve(decAbs) : decAbs;
    }
  } else if (cleanBase && cleanBase.startsWith('/') && !cleanBase.includes('\u0000') && !/[\r\n]/.test(cleanBase)) {
    let decRel = cleanRaw;
    try { decRel = decodeURIComponent(cleanRaw); } catch {}
    if (decRel && !decRel.includes('\u0000')) {
      localPath = path.posix ? path.posix.resolve(cleanBase, decRel) : `${cleanBase.replace(/\/+$/, '')}/${decRel}`;
    }
  } else {
    return null;
  }
  if (!localPath || !localPath.startsWith('/') || localPath.includes('\u0000')) return null;
  if (!/\.(?:html?|svg)$/i.test(localPath)) return null;
  const baseName = path.basename(localPath) || 'embed.html';
  return {
    path: localPath,
    name: baseName,
    kind: /\.svg$/i.test(localPath) ? 'svg' : 'html'
  };
}

function renderSafeAgentEmbedLinkHtml(target) {
  if (!target || !target.path) return '';
  const safePath = escSafeHtml(target.path);
  const safeName = escSafeHtml(target.name || 'embed.html');
  const safeKind = target.kind === 'svg' ? 'svg' : 'html';
  const hintText = safeKind === 'svg' ? '查看 SVG' : '查看网页';
  const iconSvg = '<svg class="md-embed-link-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="2.5" width="12" height="11" rx="2"/><path d="M2 5.5h12"/></svg>';
  return (
    `<button type="button" class="md-file-link md-embed-link" data-file-path="${safePath}" data-file-line="0" data-embed-kind="${safeKind}" title="${safePath}">` +
    iconSvg +
    `<span class="md-embed-link-name">${safeName}</span>` +
    `<span class="md-embed-link-hint">${hintText}</span>` +
    `</button>`
  );
}

function renderSafeMarkdownToHtml(rawMd, bqDepth = 0, mdOpts = null) {
  const src = String(rawMd || '').replace(/\u0000/g, '').replace(/\r\n?/g, '\n');
  if (!src.trim()) return '';
  const embedBaseDir = String(mdOpts?.baseDir || '').trim();

  const codeBlocks = [];
  const rawFenceLines = src.split('\n');
  const nonCodeLines = [];
  for (let li = 0; li < rawFenceLines.length; li++) {
    const openM = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(rawFenceLines[li]);
    if (openM && !(openM[1][0] === '`' && openM[2].includes('`'))) {
      const fenceCh = openM[1][0];
      const fenceMinLen = openM[1].length;
      const codeBuf = [];
      li += 1;
      while (li < rawFenceLines.length) {
        const closeM = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(rawFenceLines[li]);
        if (closeM && closeM[1][0] === fenceCh && closeM[1].length >= fenceMinLen) {
          break;
        }
        codeBuf.push(rawFenceLines[li]);
        li += 1;
      }
      const idx = codeBlocks.length;
      codeBlocks.push(`<pre><code>${escSafeHtml(codeBuf.join('\n'))}</code></pre>`);
      nonCodeLines.push('');
      nonCodeLines.push(`\u0000CB${idx}\u0000`);
      nonCodeLines.push('');
    } else {
      nonCodeLines.push(rawFenceLines[li]);
    }
  }
  const withCodePlaceholders = nonCodeLines.join('\n');

  const formatInline = (text) => {
    const inlineCodes = [];
    const tokens = [];
    let s = String(text || '').replace(/`([^`\n]+)`/g, (_m, c) => {
      const idx = inlineCodes.length;
      inlineCodes.push(`<code>${escSafeHtml(c)}</code>`);
      return `\u0000IC${idx}\u0000`;
    });
    s = s.replace(/!?\[([^\]\n]+)\]\(((?:[^()\s]|\([^()\s]*\))+)(?:\s+"[^"]*")?\)/g, (fullMatch, label, rawTarget) => {
      const isImgSyntax = fullMatch.startsWith('!');
      const rawTargetStr = String(rawTarget || '');
      const cleanTarget = rawTargetStr.trim().split(/\s+/)[0] || '';
      const labelHtml = escSafeHtml(label).replace(/\u0000IC(\d+)\u0000/g, (_2, ci) => inlineCodes[Number(ci)] || '');
      if (rawTargetStr.includes('\u0000') || cleanTarget.includes('\u0000')) {
        return labelHtml;
      }
      const idx = tokens.length;
      if (!isImgSyntax && isSafeMarkdownLinkHref(cleanTarget)) {
        const extAttrs = cleanTarget.startsWith('#') ? '' : ' target="_blank" rel="noopener noreferrer"';
        tokens.push(`<a href="${escSafeHtml(cleanTarget)}"${extAttrs}>${labelHtml}</a>`);
      } else if (!isImgSyntax && /^file:\/\//i.test(cleanTarget)) {
        const hashIdx = cleanTarget.indexOf('#');
        const uriPart = hashIdx >= 0 ? cleanTarget.slice(0, hashIdx) : cleanTarget;
        const hashPart = hashIdx >= 0 ? cleanTarget.slice(hashIdx + 1) : '';
        const lineMatch = hashPart.match(/^L(\d+)/i);
        const lineNum = lineMatch ? lineMatch[1] : '';
        const localPath = normalizeLocalFileUriToPath(uriPart);
        if (localPath) {
          tokens.push(`<button type="button" class="md-file-link" data-file-path="${escSafeHtml(localPath)}"${lineNum ? ` data-file-line="${escSafeHtml(lineNum)}"` : ''}><code class="md-pill">${labelHtml}</code></button>`);
        } else {
          tokens.push(`<code class="md-pill">${labelHtml}</code>`);
        }
      } else {
        tokens.push(labelHtml);
      }
      return `\u0000LN${idx}\u0000`;
    });
    s = s.replace(/<agent-embed\b([^>]{0,800})>(?:\s*<\/agent-embed>)?/gi, (fullTag, attrs) => {
      const srcM = /\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(String(attrs || ''));
      const target = srcM ? resolveSafeAgentEmbedTarget(srcM[1] ?? srcM[2] ?? '', embedBaseDir) : null;
      const idx = tokens.length;
      tokens.push(target ? renderSafeAgentEmbedLinkHtml(target) : escSafeHtml(fullTag));
      return `\u0000LN${idx}\u0000`;
    });
    s = s.replace(/<(https?:\/\/[^\s<>`\u0000"']+)>/gi, (fullMatch, rawUrl) => {
      const { url, suffix } = trimBareMarkdownUrl(rawUrl);
      if (!url || !/^https?:\/\/[^\s/?#]+/i.test(url) || !isSafeMarkdownLinkHref(url)) return fullMatch;
      const idx = tokens.length;
      const safeUrl = escSafeHtml(url);
      tokens.push(`<a href="${safeUrl}" target="_blank" rel="noopener noreferrer">${safeUrl}</a>`);
      return `\u0000LN${idx}\u0000${suffix}`;
    });
    s = s.replace(/(^|[^A-Za-z0-9_:=\/])(https?:\/\/[^\s<>`\u0000"'\u2018-\u201f\u2026\u3000-\u303f\uff00-\uffef]+)/gi, (fullMatch, prefix, rawUrl, offset, wholeStr) => {
      const beforeStart = wholeStr.slice(0, offset);
      if (/(?:^|[\s<])[a-zA-Z0-9_:-]+=\s*["']?$/.test(beforeStart + prefix)) return fullMatch;
      const lastLt = beforeStart.lastIndexOf('<');
      if (lastLt >= 0 && lastLt > beforeStart.lastIndexOf('>')) return fullMatch;
      const { url, suffix } = trimBareMarkdownUrl(rawUrl);
      if (!url || !/^https?:\/\/[^\s/?#]+/i.test(url) || !isSafeMarkdownLinkHref(url)) {
        return fullMatch;
      }
      const idx = tokens.length;
      const safeUrl = escSafeHtml(url);
      tokens.push(`<a href="${safeUrl}" target="_blank" rel="noopener noreferrer">${safeUrl}</a>`);
      return `${prefix}\u0000LN${idx}\u0000${suffix}`;
    });
    let escaped = escSafeHtml(s);
    escaped = escaped.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
    escaped = escaped.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    escaped = escaped.replace(/__([^_\n]+)__/g, '<strong>$1</strong>');
    escaped = escaped.replace(/(^|[^*])\*([^* \t\n][^*\n]*?[^* \t\n]|[^* \t\n])\*(?!\*)/g, '$1<em>$2</em>');
    escaped = escaped.replace(/\u0000(LN|IC)(\d+)\u0000/g, (_m, kind, idx) => (kind === 'LN' ? tokens : inlineCodes)[Number(idx)] || '');
    return escaped;
  };

  const lines = withCodePlaceholders.split('\n');
  const out = [];
  let para = [];
  let listEntries = [];

  const flushPara = () => {
    if (!para.length) return;
    out.push(`<p>${para.map((ln) => formatInline(ln)).join('<br>')}</p>`);
    para = [];
  };
  const flushList = () => {
    if (!listEntries.length) return;
    out.push(renderNestedMarkdownListEntries(listEntries, formatInline));
    listEntries = [];
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) {
      flushPara();
      if (listEntries.length) {
        let k = i + 1;
        while (k < lines.length && !lines[k].trim()) k++;
        const nextLine = k < lines.length ? lines[k] : '';
        if (!/^([ \t]*)(?:[-*+]|\d+[.)])\s+/.test(nextLine)) {
          flushList();
        }
      }
      continue;
    }
    const cbMatch = trimmed.match(/^\u0000CB(\d+)\u0000$/);
    if (cbMatch) {
      flushPara();
      flushList();
      out.push(codeBlocks[Number(cbMatch[1])] || '');
      continue;
    }
    if (/^<agent-embed(?:\s|>|$)/i.test(trimmed)) {
      let combined = line;
      let endIdx = i;
      const maxEnd = Math.min(lines.length - 1, i + 12);
      while (endIdx < maxEnd && !/(?:<\/agent-embed>|\/>)\s*$/i.test(combined.trim()) && !combined.includes('>')) {
        endIdx += 1;
        combined += '\n' + lines[endIdx];
      }
      if (!/<\/agent-embed>\s*$/i.test(combined.trim()) && endIdx + 1 <= maxEnd && /^\s*<\/agent-embed>\s*$/i.test(lines[endIdx + 1])) {
        endIdx += 1;
        combined += '\n' + lines[endIdx];
      }
      const em = /^<agent-embed\b([^>]{0,800})>(?:\s*<\/agent-embed>)?\s*$/i.exec(combined.trim());
      const srcM = em ? /\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(em[1]) : null;
      const target = srcM ? resolveSafeAgentEmbedTarget(srcM[1] ?? srcM[2] ?? '', embedBaseDir) : null;
      if (target) {
        flushPara();
        flushList();
        out.push(`<p class="md-embed-link-row">${renderSafeAgentEmbedLinkHtml(target)}</p>`);
        i = endIdx;
        continue;
      }
    }
    const hMatch = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (hMatch) {
      flushPara();
      flushList();
      const lvl = hMatch[1].length;
      const hContent = hMatch[2].replace(/[ \t]+#+\s*$/, '').trim();
      out.push(`<h${lvl}>${formatInline(hContent)}</h${lvl}>`);
      continue;
    }
    if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      flushPara();
      flushList();
      out.push('<hr>');
      continue;
    }
    if (/^ {0,3}>/.test(line)) {
      flushPara();
      flushList();
      const bqLines = [];
      while (i < lines.length && /^ {0,3}>/.test(lines[i])) {
        bqLines.push(lines[i].replace(/^ {0,3}> ?/, ''));
        i++;
      }
      i--;
      const firstTrimmed = String(bqLines[0] || '').trim();
      const isAlert = /^\[!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/i.test(firstTrimmed);
      const clsAttr = isAlert ? ' class="md-alert"' : '';
      const bqInnerHtml = bqDepth < 8
        ? renderSafeMarkdownToHtml(bqLines.join('\n'), bqDepth + 1, mdOpts)
        : `<p>${bqLines.map((l) => formatInline(l)).join('<br>')}</p>`;
      out.push(`<blockquote${clsAttr}>${bqInnerHtml}</blockquote>`);
      continue;
    }
    if (trimmed.includes('|') && i + 1 < lines.length) {
      const headers = splitGfmTableRowCells(trimmed);
      const aligns = parseGfmTableAlignments(lines[i + 1], headers.length);
      if (aligns) {
        flushPara();
        flushList();
        i += 2;
        const bodyRows = [];
        const isServerTableBlockInterrupt = (rawRow) => {
          const rt = String(rawRow || '').trim();
          if (!rt) return true;
          if (/^\u0000CB\d+\u0000$/.test(rt)) return true;
          if (/^ {0,3}(?:`{3,}|~{3,})/.test(rawRow)) return true;
          if (/^ {0,3}>/.test(rawRow)) return true;
          if (/^ {0,3}#{1,6}(?:\s|$)/.test(rawRow)) return true;
          if (/^ {0,3}(?:-{3,}|\*{3,}|_{3,})[ \t]*$/.test(rawRow)) return true;
          if (/^[ \t]*[-*+]\s+/.test(rawRow)) return true;
          if (/^[ \t]*\d+[.)]\s+/.test(rawRow)) return true;
          return false;
        };
        while (i < lines.length && !isServerTableBlockInterrupt(lines[i])) {
          bodyRows.push(splitGfmTableRowCells(lines[i]));
          i++;
        }
        i--;
        const alignAttr = (ci) => (aligns[ci] ? ` style="text-align:${aligns[ci]}"` : '');
        const thead = `<thead><tr>${headers.map((h, ci) => `<th${alignAttr(ci)}>${formatInline(h)}</th>`).join('')}</tr></thead>`;
        const tbody = bodyRows.length
          ? `<tbody>${bodyRows.map((row) => `<tr>${headers.map((_, ci) => `<td${alignAttr(ci)}>${formatInline(row[ci] || '')}</td>`).join('')}</tr>`).join('')}</tbody>`
          : '';
        out.push(`<div class="md-table-wrap"><table>${thead}${tbody}</table></div>`);
        continue;
      }
    }
    const ulMatch = line.match(/^([ \t]*)[-*+]\s+(.*)$/);
    if (ulMatch) {
      flushPara();
      const indent = ulMatch[1].replace(/\t/g, '  ').length;
      const tm = /^\[([ xX])\]\s+(.*)$/.exec(ulMatch[2]);
      listEntries.push({
        indent,
        ordered: false,
        isTask: Boolean(tm),
        checked: Boolean(tm && tm[1].toLowerCase() === 'x'),
        text: tm ? tm[2] : ulMatch[2]
      });
      continue;
    }
    const olMatch = line.match(/^([ \t]*)(\d+)[.)]\s+(.*)$/);
    if (olMatch) {
      flushPara();
      const indent = olMatch[1].replace(/\t/g, '  ').length;
      const startNum = Number.parseInt(olMatch[2], 10);
      const tm = /^\[([ xX])\]\s+(.*)$/.exec(olMatch[3].trim());
      listEntries.push({
        indent,
        ordered: true,
        startNum: Number.isFinite(startNum) ? startNum : 1,
        isTask: Boolean(tm),
        checked: Boolean(tm && tm[1].toLowerCase() === 'x'),
        text: tm ? tm[2] : olMatch[3]
      });
      continue;
    }
    flushList();
    para.push(line);
  }
  flushPara();
  flushList();
  return out.join('');
}

const LOCAL_MEDIA_MAX_BYTES = 20 * 1024 * 1024;
const LOCAL_MEDIA_STREAM_MAX_BYTES = 256 * 1024 * 1024;

function resolveProductionMediaAllowedRoots(options = {}) {
  const roots = [];
  const pushDir = (rawDir) => {
    const clean = String(rawDir || '').trim();
    if (!clean) return;
    let real = '';
    try {
      real = fs.realpathSync(clean);
      if (!fs.statSync(real).isDirectory()) return;
    } catch {
      return;
    }
    if (!roots.includes(real)) roots.push(real);
  };

  try {
    const { metaMap } = loadProjectsMetaFromDisk({ configDir: options.configDir, bypassCache: true });
    for (const proj of metaMap.values()) {
      for (const wp of (Array.isArray(proj?.workspacePaths) ? proj.workspacePaths : [])) {
        if (!wp || isSensitiveHostPath(wp, options)) continue;
        pushDir(wp);
      }
    }
  } catch {}

  const homeBase = String(options.homeDir || os.homedir() || '').trim();
  if (homeBase) {
    pushDir(path.join(homeBase, '.gemini', 'antigravity', 'brain'));
  }
  return roots;
}

function resolveMediaAllowedRoots(options = {}) {
  let rawRoots = null;
  if (typeof options.getAllowedRoots === 'function') {
    const res = options.getAllowedRoots();
    rawRoots = Array.isArray(res) ? res : [];
  } else if (Array.isArray(options.allowedRoots) && (options.allowedRoots.length > 0 || options.strictProdRoots)) {
    rawRoots = options.allowedRoots;
  } else if (options.strictProdRoots === true || (!isCatalogTestEnv() && !process.env.NODE_TEST_CONTEXT)) {
    rawRoots = resolveProductionMediaAllowedRoots(options);
  } else {
    rawRoots = [os.homedir(), os.tmpdir()];
  }
  const realRoots = [];
  for (const r of rawRoots) {
    if (!r) continue;
    try {
      const rp = fs.realpathSync(String(r));
      if (!realRoots.includes(rp)) realRoots.push(rp);
    } catch {}
  }
  return realRoots;
}

function isAllowedBrainArtifactPath(absPath, realRoots = [], options = {}) {
  const norm = path.resolve(String(absPath || ''));
  const homeBase = String(options.homeDir || os.homedir() || '').trim();
  let homeReal = '';
  if (homeBase) {
    try { homeReal = fs.realpathSync(homeBase); } catch { homeReal = path.resolve(homeBase); }
  }
  const homeBrainRoot = homeReal ? path.join(homeReal, '.gemini', 'antigravity', 'brain') : '';
  const candidates = Array.isArray(realRoots) && realRoots.length ? realRoots : (homeReal ? [homeReal] : []);
  for (const r of candidates) {
    if (!r) continue;
    let realRoot = '';
    try { realRoot = fs.realpathSync(String(r)); } catch { realRoot = path.resolve(String(r)); }
    if (homeBrainRoot && realRoot === homeBrainRoot && (norm === homeBrainRoot || norm.startsWith(homeBrainRoot + path.sep))) {
      const rel = norm.slice(homeBrainRoot.length);
      return !SENSITIVE_MEDIA_DIR_RE.test(rel) && !isSensitiveHostPath(path.join(homeReal, rel), options);
    }
    if (isSensitiveHostPath(realRoot, options)) continue;
    const brainRoot = path.join(realRoot, '.gemini', 'antigravity', 'brain');
    if (norm === brainRoot || norm.startsWith(brainRoot + path.sep)) {
      const rel = norm.slice(brainRoot.length);
      return !SENSITIVE_MEDIA_DIR_RE.test(rel) && !isSensitiveHostPath(path.join(realRoot, rel), options);
    }
  }
  return false;
}
const SAFE_MEDIA_MIME_BY_EXT = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.bmp': 'image/bmp',
  '.ico': 'image/x-icon',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.log': 'text/plain; charset=utf-8',
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.ogv': 'video/ogg',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.flac': 'audio/flac'
};
const FORCE_DOWNLOAD_EXTS = new Set(['.html', '.htm', '.svg', '.xhtml', '.xml', '.js', '.mjs', '.cjs', '.pdf']);

function normalizeLocalFileUriToPath(rawPath) {
  let s = String(rawPath || '').trim();
  if (!s) return '';
  if (/^file:\/\//i.test(s)) {
    try {
      const { fileURLToPath } = require('url');
      s = fileURLToPath(s);
    } catch {
      try {
        s = decodeURIComponent(s.replace(/^file:\/\//i, ''));
      } catch {
        s = s.replace(/^file:\/\//i, '');
      }
    }
  }
  return s.includes('\u0000') ? '' : s;
}

function resolveSafeLocalMediaPath(rawPath, options = {}) {
  const candidate = normalizeLocalFileUriToPath(rawPath);
  if (!candidate || !path.isAbsolute(candidate)) {
    return { ok: false, status: 400, error: '无效的本地文件路径' };
  }
  let realPath = '';
  try {
    realPath = fs.realpathSync(candidate);
  } catch {
    return { ok: false, status: 404, error: '文件不存在或无法读取' };
  }

  const realRoots = resolveMediaAllowedRoots(options);
  const inAllowedRoot = realRoots.some((root) => realPath === root || realPath.startsWith(root + path.sep));
  if (!inAllowedRoot) {
    return { ok: false, status: 403, error: '禁止访问受限目录之外的文件' };
  }
  if (SENSITIVE_MEDIA_DIR_RE.test(realPath) || (isSensitiveHostPath(realPath, options) && !isAllowedBrainArtifactPath(realPath, realRoots, options))) {
    return { ok: false, status: 403, error: '禁止访问敏感密钥或凭证目录' };
  }
  const baseName = path.basename(realPath);
  if (SENSITIVE_MEDIA_FILE_RE.test(baseName)) {
    return { ok: false, status: 403, error: '禁止访问敏感环境或私钥文件' };
  }

  let stat;
  try {
    stat = fs.statSync(realPath);
  } catch {
    return { ok: false, status: 404, error: '文件不存在' };
  }
  if (!stat.isFile()) {
    return { ok: false, status: 400, error: '目标不是常规文件' };
  }

  const ext = path.extname(baseName).toLowerCase();
  const forceAttachment = FORCE_DOWNLOAD_EXTS.has(ext) || !SAFE_MEDIA_MIME_BY_EXT[ext];
  const contentType = SAFE_MEDIA_MIME_BY_EXT[ext] || 'application/octet-stream';
  const isStreamMedia = /^(?:video|audio)\//i.test(contentType);
  const maxBytes = Number.isFinite(options.maxBytes)
    ? options.maxBytes
    : (isStreamMedia ? LOCAL_MEDIA_STREAM_MAX_BYTES : LOCAL_MEDIA_MAX_BYTES);
  if (stat.size > maxBytes) {
    return { ok: false, status: 413, error: `文件体积超过限制 (${Math.round(maxBytes / (1024 * 1024))}MB)` };
  }

  return {
    ok: true,
    realPath,
    baseName,
    size: stat.size,
    ext,
    contentType,
    forceAttachment
  };
}

const TREE_HIDDEN_NOISE_DIRS = new Set(['.git', 'node_modules', '.next', '.nuxt', 'dist', 'build', '.cache', '__pycache__', '.venv']);

function listSafeProjectTree(rawDir, options = {}) {
  const showAll = Boolean(options.showAll);
  const realRoots = resolveMediaAllowedRoots(options);
  const scoped = options.scoped === true || Array.isArray(options.projectRoots);
  const trimmedRawDir = normalizeLocalFileUriToPath(rawDir || '');
  const rawWsRoot = String(options.workspaceRoot || '').trim();
  if (!realRoots.length) {
    if (scoped && !trimmedRawDir && !rawWsRoot) {
      return {
        ok: true,
        emptyProject: true,
        workspaceRoots: [],
        activeRoot: '',
        dir: '',
        parentDir: '',
        entries: [],
        truncated: false
      };
    }
    return { ok: false, status: 403, error: '当前暂无已注册项目工作区，已禁止默认浏览系统主目录' };
  }

  const projectRoots = [];
  if (Array.isArray(options.projectRoots)) {
    for (const pr of options.projectRoots) {
      const cleanPr = normalizeLocalFileUriToPath(pr);
      if (!cleanPr || !path.isAbsolute(cleanPr)) continue;
      try {
        const realPr = fs.realpathSync(cleanPr);
        if (!realRoots.some((root) => realPr === root || realPr.startsWith(root + path.sep))) continue;
        if (SENSITIVE_MEDIA_DIR_RE.test(realPr) || isSensitiveHostPath(realPr, options)) continue;
        if (fs.statSync(realPr).isDirectory() && !projectRoots.includes(realPr)) {
          projectRoots.push(realPr);
        }
      } catch {}
    }
  }

  if (scoped && !projectRoots.length) {
    if (trimmedRawDir || rawWsRoot) {
      return { ok: false, status: 403, error: '当前对话未绑定项目工作区目录，已拦截跨项目目录访问' };
    }
    return {
      ok: true,
      emptyProject: true,
      workspaceRoots: [],
      activeRoot: '',
      dir: '',
      parentDir: '',
      entries: [],
      truncated: false
    };
  }

  let explicitWorkspaceRoot = '';
  if (rawWsRoot) {
    const cleanWs = normalizeLocalFileUriToPath(rawWsRoot);
    if (!cleanWs || !path.isAbsolute(cleanWs)) {
      return { ok: false, status: 400, error: '无效的工作区根目录路径' };
    }
    let realWs = '';
    let wsStat = null;
    try {
      realWs = fs.realpathSync(cleanWs);
      wsStat = fs.statSync(realWs);
    } catch {
      return { ok: false, status: 404, error: '指定的工作区根目录不存在或无法访问' };
    }
    if (!wsStat.isDirectory()) {
      return { ok: false, status: 400, error: '指定的工作区根不是目录' };
    }
    if (SENSITIVE_MEDIA_DIR_RE.test(realWs) || isSensitiveHostPath(realWs, options)) {
      return { ok: false, status: 403, error: '禁止访问敏感密钥或凭证目录' };
    }
    const wsInRealRoots = realRoots.some((r) => realWs === r || realWs.startsWith(r + path.sep));
    const wsAllowed = wsInRealRoots && (scoped ? projectRoots.some((r) => realWs === r) : true);
    if (!wsAllowed) {
      return { ok: false, status: 403, error: '指定的工作区根目录不属于当前会话所属项目' };
    }
    explicitWorkspaceRoot = realWs;
  }

  // 严禁在 rawDir 为空时回退至全局 realRoots[0]（防止跨项目串台到排第一的其他仓库）
  const candidate = trimmedRawDir || explicitWorkspaceRoot || (scoped ? (projectRoots[0] || '') : '');
  if (!candidate) {
    return { ok: false, status: 400, error: '未指定要浏览的项目工作区目录' };
  }
  if (!path.isAbsolute(candidate)) {
    return { ok: false, status: 400, error: '无效的目录路径' };
  }
  let realDir = '';
  try {
    realDir = fs.realpathSync(candidate);
  } catch {
    return { ok: false, status: 404, error: '目录不存在或无法访问' };
  }
  const inAllowedRoot = realRoots.some((root) => realDir === root || realDir.startsWith(root + path.sep));
  if (!inAllowedRoot) {
    return { ok: false, status: 403, error: '禁止浏览受限目录之外的路径' };
  }
  if (scoped) {
    const inProjectRoot = projectRoots.some((root) => realDir === root || realDir.startsWith(root + path.sep));
    if (!inProjectRoot) {
      return { ok: false, status: 403, error: '禁止跨项目浏览非当前会话所属的工作区目录' };
    }
  }
  if (explicitWorkspaceRoot && !(realDir === explicitWorkspaceRoot || realDir.startsWith(explicitWorkspaceRoot + path.sep))) {
    return { ok: false, status: 403, error: '目标目录超出当前所选工作区根目录边界，禁止静默跨工作区访问' };
  }
  if (SENSITIVE_MEDIA_DIR_RE.test(realDir) || isSensitiveHostPath(realDir, options)) {
    return { ok: false, status: 403, error: '禁止浏览敏感密钥或凭证目录' };
  }
  let stat;
  try {
    stat = fs.statSync(realDir);
  } catch {
    return { ok: false, status: 404, error: '目录不存在' };
  }
  if (!stat.isDirectory()) {
    return { ok: false, status: 400, error: '目标不是目录' };
  }

  // 确定当前所选工作区根目录边界，严格锁死「↑ 上级」与目录内符号链接不得越出所选工作区根
  let activeRoot = '';
  if (explicitWorkspaceRoot) {
    activeRoot = explicitWorkspaceRoot;
  } else {
    const rootPool = scoped ? projectRoots : realRoots;
    for (const root of rootPool) {
      if (realDir === root || realDir.startsWith(root + path.sep)) {
        if (root.length > activeRoot.length) activeRoot = root;
      }
    }
  }

  let dirents = [];
  try {
    dirents = fs.readdirSync(realDir, { withFileTypes: true });
  } catch (err) {
    return { ok: false, status: 403, error: err?.message || '读取目录失败' };
  }

  const entries = [];
  const boundaryPool = scoped ? projectRoots : realRoots;
  for (const d of dirents) {
    const name = String(d.name || '');
    if (!name) continue;
    const fullPath = path.join(realDir, name);
    let realTarget = fullPath;
    let targetStat = null;
    try {
      realTarget = fs.realpathSync(fullPath);
      targetStat = fs.statSync(realTarget);
    } catch {
      continue;
    }
    const targetInAllowedRoot = realRoots.some((root) => realTarget === root || realTarget.startsWith(root + path.sep))
      && boundaryPool.some((root) => realTarget === root || realTarget.startsWith(root + path.sep))
      && (!activeRoot || realTarget === activeRoot || realTarget.startsWith(activeRoot + path.sep));
    if (!targetInAllowedRoot) continue;
    if (SENSITIVE_MEDIA_DIR_RE.test(realTarget) || isSensitiveHostPath(realTarget, options)) continue;
    const isDir = targetStat.isDirectory();
    if (isDir) {
      if (!showAll && TREE_HIDDEN_NOISE_DIRS.has(name)) continue;
    } else {
      if (SENSITIVE_MEDIA_FILE_RE.test(name) || SENSITIVE_MEDIA_FILE_RE.test(path.basename(realTarget))) continue;
    }
    entries.push({
      name,
      path: fullPath,
      isDir,
      size: isDir ? 0 : (targetStat.size || 0),
      ext: isDir ? '' : path.extname(name).toLowerCase()
    });
  }
  entries.sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name) : (a.isDir ? -1 : 1)));
  const parentCandidate = path.dirname(realDir);
  const canGoUp = parentCandidate !== realDir && (
    activeRoot
      ? (parentCandidate === activeRoot || parentCandidate.startsWith(activeRoot + path.sep))
      : realRoots.some((root) => parentCandidate === root || parentCandidate.startsWith(root + path.sep))
  );
  return {
    ok: true,
    dir: realDir,
    activeRoot,
    ...(scoped ? { workspaceRoots: projectRoots } : {}),
    parentDir: canGoUp ? parentCandidate : '',
    entries: entries.slice(0, 200),
    truncated: entries.length > 200
  };
}

function readSafeTextFilePreview(rawPath, options = {}) {
  const maxTextBytes = Number.isFinite(options.maxTextBytes) ? options.maxTextBytes : (512 * 1024);
  const checked = resolveSafeLocalMediaPath(rawPath, options);
  if (!checked.ok) return checked;
  const isSvgFile = checked.ext === '.svg';
  const isHtmlFile = checked.ext === '.html' || checked.ext === '.htm';
  const isMdFile = checked.ext === '.md' || checked.ext === '.markdown';
  if (/^image\//i.test(checked.contentType) && !isSvgFile) {
    return {
      ok: true,
      isImage: true,
      isVideo: false,
      isAudio: false,
      isBinary: false,
      isMarkdown: false,
      isHtml: false,
      isSvg: false,
      name: checked.baseName,
      path: checked.realPath,
      ext: checked.ext,
      size: checked.size
    };
  }
  const isVideoFile = /^video\//i.test(checked.contentType);
  const isAudioFile = /^audio\//i.test(checked.contentType);
  if (isVideoFile || isAudioFile) {
    return {
      ok: true,
      isImage: false,
      isVideo: isVideoFile,
      isAudio: isAudioFile,
      isBinary: false,
      isMarkdown: false,
      isHtml: false,
      isSvg: false,
      contentType: checked.contentType,
      name: checked.baseName,
      path: checked.realPath,
      ext: checked.ext,
      size: checked.size
    };
  }
  if (checked.size > maxTextBytes) {
    return {
      ok: true,
      isImage: false,
      isVideo: false,
      isAudio: false,
      isBinary: false,
      isTooLargeForText: true,
      isMarkdown: isMdFile,
      isHtml: isHtmlFile,
      isSvg: isSvgFile,
      name: checked.baseName,
      path: checked.realPath,
      ext: checked.ext,
      size: checked.size,
      error: `文件较大 (${Math.round(checked.size / 1024)} KB)，超过文本预览上限 (${Math.round(maxTextBytes / 1024)} KB)`
    };
  }
  let buf;
  try {
    buf = fs.readFileSync(checked.realPath);
  } catch (err) {
    return { ok: false, status: 500, error: err?.message || '读取文件失败' };
  }
  const sampleLen = Math.min(buf.length, 4096);
  let hasNul = false;
  for (let i = 0; i < sampleLen; i++) {
    if (buf[i] === 0) { hasNul = true; break; }
  }
  if (hasNul) {
    return {
      ok: true,
      isImage: false,
      isVideo: false,
      isAudio: false,
      isBinary: true,
      isMarkdown: false,
      isHtml: false,
      isSvg: false,
      name: checked.baseName,
      path: checked.realPath,
      ext: checked.ext,
      size: checked.size
    };
  }
  const content = buf.toString('utf8');
  return {
    ok: true,
    isImage: false,
    isVideo: false,
    isAudio: false,
    isBinary: false,
    isMarkdown: isMdFile,
    isHtml: isHtmlFile,
    isSvg: isSvgFile,
    ...(isMdFile ? { renderedHtml: renderSafeMarkdownToHtml(content, 0, { baseDir: path.dirname(checked.realPath) }) } : {}),
    name: checked.baseName,
    path: checked.realPath,
    ext: checked.ext,
    size: checked.size,
    lineCount: content ? content.split(/\r?\n/).length : 0,
    content
  };
}

const BUILTIN_SLASH_COMMANDS = Object.freeze([
  { id: 'cmd-btw', label: '/btw', insertText: '/btw ', description: '旁路提问（不打断主对话）', category: 'command' },
  { id: 'cmd-compact', label: '/compact', insertText: '/compact ', description: '压缩当前对话上下文', category: 'command' },
  { id: 'cmd-plan', label: '/plan', insertText: '/plan ', description: '进入分步规划后再执行', category: 'command' },
  { id: 'cmd-goal', label: '/goal', insertText: '/goal ', description: '深度持续执行直至目标完成', category: 'command' },
  { id: 'cmd-schedule', label: '/schedule', insertText: '/schedule ', description: '设置定时或周期后台任务', category: 'command' },
  { id: 'cmd-browser', label: '/browser', insertText: '/browser ', description: '调用内置浏览器操作网页', category: 'command' },
  { id: 'cmd-grill-me', label: '/grill-me', insertText: '/grill-me ', description: '交互式追问对齐方案细节', category: 'command' },
  { id: 'cmd-teamwork', label: '/teamwork', insertText: '/teamwork ', description: '多代理协同拆解并行任务', category: 'command' },
  { id: 'cmd-learn', label: '/learn', insertText: '/learn ', description: '沉淀偏好与规则到长期记忆', category: 'command' },
  { id: 'cmd-boost', label: '/boost', insertText: '/boost ', description: '深度思考与多视角严格验证', category: 'command' }
]);

const COMPOSER_RULE_BASENAMES = new Set(['agents.md', 'claude.md', '.cursorrules', 'gemini.md']);
const slashSkillsCache = { key: '', at: 0, items: [] };
const workspaceFilesCache = { key: '', at: 0, items: [] };

function parseMarkdownFrontmatterMeta(filePath, fallbackName) {
  let name = String(fallbackName || '').trim();
  let description = '';
  try {
    const fd = fs.openSync(filePath, 'r');
    try {
      const buf = Buffer.alloc(4096);
      const n = fs.readSync(fd, buf, 0, 4096, 0);
      const text = buf.toString('utf8', 0, n);
      const fmMatch = text.match(/^---\r?\n([\s\S]{1,2048}?)\r?\n---/);
      if (fmMatch) {
        const lines = fmMatch[1].split(/\r?\n/);
        for (const line of lines) {
          const m = line.match(/^([a-zA-Z0-9_-]+)\s*:\s*(.+)$/);
          if (!m) continue;
          const k = m[1].toLowerCase();
          const v = m[2].trim().replace(/^['"]|['"]$/g, '');
          if (k === 'name' && v) name = v;
          else if (k === 'description' && v) description = v;
        }
      }
      if (!description) {
        const bodyLine = text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, '').split(/\r?\n/).find((l) => l.trim() && !l.trim().startsWith('#'));
        if (bodyLine) description = bodyLine.trim().slice(0, 72);
      }
    } finally {
      try { fs.closeSync(fd); } catch {}
    }
  } catch {}
  return { name, description: description.slice(0, 96) };
}

function collectSlashSkillItems(scopedRoots = [], options = {}) {
  const homeDir = String(options.homeDir || os.homedir() || '').trim();
  const rootList = Array.isArray(scopedRoots) ? scopedRoots.filter(Boolean) : [];
  const cacheKey = `${homeDir}\n${rootList.join('|')}`;
  const now = Date.now();
  if (slashSkillsCache.key === cacheKey && now - slashSkillsCache.at < 15000) {
    return slashSkillsCache.items;
  }
  const collected = [];
  const seenLabels = new Set();
  const pushEntry = (rawName, desc, category, source) => {
    const cleanName = String(rawName || '').trim().replace(/^\/+/, '').replace(/\s+/g, '-');
    if (!cleanName || cleanName.length > 64) return;
    const label = `/${cleanName}`;
    const lower = label.toLowerCase();
    if (seenLabels.has(lower)) return;
    seenLabels.add(lower);
    collected.push({
      id: `${category}-${cleanName}`,
      label,
      insertText: `${label} `,
      description: String(desc || '').trim() || (category === 'workflow' ? '工作流指令' : '技能指令'),
      category,
      detail: source || ''
    });
  };

  const isSensitiveResolvedPath = (resolvedPath, rawName = '') => {
    if (!resolvedPath) return true;
    const base = path.basename(resolvedPath);
    if (SENSITIVE_MEDIA_DIR_RE.test(resolvedPath)) return true;
    if (SENSITIVE_MEDIA_FILE_RE.test(base) || (rawName && SENSITIVE_MEDIA_FILE_RE.test(rawName))) return true;
    if (isSensitiveHostPath(resolvedPath, options)) return true;
    return false;
  };

  const scanSkillsDir = (skillsDir, allowedBase, sourceLabel) => {
    if (!skillsDir || !fs.existsSync(skillsDir)) return;
    let realDir = '';
    try {
      realDir = fs.realpathSync(skillsDir);
      if (allowedBase && !(realDir === allowedBase || realDir.startsWith(allowedBase + path.sep))) return;
      if (isSensitiveResolvedPath(realDir)) return;
      const entries = fs.readdirSync(realDir, { withFileTypes: true });
      for (const ent of entries) {
        if (collected.length >= 60) break;
        if (!ent || ent.name.startsWith('.')) continue;
        if (SENSITIVE_MEDIA_DIR_RE.test(ent.name)) continue;
        const skillSub = path.join(realDir, ent.name);
        let realSub = '';
        try {
          realSub = fs.realpathSync(skillSub);
          if (!(realSub === realDir || realSub.startsWith(realDir + path.sep))) continue;
          if (isSensitiveResolvedPath(realSub, ent.name)) continue;
          if (!fs.statSync(realSub).isDirectory()) continue;
        } catch { continue; }
        const skillMd = path.join(realSub, 'SKILL.md');
        try {
          const realMd = fs.realpathSync(skillMd);
          if (!(realMd === realSub || realMd.startsWith(realSub + path.sep))) continue;
          if (isSensitiveResolvedPath(realMd, 'SKILL.md')) continue;
          if (!fs.statSync(realMd).isFile()) continue;
          const meta = parseMarkdownFrontmatterMeta(realMd, ent.name);
          pushEntry(meta.name, meta.description, 'skill', sourceLabel);
        } catch {}
      }
    } catch {}
  };

  const scanWorkflowsDir = (wfDir, allowedBase, sourceLabel) => {
    if (!wfDir || !fs.existsSync(wfDir)) return;
    try {
      const realDir = fs.realpathSync(wfDir);
      if (allowedBase && !(realDir === allowedBase || realDir.startsWith(allowedBase + path.sep))) return;
      if (isSensitiveResolvedPath(realDir)) return;
      const entries = fs.readdirSync(realDir, { withFileTypes: true });
      for (const ent of entries) {
        if (collected.length >= 60) break;
        if (!ent || ent.name.startsWith('.') || !ent.name.endsWith('.md')) continue;
        if (SENSITIVE_MEDIA_FILE_RE.test(ent.name)) continue;
        const wfPath = path.join(realDir, ent.name);
        try {
          const realWf = fs.realpathSync(wfPath);
          if (!(realWf === realDir || realWf.startsWith(realDir + path.sep))) continue;
          if (isSensitiveResolvedPath(realWf, ent.name)) continue;
          if (!fs.statSync(realWf).isFile()) continue;
          const base = ent.name.replace(/\.md$/i, '');
          const meta = parseMarkdownFrontmatterMeta(realWf, base);
          pushEntry(base, meta.description, 'workflow', sourceLabel);
        } catch {}
      }
    } catch {}
  };

  for (const r of rootList) {
    let realRoot = '';
    try { realRoot = fs.realpathSync(r); } catch { continue; }
    if (SENSITIVE_MEDIA_DIR_RE.test(realRoot) || isSensitiveHostPath(realRoot, options)) continue;
    scanSkillsDir(path.join(realRoot, '.agents', 'skills'), realRoot, '项目技能');
    scanSkillsDir(path.join(realRoot, '.agent', 'skills'), realRoot, '项目技能');
    scanWorkflowsDir(path.join(realRoot, '.agents', 'workflows'), realRoot, '工作流');
    scanWorkflowsDir(path.join(realRoot, '.agent', 'workflows'), realRoot, '工作流');
  }
  if (homeDir) {
    let realHome = '';
    try { realHome = fs.realpathSync(homeDir); } catch {}
    if (realHome) {
      scanSkillsDir(path.join(realHome, '.agents', 'skills'), realHome, '全局技能');
      scanWorkflowsDir(path.join(realHome, '.agents', 'workflows'), realHome, '全局工作流');
    }
  }
  slashSkillsCache.key = cacheKey;
  slashSkillsCache.at = now;
  slashSkillsCache.items = collected;
  return collected;
}

function collectScopedWorkspaceFiles(scopedRoots = [], options = {}) {
  const rootList = Array.isArray(scopedRoots) ? scopedRoots.filter(Boolean) : [];
  if (!rootList.length) return [];
  const cacheKey = rootList.join('|');
  const now = Date.now();
  if (workspaceFilesCache.key === cacheKey && now - workspaceFilesCache.at < 10000) {
    return workspaceFilesCache.items;
  }
  const results = [];
  const MAX_FILES = 250;
  const MAX_DEPTH = 4;
  const multiRoot = rootList.length > 1;
  for (const rootDir of rootList) {
    if (results.length >= MAX_FILES) break;
    let realRoot = '';
    try {
      realRoot = fs.realpathSync(rootDir);
      if (!fs.statSync(realRoot).isDirectory()) continue;
      if (SENSITIVE_MEDIA_DIR_RE.test(realRoot) || isSensitiveHostPath(realRoot, options)) continue;
    } catch { continue; }
    const rootPrefix = multiRoot ? `${path.basename(realRoot)}/` : '';
    const walk = (dirPath, relDir, depth) => {
      if (results.length >= MAX_FILES || depth > MAX_DEPTH) return;
      let entries = [];
      try {
        entries = fs.readdirSync(dirPath, { withFileTypes: true });
      } catch { return; }
      entries.sort((a, b) => a.name.localeCompare(b.name));
      for (const ent of entries) {
        if (results.length >= MAX_FILES) break;
        if (!ent || !ent.name || ent.name === '.' || ent.name === '..') continue;
        if (TREE_HIDDEN_NOISE_DIRS.has(ent.name)) continue;
        if (ent.name.startsWith('.') && ent.name !== '.agents' && ent.name !== '.agent' && ent.name !== '.cursorrules') continue;
        const fullPath = path.join(dirPath, ent.name);
        let realItem = '';
        let st = null;
        try {
          realItem = fs.realpathSync(fullPath);
          if (!(realItem === realRoot || realItem.startsWith(realRoot + path.sep))) continue;
          if (SENSITIVE_MEDIA_DIR_RE.test(realItem) || SENSITIVE_MEDIA_FILE_RE.test(ent.name) || SENSITIVE_MEDIA_FILE_RE.test(path.basename(realItem)) || isSensitiveHostPath(realItem, options)) continue;
          st = fs.statSync(realItem);
        } catch { continue; }
        const relPath = relDir ? `${relDir}/${ent.name}` : ent.name;
        if (st.isDirectory()) {
          walk(realItem, relPath, depth + 1);
        } else if (st.isFile()) {
          const lowerRel = relPath.toLowerCase();
          const lowerName = ent.name.toLowerCase();
          const isRule = COMPOSER_RULE_BASENAMES.has(lowerName)
            || /(?:^|\/)\.(?:agents|agent)\/rules\//i.test(lowerRel);
          results.push({
            relPath: rootPrefix + relPath,
            name: ent.name,
            isRule,
            rootName: path.basename(realRoot)
          });
        }
      }
    };
    walk(realRoot, '', 0);
  }
  workspaceFilesCache.key = cacheKey;
  workspaceFilesCache.at = now;
  workspaceFilesCache.items = results;
  return results;
}

function rankComposerQueryMatch(queryLower, primaryText, secondaryText = '') {
  if (!queryLower) return 1;
  const p = String(primaryText || '').toLowerCase();
  const s = String(secondaryText || '').toLowerCase();
  if (p === queryLower) return 100;
  if (p.startsWith(queryLower)) return 80;
  if (p.includes(queryLower)) return 50;
  if (s.includes(queryLower)) return 25;
  return 0;
}

function buildComposerCompletions(params = {}, options = {}) {
  const mode = String(params.mode || '').trim().toLowerCase() === 'mention' ? 'mention' : 'slash';
  const rawQ = String(params.q || '').trim().slice(0, 120);
  const qLower = rawQ.toLowerCase();
  const categoryRaw = String(params.category || 'all').trim().toLowerCase();
  const category = (categoryRaw === 'file' || categoryRaw === 'conversation' || categoryRaw === 'rule') ? categoryRaw : 'all';

  if (mode === 'slash') {
    const candidates = [];
    const seen = new Set();
    const addCandidate = (item) => {
      if (!item || !item.label) return;
      const key = String(item.label).toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      candidates.push(item);
    };
    BUILTIN_SLASH_COMMANDS.forEach(addCandidate);
    collectSlashSkillItems(options.scopedRoots || [], options).forEach(addCandidate);
    const quickList = Array.isArray(options.quickPrompts) ? options.quickPrompts : [];
    for (const qp of quickList) {
      const txt = String(qp?.text || '').trim();
      if (!txt.startsWith('/')) continue;
      const cmdTok = txt.split(/\s+/)[0];
      addCandidate({
        id: `qp-${cmdTok.slice(1)}`,
        label: cmdTok,
        insertText: txt.endsWith(' ') ? txt : `${txt} `,
        description: String(qp?.label || cmdTok).trim(),
        category: 'command',
        detail: '快捷口令'
      });
    }
    const ranked = [];
    for (const it of candidates) {
      const score = rankComposerQueryMatch(qLower, it.label.replace(/^\//, ''), `${it.description || ''} ${it.detail || ''}`);
      if (score <= 0) continue;
      ranked.push({ score, item: it });
    }
    ranked.sort((a, b) => (b.score - a.score) || a.item.label.localeCompare(b.item.label));
    return {
      ok: true,
      mode: 'slash',
      q: rawQ,
      items: ranked.slice(0, 30).map((r) => r.item)
    };
  }

  const candidates = [];
  const wantFiles = category === 'all' || category === 'file';
  const wantRules = category === 'all' || category === 'rule';
  const wantConvs = category === 'all' || category === 'conversation';

  if (wantFiles || wantRules) {
    const files = collectScopedWorkspaceFiles(options.scopedRoots || [], options);
    for (const f of files) {
      if (f.isRule && !wantRules) continue;
      if (!f.isRule && !wantFiles) continue;
      const cat = f.isRule ? 'rule' : 'file';
      const item = {
        id: `${cat}:${f.relPath}`,
        category: cat,
        label: f.name,
        description: f.relPath,
        insertText: `@${f.relPath} `,
        detail: f.isRule ? '规则/说明' : (f.rootName || '文件')
      };
      const score = rankComposerQueryMatch(qLower, f.name, f.relPath) + (f.isRule ? 5 : 0);
      if (score > 0) candidates.push({ score, item });
    }
  }

  if (wantConvs) {
    const convs = Array.isArray(options.conversations) ? options.conversations : [];
    for (const c of convs.slice(0, 50)) {
      if (!c || !c.id || c.archived || c.isSubagent || c.isSideQuestion) continue;
      const title = String(c.title || c.id.slice(0, 8)).trim();
      const proj = String(c.projectName || '').trim();
      const item = {
        id: `conv:${c.id}`,
        category: 'conversation',
        label: title,
        description: proj ? `${proj} · 历史对话` : '历史对话',
        insertText: `@${title} `,
        conversationId: c.id,
        detail: proj || '对话'
      };
      const score = rankComposerQueryMatch(qLower, title, proj);
      if (score > 0) candidates.push({ score, item });
    }
  }

  candidates.sort((a, b) => (b.score - a.score) || a.item.label.localeCompare(b.item.label));
  return {
    ok: true,
    mode: 'mention',
    category,
    q: rawQ,
    items: candidates.slice(0, 40).map((r) => r.item)
  };
}

const SAFE_INLINE_IMAGE_MIME_RE = /^image\/(?:png|jpeg|jpg|webp|gif)$/i;
const MAX_INLINE_IMAGE_DATA_URL_CHARS = 512 * 1024;

function buildSafeInlineImageDataUrl(rawData, rawMimeType = 'image/png') {
  const s = String(rawData || '').trim();
  if (!s) return '';
  if (/^data:/i.test(s)) {
    const m = s.match(/^data:([^;,\s]+);base64,([A-Za-z0-9+/=\s]+)$/i);
    if (!m) return '';
    const mime = m[1].toLowerCase();
    if (!SAFE_INLINE_IMAGE_MIME_RE.test(mime)) return '';
    const b64 = m[2].replace(/\s+/g, '');
    if (!b64 || b64.length > MAX_INLINE_IMAGE_DATA_URL_CHARS) return '';
    return `data:${mime};base64,${b64}`;
  }
  const mime = String(rawMimeType || 'image/png').trim().toLowerCase();
  if (!SAFE_INLINE_IMAGE_MIME_RE.test(mime)) return '';
  const b64 = s.replace(/\s+/g, '');
  if (!b64 || b64.length > MAX_INLINE_IMAGE_DATA_URL_CHARS || !/^[A-Za-z0-9+/=]+$/.test(b64)) return '';
  return `data:${mime};base64,${b64}`;
}

function extractTrajectoryUserAttachments(ui) {
  if (!ui || typeof ui !== 'object') return [];
  const attachments = [];
  const seen = new Set();
  const pushAtt = (att) => {
    const inlineSig = att.inlineUrl ? crypto.createHash('sha1').update(att.inlineUrl).digest('hex') : '';
    const key = `${att.kind}|${att.path || att.uri || inlineSig || att.name}`;
    if (seen.has(key)) return;
    seen.add(key);
    attachments.push(att);
  };
  if (Array.isArray(ui.media)) {
    for (const m of ui.media) {
      if (!m || typeof m !== 'object') continue;
      const rawUri = String(m.uri || m.fileUri || m.path || m.absoluteUri || '').trim();
      const localPath = normalizeLocalFileUriToPath(rawUri);
      const mimeType = String(m.mimeType || m.mime_type || 'image/png').trim();
      const rawInline = m.inlineData || m.inline_data || m.thumbnail || m.base64Data || m.base64_data || '';
      const inlineUrl = buildSafeInlineImageDataUrl(rawInline, mimeType);
      const isImg = Boolean(inlineUrl) || /^image\//i.test(mimeType) || /\.(?:png|jpe?g|webp|gif|bmp)$/i.test(localPath);
      const name = String(m.displayName || m.name || (localPath ? path.basename(localPath) : (isImg ? 'image.png' : 'attachment'))).trim();
      if (!localPath && !rawUri && !inlineUrl) continue;
      pushAtt({
        kind: isImg ? 'image' : 'file',
        name,
        mimeType,
        path: localPath,
        uri: rawUri,
        ...(inlineUrl ? { inlineUrl } : {})
      });
    }
  }
  if (Array.isArray(ui.images)) {
    for (const img of ui.images) {
      if (!img || typeof img !== 'object') continue;
      const rawUri = String(img.uri || img.fileUri || img.path || img.absoluteUri || '').trim();
      const localPath = normalizeLocalFileUriToPath(rawUri);
      const mimeType = String(img.mimeType || img.mime_type || 'image/png').trim();
      const rawInline = img.base64Data || img.base64_data || img.inlineData || img.inline_data || img.thumbnail || img.data || '';
      const inlineUrl = buildSafeInlineImageDataUrl(rawInline, mimeType);
      if (!localPath && !rawUri && !inlineUrl) continue;
      const name = String(img.displayName || img.name || (localPath ? path.basename(localPath) : 'image.png')).trim();
      pushAtt({
        kind: 'image',
        name,
        mimeType,
        path: localPath,
        uri: rawUri,
        ...(inlineUrl ? { inlineUrl } : {})
      });
    }
  }
  if (Array.isArray(ui.items)) {
    for (const it of ui.items) {
      const fileUri = String(it?.item?.file?.absoluteUri || '').trim();
      if (!fileUri) continue;
      const localPath = normalizeLocalFileUriToPath(fileUri);
      const name = localPath ? path.basename(localPath) : safeDecodeURIComponent(fileUri.split('/').pop() || fileUri);
      const isImg = /\.(?:png|jpe?g|webp|gif|bmp)$/i.test(name);
      pushAtt({
        kind: isImg ? 'image' : 'file',
        name,
        mimeType: isImg ? (SAFE_MEDIA_MIME_BY_EXT[path.extname(name).toLowerCase()] || 'image/png') : 'application/octet-stream',
        path: localPath,
        uri: fileUri
      });
    }
  }
  return attachments;
}

function stripDisplayMediaSuffixFromQueuedText(rawText, hasMedia = true) {
  const s = String(rawText || '');
  if (!hasMedia) return s;
  const trimmed = s.replace(/\r\n?/g, '\n').trim();
  if (/^(?:\[图片附件\]|\[图片\s*×\d+\])$/.test(trimmed)) return '';
  return s
    .replace(/\r\n?/g, '\n')
    .replace(/(?:\n+)?\[附带\s*\d+\s*张图片\]\s*$/g, '')
    .replace(/(?:\n+)?\[图片\s*×\d+\]\s*$/g, '')
    .trim();
}

function extractRawMediaEntriesFromUserInput(ui) {
  if (!ui || typeof ui !== 'object') return [];
  const entries = [];
  const seen = new Set();
  const pushRaw = (entry) => {
    const inlineHash = entry.inlineRaw
      ? crypto.createHash('sha256').update(entry.inlineRaw).digest('hex')
      : '';
    const identity = entry.localPath
      || entry.rawUri
      || (inlineHash ? `inline:${inlineHash}|${entry.name || ''}` : '')
      || (entry.hasThumbnailOnly ? `thumb:${entry.name || ''}` : (entry.name || ''));
    const key = `${entry.kind}|${identity}`;
    if (seen.has(key)) return;
    seen.add(key);
    entries.push({ ...entry, dedupKey: key });
  };
  const inspectMediaObj = (m, forceImage = false) => {
    if (!m || typeof m !== 'object') return;
    const rawUri = String(m.uri || m.fileUri || m.path || m.absoluteUri || '').trim();
    const localPath = normalizeLocalFileUriToPath(rawUri);
    const mimeType = String(m.mimeType || m.mime_type || 'image/png').trim() || 'image/png';
    const inlineRaw = String(m.inlineData || m.inline_data || m.base64Data || m.base64_data || m.data || '').trim();
    const hasThumbnailOnly = !inlineRaw && Boolean(String(m.thumbnail || '').trim());
    const isImage = forceImage || /^image\//i.test(mimeType) || /\.(?:png|jpe?g|webp|gif|bmp)$/i.test(localPath || String(m.displayName || m.name || ''));
    const name = String(m.displayName || m.name || (localPath ? path.basename(localPath) : (isImage ? 'image.png' : 'attachment'))).trim();
    if (!localPath && !rawUri && !inlineRaw && !hasThumbnailOnly) return;
    pushRaw({
      kind: isImage ? 'image' : 'file',
      name,
      mimeType,
      localPath,
      rawUri,
      inlineRaw,
      hasThumbnailOnly,
      isImage
    });
  };
  if (Array.isArray(ui.media)) {
    for (const m of ui.media) inspectMediaObj(m, false);
  }
  if (Array.isArray(ui.images)) {
    for (const img of ui.images) inspectMediaObj(img, true);
  }
  if (Array.isArray(ui.items)) {
    for (const it of ui.items) {
      const fileUri = String(it?.item?.file?.absoluteUri || '').trim();
      if (!fileUri) continue;
      const localPath = normalizeLocalFileUriToPath(fileUri);
      const name = localPath ? path.basename(localPath) : safeDecodeURIComponent(fileUri.split('/').pop() || fileUri);
      const ext = path.extname(name).toLowerCase();
      const isImage = /\.(?:png|jpe?g|webp|gif|bmp)$/i.test(name);
      const mimeType = SAFE_MEDIA_MIME_BY_EXT[ext] || (isImage ? 'image/png' : 'application/octet-stream');
      pushRaw({
        kind: isImage ? 'image' : 'file',
        name,
        mimeType,
        localPath,
        rawUri: fileUri,
        inlineRaw: '',
        hasThumbnailOnly: false,
        isImage
      });
    }
  }
  return entries;
}

function materializeQueuedAttachmentsForEdit(rawEntries, mediaOptions = {}) {
  const list = Array.isArray(rawEntries) ? rawEntries : [];
  if (!list.length) {
    return { ok: false, attachments: [], error: '未能获取排队消息的原始附件来源' };
  }
  const out = [];
  for (const item of list) {
    let resolvedBuf = null;
    let resolvedMime = String(item?.mimeType || 'image/png').split(';')[0].trim() || 'image/png';
    let resolvedName = String(item?.name || 'attachment').trim() || 'attachment';
    if (item?.localPath) {
      const checked = resolveSafeLocalMediaPath(item.localPath, mediaOptions);
      if (checked.ok) {
        try {
          resolvedBuf = fs.readFileSync(checked.realPath);
          resolvedName = checked.baseName || resolvedName;
          const cleanContentMime = String(checked.contentType || '').split(';')[0].trim();
          if (cleanContentMime && cleanContentMime !== 'application/octet-stream') {
            resolvedMime = cleanContentMime;
          }
        } catch {
          resolvedBuf = null;
        }
      }
    }
    if (!resolvedBuf && item?.inlineRaw) {
      const dataMatch = item.inlineRaw.match(/^data:([^;,\s]+);base64,([\s\S]+)$/i);
      const cleanB64 = (dataMatch ? dataMatch[2] : item.inlineRaw).replace(/\s+/g, '');
      if (cleanB64 && /^[A-Za-z0-9+/=]+$/.test(cleanB64)) {
        try {
          const decoded = Buffer.from(cleanB64, 'base64');
          const maxBytes = Number.isFinite(mediaOptions.maxBytes) ? mediaOptions.maxBytes : LOCAL_MEDIA_MAX_BYTES;
          if (decoded.length > 0 && decoded.length <= maxBytes) {
            resolvedBuf = decoded;
            if (dataMatch?.[1]) resolvedMime = dataMatch[1].toLowerCase();
          }
        } catch {}
      }
    }
    if (!resolvedBuf) {
      return {
        ok: false,
        attachments: [],
        error: item?.hasThumbnailOnly
          ? '排队媒体仅含缩略图且原始本地文件不可访问，已取消撤回以避免丢失原图'
          : '无法读取原始排队附件内容，已取消撤回以避免丢失附件'
      };
    }
    const isImage = Boolean(item?.isImage || /^image\//i.test(resolvedMime));
    const dataUrl = `data:${resolvedMime};base64,${resolvedBuf.toString('base64')}`;
    out.push({
      name: resolvedName,
      mimeType: resolvedMime,
      base64: dataUrl,
      size: resolvedBuf.length,
      isImage,
      previewUrl: isImage ? dataUrl : ''
    });
  }
  return { ok: true, attachments: out };
}

function formatTrajectoryUserInput(ui) {
  if (!ui || typeof ui !== 'object') return '';
  const pieces = [];
  if (Array.isArray(ui.items)) {
    for (const it of ui.items) {
      if (!it || typeof it !== 'object') continue;
      if (typeof it.text === 'string' && it.text) {
        pieces.push(it.text);
      } else if (it.item?.file?.absoluteUri) {
        const uri = String(it.item.file.absoluteUri);
        const base = safeDecodeURIComponent(uri.split('/').pop() || uri);
        pieces.push(`@${base}`);
      } else if (it.item?.directory?.absoluteUri) {
        const uri = String(it.item.directory.absoluteUri);
        const base = safeDecodeURIComponent(uri.replace(/\/+$/, '').split('/').pop() || uri);
        pieces.push(`@${base}`);
      } else if (it.item?.slashCommand?.info?.name) {
        pieces.push(`/${it.item.slashCommand.info.name}`);
      }
    }
  }
  let raw = pieces.join(' ').trim() || String(ui.userResponse || '').trim();
  const urMatch = raw.match(/<USER_REQUEST>\s*([\s\S]*?)\s*<\/USER_REQUEST>/i);
  if (urMatch) raw = urMatch[1];
  raw = raw
    .replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, '')
    .replace(/<\/?USER_REQUEST>/gi, '')
    .trim();
  if (!raw || /^(?:<SYSTEM_MESSAGE>|<CONTEXT_SUMMARY>)/i.test(raw)) {
    raw = '';
  }
  if (!raw && Array.isArray(ui.media) && ui.media.length > 0) {
    raw = '[图片附件]';
  } else if (raw && Array.isArray(ui.media) && ui.media.length > 0) {
    raw += `\n[附带 ${ui.media.length} 张图片]`;
  }
  return raw;
}

function isQueuedTrajectoryUserStep(step) {
  if (!step || typeof step !== 'object') return false;
  if (step.hideFromUser === true || step.hide_from_user === true) return false;
  const type = String(step.type || '');
  if (type ? type !== 'CORTEX_STEP_TYPE_USER_INPUT' : !step.userInput) return false;
  const st = String(step.status || '').trim().toUpperCase();
  return st === 'CORTEX_STEP_STATUS_QUEUED'
    || step.queued === true
    || step.userInput?.queued === true
    || step.userInput?.isQueuedMessage === true
    || step.userInput?.is_queued_message === true
    || step.metadata?.queued === true;
}

function buildQueuedStepMediaSig(uiObj) {
  return extractRawMediaEntriesFromUserInput(uiObj)
    .map((e) => String(e?.dedupKey || e?.localPath || e?.rawUri || e?.name || '').trim())
    .filter(Boolean)
    .sort()
    .join('|');
}

function extractQueuedMessagesFromTrajectorySteps(steps, extraContainer = null, options = {}) {
  const baseOffset = Math.max(0, Number(options?.stepOffset) || 0);
  const queued = [];
  const seenKey = new Set();
  const pushQueued = (stepIndex, ui) => {
    const text = formatTrajectoryUserInput(ui);
    const atts = extractTrajectoryUserAttachments(ui);
    const mediaSig = buildQueuedStepMediaSig(ui);
    const images = atts
      .filter((a) => a.kind === 'image' && (a.inlineUrl || a.path))
      .map((a) => ({
        src: a.inlineUrl || `/api/media?path=${encodeURIComponent(a.path)}`,
        alt: a.name || (a.path ? path.basename(a.path) : '图片')
      }));
    if (!text && !images.length) return;
    const key = `${stepIndex}|${text}|${mediaSig}`;
    if (seenKey.has(key)) return;
    seenKey.add(key);
    queued.push({
      stepIndex,
      text,
      ...(images.length ? { images } : {}),
      ...(atts.length > 0 ? { hasMedia: true } : {}),
      ...(mediaSig ? { mediaSig } : {}),
      status: 'queued'
    });
  };
  if (Array.isArray(steps) && steps.length) {
    for (let i = 0; i < steps.length; i++) {
      const step = steps[i];
      if (!isQueuedTrajectoryUserStep(step)) continue;
      pushQueued(baseOffset + i, step.userInput);
    }
  }
  const extraList = Array.isArray(extraContainer?.queuedSteps)
    ? extraContainer.queuedSteps
    : (Array.isArray(extraContainer?.queued_steps) ? extraContainer.queued_steps : []);
  for (let j = 0; j < extraList.length; j++) {
    const qStep = extraList[j];
    if (!qStep || typeof qStep !== 'object') continue;
    if (qStep.hideFromUser === true || qStep.hide_from_user === true || qStep.systemMessage != null || qStep.system_message != null) continue;
    const qType = String(qStep.type || qStep.stepType || qStep.step_type || '').trim();
    if (qType && qType !== 'CORTEX_STEP_TYPE_USER_INPUT') continue;
    const ui = qStep.userInput || qStep.user_input || qStep;
    const idx = Number.isInteger(qStep.stepIndex) ? qStep.stepIndex : (Number.isInteger(qStep.step_index) ? qStep.step_index : (Array.isArray(steps) ? baseOffset + steps.length + j : baseOffset + j));
    pushQueued(idx, ui);
  }
  return queued;
}

function normalizeTrajectoryAskQuestionsList(rawQuestions) {
  if (!Array.isArray(rawQuestions)) return [];
  const out = [];
  for (const item of rawQuestions) {
    if (!item || typeof item !== 'object') continue;
    const question = String(item.question ?? item.Question ?? '').trim();
    if (!question) continue;
    const isMultiSelect = Boolean(item.isMultiSelect ?? item.is_multi_select ?? item.IsMultiSelect);
    const rawOpts = Array.isArray(item.options) ? item.options : (Array.isArray(item.Options) ? item.Options : []);
    const options = [];
    for (let idx = 0; idx < rawOpts.length; idx++) {
      const rawOpt = rawOpts[idx];
      if (typeof rawOpt === 'string') {
        const txt = rawOpt.trim();
        if (!txt) continue;
        options.push({ id: String(options.length + 1), text: txt });
      } else if (rawOpt && typeof rawOpt === 'object') {
        const oid = String(rawOpt.id ?? rawOpt.Id ?? (options.length + 1)).trim();
        const txt = String(rawOpt.text ?? rawOpt.Text ?? oid).trim();
        if (!txt) continue;
        options.push({ id: oid || String(options.length + 1), text: txt });
      }
    }
    const selectedIds = Array.isArray(item.selectedOptionIds)
      ? item.selectedOptionIds
      : (Array.isArray(item.selected_option_ids) ? item.selected_option_ids : []);
    const writeInResponse = String(item.writeInResponse ?? item.write_in_response ?? '').trim();
    const skipped = Boolean(item.skipped ?? item.Skipped);
    out.push({ question, isMultiSelect, options, selectedIds, writeInResponse, skipped });
  }
  return out;
}

function extractQuestionsFromTrajectoryStep(step) {
  if (!step || typeof step !== 'object') return [];
  const direct = normalizeTrajectoryAskQuestionsList(
    step.askQuestion?.questions ||
    step.ask_question?.questions ||
    step.userInteraction?.askQuestion?.questions ||
    step.userInteraction?.ask_question?.questions
  );
  if (direct.length) return direct;

  const req = step.requestedInteraction;
  if (req && typeof req === 'object') {
    const reqDirect = normalizeTrajectoryAskQuestionsList(req.askQuestion?.questions || req.ask_question?.questions);
    if (reqDirect.length) return reqDirect;
    if (req.interaction?.case === 'askQuestion') {
      const oneof = normalizeTrajectoryAskQuestionsList(req.interaction.value?.questions);
      if (oneof.length) return oneof;
    }
  }

  const tryParseQuestionsArg = (rawArgs) => {
    if (!rawArgs) return [];
    let obj = rawArgs;
    if (typeof obj === 'string') {
      try { obj = JSON.parse(obj); } catch { return []; }
    }
    if (!obj || typeof obj !== 'object') return [];
    const cand = obj.questions ?? obj.Questions ?? obj.Arguments ?? obj.ArgumentsJson;
    if (typeof cand === 'string') {
      try {
        const parsed = JSON.parse(cand);
        return normalizeTrajectoryAskQuestionsList(Array.isArray(parsed) ? parsed : parsed?.questions);
      } catch {
        return [];
      }
    }
    if (cand !== undefined && cand !== null) {
      return normalizeTrajectoryAskQuestionsList(Array.isArray(cand) ? cand : cand?.questions);
    }
    if (typeof obj.question === 'string' && obj.question.trim() && (Array.isArray(obj.options) || Array.isArray(obj.choices))) {
      return normalizeTrajectoryAskQuestionsList([obj]);
    }
    return [];
  };

  if (step.generic?.args) {
    const gq = tryParseQuestionsArg(step.generic.args);
    if (gq.length) return gq;
  }

  const tCall = step.metadata?.toolCall;
  const tName = String(tCall?.name || tCall?.toolName || '').trim();
  if (/^(?:default_api:)?ask_question$/i.test(tName)) {
    const tcQ = tryParseQuestionsArg(tCall.arguments || tCall.argumentsJson || tCall.args);
    if (tcQ.length) return tcQ;
  }

  const tcLists = [step.toolCalls, step.plannerResponse?.toolCalls];
  for (const list of tcLists) {
    if (!Array.isArray(list)) continue;
    for (const tc of list) {
      if (!tc || typeof tc !== 'object') continue;
      const name = String(tc.name || tc.toolName || '').trim();
      if (!/^(?:default_api:)?ask_question$/i.test(name)) continue;
      const parsed = tryParseQuestionsArg(tc.arguments || tc.argumentsJson || tc.args);
      if (parsed.length) return parsed;
    }
  }
  return [];
}

function extractPendingPromptsFromTrajectorySteps(steps, options = {}) {
  if (!Array.isArray(steps) || !steps.length) return [];
  const baseOffset = Math.max(0, Number(options?.stepOffset) || 0);
  for (let i = steps.length - 1; i >= 0; i--) {
    const st = steps[i];
    if (!st || typeof st !== 'object') continue;
    const stType = String(st.type || '').toUpperCase();
    const stStatus = String(st.status || '').toUpperCase();
    if ((st.userInput || stType.includes('USER_INPUT')) && !isQueuedTrajectoryUserStep(st) && !stStatus.includes('WAITING')) {
      break;
    }
    if (!stStatus.includes('WAITING')) continue;

    const completed = Array.isArray(st.completedInteractions) ? st.completedInteractions : [];
    const alreadyAnswered = completed.some((ci) => {
      const resp = ci?.response?.interaction || ci?.response;
      return Boolean(resp?.case === 'askQuestion' || resp?.askQuestion || resp?.ask_question);
    });
    if (alreadyAnswered) continue;

    const questions = extractQuestionsFromTrajectoryStep(st);
    if (!questions.length) continue;

    let qIdx = questions.findIndex((q) => !q.skipped && q.selectedIds.length === 0 && !q.writeInResponse);
    if (qIdx < 0) qIdx = 0;
    const q = questions[qIdx];
    const optLabels = q.options.map((o) => o.text);
    const stepIndex = Number.isInteger(st.metadata?.sourceTrajectoryStepInfo?.stepIndex)
      ? st.metadata.sourceTrajectoryStepInfo.stepIndex
      : (baseOffset + i);
    const totalQ = questions.length;
    const progressText = totalQ > 1 ? `${qIdx + 1}/${totalQ}` : '';
    const isLast = qIdx === totalQ - 1;
    const primaryLabel = isLast ? 'Submit' : 'Continue';
    const promptKey = `traj|ask|${stepIndex}|${qIdx}|${q.question}|${optLabels.join('\u001f')}`;

    return [{
      index: 0,
      id: promptKey,
      promptKey,
      source: 'trajectory',
      kind: 'choice',
      isPermission: false,
      progressText,
      questionIndex: qIdx,
      questionCount: totalQ,
      title: q.question.slice(0, 160),
      description: '',
      highRisk: false,
      riskText: '',
      multiSelect: Boolean(q.isMultiSelect),
      options: q.options.map((opt, idx) => ({
        index: idx,
        optionId: opt.id,
        label: opt.text.slice(0, 160),
        selected: false,
        kind: q.isMultiSelect ? 'checkbox' : 'radio'
      })),
      hasOtherInput: true,
      otherPlaceholder: '其他（输入自定义回答）',
      otherValue: '',
      actions: [
        { index: 0, label: 'Skip', kind: 'reject', disabled: false, isSkip: true, isPersistentAllow: false },
        { index: 1, label: primaryLabel, kind: 'primary', disabled: true, isSkip: false, isPersistentAllow: false }
      ],
      promptMatch: {
        title: q.question.slice(0, 160),
        optionLabels: optLabels.map((s) => s.slice(0, 160)),
        multiSelect: Boolean(q.isMultiSelect),
        questionIndex: qIdx,
        questionCount: totalQ
      }
    }];
  }
  return [];
}

function decodeProtoVarint(buf, offset) {
  let val = 0;
  let mult = 1;
  let pos = offset;
  while (pos < buf.length) {
    const b = buf[pos++];
    val += (b & 0x7f) * mult;
    if ((b & 0x80) === 0) return [val, pos];
    mult *= 128;
    if (pos - offset > 10) return null;
  }
  return null;
}

function parseProtoFields(buf) {
  if (!Buffer.isBuffer(buf) || !buf.length) return [];
  const fields = [];
  let pos = 0;
  while (pos < buf.length) {
    const tagRes = decodeProtoVarint(buf, pos);
    if (!tagRes) return null;
    const [tag, p1] = tagRes;
    const no = Math.floor(tag / 8);
    const wt = tag & 7;
    if (no <= 0) return null;
    pos = p1;
    if (wt === 0) {
      const valRes = decodeProtoVarint(buf, pos);
      if (!valRes) return null;
      fields.push({ no, wt, val: valRes[0] });
      pos = valRes[1];
    } else if (wt === 1) {
      if (pos + 8 > buf.length) return null;
      fields.push({ no, wt, val: buf.subarray(pos, pos + 8) });
      pos += 8;
    } else if (wt === 2) {
      const lenRes = decodeProtoVarint(buf, pos);
      if (!lenRes) return null;
      const [len, p2] = lenRes;
      if (len < 0 || !Number.isSafeInteger(len) || p2 + len > buf.length) return null;
      fields.push({ no, wt, val: buf.subarray(p2, p2 + len) });
      pos = p2 + len;
    } else if (wt === 5) {
      if (pos + 4 > buf.length) return null;
      fields.push({ no, wt, val: buf.subarray(pos, pos + 4) });
      pos += 4;
    } else {
      return null;
    }
  }
  return fields;
}

function decodePendingAgentStepPayload(rawStepPayload) {
  let buf = null;
  if (Buffer.isBuffer(rawStepPayload)) {
    buf = rawStepPayload;
  } else if (rawStepPayload instanceof Uint8Array) {
    buf = Buffer.from(rawStepPayload.buffer, rawStepPayload.byteOffset, rawStepPayload.byteLength);
  } else if (typeof rawStepPayload === 'string') {
    const clean = rawStepPayload.trim();
    if (!clean || !/^[A-Za-z0-9+/=_-]+$/.test(clean)) return null;
    const normalized = clean.replace(/-/g, '+').replace(/_/g, '/');
    buf = Buffer.from(normalized, 'base64');
  } else {
    return null;
  }
  if (!buf || !buf.length) return null;
  const stepFields = parseProtoFields(buf);
  if (!stepFields || !stepFields.length) return null;
  const userInputField = stepFields.find((f) => f.no === 19 && f.wt === 2);
  if (!userInputField) return { isUserInput: false, ui: null };
  const uiFields = parseProtoFields(userInputField.val);
  if (!uiFields) return { isUserInput: false, ui: null };
  const items = [];
  const media = [];
  let query = '';
  let userResponse = '';
  for (const f of uiFields) {
    if (f.wt !== 2) continue;
    if (f.no === 1 && !query) {
      query = f.val.toString('utf8');
    } else if (f.no === 2 && !userResponse) {
      userResponse = f.val.toString('utf8');
    } else if (f.no === 3) {
      const itemFields = parseProtoFields(f.val);
      const txtField = itemFields?.find((x) => x.no === 1 && x.wt === 2);
      if (txtField) {
        items.push({ text: txtField.val.toString('utf8') });
      }
    } else if (f.no === 9) {
      const mFields = parseProtoFields(f.val);
      if (!mFields) continue;
      const mimeType = mFields.find((x) => x.no === 1 && x.wt === 2)?.val.toString('utf8') || 'image/png';
      const inlineBuf = mFields.find((x) => x.no === 2 && x.wt === 2)?.val || null;
      const uri = mFields.find((x) => x.no === 5 && x.wt === 2)?.val.toString('utf8') || '';
      const thumbBuf = mFields.find((x) => x.no === 6 && x.wt === 2)?.val || null;
      const displayName = mFields.find((x) => x.no === 9 && x.wt === 2)?.val.toString('utf8') || '';
      media.push({
        mimeType,
        ...(inlineBuf?.length ? { inlineData: inlineBuf.toString('base64') } : {}),
        ...(uri ? { uri } : {}),
        ...(thumbBuf?.length ? { thumbnail: thumbBuf.toString('base64') } : {}),
        ...(displayName ? { displayName } : {})
      });
    }
  }
  if (!items.length && query) {
    items.push({ text: query });
  }
  return {
    isUserInput: true,
    ui: {
      items,
      ...(userResponse ? { userResponse } : {}),
      ...(media.length ? { media } : {})
    }
  };
}

function hasExplicitPendingAgentMessagesUpdate(stateUpdate) {
  if (!stateUpdate || typeof stateUpdate !== 'object') return false;
  const u = (stateUpdate.update && typeof stateUpdate.update === 'object') ? stateUpdate.update : null;
  const hasField = (obj) => Boolean(
    obj && (
      (obj.pendingAgentMessagesUpdate && typeof obj.pendingAgentMessagesUpdate === 'object') ||
      (obj.pending_agent_messages_update && typeof obj.pending_agent_messages_update === 'object') ||
      Array.isArray(obj.pendingAgentMessages) ||
      Array.isArray(obj.pending_agent_messages)
    )
  );
  return hasField(u) || hasField(stateUpdate);
}

function extractPendingAgentMessagesFromUpdate(stateUpdate, options = {}) {
  if (!stateUpdate || typeof stateUpdate !== 'object') return [];
  const rawList =
    stateUpdate?.update?.pendingAgentMessagesUpdate?.pendingAgentMessages ||
    stateUpdate?.update?.pendingAgentMessagesUpdate?.pending_agent_messages ||
    stateUpdate?.update?.pending_agent_messages_update?.pendingAgentMessages ||
    stateUpdate?.update?.pending_agent_messages_update?.pending_agent_messages ||
    stateUpdate?.pendingAgentMessagesUpdate?.pendingAgentMessages ||
    stateUpdate?.pending_agent_messages_update?.pending_agent_messages ||
    stateUpdate?.update?.pendingAgentMessages ||
    stateUpdate?.update?.pending_agent_messages ||
    stateUpdate?.pendingAgentMessages ||
    stateUpdate?.pending_agent_messages ||
    [];
  if (!Array.isArray(rawList) || !rawList.length) return [];

  const onRawRecord = typeof options?.onRawRecord === 'function' ? options.onRawRecord : null;
  const out = [];
  const seenIds = new Set();
  for (let i = 0; i < rawList.length; i++) {
    const msg = rawList[i];
    if (!msg || typeof msg !== 'object') continue;
    if (msg.hideFromUser === true || msg.hide_from_user === true) continue;
    const ds = msg.deliveryStrategy ?? msg.delivery_strategy;
    if (ds === 1 || ds === '1' || ds === 'NEXT_INVOCATION' || ds === 'MESSAGE_DELIVERY_STRATEGY_NEXT_INVOCATION') {
      continue;
    }
    // 拦截系统通知、工具或 sidecar 元数据标记的内部消息
    const sm = msg.sourceMetadata || msg.source_metadata || null;
    if (sm && typeof sm === 'object') {
      if (sm.hideFromConversationList === true || sm.hide_from_conversation_list === true) continue;
      const ck = String(sm.contentKind ?? sm.content_kind ?? '').trim().toUpperCase();
      if (ck === 'CONTENT_KIND_NOTICE' || ck === '2') continue;
      if (sm.tool != null || sm.sidecar != null) continue;
    }
    const messageId = String(msg.id || msg.messageId || msg.message_id || '').trim();
    const topType = String(msg.type || '').trim();
    if (topType.startsWith('CORTEX_STEP_TYPE_') && topType !== 'CORTEX_STEP_TYPE_USER_INPUT') {
      continue;
    }
    if (msg.payload && typeof msg.payload === 'object' && typeof msg.payload.case === 'string' && msg.payload.case !== 'stepPayload') {
      continue;
    }
    const rawStepPayload = msg.stepPayload ?? msg.step_payload ?? (msg.payload?.case === 'stepPayload' ? msg.payload.value : null);
    const hasStepObj = Boolean(msg.step && typeof msg.step === 'object' && !Array.isArray(msg.step));
    const hasDirectUi = Boolean((msg.userInput && typeof msg.userInput === 'object') || (msg.user_input && typeof msg.user_input === 'object'));
    const hasRawPayload = rawStepPayload != null && rawStepPayload !== '';
    // 纯 AgentMessage.content 内部文本通知（无 stepPayload/step/userInput）绝不当作用户排队消息
    if (!hasRawPayload && !hasStepObj && !hasDirectUi) {
      continue;
    }
    let ui = null;
    if (typeof rawStepPayload === 'string' || Buffer.isBuffer(rawStepPayload) || rawStepPayload instanceof Uint8Array) {
      const decoded = decodePendingAgentStepPayload(rawStepPayload);
      if (!decoded || decoded.isUserInput !== true || !decoded.ui) continue;
      ui = decoded.ui;
    }
    if (!ui) {
      const stepObj = (rawStepPayload && typeof rawStepPayload === 'object' && !Buffer.isBuffer(rawStepPayload) && !(rawStepPayload instanceof Uint8Array))
        ? rawStepPayload
        : (msg.step && typeof msg.step === 'object' ? msg.step : null);
      if (stepObj) {
        if (stepObj.hideFromUser === true || stepObj.hide_from_user === true) {
          continue;
        }
        const stType = String(stepObj.type || stepObj.stepType || stepObj.step_type || msg.stepType || msg.step_type || '').trim();
        if (stType && stType !== 'CORTEX_STEP_TYPE_USER_INPUT' && !/^user_?input$/i.test(stType)) {
          continue;
        }
        const stCase = String(stepObj.case || stepObj.stepCase || stepObj.step_case || stepObj.step?.case || '').trim();
        if (stCase && !/^user_?input$/i.test(stCase)) {
          continue;
        }
        const oneofUi = (stepObj.step?.case === 'userInput' || /^user_?input$/i.test(String(stepObj.step?.case || '')))
          ? stepObj.step?.value
          : null;
        const hasExplicitUserInput = Boolean(stepObj.userInput || stepObj.user_input || oneofUi || (Array.isArray(stepObj.items) && stepObj.items.length));
        const nonUserStepKeys = [
          'plannerResponse', 'planner_response', 'runCommand', 'run_command', 'commandStatus', 'command_status',
          'codeAction', 'code_action', 'checkpoint', 'viewFile', 'view_file', 'grepSearch', 'grep_search',
          'findByName', 'find_by_name', 'listDirectory', 'list_directory', 'notifyUser', 'notify_user',
          'taskBoundary', 'task_boundary', 'errorMessage', 'error_message', 'systemMessage', 'system_message'
        ];
        if (!hasExplicitUserInput && nonUserStepKeys.some((k) => stepObj[k] != null)) {
          continue;
        }
      }
      const stepOneofUi = (stepObj?.step?.case === 'userInput' || /^user_?input$/i.test(String(stepObj?.step?.case || '')))
        ? stepObj.step?.value
        : null;
      ui =
        msg.step?.userInput ||
        msg.step?.user_input ||
        stepOneofUi ||
        (rawStepPayload && typeof rawStepPayload === 'object' ? (rawStepPayload.userInput || rawStepPayload.user_input) : null) ||
        msg.userInput ||
        msg.user_input ||
        (stepObj && (Array.isArray(stepObj.items) || typeof stepObj.userResponse === 'string' || Array.isArray(stepObj.media)) ? stepObj : null);
      if (!ui || typeof ui !== 'object') continue;
    }
    let text = formatTrajectoryUserInput(ui);
    if (!text && !(Array.isArray(ui.items) && ui.items.length) && !ui.userResponse && typeof ui.text === 'string') {
      const uiTxt = ui.text.replace(/\r\n?/g, '\n').trim();
      if (uiTxt && !/^(?:<SYSTEM_MESSAGE>|<CONTEXT_SUMMARY>)/i.test(uiTxt)) {
        text = uiTxt;
      }
    }
    const atts = extractTrajectoryUserAttachments(ui);
    const images = atts
      .filter((a) => a.kind === 'image' && (a.inlineUrl || a.path))
      .map((a) => ({
        src: a.inlineUrl || `/api/media?path=${encodeURIComponent(a.path)}`,
        alt: a.name || (a.path ? path.basename(a.path) : '图片')
      }));
    if (!images.length && Array.isArray(ui?.media)) {
      for (const m of ui.media) {
        const inlineUrl = buildSafeInlineImageDataUrl(m?.inlineData || m?.thumbnail || m?.data || '', m?.mimeType || 'image/png');
        const p = normalizeLocalFileUriToPath(m?.uri || m?.url || '');
        if (inlineUrl || p) {
          images.push({
            src: inlineUrl || `/api/media?path=${encodeURIComponent(p)}`,
            alt: String(m?.displayName || m?.name || '图片')
          });
        }
      }
    }
    const hasMedia = images.length > 0 || (Array.isArray(ui?.media) && ui.media.length > 0) || atts.length > 0;
    if (!text && !images.length) continue;
    if (messageId) {
      if (seenIds.has(messageId)) continue;
      seenIds.add(messageId);
      if (onRawRecord) {
        try {
          onRawRecord({
            messageId,
            text,
            ui,
            hasMedia
          });
        } catch {}
      }
    }
    out.push({
      ...(messageId ? { id: messageId, messageId } : {}),
      stepIndex: -1,
      source: 'agent_state',
      text,
      ...(images.length ? { images } : {}),
      ...(hasMedia ? { hasMedia: true } : {}),
      status: 'queued'
    });
  }
  return out;
}

function isStepWaitingForUser(step) {
  if (!step || typeof step !== 'object') return false;
  const st = step.status;
  if (st === 9 || st === '9') return true;
  const s = String(st || '').trim().toUpperCase();
  return s === 'CORTEX_STEP_STATUS_WAITING';
}

function isReadableStopHookSystemStep(step) {
  if (!step || typeof step !== 'object') return false;
  const type = String(step.type || '');
  if (type && type !== 'CORTEX_STEP_TYPE_SYSTEM_MESSAGE') return false;
  const sysMsg = step.systemMessage;
  if (!sysMsg || typeof sysMsg !== 'object') return false;
  return /^\s*Stop hook blocked termination(?::|\b)/i.test(String(sysMsg.message || ''));
}

function normalizeAskQuestionOptions(rawOptions) {
  const list = Array.isArray(rawOptions) ? rawOptions : [];
  return list.map((opt, idx) => {
    if (opt && typeof opt === 'object') {
      const id = String(opt.id ?? (idx + 1)).trim() || String(idx + 1);
      const text = String(opt.text ?? opt.label ?? opt.value ?? '').trim();
      return {
        id,
        text,
        index: idx,
        label: text,
        recommended: /(?:\(|（)\s*(?:Recommended|推荐)\s*(?:\)|）)/i.test(text)
      };
    }
    const text = String(opt ?? '').trim();
    return {
      id: String(idx + 1),
      text,
      index: idx,
      label: text,
      recommended: /(?:\(|（)\s*(?:Recommended|推荐)\s*(?:\)|）)/i.test(text)
    };
  }).filter((o) => o.text);
}

function extractAskQuestionQuestions(step) {
  if (!step || typeof step !== 'object') return [];
  let rawQuestions = Array.isArray(step.askQuestion?.questions) ? step.askQuestion.questions : null;
  if ((!rawQuestions || !rawQuestions.length) && step.metadata?.toolCall) {
    const tc = step.metadata.toolCall;
    let args = tc.arguments && typeof tc.arguments === 'object' ? tc.arguments : null;
    if (!args && typeof tc.argumentsJson === 'string' && tc.argumentsJson.trim()) {
      try { args = JSON.parse(tc.argumentsJson); } catch {}
    }
    if (args && Array.isArray(args.questions)) {
      rawQuestions = args.questions;
    }
  }
  if (!Array.isArray(rawQuestions) || !rawQuestions.length) return [];
  return rawQuestions.map((q, qi) => {
    const questionText = String(q?.question || q?.prompt || q?.title || '').trim();
    const isMultiSelect = Boolean(q?.isMultiSelect || q?.is_multi_select || q?.multiSelect);
    const options = normalizeAskQuestionOptions(q?.options);
    return {
      index: qi,
      question: questionText,
      isMultiSelect,
      options
    };
  }).filter((q) => q.question || q.options.length > 0);
}

function extractAskQuestionCompletedResponses(step) {
  if (!step || typeof step !== 'object') return [];
  const completed = Array.isArray(step.completedInteractions) ? step.completedInteractions : [];
  for (let i = completed.length - 1; i >= 0; i--) {
    const resps = completed[i]?.response?.askQuestion?.responses || completed[i]?.askQuestion?.responses;
    if (Array.isArray(resps) && resps.length) return resps;
  }
  if (Array.isArray(step.askQuestion?.responses) && step.askQuestion.responses.length) {
    return step.askQuestion.responses;
  }
  return [];
}

function extractAskQuestionAnsweredSummary(step) {
  if (!step || typeof step !== 'object') return null;
  const st = String(step.status || '').trim().toUpperCase();
  if (
    isStepWaitingForUser(step) ||
    st === 'CORTEX_STEP_STATUS_RUNNING' ||
    st === 'CORTEX_STEP_STATUS_PENDING' ||
    st === 'CORTEX_STEP_STATUS_ERROR' ||
    st === 'CORTEX_STEP_STATUS_CANCELLED' ||
    st === 'CORTEX_STEP_STATUS_CANCELED'
  ) {
    return null;
  }
  const responses = extractAskQuestionCompletedResponses(step);
  if (!responses.length) return null;
  const questions = extractAskQuestionQuestions(step);
  const items = [];
  for (let i = 0; i < responses.length; i++) {
    const r = responses[i];
    if (!r || typeof r !== 'object') continue;
    const q = questions[i] || null;
    const qText = String(r.question || q?.question || '').trim();
    const opts = normalizeAskQuestionOptions(r.options?.length ? r.options : q?.options);
    const optById = new Map(opts.map((o) => [String(o.id), o.text]));
    const answers = [];
    const selIds = Array.isArray(r.selectedOptionIds) ? r.selectedOptionIds : [];
    for (const sid of selIds) {
      const key = String(sid ?? '').trim();
      if (!key) continue;
      const matched = optById.get(key) || opts[Number(key) - 1]?.text || key;
      if (matched && !answers.includes(matched)) answers.push(matched);
    }
    const writeIn = String(r.writeInResponse || '').trim();
    if (writeIn && !answers.includes(writeIn)) answers.push(writeIn);
    const skipped = Boolean(r.skipped);
    if (!answers.length && !skipped) continue;
    items.push({
      question: qText,
      answers,
      skipped
    });
  }
  if (!items.length) return null;
  const summaryLines = items.map((it) => {
    const ans = it.skipped ? '已跳过' : it.answers.join('、');
    return it.question ? `${it.question} → ${ans}` : ans;
  });
  return {
    items,
    text: summaryLines.join('\n')
  };
}

function parseValidRawStepIndex(raw) {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 0) return raw;
  if (typeof raw === 'string' && /^\d+$/.test(raw.trim())) return Number(raw.trim());
  return -1;
}

const SAFE_TRAJ_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;

function buildCascadeUserInteractionRequest(actionName, payload = {}, fallbackCascadeId = '') {
  const cascadeId = String(payload?.cascadeId || payload?.conversationId || fallbackCascadeId || '').trim();
  const trajectoryId = String(payload?.trajectoryId || '').trim();
  const stepIndex = parseValidRawStepIndex(payload?.stepIndex);
  if (!SAFE_TRAJ_ID_RE.test(cascadeId) || !SAFE_TRAJ_ID_RE.test(trajectoryId) || stepIndex < 0) {
    return null;
  }

  if (actionName === 'respond-prompt') {
    const rawAsk = payload?.askQuestionPayload || payload?.askQuestion || null;
    const rawResponses = Array.isArray(rawAsk?.responses) ? rawAsk.responses : [];
    const cancelled = Boolean(rawAsk?.cancelled ?? payload?.cancelled);
    const isSkipAction = String(payload?.actionType || '').toLowerCase() === 'skip'
      || /^skip$/i.test(String(payload?.actionLabel || '').trim());

    let responses = [];
    if (rawResponses.length > 0) {
      responses = rawResponses.map((r) => {
        const isMulti = Boolean(r?.isMultiSelect);
        const skipped = Boolean(r?.skipped);
        const options = Array.isArray(r?.options)
          ? r.options.map((o, oi) => ({
              id: String(o?.id ?? (oi + 1)),
              text: String(o?.text ?? o?.label ?? '')
            }))
          : [];
        if (skipped) {
          return {
            question: String(r?.question || ''),
            options,
            selectedOptionIds: [],
            writeInResponse: '',
            skipped: true
          };
        }
        let selectedOptionIds = Array.isArray(r?.selectedOptionIds)
          ? r.selectedOptionIds.map((x) => String(x || '').trim()).filter(Boolean)
          : [];
        let writeInResponse = String(r?.writeInResponse || '').trim();
        if (!isMulti && selectedOptionIds.length > 0) {
          selectedOptionIds = [selectedOptionIds[0]];
          writeInResponse = '';
        } else if (!isMulti && writeInResponse) {
          selectedOptionIds = [];
        }
        return {
          question: String(r?.question || ''),
          options,
          selectedOptionIds,
          writeInResponse,
          skipped: false
        };
      });
    } else if (Array.isArray(payload?.questions) && payload.questions.length > 0) {
      const selIdxSet = new Set(
        (Array.isArray(payload?.selectedIndices) ? payload.selectedIndices : [])
          .map((n) => Number(n))
          .filter((n) => Number.isInteger(n) && n >= 0)
      );
      const otherText = String(payload?.otherText || '').trim();
      responses = payload.questions.map((q, qi) => {
        const options = Array.isArray(q?.options)
          ? q.options.map((o, oi) => ({
              id: String(o?.id ?? (oi + 1)),
              text: String(o?.text ?? o?.label ?? '')
            }))
          : [];
        if (isSkipAction) {
          return {
            question: String(q?.question || ''),
            options,
            selectedOptionIds: [],
            writeInResponse: '',
            skipped: true
          };
        }
        const isMulti = Boolean(q?.isMultiSelect);
        let selectedOptionIds = qi === 0
          ? options.filter((_, oi) => selIdxSet.has(oi)).map((o) => o.id)
          : [];
        let writeInResponse = qi === 0 ? otherText : '';
        if (!isMulti && selectedOptionIds.length > 0) {
          selectedOptionIds = [selectedOptionIds[0]];
          writeInResponse = '';
        } else if (!isMulti && writeInResponse) {
          selectedOptionIds = [];
        }
        return {
          question: String(q?.question || ''),
          options,
          selectedOptionIds,
          writeInResponse,
          skipped: false
        };
      });
    }
    if (!responses.length && !cancelled) return null;
    return {
      cascadeId,
      interaction: {
        trajectoryId,
        stepIndex,
        askQuestion: {
          responses,
          cancelled
        }
      }
    };
  }

  if (actionName === 'click-approval') {
    const allow = typeof payload?.allow === 'boolean'
      ? payload.allow
      : (String(payload?.kind || '').toLowerCase() !== 'reject' && !/^(拒绝|reject|deny|cancel)/i.test(String(payload?.label || '').trim()));
    // K.PermissionScope = { UNSPECIFIED:0, ONCE:1, CONVERSATION:2, WORKSPACE:3, GLOBAL:4, PROJECT:5 }
    // 远程端仅允许 ONCE(1) / CONVERSATION(2) / WORKSPACE(3)，拒绝 GLOBAL/PROJECT/UNSPECIFIED 等永久提权
    const rawScope = (payload?.scope === undefined || payload?.scope === null || payload?.scope === '')
      ? 1
      : Number(payload.scope);
    if (!Number.isInteger(rawScope) || rawScope < 1 || rawScope > 3) {
      return null;
    }
    return {
      cascadeId,
      interaction: {
        trajectoryId,
        stepIndex,
        permission: {
          allow,
          scope: rawScope
        }
      }
    };
  }

  return null;
}

const TRAJ_HIGH_RISK_RULES = [
  /(?:^|[\s;|&`(])rm\s+(?:-[a-zA-Z]*[rRfF][a-zA-Z]*|--recursive|--force)\b/,
  /\bgit\s+reset\s+--hard\b/,
  /\bgit\s+clean\s+-[a-zA-Z]*f/,
  /\bgit\s+push\b/,
  /\bgit\s+(?:checkout\s+--|restore)\b/,
  /(?:^|[\s;|&`(])(?:sudo|mkfs(?:\.\w+)?)\b|\bdd\s+if=/,
  /(?:^|[\s;|&`(])(?:kill\s+-9|pkill|killall)\b/,
  /\bchmod\s+777\b|\bchown\s+-R\b/,
  /\b(?:DROP\s+(?:TABLE|DATABASE|SCHEMA)|TRUNCATE(?:\s+TABLE)?|DELETE\s+FROM)\b/i,
  /\bop\s+item\s+(?:delete|edit|create)\b/
];

function isTrajHighRiskCommand(cmdLine) {
  const s = String(cmdLine || '').trim();
  if (!s) return false;
  return TRAJ_HIGH_RISK_RULES.some((re) => re.test(s));
}

function extractInteractionsFromTrajectorySteps(steps, options = {}) {
  const list = Array.isArray(steps) ? steps : [];
  const defaultCascadeId = String(options.cascadeId || '').trim();
  const defaultTrajectoryId = String(options.trajectoryId || '').trim();
  const pendingPrompts = [];
  const pendingApprovals = [];
  let hasWaitingStep = false;

  for (let i = 0; i < list.length; i++) {
    const step = list[i];
    if (!step || typeof step !== 'object') continue;
    if (!isStepWaitingForUser(step)) continue;
    hasWaitingStep = true;
    const type = String(step.type || '').trim();
    const srcInfo = step.metadata?.sourceTrajectoryStepInfo || {};
    const stepCascadeId = String(srcInfo.cascadeId || defaultCascadeId || '').trim();
    const stepTrajectoryId = String(srcInfo.trajectoryId || defaultTrajectoryId || '').trim();
    const hasExplicitRawIdx = (srcInfo.stepIndex !== undefined) || (step.stepIndex !== undefined);
    const parsedSrcIdx = parseValidRawStepIndex(srcInfo.stepIndex);
    const parsedStepIdx = parsedSrcIdx >= 0 ? parsedSrcIdx : parseValidRawStepIndex(step.stepIndex);
    const hasReliableAbsoluteFallback = options.absoluteIndices !== false
      && (!hasExplicitRawIdx)
      && (options.stepOffset === undefined || (typeof options.stepOffset === 'number' && Number.isInteger(options.stepOffset) && options.stepOffset >= 0));
    const stepIndex = parsedStepIdx >= 0
      ? parsedStepIdx
      : (hasReliableAbsoluteFallback ? ((Number(options.stepOffset) || 0) + i) : null);

    if (type === 'CORTEX_STEP_TYPE_ASK_QUESTION' || step.askQuestion) {
      const questions = extractAskQuestionQuestions(step);
      if (questions.length > 0) {
        const firstQ = questions[0];
        const promptIdx = pendingPrompts.length;
        pendingPrompts.push({
          id: `traj-ask-${stepIndex}`,
          promptKey: `traj-ask:${stepTrajectoryId || stepCascadeId || 'local'}:${stepIndex}`,
          source: 'trajectory',
          interactionType: 'ask_question',
          cascadeId: stepCascadeId,
          trajectoryId: stepTrajectoryId,
          stepIndex,
          index: promptIdx,
          title: firstQ.question || (questions.length > 1 ? `需要你确认 (${questions.length} 题)` : '需要你的确认'),
          description: '',
          multiSelect: Boolean(firstQ.isMultiSelect),
          options: firstQ.options.map((o, oi) => ({
            index: oi,
            id: o.id,
            label: o.text,
            recommended: Boolean(o.recommended),
            selected: false
          })),
          questions: questions.map((q, qi) => ({
            index: qi,
            question: q.question,
            isMultiSelect: Boolean(q.isMultiSelect),
            options: q.options.map((o, oi) => ({
              index: oi,
              id: o.id,
              label: o.text,
              recommended: Boolean(o.recommended)
            }))
          })),
          hasOtherInput: true,
          otherPlaceholder: '其他（输入自定义回答）',
          otherValue: '',
          actions: [
            { index: 0, label: 'Skip', kind: 'secondary', actionType: 'skip' },
            { index: 1, label: 'Submit', kind: 'primary', actionType: 'submit' }
          ],
          highRisk: false,
          riskText: ''
        });
      }
      continue;
    }

    const rawReqInter = step.requestedInteraction;
    if (!rawReqInter || typeof rawReqInter !== 'object') continue;
    const reqInter = (rawReqInter.interaction && typeof rawReqInter.interaction === 'object')
      ? rawReqInter.interaction
      : rawReqInter;
    if (!reqInter.permission || typeof reqInter.permission !== 'object') continue;
    const interactionType = 'permission';
    const cmdLine = String(
      step.runCommand?.commandLine ||
      step.runCommand?.proposedCommandLine ||
      step.runCommand?.command ||
      reqInter.runCommand?.commandLine ||
      reqInter.permission?.commandLine ||
      reqInter.permission?.description ||
      reqInter.description ||
      ''
    ).trim();
    const toolName = String(step.metadata?.toolCall?.name || reqInter.permission?.toolName || '').trim();
    const contextText = cmdLine
      ? `待执行命令: ${cmdLine}`
      : (toolName ? `等待授权工具: ${toolName}` : '等待你的操作确认');
    const isHighRisk = isTrajHighRiskCommand(cmdLine);
    const baseIdx = pendingApprovals.length;
    pendingApprovals.push(
      {
        index: baseIdx,
        source: 'trajectory',
        interactionType,
        cascadeId: stepCascadeId,
        trajectoryId: stepTrajectoryId,
        stepIndex,
        allow: true,
        scope: 1,
        label: '允许执行',
        kind: 'approve',
        contextText,
        highRisk: isHighRisk,
        riskText: isHighRisk ? '🛡️ 检测到高危命令，请人工核对' : ''
      },
      {
        index: baseIdx + 1,
        source: 'trajectory',
        interactionType,
        cascadeId: stepCascadeId,
        trajectoryId: stepTrajectoryId,
        stepIndex,
        allow: false,
        scope: 1,
        label: '拒绝',
        kind: 'reject',
        contextText,
        highRisk: isHighRisk,
        riskText: isHighRisk ? '🛡️ 检测到高危命令，请人工核对' : ''
      }
    );
  }

  return { pendingPrompts, pendingApprovals, hasWaitingStep };
}

function isCollapsibleWorkStep(step) {
  if (!step || typeof step !== 'object') return false;
  const t = String(step.type || '').trim();
  if (!t) return false;
  if (
    t === 'CORTEX_STEP_TYPE_USER_INPUT' ||
    t === 'CORTEX_STEP_TYPE_PLANNER_RESPONSE' ||
    t === 'CORTEX_STEP_TYPE_SYSTEM_MESSAGE' ||
    t === 'CORTEX_STEP_TYPE_EPHEMERAL_MESSAGE' ||
    t === 'CORTEX_STEP_TYPE_ERROR_MESSAGE' ||
    t === 'CORTEX_STEP_TYPE_CHECKPOINT' ||
    t === 'CORTEX_STEP_TYPE_ASK_QUESTION' ||
    t === 'CORTEX_STEP_TYPE_CONVERSATION_HISTORY' ||
    t === 'CORTEX_STEP_TYPE_KNOWLEDGE_ARTIFACTS' ||
    t === 'CORTEX_STEP_TYPE_KI_INSERTION' ||
    t === 'CORTEX_STEP_TYPE_DIRECTORY_RULES'
  ) {
    return false;
  }
  return true;
}

// 按连续 executionId 分组（遇到非排队 USER_INPUT 断开）；组内存在工具工作步骤 [firstWork, lastWork] 时，
// 仅将夹在 firstWork..lastWork 之间的中间 Stop hook 系统步骤归入折叠工作区过滤，
// 保留全部有正文的 PLANNER_RESPONSE（避免官方折叠进 Worked for Xm 的有效回复正文在远程端丢失）。
function collectExecutionBodyStepIndices(steps) {
  const hidden = new Set();
  if (!Array.isArray(steps) || !steps.length) return hidden;
  let gStart = 0;
  while (gStart < steps.length) {
    const s0 = steps[gStart];
    const t0 = String(s0?.type || '');
    if (t0 === 'CORTEX_STEP_TYPE_USER_INPUT' && !isQueuedTrajectoryUserStep(s0)) {
      gStart += 1;
      continue;
    }
    const execId = String(s0?.metadata?.executionId || '').trim();
    let gEnd = gStart + 1;
    if (execId) {
      while (gEnd < steps.length) {
        const sg = steps[gEnd];
        const tg = String(sg?.type || '');
        if (tg === 'CORTEX_STEP_TYPE_USER_INPUT' && !isQueuedTrajectoryUserStep(sg)) break;
        if (String(sg?.metadata?.executionId || '').trim() !== execId) break;
        gEnd += 1;
      }
    }
    let firstWork = -1;
    let lastWork = -1;
    for (let k = gStart; k < gEnd; k++) {
      if (isCollapsibleWorkStep(steps[k])) {
        if (firstWork < 0) firstWork = k;
        lastWork = k;
      }
    }
    if (firstWork >= 0 && lastWork > firstWork) {
      for (let k = firstWork; k <= lastWork; k++) {
        hidden.add(k);
      }
    }
    gStart = gEnd;
  }
  return hidden;
}

const TERMINAL_EMPTY_REPLY_STATUSES = new Set([
  'CASCADE_RUN_STATUS_IDLE',
  'CASCADE_RUN_STATUS_DONE',
  'CASCADE_RUN_STATUS_COMPLETED',
  'IDLE',
  'DONE',
  'COMPLETED'
]);

function isTerminalEmptyReplyStatus(raw) {
  const s = String(raw || '').trim().toUpperCase();
  return Boolean(s && TERMINAL_EMPTY_REPLY_STATUSES.has(s));
}

function isPlannerEmptyReplyAnomalyStep(step) {
  if (!step || typeof step !== 'object') return false;
  if (String(step.type || '').trim() !== 'CORTEX_STEP_TYPE_PLANNER_RESPONSE') return false;
  const status = String(step.status || '').trim();
  if (status === 'CORTEX_STEP_STATUS_ERROR' || /RUNNING|GENERATING|PENDING|WAITING/i.test(status)) {
    return false;
  }
  const pr = step.plannerResponse || {};
  const prCalls = Array.isArray(pr.toolCalls) ? pr.toolCalls : [];
  const stepCalls = Array.isArray(step.toolCalls) ? step.toolCalls : [];
  if (prCalls.length > 0 || stepCalls.length > 0) return false;
  const replyRaw = String(pr.modifiedResponse ?? pr.response ?? '').trim();
  if (replyRaw) return false;
  const thinking = String(pr.thinking || pr.thought || '').trim();
  return Boolean(thinking);
}

function extractMessagesFromTrajectorySteps(steps, options = {}) {
  if (!Array.isArray(steps) || !steps.length) return [];
  const lazyHtml = Boolean(options?.lazyHtml);
  const bodyStepIndices = collectExecutionBodyStepIndices(steps);
  const baseOffset = Math.max(0, Number(options?.stepOffset) || 0);
  const endFlushTag = options?.endFlushTag !== undefined ? String(options.endFlushTag) : 'end';
  const sessionTerminal = typeof options?.isTerminal === 'boolean'
    ? options.isTerminal
    : isTerminalEmptyReplyStatus(options?.trajectoryStatus || options?.status);
  const messages = [];
  let turnThoughts = [];
  let turnAssistantIndices = [];
  let lastTurnPlannerStep = null;
  let lastTurnPlannerStepIdx = -1;

  const clearEarlierTurnThoughts = () => {
    for (const idx of turnAssistantIndices) {
      if (messages[idx]) {
        messages[idx].thoughtLabel = '';
        messages[idx].thoughtText = '';
        messages[idx].thoughts = [];
        messages[idx].thoughtCount = 0;
      }
    }
  };

  const hasTrailingBlockingStepAfter = (afterIdx) => {
    if (afterIdx < 0 || afterIdx >= steps.length - 1) return false;
    for (let k = afterIdx + 1; k < steps.length; k++) {
      const tailStep = steps[k];
      if (!tailStep || typeof tailStep !== 'object') continue;
      const tailStatus = String(tailStep.status || '').trim();
      if (/RUNNING|GENERATING|PENDING|WAITING/i.test(tailStatus)) return true;
      const tailType = String(tailStep.type || '').trim();
      const tailPr = tailStep.plannerResponse || {};
      const tailPrCalls = Array.isArray(tailPr.toolCalls) ? tailPr.toolCalls : [];
      const tailStepCalls = Array.isArray(tailStep.toolCalls) ? tailStep.toolCalls : [];
      if (
        tailPrCalls.length > 0 ||
        tailStepCalls.length > 0 ||
        /TOOL|RUN_COMMAND|COMMAND_STATUS|VIEW_FILE|WRITE_TO_FILE|REPLACE_FILE|FIND_BY_NAME|GREP_SEARCH|LIST_DIR|ASK_QUESTION/i.test(tailType)
      ) {
        return true;
      }
    }
    return false;
  };

  const flushPendingThoughtsOnly = (idxTag, isEndFlush = false) => {
    if (!turnThoughts.length) {
      turnAssistantIndices = [];
      lastTurnPlannerStep = null;
      lastTurnPlannerStepIdx = -1;
      return;
    }
    const thoughts = turnThoughts.slice();
    if (turnAssistantIndices.length) {
      const lastIdx = turnAssistantIndices[turnAssistantIndices.length - 1];
      clearEarlierTurnThoughts();
      messages[lastIdx].thoughtLabel = '思考过程';
      messages[lastIdx].thoughtText = thoughts.join('\n\n');
      messages[lastIdx].thoughts = thoughts;
      messages[lastIdx].thoughtCount = thoughts.length;
    } else {
      const emptyReplyAnomaly = Boolean(
        isEndFlush === true &&
        sessionTerminal &&
        isPlannerEmptyReplyAnomalyStep(lastTurnPlannerStep) &&
        !hasTrailingBlockingStepAfter(lastTurnPlannerStepIdx)
      );
      messages.push({
        id: `t-think-${idxTag}`,
        role: 'assistant',
        text: '',
        html: '',
        thoughtLabel: '思考过程',
        thoughtText: thoughts.join('\n\n'),
        thoughts,
        thoughtCount: thoughts.length,
        highRisk: false,
        riskText: '',
        ...(emptyReplyAnomaly ? { emptyReplyAnomaly: true } : {})
      });
    }
    turnThoughts = [];
    turnAssistantIndices = [];
    lastTurnPlannerStep = null;
    lastTurnPlannerStepIdx = -1;
  };

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    if (!step || typeof step !== 'object') continue;
    const absIdx = baseOffset + i;
    const type = String(step.type || '');
    if (type === 'CORTEX_STEP_TYPE_USER_INPUT') {
      if (isQueuedTrajectoryUserStep(step)) continue;
      const userText = formatTrajectoryUserInput(step.userInput);
      const attachments = extractTrajectoryUserAttachments(step.userInput);
      if (!userText && !attachments.length) continue;
      const srcInfo = step.metadata?.sourceTrajectoryStepInfo || {};
      const parsedSrcIdx = parseValidRawStepIndex(srcInfo.stepIndex);
      const parsedStepIdx = parsedSrcIdx >= 0 ? parsedSrcIdx : parseValidRawStepIndex(step.stepIndex);
      const resolvedStepIndex = parsedStepIdx >= 0 ? parsedStepIdx : absIdx;
      flushPendingThoughtsOnly(absIdx, false);
      messages.push({
        id: `t-u-${absIdx}`,
        role: 'user',
        text: userText,
        stepIndex: resolvedStepIndex,
        ...(attachments.length ? { attachments } : {})
      });
      continue;
    }
    if (type === 'CORTEX_STEP_TYPE_CHECKPOINT' || /COMPACT|CONTEXT_SUMMARY/i.test(type) || step.checkpoint) {
      flushPendingThoughtsOnly(absIdx, false);
      const lastMsg = messages[messages.length - 1];
      if (!lastMsg || lastMsg.role !== 'system-notice' || lastMsg.noticeKind) {
        messages.push({
          id: `t-compact-${absIdx}`,
          role: 'system-notice',
          text: '✓ 上下文已完成压缩',
          html: ''
        });
      }
      continue;
    }
    if (type === 'CORTEX_STEP_TYPE_SYSTEM_MESSAGE') {
      if (!bodyStepIndices.has(i) && isReadableStopHookSystemStep(step)) {
        const sysText = String(step.systemMessage?.message || '').trim();
        messages.push({
          id: `t-sys-${i}`,
          role: 'system-notice',
          noticeKind: 'stop-hook',
          text: 'Stop hook blocked termination',
          detail: sysText,
          html: ''
        });
      }
      continue;
    }
    if (type === 'CORTEX_STEP_TYPE_ASK_QUESTION' || step.askQuestion) {
      if (!isStepWaitingForUser(step)) {
        const answered = extractAskQuestionAnsweredSummary(step);
        if (answered) {
          messages.push({
            id: `t-ask-done-${i}`,
            role: 'system-notice',
            noticeKind: 'ask-question-answered',
            text: answered.text,
            askAnswers: answered.items,
            html: ''
          });
        }
      }
      continue;
    }
    if (type === 'CORTEX_STEP_TYPE_PLANNER_RESPONSE') {
      if (String(step.status || '').trim() === 'CORTEX_STEP_STATUS_ERROR') continue;
      lastTurnPlannerStep = step;
      lastTurnPlannerStepIdx = i;
      const pr = step.plannerResponse || {};
      const thought = String(pr.thinking || pr.thought || '').trim();
      if (thought) turnThoughts.push(thought);
      const replyRaw = String(pr.modifiedResponse ?? pr.response ?? '').trim();
      if (replyRaw) {
        clearEarlierTurnThoughts();
        const replyText = replyRaw;
        const thoughts = turnThoughts.slice();
        const thoughtText = thoughts.join('\n\n');
        messages.push({
          id: `t-a-${absIdx}`,
          role: 'assistant',
          text: replyText,
          html: lazyHtml ? null : renderSafeMarkdownToHtml(replyText),
          thoughtLabel: thoughtText ? '思考过程' : '',
          thoughtText,
          thoughts,
          thoughtCount: thoughts.length,
          highRisk: false,
          riskText: ''
        });
        turnAssistantIndices.push(messages.length - 1);
      }
    }
  }
  flushPendingThoughtsOnly(endFlushTag, true);
  return messages;
}

function parseStepTimestampMs(step, fallbackMs = 0) {
  const candidates = [
    step?.metadata?.createdAt,
    step?.metadata?.timestamp,
    step?.createdAt,
    step?.timestamp,
    step?.metadata?.updatedAt
  ];
  for (const raw of candidates) {
    if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
      return raw > 1e12 ? raw : raw * 1000;
    }
    if (typeof raw === 'string' && raw.trim()) {
      const ms = Date.parse(raw);
      if (Number.isFinite(ms) && ms > 0) return ms;
    }
  }
  return fallbackMs;
}

function parseToolCallArgsObj(call) {
  const raw = call?.args ?? call?.arguments ?? call?.argumentsJson;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) return raw;
  if (typeof raw === 'string' && raw.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') return parsed;
    } catch {}
  }
  return {};
}

const EXPLICIT_TERMINAL_STEP_STATUSES = new Set([
  'CORTEX_STEP_STATUS_DONE',
  'CORTEX_STEP_STATUS_ERROR',
  'CORTEX_STEP_STATUS_CANCELLED',
  'CORTEX_STEP_STATUS_CANCELED'
]);
const EXPLICIT_ERROR_OR_CANCEL_STEP_STATUSES = new Set([
  'CORTEX_STEP_STATUS_ERROR',
  'CORTEX_STEP_STATUS_CANCELLED',
  'CORTEX_STEP_STATUS_CANCELED'
]);

function isTrackedBgStepConfirmedTerminal(targetStep, tracked, nowMs) {
  if (!targetStep || typeof targetStep !== 'object') return false;
  const stStatus = String(targetStep.status || '').trim();
  if (!stStatus) return false;
  if (tracked?.kind === 'timer') {
    if (EXPLICIT_ERROR_OR_CANCEL_STEP_STATUSES.has(stStatus)) return true;
    const expiresAtMs = Number(tracked?.expiresAtMs || 0);
    if (expiresAtMs > 0 && nowMs >= expiresAtMs && stStatus === 'CORTEX_STEP_STATUS_DONE') {
      return true;
    }
    return false;
  }
  return EXPLICIT_TERMINAL_STEP_STATUSES.has(stStatus);
}

function extractTaskIdsFromSystemMessageStep(step) {
  const ids = new Set();
  if (!step || step.type !== 'CORTEX_STEP_TYPE_SYSTEM_MESSAGE') return ids;
  const sm = step.systemMessage && typeof step.systemMessage === 'object' ? step.systemMessage : {};
  for (const raw of [sm.taskId, sm.scheduleId, sm.sender, step.metadata?.taskId]) {
    const v = String(raw || '').trim();
    if (v) ids.add(v);
  }
  const msg = String(sm.message || sm.text || sm.content || '');
  if (msg) {
    const patterns = [
      /(?:^|[\s[\](,;])sender=([^\s\]\),;"']+)/g,
      /Task id "([^"]+)"/g,
      /(?:^|[\s[\](,;])(?:taskId|task_id|scheduleId|schedule_id)=([^\s\]\),;"']+)/g
    ];
    for (const re of patterns) {
      let m;
      while ((m = re.exec(msg)) !== null) {
        const val = String(m[1] || '').trim();
        if (val) ids.add(val);
      }
    }
  }
  return ids;
}

function isSystemMessageForTask(step, taskId, promptText = '') {
  if (!step || step.type !== 'CORTEX_STEP_TYPE_SYSTEM_MESSAGE') return false;
  const sm = step.systemMessage && typeof step.systemMessage === 'object' ? step.systemMessage : {};
  const msg = String(sm.message || sm.text || sm.content || '');
  const foundIds = extractTaskIdsFromSystemMessageStep(step);
  const realTid = String(taskId || '').trim();
  const isSyntheticTid = !realTid || /^(?:sched|cmd|step)-/.test(realTid);
  if (!isSyntheticTid) {
    // 具备真实任务 ID 时仅做精确 ID 匹配，严禁前缀误匹配或回退 prompt 文本
    return foundIds.has(realTid);
  }
  // 缺失真实任务 ID 时，若消息已携带其他明确任务 ID 则直接排除；否则再走 prompt 兜底
  if (foundIds.size > 0) return false;
  const cleanPrompt = String(promptText || '').trim();
  if (cleanPrompt && msg && msg.includes(cleanPrompt) && /\[Message\]|timer|schedule|cron|triggered|fired|expired|completed/i.test(msg)) {
    return true;
  }
  return false;
}

function hasTerminalSignalForTaskInSteps(steps, taskId, promptText = '') {
  if (!Array.isArray(steps) || !steps.length) return false;
  const realTid = String(taskId || '').trim();
  for (const st of steps) {
    if (!st || typeof st !== 'object') continue;
    if (isSystemMessageForTask(st, realTid, promptText)) return true;
    const calls = [
      ...(Array.isArray(st.plannerResponse?.toolCalls) ? st.plannerResponse.toolCalls : []),
      ...(Array.isArray(st.toolCalls) ? st.toolCalls : [])
    ];
    for (const c of calls) {
      if (!c || typeof c !== 'object') continue;
      const name = String(c.name || c.toolName || '').trim().replace(/^default_api:/i, '').toLowerCase();
      const args = parseToolCallArgsObj(c);
      const resObj = (c.result && typeof c.result === 'object') ? c.result : {};
      if (name === 'manage_task') {
        const act = String(args.Action ?? args.action ?? '').trim().toLowerCase();
        const tid = String(args.TaskId ?? args.taskId ?? '').trim();
        if (act === 'kill' && realTid && tid === realTid) return true;
      } else if (name === 'command_status') {
        const tid = String(args.CommandId ?? args.commandId ?? args.TaskId ?? args.taskId ?? '').trim();
        const stStr = String(resObj.Status ?? resObj.status ?? '').trim().toUpperCase();
        if (realTid && tid === realTid && (stStr === 'DONE' || stStr === 'COMPLETED' || stStr === 'ERROR')) return true;
      }
    }
  }
  return false;
}

function extractSubagentsAndTasksFromSteps(steps, options = {}) {
  const nowMs = Number(options.nowMs) > 0 ? Number(options.nowMs) : Date.now();
  const stepOffset = Number.isInteger(Number(options.stepOffset)) && Number(options.stepOffset) >= 0
    ? Number(options.stepOffset)
    : 0;
  if (!Array.isArray(steps) || !steps.length) {
    return { subagentHints: [], backgroundTasks: [] };
  }
  const subagentHints = [];
  const tasksById = new Map();
  const toolCallIdToTaskKey = new Map();
  const taskList = [];
  let seq = 0;

  const replaceOrUpsertTask = (rec, linkedToolCallId = '') => {
    const key = String(rec.taskId || '').trim() || `step-${rec.stepIndex}-${seq++}`;
    const linkId = String(linkedToolCallId || '').trim();
    if (linkId && linkId !== key) {
      const oldKey = toolCallIdToTaskKey.get(linkId) || (tasksById.has(linkId) ? linkId : '');
      if (oldKey && oldKey !== key && tasksById.has(oldKey)) {
        const oldEntry = tasksById.get(oldKey);
        tasksById.delete(oldKey);
        if (tasksById.has(key)) {
          const existingTarget = tasksById.get(key);
          Object.assign(existingTarget, rec, { taskId: key, fromToolCall: false });
          const oldIdx = taskList.indexOf(oldEntry);
          if (oldIdx >= 0) taskList.splice(oldIdx, 1);
        } else {
          Object.assign(oldEntry, rec, { taskId: key, fromToolCall: false });
          tasksById.set(key, oldEntry);
        }
        toolCallIdToTaskKey.set(linkId, key);
        return;
      }
      toolCallIdToTaskKey.set(linkId, key);
    }
    const prev = tasksById.get(key);
    if (prev) {
      Object.assign(prev, rec, { taskId: key });
    } else {
      const entry = { ...rec, taskId: key };
      tasksById.set(key, entry);
      taskList.push(entry);
    }
  };

  for (let i = 0; i < steps.length; i++) {
    const step = steps[i];
    if (!step || typeof step !== 'object') continue;
    const absStepIndex = stepOffset + i;
    const type = String(step.type || '').trim();
    const stepStatus = String(step.status || '').trim();
    const isStepActive = stepStatus === 'CORTEX_STEP_STATUS_RUNNING' || stepStatus === 'CORTEX_STEP_STATUS_WAITING';
    const isStepError = stepStatus === 'CORTEX_STEP_STATUS_ERROR';
    const isStepCancelled = stepStatus === 'CORTEX_STEP_STATUS_CANCELLED' || stepStatus === 'CORTEX_STEP_STATUS_CANCELED';
    const startedAtMs = parseIsoTimestampMs(step.metadata?.startedAt) || parseStepTimestampMs(step, 0);

    // 1. 直接子代理/调度/命令步骤字段
    if (type === 'CORTEX_STEP_TYPE_SUBAGENT' || step.subagent) {
      const sa = step.subagent || {};
      const subCid = String(sa.conversationId || sa.cascadeId || sa.id || '').trim();
      subagentHints.push({
        id: subCid,
        role: String(sa.role || sa.typeName || '').trim(),
        typeName: String(sa.typeName || '').trim(),
        prompt: String(sa.prompt || '').trim().slice(0, 140),
        status: isStepActive ? 'running' : (isStepError ? 'error' : 'idle'),
        stepIndex: i,
        absStepIndex,
        updatedAt: startedAtMs || nowMs
      });
    }

    if (type === 'CORTEX_STEP_TYPE_SCHEDULE' || step.schedule) {
      const sc = step.schedule || {};
      const metaToolCall = step.metadata?.toolCall && typeof step.metadata.toolCall === 'object' ? step.metadata.toolCall : null;
      const metaArgs = metaToolCall ? parseToolCallArgsObj(metaToolCall) : {};
      const dur = Number(sc.durationSeconds || sc.DurationSeconds || metaArgs.DurationSeconds || metaArgs.durationSeconds || 0) || 0;
      const cronExpr = String(sc.cronExpression || sc.CronExpression || metaArgs.CronExpression || metaArgs.cronExpression || '').trim();
      const maxIter = Number(sc.maxIterations || sc.MaxIterations || metaArgs.MaxIterations || metaArgs.maxIterations || 0) || 0;
      const isDaemonSched = Boolean(sc.isDaemon || sc.IsDaemon || metaArgs.IsDaemon || metaArgs.isDaemon);
      const promptTxt = String(sc.prompt || sc.Prompt || metaArgs.Prompt || metaArgs.prompt || '').trim();
      const expiresAtMs = (dur > 0 && startedAtMs > 0) ? (startedAtMs + dur * 1000) : 0;
      const td = step.taskDetails && typeof step.taskDetails === 'object' ? step.taskDetails : null;
      const tid = String(td?.id || sc.taskId || sc.id || step.metadata?.taskId || metaToolCall?.id || `sched-${absStepIndex}`).trim();
      const hasLinkedTerminalWakeup = steps.slice(i + 1).some((s) => isSystemMessageForTask(s, tid, promptTxt));
      const isDoneByTime = Boolean(!cronExpr && expiresAtMs > 0 && nowMs >= expiresAtMs && !isStepActive);
      const kind = cronExpr ? 'cron' : 'timer';
      const isRunningSched = !isStepError && !isStepCancelled && !isDoneByTime && !hasLinkedTerminalWakeup && Boolean(
        isStepActive || cronExpr || (expiresAtMs > nowMs)
      );
      const blockingBackground = Boolean(
        kind === 'timer' &&
        !isDaemonSched &&
        !isStepError &&
        !isStepCancelled &&
        !hasLinkedTerminalWakeup &&
        (isStepActive || (expiresAtMs > nowMs))
      );
      replaceOrUpsertTask({
        taskId: tid,
        kind,
        title: String(td?.title || promptTxt || (cronExpr ? `周期调度 ${cronExpr}` : `定时任务 ${dur}s`)).trim().slice(0, 100),
        prompt: promptTxt.slice(0, 200),
        durationSeconds: dur,
        cronExpression: cronExpr,
        maxIterations: maxIter,
        isDaemon: isDaemonSched,
        blockingBackground,
        startedAtMs,
        expiresAtMs,
        status: isStepError ? 'error' : (isStepCancelled ? 'killed' : (isRunningSched ? 'running' : 'done')),
        stepIndex: i,
        absStepIndex
      }, String(metaToolCall?.id || '').trim());
    }

    if (type === 'CORTEX_STEP_TYPE_RUN_COMMAND' || step.runCommand) {
      const rc = step.runCommand || {};
      const td = step.taskDetails && typeof step.taskDetails === 'object' ? step.taskDetails : null;
      const metaToolCall = step.metadata?.toolCall && typeof step.metadata.toolCall === 'object' ? step.metadata.toolCall : null;
      const metaArgs = metaToolCall ? parseToolCallArgsObj(metaToolCall) : {};
      const cmd = String(rc.command || rc.CommandLine || rc.commandLine || metaArgs.CommandLine || metaArgs.command || '').trim();
      const summary = String(td?.title || rc.toolSummary || rc.summary || metaArgs.toolSummary || metaArgs.summary || cmd).trim().slice(0, 100);
      const isDaemon = Boolean(rc.isDaemon || rc.IsDaemon || metaArgs.IsDaemon || metaArgs.isDaemon);
      const notifyTimeout = Number(
        rc.notificationTimeoutSeconds || rc.NotificationTimeoutSeconds ||
        metaArgs.NotificationTimeoutSeconds || metaArgs.notificationTimeoutSeconds || 0
      ) || 0;
      const cmdId = String(td?.id || rc.commandId || rc.taskId || step.metadata?.taskId || metaToolCall?.id || '').trim();
      const movedToBackgroundAt = String(td?.movedToBackgroundAt || '').trim();
      const looksBackground = Boolean(isDaemon || isStepActive || movedToBackgroundAt || td?.id || notifyTimeout > 0 || (cmdId && !stepStatus));
      if (looksBackground && (cmd || summary)) {
        const expiresAtMs = (!isDaemon && notifyTimeout > 0 && startedAtMs > 0) ? (startedAtMs + notifyTimeout * 1000) : 0;
        const blockingBackground = Boolean(!isDaemon && isStepActive);
        replaceOrUpsertTask({
          taskId: cmdId || `cmd-${absStepIndex}`,
          kind: isDaemon ? 'daemon' : 'command',
          title: summary || '后台命令',
          command: cmd.slice(0, 200),
          durationSeconds: notifyTimeout,
          cronExpression: '',
          isDaemon,
          movedToBackgroundAt,
          blockingBackground,
          startedAtMs,
          expiresAtMs,
          status: isStepError ? 'error' : (isStepCancelled ? 'killed' : ((isStepActive || isDaemon) ? 'running' : 'done')),
          stepIndex: i,
          absStepIndex
        }, String(metaToolCall?.id || '').trim());
      }
    }

    // 2. plannerResponse.toolCalls / step.toolCalls 内的 invoke_subagent / schedule / run_command / manage_task
    const toolCalls = [
      ...(Array.isArray(step.plannerResponse?.toolCalls) ? step.plannerResponse.toolCalls : []),
      ...(Array.isArray(step.toolCalls) ? step.toolCalls : [])
    ];
    for (const call of toolCalls) {
      if (!call || typeof call !== 'object') continue;
      const rawName = String(call.name || call.toolName || '').trim();
      const toolName = rawName.replace(/^default_api:/i, '').toLowerCase();
      const args = parseToolCallArgsObj(call);
      const resObj = (call.result && typeof call.result === 'object') ? call.result : {};
      const callTid = String(call.taskId || resObj.taskId || resObj.TaskId || call.id || '').trim();

      if (toolName === 'invoke_subagent') {
        const subCid = String(resObj.conversationId || resObj.id || args.conversationId || '').trim();
        subagentHints.push({
          id: subCid,
          role: String(args.Role || args.role || args.TypeName || args.typeName || '').trim(),
          typeName: String(args.TypeName || args.typeName || '').trim(),
          prompt: String(args.Prompt || args.prompt || '').trim().slice(0, 140),
          status: isStepActive ? 'running' : (isStepError ? 'error' : 'idle'),
          stepIndex: i,
          absStepIndex,
          updatedAt: startedAtMs || nowMs
        });
      } else if (toolName === 'schedule') {
        if (callTid && toolCallIdToTaskKey.has(callTid)) continue;
        const dur = Number(args.DurationSeconds ?? args.durationSeconds ?? 0) || 0;
        const cronExpr = String(args.CronExpression ?? args.cronExpression ?? '').trim();
        const maxIter = Number(args.MaxIterations ?? args.maxIterations ?? 0) || 0;
        const isDaemonCron = Boolean(args.IsDaemon ?? args.isDaemon);
        const promptTxt = String(args.Prompt ?? args.prompt ?? '').trim();
        const expiresAtMs = (dur > 0 && startedAtMs > 0) ? (startedAtMs + dur * 1000) : 0;
        const taskKey = callTid || `sched-${absStepIndex}-${seq++}`;
        const hasLinkedTerminalWakeup = steps.slice(i + 1).some((s) => isSystemMessageForTask(s, taskKey, promptTxt));
        const isDoneByTime = Boolean(!cronExpr && expiresAtMs > 0 && nowMs >= expiresAtMs && !isStepActive);
        const kind = cronExpr ? 'cron' : 'timer';
        const isRunningSched = !isStepError && !isDoneByTime && !hasLinkedTerminalWakeup && Boolean(
          isStepActive || cronExpr || (expiresAtMs > nowMs)
        );
        replaceOrUpsertTask({
          taskId: taskKey,
          kind,
          title: promptTxt ? promptTxt.slice(0, 100) : (cronExpr ? `周期调度 ${cronExpr}` : `定时任务 ${dur}s`),
          prompt: promptTxt.slice(0, 200),
          durationSeconds: dur,
          cronExpression: cronExpr,
          maxIterations: maxIter,
          isDaemon: isDaemonCron,
          blockingBackground: Boolean(kind === 'timer' && !isDaemonCron && !isStepError && !hasLinkedTerminalWakeup && expiresAtMs > nowMs),
          fromToolCall: true,
          startedAtMs,
          expiresAtMs,
          status: isStepError ? 'error' : (isRunningSched ? 'running' : 'done'),
          stepIndex: i,
          absStepIndex
        });
        if (callTid) toolCallIdToTaskKey.set(callTid, taskKey);
      } else if (toolName === 'run_command') {
        if (callTid && toolCallIdToTaskKey.has(callTid)) continue;
        const cmd = String(args.CommandLine ?? args.command ?? '').trim();
        const summary = String(args.toolSummary ?? args.summary ?? cmd).trim().slice(0, 100);
        const isDaemon = Boolean(args.IsDaemon ?? args.isDaemon);
        const notifyTimeout = Number(args.NotificationTimeoutSeconds ?? args.notificationTimeoutSeconds ?? 0) || 0;
        if (isDaemon || notifyTimeout > 0) {
          const expiresAtMs = (!isDaemon && notifyTimeout > 0 && startedAtMs > 0) ? (startedAtMs + notifyTimeout * 1000) : 0;
          const taskKey = callTid || `cmd-${absStepIndex}-${seq++}`;
          replaceOrUpsertTask({
            taskId: taskKey,
            kind: isDaemon ? 'daemon' : 'command',
            title: summary || '后台命令',
            command: cmd.slice(0, 200),
            durationSeconds: notifyTimeout,
            cronExpression: '',
            isDaemon,
            blockingBackground: false,
            fromToolCall: true,
            startedAtMs,
            expiresAtMs,
            status: isStepError ? 'error' : (isDaemon ? 'running' : 'done'),
            stepIndex: i,
            absStepIndex
          });
          if (callTid) toolCallIdToTaskKey.set(callTid, taskKey);
        }
      } else if (toolName === 'manage_task') {
        const act = String(args.Action ?? args.action ?? '').trim().toLowerCase();
        const targetTid = String(args.TaskId ?? args.taskId ?? '').trim();
        const resolvedKey = toolCallIdToTaskKey.get(targetTid) || targetTid;
        if (act === 'kill' && resolvedKey && tasksById.has(resolvedKey)) {
          const killedTask = tasksById.get(resolvedKey);
          killedTask.status = 'killed';
          killedTask.blockingBackground = false;
        }
      } else if (toolName === 'command_status') {
        const targetTid = String(args.CommandId ?? args.commandId ?? args.TaskId ?? args.taskId ?? '').trim();
        const resolvedKey = toolCallIdToTaskKey.get(targetTid) || targetTid;
        const stStr = String(resObj.Status ?? resObj.status ?? '').trim().toUpperCase();
        if (resolvedKey && tasksById.has(resolvedKey) && (stStr === 'DONE' || stStr === 'COMPLETED' || stStr === 'ERROR')) {
          const doneTask = tasksById.get(resolvedKey);
          doneTask.status = stStr === 'ERROR' ? 'error' : 'done';
          doneTask.blockingBackground = false;
        }
      }
    }
  }

  taskList.sort((a, b) => {
    const ar = a.status === 'running' ? 0 : 1;
    const br = b.status === 'running' ? 0 : 1;
    if (ar !== br) return ar - br;
    return (Number(b.startedAtMs) || 0) - (Number(a.startedAtMs) || 0) || (b.stepIndex - a.stepIndex);
  });

  return {
    subagentHints: subagentHints.slice(0, 30),
    backgroundTasks: taskList.slice(0, 30)
  };
}

function inspectTrajectoryTailActivity(steps, options = {}) {
  const result = {
    hasWaitingStep: false,
    hasActiveBgTask: false,
    activeBgTaskTitle: '',
    activeBgTasks: [],
    hasRecentSubagentHandoff: false,
    isPostHookRunning: false,
    pendingPostHookCheck: false
  };
  if (!Array.isArray(steps) || !steps.length) return result;

  const nowMs = Number(options.nowMs) > 0 ? Number(options.nowMs) : Date.now();
  const postHookDelayMs = Number(options.postHookDelayMs) >= 0 ? Number(options.postHookDelayMs) : 2000;
  const stepOffset = Number.isInteger(Number(options.stepOffset)) && Number(options.stepOffset) >= 0
    ? Number(options.stepOffset)
    : 0;
  const trajStatus = String(options.trajStatus || '').trim();

  result.hasWaitingStep = steps.some((st) => isStepWaitingForUser(st));

  const extracted = extractSubagentsAndTasksFromSteps(steps, { nowMs, stepOffset });
  const activeBgList = (extracted.backgroundTasks || []).filter(
    (t) => t && t.status === 'running' && t.blockingBackground === true && !t.isDaemon && t.kind !== 'cron'
  );
  if (activeBgList.length > 0) {
    result.hasActiveBgTask = true;
    result.activeBgTaskTitle = String(activeBgList[0].title || '').trim().slice(0, 100);
    result.activeBgTasks = activeBgList.map((t) => ({
      taskId: String(t.taskId || '').trim(),
      title: String(t.title || '').trim().slice(0, 100),
      prompt: String(t.prompt || '').trim().slice(0, 200),
      kind: String(t.kind || 'command'),
      absStepIndex: Number.isInteger(Number(t.absStepIndex)) ? Number(t.absStepIndex) : (stepOffset + Number(t.stepIndex || 0)),
      expiresAtMs: Number(t.expiresAtMs || 0)
    }));
  }

  let boundaryIdx = -1;
  for (let i = steps.length - 1; i >= 0; i--) {
    const t = String(steps[i]?.type || '').trim();
    if (t === 'CORTEX_STEP_TYPE_USER_INPUT' || t === 'CORTEX_STEP_TYPE_SYSTEM_MESSAGE') {
      boundaryIdx = i;
      break;
    }
  }
  for (let i = boundaryIdx + 1; i < steps.length; i++) {
    const st = steps[i];
    if (!st || typeof st !== 'object') continue;
    const calls = [
      ...(Array.isArray(st.plannerResponse?.toolCalls) ? st.plannerResponse.toolCalls : []),
      ...(Array.isArray(st.toolCalls) ? st.toolCalls : [])
    ];
    for (const c of calls) {
      const name = String(c?.name || c?.toolName || '').trim().replace(/^default_api:/i, '').toLowerCase();
      if (name === 'invoke_subagent' || name === 'send_message') {
        result.hasRecentSubagentHandoff = true;
        break;
      }
    }
    if (result.hasRecentSubagentHandoff) break;
  }

  if (trajStatus === 'CASCADE_RUN_STATUS_RUNNING' && !result.hasWaitingStep) {
    const hasAnyActiveStep = steps.some((st) => {
      const s = String(st?.status || '').trim();
      return /RUNNING|GENERATING|PENDING|WAITING/i.test(s);
    });
    if (!hasAnyActiveStep) {
      const last = steps[steps.length - 1];
      const lastType = String(last?.type || '').trim();
      const lastStatus = String(last?.status || '').trim();
      const lastCalls = Array.isArray(last?.plannerResponse?.toolCalls) ? last.plannerResponse.toolCalls : [];
      if (lastType === 'CORTEX_STEP_TYPE_PLANNER_RESPONSE' && lastStatus === 'CORTEX_STEP_STATUS_DONE' && lastCalls.length === 0) {
        const doneMs = parseIsoTimestampMs(last?.metadata?.completedAt) || parseStepTimestampMs(last, 0);
        if (doneMs > 0) {
          const elapsed = nowMs - doneMs;
          if (elapsed >= postHookDelayMs) {
            result.isPostHookRunning = true;
          } else {
            result.pendingPostHookCheck = true;
          }
        }
      }
    }
  }

  return result;
}

function mergeSubagentsWithHints(catalogSubagents = [], hints = []) {
  const base = Array.isArray(catalogSubagents) ? catalogSubagents.map((s) => ({ ...s })) : [];
  const byId = new Map(base.filter((s) => s && s.id).map((s) => [s.id, s]));
  const hintList = Array.isArray(hints) ? hints : [];
  for (const h of hintList) {
    if (!h) continue;
    if (h.id && byId.has(h.id)) {
      const target = byId.get(h.id);
      if (h.role && !target.role) target.role = h.role;
      if (h.prompt && !target.prompt) target.prompt = h.prompt;
      continue;
    }
    if (h.role) {
      const match = base.find((s) => s && !s.prompt && (s.role === h.role || (s.title && s.title.includes(h.role))));
      if (match) {
        match.prompt = h.prompt || '';
        if (!match.role) match.role = h.role;
      }
    }
  }
  return base;
}

  const MAX_RENDERED_HTML_ENTRIES = 200;
  const MAX_RENDERED_HTML_BYTES = 4 * 1024 * 1024;
  const renderedHtmlCache = new Map();
  let renderedHtmlCacheBytes = 0;

  function touchRenderedHtmlCache(key, html) {
    if (!key) return;
    const nextBytes = Buffer.byteLength(String(html || ''), 'utf8');
    const prev = renderedHtmlCache.get(key);
    if (prev) {
      renderedHtmlCacheBytes = Math.max(0, renderedHtmlCacheBytes - (prev.bytes || 0));
      renderedHtmlCache.delete(key);
    }
    if (nextBytes > 512 * 1024) return;
    renderedHtmlCache.set(key, { html, bytes: nextBytes });
    renderedHtmlCacheBytes += nextBytes;
    while (renderedHtmlCache.size > MAX_RENDERED_HTML_ENTRIES || renderedHtmlCacheBytes > MAX_RENDERED_HTML_BYTES) {
      const oldestKey = renderedHtmlCache.keys().next().value;
      if (oldestKey === undefined) break;
      const oldVal = renderedHtmlCache.get(oldestKey);
      renderedHtmlCacheBytes = Math.max(0, renderedHtmlCacheBytes - (oldVal?.bytes || 0));
      renderedHtmlCache.delete(oldestKey);
    }
  }

function ensureMessagesHtmlRendered(msgs, _sourceList = null) {
  if (!Array.isArray(msgs)) return [];
  return msgs.map((m) => {
    if (!m || m.role !== 'assistant' || m.html !== null) return m;
    const rawText = String(m.text || '');
    if (!rawText) return { ...m, html: '' };
    const textHash = crypto.createHash('sha1').update(rawText).digest('hex').slice(0, 12);
    const cacheKey = `${String(m.id || '')}|${rawText.length}|${textHash}`;
    const cached = renderedHtmlCache.get(cacheKey);
    if (cached) {
      renderedHtmlCache.delete(cacheKey);
      renderedHtmlCache.set(cacheKey, cached);
      return { ...m, html: cached.html };
    }
    const html = renderSafeMarkdownToHtml(rawText);
    touchRenderedHtmlCache(cacheKey, html);
    return { ...m, html };
  });
}

function normMsgPrefix(text) {
  return String(text || '').replace(/\s+/g, ' ').trim().slice(0, 80);
}

function stripTablePipesAndDelims(text, frozen, sentinel) {
  const TABLE_DELIM_RE = /^[ \t]*\|?(?:[ \t]*:?-{3,}:?[ \t]*\|)+[ \t]*:?-{3,}:?[ \t]*\|?[ \t]*$/;
  const SINGLE_COL_TABLE_DELIM_RE = /^[ \t]*\|[ \t]*:?-{3,}:?[ \t]*\|[ \t]*$/;
  const lines = String(text || '').split('\n');
  const isDelim = new Array(lines.length).fill(false);
  const isTableRow = new Array(lines.length).fill(false);

  for (let i = 1; i < lines.length; i++) {
    const line = lines[i];
    if (!TABLE_DELIM_RE.test(line) && !SINGLE_COL_TABLE_DELIM_RE.test(line)) continue;
    if (!lines[i - 1].includes('|')) continue;
    isDelim[i] = true;
    isTableRow[i - 1] = true;
    for (let j = i + 1; j < lines.length; j++) {
      const row = lines[j];
      if (!row.trim() || !row.includes('|')) break;
      isTableRow[j] = true;
    }
  }

  const placeholderRe = (Array.isArray(frozen) && sentinel)
    ? new RegExp(`${sentinel}(\\d+)${sentinel}`, 'g')
    : null;

  for (let i = 0; i < lines.length; i++) {
    if (isDelim[i]) {
      lines[i] = '';
    } else if (isTableRow[i]) {
      lines[i] = lines[i].replace(/\|/g, ' ');
      if (placeholderRe) {
        lines[i].replace(placeholderRe, (_m, idxStr) => {
          const idx = Number(idxStr);
          if (typeof frozen[idx] === 'string') {
            frozen[idx] = frozen[idx].replace(/\\\|/g, '|');
          }
          return '';
        });
      }
    }
  }
  return lines.join('\n');
}

function normPlainMatchText(text) {
  let s = String(text || '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u200b-\u200d\ufeff]/g, '');
  if (!s.trim()) return '';

  let sentinel = '\u0000';
  while (s.includes(sentinel)) sentinel += '\u0001';
  const frozen = [];
  const freeze = (val) => {
    const idx = frozen.length;
    frozen.push(String(val));
    return `${sentinel}${idx}${sentinel}`;
  };

  // 1. 冻结围栏代码块正文（支持流式未闭合围栏），避免内部被后续 Markdown 正则破坏
  const rawLines = s.split('\n');
  const fenceOut = [];
  let inFence = null;
  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];
    if (!inFence) {
      const fm = line.match(/^[ \t]*(`{3,}|~{3,})(.*)$/);
      if (fm && (fm[1][0] !== '`' || !fm[2].includes('`'))) {
        inFence = { ch: fm[1][0], len: fm[1].length, body: [] };
        continue;
      }
      fenceOut.push(line);
    } else {
      const cm = line.match(/^[ \t]*(`{3,}|~{3,})[ \t]*$/);
      if (cm && cm[1][0] === inFence.ch && cm[1].length >= inFence.len) {
        fenceOut.push(freeze(inFence.body.join('\n')));
        inFence = null;
      } else {
        inFence.body.push(line);
      }
    }
  }
  if (inFence) {
    fenceOut.push(freeze(inFence.body.join('\n')));
  }
  s = fenceOut.join('\n');

  // 2. 冻结行内代码正文（兼容多反引号与文末流式未闭合反引号）
  s = s.replace(/(?<![`\\])(`+)(?!`)([\s\S]*?)(?<!`)\1(?!`)/g, (_m, _ticks, inner) => {
    let code = inner;
    if (code.length >= 2 && code.startsWith(' ') && code.endsWith(' ') && /[^ ]/.test(code)) {
      code = code.slice(1, -1);
    }
    return freeze(code);
  });
  s = s.replace(/(?<![`\\])(`+)(?!`)([^`\n]*)$/, (_m, _ticks, inner) => freeze(inner));

  // 3. 剥离引用链接定义与引用/GitHub Alert 前缀
  s = s.replace(/^[ \t]*\[[^\]]+\]:[ \t]*\S+.*$/gm, '');
  for (let i = 0; i < 2; i++) {
    s = s.replace(/^[ \t]*(?:>[ \t]*)+(?:\[!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*)?/gim, '');
  }

  // 4. 冻结 Markdown 反斜杠转义字符，防止还原后被链接/标题/强调规则误改写
  s = s.replace(/\\([\\`*_{}[\]()#+\-.!>|~$])/g, (_m, ch) => freeze(ch));

  // 5. 仅对确认 GFM 表格块剥离列竖线与对齐分隔行，保留代码/非表格竖线
  s = stripTablePipesAndDelims(s, frozen, sentinel);

  // 6. 仅对非冻结 Markdown 骨架执行常规语法剥离
  for (let i = 0; i < 3; i++) {
    const next = s.replace(
      /!?\[((?:[^\[\]]|\[[^\[\]]*\])*)\]\((?:<[^>\n]+>|(?:[^()\s]|\([^()\s]*\))+)(?:\s+(?:"[^"]*"|'[^']*'))?\)/g,
      '$1'
    );
    if (next === s) break;
    s = next;
  }
  s = s.replace(/(?<![\w$])!?\[((?:[^\[\]]|\[[^\[\]]*\])*)\]\[[^\]\n]*\]/g, '$1');
  s = s.replace(/<(https?:\/\/[^>\s]+|file:\/\/[^>\s]+|mailto:[^>\s]+)>/gi, '$1');
  s = s.replace(/<br\s*\/?>/gi, ' ');
  // 剥离常见安全内联排版 HTML 标签（严格限定白名单与合法属性语法，避免误伤 a<i && j>b、TypeScript 泛型 <T> 或正文 <tag>）
  s = s.replace(/<\/?(?:b|i|u)\s*\/?>/gi, '');
  s = s.replace(/<\/?(?:kbd|sub|sup|del|ins|strong|em|mark|small|span)(?:\s+[a-z][a-z0-9-]*(?:\s*=\s*(?:"[^"\n]*"|'[^'\n]*'|[^\s"'=<>`]+))?)*\s*\/?>/gi, '');
  // 解码非冻结区（代码外）的常见 HTML 实体，与桌面端 DOM 渲染文本对齐
  s = s.replace(/&(?:amp|lt|gt|quot|apos|nbsp|#39|#x27);/gi, (ent) => {
    const lower = ent.toLowerCase();
    if (lower === '&amp;') return '&';
    if (lower === '&lt;') return '<';
    if (lower === '&gt;') return '>';
    if (lower === '&quot;') return '"';
    if (lower === '&apos;' || lower === '&#39;' || lower === '&#x27;') return "'";
    if (lower === '&nbsp;') return ' ';
    return ent;
  });
  // 剥离块级（含标准多行 $$\n...\n$$ 与单行 $$...$$）与行内 KaTeX 数学定界符（反斜杠转义 \$ 与代码块已在第 1-4 步冻结，且严格避开货币金额与变量名）
  s = s.replace(/^[ \t]*\$\$[ \t]*\n((?:(?![ \t]*\$\$[ \t]*$)(?!\s*$)[^$\n]+\n)+)[ \t]*\$\$[ \t]*$/gm, '$1');
  s = s.replace(/\$\$(?!\s)((?:[^$\n]*?[^\s$])|[^$\s])\$\$/g, '$1');
  s = s.replace(
    /(^|[^\\$\w])\$(?!\s)(?!\d+(?:[.,]\d+)?(?:\s|$))([A-Za-z0-9_\\^{}()[\]+\-*/=.,:;<>|!?' \t]+?)(?<!\s)\$(?![A-Za-z0-9_])/g,
    (full, prefix, inner) => (/[A-Za-z\\=+\-*/^_{}]/.test(inner) ? (prefix + inner) : full)
  );
  s = s.replace(/^[ \t]*(?:={3,}|-{3,}|(?:\*[ \t]*){3,}|(?:_[ \t]*){3,})[ \t]*$/gm, '');
  s = s.replace(/^[ \t]*#{1,6}[ \t]+([^\n]*?)(?:[ \t]+#+)?[ \t]*$/gm, '$1');
  s = s.replace(/^[ \t]*(?:[-*+]|\d{1,3}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?/gm, '');
  s = s.replace(/^[ \t]*\[[ xX]\][ \t]+/gm, '');
  s = s.replace(/(^|[^\\\w)\]])\*\*\*(?!\s)((?:[^*\n]*?[^\s*])|[^*\s])\*\*\*(?=$|[^\\\w(\[])/g, '$1$2');
  for (let i = 0; i < 2; i++) {
    s = s.replace(/(^|[^\\\w)\]])\*\*(?!\s)((?:[^*\n]*?[^\s*])|[^*\s])\*\*(?=$|[^\\\w(\[])/g, '$1$2');
  }
  s = s.replace(/(^|\n|[ \t]|[\u4e00-\u9fff\u3000-\u303f\uff00-\uffef])\*\*(?=[^\s*][^*\n]*$)/, '$1');
  for (let i = 0; i < 2; i++) {
    s = s.replace(/(^|[^\\\w)\]])~~(?!\s)((?:[^~\n]*?[^\s~])|[^~\s])~~(?=$|[^\\\w(\[])/g, '$1$2');
  }
  for (let i = 0; i < 2; i++) {
    s = s.replace(/(^|[^\w])__([^_\n]+?)__(?=$|[^\w])/g, '$1$2');
  }
  for (let i = 0; i < 2; i++) {
    s = s.replace(/(^|[^*\\\w)\]\n])\*(?!\s)((?:[^*\n]*?[^\s*])|[^*\s])\*(?!\*)(?=$|[^\\\w(\[])/g, '$1$2');
  }
  for (let i = 0; i < 2; i++) {
    s = s.replace(/(^|[^\w])_(?!\s)((?:[^_\n]*?[^\s_])|[^_\s])_(?=$|[^\w])/g, '$1$2');
  }

  // 7. 还原全部冻结代码与转义文本并折叠空白
  const restoreRe = new RegExp(`${sentinel}(\\d+)${sentinel}`, 'g');
  s = s.replace(restoreRe, (_m, idxStr) => frozen[Number(idxStr)] ?? '');
  return s.replace(/\s+/g, ' ').trim();
}

function normDomPlainText(text) {
  return String(text || '')
    .replace(/\r\n?/g, '\n')
    .replace(/[\u200b-\u200d\ufeff]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripUserMediaMarkers(text) {
  return String(text || '')
    .replace(/\r\n?/g, '\n')
    .replace(/(?:\s*\[附带\s*\d+\s*张图片\]|\s*\[图片附件\]|\s*\[图片\s*×\d+\])+$/g, '')
    .trim();
}

function compactDomKey(text, options = {}) {
  const raw = options.stripUserMediaSuffix ? stripUserMediaMarkers(text) : String(text || '');
  return normDomPlainText(raw).replace(/\s+/g, '').toLowerCase();
}

function compactBaseKey(text, options = {}) {
  const raw = options.stripUserMediaSuffix ? stripUserMediaMarkers(text) : String(text || '');
  const compact = normPlainMatchText(raw).replace(/\s+/g, '').toLowerCase();
  if (compact) return compact;
  return raw.replace(/\s+/g, '').toLowerCase();
}

function stripTrailingEllipsis(s) {
  return String(s || '').replace(/(?:\.{3,}|…+)$/g, '');
}

const DOM_UI_CHROME_TOKEN = '(?:'
  + '(?:(?:javascript|typescript|python|bash|shell|zsh|sh|json|yaml|yml|html|css|scss|less|sql|golang|go|rust|java|cpp|c\\+\\+|csharp|c#|ruby|php|swift|kotlin|markdown|md|xml|toml|ini|diff|plaintext|text|txt|jsx|tsx|js|ts|py|rb|rs|cs|mermaid)?(?:copycode|copied|copy|复制代码|已复制|复制))'
  + '|(?:important|warning|caution|note|tip)'
  + '|(?:重要提示|提示信息|注意事项|警告提示)'
  + ')';
const DOM_UI_CHROME_STRICT_RE = new RegExp(`^(?:${DOM_UI_CHROME_TOKEN}[:：·•\\-|]*)+$`);
const DOM_UI_CHROME_COPY_ONLY_RE = /^(?:(?:copycode|copied|copy|复制代码|已复制|复制)[:：·•\-|]*)+$/;
const DOM_ALERT_CHROME_BY_TYPE = {
  note: /^(?:(?:note|提示信息)[:：·•\-|]*)+$/,
  tip: /^(?:(?:tip|提示信息)[:：·•\-|]*)+$/,
  important: /^(?:(?:important|重要提示|提示信息)[:：·•\-|]*)+$/,
  warning: /^(?:(?:warning|注意事项|警告提示)[:：·•\-|]*)+$/,
  caution: /^(?:(?:caution|注意事项|警告提示)[:：·•\-|]*)+$/
};

function buildBaseChromeSlots(markdownText) {
  const slots = new Map();
  const addSlot = (pos, slot) => {
    if (!Number.isInteger(pos) || pos < 0) return;
    let list = slots.get(pos);
    if (!list) {
      list = [];
      slots.set(pos, list);
    }
    list.push(slot);
  };
  const lines = String(markdownText || '').replace(/\r\n?/g, '\n').split('\n');
  let inFence = null;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (!inFence) {
      const fm = line.match(/^[ \t]*(`{3,}|~{3,})[ \t]*([a-z0-9+#._-]{0,24})[^\n]*$/i);
      if (fm) {
        const lang = String(fm[2] || '').toLowerCase();
        const pos = stripTrailingEllipsis(compactBaseKey(lines.slice(0, i).join('\n'))).length;
        addSlot(pos, { kind: 'code', lang });
        inFence = { ch: fm[1][0], len: fm[1].length, lang };
        continue;
      }
      const am = line.match(/^[ \t]*(?:>[ \t]*)+\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\](?:[ \t]+|$)/i);
      if (am) {
        const alertType = String(am[1] || '').toLowerCase();
        const pos = stripTrailingEllipsis(compactBaseKey(lines.slice(0, i).join('\n'))).length;
        addSlot(pos, { kind: 'alert', alertType });
      }
    } else {
      const cm = line.match(/^[ \t]*(`{3,}|~{3,})[ \t]*$/);
      if (cm && cm[1][0] === inFence.ch && cm[1].length >= inFence.len) {
        const endPos = stripTrailingEllipsis(compactBaseKey(lines.slice(0, i + 1).join('\n'))).length;
        addSlot(endPos, { kind: 'code-end', lang: inFence.lang });
        inFence = null;
      }
    }
  }
  return slots;
}

function hasDomRawBoundaryBetween(rawText, rawStartOffsets, gapEndIdx) {
  if (!rawText || !Array.isArray(rawStartOffsets) || gapEndIdx <= 0 || gapEndIdx >= rawStartOffsets.length) return true;
  const prevRaw = rawStartOffsets[gapEndIdx - 1];
  const nextRaw = rawStartOffsets[gapEndIdx];
  if (!Number.isInteger(prevRaw) || !Number.isInteger(nextRaw)) return true;
  if (nextRaw > prevRaw + 1) {
    const between = rawText.slice(prevRaw + 1, nextRaw);
    if (/[\s\n\r]/.test(between)) return true;
  }
  const prevCh = rawText[prevRaw] || '';
  const nextCh = rawText[nextRaw] || '';
  // 若前一个字符与后一个字符同为连续英文字母/数字且中间无空白分隔（如 notebook 中 note 与 book），不得拆词跳过
  if (/[a-z0-9]/i.test(prevCh) && /[a-z0-9]/i.test(nextCh)) return false;
  return true;
}

function decodeBasicHtmlEntities(str) {
  return String(str || '').replace(/&(?:amp|lt|gt|quot|apos|nbsp|#39|#x27);/gi, (ent) => {
    const lower = ent.toLowerCase();
    if (lower === '&amp;') return '&';
    if (lower === '&lt;') return '<';
    if (lower === '&gt;') return '>';
    if (lower === '&quot;') return '"';
    if (lower === '&apos;' || lower === '&#39;' || lower === '&#x27;') return "'";
    if (lower === '&nbsp;') return ' ';
    return ent;
  });
}

function extractDomCopyButtonCodeStarts(domMsg) {
  const html = String(domMsg?.html || '');
  if (!html || !/<button\b/i.test(html) || !/<code\b/i.test(html)) return null;
  const starts = [];
  const btnRe = /<button\b[^>]*>([\s\S]*?)<\/button>/gi;
  let m;
  while ((m = btnRe.exec(html)) !== null) {
    const btnText = decodeBasicHtmlEntities(String(m[1] || '').replace(/<[^>]+>/g, '')).trim();
    if (!/^(?:Copy(?:\s*Code)?|Copied|复制代码|已复制|复制)$/i.test(btnText)) continue;
    const rest = html.slice(btnRe.lastIndex);
    const nextCodeMatch = rest.match(/^(?:\s|<(?!\/?(?:button|code)\b)\/?[a-z][a-z0-9-]*(?:\s+[^>]*)?>)*<code\b[^>]*>([\s\S]*?)<\/code>/i);
    if (!nextCodeMatch) continue;
    const innerText = decodeBasicHtmlEntities(String(nextCodeMatch[1] || '').replace(/<[^>]+>/g, ''));
    const compactCode = stripTrailingEllipsis(compactDomKey(innerText));
    if (compactCode) starts.push(compactCode);
    if (starts.length >= 24) break;
  }
  return starts.length ? starts : null;
}

function matchesCopyButtonCodeEvidence(copyButtonCodeStarts, dClean, gapEndIdx) {
  if (!Array.isArray(copyButtonCodeStarts) || !copyButtonCodeStarts.length) return false;
  const after = String(dClean || '').slice(gapEndIdx);
  if (!after) return false;
  for (const codeCompact of copyButtonCodeStarts) {
    if (!codeCompact) continue;
    if (after.startsWith(codeCompact)) return true;
    const minPrefix = Math.min(16, codeCompact.length, after.length);
    if (minPrefix >= 6 && codeCompact.startsWith(after.slice(0, minPrefix)) && after.length <= codeCompact.length) {
      return true;
    }
  }
  return false;
}

function isGluedLangCopyChrome(rawGap, expectedLang = '') {
  const s = String(rawGap || '');
  // 仅当紧邻 <button>Copy</button> 后的 <code> 正文确以跳过后的代码起始（而非 pyCopyright 自身），
  // 且语言标签与 Copy/Copied/复制代码 之间无空白/标点分隔时才允许无词边界跳过。
  if (!s || /[\s:：·•\-|]/.test(s)) return false;
  if (expectedLang) {
    if (!s.toLowerCase().startsWith(String(expectedLang).toLowerCase())) return false;
    const tail = s.slice(String(expectedLang).length);
    return /^(?:CopyCode|Copy|Copied|复制代码|已复制|复制)$/.test(tail);
  }
  return /^[a-z0-9_+#.-]+(?:CopyCode|Copy|Copied|复制代码|已复制|复制)$/i.test(s)
    && /(?:CopyCode|Copy|Copied|复制代码|已复制|复制)$/.test(s);
}

function isAllowedDomChromeGapAt(gap, tiPos, chromeSlots, boundaryOk = true, rawGap = '', allowGluedCopyChrome = false) {
  if (!gap || gap.length > 48) return false;
  if (tiPos === 0 && DOM_UI_CHROME_STRICT_RE.test(gap)) {
    const hasLangAndCopyChrome = !DOM_UI_CHROME_COPY_ONLY_RE.test(gap) && /(?:copycode|copied|copy|复制代码|已复制|复制)[:：·•\-|]*$/.test(gap);
    if (boundaryOk || (allowGluedCopyChrome && hasLangAndCopyChrome && isGluedLangCopyChrome(rawGap))) return true;
    return false;
  }
  const list = chromeSlots?.get?.(tiPos);
  if (!Array.isArray(list) || !list.length) return false;
  for (const slot of list) {
    if (slot.kind === 'code') {
      // 代码块槽位必须包含明确的复制按钮铬（Copy/复制代码 等）与真实词边界；
      // 无后继词边界的紧贴复合铬仅在该处紧邻 <button>Copy</button> 后的 <code> 确以跳过后正文起始时放行，
      // 彻底杜绝将 <code> 内的 pyCopyright（即使同消息存在 <button>Copy</button>）误拆为按钮铬与 right。
      if (DOM_UI_CHROME_COPY_ONLY_RE.test(gap) && boundaryOk) return true;
      if (slot.lang && gap.startsWith(slot.lang)) {
        const rest = gap.slice(slot.lang.length).replace(/^[:：·•\-|]+/, '');
        if (rest && DOM_UI_CHROME_COPY_ONLY_RE.test(rest) && (boundaryOk || (allowGluedCopyChrome && isGluedLangCopyChrome(rawGap, slot.lang)))) return true;
      }
    } else if (slot.kind === 'code-end') {
      if (DOM_UI_CHROME_COPY_ONLY_RE.test(gap) && boundaryOk) return true;
    } else if (slot.kind === 'alert') {
      const re = DOM_ALERT_CHROME_BY_TYPE[slot.alertType];
      if (re && re.test(gap) && boundaryOk) return true;
    }
  }
  return false;
}

function consumeBaseFromDomWithChrome(tClean, dClean, startPos = 0, chromeSlots = null, domIndex = null, copyButtonCodeStarts = null) {
  if (!tClean || !dClean || startPos < 0 || startPos >= dClean.length) return -1;
  const rawDom = domIndex?.raw || '';
  const rawOffsets = domIndex?.rawStartOffsets || null;
  let ti = 0;
  let di = startPos;
  let skippedChrome = 0;
  const MAX_CHROME_GAPS = 24;
  while (ti < tClean.length && di < dClean.length) {
    if (tClean[ti] === dClean[di]) {
      ti += 1;
      di += 1;
      continue;
    }
    if (skippedChrome >= MAX_CHROME_GAPS) return -1;
    // 允许最多回退 12 个已匹配字符，处理 UI 铬与后续正文共享前缀的场景（如 shCopy 插在 sudoaptupdate 前先消费了 's'），且仅在对应结构槽位允许跳过
    const maxBack = Math.min(ti, 12);
    let matchedTi = -1;
    let matchedDi = -1;
    for (let back = 0; back <= maxBack; back += 1) {
      const ti2 = ti - back;
      const di2 = di - back;
      if (di2 < startPos) break;
      if (ti2 > 0 && !chromeSlots?.has?.(ti2)) continue;
      const remT = tClean.length - ti2;
      const probeLen = Math.min(8, remT);
      const probe = tClean.slice(ti2, ti2 + probeLen);
      const searchEnd = Math.min(dClean.length, di2 + 48);
      let searchFrom = di2 + 1;
      while (searchFrom < searchEnd) {
        const idx = dClean.indexOf(probe, searchFrom);
        if (idx < 0 || idx > searchEnd) break;
        const gap = dClean.slice(di2, idx);
        const boundaryOk = hasDomRawBoundaryBetween(rawDom, rawOffsets, idx);
        const rawGapStart = Array.isArray(rawOffsets) && Number.isInteger(rawOffsets[di2]) ? rawOffsets[di2] : -1;
        const rawGapEnd = Array.isArray(rawOffsets) && idx > 0 && Number.isInteger(rawOffsets[idx - 1]) ? (rawOffsets[idx - 1] + 1) : -1;
        const rawGap = (rawDom && rawGapStart >= 0 && rawGapEnd > rawGapStart) ? rawDom.slice(rawGapStart, rawGapEnd) : gap;
        const allowGluedAtSlot = !boundaryOk && matchesCopyButtonCodeEvidence(copyButtonCodeStarts, dClean, idx);
        if (isAllowedDomChromeGapAt(gap, ti2, chromeSlots, boundaryOk, rawGap, allowGluedAtSlot)) {
          matchedTi = ti2;
          matchedDi = idx;
          break;
        }
        searchFrom = idx + 1;
      }
      if (matchedDi >= 0) break;
    }
    if (matchedDi < 0) return -1;
    ti = matchedTi;
    di = matchedDi;
    skippedChrome += 1;
  }
  if (ti < tClean.length) return -1;
  if (di < dClean.length) {
    const trailing = dClean.slice(di);
    const rawTrailStart = Array.isArray(rawOffsets) && Number.isInteger(rawOffsets[di]) ? rawOffsets[di] : -1;
    const rawTrail = (rawDom && rawTrailStart >= 0) ? rawDom.slice(rawTrailStart) : trailing;
    if (isAllowedDomChromeGapAt(trailing, tClean.length, chromeSlots, true, rawTrail, false)) {
      di = dClean.length;
    }
  }
  return di;
}

function isMarkdownSourcedIncoming(msg, options = {}) {
  if (options.isolated || options.domIsMarkdown) return true;
  const id = String(msg?.id || '');
  return /^rpc-(?:u|a|e|think)-/.test(id);
}

function classifyAssistantMatchDetail(baseText, domText, options = {}) {
  if (options.domIsMarkdown && !options.baseIsDom) {
    const rawBase = String(baseText || '').trim();
    const rawDom = String(domText || '').trim();
    if (rawBase && rawDom) {
      if (rawBase === rawDom) return { tier: 3, hasStreamingGrowth: false };
      if (!options.exactOnly && String(domText || '').length >= 3900 && rawDom.length >= 3900 && rawBase.length > rawDom.length && rawBase.startsWith(rawDom)) {
        return { tier: 3, hasStreamingGrowth: false };
      }
    }
  }
  const tKey = (options.baseIsDom || options.domIsMarkdown) ? compactDomKey(baseText) : compactBaseKey(baseText);
  const dKey = (options.baseIsDom && options.domIsMarkdown) ? compactBaseKey(domText) : compactDomKey(domText);
  if (!tKey || !dKey) return { tier: 0, hasStreamingGrowth: false };

  const tClean = stripTrailingEllipsis(tKey);
  const dClean = stripTrailingEllipsis(dKey);
  if (!tClean || !dClean) return { tier: 0, hasStreamingGrowth: false };

  if (options.baseIsDom && !options.domIsMarkdown) {
    const bNorm = stripTrailingEllipsis(normDomPlainText(baseText).toLowerCase());
    const dNorm = stripTrailingEllipsis(normDomPlainText(domText).toLowerCase());
    if (bNorm === dNorm) return { tier: 3, hasStreamingGrowth: false };
    if (options.exactOnly) return { tier: 0, hasStreamingGrowth: false };
    const shorterN = bNorm.length <= dNorm.length ? bNorm : dNorm;
    const longerN = bNorm.length <= dNorm.length ? dNorm : bNorm;
    if (longerN.startsWith(shorterN) && (
      shorterN.length >= 10 ||
      (options.busy && shorterN.length >= 4) ||
      (options.allowCoveredPrefix && dNorm.startsWith(bNorm) && bNorm.length >= 4) ||
      (shorterN.length >= 6 && (shorterN.length / longerN.length) >= 0.6)
    )) {
      return { tier: 2, hasStreamingGrowth: dNorm.length > bNorm.length && dNorm.startsWith(bNorm) };
    }
    return { tier: 0, hasStreamingGrowth: false };
  }

  if (tKey === dKey || (tClean === dClean && Math.min(tClean.length, dClean.length) >= 8)) {
    return { tier: 3, hasStreamingGrowth: false };
  }
  if (options.exactOnly) return { tier: 0, hasStreamingGrowth: false };

  const shorter = tClean.length <= dClean.length ? tClean : dClean;
  const longer = tClean.length <= dClean.length ? dClean : tClean;
  if (longer.startsWith(shorter) && (
    shorter.length >= 10 ||
    (options.busy && shorter.length >= 4) ||
    (options.allowCoveredPrefix && dClean.startsWith(tClean) && tClean.length >= 4) ||
    (shorter.length >= 6 && (shorter.length / longer.length) >= 0.6)
  )) {
    return { tier: 2, hasStreamingGrowth: dClean.length > tClean.length && dClean.startsWith(tClean) };
  }

  // Tier 1 仅在轨迹 Markdown 对应的结构槽位（围栏代码块起止、GitHub Alert 头部及文首前缀）允许跳过可识别的桌面 UI 装饰
  if (!options.baseIsDom && !options.domIsMarkdown && tClean.length >= 12 && dClean.length > tClean.length) {
    const chromeSlots = buildBaseChromeSlots(baseText);
    const domIndex = buildCompactDomIndex(domText);
    const endPos = consumeBaseFromDomWithChrome(tClean, dClean, 0, chromeSlots, domIndex, options.copyButtonCodeStarts || null);
    if (endPos > 0) {
      const tailAfter = dClean.length - endPos;
      if (tailAfter === 0 || Boolean(options.busy) || Boolean(options.allowCoveredPrefix)) {
        return { tier: 1, hasStreamingGrowth: tailAfter > 0 };
      }
    }
  }
  return { tier: 0, hasStreamingGrowth: false };
}

function classifyAssistantMatch(baseText, domText, options = {}) {
  return classifyAssistantMatchDetail(baseText, domText, options).tier;
}

function hasUserAttachmentOrMediaMarker(msg) {
  if (!msg || typeof msg !== 'object') return false;
  if (Array.isArray(msg.attachments) && msg.attachments.length > 0) return true;
  if (Array.isArray(msg.images) && msg.images.length > 0) return true;
  if (msg.hasMedia) return true;
  return /\[(?:附带\s*\d+\s*张图片|图片附件|图片\s*×\d+)\]/.test(String(msg.text || ''));
}

function isSameUserMessage(baseMsg, domMsg, options = {}) {
  if (!baseMsg || !domMsg) return false;
  const bStripped = stripUserMediaMarkers(baseMsg.text);
  const dStripped = stripUserMediaMarkers(domMsg.text);
  const bRawKey = compactDomKey(bStripped);
  const bMdKey = options.baseIsDom ? bRawKey : compactBaseKey(bStripped);
  const dRawKey = compactDomKey(dStripped);
  const dMdKey = options.domIsMarkdown ? compactBaseKey(dStripped) : dRawKey;
  if ((bRawKey || bMdKey) && (dRawKey || dMdKey)) {
    if (
      bRawKey === dRawKey ||
      (!options.baseIsDom && !options.domIsMarkdown && bMdKey && bMdKey === dRawKey) ||
      (options.baseIsDom && options.domIsMarkdown && dMdKey && bRawKey === dMdKey)
    ) {
      return true;
    }
    if (
      options.domIsMarkdown &&
      String(domMsg.text || '').length >= 3900 &&
      dStripped.length >= 3900 &&
      bStripped.length > dStripped.length &&
      bStripped.startsWith(dStripped)
    ) {
      return true;
    }
    const domRawTrimmed = String(domMsg.text || '').trim();
    if (domRawTrimmed.endsWith('…') || dStripped.endsWith('…')) {
      const dClean = stripTrailingEllipsis(dRawKey);
      if (
        dClean.length >= 200 && (
          (bRawKey.length > dClean.length && bRawKey.startsWith(dClean)) ||
          (!options.baseIsDom && bMdKey.length > dClean.length && bMdKey.startsWith(dClean))
        )
      ) {
        return true;
      }
    }
    return false;
  }
  if (!bRawKey && !bMdKey && !dRawKey && !dMdKey) {
    return hasUserAttachmentOrMediaMarker(baseMsg) && hasUserAttachmentOrMediaMarker(domMsg);
  }
  return false;
}

function collapseConsecutiveDomThinking(domMessages) {
  const raw = Array.isArray(domMessages) ? domMessages.filter(Boolean) : [];
  const out = [];
  let turnThoughts = [];
  let turnLabel = '';
  let turnCount = 0;
  let turnAssistantIndices = [];

  const clearEarlierTurnThoughts = () => {
    for (const idx of turnAssistantIndices) {
      if (out[idx]) {
        out[idx].thoughtLabel = '';
        out[idx].thoughtText = '';
        out[idx].thoughts = [];
        out[idx].thoughtCount = 0;
      }
    }
  };

  const flush = (tag) => {
    if (!turnThoughts.length && !turnLabel) {
      turnAssistantIndices = [];
      return;
    }
    const thoughts = turnThoughts.slice();
    if (turnAssistantIndices.length) {
      const lastIdx = turnAssistantIndices[turnAssistantIndices.length - 1];
      clearEarlierTurnThoughts();
      out[lastIdx].thoughtLabel = turnLabel || '思考过程';
      out[lastIdx].thoughtText = thoughts.join('\n\n');
      out[lastIdx].thoughts = thoughts;
      out[lastIdx].thoughtCount = Math.max(thoughts.length, turnCount, 1);
    } else {
      out.push({
        id: `dom-think-${tag}`,
        role: 'assistant',
        text: '',
        html: '',
        thoughtLabel: turnLabel || '思考过程',
        thoughtText: thoughts.join('\n\n'),
        thoughts,
        thoughtCount: Math.max(thoughts.length, turnCount, 1),
        highRisk: false,
        riskText: ''
      });
    }
    turnThoughts = [];
    turnLabel = '';
    turnCount = 0;
    turnAssistantIndices = [];
  };
  for (let i = 0; i < raw.length; i++) {
    const m = raw[i];
    if (m.role === 'user') {
      flush(i);
      out.push(m);
      continue;
    }
    const hasBody = Boolean(normMsgPrefix(m.text) || String(m.html || '').trim() || m.highRisk);
    const mThoughts = Array.isArray(m.thoughts) && m.thoughts.length
      ? m.thoughts.map((t) => String(t || '').trim()).filter(Boolean)
      : (String(m.thoughtText || '').trim() ? [String(m.thoughtText).trim()] : []);
    if (mThoughts.length) turnThoughts.push(...mThoughts);
    if (m.thoughtLabel && !turnLabel) turnLabel = m.thoughtLabel;
    turnCount += Math.max(mThoughts.length, Number(m.thoughtCount) || (m.thoughtLabel ? 1 : 0));
    if (!hasBody) continue;
    clearEarlierTurnThoughts();
    const mergedThoughts = turnThoughts.slice();
    const mergedCount = Math.max(mergedThoughts.length, turnCount, turnLabel ? 1 : 0);
    const mergedLabel = turnLabel || (mergedThoughts.length ? '思考过程' : '');
    out.push({
      ...m,
      thoughtLabel: mergedLabel,
      thoughtText: mergedThoughts.join('\n\n') || String(m.thoughtText || ''),
      ...(mergedThoughts.length ? { thoughts: mergedThoughts } : {}),
      ...(mergedCount ? { thoughtCount: mergedCount } : {})
    });
    turnAssistantIndices.push(out.length - 1);
  }
  flush('end');
  return out;
}

function buildCompactDomIndex(rawText) {
  const raw = String(rawText || '');
  let compact = '';
  const rawStartOffsets = [];
  for (let i = 0; i < raw.length; ) {
    const cp = raw.codePointAt(i);
    const chLen = cp > 0xffff ? 2 : 1;
    const ch = raw.slice(i, i + chLen);
    if (!/[\s\u200b-\u200d\ufeff]/.test(ch)) {
      const lowered = ch.toLowerCase();
      for (let j = 0; j < lowered.length; j++) {
        rawStartOffsets.push(i);
      }
      compact += lowered;
    }
    i += chLen;
  }
  return { raw, compact, rawStartOffsets };
}

function matchConcatenatedTurnDom(dmText, baseEntries, baseOverwrittenByDom, allowBusyTail = false, allowCoveredTail = false, copyButtonCodeStarts = null) {
  if (!Array.isArray(baseEntries) || baseEntries.length < 2) return null;
  const textEntries = baseEntries.filter((entry) => {
    const item = entry?.item;
    if (!item || item.role !== 'assistant') return false;
    const bk = stripTrailingEllipsis(
      baseOverwrittenByDom?.has(item) ? compactDomKey(item.text) : compactBaseKey(item.text)
    );
    return Boolean(bk);
  });
  if (textEntries.length < 2) return null;
  const { raw, compact, rawStartOffsets } = buildCompactDomIndex(dmText);
  const dClean = stripTrailingEllipsis(compact);
  if (!dClean) return null;
  let pos = 0;
  let lastStartPos = 0;
  const matched = [];
  for (const entry of textEntries) {
    const item = entry.item;
    const bk = stripTrailingEllipsis(
      baseOverwrittenByDom?.has(item) ? compactDomKey(item.text) : compactBaseKey(item.text)
    );
    if (bk) {
      let nextPos = -1;
      if (dClean.startsWith(bk, pos)) {
        nextPos = pos + bk.length;
      } else if (!baseOverwrittenByDom?.has(item) && bk.length >= 12) {
        nextPos = consumeBaseFromDomWithChrome(bk, dClean, pos, buildBaseChromeSlots(item.text), { raw, compact, rawStartOffsets }, copyButtonCodeStarts);
      }
      if (nextPos > pos) {
        lastStartPos = pos;
        pos = nextPos;
        matched.push(entry);
      }
    }
  }
  if (matched.length >= 2 && pos === dClean.length) {
    return { matched, target: matched[matched.length - 1], streamingTailText: '' };
  }
  const lastEntry = textEntries[textEntries.length - 1];
  if ((allowBusyTail || allowCoveredTail) && matched.length >= 2 && matched[matched.length - 1] === lastEntry && pos < dClean.length) {
    const bkLast = stripTrailingEllipsis(
      baseOverwrittenByDom?.has(lastEntry.item) ? compactDomKey(lastEntry.item.text) : compactBaseKey(lastEntry.item.text)
    );
    if (bkLast.length >= 4 || pos >= 4) {
      const rawSliceStart = rawStartOffsets[lastStartPos];
      const streamingTailText = allowBusyTail && Number.isInteger(rawSliceStart)
        ? raw.slice(rawSliceStart).trim()
        : '';
      return { matched, target: lastEntry, streamingTailText };
    }
  }
  return null;
}

function findUserAnchorAlignment(baseList, domList, options = {}) {
  const baseUserIndices = [];
  for (let i = 0; i < baseList.length; i++) {
    if (baseList[i]?.role === 'user') baseUserIndices.push(i);
  }
  const domUserIndices = [];
  for (let i = 0; i < domList.length; i++) {
    if (domList[i]?.role === 'user') domUserIndices.push(i);
  }
  const M = baseUserIndices.length;
  const K = domUserIndices.length;
  if (!M || !K) return { startAppendIdx: -1, alignedTurnPairs: [] };

  const getTurnAssistants = (list, userIndices, pos, isDom) => {
    const start = userIndices[pos] + 1;
    const end = pos + 1 < userIndices.length ? userIndices[pos + 1] : list.length;
    const items = [];
    for (let i = start; i < end; i++) {
      const m = list[i];
      if (!m || m.role !== 'assistant') continue;
      const hasKey = isDom
        ? compactDomKey(m.text)
        : (options.isolated ? compactDomKey(m.text) : compactBaseKey(m.text));
      if (hasKey) items.push(m);
    }
    return items;
  };

  const scoreTurnAssistants = (baseTurnPos, domTurnPos) => {
    const bAsst = getTurnAssistants(baseList, baseUserIndices, baseTurnPos, false);
    const dAsst = getTurnAssistants(domList, domUserIndices, domTurnPos, true);
    if (!bAsst.length || !dAsst.length) return 0;
    const isActiveTail = Boolean(options.busy && baseTurnPos === M - 1 && domTurnPos === K - 1);
    for (const bm of bAsst) {
      for (const dm of dAsst) {
        if (classifyAssistantMatch(bm.text, dm.text, {
          busy: isActiveTail,
          domIsMarkdown: isMarkdownSourcedIncoming(dm, options),
          copyButtonCodeStarts: extractDomCopyButtonCodeStarts(dm)
        }) > 0) {
          return 1;
        }
      }
    }
    if (bAsst.length >= 2) {
      const baseAsEntries = bAsst.map((item) => ({ item }));
      for (const dm of dAsst) {
        if (isMarkdownSourcedIncoming(dm, options)) continue;
        if (matchConcatenatedTurnDom(dm.text, baseAsEntries, null, isActiveTail, true, extractDomCopyButtonCodeStarts(dm))) {
          return 1;
        }
      }
    }
    return -1;
  };

  const makeTurnPair = (bPos, dPos) => ({
    baseTurnStart: baseUserIndices[bPos] + 1,
    baseTurnEnd: (bPos + 1 < M ? baseUserIndices[bPos + 1] : baseList.length) - 1,
    domTurnStart: domUserIndices[dPos] + 1,
    domTurnEnd: (dPos + 1 < K ? domUserIndices[dPos + 1] : domList.length) - 1
  });

  const anchorUser = baseList[baseUserIndices[M - 1]];
  const candidates = [];
  let fallbackP = -1;

  for (let p = 0; p < K; p++) {
    const domIdx = domUserIndices[p];
    const domU = domList[domIdx];
    if (!isSameUserMessage(anchorUser, domU, { domIsMarkdown: isMarkdownSourcedIncoming(domU, options) })) continue;
    fallbackP = p;
    if (p > M - 1) continue;
    let allPrevMatch = true;
    for (let offset = 1; offset <= p; offset++) {
      const prevDomU = domList[domUserIndices[p - offset]];
      if (!isSameUserMessage(baseList[baseUserIndices[M - 1 - offset]], prevDomU, { domIsMarkdown: isMarkdownSourcedIncoming(prevDomU, options) })) {
        allPrevMatch = false;
        break;
      }
    }
    if (!allPrevMatch) continue;
    const userSpan = p + 1;
    let matchedAssistants = 0;
    let mismatchedAssistants = 0;
    for (let offset = 0; offset <= p; offset++) {
      const score = scoreTurnAssistants(M - 1 - offset, p - offset);
      if (score > 0) matchedAssistants += 1;
      else if (score < 0) mismatchedAssistants += 1;
    }
    const netScore = matchedAssistants - mismatchedAssistants;
    candidates.push({ p, domIdx, userSpan, matchedAssistants, mismatchedAssistants, netScore });
  }

  if (candidates.length) {
    candidates.sort((a, b) => (
      (b.netScore - a.netScore) ||
      (a.mismatchedAssistants - b.mismatchedAssistants) ||
      (b.matchedAssistants - a.matchedAssistants) ||
      (b.userSpan - a.userSpan) ||
      (b.p - a.p)
    ));
    const best = candidates[0];
    const alignedTurnPairs = [];
    for (let offset = best.p; offset >= 0; offset--) {
      alignedTurnPairs.push(makeTurnPair(M - 1 - offset, best.p - offset));
    }
    return { startAppendIdx: best.domIdx + 1, alignedTurnPairs };
  }

  if (fallbackP >= 0) {
    const alignedTurnPairs = [];
    for (let offset = 0; offset <= fallbackP && offset <= M - 1; offset++) {
      const bPos = M - 1 - offset;
      const dPos = fallbackP - offset;
      const dUser = domList[domUserIndices[dPos]];
      if (!isSameUserMessage(baseList[baseUserIndices[bPos]], dUser, { domIsMarkdown: isMarkdownSourcedIncoming(dUser, options) })) break;
      alignedTurnPairs.unshift(makeTurnPair(bPos, dPos));
    }
    return { startAppendIdx: domUserIndices[fallbackP] + 1, alignedTurnPairs };
  }
  return { startAppendIdx: -1, alignedTurnPairs: [] };
}

function mergeTrajectoryAndDomMessages(trajMsgs, domMessages, options = {}) {
  const domList = collapseConsecutiveDomThinking(domMessages);
  const baseList = Array.isArray(trajMsgs) ? trajMsgs.map((m) => ({ ...m })) : [];
  if (!baseList.length) {
    return domList.map((m, idx) => ({ ...m, msgIndex: idx }));
  }

  const trajHasAuthoritativeThoughts = new WeakSet();
  for (const m of baseList) {
    if (m && m.role === 'assistant' && String(m.thoughtText || '').trim()) {
      trajHasAuthoritativeThoughts.add(m);
    }
  }
  const baseOverwrittenByDom = new WeakSet();

  const mergeDomMetaIntoTarget = (target, src) => {
    if (!target || !src || target === src) return;
    if (src.highRisk) {
      target.highRisk = true;
      const srcRisk = String(src.riskText || '').trim();
      const curRisk = String(target.riskText || '').trim();
      if (srcRisk) {
        if (!curRisk) {
          target.riskText = srcRisk;
        } else if (!curRisk.includes(srcRisk)) {
          target.riskText = `${curRisk}\n${srcRisk}`;
        }
      }
    }
    if (!trajHasAuthoritativeThoughts.has(target)) {
      const srcThoughts = Array.isArray(src.thoughts) && src.thoughts.length
        ? src.thoughts.map((t) => String(t || '').trim()).filter(Boolean)
        : (String(src.thoughtText || '').trim() ? [String(src.thoughtText).trim()] : []);
      const curThoughts = Array.isArray(target.thoughts) && target.thoughts.length
        ? target.thoughts.map((t) => String(t || '').trim()).filter(Boolean)
        : (String(target.thoughtText || '').trim() ? [String(target.thoughtText).trim()] : []);
      if (srcThoughts.length) {
        const mergedThoughts = curThoughts.slice();
        for (const t of srcThoughts) {
          if (t && !mergedThoughts.includes(t)) mergedThoughts.push(t);
        }
        target.thoughts = mergedThoughts;
        target.thoughtText = mergedThoughts.join('\n\n');
        target.thoughtLabel = target.thoughtLabel || src.thoughtLabel || '思考过程';
        target.thoughtCount = Math.max(mergedThoughts.length, Number(target.thoughtCount) || 0, Number(src.thoughtCount) || 0);
      } else if (!target.thoughtLabel && src.thoughtLabel) {
        target.thoughtLabel = src.thoughtLabel;
        target.thoughtCount = Math.max(Number(target.thoughtCount) || 0, Number(src.thoughtCount) || 1);
      }
    }
  };

  const applyConcatenatedTurnHit = (hit, dm) => {
    if (!hit?.target?.item) return;
    const targetItem = hit.target.item;
    if (hit.streamingTailText) {
      const prevKeyLen = baseOverwrittenByDom.has(targetItem)
        ? compactDomKey(targetItem.text).length
        : compactBaseKey(targetItem.text).length;
      if (compactDomKey(hit.streamingTailText).length > prevKeyLen) {
        targetItem.text = hit.streamingTailText;
        targetItem.html = null;
        baseOverwrittenByDom.add(targetItem);
      }
    }
    mergeDomMetaIntoTarget(targetItem, dm);
  };

  // 先结合消息顺序与轮次结构定位轨迹最后一条用户消息在桌面 DOM 中的锚点位置
  let lastBaseUserIdx = -1;
  for (let i = baseList.length - 1; i >= 0; i--) {
    if (baseList[i].role === 'user') {
      lastBaseUserIdx = i;
      break;
    }
  }
  let lastDomUserIdx = -1;
  for (let i = domList.length - 1; i >= 0; i--) {
    if (domList[i]?.role === 'user') {
      lastDomUserIdx = i;
      break;
    }
  }
  const anchor = lastBaseUserIdx >= 0
    ? findUserAnchorAlignment(baseList, domList, options)
    : { startAppendIdx: -1, alignedTurnPairs: [] };
  const startAppendIdx = anchor.startAppendIdx;

  const consumedDomIndices = new Set();
  const consumedBaseIndices = new Set();

  const matchAndMergePool = (domIndices, baseIndices, poolOpts = {}) => {
    if (!domIndices.length || !baseIndices.length) return;
    const allowBusyOverwrite = Boolean(options.busy && poolOpts.isActiveTailTurn);
    const minStreamableBaseIdx = Number.isInteger(poolOpts.minStreamableBaseIdx) ? poolOpts.minStreamableBaseIdx : 0;
    let lastTextBiInPool = -1;
    for (let idx = baseIndices.length - 1; idx >= 0; idx--) {
      const bi = baseIndices[idx];
      const item = baseList[bi];
      const hasTextKey = item && (baseOverwrittenByDom.has(item) ? compactDomKey(item.text) : compactBaseKey(item.text));
      if (hasTextKey) {
        lastTextBiInPool = bi;
        break;
      }
    }
    let lastStreamableBi = -1;
    for (let idx = baseIndices.length - 1; idx >= 0; idx--) {
      const bi = baseIndices[idx];
      if (bi < minStreamableBaseIdx) break;
      const item = baseList[bi];
      const hasTextKey = item && (baseOverwrittenByDom.has(item) ? compactDomKey(item.text) : compactBaseKey(item.text));
      if (hasTextKey) {
        lastStreamableBi = bi;
        break;
      }
    }
    const domDesc = domIndices.slice().reverse();
    const baseDesc = baseIndices.slice().reverse();

    const runTierPass = (tiers) => {
      for (const minTier of tiers) {
        for (const di of domDesc) {
          if (consumedDomIndices.has(di)) continue;
          const dm = domList[di];
          const domIsMd = isMarkdownSourcedIncoming(dm, options);
          let bestBi = -1;
          let bestTier = 0;
          let bestHasGrowth = false;
          for (const bi of baseDesc) {
            if (consumedBaseIndices.has(bi)) continue;
            const matchTarget = baseList[bi];
            const detail = classifyAssistantMatchDetail(matchTarget.text, dm.text, {
              busy: allowBusyOverwrite && bi === lastStreamableBi,
              allowCoveredPrefix: Boolean(poolOpts.singleTurn && !poolOpts.isActiveTailTurn && !domIsMd && bi === lastTextBiInPool),
              baseIsDom: baseOverwrittenByDom.has(matchTarget),
              domIsMarkdown: domIsMd,
              copyButtonCodeStarts: extractDomCopyButtonCodeStarts(dm)
            });
            const tier = detail.tier;
            if (tier >= minTier && tier > bestTier) {
              bestTier = tier;
              bestBi = bi;
              bestHasGrowth = Boolean(detail.hasStreamingGrowth);
              if (tier === 3) break;
            }
          }
          if (bestBi >= 0) {
            consumedDomIndices.add(di);
            consumedBaseIndices.add(bestBi);
            const matchTarget = baseList[bestBi];
            const targetIsDom = baseOverwrittenByDom.has(matchTarget);
            const targetKeyLen = (targetIsDom || domIsMd)
              ? compactDomKey(matchTarget.text).length
              : compactBaseKey(matchTarget.text).length;
            const domKeyLen = (targetIsDom && domIsMd)
              ? compactBaseKey(dm.text).length
              : compactDomKey(dm.text).length;
            if (allowBusyOverwrite && bestBi === lastStreamableBi && bestHasGrowth && domKeyLen > targetKeyLen) {
              matchTarget.text = dm.text;
              matchTarget.html = dm.html || null;
              if (!domIsMd) baseOverwrittenByDom.add(matchTarget);
            }
            mergeDomMetaIntoTarget(matchTarget, dm);
          }
        }
      }
    };

    // 1. 精确 1-to-1 匹配
    runTierPass([3]);

    // 2. 桌面单轮多段聚合容器识别：防止将整轮拼合纯文本误当作单条回复或覆盖历史首条
    if (baseIndices.length >= 2) {
      const baseEntriesInPool = baseIndices.map((bi) => ({ item: baseList[bi], baseIdx: bi }));
      const concatPool = poolOpts.singleTurn
        ? baseEntriesInPool
        : baseEntriesInPool.filter((e) => e.baseIdx >= minStreamableBaseIdx);
      const canBusyConcat = allowBusyOverwrite && lastStreamableBi >= minStreamableBaseIdx;
      if (concatPool.length >= 2) {
        for (const di of domIndices) {
          if (consumedDomIndices.has(di)) continue;
          const dm = domList[di];
          if (isMarkdownSourcedIncoming(dm, options)) continue;
          const hit = matchConcatenatedTurnDom(
            dm.text,
            concatPool,
            baseOverwrittenByDom,
            canBusyConcat,
            canBusyConcat || Boolean(poolOpts.singleTurn),
            extractDomCopyButtonCodeStarts(dm)
          );
          if (hit) {
            consumedDomIndices.add(di);
            applyConcatenatedTurnHit(hit, dm);
          }
        }
      }
    }

    // 3. Tier 2/1 前缀续写与 UI 装饰包含匹配
    runTierPass([2, 1]);

    // 扫尾聚合：同池内未消费的重复 DOM 节点若与已消费基准项精确同文，合并其 highRisk/riskText/thoughts 后跳过
    for (const di of domIndices) {
      if (consumedDomIndices.has(di)) continue;
      const dm = domList[di];
      const domIsMd = isMarkdownSourcedIncoming(dm, options);
      for (const bi of baseDesc) {
        if (!consumedBaseIndices.has(bi)) continue;
        const matchTarget = baseList[bi];
        if (classifyAssistantMatch(matchTarget.text, dm.text, {
          busy: allowBusyOverwrite && bi === lastStreamableBi,
          exactOnly: true,
          baseIsDom: baseOverwrittenByDom.has(matchTarget),
          domIsMarkdown: domIsMd
        }) >= 3) {
          mergeDomMetaIntoTarget(matchTarget, dm);
          consumedDomIndices.add(di);
          break;
        }
      }
    }
  };

  const collectAssistantIndices = (list, from, to) => {
    const ids = [];
    for (let i = Math.max(0, from); i <= Math.min(list.length - 1, to); i++) {
      if (list[i]?.role === 'assistant') ids.push(i);
    }
    return ids;
  };

  if (startAppendIdx >= 0) {
    for (const pair of anchor.alignedTurnPairs) {
      const isActiveTailTurn =
        pair.baseTurnStart > lastBaseUserIdx &&
        pair.baseTurnEnd === baseList.length - 1 &&
        pair.domTurnStart > lastDomUserIdx &&
        pair.domTurnEnd === domList.length - 1;
      matchAndMergePool(
        collectAssistantIndices(domList, pair.domTurnStart, pair.domTurnEnd),
        collectAssistantIndices(baseList, pair.baseTurnStart, pair.baseTurnEnd),
        { isActiveTailTurn, minStreamableBaseIdx: lastBaseUserIdx + 1, singleTurn: true }
      );
    }
  } else {
    const hasTrailingBaseAssistants = lastBaseUserIdx < baseList.length - 1;
    const isActiveTailTurn = lastDomUserIdx < 0 && hasTrailingBaseAssistants;
    matchAndMergePool(
      collectAssistantIndices(domList, 0, domList.length - 1),
      collectAssistantIndices(baseList, Math.max(0, baseList.length - 12), baseList.length - 1),
      { isActiveTailTurn, minStreamableBaseIdx: lastBaseUserIdx + 1, singleTurn: false }
    );
  }

  // 如果桌面 DOM 末尾刚发送/流式生成了轨迹接口尚未索引的最新消息，无损补入尾部
  if (startAppendIdx >= 0) {
    let currentTurnStartIdx = lastBaseUserIdx;
    let currentTurnEntries = [];
    let seenNewDomUserInPass2 = false;
    for (let k = Math.max(0, lastBaseUserIdx + 1); k < baseList.length; k++) {
      currentTurnEntries.push({
        item: baseList[k],
        baseIdx: k,
        fromBase: true,
        fromMarkdown: !baseOverwrittenByDom.has(baseList[k])
      });
    }
    for (let j = startAppendIdx; j < domList.length; j++) {
      if (consumedDomIndices.has(j)) continue;
      const dm = domList[j];
      const dmIsMd = isMarkdownSourcedIncoming(dm, options);
      const dHasText = Boolean(normMsgPrefix(dm.text));
      if (dm.role === 'user') {
        const dupUser = currentTurnEntries.some((entry) => (
          entry.item.role === 'user' &&
          isSameUserMessage(entry.item, dm, {
            baseIsDom: !entry.fromMarkdown || baseOverwrittenByDom.has(entry.item),
            domIsMarkdown: dmIsMd
          })
        ));
        if (!dupUser) {
          const item = { ...dm, id: `dom-tail-${j}` };
          baseList.push(item);
          // 遇到新用户消息立即重置当前轮次范围，避免后续新轮思考被挂到旧轮回复
          currentTurnStartIdx = baseList.length - 1;
          currentTurnEntries = [];
          seenNewDomUserInPass2 = true;
        }
        continue;
      }
      if (dm.role === 'assistant' && /^rpc-e-/.test(String(dm.id || ''))) {
        let hasLaterDomReply = false;
        for (let k = j + 1; k < domList.length && domList[k]?.role !== 'user'; k++) {
          const nxt = domList[k];
          if (nxt && nxt.role === 'assistant' && !nxt.highRisk && !/^rpc-e-/.test(String(nxt.id || '')) && Boolean(normMsgPrefix(nxt.text))) {
            hasLaterDomReply = true;
            break;
          }
        }
        if (hasLaterDomReply) {
          continue;
        }
      }
      if (dm.role === 'assistant' && !dHasText && !dm.highRisk) {
        // 纯思考项（空正文）：不得向本轮已有回复或思考卡尾部追加空壳 dom-tail
        const lastTurnAssistant = [...currentTurnEntries].reverse().map((e) => e.item).find((bm) => bm.role === 'assistant');
        if (lastTurnAssistant) {
          if (!lastTurnAssistant.thoughtText && dm.thoughtText) {
            mergeDomMetaIntoTarget(lastTurnAssistant, dm);
          } else if (!normMsgPrefix(lastTurnAssistant.text) && dm.thoughtText && dm.thoughtText.length > String(lastTurnAssistant.thoughtText || '').length) {
            lastTurnAssistant.thoughtText = dm.thoughtText;
            if (Array.isArray(dm.thoughts) && dm.thoughts.length) {
              lastTurnAssistant.thoughts = dm.thoughts.slice();
              lastTurnAssistant.thoughtCount = dm.thoughts.length;
            }
          }
          continue;
        }
        // 本轮尚无任何 assistant 消息才追加唯一 1 条流式思考卡
        if (dm.thoughtLabel || dm.thoughtText) {
          const item = { ...dm, id: `dom-tail-${j}` };
          baseList.push(item);
          currentTurnEntries.push({ item, baseIdx: baseList.length - 1, fromBase: false, fromMarkdown: dmIsMd });
        }
        continue;
      }
      const isDomActiveTailTurn = j > lastDomUserIdx;
      const allowPass2Busy = Boolean(options.busy && isDomActiveTailTurn);
      if (dm.role === 'assistant' && dHasText && !dmIsMd) {
        const baseAsstEntries = currentTurnEntries.filter(
          (e) => e.fromBase && e.item?.role === 'assistant' && Boolean(normMsgPrefix(e.item.text))
        );
        if (baseAsstEntries.length >= 2) {
          const concatHit = matchConcatenatedTurnDom(dm.text, baseAsstEntries, baseOverwrittenByDom, allowPass2Busy, true, extractDomCopyButtonCodeStarts(dm));
          if (concatHit) {
            applyConcatenatedTurnHit(concatHit, dm);
            continue;
          }
        }
      }
      const lastBaseTextIdxInTurn = dHasText
        ? currentTurnEntries.reduce((acc, e) => (
            (e.fromBase && e.item?.role === 'assistant' && Boolean(normMsgPrefix(e.item.text)))
              ? Math.max(acc, e.baseIdx)
              : acc
          ), -1)
        : -1;
      const dupEntry = dHasText
        ? currentTurnEntries.find((entry) => {
            if (entry.item.role !== dm.role) return false;
            const exactOnly = !entry.fromBase || consumedBaseIndices.has(entry.baseIdx);
            const baseIsDom = !entry.fromMarkdown || baseOverwrittenByDom.has(entry.item);
            const allowEntryBusy = allowPass2Busy && (!entry.fromBase || lastBaseTextIdxInTurn < 0 || entry.baseIdx === lastBaseTextIdxInTurn);
            return classifyAssistantMatch(entry.item.text, dm.text, {
              busy: allowEntryBusy,
              allowCoveredPrefix: Boolean(!isDomActiveTailTurn && entry.fromBase && !dmIsMd && (lastBaseTextIdxInTurn < 0 || entry.baseIdx === lastBaseTextIdxInTurn)),
              exactOnly,
              baseIsDom,
              domIsMarkdown: dmIsMd,
              copyButtonCodeStarts: extractDomCopyButtonCodeStarts(dm)
            }) > 0;
          })
        : null;
      if (dupEntry) {
        mergeDomMetaIntoTarget(dupEntry.item, dm);
      } else {
        // 权威空闲轨迹保护：在语言服务与桌面端均确认空闲且轨迹已与当前空闲签名对齐时，
        // 同一已回复轮次内的非 Markdown 桌面 DOM 容器必为同一轮的渲染副本，仅合并元数据绝不重复追加 dom-tail
        if (
          options.authoritativeIdle === true &&
          !options.isolated &&
          !dmIsMd &&
          !seenNewDomUserInPass2 &&
          dm.role === 'assistant' &&
          dHasText
        ) {
          const lastBaseAsstEntry = [...currentTurnEntries]
            .reverse()
            .find((e) => e.fromBase && e.item?.role === 'assistant' && Boolean(normMsgPrefix(e.item.text)));
          if (lastBaseAsstEntry) {
            mergeDomMetaIntoTarget(lastBaseAsstEntry.item, dm);
            continue;
          }
        }
        // 流式纯思考卡转正文交接：若本轮末尾是无正文纯思考卡，合并其思考到新回复并移除临时卡
        const pendingThinkIdx = (dm.role === 'assistant' && dHasText)
          ? baseList.findIndex((bm, idx) => idx > currentTurnStartIdx && bm.role === 'assistant' && !normMsgPrefix(bm.text) && !bm.highRisk && (bm.thoughtLabel || bm.thoughtText))
          : -1;
        if (pendingThinkIdx >= 0) {
          const prevThink = baseList[pendingThinkIdx];
          const prevThoughts = Array.isArray(prevThink.thoughts) && prevThink.thoughts.length
            ? prevThink.thoughts
            : (prevThink.thoughtText ? [prevThink.thoughtText] : []);
          const nextThoughts = Array.isArray(dm.thoughts) && dm.thoughts.length
            ? dm.thoughts
            : (dm.thoughtText ? [dm.thoughtText] : []);
          const combinedThoughts = prevThoughts.slice();
          for (const t of nextThoughts) {
            if (t && !combinedThoughts.includes(t)) combinedThoughts.push(t);
          }
          const promoted = {
            ...dm,
            id: `dom-tail-${j}`,
            thoughtLabel: dm.thoughtLabel || prevThink.thoughtLabel || (combinedThoughts.length ? '思考过程' : ''),
            thoughtText: combinedThoughts.join('\n\n') || dm.thoughtText || prevThink.thoughtText || '',
            ...(combinedThoughts.length ? { thoughts: combinedThoughts, thoughtCount: combinedThoughts.length } : {})
          };
          baseList.splice(pendingThinkIdx, 1, promoted);
          const turnPos = currentTurnEntries.findIndex((e) => e.baseIdx === pendingThinkIdx || e.item === prevThink);
          if (turnPos >= 0) currentTurnEntries.splice(turnPos, 1, { item: promoted, baseIdx: pendingThinkIdx, fromBase: false, fromMarkdown: dmIsMd });
          else currentTurnEntries.push({ item: promoted, baseIdx: pendingThinkIdx, fromBase: false, fromMarkdown: dmIsMd });
        } else {
          const item = { ...dm, id: `dom-tail-${j}` };
          baseList.push(item);
          currentTurnEntries.push({ item, baseIdx: baseList.length - 1, fromBase: false, fromMarkdown: dmIsMd });
        }
      }
    }
  } else if (lastBaseUserIdx < 0 && domList.length) {
    for (let j = 0; j < domList.length; j++) {
      const dm = domList[j];
      if (dm.role === 'user') baseList.push({ ...dm, id: `dom-tail-${j}` });
    }
  }

  return baseList.map((m, idx) => ({ ...m, msgIndex: idx }));
}

function mergeUniqueQueuedLists(baseList, incomingList, mergeMeta = false) {
  if (!Array.isArray(baseList)) return [];
  if (!Array.isArray(incomingList) || !incomingList.length) return baseList;
  const getQImgCount = (q) => {
    if (Array.isArray(q?.images)) return q.images.length;
    if (Array.isArray(q?.attachments)) return q.attachments.length;
    if (Array.isArray(q?.media)) return q.media.length;
    return 0;
  };
  const hasQMedia = (q) => Boolean(
    q?.hasMedia ||
    getQImgCount(q) > 0 ||
    /\[(?:附带\s*\d+\s*张图片|图片附件|图片\s*×\d+)\]/.test(String(q?.text || ''))
  );
  const normQText = (q) => {
    const raw = typeof q === 'string' ? q : q?.text;
    const stripped = (q && typeof q === 'object' && hasQMedia(q))
      ? stripDisplayMediaSuffixFromQueuedText(raw, true)
      : stripUserMediaMarkers(raw);
    return String(stripped || '')
      .replace(/[\u2066-\u2069\u200B-\u200D\uFEFF]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  };
  const isOptimisticQueueId = (raw) => /^opt-/i.test(String(raw || '').trim());
  const getStableId = (q) => {
    const raw = String(q?.messageId || '').trim();
    return (raw && !isOptimisticQueueId(raw)) ? raw : '';
  };
  const getClientQueueId = (q) => {
    const explicitCid = String(q?.clientMessageId || '').trim();
    if (explicitCid) return explicitCid;
    const raw = String(q?.messageId || '').trim();
    return isOptimisticQueueId(raw) ? raw : '';
  };
  const queueMatchKey = (q) => `${normQText(q)}::img=${getQImgCount(q)}`;
  const mergeMatchedMeta = (target, incoming, overwriteDomIndex = false) => {
    if (!target || !incoming || !mergeMeta) return;
    if (Number.isInteger(incoming.domIndex) && (overwriteDomIndex || !Number.isInteger(target.domIndex))) {
      target.domIndex = incoming.domIndex;
    }
    if ((!Array.isArray(target.images) || !target.images.length) && Array.isArray(incoming.images) && incoming.images.length) {
      target.images = incoming.images;
    }
    if (!target.hasMedia && hasQMedia(incoming)) {
      target.hasMedia = true;
    }
  };

  const idMap = new Map();
  const clientIdMap = new Map();
  for (let i = 0; i < baseList.length; i++) {
    const bid = getStableId(baseList[i]);
    if (bid && !idMap.has(bid)) {
      idMap.set(bid, { item: baseList[i], idx: i });
    }
    const bcid = getClientQueueId(baseList[i]);
    if (bcid && !clientIdMap.has(bcid)) {
      clientIdMap.set(bcid, { item: baseList[i], idx: i });
    }
  }

  // 第一轮：优先按稳定服务端 messageId（或精确 clientMessageId）匹配并消耗对应基准项，防止同行额外无 ID/异 ID 项误用其文本配额
  const matchedBaseIndices = new Set();
  const handledIncomingIndices = new Set();
  for (let i = 0; i < incomingList.length; i++) {
    const iq = incomingList[i];
    if (!iq || typeof iq !== 'object') {
      handledIncomingIndices.add(i);
      continue;
    }
    const iqId = getStableId(iq);
    const iqClientId = getClientQueueId(iq);
    let hit = (iqId && idMap.get(iqId)) || null;
    if (!hit && iqClientId) {
      const cidHit = clientIdMap.get(iqClientId);
      if (cidHit && (!iqId || !getStableId(cidHit.item))) hit = cidHit;
    }
    if (hit && !matchedBaseIndices.has(hit.idx)) {
      matchedBaseIndices.add(hit.idx);
      handledIncomingIndices.add(i);
      mergeMatchedMeta(hit.item, iq, true);
      if (iqId && !getStableId(hit.item)) {
        hit.item.messageId = iqId;
        if (!hit.item.id || isOptimisticQueueId(hit.item.id)) hit.item.id = iqId;
        idMap.set(iqId, hit);
      }
    }
  }

  const unmatchedStableByKey = new Map();
  const unmatchedIdlessByKey = new Map();
  for (let i = 0; i < baseList.length; i++) {
    if (matchedBaseIndices.has(i)) continue;
    const bq = baseList[i];
    if (!bq || typeof bq !== 'object') continue;
    const k = queueMatchKey(bq);
    if (getStableId(bq)) {
      if (!unmatchedStableByKey.has(k)) unmatchedStableByKey.set(k, []);
      unmatchedStableByKey.get(k).push({ item: bq, idx: i });
    } else {
      if (!unmatchedIdlessByKey.has(k)) unmatchedIdlessByKey.set(k, []);
      unmatchedIdlessByKey.get(k).push({ item: bq, idx: i });
    }
  }

  const takeFirstUnmatched = (poolMap, k) => {
    const bucket = poolMap.get(k);
    if (!bucket || !bucket.length) return null;
    while (bucket.length) {
      const cand = bucket.shift();
      if (!matchedBaseIndices.has(cand.idx)) {
        matchedBaseIndices.add(cand.idx);
        return cand;
      }
    }
    return null;
  };

  const upgradeBoundBaseItem = (hit, iq, iqId) => {
    mergeMatchedMeta(hit.item, iq, true);
    hit.item.messageId = iqId;
    if (!hit.item.id || isOptimisticQueueId(hit.item.id)) hit.item.id = iqId;
    const upgradedRec = { item: hit.item, idx: hit.idx };
    idMap.set(iqId, upgradedRec);
    const iqCid = getClientQueueId(iq);
    if (iqCid && !clientIdMap.has(iqCid)) clientIdMap.set(iqCid, upgradedRec);
  };

  // Pass 2a-1：携带稳定 ID 的 incoming 优先按严格 queueMatchKey 绑定无 ID 基准项（绝不让在前的无 ID incoming 抢占合法绑定候选）
  for (let i = 0; i < incomingList.length; i++) {
    if (handledIncomingIndices.has(i)) continue;
    const iq = incomingList[i];
    const iqId = getStableId(iq);
    if (!iqId) continue;
    if (idMap.has(iqId)) {
      handledIncomingIndices.add(i);
      mergeMatchedMeta(idMap.get(iqId).item, iq, false);
      continue;
    }
    const k = queueMatchKey(iq);
    // 携带非空稳定 ID 时，绝不能因文本/图数相同而吞并另一个已有不同稳定 ID 的项；仅可绑定无 ID 项（如 traj 与 Fiber）
    const idlessHit = takeFirstUnmatched(unmatchedIdlessByKey, k);
    if (idlessHit) {
      handledIncomingIndices.add(i);
      upgradeBoundBaseItem(idlessHit, iq, iqId);
    }
  }

  // Pass 2a-2：无稳定 ID 的 incoming 先按严格 queueMatchKey 仅匹配「已有稳定 ID」基准项（不抢占无 ID 基准项，留给 Pass 2b-1 稳定 ID 绑定）
  for (let i = 0; i < incomingList.length; i++) {
    if (handledIncomingIndices.has(i)) continue;
    const iq = incomingList[i];
    if (getStableId(iq)) continue;
    const k = queueMatchKey(iq);
    const stableHit = takeFirstUnmatched(unmatchedStableByKey, k);
    if (stableHit) {
      handledIncomingIndices.add(i);
      mergeMatchedMeta(stableHit.item, iq, false);
    }
  }

  // Pass 2b：构建文本回退池（均检查 matchedBaseIndices）
  const unmatchedStableByTextOnly = new Map();
  const unmatchedIdlessByTextOnly = new Map();
  for (let i = 0; i < baseList.length; i++) {
    if (matchedBaseIndices.has(i)) continue;
    const bq = baseList[i];
    if (!bq || typeof bq !== 'object') continue;
    const txt = normQText(bq);
    if (!txt) continue;
    if (getStableId(bq)) {
      if (!unmatchedStableByTextOnly.has(txt)) unmatchedStableByTextOnly.set(txt, []);
      unmatchedStableByTextOnly.get(txt).push({ item: bq, idx: i });
    } else {
      if (!unmatchedIdlessByTextOnly.has(txt)) unmatchedIdlessByTextOnly.set(txt, []);
      unmatchedIdlessByTextOnly.get(txt).push({ item: bq, idx: i });
    }
  }

  const takeFirstMediaFallback = (poolMap, txt, iq) => {
    const bucket = poolMap.get(txt);
    if (!bucket || !bucket.length) return null;
    const iqImgCnt = getQImgCount(iq);
    const iqHasMedia = hasQMedia(iq);
    for (let bi = 0; bi < bucket.length; bi++) {
      const cand = bucket[bi];
      if (matchedBaseIndices.has(cand.idx)) continue;
      const bqImgCnt = getQImgCount(cand.item);
      const bqHasMedia = hasQMedia(cand.item);
      if ((iqImgCnt === 0 && bqHasMedia) || (bqImgCnt === 0 && iqHasMedia)) {
        bucket.splice(bi, 1);
        matchedBaseIndices.add(cand.idx);
        return cand;
      }
    }
    return null;
  };

  // Pass 2b-1：携带稳定 ID 的 incoming 在无 ID 项消耗无 ID 基准项之前，先完成单侧缺缩略图回退绑定
  for (let i = 0; i < incomingList.length; i++) {
    if (handledIncomingIndices.has(i)) continue;
    const iq = incomingList[i];
    const iqId = getStableId(iq);
    if (!iqId) continue;
    if (idMap.has(iqId)) {
      handledIncomingIndices.add(i);
      mergeMatchedMeta(idMap.get(iqId).item, iq, false);
      continue;
    }
    const txt = normQText(iq);
    const idlessFbHit = txt ? takeFirstMediaFallback(unmatchedIdlessByTextOnly, txt, iq) : null;
    if (idlessFbHit) {
      handledIncomingIndices.add(i);
      upgradeBoundBaseItem(idlessFbHit, iq, iqId);
    }
  }

  // Pass 2a-3：全部稳定 ID 绑定（严格+回退）完成后，无稳定 ID 的 incoming 再按严格 queueMatchKey 匹配剩余无 ID 基准项（保持无 ID 多重集 1 对 1 契约）
  for (let i = 0; i < incomingList.length; i++) {
    if (handledIncomingIndices.has(i)) continue;
    const iq = incomingList[i];
    if (getStableId(iq)) continue;
    const k = queueMatchKey(iq);
    const idlessExactHit = takeFirstUnmatched(unmatchedIdlessByKey, k);
    if (idlessExactHit) {
      handledIncomingIndices.add(i);
      mergeMatchedMeta(idlessExactHit.item, iq, false);
    }
  }

  // Pass 2b-2：无稳定 ID 的 incoming 回退媒体匹配（优先匹配已有稳定 ID 项，再匹配无 ID 项）
  for (let i = 0; i < incomingList.length; i++) {
    if (handledIncomingIndices.has(i)) continue;
    const iq = incomingList[i];
    if (getStableId(iq)) continue;
    const txt = normQText(iq);
    const anyFbHit = txt
      ? (takeFirstMediaFallback(unmatchedStableByTextOnly, txt, iq) || takeFirstMediaFallback(unmatchedIdlessByTextOnly, txt, iq))
      : null;
    if (anyFbHit) {
      handledIncomingIndices.add(i);
      mergeMatchedMeta(anyFbHit.item, iq, false);
    }
  }

  // Pass 3：按原始 incoming 顺序追加真正新增的未匹配项
  for (let i = 0; i < incomingList.length; i++) {
    if (handledIncomingIndices.has(i)) continue;
    const iq = incomingList[i];
    const iqId = getStableId(iq);
    if (iqId && idMap.has(iqId)) {
      mergeMatchedMeta(idMap.get(iqId).item, iq, false);
      continue;
    }
    baseList.push(iq);
    if (iqId) {
      idMap.set(iqId, { item: iq, idx: baseList.length - 1 });
    }
  }
  return baseList;
}

function createConversationHistoryManager(managerOptions = {}) {
  const cache = new Map();
  const pendingMsgCache = new Map();
  const pendingRawUiCache = new Map();
  const lastUserConfigMap = new Map();
  const promptOverrideCache = new Map();
  const incrementalTailMetaMap = new Map();
  const inflightMap = new Map();
  const pendingInflightMap = new Map();
  const fetchGenMap = new Map();
  const invalidatedGenMap = new Map();
  const pendingFetchGenMap = new Map();
  const pendingInvalidatedGenMap = new Map();
  const MAX_CACHE_ENTRIES = Math.max(1, Number(managerOptions.maxCacheEntries) || 6);
  const MAX_CACHE_BYTES = Math.max(64 * 1024, Number(managerOptions.maxCacheBytes) || (32 * 1024 * 1024));
  const IDLE_TTL_MS = Math.max(1000, Number(managerOptions.idleTtlMs) || (10 * 60 * 1000));
  const MAX_PROMPT_OVERRIDE_ENTRIES = 16;
  const DEFAULT_TAIL_WINDOW_STEPS = Math.max(20, Number(managerOptions.tailWindowSteps) || 260);
  const TAIL_WINDOW_MIN_TOTAL_STEPS = Math.max(DEFAULT_TAIL_WINDOW_STEPS, Number(managerOptions.tailWindowMinSteps) || 300);
  const MAX_FETCH_GEN_ENTRIES = 2000;
  let totalCacheBytes = 0;
  let globalFetchSeq = 0;
  let globalPendingSeq = 0;

  function estimateHistoryEntryBytes(rec) {
    if (!rec || typeof rec !== 'object') return 0;
    let bytes = 512;
    const countList = (list) => {
      if (!Array.isArray(list)) return;
      for (const m of list) {
        if (!m || typeof m !== 'object') continue;
        bytes += 128;
        if (typeof m.text === 'string') bytes += m.text.length * 2;
        if (typeof m.thoughtText === 'string') bytes += m.thoughtText.length * 2;
        if (typeof m.html === 'string') bytes += m.html.length * 2;
        if (Array.isArray(m.attachments)) {
          for (const att of m.attachments) {
            if (att && typeof att.dataUrl === 'string') bytes += att.dataUrl.length * 2;
            else bytes += 128;
          }
        }
      }
    };
    countList(rec.trajMsgs);
    countList(rec.domTail);
    return bytes;
  }

  function evictSession(sessionId) {
    const sid = String(sessionId || '').trim();
    if (!sid) return;
    const old = cache.get(sid);
    if (old) {
      totalCacheBytes = Math.max(0, totalCacheBytes - (old._approxBytes || 0));
      cache.delete(sid);
    }
    incrementalTailMetaMap.delete(sid);
    lastUserConfigMap.delete(sid);
    pendingMsgCache.delete(sid);
    pendingRawUiCache.delete(sid);
    promptOverrideCache.delete(sid);
  }

  function pruneIdleCacheEntries(nowMs = Date.now(), excludeSid = '') {
    for (const [k, entry] of Array.from(cache.entries())) {
      if (k === excludeSid) continue;
      const accessAt = Number(entry?.lastAccessAt || 0);
      if (accessAt > 0 && (nowMs - accessAt) > IDLE_TTL_MS) {
        evictSession(k);
      }
    }
  }

  function buildStepAnchorSig(step) {
    if (!step || typeof step !== 'object') return '';
    const attCount = extractTrajectoryUserAttachments(step.userInput).length;
    const createdAt = String(step.metadata?.createdAt || '').trim();
    return `${String(step.type || '')}|${attCount}|${createdAt}|${formatTrajectoryUserInput(step.userInput).slice(0, 80)}`;
  }

  function setIncrementalTailMeta(sid, meta) {
    if (!sid || !meta) return;
    if (incrementalTailMetaMap.has(sid)) incrementalTailMetaMap.delete(sid);
    incrementalTailMetaMap.set(sid, meta);
    while (incrementalTailMetaMap.size > MAX_CACHE_ENTRIES) {
      const oldestKey = incrementalTailMetaMap.keys().next().value;
      if (oldestKey !== undefined) incrementalTailMetaMap.delete(oldestKey);
      else break;
    }
  }

  function pickTurnAnchorInSteps(stepsList, minAbsoluteOffset = 200, baseOffset = 0) {
    if (!Array.isArray(stepsList) || stepsList.length < 2) return -1;
    const userIndices = [];
    for (let i = stepsList.length - 1; i >= 0; i--) {
      const st = stepsList[i];
      if (!st || st.type !== 'CORTEX_STEP_TYPE_USER_INPUT') continue;
      if (isQueuedTrajectoryUserStep(st)) continue;
      const hasMeaningfulInput = Boolean(formatTrajectoryUserInput(st.userInput) || extractTrajectoryUserAttachments(st.userInput).length > 0);
      if (!hasMeaningfulInput) continue;
      if ((baseOffset + i) >= minAbsoluteOffset && i < stepsList.length) {
        userIndices.push(i);
        if (userIndices.length >= 3) break;
      }
    }
    if (!userIndices.length) return -1;
    // 优先倒数第 3 个用户输入；若距末尾 > 600 步则退而取倒数第 2 个或最后一个
    for (let idx = userIndices.length - 1; idx >= 0; idx--) {
      const cand = userIndices[idx];
      if ((stepsList.length - cand) <= 600 || idx === 0) {
        return cand;
      }
    }
    return userIndices[0];
  }

  function nextPendingGen(sessionId) {
    const next = ++globalPendingSeq;
    if (pendingFetchGenMap.has(sessionId)) pendingFetchGenMap.delete(sessionId);
    pendingFetchGenMap.set(sessionId, next);
    while (pendingFetchGenMap.size > MAX_FETCH_GEN_ENTRIES) {
      const oldestKey = pendingFetchGenMap.keys().next().value;
      if (oldestKey !== undefined) pendingFetchGenMap.delete(oldestKey);
      else break;
    }
    return next;
  }

  function getCachedUserConfig(sessionId) {
    const sid = String(sessionId || '').trim();
    return sid ? (lastUserConfigMap.get(sid) || null) : null;
  }

  async function fetchPendingAgentMessages(sessionId, options = {}) {
    const sid = String(sessionId || '').trim();
    if (!sid || sid === '__new__' || sid === 'new') return null;
    if (typeof options.fetchPendingAgentMessages === 'function') {
      return await options.fetchPendingAgentMessages(sid, options);
    }
    const nowMs = Date.now();
    const forceBypass = Boolean(options.bypassCache || options.bypassHistoryCache);
    const pendingTtlMs = options.busy ? 900 : 2000;
    const cached = pendingMsgCache.get(sid);
    if (!forceBypass && cached && (nowMs - cached.at) < pendingTtlMs) {
      return cached.isNull ? null : cached.list;
    }
    if (!forceBypass && pendingInflightMap.has(sid)) {
      return await pendingInflightMap.get(sid);
    }
    const reqGen = nextPendingGen(sid);
    const workPromise = (async () => {
      const api = await resolveLocalApi(options);
      if (!api || typeof api.callStreamFirstFrame !== 'function') return null;
      const streamTimeoutMs = options.sendFastPath
        ? (options.busy ? 220 : 160)
        : (options.busy ? 750 : 450);
      try {
        const firstFrame = await api.callStreamFirstFrame(
          'StreamAgentStateUpdates',
          {
            conversationId: sid,
            subscriberId: `ag-remote-q-${nowMs}`,
            initialStepsPageBounds: { startIndex: 0, endIndexExclusive: 0 },
            initialGeneratorMetadatasPageBounds: { startIndex: 0, endIndexExclusive: 0 },
            initialExecutorMetadatasPageBounds: { startIndex: 0, endIndexExclusive: 0 }
          },
          streamTimeoutMs
        );
        const latestPendingGen = pendingFetchGenMap.get(sid) || 0;
        const invPendingGen = pendingInvalidatedGenMap.get(sid) || 0;
        const currentCached = pendingMsgCache.get(sid);
        if (
          reqGen < latestPendingGen ||
          reqGen <= invPendingGen ||
          (currentCached && (currentCached.gen || 0) > reqGen)
        ) {
          return (currentCached && (currentCached.gen || 0) > reqGen && !currentCached.isNull && Array.isArray(currentCached.list))
            ? currentCached.list
            : null;
        }
        if (!firstFrame || typeof firstFrame !== 'object' || !hasExplicitPendingAgentMessagesUpdate(firstFrame)) {
          if (pendingMsgCache.size >= MAX_CACHE_ENTRIES && !pendingMsgCache.has(sid)) {
            const oldest = pendingMsgCache.keys().next().value;
            if (oldest !== undefined) pendingMsgCache.delete(oldest);
          }
          const cacheAt = (!firstFrame || typeof firstFrame !== 'object')
            ? (Date.now() - Math.max(0, pendingTtlMs - 1200))
            : Date.now();
          pendingMsgCache.set(sid, { list: null, isNull: true, at: cacheAt, gen: reqGen });
          return null;
        }
        const rawMap = new Map();
        const list = extractPendingAgentMessagesFromUpdate(firstFrame, {
          onRawRecord: (rec) => {
            if (rec?.messageId) rawMap.set(rec.messageId, rec);
          }
        });
        if (invPendingGen > 0 && reqGen > invPendingGen) {
          pendingInvalidatedGenMap.delete(sid);
        }
        if (pendingMsgCache.size >= MAX_CACHE_ENTRIES && !pendingMsgCache.has(sid)) {
          const oldest = pendingMsgCache.keys().next().value;
          if (oldest !== undefined) pendingMsgCache.delete(oldest);
        }
        if (pendingRawUiCache.size >= MAX_CACHE_ENTRIES && !pendingRawUiCache.has(sid)) {
          const oldestRaw = pendingRawUiCache.keys().next().value;
          if (oldestRaw !== undefined) pendingRawUiCache.delete(oldestRaw);
        }
        pendingMsgCache.set(sid, { list, isNull: false, at: Date.now(), gen: reqGen });
        pendingRawUiCache.set(sid, rawMap);
        return list;
      } catch {
        return null;
      } finally {
        if (pendingInflightMap.get(sid) === workPromise) {
          pendingInflightMap.delete(sid);
        }
      }
    })();
    pendingInflightMap.set(sid, workPromise);
    return await workPromise;
  }

  async function resolvePendingMessageForEdit(sessionId, messageId, options = {}) {
    const sid = String(sessionId || '').trim();
    const mid = String(messageId || '').trim();
    if (!sid || !mid) return null;
    const cachedRaw = pendingRawUiCache.get(sid)?.get(mid);
    if (cachedRaw) return cachedRaw;
    const list = await fetchPendingAgentMessages(sid, { ...options, bypassCache: true }).catch(() => null);
    const afterFetchRaw = pendingRawUiCache.get(sid)?.get(mid);
    if (afterFetchRaw) return afterFetchRaw;
    if (Array.isArray(list)) {
      const hit = list.find((item) => item && (String(item.messageId || item.id || '').trim() === mid));
      if (hit) {
        return {
          messageId: mid,
          text: String(hit.text || ''),
          ui: hit.ui || ((Array.isArray(hit.media) || Array.isArray(hit.images) || Array.isArray(hit.items)) ? hit : null),
          hasMedia: Boolean(hit.hasMedia || (Array.isArray(hit.media) && hit.media.length) || (Array.isArray(hit.images) && hit.images.length))
        };
      }
    }
    return null;
  }

  function touchCache(sessionId, rec, nowOverride = 0) {
    const sid = String(sessionId || '').trim();
    if (!sid || !rec) return;
    const nowMs = nowOverride > 0 ? nowOverride : Date.now();
    pruneIdleCacheEntries(nowMs, sid);
    const prev = cache.get(sid);
    if (prev) {
      totalCacheBytes = Math.max(0, totalCacheBytes - (prev._approxBytes || 0));
      cache.delete(sid);
    }
    const approxBytes = estimateHistoryEntryBytes(rec);
    const storedRec = {
      ...rec,
      lastAccessAt: nowMs,
      _approxBytes: approxBytes
    };
    cache.set(sid, storedRec);
    totalCacheBytes += approxBytes;
    while (cache.size > MAX_CACHE_ENTRIES || (totalCacheBytes > MAX_CACHE_BYTES && cache.size > 1)) {
      const oldestKey = cache.keys().next().value;
      if (oldestKey === undefined || oldestKey === sid) break;
      evictSession(oldestKey);
    }
  }

  function nextFetchGen(sessionId) {
    // 使用全局单调递增序号，即使某 sessionId 被 LRU 淘汰后再次请求，也绝不会复用旧代次 1，彻底防止晚归旧请求覆盖新结果
    const next = ++globalFetchSeq;
    if (fetchGenMap.has(sessionId)) fetchGenMap.delete(sessionId);
    fetchGenMap.set(sessionId, next);
    while (fetchGenMap.size > MAX_FETCH_GEN_ENTRIES) {
      const oldestKey = fetchGenMap.keys().next().value;
      if (oldestKey !== undefined) fetchGenMap.delete(oldestKey);
      else break;
    }
    return next;
  }

  function findInflightBySession(sessionId) {
    const prefix = `${sessionId}\n`;
    for (const [key, entry] of inflightMap.entries()) {
      if (key.startsWith(prefix)) return entry;
    }
    return null;
  }

  async function fetchTrajectoryMessages(sessionId, options = {}) {
    const sid = String(sessionId || '').trim();
    if (!sid) return null;
    const customConnect = options.localApiConnect || globalThis.__AG_REMOTE_TEST_API__;
    if (!customConnect && isCatalogTestEnv()) return null;

    const reqSig = String(options.trajSig || '').trim();
    const reqStepCount = reqSig ? (Number(reqSig.split('|')[1]) || 0) : 0;
    const isHeavySession = reqStepCount >= 400 || Boolean(options.singleflightSession);
    const forceBypass = Boolean(options.bypassCache || options.bypassHistoryCache);
    const inflightKey = `${sid}\n${reqSig}`;
    if (!forceBypass) {
      const exactEntry = inflightMap.get(inflightKey);
      const invGen = invalidatedGenMap.get(sid) || 0;
      if (exactEntry && (exactEntry.gen || 0) > invGen) {
        return await exactEntry.promise;
      }
      const anyEntry = findInflightBySession(sid);
      const anyAgeMs = anyEntry ? (Date.now() - (anyEntry.startedAt || 0)) : 0;
      const waitingUpgrade = Boolean(options.waiting && anyEntry && !anyEntry.waiting);
      const canCoalesceCrossSig = Boolean(
        anyEntry &&
        !waitingUpgrade &&
        (anyEntry.gen || 0) > invGen &&
        anyAgeMs < 10000 &&
        (
          reqSig === '' ||
          anyEntry.heavy === true ||
          (isHeavySession && !incrementalTailMetaMap.has(sid)) ||
          (!customConnect && anyAgeMs >= 250)
        )
      );
      if (canCoalesceCrossSig) {
        return await anyEntry.promise;
      }
    }

    const gen = nextFetchGen(sid);
    const startedAt = Date.now();
    const enableTail = !customConnect || options.enableIncrementalTail === true;
    let entry = null;
    const promise = (async () => {
      try {
        if (enableTail && incrementalTailMetaMap.has(sid)) {
          const tailMeta = incrementalTailMetaMap.get(sid);
          if (tailMeta && Number.isInteger(tailMeta.anchorStep) && tailMeta.anchorStep >= 200 && Array.isArray(tailMeta.prefixMessages)) {
            const tailSteps = [];
            let nextOff = tailMeta.anchorStep;
            let reachedEof = false;
            let pageFailed = false;
            for (let page = 0; page < 32; page++) {
              const stepRes = await callLocalLanguageServer(
                'GetCascadeTrajectorySteps',
                { cascadeId: sid, stepOffset: nextOff, trajectoryVerbosity: 3 },
                4000,
                options
              ).catch(() => null);
              if (!stepRes || !Array.isArray(stepRes.steps)) {
                pageFailed = true;
                break;
              }
              const chunk = stepRes.steps;
              if (!chunk.length) {
                reachedEof = true;
                break;
              }
              tailSteps.push(...chunk);
              nextOff += chunk.length;
            }
            if (!pageFailed && reachedEof && (!reqStepCount || nextOff >= reqStepCount) && tailSteps.length > 0 && buildStepAnchorSig(tailSteps[0]) === tailMeta.anchorSig) {
              for (let i = tailSteps.length - 1; i >= 0; i--) {
                const uiCfg = tailSteps[i]?.userInput?.userConfig || tailSteps[i]?.userInput?.lastUserConfig;
                if (uiCfg && typeof uiCfg === 'object') {
                  if (lastUserConfigMap.size >= MAX_CACHE_ENTRIES && !lastUserConfigMap.has(sid)) {
                    const oldest = lastUserConfigMap.keys().next().value;
                    if (oldest !== undefined) lastUserConfigMap.delete(oldest);
                  }
                  lastUserConfigMap.set(sid, uiCfg);
                  break;
                }
              }
              const reqStatus = reqSig ? reqSig.split('|')[0] : '';
              const tailMsgs = extractMessagesFromTrajectorySteps(tailSteps, {
                lazyHtml: true,
                stepOffset: tailMeta.anchorStep,
                trajectoryStatus: reqStatus,
                isTerminal: isTerminalEmptyReplyStatus(reqStatus)
              });
              const queuedMessages = extractQueuedMessagesFromTrajectorySteps(tailSteps, null, { stepOffset: tailMeta.anchorStep });
              const tailInteractions = extractInteractionsFromTrajectorySteps(tailSteps, {
                cascadeId: sid,
                trajectoryId: tailMeta.trajectoryId || '',
                stepOffset: tailMeta.anchorStep
              });
              const pendingPrompts = tailInteractions.pendingPrompts.length > 0
                ? tailInteractions.pendingPrompts
                : extractPendingPromptsFromTrajectorySteps(tailSteps, { stepOffset: tailMeta.anchorStep });
              const tailSubTasks = extractSubagentsAndTasksFromSteps(tailSteps, { nowMs: Date.now() });
              const mergedSubMap = new Map();
              for (const sh of (Array.isArray(tailMeta.prefixSubagentHints) ? tailMeta.prefixSubagentHints : [])) {
                if (sh && sh.id) mergedSubMap.set(sh.id, sh);
              }
              for (const sh of (tailSubTasks.subagentHints || [])) {
                if (sh && sh.id) mergedSubMap.set(sh.id, sh);
              }
              const mergedTaskMap = new Map();
              for (const bt of (Array.isArray(tailMeta.prefixBackgroundTasks) ? tailMeta.prefixBackgroundTasks : [])) {
                const key = String(bt?.taskId || bt?.id || '');
                if (key) mergedTaskMap.set(key, bt);
              }
              for (const bt of (tailSubTasks.backgroundTasks || [])) {
                const key = String(bt?.taskId || bt?.id || '');
                if (key) mergedTaskMap.set(key, bt);
              }
              const fullMsgs = tailMeta.prefixMessages.concat(tailMsgs);
              if (tailSteps.length > 600) {
                const relAnchor = pickTurnAnchorInSteps(tailSteps, 200, tailMeta.anchorStep);
                if (relAnchor > 0) {
                  const promotedSteps = tailSteps.slice(0, relAnchor);
                  const promotedPrefix = tailMeta.prefixMessages.concat(
                    extractMessagesFromTrajectorySteps(promotedSteps, {
                      lazyHtml: true,
                      stepOffset: tailMeta.anchorStep,
                      endFlushTag: String(tailMeta.anchorStep + relAnchor),
                      isTerminal: false
                    })
                  );
                  const promotedSubTasks = extractSubagentsAndTasksFromSteps(promotedSteps, { nowMs: Date.now() });
                  const nextPrefSubMap = new Map();
                  for (const sh of (Array.isArray(tailMeta.prefixSubagentHints) ? tailMeta.prefixSubagentHints : [])) {
                    if (sh && sh.id) nextPrefSubMap.set(sh.id, sh);
                  }
                  for (const sh of (promotedSubTasks.subagentHints || [])) {
                    if (sh && sh.id) nextPrefSubMap.set(sh.id, sh);
                  }
                  const nextPrefTaskMap = new Map();
                  for (const bt of (Array.isArray(tailMeta.prefixBackgroundTasks) ? tailMeta.prefixBackgroundTasks : [])) {
                    const key = String(bt?.taskId || bt?.id || '');
                    if (key) nextPrefTaskMap.set(key, bt);
                  }
                  for (const bt of (promotedSubTasks.backgroundTasks || [])) {
                    const key = String(bt?.taskId || bt?.id || '');
                    if (key) nextPrefTaskMap.set(key, bt);
                  }
                  setIncrementalTailMeta(sid, {
                    anchorStep: tailMeta.anchorStep + relAnchor,
                    anchorSig: buildStepAnchorSig(tailSteps[relAnchor]),
                    trajectoryId: tailMeta.trajectoryId || '',
                    prefixMessages: promotedPrefix,
                    prefixSubagentHints: Array.from(nextPrefSubMap.values()),
                    prefixBackgroundTasks: Array.from(nextPrefTaskMap.values())
                  });
                }
              }
                return {
                  messages: fullMsgs,
                  queuedMessages,
                  pendingPrompts,
                  pendingApprovals: tailInteractions.pendingApprovals,
                  hasWaitingStep: tailInteractions.hasWaitingStep,
                  subagentHints: Array.from(mergedSubMap.values()),
                  backgroundTasks: Array.from(mergedTaskMap.values()),
                  windowStartStep: 0,
                  hasEarlierSteps: false,
                  fetchedSig: reqSig,
                  gen,
                  startedAt
                };
              }
              if (!pageFailed) {
                incrementalTailMetaMap.delete(sid);
              }
            } else {
              incrementalTailMetaMap.delete(sid);
            }
          }

        const customWindowStart = Number.isInteger(options.windowStartStep) && options.windowStartStep >= 0
          ? options.windowStartStep
          : -1;
        const canUseTailWindow = Boolean(
          customWindowStart >= 0 ||
          (
            !options.forceFullHistory &&
            options.enableIncrementalTail !== true &&
            options.msgLimit !== 0 &&
            (!customConnect || options.enableTailWindow === true) &&
            reqStepCount >= TAIL_WINDOW_MIN_TOTAL_STEPS
          )
        );
        if (canUseTailWindow) {
          const windowStartStep = customWindowStart >= 0
            ? customWindowStart
            : Math.max(0, reqStepCount - DEFAULT_TAIL_WINDOW_STEPS);
          const windowSteps = [];
          let nextOff = windowStartStep;
          let windowPageFailed = false;
          const windowEndLimit = Number.isInteger(options.windowEndStep) && options.windowEndStep > windowStartStep
            ? options.windowEndStep
            : Infinity;
          for (let page = 0; page < 32 && nextOff < windowEndLimit; page++) {
            const stepRes = await callLocalLanguageServer(
              'GetCascadeTrajectorySteps',
              { cascadeId: sid, stepOffset: nextOff, trajectoryVerbosity: 3 },
              4000,
              options
            ).catch(() => null);
            if (!stepRes || !Array.isArray(stepRes.steps)) {
              windowPageFailed = true;
              break;
            }
            const chunk = stepRes.steps;
            if (!chunk.length) break;
            if (windowEndLimit !== Infinity && nextOff + chunk.length > windowEndLimit) {
              windowSteps.push(...chunk.slice(0, windowEndLimit - nextOff));
              nextOff = windowEndLimit;
              break;
            }
            windowSteps.push(...chunk);
            nextOff += chunk.length;
          }
          if (!windowPageFailed && windowSteps.length > 0) {
            for (let i = windowSteps.length - 1; i >= 0; i--) {
              const uiCfg = windowSteps[i]?.userInput?.userConfig || windowSteps[i]?.userInput?.lastUserConfig;
              if (uiCfg && typeof uiCfg === 'object') {
                if (lastUserConfigMap.size >= MAX_CACHE_ENTRIES && !lastUserConfigMap.has(sid)) {
                  const oldest = lastUserConfigMap.keys().next().value;
                  if (oldest !== undefined) lastUserConfigMap.delete(oldest);
                }
                lastUserConfigMap.set(sid, uiCfg);
                break;
              }
            }
            const winInteractions = extractInteractionsFromTrajectorySteps(windowSteps, {
              cascadeId: sid,
              stepOffset: windowStartStep
            });
            const winSubTasks = extractSubagentsAndTasksFromSteps(windowSteps, { nowMs: Date.now(), stepOffset: windowStartStep });
            const winStatus = reqSig ? reqSig.split('|')[0] : '';
            const winMsgs = extractMessagesFromTrajectorySteps(windowSteps, {
              lazyHtml: true,
              stepOffset: windowStartStep,
              trajectoryStatus: winStatus,
              isTerminal: windowEndLimit === Infinity && isTerminalEmptyReplyStatus(winStatus)
            });
            const winPrompts = winInteractions.pendingPrompts.length > 0
              ? winInteractions.pendingPrompts
              : extractPendingPromptsFromTrajectorySteps(windowSteps, { stepOffset: windowStartStep });
            return {
              messages: winMsgs,
              queuedMessages: extractQueuedMessagesFromTrajectorySteps(windowSteps, null, { stepOffset: windowStartStep }),
              pendingPrompts: winPrompts,
              pendingApprovals: winInteractions.pendingApprovals,
              hasWaitingStep: winInteractions.hasWaitingStep,
              subagentHints: winSubTasks.subagentHints,
              backgroundTasks: winSubTasks.backgroundTasks,
              windowStartStep,
              hasEarlierSteps: windowStartStep > 0,
              fetchedSig: reqSig,
              gen,
              startedAt
            };
          }
          if (customWindowStart >= 0) {
            return { messages: null, queuedMessages: null, pendingPrompts: null, pendingApprovals: null, hasWaitingStep: false, subagentHints: null, backgroundTasks: null, windowStartStep, hasEarlierSteps: windowStartStep > 0, fetchedSig: reqSig, gen, startedAt };
          }
        }

        const res = await callLocalLanguageServer('GetCascadeTrajectory', { cascadeId: sid, trajectoryVerbosity: 3 }, 8000, options).catch(() => null);
        let firstSteps = res?.trajectory?.steps;
        let usedStepsFallback = false;
        if (!Array.isArray(firstSteps)) {
          // Antigravity 2.39+ cloudproxy 云端会话 GetCascadeTrajectory 返回 501 unimplemented，回退 GetCascadeTrajectorySteps 分页读取
          const fallbackSteps = [];
          let fbOffset = 0;
          for (let pageIdx = 0; pageIdx < 60; pageIdx++) {
            const pageRes = await callLocalLanguageServer(
              'GetCascadeTrajectorySteps',
              { cascadeId: sid, stepOffset: fbOffset, trajectoryVerbosity: 3 },
              6000,
              options
            ).catch(() => null);
            const chunk = Array.isArray(pageRes?.steps) ? pageRes.steps : [];
            if (!chunk.length) break;
            fallbackSteps.push(...chunk);
            fbOffset += chunk.length;
          }
          if (!fallbackSteps.length) {
            return { messages: null, queuedMessages: null, pendingPrompts: null, fetchedSig: reqSig, gen, startedAt };
          }
          firstSteps = fallbackSteps;
          usedStepsFallback = true;
        }
        const allSteps = firstSteps.slice();
        const totalSteps = usedStepsFallback
          ? allSteps.length
          : Number(res?.numTotalSteps || res?.trajectory?.numTotalSteps || 0);
        if (totalSteps > allSteps.length) {
          const maxPages = Math.min(totalSteps + 1, 20000);
          let pagesFetched = 0;
          const probeRes = await callLocalLanguageServer(
            'GetCascadeTrajectorySteps',
            { cascadeId: sid, stepOffset: allSteps.length, trajectoryVerbosity: 3 },
            6000,
            options
          ).catch(() => null);
          const probeChunk = Array.isArray(probeRes?.steps) ? probeRes.steps : [];
          if (probeChunk.length > 0) {
            allSteps.push(...probeChunk);
            pagesFetched += 1;
            const pageSize = probeChunk.length;
            if (pageSize >= 20 && (totalSteps - allSteps.length) > pageSize && pagesFetched < maxPages) {
              const offsets = [];
              for (let off = allSteps.length; off < totalSteps && (pagesFetched + offsets.length) < maxPages; off += pageSize) {
                offsets.push(off);
              }
              if (offsets.length >= 2) {
                const results = new Array(offsets.length);
                let nextIdx = 0;
                const workerCount = Math.min(4, offsets.length);
                await Promise.all(Array.from({ length: workerCount }, async () => {
                  while (true) {
                    const i = nextIdx++;
                    if (i >= offsets.length) break;
                    const pageRes = await callLocalLanguageServer(
                      'GetCascadeTrajectorySteps',
                      { cascadeId: sid, stepOffset: offsets[i], trajectoryVerbosity: 3 },
                      6000,
                      options
                    ).catch(() => null);
                    results[i] = Array.isArray(pageRes?.steps) ? pageRes.steps : [];
                  }
                }));
                pagesFetched += offsets.length;
                for (let i = 0; i < results.length; i++) {
                  const chunk = results[i];
                  if (!chunk || chunk.length === 0) break;
                  allSteps.push(...chunk);
                  if (chunk.length < pageSize) break;
                }
              }
            }
            for (let page = pagesFetched; page < maxPages && allSteps.length < totalSteps; page++) {
              const stepOffset = allSteps.length;
              const pageRes = await callLocalLanguageServer(
                'GetCascadeTrajectorySteps',
                { cascadeId: sid, stepOffset, trajectoryVerbosity: 3 },
                6000,
                options
              ).catch(() => null);
              const chunk = Array.isArray(pageRes?.steps) ? pageRes.steps : [];
              if (!chunk.length) break;
              const prevLen = allSteps.length;
              allSteps.push(...chunk);
              if (allSteps.length <= prevLen) break;
            }
          }
        }
        for (let i = allSteps.length - 1; i >= 0; i--) {
          const uiCfg = allSteps[i]?.userInput?.userConfig || allSteps[i]?.userInput?.lastUserConfig;
          if (uiCfg && typeof uiCfg === 'object') {
            if (lastUserConfigMap.size >= MAX_CACHE_ENTRIES && !lastUserConfigMap.has(sid)) {
              const oldest = lastUserConfigMap.keys().next().value;
              if (oldest !== undefined) lastUserConfigMap.delete(oldest);
            }
            lastUserConfigMap.set(sid, uiCfg);
            break;
          }
        }
        const trajId = String(res?.trajectory?.trajectoryId || res?.trajectoryId || '').trim();
        const trajInteractions = extractInteractionsFromTrajectorySteps(allSteps, {
          cascadeId: sid,
          trajectoryId: trajId
        });
        const subTasksInfo = extractSubagentsAndTasksFromSteps(allSteps, { nowMs: Date.now() });
        const resolvedTrajStatus = String(res?.trajectory?.status || (reqSig ? reqSig.split('|')[0] : '') || '').trim();
        const extractedMsgs = extractMessagesFromTrajectorySteps(allSteps, {
          lazyHtml: true,
          trajectoryStatus: resolvedTrajStatus,
          isTerminal: isTerminalEmptyReplyStatus(resolvedTrajStatus)
        });
        if (enableTail && allSteps.length >= 600) {
          const anchorStep = pickTurnAnchorInSteps(allSteps, 200, 0);
          if (anchorStep >= 200 && anchorStep < allSteps.length) {
            const prefixSlice = allSteps.slice(0, anchorStep);
            const prefixMessages = extractMessagesFromTrajectorySteps(prefixSlice, {
              lazyHtml: true,
              stepOffset: 0,
              endFlushTag: String(anchorStep),
              isTerminal: false
            });
            const prefixSubTasks = extractSubagentsAndTasksFromSteps(prefixSlice, { nowMs: Date.now() });
            setIncrementalTailMeta(sid, {
              anchorStep,
              anchorSig: buildStepAnchorSig(allSteps[anchorStep]),
              trajectoryId: trajId,
              prefixMessages,
              prefixSubagentHints: prefixSubTasks.subagentHints,
              prefixBackgroundTasks: prefixSubTasks.backgroundTasks
            });
          }
        }
        const trajPendingPrompts = trajInteractions.pendingPrompts.length > 0
          ? trajInteractions.pendingPrompts
          : extractPendingPromptsFromTrajectorySteps(allSteps);
        return {
          messages: extractedMsgs,
          queuedMessages: extractQueuedMessagesFromTrajectorySteps(allSteps, res?.trajectory || res),
          pendingPrompts: trajPendingPrompts,
          pendingApprovals: trajInteractions.pendingApprovals,
          hasWaitingStep: trajInteractions.hasWaitingStep,
          subagentHints: subTasksInfo.subagentHints,
          backgroundTasks: subTasksInfo.backgroundTasks,
          windowStartStep: 0,
          hasEarlierSteps: false,
          fetchedSig: reqSig,
          gen,
          startedAt
        };
      } catch {
        return { messages: null, queuedMessages: null, pendingPrompts: null, pendingApprovals: null, hasWaitingStep: false, subagentHints: null, backgroundTasks: null, fetchedSig: reqSig, gen, startedAt };
      } finally {
        if (inflightMap.get(inflightKey) === entry) {
          inflightMap.delete(inflightKey);
        }
      }
    })();
    const entryHeavy = Boolean(
      options.singleflightSession ||
      (reqStepCount >= 400 && !incrementalTailMetaMap.has(sid))
    );
    entry = { promise, sig: reqSig, gen, startedAt, heavy: entryHeavy, waiting: Boolean(options.waiting) };
    inflightMap.set(inflightKey, entry);
    return await promise;
  }

  async function resolveFullMessages(sessionId, domMessages, options = {}) {
    const sid = String(sessionId || '').trim();
    const domTail = Array.isArray(domMessages) ? domMessages : [];
    if (!sid) {
      return { merged: domTail.map((m, idx) => ({ ...m, msgIndex: idx })), trajMsgs: null, queuedMessages: null, pendingPrompts: null };
    }
    const existing = cache.get(sid);
    const nowMs = Date.now();
    const ttl = options.busy ? 1000 : 3500;
    const trajSig = String(options.trajSig || '').trim();
    const trajStatusPrefix = trajSig ? trajSig.split('|')[0] : '';
    const isCredibleIdleTraj = CREDIBLE_TRAJ_IDLE_STATUSES.has(trajStatusPrefix);
    const knownOldSig = String(existing?.trajSig || '').trim();
    const observedOldSig = String(existing?.observedSig || '').trim();
    const sigMismatch = Boolean(
      trajSig && (
        (knownOldSig && knownOldSig !== trajSig) ||
        (!knownOldSig && observedOldSig && observedOldSig !== trajSig)
      )
    );
    const forceBypass = Boolean(options.bypassCache || options.bypassHistoryCache);
    const hasActiveCachedBgTask = Array.isArray(existing?.backgroundTasks) && existing.backgroundTasks.some(
      (t) => t && t.status === 'running' && t.blockingBackground === true && !t.isDaemon && t.kind !== 'cron'
    );
    const verifiedIdleMatch = Boolean(trajSig && knownOldSig && knownOldSig === trajSig && !options.busy && !hasActiveCachedBgTask);
    const withinTtl = Boolean(existing && existing.at > 0 && (nowMs - existing.at < ttl));
    const trajHit = !forceBypass &&
      Boolean(existing && Array.isArray(existing.trajMsgs)) &&
      !sigMismatch &&
      (verifiedIdleMatch || withinTtl);

    if (trajHit) {
      const trajMsgs = existing.trajMsgs;
      const merged = mergeTrajectoryAndDomMessages(trajMsgs, domTail, {
        busy: Boolean(options.busy),
        isolated: Boolean(options.isolated),
        authoritativeIdle: Boolean(!options.busy && !options.isolated && isCredibleIdleTraj && verifiedIdleMatch)
      });
      // Never extend `at` on cache hits: TTL must measure elapsed time since actual RPC fetch.
      // For unknown-signature warm entries (knownOldSig === ''), record observedSig without promoting it to trajSig.
      const nextObservedSig = knownOldSig ? '' : (observedOldSig || trajSig || '');
      const cachedQueued = Array.isArray(existing.queuedMessages) ? existing.queuedMessages : null;
      const cachedPrompts = Array.isArray(existing.pendingPrompts) ? existing.pendingPrompts : null;
      const cachedApprovals = Array.isArray(existing.pendingApprovals) ? existing.pendingApprovals : null;
      const cachedHasWaiting = Boolean(existing.hasWaitingStep);
      const cachedSubHints = Array.isArray(existing.subagentHints) ? existing.subagentHints : [];
      const cachedBgTasks = Array.isArray(existing.backgroundTasks) ? existing.backgroundTasks : [];
      const cachedWindowStartStep = Math.max(0, Number(existing.windowStartStep) || 0);
      const cachedHasEarlierSteps = Boolean(existing.hasEarlierSteps || cachedWindowStartStep > 0);
      touchCache(sid, {
        trajMsgs,
        queuedMessages: cachedQueued,
        pendingPrompts: cachedPrompts,
        pendingApprovals: cachedApprovals,
        hasWaitingStep: cachedHasWaiting,
        subagentHints: cachedSubHints,
        backgroundTasks: cachedBgTasks,
        windowStartStep: cachedWindowStartStep,
        hasEarlierSteps: cachedHasEarlierSteps,
        trajSig: knownOldSig,
        observedSig: nextObservedSig,
        domTail: domTail.length ? domTail : (existing?.domTail || []),
        domTailIsolated: domTail.length ? Boolean(options.isolated) : Boolean(existing?.domTailIsolated),
        at: existing.at || 0,
        gen: existing.gen || 0
      });
      return { merged, trajMsgs, queuedMessages: cachedQueued, pendingPrompts: cachedPrompts, pendingApprovals: cachedApprovals, hasWaitingStep: cachedHasWaiting, subagentHints: cachedSubHints, backgroundTasks: cachedBgTasks, windowStartStep: cachedWindowStartStep, hasEarlierSteps: cachedHasEarlierSteps };
    }

    const commitFetchResult = (fetchRes) => {
      const latestExisting = cache.get(sid);
      const latestGen = fetchGenMap.get(sid) || 0;
      const isSuperseded = Boolean(
        !fetchRes ||
        fetchRes.gen < latestGen ||
        (latestExisting?.gen && latestExisting.gen > fetchRes.gen)
      );
      const fetchedMsgs = Array.isArray(fetchRes?.messages) ? fetchRes.messages : null;
      const fetchedQueued = Array.isArray(fetchRes?.queuedMessages) ? fetchRes.queuedMessages : null;
      const fetchedPrompts = Array.isArray(fetchRes?.pendingPrompts) ? fetchRes.pendingPrompts : null;
      const fetchedApprovals = Array.isArray(fetchRes?.pendingApprovals) ? fetchRes.pendingApprovals : null;
      const fetchedHasWaiting = Boolean(fetchRes?.hasWaitingStep);
      const fetchedSubHints = Array.isArray(fetchRes?.subagentHints) ? fetchRes.subagentHints : null;
      const fetchedBgTasks = Array.isArray(fetchRes?.backgroundTasks) ? fetchRes.backgroundTasks : null;
      const trajFetchedFresh = Boolean(fetchedMsgs && fetchRes.fetchedSig === trajSig);

      if (isSuperseded) {
        const invGen = invalidatedGenMap.get(sid) || 0;
        const wasInvalidated = Boolean(fetchRes && fetchRes.gen < invGen);
        const activeTrajMsgs = Array.isArray(latestExisting?.trajMsgs)
          ? latestExisting.trajMsgs
          : (wasInvalidated ? null : (fetchedMsgs || (Array.isArray(existing?.trajMsgs) ? existing.trajMsgs : null)));
        const activeQueued = Array.isArray(latestExisting?.queuedMessages)
          ? latestExisting.queuedMessages
          : (wasInvalidated ? [] : (Array.isArray(fetchedQueued) ? fetchedQueued : (Array.isArray(existing?.queuedMessages) ? existing.queuedMessages : null)));
        const activePrompts = Array.isArray(latestExisting?.pendingPrompts)
          ? latestExisting.pendingPrompts
          : (wasInvalidated ? [] : (fetchedPrompts || (Array.isArray(existing?.pendingPrompts) ? existing.pendingPrompts : null)));
        const activeApprovals = Array.isArray(latestExisting?.pendingApprovals)
          ? latestExisting.pendingApprovals
          : (wasInvalidated ? [] : (fetchedApprovals || (Array.isArray(existing?.pendingApprovals) ? existing.pendingApprovals : null)));
        const activeHasWaiting = latestExisting ? Boolean(latestExisting.hasWaitingStep) : (wasInvalidated ? false : fetchedHasWaiting);
        const activeSubHints = Array.isArray(latestExisting?.subagentHints) ? latestExisting.subagentHints : (fetchedSubHints || []);
        const activeBgTasks = Array.isArray(latestExisting?.backgroundTasks) ? latestExisting.backgroundTasks : (fetchedBgTasks || []);
        const merged = mergeTrajectoryAndDomMessages(activeTrajMsgs, domTail, {
          busy: Boolean(options.busy),
          isolated: Boolean(options.isolated)
        });
        return { merged, trajMsgs: activeTrajMsgs, queuedMessages: activeQueued, pendingPrompts: activePrompts, pendingApprovals: activeApprovals, hasWaitingStep: activeHasWaiting, subagentHints: activeSubHints, backgroundTasks: activeBgTasks };
      }

      const baseRec = latestExisting || existing;
      let trajMsgs = null;
      if (trajFetchedFresh) {
        trajMsgs = fetchedMsgs;
      } else if (baseRec && Array.isArray(baseRec.trajMsgs)) {
        trajMsgs = baseRec.trajMsgs;
      }
      const invGenAfter = invalidatedGenMap.get(sid) || 0;
      const isPendingInvalidation = Boolean(invGenAfter > 0);
      if (trajFetchedFresh && invGenAfter > 0 && fetchRes.gen > invGenAfter) {
        invalidatedGenMap.delete(sid);
      }
      const stillPendingInvalidation = Boolean((invalidatedGenMap.get(sid) || 0) > 0);
      const nextQueued = trajFetchedFresh
        ? (Array.isArray(fetchedQueued) ? fetchedQueued : [])
        : (Array.isArray(baseRec?.queuedMessages) ? baseRec.queuedMessages : (isPendingInvalidation ? [] : null));
      const nextPrompts = trajFetchedFresh
        ? (Array.isArray(fetchedPrompts) ? fetchedPrompts : [])
        : (Array.isArray(baseRec?.pendingPrompts) ? baseRec.pendingPrompts : (isPendingInvalidation ? [] : null));
      const nextApprovals = trajFetchedFresh
        ? (Array.isArray(fetchedApprovals) ? fetchedApprovals : [])
        : (Array.isArray(baseRec?.pendingApprovals) ? baseRec.pendingApprovals : (isPendingInvalidation ? [] : null));
      const nextHasWaiting = trajFetchedFresh
        ? fetchedHasWaiting
        : (isPendingInvalidation ? false : Boolean(baseRec?.hasWaitingStep));
      const nextSubHints = trajFetchedFresh
        ? (fetchedSubHints || [])
        : (Array.isArray(baseRec?.subagentHints) ? baseRec.subagentHints : []);
      const nextBgTasks = trajFetchedFresh
        ? (fetchedBgTasks || [])
        : (Array.isArray(baseRec?.backgroundTasks) ? baseRec.backgroundTasks : []);

      const merged = mergeTrajectoryAndDomMessages(trajMsgs, domTail, {
        busy: Boolean(options.busy),
        isolated: Boolean(options.isolated),
        authoritativeIdle: Boolean(!options.busy && !options.isolated && isCredibleIdleTraj && trajFetchedFresh && !stillPendingInvalidation)
      });
      const nextTrajSig = trajFetchedFresh ? trajSig : String(baseRec?.trajSig || '');
      const nextObservedSig = trajFetchedFresh ? '' : String(baseRec?.observedSig || '');
      const nextAt = trajFetchedFresh ? fetchRes.startedAt : (baseRec?.at || 0);
      const nextGen = trajFetchedFresh ? fetchRes.gen : (baseRec?.gen || 0);
      const persistedTrajMsgs = Array.isArray(trajMsgs)
        ? trajMsgs
        : (Array.isArray(baseRec?.trajMsgs) ? baseRec.trajMsgs : null);
      const nextWindowStartStep = trajFetchedFresh
        ? Math.max(0, Number(fetchRes?.windowStartStep) || 0)
        : Math.max(0, Number(baseRec?.windowStartStep) || 0);
      const nextHasEarlierSteps = trajFetchedFresh
        ? Boolean(fetchRes?.hasEarlierSteps || nextWindowStartStep > 0)
        : Boolean(baseRec?.hasEarlierSteps || nextWindowStartStep > 0);
      touchCache(sid, {
        trajMsgs: persistedTrajMsgs,
        queuedMessages: nextQueued,
        pendingPrompts: nextPrompts,
        pendingApprovals: nextApprovals,
        hasWaitingStep: nextHasWaiting,
        subagentHints: nextSubHints,
        backgroundTasks: nextBgTasks,
        windowStartStep: nextWindowStartStep,
        hasEarlierSteps: nextHasEarlierSteps,
        trajSig: nextTrajSig,
        observedSig: nextObservedSig,
        domTail: domTail.length ? domTail : (baseRec?.domTail || []),
        domTailIsolated: domTail.length ? Boolean(options.isolated) : Boolean(baseRec?.domTailIsolated),
        at: nextAt,
        gen: nextGen
      });
      return { merged, trajMsgs: persistedTrajMsgs, queuedMessages: nextQueued, pendingPrompts: nextPrompts, pendingApprovals: nextApprovals, hasWaitingStep: nextHasWaiting, subagentHints: nextSubHints, backgroundTasks: nextBgTasks, windowStartStep: nextWindowStartStep, hasEarlierSteps: nextHasEarlierSteps };
    };

    const preExistingInflight = !forceBypass ? findInflightBySession(sid) : null;
    const inflightAgeMs = preExistingInflight ? (Date.now() - (preExistingInflight.startedAt || 0)) : 0;
    const fetchPromise = fetchTrajectoryMessages(sid, { ...options, trajSig })
      .then((fetchRes) => commitFetchResult(fetchRes));
    // 防止软预算超时提前返回后，后台拉取偶发异常变成 unhandledRejection
    fetchPromise.catch(() => {});

    const explicitSoftWait = Number(options.softWaitMs);
    let softWaitMs = 0;
    if (Number.isFinite(explicitSoftWait) && explicitSoftWait > 0) {
      softWaitMs = explicitSoftWait;
    } else if (
      !isCatalogTestEnv() &&
      !options.localApiConnect &&
      !globalThis.__AG_REMOTE_TEST_API__ &&
      !options.bypassCache
    ) {
      if (Array.isArray(existing?.trajMsgs)) {
        softWaitMs = 450;
      } else if (domTail.length > 0) {
        softWaitMs = inflightAgeMs >= 250 ? 120 : 500;
      }
      if (options.waiting && (!Array.isArray(existing?.pendingPrompts) || existing.pendingPrompts.length === 0) && softWaitMs > 0 && softWaitMs < 1500) {
        softWaitMs = 1500;
      }
    }

    if (!(softWaitMs > 0)) {
      return await fetchPromise;
    }

    const SOFT_TIMEOUT = Symbol('soft-timeout');
    let softTimer = null;
    const timeoutPromise = new Promise((resolve) => {
      softTimer = setTimeout(() => resolve(SOFT_TIMEOUT), softWaitMs);
      softTimer.unref?.();
    });
    try {
      const raceRes = await Promise.race([fetchPromise, timeoutPromise]);
      if (raceRes !== SOFT_TIMEOUT) {
        return raceRes;
      }
    } finally {
      if (softTimer) clearTimeout(softTimer);
    }

    // 软预算超时后立刻用现有缓存与最新 DOM 尾消息拼装返回，避免阻塞局域网首屏或轮询；后台完成后自动回填缓存
    const latestFallbackRec = cache.get(sid) || existing;
    const fallbackTrajMsgs = Array.isArray(latestFallbackRec?.trajMsgs) ? latestFallbackRec.trajMsgs : null;
    const fallbackQueued = Array.isArray(latestFallbackRec?.queuedMessages) ? latestFallbackRec.queuedMessages : null;
    const fallbackPrompts = Array.isArray(latestFallbackRec?.pendingPrompts) ? latestFallbackRec.pendingPrompts : null;
    const merged = mergeTrajectoryAndDomMessages(fallbackTrajMsgs, domTail, {
      busy: Boolean(options.busy),
      isolated: Boolean(options.isolated)
    });
    return { merged, trajMsgs: fallbackTrajMsgs, queuedMessages: fallbackQueued, pendingPrompts: fallbackPrompts };
  }

  async function warmSession(sessionId, options = {}) {
    const sid = String(sessionId || '').trim();
    if (!sid || sid === 'new') return;
    const existing = cache.get(sid);
    if (existing && Array.isArray(existing.trajMsgs)) return;
    const activeInflight = findInflightBySession(sid);
    if (activeInflight) {
      await activeInflight.promise;
      return;
    }
    const warmSig = String(options.trajSig || '').trim();
    const fetchRes = await fetchTrajectoryMessages(sid, { ...options, trajSig: warmSig });
    if (
      Array.isArray(fetchRes?.messages) &&
      fetchRes.gen === (fetchGenMap.get(sid) || 0) &&
      !cache.get(sid)?.trajMsgs
    ) {
      touchCache(sid, {
        trajMsgs: fetchRes.messages,
        queuedMessages: Array.isArray(fetchRes.queuedMessages) ? fetchRes.queuedMessages : [],
        pendingPrompts: Array.isArray(fetchRes.pendingPrompts) ? fetchRes.pendingPrompts : [],
        windowStartStep: Math.max(0, Number(fetchRes.windowStartStep) || 0),
        hasEarlierSteps: Boolean(fetchRes.hasEarlierSteps),
        trajSig: fetchRes.fetchedSig || '',
        observedSig: '',
        domTail: [],
        domTailIsolated: false,
        at: fetchRes.startedAt,
        gen: fetchRes.gen
      });
    }
  }

  function normalizePromptOverrideItems(rawPrompts, sid) {
    const list = Array.isArray(rawPrompts) ? rawPrompts : [];
    return list.map((p, idx) => {
      if (!p || typeof p !== 'object') return null;
      const optLabels = Array.isArray(p.options) ? p.options.map((o) => String(o?.label || '').trim()).filter(Boolean) : [];
      const key = p.promptKey && String(p.promptKey).startsWith('traj|')
        ? String(p.promptKey)
        : `traj|ovr|${sid}|${idx}|${String(p.title || '')}|${optLabels.join('\u001f')}`;
      return {
        ...p,
        index: idx,
        id: key,
        promptKey: key,
        source: 'trajectory',
        promptMatch: p.promptMatch || {
          title: String(p.title || ''),
          optionLabels: optLabels,
          multiSelect: Boolean(p.multiSelect)
        }
      };
    }).filter(Boolean);
  }

  function setPromptOverride(sessionId, prompts, trajSig = '') {
    const sid = String(sessionId || '').trim();
    if (!sid) return;
    const normalized = normalizePromptOverrideItems(prompts, sid);
    if (promptOverrideCache.has(sid)) promptOverrideCache.delete(sid);
    while (promptOverrideCache.size >= MAX_PROMPT_OVERRIDE_ENTRIES) {
      const oldestKey = promptOverrideCache.keys().next().value;
      if (oldestKey !== undefined) promptOverrideCache.delete(oldestKey);
      else break;
    }
    promptOverrideCache.set(sid, {
      prompts: normalized,
      trajSig: String(trajSig || '').trim(),
      at: Date.now(),
      isSubmittedSuppression: normalized.length === 0
    });
  }

  async function enrichMessages(snap, options = {}) {
    if (!snap || typeof snap !== 'object' || snap.ok === false) return snap;
    const { _activeTrajSig, ...cleanSnap } = snap;
    const sid = String(cleanSnap.sessionId || '').trim();
    const convMatch = sid && Array.isArray(cleanSnap.conversations)
      ? cleanSnap.conversations.find((c) => c && c.id === sid)
      : null;
    const isWaitingSession = Boolean(cleanSnap.status === 'waiting' || convMatch?.status === 'waiting');
    const [{ merged: fullMsgs, trajMsgs, queuedMessages, pendingPrompts: trajPendingPrompts, pendingApprovals: trajPendingApprovals, hasWaitingStep: trajHasWaiting, subagentHints: trajSubHints, backgroundTasks: trajBgTasks, hasEarlierSteps }, pendingAgentQueued] = await Promise.all([
      resolveFullMessages(sid, cleanSnap.messages, {
        ...options,
        trajSig: _activeTrajSig || '',
        busy: Boolean(cleanSnap.busy),
        waiting: isWaitingSession,
        isolated: Boolean(cleanSnap.isolated)
      }),
      (!cleanSnap.isNewConversation && !cleanSnap.isolatedError)
        ? fetchPendingAgentMessages(sid, { ...options, busy: Boolean(cleanSnap.busy) }).catch(() => null)
        : Promise.resolve(null)
    ]);
    const rawLimit = options.msgLimit === undefined ? 30 : Math.max(0, Number(options.msgLimit) || 0);
    const startIdx = (rawLimit > 0 && fullMsgs.length > rawLimit) ? (fullMsgs.length - rawLimit) : 0;
    const sliced = ensureMessagesHtmlRendered(fullMsgs.slice(startIdx), trajMsgs);
    const domQueued = (Array.isArray(cleanSnap.queuedMessages) ? cleanSnap.queuedMessages : []).filter((q) => q && q.source === 'dom');
    let effQueued;
    if (Array.isArray(pendingAgentQueued)) {
      const mergedQ = [...pendingAgentQueued];
      if (Array.isArray(queuedMessages) && queuedMessages.length) {
        mergeUniqueQueuedLists(mergedQ, queuedMessages, false);
      }
      if (domQueued.length) {
        mergeUniqueQueuedLists(mergedQ, domQueued, true);
      }
      effQueued = mergedQ;
    } else if (Array.isArray(queuedMessages)) {
      const mergedQ = [...queuedMessages];
      mergeUniqueQueuedLists(mergedQ, domQueued, true);
      effQueued = mergedQ;
    } else {
      effQueued = Array.isArray(cleanSnap.queuedMessages) ? cleanSnap.queuedMessages : [];
    }

    let effPendingPrompts = Array.isArray(cleanSnap.pendingPrompts) ? cleanSnap.pendingPrompts : [];
    const hasLiveTrajPrompts = Array.isArray(trajPendingPrompts) && trajPendingPrompts.length > 0;
    if (effPendingPrompts.length === 0 && sid) {
      const ov = promptOverrideCache.get(sid);
      if (ov) {
        const ageMs = Date.now() - Number(ov.at || 0);
        const expired = ov.isSubmittedSuppression ? ageMs > 3500 : ageMs > 300000;
        const sigChanged = Boolean(ov.trajSig && _activeTrajSig && ov.trajSig !== _activeTrajSig);
        if (expired || sigChanged || (!isWaitingSession && !hasLiveTrajPrompts)) {
          promptOverrideCache.delete(sid);
        } else {
          effPendingPrompts = ov.prompts;
        }
      }
      if (!promptOverrideCache.has(sid) && hasLiveTrajPrompts) {
        effPendingPrompts = trajPendingPrompts;
      }
    }
    const effPendingApprovals = (Array.isArray(trajPendingApprovals) && trajPendingApprovals.length > 0)
      ? trajPendingApprovals
      : (Array.isArray(cleanSnap.pendingApprovals) ? cleanSnap.pendingApprovals : []);
    const effHasWaiting = Boolean(trajHasWaiting || effPendingPrompts.length > 0 || effPendingApprovals.length > 0);
    const activeCatStore = options.catalogStore || defaultCatalogStore;
    const catSubagents = (!cleanSnap.isNewConversation && !cleanSnap.isolatedError && sid && typeof activeCatStore?.listSubagentsForRoot === 'function')
      ? activeCatStore.listSubagentsForRoot(sid, options)
      : [];
    const mergedSubagents = mergeSubagentsWithHints(catSubagents, Array.isArray(trajSubHints) ? trajSubHints : []);
    const effBgTasks = (!cleanSnap.isNewConversation && !cleanSnap.isolatedError && Array.isArray(trajBgTasks)) ? trajBgTasks : [];
    const effActiveBgTasks = effBgTasks.filter(
      (t) => t && t.status === 'running' && t.blockingBackground === true && !t.isDaemon && t.kind !== 'cron'
    );
    const effHasActiveBgTask = !effHasWaiting && effActiveBgTasks.length > 0;
    const effBgTitle = effHasActiveBgTask
      ? String(effActiveBgTasks[0]?.title || cleanSnap.activeBgTaskTitle || '').trim().slice(0, 100)
      : String(cleanSnap.activeBgTaskTitle || '').trim().slice(0, 100);
    let effRunningPhase = effHasWaiting
      ? ''
      : (RUNNING_PHASE_VALUES.has(cleanSnap.runningPhase) ? cleanSnap.runningPhase : (RUNNING_PHASE_VALUES.has(convMatch?.runningPhase) ? convMatch.runningPhase : ''));
    if (effHasActiveBgTask && !effRunningPhase && !cleanSnap.busy) {
      effRunningPhase = 'background';
    }
    let effConversations = cleanSnap.conversations;
    if (effHasWaiting && sid && Array.isArray(cleanSnap.conversations)) {
      effConversations = cleanSnap.conversations.map((c) => (
        c && c.id === sid && (c.status !== 'waiting' || c.runningPhase)
          ? { ...c, status: 'waiting', runningPhase: '', statusLabel: statusToLabel('waiting'), completedUnread: false }
          : c
      ));
    } else if (effHasActiveBgTask && sid && Array.isArray(cleanSnap.conversations)) {
      effConversations = cleanSnap.conversations.map((c) => (
        c && c.id === sid && (c.status === 'idle' || c.status === 'unknown')
          ? {
              ...c,
              status: 'running',
              runningPhase: 'background',
              ...(effBgTitle ? { activeBgTaskTitle: effBgTitle } : {}),
              statusLabel: statusToLabel('running', 'background'),
              completedUnread: false
            }
          : c
      ));
    }
    const effStatusLabel = effHasWaiting
      ? statusToLabel('waiting')
      : (effRunningPhase ? statusToLabel('running', effRunningPhase) : (cleanSnap.statusLabel || ''));
    return {
      ...cleanSnap,
      ...(effHasWaiting ? { busy: false } : {}),
      runningPhase: effRunningPhase,
      ...(effStatusLabel ? { statusLabel: effStatusLabel } : {}),
      ...(effHasActiveBgTask ? { activeBgTaskCount: effActiveBgTasks.length } : {}),
      ...(effRunningPhase === 'background' && effBgTitle ? { activeBgTaskTitle: effBgTitle } : {}),
      ...(effConversations !== cleanSnap.conversations ? { conversations: effConversations } : {}),
      totalMessages: fullMsgs.length,
      messagesStartIndex: startIdx,
      hasEarlierMessages: startIdx > 0 || Boolean(hasEarlierSteps),
      historySource: trajMsgs ? 'trajectory' : (cleanSnap.isolatedError ? 'isolated_error' : 'dom'),
      messages: sliced,
      pendingPrompts: effPendingPrompts,
      pendingApprovals: effPendingApprovals,
      queuedMessages: effQueued,
      subagents: mergedSubagents,
      backgroundTasks: effBgTasks
    };
  }

  function markSessionStale(sessionId) {
    const sid = String(sessionId || '').trim();
    if (!sid) return;
    pendingMsgCache.delete(sid);
    pendingRawUiCache.delete(sid);
    pendingInflightMap.delete(sid);
    const invPendingGen = nextPendingGen(sid);
    pendingInvalidatedGenMap.set(sid, invPendingGen);
    const invGen = nextFetchGen(sid);
    invalidatedGenMap.set(sid, invGen);
    const prefix = `${sid}\n`;
    for (const key of Array.from(inflightMap.keys())) {
      if (key.startsWith(prefix)) inflightMap.delete(key);
    }
    const existing = cache.get(sid);
    if (existing) {
      existing.at = 0;
      existing.trajSig = '';
      existing.observedSig = '';
    }
  }

  function invalidateSession(sessionId) {
    const sid = String(sessionId || '').trim();
    if (!sid) return;
    evictSession(sid);
    pendingInflightMap.delete(sid);
    const invPendingGen = nextPendingGen(sid);
    pendingInvalidatedGenMap.set(sid, invPendingGen);
    const invGen = nextFetchGen(sid);
    invalidatedGenMap.set(sid, invGen);
    const prefix = `${sid}\n`;
    for (const key of Array.from(inflightMap.keys())) {
      if (key.startsWith(prefix)) inflightMap.delete(key);
    }
  }

  async function getMessagesPage(options = {}) {
    const sid = String(options.sessionId || '').trim();
    if (!sid) return { ok: false, error: '缺少 sessionId 参数' };
    const limit = Math.max(1, Math.min(200, Number.parseInt(options.limit ?? 30, 10) || 30));
    const existing = cache.get(sid);
    const hasBefore = options.before !== undefined && options.before !== null && options.before !== '';
    const parsedBefore = hasBefore ? Number.parseInt(options.before, 10) : NaN;
    if (
      hasBefore &&
      !options.bypassCache &&
      !options.trajSig &&
      existing &&
      Array.isArray(existing.trajMsgs) &&
      Number.isFinite(parsedBefore) &&
      parsedBefore >= 0
    ) {
      let curTrajMsgs = existing.trajMsgs;
      let curWindowStart = Math.max(0, Number(existing.windowStartStep) || 0);
      let endIdx = Math.min(curTrajMsgs.length, parsedBefore);
      let startIdx = Math.max(0, endIdx - limit);
      let stepBackBudget = 4;
      while (startIdx === 0 && parsedBefore <= limit && curWindowStart > 0 && stepBackBudget > 0) {
        stepBackBudget -= 1;
        const prevStart = Math.max(0, curWindowStart - DEFAULT_TAIL_WINDOW_STEPS);
        const prevWin = await fetchTrajectoryMessages(sid, {
          ...options,
          bypassCache: true,
          windowStartStep: prevStart,
          windowEndStep: curWindowStart
        }).catch(() => null);
        if (!prevWin || !Array.isArray(prevWin.messages)) {
          break;
        }
        curWindowStart = prevStart;
        if (prevWin.messages.length > 0) {
          curTrajMsgs = prevWin.messages.concat(curTrajMsgs);
          const addedCount = prevWin.messages.length;
          endIdx = Math.min(curTrajMsgs.length, parsedBefore + addedCount);
          startIdx = Math.max(0, endIdx - limit);
        }
        touchCache(sid, {
          ...existing,
          trajMsgs: curTrajMsgs,
          windowStartStep: curWindowStart,
          hasEarlierSteps: curWindowStart > 0
        });
        if (prevWin.messages.length > 0) {
          break;
        }
      }
      const curMerged = mergeTrajectoryAndDomMessages(curTrajMsgs, existing.domTail || [], {
        isolated: Boolean(options.isolated || existing.domTailIsolated)
      });
      const total = curMerged.length;
      const safeEnd = Math.max(0, Math.min(total, endIdx));
      const safeStart = Math.max(0, Math.min(safeEnd, startIdx));
      return {
        ok: true,
        sessionId: sid,
        totalMessages: total,
        startIndex: safeStart,
        endIndex: safeEnd,
        hasEarlier: safeStart > 0 || curWindowStart > 0,
        messages: ensureMessagesHtmlRendered(curMerged.slice(safeStart, safeEnd), curTrajMsgs)
      };
    }

    const { merged: fullMsgs, trajMsgs, windowStartStep: resolvedWinStart, hasEarlierSteps } = await resolveFullMessages(sid, existing?.domTail || [], {
      ...options,
      isolated: Boolean(options.isolated || existing?.domTailIsolated)
    });
    const total = fullMsgs.length;
    const rawBefore = hasBefore ? Number.parseInt(options.before, 10) : total;
    const endIdx = Math.max(0, Math.min(total, Number.isFinite(rawBefore) ? rawBefore : total));
    const startIdx = Math.max(0, endIdx - limit);
    return {
      ok: true,
      sessionId: sid,
      totalMessages: total,
      startIndex: startIdx,
      endIndex: endIdx,
      hasEarlier: startIdx > 0 || Boolean(hasEarlierSteps || resolvedWinStart > 0),
      messages: ensureMessagesHtmlRendered(fullMsgs.slice(startIdx, endIdx), trajMsgs)
    };
  }

  function getCacheStats() {
    return {
      entries: cache.size,
      maxEntries: MAX_CACHE_ENTRIES,
      approxBytes: totalCacheBytes,
      maxBytes: MAX_CACHE_BYTES,
      incrementalTailEntries: incrementalTailMetaMap.size,
      lastUserConfigEntries: lastUserConfigMap.size,
      pendingMsgEntries: pendingMsgCache.size,
      pendingRawUiEntries: pendingRawUiCache.size,
      promptOverrideEntries: promptOverrideCache.size,
      renderedHtmlEntries: renderedHtmlCache.size,
      renderedHtmlBytes: renderedHtmlCacheBytes
    };
  }

  return {
    enrichMessages,
    getMessagesPage,
    warmSession,
    markSessionStale,
    invalidateSession,
    setPromptOverride,
    getCachedUserConfig,
    fetchPendingAgentMessages,
    resolvePendingMessageForEdit,
    getCacheStats
  };
}

const defaultHistoryManager = createConversationHistoryManager();

function getConversationMessagesPage(options = {}) {
  return defaultHistoryManager.getMessagesPage(options);
}

function warmConversationSession(sessionId, options = {}) {
  return defaultHistoryManager.warmSession(sessionId, options);
}

function buildEnrichFallbackSnapshot(baseSnap) {
  const isIsolatedError = Boolean(baseSnap?.isolatedError);
  const rawMsgs = (!isIsolatedError && Array.isArray(baseSnap?.messages)) ? baseSnap.messages : [];
  const normalizedMsgs = [];
  for (const m of rawMsgs) {
    if (!m || typeof m !== 'object') continue;
    normalizedMsgs.push({
      ...m,
      msgIndex: normalizedMsgs.length
    });
  }
  return {
    ...baseSnap,
    messages: normalizedMsgs,
    historySource: isIsolatedError ? 'isolated_error' : 'dom',
    totalMessages: normalizedMsgs.length,
    messagesStartIndex: 0,
    hasEarlierMessages: false,
    serverBootId: REMOTE_SERVER_BOOT_ID,
    serverBootAt: REMOTE_SERVER_BOOT_AT,
    snapSeq: nextRemoteServerSnapSeq()
  };
}

async function fetchSnapshotFromTarget(requestedTargetId, snapOptions = {}) {
  const reqConvId = String(snapOptions?.conversationId || '').trim();
  const cachedMeta = (reqConvId && reqConvId !== '__new__' && typeof defaultCatalogStore?.getCachedTrajectoryMeta === 'function')
    ? defaultCatalogStore.getCachedTrajectoryMeta(reqConvId)
    : null;
  const serializedOpts = JSON.stringify({
    conversationId: reqConvId,
    clientId: String(snapOptions?.clientId || '').trim(),
    ...(reqConvId && reqConvId !== '__new__' ? { skipMessages: true } : {}),
    ...(cachedMeta?.trajSig ? { trajSig: cachedMeta.trajSig } : {}),
    ...(cachedMeta?.stepCount > 0 ? { knownStepCount: cachedMeta.stepCount } : {}),
    ...(cachedMeta?.status ? { knownStatus: cachedMeta.status } : {}),
    ...(cachedMeta?.title ? { knownTitle: cachedMeta.title } : {})
  });
  const expr = `(async () => {
    const fnAsync = window.__AGEnhancer?.getMobileSnapshotAsync;
    if (typeof fnAsync === 'function') {
      return await fnAsync(${serializedOpts});
    }
    const fn = window.__AGEnhancer?.getMobileSnapshot;
    if (typeof fn !== 'function') {
      return { ok: false, error: '电脑端增强组件尚未就绪，请在 Antigravity 窗口中重新开启套件或稍等 2 秒重试' };
    }
    return fn();
  })()`;
  const { value: snap, target, windows } = await evalInPickedTarget(requestedTargetId, expr, 7000, {
    idempotent: true,
    pickTarget: snapOptions?.pickTarget,
    evalInTarget: snapOptions?.evalInTarget
  });
  if (!snap || typeof snap !== 'object') {
    throw new Error('未能读取电脑端会话画面，请确认 Antigravity 已打开');
  }
  const baseSnap = {
    ...snap,
    currentTargetId: target.id,
    windows
  };
  const enrichFn = typeof snapOptions?.enrichSnapshot === 'function' ? snapOptions.enrichSnapshot : enrichSnapshotWithCatalog;
  try {
    return await enrichFn(baseSnap, snapOptions);
  } catch {
    return buildEnrichFallbackSnapshot(baseSnap);
  }
}

async function performActionInTarget(payload, options = {}) {
  return await enqueueRemoteAction(async () => {
    const act = String(payload?.action || '').trim();
    const warmId = (act === 'switch-conversation' && payload?.id && String(payload.id).trim() !== 'new' && String(payload.id).trim() !== 'follow-desktop')
      ? String(payload.id).trim()
      : '';
    const warmPromise = warmId
      ? defaultHistoryManager.warmSession(warmId).catch(() => null)
      : Promise.resolve();
    const serialized = JSON.stringify(payload || {});
    const expr = `(async () => {
      const fn = window.__AGEnhancer?.performMobileAction;
      if (typeof fn !== 'function') {
        return { ok: false, error: '电脑端远程控制暂未就绪，请确认 Antigravity 窗口已打开并重新加载套件' };
      }
      return await fn(${serialized});
    })()`;
    const defaultActionTimeoutMs = (act === 'respond-prompt' || act === 'send') ? 10000 : 6000;
    const effectiveDefaultTimeoutMs = (act === 'revert-message' || act === 'edit-sent-message') ? 12000 : defaultActionTimeoutMs;
    const actionTimeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : effectiveDefaultTimeoutMs;
    const { value: actionResult, target } = await evalInPickedTarget(payload?.targetId, expr, actionTimeoutMs, {
      idempotent: false,
      pickTarget: options.pickTarget,
      evalInTarget: options.evalInTarget
    });
    if (act === 'upload-image' || act === 'remove-uploaded-attachment') {
      return {
        ok: Boolean(actionResult?.ok),
        actionResult: actionResult || null,
        snapshot: null
      };
    }
    const settleMs = (act === 'switch-conversation' || act === 'new-conversation')
      ? (actionResult?.verifiedState ? 45 : 180)
      : ((act === 'select-model' || act === 'revert-message' || act === 'edit-sent-message') ? 120 : (act === 'send' ? 30 : 80));
    await Promise.all([new Promise((r) => setTimeout(r, settleMs)), warmPromise]);
    const snapConvId = act === 'switch-conversation'
      ? (payload?.id && payload.id !== 'new' && payload.id !== 'follow-desktop' ? String(payload.id) : '')
      : (act === 'new-conversation'
        ? ''
        : (act === 'send' && actionResult?.createdConversationId
          ? String(actionResult.createdConversationId)
          : (payload?.conversationId ? String(payload.conversationId) : '')));
    const isPromptOrApprovalAct = act === 'respond-prompt' || act === 'click-approval';
    const isRevertAct = act === 'revert-message' || act === 'edit-sent-message';
    if (act === 'send' && snapConvId && snapConvId !== '__new__') {
      defaultHistoryManager.markSessionStale?.(snapConvId);
    } else if ((isPromptOrApprovalAct || isRevertAct) && (actionResult?.ok || actionResult?.reverted) && snapConvId && snapConvId !== '__new__') {
      defaultHistoryManager.invalidateSession?.(snapConvId);
    }
    if (act === 'respond-prompt' && actionResult?.ok && snapConvId && snapConvId !== '__new__') {
      if (actionResult.isBackgroundSwitch || !Array.isArray(actionResult.nextPrompts) || actionResult.nextPrompts.length === 0) {
        const curMeta = defaultCatalogStore.getCachedTrajectoryMeta?.(snapConvId);
        const curSig = String(curMeta?.trajSig || '').trim();
        const nextList = Array.isArray(actionResult.nextPrompts) ? actionResult.nextPrompts : [];
        defaultHistoryManager.setPromptOverride?.(snapConvId, nextList, curSig);
      }
    }
    const snapshot = await fetchSnapshotFromTarget(target.id, {
      convLimit: 100,
      conversationId: snapConvId,
      clientId: payload?.clientId ? String(payload.clientId) : '',
      bypassCache: isPromptOrApprovalAct || isRevertAct || act === 'select-model',
      bypassHistoryCache: act === 'send' || isPromptOrApprovalAct || isRevertAct,
      bypassCatalogCache: act === 'switch-conversation' || act === 'new-conversation' || isPromptOrApprovalAct || isRevertAct,
      ...(act === 'send' ? { softWaitMs: 280, sendFastPath: true } : {})
    }).catch(() => null);
    return {
      ok: Boolean(actionResult?.ok),
      actionResult: actionResult || null,
      snapshot
    };
  });
}


  return {
    BUILTIN_SLASH_COMMANDS,
    resolveSafeAgentEmbedTarget,
    renderSafeMarkdownToHtml,
    SENSITIVE_MEDIA_DIR_RE,
    SENSITIVE_MEDIA_FILE_RE,
    resolveProductionMediaAllowedRoots,
    resolveMediaAllowedRoots,
    isAllowedBrainArtifactPath,
    normalizeLocalFileUriToPath,
    resolveSafeLocalMediaPath,
    listSafeProjectTree,
    readSafeTextFilePreview,
    buildComposerCompletions,
    extractTrajectoryUserAttachments,
    stripDisplayMediaSuffixFromQueuedText,
    extractRawMediaEntriesFromUserInput,
    materializeQueuedAttachmentsForEdit,
    formatTrajectoryUserInput,
    isQueuedTrajectoryUserStep,
    buildQueuedStepMediaSig,
    extractQueuedMessagesFromTrajectorySteps,
    extractPendingPromptsFromTrajectorySteps,
    extractPendingAgentMessagesFromUpdate,
    isStepWaitingForUser,
    buildCascadeUserInteractionRequest,
    extractInteractionsFromTrajectorySteps,
    extractMessagesFromTrajectorySteps,
    isTrackedBgStepConfirmedTerminal,
    hasTerminalSignalForTaskInSteps,
    extractSubagentsAndTasksFromSteps,
    inspectTrajectoryTailActivity,
    mergeSubagentsWithHints,
    ensureMessagesHtmlRendered,
    normPlainMatchText,
    collapseConsecutiveDomThinking,
    mergeTrajectoryAndDomMessages,
    mergeUniqueQueuedLists,
    createConversationHistoryManager,
    defaultHistoryManager,
    getConversationMessagesPage,
    warmConversationSession,
    buildEnrichFallbackSnapshot,
    fetchSnapshotFromTarget,
    performActionInTarget
  };
}

module.exports = { createTrajectoryHistoryDomain };
