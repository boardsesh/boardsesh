// Where the Boardsesh mark is on a shared comparison. It jumps from corner to corner, so there is no one spot to
// crop off or paint over. All places and sizes are shares of the finished frame.

export type FrameRect = { left: number; top: number; width: number; height: number };
/** The middle of the mark, how wide it is, and from when to when it is there. */
export type WatermarkStay = {
  centerX: number;
  centerY: number;
  width: number;
  startSeconds: number;
  endSeconds: number;
};

export const WATERMARK_STAY_SECONDS = 4;
/** Of the whole frame. */
const WIDTH = 0.2;
/** Of the stage, so that a narrow one keeps its middle third free. */
const MOST_OF_STAGE = 0.27;
/** How far from the edges of the stage. */
const MARGIN = 0.05;
/** A stay shorter than this would only flicker, so the one before it stays. */
const SHORTEST_STAY = 0.5;

const CORNERS = [
  { x: 0, y: 0 },
  { x: 1, y: 1 },
  { x: 1, y: 0 },
  { x: 0, y: 1 },
] as const;

/** Any text to a number that is always the same for it. */
function numberFor(text: string): number {
  return Array.from(text).reduce((sum, letter) => (sum * 31 + (letter.codePointAt(0) ?? 0)) >>> 0, 7);
}

type WatermarkedVideo = {
  seconds: number;
  /** Where the videos are. The mark never leaves it, because black bars come off in one drag. */
  stage: FrameRect;
  /** Height over width of the picture, both in pixels. */
  pictureShape: number;
  /** Width over height of the finished frame. */
  frameAspect: number;
  /** The comparison's id: the same comparison always starts in the same corner. */
  seed: string;
};

/** Every stay of the mark, back to back from the first frame to the last. */
export function watermarkStays({ seconds, stage, pictureShape, frameAspect, seed }: WatermarkedVideo): WatermarkStay[] {
  if (!(seconds > 0)) {
    return [];
  }
  const width = Math.min(WIDTH, stage.width * MOST_OF_STAGE);
  const height = width * pictureShape * frameAspect;
  const first = numberFor(seed) % CORNERS.length;
  const count = Math.max(1, Math.ceil((seconds - SHORTEST_STAY) / WATERMARK_STAY_SECONDS));
  // From the middle of the mark in the first corner to its middle in the last.
  const place = (start: number, whole: number, size: number, corner: 0 | 1) => {
    const inset = whole * MARGIN + size / 2;
    return corner === 0 ? start + inset : start + whole - inset;
  };
  return Array.from({ length: count }, (_, index) => {
    const corner = CORNERS[(first + index) % CORNERS.length];
    return {
      centerX: place(stage.left, stage.width, width, corner.x),
      centerY: place(stage.top, stage.height, height, corner.y),
      width,
      startSeconds: index * WATERMARK_STAY_SECONDS,
      endSeconds: index === count - 1 ? seconds : (index + 1) * WATERMARK_STAY_SECONDS,
    };
  });
}
