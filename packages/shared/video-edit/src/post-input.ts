import type { VideoEdit } from './types';

/** The edit as the server takes it. Null means "the whole clip" and "you choose the cover". */
export type PostedEdit = {
  trimStartMs: number | null;
  trimEndMs: number | null;
  muted: boolean;
  coverAtMs: number | null;
};

export function toPostInput({ trim, muted, coverAtMs }: VideoEdit, clipMs: number): PostedEdit {
  // Both or neither: with only one of them the server could not tell how long the result is.
  const whole = trim.startMs === 0 && trim.endMs >= Math.floor(clipMs);
  return {
    trimStartMs: whole ? null : trim.startMs,
    trimEndMs: whole ? null : trim.endMs,
    muted,
    coverAtMs,
  };
}
