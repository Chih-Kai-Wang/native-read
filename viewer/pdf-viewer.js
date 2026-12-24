import * as pdfjsLib from '../vendor/pdfjs/pdf.min.mjs';
import {
  shouldTranslatePdfText,
  protectInlineMath,
  restoreMathPlaceholders,
  cleanLatexMathInText,
  isUntranslatedEcho,
  isOverlayNoOp,
  extractPdfParagraphs,
  sampleParagraphColors,
  refineMaxHeightWithCanvasInk
} from '../shared/pdf-layout.mjs';

pdfjsLib.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('vendor/pdfjs/pdf.worker.min.mjs');

const {
  PROVIDER_PRESETS,
  TARGET_LANGUAGES,
  SETTINGS_KEY,
  getSettings,
  saveSettings,
  hashText,
  resolveTargetLanguage,
  listSavedProviders,
  switchActiveProviderSettings,
  formatApiError,
  resolvePdfSourceUrl,
  resolveAssociatedPdfUrl,
  getMaxParallelRequests,
  translateInParallel,
  loadRateLimits,
  rememberRateLimit
} = globalThis.KCTConfig;

// A download is abandoned only after this long without any new data.
const PDF_FETCH_IDLE_TIMEOUT_MS = 50000;
const ZOOM_STEPS = [0.75, 0.85, 1.0, 1.15, 1.25, 1.5, 1.75];

// ============================================================
// DOM References
// ============================================================
const dom = {
  viewerMain: document.getElementById('viewerMain'),
  docTitle: document.getElementById('docTitle'),
  pageIndicator: document.getElementById('pageIndicator'),
  modeSegmented: document.getElementById('modeSegmented'),
  providerSelectWrap: document.getElementById('providerSelectWrap'),
  providerSelect: document.getElementById('providerSelect'),
  langSelect: document.getElementById('langSelect'),
  zoomOutBtn: document.getElementById('zoomOutBtn'),
  zoomResetBtn: document.getElementById('zoomResetBtn'),
  zoomInBtn: document.getElementById('zoomInBtn'),
  statusBadge: document.getElementById('statusBadge'),
  statusText: document.getElementById('statusText'),
  statusActionBtn: document.getElementById('statusActionBtn'),
  openFileBtn: document.getElementById('openFileBtn'),
  fileInput: document.getElementById('fileInput'),
  settingsBtn: document.getElementById('settingsBtn'),

  emptyState: document.getElementById('emptyState'),
  emptyOpenBtn: document.getElementById('emptyOpenBtn'),
  urlForm: document.getElementById('urlForm'),
  urlInput: document.getElementById('urlInput'),

  loadingState: document.getElementById('loadingState'),
  loadingTitle: document.getElementById('loadingTitle'),
  loadingSub: document.getElementById('loadingSub'),

  errorState: document.getElementById('errorState'),
  errorTitle: document.getElementById('errorTitle'),
  errorDetail: document.getElementById('errorDetail'),
  retryUrlBtn: document.getElementById('retryUrlBtn'),
  openSourceUrlBtn: document.getElementById('openSourceUrlBtn'),
  errorOpenFileBtn: document.getElementById('errorOpenFileBtn'),
  backToDocBtn: document.getElementById('backToDocBtn'),

  passwordState: document.getElementById('passwordState'),
  passwordForm: document.getElementById('passwordForm'),
  passwordFile: document.getElementById('passwordFile'),
  passwordInput: document.getElementById('passwordInput'),
  passwordError: document.getElementById('passwordError'),
  passwordCancelBtn: document.getElementById('passwordCancelBtn'),
  viewerNotice: document.getElementById('viewerNotice'),

  pagesContainer: document.getElementById('pagesContainer'),
  dragOverlay: document.getElementById('dragOverlay'),

  comparePopover: document.getElementById('comparePopover'),
  compareOrigText: document.getElementById('compareOrigText'),
  compareTransText: document.getElementById('compareTransText'),
  copyOrigBtn: document.getElementById('copyOrigBtn'),
  copyTransBtn: document.getElementById('copyTransBtn'),
  compareCloseBtn: document.getElementById('compareCloseBtn')
};

// ============================================================
// Application State
// ============================================================
const state = {
  settings: null,
  appliedSettings: null,
  pendingVisibilitySync: false,
  mode: 'overlay', // 'overlay' | 'split' | 'original'
  zoom: 1.0,
  baseFitScale: 1.35,
  docLoadToken: 0,
  translationEpoch: 0,
  resumesAt: 0, // when the request waiting for a rate limit goes out again
  slowedUntil: 0, // one request at a time until then, after the provider asked to slow down

  pdfDoc: null,
  numPages: 0,
  currentPage: 1,
  docTitle: '',
  docHost: 'local-pdf',
  sourceUrl: '',
  sourceTabId: null,
  defaultPageWidth: 612,
  defaultPageHeight: 792,
  activeFetchController: null,
  activePdfFetchPort: null,
  loadingTask: null, // pdf.js task that is still opening a file (or waiting for its password)
  submitPassword: null,
  noticeTimer: null,
  fontNoticeShown: false,

  pages: new Map(), // pageNum -> PageRecord
  translations: new Map(), // hashKey -> translated string
  mathPlaceholdersByKey: new Map(), // hashKey -> Map<token, rawMath>
  skippedEchoKeys: new Set(), // hashKey -> exhausted echo items (keep original canvas)

  // Metrics for toolbar status
  totalParagraphs: 0,
  translatedParagraphs: 0,
  cachedKeys: new Set(),
  lastError: '',
  lastErrorCode: '',
  lastErrorRetryable: false,
  fallbackNotice: '',

  // Observers & Scroll Tracking
  renderObserver: null,
  pageTrackRaf: 0,
  readingAnchor: null, // { atTop } | { pageNum, fraction } at the reading line
  readingAnchorLocked: false, // true while a window resize is settling
  canvasPages: new Set(), // PageRecords that currently hold canvas pixels

  // Streaming Port ('kct-stream')
  streamPort: null,
  streamReqSeq: 0,
  activeStreamRequests: new Map(), // requestId -> req

  // Active compare popover state
  activeCompareAnchor: null,
  activeComparePara: null,
  compareViaKeyboard: false,
  dragDepth: 0
};

// ============================================================
// UI Helpers & Status
// ============================================================
function showStage(stage) {
  dom.emptyState.hidden = stage !== 'empty';
  dom.loadingState.hidden = stage !== 'loading';
  dom.errorState.hidden = stage !== 'error';
  dom.passwordState.hidden = stage !== 'password';
  dom.pagesContainer.hidden = stage !== 'pages';
  if (stage === 'loading') dom.viewerNotice.hidden = true;
}

function showNotice(message) {
  if (state.noticeTimer) clearTimeout(state.noticeTimer);
  dom.viewerNotice.textContent = message;
  dom.viewerNotice.hidden = false;
  state.noticeTimer = setTimeout(() => {
    state.noticeTimer = null;
    dom.viewerNotice.hidden = true;
  }, 6000);
}

function isParagraphSettled(para) {
  return state.translations.has(para.key) || state.skippedEchoKeys.has(para.key);
}

// Paragraphs still missing on a page whose requests have all finished or failed
function countUnfinishedParagraphs(pageRec) {
  const ended = pageRec.translatedEpoch === state.translationEpoch || pageRec.failedEpoch === state.translationEpoch;
  if (pageRec.translationInFlight || !ended) return 0;
  return pageRec.translatableParagraphs.filter((para) => !isParagraphSettled(para)).length;
}

function recomputeProgressMetrics() {
  let total = 0;
  let translated = 0;
  let cached = 0;
  let active = 0;
  let unfinished = 0;
  for (const pageRec of state.pages.values()) {
    if (pageRec.translationInFlight) active += 1;
    unfinished += countUnfinishedParagraphs(pageRec);
    for (const para of pageRec.translatableParagraphs || []) {
      total += 1;
      if (state.translations.has(para.key)) {
        translated += 1;
        if (state.cachedKeys.has(para.key)) cached += 1;
      } else if (state.skippedEchoKeys.has(para.key)) {
        translated += 1;
      }
    }
  }
  state.totalParagraphs = total;
  state.translatedParagraphs = translated;
  return { total, translated, cached, active, unfinished };
}

function showLimitCountdown() {
  updateStatusBadge();
  if (Date.now() < state.resumesAt) setTimeout(showLimitCountdown, 1000);
}

function updateStatusBadge() {
  if (state.lastError) {
    dom.statusBadge.dataset.state = 'error';
    const fmt = typeof formatApiError === 'function'
      ? formatApiError(state.lastError, 0, state.lastErrorCode)
      : null;
    dom.statusText.textContent = fmt ? fmt.shortMsg : state.lastError;
    dom.statusText.title = fmt ? fmt.detailMsg : state.lastError;
    if (state.lastErrorCode === 'NO_API_KEY') {
      dom.statusActionBtn.textContent = '前往設定';
      dom.statusActionBtn.dataset.action = 'options';
      dom.statusActionBtn.hidden = false;
    } else if (state.lastErrorRetryable || fmt?.retryable) {
      dom.statusActionBtn.textContent = '重試';
      dom.statusActionBtn.dataset.action = 'retry';
      dom.statusActionBtn.hidden = false;
    } else {
      dom.statusActionBtn.textContent = '前往設定';
      dom.statusActionBtn.dataset.action = 'options';
      dom.statusActionBtn.hidden = false;
    }
    return;
  }

  dom.statusActionBtn.hidden = true;

  if (!state.pdfDoc) {
    dom.statusBadge.dataset.state = 'idle';
    dom.statusText.textContent = '就緒';
    dom.statusText.title = '';
    return;
  }

  const { total, translated, active, unfinished } = recomputeProgressMetrics();

  if (active > 0) {
    dom.statusBadge.dataset.state = 'streaming';
    const waitSec = Math.ceil((state.resumesAt - Date.now()) / 1000);
    const progress = waitSec > 1 ? `已達請求上限，${waitSec} 秒後繼續` : total > 0
      ? `串流翻譯中 ${translated}/${total}`
      : '串流翻譯中...';
    dom.statusText.textContent = progress;
    dom.statusText.title = progress;
    return;
  }

  if (unfinished > 0) {
    dom.statusBadge.dataset.state = 'incomplete';
    dom.statusText.textContent = `${unfinished} 段未完成`;
    dom.statusText.title = `已譯 ${translated} 段，${unfinished} 段未完成`;
    dom.statusActionBtn.textContent = '重試';
    dom.statusActionBtn.dataset.action = 'retry';
    dom.statusActionBtn.hidden = false;
    return;
  }

  if (translated > 0) {
    dom.statusBadge.dataset.state = 'done';
    const suffix = state.fallbackNotice ? `（${state.fallbackNotice}）` : '';
    const label = `已譯 ${translated} 段${suffix}`;
    dom.statusText.textContent = label;
    dom.statusText.title = label;
    return;
  }

  dom.statusBadge.dataset.state = 'idle';
  dom.statusText.textContent = `已載入 ${state.numPages} 頁`;
  dom.statusText.title = '';
}

function updatePageIndicator(pageNum) {
  if (!state.numPages) {
    dom.pageIndicator.hidden = true;
    return;
  }
  state.currentPage = Math.max(1, Math.min(state.numPages, pageNum));
  dom.pageIndicator.hidden = false;
  dom.pageIndicator.textContent = `第 ${state.currentPage} / ${state.numPages} 頁`;
}

function updateZoomUI() {
  const pct = Math.round(state.zoom * 100);
  dom.zoomResetBtn.textContent = `${pct}%`;
  dom.zoomOutBtn.disabled = state.zoom <= ZOOM_STEPS[0] + 0.001;
  dom.zoomInBtn.disabled = state.zoom >= ZOOM_STEPS[ZOOM_STEPS.length - 1] - 0.001;
}

function computeTargetDisplayWidth(mode = state.mode) {
  const vw = window.innerWidth || 1024;
  if (mode === 'split' && vw > 900) {
    const containerW = Math.min(1560, vw - 40);
    return Math.max(280, Math.floor((containerW - 22) * 0.5));
  }
  if (vw <= 768) {
    return Math.max(260, vw - 24); // .nr-main and .nr-page-canvas-col side padding
  }
  const avail = vw - 48;
  return Math.min(860, Math.max(280, avail));
}

function computePageBaseFitScale(pageUnscaledWidth, mode = state.mode) {
  const targetDisplayWidth = computeTargetDisplayWidth(mode);
  return Math.max(0.25, Math.min(1.65, targetDisplayWidth / Math.max(120, pageUnscaledWidth)));
}

