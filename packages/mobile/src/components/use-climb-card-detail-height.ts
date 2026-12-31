import { useMemo } from 'react';
import { Platform, useWindowDimensions } from 'react-native';
import { useBoldText } from '../hooks/use-bold-text';
import { useTheme } from '../providers/theme-provider';
import { textStyles as fallbackTextStyles } from '../theme/typography';
import { savedLineHeight } from './climb-later/saved-line-height';

/**
 * The room every `ClimbArtCard` of a shelf keeps for its `detail`, at the
 * climber's text size: that of the card with the most to say, so the cards stay
 * level and the shelf has its height before one is measured. A detail of several
 * lines comes as one entry a line. 0 when no card has any.
 */
export function useClimbCardDetailHeight(details: readonly (readonly string[])[], width: number): number {
  const { textStyles } = useTheme();
  const { fontScale } = useWindowDimensions();
  const boldText = useBoldText();
  return useMemo(() => {
    const { fontSize = fallbackTextStyles.caption1.fontSize, lineHeight = fallbackTextStyles.caption1.lineHeight } =
      textStyles.caption1;
    const reading = { fontScale, platform: Platform.OS, boldText };
    const heights = details.map((lines) =>
      lines.reduce((height, line) => height + savedLineHeight([line], width, { fontSize, lineHeight }, reading), 0),
    );
    return Math.max(0, ...heights);
  }, [details, width, textStyles, fontScale, boldText]);
}
