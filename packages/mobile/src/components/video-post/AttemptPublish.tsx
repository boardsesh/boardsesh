import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { isVideoCutAvailable } from '../../../modules/video-cut/src';
import type { Attempt } from '../../lib/attempts/types';
import { useArchive, type Archive } from '../../lib/attempts/use-archive';
import { shownPost, shownRow } from '../../lib/climb-videos/shown-video';
import { openLinkedSend, wasCancelled } from '../../lib/video-post/open-linked-send';
import { postedSends, sendSlot } from '../../lib/video-post/posted-sends';
import { useVideoPosts } from '../../lib/video-post/use-video-posts';
import { shapeProblem } from '../../lib/video-post/video-shape';
import { useConfirm } from '../../providers/dialog-provider';
import { useFeatureFlag } from '../../providers/feature-flags-provider';
import { Button } from '../Button';
import { FromCloud, type CloudProgress } from '../attempts/FromCloud';
import { linkedProblem } from '../attempts/linked-problem';
import { useMayFetch } from '../attempts/use-may-fetch';
import { usePhotoAccess } from '../attempts/use-photo-access';
import { InlineSheetError } from '../InlineSheetError';
import { openVideo } from '../video-player/open-video';
import { openPostVideo } from './open-post-video';
import { useClimbVideoAccess } from './use-climb-video-access';
import { useVideoRules } from './use-video-rules';
import { linkedDraft, sendDraft } from './send-draft';

export function AttemptPublish({ attempt }: { attempt: Attempt }) {
  const archive = useArchive();
  const enabled = useFeatureFlag('attempt-publish') === true;
  if (!enabled || !archive || attempt.outcome !== 'send' || !isVideoCutAvailable()) {
    return null;
  }
  return <Review key={attempt.id} archive={archive} attempt={attempt} />;
}

/** A tap only opens a review. The editor's separate Post action authorizes the upload. */
function Review({ attempt, archive }: { attempt: Attempt; archive: Archive }) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { canPost, canWatch } = useClimbVideoAccess();
  const { rulesAccepted, ask, sheet } = useVideoRules();
  const confirm = useConfirm();
  const mayFetch = useMayFetch();
  const { access } = usePhotoAccess();
  const queued = useVideoPosts(attempt);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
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

  if (!canPost || !canWatch) {
    return null;
  }
  const current = () => active.current && archive.current();
  const shapeWords = (video: Attempt) => {
    const problem = shapeProblem(video);
    return problem && (problem === 'sideways' ? t('post.sidewaysBody') : t('post.notPortraitBody'));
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
      const problem = shapeWords(opened.attempt);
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
    const problem = shapeWords(attempt);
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
          openVideo({ video: existing });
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
      setError(linkedProblem(failure, t, access, attempt) ?? t('archivePublish.failed'));
    } finally {
      waiting.current = false;
      setBusy(false);
    }
  };

  return (
    <>
      {cloud ? (
        <FromCloud {...cloud} />
      ) : (
        <Button
          title={t('archivePublish.review')}
          variant="tonal"
          loading={busy}
          onPress={() => (rulesAccepted ? void review() : ask(() => void review()))}
          ignoreContainerSafeArea
        />
      )}
      <InlineSheetError message={error ?? ''} visible={error !== null} scope="publish" />
      {sheet}
    </>
  );
}
