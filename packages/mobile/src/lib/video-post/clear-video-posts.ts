import { keptVideos } from './kept-videos';
import { jobStorage, postStorage } from './post-storage';
import { whilePostsRest } from './posts-at-work';
import { forgetAccounts } from './saved-posts';
import { videoParts } from './video-parts';

/**
 * Takes the videos that are still on their way off this phone. `keep` is the account that is signed
 * in by now, if any: its own videos have nothing to do with the one that left.
 */
export function clearVideoPosts(keep: string | null): void {
  for (const owner of jobStorage.owners()) {
    if (owner !== keep) {
      jobStorage.remove(owner);
    }
  }
  whilePostsRest(() => forgetAccounts({ storage: postStorage, files: keptVideos, parts: videoParts }, keep), keep);
}
