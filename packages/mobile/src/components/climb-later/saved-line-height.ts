import { textFontScale } from '../../theme/dynamic-type';
import { estimateLineCount, type CardLineMetrics } from '../playlist/playlist-card-layout';

/** Where `ClimbArtCard`'s text stops growing. */
const SAVED_LINE_MAX_FONT_SCALE = 1.5;
/**
 * The width guess is made for semibold. This line is regular, at most 0.955 as
 * wide in any of our languages, so "Gespeichert: 45°" keeps no blank second line
 * at the usual text size. Bold Text takes the guess as it is.
 */
const REGULAR_WIDTH = 0.96;

/**
 * The room under each card for "Saved at 45°". The angle is never cut, so a long
 * line wraps, and every card keeps the height of the longest one: the shelf has
 * its height before any card is measured. 0 when no card has the line.
 */
export function savedLineHeight(
  lines: readonly string[],
  width: number,
  { fontSize, lineHeight }: CardLineMetrics,
  { fontScale, platform, boldText }: { fontScale: number; platform: string; boldText: boolean },
): number {
  if (lines.length === 0) {
    return 0;
  }
  const scale = Math.min(textFontScale('caption1', fontScale, platform), SAVED_LINE_MAX_FONT_SCALE);
  const drawnSize = fontSize * scale * (boldText ? 1 : REGULAR_WIDTH);
  const lineCount = Math.max(...lines.map((line) => estimateLineCount(line, drawnSize, width)));
  return Math.ceil(lineCount * lineHeight * scale);
}
