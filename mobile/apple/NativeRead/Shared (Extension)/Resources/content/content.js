(() => {
  if (globalThis.__KCT_INITIALIZED__) return;
  globalThis.__KCT_INITIALIZED__ = true;

  const {
    PROVIDER_PRESETS,
    TARGET_LANGUAGES,
    getSettings,
    saveSettings,
    sanitizeApiKey,
    hashText,
    SETTINGS_KEY,
    isHostWhitelisted,
    toggleHostWhitelist,
    formatApiError,
    getMaxParallelRequests,
    noteRequest,
    loadRateLimits,
    rememberRateLimit,
    planBatchCount
  } = globalThis.KCTConfig;

  const SiteAnalyzer = globalThis.KCTSiteAnalyzer;
  const CodeOverlay = globalThis.KCTCodeOverlay;
  const Renderer = globalThis.KCTRenderer;

  const {
    isTopFrame,
    isElementVisible,
    classifyPage,
    findContentRoots,
    shouldTranslateText,
    probeTypography,
    extractBlockContent,
    collectUniversalCandidateElements
  } = SiteAnalyzer;

  // Text this far below the screen is translated ahead of time.
  const prefetchMargin = () => Math.max(600, window.innerHeight || 800);
  const MAX_AUTO_FAILURES = 2;
  const DISPLAY_MODE_CLASSES = ['kct-mode-replace', 'kct-mode-bilingual', 'kct-mode-original'];

  // Shared mutable runtime state passed to renderer & notebook adapter
  const state = {
    settings: null,
    elementState: new WeakMap(), // el -> 'observed' | 'queued' | 'done' | 'error'
    commentState: new WeakMap(), // span/line -> 'queued' | 'done'
    cmOverlayBySpan: new WeakMap(),
    cmSpanByOverlay: new WeakMap(),
    commentCacheByBody: new Map(),
    pendingItems: [],
    totalDetected: 0,
    totalTranslated: 0,
    translationEpoch: 0,
    lastErrorMsg: '',
    fallbackNotice: '',
    haltedByError: false
  };

  let pageActive = false;
  let lastAppliedSettings = null;
  let pendingVisibilitySync = false;
  let pageInfo = classifyPage();
  let lastPageKey = location.origin + location.pathname;
  let scanTimer = null;
  let firstScheduledAt = 0;
  let lastScanMs = 0;
  let revealTimer = null;
  let hydrationTimers = [];
  let isProcessingQueue = false;
  let activeRequests = 0;
  let slowedUntil = 0; // the provider answered "too many requests"
  let resumesAt = 0; // when the request waiting for that limit goes out again

  const failureCounts = new Map(); // item key -> failed attempts; automatic scans give up at MAX_AUTO_FAILURES
  const sourceChanges = Renderer.createSourceChangeTracker(state, () => {
    if (pageActive) scheduleScan(0);
  });
  state.onSourceChanged = sourceChanges.onStale;
  const imageSourceKeys = new WeakMap(); // translated <img> -> source it was translated from

  const subframeStats = new Map(); // frameId -> { totalDetected, totalTranslated, isBusy, lastErrorMsg }

  // Viewport-first IntersectionObserver state
  let lazyObserver = null;
  const observedJobs = new Map(); // el -> job

  // Streaming Port ('kct-stream') state
  let streamPort = null;
  let streamReqSeq = 0;
  const activeStreamRequests = new Map(); // requestId -> { epoch, itemsByKey, receivedKeys, resolve, reject, timer }
  const streamRenderBuffer = [];
  let streamFlushScheduled = false;
  let pendingFlushPromise = Promise.resolve();
  let renderChain = Promise.resolve();
  let cmSyncScheduled = false;

  // Shadow DOM UI refs
  let widgetHostEl = null;
  let widgetShadow = null;
  let widgetCollapsed = false;

  let selHostEl = null;
  let selShadow = null;
  let selBtnEl = null;
  let selPopoverEl = null;
  let currentSelectionText = '';

  // R4: On-Demand Vision Image Overlay UI refs
  let imgHoverHostEl = null;
  let imgHoverShadow = null;
  let imgHoverBtnEl = null;
  let currentHoveredImg = null;
  let lastContextImg = null;
  const busyVisionImages = new WeakSet();

  function getPageContext() {
    return {
      pageType: pageInfo.pageType,
      title: pageInfo.title,
      host: pageInfo.host,
      useTechGlossary: pageInfo.useTechGlossary
    };
  }

  function isDarkPageHint() {
    // Set by the renderer from the page's real background color.
    if (document.documentElement?.classList.contains('kct-page-dark')) return true;
    if (document.body?.dataset?.jpThemeLight === 'false') return true;
    const html = document.documentElement;
    if (html?.getAttribute('data-theme') === 'dark' || html?.classList.contains('dark')) return true;
    if (document.body?.classList.contains('theme-dark')) return true;
    return false;
  }

  function clearHydrationTimers() {
    for (const id of hydrationTimers) {
      clearTimeout(id);
    }
    hydrationTimers = [];
  }

  function cancelAllActiveStreams() {
    for (const [requestId, req] of activeStreamRequests.entries()) {
      if (req.timer) clearTimeout(req.timer);
      if (streamPort) {
        try {
          streamPort.postMessage({ type: 'CANCEL_STREAM', requestId });
        } catch (_) {}
      }
      req.resolve({ cancelled: true });
    }
    activeStreamRequests.clear();
    streamRenderBuffer.length = 0;
  }

  // =========================================================
  // Viewport-First Lazy IntersectionObserver
  // =========================================================
  function resetLazyObserver() {
    if (lazyObserver) {
      try {
        lazyObserver.disconnect();
      } catch (_) {}
      lazyObserver = null;
    }
    for (const el of observedJobs.keys()) {
      if (state.elementState.get(el) === 'observed') {
        state.elementState.delete(el);
      }
    }
    observedJobs.clear();
  }

  function ensureLazyObserver() {
    if (lazyObserver) return lazyObserver;
    lazyObserver = new IntersectionObserver(
      (entries) => {
        if (!pageActive || state.haltedByError) return;
        const newlyVisible = [];
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const el = entry.target;
          lazyObserver.unobserve(el);
          const job = observedJobs.get(el);
          observedJobs.delete(el);
          if (!job) continue;
          if (!el.isConnected || el.hasAttribute('data-kct-has-trans')) {
            if (state.elementState.get(el) === 'observed') {
              state.elementState.delete(el);
            }
            continue;
          }
          if (hasGivenUp(job)) {
            state.elementState.delete(el);
            if (el.hasAttribute('data-kct-run')) SiteAnalyzer.rejectTextRun(el);
            continue;
          }
          state.elementState.set(el, 'queued');
          newlyVisible.push(job);
        }

        if (newlyVisible.length > 0) {
          state.totalDetected += newlyVisible.length;
          state.pendingItems.push(...newlyVisible);
          sortViewportFirst(state.pendingItems);
          updateWidgetUI();
          processQueue();
        }
      },
      { rootMargin: `${prefetchMargin()}px 0px`, threshold: 0 }
    );
    return lazyObserver;
  }

  function collectCandidateBlocks(force = false) {
    const settings = state.settings;
    if (!settings || (!settings.enabled && !force)) return [];

    SiteAnalyzer.resetHiddenSkipped();
    const roots = findContentRoots(settings.scope);
    const targetLangId = settings.targetLang || 'zh-TW';
    const useLazy = settings.lazyViewport !== false;
    const vh = window.innerHeight || 800;

    const immediate = [];
    const candidates = collectUniversalCandidateElements(roots, settings.scope, state.elementState, targetLangId);

    for (const el of candidates) {
      const { text, placeholders, nestedListEl } = extractBlockContent(el, targetLangId);
      if (!shouldTranslateText(text, targetLangId, SiteAnalyzer.getSourceLang(el))) continue;

      const key = hashText(text);
      if (!force && hasGivenUp({ key })) {
        if (el.hasAttribute('data-kct-run')) SiteAnalyzer.rejectTextRun(el);
        continue;
      }
      const typo = probeTypography(el);
      const job = { kind: 'block', el, key, text, placeholders, nestedListEl, typo };

      if (useLazy) {
        const rect = el.getBoundingClientRect();
        const nearViewport = rect.bottom >= -200 && rect.top <= vh + prefetchMargin();
        if (nearViewport) {
          state.elementState.set(el, 'queued');
          immediate.push(job);
        } else {
          state.elementState.set(el, 'observed');
          observedJobs.set(el, job);
          ensureLazyObserver().observe(el);
        }
      } else {
        state.elementState.set(el, 'queued');
        immediate.push(job);
      }
    }

    return immediate;
  }

  // What the reader is looking at first, then what comes next on the way down, then the rest.
  function sortViewportFirst(items) {
    const vh = window.innerHeight || 800;
    const ranked = items.map((item) => {
      const { top, bottom } = item.el.getBoundingClientRect();
      const rank = bottom > 0 && top < vh ? 0 : (top >= vh ? 1 : 2);
      return { item, rank, order: rank === 2 ? -bottom : top };
    });
    ranked.sort((x, y) => x.rank - y.rank || x.order - y.order);
    ranked.forEach(({ item }, i) => { items[i] = item; });
    return items;
  }

  // =========================================================
  // Streaming Micro-Batch RAF Flusher & Port Management
  // =========================================================
  function scheduleCmSync() {
    if (cmSyncScheduled || !document.querySelector('.cm-editor, .monaco-editor')) return;
    cmSyncScheduled = true;
    requestAnimationFrame(() => {
      cmSyncScheduled = false;
      if (pageActive) {
        CodeOverlay.syncCmOverlays(state);
      }
    });
  }

  function buildRenderJob(item, zh, epoch) {
    return {
      kind: item.kind || 'block',
      cmEditor: item.cmEditor,
      monacoEditor: item.monacoEditor,
      monacoBlock: item.monacoBlock,
      el: item.el,
      text: item.text,
      zh,
      placeholders: item.placeholders,
      nestedListEl: item.nestedListEl,
      commentInfo: item.commentInfo,
      typo: item.typo,
      epoch
    };
  }

  async function renderJobs(jobs) {
    await Renderer.renderJobsWithRAF(jobs, state.settings, CodeOverlay, state);
    // The editor may have scrolled or changed since extraction: realign overlays with its current lines.
    if (jobs.some((job) => job.monacoEditor)) scheduleCmSync();
    updateWidgetUI();
  }

  function scheduleStreamRenderFlush() {
    if (streamFlushScheduled) return;
    streamFlushScheduled = true;

    let resolveFlush;
    const flushGate = new Promise((r) => {
      resolveFlush = r;
    });
    pendingFlushPromise = flushGate;

    let fired = false;
    const runFlush = () => {
      if (fired) return;
      fired = true;
      streamFlushScheduled = false;
      if (streamRenderBuffer.length === 0) {
        resolveFlush();
        return;
      }

      const jobs = streamRenderBuffer.splice(0, streamRenderBuffer.length);
      renderChain = renderChain
        .then(() => renderJobs(jobs))
        .catch(() => {})
        .finally(resolveFlush);
    };

    const fallbackTimer = setTimeout(runFlush, 300);
    requestAnimationFrame(() => {
      clearTimeout(fallbackTimer);
      runFlush();
    });
  }

  async function waitForAllRenders() {
    await pendingFlushPromise;
    await renderChain;
  }

  function cancelRemoteStream(requestId) {
    if (!streamPort || !requestId) return;
    try {
      streamPort.postMessage({ type: 'CANCEL_STREAM', requestId });
    } catch (_) {}
  }

  function handleStreamMessage(msg) {
    if (!msg || typeof msg !== 'object' || !msg.requestId) return;
    const req = activeStreamRequests.get(msg.requestId);
    if (!req) return;

    if (req.timer) {
      clearTimeout(req.timer);
      req.timer = setTimeout(() => {
        activeStreamRequests.delete(msg.requestId);
        cancelRemoteStream(msg.requestId);
        req.reject({ error: '串流回應逾時', portFallback: true });
      }, 60000);
    }

    if (msg.type === 'HEARTBEAT') {
      if (msg.stage === 'backoff' && (msg.status === 429 || msg.status === 503 || msg.status === 529)) {
        slowedUntil = Date.now() + 90000; // same period as the service worker
        if (msg.status === 429) {
          rememberRateLimit(state.settings?.baseUrl);
          resumesAt = Date.now() + Number(msg.waitMs || 0);
          showLimitCountdown();
        }
      }
      return;
    }

    if (msg.type === 'ITEM') {
      if (req.epoch !== state.translationEpoch) return;
      const matchedItems = req.itemsByKey.get(msg.key);
      if (matchedItems && msg.zh) {
        req.receivedKeys.add(msg.key);
        for (const item of matchedItems) {
          streamRenderBuffer.push(buildRenderJob(item, msg.zh, req.epoch));
        }
        scheduleStreamRenderFlush();
      }
      return;
    }

    if (msg.type === 'DONE') {
      if (req.timer) clearTimeout(req.timer);
      activeStreamRequests.delete(msg.requestId);
      req.resolve({
        ok: true,
        translatedCount: msg.translatedCount || 0,
        fallbackUsed: msg.fallbackUsed || null
      });
      return;
    }

    if (msg.type === 'ERROR') {
      // A daily quota never reaches the back-off above, and is saved by larger requests as well
      if (/^(?:QUOTA_EXCEEDED|RATE_LIMITED)$/.test(msg.errorCode || '')) rememberRateLimit(state.settings?.baseUrl);
      if (req.timer) clearTimeout(req.timer);
      activeStreamRequests.delete(msg.requestId);
      req.reject({
        error: msg.error || '翻譯失敗',
        errorCode: msg.errorCode || ''
      });
    }
  }

  function ensureStreamPort() {
    if (streamPort) return streamPort;
    const port = chrome.runtime.connect({ name: 'kct-stream' });
    port.onMessage.addListener(handleStreamMessage);
    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      if (streamPort === port) {
        streamPort = null;
      }
      for (const [reqId, req] of activeStreamRequests.entries()) {
        if (req.timer) clearTimeout(req.timer);
        activeStreamRequests.delete(reqId);
        req.reject({
          portFallback: true,
          error: '串流連線中斷'
        });
      }
    });
    streamPort = port;
    return port;
  }

  function sendBatchOverStreamPort(itemsByKey, uniqueItems, pageContext, batchEpoch, receivedKeys) {
    return new Promise((resolve, reject) => {
      let port;
      try {
        port = ensureStreamPort();
      } catch (err) {
        reject({ portFallback: true, error: err?.message || '無法建立串流連線' });
        return;
      }

      const requestId = `kct_${Date.now()}_${++streamReqSeq}`;
      const req = {
        epoch: batchEpoch,
        itemsByKey,
        receivedKeys: receivedKeys || new Set(),
        resolve,
        reject,
        timer: setTimeout(() => {
          activeStreamRequests.delete(requestId);
          cancelRemoteStream(requestId);
          reject({ portFallback: true, error: '串流連線逾時' });
        }, 60000)
      };
      activeStreamRequests.set(requestId, req);

      try {
        port.postMessage({
          type: 'TRANSLATE_STREAM',
          requestId,
          items: uniqueItems,
          pageContext
        });
      } catch (err) {
        if (req.timer) clearTimeout(req.timer);
        activeStreamRequests.delete(requestId);
        streamPort = null;
        reject({ portFallback: true, error: err?.message || '傳送串流訊息失敗' });
      }
    });
  }

  function hasGivenUp(item) {
    return (failureCounts.get(item.key) || 0) >= MAX_AUTO_FAILURES;
  }

  function releaseItem(item) {
    if (item.monacoBlock) {
      state.monacoQueuedKeys?.get(item.monacoEditor)?.delete(item.monacoBlock.blockKey);
    }
    if (item.kind === 'comment') state.commentState.delete(item.el);
    else state.elementState.delete(item.el);
    if (item.el.hasAttribute?.('data-kct-run')) SiteAnalyzer.unwrapTextRun(item.el);
  }

  function releaseUnreceivedItems(batch, receivedKeys, { countFailure = false } = {}) {
    let missingCount = 0;
    const missingKeys = new Set();
    for (const item of batch) {
      if (receivedKeys && receivedKeys.has(item.key)) continue;
      releaseItem(item);
      missingKeys.add(item.key);
      missingCount += 1;
    }
    if (countFailure) {
      for (const key of missingKeys) failureCounts.set(key, (failureCounts.get(key) || 0) + 1);
    }
    if (missingCount > 0) {
      state.totalDetected = Math.max(state.totalTranslated, state.totalDetected - missingCount);
    }
  }

  function releasePendingItems() {
    if (!Array.isArray(state.pendingItems) || state.pendingItems.length === 0) return;
    const leftover = state.pendingItems.splice(0, state.pendingItems.length);
    releaseUnreceivedItems(leftover, null);
  }

  // The request was cancelled but the page stayed the same (page hidden, provider changed): put the
  // blocks that never got rendered back into the pool, otherwise they would stay 'queued' forever.
  async function recoverCancelledBatch(batch, batchEpoch) {
    if (batchEpoch !== state.translationEpoch) return;
    await waitForAllRenders();
    if (batchEpoch !== state.translationEpoch) return;
    releaseUnreceivedItems(batch.filter((item) => (
      item.monacoBlock ||
      (item.kind === 'comment' ? state.commentState : state.elementState).get(item.el) === 'queued'
    )), null);
    if (pageActive) scheduleScan();
  }

  function isCircuitBreakingError(errorCode, msg) {
    const code = String(errorCode || '').trim();
    if ([
      'NO_API_KEY',
      'NO_MODEL',
      'INVALID_API_KEY_CHARS',
      'QUOTA_EXCEEDED',
      'RATE_LIMITED',
      'RATE_LIMIT',
      'OVERLOADED',
      'AUTH_ERROR',
      'LOCAL_FORBIDDEN',
      'HTTP_400',
      'HTTP_401',
      'HTTP_402',
      'HTTP_403',
      'HTTP_404',
      'HTTP_429',
      'HTTP_503',
      'HTTP_529'
    ].includes(code)) {
      return true;
    }
    const txt = String(msg || '');
    return /\bHTTP\s+(?:400|401|402|403|404|429|503|529)\b|high demand|quota|API Key/i.test(txt);
  }

  async function translateBatchViaFallback(batch, uniqueItems, pageContext, batchEpoch) {
    const response = await chrome.runtime.sendMessage({
      type: 'TRANSLATE_BATCH',
      items: uniqueItems,
      pageContext
    });

    if (batchEpoch !== state.translationEpoch) return { ok: false, cancelled: true };

    if (!response?.ok) {
      state.lastErrorMsg = response?.error || '翻譯失敗';
      releaseUnreceivedItems(batch, null, { countFailure: true });
      if (isCircuitBreakingError(response?.errorCode, response?.error)) {
        state.haltedByError = true;
        releasePendingItems();
        resetLazyObserver();
      }
      return { ok: false, errorCode: response?.errorCode || '', error: state.lastErrorMsg };
    }

    if (response.fallbackUsed?.label) {
      state.fallbackNotice = `已改用備援 ${response.fallbackUsed.label}`;
    }

    const results = response.results || {};
    const jobs = [];
    const matchedKeys = new Set();
    for (const item of batch) {
      const hit = results[item.key];
      if (hit?.zh) {
        matchedKeys.add(item.key);
        jobs.push(buildRenderJob(item, hit.zh, batchEpoch));
      }
    }
    releaseUnreceivedItems(batch, matchedKeys, { countFailure: true });

    if (jobs.length > 0 && batchEpoch === state.translationEpoch) {
      renderChain = renderChain
        .then(() => renderJobs(jobs))
        .catch(() => {});
      await renderChain;
    }
    return { ok: true };
  }

  function takeNextBatch() {
    // Drop what the page removed while it was waiting.
    const waiting = state.pendingItems.filter((item) => {
      if (item.el?.isConnected) return true;
      if (item.monacoBlock) releaseItem(item); // editors recycle line nodes; the comment is still there
      state.totalDetected = Math.max(state.totalTranslated, state.totalDetected - 1);
      return false;
    });
    state.pendingItems.splice(0, state.pendingItems.length, ...waiting);
    sortViewportFirst(state.pendingItems); // the reader may have scrolled since they were queued
    const count = planBatchCount(state.pendingItems, {
      baseUrl: state.settings?.baseUrl,
      freeSlots: maxParallel() - activeRequests,
      maxCount: Number(state.settings?.batchSize || 20),
      maxChars: Number(state.settings?.maxBatchChars || 5500),
      slowed: Date.now() < slowedUntil
    });
    const batch = state.pendingItems.splice(0, count);
    if (batch.length > 0) noteRequest(state.settings?.baseUrl);
    // The same words elsewhere on the page share this answer instead of being paid for again.
    const keys = new Set(batch.map((item) => item.key));
    for (let i = state.pendingItems.length - 1; i >= 0; i--) {
      if (keys.has(state.pendingItems[i].key)) batch.push(...state.pendingItems.splice(i, 1));
    }
    return batch;
  }

  function maxParallel() {
    return Date.now() < slowedUntil ? 1 : getMaxParallelRequests(state.settings?.baseUrl);
  }

  const queueWorkers = new Set();

  async function processQueue() {
    if (state.haltedByError) return;
    if (isProcessingQueue) {
      addQueueWorkers(); // text that just scrolled into view must not wait for a running batch
      return;
    }
    isProcessingQueue = true;
    state.lastErrorMsg = '';
    state.fallbackNotice = '';
    updateWidgetUI();

    try {
      addQueueWorkers();
      while (queueWorkers.size > 0) await Promise.all(queueWorkers);
      await waitForAllRenders();
    } finally {
      isProcessingQueue = false;
      updateWidgetUI();
      // If IntersectionObserver enqueued new items while winding down, continue seamlessly
      if (pageActive && !state.haltedByError && state.pendingItems.length > 0 && !state.lastErrorMsg) {
        processQueue();
      }
    }
  }

  // One worker per request in flight. A new worker takes its batch at once, so the loop sees the queue shrink.
  function addQueueWorkers() {
    while (state.pendingItems.length > 0 && queueWorkers.size < maxParallel() && pageActive && !state.haltedByError) {
      const worker = runQueueWorker().catch(() => {}).finally(() => queueWorkers.delete(worker));
      queueWorkers.add(worker);
    }
  }

  async function runQueueWorker() {
    while (state.pendingItems.length > 0 && pageActive && !state.haltedByError) {
      if (queueWorkers.size > maxParallel()) break; // the provider started limiting requests
      const batch = takeNextBatch();
      if (batch.length === 0) break;

      const uniqueMap = new Map();
      const itemsByKey = new Map();
      for (const item of batch) {
        if (!uniqueMap.has(item.key)) {
          uniqueMap.set(item.key, {
            key: item.key,
            text: item.text,
            kind: item.kind || 'block'
          });
          itemsByKey.set(item.key, []);
        }
        itemsByKey.get(item.key).push(item);
      }

      const uniqueItems = Array.from(uniqueMap.values());
      const pageContext = getPageContext();
      const batchEpoch = state.translationEpoch;
      const useStream = state.settings?.streamTranslation !== false;

      activeRequests += 1;
      updateWidgetUI();

      try {
        if (useStream) {
          const receivedKeys = new Set();
          let needFallback = false;
          let streamErrObj = null;

          try {
            const res = await sendBatchOverStreamPort(
              itemsByKey,
              uniqueItems,
              pageContext,
              batchEpoch,
              receivedKeys
            );
            if (res?.cancelled || batchEpoch !== state.translationEpoch) {
              await recoverCancelledBatch(batch, batchEpoch);
              continue;
            }
            if (res?.fallbackUsed?.label) {
              state.fallbackNotice = `已改用備援 ${res.fallbackUsed.label}`;
            }
            // Wait for any buffered rAF renders to complete before counting missing keys
            await waitForAllRenders();
            releaseUnreceivedItems(batch, receivedKeys, { countFailure: true });
          } catch (errObj) {
            streamErrObj = errObj;
            if (batchEpoch !== state.translationEpoch) continue;
            await waitForAllRenders();
            if (errObj?.portFallback) {
              needFallback = true;
            } else {
              state.lastErrorMsg = errObj?.error || '翻譯失敗';
              releaseUnreceivedItems(batch, receivedKeys, { countFailure: true });
              if (isCircuitBreakingError(errObj?.errorCode, errObj?.error)) {
                state.haltedByError = true;
                releasePendingItems();
                resetLazyObserver();
                break;
              }
            }
          }

          if (needFallback && batchEpoch === state.translationEpoch && !state.haltedByError) {
            const remainingBatch = batch.filter((it) => !receivedKeys.has(it.key));
            const remainingUnique = uniqueItems.filter((it) => !receivedKeys.has(it.key));
            if (remainingUnique.length > 0) {
              try {
                await translateBatchViaFallback(remainingBatch, remainingUnique, pageContext, batchEpoch);
              } catch (fbErr) {
                if (batchEpoch !== state.translationEpoch) continue;
                state.lastErrorMsg = fbErr?.message || streamErrObj?.error || '通訊失敗';
                releaseUnreceivedItems(remainingBatch, null, { countFailure: true });
                if (isCircuitBreakingError(fbErr?.errorCode, state.lastErrorMsg)) {
                  state.haltedByError = true;
                  releasePendingItems();
                  resetLazyObserver();
                  break;
                }
              }
            }
          }
        } else {
          await translateBatchViaFallback(batch, uniqueItems, pageContext, batchEpoch);
        }
      } catch (err) {
        if (batchEpoch !== state.translationEpoch) continue;
        state.lastErrorMsg = err?.message || '通訊失敗';
        releaseUnreceivedItems(batch, null, { countFailure: true });
        if (isCircuitBreakingError(err?.errorCode, state.lastErrorMsg)) {
          state.haltedByError = true;
          releasePendingItems();
          resetLazyObserver();
          break;
        }
      } finally {
        activeRequests -= 1;
        updateWidgetUI();
      }
    }
  }

  function scanAndTranslate(force = false) {
    if (!state.settings || !pageActive) return;
    if (state.haltedByError && !force) return;
    // A hidden tab whose settings changed is re-translated as a whole once it becomes visible.
    if (pendingVisibilitySync && !force) return;
    const scanStart = Date.now();
    createFloatingWidget(); // only acts when the page threw the previous one away
    CodeOverlay.injectOutputTranslateButtons(state.settings, getPageContext());
    if (!state.settings.enabled && !force) return;
    lastAppliedSettings = snapshotRenderSettings(state.settings);

    const newBlocks = collectCandidateBlocks(force);
    const newComments = CodeOverlay.collectCodeComments(force, state.settings, state).filter((item) => {
      if (force || !hasGivenUp(item)) return true;
      releaseItem(item);
      return false;
    });
    lastScanMs = Date.now() - scanStart;
    const newItems = [...newBlocks, ...newComments];

    if (newItems.length > 0 || state.pendingItems.length > 0) {
      if (newItems.length > 0) {
        state.totalDetected += newItems.length;
        state.pendingItems.push(...newItems);
      }
      sortViewportFirst(state.pendingItems);
      updateWidgetUI();
      processQueue();
    } else {
      updateWidgetUI();
    }
  }

  // Client-side navigation: drop everything that belongs to the previous page. Rendered blocks that
  // survive the navigation stay translated (they carry data-kct-has-trans).
  function syncPageKey() {
    const curKey = location.origin + location.pathname;
    if (curKey === lastPageKey) return;
    lastPageKey = curKey;
    pageInfo = classifyPage();
    cancelAllActiveStreams();
    resetLazyObserver();
    state.translationEpoch += 1;
    state.elementState = new WeakMap();
    state.commentState = new WeakMap();
    state.monacoQueuedKeys = new WeakMap();
    state.totalDetected = 0;
    state.totalTranslated = 0;
    state.pendingItems.length = 0;
    state.lastErrorMsg = '';
    state.fallbackNotice = '';
    state.haltedByError = false;
    resetRetryLimits();
    if (isTopFrame()) subframeStats.clear();
  }

  function resetRetryLimits() {
    failureCounts.clear();
    SiteAnalyzer.resetRejectedRuns();
    sourceChanges.reset();
  }

  function scheduleScan(delay = 300) {
    const now = Date.now();
    if (scanTimer) clearTimeout(scanTimer);
    else firstScheduledAt = now;
    // Debounce, but never starve: a ticker that mutates the DOM non-stop must not postpone the scan forever.
    const maxWait = Math.max(1000, lastScanMs * 10);
    const wait = Math.min(delay, Math.max(0, firstScheduledAt + maxWait - now));
    scanTimer = setTimeout(() => {
      scanTimer = null;
      syncPageKey();
      if (!pageActive || state.haltedByError) return;
      scanAndTranslate(false);
    }, wait);
  }

  function resetAndClearPage(deactivate = false) {
    state.haltedByError = false;
    resetRetryLimits();
    clearHydrationTimers();
    cancelAllActiveStreams();
    resetLazyObserver();
    Renderer.clearAllInjectedTranslations(state, CodeOverlay);
    if (isTopFrame()) {
      subframeStats.clear();
    }
    if (deactivate) {
      pageActive = false;
      removeFloatingWidget();
    } else {
      updateWidgetUI();
    }
  }

  // =========================================================
  // Aggregated Cross-Frame Status
  // =========================================================
  function getAggregatedStats() {
    let detected = state.totalDetected;
    let translated = state.totalTranslated;
    let isBusy = isProcessingQueue || activeRequests > 0;
    let err = state.lastErrorMsg;
    let fallbackNotice = state.fallbackNotice;

    for (const s of subframeStats.values()) {
      detected += Number(s.totalDetected || 0);
      translated += Number(s.totalTranslated || 0);
      if (s.isBusy) isBusy = true;
      if (!err && s.lastErrorMsg) err = s.lastErrorMsg;
      if (!fallbackNotice && s.fallbackNotice) fallbackNotice = s.fallbackNotice;
    }

    return {
      totalDetected: detected,
      totalTranslated: translated,
      isBusy,
      lastErrorMsg: err,
      fallbackNotice
    };
  }

  async function reportStatusToTop() {
    if (isTopFrame()) return;
    try {
      await chrome.runtime.sendMessage({
        type: 'FRAME_STATUS',
        stats: {
          totalDetected: state.totalDetected,
          totalTranslated: state.totalTranslated,
          isBusy: isProcessingQueue || activeRequests > 0,
          lastErrorMsg: state.lastErrorMsg,
          fallbackNotice: state.fallbackNotice
        }
      });
    } catch (_) {}
  }

  // =========================================================
  // Shadow DOM Floating Control Pill (Top Frame Only)
  // =========================================================
  const WIDGET_SHADOW_CSS = `
    :host {
      all: initial;
      color-scheme: light;
      position: fixed;
      right: max(12px, env(safe-area-inset-right, 12px));
      bottom: max(14px, env(safe-area-inset-bottom, 14px));
      z-index: 2147483000;
      pointer-events: none;
      --kct-accent: #1f3fae;
      --kct-accent-soft: #e0e8f8;
      --kct-on-accent: #ffffff;
      --kct-error: #a92f2b;
      --kct-border: rgba(18, 26, 51, 0.2);
      --kct-text: #121a33;
      --kct-muted: #46526f;
      --kct-bg: #ffffff;
      --kct-shadow: 0 8px 24px rgba(18, 26, 51, 0.18), 0 1px 3px rgba(18, 26, 51, 0.1);
      --kct-font: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang TC", "Noto Sans TC", "Microsoft JhengHei", sans-serif;
    }

    :host(.kct-dark) {
      color-scheme: dark;
      --kct-accent: #adc1ff;
      --kct-accent-soft: #2b3b74;
      --kct-on-accent: #101b45;
      --kct-error: #ffb0a8;
      --kct-border: rgba(200, 214, 250, 0.26);
      --kct-text: #ecf0fa;
      --kct-muted: #bcc7e2;
      --kct-bg: #18244f;
      --kct-shadow: 0 10px 28px rgba(4, 8, 28, 0.55);
    }

    button {
      all: unset;
      box-sizing: border-box;
      cursor: pointer;
      font-family: var(--kct-font);
    }

    button:focus-visible,
    select:focus-visible {
      outline: 2px solid var(--kct-accent);
      outline-offset: 1px;
    }

    .kct-pill {
      pointer-events: auto;
      display: inline-flex;
      align-items: center;
      gap: 4px;
      box-sizing: border-box;
      height: 42px;
      padding: 0 5px;
      border: 1px solid var(--kct-border);
      border-radius: 10px;
      background: var(--kct-bg);
      box-shadow: var(--kct-shadow);
      color: var(--kct-text);
      font-family: var(--kct-font);
      font-size: 13px;
      line-height: 1.2;
      user-select: none;
    }

    .kct-brand {
      display: inline-flex;
      align-items: center;
      gap: 7px;
      height: 32px;
      padding: 0 8px;
      border-radius: 6px;
      font-weight: 600;
      touch-action: none;
    }

    .kct-dot {
      flex: none;
      width: 7px;
      height: 7px;
      border-radius: 50%;
      background: var(--kct-accent);
    }

    .kct-dot.kct-busy {
      animation: kct-pulse 1.2s infinite ease-in-out;
    }

    .kct-dot.kct-err {
      background: var(--kct-error);
    }

    @keyframes kct-pulse {
      50% { opacity: 0.25; }
    }

    .kct-status {
      max-width: 150px;
      padding-right: 6px;
      overflow: hidden;
      color: var(--kct-muted);
      font-variant-numeric: tabular-nums;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .kct-controls {
      display: inline-flex;
      align-items: center;
      gap: 2px;
    }

    .kct-pill.kct-collapsed .kct-controls,
    .kct-pill.kct-collapsed .kct-status,
    .kct-pill.kct-collapsed .kct-brand-full,
    .kct-brand-compact {
      display: none;
    }

    .kct-pill.kct-collapsed .kct-brand-compact {
      display: inline;
    }

    .kct-seg {
      display: inline-flex;
      height: 30px;
      margin-right: 4px;
      overflow: hidden;
      border: 1px solid var(--kct-border);
      border-radius: 6px;
    }

    .kct-seg button {
      display: inline-flex;
      align-items: center;
      padding: 0 10px;
      color: var(--kct-muted);
    }

    .kct-seg button + button {
      border-left: 1px solid var(--kct-border);
    }

    .kct-seg button.kct-active {
      background: var(--kct-accent-soft);
      color: var(--kct-accent);
      font-weight: 600;
    }

    .kct-seg button:focus-visible {
      outline-offset: -3px;
    }

    .kct-lang-select {
      appearance: none;
      -webkit-appearance: none;
      height: 30px;
      max-width: 92px;
      padding: 0 8px;
      border: 1px solid var(--kct-border);
      border-radius: 6px;
      background: var(--kct-bg);
      color: var(--kct-text);
      font: inherit;
      cursor: pointer;
    }

    .kct-lang-select option {
      background: var(--kct-bg);
      color: var(--kct-text);
    }

    .kct-icon-btn {
      display: inline-grid;
      flex: none;
      place-items: center;
      width: 32px;
      height: 32px;
      border-radius: 6px;
      color: var(--kct-muted);
    }

    .kct-icon-btn svg {
      display: block;
      width: 18px;
      height: 18px;
      fill: none;
      stroke: currentColor;
      stroke-width: 1.6;
      stroke-linecap: round;
      stroke-linejoin: round;
    }

    .kct-brand:hover,
    .kct-icon-btn:hover {
      background: var(--kct-accent-soft);
      color: var(--kct-accent);
    }

    .kct-star-btn.kct-starred {
      color: var(--kct-accent);
    }

    .kct-star-btn.kct-starred svg {
      fill: currentColor;
    }

    @media (max-width: 640px) {
      .kct-pill {
        max-width: calc(100vw - 24px);
        height: 48px;
        overflow-x: auto;
        scrollbar-width: none;
      }

      .kct-pill::-webkit-scrollbar {
        display: none;
      }

      .kct-pill > *,
      .kct-controls > * {
        flex-shrink: 0;
      }

      .kct-seg,
      .kct-lang-select,
      .kct-icon-btn,
      .kct-brand {
        height: 40px;
      }
    }

    @media (prefers-reduced-motion: reduce) {
      .kct-dot { animation: none !important; }
    }
  `;

  function removeFloatingWidget() {
    if (widgetHostEl) {
      widgetHostEl.remove();
      widgetHostEl = null;
      widgetShadow = null;
    }
  }

  const WIDGET_ICONS = {
    star: ['M10 2.8l2.2 4.6 5 .7-3.6 3.5.9 5L10 14.2l-4.5 2.4.9-5L2.8 8.1l5-.7z'],
    rescan: ['M16 10a6 6 0 1 1-1.8-4.3', 'M16.2 2.8v3.4h-3.4'],
    settings: ['M3 6h7M14 6h3M3 14h3M10 14h7', 'M14 6a2 2 0 1 1-4 0 2 2 0 0 1 4 0', 'M10 14a2 2 0 1 1-4 0 2 2 0 0 1 4 0'],
    close: ['M5 5l10 10M15 5L5 15']
  };

  function setWidgetIcon(btn, name, label) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('viewBox', '0 0 20 20');
    svg.setAttribute('aria-hidden', 'true');
    for (const d of WIDGET_ICONS[name]) {
      const path = document.createElementNS(ns, 'path');
      path.setAttribute('d', d);
      svg.appendChild(path);
    }
    btn.replaceChildren(svg);
    btn.setAttribute('aria-label', label);
  }

  function createFloatingWidget() {
    if (!isTopFrame() || widgetHostEl?.isConnected) return;
    widgetHostEl = null;
    widgetShadow = null;
    if (state.settings && state.settings.showFloatingBall === false) return;
    if (!document.body) return;

    const host = document.createElement('div');
    host.id = 'kct-widget-host';
    host.setAttribute('data-kct-ui', 'widget');
    host.setAttribute('translate', 'no');
    if (isDarkPageHint()) {
      host.classList.add('kct-dark');
    }

    const shadow = host.attachShadow({ mode: 'open' });
    const styleEl = document.createElement('style');
    styleEl.textContent = WIDGET_SHADOW_CSS;

    const pill = document.createElement('div');
    pill.className = widgetCollapsed ? 'kct-pill kct-collapsed' : 'kct-pill';

    // Brand / collapse toggle
    const brand = document.createElement('button');
    brand.type = 'button';
    brand.className = 'kct-brand';
    brand.title = '展開或收起控制列';

    const dot = document.createElement('span');
    dot.className = 'kct-dot';
    const brandFull = document.createElement('span');
    brandFull.className = 'kct-brand-full';
    brandFull.textContent = 'NativeRead';
    const brandCompact = document.createElement('span');
    brandCompact.className = 'kct-brand-compact';
    brandCompact.textContent = 'NR';
    brand.append(dot, brandFull, brandCompact);

    let dragStartY = 0;
    let dragStartBottom = 18;
    let dragMoved = false;

    brand.addEventListener('touchstart', (e) => {
      if (!e.touches || e.touches.length !== 1) return;
      dragStartY = e.touches[0].clientY;
      const rect = host.getBoundingClientRect();
      dragStartBottom = Math.max(14, window.innerHeight - rect.bottom);
      dragMoved = false;
    }, { passive: true });

    brand.addEventListener('touchmove', (e) => {
      if (!e.touches || e.touches.length !== 1) return;
      const dy = dragStartY - e.touches[0].clientY;
      if (!dragMoved && Math.abs(dy) < 6) return;
      dragMoved = true;
      if (e.cancelable) e.preventDefault();
      const nextBottom = Math.max(14, Math.min(window.innerHeight - 60, Math.round(dragStartBottom + dy)));
      host.style.bottom = `${nextBottom}px`;
    }, { passive: false });

    brand.addEventListener('touchend', () => {
      if (dragMoved) {
        setTimeout(() => { dragMoved = false; }, 60);
      }
    }, { passive: true });

    brand.addEventListener('click', () => {
      if (dragMoved) return;
      widgetCollapsed = !widgetCollapsed;
      pill.classList.toggle('kct-collapsed', widgetCollapsed);
    });

    const status = document.createElement('span');
    status.className = 'kct-status';
    status.textContent = '就緒';

    const controls = document.createElement('div');
    controls.className = 'kct-controls';

    // Mode segmented control
    const seg = document.createElement('div');
    seg.className = 'kct-seg';
    const modes = [
      { id: 'replace', label: '譯文', title: '只顯示譯文' },
      { id: 'original', label: '原文', title: '只顯示原文' },
      { id: 'bilingual', label: '雙語', title: '原文與譯文對照' }
    ];
    for (const m of modes) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.mode = m.id;
      btn.textContent = m.label;
      btn.title = m.title;
      btn.addEventListener('click', async () => {
        state.settings = await saveSettings({ displayMode: m.id });
        Renderer.applyDisplayModeClass(state.settings);
        updateWidgetUI();
      });
      seg.appendChild(btn);
    }

    // Target language selector
    const langSelect = document.createElement('select');
    langSelect.className = 'kct-lang-select';
    langSelect.title = '翻譯成';
    langSelect.setAttribute('aria-label', '翻譯成');
    for (const lang of Object.values(TARGET_LANGUAGES)) {
      const opt = document.createElement('option');
      opt.value = lang.id;
      opt.textContent = lang.shortLabel;
      langSelect.appendChild(opt);
    }
    langSelect.value = state.settings?.targetLang || 'zh-TW';
    langSelect.addEventListener('change', async (e) => {
      const val = e.target.value;
      if (val === 'custom' && !state.settings?.customTargetLang) {
        await chrome.runtime.sendMessage({ type: 'OPEN_OPTIONS' });
        langSelect.value = state.settings?.targetLang || 'zh-TW';
        return;
      }
      // Do NOT overwrite state.settings before storage.onChanged fires so prev.targetLang diff triggers re-translation
      await saveSettings({ targetLang: val });
    });

    // Per-site auto-translate whitelist star button
    const starBtn = document.createElement('button');
    starBtn.type = 'button';
    starBtn.className = 'kct-icon-btn kct-star-btn';
    setWidgetIcon(starBtn, 'star', '自動翻譯這個網站');
    starBtn.addEventListener('click', async () => {
      if (typeof toggleHostWhitelist !== 'function') return;
      try {
        const res = await toggleHostWhitelist(location.hostname);
        if (res?.settings) {
          state.settings = res.settings;
        }
        updateWidgetUI();
      } catch (_) {}
    });

    // Re-scan button
    const rescanBtn = document.createElement('button');
    rescanBtn.type = 'button';
    rescanBtn.className = 'kct-icon-btn';
    setWidgetIcon(rescanBtn, 'rescan', '重新掃描並翻譯');
    rescanBtn.title = '重新掃描並翻譯';
    rescanBtn.addEventListener('click', async () => {
      try {
        await chrome.runtime.sendMessage({
          type: 'BROADCAST_TO_TAB',
          payload: { type: 'KCT_COMMAND', action: 'TRANSLATE_NOW' }
        });
      } catch (_) {
        scanAndTranslate(true);
      }
    });

    // Options button
    const optBtn = document.createElement('button');
    optBtn.type = 'button';
    optBtn.className = 'kct-icon-btn';
    setWidgetIcon(optBtn, 'settings', '設定');
    optBtn.title = '設定';
    optBtn.addEventListener('click', async () => {
      try {
        await chrome.runtime.sendMessage({ type: 'OPEN_OPTIONS' });
      } catch (_) {}
    });

    // Close & revert button
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'kct-icon-btn kct-close-btn';
    setWidgetIcon(closeBtn, 'close', '還原原文並關閉');
    closeBtn.title = '還原原文並關閉';
    closeBtn.addEventListener('click', async () => {
      try {
        await chrome.runtime.sendMessage({
          type: 'BROADCAST_TO_TAB',
          payload: { type: 'KCT_COMMAND', action: 'CLEAR_PAGE' }
        });
      } catch (_) {}
      resetAndClearPage(true);
    });

    controls.append(seg, langSelect, starBtn, rescanBtn, optBtn, closeBtn);
    pill.append(brand, status, controls);
    shadow.append(styleEl, pill);
    document.body.appendChild(host);

    widgetHostEl = host;
    widgetShadow = shadow;
    updateWidgetUI();
  }

  function showLimitCountdown() {
    updateWidgetUI();
    if (Date.now() < resumesAt) setTimeout(showLimitCountdown, 1000);
  }

  function updateWidgetUI() {
    if (!isTopFrame()) {
      reportStatusToTop();
      return;
    }
    if (!widgetShadow) return;

    const dot = widgetShadow.querySelector('.kct-dot');
    const status = widgetShadow.querySelector('.kct-status');
    const modeBtns = widgetShadow.querySelectorAll('.kct-seg button');
    const langSel = widgetShadow.querySelector('.kct-lang-select');
    const starBtn = widgetShadow.querySelector('.kct-star-btn');
    const agg = getAggregatedStats();

    if (widgetHostEl) {
      widgetHostEl.classList.toggle('kct-dark', isDarkPageHint());
    }

    dot.classList.remove('kct-busy', 'kct-err');
    const hasKey =
      Boolean(state.settings?.apiKey?.trim()) ||
      /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0)/i.test(state.settings?.baseUrl || '');

    if (agg.lastErrorMsg) {
      dot.classList.add('kct-err');
      const fmt = typeof formatApiError === 'function' ? formatApiError(agg.lastErrorMsg) : null;
      status.textContent = fmt ? fmt.shortMsg : agg.lastErrorMsg;
      status.title = fmt ? fmt.detailMsg : agg.lastErrorMsg;
    } else if (agg.isBusy) {
      dot.classList.add('kct-busy');
      const waitSec = Math.ceil((resumesAt - Date.now()) / 1000);
      status.textContent = waitSec > 1
        ? `已達請求上限，${waitSec} 秒後繼續`
        : `翻譯中 ${agg.totalTranslated}/${agg.totalDetected}`;
      status.title = status.textContent;
    } else if (!hasKey) {
      dot.classList.add('kct-err');
      status.textContent = '未設定 API Key';
      status.title = '請到設定填寫 API Key';
    } else if (!state.settings?.enabled) {
      status.textContent = agg.totalTranslated > 0 ? `已譯 ${agg.totalTranslated} 項（已暫停）` : '已暫停';
      status.title = '翻譯已暫停，按「重新掃描並翻譯」即可繼續';
    } else if (agg.totalTranslated > 0) {
      const suffix = agg.fallbackNotice ? `（${agg.fallbackNotice}）` : '';
      status.textContent = `已譯 ${agg.totalTranslated} 項${suffix}`;
      status.title = status.textContent;
    } else {
      status.textContent = '就緒';
      status.title = status.textContent;
    }

    const curMode = state.settings?.displayMode || 'replace';
    for (const btn of modeBtns) {
      const active = btn.dataset.mode === curMode;
      btn.classList.toggle('kct-active', active);
      btn.setAttribute('aria-pressed', String(active));
    }

    if (langSel && state.settings?.targetLang) {
      langSel.value = state.settings.targetLang;
    }

    if (starBtn) {
      const whitelisted = typeof isHostWhitelisted === 'function'
        ? isHostWhitelisted(location.hostname, state.settings)
        : false;
      starBtn.classList.toggle('kct-starred', whitelisted);
      starBtn.title = whitelisted
        ? `停止自動翻譯 ${location.hostname}`
        : `自動翻譯 ${location.hostname}`;
      starBtn.setAttribute('aria-pressed', String(whitelisted));
    }
  }

  // =========================================================
  // Shadow DOM Selection Trigger & Popover
  // =========================================================
  const SELECTION_SHADOW_CSS = `
    :host {
      all: initial;
      color-scheme: light;
      position: fixed;
      inset: 0;
      z-index: 2147483002;
      pointer-events: none;
      --kct-accent: #1f3fae;
      --kct-accent-soft: #e0e8f8;
      --kct-on-accent: #ffffff;
      --kct-error: #a92f2b;
      --kct-border: rgba(18, 26, 51, 0.2);
      --kct-text: #121a33;
      --kct-muted: #46526f;
      --kct-bg: #ffffff;
      --kct-shadow: 0 8px 24px rgba(18, 26, 51, 0.18), 0 1px 3px rgba(18, 26, 51, 0.1);
      --kct-font: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang TC", "Noto Sans TC", "Microsoft JhengHei", sans-serif;
    }

    :host(.kct-dark) {
      color-scheme: dark;
      --kct-accent: #adc1ff;
      --kct-accent-soft: #2b3b74;
      --kct-on-accent: #101b45;
      --kct-error: #ffb0a8;
      --kct-border: rgba(200, 214, 250, 0.26);
      --kct-text: #ecf0fa;
      --kct-muted: #bcc7e2;
      --kct-bg: #18244f;
      --kct-shadow: 0 10px 28px rgba(4, 8, 28, 0.55);
    }

    button {
      all: unset;
      box-sizing: border-box;
      cursor: pointer;
      font-family: var(--kct-font);
    }

    button:focus-visible,
    select:focus-visible {
      outline: 2px solid var(--kct-accent);
      outline-offset: 1px;
    }

    .kct-sel-btn {
      pointer-events: auto;
      position: fixed;
      display: grid;
      place-items: center;
      width: 34px;
      height: 34px;
      border-radius: 8px;
      background: var(--kct-accent);
      box-shadow: var(--kct-shadow);
      color: var(--kct-on-accent);
      font-size: 15px;
      font-weight: 600;
    }

    .kct-sel-popover {
      pointer-events: auto;
      position: fixed;
      box-sizing: border-box;
      width: min(390px, calc(100vw - 24px));
      max-height: 300px;
      padding: 6px 18px 18px;
      overflow-y: auto;
      border: 1px solid var(--kct-border);
      border-radius: 12px;
      background: var(--kct-bg);
      box-shadow: var(--kct-shadow);
      color: var(--kct-text);
      font-family: var(--kct-font);
      font-size: 15px;
      line-height: 1.7;
    }

    .kct-pop-head {
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-right: -10px;
      color: var(--kct-muted);
      font-size: 13px;
    }

    .kct-pop-actions {
      display: flex;
    }

    .kct-pop-actions button {
      min-width: 32px;
      height: 32px;
      padding: 0 8px;
      border-radius: 6px;
      color: var(--kct-accent);
      text-align: center;
    }

    .kct-pop-actions button:hover {
      background: var(--kct-accent-soft);
    }

    .kct-pop-body {
      overflow-wrap: anywhere;
      white-space: pre-wrap;
    }
  `;

  function ensureSelectionHost() {
    if (selHostEl && selHostEl.isConnected && selShadow) {
      selHostEl.classList.toggle('kct-dark', isDarkPageHint());
      return selShadow;
    }
    const host = document.createElement('div');
    host.id = 'kct-selection-host';
    host.setAttribute('data-kct-ui', 'selection');
    host.setAttribute('translate', 'no');
    if (isDarkPageHint()) {
      host.classList.add('kct-dark');
    }

    const shadow = host.attachShadow({ mode: 'open' });
    const styleEl = document.createElement('style');
    styleEl.textContent = SELECTION_SHADOW_CSS;
    shadow.appendChild(styleEl);

    (document.body || document.documentElement).appendChild(host);
    selHostEl = host;
    selShadow = shadow;
    return shadow;
  }

  function removeSelectionUI() {
    if (selBtnEl) {
      selBtnEl.remove();
      selBtnEl = null;
    }
    if (selPopoverEl) {
      selPopoverEl.remove();
      selPopoverEl = null;
    }
    if (selHostEl) {
      selHostEl.remove();
      selHostEl = null;
      selShadow = null;
    }
  }

  function clampPosition(x, y, width, height) {
    const maxX = Math.max(12, window.innerWidth - width - 12);
    const maxY = Math.max(12, window.innerHeight - height - 12);
    return {
      left: Math.min(Math.max(12, x), maxX),
      top: Math.min(Math.max(12, y), maxY)
    };
  }

  function showSelectionPopover(x, y, text) {
    const cleanText = String(text || '').trim();
    if (!cleanText) return;
    removeSelectionUI();

    const shadow = ensureSelectionHost();

    const pop = document.createElement('div');
    pop.className = 'kct-sel-popover';

    const head = document.createElement('div');
    head.className = 'kct-pop-head';
    const title = document.createElement('span');
    title.textContent = '選取翻譯';

    const actions = document.createElement('div');
    actions.className = 'kct-pop-actions';

    const copyBtn = document.createElement('button');
    copyBtn.type = 'button';
    copyBtn.textContent = '複製';
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.textContent = '×';
    closeBtn.setAttribute('aria-label', '關閉');
    closeBtn.addEventListener('click', removeSelectionUI);

    actions.append(copyBtn, closeBtn);
    head.append(title, actions);

    const body = document.createElement('div');
    body.className = 'kct-pop-body';
    body.textContent = '正在翻譯...';

    copyBtn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(body.textContent || '');
        copyBtn.textContent = '已複製';
        setTimeout(() => {
          copyBtn.textContent = '複製';
        }, 1200);
      } catch (_) {}
    });

    pop.append(head, body);
    shadow.appendChild(pop);

    if (window.innerWidth <= 640) {
      pop.style.left = '12px';
      pop.style.right = '12px';
      pop.style.width = 'calc(100vw - 24px)';
      pop.style.top = 'auto';
      pop.style.bottom = 'max(14px, env(safe-area-inset-bottom, 14px))';
    } else {
      const pos = clampPosition(x, y + 10, 390, 220);
      pop.style.left = `${pos.left}px`;
      pop.style.top = `${pos.top}px`;
    }
    selPopoverEl = pop;

    (async () => {
      try {
        const res = await chrome.runtime.sendMessage({
          type: 'TRANSLATE_SINGLE',
          text: cleanText.slice(0, 3000),
          pageContext: getPageContext()
        });
        if (!pop.isConnected) return;
        body.textContent = res?.ok ? res.zh : (res?.error || '翻譯失敗');
      } catch (err) {
        if (!pop.isConnected) return;
        body.textContent = err?.message || '翻譯失敗';
      }
    })();
  }

  function getSelectionAnchorCoords() {
    try {
      const sel = window.getSelection();
      if (sel && sel.rangeCount > 0) {
        const rect = sel.getRangeAt(0).getBoundingClientRect();
        if (rect && (rect.width > 0 || rect.height > 0)) {
          return { x: rect.left, y: rect.bottom };
        }
      }
    } catch (_) {}
    return {
      x: Math.max(24, Math.floor((window.innerWidth - 390) / 2)),
      y: Math.min(120, Math.floor(window.innerHeight * 0.2))
    };
  }

  function setupSelectionListener() {
    const isTouchCapable = () => 'ontouchstart' in window || navigator.maxTouchPoints > 0;
    let touchSelTimer = null;
    let lastTouchInsideUi = false;

    function renderSelectionTriggerButton(anchorX, anchorY) {
      const sel = window.getSelection();
      const text = sel ? sel.toString().trim() : '';
      const targetLangId = state.settings?.targetLang || 'zh-TW';
      if (!text || text.length < 2 || text.length > 2500 || !shouldTranslateText(text, targetLangId)) {
        if (!selPopoverEl) removeSelectionUI();
        return;
      }
      currentSelectionText = text;
      if (selBtnEl) {
        selBtnEl.remove();
        selBtnEl = null;
      }

      const shadow = ensureSelectionHost();
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'kct-sel-btn';
      btn.textContent = '譯';
      const pos = clampPosition(anchorX, anchorY, 48, 30);
      btn.style.left = `${pos.left}px`;
      btn.style.top = `${pos.top}px`;
      btn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        showSelectionPopover(pos.left, pos.top, currentSelectionText);
      });
      shadow.appendChild(btn);
      selBtnEl = btn;
    }

    function computeTouchSelectionButtonCoords() {
      try {
        const sel = window.getSelection();
        if (sel && sel.rangeCount > 0) {
          const rect = sel.getRangeAt(0).getBoundingClientRect();
          if (rect && (rect.width > 0 || rect.height > 0)) {
            const centerX = Math.round(rect.left + rect.width / 2 - 22);
            const preferAbove = rect.bottom + 52 > window.innerHeight;
            const targetY = preferAbove ? Math.round(rect.top - 38) : Math.round(rect.bottom + 10);
            return { x: centerX, y: targetY };
          }
        }
      } catch (_) {}
      return {
        x: Math.round(window.innerWidth / 2 - 22),
        y: Math.round(window.innerHeight * 0.5)
      };
    }

    document.addEventListener('mouseup', (e) => {
      if (!state.settings?.selectionTranslate) return;
      const path = e.composedPath ? e.composedPath() : [];
      if (path.some((n) => n === widgetHostEl || n === selHostEl)) return;
      if (e.target && e.target.closest && e.target.closest('[data-kct-ui]')) return;

      setTimeout(() => {
        renderSelectionTriggerButton(e.clientX + 8, e.clientY + 10);
      }, 20);
    });

    document.addEventListener('touchstart', (e) => {
      const path = e.composedPath ? e.composedPath() : [];
      lastTouchInsideUi = path.some((n) => n === widgetHostEl || n === selHostEl) ||
        Boolean(e.target && e.target.closest && e.target.closest('[data-kct-ui]'));
      if (path.some((n) => n === selHostEl)) return;
      removeSelectionUI();
    }, { passive: true });

    document.addEventListener('touchend', (e) => {
      if (!state.settings?.selectionTranslate) return;
      const path = e.composedPath ? e.composedPath() : [];
      if (path.some((n) => n === widgetHostEl || n === selHostEl)) return;
      if (e.target && e.target.closest && e.target.closest('[data-kct-ui]')) return;

      if (touchSelTimer) clearTimeout(touchSelTimer);
      touchSelTimer = setTimeout(() => {
        if (selPopoverEl) return;
        const coords = computeTouchSelectionButtonCoords();
        renderSelectionTriggerButton(coords.x, coords.y);
      }, 160);
    }, { passive: true });

    document.addEventListener('selectionchange', () => {
      if (!isTouchCapable() || !state.settings?.selectionTranslate) return;
      if (lastTouchInsideUi || selPopoverEl) return;
      if (touchSelTimer) clearTimeout(touchSelTimer);
      touchSelTimer = setTimeout(() => {
        if (selPopoverEl) return;
        const coords = computeTouchSelectionButtonCoords();
        renderSelectionTriggerButton(coords.x, coords.y);
      }, 380);
    });

    document.addEventListener('mousedown', (e) => {
      const path = e.composedPath ? e.composedPath() : [];
      if (path.some((n) => n === selHostEl)) return;
      removeSelectionUI();
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') removeSelectionUI();
    });

    setupImageOverlayListeners();
  }

  // =========================================================
  // R4: On-Demand Vision Image Overlay Trigger & Handler
  // =========================================================
  function isEligibleDiagramImage(img) {
    if (!img || img.tagName !== 'IMG' || !img.isConnected) return false;
    if (img.classList.contains('ndfHFb-c4YZDc-cYSp0e-DARUcf-RJLb9c')) return false;
    if (img.closest('[data-kct-ui], nav, header, footer, [role="navigation"]')) return false;
    const rect = img.getBoundingClientRect();
    return rect.width >= 200 && rect.height >= 140;
  }

  function extractLocalImageDataUrl(img) {
    if (!img) return '';
    const src = img.currentSrc || img.src || '';
    if (src.startsWith('data:image/')) return src;
    try {
      const w = Math.min(1600, img.naturalWidth || img.width || 0);
      const h = Math.min(1600, img.naturalHeight || img.height || 0);
      if (w < 32 || h < 32) return '';
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      return canvas.toDataURL('image/jpeg', 0.88);
    } catch (_) {
      return '';
    }
  }

  function ensureImageHoverPill() {
    if (imgHoverHostEl && imgHoverHostEl.isConnected) return;
    imgHoverHostEl = document.createElement('div');
    imgHoverHostEl.id = 'kct-img-pill-host';
    imgHoverHostEl.setAttribute('data-kct-ui', 'img-pill-host');
    imgHoverShadow = imgHoverHostEl.attachShadow({ mode: 'open' });

    const styleEl = document.createElement('style');
    styleEl.textContent = `
      :host {
        all: initial;
        position: fixed;
        z-index: 2147482990;
        pointer-events: none;
        font-family: -apple-system, BlinkMacSystemFont, "PingFang TC", "Noto Sans TC", sans-serif;
      }
      .kct-img-btn {
        pointer-events: auto;
        cursor: pointer;
        border: 1px solid rgba(255, 255, 255, 0.4);
        background: #1f3fae;
        color: #ffffff;
        font: 600 13px/1 -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang TC", "Noto Sans TC", sans-serif;
        padding: 8px 12px;
        border-radius: 8px;
        box-shadow: 0 4px 12px rgba(18, 26, 51, 0.25);
      }
      .kct-img-btn:hover {
        background: #17318c;
      }
      .kct-img-btn[disabled] {
        opacity: 0.75;
        cursor: wait;
      }
    `;
    imgHoverBtnEl = document.createElement('button');
    imgHoverBtnEl.type = 'button';
    imgHoverBtnEl.className = 'kct-img-btn';
    imgHoverBtnEl.textContent = '譯圖';

    imgHoverBtnEl.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (!currentHoveredImg) return;
      if (currentHoveredImg.getAttribute('data-kct-img-translated') === '1') {
        const curMode = currentHoveredImg.getAttribute('data-kct-img-mode') || 'translated';
        const nextMode = curMode === 'original' ? 'translated' : 'original';
        currentHoveredImg.setAttribute('data-kct-img-mode', nextMode);
        updateImageHoverPillLabel(currentHoveredImg);
        return;
      }
      translateSingleImageElement(currentHoveredImg);
    });

    imgHoverShadow.append(styleEl, imgHoverBtnEl);
    (document.body || document.documentElement).appendChild(imgHoverHostEl);
  }

  function updateImageHoverPillLabel(img) {
    if (!imgHoverBtnEl || !img) return;
    if (busyVisionImages.has(img)) {
      imgHoverBtnEl.disabled = true;
      imgHoverBtnEl.textContent = '譯圖中...';
      return;
    }
    imgHoverBtnEl.disabled = false;
    if (img.getAttribute('data-kct-img-translated') === '1') {
      const mode = img.getAttribute('data-kct-img-mode') || 'translated';
      imgHoverBtnEl.textContent = mode === 'original' ? '顯示譯圖' : '原圖';
    } else {
      imgHoverBtnEl.textContent = '譯圖';
    }
  }

  function positionImageHoverPill(img) {
    if (!img || !img.isConnected) return;
    ensureImageHoverPill();
    const rect = img.getBoundingClientRect();
    if (rect.width < 120 || rect.height < 80 || rect.bottom < 0 || rect.top > window.innerHeight) {
      if (imgHoverHostEl) imgHoverHostEl.style.display = 'none';
      return;
    }
    updateImageHoverPillLabel(img);
    imgHoverHostEl.style.display = 'block';
    const top = Math.max(8, Math.min(window.innerHeight - 40, Math.round(rect.top + 10)));
    const left = Math.max(8, Math.min(window.innerWidth - 88, Math.round(rect.right - 74)));
    imgHoverHostEl.style.top = `${top}px`;
    imgHoverHostEl.style.left = `${left}px`;
  }

  function hideImageHoverPill() {
    if (imgHoverHostEl) {
      imgHoverHostEl.style.display = 'none';
    }
  }

  // Identity of what an <img> shows. Attributes first: currentSrc also changes when the browser picks
  // another srcset candidate for the very same picture.
  function getImageSourceKey(img) {
    const parts = [img.getAttribute('src'), img.getAttribute('srcset')];
    if (img.closest('picture')) {
      for (const source of img.closest('picture').querySelectorAll('source')) parts.push(source.getAttribute('srcset'));
    }
    return parts.some(Boolean) ? JSON.stringify(parts) : (img.currentSrc || '');
  }

  function dropOutdatedImageOverlay(node) {
    const img = node.tagName === 'IMG' ? node : node.closest('picture')?.querySelector('img');
    if (!img || !imageSourceKeys.has(img) || imageSourceKeys.get(img) === getImageSourceKey(img)) return;
    imageSourceKeys.delete(img);
    Renderer.clearImageVisionOverlay(img);
    if (currentHoveredImg === img) updateImageHoverPillLabel(img);
  }

  async function translateSingleImageElement(imgEl, fallbackSrcUrl = '') {
    if (!imgEl || busyVisionImages.has(imgEl)) return;
    const srcUrl = (imgEl.currentSrc || imgEl.src || fallbackSrcUrl || '').trim();
    const dataUrl = (!/^https?:\/\//i.test(srcUrl) || srcUrl.startsWith('blob:'))
      ? extractLocalImageDataUrl(imgEl)
      : '';

    const epoch = state.translationEpoch;
    const sourceKey = getImageSourceKey(imgEl);
    const isOutdated = () => (
      !pageActive || epoch !== state.translationEpoch || !imgEl.isConnected || sourceKey !== getImageSourceKey(imgEl)
    );

    busyVisionImages.add(imgEl);
    if (currentHoveredImg === imgEl) updateImageHoverPillLabel(imgEl);

    try {
      const res = await chrome.runtime.sendMessage({
        type: 'TRANSLATE_IMAGE',
        srcUrl: /^https?:\/\//i.test(srcUrl) ? srcUrl : '',
        dataUrl,
        width: imgEl.naturalWidth || imgEl.width || 0,
        height: imgEl.naturalHeight || imgEl.height || 0,
        pageContext: getPageContext()
      });

      if (isOutdated()) return;
      if (!res?.ok) {
        state.lastErrorMsg = res?.error || '圖片翻譯失敗';
        updateWidgetUI();
        return;
      }

      if (Array.isArray(res.blocks) && res.blocks.length > 0 && Renderer.renderImageVisionOverlay) {
        Renderer.renderImageVisionOverlay(imgEl, res.blocks);
        imageSourceKeys.set(imgEl, sourceKey);
      } else {
        state.lastErrorMsg = '圖片中未偵測到需翻譯的外文段落';
        updateWidgetUI();
      }
    } catch (err) {
      if (isOutdated()) return;
      state.lastErrorMsg = err?.message || '圖片翻譯失敗';
      updateWidgetUI();
    } finally {
      busyVisionImages.delete(imgEl);
      if (currentHoveredImg === imgEl) updateImageHoverPillLabel(imgEl);
    }
  }

  function findImageBySrcUrl(srcUrl) {
    if (lastContextImg && lastContextImg.isConnected) {
      const ctxSrc = lastContextImg.currentSrc || lastContextImg.src || '';
      if (!srcUrl || ctxSrc === srcUrl) return lastContextImg;
    }
    const imgs = Array.from(document.querySelectorAll('img'));
    if (srcUrl) {
      const exact = imgs.find((i) => i.currentSrc === srcUrl || i.src === srcUrl);
      if (exact) return exact;
      const partial = imgs.find((i) => (i.currentSrc || i.src || '').includes(srcUrl));
      if (partial) return partial;
    }
    return currentHoveredImg || lastContextImg || null;
  }

  function setupImageOverlayListeners() {
    document.addEventListener('contextmenu', (e) => {
      const target = e.target;
      if (target && target.tagName === 'IMG') {
        lastContextImg = target;
      } else if (target && target.closest) {
        const host = target.closest('.kct-img-overlay-host');
        if (host) {
          lastContextImg = host.querySelector('img');
        }
      }
    }, { capture: true, passive: true });

    document.addEventListener('mouseover', (e) => {
      if (!pageActive) return;
      const path = e.composedPath ? e.composedPath() : [e.target];
      if (path.some((n) => n === imgHoverHostEl)) return;
      const target = e.target;
      let img = null;
      if (target?.tagName === 'IMG') {
        img = target;
      } else if (target?.closest) {
        const host = target.closest('.kct-img-overlay-host');
        if (host) img = host.querySelector('img');
      }
      if (img && isEligibleDiagramImage(img)) {
        currentHoveredImg = img;
        positionImageHoverPill(img);
      }
    }, { passive: true });

    document.addEventListener('mouseout', (e) => {
      if (!currentHoveredImg) return;
      const rel = e.relatedTarget;
      if (rel && (rel === imgHoverHostEl || rel === currentHoveredImg || rel.closest?.('.kct-img-overlay-host'))) {
        return;
      }
      hideImageHoverPill();
    }, { passive: true });
  }

  // =========================================================
  // Observers & SPA Lifecycle
  // =========================================================
  // Blocks hidden at scan time (tab panels, accordions) are remembered by the analyzer. After a
  // class/style change, look whether one of them became visible instead of rescanning every time.
  function scheduleRevealCheck() {
    if (revealTimer) return;
    revealTimer = setTimeout(() => {
      revealTimer = null;
      if (pageActive && !state.haltedByError && SiteAnalyzer.hasRevealedContent()) scheduleScan(0);
    }, 250);
  }

  // Page scripts rewrote a block that is already translated: restore it and translate the new text.
  function refreshChangedHosts(hosts) {
    for (const host of hosts) {
      if (!sourceChanges.refresh(host)) continue;
      state.totalTranslated = Math.max(0, state.totalTranslated - 1);
      state.totalDetected = Math.max(state.totalTranslated, state.totalDetected - 1);
    }
  }

  function setupObservers() {
    const observer = new MutationObserver((mutations) => {
      if (!pageActive) return;
      const changedHosts = new Set();
      for (const m of mutations) {
        if (m.type === 'attributes') {
          if (m.attributeName === 'src' || m.attributeName === 'srcset') dropOutdatedImageOverlay(m.target);
          continue;
        }
        const node = m.target?.nodeType === Node.TEXT_NODE ? m.target.parentElement : m.target;
        const host = node?.closest?.('[data-kct-has-trans]');
        if (host && !node.closest('[data-kct-ui="trans"]')) changedHosts.add(host);
      }
      refreshChangedHosts(changedHosts);
      if (state.haltedByError && location.origin + location.pathname === lastPageKey) return;
      let hasExternalNodes = false;
      for (const m of mutations) {
        if (m.type === 'characterData' || m.attributeName === 'src' || m.attributeName === 'srcset') continue;
        if (m.target === document.head) continue; // CSS-in-JS keeps adding <style> here
        if (m.target && m.target.closest && m.target.closest('[data-kct-ui]')) continue;
        if (m.type === 'attributes') {
          const target = m.target;
          if (!target || target.nodeType !== Node.ELEMENT_NODE) continue;
          if (target === document.documentElement || target === document.body) {
            scheduleRevealCheck();
            continue;
          }
          if (target.hasAttribute && target.hasAttribute('data-kct-has-trans')) continue;
          if (m.attributeName === 'open') {
            hasExternalNodes = true;
          } else if (m.attributeName === 'hidden' || m.attributeName === 'aria-hidden') {
            if (!target.hasAttribute('hidden') && target.getAttribute('aria-hidden') !== 'true' && isElementVisible(target)) {
              hasExternalNodes = true;
            }
          } else if (
            target.matches &&
            target.matches('dialog, [role="dialog"], [role="alertdialog"], [aria-modal="true"], .ui.modal, .ui.popup, .introjs-tooltip, [class*="modal" i], [class*="popup" i], [class*="dialog" i], [class*="drawer" i]') &&
            isElementVisible(target)
          ) {
            hasExternalNodes = true;
          } else {
            scheduleRevealCheck();
          }
          if (hasExternalNodes) break;
          continue;
        }
        if (m.addedNodes && m.addedNodes.length > 0) {
          for (const n of m.addedNodes) {
            if (n.nodeType === Node.ELEMENT_NODE && !n.matches('[data-kct-ui], [data-kct-run]')) {
              hasExternalNodes = true;
              break;
            }
          }
        }
        if (hasExternalNodes) break;
      }
      if (hasExternalNodes) {
        scheduleScan(300);
      }
    });

    // Observe the root, not <body>: Turbo / pjax replace the whole body element.
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['class', 'style', 'hidden', 'open', 'aria-hidden', 'aria-modal', 'src', 'srcset']
    });

    // Sites that overwrite <html class> (theme switches) wipe the display mode classes.
    let modeSyncQueued = false;
    new MutationObserver(() => {
      if (!pageActive || modeSyncQueued) return;
      modeSyncQueued = true;
      requestAnimationFrame(() => {
        modeSyncQueued = false;
        if (!pageActive) return;
        const { classList } = document.documentElement;
        if (DISPLAY_MODE_CLASSES.some((cls) => classList.contains(cls))) Renderer.syncPageDarkClass();
        else Renderer.applyDisplayModeClass(state.settings);
      });
    }).observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme'] });

    // In replace mode the original anchor is hidden with the original text: scroll to its block instead.
    const scrollToHiddenAnchor = () => {
      if (!pageActive || location.hash.length < 2) return;
      let id = location.hash.slice(1);
      try {
        id = decodeURIComponent(id);
      } catch (_) {}
      const target = document.getElementById(id) || document.getElementsByName(id)[0];
      if (!target || !target.closest('.kct-orig-wrap') || target.getClientRects().length > 0) return;
      target.closest('[data-kct-has-trans]')?.scrollIntoView();
    };
    window.addEventListener('hashchange', scrollToHiddenAnchor);
    document.addEventListener('click', (e) => {
      if (!pageActive || e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const link = e.target?.closest?.('a[href]');
      // Clicking the same #anchor again does not fire hashchange.
      if (link && link.hash && link.href === location.href) requestAnimationFrame(scrollToHiddenAnchor);
    });

    window.addEventListener('resize', () => {
      if (!pageActive) return;
      scheduleCmSync();
      if (typeof Renderer.refitAllPdfOverlayBlocks === 'function') {
        Renderer.refitAllPdfOverlayBlocks();
      }
    });

    window.addEventListener('popstate', () => scheduleScan(400));
    window.addEventListener('hashchange', () => scheduleScan(400));
    window.addEventListener('pageshow', (e) => {
      if (e.persisted && pageActive) scheduleScan();
    });
    window.addEventListener('pagehide', () => {
      cancelAllActiveStreams();
      releasePendingItems();
      if (streamPort) {
        try {
          streamPort.disconnect();
        } catch (_) {}
        streamPort = null;
      }
    });

    let scrollTimer = null;
    const onScrollOrBlur = () => {
      if (!pageActive) return;
      scheduleCmSync();
      if (scrollTimer) clearTimeout(scrollTimer);
      scrollTimer = setTimeout(() => {
        if (!pageActive) return;
        if (state.pendingItems.length > 0) {
          sortViewportFirst(state.pendingItems);
        }
        const hasPdfOverlayLayer = Boolean(
          document.querySelector('[data-kct-pdf-layer="1"], .ndfHFb-c4YZDc-cYSp0e-DARUcf')
        );
        if (hasPdfOverlayLayer && typeof Renderer.refitAllPdfOverlayBlocks === 'function') {
          Renderer.refitAllPdfOverlayBlocks();
        }
        // Trigger DOM rescan on scroll for virtualized code editors, virtualized PDF viewers, virtualized data grids, or when lazyViewport is off
        const hasDataGrid = Boolean(document.querySelector('[role="grid"], [role="table"], .ReactTable, .ReactVirtualized__Grid, .ag-root'));
        if (!state.haltedByError && (pageInfo.hasCodeWidgets || hasPdfOverlayLayer || hasDataGrid || state.settings?.lazyViewport === false)) {
          scheduleScan(240);
        }
      }, 240);
    };
    document.addEventListener('scroll', onScrollOrBlur, { passive: true, capture: true });
    document.addEventListener('focusout', () => {
      if (!pageActive || state.haltedByError) return;
      scheduleCmSync();
      if (pageInfo.hasCodeWidgets) {
        scheduleScan(220);
      }
    });
  }

  // =========================================================
  // Activation Helper & Runtime Message Router
  // =========================================================
  async function activateAndTranslate() {
    state.settings = await getSettings();
    syncPageKey();
    const patch = {};
    if (!state.settings.enabled) patch.enabled = true;
    if (state.settings.displayMode === 'original') patch.displayMode = 'replace';
    if (Object.keys(patch).length > 0) {
      state.settings = { ...state.settings, ...patch };
      if (isTopFrame()) {
        state.settings = await saveSettings(patch);
      }
    }
    state.haltedByError = false;
    state.lastErrorMsg = '';
    resetRetryLimits();
    if (pendingVisibilitySync) {
      pendingVisibilitySync = false;
      applySettingsTransition(lastAppliedSettings, state.settings);
    }
    pageActive = true;
    pageInfo = classifyPage();
    Renderer.applyDisplayModeClass(state.settings);
    if (isTopFrame() && state.settings.showFloatingBall !== false) {
      createFloatingWidget();
    }
    scanAndTranslate(true);

    // Staggered hydration follow-ups for async React / Jupyter / SPA renders
    clearHydrationTimers();
    for (const delay of [900, 2400]) {
      const id = setTimeout(() => {
        if (pageActive && !state.haltedByError) scheduleScan(0);
      }, delay);
      hydrationTimers.push(id);
    }
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type === 'KCT_GET_STATUS') {
      if (!isTopFrame()) return false;
      const agg = getAggregatedStats();
      sendResponse({
        ok: true,
        isTop: true,
        totalDetected: agg.totalDetected,
        totalTranslated: agg.totalTranslated,
        isBusy: agg.isBusy,
        lastErrorMsg: agg.lastErrorMsg,
        pageType: pageInfo.pageType,
        host: pageInfo.host
      });
      return false;
    }

    if (message?.type === 'KCT_DIAG') {
      const roots = findContentRoots(state.settings?.scope || 'course');
      const allPs = Array.from(document.querySelectorAll('p, h1, h2, h3, li')).slice(0, 8);
      const samples = allPs.map((el) => ({
        tag: el.tagName,
        text: (el.innerText || '').slice(0, 50),
        state: state.elementState.get(el) || null,
        skipAncestor: SiteAnalyzer.isInsideSkippedAncestor(el),
        navExclude: SiteAnalyzer.isInsideExcludedChrome(el),
        visible: isElementVisible(el),
        inRoots: roots.some((r) => r.contains(el))
      }));
      sendResponse({
        ok: true,
        href: location.href.slice(0, 120),
        isTop: isTopFrame(),
        pageActive,
        pageInfo,
        htmlClass: document.documentElement.className,
        roots: roots.map((r) => `${r.tagName}#${r.id}.${String(r.className || '').slice(0, 40)}`),
        totalPs: document.querySelectorAll('p').length,
        cmEditors: document.querySelectorAll('.cm-editor').length,
        transComments: document.querySelectorAll('[data-kct-comment-trans]').length,
        lazyObservedCount: observedJobs.size,
        totalTranslated: state.totalTranslated,
        totalDetected: state.totalDetected,
        lastErrorMsg: state.lastErrorMsg,
        subframes: Array.from(subframeStats.entries()),
        samples
      });
      return false;
    }

    if (message?.type === 'KCT_FRAME_STATUS') {
      if (!isTopFrame()) return false;
      if (message.frameId !== undefined && message.stats) {
        subframeStats.set(message.frameId, message.stats);
        updateWidgetUI();
      }
      sendResponse({ ok: true });
      return false;
    }

    if (message?.type === 'KCT_COMMAND') {
      (async () => {
        await initPromise;
        switch (message.action) {
          case 'TRANSLATE_NOW':
            await activateAndTranslate();
            break;

          case 'RETRANSLATE':
            resetAndClearPage(false);
            await activateAndTranslate();
            break;

          case 'CLEAR_PAGE':
            resetAndClearPage(true);
            break;

          case 'TOGGLE_OR_TRANSLATE': {
            if (!isTopFrame()) break;
            syncPageKey();
            const agg = getAggregatedStats();
            if (agg.totalTranslated > 0) {
              const nextMode = state.settings.displayMode === 'original' ? 'replace' : 'original';
              state.settings = await saveSettings({ displayMode: nextMode });
              Renderer.applyDisplayModeClass(state.settings);
              updateWidgetUI();
            } else {
              // Broadcast TRANSLATE_NOW once to all frames (including top frame + Notebook iframes)
              try {
                await chrome.runtime.sendMessage({
                  type: 'BROADCAST_TO_TAB',
                  payload: { type: 'KCT_COMMAND', action: 'TRANSLATE_NOW' }
                });
              } catch (_) {
                await activateAndTranslate();
              }
            }
            break;
          }

          case 'TRANSLATE_SELECTION': {
            const text = String(message.selectionText || window.getSelection()?.toString() || '').trim();
            if (!text) break;
            const localSelection = window.getSelection()?.toString().trim() || '';
            // If selection lives inside a focused iframe, let that subframe open the popover
            if (!isTopFrame() && !localSelection) break;
            if (isTopFrame() && !localSelection && document.activeElement?.tagName === 'IFRAME') break;
            const coords = getSelectionAnchorCoords();
            showSelectionPopover(coords.x, coords.y, text);
            break;
          }

          case 'TRANSLATE_IMAGE': {
            const targetImg = findImageBySrcUrl(message.srcUrl || '');
            if (targetImg) {
              if (!pageActive) {
                pageActive = true;
                Renderer.applyDisplayModeClass(state.settings);
                if (isTopFrame() && state.settings?.showFloatingBall !== false) {
                  createFloatingWidget();
                }
              }
              await translateSingleImageElement(targetImg, message.srcUrl || '');
            }
            break;
          }
        }
        sendResponse({ ok: true });
      })();
      return true;
    }

    return false;
  });

  function snapshotRenderSettings(s) {
    if (!s || typeof s !== 'object') return null;
    return {
      enabled: Boolean(s.enabled),
      scope: s.scope,
      targetLang: s.targetLang,
      customTargetLang: s.customTargetLang,
      translateCodeComments: s.translateCodeComments,
      customGlossary: s.customGlossary,
      lazyViewport: s.lazyViewport,
      providerId: s.providerId,
      protocol: s.protocol,
      baseUrl: s.baseUrl,
      apiKey: s.apiKey,
      model: s.model
    };
  }

  function applySettingsTransition(prev, next) {
    if (!prev || !next?.enabled || !pageActive) return;
    const nonProviderChanged = (
      prev.scope !== next.scope ||
      prev.targetLang !== next.targetLang ||
      prev.customTargetLang !== next.customTargetLang ||
      prev.translateCodeComments !== next.translateCodeComments ||
      prev.customGlossary !== next.customGlossary ||
      prev.lazyViewport !== next.lazyViewport ||
      !prev.enabled
    );
    const providerChanged = (
      prev.providerId !== next.providerId ||
      prev.baseUrl !== next.baseUrl ||
      prev.apiKey !== next.apiKey ||
      prev.model !== next.model ||
      prev.protocol !== next.protocol
    );

    if (nonProviderChanged || providerChanged) resetRetryLimits();
    if (nonProviderChanged) {
      state.haltedByError = false;
      resetAndClearPage(false);
      scanAndTranslate(true);
    } else if (providerChanged) {
      state.haltedByError = false;
      if (state.lastErrorMsg) {
        state.lastErrorMsg = '';
        state.fallbackNotice = '';
        cancelAllActiveStreams();
        updateWidgetUI();
        lastAppliedSettings = snapshotRenderSettings(next);
        scanAndTranslate(false);
      } else if (prev.model !== next.model || prev.protocol !== next.protocol) {
        resetAndClearPage(false);
        scanAndTranslate(true);
      } else {
        lastAppliedSettings = snapshotRenderSettings(next);
      }
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && pendingVisibilitySync && pageActive && state.settings?.enabled) {
      pendingVisibilitySync = false;
      applySettingsTransition(lastAppliedSettings, state.settings);
      scheduleScan(0); // content that arrived while the scans were on hold
    }
  });

  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local' || !changes[SETTINGS_KEY]) return;
    const nextSettings = changes[SETTINGS_KEY].newValue;
    if (!nextSettings) return;
    const prev = state.settings;
    state.settings = nextSettings;
    Renderer.applyDisplayModeClass(state.settings);

    if (isTopFrame()) {
      if (state.settings.showFloatingBall === false && widgetHostEl) {
        removeFloatingWidget();
      } else if (pageActive && state.settings.showFloatingBall !== false && !widgetHostEl?.isConnected) {
        createFloatingWidget();
      }
    }

    if (pageActive) {
      if (prev && prev.enabled && !state.settings.enabled) {
        pendingVisibilitySync = false;
        resetAndClearPage(false);
      } else if (prev && state.settings.enabled) {
        if (document.hidden) {
          pendingVisibilitySync = true;
        } else {
          pendingVisibilitySync = false;
          applySettingsTransition(prev, state.settings);
        }
      }
    }

    updateWidgetUI();
  });

  // Anyone can link to #nr_sync, so it may only fill in empty credentials or repeat the current ones.
  // Everything else is left in the URL for the service worker, which asks the user first.
  function wouldReplaceCredentials(patch) {
    const cur = state.settings || {};
    const trimUrl = (url) => String(url || '').trim().replace(/\/+$/, '');
    const presetUrl = PROVIDER_PRESETS?.[cur.providerId]?.baseUrl;
    const isConfigured = (
      Boolean(cur.apiKey) ||
      Object.values(cur.providerProfiles || {}).some((profile) => profile?.apiKey) ||
      (Boolean(cur.baseUrl) && trimUrl(cur.baseUrl) !== trimUrl(presetUrl))
    );
    if (!isConfigured) return false;
    return !(
      patch.apiKey === cur.apiKey &&
      trimUrl(patch.baseUrl) === trimUrl(cur.baseUrl) &&
      (patch.providerId || cur.providerId) === cur.providerId &&
      (patch.protocol || cur.protocol) === cur.protocol
    );
  }

  async function tryImportMobileSyncHash() {
    if (!isTopFrame()) return false;
    const isTrustedPwa =
      location.origin === 'https://chih-kai-wang.github.io' &&
      location.pathname.startsWith('/native-read');
    const isTrustedExt =
      location.protocol === 'chrome-extension:' &&
      location.host === chrome.runtime?.id;
    if (!isTrustedPwa && !isTrustedExt) return false;

    const rawHash = location.hash || '';
    const match = rawHash.match(/(?:^|[#&])nr_sync=([A-Za-z0-9_%-]+)/);
    if (!match) return false;

    try {
      const b64 = decodeURIComponent(match[1]).replace(/-/g, '+').replace(/_/g, '/');
      const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
      const binary = atob(b64 + pad);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      const jsonStr = new TextDecoder().decode(bytes);
      const data = JSON.parse(jsonStr);
      if (!data || typeof data !== 'object' || Array.isArray(data)) return false;

      const rawProviderId = String(data.providerId || data.p || '').trim();
      if (rawProviderId && !PROVIDER_PRESETS?.[rawProviderId]) return false;
      const preset = rawProviderId ? PROVIDER_PRESETS[rawProviderId] : null;

      const rawProtocol = String(data.protocol || data.r || '').trim();
      if (rawProtocol && rawProtocol !== 'openai' && rawProtocol !== 'gemini' && rawProtocol !== 'anthropic') {
        return false;
      }

      const rawBaseUrl = String(data.baseUrl || data.u || '').trim();
      if (rawBaseUrl) {
        let parsedBase;
        try {
          parsedBase = new URL(rawBaseUrl);
        } catch (_) {
          return false;
        }
        if (parsedBase.protocol !== 'http:' && parsedBase.protocol !== 'https:') return false;
      }

      const rawKeyVal = Object.prototype.hasOwnProperty.call(data, 'apiKey')
        ? data.apiKey
        : Object.prototype.hasOwnProperty.call(data, 'k')
          ? data.k
          : undefined;
      const hasExplicitKey = typeof rawKeyVal === 'string';
      const hasEndpointMutationField = Boolean(rawProviderId || rawProtocol || rawBaseUrl);
      if (!hasExplicitKey && hasEndpointMutationField) return false;

      const patch = {};
      if (hasExplicitKey) {
        patch.apiKey = typeof sanitizeApiKey === 'function'
          ? sanitizeApiKey(rawKeyVal)
          : String(rawKeyVal).trim();
        if (rawProviderId) patch.providerId = rawProviderId;
        const protocol = rawProtocol || preset?.protocol || '';
        if (protocol === 'openai' || protocol === 'gemini' || protocol === 'anthropic') {
          patch.protocol = protocol;
        }
        const resolvedBaseUrl = rawBaseUrl || preset?.baseUrl || '';
        if (resolvedBaseUrl) {
          let parsedResolvedBase;
          try {
            parsedResolvedBase = new URL(resolvedBaseUrl);
          } catch (_) {
            return false;
          }
          if (parsedResolvedBase.protocol !== 'http:' && parsedResolvedBase.protocol !== 'https:') return false;
          patch.baseUrl = resolvedBaseUrl;
        }
      }

      const model = String(data.model || data.m || (hasExplicitKey ? preset?.defaultModel : '') || '').trim();
      if (model) patch.model = model;

      const targetLang = String(data.targetLang || data.l || '').trim();
      if (targetLang && (!TARGET_LANGUAGES || TARGET_LANGUAGES[targetLang])) {
        patch.targetLang = targetLang;
      }

      const customTargetLang = String(data.customTargetLang ?? data.c ?? '').trim();
      if (customTargetLang || patch.targetLang === 'custom') {
        patch.customTargetLang = customTargetLang;
      }

      const thinkingEffort = String(data.thinkingEffort || data.e || '').trim();
      if (['fastest', 'balanced', 'deep'].includes(thinkingEffort)) {
        patch.thinkingEffort = thinkingEffort;
      }

      const typographyMatch = String(data.typographyMatch || data.t || '').trim();
      if (['native', 'system', 'preserve'].includes(typographyMatch)) {
        patch.typographyMatch = typographyMatch;
      }

      if (Object.keys(patch).length === 0) return false;
      if (wouldReplaceCredentials(patch)) return false;

      try {
        history.replaceState(null, '', location.pathname + location.search);
      } catch (_) {}
      state.settings = await saveSettings(patch);

      createFloatingWidget();
      if (widgetShadow) {
        const status = widgetShadow.querySelector('.kct-status');
        if (status) {
          status.textContent = '已同步手機 API 設定';
          status.title = '已同步手機 API 設定';
        }
      }
      return true;
    } catch (err) {
      console.warn('[NativeRead] #nr_sync import skipped:', err?.message || err);
      return false;
    }
  }

  async function init() {
    state.settings = await getSettings();
    void loadRateLimits();
    await tryImportMobileSyncHash();
    pageInfo = classifyPage();
    Renderer.applyDisplayModeClass(state.settings);
    setupSelectionListener();
    setupObservers();
    // Stay silent until activated by KCT_COMMAND (TRANSLATE_NOW / RETRANSLATE / TOGGLE_OR_TRANSLATE)
  }

  const initPromise = init();
})();
