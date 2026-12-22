// Look C (#8409), TEMPORARY for the shot round: three large figures in one
// row, like the hero's numbers: the rung, the points and this month's points,
// each over a small caption. No track. The whole row opens Your points.

import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../../providers/theme-provider';
import { spacing } from '../../../theme/tokens';
import { Icon } from '../../Icon';
import { InsetGroupedList, insetGroupedRowStyles } from '../../InsetGroupedList';
import { PressableSurface } from '../../PressableSurface';
import { Text } from '../../Text';
import type { PointsShelfLookProps } from './PointsShelfCompact';

/** Two lines of figures and captions with the row's padding, so the placeholder before it holds the same space. */
export const POINTS_FIGURES_ROW_HEIGHT = 76;

export const PointsShelfFigures = memo(function PointsShelfFigures({ model, onOpen }: PointsShelfLookProps) {
  const { systemColors } = useTheme();
  return (
    <View style={styles.list}>
      <InsetGroupedList separatorInset="gutter">
        <PressableSurface
          feedback="none"
          onPress={onOpen}
          accessibilityLabel={model.figuresAccessibilityLabel}
          style={[insetGroupedRowStyles.row, styles.row]}
          testID="profile-points-figures"
        >
          <View style={styles.figures}>
            {model.figures.map((figure) => (
              <View key={figure.key} style={styles.figure}>
                <Text variant="title2" emphasized numberOfLines={1} style={styles.value}>
                  {figure.value}
                </Text>
                <Text variant="caption1" tone="secondary" numberOfLines={1}>
                  {figure.caption}
                </Text>
              </View>
            ))}
          </View>
          <Icon name="chevron.right" size={16} color={systemColors.tertiaryLabel} />
        </PressableSurface>
      </InsetGroupedList>
    </View>
  );
});

const styles = StyleSheet.create({
  list: { marginHorizontal: spacing[4] },
  row: { minHeight: POINTS_FIGURES_ROW_HEIGHT },
  figures: { flex: 1, minWidth: 0, flexDirection: 'row', gap: spacing[3] },
  figure: { flex: 1, minWidth: 0, gap: spacing[1] },
  value: { fontVariant: ['tabular-nums'] },
});
