const {
  SETTINGS_KEY,
  PROVIDER_PRESETS,
  TARGET_LANGUAGES,
  DEFAULT_GLOSSARY,
  getSettings,
  saveSettings,
  resolveEndpoint,
  resolveStreamEndpoint,
  isLocalEndpoint,
  allowsEmptyApiKey,
  sanitizeApiKey,
  validateApiKey,
  normalizeProviderProfiles,
  isProfileSaved,
  listSavedProviders,
  switchActiveProviderSettings,
  removeProviderProfile
} = globalThis.KCTConfig;

let whitelistHosts = [];
let lastSyncUrl = '';
let draftProfiles = {};
let persistedActiveProviderId = 'gemini';
let currentProviderId = 'gemini';
let selectedFallbackProviderId = '';
let saveStatusTimer = null;
let listModelsSeq = 0;
let testConnSeq = 0;
let chipSwitchSeq = 0;
let whitelistQueue = Promise.resolve();
let isProviderFormDirty = false;

const SPECIMEN_TRANSLATIONS = {
  'zh-TW': '好的排版會隱身，留下的是作者的聲音。',
  'zh-CN': '好的排版会隐身，留下的是作者的声音。',
  ja: '優れた組版は姿を消し、あとに残るのは書き手の声である。',
  ko: '좋은 타이포그래피는 사라지고, 글쓴이의 목소리만 남는다.',
  es: 'La buena tipografía desaparece y queda la voz de quien escribe.',
  fr: "La bonne typographie s'efface et laisse la voix de l'auteur.",
  de: 'Gute Typografie verschwindet, und es bleibt die Stimme des Autors.',
  vi: 'Kiểu chữ đẹp sẽ ẩn mình, chỉ còn lại tiếng nói của người viết.',
  pt: 'A boa tipografia desaparece, e fica a voz de quem escreve.'
};

function getDisplayModeValue() {
  return document.querySelector('input[name="display-mode"]:checked')?.value || 'replace';
}

function setDisplayModeValue(mode) {
  const radios = [...document.querySelectorAll('input[name="display-mode"]')];
  const target = radios.find((r) => r.value === mode) || radios[0];
  if (target) target.checked = true;
}

// The specimen shows exactly what the current mode, language and font choices produce.
function renderSpecimen() {
  const box = document.getElementById('specimen');
  const trans = document.getElementById('specimen-trans');
  if (!box || !trans) return;
  const lang = document.getElementById('lang-select')?.value || 'zh-TW';
  const sample = SPECIMEN_TRANSLATIONS[lang];
  const customName = document.getElementById('custom-lang-input')?.value.trim();
  trans.textContent = sample || (customName ? `譯文會以 ${customName} 顯示。` : '譯文會以你指定的語言顯示。');
  trans.lang = sample ? lang : 'zh-TW';
  box.dataset.mode = getDisplayModeValue();
  box.dataset.typo = document.getElementById('typography-match')?.value || 'native';
}

function initSectionNav() {
  const links = [...document.querySelectorAll('#section-nav a')];
  const sections = links.map((a) => document.querySelector(a.getAttribute('href'))).filter(Boolean);
  const update = () => {
    const line = window.innerHeight * 0.3;
    const atEnd = window.scrollY > 0 && window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
    let current = sections[0];
    for (const s of sections) {
      if (s.getBoundingClientRect().top <= line) current = s;
    }
    if (atEnd) current = sections[sections.length - 1];
    for (const a of links) {
      if (a.getAttribute('href') === `#${current?.id}`) a.setAttribute('aria-current', 'true');
      else a.removeAttribute('aria-current');
    }
  };
  document.addEventListener('scroll', update, { passive: true });
  window.addEventListener('resize', update);
  update();
}

// Accepts what a person types or pastes (URL, host, host:port) and returns a bare host name.
// Single-label intranet hosts are valid: the popup can add them from the current tab.
function normalizeHostInput(raw) {
  const trimmed = String(raw || '').trim().replace(/^\*\./, '');
  if (!trimmed || /[@*\s]/.test(trimmed)) return '';
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `http://${trimmed}`);
    const host = url.hostname.toLowerCase().replace(/^\.+|\.+$/g, '');
    if (host.includes('..')) return '';
    return /^(\[[0-9a-f:.]+\]|[a-z0-9_]([a-z0-9_.-]*[a-z0-9_])?)$/i.test(host) ? host : '';
  } catch (_) {
    return '';
  }
}

// Destructive buttons ask for a second press instead of acting at once.
function requireSecondPress(btn, confirmLabel, action) {
  const label = btn.textContent;
  let timer = null;
  const reset = () => {
    clearTimeout(timer);
    btn.textContent = label;
    delete btn.dataset.confirm;
  };
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    if (btn.dataset.confirm === 'true') {
      reset();
      void action();
      return;
    }
    btn.dataset.confirm = 'true';
    btn.textContent = confirmLabel;
    timer = setTimeout(reset, 5000);
  });
  btn.addEventListener('blur', reset);
}

function renderWhitelist() {
  const container = document.getElementById('whitelist-list');
  if (!container) return;
  container.textContent = '';

  if (!whitelistHosts.length) {
    const empty = document.createElement('span');
    empty.className = 'host-empty';
    empty.textContent = '還沒有加入任何網站';
    container.appendChild(empty);
    return;
  }

  for (const host of whitelistHosts) {
    const chip = document.createElement('span');
    chip.className = 'host-chip';

    const text = document.createElement('span');
    text.textContent = host;
    chip.appendChild(text);

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'host-chip-remove';
    removeBtn.textContent = '×';
    removeBtn.setAttribute('aria-label', `移除 ${host}`);
    removeBtn.title = `移除 ${host}`;
    removeBtn.addEventListener('click', () => {
      whitelistQueue = whitelistQueue.then(async () => {
        try {
          const latest = await getSettings();
          const current = Array.isArray(latest.autoTranslateHosts) ? latest.autoTranslateHosts : whitelistHosts;
          whitelistHosts = current
            .map((h) => normalizeHostInput(h))
            .filter((h) => h && h !== host);
          renderWhitelist();
          await saveSettings({ autoTranslateHosts: [...whitelistHosts] });
          const fb = document.getElementById('whitelist-feedback');
          if (fb) fb.textContent = `已移除 ${host}`;
        } catch (err) {
          const fb = document.getElementById('whitelist-feedback');
          if (fb) fb.textContent = `移除失敗：${err?.message || '儲存失敗'}`;
        }
      });
    });

    chip.appendChild(removeBtn);
    container.appendChild(chip);
  }
}

