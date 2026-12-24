import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

function createCodeOverlaySandbox() {
  class MockElement {
    constructor(tagName = 'div') {
      this.tagName = tagName.toUpperCase();
      this.nodeType = 1;
      this.childNodes = [];
      this.parentNode = null;
      this.parentElement = null;
      this.attributes = new Map();
      this.dataset = {};
      this.style = {
        display: '',
        visibility: '',
        position: '',
        top: '',
        left: '',
        height: '',
        width: '',
        fontSize: '12px',
        fontStyle: 'normal',
        color: 'rgb(189, 196, 204)',
        backgroundColor: '',
        setProperty(k, v) { this[k] = v; },
        removeProperty(k) { delete this[k]; },
        getPropertyValue() { return ''; }
      };
      this.clientWidth = 505;
      this.clientHeight = 327;
      this.isConnected = true;
      this._text = '';
      this._classSet = new Set();
      this._rect = { top: 0, left: 0, width: 505, height: 20, right: 505, bottom: 20 };
      const self = this;
      this.classList = {
        add(...cls) { cls.forEach((c) => self._classSet.add(c)); },
        remove(...cls) { cls.forEach((c) => self._classSet.delete(c)); },
        contains(c) { return self._classSet.has(c); }
      };
    }
    get children() { return this.childNodes.filter((n) => n.nodeType === 1); }
    setAttribute(k, v) {
      this.attributes.set(k, String(v));
      if (k === 'class') this.className = v;
    }
    getAttribute(k) {
      if (k === 'class') return this.className;
      return this.attributes.has(k) ? this.attributes.get(k) : null;
    }
    hasAttribute(k) {
      if (k === 'class') return this._classSet.size > 0;
      return this.attributes.has(k);
    }
    removeAttribute(k) { this.attributes.delete(k); }
    appendChild(child) {
      if (child) {
        child.parentNode = this;
        if (child.nodeType === 1 || this.nodeType === 1) {
          child.parentElement = this;
        }
        this.childNodes.push(child);
      }
      return child;
    }
    append(...nodes) {
      for (const n of nodes) {
        if (typeof n === 'string') {
          this.appendChild({ nodeType: 3, textContent: n, nodeValue: n, parentNode: this, parentElement: this });
        } else {
          this.appendChild(n);
        }
      }
    }
    remove() {
      this.isConnected = false;
      if (this.parentNode) {
        const idx = this.parentNode.childNodes.indexOf(this);
        if (idx !== -1) this.parentNode.childNodes.splice(idx, 1);
      }
    }
    closest(sel) {
      let cur = this;
      while (cur) {
        if (cur.nodeType === 1 && matchesSimple(cur, sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    contains(node) {
      for (let cur = node; cur; cur = cur.parentNode) if (cur === this) return true;
      return false;
    }
    matches(sel) { return matchesSimple(this, sel); }
    querySelector(sel) { return findAll(this, sel)[0] || null; }
    querySelectorAll(sel) { return findAll(this, sel); }
    getBoundingClientRect() { return { ...this._rect }; }
    get textContent() {
      if (this.childNodes.length === 0) return this._text;
      return this.childNodes.map((c) => c.textContent ?? c._text ?? '').join('');
    }
    set textContent(v) {
      this.childNodes.length = 0;
      const str = String(v ?? '');
      this._text = str;
      if (str) {
        this.childNodes.push({ nodeType: 3, textContent: str, nodeValue: str, parentNode: this, parentElement: this });
      }
    }
    get className() { return Array.from(this._classSet).join(' '); }
    set className(v) {
      this._classSet = new Set(String(v || '').split(/\s+/).filter(Boolean));
    }
  }

  function matchesCompound(el, compound) {
    let rest = compound.trim();
    if (!rest) return false;
    while (rest.length > 0) {
      const attrMatch = rest.match(/^\[([^=\]]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\]]*)))?\]/);
      if (attrMatch) {
        const attr = attrMatch[1].trim();
        const expected = attrMatch[2] ?? attrMatch[3] ?? attrMatch[4];
        if (expected === undefined) {
          if (!el.hasAttribute(attr)) return false;
        } else if (el.getAttribute(attr) !== expected) {
          return false;
        }
        rest = rest.slice(attrMatch[0].length);
        continue;
      }
      const clsMatch = rest.match(/^\.([A-Za-z0-9_-]+)/);
      if (clsMatch) {
        if (!el.classList.contains(clsMatch[1])) return false;
        rest = rest.slice(clsMatch[0].length);
        continue;
      }
      const tagMatch = rest.match(/^([A-Za-z0-9*_-]+)/);
      if (tagMatch) {
        if (tagMatch[1] !== '*' && el.tagName !== tagMatch[1].toUpperCase()) return false;
        rest = rest.slice(tagMatch[0].length);
        continue;
      }
      return false;
    }
    return true;
  }

  function matchesSimple(el, sel, scopeRoot = null) {
    if (!el || el.nodeType !== 1 || typeof sel !== 'string') return false;
    return sel.split(',').some((rawPart) => {
      const cleaned = rawPart.trim();
      if (cleaned.startsWith(':scope >')) {
        if (!scopeRoot || el.parentElement !== scopeRoot) return false;
        const inner = cleaned.slice(':scope >'.length).trim();
        return matchesCompound(el, inner);
      }
      const directParts = cleaned.split(/\s*>\s*/);
      if (directParts.length === 2 && !/\s/.test(directParts[0]) && !/\s/.test(directParts[1])) {
        return matchesCompound(el, directParts[1]) && el.parentElement && matchesCompound(el.parentElement, directParts[0]);
      }
      const parts = cleaned.split(/\s+/).filter(Boolean);
      if (parts.length === 0) return false;
      if (!matchesCompound(el, parts[parts.length - 1])) return false;
      let ancestor = el.parentElement;
      for (let i = parts.length - 2; i >= 0; i--) {
        while (ancestor && !matchesCompound(ancestor, parts[i])) {
          ancestor = ancestor.parentElement;
        }
        if (!ancestor) return false;
        ancestor = ancestor.parentElement;
      }
      return true;
    });
  }

  function findAll(root, sel, out = []) {
    const walk = (cur) => {
      for (const c of cur.children || []) {
        if (c.nodeType === 1) {
          if (matchesSimple(c, sel, root)) out.push(c);
          walk(c);
        }
      }
    };
    walk(root);
    return out;
  }

  const head = new MockElement('head');
  const body = new MockElement('body');
  const docEl = new MockElement('html');
  docEl.append(head, body);

  const documentObj = {
    documentElement: docEl,
    head,
    body,
    createElement: (tag) => new MockElement(tag),
    querySelector: (s) => findAll(docEl, s)[0] || null,
    querySelectorAll: (s) => findAll(docEl, s),
    createTreeWalker(root, whatToShow = 0xffffffff) {
      const nodes = [];
      const walk = (n) => {
        for (const c of n.childNodes || []) {
          if (((whatToShow & 4) && c.nodeType === 3) || ((whatToShow & 1) && c.nodeType === 1)) {
            nodes.push(c);
          }
          if (c.childNodes) walk(c);
        }
      };
      if (root) walk(root);
      let idx = 0;
      return { nextNode: () => (idx < nodes.length ? nodes[idx++] : null) };
    }
  };

  function el(tag, attrs = {}, children = []) {
    const node = new MockElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'text') node.textContent = v;
      else if (k === 'style') Object.assign(node.style, v);
      else node.setAttribute(k, v);
    }
    for (const child of children) {
      if (typeof child === 'string') node.append(child);
      else if (child) node.appendChild(child);
    }
    return node;
  }

  const sandbox = {
    console,
    Math,
    Set,
    Map,
    WeakMap,
    Array,
    Object,
    String,
    Number,
    RegExp,
    URL,
    Node: { ELEMENT_NODE: 1, TEXT_NODE: 3 },
    NodeFilter: { SHOW_ELEMENT: 1, SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2 },
    document: documentObj,
    getComputedStyle: (target) => ({
      display: target?.style?.display || 'block',
      visibility: target?.style?.visibility || 'visible',
      position: target?.style?.position || 'static',
      fontSize: target?.style?.fontSize || '12px',
      fontStyle: target?.style?.fontStyle || 'normal',
      color: target?.style?.color || 'rgb(189, 196, 204)',
      backgroundColor: target?.style?.backgroundColor || 'transparent',
      getPropertyValue(p) { return this[p] || ''; }
    })
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  documentObj.defaultView = sandbox;

  const configSrc = fs.readFileSync(path.join(REPO_ROOT, 'shared/config.js'), 'utf8');
  const analyzerSrc = fs.readFileSync(path.join(REPO_ROOT, 'content/site-analyzer.js'), 'utf8');
  const overlaySrc = fs.readFileSync(path.join(REPO_ROOT, 'content/code-overlay.js'), 'utf8');

  vm.runInNewContext(configSrc, sandbox);
  vm.runInNewContext(analyzerSrc, sandbox);
  vm.runInNewContext(overlaySrc, sandbox);

  return { sandbox, body, el, documentObj, CodeOverlay: sandbox.KCTCodeOverlay };
}

