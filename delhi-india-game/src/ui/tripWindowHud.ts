/**
 * Top-of-screen 12-hour Trip Window pill, the "All Good Things End" curfew
 * overlay and the reflective memory postcard. Vanilla shadcn-style
 * Badge/Progress/Tooltip primitives with Lucide icons.
 */
import {
  AlertTriangle,
  Clock,
  Gauge,
  Home,
  MapPin,
  Moon,
  Mountain,
  Route as RouteIcon,
  Sun,
  X,
} from 'lucide';
import {
  formatEtaMinutes,
  formatTripDuration,
  type TripContext,
  type TripPostcard,
  type TripWindowStatus,
} from '../sim/tripClock';
import { iconSvg } from './lucideIcons';

export interface TripWindowHudOptions {
  host: HTMLElement;
  onOpenAtlas: () => void;
  onStartReturn: () => void;
  onNewTrip: () => void;
}

export interface TripWindowHudUpdate {
  status: TripWindowStatus;
  worldClock: string;
  context: TripContext;
  homeLabel: string;
}

const CONTEXT_LABEL: Record<TripContext, string> = {
  highway: 'HIGHWAY 15×',
  hill: 'HILL 10×',
  scenic: 'SCENIC 6×',
  dhaba: 'DHABA 4×',
  hotel: 'RESORT 2×',
  trek: 'TREK 3×',
  stopped: 'IDLE 1×',
};

export class TripWindowHud {
  readonly el: HTMLElement;
  private curfewShown = false;
  private postcardShown = false;

  constructor(private readonly options: TripWindowHudOptions) {
    const wrap = document.createElement('div');
    wrap.innerHTML = this.template();
    this.el = wrap.firstElementChild as HTMLElement;
    options.host.appendChild(this.el);
    this.bind();
  }

  beginTrip(homeLabel: string): void {
    this.curfewShown = false;
    this.postcardShown = false;
    this.el.classList.remove('hidden');
    this.hideCurfew();
    this.hidePostcard();
    const label = this.el.querySelector('#trip-window-home');
    if (label) label.textContent = homeLabel;
  }

  update(update: TripWindowHudUpdate): void {
    const { status } = update;
    const pill = this.el.querySelector<HTMLElement>('#trip-window-pill');
    if (!pill) return;
    pill.dataset.tone = status.tone;
    const set = (id: string, text: string) => {
      const node = this.el.querySelector(`#${id}`);
      if (node) node.textContent = text;
    };
    set('trip-window-remaining', formatTripDuration(status.remainingHours));
    set('trip-window-elapsed', `${formatTripDuration(status.elapsedHours)} elapsed`);
    set('trip-window-context', CONTEXT_LABEL[update.context]);
    set('trip-window-clock', update.worldClock);
    set(
      'trip-window-return',
      status.curfewActive || status.returnRequired
        ? `${formatEtaMinutes(status.returnEtaMinutes)} home`
        : `${formatEtaMinutes(status.returnEtaMinutes)} return`
    );
    set('trip-window-reminder', status.reminder);
    set('trip-window-home', update.homeLabel);
    const bar = this.el.querySelector<HTMLElement>('#trip-window-bar');
    if (bar) bar.style.width = `${Math.round(status.progress01 * 100)}%`;
    if (status.curfewActive && !this.curfewShown) {
      this.curfewShown = true;
      this.showCurfew(status, update);
    } else if (status.curfewActive) {
      const eta = this.el.querySelector('#trip-curfew-eta');
      if (eta) eta.textContent = formatEtaMinutes(status.returnEtaMinutes);
    }
    if (status.postcardUnlocked && !this.postcardShown) {
      this.postcardShown = true;
      this.hideCurfew();
    }
  }

  showPostcard(postcard: TripPostcard): void {
    const scrim = this.el.querySelector('#trip-postcard-scrim');
    if (!scrim) return;
    scrim.classList.remove('hidden');
    const set = (id: string, text: string) => {
      const node = this.el.querySelector(`#${id}`);
      if (node) node.textContent = text;
    };
    set('trip-postcard-title', postcard.title);
    set('trip-postcard-subtitle', postcard.subtitle);
    set('trip-postcard-stamp', postcard.stamp);
    const stats = this.el.querySelector('#trip-postcard-stats');
    if (stats) {
      stats.innerHTML = postcard.stats
        .map(
          (stat) =>
            `<div class="trip-postcard-stat"><span>${stat.label}</span><strong>${stat.value}</strong></div>`
        )
        .join('');
    }
    const lines = this.el.querySelector('#trip-postcard-lines');
    if (lines) lines.innerHTML = postcard.lines.map((line) => `<p>${line}</p>`).join('');
  }

  hidePostcard(): void {
    this.el.querySelector('#trip-postcard-scrim')?.classList.add('hidden');
  }

  hideCurfew(): void {
    this.el.querySelector('#trip-curfew-scrim')?.classList.add('hidden');
  }

  reset(): void {
    this.curfewShown = false;
    this.postcardShown = false;
    this.hideCurfew();
    this.hidePostcard();
    this.el.classList.add('hidden');
  }

  private showCurfew(status: TripWindowStatus, update: TripWindowHudUpdate): void {
    const scrim = this.el.querySelector('#trip-curfew-scrim');
    if (!scrim) return;
    scrim.classList.remove('hidden');
    const set = (id: string, text: string) => {
      const node = this.el.querySelector(`#${id}`);
      if (node) node.textContent = text;
    };
    set('trip-curfew-eta', formatEtaMinutes(status.returnEtaMinutes));
    set('trip-curfew-distance', `${status.homeDistanceKm.toFixed(0)} km`);
    set('trip-curfew-home', update.homeLabel);
    set('trip-curfew-clock', update.worldClock);
  }