async function handleAddHost() {
  const input = document.getElementById('whitelist-host-input');
  const fb = document.getElementById('whitelist-feedback');
  if (!input || !fb) return;
  const normalized = normalizeHostInput(input.value);

  if (!normalized) {
    fb.textContent = '請輸入網域，例如 www.kaggle.com';
    return;
  }

  input.value = '';
  whitelistQueue = whitelistQueue.then(async () => {
    try {
      const latest = await getSettings();
      const existing = Array.isArray(latest.autoTranslateHosts)
        ? [...new Set(latest.autoTranslateHosts.map((h) => normalizeHostInput(h)).filter(Boolean))]
        : [...whitelistHosts];
      if (existing.includes(normalized)) {
        whitelistHosts = existing;
        renderWhitelist();
        fb.textContent = `${normalized} 已經在清單中`;
        return;
      }
      whitelistHosts = [...existing, normalized];
      renderWhitelist();
      await saveSettings({ autoTranslateHosts: [...whitelistHosts] });
      fb.textContent = `已加入 ${normalized}`;
    } catch (err) {
      fb.textContent = `加入失敗：${err?.message || '儲存失敗'}`;
    }
  });
  await whitelistQueue;
}

function normalizeApiKeyValue(raw) {
  if (typeof sanitizeApiKey === 'function') {
    return sanitizeApiKey(raw);
  }
  return String(raw || '').trim().replace(/^Bearer\s+/i, '').trim();
}

function checkLocalEndpoint(baseUrl) {
  if (typeof isLocalEndpoint === 'function') {
    return isLocalEndpoint(baseUrl);
  }
  return /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?(\/|$)/i.test(String(baseUrl || '').trim());
}

function showSaveStatus(message, isError = false, durationMs = 2800) {
  const statusEl = document.getElementById('save-status');
  if (!statusEl) return;
  if (saveStatusTimer) {
    clearTimeout(saveStatusTimer);
    saveStatusTimer = null;
  }
  statusEl.className = isError ? 'inline-status err' : 'inline-status ok';
  statusEl.textContent = message;
  if (durationMs > 0) {
    saveStatusTimer = setTimeout(() => {
      if (statusEl.textContent === message) {
        statusEl.textContent = '';
        statusEl.className = 'inline-status';
      }
    }, durationMs);
  }
}

function buildDraftProviderProfiles(activeProviderId, activeProfile) {
  const merged = normalizeProviderProfiles(draftProfiles);
  if (isProfileSaved(activeProviderId, activeProfile)) {
    merged[activeProviderId] = {
      protocol: activeProfile.protocol,
      baseUrl: activeProfile.baseUrl,
      apiKey: activeProfile.apiKey,
      model: activeProfile.model,
      thinkingEffort: activeProfile.thinkingEffort || 'fastest'
    };
  } else {
    delete merged[activeProviderId];
  }
  return merged;
}

function stashCurrentProviderToDraft() {
  const pid = currentProviderId || document.getElementById('provider-select')?.value || 'gemini';
  const activeProfile = {
    protocol: document.getElementById('protocol-select')?.value || 'openai',
    baseUrl: document.getElementById('baseurl-input')?.value.trim() || '',
    apiKey: normalizeApiKeyValue(document.getElementById('apikey-input')?.value || ''),
    model: document.getElementById('model-input')?.value.trim() || '',
    thinkingEffort: document.getElementById('thinking-effort')?.value || 'fastest'
  };
  draftProfiles = buildDraftProviderProfiles(pid, activeProfile);
}

const byId = (id) => document.getElementById(id);
const valueControl = (id, fallback) => ({
  read: () => byId(id).value,
  write: (v) => { byId(id).value = v ?? fallback; }
});
const checkControl = (id, onByDefault) => ({
  read: () => byId(id).checked,
  write: (v) => { byId(id).checked = onByDefault ? v !== false : Boolean(v); }
});

// One entry per independent setting. Each is saved, and refreshed from other windows, on its own.
const SIMPLE_CONTROLS = {
  targetLang: valueControl('lang-select', 'zh-TW'),
  customTargetLang: valueControl('custom-lang-input', ''),
  displayMode: { read: getDisplayModeValue, write: (v) => setDisplayModeValue(v || 'replace') },
  typographyMatch: valueControl('typography-match', 'native'),
  translateCodeComments: checkControl('translate-code-comments', true),
  showOutputTranslateBtn: checkControl('show-output-btn', true),
  checkForUpdates: checkControl('check-for-updates', true),
  lazyViewport: checkControl('lazy-viewport', true),
  streamTranslation: checkControl('stream-translation', true),
  autoTranslate: checkControl('global-auto-translate', false),
  batchSize: valueControl('batch-size', 20),
  maxBatchChars: valueControl('max-batch-chars', 5500),
  temperature: valueControl('temperature-input', 0.2),
  customGlossary: valueControl('glossary-input', DEFAULT_GLOSSARY)
};
const SIMPLE_KEYS = Object.keys(SIMPLE_CONTROLS);
const PROVIDER_KEYS = [
  'providerId', 'protocol', 'baseUrl', 'apiKey', 'model', 'thinkingEffort', 'providerProfiles', 'fallbackProviderId'
];

// Everything a phone-sync link carries.
const SYNC_KEYS = [...PROVIDER_KEYS, 'targetLang', 'customTargetLang', 'typographyMatch'];

// What the form looked like when it last matched storage.
let baseline = null;

function changedKeys(form = readFormValues()) {
  if (!baseline) return [];
  // Profiles are rebuilt while editing, so their key order means nothing.
  const comparable = (v, key) => JSON.stringify(key === 'providerProfiles' ? Object.entries(v || {}).sort(([a], [b]) => (a < b ? -1 : 1)) : v);
  return [...SIMPLE_KEYS, ...PROVIDER_KEYS].filter((k) => comparable(form[k], k) !== comparable(baseline[k], k));
}

// The provider part was just written to storage; other unsaved edits stay unsaved.
function rebaseProvider() {
  const form = readFormValues();
  for (const key of PROVIDER_KEYS) baseline[key] = form[key];
  refreshSaveBar();
}

function refreshSaveBar() {
  const bar = byId('save-bar');
  if (bar) bar.dataset.dirty = String(changedKeys().length > 0);
}

function markClean() {
  baseline = readFormValues();
  refreshSaveBar();
}

// Only what the user changed here goes to storage, so edits made in the popup or viewer survive.
function buildSavePatch(form) {
  const changed = changedKeys(form);
  const patch = {};
  for (const key of changed) {
    if (SIMPLE_KEYS.includes(key)) patch[key] = form[key];
  }
  if (changed.some((k) => PROVIDER_KEYS.includes(k))) {
    for (const key of PROVIDER_KEYS) patch[key] = form[key];
  }
  return patch;
}

