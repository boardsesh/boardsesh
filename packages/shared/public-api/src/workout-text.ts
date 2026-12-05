/**
 * What Boardsesh does to a workout's display text before storing it. Applied
 * when a workout is created, never when a stored one is read back, so
 * workouts created before this rule still read.
 */

/** Tab, line feed and carriage return: line breaks in notes and instructions. */
const LINE_CHARACTERS = new Set([0x09, 0x0a, 0x0d]);
/** Line breaks in a one-line field become one space, so words stay apart. */
const SINGLE_LINE_BREAKS = new RegExp('[\\t\\n\\v\\f\\r\\u0085\\u2028\\u2029]+', 'g');
/**
 * Removed: control characters (Cc), the bidi embedding, override and isolate
 * controls that reorder what a reader sees (U+202A–U+202E, U+2066–U+2069), and
 * lone surrogates, which PostgreSQL refuses to store in JSON. Every other
 * format character stays: direction marks (U+200E, U+200F, U+061C) belong in
 * Hebrew and Arabic text, the Arabic number signs (U+0600–U+0605, U+06DD) are
 * visible, and joiners and variation selectors build emoji and scripts.
 */
const REMOVED_CHARACTERS = new RegExp('[\\p{Cc}\\u202A-\\u202E\\u2066-\\u2069\\p{Cs}]', 'gu');

export interface WorkoutTextOptions {
  /** Notes and instructions keep tabs and line breaks; titles and labels do not. */
  multiline: boolean;
  /**
   * The field's maximum length. NFC can lengthen a few characters (a Devanagari
   * QA becomes KA plus a nukta), so a value at its maximum keeps its original
   * form when normalizing would push it past: cleaning never turns a valid
   * value into an invalid one.
   */
  maxLength?: number;
}

/**
 * Removes the characters above, then normalizes to NFC when the result still
 * fits `maxLength`. One-line fields turn their line breaks into a space.
 */
export function cleanWorkoutText(text: string, { multiline, maxLength }: WorkoutTextOptions): string {
  const spaced = multiline ? text : text.replace(SINGLE_LINE_BREAKS, ' ');
  const kept = spaced.replace(REMOVED_CHARACTERS, (character) =>
    multiline && LINE_CHARACTERS.has(character.codePointAt(0) ?? 0) ? character : '',
  );
  const normalized = kept.normalize('NFC');
  return maxLength !== undefined && normalized.length > maxLength ? kept : normalized;
}
