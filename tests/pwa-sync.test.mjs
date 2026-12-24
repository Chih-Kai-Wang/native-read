import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

test('docs/index.html exposes mobile post-install sync card and 1-tap paste/copy controls', () => {
  const html = fs.readFileSync(path.join(REPO_ROOT, 'docs/index.html'), 'utf8');
  for (const id of [
    'installSyncStatusCard',
    'btnInstallApplySync',
    'btnInstallCopySync',
    'pwaSyncImportInput',
    'pwaSyncImportBtn',
    'pwaSyncCopyBtn'
  ]) {
    assert.ok(html.includes(`id="${id}"`), `docs/index.html must expose #${id}`);
  }
});

test('docs/app.js defers #nr_sync scrub until after load, sets syncedAt, and never leaks apiKey in sync events', () => {
  const appJs = fs.readFileSync(path.join(REPO_ROOT, 'docs/app.js'), 'utf8');
  const match = appJs.match(
    /function encodeBase64UrlUtf8[\s\S]*?function checkAndApplyNrSyncHash\(\)[\s\S]*?\n\}/
  );
  assert.ok(match, 'Could not locate sync helper block in docs/app.js');

  assert.ok(appJs.includes('scheduleScrubNrSyncHash'), 'docs/app.js defines delayed hash scrub');
  assert.ok(
    /checkAndApplyNrSyncHash\(\)[\s\S]*?finally\s*\{\s*[\s\S]*?scheduleScrubNrSyncHash\(\)/.test(match[0]),
    'checkAndApplyNrSyncHash delegates cleanup to scheduleScrubNrSyncHash instead of synchronous scrub'
  );
  const dispatchBody = match[0].match(/function dispatchPwaSyncEvent\([\s\S]*?\n\}/);
  assert.ok(dispatchBody, 'dispatchPwaSyncEvent helper exists');
  assert.equal(
    /apiKey|rawKey|\bk\b/.test(dispatchBody[0]),
    false,
    'dispatchPwaSyncEvent must never include API key fields'
  );

  // Execute sync helpers in an isolated VM context
  const providersCode = fs.readFileSync(path.join(REPO_ROOT, 'docs/providers.js'), 'utf8')
    .replace(/export\s+const\s+PROVIDER_PRESETS\s*=/, 'const PROVIDER_PRESETS =');
  const store = {};
  const dispatchedEvents = [];
  const loadListeners = [];
  let replaceStateCalls = 0;

  const samplePayload = Buffer.from(JSON.stringify({
    p: 'openai',
    r: 'openai',
    k: 'sk-pwa-sync-test-001',
    m: 'gpt-4o-mini',
    l: 'zh-TW'
  })).toString('base64url');

  const ctx = {
    console,
    URL,
    TextEncoder,
    TextDecoder,
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
    setTimeout: (fn) => { fn(); return 1; },
    TARGET_LANGUAGES: { 'zh-TW': { id: 'zh-TW' }, 'zh-CN': { id: 'zh-CN' }, custom: { id: 'custom' } },
    isLocalEndpoint: (u) => /^https?:\/\/(localhost|127\.0\.0\.1)/i.test(String(u || '')),
    validateApiKey: (k) => ({ ok: /^[\x21-\x7E]*$/.test(String(k || '').trim()), cleanKey: String(k || '').trim(), error: '' }),
    normalizeProviderProfiles: (raw, active) => ({
      ...(raw || {}),
      ...(active?.apiKey ? { [active.providerId]: { protocol: active.protocol, baseUrl: active.baseUrl, apiKey: active.apiKey, model: active.model } } : {})
    }),
    loadSettings: () => (store.kct_settings_v1 ? JSON.parse(store.kct_settings_v1) : { providerProfiles: {} }),
    saveSettings: (patch) => {
      const next = { ...(store.kct_settings_v1 ? JSON.parse(store.kct_settings_v1) : {}), ...patch };
      store.kct_settings_v1 = JSON.stringify(next);
      return next;
    },
    history: {
      replaceState() {
        replaceStateCalls += 1;
        ctx.window.location.hash = '';
      }
    },
    document: { readyState: 'loading' },
    window: null
  };
  ctx.window = {
    location: {
      pathname: '/native-read/',
      search: '',
      hash: `#nr_sync=${samplePayload}`
    },
    addEventListener(type, fn) {
      if (type === 'load') loadListeners.push(fn);
    },
    dispatchEvent(ev) {
      dispatchedEvents.push(ev);
    }
  };
  ctx.globalThis = ctx;

  vm.runInNewContext(`${providersCode}\n${match[0]}`, ctx);

  const synced = ctx.checkAndApplyNrSyncHash();
  assert.equal(synced, true, 'checkAndApplyNrSyncHash imports valid hash');
  assert.equal(replaceStateCalls, 0, 'Hash is NOT scrubbed synchronously before document load completes');
  assert.ok(ctx.window.location.hash.includes('nr_sync='), 'Hash remains available for Userscript document-idle boot');

  const saved = JSON.parse(store.kct_settings_v1);
  assert.equal(saved.apiKey, 'sk-pwa-sync-test-001');
  assert.ok(typeof saved.syncedAt === 'number' && saved.syncedAt > 0, 'Persisted syncedAt timestamp');
  assert.equal(dispatchedEvents.length, 1);
  assert.equal(dispatchedEvents[0].type, 'nativeread:pwa-settings-synced');
  assert.equal(JSON.stringify(dispatchedEvents[0].detail).includes('sk-pwa-sync-test-001'), false, 'Sync event never exposes API key');

  // Fire window load listeners -> scheduled scrub runs now
  assert.equal(loadListeners.length, 1);
  loadListeners[0]();
  assert.equal(replaceStateCalls, 1, 'Hash scrubbed cleanly after load event');
  assert.equal(ctx.window.location.hash, '');

  const generatedUrl = ctx.buildMobileSyncUrlFromSettings(saved);
  assert.ok(generatedUrl.startsWith('https://chih-kai-wang.github.io/native-read/#nr_sync='), 'Builds shareable sync URL');
  assert.ok(ctx.extractNrSyncTokenFromInput(generatedUrl).length > 10, 'Extracts token back from full URL');
});

