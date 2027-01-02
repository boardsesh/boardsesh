import type { SessionGradeDistributionItem } from '@boardsesh/shared-schema';
import { memo, useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, useWindowDimensions, View, type LayoutChangeEvent } from 'react-native';
import { useGradeFormat } from '../../../hooks/use-grade-format';
import { spacing } from '../../../theme/tokens';
import { SHELF_SECTION_GAP } from '../../ShelfHeader';
import { Text } from '../../Text';
import { buildSessionGradeBars } from '../../you/profile-chart-colors';
import { GRADE_GAP, GRADE_WIDTH, gradeLines } from './grade-lines';

type SessionGradeLineProps = {
  grades: SessionGradeDistributionItem[];
  /** Null on several boards, whose grades can read differently. */
  boardType: string | null;
};

/** The sent grades as one thin line, each as long as its sends. Nothing without a send. */
export const SessionGradeLine = memo(function SessionGradeLine({ grades, boardType }: SessionGradeLineProps) {
  const { t } = useTranslation('feed');
  const { formatGrade } = useGradeFormat();
  const { width: windowWidth } = useWindowDimensions();
  const [width, setWidth] = useState(windowWidth - 2 * spacing[4]);
  const measure = useCallback(({ nativeEvent }: LayoutChangeEvent) => setWidth(nativeEvent.layout.width), []);
  const bars = buildSessionGradeBars(grades, (grade) => formatGrade(grade, boardType));
  if (!bars?.length) {
    return null;
  }
  const parts = bars.map(({ key, label, segments: [{ value, color }] }) => ({ key, label, value, color }));
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={parts
        .map(({ label, value }) => `${label}: ${t('sessionFeedCard.sendsCount', { count: value })}`)
        .join(', ')}
      onLayout={measure}
      style={styles.lines}
      testID="session-grade-line"
    >
      {gradeLines(parts, width).map((line) => (
        <View key={line.parts[0].key} style={styles.row}>
          {line.parts.map(({ key, label, value, color }) => (
            <View key={key} style={[styles.grade, { flexGrow: value }]}>
              <View style={[styles.line, { backgroundColor: color }]} />
              <Text variant="footnote" emphasized tone="secondary" maxFontSizeMultiplier={1.3}>
                {label}
              </Text>
            </View>
          ))}
          {line.open ? <View style={{ flexBasis: line.open.basis, flexGrow: line.open.grow }} /> : null}
        </View>
      ))}
    </View>
  );
});

const styles = StyleSheet.create({
  // More grades than fit go on a second line, so that none is cut.
  lines: { gap: spacing[3], marginHorizontal: spacing[4], marginBottom: SHELF_SECTION_GAP },
  row: { flexDirection: 'row', gap: GRADE_GAP },
  grade: { flexBasis: GRADE_WIDTH, gap: 6 },
  line: { height: 6, borderRadius: 3 },
});
