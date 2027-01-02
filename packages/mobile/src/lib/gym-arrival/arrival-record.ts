// What the phone keeps of one climber's arrivals: the visit, the switches they
// undid, and the board the app put them on. Stamped with whose it is, so a record
// the next account finds is nobody's. Pure: reading and writing it is the store's
// (arrival-store.ts).

import type { UserBoard } from '@boardsesh/shared-schema';
import type { ArrivalPlace } from './arrival-place';
import type { ArrivalVisit } from './arrival-visit';

/** A switch the climber undid: this board, at this gym. */
export type UndonePair = { gymUuid: string; boardUuid: string };

export type ArrivalRecord = {
  userId: string;
  visit: ArrivalVisit | null;
  /** Oldest first. */
  undone: readonly UndonePair[];
  /**
   * The board the app last put them on by itself, until they pick one. They never
   * chose it, so nothing may follow it for them or count it as opened.
   */
  boundBoardUuid: string | null;
};

/** The oldest go beyond this many. */
export const MAX_UNDONE_PAIRS = 50;

const isPair = (pair: UndonePair, gymUuid: string | null, boardUuid: string): boolean =>
  pair.gymUuid === gymUuid && pair.boardUuid === boardUuid;

export function isUndone(
  undone: readonly UndonePair[],
  place: Pick<ArrivalPlace, 'gymUuid'>,
  board: Pick<UserBoard, 'uuid'>,
): boolean {
  return undone.some((pair) => isPair(pair, place.gymUuid, board.uuid));
}

export function withUndone(undone: readonly UndonePair[], { gymUuid, boardUuid }: UndonePair): UndonePair[] {
  return [...undone.filter((pair) => !isPair(pair, gymUuid, boardUuid)), { gymUuid, boardUuid }].slice(
    -MAX_UNDONE_PAIRS,
  );
}

/**
 * The climber picked this board themselves. A board hangs at one gym, so a copy
 * of it that doesn't say which (the trimmed one of a cold start) clears it too.
 */
export function withoutPicked(
  undone: readonly UndonePair[],
  board: Pick<UserBoard, 'uuid' | 'gymUuid'>,
): readonly UndonePair[] {
  const isPicked = (pair: UndonePair) => isPair(pair, board.gymUuid ? board.gymUuid : pair.gymUuid, board.uuid);
  return undone.some(isPicked) ? undone.filter((pair) => !isPicked(pair)) : undone;
}

const isRecord = (candidate: unknown): candidate is Record<string, unknown> =>
  typeof candidate === 'object' && candidate !== null;
const stringOrNull = (candidate: unknown): string | null => (typeof candidate === 'string' ? candidate : null);
const numberOrNull = (candidate: unknown): number | null =>
  typeof candidate === 'number' && Number.isFinite(candidate) ? candidate : null;

function parseVisit(stored: unknown): ArrivalVisit | null {
  if (!isRecord(stored) || !isRecord(stored.place)) {
    return null;
  }
  const lastDetectedAt = numberOrNull(stored.lastDetectedAt);
  const place: ArrivalPlace = {
    gymUuid: stringOrNull(stored.place.gymUuid),
    gymName: null,
    boardUuid: stringOrNull(stored.place.boardUuid),
    latitude: numberOrNull(stored.place.latitude),
    longitude: numberOrNull(stored.place.longitude),
  };
  if (lastDetectedAt === null || (place.gymUuid === null && place.boardUuid === null)) {
    return null;
  }
  const { silencedBy } = stored;
  return {
    place,
    lastDetectedAt,
    provenAt: numberOrNull(stored.provenAt),
    silencedBy: silencedBy === 'dismissed' || silencedBy === 'picked' ? silencedBy : null,
    reported: stringOrNull(stored.reported),
  };
}

function parseUndone(stored: unknown): UndonePair[] {
  if (!Array.isArray(stored)) {
    return [];
  }
  return stored
    .flatMap((pair: unknown) => {
      const gymUuid = isRecord(pair) ? stringOrNull(pair.gymUuid) : null;
      const boardUuid = isRecord(pair) ? stringOrNull(pair.boardUuid) : null;
      return gymUuid !== null && boardUuid !== null ? [{ gymUuid, boardUuid }] : [];
    })
    .slice(-MAX_UNDONE_PAIRS);
}

/** Null for nothing stored, for something else, and for a record that doesn't say whose it is. */
export function parseArrivalRecord(stored: string | undefined): ArrivalRecord | null {
  if (!stored) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(stored);
    const userId = isRecord(parsed) ? stringOrNull(parsed.userId) : null;
    return isRecord(parsed) && userId !== null
      ? {
          userId,
          visit: parseVisit(parsed.visit),
          undone: parseUndone(parsed.undone),
          boundBoardUuid: stringOrNull(parsed.boundBoardUuid),
        }
      : null;
  } catch {
    return null;
  }
}

/** Without the gym's name: that is the card's only, and never leaves memory. */
export function serializeArrivalRecord({ userId, visit, undone, boundBoardUuid }: ArrivalRecord): string {
  return JSON.stringify({
    userId,
    visit: visit === null ? null : { ...visit, place: { ...visit.place, gymName: null } },
    undone,
    boundBoardUuid,
  });
}