function readFormValues({ clampUi = false } = {}) {
  const batchEl = document.getElementById('batch-size');
  const rawBatchStr = String(batchEl?.value ?? '').trim();
  const parsedBatch = rawBatchStr === '' ? 20 : Number(rawBatchStr);
  const batchSize = Number.isFinite(parsedBatch) ? Math.min(40, Math.max(1, Math.round(parsedBatch))) : 20;
  if (clampUi && batchEl) batchEl.value = String(batchSize);

  const maxCharsEl = document.getElementById('max-batch-chars');
  const rawCharsStr = String(maxCharsEl?.value ?? '').trim();
  const parsedChars = rawCharsStr === '' ? 5500 : Number(rawCharsStr);
  const maxBatchChars = Number.isFinite(parsedChars) ? Math.min(20000, Math.max(800, Math.round(parsedChars))) : 5500;
  if (clampUi && maxCharsEl) maxCharsEl.value = String(maxBatchChars);

  const tempEl = document.getElementById('temperature-input');
  const rawTemp = String(tempEl?.value ?? '').trim();
  const parsedTemp = rawTemp === '' ? NaN : Number(rawTemp);
  const temperature = Number.isFinite(parsedTemp) ? Math.min(1, Math.max(0, parsedTemp)) : 0.2;
  if (clampUi && tempEl) tempEl.value = String(temperature);

  const providerId = document.getElementById('provider-select').value;
  const protocol = document.getElementById('protocol-select').value;
  const baseUrl = document.getElementById('baseurl-input').value.trim();
  const apiKey = normalizeApiKeyValue(document.getElementById('apikey-input').value);
  const model = document.getElementById('model-input').value.trim();
  const thinkingEffort = document.getElementById('thinking-effort').value;
  const rawFallbackId = selectedFallbackProviderId || document.getElementById('fallback-provider-select')?.value || '';
  const fallbackProviderId = rawFallbackId && rawFallbackId !== providerId ? rawFallbackId : '';
  const providerProfiles = buildDraftProviderProfiles(providerId, {
    protocol,
    baseUrl,
    apiKey,
    model,
    thinkingEffort
  });

  return {
    targetLang: document.getElementById('lang-select').value,
    customTargetLang: document.getElementById('custom-lang-input').value.trim(),
    displayMode: getDisplayModeValue(),
    translateCodeComments: document.getElementById('translate-code-comments').checked,
    showOutputTranslateBtn: document.getElementById('show-output-btn').checked,
    checkForUpdates: document.getElementById('check-for-updates').checked,
    typographyMatch: document.getElementById('typography-match').value,
    thinkingEffort,
    lazyViewport: document.getElementById('lazy-viewport').checked,
    streamTranslation: document.getElementById('stream-translation').checked,
    autoTranslate: document.getElementById('global-auto-translate').checked,
    autoTranslateHosts: [...whitelistHosts],
    providerId,
    protocol,
    baseUrl,
    apiKey,
    model,
    providerProfiles,
    fallbackProviderId,
    batchSize,
    ...(maxCharsEl ? { maxBatchChars } : {}),
    temperature,
    customGlossary: document.getElementById('glossary-input').value
  };
}

function getPersistedViewState(form) {
  const activeId = persistedActiveProviderId || form.providerId;
  if (activeId === form.providerId) {
    return {
      providerId: activeId,
      protocol: form.protocol,
      baseUrl: form.baseUrl,
      apiKey: form.apiKey,
      model: form.model,
      providerProfiles: form.providerProfiles,
      fallbackProviderId: selectedFallbackProviderId !== activeId ? selectedFallbackProviderId : ''
    };
  }
  const activeProf = form.providerProfiles?.[activeId] || {};
  return {
    providerId: activeId,
    protocol: activeProf.protocol || PROVIDER_PRESETS?.[activeId]?.protocol || 'openai',
    baseUrl: activeProf.baseUrl || PROVIDER_PRESETS?.[activeId]?.baseUrl || '',
    apiKey: activeProf.apiKey || '',
    model: activeProf.model || PROVIDER_PRESETS?.[activeId]?.defaultModel || '',
    providerProfiles: form.providerProfiles,
    fallbackProviderId: selectedFallbackProviderId !== activeId ? selectedFallbackProviderId : ''
  };
}

function validateProviderForm(form, { requireCredentials = false, requireModel = false } = {}) {
  if (!form.baseUrl) {
    return '請到「連線細節與備援」填寫有效的 API 網址';
  }
  try {
    const parsed = new URL(form.baseUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return 'API 網址必須以 http:// 或 https:// 開頭';
    }
  } catch (_) {
    return '請到「連線細節與備援」填寫有效的 API 網址';
  }
  if (/YOUR-RESOURCE/i.test(form.baseUrl)) {
    return '請把 API 網址裡的 YOUR-RESOURCE 換成你的 Azure 資源名稱';
  }
  if (typeof validateApiKey === 'function') {
    const keyCheck = validateApiKey(form.apiKey);
    if (!keyCheck.ok) {
      return keyCheck.error;
    }
  }
  if (requireCredentials && !form.apiKey && !allowsEmptyApiKey(form.providerId, form.baseUrl)) {
    return '請先填寫 API Key';
  }
  if (requireModel && !form.model) {
    return '請先選擇或輸入模型名稱';
  }
  return '';
}

// Set once the page is ready: hides a QR code that no longer matches the form.
let invalidateMobileSync = () => {};

