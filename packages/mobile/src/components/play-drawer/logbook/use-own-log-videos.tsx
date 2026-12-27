import { useCallback, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import type { LogbookEntry } from '@boardsesh/board-react';
import type { ClimbTimeline } from '@boardsesh/profile-stats';
import type { Climb } from '@boardsesh/shared-schema';
import { spacing } from '../../../theme/tokens';
import { logClips } from '../../../lib/attempts/log-clips';
import { useProfile } from '../../../lib/graphql/hooks';
import { ClimbLogVideos } from '../../climb-videos/ClimbLogVideos';
import { useVideosByLog } from '../../climb-videos/use-log-videos';
import { usePlayClimbLogs } from '../../climb-videos/use-play-climb-logs';
import { withVideoDays } from './full-logbook-items';

export const UNDER_THE_NOTE = { alignSelf: 'flex-start', marginTop: spacing[2] } as const;

const never = () => () => {};

/**
 * The videos on each of the climber's own logs of one climb, for the full logbook. `openDays` are the days that they
 * opened, with those that have a video on them: a folded day would hide it.
 */
export function useOwnLogVideos({
  boardName,
  layoutId,
  climb,
  timeline,
  openedDays,
  enabled,
  leaveClimb,
  leaveSheet,
}: {
  boardName: string;
  layoutId: number;
  climb: Climb | null;
  timeline: Pick<ClimbTimeline<LogbookEntry>, 'days'>;
  openedDays: ReadonlySet<string>;
  enabled: boolean;
  leaveClimb: (push: () => void) => void;
  leaveSheet: (open: () => void) => void;
}): { renderVideos: (entry: LogbookEntry, about: string) => ReactNode; openDays: ReadonlySet<string> } {
  const { data: profile } = useProfile();
  const climberId = profile?.id;
  const uuid = climb?.uuid ?? '';
  const name = climb?.name ?? '';
  const source = useVideosByLog(boardName, uuid, enabled && climb !== null);
  // One value for the whole library, so this looks again after each change to it.
  const library = useSyncExternalStore(enabled ? logClips.subscribe : never, logClips.postIds, logClips.postIds);
  const { byLog } = source;
  const openDays = useMemo(() => {
    const hasVideo = (log: LogbookEntry) =>
      byLog.has(log.uuid) || (library !== null && logClips.of(log.uuid).length > 0);
    return withVideoDays(timeline.days, openedDays, hasVideo);
  }, [timeline, openedDays, byLog, library]);
  const logs = useMemo(() => timeline.days.flatMap(({ entries }) => entries), [timeline]);
  const playOwn = usePlayClimbLogs({ climb: { boardName, layoutId, uuid, name }, logs, source, leaveClimb });
  const renderVideos = useCallback(
    (entry: LogbookEntry, about: string) =>
      climberId ? (
        <ClimbLogVideos
          logUuid={entry.uuid}
          climberId={climberId}
          source={source}
          playOwn={playOwn}
          leaveClimb={leaveClimb}
          leaveSheet={leaveSheet}
          about={about}
          style={UNDER_THE_NOTE}
        />
      ) : null,
    [climberId, source, playOwn, leaveClimb, leaveSheet],
  );
  return { renderVideos, openDays };
}
