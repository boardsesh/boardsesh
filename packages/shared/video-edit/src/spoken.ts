import { handleTime, reach, trimLength } from './edit';
import type { TrimHandle, VideoEdit } from './types';

/** A moment or a length, cut up the way it is said. */
export type SpokenTime = { minutes: number; seconds: number; tenths: number };

/** What a screen reader says about a control. The words belong to the app, in the climber's language. */
export type SpokenControl = {
  control: TrimHandle;
  /** For the platform's own adjustable value, in milliseconds. */
  range: { min: number; max: number; now: number };
  /** Where the control is, from the start of the clip. */
  at: SpokenTime;
  /** How much of the clip is kept. */
  kept: SpokenTime;
};

export function spokenTime(ms: number): SpokenTime {
  const tenths = Math.max(0, Math.round(ms / 100));
  return { minutes: Math.floor(tenths / 600), seconds: Math.floor(tenths / 10) % 60, tenths: tenths % 10 };
}

export function spokenControl(edit: VideoEdit, clipMs: number, control: TrimHandle): SpokenControl {
  const [min, max] = reach(edit, clipMs, control);
  const now = handleTime(edit, control);
  return { control, range: { min, max, now }, at: spokenTime(now), kept: spokenTime(trimLength(edit)) };
}
