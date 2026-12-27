import { attemptStorage } from '../../../modules/attempt-storage/src';
import { isVideoCutAvailable } from '../../../modules/video-cut/src';
import type { ReviewClip } from '../../lib/attempts/review';

/** Whether this phone can look for the tries in a video, and cut them out of it. */
export const canSplit = ({ durationMs, missing, link, sourceRevision }: ReviewClip) =>
  !!attemptStorage?.reviewTurns &&
  !!attemptStorage.reserveEnding &&
  !!attemptStorage.cancelEnding &&
  isVideoCutAvailable() &&
  durationMs >= 2000 &&
  !missing &&
  (!link || (link === 'here' && !!sourceRevision));
