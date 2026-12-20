// The arrival replay (contract slice F): `/logbook-arrival?board=`, opened
// from the push, the landed Home card and the import list. Four pages played
// once; closing it, from any page or by swiping the sheet down, records the
// replay as seen on every install.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { formatBoardDisplayName, toBoardName } from '@boardsesh/board-config';
import { useGradeFormat } from '../../hooks/use-grade-format';
import { useReduceMotion } from '../../hooks/use-reduce-motion';
import { nowMs } from '../../lib/clock';
import { buildArrivalReplay } from '../../lib/logbook-import/arrival-replay-model';
import { useLogbookImportOnboardingEnabled } from '../../lib/logbook-import/logbook-import-flag';
import { useLogbookReplayTracking } from '../../lib/logbook-import/use-logbook-import-analytics';
import { useLogbookArrival, useMarkLogbookArrivalSeen } from '../../lib/logbook-import/use-logbook-imports';
import { useAuth } from '../../providers/auth-provider';
import { useFeatureFlagsResolved } from '../../providers/feature-flags-provider';
import { LogbookArrivalView, type LogbookArrivalStatus } from './LogbookArrivalView';

function closeScreen(): void {
  if (router.canGoBack()) {
    router.back();
  } else {
    router.replace('/');
  }
}

/** The status the frame draws, from the flag, the sign-in and the read. */
export function arrivalStatus(input: {
  flagResolved: boolean;
  enabled: boolean;
  boardKnown: boolean;
  isPending: boolean;
  isError: boolean;
  hasArrival: boolean;
}): LogbookArrivalStatus {
  if (!input.flagResolved) {
    return 'loading';
  }
  if (!input.enabled || !input.boardKnown) {
    return 'empty';
  }
  if (input.isError) {
    return 'error';
  }
  if (input.isPending) {
    return 'loading';
  }
  return input.hasArrival ? 'ready' : 'empty';
}

export function LogbookArrivalScreen() {
  const params = useLocalSearchParams<{ board?: string; source?: string }>();
  const boardName = toBoardName(params.board);
  const boardType = boardName ?? '';
  const flagResolved = useFeatureFlagsResolved();
  const flagOn = useLogbookImportOnboardingEnabled();
  const { isAuthenticated } = useAuth();
  const enabled = flagOn && isAuthenticated;
  const { gradeFormat } = useGradeFormat();
  const reduceMotion = useReduceMotion();
  const arrivalQuery = useLogbookArrival(boardType, { enabled: enabled && boardName !== null });
  const arrival = arrivalQuery.data ?? null;
  const markSeen = useMarkLogbookArrivalSeen();
  const [pageIndex, setPageIndex] = useState(0);

  const pages = useMemo(
    () => (arrival && boardName ? buildArrivalReplay({ arrival, boardName, gradeFormat, nowMs: nowMs() }) : []),
    [arrival, boardName, gradeFormat],
  );
  const status = arrivalStatus({
    flagResolved,
    enabled,
    boardKnown: boardName !== null,
    isPending: arrivalQuery.isPending,
    isError: arrivalQuery.isError && !arrival,
    hasArrival: pages.length > 0,
  });

  // Seen once the replay was on screen, however it closes: Done, the close
  // button, or a swipe down on the sheet (which unmounts without a callback).
  // A replay already seen (opened again from the push) writes nothing.
  const shownBoardRef = useRef<string | null>(null);
  const alreadySeen = Boolean(arrival?.seenAt);
  useEffect(() => {
    if (status === 'ready' && !alreadySeen) {
      shownBoardRef.current = boardType;
    }
  }, [status, boardType, alreadySeen]);
  useEffect(
    () => () => {
      if (shownBoardRef.current) {
        markSeen(shownBoardRef.current);
      }
    },
    [markSeen],
  );

  // `Logbook Replay Closed` on unmount; `?source=` says what opened it.
  const markFinished = useLogbookReplayTracking({
    enabled,
    boardType,
    source: params.source,
    ready: status === 'ready',
    pageCount: pages.length,
    pageIndex,
  });

  const onNext = useCallback(() => {
    if (pageIndex >= pages.length - 1) {
      markFinished();
      closeScreen();
      return;
    }
    setPageIndex(pageIndex + 1);
  }, [markFinished, pageIndex, pages.length]);
  const { refetch } = arrivalQuery;
  const onRetry = useCallback(() => {
    void refetch();
  }, [refetch]);

  return (
    <LogbookArrivalView
      status={status}
      boardType={boardType}
      brand={boardName ? formatBoardDisplayName(boardName) : ''}
      pages={pages}
      pageIndex={Math.min(pageIndex, Math.max(0, pages.length - 1))}
      animate={!reduceMotion}
      onClose={closeScreen}
      onNext={onNext}
      onRetry={onRetry}
    />
  );
}
