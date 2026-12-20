// Home's "Bring your logbook" card (contract slice E): copying while an import
// runs, then the landed card until its replay is seen. One of Home's notices
// (lib/home-notices.ts), which draw one at a time and this one first: the
// decision is `useHomeLogbookImportNotice`, read by HomeNotices, and the card
// mounts only when it wins. It records nothing for being shown: only closing
// the replay marks an arrival seen.
import { memo, useCallback, useMemo } from 'react';
import { formatBoardDisplayName } from '@boardsesh/board-config';
import { useReduceMotion } from '../../hooks/use-reduce-motion';
import type { BoardArtReadiness } from '../../lib/board-render/ready-board-art';
import { nowMs } from '../../lib/clock';
import { formatRelativeTime } from '../../lib/format-relative-time';
import { HIDDEN_NOTICE, WAITING_NOTICE, type HomeNoticeDecision } from '../../lib/home-notices';
import { arrivalHeadline } from '../../lib/logbook-import/arrival-replay-model';
import { useLogbookImportOnboardingEnabled } from '../../lib/logbook-import/logbook-import-flag';
import {
  logbookArrivalCandidates,
  selectHomeLogbookCard,
  type HomeLogbookCardState,
} from '../../lib/logbook-import/logbook-import-state';
import { trackLogbookImportCardTapped } from '../../lib/logbook-import/logbook-import-analytics';
import { useLogbookImportCardShownTracking } from '../../lib/logbook-import/use-logbook-import-analytics';
import { useLogbookArrivals, useLogbookImports } from '../../lib/logbook-import/use-logbook-imports';
import { getBoardConfigForPlaylist } from '../../lib/playlists/board-details-for-playlist';
import { useScopedRouter as useRouter } from '../../lib/routing/scoped-navigation';
import { useAuth } from '../../providers/auth-provider';
import { useSetting } from '../../settings';
import type { BoardThumbnailBoard } from '../boards/BoardThumbnail';
import { HomeLogbookImportCardView } from './HomeLogbookImportCardView';

const NO_CANDIDATES: string[] = [];

/**
 * Which card the import would draw. Flag off, signed out, or switched off in
 * Customize Home: hidden, and no request. Otherwise the import list is read
 * (and polled only while a copy is under way) and the card picks its state
 * from it. It waits while the list, or a landed brand's arrival, is first read,
 * so the notices under it do not draw for a moment and then make way.
 */
export function useHomeLogbookImportNotice(): HomeNoticeDecision<HomeLogbookCardState> {
  const enabled = useLogbookImportOnboardingEnabled();
  const { isAuthenticated } = useAuth();
  const [shown] = useSetting('homeLogbookImportCardShown');
  const live = enabled && isAuthenticated && shown;
  // `dataUpdatedAt` moves on every read (the poll while copying, a focus
  // refetch) even when the rows are unchanged, so the clock-based parts (the
  // 30-day window, "Still in the queue", "4 minutes ago") are re-read with it.
  const imports = useLogbookImports({ enabled: live });
  const { rows, dataUpdatedAt } = imports;
  const candidates = useMemo(
    () => (live ? logbookArrivalCandidates(rows, nowMs()) : NO_CANDIDATES),
    [live, rows, dataUpdatedAt],
  );
  const arrivals = useLogbookArrivals(candidates, { enabled: live && candidates.length > 0 });
  const state = useMemo(
    () => (live ? selectHomeLogbookCard(rows, arrivals.arrivals, nowMs()) : null),
    [live, rows, arrivals.arrivals, dataUpdatedAt],
  );
  const waiting = live && state === null && (imports.isLoading || arrivals.loading);
  return useMemo<HomeNoticeDecision<HomeLogbookCardState>>(() => {
    if (state) {
      return { status: 'show', notice: state };
    }
    return waiting ? WAITING_NOTICE : HIDDEN_NOTICE;
  }, [state, waiting]);
}

/** The brand's default board, for the copying card's thumbnail. */
function thumbnailBoard(boardType: string): BoardThumbnailBoard | null {
  const config = getBoardConfigForPlaylist(boardType, null);
  return config
    ? { boardType, layoutId: config.layoutId, sizeId: config.sizeId, setIds: config.setIds.join(',') }
    : null;
}

export type HomeLogbookImportCardProps = {
  state: HomeLogbookCardState;
  /** For captures: the copying card's thumbnail has drawn (or failed). */
  onArtReadinessChange?: (readiness: BoardArtReadiness) => void;
};

export const HomeLogbookImportCard = memo(function HomeLogbookImportCard({
  state,
  onArtReadinessChange,
}: HomeLogbookImportCardProps) {
  const router = useRouter();
  const reduceMotion = useReduceMotion();
  const boardType = state.boardType;
  // Counted here, where the card draws: a notice Home weighed but did not show
  // is not an impression.
  useLogbookImportCardShownTracking('home', boardType, state.kind);
  const board = useMemo(() => thumbnailBoard(boardType), [boardType]);
  const openArrival = useCallback(() => {
    trackLogbookImportCardTapped('home', boardType, 'done');
    router.push({ pathname: '/logbook-arrival', params: { board: boardType, source: 'home_card' } });
  }, [router, boardType]);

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
        onArtReadinessChange={onArtReadinessChange}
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
});
