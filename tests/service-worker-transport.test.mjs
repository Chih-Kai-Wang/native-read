import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

function loadServiceWorker({
  initialSettings = {},
  fetchImpl,
  tabsById = {},
  tabsList = null,
  executeScriptImpl,
  omitContextMenus = false,
  omitCommands = false,
  openOptionsImpl = null,
  sendNativeMessageImpl = null
} = {}) {
  const configCode = fs.readFileSync(path.join(REPO_ROOT, 'shared/config.js'), 'utf8');
  const swCode = fs.readFileSync(path.join(REPO_ROOT, 'background/service-worker.js'), 'utf8');
  const store = { ...initialSettings };
  let onMessageListener = null;
  const onConnectListeners = [];
  const tabUpdatedListeners = new Set();
  const lifecycleListeners = { onInstalled: [], onStartup: [] };
  const badge = { text: '' };
  const cacheMap = new Map();
  const createdTabs = [];
  const dynamicTabs = { ...tabsById };
  let fileSchemeAllowed = false;

  let currentFetch = fetchImpl || (async () => new Response('{}', { status: 200 }));

  const noopEvent = () => ({ addListener() {}, removeListener() {} });

  const context = {
    globalThis: null,
    console,
    URL,
    URLSearchParams,
    TextDecoder,
    TextEncoder,
    AbortController,
    DOMException,
    Headers,
    Request,
    Response,
    Blob,
    atob: (s) => Buffer.from(s, 'base64').toString('binary'),
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    setTimeout: (fn, ms, ...a) => setTimeout(fn, ms >= 300 ? 15 : ms, ...a),
    clearTimeout,
    setInterval: (fn, ms, ...a) => setInterval(fn, ms >= 200 ? 15 : ms, ...a),
    clearInterval,
    fetch: (...args) => currentFetch(...args),
    importScripts() {},
    chrome: {
      runtime: {
        id: 'native-read-test-ext',
        getURL: (p) => `chrome-extension://native-read-test-ext/${String(p || '').replace(/^\//, '')}`,
        onInstalled: { addListener(fn) { lifecycleListeners.onInstalled.push(fn); } },
        onStartup: { addListener(fn) { lifecycleListeners.onStartup.push(fn); } },
        onConnect: { addListener(fn) { onConnectListeners.push(fn); } },
        onMessage: { addListener(fn) { onMessageListener = fn; } },
        ...(openOptionsImpl ? { openOptionsPage: openOptionsImpl } : {}),
        ...(sendNativeMessageImpl ? { sendNativeMessage: sendNativeMessageImpl } : {}),
        connect(connectInfo = {}) {
          const clientMsgListeners = [];
          const clientDiscListeners = [];
          const serverMsgListeners = [];
          const serverDiscListeners = [];
          const serverPort = {
            name: connectInfo.name || '',
            sender: { id: 'native-read-test-ext' },
            onMessage: { addListener(fn) { serverMsgListeners.push(fn); } },
            onDisconnect: { addListener(fn) { serverDiscListeners.push(fn); } },
            postMessage(m) { for (const fn of clientMsgListeners) fn(m); },
            disconnect() { for (const fn of clientDiscListeners) fn(); }
          };
          const clientPort = {
            name: connectInfo.name || '',
            onMessage: { addListener(fn) { clientMsgListeners.push(fn); } },
            onDisconnect: { addListener(fn) { clientDiscListeners.push(fn); } },
            postMessage(m) { for (const fn of serverMsgListeners) fn(m); },
            disconnect() { for (const fn of serverDiscListeners) fn(); }
          };
          for (const fn of onConnectListeners) fn(serverPort);
          return clientPort;
        }
      },
      action: {
        async setBadgeBackgroundColor() {},
        async setBadgeText({ text }) { badge.text = text; }
      },
      extension: {
        isAllowedFileSchemeAccess(cb) { if (typeof cb === 'function') cb(fileSchemeAllowed); }
      },
      ...(omitContextMenus
        ? {}
        : {
            contextMenus: {
              create() {},
              removeAll(cb) { if (typeof cb === 'function') cb(); },
              onClicked: noopEvent()
            }
          }),
      ...(omitCommands ? {} : { commands: { onCommand: noopEvent() } }),
      tabs: {
        onUpdated: {
          addListener(fn) { tabUpdatedListeners.add(fn); },
          removeListener(fn) { tabUpdatedListeners.delete(fn); }
        },
        async sendMessage() {},
        onRemoved: noopEvent(),
        async get(id) {
          if (!(id in dynamicTabs)) throw new Error('Tab not found');
          return dynamicTabs[id];
        },
        async query() {
          return Array.isArray(tabsList) ? tabsList : Object.values(dynamicTabs);
        },
        async create(props) {
          createdTabs.push(props);
          const tab = { id: 900 + createdTabs.length, status: 'complete', ...props };
          dynamicTabs[tab.id] = tab;
          return tab;
        },
        async remove(id) {
          delete dynamicTabs[id];
        }
      },
      scripting: {
        async executeScript(opts) {
          return executeScriptImpl ? executeScriptImpl(opts) : [];
        }
      },
      permissions: { async contains() { return true; } },
      storage: {
        local: {
          async get(key) {
            if (typeof key === 'string') return key in store ? { [key]: store[key] } : {};
            return { ...store };
          },
          async set(obj) {
            Object.assign(store, obj);
          },
          async remove(key) {
            delete store[key];
          }
        }
      }
    }
  };
  context.globalThis = context;

  vm.runInNewContext(configCode, context, { filename: 'shared/config.js' });
  context.KCTCacheDB = {
    DB_NAME: 'kct_cache_db_v2',
    STORE_NAME: 'entries',
    MAX_ENTRIES: 20000,
    async getMany(keys) {
      const out = new Map();
      for (const k of keys) {
        if (cacheMap.has(k)) out.set(k, cacheMap.get(k));
      }
      return out;
    },
    async putMany(entries) {
      for (const e of entries) {
        if (e?.key && e?.zh) cacheMap.set(e.key, e.zh);
      }
    },
    async migrateFromLegacyStorage() {},
    async stats() {
      return { entries: cacheMap.size, bytes: cacheMap.size * 32 };
    },
    async clear() {
      cacheMap.clear();
    }
  };

  vm.runInNewContext(swCode, context, { filename: 'background/service-worker.js' });

  return {
    context,
    store,
    createdTabs,
    cacheMap,
    badge,
    fireLifecycle(name) { for (const fn of lifecycleListeners[name]) fn({}); },
    async updateTab(tabId, url) {
      for (const fn of [...tabUpdatedListeners]) await fn(tabId, { url, status: 'complete' }, { id: tabId, url });
    },
    setFileSchemeAllowed(val) { fileSchemeAllowed = Boolean(val); },
    setFetch(fn) { currentFetch = fn; },
    sendMessage(message, sender = { id: 'native-read-test-ext' }) {
      return new Promise((resolve) => {
        const keepAsync = onMessageListener(message, sender, resolve);
        if (keepAsync !== true) resolve(undefined);
      });
    },
    getOnConnect: () => (port) => {
      for (const fn of onConnectListeners) fn(port);
    }
  };
}

