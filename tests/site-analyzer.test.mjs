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
const INLINE_TAGS = new Set(['A', 'B', 'CODE', 'EM', 'I', 'IMG', 'LABEL', 'SPAN', 'STRONG', 'BUTTON', 'INPUT', 'U', 'BR', 'PICTURE', 'TIME']);
const INHERITED = { direction: 'ltr', whiteSpace: 'normal', visibility: 'visible' };
const camel = (name) => name.replace(/-([a-z])/g, (_m, c) => c.toUpperCase());

// <html> -> its mutation observers; records are delivered in a microtask like in a browser.
const observersByRoot = new Map();
function recordMutation(record) {
  let root = record.target;
  while (root.parentNode) root = root.parentNode;
  for (const observer of observersByRoot.get(root) || []) observer.enqueue(record);
}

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
    const parent = this.parentNode;
    if (!parent) return;
    parent.childNodes.splice(parent.childNodes.indexOf(this), 1);
    this.parentNode = null;
    recordMutation({ type: 'childList', target: parent, addedNodes: [], removedNodes: [this] });
  }
}

class TextNode extends NodeBase {
  nodeType = 3;
  #value;
  constructor(value) { super(); this.#value = value; }
  get nodeValue() { return this.#value; }
  set nodeValue(value) {
    this.#value = value;
    recordMutation({ type: 'characterData', target: this });
  }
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
    recordMutation({ type: 'childList', target: this, addedNodes: [node], removedNodes: [] });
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
  attachShadow() { return new ElementNode('#shadow'); }
  addEventListener() {}
  replaceChildren(...nodes) {
    for (const child of [...this.childNodes]) child.remove();
    this.append(...nodes);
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

let siteCss = []; // [selector, declarations]; inline style="…" wins

function computedStyle(el) {
  const own = {};
  const declarations = [...siteCss.filter(([selector]) => el.matches(selector)).map(([, css]) => css), el.getAttribute('style') || ''];
  for (const rule of declarations.join(';').split(';')) {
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

function loadPage(html, {
  htmlAttrs = {},
  bodyAttrs = {},
  globals = {},
  files = ['shared/config.js', 'content/site-analyzer.js', 'content/renderer.js']
} = {}) {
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
    readyState: 'complete', hidden: false,
    addEventListener() {}, removeEventListener() {},
    createElementNS: (_ns, tag) => new ElementNode(tag),
    getElementById: (id) => docEl.querySelector(`#${id}`),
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
  Object.assign(context, globals);
  for (const rel of files) {
    vm.runInNewContext(fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8'), context, { filename: rel });
  }
  if (!context.KCTSiteAnalyzer) return { context, document, body };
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

  // The other way round: one line in <body> is content of its own and must not pull in the whole page.
  const article = loadPage(`<div class="menu"><div>Products and other links here</div></div><h1>Article headline here</h1><div class="story">${`<p>${LONG} ${LONG}</p>`.repeat(6)}</div><p>${LONG} ${LONG}</p>`);
  assert.deepEqual([...article.SA.findContentRoots('course')].map((r) => r.tagName + r.className), ['H1', 'DIVstory', 'P']);
});

test('sentences outside the main article are translated, page chrome is not', () => {
  const article = `<h1>Main story headline here</h1><main><article>${`<p>${LONG} ${LONG}</p>`.repeat(6)}</article></main>`;
  const page = loadPage(`${article}
    <div class="abstract"><p>An abstract that sits beside the article body.</p></div>
    <ul class="cards"><li><h3><a href="/b"><span>Another headline from the list of news</span></a></h3></li><li>Sports</li></ul>
    <div class="site-nav"><div>Products and other links for our visitors</div></div>
    <div class="sidebar"><p>Sidebar text about labels and other things.</p></div>
    <nav><p>Navigation text that nobody wants translated.</p></nav>
    <footer><p>Copyright text of the company that runs this.</p></footer>`);
  const texts = page.texts();
  assert.ok(texts.includes('An abstract that sits beside the article body.'));
  assert.ok(texts.includes('Another headline from the list of news'));
  assert.equal(texts.length, 9);

  // Comments written as bare text next to comments that contain <p>
  const thread = loadPage(`${`<div class="comment"><div class="commtext">First line of a longer comment here.<p>${LONG.repeat(3)}</p></div></div>`.repeat(3)}
    <div class="comment"><div class="commtext">This is a short comment without any paragraph.</div></div>`);
  assert.ok(thread.texts().includes('This is a short comment without any paragraph.'));
});

test('clickable story cards are content, buttons are not', () => {
  const texts = loadPage(`<main><p>${LONG}</p>
    <div role="button"><h3>A headline inside a clickable card</h3></div>
    <div role="button">Open the settings of this widget now</div>
    <button><p>Subscribe to our weekly newsletter today</p></button></main>`).texts();
  assert.deepEqual(texts, [LONG, 'A headline inside a clickable card']);
});

test('an essay separated only by <br><br> becomes one unit per paragraph', () => {
  const paras = Array.from({ length: 12 }, (_, i) => `Paragraph ${i} says this. ${LONG} ${LONG}`);
  const essay = loadPage(`<table><tr><td><font>${paras.join('<br><br>')}</font></td></tr></table>`);
  assert.deepEqual(essay.texts(), paras);
  const note = loadPage('<main><div>First short line here today.<br><br>Second short line here today.</div></main>');
  assert.equal(note.texts().length, 1, 'a short text stays whole');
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

for (const [name, row, movedOnce] of [
  ['metadata row', '<div><a href="/d/1">2024-12-01</a> by Bob <button>Share</button></div>', false],
  // Passes the text checks but is a time label. The skipped <nav> between the nodes ends up in the wrapper.
  ['time row', '<div><time>Posted three hours ago today</time><nav>ab</nav><time>edited one hour ago</time><button>Share</button></div>', true]
]) {
  test(`a text run that cannot be a unit is left alone by every later scan: ${name}`, () => {
    const page = loadPage(`<main><p>${LONG}</p>${row}</main>`);
    const { insertBefore } = ElementNode.prototype;
    let moves = 0;
    ElementNode.prototype.insertBefore = function counted(...args) { moves += 1; return insertBefore.apply(this, args); };
    try {
      assert.deepEqual(page.texts(), [LONG]);
      assert.equal(page.body.querySelectorAll('[data-kct-run]').length, 0);
      assert.equal(moves > 0, movedOnce); // moving nodes drops focus and selection
      moves = 0;
      page.texts();
      page.texts();
      assert.equal(moves, 0);
    } finally {
      ElementNode.prototype.insertBefore = insertBefore;
    }
  });
}

test('bare text stays original when the site styles every <span> around it', () => {
  const text = 'I agree to receive the monthly newsletter';
  const label = (style = '') => loadPage(`<main><p>${LONG}</p><label class="chk" style="${style}"><input type="checkbox"> ${text}</label></main>`);
  try {
    for (const css of ['position:absolute;width:18px', 'position:relative;left:-20px', 'float:left']) {
      siteCss = [['.chk span', css]];
      const page = label();
      assert.deepEqual(page.texts(), [LONG], css);
      assert.equal(page.body.querySelectorAll('[data-kct-run]').length, 0, css);
    }
    // A flex label turns the wrapper into a block; that alone is harmless.
    siteCss = [['.chk span', 'display:block']];
    assert.deepEqual(label('display:flex').texts(), [LONG, text]);
    // So are styles that neither move nor squeeze the text.
    for (const css of ['position:relative', 'display:inline-block']) {
      siteCss = [['.chk span', css]];
      assert.deepEqual(label().texts(), [LONG, text], css);
    }
    // Only the styled place is given up, not the same words elsewhere.
    siteCss = [['.a span', 'position:absolute']];
    const two = loadPage(`<main><p>${LONG}</p><div><label class="a"><input type="checkbox"> ${text}</label></div><div><label class="b"><input type="checkbox"> ${text}</label></div></main>`);
    assert.deepEqual(two.texts(), [LONG, text]);
  } finally {
    siteCss = [];
  }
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

test('settled text is requested once, text that never settles is not requested at all', async () => {
  const page = loadPage('<main><p class="settles">First version of the text here.</p><p class="clock">The auction closes in 1 second.</p><p class="odd">Text that never matches its request.</p></main>');
  const pick = (name) => page.body.querySelector(name);
  const released = [];
  const start = Date.now();
  let settledAfter = 0;
  const tracker = page.R.createSourceChangeTracker(page.state, () => {
    for (const name of ['.settles', '.clock', '.odd']) {
      if (!page.state.elementState.has(pick(name)) && !released.includes(name)) released.push(name);
      if (name === '.settles' && !settledAfter && released.includes(name)) settledAfter = Date.now() - start;
    }
  });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  tracker.onStale(pick('.settles'));
  tracker.onStale(pick('.clock'));
  tracker.onStale(pick('.odd'));
  assert.equal(page.state.elementState.get(pick('.clock')), 'changed', 'other scans must not pick it up while waiting');
  for (let i = 0; i < 12; i++) {
    pick('.clock').childNodes[0].nodeValue = `The auction closes in ${i} seconds.`;
    if (i < 4) pick('.settles').childNodes[0].nodeValue += ' word';
    await wait(200);
  }
  assert.deepEqual(released, ['.odd', '.settles']);
  assert.ok(settledAfter >= 1500, 'waits about a second after the last change');
  // Stale again although the page did not touch it: asking a third time would never end.
  tracker.onStale(pick('.odd'));
  await wait(1700);
  assert.equal(page.state.elementState.get(pick('.odd')), 'changed');
  page.state.elementState = new WeakMap(); // ends the waiting
});

test('a ticker slower than the quiet time costs only a few requests', () => {
  let now = 0;
  const queue = [];
  const page = loadPage('<main><p>The auction closes in 9999 seconds.</p></main>', {
    globals: { Date: { now: () => now }, setTimeout: (fn, ms) => { queue.push({ at: now + ms, fn }); return queue.length; } }
  });
  const run = (until) => {
    for (;;) {
      queue.sort((a, b) => a.at - b.at);
      if (!queue.length || queue[0].at > until) break;
      const next = queue.shift();
      now = next.at;
      next.fn();
    }
    now = until;
  };
  const p = page.body.querySelector('p');
  let requests = 0;
  const translate = () => {
    requests += 1;
    const [unit] = page.collect();
    page.state.elementState.set(p, 'queued');
    queue.push({ at: now + 200, fn: () => page.render(unit, '拍賣') });
  };
  const tracker = page.R.createSourceChangeTracker(page.state, translate);
  page.state.onSourceChanged = tracker.onStale;
  translate();
  run(1000);
  const play = (seconds, every, text) => {
    const before = requests;
    for (let t = 0; t < seconds; t += every) {
      p.textContent = text(t);
      tracker.refresh(p);
      run(now + every * 1000);
    }
    return requests - before;
  };
  const clock = play(600, 1.5, (t) => `The auction closes in ${9999 - t} seconds.`);
  assert.ok(clock <= 6, `${clock} requests`);
  run(now + 70000);
  assert.ok(page.R.isTranslationOutdated(p) === false && p.hasAttribute('data-kct-has-trans'), 'once it stops, the last text is translated');

  // Flashcards: new content each time, read for a while. Every card is translated without a growing delay.
  tracker.reset();
  for (const word of ['two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine']) {
    p.textContent = `Card number ${word} asks about rivers.`;
    tracker.refresh(p);
    run(now + 1700);
    assert.ok(p.hasAttribute('data-kct-has-trans'), word);
    run(now + 3500);
  }
  // Flipping on as soon as a card is translated may take a little longer each time, but only up to a limit.
  for (const letter of 'abcdefghijklmnopqrst') {
    p.textContent = `Card ${letter.repeat(3)} asks about mountains.`;
    tracker.refresh(p);
    const shownAt = now;
    while (!p.hasAttribute('data-kct-has-trans') && now - shownAt < 60000) run(now + 100);
    assert.ok(now - shownAt <= 5500, `quick card ${letter}: ${now - shownAt} ms`);
  }
});

test('blocks that settle together share one scan', async () => {
  const page = loadPage(`<main>${`<p>${LONG}</p>`.repeat(20)}</main>`);
  let scans = 0;
  const tracker = page.R.createSourceChangeTracker(page.state, () => { scans += 1; });
  for (const p of page.body.querySelectorAll('p')) tracker.onStale(p);
  await new Promise((r) => setTimeout(r, 1500));
  assert.equal(scans, 1);
});

test('a translated text that turns into several blocks is released at once, even next to a ticking clock', async () => {
  const page = loadPage(`<main><div>${LONG}</div></main>`);
  const [unit] = page.collect();
  page.render(unit, '載入中');
  let scans = 0;
  const tracker = page.R.createSourceChangeTracker(page.state, () => { scans += 1; });
  const host = unit.el;
  const article = loadPage(`<main><p>${LONG}</p><p>12:00:01</p></main>`).body.querySelectorAll('p');
  host.replaceChildren(...article);
  assert.equal(tracker.refresh(host), true);
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(scans, 1, 'rescans without waiting for the whole container to go quiet');
  assert.notEqual(page.state.elementState.get(host), 'changed');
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

// ---------------------------------------------------------
// Whole runtimes on a live page
// ---------------------------------------------------------
class LiveObserver {
  constructor(callback) { this.callback = callback; this.targets = []; this.queue = []; }
  observe(target, options) {
    let root = target;
    while (root.parentNode) root = root.parentNode;
    if (!observersByRoot.has(root)) observersByRoot.set(root, new Set());
    observersByRoot.get(root).add(this);
    this.targets.push({ target, options });
  }
  disconnect() {
    for (const observers of observersByRoot.values()) observers.delete(this);
    this.targets = [];
  }
  enqueue(record) {
    if (!this.targets.some(({ target, options }) => options[record.type] && target.contains(record.target))) return;
    if (this.queue.push(record) > 1) return;
    queueMicrotask(() => this.callback(this.queue.splice(0)));
  }
}

const LIVE_HTML = `<main><h1>Heading of the article today</h1><p id="p0">${LONG}</p>
  <div id="meta"><a href="/d/1">2024-12-01</a> by Bob <button>Share</button></div>
  <div><time>Posted three hours ago today</time><svg>New badge</svg> · <time>edited one hour ago</time><button>Share</button></div>
  <label><input type="checkbox"> I agree to the terms of service</label></main>`;
const LIVE_SETTINGS = {
  settingsSchemaVersion: 6, enabled: true, scope: 'course', targetLang: 'zh-TW', displayMode: 'replace',
  providerId: 'openai', protocol: 'openai', baseUrl: 'https://api.openai.com/v1', apiKey: 'sk-live-test', model: 'm',
  streamTranslation: true, showFloatingBall: false, selectionTranslate: false, autoTranslateHosts: ['example.com']
};
const pause = (ms) => new Promise((r) => setTimeout(r, ms));

// Starts a complete runtime and translates the page. `requests` collects the texts of every LLM request.
async function startLivePage(surface) {
  const requests = [];
  const latency = { ms: 30 };
  const timers = new Set();
  const listeners = [];
  const later = (fn, ms, ...args) => {
    const id = setTimeout(() => { timers.delete(id); fn(...args); }, ms);
    timers.add(id);
    return id;
  };
  const event = { addListener() {} };
  const globals = {
    setTimeout: later,
    clearTimeout: (id) => { timers.delete(id); clearTimeout(id); },
    requestAnimationFrame: (fn) => later(fn, 0),
    MutationObserver: LiveObserver,
    IntersectionObserver: class { observe() {} unobserve() {} disconnect() {} },
    AbortController, DOMException, URLSearchParams,
    atob, btoa,
    navigator: { platform: 'MacIntel', userAgent: 'Mozilla/5.0', maxTouchPoints: 0 },
    history: { pushState() {}, replaceState() {} },
    innerHeight: 800, innerWidth: 1280, scrollX: 0, scrollY: 0,
    addEventListener() {}, removeEventListener() {}
  };
  if (surface === 'extension') {
    globals.chrome = {
      runtime: {
        id: 'x',
        onMessage: { addListener: (fn) => listeners.push(fn) },
        sendMessage: async () => ({ ok: true }),
        connect() {
          let emit;
          return {
            onMessage: { addListener: (fn) => { emit = fn; } }, onDisconnect: event, disconnect() {},
            postMessage(msg) {
              if (msg.type !== 'TRANSLATE_STREAM') return;
              requests.push([...msg.items].map((it) => it.text));
              later(() => {
                for (const it of msg.items) emit({ type: 'ITEM', requestId: msg.requestId, key: it.key, zh: `譯文:${it.text}` });
                emit({ type: 'DONE', requestId: msg.requestId });
              }, latency.ms);
            }
          };
        }
      },
      storage: { onChanged: event, local: { get: async () => ({ kct_settings_v1: LIVE_SETTINGS }), set: async () => {} } }
    };
  } else {
    globals.GM_getValue = () => JSON.stringify(LIVE_SETTINGS);
    globals.GM_setValue = () => {};
    globals.GM_xmlhttpRequest = (opts) => {
      const items = JSON.parse(JSON.parse(opts.data).messages[1].content);
      requests.push(items.map((it) => it.text));
      const lines = items.map((it) => JSON.stringify({ i: it.i, t: `譯文:${it.text}` })).join('\n');
      later(() => opts.onload({ status: 200, responseText: JSON.stringify({ choices: [{ message: { content: lines } }] }) }), latency.ms);
      return { abort() {} };
    };
  }
  const page = loadPage(LIVE_HTML, {
    globals,
    files: surface === 'extension'
      ? ['shared/config.js', 'content/site-analyzer.js', 'content/code-overlay.js', 'content/renderer.js', 'content/content.js']
      : ['docs/nativeread.user.js']
  });
  if (surface === 'extension') {
    await pause(20);
    for (const fn of listeners) fn({ type: 'KCT_COMMAND', action: 'TRANSLATE_NOW' }, {}, () => {});
  }
  await pause(2900); // past the follow-up scans after activation
  return {
    ...page,
    requests,
    latency,
    shown: (selector) => page.body.querySelector(selector).querySelector('[data-kct-ui="trans"]')?.textContent,
    async watchIdle(ms) {
      const seen = [];
      const sent = requests.length;
      const observer = new LiveObserver((records) => seen.push(...records));
      observer.observe(page.document.documentElement, { childList: true, characterData: true });
      await pause(ms);
      observer.disconnect();
      return { mutations: seen.length, requests: requests.length - sent };
    },
    dispose() {
      for (const id of timers) clearTimeout(id);
      observersByRoot.delete(page.document.documentElement);
    }
  };
}

test('whole runtimes on a live page', { concurrency: true }, async (t) => {
  const live = [];
  for (const surface of ['extension', 'userscript']) {
    live.push(t.test(`${surface}: an idle page causes no DOM changes and no requests after translation`, async () => {
      const page = await startLivePage(surface);
      try {
        assert.equal(page.shown('#p0'), `譯文:${LONG}`);
        assert.equal(page.shown('label'), ' 譯文:I agree to the terms of service');
        assert.deepEqual(await page.watchIdle(1200), { mutations: 0, requests: 0 });
        // One unrelated element must not start anything either.
        page.body.append(new ElementNode('i'));
        await pause(700);
        assert.deepEqual(await page.watchIdle(1200), { mutations: 0, requests: 0 });
      } finally {
        page.dispose();
      }
    }));

    live.push(t.test(`${surface}: text the page rewrites is translated again, also after many changes`, async () => {
      const page = await startLivePage(surface);
      const p = page.body.querySelector('#p0');
      try {
        p.querySelector('[data-kct-ui="orig"]').childNodes[0].nodeValue = 'BREAKING news replaced this sentence.';
        await pause(10);
        assert.equal(page.shown('#p0'), undefined, 'the old translation is taken off at once');
        await pause(1900);
        assert.equal(page.shown('#p0'), '譯文:BREAKING news replaced this sentence.');

        // A chat reply that streams in: nothing is sent while it grows, one request once it is complete.
        const before = page.requests.length;
        p.textContent = 'Reply:';
        for (let i = 0; i < 20; i++) {
          await pause(100);
          p.childNodes[0].nodeValue += ` word${'abcdefghijklmnopqrst'[i]}`;
          if (i % 5 === 0) page.body.append(new ElementNode('i'));
        }
        assert.equal(page.requests.length, before);
        await pause(1900);
        assert.equal(page.requests.length, before + 1);
        assert.match(page.shown('#p0'), /wordt$/);
        assert.deepEqual(await page.watchIdle(800), { mutations: 0, requests: 0 });
      } finally {
        page.dispose();
      }
    }));

    live.push(t.test(`${surface}: a sentence that never settles stops costing requests`, async () => {
      const page = await startLivePage(surface);
      page.latency.ms = 600; // the text changes while each request is running
      const p = new ElementNode('p');
      let left = 3000;
      const tick = () => {
        p.textContent = `The auction closes in ${left--} seconds, place your final bid now.`;
        if (left % 4 === 0) page.body.append(new ElementNode('i'));
      };
      tick();
      const before = page.requests.length;
      page.body.querySelector('main').append(p);
      const clock = setInterval(tick, 250);
      try {
        await pause(6000);
        assert.equal(page.requests.length, before + 1);
      } finally {
        clearInterval(clock);
        page.dispose();
      }
    }));
  }
  await Promise.all(live);
});
