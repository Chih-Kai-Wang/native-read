import * as pdfjsLib from './vendor/pdfjs/pdf.min.mjs';
import { PROVIDER_PRESETS } from './providers.js';
import {
  getMaxParallelRequests, noteRateLimit, importRateLimits, translateInParallel, tuneRequestBody, relaxRequestBody
} from './tuning.js';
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
} from './pdf-layout.mjs';

pdfjsLib.GlobalWorkerOptions.workerSrc = './vendor/pdfjs/pdf.worker.min.mjs';

const isAndroidShell = window.location.hostname === 'appassets.androidplatform.net';
if (isAndroidShell) document.documentElement.classList.add('is-app-shell');

// ============================================================
// 1. Shared Configuration, Provider Presets & Typography Stacks
// ============================================================
const SETTINGS_KEY = 'kct_settings_v1';
const DB_NAME = 'kct_cache_db_v2';
const DB_VERSION = 1;
const STORE_NAME = 'entries';
const MAX_CACHE_ENTRIES = 20000;

// Generated from shared/config.js by scripts/build-mobile.js (single source of truth).

const LATIN_FONTS = {
  serifFontStack: 'Georgia, "Noto Serif", "Times New Roman", serif',
  sansFontStack: 'system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", sans-serif',
  monoFontStack: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace'
};

const TARGET_LANGUAGES = {
  'zh-TW': {
    id: 'zh-TW',
    label: '繁體中文（台灣）',
    shortLabel: '繁中',
    promptName: 'Traditional Chinese (Taiwanese Mandarin phrasing and terminology)',
    serifFontStack: '"Songti TC", "Noto Serif TC", "PMingLiU", serif',
    sansFontStack: '"PingFang TC", "Noto Sans TC", "Microsoft JhengHei", sans-serif',
    monoFontStack: '"PingFang TC", "Noto Sans TC", monospace'
  },
  'zh-CN': {
    id: 'zh-CN',
    label: '简体中文',
    shortLabel: '简中',
    promptName: 'Simplified Chinese (Mainland China phrasing)',
    serifFontStack: '"Songti SC", "Noto Serif SC", "SimSun", serif',
    sansFontStack: '"PingFang SC", "Noto Sans SC", "Microsoft YaHei", sans-serif',
    monoFontStack: '"PingFang SC", "Noto Sans SC", monospace'
  },
  ja: {
    id: 'ja',
    label: '日本語',
    shortLabel: '日本語',
    promptName: 'Japanese (natural technical Japanese)',
    serifFontStack: '"Hiragino Mincho ProN", "Yu Mincho", "Noto Serif JP", serif',
    sansFontStack: '"Hiragino Sans", "Hiragino Kaku Gothic ProN", "Yu Gothic", "Noto Sans JP", sans-serif',
    monoFontStack: '"Hiragino Sans", "Noto Sans JP", monospace'
  },
  ko: {
    id: 'ko',
    label: '한국어',
    shortLabel: '한국어',
    promptName: 'Korean (natural technical Korean)',
    serifFontStack: '"AppleMyungjo", "Batang", "Noto Serif KR", serif',
    sansFontStack: '"Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", sans-serif',
    monoFontStack: '"Apple SD Gothic Neo", "Noto Sans KR", monospace'
  },
  es: {
    id: 'es',
    label: 'Español',
    shortLabel: 'ES',
    promptName: 'Spanish (neutral technical Spanish)',
    ...LATIN_FONTS
  },
  fr: {
    id: 'fr',
    label: 'Français',
    shortLabel: 'FR',
    promptName: 'French (natural technical French)',
    ...LATIN_FONTS
  },
  de: {
    id: 'de',
    label: 'Deutsch',
    shortLabel: 'DE',
    promptName: 'German (natural technical German)',
    ...LATIN_FONTS
  },
  vi: {
    id: 'vi',
    label: 'Tiếng Việt',
    shortLabel: 'VI',
    promptName: 'Vietnamese (natural technical Vietnamese)',
    ...LATIN_FONTS
  },
  pt: {
    id: 'pt',
    label: 'Português',
    shortLabel: 'PT',
    promptName: 'Portuguese (natural technical Portuguese)',
    ...LATIN_FONTS
  },
  custom: {
    id: 'custom',
    label: '自訂語言...',
    shortLabel: '自訂',
    promptName: '',
    ...LATIN_FONTS
  }
};

const DEFAULT_GLOSSARY = [
  'overfitting -> 過度擬合',
  'underfitting -> 擬合不足',
  'cross-validation -> 交叉驗證',
  'validation set -> 驗證集',
  'validation data -> 驗證資料',
  'training set -> 訓練集',
  'training data -> 訓練資料',
  'test set -> 測試集',
  'feature engineering -> 特徵工程',
  'gradient boosting -> 梯度提升',
  'random forest -> 隨機森林',
  'decision tree -> 決策樹',
  'mean absolute error (MAE) -> 平均絕對誤差 (MAE)',
  'RMSE -> 均方根誤差 (RMSE)',
  'target leakage -> 目標洩漏',
  'data leakage -> 資料洩漏',
  'pipeline -> 管線 (Pipeline)',
  'function -> 函式',
  'hyperparameter -> 超參數'
].join('\n');

const DEFAULT_SETTINGS = {
  settingsSchemaVersion: 6,
  targetLang: 'zh-TW',
  customTargetLang: '',
  thinkingEffort: 'fastest',
  typographyMatch: 'native',
  providerId: 'gemini',
  protocol: 'gemini',
  baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
  apiKey: '',
  model: 'gemini-3.5-flash-lite',
  providerProfiles: {},
  fallbackProviderId: '',
  temperature: 0.2,
  batchSize: 18,
  maxBatchChars: 5000,
  customGlossary: DEFAULT_GLOSSARY
};

const ZOOM_STEPS = [0.75, 0.85, 1.0, 1.15, 1.25, 1.5, 1.75];

function hashText(str) {
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= (c + i) & 0xffff;
    h2 = Math.imul(h2, 0x01000193);
  }
  return `${(h1 >>> 0).toString(36)}_${(h2 >>> 0).toString(36)}_${str.length}`;
}

function sanitizeApiKey(rawKey) {
  return String(rawKey || '')
    .replace(/[\u200B-\u200D\uFEFF\r\n\t]+/g, '')
    .trim()
    .replace(/^Bearer\s+/i, '')
    .trim();
}

function validateApiKey(rawKey) {
  const cleanKey = sanitizeApiKey(rawKey);
  if (!cleanKey) return { ok: true, cleanKey: '', error: '' };
  if (!/^[\x21-\x7E]+$/.test(cleanKey)) {
    return {
      ok: false,
      cleanKey,
      error: 'API Key 格式錯誤：包含空白、不可見字元或非 ASCII 字元，請重新複製純金鑰。'
    };
  }
  return { ok: true, cleanKey, error: '' };
}

function isLocalEndpoint(baseUrl) {
  return /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:\d+)?(\/|$)/i.test(
    String(baseUrl || '').trim()
  );
}

// Self-hosted servers often need no key, including ones elsewhere on the local network.
function allowsEmptyApiKey(providerId, baseUrl) {
  return ['custom', 'ollama', 'lmstudio'].includes(String(providerId || '').trim()) || isLocalEndpoint(baseUrl);
}

function isProfileSaved(providerId, profile) {
  if (!profile || typeof profile !== 'object') return false;
  if (sanitizeApiKey(profile.apiKey)) return true;
  if ((providerId === 'ollama' || isLocalEndpoint(profile.baseUrl)) && String(profile.model || '').trim()) {
    return true;
  }
  if (providerId === 'custom' && String(profile.baseUrl || '').trim() && String(profile.model || '').trim()) {
    return true;
  }
  return false;
}

function isProfileReady(providerId, profile) {
  if (!profile || typeof profile !== 'object') return false;
  const model = String(profile.model || '').trim();
  const baseUrl = String(profile.baseUrl || '').trim();
  if (!model || !baseUrl) return false;
  return Boolean(sanitizeApiKey(profile.apiKey)) || allowsEmptyApiKey(providerId, baseUrl);
}

function normalizeProviderProfiles(rawProfiles, activeSettings = null) {
  const out = {};
  if (rawProfiles && typeof rawProfiles === 'object') {
    for (const [rawId, prof] of Object.entries(rawProfiles)) {
      const pid = PROVIDER_PRESETS[rawId] ? rawId : '';
      if (!pid || !prof || typeof prof !== 'object') continue;
      const preset = PROVIDER_PRESETS[pid];
      const clean = {
        protocol: prof.protocol || preset?.protocol || 'openai',
        baseUrl: String(prof.baseUrl ?? preset?.baseUrl ?? '').trim(),
        apiKey: sanitizeApiKey(prof.apiKey),
        model: String(prof.model ?? preset?.defaultModel ?? '').trim()
      };
      if (isProfileSaved(pid, clean)) {
        out[pid] = clean;
      }
    }
  }
  if (activeSettings && typeof activeSettings === 'object') {
    const pid = PROVIDER_PRESETS[activeSettings.providerId] ? activeSettings.providerId : '';
    if (pid) {
      const preset = PROVIDER_PRESETS[pid];
      const activeClean = {
        protocol: activeSettings.protocol || preset?.protocol || 'openai',
        baseUrl: String(activeSettings.baseUrl ?? preset?.baseUrl ?? '').trim(),
        apiKey: sanitizeApiKey(activeSettings.apiKey),
        model: String(activeSettings.model ?? preset?.defaultModel ?? '').trim()
      };
      if (isProfileSaved(pid, activeClean)) {
        out[pid] = activeClean;
      }
    }
  }
  return out;
}

function listSavedProviders(settings) {
  const activeId = settings?.providerId || 'gemini';
  const fallbackId = settings?.fallbackProviderId || '';
  const profiles = normalizeProviderProfiles(settings?.providerProfiles, settings);
  const presetOrder = Object.keys(PROVIDER_PRESETS);
  return presetOrder
    .filter((pid) => Boolean(profiles[pid]))
    .map((pid) => {
      const p = profiles[pid];
      const preset = PROVIDER_PRESETS[pid];
      const isLocal = isLocalEndpoint(p.baseUrl);
      return {
        providerId: pid,
        label: preset?.label || pid,
        model: p.model || '',
        protocol: p.protocol || preset?.protocol || 'openai',
        baseUrl: p.baseUrl || '',
        hasKey: Boolean(sanitizeApiKey(p.apiKey)),
        isLocal,
        isReady: isProfileReady(pid, p),
        isActive: pid === activeId,
        isFallback: pid === fallbackId && pid !== activeId
      };
    });
}

function switchActiveProviderSettings(settings, targetProviderId) {
  const current = { ...DEFAULT_SETTINGS, ...(settings || {}) };
  const targetId = PROVIDER_PRESETS[targetProviderId] ? targetProviderId : 'custom';
  const preset = PROVIDER_PRESETS[targetId] || PROVIDER_PRESETS.custom;
  const profiles = normalizeProviderProfiles(current.providerProfiles, current);

  const saved = profiles[targetId];
  const next = {
    ...current,
    providerId: targetId,
    protocol: saved?.protocol || preset?.protocol || 'openai',
    baseUrl: saved?.baseUrl || preset?.baseUrl || '',
    apiKey: saved?.apiKey || '',
    model: saved?.model || preset?.defaultModel || '',
    providerProfiles: profiles,
    fallbackProviderId: current.fallbackProviderId === targetId ? '' : (current.fallbackProviderId || '')
  };
  return next;
}

function removeProviderProfile(settings, targetProviderId) {
  const current = { ...DEFAULT_SETTINGS, ...(settings || {}) };
  const profiles = normalizeProviderProfiles(current.providerProfiles, current);
  if (targetProviderId && targetProviderId !== current.providerId) {
    delete profiles[targetProviderId];
  }
  return {
    ...current,
    providerProfiles: profiles,
    fallbackProviderId: current.fallbackProviderId === targetProviderId ? '' : (current.fallbackProviderId || '')
  };
}

function resolveFallbackSettings(settings) {
  if (!settings || typeof settings !== 'object') return null;
  const fbId = String(settings.fallbackProviderId || '').trim();
  const activeId = String(settings.providerId || '').trim();
  if (!fbId || fbId === activeId || !PROVIDER_PRESETS[fbId]) return null;
  const profiles = normalizeProviderProfiles(settings.providerProfiles, settings);
  const fb = profiles[fbId];
  if (!fb || !isProfileReady(fbId, fb)) return null;
  return {
    ...settings,
    providerId: fbId,
    protocol: fb.protocol,
    baseUrl: fb.baseUrl,
    apiKey: fb.apiKey,
    model: fb.model,
    fallbackProviderId: ''
  };
}

function formatApiError(errOrMsg, httpStatus = 0, errorCode = '') {
  const raw = typeof errOrMsg === 'string'
    ? errOrMsg
    : String(errOrMsg?.message || errOrMsg?.error || '');
  const trimmed = raw.trim();
  const code = String(errorCode || errOrMsg?.errorCode || '').trim();
  const statusMatch = trimmed.match(/\bHTTP(?:_|\s+)(\d{3})\b/i);
  const status = Number(httpStatus || errOrMsg?.httpStatus || (statusMatch ? statusMatch[1] : 0) || 0);
  const lower = trimmed.toLowerCase();

  if (code === 'NO_API_KEY') {
    return {
      shortMsg: '未填 API Key',
      detailMsg: trimmed || '請先在設定中填寫 API Key。',
      rawMsg: trimmed,
      retryable: false,
      suggestSwitch: true
    };
  }
  if (code === 'INVALID_API_KEY_CHARS') {
    return {
      shortMsg: 'API Key 格式無效',
      detailMsg: trimmed || 'API Key 包含空白或非 ASCII 字元，請重新貼上純金鑰。',
      rawMsg: trimmed,
      retryable: false,
      suggestSwitch: true
    };
  }
  if (code === 'NO_MODEL') {
    return {
      shortMsg: '未指定模型，請到設定選擇',
      detailMsg: trimmed || '請先選擇或填寫模型名稱。',
      rawMsg: trimmed,
      retryable: false,
      suggestSwitch: false
    };
  }
  if (status === 401 || status === 403 || code === 'AUTH_ERROR' || (!status && /invalid api key|unauthorized|forbidden|authentication/i.test(lower))) {
    return {
      shortMsg: `金鑰驗證失敗 (${status || 401})，請檢查設定`,
      detailMsg: `API Key 無效或權限不足 (${status || 401})：${trimmed}`,
      rawMsg: trimmed,
      retryable: false,
      suggestSwitch: true
    };
  }
  if (status === 404) {
    return {
      shortMsg: '模型或端點不存在 (404)',
      detailMsg: `找不到指定模型或 API 端點 (404)：${trimmed}`,
      rawMsg: trimmed,
      retryable: false,
      suggestSwitch: true
    };
  }
  if (
    status === 429 ||
    code === 'RATE_LIMIT' ||
    /rate limit|too many requests|quota|resource_exhausted|配額上限|額度已用盡/i.test(lower)
  ) {
    return {
      shortMsg: `請求頻率上限 (${status || 429})，請稍候或切換`,
      detailMsg: `請求次數或配額達上限 (${status || 429})：${trimmed}`,
      rawMsg: trimmed,
      retryable: true,
      suggestSwitch: true
    };
  }
  if (
    status === 503 ||
    status === 529 ||
    code === 'OVERLOADED' ||
    /high demand|overloaded|service unavailable|currently unavailable|capacity|try again later/i.test(lower)
  ) {
    return {
      shortMsg: `模型忙碌 (${status || 503})，請重試或切換服務商`,
      detailMsg: `服務商暫時過載 (${status || 503})：${trimmed}`,
      rawMsg: trimmed,
      retryable: true,
      suggestSwitch: true
    };
  }
  if (status >= 500 || code === 'SERVER_ERROR' || status === 502 || status === 504) {
    return {
      shortMsg: `伺服器錯誤 (${status || 500})，可重試或切換`,
      detailMsg: `服務商端暫時錯誤 (${status || 500})：${trimmed}`,
      rawMsg: trimmed,
      retryable: true,
      suggestSwitch: true
    };
  }
  if (code === 'TIMEOUT' || /timeout|timed out|abort/i.test(lower)) {
    return {
      shortMsg: '連線逾時，請重試或切換服務商',
      detailMsg: trimmed || '模型回應逾時，請重試或改用備援服務商。',
      rawMsg: trimmed,
      retryable: true,
      suggestSwitch: true
    };
  }
  if (code === 'NETWORK_ERROR' || /failed to fetch|networkerror|load failed|cors/i.test(lower)) {
    return {
      shortMsg: '連線失敗或 CORS 受限，請檢查或切換',
      detailMsg: trimmed || '網路連線中斷或跨域受限。',
      rawMsg: trimmed,
      retryable: true,
      suggestSwitch: true
    };
  }
  const cleanShort = trimmed.replace(/^HTTP\s+\d+\s*:\s*/i, '');
  return {
    shortMsg: cleanShort.length > 44 ? `${cleanShort.slice(0, 42)}…` : (cleanShort || '翻譯失敗'),
    detailMsg: trimmed || '翻譯失敗',
    rawMsg: trimmed,
    retryable: false,
    suggestSwitch: false
  };
}

function resolveTargetLanguage(settings) {
  const id = settings?.targetLang || 'zh-TW';
  if (id === 'custom') {
    const customName = String(settings?.customTargetLang || '').trim();
    return {
      id: 'custom',
      label: customName || '自訂語言',
      shortLabel: customName ? customName.slice(0, 4) : '自訂',
      promptName: customName || 'Traditional Chinese (Taiwan)',
      isCustom: true,
      ...LATIN_FONTS
    };
  }
  return TARGET_LANGUAGES[id] || TARGET_LANGUAGES['zh-TW'];
}

