    function fmtNumShort(n) {
      const v = Number(n || 0);
      if (!Number.isFinite(v) || v <= 0) return '0';
      if (v >= 1000000000) return (v / 1000000000).toFixed(2).replace(/\.?0+$/, '') + 'B';
      if (v >= 1000000) return (v / 1000000).toFixed(v >= 10000000 ? 1 : 2).replace(/\.?0+$/, '') + 'M';
      if (v >= 1000) return (v / 1000).toFixed(v >= 100000 ? 0 : 1).replace(/\.0$/, '') + 'k';
      return String(Math.round(v));
    }

    function isSafeClientMdHref(rawHref) {
      const h = String(rawHref || '').trim();
      if (!h) return false;
      if (h.startsWith('#')) return true;
      const low = h.toLowerCase();
      return low.startsWith('http://') || low.startsWith('https://') || low.startsWith('mailto:') || low.startsWith('file://');
    }

    function trimBareClientUrl(rawCandidate) {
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

    function resolveClientRelativeFilePath(baseDir, relPath) {
      const BS = String.fromCharCode(92);
      const b = String(baseDir || '').trim().split(BS).join('/').replace(/\/+$/, '');
      const r = String(relPath || '').trim().split(BS).join('/');
      if (!r || r.includes('\u0000')) return '';
      if (!r.startsWith('/') && !b) return '';
      const rawJoined = r.startsWith('/') ? r : (b + '/' + r);
      const parts = rawJoined.split('/');
      const norm = [];
      for (const seg of parts) {
        if (!seg || seg === '.') continue;
        if (seg === '..') {
          if (norm.length > 0) norm.pop();
        } else {
          norm.push(seg);
        }
      }
      return '/' + norm.join('/');
    }

    function resolveClientAgentEmbedTarget(rawSrc, baseDir = '') {
      const s = String(rawSrc || '').trim();
      if (!s || s.includes('\u0000') || /[\r\n]/.test(s)) return null;
      const cleanRaw = s.split(/[?#]/)[0];
      const low = cleanRaw.toLowerCase();
      if (cleanRaw.startsWith('//') || (/^[a-z][a-z0-9+.-]*:/i.test(cleanRaw) && !low.startsWith('file://'))) {
        return null;
      }
      let localPath = '';
      if (low.startsWith('file://')) {
        let fPath = cleanRaw.slice(7);
        if (fPath.toLowerCase().startsWith('localhost/')) fPath = fPath.slice(9);
        try { fPath = decodeURIComponent(fPath); } catch {}
        if (fPath.startsWith('/')) localPath = resolveClientRelativeFilePath('', fPath);
      } else if (cleanRaw.startsWith('/') || baseDir) {
        let decRel = cleanRaw;
        try { decRel = decodeURIComponent(cleanRaw); } catch {}
        localPath = resolveClientRelativeFilePath(baseDir, decRel);
      }
      if (!localPath || !localPath.startsWith('/') || localPath.includes('\u0000')) return null;
      if (!/\.(?:html?|svg)$/i.test(localPath)) return null;
      const parts = localPath.split('/');
      const baseName = parts[parts.length - 1] || 'embed.html';
      return {
        path: localPath,
        name: baseName,
        kind: /\.svg$/i.test(localPath) ? 'svg' : 'html'
      };
    }

    function renderEmbeddedAgentLinkHtml(target) {
      if (!target || !target.path) return '';
      const safePath = esc(target.path);
      const safeName = esc(target.name || 'embed.html');
      const safeKind = target.kind === 'svg' ? 'svg' : 'html';
      const iconSvg = '<svg class="md-embed-link-ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="2.5" width="12" height="11" rx="2"/><path d="M2 5.5h12"/></svg>';
      const hintText = safeKind === 'svg' ? '查看 SVG' : '查看网页';
      return '<a class="md-file-link md-embed-link" href="#file-preview" data-file-path="' + safePath + '" data-file-line="0" data-embed-kind="' + safeKind + '" title="' + safePath + '">'
        + iconSvg
        + '<span class="md-embed-link-name">' + safeName + '</span>'
        + '<span class="md-embed-link-hint">' + hintText + '</span>'
        + '</a>';
    }

    function renderInlineClientMarkdown(rawLine, mdOpts = null) {
      const BT = String.fromCharCode(96);
      const BS = String.fromCharCode(92);
      const src = String(rawLine || '').replace(/\u0000/g, '');
      if (!src) return '';
      const codeSpans = [];
      let segBuf = '';
      const parts = src.split(BT);
      for (let i = 0; i < parts.length; i++) {
        if (i % 2 === 1 && i < parts.length - 1) {
          const idx = codeSpans.length;
          codeSpans.push('<code>' + esc(parts[i]) + '</code>');
          segBuf += '\u0000MCSP' + idx + '\u0000';
        } else {
          segBuf += (i % 2 === 1 ? BT : '') + parts[i];
        }
      }
      const baseDir = String(mdOpts?.baseDir || '').trim();
      const links = [];
      let textWithLinks = segBuf.replace(/!?\[([^\]\n]*)\]\(((?:[^()\s]|\([^()\s]*\))+)(?:\s+"[^"]*")?\)/g, (fullMatch, rawLabel, rawUrl) => {
        const isImgSyntax = fullMatch.startsWith('!');
        let href = String(rawUrl || '').trim();
        if (href.startsWith('<') && href.endsWith('>')) href = href.slice(1, -1).trim();
        const labelHtml = esc(rawLabel).replace(/\u0000MCSP(\d+)\u0000/g, (_2, ci) => codeSpans[Number(ci)] || '');
        if (href.includes('\u0000')) return labelHtml;
        if (isImgSyntax) {
          const cleanHref = href.split(/[?#]/)[0];
          const isImgExt = /\.(?:svg|png|jpe?g|webp|gif)$/i.test(cleanHref);
          const low = href.toLowerCase();
          if (isImgExt && !low.startsWith('http://') && !low.startsWith('https://') && !low.startsWith('data:') && !low.startsWith('javascript:')) {
            let localPath = '';
            if (low.startsWith('file://')) {
              localPath = cleanHref.slice(7);
              if (localPath.toLowerCase().startsWith('localhost/')) localPath = localPath.slice(9);
              try { localPath = decodeURIComponent(localPath); } catch {}
            } else if (cleanHref.startsWith('/') || baseDir) {
              let decRel = cleanHref;
              try { decRel = decodeURIComponent(cleanHref); } catch {}
              localPath = resolveClientRelativeFilePath(baseDir, decRel);
            }
            if (localPath && localPath.startsWith('/')) {
              const idx = links.length;
              const mediaUrl = (apiBase || '') + '/api/media?path=' + encodeURIComponent(localPath) + (apiBase && pairState.token ? ('&token=' + encodeURIComponent(pairState.token)) : '');
              links.push('<img class="md-inline-img" src="' + esc(mediaUrl) + '" alt="' + esc(rawLabel || '') + '" loading="lazy" />');
              return '\u0000MLNK' + idx + '\u0000';
            }
          }
          return labelHtml;
        }
        if (!isSafeClientMdHref(href)) return labelHtml;
        const idx = links.length;
        if (href.toLowerCase().startsWith('file://')) {
          let fPath = href.slice(7);
          if (fPath.toLowerCase().startsWith('localhost/')) fPath = fPath.slice(9);
          let lineNo = 0;
          const hashIdx = fPath.indexOf('#');
          if (hashIdx >= 0) {
            const lm = /^#L(\d+)/i.exec(fPath.slice(hashIdx));
            if (lm) lineNo = Number.parseInt(lm[1], 10) || 0;
            fPath = fPath.slice(0, hashIdx);
          }
          try { fPath = decodeURIComponent(fPath); } catch {}
          if (fPath.startsWith('/') && !fPath.includes('\u0000')) {
            links.push(
              '<a class="md-file-link" href="#file-preview" data-file-path="' + esc(fPath) + '"'
              + (lineNo > 0 ? (' data-file-line="' + lineNo + '"') : '')
              + ' title="' + esc(fPath + (lineNo > 0 ? (':' + lineNo) : '')) + '">📄 ' + labelHtml + '</a>'
            );
          } else {
            links.push('<code class="md-pill">' + labelHtml + '</code>');
          }
          return '\u0000MLNK' + idx + '\u0000';
        }
        const extAttrs = href.startsWith('#') ? '' : ' target="_blank" rel="noopener noreferrer"';
        links.push('<a href="' + esc(href) + '"' + extAttrs + '>' + labelHtml + '</a>');
        return '\u0000MLNK' + idx + '\u0000';
      });

      textWithLinks = textWithLinks.replace(/<agent-embed\b([^>]{0,800})>(?:\s*<\/agent-embed>)?/gi, (fullTag, attrs) => {
        const srcM = /\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(String(attrs || ''));
        const target = srcM ? resolveClientAgentEmbedTarget(srcM[1] ?? srcM[2] ?? '', baseDir) : null;
        const idx = links.length;
        links.push(target ? renderEmbeddedAgentLinkHtml(target) : esc(fullTag));
        return '\u0000MLNK' + idx + '\u0000';
      });

      textWithLinks = textWithLinks.replace(/<(https?:\/\/[^\s<>\x60\u0000"']+)>/gi, (fullMatch, rawUrl) => {
        const trimmed = trimBareClientUrl(rawUrl);
        const url = trimmed.url;
        const suffix = trimmed.suffix;
        if (!url || !/^https?:\/\/[^\s/?#]+/i.test(url) || !isSafeClientMdHref(url)) return fullMatch;
        const idx = links.length;
        const safeUrl = esc(url);
        links.push('<a href="' + safeUrl + '" target="_blank" rel="noopener noreferrer">' + safeUrl + '</a>');
        return '\u0000MLNK' + idx + '\u0000' + suffix;
      });

      textWithLinks = textWithLinks.replace(/(^|[^A-Za-z0-9_:=\/])(https?:\/\/[^\s<>\x60\u0000"'\u2018-\u201f\u2026\u3000-\u303f\uff00-\uffef]+)/gi, (fullMatch, prefix, rawUrl, offset, wholeStr) => {
        const beforeStart = wholeStr.slice(0, offset);
        if (/(?:^|[\s<])[a-zA-Z0-9_:-]+=\s*["']?$/.test(beforeStart + prefix)) return fullMatch;
        const lastLt = beforeStart.lastIndexOf('<');
        if (lastLt >= 0 && lastLt > beforeStart.lastIndexOf('>')) return fullMatch;
        const trimmed = trimBareClientUrl(rawUrl);
        const url = trimmed.url;
        const suffix = trimmed.suffix;
        if (!url || !/^https?:\/\/[^\s/?#]+/i.test(url) || !isSafeClientMdHref(url)) {
          return fullMatch;
        }
        const idx = links.length;
        const safeUrl = esc(url);
        links.push('<a href="' + safeUrl + '" target="_blank" rel="noopener noreferrer">' + safeUrl + '</a>');
        return prefix + '\u0000MLNK' + idx + '\u0000' + suffix;
      });

      let safe = esc(textWithLinks);
      safe = safe.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
      safe = safe.replace(/__([^_\n]+)__/g, '<strong>$1</strong>');
      safe = safe.replace(/~~([^~\n]+)~~/g, '<del>$1</del>');
      safe = safe.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
      safe = safe.replace(/\u0000(MLNK|MCSP)(\d+)\u0000/g, (_m, kind, idx) => (kind === 'MLNK' ? links : codeSpans)[Number(idx)] || '');
      void BS;
      return safe;
    }

    function splitClientGfmCells(line) {
      const BS = String.fromCharCode(92);
      let s = String(line || '').trim();
      if (s.startsWith('|')) s = s.slice(1);
      if (s.endsWith('|') && !s.endsWith(BS + '|')) s = s.slice(0, -1);
      const cells = [];
      let cur = '';
      for (let i = 0; i < s.length; i++) {
        const ch = s[i];
        if (ch === BS && i + 1 < s.length && s[i + 1] === '|') {
          cur += '|';
          i += 1;
        } else if (ch === '|') {
          cells.push(cur.trim());
          cur = '';
        } else {
          cur += ch;
        }
      }
      cells.push(cur.trim());
      return cells;
    }

    function parseClientGfmDelimiterRow(line, expectedCount) {
      const t = String(line || '').trim();
      if (!t.includes('|') && !/^:?-{3,}:?$/.test(t)) return null;
      const cells = splitClientGfmCells(t);
      if (cells.length < 1 || (expectedCount > 0 && cells.length !== expectedCount)) return null;
      const aligns = [];
      for (const c of cells) {
        if (!/^:?-{3,}:?$/.test(c)) return null;
        const left = c.startsWith(':');
        const right = c.endsWith(':');
        aligns.push(left && right ? 'center' : (right ? 'right' : (left ? 'left' : '')));
      }
      return aligns;
    }

    function renderClientNestedLists(entries) {
      if (!entries.length) return '';
      let pos = 0;
      const parseLvl = (baseIndent) => {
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
            const subHtml = parseLvl(cur.indent);
            if (items.length > 0) items[items.length - 1].subHtml += subHtml;
            else items.push({ isTask: false, checked: false, bodyHtml: '', subHtml });
            continue;
          }
          pos += 1;
          if (cur.isTask) hasTask = true;
          let subHtml = '';
          while (pos < entries.length && entries[pos].indent >= cur.indent + 2) {
            subHtml += parseLvl(entries[pos].indent);
          }
          items.push({
            isTask: cur.isTask,
            checked: cur.checked,
            bodyHtml: renderInlineClientMarkdown(cur.text),
            subHtml
          });
        }
        const cls = hasTask ? ' class="md-task-list"' : '';
        const startAttr = (first.ordered && Number.isSafeInteger(first.startNum) && first.startNum >= 0 && first.startNum <= 2147483647 && first.startNum !== 1)
          ? (' start="' + first.startNum + '"')
          : '';
        const liHtml = items.map((it) => {
          if (it.isTask) {
            return '<li class="md-task-item"><input class="md-task-check" type="checkbox" disabled' + (it.checked ? ' checked' : '') + '><span>' + it.bodyHtml + it.subHtml + '</span></li>';
          }
          return '<li>' + it.bodyHtml + it.subHtml + '</li>';
        }).join('');
        return '<' + tag + startAttr + cls + '>' + liHtml + '</' + tag + '>';
      };
      let out = '';
      while (pos < entries.length) {
        out += parseLvl(entries[pos].indent);
      }
      return out;
    }

    function matchClientFenceOpen(rawLine) {
      const BT = String.fromCharCode(96);
      const s = String(rawLine || '');
      let sp = 0;
      while (sp < s.length && s[sp] === ' ') sp += 1;
      if (sp > 3 || sp >= s.length) return null;
      const ch = s[sp];
      if (ch !== BT && ch !== '~') return null;
      let len = 0;
      while (sp + len < s.length && s[sp + len] === ch) len += 1;
      if (len < 3) return null;
      const info = s.slice(sp + len);
      if (ch === BT && info.includes(BT)) return null;
      const lang = String(info || '').trim().split(/\s+/)[0].toLowerCase();
      return { ch, len, lang };
    }

    function matchClientFenceClose(rawLine, fenceCh, minLen) {
      const s = String(rawLine || '');
      let sp = 0;
      while (sp < s.length && s[sp] === ' ') sp += 1;
      if (sp > 3 || sp >= s.length || s[sp] !== fenceCh) return false;
      let len = 0;
      while (sp + len < s.length && s[sp + len] === fenceCh) len += 1;
      if (len < minLen) return false;
      return s.slice(sp + len).trim() === '';
    }

    function createClientSvgScanState() {
      return {
        inComment: false,
        inCdata: false,
        inTag: false,
        quote: '',
        tagBuf: '',
        depth: 0,
        sawOpen: false,
        dippedNegative: false,
        multipleRoots: false,
        rootClosedEnd: -1,
        offset: 0
      };
    }

    function scanClientSvgChunk(chunk, state) {
      const s = String(chunk || '');
      const n = s.length;
      let i = 0;
      while (i < n) {
        if (state.inComment) {
          const end = s.indexOf('-->', i);
          if (end < 0) { i = n; break; }
          state.inComment = false;
          i = end + 3;
          continue;
        }
        if (state.inCdata) {
          const end = s.indexOf(']]>', i);
          if (end < 0) { i = n; break; }
          state.inCdata = false;
          i = end + 3;
          continue;
        }
        if (state.inTag) {
          const ch = s[i];
          if (state.quote) {
            if (ch === state.quote) state.quote = '';
            state.tagBuf += ch;
            i += 1;
            continue;
          }
          if (ch === '"' || ch === "'") {
            state.quote = ch;
            state.tagBuf += ch;
            i += 1;
            continue;
          }
          if (ch === '>') {
            const rawTag = state.tagBuf;
            state.inTag = false;
            state.tagBuf = '';
            const isClose = /^\/svg\s*$/i.test(rawTag);
            const isOpen = !isClose && /^svg(?:\s|\/|$)/i.test(rawTag);
            if (isClose || isOpen) {
              const isSelfClose = isOpen && rawTag.trimEnd().endsWith('/');
              if (state.sawOpen && state.depth === 0) {
                state.multipleRoots = true;
              }
              if (isClose) {
                state.depth -= 1;
                if (state.depth < 0) state.dippedNegative = true;
                else if (state.sawOpen && state.depth === 0 && state.rootClosedEnd < 0) {
                  state.rootClosedEnd = state.offset + i + 1;
                }
              } else if (!isSelfClose) {
                state.sawOpen = true;
                state.depth += 1;
              } else if (!state.sawOpen) {
                state.sawOpen = true;
                state.rootClosedEnd = state.offset + i + 1;
              }
            }
            i += 1;
            continue;
          }
          state.tagBuf += ch;
          i += 1;
          continue;
        }
        if (s[i] === '<') {
          if (s.startsWith('<!--', i)) {
            state.inComment = true;
            i += 4;
            continue;
          }
          if (s.startsWith('<![CDATA[', i)) {
            state.inCdata = true;
            i += 9;
            continue;
          }
          const nextCh = i + 1 < n ? s[i + 1] : '';
          if (/[A-Za-z\/?!]/.test(nextCh)) {
            state.inTag = true;
            state.quote = '';
            state.tagBuf = '';
          }
          i += 1;
          continue;
        }
        i += 1;
      }
      state.offset += n;
      return state;
    }

    function isClientSvgDocumentText(raw) {
      const t = String(raw || '').trim();
      if (!t || t.length > 512 * 1024) return false;
      const stripped = t
        .replace(/^<\?xml[\s\S]*?\?>\s*/i, '')
        .replace(/^<!DOCTYPE\b[^>]*>\s*/i, '')
        .replace(/^<!--(?:[\s\S]*?)-->\s*/g, '')
        .trim();
      if (!/^<svg(?:\s|>|\/)/i.test(stripped)) return false;
      const st = createClientSvgScanState();
      scanClientSvgChunk(stripped, st);
      if (st.inComment || st.inCdata || st.inTag || st.dippedNegative || st.multipleRoots || !st.sawOpen || st.depth !== 0 || st.rootClosedEnd < 0) {
        return false;
      }
      const trailing = stripped.slice(st.rootClosedEnd).replace(/<!--(?:[\s\S]*?)-->/g, '').trim();
      return trailing === '';
    }

    function splitClientCarouselSlides(rawCode) {
      const src = String(rawCode || '').replace(/\r\n/g, '\n');
      const lines = src.split('\n');
      const slides = [];
      let cur = [];
      let inFence = false;
      let fCh = '';
      let fMin = 3;
      let listIndent = 0;
      const countColWidth = (str) => {
        let c = 0;
        for (let k = 0; k < str.length; k++) {
          if (str[k] === '\t') c += 4 - (c % 4);
          else c += 1;
        }
        return c;
      };
      const countLeadSpaces = (ln) => {
        let c = 0;
        for (let k = 0; k < ln.length; k++) {
          if (ln[k] === ' ') c += 1;
          else if (ln[k] === '\t') c += 4 - (c % 4);
          else break;
        }
        return c;
      };
      const stripLeadSpaces = (ln, maxStrip) => {
        let removed = 0;
        let idx = 0;
        while (idx < ln.length && removed < maxStrip) {
          if (ln[idx] === ' ') {
            removed += 1;
            idx += 1;
          } else if (ln[idx] === '\t') {
            const step = 4 - (removed % 4);
            if (removed + step > maxStrip) return ' '.repeat(removed + step - maxStrip) + ln.slice(idx + 1);
            removed += step;
            idx += 1;
          } else {
            break;
          }
        }
        return ln.slice(idx);
      };
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i];
        const isBlank = /^[ \t]*$/.test(line);
        if (inFence) {
          const effClose = listIndent > 0 ? stripLeadSpaces(line, listIndent) : line;
          if (matchClientFenceClose(effClose, fCh, fMin) || matchClientFenceClose(line, fCh, fMin)) {
            inFence = false;
            fCh = '';
            fMin = 3;
          }
          cur.push(line);
          continue;
        }
        let effLine = listIndent > 0 ? stripLeadSpaces(line, listIndent) : line;
        if (!isBlank) {
          const lead = countLeadSpaces(line);
          if (listIndent > 0 && lead < listIndent) {
            listIndent = 0;
          }
          const baseForList = listIndent > 0 ? stripLeadSpaces(line, listIndent) : line;
          const lm = /^( {0,3}(?:[-*+]|\d+[.)])[ \t]+)/.exec(baseForList);
          if (lm) {
            listIndent += countColWidth(lm[1]);
            effLine = baseForList.slice(lm[1].length);
          } else {
            effLine = baseForList;
          }
        }
        const fOpen = matchClientFenceOpen(effLine);
        if (fOpen) {
          inFence = true;
          fCh = fOpen.ch;
          fMin = fOpen.len;
          cur.push(line);
          continue;
        }
        if (/^ {0,3}<!--\s*slide\s*-->[ \t]*$/i.test(line)) {
          const piece = cur.join('\n').trim();
          if (piece) slides.push(piece);
          cur = [];
          listIndent = 0;
          continue;
        }
        cur.push(line);
      }
      const tail = cur.join('\n').trim();
      if (tail) slides.push(tail);
      return slides;
    }

    function renderEmbeddedCarouselHtml(slidesHtml) {
      const total = Array.isArray(slidesHtml) ? slidesHtml.length : 0;
      if (!total) return '';
      const dotsHtml = slidesHtml.map((_s, idx) =>
        '<button class="md-carousel-dot' + (idx === 0 ? ' active' : '') + '" type="button" data-carousel-idx="' + idx + '" aria-label="第 ' + (idx + 1) + ' / ' + total + ' 张"' + (idx === 0 ? ' aria-current="true"' : '') + '></button>'
      ).join('');
      const bodyHtml = slidesHtml.map((sHtml, idx) =>
        '<div class="md-carousel-slide" data-slide-idx="' + idx + '"' + (idx > 0 ? ' hidden' : '') + '>' + sHtml + '</div>'
      ).join('');
      return '<div class="md-carousel" data-carousel-active="0">'
        + '<div class="md-carousel-nav">'
        + '<button class="md-carousel-btn" type="button" data-carousel-act="prev" disabled>上一张</button>'
        + '<div class="md-carousel-dots" role="tablist" aria-label="轮播分页">' + dotsHtml + '</div>'
        + '<button class="md-carousel-btn" type="button" data-carousel-act="next"' + (total <= 1 ? ' disabled' : '') + '>下一张</button>'
        + '</div>'
        + '<div class="md-carousel-body">' + bodyHtml + '</div>'
        + '</div>';
    }

    function renderEmbeddedSvgCardHtml(svgCode) {
      return '<div class="md-svg-card">'
        + '<div class="md-svg-head">'
        + '<span class="md-svg-badge">SVG 矢量预览</span>'
        + '<div class="md-svg-seg" role="group" aria-label="SVG 视图切换">'
        + '<button class="md-svg-tab active" type="button" data-svg-mode="render">预览</button>'
        + '<button class="md-svg-tab" type="button" data-svg-mode="source">源码</button>'
        + '</div></div>'
        + '<div class="md-svg-stage"></div>'
        + '<pre class="md-svg-src" hidden><code>' + esc(svgCode) + '</code></pre>'
        + '</div>';
    }

    function renderMarkdownSafe(rawText, bqDepth = 0, mdOpts = null) {
      const src = String(rawText || '').replace(/\u0000/g, '').replace(/\r\n/g, '\n');
      if (!src) return '';
      const enableSvgEmbed = Boolean(mdOpts && mdOpts.enableSvgEmbed);
      const lines = src.split('\n');
      const blocks = [];
      let paraLines = [];
      let listEntries = [];
      let quoteLines = [];
      let inCode = false;
      let codeFenceCh = '';
      let codeFenceMinLen = 3;
      let codeFenceLang = '';
      let codeLines = [];

      const emitCodeBlock = (lang, rawCode) => {
        const l = String(lang || '').trim().toLowerCase();
        if (enableSvgEmbed && l === 'carousel' && bqDepth === 0 && Number(mdOpts?.carouselDepth || 0) < 2) {
          const slideTexts = splitClientCarouselSlides(rawCode);
          if (slideTexts.length > 0) {
            const childOpts = Object.assign({}, mdOpts, { carouselDepth: Number(mdOpts?.carouselDepth || 0) + 1 });
            const slidesHtml = slideTexts.map((st) => renderMarkdownSafe(st, bqDepth, childOpts));
            blocks.push(renderEmbeddedCarouselHtml(slidesHtml));
            return;
          }
        }
        const isSvgBlock = enableSvgEmbed && (
          (l === 'svg' || l === 'xml' || l === 'html' || !l) && isClientSvgDocumentText(rawCode)
        );
        if (isSvgBlock) {
          blocks.push(renderEmbeddedSvgCardHtml(rawCode));
          return;
        }
        if (enableSvgEmbed && l && bqDepth === 0) {
          blocks.push('<div class="md-code-block"><div class="md-code-head"><span class="md-code-lang">' + esc(l) + '</span></div><pre><code>' + esc(rawCode) + '</code></pre></div>');
          return;
        }
        blocks.push('<pre><code>' + esc(rawCode) + '</code></pre>');
      };

      const flushPara = () => {
        if (!paraLines.length) return;
        blocks.push('<p>' + paraLines.map((l) => renderInlineClientMarkdown(l, mdOpts)).join('<br>') + '</p>');
        paraLines = [];
      };
      const flushList = () => {
        if (!listEntries.length) return;
        blocks.push(renderClientNestedLists(listEntries));
        listEntries = [];
      };
      const flushQuote = () => {
        if (!quoteLines.length) return;
        const firstTrim = String(quoteLines[0] || '').trim();
        const isAlert = /^\[!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/i.test(firstTrim);
        const clsAttr = isAlert ? ' class="md-alert"' : '';
        const bqBodyHtml = bqDepth < 8
          ? renderMarkdownSafe(quoteLines.join('\n'), bqDepth + 1, mdOpts)
          : ('<p>' + quoteLines.map((l) => renderInlineClientMarkdown(l)).join('<br>') + '</p>');
        blocks.push('<blockquote' + clsAttr + '>' + bqBodyHtml + '</blockquote>');
        quoteLines = [];
      };
      const flushAllText = () => {
        flushPara();
        flushList();
        flushQuote();
      };

      for (let idx = 0; idx < lines.length; idx++) {
        const line = lines[idx];
        const trimmed = line.trim();

        if (inCode) {
          if (matchClientFenceClose(line, codeFenceCh, codeFenceMinLen)) {
            emitCodeBlock(codeFenceLang, codeLines.join('\n'));
            inCode = false;
            codeFenceCh = '';
            codeFenceMinLen = 3;
            codeFenceLang = '';
            codeLines = [];
          } else {
            codeLines.push(line);
          }
          continue;
        }

        const fenceOpen = matchClientFenceOpen(line);
        if (fenceOpen) {
          flushAllText();
          inCode = true;
          codeFenceCh = fenceOpen.ch;
          codeFenceMinLen = fenceOpen.len;
          codeFenceLang = fenceOpen.lang || '';
          codeLines = [];
          continue;
        }

        if (enableSvgEmbed && /^<svg(?:\s|>|$)/i.test(trimmed)) {
          let endIdx = -1;
          const scanSt = createClientSvgScanState();
          const maxEnd = Math.min(lines.length - 1, idx + 400);
          for (let j = idx; j <= maxEnd; j++) {
            if (j > idx && !scanSt.inComment && !scanSt.inCdata && !scanSt.inTag && matchClientFenceOpen(lines[j])) {
              endIdx = -1;
              break;
            }
            scanClientSvgChunk(lines[j] + '\n', scanSt);
            if (scanSt.dippedNegative || scanSt.multipleRoots) {
              endIdx = -1;
              break;
            }
            if (!scanSt.inComment && !scanSt.inCdata && !scanSt.inTag && scanSt.sawOpen && scanSt.depth === 0) {
              endIdx = j;
              break;
            }
          }
          if (endIdx >= idx) {
            const svgRaw = lines.slice(idx, endIdx + 1).join('\n');
            if (isClientSvgDocumentText(svgRaw)) {
              flushAllText();
              blocks.push(renderEmbeddedSvgCardHtml(svgRaw));
              idx = endIdx;
              continue;
            }
          }
        }

        if (/^<agent-embed(?:\s|>|$)/i.test(trimmed)) {
          let combined = line;
          let endIdx = idx;
          const maxEnd = Math.min(lines.length - 1, idx + 12);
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
          const target = srcM ? resolveClientAgentEmbedTarget(srcM[1] ?? srcM[2] ?? '', mdOpts?.baseDir || '') : null;
          if (target) {
            flushAllText();
            blocks.push('<p class="md-embed-link-row">' + renderEmbeddedAgentLinkHtml(target) + '</p>');
            idx = endIdx;
            continue;
          }
        }

        if (!trimmed) {
          flushPara();
          flushQuote();
          if (listEntries.length) {
            let k = idx + 1;
            while (k < lines.length && !lines[k].trim()) k++;
            const nextLine = k < lines.length ? lines[k] : '';
            if (!/^([ \t]*)(?:[-*+]|\d+[.)])\s+/.test(nextLine)) {
              flushList();
            }
          }
          continue;
        }

        if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
          flushAllText();
          blocks.push('<hr>');
          continue;
        }

        const hm = /^(#{1,6})\s+(.+)$/.exec(trimmed);
        if (hm) {
          flushAllText();
          const lvl = Math.min(6, Math.max(1, hm[1].length));
          const hText = hm[2].replace(/\s+#+\s*$/, '');
          blocks.push('<h' + lvl + '>' + renderInlineClientMarkdown(hText) + '</h' + lvl + '>');
          continue;
        }

        if (line.includes('|') && idx + 1 < lines.length) {
          const headCells = splitClientGfmCells(line);
          const aligns = headCells.length >= 1 ? parseClientGfmDelimiterRow(lines[idx + 1], headCells.length) : null;
          if (aligns) {
            flushAllText();
            const thHtml = headCells.map((cell, ci) => {
              const al = aligns[ci] ? (' style="text-align:' + aligns[ci] + '"') : '';
              return '<th' + al + '>' + renderInlineClientMarkdown(cell) + '</th>';
            }).join('');
            const bodyRowsHtml = [];
            idx += 2;
            const isClientTableInterrupt = (rawRow) => {
              const rt = String(rawRow || '').trim();
              if (!rt) return true;
              if (Boolean(matchClientFenceOpen(rawRow))) return true;
              if (/^ {0,3}>/.test(rawRow)) return true;
              if (/^ {0,3}#{1,6}(?:\s|$)/.test(rawRow)) return true;
              if (/^ {0,3}(?:-{3,}|\*{3,}|_{3,})[ \t]*$/.test(rawRow)) return true;
              if (/^[ \t]*[-*+]\s+/.test(rawRow)) return true;
              if (/^[ \t]*\d+[.)]\s+/.test(rawRow)) return true;
              return false;
            };
            while (idx < lines.length) {
              const rLine = lines[idx];
              if (isClientTableInterrupt(rLine)) {
                idx -= 1;
                break;
              }
              const rCells = splitClientGfmCells(rLine);
              const tdHtml = aligns.map((alName, ci) => {
                const al = alName ? (' style="text-align:' + alName + '"') : '';
                return '<td' + al + '>' + renderInlineClientMarkdown(rCells[ci] !== undefined ? rCells[ci] : '') + '</td>';
              }).join('');
              bodyRowsHtml.push('<tr>' + tdHtml + '</tr>');
              idx += 1;
            }
            blocks.push(
              '<div class="md-table-wrap"><table><thead><tr>' + thHtml + '</tr></thead>'
              + (bodyRowsHtml.length ? ('<tbody>' + bodyRowsHtml.join('') + '</tbody>') : '')
              + '</table></div>'
            );
            continue;
          }
        }

        if (/^ {0,3}>/.test(line)) {
          flushPara();
          flushList();
          quoteLines.push(line.replace(/^ {0,3}> ?/, ''));
          continue;
        }
        if (quoteLines.length) flushQuote();

        const ulMatch = /^([ \t]*)[-*+]\s+(.+)$/.exec(line);
        if (ulMatch) {
          flushPara();
          const indent = ulMatch[1].replace(/\t/g, '  ').length;
          const tm = /^\[([ xX])\]\s+(.+)$/.exec(ulMatch[2].trim());
          listEntries.push({
            indent,
            ordered: false,
            isTask: Boolean(tm),
            checked: Boolean(tm && tm[1].toLowerCase() === 'x'),
            text: tm ? tm[2] : ulMatch[2].trim()
          });
          continue;
        }

        const olMatch = /^([ \t]*)(\d+)[.)]\s+(.*)$/.exec(line);
        if (olMatch) {
          flushPara();
          const indent = olMatch[1].replace(/\t/g, '  ').length;
          const startNum = Number.parseInt(olMatch[2], 10);
          const rawOlBody = olMatch[3].trim();
          const tm = /^\[([ xX])\]\s+(.*)$/.exec(rawOlBody);
          listEntries.push({
            indent,
            ordered: true,
            startNum: Number.isFinite(startNum) ? startNum : 1,
            isTask: Boolean(tm),
            checked: Boolean(tm && tm[1].toLowerCase() === 'x'),
            text: tm ? tm[2] : rawOlBody
          });
          continue;
        }

        if (listEntries.length) flushList();
        paraLines.push(line);
      }

      if (inCode) {
        emitCodeBlock(codeFenceLang, codeLines.join('\n'));
      }
      flushAllText();
      return blocks.join('');
    }

