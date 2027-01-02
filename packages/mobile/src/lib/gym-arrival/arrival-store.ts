// What the app last found on opening, and the visit it belongs to. One writer:
// ArrivalRuntime (use-arrival-scan.ts). The card, the switch and Undo read it
// and call `dismissArrival`, and every screen where a climber picks a board
// calls `noteExplicitBoardPick`. Nothing here changes a board.
//
// The visit is kept in MMKV so a ✕ outlives the app being closed. It holds the
// gym's own id and listed position, never where the phone is, and goes at
// sign-out. What was found is memory only: a new launch looks again.

import { useSyncExternalStore } from 'react';
import { createMMKV } from 'react-native-mmkv';
import { gymArrivalFound } from '@boardsesh/analytics';
import { track } from '../analytics';
import type { ArrivalDecision } from './arrival-decision';
import type { ArrivalPlace } from './arrival-place';
import { currentVisit, visitAfterDetection, type ArrivalVisit } from './arrival-visit';

/** A card, a switch or a question, and when it was found. */
export type Arrival = Exclude<ArrivalDecision, { outcome: 'none' }> & { detectedAt: number };

/** How long a finding outlives the opening that made it: the climber may have walked on. */
export const ARRIVAL_MAX_AGE_MS = 5 * 60 * 1000;

type VisitStorage = Pick<ReturnType<typeof createMMKV>, 'getString' | 'set' | 'remove'>;

const STORAGE_ID = 'boardsesh-gym-arrival-v1';
const VISIT_KEY = 'visit';

let storage: VisitStorage | null | undefined;
// Undefined until read. Kept in memory too, so a visit works without storage.
let visit: ArrivalVisit | null | undefined;
let arrival: Arrival | null = null;
let pickedThisOpening = false;
const listeners = new Set<() => void>();

function getStorage(): VisitStorage | null {
  if (storage === undefined) {
    try {
      storage = createMMKV({ id: STORAGE_ID });
    } catch {
      // No native storage (a test, a broken install): the visit lasts one launch.
      storage = null;
    }
  }
  return storage;
}

const isRecord = (candidate: unknown): candidate is Record<string, unknown> =>
  typeof candidate === 'object' && candidate !== null;
const stringOrNull = (candidate: unknown): string | null => (typeof candidate === 'string' ? candidate : null);
const numberOrNull = (candidate: unknown): number | null =>
  typeof candidate === 'number' && Number.isFinite(candidate) ? candidate : null;

function parseVisit(stored: string | undefined): ArrivalVisit | null {
  if (!stored) {
    return null;
  }
  const parsed: unknown = JSON.parse(stored);
  if (!isRecord(parsed) || !isRecord(parsed.place)) {
    return null;
  }
  const lastDetectedAt = numberOrNull(parsed.lastDetectedAt);
  const place: ArrivalPlace = {
    gymUuid: stringOrNull(parsed.place.gymUuid),
    gymName: null,
    boardUuid: stringOrNull(parsed.place.boardUuid),
    latitude: numberOrNull(parsed.place.latitude),
    longitude: numberOrNull(parsed.place.longitude),
  };
  if (lastDetectedAt === null || (place.gymUuid === null && place.boardUuid === null)) {
    return null;
  }
  const { silencedBy } = parsed;
  return {
    place,
    lastDetectedAt,
    silencedBy: silencedBy === 'dismissed' || silencedBy === 'picked' ? silencedBy : null,
    reported: stringOrNull(parsed.reported),
  };
}

function readVisit(): ArrivalVisit | null {
  if (visit === undefined) {
    try {
      visit = parseVisit(getStorage()?.getString(VISIT_KEY));
    } catch {
      visit = null;
    }
  }
  return visit;
}

function writeVisit(next: ArrivalVisit | null): void {
  visit = next;
  try {
    if (next === null) {
      getStorage()?.remove(VISIT_KEY);
    } else {
      // The name is the card's only, and it never leaves memory.
      getStorage()?.set(VISIT_KEY, JSON.stringify({ ...next, place: { ...next.place, gymName: null } }));
    }
  } catch {
    // The visit still holds in memory for this launch.
  }
}

