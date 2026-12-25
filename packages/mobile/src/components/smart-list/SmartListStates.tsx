import { StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../providers/theme-provider';
import { Button } from '../Button';
import { ClimbListRowSkeleton } from '../ClimbListRowSkeleton';
import { Icon } from '../Icon';
import { PlaylistStateHeader, SKELETON_PLACEHOLDERS } from '../playlist';
import { Text } from '../Text';

// What a smart list shows in place of the list itself.

/** A list that is the climber's own, opened signed out. */
export function SmartListSignInState() {
  const { t } = useTranslation('playlists');
  return (
    <View style={styles.stateContainer}>
      <PlaylistStateHeader />
      <Text variant="headline" tone="secondary" style={styles.stateTitle}>
        {t('library.signInBanner.title')}
      </Text>
      <Text variant="subheadline" tone="tertiary" style={styles.stateSubtitle}>
        {t('library.signInBanner.description')}
      </Text>
      <Button title={t('library.signInBanner.cta')} onPress={() => router.push('/auth/login')} />
    </View>
  );
}

/** A list this app, or the server behind it, does not know. */
export function SmartListNotFoundState() {
  const { t } = useTranslation('playlists');
  const { systemColors } = useTheme();
  return (
    <View style={styles.stateContainer}>
      <PlaylistStateHeader />
      <Icon name="error" size={48} color={systemColors.tertiaryLabel} />
      <Text variant="headline" tone="secondary" style={styles.stateTitle}>
        {t('library.smart.notFound.title')}
      </Text>
      <Text variant="subheadline" tone="tertiary" style={styles.stateSubtitle}>
        {t('library.smart.notFound.description')}
      </Text>
    </View>
  );
}

export function SmartListLoadingState() {
  return (
    <View style={styles.skeletonContainer}>
      <PlaylistStateHeader />
      <View style={styles.skeletonList}>
        {SKELETON_PLACEHOLDERS.map((key) => (
          <ClimbListRowSkeleton key={key} />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  stateContainer: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 32,
    gap: 8,
  },
  skeletonContainer: {
    flex: 1,
  },
  skeletonList: {
    paddingTop: 64,
  },
  stateTitle: {
    marginTop: 12,
  },
  stateSubtitle: {
    textAlign: 'center',
  },
});
