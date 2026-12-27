// What a comparison looks like as a finished video. The sums are here and not in the native part, so they can
// change without a new build.

import {
  exportKeyframes,
  exportSegments,
  SIDES,
  watermarkStays,
  type FrameRect,
  type LinedUpMove,
  type Side,
  type Timeline,
} from '@boardsesh/video-compare';
import type { PairRequest, PairSide } from '../../../modules/video-cut/src/pair';
import type { ComparedVideo, Comparison } from '../../lib/video-compare/comparison';
import { COPY_MAX_BYTES } from '../../lib/video-post/smaller-copy';
import { isTooLongForReels } from '../../lib/video-post/reel-plan';
import { aspectOf, fillFrame, fitInside, isStacked, stageFrames, type Rect, type Size } from './stage-layout';

/** Raise this when the same comparison would look different, so nobody gets the one from before. */
const VERSION = 1;

export const CANVAS: Size = { width: 1080, height: 1920 };
/** In Split, as tall as the stage on an iPhone, so the crops carry over. The words are above and below it. */
export const SPLIT_STAGE: Rect = { left: 0, top: 300, width: 1080, height: 1260 };
/** 3 points on screen. */
const GAP = 8;
/** The mark's picture in pixels, with room for the shadow around its words. A second line for the handle. */
export const MARK = { width: 216, height: 56, withHandle: 84 };

const WHOLE: FrameRect = { left: 0, top: 0, width: 1, height: 1 };

/** The words are one picture as large as the canvas, the mark is one that is used for all its places. */
export type PlannedPicture = 'words' | 'mark';
type PlannedLayer = Omit<PairRequest['layers'][number], 'imageUri'> & { picture: PlannedPicture };
type PlannedSide = Omit<PairSide, 'sourceUri'> & { side: Side };

export type ExportPlan = Omit<PairRequest, 'sides' | 'layers'> & {
  sides: readonly [PlannedSide, PlannedSide];
  layers: readonly PlannedLayer[];
};

export type ShownComparison = Pick<Comparison, 'id' | 'mode' | 'videos'> & {
  /** The ones on screen: made with how long the videos really are. */
  timeline: Timeline;
  moves: readonly LinedUpMove[];
  /** How strongly the ghost shows, 0 to 1. */
  fade: number;
  hasHandle: boolean;
};

const shareOf = ({ left, top, width, height }: Rect): FrameRect => ({
  left: left / CANVAS.width,
  top: top / CANVAS.height,
  width: width / CANVAS.width,
  height: height / CANVAS.height,
});
const within = (rect: Rect, { left, top }: Rect): Rect => ({ ...rect, left: rect.left + left, top: rect.top + top });

/** Of the video the way it is watched. On screen a crop counts from the left of the one that was flipped. */
function cropOf({ crop, flipped, ...size }: ComparedVideo, frame: Size): FrameRect {
  const whole = fillFrame(frame, aspectOf(size), crop);
  const [width, height] = [frame.width / whole.width, frame.height / whole.height];
  const left = Math.max(0, -whole.left / whole.width);
  return {
    left: flipped ? Math.max(0, 1 - left - width) : left,
    top: Math.max(0, -whole.top / whole.height),
    width,
    height,
  };
}

export function exportPlan({ id, mode, videos, timeline, moves, fade, hasHandle }: ShownComparison): ExportPlan {
  const isGhost = mode === 'ghost';
  const aspects = { a: aspectOf(videos.a), b: aspectOf(videos.b) };
  const stage: Rect = isGhost ? { left: 0, top: 0, ...CANVAS } : SPLIT_STAGE;
  const frames = stageFrames(stage, mode, aspects, GAP);
  const segments = exportSegments(timeline);
  const planned = (side: Side): PlannedSide => {
    const video = videos[side];
    const clip = within(frames[side], stage);
    // In Split a video fills its half around the crop. A ghost shows all of both.
    const shown = isGhost ? within(fitInside(clip, aspects[side]), clip) : clip;
    // The player counts from where a try was trimmed, the file from its start.
    const start = (video.attempt?.startMs ?? 0) / 1000;
    return {
      side,
      crop: isGhost ? WHOLE : cropOf(video, clip),
      frame: shareOf(shown),
      clip: shareOf(clip),
      flipped: video.flipped,
      segments: segments[side].map(({ from, to, ...when }) => ({ ...when, from: from + start, to: to + start })),
      ...(isGhost && side === 'a'
        ? {
            keyframes: exportKeyframes(moves, timeline).map(({ at, x, y, scale, turn }) => ({
              at,
              opacity: Math.min(1, Math.max(0, fade)),
              // On screen it is moved in shares of the frame that both videos are in.
              x: (x * clip.width) / CANVAS.width,
              y: (y * clip.height) / CANVAS.height,
              scale,
              turn,
            })),
          }
        : null),
    };
  };
  const seconds = timeline.total;
  const words: PlannedLayer = {
    picture: 'words',
    centerX: 0.5,
    centerY: 0.5,
    width: 1,
    rotationDegrees: 0,
    startSeconds: 0,
    endSeconds: null,
  };
  const marks = watermarkStays({
    seconds,
    stage: shareOf(isGhost ? frames.b : stage),
    pictureShape: (hasHandle ? MARK.withHandle : MARK.height) / MARK.width,
    frameAspect: CANVAS.width / CANVAS.height,
    seed: id,
  }).map((stay, index, all) => ({
    ...stay,
    picture: 'mark' as const,
    rotationDegrees: 0,
    // Up to the last frame, whatever the phone makes of the length.
    endSeconds: index === all.length - 1 ? null : stay.endSeconds,
  }));
  return {
    ...CANVAS,
    seconds,
    // The climber's own video lies over the other one, as on screen.
    sides: [planned('b'), planned('a')],
    layers: [words, ...marks],
    // One that Reels takes has to fit through an iPhone's clipboard. A longer one goes to Photos or a share sheet.
    ...(isTooLongForReels(seconds * 1000) ? null : { maxBytes: COPY_MAX_BYTES }),
  };
}

/** What the words say. */
export type ExportWords = {
  mode: Comparison['mode'];
  title: string;
  /** Grade and angle, on a line of their own so the grade is never cut. */
  subtitle: string | null;
  names: Record<Side, string>;
  /** One video above the other, so the names are too. */
  isStacked: boolean;
  /** Without its @. */
  handle: string | null;
};

export const areStacked = ({ a, b }: Comparison['videos']) => isStacked({ a: aspectOf(a), b: aspectOf(b) });

/** FNV-1a. */
function hashOf(text: string): string {
  const hash = Array.from(text).reduce(
    (sum, letter) => Math.imul(sum ^ (letter.codePointAt(0) ?? 0), 0x01000193),
    0x811c9dc5,
  );
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/** The same for two exports that would come out the same, and another one after any change. */
export function lookOf(plan: ExportPlan, words: ExportWords, videos: Comparison['videos']): string {
  const sources = SIDES.map((side) => [videos[side].file, videos[side].attempt ?? null]);
  return hashOf(JSON.stringify([VERSION, plan, words, sources]));
}
