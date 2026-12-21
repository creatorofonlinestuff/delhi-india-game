# 06 · Offline Expedition Sync & Telemetry HUD

> Sources: `src/lib/sync/expeditionStore.ts`, `src/ui/expeditionHud.ts`,
> `src/ui/expeditionHud.css` · Tests: `expeditionStore.test.ts`

## 1. Purpose & Gameplay/System Problem Solved

A road trip is played across tunnels, dead zones, a phone in the passenger's
hand and a laptop at home. The save must never be lost to a dead connection, a
quota error, private browsing, or two tabs writing at once. And the HUD must fit
a 1440×900 desktop and a 390×844 phone without overflow.

The store solves this with a **delta-state CRDT** mirrored to two independent
local stores:

- every write carries a **hybrid logical clock** `[wallMs, counter, replica]`,
  so conflicting edits from two replicas converge deterministically;
- `localStorage` is the synchronous fast path, `IndexedDB` the durable one;
- load merges both mirrors, quarantines corrupt payloads and heals whichever
  mirror was stale;
- a dead mirror degrades to the other one instead of throwing.

The HUD is a shadcn-inspired dark telemetry surface built with vanilla DOM (the
repository forbids React): CSS custom-property design tokens, a fixed overlay,
and a tabbed panel that collapses to a sheet on phones. No `backdrop-filter`,
per the project's software-WebGL rule.

## 2. Architecture & Data Flow Diagram

```
        UI mutation (route progress, settings, garage)
                        │
                        ▼
              ┌───────────────────┐
              │ ExpeditionStore    │
              │  commit(mutator)   │
              └─────────┬─────────┘
                        │ entries changed?
                        ▼
        ┌───────────────────────────────┐
        │ ExpeditionCrdt (LWW element map)│
        │ HLC [wall, counter, replica]   │
        │ merge = max HLC, tombstone wins │
        └───────┬───────────────┬────────┘
                │ snapshot       │ delta (sequence)
                ▼                ▼
      ┌─────────────────┐  ┌─────────────────┐
      │ localStorage    │  │ IndexedDB       │
      │ (sync, fast)    │  │ (async, durable)│
      └────────┬────────┘  └────────┬────────┘
               └────────┬───────────┘
                        ▼
              ┌───────────────────┐
              │ load(): parse both │
              │ merge → heal stale │
              │ quarantine corrupt │
              └─────────┬─────────┘
                        ▼
              ┌───────────────────┐
              │ Expedition HUD     │
              │ subscribe(snapshot) │
              │ 1440×900 / 390×844 │
              └───────────────────┘
```

## 3. Public TypeScript Interfaces & Governing Equations

```ts
export interface Hlc { wallMs: number; counter: number; replica: string }

export interface CrdtEntry { key: string; value: unknown; hlc: Hlc; deleted: boolean }

export interface ExpeditionSnapshot {
  schema: 1; replica: string; savedAtIso: string; clock: Hlc; entries: CrdtEntry[];
}

export interface ExpeditionDelta {
  schema: 1; replica: string; sequence: number; entries: CrdtEntry[];
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

export interface AsyncKeyValueMirror {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove?(key: string): Promise<void>;
}

export interface ExpeditionLoadResult {
  snapshot: ExpeditionSnapshot | null;
  source: 'localStorage' | 'indexedDb' | 'merged' | 'none';
  healed: string[];
  quarantined: string[];
}

export interface ExpeditionCommitResult {
  snapshot: ExpeditionSnapshot;
  delta: ExpeditionDelta | null;
  wroteLocalStorage: boolean;
  wroteIndexedDb: boolean;
}
```

### Governing equations

**Hybrid logical clock.** On a local event at wall time `w`:

```
if w > last.wallMs:  hlc = [w, 0, replica]
else:               hlc = [last.wallMs, last.counter + 1, replica]
```

On receiving a remote HLC: `last = max(last, remote)` in lexicographic order,
keeping the local replica id.

**Total order:**

```
a < b  ⇔  a.wallMs < b.wallMs
       ∨ (a.wallMs = b.wallMs ∧ a.counter < b.counter)
       ∨ (…equal… ∧ a.replica < b.replica)
```

**LWW merge** is a join over the max-HLC entry per key, with tombstones winning
exact ties:

```
merge(a, b)[k] = argmax_{hlc} {a[k], b[k]}     (deleted entry wins on equal HLC)
```

The join is commutative, associative and idempotent, so replica order does not
matter and replaying a delta is harmless.

