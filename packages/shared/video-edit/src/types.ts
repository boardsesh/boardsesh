/** Milliseconds into the clip as it was picked. */
export type VideoTrim = { startMs: number; endMs: number };

/**
 * Something the editor draws on top of the video. The editor brings the kinds; until then every list
 * is empty. `kind` and `version` say how to read `content`, so a reader that doesn't know one can
 * still keep it.
 */
export type VideoLayer = { id: string; kind: string; version: number; content: unknown };

/** What to do with a picked clip. The clip itself is never changed: this is applied to it later. */
export type VideoEdit = {
  version: 1;
  trim: VideoTrim;
  muted: boolean;
  /** The frame people see before they tap play. Null until the climber picks one: then the server does. */
  coverAtMs: number | null;
  layers: readonly VideoLayer[];
};

export type TrimHandle = 'start' | 'end';
/** Everything on the strip a climber can drag. */
export type EditControl = TrimHandle | 'cover';

export const SHORTEST_MS = 1_000;
export const LONGEST_MS = 60_000;
