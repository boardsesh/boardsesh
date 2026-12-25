import type { ClimbVideoFailure } from './climb-video-requests';
import type { PostFailure } from './video-post';

/** What the server says is wrong with a video, in the queue's words. */
const serverFailures: Partial<Record<string, PostFailure>> = {
  TOO_LONG: 'too-long',
  TOO_LARGE: 'too-large',
  UNREADABLE: 'unreadable',
  NO_VIDEO: 'no-video',
  TIMEOUT: 'timeout',
  EXPIRED: 'expired',
  INTERNAL: 'internal',
} satisfies Record<ClimbVideoFailure, PostFailure>;

/** A later server can have a reason that this app does not know. */
export const whyItFailed = (failure: ClimbVideoFailure | null | undefined): PostFailure =>
  (failure && serverFailures[failure]) ?? 'internal';
