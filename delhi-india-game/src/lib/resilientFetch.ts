/**
 * Fault-tolerant JSON client for /api and AI calls.
 *
 * - Hard AbortController timeout (default 9 s) so a hanging upstream never
 *   freezes the UI.
 * - 404/429/500/501/502/503/504, offline errors, invalid JSON and schema
 *   mismatches fall back to local data or a deterministic engine instead of
 *   throwing.
 * - Never rejects: callers always receive a result object.
 */

export interface ResilientFetchOptions<T> {
  method?: string;
  headers?: Record<string, string>;
  body?: unknown;
  timeoutMs?: number;
  keepalive?: boolean;
  validate?: (value: unknown) => boolean;
  fallback?: () => T | Promise<T>;
}

export interface ResilientFetchResult<T> {
  ok: boolean;
  source: 'network' | 'fallback';
  status: number | null;
  data: T;
  error?: string;
}

const RETRYABLE_STATUS = new Set([404, 429, 500, 501, 502, 503, 504]);
export const DEFAULT_API_TIMEOUT_MS = 9000;

export async function resilientJsonFetch<T = unknown>(
  url: string,
  options: ResilientFetchOptions<T> = {}
): Promise<ResilientFetchResult<T>> {
  const timeoutMs = Math.max(100, options.timeoutMs ?? DEFAULT_API_TIMEOUT_MS);
  const controller =
    typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller
    ? setTimeout(() => {
        try {
          controller.abort();
        } catch {
          // ignore
        }
      }, timeoutMs)
    : null;

  const fallback = async (
    status: number | null,
    error: string
  ): Promise<ResilientFetchResult<T>> => {
    let data: T;
    try {
      data = options.fallback ? await options.fallback() : (undefined as T);
    } catch {
      data = undefined as T;
    }
    return { ok: false, source: 'fallback', status, data, error };
  };

  try {
    const headers: Record<string, string> = { ...(options.headers ?? {}) };
    if (options.body !== undefined && !headers['Content-Type']) {
      headers['Content-Type'] = 'application/json';
    }
    const response = await fetch(url, {
      method: options.method ?? 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      signal: controller?.signal,
      keepalive: options.keepalive,
    });

    if (!response.ok || RETRYABLE_STATUS.has(response.status)) {
      return await fallback(response.status, `HTTP ${response.status}`);
    }

    let json: unknown;
    try {
      json = await response.json();
    } catch {
      return await fallback(response.status, 'Invalid JSON payload');
    }
    if (options.validate && !options.validate(json)) {
      return await fallback(response.status, 'Response schema mismatch');
    }
    return { ok: true, source: 'network', status: response.status, data: json as T };
  } catch (err) {
    const message =
      err instanceof Error
        ? err.name === 'AbortError'
          ? `Timed out after ${timeoutMs} ms`
          : err.message
        : 'Network error';
    return await fallback(null, message);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Stable guest identity kept in the resilient store (and therefore surviving
 * backend outages, cleared cookies and private browsing). Never blocks entry.
 */
export function ensureGuestIdentity(
  store: { get<T>(name: string, fallback: T): T; set<T>(name: string, value: T): boolean },
  idFactory?: () => string
): string {
  const existing = store.get<string>('guest_id', '');
  if (existing) return existing;
  const id =
    idFactory?.() ??
    `guest_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  store.set('guest_id', id);
  return id;
}
