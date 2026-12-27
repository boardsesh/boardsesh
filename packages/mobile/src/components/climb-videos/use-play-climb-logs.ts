import { useCallback, useEffect, useRef } from 'react';
import { currentArchive } from '../../lib/attempts/use-archive';
import { hapticSelection } from '../../lib/haptics';
import { openAttempts } from '../attempts/open-attempts';
import { logOnClimb, type LoggedClimb } from '../attempts/log-project';
import { openOwnVideos } from '../video-player/open-video';
import { climbVideos, type ClimbVideoList } from './climb-video-list';
import type { PlayOwnLog } from './open-log-videos';
import type { VideosByLog } from './use-log-videos';

type OwnLog = { uuid: string; angle: number; is_mirror: boolean };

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
  const open = useRef<{ boardName: string; uuid: string; list: ClimbVideoList } | null>(null);
  useEffect(() => {
    // The drawer stays under the player, and the answer about posted videos can come after the tap.
    const { current } = open;
    if (current?.uuid === uuid && current.boardName === boardName) {
      current.list.hear(source);
    }
  }, [boardName, uuid, source]);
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
      open.current = { boardName, uuid, list: own };
      openOwnVideos({ own, leaveClimb });
    },
    [boardName, layoutId, uuid, name, logs, source, leaveClimb],
  );
}
