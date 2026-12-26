import type { VideoLibrary } from './library-contract';

export * from './library-contract';

/** A browser has no library to link to. */
export const videoLibrary: VideoLibrary | null = null;
