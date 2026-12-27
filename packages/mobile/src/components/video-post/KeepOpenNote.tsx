import { StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { spacing } from '../../theme/tokens';
import { Text } from '../Text';

/** What they have to do for the ones that are not in the upload queue yet. */
export function KeepOpenNote({ preparing }: { preparing: number }) {
  const { t } = useTranslation('video');
  return (
    <Text variant="subheadline" style={styles.note}>
      {t('postingNow.keepOpen', { count: preparing })}
    </Text>
  );
}

const styles = StyleSheet.create({ note: { paddingHorizontal: spacing[4], paddingBottom: spacing[3] } });
