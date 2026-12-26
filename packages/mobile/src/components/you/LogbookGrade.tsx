import { splitGradeLabel } from '@boardsesh/play-view';
import { memo } from 'react';
import { Platform, StyleSheet, View, type ColorValue, type StyleProp, type TextStyle } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { textFontScale } from '../../theme/dynamic-type';
import { Text } from '../Text';
import { gradeFits } from './logbook-result-fit';

type LogbookGradeProps = {
  label: string;
  variant: 'title3' | 'caption2';
  color: ColorValue;
  /** What the row has for it, small marks beside it taken off. */
  room: number;
  fontScale: number;
  style?: StyleProp<TextStyle>;
};

/** A grade in the logbook's trailing column. "V14 / 8B+" goes on two lines before either of the two is cut. */
export const LogbookGrade = memo(function LogbookGrade({
  label,
  variant,
  color,
  room,
  fontScale,
  style,
}: LogbookGradeProps) {
  const { textStyles } = useTheme();
  const size = (textStyles[variant].fontSize ?? 0) * textFontScale(variant, fontScale, Platform.OS);
  const lines = gradeFits(label, size, room) ? [label] : splitGradeLabel(label);
  return (
    <View style={styles.lines}>
      {lines.map((line) => (
        <Text key={line} variant={variant} color={color} numberOfLines={1} style={style}>
          {line}
        </Text>
      ))}
    </View>
  );
});

const styles = StyleSheet.create({
  lines: { alignItems: 'flex-end' },
});