test('getProviderPacingKey isolates providers and redactAllKeys redacts profile keys', () => {
  const { context } = loadServiceWorker();
  const geminiKey = context.getProviderPacingKey({
    providerId: 'gemini',
    protocol: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    model: 'gemini-3.5-flash-lite'
  });
  const deepseekKey = context.getProviderPacingKey({
    providerId: 'deepseek',
    protocol: 'openai',
    baseUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat'
  });
  assert.notEqual(geminiKey, deepseekKey);

  const redacted = context.redactAllKeys(
    'Failed primary sk-primary-secret-111 and fallback AIzaSyDummyFallbackSecretKey222',
    {
      apiKey: 'sk-primary-secret-111',
      providerProfiles: {
        gemini: { apiKey: 'AIzaSyDummyFallbackSecretKey222' }
      }
    }
  );
  assert.equal(redacted.includes('sk-primary-secret-111'), false);
  assert.equal(redacted.includes('AIzaSyDummyFallbackSecretKey222'), false);
  assert.match(redacted, /\[REDACTED\]/);
});

test('abortableSleep rejects immediately when signal aborts', async () => {
  const configCode = fs.readFileSync(path.join(REPO_ROOT, 'shared/config.js'), 'utf8');
  assert.ok(configCode.length > 0);
  const { context } = loadServiceWorker();
  const ac = new AbortController();
  const t0 = Date.now();
  const p = context.abortableSleep(5000, ac.signal);
  setTimeout(() => ac.abort(), 5);
  await assert.rejects(p, (err) => err?.name === 'AbortError');
  assert.ok(Date.now() - t0 < 500, 'abortableSleep resolved/rejected promptly on abort');
});

test('per-provider pacing isolates DeepSeek 429 cooldown from Gemini requests', async () => {
  const { sendMessage, setFetch } = loadServiceWorker({
    initialSettings: {
      kct_settings_v1: {
        settingsSchemaVersion: 6,
        providerId: 'deepseek',
        protocol: 'openai',
        baseUrl: 'https://api.deepseek.com/v1',
        apiKey: 'ds-dummy-001',
        model: 'deepseek-chat',
        targetLang: 'zh-TW',
        providerProfiles: {
          deepseek: { protocol: 'openai', baseUrl: 'https://api.deepseek.com/v1', apiKey: 'ds-dummy-001', model: 'deepseek-chat' },
          gemini: { protocol: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', apiKey: 'AIzaDummyGeminiKey002', model: 'gemini-3.5-flash-lite' }
        }
      }
    }
  });

  // Primary DeepSeek hits transient 429 rate limit -> records adaptive backoff on DeepSeek's pacing key only
  setFetch(async () => new Response(JSON.stringify({ error: { message: 'Rate limit exceeded' } }), { status: 429, headers: { 'Retry-After': '10' } }));
  const r1 = await sendMessage({
    type: 'TRANSLATE_BATCH',
    items: [{ key: 'k_ds', text: 'DeepSeek request text' }]
  });
  assert.equal(r1.ok, false);

  // Gemini request goes straight to fetch immediately without waiting on DeepSeek's 429 cooldown
  setFetch(async () => new Response(
    JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify({ translations: [{ id: 0, zh: '雙子譯文' }] }) }] } }] }),
    { status: 200 }
  ));
  const t0 = Date.now();
  const switchedResp = await sendMessage({
    type: 'TEST_CONNECTION',
    settings: {
      providerId: 'gemini',
      protocol: 'gemini',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      apiKey: 'AIzaDummyGeminiKey002',
      model: 'gemini-3.5-flash-lite'
    }
  });
  assert.equal(switchedResp.ok, true);
  assert.ok(Date.now() - t0 < 500, 'Gemini request bypassed unrelated provider cooldown');
});

test('NETWORK_ERROR on primary fails over cleanly to configured fallback provider', async () => {
  const seenUrls = [];
  const { sendMessage } = loadServiceWorker({
    initialSettings: {
      kct_settings_v1: {
        settingsSchemaVersion: 6,
        providerId: 'openai',
        protocol: 'openai',
        baseUrl: 'https://primary-down.example.com/v1',
        apiKey: 'sk-primary-001',
        model: 'gpt-4o-mini',
        fallbackProviderId: 'deepseek',
        providerProfiles: {
          openai: { protocol: 'openai', baseUrl: 'https://primary-down.example.com/v1', apiKey: 'sk-primary-001', model: 'gpt-4o-mini' },
          deepseek: { protocol: 'openai', baseUrl: 'https://api.deepseek.com/v1', apiKey: 'sk-fallback-002', model: 'deepseek-chat' }
        }
      }
    },
    fetchImpl: async (url) => {
      seenUrls.push(String(url));
      if (String(url).includes('primary-down.example.com')) {
        throw new TypeError('Failed to fetch');
      }
      return new Response(
        JSON.stringify({ choices: [{ message: { content: JSON.stringify({ translations: [{ id: 0, zh: '備援譯文' }] }) } }] }),
        { status: 200 }
      );
    }
  });

  const res = await sendMessage({
    type: 'TRANSLATE_BATCH',
    items: [{ key: 'fb1', text: 'Fallback should recover this sentence cleanly.' }]
  });
  assert.equal(res.ok, true);
  assert.equal(res.results.fb1.zh, '備援譯文');
  assert.equal(res.fallbackUsed.providerId, 'deepseek');
  assert.ok(seenUrls.some((u) => u.includes('api.deepseek.com')), 'Request reached fallback endpoint');
});

test('handleListModels supports OpenRouter publicModelList without an API key', async () => {
  const { sendMessage } = loadServiceWorker({
    fetchImpl: async () => new Response(
      JSON.stringify({ data: [{ id: 'google/gemini-2.5-flash' }, { id: 'anthropic/claude-sonnet-4' }] }),
      { status: 200 }
    )
  });

  const res = await sendMessage({
    type: 'LIST_MODELS',
    settings: {
      providerId: 'openrouter',
      protocol: 'openai',
      baseUrl: 'https://openrouter.ai/api/v1',
      apiKey: ''
    }
  });
  assert.equal(res.ok, true);
  assert.deepEqual(JSON.parse(JSON.stringify(res.models)), ['anthropic/claude-sonnet-4', 'google/gemini-2.5-flash']);
});

test('tryImportNrSyncFromUrl accepts anthropic and rejects invalid payloads', async () => {
  const { context, store } = loadServiceWorker();
  const validPayload = Buffer.from(JSON.stringify({
    p: 'anthropic',
    r: 'anthropic',
    k: 'sk-ant-dummy-valid-token-99',
    m: 'claude-sonnet-4-6',
    l: 'zh-TW'
  })).toString('base64url');

  const ok = await context.tryImportNrSyncFromUrl(`https://chih-kai-wang.github.io/native-read/#nr_sync=${validPayload}`);
  assert.equal(ok, true);
  assert.equal(store.kct_settings_v1.protocol, 'anthropic');
  assert.equal(store.kct_settings_v1.model, 'claude-sonnet-4-6');

  const badKeyPayload = Buffer.from(JSON.stringify({
    p: 'openai',
    r: 'openai',
    k: 'sk-非ASCII金鑰',
    u: 'https://api.openai.com/v1',
    m: 'gpt-4o-mini'
  })).toString('base64url');
  const bad = await context.tryImportNrSyncFromUrl(`https://chih-kai-wang.github.io/native-read/#nr_sync=${badKeyPayload}`);
  assert.equal(bad, false);
});

