import { textFontScale } from '../../../theme/dynamic-type';
import type { TextVariant } from '../../../theme/typography';
import { spacing } from '../../../theme/tokens';
import { ART_SLOTS } from '../../art-slot';

/** The least a filled and a text button take. */
const BUTTON = 50;
const TEXT_BUTTON = 44;

/**
 * The board card's height for a phone that has not drawn one yet: a name of two lines and every other text on one, at
 * the climber's text size. A guess, as the board is not read; the next launch has the measured height.
 */
export function guessedBoardCardHeight(fontScale: number, platform: string): number {
  const line = (variant: TextVariant, lineHeight: number) => lineHeight * textFontScale(variant, fontScale, platform);
  const texts = line('footnote', 18) + 2 * line('title3', 25) + line('subheadline', 20) + 2 * spacing[1];
  const buttons = Math.max(BUTTON, line('body', 22) + 28) + spacing[2] + Math.max(TEXT_BUTTON, line('body', 22));
  const padding = 2 * spacing[4];
  // The space over the buttons, and what the text button's own target gives back under it (`actionsOverText`).
  return Math.ceil(padding + Math.max(ART_SLOTS.large.height, texts) + spacing[4] + buttons - spacing[3]);
}