function normalizeOpenAIEndpoint(baseUrl) {
  const raw = String(baseUrl || '').trim();
  if (!raw) return '';
  let parsed;
  try {
    parsed = new URL(raw);
  } catch (_) {
    const clean = raw.replace(/\/+$/, '');
    if (clean.endsWith('/chat/completions')) return clean;
    if (/\/(v\d+|openai|compatible-mode\/v1|api\/paas\/v\d+)$/i.test(clean)) {
      return `${clean}/chat/completions`;
    }
    return `${clean}/v1/chat/completions`;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  if (!cleanPath.endsWith('/chat/completions')) {
    if (/\/(v\d+|openai|compatible-mode\/v1|api\/paas\/v\d+|openai\/deployments\/[^/]+)$/i.test(cleanPath) || (isAzureOpenAIEndpoint(raw) && cleanPath && cleanPath !== '/')) {
      parsed.pathname = `${cleanPath}/chat/completions`;
    } else if (isAzureOpenAIEndpoint(raw)) {
      parsed.pathname = '/openai/v1/chat/completions';
    } else {
      parsed.pathname = `${cleanPath}/v1/chat/completions`;
    }
  } else {
    parsed.pathname = cleanPath;
  }
  return parsed.toString();
}

function normalizeGeminiEndpoint(baseUrl, model) {
  const raw = String(baseUrl || 'https://generativelanguage.googleapis.com/v1beta').trim();
  const m = String(model || 'gemini-3.5-flash-lite').trim().replace(/^models\//, '');
  let parsed;
  try {
    parsed = new URL(raw);
  } catch (_) {
    const clean = raw.replace(/\/+$/, '');
    if (clean.includes(':generateContent') || clean.includes(':streamGenerateContent')) return clean;
    if (/\/v1(?:alpha|beta)?$/i.test(clean)) {
      return `${clean}/models/${encodeURIComponent(m)}:generateContent`;
    }
    return `${clean}/v1beta/models/${encodeURIComponent(m)}:generateContent`;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  if (cleanPath.includes(':generateContent') || cleanPath.includes(':streamGenerateContent')) {
    parsed.pathname = cleanPath;
    return parsed.toString();
  }
  if (/\/v1(?:alpha|beta)?$/i.test(cleanPath)) {
    parsed.pathname = `${cleanPath}/models/${encodeURIComponent(m)}:generateContent`;
  } else {
    parsed.pathname = `${cleanPath}/v1beta/models/${encodeURIComponent(m)}:generateContent`;
  }
  return parsed.toString();
}

// ---- Provider helpers kept in sync with shared/config.js (Anthropic Messages API + Azure OpenAI) ----
function isAzureOpenAIEndpoint(baseUrl) {
  if (!baseUrl || typeof baseUrl !== 'string') return false;
  try {
    const { hostname } = new URL(baseUrl.trim());
    const host = hostname.toLowerCase();
    return (
      host.endsWith('.openai.azure.com') ||
      host.endsWith('.services.ai.azure.com') ||
      host.endsWith('.cognitiveservices.azure.com')
    );
  } catch (_) {
    return false;
  }
}

function normalizeAnthropicEndpoint(baseUrl) {
  const raw = String(baseUrl || '').trim();
  if (!raw) return 'https://api.anthropic.com/v1/messages';
  let parsed;
  try {
    parsed = new URL(raw);
  } catch (_) {
    return '';
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return '';
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, '');
  if (cleanPath.endsWith('/v1/messages') || cleanPath.endsWith('/messages')) {
    parsed.pathname = cleanPath;
  } else if (cleanPath.endsWith('/v1')) {
    parsed.pathname = `${cleanPath}/messages`;
  } else {
    parsed.pathname = `${cleanPath}/v1/messages`;
  }
  return parsed.toString();
}

function buildListModelsUrl(settings) {
  const protocol = settings?.protocol || 'openai';
  const raw = String(settings?.baseUrl || '').trim();
  if (!raw) return '';
  let parsed;
  try {
    parsed = new URL(raw);
  } catch (_) {
    return '';
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
  let cleanPath = parsed.pathname.replace(/\/+$/, '');

  if (protocol === 'gemini') {
    const actionIdx = cleanPath.indexOf('/models/');
    if (actionIdx !== -1) cleanPath = cleanPath.slice(0, actionIdx);
    if (/\/v1(?:alpha|beta)?$/i.test(cleanPath)) {
      parsed.pathname = `${cleanPath}/models`;
    } else {
      parsed.pathname = `${cleanPath}/v1beta/models`;
    }
    parsed.searchParams.set('pageSize', '200');
    return parsed.toString();
  }

  if (protocol === 'anthropic') {
    if (cleanPath.endsWith('/v1/messages')) cleanPath = cleanPath.slice(0, -'/messages'.length);
    else if (cleanPath.endsWith('/messages')) cleanPath = cleanPath.slice(0, -'/messages'.length);
    if (cleanPath.endsWith('/models')) parsed.pathname = cleanPath;
    else if (cleanPath.endsWith('/v1')) parsed.pathname = `${cleanPath}/models`;
    else parsed.pathname = `${cleanPath}/v1/models`;
    return parsed.toString();
  }

  if (cleanPath.endsWith('/chat/completions')) {
    cleanPath = cleanPath.slice(0, -'/chat/completions'.length);
  }
  if (cleanPath.endsWith('/models')) {
    parsed.pathname = cleanPath;
  } else if (/\/(v\d+|openai|compatible-mode\/v1|api\/paas\/v\d+|openai\/deployments\/[^/]+)$/i.test(cleanPath) || (isAzureOpenAIEndpoint(raw) && cleanPath && cleanPath !== '/')) {
    parsed.pathname = `${cleanPath}/models`;
  } else {
    parsed.pathname = `${cleanPath}/v1/models`;
  }
  return parsed.toString();
}

function extractModelIdsFromResponse(protocol, data) {
  if (!data || typeof data !== 'object') return [];
  const rawList = protocol === 'gemini'
    ? (Array.isArray(data.models) ? data.models : [])
    : (Array.isArray(data.data) ? data.data : (Array.isArray(data.models) ? data.models : []));
  const ids = [];
  for (const item of rawList) {
    if (typeof item === 'string') {
      ids.push(item.trim());
    } else if (item && typeof item === 'object') {
      const id = String(item.id || item.name || '').replace(/^models\//, '').trim();
      if (id) ids.push(id);
    }
  }
  return Array.from(new Set(ids)).sort((a, b) => a.localeCompare(b));
}

function buildProviderAuthHeaders(settings, cleanKey) {
  const headers = { 'Content-Type': 'application/json' };
  const protocol = settings?.protocol || 'openai';
  const keyCheck = validateApiKey(cleanKey);
  if (!keyCheck.ok) {
    const err = new Error(keyCheck.error);
    err.errorCode = 'INVALID_API_KEY_CHARS';
    throw err;
  }
  const key = keyCheck.cleanKey;

  if (protocol === 'gemini') {
    if (key) headers['x-goog-api-key'] = key;
    return headers;
  }

  if (protocol === 'anthropic') {
    if (key) headers['x-api-key'] = key;
    headers['anthropic-version'] = '2026-10-21';
    headers['anthropic-dangerous-direct-browser-access'] = 'true';
    return headers;
  }

  if (key) {
    if (isAzureOpenAIEndpoint(settings?.baseUrl)) {
      headers['api-key'] = key;
    } else {
      headers['Authorization'] = `Bearer ${key}`;
    }
  }
  return headers;
}

function resolveAnthropicEffort(model, thinkingEffort) {
  const m = String(model || '').trim();
  const supportsEffort =
    /^claude-(?:opus|sonnet|haiku|fable|mythos)-(?:5|[6-9])(?:[-.]|$)/.test(m) ||
    /^claude-(?:opus-4-[5-9]|sonnet-4-6|opus-4-6)(?:[-.]|$)/.test(m);
  if (!supportsEffort) return '';

  const map = {
    fastest: 'low',
    balanced: 'medium',
    deep: 'high'
  };
  return map[thinkingEffort] || '';
}

function buildAnthropicMessagesBody(
  settings,
  messages,
  { stream = false, maxTokens = 16000, image = null } = {}
) {
  const systemParts = [];
  const convMessages = [];

  if (Array.isArray(messages)) {
    for (const msg of messages) {
      if (!msg || typeof msg !== 'object') continue;
      const role = msg.role;
      const text = typeof msg.content === 'string' ? msg.content : String(msg.content ?? '');
      if (!text.trim()) continue;

      if (role === 'system') {
        systemParts.push(text);
      } else if (role === 'user' || role === 'assistant') {
        convMessages.push({ role, content: text });
      }
    }
  }

  if (image && image.base64 && image.mimeType) {
    let lastUserIdx = -1;
    for (let i = convMessages.length - 1; i >= 0; i--) {
      if (convMessages[i].role === 'user') {
        lastUserIdx = i;
        break;
      }
    }
    if (lastUserIdx !== -1) {
      const cleanBase64 = String(image.base64).replace(/^data:[^;]+;base64,/, '');
      const textContent = convMessages[lastUserIdx].content;
      convMessages[lastUserIdx] = {
        role: 'user',
        content: [
          {
            type: 'image',
            source: {
              type: 'base64',
              media_type: String(image.mimeType).trim(),
              data: cleanBase64
            }
          },
          {
            type: 'text',
            text: textContent
          }
        ]
      };
    }
  }

  const model = String(settings?.model || '').trim();
  const body = {
    model,
    max_tokens: Number(maxTokens) > 0 ? Math.floor(Number(maxTokens)) : 16000,
    messages: convMessages
  };

  if (systemParts.length > 0) {
    body.system = systemParts.join('\n\n');
  }

  if (stream) {
    body.stream = true;
  }

  const effort = resolveAnthropicEffort(model, settings?.thinkingEffort);
  if (effort) {
    body.output_config = { effort };
  }

  return body;
}

function extractAnthropicStreamDelta(eventObj) {
  const result = { text: '', error: '', stopReason: '' };
  if (!eventObj || typeof eventObj !== 'object') return result;

  try {
    if (
      eventObj.type === 'content_block_delta' &&
      eventObj.delta?.type === 'text_delta' &&
      typeof eventObj.delta.text === 'string'
    ) {
      result.text = eventObj.delta.text;
    } else if (eventObj.type === 'error') {
      result.error = String(
        eventObj.error?.message || eventObj.error?.type || 'Anthropic Stream Error'
      );
    } else if (eventObj.type === 'message_delta') {
      if (typeof eventObj.delta?.stop_reason === 'string') {
        result.stopReason = eventObj.delta.stop_reason;
      }
    }
  } catch (_) {
    // Never throw
  }

  return result;
}

function resolveEndpoint(settings) {
  if (settings?.protocol === 'gemini') {
    return normalizeGeminiEndpoint(settings.baseUrl, settings.model);
  }
  if (settings?.protocol === 'anthropic') {
    return normalizeAnthropicEndpoint(settings.baseUrl);
  }
  return normalizeOpenAIEndpoint(settings?.baseUrl);
}

function resolveStreamEndpoint(settings) {
  const endpoint = resolveEndpoint(settings);
  if (!endpoint) return '';
  if (settings?.protocol === 'gemini') {
    const streamUrl = endpoint.includes(':streamGenerateContent')
      ? endpoint
      : endpoint.replace(':generateContent', ':streamGenerateContent');
    try {
      const parsed = new URL(streamUrl);
      parsed.searchParams.set('alt', 'sse');
      return parsed.toString();
    } catch (_) {
      return streamUrl.includes('?') ? `${streamUrl}&alt=sse` : `${streamUrl}?alt=sse`;
    }
  }
  return endpoint;
}

function resolveThinkingConfig(model, effort = 'fastest') {
  const norm = String(model || '').replace(/^models\//i, '').trim().toLowerCase();
  if (!norm) return null;
  const mode = effort === 'balanced' || effort === 'deep' ? effort : 'fastest';

  if (/^gemini-(?:3\.5-flash-lite|3\.6-flash|3-flash|3\.1-flash-lite)/.test(norm)) {
    if (mode === 'fastest') return { thinkingLevel: 'MINIMAL' };
    if (mode === 'balanced') return { thinkingLevel: 'LOW' };
    return { thinkingLevel: 'MEDIUM' };
  }
  if (/^gemini-(?:3\.8-flash|4-|3\.1-pro|3-pro)/.test(norm)) {
    if (mode === 'deep') return { thinkingLevel: 'MEDIUM' };
    return { thinkingLevel: 'LOW' };
  }
  if (/^gemini-2\.5-flash(?:-lite)?(?:$|[-.])/.test(norm)) {
    if (mode === 'fastest') return { thinkingBudget: 0 };
    if (mode === 'balanced') return { thinkingBudget: 512 };
    return { thinkingBudget: 2048 };
  }
  return null;
}

// ============================================================
// 2. Settings Storage & #nr_sync Zero-Typing Sync Decoder
// ============================================================
function loadSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) {
      return {
        ...DEFAULT_SETTINGS,
        providerProfiles: normalizeProviderProfiles({}, DEFAULT_SETTINGS)
      };
    }
    const parsed = JSON.parse(raw);
    const merged = {
      ...DEFAULT_SETTINGS,
      ...parsed,
      apiKey: sanitizeApiKey(parsed?.apiKey),
      settingsSchemaVersion: 6
    };
    const profiles = normalizeProviderProfiles(parsed.providerProfiles, merged);
    merged.providerProfiles = profiles;
    if (
      !merged.fallbackProviderId ||
      merged.fallbackProviderId === merged.providerId ||
      !isProfileReady(merged.fallbackProviderId, profiles[merged.fallbackProviderId])
    ) {
      merged.fallbackProviderId = '';
    }
    return merged;
  } catch (_) {
    return {
      ...DEFAULT_SETTINGS,
      providerProfiles: {}
    };
  }
}

function saveSettings(partial) {
  const current = loadSettings();
  const next = {
    ...current,
    ...partial,
    settingsSchemaVersion: 6
  };
  const explicitProfiles = Object.prototype.hasOwnProperty.call(partial || {}, 'providerProfiles');
  const baseProfiles = explicitProfiles ? partial.providerProfiles : current.providerProfiles;
  const profiles = normalizeProviderProfiles(baseProfiles, next);
  if (explicitProfiles && next.providerId && !isProfileSaved(next.providerId, next)) {
    delete profiles[next.providerId];
  }
  next.providerProfiles = profiles;
  if (
    !next.fallbackProviderId ||
    next.fallbackProviderId === next.providerId ||
    !isProfileReady(next.fallbackProviderId, profiles[next.fallbackProviderId])
  ) {
    next.fallbackProviderId = '';
  }
  try {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
  } catch (_) {}
  return next;
}

function encodeBase64UrlUtf8(str) {
  const bytes = new TextEncoder().encode(String(str || ''));
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function buildMobileSyncUrlFromSettings(settings) {
  if (!settings || typeof settings !== 'object') return '';
  const pid = PROVIDER_PRESETS[settings.providerId] ? settings.providerId : 'custom';
  const preset = PROVIDER_PRESETS[pid] || null;
  const baseUrl = String(settings.baseUrl || preset?.baseUrl || '').trim();
  if (!baseUrl || isLocalEndpoint(baseUrl)) return '';
  const keyCheck = validateApiKey(settings.apiKey || '');
  if (!keyCheck.ok || !keyCheck.cleanKey) return '';
  const model = String(settings.model || preset?.defaultModel || '').trim();
  if (!model) return '';

  const payload = {
    p: pid,
    r: settings.protocol || preset?.protocol || 'openai',
    k: keyCheck.cleanKey,
    m: model,
    l: settings.targetLang || 'zh-TW',
    e: settings.thinkingEffort || 'fastest',
    t: settings.typographyMatch || 'native'
  };
  if (!preset || baseUrl !== preset.baseUrl) {
    payload.u = baseUrl;
  }
  if (payload.l === 'custom' && settings.customTargetLang) {
    payload.c = String(settings.customTargetLang).trim();
  }
  const encoded = encodeBase64UrlUtf8(JSON.stringify(payload));
  return `https://chih-kai-wang.github.io/native-read/#nr_sync=${encoded}`;
}

function decodeBase64UrlJson(b64url) {
  const base64 = String(b64url || '')
    .trim()
    .replace(/-/g, '+')
    .replace(/_/g, '/');
  const padded = base64 + '==='.slice((base64.length + 3) % 4);
  const binStr = atob(padded);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) {
    bytes[i] = binStr.charCodeAt(i);
  }
  const jsonStr = new TextDecoder().decode(bytes);
  return JSON.parse(jsonStr);
}

function extractNrSyncTokenFromInput(rawInput) {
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

function dispatchPwaSyncEvent(syncedAt) {
  try {
    window.dispatchEvent(new CustomEvent('nativeread:pwa-settings-synced', { detail: { syncedAt } }));
  } catch (_) {}
}

function scrubNrSyncHashFromUrl() {
  try {
    if (!String(window.location.hash || '').includes('nr_sync=')) return;
    history.replaceState(null, '', window.location.pathname + window.location.search);
  } catch (_) {}
}

function scheduleScrubNrSyncHash() {
  if (!String(window.location.hash || '').includes('nr_sync=')) return;
  const runScrub = () => {
    setTimeout(() => {
      scrubNrSyncHashFromUrl();
    }, 400);
  };
  if (document.readyState === 'complete') {
    runScrub();
  } else {
    window.addEventListener('load', runScrub, { once: true });
  }
}

// Decoded #nr_sync settings waiting for the user's confirmation. Kept in memory only.
let pendingNrSyncPatch = null;

function parseNrSyncToken(rawToken) {
  if (!rawToken) return null;
  try {
    const payload = decodeBase64UrlJson(decodeURIComponent(rawToken));
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;

    const rawProviderId = String(payload.providerId || payload.p || '').trim();
    const hasEndpointFields = Boolean(
      rawProviderId || payload.protocol || payload.r || payload.baseUrl || payload.u
    );
    const rawKey = payload.apiKey ?? payload.k;
    const hasExplicitKey = typeof rawKey === 'string';
    if (!hasExplicitKey && hasEndpointFields) return null;

    const providerId = rawProviderId
      ? (PROVIDER_PRESETS[rawProviderId] ? rawProviderId : 'custom')
      : 'gemini';
    const preset = PROVIDER_PRESETS[providerId] || PROVIDER_PRESETS.gemini;
    const rawProtocol = String(payload.protocol || payload.r || preset.protocol || 'gemini').trim().toLowerCase();
    if (!['openai', 'gemini', 'anthropic'].includes(rawProtocol)) return null;

    const baseUrl = String(payload.baseUrl || payload.u || preset.baseUrl || '').trim();
    try {
      const parsedUrl = new URL(baseUrl);
      if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') return null;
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

    return {
      providerId,
      protocol: rawProtocol,
      baseUrl,
      apiKey,
      model,
      targetLang,
      customTargetLang,
      thinkingEffort,
      typographyMatch
    };
  } catch (_) {
    // The parse error can quote the decoded payload, so it is not logged
    console.warn('[NativeRead] Failed to decode #nr_sync payload');
    return null;
  }
}

function commitNrSyncPatch(patch) {
  const syncedAt = Date.now();
  saveSettings({
    ...patch,
    providerProfiles: normalizeProviderProfiles(loadSettings().providerProfiles, patch),
    syncedAt
  });
  dispatchPwaSyncEvent(syncedAt);
}

function applyNrSyncToken(rawToken) {
  const patch = parseNrSyncToken(rawToken);
  if (!patch) return false;
  commitNrSyncPatch(patch);
  return true;
}

// Any page can link here, so a link may not silently replace credentials that are already saved
function nrSyncNeedsConfirmation(patch) {
  const current = loadSettings();
  const profiles = normalizeProviderProfiles(current.providerProfiles, current);
  if (Object.keys(profiles).length === 0) return false;
  const cleanUrl = (url) => String(url || '').trim().replace(/\/+$/, '');
  const saved = profiles[patch.providerId];
  return !saved || saved.apiKey !== patch.apiKey || cleanUrl(saved.baseUrl) !== cleanUrl(patch.baseUrl);
}

function checkAndApplyNrSyncHash() {
  const hash = String(window.location.hash || '');
  if (!hash.includes('nr_sync=')) return false;

  const token = extractNrSyncTokenFromInput(hash);
  if (!token) {
    scheduleScrubNrSyncHash();
    return false;
  }

  try {
    const patch = parseNrSyncToken(token);
    if (!patch) return false;
    if (nrSyncNeedsConfirmation(patch)) {
      // Keep the first link while its dialog is open so the host cannot change under the user's finger
      pendingNrSyncPatch = pendingNrSyncPatch || patch;
      return false;
    }
    commitNrSyncPatch(patch);
    return true;
  } finally {
    // Allow @run-at document-idle Userscript to read #nr_sync before scrubbing the hash
    scheduleScrubNrSyncHash();
  }
}

// ============================================================
// 3. IndexedDB Persistent Cache (kct_cache_db_v2)
// ============================================================
const IDB_OPEN_TIMEOUT_MS = 3000;
let dbPromise = null;

function openCacheDB() {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB unavailable'));
  }
  if (dbPromise) return dbPromise;
  const currentPromise = new Promise((resolve, reject) => {
    let settled = false;
    let openReq = null;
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
      openReq = indexedDB.open(DB_NAME, DB_VERSION);
      openReq.onupgradeneeded = () => {
        const db = openReq.result;
        const store = db.objectStoreNames.contains(STORE_NAME)
          ? openReq.transaction.objectStore(STORE_NAME)
          : db.createObjectStore(STORE_NAME, { keyPath: 'key' });
        if (!store.indexNames.contains('ts')) {
          store.createIndex('ts', 'ts', { unique: false });
        }
      };
      openReq.onsuccess = () => finishOk(openReq.result);
      openReq.onerror = () => finishErr(openReq.error || new Error('IndexedDB open error'));
      openReq.onblocked = () => finishErr(new Error('IndexedDB open blocked'));
    } catch (err) {
      finishErr(err);
    }
  });
  dbPromise = currentPromise;
  return currentPromise;
}

async function cacheGetMany(keys) {
  const out = new Map();
  if (!Array.isArray(keys) || keys.length === 0) return out;
  try {
    const db = await openCacheDB();
    return await new Promise((resolve) => {
      let tx;
      try {
        tx = db.transaction(STORE_NAME, 'readonly');
      } catch (err) {
        if (err?.name === 'InvalidStateError') dbPromise = null;
        resolve(out);
        return;
      }
      const store = tx.objectStore(STORE_NAME);
      for (const k of keys) {
        const req = store.get(k);
        req.onsuccess = () => {
          if (req.result && typeof req.result.zh === 'string' && req.result.zh.trim()) {
            out.set(k, req.result.zh);
          }
        };
      }
      tx.oncomplete = () => resolve(out);
      tx.onerror = () => resolve(out);
      tx.onabort = () => resolve(out);
    });
  } catch (_) {
    return out;
  }
}

function deleteOldestCacheKeys(store, source, count) {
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

async function evictOldestCacheFraction(db, fraction = 0.2) {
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
      const total = countReq.result || 0;
      const toDelete = Math.max(1, Math.ceil(total * fraction));
      const cursorSource = store.indexNames.contains('ts') ? store.index('ts') : store;
      deleteOldestCacheKeys(store, cursorSource, toDelete);
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => resolve();
    tx.onabort = () => resolve();
  });
}

async function writeCacheEntriesOnce(db, entries) {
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
    entries.forEach((entry, idx) => {
      if (entry?.key && entry?.zh) {
        store.put({ key: entry.key, zh: entry.zh, ts: now + idx });
      }
    });
    const countReq = store.count();
    countReq.onsuccess = () => {
      const overflow = (countReq.result || 0) - MAX_CACHE_ENTRIES;
      if (overflow > 0 && store.indexNames.contains('ts')) {
        deleteOldestCacheKeys(store, store.index('ts'), overflow);
      }
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('IDB write failed'));
    tx.onabort = () => reject(tx.error || new Error('IDB write aborted'));
  });
}

async function cachePutMany(entries) {
  if (!Array.isArray(entries) || entries.length === 0) return;
  try {
    const db = await openCacheDB();
    try {
      await writeCacheEntriesOnce(db, entries);
    } catch (err) {
      if (err?.name === 'QuotaExceededError') {
        await evictOldestCacheFraction(db, 0.2);
        await writeCacheEntriesOnce(db, entries).catch(() => {});
      }
    }
  } catch (_) {}
}

async function cacheCount() {
  try {
    const db = await openCacheDB();
    return await new Promise((resolve) => {
      let tx;
      try {
        tx = db.transaction(STORE_NAME, 'readonly');
      } catch (err) {
        if (err?.name === 'InvalidStateError') dbPromise = null;
        resolve(0);
        return;
      }
      const req = tx.objectStore(STORE_NAME).count();
      req.onsuccess = () => resolve(req.result || 0);
      req.onerror = () => resolve(0);
    });
  } catch (_) {
    return 0;
  }
}