function computeOverlayBox(para, viewport) {
  const padX = para.isCompactLabel ? 1.5 : 2.5;
  const padY = para.isCompactLabel ? 0.5 : 1.0;
  const left = Math.max(0, para.x - padX);
  const top = Math.max(0, para.y - padY);
  const width = Math.min(viewport.width - left, para.w + padX * 2);
  const minHeight = para.h + padY * 2;
  const maxHeight = Math.max(minHeight, para.maxAllowedHeight + padY);
  return { left, top, width, minHeight, maxHeight };
}

function getToolbarBottom() {
  return document.getElementById('toolbar')?.getBoundingClientRect().bottom || 52;
}

function getReadingLineY(toolbarBottom = getToolbarBottom()) {
  const vh = window.innerHeight || 800;
  return toolbarBottom + Math.max(40, (vh - toolbarBottom) * 0.35);
}

function syncCurrentPageFromViewport() {
  if (!state.numPages || state.pages.size === 0 || dom.pagesContainer.hidden) return;
  const vh = window.innerHeight || 800;
  const toolbarBottom = getToolbarBottom();
  const anchorY = getReadingLineY(toolbarBottom);

  let match = null;
  let bestOverlap = 0;

  for (const pageRec of state.pages.values()) {
    const rect = pageRec.rowEl.getBoundingClientRect();
    if (rect.top > vh) break;
    if (rect.bottom < toolbarBottom) continue;

    if (rect.top <= anchorY && rect.bottom >= anchorY) {
      match = { pageNum: pageRec.pageNum, rect };
      break;
    }

    const visTop = Math.max(toolbarBottom, rect.top);
    const visBot = Math.min(vh, rect.bottom);
    const overlap = Math.max(0, visBot - visTop);
    if (overlap > bestOverlap) {
      bestOverlap = overlap;
      match = { pageNum: pageRec.pageNum, rect };
    }
  }

  if (match) {
    if (match.pageNum !== state.currentPage) updatePageIndicator(match.pageNum);
    if (!state.readingAnchorLocked) {
      state.readingAnchor = window.scrollY <= 1
        ? { atTop: true }
        : { pageNum: match.pageNum, fraction: (anchorY - match.rect.top) / Math.max(1, match.rect.height) };
    }
  }
  releaseFarCanvases(vh);
}

function captureReadingAnchor() {
  if (!state.readingAnchorLocked) syncCurrentPageFromViewport();
  return state.readingAnchor;
}

// Put the same spot of the same page back under the reading line after row heights changed
function restoreReadingAnchor(anchor) {
  if (!anchor || dom.pagesContainer.hidden) return;
  const pageRec = anchor.atTop ? null : state.pages.get(anchor.pageNum);
  if (!anchor.atTop && !pageRec) return;

  // Keep the browser's own scroll anchoring from adjusting a second time
  const rootStyle = document.documentElement.style;
  rootStyle.overflowAnchor = 'none';
  let top = 0;
  if (pageRec) {
    const rect = pageRec.rowEl.getBoundingClientRect();
    top = window.scrollY + rect.top + anchor.fraction * rect.height - getReadingLineY();
  }
  window.scrollTo({ top: Math.max(0, top), behavior: 'instant' });
  state.readingAnchor = anchor;
  requestAnimationFrame(() => requestAnimationFrame(() => {
    rootStyle.overflowAnchor = '';
  }));
}

function releasePageCanvas(pageRec) {
  cancelPageRender(pageRec);
  pageRec.canvasEl.width = 0;
  pageRec.canvasEl.height = 0;
  pageRec.rendered = false;
  pageRec.renderedScale = 0;
  pageRec.loaderEl.hidden = false;
  state.canvasPages.delete(pageRec);
  if (state.activeCompareAnchor && pageRec.rowEl.contains(state.activeCompareAnchor)) {
    closeComparePopover();
  }
}

// Must stay well beyond the 500px render margin, otherwise pages would be released and redrawn in a loop
function releaseFarCanvases(vh) {
  const keep = Math.max(1500, vh * 3);
  for (const pageRec of Array.from(state.canvasPages)) {
    const rect = pageRec.rowEl.getBoundingClientRect();
    if (rect.bottom < -keep || rect.top > vh + keep) releasePageCanvas(pageRec);
  }
}

function scheduleSyncCurrentPage() {
  if (state.pageTrackRaf) return;
  state.pageTrackRaf = requestAnimationFrame(() => {
    state.pageTrackRaf = 0;
    syncCurrentPageFromViewport();
  });
}

// Text rendered while it could not be measured (another mode, or another stage on screen) is fitted here
function refitPendingOverlays() {
  if (state.mode !== 'overlay' || dom.pagesContainer.hidden) return;
  for (const pageRec of state.pages.values()) {
    if (!pageRec.needsOverlayRefit || !pageRec.viewport) continue;
    pageRec.needsOverlayRefit = false;
    for (const para of pageRec.translatableParagraphs || []) {
      const el = pageRec.overlayById.get(para.id);
      if (!el) continue;
      const box = computeOverlayBox(para, pageRec.viewport);
      fitOverlayTypography(el, para, box.maxHeight, box.width);
    }
  }
}

function setMode(nextMode) {
  if (!['overlay', 'split', 'original'].includes(nextMode)) return;
  const anchor = state.pdfDoc ? captureReadingAnchor() : null;
  state.mode = nextMode;
  dom.viewerMain.dataset.mode = nextMode;
  closeComparePopover();

  const buttons = dom.modeSegmented.querySelectorAll('.nr-seg-btn');
  for (const btn of buttons) {
    const active = btn.dataset.mode === nextMode;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  }

  if (state.pdfDoc) {
    const nextBaseFitScale = computePageBaseFitScale(state.defaultPageWidth || 612, nextMode);
    let anyScaleChanged = Math.abs(nextBaseFitScale - state.baseFitScale) > 0.01;
    if (!anyScaleChanged) {
      for (const pageRec of state.pages.values()) {
        const expected = computePageBaseFitScale(pageRec.baseWidth || state.defaultPageWidth || 612, nextMode);
        if (Math.abs(expected - (pageRec.baseFitScale || state.baseFitScale)) > 0.01) {
          anyScaleChanged = true;
          break;
        }
      }
    }
    if (anyScaleChanged) {
      state.baseFitScale = nextBaseFitScale;
      refreshPageShellsForCurrentScale(anchor);
    } else {
      restoreReadingAnchor(anchor);
    }
  }

  // Re-fit any overlays that were rendered while overlay layer was display:none (in split/original mode)
  if (nextMode === 'overlay') {
    requestAnimationFrame(() => {
      refitPendingOverlays();
      syncCurrentPageFromViewport();
    });
  } else {
    requestAnimationFrame(() => {
      syncCurrentPageFromViewport();
    });
  }
}

function populateLanguageSelect(currentLang) {
  dom.langSelect.replaceChildren();
  for (const [id, info] of Object.entries(TARGET_LANGUAGES)) {
    if (id === 'custom' && !String(state.settings?.customTargetLang || '').trim()) {
      continue;
    }
    const opt = document.createElement('option');
    opt.value = id;
    opt.textContent = id === 'custom'
      ? String(state.settings?.customTargetLang || info.label)
      : info.label;
    dom.langSelect.appendChild(opt);
  }
  if (Array.from(dom.langSelect.options).some((o) => o.value === currentLang)) {
    dom.langSelect.value = currentLang;
  } else {
    dom.langSelect.value = 'zh-TW';
  }
}

function renderProviderSelect(settings) {
  if (!dom.providerSelect || !dom.providerSelectWrap) return;
  const s = settings || state.settings || {};
  const saved = typeof listSavedProviders === 'function' ? listSavedProviders(s) : [];
  dom.providerSelect.replaceChildren();
  dom.providerSelectWrap.hidden = saved.length === 0;
  if (saved.length === 0) return;

  for (const p of saved) {
    const opt = document.createElement('option');
    opt.value = p.providerId;
    const modelPart = p.model ? ` (${p.model})` : '';
    const badgePart = p.isFallback ? ' [備援]' : '';
    opt.textContent = `${p.label}${modelPart}${badgePart}`;
    dom.providerSelect.appendChild(opt);
  }
  const manageOpt = document.createElement('option');
  manageOpt.value = '__manage__';
  manageOpt.textContent = '管理服務商…';
  dom.providerSelect.appendChild(manageOpt);

  const activeId = s.providerId || '';
  if (saved.some((p) => p.providerId === activeId)) {
    dom.providerSelect.value = activeId;
  } else {
    dom.providerSelect.value = saved[0].providerId;
  }
}

function snapshotPdfRenderSettings(s) {
  if (!s || typeof s !== 'object') return null;
  return {
    targetLang: s.targetLang,
    customTargetLang: s.customTargetLang,
    customGlossary: s.customGlossary,
    providerId: s.providerId,
    baseUrl: s.baseUrl,
    apiKey: s.apiKey,
    model: s.model,
    protocol: s.protocol
  };
}

function getPageContext() {
  return {
    pageType: 'universal',
    title: state.docTitle || 'PDF Document',
    host: state.docHost || 'local-pdf',
    useTechGlossary: true
  };
}

// ============================================================
// Overlay & Split View Rendering
// ============================================================
function getInteractiveParagraphs(pageRec, elById) {
  return pageRec.translatableParagraphs
    .map((para) => elById.get(para.id))
    .filter((el) => el && el.getAttribute('role') === 'button');
}

// One Tab stop per page: the focused paragraph, otherwise the first one
function setParagraphTabStop(pageRec, elById, preferred = null) {
  const els = getInteractiveParagraphs(pageRec, elById);
  const stop = preferred || els.find((el) => el === document.activeElement) || els[0];
  for (const el of els) el.tabIndex = el === stop ? 0 : -1;
}

function makeParagraphInteractive(pageRec, elById, el) {
  if (el.getAttribute('role') === 'button') return;
  el.setAttribute('role', 'button');
  el.setAttribute('aria-haspopup', 'dialog');
  el.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      el.click();
      return;
    }
    const els = getInteractiveParagraphs(pageRec, elById);
    const idx = els.indexOf(el);
    let target = null;
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') target = els[idx + 1];
    else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') target = els[idx - 1];
    else if (e.key === 'Home') target = els[0];
    else if (e.key === 'End') target = els[els.length - 1];
    if (!target) return;
    e.preventDefault();
    e.stopPropagation();
    setParagraphTabStop(pageRec, elById, target);
    target.focus();
  });
  setParagraphTabStop(pageRec, elById);
}

function openCompareFromClick(e, el, para, translated) {
  // detail is 0 for keyboard and assistive-technology activation. After a pointer click the
  // paragraph gives focus back so the arrow keys keep scrolling the page.
  const viaKeyboard = e.detail === 0;
  if (!viaKeyboard) el.blur();
  toggleComparePopover(el, para, translated, { viaKeyboard });
}

function fitOverlayTypography(el, para, maxHeight, boxWidth) {
  const startScale = para.isHeading ? 0.96 : 0.94;
  const minFs = Math.max(8.5, para.fontSize * 0.60);
  let fs = Math.max(minFs, para.fontSize * startScale);
  const minLh = para.lineCount === 1 ? 1.10 : 1.14;
  let lh = para.lineCount === 1 ? 1.15 : Math.max(1.20, Math.min(1.46, para.avgLineHeightRatio));

  el.style.fontSize = `${fs.toFixed(2)}px`;
  el.style.lineHeight = lh.toFixed(2);
  el.style.maxHeight = '';
  el.classList.remove('is-clipped');

  const fits = () => el.scrollHeight <= maxHeight + 1 && el.scrollWidth <= boxWidth + 2;

  let guard = 0;
  while (!fits() && fs > minFs + 0.15 && guard < 18) {
    fs = Math.max(minFs, fs * 0.92);
    if (lh > minLh) {
      lh = Math.max(minLh, lh - 0.03);
    }
    el.style.fontSize = `${fs.toFixed(2)}px`;
    el.style.lineHeight = lh.toFixed(2);
    guard += 1;
  }

  if (el.scrollHeight > maxHeight + 2) {
    el.style.maxHeight = `${Math.ceil(maxHeight)}px`;
    el.classList.add('is-clipped');
  }
}

