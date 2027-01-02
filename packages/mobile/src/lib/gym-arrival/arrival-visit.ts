// A visit: one stay at a gym, and what the climber said about it. Pure.

import { isSamePlace, type ArrivalPlace } from './arrival-place';

/** A visit ends this long after the gym was last detected. */
export const VISIT_MAX_GAP_MS = 4 * 60 * 60 * 1000;

export type ArrivalVisit = {
  place: ArrivalPlace;
  lastDetectedAt: number;
  /**
   * When the climber was last proven to be here (arrival-presence.ts), or null. A
   * detection alone is no proof: a network's name carries a visit on too.
   */
  provenAt: number | null;
  /**
   * Why this visit gets no more card and no switch: 'dismissed' is the ✕ (or
   * Undo), 'picked' a board the climber chose themselves. Null: nothing said.
   */
  silencedBy: 'dismissed' | 'picked' | null;
  /** The last finding sent to analytics, so a visit of many openings counts once. */
  reported: string | null;
};

/** The visit, or null once it is over. A clock set back ends it too. */
export function currentVisit(visit: ArrivalVisit | null, nowMs: number): ArrivalVisit | null {
  if (visit === null) {
    return null;
  }
  const gapMs = nowMs - visit.lastDetectedAt;
  return gapMs >= 0 && gapMs < VISIT_MAX_GAP_MS ? visit : null;
}

/** This visit is at this gym, proven within the last VISIT_MAX_GAP_MS. What only carries it on doesn't extend that. */
export function isProvenAt(visit: ArrivalVisit | null, gymUuid: string, nowMs: number): boolean {
  if (visit === null || visit.provenAt === null || visit.place.gymUuid !== gymUuid) {
    return false;
  }
  const gapMs = nowMs - visit.provenAt;
  return gapMs >= 0 && gapMs < VISIT_MAX_GAP_MS;
}

/** The visit after a detection at `place`: the same one carried on, or a new one somewhere else. */
export function visitAfterDetection(visit: ArrivalVisit | null, place: ArrivalPlace, nowMs: number): ArrivalVisit {
  const running = currentVisit(visit, nowMs);
  return running !== null && isSamePlace(running.place, place)
    ? { ...running, lastDetectedAt: nowMs }
    : { place, lastDetectedAt: nowMs, provenAt: null, silencedBy: null, reported: null };
}
