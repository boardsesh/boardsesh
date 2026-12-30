import { memo, useCallback, useMemo, useState } from 'react';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import type { GymPickRow } from '@boardsesh/graphql/operations';
import { useClimbsGymPicks, type GymPicksPlace } from '../../../hooks/climbs/use-climbs-gym-picks';
import { useIsOffline } from '../../../hooks/use-is-offline';
import { useViewerUserId } from '../../../hooks/use-viewer-user-id';
import { track } from '../../../lib/analytics';
import { nowMs } from '../../../lib/clock';
import { resolveCompLeadUp } from '../../../lib/comps/comp-lead-up';
import { useCompTimeZone } from '../../../lib/comps/comp-time-zone';
import { useBoardUpcomingCompState } from '../../../lib/comps/use-board-upcoming-comp';
import { useGymCompsEnabled } from '../../../lib/comps/use-gym-comps-enabled';
import { useHomeBoard } from '../../../lib/graphql/hooks/use-home-board';
import { useActiveBoard } from '../../../lib/graphql/use-active-board';
import type { GymNotice } from '../../../lib/gym-notices/gym-notice-requests';
import { useGymNotice } from '../../../lib/gym-notices/use-gym-notice';
import { useGymToday } from '../../../lib/gym-today/use-gym-today';
import { hapticLight } from '../../../lib/haptics';
import { useScopedRouter as useRouter } from '../../../lib/routing/scoped-navigation';
import { useAuth } from '../../../providers/auth-provider';
import { compWatchHref } from '../../comp-climber/comp-watch-route';
import { useGymNoticeActions } from '../../gym-notice/use-gym-notice-actions';
import { gymPageHref } from '../../gym-page/gym-page-route';
import { useGymPageGym } from '../../gym-page/use-gym-page-data';
import { climbedToday } from './climbed-here-today';
import { homeGym, isGymForHome, type HomeGym } from './home-gym';
import { HomeGymSectionView } from './HomeGymSectionView';

const HOME = '/(tabs)/home';
const NO_PICKS: readonly GymPickRow[] = [];

type Target = 'gym' | 'pick' | 'today' | 'comp' | 'noticeReport' | 'noticeRemove';
const tapped = (target: Target) => track(SHARED_EVENTS.HomeSectionTapped, { section: 'gym', target });

/**
 * "At {gym}" (#9611): what goes on at the gym of the board on the board card. A wall with no gym draws
 * nothing and asks nothing. The same signed out, without a signal, and while the card has no board to show.
 */
export const HomeGymSection = memo(function HomeGymSection() {
  const { isAuthenticated } = useAuth();
  const viewerId = useViewerUserId();
  const isOffline = useIsOffline();
  const { board, boards, isResolving } = useHomeBoard();
  // As on the card: a board worked out from theirs could be another than the one they picked.
  const { data: storedBoard, isError } = useActiveBoard();
  const hasFailed = isError && !storedBoard;
  const gym = useMemo(
    () => (isResolving || hasFailed ? null : homeGym(board, boards)),
    [board, boards, hasFailed, isResolving],
  );
  const asks = isAuthenticated && !isOffline;
  // The gym page's own read. The climber's boards don't say whose gym it is, or whether it is on the map.
  const { data: gymDetails } = useGymPageGym(asks && viewerId !== null && gym ? gym.gymUuid : null);
  if (!isAuthenticated || !viewerId || !gym || !isGymForHome(gymDetails, gym.board)) {
    return null;
  }
  return <AtGym key={gym.gymUuid} gym={gym} viewerId={viewerId} />;
});

const AtGym = memo(function AtGym({ gym: { gymUuid, gymName, board }, viewerId }: { gym: HomeGym; viewerId: string }) {
  const router = useRouter();
  const isOffline = useIsOffline();
  const enabled = !isOffline;
  const { notice, settled: noticeIn } = useGymNotice(gymUuid, { enabled, viewerId });
  const { today, settled: todayIn } = useGymToday(gymUuid, { enabled, viewerId });
  const place = useMemo<GymPicksPlace>(() => ({ surface: 'home', returnTo: HOME, enabled }), [enabled]);
  const { picks, visible: hasPicks, pending: picksPending, onOpenPick } = useClimbsGymPicks(board, place);
  const compsOn = useGymCompsEnabled();
  const { upcoming, settled: compIn } = useBoardUpcomingCompState(board.uuid, { enabled: enabled && compsOn });
  const timeZone = useCompTimeZone();
  const comp = resolveCompLeadUp(upcoming, nowMs(), timeZone);
  const climbed = useMemo(() => climbedToday(today), [today]);
  const { onReport, onRemove, sheets } = useGymNoticeActions(gymName);

  // Once, when every part has answered: parts that came in one by one would push the feed down each time.
  const [isRevealed, setRevealed] = useState(false);
  if (!isRevealed && enabled && noticeIn && todayIn && !picksPending && compIn) {
    setRevealed(true);
  }

  const openGymFrom = useCallback(
    (target: 'gym' | 'today') => {
      tapped(target);
      router.push(gymPageHref(gymUuid, 'root', HOME));
    },
    [router, gymUuid],
  );
  const openGym = useCallback(() => {
    hapticLight();
    openGymFrom('gym');
  }, [openGymFrom]);
  // The card has its own haptic.
  const openToday = useCallback(() => openGymFrom('today'), [openGymFrom]);
  const openPick = useCallback(
    (pick: GymPickRow, position: number) => {
      tapped('pick');
      onOpenPick(pick, position);
    },
    [onOpenPick],
  );
  const compUuid = comp?.compUuid;
  const openComp = useCallback(() => {
    if (compUuid) {
      hapticLight();
      tapped('comp');
      router.push(compWatchHref(compUuid, 'root', { boardUuid: board.uuid }));
    }
  }, [router, compUuid, board.uuid]);
  const reportNotice = useCallback(
    (reported: GymNotice) => {
      tapped('noticeReport');
      onReport(reported);
    },
    [onReport],
  );
  const removeNotice = useCallback(
    (removed: GymNotice) => {
      tapped('noticeRemove');
      onRemove(removed);
    },
    [onRemove],
  );

  return (
    <>
      {isRevealed && enabled ? (
        <HomeGymSectionView
          gymName={gymName}
          notice={notice}
          picks={hasPicks ? picks : NO_PICKS}
          today={climbed}
          comp={comp}
          onOpenGym={openGym}
          onOpenToday={openToday}
          onOpenPick={openPick}
          onOpenComp={openComp}
          onReportNotice={reportNotice}
          onRemoveNotice={removeNotice}
        />
      ) : null}
      {sheets}
    </>
  );
});
