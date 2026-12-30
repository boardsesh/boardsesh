import { useCallback, useRef } from 'react';
import { currentArchive } from '../../lib/attempts/use-archive';
import type { LogVideos } from '../../lib/climb-videos/log-videos';
import { hapticSelection } from '../../lib/haptics';
import { logProject } from '../attempts/log-project';
import { openAttempts } from '../attempts/open-attempts';
import { openOwnVideos } from '../video-player/open-video';
import type { LogbookGroupUnit } from '../you/logbook-list-rows';
import { logbookVideos } from './logbook-video-list';
import type { LogPictures } from './use-log-videos';

export type PlayLogbookRow = (tapped: LogbookGroupUnit, videos: LogVideos) => void;

type LogbookToPlay = {
  rows: readonly LogbookGroupUnit[];
  hasMore: boolean;
  loadMore: () => Promise<{ rows: readonly LogbookGroupUnit[]; hasMore: boolean }>;
  pictures: LogPictures;
};

/** For the climber's own logbook: a tap plays that row, and swipes go on through the logbook. The same function always. */
export function usePlayLogbook(logbook: LogbookToPlay): PlayLogbookRow {
  const latest = useRef(logbook);
  latest.current = logbook;
  return useCallback((tapped, videos) => {
    hapticSelection();
    const archive = currentArchive();
    const seeAttempts = (row: LogbookGroupUnit) => archive && (() => openAttempts(logProject(row), archive.owner));
    const own = logbookVideos({ ...latest.current, owner: archive?.owner ?? null, tapped, videos, seeAttempts });
    if (own.now().pages.length > 0) {
      openOwnVideos({ own, source: 'logbook' });
    }
  }, []);
}
