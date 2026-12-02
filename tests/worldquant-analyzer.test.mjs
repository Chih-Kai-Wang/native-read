import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

function createAnalyzerSandbox({ pageUrl = 'https://platform.worldquantbrain.com/data' } = {}) {
  const parsedUrl = new URL(pageUrl);

  class MockElement {
    constructor(tagName = 'div') {
      this.tagName = tagName.toUpperCase();
      this.nodeType = 1;
      this.children = [];
      this.childNodes = this.children;
      this.parentNode = null;
      this.parentElement = null;
      this.attributes = new Map();
      this.dataset = {};
      this.style = {
        display: '',
        visibility: '',
        position: 'static',
        fontFamily: '"Open Sans", Verdana, sans-serif',
        fontSize: '14px',
        lineHeight: '20px',
        setProperty(k, v) { this[k] = v; },
        removeProperty(k) { delete this[k]; },
        getPropertyValue() { return ''; }
      };
      this.shadowRoot = null;
      this.isConnected = true;
      this._text = '';
      this._classSet = new Set();
      this._rect = { top: 50, bottom: 120, left: 0, right: 600, width: 600, height: 70 };
      const self = this;
      this.classList = {
        add(...cls) { cls.forEach((c) => self._classSet.add(c)); },
        remove(...cls) { cls.forEach((c) => self._classSet.delete(c)); },
        contains(c) { return self._classSet.has(c); },
        toggle(c, force) {
          if (force === undefined) {
            if (self._classSet.has(c)) { self._classSet.delete(c); return false; }
            self._classSet.add(c); return true;
          }
          if (force) { self._classSet.add(c); return true; }
          self._classSet.delete(c); return false;
        }
      };
    }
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
        this.children.push(child);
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
    contains(other) {
      if (other === this) return true;
      return this.children.some((c) => (typeof c.contains === 'function' ? c.contains(other) : false));
    }
    closest(sel) {
      let cur = this;
      while (cur) {
        if (cur.nodeType === 1 && matchesSimple(cur, sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    matches(sel) { return matchesSimple(this, sel); }
    querySelector(sel) { return findAll(this, sel)[0] || null; }
    querySelectorAll(sel) { return findAll(this, sel); }
    getBoundingClientRect() { return { ...this._rect }; }
    getClientRects() { return [this.getBoundingClientRect()]; }
    get innerText() { return this.textContent; }
    get textContent() {
      if (this.children.length === 0) return this._text;
      return this.children.map((c) => c.textContent ?? c._text ?? '').join('');
    }
    set textContent(v) {
      this.children.length = 0;
      const str = String(v ?? '');
      this._text = str;
      if (str) {
        this.children.push({ nodeType: 3, textContent: str, nodeValue: str, parentNode: this, parentElement: this });
      }
    }
    get id() { return this.getAttribute('id') || ''; }
    set id(v) { this.setAttribute('id', v); }
    get href() { return this.getAttribute('href') || ''; }
    set href(v) { this.setAttribute('href', v); }
    get className() { return Array.from(this._classSet).join(' '); }
    set className(v) {
      this._classSet = new Set(String(v || '').split(/\s+/).filter(Boolean));
    }
  }

  function matchesSingleCompound(el, compound) {
    let rest = compound.trim();
    if (!rest) return false;
    while (rest.length > 0) {
      const notMatch = rest.match(/^:not\(([^)]+)\)/);
      if (notMatch) {
        if (matchesSingleCompound(el, notMatch[1])) return false;
        rest = rest.slice(notMatch[0].length);
        continue;
      }
      const attrMatch = rest.match(/^\[([^=\]*~|^$]+)(?:(\*?=)(?:"([^"]*)"|'([^']*)'|([^\]]+?))(?:\s+(i))?)?\]/);
      if (attrMatch) {
        const attr = attrMatch[1].trim();
        const op = attrMatch[2] || '';
        const expected = attrMatch[3] ?? attrMatch[4] ?? attrMatch[5];
        const caseInsensitive = Boolean(attrMatch[6]);
        if (!op) {
          if (!el.hasAttribute(attr)) return false;
        } else {
          let actual = el.getAttribute(attr);
          if (actual === null) return false;
          let exp = expected;
          if (caseInsensitive) {
            actual = actual.toLowerCase();
            exp = exp.toLowerCase();
          }
          if (op === '=' && actual !== exp) return false;
          if (op === '*=' && !actual.includes(exp)) return false;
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
      const idMatch = rest.match(/^#([A-Za-z0-9_-]+)/);
      if (idMatch) {
        if (el.getAttribute('id') !== idMatch[1]) return false;
        rest = rest.slice(idMatch[0].length);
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

  function matchesSimple(el, sel) {
    if (!el || el.nodeType !== 1 || typeof sel !== 'string') return false;
    return sel.split(',').some((rawPart) => {
      const parts = rawPart.trim().split(/\s+/).filter(Boolean);
      if (parts.length === 0) return false;
      const last = parts[parts.length - 1];
      if (!matchesSingleCompound(el, last)) return false;
      let ancestor = el.parentElement;
      for (let i = parts.length - 2; i >= 0; i--) {
        while (ancestor && !matchesSingleCompound(ancestor, parts[i])) {
          ancestor = ancestor.parentElement;
        }
        if (!ancestor) return false;
        ancestor = ancestor.parentElement;
      }
      return true;
    });
  }

  function findAll(root, sel, out = []) {
    for (const c of root.children || []) {
      if (c.nodeType === 1) {
        if (matchesSimple(c, sel)) out.push(c);
        findAll(c, sel, out);
      }
    }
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
    title: 'WorldQuant BRAIN',
    querySelector: (s) => findAll(docEl, s)[0] || null,
    querySelectorAll: (s) => findAll(docEl, s),
    createTreeWalker(root, whatToShow = 0xffffffff, filterObj = null) {
      const nodes = [];
      const walk = (n) => {
        for (const c of n.children || []) {
          if (filterObj && typeof filterObj.acceptNode === 'function' && c.nodeType === 1) {
            const res = filterObj.acceptNode(c);
            if (res === 2) continue;
            if (res === 1 && (whatToShow & 1)) nodes.push(c);
          } else if (((whatToShow & 4) && c.nodeType === 3) || ((whatToShow & 1) && c.nodeType === 1)) {
            nodes.push(c);
          }
          if (c.children) walk(c);
        }
      };
      if (root) walk(root);
      let idx = 0;
      return {
        nextNode() {
          if (idx >= nodes.length) return null;
          return nodes[idx++];
        }
      };
    }
  };

  function el(tag, attrs = {}, children = []) {
    const node = new MockElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'text') {
        node.textContent = v;
      } else if (k === 'style') {
        Object.assign(node.style, v);
      } else {
        node.setAttribute(k, v);
      }
    }
    for (const child of children) {
      if (typeof child === 'string') {
        node.append(child);
      } else if (child) {
        node.appendChild(child);
      }
    }
    return node;
  }

  const defaultDisplayByTag = {
    DIV: 'block', SECTION: 'block', ARTICLE: 'block', MAIN: 'block',
    P: 'block', H1: 'block', H2: 'block', H3: 'block', LABEL: 'block',
    DIALOG: 'block', TABLE: 'table', TR: 'table-row', TD: 'table-cell', TH: 'table-cell',
    SPAN: 'inline', A: 'inline', STRONG: 'inline', B: 'inline', CODE: 'inline', BUTTON: 'inline-block'
  };

  const sandbox = {
    console,
    URL,
    Math,
    Set,
    Map,
    WeakMap,
    Array,
    Object,
    String,
    Number,
    RegExp,
    performance: { now: () => 0 },
    Node: { ELEMENT_NODE: 1, TEXT_NODE: 3, DOCUMENT_POSITION_PRECEDING: 2, DOCUMENT_POSITION_FOLLOWING: 4 },
    NodeFilter: { SHOW_ELEMENT: 1, SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2, FILTER_SKIP: 3 },
    ShadowRoot: function ShadowRoot() {},
    document: documentObj,
    location: parsedUrl,
    getComputedStyle: (target) => ({
      display: target?.style?.display || defaultDisplayByTag[target?.tagName] || 'block',
      visibility: target?.style?.visibility || 'visible',
      position: target?.style?.position || 'static',
      float: 'none',
      clip: 'auto',
      clipPath: 'none',
      overflow: 'visible',
      fontFamily: target?.style?.fontFamily || '"Open Sans", Verdana, sans-serif',
      fontSize: target?.style?.fontSize || '14px',
      lineHeight: target?.style?.lineHeight || '20px',
      webkitLineClamp: 'none',
      backgroundColor: 'rgba(0, 0, 0, 0)',
      color: 'rgb(0, 0, 0)',
      textDecorationLine: 'none',
      letterSpacing: 'normal',
      textTransform: 'none',
      verticalAlign: 'baseline',
      fontWeight: '400',
      fontStyle: 'normal',
      getPropertyValue(p) { return this[p] || ''; }
    })
  };
  sandbox.window = sandbox;
  sandbox.top = sandbox;
  sandbox.globalThis = sandbox;
  documentObj.defaultView = sandbox;

  const analyzerCode = fs.readFileSync(path.join(REPO_ROOT, 'content/site-analyzer.js'), 'utf8');
  vm.runInNewContext(analyzerCode, sandbox);
  return { sandbox, body, el, A: sandbox.KCTSiteAnalyzer };
}

test('CookieYes banner never hijacks findContentRoots on /data workspace without <p>', () => {
  const { body, el, A } = createAnalyzerSandbox({
    pageUrl: 'https://platform.worldquantbrain.com/data/data-sets?region=USA&universe=TOP3000'
  });

  // CookieYes banner has the ONLY <p> tags on the page
  const cookieDiv = el('div', { class: 'cky-consent-container' }, [
    el('div', {}, [
      el('p', { class: 'cky-title', text: 'We value your privacy' }),
      el('p', {
        text: 'We use cookies to enhance your browsing experience, serve personalised ads or content, and analyse our traffic carefully across sessions.'
      })
    ])
  ]);

  const filterLabel = el('label', { class: 'dropdown-field__title', text: 'Region' });
  const delayLabel = el('label', { class: 'dropdown-field__title', text: 'Delay' });
  const universeLabel = el('label', { class: 'dropdown-field__title', text: 'Universe' });
  const regionVal = el('div', { class: 'divider text', role: 'alert', text: 'USA' });
  const universeVal = el('div', { class: 'divider text', role: 'alert', text: 'TOP3000' });

  const reactTable = el('div', { class: 'ReactTable', role: 'grid' }, [
    el('div', { role: 'columnheader', class: 'rt-th', text: 'Dataset' }),
    el('div', { role: 'columnheader', class: 'rt-th', text: 'Fields' }),
    el('div', { role: 'columnheader', class: 'rt-th', text: 'Value Score' }),
    el('div', { role: 'gridcell', class: 'rt-td' }, [
      el('div', { class: 'data-table__cell-content' }, [
        el('a', { href: '/data/data-sets/analyst4', text: 'Analyst Estimate Data for Equity' })
      ])
    ]),
    el('div', { role: 'gridcell', class: 'rt-td', text: 'Report Footnotes' })
  ]);

  body.append(cookieDiv, filterLabel, delayLabel, universeLabel, regionVal, universeVal, reactTable);

  const roots = A.findContentRoots('course');
  assert.ok(!roots.some((r) => r.closest('.cky-consent-container')), 'CookieYes container must never become content root');
  assert.ok(roots.includes(body), 'Should fall back to document.body when no genuine article container exists');

  const units = A.collectTranslationUnits(roots, 'course', new WeakMap());
  const unitTexts = units.map((u) => u.textContent.trim());
  assert.ok(unitTexts.includes('Region'));
  assert.ok(unitTexts.includes('Delay'));
  assert.ok(unitTexts.includes('Universe'));
  assert.ok(unitTexts.includes('Dataset'));
  assert.ok(unitTexts.includes('Fields'));
  assert.ok(unitTexts.includes('Value Score'));
  assert.ok(unitTexts.includes('Analyst Estimate Data for Equity'));
  assert.ok(unitTexts.includes('Report Footnotes'));
  assert.equal(A.shouldTranslateText('USA', 'zh-CN'), false);
  assert.equal(A.shouldTranslateText('TOP3000', 'zh-CN'), false);
});

test('Visible modals, popups, and introjs dialogs are included in course roots and short labels translate', () => {
  const { body, el, A } = createAnalyzerSandbox({
    pageUrl: 'https://platform.worldquantbrain.com/'
  });

  const cardsWrapper = el('div', {}, [
    el('article', { class: 'card' }, [
      el('h3', { text: 'Create your first Alpha' }),
      el('p', {
        text: 'Use market data and mathematical operators to express quantitative equity trading ideas cleanly and systematically.'
      })
    ])
  ]);

  const introDialog = el('div', { class: 'introjs-tooltip', role: 'dialog' }, [
    el('div', { class: 'introjs-tooltiptext', text: 'Welcome aboard! Complete the guided tour.' })
  ]);

  const settingsPopup = el('div', {
    class: 'ui bottom center basic popup transition visible editor-top-bar-left__settings-popup'
  }, [
    el('label', { text: 'Language' }),
    el('div', { class: 'code-editor-settings__form-element-label-name' }, [
      el('span', { text: 'Neutralization' })
    ]),
    el('div', { class: 'code-editor-settings__form-element-label-name' }, [
      el('span', { text: 'Decay' })
    ]),
    el('div', { class: 'code-editor-settings__form-element-dropdown', text: 'Fast Expression' })
  ]);

  const nativeDialog = el('dialog', { open: 'true' }, [
    el('h2', { text: 'Simulation Settings' }),
    el('p', { text: 'Configure universe and neutralization before running.' })
  ]);

  body.append(cardsWrapper, introDialog, settingsPopup, nativeDialog);

  const roots = A.findContentRoots('course');
  assert.ok(roots.some((r) => r === introDialog || r.contains(introDialog)), 'introjs dialog must be in course roots');
  assert.ok(roots.some((r) => r === settingsPopup || r.contains(settingsPopup)), 'visible Semantic UI popup must be in course roots');
  assert.ok(roots.some((r) => r === nativeDialog || r.contains(nativeDialog)), 'open <dialog> must be in course roots');

  const units = A.collectTranslationUnits(roots, 'course', new WeakMap());
  const unitTexts = units.map((u) => u.textContent.trim());
  assert.ok(unitTexts.includes('Language'));
  assert.ok(unitTexts.includes('Neutralization'));
  assert.ok(unitTexts.includes('Decay'));
  assert.ok(unitTexts.includes('Welcome aboard! Complete the guided tour.'));
  assert.ok(unitTexts.includes('Simulation Settings'));
});

test('/learn multi-panel hub preserves link-heavy Documentation and Operators sibling panels', () => {
  const { body, el, A } = createAnalyzerSandbox({
    pageUrl: 'https://platform.worldquantbrain.com/learn'
  });

  const coursesPanel = el('article', { class: 'panel panel--learn' }, [
    el('h2', { text: 'Courses' }),
    el('p', {
      text: 'Learn the foundations of quantitative research, portfolio construction, alpha signals, risk models, and simulation workflows on BRAIN through guided multi-week courses.'
    }),
    el('p', {
      text: 'Each structured module provides hands-on coding exercises, empirical backtesting walkthroughs, and step-by-step evaluation guides for aspiring researchers.'
    })
  ]);

  const docsPanel = el('article', { class: 'panel panel--learn' }, [
    el('h2', { text: 'Documentation' }),
    el('a', { href: '/learn/documentation/discover-brain/starter', text: 'Discover BRAIN' }),
    el('a', { href: '/learn/documentation/create-alphas/intro', text: 'Create Alphas' }),
    el('a', { href: '/learn/documentation/examples/sample', text: 'Examples' })
  ]);

  const opsPanel = el('article', { class: 'panel panel--learn' }, [
    el('h2', { text: 'Operators' }),
    el('a', { href: '/learn/operators', text: 'Operator list' })
  ]);

  const hub = el('div', { class: 'learn-panels' }, [
    el('div', {}, [coursesPanel]),
    el('div', {}, [el('div', {}, [docsPanel])]),
    el('div', {}, [opsPanel])
  ]);
  body.append(hub);

  const roots = A.findContentRoots('course');
  assert.ok(roots.includes(coursesPanel));
  assert.ok(roots.includes(docsPanel), 'Documentation sibling panel must not be pruned');
  assert.ok(roots.includes(opsPanel), 'Operators sibling panel must not be pruned');
});

test('shouldTranslateText protects quant codes and formulas while allowing trailing colons and prose', () => {
  const { A } = createAnalyzerSandbox();

  // Trailing colon labels must translate
  assert.equal(A.shouldTranslateText('Regions:', 'zh-CN'), true);
  assert.equal(A.shouldTranslateText('Streak:', 'zh-CN'), true);

  // Internal colons / code tokens stay skipped
  assert.equal(A.shouldTranslateText('foo:bar', 'zh-CN'), false);
  assert.equal(A.shouldTranslateText('std::vector', 'zh-CN'), false);
  assert.equal(A.shouldTranslateText('abs(x)', 'zh-CN'), false);
  assert.equal(A.shouldTranslateText('actual_eps_value', 'zh-CN'), false);

  // Quant codes & short uppercase identifiers stay skipped
  for (const token of ['TOP3000', 'TOPSP500', 'adv20', 'pv1', 'USA', 'CHN', 'EUR', 'ASI', 'GLB', 'OFF']) {
    assert.equal(A.shouldTranslateText(token, 'zh-CN'), false, `Expected skip for ${token}`);
  }

  // Standalone multi-argument operator signatures & formulas stay skipped
  for (const expr of [
    'add(x, y, filter = false), x + y',
    'divide(x, y), x / y',
    'max(x, y, ..)',
    'min(x, y ..)',
    'multiply(x ,y, ... , filter=false), x * y',
    'power(x, y)',
    'rank(ts_delta(close, 5))'
  ]) {
    assert.equal(A.shouldTranslateText(expr, 'zh-CN'), false, `Expected skip for formula: ${expr}`);
  }

  // Real natural-language descriptions & parenthetical prose STILL translate
  assert.equal(
    A.shouldTranslateText('Earnings Per Share (Income Statement/Per Share) (Actual)', 'zh-CN'),
    true
  );
  assert.equal(
    A.shouldTranslateText(
      'Returns x divided by y (x / y). Note: dividing by zero raises an error; to avoid it, use divide(x, add(y, 0.0001));',
      'zh-CN'
    ),
    true
  );
});

test('Slug-matching lowercase field IDs and copy-paired tokens are skipped while real link cells translate', () => {
  const { body, el, A } = createAnalyzerSandbox({
    pageUrl: 'https://platform.worldquantbrain.com/data/data-sets/pv1'
  });

  const grid = el('div', { class: 'ReactTable', role: 'grid' }, [
    el('div', { role: 'gridcell', class: 'rt-td' }, [
      el('div', { class: 'data-table__cell-content' }, [
        el('a', { class: 'link', href: '/data/data-fields/close', text: 'close' }),
        el('button', { class: 'copy-btn', 'aria-label': 'Copy', text: '' })
      ])
    ]),
    el('div', { role: 'gridcell', class: 'rt-td' }, [
      el('div', { class: 'data-table__cell-content' }, [
        el('a', { class: 'link', href: '/data/data-fields/cap', text: 'cap' }),
        el('button', { class: 'copy-btn', 'aria-label': 'Copy', text: '' })
      ])
    ]),
    el('div', { role: 'gridcell', class: 'rt-td' }, [
      el('div', { class: 'data-table__cell-content' }, [
        el('a', { class: 'link', href: '/data/data-fields/adjfactor', text: 'adjfactor' })
      ])
    ]),
    el('div', { role: 'gridcell', class: 'rt-td' }, [
      el('div', { class: 'data-table__cell-content', text: 'Daily close price' })
    ]),
    el('div', { role: 'gridcell', class: 'rt-td' }, [
      el('a', { href: '/learn/operators', text: 'Operators' })
    ]),
    el('div', { role: 'gridcell', class: 'rt-td' }, [
      el('a', { href: '/data/data-sets/analyst4', text: 'Analyst Estimate Data for Equity' })
    ]),
    el('div', { role: 'gridcell', class: 'rt-td' }, [
      el('div', { class: 'operator-explorer__definition-content', text: 'base_op' })
    ])
  ]);

  body.append(grid);

  const units = A.collectTranslationUnits([body], 'course', new WeakMap());
  const claimedTexts = units.map((u) => u.textContent.trim());

  assert.equal(claimedTexts.includes('close'), false, 'close slug link must not be translated');
  assert.equal(claimedTexts.includes('cap'), false, 'cap slug link must not be translated');
  assert.equal(claimedTexts.includes('adjfactor'), false, 'adjfactor slug link must not be translated');
  assert.equal(claimedTexts.includes('base_op'), false, 'operator definition token must not be translated');
  assert.ok(claimedTexts.includes('Daily close price'), 'field description must be translated');
  assert.ok(claimedTexts.includes('Operators'), 'capitalized nav/section link must be translated');
  assert.ok(claimedTexts.includes('Analyst Estimate Data for Equity'), 'multi-word dataset link must be translated');
});
