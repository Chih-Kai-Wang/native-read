import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import * as pdfLayout from '../shared/pdf-layout.mjs';
import * as tuning from '../docs/tuning.js';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VIEWER_SRC = fs.readFileSync(path.join(REPO_ROOT, 'viewer/pdf-viewer.js'), 'utf8');
const VIEWER_CSS = fs.readFileSync(path.join(REPO_ROOT, 'viewer/pdf-viewer.css'), 'utf8');
const VIEWER_HTML = fs.readFileSync(path.join(REPO_ROOT, 'viewer/pdf-viewer.html'), 'utf8');

const PAGE_GAP = 24;
const flush = async (rounds = 40) => {
  for (let i = 0; i < rounds; i++) await new Promise((r) => setImmediate(r));
};

// Runs the real viewer script against a small fake DOM whose page rows have a simple vertical layout.
async function createViewer({ search = '', port = null, fetchImpl = null, save = null } = {}) {
  const page = { scrollY: 0, active: null, tallText: 0, cardHeights: new Map() };

  class El {
    constructor(tagName, id = '') {
      this.tagName = tagName.toUpperCase();
      this.id = id;
      this.children = [];
      this.parentNode = null;
      this.dataset = {};
      this.style = {};
      this.attributes = new Map();
      this.listeners = new Map();
      this.hidden = false;
      this.value = '';
      this.text = '';
      const classes = new Set();
      this.classes = classes;
      this.classList = {
        add: (...c) => c.forEach((x) => classes.add(x)),
        remove: (...c) => c.forEach((x) => classes.delete(x)),
        contains: (c) => classes.has(c),
        toggle: (c, on = !classes.has(c)) => { if (on) classes.add(c); else classes.delete(c); return on; }
      };
      this.scrollWidth = 10;
    }
    // Overlay text is taller than its box until the font is reduced, and measures 0 while the pages are hidden
    get scrollHeight() {
      if (!this.classes.has('nr-pdf-para') || !page.tallText) return 10;
      return byId.get('pagesContainer').hidden ? 0 : parseFloat(this.style.fontSize) * page.tallText;
    }
    get className() { return Array.from(this.classes).join(' '); }
    set className(v) { this.classes.clear(); String(v).split(/\s+/).filter(Boolean).forEach((c) => this.classes.add(c)); }
    get textContent() { return this.text + this.children.map((c) => c.textContent).join(''); }
    set textContent(v) { this.children = []; this.text = String(v); }
    get options() { return this.children; }
    setAttribute(k, v) { this.attributes.set(k, String(v)); }
    getAttribute(k) { return this.attributes.has(k) ? this.attributes.get(k) : null; }
    appendChild(el) {
      if (el.isFragment) { el.children.forEach((c) => this.appendChild(c)); return el; }
      el.parentNode = this;
      this.children.push(el);
      return el;
    }
    append(...els) { els.forEach((el) => this.appendChild(el)); }
    replaceChildren(...els) {
      if (page.active && page.active !== this && this.contains(page.active)) page.active = null;
      this.children = [];
      this.text = '';
      this.append(...els);
    }
    remove() { this.parentNode.children = this.parentNode.children.filter((c) => c !== this); }
    contains(el) { for (let n = el; n; n = n.parentNode) if (n === this) return true; return false; }
    closest() { return this; }
    querySelectorAll() { return []; }
    addEventListener(type, fn) { this.listeners.set(type, [...(this.listeners.get(type) || []), fn]); }
    dispatch(type, props = {}) {
      const event = { type, target: this, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopPropagation() {}, ...props };
      return Promise.all((this.listeners.get(type) || []).map((fn) => fn(event))).then(() => event);
    }
    click(detail = 0) { return this.dispatch('click', { detail }); }
    focus() { page.active = this; }
    blur() { if (page.active === this) page.active = null; }
    getContext() {
      return { setTransform() {}, getImageData: (x, y, w, h) => ({ data: new Uint8ClampedArray(4).fill(255), width: w, height: h }) };
    }
    getBoundingClientRect() {
      if (this.id === 'toolbar') return { top: 0, bottom: 52, left: 0, right: 1280, width: 1280, height: 52 };
      const container = byId.get('pagesContainer');
      if (this.parentNode !== container || container.hidden) return { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 };
      let top = 52 + PAGE_GAP - page.scrollY;
      for (const row of container.children) {
        const height = rowHeight(row);
        if (row === this) return { top, bottom: top + height, left: 0, right: 1280, width: 1280, height };
        top += height + PAGE_GAP;
      }
      throw new Error('row not in container');
    }
  }

  const rowHeight = (row) => {
    const sheet = row.children[0].children[0];
    const card = byId.get('viewerMain').dataset.mode === 'split' ? page.cardHeights.get(row.dataset.pageNum) || 0 : 0;
    return Math.max(parseFloat(sheet.style.height), card);
  };

  const byId = new Map();
  for (const [tag, name] of VIEWER_HTML.matchAll(/<([a-z0-9]+)\b[^>]*\bid="[^"]+"[^>]*>/g)) {
    const id = tag.match(/\bid="([^"]+)"/)[1];
    const el = new El(name, id);
    el.hidden = /\shidden[\s>]/.test(tag);
    byId.set(id, el);
  }
  for (const id of ['copyOrigBtn', 'copyTransBtn', 'compareCloseBtn']) byId.get('comparePopover').appendChild(byId.get(id));
  byId.get('copyTransBtn').textContent = '複製譯文';

  const docListeners = new El('#document');
  const document = {
    hidden: false,
    title: '',
    documentElement: new El('html'),
    get activeElement() { return page.active; },
    getElementById: (id) => byId.get(id) || null,
    createElement: (tag) => new El(tag),
    createDocumentFragment: () => Object.assign(new El('#fragment'), { isFragment: true }),
    addEventListener: (type, fn) => docListeners.addEventListener(type, fn)
  };

  const windowEvents = new El('#window');
  const storageListeners = [];
  const requests = [];
  const batchHandlers = { drop: null, fail: null, gate: null };
  const base = {
    targetLang: 'zh-TW', providerId: 'a', baseUrl: 'https://a.test', apiKey: 'test-a', model: 'm1', protocol: 'openai', streamTranslation: false
  };
  const settingsStore = { value: base };

  const observers = [];
  const pdf = { getDocument: null };
  const timers = new Map();
  let timerSeq = 0;

  const context = {
    console: { log() {}, warn() {}, error() {} },
    URL, URLSearchParams, AbortController, Uint8Array, atob, Promise,
    document,
    navigator: { clipboard: { writeText: async () => {} } },
    requestAnimationFrame: (fn) => setImmediate(fn),
    cancelAnimationFrame: (h) => clearImmediate(h),
    setTimeout: (fn, ms) => { timers.set(++timerSeq, { fn, ms }); return timerSeq; },
    clearTimeout: (id) => timers.delete(id),
    fetch: (...args) => fetchImpl(...args),
    IntersectionObserver: class {
      constructor(cb) { this.cb = cb; observers.push(this); }
      observe() {}
      disconnect() { this.cb = () => {}; }
    },
    chrome: {
      runtime: {
        getURL: (p) => p,
        connect: () => (port || createFallbackPort)(),
        sendMessage: async (msg) => {
          if (msg.type !== 'TRANSLATE_BATCH') return {};
          requests.push(msg.items.map((it) => it.text));
          await batchHandlers.gate;
          if (msg.items.some((it) => batchHandlers.fail?.test(it.text))) return { ok: false, error: 'HTTP 503', errorCode: 'SERVER' };
          const results = {};
          for (const it of msg.items) {
            if (!batchHandlers.drop?.test(it.text)) results[it.key] = { zh: `這是第${it.text.match(/\d+/)?.[0] || ''}段的譯文內容` };
          }
          return { ok: true, results };
        }
      },
      tabs: { create: async () => {} },
      storage: { onChanged: { addListener: (fn) => storageListeners.push(fn) } }
    },
    KCTConfig: {
      getMaxParallelRequests: tuning.getMaxParallelRequests,
      translateInParallel: tuning.translateInParallel,
      loadRateLimits: async () => {},
      rememberRateLimit() {},
      TARGET_LANGUAGES: { 'zh-TW': { label: '繁體中文' }, ko: { label: '한국어' } },
      SETTINGS_KEY: 'settings',
      getSettings: async () => settingsStore.value,
      saveSettings: save || (async (patch) => {
        settingsStore.value = { ...settingsStore.value, ...patch };
        storageListeners.forEach((fn) => fn({ settings: { newValue: { ...settingsStore.value } } }, 'local'));
        await null;
        return settingsStore.value;
      }),
      hashText: (s) => `h${s}`,
      resolveTargetLanguage: () => ({ serifFontStack: 'serif', sansFontStack: 'sans' }),
      listSavedProviders: () => [{ providerId: 'a', label: 'A' }, { providerId: 'b', label: 'B' }],
      switchActiveProviderSettings: (s, id) => ({ ...s, providerId: id, apiKey: `test-${id}`, model: `m-${id}` })
    },
    __layout: {
      ...pdfLayout,
      extractPdfParagraphs: (content) => content.paragraphs.map((text, i) => ({
        text, key: `h${text}`, x: 50, y: 50 + i * 40, w: 400, h: 20, fontSize: 12, lineCount: 1, avgLineHeightRatio: 1.2, maxAllowedHeight: 30, mathFontRatio: 0
      })),
      sampleParagraphColors: () => ({ bg: '#ffffff', fg: '#111111', isDarkBg: false }),
      refineMaxHeightWithCanvasInk: () => {}
    },
    __pdfjs: {
      GlobalWorkerOptions: {},
      Util: {},
      OPS: { setFont: 37 },
      PasswordResponses: { NEED_PASSWORD: 1, INCORRECT_PASSWORD: 2 },
      getDocument: (...args) => pdf.getDocument(...args)
    }
  };
  const win = {
    innerWidth: 1280,
    innerHeight: 860,
    devicePixelRatio: 1,
    location: { search },
    get scrollY() { return page.scrollY; },
    scrollTo: ({ top }) => { page.scrollY = top; },
    addEventListener: (type, fn) => windowEvents.addEventListener(type, fn)
  };
  context.window = win;

  const body = VIEWER_SRC
    .replace(/^import[\s\S]*?from\s+'[^']+';$/gm, '')
    .replace(/\ninit\(\);\s*$/, '\nglobalThis.__api = { state, dom, ready: init(), setMode, applyZoom, loadPdfFromFile, syncCurrentPageFromViewport };');
  const imports = `const pdfjsLib = globalThis.__pdfjs; const { ${VIEWER_SRC.match(/import \{([\s\S]*?)\} from '\.\.\/shared\/pdf-layout\.mjs'/)[1]} } = globalThis.__layout;`;
  vm.runInNewContext(imports + body, context, { filename: 'viewer/pdf-viewer.js' });
  const api = context.__api;
  await flush();

  return {
    ...api, page, pdf, requests, batchHandlers, win, observers, settingsStore, byId: (id) => byId.get(id),
    key: (key, props = {}) => docListeners.dispatch('keydown', { key, ...props }),
    windowEvent: (type) => windowEvents.dispatch(type),
    stage: () => ['emptyState', 'loadingState', 'errorState', 'passwordState', 'pagesContainer'].filter((id) => byId.has(id) && !byId.get(id).hidden).join(),
    runTimers(ms) {
      for (const [id, t] of Array.from(timers)) if (t.ms === ms) { timers.delete(id); t.fn(); }
    },
    timerIds: (ms) => Array.from(timers).filter(([, t]) => t.ms === ms).map(([id]) => id),
    async open(name = 'doc.pdf') {
      const run = api.loadPdfFromFile(pdfFile(name));
      await flush();
      return run;
    },
    async show(...pageNums) {
      const entries = pageNums.map((n) => ({ target: api.state.pages.get(n).rowEl, isIntersecting: true }));
      observers.at(-1).cb(entries);
      await flush();
    }
  };
}