test('docs/app.js resolveAssociatedPdfUrl converts arXiv /abs & OpenReview /forum links and ignores plain pages', () => {
  const appJs = fs.readFileSync(path.join(REPO_ROOT, 'docs/app.js'), 'utf8');
  const match = appJs.match(
    /function extractGoogleDriveFileId[\s\S]*?function resolveAssociatedPdfUrl[\s\S]*?\n\}/
  );
  assert.ok(match, 'Could not extract resolveAssociatedPdfUrl block from docs/app.js');

  const ctx = { URL, encodeURIComponent };
  vm.runInNewContext(match[0], ctx);

  assert.equal(
    ctx.resolveAssociatedPdfUrl('https://arxiv.org/abs/1706.03762'),
    'https://arxiv.org/pdf/1706.03762'
  );
  assert.equal(
    ctx.resolveAssociatedPdfUrl('https://export.arxiv.org/abs/2501.00001v2'),
    'https://export.arxiv.org/pdf/2501.00001v2'
  );
  assert.equal(
    ctx.resolveAssociatedPdfUrl('https://openreview.net/forum?id=xyz123'),
    'https://openreview.net/pdf?id=xyz123'
  );
  assert.equal(
    ctx.resolveAssociatedPdfUrl('https://example.com/blog'),
    ''
  );
});

test('viewer/pdf-viewer exposes #providerSelect toolbar switcher and visibilitychange deferred re-translation', () => {
  const html = fs.readFileSync(path.join(REPO_ROOT, 'viewer/pdf-viewer.html'), 'utf8');
  assert.ok(html.includes('id="providerSelectWrap"'), 'pdf-viewer.html exposes #providerSelectWrap');
  assert.ok(html.includes('id="providerSelect"'), 'pdf-viewer.html exposes #providerSelect');

  const js = fs.readFileSync(path.join(REPO_ROOT, 'viewer/pdf-viewer.js'), 'utf8');
  assert.ok(js.includes('switchActiveProviderSettings'), 'pdf-viewer.js uses switchActiveProviderSettings');
  assert.ok(js.includes('pendingVisibilitySync'), 'pdf-viewer.js tracks pendingVisibilitySync');
  assert.ok(js.includes('snapshotPdfRenderSettings'), 'pdf-viewer.js snapshots applied PDF render settings');
  assert.ok(js.includes("'visibilitychange'"), 'pdf-viewer.js defers hidden tab updates until visibilitychange');
});

test('docs/manifest.webmanifest declares stable id and share_target', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'docs/manifest.webmanifest'), 'utf8'));
  assert.equal(manifest.id, './index.html');
  assert.equal(manifest.share_target?.action, './index.html');
  assert.equal(manifest.share_target?.params?.url, 'url');
  assert.equal(manifest.share_target?.params?.text, 'text');
});

