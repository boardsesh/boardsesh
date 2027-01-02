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
// Nothing waits for it. What a serial found is published and settles without it.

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

type Kept = { fix: LocationFix; answer: SurroundingsAnswer };
type Outcome = { key: string; found: Kept | null };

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
}): { gps: ArrivalGpsEvidence | null; isPending: boolean } {
  const queryClient = useQueryClient();
  const isBoardConfigVisible = useIsBoardConfigVisible();
  const { fix, requestIfAllowed } = useDeviceLocation({ mayShowSettingsDialog: false });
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
    void requestIfAllowed().then(() => {
      if (isWanted) {
        setRead({ key, askedAtMs: nowMs });
      }
    });
    return () => {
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
    const answerWith = (found: Kept | null) => setOutcome({ key, found });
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
    return () => controller.abort();
  }, [key, need, isRead, isAnswered, position, userId, queryClient]);

  const found = isAnswered ? (outcome?.found ?? null) : null;
  const gps = useMemo(
    () => (found === null ? null : gpsEvidenceFrom(found.answer, found.fix, knownBoards, isBoardConfigVisible)),
    [found, knownBoards, isBoardConfigVisible],
  );
  return { gps, isPending: key !== null && !isAnswered };
}
