import { useMemo } from 'react';
import { toBoardName } from '@boardsesh/board-config';
import { useLogbook, type LogbookEntry } from '@boardsesh/board-react';
import { newestLogsFirst } from '../../lib/video-post/log-to-post';

export type ClimbLogs = {
  /** The climber's own logs of the climb that this phone knows of, the newest first. */
  logs: readonly LogbookEntry[];
  /** `ready`: that is all of them. */
  list: 'ready' | 'loading' | 'failed';
  askAgain: () => void;
};

const NOBODY: readonly string[] = [];

/** The logs a video of this climb can go on. Also those that still wait on this phone. */
export function useClimbLogs({ boardName, uuid }: { boardName: string; uuid: string }, enabled = true): ClimbLogs {
  const asked = useMemo(() => (enabled ? [uuid] : [...NOBODY]), [enabled, uuid]);
  const { logbook, fetchedUuids, error, refetch } = useLogbook(toBoardName(boardName), asked);
  const logs = useMemo(
    () => newestLogsFirst(logbook.filter(({ climb_uuid: climbUuid }) => climbUuid === uuid)),
    [logbook, uuid],
  );
  const answer = error ? 'failed' : 'loading';
  return { logs, list: fetchedUuids.has(uuid) ? 'ready' : answer, askAgain: refetch };
}
