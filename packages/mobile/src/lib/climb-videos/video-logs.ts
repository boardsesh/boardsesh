import type { ClimbVideoState } from '@boardsesh/graphql/operations/climb-videos';

type Row = { id: string; state: ClimbVideoState; logUuid?: string | null };

/**
 * Which log each video is on, as far as the server told this climber. A log and its videos have one set of likes
 * and one of comments, so whatever this phone remembers about those it keeps under one id: the log's, or the
 * video's own for a video without one.
 */
export function createVideoLogs() {
  const logs = new Map<string, string>();
  return {
    logOf: (videoId: string): string | undefined => logs.get(videoId),
    /** The id that its likes and comments are kept under. A log's own id stays what it is. */
    keyOf: (id: string): string => logs.get(id) ?? id,
    videosOn: (logUuid: string): string[] => [...logs].flatMap(([videoId, log]) => (log === logUuid ? [videoId] : [])),
    /**
     * What a list says. A video that is not up for others has nothing to share, and one whose log this climber may
     * not know (any more) stands on its own. A list that didn't ask says nothing. Returns the ones that joined a log.
     */
    learn(rows: readonly Row[]): { videoId: string; logUuid: string }[] {
      return rows.flatMap(({ id, state, logUuid }) => {
        if (logUuid === undefined) {
          return [];
        }
        if (logUuid === null || state !== 'READY') {
          logs.delete(id);
          return [];
        }
        if (logs.get(id) === logUuid) {
          return [];
        }
        logs.set(id, logUuid);
        return [{ videoId: id, logUuid }];
      });
    },
    /** This climber deleted the log. Its videos stay, on their own. */
    forgetLog(logUuid: string) {
      for (const [videoId, log] of logs) {
        if (log === logUuid) {
          logs.delete(videoId);
        }
      }
    },
    /** For the next account. */
    clear: () => logs.clear(),
  };
}

export const videoLogs = createVideoLogs();
