// How a Climb or Session tile fits its title. Pure, so every language is checked against the narrowest phone.
import { spacing } from '../../../theme/tokens';
import { QUICK_TILE_HEIGHT } from '../../playlist/discover-quick-grid-layout';
import { largestUnbrokenFontSize } from '../../playlist/playlist-card-layout';

type TitleVariant = 'subheadline' | 'footnote';
export type HomeActionTileLayout = {
  titleVariant: TitleVariant;
  artWidth: number;
  /** On each side of the words. */
  inset: number;
  /** What is left for the words; 0 until the grid's width is known. */
  textWidth: number;
};

/** From the tile as it is drawn, down to what "Weiterklettern" takes in half of a 320pt phone. */
const STEPS = [
  { titleVariant: 'subheadline', artWidth: QUICK_TILE_HEIGHT, inset: spacing[2] },
  { titleVariant: 'footnote', artWidth: QUICK_TILE_HEIGHT, inset: spacing[2] },
  { titleVariant: 'footnote', artWidth: 44, inset: spacing[1] },
  { titleVariant: 'footnote', artWidth: 32, inset: spacing[1] },
] as const;

/**
 * The first step at which no word of the title breaks. `quickTitleWidth` is what a quick tile's title has in the same
 * grid (`useQuickTileTitleWidth`). A word too long for the last step breaks there.
 */
export function homeActionTileLayout(
  title: string,
  quickTitleWidth: number,
  fontSizes: Record<TitleVariant, number>,
): HomeActionTileLayout {
  const [drawn] = STEPS;
  if (quickTitleWidth <= 0) {
    return { ...drawn, textWidth: 0 };
  }
  const steps = STEPS.map((step) => ({
    ...step,
    textWidth: quickTitleWidth + (drawn.artWidth - step.artWidth) + 2 * (drawn.inset - step.inset),
  }));
  const fits = steps.find(
    ({ titleVariant, textWidth }) => largestUnbrokenFontSize(title, textWidth) >= fontSizes[titleVariant],
  );
  return fits ?? steps[steps.length - 1];
}
