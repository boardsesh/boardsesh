import { keptVideos } from './kept-videos';
import { whilePostsRest } from './post-engine';
import { postStorage } from './post-storage';
import { videoParts } from './video-parts';

/** Takes every video that is still on its way off this phone, whoever posted it. */
export function clearVideoPosts(): void {
  whilePostsRest(() => {
    // The list goes last: closed in between, the next start finds it and clears up the rest.
    keptVideos.clear();
    videoParts.sweep(() => false);
    postStorage.clear();
  });
}
