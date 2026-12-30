import { canSignPlayback } from './playback-links';
import { isVideoHostingOn } from './worker';

// The switches for videos on a climb (docs/operations/hosted-beta.md#switches). Both are settings
// of the backend, so a change needs a restart. They are the same for everybody. Who may see a
// video, or is stopped from posting, is asked in the database.

/**
 * Watching, liking, and reading and writing comments. Without a key for the links there is
 * nothing to watch, so then it is off too.
 */
export const isWatchingOn = () => isVideoHostingOn() && canSignPlayback();

/**
 * New videos, and going on with one that is halfway. On unless `HOSTED_BETA_POSTING_ENABLED` says
 * something else than `true`: whoever sets it in a hurry wants posting to stop, however they
 * spell it.
 */
export const isPostingOn = () => isVideoHostingOn() && (process.env.HOSTED_BETA_POSTING_ENABLED ?? 'true') === 'true';
