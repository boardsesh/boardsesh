import { useCompareTriesOn } from '../../video-compare/use-compare-tries-on';
import { useClimbVideoAccess } from '../../video-post/use-climb-video-access';

/** What this climber can do with videos: compare them, add them to a climb, or both. */
export type VideosPage = { compares: boolean; adds: boolean };

/** Whether Settings › Videos is there. Null without it, undefined while the answer is on its way. */
export function useVideosPage(): VideosPage | null | undefined {
  const compares = useCompareTriesOn();
  const { canPost: adds, isAsking } = useClimbVideoAccess();
  if (compares || adds) {
    return { compares: compares === true, adds };
  }
  return compares === undefined || isAsking ? undefined : null;
}