function renderParagraphOverlay(pageRec, para, zh) {
  if (!pageRec.overlayLayer || !pageRec.viewport) return;

  const langInfo = resolveTargetLanguage(state.settings);
  const cleanedZh = cleanLatexMathInText(zh);
  const targetLangId = state.settings?.targetLang || 'zh-TW';

  // Final defense: never cover crisp original PDF canvas with an untranslated echo or identical no-op box
  if (isUntranslatedEcho(para.text, cleanedZh, targetLangId) || isOverlayNoOp(para.text, cleanedZh)) {
    const staleEl = pageRec.overlayById.get(para.id);
    if (staleEl) {
      staleEl.remove();
      pageRec.overlayById.delete(para.id);
    }
    return;
  }

  const box = computeOverlayBox(para, pageRec.viewport);

  let el = pageRec.overlayById.get(para.id);
  if (!el) {
    el = document.createElement('div');
    el.className = 'nr-pdf-para';
    el.dataset.paraId = String(para.id);
    el.addEventListener('click', (e) => {
      e.stopPropagation();
      openCompareFromClick(e, el, para, state.translations.get(para.key) || cleanedZh);
    });
    pageRec.overlayLayer.appendChild(el);
    pageRec.overlayById.set(para.id, el);
    makeParagraphInteractive(pageRec, pageRec.overlayById, el);
  }

  const colors = para.colors || { bg: '#ffffff', fg: '#111827', isDarkBg: false };
  el.textContent = cleanedZh;
  el.style.left = `${box.left.toFixed(1)}px`;
  el.style.top = `${box.top.toFixed(1)}px`;
  el.style.width = `${box.width.toFixed(1)}px`;
  el.style.minHeight = `${box.minHeight.toFixed(1)}px`;
  el.style.backgroundColor = colors.bg;
  el.style.color = colors.fg;
  el.style.fontFamily = para.isSerif ? langInfo.serifFontStack : langInfo.sansFontStack;
  el.style.fontWeight = (para.isBold || para.isHeading) ? '700' : '400';
  el.style.textAlign = (para.lineCount === 1 && para.isCentered && (para.isHeading || para.isBold)) ? 'center' : '';
  el.classList.toggle('is-dark-bg', Boolean(colors.isDarkBg));
  el.classList.toggle('is-compact-label', Boolean(para.isCompactLabel));

  if (state.mode !== 'overlay' || dom.pagesContainer.hidden) {
    pageRec.needsOverlayRefit = true;
  } else {
    fitOverlayTypography(el, para, box.maxHeight, box.width);
  }
}

function buildSplitCardSkeleton(pageRec) {
  const body = pageRec.splitBody;
  if (!body) return;
  body.replaceChildren();
  pageRec.splitElById.clear();

  const langInfo = resolveTargetLanguage(state.settings);

  if (pageRec.translatableParagraphs.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'nr-split-empty';
    empty.textContent = pageRec.hasUnreadableFont
      ? '這一頁的文字無法讀取，因此沒有譯文。'
      : '此頁無可翻譯正文段落（可能為圖表、純掃描影像或目標語言內容）。';
    body.appendChild(empty);
    pageRec.splitStatusEl.textContent = pageRec.hasUnreadableFont ? '無法讀取文字' : '無需翻譯';
    return;
  }

  for (const para of pageRec.translatableParagraphs) {
    const pEl = document.createElement(para.isHeading ? 'h3' : 'p');
    pEl.className = 'nr-split-para is-pending';
    if (para.isHeading) pEl.classList.add('is-heading');
    else if (para.isBold) pEl.classList.add('is-bold');
    pEl.style.fontFamily = para.isSerif ? langInfo.serifFontStack : langInfo.sansFontStack;
    pEl.textContent = para.text;
    pEl.addEventListener('click', (e) => {
      e.stopPropagation();
      const translated = state.translations.get(para.key);
      if (translated) {
        openCompareFromClick(e, pEl, para, translated);
      }
    });
    body.appendChild(pEl);
    pageRec.splitElById.set(para.id, pEl);
  }

  pageRec.splitStatusEl.textContent = `待翻譯 0 / ${pageRec.translatableParagraphs.length}`;
}

function updateSplitStatus(pageRec) {
  const total = pageRec.translatableParagraphs.length;
  if (total === 0) return;
  const done = pageRec.translatableParagraphs.filter(isParagraphSettled).length;
  if (done >= total) pageRec.splitStatusEl.textContent = `已完成 ${total} 段`;
  else if (pageRec.translationInFlight) pageRec.splitStatusEl.textContent = `翻譯中 ${done} / ${total}`;
  else pageRec.splitStatusEl.textContent = `${total - done} 段未完成`;
}

function updateSplitParagraph(pageRec, para, zh) {
  const pEl = pageRec.splitElById.get(para.id);
  if (!pEl) return;
  const langInfo = resolveTargetLanguage(state.settings);
  pEl.textContent = cleanLatexMathInText(zh);
  pEl.classList.remove('is-pending');
  if (!para.isHeading) {
    pEl.classList.toggle('is-bold', Boolean(para.isBold));
  }
  pEl.style.fontFamily = para.isSerif ? langInfo.serifFontStack : langInfo.sansFontStack;

  makeParagraphInteractive(pageRec, pageRec.splitElById, pEl);
  updateSplitStatus(pageRec);
}

function applyTranslationToPage(pageRec, key, zh) {
  const matched = pageRec.paragraphsByKey.get(key);
  if (!matched || matched.length === 0) return;

  for (const para of matched) {
    renderParagraphOverlay(pageRec, para, zh);
    updateSplitParagraph(pageRec, para, zh);
  }
}

// ============================================================
// Inline Original-English Compare Popover
// ============================================================
function closeComparePopover() {
  // Hand focus back only if the keyboard opened the panel and focus is still inside it
  const returnFocusTo = state.compareViaKeyboard && dom.comparePopover.contains(document.activeElement)
    ? state.activeCompareAnchor
    : null;
  state.compareViaKeyboard = false;
  dom.comparePopover.hidden = true;
  returnFocusTo?.focus({ preventScroll: true });
  if (state.activeCompareAnchor) {
    state.activeCompareAnchor.classList.remove('is-active-compare');
    state.activeCompareAnchor = null;
  }
  state.activeComparePara = null;
}

function toggleComparePopover(anchorEl, para, translatedText, { viaKeyboard = false } = {}) {
  if (state.activeCompareAnchor === anchorEl && !dom.comparePopover.hidden) {
    closeComparePopover();
    return;
  }

  const cleanedZh = cleanLatexMathInText(translatedText);

  if (state.activeCompareAnchor) {
    state.activeCompareAnchor.classList.remove('is-active-compare');
  }
  state.activeCompareAnchor = anchorEl;
  state.activeComparePara = { orig: para.text, trans: cleanedZh };
  anchorEl.classList.add('is-active-compare');

  const langInfo = resolveTargetLanguage(state.settings);
  dom.compareOrigText.textContent = para.text;
  dom.compareTransText.textContent = cleanedZh;
  dom.compareTransText.style.fontFamily = para.isSerif ? langInfo.serifFontStack : langInfo.sansFontStack;

  dom.comparePopover.hidden = false;

  // Position safely within viewport bounds near the clicked paragraph
  const anchorRect = anchorEl.getBoundingClientRect();
  const popRect = dom.comparePopover.getBoundingClientRect();
  const margin = 12;
  const toolbarBottom = Math.ceil((document.getElementById('toolbar')?.getBoundingClientRect().bottom || 52) + 8);

  let left = anchorRect.left;
  if (left + popRect.width > window.innerWidth - margin) {
    left = window.innerWidth - popRect.width - margin;
  }
  left = Math.max(margin, left);

  let top = anchorRect.bottom + 8;
  if (top + popRect.height > window.innerHeight - margin) {
    const aboveTop = anchorRect.top - popRect.height - 8;
    if (aboveTop >= toolbarBottom) {
      top = aboveTop;
    } else {
      top = Math.max(toolbarBottom, window.innerHeight - popRect.height - margin);
    }
  }

  dom.comparePopover.style.left = `${Math.round(left)}px`;
  dom.comparePopover.style.top = `${Math.round(top)}px`;

  state.compareViaKeyboard = viaKeyboard;
  if (viaKeyboard) dom.comparePopover.focus({ preventScroll: true });
}

// ============================================================
// SSE Streaming Port ('kct-stream') + TRANSLATE_BATCH Fallback
// ============================================================
function cancelAllActiveStreams() {
  for (const [requestId, req] of state.activeStreamRequests.entries()) {
    if (req.timer) clearTimeout(req.timer);
    if (state.streamPort) {
      try {
        state.streamPort.postMessage({ type: 'CANCEL_STREAM', requestId });
      } catch (_) {}
    }
    req.resolve({ cancelled: true });
  }
  state.activeStreamRequests.clear();
}

function handleStreamMessage(msg) {
  if (!msg || typeof msg !== 'object' || !msg.requestId) return;
  const req = state.activeStreamRequests.get(msg.requestId);
  if (!req) return;

  if (req.timer) {
    clearTimeout(req.timer);
    req.timer = setTimeout(() => {
      state.activeStreamRequests.delete(msg.requestId);
      if (state.streamPort) {
        try {
          state.streamPort.postMessage({ type: 'CANCEL_STREAM', requestId: msg.requestId });
        } catch (_) {}
      }
      req.reject({ portFallback: true, error: '串流回應逾時' });
    }, 60000);
  }

  if (msg.type === 'HEARTBEAT') {
    if (msg.stage === 'backoff' && [429, 503, 529].includes(Number(msg.status))) {
      state.slowedUntil = Date.now() + 90000;
      if (Number(msg.status) === 429) {
        rememberRateLimit(state.settings?.baseUrl);
        state.resumesAt = Date.now() + Number(msg.waitMs || 0);
        showLimitCountdown();
      }
    }
    return;
  }

  if (msg.type === 'ITEM') {
    if (req.epoch !== state.translationEpoch) return;
    if (msg.key && typeof msg.zh === 'string' && msg.zh.trim()) {
      req.receivedKeys.add(msg.key);
      req.onItem(msg.key, msg.zh.trim(), Boolean(msg.cached));
    }
    return;
  }

  if (msg.type === 'DONE') {
    if (req.timer) clearTimeout(req.timer);
    state.activeStreamRequests.delete(msg.requestId);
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
    state.activeStreamRequests.delete(msg.requestId);
    req.reject({
      error: msg.error || '串流翻譯失敗',
      errorCode: msg.errorCode || ''
    });
  }
}

function ensureStreamPort() {
  if (state.streamPort) return state.streamPort;
  const port = chrome.runtime.connect({ name: 'kct-stream' });
  port.onMessage.addListener(handleStreamMessage);
  port.onDisconnect.addListener(() => {
    void chrome.runtime.lastError;
    if (state.streamPort === port) {
      state.streamPort = null;
    }
    for (const [reqId, req] of state.activeStreamRequests.entries()) {
      if (req.timer) clearTimeout(req.timer);
      state.activeStreamRequests.delete(reqId);
      req.reject({ portFallback: true, error: '串流連線中斷' });
    }
  });
  state.streamPort = port;
  return port;
}

function sendBatchViaStreamPort(uniqueItems, pageContext, epoch, receivedKeys, onItem) {
  return new Promise((resolve, reject) => {
    let port;
    try {
      port = ensureStreamPort();
    } catch (err) {
      reject({ portFallback: true, error: err?.message || '無法建立串流連線' });
      return;
    }

    const requestId = `pdf_${Date.now()}_${++state.streamReqSeq}`;
    const req = {
      epoch,
      receivedKeys,
      onItem,
      resolve,
      reject,
      timer: setTimeout(() => {
        state.activeStreamRequests.delete(requestId);
        if (state.streamPort) {
          try {
            state.streamPort.postMessage({ type: 'CANCEL_STREAM', requestId });
          } catch (_) {}
        }
        reject({ portFallback: true, error: '串流連線逾時' });
      }, 60000)
    };
    state.activeStreamRequests.set(requestId, req);

    try {
      port.postMessage({
        type: 'TRANSLATE_STREAM',
        requestId,
        items: uniqueItems,
        pageContext
      });
    } catch (err) {
      if (req.timer) clearTimeout(req.timer);
      state.activeStreamRequests.delete(requestId);
      state.streamPort = null;
      reject({ portFallback: true, error: err?.message || '傳送串流訊息失敗' });
    }
  });
}

async function sendBatchViaFallback(uniqueItems, pageContext, epoch, onItem) {
  const response = await chrome.runtime.sendMessage({
    type: 'TRANSLATE_BATCH',
    items: uniqueItems,
    pageContext
  });
  if (epoch !== state.translationEpoch) return;
  if (!response?.ok) {
    const err = new Error(response?.error || '批次翻譯失敗');
    err.errorCode = response?.errorCode || '';
    throw err;
  }
  if (response.fallbackUsed?.label) {
    state.fallbackNotice = `已改用備援 ${response.fallbackUsed.label}`;
  }
  const results = response.results || {};
  for (const item of uniqueItems) {
    const hit = results[item.key];
    if (hit && typeof hit.zh === 'string' && hit.zh.trim()) {
      onItem(item.key, hit.zh.trim(), Boolean(hit.cached));
    }
  }
  return { ok: true, fallbackUsed: response.fallbackUsed || null };
}