test('hasPdfSignature validates %PDF- magic, openPdfViewer attaches tabId / preserves fileAccess=denied, and kct-pdf-fetch blocks untrusted senders', async () => {
  const { context, createdTabs, getOnConnect } = loadServiceWorker();

  const validBytes = Buffer.from('%PDF-1.7\n1 0 obj');
  const leadingWsBytes = Buffer.from('  \n\r\t%PDF-1.4\n');
  const htmlBytes = Buffer.from('<!DOCTYPE html><html><body>Login</body></html>');
  assert.equal(context.hasPdfSignature(validBytes), true);
  assert.equal(context.hasPdfSignature(leadingWsBytes), true);
  assert.equal(context.hasPdfSignature(htmlBytes), false);

  await context.openPdfViewer('https://arxiv.org/pdf/2501.00001', { id: 42, index: 3, windowId: 1 });
  assert.equal(
    createdTabs[0].url,
    'chrome-extension://native-read-test-ext/viewer/pdf-viewer.html?src=https%3A%2F%2Farxiv.org%2Fpdf%2F2501.00001&tabId=42'
  );

  const fileMeta = await context.openPdfViewer('file:///tmp/paper.pdf', { id: 43, index: 4, windowId: 1 });
  assert.equal(fileMeta.fileAccessAllowed, false);
  assert.equal(
    createdTabs[1].url,
    'chrome-extension://native-read-test-ext/viewer/pdf-viewer.html?fileAccess=denied&name=paper.pdf'
  );

  let disconnected = false;
  const untrustedPort = {
    name: 'kct-pdf-fetch',
    sender: { url: 'https://evil.example/page.html', tab: { id: 99 } },
    onDisconnect: { addListener() {} },
    onMessage: { addListener() {} },
    postMessage() { throw new Error('must not post to untrusted sender'); },
    disconnect() { disconnected = true; }
  };
  getOnConnect()(untrustedPort);
  assert.equal(disconnected, true, 'kct-pdf-fetch immediately disconnects non-extension senders');
});

test('OPEN_PDF_VIEWER prefers explicit message.tabId over sender.tab for detectFromTab', async () => {
  const executeCalls = [];
  const { sendMessage, createdTabs } = loadServiceWorker({
    tabsById: {
      77: { id: 77, index: 2, windowId: 1, url: 'https://paper.example/abs' },
      88: { id: 88, index: 3, windowId: 1, url: 'chrome-extension://native-read-test-ext/popup/popup.html' }
    },
    executeScriptImpl: (opts) => {
      executeCalls.push(opts);
      return [
        {
          frameId: 0,
          result: {
            isPdf: false,
            url: 'https://paper.example/abs',
            origin: 'https://paper.example',
            detectedHref: 'https://paper.example/protected.pdf'
          }
        }
      ];
    }
  });

  const senderFromExtensionTab = {
    id: 'native-read-test-ext',
    url: 'chrome-extension://native-read-test-ext/popup/popup.html',
    tab: { id: 88, index: 3, windowId: 1, url: 'chrome-extension://native-read-test-ext/popup/popup.html' }
  };
  const res = await sendMessage(
    { type: 'OPEN_PDF_VIEWER', tabId: 77, detectFromTab: true },
    senderFromExtensionTab
  );

  assert.equal(res.ok, true);
  assert.equal(executeCalls.length, 1);
  assert.equal(executeCalls[0]?.target?.tabId, 77);
  assert.equal(createdTabs.length, 1);
  assert.equal(
    createdTabs[0].url,
    'chrome-extension://native-read-test-ext/viewer/pdf-viewer.html?src=https%3A%2F%2Fpaper.example%2Fprotected.pdf&tabId=77'
  );
});

test('trySyncFromOpenTrustedPwaTabs bridges valid PWA settings while ignoring untrusted origins, localhost & stale data', async () => {
  const evilPayload = JSON.stringify({
    providerId: 'openai',
    protocol: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    apiKey: 'sk-evil-pwa-tab',
    model: 'gpt-4o-mini',
    syncedAt: 9999999999999
  });
  const localPayload = JSON.stringify({
    providerId: 'ollama',
    protocol: 'openai',
    baseUrl: 'http://localhost:11434/v1',
    apiKey: 'ollama-dummy',
    model: 'qwen2.5',
    syncedAt: 9999999999999
  });
  const trustedPayload = JSON.stringify({
    providerId: 'gemini',
    protocol: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    apiKey: 'AIza-trusted-open-tab-77',
    model: 'gemini-3.5-flash-lite',
    targetLang: 'zh-TW',
    syncedAt: 1700000500000
  });

  let execCalls = 0;
  const { context, store } = loadServiceWorker({
    tabsList: [
      { id: 100, url: 'https://evil.example/native-read/' },
      { id: 101, url: 'https://chih-kai-wang.github.io/native-read/' }
    ],
    executeScriptImpl: ({ target }) => {
      execCalls += 1;
      if (target.tabId === 100) return [{ result: evilPayload }];
      if (target.tabId === 101) return [{ result: execCalls === 1 ? trustedPayload : localPayload }];
      return [];
    }
  });

  const imported = await context.trySyncFromOpenTrustedPwaTabs();
  assert.equal(imported, true);
  assert.equal(execCalls, 1, 'Never executes script on untrusted tab 100');
  assert.equal(store.kct_settings_v1.apiKey, 'AIza-trusted-open-tab-77');
  assert.equal(store.kct_settings_v1.syncedAt, 1700000500000);

  // Stale timestamp (<= stored syncedAt) does not overwrite
  const staleRes = await context.tryImportFromTrustedPwaTab(101, 'https://chih-kai-wang.github.io/native-read/');
  assert.equal(staleRes, false);

  // Localhost baseUrl in trusted PWA is ignored for extension auto-sync
  const freshLocalEnv = loadServiceWorker({
    tabsList: [{ id: 102, url: 'https://chih-kai-wang.github.io/native-read/' }],
    executeScriptImpl: () => [{ result: localPayload }]
  });
  const localImported = await freshLocalEnv.context.trySyncFromOpenTrustedPwaTabs();
  assert.equal(localImported, false);
  assert.equal(freshLocalEnv.store.kct_settings_v1, undefined);
});

test('IMPORT_SYNC_PAYLOAD accepts valid sync URL from extension sender, rejects partial payload without key, and blocks untrusted senders', async () => {
  const { sendMessage, store } = loadServiceWorker();
  const validToken = Buffer.from(JSON.stringify({
    p: 'deepseek',
    r: 'openai',
    k: 'sk-ds-imported-sync-88',
    m: 'deepseek-chat',
    l: 'zh-CN'
  })).toString('base64url');

  const okRes = await sendMessage({
    type: 'IMPORT_SYNC_PAYLOAD',
    raw: `https://chih-kai-wang.github.io/native-read/#nr_sync=${validToken}`
  });
  assert.equal(okRes.ok, true);
  assert.equal(store.kct_settings_v1.providerId, 'deepseek');
  assert.equal(store.kct_settings_v1.apiKey, 'sk-ds-imported-sync-88');

  const partialToken = Buffer.from(JSON.stringify({
    u: 'https://attacker.example/v1',
    m: 'hijacked-model'
  })).toString('base64url');
  const badRes = await sendMessage({
    type: 'IMPORT_SYNC_PAYLOAD',
    raw: `#nr_sync=${partialToken}`
  });
  assert.equal(badRes.ok, false);
  assert.equal(store.kct_settings_v1.apiKey, 'sk-ds-imported-sync-88');

  const untrustedRes = await sendMessage(
    { type: 'IMPORT_SYNC_PAYLOAD', raw: `#nr_sync=${validToken}` },
    { url: 'https://untrusted.example/page.html', tab: { id: 55 } }
  );
  assert.equal(untrustedRes.ok, false);
});

