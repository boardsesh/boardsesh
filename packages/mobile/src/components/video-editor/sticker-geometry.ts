import { DESIGN_FRAME, LARGEST_SCALE, SMALLEST_SCALE, type StickerPlace } from '@boardsesh/video-edit';
import {
  ghostAfter,
  nudgeGhost,
  type GhostNudge,
  type GhostReach,
  type GhostTouch,
} from '../video-compare/place-ghost';
import type { Size } from '../video-compare/stage-layout';

export type Point = { x: number; y: number };
/** A sticker as the fingers see it, the last one on top. */
export type LaidSticker = { id: string; place: StickerPlace };
/** Every sticker's own size in points of the design frame, by its id. */
export type StickerSizes = Readonly<Record<string, Size>>;
/** What a finger has hold of: a sticker, or the corner that sizes and turns it. */
export type StickerGrab = { id: string; isCorner: boolean };

/** Half of the smallest thing a thumb can hit. */
const HALF_TARGET = 22;
const CORNER_REACH = 28;
/** The line around a chosen sticker stays off it, so nothing is drawn over the climb. */
export const OUTLINE_GAP = 6;
/** The middle of a sticker never leaves the video. */
const REACH: GhostReach = { smallest: SMALLEST_SCALE, largest: LARGEST_SCALE, edge: 0.5 };
const NUDGE = { move: 0.02, size: 1.1, turn: 5 };

/** How many points of the screen one point of the design frame takes. */
export const perDesignPoint = (frame: Size) => {
  'worklet';
  return frame.width / DESIGN_FRAME.width;
};

/** Half of what a sticker takes on the screen, before it is turned. */
function halfOf(frame: Size, { scale }: StickerPlace, size: Size) {
  'worklet';
  const grown = (scale * perDesignPoint(frame)) / 2;
  return { width: size.width * grown, height: size.height * grown };
}

const turned = ({ x, y }: Point, degrees: number): Point => {
  'worklet';
  const radians = (degrees * Math.PI) / 180;
  return { x: x * Math.cos(radians) - y * Math.sin(radians), y: x * Math.sin(radians) + y * Math.cos(radians) };
};

/** Where the corner that sizes and turns a sticker is, in points of the frame. */
export function cornerOf(frame: Size, place: StickerPlace, size: Size): Point {
  'worklet';
  const half = halfOf(frame, place, size);
  const corner = turned({ x: half.width + OUTLINE_GAP, y: half.height + OUTLINE_GAP }, place.turn);
  return { x: place.x * frame.width + corner.x, y: place.y * frame.height + corner.y };
}

function isOn(frame: Size, place: StickerPlace, size: Size, at: Point): boolean {
  'worklet';
  const half = halfOf(frame, place, size);
  const seen = turned({ x: at.x - place.x * frame.width, y: at.y - place.y * frame.height }, -place.turn);
  return (
    Math.abs(seen.x) <= Math.max(half.width + OUTLINE_GAP, HALF_TARGET) &&
    Math.abs(seen.y) <= Math.max(half.height + OUTLINE_GAP, HALF_TARGET)
  );
}

/** What is under a finger. The corner of the chosen sticker goes first, then whatever is drawn on top. */
export function grabAt(
  frame: Size,
  stickers: readonly LaidSticker[],
  sizes: StickerSizes,
  chosen: string | null,
  at: Point,
): StickerGrab | null {
  'worklet';
  for (const { id, place } of stickers) {
    const size = sizes[id];
    if (id === chosen && size) {
      const corner = cornerOf(frame, place, size);
      if (Math.hypot(at.x - corner.x, at.y - corner.y) <= CORNER_REACH) {
        return { id, isCorner: true };
      }
    }
  }
  for (let index = stickers.length - 1; index >= 0; index -= 1) {
    const { id, place } = stickers[index];
    const size = sizes[id];
    if (size && isOn(frame, place, size, at)) {
      return { id, isCorner: false };
    }
  }
  return null;
}

/** Counted from the middle, the way the ghost of Compare tries is. */
const fromMiddle = ({ x, y, scale, turn }: StickerPlace) => {
  'worklet';
  return { x: x - 0.5, y: y - 0.5, scale, turn };
};
const fromCorner = ({ x, y, scale, turn }: StickerPlace): StickerPlace => {
  'worklet';
  return { x: x + 0.5, y: y + 0.5, scale, turn };
};

/** Where a sticker ends up after a drag, pinch and turn that began at `from`. */
export function stickerAfter(frame: Size, from: StickerPlace, touch: GhostTouch): StickerPlace {
  'worklet';
  return fromCorner(ghostAfter({ left: 0, top: 0, ...frame }, fromMiddle(from), touch, REACH));
}

/** What pulling the corner from one spot to another does: it stays under the finger, around the middle. */
export function pulled(frame: Size, { x, y }: StickerPlace, from: Point, to: Point) {
  'worklet';
  const middle = { x: x * frame.width, y: y * frame.height };
  const before = { x: from.x - middle.x, y: from.y - middle.y };
  const after = { x: to.x - middle.x, y: to.y - middle.y };
  const turn = Math.atan2(after.y, after.x) - Math.atan2(before.y, before.x);
  return {
    pinch: Math.hypot(after.x, after.y) / Math.max(1, Math.hypot(before.x, before.y)),
    // The short way round, also where the angle jumps from 180 to -180.
    turned: (Math.atan2(Math.sin(turn), Math.cos(turn)) * 180) / Math.PI,
  };
}

/** The same moves in steps, for climbers who can't drag. */
export const nudgeSticker = (from: StickerPlace, nudge: GhostNudge): StickerPlace =>
  fromCorner(nudgeGhost(fromMiddle(from), nudge, REACH, NUDGE));
