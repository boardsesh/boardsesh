import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Button } from '../Button';
import { EmptyState } from '../EmptyState';

/**
 * A link to a video that this climber can't watch. The same words whatever the reason: deleted, taken down, only
 * for some climbers, never there, or an address that isn't one. The server never says which, and neither does this.
 */
export function VideoUnavailable() {
  const { t } = useTranslation('video');
  return (
    <EmptyState
      size="screen"
      icon="video"
      title={t('fromLink.unavailable')}
      actions={<Button title={t('fromLink.findClimb')} onPress={() => router.dismissTo('/(tabs)/climbs')} />}
      testID="video-unavailable"
    />
  );
}
