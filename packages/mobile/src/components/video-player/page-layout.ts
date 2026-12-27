import type { EdgeInsets } from 'react-native-safe-area-context';
import { fitInside, type Rect, type Size } from '../video-compare/stage-layout';

/** Every video posted here is upright, and the page is made for that. */
const UPRIGHT = 9 / 16;
export const CONTROLS = 44;
export const CONTROLS_GAP = 8;
/** On a screen with black beside the video, the controls stand under it: 44 points and a little air. */
const UNDER_VIDEO = 56;
/** No wider than the controls are on a phone, or a thumb has to travel on a tablet. */
const WIDEST_CONTROLS = 402;
/** On anything narrower the speeds don't fit beside the other buttons, and get a row of their own. */
const ONE_ROW_FITS = 360;
/** This much black beside the video is room for the rail, and this much for the names as well. */
const RAIL_FITS = 72;
const NAMES_FIT = 280;
export const RAIL_WIDTH = 72;
const WIDEST_NAMES = 420;
const EDGE = 16;
/** What a finger has for the line. */
export const SCRUBBER = 44;
/** On a phone the line stands this far above the phone's own strip at the bottom, and takes no finger in it. */
const ABOVE_INSET = 4;
/** Elsewhere the controls start under the line, and it takes a finger down to where they do. */
const INTO_CONTROLS = 10;
/** Under the line there has to be room for the time, also on a phone without that strip. */
const ROOM_FOR_TIME = 28;
/** What a page has under everything else brings some air of its own, and the time goes into that. */
const ABOVE_UNDER = 16;
/** On a phone the controls leave the finger this much over the line, so that it can still get hold of it. */
const LINE_TO_CONTROLS = 22;
/** How far the last line and the climb's picture stand above the scrubber's line, where the controls are under it. */
const ABOVE_LINE = 53;
/** And above the controls, where those stand between them and the line. */
const ABOVE_CONTROLS = 10;
/**
 * The part of that under the last line where nothing else takes the finger. It belongs to the names, because the
 * last line can be a button and Android hears nothing outside the box a button is in.
 */
export const UNDER_NAMES = 19;

type Placed = { left: number; width: number; bottom: number };

export type PageLayout = {
  /** What the video has: it is in the middle of this. */
  room: Rect;
  /** The video, inside the room. */
  video: Rect;
  /** A phone. What the video leaves free shows the video's own still there, and stays black on anything bigger. */
  hasBackdrop: boolean;
  /** Where ✕ and ⋯ start. */
  top: number;
  rail: Placed;
  names: Placed;
  /** The names are on the video, so they need the dark fade behind them. */
  namesOnVideo: boolean;
  /** The line itself, as wide as the room. `SCRUBBER` points from `scrubberTop` take a finger for it. */
  line: number;
  scrubberTop: number;
  /** For the speed and the study row, which stand at the end of it. */
  controls: Rect;
  /** What the page has below all of it. It is as wide as a phone, and on anything bigger as the controls. */
  under: Placed & { height: number };
};

/**
 * Where everything goes on one page. The video is never cropped: it fills the width, and gets smaller only where
 * the screen is too short for it. On a phone the line and the controls float at the bottom of the screen, under the
 * names and the rail. Where the video leaves black beside it, the rail, and after it the names, move into that, and
 * the controls get a strip under the video. Without a rail the names go on to the other edge, and nothing else moves.
 *
 * `under` is the height of what a page has below all that, such as the two answers while sorting. Everything goes up
 * by it, and a phone stays a phone.
 */
export function pageLayout(screen: Size, insets: EdgeInsets, size: Size | null, hasRail = true, under = 0): PageLayout {
  const { left } = insets;
  const width = screen.width - left - insets.right;
  // By the shape of the screen and not of this video, so the controls stand still from one video to the next.
  const uprightWidth = Math.min(width, (screen.height - insets.bottom - UNDER_VIDEO) * UPRIGHT);
  const isPhone = (width - uprightWidth) / 2 < RAIL_FITS;
  /** Where the page ends for everything but `under`. */
  const end = screen.height - insets.bottom - under;
  const floor = end - (isPhone ? 0 : UNDER_VIDEO);
  const aspect = size && size.width > 0 && size.height > 0 ? size.width / size.height : UPRIGHT;
  const place = (top: number) => {
    const room = { left, top, width, height: Math.min(floor - top, width / UPRIGHT) };
    const video = fitInside(room, aspect);
    return { room, video, margin: (width - video.width) / 2 };
  };
  // On a short phone the video goes up behind the clock before it gets smaller.
  const highest = place(Math.max(0, Math.min(insets.top, floor - width / UPRIGHT)));
  const railFits = highest.margin >= RAIL_FITS;
  const { room, video, margin } = railFits ? place(insets.top) : highest;
  const namesFit = margin >= NAMES_FIT;

  const roomBottom = room.top + room.height;
  const floating = () =>
    under > 0 ? end - ABOVE_UNDER : screen.height - Math.max(insets.bottom + ABOVE_INSET, ROOM_FOR_TIME);
  const line = isPhone ? floating() : roomBottom;
  const controls = () => {
    if (isPhone) {
      const height = width < ONE_ROW_FITS ? 2 * CONTROLS + CONTROLS_GAP : CONTROLS;
      return { left: left + EDGE, width: width - 2 * EDGE, top: line - LINE_TO_CONTROLS - height, height };
    }
    const free = end - roomBottom;
    const wide = Math.min(width, WIDEST_CONTROLS);
    const top = roomBottom + Math.min(EDGE, (free - CONTROLS) / 2);
    return { left: left + (width - wide) / 2, width: wide, top, height: CONTROLS };
  };
  const placed = controls();

  const bottom = screen.height - (isPhone ? placed.top - ABOVE_CONTROLS : line - ABOVE_LINE);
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
  return {
    room,
    video,
    hasBackdrop: isPhone,
    top: Math.max(insets.top, EDGE / 2) + EDGE / 4,
    rail: { left: railLeft, width: RAIL_WIDTH, bottom },
    names: names(),
    namesOnVideo: !namesFit,
    line,
    scrubberTop: line + (isPhone ? ABOVE_INSET : INTO_CONTROLS) - SCRUBBER,
    controls: placed,
    under: {
      left: isPhone ? left : placed.left,
      width: isPhone ? width : placed.width,
      bottom: insets.bottom,
      height: under,
    },
  };
}