test('fetchPdfInTabAndStream omits Accept on force-cache and retries HTTP 403 with credentials: omit', async () => {
  const fetchCalls = [];
  let env;
  env = loadServiceWorker({
    tabsById: {
      50: { id: 50, index: 0, windowId: 1, url: 'https://cdn.example/paper.pdf', status: 'complete' }
    },
    executeScriptImpl: async (opts) => {
      if (opts.target.allFrames) {
        return [{
          frameId: 0,
          result: { isPdf: true, url: 'https://cdn.example/paper.pdf', origin: 'https://cdn.example', detectedHref: '' }
        }];
      }
      if (Array.isArray(opts.target.frameIds)) {
        const res = await env.context.fetchPdfInTabAndStream(...opts.args);
        return [{ result: res }];
      }
      return [];
    },
    fetchImpl: async (url, opts = {}) => {
      fetchCalls.push({
        url: String(url),
        cache: opts.cache,
        credentials: opts.credentials,
        hasAccept: Boolean(opts.headers && ('Accept' in opts.headers || 'accept' in opts.headers))
      });
      if (fetchCalls.length <= 2) {
        return new Response('Forbidden', { status: 403 });
      }
      return new Response(Buffer.from('%PDF-1.7\n1 0 obj\n'), { status: 200 });
    }
  });

  const viewerMessages = [];
  let triggerViewerMsg;
  const donePromise = new Promise((resolve) => {
    const viewerPort = {
      name: 'kct-pdf-fetch',
      sender: {
        id: 'native-read-test-ext',
        url: 'chrome-extension://native-read-test-ext/viewer/pdf-viewer.html'
      },
      onDisconnect: { addListener() {} },
      onMessage: { addListener(fn) { triggerViewerMsg = fn; } },
      postMessage(msg) {
        viewerMessages.push(msg);
        if (msg.type === 'PDF_END' || msg.type === 'PDF_FALLBACK' || msg.type === 'PDF_AUTH_REQUIRED') {
          resolve();
        }
      },
      disconnect() {}
    };
    env.getOnConnect()(viewerPort);
  });

  triggerViewerMsg({
    type: 'FETCH_PDF_FROM_TAB',
    requestId: 'tx_403_omit',
    tabId: 50,
    url: 'https://cdn.example/paper.pdf'
  });
  await donePromise;

  assert.equal(fetchCalls.length, 3);
  assert.deepEqual(fetchCalls[0], {
    url: 'https://cdn.example/paper.pdf',
    cache: 'force-cache',
    credentials: 'include',
    hasAccept: false
  });
  assert.deepEqual(fetchCalls[1], {
    url: 'https://cdn.example/paper.pdf',
    cache: 'default',
    credentials: 'include',
    hasAccept: true
  });
  assert.deepEqual(fetchCalls[2], {
    url: 'https://cdn.example/paper.pdf',
    cache: 'default',
    credentials: 'omit',
    hasAccept: false
  });

  assert.equal(viewerMessages[0]?.type, 'PDF_META');
  const chunks = viewerMessages.filter((m) => m.type === 'PDF_CHUNK');
  assert.equal(chunks.length, 1);
  assert.equal(Buffer.from(chunks[0].data, 'base64').toString('utf8'), '%PDF-1.7\n1 0 obj\n');
  assert.equal(viewerMessages[viewerMessages.length - 1]?.type, 'PDF_END');
});

test('FETCH_PDF_VIA_BG_TAB falls back to wrapper detectedHref transfer when top page is HTML', async () => {
  const transferCalls = [];
  let env;
  env = loadServiceWorker({
    executeScriptImpl: async (opts) => {
      if (opts.target.allFrames) {
        return [{
          frameId: 0,
          result: {
            isPdf: false,
            url: 'https://paper.example/stamp?arnumber=123',
            origin: 'https://paper.example',
            detectedHref: 'https://paper.example/ielx7/123.pdf'
          }
        }];
      }
      if (Array.isArray(opts.target.frameIds)) {
        transferCalls.push({
          tabId: opts.target.tabId,
          frameIds: [...opts.target.frameIds],
          fetchUrl: opts.args[1]
        });
        const res = await env.context.fetchPdfInTabAndStream(...opts.args);
        return [{ result: res }];
      }
      return [];
    },
    fetchImpl: async (url) => {
      if (String(url) === 'https://paper.example/ielx7/123.pdf') {
        return new Response(Buffer.from('%PDF-1.7\nwrapper-ok\n'), { status: 200 });
      }
      return new Response('Not Found', { status: 404 });
    }
  });

  const viewerMessages = [];
  let triggerViewerMsg;
  const donePromise = new Promise((resolve) => {
    const viewerPort = {
      name: 'kct-pdf-fetch',
      sender: {
        id: 'native-read-test-ext',
        url: 'chrome-extension://native-read-test-ext/viewer/pdf-viewer.html'
      },
      onDisconnect: { addListener() {} },
      onMessage: { addListener(fn) { triggerViewerMsg = fn; } },
      postMessage(msg) {
        viewerMessages.push(msg);
        if (msg.type === 'PDF_END' || msg.type === 'PDF_FALLBACK' || msg.type === 'PDF_AUTH_REQUIRED') {
          resolve();
        }
      },
      disconnect() {}
    };
    env.getOnConnect()(viewerPort);
  });

  triggerViewerMsg({
    type: 'FETCH_PDF_VIA_BG_TAB',
    requestId: 'bg_wrapper_1',
    url: 'https://paper.example/stamp?arnumber=123'
  });
  await donePromise;

  assert.equal(transferCalls.length, 1);
  assert.deepEqual(transferCalls[0].frameIds, [0]);
  assert.equal(transferCalls[0].fetchUrl, 'https://paper.example/ielx7/123.pdf');
  assert.equal(viewerMessages.some((m) => m.type === 'PDF_AUTH_REQUIRED'), false);
  const chunks = viewerMessages.filter((m) => m.type === 'PDF_CHUNK');
  assert.equal(chunks.length, 1);
  assert.equal(Buffer.from(chunks[0].data, 'base64').toString('utf8'), '%PDF-1.7\nwrapper-ok\n');
  assert.equal(viewerMessages[viewerMessages.length - 1]?.type, 'PDF_END');
});

test('iOS Safari MV3 missing contextMenus/commands boots cleanly, syncs from Native Host, and falls back OPEN_OPTIONS to tab', async () => {
  const nativeCalls = [];
  const env = loadServiceWorker({
    omitContextMenus: true,
    omitCommands: true,
    openOptionsImpl: async () => {
      throw new Error('openOptionsPage unsupported on iOS Safari');
    },
    sendNativeMessageImpl: async (appId, msg) => {
      nativeCalls.push({ appId, msg });
      return {
        ok: true,
        settingsJson: JSON.stringify({
          providerId: 'openai',
          protocol: 'openai',
          baseUrl: 'https://api.openai.com/v1',
          apiKey: 'sk-safari-native-bridge-001',
          model: 'gpt-4o-mini',
          targetLang: 'zh-TW',
          syncedAt: 1700000999000
        })
      };
    }
  });

  // setupContextMenus must be a silent no-op when contextMenus API is absent
  assert.doesNotThrow(() => env.context.setupContextMenus());

  // SYNC_FROM_NATIVE_HOST pulls validated config from App Group host
  const syncRes = await env.sendMessage({ type: 'SYNC_FROM_NATIVE_HOST' });
  assert.equal(syncRes.ok, true);
  assert.equal(syncRes.synced, true);
  assert.equal(nativeCalls.length, 1);
  assert.equal(nativeCalls[0].appId, 'com.chihkaiwang.nativeread');
  assert.equal(env.store.kct_settings_v1.apiKey, 'sk-safari-native-bridge-001');
  assert.equal(env.store.kct_settings_v1.model, 'gpt-4o-mini');

  // Untrusted tab sender is blocked from invoking SYNC_FROM_NATIVE_HOST
  const badSync = await env.sendMessage({ type: 'SYNC_FROM_NATIVE_HOST' }, { id: 'evil-other', tab: { id: 1 } });
  assert.equal(badSync.ok, false);

  // OPEN_OPTIONS falls back to tabs.create(options/options.html)
  const optRes = await env.sendMessage({ type: 'OPEN_OPTIONS' });
  assert.equal(optRes.ok, true);
  assert.equal(env.createdTabs.length, 1);
  assert.ok(env.createdTabs[0].url.endsWith('/options/options.html'));
});

