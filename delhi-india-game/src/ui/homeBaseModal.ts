/**
 * Home Base & Morning Routine dialog.
 *
 * shadcn-style Dialog + Tabs-free two-column form (Select, Input, Badge,
 * Progress, Slider, Tooltip) implemented in vanilla TypeScript with Lucide
 * icons, matching the repo's no-React rule.
 */
import {
  Car,
  Check,
  Coffee,
  Fuel,
  Gauge,
  Home,
  MapPin,
  Music,
  Package,
  Sunrise,
  X,
} from 'lucide';
import {
  applyHomePreset,
  computeDepartureReadiness,
  formatHomeAddress,
  HOME_BASE_PRESETS,
  presetsForCity,
  PRE_TRIP_ROUTINE,
  type HomeBaseState,
  type HomeCityId,
  type PreTripTaskId,
} from '../sim/homeBase';
import { iconSvg } from './lucideIcons';

export interface HomeBaseModalOptions {
  host: HTMLElement;
  state: HomeBaseState;
  onSave: (state: HomeBaseState) => void;
  onDepart: (state: HomeBaseState, departureHour: number) => void;
  onClose?: () => void;
}

const TASK_ICONS: Record<PreTripTaskId, typeof Package> = {
  pack_bags: Package,
  tire_pressure: Gauge,
  fuel_tank: Fuel,
  hot_chai: Coffee,
  hill_playlist: Music,
};

export class HomeBaseModal {
  readonly el: HTMLElement;
  private state: HomeBaseState;
  private departureHour = 7;
  private open = false;