function createFallbackPort() {
  const onMessage = [];
  return {
    onMessage: { addListener: (fn) => onMessage.push(fn) },
    onDisconnect: { addListener() {} },
    disconnect() {},
    postMessage: (msg) => setImmediate(() => onMessage.forEach((fn) => fn({
      type: msg.type === 'FETCH_PDF_VIA_BG_TAB' ? 'PDF_AUTH_REQUIRED' : 'PDF_FALLBACK',
      requestId: msg.requestId,
      finalUrl: 'https://site.test/login?next=doc'
    })))
  };
}

const PDF_BYTES = new TextEncoder().encode('%PDF-1.4 test body');
const pdfFile = (name) => ({ name, type: 'application/pdf', arrayBuffer: async () => PDF_BYTES.slice().buffer });
const sentences = (n) => Array.from({ length: n }, (_, i) => `The committee reviewed proposal number ${i + 1} and agreed with it.`);

function fakeDocument({ pages = 1, paragraphs = sentences(3), commonObjs = [], ops = null, beforeText = null, pageText = null } = {}) {
  return {
    numPages: pages,
    destroy: async () => {},
    getMetadata: async () => ({ info: {} }),
    getPage: async (n) => ({
      commonObjs,
      getViewport: ({ scale }) => ({ width: 612 * scale, height: 792 * scale }),
      render: () => ({ promise: Promise.resolve(), cancel() {} }),
      getTextContent: async () => { await beforeText?.(); return { paragraphs: pageText ? pageText(n) : paragraphs }; },
      getOperatorList: async () => ops || { fnArray: [], argsArray: [] }
    })
  };
}
const opens = (doc) => () => ({ promise: Promise.resolve(doc), destroy: async () => {} });

