import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import * as pwaTuning from '../docs/tuning.js';

const source = fs.readFileSync(new URL('../shared/config.js', import.meta.url), 'utf8');

// A fresh copy per test, because what a model refused is remembered
function loadConfig() {
  const sandbox = { URL, console };
  sandbox.globalThis = sandbox;
  vm.runInNewContext(source, sandbox);
  return sandbox.KCTConfig;
}
const plain = (value) => JSON.parse(JSON.stringify(value));
const items = (count, chars) => Array.from({ length: count }, (_, i) => ({ key: `k${i}`, text: 'x'.repeat(chars) }));
const settings = (baseUrl, model, extra = {}) => ({ protocol: 'openai', baseUrl, model, ...extra });
const body = () => ({ model: 'm', temperature: 0.2, response_format: { type: 'json_object' } });

test('waiting text is spread over the free requests, in batches that stay worthwhile', () => {
  const { planBatchCount } = loadConfig();
  assert.equal(planBatchCount(items(12, 600), { freeSlots: 6 }), 2, '7200 characters over 6 requests');
  assert.equal(planBatchCount(items(12, 100), { freeSlots: 6 }), 6, 'never below about 600 characters');
  assert.equal(planBatchCount(items(100, 600), { freeSlots: 1 }), 2, 'capped so later text gets a turn soon');
  assert.equal(planBatchCount(items(100, 600), { freeSlots: 1, slowed: true }), 9, 'few large requests when rate limited');
  assert.equal(planBatchCount(items(3, 9000), { freeSlots: 1 }), 1, 'one long paragraph still goes');
  assert.equal(planBatchCount([], {}), 0);
});

test('a provider that limits requests per minute gets fewer, larger ones from then on', () => {
  const config = loadConfig();
  const url = 'https://free.test/v1';
  const count = (c, baseUrl) => c.planBatchCount(items(100, 600), { baseUrl, freeSlots: 6 });
  for (let i = 0; i < 9; i++) config.noteRequest(url);
  assert.equal(count(config, url), 2, 'no limit known yet');
  const saved = plain(config.noteRateLimit(url));
  assert.equal(count(config, url), 9);
  assert.equal(count(config, 'https://paid.test/v1'), 2, 'remembered per provider');

  const later = loadConfig();
  later.importRateLimits({ ...saved, 'https://old.test/v1': 1 });
  assert.equal(count(later, url), 2, 'the first screen stays fast');
  for (let i = 0; i < 4; i++) { later.noteRequest(url); later.noteRequest('https://old.test/v1'); }
  assert.equal(count(later, url), 9);
  assert.equal(count(later, 'https://old.test/v1'), 2, 'the memory expires');
});

test('translateInParallel sends every item once and respects a limit that drops midway', async () => {
  const { translateInParallel } = loadConfig();
  let limit = 6;
  let active = 0;
  const peaks = [];
  const seen = [];
  await translateInParallel(items(40, 500), async (batch) => {
    active += 1;
    peaks.push(active);
    seen.push(...batch.map((it) => it.key));
    await new Promise((resolve) => setTimeout(resolve, 2));
    if (seen.length > 12) limit = 1;
    active -= 1;
  }, { getLimit: () => limit, isSlowed: () => limit === 1, maxCount: 20, maxChars: 5000 });
  assert.equal(Math.max(...peaks), 6);
  assert.equal(peaks.at(-1), 1);
  assert.equal(seen.length, 40);
  assert.equal(new Set(seen).size, 40);
});

test('translateInParallel starts nothing new after a failure or a stop', async () => {
  const { translateInParallel } = loadConfig();
  const options = { getLimit: () => 2, maxCount: 1, maxChars: 5000 };
  let calls = 0;
  await assert.rejects(translateInParallel(items(10, 900), async () => {
    calls += 1;
    if (calls === 1) throw new Error('boom');
    await new Promise((resolve) => setTimeout(resolve, 1));
  }, options), /boom/);
  assert.equal(calls, 2);
  calls = 0;
  await translateInParallel(items(10, 900), async () => { calls += 1; return false; }, options);
  assert.equal(calls, 2);
});

