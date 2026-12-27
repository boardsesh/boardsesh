import { useArchive } from '../../../lib/attempts/use-archive';
import { useCompareTriesOn } from '../../video-compare/use-compare-tries-on';
import { useClimbVideoAccess } from '../../video-post/use-climb-video-access';

/** The private archive can open Settings even when hosted videos and comparisons are unavailable. */
export type VideosPage = {
  compares: boolean;
  adds: boolean;
  watches: boolean;
  /** Something of theirs can take up room on this phone: private videos, or the copies of a comparison. */
  stores: boolean;
};

/** Whether Settings › Videos is there. Null without it, undefined while the answer is on its way. */
export function useVideosPage(): VideosPage | null | undefined {
  const compares = useCompareTriesOn();
  const { canPost: adds, canWatch: watches, isAsking } = useClimbVideoAccess();
  const archive = useArchive();
  const stores = archive !== null || compares === true;
  if (stores || adds || watches) {
    return { compares: compares === true, adds, watches, stores };
  }
  return compares === undefined || isAsking ? undefined : null;
}