async function openViewerWith(docOptions, viewerOptions) {
  const v = await createViewer(viewerOptions);
  v.pdf.getDocument = opens(fakeDocument(docOptions));
  await v.open();
  return v;
}

test('retry after a login redirect asks for the PDF again, not for the login page', async () => {
  const urls = [];
  const v = await createViewer({
    search: `?src=${encodeURIComponent('https://site.test/doc.pdf')}`,
    fetchImpl: async (url) => { urls.push(url); return new Response('<html>login</html>', { status: 200 }); }
  });
  await v.ready;
  assert.equal(v.stage(), 'errorState');
  assert.equal(v.byId('openSourceUrlBtn').hidden, false);

  urls.length = 0;
  v.byId('retryUrlBtn').click();
  await flush();
  assert.ok(urls.length > 0);
  assert.ok(urls.every((u) => u === 'https://site.test/doc.pdf'), urls.join());
});

test('a stalled download shows the retry card, while an active slow one is never cut off', async () => {
  let push;
  let close;
  const v = await createViewer({
    search: `?src=${encodeURIComponent('https://site.test/doc.pdf')}`,
    fetchImpl: async (url, { signal }) => new Response(new ReadableStream({
      start(c) {
        push = (part) => c.enqueue(part);
        close = () => c.close();
        signal.addEventListener('abort', () => c.error(new Error('aborted')));
      }
    }), { status: 200 })
  });
  v.pdf.getDocument = opens(fakeDocument());
  push(PDF_BYTES.slice(0, 8));
  await flush();
  assert.equal(v.stage(), 'loadingState');
  v.runTimers(50000);
  await flush();
  assert.equal(v.stage(), 'errorState');
  assert.match(v.byId('errorDetail').textContent, /逾時/);
  assert.equal(v.byId('retryUrlBtn').hidden, false);

  v.byId('retryUrlBtn').click();
  await flush();
  const idleTimer = v.timerIds(50000);
  push(PDF_BYTES.slice(0, 8));
  await flush();
  assert.equal(v.timerIds(50000).length, 1);
  assert.notDeepEqual(v.timerIds(50000), idleTimer, 'each chunk restarts the idle timer');
  push(PDF_BYTES.slice(8));
  await flush();
  close();
  await flush();
  assert.equal(v.stage(), 'pagesContainer');
});

