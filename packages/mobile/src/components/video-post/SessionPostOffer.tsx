import { useTranslation } from 'react-i18next';
import { StyleSheet } from 'react-native';
import type { ReviewSession } from '../../lib/attempts/review-session';
import type { Archive } from '../../lib/attempts/use-archive';
import { eligibleSend } from '../../lib/video-post/eligible-send';
import { spacing } from '../../theme/tokens';
import { CardActionRow } from '../CardActionRow';
import { openSessionPosts } from './open-post-video';
import { useSavedClips } from '../attempts/use-saved-clips';
import { useCanPostSaved } from './use-can-post-saved';

type Props = { archive: Archive; session: ReviewSession; onOpen?: () => void };

export function SessionPostOffer(props: Props) {
  return useCanPostSaved(props.archive) ? <AvailableSends {...props} /> : null;
}

function AvailableSends({ archive, session, onOpen }: Props) {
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
  return <ChooseSends onPress={open} />;
}

/** Under the session's row. A label that is too long for the screen, or in large text, fills the width and wraps. */
export function ChooseSends({ onPress }: { onPress: () => void }) {
  const { t } = useTranslation('video');
  return (
    <CardActionRow
      align="start"
      primary={{ variant: 'tonal', title: t('sendBatch.choose'), onPress, ignoreContainerSafeArea: true }}
      style={styles.action}
    />
  );
}

const styles = StyleSheet.create({ action: { marginTop: spacing[2] } });