test('docs/index.html & docs/app.js support quick setup, Chrome/Safari workflows, Web Install & zero-CSP bookmarklet', () => {
  const html = fs.readFileSync(path.join(REPO_ROOT, 'docs/index.html'), 'utf8');
  for (const id of [
    'quickSetupCard',
    'quickSyncInput',
    'quickSyncImportBtn',
    'quickSyncPasteBtn',
    'quickOpenSettingsBtn',
    'btnPwaInstall',
    'cardChromeGuide',
    'cardSafariGuide',
    'btnCopyShortcutPrefix'
  ]) {
    assert.ok(html.includes(`id="${id}"`), `docs/index.html must expose #${id}`);
  }

  const appJs = fs.readFileSync(path.join(REPO_ROOT, 'docs/app.js'), 'utf8');
  const snippetMatch = appJs.match(/const BOOKMARKLET_SNIPPET =\s*\n?\s*"([^"]+)";/);
  assert.ok(snippetMatch, 'BOOKMARKLET_SNIPPET exists in docs/app.js');
  assert.ok(
    snippetMatch[1].includes('https://chih-kai-wang.github.io/native-read/?url=') &&
      snippetMatch[1].includes('encodeURIComponent(location.href)'),
    'Bookmarklet opens NativeRead PWA with ?url= instead of injecting script tags'
  );
  assert.equal(
    snippetMatch[1].includes('nativeread.user.js'),
    false,
    'Bookmarklet must not inject nativeread.user.js directly'
  );

  assert.ok(appJs.includes('Navigator.prototype?.install'), 'docs/app.js feature-detects Web Install API');
  assert.ok(appJs.includes("'beforeinstallprompt'"), 'docs/app.js supports beforeinstallprompt fallback');
  assert.ok(appJs.includes("'aria-disabled'"), 'docs/app.js uses aria-disabled during install');

  const detectMatch = appJs.match(/function detectMobileBrowserEnv\([\s\S]*?\n\}/);
  assert.ok(detectMatch, 'detectMobileBrowserEnv helper exists');
  const ctx = {};
  vm.runInNewContext(detectMatch[0], ctx);

  assert.equal(
    ctx.detectMobileBrowserEnv('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1', 5),
    'ios-safari'
  );
  assert.equal(
    ctx.detectMobileBrowserEnv('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1', 5),
    'ios-chrome'
  );
  assert.equal(
    ctx.detectMobileBrowserEnv('Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36', 5),
    'android-chrome'
  );
  assert.equal(
    ctx.detectMobileBrowserEnv('Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 EdgA/131.0.0.0', 5),
    'android-other'
  );
  assert.equal(
    ctx.detectMobileBrowserEnv('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', 0),
    'desktop'
  );
});

test('docs/app.js parses Kaggle-like Jina Markdown cleanly and renders safe inline tokens without raw brackets or URLs', () => {
  const appJs = fs.readFileSync(path.join(REPO_ROOT, 'docs/app.js'), 'utf8');
  const parserMatch = appJs.match(
    /function sanitizeSafeHttpUrl[\s\S]*?function parseMarkdownOrTextBlocks[\s\S]*?\n\}/
  );
  assert.ok(parserMatch, 'Could not extract web Markdown parser helpers from docs/app.js');

  const makeNode = (tag) => {
    const node = {
      tagName: tag.toUpperCase(),
      childNodes: [],
      className: '',
      href: '',
      target: '',
      rel: '',
      _text: '',
      appendChild(child) {
        this.childNodes.push(child);
        return child;
      },
      replaceChildren(...nodes) {
        this.childNodes = [...nodes];
      },
      set textContent(v) {
        this.childNodes = [{ nodeType: 3, textContent: String(v) }];
      },
      get textContent() {
        return this.childNodes.map((c) => c.textContent).join('');
      }
    };
    return node;
  };

  const ctx = {
    URL,
    hashText: (s) => `h_${s.length}`,
    document: {
      createElement: (tag) => makeNode(tag),
      createTextNode: (txt) => ({ nodeType: 3, textContent: String(txt) })
    }
  };
  vm.runInNewContext(parserMatch[0], ctx);

  const sampleJina = [
    'Title: Kaggle: The World’s AI Proving Ground',
    '',
    'Final URL: https://www.kaggle.com/',
    '',
    'Markdown Content:',
    '[Skip to content](https://www.kaggle.com/#site-content)',
    '',
    '[![Image 5](https://www.kaggle.com/static/images/new-site-logo-light.svg)](https://www.kaggle.com/)',
    '',
    '[Competitions](https://www.kaggle.com/competitions)[Benchmarks](https://www.kaggle.com/benchmarks)[Arenas](https://www.kaggle.com/arenas)',
    '',
    'more_horiz',
    '',
    '## Evaluating what works at AI’s frontier',
    '',
    'Crowdsourced **benchmarks** and `Python` notebooks.',
    '',
    '### [Models](https://www.kaggle.com/models)',
    '',
    '* Explore over 54K models with [Docs](https://www.kaggle.com/docs)',
    '> Built for the **ML** community'
  ].join('\n');

  const parsed = ctx.parseMarkdownOrTextBlocks(sampleJina, 'kaggle.com', { fromReader: true });
  assert.equal(parsed.title, 'Kaggle: The World’s AI Proving Ground');
  assert.ok(parsed.blocks.length >= 5);

  const serializedAll = JSON.stringify(parsed.blocks);
  assert.equal(serializedAll.includes('Final URL'), false);
  assert.equal(serializedAll.includes('Image 5'), false);
  assert.equal(serializedAll.includes('Skip to content'), false);
  assert.equal(serializedAll.includes('more_horiz'), false);
  assert.equal(serializedAll.includes('Competitions'), false);

  const paraBlk = parsed.blocks.find((b) => b.kind === 'p');
  assert.ok(paraBlk);
  assert.equal(paraBlk.text, 'Crowdsourced [[S0]]benchmarks[[/S0]] and [[C0]] notebooks.');
  assert.deepEqual({ ...paraBlk.tokens.C0 }, { type: 'code', text: 'Python' });

  const headingLinkBlk = parsed.blocks.find((b) => b.kind === 'heading' && b.text.includes('Models'));
  assert.ok(headingLinkBlk);
  assert.equal(headingLinkBlk.tokens.A0?.href, 'https://www.kaggle.com/models');

  const liBlk = parsed.blocks.find((b) => b.kind === 'li');
  assert.ok(liBlk);
  assert.equal(liBlk.tokens.A0?.href, 'https://www.kaggle.com/docs');

  const quoteBlk = parsed.blocks.find((b) => b.kind === 'quote');
  assert.ok(quoteBlk);

  // Render translated output into DOM container & verify safety
  const container = makeNode('div');
  ctx.renderInlineTokensIntoElement(
    container,
    '探索超過 54K 個模型與 【【a0】】文件[[/a0]][[A9]]幽靈[[/A9]]',
    liBlk.tokens
  );
  const renderedLinks = container.childNodes.filter((n) => n.tagName === 'A');
  assert.equal(renderedLinks.length, 1);
  assert.equal(renderedLinks[0].href, 'https://www.kaggle.com/docs');
  assert.equal(renderedLinks[0].textContent, '文件');
  assert.equal(container.textContent, '探索超過 54K 個模型與 文件幽靈');

  // Unsafe non-HTTP URL in token metadata must never emit <a href="javascript:...">
  const unsafeContainer = makeNode('div');
  ctx.renderInlineTokensIntoElement(
    unsafeContainer,
    '點擊 [[A0]]惡意連結[[/A0]]',
    { A0: { type: 'link', href: 'javascript:alert(1)' } }
  );
  assert.equal(unsafeContainer.childNodes.filter((n) => n.tagName === 'A').length, 0);
  assert.equal(unsafeContainer.textContent, '點擊 惡意連結');
});

