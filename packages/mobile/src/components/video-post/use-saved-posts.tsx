import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isVideoCutAvailable } from '../../../modules/video-cut/src';
import type { Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { eligibleSend } from '../../lib/video-post/send-batch';
import { Button } from '../Button';
import { SendBatch } from './SendBatch';
import { useClimbVideoAccess } from './use-climb-video-access';

export function useSavedPosts(archive: Archive, clips: readonly Attempt[]) {
  const { t } = useTranslation('video');
  const { canWatch, canPost } = useClimbVideoAccess();
  const [open, setOpen] = useState(false);
  const available = canWatch && canPost && archive.current() && isVideoCutAvailable();
  if (!available) {
    return { screen: null, action: null };
  }
  if (open) {
    return {
      screen: <SendBatch key={archive.key} archive={archive} clips={clips} onClose={() => setOpen(false)} />,
      action: null,
    };
  }
  return {
    screen: null,
    action: clips.some(eligibleSend) ? (
      <Button variant="tonal" title={t('sendBatch.choose')} onPress={() => setOpen(true)} ignoreContainerSafeArea />
    ) : null,
  };
}
