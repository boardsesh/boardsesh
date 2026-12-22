// Look A, the shipped default (#8409): one inset row with the rung, the points
// to the next one and the progress track, and a chevron. The whole row opens
// Your points. Neither line has a line limit: at the largest text sizes they
// wrap and the row grows, so "Rung 4" and the numbers are never cut off.

import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../../providers/theme-provider';
import { spacing } from '../../../theme/tokens';
import { PointsProgressTrack } from '../../contributions/PointsProgressTrack';
import { Icon } from '../../Icon';
import { InsetGroupedList, insetGroupedRowStyles } from '../../InsetGroupedList';
import { PressableSurface } from '../../PressableSurface';
import { Text } from '../../Text';
import type { PointsShelfModel } from './points-shelf-model';

/** The rung row's least height: two lines and the track. Larger text grows it. */
const POINTS_RUNG_ROW_HEIGHT = 88;

export type PointsShelfLookProps = { model: PointsShelfModel; onOpen: () => void };

/** The rung row on its own, for a card that holds more rows under it. */
export const PointsRungRow = memo(function PointsRungRow({ model, onOpen }: PointsShelfLookProps) {
  const { systemColors } = useTheme();
  return (
    <PressableSurface
      feedback="none"
      onPress={onOpen}
      accessibilityLabel={model.rowAccessibilityLabel}
      style={[insetGroupedRowStyles.row, styles.row]}
      testID="profile-points-rung-row"
    >
      <View style={insetGroupedRowStyles.text}>
        <Text variant="headline">{model.title}</Text>
        <Text variant="subheadline" tone="secondary">
          {model.progress}
        </Text>
        <PointsProgressTrack fraction={model.progressFraction} />
      </View>
      <Icon name="chevron.right" size={16} color={systemColors.tertiaryLabel} />
    </PressableSurface>
  );
});

export const PointsShelfCompact = memo(function PointsShelfCompact({ model, onOpen }: PointsShelfLookProps) {
  return (
    <View style={styles.list}>
      <InsetGroupedList separatorInset="gutter">
        <PointsRungRow model={model} onOpen={onOpen} />
      </InsetGroupedList>
    </View>
  );
});

const styles = StyleSheet.create({
  row: { minHeight: POINTS_RUNG_ROW_HEIGHT },
  list: { marginHorizontal: spacing[4] },
});