async function cacheClear() {
  try {
    const db = await openCacheDB();
    await new Promise((resolve) => {
      let tx;
      try {
        tx = db.transaction(STORE_NAME, 'readwrite');
      } catch (err) {
        if (err?.name === 'InvalidStateError') dbPromise = null;
        resolve();
        return;
      }
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch (_) {}
}

function buildCacheSignature(settings) {
  const lang = resolveTargetLanguage(settings);
  const glossaryHash = hashText(String(settings.customGlossary || '').trim());
  const customLang = lang.id === 'custom' ? String(settings.customTargetLang || '').trim() : '';
  const effort = settings.thinkingEffort || 'fastest';
  return `${settings.protocol}:${settings.model}:${effort}:${lang.id}:${customLang}:${glossaryHash}`;
}

// ============================================================
// 4. Direct Browser-to-LLM SSE Streaming & NDJSON Parser
// ============================================================
function buildLanguageGuidance(lang) {
  if (lang.id === 'zh-TW') {
    return [
      '目標語言：繁體中文（台灣慣用語與台灣繁體字形）。',
      '用語規範：請使用自然道地的台灣用語（例如：資料、欄位、函式、參數、迴圈、模型、特徵、驗證集、過度擬合、管線、程式碼、執行、錯誤訊息），切勿混用簡體字或中國大陸慣用語。'
    ].join('\n');
  }
  if (lang.id === 'zh-CN') {
    return '目标语言：简体中文（自然流利的中国大陆表达与技术术语）。';
  }
  return `Target language: ${lang.promptName}. Translate accurately using natural, idiomatic phrasing in that language.`;
}

function buildStreamSystemPrompt(settings, title = '') {
  const lang = resolveTargetLanguage(settings);
  const glossary = String(settings.customGlossary || '').trim();
  const glossarySection = (glossary && (lang.id === 'zh-TW' || lang.id === 'zh-CN'))
    ? `\n參考術語表：\n${glossary}\n`
    : '';
  return [
    'Expert technical & academic translator for whitepapers, AI/ML papers, software documentation, and web articles.',
    title ? `Document topic: ${String(title).slice(0, 120)}` : '',
    buildLanguageGuidance(lang),
    'Rules:',
    '1. Keep atomic placeholders [[C0]] (code), [[M0]] (math/citations), [[L0]] (untranslatable link) verbatim; paired tags [[A0]]…[[/A0]] (link) and [[S0]]…[[/S0]] (bold/italic) must each appear properly nested around the translated words corresponding to the original wrapped words—never rename, renumber, or remove them.',
    '2. Output STRICT NDJSON: exactly ONE JSON object per line in the format {"i":0,"t":"..."} matching every input index `i`, in order.',
    '3. NO markdown code fences (no ```), NO surrounding array [...], NO extra commentary.',
    '4. NEVER leave natural-language prose untranslated or echo the source text even if it starts with formulas or [[M0]] placeholders; ALWAYS translate all prose sentences into the target language.',
    glossarySection
  ].filter(Boolean).join('\n');
}

function extractNdjsonEntriesFromObject(obj) {
  const results = [];
  if (!obj || typeof obj !== 'object') return results;
  const pushEntry = (entry) => {
    if (!entry || typeof entry !== 'object') return;
    const rawIdx = entry.i ?? entry.id ?? entry.index;
    const rawText = typeof entry.t === 'string'
      ? entry.t
      : typeof entry.zh === 'string'
        ? entry.zh
        : typeof entry.translation === 'string'
          ? entry.translation
          : null;
    if (rawIdx !== undefined && rawText !== null) {
      const idx = Number(rawIdx);
      if (Number.isInteger(idx) && idx >= 0 && rawText.trim()) {
        results.push({ idx, text: rawText.trim() });
      }
    }
  };
  if (Array.isArray(obj)) {
    for (const it of obj) pushEntry(it);
  } else if (Array.isArray(obj.translations)) {
    for (const it of obj.translations) pushEntry(it);
  } else {
    pushEntry(obj);
  }
  return results;
}

function parseNdjsonLine(rawLine) {
  let clean = String(rawLine || '').trim();
  if (!clean || clean.startsWith('```') || clean === '[' || clean === ']' || clean === '],') {
    return [];
  }
  if (clean.startsWith('[') && clean.includes('{')) clean = clean.slice(1).trim();
  if (clean.endsWith(',')) clean = clean.slice(0, -1).trim();
  if (clean.endsWith(']') && !clean.startsWith('[')) clean = clean.slice(0, -1).trim();
  if (!clean) return [];

  try {
    return extractNdjsonEntriesFromObject(JSON.parse(clean));
  } catch (_) {
    const results = [];
    let start = clean.indexOf('{');
    while (start !== -1) {
      let depth = 0;
      let inStr = false;
      let escaped = false;
      let end = -1;
      for (let i = start; i < clean.length; i++) {
        const ch = clean[i];
        if (inStr) {
          if (escaped) escaped = false;
          else if (ch === '\\') escaped = true;
          else if (ch === '"') inStr = false;
        } else if (ch === '"') {
          inStr = true;
        } else if (ch === '{') {
          depth += 1;
        } else if (ch === '}') {
          depth -= 1;
          if (depth === 0) {
            end = i;
            break;
          }
        }
      }
      if (end === -1) break;
      try {
        results.push(...extractNdjsonEntriesFromObject(JSON.parse(clean.slice(start, end + 1))));
      } catch (_) {}
      start = clean.indexOf('{', end + 1);
    }
    return results;
  }
}

function extractStreamTextDelta(protocol, chunkObj) {
  if (!chunkObj || typeof chunkObj !== 'object') return '';
  if (protocol === 'gemini') {
    const parts = chunkObj?.candidates?.[0]?.content?.parts || [];
    let out = '';
    for (const part of parts) {
      if (part && !part.thought && typeof part.text === 'string') {
        out += part.text;
      }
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
  const choice = chunkObj?.choices?.[0];
  if (!choice) return '';
  if (typeof choice?.delta?.content === 'string') return choice.delta.content;
  if (typeof choice?.message?.content === 'string') return choice.message.content;
  return '';
}

function buildGeminiRequestBody(settings, messages) {
  const systemMsg = messages.find((m) => m.role === 'system');
  const userMsgs = messages.filter((m) => m.role !== 'system');
  const normModel = String(settings.model || '').replace(/^models\//i, '').trim().toLowerCase();
  const isGemini3Or4 = /^gemini-(?:3|4)(?:[.\-]|$)/.test(normModel);

  const generationConfig = {};
  if (!isGemini3Or4) {
    generationConfig.temperature = Number(settings.temperature ?? 0.2);
  }
  const thinkingConfig = resolveThinkingConfig(settings.model, settings.thinkingEffort || 'fastest');
  if (thinkingConfig) {
    generationConfig.thinkingConfig = thinkingConfig;
  }

  const body = {
    contents: userMsgs.map((m) => ({
      role: m.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: m.content }]
    })),
    generationConfig
  };
  if (systemMsg) {
    body.systemInstruction = { parts: [{ text: systemMsg.content }] };
  }
  return body;
}

function buildOpenAIRequestBody(settings, messages, stream = true) {
  return tuneRequestBody(settings, {
    model: String(settings.model || '').trim(),
    messages,
    stream: Boolean(stream),
    temperature: Number(settings.temperature ?? 0.2)
  });
}

function redactApiKeyText(msg, apiKey, settings = null) {
  let out = String(msg || '');
  const keys = new Set();
  const clean = sanitizeApiKey(apiKey);
  if (clean) keys.add(clean);
  if (settings && typeof settings === 'object') {
    const kMain = sanitizeApiKey(settings.apiKey);
    if (kMain) keys.add(kMain);
    if (settings.providerProfiles && typeof settings.providerProfiles === 'object') {
      for (const prof of Object.values(settings.providerProfiles)) {
        const pk = sanitizeApiKey(prof?.apiKey);
        if (pk) keys.add(pk);
      }
    }
  }
  for (const k of keys) {
    if (k && k.length >= 6) {
      out = out.split(k).join('[REDACTED_KEY]');
    }
  }
  return out;
}

const providerConcurrencyState = new Map();
const providerSlowedUntil = new Map(); // slot key -> time; one request at a time until then
const PROVIDER_SLOWED_MS = 90000;
const RATE_LIMITS_KEY = 'kct_rate_limits_v1';

try {
  importRateLimits(JSON.parse(localStorage.getItem(RATE_LIMITS_KEY) || '{}'));
} catch (_) {}

function noteProviderSlowed(settings, status) {
  providerSlowedUntil.set(getProviderSlotKey(settings), Date.now() + PROVIDER_SLOWED_MS);
  if (status !== 429) return;
  try {
    localStorage.setItem(RATE_LIMITS_KEY, JSON.stringify(noteRateLimit(settings.baseUrl)));
  } catch (_) {}
}

function getProviderSlotKey(settings) {
  return `${settings?.providerId || 'custom'}|${settings?.protocol || 'openai'}|${String(settings?.baseUrl || '').trim()}`;
}

function isProviderSlowed(settings) {
  return Date.now() < (providerSlowedUntil.get(getProviderSlotKey(settings)) || 0);
}

function getProviderLimit(settings) {
  return isProviderSlowed(settings) ? 1 : getMaxParallelRequests(settings?.baseUrl);
}

async function acquireProviderSlot(settings, signal) {
  const key = getProviderSlotKey(settings);
  let entry = providerConcurrencyState.get(key);
  if (!entry) {
    entry = { active: 0, waiters: [] };
    providerConcurrencyState.set(key, entry);
  }
  if (signal?.aborted) {
    throw new DOMException('The operation was aborted.', 'AbortError');
  }
  while (entry.active >= getProviderLimit(settings)) {
    await new Promise((resolve, reject) => {
      let settled = false;
      const onAbort = () => {
        if (settled) return;
        settled = true;
        entry.waiters = entry.waiters.filter((w) => w !== wake);
        reject(new DOMException('The operation was aborted.', 'AbortError'));
      };
      const wake = () => {
        if (settled) return;
        settled = true;
        if (signal) signal.removeEventListener('abort', onAbort);
        resolve();
      };
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      entry.waiters.push(wake);
    });
  }
  entry.active += 1;
  return () => {
    entry.active = Math.max(0, entry.active - 1);
    // Each woken request checks the limit again before it starts
    const free = Math.max(0, getProviderLimit(settings) - entry.active);
    for (const wake of entry.waiters.splice(0, free)) wake();
  };
}

function createIncrementalJsonScanner(onObjectStr) {
  let buf = '';
  let depth = 0;
  let inStr = false;
  let esc = false;
  let objStart = -1;

  return {
    push(chunk) {
      if (!chunk) return;
      const offset = buf.length;
      buf += chunk;
      for (let i = offset; i < buf.length; i++) {
        const ch = buf[i];
        if (inStr) {
          if (esc) esc = false;
          else if (ch === '\\') esc = true;
          else if (ch === '"') inStr = false;
          continue;
        }
        if (ch === '"') {
          inStr = true;
        } else if (ch === '{') {
          if (depth === 0) objStart = i;
          depth += 1;
        } else if (ch === '}') {
          if (depth > 0) {
            depth -= 1;
            if (depth === 0 && objStart !== -1) {
              const objStr = buf.slice(objStart, i + 1);
              onObjectStr(objStr);
              objStart = -1;
            }
          }
        }
      }
      if (depth === 0 && objStart === -1) {
        buf = '';
      } else if (objStart > 0) {
        buf = buf.slice(objStart);
        objStart = 0;
      }
    },
    flush() {
      if (buf.trim()) {
        onObjectStr(buf);
      }
      buf = '';
      depth = 0;
      inStr = false;
      esc = false;
      objStart = -1;
    }
  };
}

function isHardQuota429(status, bodyText) {
  if (status !== 429) return false;
  return /quota exceeded|exceeded your current quota|daily limit|insufficient_quota|billing|配額上限|額度已用盡/i.test(
    String(bodyText || '')
  );
}

const CONNECT_TIMEOUT_MS = 25000;
const CHUNK_IDLE_TIMEOUT_MS = 28000;

function parseRetryAfterMs(headerVal) {
  if (!headerVal) return 0;
  const num = Number(headerVal);
  if (Number.isFinite(num) && num > 0) {
    return Math.min(30000, Math.round(num * 1000));
  }
  const ts = Date.parse(headerVal);
  if (Number.isFinite(ts)) {
    const delta = ts - Date.now();
    if (delta > 0) return Math.min(30000, delta);
  }
  return 0;
}

function computeMobileBackoffMs(status, attempt, retryAfterMs = 0) {
  if (retryAfterMs > 0) {
    return Math.min(30000, retryAfterMs + Math.round(Math.random() * 400));
  }
  if (status === 429) {
    const base = Math.min(12000, 3000 * (2 ** Math.max(0, attempt - 1)));
    return Math.round(base * (0.85 + Math.random() * 0.3));
  }
  if (status === 503 || status === 529) {
    const base = Math.min(8000, 1500 * (2 ** Math.max(0, attempt - 1)));
    return Math.round(base * (0.85 + Math.random() * 0.3));
  }
  const base = Math.min(5000, 900 * attempt);
  return Math.round(base + Math.random() * 350);
}

function sleepWithAbort(ms, signal) {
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
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

function buildHttpError(status, statusText, rawBodyText, apiKey, settings = null) {
  const safeBody = redactApiKeyText(String(rawBodyText || '').slice(0, 260), apiKey, settings);
  const msg = `HTTP ${status}: ${safeBody || statusText || 'Request failed'}`;
  const err = new Error(msg);
  err.httpStatus = status;
  if (status === 401 || status === 403) {
    err.errorCode = 'AUTH_ERROR';
    err.retryable = false;
  } else if (status === 404) {
    err.errorCode = 'HTTP_404';
    err.retryable = false;
  } else if (status === 429) {
    err.errorCode = 'RATE_LIMIT';
    err.retryable = !isHardQuota429(status, rawBodyText);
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

function isFallbackEligibleMobileError(err, signal) {
  if (signal?.aborted) return false;
  if (err?.name === 'AbortError' && err?.errorCode !== 'TIMEOUT') return false;
  const code = String(err?.errorCode || '');
  const status = Number(err?.httpStatus || 0);
  if (code === 'NO_API_KEY' || code === 'INVALID_API_KEY_CHARS' || code === 'NO_MODEL' || code === 'AUTH_ERROR') return false;
  if (status === 400 || status === 401 || status === 403 || status === 404) return false;
  if (status === 429 || status === 503 || status === 529 || status >= 500) return true;
  if (code === 'OVERLOADED' || code === 'RATE_LIMIT' || code === 'SERVER_ERROR' || code === 'TIMEOUT' || code === 'NETWORK_ERROR') return true;
  if (err?.retryable) return true;
  return /high demand|overloaded|timeout|timed out|failed to fetch|networkerror|load failed/i.test(
    String(err?.message || '')
  );
}

async function streamTranslateBatchWithCache(
  settings,
  items,
  docTitle,
  onItem,
  signal,
  { allowEchoRetry = true, allowFallback = true, allowMissingRetry = true } = {}
) {
  if (!items || items.length === 0) return { fallbackUsed: null, missing: [] };

  const cleanKey = sanitizeApiKey(settings.apiKey);
  if (!cleanKey && !allowsEmptyApiKey(settings.providerId, settings.baseUrl)) {
    const err = new Error('請先到「設定」填寫 API Key，或匯入電腦的同步連結');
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
    const err = new Error('還沒有選擇模型，請到「設定」選擇');
    err.errorCode = 'NO_MODEL';
    throw err;
  }

  const langInfo = resolveTargetLanguage(settings);
  const sig = buildCacheSignature(settings);
  const cacheKeys = items.map((it) => `${sig}::${it.key}`);
  const cachedHits = await cacheGetMany(cacheKeys);

  const uncachedItems = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const hit = cachedHits.get(cacheKeys[i]);
    if (hit && !isUntranslatedEcho(item.text, hit, langInfo.id)) {
      onItem(item.key, hit, true);
    } else {
      uncachedItems.push(item);
    }
  }

  if (uncachedItems.length === 0) return { fallbackUsed: null, missing: [] };

  const releaseSlot = await acquireProviderSlot(settings, signal);
  const emittedIndices = new Set();
  const toCache = [];
  const echoedItems = [];

  try {
    const endpoint = resolveStreamEndpoint(settings);
    const payload = uncachedItems.map((it, idx) => ({ i: idx, text: it.text }));
    const messages = [
      { role: 'system', content: buildStreamSystemPrompt(settings, docTitle) },
      { role: 'user', content: JSON.stringify(payload) }
    ];

    const headers = buildProviderAuthHeaders(settings, cleanKey);
    let bodyObj;
    if (settings.protocol === 'gemini') {
      bodyObj = buildGeminiRequestBody(settings, messages);
    } else if (settings.protocol === 'anthropic') {
      bodyObj = tuneRequestBody(
        settings,
        buildAnthropicMessagesBody(settings, messages, { stream: true, maxTokens: 32000 })
      );
    } else {
      bodyObj = buildOpenAIRequestBody(settings, messages, true);
    }

    let bodyJson = JSON.stringify(bodyObj);
    let relaxTries = 0;
    const maxAttempts = 4;
    let response = null;
    let lastAttemptErr = null;
    let activeTimeoutCtrl = null;
    let activeTimedOut = false;

    const createLinkedController = (timeoutMs) => {
      const child = new AbortController();
      activeTimedOut = false;
      const onParentAbort = () => {
        try { child.abort(); } catch (_) {}
      };
      if (signal) {
        if (signal.aborted) child.abort();
        else signal.addEventListener('abort', onParentAbort, { once: true });
      }
      const timerId = setTimeout(() => {
        activeTimedOut = true;
        try { child.abort(); } catch (_) {}
      }, timeoutMs);
      return {
        controller: child,
        clearConnectTimer() {
          clearTimeout(timerId);
        },
        cleanup(currentTimer) {
          clearTimeout(timerId);
          if (currentTimer) clearTimeout(currentTimer);
          if (signal) signal.removeEventListener('abort', onParentAbort);
        }
      };
    };

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      if (signal?.aborted) {
        throw new DOMException('The operation was aborted.', 'AbortError');
      }
      const linked = createLinkedController(CONNECT_TIMEOUT_MS);
      activeTimeoutCtrl = linked;
      try {
        const resp = await fetch(endpoint, {
          method: 'POST',
          headers,
          body: bodyJson,
          signal: linked.controller.signal
        });
        if (resp.ok) {
          linked.clearConnectTimer();
          response = resp;
          lastAttemptErr = null;
          break;
        }
        linked.cleanup();
        const errText = await resp.text().catch(() => '');
        if (resp.status === 400 && relaxTries < 4 && relaxRequestBody(settings, errText, bodyObj)) {
          relaxTries += 1;
          bodyJson = JSON.stringify(bodyObj);
          attempt -= 1;
          continue;
        }
        if ([429, 503, 529].includes(resp.status)) {
          noteProviderSlowed(settings, resp.status);
        }
        const httpErr = buildHttpError(resp.status, resp.statusText, errText, cleanKey, settings);
        lastAttemptErr = httpErr;
        if (!httpErr.retryable || attempt >= maxAttempts) {
          break;
        }
        const retryAfterMs = parseRetryAfterMs(resp.headers.get('retry-after'));
        const waitMs = computeMobileBackoffMs(resp.status, attempt, retryAfterMs);
        await sleepWithAbort(waitMs, signal);
      } catch (fetchErr) {
        linked.cleanup();
        if (signal?.aborted) {
          throw fetchErr;
        }
        if (activeTimedOut) {
          const timeoutErr = new Error('請求連線逾時（25 秒無回應）');
          timeoutErr.errorCode = 'TIMEOUT';
          timeoutErr.retryable = true;
          lastAttemptErr = timeoutErr;
        } else {
          if (fetchErr?.name === 'AbortError') throw fetchErr;
          const redactedMsg = redactApiKeyText(fetchErr?.message || 'Network error', cleanKey, settings);
          const netErr = new Error(redactedMsg);
          netErr.errorCode = fetchErr?.errorCode || 'NETWORK_ERROR';
          netErr.retryable = true;
          lastAttemptErr = netErr;
        }
        if (attempt >= maxAttempts) {
          break;
        }
        const waitMs = computeMobileBackoffMs(0, attempt, 0);
        await sleepWithAbort(waitMs, signal);
      }
    }

    if (!response) {
      if (allowFallback && isFallbackEligibleMobileError(lastAttemptErr, signal)) {
        const fbSettings = resolveFallbackSettings(settings);
        if (fbSettings) {
          const fbResult = await streamTranslateBatchWithCache(
            fbSettings,
            uncachedItems,
            docTitle,
            onItem,
            signal,
            { allowEchoRetry, allowFallback: false, allowMissingRetry }
          );
          return {
            fallbackUsed: {
              providerId: fbSettings.providerId,
              label: PROVIDER_PRESETS[fbSettings.providerId]?.label || fbSettings.providerId,
              model: fbSettings.model
            },
            missing: fbResult.missing
          };
        }
      }
      throw lastAttemptErr || new Error('翻譯請求失敗');
    }

    const handleDecodedLine = (line) => {
      const entries = parseNdjsonLine(line);
      for (const entry of entries) {
        if (entry.idx >= 0 && entry.idx < uncachedItems.length && !emittedIndices.has(entry.idx)) {
          emittedIndices.add(entry.idx);
          const item = uncachedItems[entry.idx];
          const isEcho = isUntranslatedEcho(item.text, entry.text, langInfo.id);
          if (isEcho && allowEchoRetry) {
            echoedItems.push(item);
            continue;
          }
          onItem(item.key, entry.text, false);
          if (!isEcho) {
            toCache.push({ key: `${sig}::${item.key}`, zh: entry.text });
          }
        }
      }
    };

    const scanner = createIncrementalJsonScanner(handleDecodedLine);

    try {
      const contentType = String(response.headers.get('content-type') || '').toLowerCase();
      if (!response.body || (contentType.includes('application/json') && !contentType.includes('event-stream'))) {
        activeTimeoutCtrl?.cleanup();
        const data = await response.json();
        const fullText = Array.isArray(data)
          ? data.map((c) => extractStreamTextDelta(settings.protocol, c)).join('')
          : extractStreamTextDelta(settings.protocol, data);
        scanner.push(String(fullText || ''));
        scanner.flush();
      } else {
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let sseBuffer = '';

        const processSseLine = (rawSseLine) => {
          const line = rawSseLine.trim();
          if (!line.startsWith('data:')) return;
          const dataStr = line.slice(5).trim();
          if (!dataStr || dataStr === '[DONE]') return;
          let chunkObj;
          try {
            chunkObj = JSON.parse(dataStr);
          } catch (_) {
            return;
          }
          if (settings.protocol === 'anthropic') {
            const ant = extractAnthropicStreamDelta(chunkObj);
            if (ant.error) {
              const streamErr = new Error(redactApiKeyText(ant.error, cleanKey, settings));
              streamErr.errorCode = 'SERVER_ERROR';
              streamErr.retryable = true;
              throw streamErr;
            }
          }
          if (chunkObj?.error) {
            const errTxt = typeof chunkObj.error === 'string'
              ? chunkObj.error
              : (chunkObj.error.message || JSON.stringify(chunkObj.error));
            const streamErr = new Error(redactApiKeyText(errTxt, cleanKey, settings));
            streamErr.httpStatus = Number(chunkObj.error?.code || 0) || 0;
            throw streamErr;
          }
          const delta = extractStreamTextDelta(settings.protocol, chunkObj);
          if (delta) {
            scanner.push(delta);
          }
        };

        let chunkTimer = null;
        try {
          while (true) {
            if (chunkTimer) clearTimeout(chunkTimer);
            activeTimedOut = false;
            chunkTimer = activeTimeoutCtrl
              ? setTimeout(() => {
                  activeTimedOut = true;
                  try { activeTimeoutCtrl.controller.abort(); } catch (_) {}
                }, CHUNK_IDLE_TIMEOUT_MS)
              : null;
            const { value, done } = await reader.read();
            if (done) break;
            sseBuffer += decoder.decode(value, { stream: true });
            let nl;
            while ((nl = sseBuffer.indexOf('\n')) !== -1) {
              const sseLine = sseBuffer.slice(0, nl);
              sseBuffer = sseBuffer.slice(nl + 1);
              processSseLine(sseLine);
            }
          }
        } catch (streamReadErr) {
          if (!signal?.aborted && activeTimedOut) {
            const tErr = new Error('串流接收逾時（28 秒無新資料）');
            tErr.errorCode = 'TIMEOUT';
            tErr.retryable = true;
            throw tErr;
          }
          throw streamReadErr;
        } finally {
          activeTimeoutCtrl?.cleanup(chunkTimer);
        }
        if (sseBuffer.trim()) processSseLine(sseBuffer);
        scanner.flush();
      }
    } finally {
      activeTimeoutCtrl?.cleanup();
      if (toCache.length > 0) {
        await cachePutMany(toCache).catch(() => {});
        updateCacheCountUI();
      }
    }
  } finally {
    releaseSlot();
  }

  let missing = uncachedItems.filter((_, idx) => !emittedIndices.has(idx));
  let fallbackUsed = null;
  if (missing.length > 0 && allowMissingRetry && !signal?.aborted) {
    const nothingReturned = emittedIndices.size === 0;
    const requested = missing.length;
    try {
      const retry = await streamTranslateBatchWithCache(settings, missing, docTitle, onItem, signal, {
        allowEchoRetry,
        allowFallback,
        allowMissingRetry: false
      });
      missing = retry.missing;
      fallbackUsed = retry.fallbackUsed;
    } catch (err) {
      // Part of the batch already arrived: report the rest as missing so later batches still run
      if (nothingReturned || signal?.aborted) throw err;
    }
    if (nothingReturned && missing.length === requested) {
      const emptyErr = new Error('模型沒有回傳譯文，請重試或改用其他模型');
      emptyErr.errorCode = 'EMPTY_RESPONSE';
      emptyErr.retryable = true;
      throw emptyErr;
    }
  }

  if (echoedItems.length > 0 && allowEchoRetry && !signal?.aborted) {
    const echoRetry = await streamTranslateBatchWithCache(settings, echoedItems, docTitle, onItem, signal, {
      allowEchoRetry: false,
      allowFallback,
      allowMissingRetry: false
    });
    missing = missing.concat(echoRetry.missing);
    fallbackUsed = fallbackUsed || echoRetry.fallbackUsed;
  }
  return { fallbackUsed, missing };
}

// ============================================================
// 5. DOM References & App State
// ============================================================
const dom = {
  syncBanner: document.getElementById('syncBanner'),
  syncBannerText: document.getElementById('syncBannerText'),
  syncBannerClose: document.getElementById('syncBannerClose'),
  syncConfirmDialog: document.getElementById('syncConfirmDialog'),
  syncConfirmHost: document.getElementById('syncConfirmHost'),

  globalStatusBadge: document.getElementById('globalStatusBadge'),
  globalStatusText: document.getElementById('globalStatusText'),
  globalProviderSelect: document.getElementById('globalProviderSelect'),
  globalLangSelect: document.getElementById('globalLangSelect'),

  // First-Screen Quick Sync Card
  quickSetupCard: document.getElementById('quickSetupCard'),
  quickSetupDesc: document.getElementById('quickSetupDesc'),
  quickSyncInput: document.getElementById('quickSyncInput'),
  quickSyncImportBtn: document.getElementById('quickSyncImportBtn'),
  quickSyncPasteBtn: document.getElementById('quickSyncPasteBtn'),
  quickOpenSettingsBtn: document.getElementById('quickOpenSettingsBtn'),
  quickSyncStatus: document.getElementById('quickSyncStatus'),

  tabPanels: {
    pdf: document.getElementById('tab-pdf'),
    web: document.getElementById('tab-web'),
    install: document.getElementById('tab-install'),
    settings: document.getElementById('tab-settings')
  },
  navButtons: Array.from(document.querySelectorAll('.nr-nav-tab')),

  // PDF Tab
  pdfModeSegmented: document.getElementById('pdfModeSegmented'),
  pdfPageIndicator: document.getElementById('pdfPageIndicator'),
  pdfZoomOutBtn: document.getElementById('pdfZoomOutBtn'),
  pdfZoomResetBtn: document.getElementById('pdfZoomResetBtn'),
  pdfZoomInBtn: document.getElementById('pdfZoomInBtn'),
  pdfOpenFileTopBtn: document.getElementById('pdfOpenFileTopBtn'),
  pdfFileInput: document.getElementById('pdfFileInput'),
  pdfEmptyState: document.getElementById('pdfEmptyState'),
  pdfEmptyOpenBtn: document.getElementById('pdfEmptyOpenBtn'),
  pdfUrlForm: document.getElementById('pdfUrlForm'),
  pdfUrlInput: document.getElementById('pdfUrlInput'),
  pdfLoadingState: document.getElementById('pdfLoadingState'),
  pdfLoadingTitle: document.getElementById('pdfLoadingTitle'),
  pdfLoadingSub: document.getElementById('pdfLoadingSub'),
  pdfErrorState: document.getElementById('pdfErrorState'),
  pdfErrorTitle: document.getElementById('pdfErrorTitle'),
  pdfErrorDetail: document.getElementById('pdfErrorDetail'),
  pdfRetryUrlBtn: document.getElementById('pdfRetryUrlBtn'),
  pdfErrorOpenFileBtn: document.getElementById('pdfErrorOpenFileBtn'),
  pdfOpenSourceBtn: document.getElementById('pdfOpenSourceBtn'),
  pdfErrorUrlBtn: document.getElementById('pdfErrorUrlBtn'),
  pdfErrorBackBtn: document.getElementById('pdfErrorBackBtn'),
  pdfOpenDialog: document.getElementById('pdfOpenDialog'),
  pdfDialogFileBtn: document.getElementById('pdfDialogFileBtn'),
  pdfDialogUrlForm: document.getElementById('pdfDialogUrlForm'),
  pdfDialogUrlInput: document.getElementById('pdfDialogUrlInput'),
  pdfDialogCloseBtn: document.getElementById('pdfDialogCloseBtn'),
  pdfPagesContainer: document.getElementById('pdfPagesContainer'),

  // Web Tab
  webModeSegmented: document.getElementById('webModeSegmented'),
  webFontSegmented: document.getElementById('webFontSegmented'),
  webUrlForm: document.getElementById('webUrlForm'),
  webUrlInput: document.getElementById('webUrlInput'),
  webPasteDetails: document.getElementById('webPasteDetails'),
  webRawInput: document.getElementById('webRawInput'),
  webClearRawBtn: document.getElementById('webClearRawBtn'),
  webTranslateRawBtn: document.getElementById('webTranslateRawBtn'),
  webArticleCard: document.getElementById('webArticleCard'),
  webArticleSource: document.getElementById('webArticleSource'),
  webArticleProgress: document.getElementById('webArticleProgress'),
  webArticleRetryBtn: document.getElementById('webArticleRetryBtn'),
  webArticleTitle: document.getElementById('webArticleTitle'),
  webArticleBody: document.getElementById('webArticleBody'),

  // Install Tab
  installSyncStatusCard: document.getElementById('installSyncStatusCard'),
  installSyncStatusBadge: document.getElementById('installSyncStatusBadge'),
  installSyncStatusTitle: document.getElementById('installSyncStatusTitle'),
  installSyncStatusDesc: document.getElementById('installSyncStatusDesc'),
  btnInstallApplySync: document.getElementById('btnInstallApplySync'),
  btnInstallCopySync: document.getElementById('btnInstallCopySync'),
  cardChromeGuide: document.getElementById('cardChromeGuide'),
  cardSafariGuide: document.getElementById('cardSafariGuide'),
  btnPwaInstall: document.getElementById('btnPwaInstall'),
  pwaInstallStatus: document.getElementById('pwaInstallStatus'),
  btnCopyShortcutPrefix: document.getElementById('btnCopyShortcutPrefix'),
  bookmarkletCodeBox: document.getElementById('bookmarkletCodeBox'),
  copyBookmarkletBtn: document.getElementById('copyBookmarkletBtn'),

  // Settings Tab
  pwaSyncBridgeBox: document.getElementById('pwaSyncBridgeBox'),
  pwaSyncImportInput: document.getElementById('pwaSyncImportInput'),
  pwaSyncImportBtn: document.getElementById('pwaSyncImportBtn'),
  pwaSyncCopyBtn: document.getElementById('pwaSyncCopyBtn'),
  pwaSyncImportStatus: document.getElementById('pwaSyncImportStatus'),
  settingsForm: document.getElementById('settingsForm'),
  setProvider: document.getElementById('setProvider'),
  setProtocol: document.getElementById('setProtocol'),
  setProviderHint: document.getElementById('setProviderHint'),
  savedProvidersRow: document.getElementById('savedProvidersRow'),
  setApiKey: document.getElementById('setApiKey'),
  toggleApiKeyVisBtn: document.getElementById('toggleApiKeyVisBtn'),
  setModel: document.getElementById('setModel'),
  fetchModelsBtn: document.getElementById('fetchModelsBtn'),
  modelSuggestions: document.getElementById('modelSuggestions'),
  modelListHint: document.getElementById('modelListHint'),
  modelChipsRow: document.getElementById('modelChipsRow'),
  setBaseUrl: document.getElementById('setBaseUrl'),
  setFallbackProvider: document.getElementById('setFallbackProvider'),
  setTargetLang: document.getElementById('setTargetLang'),
  customLangField: document.getElementById('customLangField'),
  setCustomTargetLang: document.getElementById('setCustomTargetLang'),
  setThinkingEffort: document.getElementById('setThinkingEffort'),
  setTypographyMatch: document.getElementById('setTypographyMatch'),
  setGlossary: document.getElementById('setGlossary'),
  testApiBtn: document.getElementById('testApiBtn'),
  clearCacheBtn: document.getElementById('clearCacheBtn'),
  cacheCountLabel: document.getElementById('cacheCountLabel'),
  settingsTestResult: document.getElementById('settingsTestResult'),

  // Compare Sheet
  comparePopover: document.getElementById('comparePopover'),
  compareOrigText: document.getElementById('compareOrigText'),
  compareTransText: document.getElementById('compareTransText'),
  copyOrigBtn: document.getElementById('copyOrigBtn'),
  copyTransBtn: document.getElementById('copyTransBtn'),
  compareCloseBtn: document.getElementById('compareCloseBtn')
};

const state = {
  settings: loadSettings(),
  activeTab: 'pdf',
  tabScroll: {},
  pdfPosition: null,
  pdfMode: 'overlay',
  zoom: 1.0,
  baseFitScale: 1.0,
  pdfOpenToken: 0, // latest request to open a PDF
  docLoadToken: 0, // document currently shown
  translationEpoch: 0,

  pdfDoc: null,
  numPages: 0,
  currentPage: 1,
  docTitle: '',
  sourceUrl: '',
  defaultPageWidth: 612,
  defaultPageHeight: 792,

  pages: new Map(),
  translations: new Map(),
  mathPlaceholdersByKey: new Map(),
  skippedEchoKeys: new Set(),
  cachedKeys: new Set(),
  lastError: '',
  lastErrorCode: '',
  lastErrorDetail: '',
  fallbackNotice: '',

  renderObserver: null,
  pageTrackObserver: null,
  activeAbortControllers: new Set(),

  activeCompareAnchor: null,
  activeComparePara: null,

  webAbortController: null,
  webFetchController: null,
  pdfLoadController: null
};

// ============================================================
// 6. Navigation, Banner & Global Status UI
// ============================================================
const BANNER_AUTO_HIDE_MS = 4000;
let bannerTimer = null;

// type: 'success' closes by itself; 'error' and 'notice' stay until the user closes them
function showSyncBanner(message, type = 'success') {
  clearTimeout(bannerTimer);
  dom.syncBannerText.textContent = message;
  dom.syncBanner.hidden = false;
  if (type === 'success') {
    bannerTimer = setTimeout(() => {
      dom.syncBanner.hidden = true;
    }, BANNER_AUTO_HIDE_MS);
  }
}

function switchTab(tabId) {
  if (!dom.tabPanels[tabId]) return;
  const prevTab = state.activeTab;
  if (prevTab !== tabId) {
    if (prevTab === 'pdf') capturePdfPosition();
    state.tabScroll[prevTab] = window.scrollY;
  }
  state.activeTab = tabId;
  for (const [id, panel] of Object.entries(dom.tabPanels)) {
    const active = id === tabId;
    panel.hidden = !active;
    panel.classList.toggle('is-active', active);
  }
  for (const btn of dom.navButtons) {
    btn.classList.toggle('is-active', btn.dataset.tab === tabId);
    if (btn.dataset.tab === tabId) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  }
  closeComparePopover();
  // All panels share the window scroll. Restore it right away, before the observers see other pages.
  if (prevTab !== tabId && !(tabId === 'pdf' && restorePdfPosition())) {
    window.scrollTo({ top: state.tabScroll[tabId] || 0, behavior: 'instant' });
  }
}

function setGlobalStatus(statusState, text, tooltip = '') {
  dom.globalStatusBadge.dataset.state = statusState;
  dom.globalStatusText.textContent = text;
  dom.globalStatusText.title = tooltip || text;
}

function applyRootLanguageFonts(settings) {
  const lang = resolveTargetLanguage(settings);
  document.documentElement.style.setProperty('--nr-font-serif', lang.serifFontStack);
  document.documentElement.style.setProperty('--nr-font-sans', lang.sansFontStack);
  document.documentElement.style.setProperty('--nr-font-mono', lang.monoFontStack);
}

function populateLanguageDropdowns() {
  const currentLang = state.settings.targetLang || 'zh-TW';
  for (const selectEl of [dom.globalLangSelect, dom.setTargetLang]) {
    selectEl.replaceChildren();
    for (const [id, info] of Object.entries(TARGET_LANGUAGES)) {
      const opt = document.createElement('option');
      opt.value = id;
      if (selectEl === dom.globalLangSelect) opt.textContent = info.shortLabel; // leaves room for the status text
      else opt.textContent = id === 'custom' && state.settings.customTargetLang
        ? `自訂 (${state.settings.customTargetLang})`
        : info.label;
      selectEl.appendChild(opt);
    }
    selectEl.value = TARGET_LANGUAGES[currentLang] ? currentLang : 'zh-TW';
  }
}

// ============================================================
// 7. PDF Reader & Geometric Paragraph Engine (Tab 1)
// ============================================================
function showPdfStage(stage) {
  dom.pdfEmptyState.hidden = stage !== 'empty';
  dom.pdfLoadingState.hidden = stage !== 'loading';
  dom.pdfErrorState.hidden = stage !== 'error';
  dom.pdfPagesContainer.hidden = stage !== 'pages';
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

function updatePdfStatusBadge() {
  if (state.lastError) {
    setGlobalStatus('error', state.lastError, state.lastErrorDetail || state.lastError);
    return;
  }
  if (!state.pdfDoc) {
    setGlobalStatus('idle', '就緒');
    return;
  }
  let total = 0;
  let translated = 0;
  let active = 0;
  let incomplete = false;
  for (const pageRec of state.pages.values()) {
    if (pageRec.translationInFlight) active += 1;
    if (pageRec.incompleteRuns > 0 && pageRec.translatedEpoch !== state.translationEpoch) incomplete = true;
    for (const para of pageRec.translatableParagraphs || []) {
      total += 1;
      if (state.translations.has(para.key) || state.skippedEchoKeys.has(para.key)) translated += 1;
    }
  }
  if (active > 0) {
    setGlobalStatus('streaming', total > 0 ? `翻譯中 ${translated}/${total}` : '串流翻譯中...');
  } else if (incomplete) {
    setGlobalStatus('warn', `已譯 ${translated}/${total}`, '有段落沒有譯文，點一下重試');
  } else if (translated > 0) {
    const suffix = state.fallbackNotice ? `（${state.fallbackNotice}）` : '';
    setGlobalStatus('done', `已譯 ${translated} 段${suffix}`);
  } else {
    setGlobalStatus('idle', `共 ${state.numPages} 頁`);
  }
}

function setPdfMode(nextMode) {
  if (!['overlay', 'split', 'original'].includes(nextMode)) return;
  state.pdfMode = nextMode;
  dom.tabPanels.pdf.dataset.mode = nextMode;
  closeComparePopover();

  for (const btn of dom.pdfModeSegmented.querySelectorAll('.nr-seg-btn')) {
    const active = btn.dataset.mode === nextMode;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  }

  if (nextMode === 'overlay') {
    requestAnimationFrame(() => {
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
    });
  }
}

// PDF extraction/math/sampling helpers live in ./pdf-layout.mjs

function fitOverlayTypography(el, para, maxHeight, boxWidth) {
  const startScale = para.isHeading ? 0.96 : 0.94;
  const minFs = Math.max(7.5, para.fontSize * 0.58);
  let fs = Math.max(minFs, para.fontSize * startScale);
  let lh = para.lineCount === 1 ? 1.24 : Math.max(1.22, Math.min(1.46, para.avgLineHeightRatio));

  el.style.fontSize = `${fs.toFixed(2)}px`;
  el.style.lineHeight = lh.toFixed(2);
  el.style.maxHeight = '';
  el.classList.remove('is-clipped');

  const fits = () => el.scrollHeight <= maxHeight + 1 && el.scrollWidth <= boxWidth + 2;
  let guard = 0;
  while (!fits() && fs > minFs + 0.15 && guard < 18) {
    fs = Math.max(minFs, fs * 0.92);
    if (lh > 1.18) lh = Math.max(1.18, lh - 0.03);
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
      toggleComparePopover(el, para, state.translations.get(para.key) || cleanedZh);
    });
    pageRec.overlayLayer.appendChild(el);
    pageRec.overlayById.set(para.id, el);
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

  if (state.pdfMode !== 'overlay') {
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
    empty.textContent = '此頁無可翻譯正文段落。';
    body.appendChild(empty);
    pageRec.splitStatusEl.textContent = '無需翻譯';
    return;
  }

  for (const para of pageRec.translatableParagraphs) {
    const pEl = document.createElement(para.isHeading ? 'h3' : 'p');
    pEl.className = 'nr-split-para is-pending';
    if (para.isHeading) pEl.classList.add('is-heading');
    pEl.style.fontFamily = para.isSerif ? langInfo.serifFontStack : langInfo.sansFontStack;
    pEl.textContent = para.text;
    pEl.addEventListener('click', (e) => {
      e.stopPropagation();
      const translated = state.translations.get(para.key);
      if (translated) toggleComparePopover(pEl, para, translated);
    });
    body.appendChild(pEl);
    pageRec.splitElById.set(para.id, pEl);
  }

  pageRec.splitStatusEl.textContent = `待翻譯 0 / ${pageRec.translatableParagraphs.length}`;
}

function updateSplitParagraph(pageRec, para, zh) {
  const pEl = pageRec.splitElById.get(para.id);
  if (!pEl) return;
  const langInfo = resolveTargetLanguage(state.settings);
  pEl.textContent = cleanLatexMathInText(zh);
  pEl.classList.remove('is-pending');
  pEl.style.fontFamily = para.isSerif ? langInfo.serifFontStack : langInfo.sansFontStack;

  const doneCount = pageRec.translatableParagraphs.reduce(
    (acc, item) => acc + ((state.translations.has(item.key) || state.skippedEchoKeys.has(item.key)) ? 1 : 0),
    0
  );
  const total = pageRec.translatableParagraphs.length;
  pageRec.splitStatusEl.textContent = doneCount >= total
    ? `已完成 ${total} 段`
    : `翻譯中 ${doneCount} / ${total}`;
}

function applyTranslationToPage(pageRec, key, zh) {
  const matched = pageRec.paragraphsByKey.get(key);
  if (!matched) return;
  for (const para of matched) {
    renderParagraphOverlay(pageRec, para, zh);
    updateSplitParagraph(pageRec, para, zh);
  }
}

function closeComparePopover() {
  dom.comparePopover.hidden = true;
  if (state.activeCompareAnchor) {
    state.activeCompareAnchor.classList.remove('is-active-compare');
    state.activeCompareAnchor = null;
  }
  state.activeComparePara = null;
}

function toggleComparePopover(anchorEl, para, translatedText) {
  if (state.activeCompareAnchor === anchorEl && !dom.comparePopover.hidden) {
    closeComparePopover();
    return;
  }
  if (state.activeCompareAnchor) {
    state.activeCompareAnchor.classList.remove('is-active-compare');
  }
  state.activeCompareAnchor = anchorEl;
  state.activeComparePara = { orig: para.text, trans: translatedText };
  anchorEl.classList.add('is-active-compare');

  const langInfo = resolveTargetLanguage(state.settings);
  dom.compareOrigText.textContent = para.text;
  dom.compareTransText.textContent = translatedText;
  dom.compareTransText.style.fontFamily = para.isSerif ? langInfo.serifFontStack : langInfo.sansFontStack;
  dom.comparePopover.hidden = false;
}

function translateItemsInParallel(items, runBatch) {
  return translateInParallel(items, runBatch, {
    baseUrl: state.settings?.baseUrl,
    getLimit: () => getProviderLimit(state.settings),
    isSlowed: () => isProviderSlowed(state.settings),
    maxCount: Math.max(1, Number(state.settings?.batchSize || 18)),
    maxChars: Math.max(800, Number(state.settings?.maxBatchChars || 5000))
  });
}

// A page whose translation keeps coming back incomplete is requested at most this many times,
// so scrolling past it does not bill the user again and again.
const MAX_INCOMPLETE_PAGE_RUNS = 2;

function isParagraphSettled(key) {
  return state.translations.has(key) || state.skippedEchoKeys.has(key);
}

function showIncompletePageStatus(pageRec) {
  const total = pageRec.translatableParagraphs.length;
  const done = pageRec.translatableParagraphs.filter((para) => isParagraphSettled(para.key)).length;
  pageRec.splitStatusEl.textContent = `已完成 ${done} / ${total} 段`;
}

async function translatePageParagraphs(pageRec, epoch) {
  if (epoch !== state.translationEpoch) return;
  if (pageRec.translationInFlight || pageRec.translatedEpoch === epoch) return;

  const targetLangId = state.settings?.targetLang || 'zh-TW';
  const viewportWidth = pageRec.viewport?.width || 600;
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
    updatePdfStatusBadge();
    return;
  }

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
      uncachedByKey.set(para.key, { key: reqKey, text: protectedRes.text });
    }
  }

  const toRequest = Array.from(uncachedByKey.values());
  if (toRequest.length === 0) {
    pageRec.translatedEpoch = epoch;
    updatePdfStatusBadge();
    return;
  }
  if (pageRec.incompleteRuns >= MAX_INCOMPLETE_PAGE_RUNS) {
    showIncompletePageStatus(pageRec);
    updatePdfStatusBadge();
    return;
  }

  const runSeq = (pageRec.translationRunSeq || 0) + 1;
  pageRec.translationRunSeq = runSeq;
  pageRec.translationInFlight = true;
  state.lastError = '';
  state.lastErrorCode = '';
  state.lastErrorDetail = '';
  updatePdfStatusBadge();

  const controller = new AbortController();
  state.activeAbortControllers.add(controller);

  const markEchoSettledOnPages = (key) => {
    for (const p of state.pages.values()) {
      const matched = p.paragraphsByKey.get(key);
      if (!matched) continue;
      for (const mp of matched) {
        const sEl = p.splitElById.get(mp.id);
        if (sEl) sEl.classList.remove('is-pending');
      }
      const done = p.translatableParagraphs.reduce(
        (acc, it) => acc + ((state.translations.has(it.key) || state.skippedEchoKeys.has(it.key)) ? 1 : 0),
        0
      );
      if (p.splitStatusEl) {
        const total = p.translatableParagraphs.length;
        p.splitStatusEl.textContent = done >= total ? `已完成 ${total} 段` : `翻譯中 ${done} / ${total}`;
      }
    }
  };

  const onItemArrived = (reqKey, zh, cached) => {
    if (epoch !== state.translationEpoch) return;
    const key = reqKeyToParaKey.get(reqKey) || reqKey;
    let samplePara = pageRec.paragraphsByKey.get(key)?.[0] || null;
    if (!samplePara) {
      for (const other of state.pages.values()) {
        const hit = other.paragraphsByKey.get(key)?.[0];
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
      updatePdfStatusBadge();
      return;
    }
    state.translations.set(key, cleanZh);
    if (cached) state.cachedKeys.add(key);
    applyTranslationToPage(pageRec, key, cleanZh);
    for (const other of state.pages.values()) {
      if (other !== pageRec && other.paragraphsByKey.has(key)) {
        applyTranslationToPage(other, key, cleanZh);
      }
    }
    updatePdfStatusBadge();
  };

  try {
    await translateItemsInParallel(toRequest, async (batch) => {
      if (epoch !== state.translationEpoch) return false;
      const res = await streamTranslateBatchWithCache(
        state.settings,
        batch,
        state.docTitle,
        onItemArrived,
        controller.signal
      );
      if (res?.fallbackUsed?.label) {
        state.fallbackNotice = `已改用備援 ${res.fallbackUsed.label}`;
      }
      return true;
    });
    if (epoch === state.translationEpoch) {
      if (toRequest.every((item) => isParagraphSettled(reqKeyToParaKey.get(item.key)))) {
        pageRec.incompleteRuns = 0;
        pageRec.translatedEpoch = epoch;
      } else {
        pageRec.incompleteRuns += 1;
        showIncompletePageStatus(pageRec);
      }
    }
  } catch (err) {
    if (controller.signal.aborted || epoch !== state.translationEpoch) return;
    if (err?.errorCode === 'EMPTY_RESPONSE') {
      pageRec.incompleteRuns += 1;
      showIncompletePageStatus(pageRec);
      // Only the rest of a partly translated page came back empty: offer a retry, not an error
      if (pageRec.translatableParagraphs.some((para) => isParagraphSettled(para.key))) return;
    }
    const fmt = formatApiError(err, err?.httpStatus, err?.errorCode);
    state.lastError = fmt.shortMsg;
    state.lastErrorDetail = fmt.detailMsg;
    state.lastErrorCode = err?.errorCode || '';
  } finally {
    state.activeAbortControllers.delete(controller);
    if (pageRec.translationRunSeq === runSeq) {
      pageRec.translationInFlight = false;
    }
    updatePdfStatusBadge();
  }
}

function evictDistantCanvases(activePageNum, keepRadius = 5) {
  for (const pageRec of state.pages.values()) {
    if (
      !pageRec.isVisible &&
      Math.abs(pageRec.pageNum - activePageNum) > keepRadius &&
      pageRec.rendered &&
      !pageRec.translationInFlight
    ) {
      pageRec.canvasEl.width = 0;
      pageRec.canvasEl.height = 0;
      pageRec.canvasEl.style.width = '';
      pageRec.canvasEl.style.height = '';
      pageRec.rendered = false;
      pageRec.renderedScale = 0;
      if (pageRec.loaderEl) pageRec.loaderEl.hidden = false;
    }
  }
}

function syncCurrentPageFromViewport() {
  if (!state.pdfDoc || !state.pages.size || !dom.pdfPageIndicator) return;
  const targetY = (window.innerHeight || 800) * 0.35;
  let bestPage = state.currentPage || 1;
  let bestDist = Infinity;
  for (const pageRec of state.pages.values()) {
    const rect = pageRec.rowEl.getBoundingClientRect();
    if (rect.height <= 0) continue;
    let dist = 0;
    if (rect.top > targetY) dist = rect.top - targetY;
    else if (rect.bottom < targetY) dist = targetY - rect.bottom;
    if (dist < bestDist) {
      bestDist = dist;
      bestPage = pageRec.pageNum;
    }
  }
  state.currentPage = bestPage;
  dom.pdfPageIndicator.hidden = false;
  dom.pdfPageIndicator.textContent = `${bestPage} / ${state.numPages}`;
}

// Stored as page plus position within it, because page heights change on zoom and rotation
function capturePdfPosition() {
  if (!state.pdfDoc || dom.pdfPagesContainer.hidden) return;
  syncCurrentPageFromViewport();
  const rect = state.pages.get(state.currentPage)?.rowEl.getBoundingClientRect();
  if (rect?.height) state.pdfPosition = { page: state.currentPage, ratio: -rect.top / rect.height };
}

function restorePdfPosition() {
  if (dom.pdfPagesContainer.hidden || !state.pdfPosition) return false;
  const rect = state.pages.get(state.pdfPosition.page)?.rowEl.getBoundingClientRect();
  if (!rect?.height) return false;
  window.scrollTo({ top: window.scrollY + rect.top + state.pdfPosition.ratio * rect.height, behavior: 'instant' });
  syncCurrentPageFromViewport();
  return true;
}

async function renderAndTranslatePage(pageNum, { forceCanvas = false } = {}) {
  const pageRec = state.pages.get(pageNum);
  const pdfDoc = state.pdfDoc;
  if (!pageRec || !pdfDoc) return;

  const loadToken = state.docLoadToken;
  const targetScale = state.baseFitScale * state.zoom;
  const needsCanvas = forceCanvas || !pageRec.rendered || Math.abs(pageRec.renderedScale - targetScale) > 0.005;

  if (needsCanvas) {
    const renderSeq = (pageRec.renderSeq || 0) + 1;
    pageRec.renderSeq = renderSeq;

    if (pageRec.renderTask) {
      try {
        pageRec.renderTask.cancel();
        await pageRec.renderTask.promise.catch(() => {});
      } catch (_) {}
      pageRec.renderTask = null;
      if (renderSeq !== pageRec.renderSeq || loadToken !== state.docLoadToken) return;
    }

    try {
      const pdfPage = await pdfDoc.getPage(pageNum);
      if (renderSeq !== pageRec.renderSeq || loadToken !== state.docLoadToken) return;

      const viewport = pdfPage.getViewport({ scale: targetScale });
      const dpr = Math.min(window.devicePixelRatio || 1, 2.25);

      pageRec.sheetEl.style.width = `${viewport.width}px`;
      pageRec.sheetEl.style.height = `${viewport.height}px`;

      const canvas = pageRec.canvasEl;
      canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
      canvas.height = Math.max(1, Math.floor(viewport.height * dpr));
      canvas.style.width = `${viewport.width}px`;
      canvas.style.height = `${viewport.height}px`;

      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const renderTask = pdfPage.render({ canvasContext: ctx, viewport });
      pageRec.renderTask = renderTask;
      await renderTask.promise;
      if (renderSeq !== pageRec.renderSeq || loadToken !== state.docLoadToken) return;

      pageRec.renderTask = null;
      pageRec.rendered = true;
      pageRec.renderedScale = targetScale;
      pageRec.viewport = viewport;
      pageRec.loaderEl.hidden = true;
      evictDistantCanvases(pageNum, 5);
      syncCurrentPageFromViewport();

      let pageImageData = null;
      try {
        pageImageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      } catch (_) {}

      const textContent = await pdfPage.getTextContent();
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
      pageRec.overlayLayer.replaceChildren();
      pageRec.overlayById.clear();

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
          if (zh) renderParagraphOverlay(pageRec, para, zh);
        }
        return;
      }
    } catch (err) {
      if (err?.name === 'RenderingCancelledException') return;
      console.warn(`[NativeRead PWA PDF] Page ${pageNum} render error:`, err);
      return;
    }
  }

  await translatePageParagraphs(pageRec, state.translationEpoch);
}

function buildPdfPageShells(numPages, defaultWidth, defaultHeight) {
  dom.pdfPagesContainer.replaceChildren();
  state.pages.clear();

  const cssW = Math.round(defaultWidth * state.baseFitScale * state.zoom);
  const cssH = Math.round(defaultHeight * state.baseFitScale * state.zoom);
  const frag = document.createDocumentFragment();

  for (let pageNum = 1; pageNum <= numPages; pageNum++) {
    const row = document.createElement('section');
    row.className = 'nr-page-row';
    row.dataset.pageNum = String(pageNum);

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

    sheet.append(canvas, overlayLayer, loader, badge);
    canvasCol.appendChild(sheet);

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
      splitBody,
      splitStatusEl: splitStatus,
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
      translationInFlight: false,
      incompleteRuns: 0,
      isVisible: false
    });
  }

  dom.pdfPagesContainer.appendChild(frag);
}

