import { createContext, useContext } from 'react';
import type { BetaLinkTarget } from '../beta-link/use-beta-link-form';
import type { VideoPostTarget } from './video-post-target';

export type VideoPosting = {
  /** The phone's picker is open, or the video is on its way out of it. */
  picking: boolean;
  /** Straight to the phone's picker, and from there to the Post screen. */
  pick: (target: VideoPostTarget) => void;
  /** Opens the small sheet for a reel that is on Instagram already. */
  addLink: (target: BetaLinkTarget) => void;
};

export const VideoPostingContext = createContext<VideoPosting | null>(null);

/** Null for everyone who can't post a video here. What they see has to stay exactly as it is. */
export const useVideoPosting = () => useContext(VideoPostingContext);
