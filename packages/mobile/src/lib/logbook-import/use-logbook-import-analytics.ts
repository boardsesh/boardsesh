// The "Bring your logbook" screens' telemetry as hooks, so each screen adds
// one line and the once-only rules live (and are tested) here.

import { useCallback, useEffect, useRef } from 'react';
import type { LogbookImportCard, LogbookImportCardState } from '@boardsesh/analytics';
import {
  trackLogbookImportCardShown,
  trackLogbookImportOpened,
  trackLogbookReplayClosed,
} from './logbook-import-analytics';

/**
 * `Logbook Import Opened`, once per visit to the import list, as soon as the
 * flag is known to be on. The params are read when it sends: the list's later
 * steps do not change them.
 */
export function useLogbookImportOpenedTracking(
  enabled: boolean,
  entry: string | undefined,
  boardType: string | undefined,
): void {
  const sent = useRef(false);
  useEffect(() => {
    if (!enabled || sent.current) {
      return;
    }
    sent.current = true;
    trackLogbookImportOpened(entry, boardType);
  }, [enabled, entry, boardType]);
}

/** A card's `shown`, once per card, state and board per app launch. Null board: not on screen. */
export function useLogbookImportCardShownTracking(
  card: LogbookImportCard,
  boardType: string | null,
  state: LogbookImportCardState | null = null,
): void {
  useEffect(() => {
    if (boardType) {
      trackLogbookImportCardShown(card, boardType, state);
    }
  }, [card, boardType, state]);
}

type ReplayVisit = {
  enabled: boolean;
  boardType: string;
  source: string | undefined;
  pageCount: number;
  pagesSeen: number;
  finished: boolean;
};

/**
 * `Logbook Replay Closed`, once, when the replay unmounts: Done, the close
 * button and a swipe down all end there. Nothing while the flag is off or the
 * climber is signed out. Returns the call for Done on the last page.
 */
export function useLogbookReplayTracking(input: {
  enabled: boolean;
  boardType: string;
  source: string | undefined;
  ready: boolean;
  pageCount: number;
  pageIndex: number;
}): () => void {
  const { enabled, boardType, source, ready, pageCount, pageIndex } = input;
  const visit = useRef<ReplayVisit>({ enabled, boardType, source, pageCount: 0, pagesSeen: 0, finished: false });
  useEffect(() => {
    const current = visit.current;
    current.enabled = enabled;
    current.boardType = boardType;
    current.source = source;
    if (ready && pageCount > 0) {
      current.pageCount = pageCount;
      current.pagesSeen = Math.max(current.pagesSeen, Math.min(pageIndex, pageCount - 1) + 1);
    }
  }, [enabled, boardType, source, ready, pageCount, pageIndex]);
  useEffect(
    () => () => {
      const { enabled: sendOnClose, ...closed } = visit.current;
      if (sendOnClose) {
        trackLogbookReplayClosed(closed);
      }
    },
    [],
  );
  return useCallback(() => {
    visit.current.finished = true;
  }, []);
}
