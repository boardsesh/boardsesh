import { LONGEST_MS, SHORTEST_MS, type EditControl, type TrimHandle, type VideoEdit, type VideoTrim } from './types';

const clamp = (value: number, lowest: number, highest: number) => Math.min(Math.max(value, lowest), highest);

/** The picker can report a fraction. Rounded down, so the end of a trim is never past the last frame. */
const wholeLength = (clipMs: number) => Math.max(0, Math.floor(clipMs));

/** A clip under three seconds is kept whole. */
const shortestFor = (length: number) => Math.min(SHORTEST_MS, length);

export const trimLength = ({ trim }: Pick<VideoEdit, 'trim'>): number => trim.endMs - trim.startMs;

/**
 * Where a picked clip starts: all of it, or the last 60 seconds of a longer one, because the send is at the end.
 * Without its sound, wherever it came from: a gym is full of people talking.
 */
export function defaultEdit(clipMs: number): VideoEdit {
  const endMs = wholeLength(clipMs);
  return {
    version: 1,
    trim: { startMs: Math.max(0, endMs - LONGEST_MS), endMs },
    muted: true,
    coverAtMs: null,
    layers: [],
  };
}

/** The frame to show as the cover: the one the climber picked, or the middle of what is kept. */
export const coverTime = ({ trim, coverAtMs }: Pick<VideoEdit, 'trim' | 'coverAtMs'>): number =>
  coverAtMs ?? Math.round((trim.startMs + trim.endMs) / 2);

function withTrim(edit: VideoEdit, trim: VideoTrim): VideoEdit {
  if (trim.startMs === edit.trim.startMs && trim.endMs === edit.trim.endMs) {
    return edit;
  }
  const coverAtMs = edit.coverAtMs === null ? null : clamp(edit.coverAtMs, trim.startMs, trim.endMs);
  return { ...edit, trim, coverAtMs };
}

/**
 * Drags one end of the trim. It stops three seconds short of the other end and at the ends of the clip.
 * Only hosted posts limit a cut to 60 seconds. Private edits may keep the whole clip.
 */
export function moveTrim(
  edit: VideoEdit,
  clipMs: number,
  handle: TrimHandle,
  toMs: number,
  maxDuration = LONGEST_MS,
): VideoEdit {
  const { startMs, endMs } = edit.trim;
  const [lowest, highest] = reach(edit, clipMs, handle);
  const to = clamp(Math.round(toMs), lowest, highest);
  return handle === 'start'
    ? withTrim(edit, { startMs: to, endMs: Math.min(endMs, to + maxDuration) })
    : withTrim(edit, { startMs: Math.max(startMs, to - maxDuration), endMs: to });
}

/** Picks the cover: always a frame of what is kept. */
export function moveCover(edit: VideoEdit, toMs: number): VideoEdit {
  const coverAtMs = clamp(Math.round(toMs), edit.trim.startMs, edit.trim.endMs);
  return coverAtMs === edit.coverAtMs ? edit : { ...edit, coverAtMs };
}

/**
 * The edit for a copy that holds only what this one keeps, and is `copyMs` long: all of the copy, with the
 * cover on the same picture. Stickers stay as they are. They show at the start or at the end of what is
 * kept, or all along, and never name a moment of the clip.
 */
export function editOfCut(edit: VideoEdit, copyMs: number): VideoEdit {
  // An exact cut of 60 seconds can measure a frame more.
  const endMs = Math.min(wholeLength(copyMs), LONGEST_MS);
  const coverAtMs = edit.coverAtMs === null ? null : clamp(edit.coverAtMs - edit.trim.startMs, 0, endMs);
  return { ...edit, trim: { startMs: 0, endMs }, coverAtMs };
}

/** Where a control is now. */
export function controlTime(edit: VideoEdit, control: EditControl): number {
  if (control === 'cover') {
    return coverTime(edit);
  }
  return control === 'start' ? edit.trim.startMs : edit.trim.endMs;
}

/** The first and last moment a control can go to. */
export function reach(edit: VideoEdit, clipMs: number, control: EditControl): [lowest: number, highest: number] {
  const { startMs, endMs } = edit.trim;
  const length = wholeLength(clipMs);
  switch (control) {
    case 'start':
      return [0, Math.max(0, endMs - shortestFor(length))];
    case 'end':
      return [Math.min(length, startMs + shortestFor(length)), length];
    case 'cover':
      return [startMs, endMs];
  }
}

/** Moves a control by a step, for the nudge buttons and for a screen reader's swipe up and down. */
export function nudge(
  edit: VideoEdit,
  clipMs: number,
  control: EditControl,
  byMs: number,
  maxDuration = LONGEST_MS,
): VideoEdit {
  const to = controlTime(edit, control) + byMs;
  return control === 'cover' ? moveCover(edit, to) : moveTrim(edit, clipMs, control, to, maxDuration);
}
