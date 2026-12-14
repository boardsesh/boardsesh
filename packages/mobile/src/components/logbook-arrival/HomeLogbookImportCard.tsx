// Home's "Bring your logbook" card (contract slice E): copying while an import
// runs, then the landed card until its replay is seen. Self-contained like
// HomeSupportCard: it subscribes to its own inputs, so mounting it in Home's
// memoised header adds nothing to that header's dependencies.
import { useCallback, useMemo } from 'react';
import { formatBoardDisplayName } from '@boardsesh/board-config';
import { useReduceMotion } from '../../hooks/use-reduce-motion';
import { nowMs } from '../../lib/clock';
import { formatRelativeTime } from '../../lib/format-relative-time';
import { arrivalHeadline } from '../../lib/logbook-import/arrival-replay-model';
import { useLogbookImportOnboardingEnabled } from '../../lib/logbook-import/logbook-import-flag';
import { logbookArrivalCandidates, selectHomeLogbookCard } from '../../lib/logbook-import/logbook-import-state';
import { useLogbookArrivals, useLogbookImports } from '../../lib/logbook-import/use-logbook-imports';
import { getBoardConfigForPlaylist } from '../../lib/playlists/board-details-for-playlist';
import { useScopedRouter as useRouter } from '../../lib/routing/scoped-navigation';
import { useAuth } from '../../providers/auth-provider';
import { useSetting } from '../../settings';
import type { BoardThumbnailBoard } from '../boards/BoardThumbnail';
import { HomeLogbookImportCardView } from './HomeLogbookImportCardView';

/**
 * Flag off, signed out, or switched off in Customize Home: nothing, and no
 * request. Otherwise the import list is read (and polled only while a copy is
 * under way) and the card picks its state from it.
 */
export function HomeLogbookImportCard() {
  const enabled = useLogbookImportOnboardingEnabled();
  const { isAuthenticated } = useAuth();
  const [shown] = useSetting('homeLogbookImportCardShown');
  if (!enabled || !isAuthenticated || !shown) {
    return null;
  }
  return <HomeLogbookImportCardLive />;
}

/** The brand's default board, for the copying card's thumbnail. */
function thumbnailBoard(boardType: string): BoardThumbnailBoard | null {
  const config = getBoardConfigForPlaylist(boardType, null);
  return config
    ? { boardType, layoutId: config.layoutId, sizeId: config.sizeId, setIds: config.setIds.join(',') }
    : null;
}

function HomeLogbookImportCardLive() {
  const router = useRouter();
  const reduceMotion = useReduceMotion();
  // `dataUpdatedAt` moves on every read (the poll while copying, a focus
  // refetch) even when the rows are unchanged, so the clock-based parts (the
  // 30-day window, "Still in the queue", "4 minutes ago") are re-read with it.
  const { rows, dataUpdatedAt } = useLogbookImports({ enabled: true });
  const candidates = useMemo(() => logbookArrivalCandidates(rows, nowMs()), [rows, dataUpdatedAt]);
  const arrivals = useLogbookArrivals(candidates, { enabled: candidates.length > 0 });
  const state = useMemo(() => selectHomeLogbookCard(rows, arrivals, nowMs()), [rows, arrivals, dataUpdatedAt]);
  const boardType = state?.boardType ?? null;
  const board = useMemo(() => (boardType ? thumbnailBoard(boardType) : null), [boardType]);
  const openArrival = useCallback(() => {
    if (boardType) {
      router.push({ pathname: '/logbook-arrival', params: { board: boardType } });
    }
  }, [router, boardType]);

  if (!state) {
    return null;
  }
  const brand = formatBoardDisplayName(state.boardType);
  if (state.kind === 'copying') {
    return (
      <HomeLogbookImportCardView
        kind="copying"
        brand={brand}
        board={board}
        ago={formatRelativeTime(state.startedAt)}
        stale={state.stale}
        animate={!reduceMotion}
      />
    );
  }
  const { arrival } = state;
  return (
    <HomeLogbookImportCardView
      kind="done"
      brand={brand}
      boardType={state.boardType}
      frostClimb={arrival.hardestSend ?? arrival.goToClimb ?? null}
      {...arrivalHeadline(arrival)}
      since={arrival.firstClimbedAt ?? null}
      onPress={openArrival}
    />
  );
}
