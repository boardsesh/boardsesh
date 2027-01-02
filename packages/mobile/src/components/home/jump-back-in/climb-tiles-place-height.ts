import { textFontScale } from '../../../theme/dynamic-type';
import { spacing } from '../../../theme/tokens';
import { QUICK_TILE_HEIGHT, quickGridColumns } from '../../playlist/discover-quick-grid-layout';

/** What a title's line takes at the default text size. */
const TITLE_LINE = 20;

/**
 * How tall Climb and Session are on a phone that has not drawn them yet, each with a title of one line. A guess, as the
 * words are not known; the next launch has the measured height.
 */
export function guessedClimbTilesHeight(fontScale: number, platform: string): number {
  const line = Math.ceil(TITLE_LINE * textFontScale('subheadline', fontScale, platform));
  const tile = Math.max(QUICK_TILE_HEIGHT, line + 2 * spacing[1]);
  return quickGridColumns(fontScale) === 2 ? tile : 2 * tile + spacing[2];
}
