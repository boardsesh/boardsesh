// The position behind an arrival, for boards with no serial (MoonBoard, and
// boxes that only say what make they are).
//
// Asked at most once a scan, and only with location already allowed: neither the
// permission question nor Android's "turn on location accuracy" dialog can come
// from here. Two things ask for it:
//   - `box`: the scan heard a box with no serial that this phone doesn't know;
//   - `position`: a whole scan named no board. That gives a card at most, so it
//     costs the server one search a visit: an answer is used again until the
//     climber has moved, and where a visit already runs nothing is asked.
//
// What a serial found is published without it, and settles without it too, unless
// a box with no serial was heard as well: where that one is can still turn one
// board into a choice of two. So both steps give up after a few seconds.

import { useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { UserBoard } from '@boardsesh/shared-schema';
import { useIsBoardConfigVisible } from '../../hooks/use-board-visibility';
import { useDeviceLocation, type LocationFix } from '../use-device-location';
import { isUsablePosition, type ArrivalGpsEvidence } from './arrival-decision';
import { gpsEvidenceFrom, metersToListing, requestSurroundings, type SurroundingsAnswer } from './arrival-gyms';
import { SAME_PLACE_METERS } from './arrival-place';
import { getArrivalVisit, noteStillAtVisit } from './arrival-store';
import { VISIT_MAX_GAP_MS } from './arrival-visit';

export type PositionNeed = 'box' | 'position';

/** An answer for a position alone is used again within this distance of where it was asked. */
export const ANSWER_REACH_METERS = 75;

/** How long the phone may take to say where it is, and then the server to say what is there. */
export const POSITION_TIMEOUT_MS = 8_000;
export const SURROUNDINGS_TIMEOUT_MS = 8_000;

type Kept = { fix: LocationFix; answer: SurroundingsAnswer };
/** `position`: what was read, also when nothing was found there. */
type Outcome = { key: string; found: Kept | null; position: LocationFix | null };

export function useArrivalGps({
  userId,
  scanKey,
  need,
  knownBoards,
}: {
  userId: string;
  /** Names the scan. Null asks nothing, and calls off what is under way. */
  scanKey: string | null;
  need: PositionNeed | null;
  knownBoards: readonly UserBoard[];
}): {
  gps: ArrivalGpsEvidence | null;
  /** The position behind it, also when the server didn't answer. Null for one too vague or too old to use. */
  position: LocationFix | null;
  isPending: boolean;
} {
  const queryClient = useQueryClient();
  const isBoardConfigVisible = useIsBoardConfigVisible();
  const { fix, requestIfAllowed } = useDeviceLocation({
    mayShowSettingsDialog: false,
    positionTimeoutMs: POSITION_TIMEOUT_MS,
  });
  const key = scanKey === null || need === null ? null : `${scanKey}:${need}`;

  // A read that came before this scan asked says where the climber was then.
  const [read, setRead] = useState<{ key: string; askedAtMs: number } | null>(null);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const lastSearchRef = useRef<Kept | null>(null);
  const isAnswered = key !== null && outcome?.key === key;

  useEffect(() => {
    if (key === null || isAnswered) {
      return;
    }
    let isWanted = true;
    const nowMs = Date.now();
    const readIsOver = () => {
      if (isWanted) {
        isWanted = false;
        setRead({ key, askedAtMs: nowMs });
      }
    };
    // The read has its own limit, and asking the system whether location is allowed
    // has none. Both of them together get this long.
    const timer = setTimeout(readIsOver, POSITION_TIMEOUT_MS);
    void requestIfAllowed().then(readIsOver);
    return () => {
      clearTimeout(timer);
      isWanted = false;
      // Called off and then asked again, it reads the position again.
      setRead(null);
    };
  }, [key, isAnswered, requestIfAllowed]);

  const isRead = key !== null && read?.key === key;
  const askedAtMs = read?.askedAtMs ?? Number.POSITIVE_INFINITY;
  const isFreshFix = fix !== null && fix.receivedAtMs >= askedAtMs && isUsablePosition(fix);
  const position = isFreshFix ? fix : null;
  useEffect(() => {
    if (key === null || !isRead || isAnswered) {
      return;
    }
    const answerWith = (found: Kept | null) => setOutcome({ key, found, position });
    if (position === null) {
      answerWith(null);
      return;
    }
    if (need === 'position') {
      const nowMs = Date.now();
      const last = lastSearchRef.current;
      if (
        last !== null &&
        nowMs - last.fix.receivedAtMs < VISIT_MAX_GAP_MS &&
        (metersToListing(position, last.fix) ?? Infinity) <= ANSWER_REACH_METERS
      ) {
        answerWith({ fix: position, answer: last.answer });
        return;
      }
      const visit = getArrivalVisit(userId, nowMs);
      if (visit !== null && (metersToListing(position, visit.place) ?? Infinity) <= SAME_PLACE_METERS) {
        noteStillAtVisit(userId, nowMs);
        answerWith(null);
        return;
      }
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
      answerWith(null);
    }, SURROUNDINGS_TIMEOUT_MS);
    requestSurroundings(queryClient, position, controller.signal).then(
      (answer) => {
        if (!controller.signal.aborted) {
          lastSearchRef.current = { fix: position, answer };
          answerWith({ fix: position, answer });
        }
      },
      () => {
        // No signal, or the server is busy: the next scan asks again.
        if (!controller.signal.aborted) {
          answerWith(null);
        }
      },
    );
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [key, need, isRead, isAnswered, position, userId, queryClient]);

  const found = isAnswered ? (outcome?.found ?? null) : null;
  const gps = useMemo(
    () => (found === null ? null : gpsEvidenceFrom(found.answer, found.fix, knownBoards, isBoardConfigVisible)),
    [found, knownBoards, isBoardConfigVisible],
  );
  return { gps, position: isAnswered ? (outcome?.position ?? null) : null, isPending: key !== null && !isAnswered };
}