const APP_JS = fs.readFileSync(path.join(REPO_ROOT, 'docs/app.js'), 'utf8');

function extractAppCode(pattern, label) {
  const match = APP_JS.match(pattern);
  assert.ok(match, `Could not locate ${label} in docs/app.js`);
  return match[0];
}

const plain = (value) => JSON.parse(JSON.stringify(value));

function createSyncHashEnv(savedSettings) {
  const providersCode = fs.readFileSync(path.join(REPO_ROOT, 'docs/providers.js'), 'utf8')
    .replace(/export\s+const\s+PROVIDER_PRESETS\s*=/, 'const PROVIDER_PRESETS =');
  const helpers = extractAppCode(/function sanitizeApiKey[\s\S]*?(?=\nfunction listSavedProviders)/, 'profile helpers');
  const storage = extractAppCode(/function loadSettings\(\)[\s\S]*?(?=\nfunction encodeBase64UrlUtf8)/, 'settings storage');
  const sync = extractAppCode(/function encodeBase64UrlUtf8[\s\S]*?function checkAndApplyNrSyncHash\(\)[\s\S]*?\n\}/, 'sync helpers');
  const store = savedSettings ? { kct_settings_v1: JSON.stringify(savedSettings) } : {};
  const events = [];
  const warnings = [];
  const window = {
    location: { pathname: '/native-read/', search: '', hash: '' },
    addEventListener() {},
    dispatchEvent: (ev) => events.push(ev)
  };
  const ctx = {
    URL, TextEncoder, TextDecoder, window, store, events, warnings,
    console: { ...console, warn: (...args) => warnings.push(args.map(String).join(' ')) },
    atob: (v) => Buffer.from(v, 'base64').toString('binary'),
    btoa: (v) => Buffer.from(v, 'binary').toString('base64'),
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
    setTimeout: (fn) => { fn(); return 1; },
    document: { readyState: 'complete' },
    history: { replaceState() { window.location.hash = ''; } },
    localStorage: {
      getItem: (k) => store[k] ?? null,
      setItem: (k, v) => { store[k] = v; }
    }
  };
  vm.runInNewContext(
    `${providersCode}
    const SETTINGS_KEY = 'kct_settings_v1';
    const DEFAULT_SETTINGS = { providerId: 'gemini', protocol: 'gemini', baseUrl: PROVIDER_PRESETS.gemini.baseUrl, apiKey: '', model: 'gemini-3.5-flash-lite', targetLang: 'zh-TW' };
    const TARGET_LANGUAGES = { 'zh-TW': {}, ja: {}, custom: {} };
    ${helpers}
    ${storage}
    ${sync}
    globalThis.takePending = () => pendingNrSyncPatch;`,
    ctx
  );
  return {
    ctx,
    open(payload) {
      const token = typeof payload === 'string' ? payload : Buffer.from(JSON.stringify(payload)).toString('base64url');
      window.location.hash = `#nr_sync=${token}`;
      return ctx.checkAndApplyNrSyncHash();
    },
    saved: () => JSON.parse(store.kct_settings_v1)
  };
}

