(() => {
  if (globalThis.KCTCodeOverlay) return;

  const { hashText } = globalThis.KCTConfig;
  const { isElementVisible, shouldTranslateText } = globalThis.KCTSiteAnalyzer;

  const STATIC_COMMENT_SELECTOR = [
    'span.c1',
    'span.c',
    'span.cm',
    'span.cs',
    'span.ch',
    'span.token.comment',
    'span.hljs-comment',
    'span.pl-c'
  ].join(', ');

  const PRAGMA_COMMENT_REGEX = /^(?:type:\s*ignore|noqa\b|pylint:|pyright:|mypy:|eslint-|@ts-|prettier-ignore|noinspection|-\*-|coding[:=]|!\/|In\s*\[|Out\s*\[|%%\w+|%%|[-=*#_~]{3,}$)/i;

  function ensureAdapterState(state) {
    if (!state.commentState) state.commentState = new WeakMap();
    if (!state.cmOverlayBySpan) state.cmOverlayBySpan = new WeakMap();
    if (!state.cmSpanByOverlay) state.cmSpanByOverlay = new WeakMap();
    if (!state.commentCacheByBody) state.commentCacheByBody = new Map();
    if (!state.monacoOverlaysByEditor) state.monacoOverlaysByEditor = new WeakMap();
    if (!state.monacoQueuedKeys) state.monacoQueuedKeys = new WeakMap();
    return state;
  }

  function getTextOffsetInParent(parent, targetNode) {
    let offset = 0;
    const walker = document.createTreeWalker(parent, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      if (targetNode === node || targetNode.contains(node)) {
        return offset;
      }
      offset += node.nodeValue ? node.nodeValue.length : 0;
    }
    return -1;
  }

  // Which comment markers are real in each editor language. Anything not listed here is unknown and
  // gets the strict rules below, because a wrong guess covers source code with a translation.
  const HASH_LANGUAGES = 'python ipython shell shellscript bash sh zsh fish yaml toml dockerfile ruby perl r makefile cmake julia elixir powershell coffeescript coffee graphql properties ini tcl nix';
  const SLASH_LANGUAGES = 'javascript javascriptreact typescript typescriptreact jsx tsx c cpp csharp java go rust swift kotlin scala dart objective-c scss less groovy proto protobuf solidity sol json jsonc json5';
  const COMMENT_SYNTAX = new Map([
    ...HASH_LANGUAGES.split(' ').map((id) => [id, { hash: true, slash: false, block: false }]),
    ...SLASH_LANGUAGES.split(' ').map((id) => [id, { hash: false, slash: true, block: true }]),
    ...['php', 'hcl', 'terraform'].map((id) => [id, { hash: true, slash: true, block: true }]),
    ...['css', 'sql', 'mysql', 'pgsql', 'redshift'].map((id) => [id, { hash: false, slash: false, block: true }]),
    ...['html', 'xml', 'markdown', 'restructuredtext'].map((id) => [id, { hash: false, slash: false, block: false }])
  ]);
  const UNKNOWN_SYNTAX = { hash: true, slash: true, block: true, strict: true };

  function getCommentSyntax(ed) {
    const id = ed.querySelector('.cm-content[data-language]')?.getAttribute('data-language') ||
      (ed.closest('[data-mode-id]') || ed.querySelector('[data-mode-id]'))?.getAttribute('data-mode-id') || '';
    return COMMENT_SYNTAX.get(id.toLowerCase()) || UNKNOWN_SYNTAX;
  }

  function isHashComment(lineText, index, syntax) {
    if (index > 0 && !/\s/.test(lineText[index - 1])) return false; // $#, ${x#y}, url#hash
    return !syntax.strict || /^#+\s/.test(lineText.slice(index)); // not #ffffff, #header, #include
  }

  // Unknown language: a comment token starts with its marker, so a trailing marker only counts when
  // the editor gave it a span of its own (Python's `total // size` stays inside the code span).
  function spanStartsAt(entry, index, marker) {
    let acc = 0;
    for (const span of entry.leafSpans) {
      const text = String(span.textContent || '');
      if (index < acc + text.length) return text.slice(0, index - acc).trim() === '' && index >= acc && text.length > marker.length ? span : null;
      acc += text.length;
    }
    return null;
  }

  function isSlashComment(entry, index, syntax) {
    if (!syntax.strict) return true;
    const { rawText } = entry;
    if (rawText[index - 1] === ':' || !/^\/\/+(?:\s|$)/.test(rawText.slice(index))) return false;
    return rawText.slice(0, index).trim() === '' || spanStartsAt(entry, index, '//') !== null;
  }

  // Is the /* at `index` of line `lineIdx` really a comment, or a glob such as `rm -rf build/*`?
  function isBlockCommentOpen(lines, lineIdx, index, syntax) {
    if (!syntax.strict) return true;
    const entry = lines[lineIdx];
    const { rawText } = entry;
    if (index > 0 && !/[\s;{}(),]/.test(rawText[index - 1])) return false;
    if (/[./]/.test(rawText[index + 2] || '')) return false;
    if (rawText.indexOf('*/', index + 2) !== -1) return true;
    const rest = lines.slice(lineIdx + 1);
    if (rest.some((line) => line.rawText.includes('*/'))) return true;
    // Closed below the viewport: every following line must then be drawn as the same comment token.
    const openSpan = spanStartsAt(entry, index, '/');
    return Boolean(openSpan) && rest.every((line) => line.leafSpans.every((span) => (
      span.className === openSpan.className || !String(span.textContent || '').trim()
    )));
  }

  // Quote that is still open after `lineText` when it is a Python triple quote, else null.
  function openTripleQuoteAfter(lineText, initialQuote) {
    let quote = initialQuote;
    for (let i = 0; i < lineText.length; i++) {
      const ch = lineText[i];
      const tri = lineText.slice(i, i + 3);
      if (quote) {
        if (ch === '\\') i += 1;
        else if (quote.length === 3 ? tri === quote : ch === quote) {
          i += quote.length - 1;
          quote = null;
        }
      } else if (ch === '#') {
        break;
      } else if (tri === "'''" || tri === '"""') {
        quote = tri;
        i += 2;
      } else if (ch === "'" || ch === '"') {
        quote = ch;
      }
    }
    return quote && quote.length === 3 ? quote : null;
  }

  function isCommentOffsetInPythonLine(lineText, targetOffset, initialQuote = null) {
    if (targetOffset < 0) return false;
    let quote = initialQuote;
    for (let i = 0; i < targetOffset; i++) {
      const ch = lineText[i];
      if (quote) {
        if (ch === '\\') {
          i += 1;
          continue;
        }
        if (quote.length === 3) {
          if (lineText.slice(i, i + 3) === quote) {
            quote = null;
            i += 2;
          }
        } else if (ch === quote) {
          quote = null;
        }
      } else {
        if (ch === '#') {
          return i === targetOffset;
        }
        const tri = lineText.slice(i, i + 3);
        if (tri === "'''" || tri === '"""') {
          quote = tri;
          i += 2;
        } else if (ch === "'" || ch === '"') {
          quote = ch;
        }
      }
    }
    return quote === null;
  }

  function findOutsideQuoteToken(lineText, tokens, accept) {
    const str = String(lineText || '');
    let quote = null;
    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      if (quote) {
        if (ch === '\\') {
          i += 1;
          continue;
        }
        if (ch === quote) quote = null;
        continue;
      }
      for (const tok of tokens) {
        if (str.startsWith(tok, i) && accept(i, tok)) {
          return { index: i, token: tok };
        }
      }
      if (ch === "'" || ch === '"' || ch === '`') {
        quote = ch;
      }
    }
    return null;
  }

  function findSingleLineCommentStart(entry, syntax) {
    const markers = [...(syntax.slash ? ['//'] : []), ...(syntax.hash ? ['#'] : [])];
    return findOutsideQuoteToken(entry.rawText, markers, (index, marker) => (
      marker === '#' ? isHashComment(entry.rawText, index, syntax) : isSlashComment(entry, index, syntax)
    ));
  }

  function findBlockCommentStart(lines, lineIdx, syntax) {
    if (!syntax.block) return null;
    return findOutsideQuoteToken(lines[lineIdx].rawText, ['/*'], (index) => isBlockCommentOpen(lines, lineIdx, index, syntax));
  }

  // # comments of a CodeMirror 6 editor: the element to cover and the parsed comment.
  function findCmComments(ed, targetLangId) {
    const syntax = getCommentSyntax(ed);
    if (!syntax.hash) return [];
    const found = [];
    let openQuote = null;
    for (const line of ed.querySelectorAll('.cm-line')) {
      const lineText = line.textContent || '';
      const lineQuote = openQuote;
      openQuote = openTripleQuoteAfter(lineText, lineQuote);
      if (!lineText.includes('#')) continue;
      const leafSpans = Array.from(line.querySelectorAll('span')).filter((s) => s.children.length === 0);
      for (const target of leafSpans.length > 0 ? leafSpans : [line]) {
        const info = parseTranslatableComment(target.textContent, targetLangId, false);
        if (!info) continue;
        const offset = (target === line ? 0 : getTextOffsetInParent(line, target)) + info.leadWs.length;
        if (!isCommentOffsetInPythonLine(lineText, offset, lineQuote)) continue;
        if (!isHashComment(lineText, offset, syntax)) continue;
        found.push({ target, info });
      }
    }
    return found;
  }

  function parseTranslatableComment(rawText, targetLangId = 'zh-TW', allowSlash = false) {
    const raw = String(rawText || '').replace(/\u00a0/g, ' ');
    if (!raw || raw.includes('\n')) return null;

    if (allowSlash) {
      const blockMatch = raw.match(/^(\s*)(\/\*+)(\s*)(.*?)(\s*\*\/)(\s*)$/);
      if (blockMatch) {
        const [, leadWs, openDelim, midWs, body, closePart] = blockMatch;
        const trimmedBody = body.trim();
        if (trimmedBody.length < 3) return null;
        if (PRAGMA_COMMENT_REGEX.test(trimmedBody)) return null;
        if (!shouldTranslateText(trimmedBody, targetLangId)) return null;
        return {
          leadWs,
          hashes: openDelim,
          midWs: midWs || ' ',
          body: trimmedBody,
          suffix: closePart || ' */'
        };
      }
    }

    const match = allowSlash
      ? raw.match(/^(\s*)(#+|\/\/+)(\s*)(.*)$/)
      : raw.match(/^(\s*)(#+)(\s*)(.*)$/);
    if (!match) return null;

    const [, leadWs, prefix, midWs, body] = match;
    const trimmedBody = body.trim();
    if (trimmedBody.length < 3) return null;
    if (PRAGMA_COMMENT_REGEX.test(trimmedBody)) return null;
    if (!shouldTranslateText(trimmedBody, targetLangId)) return null;

    return {
      leadWs,
      hashes: prefix,
      midWs: midWs || ' ',
      body: trimmedBody,
      suffix: ''
    };
  }

  function ensureCodeFontSizeVar(containerEl, sampleSpan) {
    if (!containerEl || containerEl.dataset.kctFontMeasured === '1') return;
    const fs = getComputedStyle(sampleSpan).fontSize;
    if (fs && fs !== '0px') {
      containerEl.style.setProperty('--kct-code-font-size', fs);
      containerEl.dataset.kctFontMeasured = '1';
    }
  }

  function resolveOpaqueBackground(el) {
    let cur = el;
    while (cur && cur.nodeType === Node.ELEMENT_NODE) {
      const bg = getComputedStyle(cur).backgroundColor;
      if (bg && bg !== 'transparent') {
        const m = bg.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\)/i);
        if (!m || m[4] === undefined || parseFloat(m[4]) > 0.85) {
          return m ? `rgb(${m[1]}, ${m[2]}, ${m[3]})` : bg;
        }
      }
      cur = cur.parentElement;
    }
    return document.body?.dataset?.jpThemeLight === 'false' ? '#202124' : '#ffffff';
  }

  function renderCmCommentOverlay(ed, span, fullComment, state) {
    if (!ed || !span || !ed.isConnected || !span.isConnected) return;
    const scroller = ed.querySelector('.cm-scroller');
    if (!scroller) return;

    if (getComputedStyle(scroller).position === 'static') {
      scroller.style.position = 'relative';
    }

    let layer = scroller.querySelector(':scope > [data-kct-ui="cm-layer"]');
    if (!layer) {
      layer = document.createElement('div');
      layer.className = 'kct-cm-layer';
      layer.setAttribute('data-kct-ui', 'cm-layer');
      layer.setAttribute('translate', 'no');
      scroller.appendChild(layer);
    }

    const scRect = scroller.getBoundingClientRect();
    const spRect = span.getBoundingClientRect();
    if (spRect.width === 0 || spRect.height === 0) return;

    let badge = state.cmOverlayBySpan.get(span);
    if (!badge || !badge.isConnected || badge.parentElement !== layer) {
      badge = document.createElement('div');
      badge.className = 'kct-cm-comment';
      badge.setAttribute('data-kct-ui', 'cm-comment');
      badge.setAttribute('translate', 'no');
      layer.appendChild(badge);
      state.cmOverlayBySpan.set(span, badge);
    }
    state.cmSpanByOverlay.set(badge, span);

    const spanStyle = getComputedStyle(span);
    const top = Math.round(spRect.top - scRect.top + scroller.scrollTop);
    const left = Math.floor(spRect.left - scRect.left + scroller.scrollLeft);
    const height = Math.ceil(spRect.height);
    const minWidth = Math.ceil(spRect.width + 6);
    const availWidth = Math.max(minWidth, Math.floor(scroller.clientWidth - left - 10));

    badge.textContent = fullComment;
    badge.style.top = `${top}px`;
    badge.style.left = `${left}px`;
    badge.style.height = `${height}px`;
    badge.style.minWidth = `${minWidth}px`;
    badge.style.maxWidth = `${availWidth}px`;
    badge.style.fontSize = spanStyle.fontSize || '14px';
    badge.style.lineHeight = `${height}px`;
    badge.style.fontStyle = spanStyle.fontStyle || 'italic';
    badge.style.color = spanStyle.color;
    badge.style.backgroundColor = resolveOpaqueBackground(ed);
  }

  function extractMonacoCommentBlocks(ed, targetLangId = 'zh-TW') {
    const viewLines = ed.querySelector('.view-lines');
    if (!viewLines) return [];
    const linesContent = ed.querySelector('.lines-content') || viewLines;
    const rawLines = Array.from(viewLines.querySelectorAll('.view-line'));
    if (rawLines.length === 0) return [];

    const parsedLines = rawLines
      .map((line) => {
        const topStyle = parseFloat(line.style?.top);
        const heightStyle = parseFloat(line.style?.height);
        const rect = typeof line.getBoundingClientRect === 'function' ? line.getBoundingClientRect() : null;
        const top = Number.isFinite(topStyle) ? topStyle : (rect ? rect.top : 0);
        const height = Number.isFinite(heightStyle) && heightStyle > 0
          ? heightStyle
          : (rect && rect.height > 0 ? rect.height : 20);
        const rawText = String(line.textContent || '').replace(/\u00a0/g, ' ');
        const leafSpans = Array.from(line.querySelectorAll('span')).filter(
          (s) => s.children.length === 0 && String(s.textContent || '').length > 0
        );
        return {
          line,
          top,
          height,
          rawText,
          leafSpans,
          sampleSpan: leafSpans[0] || line
        };
      })
      .sort((a, b) => a.top - b.top);

    const syntax = getCommentSyntax(ed);

    // Pre-scan: detect scrolled-in multi-line /* ... */ comment when opening /* is above viewport
    let inBlockComment = false;
    let firstOpenIdx = -1;
    let firstCloseIdx = -1;
    for (let i = 0; i < parsedLines.length; i++) {
      const txt = parsedLines[i].rawText;
      if (firstOpenIdx === -1 && findBlockCommentStart(parsedLines, i, syntax)) {
        firstOpenIdx = i;
      }
      if (firstCloseIdx === -1 && txt.includes('*/')) {
        firstCloseIdx = i;
      }
    }
    if (syntax.block && firstCloseIdx !== -1 && (firstOpenIdx === -1 || firstCloseIdx < firstOpenIdx)) {
      const closeSpan = parsedLines[firstCloseIdx].leafSpans.find((s) => (s.textContent || '').includes('*/'));
      const closeCls = closeSpan?.className || '';
      const prefixLines = parsedLines.slice(0, firstCloseIdx + 1).filter((l) => l.rawText.trim().length > 0);
      if (closeCls && prefixLines.length > 0 && prefixLines.every((l) => l.leafSpans.every((s) => s.className === closeCls))) {
        inBlockComment = true;
      }
    }

    const blocks = [];
    let currentPara = null;

    const flushPara = () => {
      if (!currentPara || currentPara.parts.length === 0) {
        currentPara = null;
        return;
      }
      const body = currentPara.parts.join(' ').replace(/\s+/g, ' ').trim();
      if (body.length >= 3 && !PRAGMA_COMMENT_REGEX.test(body) && shouldTranslateText(body, targetLangId)) {
        const totalHeight = Math.max(
          currentPara.firstHeight,
          (currentPara.lastTop + currentPara.lastHeight) - currentPara.firstTop
        );
        blocks.push({
          kind: 'block',
          blockKey: `${Math.round(currentPara.firstTop)}::${body}`,
          firstLine: currentPara.firstLine,
          lastLine: currentPara.lastLine,
          top: currentPara.firstTop,
          height: totalHeight,
          left: currentPara.left || 0,
          lineHeight: currentPara.firstHeight,
          sampleSpan: currentPara.sampleSpan,
          body,
          prefix: '',
          suffix: ''
        });
      }
      currentPara = null;
    };

    const appendParaLine = (entry, cleanText, leftOffset = 0) => {
      if (!cleanText) {
        flushPara();
        return;
      }
      const isSectionHeading = /^[A-Z][A-Z0-9 _-]{1,24}:\s/.test(cleanText);
      const hasVerticalGap = currentPara && Math.abs(entry.top - (currentPara.lastTop + currentPara.lastHeight)) > 4;
      if (currentPara && (isSectionHeading || hasVerticalGap)) {
        flushPara();
      }
      if (!currentPara) {
        currentPara = {
          parts: [cleanText],
          firstLine: entry.line,
          lastLine: entry.line,
          firstTop: entry.top,
          lastTop: entry.top,
          firstHeight: entry.height,
          lastHeight: entry.height,
          left: leftOffset,
          sampleSpan: entry.sampleSpan
        };
      } else {
        currentPara.parts.push(cleanText);
        currentPara.lastLine = entry.line;
        currentPara.lastTop = entry.top;
        currentPara.lastHeight = entry.height;
      }
    };

    const resolveSpanLeftOffset = (entry, charIdx) => {
      if (charIdx <= 0) return 0;
      let acc = 0;
      let targetSpan = null;
      for (const s of entry.leafSpans) {
        const len = String(s.textContent || '').length;
        if (charIdx >= acc && charIdx < acc + len) {
          targetSpan = s;
          break;
        }
        acc += len;
      }
      if (targetSpan && typeof targetSpan.getBoundingClientRect === 'function' && typeof linesContent.getBoundingClientRect === 'function') {
        const lr = linesContent.getBoundingClientRect();
        const sr = targetSpan.getBoundingClientRect();
        if (sr && lr && sr.width > 0 && sr.left > lr.left) {
          return Math.max(0, sr.left - lr.left);
        }
      }
      return Math.max(0, charIdx * 7.2);
    };

    const cleanBlockLineText = (rawSegment) =>
      String(rawSegment || '').replace(/^\s*\*+\s?/, '').trim();

    for (const [lineIdx, entry] of parsedLines.entries()) {
      const { rawText, top, height } = entry;

      if (inBlockComment) {
        const closeIdx = rawText.indexOf('*/');
        if (closeIdx !== -1) {
          const beforeClose = cleanBlockLineText(rawText.slice(0, closeIdx));
          if (beforeClose) {
            appendParaLine(entry, beforeClose, 0);
          }
          flushPara();
          inBlockComment = false;
        } else {
          appendParaLine(entry, cleanBlockLineText(rawText), 0);
        }
        continue;
      }

      const openTok = findBlockCommentStart(parsedLines, lineIdx, syntax);
      const lineTok = findSingleLineCommentStart(entry, syntax);

      // Handle whichever comment delimiter appears first on this line
      if (openTok && (!lineTok || openTok.index < lineTok.index)) {
        const afterOpenStart = openTok.index + 2;
        const closeIdx = rawText.indexOf('*/', afterOpenStart);
        const leadCode = rawText.slice(0, openTok.index).trim();
        const leftPx = leadCode ? resolveSpanLeftOffset(entry, openTok.index) : 0;

        if (closeIdx !== -1) {
          const innerBody = rawText.slice(afterOpenStart, closeIdx).trim();
          if (innerBody.length >= 3 && !PRAGMA_COMMENT_REGEX.test(innerBody) && shouldTranslateText(innerBody, targetLangId)) {
            blocks.push({
              kind: 'line',
              blockKey: `${Math.round(top)}::${innerBody}`,
              firstLine: entry.line,
              lastLine: entry.line,
              top,
              height,
              left: leftPx,
              lineHeight: height,
              sampleSpan: entry.sampleSpan,
              body: innerBody,
              prefix: leadCode ? '/* ' : '/* ',
              suffix: ' */'
            });
          }
        } else {
          inBlockComment = true;
          const afterOpen = cleanBlockLineText(rawText.slice(afterOpenStart));
          if (afterOpen) {
            appendParaLine(entry, afterOpen, leftPx);
          }
        }
        continue;
      }

      if (lineTok) {
        const body = rawText.slice(lineTok.index + lineTok.token.length).trim();
        if (body.length >= 3 && !PRAGMA_COMMENT_REGEX.test(body) && shouldTranslateText(body, targetLangId)) {
          const hasLeadingCode = rawText.slice(0, lineTok.index).trim().length > 0;
          const leftPx = hasLeadingCode ? resolveSpanLeftOffset(entry, lineTok.index) : 0;
          let targetSpan = entry.sampleSpan;
          let acc = 0;
          for (const s of entry.leafSpans) {
            const len = String(s.textContent || '').length;
            if (lineTok.index >= acc && lineTok.index < acc + len) {
              targetSpan = s;
              break;
            }
            acc += len;
          }
          blocks.push({
            kind: 'line',
            blockKey: `${Math.round(top)}::${body}`,
            firstLine: entry.line,
            lastLine: entry.line,
            top,
            height,
            left: leftPx,
            lineHeight: height,
            sampleSpan: targetSpan,
            body,
            prefix: `${lineTok.token} `,
            suffix: ''
          });
        }
      }
    }

    flushPara();
    return blocks;
  }

  function renderMonacoCommentOverlay(ed, block, translatedText, state) {
    if (!ed || !block || !ed.isConnected) return;
    const linesContent = ed.querySelector('.lines-content') || ed.querySelector('.view-lines');
    if (!linesContent) return;

    const scrollable = ed.querySelector('.monaco-scrollable-element') || ed;
    if (getComputedStyle(linesContent).position === 'static') {
      linesContent.style.position = 'relative';
    }

    let layer = linesContent.querySelector(':scope > [data-kct-ui="monaco-layer"]');
    if (!layer) {
      layer = document.createElement('div');
      layer.className = 'kct-monaco-layer';
      layer.setAttribute('data-kct-ui', 'monaco-layer');
      layer.setAttribute('translate', 'no');
      linesContent.appendChild(layer);
    }

    let overlayMap = state.monacoOverlaysByEditor.get(ed);
    if (!overlayMap) {
      overlayMap = new Map();
      state.monacoOverlaysByEditor.set(ed, overlayMap);
    }

    let badge = overlayMap.get(block.blockKey);
    if (!badge || !badge.isConnected || badge.parentElement !== layer) {
      badge = document.createElement('div');
      badge.setAttribute('data-kct-ui', 'monaco-comment');
      badge.setAttribute('translate', 'no');
      layer.appendChild(badge);
      overlayMap.set(block.blockKey, badge);
    }

    badge.className = `kct-monaco-comment ${block.kind === 'line' ? 'kct-monaco-comment--line' : 'kct-monaco-comment--block'}`;
    badge.dataset.kctBlockKey = block.blockKey;

    const viewLines = ed.querySelector('.view-lines');
    const scRect = typeof scrollable.getBoundingClientRect === 'function' ? scrollable.getBoundingClientRect() : null;
    const vlRect = viewLines && typeof viewLines.getBoundingClientRect === 'function' ? viewLines.getBoundingClientRect() : null;
    const viewportW = scrollable.clientWidth || (scRect && scRect.width) || 480;
    const viewLinesW = (viewLines && viewLines.clientWidth) || (vlRect && vlRect.width) || 0;
    const left = Math.max(0, Math.floor(block.left || 0));
    const visibleAvailW = Math.max(120, Math.floor(viewportW - left - 14));
    const coverW = Math.max(visibleAvailW, Math.ceil(viewLinesW - left));
    const padRight = Math.max(6, coverW - visibleAvailW + 6);
    const spanStyle = getComputedStyle(block.sampleSpan || linesContent);

    badge.textContent = `${block.prefix || ''}${translatedText}${block.suffix || ''}`;
    badge.style.top = `${Math.round(block.top)}px`;
    badge.style.left = `${left}px`;
    badge.style.width = `${coverW}px`;
    badge.style.paddingRight = `${padRight}px`;
    badge.style.height = `${Math.ceil(block.height)}px`;
    badge.style.fontSize = spanStyle.fontSize || '12px';
    badge.style.lineHeight = `${Math.max(16, Math.round(block.lineHeight || 20))}px`;
    badge.style.fontStyle = spanStyle.fontStyle || 'normal';
    badge.style.color = spanStyle.color;
    badge.style.backgroundColor = resolveOpaqueBackground(linesContent || ed);
  }

  function syncCmOverlays(state, settingsOverride) {
    if (!state) return;
    ensureAdapterState(state);
    const settings = settingsOverride || state.settings;
    if (!settings || settings.translateCodeComments === false || settings.displayMode === 'original') return;

    const targetLangId = settings.targetLang || 'zh-TW';
    const activeSpans = new Set();
    const editors = document.querySelectorAll('.cm-editor');
    for (const ed of editors) {
      if (ed.closest('.jp-MarkdownCell') || !isElementVisible(ed)) continue;
      for (const { target, info } of findCmComments(ed, targetLangId)) {
        const cached = state.commentCacheByBody.get(info.body);
        if (!cached) continue;
        activeSpans.add(target);
        renderCmCommentOverlay(ed, target, `${info.leadWs}${info.hashes}${info.midWs}${cached}`, state);
      }
    }

    const layers = document.querySelectorAll('.kct-cm-layer');
    for (const layer of layers) {
      for (const badge of Array.from(layer.children)) {
        const linkedSpan = state.cmSpanByOverlay.get(badge);
        if (!linkedSpan || !linkedSpan.isConnected || !activeSpans.has(linkedSpan)) {
          badge.remove();
        }
      }
    }

    // Sync Monaco Editor comment overlays on scroll / resize / viewport changes
    const monacoEditors = document.querySelectorAll('.monaco-editor');
    for (const ed of monacoEditors) {
      if (!isElementVisible(ed)) continue;
      const blocks = extractMonacoCommentBlocks(ed, targetLangId);
      const activeKeys = new Set();
      for (const block of blocks) {
        const cached = state.commentCacheByBody.get(block.body);
        if (cached) {
          activeKeys.add(block.blockKey);
          renderMonacoCommentOverlay(ed, block, cached, state);
        }
      }
      const overlayMap = state.monacoOverlaysByEditor.get(ed);
      if (overlayMap) {
        for (const [k, badge] of overlayMap.entries()) {
          if (!activeKeys.has(k) || !badge.isConnected) {
            badge.remove();
            overlayMap.delete(k);
          }
        }
      }
    }
  }

  function collectCodeComments(force, settings, state) {
    if (!settings || (!settings.enabled && !force) || settings.translateCodeComments === false) return [];
    ensureAdapterState(state);

    const targetLangId = settings.targetLang || 'zh-TW';
    const items = [];
    const seen = new Set();

    // 1. Static <pre> code blocks (Pygments, Prism, Highlight.js, GitHub PrettyLights)
    const pres = document.querySelectorAll('pre');
    for (const pre of pres) {
      if (pre.closest('.cm-editor, .CodeMirror, .monaco-editor, [data-kct-ui]')) continue;
      if (!isElementVisible(pre)) continue;
      const commentSpans = pre.querySelectorAll(STATIC_COMMENT_SELECTOR);
      for (const span of commentSpans) {
        if (seen.has(span) || state.commentState.has(span)) continue;
        if (span.hasAttribute('data-kct-comment-trans')) continue;
        if (span.children.length > 0) continue;
        seen.add(span);

        const info = parseTranslatableComment(span.textContent, targetLangId, true);
        if (!info) continue;

        ensureCodeFontSizeVar(pre, span);
        const cachedTrans = state.commentCacheByBody.get(info.body);
        if (cachedTrans) {
          span.setAttribute('data-kct-comment-trans', `${info.leadWs}${info.hashes}${info.midWs}${cachedTrans}${info.suffix || ''}`);
          state.commentState.set(span, 'done');
          continue;
        }

        state.commentState.set(span, 'queued');
        items.push({
          kind: 'comment',
          el: span,
          key: hashText(`COMMENT::${info.body}`),
          text: `# ${info.body}`,
          commentInfo: info
        });
      }
    }

    // 2. Interactive JupyterLab v4 CodeMirror 6 code cells (non-intrusive overlay layer)
    const cmEditors = document.querySelectorAll('.cm-editor');
    for (const ed of cmEditors) {
      if (ed.closest('.jp-MarkdownCell')) continue;
      if (!isElementVisible(ed)) continue;
      for (const { target, info } of findCmComments(ed, targetLangId)) {
        if (seen.has(target)) continue;
        seen.add(target);
        const cachedTrans = state.commentCacheByBody.get(info.body);
        if (cachedTrans) {
          renderCmCommentOverlay(ed, target, `${info.leadWs}${info.hashes}${info.midWs}${cachedTrans}`, state);
          state.commentState.set(target, 'done');
          continue;
        }
        if (state.commentState.has(target)) continue;

        state.commentState.set(target, 'queued');
        items.push({
          kind: 'comment',
          cmEditor: ed,
          el: target,
          key: hashText(`COMMENT::${info.body}`),
          text: `# ${info.body}`,
          commentInfo: info
        });
      }
    }

    // 3. Interactive Monaco Editor (.monaco-editor) comments (block /* ... */ and single-line // / #)
    const monacoEditors = document.querySelectorAll('.monaco-editor');
    for (const ed of monacoEditors) {
      if (!isElementVisible(ed)) continue;
      const blocks = extractMonacoCommentBlocks(ed, targetLangId);
      const activeKeys = new Set(blocks.map((b) => b.blockKey));

      const overlayMap = state.monacoOverlaysByEditor.get(ed);
      if (overlayMap) {
        for (const [k, badge] of overlayMap.entries()) {
          if (!activeKeys.has(k) || !badge.isConnected) {
            badge.remove();
            overlayMap.delete(k);
          }
        }
      }

      let queuedSet = state.monacoQueuedKeys.get(ed);
      if (!queuedSet) {
        queuedSet = new Set();
        state.monacoQueuedKeys.set(ed, queuedSet);
      }
      for (const k of Array.from(queuedSet)) {
        if (!activeKeys.has(k)) queuedSet.delete(k);
      }

      for (const block of blocks) {
        const cachedTrans = state.commentCacheByBody.get(block.body);
        if (cachedTrans) {
          renderMonacoCommentOverlay(ed, block, cachedTrans, state);
          queuedSet.add(block.blockKey);
          continue;
        }
        if (queuedSet.has(block.blockKey)) continue;

        queuedSet.add(block.blockKey);
        items.push({
          kind: 'comment',
          monacoEditor: ed,
          monacoBlock: block,
          el: block.firstLine,
          key: hashText(`COMMENT::${block.body}`),
          text: `# ${block.body}`,
          commentInfo: {
            leadWs: '',
            hashes: '',
            midWs: '',
            body: block.body,
            isBlock: block.kind === 'block',
            prefix: block.prefix,
            suffix: block.suffix
          }
        });
      }
    }

    return items;
  }

  function renderCommentTranslation(job, settings, state) {
    ensureAdapterState(state);
    const { el, zh, commentInfo, cmEditor, monacoEditor, monacoBlock } = job;
    const cleaned = String(zh || '').replace(/^\s*(?:#+|\/\/+|\/\*+)\s*/, '').replace(/\s*\*\/\s*$/, '').trim();
    if (cleaned && commentInfo?.body) {
      state.commentCacheByBody.set(commentInfo.body, cleaned);
    }

    if (monacoEditor && monacoBlock) {
      if (!monacoEditor.isConnected) {
        return 'disconnected';
      }
      if (!cleaned) {
        const queuedSet = state.monacoQueuedKeys.get(monacoEditor);
        if (queuedSet) queuedSet.delete(monacoBlock.blockKey);
        return 'empty';
      }
      renderMonacoCommentOverlay(monacoEditor, monacoBlock, cleaned, state);
      return 'rendered';
    }

    if (!el || !el.isConnected) {
      return 'disconnected';
    }
    if (!cleaned) {
      state.commentState.delete(el);
      return 'empty';
    }

    const fullComment = `${commentInfo.leadWs}${commentInfo.hashes}${commentInfo.midWs}${cleaned}${commentInfo.suffix || ''}`;
    if (cmEditor && cmEditor.isConnected) {
      renderCmCommentOverlay(cmEditor, el, fullComment, state);
    } else {
      el.setAttribute('data-kct-comment-trans', fullComment);
    }
    state.commentState.set(el, 'done');
    return 'rendered';
  }

  function injectOutputTranslateButtons(settings, pageContext) {
    if (!settings || settings.showOutputTranslateBtn === false) return;
    if (typeof chrome === 'undefined' || !chrome?.runtime?.sendMessage) return;
    const targetLangId = settings.targetLang || 'zh-TW';
    const outputAreas = document.querySelectorAll(
      '.jp-OutputArea-output .jp-RenderedText, .output_subarea.output_text, .output_subarea.output_stream, .output_subarea.output_error'
    );
    for (const area of outputAreas) {
      if (area.dataset.kctOutputBound === '1') continue;
      if (area.closest('.dataframe, table.dataframe')) continue;
      const rawText = (area.innerText || area.textContent || '').trim();
      if (rawText.length < 6 || !shouldTranslateText(rawText, targetLangId)) continue;

      area.dataset.kctOutputBound = '1';
      area.classList.add('kct-output-host');

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'kct-output-btn';
      btn.setAttribute('data-kct-ui', 'output-btn');
      btn.setAttribute('translate', 'no');
      btn.textContent = '譯';
      btn.title = '翻譯此執行輸出（如 Hint 提示 / Check 驗證 / 錯誤訊息）';

      btn.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        const existing = area.querySelector('.kct-output-trans');
        if (existing) {
          existing.remove();
          btn.textContent = '譯';
          return;
        }
        const clone = area.cloneNode(true);
        for (const uiNode of clone.querySelectorAll('[data-kct-ui]')) {
          uiNode.remove();
        }
        const latestText = (clone.innerText || clone.textContent || '').trim();
        btn.textContent = '翻譯中...';
        btn.disabled = true;
        try {
          const res = await chrome.runtime.sendMessage({
            type: 'TRANSLATE_SINGLE',
            mode: 'output',
            text: latestText.slice(0, 3500),
            pageContext: pageContext || undefined
          });
          const box = document.createElement('div');
          box.className = 'kct-output-trans';
          box.setAttribute('data-kct-ui', 'output-trans');
          box.setAttribute('translate', 'no');
          box.textContent = res?.ok ? res.zh : (res?.error || '翻譯失敗');
          area.appendChild(box);
          btn.textContent = '收起譯文';
        } catch (_) {
          btn.textContent = '重試';
        } finally {
          btn.disabled = false;
        }
      });

      area.appendChild(btn);
    }
  }

  function clearNotebookOverlays(state) {
    ensureAdapterState(state);
    const commentedEls = document.querySelectorAll('[data-kct-comment-trans]');
    for (const cel of commentedEls) {
      cel.removeAttribute('data-kct-comment-trans');
    }
    const cmLayers = document.querySelectorAll('[data-kct-ui="cm-layer"], [data-kct-ui="monaco-layer"]');
    for (const layer of cmLayers) {
      layer.remove();
    }
    const outputUIs = document.querySelectorAll('[data-kct-ui="output-btn"], [data-kct-ui="output-trans"]');
    for (const ui of outputUIs) {
      ui.remove();
    }
    const outputHosts = document.querySelectorAll('.kct-output-host');
    for (const host of outputHosts) {
      host.classList.remove('kct-output-host');
      delete host.dataset.kctOutputBound;
    }
    // Reset WeakMaps completely so CodeMirror 6 / Monaco comments & queued spans can be re-translated
    state.commentState = new WeakMap();
    state.cmOverlayBySpan = new WeakMap();
    state.cmSpanByOverlay = new WeakMap();
    state.monacoOverlaysByEditor = new WeakMap();
    state.monacoQueuedKeys = new WeakMap();
    state.commentCacheByBody.clear();
  }

  const codeOverlayApi = {
    STATIC_COMMENT_SELECTOR,
    parseTranslatableComment,
    extractMonacoCommentBlocks,
    collectCodeComments,
    renderCommentTranslation,
    syncCmOverlays,
    injectOutputTranslateButtons,
    clearNotebookOverlays,
    clearCodeOverlays: clearNotebookOverlays
  };

  globalThis.KCTCodeOverlay = codeOverlayApi;
  globalThis.KCTNotebookAdapter = codeOverlayApi;
})();