  private bind(): void {
    this.el.querySelector('#trip-window-open-atlas')?.addEventListener('click', () => {
      this.options.onOpenAtlas();
    });
    this.el.querySelector('#trip-window-home-btn')?.addEventListener('click', () => {
      this.options.onOpenAtlas();
    });
    this.el.querySelector('#trip-curfew-start')?.addEventListener('click', () => {
      this.hideCurfew();
      this.options.onStartReturn();
    });
    this.el.querySelector('#trip-curfew-atlas')?.addEventListener('click', () => {
      this.options.onOpenAtlas();
    });
    this.el.querySelector('#trip-curfew-close')?.addEventListener('click', () => {
      this.hideCurfew();
    });
    this.el.querySelector('#trip-postcard-keep')?.addEventListener('click', () => {
      this.hidePostcard();
    });
    this.el.querySelector('#trip-postcard-new')?.addEventListener('click', () => {
      this.hidePostcard();
      this.options.onNewTrip();
    });
  }

  private template(): string {
    return `
      <div class="trip-window-root hidden">
        <div id="trip-window-pill" class="trip-window-pill" data-tone="calm" data-tooltip="12-hour trip window · return before it ends">
          <span class="trip-window-icon">${iconSvg(Clock, { size: 13 })}</span>
          <span class="trip-window-main">
            <span class="trip-window-top"><strong id="trip-window-remaining">12h 00m</strong><em id="trip-window-context">HIGHWAY 15×</em></span>
            <span class="trip-window-track"><span id="trip-window-bar"></span></span>
            <span class="trip-window-foot"><span id="trip-window-elapsed">0h 00m elapsed</span><span id="trip-window-clock">--:--</span></span>
          </span>
          <span class="trip-window-side">
            <span class="trip-window-return">${iconSvg(Home, { size: 10 })} <b id="trip-window-return">--</b></span>
            <span class="trip-window-reminder" id="trip-window-reminder">Trip window 12h 00m remaining</span>
          </span>
          <button type="button" class="trip-window-atlas" id="trip-window-open-atlas" aria-label="Open unified atlas">${iconSvg(MapPin, { size: 12 })}</button>
          <button type="button" class="trip-window-atlas" id="trip-window-home-btn" aria-label="Home base" title="Home base">${iconSvg(Home, { size: 12 })}</button>
          <span id="trip-window-home" class="hidden">Home</span>
        </div>

        <div id="trip-curfew-scrim" class="trip-curfew-scrim hidden">
          <div class="trip-curfew-card" role="dialog" aria-modal="true" aria-labelledby="trip-curfew-title">
            <button type="button" class="garage-close trip-curfew-close" id="trip-curfew-close" aria-label="Dismiss">${iconSvg(X, { size: 14 })}</button>
            <span class="trip-curfew-kicker">${iconSvg(Moon, { size: 11 })} 12-HOUR TRIP WINDOW COMPLETE</span>
            <h2 id="trip-curfew-title" class="trip-curfew-title">All Good Things End</h2>
            <p class="trip-curfew-sub">Time to head home. Outward routes are locked until you park back in your driveway.</p>
            <div class="trip-curfew-stats">
              <div><span>${iconSvg(RouteIcon, { size: 10 })} RETURN DRIVE</span><strong id="trip-curfew-eta">--</strong></div>
              <div><span>${iconSvg(MapPin, { size: 10 })} DISTANCE HOME</span><strong id="trip-curfew-distance">--</strong></div>
              <div><span>${iconSvg(Clock, { size: 10 })} CLOCK</span><strong id="trip-curfew-clock">--:--</strong></div>
            </div>
            <p class="trip-curfew-home">${iconSvg(Home, { size: 11 })} <span id="trip-curfew-home">Home</span></p>
            <div class="trip-curfew-actions">
              <button type="button" class="garage-apply" id="trip-curfew-start">${iconSvg(Gauge, { size: 13 })} Start the return drive</button>
              <button type="button" class="destination-chip" id="trip-curfew-atlas">${iconSvg(MapPin, { size: 11 })} Open atlas</button>
            </div>
          </div>
        </div>

        <div id="trip-postcard-scrim" class="trip-postcard-scrim hidden">
          <article class="trip-postcard" role="dialog" aria-modal="true" aria-labelledby="trip-postcard-title">
            <header class="trip-postcard-head">
              <span class="trip-postcard-stamp" id="trip-postcard-stamp">NH-5 · SHIVALIK · POSTED</span>
              <span class="trip-postcard-icon">${iconSvg(Mountain, { size: 22 })}</span>
            </header>
            <h2 id="trip-postcard-title" class="trip-postcard-title">All Good Things End</h2>
            <p id="trip-postcard-subtitle" class="trip-postcard-subtitle">Back home.</p>
            <div id="trip-postcard-stats" class="trip-postcard-stats"></div>
            <div id="trip-postcard-lines" class="trip-postcard-lines"></div>
            <footer class="trip-postcard-foot">
              <button type="button" class="destination-chip" id="trip-postcard-keep">${iconSvg(Sun, { size: 11 })} Keep exploring</button>
              <button type="button" class="garage-apply" id="trip-postcard-new">${iconSvg(AlertTriangle, { size: 12 })} Plan a new trip</button>
            </footer>
          </article>
        </div>
      </div>
    `;
  }
}
