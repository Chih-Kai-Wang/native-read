import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// ---------------------------------------------------------
// Small DOM: real tree operations, a selector matcher and UA display values.
// Inline style="…" overrides the computed style; there is no layout.
// ---------------------------------------------------------
const VOID_TAGS = new Set(['INPUT', 'IMG', 'BR', 'SOURCE']);
const INLINE_TAGS = new Set(['A', 'B', 'CODE', 'EM', 'I', 'IMG', 'LABEL', 'SPAN', 'STRONG', 'BUTTON', 'INPUT', 'U', 'BR', 'PICTURE']);
const INHERITED = { direction: 'ltr', whiteSpace: 'normal', visibility: 'visible' };
const camel = (name) => name.replace(/-([a-z])/g, (_m, c) => c.toUpperCase());

class NodeBase {
  parentNode = null;
  childNodes = [];
  get parentElement() { return this.parentNode?.nodeType === 1 ? this.parentNode : null; }
  get firstChild() { return this.childNodes[0] || null; }
  get nextSibling() {
    const siblings = this.parentNode?.childNodes || [];
    return siblings[siblings.indexOf(this) + 1] || null;
  }
  get isConnected() {
    let cur = this;
    while (cur.parentNode) cur = cur.parentNode;
    return cur.tagName === 'HTML';
  }
  remove() {
    if (!this.parentNode) return;
    this.parentNode.childNodes.splice(this.parentNode.childNodes.indexOf(this), 1);
    this.parentNode = null;
  }
}

class TextNode extends NodeBase {
  nodeType = 3;
  constructor(value) { super(); this.nodeValue = value; }
  get textContent() { return this.nodeValue; }
  cloneNode() { return new TextNode(this.nodeValue); }
}

class ElementNode extends NodeBase {
  nodeType = 1;
  shadowRoot = null;
  attrs = new Map();
  constructor(tag) {
    super();
    this.tagName = tag.toUpperCase();
    const values = this.styleValues = new Map();
    this.style = {
      setProperty: (k, v) => values.set(k, v),
      removeProperty: (k) => values.delete(k)
    };
    const read = () => this.className.split(/\s+/).filter(Boolean);
    this.classList = {
      contains: (c) => read().includes(c),
      add: (...cs) => { this.className = [...new Set([...read(), ...cs])].join(' '); },
      remove: (...cs) => { this.className = read().filter((c) => !cs.includes(c)).join(' '); },
      toggle: (c, on) => { if (on) this.classList.add(c); else this.classList.remove(c); }
    };
  }
  get id() { return this.getAttribute('id') || ''; }
  get className() { return this.getAttribute('class') || ''; }
  set className(v) { this.setAttribute('class', v); }
  get children() { return this.childNodes.filter((n) => n.nodeType === 1); }
  get textContent() { return this.childNodes.map((n) => n.textContent).join(''); }
  set textContent(v) {
    for (const child of [...this.childNodes]) child.remove();
    this.append(String(v));
  }
  getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
  setAttribute(k, v) { this.attrs.set(k, String(v)); }
  hasAttribute(k) { return this.attrs.has(k); }
  removeAttribute(k) { this.attrs.delete(k); }
  insertBefore(node, ref) {
    if (node.tagName === '#FRAGMENT') {
      for (const child of [...node.childNodes]) this.insertBefore(child, ref);
      return node;
    }
    node.remove();
    if (ref && ref.parentNode !== this) throw new Error('NotFoundError');
    this.childNodes.splice(ref ? this.childNodes.indexOf(ref) : this.childNodes.length, 0, node);
    node.parentNode = this;
    return node;
  }
  removeChild(node) {
    if (node.parentNode !== this) throw new Error('NotFoundError');
    node.remove();
    return node;
  }
  replaceChild(node, old) {
    this.insertBefore(node, old);
    return this.removeChild(old);
  }
  appendChild(node) { return this.insertBefore(node, null); }
  append(...nodes) { for (const n of nodes) this.appendChild(typeof n === 'string' ? new TextNode(n) : n); }
  cloneNode(deep) {
    const copy = new ElementNode(this.tagName);
    for (const [k, v] of this.attrs) copy.attrs.set(k, v);
    if (deep) for (const child of this.childNodes) copy.appendChild(child.cloneNode(true));
    return copy;
  }
  contains(other) {
    for (let cur = other; cur; cur = cur.parentNode) if (cur === this) return true;
    return false;
  }
  matches(selector) { return matches(this, selector, this); }
  closest(selector) {
    for (let cur = this; cur; cur = cur.parentElement) if (cur.matches(selector)) return cur;
    return null;
  }
  querySelectorAll(selector) {
    const out = [];
    const walk = (node) => {
      for (const child of node.children) {
        if (matches(child, selector, this)) out.push(child);
        walk(child);
      }
    };
    walk(this);
    return out;
  }
  querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  getClientRects() {
    for (let cur = this; cur; cur = cur.parentElement) if (computedStyle(cur).display === 'none') return [];
    return [this.getBoundingClientRect()];
  }
  getBoundingClientRect() { return { top: 0, left: 0, bottom: 50, right: 600, width: 600, height: 50 }; }
}

