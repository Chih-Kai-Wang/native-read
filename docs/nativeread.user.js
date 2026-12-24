// ==UserScript==
// @name         NativeRead — 原版美感 AI 網頁翻譯 (Mobile & Desktop)
// @namespace    https://chih-kai-wang.github.io/native-read/
// @version      3.0.0
// @description  保留原網站 Serif / Sans 排版氣質的 AI 串流網頁與程式碼註解翻譯器（支援 iOS Safari Stay / Userscripts 與 Android Tampermonkey / 狐猴 / Kiwi）
// @author       Chih-Kai Wang
// @homepageURL  https://github.com/Chih-Kai-Wang/native-read
// @supportURL   https://github.com/Chih-Kai-Wang/native-read/issues
// @updateURL    https://chih-kai-wang.github.io/native-read/nativeread.meta.js
// @downloadURL  https://chih-kai-wang.github.io/native-read/nativeread.user.js
// @match        *://*/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM.getValue
// @grant        GM.setValue
// @grant        GM_xmlhttpRequest
// @grant        GM.xmlHttpRequest
// @grant        unsafeWindow
// @connect      *
// @run-at       document-idle
// ==/UserScript==

((pageGlobal, globalThis) => {

(() => {
  if (globalThis.KCTConfig) return;

  // Provider registry: every base URL was checked on 2026-11-21 (GET /models and POST /chat/completions
  // answered 401/403/200, not 404). Default models are only set where they were confirmed available that day;
  // everywhere else the user picks from the live list ("取得模型清單"), so presets cannot go stale.
  const PROVIDER_PRESETS = {
    gemini: {
      id: 'gemini',
      label: 'Google Gemini（原生 · 有免費額度）',
      group: '原生介面',
      protocol: 'gemini',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      defaultModel: 'gemini-3.5-flash-lite',
      suggestedModels: ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-3.8-flash', 'gemini-4-hydrogen', 'gemini-2.5-flash'],
      placeholderKey: 'AQ... 或 AIza...',
      hint: '使用 Google AI Studio API Key；免費額度首選 gemini-3.5-flash-lite。按「取得模型清單」可看到帳號實際可用的模型。'
    },
    anthropic: {
      id: 'anthropic',
      label: 'Anthropic Claude（原生 Messages API）',
      group: '原生介面',
      protocol: 'anthropic',
      baseUrl: 'https://api.anthropic.com/v1',
      defaultModel: 'claude-opus-5-5',
      suggestedModels: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'],
      placeholderKey: 'sk-ant-...',
      hint: '請至 platform.claude.com 取得 API Key；若需節省成本，可改選 claude-sonnet-5-5 或 claude-haiku-5-5。'
    },
    openai: {
      id: 'openai',
      label: 'OpenAI',
      group: '國際服務',
      protocol: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      defaultModel: '',
      suggestedModels: [],
      placeholderKey: 'sk-...',
      hint: '填入金鑰後按「取得模型清單」選擇模型。'
    },
    azure: {
      id: 'azure',
      label: 'Azure OpenAI（v1 API · api-key）',
      group: '國際服務',
      protocol: 'openai',
      baseUrl: 'https://YOUR-RESOURCE.openai.azure.com/openai/v1',
      defaultModel: '',
      suggestedModels: [],
      placeholderKey: 'Azure API Key...',
      hint: '請將網址中的 YOUR-RESOURCE 替換為您的 Azure 資源名稱，並在模型欄位填入部署名稱（Deployment Name）。'
    },
    openrouter: {
      id: 'openrouter',
      label: 'OpenRouter（多家模型聚合）',
      group: '國際服務',
      protocol: 'openai',
      baseUrl: 'https://openrouter.ai/api/v1',
      defaultModel: 'google/gemini-2.5-flash',
      suggestedModels: ['google/gemini-2.5-flash'],
      placeholderKey: 'sk-or-...',
      publicModelList: true,
      hint: '聚合數百個模型，模型清單不需金鑰即可查詢。'
    },
    groq: {
      id: 'groq',
      label: 'Groq',
      group: '國際服務',
      protocol: 'openai',
      baseUrl: 'https://api.groq.com/openai/v1',
      defaultModel: '',
      suggestedModels: [],
      placeholderKey: 'gsk_...',
      hint: '低延遲推論；填入金鑰後按「取得模型清單」。'
    },
    mistral: {
      id: 'mistral',
      label: 'Mistral AI',
      group: '國際服務',
      protocol: 'openai',
      baseUrl: 'https://api.mistral.ai/v1',
      defaultModel: '',
      suggestedModels: [],
      placeholderKey: '...',
      hint: '填入金鑰後按「取得模型清單」。'
    },
    xai: {
      id: 'xai',
      label: 'xAI（Grok）',
      group: '國際服務',
      protocol: 'openai',
      baseUrl: 'https://api.x.ai/v1',
      defaultModel: '',
      suggestedModels: [],
      placeholderKey: 'xai-...',
      hint: '填入金鑰後按「取得模型清單」。'
    },
    together: {
      id: 'together',
      label: 'Together AI',
      group: '國際服務',
      protocol: 'openai',
      baseUrl: 'https://api.together.xyz/v1',
      defaultModel: '',
      suggestedModels: [],
      placeholderKey: '...',
      hint: '開源模型託管；填入金鑰後按「取得模型清單」。'
    },
    fireworks: {
      id: 'fireworks',
      label: 'Fireworks AI',
      group: '國際服務',
      protocol: 'openai',
      baseUrl: 'https://api.fireworks.ai/inference/v1',
      defaultModel: '',
      suggestedModels: [],
      placeholderKey: 'fw_...',
      hint: '開源模型託管；填入金鑰後按「取得模型清單」。'
    },
    cerebras: {
      id: 'cerebras',
      label: 'Cerebras',
      group: '國際服務',
      protocol: 'openai',
      baseUrl: 'https://api.cerebras.ai/v1',
      defaultModel: '',
      suggestedModels: [],
      placeholderKey: 'csk-...',
      hint: '高速推論；填入金鑰後按「取得模型清單」。'
    },
    deepinfra: {
      id: 'deepinfra',
      label: 'DeepInfra',
      group: '國際服務',
      protocol: 'openai',
      baseUrl: 'https://api.deepinfra.com/v1/openai',
      defaultModel: '',
      suggestedModels: [],
      placeholderKey: '...',
      publicModelList: true,
      hint: '開源模型託管；模型清單不需金鑰即可查詢。'
    },
    huggingface: {
      id: 'huggingface',
      label: 'Hugging Face Inference Providers',
      group: '國際服務',
      protocol: 'openai',
      baseUrl: 'https://router.huggingface.co/v1',
      defaultModel: '',
      suggestedModels: [],
      placeholderKey: 'hf_...',
      publicModelList: true,
      hint: '使用 Hugging Face Token；模型清單不需金鑰即可查詢。'
    },
    novita: {
      id: 'novita',
      label: 'Novita AI',
      group: '國際服務',
      protocol: 'openai',
      baseUrl: 'https://api.novita.ai/openai',
      defaultModel: '',
      suggestedModels: [],
      placeholderKey: '...',
      publicModelList: true,
      hint: '開源模型託管；模型清單不需金鑰即可查詢。'
    },
    deepseek: {
      id: 'deepseek',
      label: 'DeepSeek',
      group: '國際服務',
      protocol: 'openai',
      baseUrl: 'https://api.deepseek.com/v1',
      defaultModel: '',
      suggestedModels: [],
      placeholderKey: 'sk-...',
      hint: '填入金鑰後按「取得模型清單」選擇模型。'
    },
    'qwen-intl': {
      id: 'qwen-intl',
      label: '阿里雲百煉 Qwen（國際站）',
      group: '國際服務',
      protocol: 'openai',
      baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
      defaultModel: '',
      suggestedModels: [],
      placeholderKey: 'sk-...',
      hint: '國際站金鑰；填入後按「取得模型清單」。'
    },
    'moonshot-intl': {
      id: 'moonshot-intl',
      label: 'Moonshot AI / Kimi（國際站）',
      group: '國際服務',
      protocol: 'openai',
      baseUrl: 'https://api.moonshot.ai/v1',
      defaultModel: '',
      suggestedModels: [],
      placeholderKey: 'sk-...',
      hint: 'platform.moonshot.ai 金鑰；填入後按「取得模型清單」。'
    },
    zai: {
      id: 'zai',
      label: 'Z.ai（智譜國際站）',
      group: '國際服務',
      protocol: 'openai',
      baseUrl: 'https://api.z.ai/api/paas/v4',
      defaultModel: '',
      suggestedModels: [],
      placeholderKey: '...',
      hint: '填入金鑰後按「取得模型清單」。'
    },
    'minimax-intl': {
      id: 'minimax-intl',
      label: 'MiniMax（國際站）',
      group: '國際服務',
      protocol: 'openai',
      baseUrl: 'https://api.minimax.io/v1',
      defaultModel: '',
      suggestedModels: [],
      placeholderKey: '...',
      hint: '填入金鑰後按「取得模型清單」。'
    },
    'siliconflow-intl': {
      id: 'siliconflow-intl',
      label: 'SiliconFlow（國際站）',
      group: '國際服務',
      protocol: 'openai',
      baseUrl: 'https://api.siliconflow.com/v1',
      defaultModel: '',
      suggestedModels: [],
      placeholderKey: 'sk-...',
      hint: '填入金鑰後按「取得模型清單」。'
    },
    qwen: {
      id: 'qwen',
      label: '阿里雲百煉 Qwen（中國站）',
      group: '中國大陸服務',
      protocol: 'openai',
      baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
      defaultModel: '',
      suggestedModels: [],
      placeholderKey: 'sk-...',
      hint: '填入金鑰後按「取得模型清單」。'
    },
    moonshot: {
      id: 'moonshot',
      label: 'Moonshot AI / Kimi（中國站）',
      group: '中國大陸服務',
      protocol: 'openai',
      baseUrl: 'https://api.moonshot.cn/v1',
      defaultModel: '',
      suggestedModels: [],
      placeholderKey: 'sk-...',
      hint: 'platform.moonshot.cn 金鑰；填入後按「取得模型清單」。'
    },
    zhipu: {
      id: 'zhipu',
      label: '智譜 BigModel（中國站）',
      group: '中國大陸服務',
      protocol: 'openai',
      baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
      defaultModel: '',
      suggestedModels: [],
      placeholderKey: '...',
      hint: '填入金鑰後按「取得模型清單」。'
    },
    siliconflow: {
      id: 'siliconflow',
      label: 'SiliconFlow 矽基流動（中國站）',
      group: '中國大陸服務',
      protocol: 'openai',
      baseUrl: 'https://api.siliconflow.cn/v1',
      defaultModel: '',
      suggestedModels: [],
      placeholderKey: 'sk-...',
      hint: '填入金鑰後按「取得模型清單」。'
    },
    volcengine: {
      id: 'volcengine',
      label: '火山引擎方舟 Doubao',
      group: '中國大陸服務',
      protocol: 'openai',
      baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
      defaultModel: '',
      suggestedModels: [],
      placeholderKey: '...',
      hint: '模型欄位可填模型 ID 或推論接入點 ID；填入金鑰後按「取得模型清單」。'
    },
    qianfan: {
      id: 'qianfan',
      label: '百度千帆（v2 OpenAI 相容）',
      group: '中國大陸服務',
      protocol: 'openai',
      baseUrl: 'https://qianfan.baidubce.com/v2',
      defaultModel: '',
      suggestedModels: [],
      placeholderKey: 'bce-v3/...',
      hint: '填入金鑰後按「取得模型清單」。'
    },
    hunyuan: {
      id: 'hunyuan',
      label: '騰訊混元',
      group: '中國大陸服務',
      protocol: 'openai',
      baseUrl: 'https://api.hunyuan.cloud.tencent.com/v1',
      defaultModel: '',
      suggestedModels: [],
      placeholderKey: 'sk-...',
      hint: '填入金鑰後按「取得模型清單」。'
    },
    minimax: {
      id: 'minimax',
      label: 'MiniMax（中國站）',
      group: '中國大陸服務',
      protocol: 'openai',
      baseUrl: 'https://api.minimaxi.com/v1',
      defaultModel: '',
      suggestedModels: [],
      placeholderKey: '...',
      hint: '填入金鑰後按「取得模型清單」。'
    },
    stepfun: {
      id: 'stepfun',
      label: '階躍星辰 StepFun',
      group: '中國大陸服務',
      protocol: 'openai',
      baseUrl: 'https://api.stepfun.com/v1',
      defaultModel: '',
      suggestedModels: [],
      placeholderKey: '...',
      hint: '填入金鑰後按「取得模型清單」。'
    },
    ollama: {
      id: 'ollama',
      label: 'Ollama（本機）',
      group: '本機 / 自訂',
      protocol: 'openai',
      baseUrl: 'http://localhost:11434/v1',
      defaultModel: '',
      suggestedModels: [],
      placeholderKey: '可留空',
      hint: '本機模型不需金鑰；啟動 Ollama 後按「取得模型清單」。'
    },
    lmstudio: {
      id: 'lmstudio',
      label: 'LM Studio（本機）',
      group: '本機 / 自訂',
      protocol: 'openai',
      baseUrl: 'http://localhost:1234/v1',
      defaultModel: '',
      suggestedModels: [],
      placeholderKey: '可留空',
      hint: '本機模型不需金鑰；在 LM Studio 開啟本機伺服器後按「取得模型清單」。'
    },
    custom: {
      id: 'custom',
      label: '自訂 OpenAI 相容介面',
      group: '本機 / 自訂',
      protocol: 'openai',
      baseUrl: 'http://localhost:11434/v1',
      defaultModel: '',
      suggestedModels: [],
      placeholderKey: '可留空或填金鑰',
      hint: '支援任何 OpenAI 相容中轉站或自架端點；填好網址後按「取得模型清單」。'
    }
  };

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
      fontClass: 'kct-lang-tc',
      testSampleHint: '繁體中文（台灣用語）',
      serifFontStack: '"Songti TC", "Noto Serif TC", "PMingLiU", serif',
      sansFontStack: '"PingFang TC", "Noto Sans TC", "Microsoft JhengHei", sans-serif',
      monoFontStack: '"PingFang TC", "Noto Sans TC", monospace'
    },
    'zh-CN': {
      id: 'zh-CN',
      label: '简体中文',
      shortLabel: '简中',
      promptName: 'Simplified Chinese (Mainland China phrasing)',
      fontClass: 'kct-lang-sc',
      testSampleHint: '简体中文',
      serifFontStack: '"Songti SC", "Noto Serif SC", "SimSun", serif',
      sansFontStack: '"PingFang SC", "Noto Sans SC", "Microsoft YaHei", sans-serif',
      monoFontStack: '"PingFang SC", "Noto Sans SC", monospace'
    },
    ja: {
      id: 'ja',
      label: '日本語',
      shortLabel: '日本語',
      promptName: 'Japanese (natural technical Japanese)',
      fontClass: 'kct-lang-ja',
      testSampleHint: '日本語',
      serifFontStack: '"Hiragino Mincho ProN", "Yu Mincho", "Noto Serif JP", serif',
      sansFontStack: '"Hiragino Sans", "Hiragino Kaku Gothic ProN", "Yu Gothic", "Noto Sans JP", sans-serif',
      monoFontStack: '"Hiragino Sans", "Noto Sans JP", monospace'
    },
    ko: {
      id: 'ko',
      label: '한국어',
      shortLabel: '한국어',
      promptName: 'Korean (natural technical Korean)',
      fontClass: 'kct-lang-ko',
      testSampleHint: '한국어',
      serifFontStack: '"AppleMyungjo", "Batang", "Noto Serif KR", serif',
      sansFontStack: '"Apple SD Gothic Neo", "Malgun Gothic", "Noto Sans KR", sans-serif',
      monoFontStack: '"Apple SD Gothic Neo", "Noto Sans KR", monospace'
    },
    es: {
      id: 'es',
      label: 'Español',
      shortLabel: 'ES',
      promptName: 'Spanish (neutral technical Spanish)',
      fontClass: 'kct-lang-latin',
      testSampleHint: 'Español',
      ...LATIN_FONTS
    },
    fr: {
      id: 'fr',
      label: 'Français',
      shortLabel: 'FR',
      promptName: 'French (natural technical French)',
      fontClass: 'kct-lang-latin',
      testSampleHint: 'Français',
      ...LATIN_FONTS
    },
    de: {
      id: 'de',
      label: 'Deutsch',
      shortLabel: 'DE',
      promptName: 'German (natural technical German)',
      fontClass: 'kct-lang-latin',
      testSampleHint: 'Deutsch',
      ...LATIN_FONTS
    },
    vi: {
      id: 'vi',
      label: 'Tiếng Việt',
      shortLabel: 'VI',
      promptName: 'Vietnamese (natural technical Vietnamese)',
      fontClass: 'kct-lang-latin',
      testSampleHint: 'Tiếng Việt',
      ...LATIN_FONTS
    },
    pt: {
      id: 'pt',
      label: 'Português',
      shortLabel: 'PT',
      promptName: 'Portuguese (natural technical Portuguese)',
      fontClass: 'kct-lang-latin',
      testSampleHint: 'Português',
      ...LATIN_FONTS
    },
    custom: {
      id: 'custom',
      label: '自訂語言...',
      shortLabel: '自訂',
      promptName: '',
      fontClass: 'kct-lang-latin',
      testSampleHint: 'Custom',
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

  const CURRENT_SCHEMA_VERSION = 6;

  const DEFAULT_SETTINGS = {
    settingsSchemaVersion: CURRENT_SCHEMA_VERSION,
    enabled: true,
    autoTranslate: false,
    autoTranslateHosts: [],
    targetLang: 'zh-TW',
    customTargetLang: '',
    displayMode: 'replace', // 'replace' | 'original' | 'bilingual'
    scope: 'course', // 'course' | 'all'
    translateCodeComments: true,
    selectionTranslate: true,
    showFloatingBall: true,
    showOutputTranslateBtn: true,
    checkForUpdates: true,
    lazyViewport: true,
    streamTranslation: true,
    thinkingEffort: 'fastest', // 'fastest' | 'balanced' | 'deep'
    typographyMatch: 'native', // 'native' | 'system' | 'preserve'
    providerId: 'gemini',
    protocol: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    apiKey: '',
    model: 'gemini-3.5-flash-lite',
    providerProfiles: {},
    fallbackProviderId: '',
    temperature: 0.2,
    batchSize: 20,
    maxBatchChars: 5500,
    customGlossary: DEFAULT_GLOSSARY
  };

  const SETTINGS_KEY = 'kct_settings_v1';
  const CACHE_KEY = 'kct_translation_cache_v1';

  function resolveTargetLanguage(settings) {
    const id = settings?.targetLang || 'zh-TW';
    if (id === 'custom') {
      const customName = String(settings?.customTargetLang || '').trim();
      return {
        id: 'custom',
        label: customName || '自訂語言',
        shortLabel: customName ? customName.slice(0, 4) : '自訂',
        promptName: customName || 'Traditional Chinese (Taiwan)',
        fontClass: 'kct-lang-latin',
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
      return '';
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    const pathname = parsed.pathname.replace(/\/+$/, '');
    if (/\/chat\/completions$/i.test(pathname)) {
      parsed.pathname = pathname;
      return parsed.toString();
    }
    if (/\/(v\d+|openai|compatible-mode\/v1|api\/paas\/v\d+|openai\/deployments\/[^/]+)$/i.test(pathname) || (isAzureOpenAIEndpoint(raw) && pathname && pathname !== '/')) {
      parsed.pathname = `${pathname}/chat/completions`;
    } else if (!pathname && isAzureOpenAIEndpoint(raw)) {
      // The Azure portal shows the bare resource URL without the API path
      parsed.pathname = '/openai/v1/chat/completions';
    } else {
      parsed.pathname = `${pathname}/v1/chat/completions`;
    }
    return parsed.toString();
  }

  function normalizeGeminiEndpoint(baseUrl, model) {
    const raw = String(baseUrl || '').trim() || 'https://generativelanguage.googleapis.com/v1beta';
    let parsed;
    try {
      parsed = new URL(raw);
    } catch (_) {
      return '';
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    const pathname = parsed.pathname.replace(/\/+$/, '');
    if (/:(?:stream)?generateContent$/i.test(pathname)) {
      parsed.pathname = pathname;
      return parsed.toString();
    }
    const m = String(model ?? '').trim().replace(/^models\//i, '');
    if (!m) return '';
    if (/\/v1(?:alpha|beta)?\/models$/i.test(pathname)) {
      parsed.pathname = `${pathname}/${encodeURIComponent(m)}:generateContent`;
    } else if (/\/v1(?:alpha|beta)?$/i.test(pathname)) {
      parsed.pathname = `${pathname}/models/${encodeURIComponent(m)}:generateContent`;
    } else {
      parsed.pathname = `${pathname}/v1beta/models/${encodeURIComponent(m)}:generateContent`;
    }
    return parsed.toString();
  }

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
    const pathname = parsed.pathname.replace(/\/+$/, '');
    if (/\/v1\/messages$/i.test(pathname)) {
      parsed.pathname = pathname;
    } else if (/\/v1$/i.test(pathname)) {
      parsed.pathname = `${pathname}/messages`;
    } else {
      parsed.pathname = `${pathname}/v1/messages`;
    }
    return parsed.toString();
  }

  function buildProviderAuthHeaders(settings, cleanKey) {
    const headers = { 'Content-Type': 'application/json' };
    const protocol = settings?.protocol || 'openai';
    const check = validateApiKey(cleanKey);
    if (!check.ok) {
      const err = new Error(check.error);
      err.errorCode = 'INVALID_API_KEY_CHARS';
      err.noRetry = true;
      err.noSplit = true;
      throw err;
    }
    const key = check.cleanKey;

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

    return tuneRequestBody(settings, body);
  }

  function extractAnthropicText(data) {
    if (!data || typeof data !== 'object') return '';

    if (data.type === 'error') {
      const msg = data.error?.message || data.error?.type || 'Anthropic API Error';
      throw new Error(msg);
    }

    const stopReason = data.stop_reason;
    if (stopReason === 'refusal') {
      const category = data.stop_details?.category || 'refusal';
      const err = new Error(`Claude 拒絕了此請求（${category}）`);
      err.noRetry = true;
      err.noSplit = true;
      throw err;
    }

    let text = '';
    if (Array.isArray(data.content)) {
      for (const block of data.content) {
        if (block && block.type === 'text' && typeof block.text === 'string') {
          text += block.text;
        }
      }
    }

    if (stopReason === 'max_tokens' && !text) {
      const err = new Error('Claude 輸出被截斷（max_tokens）');
      err.noSplit = false;
      throw err;
    }

    return text;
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

  function buildListModelsUrl(settings, pageToken = '') {
    const protocol = String(settings?.protocol || 'openai').trim().toLowerCase();
    const rawBase = String(settings?.baseUrl || '').trim();

    if (isAzureOpenAIEndpoint(rawBase)) {
      return '';
    }

    try {
      if (protocol === 'gemini') {
        const parsed = new URL(rawBase || 'https://generativelanguage.googleapis.com/v1beta');
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
        let pathname = parsed.pathname
          .replace(/\/+$/, '')
          .replace(/\/models\/[^/?#]+$/i, '')
          .replace(/\/models$/i, '')
          .replace(/\/+$/, '');
        if (!/\/v1(?:alpha|beta)?$/i.test(pathname)) {
          pathname = `${pathname}/v1beta`;
        }
        parsed.pathname = `${pathname}/models`;
        parsed.searchParams.set('pageSize', '1000');
        if (pageToken) {
          parsed.searchParams.set('pageToken', String(pageToken));
        }
        return parsed.toString();
      }

      if (protocol === 'anthropic') {
        const parsed = new URL(rawBase || 'https://api.anthropic.com/v1');
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
        const pathname = parsed.pathname
          .replace(/\/+$/, '')
          .replace(/\/messages$/i, '')
          .replace(/\/models$/i, '')
          .replace(/\/+$/, '');
        parsed.pathname = /\/v1$/i.test(pathname) ? `${pathname}/models` : `${pathname}/v1/models`;
        parsed.searchParams.set('limit', '1000');
        if (pageToken) {
          parsed.searchParams.set('after_id', String(pageToken));
        }
        return parsed.toString();
      }

      if (protocol === 'openai') {
        if (!rawBase) return '';
        const parsed = new URL(rawBase);
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
        const pathname = parsed.pathname
          .replace(/\/+$/, '')
          .replace(/\/chat\/completions$/i, '')
          .replace(/\/models$/i, '')
          .replace(/\/+$/, '');
        parsed.pathname = /\/(v\d+|openai|compatible-mode\/v1|api\/paas\/v\d+|openai\/deployments\/[^/]+)$/i.test(pathname) || (isAzureOpenAIEndpoint(rawBase) && pathname && pathname !== '/')
          ? `${pathname}/models`
          : `${pathname}/v1/models`;
        return parsed.toString();
      }
    } catch {
      return '';
    }

    return '';
  }

  function parseListModelsResponse(protocol, data) {
    const proto = String(protocol || 'openai').trim().toLowerCase();
    const ids = [];
    let nextPageToken = '';

    if (!data || typeof data !== 'object') {
      return { ids, nextPageToken };
    }

    if (proto === 'gemini') {
      const list = Array.isArray(data.models) ? data.models : [];
      for (const item of list) {
        const methods = Array.isArray(item?.supportedGenerationMethods)
          ? item.supportedGenerationMethods
          : [];
        if (!methods.includes('generateContent')) continue;
        const id = String(item?.name || '').replace(/^models\//, '').trim();
        if (id) ids.push(id);
      }
      if (typeof data.nextPageToken === 'string' && data.nextPageToken.trim()) {
        nextPageToken = data.nextPageToken.trim();
      }
      return { ids, nextPageToken };
    }

    if (proto === 'anthropic') {
      const list = Array.isArray(data.data) ? data.data : [];
      for (const item of list) {
        const id = String(item?.id || '').trim();
        if (id) ids.push(id);
      }
      if (data.has_more === true && typeof data.last_id === 'string' && data.last_id.trim()) {
        nextPageToken = data.last_id.trim();
      }
      return { ids, nextPageToken };
    }

    const list = Array.isArray(data)
      ? data
      : Array.isArray(data.data)
        ? data.data
        : Array.isArray(data.models)
          ? data.models
          : [];
    for (const item of list) {
      if (typeof item === 'string') {
        const id = item.trim();
        if (id) ids.push(id);
      } else if (item && typeof item === 'object') {
        const rawId = typeof item.id === 'string' && item.id.trim() ? item.id : item.name;
        const id = typeof rawId === 'string' ? rawId.trim() : '';
        if (id) ids.push(id);
      }
    }
    return { ids, nextPageToken: '' };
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
    if (settings?.protocol === 'anthropic') {
      return normalizeAnthropicEndpoint(settings.baseUrl);
    }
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

    if (/^gemini-(?:3\.5-flash-lite|3\.6-flash|3-flash|3\.1-flash-lite|helium)/.test(norm)) {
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

  function normalizeHostname(host) {
    return String(host || '').trim().toLowerCase().replace(/^\.+|\.+$/g, '');
  }

  function isHostWhitelisted(hostname, settings) {
    const norm = normalizeHostname(hostname);
    if (!norm) return false;
    const hosts = Array.isArray(settings?.autoTranslateHosts) ? settings.autoTranslateHosts : [];
    return hosts.some((entry) => {
      const rule = normalizeHostname(entry);
      if (!rule) return false;
      return norm === rule || norm.endsWith(`.${rule}`);
    });
  }

  async function toggleHostWhitelist(hostname) {
    const norm = normalizeHostname(hostname);
    const current = await getSettings();
    if (!norm) {
      return { whitelisted: false, settings: current };
    }
    const existing = Array.isArray(current.autoTranslateHosts)
      ? current.autoTranslateHosts.map(normalizeHostname).filter(Boolean)
      : [];
    const matched = existing.some((rule) => norm === rule || norm.endsWith(`.${rule}`));
    let nextHosts;
    let whitelisted;
    if (matched) {
      nextHosts = existing.filter((rule) => !(norm === rule || norm.endsWith(`.${rule}`)));
      whitelisted = false;
    } else {
      nextHosts = Array.from(new Set([...existing, norm]));
      whitelisted = true;
    }
    const settings = await saveSettings({ autoTranslateHosts: nextHosts });
    return { whitelisted, settings };
  }

  function isInjectableUrl(url) {
    if (!url || typeof url !== 'string') return false;
    let parsed;
    try {
      parsed = new URL(url);
    } catch (_) {
      return false;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    const pathname = (parsed.pathname || '').toLowerCase();
    if (host === 'chromewebstore.google.com') return false;
    if (host === 'addons.mozilla.org') return false;
    if (host === 'chrome.google.com' && pathname.startsWith('/webstore')) return false;
    if (host === 'microsoftedge.microsoft.com' && pathname.startsWith('/addons')) return false;
    return true;
  }

  function isLocalEndpoint(baseUrl) {
    return /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:\d+)?(\/|$)/i.test(String(baseUrl || '').trim());
  }

  // <shared-with-pwa> scripts/build-mobile.js copies this part to docs/tuning.js
  // A model writes one answer at a time, so ten paragraphs in one request arrive one after another.
  // Spreading them over parallel requests is what makes a screen fill quickly. A model on this
  // computer shares one processor between requests, so it gets fewer.
  function getMaxParallelRequests(baseUrl) {
    return isLocalEndpoint(baseUrl) ? 2 : 6;
  }

  // Free plans often allow only about ten requests a minute. Once a provider has refused a request for
  // that reason it is remembered for a week: the first screen still uses small requests, and everything
  // after the first four within a minute goes out in large ones.
  const RATE_LIMIT_MEMORY_MS = 7 * 86400000;
  const rateLimitedUntil = new Map(); // base URL -> time
  const requestTimes = new Map(); // base URL -> start times within the last minute

  function noteRequest(baseUrl) {
    const now = Date.now();
    const recent = (requestTimes.get(baseUrl) || []).filter((time) => now - time < 60000);
    recent.push(now);
    requestTimes.set(baseUrl, recent);
  }

  function noteRateLimit(baseUrl) {
    rateLimitedUntil.set(String(baseUrl || ''), Date.now() + RATE_LIMIT_MEMORY_MS);
    return exportRateLimits();
  }

  // Plain objects, for whichever storage the caller has
  function exportRateLimits() {
    return Object.fromEntries([...rateLimitedUntil].filter(([, until]) => until > Date.now()));
  }

  function importRateLimits(saved) {
    for (const [baseUrl, until] of Object.entries(saved || {})) {
      if (Number(until) > Date.now()) rateLimitedUntil.set(baseUrl, Number(until));
    }
  }

  function shouldSaveRequests(baseUrl) {
    const now = Date.now();
    if ((rateLimitedUntil.get(String(baseUrl || '')) || 0) < now) return false;
    return (requestTimes.get(baseUrl) || []).filter((time) => now - time < 60000).length >= 4;
  }

  // How long the provider asks to wait: the Retry-After header, or the text of the error.
  function parseRetryDelayMs(headerValue, bodyText) {
    const found = String(headerValue || '').match(/^\s*([0-9.]+)\s*$/) ||
      String(bodyText || '').match(/"retryDelay"\s*:\s*"([0-9.]+)s"/i) ||
      String(bodyText || '').match(/(?:retry|try again) in\s+([0-9.]+)\s*s/i);
    if (found) return Math.ceil(Number(found[1]) * 1000) || 0;
    const date = Date.parse(headerValue || '');
    return date > Date.now() ? date - Date.now() : 0;
  }

  // A per-minute limit clears within a minute, so waiting for it beats stopping the page; without a hint
  // the three waits add up to that. With a fallback provider a long wait is pointless.
  // Returns 0 when it is not worth waiting.
  function getRateLimitWaitMs(attempt, delayMs, hasFallback) {
    if (delayMs > (hasFallback ? 28000 : 65000)) return 0;
    if (delayMs > 0) return delayMs + 400;
    return hasFallback ? 4500 * attempt : [6000, 18000, 42000][attempt - 1] || 42000;
  }

  // How many of the waiting items the next request should take. `slowed`: the provider is limiting
  // the number of requests, so use few large ones instead.
  function planBatchCount(items, { baseUrl = '', freeSlots = 1, maxCount = 20, maxChars = 5500, slowed = false } = {}) {
    const MIN_BATCH_CHARS = 600; // below this the repeated instructions cost more than they save
    const FAST_BATCH_CHARS = 1500; // keeps every request short, so newly visible text gets a turn soon
    let limit = maxChars;
    if (!slowed && !shouldSaveRequests(baseUrl)) {
      const total = items.reduce((sum, item) => sum + String(item?.text || '').length, 0);
      const share = Math.ceil(total / Math.max(1, freeSlots));
      limit = Math.min(maxChars, FAST_BATCH_CHARS, Math.max(MIN_BATCH_CHARS, share));
    }
    let count = 0;
    let chars = 0;
    while (count < items.length && count < maxCount) {
      const next = String(items[count]?.text || '').length;
      if (count > 0 && chars + next > limit) break;
      chars += next;
      count += 1;
    }
    return count;
  }

  // Translates a fixed list with several requests at once. `runBatch(batch)` returns false to stop.
  // `getLimit()` is asked before every batch, because a provider may start limiting requests midway.
  async function translateInParallel(items, runBatch, { baseUrl = '', getLimit, isSlowed = () => false, maxCount, maxChars }) {
    const waiting = [...items];
    let active = 0;
    let stopped = false;
    let firstError = null;
    const work = async (id) => {
      while (waiting.length > 0 && !stopped && (id === 0 || id < getLimit())) {
        const batch = waiting.splice(0, planBatchCount(waiting, {
          baseUrl, freeSlots: getLimit() - active, maxCount, maxChars, slowed: isSlowed()
        }));
        active += 1;
        noteRequest(baseUrl);
        try {
          if (await runBatch(batch) === false) stopped = true;
        } catch (err) {
          firstError = firstError || err;
          stopped = true;
        } finally {
          active -= 1;
        }
      }
    };
    await Promise.all(Array.from({ length: Math.max(1, getLimit()) }, (_, id) => work(id)));
    if (firstError) throw firstError;
  }

  // Most current models think before they answer unless told not to, which multiplies the wait for a
  // translation. Each provider spells the switch differently, and some models cannot switch it off, so
  // this lists what to send from fastest to safest. The last resort is always to send nothing.
  function getFastRequestOptions(settings) {
    if ((settings?.thinkingEffort || 'fastest') !== 'fastest') return [];
    const model = String(settings?.model || '').trim().toLowerCase();
    const providerId = String(settings?.providerId || '');
    let host = '';
    let port = '';
    try {
      ({ hostname: host, port } = new URL(String(settings?.baseUrl || '').trim()));
    } catch (_) {}
    const at = (...names) => names.some((name) => host === name || host.endsWith(`.${name}`));
    const none = { reasoning_effort: 'none' };
    const minimal = { reasoning_effort: 'minimal' };
    const low = { reasoning_effort: 'low' };
    const thinkingOff = { thinking: { type: 'disabled' } };
    const enableOff = { enable_thinking: false };

    if (settings?.protocol === 'anthropic') {
      if (/^claude-(?:haiku-5-5|opus-5|sonnet-5)(?:-\d{8})?$/.test(model)) return [thinkingOff];
      if (/^claude-sonnet-5-5(?:-\d{8})?$/.test(model)) return [{ thinking: { type: 'between_tools' } }];
      return [];
    }
    if (settings?.protocol === 'gemini') return []; // see resolveThinkingConfig
    if (at('openai.com', 'openai.azure.com', 'services.ai.azure.com')) {
      if (/^o[134](?:-|$)/.test(model)) return [low];
      if (/^gpt-5(?:-|$)/.test(model)) return [minimal, low];
      if (/^gpt-(?:5\.|[6-9])/.test(model)) return [none, low];
      return [];
    }
    if (at('openrouter.ai')) return [{ reasoning: { effort: 'none' } }, { reasoning: { effort: 'low' } }];
    if (at('deepseek.com')) return /reasoner/.test(model) ? [] : [thinkingOff];
    if (at('z.ai', 'bigmodel.cn')) {
      if (/^glm-(?:5\.[3-9]|[6-9])/.test(model)) return [low];
      return /^glm-(?:4\.[5-9]|5)/.test(model) ? [thinkingOff] : [];
    }
    if (at('moonshot.ai', 'moonshot.cn', 'kimi.ai')) {
      if (/^kimi-k(?:[3-9])/.test(model)) return [low];
      return /^kimi-k2\.[56]/.test(model) ? [thinkingOff] : [];
    }
    if (at('aliyuncs.com')) return /^(?:qwen(?:3|4|-plus|-flash|-turbo|-max)|glm-|deepseek-v|kimi-)/.test(model) ? [enableOff] : [];
    if (at('siliconflow.com', 'siliconflow.cn')) return /qwen3|deepseek-v[3-9]|glm-|kimi-k|hunyuan/.test(model) ? [enableOff] : [];
    if (at('groq.com')) {
      if (/gpt-oss/.test(model)) return [low];
      return /qwen/.test(model) ? [none] : [];
    }
    if (at('x.ai')) {
      if (/^grok-4\.3/.test(model)) return [none, low];
      return /^grok-(?:4\.[4-9]|[5-9])/.test(model) ? [low] : [];
    }
    if (at('mistral.ai')) {
      if (/^mistral-(?:small-2603|medium-3-5)/.test(model)) return [none];
      return /^mistral-large-4/.test(model) ? [low] : [];
    }
    if (at('together.xyz', 'together.ai')) return /glm-[5-9]|kimi-k[2-9]|qwen3\.|qwen4|minimax-m3/.test(model) ? [{ reasoning: { enabled: false } }] : [];
    if (at('fireworks.ai')) {
      if (/gpt-oss|minimax/.test(model)) return [low];
      return /qwen3|qwen4|deepseek-v[3-9]|glm-|kimi-k/.test(model) ? [none, low] : [];
    }
    if (at('volces.com')) return /^doubao-seed/.test(model) ? [thinkingOff] : [];
    if (at('minimax.io', 'minimaxi.com')) {
      if (model === 'minimax-m3') return [thinkingOff];
      return /^minimax-m(?:3\.|[4-9])/.test(model) ? [low] : [];
    }
    if (providerId === 'ollama' || providerId === 'lmstudio' || port === '11434' || port === '1234') return [none, low];
    return [];
  }

  // What each model refused so far, so only the first request pays for finding out.
  const requestTuning = new Map(); // endpoint and model -> { step, dropped }
  const REASONING_FIELDS = ['reasoning_effort', 'reasoning', 'thinking', 'enable_thinking'];

  function getRequestTuning(settings) {
    const key = [settings?.protocol, settings?.baseUrl, settings?.model, settings?.thinkingEffort].join('|');
    if (!requestTuning.has(key)) requestTuning.set(key, { step: 0, dropped: new Set() });
    return requestTuning.get(key);
  }

  // Adds the fastest options this model is known to accept and removes the ones it refused.
  function tuneRequestBody(settings, body) {
    const { step, dropped } = getRequestTuning(settings);
    for (const field of REASONING_FIELDS) delete body[field];
    Object.assign(body, getFastRequestOptions(settings)[step]);
    // Reasoning models only take their own fixed temperature.
    if (/^(?:o[134](?:-|$)|gpt-(?:5|[6-9])|kimi-k|minimax-m)|deepseek-reasoner|^r1\b/i.test(String(settings?.model || '').trim())) {
      delete body.temperature;
    }
    for (const field of dropped) delete body[field];
    return body;
  }

  // Call with the text of an HTTP 400. Returns true when `body` was changed and is worth sending again.
  function relaxRequestBody(settings, errorText, body) {
    const tuning = getRequestTuning(settings);
    const text = String(errorText || '');
    const refuses = (field, pattern) => {
      if (body[field] === undefined || !pattern.test(text)) return false;
      tuning.dropped.add(field);
      return true;
    };
    let changed = refuses('temperature', /temperature|sampling/i);
    changed = refuses('response_format', /response_format|json_object|json mode/i) || changed;
    changed = refuses('output_config', /output_config/i) || changed;
    const sent = REASONING_FIELDS.filter((field) => body[field] !== undefined);
    const current = getFastRequestOptions(settings)[tuning.step] || {};
    if (sent.some((field) => JSON.stringify(body[field]) !== JSON.stringify(current[field]))) {
      changed = true; // a parallel request already found this out while ours was on its way
    } else if (!changed && sent.length > 0 &&
        /reason|think|effort|unsupported|unrecognized|unknown|unexpected|extra|not (?:support|allow|permit)|invalid.{0,12}param/i.test(text)) {
      tuning.step += 1;
      changed = true;
    }
    if (changed) tuneRequestBody(settings, body);
    return changed;
  }

  // </shared-with-pwa>

  const RATE_LIMITS_KEY = 'kct_rate_limits_v1';

  async function loadRateLimits() {
    try {
      importRateLimits((await chrome.storage.local.get(RATE_LIMITS_KEY))[RATE_LIMITS_KEY]);
    } catch (_) {}
  }

  function rememberRateLimit(baseUrl) {
    try {
      chrome.storage.local.set({ [RATE_LIMITS_KEY]: noteRateLimit(baseUrl) }).catch(() => {});
    } catch (_) {}
  }

  // Self-hosted servers (this machine or the local network) usually run without a key
  function allowsEmptyApiKey(providerId, baseUrl) {
    return ['custom', 'ollama', 'lmstudio'].includes(String(providerId || '').trim()) || isLocalEndpoint(baseUrl);
  }

  // A model server that answers 403 is rejecting the extension's origin, not a key.
  // Returns '' when the 403 should keep its normal meaning.
  function describeLocalForbidden(settings) {
    const providerId = String(settings?.providerId || '').trim();
    const baseUrl = String(settings?.baseUrl || '').trim();
    let port = '';
    try {
      port = new URL(baseUrl).port;
    } catch (_) {}
    const prefix = '本機模型服務拒絕了擴充功能的請求。';
    if (providerId === 'ollama' || port === '11434') {
      return `${prefix}請將 OLLAMA_ORIGINS 設為 chrome-extension://*，再重新啟動 Ollama`;
    }
    if (providerId === 'lmstudio' || port === '1234') {
      return `${prefix}請在 LM Studio 的伺服器設定開啟 CORS，再重新啟動伺服器`;
    }
    if (isLocalEndpoint(baseUrl) && !sanitizeApiKey(settings?.apiKey)) {
      return `${prefix}請在該服務的設定中允許瀏覽器擴充功能連線`;
    }
    return '';
  }

  const EXTENSIONLESS_PDF_HOSTS = new Set([
    'arxiv.org',
    'export.arxiv.org',
    'openreview.net',
    'aclanthology.org',
    'proceedings.mlr.press'
  ]);

  function isFileUrl(url) {
    if (!url || typeof url !== 'string') return false;
    try {
      return new URL(url).protocol === 'file:';
    } catch (_) {
      return false;
    }
  }

  function isFilePdfUrl(url) {
    if (!url || typeof url !== 'string') return false;
    let parsed;
    try {
      parsed = new URL(url);
    } catch (_) {
      return false;
    }
    if (parsed.protocol !== 'file:') return false;
    const pathname = parsed.pathname || '';
    if (/\.html?$/i.test(pathname)) return false;
    return /\.pdf$/i.test(pathname);
  }

  function isRemotePdfUrl(url) {
    if (!url || typeof url !== 'string') return false;
    let parsed;
    try {
      parsed = new URL(url);
    } catch (_) {
      return false;
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    const pathname = parsed.pathname || '';
    // Never hijack HTML viewer pages wrapping a .pdf filename (e.g. GitHub /blob/..., Wikipedia File:...)
    if (/\/blob\//i.test(pathname) || /\/wiki\/File:/i.test(pathname) || /\.html?$/i.test(pathname)) {
      return false;
    }
    if (/\.pdf$/i.test(pathname)) return true;
    if (/\/doi\/pdf\//i.test(pathname)) return true;
    if (EXTENSIONLESS_PDF_HOSTS.has(host) && /^\/pdf\/[^/]+/i.test(pathname)) return true;
    if (host === 'openreview.net' && /^\/pdf\/?$/i.test(pathname) && parsed.searchParams.has('id')) return true;
    for (const [k, v] of parsed.searchParams.entries()) {
      if (k.toLowerCase() === 'format' && v.toLowerCase() === 'pdf') return true;
    }
    return false;
  }

  function isPdfUrl(url, { includeFile = true } = {}) {
    return isRemotePdfUrl(url) || (includeFile && isFilePdfUrl(url));
  }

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
    if (isPdfUrl(url)) return url;
    return '';
  }

  function resolveAssociatedPdfUrl(url) {
    if (!url || typeof url !== 'string') return '';
    const direct = resolvePdfSourceUrl(url);
    if (direct) return direct;
    let parsed;
    try {
      parsed = new URL(url);
    } catch (_) {
      return '';
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return '';
    }
    const host = parsed.hostname.toLowerCase();
    const pathname = parsed.pathname || '';
    if (host === 'arxiv.org' || host === 'export.arxiv.org') {
      const m = pathname.match(/^\/abs\/([^?#]+)$/i);
      if (m && m[1]) {
        const paperId = m[1].replace(/\/+$/, '');
        if (paperId) {
          return `https://${host}/pdf/${paperId}`;
        }
      }
    }
    if (host === 'openreview.net' && /^\/forum\/?$/i.test(pathname)) {
      const id = parsed.searchParams.get('id');
      if (id) {
        return `https://openreview.net/pdf?id=${encodeURIComponent(id)}`;
      }
    }
    return '';
  }

  async function getSettings() {
    if (!chrome?.runtime?.id) {
      return { ...DEFAULT_SETTINGS, autoTranslateHosts: [], providerProfiles: {} };
    }
    let data;
    try {
      data = await chrome.storage.local.get(SETTINGS_KEY);
    } catch (_) {
      return { ...DEFAULT_SETTINGS, autoTranslateHosts: [], providerProfiles: {} };
    }
    const raw = data[SETTINGS_KEY];
    if (!raw) {
      return { ...DEFAULT_SETTINGS, autoTranslateHosts: [], providerProfiles: {} };
    }
    const ver = raw.settingsSchemaVersion || 1;
    if (ver < CURRENT_SCHEMA_VERSION) {
      let migrated = { ...DEFAULT_SETTINGS, ...raw };
      if (ver < 2) {
        migrated = {
          ...migrated,
          targetLang: raw.targetLang || 'zh-TW',
          displayMode: raw.displayMode === 'bilingual' ? 'replace' : (raw.displayMode || 'replace'),
          translateCodeComments: raw.translateCodeComments ?? true,
          customGlossary: (!raw.customGlossary || raw.customGlossary.includes('过拟合'))
            ? DEFAULT_GLOSSARY
            : raw.customGlossary
        };
      }
      if (ver < 5) {
        migrated.autoTranslate = false;
      } else {
        migrated.autoTranslate = Boolean(raw.autoTranslate);
      }
      migrated.autoTranslateHosts = Array.isArray(raw.autoTranslateHosts)
        ? raw.autoTranslateHosts.map(normalizeHostname).filter(Boolean)
        : [];
      migrated.lazyViewport = raw.lazyViewport ?? true;
      migrated.streamTranslation = raw.streamTranslation ?? true;
      migrated.thinkingEffort = raw.thinkingEffort || 'fastest';
      migrated.typographyMatch = raw.typographyMatch || 'native';
      if (ver < 4) {
        migrated.batchSize = (!raw.batchSize || raw.batchSize === 8 || raw.batchSize === 16 || raw.batchSize === 24)
          ? 20
          : raw.batchSize;
        migrated.maxBatchChars = (!raw.maxBatchChars || raw.maxBatchChars === 1800 || raw.maxBatchChars === 4500 || raw.maxBatchChars === 6500)
          ? 5500
          : raw.maxBatchChars;
      }
      migrated.apiKey = sanitizeApiKey(migrated.apiKey);
      migrated.providerProfiles = normalizeProviderProfiles(raw.providerProfiles, migrated);
      const rawFb = String(raw.fallbackProviderId || '').trim();
      migrated.fallbackProviderId = rawFb === migrated.providerId ? '' : rawFb;
      migrated.settingsSchemaVersion = CURRENT_SCHEMA_VERSION;
      try {
        await chrome.storage.local.set({ [SETTINGS_KEY]: migrated });
      } catch (_) {
        // Ignore persistence error during read-time migration
      }
      return migrated;
    }
    const normalized = {
      ...DEFAULT_SETTINGS,
      ...raw,
      apiKey: sanitizeApiKey(raw.apiKey),
      autoTranslateHosts: Array.isArray(raw.autoTranslateHosts)
        ? raw.autoTranslateHosts.map(normalizeHostname).filter(Boolean)
        : [],
      fallbackProviderId: String(raw.fallbackProviderId || '').trim()
    };
    if (normalized.fallbackProviderId === normalized.providerId) {
      normalized.fallbackProviderId = '';
    }
    normalized.providerProfiles = normalizeProviderProfiles(raw.providerProfiles, normalized);
    return normalized;
  }

  let settingsSaveChain = Promise.resolve();

  // Adds incoming profiles to the saved ones; a profile without a key never erases a saved key.
  function mergeProviderProfiles(saved, incoming) {
    const out = { ...(saved || {}) };
    for (const [pid, prof] of Object.entries(incoming || {})) {
      if (sanitizeApiKey(out[pid]?.apiKey) && !sanitizeApiKey(prof?.apiKey)) continue;
      out[pid] = prof;
    }
    return out;
  }

  function connectionFingerprint(settings) {
    const pick = (p) => [p?.protocol || '', p?.baseUrl || '', p?.apiKey || '', p?.model || ''];
    const profiles = settings?.providerProfiles || {};
    return JSON.stringify([
      settings?.providerId || '',
      pick(settings),
      Object.keys(profiles).sort().map((pid) => [pid, pick(profiles[pid])])
    ]);
  }

  // providerProfiles in `partial` replaces the saved set (the options page deletes profiles that way);
  // sync imports pass mergeProfiles so providers saved only here survive.
  function saveSettings(partial, { mergeProfiles = false } = {}) {
    const run = settingsSaveChain.then(async () => {
      const current = await getSettings();
      const hasExplicitProfiles =
        Boolean(partial) &&
        typeof partial.providerProfiles === 'object' &&
        partial.providerProfiles !== null &&
        !Array.isArray(partial.providerProfiles);
      const baseProfiles = !hasExplicitProfiles
        ? current.providerProfiles
        : mergeProfiles
          ? mergeProviderProfiles(current.providerProfiles, partial.providerProfiles)
          : partial.providerProfiles;
      const next = {
        ...current,
        ...(partial && typeof partial === 'object' ? partial : {}),
        providerProfiles: baseProfiles,
        settingsSchemaVersion: CURRENT_SCHEMA_VERSION
      };
      next.apiKey = sanitizeApiKey(next.apiKey);
      if (Array.isArray(next.autoTranslateHosts)) {
        next.autoTranslateHosts = Array.from(
          new Set(next.autoTranslateHosts.map(normalizeHostname).filter(Boolean))
        );
      } else {
        next.autoTranslateHosts = [];
      }
      next.fallbackProviderId = String(next.fallbackProviderId || '').trim();
      if (next.fallbackProviderId === next.providerId) {
        next.fallbackProviderId = '';
      }
      next.providerProfiles = normalizeProviderProfiles(next.providerProfiles, next);
      // Stamp local connection edits so an older PWA copy cannot win. Callers may pass a whole settings
      // object, so an unchanged syncedAt counts as "none given"; imports bring their own.
      const carriesNewStamp =
        partial?.syncedAt !== undefined && Number(partial.syncedAt || 0) !== Number(current.syncedAt || 0);
      if (!carriesNewStamp && connectionFingerprint(next) !== connectionFingerprint(current)) {
        next.syncedAt = Date.now();
      }
      await chrome.storage.local.set({ [SETTINGS_KEY]: next });
      return next;
    });
    settingsSaveChain = run.catch(() => {});
    return run;
  }

  function hashText(str) {
    // FNV-1a 64-bit split into two 32-bit hashes for very low collision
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

  function normalizeProviderProfiles(rawProfiles, activeSettings = null) {
    const out = {};
    if (rawProfiles && typeof rawProfiles === 'object' && !Array.isArray(rawProfiles)) {
      for (const [id, entry] of Object.entries(rawProfiles)) {
        const pid = String(id || '').trim();
        if (!pid || !entry || typeof entry !== 'object') continue;
        const preset = PROVIDER_PRESETS[pid] || null;
        const cleanEntry = {
          protocol: String(entry.protocol || preset?.protocol || 'openai').trim(),
          baseUrl: String(entry.baseUrl ?? preset?.baseUrl ?? '').trim(),
          apiKey: sanitizeApiKey(entry.apiKey),
          model: String(entry.model ?? preset?.defaultModel ?? '').trim(),
          thinkingEffort: String(entry.thinkingEffort || 'fastest').trim()
        };
        if (isProfileSaved(pid, cleanEntry)) {
          out[pid] = cleanEntry;
        }
      }
    }
    const activeId = String(activeSettings?.providerId || '').trim();
    if (activeId) {
      const preset = PROVIDER_PRESETS[activeId] || null;
      const cleanKey = sanitizeApiKey(activeSettings.apiKey);
      const activeUrl = String(activeSettings.baseUrl ?? preset?.baseUrl ?? '').trim();
      const activeModel = String(activeSettings.model ?? preset?.defaultModel ?? out[activeId]?.model ?? '').trim();
      const candidate = {
        protocol: String(activeSettings.protocol || preset?.protocol || out[activeId]?.protocol || 'openai').trim(),
        baseUrl: activeUrl,
        apiKey: cleanKey,
        model: activeModel,
        thinkingEffort: String(activeSettings.thinkingEffort || out[activeId]?.thinkingEffort || 'fastest').trim()
      };
      if (isProfileSaved(activeId, candidate) || Object.prototype.hasOwnProperty.call(out, activeId)) {
        out[activeId] = candidate;
      }
    }
    return out;
  }

  function isProfileSaved(providerId, profile) {
    if (!profile || typeof profile !== 'object') return false;
    if (sanitizeApiKey(profile.apiKey)) return true;
    const rawUrl = profile.baseUrl !== undefined ? profile.baseUrl : (PROVIDER_PRESETS[providerId]?.baseUrl || '');
    const url = String(rawUrl || '').trim();
    const model = String(profile.model || '').trim();
    if (allowsEmptyApiKey(providerId, url) && url && model) return true;
    return false;
  }

  function isProfileReady(providerId, profile) {
    if (!isProfileSaved(providerId, profile)) return false;
    const rawUrl = profile.baseUrl !== undefined ? profile.baseUrl : (PROVIDER_PRESETS[providerId]?.baseUrl || '');
    const url = String(rawUrl || '').trim();
    const model = String(profile?.model || PROVIDER_PRESETS[providerId]?.defaultModel || '').trim();
    const hasKey = Boolean(sanitizeApiKey(profile?.apiKey));
    return Boolean(model) && (hasKey || allowsEmptyApiKey(providerId, url));
  }

  function listSavedProviders(settings) {
    const profiles = normalizeProviderProfiles(settings?.providerProfiles, settings);
    const activeId = String(settings?.providerId || '').trim();
    const fallbackId = String(settings?.fallbackProviderId || '').trim();
    const seen = new Set();
    const orderedIds = [];
    if (activeId) {
      orderedIds.push(activeId);
      seen.add(activeId);
    }
    for (const presetId of Object.keys(PROVIDER_PRESETS)) {
      if (!seen.has(presetId) && profiles[presetId] && isProfileSaved(presetId, profiles[presetId])) {
        orderedIds.push(presetId);
        seen.add(presetId);
      }
    }
    for (const pid of Object.keys(profiles)) {
      if (!seen.has(pid) && isProfileSaved(pid, profiles[pid])) {
        orderedIds.push(pid);
        seen.add(pid);
      }
    }
    return orderedIds.map((pid) => {
      const preset = PROVIDER_PRESETS[pid] || null;
      const prof = (pid === activeId)
        ? {
            protocol: settings?.protocol || preset?.protocol || 'openai',
            baseUrl: settings?.baseUrl ?? preset?.baseUrl ?? '',
            apiKey: sanitizeApiKey(settings?.apiKey),
            model: settings?.model ?? preset?.defaultModel ?? '',
            thinkingEffort: settings?.thinkingEffort || 'fastest'
          }
        : (profiles[pid] || {});
      const rawUrl = prof.baseUrl !== undefined ? prof.baseUrl : (preset?.baseUrl || '');
      const url = String(rawUrl || '').trim();
      const hasKey = Boolean(sanitizeApiKey(prof.apiKey));
      const local = isLocalEndpoint(url);
      const model = String(prof.model || '').trim();
      const isReady = isProfileReady(pid, { ...prof, baseUrl: url, model });
      return {
        providerId: pid,
        label: preset?.label || pid,
        model,
        protocol: prof.protocol || preset?.protocol || 'openai',
        baseUrl: url,
        hasKey,
        isLocal: local,
        isReady,
        isActive: pid === activeId,
        isFallback: Boolean(fallbackId && pid === fallbackId && pid !== activeId)
      };
    });
  }

  function switchActiveProviderSettings(settings, targetProviderId) {
    const cur = settings && typeof settings === 'object' ? settings : { ...DEFAULT_SETTINGS };
    const targetId = String(targetProviderId || '').trim();
    if (!targetId) return { ...cur };
    const targetPreset = PROVIDER_PRESETS[targetId] || null;
    const nextProfiles = normalizeProviderProfiles(cur.providerProfiles, null);
    const curId = String(cur.providerId || '').trim();
    if (curId) {
      const curPreset = PROVIDER_PRESETS[curId] || null;
      const curKey = sanitizeApiKey(cur.apiKey);
      const curUrl = String(cur.baseUrl ?? curPreset?.baseUrl ?? '').trim();
      const curModel = String(cur.model || '').trim();
      const isNonDefaultModel = Boolean(curModel && curModel !== (curPreset?.defaultModel || ''));
      if (curKey || (allowsEmptyApiKey(curId, curUrl) && curModel) || isNonDefaultModel || Object.prototype.hasOwnProperty.call(nextProfiles, curId)) {
        nextProfiles[curId] = {
          protocol: String(cur.protocol || curPreset?.protocol || 'openai').trim(),
          baseUrl: curUrl,
          apiKey: curKey,
          model: curModel,
          thinkingEffort: String(cur.thinkingEffort || 'fastest').trim()
        };
      }
    }
    const savedTarget = nextProfiles[targetId] || null;
    return {
      ...cur,
      providerId: targetId,
      protocol: savedTarget?.protocol || targetPreset?.protocol || cur.protocol || 'openai',
      baseUrl: savedTarget?.baseUrl || targetPreset?.baseUrl || '',
      apiKey: savedTarget ? sanitizeApiKey(savedTarget.apiKey) : '',
      model: savedTarget?.model || targetPreset?.defaultModel || '',
      thinkingEffort: savedTarget?.thinkingEffort || cur.thinkingEffort || 'fastest',
      providerProfiles: nextProfiles,
      fallbackProviderId: cur.fallbackProviderId === targetId ? '' : String(cur.fallbackProviderId || '')
    };
  }

  function removeProviderProfile(settings, providerId) {
    const cur = settings && typeof settings === 'object' ? settings : { ...DEFAULT_SETTINGS };
    const targetId = String(providerId || '').trim();
    const curId = String(cur.providerId || '').trim();
    const nextProfiles = normalizeProviderProfiles(cur.providerProfiles, cur);
    if (!targetId || targetId === curId) {
      return {
        ...cur,
        providerProfiles: nextProfiles
      };
    }
    delete nextProfiles[targetId];
    return {
      ...cur,
      providerProfiles: nextProfiles,
      fallbackProviderId: cur.fallbackProviderId === targetId ? '' : String(cur.fallbackProviderId || '')
    };
  }

  function resolveFallbackSettings(settings) {
    const fbId = String(settings?.fallbackProviderId || '').trim();
    const curId = String(settings?.providerId || '').trim();
    if (!fbId || fbId === curId) return null;
    const prof = settings?.providerProfiles?.[fbId];
    if (!isProfileReady(fbId, prof)) return null;
    const preset = PROVIDER_PRESETS[fbId] || null;
    return {
      ...settings,
      providerId: fbId,
      protocol: String(prof.protocol || preset?.protocol || 'openai').trim(),
      baseUrl: String(prof.baseUrl || preset?.baseUrl || '').trim(),
      apiKey: sanitizeApiKey(prof.apiKey),
      model: String(prof.model || preset?.defaultModel || '').trim(),
      thinkingEffort: String(prof.thinkingEffort || settings?.thinkingEffort || 'fastest').trim(),
      fallbackProviderId: ''
    };
  }

  function formatApiError(errOrMsg, httpStatus = 0, errorCode = '') {
    const rawMsg = (
      typeof errOrMsg === 'string'
        ? errOrMsg
        : (errOrMsg?.message || String(errOrMsg || ''))
    ).replace(/\s+/g, ' ').trim();
    let status = Number(httpStatus || (typeof errOrMsg === 'object' && errOrMsg?.httpStatus) || 0);
    if (!status && rawMsg) {
      const m = rawMsg.match(/\bHTTP(?:_|\s+)(\d{3})\b/i);
      if (m) status = Number(m[1]);
    }
    const code = String(errorCode || (typeof errOrMsg === 'object' && errOrMsg?.errorCode) || '').trim();

    if (code === 'INVALID_API_KEY_CHARS' || /API Key 格式錯誤|non ISO-8859-1|Invalid header value/i.test(rawMsg)) {
      return {
        shortMsg: 'API Key 格式有誤',
        detailMsg: 'API Key 含有不可見字元或非英文 ASCII 符號，請重新複製純金鑰並儲存',
        rawMsg,
        retryable: false,
        suggestSwitch: true
      };
    }

    if (code === 'NO_API_KEY' || /尚未設定.*API Key/i.test(rawMsg)) {
      return {
        shortMsg: '尚未設定 API Key',
        detailMsg: '尚未設定 API Key，請先填寫金鑰或切換其他已設定的服務商',
        rawMsg,
        retryable: false,
        suggestSwitch: true
      };
    }

    if (code === 'NO_MODEL' || /尚未選擇模型/i.test(rawMsg)) {
      return {
        shortMsg: '尚未選擇模型',
        detailMsg: rawMsg || '尚未選擇模型，請先至設定頁選擇模型',
        rawMsg,
        retryable: false,
        suggestSwitch: false
      };
    }

    // Checked before 401/403, and by text too, because some callers only pass the message on
    if (code === 'LOCAL_FORBIDDEN' || /本機模型服務拒絕了/.test(rawMsg)) {
      return {
        shortMsg: '本機模型拒絕連線',
        detailMsg: rawMsg || '本機模型服務拒絕了擴充功能的請求，請檢查該服務的連線設定',
        rawMsg,
        retryable: false,
        suggestSwitch: true
      };
    }

    if (status === 401 || status === 403 || code === 'AUTH_ERROR' || code === 'HTTP_401' || code === 'HTTP_403') {
      const displayStatus = status || (code === 'HTTP_403' ? 403 : 401);
      return {
        shortMsg: 'API Key 驗證失敗',
        detailMsg: `API Key 無效或無存取權限（HTTP ${displayStatus}），請檢查金鑰設定`,
        rawMsg,
        retryable: false,
        suggestSwitch: true
      };
    }

    if (status === 404 || code === 'HTTP_404') {
      return {
        shortMsg: '模型不存在 (404)',
        detailMsg: '找不到指定模型（HTTP 404），請至設定重新取得模型清單',
        rawMsg,
        retryable: false,
        suggestSwitch: true
      };
    }

    if (
      status === 429 ||
      code === 'QUOTA_EXCEEDED' ||
      code === 'RATE_LIMITED' ||
      code === 'RATE_LIMIT' ||
      /rate limit|PerDay|RequestsPerDay|GenerateRequestsPerDay/i.test(rawMsg)
    ) {
      if (
        code === 'QUOTA_EXCEEDED' ||
        /PerDay|RequestsPerDay|GenerateRequestsPerDay|每日.*額度|配額上限|額度已用盡|配額為 0|quota/i.test(rawMsg)
      ) {
        return {
          shortMsg: '每日額度已用盡 (429)',
          detailMsg: '已達此服務商配額上限（HTTP 429），建議切換其他服務商或模型',
          rawMsg,
          retryable: false,
          suggestSwitch: true
        };
      }
      return {
        shortMsg: '請求過頻 (429)',
        detailMsg: 'API 請求頻率達上限（HTTP 429），請稍候重試或切換服務商',
        rawMsg,
        retryable: true,
        suggestSwitch: true
      };
    }

    const noExplicitStatusOrOverload = !status || status === 503 || status === 529;
    if (
      status === 503 ||
      status === 529 ||
      code === 'OVERLOADED' ||
      (noExplicitStatusOrOverload && /high demand|overloaded|UNAVAILABLE|capacity|temporarily unavailable/i.test(rawMsg))
    ) {
      const displayStatus = status === 529 ? 529 : 503;
      return {
        shortMsg: `模型尖峰過載 (${displayStatus})`,
        detailMsg: `目前模型流量過載（HTTP ${displayStatus}），可重試或立即切換其他服務商`,
        rawMsg,
        retryable: true,
        suggestSwitch: true
      };
    }

    if (status === 500 || status === 502 || status === 504 || code === 'SERVER_ERROR') {
      const displayStatus = status || 500;
      return {
        shortMsg: `服務暫時異常 (${displayStatus})`,
        detailMsg: `AI 服務端暫時異常（HTTP ${displayStatus}），可重試或切換服務商`,
        rawMsg,
        retryable: true,
        suggestSwitch: true
      };
    }

    if (code === 'TIMEOUT' || code === 'NETWORK_ERROR' || /timeout|timed out|逾時|failed to fetch|networkerror|load failed/i.test(rawMsg)) {
      return {
        shortMsg: '連線逾時或網路異常',
        detailMsg: rawMsg || '請求逾時或網路連線失敗，可重試或切換其他服務商',
        rawMsg,
        retryable: true,
        suggestSwitch: true
      };
    }

    const fallbackShort = rawMsg
      ? (rawMsg.length > 22 ? `${rawMsg.slice(0, 21)}…` : rawMsg)
      : '翻譯失敗';
    const fallbackDetail = rawMsg
      ? (rawMsg.length > 90 ? `${rawMsg.slice(0, 89)}…` : rawMsg)
      : '翻譯失敗，請稍後重試或切換服務商';
    return {
      shortMsg: fallbackShort,
      detailMsg: fallbackDetail,
      rawMsg,
      retryable: true,
      suggestSwitch: true
    };
  }

  globalThis.KCTConfig = {
    PROVIDER_PRESETS,
    TARGET_LANGUAGES,
    DEFAULT_GLOSSARY,
    DEFAULT_SETTINGS,
    SETTINGS_KEY,
    CACHE_KEY,
    resolveTargetLanguage,
    normalizeOpenAIEndpoint,
    normalizeGeminiEndpoint,
    resolveEndpoint,
    resolveStreamEndpoint,
    resolveThinkingConfig,
    normalizeHostname,
    isHostWhitelisted,
    toggleHostWhitelist,
    isInjectableUrl,
    isFileUrl,
    isFilePdfUrl,
    isRemotePdfUrl,
    isPdfUrl,
    extractGoogleDriveFileId,
    resolvePdfSourceUrl,
    resolveAssociatedPdfUrl,
    isAzureOpenAIEndpoint,
    buildListModelsUrl,
    parseListModelsResponse,
    normalizeAnthropicEndpoint,
    buildProviderAuthHeaders,
    resolveAnthropicEffort,
    buildAnthropicMessagesBody,
    extractAnthropicText,
    extractAnthropicStreamDelta,
    isLocalEndpoint,
    allowsEmptyApiKey,
    getMaxParallelRequests,
    noteRequest,
    noteRateLimit,
    parseRetryDelayMs,
    getRateLimitWaitMs,
    importRateLimits,
    loadRateLimits,
    rememberRateLimit,
    planBatchCount,
    translateInParallel,
    getFastRequestOptions,
    tuneRequestBody,
    relaxRequestBody,
    describeLocalForbidden,
    sanitizeApiKey,
    validateApiKey,
    normalizeProviderProfiles,
    isProfileSaved,
    isProfileReady,
    listSavedProviders,
    switchActiveProviderSettings,
    removeProviderProfile,
    resolveFallbackSettings,
    formatApiError,
    getSettings,
    saveSettings,
    hashText
  };
})();

(() => {
  if (globalThis.KCTSiteAnalyzer) return;

  const BLOCK_SELECTOR = 'h1, h2, h3, h4, h5, h6, p, li, blockquote, td, th, figcaption, summary, dt, dd';

  const SKIP_ANCESTOR_SELECTOR = [
    '[data-kct-ui]',
    '[translate="no"]',
    '.notranslate',
    'pre',
    'code',
    'kbd',
    'samp',
    'var',
    'textarea',
    'input',
    'select',
    'option',
    'svg',
    'canvas',
    'script',
    'style',
    'noscript',
    '.CodeMirror',
    '.cm-editor',
    '.monaco-editor',
    '.blob-code',
    '.react-code-lines',
    '.jp-CodeCell .jp-InputArea',
    '.jp-InputPrompt',
    '.jp-CodeMirrorEditor',
    '.jp-OutputArea-prompt',
    '.jp-CodeCell .jp-OutputArea-output',
    '.jp-OutputArea-executeResult',
    '.output_result',
    '.output_subarea',
    '.katex',
    '.MathJax',
    'mjx-container',
    'table.dataframe',
    '.dataframe',
    '.material-icons',
    '.material-icons-outlined',
    '.material-symbols-outlined',
    '.material-symbols-rounded',
    '.google-symbols',
    '.anchor-link',
    '.jp-InternalAnchorLink',
    '[contenteditable]:not([contenteditable="false"])'
  ].join(', ');

  const NO_TRANSLATE_HINTS = ['[translate="no"]', '.notranslate'];

  // SPAs put translate="no" / .notranslate on <html> or <body> to stop the browser's automatic
  // translation. The reader asked for this translation, so there (and only there) the hint is ignored.
  function matchesSkipRule(el, selector) {
    if (!el.matches(selector)) return false;
    if (el !== document.documentElement && el !== document.body) return true;
    return el.matches(selector.split(', ').filter((part) => !NO_TRANSLATE_HINTS.includes(part)).join(', '));
  }

  function isInsideSkippedAncestor(el) {
    let hit = el.closest(SKIP_ANCESTOR_SELECTOR);
    while (hit && !matchesSkipRule(hit, SKIP_ANCESTOR_SELECTOR)) {
      hit = hit.parentElement ? hit.parentElement.closest(SKIP_ANCESTOR_SELECTOR) : null;
    }
    return Boolean(hit);
  }

  const NAV_EXCLUDE_SELECTOR = [
    'nav',
    'footer',
    'aside',
    '[role="navigation"]',
    '[role="banner"]',
    '[role="complementary"]',
    '[role="contentinfo"]',
    '[role="tablist"]',
    'button'
  ].join(', ');

  const LESSON_CELL_SELECTOR = [
    '.jp-RenderedHTMLCommon',
    '.jp-MarkdownOutput',
    '.rendered_html',
    '.text_cell_render',
    '.markdown-converter__text--rendered'
  ].join(', ');

  const COURSE_CONTAINER_SELECTOR = [
    LESSON_CELL_SELECTOR,
    'main',
    'article',
    '[role="main"]'
  ].join(', ');

  const SEMANTIC_ROOT_SELECTOR = [
    LESSON_CELL_SELECTOR,
    'article',
    'main',
    '[role="main"]',
    '.markdown-body',
    '.rst-content',
    '.wy-nav-content',
    '.md-content',
    '.vp-doc',
    '.theme-doc-markdown',
    '.prose',
    '.post-content',
    '.article-content',
    '.entry-content',
    '#mw-content-text',
    '[itemprop="articleBody"]'
  ].join(', ');

  const INLINE_PROTECT_SELECTOR = 'code, kbd, var, .katex, .MathJax, mjx-container, math, .mwe-math-element, sup.reference';

  const COOKIE_CONSENT_EXCLUDE_SELECTOR = '.cky-consent-container, .cky-modal, .cky-consent-bar, .cky-preference-center, [data-cky-tag], #onetrust-consent-sdk, #onetrust-banner-sdk, #CybotCookiebotDialog, .qc-cmp2-container, #didomi-host, [class*="cookie-banner" i], [class*="cookie-consent" i], [id*="cookie-banner" i], [id*="cookie-consent" i]';

  const VISIBLE_OVERLAY_SELECTOR = 'dialog[open], [role="dialog"], [role="alertdialog"], [aria-modal="true"], .ui.modal.visible, .ui.modal.active, .ui.popup.visible, .introjs-tooltip';

  const ARIA_GRID_CELL_SELECTOR = '[role="gridcell"], [role="cell"], [role="columnheader"], [role="rowheader"]';

  const COPY_BUTTON_SELECTOR = 'button[class*="copy" i], button[aria-label*="copy" i], button[title*="copy" i]';

  const SHADOW_SKIP_SELECTOR = '[data-kct-ui], script, style, svg, pre, code, noscript, template, iframe, .cm-editor, .CodeMirror, .monaco-editor';

  const PROSE_TAGS = new Set(['P', 'LI', 'BLOCKQUOTE', 'DD', 'FIGCAPTION']);

  const LEAF_CANDIDATE_TAGS = new Set(['DIV', 'SPAN', 'A', 'LABEL', 'BUTTON']);

  const CHILD_BLOCK_SELECTOR = 'p, h1, h2, h3, h4, h5, h6, li, ul, ol, blockquote, table, td, th, section, article, main, nav, aside, header, footer, form, div, pre, hr, iframe, figure, figcaption, details, summary, dl, dt, dd, fieldset, dialog';

  const LEAF_FORBIDDEN_DESCENDANT_SELECTOR = 'button, input, select, textarea, img, picture, video, audio, canvas, svg, [role="button"], [role="checkbox"], [role="radio"], [role="switch"], [contenteditable]:not([contenteditable="false"]), .material-icons, .material-icons-outlined, .material-symbols-outlined, .material-symbols-rounded, .google-symbols';

  const LEAF_UI_CONTROL_SELECTOR = 'button, [role="button"], [role="menu"], [role="menuitem"], [role="tab"], time, [datetime]';

  const PURE_METADATA_REGEX = /^(?:@\w+|\d[\d,.]*\s*(?:k|m|b|views?|likes?|replies?|comments?|points?|hours?|mins?|minutes?|days?|weeks?|months?|years?|ago|entries|teams|votes?)?)$/i;

  const TECH_TITLE_REGEX = /\b(machine learning|deep learning|neural network|llm|transformer|python|pytorch|tensorflow|pandas|scikit|sklearn|kaggle|dataset|algorithm|gradient|xgboost|lightgbm|regression|classification|reinforcement learning|data science|jupyter|notebook|api|sdk|typescript|javascript|kubernetes|docker)\b/i;

  function isTopFrame() {
    try {
      return window === window.top;
    } catch (_) {
      return false;
    }
  }

  function isElementVisible(el) {
    if (!el || !el.isConnected) return false;
    if (el.closest('[hidden], .sr-only, [aria-hidden="true"]')) return false;
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    return true;
  }

  // Blocks with text that were display:none / hidden during the last scan (tab panels, accordions).
  const MAX_HIDDEN_SKIPPED = 300;
  const hiddenSkipped = new Set();

  function noteHiddenBlock(el) {
    if (hiddenSkipped.size < MAX_HIDDEN_SKIPPED && LETTER_RE.test(el.textContent || '')) hiddenSkipped.add(el);
  }

  function resetHiddenSkipped() {
    hiddenSkipped.clear();
  }

  function hasRevealedContent() {
    for (const el of hiddenSkipped) {
      if (el.isConnected && isElementVisible(el) && el.getClientRects().length > 0) return true;
    }
    return false;
  }

  const CONTENT_CONTAINER_SELECTOR = 'article, main, [role="main"], .markdown-body, .prose, .sl-markdown-content, .rst-content, .md-content, .vp-doc, .theme-doc-markdown, .post-content, .article-content, .entry-content';
  const CHROME_ASIDE_ROLE_RE = /^(?:navigation|complementary|banner|contentinfo|tablist)$/;
  const CHROME_ASIDE_NAME_RE = /side-?bar|side-?nav|toc\b|table-of-contents|related|recommend|promo|advert|sponsor|newsletter|subscribe|menu|\bads?\b/i;

  // <aside class="note"> inside an article is a callout (Note, Caution), not page chrome.
  function isContentAside(el) {
    if (el.tagName !== 'ASIDE' || CHROME_ASIDE_ROLE_RE.test(el.getAttribute('role') || '')) return false;
    if (CHROME_ASIDE_NAME_RE.test(`${el.getAttribute('class') || ''} ${el.id || ''}`)) return false;
    if (!el.parentElement?.closest(CONTENT_CONTAINER_SELECTOR) || el.querySelector('nav, [role="navigation"]')) return false;
    return plainLinkRatio(el) <= 0.5;
  }

  function plainLinkRatio(el) {
    const lengthOf = (node) => String(node.textContent || '').replace(/\s+/g, ' ').trim().length;
    let linkLen = 0;
    for (const a of el.querySelectorAll('a')) linkLen += lengthOf(a);
    return linkLen / Math.max(1, lengthOf(el));
  }

  function isInsideExcludedChrome(el) {
    let chrome = el.closest(NAV_EXCLUDE_SELECTOR);
    while (chrome && isContentAside(chrome)) {
      chrome = chrome.parentElement ? chrome.parentElement.closest(NAV_EXCLUDE_SELECTOR) : null;
    }
    if (chrome) return true;
    const hdr = el.closest('header');
    if (hdr) {
      // Allow <article><header><h1>...</h1></header></article> while excluding top site navbars
      const insideContent = Boolean(hdr.closest('article, main, [role="main"]'));
      const isSiteBanner = hdr.getAttribute('role') === 'banner' || Boolean(hdr.querySelector('nav'));
      if (!insideContent || isSiteBanner) return true;
    }
    return false;
  }

  function extractMicroTitle() {
    const docTitle = String(document.title || '').replace(/\s+/g, ' ').trim();
    const h1El = document.querySelector('main h1, article h1, h1');
    const h1Text = h1El ? String(h1El.textContent || '').replace(/\s+/g, ' ').replace(/\s*¶\s*$/, '').trim() : '';

    let combined = docTitle;
    if (h1Text) {
      const probe = h1Text.slice(0, 24).toLowerCase();
      if (!docTitle) {
        combined = h1Text;
      } else if (!docTitle.toLowerCase().includes(probe)) {
        combined = `${h1Text} — ${docTitle}`;
      }
    }
    return combined.slice(0, 120);
  }

  function classifyPage() {
    const host = String(location.hostname || '').toLowerCase();
    const title = extractMicroTitle();
    const hasCodeWidgets = Boolean(
      document.querySelector('pre, .cm-editor, .CodeMirror, .monaco-editor, .jp-Cell')
    );
    const useTechGlossary = Boolean(
      hasCodeWidgets ||
      document.querySelector('.katex, .MathJax, mjx-container, .markdown-body') ||
      TECH_TITLE_REGEX.test(title)
    );

    return {
      pageType: 'universal',
      hasCodeWidgets,
      title,
      host,
      useTechGlossary
    };
  }

  function dedupeTopmost(nodes) {
    const set = new Set(nodes);
    return nodes.filter((node) => {
      for (let cur = node.parentElement; cur; cur = cur.parentElement) {
        if (set.has(cur)) return false;
      }
      return true;
    });
  }

  function scoreReadabilityContainer(el) {
    if (!el || !isElementVisible(el)) return { score: 0, textLen: 0, linkRatio: 1 };
    const blocks = el.querySelectorAll('p, li, h1, h2, h3, h4, h5, h6, blockquote, dd, figcaption');
    let textLen = 0;
    let linkLen = 0;
    let pCount = 0;

    for (const b of blocks) {
      if (b.closest('[data-kct-ui], nav, footer, aside, [role="navigation"], [role="banner"], [role="complementary"], pre, code, script, style')) {
        continue;
      }
      const txt = String(b.textContent || '').replace(/\s+/g, ' ').trim();
      if (txt.length < 4) continue;
      textLen += txt.length;
      if (b.tagName === 'P' && txt.length >= 25) pCount += 1;

      const links = b.querySelectorAll('a');
      for (const a of links) {
        linkLen += String(a.textContent || '').replace(/\s+/g, ' ').trim().length;
      }
    }

    // Modern SPA fallback: when semantic containers use div/span instead of <p>
    if (textLen < 30) {
      let sampled = 0;
      const leaves = el.querySelectorAll('div, span');
      for (const node of leaves) {
        if (sampled >= 80) break;
        if (node.querySelector('div, p, li, nav, footer, aside, header')) continue;
        if (node.closest('[data-kct-ui], nav, footer, aside, [role="navigation"], [role="banner"], [role="complementary"], pre, code, script, style, button')) {
          continue;
        }
        const txt = String(node.textContent || '').replace(/\s+/g, ' ').trim();
        if (txt.length < 12 || PURE_METADATA_REGEX.test(txt)) continue;
        textLen += txt.length;
        sampled += 1;
        if (node.closest('a')) linkLen += txt.length;
      }
    }

    if (textLen < 30) {
      return { score: textLen * 0.1, textLen, linkRatio: 1 };
    }

    const linkRatio = Math.min(1, linkLen / textLen);
    let score = textLen + pCount * 40;
    if (linkRatio > 0.55) {
      score *= Math.max(0.05, 1 - linkRatio);
    }

    if (
      el.tagName === 'ARTICLE' ||
      el.id === 'mw-content-text' ||
      el.matches('.markdown-body, .rst-content, .post-content, .article-content, .entry-content, .vp-doc, .theme-doc-markdown, [itemprop="articleBody"]')
    ) {
      score *= 1.25;
    }

    return { score, textLen, linkRatio };
  }

  function findVisibleOverlayRoots() {
    const overlays = [];
    const candidates = document.querySelectorAll(VISIBLE_OVERLAY_SELECTOR);
    for (const el of candidates) {
      if (!isElementVisible(el)) continue;
      if (el.closest('[data-kct-ui]')) continue;
      if (el.matches(COOKIE_CONSENT_EXCLUDE_SELECTOR) || el.closest(COOKIE_CONSENT_EXCLUDE_SELECTOR)) {
        continue;
      }
      if (typeof el.getBoundingClientRect === 'function') {
        const rect = el.getBoundingClientRect();
        if ((rect.width > 0 || rect.height > 0) && (rect.width < 20 || rect.height < 16)) {
          continue;
        }
      }
      overlays.push(el);
    }
    return dedupeTopmost(overlays);
  }

  function withVisibleOverlays(baseRoots) {
    const overlays = findVisibleOverlayRoots();
    if (overlays.length === 0) return baseRoots;
    return dedupeTopmost([...baseRoots, ...overlays]);
  }

  const SEMANTIC_CLASS_SELECTORS = SEMANTIC_ROOT_SELECTOR.split(', ').filter((part) => /^\.[\w-]+$/.test(part));
  const SIDEBAR_SELECTOR = '[class*="sidebar" i], [id*="sidebar" i]';

  // Containers of one kind hold the same kind of content (replies of a thread, sections of a page).
  function containerKind(el) {
    const cls = SEMANTIC_CLASS_SELECTORS.find((sel) => el.matches(sel)) || String(el.getAttribute('class') || '').trim();
    if (cls) return `${el.tagName} ${cls}`;
    return el.tagName === 'SECTION' ? 'SECTION' : '';
  }

  // Candidates of the same kind as a winner belong to the content however short they are.
  function addSameKindContainers(winners, candidates) {
    const kinds = new Set(winners.map(containerKind).filter(Boolean));
    if (kinds.size === 0) return winners;
    const taken = new Set(winners);
    for (const winner of winners) {
      for (let cur = winner.parentElement; cur; cur = cur.parentElement) taken.add(cur);
    }
    const added = candidates.filter((node) => (
      !taken.has(node) &&
      (kinds.has(containerKind(node)) || (node.tagName === 'SECTION' && kinds.has('SECTION'))) &&
      isElementVisible(node) &&
      !node.closest(SIDEBAR_SELECTOR) &&
      LETTER_RE.test(node.textContent || '') &&
      plainLinkRatio(node) <= 0.55
    ));
    return [...winners, ...added];
  }

  const INLINE_TEXT_TAGS = new Set([
    'A', 'ABBR', 'B', 'BDI', 'BDO', 'CITE', 'CODE', 'DEL', 'DFN', 'EM', 'FONT', 'I', 'INS', 'KBD', 'MARK', 'Q', 'S',
    'SMALL', 'SPAN', 'STRONG', 'SUB', 'SUP', 'TIME', 'TT', 'U', 'VAR', 'WBR'
  ]);
  const MAX_UNCOVERED_BLOCKS = 600;

  function isSentenceLike(text) {
    const clean = text.replace(/\s+/g, ' ').trim();
    if ((clean.match(/[\p{Script=Han}\u3040-\u30ff\uac00-\ud7af]/gu) || []).length >= 10) return true;
    return clean.length >= 24 && clean.split(' ').filter((word) => /\p{L}{2}/u.test(word)).length >= 4;
  }

  const MENU_CLASS_RE = /(?:^|[\s_-])(?:menu|nav|navbar|breadcrumbs?|toolbar|pagination|share|social)(?:$|[\s_-])/i;

  function isOutsideContent(el) {
    return HARD_OUT_TAGS.has(el.tagName) || MENU_CLASS_RE.test(el.getAttribute('class') || '') ||
      (matchesSkipRule(el, HARD_OUT_ATTR_SELECTOR) && !isClickableCard(el)) ||
      matchesSkipRule(el, SKIP_ANCESTOR_SELECTOR) ||
      el.matches(SIDEBAR_SELECTOR) || el.matches(COOKIE_CONSENT_EXCLUDE_SELECTOR) ||
      el.matches(VISIBLE_OVERLAY_SELECTOR) || isExcludedChromeElement(el);
  }

  // The scoring below picks the main article. Sentences elsewhere on the page (headlines in another
  // list, short comments, an abstract beside the text) are content too, unless they sit in page chrome.
  function withUncoveredText(roots) {
    if (!document.body || roots.includes(document.body)) return roots;
    const taken = new Set(roots);
    const found = new Set();
    const consider = (block) => {
      while (block && block !== document.body && INLINE_TEXT_TAGS.has(block.tagName)) block = block.parentElement;
      if (!block || block === document.body || found.has(block)) return;
      if (!isSentenceLike(block.textContent || '')) return;
      if (roots.some((root) => block.contains(root)) || !isElementVisible(block)) return;
      found.add(block);
    };
    const visit = (el) => {
      let hasText = false;
      for (const child of el.childNodes) {
        if (found.size >= MAX_UNCOVERED_BLOCKS) return;
        if (child.nodeType === Node.TEXT_NODE) {
          hasText = hasText || /\S/.test(child.nodeValue || '');
        } else if (child.nodeType === Node.ELEMENT_NODE && !taken.has(child) && !isOutsideContent(child)) {
          visit(child);
        }
      }
      if (hasText) consider(el);
    };
    visit(document.body);
    return found.size > 0 ? dedupeTopmost([...roots, ...found]) : roots;
  }

  function findContentRoots(scope) {
    const roots = findMainContentRoots(scope);
    return scope === 'all' || roots.length === 0 ? roots : withUncoveredText(roots);
  }

  function findMainContentRoots(scope) {
    if (scope === 'all') {
      return [document.body].filter(Boolean);
    }

    // Generic interactive IDE shell skip: cells live inside the editor's embedded iframe
    if (isTopFrame() && document.querySelector('[data-testid="notebook-editor-render-tid"]')) {
      return [];
    }

    // Dedicated multi-page document viewer containers (e.g. Google Drive PDF Viewer)
    const gdrivePages = Array.from(document.querySelectorAll('.ndfHFb-c4YZDc-cYSp0e-DARUcf'));
    if (gdrivePages.length > 0) {
      return [document.body];
    }
    const gdrivePdfRoot = document.querySelector(
      '.ndfHFb-c4YZDc-cYSp0e-DARUcf-gSKZZ, .ndfHFb-c4YZDc-cYSp0e-s2gQvd'
    );
    if (gdrivePdfRoot && isElementVisible(gdrivePdfRoot)) {
      return [document.body];
    }

    // Dedicated embedded rendered-cell containers (e.g. Jupyter / Notebook outputs)
    const cells = Array.from(document.querySelectorAll(LESSON_CELL_SELECTOR)).filter(
      (node) => isElementVisible(node) && !node.closest('[data-testid="notebook-editor-render-tid"]')
    );
    if (cells.length > 0) {
      const dedupedCells = dedupeTopmost(cells);
      const h1 = document.querySelector('main h1');
      if (h1 && isElementVisible(h1) && !dedupedCells.some((c) => c.contains(h1))) {
        return withVisibleOverlays([h1, ...dedupedCells]);
      }
      return withVisibleOverlays(dedupedCells);
    }

    // Universal main-content detection via semantic containers + Readability scoring
    const semanticNodes = Array.from(document.querySelectorAll(SEMANTIC_ROOT_SELECTOR)).filter(
      (node) =>
        (isElementVisible(node) || noteHiddenBlock(node)) &&
        !node.matches(COOKIE_CONSENT_EXCLUDE_SELECTOR) &&
        !node.matches(VISIBLE_OVERLAY_SELECTOR) &&
        !node.closest(COOKIE_CONSENT_EXCLUDE_SELECTOR) &&
        !node.closest(VISIBLE_OVERLAY_SELECTOR) &&
        !node.closest('[data-kct-ui], [data-testid="notebook-editor-render-tid"], nav, footer, aside, [role="navigation"], [role="complementary"]')
    );

    if (semanticNodes.length > 0) {
      const scored = semanticNodes
        .map((node) => ({ node, ...scoreReadabilityContainer(node) }))
        .filter((item) => item.score >= 30);

      if (scored.length > 0) {
        // Prefer tighter inner semantic containers (e.g. <article> inside <main>) when they capture main content cleanly
        const refined = scored.filter((outer) => {
          const betterInner = scored.some((inner) => (
            inner !== outer &&
            outer.node.contains(inner.node) &&
            inner.textLen >= outer.textLen * 0.65 &&
            inner.linkRatio <= outer.linkRatio + 0.08
          ));
          return !betterInner;
        });

        const maxScore = Math.max(...refined.map((x) => x.score));
        const winners = addSameKindContainers(
          refined.filter((x) => x.score >= Math.max(40, maxScore * 0.25)).map((x) => x.node),
          semanticNodes
        );

        // Preserve sibling <article>/<section> panels on multi-panel hub pages (e.g. Documentation / Operators next to Courses),
        // stepping out of single-child layout wrapper <div>s up to 2 levels.
        const hubContainers = new Set();
        for (const w of winners) {
          if ((w.tagName === 'ARTICLE' || w.tagName === 'SECTION') && w.parentElement) {
            let container = w.parentElement;
            for (let hops = 0; hops < 2; hops++) {
              if (
                container.tagName === 'DIV' &&
                container.children.length <= 1 &&
                container.parentElement &&
                container.parentElement !== document.body &&
                container.parentElement !== document.documentElement
              ) {
                container = container.parentElement;
              } else {
                break;
              }
            }
            if (container !== document.body && container !== document.documentElement) {
              hubContainers.add(container);
            }
          }
        }
        if (hubContainers.size > 0) {
          const winnerSet = new Set(winners);
          for (const containerEl of hubContainers) {
            const candidatePanels = containerEl.querySelectorAll('article, section');
            for (const child of candidatePanels) {
              if (winnerSet.has(child)) continue;
              if (winners.some((w) => w.contains(child) || child.contains(w))) continue;
              if (!isElementVisible(child)) continue;
              if (
                child.matches(COOKIE_CONSENT_EXCLUDE_SELECTOR) ||
                child.closest(COOKIE_CONSENT_EXCLUDE_SELECTOR) ||
                child.matches(SIDEBAR_SELECTOR) ||
                child.closest('[data-kct-ui], [data-testid="notebook-editor-render-tid"], nav, footer, aside, [role="navigation"], [role="complementary"]')
              ) {
                continue;
              }
              const siblingStat = scoreReadabilityContainer(child);
              const siblingRawLen = String(child.textContent || '').replace(/\s+/g, ' ').trim().length;
              if (siblingStat.score >= 10 || siblingStat.textLen >= 30 || siblingRawLen >= 16) {
                winners.push(child);
                winnerSet.add(child);
              }
            }
          }
        }

        const dedupedWinners = dedupeTopmost(winners);
        if (dedupedWinners.length > 0) {
          const topH1 = document.querySelector('#firstHeading, main h1, article h1, [role="main"] h1, h1[class*="hero" i], h2[class*="hero" i]');
          if (topH1 && isElementVisible(topH1) && !dedupedWinners.some((w) => w.contains(topH1))) {
            return withVisibleOverlays([topH1, ...dedupedWinners]);
          }
          return withVisibleOverlays(dedupedWinners);
        }
      }
    }

    // Readability fallback on div/section containers for non-semantic layouts
    if (document.body) {
      const rawCandidates = [];
      const seenParents = new Set();
      let bodyTextLen = 0; // prose placed directly in <body>
      const paragraphs = document.querySelectorAll('p, blockquote');
      for (const p of paragraphs) {
        if (
          p.closest('[data-kct-ui], nav, header, footer, aside, [role="navigation"], [role="banner"], [role="complementary"], dialog, [role="dialog"], [role="alertdialog"], [aria-modal="true"]') ||
          p.closest(COOKIE_CONSENT_EXCLUDE_SELECTOR) ||
          p.closest(VISIBLE_OVERLAY_SELECTOR)
        ) {
          continue;
        }
        const parent = p.parentElement;
        if (parent === document.body && isElementVisible(p)) {
          bodyTextLen += String(p.textContent || '').replace(/\s+/g, ' ').trim().length;
        }
        if (!parent || parent === document.body || seenParents.has(parent)) continue;
        seenParents.add(parent);
        if (isElementVisible(parent)) rawCandidates.push(parent);
        else noteHiddenBlock(parent);
      }

      if (rawCandidates.length > 0) {
        const scoredFallback = rawCandidates
          .slice(0, 60)
          .map((node) => ({ node, ...scoreReadabilityContainer(node) }))
          .filter((x) => x.score >= 120 && x.linkRatio <= 0.55)
          .sort((a, b) => b.score - a.score);

        if (scoredFallback.length > 0) {
          const topScore = scoredFallback[0].score;
          if (bodyTextLen >= Math.max(120, topScore * 0.25)) {
            return withVisibleOverlays([document.body]);
          }
          const selectedItems = scoredFallback.filter((x) => x.score >= topScore * 0.35);
          const deduped = dedupeTopmost(addSameKindContainers(selectedItems.map((x) => x.node), rawCandidates));
          if (deduped.length > 0) {
            const selectedTextLen = selectedItems
              .filter((x) => deduped.includes(x.node))
              .reduce((sum, x) => sum + x.textLen, 0);
            if (
              selectedTextLen < 400 &&
              document.querySelector('[role="grid"], [role="table"], .ReactTable, table, .monaco-editor')
            ) {
              return [document.body];
            }
            const title = Array.from(document.querySelectorAll('h1')).find((h1) => (
              isElementVisible(h1) &&
              !isInsideExcludedChrome(h1) &&
              !h1.closest(COOKIE_CONSENT_EXCLUDE_SELECTOR) &&
              !h1.closest(VISIBLE_OVERLAY_SELECTOR)
            ));
            if (title && !deduped.some((node) => node.contains(title))) {
              return withVisibleOverlays([title, ...deduped]);
            }
            return withVisibleOverlays(deduped);
          }
        }
      }

      return [document.body];
    }

    return [];
  }

  function queryAllDeep(root, selector, depth = 0) {
    const results = [];
    if (!root || depth > 5) return results;

    if (root.nodeType === Node.ELEMENT_NODE) {
      if (root.matches(SHADOW_SKIP_SELECTOR)) return results;
      if (root.matches(selector)) {
        results.push(root);
      }
    }

    try {
      const directMatches = root.querySelectorAll(selector);
      for (const el of directMatches) {
        results.push(el);
      }
    } catch (_) {
      return results;
    }

    if (depth >= 5) return results;

    // Traverse open shadowRoot hosts without entering skipped subtrees
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, {
      acceptNode(node) {
        if (node.matches && node.matches(SHADOW_SKIP_SELECTOR)) {
          return NodeFilter.FILTER_REJECT;
        }
        return NodeFilter.FILTER_ACCEPT;
      }
    });

    let current;
    while ((current = walker.nextNode())) {
      if (current.shadowRoot) {
        const nested = queryAllDeep(current.shadowRoot, selector, depth + 1);
        for (const item of nested) {
          results.push(item);
        }
      }
    }

    return results;
  }

  function isStandaloneCodeOrFormulaExpression(text) {
    const clean = String(text || '').trim();
    if (!clean || !/^[\x00-\x7F]+$/.test(clean)) return false;

    if (/^[\s0-9+\-*/^=<>()[\]{}.,:;!?|~&%$#@]+$/.test(clean)) {
      return true;
    }
    if (/[+\-*/^=<>]/.test(clean) && !/[a-zA-Z]{3,}/.test(clean)) {
      return true;
    }

    let stripped = clean;
    let callCount = 0;
    for (let pass = 0; pass < 4; pass++) {
      const next = stripped.replace(/\b[a-zA-Z_][a-zA-Z0-9_]*\([^()]*\)/g, () => {
        callCount += 1;
        return ' ';
      });
      if (next === stripped) break;
      stripped = next;
    }

    if (callCount > 0 && !/[a-zA-Z]{3,}/.test(stripped)) {
      return true;
    }

    return false;
  }

  // Characters that exist in only one of the two scripts, in matching order. Characters that are also
  // legitimate in the other script (后, 里, 面, 干, 台, 只, 于, 几, 云 …) are left out on purpose.
  const SIMPLIFIED_ONLY = '这们时会对说动过还问开关见长门风飞东车书习实现发应该让认识语请读谁调谢设计议论证评译试话详误记许访诉词诗项顺须预领题颜额显驱验龙网络线级红约纯纸组织细终经结给绝统继续维综缓编缩总虑惯愿闭间闻阅队阳阴阶际陈险随难静韩页顾饭饮馆驾骑鸡麦热爱状独环电画疗监盖盘码础确积称稳竞笔筛简类紧纪纳纵练绍绘罗职联脑节艺药营蓝虽补装览觉规视订讲诺贝负财责败货质购费资赛赢趋转轮软轻载较输边达迁运进远违连迟适选递逻遗释钟钱链销锁错镜锋针阵断据储库执护报择换损摄务劳势单历压县参双变叙号员团国图圆场块坏墙处备头夹奖妇妈孙宁宝审宽导将尔层岁岛币师带帮广庆废异弃张弹归录彻态恋恶悬惊战户扩扫扬扰抢担拟拥挡';
  const TRADITIONAL_ONLY = '這們時會對說動過還問開關見長門風飛東車書習實現發應該讓認識語請讀誰調謝設計議論證評譯試話詳誤記許訪訴詞詩項順須預領題顏額顯驅驗龍網絡線級紅約純紙組織細終經結給絕統繼續維綜緩編縮總慮慣願閉間聞閱隊陽陰階際陳險隨難靜韓頁顧飯飲館駕騎雞麥熱愛狀獨環電畫療監蓋盤碼礎確積稱穩競筆篩簡類緊紀納縱練紹繪羅職聯腦節藝藥營藍雖補裝覽覺規視訂講諾貝負財責敗貨質購費資賽贏趨轉輪軟輕載較輸邊達遷運進遠違連遲適選遞邏遺釋鐘錢鏈銷鎖錯鏡鋒針陣斷據儲庫執護報擇換損攝務勞勢單歷壓縣參雙變敘號員團國圖圓場塊壞牆處備頭夾獎婦媽孫寧寶審寬導將爾層歲島幣師帶幫廣慶廢異棄張彈歸錄徹態戀惡懸驚戰戶擴掃揚擾搶擔擬擁擋';
  const SIMPLIFIED_SET = new Set(SIMPLIFIED_ONLY);
  const TRADITIONAL_SET = new Set(TRADITIONAL_ONLY);

  function isOtherChineseScript(text, target) {
    const [own, other] = target === 'zh-CN'
      ? [SIMPLIFIED_SET, TRADITIONAL_SET]
      : [TRADITIONAL_SET, SIMPLIFIED_SET];
    let ownCount = 0;
    let otherCount = 0;
    for (const ch of text) {
      if (own.has(ch)) ownCount += 1;
      else if (other.has(ch)) otherCount += 1;
    }
    return otherCount >= 2 && otherCount > ownCount;
  }

  function getSourceLang(el) {
    return el?.closest?.('[lang]')?.getAttribute('lang') || '';
  }

  // sourceLang: the page's own lang for this text ('' if unknown). Only used to recognise Japanese
  // written entirely in kanji, which is otherwise indistinguishable from Chinese.
  function shouldTranslateText(text, targetLangId = 'zh-TW', sourceLang = '') {
    const clean = String(text || '').replace(/\[\[\s*\/?[CMLAS]\d+\s*\]\]/g, '').trim();
    if (clean.length < 2) return false;

    // Skip URLs, emails, file paths, and Jupyter cell prompts
    if (/^(?:https?:\/\/|mailto:|ftp:\/\/)\S+$/i.test(clean)) return false;
    if (/^[\w.+-]+@[\w.-]+\.[a-z]{2,}$/i.test(clean)) return false;
    if (/^(?:\/[\w.@+-]+){2,}\/?$/.test(clean)) return false;
    if (/^[a-zA-Z]:\\[\w\\.-]+$/.test(clean)) return false;
    if (/^(In|Out)\s*\[\s*\d*\s*\]:?$/i.test(clean)) return false;

    // Skip ASCII single-token code identifiers, alphanumeric IDs, short uppercase codes, or standalone formulas
    const isAsciiOnly = /^[\x00-\x7F]+$/.test(clean);
    if (isAsciiOnly) {
      if (clean.length < 3) return false;
      if (!/[a-zA-Z]{2,}/.test(clean)) return false;
      if (!/\s/.test(clean)) {
        const core = clean.replace(/[:;!?.,]$/, '');
        if (!core || /[_().=<>[\]{}:/\\]/.test(core)) return false;
        if (/[a-zA-Z]/.test(core) && /\d/.test(core)) return false;
        if (/^[A-Z]{2,4}$/.test(core)) return false;
        if (/^[a-z]+[A-Z][a-zA-Z0-9]*$/.test(core)) return false;
      } else if (isStandaloneCodeOrFormulaExpression(clean)) {
        return false;
      }
    }

    const letters = clean.match(/\p{L}/gu) || [];
    if (letters.length < 2) return false;

    const letterTotal = letters.length;
    const hanCount = (clean.match(/\p{Script=Han}/gu) || []).length;
    const kanaCount = (clean.match(/[\u3040-\u309f\u30a0-\u30ff]/g) || []).length;
    const hangulCount = (clean.match(/[\uac00-\ud7af\u1100-\u11ff\u3130-\u318f]/g) || []).length;

    const target = String(targetLangId || 'zh-TW');

    if (target === 'zh-TW' || target === 'zh-CN') {
      // If text has meaningful Hiragana/Katakana, it is Japanese -> DO translate into Chinese
      if (kanaCount / letterTotal >= 0.12) {
        return true;
      }
      const cjkRatio = hanCount / letterTotal;
      if (cjkRatio >= 0.55) {
        // Check if there is still a substantial foreign sentence mixed in (e.g. >= 6 Latin words)
        const latinWords = clean.match(/[a-zA-Z]{2,}/g) || [];
        if (latinWords.length < 6) {
          return /^ja\b/i.test(sourceLang) || isOtherChineseScript(clean, target);
        }
      }
    } else if (target === 'ja') {
      const kanaRatio = kanaCount / letterTotal;
      const jpRatio = (hanCount + kanaCount) / letterTotal;
      if (kanaRatio >= 0.15 && jpRatio >= 0.45) {
        return false;
      }
    } else if (target === 'ko') {
      if (hangulCount / letterTotal >= 0.45) {
        return false;
      }
    }

    return true;
  }

  const renderedSerifCache = new Map();
  const KNOWN_SANS_RE = /sans|helvetica|arial|roboto|inter|system-ui|-apple-system|segoe|noto sans|pingfang|droid sans|verdana|tahoma|open sans|lato|montserrat/i;

  function detectRenderedSerif(family) {
    const clean = String(family || '').replace(/^['"]+|['"]+$/g, '').trim();
    if (!clean) return false;
    if (renderedSerifCache.has(clean)) {
      return renderedSerifCache.get(clean);
    }

    let isSerif = false;
    try {
      const safeName = clean.replace(/"/g, '\\"');
      if (document.fonts && document.fonts.check(`16px "${safeName}"`)) {
        const W = 160;
        const H = 180;
        const canvas = typeof OffscreenCanvas !== 'undefined'
          ? new OffscreenCanvas(W, H)
          : document.createElement('canvas');
        canvas.width = W;
        canvas.height = H;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (ctx) {
          ctx.clearRect(0, 0, W, H);
          ctx.fillStyle = '#000';
          ctx.textBaseline = 'top';
          ctx.font = `400 120px "${safeName}", monospace`;
          ctx.fillText('I', 20, 20);

          const data = ctx.getImageData(0, 0, W, H).data;
          const rowWidths = [];
          for (let y = 0; y < H; y++) {
            let minX = -1;
            let maxX = -1;
            const rowOffset = y * W * 4;
            for (let x = 0; x < W; x++) {
              if (data[rowOffset + x * 4 + 3] > 32) {
                if (minX === -1) minX = x;
                maxX = x;
              }
            }
            if (minX !== -1) {
              rowWidths.push(maxX - minX + 1);
            }
          }

          const n = rowWidths.length;
          if (n >= 10) {
            const topCount = Math.max(1, Math.ceil(n * 0.1));
            let topWidth = 0;
            for (let i = 0; i < topCount; i++) {
              if (rowWidths[i] > topWidth) topWidth = rowWidths[i];
            }

            const midStart = Math.floor(n * 0.3);
            const midEnd = Math.max(midStart + 1, Math.ceil(n * 0.7));
            const midSlice = rowWidths.slice(midStart, midEnd).sort((a, b) => a - b);
            const midMedian = midSlice[Math.floor(midSlice.length / 2)] || 0;

            if (midMedian > 0 && (topWidth / midMedian) >= 1.8) {
              isSerif = true;
            }
          }
        }
      }
    } catch {
      isSerif = false;
    }

    renderedSerifCache.set(clean, isSerif);
    return isSerif;
  }

  function probeTypography(el) {
    const style = getComputedStyle(el);
    const origFontFamily = style.fontFamily || '';
    const ffLower = origFontFamily.toLowerCase();

    let archetype = 'sans';
    if (/(?:^|[\s,'"])(?:mono|monospace|consolas|menlo|monaco|courier|fira\s*code|jetbrains|sfmono|inconsolata|source\s*code|roboto\s*mono|ibm\s*plex\s*mono)/i.test(ffLower)) {
      archetype = 'mono';
    } else {
      const withoutSans = ffLower.replace(/sans-serif/g, '');
      if (/(?:serif|georgia|times|garamond|palatino|charter|merriweather|newsreader|playfair|libre\s*baskerville|baskerville|cambria|minion|source\s*serif|noto\s*serif|pt\s*serif|lora|eb\s*garamond|crimson|mincho|songti|mingliu|pmingliu|simsun)/i.test(withoutSans)) {
        archetype = 'serif';
      } else {
        const firstFamily = origFontFamily.split(',')[0].replace(/^[\s'"]+|[\s'"]+$/g, '');
        if (firstFamily && !KNOWN_SANS_RE.test(firstFamily) && detectRenderedSerif(firstFamily)) {
          archetype = 'serif';
        }
      }
    }

    let needsLineHeightLift = false;
    if (PROSE_TAGS.has(el.tagName)) {
      const lineClamp = style.webkitLineClamp || style.getPropertyValue('-webkit-line-clamp');
      const isClamped = Boolean(lineClamp && lineClamp !== 'none' && lineClamp !== '0');
      if (!isClamped) {
        const fs = parseFloat(style.fontSize);
        const lh = parseFloat(style.lineHeight);
        if (Number.isFinite(fs) && fs > 0 && Number.isFinite(lh) && (lh / fs) < 1.62) {
          needsLineHeightLift = true;
        }
      }
    }

    return {
      archetype,
      needsLineHeightLift,
      origFontFamily
    };
  }

  const PAIRED_STYLE_TAGS = new Set([
    'B', 'STRONG', 'I', 'EM', 'U', 'MARK', 'S', 'SMALL', 'SUB', 'SUP'
  ]);

  const STYLE_PRESERVE_PROPS = ['fontSize', 'fontWeight', 'fontStyle', 'fontFamily', 'color', 'textDecorationLine', 'textTransform', 'verticalAlign', 'backgroundColor'];

  function needsInlineStylePreserve(node, cs) {
    if (/^H[1-6]$/.test(node.tagName)) return true;
    if (isVisuallyHiddenStyle(cs)) return true;
    const parent = node.parentElement;
    if (!parent) return false;
    let ps = null;
    try { ps = getComputedStyle(parent); } catch (_) { return false; }
    for (const prop of STYLE_PRESERVE_PROPS) {
      if (prop === 'backgroundColor') {
        if (cs.backgroundColor !== ps.backgroundColor && !/rgba\(0, 0, 0, 0\)|transparent/.test(cs.backgroundColor)) return true;
        continue;
      }
      if (cs[prop] !== ps[prop]) return true;
    }
    return false;
  }

  // Typography each kept element had in its ORIGINAL position. The renderer re-applies it when the
  // clone lands in a different DOM position where the site's selectors (e.g. `.title > a`) miss.
  const SNAPSHOT_PROPS = ['fontSize', 'fontWeight', 'fontStyle', 'color', 'textDecorationLine', 'letterSpacing', 'textTransform'];

  // snap[prop] = the element's value; snap.__parent[prop] = its original parent's value (to know
  // which properties were the element's OWN styling); snap.__display = its original display.
  function snapshotTypography(node) {
    try {
      const cs = getComputedStyle(node);
      const snap = { __display: cs.display, __parent: null };
      for (const prop of SNAPSHOT_PROPS) snap[prop] = cs[prop];
      if (node.parentElement) {
        const ps = getComputedStyle(node.parentElement);
        snap.__parent = {};
        for (const prop of SNAPSHOT_PROPS) snap.__parent[prop] = ps[prop];
      }
      return snap;
    } catch (_) {
      return null;
    }
  }

  const KEEP_ATOMIC_SELECTOR = 'svg, canvas, textarea, input, select, button, [role="button"], img, picture, video, audio, iframe, object, embed, progress, meter, slot, .anchor-link, .jp-InternalAnchorLink, .material-icons, .material-icons-outlined, .material-symbols-outlined, .material-symbols-rounded, .google-symbols, [aria-hidden="true"], [translate="no"], .notranslate';

  // Rendered = generates visible output. display:contents has no box of its own, so look at children.
  function isRenderedNode(node, cs) {
    let style = cs;
    if (!style) {
      try { style = getComputedStyle(node); } catch (_) { return false; }
    }
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    if (style.display === 'contents') {
      for (const child of node.children) {
        if (isRenderedNode(child, null)) return true;
      }
      return /\S/.test(node.textContent || '');
    }
    return node.getClientRects().length > 0;
  }

  const PHRASING_TAGS = new Set(['A', 'ABBR', 'B', 'BDI', 'BDO', 'CITE', 'CODE', 'DATA', 'DFN', 'EM', 'I', 'KBD', 'LABEL', 'MARK', 'Q', 'S', 'SAMP', 'SMALL', 'SPAN', 'STRONG', 'SUB', 'SUP', 'TIME', 'U', 'VAR']);

  // Units are extracted once while segmenting; the caller (content.js) reuses that result instead
  // of walking and styling every descendant a second time. Cleared at the start of every scan.
  let segmentationExtractCache = new WeakMap();

  function extractBlockContent(el, targetLangId = 'zh-TW') {
    const cached = segmentationExtractCache.get(el);
    if (cached) {
      segmentationExtractCache.delete(el);
      return cached;
    }
    return extractBlockContentUncached(el, targetLangId);
  }

  // Current text of a block, read from the live DOM (never from the segmentation cache).
  function readBlockText(el, targetLangId = 'zh-TW') {
    return extractBlockContentUncached(el, targetLangId).text;
  }

  const RUBY_READING_TAGS = new Set(['RT', 'RP', 'RTC']);
  const KEEPS_NEWLINES_RE = /^(?:pre|pre-wrap|pre-line|break-spaces)$/;

  // `nodes`: read only these children of `el` (a text run that has no wrapper yet).
  function extractBlockContentUncached(el, targetLangId = 'zh-TW', nodes = null) {
    const sourceLang = getSourceLang(el);
    const newlineParents = new Map(); // parent element -> its line breaks are visible
    const keepsNewlines = (parent) => {
      if (!parent) return false;
      if (!newlineParents.has(parent)) {
        let whiteSpace = '';
        try { whiteSpace = getComputedStyle(parent).whiteSpace; } catch (_) { /* ignore */ }
        newlineParents.set(parent, KEEPS_NEWLINES_RE.test(whiteSpace));
      }
      return newlineParents.get(parent);
    };
    const placeholders = new Map();
    const styleSnapshots = new Map();
    placeholders.styleSnapshots = styleSnapshots;
    const remember = (node) => {
      if (!styleSnapshots.has(node)) {
        const snap = snapshotTypography(node);
        if (snap) styleSnapshots.set(node, snap);
      }
    };
    let codeIdx = 0;
    let mathIdx = 0;
    let linkIdx = 0;
    let anchorIdx = 0;
    let styleIdx = 0;
    let nestedListEl = null;

    function walkChildren(parent, insideLiRoot) {
      const buf = [];
      for (const child of parent.childNodes) {
        walk(child, insideLiRoot, buf);
      }
      return buf.join('');
    }

    function keepAtomic(node, out, kind) {
      const token = kind === 'M' ? `[[M${mathIdx++}]]` : kind === 'L' ? `[[L${linkIdx++}]]` : `[[C${codeIdx++}]]`;
      placeholders.set(token, node);
      remember(node);
      out.push(token);
    }

    function pairedTag(node, insideLiRoot, out, kind) {
      const inner = walkChildren(node, insideLiRoot);
      if (!inner.replace(PLACEHOLDER_STRIP_RE, '').trim() && !/\[\[/.test(inner)) {
        // Nothing translatable inside, but it may still be visible (CSS ::before/::after content,
        // a background image, a coloured chip): keep it in place rather than dropping it.
        if (isRenderedNode(node, null)) keepAtomic(node, out, kind === 'A' ? 'L' : 'C');
        else if (inner) out.push(inner);
        return;
      }
      const id = kind === 'A' ? anchorIdx++ : styleIdx++;
      const open = `[[${kind}${id}]]`;
      const close = `[[/${kind}${id}]]`;
      placeholders.set(open, node);
      remember(node);
      out.push(open, inner, close);
    }

    function walk(node, insideLiRoot, out) {
      if (!node) return;
      if (node.nodeType === Node.TEXT_NODE) {
        const value = String(node.nodeValue || '');
        // Line breaks in the HTML source are just spaces on screen; only <br> is a real break.
        out.push(/[\n\r\f]/.test(value) && !keepsNewlines(node.parentElement) ? value.replace(/[\t\n\r\f ]+/g, ' ') : value);
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      if (node.matches('[data-kct-ui]')) return;
      if (RUBY_READING_TAGS.has(node.tagName)) return; // furigana repeats the word it annotates
      if (node.matches('script, style, noscript, template')) return;

      // For <li>, stop before nested <ul>/<ol> so we only translate the parent bullet's own text
      if (insideLiRoot && (node.tagName === 'UL' || node.tagName === 'OL')) {
        if (!nestedListEl) nestedListEl = node;
        return;
      }

      if (node.tagName === 'BR') {
        out.push('\n');
        return;
      }

      let cs = null;
      if (node !== el) {
        try { cs = getComputedStyle(node); } catch (_) { cs = null; }
        // What the reader cannot see is not part of the translation: display:none, hidden, and
        // visually-hidden screen-reader text (checked BEFORE links/emphasis, so a hidden link or
        // label never resurfaces inside the translation where parent-scoped CSS no longer hides it).
        if (cs && (cs.display === 'none' || cs.visibility === 'hidden' || cs.visibility === 'collapse')) return;
        if (cs && isVisuallyHiddenStyle(cs)) return;
      }

      if (node.matches(INLINE_PROTECT_SELECTOR)) {
        const isMath = node.matches('.katex, .MathJax, mjx-container, math, .mwe-math-element, sup.reference');
        keepAtomic(node, out, isMath ? 'M' : 'C');
        return;
      }

      // Rendered but not translatable (icons, aria-hidden visuals, controls, media, translate="no"):
      // keep it in place as an atomic token. Dropping it would make it vanish, because the original
      // moves into the hidden .kct-orig-wrap.
      const iconFont = node !== el && cs && ICON_FONT_FIRST_RE.test(String(cs.fontFamily || '').split(',')[0]);
      if (node !== el && (iconFont || node.matches(KEEP_ATOMIC_SELECTOR))) {
        if (isRenderedNode(node, cs)) keepAtomic(node, out, 'C');
        return;
      }

      if (node !== el && cs) {
        // A block-level or out-of-flow descendant is not part of this unit's inline flow (the
        // segmenter treats it as its own box or as excluded chrome). Keep it exactly as it is, in
        // place, as an atomic token: never merge its text into this sentence, never drop it.
        const d = cs.display || 'inline';
        let inFlowInline = d.startsWith('inline') || d === 'contents' || d.startsWith('ruby');
        if (!inFlowInline && PHRASING_TAGS.has(node.tagName) && node.parentElement) {
          // A phrasing element (<b>, <span>, <a>…) only computes as block because a flex/grid parent
          // blockified it; in the translation it is part of the sentence (the renderer groups runs).
          try {
            if (/flex|grid/.test(getComputedStyle(node.parentElement).display || '')) inFlowInline = true;
          } catch (_) { /* ignore */ }
        }
        const outOfFlow = cs.position === 'absolute' || cs.position === 'fixed' || (cs.float && cs.float !== 'none');
        // A floated drop cap (<span style="float:left">T</span>he …) is part of the word, not a box.
        const dropCap = outOfFlow && cs.position !== 'absolute' && cs.position !== 'fixed' &&
          node.children.length === 0 && String(node.textContent || '').trim().length <= 2;
        if (dropCap) {
          // Keep the letter in its word for the translation (the drop-cap styling is not carried over).
          for (const child of node.childNodes) walk(child, insideLiRoot, out);
          return;
        }
        if (!inFlowInline || outOfFlow) {
          keepAtomic(node, out, 'C');
          return;
        }
      }

      if (node.tagName === 'A' && node !== el && node.hasAttribute('href')) {
        const aText = String(node.textContent || '').replace(/\s+/g, ' ').trim();
        if (!aText) {
          // Icon-only / image-only link: keep it (clickable) in place.
          if (isRenderedNode(node, cs)) keepAtomic(node, out, 'L');
          return;
        }
        if (!shouldTranslateText(aText, targetLangId, sourceLang)) {
          keepAtomic(node, out, 'L');
          return;
        }
        pairedTag(node, insideLiRoot, out, 'A');
        return;
      }

      if (node !== el && PAIRED_STYLE_TAGS.has(node.tagName)) {
        pairedTag(node, insideLiRoot, out, 'S');
        return;
      }

      // Any inline element that LOOKS different from its parent (an inline <h2>, a styled span, a
      // font change...) is kept as a paired tag, so the translation is rebuilt inside a clone of it.
      if (node !== el && cs && needsInlineStylePreserve(node, cs)) {
        pairedTag(node, insideLiRoot, out, 'S');
        return;
      }

      for (const child of node.childNodes) {
        walk(child, insideLiRoot, out);
      }
    }

    const parts = [];
    const isLi = !nodes && el.tagName === 'LI';
    for (const child of nodes || el.childNodes) {
      walk(child, isLi, parts);
      // The renderer replaces an LI only up to its nested list; text after it is a unit of its own.
      if (nestedListEl) break;
    }

    let text = parts.join('').replace(/[ \t]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    if (/^H[1-6]$/.test(el.tagName)) {
      text = text.replace(/\s*¶\s*$/g, '').trim();
    }
    return { text, placeholders, nestedListEl };
  }

  // Descend from a block into the single inline chain that holds all of its text (li > a > b),
  // so the translation is rendered INSIDE the original link / emphasis and stays clickable.
  const INLINE_DESCENT_TAGS = new Set([
    'A', 'B', 'STRONG', 'I', 'EM', 'U', 'MARK', 'SMALL',
    'SPAN', 'FONT', 'CITE', 'Q', 'S', 'INS', 'DEL', 'ABBR'
  ]);
  const FORM_CONTROL_SELECTOR = 'input, textarea, select, button, option, optgroup, label, output, meter, progress';

  function resolveInlineHost(block) {
    if (!block || block.nodeType !== Node.ELEMENT_NODE) return block;
    const isStartLi = block.tagName === 'LI';
    let cur = block;

    while (true) {
      let onlyChildEl = null;
      let blocked = false;

      for (const child of cur.childNodes) {
        if (child.nodeType === Node.COMMENT_NODE) continue;
        if (child.nodeType === Node.TEXT_NODE) {
          if (child.nodeValue && child.nodeValue.trim().length > 0) {
            blocked = true;
            break;
          }
          continue;
        }
        if (child.nodeType !== Node.ELEMENT_NODE) {
          blocked = true;
          break;
        }
        if (child.matches('[data-kct-ui]')) continue;
        if (isStartLi && (child.tagName === 'UL' || child.tagName === 'OL')) continue;

        if (onlyChildEl) {
          blocked = true;
          break;
        }
        onlyChildEl = child;
      }

      if (blocked || !onlyChildEl) break;
      if (!INLINE_DESCENT_TAGS.has(onlyChildEl.tagName)) break;
      if (onlyChildEl.matches(INLINE_PROTECT_SELECTOR)) break;
      if (onlyChildEl.matches(FORM_CONTROL_SELECTOR)) break;
      // Never descend into a flex/grid container: its children are separate layout cells.
      let childDisplay = '';
      try { childDisplay = getComputedStyle(onlyChildEl).display || ''; } catch (_) { /* ignore */ }
      if (/flex|grid/.test(childDisplay)) break;

      cur = onlyChildEl;
    }

    return cur;
  }

  function parsePctBoxStyle(styleStr) {
    if (!styleStr) return null;
    const get = (k) => {
      const m = styleStr.match(new RegExp(`(?:^|;|\\s)${k}\\s*:\\s*([\\d.]+)%`, 'i'));
      return m ? parseFloat(m[1]) : null;
    };
    const left = get('left');
    const top = get('top');
    const width = get('width');
    const height = get('height');
    if (left === null || top === null || width === null || height === null) return null;
    return { left, top, width, height };
  }

  const PDF_TOC_LINE_REGEX = /^(.*\p{L}.*?)[\s.·•…_\-–—]+(\d{1,4}|[ivxlcdm]{1,7})$/iu;

  // Table-of-contents rows ("Title ........ 12") are single lines whose page numbers share one right edge.
  // Require >= 3 aligned rows on the same page so body lines that merely end in a number are never caught.
  function detectPdfTocEntries(groups) {
    const result = new Map();
    const candidates = [];
    for (const g of groups) {
      if (g.lineCount !== 1) continue;
      const m = g.text.match(PDF_TOC_LINE_REGEX);
      if (!m) continue;
      const title = m[1].replace(/[\s.·•…_]+$/u, '').trim();
      if (title.length < 2) continue;
      candidates.push({ g, title, num: m[2], right: g.left + g.width });
    }
    if (candidates.length < 3) return result;

    const rights = candidates.map((c) => c.right).sort((a, b) => a - b);
    const medianRight = rights[Math.floor(rights.length / 2)];
    const aligned = candidates.filter((c) => Math.abs(c.right - medianRight) <= 1.2);
    if (aligned.length < 3) return result;

    for (const c of aligned) {
      result.set(c.g, { title: c.title, num: c.num });
    }
    return result;
  }

  function preparePdfOverlayLayers(roots) {
    const searchRoots = Array.isArray(roots) && roots.length > 0 ? roots : [document.body];
    const layerSelector = '.ndfHFb-c4YZDc-cYSp0e-DARUcf-Df1ZY-bN97Pc-haAclf';
    const layers = new Set();

    for (const r of searchRoots) {
      if (!r || r.nodeType !== Node.ELEMENT_NODE) continue;
      if (r.matches && r.matches(layerSelector)) layers.add(r);
      const found = r.querySelectorAll ? r.querySelectorAll(layerSelector) : [];
      for (const l of found) layers.add(l);
    }

    for (const layer of layers) {
      layer.setAttribute('data-kct-pdf-layer', '1');
      const ps = Array.from(layer.querySelectorAll('p'));
      if (ps.length === 0) continue;

      if (
        layer.getAttribute('data-kct-pdf-merged-count') === String(ps.length) &&
        layer.querySelector('p[data-kct-pdf-block="1"]')
      ) {
        continue;
      }

      // Skip if any <p> in this layer is already wrapped with active translation spans
      if (layer.querySelector('p[data-kct-has-trans="1"]')) {
        continue;
      }

      const items = [];
      for (const p of ps) {
        if (!p.hasAttribute('data-kct-orig-style')) {
          p.setAttribute('data-kct-orig-style', p.getAttribute('style') || '');
        }
        if (!p.hasAttribute('data-kct-orig-text')) {
          p.setAttribute('data-kct-orig-text', p.textContent || '');
        }
        p.removeAttribute('data-kct-pdf-merged');
        p.removeAttribute('data-kct-pdf-block');

        const origStyle = p.getAttribute('data-kct-orig-style') || '';
        const box = parsePctBoxStyle(origStyle);
        const origText = (p.getAttribute('data-kct-orig-text') || '').replace(/\s+/g, ' ').trim();
        if (!box || !origText) continue;

        items.push({
          el: p,
          left: box.left,
          top: box.top,
          width: box.width,
          height: box.height,
          text: origText
        });
      }

      if (items.length === 0) continue;

      items.sort((a, b) => (Math.abs(a.top - b.top) > 0.55 ? a.top - b.top : a.left - b.left));

      const groups = [];
      for (const item of items) {
        let matchedGroup = null;
        for (let gi = groups.length - 1; gi >= 0; gi--) {
          const candidate = groups[gi];
          const prevBottom = candidate.top + candidate.height;
          const vGap = item.top - prevBottom;
          if (vGap > 1.2 * Math.max(candidate.avgLineH, item.height, 1)) {
            continue;
          }
          const hRatio = Math.abs(item.height - candidate.avgLineH) / Math.max(item.height, candidate.avgLineH, 0.1);
          const leftDiff = Math.abs(item.left - candidate.left);
          const isTocLine = /\s+\d{1,3}$/.test(candidate.lastLineText) || /\s+\d{1,3}$/.test(item.text);
          const colEndThreshold = candidate.width > 50 ? 44 : candidate.width * 0.72;
          const prevEndedShort = candidate.lastWidth < colEndThreshold && /[.!?。！？]$/.test(candidate.text);

          if (
            !isTocLine &&
            !prevEndedShort &&
            hRatio <= 0.36 &&
            leftDiff <= 3.6 &&
            vGap >= -0.45 * candidate.avgLineH &&
            vGap <= 0.88 * candidate.avgLineH
          ) {
            matchedGroup = candidate;
            break;
          }
        }

        if (matchedGroup) {
          const prevBottom = matchedGroup.top + matchedGroup.height;
          const newLeft = Math.min(matchedGroup.left, item.left);
          const newRight = Math.max(matchedGroup.left + matchedGroup.width, item.left + item.width);
          const newBottom = Math.max(prevBottom, item.top + item.height);
          matchedGroup.left = newLeft;
          matchedGroup.width = newRight - newLeft;
          matchedGroup.height = newBottom - matchedGroup.top;
          matchedGroup.avgLineH = (matchedGroup.avgLineH * matchedGroup.lineCount + item.height) / (matchedGroup.lineCount + 1);
          matchedGroup.lineCount += 1;
          matchedGroup.lastWidth = item.width;
          matchedGroup.lastLineText = item.text;
          matchedGroup.lastTop = item.top;
          matchedGroup.text = matchedGroup.text.endsWith('-') && /^[a-z]/.test(item.text)
            ? matchedGroup.text.slice(0, -1) + item.text
            : `${matchedGroup.text} ${item.text}`;
          matchedGroup.members.push(item);
          continue;
        }

        groups.push({
          left: item.left,
          top: item.top,
          width: item.width,
          height: item.height,
          avgLineH: item.height,
          lineCount: 1,
          lastWidth: item.width,
          lastLineText: item.text,
          lastTop: item.top,
          text: item.text,
          members: [item]
        });
      }

      const tocEntries = detectPdfTocEntries(groups);

      for (let gi = 0; gi < groups.length; gi++) {
        const g = groups[gi];
        let nearestBelowTop = 98.5;
        for (let oj = 0; oj < groups.length; oj++) {
          if (gi === oj) continue;
          const other = groups[oj];
          if (other.top < g.top + g.height - 0.4) continue;
          const xOverlap = Math.min(g.left + g.width, other.left + other.width) - Math.max(g.left, other.left);
          if (xOverlap > 1.5 && other.top < nearestBelowTop) {
            nearestBelowTop = other.top;
          }
        }
        const safeHeight = Math.max(g.height, Math.min(g.height + g.avgLineH * 0.45, nearestBelowTop - g.top - 0.25));
        const primary = g.members[0].el;
        primary.setAttribute(
          'style',
          `left: ${g.left.toFixed(4)}%; top: ${g.top.toFixed(4)}%; width: ${g.width.toFixed(4)}%; height: ${safeHeight.toFixed(4)}%;`
        );
        primary.setAttribute('data-kct-pdf-block', '1');
        primary.setAttribute('data-kct-pdf-lines', String(g.lineCount));
        primary.setAttribute('data-kct-pdf-line-h', g.avgLineH.toFixed(4));
        primary.setAttribute(
          'data-kct-pdf-box',
          `${g.left.toFixed(3)},${g.top.toFixed(3)},${g.width.toFixed(3)},${g.height.toFixed(3)}`
        );
        const pitch = g.lineCount > 1 ? (g.lastTop - g.top) / (g.lineCount - 1) : 0;
        if (pitch > 0) {
          primary.setAttribute('data-kct-pdf-pitch', pitch.toFixed(4));
        } else {
          primary.removeAttribute('data-kct-pdf-pitch');
        }

        const toc = tocEntries.get(g);
        if (toc) {
          // Translate only the entry title; the page number + dot leader are re-drawn natively by the renderer
          primary.setAttribute('data-kct-pdf-toc', '1');
          primary.setAttribute('data-kct-pdf-toc-num', toc.num);
          primary.textContent = toc.title;
        } else {
          primary.removeAttribute('data-kct-pdf-toc');
          primary.removeAttribute('data-kct-pdf-toc-num');
          primary.textContent = g.text;
        }

        for (let i = 1; i < g.members.length; i++) {
          const absorbed = g.members[i].el;
          absorbed.setAttribute('data-kct-pdf-merged', 'absorbed');
        }
      }

      layer.setAttribute('data-kct-pdf-merged-count', String(ps.length));
      delete layer._kctTypoKey; // blocks changed: re-measure native glyph sizes on next fit
    }
  }

  function restorePdfOverlayLayers(root = document) {
    const layers = root.querySelectorAll ? root.querySelectorAll('[data-kct-pdf-layer="1"]') : [];
    for (const layer of layers) {
      layer.removeAttribute('data-kct-pdf-merged-count');
      const ps = layer.querySelectorAll('p[data-kct-orig-style], p[data-kct-orig-text]');
      for (const p of ps) {
        if (p.hasAttribute('data-kct-orig-style')) {
          p.setAttribute('style', p.getAttribute('data-kct-orig-style') || '');
          p.removeAttribute('data-kct-orig-style');
        }
        if (p.hasAttribute('data-kct-orig-text')) {
          p.textContent = p.getAttribute('data-kct-orig-text') || '';
          p.removeAttribute('data-kct-orig-text');
        }
        p.removeAttribute('data-kct-pdf-block');
        p.removeAttribute('data-kct-pdf-lines');
        p.removeAttribute('data-kct-pdf-line-h');
        p.removeAttribute('data-kct-pdf-box');
        p.removeAttribute('data-kct-pdf-merged');
        p.removeAttribute('data-kct-pdf-pitch');
        p.removeAttribute('data-kct-pdf-toc');
        p.removeAttribute('data-kct-pdf-toc-num');
        p.removeAttribute('data-kct-pdf-typo-key');
        p.removeAttribute('data-kct-pdf-fs-pct');
        p.removeAttribute('data-kct-pdf-bold');
        p.removeAttribute('data-kct-pdf-toc-leader');
        p.style.removeProperty('--kct-pdf-bg');
        p.style.removeProperty('--kct-pdf-fg');
      }
      layer.removeAttribute('data-kct-pdf-layer');
      delete layer._kctTypoKey;
    }
  }

  // A semantic block is only translatable as ONE unit when all of its text flows in a single
  // inline formatting context. Rows built from flex/grid/block cells (e.g. forum list items with
  // title, author, vote count and comment count in separate boxes) are layout containers: merging
  // their cells into one sentence glues unrelated values together and breaks the layout, so they
  // are left to Pass 2, which translates each text cell on its own.
  const COMPOSITE_IGNORE_SELECTOR = 'script, style, noscript, template, svg, math, button, [role="button"], .notranslate, [translate="no"], [aria-hidden="true"], [data-kct-ui], .material-icons, .material-symbols-outlined, .material-symbols-rounded, .google-symbols';
  const COMPOSITE_TEXT_RE = /[\p{L}\p{N}]/u;
  const COMPOSITE_MAX_TEXT_NODES = 400;

  function isCompositeLayoutBlock(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
    const view = el.ownerDocument?.defaultView || window;
    const displayCache = new Map();
    const displayOf = (node) => {
      if (!displayCache.has(node)) {
        let d = 'inline';
        try { d = view.getComputedStyle(node).display || 'inline'; } catch (_) { /* ignore */ }
        displayCache.set(node, d);
      }
      return displayCache.get(node);
    };
    const isLi = el.tagName === 'LI';
    const boxes = new Set();
    const walker = el.ownerDocument.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let seen = 0;
    let node;
    while ((node = walker.nextNode())) {
      if (++seen > COMPOSITE_MAX_TEXT_NODES) break;
      if (!COMPOSITE_TEXT_RE.test(node.nodeValue || '')) continue;
      const parent = node.parentElement;
      if (!parent) continue;
      let box = el;
      let skip = false;
      for (let cur = parent; cur && cur !== el; cur = cur.parentElement) {
        if (cur.matches(COMPOSITE_IGNORE_SELECTOR)) { skip = true; break; }
        if (isLi && (cur.tagName === 'UL' || cur.tagName === 'OL')) { skip = true; break; }
        const d = displayOf(cur);
        if (d === 'none') { skip = true; break; }
        if (box !== el) continue; // nearest box already found; keep scanning only for ignored ancestors
        const parentDisplay = cur.parentElement ? displayOf(cur.parentElement) : '';
        const blockified = /(^|\s)(flex|grid|inline-flex|inline-grid)$/.test(parentDisplay);
        if (blockified || !d.startsWith('inline')) box = cur;
      }
      if (skip) continue;
      boxes.add(box);
      if (boxes.size >= 2) return true;
    }
    return false;
  }

  function shouldSkipBlock(el, scope, elementState) {
    if (!el || !el.isConnected) return true;
    if (el.getAttribute('data-kct-pdf-merged') === 'absorbed') return true;
    if (el.classList && el.classList.contains('ndfHFb-c4YZDc-cYSp0e-DARUcf-Df1ZY-tJHJj')) return true;
    if (elementState && elementState.has(el)) return true;
    if (isInsideSkippedAncestor(el)) return true;
    if (scope !== 'all' && isInsideExcludedChrome(el)) return true;
    if (!isElementVisible(el)) return true;

    if (el.hasAttribute('data-kct-has-trans') || el.querySelector('[data-kct-ui="trans"]')) return true;

    // Leaf-block check: if element contains child block elements (other than nested ul/ol in li), let child blocks handle it
    const nestedSelector = el.tagName === 'LI'
      ? 'p, h1, h2, h3, h4, h5, h6, blockquote, td, th'
      : 'p, h1, h2, h3, h4, h5, h6, blockquote, td, th, li, dt, dd';
    const childBlock = el.querySelector(nestedSelector);
    if (childBlock && childBlock !== el) {
      return true;
    }

    return false;
  }

  function hasClaimedAncestor(el, claimedSet) {
    let cur = el.parentElement;
    if (!cur && el.getRootNode) {
      const root = el.getRootNode();
      if (root instanceof ShadowRoot) cur = root.host;
    }
    while (cur) {
      if (claimedSet.has(cur)) return true;
      if (cur.parentElement) {
        cur = cur.parentElement;
      } else if (cur.getRootNode) {
        const root = cur.getRootNode();
        cur = root instanceof ShadowRoot ? root.host : null;
      } else {
        cur = null;
      }
    }
    return false;
  }

  function isMeaningfulLeafText(text) {
    const clean = String(text || '')
      .replace(/\[\[\s*\/?[CMLAS]\d+\s*\]\]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!clean) return false;
    if (PURE_METADATA_REGEX.test(clean)) return false;

    if (clean.length >= 12) return true;
    const asciiWords = clean.match(/[a-zA-Z]{2,}/g) || [];
    if (asciiWords.length >= 3) return true;
    const cjkLetters = clean.match(/[\p{Script=Han}\u3040-\u309f\u30a0-\u30ff\uac00-\ud7af]/gu) || [];
    if (cjkLetters.length >= 4) return true;

    return false;
  }

  // =========================================================
  // Layout-Model Segmenter (CSS Formatting Contexts)
  // =========================================================

  const SEMANTIC_BLOCK_TAGS = new Set([
    'H1', 'H2', 'H3', 'H4', 'H5', 'H6',
    'P', 'LI', 'BLOCKQUOTE', 'TD', 'TH',
    'FIGCAPTION', 'SUMMARY', 'DT', 'DD'
  ]);

  const HARD_OUT_TAGS = new Set([
    'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE',
    'SVG', 'CANVAS', 'VIDEO', 'AUDIO', 'IFRAME', 'OBJECT', 'EMBED',
    'PRE', 'SAMP',
    'BUTTON', 'INPUT', 'TEXTAREA', 'SELECT', 'OPTION', 'OPTGROUP', 'OUTPUT', 'METER', 'PROGRESS'
  ]);

  const NAV_OUT_TAGS = new Set(['NAV', 'FOOTER', 'ASIDE']); // buttons are live controls (barriers), not chrome

  const HARD_OUT_ATTR_SELECTOR = [
    '[data-kct-ui]',
    '[hidden]',
    '.sr-only',
    '[aria-hidden="true"]',
    '[translate="no"]',
    '.notranslate',
    '[contenteditable]:not([contenteditable="false"])',
    '[role="button"]',
    '[role="checkbox"]',
    '[role="radio"]',
    '[role="switch"]'
  ].join(', ');

  const VISIBLE_CONTROL_OUT_SELECTOR = 'button, input, textarea, select, option, optgroup, output, meter, progress, [role="button"], [role="checkbox"], [role="radio"], [role="switch"]';
  const BLOCKING_MEDIA_TAGS = new Set(['IMG', 'PICTURE', 'VIDEO', 'AUDIO', 'CANVAS', 'SVG']);
  // Media whose state or content cannot survive cloneNode (playback, drawing, embedded documents).
  const LIVE_MEDIA_TAGS = new Set(['VIDEO', 'AUDIO', 'CANVAS', 'IFRAME', 'OBJECT', 'EMBED']);
  // Interactive controls: a clone would have no listeners/state, so they are never inside a unit.
  const LIVE_CONTROL_SELECTOR = 'button, input, select, textarea, [role="button"], [role="checkbox"], [role="radio"], [role="switch"], [contenteditable]:not([contenteditable="false"])';
  const ICON_FONT_FIRST_RE = /(?:material\s*(?:icons|symbols)|google\s*symbols|font\s*awesome|fontawesome|icomoon|ionicons|octicons|codicon|bootstrap-icons|glyphicon)/i;
  const FLEX_OR_GRID_RE = /(?:^|\s)(?:inline-)?(?:flex|grid)(?:\s|$)/;
  const CLIP_RECT_RE = /^rect\(\s*([^,)\s]+)[,\s]+([^,)\s]+)[,\s]+([^,)\s]+)[,\s]+([^,)\s]+)\s*\)$/i;
  const LETTER_RE = /\p{L}/u;
  const PLACEHOLDER_STRIP_RE = /\[\[\s*\/?[CMLAS]\d+\s*\]\]/g;
  const MAX_SUBSTANTIVE_SCAN_NODES = 400;

  let lastSegmentationStats = {
    units: 0,
    mixedSkipped: 0,
    outSkipped: 0,
    ms: 0
  };

  function getLastSegmentationStats() {
    return { ...lastSegmentationStats };
  }

  function isVisuallyHiddenStyle(style) {
    const clip = style.clip;
    if (clip && clip !== 'auto') {
      const m = clip.match(CLIP_RECT_RE);
      if (m) {
        const top = parseFloat(m[1]);
        const right = parseFloat(m[2]);
        const bottom = parseFloat(m[3]);
        const left = parseFloat(m[4]);
        if (
          Number.isFinite(top) && Number.isFinite(right) &&
          Number.isFinite(bottom) && Number.isFinite(left) &&
          ((right - left) <= 1 || (bottom - top) <= 1)
        ) {
          return true;
        }
      }
    }

    const clipPath = style.clipPath;
    if (clipPath && clipPath !== 'none') {
      const insetMatch = clipPath.match(/^inset\(\s*([^)]+)\)/i);
      if (insetMatch) {
        const rawVals = insetMatch[1].split(/\s+round\s+/i)[0].trim().split(/\s+/);
        const pct = (s) => (s && s.endsWith('%') ? parseFloat(s) : null);
        const p0 = pct(rawVals[0]);
        const p1 = rawVals.length > 1 ? pct(rawVals[1]) : p0;
        const p2 = rawVals.length > 2 ? pct(rawVals[2]) : p0;
        const p3 = rawVals.length > 3 ? pct(rawVals[3]) : p1;
        if (
          (p0 !== null && p2 !== null && (p0 + p2) >= 100) ||
          (p1 !== null && p3 !== null && (p1 + p3) >= 100) ||
          (p0 !== null && p0 >= 100) ||
          (p1 !== null && p1 >= 100) ||
          (p2 !== null && p2 >= 100) ||
          (p3 !== null && p3 >= 100)
        ) {
          return true;
        }
      }
    }

    const ov = style.overflow;
    const ovHidden = (
      ov === 'hidden' ||
      ov === 'clip' ||
      ((style.overflowX === 'hidden' || style.overflowX === 'clip') &&
        (style.overflowY === 'hidden' || style.overflowY === 'clip'))
    );
    if (ovHidden) {
      const wStr = style.width;
      const hStr = style.height;
      if (wStr && hStr && wStr.endsWith('px') && hStr.endsWith('px')) {
        if (parseFloat(wStr) <= 1 && parseFloat(hStr) <= 1) {
          return true;
        }
      }
    }

    return false;
  }

  // <div role="button"> around a whole story card: the card is content, not a control.
  function isClickableCard(el) {
    return el.tagName !== 'BUTTON' && el.getAttribute('role') === 'button' &&
      Boolean(el.querySelector('h1, h2, h3, h4, h5, h6, p, a[href]'));
  }

  function isExcludedChromeElement(el) {
    // Controls are not chrome to skip silently: they must act as barriers so no unit swallows them.
    if (el.matches(LIVE_CONTROL_SELECTOR)) return false;
    if (isContentAside(el)) return false;
    if (NAV_OUT_TAGS.has(el.tagName)) return true;
    if (el.matches(NAV_EXCLUDE_SELECTOR)) return true;
    if (el.tagName === 'HEADER') {
      const insideContent = Boolean(el.closest('article, main, [role="main"]'));
      const isSiteBanner = el.getAttribute('role') === 'banner' || Boolean(el.querySelector('nav'));
      if (!insideContent || isSiteBanner) return true;
    }
    return false;
  }

  function getLayoutInfo(el, cache) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) {
      return { role: 'OUT', walkableOut: false, atomicInline: false, display: 'none', style: null, hardReason: 'non-element' };
    }
    if (cache && cache.has(el)) {
      return cache.get(el);
    }

    const store = (info) => {
      if (cache) cache.set(el, info);
      return info;
    };

    // PDF absorbed / overlay chrome
    if (
      el.getAttribute('data-kct-pdf-merged') === 'absorbed' ||
      (el.classList && el.classList.contains('ndfHFb-c4YZDc-cYSp0e-DARUcf-Df1ZY-tJHJj'))
    ) {
      return store({ role: 'OUT', walkableOut: false, atomicInline: false, display: 'none', style: null, hardReason: 'pdf' });
    }

    // Fast O(1) tag and attribute checks before getComputedStyle
    const tag = el.tagName;
    if (HARD_OUT_TAGS.has(tag)) {
      const isControl = (
        tag === 'BUTTON' || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' ||
        tag === 'OPTION' || tag === 'OPTGROUP' || tag === 'OUTPUT' || tag === 'METER' || tag === 'PROGRESS'
      );
      const isMedia = BLOCKING_MEDIA_TAGS.has(tag);
      return store({
        role: 'OUT',
        walkableOut: false,
        atomicInline: false,
        display: 'none',
        style: null,
        hardReason: isControl ? 'control' : (isMedia ? 'media' : 'tag')
      });
    }

    if (matchesSkipRule(el, HARD_OUT_ATTR_SELECTOR) && !isClickableCard(el)) {
      const isControl = el.matches('[role="button"], [role="checkbox"], [role="radio"], [role="switch"]');
      return store({
        role: 'OUT',
        walkableOut: false,
        atomicInline: false,
        display: 'none',
        style: null,
        hardReason: isControl ? 'control' : 'attr'
      });
    }

    const view = el.ownerDocument?.defaultView || window;
    const readStyle = () => {
      try {
        return view.getComputedStyle(el);
      } catch (_) {
        return null;
      }
    };

    // Atomic inline-protect elements (code, kbd, var, math, .katex, mjx-container, .mwe-math-element, sup.reference)
    // remain atomic INLINE leaves regardless of their inner/outer display (e.g. display: block math).
    if (el.matches(INLINE_PROTECT_SELECTOR)) {
      if (tag === 'CODE' && el.parentElement && el.parentElement.tagName === 'PRE') {
        return store({ role: 'OUT', walkableOut: false, atomicInline: false, display: 'none', style: null, hardReason: 'skip' });
      }
      const style = readStyle();
      const display = style?.display || 'inline';
      if (
        !style ||
        display === 'none' ||
        style.visibility === 'hidden' ||
        style.visibility === 'collapse' ||
        isVisuallyHiddenStyle(style)
      ) {
        return store({ role: 'OUT', walkableOut: false, atomicInline: false, display, style, hardReason: 'hidden' });
      }
      return store({ role: 'INLINE', walkableOut: false, atomicInline: true, display, style, hardReason: null });
    }

    if (matchesSkipRule(el, SKIP_ANCESTOR_SELECTOR)) {
      return store({ role: 'OUT', walkableOut: false, atomicInline: false, display: 'none', style: null, hardReason: 'skip' });
    }

    const style = readStyle();
    if (!style) {
      return store({ role: 'OUT', walkableOut: false, atomicInline: false, display: 'none', style: null, hardReason: 'hidden' });
    }

    const display = style.display || 'inline';
    if (display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') {
      noteHiddenBlock(el);
      return store({ role: 'OUT', walkableOut: false, atomicInline: false, display, style, hardReason: 'hidden' });
    }

    if (isVisuallyHiddenStyle(style)) {
      return store({ role: 'OUT', walkableOut: false, atomicInline: false, display, style, hardReason: 'visually-hidden' });
    }

    if (style.fontFamily) {
      const firstFamily = style.fontFamily.split(',')[0];
      if (firstFamily && ICON_FONT_FIRST_RE.test(firstFamily)) {
        return store({ role: 'OUT', walkableOut: false, atomicInline: false, display, style, hardReason: 'icon-font' });
      }
    }

    if (display === 'contents') {
      return store({ role: 'CONTENTS', walkableOut: false, atomicInline: false, display, style, hardReason: null });
    }

    const pos = style.position;
    const flt = style.float || style.cssFloat || 'none';
    if (pos === 'absolute' || pos === 'fixed' || (flt && flt !== 'none')) {
      // Off-screen absolute/fixed screen-reader elements (left/top <= -5000px) are never walkable prose
      if (pos === 'absolute' || pos === 'fixed') {
        const lStr = style.left;
        const tStr = style.top;
        if (
          (lStr && lStr.endsWith('px') && parseFloat(lStr) <= -5000) ||
          (tStr && tStr.endsWith('px') && parseFloat(tStr) <= -5000)
        ) {
          return store({ role: 'OUT', walkableOut: false, atomicInline: false, display, style, hardReason: 'visually-hidden' });
        }
      }
      return store({ role: 'OUT', walkableOut: true, atomicInline: false, display, style, hardReason: null });
    }

    // Determine effective parent display (skipping transparent display: contents ancestors, crossing ShadowRoot host)
    let parentDisplay = '';
    let parentEl = el.parentElement;
    if (!parentEl && el.getRootNode) {
      const rootNode = el.getRootNode();
      if (rootNode instanceof ShadowRoot && rootNode.host) {
        parentEl = rootNode.host;
      }
    }
    while (parentEl && parentEl.nodeType === Node.ELEMENT_NODE) {
      const pInfo = getLayoutInfo(parentEl, cache);
      if (pInfo.role !== 'CONTENTS') {
        parentDisplay = pInfo.display || '';
        break;
      }
      parentEl = parentEl.parentElement;
    }

    const blockified = FLEX_OR_GRID_RE.test(parentDisplay);
    const isInlineDisplay = (
      display === 'inline' ||
      display.startsWith('inline-') ||
      display.startsWith('inline ') ||
      display === 'ruby' ||
      display.startsWith('ruby-') ||
      display === 'math'
    );

    const role = (blockified || !isInlineDisplay) ? 'BOX' : 'INLINE';
    return store({ role, walkableOut: false, atomicInline: false, display, style, hardReason: null });
  }

  function classifyLayoutRole(el, cache) {
    const map = cache instanceof Map ? cache : new Map();
    return getLayoutInfo(el, map).role;
  }

  function isUiControlHost(host) {
    if (!host || host.nodeType !== Node.ELEMENT_NODE) return false;
    let control = host.closest(LEAF_UI_CONTROL_SELECTOR);
    while (control && control !== host && isClickableCard(control)) {
      control = control.parentElement?.closest(LEAF_UI_CONTROL_SELECTOR);
    }
    if (control) return true;
    if (host.querySelector('time, [datetime]')) {
      let otherText = 0;
      for (const cn of host.childNodes) {
        if (cn.nodeType === Node.TEXT_NODE) {
          otherText += cn.nodeValue.trim().length;
        } else if (cn.nodeType === Node.ELEMENT_NODE && !cn.matches('time, [datetime], [data-kct-ui]')) {
          otherText += (cn.textContent || '').trim().length;
        }
      }
      if (otherText < 4) return true;
    }
    return false;
  }

  function isPdfLenientUnit(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
    if (el.hasAttribute('data-kct-pdf-block')) return true;
    return Boolean(el.closest && el.closest('.textLayer'));
  }

  function isLenientStructuredHost(el) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
    if (isPdfLenientUnit(el)) return true;
    if (
      (el.matches(ARIA_GRID_CELL_SELECTOR) || Boolean(el.closest(ARIA_GRID_CELL_SELECTOR))) &&
      !el.matches('.ui.label, [class*="badge" i], [class*="chip" i], [class*="pill" i]')
    ) {
      return true;
    }
    if (el.tagName === 'LABEL' || Boolean(el.closest('label'))) {
      return true;
    }
    if (el.closest(VISIBLE_OVERLAY_SELECTOR)) {
      return true;
    }
    return false;
  }

  function isIdentifierHost(el, rawText) {
    if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
    const clean = String(rawText || '').replace(PLACEHOLDER_STRIP_RE, '').replace(/\s+/g, ' ').trim();
    if (!clean || /\s/.test(clean) || !/^[\x00-\x7F]+$/.test(clean)) {
      return false;
    }

    if (el.closest('.operator-explorer__definition-content')) {
      return true;
    }

    let link = null;
    if (el.tagName === 'A') {
      link = el;
    } else {
      const links = el.querySelectorAll('a[href]');
      if (links.length === 1) {
        link = links[0];
      }
    }
    if (link && link.getAttribute('href') && /^[a-z][a-z0-9_-]*$/.test(clean)) {
      const rawHref = link.getAttribute('href').split('#')[0].split('?')[0];
      const segments = rawHref.split('/').filter(Boolean);
      const lastRaw = segments.length > 0 ? segments[segments.length - 1] : '';
      let lastSeg = lastRaw;
      try {
        lastSeg = decodeURIComponent(lastRaw);
      } catch (_) {}
      if (lastSeg === clean) {
        return true;
      }
    }

    if (
      el.parentElement &&
      el.parentElement.querySelector(COPY_BUTTON_SELECTOR) &&
      String(el.parentElement.textContent || '').trim().length <= clean.length + 24
    ) {
      return true;
    }

    return false;
  }

  function hasVisibleControlStyle(el, styleCache) {
    if (el.matches('[hidden], .sr-only, [aria-hidden="true"], [data-kct-ui]')) return false;
    const cached = styleCache.get(el);
    if (cached && cached.style) {
      return cached.style.display !== 'none' && cached.style.visibility !== 'hidden';
    }
    try {
      const view = el.ownerDocument?.defaultView || window;
      const st = view.getComputedStyle(el);
      return st.display !== 'none' && st.visibility !== 'hidden' && !isVisuallyHiddenStyle(st);
    } catch (_) {
      return false;
    }
  }

  // Returns true iff a BOX child contains visible non-OUT, non-protect alphanumeric text
  // or a visible interactive control (so claiming the parent would merge cells or destroy UI).
  function isSubstantiveBox(boxEl, styleCache, scope) {
    let seen = 0;
    const stack = [boxEl];
    while (stack.length > 0 && seen < MAX_SUBSTANTIVE_SCAN_NODES) {
      const node = stack.pop();
      if (!node) continue;
      seen += 1;

      if (node.nodeType === Node.TEXT_NODE) {
        if (COMPOSITE_TEXT_RE.test(node.nodeValue || '')) {
          return true;
        }
        continue;
      }

      if (node.nodeType !== Node.ELEMENT_NODE) continue;
      // Already translated content counts as substantive, so a rescan never claims its parent.
      if (node.hasAttribute('data-kct-has-trans')) return true;
      // Live content that a clone cannot reproduce (playback, drawing, embedded documents, custom
      // elements with their own shadow tree) must never be swallowed into a parent unit.
      if (node !== boxEl && (LIVE_MEDIA_TAGS.has(node.tagName) || node.shadowRoot || node.matches(LIVE_CONTROL_SELECTOR)) && hasVisibleControlStyle(node, styleCache)) return true;

      if (node !== boxEl) {
        if (scope !== 'all' && isExcludedChromeElement(node)) continue;
        const info = getLayoutInfo(node, styleCache);
        if (info.atomicInline) continue;
        if (info.role === 'OUT') {
          if (info.hardReason === 'control' && hasVisibleControlStyle(node, styleCache)) {
            return true;
          }
          continue;
        }
      }

      if (node.tagName === 'SLOT' && node.assignedNodes && node.assignedNodes().length > 0) {
        continue;
      }

      const children = node.childNodes;
      for (let i = children.length - 1; i >= 0; i--) {
        stack.push(children[i]);
      }
    }
    // Scan budget exhausted on a large subtree: assume it matters rather than cloning it whole.
    return stack.length > 0;
  }

  // Text that shares its parent with a control or a block (<label><input> I agree…</label>) has no
  // element of its own. Give it a plain inline wrapper so it can be translated in place.
  function wrapTextRun(nodes, key) {
    const first = nodes[0];
    const last = nodes[nodes.length - 1];
    const parent = first.parentNode;
    if (!parent || nodes.some((node) => node.parentNode !== parent)) return null;
    const run = document.createElement('span');
    run.setAttribute('data-kct-run', '1');
    runKeys.set(run, key);
    const after = last.nextSibling;
    // Fill it before inserting it, so mutation observers only see the wrapper itself.
    for (let node = first; node && node !== after;) {
      const next = node.nextSibling;
      run.appendChild(node);
      node = next;
    }
    parent.insertBefore(run, after);
    return run;
  }

  // Runs that keep failing are put back for good, so a scan does not wrap them again and again.
  const rejectedRunTexts = new Set();
  // wrapper -> text of the nodes it was made for. The wrapper may also hold nodes the segmenter
  // skipped (comments, badges), so its own content would not match on the next scan.
  const runKeys = new WeakMap();

  function rejectTextRun(run) {
    rejectedRunTexts.add(runKeys.get(run));
    unwrapTextRun(run);
  }

  // Site CSS only affects this place, so the same text elsewhere can still be translated.
  let displacedRunTexts = new WeakMap(); // parent -> Set of run texts

  function rejectDisplacedRun(run) {
    const parent = run.parentElement;
    if (!displacedRunTexts.has(parent)) displacedRunTexts.set(parent, new Set());
    displacedRunTexts.get(parent).add(runKeys.get(run));
    unwrapTextRun(run);
  }

  // Site rules such as `.checkbox span { position: absolute; width: 18px }` also hit our wrappers and
  // would squeeze or move the text. Returns 'ok', 'displaced', or 'measure' when only the laid-out
  // size can tell (see isRunTooSmall).
  function classifyRunCss(run) {
    const cs = getComputedStyle(run);
    if (cs.float && cs.float !== 'none') return 'displaced';
    if (cs.position && cs.position !== 'static') {
      const unmoved = ['top', 'right', 'bottom', 'left'].every((side) => !parseFloat(cs[side]));
      if (cs.position !== 'relative' || !unmoved) return 'displaced';
    }
    if (cs.display === 'inline') return 'ok';
    if (cs.display === 'inline-block') return 'measure';
    // Flex and grid containers turn every inline child into a block; only a too small box is a problem.
    let container = run.parentElement;
    while (container?.parentElement && getComputedStyle(container).display === 'contents') container = container.parentElement;
    return cs.display === 'block' && /flex|grid|box/.test(getComputedStyle(container).display) ? 'measure' : 'displaced';
  }

  function isRunTooSmall(run) {
    return run.scrollWidth > run.clientWidth + 1 || run.scrollHeight > run.clientHeight * 1.5;
  }

  function resetRejectedRuns() {
    rejectedRunTexts.clear();
    displacedRunTexts = new WeakMap();
  }

  function unwrapTextRun(run) {
    if (!run.parentNode) return;
    while (run.firstChild) run.parentNode.insertBefore(run.firstChild, run);
    run.remove();
  }

  // Older pages separate paragraphs with <br><br> inside one element. A short text like that is fine as
  // one unit; a whole essay is not.
  const LONG_BREAK_TEXT = 1200;

  function isParagraphBreak(br) {
    let next = br.nextSibling;
    while (next && (next.nodeType === Node.COMMENT_NODE || (next.nodeType === Node.TEXT_NODE && !/\S/.test(next.nodeValue || '')))) {
      next = next.nextSibling;
    }
    return next?.tagName === 'BR';
  }

  function hasLongBreakText(el) {
    return (el.textContent || '').length > LONG_BREAK_TEXT &&
      Array.from(el.querySelectorAll('br')).some(isParagraphBreak);
  }

  function collectTranslationUnits(roots, scope, elementState, targetLangId = 'zh-TW') {
    const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const stats = { units: 0, mixedSkipped: 0, outSkipped: 0, ms: 0 };

    if (!Array.isArray(roots) || roots.length === 0) {
      lastSegmentationStats = stats;
      return [];
    }

    preparePdfOverlayLayers(roots);
    segmentationExtractCache = new WeakMap();

    const styleCache = new Map();
    const visited = new Set();
    const claimedSet = new Set();
    const results = [];
    const runsToMeasure = []; // measured together at the end: one layout instead of one per run
    const liTailRuns = new Set();

    const tryClaimUnit = (candidateEl, isSemantic) => {
      if (!candidateEl || !candidateEl.isConnected) return false;
      if (candidateEl.shadowRoot) return false;
      if (elementState && elementState.has(candidateEl)) return false;
      if (candidateEl.hasAttribute('data-kct-has-trans')) return false;

      const host = resolveInlineHost(candidateEl);
      if (!host || !host.isConnected || host.shadowRoot) return false;
      if (claimedSet.has(host)) return false;
      if (elementState && elementState.has(host)) return false;
      if (host.hasAttribute('data-kct-has-trans')) return false;
      if (host.querySelector(':scope > [data-kct-ui="trans"]')) return false;

      const lenient = isSemantic || isLenientStructuredHost(host);
      if (scope !== 'all' && !lenient && isUiControlHost(host)) {
        return false;
      }

      const extracted = extractBlockContentUncached(host, targetLangId);
      const { text } = extracted;
      if (isIdentifierHost(host, text)) {
        return false;
      }
      if (lenient) {
        const clean = String(text || '').replace(PLACEHOLDER_STRIP_RE, '').replace(/\s+/g, ' ').trim();
        if (!clean || !LETTER_RE.test(clean)) return false;
      } else {
        if (!isMeaningfulLeafText(text)) return false;
      }

      segmentationExtractCache.set(host, extracted);
      claimedSet.add(host);
      if (host !== candidateEl) {
        let cur = host.parentElement;
        while (cur && cur !== candidateEl) {
          claimedSet.add(cur);
          cur = cur.parentElement;
        }
      }
      results.push(host);
      stats.units += 1;
      return true;
    };

    const scanInlineSubtree = (rootInline, insideLiRoot) => {
      const sub = {
        ifcText: '',
        nonLinkTextLen: 0,
        links: [],
        innerBoxes: [],
        innerNestedLists: [],
        innerWalkableOuts: [],
        hasClaimedDescendant: false,
        hasForbiddenControl: false,
        hasLiveControl: false
      };

      const walkInline = (node, insideLink) => {
        if (node.nodeType === Node.TEXT_NODE) {
          const val = node.nodeValue || '';
          if (val) {
            sub.ifcText += val;
            if (!insideLink) {
              sub.nonLinkTextLen += val.trim().length;
            }
          }
          return;
        }
        if (node.nodeType !== Node.ELEMENT_NODE) return;
        if (RUBY_READING_TAGS.has(node.tagName)) return;

        if (elementState && elementState.has(node)) {
          sub.hasClaimedDescendant = true;
        }
        if (node.hasAttribute('data-kct-has-trans')) {
          sub.hasClaimedDescendant = true;
        }

        if (node !== rootInline) {
          if (scope !== 'all' && isExcludedChromeElement(node)) {
            stats.outSkipped += 1;
            return;
          }
          const info = getLayoutInfo(node, styleCache);
          if (info.role === 'OUT') {
            if (info.walkableOut) {
              sub.innerWalkableOuts.push(node);
            } else {
              stats.outSkipped += 1;
              const live = info.hardReason === 'control' || LIVE_MEDIA_TAGS.has(node.tagName) || node.matches(LIVE_CONTROL_SELECTOR);
              if (
                (live || info.hardReason === 'media') &&
                hasVisibleControlStyle(node, styleCache)
              ) {
                sub.hasForbiddenControl = true;
                if (live) sub.hasLiveControl = true;
              }
            }
            return;
          }
          if (info.role === 'BOX') {
            if (insideLiRoot && (node.tagName === 'UL' || node.tagName === 'OL')) {
              sub.innerNestedLists.push(node);
            } else {
              sub.innerBoxes.push(node);
            }
            return;
          }
          if (info.atomicInline) {
            return;
          }
          if (BLOCKING_MEDIA_TAGS.has(node.tagName)) {
            sub.hasForbiddenControl = true;
            return;
          }
          if (node.shadowRoot) {
            sub.innerBoxes.push(node);
            return;
          }
        }

        if (node.tagName === 'SLOT' && node.assignedNodes && node.assignedNodes().length > 0) {
          sub.hasForbiddenControl = true;
          sub.hasLiveControl = true;
          return;
        }

        let nextInsideLink = insideLink;
        if (node.tagName === 'A' && node.hasAttribute('href') && !insideLink) {
          sub.links.push(node);
          nextInsideLink = true;
        }

        for (const child of node.childNodes) {
          walkInline(child, nextInsideLink);
        }
      };

      walkInline(rootInline, false);
      return sub;
    };

    const walkShadowRoot = (shadowRoot, shadowDepth) => {
      if (!shadowRoot || shadowDepth > 5) return;
      for (const child of shadowRoot.childNodes) {
        if (child.nodeType !== Node.ELEMENT_NODE) continue;
        if (scope !== 'all' && isExcludedChromeElement(child)) {
          stats.outSkipped += 1;
          continue;
        }
        const info = getLayoutInfo(child, styleCache);
        if (info.role === 'OUT' && !info.walkableOut) {
          stats.outSkipped += 1;
          continue;
        }
        visitContainer(child, shadowDepth);
      }
    };

    // Claims a run of sibling text/inline nodes by wrapping it. `lenient`: the parent is semantic, so
    // short text counts too.
    const claimTextRun = (nodes, text, lenient) => {
      if (!LETTER_RE.test(text) || (!lenient && !isMeaningfulLeafText(text))) return null;
      if (!shouldTranslateText(text, targetLangId, getSourceLang(nodes[0].parentElement))) return null;
      const key = nodes.map((node) => node.textContent).filter((part) => /\S/.test(part)).join('');
      if (rejectedRunTexts.has(key) || displacedRunTexts.get(nodes[0].parentElement)?.has(key)) return null;
      // Decide on the extracted text too before touching the page: moving nodes drops focus and selection.
      const parent = nodes[0].parentElement;
      if (!lenient && !isLenientStructuredHost(parent) && !isMeaningfulLeafText(extractBlockContentUncached(parent, targetLangId, nodes).text)) return null;
      const run = wrapTextRun(nodes, key);
      if (!run) return null;
      const css = classifyRunCss(run);
      if (css === 'displaced') {
        rejectDisplacedRun(run);
        return null;
      }
      if (tryClaimUnit(run, lenient)) {
        if (css === 'measure') runsToMeasure.push(run);
        return run;
      }
      rejectTextRun(run); // unwrapping looks like new page content, so a retry would loop forever
      return null;
    };

    // <li>Intro:<ul>…</ul>Tail</li>: the LI unit ends at the nested list, so the tail gets its own unit.
    const claimLiTail = (li) => {
      const children = Array.from(li.childNodes);
      const listIdx = children.findIndex((node) => node.tagName === 'UL' || node.tagName === 'OL');
      if (listIdx === -1) return;
      let run = [];
      let text = '';
      const flush = () => {
        const claimed = run.length > 0 && claimTextRun(run, text, true);
        if (claimed) liTailRuns.add(claimed);
        run = [];
        text = '';
      };
      for (const node of children.slice(listIdx + 1)) {
        if (node.nodeType === Node.TEXT_NODE) {
          if (!/\S/.test(node.nodeValue || '')) continue;
          run.push(node);
          text += node.nodeValue;
          continue;
        }
        if (node.nodeType !== Node.ELEMENT_NODE) continue;
        const info = getLayoutInfo(node, styleCache);
        const plainInline = info.role === 'INLINE' && !node.hasAttribute('data-kct-run') &&
          !node.querySelector('[data-kct-has-trans], [data-kct-run]') && !node.querySelector(LIVE_CONTROL_SELECTOR);
        if (!plainInline) {
          flush();
          continue;
        }
        run.push(node);
        if (!info.atomicInline) text += node.textContent || '';
      }
      flush();
    };

    const visitContainer = (el, shadowDepth) => {
      if (!el || el.nodeType !== Node.ELEMENT_NODE || !el.isConnected) return;
      if (visited.has(el)) return;
      visited.add(el);

      const isLi = el.tagName === 'LI';
      const isAlreadyClaimed = (
        claimedSet.has(el) ||
        (elementState && elementState.has(el)) ||
        el.hasAttribute('data-kct-has-trans') ||
        Boolean(el.querySelector(':scope > [data-kct-ui="trans"]'))
      );

      // Shadow host: never claim the host itself; walk its shadow DOM and light DOM children
      if (el.shadowRoot) {
        if (shadowDepth < 5 && !el.matches(SHADOW_SKIP_SELECTOR)) {
          walkShadowRoot(el.shadowRoot, shadowDepth + 1);
        }
        for (const child of el.childNodes) {
          if (child.nodeType !== Node.ELEMENT_NODE) continue;
          if (scope !== 'all' && isExcludedChromeElement(child)) {
            stats.outSkipped += 1;
            continue;
          }
          const cInfo = getLayoutInfo(child, styleCache);
          if (cInfo.role === 'OUT' && !cInfo.walkableOut) {
            stats.outSkipped += 1;
            continue;
          }
          visitContainer(child, shadowDepth);
        }
        return;
      }

      if (isAlreadyClaimed) {
        // Still recurse into nested UL/OL inside an already-translated LI
        if (isLi) {
          for (const child of el.childNodes) {
            if (child.nodeType === Node.ELEMENT_NODE && (child.tagName === 'UL' || child.tagName === 'OL')) {
              visitContainer(child, shadowDepth);
            }
          }
          claimLiTail(el);
        }
        return;
      }

      const isSemantic = SEMANTIC_BLOCK_TAGS.has(el.tagName);

      // Collect effective children in DOM order, transparently flattening display: contents
      const items = [];
      let ownIfcText = '';
      let ownNonLinkTextLen = 0;
      const ifcLinks = [];
      let hasClaimedInIfc = false;
      let hasForbiddenInIfc = false;
      let hasLiveInIfc = false;

      const collectChildList = (parentNode) => {
        for (const child of parentNode.childNodes) {
          if (child.nodeType === Node.TEXT_NODE) {
            const val = child.nodeValue || '';
            if (val.trim().length > 0) {
              ownIfcText += val;
              ownNonLinkTextLen += val.trim().length;
              items.push({ kind: 'TEXT', node: child, text: val });
            }
            continue;
          }
          if (child.nodeType !== Node.ELEMENT_NODE) continue;
          if (RUBY_READING_TAGS.has(child.tagName)) continue;

          if (child.tagName === 'SLOT' && child.assignedNodes && child.assignedNodes().length > 0) {
            items.push({ kind: 'BARRIER', node: child });
            continue;
          }

          if (scope !== 'all' && isExcludedChromeElement(child)) {
            stats.outSkipped += 1;
            continue;
          }

          const info = getLayoutInfo(child, styleCache);

          if (info.role === 'CONTENTS') {
            if (child.shadowRoot) {
              items.push({ kind: 'BOX', node: child });
            } else {
              collectChildList(child);
            }
            continue;
          }

          if (info.role === 'OUT') {
            if (info.walkableOut) {
              items.push({ kind: 'WALKABLE_OUT', node: child });
            } else {
              stats.outSkipped += 1;
              const live = info.hardReason === 'control' || LIVE_MEDIA_TAGS.has(child.tagName) || child.matches(LIVE_CONTROL_SELECTOR);
              if (
                (live || (!isSemantic && info.hardReason === 'media')) &&
                hasVisibleControlStyle(child, styleCache)
              ) {
                // Live controls/media cannot be cloned into a translation (state, listeners, ids):
                // they split the block even inside semantic tags.
                items.push({ kind: 'BARRIER', node: child });
              }
            }
            continue;
          }

          if (info.role === 'BOX') {
            if (isLi && (child.tagName === 'UL' || child.tagName === 'OL')) {
              items.push({ kind: 'NESTED_LIST', node: child });
            } else {
              items.push({ kind: 'BOX', node: child });
            }
            continue;
          }

          // INLINE
          if (info.atomicInline) {
            items.push({ kind: 'IFC_ATOMIC', node: child });
            continue;
          }

          if (child.tagName === 'BR' || child.tagName === 'WBR') {
            items.push({ kind: 'IFC_BR', node: child });
            continue;
          }

          if (BLOCKING_MEDIA_TAGS.has(child.tagName)) {
            if (!isSemantic) {
              items.push({ kind: 'BARRIER', node: child });
            }
            continue;
          }

          if (child.shadowRoot) {
            items.push({ kind: 'BOX', node: child });
            continue;
          }

          // inline-block / inline-flex / inline-grid / inline-table are atomic inline boxes: inside a
          // sentence they are part of it; a row made only of them (cards, chips) is a row of cells.
          if (/^inline-(block|flex|grid|table)/.test(info.display || '')) {
            const aSub = scanInlineSubtree(child, isLi);
            if (aSub.hasClaimedDescendant) hasClaimedInIfc = true;
            if (aSub.hasForbiddenControl) hasForbiddenInIfc = true;
            if (aSub.hasLiveControl) hasLiveInIfc = true;
            items.push({ kind: 'IFC_EL', node: child, sub: aSub, atomicBox: true });
            continue;
          }

          if (hasLongBreakText(child)) {
            items.push({ kind: 'BOX', node: child });
            continue;
          }

          const sub = scanInlineSubtree(child, isLi);
          if (sub.hasClaimedDescendant) hasClaimedInIfc = true;
          if (sub.hasForbiddenControl) hasForbiddenInIfc = true;
          if (sub.hasLiveControl) hasLiveInIfc = true;

          const hasSubstantiveInnerBox = sub.innerBoxes.some((b) => isSubstantiveBox(b, styleCache, scope));
          if (hasSubstantiveInnerBox) {
            if (sub.ifcText) ownIfcText += sub.ifcText;
            items.push({ kind: 'INLINE_WITH_BOX', node: child, sub });
          } else {
            if (sub.ifcText) ownIfcText += sub.ifcText;
            ownNonLinkTextLen += sub.nonLinkTextLen;
            for (const a of sub.links) ifcLinks.push(a);
            items.push({ kind: 'IFC_EL', node: child, sub });
          }
        }
      };

      collectChildList(el);

      // Resolve atomic inline boxes now that the surrounding text is known.
      const sentenceAround = LETTER_RE.test(ownIfcText);
      for (const item of items) {
        if (!item.atomicBox) continue;
        const holdsBlocks = item.sub.innerBoxes.some((box) => isSubstantiveBox(box, styleCache, scope));
        if (holdsBlocks || (!sentenceAround && LETTER_RE.test(item.sub.ifcText))) {
          item.kind = 'BOX';
        } else {
          if (item.sub.ifcText) ownIfcText += item.sub.ifcText;
          ownNonLinkTextLen += item.sub.nonLinkTextLen;
          for (const a of item.sub.links) ifcLinks.push(a);
        }
      }

      const hasOwnLetters = LETTER_RE.test(ownIfcText);

      // Case 1: Pure layout container (no own IFC letters) -> recurse into child containers in DOM order
      if (!hasOwnLetters) {
        for (const item of items) {
          if (item.kind === 'BOX' || item.kind === 'NESTED_LIST' || item.kind === 'WALKABLE_OUT') {
            visitContainer(item.node, shadowDepth);
          } else if (item.kind === 'INLINE_WITH_BOX') {
            for (const b of item.sub.innerBoxes) visitContainer(b, shadowDepth);
            for (const nl of item.sub.innerNestedLists) visitContainer(nl, shadowDepth);
            for (const wo of item.sub.innerWalkableOuts) visitContainer(wo, shadowDepth);
          } else if (item.kind === 'IFC_EL') {
            for (const nl of item.sub.innerNestedLists) visitContainer(nl, shadowDepth);
            for (const wo of item.sub.innerWalkableOuts) visitContainer(wo, shadowDepth);
          }
        }
        return;
      }

      // Case 2: Container has own IFC text. Determine whether any BOX/BARRIER splits it.
      const splitAtBreaks = hasLongBreakText(el);
      let hasBlockingChild = splitAtBreaks;
      for (const item of items) {
        if (item.kind === 'BOX') {
          item.substantive = isSubstantiveBox(item.node, styleCache, scope);
          if (item.substantive) hasBlockingChild = true;
        } else if (item.kind === 'INLINE_WITH_BOX' || item.kind === 'BARRIER') {
          hasBlockingChild = true;
        }
      }

      // Step 3: Single clean IFC (no text-bearing BOX children, no already-claimed inline descendants)
      if (!hasBlockingChild && !hasClaimedInIfc) {
        // Generic container whose inline descendant contains visible controls/media (e.g. <div><a><img><span>Title</span></a></div>):
        // descend into inline children instead of destroying the control/media.
        if ((!isSemantic && hasForbiddenInIfc) || hasLiveInIfc) {
          for (const item of items) {
            if (item.kind === 'IFC_EL' && item.sub.hasForbiddenControl) {
              visitContainer(item.node, shadowDepth);
            } else if (item.kind === 'IFC_EL' && LETTER_RE.test(item.sub.ifcText)) {
              tryClaimUnit(item.node, false);
            } else if (item.kind === 'TEXT' && LETTER_RE.test(item.text)) {
              stats.mixedSkipped += 1;
            } else if (item.kind === 'NESTED_LIST' || item.kind === 'WALKABLE_OUT') {
              visitContainer(item.node, shadowDepth);
            }
          }
          return;
        }

        // Link-wrapper deferral: a <div>/<span> wrapping links with <4 chars of own non-link text
        // defers to its <a> children (keeps multi-link bars/tags independent & clickable).
        if (
          (el.tagName === 'DIV' || el.tagName === 'SPAN') &&
          ifcLinks.length > 0 &&
          ownNonLinkTextLen < 4
        ) {
          if (ifcLinks.length === 1 && resolveInlineHost(el) === ifcLinks[0]) {
            tryClaimUnit(el, false);
          } else {
            for (const a of ifcLinks) {
              tryClaimUnit(a, false);
            }
          }
        } else {
          tryClaimUnit(el, isSemantic);
        }

        // Step 5 & 7: Always recurse into nested UL/OL inside LI and into walkable OUT boxes (floats/absolute)
        for (const item of items) {
          if (item.kind === 'NESTED_LIST' || item.kind === 'WALKABLE_OUT') {
            visitContainer(item.node, shadowDepth);
          } else if (item.kind === 'IFC_EL') {
            for (const nl of item.sub.innerNestedLists) visitContainer(nl, shadowDepth);
            for (const wo of item.sub.innerWalkableOuts) visitContainer(wo, shadowDepth);
          }
        }
        if (isLi) claimLiTail(el);
        return;
      }

      // Step 4: Mixed content (own IFC text + substantive BOX / BARRIER children)
      // Split effective child list into maximal IFC runs between split boundaries in DOM order.
      const flushRun = (run) => {
        if (run.length === 0) return;

        const significant = [];
        let runText = '';
        let hasBareText = false;

        for (const it of run) {
          if (it.kind === 'IFC_BR') continue;
          significant.push(it);
          if (it.kind === 'TEXT') {
            runText += it.text;
            if (LETTER_RE.test(it.text)) hasBareText = true;
          } else if (it.kind === 'IFC_EL') {
            runText += it.sub.ifcText;
          }
        }

        if (!LETTER_RE.test(runText)) return;

        if (!hasBareText && significant.length === 1 && significant[0].kind === 'IFC_EL') {
          const loneItem = significant[0];
          if (loneItem.sub.hasClaimedDescendant) {
            visitContainer(loneItem.node, shadowDepth);
          } else if (!isSemantic && loneItem.sub.hasForbiddenControl) {
            visitContainer(loneItem.node, shadowDepth);
          } else {
            tryClaimUnit(loneItem.node, isSemantic && loneItem.node.hasAttribute('data-kct-run'));
            for (const nl of loneItem.sub.innerNestedLists) visitContainer(nl, shadowDepth);
            for (const wo of loneItem.sub.innerWalkableOuts) visitContainer(wo, shadowDepth);
          }
          return;
        }

        // Bare text (or several inline siblings) next to a control or block: wrap the run, unless it
        // holds something a wrapper must not take over.
        const wrappable = significant.every((it) => it.kind !== 'IFC_EL' || !(
          it.sub.hasClaimedDescendant || it.sub.hasLiveControl || it.sub.innerNestedLists.length || it.sub.innerWalkableOuts.length
        ));
        if (wrappable && claimTextRun(significant.map((it) => it.node), runText, isSemantic)) return;
        stats.mixedSkipped += 1;
        for (const it of significant) {
          if (it.kind === 'IFC_EL') {
            for (const nl of it.sub.innerNestedLists) visitContainer(nl, shadowDepth);
            for (const wo of it.sub.innerWalkableOuts) visitContainer(wo, shadowDepth);
          }
        }
      };

      let currentRun = [];
      for (const item of items) {
        if (
          item.kind === 'TEXT' ||
          item.kind === 'IFC_EL' ||
          item.kind === 'IFC_ATOMIC' ||
          item.kind === 'IFC_BR'
        ) {
          if (splitAtBreaks && item.kind === 'IFC_BR' && isParagraphBreak(item.node)) {
            flushRun(currentRun);
            currentRun = [];
          }
          currentRun.push(item);
          continue;
        }

        if (item.kind === 'WALKABLE_OUT') {
          // Out-of-flow boxes do not split the in-flow run, but must be walked independently.
          continue;
        }

        if (item.kind === 'BOX' && !item.substantive) {
          continue;
        }

        // Split boundary: substantive BOX, INLINE_WITH_BOX, BARRIER, or NESTED_LIST
        flushRun(currentRun);
        currentRun = [];

        if (item.kind === 'BOX' || item.kind === 'NESTED_LIST') {
          visitContainer(item.node, shadowDepth);
        } else if (item.kind === 'INLINE_WITH_BOX') {
          if (LETTER_RE.test(item.sub.ifcText)) {
            stats.mixedSkipped += 1;
          }
          for (const b of item.sub.innerBoxes) visitContainer(b, shadowDepth);
          for (const nl of item.sub.innerNestedLists) visitContainer(nl, shadowDepth);
          for (const wo of item.sub.innerWalkableOuts) visitContainer(wo, shadowDepth);
        }
      }
      flushRun(currentRun);

      // Walk any out-of-flow boxes encountered in this mixed container
      for (const item of items) {
        if (item.kind === 'WALKABLE_OUT') {
          visitContainer(item.node, shadowDepth);
        }
      }
    };

    const uniqueRoots = roots.length > 1
      ? dedupeTopmost(roots.filter((r) => r && r.nodeType === Node.ELEMENT_NODE && r.isConnected))
      : roots.filter((r) => r && r.nodeType === Node.ELEMENT_NODE && r.isConnected);

    for (const root of uniqueRoots) {
      if (root.closest && isInsideSkippedAncestor(root)) continue;
      if (scope !== 'all' && root.closest && isInsideExcludedChrome(root)) continue;
      const rootInfo = getLayoutInfo(root, styleCache);
      if (rootInfo.role === 'OUT' && !rootInfo.walkableOut) {
        stats.outSkipped += 1;
        continue;
      }
      visitContainer(root, 0);
    }

    // A unit never contains another unit: the outer host renders its whole inline content, so an
    // inner host (e.g. a float walked separately) would be moved into the outer's original wrapper.
    let finalUnits = results;
    if (results.length > 1) {
      const hostSet = new Set(results);
      finalUnits = results.filter((u) => {
        let crossedNestedList = liTailRuns.size > 0 && liTailRuns.has(u.closest('[data-kct-run]'));
        for (let cur = u.parentElement; cur; cur = cur.parentElement) {
          // An LI host only renders its own text up to its nested <ul>/<ol>; units inside that
          // nested list are separate units, not nested ones.
          if ((cur.tagName === 'UL' || cur.tagName === 'OL') && cur.parentElement && cur.parentElement.closest('li')) {
            crossedNestedList = true;
          }
          if (hostSet.has(cur) && !(cur.tagName === 'LI' && crossedNestedList)) {
            stats.nestedDropped = (stats.nestedDropped || 0) + 1;
            return false;
          }
        }
        return true;
      });
    }

    const squeezed = new Set(runsToMeasure.filter((run) => run.isConnected && isRunTooSmall(run)));
    if (squeezed.size > 0) {
      finalUnits = finalUnits.filter((u) => !squeezed.has(u));
      for (const run of squeezed) rejectDisplacedRun(run);
    }

    const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
    stats.ms = Math.round((t1 - t0) * 10) / 10;
    stats.units = finalUnits.length;
    lastSegmentationStats = stats;

    return finalUnits;
  }

  function collectUniversalCandidateElementsLegacy(roots, scope, elementState) {
    if (!Array.isArray(roots) || roots.length === 0) return [];

    preparePdfOverlayLayers(roots);

    const claimedSet = new Set();
    const pass1 = [];
    const pass2 = [];

    // Pass 1: Semantic prose & structure blocks
    for (const root of roots) {
      if (!root) continue;
      const semanticCandidates = queryAllDeep(root, BLOCK_SELECTOR);
      for (const el of semanticCandidates) {
        if (claimedSet.has(el)) continue;
        if (shouldSkipBlock(el, scope, elementState)) continue;

        const host = resolveInlineHost(el);
        if (claimedSet.has(host) || elementState?.has(host)) continue;

        let cur = host;
        while (cur) {
          claimedSet.add(cur);
          if (cur === el) break;
          cur = cur.parentElement;
        }
        claimedSet.add(el);
        pass1.push(host);
      }
    }

    // Pass 2: Universal div / span / a / label leaf text blocks for modern SPAs (ordered cheapest-first)
    const tryClaimLeaf = (el) => {
      if (!el || el.nodeType !== Node.ELEMENT_NODE) return false;
      if (!LEAF_CANDIDATE_TAGS.has(el.tagName)) return false;
      if (el.shadowRoot) return false; // Never wrap a Shadow DOM host or its slotted projection breaks
      if (claimedSet.has(el) || hasClaimedAncestor(el, claimedSet)) return false;
      if (elementState && elementState.has(el)) return false;
      if (el.hasAttribute('data-kct-has-trans')) return false;

      const rawText = String(el.textContent || '').trim();
      if (rawText.length < 4) return false;

      if (el.querySelector(CHILD_BLOCK_SELECTOR)) return false;
      if (el.querySelector(LEAF_FORBIDDEN_DESCENDANT_SELECTOR)) return false;
      if (el.querySelector('[data-kct-ui="trans"]')) return false;
      if (el.closest(SKIP_ANCESTOR_SELECTOR)) return false;
      if (scope !== 'all' && (isInsideExcludedChrome(el) || el.closest(LEAF_UI_CONTROL_SELECTOR))) {
        return false;
      }

      // If a <div> or <span> only wraps <a> link(s) with no own substantial text outside links,
      // defer to the <a> element(s) so hyperlinks remain clickable in replace mode
      if ((el.tagName === 'DIV' || el.tagName === 'SPAN') && el.querySelector('a[href]')) {
        let ownTextLen = 0;
        for (const cn of el.childNodes) {
          if (cn.nodeType === Node.TEXT_NODE) {
            ownTextLen += cn.nodeValue.trim().length;
          }
        }
        if (ownTextLen < 4) return false;
      }

      if (!isElementVisible(el)) return false;

      const { text } = extractBlockContent(el);
      if (!isMeaningfulLeafText(text)) return false;

      claimedSet.add(el);
      pass2.push(el);
      return true;
    };

    const walkLeafCandidates = (rootNode, depth = 0) => {
      if (!rootNode || depth > 5) return;

      if (rootNode.nodeType === Node.ELEMENT_NODE) {
        if (
          claimedSet.has(rootNode) ||
          (elementState && elementState.has(rootNode)) ||
          rootNode.matches('[data-kct-ui], [data-kct-has-trans]') ||
          rootNode.matches(SKIP_ANCESTOR_SELECTOR)
        ) {
          return;
        }
        if (tryClaimLeaf(rootNode)) {
          return;
        }
      }

      const walker = document.createTreeWalker(rootNode, NodeFilter.SHOW_ELEMENT, {
        acceptNode(node) {
          if (claimedSet.has(node)) return NodeFilter.FILTER_REJECT;
          if (elementState && elementState.has(node)) return NodeFilter.FILTER_REJECT;
          if (node.matches && (
            node.matches('[data-kct-ui], [data-kct-has-trans]') ||
            node.matches(SKIP_ANCESTOR_SELECTOR)
          )) {
            return NodeFilter.FILTER_REJECT;
          }
          if (scope !== 'all' && node.matches && node.matches(NAV_EXCLUDE_SELECTOR)) {
            return NodeFilter.FILTER_REJECT;
          }
          return NodeFilter.FILTER_ACCEPT;
        }
      });

      let current;
      while ((current = walker.nextNode())) {
        if (current.shadowRoot && depth < 5) {
          walkLeafCandidates(current.shadowRoot, depth + 1);
        }
        tryClaimLeaf(current);
      }
    };

    for (const root of roots) {
      if (!root) continue;
      walkLeafCandidates(root, 0);
    }

    if (pass2.length === 0) return pass1;
    if (pass1.length === 0) return pass2;

    const combined = [...pass1, ...pass2];
    combined.sort((a, b) => {
      if (a === b) return 0;
      const pos = a.compareDocumentPosition(b);
      if (pos & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
      if (pos & Node.DOCUMENT_POSITION_PRECEDING) return 1;
      return 0;
    });
    return combined;
  }

  function collectUniversalCandidateElements(roots, scope, elementState, targetLangId = 'zh-TW') {
    return collectTranslationUnits(roots, scope, elementState, targetLangId);
  }

  globalThis.KCTSiteAnalyzer = {
    isCompositeLayoutBlock,
    classifyLayoutRole,
    collectTranslationUnits,
    collectUniversalCandidateElementsLegacy,
    getLastSegmentationStats,
    BLOCK_SELECTOR,
    SKIP_ANCESTOR_SELECTOR,
    NAV_EXCLUDE_SELECTOR,
    LESSON_CELL_SELECTOR,
    COURSE_CONTAINER_SELECTOR,
    INLINE_PROTECT_SELECTOR,
    isTopFrame,
    isElementVisible,
    classifyPage,
    findVisibleOverlayRoots,
    findContentRoots,
    queryAllDeep,
    isStandaloneCodeOrFormulaExpression,
    shouldTranslateText,
    probeTypography,
    extractBlockContent,
    readBlockText,
    getSourceLang,
    isInsideSkippedAncestor,
    isInsideExcludedChrome,
    resetHiddenSkipped,
    hasRevealedContent,
    unwrapTextRun,
    rejectTextRun,
    resetRejectedRuns,
    shouldSkipBlock,
    preparePdfOverlayLayers,
    restorePdfOverlayLayers,
    collectUniversalCandidateElements
  };
})();

(() => {
  if (globalThis.KCTCodeOverlay) return;

  const { hashText } = globalThis.KCTConfig;
  const { isElementVisible, shouldTranslateText } = globalThis.KCTSiteAnalyzer;

  const STATIC_COMMENT_SELECTOR = [
    'span.c1',
    'span.c',
    'span.cm',
    'span.cs',
    'span.ch',
    'span.token.comment',
    'span.hljs-comment',
    'span.pl-c'
  ].join(', ');

  const PRAGMA_COMMENT_REGEX = /^(?:type:\s*ignore|noqa\b|pylint:|pyright:|mypy:|eslint-|@ts-|prettier-ignore|noinspection|-\*-|coding[:=]|!\/|In\s*\[|Out\s*\[|%%\w+|%%|[-=*#_~]{3,}$)/i;

  function ensureAdapterState(state) {
    if (!state.commentState) state.commentState = new WeakMap();
    if (!state.cmOverlayBySpan) state.cmOverlayBySpan = new WeakMap();
    if (!state.cmSpanByOverlay) state.cmSpanByOverlay = new WeakMap();
    if (!state.commentCacheByBody) state.commentCacheByBody = new Map();
    if (!state.monacoOverlaysByEditor) state.monacoOverlaysByEditor = new WeakMap();
    if (!state.monacoQueuedKeys) state.monacoQueuedKeys = new WeakMap();
    return state;
  }

  function getTextOffsetInParent(parent, targetNode) {
    let offset = 0;
    const walker = document.createTreeWalker(parent, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      if (targetNode === node || targetNode.contains(node)) {
        return offset;
      }
      offset += node.nodeValue ? node.nodeValue.length : 0;
    }
    return -1;
  }

  // Which comment markers are real in each editor language. Anything not listed here is unknown and
  // gets the strict rules below, because a wrong guess covers source code with a translation.
  const HASH_LANGUAGES = 'python ipython shell shellscript bash sh zsh fish yaml toml dockerfile ruby perl r makefile cmake julia elixir powershell coffeescript coffee graphql properties ini tcl nix';
  const SLASH_LANGUAGES = 'javascript javascriptreact typescript typescriptreact jsx tsx c cpp csharp java go rust swift kotlin scala dart objective-c scss less groovy proto protobuf solidity sol json jsonc json5';
  const COMMENT_SYNTAX = new Map([
    ...HASH_LANGUAGES.split(' ').map((id) => [id, { hash: true, slash: false, block: false }]),
    ...SLASH_LANGUAGES.split(' ').map((id) => [id, { hash: false, slash: true, block: true }]),
    ...['php', 'hcl', 'terraform'].map((id) => [id, { hash: true, slash: true, block: true }]),
    ...['css', 'sql', 'mysql', 'pgsql', 'redshift'].map((id) => [id, { hash: false, slash: false, block: true }]),
    ...['html', 'xml', 'markdown', 'restructuredtext'].map((id) => [id, { hash: false, slash: false, block: false }])
  ]);
  const UNKNOWN_SYNTAX = { hash: true, slash: true, block: true, strict: true };

  function getCommentSyntax(ed) {
    const id = ed.querySelector('.cm-content[data-language]')?.getAttribute('data-language') ||
      (ed.closest('[data-mode-id]') || ed.querySelector('[data-mode-id]'))?.getAttribute('data-mode-id') || '';
    return COMMENT_SYNTAX.get(id.toLowerCase()) || UNKNOWN_SYNTAX;
  }

  function isHashComment(lineText, index, syntax) {
    if (index > 0 && !/\s/.test(lineText[index - 1])) return false; // $#, ${x#y}, url#hash
    return !syntax.strict || /^#+\s/.test(lineText.slice(index)); // not #ffffff, #header, #include
  }

  // Unknown language: a comment token starts with its marker, so a trailing marker only counts when
  // the editor gave it a span of its own (Python's `total // size` stays inside the code span).
  function spanStartsAt(entry, index, marker) {
    let acc = 0;
    for (const span of entry.leafSpans) {
      const text = String(span.textContent || '');
      if (index < acc + text.length) return text.slice(0, index - acc).trim() === '' && index >= acc && text.length > marker.length ? span : null;
      acc += text.length;
    }
    return null;
  }

  function isSlashComment(entry, index, syntax) {
    if (!syntax.strict) return true;
    const { rawText } = entry;
    if (rawText[index - 1] === ':' || !/^\/\/+(?:\s|$)/.test(rawText.slice(index))) return false;
    return rawText.slice(0, index).trim() === '' || spanStartsAt(entry, index, '//') !== null;
  }

  // Is the /* at `index` of line `lineIdx` really a comment, or a glob such as `rm -rf build/*`?
  function isBlockCommentOpen(lines, lineIdx, index, syntax) {
    if (!syntax.strict) return true;
    const entry = lines[lineIdx];
    const { rawText } = entry;
    if (index > 0 && !/[\s;{}(),]/.test(rawText[index - 1])) return false;
    if (/[./]/.test(rawText[index + 2] || '')) return false;
    if (rawText.indexOf('*/', index + 2) !== -1) return true;
    const rest = lines.slice(lineIdx + 1);
    if (rest.some((line) => line.rawText.includes('*/'))) return true;
    // Closed below the viewport: every following line must then be drawn as the same comment token.
    const openSpan = spanStartsAt(entry, index, '/');
    return Boolean(openSpan) && rest.every((line) => line.leafSpans.every((span) => (
      span.className === openSpan.className || !String(span.textContent || '').trim()
    )));
  }

  // Quote that is still open after `lineText` when it is a Python triple quote, else null.
  function openTripleQuoteAfter(lineText, initialQuote) {
    let quote = initialQuote;
    for (let i = 0; i < lineText.length; i++) {
      const ch = lineText[i];
      const tri = lineText.slice(i, i + 3);
      if (quote) {
        if (ch === '\\') i += 1;
        else if (quote.length === 3 ? tri === quote : ch === quote) {
          i += quote.length - 1;
          quote = null;
        }
      } else if (ch === '#') {
        break;
      } else if (tri === "'''" || tri === '"""') {
        quote = tri;
        i += 2;
      } else if (ch === "'" || ch === '"') {
        quote = ch;
      }
    }
    return quote && quote.length === 3 ? quote : null;
  }

  function isCommentOffsetInPythonLine(lineText, targetOffset, initialQuote = null) {
    if (targetOffset < 0) return false;
    let quote = initialQuote;
    for (let i = 0; i < targetOffset; i++) {
      const ch = lineText[i];
      if (quote) {
        if (ch === '\\') {
          i += 1;
          continue;
        }
        if (quote.length === 3) {
          if (lineText.slice(i, i + 3) === quote) {
            quote = null;
            i += 2;
          }
        } else if (ch === quote) {
          quote = null;
        }
      } else {
        if (ch === '#') {
          return i === targetOffset;
        }
        const tri = lineText.slice(i, i + 3);
        if (tri === "'''" || tri === '"""') {
          quote = tri;
          i += 2;
        } else if (ch === "'" || ch === '"') {
          quote = ch;
        }
      }
    }
    return quote === null;
  }

  function findOutsideQuoteToken(lineText, tokens, accept) {
    const str = String(lineText || '');
    let quote = null;
    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      if (quote) {
        if (ch === '\\') {
          i += 1;
          continue;
        }
        if (ch === quote) quote = null;
        continue;
      }
      for (const tok of tokens) {
        if (str.startsWith(tok, i) && accept(i, tok)) {
          return { index: i, token: tok };
        }
      }
      if (ch === "'" || ch === '"' || ch === '`') {
        quote = ch;
      }
    }
    return null;
  }

  function findSingleLineCommentStart(entry, syntax) {
    const markers = [...(syntax.slash ? ['//'] : []), ...(syntax.hash ? ['#'] : [])];
    return findOutsideQuoteToken(entry.rawText, markers, (index, marker) => (
      marker === '#' ? isHashComment(entry.rawText, index, syntax) : isSlashComment(entry, index, syntax)
    ));
  }

  function findBlockCommentStart(lines, lineIdx, syntax) {
    if (!syntax.block) return null;
    return findOutsideQuoteToken(lines[lineIdx].rawText, ['/*'], (index) => isBlockCommentOpen(lines, lineIdx, index, syntax));
  }

  // # comments of a CodeMirror 6 editor: the element to cover and the parsed comment.
  function findCmComments(ed, targetLangId) {
    const syntax = getCommentSyntax(ed);
    if (!syntax.hash) return [];
    const found = [];
    let openQuote = null;
    for (const line of ed.querySelectorAll('.cm-line')) {
      const lineText = line.textContent || '';
      const lineQuote = openQuote;
      openQuote = openTripleQuoteAfter(lineText, lineQuote);
      if (!lineText.includes('#')) continue;
      const leafSpans = Array.from(line.querySelectorAll('span')).filter((s) => s.children.length === 0);
      for (const target of leafSpans.length > 0 ? leafSpans : [line]) {
        const info = parseTranslatableComment(target.textContent, targetLangId, false);
        if (!info) continue;
        const offset = (target === line ? 0 : getTextOffsetInParent(line, target)) + info.leadWs.length;
        if (!isCommentOffsetInPythonLine(lineText, offset, lineQuote)) continue;
        if (!isHashComment(lineText, offset, syntax)) continue;
        found.push({ target, info });
      }
    }
    return found;
  }

  function parseTranslatableComment(rawText, targetLangId = 'zh-TW', allowSlash = false) {
    const raw = String(rawText || '').replace(/\u00a0/g, ' ');
    if (!raw || raw.includes('\n')) return null;

    if (allowSlash) {
      const blockMatch = raw.match(/^(\s*)(\/\*+)(\s*)(.*?)(\s*\*\/)(\s*)$/);
      if (blockMatch) {
        const [, leadWs, openDelim, midWs, body, closePart] = blockMatch;
        const trimmedBody = body.trim();
        if (trimmedBody.length < 3) return null;
        if (PRAGMA_COMMENT_REGEX.test(trimmedBody)) return null;
        if (!shouldTranslateText(trimmedBody, targetLangId)) return null;
        return {
          leadWs,
          hashes: openDelim,
          midWs: midWs || ' ',
          body: trimmedBody,
          suffix: closePart || ' */'
        };
      }
    }

    const match = allowSlash
      ? raw.match(/^(\s*)(#+|\/\/+)(\s*)(.*)$/)
      : raw.match(/^(\s*)(#+)(\s*)(.*)$/);
    if (!match) return null;

    const [, leadWs, prefix, midWs, body] = match;
    const trimmedBody = body.trim();
    if (trimmedBody.length < 3) return null;
    if (PRAGMA_COMMENT_REGEX.test(trimmedBody)) return null;
    if (!shouldTranslateText(trimmedBody, targetLangId)) return null;

    return {
      leadWs,
      hashes: prefix,
      midWs: midWs || ' ',
      body: trimmedBody,
      suffix: ''
    };
  }

  function ensureCodeFontSizeVar(containerEl, sampleSpan) {
    if (!containerEl || containerEl.dataset.kctFontMeasured === '1') return;
    const fs = getComputedStyle(sampleSpan).fontSize;
    if (fs && fs !== '0px') {
      containerEl.style.setProperty('--kct-code-font-size', fs);
      containerEl.dataset.kctFontMeasured = '1';
    }
  }

  function resolveOpaqueBackground(el) {
    let cur = el;
    while (cur && cur.nodeType === Node.ELEMENT_NODE) {
      const bg = getComputedStyle(cur).backgroundColor;
      if (bg && bg !== 'transparent') {
        const m = bg.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\)/i);
        if (!m || m[4] === undefined || parseFloat(m[4]) > 0.85) {
          return m ? `rgb(${m[1]}, ${m[2]}, ${m[3]})` : bg;
        }
      }
      cur = cur.parentElement;
    }
    return document.body?.dataset?.jpThemeLight === 'false' ? '#202124' : '#ffffff';
  }

  function renderCmCommentOverlay(ed, span, fullComment, state) {
    if (!ed || !span || !ed.isConnected || !span.isConnected) return;
    const scroller = ed.querySelector('.cm-scroller');
    if (!scroller) return;

    if (getComputedStyle(scroller).position === 'static') {
      scroller.style.position = 'relative';
    }

    let layer = scroller.querySelector(':scope > [data-kct-ui="cm-layer"]');
    if (!layer) {
      layer = document.createElement('div');
      layer.className = 'kct-cm-layer';
      layer.setAttribute('data-kct-ui', 'cm-layer');
      layer.setAttribute('translate', 'no');
      scroller.appendChild(layer);
    }

    const scRect = scroller.getBoundingClientRect();
    const spRect = span.getBoundingClientRect();
    if (spRect.width === 0 || spRect.height === 0) return;

    let badge = state.cmOverlayBySpan.get(span);
    if (!badge || !badge.isConnected || badge.parentElement !== layer) {
      badge = document.createElement('div');
      badge.className = 'kct-cm-comment';
      badge.setAttribute('data-kct-ui', 'cm-comment');
      badge.setAttribute('translate', 'no');
      layer.appendChild(badge);
      state.cmOverlayBySpan.set(span, badge);
    }
    state.cmSpanByOverlay.set(badge, span);

    const spanStyle = getComputedStyle(span);
    const top = Math.round(spRect.top - scRect.top + scroller.scrollTop);
    const left = Math.floor(spRect.left - scRect.left + scroller.scrollLeft);
    const height = Math.ceil(spRect.height);
    const minWidth = Math.ceil(spRect.width + 6);
    const availWidth = Math.max(minWidth, Math.floor(scroller.clientWidth - left - 10));

    badge.textContent = fullComment;
    badge.style.top = `${top}px`;
    badge.style.left = `${left}px`;
    badge.style.height = `${height}px`;
    badge.style.minWidth = `${minWidth}px`;
    badge.style.maxWidth = `${availWidth}px`;
    badge.style.fontSize = spanStyle.fontSize || '14px';
    badge.style.lineHeight = `${height}px`;
    badge.style.fontStyle = spanStyle.fontStyle || 'italic';
    badge.style.color = spanStyle.color;
    badge.style.backgroundColor = resolveOpaqueBackground(ed);
  }

  function extractMonacoCommentBlocks(ed, targetLangId = 'zh-TW') {
    const viewLines = ed.querySelector('.view-lines');
    if (!viewLines) return [];
    const linesContent = ed.querySelector('.lines-content') || viewLines;
    const rawLines = Array.from(viewLines.querySelectorAll('.view-line'));
    if (rawLines.length === 0) return [];

    const parsedLines = rawLines
      .map((line) => {
        const topStyle = parseFloat(line.style?.top);
        const heightStyle = parseFloat(line.style?.height);
        const rect = typeof line.getBoundingClientRect === 'function' ? line.getBoundingClientRect() : null;
        const top = Number.isFinite(topStyle) ? topStyle : (rect ? rect.top : 0);
        const height = Number.isFinite(heightStyle) && heightStyle > 0
          ? heightStyle
          : (rect && rect.height > 0 ? rect.height : 20);
        const rawText = String(line.textContent || '').replace(/\u00a0/g, ' ');
        const leafSpans = Array.from(line.querySelectorAll('span')).filter(
          (s) => s.children.length === 0 && String(s.textContent || '').length > 0
        );
        return {
          line,
          top,
          height,
          rawText,
          leafSpans,
          sampleSpan: leafSpans[0] || line
        };
      })
      .sort((a, b) => a.top - b.top);

    const syntax = getCommentSyntax(ed);

    // Pre-scan: detect scrolled-in multi-line /* ... */ comment when opening /* is above viewport
    let inBlockComment = false;
    let firstOpenIdx = -1;
    let firstCloseIdx = -1;
    for (let i = 0; i < parsedLines.length; i++) {
      const txt = parsedLines[i].rawText;
      if (firstOpenIdx === -1 && findBlockCommentStart(parsedLines, i, syntax)) {
        firstOpenIdx = i;
      }
      if (firstCloseIdx === -1 && txt.includes('*/')) {
        firstCloseIdx = i;
      }
    }
    if (syntax.block && firstCloseIdx !== -1 && (firstOpenIdx === -1 || firstCloseIdx < firstOpenIdx)) {
      const closeSpan = parsedLines[firstCloseIdx].leafSpans.find((s) => (s.textContent || '').includes('*/'));
      const closeCls = closeSpan?.className || '';
      const prefixLines = parsedLines.slice(0, firstCloseIdx + 1).filter((l) => l.rawText.trim().length > 0);
      if (closeCls && prefixLines.length > 0 && prefixLines.every((l) => l.leafSpans.every((s) => s.className === closeCls))) {
        inBlockComment = true;
      }
    }

    const blocks = [];
    let currentPara = null;

    const flushPara = () => {
      if (!currentPara || currentPara.parts.length === 0) {
        currentPara = null;
        return;
      }
      const body = currentPara.parts.join(' ').replace(/\s+/g, ' ').trim();
      if (body.length >= 3 && !PRAGMA_COMMENT_REGEX.test(body) && shouldTranslateText(body, targetLangId)) {
        const totalHeight = Math.max(
          currentPara.firstHeight,
          (currentPara.lastTop + currentPara.lastHeight) - currentPara.firstTop
        );
        blocks.push({
          kind: 'block',
          blockKey: `${Math.round(currentPara.firstTop)}::${body}`,
          firstLine: currentPara.firstLine,
          lastLine: currentPara.lastLine,
          top: currentPara.firstTop,
          height: totalHeight,
          left: currentPara.left || 0,
          lineHeight: currentPara.firstHeight,
          sampleSpan: currentPara.sampleSpan,
          body,
          prefix: '',
          suffix: ''
        });
      }
      currentPara = null;
    };

    const appendParaLine = (entry, cleanText, leftOffset = 0) => {
      if (!cleanText) {
        flushPara();
        return;
      }
      const isSectionHeading = /^[A-Z][A-Z0-9 _-]{1,24}:\s/.test(cleanText);
      const hasVerticalGap = currentPara && Math.abs(entry.top - (currentPara.lastTop + currentPara.lastHeight)) > 4;
      if (currentPara && (isSectionHeading || hasVerticalGap)) {
        flushPara();
      }
      if (!currentPara) {
        currentPara = {
          parts: [cleanText],
          firstLine: entry.line,
          lastLine: entry.line,
          firstTop: entry.top,
          lastTop: entry.top,
          firstHeight: entry.height,
          lastHeight: entry.height,
          left: leftOffset,
          sampleSpan: entry.sampleSpan
        };
      } else {
        currentPara.parts.push(cleanText);
        currentPara.lastLine = entry.line;
        currentPara.lastTop = entry.top;
        currentPara.lastHeight = entry.height;
      }
    };

    const resolveSpanLeftOffset = (entry, charIdx) => {
      if (charIdx <= 0) return 0;
      let acc = 0;
      let targetSpan = null;
      for (const s of entry.leafSpans) {
        const len = String(s.textContent || '').length;
        if (charIdx >= acc && charIdx < acc + len) {
          targetSpan = s;
          break;
        }
        acc += len;
      }
      if (targetSpan && typeof targetSpan.getBoundingClientRect === 'function' && typeof linesContent.getBoundingClientRect === 'function') {
        const lr = linesContent.getBoundingClientRect();
        const sr = targetSpan.getBoundingClientRect();
        if (sr && lr && sr.width > 0 && sr.left > lr.left) {
          return Math.max(0, sr.left - lr.left);
        }
      }
      return Math.max(0, charIdx * 7.2);
    };

    const cleanBlockLineText = (rawSegment) =>
      String(rawSegment || '').replace(/^\s*\*+\s?/, '').trim();

    for (const [lineIdx, entry] of parsedLines.entries()) {
      const { rawText, top, height } = entry;

      if (inBlockComment) {
        const closeIdx = rawText.indexOf('*/');
        if (closeIdx !== -1) {
          const beforeClose = cleanBlockLineText(rawText.slice(0, closeIdx));
          if (beforeClose) {
            appendParaLine(entry, beforeClose, 0);
          }
          flushPara();
          inBlockComment = false;
        } else {
          appendParaLine(entry, cleanBlockLineText(rawText), 0);
        }
        continue;
      }

      const openTok = findBlockCommentStart(parsedLines, lineIdx, syntax);
      const lineTok = findSingleLineCommentStart(entry, syntax);

      // Handle whichever comment delimiter appears first on this line
      if (openTok && (!lineTok || openTok.index < lineTok.index)) {
        const afterOpenStart = openTok.index + 2;
        const closeIdx = rawText.indexOf('*/', afterOpenStart);
        const leadCode = rawText.slice(0, openTok.index).trim();
        const leftPx = leadCode ? resolveSpanLeftOffset(entry, openTok.index) : 0;

        if (closeIdx !== -1) {
          const innerBody = rawText.slice(afterOpenStart, closeIdx).trim();
          if (innerBody.length >= 3 && !PRAGMA_COMMENT_REGEX.test(innerBody) && shouldTranslateText(innerBody, targetLangId)) {
            blocks.push({
              kind: 'line',
              blockKey: `${Math.round(top)}::${innerBody}`,
              firstLine: entry.line,
              lastLine: entry.line,
              top,
              height,
              left: leftPx,
              lineHeight: height,
              sampleSpan: entry.sampleSpan,
              body: innerBody,
              prefix: leadCode ? '/* ' : '/* ',
              suffix: ' */'
            });
          }
        } else {
          inBlockComment = true;
          const afterOpen = cleanBlockLineText(rawText.slice(afterOpenStart));
          if (afterOpen) {
            appendParaLine(entry, afterOpen, leftPx);
          }
        }
        continue;
      }

      if (lineTok) {
        const body = rawText.slice(lineTok.index + lineTok.token.length).trim();
        if (body.length >= 3 && !PRAGMA_COMMENT_REGEX.test(body) && shouldTranslateText(body, targetLangId)) {
          const hasLeadingCode = rawText.slice(0, lineTok.index).trim().length > 0;
          const leftPx = hasLeadingCode ? resolveSpanLeftOffset(entry, lineTok.index) : 0;
          let targetSpan = entry.sampleSpan;
          let acc = 0;
          for (const s of entry.leafSpans) {
            const len = String(s.textContent || '').length;
            if (lineTok.index >= acc && lineTok.index < acc + len) {
              targetSpan = s;
              break;
            }
            acc += len;
          }
          blocks.push({
            kind: 'line',
            blockKey: `${Math.round(top)}::${body}`,
            firstLine: entry.line,
            lastLine: entry.line,
            top,
            height,
            left: leftPx,
            lineHeight: height,
            sampleSpan: targetSpan,
            body,
            prefix: `${lineTok.token} `,
            suffix: ''
          });
        }
      }
    }

    flushPara();
    return blocks;
  }

  function renderMonacoCommentOverlay(ed, block, translatedText, state) {
    if (!ed || !block || !ed.isConnected) return;
    const linesContent = ed.querySelector('.lines-content') || ed.querySelector('.view-lines');
    if (!linesContent) return;

    const scrollable = ed.querySelector('.monaco-scrollable-element') || ed;
    if (getComputedStyle(linesContent).position === 'static') {
      linesContent.style.position = 'relative';
    }

    let layer = linesContent.querySelector(':scope > [data-kct-ui="monaco-layer"]');
    if (!layer) {
      layer = document.createElement('div');
      layer.className = 'kct-monaco-layer';
      layer.setAttribute('data-kct-ui', 'monaco-layer');
      layer.setAttribute('translate', 'no');
      linesContent.appendChild(layer);
    }

    let overlayMap = state.monacoOverlaysByEditor.get(ed);
    if (!overlayMap) {
      overlayMap = new Map();
      state.monacoOverlaysByEditor.set(ed, overlayMap);
    }

    let badge = overlayMap.get(block.blockKey);
    if (!badge || !badge.isConnected || badge.parentElement !== layer) {
      badge = document.createElement('div');
      badge.setAttribute('data-kct-ui', 'monaco-comment');
      badge.setAttribute('translate', 'no');
      layer.appendChild(badge);
      overlayMap.set(block.blockKey, badge);
    }

    badge.className = `kct-monaco-comment ${block.kind === 'line' ? 'kct-monaco-comment--line' : 'kct-monaco-comment--block'}`;
    badge.dataset.kctBlockKey = block.blockKey;

    const viewLines = ed.querySelector('.view-lines');
    const scRect = typeof scrollable.getBoundingClientRect === 'function' ? scrollable.getBoundingClientRect() : null;
    const vlRect = viewLines && typeof viewLines.getBoundingClientRect === 'function' ? viewLines.getBoundingClientRect() : null;
    const viewportW = scrollable.clientWidth || (scRect && scRect.width) || 480;
    const viewLinesW = (viewLines && viewLines.clientWidth) || (vlRect && vlRect.width) || 0;
    const left = Math.max(0, Math.floor(block.left || 0));
    const visibleAvailW = Math.max(120, Math.floor(viewportW - left - 14));
    const coverW = Math.max(visibleAvailW, Math.ceil(viewLinesW - left));
    const padRight = Math.max(6, coverW - visibleAvailW + 6);
    const spanStyle = getComputedStyle(block.sampleSpan || linesContent);

    badge.textContent = `${block.prefix || ''}${translatedText}${block.suffix || ''}`;
    badge.style.top = `${Math.round(block.top)}px`;
    badge.style.left = `${left}px`;
    badge.style.width = `${coverW}px`;
    badge.style.paddingRight = `${padRight}px`;
    badge.style.height = `${Math.ceil(block.height)}px`;
    badge.style.fontSize = spanStyle.fontSize || '12px';
    badge.style.lineHeight = `${Math.max(16, Math.round(block.lineHeight || 20))}px`;
    badge.style.fontStyle = spanStyle.fontStyle || 'normal';
    badge.style.color = spanStyle.color;
    badge.style.backgroundColor = resolveOpaqueBackground(linesContent || ed);
  }

  function syncCmOverlays(state, settingsOverride) {
    if (!state) return;
    ensureAdapterState(state);
    const settings = settingsOverride || state.settings;
    if (!settings || settings.translateCodeComments === false || settings.displayMode === 'original') return;

    const targetLangId = settings.targetLang || 'zh-TW';
    const activeSpans = new Set();
    const editors = document.querySelectorAll('.cm-editor');
    for (const ed of editors) {
      if (ed.closest('.jp-MarkdownCell') || !isElementVisible(ed)) continue;
      for (const { target, info } of findCmComments(ed, targetLangId)) {
        const cached = state.commentCacheByBody.get(info.body);
        if (!cached) continue;
        activeSpans.add(target);
        renderCmCommentOverlay(ed, target, `${info.leadWs}${info.hashes}${info.midWs}${cached}`, state);
      }
    }

    const layers = document.querySelectorAll('.kct-cm-layer');
    for (const layer of layers) {
      for (const badge of Array.from(layer.children)) {
        const linkedSpan = state.cmSpanByOverlay.get(badge);
        if (!linkedSpan || !linkedSpan.isConnected || !activeSpans.has(linkedSpan)) {
          badge.remove();
        }
      }
    }

    // Sync Monaco Editor comment overlays on scroll / resize / viewport changes
    const monacoEditors = document.querySelectorAll('.monaco-editor');
    for (const ed of monacoEditors) {
      if (!isElementVisible(ed)) continue;
      const blocks = extractMonacoCommentBlocks(ed, targetLangId);
      const activeKeys = new Set();
      for (const block of blocks) {
        const cached = state.commentCacheByBody.get(block.body);
        if (cached) {
          activeKeys.add(block.blockKey);
          renderMonacoCommentOverlay(ed, block, cached, state);
        }
      }
      const overlayMap = state.monacoOverlaysByEditor.get(ed);
      if (overlayMap) {
        for (const [k, badge] of overlayMap.entries()) {
          if (!activeKeys.has(k) || !badge.isConnected) {
            badge.remove();
            overlayMap.delete(k);
          }
        }
      }
    }
  }

  function collectCodeComments(force, settings, state) {
    if (!settings || (!settings.enabled && !force) || settings.translateCodeComments === false) return [];
    ensureAdapterState(state);

    const targetLangId = settings.targetLang || 'zh-TW';
    const items = [];
    const seen = new Set();

    // 1. Static <pre> code blocks (Pygments, Prism, Highlight.js, GitHub PrettyLights)
    const pres = document.querySelectorAll('pre');
    for (const pre of pres) {
      if (pre.closest('.cm-editor, .CodeMirror, .monaco-editor, [data-kct-ui]')) continue;
      if (!isElementVisible(pre)) continue;
      const commentSpans = pre.querySelectorAll(STATIC_COMMENT_SELECTOR);
      for (const span of commentSpans) {
        if (seen.has(span) || state.commentState.has(span)) continue;
        if (span.hasAttribute('data-kct-comment-trans')) continue;
        if (span.children.length > 0) continue;
        seen.add(span);

        const info = parseTranslatableComment(span.textContent, targetLangId, true);
        if (!info) continue;

        ensureCodeFontSizeVar(pre, span);
        const cachedTrans = state.commentCacheByBody.get(info.body);
        if (cachedTrans) {
          span.setAttribute('data-kct-comment-trans', `${info.leadWs}${info.hashes}${info.midWs}${cachedTrans}${info.suffix || ''}`);
          state.commentState.set(span, 'done');
          continue;
        }

        state.commentState.set(span, 'queued');
        items.push({
          kind: 'comment',
          el: span,
          key: hashText(`COMMENT::${info.body}`),
          text: `# ${info.body}`,
          commentInfo: info
        });
      }
    }

    // 2. Interactive JupyterLab v4 CodeMirror 6 code cells (non-intrusive overlay layer)
    const cmEditors = document.querySelectorAll('.cm-editor');
    for (const ed of cmEditors) {
      if (ed.closest('.jp-MarkdownCell')) continue;
      if (!isElementVisible(ed)) continue;
      for (const { target, info } of findCmComments(ed, targetLangId)) {
        if (seen.has(target)) continue;
        seen.add(target);
        const cachedTrans = state.commentCacheByBody.get(info.body);
        if (cachedTrans) {
          renderCmCommentOverlay(ed, target, `${info.leadWs}${info.hashes}${info.midWs}${cachedTrans}`, state);
          state.commentState.set(target, 'done');
          continue;
        }
        if (state.commentState.has(target)) continue;

        state.commentState.set(target, 'queued');
        items.push({
          kind: 'comment',
          cmEditor: ed,
          el: target,
          key: hashText(`COMMENT::${info.body}`),
          text: `# ${info.body}`,
          commentInfo: info
        });
      }
    }

    // 3. Interactive Monaco Editor (.monaco-editor) comments (block /* ... */ and single-line // / #)
    const monacoEditors = document.querySelectorAll('.monaco-editor');
    for (const ed of monacoEditors) {
      if (!isElementVisible(ed)) continue;
      const blocks = extractMonacoCommentBlocks(ed, targetLangId);
      const activeKeys = new Set(blocks.map((b) => b.blockKey));

      const overlayMap = state.monacoOverlaysByEditor.get(ed);
      if (overlayMap) {
        for (const [k, badge] of overlayMap.entries()) {
          if (!activeKeys.has(k) || !badge.isConnected) {
            badge.remove();
            overlayMap.delete(k);
          }
        }
      }

      let queuedSet = state.monacoQueuedKeys.get(ed);
      if (!queuedSet) {
        queuedSet = new Set();
        state.monacoQueuedKeys.set(ed, queuedSet);
      }
      for (const k of Array.from(queuedSet)) {
        if (!activeKeys.has(k)) queuedSet.delete(k);
      }

      for (const block of blocks) {
        const cachedTrans = state.commentCacheByBody.get(block.body);
        if (cachedTrans) {
          renderMonacoCommentOverlay(ed, block, cachedTrans, state);
          queuedSet.add(block.blockKey);
          continue;
        }
        if (queuedSet.has(block.blockKey)) continue;

        queuedSet.add(block.blockKey);
        items.push({
          kind: 'comment',
          monacoEditor: ed,
          monacoBlock: block,
          el: block.firstLine,
          key: hashText(`COMMENT::${block.body}`),
          text: `# ${block.body}`,
          commentInfo: {
            leadWs: '',
            hashes: '',
            midWs: '',
            body: block.body,
            isBlock: block.kind === 'block',
            prefix: block.prefix,
            suffix: block.suffix
          }
        });
      }
    }

    return items;
  }

  function renderCommentTranslation(job, settings, state) {
    ensureAdapterState(state);
    const { el, zh, commentInfo, cmEditor, monacoEditor, monacoBlock } = job;
    const cleaned = String(zh || '').replace(/^\s*(?:#+|\/\/+|\/\*+)\s*/, '').replace(/\s*\*\/\s*$/, '').trim();
    if (cleaned && commentInfo?.body) {
      state.commentCacheByBody.set(commentInfo.body, cleaned);
    }

    if (monacoEditor && monacoBlock) {
      if (!monacoEditor.isConnected) {
        return 'disconnected';
      }
      if (!cleaned) {
        const queuedSet = state.monacoQueuedKeys.get(monacoEditor);
        if (queuedSet) queuedSet.delete(monacoBlock.blockKey);
        return 'empty';
      }
      renderMonacoCommentOverlay(monacoEditor, monacoBlock, cleaned, state);
      return 'rendered';
    }

    if (!el || !el.isConnected) {
      return 'disconnected';
    }
    if (!cleaned) {
      state.commentState.delete(el);
      return 'empty';
    }

    const fullComment = `${commentInfo.leadWs}${commentInfo.hashes}${commentInfo.midWs}${cleaned}${commentInfo.suffix || ''}`;
    if (cmEditor && cmEditor.isConnected) {
      renderCmCommentOverlay(cmEditor, el, fullComment, state);
    } else {
      el.setAttribute('data-kct-comment-trans', fullComment);
    }
    state.commentState.set(el, 'done');
    return 'rendered';
  }

  function injectOutputTranslateButtons(settings, pageContext) {
    if (!settings || settings.showOutputTranslateBtn === false) return;
    if (typeof chrome === 'undefined' || !chrome?.runtime?.sendMessage) return;
    const targetLangId = settings.targetLang || 'zh-TW';
    const outputAreas = document.querySelectorAll(
      '.jp-OutputArea-output .jp-RenderedText, .output_subarea.output_text, .output_subarea.output_stream, .output_subarea.output_error'
    );
    for (const area of outputAreas) {
      if (area.dataset.kctOutputBound === '1') continue;
      if (area.closest('.dataframe, table.dataframe')) continue;
      const rawText = (area.innerText || area.textContent || '').trim();
      if (rawText.length < 6 || !shouldTranslateText(rawText, targetLangId)) continue;

      area.dataset.kctOutputBound = '1';
      area.classList.add('kct-output-host');

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'kct-output-btn';
      btn.setAttribute('data-kct-ui', 'output-btn');
      btn.setAttribute('translate', 'no');
      btn.textContent = '譯';
      btn.title = '翻譯此執行輸出（如 Hint 提示 / Check 驗證 / 錯誤訊息）';

      btn.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        const existing = area.querySelector('.kct-output-trans');
        if (existing) {
          existing.remove();
          btn.textContent = '譯';
          return;
        }
        const clone = area.cloneNode(true);
        for (const uiNode of clone.querySelectorAll('[data-kct-ui]')) {
          uiNode.remove();
        }
        const latestText = (clone.innerText || clone.textContent || '').trim();
        btn.textContent = '翻譯中...';
        btn.disabled = true;
        try {
          const res = await chrome.runtime.sendMessage({
            type: 'TRANSLATE_SINGLE',
            mode: 'output',
            text: latestText.slice(0, 3500),
            pageContext: pageContext || undefined
          });
          const box = document.createElement('div');
          box.className = 'kct-output-trans';
          box.setAttribute('data-kct-ui', 'output-trans');
          box.setAttribute('translate', 'no');
          box.textContent = res?.ok ? res.zh : (res?.error || '翻譯失敗');
          area.appendChild(box);
          btn.textContent = '收起譯文';
        } catch (_) {
          btn.textContent = '重試';
        } finally {
          btn.disabled = false;
        }
      });

      area.appendChild(btn);
    }
  }

  function clearNotebookOverlays(state) {
    ensureAdapterState(state);
    const commentedEls = document.querySelectorAll('[data-kct-comment-trans]');
    for (const cel of commentedEls) {
      cel.removeAttribute('data-kct-comment-trans');
    }
    const cmLayers = document.querySelectorAll('[data-kct-ui="cm-layer"], [data-kct-ui="monaco-layer"]');
    for (const layer of cmLayers) {
      layer.remove();
    }
    const outputUIs = document.querySelectorAll('[data-kct-ui="output-btn"], [data-kct-ui="output-trans"]');
    for (const ui of outputUIs) {
      ui.remove();
    }
    const outputHosts = document.querySelectorAll('.kct-output-host');
    for (const host of outputHosts) {
      host.classList.remove('kct-output-host');
      delete host.dataset.kctOutputBound;
    }
    // Reset WeakMaps completely so CodeMirror 6 / Monaco comments & queued spans can be re-translated
    state.commentState = new WeakMap();
    state.cmOverlayBySpan = new WeakMap();
    state.cmSpanByOverlay = new WeakMap();
    state.monacoOverlaysByEditor = new WeakMap();
    state.monacoQueuedKeys = new WeakMap();
    state.commentCacheByBody.clear();
  }

  const codeOverlayApi = {
    STATIC_COMMENT_SELECTOR,
    parseTranslatableComment,
    extractMonacoCommentBlocks,
    collectCodeComments,
    renderCommentTranslation,
    syncCmOverlays,
    injectOutputTranslateButtons,
    clearNotebookOverlays,
    clearCodeOverlays: clearNotebookOverlays
  };

  globalThis.KCTCodeOverlay = codeOverlayApi;
  globalThis.KCTNotebookAdapter = codeOverlayApi;
})();

(() => {
  if (globalThis.KCTRenderer) return;

  // Rendering moves the page's own nodes into wrappers, so a framework that still calls
  // parent.removeChild(child) with the parent it knows would throw NotFoundError and may unmount the
  // whole app. Redirect those calls to the wrapper; everything else stays native.
  // Must run on the page's own window (MAIN world / unsafeWindow) to have any effect.
  function installFrameworkCompat(pageWindow) {
    const proto = pageWindow?.Node?.prototype;
    const MARK = Symbol.for('nativeread.framework-compat');
    if (!proto || proto[MARK]) return;
    Object.defineProperty(proto, MARK, { value: true, configurable: true });

    const isWrapper = (node) => node?.nodeType === 1 && (
      node.hasAttribute('data-kct-run') || /^(?:orig|img-host)$/.test(node.getAttribute('data-kct-ui') || '')
    );
    // The wrapper that now holds `child`, if the page still believes it is a direct child of `parent`.
    const wrapperOf = (child, parent) => {
      const direct = child?.parentNode;
      if (!direct || direct === parent || !isWrapper(direct)) return null;
      let logical = direct;
      while (isWrapper(logical)) logical = logical.parentNode;
      return logical === parent ? direct : null;
    };
    for (const [method, refIndex] of [['removeChild', 0], ['insertBefore', 1], ['replaceChild', 1]]) {
      const native = proto[method];
      const patched = {
        [method](...args) {
          const wrapper = wrapperOf(args[refIndex], this);
          const result = Reflect.apply(native, wrapper || this, args);
          if (wrapper?.getAttribute('data-kct-ui') === 'img-host' && !wrapper.querySelector('img')) wrapper.remove();
          return result;
        }
      }[method];
      Object.defineProperty(proto, method, { value: patched, configurable: true, writable: true, enumerable: true });
    }
  }

  // Loaded into the page's MAIN world on its own (no KCTConfig there): only install the compat layer.
  if (!globalThis.KCTConfig) {
    installFrameworkCompat(globalThis);
    return;
  }

  const { resolveTargetLanguage } = globalThis.KCTConfig;
  const KCTSiteAnalyzer = globalThis.KCTSiteAnalyzer;

  const SHADOW_MODE_CSS = [
    ':host-context(html.kct-mode-replace) .kct-orig-wrap { display: none !important; }',
    ':host-context(html.kct-mode-replace) .kct-trans-wrap { display: contents; }',
    ':host-context(html.kct-mode-original) .kct-trans-wrap { display: none !important; }',
    ':host-context(html.kct-mode-original) .kct-orig-wrap { display: contents; }',
    ':host-context(html.kct-mode-bilingual) .kct-orig-wrap { display: contents; }',
    ':host-context(html.kct-mode-bilingual) .kct-trans-wrap { display: block; margin-top: 0.35em; padding-left: 10px; border-left: 2px solid rgba(148,163,184,0.45); font-size: 0.94em; line-height: 1.7; opacity: 0.88; }',
    ':host-context(html.kct-mode-bilingual) .kct-trans-wrap [data-kct-atomic="box"] { display: none !important; }',
    ':host-context(html.kct-mode-replace) [data-kct-structure-fallback="1"] > .kct-orig-wrap { display: contents !important; }',
    ':host-context(html.kct-mode-replace) [data-kct-bidi] { unicode-bidi: plaintext; }',
    ':host-context(html.kct-mode-replace) [data-kct-bidi-align="right"] { text-align: right; }',
    ':host-context(html.kct-mode-replace) [data-kct-bidi-align="left"] { text-align: left; }',
    ':host-context(html.kct-mode-bilingual) [data-kct-bidi] > .kct-trans-wrap { unicode-bidi: plaintext; }',
    ':host-context(html.kct-mode-bilingual) [data-kct-bidi-align="right"] > .kct-trans-wrap { text-align: right; }',
    ':host-context(html.kct-mode-bilingual) [data-kct-bidi-align="left"] > .kct-trans-wrap { text-align: left; }',
    ':host-context(html.kct-mode-bilingual) [data-kct-bidi="ltr"] > .kct-trans-wrap { padding-left: 0; padding-right: 10px; border-left: 0; border-right: 2px solid rgba(148,163,184,0.45); }',
    '.kct-flex-run { min-width: 0; }'
  ].join('\n');

  const GENERIC_FONT_TOKENS = new Set([
    'serif',
    'sans-serif',
    'monospace',
    'cursive',
    'fantasy',
    'system-ui',
    'ui-serif',
    'ui-sans-serif',
    'ui-monospace',
    'ui-rounded',
    '-apple-system',
    'blinkmacsystemfont',
    'emoji',
    'math',
    'fangsong'
  ]);

  function sanitizeFontFamily(rawFont) {
    if (!rawFont) return '';
    // Split on commas outside quotes so we can strip generic catch-all families
    // (which would otherwise intercept CJK fallback before --kct-font-* is reached)
    // and avoid slicing mid-quote.
    const tokens = [];
    let buf = '';
    let quote = null;
    for (let i = 0; i < rawFont.length; i++) {
      const ch = rawFont[i];
      if (quote) {
        if (ch === '\\' && i + 1 < rawFont.length) {
          i += 1;
          continue;
        }
        if (ch === quote) quote = null;
        else buf += ch;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === ',') {
        tokens.push(buf.trim());
        buf = '';
      } else {
        buf += ch;
      }
    }
    if (buf.trim()) tokens.push(buf.trim());

    const kept = [];
    for (const rawTok of tokens) {
      if (/[;:{}\\<>@`\r\n]/.test(rawTok)) continue;
      const clean = rawTok.replace(/["']/g, '').trim();
      if (!clean || clean.length > 60) continue;
      if (GENERIC_FONT_TOKENS.has(clean.toLowerCase())) continue;
      kept.push(/\s/.test(clean) ? `"${clean}"` : clean);
      if (kept.length >= 5) break;
    }
    return kept.join(', ');
  }

  function ensureShadowModeStyle(el) {
    const rootNode = el.getRootNode ? el.getRootNode() : null;
    if (!rootNode || !(rootNode instanceof ShadowRoot)) return;
    if (rootNode.querySelector('style[data-kct-ui="shadow-mode-style"]')) return;
    const styleEl = document.createElement('style');
    styleEl.setAttribute('data-kct-ui', 'shadow-mode-style');
    styleEl.textContent = SHADOW_MODE_CSS;
    rootNode.appendChild(styleEl);
  }

  function detectPageDarkBackground() {
    if (
      document.body?.dataset?.jpThemeLight === 'false' ||
      document.documentElement?.getAttribute('data-theme') === 'dark' ||
      document.documentElement?.classList.contains('dark') ||
      document.body?.classList.contains('theme-dark')
    ) {
      return true;
    }
    const candidates = [document.body, document.documentElement].filter(Boolean);
    for (const el of candidates) {
      const bg = getComputedStyle(el).backgroundColor || '';
      const m = bg.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*([\d.]+))?\s*\)/i);
      if (m) {
        const alpha = m[4] !== undefined ? parseFloat(m[4]) : 1;
        if (alpha < 0.15) continue;
        const r = Number(m[1]);
        const g = Number(m[2]);
        const b = Number(m[3]);
        const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        return lum < 115;
      }
    }
    return false;
  }

  function syncPageDarkClass() {
    document.documentElement.classList.toggle('kct-page-dark', detectPageDarkBackground());
  }

  function applyDisplayModeClass(settings) {
    const root = document.documentElement;
    if (!root) return;

    root.classList.toggle('kct-active', settings?.enabled !== false);
    root.classList.toggle('kct-page-dark', detectPageDarkBackground());

    root.classList.remove('kct-mode-bilingual', 'kct-mode-replace', 'kct-mode-original');
    const resolvedMode = settings?.displayMode || 'replace';
    if (resolvedMode === 'original') {
      root.classList.add('kct-mode-original');
    } else if (resolvedMode === 'bilingual') {
      root.classList.add('kct-mode-bilingual');
    } else {
      root.classList.add('kct-mode-replace');
    }

    root.classList.toggle('kct-comments-on', settings?.translateCodeComments !== false);

    root.classList.remove('kct-lang-tc', 'kct-lang-sc', 'kct-lang-ja', 'kct-lang-ko', 'kct-lang-latin');
    const langInfo = resolveTargetLanguage(settings);
    root.classList.add(langInfo.fontClass || 'kct-lang-tc');

    root.classList.remove('kct-typo-native', 'kct-typo-system', 'kct-typo-preserve');
    const typoMode = settings?.typographyMatch || 'native';
    if (typoMode === 'system') {
      root.classList.add('kct-typo-system');
    } else if (typoMode === 'preserve') {
      root.classList.add('kct-typo-preserve');
    } else {
      root.classList.add('kct-typo-native');
    }
  }

  const TOKEN_SPLIT_RE = /(\[\[\s*\/?[CMLAS]\d+\s*\]\])/g;
  const TOKEN_MATCH_RE = /^\[\[\s*(\/?)([CMLAS])(\d+)\s*\]\]$/;

  function normalizeBracketTokens(zhText) {
    return String(zhText || '')
      .replace(/[［【]{2}\s*(\/?)\s*([cmlasCMLAS])\s*(\d+)\s*[］】]{2}/g, (_, slash, type, id) => {
        return `[[${slash}${type.toUpperCase()}${id}]]`;
      })
      .replace(/\[\[\s*(\/?)([cmlas])(\d+)\s*\]\]/g, (_, slash, type, id) => {
        return `[[${slash}${type.toUpperCase()}${id}]]`;
      });
  }

  function stripAllTokens(zhText) {
    return String(zhText || '').replace(/\[\[\s*\/?[CMLAS]\d+\s*\]\]/g, '');
  }

  function validateTranslatedTokens(zhText, placeholders) {
    const text = String(zhText || '');
    const map = placeholders instanceof Map ? placeholders : new Map();

    const atomicCounts = new Map();
    const openCounts = new Map();
    const closeCounts = new Map();

    for (const key of map.keys()) {
      const km = key.match(/^\[\[([CMLAS])(\d+)\]\]$/);
      if (!km) continue;
      const type = km[1];
      if (type === 'A' || type === 'S') {
        openCounts.set(key, 0);
        closeCounts.set(key, 0);
      } else {
        atomicCounts.set(key, 0);
      }
    }

    const stack = [];
    const scanRe = /\[\[\s*(\/?)([CMLAS])(\d+)\s*\]\]/g;
    let m;
    while ((m = scanRe.exec(text)) !== null) {
      const isClose = m[1] === '/';
      const type = m[2];
      const id = m[3];
      const openKey = `[[${type}${id}]]`;

      if (!map.has(openKey)) {
        return { ok: false, reason: `unknown token ${m[0]}` };
      }

      if (type === 'C' || type === 'M' || type === 'L') {
        if (isClose) {
          return { ok: false, reason: `unexpected closing atomic token ${m[0]}` };
        }
        const nextCount = (atomicCounts.get(openKey) || 0) + 1;
        if (nextCount > 1) {
          return { ok: false, reason: `duplicate atomic token ${openKey}` };
        }
        atomicCounts.set(openKey, nextCount);
      } else {
        if (!isClose) {
          const nextCount = (openCounts.get(openKey) || 0) + 1;
          if (nextCount > 1) {
            return { ok: false, reason: `duplicate opening token ${openKey}` };
          }
          openCounts.set(openKey, nextCount);
          stack.push(openKey);
        } else {
          const nextCount = (closeCounts.get(openKey) || 0) + 1;
          if (nextCount > 1) {
            return { ok: false, reason: `duplicate closing token [[/${type}${id}]]` };
          }
          if (stack.length === 0 || stack[stack.length - 1] !== openKey) {
            return { ok: false, reason: `mismatched or misnested closing token [[/${type}${id}]]` };
          }
          stack.pop();
          closeCounts.set(openKey, nextCount);
        }
      }
    }

    if (stack.length > 0) {
      return { ok: false, reason: `unclosed token ${stack[stack.length - 1]}` };
    }

    for (const [key, count] of atomicCounts.entries()) {
      if (count !== 1) {
        return { ok: false, reason: `missing atomic token ${key}` };
      }
    }
    for (const [key, count] of openCounts.entries()) {
      if (count !== 1 || closeCounts.get(key) !== 1) {
        return { ok: false, reason: `missing paired token ${key}` };
      }
    }

    return { ok: true, reason: '' };
  }

  let cloneIdSeq = 0;

  function stripDuplicateIds(node, deep) {
    if (!node || node.nodeType !== Node.ELEMENT_NODE) return;
    if (deep && node.querySelector('svg [id], svg[id]')) {
      // SVG paints reference ids (url(#grad), <use href="#icon">). Rename them inside the clone and
      // rewrite the references, so the clone does not point at definitions in the hidden original.
      const suffix = `-kct${++cloneIdSeq}`;
      const renamed = new Map();
      for (const desc of node.querySelectorAll('svg [id], svg[id]')) {
        const id = desc.getAttribute('id');
        renamed.set(id, id + suffix);
        desc.setAttribute('id', id + suffix);
      }
      const rewrite = (value) => value.replace(/url\(\s*(['"]?)#([^'")\s]+)\1\s*\)/g, (m, q, id) => (renamed.has(id) ? `url(#${renamed.get(id)})` : m));
      for (const el of node.querySelectorAll('svg *, svg')) {
        for (const attr of Array.from(el.attributes)) {
          if ((attr.name === 'href' || attr.name === 'xlink:href') && attr.value.startsWith('#') && renamed.has(attr.value.slice(1))) {
            el.setAttribute(attr.name, '#' + renamed.get(attr.value.slice(1)));
          } else if (attr.value.includes('url(#')) {
            el.setAttribute(attr.name, rewrite(attr.value));
          }
        }
      }
    }
    if (node.hasAttribute('id')) node.removeAttribute('id');
    if (deep) {
      for (const desc of node.querySelectorAll('[id]')) {
        if (desc.closest('svg')) continue;
        desc.removeAttribute('id');
      }
    }
  }

  const ATOMIC_BOX_SELECTOR = 'img, picture, svg, video, canvas, iframe, object, embed, input, select, textarea, button, progress, meter';
  const LAZY_SRC_ATTRS = ['data-src', 'data-lazy-src', 'data-original', 'data-lazy'];

  // Mark the clone's kind (bilingual mode hides media/box copies, since the original is visible
  // there too) and give lazy-loaded images their real source (the hidden original never loads).
  function prepareAtomicClone(clone, origNode, snap) {
    const display = snap?.__display || '';
    const isBox = clone.matches(ATOMIC_BOX_SELECTOR) || Boolean(clone.querySelector(ATOMIC_BOX_SELECTOR)) ||
      (display && !display.startsWith('inline') && display !== 'contents');
    clone.setAttribute('data-kct-atomic', isBox ? 'box' : 'inline');
    const imgs = clone.matches('img') ? [clone] : Array.from(clone.querySelectorAll('img'));
    const origImgs = origNode.matches('img') ? [origNode] : Array.from(origNode.querySelectorAll('img'));
    imgs.forEach((img, i) => {
      const orig = origImgs[i];
      const live = orig && orig.complete && orig.naturalWidth > 0 ? orig.currentSrc || orig.src : '';
      const lazy = LAZY_SRC_ATTRS.map((a) => img.getAttribute(a)).find(Boolean);
      if (live) img.setAttribute('src', live);
      else if (lazy) img.setAttribute('src', lazy);
      if (img.getAttribute('loading') === 'lazy') img.removeAttribute('loading');
      if (live || lazy) img.removeAttribute('srcset');
    });
  }

  function appendTextWithBreaks(parent, str) {
    if (!str) return;
    const lines = str.split('\n');
    for (let i = 0; i < lines.length; i++) {
      if (i > 0) {
        parent.appendChild(document.createElement('br'));
      }
      if (lines[i]) {
        parent.appendChild(document.createTextNode(lines[i]));
      }
    }
  }

  function buildTranslatedFragment(zhText, placeholders) {
    const frag = document.createDocumentFragment();
    const map = placeholders instanceof Map ? placeholders : null;
    const stack = [{ key: null, node: frag }];
    const tokens = String(zhText || '').split(TOKEN_SPLIT_RE);

    for (const part of tokens) {
      if (!part) continue;
      const m = part.match(TOKEN_MATCH_RE);
      if (m) {
        const isClose = m[1] === '/';
        const type = m[2];
        const id = m[3];
        const openKey = `[[${type}${id}]]`;
        const currentParent = stack[stack.length - 1].node;

        if (!map || !map.has(openKey)) {
          continue;
        }

        if (type === 'C' || type === 'M' || type === 'L') {
          if (isClose) continue;
          const origNode = map.get(openKey);
          if (origNode) {
            const clone = origNode.cloneNode(true);
            stripDuplicateIds(clone, true);
            prepareAtomicClone(clone, origNode, map.styleSnapshots?.get(origNode));
            currentParent.appendChild(clone);
            if (map.clonePairs) map.clonePairs.push([clone, origNode]);
          }
          continue;
        }

        if (!isClose) {
          const origNode = map.get(openKey);
          if (origNode) {
            const clone = origNode.cloneNode(false);
            stripDuplicateIds(clone, false);
            if (map.clonePairs) map.clonePairs.push([clone, origNode]);
            // A paired tag is rebuilt around translated prose; never let a flex/grid original turn
            // the translated text runs into separate layout cells (block originals keep their box).
            try {
              // The original is already inside the detached .kct-orig-wrap here, so use the display
              // recorded at extraction time.
              const d = map.styleSnapshots?.get(origNode)?.__display || '';
              if (/flex|grid/.test(d)) clone.style.display = 'inline';
            } catch (_) { /* ignore */ }
            currentParent.appendChild(clone);
            stack.push({ key: openKey, node: clone });
          }
          continue;
        } else {
          if (stack.length > 1 && stack[stack.length - 1].key === openKey) {
            stack.pop();
          }
          continue;
        }
      }

      appendTextWithBreaks(stack[stack.length - 1].node, part);
    }

    return frag;
  }

  function needsInlineInjection(el) {
    const tag = el.tagName;
    if (tag === 'TD' || tag === 'TH' || tag === 'A' || tag === 'SPAN' || tag === 'BUTTON') {
      return true;
    }
    const display = getComputedStyle(el).display || '';
    if (display.includes('inline') || display.includes('flex') || display.includes('grid')) return true;
    const parent = el.parentElement;
    if (!parent) return false;
    const parentDisplay = getComputedStyle(parent).display || '';
    return parentDisplay.includes('flex') || parentDisplay.includes('grid');
  }

  function samplePdfImageColors(img, boxStr) {
    if (!img || !img.complete || !img.naturalWidth || !img.naturalHeight || !boxStr) {
      return { bg: '#ffffff', fg: '#1e293b', ready: false };
    }
    const parts = boxStr.split(',').map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) {
      return { bg: '#ffffff', fg: '#1e293b', ready: true };
    }
    const [leftPct, topPct, widthPct, heightPct] = parts;

    try {
      const W = 400;
      const H = 520;
      const srcKey = img.currentSrc || img.src || '';
      if (!img._kctSamplePixels || img._kctSampleSrc !== srcKey) {
        const canvas = document.createElement('canvas');
        canvas.width = W;
        canvas.height = H;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0, W, H);
        img._kctSamplePixels = ctx.getImageData(0, 0, W, H).data;
        img._kctSampleSrc = srcKey;
      }
      const data = img._kctSamplePixels;
      const x0 = Math.max(0, Math.min(W - 1, Math.floor((leftPct / 100) * W)));
      const y0 = Math.max(0, Math.min(H - 1, Math.floor((topPct / 100) * H)));
      const x1 = Math.max(x0, Math.min(W - 1, Math.ceil(((leftPct + widthPct) / 100) * W)));
      const y1 = Math.max(y0, Math.min(H - 1, Math.ceil(((topPct + heightPct) / 100) * H)));

      const borderRs = [];
      const borderGs = [];
      const borderBs = [];
      const pushPixel = (px, py) => {
        const idx = (py * W + px) * 4;
        if (data[idx + 3] < 128) return;
        borderRs.push(data[idx]);
        borderGs.push(data[idx + 1]);
        borderBs.push(data[idx + 2]);
      };

      for (let x = x0; x <= x1; x += 2) {
        pushPixel(x, y0);
        pushPixel(x, y1);
      }
      for (let y = y0; y <= y1; y += 2) {
        pushPixel(x0, y);
        pushPixel(x1, y);
      }

      if (borderRs.length === 0) {
        return { bg: '#ffffff', fg: '#1e293b', ready: true };
      }
      borderRs.sort((a, b) => a - b);
      borderGs.sort((a, b) => a - b);
      borderBs.sort((a, b) => a - b);
      const mid = Math.floor(borderRs.length / 2);
      const bgR = borderRs[mid];
      const bgG = borderGs[mid];
      const bgB = borderBs[mid];
      const bgLum = 0.2126 * bgR + 0.7152 * bgG + 0.0722 * bgB;

      const contrastPixels = [];
      for (let y = y0; y <= y1; y += 1) {
        for (let x = x0; x <= x1; x += 1) {
          const idx = (y * W + x) * 4;
          if (data[idx + 3] < 128) continue;
          const r = data[idx];
          const g = data[idx + 1];
          const b = data[idx + 2];
          const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          const diff = Math.abs(lum - bgLum);
          if (diff >= 40) {
            contrastPixels.push({ r, g, b, lum, diff });
          }
        }
      }

      let fg = bgLum > 140 ? '#1e293b' : '#f8fafc';
      if (contrastPixels.length >= 3) {
        contrastPixels.sort((a, b) => b.diff - a.diff);
        const take = Math.max(2, Math.min(20, Math.ceil(contrastPixels.length * 0.08)));
        let sumR = 0;
        let sumG = 0;
        let sumB = 0;
        for (let i = 0; i < take; i++) {
          sumR += contrastPixels[i].r;
          sumG += contrastPixels[i].g;
          sumB += contrastPixels[i].b;
        }
        let fgR = Math.round(sumR / take);
        let fgG = Math.round(sumG / take);
        let fgB = Math.round(sumB / take);
        const fgLum = 0.2126 * fgR + 0.7152 * fgG + 0.0722 * fgB;
        // Compensate for anti-aliased raster downsampling so body text stays crisp & readable
        if (bgLum > 160 && fgLum > 95) {
          const darken = fgLum > 135 ? 0.58 : 0.76;
          fgR = Math.round(fgR * darken);
          fgG = Math.round(fgG * darken);
          fgB = Math.round(fgB * darken);
        } else if (bgLum <= 95 && fgLum < 185) {
          fgR = Math.min(255, Math.round(fgR + (255 - fgR) * 0.45));
          fgG = Math.min(255, Math.round(fgG + (255 - fgG) * 0.45));
          fgB = Math.min(255, Math.round(fgB + (255 - fgB) * 0.45));
        }
        fg = `rgb(${fgR}, ${fgG}, ${fgB})`;
      }

      const bg = `rgb(${bgR}, ${bgG}, ${bgB})`;
      return { bg, fg, ready: true };
    } catch (_) {
      return { bg: '#ffffff', fg: '#1e293b', ready: true };
    }
  }

  // ---- Native glyph metrics measured from the rasterised PDF page image ----
  const PDF_LATIN_XHEIGHT_RATIO = 0.53; // x-height / em of typical Latin text faces
  const PDF_CJK_GLYPH_RATIO = 0.88;     // ink height / em of CJK source glyphs
  const PDF_TARGET_EM_SCALE = 0.94;     // CJK glyphs fill more of the em box than Latin, so step down slightly
  const PDF_SIZE_CLUSTER_TOLERANCE = 1.08;
  const PDF_BOLD_STROKE_RATIO = 1.3;

  function parsePdfBox(boxStr) {
    const parts = String(boxStr || '').split(',').map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return null;
    return { left: parts[0], top: parts[1], width: parts[2], height: parts[3] };
  }

  function readInkGrid(ctx, canvas, img, sx, sy, sw, sh) {
    const nw = img.naturalWidth;
    const nh = img.naturalHeight;
    sx = Math.max(0, Math.min(nw - 1, Math.floor(sx)));
    sy = Math.max(0, Math.min(nh - 1, Math.floor(sy)));
    sw = Math.max(1, Math.min(nw - sx, Math.ceil(sw)));
    sh = Math.max(1, Math.min(nh - sy, Math.ceil(sh)));
    canvas.width = sw;
    canvas.height = sh;
    ctx.clearRect(0, 0, sw, sh);
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, sw, sh);
    const data = ctx.getImageData(0, 0, sw, sh).data;
    const lums = new Float32Array(sw * sh);
    const hist = new Uint32Array(256);
    for (let i = 0, j = 0; j < lums.length; i += 4, j += 1) {
      const lum = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
      lums[j] = lum;
      hist[Math.min(255, Math.round(lum))] += 1;
    }
    // Background = dominant luminance (the paper), robust to light-on-dark pages
    let bgLum = 255;
    let bgCount = -1;
    for (let v = 0; v < 256; v++) {
      if (hist[v] > bgCount) {
        bgCount = hist[v];
        bgLum = v;
      }
    }
    return { lums, sw, sh, bgLum };
  }

  function measurePdfBlockGlyphs(ctx, canvas, img, el) {
    const box = parsePdfBox(el.getAttribute('data-kct-pdf-box'));
    if (!box) return null;
    const nw = img.naturalWidth;
    const nh = img.naturalHeight;
    const lineHPct = parseFloat(el.getAttribute('data-kct-pdf-line-h')) || box.height;
    const isToc = el.getAttribute('data-kct-pdf-toc') === '1';

    // Only the first line is needed; TOC rows only measure the title area so leader dots don't skew the result
    const widthFrac = isToc ? 0.3 : 1;
    const grid = readInkGrid(
      ctx,
      canvas,
      img,
      (box.left / 100) * nw,
      ((box.top - lineHPct * 0.2) / 100) * nh,
      Math.min((box.width * widthFrac / 100) * nw, 1400),
      (lineHPct * 1.4 / 100) * nh
    );
    const { lums, sw, sh, bgLum } = grid;
    const rowInk = new Uint32Array(sh);
    let runSum = 0;
    let runCount = 0;
    for (let y = 0; y < sh; y++) {
      let run = 0;
      for (let x = 0; x < sw; x++) {
        if (Math.abs(lums[y * sw + x] - bgLum) >= 70) {
          rowInk[y] += 1;
          run += 1;
        } else if (run) {
          runSum += run;
          runCount += 1;
          run = 0;
        }
      }
      if (run) {
        runSum += run;
        runCount += 1;
      }
    }

    let maxRow = 0;
    for (let y = 0; y < sh; y++) if (rowInk[y] > maxRow) maxRow = rowInk[y];
    if (maxRow < 3 || runCount < 6) return null;

    // x-height band = longest contiguous run of densely inked rows
    let best = 0;
    let cur = 0;
    for (let y = 0; y < sh; y++) {
      if (rowInk[y] >= maxRow * 0.4) {
        cur += 1;
        if (cur > best) best = cur;
      } else {
        cur = 0;
      }
    }
    if (best < 4) return null;

    const sourceText = el.getAttribute('data-kct-orig-text') || '';
    const cjk = (sourceText.match(/[\p{Script=Han}\u3040-\u30ff\uac00-\ud7af]/gu) || []).length;
    const glyphRatio = cjk > sourceText.length * 0.3 ? PDF_CJK_GLYPH_RATIO : PDF_LATIN_XHEIGHT_RATIO;

    const result = {
      fsPct: (best / glyphRatio / nh) * 100,
      strokeRatio: (runSum / runCount) / best,
      leader: null
    };

    if (isToc) {
      // Look for leader dots between the title and the page number (55%-85% of the row)
      const gap = readInkGrid(
        ctx,
        canvas,
        img,
        ((box.left + box.width * 0.55) / 100) * nw,
        (box.top / 100) * nh,
        (box.width * 0.3 / 100) * nw,
        (box.height / 100) * nh
      );
      let inkCols = 0;
      for (let x = 0; x < gap.sw; x++) {
        for (let y = 0; y < gap.sh; y++) {
          if (Math.abs(gap.lums[y * gap.sw + x] - gap.bgLum) >= 50) {
            inkCols += 1;
            break;
          }
        }
      }
      result.leader = inkCols >= gap.sw * 0.12 ? 'dots' : 'none';
    }
    return result;
  }

  function median(values) {
    if (values.length === 0) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    return sorted[Math.floor(sorted.length / 2)];
  }

  // Measure every merged block of one page together, then snap near-equal sizes to one shared size so
  // sibling rows (TOC entries, body paragraphs) never drift apart just because Drive's text boxes differ.
  function ensurePdfLayerTypography(layer, img) {
    if (!layer || !img || !img.complete || !img.naturalWidth || !img.naturalHeight) return false;
    const blocks = Array.from(layer.querySelectorAll(':scope > p[data-kct-pdf-block="1"]'));
    const key = `${img.currentSrc || img.src}|${img.naturalWidth}x${img.naturalHeight}|${blocks.length}`;
    if (layer._kctTypoKey === key) return true;

    let canvas;
    let ctx;
    try {
      canvas = document.createElement('canvas');
      ctx = canvas.getContext('2d', { willReadFrequently: true });
    } catch (_) {
      return false;
    }

    const measured = [];
    for (const el of blocks) {
      let m = null;
      try {
        m = measurePdfBlockGlyphs(ctx, canvas, img, el);
      } catch (_) {
        // Tainted or unreadable image: keep the geometric fallback for this layer
        layer._kctTypoKey = key;
        return false;
      }
      if (m) {
        measured.push({ el, ...m });
      } else {
        el.removeAttribute('data-kct-pdf-fs-pct');
        el.removeAttribute('data-kct-pdf-bold');
      }
    }

    // TOC entries always share one size
    const tocItems = measured.filter((m) => m.el.getAttribute('data-kct-pdf-toc') === '1');
    if (tocItems.length > 0) {
      const tocFs = median(tocItems.map((m) => m.fsPct));
      const dotted = tocItems.filter((m) => m.leader === 'dots').length;
      const sharedLeader = dotted * 2 >= tocItems.length ? 'dots' : 'none';
      for (const m of tocItems) {
        m.fsPct = tocFs;
        m.leader = sharedLeader; // one TOC = one leader style, even if a single row's sample was off
      }
    }

    // Cluster remaining sizes: consecutive values within ~8% collapse to their median
    const sorted = [...measured].sort((a, b) => a.fsPct - b.fsPct);
    let cluster = [];
    const flush = () => {
      if (cluster.length === 0) return;
      const shared = median(cluster.map((m) => m.fsPct));
      for (const m of cluster) m.fsPct = shared;
      cluster = [];
    };
    for (const m of sorted) {
      if (cluster.length > 0 && m.fsPct > cluster[0].fsPct * PDF_SIZE_CLUSTER_TOLERANCE) flush();
      cluster.push(m);
    }
    flush();

    const strokeBaseline = median(measured.map((m) => m.strokeRatio));
    for (const m of measured) {
      m.el.setAttribute('data-kct-pdf-fs-pct', m.fsPct.toFixed(4));
      if (strokeBaseline > 0 && m.strokeRatio >= strokeBaseline * PDF_BOLD_STROKE_RATIO) {
        m.el.setAttribute('data-kct-pdf-bold', '1');
      } else {
        m.el.removeAttribute('data-kct-pdf-bold');
      }
      if (m.leader) m.el.setAttribute('data-kct-pdf-toc-leader', m.leader);
    }

    layer._kctTypoKey = key;
    return true;
  }

  function appendPdfTocTail(el) {
    const num = el.getAttribute('data-kct-pdf-toc-num');
    const existing = el.querySelector(':scope > [data-kct-ui="toc"]');
    if (existing) existing.remove();
    if (!num) return;
    const tail = document.createElement('span');
    tail.className = 'kct-pdf-toc-tail';
    tail.setAttribute('data-kct-ui', 'toc');
    tail.setAttribute('translate', 'no');
    const leader = document.createElement('span');
    leader.className = 'kct-pdf-toc-leader';
    leader.setAttribute('aria-hidden', 'true');
    const numEl = document.createElement('span');
    numEl.className = 'kct-pdf-toc-num';
    numEl.textContent = num;
    tail.append(leader, numEl);
    el.appendChild(tail);
  }

  function styleAndFitPdfOverlayBlock(el) {
    if (!el || !el.isConnected || el.getAttribute('data-kct-pdf-block') !== '1') return;
    const layer = el.closest('[data-kct-pdf-layer="1"]');
    const pageContainer = layer?.parentElement || el.parentElement;
    const boxStr = el.getAttribute('data-kct-pdf-box') || '';

    const applyColorsFromImg = () => {
      if (!el.isConnected) return false;
      const img = pageContainer?.querySelector('img');
      const sampled = samplePdfImageColors(img, boxStr);
      el.style.setProperty('--kct-pdf-bg', sampled.bg);
      el.style.setProperty('--kct-pdf-fg', sampled.fg);
      if (!sampled.ready && img) {
        img.addEventListener('load', () => {
          const retry = samplePdfImageColors(img, boxStr);
          if (el.isConnected) {
            el.style.setProperty('--kct-pdf-bg', retry.bg);
            el.style.setProperty('--kct-pdf-fg', retry.fg);
          }
        }, { once: true });
      }
      return sampled.ready;
    };

    if (!applyColorsFromImg()) {
      setTimeout(applyColorsFromImg, 650);
    }

    const rectSource = layer || pageContainer;
    const pageH = rectSource?.getBoundingClientRect?.().height || 1035.5;
    const avgLineHPct = parseFloat(el.getAttribute('data-kct-pdf-line-h')) || 1.8;
    const lineCount = parseInt(el.getAttribute('data-kct-pdf-lines'), 10) || 1;
    const linePx = (avgLineHPct / 100) * pageH;
    const isToc = el.getAttribute('data-kct-pdf-toc') === '1';

    const img = pageContainer?.querySelector('img');
    const measuredReady = ensurePdfLayerTypography(layer, img);
    if (!measuredReady && img && !img.complete && !el._kctFitOnLoad) {
      el._kctFitOnLoad = true;
      img.addEventListener('load', () => {
        el._kctFitOnLoad = false;
        if (el.isConnected && el.hasAttribute('data-kct-has-trans')) styleAndFitPdfOverlayBlock(el);
      }, { once: true });
    }

    let fontSize;
    let lineHeight;
    let fontWeight = '400';
    const fsPct = parseFloat(el.getAttribute('data-kct-pdf-fs-pct'));

    if (Number.isFinite(fsPct) && fsPct > 0) {
      // Native size measured from the page raster
      fontSize = +((fsPct / 100) * pageH * PDF_TARGET_EM_SCALE).toFixed(2);
      fontWeight = el.getAttribute('data-kct-pdf-bold') === '1' ? '600' : '400';
      const pitchPct = parseFloat(el.getAttribute('data-kct-pdf-pitch'));
      if (lineCount > 1 && Number.isFinite(pitchPct) && pitchPct > 0) {
        // Keep the original line pitch so the paragraph occupies the same vertical rhythm
        lineHeight = Math.max(1.3, Math.min(1.9, ((pitchPct / 100) * pageH) / fontSize)).toFixed(2);
      } else {
        lineHeight = '1.3';
      }
    } else if (lineCount === 1 && avgLineHPct >= 2.2) {
      fontSize = Math.round(linePx * 0.80);
      lineHeight = '1.22';
      fontWeight = '600';
    } else if (avgLineHPct >= 2.8) {
      fontSize = Math.round(linePx * 0.74);
      lineHeight = '1.28';
    } else {
      fontSize = Math.round(linePx * 0.78);
      lineHeight = '1.42';
    }

    fontSize = Math.max(9, Math.min(48, fontSize));
    el.style.setProperty('--kct-pdf-fs', `${fontSize}px`);
    el.style.setProperty('--kct-pdf-lh', lineHeight);
    el.style.setProperty('--kct-pdf-fw', fontWeight);

    let fs = fontSize;
    let guard = 0;
    if (isToc) {
      // TOC rows never wrap: only shrink if the translated title cannot fit beside its page number
      const titleEl = el.querySelector(':scope > [data-kct-ui="trans"]');
      while (
        titleEl &&
        guard < 12 &&
        fs > 9.5 &&
        titleEl.scrollWidth > titleEl.clientWidth + 1
      ) {
        fs = Math.max(9.5, +(fs * 0.94).toFixed(2));
        el.style.setProperty('--kct-pdf-fs', `${fs}px`);
        guard += 1;
      }
      return;
    }

    // A single-line source block may overflow its (often too tight) text-layer box vertically,
    // as long as the translation itself still fits on one line; only wrapping should trigger shrinking.
    const targetH = lineCount === 1
      ? Math.max(el.clientHeight, fontSize * parseFloat(lineHeight) + 4)
      : el.clientHeight;
    const targetW = el.clientWidth;
    if (targetH > 8 && targetW > 12) {
      while (
        guard < 16 &&
        fs > 9.5 &&
        (el.scrollHeight > targetH + 3 || el.scrollWidth > targetW + 6)
      ) {
        fs = Math.max(9.5, +(fs - (fs > 18 ? 1.5 : 0.75)).toFixed(2));
        el.style.setProperty('--kct-pdf-fs', `${fs}px`);
        guard += 1;
      }
    }
  }

  // Clones sit in a new DOM position (inside .kct-trans-wrap), where site selectors that depend on
  // the original parent (`.titleline > a`) no longer match. Re-apply the typography recorded at
  // extraction time wherever the clone now renders differently, so translation looks like the original.
  function restoreCloneTypography(placeholders) {
    const pairs = placeholders?.clonePairs;
    const snaps = placeholders?.styleSnapshots;
    if (!pairs || !snaps) return;
    // Read everything first, then write (avoids a style recalculation per property).
    const writes = [];
    for (const [clone, origNode] of pairs) {
      const snap = snaps.get(origNode);
      if (!snap || !snap.__parent || !clone.isConnected || !clone.parentElement) continue;
      let cs = null;
      let ps = null;
      try { cs = getComputedStyle(clone); ps = getComputedStyle(clone.parentElement); } catch (_) { continue; }
      for (const prop of Object.keys(snap)) {
        if (prop.startsWith('__')) continue;
        // Only the element's OWN styling (it differed from its original parent) is restored, and only
        // when the clone lost it (it now matches its new parent).
        if (snap[prop] === snap.__parent[prop]) continue;
        if (prop === 'fontSize') {
          const own = parseFloat(snap.fontSize);
          const par = parseFloat(snap.__parent.fontSize);
          const nowPar = parseFloat(ps.fontSize);
          const now = parseFloat(cs.fontSize);
          if (!own || !par || !nowPar) continue;
          const want = (own / par) * nowPar; // keep the relative size (bilingual mode scales the wrapper)
          if (Math.abs(now - want) > 0.5) writes.push([clone, 'font-size', `${want.toFixed(2)}px`]);
          continue;
        }
        if (cs[prop] === ps[prop] && cs[prop] !== snap[prop]) {
          writes.push([clone, prop.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase()), snap[prop]]);
        }
      }
    }
    for (const [clone, prop, value] of writes) clone.style.setProperty(prop, value);
    placeholders.clonePairs = null;
  }


  // Inside a flex/grid host every child node is its own layout item. Mirror the original item
  // structure: atomic clones (icons, code, kept boxes) stay separate items, and each run of translated
  // text + inline tags between them becomes ONE item, so a sentence is never split into cells.
  function groupFlexRuns(transWrap) {
    let run = null;
    for (const node of Array.from(transWrap.childNodes)) {
      const isItem = node.nodeType === Node.ELEMENT_NODE && node.hasAttribute('data-kct-atomic');
      if (isItem) {
        run = null;
        continue;
      }
      if (!run) {
        if (node.nodeType === Node.TEXT_NODE && !node.nodeValue.trim()) continue;
        run = document.createElement('span');
        run.className = 'kct-flex-run';
        transWrap.insertBefore(run, node);
      }
      run.appendChild(node);
    }
  }

  const sourceTextByHost = new WeakMap(); // translated host -> { text, at }: its original text when it was rendered

  // Original text of a host, whether or not it is wrapped. An LI ends at its nested list.
  function readSourceText(host) {
    let out = '';
    let ended = false;
    const walk = (node) => {
      if (ended) return;
      if (node.nodeType === Node.TEXT_NODE) {
        out += node.nodeValue ?? node.textContent ?? '';
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const ui = node.getAttribute('data-kct-ui');
      if (ui && ui !== 'orig' && ui !== 'img-host') return;
      if (host.tagName === 'LI' && (node.tagName === 'UL' || node.tagName === 'OL')) {
        ended = true;
        return;
      }
      for (const child of node.childNodes) walk(child);
    };
    for (const child of host.childNodes) walk(child);
    return out.replace(/\s+/g, ' ').trim();
  }

  function isTranslationOutdated(host) {
    return sourceTextByHost.has(host) && sourceTextByHost.get(host).text !== readSourceText(host);
  }

  const QUIET_MS = 1000;
  const MAX_QUIET_MS = 60000;
  const FREE_CHANGES = 5; // from here on the quiet time doubles with every change
  const STABLE_MS = 3000;
  const NEW_CONTENT_QUIET_MS = 4000; // longest wait for a translated block that got other words (flashcards)

  // Handles blocks the page rewrites while or after they are translated. The new text is requested once
  // it has been quiet; text that keeps changing (clocks, counters) has to stay quiet longer and longer.
  const CONTAINER_CHILD_RE = /^(?:P|DIV|SECTION|ARTICLE|MAIN|HEADER|FOOTER|ASIDE|FIGURE|BLOCKQUOTE|PRE|TABLE|UL|OL|DL|H[1-6])$/;

  function createSourceChangeTracker(state, rescan) {
    let records = new WeakMap(); // el -> { count, maxQuiet, requested, frozen }
    let rescanTimer = null;
    // Many blocks may settle at the same time: one scan picks all of them up.
    const queueRescan = () => {
      if (rescanTimer) return;
      rescanTimer = setTimeout(() => {
        rescanTimer = null;
        rescan();
      }, 50);
    };
    const recordOf = (el) => {
      if (!records.has(el)) records.set(el, { count: 0, maxQuiet: MAX_QUIET_MS });
      return records.get(el);
    };
    const quietMs = ({ count, maxQuiet }) => Math.min(maxQuiet, QUIET_MS * 2 ** Math.max(0, count - FREE_CHANGES));

    // The page swapped a single text for a structure (skeleton -> article). Its parts are now units of
    // their own, and one that never settles must not hold back the rest.
    function becameContainer(el) {
      return el.tagName !== 'LI' && Array.from(el.children).some((child) => CONTAINER_CHILD_RE.test(child.tagName));
    }

    function waitUntilQuiet(el) {
      const { elementState } = state;
      const splits = recordOf(el).splits || 0;
      if (splits < FREE_CHANGES && becameContainer(el)) {
        recordOf(el).splits = splits + 1;
        elementState.delete(el);
        queueRescan();
        return;
      }
      elementState.set(el, 'changed'); // keeps every other scan away from it
      let text = readSourceText(el);
      let since = Date.now();
      const check = () => {
        if (state.elementState !== elementState || elementState.get(el) !== 'changed') return;
        if (!el.isConnected) {
          elementState.delete(el);
          return;
        }
        const record = recordOf(el);
        const quiet = quietMs(record);
        const current = readSourceText(el);
        if (current !== text) {
          text = current;
          since = Date.now();
        }
        if (text === record.frozen || Date.now() - since < quiet - 20) {
          setTimeout(check, Math.min(QUIET_MS, quiet / 4));
          return;
        }
        record.requested = text;
        elementState.delete(el);
        queueRescan();
      };
      setTimeout(check, QUIET_MS / 4);
    }

    // The translation that came back no longer fits the text.
    function onStale(el) {
      const record = recordOf(el);
      record.count += 1;
      record.maxQuiet = MAX_QUIET_MS;
      // The page did not change it since we asked, so asking again would never end.
      if (record.requested === readSourceText(el)) record.frozen = record.requested;
      waitUntilQuiet(el);
    }

    // Takes an outdated translation off. Returns true when it did.
    function refresh(host) {
      if (!host.isConnected || !isTranslationOutdated(host)) return false;
      const { text, at } = sourceTextByHost.get(host);
      restoreBlock(host);
      const record = recordOf(host);
      const withoutNumbers = (value) => value.replace(/\d+/g, '0');
      const isNewContent = withoutNumbers(text) !== withoutNumbers(readSourceText(host));
      record.count = isNewContent && Date.now() - at >= STABLE_MS ? 0 : record.count + 1;
      record.maxQuiet = isNewContent ? NEW_CONTENT_QUIET_MS : MAX_QUIET_MS;
      record.frozen = undefined;
      record.requested = undefined;
      waitUntilQuiet(host);
      return true;
    }

    return { onStale, refresh, reset() { records = new WeakMap(); } };
  }

  const RTL_LETTER_RE = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/g;

  // The page's base direction no longer fits when the translation is written the other way round
  // (Arabic page -> Chinese). `direction` itself stays, so list markers keep their side.
  function markBidiMismatch(el, zh) {
    const cs = getComputedStyle(el);
    const text = stripAllTokens(zh);
    const letters = (text.match(/\p{L}/gu) || []).length;
    const rtl = (text.match(RTL_LETTER_RE) || []).length;
    const textDir = letters > 0 && rtl * 2 > letters ? 'rtl' : 'ltr';
    const pageDir = cs.direction === 'rtl' ? 'rtl' : 'ltr';
    if (textDir === pageDir) return;
    el.setAttribute('data-kct-bidi', textDir);
    if (cs.textAlign === 'start') el.setAttribute('data-kct-bidi-align', pageDir === 'rtl' ? 'right' : 'left');
  }

  function applyBlockTranslation(job, settings, state) {
    const { el, zh, placeholders, nestedListEl, typo } = job;
    if (!el || !el.isConnected) {
      return 'disconnected';
    }
    if (el.hasAttribute('data-kct-has-trans') || el.querySelector(':scope > [data-kct-ui="trans"]')) {
      if (state?.elementState) state.elementState.set(el, 'done');
      return 'already';
    }
    // The page may have rewritten the block while the request was running: its translation belongs to
    // text that is gone, so never cover the new text with it.
    if (typeof job.text === 'string' && KCTSiteAnalyzer?.readBlockText) {
      const plain = (text) => stripAllTokens(text).replace(/\s+/g, ' ').trim();
      if (plain(KCTSiteAnalyzer.readBlockText(el, settings?.targetLang)) !== plain(job.text)) {
        if (state?.elementState) state.elementState.delete(el);
        if (typeof state?.onSourceChanged === 'function') state.onSourceChanged(el);
        return 'stale';
      }
    }
    markBidiMismatch(el, zh);

    ensureShadowModeStyle(el);

    const origWrap = document.createElement('span');
    origWrap.className = 'kct-orig-wrap';
    origWrap.setAttribute('data-kct-ui', 'orig');

    // The nested list (or the wrapper that contains it, e.g. a display:contents <div>) stays in place.
    let listAnchor = null;
    if (nestedListEl && el.contains(nestedListEl)) {
      for (const child of el.childNodes) {
        if (child === nestedListEl || (child.nodeType === Node.ELEMENT_NODE && child.contains(nestedListEl))) {
          listAnchor = child;
          break;
        }
      }
    }
    const children = Array.from(el.childNodes);
    for (const child of children) {
      if (listAnchor && child === listAnchor) break;
      origWrap.appendChild(child);
    }

    const normalizedZh = normalizeBracketTokens(zh);
    const validation = validateTranslatedTokens(normalizedZh, placeholders);
    const transWrap = document.createElement('span');
    transWrap.className = 'kct-trans-wrap';
    transWrap.setAttribute('data-kct-ui', 'trans');
    transWrap.setAttribute('translate', 'no');

    if (validation.ok) {
      el.removeAttribute('data-kct-structure-fallback');
      if (placeholders instanceof Map) placeholders.clonePairs = [];
      transWrap.appendChild(buildTranslatedFragment(normalizedZh, placeholders));
    } else {
      console.debug('[NativeRead] structure fallback:', validation.reason);
      el.setAttribute('data-kct-structure-fallback', '1');
      transWrap.appendChild(buildTranslatedFragment(stripAllTokens(normalizedZh), null));
    }

    if (el.hasAttribute('data-kct-run')) {
      // Keep the gap to the control or block next to this run.
      if (/^\s/.test(origWrap.textContent || '')) transWrap.insertBefore(document.createTextNode(' '), transWrap.firstChild);
      if (/\s$/.test(origWrap.textContent || '')) transWrap.appendChild(document.createTextNode(' '));
    }

    if (needsInlineInjection(el)) {
      el.setAttribute('data-kct-inline-layout', '1');
    }
    // In replace mode the translation wrapper is display:contents. Inside a flex/grid host that
    // would turn every translated text run and link into its own layout cell, so the wrapper
    // becomes ONE cell there instead.
    try {
      if (/flex|grid/.test(getComputedStyle(el).display || '')) {
        el.setAttribute('data-kct-flex-host', '1');
        groupFlexRuns(transWrap);
      }
    } catch (_) { /* ignore */ }

    const typoInfo = typo || KCTSiteAnalyzer?.probeTypography?.(el) || {
      archetype: 'sans',
      needsLineHeightLift: false,
      origFontFamily: ''
    };

    const archetype = typoInfo.archetype || 'sans';
    el.setAttribute('data-kct-typo', archetype);
    if (typoInfo.needsLineHeightLift) {
      el.setAttribute('data-kct-lh-lift', '1');
    }

    const safeFont = sanitizeFontFamily(typoInfo.origFontFamily);
    if (safeFont) {
      el.style.setProperty('--kct-orig-font', safeFont);
      el.setAttribute('data-kct-has-orig-font', '1');
    } else {
      el.style.removeProperty('--kct-orig-font');
      el.removeAttribute('data-kct-has-orig-font');
    }

    if (listAnchor && listAnchor.parentNode === el) {
      el.insertBefore(origWrap, listAnchor);
      el.insertBefore(transWrap, listAnchor);
    } else {
      el.append(origWrap, transWrap);
    }

    el.setAttribute('data-kct-has-trans', '1');
    sourceTextByHost.set(el, { text: readSourceText(el), at: Date.now() });
    restoreCloneTypography(placeholders);
    if (el.getAttribute('data-kct-pdf-block') === '1') {
      if (el.getAttribute('data-kct-pdf-toc') === '1') appendPdfTocTail(el);
      styleAndFitPdfOverlayBlock(el);
    }
    if (state?.elementState) state.elementState.set(el, 'done');
    return 'rendered';
  }

  function nextFrameOrFallback() {
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        resolve();
      };
      const timer = setTimeout(finish, 600);
      requestAnimationFrame(() => {
        clearTimeout(timer);
        finish();
      });
    });
  }

  async function renderJobsWithRAF(jobs, settings, notebookAdapter, state) {
    if (!jobs || jobs.length === 0) return;
    const MAX_PER_FRAME = 15;

    for (let i = 0; i < jobs.length; i += MAX_PER_FRAME) {
      const slice = jobs.slice(i, i + MAX_PER_FRAME);
      await nextFrameOrFallback();

      for (const job of slice) {
        if (job.epoch !== undefined && state && job.epoch !== state.translationEpoch) {
          continue;
        }
        try {
          if (job.kind === 'comment') {
            const outcome = notebookAdapter.renderCommentTranslation(job, settings, state);
            if (outcome === 'rendered') {
              state.totalTranslated += 1;
            } else {
              state.totalDetected = Math.max(state.totalTranslated, state.totalDetected - 1);
            }
          } else {
            const outcome = applyBlockTranslation(job, settings, state);
            if (outcome === 'rendered') {
              state.totalTranslated += 1;
            } else {
              state.totalDetected = Math.max(state.totalTranslated, state.totalDetected - 1);
            }
          }
        } catch (jobErr) {
          console.warn('[KCT] render job error:', jobErr);
          if (state && !state.lastErrorMsg) {
            state.lastErrorMsg = `渲染錯誤: ${jobErr?.message || jobErr}`;
          }
        }
      }

      if (i + MAX_PER_FRAME < jobs.length && typeof globalThis.scheduler?.yield === 'function') {
        try {
          await globalThis.scheduler.yield();
        } catch (_) {}
      }
    }
  }

  // Undo applyBlockTranslation for one host.
  function restoreBlock(el) {
    const origWrap = el.querySelector(':scope > [data-kct-ui="orig"]');
    const transWrap = el.querySelector(':scope > [data-kct-ui="trans"]');
    if (origWrap) {
      while (origWrap.firstChild) {
        el.insertBefore(origWrap.firstChild, origWrap);
      }
      origWrap.remove();
    }
    if (transWrap) {
      transWrap.remove();
    }
    const tocTail = el.querySelector(':scope > [data-kct-ui="toc"]');
    if (tocTail) tocTail.remove();
    el.removeAttribute('data-kct-has-trans');
    el.removeAttribute('data-kct-structure-fallback');
    el.removeAttribute('data-kct-inline-layout');
    el.removeAttribute('data-kct-flex-host');
    el.removeAttribute('data-kct-typo');
    el.removeAttribute('data-kct-lh-lift');
    el.removeAttribute('data-kct-has-orig-font');
    el.removeAttribute('data-kct-bidi');
    el.removeAttribute('data-kct-bidi-align');
    el.style.removeProperty('--kct-orig-font');
    el.style.removeProperty('--kct-pdf-bg');
    el.style.removeProperty('--kct-pdf-fg');
    el.style.removeProperty('--kct-pdf-fs');
    el.style.removeProperty('--kct-pdf-lh');
    el.style.removeProperty('--kct-pdf-fw');
    sourceTextByHost.delete(el);
  }

  function clearAllInjectedTranslations(state, notebookAdapter) {
    const findAll = (selector) => (KCTSiteAnalyzer?.queryAllDeep
      ? KCTSiteAnalyzer.queryAllDeep(document.body || document.documentElement, selector)
      : Array.from(document.querySelectorAll(selector)));

    for (const el of findAll('[data-kct-has-trans="1"]')) restoreBlock(el);
    if (KCTSiteAnalyzer?.unwrapTextRun) {
      for (const run of findAll('[data-kct-run]')) KCTSiteAnalyzer.unwrapTextRun(run);
    }

    if (KCTSiteAnalyzer?.restorePdfOverlayLayers) {
      KCTSiteAnalyzer.restorePdfOverlayLayers(document);
    }

    if (notebookAdapter?.clearNotebookOverlays) {
      notebookAdapter.clearNotebookOverlays(state);
    }

    clearAllImageVisionOverlays();

    if (state) {
      // Reset WeakMap completely so any previously 'queued' or 'observed' blocks can be re-scanned
      state.elementState = new WeakMap();
      state.translationEpoch += 1;
      if (Array.isArray(state.pendingItems)) {
        state.pendingItems.length = 0;
      }
      state.totalDetected = 0;
      state.totalTranslated = 0;
      state.lastErrorMsg = '';
    }
  }

  function refitAllPdfOverlayBlocks() {
    const blocks = document.querySelectorAll('p[data-kct-pdf-block="1"][data-kct-has-trans="1"]');
    for (const el of blocks) {
      styleAndFitPdfOverlayBlock(el);
    }
    refitAllImageVisionOverlays();
  }

  // =========================================================
  // R4: On-Demand Vision Image Overlay Renderer
  // =========================================================
  function fitVisionOverlayBlock(blockEl, role) {
    if (!blockEl || !blockEl.isConnected) return;
    const h = blockEl.clientHeight;
    const w = blockEl.clientWidth;
    if (h < 6 || w < 10) return;

    let fs = role === 'title'
      ? Math.min(24, Math.max(11, Math.round(h * 0.42)))
      : (role === 'badge'
        ? Math.min(15, Math.max(9.5, Math.round(h * 0.62)))
        : Math.min(16, Math.max(10, Math.round(h * 0.34))));

    blockEl.style.fontSize = `${fs}px`;
    let guard = 0;
    while (
      guard < 16 &&
      fs > 8.5 &&
      (blockEl.scrollHeight > h + 3 || blockEl.scrollWidth > w + 4)
    ) {
      fs = Math.max(8.5, +(fs - (fs > 15 ? 1.25 : 0.65)).toFixed(2));
      blockEl.style.fontSize = `${fs}px`;
      guard += 1;
    }
  }

  // Sibling labels of the same role (all card titles, all badges, all body lines) share one size,
  // like the original design; the smallest fitted size is used so every label still fits its box.
  function unifyVisionOverlayRoleSizes(layer) {
    if (!layer) return;
    const byRole = new Map();
    for (const blockEl of layer.querySelectorAll('.kct-img-overlay-block')) {
      const fs = parseFloat(blockEl.style.fontSize);
      if (!Number.isFinite(fs)) continue;
      const role = blockEl.getAttribute('data-kct-role') || 'body';
      if (!byRole.has(role)) byRole.set(role, []);
      byRole.get(role).push({ blockEl, fs });
    }
    for (const items of byRole.values()) {
      if (items.length < 2) continue;
      const shared = Math.min(...items.map((it) => it.fs));
      for (const it of items) it.blockEl.style.fontSize = `${shared}px`;
    }
  }

  function renderImageVisionOverlay(imgEl, blocks) {
    if (!imgEl || !imgEl.isConnected || !Array.isArray(blocks)) return null;
    // <source> only works while the <img> stays a direct child of its <picture>: wrap both.
    const wrapTarget = imgEl.parentElement?.tagName === 'PICTURE' ? imgEl.parentElement : imgEl;
    const parent = wrapTarget.parentElement;
    if (!parent) return null;

    // Reuse or wrap inside a dedicated relative host so overlay tracks exact image geometry
    let host = imgEl.closest('.kct-img-overlay-host[data-kct-ui="img-host"]');
    if (!host) {
      host = document.createElement('span');
      host.className = 'kct-img-overlay-host';
      host.setAttribute('data-kct-ui', 'img-host');
      const imgCs = getComputedStyle(imgEl);
      host.style.display = imgCs.display === 'block' ? 'block' : 'inline-block';
      host.style.position = 'relative';
      host.style.maxWidth = '100%';
      parent.insertBefore(host, wrapTarget);
      host.appendChild(wrapTarget);
    }

    let layer = host.querySelector(':scope > .kct-img-overlay-layer[data-kct-ui="img-overlay"]');
    if (layer) layer.remove();

    layer = document.createElement('div');
    layer.className = 'kct-img-overlay-layer';
    layer.setAttribute('data-kct-ui', 'img-overlay');
    layer.setAttribute('translate', 'no');

    const syncLayerBounds = () => {
      if (!imgEl.isConnected || !layer.isConnected) return;
      layer.style.left = `${imgEl.offsetLeft}px`;
      layer.style.top = `${imgEl.offsetTop}px`;
      layer.style.width = `${imgEl.clientWidth || imgEl.offsetWidth}px`;
      layer.style.height = `${imgEl.clientHeight || imgEl.offsetHeight}px`;
    };
    syncLayerBounds();

    for (const b of blocks) {
      const item = document.createElement('div');
      item.className = `kct-img-overlay-block kct-img-role-${b.role || 'body'}`;
      item.setAttribute('data-kct-ui', 'img-block');
      item.setAttribute('data-kct-role', b.role || 'body');
      const leftPct = Math.max(0, Math.min(99, b.xmin / 10));
      const topPct = Math.max(0, Math.min(99, b.ymin / 10));
      const widthPct = Math.max(1, Math.min(100 - leftPct, (b.xmax - b.xmin) / 10));
      const heightPct = Math.max(1, Math.min(100 - topPct, (b.ymax - b.ymin) / 10));
      item.style.left = `${leftPct.toFixed(2)}%`;
      item.style.top = `${topPct.toFixed(2)}%`;
      item.style.width = `${widthPct.toFixed(2)}%`;
      item.style.height = `${heightPct.toFixed(2)}%`;
      item.style.setProperty('--kct-img-bg', b.bg || '#ffffff');
      item.style.setProperty('--kct-img-fg', b.fg || '#1e293b');
      // Vision output sometimes inserts spaces between CJK characters; drop them so the label reads naturally
      const labelText = String(b.text || '').replace(/([\p{Script=Han}\u3000-\u303f\uff00-\uffef])\s+(?=[\p{Script=Han}\u3000-\u303f\uff00-\uffef])/gu, '$1');
      item.appendChild(document.createTextNode(labelText));
      layer.appendChild(item);
    }

    host.appendChild(layer);
    imgEl.setAttribute('data-kct-img-translated', '1');
    imgEl.setAttribute('data-kct-img-mode', 'translated');

    requestAnimationFrame(() => {
      syncLayerBounds();
      for (const blockEl of layer.querySelectorAll('.kct-img-overlay-block')) {
        fitVisionOverlayBlock(blockEl, blockEl.getAttribute('data-kct-role') || 'body');
      }
      unifyVisionOverlayRoleSizes(layer);
    });

    return layer;
  }

  function refitAllImageVisionOverlays() {
    const hosts = document.querySelectorAll('.kct-img-overlay-host[data-kct-ui="img-host"]');
    for (const host of hosts) {
      const imgEl = host.querySelector('img');
      const layer = host.querySelector(':scope > .kct-img-overlay-layer[data-kct-ui="img-overlay"]');
      if (!imgEl || !layer) continue;
      layer.style.left = `${imgEl.offsetLeft}px`;
      layer.style.top = `${imgEl.offsetTop}px`;
      layer.style.width = `${imgEl.clientWidth || imgEl.offsetWidth}px`;
      layer.style.height = `${imgEl.clientHeight || imgEl.offsetHeight}px`;
      for (const blockEl of layer.querySelectorAll('.kct-img-overlay-block')) {
        fitVisionOverlayBlock(blockEl, blockEl.getAttribute('data-kct-role') || 'body');
      }
      unifyVisionOverlayRoleSizes(layer);
    }
  }

  function unwrapImageHost(host) {
    const img = host.querySelector('img');
    if (img) {
      img.removeAttribute('data-kct-img-translated');
      img.removeAttribute('data-kct-img-mode');
      if (host.parentElement) {
        const wrapped = img.parentElement?.tagName === 'PICTURE' ? img.parentElement : img;
        host.parentElement.insertBefore(wrapped, host);
      }
    }
    host.remove();
  }

  function clearImageVisionOverlay(imgEl) {
    const host = imgEl.closest('.kct-img-overlay-host[data-kct-ui="img-host"]');
    if (host) unwrapImageHost(host);
  }

  function clearAllImageVisionOverlays() {
    const hosts = Array.from(document.querySelectorAll('.kct-img-overlay-host[data-kct-ui="img-host"]'));
    for (const host of hosts) unwrapImageHost(host);
  }

  globalThis.KCTRenderer = {
    installFrameworkCompat,
    applyDisplayModeClass,
    syncPageDarkClass,
    isTranslationOutdated,
    createSourceChangeTracker,
    restoreBlock,
    clearImageVisionOverlay,
    applyBlockTranslation,
    renderJobsWithRAF,
    clearAllInjectedTranslations,
    buildTranslatedFragment,
    validateTranslatedTokens,
    stripAllTokens,
    sanitizeFontFamily,
    styleAndFitPdfOverlayBlock,
    refitAllPdfOverlayBlocks,
    renderImageVisionOverlay,
    refitAllImageVisionOverlays,
    clearAllImageVisionOverlays
  };
})();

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

  const PAGE_STYLE_CSS = "/* Universal AI Web & Notebook Translator v2.0 - Page Typography & Mode Rules */\n/* Note: Floating control pill & selection popover are encapsulated in Shadow DOM. */\n\n:root {\n  --kct-accent: #1f3fae;\n  --kct-accent-soft: rgba(31, 63, 174, 0.07);\n  --kct-hairline: rgba(110, 126, 170, 0.5);\n  --kct-border: rgba(15, 23, 42, 0.12);\n  --kct-text: #1e293b;\n  --kct-bg: rgba(255, 255, 255, 0.9);\n\n  /* Default target language: Traditional Chinese (zh-TW) */\n  --kct-font-serif: \"Noto Serif TC\", \"Songti TC\", \"PMingLiU\", \"Source Han Serif TC\", Georgia, serif;\n  --kct-font-sans: \"PingFang TC\", \"Noto Sans TC\", \"Microsoft JhengHei\", \"Heiti TC\", -apple-system, BlinkMacSystemFont, sans-serif;\n  --kct-font-mono: \"JetBrains Mono\", \"SFMono-Regular\", Menlo, Monaco, Consolas, \"PingFang TC\", \"Noto Sans TC\", \"Microsoft JhengHei\", monospace;\n}\n\nhtml.kct-lang-sc {\n  --kct-font-serif: \"Noto Serif SC\", \"Songti SC\", \"STSong\", \"SimSun\", \"Source Han Serif SC\", Georgia, serif;\n  --kct-font-sans: \"PingFang SC\", \"Noto Sans SC\", \"Hiragino Sans GB\", \"Microsoft YaHei\", -apple-system, BlinkMacSystemFont, sans-serif;\n  --kct-font-mono: \"JetBrains Mono\", \"SFMono-Regular\", Menlo, Monaco, Consolas, \"PingFang SC\", \"Noto Sans SC\", \"Microsoft YaHei\", monospace;\n}\n\nhtml.kct-lang-ja {\n  --kct-font-serif: \"Hiragino Mincho ProN\", \"Yu Mincho\", \"Noto Serif JP\", \"MS PMincho\", Georgia, serif;\n  --kct-font-sans: \"Hiragino Sans\", \"Hiragino Kaku Gothic ProN\", \"Noto Sans JP\", \"Yu Gothic\", -apple-system, BlinkMacSystemFont, sans-serif;\n  --kct-font-mono: \"JetBrains Mono\", \"SFMono-Regular\", Menlo, Monaco, Consolas, \"Hiragino Sans\", \"Noto Sans JP\", monospace;\n}\n\nhtml.kct-lang-ko {\n  --kct-font-serif: \"Noto Serif KR\", \"AppleMyungjo\", \"Batang\", Georgia, serif;\n  --kct-font-sans: \"Apple SD Gothic Neo\", \"Noto Sans KR\", \"Malgun Gothic\", -apple-system, BlinkMacSystemFont, sans-serif;\n  --kct-font-mono: \"JetBrains Mono\", \"SFMono-Regular\", Menlo, Monaco, Consolas, \"Apple SD Gothic Neo\", \"Noto Sans KR\", monospace;\n}\n\nhtml.kct-lang-latin {\n  --kct-font-serif: Georgia, \"Charter\", \"Times New Roman\", serif;\n  --kct-font-sans: -apple-system, BlinkMacSystemFont, \"Segoe UI\", Roboto, \"Inter\", sans-serif;\n  --kct-font-mono: \"JetBrains Mono\", \"SFMono-Regular\", Menlo, Monaco, Consolas, monospace;\n}\n\nhtml.kct-page-dark,\nbody[data-jp-theme-light=\"false\"],\nhtml[data-theme=\"dark\"],\nhtml.dark,\nbody.theme-dark {\n  --kct-accent: #adc1ff;\n  --kct-accent-soft: rgba(173, 193, 255, 0.14);\n  --kct-hairline: rgba(173, 193, 255, 0.36);\n  --kct-border: rgba(255, 255, 255, 0.16);\n  --kct-text: #f1f5f9;\n  --kct-bg: rgba(15, 23, 42, 0.9);\n}\n\n/* Preserve table & Infobox column widths when CJK labels sit next to long unbroken URLs */\nhtml.kct-active:not(.kct-mode-original) table th[data-kct-has-trans=\"1\"] {\n  min-width: 4.5em;\n  word-break: keep-all;\n  overflow-wrap: break-word;\n}\n\nhtml.kct-active:not(.kct-mode-original) table td[data-kct-has-trans=\"1\"],\nhtml.kct-active:not(.kct-mode-original) .infobox td {\n  overflow-wrap: anywhere;\n  word-break: break-word;\n}\n\n/* =========================================================\n   1. Replace Mode (Native-Feel Typography Matching)\n   ========================================================= */\nhtml.kct-mode-replace .kct-orig-wrap {\n  display: none !important;\n}\n\nhtml.kct-mode-replace .kct-trans-wrap {\n  display: contents;\n}\n\n/* Bilingual mode shows the original too: hide media/box copies so they are not shown twice. */\nhtml.kct-mode-bilingual .kct-trans-wrap [data-kct-atomic=\"box\"] {\n  display: none !important;\n}\n\n/* Flex/grid hosts: each translated text run is ONE item (.kct-flex-run), atomic clones stay items. */\n.kct-flex-run {\n  min-width: 0;\n}\n\nhtml.kct-mode-replace [data-kct-has-trans=\"1\"] {\n  line-break: strict;\n  font-kerning: normal;\n  text-autospace: normal;\n  text-rendering: optimizeLegibility;\n  -webkit-font-smoothing: antialiased;\n}\n\n/* Native mode: keep original site Latin font first (when non-generic), fall back to matched Serif/Sans/Mono CJK */\nhtml.kct-typo-native.kct-mode-replace [data-kct-has-trans=\"1\"][data-kct-typo=\"serif\"] {\n  font-family: var(--kct-font-serif) !important;\n}\n\nhtml.kct-typo-native.kct-mode-replace [data-kct-has-trans=\"1\"][data-kct-typo=\"sans\"] {\n  font-family: var(--kct-font-sans) !important;\n}\n\nhtml.kct-typo-native.kct-mode-replace [data-kct-has-trans=\"1\"][data-kct-typo=\"mono\"] {\n  font-family: var(--kct-font-mono) !important;\n}\n\nhtml.kct-typo-native.kct-mode-replace [data-kct-has-trans=\"1\"][data-kct-has-orig-font=\"1\"][data-kct-typo=\"serif\"] {\n  font-family: var(--kct-orig-font), var(--kct-font-serif) !important;\n}\n\nhtml.kct-typo-native.kct-mode-replace [data-kct-has-trans=\"1\"][data-kct-has-orig-font=\"1\"][data-kct-typo=\"sans\"] {\n  font-family: var(--kct-orig-font), var(--kct-font-sans) !important;\n}\n\nhtml.kct-typo-native.kct-mode-replace [data-kct-has-trans=\"1\"][data-kct-has-orig-font=\"1\"][data-kct-typo=\"mono\"] {\n  font-family: var(--kct-orig-font), var(--kct-font-mono) !important;\n}\n\n/* System mode: uniform clean sans font */\nhtml.kct-typo-system.kct-mode-replace [data-kct-has-trans=\"1\"] {\n  font-family: var(--kct-font-sans) !important;\n}\n\n/* Preserve mode: do not override font-family or line-height */\n\n/* Selective line-height lift ONLY on dense multi-line reading prose */\nhtml.kct-mode-replace:not(.kct-typo-preserve) [data-kct-has-trans=\"1\"][data-kct-lh-lift=\"1\"] {\n  line-height: 1.72 !important;\n}\n\n/* =========================================================\n   2. Original Mode (Instant Zero-Cost Compare)\n   ========================================================= */\nhtml.kct-mode-original .kct-trans-wrap {\n  display: none !important;\n}\n\nhtml.kct-mode-original .kct-orig-wrap {\n  display: contents;\n}\n\n/* =========================================================\n   3. Bilingual Mode (Clean Hairline Contrast)\n   ========================================================= */\nhtml.kct-mode-bilingual .kct-orig-wrap {\n  display: contents;\n}\n\nhtml.kct-mode-bilingual .kct-trans-wrap {\n  display: block;\n  /* A softer version of the text's own colour, so it stays readable on dark or coloured sections too */\n  color: inherit;\n  color: color-mix(in srgb, currentcolor 80%, transparent);\n  margin-top: 0.35em;\n  padding-left: 10px;\n  border-left: 2px solid var(--kct-hairline);\n  font-size: 0.94em;\n  line-height: 1.7;\n  font-weight: 400;\n  line-break: strict;\n  font-kerning: normal;\n  text-autospace: normal;\n  text-rendering: optimizeLegibility;\n  -webkit-font-smoothing: antialiased;\n}\n\nhtml.kct-typo-native.kct-mode-bilingual [data-kct-has-trans=\"1\"][data-kct-typo=\"serif\"] > .kct-trans-wrap {\n  font-family: var(--kct-font-serif);\n}\n\nhtml.kct-typo-native.kct-mode-bilingual [data-kct-has-trans=\"1\"][data-kct-typo=\"sans\"] > .kct-trans-wrap {\n  font-family: var(--kct-font-sans);\n}\n\nhtml.kct-typo-native.kct-mode-bilingual [data-kct-has-trans=\"1\"][data-kct-typo=\"mono\"] > .kct-trans-wrap {\n  font-family: var(--kct-font-mono);\n}\n\nhtml.kct-typo-native.kct-mode-bilingual [data-kct-has-trans=\"1\"][data-kct-has-orig-font=\"1\"][data-kct-typo=\"serif\"] > .kct-trans-wrap {\n  font-family: var(--kct-orig-font), var(--kct-font-serif);\n}\n\nhtml.kct-typo-native.kct-mode-bilingual [data-kct-has-trans=\"1\"][data-kct-has-orig-font=\"1\"][data-kct-typo=\"sans\"] > .kct-trans-wrap {\n  font-family: var(--kct-orig-font), var(--kct-font-sans);\n}\n\nhtml.kct-typo-native.kct-mode-bilingual [data-kct-has-trans=\"1\"][data-kct-has-orig-font=\"1\"][data-kct-typo=\"mono\"] > .kct-trans-wrap {\n  font-family: var(--kct-orig-font), var(--kct-font-mono);\n}\n\nhtml.kct-typo-system.kct-mode-bilingual .kct-trans-wrap {\n  font-family: var(--kct-font-sans);\n}\n\nhtml.kct-mode-bilingual [data-kct-inline-layout=\"1\"] > .kct-trans-wrap {\n  display: inline;\n  margin-top: 0;\n  margin-left: 0.45em;\n  padding-left: 0.45em;\n  border-left: 1px solid var(--kct-hairline);\n}\n\nhtml.kct-mode-bilingual [data-kct-inline-layout=\"1\"][data-kct-bidi=\"ltr\"] > .kct-trans-wrap {\n  margin-right: 0.45em;\n  margin-left: 0;\n  padding-right: 0.45em;\n  padding-left: 0;\n  border-right: 1px solid var(--kct-hairline);\n  border-left: 0;\n}\n\n/* Translation written the other way round than the page (Arabic page -> Chinese): each paragraph takes\n   its direction from its text, while the page's own direction (list markers, layout) stays. */\nhtml.kct-mode-replace [data-kct-bidi],\nhtml.kct-mode-bilingual [data-kct-bidi] > .kct-trans-wrap {\n  unicode-bidi: plaintext;\n}\n\nhtml.kct-mode-replace [data-kct-bidi-align=\"right\"],\nhtml.kct-mode-bilingual [data-kct-bidi-align=\"right\"] > .kct-trans-wrap {\n  text-align: right;\n}\n\nhtml.kct-mode-replace [data-kct-bidi-align=\"left\"],\nhtml.kct-mode-bilingual [data-kct-bidi-align=\"left\"] > .kct-trans-wrap {\n  text-align: left;\n}\n\nhtml.kct-mode-bilingual [data-kct-bidi=\"ltr\"] > .kct-trans-wrap {\n  padding-right: 10px;\n  padding-left: 0;\n  border-right: 2px solid var(--kct-hairline);\n  border-left: 0;\n}\n\n/* =========================================================\n   Non-destructive Code Comment Translation\n   - Static <pre>: CSS attr() + font-size:0 swap\n   - CodeMirror 6 (.cm-editor): non-intrusive .cm-scroller overlay layer\n   ========================================================= */\nhtml.kct-comments-on:not(.kct-mode-original) pre span[data-kct-comment-trans] {\n  font-size: 0 !important;\n  letter-spacing: 0 !important;\n}\n\nhtml.kct-comments-on:not(.kct-mode-original) pre span[data-kct-comment-trans]::after {\n  content: attr(data-kct-comment-trans);\n  font-size: var(--kct-code-font-size, 13px);\n  letter-spacing: normal;\n  font-family: var(--kct-font-mono);\n}\n\n.kct-cm-layer {\n  position: absolute;\n  inset: 0;\n  pointer-events: none;\n  z-index: 4;\n  overflow: visible;\n}\n\n.kct-cm-comment {\n  position: absolute;\n  display: flex;\n  align-items: center;\n  white-space: pre;\n  overflow: hidden;\n  text-overflow: ellipsis;\n  font-family: var(--kct-font-mono);\n  pointer-events: none;\n  box-sizing: border-box;\n}\n\nhtml.kct-mode-original .kct-cm-layer,\nhtml:not(.kct-comments-on) .kct-cm-layer,\nhtml .cm-editor.cm-focused .kct-cm-layer {\n  display: none !important;\n}\n\n/* Monaco Editor (.monaco-editor) non-intrusive .lines-content overlay layer */\n.kct-monaco-layer {\n  position: absolute;\n  inset: 0;\n  pointer-events: none;\n  z-index: 6;\n  overflow: visible;\n}\n\n.kct-monaco-comment {\n  position: absolute;\n  pointer-events: none;\n  box-sizing: border-box;\n  font-family: var(--kct-font-mono);\n  overflow: hidden;\n  padding-right: 6px;\n}\n\n.kct-monaco-comment--block {\n  white-space: pre-wrap;\n  word-break: break-word;\n  overflow-wrap: anywhere;\n}\n\n.kct-monaco-comment--line {\n  display: flex;\n  align-items: center;\n  white-space: pre;\n  text-overflow: ellipsis;\n}\n\nhtml.kct-mode-original .kct-monaco-layer,\nhtml:not(.kct-comments-on) .kct-monaco-layer {\n  display: none !important;\n}\n\n/* =========================================================\n   Jupyter Code Cell Output Quick Translate Button & Result\n   ========================================================= */\n.kct-output-host {\n  position: relative;\n}\n\n.kct-output-btn {\n  all: unset;\n  box-sizing: border-box;\n  position: absolute;\n  top: 6px;\n  right: 8px;\n  z-index: 10;\n  cursor: pointer;\n  font-family: var(--kct-font-sans);\n  font-size: 11px;\n  font-weight: 600;\n  padding: 2px 8px;\n  border-radius: 999px;\n  background: var(--kct-bg);\n  color: var(--kct-accent);\n  border: 1px solid var(--kct-border);\n  box-shadow: 0 2px 6px rgba(15, 23, 42, 0.08);\n  transition: background 0.15s ease, color 0.15s ease;\n}\n\n.kct-output-btn:hover {\n  opacity: 1;\n  background: var(--kct-accent-soft);\n  color: var(--kct-accent);\n  border-color: var(--kct-accent);\n}\n\n.kct-output-trans {\n  font-family: var(--kct-font-sans);\n  color: var(--kct-text);\n  background: var(--kct-accent-soft);\n  border-radius: 6px;\n  padding: 8px 12px;\n  margin-top: 8px;\n  font-size: 13px;\n  line-height: 1.65;\n  white-space: pre-wrap;\n  word-break: break-word;\n}\n\n/* =========================================================\n   5. Image/Canvas-Backed PDF Text Layer Overlay (Google Drive PDF Viewer)\n   ========================================================= */\nhtml.kct-active:not(.kct-mode-original) [data-kct-pdf-layer=\"1\"] {\n  z-index: 2 !important;\n  opacity: 1 !important;\n  pointer-events: none !important;\n  overflow: visible !important;\n}\n\nhtml.kct-active:not(.kct-mode-original) [data-kct-pdf-layer=\"1\"] > :not([data-kct-has-trans=\"1\"]),\nhtml.kct-active:not(.kct-mode-original) [data-kct-pdf-layer=\"1\"] > [data-kct-pdf-merged=\"absorbed\"] {\n  opacity: 0 !important;\n  pointer-events: none !important;\n}\n\nhtml.kct-active:not(.kct-mode-original) [data-kct-pdf-layer=\"1\"] > p[data-kct-pdf-block=\"1\"][data-kct-has-trans=\"1\"] {\n  opacity: 1 !important;\n  pointer-events: auto !important;\n  background-color: var(--kct-pdf-bg, #ffffff) !important;\n  box-shadow: 0 0 0 2px var(--kct-pdf-bg, #ffffff) !important;\n  color: var(--kct-pdf-fg, #1e293b) !important;\n  font-size: var(--kct-pdf-fs, 13px) !important;\n  line-height: var(--kct-pdf-lh, 1.42) !important;\n  font-weight: var(--kct-pdf-fw, 400) !important;\n  box-sizing: border-box !important;\n  margin: 0 !important;\n  padding: 1px 4px !important;\n  border-radius: 2px !important;\n  display: block !important;\n  white-space: normal !important;\n  word-break: break-word !important;\n  overflow: hidden !important;\n  transition: box-shadow 0.14s ease;\n}\n\nhtml.kct-active:not(.kct-mode-original) [data-kct-pdf-layer=\"1\"] > p[data-kct-pdf-block=\"1\"][data-kct-has-trans=\"1\"]:hover {\n  z-index: 30 !important;\n  overflow: visible !important;\n  height: auto !important;\n}\n\n/* In fixed-coordinate PDF overlay layers, keep layout clean in Bilingual mode and expand full bilingual card on hover */\nhtml.kct-active.kct-mode-bilingual [data-kct-pdf-layer=\"1\"] > p[data-kct-pdf-block=\"1\"][data-kct-has-trans=\"1\"] > .kct-orig-wrap {\n  display: none !important;\n}\n\nhtml.kct-active.kct-mode-bilingual [data-kct-pdf-layer=\"1\"] > p[data-kct-pdf-block=\"1\"][data-kct-has-trans=\"1\"] > .kct-trans-wrap {\n  display: contents !important;\n  color: var(--kct-pdf-fg, #1e293b) !important;\n  margin: 0 !important;\n  padding: 0 !important;\n  border: none !important;\n  font-size: inherit !important;\n  line-height: inherit !important;\n  font-weight: inherit !important;\n}\n\nhtml.kct-active.kct-mode-bilingual [data-kct-pdf-layer=\"1\"] > p[data-kct-pdf-block=\"1\"][data-kct-has-trans=\"1\"]:hover {\n  z-index: 30 !important;\n  height: auto !important;\n  padding: 8px 10px !important;\n  border-radius: 6px !important;\n  border: 1px solid var(--kct-accent) !important;\n  box-shadow: 0 10px 28px rgba(15, 23, 42, 0.25) !important;\n}\n\nhtml.kct-active.kct-mode-bilingual [data-kct-pdf-layer=\"1\"] > p[data-kct-pdf-block=\"1\"][data-kct-has-trans=\"1\"]:hover > .kct-orig-wrap {\n  display: block !important;\n  font-size: 0.86em !important;\n  line-height: 1.4 !important;\n  opacity: 0.76 !important;\n  margin-bottom: 6px !important;\n  padding-bottom: 6px !important;\n  border-bottom: 1px dashed rgba(110, 126, 170, 0.5) !important;\n}\n\n/* =========================================================\n   Google Drive PDF: table-of-contents rows\n   (translated title + native dot leader + right-aligned page number).\n   Placed last so it overrides the generic overlay / bilingual hover rules above.\n   ========================================================= */\nhtml.kct-active:not(.kct-mode-original) [data-kct-pdf-layer=\"1\"] > p[data-kct-pdf-block=\"1\"][data-kct-pdf-toc=\"1\"][data-kct-has-trans=\"1\"] {\n  display: flex !important;\n  align-items: baseline !important;\n  white-space: nowrap !important;\n  overflow: hidden !important;\n}\n\nhtml.kct-active:not(.kct-mode-original) [data-kct-pdf-layer=\"1\"] > p[data-kct-pdf-block=\"1\"][data-kct-pdf-toc=\"1\"][data-kct-has-trans=\"1\"] > .kct-orig-wrap,\nhtml.kct-active:not(.kct-mode-original) [data-kct-pdf-layer=\"1\"] > p[data-kct-pdf-block=\"1\"][data-kct-pdf-toc=\"1\"][data-kct-has-trans=\"1\"]:hover > .kct-orig-wrap {\n  display: none !important;\n}\n\nhtml.kct-active:not(.kct-mode-original) [data-kct-pdf-layer=\"1\"] > p[data-kct-pdf-block=\"1\"][data-kct-pdf-toc=\"1\"][data-kct-has-trans=\"1\"] > .kct-trans-wrap {\n  display: block !important;\n  flex: 0 1 auto !important;\n  min-width: 0 !important;\n  overflow: hidden !important;\n  text-overflow: ellipsis !important;\n  white-space: nowrap !important;\n}\n\nhtml.kct-active.kct-mode-bilingual [data-kct-pdf-layer=\"1\"] > p[data-kct-pdf-block=\"1\"][data-kct-pdf-toc=\"1\"][data-kct-has-trans=\"1\"]:hover {\n  height: auto !important;\n  padding: 1px 4px !important;\n}\n\n[data-kct-pdf-layer=\"1\"] > p > .kct-pdf-toc-tail {\n  display: none;\n}\n\nhtml.kct-active:not(.kct-mode-original) [data-kct-pdf-layer=\"1\"] > p[data-kct-pdf-block=\"1\"][data-kct-pdf-toc=\"1\"][data-kct-has-trans=\"1\"] > .kct-pdf-toc-tail {\n  display: flex !important;\n  flex: 1 1 auto !important;\n  align-items: baseline !important;\n  min-width: 2.2em !important;\n}\n\n[data-kct-pdf-layer=\"1\"] .kct-pdf-toc-leader {\n  flex: 1 1 auto;\n  height: 0;\n  margin: 0 0.5em;\n  border-bottom: 0.13em dotted currentColor;\n  opacity: 0.6;\n}\n\n[data-kct-pdf-layer=\"1\"] > p[data-kct-pdf-toc-leader=\"none\"] .kct-pdf-toc-leader {\n  border-bottom-color: transparent;\n}\n\n[data-kct-pdf-layer=\"1\"] .kct-pdf-toc-num {\n  flex: none;\n  font-variant-numeric: tabular-nums;\n}\n\n/* =========================================================\n   6. R4: On-Demand Vision Image Overlay Translation\n   ========================================================= */\n.kct-img-overlay-host {\n  position: relative;\n  line-height: 0;\n}\n\n.kct-img-overlay-layer {\n  position: absolute;\n  pointer-events: none;\n  z-index: 6;\n  overflow: hidden;\n  box-sizing: border-box;\n}\n\nhtml.kct-mode-original .kct-img-overlay-layer,\n.kct-img-overlay-host > img[data-kct-img-mode=\"original\"] ~ .kct-img-overlay-layer {\n  display: none !important;\n}\n\n.kct-img-overlay-host:has(> picture > img[data-kct-img-mode=\"original\"]) > .kct-img-overlay-layer {\n  display: none !important;\n}\n\n.kct-img-overlay-block {\n  position: absolute;\n  box-sizing: border-box;\n  background-color: var(--kct-img-bg, #ffffff);\n  box-shadow: 0 0 0 2px var(--kct-img-bg, #ffffff);\n  color: var(--kct-img-fg, #1e293b);\n  font-family: var(--kct-font-sans);\n  line-height: 1.28;\n  padding: 1px 3px;\n  border-radius: 3px;\n  display: flex;\n  align-items: center;\n  white-space: normal;\n  word-break: break-word;\n  overflow: hidden;\n  pointer-events: auto;\n}\n\n.kct-img-overlay-block.kct-img-role-title {\n  font-weight: 700;\n  line-height: 1.22;\n}\n\n.kct-img-overlay-block.kct-img-role-badge {\n  font-weight: 600;\n  justify-content: center;\n  text-align: center;\n  border-radius: 999px;\n}\n\n.kct-img-overlay-block:hover {\n  z-index: 20;\n  overflow: visible;\n  height: auto !important;\n  box-shadow: 0 4px 14px rgba(15, 23, 42, 0.18), 0 0 0 1px var(--kct-accent);\n}\n\n/* =========================================================\n   Structure guard: when a translation lost a link or protected node,\n   keep the clickable original visible next to the translation.\n   ========================================================= */\nhtml.kct-mode-replace [data-kct-structure-fallback=\"1\"] > .kct-orig-wrap {\n  display: contents !important;\n}\n\nhtml.kct-mode-replace [data-kct-structure-fallback=\"1\"] > .kct-trans-wrap {\n  display: block;\n  color: inherit;\n  color: color-mix(in srgb, currentcolor 80%, transparent);\n  margin-top: 0.35em;\n  padding-left: 10px;\n  border-left: 2px solid var(--kct-hairline);\n  font-size: 0.94em;\n  line-height: 1.7;\n  font-weight: 400;\n  line-break: strict;\n  font-kerning: normal;\n  text-autospace: normal;\n  text-rendering: optimizeLegibility;\n  -webkit-font-smoothing: antialiased;\n}\n";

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

})(globalThis, { scheduler: globalThis.scheduler });