function setupPdfObservers() {
  if (state.renderObserver) state.renderObserver.disconnect();
  if (state.pageTrackObserver) state.pageTrackObserver.disconnect();

  state.renderObserver = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        const pageNum = Number(entry.target.dataset.pageNum);
        const pageRec = state.pages.get(pageNum);
        if (!pageRec) continue;
        pageRec.isVisible = entry.isIntersecting;
        if (entry.isIntersecting) {
          renderAndTranslatePage(pageNum);
        }
      }
    },
    { rootMargin: '450px 0px', threshold: 0.01 }
  );

  state.pageTrackObserver = new IntersectionObserver(
    (entries) => {
      let anyIntersecting = false;
      for (const entry of entries) {
        if (entry.isIntersecting) {
          anyIntersecting = true;
          break;
        }
      }
      if (anyIntersecting) syncCurrentPageFromViewport();
    },
    { rootMargin: '-15% 0px -55% 0px', threshold: 0.05 }
  );

  for (const pageRec of state.pages.values()) {
    state.renderObserver.observe(pageRec.rowEl);
    state.pageTrackObserver.observe(pageRec.rowEl);
  }
}

function hasPdfMagicHeader(uint8) {
  const limit = Math.min(uint8.length, 1024);
  for (let i = 0; i <= limit - 5; i++) {
    if (
      uint8[i] === 0x25 &&
      uint8[i + 1] === 0x50 &&
      uint8[i + 2] === 0x44 &&
      uint8[i + 3] === 0x46 &&
      uint8[i + 4] === 0x2d
    ) {
      return true;
    }
  }
  return false;
}

