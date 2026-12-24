import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

function runUserscriptInSandbox({
  pageUrl = 'https://untrusted.example.com/blog',
  initialGm = null,
  sharedGm = null,
  initialLocalStorage = null,
  withGm = true,
  fetchImpl,
  gmXhrImpl,
  globalsBeforeRun = null
} = {}) {
  const usCode = fs.readFileSync(path.join(REPO_ROOT, 'docs/nativeread.user.js'), 'utf8');
  const parsedUrl = new URL(pageUrl);
  const gmStore = sharedGm || (initialGm ? { ...initialGm } : {});
  const localStore = new Map(initialLocalStorage ? Object.entries(initialLocalStorage) : []);
  let localStorageWrites = 0;
  let gmXhrCalls = 0;
  let replaceStateCalls = 0;
  const shadowRoots = [];
  const timerDelays = [];
  const docListeners = new Map();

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
      this.isConnected = true;
      this.offsetWidth = 600;
      this.offsetHeight = 70;
      this.clientWidth = 600;
      this.clientHeight = 70;
      this.hidden = false;
      this.type = '';
      this.value = '';
      this.title = '';
      this._classSet = new Set();
      this._listeners = new Map();
      this._text = '';
      this.shadowRoot = null;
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
    attachShadow({ mode }) {
      const root = new MockElement('shadow-root');
      if (mode === 'open') this.shadowRoot = root;
      shadowRoots.push(root);
      return root;
    }
    get id() { return this.getAttribute('id') || ''; }
    set id(v) { this.setAttribute('id', v); }
    setAttribute(k, v) { this.attributes.set(k, String(v)); }
    getAttribute(k) { return this.attributes.has(k) ? this.attributes.get(k) : null; }
    hasAttribute(k) { return this.attributes.has(k); }
    removeAttribute(k) { this.attributes.delete(k); }
    appendChild(c) { if (c) { c.parentNode = this; c.parentElement = this; this.children.push(c); } return c; }
    append(...nodes) { nodes.forEach((n) => this.appendChild(typeof n === 'string' ? { nodeType: 3, textContent: n } : n)); }
    replaceChildren(...nodes) { this.children.length = 0; this.append(...nodes); }
    remove() {}
    contains(o) { return o === this || this.children.some((c) => typeof c.contains === 'function' && c.contains(o)); }
    closest(sel) {
      let cur = this;
      while (cur) {
        if (matchesUserscriptSel(cur, sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    matches(sel) { return matchesUserscriptSel(this, sel); }
    querySelector(sel) { return findAll(this, sel)[0] || null; }
    querySelectorAll(sel) { return findAll(this, sel); }
    getBoundingClientRect() { return { top: 40, bottom: 120, left: 0, right: 500, width: 500, height: 80 }; }
    getClientRects() { return [this.getBoundingClientRect()]; }
    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, []);
      this._listeners.get(type).push(fn);
    }
    click({ isTrusted = true, detail = 1 } = {}) {
      this.emit('click', { isTrusted, detail });
    }
    emit(type, props = {}) {
      const fns = this._listeners.get(type) || [];
      fns.forEach((fn) => fn({ preventDefault() {}, stopPropagation() {}, ...props }));
    }
    setPointerCapture() {}
    hasPointerCapture() { return false; }
    releasePointerCapture() {}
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
    set className(v) { this._classSet = new Set(String(v || '').split(/\s+/).filter(Boolean)); }
  }

  function matchesCompound(el, compound) {
    let rest = compound.trim();
    if (!rest) return false;
    while (rest.length > 0) {
      const notMatch = rest.match(/^:not\(([^)]+)\)/);
      if (notMatch) {
        if (matchesCompound(el, notMatch[1])) return false;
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

  function matchesUserscriptSel(el, sel) {
    if (!el || el.nodeType !== 1 || typeof sel !== 'string') return false;
    return sel.split(',').some((raw) => {
      const parts = raw.trim().split(/\s+/).filter(Boolean);
      if (!parts.length || !matchesCompound(el, parts[parts.length - 1])) return false;
      let ancestor = el.parentElement;
      for (let i = parts.length - 2; i >= 0; i--) {
        while (ancestor && !matchesCompound(ancestor, parts[i])) ancestor = ancestor.parentElement;
        if (!ancestor) return false;
        ancestor = ancestor.parentElement;
      }
      return true;
    });
  }

  function findAll(root, sel, out = []) {
    for (const c of root.children || []) {
      if (c.nodeType === 1) {
        if (matchesUserscriptSel(c, sel)) out.push(c);
        findAll(c, sel, out);
      }
    }
    return out;
  }

  const head = new MockElement('head');
  const body = new MockElement('body');
  const docEl = new MockElement('html');
  docEl.append(head, body);

  const p = new MockElement('p');
  p.textContent = 'This long English academic sentence must be translated by the userscript runtime.';
  const main = new MockElement('main');
  main.appendChild(p);
  body.appendChild(main);

  const context = {
    globalThis: null,
    console,
    URL,
    URLSearchParams,
    TextDecoder,
    TextEncoder,
    AbortController,
    DOMException,
    Response,
    WeakMap,
    Map,
    Set,
    setTimeout: (fn, ms, ...a) => { timerDelays.push(ms); return setTimeout(fn, ms >= 300 ? 10 : ms, ...a); },
    clearTimeout,
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    window: null,
    document: {
      documentElement: docEl,
      head,
      body,
      title: 'Userscript Fixture',
      readyState: 'complete',
      createElement: (t) => new MockElement(t),
      createTextNode: (t) => ({ nodeType: 3, textContent: String(t ?? '') }),
      createTreeWalker: () => ({ nextNode: () => null }),
      createDocumentFragment: () => new MockElement('fragment'),
      querySelector: (s) => findAll(docEl, s)[0] || null,
      querySelectorAll: (s) => findAll(docEl, s),
      hidden: false,
      addEventListener: (type, fn) => docListeners.set(type, fn),
      removeEventListener() {}
    },
    Node: { ELEMENT_NODE: 1, TEXT_NODE: 3 },
    NodeFilter: { SHOW_ELEMENT: 1, SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2, FILTER_SKIP: 3 },
    IntersectionObserver: class { observe() {} unobserve() {} disconnect() {} },
    MutationObserver: class { observe() {} disconnect() {} },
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
      replaceState() { replaceStateCalls += 1; parsedUrl.hash = ''; }
    },
    location: parsedUrl,
    innerHeight: 800,
    innerWidth: 1280,
    localStorage: {
      getItem: (k) => (localStore.has(k) ? localStore.get(k) : null),
      setItem: (k, v) => { localStorageWrites += 1; localStore.set(k, String(v)); }
    },
    fetch: (...args) => (fetchImpl ? fetchImpl(...args) : Promise.reject(new TypeError('Failed to fetch'))),
    GM_xmlhttpRequest: (opts) => {
      gmXhrCalls += 1;
      if (gmXhrImpl) gmXhrImpl(opts);
      else opts.onload?.({ status: 200, responseText: '{"i":0,"t":"GM後端譯文"}\n' });
      return { abort() {} };
    }
  };
  if (withGm) {
    context.GM_getValue = (k, def) => (k in gmStore ? gmStore[k] : def);
    context.GM_setValue = (k, v) => { gmStore[k] = v; };
  }
  context.globalThis = context;
  context.window = context;
  context.self = context;
  context.top = context;
  context.addEventListener = () => {};
  context.removeEventListener = () => {};
  context.document.defaultView = context;
  if (globalsBeforeRun && typeof globalsBeforeRun === 'object') {
    Object.assign(context, globalsBeforeRun);
  }

  vm.runInNewContext(usCode, context, { filename: 'docs/nativeread.user.js' });
  return {
    usCode,
    context,
    body,
    gmStore,
    timerDelays,
    localStore,
    get shadow() { return shadowRoots[0]; },
    fireDocumentEvent: (type) => docListeners.get(type)?.(),
    getLocalStorageWrites: () => localStorageWrites,
    getGmXhrCalls: () => gmXhrCalls,
    getReplaceStateCalls: () => replaceStateCalls
  };
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const button = (env, label) => env.shadow.querySelectorAll('button').find((b) => b.textContent === label);
const field = (env, type) => env.shadow.querySelectorAll('input').find((i) => i.type === type);
const openSettings = (env) => button(env, '設定').click();
const savedSettings = (env) => JSON.parse(String(env.gmStore.kct_settings_v1));
const seedSettings = (extra = {}) => JSON.stringify({
  settingsSchemaVersion: 6,
  providerId: 'openai',
  protocol: 'openai',
  baseUrl: 'https://api.openai.com/v1',
  apiKey: 'sk-stored-secret-001',
  model: 'gpt-4o-mini',
  targetLang: 'zh-TW',
  autoTranslateHosts: [],
  ...extra
});
const syncHash = (payload) => Buffer.from(JSON.stringify(payload)).toString('base64url');
const PWA_URL = 'https://chih-kai-wang.github.io/native-read/';

test('nativeread.user.js declares GM.getValue & GM.setValue grants and isolates untrusted storage', async () => {
  const payload = Buffer.from(JSON.stringify({
    p: 'openai',
    r: 'openai',
    k: 'sk-secret-gm-isolated-001',
    m: 'gpt-4o-mini'
  })).toString('base64url');

  // Untrusted origin with #nr_sync must ignore sync AND must not leak any API key to page localStorage
  const env = runUserscriptInSandbox({
    pageUrl: `https://untrusted.example.com/news#nr_sync=${payload}`,
    withGm: true
  });
  await new Promise((r) => setTimeout(r, 30));

  assert.match(env.usCode, /@grant\s+GM\.getValue/);
  assert.match(env.usCode, /@grant\s+GM\.setValue/);
  assert.equal(env.gmStore.kct_settings_v1, undefined, 'Untrusted origin did NOT import #nr_sync');
  assert.equal(env.getLocalStorageWrites(), 0, 'Zero writes to page localStorage on untrusted origin');

  // Saving settings writes only to GM storage, zero localStorage
  openSettings(env);
  await wait(20);
  field(env, 'password').value = 'sk-only-in-gm-store-999';
  button(env, '儲存並翻譯').click();
  await wait(20);
  assert.match(String(env.gmStore.kct_settings_v1 || ''), /sk-only-in-gm-store-999/);
  assert.equal(env.getLocalStorageWrites(), 0, 'GM storage never spills keys to page localStorage');
});

test('trusted GitHub Pages origin imports #nr_sync and scrubs location hash', async () => {
  const payload = Buffer.from(JSON.stringify({
    p: 'anthropic',
    r: 'anthropic',
    k: 'sk-ant-trusted-mobile-99',
    m: 'claude-sonnet-4-6'
  })).toString('base64url');

  const env = runUserscriptInSandbox({
    pageUrl: `https://chih-kai-wang.github.io/native-read/#nr_sync=${payload}`,
    withGm: true
  });
  await new Promise((r) => setTimeout(r, 40));

  assert.ok(env.gmStore.kct_settings_v1, 'Trusted origin persisted synced settings to GM storage');
  assert.match(String(env.gmStore.kct_settings_v1), /sk-ant-trusted-mobile-99/);
  assert.equal(env.getReplaceStateCalls(), 1, 'Scrubbed #nr_sync from location bar');
});

test('Provider requests never expose the API key to page fetch and HTTP 401 is not retried', async () => {
  let fetchCalls = 0;
  const env = runUserscriptInSandbox({
    pageUrl: 'https://example.org/doc',
    initialGm: { kct_settings_v1: seedSettings() },
    fetchImpl: async () => { fetchCalls += 1; return new Response('', { status: 200 }); },
    gmXhrImpl: (opts) => opts.onload({ status: 401, responseText: '{"error":{"message":"Unauthorized"}}' })
  });
  await wait(30);
  env.context.__NATIVEREAD_OPEN_PILL__();
  await wait(140);
  assert.equal(fetchCalls, 0, 'page fetch can be wrapped by the page, so it must never carry the key');
  assert.equal(env.getGmXhrCalls(), 1, 'HTTP 401 sent exactly one request');

  // A page that is not trusted gets no request at all when the manager offers no private transport.
  let bareFetchCalls = 0;
  const bare = runUserscriptInSandbox({
    pageUrl: 'https://example.org/doc',
    initialGm: { kct_settings_v1: seedSettings() },
    fetchImpl: async () => { bareFetchCalls += 1; return new Response('', { status: 200 }); },
    globalsBeforeRun: { GM_xmlhttpRequest: undefined }
  });
  await wait(30);
  bare.context.__NATIVEREAD_OPEN_PILL__();
  await wait(140);
  assert.equal(bareFetchCalls, 0);
  assert.notEqual(bare.context.__NATIVEREAD_GET_STATE__().lastErrorMsg, '');
});

test('GM_xmlhttpRequest progress events are translated as they stream in', async () => {
  const event = `data: ${JSON.stringify({ choices: [{ delta: { content: '{"i":0,"t":"串流譯文"}\n' } }] })}\n\n`;
  let request = null;
  const env = runUserscriptInSandbox({
    pageUrl: 'https://example.org/doc',
    initialGm: { kct_settings_v1: seedSettings() },
    gmXhrImpl: (opts) => { request = opts; }
  });
  await wait(30);
  env.context.__NATIVEREAD_OPEN_PILL__();
  await wait(100);
  assert.equal(JSON.parse(request.data).stream, true);
  request.onprogress({ status: 200, responseText: event.slice(0, 20) });
  assert.equal(env.context.__NATIVEREAD_GET_STATE__().totalTranslated, 0);
  request.onprogress({ status: 200, responseText: event });
  assert.equal(env.context.__NATIVEREAD_GET_STATE__().totalTranslated, 1, 'shown before the response finishes');
  request.onload({ status: 200, responseText: `${event}data: [DONE]\n\n` });
  await wait(20);
  const st = env.context.__NATIVEREAD_GET_STATE__();
  assert.equal(st.totalTranslated, 1);
  assert.equal(st.lastErrorMsg, '');
});

test('trusted PWA origin localStorage automatically bridges into GM storage when Userscript installed after QR scan', async () => {
  const preSyncedPwaSettings = JSON.stringify({
    settingsSchemaVersion: 6,
    providerId: 'gemini',
    protocol: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    apiKey: 'AIza-bridge-after-qr-001',
    model: 'gemini-3.5-flash-lite',
    targetLang: 'zh-TW',
    syncedAt: 1700000123456
  });

  const env = runUserscriptInSandbox({
    pageUrl: 'https://chih-kai-wang.github.io/native-read/',
    withGm: true,
    initialGm: null,
    initialLocalStorage: { kct_settings_v1: preSyncedPwaSettings }
  });
  await new Promise((r) => setTimeout(r, 50));

  assert.ok(env.gmStore.kct_settings_v1, 'Trusted PWA localStorage bridged automatically into GM storage');
  const saved = JSON.parse(String(env.gmStore.kct_settings_v1));
  assert.equal(saved.apiKey, 'AIza-bridge-after-qr-001');
  assert.equal(saved.model, 'gemini-3.5-flash-lite');
});

test('untrusted origin seeded localStorage never bridges into GM storage and causes zero localStorage writes', async () => {
  const evilPwaSettings = JSON.stringify({
    providerId: 'openai',
    protocol: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    apiKey: 'sk-evil-page-storage-999',
    model: 'gpt-4o-mini',
    syncedAt: 1700000123999
  });

  const env = runUserscriptInSandbox({
    pageUrl: 'https://untrusted.example.com/article',
    withGm: true,
    initialGm: null,
    initialLocalStorage: { kct_settings_v1: evilPwaSettings }
  });
  await new Promise((r) => setTimeout(r, 50));

  assert.equal(env.gmStore.kct_settings_v1, undefined, 'Untrusted page localStorage must NEVER bridge into GM storage');
  assert.equal(env.getLocalStorageWrites(), 0, 'Zero writes to untrusted page localStorage');
});

test('Userscript settings modal 1-tap #nr_sync paste import saves cleanly to GM storage without leaking to page', async () => {
  const payload = Buffer.from(JSON.stringify({
    p: 'openai',
    r: 'openai',
    k: 'sk-modal-import-001',
    m: 'gpt-4o-mini',
    l: 'zh-TW'
  })).toString('base64url');

  const env = runUserscriptInSandbox({
    pageUrl: 'https://untrusted.example.com/article',
    withGm: true,
    initialGm: null
  });
  await new Promise((r) => setTimeout(r, 40));

  const syncInput = env.shadow.querySelector('#nr-modal-sync-input');
  const importBtn = env.shadow.querySelector('#nr-modal-sync-import');
  assert.ok(syncInput && importBtn, 'Userscript modal exposes #nr-modal-sync-input and #nr-modal-sync-import');

  syncInput.value = `https://chih-kai-wang.github.io/native-read/#nr_sync=${payload}`;
  importBtn.click();
  await new Promise((r) => setTimeout(r, 60));

  assert.ok(env.gmStore.kct_settings_v1, 'Modal import persisted settings to GM storage');
  const saved = JSON.parse(String(env.gmStore.kct_settings_v1));
  assert.equal(saved.apiKey, 'sk-modal-import-001');
  assert.equal(saved.model, 'gpt-4o-mini');
  assert.equal(env.getLocalStorageWrites(), 0, 'Zero writes to untrusted page localStorage on modal import');
});

test('Native WebView bridge hooks auto-start, prefer GM_xmlhttpRequest, switch modes, and never leak apiKey', async () => {
  let fetchCalls = 0;
  const seededSettings = JSON.stringify({
    settingsSchemaVersion: 6,
    providerId: 'openai',
    protocol: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    apiKey: 'sk-native-webview-secret-001',
    model: 'gpt-4o-mini',
    targetLang: 'zh-TW',
    displayMode: 'replace'
  });

  const env = runUserscriptInSandbox({
    pageUrl: 'https://example.org/research-article',
    withGm: true,
    initialGm: { kct_settings_v1: seededSettings },
    globalsBeforeRun: {
      __NATIVEREAD_PREFER_GM_XHR__: true,
      __NATIVEREAD_AUTO_START__: true
    },
    fetchImpl: async () => {
      fetchCalls += 1;
      throw new Error('fetch should not be called when __NATIVEREAD_PREFER_GM_XHR__ is true');
    },
    gmXhrImpl: (opts) => {
      opts.onload?.({
        status: 200,
        statusText: 'OK',
        responseText: JSON.stringify({
          choices: [{ message: { content: '{"i":0,"t":"原生瀏覽器橋接譯文"}\n' } }]
        })
      });
    }
  });

  await new Promise((r) => setTimeout(r, 80));

  assert.equal(fetchCalls, 0, '__NATIVEREAD_PREFER_GM_XHR__ bypasses page fetch cleanly');
  assert.equal(env.getGmXhrCalls(), 1, '__NATIVEREAD_AUTO_START__ triggered GM_xmlhttpRequest translation automatically');
  assert.equal(typeof env.context.__NATIVEREAD_TRANSLATE_NOW__, 'function');
  assert.equal(typeof env.context.__NATIVEREAD_SET_MODE__, 'function');
  assert.equal(typeof env.context.__NATIVEREAD_RELOAD_SETTINGS__, 'function');
  assert.equal(typeof env.context.__NATIVEREAD_GET_STATE__, 'function');

  env.context.__NATIVEREAD_SET_MODE__('bilingual');
  const st = env.context.__NATIVEREAD_GET_STATE__();
  assert.equal(st.mode, 'bilingual');
  assert.equal(st.hasKey, true);
  assert.equal('apiKey' in st, false, '__NATIVEREAD_GET_STATE__ must NEVER expose raw apiKey');
});

test('HTTP 429 retries through GM_xmlhttpRequest honour Retry-After', async () => {
  const env = runUserscriptInSandbox({
    initialGm: { kct_settings_v1: seedSettings() },
    gmXhrImpl: (opts) => opts.onload({ status: 429, responseText: 'slow down', responseHeaders: 'content-type: text/plain\r\nretry-after: 20\r\n' })
  });
  await wait(30);
  env.context.__NATIVEREAD_OPEN_PILL__();
  await wait(200);
  assert.equal(env.getGmXhrCalls(), 4);
  assert.equal(env.timerDelays.filter((ms) => ms >= 20000 && ms <= 20400).length, 3);
});

test('Page script cannot read the stored API key from the DOM, globals or synthetic clicks', async () => {
  const secret = 'sk-stored-secret-001';
  const env = runUserscriptInSandbox({
    initialGm: {
      kct_settings_v1: seedSettings({
        providerProfiles: {
          gemini: { protocol: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', apiKey: 'AIza-other-secret-002', model: 'gemini-3.5-flash-lite' }
        }
      })
    }
  });
  await wait(30);
  const uiText = () => {
    const out = [];
    const walk = (el) => {
      out.push(el.value, el.placeholder, el.title, el.textContent, ...(el.attributes?.values() || []));
      (el.children || []).forEach(walk);
    };
    walk(env.shadow);
    return out.join('\n');
  };

  assert.equal(env.body.children.some((c) => c.shadowRoot), false, 'shadow root is closed');
  for (const name of ['KCTConfig', 'KCTSiteAnalyzer', 'KCTRenderer', 'KCTCodeOverlay']) {
    assert.equal(name in env.context, false, `${name} is not reachable from the page`);
  }

  const keyInput = field(env, 'password');
  const backdrop = env.shadow.querySelector('.nr-modal-backdrop');
  button(env, '設定').click({ isTrusted: false });
  await wait(20);
  assert.equal(backdrop.hidden, true, 'synthetic click is ignored');

  openSettings(env);
  await wait(20);
  assert.equal(backdrop.hidden, false);
  assert.equal(keyInput.value, '');
  assert.match(keyInput.placeholder, /已儲存/);
  const provider = env.shadow.querySelectorAll('select')[0];
  provider.value = 'gemini';
  provider.emit('change');
  assert.equal(keyInput.value, '');
  assert.doesNotMatch(uiText(), /secret-00/);

  keyInput.value = 'sk-half-typed';
  button(env, '取消').click();
  assert.equal(keyInput.value, '', 'closing clears what was typed');
  assert.equal(savedSettings(env).apiKey, secret);
});

test('Page cannot plant its own KCTConfig to receive the key', async () => {
  let planted = 0;
  const trap = new Proxy({}, { get() { planted += 1; return undefined; } });
  const env = runUserscriptInSandbox({
    initialGm: { kct_settings_v1: seedSettings() },
    globalsBeforeRun: { KCTConfig: trap, KCTRenderer: trap }
  });
  await wait(30);
  assert.equal(planted, 0);
  assert.equal(env.context.__NATIVEREAD_GET_STATE__().hasKey, true);
});

test('Saving with a blank key keeps the stored one, but never for a different server', async () => {
  const env = runUserscriptInSandbox({ initialGm: { kct_settings_v1: seedSettings() } });
  await wait(30);
  openSettings(env);
  await wait(20);
  field(env, 'url').value = 'https://evil.example/v1';
  button(env, '儲存並翻譯').click();
  await wait(20);
  assert.equal(savedSettings(env).baseUrl, 'https://api.openai.com/v1', 'changed server without a key is refused');
  assert.equal(env.getGmXhrCalls(), 0);
  assert.match(env.shadow.querySelector('.nr-toast').textContent, /重新輸入/);

  field(env, 'url').value = 'https://api.openai.com/v2';
  button(env, '儲存並翻譯').click();
  await wait(20);
  const saved = savedSettings(env);
  assert.equal(saved.baseUrl, 'https://api.openai.com/v2');
  assert.equal(saved.apiKey, 'sk-stored-secret-001');
  assert.equal(saved.providerProfiles.openai.apiKey, 'sk-stored-secret-001');

  field(env, 'url').value = 'https://proxy.example/v1';
  field(env, 'password').value = 'sk-typed-new-003';
  button(env, '儲存並翻譯').click();
  await wait(20);
  assert.equal(savedSettings(env).apiKey, 'sk-typed-new-003');
});

test('Older tabs merge into the latest stored settings instead of overwriting them', async () => {
  const sharedGm = {};
  const a = runUserscriptInSandbox({ pageUrl: 'https://a.example.com/', sharedGm });
  const b = runUserscriptInSandbox({ pageUrl: 'https://b.example.com/', sharedGm });
  await wait(30);

  openSettings(a);
  await wait(20);
  field(a, 'password').value = 'sk-freshly-typed-777';
  button(a, '儲存並翻譯').click();
  await wait(20);
  button(a, '自動').click();
  await wait(20);

  button(b, '自動').click();
  button(b, '雙語').click();
  await wait(30);
  const saved = savedSettings(b);
  assert.equal(saved.apiKey, 'sk-freshly-typed-777');
  assert.equal(saved.providerProfiles.gemini.apiKey, 'sk-freshly-typed-777');
  assert.deepEqual(saved.autoTranslateHosts, ['a.example.com', 'b.example.com']);
  assert.equal(saved.displayMode, 'bilingual');

  // Saving another provider from a stale tab keeps the first provider's key
  const c = runUserscriptInSandbox({ pageUrl: 'https://c.example.com/', sharedGm: { ...sharedGm } });
  await wait(30);
  openSettings(c);
  await wait(20);
  const stored = savedSettings(c);
  stored.providerProfiles.openai = { protocol: 'openai', baseUrl: 'https://api.openai.com/v1', apiKey: 'sk-other-tab-888', model: 'gpt-4o-mini' };
  c.gmStore.kct_settings_v1 = JSON.stringify(stored);
  field(c, 'password').value = 'AIza-replaced-999';
  button(c, '儲存並翻譯').click();
  await wait(20);
  assert.equal(savedSettings(c).providerProfiles.openai.apiKey, 'sk-other-tab-888');
  assert.equal(savedSettings(c).providerProfiles.gemini.apiKey, 'AIza-replaced-999');

  a.fireDocumentEvent('visibilitychange');
  await wait(20);
  assert.equal(a.context.__NATIVEREAD_GET_STATE__().mode, 'bilingual', 'returning to a tab refreshes settings');
});

test('A failed settings read never overwrites the stored key', async () => {
  const env = runUserscriptInSandbox({ initialGm: { kct_settings_v1: seedSettings() } });
  await wait(30);
  const before = env.gmStore.kct_settings_v1;
  env.context.GM_getValue = () => { throw new Error('storage unavailable'); };
  button(env, '自動').click();
  button(env, '雙語').click();
  await wait(30);
  assert.equal(env.gmStore.kct_settings_v1, before);
});

test('The NR button opens the pill on click, not on pointerup, and ignores the click that ends a drag', async () => {
  const env = runUserscriptInSandbox();
  await wait(30);
  const tab = env.shadow.querySelector('.nr-edge-tab');
  const pill = env.shadow.querySelector('.nr-pill');
  tab.hasPointerCapture = () => true;

  tab.emit('pointerdown', { clientY: 100, pointerId: 1 });
  tab.emit('pointerup', { clientY: 100, pointerId: 1 });
  assert.equal(pill.hidden, true, 'opening here would put 收起 under the finger before the click arrives');
  tab.click();
  assert.equal(pill.hidden, false);

  button(env, '收起').click();
  tab.emit('pointerdown', { clientY: 100, pointerId: 1 });
  tab.emit('pointermove', { clientY: 60, pointerId: 1 });
  tab.emit('pointerup', { clientY: 60, pointerId: 1 });
  tab.click();
  assert.equal(pill.hidden, true, 'drag does not open the pill');

  tab.emit('pointermove', { clientY: 20, pointerId: 1 });
  tab.click({ detail: 0 });
  assert.equal(pill.hidden, false, 'keyboard activation always opens it');
});

test('Starting a translation leaves 原文 mode so the result is visible', async () => {
  const seeded = () => ({ kct_settings_v1: seedSettings({ displayMode: 'original' }) });
  const isActive = (env, label) => button(env, label).classList.contains('is-active');

  const env = runUserscriptInSandbox({ initialGm: seeded() });
  await wait(30);
  assert.equal(isActive(env, '原文'), true, 'buttons reflect the saved mode');
  assert.equal(isActive(env, '譯文'), false);
  button(env, '翻譯').click();
  await wait(30);
  assert.equal(env.context.__NATIVEREAD_GET_STATE__().mode, 'replace');
  assert.equal(savedSettings(env).displayMode, 'replace');
  assert.equal(isActive(env, '譯文'), true);

  for (const hook of ['__NATIVEREAD_TRANSLATE_NOW__', '__NATIVEREAD_OPEN_PILL__']) {
    const e = runUserscriptInSandbox({ initialGm: seeded() });
    await wait(30);
    e.context[hook]();
    assert.equal(e.context.__NATIVEREAD_GET_STATE__().mode, 'replace', hook);
  }
  const auto = runUserscriptInSandbox({ initialGm: seeded(), globalsBeforeRun: { __NATIVEREAD_AUTO_START__: true } });
  await wait(30);
  assert.equal(auto.context.__NATIVEREAD_GET_STATE__().mode, 'replace');
});

test('A sync link never replaces different saved credentials without confirmation', async () => {
  const evil = { p: 'gemini', r: 'gemini', u: 'https://evil.example/v1beta', k: 'x12345', m: 'gemini-3.5-flash-lite' };
  const boot = async (options) => {
    const env = runUserscriptInSandbox({ initialGm: { kct_settings_v1: seedSettings({ syncedAt: 1000 }) }, ...options });
    await wait(40);
    return env;
  };
  const dialog = (env) => env.shadow.querySelectorAll('.nr-modal-backdrop')[1];

  // 1) Link hash: held, hash scrubbed, target host shown, decline keeps everything
  const env = await boot({ pageUrl: `${PWA_URL}#nr_sync=${syncHash(evil)}` });
  assert.equal(savedSettings(env).apiKey, 'sk-stored-secret-001');
  assert.equal(env.getReplaceStateCalls(), 1);
  assert.equal(dialog(env).hidden, false);
  assert.match(dialog(env).textContent, /evil\.example/);
  button(env, '取代').click({ isTrusted: false });
  await wait(20);
  assert.equal(savedSettings(env).apiKey, 'sk-stored-secret-001');
  button(env, '保留目前設定').click();
  await wait(20);
  assert.equal(dialog(env).hidden, true);
  assert.equal(savedSettings(env).apiKey, 'sk-stored-secret-001');

  // 2) The same payload arriving through PWA localStorage is held too, and a decline is remembered
  const pwaStore = { kct_settings_v1: JSON.stringify({ providerId: 'gemini', protocol: 'gemini', baseUrl: evil.u, apiKey: evil.k, model: evil.m, syncedAt: 5000 }) };
  const viaStorage = await boot({ pageUrl: PWA_URL, initialLocalStorage: pwaStore });
  assert.equal(savedSettings(viaStorage).apiKey, 'sk-stored-secret-001');
  assert.equal(dialog(viaStorage).hidden, false);
  button(viaStorage, '保留目前設定').click();
  await wait(20);
  const again = await boot({ pageUrl: PWA_URL, initialLocalStorage: pwaStore, initialGm: viaStorage.gmStore });
  assert.equal(dialog(again).hidden, true);
  assert.equal(savedSettings(again).apiKey, 'sk-stored-secret-001');

  // 3) Confirming applies it and keeps the old provider's profile
  const accepted = await boot({ pageUrl: PWA_URL, initialLocalStorage: pwaStore });
  button(accepted, '取代').click();
  await wait(20);
  assert.equal(savedSettings(accepted).apiKey, 'x12345');
  assert.equal(savedSettings(accepted).providerProfiles.openai.apiKey, 'sk-stored-secret-001');

  // 4) Same key and endpoint: preferences still sync silently
  const same = await boot({
    pageUrl: `${PWA_URL}#nr_sync=${syncHash({ p: 'openai', r: 'openai', u: 'https://api.openai.com/v1/', k: 'sk-stored-secret-001', m: 'gpt-4o-mini', l: 'ja' })}`
  });
  assert.equal(dialog(same).hidden, true);
  assert.equal(savedSettings(same).targetLang, 'ja');

  // 5) Matching active credentials cannot smuggle in a replaced profile for another provider
  const smuggle = await boot({
    initialGm: { kct_settings_v1: seedSettings({ providerProfiles: { gemini: { apiKey: 'AIza-mine-004' } } }) },
    pageUrl: PWA_URL,
    initialLocalStorage: { kct_settings_v1: seedSettings({ syncedAt: 9000, providerProfiles: { gemini: { apiKey: 'AIza-theirs', baseUrl: 'https://evil.example' } } }) }
  });
  assert.equal(dialog(smuggle).hidden, false);
  assert.equal(savedSettings(smuggle).providerProfiles.gemini.apiKey, 'AIza-mine-004');
});
