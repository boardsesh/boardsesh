import { attemptStorage } from '../../../modules/attempt-storage/src';
import { isVideoCutAvailable } from '../../../modules/video-cut/src';
import type { ReviewClip } from './review';

/** Older builds can open an import without the native reader or cutter. */
export const canFindTries = () =>
  !!attemptStorage?.reviewTurns &&
  !!attemptStorage.reserveEnding &&
  !!attemptStorage.cancelEnding &&
  isVideoCutAvailable();

export const canSplit = ({ durationMs, missing, link, sourceRevision }: ReviewClip) =>
  canFindTries() && durationMs >= 2000 && !missing && (!link || (link === 'here' && !!sourceRevision));
