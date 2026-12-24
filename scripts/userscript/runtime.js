// Userscript runtime: the UI, settings, networking and translation queue used by docs/nativeread.user.js.
// scripts/build-mobile.js appends this file after shared/config.js and the content/ modules, and
// replaces __NATIVEREAD_PAGE_CSS__ with the text of content/content.css.
// The whole bundle runs inside a function where `globalThis` is a private object shared by the bundled
// modules and `pageGlobal` is the real global, so page script can neither read nor replace KCTConfig.
(() => {
  if (pageGlobal.__NATIVEREAD_USERSCRIPT_BOOTED__) {
    if (typeof pageGlobal.__NATIVEREAD_OPEN_PILL__ === 'function') {
      pageGlobal.__NATIVEREAD_OPEN_PILL__();
    }
    return;
  }
  pageGlobal.__NATIVEREAD_USERSCRIPT_BOOTED__ = true;

  // Run only in top frame or main content frames
  const {
    PROVIDER_PRESETS,
    TARGET_LANGUAGES,
    DEFAULT_GLOSSARY,
    DEFAULT_SETTINGS,
    SETTINGS_KEY,
    resolveTargetLanguage,
    resolveEndpoint,
    resolveStreamEndpoint,
    buildProviderAuthHeaders,
    buildAnthropicMessagesBody,
    extractAnthropicStreamDelta,
    resolveThinkingConfig,
    normalizeHostname,
    isHostWhitelisted,
    isLocalEndpoint,
    allowsEmptyApiKey,
    sanitizeApiKey,
    validateApiKey,
    normalizeProviderProfiles,
    isProfileSaved,
    resolveFallbackSettings,
    formatApiError,
    hashText
  } = globalThis.KCTConfig;

  const KCTSiteAnalyzer = globalThis.KCTSiteAnalyzer;
  const KCTConfig = globalThis.KCTConfig;
  const KCTRenderer = globalThis.KCTRenderer;
  const KCTCodeOverlay = globalThis.KCTCodeOverlay;

  const PAGE_STYLE_CSS = __NATIVEREAD_PAGE_CSS__;

  // ============================================================
  // 1. Storage Adapter (GM_getValue / GM.getValue ONLY on untrusted origins;
  //    localStorage fallback strictly restricted to trusted PWA origin)
  // ============================================================
  function hasGmSet() {
    return typeof GM_setValue === 'function' || (typeof GM !== 'undefined' && typeof GM.setValue === 'function');
  }

  function isTrustedOriginForFallback() {
    try {
      const host = String(location.hostname || '').toLowerCase();
      const pathname = String(location.pathname || '');
      if (host === 'chih-kai-wang.github.io' && pathname.startsWith('/native-read')) return true;
      if (host === 'localhost' || host === '127.0.0.1') return true;
    } catch (_) {}
    return false;
  }

  function buildDefaultUserscriptSettings() {
    return {
      ...DEFAULT_SETTINGS,
      providerId: 'gemini',
      protocol: 'gemini',
      baseUrl: PROVIDER_PRESETS.gemini.baseUrl,
      model: PROVIDER_PRESETS.gemini.defaultModel,
      providerProfiles: {},
      autoTranslateHosts: []
    };
  }

  function parseStoredRawSettings(raw) {
    const base = buildDefaultUserscriptSettings();
    if (!raw) return base;
    try {
      const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
      const merged = {
        ...base,
        ...parsed,
        apiKey: sanitizeApiKey(parsed?.apiKey),
        autoTranslateHosts: Array.isArray(parsed?.autoTranslateHosts)
          ? Array.from(new Set(parsed.autoTranslateHosts.map(normalizeHostname).filter(Boolean)))
          : []
      };
      merged.providerProfiles = normalizeProviderProfiles(parsed?.providerProfiles, merged);
      return merged;
    } catch (_) {
      return base;
    }
  }

  // Which providers limit requests per minute, kept between pages by the script manager
  const RATE_LIMITS_KEY = 'kct_rate_limits_v1';

  async function loadRateLimits() {
    try {
      const raw = typeof GM_getValue === 'function'
        ? await GM_getValue(RATE_LIMITS_KEY, null)
        : (typeof GM !== 'undefined' && typeof GM.getValue === 'function' ? await GM.getValue(RATE_LIMITS_KEY, null) : null);
      KCTConfig.importRateLimits(JSON.parse(raw || '{}'));
    } catch (_) {}
  }

  async function rememberRateLimit(baseUrl) {
    const raw = JSON.stringify(KCTConfig.noteRateLimit(baseUrl));
    try {
      if (typeof GM_setValue === 'function') await GM_setValue(RATE_LIMITS_KEY, raw);
      else if (typeof GM !== 'undefined' && typeof GM.setValue === 'function') await GM.setValue(RATE_LIMITS_KEY, raw);
    } catch (_) {}
  }

  void loadRateLimits();

  let cachedSettings = buildDefaultUserscriptSettings();

  // Rejects when storage cannot be read, so callers never mistake a failed read for empty settings.
  async function loadFreshSettings() {
    let raw = null;
    if (typeof GM_getValue === 'function') {
      raw = await GM_getValue(SETTINGS_KEY, null);
    } else if (typeof GM !== 'undefined' && typeof GM.getValue === 'function') {
      raw = await GM.getValue(SETTINGS_KEY, null);
    } else if (isTrustedOriginForFallback()) {
      raw = localStorage.getItem(SETTINGS_KEY);
    }
    return parseStoredRawSettings(raw);
  }

  // Reads and writes run one at a time.
  let settingsTaskChain = Promise.resolve();
  function enqueueSettingsTask(task) {
    const run = settingsTaskChain.then(task);
    settingsTaskChain = run.catch(() => {});
    return run;
  }

  function refreshStoredSettings() {
    return enqueueSettingsTask(async () => {
      try {
        cachedSettings = await loadFreshSettings();
      } catch (_) {}
      return cachedSettings;
    });
  }

  function readStoredSettings() {
    return cachedSettings;
  }

  async function persistStoredSettings(next) {
    const serialized = JSON.stringify(next);
    let wroteGm = false;
    try {
      if (typeof GM_setValue === 'function') {
        await Promise.resolve(GM_setValue(SETTINGS_KEY, serialized));
        wroteGm = true;
      } else if (typeof GM !== 'undefined' && typeof GM.setValue === 'function') {
        await GM.setValue(SETTINGS_KEY, serialized);
        wroteGm = true;
      }
    } catch (_) {}
    if (!wroteGm && !hasGmSet() && isTrustedOriginForFallback()) {
      try {
        localStorage.setItem(SETTINGS_KEY, serialized);
      } catch (_) {}
    }
    return next;
  }

  // Other tabs may have saved since this page loaded, so a change is always merged into freshly read
  // settings. `change` is a partial, or a function of the fresh settings that returns one (or null to skip).
  function updateStoredSettings(change) {
    return enqueueSettingsTask(async () => {
      const current = await loadFreshSettings();
      cachedSettings = current;
      const partial = typeof change === 'function' ? change(current) : change;
      if (!partial) return null;
      cachedSettings = mergeSettings(current, partial);
      return persistStoredSettings(cachedSettings);
    });
  }

  function mergeSettings(current, partial) {
    const hasExplicitProfiles = Boolean(
      partial &&
      typeof partial.providerProfiles === 'object' &&
      partial.providerProfiles !== null &&
      !Array.isArray(partial.providerProfiles)
    );
    const next = {
      ...current,
      ...(partial && typeof partial === 'object' ? partial : {})
    };
    next.apiKey = sanitizeApiKey(next.apiKey);
    if (Array.isArray(next.autoTranslateHosts)) {
      next.autoTranslateHosts = Array.from(new Set(next.autoTranslateHosts.map(normalizeHostname).filter(Boolean)));
    } else {
      next.autoTranslateHosts = [];
    }
    const baseProfiles = hasExplicitProfiles ? partial.providerProfiles : current.providerProfiles;
    next.providerProfiles = normalizeProviderProfiles(baseProfiles, next);
    if (next.fallbackProviderId === next.providerId) {
      next.fallbackProviderId = '';
    }
    return next;
  }

  // ============================================================
  // 2. #nr_sync Zero-Typing Sync Decoder & Trusted PWA Bridge
  // ============================================================
  function decodeBase64UrlJson(b64url) {
    const base64 = String(b64url || '').trim().replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '==='.slice((base64.length + 3) % 4);
    const binStr = atob(padded);
    const bytes = new Uint8Array(binStr.length);
    for (let i = 0; i < binStr.length; i++) {
      bytes[i] = binStr.charCodeAt(i);
    }
    return JSON.parse(new TextDecoder().decode(bytes));
  }

  function extractNrSyncToken(rawInput) {
    const text = String(rawInput || '').trim();
    if (!text) return '';
    const hashMatch = text.match(/(?:^|[#&])nr_sync=([A-Za-z0-9_%-]+)/);
    if (hashMatch && hashMatch[1]) return hashMatch[1];
    try {
      const parsed = new URL(text);
      const urlMatch = String(parsed.hash || '').match(/(?:^|[#&])nr_sync=([A-Za-z0-9_%-]+)/);
      if (urlMatch && urlMatch[1]) return urlMatch[1];
    } catch (_) {}
    if (/^[A-Za-z0-9_-]{12,}={0,2}$/.test(text)) {
      return text;
    }
    return '';
  }

  function buildNrSyncPatch(payload, syncedAt, current) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;

    const rawPid = String(payload.providerId || payload.p || '').trim();
    const rawProtoField = String(payload.protocol || payload.r || '').trim().toLowerCase();
    const rawBaseField = String(payload.baseUrl || payload.u || '').trim();
    const hasEndpointFields = Boolean(rawPid || rawProtoField || rawBaseField);
    const rawKey = Object.prototype.hasOwnProperty.call(payload, 'apiKey')
      ? payload.apiKey
      : (Object.prototype.hasOwnProperty.call(payload, 'k') ? payload.k : undefined);
    const hasExplicitKey = typeof rawKey === 'string';
    if (!hasExplicitKey && hasEndpointFields) return null;

    const providerId = rawPid
      ? (PROVIDER_PRESETS[rawPid] ? rawPid : 'custom')
      : 'gemini';
    const preset = PROVIDER_PRESETS[providerId] || PROVIDER_PRESETS.gemini;
    const protocol = rawProtoField || String(preset.protocol || 'gemini').toLowerCase();
    if (!['openai', 'gemini', 'anthropic'].includes(protocol)) return null;

    const baseUrl = rawBaseField || preset.baseUrl || '';
    try {
      const parsed = new URL(baseUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    } catch (_) {
      return null;
    }

    const keyCheck = validateApiKey(rawKey ?? '');
    if (!keyCheck.ok) return null;
    const apiKey = keyCheck.cleanKey;
    const model = String(payload.model || payload.m || preset.defaultModel || '').trim();
    const rawLang = String(payload.targetLang || payload.l || 'zh-TW').trim();
    const targetLang = TARGET_LANGUAGES[rawLang] ? rawLang : 'zh-TW';
    const customTargetLang = String(payload.customTargetLang ?? payload.c ?? '').trim();
    const rawEffort = String(payload.thinkingEffort || payload.e || 'fastest').trim();
    const thinkingEffort = ['fastest', 'balanced', 'deep'].includes(rawEffort) ? rawEffort : 'fastest';
    const rawTypo = String(payload.typographyMatch || payload.t || 'native').trim();
    const typographyMatch = ['native', 'system', 'preserve'].includes(rawTypo) ? rawTypo : 'native';

    const baseProfiles =
      payload.providerProfiles && typeof payload.providerProfiles === 'object' && !Array.isArray(payload.providerProfiles)
        ? { ...(current.providerProfiles || {}), ...payload.providerProfiles }
        : current.providerProfiles;
    const mergedProfiles = normalizeProviderProfiles(baseProfiles, {
      providerId,
      protocol,
      baseUrl,
      apiKey,
      model
    });
    const nextPatch = {
      providerId,
      protocol,
      baseUrl,
      apiKey,
      model,
      providerProfiles: mergedProfiles,
      targetLang,
      customTargetLang,
      thinkingEffort,
      typographyMatch,
      syncedAt
    };
    if (typeof payload.fallbackProviderId === 'string') {
      nextPatch.fallbackProviderId = payload.fallbackProviderId === providerId ? '' : payload.fallbackProviderId;
    }
    if (typeof payload.customGlossary === 'string') {
      nextPatch.customGlossary = payload.customGlossary;
    }
    return nextPatch;
  }

  function sameCredentials(a, b) {
    const url = (p) => String(p?.baseUrl || '').trim().replace(/\/+$/, '');
    return sanitizeApiKey(a?.apiKey) === sanitizeApiKey(b?.apiKey) && url(a) === url(b);
  }

  function replacesSavedCredentials(current, patch) {
    const saved = Object.entries(current.providerProfiles || {}).filter(([id, p]) => isProfileSaved(id, p));
    if (saved.length === 0) return false;
    if (!sameCredentials(current, patch)) return true;
    if (patch.fallbackProviderId && patch.fallbackProviderId !== current.fallbackProviderId) return true;
    return saved.some(([id, p]) => !sameCredentials(p, patch.providerProfiles[id]));
  }

  // Automatic imports (link hash, PWA storage) ask first when they would replace saved credentials.
  let pendingSync = null;

  async function applyNrSyncPayloadObject(payload, syncedAt, { askBeforeReplacing = false } = {}) {
    let conflict = null;
    const next = await updateStoredSettings((current) => {
      const patch = buildNrSyncPatch(payload, syncedAt, current);
      if (patch && askBeforeReplacing && replacesSavedCredentials(current, patch)) {
        conflict = { payload, syncedAt, host: new URL(patch.baseUrl).host };
        return null;
      }
      return patch;
    });
    if (conflict) {
      pendingSync = conflict;
      showPendingSync();
    }
    return Boolean(next);
  }

  async function tryImportNrSyncInput(rawInput) {
    const token = extractNrSyncToken(rawInput);
    if (!token) return false;
    try {
      const payload = decodeBase64UrlJson(decodeURIComponent(token));
      return await applyNrSyncPayloadObject(payload, Date.now());
    } catch (_) {
      return false;
    }
  }

  async function checkAndApplyNrSyncHash() {
    if (!isTrustedOriginForFallback()) return false;
    const hash = String(window.location.hash || '');
    if (!hash.includes('nr_sync=')) return false;
    const token = extractNrSyncToken(hash);
    const scrubHash = () => {
      try {
        history.replaceState(null, '', window.location.pathname + window.location.search);
      } catch (_) {}
    };
    if (!token) {
      scrubHash();
      return false;
    }

    try {
      const payload = decodeBase64UrlJson(decodeURIComponent(token));
      return await applyNrSyncPayloadObject(payload, Date.now(), { askBeforeReplacing: true });
    } catch (_) {
      return false;
    } finally {
      scrubHash();
    }
  }

  // Strictly only runs on the trusted GitHub Pages PWA origin so scan-QR-then-install works seamlessly
  async function trySyncFromTrustedPwaStorage() {
    if (!isTrustedOriginForFallback()) return false;
    let raw = null;
    try {
      raw = localStorage.getItem(SETTINGS_KEY);
    } catch (_) {
      return false;
    }
    if (!raw || typeof raw !== 'string') return false;
    try {
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
      const incomingHasCreds =
        Boolean(sanitizeApiKey(parsed.apiKey)) ||
        (isLocalEndpoint(parsed.baseUrl) && Boolean(String(parsed.model || '').trim()));
      if (!incomingHasCreds) return false;

      const current = await refreshStoredSettings();
      const currentHasCreds =
        Boolean(sanitizeApiKey(current.apiKey)) ||
        (isLocalEndpoint(current.baseUrl) && Boolean(String(current.model || '').trim()));
      const incomingTs = Number(parsed.syncedAt || 0);
      const currentTs = Number(current.syncedAt || 0);
      if (currentHasCreds && incomingTs <= Math.max(currentTs, Number(current.syncDeclinedAt || 0))) {
        return false;
      }
      return await applyNrSyncPayloadObject(parsed, incomingTs || Date.now(), { askBeforeReplacing: true });
    } catch (_) {
      return false;
    }
  }

  // ============================================================
  // 3. Persistent Cache (IndexedDB with 'ts' index/LRU + memory fallback)
  // ============================================================
  const DB_NAME = 'kct_cache_db_v2';
  const STORE_NAME = 'entries';
  const MAX_CACHE_ENTRIES = 10000;
  const IDB_OPEN_TIMEOUT_MS = 3000;
  let dbPromise = null;
  const memCache = new Map();

  function openCacheDB() {
    if (typeof indexedDB === 'undefined') return Promise.reject(new Error('No IDB'));
    if (dbPromise) return dbPromise;
    const currentPromise = new Promise((resolve, reject) => {
      let settled = false;
      let req = null;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        if (dbPromise === currentPromise) dbPromise = null;
        reject(new Error('IndexedDB open timeout'));
      }, IDB_OPEN_TIMEOUT_MS);

      const finishOk = (db) => {
        if (settled) {
          try { db.close(); } catch (_) {}
          return;
        }
        settled = true;
        clearTimeout(timer);
        db.onversionchange = () => {
          try { db.close(); } catch (_) {}
          if (dbPromise === currentPromise) dbPromise = null;
        };
        db.onclose = () => {
          if (dbPromise === currentPromise) dbPromise = null;
        };
        resolve(db);
      };

      const finishErr = (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (dbPromise === currentPromise) dbPromise = null;
        reject(err);
      };

      try {
        req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          const store = db.objectStoreNames.contains(STORE_NAME)
            ? req.transaction.objectStore(STORE_NAME)
            : db.createObjectStore(STORE_NAME, { keyPath: 'key' });
          if (!store.indexNames.contains('ts')) {
            store.createIndex('ts', 'ts', { unique: false });
          }
        };
        req.onsuccess = () => finishOk(req.result);
        req.onerror = () => finishErr(req.error || new Error('IDB open error'));
        req.onblocked = () => finishErr(new Error('IDB open blocked'));
      } catch (e) {
        finishErr(e);
      }
    });
    dbPromise = currentPromise;
    return currentPromise;
  }

  async function cacheGetMany(keys) {
    const out = new Map();
    for (const k of keys) {
      if (memCache.has(k)) out.set(k, memCache.get(k));
    }
    try {
      const db = await openCacheDB();
      await new Promise((resolve) => {
        let tx;
        try {
          tx = db.transaction(STORE_NAME, 'readonly');
        } catch (err) {
          if (err?.name === 'InvalidStateError') dbPromise = null;
          resolve();
          return;
        }
        const store = tx.objectStore(STORE_NAME);
        for (const k of keys) {
          if (out.has(k)) continue;
          const r = store.get(k);
          r.onsuccess = () => {
            if (r.result?.zh) {
              out.set(k, r.result.zh);
              memCache.set(k, r.result.zh);
            }
          };
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => resolve();
        tx.onabort = () => resolve();
      });
    } catch (_) {}
    return out;
  }

  function deleteOldestUserscriptCacheKeys(store, source, count) {
    if (!store || !source || !Number.isFinite(count) || count <= 0) return;
    if (typeof source.getAllKeys === 'function') {
      const keysReq = source.getAllKeys(null, count);
      keysReq.onsuccess = () => {
        try {
          const keys = Array.isArray(keysReq.result) ? keysReq.result : [];
          for (const pk of keys) {
            const delReq = store.delete(pk);
            if (delReq && typeof delReq === 'object') {
              delReq.onerror = (e) => {
                try { e?.preventDefault?.(); e?.stopPropagation?.(); } catch (_) {}
              };
            }
          }
        } catch (_) {}
      };
      keysReq.onerror = (e) => {
        try { e?.preventDefault?.(); e?.stopPropagation?.(); } catch (_) {}
      };
      return;
    }

    let remaining = count;
    const curReq = source.openCursor(null, 'next');
    curReq.onsuccess = () => {
      const cursor = curReq.result;
      if (cursor && remaining > 0) {
        cursor.delete();
        remaining -= 1;
        if (remaining > 0) cursor.continue();
      }
    };
  }

  async function evictOldestUserscriptCacheFraction(db, fraction = 0.2) {
    await new Promise((resolve) => {
      let tx;
      try {
        tx = db.transaction(STORE_NAME, 'readwrite');
      } catch (_) {
        resolve();
        return;
      }
      const store = tx.objectStore(STORE_NAME);
      const countReq = store.count();
      countReq.onsuccess = () => {
        const toDelete = Math.max(1, Math.ceil((countReq.result || 0) * fraction));
        const cursorSource = store.indexNames.contains('ts') ? store.index('ts') : store;
        deleteOldestUserscriptCacheKeys(store, cursorSource, toDelete);
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    });
  }

  async function writeUserscriptCacheOnce(db, entries) {
    const now = Date.now();
    return new Promise((resolve, reject) => {
      let tx;
      try {
        tx = db.transaction(STORE_NAME, 'readwrite');
      } catch (err) {
        if (err?.name === 'InvalidStateError') dbPromise = null;
        reject(err);
        return;
      }
      const store = tx.objectStore(STORE_NAME);
      entries.forEach((e, idx) => {
        if (e?.key && e?.zh) store.put({ key: e.key, zh: e.zh, ts: now + idx });
      });
      const countReq = store.count();
      countReq.onsuccess = () => {
        const overflow = (countReq.result || 0) - MAX_CACHE_ENTRIES;
        if (overflow > 0) {
          const cursorSource = store.indexNames.contains('ts') ? store.index('ts') : store;
          deleteOldestUserscriptCacheKeys(store, cursorSource, overflow);
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('IDB put failed'));
      tx.onabort = () => reject(tx.error || new Error('IDB put aborted'));
    });
  }

  async function cachePutMany(entries) {
    for (const e of entries) {
      if (e?.key && e?.zh) {
        memCache.set(e.key, e.zh);
        if (memCache.size > MAX_CACHE_ENTRIES) {
          const oldestKey = memCache.keys().next().value;
          if (oldestKey !== undefined) memCache.delete(oldestKey);
        }
      }
    }
    try {
      const db = await openCacheDB();
      try {
        await writeUserscriptCacheOnce(db, entries);
      } catch (err) {
        if (err?.name === 'QuotaExceededError') {
          await evictOldestUserscriptCacheFraction(db, 0.2);
          await writeUserscriptCacheOnce(db, entries).catch(() => {});
        }
      }
    } catch (_) {}
  }

  function buildCacheSignature(settings) {
    const lang = resolveTargetLanguage(settings);
    const customLang = lang.isCustom ? String(settings.customTargetLang || '').trim().toLowerCase() : '';
    const glossaryHash = hashText(String(settings.customGlossary || '').trim());
    return `${settings.protocol}:${settings.model}:${settings.thinkingEffort || 'fastest'}:${lang.id}:${customLang}:${glossaryHash}`;
  }

  // ============================================================
  // 4. LLM Request Engine (GM_xmlhttpRequest; page fetch only on the trusted PWA origin)
  // ============================================================
  function buildStreamSystemPrompt(settings, pageContext) {
    const lang = resolveTargetLanguage(settings);
    const langGuide = lang.id === 'zh-TW'
      ? '目標語言：繁體中文（台灣慣用語與台灣繁體字形，如資料、函式、迴圈、過度擬合、程式碼）。'
      : lang.id === 'zh-CN'
        ? '目标语言：简体中文（自然流利的中国大陆技术表达）。'
        : `Target language: ${lang.promptName}.`;
    const glossary = String(settings.customGlossary || '').trim();
    const glossaryPart = (glossary && (lang.id === 'zh-TW' || lang.id === 'zh-CN'))
      ? `\n參考術語表：\n${glossary}\n`
      : '';
    return [
      'Expert web & technical translator. Preserve original tone and structure.',
      pageContext?.title ? `Page topic: ${String(pageContext.title).slice(0, 120)}` : '',
      langGuide,
      'Rules:',
      '1. Keep atomic placeholders [[C0]] (code), [[M0]] (math/citations), [[L0]] (untranslatable link) verbatim; paired tags [[A0]]...[[/A0]] (link) and [[S0]]...[[/S0]] (bold/italic/emphasis) must each appear exactly once, wrapping the TRANSLATED words that correspond to the original wrapped words, properly nested, never translated/renamed/re-numbered/removed; do not add tags that were not in the input.',
      '2. Keep code identifiers, package/function names, URLs, and abbreviations intact.',
      '3. For "kind":"comment", keep the leading "# " prefix.',
      '4. Output STRICT NDJSON: one JSON object per line in the format {"i":0,"t":"..."} matching every input index i.',
      '5. NO markdown fences (no ```), NO surrounding array [...].',
      glossaryPart
    ].filter(Boolean).join('\n');
  }

  function parseNdjsonLine(rawLine) {
    let clean = String(rawLine || '').trim();
    if (!clean || clean.startsWith('```') || clean === '[' || clean === ']' || clean === '],') return [];
    if (clean.startsWith('[') && clean.includes('{')) clean = clean.slice(1).trim();
    if (clean.endsWith(',')) clean = clean.slice(0, -1).trim();
    if (clean.endsWith(']') && !clean.startsWith('[')) clean = clean.slice(0, -1).trim();
    if (!clean) return [];

    const extractObj = (obj) => {
      const out = [];
      if (!obj || typeof obj !== 'object') return out;
      const push = (e) => {
        if (!e || typeof e !== 'object') return;
        const idx = Number(e.i ?? e.id ?? e.index);
        const txt = e.t ?? e.zh ?? e.translation;
        if (Number.isInteger(idx) && idx >= 0 && typeof txt === 'string' && txt.trim()) {
          out.push({ idx, text: txt.trim() });
        }
      };
      if (Array.isArray(obj)) obj.forEach(push);
      else if (Array.isArray(obj.translations)) obj.translations.forEach(push);
      else push(obj);
      return out;
    };

    try {
      return extractObj(JSON.parse(clean));
    } catch (_) {
      const results = [];
      let start = clean.indexOf('{');
      while (start !== -1) {
        let depth = 0;
        let inStr = false;
        let esc = false;
        let end = -1;
        for (let i = start; i < clean.length; i++) {
          const ch = clean[i];
          if (inStr) {
            if (esc) esc = false;
            else if (ch === '\\') esc = true;
            else if (ch === '"') inStr = false;
          } else if (ch === '"') inStr = true;
          else if (ch === '{') depth += 1;
          else if (ch === '}') {
            depth -= 1;
            if (depth === 0) { end = i; break; }
          }
        }
        if (end === -1) break;
        try {
          results.push(...extractObj(JSON.parse(clean.slice(start, end + 1))));
        } catch (_) {}
        start = clean.indexOf('{', end + 1);
      }
      return results;
    }
  }

  function extractDelta(protocol, chunkObj) {
    if (!chunkObj || typeof chunkObj !== 'object') return '';
    if (protocol === 'gemini') {
      const parts = chunkObj?.candidates?.[0]?.content?.parts || [];
      let out = '';
      for (const p of parts) {
        if (p && !p.thought && typeof p.text === 'string') out += p.text;
      }
      return out;
    }
    if (protocol === 'anthropic') {
      if (chunkObj.type === 'message' && Array.isArray(chunkObj.content)) {
        return chunkObj.content
          .filter((b) => b && b.type === 'text' && typeof b.text === 'string')
          .map((b) => b.text)
          .join('');
      }
      return extractAnthropicStreamDelta(chunkObj).text;
    }
    const c = chunkObj?.choices?.[0];
    return c?.delta?.content || c?.message?.content || '';
  }

  function redactAllUserscriptKeys(msg, settings = null) {
    let out = String(msg || '');
    const keys = new Set();
    const s = settings || readStoredSettings();
    const mainKey = sanitizeApiKey(s?.apiKey);
    if (mainKey) keys.add(mainKey);
    if (s?.providerProfiles && typeof s.providerProfiles === 'object') {
      for (const p of Object.values(s.providerProfiles)) {
        const pk = sanitizeApiKey(p?.apiKey);
        if (pk) keys.add(pk);
      }
    }
    for (const k of keys) {
      if (k && k.length >= 6) {
        out = out.split(k).join('[REDACTED_KEY]');
      }
    }
    return out;
  }

  function isHardQuota429Userscript(status, bodyText) {
    if (status !== 429) return false;
    return /quota exceeded|exceeded your current quota|daily limit|insufficient_quota|billing|配額上限|額度已用盡/i.test(
      String(bodyText || '')
    );
  }

  function buildUserscriptHttpError(status, statusText, rawBodyText, settings = null) {
    const safeBody = redactAllUserscriptKeys(rawBodyText, settings).slice(0, 260);
    const msg = `HTTP ${status}: ${safeBody || statusText || 'Request failed'}`;
    const err = new Error(msg);
    err.isHttpError = true;
    err.httpStatus = status;
    if (status === 401 || status === 403) {
      err.errorCode = 'AUTH_ERROR';
      err.retryable = false;
    } else if (status === 404) {
      err.errorCode = 'HTTP_404';
      err.retryable = false;
    } else if (status === 429) {
      err.errorCode = 'RATE_LIMIT';
      err.retryable = !isHardQuota429Userscript(status, rawBodyText);
    } else if (status === 503 || status === 529) {
      err.errorCode = 'OVERLOADED';
      err.retryable = true;
    } else if (status >= 500) {
      err.errorCode = 'SERVER_ERROR';
      err.retryable = true;
    } else {
      err.errorCode = `HTTP_${status}`;
      err.retryable = false;
    }
    return err;
  }

  function computeUserscriptBackoffMs(status, attempt, retryAfterMs = 0) {
    if (retryAfterMs > 0) {
      return Math.min(30000, retryAfterMs + Math.round(Math.random() * 400));
    }
    if (status === 503 || status === 529) {
      return Math.round(Math.min(8000, 1500 * (2 ** Math.max(0, attempt - 1))) * (0.85 + Math.random() * 0.3));
    }
    return Math.round(Math.min(5000, 900 * attempt) + Math.random() * 350);
  }

  function sleepUserscriptWithAbort(ms, signal) {
    if (signal?.aborted) {
      return Promise.reject(new DOMException('The operation was aborted.', 'AbortError'));
    }
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (signal && onAbort) signal.removeEventListener('abort', onAbort);
        resolve();
      }, ms);
      const onAbort = () => {
        clearTimeout(timer);
        reject(new DOMException('The operation was aborted.', 'AbortError'));
      };
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  function isUserscriptEcho(orig, trans, targetLangId) {
    const cleanOrig = String(orig || '').replace(/\[\[[A-Z]+\d+\]\]|\[\[\/[A-Z]+\d+\]\]/g, '').replace(/[\s\p{P}\p{S}]+/gu, '').toLowerCase();
    const cleanTrans = String(trans || '').replace(/\[\[[A-Z]+\d+\]\]|\[\[\/[A-Z]+\d+\]\]/g, '').replace(/[\s\p{P}\p{S}]+/gu, '').toLowerCase();
    if (!cleanTrans || cleanOrig.length < 18) return false;
    const isAsian = targetLangId === 'zh-TW' || targetLangId === 'zh-CN' || targetLangId === 'ja' || targetLangId === 'ko';
    if (isAsian && !/[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af]/.test(cleanTrans) && cleanTrans === cleanOrig) {
      return true;
    }
    return cleanTrans === cleanOrig;
  }

  function buildRequestPayload(settings, messages, stream) {
    const cleanKey = sanitizeApiKey(settings.apiKey);
    const headers = buildProviderAuthHeaders(settings, cleanKey);
    if (settings.protocol === 'gemini') {
      const sys = messages.find((m) => m.role === 'system');
      const usr = messages.filter((m) => m.role !== 'system');
      const normModel = String(settings.model || '').replace(/^models\//i, '').trim().toLowerCase();
      const isG3Or4 = /^gemini-(?:3|4)(?:[.\-]|$)/.test(normModel);
      const generationConfig = {};
      if (!isG3Or4) generationConfig.temperature = Number(settings.temperature ?? 0.2);
      const tc = resolveThinkingConfig(settings.model, settings.thinkingEffort || 'fastest');
      if (tc) generationConfig.thinkingConfig = tc;
      const body = {
        contents: usr.map((m) => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: m.content }] })),
        generationConfig
      };
      if (sys) body.systemInstruction = { parts: [{ text: sys.content }] };
      return {
        url: stream ? resolveStreamEndpoint(settings) : resolveEndpoint(settings),
        headers,
        body: JSON.stringify(body)
      };
    } else if (settings.protocol === 'anthropic') {
      const body = KCTConfig.tuneRequestBody(
        settings,
        buildAnthropicMessagesBody(settings, messages, { stream: Boolean(stream), maxTokens: 32000 })
      );
      return {
        url: resolveEndpoint(settings),
        headers,
        body: JSON.stringify(body)
      };
    } else {
      const model = String(settings.model || '').trim();
      const body = KCTConfig.tuneRequestBody(settings, {
        model,
        messages,
        stream: Boolean(stream),
        temperature: Number(settings.temperature ?? 0.2)
      });
      return {
        url: resolveEndpoint(settings),
        headers,
        body: JSON.stringify(body)
      };
    }
  }

  function getGmXhr() {
    if (typeof GM_xmlhttpRequest === 'function') return GM_xmlhttpRequest;
    return typeof GM !== 'undefined' && typeof GM.xmlHttpRequest === 'function' ? GM.xmlHttpRequest : null;
  }

  // onText receives the response text so far, for managers that report progress.
  function callViaGmXhr(reqConfig, signal, settings = null, onText = null) {
    const gmXhr = getGmXhr();
    if (!gmXhr) {
      const netErr = new Error('無法安全連線，請改用 Tampermonkey 或 Stay');
      netErr.errorCode = 'NETWORK_ERROR';
      return Promise.reject(netErr);
    }
    if (signal?.aborted) {
      return Promise.reject(new DOMException('The operation was aborted.', 'AbortError'));
    }
    return new Promise((resolve, reject) => {
      let settled = false;
      let handle = null;
      const onAbort = () => {
        if (settled) return;
        settled = true;
        try { handle?.abort?.(); } catch (_) {}
        reject(new DOMException('The operation was aborted.', 'AbortError'));
      };
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      const cleanup = () => {
        if (signal) signal.removeEventListener('abort', onAbort);
      };
      handle = gmXhr({
        method: 'POST',
        url: reqConfig.url,
        headers: reqConfig.headers,
        data: reqConfig.body,
        timeout: onText ? 90000 : 60000,
        onprogress(res) {
          if (settled || !onText || typeof res?.responseText !== 'string') return;
          if (res.status && (res.status < 200 || res.status >= 300)) return;
          try {
            onText(res.responseText);
          } catch (err) {
            settled = true;
            cleanup();
            try { handle?.abort?.(); } catch (_) {}
            reject(err);
          }
        },
        onload(res) {
          if (settled) return;
          settled = true;
          cleanup();
          if (res.status >= 200 && res.status < 300) {
            resolve(res.responseText || '');
          } else {
            const httpErr = buildUserscriptHttpError(res.status, res.statusText || '', res.responseText || '', settings);
            httpErr.retryAfterMs = KCTConfig.parseRetryDelayMs(
              String(res.responseHeaders || '').match(/^retry-after:[ \t]*(.+?)\s*$/im)?.[1],
              res.responseText
            );
            reject(httpErr);
          }
        },
        onerror() {
          if (settled) return;
          settled = true;
          cleanup();
          const netErr = new Error('GM_xmlhttpRequest 網路請求失敗');
          netErr.errorCode = 'NETWORK_ERROR';
          netErr.retryable = true;
          reject(netErr);
        },
        ontimeout() {
          if (settled) return;
          settled = true;
          cleanup();
          const tErr = new Error('GM_xmlhttpRequest 請求逾時');
          tErr.errorCode = 'TIMEOUT';
          tErr.retryable = true;
          reject(tErr);
        }
      });
    });
  }

  function isUserscriptFallbackEligible(err, signal) {
    if (signal?.aborted) return false;
    if (err?.name === 'AbortError' && err?.errorCode !== 'TIMEOUT') return false;
    const code = String(err?.errorCode || '');
    const status = Number(err?.httpStatus || 0);
    if (code === 'NO_API_KEY' || code === 'INVALID_API_KEY_CHARS' || code === 'NO_MODEL' || code === 'AUTH_ERROR') return false;
    if (status === 400 || status === 401 || status === 403 || status === 404) return false;
    if (status === 429 || status === 503 || status === 529 || status >= 500) return true;
    return code === 'OVERLOADED' || code === 'RATE_LIMIT' || code === 'SERVER_ERROR' || code === 'TIMEOUT' || code === 'NETWORK_ERROR' || Boolean(err?.retryable);
  }

  function createStreamReader(settings, handleLine) {
    let sseBuf = '';
    let ndjsonBuf = '';
    let sawEvent = false;
    const processSse = (raw) => {
      const line = raw.trim();
      if (!line.startsWith('data:')) return;
      sawEvent = true;
      const d = line.slice(5).trim();
      if (!d || d === '[DONE]') return;
      let chunkObj;
      try {
        chunkObj = JSON.parse(d);
      } catch (_) {
        return;
      }
      if (settings.protocol === 'anthropic') {
        const ant = extractAnthropicStreamDelta(chunkObj);
        if (ant.error) {
          const sErr = new Error(redactAllUserscriptKeys(ant.error, settings));
          sErr.errorCode = 'SERVER_ERROR';
          sErr.retryable = true;
          throw sErr;
        }
      }
      if (chunkObj?.error) {
        const msg = typeof chunkObj.error === 'string'
          ? chunkObj.error
          : (chunkObj.error.message || JSON.stringify(chunkObj.error));
        const sErr = new Error(redactAllUserscriptKeys(msg, settings));
        sErr.httpStatus = Number(chunkObj.error?.code || 0) || 0;
        throw sErr;
      }
      const delta = extractDelta(settings.protocol, chunkObj);
      if (delta) {
        ndjsonBuf += delta;
        let nl;
        while ((nl = ndjsonBuf.indexOf('\n')) !== -1) {
          const l = ndjsonBuf.slice(0, nl);
          ndjsonBuf = ndjsonBuf.slice(nl + 1);
          handleLine(l);
        }
      }
    };
    return {
      push(text) {
        sseBuf += text;
        let nl;
        while ((nl = sseBuf.indexOf('\n')) !== -1) {
          const l = sseBuf.slice(0, nl);
          sseBuf = sseBuf.slice(nl + 1);
          processSse(l);
        }
      },
      // Returns false when the response was not an event stream.
      end() {
        if (sseBuf.trim()) processSse(sseBuf);
        if (ndjsonBuf.trim()) handleLine(ndjsonBuf);
        return sawEvent;
      }
    };
  }

  const USERSCRIPT_CONNECT_TIMEOUT_MS = 25000;
  const USERSCRIPT_CHUNK_TIMEOUT_MS = 28000;

  async function translateBatchItems(settings, items, pageContext, onItem, signal = null, { allowFallback = true } = {}) {
    if (!items || items.length === 0) return;
    const cleanKey = sanitizeApiKey(settings.apiKey);
    if (!cleanKey && !allowsEmptyApiKey(settings.providerId, settings.baseUrl)) {
      const err = new Error('請先到設定填寫 API Key');
      err.errorCode = 'NO_API_KEY';
      throw err;
    }
    const keyCheck = validateApiKey(cleanKey);
    if (!keyCheck.ok) {
      const err = new Error(keyCheck.error);
      err.errorCode = 'INVALID_API_KEY_CHARS';
      throw err;
    }
    if (!String(settings.model || '').trim()) {
      const err = new Error('請先到設定填寫模型名稱');
      err.errorCode = 'NO_MODEL';
      throw err;
    }

    const langInfo = resolveTargetLanguage(settings);
    const sig = buildCacheSignature(settings);
    const cacheKeys = items.map((it) => `${sig}::${it.key}`);
    const hits = await cacheGetMany(cacheKeys);
    const uncached = [];

    for (let i = 0; i < items.length; i++) {
      const hit = hits.get(cacheKeys[i]);
      if (hit && !isUserscriptEcho(items[i].text, hit, langInfo.id)) {
        onItem(items[i], hit, true);
      } else {
        uncached.push(items[i]);
      }
    }
    if (uncached.length === 0) return;

    const payload = uncached.map((it, idx) =>
      it.kind === 'comment' ? { i: idx, kind: 'comment', text: it.text } : { i: idx, text: it.text }
    );
    const messages = [
      { role: 'system', content: buildStreamSystemPrompt(settings, pageContext) },
      { role: 'user', content: JSON.stringify(payload) }
    ];

    const emitted = new Set();
    const toCache = [];
    const handleLine = (line) => {
      for (const entry of parseNdjsonLine(line)) {
        if (entry.idx >= 0 && entry.idx < uncached.length && !emitted.has(entry.idx)) {
          emitted.add(entry.idx);
          const item = uncached[entry.idx];
          // A block that fails to render must not look like a failed request and be sent again.
          try {
            onItem(item, entry.text, false);
          } catch (_) {}
          if (!isUserscriptEcho(item.text, entry.text, langInfo.id)) {
            toCache.push({ key: `${sig}::${item.key}`, zh: entry.text });
          }
        }
      }
    };

    let reqConfig = buildRequestPayload(settings, messages, true);
    let nonStreamConfig = buildRequestPayload(settings, messages, false);
    let relaxTries = 0;
    const maxAttempts = 4;
    let lastAttemptErr = null;
    let succeeded = false;

    try {
      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        if (signal?.aborted) {
          throw new DOMException('The operation was aborted.', 'AbortError');
        }
        const ctrl = new AbortController();
        let timedOut = false;
        const onAbort = () => { try { ctrl.abort(); } catch (_) {} };
        if (signal) {
          if (signal.aborted) ctrl.abort();
          else signal.addEventListener('abort', onAbort, { once: true });
        }
        let connectTimer = setTimeout(() => {
          timedOut = true;
          try { ctrl.abort(); } catch (_) {}
        }, USERSCRIPT_CONNECT_TIMEOUT_MS);
        let chunkTimer = null;
        let retryAfterMs = 0;

        try {
          // Page script can wrap window.fetch and read the auth headers, so the key only goes through
          // the userscript manager. Page fetch is used on the trusted PWA origin alone.
          if (getGmXhr() || !isTrustedOriginForFallback()) {
            clearTimeout(connectTimer);
            connectTimer = null;
            const streaming = !pageGlobal.__NATIVEREAD_PREFER_GM_XHR__;
            const reader = createStreamReader(settings, handleLine);
            let consumed = 0;
            const feed = (text) => {
              const fresh = text.slice(consumed);
              consumed = Math.max(consumed, text.length);
              if (fresh) reader.push(fresh);
            };
            const rawResp = String(
              await callViaGmXhr(streaming ? reqConfig : nonStreamConfig, signal, settings, streaming ? feed : null) || ''
            );
            feed(rawResp);
            if (!reader.end()) {
              let fullText = rawResp;
              try {
                fullText = extractDelta(settings.protocol, JSON.parse(rawResp));
              } catch (_) {}
              for (const l of String(fullText || '').split('\n')) handleLine(l);
            }
            succeeded = true;
            lastAttemptErr = null;
            break;
          }

          const response = await fetch(reqConfig.url, {
            method: 'POST',
            headers: reqConfig.headers,
            body: reqConfig.body,
            signal: ctrl.signal
          }).catch((fetchErr) => {
            if (fetchErr?.name === 'AbortError') throw fetchErr;
            const netErr = new Error('網路請求失敗');
            netErr.errorCode = 'NETWORK_ERROR';
            netErr.retryable = true;
            throw netErr;
          });
          clearTimeout(connectTimer);
          connectTimer = null;

          if (!response.ok) {
            const errText = await response.text().catch(() => '');
            retryAfterMs = KCTConfig.parseRetryDelayMs(response.headers?.get?.('retry-after'), errText);
            throw buildUserscriptHttpError(response.status, response.statusText || '', errText, settings);
          }

          if (response.body) {
            const reader = response.body.getReader();
            const decoder = new TextDecoder();
            const streamReader = createStreamReader(settings, handleLine);
            while (true) {
              if (chunkTimer) clearTimeout(chunkTimer);
              timedOut = false;
              chunkTimer = setTimeout(() => {
                timedOut = true;
                try { ctrl.abort(); } catch (_) {}
              }, USERSCRIPT_CHUNK_TIMEOUT_MS);
              const { value, done } = await reader.read();
              if (done) break;
              streamReader.push(decoder.decode(value, { stream: true }));
            }
            if (chunkTimer) { clearTimeout(chunkTimer); chunkTimer = null; }
            streamReader.end();
          } else {
            const rawText = await response.text();
            for (const l of rawText.split('\n')) handleLine(l);
          }
          succeeded = true;
          lastAttemptErr = null;
          break;
        } catch (err) {
          if (connectTimer) { clearTimeout(connectTimer); connectTimer = null; }
          if (chunkTimer) { clearTimeout(chunkTimer); chunkTimer = null; }
          if (signal?.aborted) {
            throw err;
          }
          let attemptErr = err;
          if (timedOut) {
            const tErr = new Error('請求逾時，模型長時間無回應');
            tErr.errorCode = 'TIMEOUT';
            tErr.retryable = true;
            attemptErr = tErr;
          }
          lastAttemptErr = attemptErr;
          const status = Number(attemptErr?.httpStatus || 0);
          if (
            (status === 400 || status === 422) && relaxTries < 4 &&
            KCTConfig.relaxRequestBody(settings, attemptErr?.message, JSON.parse(reqConfig.body))
          ) {
            relaxTries += 1;
            reqConfig = buildRequestPayload(settings, messages, true);
            nonStreamConfig = buildRequestPayload(settings, messages, false);
            attempt -= 1;
            continue;
          }
          if (status === 429 || status === 503 || status === 529) state.slowedUntil = Date.now() + 90000;
          if (status === 429) void rememberRateLimit(settings.baseUrl);
          const canRetry = Boolean(attemptErr?.retryable) && attempt < maxAttempts;
          if (!canRetry) {
            break;
          }
          const askedMs = attemptErr?.retryAfterMs || retryAfterMs;
          const waitMs = status === 429
            ? KCTConfig.getRateLimitWaitMs(attempt, askedMs, allowFallback && Boolean(settings.fallbackProviderId))
            : computeUserscriptBackoffMs(status, attempt, askedMs);
          if (!waitMs) break;
          if (status === 429) state.resumesAt = Date.now() + waitMs;
          updatePillStatus();
          await sleepUserscriptWithAbort(waitMs, signal);
        } finally {
          if (connectTimer) clearTimeout(connectTimer);
          if (chunkTimer) clearTimeout(chunkTimer);
          if (signal) signal.removeEventListener('abort', onAbort);
        }
      }
    } finally {
      if (toCache.length > 0) {
        await cachePutMany(toCache);
      }
    }

    if (!succeeded) {
      if (allowFallback && isUserscriptFallbackEligible(lastAttemptErr, signal)) {
        const fbSettings = resolveFallbackSettings(settings);
        if (fbSettings) {
          await translateBatchItems(fbSettings, uncached, pageContext, onItem, signal, { allowFallback: false });
          return;
        }
      }
      throw lastAttemptErr || new Error('翻譯失敗');
    }
  }

  // ============================================================
  // 5. Page Translation Orchestrator + Lazy IntersectionObserver
  // ============================================================
  const state = {
    settings: buildDefaultUserscriptSettings(),
    isPageActive: false,
    isTranslating: false,
    activeRequests: 0,
    haltedByError: false,
    resumesAt: 0, // when the request waiting for a rate limit goes out again
    slowedUntil: 0, // one request at a time until then, after the provider asked to slow down
    translationEpoch: 0,
    elementState: new WeakMap(),
    pendingItems: [],
    totalDetected: 0,
    totalTranslated: 0,
    lastErrorMsg: '',
    viewportObserver: null,
    flushTimer: null,
    activeController: null,
    spaHooked: false,
    lastHrefPath: location.pathname + location.search
  };

  function ensurePageStyleInjected() {
    if (document.querySelector('style[data-kct-ui="page-style"]')) return;
    const style = document.createElement('style');
    style.setAttribute('data-kct-ui', 'page-style');
    style.textContent = PAGE_STYLE_CSS;
    (document.head || document.documentElement).appendChild(style);
  }

  function releasePendingUserscriptItems() {
    const released = state.pendingItems.splice(0);
    for (const item of released) {
      if (item?.el && state.elementState.get(item.el) === 'queued') {
        state.elementState.delete(item.el);
      }
    }
  }

  function isCircuitBreakingUserscriptError(err) {
    const code = String(err?.errorCode || '');
    const status = Number(err?.httpStatus || 0);
    if (
      code === 'NO_API_KEY' ||
      code === 'INVALID_API_KEY_CHARS' ||
      code === 'NO_MODEL' ||
      code === 'AUTH_ERROR' ||
      code === 'OVERLOADED' ||
      code === 'RATE_LIMIT' ||
      code === 'SERVER_ERROR' ||
      code === 'TIMEOUT' ||
      code === 'NETWORK_ERROR'
    ) {
      return true;
    }
    return status >= 400;
  }

  function enqueueItemForTranslation(item) {
    if (state.haltedByError) {
      if (item?.el) state.elementState.delete(item.el);
      return;
    }
    state.pendingItems.push(item);
    if (!state.flushTimer) {
      state.flushTimer = setTimeout(() => {
        state.flushTimer = null;
        flushTranslationQueue();
      }, 60);
    }
  }

  // One worker sends one batch at a time; several run side by side so the screen fills quickly.
  async function runQueueWorker(id, epoch, pageContext, controller) {
    const isSlowed = () => Date.now() < state.slowedUntil;
    const getLimit = () => (isSlowed() ? 1 : Math.min(4, KCTConfig.getMaxParallelRequests(state.settings.baseUrl)));
    while (
      state.pendingItems.length > 0 && epoch === state.translationEpoch && !state.haltedByError &&
      (id === 0 || id < getLimit())
    ) {
      const batch = state.pendingItems.splice(0, KCTConfig.planBatchCount(state.pendingItems, {
        baseUrl: state.settings.baseUrl,
        freeSlots: getLimit() - state.activeRequests,
        maxCount: Math.max(1, Number(state.settings.batchSize || 16)),
        maxChars: Math.max(800, Number(state.settings.maxBatchChars || 5500)),
        slowed: isSlowed()
      }));
      state.activeRequests += 1;
      KCTConfig.noteRequest(state.settings.baseUrl);
      try {
        await translateBatchItems(state.settings, batch, pageContext, (item, zh) => {
          if (epoch !== state.translationEpoch) return;
          if (item.kind === 'comment') {
            KCTCodeOverlay.renderCommentTranslation({ ...item, zh }, state.settings, state);
          } else {
            const outcome = KCTRenderer.applyBlockTranslation({ ...item, zh }, state.settings, state);
            if (outcome === 'stale') {
              state.totalDetected = Math.max(state.totalTranslated, state.totalDetected - 1);
              return;
            }
          }
          state.totalTranslated += 1;
          updatePillStatus();
        }, controller.signal);
      } finally {
        state.activeRequests -= 1;
      }
    }
  }

  // Paragraphs that scroll into view while requests are running get a worker of their own at once.
  let queueRun = null;
  function addQueueWorkers() {
    if (!queueRun) return;
    const { workers, epoch, pageContext, controller } = queueRun;
    for (let id = 0; id < 4 && state.pendingItems.length > 0; id++) {
      if (workers.has(id)) continue;
      workers.set(id, runQueueWorker(id, epoch, pageContext, controller)
        .catch((err) => {
          if (queueRun?.workers === workers) queueRun.error = queueRun.error || err;
        })
        .finally(() => workers.delete(id)));
    }
  }

  async function flushTranslationQueue() {
    if (state.isTranslating && !state.haltedByError && !queueRun?.error) addQueueWorkers();
    if (state.isTranslating || state.haltedByError || state.pendingItems.length === 0) return;
    state.isTranslating = true;
    const epoch = state.translationEpoch;
    const controller = new AbortController();
    state.activeController = controller;
    const run = {
      workers: new Map(), epoch, controller, error: null, pageContext: KCTSiteAnalyzer.classifyPage()
    };
    queueRun = run;
    updatePillStatus();

    try {
      addQueueWorkers();
      while (run.workers.size > 0 && !run.error) await Promise.race(run.workers.values());
      if (run.error) throw run.error;
    } catch (err) {
      if (controller.signal.aborted || err?.name === 'AbortError') return;
      const fmt = formatApiError(err, err?.httpStatus, err?.errorCode);
      state.lastErrorMsg = fmt.shortMsg || err?.message || '翻譯失敗';
      if (isCircuitBreakingUserscriptError(err)) {
        state.haltedByError = true;
        releasePendingUserscriptItems();
        if (state.viewportObserver) state.viewportObserver.disconnect();
      }
      if (err?.errorCode === 'NO_API_KEY' || err?.errorCode === 'INVALID_API_KEY_CHARS') {
        openSettingsModal();
      }
    } finally {
      if (state.activeController === controller) {
        state.activeController = null;
      }
      state.isTranslating = false;
      updatePillStatus();
    }
  }

  function prepareBlockItem(el) {
    const { text, placeholders, nestedListEl } = KCTSiteAnalyzer.extractBlockContent(el, state.settings.targetLang);
    if (!KCTSiteAnalyzer.shouldTranslateText(text, state.settings.targetLang, KCTSiteAnalyzer.getSourceLang(el))) {
      state.elementState.set(el, 'skip');
      return null;
    }
    const typo = KCTSiteAnalyzer.probeTypography(el);
    return {
      kind: 'block',
      el,
      key: hashText(text),
      text,
      placeholders,
      nestedListEl,
      typo,
      epoch: state.translationEpoch
    };
  }

  function hookSpaNavigation() {
    if (state.spaHooked) return;
    state.spaHooked = true;
    const handleUrlChange = () => {
      const nextHrefPath = location.pathname + location.search;
      if (nextHrefPath === state.lastHrefPath) return;
      state.lastHrefPath = nextHrefPath;
      const wasActive = state.isPageActive;
      revertPageTranslation();
      // Starting while 原文 is selected would spend quota on translations nobody can see.
      if (state.settings.displayMode === 'original') return;
      if (wasActive || isHostWhitelisted(location.hostname, state.settings)) {
        setTimeout(() => {
          if (!state.isPageActive) startPageTranslation();
        }, 350);
      }
    };
    const wrapHistoryMethod = (methodName) => {
      const orig = history[methodName];
      if (typeof orig !== 'function') return;
      history[methodName] = function wrappedHistoryMethod(...args) {
        const res = orig.apply(this, args);
        setTimeout(handleUrlChange, 0);
        return res;
      };
    };
    wrapHistoryMethod('pushState');
    wrapHistoryMethod('replaceState');
    window.addEventListener('popstate', () => setTimeout(handleUrlChange, 0));
  }

  const sourceChanges = KCTRenderer.createSourceChangeTracker(state, () => {
    if (state.isPageActive && !state.haltedByError) startPageTranslation();
  });
  state.onSourceChanged = sourceChanges.onStale;

  // Page scripts rewrote blocks that are already translated: show the new text and translate it.
  function refreshChangedHosts(mutations) {
    const hosts = new Set();
    for (const m of mutations) {
      const node = m.target?.nodeType === 3 ? m.target.parentElement : m.target;
      const host = node?.closest?.('[data-kct-has-trans]');
      if (host && !node.closest('[data-kct-ui="trans"]')) hosts.add(host);
    }
    for (const host of hosts) {
      if (!sourceChanges.refresh(host)) continue;
      state.totalTranslated = Math.max(0, state.totalTranslated - 1);
      state.totalDetected = Math.max(state.totalTranslated, state.totalDetected - 1);
    }
  }

  // Sites that rewrite <html class> (theme switches, routers) would drop the display-mode classes.
  function keepDisplayModeClass() {
    if (state.rootClassObserver) return;
    state.rootClassObserver = new MutationObserver(() => {
      if (state.isPageActive && !document.documentElement.classList.contains('kct-active')) {
        KCTRenderer.applyDisplayModeClass({ ...state.settings, enabled: true });
      }
    });
    state.rootClassObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  }

  function startPageTranslation() {
    ensurePageStyleInjected();
    try {
      KCTRenderer.installFrameworkCompat(typeof unsafeWindow === 'undefined' ? window : unsafeWindow);
    } catch (_) {}
    keepDisplayModeClass();
    hookSpaNavigation();
    state.isPageActive = true;
    state.haltedByError = false;
    state.lastErrorMsg = '';
    KCTRenderer.applyDisplayModeClass({ ...state.settings, enabled: true });

    if (!state.viewportObserver) {
      state.viewportObserver = new IntersectionObserver(
        (entries) => {
          if (!state.isPageActive || state.haltedByError) return;
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            const el = entry.target;
            state.viewportObserver.unobserve(el);
            if (state.elementState.get(el) !== 'observed') continue;
            const item = prepareBlockItem(el);
            if (item) {
              state.elementState.set(el, 'queued');
              state.totalDetected += 1;
              enqueueItemForTranslation(item);
            }
          }
        },
        { rootMargin: '360px 0px', threshold: 0.01 }
      );
    }

    const roots = KCTSiteAnalyzer.findContentRoots('course');
    const candidates = KCTSiteAnalyzer.collectUniversalCandidateElements(roots, 'course', state.elementState, state.settings.targetLang);
    const vh = window.innerHeight || 800;

    for (const el of candidates) {
      const rect = el.getBoundingClientRect();
      const inView = rect.bottom >= -200 && rect.top <= vh + 280;
      if (inView) {
        const item = prepareBlockItem(el);
        if (item) {
          state.elementState.set(el, 'queued');
          state.totalDetected += 1;
          enqueueItemForTranslation(item);
        }
      } else {
        state.elementState.set(el, 'observed');
        state.viewportObserver.observe(el);
      }
    }

    const commentItems = KCTCodeOverlay.collectCodeComments(true, state.settings, state);
    for (const cItem of commentItems) {
      state.totalDetected += 1;
      enqueueItemForTranslation(cItem);
    }

    if (!state.domMutationObserver && document.body) {
      let mutTimer = null;
      state.domMutationObserver = new MutationObserver((mutations) => {
        if (!state.isPageActive) return;
        refreshChangedHosts(mutations);
        if (state.haltedByError) return;
        let hasNew = false;
        for (const m of mutations) {
          if (m.target?.closest?.('[data-kct-ui]')) continue;
          if (m.addedNodes && m.addedNodes.length > 0) {
            for (const n of m.addedNodes) {
              if (n.nodeType === 1 && !n.matches?.('[data-kct-ui], [data-kct-run]')) {
                hasNew = true;
                break;
              }
            }
          }
          if (hasNew) break;
        }
        if (hasNew) {
          if (mutTimer) clearTimeout(mutTimer);
          mutTimer = setTimeout(() => {
            if (state.isPageActive && !state.haltedByError) startPageTranslation();
          }, 320);
        }
      });
      state.domMutationObserver.observe(document.body, { childList: true, subtree: true, characterData: true });
    }

    updatePillStatus();
  }

  function setDisplayMode(mode) {
    const seq = ++displayModeSeq;
    state.settings = { ...state.settings, displayMode: mode };
    KCTRenderer.applyDisplayModeClass({ ...state.settings, enabled: true });
    updatePillStatus();
    updateStoredSettings({ displayMode: mode }).then((saved) => {
      if (seq === displayModeSeq) state.settings = saved;
    }).catch(() => {});
  }

  // Every explicit or automatic start goes through here so the result is visible.
  function beginTranslation() {
    if (state.settings.displayMode === 'original') setDisplayMode('replace');
    if (state.isPageActive) revertPageTranslation();
    sourceChanges.reset();
    KCTSiteAnalyzer.resetRejectedRuns();
    startPageTranslation();
  }

  function revertPageTranslation() {
    state.translationEpoch += 1;
    if (state.activeController) {
      try { state.activeController.abort(); } catch (_) {}
      state.activeController = null;
    }
    if (state.flushTimer) {
      clearTimeout(state.flushTimer);
      state.flushTimer = null;
    }
    releasePendingUserscriptItems();
    state.haltedByError = false;
    state.lastErrorMsg = '';
    if (state.viewportObserver) {
      state.viewportObserver.disconnect();
    }
    if (state.domMutationObserver) {
      state.domMutationObserver.disconnect();
      state.domMutationObserver = null;
    }
    KCTRenderer.clearAllInjectedTranslations(state, KCTCodeOverlay);
    state.isPageActive = false;
    state.isTranslating = false;
    updatePillStatus();
  }

  // ============================================================
  // 6. Shadow DOM Edge Tab ("NR") + Expandable Pill + Settings Modal
  // ============================================================
  let uiRefs = null;
  let displayModeSeq = 0;

  // Page script can dispatch synthetic clicks; only real ones may act on settings or spend quota.
  function onUserClick(el, handler) {
    el.addEventListener('click', (e) => {
      if (e?.isTrusted === false) return;
      handler(e);
    });
  }

  // Keystrokes and pastes cross the shadow boundary, which would let page listeners read a key being
  // entered. Stopping them at window hides them from the document; typing itself is unaffected.
  function hideTypingFromPage(host) {
    const stop = (e) => {
      if (e.target === host) e.stopImmediatePropagation();
    };
    for (const type of [
      'keydown', 'keypress', 'keyup', 'beforeinput', 'input', 'paste', 'copy', 'cut',
      'compositionstart', 'compositionupdate', 'compositionend'
    ]) {
      window.addEventListener?.(type, stop, true);
    }
  }

  function buildShadowUI() {
    if (uiRefs || !document.body) return;
    const host = document.createElement('div');
    host.setAttribute('data-kct-ui', 'userscript-host');
    host.setAttribute('translate', 'no');
    const shadow = host.attachShadow({ mode: 'closed' });

    const style = document.createElement('style');
    style.textContent = `
      :host {
        all: initial;
        position: fixed;
        right: 12px;
        bottom: max(18px, env(safe-area-inset-bottom, 18px));
        z-index: 2147483646;
        --nr-ink: #121a33;
        --nr-ink-2: #46526f;
        --nr-paper: #ffffff;
        --nr-accent: #1f3fae;
        --nr-wash: #e0e8f8;
        --nr-fill: #1f3fae;
        --nr-on-fill: #ffffff;
        --nr-line: rgba(18, 26, 51, 0.22);
        --nr-float: 0 8px 24px rgba(18, 26, 51, 0.2);
        color: var(--nr-ink);
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang TC", "Noto Sans TC", sans-serif;
        font-size: 14px;
        line-height: 1.5;
      }
      @media (prefers-color-scheme: dark) {
        :host {
          --nr-ink: #ecf0fa;
          --nr-ink-2: #bcc7e2;
          --nr-paper: #18244f;
          --nr-accent: #adc1ff;
          --nr-wash: #2b3b74;
          --nr-fill: #dde6ff;
          --nr-on-fill: #101b45;
          --nr-line: rgba(200, 214, 250, 0.3);
          --nr-float: 0 10px 28px rgba(4, 8, 28, 0.55);
        }
      }
      button, input, select {
        box-sizing: border-box;
        font: inherit;
        color: inherit;
      }
      button {
        appearance: none;
        cursor: pointer;
      }
      :is(button, input, select):focus-visible {
        outline: 2px solid var(--nr-accent);
        outline-offset: 2px;
      }
      .nr-edge-tab {
        display: grid;
        place-items: center;
        width: 44px;
        height: 44px;
        padding: 0;
        border: 1px solid var(--nr-line);
        border-radius: 10px;
        background: var(--nr-paper);
        box-shadow: var(--nr-float);
        color: var(--nr-accent);
        font-weight: 700;
        touch-action: none;
      }
      .nr-pill {
        display: flex;
        align-items: center;
        gap: 2px;
        box-sizing: border-box;
        max-width: calc(100vw - 24px);
        padding: 4px;
        overflow-x: auto;
        border: 1px solid var(--nr-line);
        border-radius: 10px;
        background: var(--nr-paper);
        box-shadow: var(--nr-float);
        scrollbar-width: none;
      }
      .nr-pill::-webkit-scrollbar {
        display: none;
      }
      .nr-pill[hidden], .nr-edge-tab[hidden], .nr-modal-backdrop[hidden], .nr-toast[hidden] {
        display: none !important;
      }
      .nr-btn {
        flex: none;
        min-width: 40px;
        min-height: 40px;
        padding: 0 11px;
        border: 0;
        border-radius: 7px;
        background: none;
        color: var(--nr-ink-2);
        white-space: nowrap;
      }
      .nr-btn.is-primary {
        background: var(--nr-fill);
        color: var(--nr-on-fill);
        font-weight: 600;
      }
      .nr-btn.is-active {
        background: var(--nr-wash);
        color: var(--nr-accent);
        font-weight: 600;
      }
      .nr-status {
        flex: none;
        padding: 0 8px;
        color: var(--nr-ink-2);
        font-size: 13px;
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
      }
      .nr-status:empty {
        display: none;
      }
      @media (max-width: 420px) {
        .nr-btn {
          min-width: 38px;
          padding: 0 8px;
        }
      }
      .nr-modal-backdrop {
        position: fixed;
        inset: 0;
        z-index: 2147483647;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 16px;
        background: rgba(14, 23, 56, 0.5);
      }
      .nr-modal {
        display: flex;
        flex-direction: column;
        gap: 14px;
        box-sizing: border-box;
        width: 100%;
        max-width: 420px;
        max-height: 100%;
        padding: 20px;
        overflow-y: auto;
        border-radius: 14px;
        background: var(--nr-paper);
        box-shadow: var(--nr-float);
      }
      .nr-modal-title {
        margin: 0;
        font: 700 21px/1.3 "Iowan Old Style", Charter, "Songti TC", "Noto Serif TC", serif;
      }
      .nr-field {
        display: flex;
        flex-direction: column;
        gap: 5px;
      }
      .nr-field label {
        font-weight: 600;
      }
      .nr-field input, .nr-field select, .nr-sync-row input {
        width: 100%;
        min-width: 0;
        height: 44px;
        padding: 0 12px;
        border: 1px solid var(--nr-line);
        border-radius: 8px;
        background: var(--nr-paper);
        font-size: 16px;
      }
      .nr-modal-actions {
        display: flex;
        justify-content: flex-end;
        gap: 8px;
      }
      .nr-sync-box {
        display: flex;
        flex-direction: column;
        gap: 6px;
        padding: 12px;
        border-radius: 10px;
        background: var(--nr-wash);
      }
      .nr-sync-row {
        display: flex;
        align-items: center;
        gap: 8px;
      }
      .nr-sync-helper {
        align-self: flex-start;
        min-height: 32px;
        padding: 0;
        border: 0;
        background: none;
        color: var(--nr-accent);
        text-align: left;
        text-decoration: underline;
        text-underline-offset: 3px;
      }
      .nr-toast {
        position: fixed;
        top: max(16px, env(safe-area-inset-top, 16px));
        left: 50%;
        box-sizing: border-box;
        max-width: calc(100vw - 24px);
        padding: 10px 18px;
        transform: translateX(-50%);
        border-radius: 8px;
        background: var(--nr-ink);
        box-shadow: var(--nr-float);
        color: var(--nr-paper);
      }
    `;

    // Edge Tab ("NR")
    const edgeTab = document.createElement('button');
    edgeTab.type = 'button';
    edgeTab.className = 'nr-edge-tab';
    edgeTab.textContent = 'NR';
    edgeTab.title = '開啟 NativeRead';
    edgeTab.setAttribute('aria-label', '開啟 NativeRead');

    // Expanded Control Pill
    const pill = document.createElement('div');
    pill.className = 'nr-pill';
    pill.hidden = true;

    const translateBtn = document.createElement('button');
    translateBtn.type = 'button';
    translateBtn.className = 'nr-btn is-primary';
    translateBtn.textContent = '翻譯';

    const modeReplaceBtn = document.createElement('button');
    modeReplaceBtn.type = 'button';
    modeReplaceBtn.className = 'nr-btn is-active';
    modeReplaceBtn.textContent = '譯文';

    const modeBilingualBtn = document.createElement('button');
    modeBilingualBtn.type = 'button';
    modeBilingualBtn.className = 'nr-btn';
    modeBilingualBtn.textContent = '雙語';

    const modeOrigBtn = document.createElement('button');
    modeOrigBtn.type = 'button';
    modeOrigBtn.className = 'nr-btn';
    modeOrigBtn.textContent = '原文';

    const starBtn = document.createElement('button');
    starBtn.type = 'button';
    starBtn.className = 'nr-btn';
    starBtn.textContent = '自動';
    starBtn.title = '自動翻譯這個網站';

    const gearBtn = document.createElement('button');
    gearBtn.type = 'button';
    gearBtn.className = 'nr-btn';
    gearBtn.textContent = '設定';

    const statusSpan = document.createElement('span');
    statusSpan.className = 'nr-status';
    statusSpan.textContent = '';

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'nr-btn';
    closeBtn.textContent = '收起';

    pill.append(
      translateBtn,
      modeReplaceBtn,
      modeBilingualBtn,
      modeOrigBtn,
      starBtn,
      gearBtn,
      statusSpan,
      closeBtn
    );

    // Settings Modal inside Shadow DOM
    const modalBackdrop = document.createElement('div');
    modalBackdrop.className = 'nr-modal-backdrop';
    modalBackdrop.hidden = true;

    const modal = document.createElement('div');
    modal.className = 'nr-modal';

    const modalTitle = document.createElement('h3');
    modalTitle.className = 'nr-modal-title';
    modalTitle.textContent = '翻譯設定';

    const syncBox = document.createElement('div');
    syncBox.className = 'nr-sync-box';
    const syncLabel = document.createElement('label');
    syncLabel.style.fontSize = '11.5px';
    syncLabel.style.fontWeight = '600';
    syncLabel.textContent = '從電腦匯入';
    const syncRow = document.createElement('div');
    syncRow.className = 'nr-sync-row';
    const syncLinkInput = document.createElement('input');
    syncLinkInput.id = 'nr-modal-sync-input';
    syncLinkInput.type = 'text';
    syncLinkInput.placeholder = '貼上同步連結';
    const importSyncBtn = document.createElement('button');
    importSyncBtn.id = 'nr-modal-sync-import';
    importSyncBtn.type = 'button';
    importSyncBtn.className = 'nr-btn is-primary';
    importSyncBtn.textContent = '匯入';
    syncRow.append(syncLinkInput, importSyncBtn);
    const openSyncPageBtn = document.createElement('button');
    openSyncPageBtn.id = 'nr-modal-sync-page';
    openSyncPageBtn.type = 'button';
    openSyncPageBtn.className = 'nr-sync-helper';
    openSyncPageBtn.textContent = '開啟同步頁匯入';
    syncBox.append(syncLabel, syncRow, openSyncPageBtn);

    const makeField = (labelText, inputEl) => {
      const wrap = document.createElement('div');
      wrap.className = 'nr-field';
      const lbl = document.createElement('label');
      lbl.textContent = labelText;
      wrap.append(lbl, inputEl);
      return wrap;
    };

    const providerSelect = document.createElement('select');
    for (const p of Object.values(PROVIDER_PRESETS)) {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = p.label;
      providerSelect.appendChild(opt);
    }

    const protocolSelect = document.createElement('select');
    for (const [val, lbl] of [['openai', 'OpenAI 相容'], ['gemini', 'Google Gemini'], ['anthropic', 'Anthropic Claude']]) {
      const opt = document.createElement('option');
      opt.value = val;
      opt.textContent = lbl;
      protocolSelect.appendChild(opt);
    }

    const baseUrlInput = document.createElement('input');
    baseUrlInput.type = 'url';
    baseUrlInput.placeholder = 'https://...';

    const apiKeyInput = document.createElement('input');
    apiKeyInput.type = 'password';
    apiKeyInput.autocomplete = 'off';

    const modelInput = document.createElement('input');
    modelInput.type = 'text';
    modelInput.placeholder = '例如 gemini-3.5-flash-lite';

    const langSelect = document.createElement('select');
    for (const [id, info] of Object.entries(TARGET_LANGUAGES)) {
      if (id === 'custom' && state.settings?.targetLang !== 'custom' && !state.settings?.customTargetLang) continue;
      const opt = document.createElement('option');
      opt.value = id;
      opt.textContent = id === 'custom'
        ? String(state.settings?.customTargetLang || info.label)
        : info.label;
      langSelect.appendChild(opt);
    }

    providerSelect.addEventListener('change', () => {
      const pid = providerSelect.value;
      const preset = PROVIDER_PRESETS[pid] || PROVIDER_PRESETS.gemini;
      const prof = state.settings?.providerProfiles?.[pid];
      protocolSelect.value = prof?.protocol || preset.protocol || 'openai';
      baseUrlInput.value = prof?.baseUrl || preset.baseUrl || '';
      modelInput.value = prof?.model || preset.defaultModel || '';
      showKeyField(pid);
    });

    const modalActions = document.createElement('div');
    modalActions.className = 'nr-modal-actions';

    const cancelModalBtn = document.createElement('button');
    cancelModalBtn.type = 'button';
    cancelModalBtn.className = 'nr-btn';
    cancelModalBtn.textContent = '取消';

    const saveModalBtn = document.createElement('button');
    saveModalBtn.type = 'button';
    saveModalBtn.className = 'nr-btn is-primary';
    saveModalBtn.textContent = '儲存並翻譯';

    modalActions.append(cancelModalBtn, saveModalBtn);
    modal.append(
      modalTitle,
      syncBox,
      makeField('服務商', providerSelect),
      makeField('API 格式', protocolSelect),
      makeField('API 網址', baseUrlInput),
      makeField('API Key', apiKeyInput),
      makeField('模型名稱', modelInput),
      makeField('翻譯成', langSelect),
      modalActions
    );
    modalBackdrop.appendChild(modal);

    // Asks before an automatic sync replaces saved credentials
    const syncConfirm = document.createElement('div');
    syncConfirm.className = 'nr-modal-backdrop';
    syncConfirm.hidden = true;
    const syncConfirmBox = document.createElement('div');
    syncConfirmBox.className = 'nr-modal';
    syncConfirmBox.setAttribute('role', 'alertdialog');
    const syncConfirmTitle = document.createElement('h3');
    syncConfirmTitle.className = 'nr-modal-title';
    syncConfirmTitle.textContent = '要取代目前的設定嗎？';
    const syncConfirmText = document.createElement('div');
    const syncConfirmActions = document.createElement('div');
    syncConfirmActions.className = 'nr-modal-actions';
    const syncKeepBtn = document.createElement('button');
    syncKeepBtn.id = 'nr-sync-keep';
    syncKeepBtn.type = 'button';
    syncKeepBtn.className = 'nr-btn is-primary';
    syncKeepBtn.textContent = '保留目前設定';
    const syncReplaceBtn = document.createElement('button');
    syncReplaceBtn.id = 'nr-sync-replace';
    syncReplaceBtn.type = 'button';
    syncReplaceBtn.className = 'nr-btn';
    syncReplaceBtn.textContent = '取代';
    syncConfirmActions.append(syncReplaceBtn, syncKeepBtn);
    syncConfirmBox.append(syncConfirmTitle, syncConfirmText, syncConfirmActions);
    syncConfirm.appendChild(syncConfirmBox);

    const toast = document.createElement('div');
    toast.className = 'nr-toast';
    toast.hidden = true;

    shadow.append(style, edgeTab, pill, modalBackdrop, syncConfirm, toast);
    hideTypingFromPage(host);
    document.body.appendChild(host);

    uiRefs = {
      host,
      edgeTab,
      pill,
      translateBtn,
      modeReplaceBtn,
      modeBilingualBtn,
      modeOrigBtn,
      starBtn,
      gearBtn,
      statusSpan,
      closeBtn,
      modalBackdrop,
      syncLinkInput,
      importSyncBtn,
      openSyncPageBtn,
      providerSelect,
      protocolSelect,
      baseUrlInput,
      apiKeyInput,
      modelInput,
      langSelect,
      cancelModalBtn,
      saveModalBtn,
      syncConfirm,
      syncConfirmText,
      toast
    };

    // Vertical drag along screen edge for NR tab
    let dragStartY = 0;
    let startBottom = 18;
    let moved = false;
    edgeTab.addEventListener('pointerdown', (e) => {
      dragStartY = e.clientY;
      const computedBottom = parseFloat(getComputedStyle(host).bottom) || 18;
      startBottom = computedBottom;
      moved = false;
      edgeTab.setPointerCapture(e.pointerId);
    });
    // The click after a drag must not open the pill; touch drags may never send that click.
    const endDrag = () => { setTimeout(() => { moved = false; }, 300); };
    edgeTab.addEventListener('pointermove', (e) => {
      if (!edgeTab.hasPointerCapture(e.pointerId)) return;
      const dy = dragStartY - e.clientY;
      if (Math.abs(dy) > 6) moved = true;
      if (moved) {
        const nextBottom = Math.max(12, Math.min(window.innerHeight - 60, startBottom + dy));
        host.style.bottom = `${Math.round(nextBottom)}px`;
      }
    });
    edgeTab.addEventListener('pointerup', (e) => {
      if (edgeTab.hasPointerCapture(e.pointerId)) {
        edgeTab.releasePointerCapture(e.pointerId);
      }
      endDrag();
    });
    edgeTab.addEventListener('pointercancel', endDrag);
    // Open on click, not pointerup: otherwise a tap's click lands on the pill button now under the finger.
    onUserClick(edgeTab, (e) => {
      if (moved && e.detail !== 0) {
        moved = false;
        return;
      }
      edgeTab.hidden = true;
      pill.hidden = false;
    });

    pageGlobal.__NATIVEREAD_OPEN_PILL__ = () => {
      edgeTab.hidden = true;
      pill.hidden = false;
      if (!state.isPageActive) {
        beginTranslation();
      }
    };

    onUserClick(translateBtn, beginTranslation);

    const chooseDisplayMode = (mode) => {
      setDisplayMode(mode);
      if (!state.isPageActive && mode !== 'original') {
        startPageTranslation();
      }
    };

    pageGlobal.__NATIVEREAD_TRANSLATE_NOW__ = beginTranslation;
    pageGlobal.__NATIVEREAD_SET_MODE__ = (mode) => {
      const normalized = mode === 'bilingual' || mode === 'original' ? mode : 'replace';
      chooseDisplayMode(normalized);
    };
    pageGlobal.__NATIVEREAD_RELOAD_SETTINGS__ = async () => {
      state.settings = await refreshStoredSettings();
      updatePillStatus();
      return {
        hasKey: Boolean(sanitizeApiKey(state.settings?.apiKey)) || allowsEmptyApiKey(state.settings?.providerId, state.settings?.baseUrl),
        mode: state.settings?.displayMode || 'replace',
        targetLang: state.settings?.targetLang || 'zh-TW'
      };
    };
    pageGlobal.__NATIVEREAD_GET_STATE__ = () => ({
      isPageActive: Boolean(state.isPageActive),
      isTranslating: Boolean(state.isTranslating),
      totalTranslated: Number(state.totalTranslated || 0),
      totalDetected: Number(state.totalDetected || 0),
      mode: state.settings?.displayMode || 'replace',
      hasKey: Boolean(sanitizeApiKey(state.settings?.apiKey)) || allowsEmptyApiKey(state.settings?.providerId, state.settings?.baseUrl),
      lastErrorMsg: String(state.lastErrorMsg || '')
    });

    onUserClick(modeReplaceBtn, () => chooseDisplayMode('replace'));
    onUserClick(modeBilingualBtn, () => chooseDisplayMode('bilingual'));
    onUserClick(modeOrigBtn, () => chooseDisplayMode('original'));

    onUserClick(starBtn, async () => {
      const hostName = normalizeHostname(location.hostname);
      const turnOff = isHostWhitelisted(hostName, state.settings);
      try {
        state.settings = await updateStoredSettings(({ autoTranslateHosts }) => ({
          autoTranslateHosts: turnOff
            ? autoTranslateHosts.filter((h) => !(hostName === h || hostName.endsWith(`.${h}`)))
            : [...autoTranslateHosts, hostName]
        }));
      } catch (_) {
        showToast('設定無法儲存，請再試一次');
      }
      updatePillStatus();
    });

    onUserClick(gearBtn, async () => {
      state.settings = await refreshStoredSettings();
      openSettingsModal();
    });
    onUserClick(cancelModalBtn, closeSettingsModal);

    onUserClick(openSyncPageBtn, () => {
      try {
        window.open('https://chih-kai-wang.github.io/native-read/', '_blank', 'noopener');
      } catch (_) {}
    });

    onUserClick(importSyncBtn, async () => {
      const ok = await tryImportNrSyncInput(syncLinkInput.value);
      if (!ok) {
        showToast('同步連結格式無效或金鑰不合法');
        return;
      }
      state.settings = readStoredSettings();
      closeSettingsModal();
      showToast('已匯入電腦端設定！');
      beginTranslation();
    });

    onUserClick(syncKeepBtn, () => {
      const declinedAt = pendingSync?.syncedAt;
      pendingSync = null;
      syncConfirm.hidden = true;
      if (declinedAt) updateStoredSettings({ syncDeclinedAt: declinedAt }).catch(() => {});
    });

    onUserClick(syncReplaceBtn, async () => {
      const sync = pendingSync;
      pendingSync = null;
      syncConfirm.hidden = true;
      if (!sync) return;
      const ok = await applyNrSyncPayloadObject(sync.payload, sync.syncedAt).catch(() => false);
      state.settings = readStoredSettings();
      updatePillStatus();
      showToast(ok ? '已更新翻譯設定' : '設定無法儲存，請再試一次');
    });

    onUserClick(saveModalBtn, async () => {
      const pid = providerSelect.value;
      const preset = PROVIDER_PRESETS[pid] || PROVIDER_PRESETS.gemini;
      const nextUrl = String(baseUrlInput.value || preset.baseUrl || '').trim();
      try {
        const parsed = new URL(nextUrl);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          showToast('Base URL 必須為 http:// 或 https://');
          return;
        }
      } catch (_) {
        showToast('請輸入有效的 API Base URL');
        return;
      }
      const keyCheck = validateApiKey(apiKeyInput.value);
      if (!keyCheck.ok) {
        showToast(`${keyCheck.error}`);
        return;
      }
      const nextProtocol = protocolSelect.value || preset.protocol || 'openai';
      const nextModel = modelInput.value.trim() || preset.defaultModel || '';
      const targetLang = langSelect.value;
      let needsKey = false;
      let saved = null;
      try {
        saved = await updateStoredSettings((current) => {
          let apiKey = keyCheck.cleanKey;
          const stored = current.providerProfiles[pid];
          if (!apiKey && stored?.apiKey) {
            // A blank field keeps the stored key, but never sends it to a different server.
            if (sameOrigin(stored.baseUrl, nextUrl)) {
              apiKey = stored.apiKey;
            } else if (!isLocalEndpoint(nextUrl)) {
              needsKey = true;
              return null;
            }
          }
          const active = { providerId: pid, protocol: nextProtocol, baseUrl: nextUrl, apiKey, model: nextModel };
          return {
            ...active,
            providerProfiles: normalizeProviderProfiles(current.providerProfiles, active),
            targetLang
          };
        });
      } catch (_) {}
      if (!saved) {
        showToast(needsKey ? '服務網址已變更，請重新輸入 API Key' : '設定無法儲存，請再試一次');
        return;
      }
      state.settings = saved;
      closeSettingsModal();
      beginTranslation();
    });

    onUserClick(closeBtn, () => {
      pill.hidden = true;
      edgeTab.hidden = false;
    });

    updatePillStatus();
  }

  function sameOrigin(a, b) {
    try {
      return new URL(a).origin === new URL(b).origin;
    } catch (_) {
      return false;
    }
  }

  // The stored key never enters the DOM, where page script could read it.
  function showKeyField(providerId) {
    const hasKey = Boolean(sanitizeApiKey(state.settings?.providerProfiles?.[providerId]?.apiKey));
    uiRefs.apiKeyInput.value = '';
    uiRefs.apiKeyInput.placeholder = hasKey ? '已儲存，留空則沿用' : '';
  }

  function closeSettingsModal() {
    uiRefs.modalBackdrop.hidden = true;
    uiRefs.apiKeyInput.value = '';
    uiRefs.syncLinkInput.value = '';
  }

  function showPendingSync() {
    if (!uiRefs || !pendingSync) return;
    uiRefs.syncConfirmText.textContent =
      `同步設定與你已儲存的 API Key 不同。取代後，翻譯內容會傳送到 ${pendingSync.host}。`;
    uiRefs.syncConfirm.hidden = false;
  }

  function openSettingsModal() {
    if (!uiRefs) buildShadowUI();
    if (!uiRefs) return;
    uiRefs.edgeTab.hidden = true;
    uiRefs.pill.hidden = false;
    const pid = PROVIDER_PRESETS[state.settings.providerId] ? state.settings.providerId : 'custom';
    const preset = PROVIDER_PRESETS[pid] || PROVIDER_PRESETS.gemini;
    if (uiRefs.syncLinkInput) uiRefs.syncLinkInput.value = '';
    if (uiRefs.openSyncPageBtn) uiRefs.openSyncPageBtn.hidden = Boolean(sanitizeApiKey(state.settings?.apiKey));
    uiRefs.providerSelect.value = pid;
    if (uiRefs.protocolSelect) uiRefs.protocolSelect.value = state.settings.protocol || preset.protocol || 'openai';
    if (uiRefs.baseUrlInput) uiRefs.baseUrlInput.value = state.settings.baseUrl || preset.baseUrl || '';
    showKeyField(pid);
    uiRefs.modelInput.value = state.settings.model || '';
    uiRefs.langSelect.value = state.settings.targetLang || 'zh-TW';
    uiRefs.modalBackdrop.hidden = false;
  }

  function showToast(msg) {
    if (!uiRefs) buildShadowUI();
    if (!uiRefs) return;
    uiRefs.toast.textContent = msg;
    uiRefs.toast.hidden = false;
    setTimeout(() => {
      uiRefs.toast.hidden = true;
    }, 3500);
  }

  function updatePillStatus() {
    if (!uiRefs) return;
    const whitelisted = isHostWhitelisted(location.hostname, state.settings);
    uiRefs.starBtn.classList.toggle('is-active', whitelisted);
    uiRefs.starBtn.setAttribute('aria-pressed', String(whitelisted));
    const mode = state.settings.displayMode || 'replace';
    for (const [btn, id] of [
      [uiRefs.modeReplaceBtn, 'replace'],
      [uiRefs.modeBilingualBtn, 'bilingual'],
      [uiRefs.modeOrigBtn, 'original']
    ]) {
      btn.classList.toggle('is-active', mode === id);
      btn.setAttribute('aria-pressed', String(mode === id));
    }

    if (state.lastErrorMsg) {
      uiRefs.statusSpan.textContent = state.lastErrorMsg;
      return;
    }
    if (state.isTranslating) {
      const waitSec = Math.ceil((state.resumesAt - Date.now()) / 1000);
      uiRefs.statusSpan.textContent = waitSec > 1
        ? `已達請求上限，約 ${waitSec} 秒後繼續`
        : `翻譯中 ${state.totalTranslated}/${state.totalDetected}`;
    } else if (state.totalTranslated > 0) {
      uiRefs.statusSpan.textContent = `已譯 ${state.totalTranslated} 段`;
    } else {
      uiRefs.statusSpan.textContent = '';
    }
  }

  // ============================================================
  // 7. Boot
  // ============================================================
  async function boot() {
    if (!KCTSiteAnalyzer.isTopFrame()) return;
    await refreshStoredSettings();
    let synced = await checkAndApplyNrSyncHash();
    if (!synced && !pendingSync) {
      synced = await trySyncFromTrustedPwaStorage();
    }
    state.settings = readStoredSettings();
    buildShadowUI();
    showPendingSync();
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) return;
      void refreshStoredSettings().then((settings) => {
        state.settings = settings;
        if (state.isPageActive) KCTRenderer.applyDisplayModeClass({ ...settings, enabled: true });
        updatePillStatus();
      });
    });
    if (synced) {
      showToast('已從電腦端同步 API Key 與偏好設定！');
    }
    if (isTrustedOriginForFallback()) {
      window.addEventListener?.('nativeread:pwa-settings-synced', () => {
        void (async () => {
          const ok = await trySyncFromTrustedPwaStorage();
          if (ok) {
            state.settings = readStoredSettings();
            updatePillStatus();
            showToast('已從本頁同步 API Key 與偏好設定！');
          }
        })();
      });
      window.addEventListener?.('storage', (e) => {
        if (e && e.key && e.key !== SETTINGS_KEY) return;
        void (async () => {
          const ok = await trySyncFromTrustedPwaStorage();
          if (ok) {
            state.settings = readStoredSettings();
            updatePillStatus();
          }
        })();
      });
    }
    if (pageGlobal.__NATIVEREAD_AUTO_START__ === true || isHostWhitelisted(location.hostname, state.settings)) {
      beginTranslation();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => { void boot(); }, { once: true });
  } else {
    void boot();
  }
})();
