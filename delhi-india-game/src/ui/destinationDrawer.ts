/**
 * Hill-station explorer dialog: shadcn-style Dialog + Tabs + Badge + Button +
 * Progress primitives in vanilla TypeScript, with Lucide icons.
 *
 * Tabs: Stay (resort check-in), Trek (waypoint discovery), Cafe (terrace menu),
 * Promenade (Mall Road + time presets).
 */
import {
  BedDouble,
  ChevronRight,
  Coffee,
  DoorOpen,
  Droplets,
  Flame,
  Footprints,
  MapPin,
  Moon,
  Mountain,
  Store,
  Sun,
  Tent,
  TreePine,
  X,
  Zap,
} from 'lucide';
import {
  advanceDestinationTime,
  getRoom,
  isSummitReached,
  trekProgress01,
  type CafeItemId,
  type DestinationLodge,
  type DestinationTimePreset,
  type FootExplorationState,
  type RoomTypeId,
} from '../sim/destinationLife';
import { iconSvg } from './lucideIcons';

export type DestinationTab = 'stay' | 'trek' | 'cafe' | 'promenade';

export interface DestinationDrawerCallbacks {
  onCheckIn: (roomId: RoomTypeId) => void;
  onOrderCafe: (itemId: CafeItemId) => void;
  onSetTimePreset: (preset: DestinationTimePreset) => void;
  onClose?: () => void;
}

export interface DestinationDrawerOptions {
  host: HTMLElement;
  lodge: DestinationLodge;
  state: FootExplorationState;
  callbacks: DestinationDrawerCallbacks;
}

function pct(v: number): string {
  return `${Math.round(Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0)) * 100)}%`;
}

export class DestinationDrawer {
  readonly el: HTMLElement;
  private readonly lodge: DestinationLodge;
  private readonly callbacks: DestinationDrawerCallbacks;
  private state: FootExplorationState;
  private tab: DestinationTab = 'stay';
  private open = false;

  constructor(options: DestinationDrawerOptions) {
    this.lodge = options.lodge;
    this.state = options.state;
    this.callbacks = options.callbacks;
    const wrap = document.createElement('div');
    wrap.innerHTML = this.template();
    this.el = wrap.firstElementChild as HTMLElement;
    options.host.appendChild(this.el);
    this.bind();
    this.render();
  }

  get isOpen(): boolean {
    return this.open;
  }

  openDialog(tab: DestinationTab = this.tab): void {
    this.tab = tab;
    this.open = true;
    this.el.querySelector('#destination-scrim')?.classList.remove('hidden');
    this.el.querySelector('#destination-scrim')?.setAttribute('data-open', 'true');
    this.syncTabs();
    this.render();
  }

  close(): void {
    this.open = false;
    this.el.querySelector('#destination-scrim')?.classList.add('hidden');
    this.el.querySelector('#destination-scrim')?.setAttribute('data-open', 'false');
    this.callbacks.onClose?.();
  }

  toggle(tab: DestinationTab = this.tab): void {
    if (this.open && this.tab === tab) this.close();
    else this.openDialog(tab);
  }

  update(state: FootExplorationState): void {
    this.state = state;
    if (this.open) this.render();
  }

  /** On-foot interaction pill: "E Check in at reception" or null to hide. */
  setPrompt(text: string | null): void {
    const prompt = this.el.querySelector<HTMLElement>('#foot-prompt');
    if (!prompt) return;
    prompt.classList.toggle('hidden', !text);
    const label = prompt.querySelector('#foot-prompt-text');
    if (label && text) label.textContent = text;
  }