test('extractMonacoCommentBlocks & renderCommentTranslation handle WorldQuant BRAIN /* ... */ comments', () => {
  const { body, el, documentObj, CodeOverlay } = createCodeOverlaySandbox();

  const viewLine = (topPx, text, cls = 'mtk10') =>
    el('div', { class: 'view-line', style: { top: `${topPx}px`, height: '20px', position: 'absolute' } }, [
      el('span', {}, [el('span', { class: cls, text: text.replace(/ /g, '\u00a0') })])
    ]);

  const monaco = el('div', { class: 'monaco-editor vs-dark focused', style: { backgroundColor: 'rgb(0, 0, 0)', position: 'relative' } }, [
    el('div', { class: 'monaco-scrollable-element editor-scrollable', style: { position: 'absolute' } }, [
      el('div', { class: 'lines-content monaco-editor-background', style: { position: 'absolute', backgroundColor: 'rgb(0, 0, 0)' } }, [
        el('div', { class: 'view-lines', style: { position: 'absolute' } }, [
          viewLine(0, '/*'),
          viewLine(20, 'HYPOTHESIS: If the stock price of a company has increased over the last '),
          viewLine(40, '2 days, it may decrease in the future (time series delta of closing '),
          viewLine(60, 'price today and closing price 2 days ago).'),
          viewLine(80, '', ''),
          viewLine(100, 'IMPLEMENTATION: If company A\'s stock price had increased twice as much '),
          viewLine(120, 'as the stock price of another company B, the prices of both stocks may '),
          viewLine(140, 'decrease in the future. In this reversion example, stock A may not '),
          viewLine(160, 'fall double stock B, though it may fall more than stock B (rank '),
          viewLine(180, 'operator).'),
          viewLine(200, '', ''),
          viewLine(220, 'HINT: Can different neutralizations and decay settings improve this '),
          viewLine(240, 'signal? Under what neutralization would a reversion idea work best?'),
          viewLine(260, '*/'),
          viewLine(280, '', ''),
          viewLine(300, 'rank(-ts_delta(close,2))', 'mtk31')
        ])
      ])
    ])
  ]);

  body.append(monaco);

  const settings = { enabled: true, targetLang: 'zh-CN', translateCodeComments: true, displayMode: 'bilingual' };
  const state = {};
  const jobs = CodeOverlay.collectCodeComments(false, settings, state);

  assert.equal(jobs.length, 3, 'Should extract 3 logical paragraphs inside /* ... */');
  assert.ok(jobs[0].commentInfo.body.startsWith('HYPOTHESIS: If the stock price'));
  assert.ok(jobs[1].commentInfo.body.startsWith('IMPLEMENTATION: If company A'));
  assert.ok(jobs[2].commentInfo.body.startsWith('HINT: Can different neutralizations'));
  assert.equal(jobs[0].monacoBlock.top, 20);
  assert.equal(jobs[0].monacoBlock.height, 60);
  assert.equal(jobs[1].monacoBlock.top, 100);
  assert.equal(jobs[1].monacoBlock.height, 100);
  assert.equal(jobs[2].monacoBlock.top, 220);
  assert.equal(jobs[2].monacoBlock.height, 40);

  // Render translated Chinese comments
  const fakeZh = [
    '# 假设：如果一家公司在过去 2 天内股价上涨，未来可能会下跌。',
    '# 实现：即使 A 公司涨幅是 B 公司的两倍，均值回归中可使用 rank 算子。',
    '# 提示：不同的中性化和衰减设置能否改善该信号？'
  ];
  jobs.forEach((job, idx) => {
    const res = CodeOverlay.renderCommentTranslation({ ...job, zh: fakeZh[idx] }, settings, state);
    assert.equal(res, 'rendered');
  });

  const badges = monaco.querySelectorAll('[data-kct-ui="monaco-comment"]');
  assert.equal(badges.length, 3);
  assert.equal(badges[0].style.top, '20px');
  assert.equal(badges[0].style.height, '60px');
  assert.equal(badges[0].style.backgroundColor, 'rgb(0, 0, 0)');
  assert.equal(badges[0].style.width, '505px'); // covers full .view-lines width while paddingRight wraps text inside viewport
  assert.equal(badges[0].style.paddingRight, '20px');
  assert.ok(badges[0].textContent.startsWith('假设：'), 'Should strip leading # from block comment');

  // clearCodeOverlays removes monaco layer & resets queue so re-collection works cleanly
  CodeOverlay.clearCodeOverlays(state);
  assert.equal(documentObj.querySelectorAll('[data-kct-ui="monaco-layer"]').length, 0);
  const reJobs = CodeOverlay.collectCodeComments(false, settings, state);
  assert.equal(reJobs.length, 3);
});