async function translatePageParagraphs(pageRec, epoch) {
  if (epoch !== state.translationEpoch) return;
  if (pageRec.translationInFlight || pageRec.translatedEpoch === epoch) return;

  const targetLangId = state.settings?.targetLang || 'zh-TW';
  const viewportWidth = pageRec.viewport?.width || 800;

  // Filter paragraphs for current target language
  const translatable = pageRec.allParagraphs.filter((para) =>
    shouldTranslatePdfText(para.text, targetLangId, {
      isHeading: para.isHeading,
      isMono: para.isMono,
      lineCount: para.lineCount,
      widthRatio: para.w / Math.max(1, viewportWidth),
      mathFontRatio: para.mathFontRatio,
      isCentered: para.isCentered,
      endsWithEqNum: para.endsWithEqNum
    })
  );

  pageRec.translatableParagraphs = translatable;
  pageRec.paragraphsByKey.clear();
  for (const para of translatable) {
    if (!pageRec.paragraphsByKey.has(para.key)) {
      pageRec.paragraphsByKey.set(para.key, []);
    }
    pageRec.paragraphsByKey.get(para.key).push(para);
  }

  buildSplitCardSkeleton(pageRec);

  if (translatable.length === 0) {
    pageRec.translatedEpoch = epoch;
    updateStatusBadge();
    return;
  }

  updateStatusBadge();

  // Immediately paint any paragraphs already in memory from another page or zoom
  const uncachedByKey = new Map();
  const reqKeyToParaKey = new Map();
  for (const para of translatable) {
    const existing = state.translations.get(para.key);
    if (existing) {
      applyTranslationToPage(pageRec, para.key, existing);
      continue;
    }
    if (state.skippedEchoKeys.has(para.key)) {
      const pEl = pageRec.splitElById.get(para.id);
      if (pEl) pEl.classList.remove('is-pending');
      continue;
    }
    const protectedRes = protectInlineMath(para.text);
    para.mathPlaceholders = protectedRes.placeholders;
    if (protectedRes.placeholders.size > 0) {
      state.mathPlaceholdersByKey.set(para.key, protectedRes.placeholders);
    }
    if (!uncachedByKey.has(para.key)) {
      const reqKey = protectedRes.placeholders.size > 0
        ? `${para.key}_m${hashText(protectedRes.text)}`
        : para.key;
      reqKeyToParaKey.set(reqKey, para.key);
      uncachedByKey.set(para.key, {
        key: reqKey,
        text: protectedRes.text,
        kind: 'block'
      });
    }
  }

  const toRequest = Array.from(uncachedByKey.values());
  if (toRequest.length === 0) {
    pageRec.translatedEpoch = epoch;
    updateSplitStatus(pageRec);
    updateStatusBadge();
    return;
  }

  const runSeq = (pageRec.translationRunSeq || 0) + 1;
  pageRec.translationRunSeq = runSeq;
  pageRec.translationInFlight = true;
  pageRec.failedEpoch = -1;
  state.lastError = '';
  state.lastErrorCode = '';
  state.lastErrorRetryable = false;
  state.fallbackNotice = '';
  updateStatusBadge();
  updateSplitStatus(pageRec);

  const pageContext = getPageContext();
  const useStream = state.settings?.streamTranslation !== false;

  const markEchoSettledOnPages = (key) => {
    for (const p of state.pages.values()) {
      const matched = p.paragraphsByKey.get(key);
      if (!matched) continue;
      for (const mp of matched) {
        const sEl = p.splitElById.get(mp.id);
        if (sEl) sEl.classList.remove('is-pending');
      }
      updateSplitStatus(p);
    }
  };

  const onItemArrived = (reqKey, zh, cached) => {
    if (epoch !== state.translationEpoch) return;
    const key = reqKeyToParaKey.get(reqKey) || reqKey;
    let samplePara = pageRec.paragraphsByKey.get(key)?.[0] || null;
    if (!samplePara) {
      for (const otherPage of state.pages.values()) {
        const hit = otherPage.paragraphsByKey.get(key)?.[0];
        if (hit) {
          samplePara = hit;
          break;
        }
      }
    }
    const placeholders = state.mathPlaceholdersByKey.get(key) || samplePara?.mathPlaceholders;
    const restored = restoreMathPlaceholders(zh, placeholders);
    const cleanZh = cleanLatexMathInText(restored);
    if (samplePara && isUntranslatedEcho(samplePara.text, cleanZh, targetLangId)) {
      state.skippedEchoKeys.add(key);
      markEchoSettledOnPages(key);
      updateStatusBadge();
      return;
    }
    state.translations.set(key, cleanZh);
    if (cached) state.cachedKeys.add(key);
    applyTranslationToPage(pageRec, key, cleanZh);
    // Also propagate to any other already-rendered page sharing the exact same header/paragraph key
    for (const otherPage of state.pages.values()) {
      if (otherPage !== pageRec && otherPage.paragraphsByKey.has(key)) {
        applyTranslationToPage(otherPage, key, cleanZh);
      }
    }
    updateStatusBadge();
  };

  let allSucceeded = true;

  try {
    await translateInParallel(toRequest, async (batch) => {
      if (epoch !== state.translationEpoch) return false;
      const receivedKeys = new Set();

      if (useStream) {
        let needFallback = false;
        try {
          const res = await sendBatchViaStreamPort(batch, pageContext, epoch, receivedKeys, onItemArrived);
          if (res?.cancelled || epoch !== state.translationEpoch) return false;
          if (res?.fallbackUsed?.label) {
            state.fallbackNotice = `已改用備援 ${res.fallbackUsed.label}`;
          }
        } catch (err) {
          if (epoch !== state.translationEpoch) return false;
          if (err?.portFallback) {
            needFallback = true;
          } else {
            state.lastError = err?.error || err?.message || '串流翻譯失敗';
            state.lastErrorCode = err?.errorCode || '';
            state.lastErrorRetryable = Boolean(
              typeof formatApiError === 'function' &&
              formatApiError(state.lastError, 0, state.lastErrorCode).retryable
            );
            allSucceeded = false;
            if (state.lastErrorCode === 'NO_API_KEY') return false;
          }
        }

        if (needFallback && epoch === state.translationEpoch) {
          const remaining = batch.filter((it) => !receivedKeys.has(it.key));
          if (remaining.length > 0) {
            try {
              const fbRes = await sendBatchViaFallback(remaining, pageContext, epoch, onItemArrived);
              if (fbRes?.fallbackUsed?.label) {
                state.fallbackNotice = `已改用備援 ${fbRes.fallbackUsed.label}`;
              }
            } catch (fbErr) {
              state.lastError = fbErr?.message || '翻譯請求失敗';
              state.lastErrorCode = fbErr?.errorCode || '';
              state.lastErrorRetryable = Boolean(
                typeof formatApiError === 'function' &&
                formatApiError(state.lastError, 0, state.lastErrorCode).retryable
              );
              allSucceeded = false;
              if (state.lastErrorCode === 'NO_API_KEY') return false;
            }
          }
        }
      } else {
        try {
          const fbRes = await sendBatchViaFallback(batch, pageContext, epoch, onItemArrived);
          if (fbRes?.fallbackUsed?.label) {
            state.fallbackNotice = `已改用備援 ${fbRes.fallbackUsed.label}`;
          }
        } catch (err) {
          state.lastError = err?.message || '翻譯請求失敗';
          state.lastErrorCode = err?.errorCode || '';
          state.lastErrorRetryable = Boolean(
            typeof formatApiError === 'function' &&
            formatApiError(state.lastError, 0, state.lastErrorCode).retryable
          );
          allSucceeded = false;
          if (state.lastErrorCode === 'NO_API_KEY') return false;
        }
      }
      return true;
    }, {
      baseUrl: state.settings?.baseUrl,
      getLimit: () => (Date.now() < state.slowedUntil ? 1 : Math.min(4, getMaxParallelRequests(state.settings?.baseUrl))),
      isSlowed: () => Date.now() < state.slowedUntil,
      maxCount: Math.max(1, Number(state.settings?.batchSize || 20)),
      maxChars: Math.max(800, Number(state.settings?.maxBatchChars || 5500))
    });
    if (epoch !== state.translationEpoch) return;

    // Also set when the model left paragraphs out: they show as unfinished and are only
    // requested again from the retry button, never by scrolling or zooming.
    if (epoch === state.translationEpoch) {
      if (allSucceeded) pageRec.translatedEpoch = epoch;
      else pageRec.failedEpoch = epoch;
    }
  } finally {
    if (pageRec.translationRunSeq === runSeq) {
      pageRec.translationInFlight = false;
      updateSplitStatus(pageRec);
    }
    updateStatusBadge();
  }
}

// ============================================================
// Per-Page Lazy Canvas Rendering & Geometry Extraction
// ============================================================
function cancelPageRender(pageRec) {
  if (!pageRec) return;
  pageRec.renderSeq = (pageRec.renderSeq || 0) + 1;
  if (pageRec.renderTask) {
    const task = pageRec.renderTask;
    pageRec.renderTask = null;
    try {
      task.cancel();
    } catch (_) {}
  }
}

// True when the page uses a font pdf.js could not load, e.g. a non-embedded CJK font whose
// character map is not bundled. pdf.js then silently draws nothing and extracts no text.
async function pageUsesUnreadableFont(pdfPage) {
  const broken = new Set();
  for (const [name, data] of pdfPage.commonObjs || []) {
    if (typeof data === 'string') broken.add(name); // an error message instead of a font
  }
  if (broken.size === 0) return false;
  const ops = await pdfPage.getOperatorList();
  return ops.fnArray.some((fn, i) => fn === pdfjsLib.OPS.setFont && broken.has(ops.argsArray[i]?.[0]));
}

