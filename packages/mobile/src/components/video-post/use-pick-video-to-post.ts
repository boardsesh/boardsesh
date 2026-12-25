import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isVideoCutAvailable } from '../../../modules/video-cut/src';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../../lib/auth-store';
import { reportError } from '../../lib/error-reporting';
import { discardVideo } from '../../lib/video-compare/comparison-store';
import { usableVideo } from '../../lib/video-compare/new-comparison';
import { keptVideos } from '../../lib/video-post/kept-videos';
import { MAX_BYTES } from '../../lib/video-post/video-post';
import { shapeProblem, type ShapeProblem } from '../../lib/video-post/video-shape';
import { useConfirm } from '../../providers/dialog-provider';
import { pickVideos } from '../video-compare/pick-videos';
import { openPostVideo } from './open-post-video';
import type { VideoPostTarget } from './video-post-target';

/** After this the climber is told why it can take so long. */
export const LONG_AFTER_MS = 5_000;

type PickFailure = ShapeProblem | 'unreadable' | 'too-large' | 'error';

/** Once through the picker. Resolves what went wrong, or null: also when the climber picked nothing. */
async function pickOnce(target: VideoPostTarget, account: number): Promise<PickFailure | null> {
  let left: string | null = null;
  try {
    const [asset] = await pickVideos(1);
    if (!asset) {
      return null;
    }
    left = asset.uri;
    if (!isAuthCredentialGenerationCurrent(account)) {
      return null;
    }
    const video = usableVideo(asset);
    // From the file itself: what the picker says can be about the one in the photo library.
    const bytes = keptVideos.sizeOf(asset.uri);
    if (!video || !bytes) {
      return 'unreadable';
    }
    // Before the size: trimming it would not help.
    const wrongShape = shapeProblem(video);
    if (wrongShape) {
      return wrongShape;
    }
    // A build that can cut makes a smaller copy of it when it is posted.
    if (bytes > MAX_BYTES && !isVideoCutAvailable()) {
      return 'too-large';
    }
    left = null;
    openPostVideo({ target, video, bytes });
    return null;
  } catch (error) {
    reportError(error);
    return 'error';
  } finally {
    if (left !== null) {
      discardVideo(left);
    }
  }
}

/** From "Add video" to the Post screen: nothing comes before the phone's own picker. */
export function usePickVideoToPost() {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const confirm = useConfirm();
  const [picking, setPicking] = useState(false);
  const [isLong, setLong] = useState(false);
  const busy = useRef(false);
  useEffect(() => {
    if (!picking) {
      return;
    }
    const timer = setTimeout(setLong, LONG_AFTER_MS, true);
    return () => {
      clearTimeout(timer);
      setLong(false);
    };
  }, [picking]);

  const pick = useCallback(
    async (target: VideoPostTarget) => {
      if (busy.current) {
        return;
      }
      busy.current = true;
      const account = captureAuthCredentialGeneration();
      let again = true;
      while (again) {
        setPicking(true);
        const failure = await pickOnce(target, account);
        setPicking(false);
        // A dialog, because the player covers the app's own messages on iOS.
        again =
          failure !== null &&
          isAuthCredentialGenerationCurrent(account) &&
          (await confirm({
            ...{
              sideways: {
                title: t('post.portraitTitle'),
                message: t('post.sidewaysBody'),
                confirmLabel: t('post.pickAnother'),
              },
              'not-portrait': {
                title: t('post.portraitTitle'),
                message: t('post.notPortraitBody'),
                confirmLabel: t('post.pickAnother'),
              },
              unreadable: { title: t('post.unreadable'), confirmLabel: t('post.pickAnother') },
              'too-large': {
                title: t('post.tooLargeTitle'),
                message: t('post.tooLargeBody'),
                confirmLabel: t('post.pickAnother'),
              },
              error: {
                title: t('post.pickFailed'),
                message: t('offer.failedBody'),
                confirmLabel: common('actions.retry'),
              },
            }[failure],
            cancelLabel: common('actions.cancel'),
          }));
      }
      busy.current = false;
    },
    [confirm, t, common],
  );
  return { picking, takesLong: picking && isLong, pick };
}
