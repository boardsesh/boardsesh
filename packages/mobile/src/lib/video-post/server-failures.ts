import type { ClimbVideoFailure } from './climb-video-requests';
import type { PostFailure } from './video-post';

/** What the server says is wrong with a video, in the queue's words. */
export const serverFailures: Record<ClimbVideoFailure, PostFailure> = {
  TOO_LONG: 'too-long',
  TOO_LARGE: 'too-large',
  UNREADABLE: 'unreadable',
  NO_VIDEO: 'no-video',
  TIMEOUT: 'timeout',
  EXPIRED: 'expired',
  INTERNAL: 'internal',
};
