import { Platform } from 'react-native';
import { textFontScale } from '../../theme/dynamic-type';
import { textStyles } from '../../theme/typography';

/** The accessibility text sizes. The largest ordinary size is 1.353 on iPhone. */
export const isLargeText = (fontScale: number) => fontScale > 1.4;

/** The height of one footnote line, for what has to stay as tall whatever it says. */
export const noteHeight = (fontScale: number) =>
  Math.ceil(textStyles.footnote.lineHeight * textFontScale('footnote', fontScale, Platform.OS));