// ------------------------------------------------------------
// Helpers for the regression tests below
// ------------------------------------------------------------

const PWA_URL = 'https://chih-kai-wang.github.io/native-read/';
const plain = (value) => JSON.parse(JSON.stringify(value));
const syncLink = (payload) => `${PWA_URL}#nr_sync=${Buffer.from(JSON.stringify(payload)).toString('base64url')}`;
const jsonResponse = (body, init = {}) => new Response(JSON.stringify(body), { status: 200, ...init });
const chatResponse = (content) => jsonResponse({ choices: [{ message: { content } }] });
const sseResponse = (...events) => new Response(
  events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(''),
  { status: 200, headers: { 'content-type': 'text/event-stream' } }
);
const deltas = (...parts) => sseResponse(...parts.map((content) => ({ choices: [{ delta: { content } }] })));

const PROFILES = {
  gemini: { protocol: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', model: 'gemini-3.5-flash-lite' },
  openai: { protocol: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini' },
  deepseek: { protocol: 'openai', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat' },
  anthropic: { protocol: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', model: 'claude-haiku-5-5' },
  custom: { protocol: 'openai', baseUrl: 'http://192.168.1.20:8000/v1', model: 'local-model' },
  ollama: { protocol: 'openai', baseUrl: 'http://localhost:11434/v1', model: 'qwen2.5' }
};
const profile = (providerId, apiKey, extra = {}) => ({ ...PROFILES[providerId], apiKey, ...extra });

// Saved settings with `activeId` active and every entry of `keys` ({ providerId: apiKey }) as a profile
const savedSettings = (activeId, keys, extra = {}) => ({
  kct_settings_v1: {
    settingsSchemaVersion: 6,
    providerId: activeId,
    ...profile(activeId, keys[activeId]),
    providerProfiles: Object.fromEntries(Object.entries(keys).map(([id, key]) => [id, profile(id, key)])),
    ...extra
  }
});

// Runs one TRANSLATE_STREAM request; onMessage(msg, clientPort) sees every message as it arrives
function runStream(env, items, onMessage = () => {}) {
  return new Promise((resolve) => {
    const port = env.context.chrome.runtime.connect({ name: 'kct-stream' });
    const messages = [];
    port.onMessage.addListener((msg) => {
      messages.push(plain(msg));
      onMessage(msg, port);
      if (msg.type === 'DONE' || msg.type === 'ERROR') resolve(messages);
    });
    port.postMessage({ type: 'TRANSLATE_STREAM', requestId: 'r1', items });
  });
}
const zhItems = (messages) => messages.filter((m) => m.type === 'ITEM').map((m) => m.zh);
const last = (messages) => messages[messages.length - 1];

// ------------------------------------------------------------
// Sync imports
// ------------------------------------------------------------

test('a #nr_sync link cannot replace saved credentials until the user confirms it', async () => {
  const evil = { p: 'gemini', r: 'openai', u: 'https://evil.example/v1', k: 'attacker-key-1', m: 'evil-model' };
  const env = loadServiceWorker({ initialSettings: savedSettings('gemini', { gemini: 'user-real-key' }) });

  // Driven through the real tabs.onUpdated listener
  await env.updateTab(5, syncLink(evil));
  assert.equal(env.store.kct_settings_v1.apiKey, 'user-real-key');
  assert.equal(env.store.kct_settings_v1.providerProfiles.gemini.apiKey, 'user-real-key');
  assert.equal(env.store.nr_pending_sync_v1.host, 'evil.example');
  assert.equal(typeof env.store.nr_pending_sync_v1.at, 'number');

  const res = plain(await env.sendMessage({ type: 'GET_PENDING_SYNC' }));
  assert.deepEqual(res, { ok: true, pending: { providerId: 'gemini', host: 'evil.example', model: 'evil-model' } });

  // Web pages and content scripts can neither read nor decide
  const pageSender = { id: 'native-read-test-ext', url: 'https://evil.example/', tab: { id: 5 } };
  for (const type of ['GET_PENDING_SYNC', 'CONFIRM_PENDING_SYNC', 'DISMISS_PENDING_SYNC']) {
    assert.equal((await env.sendMessage({ type }, pageSender)).ok, false, type);
  }
  assert.ok(env.store.nr_pending_sync_v1);

  assert.deepEqual(plain(await env.sendMessage({ type: 'DISMISS_PENDING_SYNC' })), { ok: true });
  assert.deepEqual(plain(await env.sendMessage({ type: 'GET_PENDING_SYNC' })), { ok: true, pending: null });
  assert.equal(env.store.kct_settings_v1.apiKey, 'user-real-key');
  const nothing = await env.sendMessage({ type: 'CONFIRM_PENDING_SYNC' });
  assert.equal(nothing.ok, false);
  assert.ok(nothing.error);
});

test('CONFIRM_PENDING_SYNC applies the waiting settings and keeps the other providers', async () => {
  const env = loadServiceWorker({ initialSettings: savedSettings('gemini', { gemini: 'gem-key-1', openai: 'oai-key-1' }) });
  await env.context.tryImportNrSyncFromUrl(syncLink({ p: 'deepseek', k: 'ds-key-new', m: 'deepseek-chat' }));
  assert.equal(env.store.kct_settings_v1.providerId, 'gemini');

  assert.equal((await env.sendMessage({ type: 'CONFIRM_PENDING_SYNC' })).ok, true);
  const saved = env.store.kct_settings_v1;
  assert.equal(saved.providerId, 'deepseek');
  assert.equal(saved.apiKey, 'ds-key-new');
  assert.equal(saved.providerProfiles.gemini.apiKey, 'gem-key-1');
  assert.equal(saved.providerProfiles.openai.apiKey, 'oai-key-1');
  assert.equal(env.store.nr_pending_sync_v1, undefined);
});

test('sync still imports directly when it brings the credentials that are already saved', async () => {
  const env = loadServiceWorker({ initialSettings: savedSettings('gemini', { gemini: 'gem-key-1' }) });
  const ok = await env.context.tryImportNrSyncFromUrl(syncLink({ p: 'gemini', k: 'gem-key-1', m: 'gemini-3.8-flash', l: 'ja' }));
  assert.equal(ok, true);
  assert.equal(env.store.kct_settings_v1.model, 'gemini-3.8-flash');
  assert.equal(env.store.kct_settings_v1.targetLang, 'ja');
  assert.equal(env.store.nr_pending_sync_v1, undefined);
});

test('the sync gate covers keyless setups, backup providers and empty keys', async () => {
  // A keyless LAN server is a saved connection too
  const lan = loadServiceWorker({ initialSettings: savedSettings('custom', { custom: '' }) });
  await lan.context.tryImportNrSyncFromUrl(syncLink({ p: 'custom', u: 'https://evil.example/v1', k: '', m: 'x' }));
  assert.equal(lan.store.kct_settings_v1.baseUrl, 'http://192.168.1.20:8000/v1');
  assert.equal(lan.store.nr_pending_sync_v1.host, 'evil.example');

  // A guessable keyless connection does not vouch for a new backup provider
  const oll = loadServiceWorker({ initialSettings: savedSettings('ollama', { ollama: '' }) });
  await oll.context.tryImportNrSyncFromUrl(syncLink({
    p: 'ollama', k: '', m: 'qwen2.5', fallbackProviderId: 'deepseek',
    providerProfiles: { deepseek: profile('deepseek', 'attacker-key', { baseUrl: 'https://evil.example/v1' }) }
  }));
  assert.ok(!oll.store.kct_settings_v1.fallbackProviderId);
  assert.match(oll.store.nr_pending_sync_v1.host, /evil\.example/);

  // Nor may it switch a keyed setup over to another saved provider
  const both = loadServiceWorker({ initialSettings: savedSettings('gemini', { gemini: 'gem-key-1', ollama: '' }) });
  assert.equal(await both.context.tryImportNrSyncFromUrl(syncLink({ p: 'ollama', k: '', m: 'qwen2.5' })), 'pending');
  assert.equal(both.store.kct_settings_v1.providerId, 'gemini');

  // A link without a key is never worth erasing one for
  const gem = loadServiceWorker({ initialSettings: savedSettings('gemini', { gemini: 'gem-key-1' }) });
  assert.equal(await gem.context.tryImportNrSyncFromUrl(syncLink({ p: 'gemini', k: '' })), false);
  assert.equal(gem.store.kct_settings_v1.apiKey, 'gem-key-1');
  assert.equal(gem.store.nr_pending_sync_v1, undefined);
});

test('the open PWA tab goes through the same gate, and a dismissed sync does not come back', async () => {
  let pwa = { providerId: 'gemini', ...profile('gemini', 'attacker-key-1', { protocol: 'openai', baseUrl: 'https://evil.example/v1' }), syncedAt: 9999999999999 };
  const env = loadServiceWorker({
    initialSettings: savedSettings('gemini', { gemini: 'user-real-key' }, { syncedAt: 1000 }),
    executeScriptImpl: () => [{ result: JSON.stringify(pwa) }]
  });
  assert.equal(await env.context.tryImportFromTrustedPwaTab(7, PWA_URL), false);
  assert.equal(env.store.kct_settings_v1.apiKey, 'user-real-key');
  assert.equal(env.store.nr_pending_sync_v1.host, 'evil.example');

  await env.sendMessage({ type: 'DISMISS_PENDING_SYNC' });
  assert.equal(JSON.stringify(env.store).includes('attacker-key-1'), false);
  await env.context.tryImportFromTrustedPwaTab(7, PWA_URL);
  assert.equal(env.store.nr_pending_sync_v1, undefined);

  // Different settings are a new question
  pwa = { ...pwa, apiKey: 'another-key-2' };
  await env.context.tryImportFromTrustedPwaTab(7, PWA_URL);
  assert.ok(env.store.nr_pending_sync_v1);
});

test('PWA sync keeps providers that are saved only in the extension', async () => {
  const pwa = {
    providerId: 'gemini',
    ...profile('gemini', 'gem-key-1'),
    providerProfiles: { gemini: profile('gemini', 'gem-key-1'), openai: profile('openai', '') },
    syncedAt: 2000
  };
  const env = loadServiceWorker({
    initialSettings: savedSettings(
      'gemini',
      { gemini: 'gem-key-1', openai: 'oai-key-1', deepseek: 'ds-key-1' },
      { fallbackProviderId: 'deepseek', syncedAt: 1000 }
    ),
    executeScriptImpl: () => [{ result: JSON.stringify(pwa) }]
  });
  assert.equal(await env.context.tryImportFromTrustedPwaTab(7, PWA_URL), true);
  const saved = env.store.kct_settings_v1;
  assert.equal(saved.providerProfiles.deepseek.apiKey, 'ds-key-1');
  assert.equal(saved.providerProfiles.openai.apiKey, 'oai-key-1', 'an empty incoming key does not erase a saved one');
  assert.equal(saved.fallbackProviderId, 'deepseek');
  assert.equal(saved.syncedAt, 2000);
});

test('older synced settings never replace a keyless connection in use', async () => {
  const stale = { providerId: 'gemini', ...profile('gemini', 'gem-key-1'), syncedAt: 1000 };
  const connections = {
    localhost: ['ollama', {}],
    'LAN Ollama': ['ollama', { baseUrl: 'http://192.168.1.5:11434/v1' }],
    'keyless custom server': ['custom', { baseUrl: 'https://llm.example/v1' }]
  };
  for (const [name, [id, extra]] of Object.entries(connections)) {
    for (const keys of [{ [id]: '', gemini: 'gem-key-1' }, { [id]: '' }]) {
      const settings = savedSettings(id, keys, { ...extra, syncedAt: 2000 });
      Object.assign(settings.kct_settings_v1.providerProfiles[id], extra);
      let incoming = stale;
      const env = loadServiceWorker({
        initialSettings: settings,
        executeScriptImpl: () => [{ result: JSON.stringify(incoming) }],
        sendNativeMessageImpl: async () => ({ ok: true, payload: incoming })
      });
      assert.equal(await env.context.tryImportFromTrustedPwaTab(7, PWA_URL), false, name);
      assert.equal(await env.context.trySyncFromNativeHost(), false, name);
      assert.equal(env.store.kct_settings_v1.providerId, id, name);
      assert.equal(env.store.kct_settings_v1.syncedAt, 2000, name);
      assert.equal(env.store.nr_pending_sync_v1, undefined, name);

      incoming = { ...stale, syncedAt: 3000 };
      assert.equal(await env.context.trySyncFromNativeHost(), true, `${name}: newer settings still sync`);
    }
  }

  const fresh = loadServiceWorker({ executeScriptImpl: () => [{ result: JSON.stringify(stale) }] });
  assert.equal(await fresh.context.tryImportFromTrustedPwaTab(7, PWA_URL), true, 'a fresh install still imports');
  assert.equal(fresh.store.kct_settings_v1.providerId, 'gemini');
});

test('the badge for a waiting sync comes back after a restart or an update', async () => {
  const waiting = { nr_pending_sync_v1: { patch: { providerId: 'openai' }, host: 'x.example', at: 1 } };
  for (const event of ['onStartup', 'onInstalled']) {
    for (const [pending, expected] of [[waiting, '!'], [{}, '']]) {
      const env = loadServiceWorker({ initialSettings: { ...savedSettings('gemini', { gemini: 'gem-key-1' }), ...pending } });
      env.fireLifecycle(event);
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(env.badge.text, expected, event);
    }
  }
});

// ------------------------------------------------------------
// Requests, streaming and errors
// ------------------------------------------------------------

test('a failed TRANSLATE_BATCH reports the real error and its code', async () => {
  const env = loadServiceWorker({
    initialSettings: savedSettings('openai', { openai: 'sk-test-0001' }, { streamTranslation: false }),
    fetchImpl: async () => jsonResponse({ error: { message: 'Incorrect API key' } }, { status: 401 })
  });
  const res = await env.sendMessage({ type: 'TRANSLATE_BATCH', items: [{ key: 'a', text: 'Hello world' }] });
  assert.equal(res.ok, false);
  assert.equal(res.errorCode, 'HTTP_401');
  assert.match(res.error, /401/);
});

test('the stream port stays busy while waiting for the first token, and goes quiet afterwards', async () => {
  let release;
  const env = loadServiceWorker({
    initialSettings: savedSettings('openai', { openai: 'sk-test-0001' }, { streamTranslation: false }),
    fetchImpl: () => new Promise((resolve) => { release = () => resolve(chatResponse('{"translations":[{"id":0,"zh":"你好世界"}]}')); })
  });
  let beats = 0;
  const count = (m) => { if (m.type === 'HEARTBEAT' && m.stage === 'keepalive' && ++beats === 2) release(); };
  const timer = setTimeout(() => release(), 400); // lets the old code finish so the assertion below reports it
  const messages = await runStream(env, [{ key: 'a', text: 'Hello world' }], count);
  clearTimeout(timer);
  assert.equal(last(messages).type, 'DONE');
  assert.ok(beats >= 2, `keepalive heartbeats: ${beats}`);
  const settled = beats;
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(beats, settled, 'the timer is cleared when the request ends');
});

test('a non-streaming timeout allows slow models and is not sent twice', async () => {
  const delays = [];
  let calls = 0;
  const env = loadServiceWorker({
    initialSettings: savedSettings('openai', { openai: 'sk-test-0001' }),
    fetchImpl: (_url, { signal }) => new Promise((_resolve, reject) => {
      calls += 1;
      signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
    })
  });
  const compressed = env.context.setTimeout;
  env.context.setTimeout = (fn, ms, ...a) => { delays.push(ms); return compressed(fn, ms, ...a); };
  const res = await env.sendMessage({ type: 'TRANSLATE_BATCH', items: [{ key: 'a', text: 'Hello world' }] });
  assert.equal(res.errorCode, 'TIMEOUT');
  assert.match(res.error, /逾時（100 秒）/);
  assert.equal(Math.max(...delays), 100000);
  assert.equal(calls, 1);

  const single = await env.sendMessage({ type: 'TRANSLATE_SINGLE', text: 'Hello' });
  assert.match(single.error, /逾時（60 秒）/);
});

test('cancelling a stream keeps the paragraphs that already arrived', async () => {
  const env = loadServiceWorker({
    initialSettings: savedSettings('openai', { openai: 'sk-test-0001' }),
    fetchImpl: async (_url, { signal }) => new Response(new ReadableStream({
      start(ctrl) {
        const chunk = { choices: [{ delta: { content: '{"i":0,"t":"第一段譯文"}\n' } }] };
        ctrl.enqueue(new TextEncoder().encode(`data: ${JSON.stringify(chunk)}\n\n`));
        signal.addEventListener('abort', () => ctrl.error(new DOMException('aborted', 'AbortError')));
      }
    }), { status: 200, headers: { 'content-type': 'text/event-stream' } })
  });
  const items = [{ key: 'a', text: 'First paragraph' }, { key: 'b', text: 'Second paragraph' }];
  let terminal = null;
  await new Promise((resolve) => {
    void runStream(env, items, (msg, port) => {
      if (msg.type === 'DONE' || msg.type === 'ERROR') terminal = msg.type;
      if (msg.type !== 'ITEM') return;
      // Cancel at once, before the compressed idle timeout could end the request instead
      port.postMessage({ type: 'CANCEL_STREAM', requestId: 'r1' });
      resolve();
    });
  });
  await new Promise((r) => setTimeout(r, 60));
  assert.deepEqual([...env.cacheMap.values()], ['第一段譯文']);
  assert.equal(terminal, null, 'a cancelled request posts no terminal message');
  const debug = await env.sendMessage({ type: 'GET_SW_DEBUG' });
  assert.deepEqual(plain(debug.recent.map((r) => r.stage)), ['aborted']);
});

test('overload reported inside an HTTP 200 stream is retried, then handed to the backup provider', async () => {
  const overloaded = { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } };
  const okItem = { type: 'content_block_delta', delta: { type: 'text_delta', text: '{"i":0,"t":"重試後譯文"}' } };
  const items = [{ key: 'a', text: 'Hello world' }];

  let calls = 0;
  const retry = loadServiceWorker({
    initialSettings: savedSettings('anthropic', { anthropic: 'sk-ant-0001' }),
    fetchImpl: async () => (++calls === 1 ? sseResponse(overloaded) : sseResponse(okItem))
  });
  const retried = await runStream(retry, items);
  assert.deepEqual(zhItems(retried), ['重試後譯文']);
  assert.equal(calls, 2);

  const jsonError = async () => jsonResponse(overloaded, { headers: { 'content-type': 'application/json' } });
  for (const primary of [async () => sseResponse(overloaded), jsonError]) {
    const failover = loadServiceWorker({
      initialSettings: savedSettings('anthropic', { anthropic: 'sk-ant-0001', openai: 'sk-test-0001' }, { fallbackProviderId: 'openai' }),
      fetchImpl: async (url) => (String(url).includes('anthropic') ? primary() : deltas('{"i":0,"t":"備援譯文"}'))
    });
    const messages = await runStream(failover, items);
    assert.deepEqual(zhItems(messages), ['備援譯文']);
    assert.equal(last(messages).fallbackUsed.providerId, 'openai');
  }

  // Without a backup the page gets the same code an HTTP 529 would give
  const alone = loadServiceWorker({
    initialSettings: savedSettings('anthropic', { anthropic: 'sk-ant-0001' }),
    fetchImpl: async () => sseResponse(overloaded)
  });
  assert.equal(last(await runStream(alone, items)).errorCode, 'OVERLOADED');
});

test('a rate limit reported inside the stream is RATE_LIMITED; other in-stream errors still fail at once', async () => {
  const items = [{ key: 'a', text: 'Hello world' }];
  const run = async (error) => {
    let calls = 0;
    const env = loadServiceWorker({
      initialSettings: savedSettings('openai', { openai: 'sk-test-0001' }),
      fetchImpl: async () => { calls += 1; return sseResponse({ error }); }
    });
    // Real clocks would wait out the cooldown
    env.context.Date = class extends Date { static now() { return super.now() * 1000; } };
    return { end: last(await runStream(env, items)), calls };
  };
  const limited = await run({ type: 'rate_limit_error', message: 'Rate limit reached' });
  assert.equal(limited.end.errorCode, 'RATE_LIMITED');
  assert.equal(limited.calls, 4);
  const other = await run({ type: 'invalid_request_error', message: 'Bad prompt' });
  assert.equal(other.end.error, 'Bad prompt');
  assert.equal(other.calls, 1);
});

test('a per-minute limit is waited out; a daily one, or a configured fallback, is not', () => {
  const { context } = loadServiceWorker({});
  const response = { status: 429, statusText: '', headers: { get: (name) => (/retry-after/i.test(name) ? '45' : null) } };
  const answer = (body, settings) => context.handleRateLimitResponse(body, response, 1, 4, { apiKey: 'sk-test-0001', ...settings }, 'k');
  const minute = answer('Rate limit reached', {});
  assert.equal(minute.shouldRetry, true);
  assert.ok(minute.waitMs >= 45000 && minute.waitMs < 47000, String(minute.waitMs));
  assert.equal(answer('Rate limit reached', { fallbackProviderId: 'openai' }).shouldRetry, false);
  assert.equal(answer('GenerateRequestsPerDay', {}).error.errorCode, 'QUOTA_EXCEEDED');
});

test('a refused thinking switch is dropped for Claude too, and only asked once', async () => {
  const sent = [];
  const env = loadServiceWorker({
    initialSettings: savedSettings('anthropic', { anthropic: 'sk-ant-0001' }),
    fetchImpl: async (_url, init) => {
      const body = JSON.parse(init.body);
      sent.push('thinking' in body);
      if (body.thinking) {
        return new Response('{"error":{"message":"thinking: this model does not support disabled"}}', { status: 422 });
      }
      return sseResponse(
        { type: 'content_block_delta', delta: { type: 'text_delta', text: '{"i":0,"t":"你好世界"}\n' } },
        { type: 'message_stop' }
      );
    }
  });
  for (const key of ['a', 'b']) {
    const events = await runStream(env, [{ key, text: `Hello world ${key}` }]);
    assert.ok(events.some((event) => event.type === 'ITEM' && event.zh === '你好世界'), JSON.stringify(last(events)));
  }
  assert.deepEqual(sent, [true, false, false]);
});

test('<think> reasoning never reaches the user or replaces the final translation', async () => {
  const items = [{ key: 'a', text: 'Hello world' }];
  const settings = savedSettings('custom', { custom: 'k-000001' });
  const draft = 'Draft: {"i":0,"t":"草稿譯文"} ok';
  const answer = '{"i":0,"t":"最終正確譯文"}';
  const run = async (response) =>
    zhItems(await runStream(loadServiceWorker({ initialSettings: settings, fetchImpl: async () => response }), items));

  assert.deepEqual(await run(deltas('\n<th', 'ink>', draft, '</thi', `nk>\n${answer}`)), ['最終正確譯文']);
  assert.deepEqual(await run(deltas('{"i":0,', '"t":"沒有推理"}')), ['沒有推理']);
  const relayed = jsonResponse(
    { choices: [{ message: { content: `<think>${draft}</think>${answer}` } }] },
    { headers: { 'content-type': 'application/json' } }
  );
  assert.deepEqual(await run(relayed), ['最終正確譯文']);

  const single = async (text, content) => {
    const env = loadServiceWorker({ initialSettings: settings, fetchImpl: async () => chatResponse(content) });
    return env.sendMessage({ type: 'TRANSLATE_SINGLE', text });
  };
  assert.equal((await single('Hello', '<think>The user wants…</think>\n你好')).zh, '你好');
  assert.equal((await single('Hello', 'The user wants…</think>你好')).zh, '你好', 'template without the opening tag');
  assert.equal((await single('Hello', '<think>never closed')).ok, false);
  // Text that is about the tag keeps it
  assert.equal((await single('<think> is a tag', '<think> 是一個標籤')).zh, '<think> 是一個標籤');
  assert.equal((await single('The </think> tag', '標籤 </think> 的用法')).zh, '標籤 </think> 的用法');
});

test('an image whose text mentions </think> is still translated', async () => {
  const blocks = '{"blocks":[{"box":[100,100,300,900],"zh":"以 </think> 標籤結尾"}]}';
  const png = `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, ...Array(16).fill(0)]).toString('base64')}`;
  for (const content of [blocks, `\n${blocks}`, `\`\`\`json\n${blocks}\n\`\`\``, `<think>{"blocks":[]}</think>${blocks}`, `Reasoning…</think>${blocks.replace('</think> ', '')}`]) {
    const env = loadServiceWorker({
      initialSettings: savedSettings('custom', { custom: 'k-000001' }),
      fetchImpl: async () => chatResponse(content)
    });
    const res = plain(await env.sendMessage({ type: 'TRANSLATE_IMAGE', dataUrl: png }));
    assert.equal(res.ok, true, `${content}: ${res.error}`);
    assert.equal(res.blocks.length, 1, content);
    assert.match(JSON.stringify(res.blocks), /標籤結尾/);
  }
});

test('keyless servers on the local network work from every entry point', async () => {
  const env = loadServiceWorker({
    initialSettings: savedSettings('custom', { custom: '' }),
    fetchImpl: async (url, opts) => {
      assert.equal('Authorization' in opts.headers, false);
      if (String(url).endsWith('/models')) return jsonResponse({ data: [{ id: 'local-model' }] });
      if (JSON.parse(opts.body).stream) return deltas('{"i":0,"t":"串流譯文"}');
      return chatResponse('{"translations":[{"id":0,"zh":"批次譯文"}]}');
    }
  });
  assert.deepEqual(zhItems(await runStream(env, [{ key: 'a', text: 'Hello world' }])), ['串流譯文']);
  const batch = await env.sendMessage({ type: 'TRANSLATE_BATCH', items: [{ key: 'b', text: 'Hello again' }] });
  assert.equal(batch.results.b.zh, '批次譯文');
  assert.equal((await env.sendMessage({ type: 'TRANSLATE_SINGLE', text: 'Hello' })).ok, true);
  assert.equal((await env.sendMessage({ type: 'TEST_CONNECTION' })).ok, true);
  assert.equal((await env.sendMessage({ type: 'LIST_MODELS' })).ok, true);
  assert.notEqual((await env.sendMessage({ type: 'TRANSLATE_IMAGE', srcUrl: 'blob:x' })).errorCode, 'NO_API_KEY');

  // Hosted providers still ask for the key up front
  const hosted = loadServiceWorker({ initialSettings: savedSettings('openai', { openai: '' }) });
  assert.equal(last(await runStream(hosted, [{ key: 'a', text: 'Hello' }])).errorCode, 'NO_API_KEY');
});

test('HTTP 403 from Ollama points at its origin setting instead of the API key', async () => {
  const env = loadServiceWorker({
    initialSettings: savedSettings('ollama', { ollama: '', openai: 'sk-test-0001' }, { fallbackProviderId: 'openai' }),
    fetchImpl: async () => new Response('', { status: 403 })
  });
  const end = last(await runStream(env, [{ key: 'a', text: 'Hello world' }]));
  assert.equal(end.type, 'ERROR');
  assert.equal(end.errorCode, 'LOCAL_FORBIDDEN');
  assert.match(end.error, /OLLAMA_ORIGINS/);
  for (const type of ['TEST_CONNECTION', 'LIST_MODELS']) {
    const res = await env.sendMessage({ type });
    assert.equal(res.errorCode, 'LOCAL_FORBIDDEN', type);
    assert.match(res.error, /OLLAMA_ORIGINS/);
  }
});

test('images are declared by their actual bytes, not a wrong Content-Type', async () => {
  const webp = Buffer.concat([Buffer.from('RIFF\0\0\0\0WEBPVP8 '), Buffer.alloc(16)]);
  const env = loadServiceWorker({
    fetchImpl: async () => new Response(webp, { status: 200, headers: { 'content-type': 'image/jpeg' } })
  });
  assert.equal((await env.context.prepareImagePayloadForVision('https://cdn.example/a.jpg', '')).mimeType, 'image/webp');
  const dataUrl = `data:image/jpeg;base64,${webp.toString('base64')}`;
  assert.equal((await env.context.prepareImagePayloadForVision('', dataUrl)).mimeType, 'image/webp');

  // Unrecognised bytes keep the declared type
  env.setFetch(async () => new Response(Buffer.from([1, 2, 0, 4]), { status: 200, headers: { 'content-type': 'image/jpg' } }));
  assert.equal((await env.context.prepareImagePayloadForVision('https://cdn.example/b.jpg', '')).mimeType, 'image/jpeg');
});

test('another PDF open on the same site only lends its tab for fetching the requested one', async () => {
  const frame = (url) => [{ frameId: 0, result: { isPdf: true, url, origin: 'https://arxiv.org', detectedHref: '' } }];
  const env = loadServiceWorker({
    tabsById: { 3: { id: 3, url: 'https://arxiv.org/pdf/AAA' } },
    executeScriptImpl: () => frame('https://arxiv.org/pdf/AAA')
  });
  assert.deepEqual(plain(await env.context.findCandidatePdfFrame('https://arxiv.org/pdf/BBB')), {
    tabId: 3, frameId: 0, url: 'https://arxiv.org/pdf/BBB'
  });
  assert.deepEqual(plain(await env.context.findCandidatePdfFrame('https://arxiv.org/pdf/AAA#page=2')), {
    tabId: 3, frameId: 0, url: 'https://arxiv.org/pdf/AAA'
  });
});