test('Monaco handles // single-line comments while ignoring URLs in strings, and static <pre> handles /* ... */', () => {
  const { body, el, CodeOverlay } = createCodeOverlaySandbox();

  const viewLine = (topPx, spans) =>
    el('div', { class: 'view-line', style: { top: `${topPx}px`, height: '20px', position: 'absolute' } }, [
      el('span', {}, spans.map(([cls, text]) => el('span', { class: cls, text })))
    ]);

  const monaco = el('div', { class: 'monaco-editor vs-dark', style: { backgroundColor: 'rgb(30, 30, 30)' } }, [
    el('div', { class: 'monaco-scrollable-element' }, [
      el('div', { class: 'lines-content' }, [
        el('div', { class: 'view-lines' }, [
          viewLine(0, [['mtk5', 'const url = "https://example.com/docs";']]),
          viewLine(20, [['mtk10', '// Calculate rolling momentum factor']]),
          viewLine(40, [['mtk10', '# Normalize cross-sectional weights']])
        ])
      ])
    ])
  ]);
  body.append(monaco);

  const jobs = CodeOverlay.collectCodeComments(
    true,
    { enabled: true, targetLang: 'zh-TW', translateCodeComments: true },
    {}
  );
  assert.equal(jobs.length, 2);
  assert.equal(jobs[0].commentInfo.body, 'Calculate rolling momentum factor');
  assert.equal(jobs[0].monacoBlock.prefix, '// ');
  assert.equal(jobs[1].commentInfo.body, 'Normalize cross-sectional weights');
  assert.equal(jobs[1].monacoBlock.prefix, '# ');

  const preParsed = CodeOverlay.parseTranslatableComment('/* Compute risk parity weights */', 'zh-TW', true);
  assert.equal(preParsed.body, 'Compute risk parity weights');
  assert.equal(preParsed.hashes, '/*');
  assert.equal(preParsed.suffix, ' */');
});