test('a silent tab transfer that times out falls through to the direct download', async () => {
  const silentPort = () => ({ onMessage: { addListener() {} }, onDisconnect: { addListener() {} }, disconnect() {}, postMessage() {} });
  const v = await createViewer({
    search: `?src=${encodeURIComponent('https://site.test/doc.pdf')}`,
    port: silentPort,
    fetchImpl: async () => new Response(PDF_BYTES, { status: 200 })
  });
  v.pdf.getDocument = opens(fakeDocument());
  assert.equal(v.stage(), 'loadingState');
  v.runTimers(50000);
  await flush();
  assert.equal(v.stage(), 'pagesContainer');
});

test('password-protected and damaged files get a password form and Chinese messages', async () => {
  const v = await createViewer();
  const tried = [];
  let destroyed = 0;
  v.pdf.getDocument = () => {
    let resolve;
    let reject;
    const task = { onPassword: null, promise: new Promise((a, b) => { resolve = a; reject = b; }), destroy: async () => { destroyed += 1; reject(new Error('Worker was destroyed')); } };
    const update = (pw) => {
      tried.push(pw);
      if (pw === 'secret') resolve(fakeDocument());
      else task.onPassword(update, 2);
    };
    setImmediate(() => task.onPassword(update, 1));
    return task;
  };
  v.open('bank.pdf');
  await flush();
  assert.equal(v.stage(), 'passwordState');
  assert.equal(v.byId('passwordError').hidden, true);

  const submit = async (pw) => { v.byId('passwordInput').value = pw; v.byId('passwordForm').dispatch('submit'); await flush(); };
  await submit('wrong');
  assert.equal(v.stage(), 'passwordState');
  assert.match(v.byId('passwordError').textContent, /密碼不正確/);
  assert.equal(v.byId('passwordInput').value, '', 'password is not kept in the field');
  await submit('secret');
  assert.equal(v.stage(), 'pagesContainer');
  assert.deepEqual(tried, ['wrong', 'secret']);

  // Cancelling returns to the document that is still open and stops the pending task
  v.open('other.pdf');
  await flush();
  assert.equal(v.stage(), 'passwordState');
  v.byId('passwordCancelBtn').click();
  await flush();
  assert.equal(destroyed, 1);
  assert.equal(v.stage(), 'pagesContainer');

  v.pdf.getDocument = () => ({ promise: Promise.reject(Object.assign(new Error('Invalid PDF structure.'), { name: 'InvalidPDFException' })), destroy: async () => {} });
  await v.open('broken.pdf');
  assert.equal(v.stage(), 'errorState');
  assert.doesNotMatch(v.byId('errorDetail').textContent, /[A-Za-z]{4,}/);
  assert.equal(v.byId('backToDocBtn').hidden, false);
  v.byId('backToDocBtn').click();
  assert.equal(v.stage(), 'pagesContainer');
});

