import { Platform } from 'react-native';
import { textFontScale } from '../../theme/dynamic-type';
import { textStyles } from '../../theme/typography';

/**
 * From extra-extra-large (1.235 on iPhone) the words and the label no longer fit side by side: the widest
 * pair needs 398 points in English and 434 in Spanish. One size smaller they still fit on a 393 point phone.
 */
export const isLargeText = (fontScale: number) => fontScale >= 1.2;

/** Less room than this and the words of a row lose to its label, so that goes underneath. */
export const isStackedRow = (width: number, fontScale: number) => isLargeText(fontScale) || width / fontScale < 345;

/** The height of one footnote line, for what has to stay as tall whatever it says. */
export const noteHeight = (fontScale: number) =>
  Math.ceil(textStyles.footnote.lineHeight * textFontScale('footnote', fontScale, Platform.OS));