async function renderAndTranslatePage(pageNum, { forceCanvas = false } = {}) {
  const pageRec = state.pages.get(pageNum);
  const pdfDoc = state.pdfDoc;
  if (!pageRec || !pdfDoc) return;

  const loadToken = state.docLoadToken;
  let targetScale = (pageRec.baseFitScale || state.baseFitScale) * state.zoom;

  const needsCanvas = forceCanvas || !pageRec.rendered || Math.abs(pageRec.renderedScale - targetScale) > 0.005;

  if (needsCanvas) {
    const renderSeq = (pageRec.renderSeq || 0) + 1;
    pageRec.renderSeq = renderSeq;

    if (pageRec.renderTask) {
      const prevTask = pageRec.renderTask;
      pageRec.renderTask = null;
      try {
        prevTask.cancel();
        await prevTask.promise.catch(() => {});
      } catch (_) {}
      if (renderSeq !== pageRec.renderSeq || loadToken !== state.docLoadToken) return;
    }

    let activeRenderTask = null;
    try {
      const pdfPage = await pdfDoc.getPage(pageNum);
      if (renderSeq !== pageRec.renderSeq || loadToken !== state.docLoadToken) return;

      // Guard again right before touching canvas in case another renderTask started during getPage()
      if (pageRec.renderTask) {
        const prevTask = pageRec.renderTask;
        pageRec.renderTask = null;
        try {
          prevTask.cancel();
          await prevTask.promise.catch(() => {});
        } catch (_) {}
        if (renderSeq !== pageRec.renderSeq || loadToken !== state.docLoadToken) return;
      }

      const baseVp = pdfPage.getViewport({ scale: 1.0 });
      pageRec.baseWidth = baseVp.width;
      pageRec.baseHeight = baseVp.height;
      pageRec.baseFitScale = computePageBaseFitScale(baseVp.width, state.mode);
      targetScale = pageRec.baseFitScale * state.zoom;

      const viewport = pdfPage.getViewport({ scale: targetScale });
      const dpr = Math.min(window.devicePixelRatio || 1, 2.5);

      pageRec.sheetEl.style.width = `${viewport.width}px`;
      pageRec.sheetEl.style.height = `${viewport.height}px`;

      const canvas = pageRec.canvasEl;
      state.canvasPages.add(pageRec);
      canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
      canvas.height = Math.max(1, Math.floor(viewport.height * dpr));
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;

      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      activeRenderTask = pdfPage.render({
        canvasContext: ctx,
        viewport
      });
      pageRec.renderTask = activeRenderTask;

      await activeRenderTask.promise;
      if (renderSeq !== pageRec.renderSeq || loadToken !== state.docLoadToken) return;
      pageRec.renderTask = null;
      pageRec.viewport = viewport;
      pageRec.loaderEl.hidden = true;

      // Capture page canvas pixels ONCE per page instead of 1000+ per-pixel getImageData readbacks
      let pageImageData = null;
      try {
        pageImageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      } catch (_) {}

      // Extract (or re-extract at new scale) text geometry & sample perimeter background pixels
      const textContent = await pdfPage.getTextContent();
      const hasUnreadableFont = await pageUsesUnreadableFont(pdfPage);
      if (renderSeq !== pageRec.renderSeq || loadToken !== state.docLoadToken) return;

      const paragraphs = extractPdfParagraphs(textContent, viewport, {
        commonObjs: pdfPage.commonObjs,
        transformFn: pdfjsLib.Util.transform,
        hashFn: hashText
      });
      for (let i = 0; i < paragraphs.length; i++) {
        paragraphs[i].id = `p${pageNum}_${i}`;
        paragraphs[i].colors = sampleParagraphColors(
          pageImageData,
          paragraphs[i],
          viewport.width,
          viewport.height,
          canvas.width,
          canvas.height
        );
      }
      refineMaxHeightWithCanvasInk(
        pageImageData,
        paragraphs,
        viewport.width,
        viewport.height,
        canvas.width,
        canvas.height
      );

      pageRec.allParagraphs = paragraphs;
      // Only now: a concurrent call must not treat the page as ready before its text is known
      pageRec.rendered = true;
      pageRec.renderedScale = targetScale;
      pageRec.hasUnreadableFont = hasUnreadableFont;
      pageRec.fontNoticeEl.hidden = !(hasUnreadableFont && paragraphs.length === 0);
      if (hasUnreadableFont && paragraphs.length > 0 && !state.fontNoticeShown) {
        state.fontNoticeShown = true;
        showNotice('這份 PDF 有部分字型無法讀取，少數文字可能沒有顯示或翻譯。');
      }

      const focusedParaId = pageRec.overlayLayer.contains(document.activeElement)
        ? document.activeElement.dataset.paraId
        : '';
      pageRec.overlayLayer.replaceChildren();
      pageRec.overlayById.clear();

      // If this page already started or finished translating for the current epoch (e.g. zoom re-render),
      // rebuild key index with new-scale paragraphs and repaint any existing translations immediately.
      if (pageRec.translatedEpoch === state.translationEpoch || pageRec.translationInFlight) {
        const targetLangId = state.settings?.targetLang || 'zh-TW';
        pageRec.translatableParagraphs = paragraphs.filter((para) =>
          shouldTranslatePdfText(para.text, targetLangId, {
            isHeading: para.isHeading,
            isMono: para.isMono,
            lineCount: para.lineCount,
            widthRatio: para.w / Math.max(1, viewport.width),
            mathFontRatio: para.mathFontRatio,
            isCentered: para.isCentered,
            endsWithEqNum: para.endsWithEqNum
          })
        );
        pageRec.paragraphsByKey.clear();
        for (const para of pageRec.translatableParagraphs) {
          if (!pageRec.paragraphsByKey.has(para.key)) {
            pageRec.paragraphsByKey.set(para.key, []);
          }
          pageRec.paragraphsByKey.get(para.key).push(para);
          para.mathPlaceholders = state.mathPlaceholdersByKey.get(para.key) || protectInlineMath(para.text).placeholders;
          const zh = state.translations.get(para.key);
          if (zh) {
            renderParagraphOverlay(pageRec, para, zh);
          }
        }
        const refocusEl = focusedParaId ? pageRec.overlayById.get(focusedParaId) : null;
        if (refocusEl) {
          setParagraphTabStop(pageRec, pageRec.overlayById, refocusEl);
          refocusEl.focus({ preventScroll: true });
        }
        updateSplitStatus(pageRec);
        updateStatusBadge();
        return;
      }
    } catch (err) {
      if (err?.name === 'RenderingCancelledException' || renderSeq !== pageRec.renderSeq || loadToken !== state.docLoadToken) {
        return;
      }
      console.warn(`[NativeRead PDF] Render page ${pageNum} error:`, err);
      return;
    } finally {
      if (activeRenderTask && pageRec.renderTask === activeRenderTask) {
        pageRec.renderTask = null;
      }
    }
  }

  // Trigger lazy streaming translation for this page
  await translatePageParagraphs(pageRec, state.translationEpoch);
}

// ============================================================
// Document Shell Creation & Observers
// ============================================================
function disconnectObservers() {
  if (state.renderObserver) {
    state.renderObserver.disconnect();
    state.renderObserver = null;
  }
  if (state.pageTrackRaf) {
    cancelAnimationFrame(state.pageTrackRaf);
    state.pageTrackRaf = 0;
  }
}

function buildPageShells(numPages, defaultWidth, defaultHeight) {
  dom.pagesContainer.replaceChildren();
  state.pages.clear();
  state.canvasPages.clear();

  const cssW = Math.round(defaultWidth * state.baseFitScale * state.zoom);
  const cssH = Math.round(defaultHeight * state.baseFitScale * state.zoom);

  const frag = document.createDocumentFragment();

  for (let pageNum = 1; pageNum <= numPages; pageNum++) {
    const row = document.createElement('section');
    row.className = 'nr-page-row';
    row.dataset.pageNum = String(pageNum);

    // Left column: Canvas + Overlay
    const canvasCol = document.createElement('div');
    canvasCol.className = 'nr-page-canvas-col';

    const sheet = document.createElement('div');
    sheet.className = 'nr-page-sheet';
    sheet.style.width = `${cssW}px`;
    sheet.style.height = `${cssH}px`;

    const canvas = document.createElement('canvas');
    canvas.className = 'nr-pdf-canvas';

    const overlayLayer = document.createElement('div');
    overlayLayer.className = 'nr-overlay-layer';

    const loader = document.createElement('div');
    loader.className = 'nr-page-loader';
    loader.textContent = `第 ${pageNum} 頁載入中...`;

    const badge = document.createElement('div');
    badge.className = 'nr-page-num-badge';
    badge.textContent = `P. ${pageNum}`;

    const fontNotice = document.createElement('div');
    fontNotice.className = 'nr-page-notice';
    fontNotice.hidden = true;
    const fontNoticeTitle = document.createElement('strong');
    fontNoticeTitle.textContent = '這一頁的文字無法顯示';
    const fontNoticeText = document.createElement('p');
    fontNoticeText.textContent = '這份 PDF 沒有附上字型，閱讀器也缺少對應的字型資料，因此無法翻譯。請用瀏覽器直接開啟閱讀，或換一份已內嵌字型的 PDF。';
    fontNotice.append(fontNoticeTitle, fontNoticeText);

    sheet.append(canvas, overlayLayer, loader, fontNotice, badge);
    canvasCol.appendChild(sheet);

    // Right column: Split-view translated card
    const splitCol = document.createElement('div');
    splitCol.className = 'nr-page-split-col';

    const splitCard = document.createElement('article');
    splitCard.className = 'nr-split-card';

    const splitHeader = document.createElement('div');
    splitHeader.className = 'nr-split-card-header';

    const splitTitle = document.createElement('span');
    splitTitle.textContent = `第 ${pageNum} 頁 · 譯文`;

    const splitStatus = document.createElement('span');
    splitStatus.className = 'nr-split-page-status';
    splitStatus.textContent = '等待捲動至此頁...';

    splitHeader.append(splitTitle, splitStatus);

    const splitBody = document.createElement('div');
    splitBody.className = 'nr-split-card-body';

    splitCard.append(splitHeader, splitBody);
    splitCol.appendChild(splitCard);

    row.append(canvasCol, splitCol);
    frag.appendChild(row);

    state.pages.set(pageNum, {
      pageNum,
      rowEl: row,
      sheetEl: sheet,
      canvasEl: canvas,
      overlayLayer,
      loaderEl: loader,
      fontNoticeEl: fontNotice,
      hasUnreadableFont: false,
      splitBody,
      splitStatusEl: splitStatus,
      baseWidth: defaultWidth,
      baseHeight: defaultHeight,
      baseFitScale: state.baseFitScale,
      rendered: false,
      renderedScale: 0,
      renderTask: null,
      viewport: null,
      allParagraphs: [],
      translatableParagraphs: [],
      paragraphsByKey: new Map(),
      overlayById: new Map(),
      splitElById: new Map(),
      translatedEpoch: -1,
      failedEpoch: -1,
      translationInFlight: false,
      isVisible: false
    });
  }

  dom.pagesContainer.appendChild(frag);
}

function setupObservers() {
  disconnectObservers();

  state.renderObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const pageNum = Number(entry.target.dataset.pageNum);
        const pageRec = state.pages.get(pageNum);
        if (!pageRec) continue;
        pageRec.isVisible = entry.isIntersecting;
        if (entry.isIntersecting) {
          renderAndTranslatePage(pageNum);
        } else if (!pageRec.rendered && pageRec.renderTask) {
          cancelPageRender(pageRec);
        }
      }
    },
    { rootMargin: '500px 0px', threshold: 0.01 }
  );

  for (const pageRec of state.pages.values()) {
    state.renderObserver.observe(pageRec.rowEl);
  }
  scheduleSyncCurrentPage();
}

// ============================================================
// PDF Loading (URL + Local File)
// ============================================================
function hasPdfMagicHeader(uint8) {
  const limit = Math.min(uint8.length, 1024);
  for (let i = 0; i <= limit - 5; i++) {
    if (
      uint8[i] === 0x25 && // %
      uint8[i + 1] === 0x50 && // P
      uint8[i + 2] === 0x44 && // D
      uint8[i + 3] === 0x46 && // F
      uint8[i + 4] === 0x2d // -
    ) {
      return true;
    }
  }
  return false;
}

function deriveFilenameFromUrl(urlStr) {
  try {
    const parsed = new URL(urlStr);
    const gId = parsed.searchParams.get('id');
    if (gId && (parsed.hostname.includes('drive.google.com') || parsed.hostname.includes('docs.google.com'))) {
      return `GoogleDrive_${gId.slice(0, 8)}.pdf`;
    }
    const seg = decodeURIComponent(parsed.pathname.split('/').filter(Boolean).pop() || '');
    return seg || parsed.hostname;
  } catch (_) {
    return 'PDF Document';
  }
}

async function closeCurrentDocument() {
  state.translationEpoch += 1;
  cancelAllActiveStreams();
  disconnectObservers();
  closeComparePopover();

  for (const pageRec of state.pages.values()) {
    cancelPageRender(pageRec);
  }
  state.pages.clear();
  state.canvasPages.clear();
  state.readingAnchor = null;
  state.fontNoticeShown = false;
  dom.pagesContainer.replaceChildren();

  state.translations.clear();
  state.mathPlaceholdersByKey.clear();
  state.skippedEchoKeys.clear();
  state.cachedKeys.clear();
  state.totalParagraphs = 0;
  state.translatedParagraphs = 0;
  state.lastError = '';
  state.lastErrorCode = '';
  state.lastErrorRetryable = false;
  state.fallbackNotice = '';

  const previousDoc = state.pdfDoc;
  state.pdfDoc = null;
  try {
    await previousDoc?.destroy();
  } catch (_) {}
}

function showPasswordPrompt(fileName, updatePassword, isWrongPassword) {
  state.submitPassword = updatePassword;
  dom.passwordFile.textContent = fileName;
  dom.passwordError.textContent = isWrongPassword ? '密碼不正確，請再試一次。' : '';
  dom.passwordError.hidden = !isWrongPassword;
  dom.passwordInput.setAttribute('aria-invalid', isWrongPassword ? 'true' : 'false');
  dom.passwordInput.value = '';
  showStage('password');
  dom.passwordInput.focus();
}

function describeOpenError(err) {
  if (err?.name === 'PasswordException') return '這份 PDF 有密碼保護，需要正確的密碼才能開啟。';
  if (err?.name === 'InvalidPDFException') return '檔案已損毀或不完整，請重新下載後再開啟。';
  if (err?.name === 'NotPdfError') return '這不是有效的 PDF，原網站也可能需要先登入。';
  return '檔案可能已損毀，或使用了不支援的格式。';
}

