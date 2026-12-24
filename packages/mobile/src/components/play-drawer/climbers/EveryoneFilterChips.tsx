import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { PressableSurface } from '../../PressableSurface';
import { Text } from '../../Text';
import type { EveryoneFilters } from './climber-log-model';
import { useTheme } from '../../../providers/theme-provider';
import { iosSystemColors } from '../../../theme/ios-colors';
import { borderRadius, spacing } from '../../../theme/tokens';

const MIN_TARGET = 44;
const CHIP_HEIGHT = 32;

function FilterChip({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  const { brandColors, systemColors } = useTheme();
  return (
    // The 44 pt target wraps the 32 pt pill, so the chips stay easy to hit
    // without growing taller than the design.
    <PressableSurface
      onPress={onPress}
      feedback="opacity"
      accessibilityRole="button"
      accessibilityState={{ selected }}
      style={styles.target}
    >
      <View style={[styles.chip, { backgroundColor: selected ? brandColors.primaryFill : systemColors.fill }]}>
        <Text emphasized variant="footnote" color={selected ? iosSystemColors.white : systemColors.label}>
          {label}
        </Text>
      </View>
    </PressableSurface>
  );
}

type EveryoneFilterChipsProps = {
  filters: EveryoneFilters;
  /** The angle the board is set to. */
  angle: number;
  /** Signed out, on a spray wall or on an older server there is nobody to compare with. */
  likeYouAvailable: boolean;
  onToggle: (filter: keyof EveryoneFilters) => void;
};

/** What narrows the list. Every chip starts off: the list opens on everybody. */
export const EveryoneFilterChips = memo(function EveryoneFilterChips({
  filters,
  angle,
  likeYouAvailable,
  onToggle,
}: EveryoneFilterChipsProps) {
  const { t } = useTranslation('session');
  return (
    <View style={styles.chips}>
      {likeYouAvailable ? (
        <FilterChip
          label={t('mobile.climberLogs.filterLikeYou')}
          selected={filters.likeYou}
          onPress={() => onToggle('likeYou')}
        />
      ) : null}
      <FilterChip
        label={t('mobile.climberLogs.filterWithNotes')}
        selected={filters.withNotes}
        onPress={() => onToggle('withNotes')}
      />
      <FilterChip
        label={t('mobile.climberLogs.filterAtAngle', { angle })}
        selected={filters.atAngle}
        onPress={() => onToggle('atAngle')}
      />
      <FilterChip
        label={t('mobile.climberLogs.filterSends')}
        selected={filters.sendsOnly}
        onPress={() => onToggle('sendsOnly')}
      />
    </View>
  );
});

const styles = StyleSheet.create({
  chips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing[2],
  },
  target: {
    minHeight: MIN_TARGET,
    justifyContent: 'center',
  },
  chip: {
    height: CHIP_HEIGHT,
    justifyContent: 'center',
    paddingHorizontal: spacing[3],
    borderRadius: borderRadius.full,
  },
});
