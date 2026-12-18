import test from 'node:test';
import assert from 'node:assert/strict';
import { askModel, hasConfiguredModelProvider, ModelRouterError } from './askModel';

test('askModel uses Gemini first and returns a parsed response without key material', async () => {
  const result = await askModel<{ headline: string }>('prompt', {
    env: { GEMINI_API_KEY: 'secret-gemini', OPENAI_API_KEY: 'secret-openai' },
    generateGemini: async (key) => {
      assert.equal(key, 'secret-gemini');
      return '{"headline":"Clear road"}';
    },
  });
  assert.equal(result.provider, 'gemini');
  assert.deepEqual(result.value, { headline: 'Clear road' });
  assert.equal(JSON.stringify(result).includes('secret-'), false);
});

test('askModel falls back in provider order when Gemini fails', async () => {
  const called: string[] = [];
  const result = await askModel<{ headline: string }>('prompt', {
    env: { GEMINI_API_KEY: 'g', OPENAI_API_KEY: 'o', MISTRAL_API_KEY: 'm', OPENROUTER_API_KEY: 'r' },
    generateGemini: async () => { called.push('gemini'); throw new Error('secret-g'); },
    fetchImpl: async (input) => {
      called.push(String(input).includes('openai.com') ? 'openai' : 'unexpected');
      return new Response(JSON.stringify({ choices: [{ message: { content: '{"headline":"Fallback"}' } }] }), { status: 200 });
    },
  });
  assert.deepEqual(called, ['gemini', 'openai']);
  assert.equal(result.provider, 'openai');
  assert.equal(result.value.headline, 'Fallback');
});

test('askModel skips malformed providers and keeps failure messages secret-free', async () => {
  const result = await askModel<{ headline: string }>('prompt', {
    env: { MISTRAL_API_KEY: 'm' },
    fetchImpl: async () => new Response(JSON.stringify({ choices: [{ message: { content: 'not json' } }] }), { status: 200 }),
  }).catch((error: unknown) => error);
  assert.ok(result instanceof ModelRouterError);
  assert.equal(result.message.includes('m'), false);
});

test('Mistral and OpenRouter remain available after earlier providers fail', async () => {
  const called: string[] = [];
  const result = await askModel<{ headline: string }>('prompt', {
    env: { GEMINI_API_KEY: 'g', OPENAI_API_KEY: 'o', MISTRAL_API_KEY: 'm', OPENROUTER_API_KEY: 'r' },
    generateGemini: async () => { called.push('gemini'); throw new Error('failed'); },
    fetchImpl: async (input) => {
      const url = String(input);
      if (url.includes('openai.com')) {
        called.push('openai');
        return new Response('{}', { status: 503 });
      }
      if (url.includes('mistral.ai')) {
        called.push('mistral');
        return new Response(JSON.stringify({ choices: [{ message: { content: 'bad json' } }] }), { status: 200 });
      }
      called.push('openrouter');
      return new Response(JSON.stringify({ choices: [{ message: { content: '{"headline":"Router fallback"}' } }] }), { status: 200 });
    },
  });
  assert.deepEqual(called, ['gemini', 'openai', 'mistral', 'openrouter']);
  assert.equal(result.provider, 'openrouter');
  assert.equal(result.value.headline, 'Router fallback');
});

test('provider health reports presence only', () => {
  assert.equal(hasConfiguredModelProvider({ GEMINI_API_KEY: 'x' }), true);
  assert.equal(hasConfiguredModelProvider({}), false);
});

test('askModel reports missing configuration without exposing environment values', async () => {
  const result = await askModel('prompt', { env: {} }).catch((error: unknown) => error);
  assert.ok(result instanceof ModelRouterError);
  assert.equal(result.code, 'unconfigured');
  assert.equal(result.message.includes('API_KEY'), false);
});
