import test from 'node:test';
import assert from 'node:assert/strict';
import { ensureGuestIdentity, resilientJsonFetch } from './resilientFetch';

const originalFetch = globalThis.fetch;

function stubFetch(impl: typeof fetch): void {
  globalThis.fetch = impl;
}

function restoreFetch(): void {
  globalThis.fetch = originalFetch;
}

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as unknown as Response;
}

test('resilientJsonFetch returns network data on success', async () => {
  stubFetch(async () => jsonResponse({ temperatureC: 21 }));
  try {
    const result = await resilientJsonFetch<{ temperatureC: number }>('/api/weather', {
      fallback: () => ({ temperatureC: 0 }),
    });
    assert.equal(result.ok, true);
    assert.equal(result.source, 'network');
    assert.equal(result.data.temperatureC, 21);
  } finally {
    restoreFetch();
  }
});

test('503 / 500 / 501 fail over to the local fallback engine', async () => {
  for (const status of [503, 500, 501, 429, 404]) {
    stubFetch(async () => jsonResponse({ error: 'down' }, status));
    try {
      const result = await resilientJsonFetch('/api/ai/grade', {
        method: 'POST',
        body: { answer: 42 },
        fallback: () => ({ grade: 'local-heuristic', score: 7 }),
      });
      assert.equal(result.ok, false, `status ${status} should fall back`);
      assert.equal(result.source, 'fallback');
      assert.equal(result.status, status);
      assert.deepEqual(result.data, { grade: 'local-heuristic', score: 7 });
    } finally {
      restoreFetch();
    }
  }
});

test('offline network rejection resolves to fallback instead of rejecting', async () => {
  stubFetch(async () => {
    throw new TypeError('Failed to fetch');
  });
  try {
    const result = await resilientJsonFetch('/api/sync', { fallback: () => 'cached' });
    assert.equal(result.ok, false);
    assert.equal(result.source, 'fallback');
    assert.equal(result.status, null);
    assert.equal(result.data, 'cached');
    assert.match(result.error ?? '', /Failed to fetch/);
  } finally {
    restoreFetch();
  }
});

test('hanging request is aborted by the timeout and falls back', async () => {
  stubFetch(
    ((_url: string, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const err = new Error('aborted');
          err.name = 'AbortError';
          reject(err);
        });
      })) as typeof fetch
  );
  try {
    const started = Date.now();
    const result = await resilientJsonFetch('/api/slow', {
      timeoutMs: 30,
      fallback: () => 'local',
    });
    assert.ok(Date.now() - started < 1000);
    assert.equal(result.ok, false);
    assert.equal(result.data, 'local');
    assert.match(result.error ?? '', /Timed out/);
  } finally {
    restoreFetch();
  }
});

test('invalid JSON and schema mismatches fall back cleanly', async () => {
  stubFetch(async () =>
    ({
      ok: true,
      status: 200,
      json: async () => {
        throw new SyntaxError('bad json');
      },
    }) as unknown as Response
  );
  try {
    const bad = await resilientJsonFetch('/api/x', { fallback: () => ({ safe: true }) });
    assert.deepEqual(bad.data, { safe: true });
    assert.match(bad.error ?? '', /Invalid JSON/);
  } finally {
    restoreFetch();
  }

  stubFetch(async () => jsonResponse({ wrong: 'shape' }));
  try {
    const mismatch = await resilientJsonFetch<{ points: number[] }>('/api/route', {
      validate: (v) => Array.isArray((v as { points?: unknown }).points),
      fallback: () => ({ points: [] }),
    });
    assert.equal(mismatch.ok, false);
    assert.deepEqual(mismatch.data, { points: [] });
    assert.match(mismatch.error ?? '', /schema/i);
  } finally {
    restoreFetch();
  }
});

test('a throwing fallback still never rejects', async () => {
  stubFetch(async () => {
    throw new TypeError('offline');
  });
  try {
    const result = await resilientJsonFetch('/api/y', {
      fallback: () => {
        throw new Error('fallback exploded');
      },
    });
    assert.equal(result.ok, false);
    assert.equal(result.data, undefined);
  } finally {
    restoreFetch();
  }
});

test('ensureGuestIdentity persists a stable id across calls', () => {
  const map = new Map<string, unknown>();
  const store = {
    get<T>(name: string, fallback: T): T {
      return (map.has(name) ? map.get(name) : fallback) as T;
    },
    set<T>(name: string, value: T): boolean {
      map.set(name, value);
      return true;
    },
  };
  const first = ensureGuestIdentity(store, () => 'guest_fixed_1');
  const second = ensureGuestIdentity(store, () => 'guest_fixed_2');
  assert.equal(first, 'guest_fixed_1');
  assert.equal(second, 'guest_fixed_1');
});
