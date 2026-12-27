/** Milliseconds into the clip as it was picked. */
export type VideoTrim = { startMs: number; endMs: number };

/**
 * Something the editor draws on top of the video, in the order it is drawn. `stickers.ts` has the kinds.
 * `kind` and `version` say how to read `content`, so a reader that doesn't know one can still keep it.
 */
export type VideoLayer = { id: string; kind: string; version: number; content: unknown };

/**
 * How the clip sits in an upright frame. `fill` crops it around the focus, from 0 to 1 of what sticks out, and
 * `zoom` goes in further from there. `fit` shows all of it on black. Only Instagram ever gets that one: Boardsesh
 * fills the frame around the same focus, so both are kept with `fit` too.
 */
export type VideoLayout = {
  fit: 'fill' | 'fit';
  focusX: number;
  focusY: number;
  /** From 1, which is what it is when it isn't there. Apps from before the zoom read the rest and leave it out. */
  zoom?: number;
};

/** Which part of a clip fills an upright frame. What a private clip remembers, because a post always fills it. */
export type VideoCrop = Omit<VideoLayout, 'fit'>;

/** What to do with a picked clip. The clip itself is never changed: this is applied to it later. */
export type VideoEdit = {
  version: 1;
  trim: VideoTrim;
  muted: boolean;
  /** The frame people see before they tap play. Null until the climber picks one: then the server does. */
  coverAtMs: number | null;
  /** Only on the copy for Instagram. Boardsesh always gets the clip without them. */
  layers: readonly VideoLayer[];
  /** Not there until the climber picks one. `layoutOf` decides by the shape of the clip then. */
  layout?: VideoLayout;
};

export type TrimHandle = 'start' | 'end';
/** Everything on the strip a climber can drag. */
export type EditControl = TrimHandle | 'cover';

/** The least that Reels takes. A clip that is shorter by itself is kept whole. */
export const SHORTEST_MS = 3_000;
export const LONGEST_MS = 60_000;
