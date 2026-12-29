import { useEffect } from 'react';
import { connectEndingScan } from './adapters/ending-scan';
import { connectVideoPosts } from './adapters/video-post';

/**
 * Connects the engines to the task registry for as long as the app runs. Also with the `long-tasks` flag off: the rows
 * are in memory then, nothing shows them and nothing is saved. So a launch with it on has no other code path.
 */
export function LongTaskAdapters() {
  useEffect(() => {
    const leave = [connectVideoPosts(), connectEndingScan()];
    return () => leave.forEach((disconnect) => disconnect());
  }, []);
  return null;
}
