import { useMemo } from 'react';
import { useLogbook, type LogbookEntry } from '@boardsesh/board-react';
import type { BoardName } from '@boardsesh/shared-schema';
import type { PostedClimb } from '../../lib/video-post/video-post';

/** The newest send at this angle, or null when the logbook has none. */
export function useLoggedSend({ boardName, uuid, angle }: PostedClimb): { tries: number } | null {
  const uuids = useMemo(() => [uuid], [uuid]);
  const { logbook } = useLogbook(boardName as BoardName, uuids);
  return useMemo(() => {
    const newest = logbook
      .filter((entry) => entry.climb_uuid === uuid && entry.angle === angle && entry.is_ascent)
      .reduce<LogbookEntry | null>(
        (found, entry) => (found && Date.parse(found.climbed_at) >= Date.parse(entry.climbed_at) ? found : entry),
        null,
      );
    return newest && { tries: newest.tries };
  }, [logbook, uuid, angle]);
}
