import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import type { ReviewSession } from '../../lib/attempts/review-session';
import type { Archive } from '../../lib/attempts/use-archive';
import { eligibleSend } from '../../lib/video-post/eligible-send';
import { spacing } from '../../theme/tokens';
import { Button } from '../Button';
import { openSessionPosts } from './open-post-video';
import { useSavedClips } from '../attempts/use-saved-clips';
import { useCanPostSaved } from './use-can-post-saved';

type Props = { archive: Archive; session: ReviewSession; onOpen?: () => void };

export function SessionPostOffer(props: Props) {
  return useCanPostSaved(props.archive) ? <AvailableSends {...props} /> : null;
}

function AvailableSends({ archive, session, onOpen }: Props) {
  const { t } = useTranslation('video');
  const clips = useSavedClips(archive, session);
  if (!clips?.some(eligibleSend)) {
    return null;
  }
  const open = () => {
    if (archive.current()) {
      onOpen?.();
      openSessionPosts(archive, session);
    }
  };
  return (
    <View style={styles.action}>
      <Button variant="tonal" title={t('sendBatch.choose')} onPress={open} ignoreContainerSafeArea />
    </View>
  );
}

const styles = StyleSheet.create({ action: { marginTop: spacing[2] } });
