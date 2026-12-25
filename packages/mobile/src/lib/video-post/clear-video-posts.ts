import { keptVideos } from './kept-videos';
import { postStorage } from './post-storage';
import { whilePostsRest } from './posts-at-work';
import { forgetAccounts } from './saved-posts';
import { videoParts } from './video-parts';

/**
 * Takes the videos that are still on their way off this phone. `keep` is the account that is signed
 * in by now, if any: its own videos have nothing to do with the one that left.
 */
export function clearVideoPosts(keep: string | null): void {
  whilePostsRest(() => forgetAccounts({ storage: postStorage, files: keptVideos, parts: videoParts }, keep), keep);
}
