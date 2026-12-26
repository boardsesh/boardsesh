import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { LONGEST_MS, defaultEdit, moveCover } from '@boardsesh/video-edit';
import { isVideoCutAvailable } from '../../../modules/video-cut/src';
import { markPublished } from '../../lib/attempts/published-attempt';
import type { Attempt } from '../../lib/attempts/types';
import { useArchive, type Archive } from '../../lib/attempts/use-archive';
import { shownPost, shownRow } from '../../lib/climb-videos/shown-video';
import { userVideos } from '../../lib/video-post/climb-video-requests';
import { useVideoPosts } from '../../lib/video-post/use-video-posts';
import { shapeProblem } from '../../lib/video-post/video-shape';
import { useConfirm } from '../../providers/dialog-provider';
import { useFeatureFlag } from '../../providers/feature-flags-provider';
import { Button } from '../Button';
import { InlineSheetError } from '../InlineSheetError';
import { openVideo } from '../video-player/open-video';
import { openPostVideo } from './open-post-video';
import { useClimbVideoAccess } from './use-climb-video-access';
import { useVideoRules } from './use-video-rules';
import { targetWithoutClimb } from './video-post-target';

export function AttemptPublish({ attempt }: { attempt: Attempt }) {
  const archive = useArchive();
  const enabled = useFeatureFlag('attempt-publish') === true;
  if (!enabled || !archive || attempt.outcome !== 'send' || !isVideoCutAvailable()) {
    return null;
  }
  return <Review key={attempt.id} archive={archive} attempt={attempt} />;
}

// Look up only the signed-in climber’s posts. Another climber’s popular climb can fill
// the first 50 entries in climbVideos before this climber’s own send appears there.
async function postedSend(owner: string, attempt: Attempt, current: () => boolean) {
  const limit = 100;
  for (let offset = 0; current(); offset += limit) {
    const posts = await userVideos(owner, limit, offset);
    const existing = posts.find(
      (row) =>
        row.isMine &&
        row.state !== 'FAILED' &&
        row.state !== 'REMOVED' &&
        row.boardName === attempt.boardName &&
        row.climbUuid === attempt.climbUuid,
    );
    if (existing || posts.length < limit) {
      return existing ? shownRow(existing) : null;
    }
  }
  return null;
}

/** A tap only opens a review. The editor's separate Post action authorizes the upload. */
function Review({ attempt, archive }: { attempt: Attempt; archive: Archive }) {
  const { t } = useTranslation('video');
  const { t: common } = useTranslation('common');
  const { canPost, canWatch } = useClimbVideoAccess();
  const { rulesAccepted, ask, sheet } = useVideoRules();
  const confirm = useConfirm();
  const queued = useVideoPosts(attempt);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const active = useRef(false);
  const waiting = useRef(false);
  useEffect(() => {
    active.current = canPost && canWatch;
    return () => {
      active.current = false;
    };
  }, [canPost, canWatch]);

  if (!canPost || !canWatch) {
    return null;
  }
  const current = () => active.current && archive.current();
  const review = async () => {
    if (waiting.current || !current()) {
      return;
    }
    const problem = shapeProblem(attempt);
    if (problem) {
      setError(problem === 'sideways' ? t('post.sidewaysBody') : t('post.notPortraitBody'));
      return;
    }
    waiting.current = true;
    setBusy(true);
    setError(null);
    try {
      const { id, boardName, climbUuid, climbName, angle, isMirror, layoutId, durationMs, width, height, bytes } =
        attempt;
      const { tickUuid, recordedAt } = attempt;
      const pending = queued.find(({ status }) => status.kind !== 'failed' && status.kind !== 'live');
      const existing = pending ? shownPost(pending) : await postedSend(archive.owner, attempt, current);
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

      const uri = await archive.download(id);
      if (!current()) {
        return;
      }
      const trim = { startMs: Math.max(attempt.startMs, attempt.endMs - LONGEST_MS), endMs: attempt.endMs };
      const target = targetWithoutClimb({ boardName, uuid: climbUuid, name: climbName, angle, isMirror }, null);
      openPostVideo({
        target: {
          ...target,
          layoutId: layoutId ?? undefined,
          isFromLog: true,
          ...(tickUuid !== null && { logUuids: [tickUuid] }),
        },
        video: { uri, seconds: durationMs / 1000, width, height, bytes },
        bytes,
        filmedMs: recordedAt,
        archive: {
          owner: archive.owner,
          edit: moveCover({ ...defaultEdit(durationMs), trim, muted: true }, attempt.coverMs),
          current: () => archive.current(),
          onQueued: (postId, log) => void markPublished(archive, attempt, postId, log).catch(() => {}),
        },
      });
    } catch {
      setError(t('archivePublish.failed'));
    } finally {
      waiting.current = false;
      setBusy(false);
    }
  };

  return (
    <>
      <Button
        title={t('archivePublish.review')}
        variant="tonal"
        loading={busy}
        onPress={() => (rulesAccepted ? void review() : ask(() => void review()))}
        ignoreContainerSafeArea
      />
      <InlineSheetError message={error ?? ''} visible={error !== null} scope="publish" />
      {sheet}
    </>
  );
}