// The document on screen is closed only once the new one has opened, so a damaged or
// password-protected file never costs the reader their place.
async function openPdfFromArrayBuffer(arrayBuffer, { title, host, sourceUrl = '' }) {
  const loadToken = ++state.docLoadToken;
  const nextTitle = title || 'PDF Document';

  showStage('loading');
  dom.loadingTitle.textContent = '正在解析 PDF 文件...';
  dom.loadingSub.textContent = nextTitle;

  try {
    const bytes = new Uint8Array(arrayBuffer);
    if (!hasPdfMagicHeader(bytes)) {
      const notPdf = new Error('Missing PDF header');
      notPdf.name = 'NotPdfError';
      throw notPdf;
    }

    const loadingTask = pdfjsLib.getDocument({
      data: bytes,
      isEvalSupported: false,
      // Chinese, Japanese and Korean PDFs often rely on character maps and fonts they do not embed.
      cMapUrl: chrome.runtime.getURL('vendor/pdfjs/cmaps/'),
      cMapPacked: true,
      standardFontDataUrl: chrome.runtime.getURL('vendor/pdfjs/standard_fonts/')
    });
    state.loadingTask = loadingTask;
    loadingTask.onPassword = (updatePassword, reason) => {
      if (loadToken !== state.docLoadToken) return;
      showPasswordPrompt(nextTitle, updatePassword, reason === pdfjsLib.PasswordResponses.INCORRECT_PASSWORD);
    };
    let pdfDoc;
    try {
      pdfDoc = await loadingTask.promise;
    } finally {
      if (state.loadingTask === loadingTask) {
        state.loadingTask = null;
        state.submitPassword = null;
      }
    }
    if (loadToken === state.docLoadToken) await closeCurrentDocument();
    if (loadToken !== state.docLoadToken) {
      pdfDoc.destroy().catch(() => {});
      return;
    }

    state.docTitle = nextTitle;
    state.docHost = host || 'local-pdf';
    state.sourceUrl = sourceUrl;
    dom.docTitle.textContent = nextTitle;
    dom.docTitle.title = nextTitle;
    document.title = `${nextTitle} · NativeRead PDF`;

    state.pdfDoc = pdfDoc;
    state.numPages = pdfDoc.numPages;
    state.appliedSettings = snapshotPdfRenderSettings(state.settings);
    state.pendingVisibilitySync = false;

    // Extract PDF metadata title if available
    try {
      const meta = await pdfDoc.getMetadata();
      const metaTitle = String(meta?.info?.Title || '').trim();
      if (metaTitle && metaTitle.length >= 3 && metaTitle.length <= 160) {
        state.docTitle = metaTitle;
        dom.docTitle.textContent = metaTitle;
        dom.docTitle.title = metaTitle;
        document.title = `${metaTitle} · NativeRead PDF`;
      }
    } catch (_) {}

    // Measure page 1 to compute comfortable 100% fit-width scale
    const firstPage = await pdfDoc.getPage(1);
    if (loadToken !== state.docLoadToken) return;

    const baseViewport = firstPage.getViewport({ scale: 1.0 });
    state.defaultPageWidth = baseViewport.width;
    state.defaultPageHeight = baseViewport.height;
    state.baseFitScale = computePageBaseFitScale(baseViewport.width, state.mode);
    state.zoom = 1.0;
    updateZoomUI();

    buildPageShells(pdfDoc.numPages, baseViewport.width, baseViewport.height);
    showStage('pages');
    updatePageIndicator(1);
    updateStatusBadge();
    setupObservers();
    window.scrollTo({ top: 0, behavior: 'instant' });
    syncCurrentPageFromViewport();
  } catch (err) {
    if (loadToken !== state.docLoadToken) return;
    console.error('[NativeRead PDF] Failed to open PDF:', err);
    showError(
      '無法開啟這份 PDF',
      describeOpenError(err),
      Boolean(sourceUrl)
    );
  }
}