  private template(): string {
    return `
      <div class="destination-root">
        <div id="foot-prompt" class="foot-prompt hidden">
          <kbd class="foot-key">E</kbd>
          <span id="foot-prompt-text">Check in at reception</span>
        </div>

        <div id="destination-scrim" class="destination-scrim hidden" data-open="false">
          <section class="destination-dialog" role="dialog" aria-modal="true" aria-labelledby="destination-title">
            <header class="destination-head">
              <div>
                <span class="destination-kicker">${iconSvg(Mountain, { size: 11 })} HILL-STATION LIFE</span>
                <h2 id="destination-title" class="destination-title">${this.lodge.name}</h2>
                <p class="destination-sub">${this.lodge.tagline}</p>
              </div>
              <button type="button" class="garage-close" data-destination-close aria-label="Close explorer dialog">
                ${iconSvg(X, { size: 15 })}
              </button>
            </header>

            <div class="destination-tabs" role="tablist" aria-label="Destination life sections">
              <button type="button" role="tab" class="destination-tab" data-destination-tab="stay" aria-selected="true">
                ${iconSvg(BedDouble, { size: 12 })} Stay
              </button>
              <button type="button" role="tab" class="destination-tab" data-destination-tab="trek" aria-selected="false">
                ${iconSvg(TreePine, { size: 12 })} Trek
              </button>
              <button type="button" role="tab" class="destination-tab" data-destination-tab="cafe" aria-selected="false">
                ${iconSvg(Coffee, { size: 12 })} Cafe
              </button>
              <button type="button" role="tab" class="destination-tab" data-destination-tab="promenade" aria-selected="false">
                ${iconSvg(Store, { size: 12 })} Promenade
              </button>
            </div>

            <div class="destination-body">
              <section data-destination-panel="stay" class="destination-panel">
                <div class="destination-vitals">
                  <div class="destination-vital">
                    <span>${iconSvg(Zap, { size: 10 })} ENERGY</span>
                    <div class="expedition-progress"><span id="dest-energy-bar" class="is-amber"></span></div>
                    <strong id="dest-energy">--</strong>
                  </div>
                  <div class="destination-vital">
                    <span>${iconSvg(Droplets, { size: 10 })} HYDRATION</span>
                    <div class="expedition-progress"><span id="dest-hydration-bar" class="is-cyan"></span></div>
                    <strong id="dest-hydration">--</strong>
                  </div>
                </div>
                <div class="destination-section-head">
                  <span>HERITAGE ROOMS</span>
                  <span id="dest-checkin-badge" class="expedition-badge">NOT CHECKED IN</span>
                </div>
                <div id="dest-room-grid" class="destination-card-grid"></div>
                <div class="destination-time-row">
                  <span class="destination-time-label">${iconSvg(Sun, { size: 10 })} SET THE LIGHT</span>
                  <div class="destination-chip-row">
                    <button type="button" class="destination-chip" data-time-preset="sunrise_tea">${iconSvg(Sun, { size: 10 })} Sunrise Tea</button>
                    <button type="button" class="destination-chip" data-time-preset="golden_sunset">${iconSvg(Flame, { size: 10 })} Golden Sunset</button>
                    <button type="button" class="destination-chip" data-time-preset="starry_night">${iconSvg(Moon, { size: 10 })} Starry Night</button>
                  </div>
                </div>
              </section>

              <section data-destination-panel="trek" class="destination-panel" hidden>
                <div class="destination-trek-hero">
                  <div>
                    <span class="destination-kicker">${iconSvg(Tent, { size: 10 })} MARKED TRAIL</span>
                    <h3 id="dest-trek-name">--</h3>
                  </div>
                  <span id="dest-trek-difficulty" class="expedition-badge is-amber">EASY</span>
                </div>
                <div class="destination-progress-head">
                  <span>ROUTE PROGRESS</span>
                  <strong id="dest-trek-progress-label">0%</strong>
                </div>
                <div class="expedition-progress"><span id="dest-trek-bar" class="is-green"></span></div>
                <div id="dest-waypoints" class="destination-waypoint-list"></div>
                <p class="destination-hint">${iconSvg(Footprints, { size: 11 })} Walk near a trail marker to discover it. Reach the summit for the postcard.</p>
              </section>

              <section data-destination-panel="cafe" class="destination-panel" hidden>
                <div class="destination-section-head">
                  <span>TERRACE CAFE</span>
                  <span id="dest-cafe-badge" class="expedition-badge">NOT VISITED</span>
                </div>
                <div id="dest-cafe-grid" class="destination-card-grid"></div>
              </section>

              <section data-destination-panel="promenade" class="destination-panel" hidden>
                <div class="destination-section-head">
                  <span>MALL ROAD PROMENADE</span>
                  <span class="expedition-badge is-green">${iconSvg(MapPin, { size: 10 })} WALKABLE</span>
                </div>
                <div class="destination-shop-row" id="dest-shops"></div>
                <div class="destination-stats">
                  <div class="destination-stat"><span>WALKED</span><strong id="dest-walked">0 m</strong></div>
                  <div class="destination-stat"><span>STAMINA</span><strong id="dest-stamina">--</strong></div>
                  <div class="destination-stat"><span>TIME</span><strong id="dest-time">06:24</strong></div>
                </div>
                <p class="destination-hint">${iconSvg(Flame, { size: 11 })} Bonfire courtyard, balcony views and stray mountain dogs are all around the resort grounds.</p>
              </section>
            </div>

            <footer class="destination-foot">
              <span>${iconSvg(DoorOpen, { size: 10 })} F · enter/exit car</span>
              <span>${iconSvg(ChevronRight, { size: 10 })} WASD walk · Shift sprint · Space jump</span>
            </footer>
          </section>
        </div>
      </div>
    `;
  }