async function openPdfFromArrayBuffer(arrayBuffer, { title, sourceUrl = '' }) {
  const openToken = ++state.pdfOpenToken;
  const docTitle = title || 'PDF Document';
  closeComparePopover();

  showPdfStage('loading');
  dom.pdfLoadingTitle.textContent = '正在解析 PDF 文件...';
  dom.pdfLoadingSub.textContent = docTitle;

  let pdfDoc = null;
  try {
    const bytes = new Uint8Array(arrayBuffer);
    if (!hasPdfMagicHeader(bytes)) {
      throw new Error('所載入的資料不是有效的 PDF 檔案。');
    }

    const loadingTask = pdfjsLib.getDocument({
      data: bytes,
      isEvalSupported: false,
      // Fetched only when a PDF needs them, then kept by the service worker.
      cMapUrl: new URL('./vendor/pdfjs/cmaps/', document.baseURI).href,
      cMapPacked: true,
      standardFontDataUrl: new URL('./vendor/pdfjs/standard_fonts/', document.baseURI).href
    });
    let passwordCancelled = false;
    loadingTask.onPassword = (submit, reason) => {
      const wrong = reason === pdfjsLib.PasswordResponses?.INCORRECT_PASSWORD;
      const password = window.prompt(wrong ? '密碼不正確，請再輸入一次' : '這份 PDF 有密碼保護，請輸入密碼');
      if (password === null) {
        passwordCancelled = true;
        void loadingTask.destroy();
      } else {
        submit(password);
      }
    };
    pdfDoc = await loadingTask.promise.catch((err) => {
      if (passwordCancelled) throw Object.assign(new Error('需要密碼'), { name: 'PasswordException' });
      throw err;
    });
    const firstPage = await pdfDoc.getPage(1);
    if (openToken !== state.pdfOpenToken) {
      pdfDoc.destroy().catch(() => {});
      return;
    }

    // The new document is readable: only now drop the one that was open
    const previousDoc = state.pdfDoc;
    state.docLoadToken += 1;
    state.translationEpoch += 1;
    abortAllActiveRequests();
    state.pdfDoc = pdfDoc;
    state.numPages = pdfDoc.numPages;
    previousDoc?.destroy().catch(() => {});

    state.translations.clear();
    state.mathPlaceholdersByKey.clear();
    state.skippedEchoKeys.clear();
    state.cachedKeys.clear();
    state.lastError = '';
    state.lastErrorCode = '';
    state.lastErrorDetail = '';
    state.fallbackNotice = '';
    state.currentPage = 1;
    state.pdfPosition = null;
    state.tabScroll.pdf = 0;
    state.docTitle = docTitle;
    state.sourceUrl = sourceUrl;

    const baseViewport = firstPage.getViewport({ scale: 1.0 });
    state.defaultPageWidth = baseViewport.width;
    state.defaultPageHeight = baseViewport.height;

    const availW = Math.min(840, Math.max(310, window.innerWidth - 28));
    state.baseFitScale = Math.max(0.25, Math.min(1.55, availW / Math.max(200, baseViewport.width)));
    state.zoom = 1.0;
    dom.pdfZoomResetBtn.textContent = '100%';

    buildPdfPageShells(pdfDoc.numPages, baseViewport.width, baseViewport.height);
    showPdfStage('pages');
    syncCurrentPageFromViewport();
    dom.pdfPageIndicator.hidden = false;
    dom.pdfPageIndicator.textContent = `1 / ${pdfDoc.numPages}`;
    updatePdfStatusBadge();
    setupPdfObservers();
  } catch (err) {
    if (pdfDoc && pdfDoc !== state.pdfDoc) pdfDoc.destroy().catch(() => {});
    if (openToken !== state.pdfOpenToken) return;
    const detail = err?.name === 'PasswordException'
      ? '這份 PDF 有密碼保護，需要正確的密碼才能開啟。'
      : '檔案可能已損毀、不完整，或不是有效的 PDF。';
    showPdfError('無法開啟這份 PDF', detail, Boolean(sourceUrl));
  }
}

const PDF_FETCH_TIMEOUT_MS = 15000;

function extractGoogleDriveFileId(url) {
  if (!url || typeof url !== 'string') return '';
  let parsed;
  try {
    parsed = new URL(url);
  } catch (_) {
    return '';
  }
  const host = parsed.hostname.toLowerCase();
  if (host !== 'drive.google.com' && host !== 'docs.google.com') return '';
  const m = (parsed.pathname || '').match(/\/file\/d\/([a-zA-Z0-9_-]{10,})/);
  if (m) return m[1];
  const qId = parsed.searchParams.get('id');
  if (qId && /^[a-zA-Z0-9_-]{10,}$/.test(qId)) return qId;
  return '';
}

function resolvePdfSourceUrl(url) {
  if (!url || typeof url !== 'string') return '';
  const gdriveId = extractGoogleDriveFileId(url);
  if (gdriveId) {
    return `https://drive.google.com/uc?export=download&id=${encodeURIComponent(gdriveId)}`;
  }
  return url;
}

function resolveAssociatedPdfUrl(url) {
  if (!url || typeof url !== 'string') return '';
  const trimmed = url.trim();
  if (!trimmed) return '';
  const gdriveId = extractGoogleDriveFileId(trimmed);
  if (gdriveId) {
    return resolvePdfSourceUrl(trimmed);
  }
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch (_) {
    return '';
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return '';
  }
  const host = parsed.hostname.toLowerCase();
  const pathname = parsed.pathname || '';
  if (host === 'arxiv.org' || host === 'export.arxiv.org') {
    const absMatch = pathname.match(/^\/abs\/([^?#]+)$/i);
    if (absMatch && absMatch[1]) {
      const paperId = absMatch[1].replace(/\/+$/, '');
      if (paperId) {
        return `https://${host}/pdf/${paperId}`;
      }
    }
    if (/^\/pdf\//i.test(pathname)) {
      return parsed.toString();
    }
  }
  if (host === 'openreview.net') {
    const id = parsed.searchParams.get('id');
    if (/^\/forum\/?$/i.test(pathname) && id) {
      return `https://openreview.net/pdf?id=${encodeURIComponent(id)}`;
    }
    if (/^\/pdf\/?$/i.test(pathname) && id) {
      return parsed.toString();
    }
  }
  if (/\.pdf$/i.test(pathname) || /\/doi\/pdf\//i.test(pathname)) {
    return parsed.toString();
  }
  return '';
}

function showPdfError(title, detail, canRetry, openUrl = '') {
  let safeOpenUrl = '';
  if (openUrl && typeof openUrl === 'string') {
    try {
      const parsed = new URL(openUrl);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        safeOpenUrl = parsed.toString();
      }
    } catch (_) {}
  }

  state.pdfOpenSourceUrl = safeOpenUrl;
  showPdfStage('error');
  dom.pdfErrorTitle.textContent = title;
  dom.pdfErrorDetail.textContent = detail;
  dom.pdfRetryUrlBtn.hidden = !canRetry;
  if (dom.pdfOpenSourceBtn) {
    dom.pdfOpenSourceBtn.hidden = !safeOpenUrl;
  }
  dom.pdfErrorBackBtn.hidden = !state.pdfDoc;
}

async function readResponseBytes(res, onProgress) {
  if (!res.body?.getReader) return res.arrayBuffer();
  const reader = res.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    onProgress();
    chunks.push(value);
    size += value.length;
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes.buffer;
}

async function loadPdfFromUrl(rawUrl) {
  dom.pdfDialogUrlInput.value = String(rawUrl || '').trim();
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch (_) {
    showPdfError('PDF 連結無效', `無法辨識網址：${rawUrl || ''}`, false);
    return;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    showPdfError('PDF 連結無效', '僅支援 http:// 或 https:// 開頭的 PDF 網址。', false);
    return;
  }

  const originalUrl = parsed.toString();
  const gdriveId = extractGoogleDriveFileId(originalUrl);
  const fetchUrl = resolveAssociatedPdfUrl(originalUrl) || resolvePdfSourceUrl(originalUrl);

  capturePdfPosition();
  state.sourceUrl = originalUrl;
  showPdfStage('loading');
  dom.pdfLoadingTitle.textContent = '正在下載 PDF 文件...';
  dom.pdfLoadingSub.textContent = originalUrl;

  state.pdfLoadController?.abort();
  const controller = new AbortController();
  state.pdfLoadController = controller;
  let timedOut = false;
  let timerId = 0;
  // Only a download that has stopped is given up, not a slow one
  const restartIdleTimer = () => {
    clearTimeout(timerId);
    timerId = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, PDF_FETCH_TIMEOUT_MS);
  };
  restartIdleTimer();

  let buf;
  try {
    // The Android app downloads for us, so other sites' CORS rules do not apply (MainActivity.kt)
    const res = await fetch(isAndroidShell && parsed.origin !== location.origin ? `/remote-pdf?u=${encodeURIComponent(fetchUrl)}` : fetchUrl, {
      signal: controller.signal
    });
    if (!res.ok) {
      const httpErr = new Error(`HTTP ${res.status}`);
      httpErr.httpStatus = res.status;
      throw httpErr;
    }
    buf = await readResponseBytes(res, restartIdleTimer);
  } catch (err) {
    if (controller.signal.aborted && !timedOut) {
      return;
    }
    if (timedOut) {
      showPdfError(
        '下載 PDF 時連線中斷',
        '超過 15 秒沒有收到資料。\n請點擊「重試」，或點擊「在新分頁開啟 PDF」將檔案下載至裝置後，再選擇本機 PDF 檔案。',
        true,
        originalUrl
      );
      return;
    }
    const reason = err?.httpStatus ? `伺服器回應 HTTP ${err.httpStatus}` : '受網站 CORS 跨域限制或網路連線中斷影響';
    showPdfError(
      '無法直接從此網址下載 PDF',
      `${reason}，瀏覽器無法直接讀取此檔案。\n請點擊下方「在新分頁開啟 PDF」，將 PDF 下載至手機或電腦後，再點擊「選擇檔案」即可進行原位翻譯。`,
      true,
      originalUrl
    );
    return;
  } finally {
    clearTimeout(timerId);
    if (state.pdfLoadController === controller) state.pdfLoadController = null;
  }

  if (controller.signal.aborted && !timedOut) {
    return;
  }

  if (!buf || !hasPdfMagicHeader(new Uint8Array(buf))) {
    const detail = gdriveId
      ? 'Google 雲端硬碟回傳了網頁而非 PDF 本體（常見於未開放「知道連結的任何人」權限、需要登入，或大型檔案觸發防毒掃描確認頁）。\n請點擊「在新分頁開啟 PDF」手動下載檔案後，再改選本機 PDF 檔案。'
      : '此網址回傳的內容不是有效的 PDF 檔案（可能是網頁、登入畫面或下載確認頁）。\n請點擊「在新分頁開啟 PDF」手動下載檔案後，再改選本機 PDF 檔案。';
    showPdfError('下載的內容不是 PDF 檔案', detail, true, originalUrl);
    return;
  }

  let fileName = '';
  if (gdriveId) {
    fileName = `GoogleDrive_${gdriveId.slice(0, 8)}.pdf`;
  } else {
    const lastSegment = parsed.pathname.split('/').filter(Boolean).pop() || '';
    if (lastSegment) {
      try {
        fileName = decodeURIComponent(lastSegment);
      } catch (_) {
        fileName = lastSegment;
      }
    } else {
      fileName = parsed.hostname;
    }
  }

  try {
    await openPdfFromArrayBuffer(buf, { title: fileName, sourceUrl: originalUrl });
  } catch (err) {
    showPdfError(
      '無法開啟 PDF 檔案',
      `PDF 解析失敗（${err?.message || '檔案可能已損毀或受密碼保護'}）。\n請嘗試點擊「在新分頁開啟 PDF」確認檔案是否正常。`,
      true,
      originalUrl
    );
  }
}

async function loadPdfFromFile(file) {
  if (!file) return;
  state.pdfLoadController?.abort();
  state.pdfLoadController = null;
  dom.pdfDialogUrlInput.value = '';
  capturePdfPosition();
  showPdfStage('loading');
  dom.pdfLoadingTitle.textContent = '正在讀取手機 PDF 檔案...';
  dom.pdfLoadingSub.textContent = file.name;
  try {
    const buf = await file.arrayBuffer();
    await openPdfFromArrayBuffer(buf, { title: file.name.replace(/\.pdf$/i, '') });
  } catch (err) {
    showPdfError('無法讀取 PDF 檔案', err?.message || '讀取失敗', false);
  }
}

function stepPdfZoom(dir) {
  let idx = ZOOM_STEPS.findIndex((v) => Math.abs(v - state.zoom) < 0.02);
  if (idx === -1) idx = 2;
  const nextIdx = Math.max(0, Math.min(ZOOM_STEPS.length - 1, idx + dir));
  applyPdfZoom(ZOOM_STEPS[nextIdx]);
}

// A hidden panel reports an all-zero rect and may still carry an old isVisible flag. Its pages are
// picked up by the IntersectionObserver once the PDF tab is shown again.
function isPageNearViewport(pageRec) {
  if (state.activeTab !== 'pdf') return false;
  const rect = pageRec.rowEl.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return false;
  return pageRec.isVisible || (rect.bottom >= -500 && rect.top <= (window.innerHeight || 800) + 500);
}

function applyPdfZoom(nextZoom) {
  state.zoom = nextZoom;
  dom.pdfZoomResetBtn.textContent = `${Math.round(state.zoom * 100)}%`;
  dom.pdfZoomOutBtn.disabled = state.zoom <= ZOOM_STEPS[0] + 0.001;
  dom.pdfZoomInBtn.disabled = state.zoom >= ZOOM_STEPS[ZOOM_STEPS.length - 1] - 0.001;
  closeComparePopover();
  if (!state.pdfDoc) return;
  const nextScale = state.baseFitScale * state.zoom;
  for (const pageRec of state.pages.values()) {
    pageRec.sheetEl.style.width = `${Math.round(state.defaultPageWidth * nextScale)}px`;
    pageRec.sheetEl.style.height = `${Math.round(state.defaultPageHeight * nextScale)}px`;
    if (isPageNearViewport(pageRec)) {
      renderAndTranslatePage(pageRec.pageNum, { forceCanvas: true });
    } else {
      pageRec.canvasEl.width = 0;
      pageRec.canvasEl.height = 0;
      pageRec.canvasEl.style.width = '';
      pageRec.canvasEl.style.height = '';
      pageRec.rendered = false;
      pageRec.renderedScale = 0;
    }
  }
  syncCurrentPageFromViewport();
}

function abortAllActiveRequests() {
  for (const ctrl of state.activeAbortControllers) {
    try {
      ctrl.abort();
    } catch (_) {}
  }
  state.activeAbortControllers.clear();
}

function resetAndRetranslatePdf() {
  if (!state.pdfDoc) return;
  state.translationEpoch += 1;
  abortAllActiveRequests();
  closeComparePopover();
  state.translations.clear();
  state.mathPlaceholdersByKey.clear();
  state.skippedEchoKeys.clear();
  state.cachedKeys.clear();
  state.totalParagraphs = 0;
  state.translatedParagraphs = 0;
  state.lastError = '';
  state.lastErrorCode = '';
  state.lastErrorDetail = '';
  state.fallbackNotice = '';

  for (const pageRec of state.pages.values()) {
    pageRec.translatedEpoch = -1;
    pageRec.translationRunSeq = (pageRec.translationRunSeq || 0) + 1;
    pageRec.translationInFlight = false;
    pageRec.overlayLayer.replaceChildren();
    pageRec.overlayById.clear();
    pageRec.splitBody.replaceChildren();
    pageRec.splitElById.clear();
    pageRec.incompleteRuns = 0;
    if (pageRec.splitStatusEl) pageRec.splitStatusEl.textContent = '等待捲動至此頁...';
  }
  updatePdfStatusBadge();

  for (const pageRec of state.pages.values()) {
    if (isPageNearViewport(pageRec)) {
      if (pageRec.splitStatusEl) pageRec.splitStatusEl.textContent = '重新翻譯中...';
      renderAndTranslatePage(pageRec.pageNum, { forceCanvas: false });
    }
  }
}

function resumePdfAfterProviderSwitch() {
  if (!state.pdfDoc) return;
  state.lastError = '';
  state.lastErrorCode = '';
  state.lastErrorDetail = '';
  state.fallbackNotice = '';
  for (const pageRec of state.pages.values()) pageRec.incompleteRuns = 0;
  updatePdfStatusBadge();
  for (const pageRec of state.pages.values()) {
    if (isPageNearViewport(pageRec) && pageRec.translatedEpoch !== state.translationEpoch) {
      renderAndTranslatePage(pageRec.pageNum, { forceCanvas: false });
    }
  }
}

// ============================================================
// 8. Web URL & Raw Article Reader (Tab 2)
// ============================================================
function sanitizeSafeHttpUrl(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) return '';
  try {
    const parsed = new URL(s);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch (_) {}
  return '';
}

// "(target)" of a Markdown link or image, allowing one level of nested parentheses
const MD_TARGET = String.raw`\((?:[^()\n]|\([^()\n]*\))*\)`;
const MD_LINKED_IMAGE_RE = new RegExp(String.raw`\[\s*!\[[^\]]*\]${MD_TARGET}\s*\]${MD_TARGET}`, 'g');
const MD_IMAGE_RE = new RegExp(String.raw`!\[[^\]]*\]${MD_TARGET}`, 'g');
const MD_LINK_RE = new RegExp(String.raw`\[[^\]\n]*\]${MD_TARGET}`, 'g');
const MD_SKIP_LINK_RE = new RegExp(String.raw`^\[?\s*skip\s+to\s+(?:main\s+)?content\s*\]?(?:${MD_TARGET})?$`, 'i');

function stripMarkdownImages(line) {
  return String(line || '')
    .replace(MD_LINKED_IMAGE_RE, '')
    .replace(MD_IMAGE_RE, '');
}

function isNoiseReaderLine(rawTrimmed) {
  const s = String(rawTrimmed || '').trim();
  if (!s || /^[\s\u200B-\u200D\uFEFF]+$/.test(s)) return true;
  if (/^[-*_=]{3,}$/.test(s)) return true;
  if (MD_SKIP_LINK_RE.test(s)) return true;
  if (/^(?:more_horiz|more_vert|menu|close|search|expand_more|expand_less|chevron_right|chevron_left|arrow_forward|arrow_back|keyboard_arrow_down|account_circle|notifications)$/i.test(s)) {
    return true;
  }
  const links = s.match(MD_LINK_RE) || [];
  if (links.length >= 2) {
    const remainder = s.replace(MD_LINK_RE, '').replace(/[|/·•,;:\-—–\s]+/g, '');
    if (!remainder) return true;
  }
  return false;
}

function extractMarkdownInlineTokens(rawText) {
  const tokens = {};
  let codeSeq = 0;
  let linkSeq = 0;
  let styleSeq = 0;

  let out = String(rawText || '').replace(/`([^`\n]+)`/g, (_m, codeBody) => {
    const id = `C${codeSeq++}`;
    tokens[id] = { type: 'code', text: codeBody };
    return `[[${id}]]`;
  });

  out = out.replace(/\[([^\]\n]+)\]\(((?:[^()\s]|\([^()\s]*\))+)(?:\s+(?:"[^"\n]*"|'[^'\n]*'))?\)/g, (_m, label, rawUrl) => {
    const cleanLabel = String(label || '').trim();
    if (!cleanLabel) return '';
    const href = sanitizeSafeHttpUrl(rawUrl);
    if (!href) return cleanLabel;
    const id = `A${linkSeq++}`;
    tokens[id] = { type: 'link', href };
    return `[[${id}]]${cleanLabel}[[/${id}]]`;
  });

  out = out.replace(/\*\*([^*\n]+?)\*\*|__([^_\n]+?)__/g, (_m, g1, g2) => {
    const inner = g1 !== undefined ? g1 : g2;
    const id = `S${styleSeq++}`;
    tokens[id] = { type: 'strong' };
    return `[[${id}]]${inner}[[/${id}]]`;
  });

  out = out.replace(/(^|[\s(>])\*([^*\s\n][^*\n]*?)\*(?=$|[\s).,!?:;])/g, (_m, lead, inner) => {
    const id = `S${styleSeq++}`;
    tokens[id] = { type: 'em' };
    return `${lead}[[${id}]]${inner}[[/${id}]]`;
  });

  return {
    text: out.replace(/[ \t]+/g, ' ').trim(),
    tokens
  };
}

function normalizeInlineBracketTokens(str) {
  return String(str || '')
    .replace(/【【/g, '[[')
    .replace(/】】/g, ']]')
    .replace(/\[\[\s*(\/?)\s*([aAsScCmMlL])\s*(\d+)\s*\]\]/g, (_m, slash, letter, num) => {
      return `[[${slash}${letter.toUpperCase()}${num}]]`;
    });
}

function renderInlineTokensIntoElement(container, text, tokens = null) {
  container.replaceChildren();
  const normalized = normalizeInlineBracketTokens(text);
  if (!normalized) return;

  const stack = [{ tag: null, node: container }];
  const tagRe = /\[\[(\/?)([ASC])(\d+)\]\]|\[\[(?:\/)?[ML]\d+\]\]/g;
  let lastIdx = 0;
  let match;

  const appendText = (chunk) => {
    if (!chunk) return;
    stack[stack.length - 1].node.appendChild(document.createTextNode(chunk));
  };

  while ((match = tagRe.exec(normalized)) !== null) {
    if (match.index > lastIdx) {
      appendText(normalized.slice(lastIdx, match.index));
    }
    lastIdx = match.index + match[0].length;

    const slash = match[1];
    const kind = match[2];
    const num = match[3];
    if (!kind) continue;

    const id = `${kind}${num}`;
    if (slash) {
      for (let i = stack.length - 1; i >= 1; i--) {
        if (stack[i].tag === id) {
          stack.length = i;
          break;
        }
      }
      continue;
    }

    const tok = tokens && tokens[id];
    if (kind === 'C') {
      const codeText = tok?.type === 'code' ? tok.text : '';
      if (codeText) {
        const codeEl = document.createElement('code');
        codeEl.className = 'nr-web-inline-code';
        codeEl.textContent = codeText;
        stack[stack.length - 1].node.appendChild(codeEl);
      }
    } else if (kind === 'A') {
      const href = tok?.type === 'link' ? sanitizeSafeHttpUrl(tok.href) : '';
      if (href && stack.length <= 5) {
        const a = document.createElement('a');
        a.className = 'nr-web-link';
        a.href = href;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        stack[stack.length - 1].node.appendChild(a);
        stack.push({ tag: id, node: a });
      }
    } else if (kind === 'S') {
      if (stack.length <= 5) {
        const tag = tok?.type === 'em' ? 'em' : 'strong';
        const el = document.createElement(tag);
        stack[stack.length - 1].node.appendChild(el);
        stack.push({ tag: id, node: el });
      }
    }
  }

  if (lastIdx < normalized.length) {
    appendText(normalized.slice(lastIdx));
  }
}

// fromReader: the text is r.jina.ai output, which starts with "Title:", "URL Source:" and similar
// lines before "Markdown Content:". The same words in pasted text or in the article are content.
function parseMarkdownOrTextBlocks(rawText, fallbackTitle = '外文文章翻譯', { fromReader = false } = {}) {
  const lines = String(rawText || '').replace(/\r\n/g, '\n').split('\n');
  let title = fallbackTitle;
  let titleTokens = null;
  let hasExplicitTitle = false;
  const blocks = [];
  const seenShortText = new Set();
  let lastBlockKey = '';
  let inCode = false;
  let codeLines = [];
  let paraLines = [];
  let inReaderHeader = fromReader;
  const hasContentMarker = lines.some((line) => /^Markdown Content:/i.test(line.trim()));

  const pushSemanticBlock = (kind, rawBody) => {
    const cleanBody = stripMarkdownImages(rawBody).replace(/\s+/g, ' ').trim();
    if (!cleanBody || isNoiseReaderLine(cleanBody)) return;
    const { text, tokens } = extractMarkdownInlineTokens(cleanBody);
    const plainCheck = text.replace(/\[\[\/?[ASC]\d+\]\]/g, '').trim();
    if (plainCheck.length < 2) return;
    const key = hashText(`${kind}:${text}`);
    if (key === lastBlockKey) return;
    // Headings and list items legitimately repeat (e.g. "Parameters" in API references)
    if (kind !== 'heading' && kind !== 'li' && plainCheck.length < 60 && !/[.?!。？！]/.test(plainCheck)) {
      if (seenShortText.has(key)) return;
      seenShortText.add(key);
    }
    lastBlockKey = key;
    blocks.push({ kind, text, tokens, key: hashText(text) });
  };

  const flushPara = () => {
    if (paraLines.length === 0) return;
    const joined = paraLines.join(' ');
    paraLines = [];
    pushSemanticBlock('p', joined);
  };

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (inReaderHeader) {
      if (/^Title:\s+/i.test(trimmed) && !hasExplicitTitle) {
        const rawTitle = stripMarkdownImages(trimmed.replace(/^Title:\s+/i, '')).trim();
        if (rawTitle) {
          const tokTitle = extractMarkdownInlineTokens(rawTitle);
          title = tokTitle.text || rawTitle;
          titleTokens = tokTitle.tokens;
          hasExplicitTitle = true;
        }
        continue;
      }
      if (/^Markdown Content:/i.test(trimmed)) {
        inReaderHeader = false;
        continue;
      }
      if (!trimmed || hasContentMarker || /^(?:URL Source|Final URL|Target URL|Published Time|Warning):/i.test(trimmed)) {
        continue;
      }
      inReaderHeader = false;
    }
    if (trimmed.startsWith('```')) {
      if (inCode) {
        blocks.push({ kind: 'code', text: codeLines.join('\n') });
        codeLines = [];
        inCode = false;
      } else {
        flushPara();
        inCode = true;
      }
      continue;
    }
    if (inCode) {
      codeLines.push(rawLine);
      continue;
    }
    if (!trimmed) {
      flushPara();
      continue;
    }
    const noImgLine = stripMarkdownImages(trimmed).trim();
    if (!noImgLine || isNoiseReaderLine(noImgLine)) {
      continue;
    }

    const hMatch = noImgLine.match(/^(#{1,4})\s+(.*)$/);
    if (hMatch) {
      flushPara();
      const hRaw = hMatch[2].trim();
      if (hMatch[1].length === 1 && !hasExplicitTitle) {
        const tokTitle = extractMarkdownInlineTokens(hRaw);
        if (tokTitle.text) {
          title = tokTitle.text;
          titleTokens = tokTitle.tokens;
          hasExplicitTitle = true;
        }
      } else if (hRaw) {
        pushSemanticBlock('heading', hRaw);
      }
      continue;
    }

    const qMatch = noImgLine.match(/^>\s*(.+)$/);
    if (qMatch) {
      flushPara();
      pushSemanticBlock('quote', qMatch[1]);
      continue;
    }

    const liMatch = noImgLine.match(/^(?:[-*•]|\d+[.)])\s+(.+)$/);
    if (liMatch) {
      flushPara();
      pushSemanticBlock('li', liMatch[1]);
      continue;
    }

    paraLines.push(noImgLine);
  }
  flushPara();
  if (codeLines.length > 0) {
    blocks.push({ kind: 'code', text: codeLines.join('\n') });
  }
  return { title, titleTokens, blocks };
}

