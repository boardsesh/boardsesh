import { isVideoCutAvailable } from '../../../modules/video-cut/src';
import type { Archive } from '../../lib/attempts/use-archive';
import { useClimbVideoAccess } from './use-climb-video-access';

export function useCanPostSaved(archive: Archive) {
  const { canWatch, canPost, isAsking } = useClimbVideoAccess();
  if (!archive.current() || !isVideoCutAvailable()) {
    return false;
  }
  return isAsking ? null : canWatch && canPost;
}
