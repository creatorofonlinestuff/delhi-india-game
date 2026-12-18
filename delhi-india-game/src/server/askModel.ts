import { GoogleGenAI, Type } from '@google/genai';

export type ModelProvider = 'gemini' | 'openai' | 'mistral' | 'openrouter';

export interface ModelResult<T = Record<string, unknown>> {
  value: T;
  provider: ModelProvider;
}

export interface AskModelOptions {
  env?: Readonly<Record<string, string | undefined>>;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  generateGemini?: (apiKey: string, prompt: string, model: string) => Promise<string>;
}

export class ModelRouterError extends Error {
  readonly code: 'unconfigured' | 'unavailable';

  constructor(code: 'unconfigured' | 'unavailable') {
    super(code === 'unconfigured' ? 'No AI provider is configured.' : 'All configured AI providers failed.');
    this.name = 'ModelRouterError';
    this.code = code;
  }
}

const COACH_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    headline: { type: Type.STRING },
    commentary: { type: Type.STRING },
    routeTip: { type: Type.STRING },
    action: { type: Type.STRING },
    teleportTargetId: { type: Type.STRING },
    climateCommand: { type: Type.STRING },
    targetTempC: { type: Type.NUMBER },
  },
  required: [
    'headline',
    'commentary',
    'routeTip',
    'action',
    'teleportTargetId',
    'climateCommand',
    'targetTempC',
  ],
};

function parseModelJson<T>(text: string): T {
  const clean = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  const value: unknown = JSON.parse(clean);
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Model response must be a JSON object.');
  }
  return value as T;
}

async function generateWithGemini(apiKey: string, prompt: string, model: string): Promise<string> {
  const ai = new GoogleGenAI({ apiKey });
  const response = await ai.models.generateContent({
    model,
    contents: prompt,
    config: { responseMimeType: 'application/json', responseSchema: COACH_SCHEMA },
  });
  if (!response.text) throw new Error('Empty model response.');
  return response.text;
}

interface CompatibleProvider {
  name: Exclude<ModelProvider, 'gemini'>;
  key: string;
  url: string;
  model: string;
}

function compatibleProviders(env: Readonly<Record<string, string | undefined>>): CompatibleProvider[] {
  const providers: CompatibleProvider[] = [];
  const openaiKey = env.OPENAI_API_KEY?.trim();
  const mistralKey = env.MISTRAL_API_KEY?.trim();
  const openrouterKey = env.OPENROUTER_API_KEY?.trim();
  if (openaiKey) providers.push({ name: 'openai', key: openaiKey, url: 'https://api.openai.com/v1/chat/completions', model: env.OPENAI_MODEL?.trim() || 'gpt-4o-mini' });
  if (mistralKey) providers.push({ name: 'mistral', key: mistralKey, url: 'https://api.mistral.ai/v1/chat/completions', model: env.MISTRAL_MODEL?.trim() || 'mistral-small-latest' });
  if (openrouterKey) providers.push({ name: 'openrouter', key: openrouterKey, url: 'https://openrouter.ai/api/v1/chat/completions', model: env.OPENROUTER_MODEL?.trim() || 'openai/gpt-4o-mini' });
  return providers;
}

async function generateCompatible(
  provider: CompatibleProvider,
  prompt: string,
  fetchImpl: typeof fetch,
  timeoutMs: number
): Promise<string> {
  const headers: Record<string, string> = {
    Authorization: 'Bearer ' + provider.key,
    'Content-Type': 'application/json',
  };
  if (provider.name === 'openrouter') {
    headers['HTTP-Referer'] = 'https://ncr-road-trip.local';
    headers['X-Title'] = 'North India Road Trip Simulator';
  }
  const response = await fetchImpl(provider.url, {
    method: 'POST',
    headers,
    signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify({
      model: provider.model,
      messages: [
        { role: 'system', content: 'Return only a valid JSON object matching the requested fields.' },
        { role: 'user', content: prompt },
      ],
      response_format: { type: 'json_object' },
      temperature: 0.35,
    }),
  });
  if (!response.ok) throw new Error('Provider request failed.');
  const payload = (await response.json()) as {
    choices?: Array<{ message?: { content?: string | Array<{ text?: string }> } }>;
  };
  const content = payload.choices?.[0]?.message?.content;
  const text = typeof content === 'string' ? content : Array.isArray(content) ? content.map((part) => part.text || '').join('') : '';
  if (!text) throw new Error('Provider returned no text.');
  return text;
}

export function hasConfiguredModelProvider(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
  return Boolean(
    env.GEMINI_API_KEY?.trim() ||
    env.OPENAI_API_KEY?.trim() ||
    env.MISTRAL_API_KEY?.trim() ||
    env.OPENROUTER_API_KEY?.trim()
  );
}

/** Gemini is primary. Configured compatible providers are tried in a stable order. */
export async function askModel<T = Record<string, unknown>>(
  prompt: string,
  options: AskModelOptions = {}
): Promise<ModelResult<T>> {
  const env = options.env ?? process.env;
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = Math.max(250, Math.min(20_000, options.timeoutMs ?? 9_000));
  const attempts: Array<{ provider: ModelProvider; run: () => Promise<string> }> = [];
  const geminiKey = env.GEMINI_API_KEY?.trim();
  if (geminiKey) {
    attempts.push({
      provider: 'gemini',
      run: () => (options.generateGemini ?? generateWithGemini)(geminiKey, prompt, env.GEMINI_MODEL?.trim() || 'gemini-2.5-flash'),
    });
  }
  for (const provider of compatibleProviders(env)) {
    attempts.push({
      provider: provider.name,
      run: () => generateCompatible(provider, prompt, fetchImpl, timeoutMs),
    });
  }
  if (attempts.length === 0) throw new ModelRouterError('unconfigured');
  for (const attempt of attempts) {
    try {
      const text = await attempt.run();
      return { value: parseModelJson<T>(text), provider: attempt.provider };
    } catch {
      // Provider errors can contain request metadata. Never return or log them.
    }
  }
  throw new ModelRouterError('unavailable');
}