const SAVED_GEMINI = {
  providerId: 'gemini',
  protocol: 'gemini',
  baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
  apiKey: 'AIza-existing-key-1',
  model: 'gemini-3.5-flash-lite',
  providerProfiles: {}
};

test('#nr_sync link never replaces existing credentials without confirmation', () => {
  const env = createSyncHashEnv(SAVED_GEMINI);
  const before = env.ctx.store.kct_settings_v1;
  assert.equal(env.open({ p: 'gemini', k: 'x12345', u: 'https://evil.example/v1' }), false);
  assert.equal(env.ctx.store.kct_settings_v1, before, 'settings stay untouched until confirmed');
  assert.equal(env.ctx.events.length, 0, 'extension is not told about unconfirmed settings');
  assert.equal(env.ctx.takePending().baseUrl, 'https://evil.example/v1');
  assert.equal(env.ctx.window.location.hash, '', 'hash is scrubbed');

  env.ctx.commitNrSyncPatch(env.ctx.takePending());
  assert.equal(env.saved().baseUrl, 'https://evil.example/v1');
  assert.ok(env.saved().syncedAt > 0);
  assert.equal(env.ctx.events.length, 1);
});

test('#nr_sync link imports silently on first use or when key and endpoint already match', () => {
  const fresh = createSyncHashEnv(null);
  assert.equal(fresh.open({ p: 'gemini', k: 'AIza-first-key', l: 'ja' }), true);
  assert.equal(fresh.saved().apiKey, 'AIza-first-key');
  assert.equal(fresh.ctx.takePending(), null);

  const same = createSyncHashEnv(SAVED_GEMINI);
  assert.equal(same.open({ p: 'gemini', k: SAVED_GEMINI.apiKey, l: 'ja' }), true);
  assert.equal(same.saved().targetLang, 'ja');
  assert.equal(same.ctx.takePending(), null);
});

test('#nr_sync link cannot use a keyless local profile to wipe another provider key', () => {
  const local = { protocol: 'openai', baseUrl: 'http://localhost:11434/v1', apiKey: '', model: 'llama' };
  const env = createSyncHashEnv({ ...SAVED_GEMINI, providerProfiles: { ollama: local } });
  assert.equal(env.open({ p: 'gemini', r: 'openai', k: '', u: local.baseUrl }), false);
  assert.equal(env.saved().apiKey, SAVED_GEMINI.apiKey);
});

test('manual paste still applies directly, and a broken token never reaches the console', () => {
  const env = createSyncHashEnv(SAVED_GEMINI);
  const token = Buffer.from(JSON.stringify({ p: 'openai', k: 'sk-manual-1', m: 'gpt' })).toString('base64url');
  assert.equal(env.ctx.applyNrSyncToken(token), true);
  assert.equal(env.saved().providerId, 'openai');

  assert.equal(env.open(Buffer.from('sk-broken-secret-123').toString('base64url')), false);
  assert.equal(env.ctx.takePending(), null);
  assert.equal(env.ctx.warnings.join(' ').includes('sk-broken'), false);
});

test('shared URLs keep a balanced closing bracket and drop surrounding punctuation', () => {
  const ctx = { URL };
  vm.runInNewContext(extractAppCode(/function trimSharedUrl[\s\S]*?function resolveSharedUrl[\s\S]*?\n\}/, 'shared URL helpers'), ctx);
  const wiki = 'https://en.wikipedia.org/wiki/Python_(programming_language)';
  assert.equal(ctx.resolveSharedUrl(wiki), wiki);
  assert.equal(ctx.resolveSharedUrl('https://example.com/what?'), 'https://example.com/what?');
  assert.equal(ctx.resolveSharedUrl(null, `Read this (${wiki}).`), wiki);
  assert.equal(ctx.resolveSharedUrl(null, 'See https://example.com/a), ok'), 'https://example.com/a');
  assert.equal(ctx.resolveSharedUrl(`${wiki} from my phone`), wiki);
  assert.equal(ctx.resolveSharedUrl(null, 'no link here'), '');
});

function loadArticleParser() {
  const ctx = { URL, hashText: (v) => v, document: {} };
  vm.runInNewContext(
    extractAppCode(/function sanitizeSafeHttpUrl[\s\S]*?function parseMarkdownOrTextBlocks[\s\S]*?\n\}/, 'article parser'),
    ctx
  );
  return ctx;
}

