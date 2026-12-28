import { useMemo } from 'react';
import { Platform, StyleSheet, useWindowDimensions } from 'react-native';
import { cappedTextProps } from '../hooks/use-capped-text-props';
import { useTheme } from '../providers/theme-provider';
import { textFontScale } from '../theme/dynamic-type';
import { climbNameMaxFontScale, climbRowNameWidth } from './climb-row-large-text';
import { climbRowNameLines } from './climb-row-layout';
import { useClimbRowWidth } from './climb-list-thumbnail-metrics';
import { Text } from './Text';

const BODY_FONT_SIZE = 17;
const BODY_LINE_HEIGHT = 22;

type ClimbRowNameProps = {
  name: string;
  /** False in a drag-reorder host, whose names stay on one line. */
  allowNameWrapping: boolean;
  /** 0 on a row without a thumbnail. */
  thumbnailWidth: number;
  /** `ClimbRowLayout.stacksGrade`: the grade is under the name, not beside it. */
  stacksGrade: boolean;
};

/**
 * A climb row's name: one line, or at large text up to two, both reserved
 * (`ClimbRowLayout.stackedTextMinHeight` reserves them under a stacked grade).
 * A wrapping name stops growing where its longest word would no longer fit on a
 * line, so "Watermelon" never reads "Watermelo / n".
 */
export function ClimbRowName({ name, allowNameWrapping, thumbnailWidth, stacksGrade }: ClimbRowNameProps) {
  const { fontScale } = useWindowDimensions();
  const { textStyles } = useTheme();
  const rowWidth = useClimbRowWidth();
  const lines = climbRowNameLines(fontScale, allowNameWrapping);
  const bodyStyle = textStyles.body;
  const wrapping = useMemo(() => {
    if (lines === 1) {
      return null;
    }
    const systemScale = textFontScale('body', fontScale, Platform.OS);
    const nameWidth = climbRowNameWidth({ rowWidth, fontScale, thumbnailWidth, stacksGrade });
    const cap = climbNameMaxFontScale(name, nameWidth, bodyStyle.fontSize ?? BODY_FONT_SIZE);
    return {
      capped:
        cap < systemScale ? cappedTextProps({ platform: Platform.OS, fontScale, typeStyle: bodyStyle, cap }) : null,
      // With the grade under it, the text column holds the spare line instead.
      reserved: stacksGrade ? null : { minHeight: (bodyStyle.lineHeight ?? BODY_LINE_HEIGHT) * systemScale * 2 },
    };
  }, [lines, name, fontScale, rowWidth, thumbnailWidth, stacksGrade, bodyStyle]);

  return (
    <Text
      variant="body"
      numberOfLines={lines}
      {...wrapping?.capped}
      style={wrapping ? [wrapping.capped?.style, styles.name, wrapping.reserved] : styles.name}
    >
      {name}
    </Text>
  );
}

const styles = StyleSheet.create({
  name: {
    fontWeight: '600',
    // Shrink so the name (not the trailing attribute glyphs) absorbs truncation.
    flexShrink: 1,
  },
});
