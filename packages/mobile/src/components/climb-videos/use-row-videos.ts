import { useCallback, useMemo } from 'react';
import type { LogVideos } from '../../lib/climb-videos/log-videos';
import { logProject } from '../attempts/log-project';
import type { LogbookGroupUnit } from '../you/logbook-list-rows';
import { openLogVideos } from './open-log-videos';
import { useLogVideoWords, type LogVideoWords } from './use-log-video-words';
import { useLogbookRowVideos, type LogPictures } from './use-log-videos';

/** The videos of a logbook row, with what a screen reader says about them and what a tap does. */
export type RowVideos = LogVideoWords & { videos: LogVideos; open: () => void };

/** Null for a log without a video, and then the row is as it always was. */
export function useRowVideos(
  ascent: LogbookGroupUnit,
  { isOwn, pictures, climberId }: { isOwn: boolean; pictures: LogPictures; climberId: string | undefined },
): RowVideos | null {
  const videos = useLogbookRowVideos(ascent, { isOwn, pictures });
  const words = useLogVideoWords();
  const open = useCallback(() => {
    if (videos) {
      openLogVideos(videos, { climberId, project: isOwn ? logProject(ascent) : undefined });
    }
  }, [videos, climberId, isOwn, ascent]);
  return useMemo(() => (videos ? { videos, ...words(videos), open } : null), [videos, words, open]);
}
