import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { Card } from '../Card';
import { Icon } from '../Icon';
import { NavigationChevron } from '../NavigationChevron';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { ProgressRing } from './ProgressRing';
import type { RunningNow } from './running-now';

export type RunningNowRowProps = Pick<RunningNow, 'title' | 'detail' | 'look' | 'waitingFor' | 'progress'> & {
  onPress: () => void;
};

/** One of Home's notices, opening the activity sheet. */
export const RunningNowRow = memo(function RunningNowRow({
  title,
  detail,
  look,
  waitingFor,
  progress,
  onPress,
}: RunningNowRowProps) {
  const { systemColors, brandColors } = useTheme();
  return (
    <View style={styles.frame}>
      <Card>
        <PressableSurface
          onPress={onPress}
          feedback="opacity"
          accessibilityRole="button"
          accessibilityLabel={detail ? `${title}. ${detail}` : title}
          style={styles.row}
          testID="running-now-row"
        >
          {look === 'failed' ? (
            // Something needs a look: a different shape, not a red ring.
            <Icon name="warning" size={24} color={brandColors.error} maxFontSizeMultiplier={1} />
          ) : (
            <ProgressRing
              size={28}
              look={look}
              waitingFor={waitingFor}
              progress={progress}
              accessibilityLabel={title}
              decorative
            />
          )}
          <View style={styles.text}>
            <Text variant="headline">{title}</Text>
            {detail ? (
              <Text variant="subheadline" color={systemColors.secondaryLabel} style={styles.detail}>
                {detail}
              </Text>
            ) : null}
          </View>
          <NavigationChevron />
        </PressableSurface>
      </Card>
    </View>
  );
});

const styles = StyleSheet.create({
  frame: { paddingHorizontal: spacing[4], paddingBottom: spacing[5] },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], minHeight: 44 },
  text: { flex: 1, minWidth: 0, gap: 2 },
  detail: { fontVariant: ['tabular-nums'] },
});