function showError(title, detail, canRetryUrl, { canOpenSource = false } = {}) {
  showStage('error');
  dom.errorTitle.textContent = title;
  dom.errorDetail.textContent = detail;
  dom.retryUrlBtn.hidden = !canRetryUrl;
  if (dom.openSourceUrlBtn) {
    dom.openSourceUrlBtn.hidden = !(canOpenSource && /^https?:\/\//i.test(state.sourceUrl || ''));
  }
  dom.backToDocBtn.hidden = !state.pdfDoc;
  dom.pageIndicator.hidden = true;
  updateStatusBadge();
}

function returnToDocument() {
  if (!state.pdfDoc) return;
  showStage('pages');
  refitPendingOverlays();
  updatePageIndicator(state.currentPage);
  restoreReadingAnchor(state.readingAnchor);
  updateStatusBadge();
}

function cancelPasswordPrompt() {
  const canRetryUrl = /^https?:\/\//i.test(state.sourceUrl || '');
  state.docLoadToken += 1;
  abortActiveFetch();
  if (state.pdfDoc) {
    returnToDocument();
    return;
  }
  showError('這份 PDF 需要密碼', '還沒有輸入密碼，因此無法開啟。', canRetryUrl);
}

function abortActiveFetch() {
  if (state.activeFetchController) {
    try {
      state.activeFetchController.abort();
    } catch (_) {}
    state.activeFetchController = null;
  }
  if (state.activePdfFetchPort) {
    try {
      state.activePdfFetchPort.disconnect();
    } catch (_) {}
    state.activePdfFetchPort = null;
  }
  if (state.loadingTask) {
    const task = state.loadingTask;
    state.loadingTask = null;
    task.destroy().catch(() => {});
  }
  state.submitPassword = null;
  dom.passwordInput.value = '';
}

const MAX_REMOTE_PDF_BYTES = 100 * 1024 * 1024;

function fetchPdfViaPort(type, payload, signal, onProgress = null) {
  if (typeof chrome?.runtime?.connect !== 'function') {
    return Promise.resolve({ ok: false, authRequired: false, reason: 'NO_RUNTIME_CONNECT' });
  }
  if (signal?.aborted) {
    return Promise.resolve({ ok: false, aborted: true, authRequired: false, reason: 'ABORTED' });
  }

  return new Promise((resolve) => {
    let settled = false;
    let assembled = null;
    let totalBytes = 0;
    let writeOffset = 0;
    let transferFinalUrl = payload?.url || '';
    const requestId = `pdf_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

    let port = null;
    const cleanup = () => {
      if (signal) signal.removeEventListener('abort', onAbort);
      if (port && state.activePdfFetchPort === port) {
        state.activePdfFetchPort = null;
      }
      if (port) {
        try { port.disconnect(); } catch (_) {}
      }
    };
    const finish = (res) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(res);
    };
    const onAbort = () => {
      finish({ ok: false, aborted: true, authRequired: false, reason: 'ABORTED' });
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });

    try {
      port = chrome.runtime.connect({ name: 'kct-pdf-fetch' });
      state.activePdfFetchPort = port;
    } catch (err) {
      finish({ ok: false, authRequired: false, reason: err?.message || 'PORT_CONNECT_FAILED' });
      return;
    }

    port.onDisconnect.addListener(() => {
      void chrome.runtime.lastError;
      finish({ ok: false, authRequired: false, reason: 'PORT_DISCONNECTED' });
    });

    port.onMessage.addListener((msg) => {
      if (!msg || typeof msg !== 'object' || msg.requestId !== requestId) return;
      if (msg.type === 'PDF_META') {
        const size = Number(msg.totalBytes || 0);
        if (!Number.isFinite(size) || size <= 0 || size > MAX_REMOTE_PDF_BYTES) {
          finish({
            ok: false,
            authRequired: false,
            tooLarge: size > MAX_REMOTE_PDF_BYTES,
            reason: size > MAX_REMOTE_PDF_BYTES ? 'TOO_LARGE' : 'INVALID_PDF_SIZE'
          });
          return;
        }
        totalBytes = size;
        assembled = new Uint8Array(totalBytes);
        writeOffset = 0;
        if (msg.finalUrl) transferFinalUrl = msg.finalUrl;
      } else if (msg.type === 'PDF_CHUNK') {
        if (!assembled) {
          finish({ ok: false, authRequired: false, reason: 'MISSING_META' });
          return;
        }
        try {
          const raw = atob(msg.data || '');
          const len = raw.length;
          if (writeOffset + len > assembled.length) {
            finish({ ok: false, authRequired: false, reason: 'CHUNK_OVERFLOW' });
            return;
          }
          for (let i = 0; i < len; i++) {
            assembled[writeOffset + i] = raw.charCodeAt(i);
          }
          writeOffset += len;
          onProgress?.(writeOffset, totalBytes);
        } catch (decodeErr) {
          finish({ ok: false, authRequired: false, reason: decodeErr?.message || 'CHUNK_DECODE_FAILED' });
        }
      } else if (msg.type === 'PDF_END') {
        if (!assembled || writeOffset <= 0) {
          finish({ ok: false, authRequired: false, reason: 'EMPTY_TRANSFER' });
          return;
        }
        const finalBytes = writeOffset === assembled.length ? assembled : assembled.subarray(0, writeOffset);
        if (!hasPdfMagicHeader(finalBytes)) {
          finish({ ok: false, authRequired: false, isHtml: true, reason: 'NON_PDF_TRANSFER' });
          return;
        }
        finish({
          ok: true,
          buffer: finalBytes.slice().buffer,
          finalUrl: transferFinalUrl || payload?.url || ''
        });
      } else if (msg.type === 'PDF_AUTH_REQUIRED') {
        finish({
          ok: false,
          authRequired: true,
          status: Number(msg.status || 403),
          finalUrl: msg.finalUrl || payload?.url || '',
          reason: msg.reason || 'AUTH_REQUIRED'
        });
      } else if (msg.type === 'PDF_FALLBACK') {
        finish({
          ok: false,
          authRequired: false,
          status: Number(msg.status || 0),
          isHtml: Boolean(msg.isHtml),
          tooLarge: Boolean(msg.tooLarge),
          finalUrl: msg.finalUrl || payload?.url || '',
          reason: msg.reason || 'FALLBACK'
        });
      }
    });

    try {
      port.postMessage({ type, requestId, ...payload });
    } catch (postErr) {
      finish({ ok: false, authRequired: false, reason: postErr?.message || 'PORT_POST_FAILED' });
    }
  });
}

// Returns null once the body exceeds the size limit
async function readBodyWithProgress(resp, expectedBytes, onProgress) {
  const reader = resp.body.getReader();
  const chunks = [];
  let loaded = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    loaded += value.byteLength;
    if (loaded > MAX_REMOTE_PDF_BYTES) {
      reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
    onProgress?.(loaded, expectedBytes);
  }
  const bytes = new Uint8Array(loaded);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

async function fetchDirectRemotePdf(url, signal, onProgress = null) {
  const attempts = ['include', 'omit'];
  let lastResult = { ok: false, status: 0, isHtml: false, tooLarge: false, error: '' };
  for (const creds of attempts) {
    if (signal?.aborted) {
      return { ...lastResult, aborted: true };
    }
    try {
      const fetchOpts = {
        credentials: creds,
        signal
      };
      if (creds === 'include') {
        fetchOpts.headers = { Accept: 'application/pdf,application/octet-stream,*/*' };
      }
      const resp = await fetch(url, fetchOpts);
      if (!resp.ok) {
        lastResult = {
          ok: false,
          status: resp.status,
          isHtml: false,
          tooLarge: false,
          finalUrl: resp.url || url,
          error: `HTTP ${resp.status} ${resp.statusText || ''}`.trim()
        };
        if (resp.status !== 401 && resp.status !== 403) {
          return lastResult;
        }
        continue;
      }
      const contentLen = Number(resp.headers.get('Content-Length') || 0);
      if (contentLen > MAX_REMOTE_PDF_BYTES) {
        return {
          ok: false,
          status: resp.status,
          isHtml: false,
          tooLarge: true,
          error: 'PDF 檔案超過 100 MB 上限，請下載後拆分再載入'
        };
      }
      const u8 = await readBodyWithProgress(resp, contentLen, onProgress);
      if (!u8) {
        return {
          ok: false,
          status: resp.status,
          isHtml: false,
          tooLarge: true,
          error: 'PDF 檔案超過 100 MB 上限，請下載後拆分再載入'
        };
      }
      if (!hasPdfMagicHeader(u8)) {
        lastResult = {
          ok: false,
          status: resp.status,
          isHtml: true,
          tooLarge: false,
          finalUrl: resp.url || url,
          error: '網站回傳非 PDF 內容（可能需要登入或驗證）'
        };
        continue;
      }
      return { ok: true, buffer: u8.buffer, finalUrl: resp.url || url };
    } catch (err) {
      if (signal?.aborted) {
        return { ok: false, aborted: true, status: 0, isHtml: false, tooLarge: false, error: 'AbortError' };
      }
      lastResult = {
        ok: false,
        status: 0,
        isHtml: false,
        tooLarge: false,
        networkErr: true,
        error: err?.message || '網路連線失敗'
      };
    }
  }
  return lastResult;
}

async function loadPdfFromUrl(rawUrl, { sourceTabId = null } = {}) {
  const normalizedUrl =
    (typeof resolveAssociatedPdfUrl === 'function' ? resolveAssociatedPdfUrl(rawUrl) : '') ||
    (typeof resolvePdfSourceUrl === 'function' ? resolvePdfSourceUrl(rawUrl) : '') ||
    rawUrl;
  let parsed;
  try {
    parsed = new URL(normalizedUrl);
  } catch (_) {
    showError('PDF 連結格式無效', `無法辨識網址：${rawUrl}`, false);
    return;
  }

  const isFileUrl = parsed.protocol === 'file:';
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:' && !isFileUrl) {
    showError('不支援的連結協定', '只能開啟 http 或 https 網址。本機檔案請按「選擇檔案」。', false);
    return;
  }

  abortActiveFetch();
  const loadToken = ++state.docLoadToken;
  const controller = new AbortController();
  state.activeFetchController = controller;
  let markActivity = () => {};
  // Runs one download attempt and stops it when no data has arrived for a while
  const runAttempt = async (start) => {
    const attempt = new AbortController();
    const forwardAbort = () => attempt.abort();
    controller.signal.addEventListener('abort', forwardAbort, { once: true });
    let timedOut = false;
    let idleTimer = null;
    markActivity = () => {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        timedOut = true;
        attempt.abort();
      }, PDF_FETCH_IDLE_TIMEOUT_MS);
    };
    markActivity();
    try {
      const res = await start(attempt.signal);
      return res?.ok ? res : { ...res, timedOut };
    } finally {
      clearTimeout(idleTimer);
      markActivity = () => {};
      controller.signal.removeEventListener('abort', forwardAbort);
    }
  };
  const isSuperseded = () => loadToken !== state.docLoadToken || controller.signal.aborted;
  const TIMEOUT_MESSAGE = '下載逾時，太久沒有收到資料';

  const resolvedTabId = Number.isInteger(sourceTabId)
    ? sourceTabId
    : (Number.isInteger(state.sourceTabId) ? state.sourceTabId : null);
  const urlString = parsed.toString();

  state.sourceUrl = urlString;
  showStage('loading');
  dom.loadingTitle.textContent = isFileUrl ? '正在讀取本機 PDF...' : '正在下載 PDF 文件...';
  dom.loadingSub.textContent = urlString;

  try {
    if (isFileUrl) {
      const { buffer } = await runAttempt(async (signal) => {
        let response;
        try {
          response = await fetch(urlString, { credentials: 'include', signal });
        } catch (innerErr) {
          if (signal.aborted) throw innerErr;
          response = await fetch(urlString, { credentials: 'omit', signal });
        }
        if (!response.ok) {
          throw new Error(`HTTP ${response.status} ${response.statusText || ''}`.trim());
        }
        return { ok: true, buffer: await response.arrayBuffer() };
      });
      if (isSuperseded()) return;
      await openPdfFromArrayBuffer(buffer, {
        title: deriveFilenameFromUrl(urlString),
        host: 'local-pdf',
        sourceUrl: ''
      });
      return;
    }

    const updateProgress = (loaded, total) => {
      markActivity();
      if (loadToken !== state.docLoadToken || total <= 0) return;
      const pct = Math.min(100, Math.round((loaded / total) * 100));
      dom.loadingTitle.textContent = `正在載入 PDF (${pct}%)...`;
    };

    // Tier 1: Same-origin tab/frame bridge fetch (uses active Chrome cache, Referer, Sec-Fetch-Site, cookies)
    const tier1 = await runAttempt((signal) => fetchPdfViaPort(
      'FETCH_PDF_FROM_TAB',
      { url: urlString, ...(resolvedTabId !== null ? { tabId: resolvedTabId } : {}) },
      signal,
      updateProgress
    ));
    // The tab bridge reports nothing until its download is complete, so a timeout here may be a
    // healthy slow download: carry on with tier 2, which does see every chunk.
    if (isSuperseded() || (tier1.aborted && !tier1.timedOut)) return;

    if (tier1?.ok && tier1.buffer) {
      const finalUrl = tier1.finalUrl || urlString;
      const finalHost = (() => { try { return new URL(finalUrl).hostname; } catch (_) { return parsed.hostname; } })();
      await openPdfFromArrayBuffer(tier1.buffer, {
        title: deriveFilenameFromUrl(finalUrl),
        host: finalHost,
        sourceUrl: urlString
      });
      return;
    }
    if (tier1?.tooLarge) {
      throw new Error('PDF 檔案超過 100 MB 上限，請下載後拆分再載入');
    }

    // Tier 2: Direct extension fetch with credentials fallback
    const tier2 = await runAttempt((signal) => fetchDirectRemotePdf(urlString, signal, updateProgress));
    if (isSuperseded()) return;
    if (tier2.timedOut) throw new Error(TIMEOUT_MESSAGE);
    if (tier2.aborted) return;

    if (tier2?.ok && tier2.buffer) {
      const finalUrl = tier2.finalUrl || urlString;
      const finalHost = (() => { try { return new URL(finalUrl).hostname; } catch (_) { return parsed.hostname; } })();
      await openPdfFromArrayBuffer(tier2.buffer, {
        title: deriveFilenameFromUrl(finalUrl),
        host: finalHost,
        sourceUrl: urlString
      });
      return;
    }
    if (tier2?.tooLarge) {
      throw new Error(tier2.error || 'PDF 檔案超過 100 MB 上限，請下載後拆分再載入');
    }

    const needBgTab =
      tier2.status === 401 ||
      tier2.status === 403 ||
      tier2.isHtml ||
      tier2.networkErr ||
      tier1?.status === 401 ||
      tier1?.status === 403 ||
      tier1?.isHtml;

    if (needBgTab) {
      // Tier 3: Temporary background tab navigation using full browser session (no bypass of HTML/login walls)
      dom.loadingTitle.textContent = '正在透過瀏覽器工作階段載入 PDF...';
      const tier3 = await runAttempt((signal) => fetchPdfViaPort(
        'FETCH_PDF_VIA_BG_TAB',
        { url: urlString },
        signal,
        updateProgress
      ));
      if (isSuperseded()) return;
      if (tier3.timedOut) throw new Error(TIMEOUT_MESSAGE);
      if (tier3.aborted) return;

      if (tier3?.ok && tier3.buffer) {
        const finalUrl = tier3.finalUrl || urlString;
        const finalHost = (() => { try { return new URL(finalUrl).hostname; } catch (_) { return parsed.hostname; } })();
        await openPdfFromArrayBuffer(tier3.buffer, {
          title: deriveFilenameFromUrl(finalUrl),
          host: finalHost,
          sourceUrl: urlString
        });
        return;
      }

      const errStatus =
        tier2.status === 401 || tier2.status === 403
          ? tier2.status
          : tier1?.status === 401 || tier1?.status === 403
            ? tier1.status
            : 0;
      const statusHint = errStatus ? `（HTTP ${errStatus}）` : '';
      showError(
        '需要於原網頁開啟或驗證此 PDF',
        `此網站需要登入或瀏覽器驗證${statusHint}。請按「前往原網頁開啟／登入」登入，看到 PDF 後回到這裡按「重試」；也可以自行下載後按「選擇檔案」。`,
        true,
        { canOpenSource: true }
      );
      return;
    }

    throw new Error(tier2?.error || '無法取得 PDF 檔案');
  } catch (err) {
    if (loadToken !== state.docLoadToken) return;
    if (isFileUrl) {
      const fileName = deriveFilenameFromUrl(urlString);
      showError(
        '請直接選擇本機 PDF 檔案',
        `無法直接讀取本機路徑（${fileName}）。請按「選擇檔案」、把檔案拖進這個視窗，或在擴充功能設定啟用「允許存取檔案網址」。`,
        false
      );
      return;
    }
    showError(
      '無法從網址載入 PDF',
      `${err?.message || '網路或存取限制'}。請按「重試」或「前往原網頁開啟／登入」，也可以下載後按「選擇檔案」。`,
      true,
      { canOpenSource: true }
    );
  } finally {
    if (state.activeFetchController === controller) {
      state.activeFetchController = null;
    }
  }
}

async function loadPdfFromFile(file) {
  if (!file) return;
  const isPdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  if (!isPdf) {
    // Keep whatever is already open or opening on screen
    if (dom.emptyState.hidden && dom.errorState.hidden) {
      showNotice(`「${file.name}」不是 PDF，請選擇 .pdf 檔案。`);
      return;
    }
    showError('不支援的檔案格式', `「${file.name}」不是 PDF 檔案，請選擇 .pdf 文件。`, false);
    return;
  }

  abortActiveFetch();
  const loadToken = ++state.docLoadToken;
  state.sourceUrl = '';
  showStage('loading');
  dom.loadingTitle.textContent = '正在讀取本機 PDF...';
  dom.loadingSub.textContent = file.name;

  try {
    const buffer = await file.arrayBuffer();
    if (loadToken !== state.docLoadToken) return;
    await openPdfFromArrayBuffer(buffer, {
      title: file.name.replace(/\.pdf$/i, ''),
      host: 'local-pdf',
      sourceUrl: ''
    });
  } catch (err) {
    if (loadToken !== state.docLoadToken) return;
    showError('無法讀取本機檔案', err?.message || '讀取檔案時發生錯誤。', false);
  }
}

// ============================================================
// Language Change & Zoom Re-layout
// ============================================================
async function handleTargetLanguageChange(newLang, { persist = true } = {}) {
  state.settings = { ...(state.settings || {}), targetLang: newLang };
  if (persist) {
    state.settings = await saveSettings({ targetLang: newLang });
  }
  if (!state.pdfDoc) return;
  state.appliedSettings = snapshotPdfRenderSettings(state.settings);
  state.pendingVisibilitySync = false;

  state.translationEpoch += 1;
  cancelAllActiveStreams();
  closeComparePopover();

  state.translations.clear();
  state.mathPlaceholdersByKey.clear();
  state.skippedEchoKeys.clear();
  state.cachedKeys.clear();
  state.totalParagraphs = 0;
  state.translatedParagraphs = 0;
  state.lastError = '';
  state.lastErrorCode = '';

  for (const pageRec of state.pages.values()) {
    pageRec.translatedEpoch = -1;
    pageRec.translationRunSeq = (pageRec.translationRunSeq || 0) + 1;
    pageRec.translationInFlight = false;
    pageRec.overlayLayer.replaceChildren();
    pageRec.overlayById.clear();
    pageRec.splitBody.replaceChildren();
    pageRec.splitElById.clear();
    pageRec.splitStatusEl.textContent = '重新翻譯中...';
  }

  updateStatusBadge();

  // Immediately re-translate visible/near-viewport pages (reusing rendered canvases!)
  if (dom.pagesContainer.hidden) return;
  const vh = window.innerHeight || 800;
  for (const pageRec of state.pages.values()) {
    const rect = pageRec.rowEl.getBoundingClientRect();
    const nearViewport = pageRec.isVisible || (rect.bottom >= -500 && rect.top <= vh + 500);
    if (nearViewport) {
      renderAndTranslatePage(pageRec.pageNum, { forceCanvas: false });
    }
  }
}

function applyZoom(nextZoom) {
  const clamped = Math.max(ZOOM_STEPS[0], Math.min(ZOOM_STEPS[ZOOM_STEPS.length - 1], nextZoom));
  if (Math.abs(clamped - state.zoom) < 0.001) return;

  state.zoom = clamped;
  updateZoomUI();
  closeComparePopover();
  refreshPageShellsForCurrentScale(captureReadingAnchor());
}

function refreshPageShellsForCurrentScale(anchor) {
  if (!state.pdfDoc) return;

  for (const pageRec of state.pages.values()) {
    const baseW = pageRec.baseWidth || state.defaultPageWidth || 612;
    const baseH = pageRec.baseHeight || state.defaultPageHeight || 792;
    pageRec.baseFitScale = computePageBaseFitScale(baseW, state.mode);
    const nextScale = pageRec.baseFitScale * state.zoom;

    pageRec.sheetEl.style.width = `${Math.round(baseW * nextScale)}px`;
    pageRec.sheetEl.style.height = `${Math.round(baseH * nextScale)}px`;
  }

  // Every row must have its new height, and the reader must be back in place,
  // before it is known which pages are near the viewport.
  restoreReadingAnchor(anchor);

  const vh = window.innerHeight || 800;
  const onScreen = !dom.pagesContainer.hidden;
  for (const pageRec of state.pages.values()) {
    const rect = pageRec.rowEl.getBoundingClientRect();
    const nearViewport = onScreen && (pageRec.isVisible || (rect.bottom >= -500 && rect.top <= vh + 500));
    if (nearViewport) {
      renderAndTranslatePage(pageRec.pageNum, { forceCanvas: true });
    } else {
      releasePageCanvas(pageRec);
    }
  }
  scheduleSyncCurrentPage();
}

function stepZoom(direction) {
  let idx = ZOOM_STEPS.findIndex((v) => Math.abs(v - state.zoom) < 0.02);
  if (idx === -1) {
    idx = ZOOM_STEPS.findIndex((v) => v > state.zoom);
    if (idx === -1) idx = ZOOM_STEPS.length - 1;
  }
  const nextIdx = Math.max(0, Math.min(ZOOM_STEPS.length - 1, idx + direction));
  applyZoom(ZOOM_STEPS[nextIdx]);
}

// ============================================================
// Event Listeners & Initialization
// ============================================================
function bindEvents() {
  window.addEventListener('scroll', scheduleSyncCurrentPage, { passive: true });

  let resizeTimer = null;
  let lastWindowWidth = window.innerWidth;
  window.addEventListener('resize', () => {
    if (!state.pdfDoc) return;
    if (Math.abs(window.innerWidth - lastWindowWidth) < 16) return;
    // The page reflows before the timer below runs: hold on to the position from before the resize
    state.readingAnchorLocked = true;
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      lastWindowWidth = window.innerWidth;
      const anchor = state.readingAnchor;
      state.readingAnchorLocked = false;
      if (!state.pdfDoc) return;
      const baseWidth = Math.max(120, state.defaultPageWidth || 612);
      const nextBaseFitScale = computePageBaseFitScale(baseWidth, state.mode);
      if (Math.abs(nextBaseFitScale - state.baseFitScale) > 0.015) {
        state.baseFitScale = nextBaseFitScale;
        closeComparePopover();
        refreshPageShellsForCurrentScale(anchor);
      } else {
        restoreReadingAnchor(anchor);
        scheduleSyncCurrentPage();
      }
    }, 220);
  });

  // Mode segmented buttons
  dom.modeSegmented.addEventListener('click', (e) => {
    const btn = e.target.closest('.nr-seg-btn');
    if (!btn || !btn.dataset.mode) return;
    setMode(btn.dataset.mode);
  });

  // Provider quick-switcher
  dom.providerSelect?.addEventListener('change', async () => {
    const val = dom.providerSelect.value;
    if (val === '__manage__') {
      renderProviderSelect(state.settings);
      openOptions();
      return;
    }
    if (!val || typeof switchActiveProviderSettings !== 'function') return;
    const prev = state.settings;
    const hadError = Boolean(state.lastError);
    const switched = switchActiveProviderSettings(prev || {}, val);
    // Set before saving, so the storage listener sees no difference and pages are sent only once
    state.settings = switched;
    let saved;
    try {
      saved = await saveSettings(switched);
    } catch (_) {
      if (state.settings === switched) state.settings = prev;
      renderProviderSelect(state.settings);
      showNotice('無法切換服務商，請再試一次。');
      return;
    }
    state.settings = saved;
    state.pendingVisibilitySync = false;
    renderProviderSelect(saved);
    if (state.pdfDoc) {
      applyPdfSettingsTransition(prev, saved, hadError);
    }
  });

  // Target language selector
  dom.langSelect.addEventListener('change', () => {
    handleTargetLanguageChange(dom.langSelect.value);
  });

  // Zoom controls
  dom.zoomOutBtn.addEventListener('click', () => stepZoom(-1));
  dom.zoomInBtn.addEventListener('click', () => stepZoom(1));
  dom.zoomResetBtn.addEventListener('click', () => applyZoom(1.0));

  // Local PDF file picker triggers
  const triggerFilePicker = () => {
    dom.fileInput.value = '';
    dom.fileInput.click();
  };
  dom.openFileBtn.addEventListener('click', triggerFilePicker);
  dom.emptyOpenBtn.addEventListener('click', triggerFilePicker);
  dom.errorOpenFileBtn.addEventListener('click', triggerFilePicker);

  dom.backToDocBtn.addEventListener('click', returnToDocument);

  dom.passwordForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const password = dom.passwordInput.value;
    const submit = state.submitPassword;
    if (!password || !submit) {
      dom.passwordInput.focus();
      return;
    }
    state.submitPassword = null;
    dom.passwordInput.value = '';
    showStage('loading');
    submit(password);
  });
  dom.passwordCancelBtn.addEventListener('click', cancelPasswordPrompt);

  dom.fileInput.addEventListener('change', () => {
    const file = dom.fileInput.files?.[0];
    if (file) {
      loadPdfFromFile(file);
    }
  });

  // URL form & retry
  dom.urlForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const val = dom.urlInput.value.trim();
    if (val) {
      state.sourceTabId = null;
      loadPdfFromUrl(val, { sourceTabId: null });
    }
  });

  dom.retryUrlBtn.addEventListener('click', () => {
    if (state.sourceUrl) {
      loadPdfFromUrl(state.sourceUrl, { sourceTabId: state.sourceTabId });
    }
  });

  dom.openSourceUrlBtn?.addEventListener('click', () => {
    if (state.sourceUrl && /^https?:\/\//i.test(state.sourceUrl)) {
      chrome.tabs.create({ url: state.sourceUrl, active: true }).catch(() => {});
    }
  });

  // Settings & Error quick action
  const openOptions = () => {
    chrome.runtime.sendMessage({ type: 'OPEN_OPTIONS' }).catch(() => {});
  };
  dom.settingsBtn.addEventListener('click', openOptions);
  dom.statusActionBtn.addEventListener('click', () => {
    if (dom.statusActionBtn.dataset.action === 'retry' && state.pdfDoc) {
      state.lastError = '';
      state.lastErrorCode = '';
      state.lastErrorRetryable = false;
      state.fallbackNotice = '';
      state.appliedSettings = snapshotPdfRenderSettings(state.settings);
      for (const pageRec of state.pages.values()) {
        const unfinished = countUnfinishedParagraphs(pageRec) > 0;
        if (unfinished) pageRec.translatedEpoch = -1;
        if (pageRec.isVisible && pageRec.translatedEpoch !== state.translationEpoch) {
          renderAndTranslatePage(pageRec.pageNum, { forceCanvas: false });
        } else if (unfinished) {
          translatePageParagraphs(pageRec, state.translationEpoch);
        }
      }
      updateStatusBadge();
      return;
    }
    openOptions();
  });

  // Compare popover controls
  dom.compareCloseBtn.addEventListener('click', closeComparePopover);
  dom.comparePopover.addEventListener('click', (e) => e.stopPropagation());

  const copyLabels = new Map([dom.copyOrigBtn, dom.copyTransBtn].map((btn) => [btn, btn.textContent]));
  const copyTimers = new Map();
  const copyWithFeedback = async (btn, text) => {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      btn.textContent = '已複製';
      clearTimeout(copyTimers.get(btn));
      copyTimers.set(btn, setTimeout(() => {
        btn.textContent = copyLabels.get(btn);
      }, 1200));
    } catch (_) {}
  };

  dom.copyOrigBtn.addEventListener('click', () => {
    copyWithFeedback(dom.copyOrigBtn, state.activeComparePara?.orig || '');
  });

  dom.copyTransBtn.addEventListener('click', () => {
    copyWithFeedback(dom.copyTransBtn, state.activeComparePara?.trans || '');
  });

  document.addEventListener('click', () => {
    if (!dom.comparePopover.hidden) {
      closeComparePopover();
    }
  });

  // Keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !dom.comparePopover.hidden) {
      closeComparePopover();
      return;
    }
    // Leave browser shortcuts such as Ctrl/Cmd+2 alone
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

    if (e.key === '1') setMode('overlay');
    else if (e.key === '2') setMode('split');
    else if (e.key === '3') setMode('original');
    else if (e.key === '+' || e.key === '=') stepZoom(1);
    else if (e.key === '-') stepZoom(-1);
    else if (e.key === '0') applyZoom(1.0);
  });

  // Global drag-and-drop for local PDF files
  const hasFiles = (dt) => Array.from(dt?.types || []).includes('Files');

  window.addEventListener('dragenter', (e) => {
    if (!hasFiles(e.dataTransfer)) return;
    e.preventDefault();
    state.dragDepth += 1;
    dom.dragOverlay.hidden = false;
  });

  window.addEventListener('dragover', (e) => {
    if (!hasFiles(e.dataTransfer)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  });

  window.addEventListener('dragleave', (e) => {
    if (!hasFiles(e.dataTransfer)) return;
    e.preventDefault();
    state.dragDepth = Math.max(0, state.dragDepth - 1);
    if (state.dragDepth === 0) {
      dom.dragOverlay.hidden = true;
    }
  });

  window.addEventListener('drop', (e) => {
    if (!hasFiles(e.dataTransfer)) return;
    e.preventDefault();
    state.dragDepth = 0;
    dom.dragOverlay.hidden = true;
    const files = Array.from(e.dataTransfer.files || []);
    const file = files.find((f) => f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) || files[0];
    if (file) {
      loadPdfFromFile(file);
    }
  });

  window.addEventListener('pagehide', () => {
    state.docLoadToken += 1;
    abortActiveFetch();
    cancelAllActiveStreams();
    disconnectObservers();
    for (const pageRec of state.pages.values()) {
      cancelPageRender(pageRec);
    }
    if (state.streamPort) {
      try {
        state.streamPort.disconnect();
      } catch (_) {}
      state.streamPort = null;
    }
    if (state.pdfDoc) {
      state.pdfDoc.destroy().catch(() => {});
      state.pdfDoc = null;
    }
  });

  function applyPdfSettingsTransition(prev, next, hadError) {
    if (!state.pdfDoc || !next) return;
    const nonProviderChanged = Boolean(
      prev && (
        next.targetLang !== prev.targetLang ||
        next.customTargetLang !== prev.customTargetLang ||
        next.customGlossary !== prev.customGlossary
      )
    );
    const providerChanged = Boolean(
      prev && (
        next.providerId !== prev.providerId ||
        next.baseUrl !== prev.baseUrl ||
        next.apiKey !== prev.apiKey ||
        next.model !== prev.model ||
        next.protocol !== prev.protocol
      )
    );

    if (nonProviderChanged) {
      handleTargetLanguageChange(next.targetLang || 'zh-TW', { persist: false });
    } else if (hadError || providerChanged) {
      if (hadError) {
        state.lastError = '';
        state.lastErrorCode = '';
        state.lastErrorRetryable = false;
        state.fallbackNotice = '';
        state.appliedSettings = snapshotPdfRenderSettings(next);
        updateStatusBadge();
        for (const pageRec of state.pages.values()) {
          if (pageRec.isVisible && pageRec.translatedEpoch !== state.translationEpoch) {
            renderAndTranslatePage(pageRec.pageNum, { forceCanvas: false });
          }
        }
      } else if (next.model !== prev.model || next.protocol !== prev.protocol) {
        handleTargetLanguageChange(next.targetLang || 'zh-TW', { persist: false });
      } else {
        state.appliedSettings = snapshotPdfRenderSettings(next);
      }
    }
  }

  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && state.pendingVisibilitySync && state.pdfDoc && state.settings) {
      state.pendingVisibilitySync = false;
      applyPdfSettingsTransition(state.appliedSettings, state.settings, Boolean(state.lastError));
    }
  });

  // Sync settings updates from Options page (e.g., user enters API Key, switches model/lang/glossary)
  chrome.storage.onChanged.addListener((changes, areaName) => {
    if (areaName !== 'local' || !changes[SETTINGS_KEY]) return;
    const nextSettings = changes[SETTINGS_KEY].newValue;
    if (!nextSettings) return;
    const prev = state.settings;
    const hadError = Boolean(state.lastError);
    state.settings = nextSettings;
    populateLanguageSelect(nextSettings.targetLang || 'zh-TW');
    renderProviderSelect(nextSettings);

    if (state.pdfDoc) {
      if (document.hidden) {
        state.pendingVisibilitySync = true;
      } else {
        state.pendingVisibilitySync = false;
        applyPdfSettingsTransition(prev, nextSettings, hadError);
      }
    }
  });
}

async function init() {
  state.settings = await getSettings();
  void loadRateLimits();
  populateLanguageSelect(state.settings.targetLang || 'zh-TW');
  renderProviderSelect(state.settings);
  setMode('overlay');
  updateZoomUI();
  updateStatusBadge();
  bindEvents();

  const params = new URLSearchParams(window.location.search);
  const tabIdParam = params.get('tabId');
  const parsedTabId = tabIdParam ? Number(tabIdParam) : NaN;
  state.sourceTabId = Number.isInteger(parsedTabId) && parsedTabId > 0 ? parsedTabId : null;

  const srcParam = params.get('src');
  if (srcParam && srcParam.trim()) {
    await loadPdfFromUrl(srcParam.trim(), { sourceTabId: state.sourceTabId });
  } else if (params.get('fileAccess') === 'denied') {
    const fileName = params.get('name') || 'local.pdf';
    showError(
      '請選擇本機 PDF 檔案',
      `瀏覽器目前未開啟「允許存取檔案網址」權限（${fileName}）。請按「選擇檔案」、把檔案拖進這個視窗，或到擴充功能管理頁開啟這項權限。`,
      false
    );
  } else {
    showStage('empty');
  }
}

init();