const WEB_FETCH_TIMEOUT_MS = 15000;

async function fetchWithTimeoutSignal(url, options = {}, timeoutMs = WEB_FETCH_TIMEOUT_MS, parentSignal = null) {
  const ctrl = new AbortController();
  let timedOut = false;
  const onParentAbort = () => {
    try { ctrl.abort(); } catch (_) {}
  };
  if (parentSignal) {
    if (parentSignal.aborted) ctrl.abort();
    else parentSignal.addEventListener('abort', onParentAbort, { once: true });
  }
  const timer = setTimeout(() => {
    timedOut = true;
    try { ctrl.abort(); } catch (_) {}
  }, timeoutMs);
  try {
    return await fetch(url, { ...options, signal: ctrl.signal });
  } catch (err) {
    if (timedOut && !parentSignal?.aborted) {
      const tErr = new Error('擷取網頁逾時（15 秒無回應）');
      tErr.errorCode = 'TIMEOUT';
      throw tErr;
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (parentSignal) parentSignal.removeEventListener('abort', onParentAbort);
  }
}

async function fetchReadableArticleFromUrl(targetUrl, signal = null) {
  let parsedUrl;
  try {
    parsedUrl = new URL(targetUrl);
  } catch (_) {
    throw new Error('無效的網頁連結');
  }
  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    throw new Error('僅支援 http:// 或 https:// 網址');
  }

  // 1. Try r.jina.ai clean reader first (chrome-free headers, then plain Accept fallback)
  const jinaAttempts = [
    {
      Accept: 'text/plain',
      'X-Retain-Images': 'none',
      'X-Remove-Selector': 'header, footer, nav, aside, [role="navigation"], [role="banner"], [role="contentinfo"], .cookie-banner, #onetrust-banner-sdk'
    },
    { Accept: 'text/plain' }
  ];
  for (const jinaHeaders of jinaAttempts) {
    try {
      const jinaRes = await fetchWithTimeoutSignal(
        `https://r.jina.ai/${targetUrl}`,
        { headers: jinaHeaders },
        WEB_FETCH_TIMEOUT_MS,
        signal
      );
      if (jinaRes.ok) {
        const txt = await jinaRes.text();
        if (txt && txt.trim().length > 80) {
          return parseMarkdownOrTextBlocks(txt, parsedUrl.hostname, { fromReader: true });
        }
      }
    } catch (err) {
      if (signal?.aborted) throw err;
    }
  }

  // 2. Fallback to AllOrigins HTML + DOMParser
  const proxyUrl = `https://api.allorigins.win/raw?url=${encodeURIComponent(targetUrl)}`;
  const htmlRes = await fetchWithTimeoutSignal(proxyUrl, {}, WEB_FETCH_TIMEOUT_MS, signal);
  if (!htmlRes.ok) {
    throw new Error(`無法擷取網頁 (HTTP ${htmlRes.status})`);
  }
  const html = await htmlRes.text();
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const rawTitle = (doc.querySelector('h1')?.textContent || doc.title || parsedUrl.hostname).trim();
  const tokTitle = extractMarkdownInlineTokens(rawTitle);
  const title = tokTitle.text || rawTitle;
  const root = doc.querySelector('article, main, [role="main"]') || doc.body;
  const blocks = [];
  const seenTexts = new Set();

  for (const node of root.querySelectorAll('h1, h2, h3, h4, p, li, blockquote, pre')) {
    if (node.closest('nav, footer, aside, script, style, noscript')) continue;
    if (node.tagName === 'PRE') {
      const codeTxt = (node.textContent || '').trim();
      if (codeTxt && !seenTexts.has(codeTxt)) {
        seenTexts.add(codeTxt);
        blocks.push({ kind: 'code', text: codeTxt });
      }
      continue;
    }
    if (node.parentElement?.closest('li, blockquote, p')) continue;
    const txt = (node.textContent || '').replace(/\s+/g, ' ').trim();
    const isH = /^H[1-4]$/.test(node.tagName);
    if (txt.length < 8 || (!isH && node.tagName !== 'LI' && seenTexts.has(txt))) continue;
    seenTexts.add(txt);
    const kind = isH
      ? 'heading'
      : node.tagName === 'LI'
        ? 'li'
        : node.tagName === 'BLOCKQUOTE'
          ? 'quote'
          : 'p';
    const tokRes = extractMarkdownInlineTokens(txt);
    blocks.push({
      kind,
      text: tokRes.text,
      tokens: tokRes.tokens,
      key: hashText(tokRes.text)
    });
  }

  return { title, titleTokens: tokTitle.tokens, blocks };
}

async function renderAndStreamWebArticle({ title, titleTokens = null, sourceLabel, blocks }) {
  state.currentWebArticle = { title, titleTokens, sourceLabel, blocks };
  if (state.webAbortController) {
    state.webAbortController.abort();
  }
  const controller = new AbortController();
  state.webAbortController = controller;

  dom.webArticleCard.hidden = false;
  dom.webArticleRetryBtn.hidden = true;
  dom.webArticleProgress.title = '';
  dom.webArticleSource.textContent = sourceLabel || 'Reader';
  dom.webArticleTitle.replaceChildren();
  const titleOrigSpan = document.createElement('span');
  titleOrigSpan.className = 'nr-article-title-orig';
  const titleTransSpan = document.createElement('span');
  titleTransSpan.className = 'nr-article-title-trans';
  const resolvedTitle = title || '文章翻譯';
  renderInlineTokensIntoElement(titleOrigSpan, resolvedTitle, titleTokens);
  renderInlineTokensIntoElement(titleTransSpan, resolvedTitle, titleTokens);
  dom.webArticleTitle.append(titleOrigSpan, titleTransSpan);
  dom.webArticleBody.replaceChildren();

  const translatableItems = [];
  const transNodesByKey = new Map();
  const titleKey = hashText(resolvedTitle);
  if (title && shouldTranslatePdfText(resolvedTitle, state.settings.targetLang || 'zh-TW', { isHeading: true })) {
    translatableItems.push({ key: titleKey, text: resolvedTitle });
    transNodesByKey.set(titleKey, [{ node: titleTransSpan, tokens: titleTokens }]);
  }

  for (const blk of blocks) {
    if (blk.kind === 'code') {
      const pre = document.createElement('pre');
      pre.className = 'nr-web-code';
      pre.textContent = blk.text;
      dom.webArticleBody.appendChild(pre);
      continue;
    }

    const wrapTag = blk.kind === 'heading' ? 'h2' : blk.kind === 'quote' ? 'blockquote' : 'div';
    const kindClass = blk.kind === 'heading'
      ? ' is-heading'
      : blk.kind === 'li'
        ? ' is-li'
        : blk.kind === 'quote'
          ? ' is-quote'
          : '';
    const wrap = document.createElement(wrapTag);
    wrap.className = `nr-web-block${kindClass}`;

    const origSpan = document.createElement('div');
    origSpan.className = 'nr-web-orig';
    renderInlineTokensIntoElement(origSpan, blk.text, blk.tokens || null);

    const transSpan = document.createElement('div');
    transSpan.className = 'nr-web-trans is-untranslated';
    renderInlineTokensIntoElement(transSpan, blk.text, blk.tokens || null);

    wrap.append(origSpan, transSpan);
    dom.webArticleBody.appendChild(wrap);

    if (shouldTranslatePdfText(blk.text, state.settings.targetLang || 'zh-TW', { isHeading: blk.kind === 'heading' })) {
      if (!transNodesByKey.has(blk.key)) {
        transNodesByKey.set(blk.key, []);
        translatableItems.push({ key: blk.key, text: blk.text });
      }
      transNodesByKey.get(blk.key).push({ node: transSpan, tokens: blk.tokens || null });
    }
  }

  if (translatableItems.length === 0) {
    dom.webArticleProgress.textContent = '無需翻譯';
    setGlobalStatus('done', '無需翻譯');
    return;
  }

  let doneCount = 0;
  dom.webArticleProgress.textContent = `串流翻譯中 0 / ${translatableItems.length}`;
  setGlobalStatus('streaming', `文章翻譯 0/${translatableItems.length}`);

  const onItem = (key, zh) => {
    const targets = transNodesByKey.get(key) || [];
    for (const target of targets) {
      renderInlineTokensIntoElement(target.node, zh, target.tokens);
      target.node.classList.remove('is-untranslated');
    }
    doneCount += 1;
    dom.webArticleProgress.textContent = doneCount >= translatableItems.length
      ? `已完成 ${translatableItems.length} 段`
      : `串流翻譯中 ${doneCount} / ${translatableItems.length}`;
    setGlobalStatus(
      doneCount >= translatableItems.length ? 'done' : 'streaming',
      `已譯 ${doneCount}/${translatableItems.length}`
    );
  };

  try {
    let fallbackLabel = '';
    await translateItemsInParallel(translatableItems, async (batch) => {
      if (controller.signal.aborted) return false;
      const res = await streamTranslateBatchWithCache(state.settings, batch, title, onItem, controller.signal);
      if (res?.fallbackUsed?.label) {
        fallbackLabel = res.fallbackUsed.label;
      }
      return true;
    });
    if (controller.signal.aborted) return;
    if (doneCount < translatableItems.length) {
      dom.webArticleProgress.textContent = `已完成 ${doneCount} / ${translatableItems.length} 段`;
      dom.webArticleRetryBtn.hidden = false;
      setGlobalStatus('warn', `已譯 ${doneCount}/${translatableItems.length}`, '有段落沒有譯文，點一下重試');
      return;
    }
    const suffix = fallbackLabel ? `（已改用備援 ${fallbackLabel}）` : '';
    setGlobalStatus('done', `已完成 ${doneCount} 段${suffix}`);
  } catch (err) {
    if (controller.signal.aborted) return;
    const fmt = formatApiError(err, err?.httpStatus, err?.errorCode);
    dom.webArticleProgress.textContent = fmt.shortMsg;
    dom.webArticleProgress.title = fmt.detailMsg;
    dom.webArticleRetryBtn.hidden = false;
    setGlobalStatus('error', fmt.shortMsg, fmt.detailMsg);
  }
}

function retryIncompleteTranslation() {
  if (state.currentWebArticle && (state.activeTab === 'web' || !state.pdfDoc)) {
    switchTab('web');
    renderAndStreamWebArticle(state.currentWebArticle);
  } else if (state.pdfDoc) {
    switchTab('pdf');
    resumePdfAfterProviderSwitch();
  }
}

// ============================================================
// 9. Settings Tab & Install Tab Helpers (Tabs 3 & 4)
// ============================================================
const SHORTCUT_URL_PREFIX = 'https://chih-kai-wang.github.io/native-read/?url=';
const BOOKMARKLET_SNIPPET =
  "javascript:(function(){location.href='https://chih-kai-wang.github.io/native-read/?url='+encodeURIComponent(location.href);})();";

function hasReadyProvider(settings = state.settings) {
  const s = settings || {};
  const pid = PROVIDER_PRESETS[s.providerId] ? s.providerId : 'custom';
  const preset = PROVIDER_PRESETS[pid] || null;
  return isProfileReady(pid, {
    protocol: s.protocol || preset?.protocol || 'openai',
    baseUrl: s.baseUrl || preset?.baseUrl || '',
    apiKey: s.apiKey || '',
    model: s.model || preset?.defaultModel || ''
  });
}

function isStandalonePwa() {
  try {
    return Boolean(
      window.matchMedia?.('(display-mode: standalone)')?.matches ||
      window.navigator?.standalone === true
    );
  } catch (_) {
    return false;
  }
}

function detectMobileBrowserEnv(
  ua = typeof navigator !== 'undefined' ? navigator.userAgent : '',
  maxTouchPoints = typeof navigator !== 'undefined' ? (navigator.maxTouchPoints || 0) : 0
) {
  const s = String(ua || '');
  const isIos = /iPhone|iPad|iPod/i.test(s) || (/Macintosh/i.test(s) && maxTouchPoints > 1);
  if (isIos) {
    if (/CriOS/i.test(s)) return 'ios-chrome';
    if (/FxiOS|EdgiOS|OPiOS/i.test(s)) return 'ios-other';
    if (/Safari/i.test(s)) return 'ios-safari';
    return 'ios-other';
  }
  if (/Android/i.test(s)) {
    if (/EdgA|Firefox|FxiOS|SamsungBrowser|OPR/i.test(s)) return 'android-other';
    if (/Chrome/i.test(s)) return 'android-chrome';
    return 'android-other';
  }
  return 'desktop';
}

function renderQuickSetupCard() {
  const ready = hasReadyProvider(state.settings);
  if (dom.quickSetupCard) {
    dom.quickSetupCard.hidden = ready;
    if (!ready && dom.quickSetupDesc) {
      dom.quickSetupDesc.textContent = isStandalonePwa()
        ? '主畫面上的 NativeRead 和瀏覽器不共用資料。請先在瀏覽器裡按「複製同步連結」，再回來按「從剪貼簿匯入」。'
        : '在電腦版 NativeRead 的「手機同步」產生 QR Code，用手機相機掃描；或把同步連結貼在這裡。';
    }
  }
  if (!ready) {
    setGlobalStatus('warn', '未設定', '點擊前往設定或匯入同步連結');
  } else if (dom.globalStatusBadge?.dataset.state === 'warn') {
    updatePdfStatusBadge();
  }
}

function applyMobileBrowserHighlights() {
  const env = detectMobileBrowserEnv();
  if (dom.cardChromeGuide) {
    dom.cardChromeGuide.classList.toggle('is-recommended', env === 'android-chrome' || env === 'ios-chrome');
    if (env === 'android-chrome' || env === 'ios-chrome') dom.cardChromeGuide.open = true;
  }
  if (dom.cardSafariGuide) {
    dom.cardSafariGuide.classList.toggle('is-recommended', env === 'ios-safari');
    if (env === 'ios-safari') dom.cardSafariGuide.open = true;
  }
}

let deferredInstallPrompt;