function setArrival(next: Arrival | null): void {
  if (arrival === next) {
    return;
  }
  arrival = next;
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** What the app found for this climber, or null. Read this at a tap. */
export function getArrival(): Arrival | null {
  return arrival;
}

/** The same, for a component to draw. */
export function useArrival(): Arrival | null {
  return useSyncExternalStore(subscribe, getArrival, getArrival);
}

/** The visit still running, for the decision and for what shows only at a gym. */
export function getArrivalVisit(nowMs: number = Date.now()): ArrivalVisit | null {
  return currentVisit(readVisit(), nowMs);
}

/** The climber picked a board themselves since the app opened. */
export function hasPickedThisOpening(): boolean {
  return pickedThisOpening;
}

const boardIdsOf = (found: Exclude<ArrivalDecision, { outcome: 'none' }>): string =>
  (found.outcome === 'switch' ? [found.board] : found.boards).map((board) => board.uuid).join(',');

/** ArrivalRuntime only: what the evidence says now. Carries the visit on, and reports a finding once a visit. */
export function publishArrival(decision: ArrivalDecision, nowMs: number = Date.now()): void {
  const { place } = decision;
  if (place !== null) {
    const carriedOn = visitAfterDetection(readVisit(), place, nowMs);
    // A climber who picked a board before the scan named the gym has said what
    // they want there, for the whole visit.
    const pickedHere = decision.outcome === 'none' && decision.reason === 'picked';
    writeVisit(pickedHere ? { ...carriedOn, silencedBy: carriedOn.silencedBy ?? 'picked' } : carriedOn);
  }
  if (decision.outcome === 'none') {
    setArrival(null);
    return;
  }
  const isUnchanged =
    arrival !== null &&
    arrival.outcome === decision.outcome &&
    arrival.evidence === decision.evidence &&
    arrival.place.gymUuid === decision.place.gymUuid &&
    boardIdsOf(arrival) === boardIdsOf(decision);
  if (!isUnchanged) {
    setArrival({ ...decision, detectedAt: nowMs });
  }
  const finding = `${decision.evidence}:${decision.outcome}`;
  const running = readVisit();
  if (running !== null && running.reported !== finding) {
    writeVisit({ ...running, reported: finding });
    const event = gymArrivalFound({ evidence: decision.evidence, outcome: decision.outcome });
    track(event.name, event.properties);
  }
}

/** ArrivalRuntime only: take the finding down without touching the visit (a board linked, a session started). */
export function withdrawArrival(): void {
  setArrival(null);
}

/** ArrivalRuntime only: the app opened or came back. An old finding goes; a fresh one stays until the scan answers. */
export function beginArrivalOpening(nowMs: number = Date.now()): void {
  pickedThisOpening = false;
  if (arrival !== null && nowMs - arrival.detectedAt > ARRIVAL_MAX_AGE_MS) {
    setArrival(null);
  }
}

function silenceVisit(silencedBy: 'dismissed' | 'picked', nowMs: number): void {
  // The finding's own place, in case the visit ended while the card stood there.
  const place = arrival?.place ?? null;
  const running = place === null ? getArrivalVisit(nowMs) : visitAfterDetection(readVisit(), place, nowMs);
  if (running !== null) {
    writeVisit({ ...running, silencedBy });
  }
  setArrival(null);
}

/** The ✕ on the card, or Undo after a switch: no more card and no switch for this visit. */
export function dismissArrival(nowMs: number = Date.now()): void {
  silenceVisit('dismissed', nowMs);
}

/**
 * The climber chose a board themselves (the picker, the switcher, a board link,
 * Switch on the card). It settles the visit: a scan still running, or the next
 * opening at this gym, must not move them off it.
 */
export function noteExplicitBoardPick(nowMs: number = Date.now()): void {
  pickedThisOpening = true;
  silenceVisit('picked', nowMs);
}

/** Sign-out: nothing found, and nothing said at a gym, belongs to the next account. */
export function clearArrival(): void {
  pickedThisOpening = false;
  writeVisit(null);
  setArrival(null);
}

/** For tests: a cold start, with the storage handle swapped. */
export function resetArrivalStoreForTests(testStorage?: VisitStorage | null): void {
  storage = testStorage;
  visit = undefined;
  arrival = null;
  pickedThisOpening = false;
  listeners.clear();
}
