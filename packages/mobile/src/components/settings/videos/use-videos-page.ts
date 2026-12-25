import { useCompareTriesOn } from '../../video-compare/use-compare-tries-on';
import { useClimbVideoAccess } from '../../video-post/use-climb-video-access';

/** What this climber can do with videos: compare them, add them to a climb, watch other climbers’. At least one of them. */
export type VideosPage = { compares: boolean; adds: boolean; watches: boolean };

/** Whether Settings › Videos is there. Null without it, undefined while the answer is on its way. */
export function useVideosPage(): VideosPage | null | undefined {
  const compares = useCompareTriesOn();
  const { canPost: adds, canWatch: watches, isAsking } = useClimbVideoAccess();
  if (compares || adds || watches) {
    return { compares: compares === true, adds, watches };
  }
  return compares === undefined || isAsking ? undefined : null;
}
