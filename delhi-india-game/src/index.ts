import * as THREE from 'three';
import * as xb from 'xrblocks';
import { DRIVE_PACING_CONFIG } from './config';
import { installGlobalRecovery } from './lib/errorRecovery';
import './ui/expeditionHud.css';

installGlobalRecovery();

// Early global listener for Google Maps Platform auth/quota errors (Case A Demo Key Defense)
if (typeof window !== 'undefined') {
  (window as unknown as Record<string, unknown>).gm_authFailure = () => {
    window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
  };
  const origConsoleError = console.error;
  console.error = (...args: unknown[]) => {
    origConsoleError.apply(console, args);
    const msg = args.map((a) => String(a)).join(' ');
    if (
      msg.includes('OverQuotaMapError') ||
      msg.includes('QuotaExceededError') ||
      msg.includes('OVER_QUERY_LIMIT') ||
      msg.includes('RESOURCE_EXHAUSTED')
    ) {
      window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
    }
  };
}

const isSoftwareGl = (() => {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
})();

function startSoftwareGlPacedLoop(renderer: THREE.WebGLRenderer): void {
  renderer.setAnimationLoop(null);
  let lastTime = performance.now();

  const afterDraw = (cb: () => void) => {
    const gl = renderer.getContext() as WebGL2RenderingContext;
    const sync = typeof gl.fenceSync === 'function'
      ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)
      : null;
    if (sync) {
      gl.flush();
      const poll = () => {
        const state = gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          window.setTimeout(poll, 5);
        } else {
          gl.deleteSync(sync);
          window.setTimeout(cb, 80);
        }
      };
      window.setTimeout(poll, 5);
    } else {
      window.setTimeout(cb, 80);
    }
  };

  const tick = () => {
    const now = performance.now();
    const dtMs = Math.min(50, Math.max(8, now - lastTime));
    lastTime = now;
    xb.core.stepFrame(dtMs);
    const frameCostMs = performance.now() - now;
    const pauseMs = Math.min(450, Math.max(110, frameCostMs * 0.5));
    afterDraw(() => {
      window.setTimeout(tick, pauseMs);
    });
  };

  window.setTimeout(tick, 60);
}

function dismissAppLoader(): void {
  const el = document.getElementById('app-loader');
  if (!el) return;
  el.classList.add('is-done');
  window.setTimeout(() => el.remove(), 420);
}

function showAppLoaderError(message: string): void {
  const status = document.getElementById('app-loader-status');
  if (status) status.textContent = message;
  const ring = document.querySelector<HTMLElement>('#app-loader .loader-ring');
  if (ring) ring.style.animationPlayState = 'paused';
}

async function main() {
  const options = new xb.Options();
  options.enableVR();
  options.enableSimulator = false;
  options.xrButton.enabled = false;
  options.reticles.enabled = false;
  options.antialias = !isSoftwareGl;
  options.camera.near = 0.25;
  options.camera.far = isSoftwareGl ? 920 : 2600;
  options.setAppTitle(`NCR to Kasauli — ${DRIVE_PACING_CONFIG.targetDurationShortLabel} Highway Drive`);

  // Lazy: the drive world is a multi-megabyte module. Importing it after the
  // loader has painted keeps the initial document responsive on slow GPUs.
  const { DriveSimulation } = await import('./game/DriveSimulation');
  xb.add(new DriveSimulation(isSoftwareGl));
  await xb.init(options);
  dismissAppLoader();

  if (isSoftwareGl && xb.core.renderer) {
    startSoftwareGlPacedLoop(xb.core.renderer as THREE.WebGLRenderer);
  }
}

/**
 * Boot is deliberately deferred past the first paint.
 *
 * `DriveSimulation` builds the whole North-India world synchronously and
 * `xb.init` compiles shaders, which can occupy the main thread for a long time
 * on software WebGL. Running that inside the DOMContentLoaded listener keeps
 * the browser from acknowledging the event, so headless automation (and slow
 * phones) appear to hang on the loader. Scheduling it after a frame lets the
 * loader paint and lets `domcontentloaded` resolve immediately.
 */
function scheduleBoot(): void {
  const run = () => {
    void main().catch((err: unknown) => {
      console.error(err);
      showAppLoaderError(
        `Failed to start the drive: ${err instanceof Error ? err.message : String(err)}`
      );
    });
  };
  const hasCanvasSupport = (() => {
    try {
      const canvas = document.createElement('canvas');
      return Boolean(canvas.getContext('webgl2') ?? canvas.getContext('webgl'));
    } catch {
      return false;
    }
  })();
  if (!hasCanvasSupport) {
    showAppLoaderError('WebGL is unavailable in this browser. Enable hardware acceleration and reload.');
    return;
  }
  if (typeof requestAnimationFrame === 'function') {
    requestAnimationFrame(() => window.setTimeout(run, 0));
  } else {
    window.setTimeout(run, 0);
  }
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', scheduleBoot, { once: true });
} else {
  scheduleBoot();
}
