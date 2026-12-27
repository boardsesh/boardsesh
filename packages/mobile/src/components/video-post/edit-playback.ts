import type { SharedValue } from 'react-native-reanimated';

/** What the page under a video can do with it while it plays. */
export type EditPlayback = {
  isPlaying: boolean;
  /** Not when this phone can't play the video. It can still be posted. */
  canPlay: boolean;
  playhead: SharedValue<number>;
  toggle: () => void;
  /** In front of the trim is the board before the video, while that shows. */
  look: (atMs: number, isDone: boolean) => void;
  /** Whether a board that goes before the video plays along. */
  showCard: (isOn: boolean) => void;
};