function renderSavedProviders() {
  const container = document.getElementById('saved-providers-list');
  if (!container) return;
  container.textContent = '';

  const form = readFormValues();
  const list = listSavedProviders(getPersistedViewState(form));

  if (!list.length) {
    const empty = document.createElement('span');
    empty.className = 'host-empty';
    empty.textContent = '還沒有設定。請在下方選擇服務商、填寫 API Key，然後儲存。';
    container.appendChild(empty);
    return;
  }

  for (const item of list) {
    const isPersistedActive = item.providerId === persistedActiveProviderId;
    const chip = document.createElement('span');
    chip.className = 'provider-chip' + (isPersistedActive ? ' active' : '');
    chip.dataset.providerId = item.providerId;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'provider-chip-btn';
    btn.title = isPersistedActive ? `${item.label}（目前使用中）` : `切換為 ${item.label}`;

    const nameEl = document.createElement('span');
    nameEl.textContent = item.label;
    btn.appendChild(nameEl);

    if (item.model) {
      const meta = document.createElement('span');
      meta.className = 'provider-chip-meta';
      meta.textContent = item.model;
      btn.appendChild(meta);
    }

    if (isPersistedActive) {
      const badge = document.createElement('span');
      badge.className = 'provider-chip-badge';
      badge.textContent = '使用中';
      btn.appendChild(badge);
    } else if (item.isFallback) {
      const badge = document.createElement('span');
      badge.className = 'provider-chip-badge fallback';
      badge.textContent = '備援';
      btn.appendChild(badge);
    }

    btn.addEventListener('click', async () => {
      if (item.providerId === persistedActiveProviderId) {
        if (currentProviderId !== item.providerId) {
          const providerSelect = document.getElementById('provider-select');
          if (providerSelect) providerSelect.value = item.providerId;
          applyPreset(item.providerId);
        }
        return;
      }
      // Edits to the provider being left are saved along with the switch, so they must be valid.
      const form = readFormValues();
      const leavingEdited = form.providerId === persistedActiveProviderId &&
        changedKeys(form).some((k) => PROVIDER_KEYS.includes(k));
      const formError = leavingEdited ? validateProviderForm(form) : '';
      if (formError) {
        showSaveStatus(`${formError}，或先捨棄變更`, true, 6000);
        return;
      }
      const seq = ++chipSwitchSeq;
      stashCurrentProviderToDraft();
      try {
        const fresh = await getSettings();
        if (seq !== chipSwitchSeq) return;
        if (leavingEdited) {
          for (const key of ['protocol', 'baseUrl', 'apiKey', 'model', 'thinkingEffort']) fresh[key] = form[key];
        }
        const mergedProfiles = normalizeProviderProfiles({
          ...(fresh.providerProfiles || {}),
          ...draftProfiles
        }, fresh);
        const switched = typeof switchActiveProviderSettings === 'function'
          ? switchActiveProviderSettings({ ...fresh, providerProfiles: mergedProfiles }, item.providerId)
          : fresh;
        await ensureHostPermissions([switched.baseUrl]);
        const saved = await saveSettings({
          providerId: switched.providerId,
          protocol: switched.protocol,
          baseUrl: switched.baseUrl,
          apiKey: switched.apiKey,
          model: switched.model,
          thinkingEffort: switched.thinkingEffort,
          providerProfiles: switched.providerProfiles,
          fallbackProviderId: switched.fallbackProviderId
        });
        if (seq !== chipSwitchSeq) return;
        persistedActiveProviderId = saved.providerId || item.providerId;
        selectedFallbackProviderId = saved.fallbackProviderId || '';
        draftProfiles = normalizeProviderProfiles(saved.providerProfiles, saved);
        currentProviderId = persistedActiveProviderId;
        isProviderFormDirty = false;
        const providerSelect = document.getElementById('provider-select');
        if (providerSelect) providerSelect.value = currentProviderId;
        applyPreset(currentProviderId);
        renderFallbackSelect(selectedFallbackProviderId);
        renderSavedProviders();
        rebaseProvider();
        invalidateMobileSync();
        showSaveStatus(`已改用 ${item.label}`);
      } catch (err) {
        showSaveStatus(`切換失敗：${err?.message || '儲存失敗'}`, true, 4000);
      }
    });

    chip.appendChild(btn);

    if (!isPersistedActive) {
      const removeBtn = document.createElement('button');
      removeBtn.type = 'button';
      removeBtn.className = 'provider-chip-remove';
      removeBtn.textContent = '移除';
      removeBtn.title = `移除 ${item.label}`;
      requireSecondPress(removeBtn, '確定移除', async () => {
        try {
          const fresh = await getSettings();
          const updated = typeof removeProviderProfile === 'function'
            ? removeProviderProfile(fresh, item.providerId)
            : fresh;
          const saved = await saveSettings({
            providerProfiles: updated.providerProfiles,
            fallbackProviderId: updated.fallbackProviderId
          });
          delete draftProfiles[item.providerId];
          draftProfiles = normalizeProviderProfiles({ ...saved.providerProfiles, ...draftProfiles });
          if (selectedFallbackProviderId === item.providerId) {
            selectedFallbackProviderId = '';
          }
          if (currentProviderId === item.providerId) {
            const preset = PROVIDER_PRESETS[currentProviderId];
            if (preset) {
              document.getElementById('protocol-select').value = preset.protocol;
              document.getElementById('baseurl-input').value = preset.baseUrl;
              document.getElementById('model-input').value = preset.defaultModel || '';
              document.getElementById('apikey-input').value = '';
            }
          }
          renderFallbackSelect(selectedFallbackProviderId);
          renderSavedProviders();
        } catch (err) {
          showSaveStatus(`移除失敗：${err?.message || '儲存失敗'}`, true, 4000);
        }
      });
      chip.appendChild(removeBtn);
    }

    container.appendChild(chip);
  }
}

function renderFallbackSelect(preferredValue) {
  const select = document.getElementById('fallback-provider-select');
  if (!select) return;
  if (preferredValue !== undefined) {
    selectedFallbackProviderId = String(preferredValue || '');
  }
  const form = readFormValues();
  const activeId = persistedActiveProviderId || form.providerId;
  const targetVal = selectedFallbackProviderId;
  select.textContent = '';

  const disabledOpt = document.createElement('option');
  disabledOpt.value = '';
  disabledOpt.textContent = '不使用備援';
  select.appendChild(disabledOpt);

  const candidates = listSavedProviders({
    ...getPersistedViewState(form),
    fallbackProviderId: targetVal
  }).filter((p) => p.providerId !== activeId && p.isReady);

  for (const cand of candidates) {
    const opt = document.createElement('option');
    opt.value = cand.providerId;
    opt.textContent = `${cand.label}${cand.model ? ` (${cand.model})` : ''}`;
    select.appendChild(opt);
  }

  const hasMatch = candidates.some((c) => c.providerId === targetVal);
  select.value = hasMatch ? targetVal : '';
}

function updateEndpointPreview() {
  const previewEl = document.getElementById('endpoint-preview');
  if (!previewEl) return;
  const form = readFormValues();
  const resolved = (form.streamTranslation && typeof resolveStreamEndpoint === 'function')
    ? resolveStreamEndpoint(form)
    : resolveEndpoint(form);
  previewEl.textContent = resolved || '（未填寫）';
}

function updateCustomLangVisibility() {
  const isCustom = document.getElementById('lang-select')?.value === 'custom';
  const wrap = document.getElementById('custom-lang-wrap');
  if (!wrap) return;
  wrap.hidden = !isCustom;
  wrap.classList.toggle('hidden', !isCustom);
}

