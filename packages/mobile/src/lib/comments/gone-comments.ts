import { useSyncExternalStore } from 'react';
import { createGoneVideos } from '../climb-videos/gone-videos';

/**
 * Comments this climber reported. The server keeps them away from them for good, but a list on this phone can
 * be from before that. The same store as for the videos they reported.
 */
export const goneComments = createGoneVideos();

export const useGoneComments = (): ReadonlySet<string> =>
  useSyncExternalStore(goneComments.subscribe, goneComments.get, goneComments.get);
