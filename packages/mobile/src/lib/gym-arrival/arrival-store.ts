// What the app last found on opening, the visit it belongs to, and the switches
// the climber undid. One writer: ArrivalRuntime (use-arrival-scan.ts). The card,
// the switch and Undo read it and call `dismissArrival`, `markBoundByArrival` or
// `noteArrivalUndone`, and every screen where a climber picks a board calls
// `noteExplicitBoardPick`. Nothing here changes a board (that is apply-arrival.ts).
//
// All of it belongs to one account. Whoever reads says for whom, and gets
// nothing of anybody else's. A sign-out closes the store, since it can overtake a
// scan that is still finishing. The runtime opens it again when it mounts, or
// with the first scan after a new sign-in if it never went away.
//
// The visit and the undone switches are kept in MMKV (arrival-record.ts), so a ✕
// outlives the app being closed. They hold a gym's or a board's id and the
// listed position, never where the phone is, and go at sign-out. What was found
// is memory only: a new launch looks again.

import { useEffect, useReducer, useSyncExternalStore } from 'react';
import { createMMKV } from 'react-native-mmkv';
import type { UserBoard } from '@boardsesh/shared-schema';
import { gymArrivalFound } from '@boardsesh/analytics';
import { track } from '../analytics';
import { getCredentialGeneration } from '../privacy/privacy-cache';
import type { ArrivalDecision } from './arrival-decision';
import { isSamePlace, type ArrivalPlace } from './arrival-place';
import { clearArrivalUndo } from './arrival-undo';
import {
  parseArrivalRecord,
  serializeArrivalRecord,
  withoutPicked,
  withUndone,
  type ArrivalRecord,
  type UndonePair,
} from './arrival-record';
import type { Presence } from './arrival-presence';
import { currentVisit, isProvenAt, visitAfterDetection, type ArrivalVisit } from './arrival-visit';

type Finding = Exclude<ArrivalDecision, { outcome: 'none' }>;

/** A card, a switch or a question, and how far to trust it. */
export type Arrival = Finding & {
  /** Whose app found it. */
  userId: string;
  /** When the scan behind it listened. */
  detectedAt: number;
  /**
   * The scan has listened long enough, and everything it heard has been looked
   * up. Until then a finding may show the card, but nothing may act on its
   * `switch` or `ask`: the climber's own board may be the next one heard.
   */
  settled: boolean;
};

/** How long a finding holds after its scan: the climber may have walked on. */
export const ARRIVAL_MAX_AGE_MS = 5 * 60 * 1000;

type ArrivalStorage = Pick<ReturnType<typeof createMMKV>, 'getString' | 'set' | 'remove'>;

const STORAGE_ID = 'boardsesh-gym-arrival-v1';
const RECORD_KEY = 'record';
const NOTHING_UNDONE: readonly UndonePair[] = [];

let storage: ArrivalStorage | null | undefined;
// Undefined until read. Kept in memory too, so a visit works without storage.
let record: ArrivalRecord | null | undefined;
let arrival: Arrival | null = null;
// The account that may write. Null from a sign-out until ArrivalRuntime opens the store again.
let openFor: string | null = null;
// The credential that sign-out left behind. Null while no sign-out holds the store closed.
let closedAtCredential: number | null = null;
let pickedThisOpening = false;
let opening = 0;
const listeners = new Set<() => void>();
const recordListeners = new Set<() => void>();