test('choosing a file that is not a PDF keeps the open document on screen', async () => {
  const v = await openViewerWith();
  await v.loadPdfFromFile({ name: 'a.docx', type: 'application/x' });
  assert.equal(v.stage(), 'pagesContainer');
  assert.match(v.byId('viewerNotice').textContent, /a\.docx/);

  const empty = await createViewer();
  await empty.loadPdfFromFile({ name: 'a.docx', type: 'application/x' });
  assert.equal(empty.stage(), 'errorState');
});

test('a page whose font cannot be loaded explains itself instead of staying blank', async () => {
  const v = await openViewerWith({
    paragraphs: [],
    commonObjs: [['f1', {}], ['f3', 'Ensure that the `cMapUrl` ...']],
    ops: { fnArray: [37], argsArray: [['f3', 12]] }
  });
  await v.show(1);
  const rec = v.state.pages.get(1);
  assert.equal(rec.fontNoticeEl.hidden, false);
  assert.match(rec.splitStatusEl.textContent, /無法讀取文字/);

  // The broken font belongs to another page: an ordinary empty page gets no notice
  const other = await openViewerWith({ paragraphs: [], commonObjs: [['f3', 'error']], ops: { fnArray: [37], argsArray: [['f1', 12]] } });
  await other.show(1);
  assert.equal(other.state.pages.get(1).fontNoticeEl.hidden, true);
  assert.equal(other.state.pages.get(1).splitStatusEl.textContent, '無需翻譯');
});