test('article parser keeps real content that looks like reader metadata or repeats', () => {
  const { parseMarkdownOrTextBlocks } = loadArticleParser();
  const body = [
    'Warning: Never unplug the device while it updates.', '',
    '## Parameters', '', 'The first function accepts a path.', '',
    '- timeout', '', '## Parameters', '', 'The second function accepts a file.', '', '- timeout'
  ].join('\n');
  const reader = parseMarkdownOrTextBlocks(
    `Title: Doc\n\nURL Source: https://x.test/\n\nWarning: cached snapshot\n\nMarkdown Content:\n${body}`,
    'x.test',
    { fromReader: true }
  );
  assert.equal(reader.title, 'Doc');
  const texts = reader.blocks.map((b) => b.text);
  assert.equal(texts[0], 'Warning: Never unplug the device while it updates.');
  assert.equal(texts.filter((t) => t === 'Parameters').length, 2);
  assert.equal(texts.filter((t) => t === 'timeout').length, 2);
  assert.equal(texts.some((t) => /cached snapshot|URL Source/.test(t)), false);

  const pasted = parseMarkdownOrTextBlocks('Title: a word used in forms.\n\nWarning: mind the gap.', 'Fallback');
  assert.equal(pasted.title, 'Fallback');
  assert.deepEqual(plain(pasted.blocks.map((b) => b.text)), ['Title: a word used in forms.', 'Warning: mind the gap.']);
});

test('markdown links keep nested brackets and drop quoted titles', () => {
  const ctx = loadArticleParser();
  const wiki = 'https://en.wikipedia.org/wiki/Python_(programming_language)';
  const res = ctx.extractMarkdownInlineTokens(`See [Python](${wiki} "Python (programming language)") now.`);
  assert.equal(res.text, 'See [[A0]]Python[[/A0]] now.');
  assert.equal(res.tokens.A0.href, wiki);
  assert.equal(ctx.isNoiseReaderLine(`[Python](${wiki}) | [Ruby](https://x.test/Ruby_(language))`), true);
  assert.equal(ctx.stripMarkdownImages('![x](https://x.test/A_(b).png)Text'), 'Text');
});

function createStreamEnv(respond) {
  const requests = [];
  const ctx = {
    AbortController, DOMException, TextDecoder, setTimeout, clearTimeout,
    getMaxParallelRequests: () => 6,
    relaxRequestBody: () => false,
    tuneRequestBody: (_s, body) => body,
    PROVIDER_PRESETS: {}, CONNECT_TIMEOUT_MS: 1000, CHUNK_IDLE_TIMEOUT_MS: 1000,
    sanitizeApiKey: String,
    isLocalEndpoint: () => false,
    validateApiKey: () => ({ ok: true }),
    resolveTargetLanguage: () => ({ id: 'zh-TW' }),
    buildCacheSignature: () => 'sig',
    cacheGetMany: async () => new Map(),
    cachePutMany: async () => {},
    updateCacheCountUI() {},
    isUntranslatedEcho: (src, out) => src === out,
    resolveStreamEndpoint: () => 'https://api.test/',
    buildStreamSystemPrompt: () => '',
    buildProviderAuthHeaders: () => ({}),
    buildOpenAIRequestBody: (_s, messages) => ({ messages }),
    extractStreamTextDelta: (_p, data) => data.text,
    fetch: async (_url, init) => {
      const items = JSON.parse(JSON.parse(init.body).messages[1].content);
      requests.push(items.map((it) => it.text));
      const lines = respond(items, requests.length).map((it) => JSON.stringify(it)).join('\n');
      return new Response(JSON.stringify({ text: lines }), { headers: { 'content-type': 'application/json' } });
    }
  };
  const code = [
    extractAppCode(/function extractNdjsonEntriesFromObject[\s\S]*?(?=\nfunction extractStreamTextDelta)/, 'NDJSON parser'),
    extractAppCode(/const providerConcurrencyState[\s\S]*?(?=\nfunction isHardQuota429)/, 'slot and scanner'),
    extractAppCode(/async function streamTranslateBatchWithCache[\s\S]*?\n\}(?=\n)/, 'batch streaming')
  ].join('\n');
  vm.runInNewContext(code, ctx);
  const got = {};
  const run = (texts) => ctx.streamTranslateBatchWithCache(
    { apiKey: 'k', baseUrl: 'https://api.test', model: 'm', protocol: 'openai' },
    texts.map((text) => ({ key: text, text })),
    '',
    (key, zh) => { got[key] = zh; },
    null
  );
  return { run, requests, got };
}

const answer = (it) => ({ i: it.i, t: `譯:${it.text}` });

test('paragraphs omitted by the model are resent once', async () => {
  const env = createStreamEnv((items, n) => (n === 1 ? items.filter((it) => it.i % 2 === 0) : items).map(answer));
  const res = await env.run(['a', 'b', 'c', 'd']);
  assert.deepEqual(env.requests, [['a', 'b', 'c', 'd'], ['b', 'd']]);
  assert.deepEqual(Object.keys(env.got).sort(), ['a', 'b', 'c', 'd']);
  assert.deepEqual(plain(res.missing), []);
});

test('paragraphs still missing after one resend are reported instead of thrown', async () => {
  const env = createStreamEnv((items) => items.filter((it) => it.text === 'a').map(answer));
  const res = await env.run(['a', 'b']);
  assert.equal(env.requests.length, 2);
  assert.deepEqual(plain(res.missing.map((it) => it.key)), ['b']);
});

test('an entirely empty answer raises EMPTY_RESPONSE after one resend', async () => {
  const env = createStreamEnv(() => []);
  await assert.rejects(env.run(['a', 'b']), (err) => err.errorCode === 'EMPTY_RESPONSE' && err.retryable === true);
  assert.equal(env.requests.length, 2);
});