test('thinking is switched off the way each provider and model accepts', () => {
  const { getFastRequestOptions } = loadConfig();
  const first = (baseUrl, model, extra) => plain(getFastRequestOptions(settings(baseUrl, model, extra))[0] ?? null);
  const none = { reasoning_effort: 'none' };
  const low = { reasoning_effort: 'low' };
  const off = { thinking: { type: 'disabled' } };
  const cases = [
    ['https://api.openai.com/v1', 'gpt-5-mini', { reasoning_effort: 'minimal' }],
    ['https://api.openai.com/v1', 'gpt-5.5', none],
    ['https://api.openai.com/v1', 'gpt-4o-mini', null],
    ['https://api.openai.com/v1', 'o4-mini', low],
    ['https://api.deepseek.com', 'deepseek-chat', off],
    ['https://api.deepseek.com', 'deepseek-reasoner', null],
    ['https://api.z.ai/api/paas/v4', 'glm-4.6', off],
    ['https://open.bigmodel.cn/api/paas/v4', 'glm-5.4', low],
    ['https://dashscope-intl.aliyuncs.com/compatible-mode/v1', 'qwen3.5-plus', { enable_thinking: false }],
    ['https://openrouter.ai/api/v1', 'any/model', { reasoning: { effort: 'none' } }],
    ['https://api.groq.com/openai/v1', 'openai/gpt-oss-120b', low],
    ['http://localhost:11434/v1', 'qwen3:8b', none],
    ['https://notopenai.com.example.net/v1', 'gpt-5', null],
    ['', 'gpt-5', null]
  ];
  for (const [url, model, want] of cases) assert.deepEqual(first(url, model), want, `${url} ${model}`);
  assert.equal(first('https://api.openai.com/v1', 'gpt-5.5', { thinkingEffort: 'deep' }), null);
  assert.deepEqual(first('https://api.anthropic.com', 'claude-haiku-5-5', { protocol: 'anthropic' }), off);
  assert.equal(first('https://api.anthropic.com', 'claude-opus-5-6', { protocol: 'anthropic' }), null);
});

test('a refused option is replaced or dropped once and remembered', () => {
  const { tuneRequestBody, relaxRequestBody } = loadConfig();
  const s = settings('https://api.openai.com/v1', 'gpt-6');
  const first = tuneRequestBody(s, body());
  assert.equal(first.reasoning_effort, 'none');
  assert.equal('temperature' in first, false);
  const parallel = plain(first);

  assert.equal(relaxRequestBody(s, "Unsupported value: 'reasoning_effort' does not support 'none'", first), true);
  assert.equal(first.reasoning_effort, 'low');
  assert.equal(relaxRequestBody(s, "Unsupported value: 'reasoning_effort' does not support 'none'", parallel), true);
  assert.equal(parallel.reasoning_effort, 'low', 'two requests refused at once must not skip a candidate');
  assert.equal(relaxRequestBody(s, 'Unknown parameter: reasoning_effort', first), true);
  assert.equal('reasoning_effort' in first, false);
  assert.equal(relaxRequestBody(s, 'Unknown parameter: reasoning_effort', first), false, 'nothing left to change');
  assert.equal('reasoning_effort' in tuneRequestBody(s, body()), false, 'the next request already knows');

  const relay = settings('https://relay.test/v1', 'some-model');
  const relayBody = tuneRequestBody(relay, body());
  assert.equal(relayBody.temperature, 0.2);
  assert.equal(relaxRequestBody(relay, 'response_format is not supported', relayBody), true);
  assert.equal('response_format' in relayBody, false);
  assert.equal(relayBody.temperature, 0.2);
  assert.equal(relaxRequestBody(relay, 'maximum context length exceeded', relayBody), false);
});

test('the PWA runs the same code as the extension', () => {
  const config = loadConfig();
  for (const name of Object.keys(pwaTuning)) {
    const strip = (fn) => fn.toString().replace(/\s+/g, ' ');
    assert.equal(strip(pwaTuning[name]), strip(config[name]), name);
  }
});