test('far pages give their canvas memory back and are redrawn from known translations', async () => {
  const v = await openViewerWith({ pages: 30 });
  await v.show(1, 2);
  const first = v.state.pages.get(1);
  assert.ok(first.canvasEl.width > 0);
  const sent = v.requests.length;

  v.page.scrollY = 800; // still close
  v.syncCurrentPageFromViewport();
  assert.ok(first.canvasEl.width > 0);

  v.page.scrollY = 20000;
  v.syncCurrentPageFromViewport();
  assert.equal(first.canvasEl.width, 0);
  assert.equal(first.rendered, false);
  assert.equal(first.loaderEl.hidden, false);

  v.page.scrollY = 0;
  await v.show(1);
  assert.ok(first.canvasEl.width > 0);
  assert.equal(first.loaderEl.hidden, true);
  assert.equal(first.overlayById.size, 3);
  assert.equal(v.requests.length, sent, 'nothing is translated twice');
});

function readingSpot(v) {
  const line = 52 + (860 - 52) * 0.35;
  for (const rec of v.state.pages.values()) {
    const r = rec.rowEl.getBoundingClientRect();
    if (r.top <= line && r.bottom >= line) return `${rec.pageNum}@${((line - r.top) / r.height).toFixed(2)}`;
  }
  return 'none';
}

test('mode switches, zoom and window resizes keep the reading position', async () => {
  const v = await openViewerWith({ pages: 60 });
  v.page.scrollY = 33000;
  const before = readingSpot(v);
  v.page.cardHeights.set('5', 3000);

  v.setMode('split');
  assert.equal(readingSpot(v), before);
  v.setMode('overlay');
  assert.equal(readingSpot(v), before);
  v.applyZoom(1.5);
  assert.equal(readingSpot(v), before);
  v.applyZoom(1);
  await flush();

  v.syncCurrentPageFromViewport();
  v.win.innerWidth = 700;
  v.windowEvent('resize');
  v.page.scrollY += 900; // the browser moves the page before the debounced handler runs
  v.syncCurrentPageFromViewport();
  v.runTimers(220);
  assert.equal(readingSpot(v), before);
});

test('paragraphs the model leaves out are reported and only resent by the retry button', async () => {
  const v = await createViewer();
  v.batchHandlers.drop = /number 2 /;
  v.pdf.getDocument = opens(fakeDocument({ pages: 2 }));
  await v.open();
  await v.show(1);
  assert.match(v.byId('statusText').textContent, /1 段未完成/);
  assert.equal(v.byId('statusActionBtn').hidden, false);
  assert.equal(v.byId('statusActionBtn').dataset.action, 'retry');
  assert.match(v.state.pages.get(1).splitStatusEl.textContent, /1 段未完成/);

  const sent = v.requests.length;
  v.applyZoom(1.25);
  await flush();
  await v.show(1);
  assert.equal(v.requests.length, sent, 'zooming and scrolling must not spend the user\'s quota');

  v.batchHandlers.drop = null;
  v.state.pages.get(1).isVisible = false;
  v.byId('statusActionBtn').click();
  await flush();
  assert.deepEqual(v.requests.slice(sent).map((r) => r.length), [1]);
  assert.match(v.byId('statusText').textContent, /已譯 3 段/);
});

