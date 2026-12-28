import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { Icon } from '../Icon';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';

type ProgressHeaderProps = {
  title: string;
  /** The boards and period the charts below cover. */
  scopeLabel: string;
  hasActiveFilters: boolean;
  onOpenFilters?: () => void;
};

/** The heading over the profile's charts, with Filters beside it, or under it when large text needs the line. */
export function ProgressHeader({ title, scopeLabel, hasActiveFilters, onOpenFilters }: ProgressHeaderProps) {
  const { t } = useTranslation('profile');
  const { t: tYou } = useTranslation('you');
  const { systemColors, brandColors } = useTheme();
  return (
    <View style={styles.progressHeader} testID="profile-progress-section">
      <View style={styles.progressTitle}>
        <Text variant="title3">{title}</Text>
        {onOpenFilters ? (
          <PressableSurface
            testID="profile-progress-filter"
            onPress={onOpenFilters}
            feedback="opacity"
            accessibilityLabel={t('stats.progress.filters')}
            style={styles.filterAction}
          >
            <Icon name="filter" size={20} color={hasActiveFilters ? brandColors.primary : systemColors.label} />
            <Text variant="footnote" color={systemColors.accent}>
              {tYou('mobile.filter.title')}
            </Text>
          </PressableSurface>
        ) : null}
      </View>
      <Text variant="footnote" color={systemColors.secondaryLabel}>
        {scopeLabel}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  progressHeader: { paddingHorizontal: spacing[4], paddingTop: spacing[5], paddingBottom: spacing[3], gap: spacing[1] },
  progressTitle: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: spacing[2],
  },
  filterAction: {
    minHeight: 48,
    paddingHorizontal: spacing[2],
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1],
  },
});
