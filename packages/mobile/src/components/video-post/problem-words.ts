import type { TFunction } from 'i18next';
import { VideoChanged } from '../../lib/attempts/link-version';
import { LogNotSaved } from '../../lib/video-post/log-not-saved';
import { PostNotQueued } from '../../lib/video-post/post-engine-io';
import type { JobProblem } from '../../lib/video-post/post-jobs';
import type { SkipReason } from '../../lib/video-post/send-batch';
import { NoSmallerCopy } from '../../lib/video-post/smaller-copy';

type VideoWords = TFunction<'video'>;

/** Why one of several sends did not get into the queue. */
export function skipProblem(t: VideoWords, reason: SkipReason): JobProblem {
  if (typeof reason === 'object') {
    return { words: reason.words, canTryAgain: true };
  }
  return {
    // It says yes to another video now, so it needs a look at that one first.
    changed: { words: t('sendBatch.changed'), canTryAgain: false },
    'not-cropped': { words: t('post.notCropped'), canTryAgain: true },
    'phone-full': { words: t('sent.reason.phoneFull'), canTryAgain: true },
    other: { words: t('sendBatch.skipped'), canTryAgain: true },
  }[reason];
}

const WITHOUT_ANOTHER_GO: readonly unknown[] = ['signed-out', 'file-gone', 'too-large', 'not-smaller'];

/** Why one video did not get into the queue. Null for something that nobody expected. */
export function postProblem(t: VideoWords, error: unknown): JobProblem | null {
  if (error instanceof PostNotQueued || error instanceof NoSmallerCopy) {
    const words = {
      'signed-out': t('post.signedOut'),
      'file-gone': t('sent.reason.fileGone'),
      'too-large': t('sent.reason.tooLarge'),
      'phone-full': t('sent.reason.phoneFull'),
      'not-smaller': t('post.notSmaller'),
      'not-cropped': t('post.notCropped'),
      'wrong-length': t('post.failed'),
      'not-copied': t('post.failed'),
    }[error.reason];
    return { words, canTryAgain: !WITHOUT_ANOTHER_GO.includes(error.reason) };
  }
  if (error instanceof VideoChanged) {
    return skipProblem(t, 'changed');
  }
  return error instanceof LogNotSaved ? skipProblem(t, { words: error.words }) : null;
}