  private bind(): void {
    this.el.querySelector('[data-destination-close]')?.addEventListener('click', () => this.close());
    this.el.querySelector('#destination-scrim')?.addEventListener('click', (event) => {
      if ((event.target as HTMLElement).id === 'destination-scrim') this.close();
    });
    this.el.querySelectorAll<HTMLElement>('[data-destination-tab]').forEach((button) => {
      button.addEventListener('click', () => {
        this.tab = (button.dataset.destinationTab as DestinationTab) ?? 'stay';
        this.syncTabs();
        this.render();
      });
    });
    this.el.addEventListener('click', (event) => {
      const target = event.target as HTMLElement;
      const room = target.closest<HTMLElement>('[data-room-id]');
      if (room) {
        this.callbacks.onCheckIn(room.dataset.roomId as RoomTypeId);
        return;
      }
      const cafe = target.closest<HTMLElement>('[data-cafe-id]');
      if (cafe) {
        this.callbacks.onOrderCafe(cafe.dataset.cafeId as CafeItemId);
        return;
      }
      const preset = target.closest<HTMLElement>('[data-time-preset]');
      if (preset) {
        this.callbacks.onSetTimePreset(preset.dataset.timePreset as DestinationTimePreset);
      }
    });
    document.addEventListener('keydown', (event) => {
      if (this.open && event.key === 'Escape') {
        event.preventDefault();
        this.close();
      }
    });
  }

  private syncTabs(): void {
    this.el.querySelectorAll<HTMLElement>('[data-destination-tab]').forEach((button) => {
      const active = button.dataset.destinationTab === this.tab;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-selected', String(active));
    });
    this.el.querySelectorAll<HTMLElement>('[data-destination-panel]').forEach((panel) => {
      const active = panel.dataset.destinationPanel === this.tab;
      panel.hidden = !active;
      panel.classList.toggle('is-active', active);
    });
  }