// Lines are strings (one span) or arrays of [class, text] spans.
function collectFromMonaco(lines, modeId) {
  const { body, el, CodeOverlay } = createCodeOverlaySandbox();
  const viewLines = lines.map((line, i) => (
    el('div', { class: 'view-line', style: { top: `${i * 20}px`, height: '20px' } }, [
      el('span', {}, (Array.isArray(line) ? line : [['mtk1', line]]).map(([cls, text]) => el('span', { class: cls, text: text.replace(/ /g, '\u00a0') })))
    ])
  ));
  const editor = el('div', { class: 'monaco-editor' }, [el('div', { class: 'lines-content' }, [el('div', { class: 'view-lines' }, viewLines)])]);
  body.append(el('div', modeId ? { 'data-mode-id': modeId } : {}, [editor]));
  return Array.from(CodeOverlay.collectCodeComments(true, { enabled: true, targetLang: 'zh-TW' }, {}), (job) => job.commentInfo.body);
}

function collectFromCodeMirror(lines, language) {
  const { body, el, CodeOverlay } = createCodeOverlaySandbox();
  body.append(el('div', { class: 'cm-editor' }, [
    el('div', { class: 'cm-content', ...(language ? { 'data-language': language } : {}) }, lines.map((spans) => (
      el('div', { class: 'cm-line' }, spans.map((text) => el('span', { text })))
    )))
  ]));
  return Array.from(CodeOverlay.collectCodeComments(true, { enabled: true, targetLang: 'zh-TW' }, {}), (job) => job.commentInfo.body);
}

