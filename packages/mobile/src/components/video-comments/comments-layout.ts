import type { EdgeInsets } from 'react-native-safe-area-context';
import type { Size } from '../video-compare/stage-layout';
import type { PageLayout } from '../video-player/page-layout';

/** This much black beside the video is room for the comments, with a little air on both sides of the video. */
const BESIDE_FITS = 320;
const WIDEST_BESIDE = 400;
const AIR = 16;
/** Lines that are longer than this are hard to read. */
const WIDEST_BELOW = 640;
const MOST = 0.9;
/** The composer and a comment or two, over the keyboard. */
const ABOVE_KEYBOARD = 300;
/** Between the video and the comments, and under the clock. */
const GAP = 8;
/** A video that is less high than this shows nothing any more, and is gone at the other. */
const TOO_SMALL = 110;
const GONE = 50;
/** Seconds that a finger's speed counts for when it lets go. */
const THROW = 0.12;

export type CommentsLayout = {
  /** The comments stand in the black beside the video, and the video keeps its size. */
  isBeside: boolean;
  left: number;
  width: number;
  /** How high it stands when it opens, and at most. The same beside the video. */
  half: number;
  most: number;
  /** For `moveVideo`. */
  video: { top: number; height: number; safeTop: number; screenHeight: number; aside: number };
};

/** Where the comments go. They never cover the video: it moves aside, or gets smaller above them. */
export function commentsLayout(screen: Size, insets: EdgeInsets, { room, video }: PageLayout): CommentsLayout {
  const free = room.width - video.width - 2 * AIR;
  const isBeside = free >= BESIDE_FITS;
  const width = isBeside ? Math.min(WIDEST_BESIDE, free) : Math.min(WIDEST_BELOW, room.width);
  const left = isBeside ? room.left + room.width - width : room.left + (room.width - width) / 2;
  const most = isBeside ? screen.height : Math.min(screen.height * MOST, screen.height - insets.top - GAP);
  const middle = room.left + video.left + video.width / 2;
  return {
    isBeside,
    left,
    width,
    half: isBeside ? screen.height : screen.height / 2,
    most,
    video: {
      top: room.top + video.top,
      height: video.height,
      safeTop: insets.top + GAP,
      screenHeight: screen.height,
      aside: isBeside ? (room.left + left) / 2 - middle : 0,
    },
  };
}

/** How high it stands once nobody is dragging it. With the keyboard up there has to be something to read above that. */
export const heightOf = ({ half, most }: CommentsLayout, isTall: boolean, keyboard: number): number =>
  isTall ? most : Math.min(most, Math.max(half, keyboard > 0 ? keyboard + ABOVE_KEYBOARD : 0));

export type VideoMove = { x: number; y: number; scale: number; opacity: number };

/** What happens to the video while the comments show `shown` points of themselves. Uncropped at every height. */
export function moveVideo(shown: number, { isBeside, half, video }: CommentsLayout): VideoMove {
  'worklet';
  const share = Math.min(1, Math.max(0, shown / half));
  if (isBeside) {
    return { x: video.aside * share, y: 0, scale: 1, opacity: 1 };
  }
  // On a short phone the video starts behind the clock, and comes out from under it.
  const top = video.top + Math.max(0, video.safeTop - video.top) * share;
  const bottom = Math.min(video.top + video.height, video.screenHeight - shown - GAP * share);
  const height = Math.max(0, bottom - top);
  return {
    x: 0,
    y: (top + bottom) / 2 - (video.top + video.height / 2),
    scale: Math.min(1, height / video.height),
    opacity: Math.min(1, Math.max(0, (height - GONE) / (TOO_SMALL - GONE))),
  };
}

/** Whether there is a video to look at over comments that stand at this height. At 90% there isn't. */
export const isVideoSeen = (height: number, layout: CommentsLayout): boolean =>
  moveVideo(height, layout).opacity >= 0.5;

/** Where a finger leaves it: the nearest of the two heights, or closed. `speed` is in points a second, down is more. */
export function landing(shown: number, speed: number, half: number, most: number): 'closed' | 'half' | 'most' {
  'worklet';
  const thrown = shown - speed * THROW;
  if (thrown < half * 0.6) {
    return 'closed';
  }
  return thrown > (half + most) / 2 ? 'most' : 'half';
}