test('a failed page stays reported after another page succeeds, and retry covers it off screen', async () => {
  const v = await createViewer();
  v.batchHandlers.fail = /page 2 /;
  v.pdf.getDocument = opens(fakeDocument({
    pages: 3,
    pageText: (n) => sentences(3).map((t) => t.replace('The committee', `On page ${n} the committee`))
  }));
  await v.open();
  await v.show(1);
  await v.show(2);
  assert.equal(v.byId('statusBadge').dataset.state, 'error');
  await v.show(3);
  assert.equal(v.byId('statusBadge').dataset.state, 'incomplete');
  assert.match(v.byId('statusText').textContent, /3 段未完成/);
  assert.equal(v.byId('statusActionBtn').hidden, false);
  assert.equal(v.byId('statusActionBtn').dataset.action, 'retry');

  v.batchHandlers.fail = null;
  v.state.pages.get(2).isVisible = false;
  v.requests.length = 0;
  v.byId('statusActionBtn').click();
  await flush();
  assert.equal(v.requests.length, 1);
  assert.ok(v.requests[0].every((t) => t.includes('page 2 ')));
  assert.equal(v.byId('statusBadge').dataset.state, 'done');
  assert.match(v.byId('statusText').textContent, /已譯 9 段/);
});

test('translations that arrive behind the password card are fitted when the reader returns', async () => {
  const fontSizes = (v) => Array.from(v.state.pages.get(1).overlayById.values(), (el) => el.style.fontSize);
  const normal = await openViewerWith();
  normal.page.tallText = 3;
  await normal.show(1);
  const expected = fontSizes(normal);
  assert.equal(expected.length, 3);
  assert.ok(parseFloat(expected[0]) < 12 * 0.94, 'the model text needs a smaller font');

  for (const switchMode of [false, true]) {
    const v = await openViewerWith();
    v.page.tallText = 3;
    let release;
    v.batchHandlers.gate = new Promise((r) => { release = r; });
    await v.show(1);
    v.pdf.getDocument = () => {
      const task = { onPassword: null, promise: new Promise(() => {}), destroy: async () => {} };
      setImmediate(() => task.onPassword(() => {}, 1));
      return task;
    };
    v.open('locked.pdf');
    await flush();
    assert.equal(v.stage(), 'passwordState');
    release();
    await flush();
    if (switchMode) {
      v.setMode('split');
      v.setMode('overlay');
      await flush();
    }
    v.byId('passwordCancelBtn').click();
    await flush();
    assert.equal(v.stage(), 'pagesContainer');
    assert.deepEqual(fontSizes(v), expected);
  }
});

