/** What stands behind a picture on a logbook row is this wide on every row, so the pictures are one column. */
export const COLUMN_BESIDE_PICTURE = 112;

/** Widths at 12 pt of the system font, on the wide side. */
const widthOf = (character: string): number => {
  if (/[\u2E80-\uFFEF]/.test(character)) {
    return 12;
  }
  if (/\d/.test(character)) {
    return 7.4;
  }
  if (/[\s·:.,'’]/.test(character)) {
    return 3.4;
  }
  if (/[ijltfrI]/.test(character)) {
    return 4.2;
  }
  return /\p{Lu}/u.test(character) ? 8.8 : 6.8;
};

/**
 * Whether these words are one line in that column at the default text size. A guess from the letters, because the
 * row has to know before anything is measured. The row shrinks words that are a little too wide after all.
 */
export const fitsBesidePicture = (words: string): boolean =>
  Array.from(words).reduce((width, character) => width + widthOf(character), 0) <= COLUMN_BESIDE_PICTURE;

/** Widths of bold type with figures of one width, as a part of its size, on the wide side. */
const partOfSize = (character: string): number => {
  if (/\d/.test(character)) {
    return 0.64;
  }
  if (character === ' ') {
    return 0.28;
  }
  return character === '/' ? 0.4 : 0.7;
};

/** Whether a grade is one line of type of this size. Also a guess from its letters. */
export const gradeFits = (label: string, size: number, room: number): boolean =>
  Array.from(label).reduce((width, character) => width + partOfSize(character), 0) * size <= room;