**HUD layout contract:**

```
desktop 1440×900: fixed side panel (right), width 380px, top 78px, bottom 18px
mobile   390×844: bottom sheet, inset 8px, max-height 62vh, scrollable body
invariant: document.scrollWidth === document.clientWidth (no horizontal overflow)
```

## 4. Core Reference Implementation Code

### 4.1 HLC, winner, CRDT

```ts
// src/lib/sync/expeditionStore.ts
export function compareHlc(a: Hlc, b: Hlc): number {
  if (a.wallMs !== b.wallMs) return a.wallMs - b.wallMs;
  if (a.counter !== b.counter) return a.counter - b.counter;
  return a.replica < b.replica ? -1 : a.replica > b.replica ? 1 : 0;
}

function winner(a: CrdtEntry, b: CrdtEntry): CrdtEntry {
  const cmp = compareHlc(a.hlc, b.hlc);
  if (cmp > 0) return a;
  if (cmp < 0) return b;
  // Exact HLC tie: a tombstone always wins so deletion is never resurrected.
  return a.deleted ? a : b;
}

export class ExpeditionCrdt {
  private readonly map = new Map<string, CrdtEntry>();
  private lastHlc: Hlc;

  private tick(): Hlc {
    const wall = this.clock();
    this.lastHlc = wall > this.lastHlc.wallMs
      ? { wallMs: wall, counter: 0, replica: this.replicaId }
      : { wallMs: this.lastHlc.wallMs, counter: this.lastHlc.counter + 1, replica: this.replicaId };
    return { ...this.lastHlc };
  }

  private observe(hlc: Hlc): void {
    if (compareHlc(hlc, this.lastHlc) > 0) {
      this.lastHlc = { wallMs: hlc.wallMs, counter: hlc.counter, replica: this.replicaId };
    }
  }

  /** Merges a snapshot or delta; returns how many entries actually changed. */
  merge(source: ExpeditionSnapshot | ExpeditionDelta): { applied: number; ignored: number } {
    let applied = 0, ignored = 0;
    for (const incoming of source.entries) {
      this.observe(incoming.hlc);
      const existing = this.map.get(incoming.key);
      if (!existing) { this.map.set(incoming.key, incoming); applied += 1; continue; }
      const best = winner(existing, incoming);
      if (best === existing) ignored += 1;
      else { this.map.set(incoming.key, best); applied += 1; }
    }
    return { applied, ignored };
  }
}
```

### 4.2 Dual mirror with quarantine and healing

```ts
async load(): Promise<ExpeditionLoadResult> {
  const healed: string[] = [];
  const quarantined: string[] = [];
  const localRaw = this.readLocal();
  const idbRaw = await this.readIdb();
  const localSnapshot = parseSnapshot(localRaw);
  const idbSnapshot = parseSnapshot(idbRaw);

  if (localRaw && !localSnapshot) {
    const q = this.quarantineLocal(localRaw);
    if (q) quarantined.push(q);
  }
  if (idbRaw && !idbSnapshot) {
    const q = await this.quarantineIdb(idbRaw);
    if (q) quarantined.push(q);
  }

  const sources = [localSnapshot, idbSnapshot].filter((s): s is ExpeditionSnapshot => Boolean(s));
  if (sources.length === 0) return { snapshot: null, source: 'none', healed, quarantined };

  const merged = new ExpeditionCrdt(this.crdt.replicaId, this.clock);
  for (const source of sources) merged.merge(source);
  this.crdt = merged;
  const snapshot = merged.snapshot();
  const raw = JSON.stringify(snapshot);

  const localNeedsHeal = Boolean(this.local) &&
    (!localSnapshot || stableStringify(localSnapshot.entries) !== stableStringify(snapshot.entries));
  if (localNeedsHeal && this.writeLocal(raw)) healed.push('localStorage');

  const idbNeedsHeal = Boolean(this.idb) &&
    (!idbSnapshot || stableStringify(idbSnapshot.entries) !== stableStringify(snapshot.entries));
  if (idbNeedsHeal && (await this.writeIdb(raw))) healed.push('indexedDb');

  const source: ExpeditionLoadResult['source'] =
    localSnapshot && idbSnapshot ? 'merged' : localSnapshot ? 'localStorage' : 'indexedDb';
  this.emit(snapshot);
  return { snapshot, source, healed, quarantined };
}

async commit(mutator: (crdt: ExpeditionCrdt) => void): Promise<ExpeditionCommitResult> {
  const before = new Map(this.crdt.entries().map((entry) => [entry.key, entry]));
  mutator(this.crdt);
  const changed = this.crdt.entries().filter((entry) => {
    const previous = before.get(entry.key);
    return !previous || compareHlc(entry.hlc, previous.hlc) > 0 ||
      entry.deleted !== previous.deleted ||
      stableStringify(entry.value) !== stableStringify(previous.value);
  });
  const delta = changed.length > 0
    ? { schema: 1 as const, replica: this.crdt.replicaId, sequence: ++this.sequence, entries: changed }
    : null;
  const snapshot = this.crdt.snapshot();
  const raw = JSON.stringify(snapshot);
  const wroteLocalStorage = this.writeLocal(raw);
  const wroteIndexedDb = await this.writeIdb(raw);   // failures return false, never throw
  this.emit(snapshot);
  return { snapshot, delta, wroteLocalStorage, wroteIndexedDb };
}
```