function updateModelSuggestions(preset) {
  const datalist = document.getElementById('model-suggestions');
  if (!datalist) return;
  datalist.textContent = '';
  const models = Array.isArray(preset?.suggestedModels) && preset.suggestedModels.length
    ? preset.suggestedModels
    : (preset?.defaultModel ? [preset.defaultModel] : []);
  for (const m of models) {
    const opt = document.createElement('option');
    opt.value = m;
    datalist.appendChild(opt);
  }
}

function applyPreset(presetId) {
  const preset = PROVIDER_PRESETS[presetId];
  if (!preset) return;
  if (currentProviderId && currentProviderId !== presetId) {
    stashCurrentProviderToDraft();
  }
  currentProviderId = presetId;
  const savedProfile = draftProfiles[presetId];
  document.getElementById('protocol-select').value = savedProfile?.protocol || preset.protocol;
  document.getElementById('baseurl-input').value = savedProfile?.baseUrl || preset.baseUrl;
  const modelInput = document.getElementById('model-input');
  modelInput.value = savedProfile?.model || preset.defaultModel || '';
  modelInput.placeholder = preset.defaultModel
    ? `例如 ${preset.defaultModel}`
    : '請按「取得模型清單」選擇，或直接輸入模型名稱';
  document.getElementById('apikey-input').value = savedProfile?.apiKey || '';
  document.getElementById('apikey-input').placeholder = preset.placeholderKey;
  if (savedProfile?.thinkingEffort) {
    const teEl = document.getElementById('thinking-effort');
    if (teEl) teEl.value = savedProfile.thinkingEffort;
  }
  const testBox = document.getElementById('test-result');
  if (testBox) {
    testBox.hidden = true;
    testBox.textContent = '';
    testBox.className = 'test-box';
  }
  const modelListStatus = document.getElementById('model-list-status');
  if (modelListStatus) {
    modelListStatus.hidden = true;
    modelListStatus.textContent = '';
  }
  document.getElementById('provider-hint').textContent = preset.hint;
  updateModelSuggestions(preset);
  updateEndpointPreview();
  renderFallbackSelect(selectedFallbackProviderId);
  renderSavedProviders();
}

function toHostPermissionPattern(rawUrl) {
  try {
    const u = new URL(String(rawUrl || '').trim());
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
    const host = u.hostname.includes(':') && !u.hostname.startsWith('[')
      ? `[${u.hostname}]`
      : u.hostname;
    return host ? `${u.protocol}//${host}/*` : '';
  } catch (_) {
    return '';
  }
}

async function ensureHostPermissions(urls) {
  const patterns = Array.from(
    new Set((Array.isArray(urls) ? urls : [urls]).map(toHostPermissionPattern).filter(Boolean))
  );
  if (!patterns.length) return true;
  try {
    const missing = [];
    for (const pat of patterns) {
      const already = await chrome.permissions.contains({ origins: [pat] });
      if (!already) missing.push(pat);
    }
    if (!missing.length) return true;
    return await chrome.permissions.request({ origins: missing });
  } catch (err) {
    console.warn('Permission request skipped/denied:', err?.message || err);
    return false;
  }
}

async function ensureHostPermissionIfNeeded(baseUrl) {
  return ensureHostPermissions([baseUrl]);
}

function formatCacheSize(bytes) {
  const n = Number(bytes) || 0;
  if (n >= 1024 * 1024) {
    return `${(n / (1024 * 1024)).toFixed(2)} MB`;
  }
  return `${(n / 1024).toFixed(1)} KB`;
}