function matchesCompound(el, compound, scope) {
  let rest = compound;
  while (rest) {
    let m;
    if (rest.startsWith(':scope')) {
      if (el !== scope) return false;
      rest = rest.slice(6);
    } else if ((m = rest.match(/^:not\(((?:\[[^\]]*\]|[^)])*)\)/))) {
      if (matches(el, m[1], scope)) return false;
      rest = rest.slice(m[0].length);
    } else if ((m = rest.match(/^\[([\w-]+)(?:(\*?=)"([^"]*)"( i)?)?\]/))) {
      const value = el.getAttribute(m[1]);
      if (value === null) return false;
      const [have, want] = m[4] ? [value.toLowerCase(), m[3].toLowerCase()] : [value, m[3]];
      if (m[2] === '=' && have !== want) return false;
      if (m[2] === '*=' && !have.includes(want)) return false;
      rest = rest.slice(m[0].length);
    } else if ((m = rest.match(/^([.#])([\w-]+)/))) {
      if (m[1] === '.' ? !el.classList.contains(m[2]) : el.id !== m[2]) return false;
      rest = rest.slice(m[0].length);
    } else if ((m = rest.match(/^(?:\*|[\w-]+)/))) {
      if (m[0] !== '*' && el.tagName !== m[0].toUpperCase()) return false;
      rest = rest.slice(m[0].length);
    } else {
      throw new Error(`unsupported selector: ${compound}`);
    }
  }
  return true;
}

function matches(el, selector, scope) {
  return selector.split(',').some((part) => {
    const tokens = part.trim().replace(/" i\]/g, '"\u0000i]').split(/\s+/).map((t) => t.replace('\u0000', ' '));
    const step = (node, idx) => {
      if (!node || !matchesCompound(node, tokens[idx], scope)) return false;
      if (idx === 0) return true;
      if (tokens[idx - 1] === '>') return step(node.parentElement, idx - 2);
      for (let cur = node.parentElement; cur; cur = cur.parentElement) if (step(cur, idx - 1)) return true;
      return false;
    };
    return step(el, tokens.length - 1);
  });
}

function computedStyle(el) {
  const own = {};
  for (const rule of (el.getAttribute('style') || '').split(';')) {
    const [k, v] = rule.split(':');
    if (v) own[camel(k.trim())] = v.trim();
  }
  const style = {
    display: { RT: 'ruby-text', RUBY: 'ruby', LI: 'list-item', TD: 'table-cell' }[el.tagName] || (INLINE_TAGS.has(el.tagName) ? 'inline' : 'block'),
    position: 'static', float: 'none', fontFamily: 'Arial', fontSize: el.tagName === 'RT' ? '8px' : '16px', lineHeight: '24px',
    fontWeight: '400', fontStyle: 'normal', color: 'rgb(0, 0, 0)', backgroundColor: 'rgba(0, 0, 0, 0)', textAlign: 'start',
    textTransform: 'none', textDecorationLine: 'none', verticalAlign: 'baseline', letterSpacing: 'normal', overflow: 'visible',
    clip: 'auto', clipPath: 'none', getPropertyValue: () => '', ...own
  };
  for (const [prop, initial] of Object.entries(INHERITED)) {
    for (let cur = el; cur && !style[prop]; cur = cur.parentElement) {
      const m = (cur.getAttribute('style') || '').match(new RegExp(`${prop.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())}:\\s*([\\w-]+)`));
      if (m) style[prop] = m[1];
    }
    style[prop] ||= initial;
  }
  return style;
}

function parseInto(root, html) {
  const stack = [root];
  for (const [, close, tag, attrs, text] of html.matchAll(/<(\/?)([\w-]+)((?:\s+[\w-]+(?:="[^"]*")?)*)\s*>|([^<]+)/g)) {
    const parent = stack[stack.length - 1];
    if (text !== undefined) parent.append(text);
    else if (close) stack.pop();
    else {
      const el = new ElementNode(tag);
      for (const [, k, v = ''] of attrs.matchAll(/([\w-]+)(?:="([^"]*)")?/g)) el.setAttribute(k, v);
      parent.appendChild(el);
      if (!VOID_TAGS.has(el.tagName)) stack.push(el);
    }
  }
}

function loadPage(html, { htmlAttrs = {}, bodyAttrs = {} } = {}) {
  const docEl = new ElementNode('html');
  const head = new ElementNode('head');
  const body = new ElementNode('body');
  docEl.append(head, body);
  for (const [k, v] of Object.entries(htmlAttrs)) docEl.setAttribute(k, v);
  for (const [k, v] of Object.entries(bodyAttrs)) body.setAttribute(k, v);
  parseInto(body, html);
  const document = {
    documentElement: docEl, head, body, title: 'Test',
    createElement: (tag) => new ElementNode(tag),
    createTextNode: (value) => new TextNode(value),
    createDocumentFragment: () => new ElementNode('#fragment'),
    createTreeWalker: (root) => {
      const list = root.querySelectorAll('*');
      return { nextNode: () => list.shift() || null };
    },
    querySelector: (s) => docEl.querySelector(s),
    querySelectorAll: (s) => docEl.querySelectorAll(s)
  };
  const context = {
    console, document, URL, TextDecoder, TextEncoder,
    location: new URL('https://example.com/article'),
    Node: { ELEMENT_NODE: 1, TEXT_NODE: 3, COMMENT_NODE: 8 },
    NodeFilter: { SHOW_ELEMENT: 1, SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2 },
    ShadowRoot: class {},
    getComputedStyle: computedStyle,
    setTimeout, clearTimeout,
    requestAnimationFrame: (fn) => setTimeout(fn, 0)
  };
  context.globalThis = context;
  context.window = context;
  context.top = context;
  for (const rel of ['shared/config.js', 'content/site-analyzer.js', 'content/renderer.js']) {
    vm.runInNewContext(fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8'), context, { filename: rel });
  }
  const { KCTSiteAnalyzer: SA, KCTRenderer: R } = context;
  const state = { elementState: new WeakMap(), totalTranslated: 0, totalDetected: 0 };
  const collect = ({ scope = 'course', target = 'zh-TW' } = {}) => [...SA.collectUniversalCandidateElements(SA.findContentRoots(scope), scope, state.elementState, target)]
    .map((el) => ({ el, ...SA.extractBlockContent(el, target) }))
    .filter((unit) => SA.shouldTranslateText(unit.text, target, SA.getSourceLang(unit.el)));
  return {
    context, document, body, SA, R, state, collect,
    texts: (opts) => collect(opts).map((unit) => unit.text),
    render: (unit, zh) => R.applyBlockTranslation({ ...unit, zh, typo: { archetype: 'sans' } }, { targetLang: 'zh-TW' }, state)
  };
}

const LONG = 'This is a reasonably long English sentence that should be translated for the reader.';

// ---------------------------------------------------------
// Content roots
// ---------------------------------------------------------
test('paragraphs placed directly in <body> are not lost to a small boxed note', () => {
  const page = loadPage(`<h1>Plain page title here</h1>${`<p>${LONG} ${LONG}</p>`.repeat(4)}<div class="note"><p>NOTE: ${LONG}</p></div>`);
  assert.equal(page.texts().length, 6);

  // The other way round: one legal line in <body> must not widen the article to the whole page.
  const article = loadPage(`<div class="menu"><div>Products and other links here</div></div><h1>Article headline here</h1><div class="story">${`<p>${LONG} ${LONG}</p>`.repeat(6)}</div><p>${LONG} ${LONG}</p>`);
  assert.deepEqual([...article.SA.findContentRoots('course')].map((r) => r.tagName + r.className), ['H1', 'DIVstory']);
});

test('short sections, the 7th section and short replies stay part of the content', () => {
  const sections = loadPage(Array.from({ length: 8 }, (_, i) => `<section><h2>Heading number ${i} title</h2><p>${LONG} ${i ? '' : LONG.repeat(9)}</p></section>`).join(''));
  assert.equal(sections.SA.findContentRoots('course').length, 8);

  const thread = loadPage(`<main><h1>Issue title text here</h1><div><div class="markdown-body"><p>${LONG.repeat(12)}</p></div></div><div><div class="markdown-body"><p>Short reply two, thanks.</p></div></div><div class="sidebar"><div class="markdown-body"><p>Sidebar text about labels.</p></div></div></main>`);
  const texts = thread.texts();
  assert.ok(texts.includes('Short reply two, thanks.'));
  assert.ok(!texts.includes('Sidebar text about labels.'));
});

test('translate="no" on <html>/<body> does not block an explicit translation, inner markers still do', () => {
  const html = `<main><p>${LONG}</p><p class="notranslate">Keep this product sentence exactly as it is.</p></main>`;
  for (const opts of [{ htmlAttrs: { translate: 'no' } }, { htmlAttrs: { class: 'notranslate' } }, { bodyAttrs: { class: 'notranslate' } }]) {
    assert.deepEqual(loadPage(html, opts).texts(), [LONG]);
    assert.deepEqual(loadPage(html, opts).texts({ scope: 'all' }), [LONG]);
  }
  assert.deepEqual(loadPage(html, { bodyAttrs: { contenteditable: 'true' } }).texts(), []);
});

test('callout <aside> in the article is translated, navigation asides are not', () => {
  const texts = loadPage(`<main><p>${LONG}</p>
    <aside class="note"><p>Caution: this deletes all of your data permanently.</p></aside>
    <aside class="related"><p>More articles that you may enjoy reading.</p></aside>
    <aside role="complementary"><p>Complementary text beside the article body.</p></aside>
    <aside><p><a href="/a">A list of links to other articles</a></p></aside>
    <footer><aside class="note"><p>Footer callout text about the company.</p></aside></footer></main>`).texts();
  assert.deepEqual(texts, [LONG, 'Caution: this deletes all of your data permanently.']);
});

test('panels hidden during the scan are reported once they become visible, and only then', () => {
  const page = loadPage(`<main><p>${LONG}</p><div class="pane" style="display:none"><p>Second panel text in English.</p></div></main>`);
  page.SA.resetHiddenSkipped();
  assert.deepEqual(page.texts(), [LONG]);
  assert.equal(page.SA.hasRevealedContent(), false);
  page.body.querySelector('.pane').setAttribute('style', '');
  assert.equal(page.SA.hasRevealedContent(), true);
});

// ---------------------------------------------------------
// Extraction
// ---------------------------------------------------------
test('text next to a control or block is translated in place and restored without a trace', () => {
  const page = loadPage(`<main><label><input type="checkbox"> I agree to the terms of service</label><p>Press <button>Save</button> to store your changes.</p><dl><dd>Definition text before a list<ul><li>First nested entry here</li></ul></dd></dl><div>已經是目標語言的說明文字內容<p>${LONG}</p></div></main>`);
  const label = page.body.querySelector('label');
  const checkbox = label.querySelector('input');
  const textNode = label.childNodes[1];
  const units = page.collect();
  assert.deepEqual(units.map((u) => u.text), [
    'I agree to the terms of service', 'Press', 'to store your changes.', 'Definition text before a list', 'First nested entry here', LONG
  ]);
  assert.equal(page.body.querySelectorAll('[data-kct-run]').length, 4, 'text already in the target language is never wrapped');
  assert.equal(page.render(units[0], '我同意服務條款'), 'rendered');
  assert.equal(label.querySelector('input'), checkbox, 'the live control itself stays in place');
  assert.equal(label.querySelector('.kct-trans-wrap').textContent, ' 我同意服務條款', 'keeps the gap to the checkbox');

  page.R.clearAllInjectedTranslations(page.state, null);
  assert.equal(page.body.querySelectorAll('[data-kct-run]').length, 0);
  assert.deepEqual(label.childNodes, [checkbox, textNode]);
});

test('list item text after a nested list is its own unit', () => {
  const page = loadPage('<main><ul><li>Intro sentence before the list:<ul><li>Nested item number one</li></ul>Trailing sentence after the list.</li></ul></main>');
  const units = page.collect();
  assert.deepEqual(units.map((u) => u.text), ['Intro sentence before the list:', 'Nested item number one', 'Trailing sentence after the list.']);
  units.forEach((unit, i) => assert.equal(page.render(unit, `譯${i}`), 'rendered'));
  assert.deepEqual(page.body.querySelectorAll('.kct-trans-wrap').map((el) => el.textContent), ['譯0', '譯1', '譯2']);
  assert.deepEqual(page.texts(), [], 'a rescan finds nothing new');
});

test('links are judged against the chosen target language', () => {
  const html = '<main><p>這篇文章介紹了如何使用<a href="/a">機器學習模型的完整教學</a>來預測房價。</p></main>';
  assert.match(loadPage(html).SA.extractBlockContent(loadPage(html).body.querySelector('p')).text, /\[\[L0\]\]/);
  assert.deepEqual(loadPage(html).texts({ target: 'es' }), ['這篇文章介紹了如何使用[[A0]]機器學習模型的完整教學[[/A0]]來預測房價。']);
});

test('source line breaks collapse to spaces, <br> and preformatted text keep theirs', () => {
  const texts = loadPage('<main><p>First source line\n     second source line.<br>\n  After a real break.</p><p style="white-space: pre-line">Poem line number one\nPoem line number two</p></main>').texts();
  assert.deepEqual(texts, ['First source line second source line.\nAfter a real break.', 'Poem line number one\nPoem line number two']);
});

test('ruby readings are left out, and kanji-only Japanese is still translated', () => {
  const html = '<main><h2><ruby>東京<rp>(</rp><rt>とうきょう</rt><rp>)</rp></ruby>都知事選挙投票率</h2><p>今日はとても良い天気です。</p></main>';
  assert.deepEqual(loadPage(html, { htmlAttrs: { lang: 'ja' } }).texts(), ['東京都知事選挙投票率', '今日はとても良い天気です。']);
  assert.deepEqual(loadPage(html, { htmlAttrs: { lang: 'zh-TW' } }).texts(), ['今日はとても良い天気です。']);
});

test('Simplified and Traditional Chinese are different targets', () => {
  const { shouldTranslateText } = loadPage('').SA;
  const simplified = '这个软件的默认设置在网络连接中断时会自动保存用户的数据。';
  const traditional = '這個軟體的預設設定在網路連線中斷時會自動儲存使用者的資料。';
  assert.equal(shouldTranslateText(simplified, 'zh-TW'), true);
  assert.equal(shouldTranslateText(simplified, 'zh-CN'), false);
  assert.equal(shouldTranslateText(traditional, 'zh-CN'), true);
  assert.equal(shouldTranslateText(traditional, 'zh-TW'), false);
  // Characters shared by both scripts, and a single odd one, are no evidence.
  assert.equal(shouldTranslateText('皇后在台北只要一杯茶几里面', 'zh-TW'), false);
  // Our own documentation must never be sent again for the language it is written in.
  for (const [file, target] of [['README.zh-TW.md', 'zh-TW'], ['README.zh-CN.md', 'zh-CN']]) {
    for (const line of fs.readFileSync(path.join(REPO_ROOT, file), 'utf8').split('\n')) {
      const han = (line.match(/\p{Script=Han}/gu) || []).length;
      const letters = (line.match(/\p{L}/gu) || []).length;
      const latinWords = (line.match(/[a-zA-Z]{2,}/g) || []).length;
      if (han < 2 || han / letters < 0.55 || latinWords >= 6 || /[\u3040-\u30ff]/.test(line)) continue;
      assert.equal(shouldTranslateText(line, target), false, line);
    }
  }
});

// ---------------------------------------------------------
// Rendering
// ---------------------------------------------------------
test('a translation is never placed over text the page has changed', () => {
  const page = loadPage(`<main><p>${LONG}</p></main>`);
  const [unit] = page.collect();
  unit.el.textContent = 'The order was cancelled, please read the new text.';
  const changed = [];
  page.state.onSourceChanged = (el) => changed.push(el);
  page.state.elementState.set(unit.el, 'queued');
  assert.equal(page.render(unit, '舊譯文'), 'stale');
  assert.deepEqual(changed, [unit.el]);
  assert.equal(page.state.elementState.has(unit.el), false);
  assert.equal(unit.el.textContent, 'The order was cancelled, please read the new text.');

  // Callers without the extracted text (corpus runner) keep working.
  const { text, ...legacy } = unit;
  assert.equal(page.render(legacy, '譯文'), 'rendered');
});

test('changes made to a rendered block are detected; our own nodes are not a change', () => {
  const page = loadPage('<main><h1>Article One about the river</h1><p>Second block of English text here.</p></main>');
  const [title, para] = page.collect();
  const textNode = title.el.childNodes[0];
  page.render(title, '第一篇');
  page.render(para, '第二段');
  assert.equal(page.R.isTranslationOutdated(title.el), false);

  textNode.nodeValue = 'Article Two about the mountain';
  assert.equal(page.R.isTranslationOutdated(title.el), true);
  page.R.restoreBlock(title.el);
  assert.deepEqual(title.el.childNodes, [textNode]);
  assert.equal(title.el.hasAttribute('data-kct-has-trans'), false);

  para.el.textContent = 'The framework replaced everything.';
  assert.equal(page.R.isTranslationOutdated(para.el), true);
});

test('framework compat: DOM calls with the original parent reach the wrapped nodes', () => {
  const page = loadPage('<main><h1><span>Article One</span> about the river</h1><label><input type="checkbox"> I agree to the terms</label></main>');
  const units = page.collect();
  const h1 = page.body.querySelector('h1');
  const span = h1.querySelector('span');
  const label = page.body.querySelector('label');
  const labelText = units[1].el.childNodes[0];
  units.forEach((unit) => page.render(unit, '譯文'.concat(unit.text.includes('[[') ? unit.text : '')));
  assert.throws(() => h1.removeChild(span), /NotFoundError/);

  // The file installs only the shim when it is loaded alone into the page's MAIN world.
  const pageWorld = { Node: { prototype: ElementNode.prototype }, Symbol, Reflect, Object };
  pageWorld.globalThis = pageWorld;
  const natives = ['removeChild', 'insertBefore', 'replaceChild'].map((k) => [k, ElementNode.prototype[k]]);
  try {
    const code = fs.readFileSync(path.join(REPO_ROOT, 'content/renderer.js'), 'utf8');
    vm.runInNewContext(code, pageWorld);
    const once = ElementNode.prototype.removeChild;
    vm.runInNewContext(code, pageWorld);
    assert.equal(ElementNode.prototype.removeChild, once, 'loading it again does not stack');
    assert.equal(pageWorld.KCTRenderer, undefined);

    const extra = new ElementNode('b');
    h1.insertBefore(extra, span);
    assert.equal(extra.parentNode, h1.querySelector('.kct-orig-wrap'));
    const next = new ElementNode('u');
    h1.replaceChild(next, span);
    h1.removeChild(next);
    label.removeChild(labelText);
    assert.equal(labelText.parentNode, null);
    assert.throws(() => page.body.removeChild(extra), /NotFoundError/, 'unrelated parents keep the native error');
  } finally {
    for (const [k, fn] of natives) ElementNode.prototype[k] = fn;
    delete ElementNode.prototype[Symbol.for('nativeread.framework-compat')];
  }
});

test('translations written against the page direction are marked, and unmarked on restore', () => {
  const page = loadPage('<main style="direction: rtl"><p>هذه جملة عربية طويلة بما يكفي للترجمة.</p></main>');
  const [unit] = page.collect();
  page.render(unit, '這是 NativeRead 的翻譯句子。');
  assert.equal(unit.el.getAttribute('data-kct-bidi'), 'ltr');
  assert.equal(unit.el.getAttribute('data-kct-bidi-align'), 'right');
  page.R.restoreBlock(unit.el);
  assert.equal(unit.el.hasAttribute('data-kct-bidi'), false);
  assert.equal(unit.el.hasAttribute('data-kct-bidi-align'), false);
  page.render(unit, 'زبان دیگر با حروف عربی نوشته شده است.');
  assert.equal(unit.el.hasAttribute('data-kct-bidi'), false, 'same direction needs nothing');
});

test('image overlay keeps <img> inside its <picture> and puts the picture back', () => {
  const page = loadPage('<main><div><picture><source srcset="a.webp"><img src="b.png"></picture></div></main>');
  const holder = page.body.querySelector('div');
  const picture = holder.querySelector('picture');
  const img = picture.querySelector('img');
  page.R.renderImageVisionOverlay(img, [{ xmin: 0, ymin: 0, xmax: 500, ymax: 200, text: '譯文' }]);
  assert.equal(img.parentNode, picture);
  assert.ok(picture.parentNode.classList.contains('kct-img-overlay-host'));
  page.R.clearImageVisionOverlay(img);
  assert.deepEqual(holder.childNodes, [picture]);
  assert.equal(img.hasAttribute('data-kct-img-translated'), false);
  // "Show original" depends on this rule once the <img> is no longer a direct child of the host.
  assert.match(fs.readFileSync(path.join(REPO_ROOT, 'content/content.css'), 'utf8'), /:has\(> picture > img\[data-kct-img-mode="original"\]\) > \.kct-img-overlay-layer/);
});
