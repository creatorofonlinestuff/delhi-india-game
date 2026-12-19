export interface RoadsideSession {
  pitSeconds: number;
  pitComplete: boolean;
  nearMisses: number;
  lastNearMissMs: number;
  nearbyTraffic: Set<number>;
}

export function createRoadsideSession(): RoadsideSession {
  return { pitSeconds: 0, pitComplete: false, nearMisses: 0, lastNearMissMs: -Infinity, nearbyTraffic: new Set() };
}

/** Service requires a stationary vehicle at a marked rest stop for three seconds. */
export function stepPitService(session: RoadsideSession, atStop: boolean, speedKmh: number, dt: number): boolean {
  if (!atStop) {
    session.pitSeconds = 0;
    session.pitComplete = false;
    return false;
  }
  if (Math.abs(speedKmh) > 1) {
    session.pitSeconds = 0;
    return false;
  }
  if (session.pitComplete) return false;
  session.pitSeconds += Math.max(0, Math.min(dt, 0.05));
  if (session.pitSeconds < 3) return false;
  session.pitComplete = true;
  return true;
}

/** Award once when a close pass ends; collisions never earn a bonus. */
export function stepNearMiss(
  session: RoadsideSession,
  traffic: Array<{ id: number; longitudinalM: number; lateralM: number }>,
  speedKmh: number,
  collided: boolean,
  nowMs: number
): number {
  const next = new Set<number>();
  for (const car of traffic) {
    if (Math.abs(car.longitudinalM) < 5 && Math.abs(car.lateralM) < 3.4) next.add(car.id);
  }
  const ended = [...session.nearbyTraffic].some((id) => !next.has(id));
  session.nearbyTraffic = collided ? new Set() : next;
  if (!ended || collided || Math.abs(speedKmh) < 20 || nowMs - session.lastNearMissMs < 1500) return 0;
  session.lastNearMissMs = nowMs;
  session.nearMisses += 1;
  return 50;
}
