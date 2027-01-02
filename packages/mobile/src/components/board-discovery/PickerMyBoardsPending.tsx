import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, StyleSheet, View } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { Icon } from '../Icon';
import { ShelfSection } from '../ShelfHeader';
import { Text } from '../Text';

/** The climber's boards couldn't be loaded, and the picker has nothing else to show. */
export function PickerLoadError({ retry }: { retry: ReactNode }) {
  const { t } = useTranslation('boards');
  const { systemColors } = useTheme();
  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.centered}>
      <Icon name="error" size={40} color={systemColors.error} />
      <Text variant="headline" style={styles.title}>
        {t('mobile.errorTitle')}
      </Text>
      <View style={styles.retry}>{retry}</View>
    </ScrollView>
  );
}

/**
 * Your boards while they load, or when they couldn't be, in a picker that asks "Which board?". It has the boards it
 * asks about, so only this part of it waits. `retry` is there once they couldn't be.
 */
export function PickerMyBoardsPending({ retry }: { retry: ReactNode }) {
  const { t } = useTranslation('boards');
  return (
    <ShelfSection title={t('mobile.discovery.yourBoardsTitle')} testID="picker-your-boards-pending">
      <View style={styles.pending}>
        {retry ? (
          <>
            <Text variant="subheadline" tone="secondary">
              {t('mobile.errorTitle')}
            </Text>
            {retry}
          </>
        ) : (
          <ActivityIndicator />
        )}
      </View>
    </ShelfSection>
  );
}

const styles = StyleSheet.create({
  centered: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    marginTop: spacing[3],
    textAlign: 'center',
  },
  retry: {
    marginTop: spacing[4],
  },
  pending: {
    alignItems: 'center',
    gap: spacing[3],
    paddingHorizontal: spacing[4],
    paddingVertical: spacing[4],
  },
});
