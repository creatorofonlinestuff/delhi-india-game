/**
 * Global crash recovery: uncaught errors and unhandled rejections surface a
 * non-blocking banner with a one-click "Reset Local Cache & Recover" action
 * instead of leaving a white screen. The recovery path itself never throws.
 */

export function resetLocalCache(): string[] {
  if (typeof window === 'undefined') return [];
  const removed: string[] = [];
  try {
    const storage = window.localStorage;
    const doomed: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      if (key && key.startsWith('ncr_')) doomed.push(key);
    }
    for (const key of doomed) {
      storage.removeItem(key);
      removed.push(key);
    }
  } catch {
    // Private browsing / blocked storage: nothing to clear.
  }
  return removed;
}

export function installGlobalRecovery(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  let bannerShown = false;
  const showBanner = (reason: unknown): void => {
    if (bannerShown) return;
    bannerShown = true;
    try {
      console.error('[recovery]', reason);
      const banner = document.createElement('div');
      banner.id = 'global-recovery-banner';
      banner.style.cssText =
        'position:fixed;right:14px;bottom:14px;z-index:10000;display:flex;gap:10px;align-items:center;flex-wrap:wrap;max-width:min(520px,92vw);padding:10px 14px;border-radius:12px;background:rgba(15,23,42,0.94);border:1px solid rgba(56,189,248,0.4);color:#e2e8f0;font:600 12px system-ui,sans-serif;box-shadow:0 10px 30px rgba(0,0,0,0.45);';

      const text = document.createElement('span');
      text.textContent = 'Something went wrong. Your local drive data is safe.';

      const reset = document.createElement('button');
      reset.type = 'button';
      reset.textContent = 'Reset Local Cache & Recover';
      reset.style.cssText =
        'padding:6px 10px;border-radius:8px;border:1px solid rgba(56,189,248,0.5);background:#0ea5e9;color:#04121f;font-weight:800;cursor:pointer;';
      reset.addEventListener('click', () => {
        resetLocalCache();
        window.location.reload();
      });

      const dismiss = document.createElement('button');
      dismiss.type = 'button';
      dismiss.textContent = 'Dismiss';
      dismiss.style.cssText =
        'padding:6px 10px;border-radius:8px;border:1px solid rgba(148,163,184,0.3);background:transparent;color:#cbd5e1;cursor:pointer;';
      dismiss.addEventListener('click', () => {
        banner.remove();
        bannerShown = false;
      });

      banner.append(text, reset, dismiss);
      document.body.appendChild(banner);
    } catch {
      // Never throw from the recovery path.
    }
  };

  window.addEventListener('error', (event) => showBanner(event.error ?? event.message));
  window.addEventListener('unhandledrejection', (event) => showBanner(event.reason));
}