### 4.3 Responsive shadcn-inspired HUD

```css
/* src/ui/expeditionHud.css */
.x-hud {
  --x-background: 240 10% 3.9%;
  --x-foreground: 0 0% 98%;
  --x-card: 240 5.9% 10%;
  --x-muted: 240 3.7% 15.9%;
  --x-border: 240 3.7% 15.9%;
  --x-primary: 24 95% 53%;
  --x-radius: 0.65rem;
  position: fixed;
  inset: 0;
  z-index: 60;
  pointer-events: none;
  color: hsl(var(--x-foreground));
  font-family: 'Segoe UI', Roboto, Helvetica, Arial, sans-serif;
  font-size: 12.5px;
  line-height: 1.45;
}

.x-hud-panel {
  position: fixed;
  right: 18px;
  top: 78px;
  width: min(380px, calc(100vw - 36px));
  max-height: calc(100vh - 96px);
  overflow: auto;
  pointer-events: auto;
  background: hsl(var(--x-card));
  border: 1px solid hsl(var(--x-border));
  border-radius: var(--x-radius);
  /* no backdrop-filter: project rule for software WebGL / XR */
}

@media (max-width: 640px) {
  .x-hud-panel {
    left: 8px;
    right: 8px;
    top: auto;
    bottom: 8px;
    width: auto;
    max-height: 62vh;
  }
  .x-hud-toggle { right: 12px; bottom: 12px; }
}
```

```ts
// src/ui/expeditionHud.ts
export interface ExpeditionHudScenario {
  routes: ParetoRouteOption[];
  selectedRouteId: string;
  weights: RouteWeights;
  hjb: HjbControlPolicy;
  hjbRecommendedSpeedKmh: number;
  hjbThermalEnvelopeC: [number, number];
  traffic: MeanFieldTollResult;
  belief: RoadIntelSummary;
  beliefFilter: RoadBeliefFilter;
  summitStages: SummitClimbStage[];
  atmosphere: { preset: AtmospherePreset; description: string };
  routeGraphStats: { nodes: number; edges: number; shortcutLabels: number; bucketCount: number };
  timingsMs: Record<'routerBuild' | 'routerQuery' | 'hjb' | 'traffic' | 'belief' | 'summits', number>;
}
```

HUD shortcuts stay unchanged: `` ` `` toggles the Motorsport Telemetry HUD,
`⇧G` opens the Garage & Route showroom.

## 5. Failure Modes, Fallbacks & Test Invariants

| Failure mode | Symptom | Fallback / guard |
| --- | --- | --- |
| Private mode blocks `localStorage` | `SecurityError` on read | `getLocalStorageMirror()` returns `null`; store runs on IndexedDB alone |
| Quota exceeded | write throws | `writeLocal` / `writeIdb` catch and return `false`; commit reports `wroteX: false` |
| IndexedDB unavailable | `undefined` factory | `createIndexedDbMirror` returns `null`; localStorage remains |
| Corrupt payload | JSON parse or schema mismatch | quarantined under `…:corrupt:<ts>` and removed; the other mirror heals it |
| Two tabs / devices edit offline | divergent saves | HLC + LWW merge; tombstone wins ties |
| Replayed delta | duplicate entries | merge is idempotent |
| Clock goes backwards | HLC monotonicity broken | counter increments while wall time is non-increasing |
| HUD on a phone | horizontal overflow | `min(380px, calc(100vw - 36px))` + mobile sheet media query; `scrollWidth === clientWidth` |
| `backdrop-filter` added | software WebGL slowdown | project rule + CSS review; no occurrence in `index.css` |

```ts
// Vitest contract (mirrors expeditionStore.test.ts)
import { describe, expect, it } from 'vitest';
import {
  ExpeditionCrdt, ExpeditionStore, compareHlc, parseSnapshot, stableStringify,
} from '../src/lib/sync/expeditionStore';

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => { map.set(key, value); },
    removeItem: (key: string) => { map.delete(key); },
    map,
  };
}