test('echoed paragraphs are retried once and not resent as missing', async () => {
  const env = createStreamEnv((items, n) => (n === 1 ? items.map((it) => ({ i: it.i, t: it.text })) : []));
  const res = await env.run(['a']);
  assert.equal(env.requests.length, 2);
  assert.deepEqual(plain(res.missing.map((it) => it.key)), ['a']);
});

test('PDF pages in a hidden panel are never treated as near the viewport', () => {
  const ctx = { state: { activeTab: 'pdf' }, window: { innerHeight: 800 } };
  vm.runInNewContext(extractAppCode(/function isPageNearViewport[\s\S]*?\n\}/, 'isPageNearViewport'), ctx);
  const page = (rect, isVisible = false) => ({ isVisible, rowEl: { getBoundingClientRect: () => rect } });
  const zero = { top: 0, bottom: 0, width: 0, height: 0 };
  assert.equal(ctx.isPageNearViewport(page(zero, true)), false);
  assert.equal(ctx.isPageNearViewport(page({ top: 900, bottom: 1700, width: 300, height: 800 })), true);
  assert.equal(ctx.isPageNearViewport(page({ top: 5000, bottom: 5800, width: 300, height: 800 })), false);
  ctx.state.activeTab = 'settings';
  assert.equal(ctx.isPageNearViewport(page({ top: 0, bottom: 800, width: 300, height: 800 }, true)), false);
  assert.equal((APP_JS.match(/isPageNearViewport\(pageRec\)/g) || []).length, 4, 'definition plus all three callers');
});

test('the header language list uses short labels, the settings list keeps full ones', () => {
  const makeSelect = () => ({
    options: [], value: '',
    replaceChildren() { this.options = []; },
    appendChild(opt) { this.options.push(opt); }
  });
  const ctx = {
    state: { settings: { targetLang: 'ja', customTargetLang: 'Polish' } },
    dom: { globalLangSelect: makeSelect(), setTargetLang: makeSelect() },
    document: { createElement: () => ({}) }
  };
  vm.runInNewContext(
    `${extractAppCode(/const LATIN_FONTS = [\s\S]*?\nconst TARGET_LANGUAGES = \{[\s\S]*?\n\};/, 'TARGET_LANGUAGES')}
    ${extractAppCode(/function populateLanguageDropdowns[\s\S]*?\n\}/, 'populateLanguageDropdowns')}
    populateLanguageDropdowns();`,
    ctx
  );
  const text = (select, id) => select.options.find((opt) => opt.value === id).textContent;
  assert.equal(text(ctx.dom.globalLangSelect, 'zh-TW'), '繁中');
  assert.equal(text(ctx.dom.globalLangSelect, 'custom'), '自訂');
  assert.equal(text(ctx.dom.setTargetLang, 'zh-TW'), '繁體中文（台灣）');
  assert.equal(text(ctx.dom.setTargetLang, 'custom'), '自訂 (Polish)');
  assert.equal(ctx.dom.globalLangSelect.value, 'ja');
  assert.equal(ctx.dom.setTargetLang.value, 'ja');
});

test('tapping the status in the error state shows the whole error in the notice', () => {
  let onClick = null;
  const calls = [];
  const badge = { dataset: { state: 'error' }, addEventListener: (_type, fn) => { onClick = fn; } };
  const ctx = {
    dom: { globalStatusBadge: badge, globalStatusText: { textContent: '金鑰驗證失敗 (401)', title: 'API Key 無效 (401)：expired' } },
    hasReadyProvider: () => true,
    retryIncompleteTranslation: () => calls.push(['retry']),
    switchTab: (id) => calls.push(['tab', id]),
    showSyncBanner: (...args) => calls.push(['banner', ...args])
  };
  vm.runInNewContext(
    extractAppCode(/dom\.globalStatusBadge\?\.addEventListener\('click'[\s\S]*?\n  \}\);/, 'status badge handler'),
    ctx
  );
  onClick();
  assert.deepEqual(calls.splice(0), [
    ['tab', 'settings'],
    ['banner', '金鑰驗證失敗 (401)\nAPI Key 無效 (401)：expired', 'error']
  ]);
  ctx.dom.globalStatusText.title = ctx.dom.globalStatusText.textContent = '擷取失敗';
  onClick();
  assert.deepEqual(calls.splice(0), [['tab', 'settings'], ['banner', '擷取失敗', 'error']]);
  badge.dataset.state = 'warn';
  onClick();
  assert.deepEqual(calls.splice(0), [['retry']]);
});

test('model messages name the settings tab that exists', () => {
  assert.equal(/⚙|模型與 API 設定/.test(APP_JS), false);
  const ctx = {};
  vm.runInNewContext(extractAppCode(/function formatApiError[\s\S]*?\n\}/, 'formatApiError'), ctx);
  assert.equal(ctx.formatApiError({ message: 'x', errorCode: 'NO_MODEL' }).shortMsg, '未指定模型，請到設定選擇');
});

