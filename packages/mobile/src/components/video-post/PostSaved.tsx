import { useTranslation } from 'react-i18next';
import { isVideoCutAvailable } from '../../../modules/video-cut/src';
import type { Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { sendSlot } from '../../lib/video-post/posted-sends';
import { eligibleSend } from '../../lib/video-post/send-batch';
import { Button } from '../Button';
import { openPostSends } from './open-post-video';
import { useClimbVideoAccess } from './use-climb-video-access';

/** From the videos they just saved to posting the sends among them. */
export function PostSaved({ archive, clips }: { archive: Archive; clips: readonly Attempt[] }) {
  const { t } = useTranslation('video');
  const { canWatch, canPost } = useClimbVideoAccess();
  const sends = clips.filter(eligibleSend);
  if (!canWatch || !canPost || !archive.current() || !isVideoCutAvailable() || sends.length === 0) {
    return null;
  }
  // One video for a climb, so two of the same send are one post.
  const number = new Set(sends.map(sendSlot)).size;
  return (
    <Button
      variant="tonal"
      title={number > 1 ? t('yours.post', { number }) : t('post.post')}
      onPress={() =>
        openPostSends(
          archive,
          sends.map(({ id }) => id),
        )
      }
      ignoreContainerSafeArea
    />
  );
}
