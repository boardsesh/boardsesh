import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { hasInstagramShareModule, isInstagramAvailable, isReelVideoAvailable } from '../../lib/instagram-share';
import { canDrawOnVideo } from '../../lib/video-edit/exporter';
import type { ReelState } from '../../lib/video-post/reel-plan';

async function readHandoff(): Promise<ReelState> {
  if (!hasInstagramShareModule() || !canDrawOnVideo()) {
    return 'old-app';
  }
  if (!(await isInstagramAvailable('reel'))) {
    return 'no-instagram';
  }
  return (await isReelVideoAvailable()) ? 'ready' : 'old-app';
}

/** Whether a video can go to Reels from this phone. */
export function useReelHandoff(): ReelState {
  const [handoff, setHandoff] = useState<ReelState>('checking');
  useEffect(() => {
    let here = true;
    const look = () => void readHandoff().then((found) => here && setHandoff(found));
    look();
    // Instagram can be installed, or gone, by the time they are back.
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        look();
      }
    });
    return () => {
      here = false;
      subscription.remove();
    };
  }, []);
  return handoff;
}
