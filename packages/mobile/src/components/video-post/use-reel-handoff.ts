import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { hasInstagramShareModule, isInstagramAvailable, isReelVideoAvailable } from '../../lib/instagram-share';
import { canDrawOnVideo } from '../../lib/video-edit/exporter';
import { comesBack, type CutterIO } from '../../lib/video-post/cut-again';
import type { ReelState } from '../../lib/video-post/reel-plan';

const screen: CutterIO['app'] = {
  isActive: () => AppState.currentState === 'active',
  subscribe: (changed) => {
    const subscription = AppState.addEventListener('change', changed);
    return () => subscription.remove();
  },
};

/** An export can finish with the phone locked. Opening Instagram has to wait. */
export const waitForReelHandoff = (signal: AbortSignal) => comesBack(screen, signal);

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