function encodeBase64UrlUtf8(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function buildMobileSyncUrl(form) {
  const preset = PROVIDER_PRESETS[form.providerId] || null;
  const payload = {
    p: form.providerId || 'gemini',
    r: form.protocol || 'openai',
    k: form.apiKey || '',
    m: form.model || '',
    l: form.targetLang || 'zh-TW',
    e: form.thinkingEffort || 'fastest',
    t: form.typographyMatch || 'native'
  };
  if (form.baseUrl && (!preset || form.baseUrl !== preset.baseUrl)) {
    payload.u = form.baseUrl;
  }
  if (form.targetLang === 'custom' && form.customTargetLang) {
    payload.c = form.customTargetLang;
  }
  const encoded = encodeBase64UrlUtf8(JSON.stringify(payload));
  return `https://chih-kai-wang.github.io/native-read/#nr_sync=${encoded}`;
}

async function refreshCacheStats() {
  const statsEl = document.getElementById('cache-stats');
  if (!statsEl) return;
  try {
    let res = null;
    if (globalThis.KCTCacheDB && typeof globalThis.KCTCacheDB.stats === 'function') {
      const localStats = await globalThis.KCTCacheDB.stats();
      if (localStats && Number.isFinite(localStats.entries)) {
        res = { ok: true, entries: localStats.entries, bytes: localStats.bytes || 0 };
      }
    }
    if (!res) {
      res = await chrome.runtime.sendMessage({ type: 'GET_CACHE_STATS' });
    }
    if (res?.ok) {
      const sizeStr = formatCacheSize(res.bytes);
      statsEl.textContent = `已快取 ${res.entries} 筆譯文（約 ${sizeStr}）`;
    } else {
      statsEl.textContent = '無法讀取快取狀態';
    }
  } catch (_) {
    statsEl.textContent = '無法讀取快取狀態';
  }
}

document.addEventListener('DOMContentLoaded', async () => {
  const langSelect = document.getElementById('lang-select');
  for (const lang of Object.values(TARGET_LANGUAGES)) {
    const opt = document.createElement('option');
    opt.value = lang.id;
    opt.textContent = lang.label;
    langSelect.appendChild(opt);
  }

  const providerSelect = document.getElementById('provider-select');
  const providerGroups = new Map();
  for (const preset of Object.values(PROVIDER_PRESETS)) {
    const groupLabel = preset.group || '其他';
    if (!providerGroups.has(groupLabel)) {
      const og = document.createElement('optgroup');
      og.label = groupLabel;
      providerGroups.set(groupLabel, og);
      providerSelect.appendChild(og);
    }
    const opt = document.createElement('option');
    opt.value = preset.id;
    opt.textContent = preset.label;
    providerGroups.get(groupLabel).appendChild(opt);
  }

  const applySimpleSettings = (loaded, keys = SIMPLE_KEYS) => {
    for (const key of keys) SIMPLE_CONTROLS[key].write(loaded[key]);
    updateCustomLangVisibility();
    renderSpecimen();
  };

  const applyHosts = (loaded) => {
    whitelistHosts = Array.isArray(loaded.autoTranslateHosts)
      ? [...new Set(loaded.autoTranslateHosts.map((h) => normalizeHostInput(h)).filter(Boolean))]
      : [];
    renderWhitelist();
  };

  const applyProviderSettings = (loaded) => {
    persistedActiveProviderId = loaded.providerId || 'gemini';
    currentProviderId = persistedActiveProviderId;
    selectedFallbackProviderId = loaded.fallbackProviderId || '';
    draftProfiles = normalizeProviderProfiles(loaded.providerProfiles, loaded);
    isProviderFormDirty = false;
    const preset = PROVIDER_PRESETS[currentProviderId];
    providerSelect.value = currentProviderId;
    document.getElementById('protocol-select').value = loaded.protocol || preset?.protocol || 'openai';
    document.getElementById('baseurl-input').value = loaded.baseUrl || preset?.baseUrl || '';
    document.getElementById('apikey-input').value = loaded.apiKey || '';
    document.getElementById('model-input').value = loaded.model || '';
    document.getElementById('thinking-effort').value = loaded.thinkingEffort || 'fastest';
    if (preset) {
      document.getElementById('provider-hint').textContent = preset.hint;
      document.getElementById('apikey-input').placeholder = preset.placeholderKey;
      updateModelSuggestions(preset);
    }
    renderFallbackSelect(selectedFallbackProviderId);
    renderSavedProviders();
    updateEndpointPreview();
  };

  const applyLoadedSettingsToForm = (loaded) => {
    applySimpleSettings(loaded);
    applyHosts(loaded);
    applyProviderSettings(loaded);
    markClean();
  };

  const settings = await getSettings();
  applyLoadedSettingsToForm(settings);
  renderSpecimen();
  initSectionNav();
  document.getElementById('custom-lang-input').addEventListener('input', renderSpecimen);
  for (const el of [langSelect, document.getElementById('typography-match'), document.getElementById('mode-options')]) {
    el?.addEventListener('change', renderSpecimen);
  }

  const btnGenSync = document.getElementById('btn-generate-mobile-sync');
  const btnCopySync = document.getElementById('btn-copy-mobile-sync');
  const syncStatus = document.getElementById('mobile-sync-status');
  const syncBox = document.getElementById('mobile-sync-box');
  const syncUrlInput = document.getElementById('mobile-sync-url');
  const syncQrCanvas = document.getElementById('mobile-sync-qr');

  invalidateMobileSync = () => {
    lastSyncUrl = '';
    if (syncUrlInput) syncUrlInput.value = '';
    if (btnCopySync) btnCopySync.disabled = true;
    if (syncBox) {
      syncBox.hidden = true;
      syncBox.classList.add('hidden');
    }
    if (syncStatus) {
      syncStatus.textContent = '';
      syncStatus.className = 'inline-status';
    }
  };

  langSelect.addEventListener('change', () => {
    updateCustomLangVisibility();
    invalidateMobileSync();
  });
  document.getElementById('custom-lang-input')?.addEventListener('input', invalidateMobileSync);
  document.getElementById('typography-match')?.addEventListener('change', invalidateMobileSync);
  document.getElementById('thinking-effort')?.addEventListener('change', invalidateMobileSync);

  const syncProviderDraftUI = () => {
    isProviderFormDirty = true;
    stashCurrentProviderToDraft();
    updateEndpointPreview();
    renderFallbackSelect(selectedFallbackProviderId);
    renderSavedProviders();
    invalidateMobileSync();
  };

  providerSelect.addEventListener('change', (e) => {
    isProviderFormDirty = true;
    applyPreset(e.target.value);
    invalidateMobileSync();
  });

  document.getElementById('protocol-select')?.addEventListener('change', syncProviderDraftUI);
  document.getElementById('baseurl-input')?.addEventListener('input', syncProviderDraftUI);
  document.getElementById('model-input')?.addEventListener('input', syncProviderDraftUI);
  document.getElementById('apikey-input')?.addEventListener('input', () => {
    isProviderFormDirty = true;
    stashCurrentProviderToDraft();
    renderFallbackSelect(selectedFallbackProviderId);
    renderSavedProviders();
    invalidateMobileSync();
  });
  document.getElementById('fallback-provider-select')?.addEventListener('change', (e) => {
    selectedFallbackProviderId = String(e.target.value || '');
    renderSavedProviders();
  });
  document.getElementById('thinking-effort')?.addEventListener('change', () => {
    stashCurrentProviderToDraft();
  });

  // Another window (popup, viewer, page) saved something: take its values for every setting
  // that has no unsaved edit here, and keep the edits.
  const settingsKey = SETTINGS_KEY || 'kct_settings_v1';
  const mergeFromStorage = (next, { imported = false } = {}) => {
    // An import the user just accepted wins for what it carries; other edits stay.
    const dirty = changedKeys().filter((k) => !(imported && SYNC_KEYS.includes(k)));
    const providerDirty = dirty.some((k) => PROVIDER_KEYS.includes(k));

    applyHosts(next);
    applySimpleSettings(next, SIMPLE_KEYS.filter((k) => !dirty.includes(k)));
    const nextBaseline = { ...baseline };
    const shown = readFormValues();
    for (const key of SIMPLE_KEYS) nextBaseline[key] = dirty.includes(key) ? next[key] : shown[key];

    if (providerDirty) {
      persistedActiveProviderId = next.providerId || 'gemini';
      const edited = draftProfiles[currentProviderId];
      draftProfiles = normalizeProviderProfiles({ ...(next.providerProfiles || {}), ...draftProfiles }, next);
      if (edited) draftProfiles[currentProviderId] = edited;
      renderFallbackSelect(selectedFallbackProviderId);
      renderSavedProviders();
    } else {
      applyProviderSettings(next);
      const clean = readFormValues();
      for (const key of PROVIDER_KEYS) nextBaseline[key] = clean[key];
    }
    baseline = nextBaseline;
    refreshSaveBar();
  };
  chrome.storage.onChanged.addListener((changes, areaName) => {
    const { oldValue, newValue } = (areaName === 'local' && changes[settingsKey]) || {};
    if (!newValue || typeof newValue !== 'object') return;
    if (SYNC_KEYS.some((k) => JSON.stringify(oldValue?.[k]) !== JSON.stringify(newValue[k]))) invalidateMobileSync();
    mergeFromStorage(newValue);
  });
  document.getElementById('stream-translation')?.addEventListener('change', updateEndpointPreview);

  document.getElementById('btn-toggle-key')?.addEventListener('click', (e) => {
    const input = document.getElementById('apikey-input');
    if (!input) return;
    const isPwd = input.type === 'password';
    input.type = isPwd ? 'text' : 'password';
    e.target.textContent = isPwd ? '隱藏' : '顯示';
    e.target.setAttribute('aria-pressed', String(isPwd));
  });

  document.getElementById('btn-add-host')?.addEventListener('click', handleAddHost);
  document.getElementById('whitelist-host-input')?.addEventListener('keydown', async (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      await handleAddHost();
    }
  });

  document.getElementById('btn-reset-glossary')?.addEventListener('click', () => {
    const el = document.getElementById('glossary-input');
    if (el) el.value = DEFAULT_GLOSSARY;
  });

  function validateLanguage(form) {
    return form.targetLang === 'custom' && !form.customTargetLang ? '請輸入自訂語言名稱' : '';
  }

  async function handleSave(statusElId) {
    const form = readFormValues({ clampUi: true });
    const statusEl = document.getElementById(statusElId);
    if (!statusEl) return;

    const validationErr = validateLanguage(form) || validateProviderForm(form);
    if (validationErr) {
      showSaveStatus(validationErr, true, 6000);
      return;
    }
    const patch = buildSavePatch(form);

    if (saveStatusTimer) {
      clearTimeout(saveStatusTimer);
      saveStatusTimer = null;
    }
    statusEl.className = 'inline-status';
    statusEl.textContent = '儲存中...';

    try {
      const fbProfile = form.fallbackProviderId ? form.providerProfiles?.[form.fallbackProviderId] : null;
      await ensureHostPermissions([form.baseUrl, fbProfile?.baseUrl]);
      const saved = await saveSettings(patch);
      persistedActiveProviderId = saved.providerId || form.providerId;
      currentProviderId = persistedActiveProviderId;
      selectedFallbackProviderId = saved.fallbackProviderId || '';
      draftProfiles = normalizeProviderProfiles(saved.providerProfiles, saved);
      isProviderFormDirty = false;
      renderFallbackSelect(selectedFallbackProviderId);
      renderSavedProviders();
      markClean();
      showSaveStatus(saved.model ? '已儲存' : '已儲存，但還沒有填寫模型名稱', false, 3500);
    } catch (err) {
      showSaveStatus(`儲存失敗：${err?.message || '寫入設定時發生錯誤'}`, true, 4500);
    }
  }

  byId('btn-save').addEventListener('click', () => handleSave('save-status'));
  byId('btn-discard').addEventListener('click', async () => {
    applyLoadedSettingsToForm(await getSettings());
    invalidateMobileSync();
    showSaveStatus('已還原成上次儲存的設定');
  });

  // Delegated so every current and future control is covered.
  const sheet = document.querySelector('.sheet');
  for (const type of ['input', 'change', 'click']) {
    sheet.addEventListener(type, () => queueMicrotask(refreshSaveBar));
  }
  window.addEventListener('beforeunload', (e) => {
    if (changedKeys().length) e.preventDefault();
  });

  document.getElementById('btn-list-models')?.addEventListener('click', async () => {
    const btn = document.getElementById('btn-list-models');
    const statusEl = document.getElementById('model-list-status');
    const datalist = document.getElementById('model-suggestions');
    const modelInput = document.getElementById('model-input');
    if (!btn || !statusEl || !datalist) return;

    const form = readFormValues();
    const validationErr = validateProviderForm(form);
    if (validationErr) {
      statusEl.hidden = false;
      statusEl.textContent = validationErr;
      return;
    }

    const seq = ++listModelsSeq;
    btn.disabled = true;
    statusEl.hidden = false;
    statusEl.textContent = '正在取得模型清單...';

    try {
      await ensureHostPermissions([form.baseUrl]);
      const res = await chrome.runtime.sendMessage({
        type: 'LIST_MODELS',
        settings: form
      });
      if (seq !== listModelsSeq) return;

      if (res?.ok && Array.isArray(res.models)) {
        datalist.replaceChildren();
        for (const id of res.models) {
          const opt = document.createElement('option');
          opt.value = id;
          datalist.appendChild(opt);
        }

        let msg = `已取得 ${res.models.length} 個可用模型，點模型欄位即可選擇`;
        const currentModel = String(modelInput?.value || '').trim();
        if (currentModel && !res.models.includes(currentModel)) {
          msg += ` · 目前填寫的「${currentModel}」不在清單中，可能已停用`;
        }
        statusEl.textContent = msg;
      } else {
        statusEl.textContent = res?.error || '取得模型清單失敗';
      }
    } catch (err) {
      if (seq === listModelsSeq) {
        statusEl.textContent = `取得模型清單失敗：${err?.message || '無法連線至背景服務'}`;
      }
    } finally {
      if (seq === listModelsSeq) {
        btn.disabled = false;
      }
    }
  });

  document.getElementById('btn-test')?.addEventListener('click', async () => {
    const btnTest = document.getElementById('btn-test');
    const form = readFormValues();
    const box = document.getElementById('test-result');
    if (!box) return;

    const validationErr = validateProviderForm(form, { requireCredentials: true, requireModel: true });
    if (validationErr) {
      box.hidden = false;
      box.className = 'test-box err';
      box.textContent = `連線失敗：${validationErr}`;
      return;
    }

    const seq = ++testConnSeq;
    if (btnTest) btnTest.disabled = true;
    box.hidden = false;
    box.className = 'test-box';
    box.textContent = '正在測試連線...';

    try {
      await ensureHostPermissions([form.baseUrl]);
      const res = await chrome.runtime.sendMessage({
        type: 'TEST_CONNECTION',
        settings: form
      });
      if (seq !== testConnSeq) return;

      if (res?.ok) {
        box.className = 'test-box ok';
        box.textContent = `連線成功，花了 ${res.latencyMs} 毫秒。試譯：${res.reply}`;
      } else {
        box.className = 'test-box err';
        box.textContent = `連線失敗：${res?.error || '未知錯誤'}`;
      }
    } catch (err) {
      if (seq === testConnSeq) {
        box.className = 'test-box err';
        box.textContent = `連線失敗：${err?.message || '無法連線至背景服務'}`;
      }
    } finally {
      if (seq === testConnSeq && btnTest) {
        btnTest.disabled = false;
      }
    }
  });

  requireSecondPress(document.getElementById('btn-clear-cache'), '確定清空？', async () => {
    let failed = false;
    try {
      const res = await chrome.runtime.sendMessage({ type: 'CLEAR_CACHE' });
      failed = res?.ok === false;
    } catch (_) {
      failed = true;
    }
    await refreshCacheStats();
    const statsEl = document.getElementById('cache-stats');
    if (failed && statsEl) statsEl.textContent = '清空失敗，請重新整理後再試';
  });

  if (btnGenSync) {
    btnGenSync.addEventListener('click', async () => {
      const form = readFormValues({ clampUi: true });
      if (checkLocalEndpoint(form.baseUrl)) {
        invalidateMobileSync();
        if (syncStatus) {
          syncStatus.className = 'inline-status err';
          syncStatus.textContent = '目前使用的是這台電腦上的模型，手機連不到。請先改用雲端服務商。';
        }
        return;
      }
      const validationErr = validateLanguage(form) || validateProviderForm(form, { requireCredentials: true, requireModel: true });
      if (validationErr) {
        invalidateMobileSync();
        if (syncStatus) {
          syncStatus.className = 'inline-status err';
          syncStatus.textContent = validationErr;
        }
        return;
      }

      try {
        const url = buildMobileSyncUrl(form);
        lastSyncUrl = url;
        if (syncUrlInput) syncUrlInput.value = url;
        // A very long key does not fit in a scannable code; the link still works.
        let qrFits = true;
        try {
          globalThis.NativeReadQR.renderQrToCanvas(syncQrCanvas, url);
        } catch (qrErr) {
          if (qrErr?.message !== 'QR_TOO_LONG') throw qrErr;
          qrFits = false;
        }
        syncQrCanvas.hidden = !qrFits;

        if (syncBox) {
          syncBox.hidden = false;
          syncBox.classList.remove('hidden');
        }
        if (btnCopySync) btnCopySync.disabled = false;
        if (syncStatus) {
          syncStatus.className = 'inline-status ok';
          syncStatus.textContent = qrFits ? '請用手機相機掃描' : '設定太長，放不進 QR Code，請改用下方的連結';
        }
      } catch (err) {
        lastSyncUrl = '';
        if (syncUrlInput) syncUrlInput.value = '';
        if (btnCopySync) btnCopySync.disabled = true;
        if (syncBox) {
          syncBox.hidden = true;
          syncBox.classList.add('hidden');
        }
        if (syncStatus) {
          syncStatus.className = 'inline-status err';
          syncStatus.textContent = err?.message || '產生 QR Code 失敗';
        }
      }
    });
  }

  if (btnCopySync) {
    btnCopySync.addEventListener('click', async () => {
      const url = lastSyncUrl || syncUrlInput?.value || '';
      if (!url) return;
      try {
        await navigator.clipboard.writeText(url);
        if (syncStatus) {
          syncStatus.className = 'inline-status ok';
          syncStatus.textContent = '已複製連結';
          setTimeout(() => {
            if (syncStatus.textContent === '已複製連結') {
              syncStatus.textContent = '';
            }
          }, 2500);
        }
      } catch (_) {
        syncUrlInput?.select();
      }
    });
  }

  const importSyncInput = document.getElementById('import-sync-input');
  const btnImportSync = document.getElementById('btn-import-mobile-sync');
  const importSyncStatus = document.getElementById('import-sync-status');
  if (btnImportSync && importSyncInput) {
    btnImportSync.addEventListener('click', async () => {
      const raw = String(importSyncInput.value || '').trim();
      if (!raw) {
        if (importSyncStatus) {
          importSyncStatus.className = 'inline-status err';
          importSyncStatus.textContent = '請先貼上同步連結';
        }
        return;
      }
      btnImportSync.disabled = true;
      if (importSyncStatus) {
        importSyncStatus.className = 'inline-status';
        importSyncStatus.textContent = '正在驗證並匯入設定...';
      }
      try {
        const res = await chrome.runtime.sendMessage({ type: 'IMPORT_SYNC_PAYLOAD', raw });
        if (!res?.ok || !res.settings) {
          if (importSyncStatus) {
            importSyncStatus.className = 'inline-status err';
            importSyncStatus.textContent = res?.error || '同步連結格式無效或金鑰不合法';
          }
          return;
        }
        mergeFromStorage(res.settings, { imported: true });
        invalidateMobileSync();
        importSyncInput.value = '';
        await ensureHostPermissions([res.settings.baseUrl]);
        if (importSyncStatus) {
          importSyncStatus.className = 'inline-status ok';
          importSyncStatus.textContent = '已匯入設定';
        }
      } catch (err) {
        if (importSyncStatus) {
          importSyncStatus.className = 'inline-status err';
          importSyncStatus.textContent = err?.message || '匯入設定失敗';
        }
      } finally {
        btnImportSync.disabled = false;
      }
    });
  }

  // A sync link that would replace working credentials waits here for a decision.
  const pendingBox = byId('pending-sync');
  const renderPendingSync = async () => {
    const res = await chrome.runtime.sendMessage({ type: 'GET_PENDING_SYNC' }).catch(() => null);
    const pending = res?.ok ? res.pending : null;
    const appeared = pending && pendingBox.hidden;
    pendingBox.hidden = !pending;
    if (!pending) return;
    const label = PROVIDER_PRESETS[pending.providerId]?.label || pending.providerId;
    byId('pending-sync-detail').textContent =
      `新設定會改用 ${label}${pending.model ? `（${pending.model}）` : ''}，之後翻譯的內容會傳到 ${pending.host}。如果不是你自己掃描或開啟的連結，請不要套用。`;
    if (appeared) showPendingBox();
  };
  const showPendingBox = () => {
    pendingBox.scrollIntoView({ block: 'start' });
    byId('pending-sync-title').focus({ preventScroll: true });
  };
  // 「查看」 in the popup only brings this tab forward when it is already open.
  chrome.runtime.onMessage.addListener((message) => {
    if (message?.type === 'SHOW_PENDING_SYNC' && !pendingBox.hidden) showPendingBox();
  });
  byId('btn-pending-apply').addEventListener('click', async () => {
    const res = await chrome.runtime.sendMessage({ type: 'CONFIRM_PENDING_SYNC' }).catch(() => null);
    if (res?.ok) mergeFromStorage(await getSettings(), { imported: true });
    showSaveStatus(res?.ok ? '已套用同步設定' : (res?.error || '套用失敗，請重新開啟同步連結'), !res?.ok, 4000);
    await renderPendingSync();
  });
  byId('btn-pending-dismiss').addEventListener('click', async () => {
    await chrome.runtime.sendMessage({ type: 'DISMISS_PENDING_SYNC' }).catch(() => null);
    await renderPendingSync();
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes.nr_pending_sync_v1) void renderPendingSync();
  });
  void renderPendingSync();

  void refreshCacheStats();
});
