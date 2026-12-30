import { useCallback, useEffect, useState } from 'react';
import { currentArchive } from '../../lib/attempts/use-archive';
import { hapticSelection } from '../../lib/haptics';
import { openAttempts } from '../attempts/open-attempts';
import { logOnClimb, type LoggedClimb } from '../attempts/log-project';
import { openOwnVideos } from '../video-player/open-video';
import { climbVideos, type ClimbVideoList } from './climb-video-list';
import type { PlayOwnLog } from './open-log-videos';
import { useVideosByLog, type VideosByLog } from './use-log-videos';

type OwnLog = { uuid: string; angle: number; is_mirror: boolean };
/** A player that waits for what the server says is posted on its climb. */
type Waiting = { boardName: string; uuid: string; list: ClimbVideoList };

type ClimbLogsToPlay = {
  climb: LoggedClimb;
  /** All of their logs of the climb, at any angle and either way round, in the order of the drawer's own logbook. */
  logs: readonly OwnLog[];
  source: VideosByLog;
  leaveClimb?: (push: () => void) => void;
};

/** For the climb's own drawer: a tap on one of their logs plays all of their videos of that climb, and no other. */
export function usePlayClimbLogs({ climb, logs, source, leaveClimb }: ClimbLogsToPlay): PlayOwnLog {
  const { boardName, layoutId, uuid, name } = climb;
  const [open, setOpen] = useState<Waiting | null>(null);
  const isShown = open !== null && open.uuid === uuid && open.boardName === boardName;
  // The thread of a log lets go of its climb before the player is up. Then the answer is asked for here.
  const kept = useVideosByLog(open?.boardName ?? '', open?.uuid ?? '', open !== null && !isShown);
  const answer = isShown ? source : kept;
  useEffect(() => {
    // The drawer stays under the player, and the answer about posted videos can come after the tap. The list takes
    // only the first.
    if (open && !answer.isComing) {
      open.list.hear(answer);
      setOpen(null);
    }
  }, [open, answer]);
  return useCallback(
    (logUuid, videos) => {
      hapticSelection();
      const archive = currentArchive();
      const seeAttempts = (of: string | null) => {
        const log = logs.find((each) => each.uuid === of) ?? logs.at(0);
        if (!archive || !log) {
          return null;
        }
        const project = logOnClimb({ boardName, layoutId, uuid, name }, { ...log, isMirror: log.is_mirror });
        return () => openAttempts(of === null ? { ...project, tickUuid: null } : project, archive.owner);
      };
      const own = climbVideos({
        archive,
        climb: { boardName, climbUuid: uuid },
        logs: logs.map((log) => log.uuid),
        source,
        tapped: logUuid,
        videos,
        seeAttempts,
      });
      setOpen(source.isComing ? { boardName, uuid, list: own } : null);
      // Only the climb's own drawer has a way out of it to give. The logbook's thread of a log has none.
      openOwnVideos(leaveClimb ? { own, leaveClimb, isFromClimb: true, source: 'climb' } : { own, source: 'logbook' });
    },
    [boardName, layoutId, uuid, name, logs, source, leaveClimb],
  );
}
