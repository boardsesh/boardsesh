// What the climber chose in the app, in whole milliseconds on the source's own
// clock. The encoder applies it, so the phone never sends a second copy.
export type Edit = {
  trimStartMs: number;
  /** Null means the end of the source. */
  trimEndMs: number | null;
  muted: boolean;
  /** Null lets the encoder choose. */
  coverAtMs: number | null;
};

const isTime = (time: unknown): time is number => Number.isSafeInteger(time) && Number(time) >= 0;

/** Null is the whole clip. Undefined means the request made no sense. */
export function parseEdit(input: unknown): Edit | null | undefined {
  if (input === undefined || input === null) {
    return null;
  }
  const { trimStartMs, trimEndMs, muted, coverAtMs } = input as Record<string, unknown>;
  if (
    !isTime(trimStartMs) ||
    !(trimEndMs === null || (isTime(trimEndMs) && trimEndMs > trimStartMs)) ||
    typeof muted !== 'boolean' ||
    !(coverAtMs === null || isTime(coverAtMs))
  ) {
    return undefined;
  }
  return { trimStartMs, trimEndMs, muted, coverAtMs };
}

export function sameEdit(left: Edit | null, right: Edit | null) {
  // Both came out of parseEdit, so their fields are in the same order.
  return JSON.stringify(left) === JSON.stringify(right);
}