function setupPwaInstallButton() {
  const btn = dom.btnPwaInstall;
  const statusEl = dom.pwaInstallStatus;
  if (!btn) return;

  const supportsWebInstall =
    typeof Navigator !== 'undefined' &&
    typeof Navigator.prototype?.install === 'function';

  const revealIfEligible = () => {
    btn.hidden = isStandalonePwa() || (!supportsWebInstall && !deferredInstallPrompt);
  };

  revealIfEligible();

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    deferredInstallPrompt = event;
    if (!supportsWebInstall && !isStandalonePwa()) {
      btn.hidden = false;
    }
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = undefined;
    btn.hidden = true;
    if (statusEl) {
      statusEl.hidden = false;
      statusEl.textContent = '已安裝 NativeRead 至手機主畫面！';
    }
  });

  btn.addEventListener('click', async () => {
    if (btn.getAttribute('aria-disabled') === 'true') return;
    // Use aria-disabled instead of disabled so activating does not drop focus
    btn.setAttribute('aria-disabled', 'true');
    try {
      if (supportsWebInstall) {
        await navigator.install();
        if (statusEl) {
          statusEl.hidden = false;
          statusEl.textContent = '已安裝或開啟 NativeRead 獨立應用程式。';
        }
        btn.hidden = true;
      } else if (deferredInstallPrompt) {
        // Clear single-use prompt before awaiting user choice
        const promptEvent = deferredInstallPrompt;
        deferredInstallPrompt = undefined;
        await promptEvent.prompt();
        const { outcome } = await promptEvent.userChoice;
        if (statusEl) {
          statusEl.hidden = false;
          statusEl.textContent =
            outcome === 'accepted'
              ? '已安裝 NativeRead！之後在 Android Chrome 點「分享 → NativeRead」即可秒譯。'
              : '已取消安裝，您隨時可再點擊按鈕安裝。';
        }
        if (!deferredInstallPrompt) {
          btn.hidden = true;
        }
      }
    } catch (err) {
      if (statusEl) {
        statusEl.hidden = false;
        statusEl.textContent =
          err?.name === 'AbortError'
            ? '已取消安裝或目前環境暫不支援自動安裝。'
            : '無法自動啟動安裝，請改用瀏覽器選單的「加到主畫面 / 安裝應用程式」。';
      }
    } finally {
      btn.removeAttribute('aria-disabled');
    }
  });
}

let draftProfiles = {};
let currentSettingsProviderId = 'gemini';
// The user's choice, kept while the select cannot show it because that provider is open in the form
let selectedFallbackProviderId = '';

function getFormProviderProfileSnapshot() {
  const pid = currentSettingsProviderId || dom.setProvider.value || 'custom';
  const preset = PROVIDER_PRESETS[pid] || PROVIDER_PRESETS.custom;
  return {
    providerId: pid,
    profile: {
      protocol: dom.setProtocol?.value || preset.protocol || 'openai',
      baseUrl: dom.setBaseUrl.value.trim(),
      apiKey: sanitizeApiKey(dom.setApiKey.value),
      model: dom.setModel.value.trim()
    }
  };
}

function buildDraftProfilesFromForm() {
  const { providerId, profile } = getFormProviderProfileSnapshot();
  const next = normalizeProviderProfiles(draftProfiles);
  if (isProfileSaved(providerId, profile)) {
    next[providerId] = profile;
  } else {
    delete next[providerId];
  }
  return next;
}

function stashCurrentFormProviderToDraft() {
  draftProfiles = buildDraftProfilesFromForm();
}

function renderGlobalProviderSelect() {
  if (!dom.globalProviderSelect) return;
  const s = state.settings;
  const activeId = PROVIDER_PRESETS[s.providerId] ? s.providerId : 'custom';
  const saved = listSavedProviders(s);
  dom.globalProviderSelect.replaceChildren();

  let hasActiveInList = false;
  for (const item of saved) {
    const opt = document.createElement('option');
    opt.value = item.providerId;
    opt.textContent = item.model ? `${item.label} (${item.model})` : item.label;
    if (item.isActive) hasActiveInList = true;
    dom.globalProviderSelect.appendChild(opt);
  }

  if (!hasActiveInList) {
    const preset = PROVIDER_PRESETS[activeId] || PROVIDER_PRESETS.custom;
    const opt = document.createElement('option');
    opt.value = activeId;
    opt.textContent = `${preset?.label || activeId} (未設金鑰)`;
    dom.globalProviderSelect.prepend(opt);
  }

  const sep = document.createElement('option');
  sep.disabled = true;
  sep.textContent = '──────────';
  dom.globalProviderSelect.appendChild(sep);

  const manageOpt = document.createElement('option');
  manageOpt.value = '__manage__';
  manageOpt.textContent = '管理服務商…';
  dom.globalProviderSelect.appendChild(manageOpt);

  dom.globalProviderSelect.value = activeId;
}

// Saved providers plus unsaved form edits. "Active" always means the stored provider, not the one
// being viewed in the form.
function listFormProviders(fallbackProviderId) {
  const { providerId, profile } = getFormProviderProfileSnapshot();
  const activeId = PROVIDER_PRESETS[state.settings.providerId] ? state.settings.providerId : 'custom';
  return listSavedProviders({
    ...profile,
    providerId,
    providerProfiles: buildDraftProfilesFromForm()
  }).map((item) => ({
    ...item,
    isActive: item.providerId === activeId,
    isFallback: item.providerId === fallbackProviderId && item.providerId !== activeId
  }));
}

function renderSavedProvidersRow() {
  if (!dom.savedProvidersRow) return;
  dom.savedProvidersRow.replaceChildren();
  const list = listFormProviders(dom.setFallbackProvider?.value || '');

  if (!list.length) {
    const empty = document.createElement('span');
    empty.className = 'nr-field-hint';
    empty.textContent = '還沒有設定任何服務商';
    dom.savedProvidersRow.appendChild(empty);
    return;
  }

  for (const item of list) {
    const chip = document.createElement('span');
    chip.className = 'nr-provider-chip' + (item.isActive ? ' active' : '');

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'nr-provider-chip-btn';
    const name = document.createElement('span');
    name.textContent = item.label;
    btn.appendChild(name);

    if (item.model) {
      const meta = document.createElement('span');
      meta.className = 'nr-provider-chip-meta';
      meta.textContent = item.model;
      btn.appendChild(meta);
    }

    if (item.isActive) {
      const badge = document.createElement('span');
      badge.className = 'nr-provider-chip-badge';
      badge.textContent = '使用中';
      btn.appendChild(badge);
    } else if (item.isFallback) {
      const badge = document.createElement('span');
      badge.className = 'nr-provider-chip-badge fallback';
      badge.textContent = '備援';
      btn.appendChild(badge);
    }

    btn.addEventListener('click', () => {
      if (item.providerId === state.settings.providerId && currentSettingsProviderId === item.providerId) {
        return;
      }
      switchActiveProviderFromUi(item.providerId);
    });
    chip.appendChild(btn);

    if (!item.isActive) {
      const rmBtn = document.createElement('button');
      rmBtn.type = 'button';
      rmBtn.className = 'nr-provider-chip-remove';
      rmBtn.textContent = '×';
      rmBtn.setAttribute('aria-label', `移除 ${item.label}`);
      rmBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (item.providerId === state.settings.providerId) return;
        delete draftProfiles[item.providerId];
        if (selectedFallbackProviderId === item.providerId) selectedFallbackProviderId = '';
        state.settings = saveSettings(removeProviderProfile(state.settings, item.providerId));
        // Clear the form too when it shows this provider, or its fields would bring the key back
        if (item.providerId === currentSettingsProviderId) updateProviderPresetUI(item.providerId, true);
        renderGlobalProviderSelect();
        renderSavedProvidersRow();
        renderFallbackProviderSelect();
        renderInstallSyncCard();
      });
      chip.appendChild(rmBtn);
    }

    dom.savedProvidersRow.appendChild(chip);
  }
}

function renderFallbackProviderSelect(preferredValue) {
  if (!dom.setFallbackProvider) return;
  if (preferredValue !== undefined) selectedFallbackProviderId = preferredValue;
  const prevVal = selectedFallbackProviderId;
  dom.setFallbackProvider.replaceChildren();

  const offOpt = document.createElement('option');
  offOpt.value = '';
  offOpt.textContent = '停用（僅手動切換）';
  dom.setFallbackProvider.appendChild(offOpt);

  const candidates = listFormProviders(prevVal)
    // Saving makes the provider shown in the form the active one, so it cannot be its own fallback
    .filter((p) => p.providerId !== currentSettingsProviderId && p.isReady);

  for (const cand of candidates) {
    const opt = document.createElement('option');
    opt.value = cand.providerId;
    opt.textContent = cand.model ? `${cand.label} (${cand.model})` : cand.label;
    dom.setFallbackProvider.appendChild(opt);
  }

  dom.setFallbackProvider.value = candidates.some((c) => c.providerId === prevVal) ? prevVal : '';
}

function switchActiveProviderFromUi(targetProviderId) {
  const prev = state.settings;
  const hadPdfError = Boolean(state.lastError);
  const stashedProfiles = buildDraftProfilesFromForm();
  const baseWithDraft = { ...prev, providerProfiles: stashedProfiles };
  const switched = switchActiveProviderSettings(baseWithDraft, targetProviderId);
  state.settings = saveSettings(switched);
  // Only the provider fields: glossary, language and other unsaved edits stay as typed
  populateProviderFields();
  renderGlobalProviderSelect();
  const label = PROVIDER_PRESETS[state.settings.providerId]?.label || state.settings.providerId;
  renderInstallSyncCard();
  renderQuickSetupCard();
  showSyncBanner(`已切換服務商為 ${label}${state.settings.model ? ` (${state.settings.model})` : ''}`);

  if (state.pdfDoc) {
    if (hadPdfError) {
      resumePdfAfterProviderSwitch();
    } else if (state.settings.model !== prev.model || state.settings.protocol !== prev.protocol) {
      resetAndRetranslatePdf();
    }
  }
  if (state.currentWebArticle) {
    renderAndStreamWebArticle(state.currentWebArticle);
  }
}

function populateSettingsForm() {
  const s = state.settings;
  dom.setProvider.replaceChildren();
  const providerGroups = new Map();
  for (const preset of Object.values(PROVIDER_PRESETS)) {
    const groupLabel = preset.group || '其他';
    if (!providerGroups.has(groupLabel)) {
      const og = document.createElement('optgroup');
      og.label = groupLabel;
      providerGroups.set(groupLabel, og);
      dom.setProvider.appendChild(og);
    }
    const opt = document.createElement('option');
    opt.value = preset.id;
    opt.textContent = preset.label;
    providerGroups.get(groupLabel).appendChild(opt);
  }
  dom.setTargetLang.value = TARGET_LANGUAGES[s.targetLang] ? s.targetLang : 'zh-TW';
  dom.customLangField.hidden = dom.setTargetLang.value !== 'custom';
  dom.setCustomTargetLang.value = s.customTargetLang || '';
  dom.setThinkingEffort.value = s.thinkingEffort || 'fastest';
  dom.setTypographyMatch.value = s.typographyMatch || 'native';
  dom.setGlossary.value = s.customGlossary ?? DEFAULT_GLOSSARY;
  populateProviderFields();
}

function populateProviderFields() {
  const s = state.settings;
  const activePid = PROVIDER_PRESETS[s.providerId] ? s.providerId : 'custom';
  const activePreset = PROVIDER_PRESETS[activePid] || PROVIDER_PRESETS.custom;
  currentSettingsProviderId = activePid;
  draftProfiles = normalizeProviderProfiles(s.providerProfiles, s);
  dom.setProvider.value = activePid;
  if (dom.setProtocol) dom.setProtocol.value = s.protocol || activePreset.protocol || 'openai';
  dom.setApiKey.value = s.apiKey || '';
  dom.setModel.value = s.model || '';
  dom.setBaseUrl.value = s.baseUrl || '';

  updateProviderPresetUI(dom.setProvider.value, false);
  renderFallbackProviderSelect(s.fallbackProviderId || '');
  renderSavedProvidersRow();
}

function updateProviderPresetUI(providerId, overwriteFields = true) {
  const preset = PROVIDER_PRESETS[providerId] || PROVIDER_PRESETS.custom;
  if (overwriteFields && currentSettingsProviderId && currentSettingsProviderId !== providerId) {
    stashCurrentFormProviderToDraft();
  }
  currentSettingsProviderId = providerId;
  dom.setProviderHint.textContent = preset.hint || '';
  dom.setApiKey.placeholder = preset.placeholderKey || '填入 API Key...';

  if (overwriteFields) {
    const savedProfile = draftProfiles[providerId];
    if (dom.setProtocol) dom.setProtocol.value = savedProfile?.protocol || preset.protocol || 'openai';
    dom.setModel.value = savedProfile?.model || preset.defaultModel || '';
    dom.setBaseUrl.value = savedProfile?.baseUrl || preset.baseUrl || '';
    dom.setApiKey.value = savedProfile?.apiKey || '';
  } else if (dom.setProtocol) {
    dom.setProtocol.value = state.settings.protocol || preset.protocol || 'openai';
  }
  if (dom.modelListHint) {
    dom.modelListHint.hidden = true;
    dom.modelListHint.textContent = '';
  }
  dom.setModel.placeholder = preset.defaultModel
    ? `例如 ${preset.defaultModel}`
    : '請輸入此服務商的模型名稱（可在服務商後台查詢）';

  dom.modelChipsRow.replaceChildren();
  for (const m of preset.suggestedModels || []) {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'nr-chip';
    chip.textContent = m;
    chip.addEventListener('click', () => {
      dom.setModel.value = m;
      stashCurrentFormProviderToDraft();
      renderSavedProvidersRow();
      renderFallbackProviderSelect();
    });
    dom.modelChipsRow.appendChild(chip);
  }
  renderSavedProvidersRow();
  renderFallbackProviderSelect();
}

function renderInstallSyncCard() {
  if (!dom.installSyncStatusCard) return;
  const s = state.settings || {};
  const pid = PROVIDER_PRESETS[s.providerId] ? s.providerId : 'custom';
  const preset = PROVIDER_PRESETS[pid] || null;
  const label = preset?.label || pid;
  const hasCreds = hasReadyProvider(s);
  const syncUrl = buildMobileSyncUrlFromSettings(s);

  dom.installSyncStatusCard.dataset.ready = hasCreds ? 'true' : 'false';
  if (hasCreds) {
    const modelLabel = s.model || preset?.defaultModel || '已設定模型';
    if (dom.installSyncStatusBadge) dom.installSyncStatusBadge.textContent = '已設定';
    if (dom.installSyncStatusTitle) dom.installSyncStatusTitle.textContent = `${label} · ${modelLabel}`;
    if (dom.installSyncStatusDesc) {
      dom.installSyncStatusDesc.textContent =
        '裝好外掛後按「同步到已安裝的外掛」。要用在另一個瀏覽器，請複製同步連結。';
    }
  } else {
    if (dom.installSyncStatusBadge) dom.installSyncStatusBadge.textContent = '尚未設定';
    if (dom.installSyncStatusTitle) dom.installSyncStatusTitle.textContent = '還沒有翻譯設定';
    if (dom.installSyncStatusDesc) {
      dom.installSyncStatusDesc.textContent =
        '先帶入翻譯設定，安裝後就能直接使用。';
    }
  }
  if (dom.btnInstallApplySync) {
    dom.btnInstallApplySync.disabled = !hasCreds;
  }
  if (dom.btnInstallCopySync) {
    dom.btnInstallCopySync.disabled = !syncUrl;
  }
  if (dom.pwaSyncCopyBtn) {
    dom.pwaSyncCopyBtn.disabled = !syncUrl;
  }
}

function refreshAllPwaSettingsViews() {
  state.settings = loadSettings();
  populateLanguageDropdowns();
  renderGlobalProviderSelect();
  populateSettingsForm();
  applyRootLanguageFonts(state.settings);
  renderInstallSyncCard();
  renderQuickSetupCard();
}

async function updateCacheCountUI() {
  const cnt = await cacheCount();
  dom.cacheCountLabel.textContent = String(cnt);
}

// Reload every view from storage after an import, then continue whatever was waiting for a key
function showImportedSettings() {
  refreshAllPwaSettingsViews();
  const pid = PROVIDER_PRESETS[state.settings.providerId] ? state.settings.providerId : 'custom';
  const label = PROVIDER_PRESETS[pid]?.label || pid;
  showSyncBanner(`已匯入 ${label}${state.settings.model ? ` · ${state.settings.model}` : ''}，現在即可直接使用！`);

  if (state.pdfDoc) {
    resumePdfAfterProviderSwitch();
  }
  if (state.currentWebArticle) {
    renderAndStreamWebArticle(state.currentWebArticle);
  } else if (state.activeTab === 'web' && dom.webRawInput?.value.trim()) {
    const parsed = parseMarkdownOrTextBlocks(dom.webRawInput.value.trim(), '外文段落翻譯');
    renderAndStreamWebArticle({
      title: parsed.title,
      titleTokens: parsed.titleTokens,
      sourceLabel: 'Mobile Share',
      blocks: parsed.blocks
    });
  } else if (state.activeTab === 'web' && dom.webUrlInput?.value.trim()) {
    dom.webUrlForm?.requestSubmit();
  }
}

function openSyncConfirmDialog() {
  if (!pendingNrSyncPatch || dom.syncConfirmDialog.open) return;
  dom.syncConfirmHost.textContent = new URL(pendingNrSyncPatch.baseUrl).host;
  dom.syncConfirmDialog.returnValue = '';
  dom.syncConfirmDialog.showModal();
}

function handleNrSyncHashChange() {
  if (!String(window.location.hash || '').includes('nr_sync=')) return;
  if (checkAndApplyNrSyncHash()) showImportedSettings();
  else if (pendingNrSyncPatch) openSyncConfirmDialog();
  else showSyncBanner('同步連結無效，請重新複製。', 'error');
}

