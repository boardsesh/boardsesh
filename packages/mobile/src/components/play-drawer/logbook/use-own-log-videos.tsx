import { useCallback, type ReactNode } from 'react';
import type { LogbookEntry } from '@boardsesh/board-react';
import type { Climb } from '@boardsesh/shared-schema';
import { spacing } from '../../../theme/tokens';
import { useProfile } from '../../../lib/graphql/hooks';
import { logOnClimb } from '../../attempts/log-project';
import { ClimbLogVideos } from '../../climb-videos/ClimbLogVideos';
import { useVideosByLog } from '../../climb-videos/use-log-videos';

export const UNDER_THE_NOTE = { alignSelf: 'flex-start', marginTop: spacing[2] } as const;

/** Draws the videos on each of the climber's own logs of one climb, for the full logbook. */
export function useOwnLogVideos({
  boardName,
  layoutId,
  climb,
  enabled,
  leaveClimb,
  leaveSheet,
}: {
  boardName: string;
  layoutId: number;
  climb: Climb | null;
  enabled: boolean;
  leaveClimb: (push: () => void) => void;
  leaveSheet: (open: () => void) => void;
}): (entry: LogbookEntry) => ReactNode {
  const { data: profile } = useProfile();
  const climberId = profile?.id;
  const uuid = climb?.uuid ?? '';
  const name = climb?.name ?? '';
  const source = useVideosByLog(boardName, uuid, enabled && climb !== null);
  return useCallback(
    (entry) =>
      climberId ? (
        <ClimbLogVideos
          logUuid={entry.uuid}
          climberId={climberId}
          source={source}
          project={logOnClimb({ boardName, layoutId, uuid, name }, { ...entry, isMirror: entry.is_mirror })}
          leaveClimb={leaveClimb}
          leaveSheet={leaveSheet}
          style={UNDER_THE_NOTE}
        />
      ) : null,
    [climberId, source, boardName, layoutId, uuid, name, leaveClimb, leaveSheet],
  );
}
