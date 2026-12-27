import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { isVideoCutAvailable } from '../../../modules/video-cut/src';
import type { Attempt } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { shownPost, shownRow, type ShownVideo } from '../../lib/climb-videos/shown-video';
import { openLinkedSend, wasCancelled } from '../../lib/video-post/open-linked-send';
import { postedSends, sendSlot } from '../../lib/video-post/posted-sends';
import { useVideoPosts } from '../../lib/video-post/use-video-posts';
import { shapeProblem } from '../../lib/video-post/video-shape';
import { useConfirm } from '../../providers/dialog-provider';
import type { CloudProgress } from '../attempts/FromCloud';
import { linkedProblem } from '../attempts/linked-problem';
import { useMayFetch } from '../attempts/use-may-fetch';
import { usePhotoAccess } from '../attempts/use-photo-access';
import { openPostVideo } from './open-post-video';
import { linkedDraft, sendDraft } from './send-draft';
import { useClimbVideoAccess } from './use-climb-video-access';
import { useVideoRules } from './use-video-rules';

/** Why a tap did nothing. A new one every time, because the same words again are news too. */
export type Refusal = { words: string };

type ReviewSend = {
  /** Null where it can't be posted: only a send can, and not by everyone. */
  review: (() => void) | null;
  busy: boolean;
  /** Its way out of iCloud. */
  cloud: CloudProgress | null;
  /** Why the last try didn't open it. */
  error: Refusal | null;
  /** The rules, the first time. It has to be rendered by whoever calls this. */
  sheet: ReactNode;
  isAskingRules: boolean;
};

/**
 * Opens the Post screen on a saved send. A tap only opens a review. The editor's separate Post action authorizes
 * the upload. `openPosted`: they already have a video on this climb, and want to see it.
 */
export function useReviewSend(archive: Archive, attempt: Attempt, openPosted: (video: ShownVideo) => void): ReviewSend {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { canPost, canWatch } = useClimbVideoAccess();
  const { rulesAccepted, ask, sheet, isOpen: isAskingRules } = useVideoRules();
  const confirm = useConfirm();
  const mayFetch = useMayFetch();
  const { access } = usePhotoAccess();
  const queued = useVideoPosts(attempt);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<Refusal | null>(null);
  const [cloud, setCloud] = useState<CloudProgress | null>(null);
  const active = useRef(false);
  const getting = useRef<{ release: () => void } | null>(null);
  const waiting = useRef(false);
  useEffect(() => {
    active.current = canPost && canWatch;
    return () => {
      active.current = false;
      getting.current?.release();
    };
  }, [canPost, canWatch]);

  const current = () => active.current && archive.current();
  const shapeRefusal = (video: Attempt): Refusal | null => {
    const problem = shapeProblem(video);
    return problem && { words: problem === 'sideways' ? t('post.sidewaysBody') : t('post.notPortraitBody') };
  };
  const reviewLinked = async () => {
    const send = openLinkedSend(
      archive,
      attempt,
      (fraction) => setCloud(fraction < 1 ? { fraction, stop: send.release } : null),
      mayFetch,
    );
    getting.current = send;
    try {
      const opened = await send.opened;
      // They can have cropped it in their photos since.
      const problem = shapeRefusal(opened.attempt);
      if (problem || !current()) {
        send.release();
        setError(problem);
        return;
      }
      openPostVideo(linkedDraft(archive, opened));
    } catch (failure) {
      if (!wasCancelled(failure)) {
        throw failure;
      }
    } finally {
      getting.current = null;
      setCloud(null);
    }
  };
  const review = async () => {
    if (waiting.current || !current()) {
      return;
    }
    const problem = shapeRefusal(attempt);
    if (problem) {
      setError(problem);
      return;
    }
    waiting.current = true;
    setBusy(true);
    setError(null);
    try {
      const pending = queued.find(({ status }) => status.kind !== 'failed' && status.kind !== 'live');
      const posted = pending
        ? undefined
        : (await postedSends(archive.owner, [attempt], current)).get(sendSlot(attempt));
      const existing = posted ? shownRow(posted) : pending && shownPost(pending);
      if (!current()) {
        return;
      }
      if (existing) {
        const show = await confirm({
          title: t('archivePublish.existing'),
          message: t('archivePublish.occupied'),
          confirmLabel: t('archivePublish.open'),
          cancelLabel: common('actions.cancel'),
        });
        if (show && current()) {
          openPosted(existing);
        }
        return;
      }

      if (attempt.link && !attempt.isKept) {
        await reviewLinked();
        return;
      }
      archive.films.holdBriefly();
      const uri = await archive.download(attempt.id);
      if (!current()) {
        return;
      }
      openPostVideo(sendDraft(archive, attempt, uri));
    } catch (failure) {
      setError({ words: linkedProblem(failure, t, access, attempt) ?? t('archivePublish.failed') });
    } finally {
      waiting.current = false;
      setBusy(false);
    }
  };

  const canReview = canPost && canWatch && attempt.outcome === 'send' && isVideoCutAvailable();
  return {
    review: canReview ? () => (rulesAccepted ? void review() : ask(() => void review())) : null,
    busy,
    cloud,
    error,
    sheet,
    isAskingRules,
  };
}
