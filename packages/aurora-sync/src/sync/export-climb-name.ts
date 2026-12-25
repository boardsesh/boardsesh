import { z } from 'zod';

/**
 * Generous on purpose: Kilter's catalogue has a climb with a 1,321 character name,
 * and one refused climb refuses every climb in the file.
 */
const MAX_EXPORT_CLIMB_NAME_LENGTH = 2000;

/**
 * Counts an emoji once, where `length` counts most of them twice: that Kilter name is
 * all emoji. The first check only keeps us from splitting up a huge text.
 */
function fitsMaximum(name: string): boolean {
  return name.length <= MAX_EXPORT_CLIMB_NAME_LENGTH * 2 && Array.from(name).length <= MAX_EXPORT_CLIMB_NAME_LENGTH;
}

/** Not the last word: the index on climb names limits bytes after compression, and can still refuse one of these. */
export const exportClimbNameSchema = z.string().refine(fitsMaximum, {
  message: `is longer than ${MAX_EXPORT_CLIMB_NAME_LENGTH.toLocaleString('en-US')} characters`,
});
