import { memo, useMemo } from 'react';
import type { LogbookEntry } from '@boardsesh/board-react';
import { useClimbSettled } from '../../../hooks/use-climb-settled';
import { logOnClimb, type LoggedClimb } from '../../attempts/log-project';
import { ClimbLogVideos } from '../../climb-videos/ClimbLogVideos';
import { useVideosByLog } from '../../climb-videos/use-log-videos';

type OwnLogVideosProps = {
  entry: LogbookEntry;
  climb: LoggedClimb;
  climberId: string;
  leaveClimb?: (push: () => void) => void;
};

/** The videos on the climber's newest log. Asks for nothing until they have stayed on the climb for a moment. */
export const OwnLogVideos = memo(function OwnLogVideos({ entry, climb, climberId, leaveClimb }: OwnLogVideosProps) {
  const { boardName, layoutId, uuid, name } = climb;
  const source = useVideosByLog(boardName, uuid, useClimbSettled(true, uuid));
  const project = useMemo(
    () => logOnClimb({ boardName, layoutId, uuid, name }, { ...entry, isMirror: entry.is_mirror }),
    [boardName, layoutId, uuid, name, entry],
  );
  return (
    <ClimbLogVideos
      logUuid={entry.uuid}
      climberId={climberId}
      source={source}
      project={project}
      leaveClimb={leaveClimb}
    />
  );
});