  constructor(private readonly options: HomeBaseModalOptions) {
    this.state = options.state;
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

  openModal(): void {
    this.open = true;
    this.el.querySelector('#homebase-scrim')?.classList.remove('hidden');
    this.el.querySelector('#homebase-scrim')?.setAttribute('data-open', 'true');
    this.render();
  }

  close(): void {
    this.open = false;
    this.el.querySelector('#homebase-scrim')?.classList.add('hidden');
    this.el.querySelector('#homebase-scrim')?.setAttribute('data-open', 'false');
    this.options.onClose?.();
  }

  toggle(): void {
    if (this.open) this.close();
    else this.openModal();
  }

  update(state: HomeBaseState): void {
    this.state = state;
    if (this.open) this.render();
  }

  private template(): string {
    return `
      <div class="homebase-root">
        <div id="homebase-scrim" class="destination-scrim homebase-scrim hidden" data-open="false">
          <section class="homebase-dialog" role="dialog" aria-modal="true" aria-labelledby="homebase-title">
            <header class="destination-head">
              <div>
                <span class="destination-kicker">${iconSvg(Home, { size: 11 })} DEPARTURE BAY</span>
                <h2 id="homebase-title" class="destination-title">Home Base &amp; Morning Routine</h2>
                <p id="homebase-address" class="destination-sub">--</p>
              </div>
              <button type="button" class="garage-close" data-homebase-close aria-label="Close home base setup">
                ${iconSvg(X, { size: 15 })}
              </button>
            </header>

            <div class="destination-body homebase-body">
              <div class="homebase-grid">
                <section class="homebase-column">
                  <div class="destination-section-head"><span>YOUR ADDRESS</span><span class="expedition-badge">${iconSvg(MapPin, { size: 9 })} NCR</span></div>
                  <label class="homebase-field">
                    <span>CITY</span>
                    <select id="homebase-city" class="garage-select"></select>
                  </label>
                  <label class="homebase-field">
                    <span>LOCALITY</span>
                    <select id="homebase-locality" class="garage-select"></select>
                  </label>
                  <label class="homebase-field">
                    <span>SOCIETY / BUILDING</span>
                    <input id="homebase-society" class="homebase-input" type="text" maxlength="40" />
                  </label>
                  <label class="homebase-field">
                    <span>HOUSE / FLAT</span>
                    <input id="homebase-house" class="homebase-input" type="text" maxlength="16" />
                  </label>
                  <div class="homebase-route-note">
                    ${iconSvg(Car, { size: 11 })}
                    <span id="homebase-segment">Driveway pinned to the unified Pan-North graph</span>
                  </div>
                </section>

                <section class="homebase-column">
                  <div class="destination-section-head"><span>PRE-TRIP ROUTINE</span><span id="homebase-readiness-badge" class="expedition-badge">0%</span></div>
                  <div id="homebase-tasks" class="homebase-task-list"></div>
                  <div class="homebase-readiness">
                    <div class="expedition-progress"><span id="homebase-readiness-bar" class="is-amber"></span></div>
                    <span id="homebase-readiness-label" class="destination-hint">Pack bags and fuel up before rolling out.</span>
                  </div>
                  <label class="homebase-field homebase-slider">
                    <span class="homebase-slider-head"><span>${iconSvg(Sunrise, { size: 10 })} DEPARTURE HOUR</span><em id="homebase-hour">07:00</em></span>
                    <input id="homebase-hour-slider" class="expedition-slider" type="range" min="5" max="10" step="0.25" value="7" aria-label="Departure hour" />
                  </label>
                </section>
              </div>
            </div>

            <footer class="homebase-foot">
              <button type="button" id="homebase-save" class="destination-chip">Save driveway</button>
              <button type="button" id="homebase-depart" class="garage-apply homebase-depart">${iconSvg(Car, { size: 13 })} Start the drive</button>
            </footer>
          </section>
        </div>
      </div>
    `;
  }

  private bind(): void {
    this.el.querySelector('[data-homebase-close]')?.addEventListener('click', () => this.close());
    this.el.querySelector('#homebase-scrim')?.addEventListener('click', (event) => {
      if ((event.target as HTMLElement).id === 'homebase-scrim') this.close();
    });
    this.el.querySelector('#homebase-city')?.addEventListener('change', (event) => {
      const cityId = (event.target as HTMLSelectElement).value as HomeCityId;
      const presets = presetsForCity(cityId);
      if (presets.length > 0) {
        this.state = {
          ...this.state,
          config: applyHomePreset(this.state.config, presets[0].id),
        };
      } else {
        this.state = {
          ...this.state,
          config: {
            ...this.state.config,
            cityId: 'custom',
            cityLabel: 'Custom NCR',
            locality: 'Custom locality',
          },
        };
      }
      this.render();
    });
    this.el.querySelector('#homebase-locality')?.addEventListener('change', (event) => {
      const presetId = (event.target as HTMLSelectElement).value;
      this.state = { ...this.state, config: applyHomePreset(this.state.config, presetId) };
      this.render();
    });
    this.el.querySelector('#homebase-society')?.addEventListener('input', (event) => {
      this.state = {
        ...this.state,
        config: { ...this.state.config, societyName: (event.target as HTMLInputElement).value },
      };
      this.renderAddressOnly();
    });
    this.el.querySelector('#homebase-house')?.addEventListener('input', (event) => {
      this.state = {
        ...this.state,
        config: { ...this.state.config, houseNumber: (event.target as HTMLInputElement).value },
      };
      this.renderAddressOnly();
    });
    this.el.querySelector('#homebase-tasks')?.addEventListener('click', (event) => {
      const button = (event.target as HTMLElement).closest<HTMLElement>('[data-routine-id]');
      if (!button) return;
      const id = button.dataset.routineId as PreTripTaskId;
      const done = this.state.completedTaskIds.includes(id);
      this.state = {
        ...this.state,
        completedTaskIds: done
          ? this.state.completedTaskIds.filter((t) => t !== id)
          : [...this.state.completedTaskIds, id],
      };
      this.render();
    });
    this.el.querySelector('#homebase-hour-slider')?.addEventListener('input', (event) => {
      this.departureHour = Number((event.target as HTMLInputElement).value);
      const label = this.el.querySelector('#homebase-hour');
      if (label) label.textContent = formatHour(this.departureHour);
    });
    this.el.querySelector('#homebase-save')?.addEventListener('click', () => {
      this.options.onSave(this.state);
    });
    this.el.querySelector('#homebase-depart')?.addEventListener('click', () => {
      if (!computeDepartureReadiness(this.state).canDepart) return;
      this.options.onDepart(this.state, this.departureHour);
      this.close();
    });
    document.addEventListener('keydown', (event) => {
      if (this.open && event.key === 'Escape') {
        event.preventDefault();
        this.close();
      }
    });
  }

  private renderAddressOnly(): void {
    const address = this.el.querySelector('#homebase-address');
    if (address) address.textContent = formatHomeAddress(this.state.config);
  }

  private render(): void {
    const config = this.state.config;
    const citySelect = this.el.querySelector<HTMLSelectElement>('#homebase-city');
    if (citySelect) {
      const cities: Array<{ id: HomeCityId; label: string }> = [
        { id: 'gurugram', label: 'Gurugram' },
        { id: 'delhi', label: 'Delhi NCR' },
        { id: 'chandigarh', label: 'Chandigarh' },
        { id: 'custom', label: 'Custom NCR locality' },
      ];
      citySelect.innerHTML = cities
        .map((c) => `<option value="${c.id}" ${c.id === config.cityId ? 'selected' : ''}>${c.label}</option>`)
        .join('');
    }
    const localitySelect = this.el.querySelector<HTMLSelectElement>('#homebase-locality');
    if (localitySelect) {
      const presets = presetsForCity(config.cityId);
      localitySelect.disabled = presets.length === 0;
      localitySelect.innerHTML =
        presets.length > 0
          ? presets
              .map(
                (p) =>
                  `<option value="${p.id}" ${p.id === config.presetId ? 'selected' : ''}>${p.locality}</option>`
              )
              .join('')
          : `<option value="">Custom locality (edit address below)</option>`;
    }
    const society = this.el.querySelector<HTMLInputElement>('#homebase-society');
    if (society) society.value = config.societyName;
    const house = this.el.querySelector<HTMLInputElement>('#homebase-house');
    if (house) house.value = config.houseNumber;
    const segment = this.el.querySelector('#homebase-segment');
    if (segment) segment.textContent = `Driveway pinned to ${config.segmentId} · ${Math.round(config.drivewayS)} m along`;
    this.renderAddressOnly();

    const taskHost = this.el.querySelector('#homebase-tasks');
    if (taskHost) {
      taskHost.innerHTML = PRE_TRIP_ROUTINE.map((task) => {
        const done = this.state.completedTaskIds.includes(task.id);
        const icon = TASK_ICONS[task.id];
        return `
          <button type="button" class="homebase-task ${done ? 'is-done' : ''}" data-routine-id="${task.id}">
            <span class="homebase-task-icon">${iconSvg(icon, { size: 13 })}</span>
            <span class="homebase-task-copy">
              <strong>${task.label}</strong>
              <em>${task.detail}</em>
            </span>
            <span class="homebase-task-side">
              <span class="expedition-badge ${done ? 'is-green' : ''}">${done ? iconSvg(Check, { size: 9 }) : `${task.durationMin}m`}</span>
              ${task.essential ? '<span class="homebase-essential">ESSENTIAL</span>' : ''}
            </span>
          </button>`;
      }).join('');
    }

    const readiness = computeDepartureReadiness(this.state);
    const bar = this.el.querySelector<HTMLElement>('#homebase-readiness-bar');
    if (bar) bar.style.width = `${Math.round(readiness.readiness01 * 100)}%`;
    const badge = this.el.querySelector('#homebase-readiness-badge');
    if (badge) badge.textContent = `${Math.round(readiness.readiness01 * 100)}% READY`;
    const label = this.el.querySelector('#homebase-readiness-label');
    if (label) {
      label.textContent = readiness.canDepart
        ? `Ready to roll · ${readiness.totalRoutineMinutes} min of chores done`
        : `Still needed: ${readiness.missingEssential.map((t) => t.label).join(', ')}`;
    }
    const depart = this.el.querySelector<HTMLButtonElement>('#homebase-depart');
    if (depart) {
      depart.disabled = !readiness.canDepart;
      depart.setAttribute('aria-disabled', String(!readiness.canDepart));
    }
  }
}

function formatHour(hours: number): string {
  const h = Math.floor(hours);
  const m = Math.round((hours - h) * 60);
  return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}`;
}

export { formatHour as formatHomeHour };
export const HOME_BASE_PRESET_COUNT = HOME_BASE_PRESETS.length;