describe('HLC ordering', () => {
  it('orders by wall time, counter, then replica', () => {
    expect(compareHlc({ wallMs: 1, counter: 0, replica: 'a' }, { wallMs: 2, counter: 0, replica: 'a' })).toBeLessThan(0);
    expect(compareHlc({ wallMs: 1, counter: 2, replica: 'a' }, { wallMs: 1, counter: 1, replica: 'z' })).toBeGreaterThan(0);
    expect(compareHlc({ wallMs: 1, counter: 1, replica: 'a' }, { wallMs: 1, counter: 1, replica: 'b' })).toBeLessThan(0);
  });
});

describe('CRDT merge', () => {
  it('is commutative, associative and idempotent', () => {
    let clock = 1000;
    const make = (replica: string) => new ExpeditionCrdt(replica, () => clock++);
    const a = make('a'), b = make('b');
    a.set('route', 'kasauli');
    b.set('route', 'shimla');
    b.set('speed', 72);
    const left = new ExpeditionCrdt('c', () => clock++);
    left.merge(a.snapshot()); left.merge(b.snapshot());
    const right = new ExpeditionCrdt('d', () => clock++);
    right.merge(b.snapshot()); right.merge(a.snapshot());
    expect(stableStringify(left.liveValues())).toBe(stableStringify(right.liveValues()));
    const once = stableStringify(left.liveValues());
    left.merge(a.snapshot());
    expect(stableStringify(left.liveValues())).toBe(once);
  });

  it('never resurrects a deleted key on an exact HLC tie', () => {
    const crdt = new ExpeditionCrdt('a', () => 5000);
    crdt.set('fuel', 30);
    crdt.delete('fuel');
    crdt.merge({ schema: 1, replica: 'b', sequence: 1,
      entries: [{ key: 'fuel', value: 30, deleted: false, hlc: { wallMs: 5000, counter: 1, replica: 'a' } }] });
    expect(crdt.get('fuel')).toBeUndefined();
    expect(crdt.has('fuel')).toBe(false);
  });
});

describe('dual-mirror store', () => {
  it('loads, heals and survives a dead mirror', async () => {
    const local = memoryStorage();
    let clock = 10_000;
    const store = new ExpeditionStore({ namespace: 'test', localStorage: local, indexedDb: null, clock: () => clock++ });
    await store.commit((crdt) => { crdt.set('progress', 0.42); });
    const second = new ExpeditionStore({ namespace: 'test', localStorage: local, indexedDb: null, clock: () => clock++ });
    const loaded = await second.load();
    expect(loaded.source).toBe('localStorage');
    expect(loaded.snapshot?.entries.length).toBe(1);
    expect(second.state.get('progress')).toBe(0.42);
  });

  it('quarantines a corrupt payload instead of throwing', async () => {
    const local = memoryStorage();
    local.setItem('test:expedition:v1', '{not json');
    const store = new ExpeditionStore({ namespace: 'test', localStorage: local, indexedDb: null, clock: () => 1 });
    const loaded = await store.load();
    expect(loaded.snapshot).toBeNull();
    expect(loaded.quarantined.length).toBe(1);
    expect([...local.map.keys()].some((key) => key.includes(':corrupt:'))).toBe(true);
  });

  it('exposes a delta and acknowledges it', async () => {
    const store = new ExpeditionStore({ namespace: 'test', localStorage: memoryStorage(), indexedDb: null, clock: () => 1 });
    const committed = await store.commit((crdt) => { crdt.set('a', 1); crdt.set('b', 2); });
    expect(committed.delta?.entries.length).toBe(2);
    const exported = store.exportDelta();
    expect(exported?.entries.length).toBe(2);
    expect(store.acknowledge(exported!.sequence)).toBe(1);
    expect(store.exportDelta()).toBeNull();
  });

  it('rejects a snapshot with a bad schema', () => {
    expect(parseSnapshot('{"schema":2,"replica":"x","entries":[]}')).toBeNull();
    expect(parseSnapshot('null')).toBeNull();
  });
});
```
