import { memo, useCallback } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Icon } from '../../Icon';
import { PressableSurface } from '../../PressableSurface';
import { Text } from '../../Text';
import type { TimelineRun } from './full-logbook-items';
import { LOGBOOK_GUTTER } from './logbook-gutter';
import { useTheme } from '../../../providers/theme-provider';
import { borderRadius, spacing } from '../../../theme/tokens';

const CHEVRON_SIZE = 16;

type LogbookDayRunProps = {
  run: TimelineRun;
  /** Large text: no gutter, as on the days around it. */
  stacked: boolean;
  onOpen: (dayKeys: readonly string[]) => void;
};

/** "Days 9 to 11 · 9 tries": days without a note, folded until they are tapped. */
export const LogbookDayRun = memo(function LogbookDayRun({ run, stacked, onOpen }: LogbookDayRunProps) {
  const { t } = useTranslation('session');
  const { systemColors } = useTheme();
  const { dayKeys, fromDay, toDay, totalTries } = run;
  const open = useCallback(() => onOpen(dayKeys), [onOpen, dayKeys]);
  const days =
    fromDay === toDay
      ? t('mobile.logbook.project.dayNumber', { day: toDay })
      : t('mobile.logbook.project.dayRange', { from: fromDay, to: toDay });
  const label = `${days} · ${t('mobile.logbook.tries', { count: totalTries })}`;
  return (
    <PressableSurface
      testID="logbook-day-run"
      onPress={open}
      feedback="opacity"
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ expanded: false }}
      style={styles.run}
    >
      {stacked ? null : (
        <View style={styles.gutter}>
          <View style={[styles.rail, { backgroundColor: systemColors.fill }]} />
        </View>
      )}
      <Text variant="subheadline" color={systemColors.secondaryLabel} style={styles.label}>
        {label}
      </Text>
      <Icon name="chevron.down" size={CHEVRON_SIZE} color={systemColors.secondaryLabel} />
    </PressableSurface>
  );
});

const styles = StyleSheet.create({
  run: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    minHeight: 44,
  },
  gutter: {
    alignItems: 'center',
    width: LOGBOOK_GUTTER,
  },
  rail: {
    width: 2,
    height: 24,
    borderRadius: borderRadius.full,
  },
  label: {
    flex: 1,
  },
});