function getStorage(): ArrivalStorage | null {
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

function readRecord(): ArrivalRecord | null {
  if (record === undefined) {
    try {
      record = parseArrivalRecord(getStorage()?.getString(RECORD_KEY));
    } catch {
      record = null;
    }
  }
  return record;
}

/** This climber's record, or an empty one: another account's is never carried on. */
function recordOf(userId: string): ArrivalRecord {
  const kept = readRecord();
  return kept?.userId === userId ? kept : { userId, visit: null, undone: NOTHING_UNDONE, boundBoardUuid: null };
}

function writeRecord(next: ArrivalRecord | null): void {
  if (next === record) {
    return;
  }
  record = next;
  try {
    if (next === null) {
      getStorage()?.remove(RECORD_KEY);
    } else {
      getStorage()?.set(RECORD_KEY, serializeArrivalRecord(next));
    }
  } catch {
    // It still holds in memory for this launch.
  }
  for (const listener of recordListeners) {
    listener();
  }
}

/** For use-visited-gym.ts: runs whenever a visit begins, carries on or goes. */
export function subscribeToVisit(listener: () => void): () => void {
  recordListeners.add(listener);
  return () => {
    recordListeners.delete(listener);
  };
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

const isFresh = (found: Arrival, nowMs: number): boolean => {
  const ageMs = nowMs - found.detectedAt;
  return ageMs >= 0 && ageMs <= ARRIVAL_MAX_AGE_MS;
};

/**
 * What the app found for this climber, or null. Read this at a tap. Null too for
 * a finding over ARRIVAL_MAX_AGE_MS old, for another account's, and while nobody
 * knows who the climber is.
 */
export function getArrival(userId: string | null, nowMs: number = Date.now()): Arrival | null {
  return arrival !== null && arrival.userId === userId && isFresh(arrival, nowMs) ? arrival : null;
}

/** The same, for a component to draw. It draws again when the finding gets too old. */
export function useArrival(userId: string | null): Arrival | null {
  const read = () => getArrival(userId);
  const found = useSyncExternalStore(subscribe, read, read);
  const [, drawAgain] = useReducer((count: number) => count + 1, 0);
  const detectedAt = found?.detectedAt ?? null;
  useEffect(() => {
    if (detectedAt === null) {
      return;
    }
    const timer = setTimeout(drawAgain, detectedAt + ARRIVAL_MAX_AGE_MS + 1 - Date.now());
    return () => clearTimeout(timer);
  }, [detectedAt]);
  return found;
}

/** This climber's visit still running, for the decision and for what shows only at a gym. */
export function getArrivalVisit(userId: string | null, nowMs: number = Date.now()): ArrivalVisit | null {
  return userId === null ? null : currentVisit(recordOf(userId).visit, nowMs);
}

/**
 * Whether the climber was proven to be at this gym in the last 15 minutes, which a
 * running visit alone doesn't say. Reads nothing new: false when nobody knows.
 */
export function isShownToBeAt(userId: string, gymUuid: string, nowMs: number = Date.now()): boolean {
  return isProvenAt(getArrivalVisit(userId, nowMs), gymUuid, nowMs);
}

/** The switches this climber has undone. Each gets a card at most from then on. */
export function getUndoneSwitches(userId: string | null): readonly UndonePair[] {
  return userId === null ? NOTHING_UNDONE : recordOf(userId).undone;
}

/** The app put this climber on this board by itself, and they have not picked one since. */
export function isBoundByArrival(userId: string | null, boardUuid: string | null): boolean {
  return userId !== null && boardUuid !== null && recordOf(userId).boundBoardUuid === boardUuid;
}

/** Changes each time the app opens, for what is counted once an opening. */
export const arrivalOpening = (): number => opening;

/** The climber picked a board themselves since the app opened. */
export function hasPickedThisOpening(): boolean {
  return pickedThisOpening;
}

/** The boards a finding is about, the likeliest first. */
export const arrivalBoards = (found: Finding): readonly UserBoard[] =>
  found.outcome === 'switch' ? [found.board] : found.boards;

/** Which boards, as one key. */
export const arrivalBoardIds = (found: Finding): string =>
  arrivalBoards(found)
    .map((board) => board.uuid)
    .join(',');

const isSameArrival = (first: Arrival, second: Arrival): boolean =>
  first.userId === second.userId &&
  first.detectedAt === second.detectedAt &&
  first.settled === second.settled &&
  first.outcome === second.outcome &&
  first.evidence === second.evidence &&
  first.place.gymUuid === second.place.gymUuid &&
  arrivalBoardIds(first) === arrivalBoardIds(second);

/** ArrivalRuntime only, on mount: this climber is signed in, and what is found from now on is theirs. */
export function openArrivalsFor(userId: string): void {
  openFor = userId;
  closedAtCredential = null;
}

/**
 * ArrivalRuntime only, as a new scan starts: open again after a sign-out that a
 * new sign-in overtook, so the runtime never went away. Without a new sign-in it
 * stays closed: `isAuthenticated` holds until the sign-out has finished, and a
 * scan can still start meanwhile. A scan already running never calls this.
 */
export function reopenArrivalsAfterSignIn(userId: string): void {
  if (closedAtCredential !== null && closedAtCredential !== getCredentialGeneration()) {
    openArrivalsFor(userId);
  }
}

/** ArrivalRuntime only: what the evidence says now. Carries the visit on, and reports a finding once a visit. */
export function publishArrival(
  decision: ArrivalDecision,
  { userId, detectedAt, settled }: Pick<Arrival, 'userId' | 'detectedAt' | 'settled'>,
  nowMs: number = Date.now(),
): void {
  if (openFor !== userId) {
    return;
  }
  const { place } = decision;
  const before = recordOf(userId);
  let { visit } = before;
  if (place !== null) {
    visit = visitAfterDetection(visit, place, nowMs);
    // A climber who picked a board before the scan named the gym has said what
    // they want there, for the whole visit.
    if (decision.outcome === 'none' && decision.reason === 'picked') {
      visit = { ...visit, silencedBy: visit.silencedBy ?? 'picked' };
    }
  }
  if (decision.outcome === 'none') {
    if (visit !== before.visit) {
      writeRecord({ ...before, visit });
    }
    setArrival(null);
    return;
  }
  const finding = `${decision.evidence}:${decision.outcome}`;
  const isNews = visit !== null && visit.reported !== finding;
  writeRecord({ ...before, visit: visit === null ? null : { ...visit, reported: finding } });
  const next: Arrival = { ...decision, userId, detectedAt, settled };
  if (arrival === null || !isSameArrival(arrival, next)) {
    setArrival(next);
  }
  if (isNews) {
    const event = gymArrivalFound({ evidence: decision.evidence, outcome: decision.outcome });
    track(event.name, event.properties);
  }
}

/** ArrivalRuntime only: a position says the climber is still where their visit is, so it carries on. */
export function noteStillAtVisit(userId: string, nowMs: number = Date.now()): void {
  const kept = recordOf(userId);
  const visit = currentVisit(kept.visit, nowMs);
  if (openFor === userId && visit !== null) {
    writeRecord({ ...kept, visit: { ...visit, lastDetectedAt: nowMs } });
  }
}

/** ArrivalRuntime only: what the evidence proves about the visit's gym. 'unknown' leaves an earlier proof. `seenAt`: when the scan behind it listened. */
export function notePresence(
  userId: string,
  presence: Presence,
  nowMs: number = Date.now(),
  seenAt: number = nowMs,
): void {
  const kept = recordOf(userId);
  const visit = currentVisit(kept.visit, nowMs);
  if (openFor !== userId || visit === null || presence === 'unknown') {
    return;
  }
  const provenAt = presence === 'here' ? seenAt : null;
  if (provenAt !== visit.provenAt) {
    writeRecord({ ...kept, visit: { ...visit, provenAt } });
  }
}

/** ArrivalRuntime only: a box was just heard that nobody has looked up, or a new scan is due. */
export function unsettleArrival(): void {
  if (arrival?.settled) {
    setArrival({ ...arrival, settled: false });
  }
}

/** ArrivalRuntime only: take the finding down without touching the visit (a board linked, a session started). */
export function withdrawArrival(): void {
  setArrival(null);
}

/**
 * ArrivalRuntime only: the app opened or came back. An old finding goes. A fresh
 * one may keep its card until the scan answers, but nothing may act on it: the
 * climber may have moved meanwhile.
 */
export function beginArrivalOpening(nowMs: number = Date.now()): void {
  opening += 1;
  pickedThisOpening = false;
  if (arrival !== null && !isFresh(arrival, nowMs)) {
    setArrival(null);
  }
  unsettleArrival();
}

function silenceVisit(silencedBy: 'dismissed' | 'picked', nowMs: number): void {
  // The finding's own place, in case the visit ended while the card stood there.
  const kept = arrival === null ? readRecord() : recordOf(arrival.userId);
  if (kept !== null) {
    const visit =
      arrival === null ? currentVisit(kept.visit, nowMs) : visitAfterDetection(kept.visit, arrival.place, nowMs);
    if (visit !== null) {
      writeRecord({ ...kept, visit: { ...visit, silencedBy } });
    }
  }
  setArrival(null);
}

/** The ✕ on the card: no more card and no switch for this visit. */
export function dismissArrival(nowMs: number = Date.now()): void {
  silenceVisit('dismissed', nowMs);
}

/**
 * "Which board?" closed without a pick, which is a no like the ✕, but to what it asked: some time can have passed.
 * False, with nothing changed, once the climber is at another gym or has answered there in some other way.
 */
export function dismissAskedArrival(asked: Arrival, nowMs: number = Date.now()): boolean {
  const visit = getArrivalVisit(asked.userId, nowMs);
  const found = getArrival(asked.userId, nowMs);
  if (found === null && (visit === null || visit.silencedBy !== null)) {
    return false;
  }
  const place = (found ?? visit)?.place;
  if (place === undefined || !isSamePlace(place, asked.place)) {
    return false;
  }
  dismissArrival(nowMs);
  return true;
}

/**
 * The app is about to change the board by itself. Called before the write: what
 * follows or records the active board asks `isBoundByArrival` as soon as it
 * changes. Returns what takes the mark off again when nothing came of the switch.
 */
export function markBoundByArrival({ userId, board }: { userId: string; board: Pick<UserBoard, 'uuid'> }): () => void {
  if (openFor !== userId) {
    return () => undefined;
  }
  const before = recordOf(userId);
  writeRecord({ ...before, boundBoardUuid: board.uuid });
  return () => {
    // Not when a pick has taken it off meanwhile.
    if (isBoundByArrival(userId, board.uuid)) {
      writeRecord({ ...recordOf(userId), boundBoardUuid: before.boundBoardUuid });
    }
  };
}

/**
 * Undo after the app switched. Two things: this visit gets no more card and no
 * switch, and from the next one on this board at this gym gets a card at most,
 * until the climber picks it there themselves. Pass what the switch was made
 * from: by now the store has let the finding go. `boundBefore` is the board they go
 * back to, when a switch had put them on that one too.
 */
export function noteArrivalUndone(
  {
    userId,
    place,
    board,
    boundBefore = null,
  }: { userId: string; place: ArrivalPlace; board: Pick<UserBoard, 'uuid'>; boundBefore?: string | null },
  nowMs: number = Date.now(),
): void {
  if (openFor !== userId) {
    return;
  }
  const kept = recordOf(userId);
  writeRecord({
    ...kept,
    visit: { ...visitAfterDetection(kept.visit, place, nowMs), silencedBy: 'dismissed' },
    undone:
      place.gymUuid === null ? kept.undone : withUndone(kept.undone, { gymUuid: place.gymUuid, boardUuid: board.uuid }),
    boundBoardUuid: boundBefore,
  });
  setArrival(null);
}

/**
 * The climber chose a board themselves (the picker, the switcher, a board link,
 * Switch on the card). It settles the visit: a scan still running, or the next
 * opening at this gym, must not move them off it. It takes back an earlier Undo of
 * a switch to this board, and ends the offer to undo the last switch.
 */
export function noteExplicitBoardPick(board: Pick<UserBoard, 'uuid' | 'gymUuid'>, nowMs: number = Date.now()): void {
  pickedThisOpening = true;
  clearArrivalUndo();
  const kept = readRecord();
  if (kept !== null) {
    const undone = withoutPicked(kept.undone, board);
    if (undone !== kept.undone || kept.boundBoardUuid !== null) {
      writeRecord({ ...kept, undone, boundBoardUuid: null });
    }
  }
  silenceVisit('picked', nowMs);
}

/** Sign-out: nothing found, and nothing said at a gym, belongs to the next account. */
export function clearArrival(): void {
  openFor = null;
  closedAtCredential = getCredentialGeneration();
  pickedThisOpening = false;
  // Also when it couldn't be read: whatever is stored goes.
  record = undefined;
  writeRecord(null);
  setArrival(null);
}

/** For tests: a cold start, with the storage handle swapped. */
export function resetArrivalStoreForTests(testStorage?: ArrivalStorage | null): void {
  storage = testStorage;
  record = undefined;
  arrival = null;
  openFor = null;
  closedAtCredential = null;
  pickedThisOpening = false;
  listeners.clear();
  recordListeners.clear();
}
