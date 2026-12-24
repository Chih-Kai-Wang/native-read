import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

function createDomSandbox({ pageUrl = 'https://example.com/article', storageInit = {} } = {}) {
  const parsedUrl = new URL(pageUrl);
  const store = { ...storageInit };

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
        setProperty(k, v) { this[k] = v; },
        removeProperty(k) { delete this[k]; }
      };
      this.shadowRoot = null;
      this.offsetWidth = 600;
      this.offsetHeight = 70;
      this.clientWidth = 600;
      this.clientHeight = 70;
      this._classSet = new Set();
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
      this.isConnected = true;
      this._text = '';
      this._listeners = new Map();
    }
    attachShadow() {
      this.shadowRoot = new MockElement('#shadow');
      return this.shadowRoot;
    }
    setAttribute(k, v) { this.attributes.set(k, String(v)); }
    getAttribute(k) { return this.attributes.has(k) ? this.attributes.get(k) : null; }
    hasAttribute(k) { return this.attributes.has(k); }
    removeAttribute(k) { this.attributes.delete(k); }
    cloneNode(deep = true) {
      const copy = new MockElement(this.tagName);
      copy._text = this._text;
      copy._classSet = new Set(this._classSet);
      for (const [k, v] of this.attributes.entries()) copy.attributes.set(k, v);
      if (deep) {
        for (const c of this.children) {
          copy.appendChild(typeof c.cloneNode === 'function' ? c.cloneNode(true) : { ...c });
        }
      }
      return copy;
    }
    get firstChild() { return this.children[0] || null; }
    insertBefore(child, ref) {
      child.parentNode?.children.splice(child.parentNode.children.indexOf(child), 1);
      child.parentNode = this;
      child.parentElement = this;
      this.children.splice(ref ? this.children.indexOf(ref) : this.children.length, 0, child);
      return child;
    }
    appendChild(child) {
      if (child) {
        const siblings = child.parentNode?.children;
        if (siblings?.includes(child)) siblings.splice(siblings.indexOf(child), 1);
        child.parentNode = this;
        child.parentElement = this;
        this.children.push(child);
      }
      return child;
    }
    append(...nodes) {
      for (const n of nodes) {
        if (typeof n === 'string') {
          this.appendChild({ nodeType: 3, textContent: n });
        } else {
          this.appendChild(n);
        }
      }
    }
    replaceChildren(...nodes) {
      this.children.length = 0;
      this.append(...nodes);
    }
    insertAdjacentElement(_pos, el) {
      if (this.parentNode) this.parentNode.appendChild(el);
      return el;
    }
    remove() {
      if (this.parentNode) {
        const idx = this.parentNode.children.indexOf(this);
        if (idx !== -1) this.parentNode.children.splice(idx, 1);
        this.parentNode = null;
      }
    }
    contains(other) {
      if (other === this) return true;
      return this.children.some((c) => (typeof c.contains === 'function' ? c.contains(other) : false));
    }
    closest(sel) {
      let cur = this;
      while (cur) {
        if (matchesSimple(cur, sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    matches(sel) { return matchesSimple(this, sel); }
    querySelector(sel) { return findAll(this, sel)[0] || null; }
    querySelectorAll(sel) { return findAll(this, sel); }
    getBoundingClientRect() { return { top: 50, bottom: 120, left: 0, right: 600, width: 600, height: 70 }; }
    getClientRects() { return [this.getBoundingClientRect()]; }
    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, []);
      this._listeners.get(type).push(fn);
    }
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
      const idMatch = rest.match(/^#([A-Za-z0-9_-]+)/);
      if (idMatch) {
        if (el.getAttribute('id') !== idMatch[1]) return false;
        rest = rest.slice(idMatch[0].length);
        continue;
      }
      const tagMatch = rest.match(/^([A-Za-z0-9*]+)/);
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
    if (sel.startsWith(':scope > ')) {
      return root.children.filter((c) => c.nodeType === 1 && matchesSimple(c, sel.slice(9)));
    }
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

  const messageListeners = [];
  const storageListeners = [];
  const docEventListeners = new Map();
  const connectLog = [];
  let onMessageRuntime = [];
  let portHandler = null;
  let intersectionCbs = [];
  let mutationCbs = [];
  const observeCalls = [];
  const windowListeners = [];
  let batchFailNext = false;
  let imageHandler = null;

  const documentObj = {
    documentElement: docEl,
    head,
    body,
    title: 'Test Page',
    readyState: 'complete',
    hidden: false,
    defaultView: null,
    createDocumentFragment: () => new MockElement('#fragment'),
    createElement: (tag) => new MockElement(tag),
    createElementNS: (_ns, tag) => new MockElement(tag),
    createTextNode: (t) => ({ nodeType: 3, textContent: String(t ?? '') }),
    querySelector: (s) => findAll(docEl, s)[0] || null,
    querySelectorAll: (s) => findAll(docEl, s),
    getElementById: (id) => findAll(docEl, `[id="${id}"]`)[0] || null,
    createTreeWalker(root, whatToShow = 0xffffffff) {
      const nodes = [];
      const walk = (n) => {
        for (const c of n.children || []) {
          if (((whatToShow & 4) && c.nodeType === 3) || ((whatToShow & 1) && c.nodeType === 1)) {
            nodes.push(c);
          }
          if (c.children) walk(c);
        }
      };
      if (root) walk(root);
      let idx = 0;
      return {
        nextNode() {
          return idx < nodes.length ? nodes[idx++] : null;
        }
      };
    },
    addEventListener(type, fn) {
      if (!docEventListeners.has(type)) docEventListeners.set(type, new Set());
      docEventListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      docEventListeners.get(type)?.delete(fn);
    }
  };

  class MockIntersectionObserver {
    constructor(cb) {
      this._cb = cb;
      this.observed = new Set();
      intersectionCbs.push(cb);
    }
    observe(el) { this.observed.add(el); }
    unobserve(el) { this.observed.delete(el); }
    disconnect() { this.observed.clear(); }
  }

  class MockMutationObserver {
    constructor(cb) { mutationCbs.push(cb); }
    observe(target, options) { observeCalls.push({ target, options }); }
    disconnect() {}
  }

  const timers = new Set();
  const trackTimeout = (fn, ms, ...a) => {
    const id = setTimeout(() => {
      timers.delete(id);
      fn(...a);
    }, ms);
    timers.add(id);
    return id;
  };
  const untrackTimeout = (id) => {
    timers.delete(id);
    clearTimeout(id);
  };

  const context = {
    globalThis: null,
    console,
    URL,
    URLSearchParams,
    TextDecoder,
    TextEncoder,
    WeakMap,
    Map,
    Set,
    setTimeout: trackTimeout,
    clearTimeout: untrackTimeout,
    requestAnimationFrame: (fn) => trackTimeout(fn, 0),
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    window: null,
    navigator: {
      maxTouchPoints: 0,
      platform: 'MacIntel',
      userAgent: 'Mozilla/5.0',
      clipboard: { async writeText() {} }
    },
    document: documentObj,
    Node: { ELEMENT_NODE: 1, TEXT_NODE: 3 },
    NodeFilter: { SHOW_ELEMENT: 1, SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2, FILTER_SKIP: 3 },
    scrollY: 0,
    scrollX: 0,
    IntersectionObserver: MockIntersectionObserver,
    MutationObserver: MockMutationObserver,
    getComputedStyle: () => ({
      fontFamily: 'Georgia, serif',
      fontSize: '16px',
      lineHeight: '24px',
      fontWeight: '400',
      fontStyle: 'normal',
      color: 'rgb(0, 0, 0)',
      direction: 'ltr',
      textAlign: 'left',
      textTransform: 'none',
      letterSpacing: 'normal',
      visibility: 'visible',
      display: 'block',
      getPropertyValue(prop) {
        const camel = String(prop || '').replace(/-([a-z])/g, (_m, c) => c.toUpperCase());
        return this[camel] ?? this[prop] ?? '';
      }
    }),
    history: {
      pushState() {},
      replaceState(_s, _t, next) {
        if (typeof next === 'string') parsedUrl.hash = '';
      }
    },
    location: parsedUrl,
    innerHeight: 800,
    innerWidth: 1280,
    chrome: {
      runtime: {
        id: 'native-read-test-ext',
        lastError: null,
        onMessage: { addListener(fn) { onMessageRuntime.push(fn); } },
        connect({ name }) {
          const listeners = [];
          const port = {
            name,
            onMessage: { addListener(fn) { listeners.push(fn); } },
            onDisconnect: { addListener() {} },
            postMessage(msg) {
              connectLog.push(msg);
              if (portHandler) {
                portHandler(msg, (ev) => listeners.forEach((fn) => fn(ev)));
              }
            },
            disconnect() {}
          };
          return port;
        },
        async sendMessage(msg) {
          messageListeners.push(msg);
          if (msg?.type === 'TRANSLATE_BATCH') {
            if (batchFailNext) {
              return { ok: false, errorCode: 'HTTP_401', error: 'HTTP 401: Invalid API key' };
            }
            const translations = {};
            for (const it of msg.items || []) {
              translations[it.key] = { zh: `譯文:${it.text}`, cached: false };
            }
            return { ok: true, translations };
          }
          if (msg?.type === 'TRANSLATE_IMAGE' && imageHandler) return imageHandler(msg);
          if (msg?.type === 'IMPORT_MOBILE_SYNC') {
            store.kct_settings_v1 = { ...(store.kct_settings_v1 || {}), ...msg.payload };
            return { ok: true };
          }
          return { ok: true };
        }
      },
      storage: {
        local: {
          async get(key) {
            if (typeof key === 'string') return key in store ? { [key]: store[key] } : {};
            return { ...store };
          },
          async set(obj) { Object.assign(store, obj); }
        },
        onChanged: { addListener(fn) { storageListeners.push(fn); } }
      }
    },
    MockElement
  };
  context.globalThis = context;
  context.window = context;
  context.self = context;
  context.top = context;
    context.addEventListener = (type, fn) => { windowListeners.push([type, fn]); };
    context.removeEventListener = () => {};
    context.requestIdleCallback = (fn) => trackTimeout(fn, 0);
    documentObj.defaultView = context;

  for (const rel of ['shared/config.js', 'content/site-analyzer.js', 'content/code-overlay.js', 'content/renderer.js']) {
    const code = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
    vm.runInNewContext(code, context, { filename: rel });
  }

  return {
    context,
    document: documentObj,
    body,
    store,
    MockElement,
    connectLog,
    location: parsedUrl,
    observeCalls,
    setPortHandler(fn) { portHandler = fn; },
    setImageHandler(fn) { imageHandler = fn; },
    triggerWindowEvent(type, event = {}) {
      for (const [t, fn] of windowListeners) if (t === type) fn(event);
    },
    docListeners(type) { return [...(docEventListeners.get(type) || [])]; },
    triggerRecords(records) {
      for (const cb of mutationCbs) cb(records);
    },
    setBatchFailNext(v) { batchFailNext = v; },
    loadContentScript() {
      const code = fs.readFileSync(path.join(REPO_ROOT, 'content/content.js'), 'utf8');
      vm.runInNewContext(code, context, { filename: 'content/content.js' });
    },
    triggerContentMessage(msg) {
      return new Promise((resolve) => {
        for (const fn of onMessageRuntime) {
          const keep = fn(msg, {}, resolve);
          if (keep !== true) resolve(undefined);
        }
      });
    },
    triggerStorageChange(nextSettings) {
      store.kct_settings_v1 = nextSettings;
      for (const fn of storageListeners) {
        fn({ kct_settings_v1: { newValue: nextSettings } }, 'local');
      }
    },
    triggerVisibilityChange() {
      for (const fn of docEventListeners.get('visibilitychange') || []) {
        fn();
      }
    },
    triggerMutations(addedNodes) {
      for (const cb of mutationCbs) {
        cb([{ target: body, addedNodes }]);
      }
    },
    dispose() {
      for (const id of timers) clearTimeout(id);
      timers.clear();
    }
  };
}

test('normalizeBracketTokens converts CJK fullwidth and lowercase brackets into valid placeholders', () => {
  const { context, MockElement } = createDomSandbox();
  const block = new MockElement('p');
  block.textContent = 'Check fn() and docs now.';
  const codeNode = new MockElement('code');
  codeNode.textContent = 'fn()';
  const linkNode = new MockElement('a');
  linkNode.setAttribute('href', 'https://example.com');
  linkNode.textContent = 'docs';
  const ph = new Map([
    ['[[C0]]', codeNode],
    ['[[A0]]', linkNode]
  ]);

  context.KCTRenderer.applyBlockTranslation(
    {
      el: block,
      key: 'k_tok',
      text: 'Check fn() and docs now.',
      zh: '查看 ［［c0］］ 與 【【a0】】文件【【/a0】】。',
      placeholders: ph,
      typo: { fontFamily: 'Georgia', fontSize: 16, lineHeight: 24, lineHeightRatio: 1.5, isSerif: true }
    },
    { targetLang: 'zh-TW', displayMode: 'replace', typographyMatch: 'native' },
    { elementState: new WeakMap() }
  );

  const transWrapper = block.querySelector('[data-kct-ui="trans"]');
  assert.ok(transWrapper, 'Rendered translation container despite fullwidth/lowercase LLM tokens');
  assert.match(transWrapper.textContent, /fn\(\)/);
  assert.ok(transWrapper.querySelector('a'), 'Preserved nested link element from 【【a0】】');
});

test('site-analyzer excludes any [contenteditable] except [contenteditable="false"]', () => {
  const { context, body, MockElement } = createDomSandbox();
  const main = new MockElement('main');
  const editablePlain = new MockElement('div');
  editablePlain.setAttribute('contenteditable', 'plaintext-only');
  const pInsidePlain = new MockElement('p');
  pInsidePlain.textContent = 'This editable draft sentence should never be overwritten by translator.';
  editablePlain.appendChild(pInsidePlain);

  const editableFalse = new MockElement('div');
  editableFalse.setAttribute('contenteditable', 'false');
  const pInsideFalse = new MockElement('p');
  pInsideFalse.textContent = 'This read-only article paragraph inside contenteditable=false must be translated.';
  editableFalse.appendChild(pInsideFalse);

  main.append(editablePlain, editableFalse);
  body.appendChild(main);

  const roots = context.KCTSiteAnalyzer.findContentRoots('course');
  const collected = context.KCTSiteAnalyzer.collectUniversalCandidateElements(roots, 'course', new WeakMap());
  assert.equal(collected.includes(pInsidePlain), false);
  assert.equal(collected.includes(pInsideFalse), true);
});

test('content.js circuit breaker halts retries on HTTP 401 and resets on explicit TRANSLATE_NOW', async () => {
  const syncEnv = createDomSandbox({
    pageUrl: 'https://example.com/article',
    storageInit: {
      kct_settings_v1: {
        enabled: true,
        providerId: 'openai',
        protocol: 'openai',
        baseUrl: 'https://api.openai.com/v1',
        apiKey: 'sk-test-valid',
        model: 'gpt-4o-mini',
        streamTranslation: true
      }
    }
  });
  const main = new syncEnv.MockElement('main');
  const p1 = new syncEnv.MockElement('p');
  p1.textContent = 'First paragraph that triggers a fatal HTTP 401 authentication error immediately.';
  const p2 = new syncEnv.MockElement('p');
  p2.textContent = 'Second paragraph waiting behind it should be released when halted.';
  main.append(p1, p2);
  syncEnv.body.appendChild(main);

  let streamCalls = 0;
  let force401 = true;
  syncEnv.setPortHandler((msg, emit) => {
    if (msg.type === 'TRANSLATE_STREAM') {
      streamCalls += 1;
      if (force401) {
        emit({ type: 'ERROR', requestId: msg.requestId, errorCode: 'HTTP_401', error: 'HTTP 401: Invalid API key' });
      } else {
        for (const it of msg.items || []) {
          emit({ type: 'ITEM', requestId: msg.requestId, key: it.key, zh: `譯文:${it.text}`, cached: false });
        }
        emit({ type: 'DONE', requestId: msg.requestId, translatedCount: (msg.items || []).length });
      }
    }
  });

  try {
    syncEnv.loadContentScript();
    await new Promise((r) => setTimeout(r, 40));

    const startRes = await syncEnv.triggerContentMessage({ type: 'KCT_COMMAND', action: 'TRANSLATE_NOW' });
    assert.equal(startRes?.ok, true, `TRANSLATE_NOW succeeded: ${JSON.stringify(startRes)}`);
    await new Promise((r) => setTimeout(r, 120));
    const callsAfter401 = streamCalls;
    assert.equal(callsAfter401, 1, 'Triggered stream once before halting on 401');

    // MutationObserver adding a new paragraph must NOT trigger another API call while haltedByError=true
    const p3 = new syncEnv.MockElement('p');
    p3.textContent = 'Dynamically appended paragraph while halted should not fire API call.';
    main.appendChild(p3);
    syncEnv.triggerMutations([p3]);
    await new Promise((r) => setTimeout(r, 380));
    assert.equal(streamCalls, callsAfter401, 'Circuit breaker prevented passive MutationObserver retry storm');

    // Explicit TRANSLATE_NOW resets circuit breaker
    force401 = false;
    await syncEnv.triggerContentMessage({ type: 'KCT_COMMAND', action: 'TRANSLATE_NOW' });
    await new Promise((r) => setTimeout(r, 120));
    assert.ok(streamCalls > callsAfter401, 'Explicit TRANSLATE_NOW reset circuit breaker');
  } finally {
    syncEnv.dispose();
  }
});

test('tryImportMobileSyncHash imports #nr_sync only on trusted GitHub Pages PWA origin', async () => {
  const payload = Buffer.from(JSON.stringify({
    p: 'openai',
    r: 'openai',
    k: 'sk-trusted-sync-999',
    m: 'gpt-4o-mini',
    l: 'zh-TW'
  })).toString('base64url');

  const untrusted = createDomSandbox({ pageUrl: `https://evil.example.com/#nr_sync=${payload}` });
  untrusted.loadContentScript();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(untrusted.store.kct_settings_v1, undefined, 'Untrusted origin never imports #nr_sync');

  try {
    const trusted = createDomSandbox({ pageUrl: `https://chih-kai-wang.github.io/native-read/#nr_sync=${payload}` });
    try {
      trusted.loadContentScript();
      await new Promise((r) => setTimeout(r, 30));
      assert.equal(trusted.store.kct_settings_v1?.apiKey, 'sk-trusted-sync-999', 'Trusted PWA origin imported #nr_sync');
    } finally {
      trusted.dispose();
    }
  } finally {
    untrusted.dispose();
  }
});

test('background-tab storage.onChanged defers re-translation until tab becomes visible and skips no-op reverts', async () => {
  const baseSettings = {
    settingsSchemaVersion: 6,
    enabled: true,
    scope: 'course',
    targetLang: 'zh-TW',
    customTargetLang: '',
    translateCodeComments: true,
    customGlossary: '',
    lazyViewport: false,
    providerId: 'openai',
    protocol: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    apiKey: 'sk-visibility-test-1',
    model: 'gpt-4o-mini',
    streamTranslation: true
  };

  const env = createDomSandbox({
    pageUrl: 'https://example.com/paper',
    storageInit: { kct_settings_v1: { ...baseSettings } }
  });
  const main = new env.MockElement('main');
  const p1 = new env.MockElement('p');
  p1.textContent = 'First sentence requiring translation while tab visibility transitions occur.';
  main.appendChild(p1);
  env.body.appendChild(main);

  let streamCalls = 0;
  env.setPortHandler((msg, emit) => {
    if (msg.type === 'TRANSLATE_STREAM') {
      streamCalls += 1;
      for (const it of msg.items || []) {
        emit({ type: 'ITEM', requestId: msg.requestId, key: it.key, zh: `譯文_${streamCalls}:${it.text}`, cached: false });
      }
      emit({ type: 'DONE', requestId: msg.requestId, translatedCount: (msg.items || []).length });
    }
  });

  try {
    env.loadContentScript();
    await new Promise((r) => setTimeout(r, 30));

    // 1. Initial active translation
    await env.triggerContentMessage({ type: 'KCT_COMMAND', action: 'TRANSLATE_NOW' });
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(streamCalls, 1, 'Initial active translation fires 1 stream call');

    // 2. While tab is hidden, storage changes targetLang to 'ja' -> ZERO calls
    env.document.hidden = true;
    env.triggerStorageChange({ ...baseSettings, targetLang: 'ja' });
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(streamCalls, 1, 'Hidden tab fires ZERO API calls when storage changes');

    // 3. Storage reverts to 'zh-TW' before tab becomes visible -> restoring visibility fires ZERO redundant calls
    env.triggerStorageChange({ ...baseSettings, targetLang: 'zh-TW' });
    env.document.hidden = false;
    env.triggerVisibilityChange();
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(streamCalls, 1, 'Reverted settings while hidden skip redundant re-translation on visibility restore');

    // 4. Hidden change to 'ja' followed by returning to tab DOES trigger re-translation
    env.document.hidden = true;
    env.triggerStorageChange({ ...baseSettings, targetLang: 'ja' });
    await new Promise((r) => setTimeout(r, 60));
    assert.equal(streamCalls, 1, 'Still zero calls while hidden');

    env.document.hidden = false;
    env.triggerVisibilityChange();
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(streamCalls, 2, 'Triggers deferred re-translation once tab becomes visible again');
  } finally {
    env.dispose();
  }
});

// ---------------------------------------------------------
// Page lifecycle: navigation, retries, page-side changes
// ---------------------------------------------------------
const BASE_SETTINGS = {
  settingsSchemaVersion: 6,
  enabled: true,
  scope: 'course',
  targetLang: 'zh-TW',
  displayMode: 'replace',
  lazyViewport: false,
  providerId: 'openai',
  protocol: 'openai',
  baseUrl: 'https://api.openai.com/v1',
  apiKey: 'sk-lifecycle-test',
  model: 'gpt-4o-mini',
  streamTranslation: true
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// `reply(msg, emit, n)` answers the n-th TRANSLATE_STREAM request; the default translates everything.
async function startPage(texts, reply, settings = {}) {
  const env = createDomSandbox({ storageInit: { kct_settings_v1: { ...BASE_SETTINGS, ...settings } } });
  const main = new env.MockElement('main');
  env.body.appendChild(main);
  const addParagraph = (text) => {
    const p = new env.MockElement('p');
    p.textContent = text;
    main.appendChild(p);
    return p;
  };
  const translateAll = (msg, emit) => {
    for (const it of msg.items) emit({ type: 'ITEM', requestId: msg.requestId, key: it.key, zh: `譯文:${it.text}` });
    emit({ type: 'DONE', requestId: msg.requestId });
  };
  const requests = [];
  env.setPortHandler((msg, emit) => {
    if (msg.type !== 'TRANSLATE_STREAM') return;
    requests.push(msg.items.map((it) => it.text));
    (reply || translateAll)(msg, emit, requests.length, translateAll);
  });
  const paragraphs = texts.map(addParagraph);
  env.loadContentScript();
  await sleep(20);
  const command = (action, extra = {}) => env.triggerContentMessage({ type: 'KCT_COMMAND', action, ...extra });
  await command('TRANSLATE_NOW');
  await sleep(60);
  return { env, main, addParagraph, translateAll, requests, paragraphs, command };
}
const isTranslated = (el) => Boolean(el.querySelector('[data-kct-ui="trans"]'));

test('client-side navigation re-queues abandoned blocks and never cancels the new page', async () => {
  // First request is never answered: its blocks are in flight when the page navigates.
  const page = await startPage(['Paragraph of the first article in English.'], (msg, emit, n, translateAll) => {
    if (n > 1) translateAll(msg, emit);
  });
  try {
    page.env.location.pathname = '/second';
    const added = page.addParagraph('Paragraph of the second article in English.');
    page.env.triggerMutations([added]);
    // The service worker sends TRANSLATE_NOW before the debounced scan notices the new path.
    await page.command('TRANSLATE_NOW');
    await sleep(450);
    assert.ok(isTranslated(added), 'new page is translated');
    assert.ok(isTranslated(page.paragraphs[0]), 'a block kept across the navigation is translated too');
    assert.equal(page.requests.length, 2, 'the pending scan does not cancel and resend the new page');
  } finally {
    page.env.dispose();
  }
});

test('blocks cancelled without a navigation (pagehide, provider change) go back into the pool', async () => {
  const page = await startPage(['Paragraph that is in flight while the page is hidden.'], (msg, emit, n, translateAll) => {
    if (n > 1) translateAll(msg, emit);
  });
  try {
    page.env.triggerWindowEvent('pagehide');
    await sleep(20);
    page.env.triggerWindowEvent('pageshow', { persisted: true });
    await sleep(500);
    assert.ok(isTranslated(page.paragraphs[0]));
    assert.equal(page.requests.length, 2);
  } finally {
    page.env.dispose();
  }
});

test('a navigation after a fatal error lifts the circuit breaker', async () => {
  const page = await startPage(['Paragraph that fails with a rate limit error.'], (msg, emit, n, translateAll) => {
    if (n === 1) emit({ type: 'ERROR', requestId: msg.requestId, errorCode: 'HTTP_429', error: 'HTTP 429' });
    else translateAll(msg, emit);
  });
  try {
    page.env.location.pathname = '/second';
    const added = page.addParagraph('Paragraph of the second article in English.');
    page.env.triggerMutations([added]);
    await sleep(450);
    assert.ok(isTranslated(added));
  } finally {
    page.env.dispose();
  }
});

test('failing blocks are not resent forever by DOM changes', async () => {
  const cases = [
    ['HTTP_402', (msg, emit) => emit({ type: 'ERROR', requestId: msg.requestId, errorCode: 'HTTP_402', error: 'HTTP 402: Insufficient Balance' }), 1],
    ['HTTP_500', (msg, emit) => emit({ type: 'ERROR', requestId: msg.requestId, errorCode: 'HTTP_500', error: 'HTTP 500' }), 2],
    ['missing items', (msg, emit) => emit({ type: 'DONE', requestId: msg.requestId }), 2]
  ];
  await Promise.all(cases.map(async ([name, reply, expected]) => {
    const page = await startPage(['Paragraph whose translation keeps failing here.'], reply);
    try {
      for (let i = 0; i < 4; i++) {
        page.env.triggerMutations([new page.env.MockElement('i')]);
        await sleep(380);
      }
      assert.equal(page.requests.length, expected, name);
      await page.command('TRANSLATE_NOW');
      await sleep(60);
      assert.equal(page.requests.length, expected + 1, `${name}: an explicit command tries again`);
    } finally {
      page.env.dispose();
    }
  }));
});

test('constant DOM changes cannot postpone the scan forever', async () => {
  const page = await startPage(['Paragraph that is translated at once.']);
  try {
    await sleep(2450); // the follow-up scans after activation would hide the problem
    const added = page.addParagraph('Comment that loads while a ticker is running.');
    for (let i = 0; i < 15; i++) {
      page.env.triggerMutations([new page.env.MockElement('i')]);
      await sleep(100);
    }
    assert.ok(isTranslated(added));
  } finally {
    page.env.dispose();
  }
});

test('text changed by the page is translated again, before and after rendering', async () => {
  let answerFirst;
  const page = await startPage(['Old text that is being translated right now.'], (msg, emit, n, translateAll) => {
    if (n === 1) answerFirst = () => translateAll(msg, emit);
    else translateAll(msg, emit);
  });
  const [p] = page.paragraphs;
  const shown = () => p.querySelector('[data-kct-ui="trans"]')?.textContent;
  try {
    p.textContent = 'New text that replaced the old one meanwhile.';
    answerFirst();
    await sleep(30);
    assert.equal(shown(), undefined, 'the translation of the old text is not applied');
    await sleep(1500);
    assert.equal(shown(), '譯文:New text that replaced the old one meanwhile.');

    const textNode = p.querySelector('[data-kct-ui="orig"]').children[0];
    textNode.nodeValue = textNode.textContent = 'Third version of this very paragraph.';
    page.env.triggerRecords([{ type: 'characterData', target: textNode }]);
    assert.equal(shown(), undefined, 'the outdated translation is taken off at once');
    await sleep(1500);
    assert.equal(shown(), '譯文:Third version of this very paragraph.');
    page.env.triggerRecords([{ type: 'childList', target: p, addedNodes: [], removedNodes: [] }]);
    assert.ok(shown(), 'our own DOM changes do not count as a page change');
  } finally {
    page.env.dispose();
  }
});

test('replacing <body> and overwriting <html class> keep the translation working', async () => {
  const page = await startPage(['Paragraph on the first Turbo page here.']);
  const { env } = page;
  const root = env.document.documentElement;
  const connect = (el, on) => { el.isConnected = on; for (const c of el.children) if (c.nodeType === 1) connect(c, on); };
  try {
    assert.ok(env.observeCalls.some(({ target, options }) => target === root && options.childList && options.subtree && options.characterData));
    const host = env.body.children.find((c) => c.id === 'kct-widget-host');
    connect(host, false);
    host.remove();
    env.triggerMutations([page.addParagraph('Paragraph on the second Turbo page here.')]);
    await sleep(450);
    assert.ok(env.body.children.some((c) => c.id === 'kct-widget-host'), 'the control bar is back');

    root.className = 'theme-dark';
    env.triggerRecords([{ type: 'attributes', attributeName: 'class', target: root }]);
    await sleep(20);
    assert.ok(root.classList.contains('kct-mode-replace'));
    assert.ok(root.classList.contains('theme-dark'));
  } finally {
    env.dispose();
  }
});

test('content that arrives in a hidden tab waits for the pending language change', async () => {
  const page = await startPage(['Paragraph that is translated before the switch.']);
  const { env } = page;
  try {
    env.document.hidden = true;
    env.triggerStorageChange({ ...BASE_SETTINGS, targetLang: 'ja' });
    const added = page.addParagraph('Paragraph that arrives while the tab is hidden.');
    env.triggerMutations([added]);
    await sleep(450);
    assert.equal(page.requests.length, 1);

    env.document.hidden = false;
    env.triggerVisibilityChange();
    await sleep(80);
    assert.deepEqual([...page.requests[1]].sort(), [added, page.paragraphs[0]].map((el) => el.querySelector('[data-kct-ui="orig"]').textContent).sort());

    // A change that needs no re-translation must not swallow the new content either.
    env.document.hidden = true;
    env.triggerStorageChange({ ...BASE_SETTINGS, targetLang: 'ja', displayMode: 'bilingual' });
    const later = page.addParagraph('Paragraph that arrives during a display change.');
    env.triggerMutations([later]);
    await sleep(400);
    env.document.hidden = false;
    env.triggerVisibilityChange();
    await sleep(80);
    assert.ok(isTranslated(later));
  } finally {
    env.dispose();
  }
});

test('an image translation is dropped when the page was restored or the image changed', async () => {
  const page = await startPage(['Paragraph next to the image.']);
  const { env } = page;
  let answer;
  env.setImageHandler(() => new Promise((resolve) => {
    answer = () => resolve({ ok: true, blocks: [{ xmin: 0, ymin: 0, xmax: 500, ymax: 200, text: '圖片譯文' }] });
  }));
  const img = new env.MockElement('img');
  img.setAttribute('src', 'https://example.com/a.png');
  page.main.appendChild(img);
  const overlays = () => env.document.querySelectorAll('.kct-img-overlay-layer').length;
  const translateImage = async (meanwhile) => {
    const done = page.command('TRANSLATE_IMAGE', { srcUrl: '' });
    await sleep(10);
    await meanwhile();
    answer();
    await done;
  };
  try {
    for (const fn of env.docListeners('contextmenu')) fn({ target: img });
    await translateImage(() => img.setAttribute('src', 'https://example.com/b.png'));
    assert.equal(overlays(), 0, 'carousel moved on');
    await translateImage(() => page.command('CLEAR_PAGE'));
    assert.equal(overlays(), 0, 'page was restored');
    await translateImage(() => {});
    assert.equal(overlays(), 1);
    img.setAttribute('src', 'https://example.com/c.png');
    env.triggerRecords([{ type: 'attributes', attributeName: 'src', target: img }]);
    assert.equal(overlays(), 0, 'carousel moved on after the translation');
  } finally {
    env.dispose();
  }
});

test('#nr_sync never replaces credentials that are already saved', async () => {
  const run = async (stored, payload) => {
    const hash = Buffer.from(JSON.stringify(payload)).toString('base64url');
    const env = createDomSandbox({
      pageUrl: `https://chih-kai-wang.github.io/native-read/#nr_sync=${hash}`,
      storageInit: stored ? { kct_settings_v1: stored } : {}
    });
    try {
      env.loadContentScript();
      await sleep(30);
      return { settings: env.store.kct_settings_v1, hash: env.location.hash };
    } finally {
      env.dispose();
    }
  };
  const evil = { p: 'openai', r: 'openai', u: 'https://evil.example/v1', k: 'sk-attacker', m: 'x' };
  const kept = await run({ ...BASE_SETTINGS }, evil);
  assert.equal(kept.settings.apiKey, BASE_SETTINGS.apiKey);
  assert.equal(kept.settings.baseUrl, BASE_SETTINGS.baseUrl);
  assert.match(kept.hash, /nr_sync=/, 'the link stays for the confirmation step');
  assert.equal((await run({ ...BASE_SETTINGS }, { ...evil, k: BASE_SETTINGS.apiKey })).settings.baseUrl, BASE_SETTINGS.baseUrl, 'same key, other host');
  assert.equal((await run({ ...BASE_SETTINGS, apiKey: '', providerProfiles: { gemini: { apiKey: 'g-key' } } }, evil)).settings.apiKey, '', 'a key saved for another provider counts');

  const same = await run({ ...BASE_SETTINGS }, { p: 'openai', r: 'openai', u: `${BASE_SETTINGS.baseUrl}/`, k: BASE_SETTINGS.apiKey, m: 'gpt-new' });
  assert.equal(same.settings.model, 'gpt-new', 'the same credentials may update the model');
  assert.equal((await run(null, evil)).settings.apiKey, 'sk-attacker', 'first-time setup needs no confirmation');
});

test('Monaco comments show up after a slow answer and are retried after a failure', async () => {
  let mode = 'error';
  const page = await startPage([], (msg, emit, n, translateAll) => {
    if (mode === 'error') emit({ type: 'ERROR', requestId: msg.requestId, errorCode: 'NO_API_KEY', error: 'API Key' });
    else translateAll(msg, emit);
  });
  const { env } = page;
  const add = (parent, tag, cls) => {
    const node = new env.MockElement(tag);
    node.className = cls;
    parent.appendChild(node);
    return node;
  };
  const editor = add(page.main, 'div', 'monaco-editor');
  const line = add(add(add(editor, 'div', 'lines-content'), 'div', 'view-lines'), 'div', 'view-line');
  add(line, 'span', 'mtk1').textContent = '// Compute the running total of orders';
  try {
    await page.command('TRANSLATE_NOW');
    await sleep(60);
    assert.equal(page.requests.length, 1);
    mode = 'ok';
    await page.command('TRANSLATE_NOW');
    await sleep(60);
    assert.equal(page.requests.length, 2, 'the failed comment is sent again');
    assert.equal(editor.querySelectorAll('[data-kct-ui="monaco-comment"]').length, 1);
    assert.equal(line.hasAttribute('data-kct-comment-trans'), false);
  } finally {
    env.dispose();
  }
});
