import { Platform, StyleSheet } from 'react-native';
import { textFontScale } from '../../theme/dynamic-type';
import { spacing } from '../../theme/tokens';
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

/**
 * The row about an import and the line about the review take turns over the first pile. Both are at least this high,
 * so the pile stays put when one gives way to the other: the row's title over the two lines its detail takes on a
 * phone. With large text both wrap as they like.
 */
export const statusSlotHeight = (fontScale: number) =>
  isLargeText(fontScale)
    ? undefined
    : Math.ceil(
        2 * spacing[2] +
          spacing[1] / 2 +
          textStyles.subheadline.lineHeight * textFontScale('subheadline', fontScale, Platform.OS) +
          2 * noteHeight(fontScale),
      ) +
      // iOS draws each of the row's two texts a pixel over its line height, and the line has to match the row.
      (Platform.OS === 'ios' ? 2 * StyleSheet.hairlineWidth : 0);
