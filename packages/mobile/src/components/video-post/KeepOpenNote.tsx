import { StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useCutGoesOnAway } from '../../lib/video-post/cut-goes-on';
import { spacing } from '../../theme/tokens';
import { Text } from '../Text';

/** What they have to do for the ones that are not in the upload queue yet. Nothing while the app is kept running. */
export function KeepOpenNote({ preparing }: { preparing: number }) {
  const { t } = useTranslation('video');
  const goesOn = useCutGoesOnAway();
  if (goesOn) {
    return null;
  }
  return (
    <Text variant="subheadline" style={styles.note}>
      {t('postingNow.keepOpen', { count: preparing })}
    </Text>
  );
}

const styles = StyleSheet.create({ note: { paddingHorizontal: spacing[4], paddingBottom: spacing[3] } });