test('code that merely looks like a comment is never collected, with or without a known language', () => {
  const code = {
    cpp: ['#include <stdio.h>', '#define MAX_BUFFER_SIZE 100'],
    css: ['#header { margin: 0 auto; }', 'a { color: #ffffff; }', '#main-content .article-title {'],
    typescript: ['class Counter { #count = 0;', '  increase() { this.#count += step size; }'],
    python: ['pages = total // size + extra items'],
    yaml: ['homepage: https://example.com/docs/start page'],
    shell: ['rm -rf build/*', 'npm install', 'cp config.json build', 'echo Done building project']
  };
  for (const [modeId, lines] of Object.entries(code)) {
    assert.deepEqual(collectFromMonaco(lines, modeId), [], modeId);
    assert.deepEqual(collectFromMonaco(lines), [], `${modeId}, language unknown`);
  }
  assert.deepEqual(collectFromMonaco(['ls -la /*', 'npm install now', 'echo Done building project']), [], 'glob after a space');

  assert.deepEqual(collectFromCodeMirror([['#header section'], ['color: ', '#ffffff']], 'css'), []);
  assert.deepEqual(collectFromCodeMirror([['#ffffff'], ['#header-section']]), []);
  assert.deepEqual(collectFromCodeMirror([['"""'], ['# Parameters of the function'], ['"""'], ['# Load the training data']], 'python'), ['Load the training data']);
});

test('real comments are still collected in every language', () => {
  assert.deepEqual(collectFromMonaco(['mid = left + (right - left) // 2  # avoid integer overflow here'], 'python'), ['avoid integer overflow here']);
  assert.deepEqual(collectFromMonaco(['mid = left + (right - left) // 2  # avoid integer overflow here']), ['avoid integer overflow here']);
  assert.deepEqual(collectFromMonaco(['repo: https://example.com # main project repository'], 'yaml'), ['main project repository']);
  assert.deepEqual(collectFromMonaco(['let total = 0; //running total of orders'], 'typescript'), ['running total of orders']);
  assert.deepEqual(collectFromMonaco([[['mtk1', 'let total = 0; '], ['mtk7', '// running total of orders']]]), ['running total of orders']);
  assert.deepEqual(collectFromMonaco(['a { /* brand colour of the site */ color: red }'], 'css'), ['brand colour of the site']);
  // Block comment that ends below the visible lines: accepted when the editor colours it as one token.
  assert.deepEqual(
    collectFromMonaco([[['mtk7', '/* Explain the momentum factor']], [['mtk7', 'and how it is computed']]]),
    ['Explain the momentum factor and how it is computed']
  );
  assert.deepEqual(collectFromCodeMirror([['# 訓練前先 load the training data set now please']]), ['訓練前先 load the training data set now please']);
  assert.deepEqual(collectFromCodeMirror([['#Load the training data']], 'python'), ['Load the training data']);
});
