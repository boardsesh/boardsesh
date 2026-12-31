// Small visual pieces of the board sheet's live sessions.

import { memo } from 'react';
import { StyleSheet, View, type ColorValue } from 'react-native';
import { getGradeColor, DEFAULT_GRADE_COLOR } from '@boardsesh/board-constants/grade-colors';
import { readableTextColor } from '@boardsesh/board-constants/readable-text-color';
import { Text } from '../Text';
import { CHROME_LABEL_MAX_FONT_SCALE } from '../../theme/typography';
import { borderRadius, spacing } from '../../theme/tokens';
import { LiveDot } from './LiveDot';
import type { LiveSessionColors } from './use-live-session-colors';

export const LIVE_ACTION_HEIGHT = 44;

/**
 * A filled grade chip: grade colour fill, black (or white) ink, whichever reads.
 * `color` is the fill when the caller has resolved the climber's own grade.
 */
export const LiveGradeChip = memo(function LiveGradeChip({
  rawGrade,
  label,
  color,
  maxFontSizeMultiplier = CHROME_LABEL_MAX_FONT_SCALE,
}: {
  rawGrade: string;
  label: string;
  color?: string;
  /** Where the grade stops growing with the climber's text size. */
  maxFontSizeMultiplier?: number;
}) {
  const fill = color ?? getGradeColor(rawGrade) ?? DEFAULT_GRADE_COLOR;
  return (
    <View style={[styles.gradeChip, { backgroundColor: fill }]}>
      <Text
        variant="caption1"
        color={readableTextColor(fill)}
        maxFontSizeMultiplier={maxFontSizeMultiplier}
        style={styles.bold}
      >
        {label}
      </Text>
    </View>
  );
});

/**
 * The status dot. A quiet session gets the same shape, drawn static: it never
 * reads the shared pulse value.
 */
export const LiveStatusDot = memo(function LiveStatusDot({
  color,
  quiet,
  size = 6,
}: {
  color: ColorValue;
  quiet: boolean;
  size?: number;
}) {
  if (!quiet) {
    return <LiveDot color={color} size={size} />;
  }
  return (
    <View
      testID="live-status-dot-static"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.staticDot, { width: size, height: size, borderRadius: size / 2, backgroundColor: color }]}
    />
  );
});

/**
 * The label-only Join capsule. Hidden from assistive tech on purpose: the row
 * around it is the button and already says what a tap does.
 */
export const LiveActionPill = memo(function LiveActionPill({
  label,
  colors,
}: {
  label: string;
  colors: LiveSessionColors;
}) {
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={[styles.actionPill, { backgroundColor: colors.primaryFill }]}
    >
      <Text emphasized variant="subheadline" color={colors.onPrimary} numberOfLines={1}>
        {label}
      </Text>
    </View>
  );
});

const styles = StyleSheet.create({
  bold: { fontWeight: '700' },
  staticDot: { flexShrink: 0 },
  gradeChip: {
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 6,
    flexShrink: 0,
  },
  actionPill: {
    height: LIVE_ACTION_HEIGHT,
    paddingHorizontal: spacing[4],
    borderRadius: borderRadius.full,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
});