// ============================================================
// 10. Event Bindings & Startup
// ============================================================
function bindEvents() {
  dom.syncBannerClose.addEventListener('click', () => {
    dom.syncBanner.hidden = true;
  });

  window.addEventListener('hashchange', handleNrSyncHashChange);
  // Escape and the cancel button both close without 'import'
  dom.syncConfirmDialog.addEventListener('close', () => {
    const patch = pendingNrSyncPatch;
    pendingNrSyncPatch = null;
    if (!patch || dom.syncConfirmDialog.returnValue !== 'import') return;
    commitNrSyncPatch(patch);
    showImportedSettings();
  });

  for (const btn of dom.navButtons) {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  }

  // Global provider quick switcher
  dom.globalProviderSelect?.addEventListener('change', () => {
    const val = dom.globalProviderSelect.value;
    if (val === '__manage__') {
      dom.globalProviderSelect.value = PROVIDER_PRESETS[state.settings.providerId] ? state.settings.providerId : 'custom';
      switchTab('settings');
      return;
    }
    switchActiveProviderFromUi(val);
  });

  // Global target language change
  dom.globalLangSelect.addEventListener('change', () => {
    const nextLang = dom.globalLangSelect.value;
    if (nextLang === 'custom' && !String(state.settings.customTargetLang || '').trim()) {
      dom.globalLangSelect.value = TARGET_LANGUAGES[state.settings.targetLang] ? state.settings.targetLang : 'zh-TW';
      switchTab('settings');
      dom.setTargetLang.value = 'custom';
      dom.customLangField.hidden = false;
      dom.setCustomTargetLang.focus();
      return;
    }
    state.settings = saveSettings({ targetLang: nextLang });
    dom.setTargetLang.value = nextLang;
    dom.customLangField.hidden = nextLang !== 'custom';
    applyRootLanguageFonts(state.settings);
    if (state.pdfDoc) {
      resetAndRetranslatePdf();
    }
    if (state.currentWebArticle) {
      renderAndStreamWebArticle(state.currentWebArticle);
    }
  });

  // Re-fit PDF pages on mobile rotation / window resize
  let pdfResizeTimer = null;
  let lastResizeWidth = window.innerWidth;
  window.addEventListener('resize', () => {
    if (!state.pdfDoc) return;
    if (Math.abs(window.innerWidth - lastResizeWidth) < 24) return;
    lastResizeWidth = window.innerWidth;
    if (pdfResizeTimer) clearTimeout(pdfResizeTimer);
    pdfResizeTimer = setTimeout(() => {
      if (!state.pdfDoc) return;
      const availW = Math.min(840, Math.max(310, window.innerWidth - 28));
      state.baseFitScale = Math.max(0.25, Math.min(1.55, availW / Math.max(200, state.defaultPageWidth)));
      applyPdfZoom(state.zoom);
    }, 220);
  });

  let pdfScrollTimer = null;
  window.addEventListener('scroll', () => {
    if (!state.pdfDoc || state.activeTab !== 'pdf') return;
    if (pdfScrollTimer) return;
    pdfScrollTimer = setTimeout(() => {
      pdfScrollTimer = null;
      syncCurrentPageFromViewport();
    }, 100);
  }, { passive: true });

  // PDF Tab events
  dom.pdfModeSegmented.addEventListener('click', (e) => {
    const btn = e.target.closest('.nr-seg-btn');
    if (btn?.dataset.mode) setPdfMode(btn.dataset.mode);
  });

  dom.pdfZoomOutBtn.addEventListener('click', () => stepPdfZoom(-1));
  dom.pdfZoomInBtn.addEventListener('click', () => stepPdfZoom(1));
  dom.pdfZoomResetBtn.addEventListener('click', () => applyPdfZoom(1.0));

  const openFilePicker = () => {
    dom.pdfFileInput.value = '';
    dom.pdfFileInput.click();
  };
  dom.pdfOpenFileTopBtn.addEventListener('click', () => dom.pdfOpenDialog.showModal());
  dom.pdfErrorUrlBtn.addEventListener('click', () => {
    dom.pdfOpenDialog.showModal();
    dom.pdfDialogUrlInput.focus();
    dom.pdfDialogUrlInput.select();
  });
  dom.pdfErrorBackBtn.addEventListener('click', () => {
    showPdfStage('pages');
    restorePdfPosition();
  });
  dom.pdfDialogCloseBtn.addEventListener('click', () => dom.pdfOpenDialog.close());
  dom.pdfDialogFileBtn.addEventListener('click', () => {
    dom.pdfOpenDialog.close();
    openFilePicker();
  });
  dom.pdfDialogUrlForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const val = dom.pdfDialogUrlInput.value.trim();
    if (!val) return;
    dom.pdfOpenDialog.close();
    loadPdfFromUrl(val);
  });
  dom.pdfEmptyOpenBtn.addEventListener('click', openFilePicker);
  dom.pdfErrorOpenFileBtn.addEventListener('click', openFilePicker);

  dom.pdfFileInput.addEventListener('change', () => {
    const file = dom.pdfFileInput.files?.[0];
    if (file) loadPdfFromFile(file);
  });

  dom.pdfUrlForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const val = dom.pdfUrlInput.value.trim();
    if (val) loadPdfFromUrl(val);
  });

  dom.pdfRetryUrlBtn.addEventListener('click', () => {
    if (state.sourceUrl) loadPdfFromUrl(state.sourceUrl);
  });

  dom.pdfOpenSourceBtn?.addEventListener('click', () => {
    if (!state.pdfOpenSourceUrl) return;
    try {
      const parsed = new URL(state.pdfOpenSourceUrl);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        window.open(parsed.toString(), '_blank', 'noopener');
      }
    } catch (_) {}
  });

  // Compare Sheet events
  dom.compareCloseBtn.addEventListener('click', closeComparePopover);
  const copyButtonState = new WeakMap();
  const legacyCopy = (text) => {
    const previousFocus = document.activeElement;
    const field = Object.assign(document.createElement('textarea'), { value: text });
    field.setAttribute('readonly', '');
    field.style.cssText = 'position:fixed;inset-block-start:0;opacity:0';
    document.body.append(field);
    field.select();
    try {
      return document.execCommand('copy');
    } catch (_) {
      return false;
    } finally {
      field.remove();
      try {
        previousFocus?.focus({ preventScroll: true });
      } catch (_) {}
    }
  };
  const copyFeedback = async (btn, text) => {
    if (!text) return false;
    let entry = copyButtonState.get(btn);
    if (!entry) {
      entry = { originalText: btn.textContent, timer: null };
      copyButtonState.set(btn, entry);
    }
    if (entry.timer) clearTimeout(entry.timer);
    btn.removeAttribute('data-copied');
    btn.removeAttribute('data-failed');

    let ok = true;
    try {
      await navigator.clipboard.writeText(text);
    } catch (_) {
      ok = legacyCopy(text);
    }

    btn.textContent = ok ? '已複製' : '複製失敗';
    btn.setAttribute(ok ? 'data-copied' : 'data-failed', '');
    entry.timer = setTimeout(() => {
      btn.textContent = entry.originalText;
      btn.removeAttribute('data-copied');
      btn.removeAttribute('data-failed');
      entry.timer = null;
    }, 1500);
    return ok;
  };
  dom.copyOrigBtn.addEventListener('click', () => copyFeedback(dom.copyOrigBtn, state.activeComparePara?.orig));
  dom.copyTransBtn.addEventListener('click', () => copyFeedback(dom.copyTransBtn, state.activeComparePara?.trans));

  // Header status badge & Quick Setup onboarding actions
  dom.globalStatusBadge?.addEventListener('click', () => {
    const st = dom.globalStatusBadge.dataset.state;
    if (st === 'warn' && hasReadyProvider()) {
      retryIncompleteTranslation();
    } else if (st === 'warn' || st === 'error') {
      switchTab('settings');
      if (st === 'error') {
        // The header cuts the text off, and touch users cannot open the tooltip
        const { textContent: text, title: detail } = dom.globalStatusText;
        showSyncBanner(detail && detail !== text ? `${text}\n${detail}` : text, 'error');
      }
    }
  });

  const handleQuickSyncTokenImport = (rawInput, statusEl, inputEl = null) => {
    const token = extractNrSyncTokenFromInput(rawInput);
    if (!token || !applyNrSyncToken(token)) {
      if (statusEl) {
        statusEl.hidden = false;
        statusEl.textContent = '無法辨識同步連結，請確認已完整複製包含 #nr_sync=... 與金鑰的電腦端同步網址。';
      }
      return false;
    }
    if (inputEl) inputEl.value = '';
    if (statusEl) {
      statusEl.hidden = false;
      statusEl.textContent = '已成功匯入電腦端設定並同步至本機。';
    }
    showImportedSettings();
    return true;
  };

  dom.quickSyncImportBtn?.addEventListener('click', () => {
    handleQuickSyncTokenImport(
      dom.quickSyncInput?.value.trim() || '',
      dom.quickSyncStatus,
      dom.quickSyncInput
    );
  });

  dom.quickSyncPasteBtn?.addEventListener('click', async () => {
    let clipText = '';
    try {
      clipText = (await navigator.clipboard?.readText?.()) || '';
    } catch (_) {}
    const token = extractNrSyncTokenFromInput(clipText);
    if (token) {
      handleQuickSyncTokenImport(clipText, dom.quickSyncStatus, dom.quickSyncInput);
      return;
    }
    if (dom.quickSyncStatus) {
      dom.quickSyncStatus.hidden = false;
      dom.quickSyncStatus.textContent = clipText
        ? '剪貼簿內容不包含 #nr_sync=... 同步連結，請長按下方輸入框手動貼上。'
        : '瀏覽器未授予讀取剪貼簿權限，請點擊上方輸入框長按「貼上」後再點「一鍵匯入」。';
    }
    dom.quickSyncInput?.focus();
  });

  dom.quickOpenSettingsBtn?.addEventListener('click', () => {
    switchTab('settings');
  });

  // Web Tab events
  dom.webModeSegmented.addEventListener('click', (e) => {
    const btn = e.target.closest('.nr-seg-btn');
    if (!btn?.dataset.webmode) return;
    dom.webArticleCard.dataset.webmode = btn.dataset.webmode;
    for (const b of dom.webModeSegmented.querySelectorAll('.nr-seg-btn')) {
      b.classList.toggle('is-active', b === btn);
      b.setAttribute('aria-pressed', String(b === btn));
    }
  });

  dom.webFontSegmented.addEventListener('click', (e) => {
    const btn = e.target.closest('.nr-seg-btn');
    if (!btn?.dataset.webfont) return;
    dom.webArticleCard.dataset.webfont = btn.dataset.webfont;
    for (const b of dom.webFontSegmented.querySelectorAll('.nr-seg-btn')) {
      b.classList.toggle('is-active', b === btn);
      b.setAttribute('aria-pressed', String(b === btn));
    }
  });

  dom.webUrlForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const url = dom.webUrlInput.value.trim();
    if (!url) return;
    // If user pasted a direct or associated PDF link (arXiv /abs/, OpenReview /forum, Drive, /doi/pdf/) into Web tab, route to PDF tab!
    if (resolveAssociatedPdfUrl(url)) {
      switchTab('pdf');
      dom.pdfUrlInput.value = url;
      loadPdfFromUrl(url);
      return;
    }
    if (state.webFetchController) {
      try { state.webFetchController.abort(); } catch (_) {}
    }
    // Stop the previous article too, or it keeps using quota and overwrites this one's status
    state.webAbortController?.abort();
    state.webAbortController = null;
    state.currentWebArticle = null;
    const fetchCtrl = new AbortController();
    state.webFetchController = fetchCtrl;
    let hostname = '';
    try {
      hostname = new URL(url).hostname;
    } catch (_) {}
    setGlobalStatus('streaming', '擷取網頁中');
    dom.webArticleCard.hidden = false;
    dom.webArticleRetryBtn.hidden = true;
    dom.webArticleSource.textContent = hostname;
    dom.webArticleProgress.title = '';
    dom.webArticleTitle.textContent = '正在擷取網頁正文...';
    dom.webArticleProgress.textContent = url;
    dom.webArticleBody.replaceChildren();
    try {
      const parsed = await fetchReadableArticleFromUrl(url, fetchCtrl.signal);
      if (fetchCtrl.signal.aborted || state.webFetchController !== fetchCtrl) return;
      await renderAndStreamWebArticle({
        title: parsed.title,
        titleTokens: parsed.titleTokens,
        sourceLabel: hostname,
        blocks: parsed.blocks
      });
    } catch (err) {
      if (fetchCtrl.signal.aborted && state.webFetchController !== fetchCtrl) return;
      setGlobalStatus('error', '擷取失敗');
      dom.webArticleTitle.textContent = '無法直接擷取該網址';
      dom.webArticleProgress.textContent = err?.message || '請改展開上方「直接貼上外文段落」進行翻譯';
      if (dom.webPasteDetails) dom.webPasteDetails.open = true;
    } finally {
      if (state.webFetchController === fetchCtrl) {
        state.webFetchController = null;
      }
    }
  });

  // Paragraphs that already have a translation come back from the cache, so only the rest is requested
  dom.webArticleRetryBtn.addEventListener('click', () => {
    if (state.currentWebArticle) renderAndStreamWebArticle(state.currentWebArticle);
  });

  dom.webTranslateRawBtn.addEventListener('click', () => {
    const raw = dom.webRawInput.value.trim();
    if (!raw) return;
    if (state.webFetchController) {
      try { state.webFetchController.abort(); } catch (_) {}
      state.webFetchController = null;
    }
    const parsed = parseMarkdownOrTextBlocks(raw, '自訂外文段落翻譯');
    renderAndStreamWebArticle({
      title: parsed.title,
      titleTokens: parsed.titleTokens,
      sourceLabel: 'Direct Paste',
      blocks: parsed.blocks
    });
  });

  dom.webClearRawBtn.addEventListener('click', () => {
    dom.webRawInput.value = '';
  });

  // Install Tab sync bridge & bookmarklet
  dom.btnInstallApplySync?.addEventListener('click', () => {
    const next = saveSettings({ syncedAt: Date.now() });
    state.settings = next;
    dispatchPwaSyncEvent(next.syncedAt);
    renderInstallSyncCard();
    try {
      sessionStorage.setItem('nr_post_install_sync', '1');
    } catch (_) {}
    window.location.reload();
  });

  const copyCurrentSyncLink = async (btn, statusEl = null) => {
    const url = buildMobileSyncUrlFromSettings(state.settings);
    if (!url) {
      if (statusEl) {
        statusEl.hidden = false;
        statusEl.textContent = '請先設定非 localhost 的有效服務商、API Key 與模型名稱，再複製同步連結。';
      } else {
        showSyncBanner('請先在「設定」填寫 API Key 與模型名稱。', 'error');
      }
      return;
    }
    const ok = await copyFeedback(btn, url);
    if (ok) {
      showSyncBanner('已複製同步連結！可在其他瀏覽器、iOS 主畫面 App 或外掛設定中一鍵貼上匯入。');
    } else {
      showSyncBanner('瀏覽器不允許寫入剪貼簿，沒有複製成功。', 'error');
    }
  };

  dom.btnInstallCopySync?.addEventListener('click', () => {
    void copyCurrentSyncLink(dom.btnInstallCopySync);
  });

  dom.pwaSyncCopyBtn?.addEventListener('click', () => {
    void copyCurrentSyncLink(dom.pwaSyncCopyBtn, dom.pwaSyncImportStatus);
  });

  dom.pwaSyncImportBtn?.addEventListener('click', () => {
    handleQuickSyncTokenImport(
      dom.pwaSyncImportInput?.value.trim() || '',
      dom.pwaSyncImportStatus,
      dom.pwaSyncImportInput
    );
  });

  dom.btnCopyShortcutPrefix?.addEventListener('click', async () => {
    const ok = await copyFeedback(dom.btnCopyShortcutPrefix, SHORTCUT_URL_PREFIX);
    if (ok) {
      showSyncBanner('已複製 iOS 捷徑網址前綴，請貼到 iPhone「捷徑」App 的「URL」動作中。');
    }
  });

  dom.bookmarkletCodeBox.textContent = BOOKMARKLET_SNIPPET;
  dom.copyBookmarkletBtn.addEventListener('click', () => {
    void copyFeedback(dom.copyBookmarkletBtn, BOOKMARKLET_SNIPPET);
  });

  // Settings Tab events
  dom.setProvider.addEventListener('change', () => {
    updateProviderPresetUI(dom.setProvider.value, true);
  });

  const syncDraftProviderInputs = () => {
    stashCurrentFormProviderToDraft();
    renderSavedProvidersRow();
    renderFallbackProviderSelect();
  };
  dom.setProtocol?.addEventListener('change', syncDraftProviderInputs);
  dom.setApiKey.addEventListener('input', syncDraftProviderInputs);
  dom.setModel.addEventListener('input', syncDraftProviderInputs);
  dom.setBaseUrl.addEventListener('input', syncDraftProviderInputs);
  dom.setFallbackProvider?.addEventListener('change', () => {
    selectedFallbackProviderId = dom.setFallbackProvider.value;
    renderSavedProvidersRow();
  });

  dom.fetchModelsBtn?.addEventListener('click', async () => {
    const hint = dom.modelListHint;
    const datalist = dom.modelSuggestions;
    const btn = dom.fetchModelsBtn;
    const candidate = { ...state.settings, ...collectFormSettings() };
    const cleanKey = sanitizeApiKey(candidate.apiKey);
    const keyCheck = validateApiKey(cleanKey);
    const preset = PROVIDER_PRESETS[candidate.providerId];
    if (!keyCheck.ok) {
      if (hint) { hint.hidden = false; hint.textContent = keyCheck.error; }
      return;
    }
    if (!cleanKey && !allowsEmptyApiKey(candidate.providerId, candidate.baseUrl) && !preset?.publicModelList) {
      if (hint) { hint.hidden = false; hint.textContent = '請先填寫 API Key 再取得模型清單'; }
      return;
    }
    const url = buildListModelsUrl(candidate);
    if (!url) {
      if (hint) { hint.hidden = false; hint.textContent = '請輸入有效的 http:// 或 https:// API Base URL'; }
      return;
    }
    btn.disabled = true;
    if (hint) {
      hint.hidden = false;
      hint.textContent = '正在取得模型清單...';
    }
    try {
      const headers = buildProviderAuthHeaders(candidate, cleanKey);
      const res = await fetchWithTimeoutSignal(url, { method: 'GET', headers }, WEB_FETCH_TIMEOUT_MS);
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        throw buildHttpError(res.status, res.statusText, body, cleanKey, candidate);
      }
      const data = await res.json();
      const ids = extractModelIdsFromResponse(candidate.protocol, data);
      if (datalist) {
        datalist.replaceChildren();
        for (const id of ids) {
          const opt = document.createElement('option');
          opt.value = id;
          datalist.appendChild(opt);
        }
      }
      if (hint) {
        hint.textContent = ids.length
          ? `已取得 ${ids.length} 個可用模型，點選模型欄位即可挑選`
          : '服務商未回傳任何可用模型';
      }
    } catch (err) {
      const fmt = formatApiError(err, err?.httpStatus, err?.errorCode);
      if (hint) hint.textContent = `取得模型清單失敗：${fmt.shortMsg}`;
    } finally {
      btn.disabled = false;
    }
  });

  dom.setTargetLang.addEventListener('change', () => {
    dom.customLangField.hidden = dom.setTargetLang.value !== 'custom';
  });

  dom.toggleApiKeyVisBtn.addEventListener('click', () => {
    const isPw = dom.setApiKey.type === 'password';
    dom.setApiKey.type = isPw ? 'text' : 'password';
    dom.toggleApiKeyVisBtn.textContent = isPw ? '隱藏' : '顯示';
  });

  const collectFormSettings = () => {
    const providerId = dom.setProvider.value;
    const preset = PROVIDER_PRESETS[providerId] || PROVIDER_PRESETS.custom;
    const protocol = dom.setProtocol?.value || preset.protocol || 'openai';
    const apiKey = sanitizeApiKey(dom.setApiKey.value);
    const model = dom.setModel.value.trim() || preset.defaultModel || '';
    const baseUrl = dom.setBaseUrl.value.trim() || preset.baseUrl || '';
    const profiles = buildDraftProfilesFromForm();
    if (isProfileSaved(providerId, { protocol, baseUrl, apiKey, model })) {
      profiles[providerId] = { protocol, baseUrl, apiKey, model };
    } else {
      delete profiles[providerId];
    }
    const rawFallback = dom.setFallbackProvider?.value || '';
    const fallbackProviderId = rawFallback && rawFallback !== providerId ? rawFallback : '';
    return {
      providerId,
      protocol,
      apiKey,
      model,
      baseUrl,
      providerProfiles: profiles,
      fallbackProviderId,
      targetLang: dom.setTargetLang.value,
      customTargetLang: dom.setCustomTargetLang.value.trim(),
      thinkingEffort: dom.setThinkingEffort.value,
      typographyMatch: dom.setTypographyMatch.value,
      customGlossary: dom.setGlossary.value
    };
  };

  const validateCandidateSettings = (candidate, { requireModel = false } = {}) => {
    try {
      const parsed = new URL(candidate.baseUrl);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return 'API Base URL 必須以 http:// 或 https:// 開頭';
      }
    } catch (_) {
      return '請輸入有效的 http:// 或 https:// API Base URL';
    }
    if (/YOUR-RESOURCE/i.test(candidate.baseUrl)) {
      return '請將 Azure URL 中的 YOUR-RESOURCE 替換為實際資源名稱';
    }
    const keyCheck = validateApiKey(candidate.apiKey);
    if (!keyCheck.ok) return keyCheck.error;
    if (requireModel && !candidate.model) return '請先選擇或填寫模型名稱';
    return '';
  };

  dom.settingsForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const collected = collectFormSettings();
    const validationErr = validateCandidateSettings(collected);
    if (validationErr) {
      showSyncBanner(validationErr, 'error');
      return;
    }
    if (collected.targetLang === 'custom' && !collected.customTargetLang) {
      showSyncBanner('請填寫自訂語言名稱', 'error');
      dom.setCustomTargetLang.focus();
      return;
    }
    const prev = state.settings;
    const hadPdfError = Boolean(state.lastError);
    state.settings = saveSettings({ ...collected, syncedAt: Date.now() });
    dispatchPwaSyncEvent(state.settings.syncedAt);
    draftProfiles = normalizeProviderProfiles(state.settings.providerProfiles, state.settings);
    populateLanguageDropdowns();
    renderGlobalProviderSelect();
    renderSavedProvidersRow();
    renderFallbackProviderSelect(state.settings.fallbackProviderId || '');
    applyRootLanguageFonts(state.settings);
    renderInstallSyncCard();
    renderQuickSetupCard();
    showSyncBanner('設定已儲存至本機！');
    if (state.pdfDoc && prev) {
      const langChanged =
        state.settings.targetLang !== prev.targetLang ||
        state.settings.customTargetLang !== prev.customTargetLang ||
        state.settings.customGlossary !== prev.customGlossary;
      const providerChanged =
        state.settings.providerId !== prev.providerId ||
        state.settings.baseUrl !== prev.baseUrl ||
        state.settings.apiKey !== prev.apiKey ||
        state.settings.model !== prev.model ||
        state.settings.protocol !== prev.protocol;
      if (langChanged) {
        resetAndRetranslatePdf();
      } else if (providerChanged || hadPdfError) {
        if (hadPdfError) {
          resumePdfAfterProviderSwitch();
        } else if (state.settings.model !== prev.model || state.settings.protocol !== prev.protocol) {
          resetAndRetranslatePdf();
        }
      }
    }
  });

  dom.testApiBtn.addEventListener('click', async () => {
    const candidate = { ...state.settings, ...collectFormSettings() };
    const validationErr = validateCandidateSettings(candidate, { requireModel: true });
    if (validationErr) {
      dom.settingsTestResult.hidden = false;
      dom.settingsTestResult.dataset.status = 'error';
      dom.settingsTestResult.textContent = validationErr;
      return;
    }
    dom.testApiBtn.disabled = true;
    dom.settingsTestResult.hidden = false;
    dom.settingsTestResult.dataset.status = '';
    dom.settingsTestResult.textContent = `正在測試連線 (${candidate.protocol} · ${candidate.model})...`;
    const t0 = performance.now();
    try {
      let translated = '';
      await streamTranslateBatchWithCache(
        candidate,
        [{ key: `test_${Date.now()}`, text: 'Machine learning models prevent overfitting using cross-validation.' }],
        'API Connection Test',
        (_k, zh) => { translated = zh; },
        null,
        { allowFallback: false }
      );
      if (!translated.trim()) throw new Error('模型沒有回傳譯文，請確認模型名稱或改用其他模型');
      const ms = Math.round(performance.now() - t0);
      dom.settingsTestResult.dataset.status = 'ok';
      dom.settingsTestResult.textContent = `連線成功 (${ms} ms)\n測試譯文：${translated}`;
    } catch (err) {
      const fmt = formatApiError(err, err?.httpStatus, err?.errorCode);
      dom.settingsTestResult.dataset.status = 'error';
      dom.settingsTestResult.textContent = `連線失敗：${fmt.detailMsg}`;
    } finally {
      dom.testApiBtn.disabled = false;
    }
  });

  dom.clearCacheBtn.addEventListener('click', async () => {
    await cacheClear();
    await updateCacheCountUI();
    showSyncBanner('已清除翻譯快取');
  });
}

function trimSharedUrl(rawUrl) {
  let url = rawUrl;
  while (/[),.;:!?'"\]>]$/.test(url)) {
    const close = url.slice(-1);
    const open = close === ')' ? '(' : close === ']' ? '[' : '';
    // Keep a closing bracket that belongs to the URL, e.g. /wiki/Python_(programming_language)
    if (open && url.split(open).length >= url.split(close).length) break;
    url = url.slice(0, -1);
  }
  return url;
}

function resolveSharedUrl(urlParam, freeText = '') {
  const exact = String(urlParam || '').trim();
  // new URL() would encode spaces, so "address plus text" has to be ruled out first
  if (/^https?:\/\/\S+$/i.test(exact)) {
    try {
      new URL(exact);
      return exact;
    } catch (_) {}
  }
  const found = (exact || String(freeText || '')).match(/https?:\/\/\S+/i);
  return found ? trimSharedUrl(found[0]) : '';
}

async function init() {
  const openedWithSyncHash = String(window.location.hash || '').includes('nr_sync=');
  const syncedFromDesktop = checkAndApplyNrSyncHash();
  state.settings = loadSettings();
  populateLanguageDropdowns();
  renderGlobalProviderSelect();
  populateSettingsForm();
  applyRootLanguageFonts(state.settings);
  bindEvents();
  renderInstallSyncCard();
  renderQuickSetupCard();
  applyMobileBrowserHighlights();
  setupPwaInstallButton();
  updateCacheCountUI();

  let postInstallSynced = false;
  try {
    if (sessionStorage.getItem('nr_post_install_sync') === '1') {
      sessionStorage.removeItem('nr_post_install_sync');
      postInstallSynced = true;
    }
  } catch (_) {}

  if (syncedFromDesktop) {
    const pid = PROVIDER_PRESETS[state.settings.providerId] ? state.settings.providerId : 'custom';
    const label = PROVIDER_PRESETS[pid]?.label || pid;
    showSyncBanner(
      `已匯入電腦端設定（${label} · ${state.settings.model || '請確認模型'}），可以開始翻譯了。`
    );
  } else if (pendingNrSyncPatch) {
    openSyncConfirmDialog();
  } else if (openedWithSyncHash) {
    showSyncBanner('同步連結無效，請重新複製。', 'error');
  } else if (postInstallSynced) {
    switchTab('install');
    showSyncBanner('已重新載入並廣播電腦端設定！安裝好外掛後，前往任意外文網頁即可直接使用。');
  }

  // Register PWA Service Worker (the Android app serves these files itself)
  if (!isAndroidShell && 'serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
    const hadController = Boolean(navigator.serviceWorker.controller);
    let updateBannerShown = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (hadController && !updateBannerShown) {
        updateBannerShown = true;
        showSyncBanner('已更新到最新版本，重新整理頁面即可套用。', 'notice');
      }
    });
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }

  // Inside the Android app: its own tabs handle web pages, settings and updates (see MainActivity.kt)
  if (isAndroidShell) {
    window.addEventListener('nativeread:native-settings', () => {
      state.settings = loadSettings();
      refreshAllPwaSettingsViews();
      resumePdfAfterProviderSwitch();
    });
  }

  // Handle query parameters (?src= for PDF, ?url= / ?text= / ?title= for Web Share Target)
  const params = new URLSearchParams(window.location.search);
  const srcPdf = params.get('src');
  const sharedUrl = resolveSharedUrl(params.get('url'), params.get('text') || params.get('title'));
  const sharedText = String(params.get('text') || '').trim();

  if (srcPdf && srcPdf.trim()) {
    switchTab('pdf');
    dom.pdfUrlInput.value = srcPdf.trim();
    await loadPdfFromUrl(srcPdf.trim());
  } else if (sharedUrl) {
    if (resolveAssociatedPdfUrl(sharedUrl)) {
      switchTab('pdf');
      dom.pdfUrlInput.value = sharedUrl;
      await loadPdfFromUrl(sharedUrl);
    } else {
      switchTab('web');
      dom.webUrlInput.value = sharedUrl;
      dom.webUrlForm.requestSubmit();
    }
  } else if (sharedText && sharedText.length >= 4) {
    switchTab('web');
    if (dom.webPasteDetails) dom.webPasteDetails.open = true;
    if (dom.webRawInput) dom.webRawInput.value = sharedText;
    if (hasReadyProvider(state.settings)) {
      const parsed = parseMarkdownOrTextBlocks(sharedText, params.get('title')?.trim() || '系統分享段落翻譯');
      renderAndStreamWebArticle({
        title: parsed.title,
        titleTokens: parsed.titleTokens,
        sourceLabel: 'Mobile Share',
        blocks: parsed.blocks
      });
    }
  } else {
    showPdfStage('empty');
  }
}

init();
