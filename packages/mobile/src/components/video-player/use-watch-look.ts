import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { createWatchLook, videoWatches } from '../../lib/video-watches/video-watches';
import type { WatchLook } from '../../lib/video-watches/watch-look';

type WatchLookOptions = {
  videoId: string;
  /** The account that opened the player. */
  generation: number;
  /** The page in front of them. */
  isActive: boolean;
  /** False for their own videos, for an admin who checks a report and for one that isn't there for everybody. */
  counts: boolean;
};

/** What the climber sees of the video on this page, for their watch history. The same object for as long as the page is there. */
export function useWatchLook({ videoId, generation, isActive, counts }: WatchLookOptions): WatchLook {
  const [look] = useState(createWatchLook);
  const isWatching = isActive && counts;
  useEffect(() => {
    if (!isWatching) {
      return;
    }
    look.arm(videoId, generation);
    const appState = AppState.addEventListener('change', (next) => {
      // Not `inactive`: that is also a glance at the notifications.
      if (next === 'background') {
        look.end();
        // Now, because the system may never let this app go on.
        videoWatches.flush();
      }
    });
    return () => {
      appState.remove();
      look.disarm();
    };
  }, [look, isWatching, videoId, generation]);
  return look;
}
