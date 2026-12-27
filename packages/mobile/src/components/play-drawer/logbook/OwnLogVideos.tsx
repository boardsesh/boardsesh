import { memo } from 'react';
import type { LogbookEntry } from '@boardsesh/board-react';
import { useClimbSettled } from '../../../hooks/use-climb-settled';
import type { LoggedClimb } from '../../attempts/log-project';
import { ClimbLogVideos } from '../../climb-videos/ClimbLogVideos';
import { useClimbLogs } from '../../climb-videos/use-climb-logs';
import { useVideosByLog } from '../../climb-videos/use-log-videos';
import { usePlayClimbLogs } from '../../climb-videos/use-play-climb-logs';

type OwnLogVideosProps = {
  entry: LogbookEntry;
  climb: LoggedClimb;
  climberId: string;
  leaveClimb?: (push: () => void) => void;
};

/** The videos on the climber's newest log. Asks for nothing until they have stayed on the climb for a moment. */
export const OwnLogVideos = memo(function OwnLogVideos({ entry, climb, climberId, leaveClimb }: OwnLogVideosProps) {
  const { boardName, uuid } = climb;
  const isSettled = useClimbSettled(true, uuid);
  const source = useVideosByLog(boardName, uuid, isSettled);
  const { logs } = useClimbLogs(climb, isSettled);
  const playOwn = usePlayClimbLogs({ climb, logs, source, leaveClimb });
  return (
    <ClimbLogVideos
      logUuid={entry.uuid}
      climberId={climberId}
      source={source}
      playOwn={playOwn}
      leaveClimb={leaveClimb}
    />
  );
});