test('a page at 100% fits the window at every narrow width', async () => {
  // Side padding of .nr-main in force at this width, plus 2px each side inside .nr-page-canvas-col
  const sidePadding = (w) => {
    const base = Number(VIEWER_CSS.match(/^\.nr-main \{[^}]*?padding: \S+ (\d+)px/m)[1]);
    let side = base;
    for (const [, max, body] of VIEWER_CSS.matchAll(/@media \(max-width: (\d+)px\) \{([\s\S]*?)\n\}/g)) {
      const rule = body.match(/\n  \.nr-main \{\s*(?:padding: \S+ |padding-inline: )(\d+)px/);
      if (rule && w <= Number(max)) side = Number(rule[1]);
    }
    return side;
  };
  for (const width of [360, 390, 640, 641, 700, 768, 769, 820, 900]) {
    for (const mode of ['overlay', 'split']) {
      const v = await createViewer();
      v.win.innerWidth = width;
      v.setMode(mode);
      v.pdf.getDocument = opens(fakeDocument());
      await v.open();
      const sheet = parseFloat(v.state.pages.get(1).sheetEl.style.width);
      assert.ok(sheet <= width - 2 * sidePadding(width) - 4, `${mode} ${width}px: page is ${sheet}px wide`);
    }
  }
});

test('switching provider translates each visible page once and is undone when saving fails', async () => {
  const v = await openViewerWith();
  await v.show(1);
  v.requests.length = 0;
  v.byId('providerSelect').value = 'b';
  await v.byId('providerSelect').dispatch('change');
  await flush();
  assert.equal(v.requests.length, 1);
  assert.equal(v.state.settings.providerId, 'b');

  const failing = await openViewerWith({}, { save: async () => { throw new Error('quota'); } });
  failing.byId('providerSelect').value = 'b';
  await failing.byId('providerSelect').dispatch('change');
  assert.equal(failing.state.settings.providerId, 'a');
  assert.equal(failing.byId('providerSelect').value, 'a');
});

test('a language change while the page text is being read does not mark the page as empty', async () => {
  let v;
  let fired = false;
  v = await openViewerWith({
    beforeText: async () => {
      if (fired) return;
      fired = true;
      v.byId('langSelect').value = 'zh-TW';
      v.byId('langSelect').dispatch('change');
      await flush(5);
    }
  });
  await v.show(1);
  assert.equal(v.state.pages.get(1).translatableParagraphs.length, 3);
  assert.ok(v.requests.length > 0);
});

test('digit and zoom shortcuts ignore modifier keys', async () => {
  const v = await openViewerWith();
  for (const mod of ['ctrlKey', 'metaKey', 'altKey']) await v.key('2', { [mod]: true });
  assert.equal(v.state.mode, 'overlay');
  await v.key('2');
  assert.equal(v.state.mode, 'split');
});

test('copy buttons get their own label back after repeated clicks', async () => {
  const v = await openViewerWith();
  await v.show(1);
  v.state.pages.get(1).overlayById.get('p1_0').click(1);
  await v.byId('copyTransBtn').click(1);
  assert.equal(v.byId('copyTransBtn').textContent, '已複製');
  await v.byId('copyTransBtn').click(1);
  v.runTimers(1200);
  assert.equal(v.byId('copyTransBtn').textContent, '複製譯文');
});

test('translated paragraphs work from the keyboard with one Tab stop per page', async () => {
  const v = await openViewerWith();
  await v.show(1);
  const rec = v.state.pages.get(1);
  for (const map of [rec.overlayById, rec.splitElById]) {
    const els = ['p1_0', 'p1_1', 'p1_2'].map((id) => map.get(id));
    assert.deepEqual(els.map((el) => el.tabIndex), [0, -1, -1]);
    assert.ok(els.every((el) => el.getAttribute('role') === 'button'));
  }

  const [first, second] = ['p1_0', 'p1_1'].map((id) => rec.overlayById.get(id));
  first.focus();
  await first.dispatch('keydown', { key: 'ArrowDown' });
  assert.equal(v.page.active, second);
  assert.equal(first.tabIndex, -1);

  const popover = v.byId('comparePopover');
  const space = await second.dispatch('keydown', { key: ' ' });
  assert.equal(space.defaultPrevented, true, 'Space must not scroll the page');
  assert.equal(popover.hidden, false);
  assert.equal(v.page.active, popover);
  await v.key('Escape');
  assert.equal(popover.hidden, true);
  assert.equal(v.page.active, second, 'focus returns to the paragraph');

  second.click(1);
  await v.key('Escape');
  assert.equal(v.page.active, null, 'a mouse click leaves focus alone');
});
