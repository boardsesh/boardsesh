import type { EdgeInsets } from 'react-native-safe-area-context';
import { fitInside, type Rect, type Size } from '../video-compare/stage-layout';

/** Every video posted here is upright, and the page is made for that. */
const UPRIGHT = 9 / 16;
/** Under the video: 44 points for the controls, and a little air. */
const BAR = 56;
const CONTROLS = 44;
/** No wider than the controls are on a phone, or a thumb has to travel on a tablet. */
const WIDEST_BAR = 402;
/** This much black beside the video is room for the rail, and this much for the names as well. */
const RAIL_FITS = 72;
const NAMES_FIT = 280;
export const RAIL_WIDTH = 72;
const WIDEST_NAMES = 420;
const EDGE = 16;
/** How far the last line and the climb's picture stand above the scrubber's line. */
const ABOVE_SCRUBBER = 53;
/**
 * The part of that under the last line where the scrubber doesn't take the finger (`SCRUBBER_ABOVE`). It belongs
 * to the names, because the last line can be a button and Android hears nothing outside the box a button is in.
 */
export const UNDER_NAMES = 19;

type Placed = { left: number; width: number; bottom: number };

export type PageLayout = {
  /** Everything above the bar: the video in the middle, black where there is no video. */
  room: Rect;
  /** The video, inside the room. */
  video: Rect;
  /** Where ✕ and ⋯ start. */
  top: number;
  rail: Placed;
  names: Placed;
  /** The names are on the video, so they need the dark fade behind them. */
  namesOnVideo: boolean;
  bar: { left: number; width: number; top: number; height: number; controlsTop: number };
};

/**
 * Where everything goes on one page. The video is never cropped: it fills the width, and gets smaller only
 * where the screen is too short for it with the bar under it. Then the rail, and after it the names, move
 * into the black beside it. Without a rail the names go on to the other edge, and nothing else moves.
 */
export function pageLayout(screen: Size, insets: EdgeInsets, size: Size | null, hasRail = true): PageLayout {
  const { left } = insets;
  const width = screen.width - left - insets.right;
  const floor = screen.height - insets.bottom - BAR;
  const aspect = size && size.width > 0 && size.height > 0 ? size.width / size.height : UPRIGHT;
  const place = (top: number) => {
    const room = { left, top, width, height: Math.min(floor - top, width / UPRIGHT) };
    const video = fitInside(room, aspect);
    return { room, video, margin: (width - video.width) / 2 };
  };
  // On a short phone the video goes up behind the clock before it gets smaller.
  const highest = Math.max(0, Math.min(insets.top, floor - width / UPRIGHT));
  const onPhone = place(highest);
  const railFits = onPhone.margin >= RAIL_FITS;
  const { room, video, margin } = railFits ? place(insets.top) : onPhone;
  const namesFit = margin >= NAMES_FIT;

  const roomBottom = room.top + room.height;
  const bottom = screen.height - roomBottom + ABOVE_SCRUBBER;
  const videoLeft = left + video.left;
  const videoRight = videoLeft + video.width;
  const railLeft = railFits
    ? videoRight + Math.min(EDGE, (margin - RAIL_WIDTH) / 2)
    : left + width - RAIL_WIDTH - EDGE / 4;
  const names = () => {
    if (namesFit) {
      const beside = Math.min(WIDEST_NAMES, margin - 2 * EDGE);
      return { left: videoLeft - EDGE - beside, width: beside, bottom: bottom - UNDER_NAMES };
    }
    const from = videoLeft + EDGE;
    const until = railFits || !hasRail ? videoRight - EDGE : railLeft - EDGE / 2;
    return { left: from, width: Math.min(WIDEST_NAMES, until - from), bottom: bottom - UNDER_NAMES };
  };
  const barWidth = Math.min(width, railFits ? WIDEST_BAR : Math.max(WIDEST_BAR, video.width));
  const barHeight = screen.height - insets.bottom - roomBottom;
  return {
    room,
    video,
    top: Math.max(insets.top, EDGE / 2) + EDGE / 4,
    rail: { left: railLeft, width: RAIL_WIDTH, bottom },
    names: names(),
    namesOnVideo: !namesFit,
    bar: {
      left: left + (width - barWidth) / 2,
      width: barWidth,
      top: roomBottom,
      height: barHeight,
      controlsTop: Math.min(EDGE, (barHeight - CONTROLS) / 2),
    },
  };
}