  private render(): void {
    const s = this.state;
    const setText = (id: string, value: string) => {
      const node = this.el.querySelector(`#${id}`);
      if (node) node.textContent = value;
    };
    const setBar = (id: string, value: number) => {
      const node = this.el.querySelector<HTMLElement>(`#${id}`);
      if (node) node.style.width = pct(value);
    };

    setBar('dest-energy-bar', s.energy01);
    setBar('dest-hydration-bar', s.hydration01);
    setText('dest-energy', pct(s.energy01));
    setText('dest-hydration', pct(s.hydration01));
    const checked = s.checkedInRoomId ? getRoom(this.lodge, s.checkedInRoomId) : null;
    setText('dest-checkin-badge', checked ? `CHECKED IN · ${checked.label}` : 'NOT CHECKED IN');
    this.el.querySelector('#dest-checkin-badge')?.classList.toggle('is-green', Boolean(checked));

    const roomGrid = this.el.querySelector('#dest-room-grid');
    if (roomGrid) {
      roomGrid.innerHTML = this.lodge.rooms
        .map(
          (room) => `
          <button type="button" class="destination-card ${s.checkedInRoomId === room.id ? 'is-selected' : ''}" data-room-id="${room.id}">
            <span class="destination-card-top">${iconSvg(BedDouble, { size: 14 })}<strong>${room.label}</strong><em>₹${room.priceInr.toLocaleString('en-IN')}</em></span>
            <span class="destination-card-desc">${room.balcony}</span>
            <span class="destination-card-foot">
              <span>${iconSvg(Zap, { size: 9 })} +${Math.round(room.energyRestore * 100)} energy</span>
              <span>${iconSvg(Droplets, { size: 9 })} +${Math.round(room.hydrationRestore * 100)} hydration</span>
            </span>
          </button>`
        )
        .join('');
    }

    setText('dest-trek-name', this.lodge.trail.name);
    setText('dest-trek-difficulty', this.lodge.trail.difficulty.toUpperCase());
    const progress = trekProgress01(s, this.lodge);
    setText('dest-trek-progress-label', pct(progress));
    setBar('dest-trek-bar', progress);
    const wpHost = this.el.querySelector('#dest-waypoints');
    if (wpHost) {
      wpHost.innerHTML = this.lodge.trail.waypoints
        .map((wp) => {
          const found = s.discoveredWaypointIds.includes(wp.id);
          return `
            <div class="destination-waypoint ${found ? 'is-found' : ''}">
              <span class="destination-waypoint-dot">${found ? iconSvg(TreePine, { size: 11 }) : iconSvg(MapPin, { size: 11 })}</span>
              <span class="destination-waypoint-copy"><strong>${wp.label}</strong><em>${wp.elevationGainM} m gain · ${wp.kind}</em></span>
              <span class="expedition-badge ${found ? 'is-green' : ''}">${found ? 'FOUND' : 'TODO'}</span>
            </div>`;
        })
        .join('');
    }
    const summitBadge = this.el.querySelector('#dest-trek-progress-label');
    if (summitBadge) {
      summitBadge.classList.toggle('is-summit', isSummitReached(s, this.lodge));
    }

    setText('dest-cafe-badge', s.visitedCafe ? 'VISITED' : 'NOT VISITED');
    const cafeGrid = this.el.querySelector('#dest-cafe-grid');
    if (cafeGrid) {
      cafeGrid.innerHTML = this.lodge.cafe
        .map((item) => {
          const ordered = s.orderedItemIds.includes(item.id);
          return `
            <button type="button" class="destination-card ${ordered ? 'is-selected' : ''}" data-cafe-id="${item.id}">
              <span class="destination-card-top">${iconSvg(Coffee, { size: 14 })}<strong>${item.label}</strong><em>₹${item.priceInr}</em></span>
              <span class="destination-card-foot">
                <span>${iconSvg(Zap, { size: 9 })} +${Math.round(item.energyRestore * 100)}</span>
                <span>${iconSvg(Droplets, { size: 9 })} +${Math.round(item.hydrationRestore * 100)}</span>
                <span class="expedition-badge ${ordered ? 'is-green' : ''}">${ordered ? 'SERVED' : 'ORDER'}</span>
              </span>
            </button>`;
        })
        .join('');
    }

    const shopRow = this.el.querySelector('#dest-shops');
    if (shopRow) {
      shopRow.innerHTML = this.lodge.promenade.shops
        .map((shop) => `<span class="destination-shop">${iconSvg(Store, { size: 10 })} ${shop}</span>`)
        .join('');
    }
    setText('dest-walked', `${Math.round(s.distanceWalkedM)} m`);
    setText('dest-stamina', pct(s.stamina01));
    setText('dest-time', formatHours(this.timePresetHours()));
  }

  private timePresetHours(): number {
    return advanceDestinationTime(this.state.timePreset);
  }
}

function formatHours(hours: number): string {
  const h = ((hours % 24) + 24) % 24;
  const hh = Math.floor(h);
  const mm = Math.floor((h - hh) * 60);
  return `${hh.toString().padStart(2, '0')}:${mm.toString().padStart(2, '0')}`;
}