function createPdfOpenEnv(getDocument) {
  const makeDoc = (name, getPage) => ({
    name, numPages: 3, destroyed: false,
    async destroy() { this.destroyed = true; },
    getPage: getPage || (async () => ({ getViewport: () => ({ width: 600, height: 800 }) }))
  });
  const oldDoc = makeDoc('old');
  const controller = new AbortController();
  const el = () => ({ textContent: '', hidden: true, replaceChildren() {} });
  const log = [];
  const state = {
    pdfDoc: oldDoc, numPages: 12, docLoadToken: 4, pdfOpenToken: 4, translationEpoch: 7,
    activeAbortControllers: new Set([controller]),
    pages: new Map([[1, {}]]), translations: new Map([['k', '譯']]), mathPlaceholdersByKey: new Map(),
    skippedEchoKeys: new Set(), cachedKeys: new Set(), pdfPosition: { page: 9, ratio: 0.5 },
    tabScroll: { pdf: 10 }, currentPage: 9, docTitle: 'Old', lastError: ''
  };
  const ctx = {
    state, console, Uint8Array, URL,
    document: { baseURI: 'https://pwa.test/native-read/?url=x' },
    pdfjsLib: { getDocument: () => getDocument(makeDoc) },
    window: { innerWidth: 390 },
    dom: {
      pdfPagesContainer: el(), pdfLoadingTitle: el(), pdfLoadingSub: el(), pdfZoomResetBtn: el(), pdfPageIndicator: el()
    },
    showPdfStage: (stage) => log.push(stage),
    showPdfError: () => log.push(`error, back=${Boolean(state.pdfDoc)}`),
    closeComparePopover() {}, buildPdfPageShells() {}, syncCurrentPageFromViewport() {},
    updatePdfStatusBadge() {}, setupPdfObservers() {},
    abortAllActiveRequests() { for (const c of state.activeAbortControllers) c.abort(); }
  };
  vm.runInNewContext(
    extractAppCode(/function hasPdfMagicHeader[\s\S]*?async function openPdfFromArrayBuffer[\s\S]*?\n\}(?=\n)/, 'PDF open'),
    ctx
  );
  const open = (text, title = 'New') => ctx.openPdfFromArrayBuffer(new TextEncoder().encode(text).buffer, { title });
  const assertOldKept = () => {
    assert.equal(state.pdfDoc, oldDoc);
    assert.equal(oldDoc.destroyed, false);
    assert.equal(controller.signal.aborted, false);
    assert.equal(state.pages.size, 1);
    assert.equal(state.translations.get('k'), '譯');
    assert.equal(state.translationEpoch, 7);
    assert.equal(state.docLoadToken, 4, 'page renders of the open document stay valid');
    assert.deepEqual(state.pdfPosition, { page: 9, ratio: 0.5 });
    assert.equal(state.docTitle, 'Old');
    assert.deepEqual(log, ['loading', 'error, back=true']);
  };
  return { state, oldDoc, controller, log, open, assertOldKept };
}

test('a file that cannot be opened leaves the current PDF untouched', async () => {
  const notPdf = createPdfOpenEnv(() => assert.fail('must not be parsed'));
  await notPdf.open('zzz');
  notPdf.assertOldKept();

  const corrupt = createPdfOpenEnv(() => ({ promise: Promise.reject(new Error('Invalid PDF structure')) }));
  await corrupt.open('%PDF-1.7 broken');
  corrupt.assertOldKept();

  let created;
  const badPage = createPdfOpenEnv((makeDoc) => {
    created = makeDoc('new', async () => { throw new Error('bad page'); });
    return { promise: Promise.resolve(created) };
  });
  await badPage.open('%PDF-1.7');
  badPage.assertOldKept();
  assert.equal(created.destroyed, true);
});

test('a readable PDF replaces the current one, and the newest of two opens wins', async () => {
  const resolvers = [];
  const docs = [];
  const env = createPdfOpenEnv((makeDoc) => {
    docs.push(makeDoc(`new${docs.length}`));
    return { promise: new Promise((resolve) => resolvers.push(resolve)) };
  });
  const first = env.open('%PDF-1.7', 'First');
  const second = env.open('%PDF-1.7', 'Second');
  resolvers[1](docs[1]);
  await second;
  resolvers[0](docs[0]);
  await first;
  assert.equal(env.state.pdfDoc, docs[1]);
  assert.equal(env.state.docTitle, 'Second');
  assert.equal(docs[0].destroyed, true);
  assert.equal(docs[1].destroyed, false);
  assert.equal(env.oldDoc.destroyed, true);
  assert.equal(env.controller.signal.aborted, true);
  assert.equal(env.state.translations.size, 0);
  assert.equal(env.state.translationEpoch, 8);
  assert.equal(env.state.docLoadToken, 5);
  assert.equal(env.state.pdfPosition, null);
  assert.deepEqual(env.log, ['loading', 'loading', 'pages']);
});
