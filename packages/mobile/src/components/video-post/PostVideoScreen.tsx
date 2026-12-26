import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { captureAuthCredentialGeneration } from '../../lib/auth-store';
import { GettingVideo } from './GettingVideo';
import { videoDraft, type VideoDraft } from './open-post-video';
import { PostStep } from './PostStep';
import { SentStep, type SentStepProps } from './SentStep';
import { useIsHidden } from './use-is-hidden';
import { useLogToPost } from './use-log-to-post';
import { useBoardToPost } from './use-board-to-post';
import { usePickVideoToPost } from './use-pick-video-to-post';
import { usePostAudience } from './use-post-audience';
import { usePosting } from './use-posting';
import type { VideoPostTarget } from './video-post-target';

const ArchiveDraft = lazy(() => import('./ArchiveDraft'));

export type PostVideoScreenProps = {
  id: string | undefined;
  onClose: () => void;
};

/**
 * Post, and then On its way. Without a video it opens the phone's picker first. A draft lives only as long as
 * the app does, so an old link closes again.
 */
export function PostVideoScreen({ id, onClose }: PostVideoScreenProps) {
  const [opened] = useState(() => videoDraft(id));
  const [picked, setPicked] = useState<VideoDraft | null>(null);
  const isGone = opened === null;
  useEffect(() => {
    if (isGone) {
      onClose();
    }
  }, [isGone, onClose]);
  if (opened === null || id === undefined) {
    return null;
  }
  const draft = opened.video === null ? picked : opened;
  if (draft?.archive) {
    return (
      <Suspense fallback={null}>
        <ArchiveDraft id={id} source={draft.archive} onClose={onClose}>
          {(archive) => <OpenDraft id={id} picked={{ ...draft, archive }} onClose={onClose} />}
        </ArchiveDraft>
      </Suspense>
    );
  }
  return draft ? (
    <OpenDraft id={id} picked={draft} onClose={onClose} />
  ) : (
    <PickVideo id={id} target={opened.target} onPicked={setPicked} onClose={onClose} />
  );
}

type PickVideoProps = Omit<PostVideoScreenProps, 'id'> & {
  id: string;
  target: VideoPostTarget;
  onPicked: (draft: VideoDraft) => void;
};

function PickVideo({ id, target, onPicked, onClose }: PickVideoProps) {
  const stage = usePickVideoToPost({ draftId: id, target, onPicked, onClose });
  const isHidden = useIsHidden(target);
  // Which log it goes on also depends on when it was filmed.
  const audience = usePostAudience({ climb: target.climb, isHidden }, 'unknown');
  return stage === 'hidden' ? null : (
    <GettingVideo target={target} audience={audience} isLastOne={stage === 'last-one'} onCancel={onClose} />
  );
}

function OpenDraft({ id, picked, onClose }: { id: string; picked: VideoDraft; onClose: () => void }) {
  // The account that picked it. Nothing here outlives its sign-out.
  const [generation] = useState(captureAuthCredentialGeneration);
  const batch = picked.archive?.batch;
  const log = useLogToPost(picked.target, picked.filmedMs, batch?.kind === 'select' ? batch : null);
  const { target } = log;
  // The same at any angle, so the one it opened with is what is looked up.
  const isHidden = useIsHidden(picked.target);
  const draft = useMemo(
    // The server draws no sticker of a draft or a hidden climb, and a log didn't say that it is one.
    () => ({ ...picked, target: { ...target, isHidden, sticker: isHidden ? null : target.sticker } }),
    [picked, target, isHidden],
  );
  const audience = usePostAudience(draft.target, log.audience);
  const { boardUuid, row, sheet } = useBoardToPost(picked.target, log.pin, !batch);
  const { sent, isPosting, making, problem, post, stop, markHandedOver } = usePosting(
    id,
    draft,
    { boardUuid, begin: log.begin, letGo: log.letGo },
    generation,
  );
  const receipt =
    batch?.kind === 'queued' && draft.archive
      ? { id: batch.id, edit: draft.archive.edit, still: null, log: batch.log }
      : sent;
  const select = (edit: Parameters<typeof post>[0]) => {
    const approved = batch?.kind === 'select' && draft.archive?.current() ? log.approve() : null;
    if (batch?.kind === 'select' && approved) {
      batch.add(edit, { ...approved, target: draft.target });
      onClose();
    }
  };
  if (!receipt) {
    return (
      <>
        <PostStep
          draft={draft}
          audience={audience}
          log={log}
          board={batch ? null : row}
          isPosting={isPosting}
          making={making}
          problem={problem}
          onPost={batch ? select : post}
          onStop={stop}
          onClose={onClose}
        />
        {log.sheet}
        {batch ? null : sheet}
      </>
    );
  }
  return (
    <Sent
      draft={draft}
      sent={receipt}
      isHidden={isHidden}
      generation={generation}
      onHandedOver={markHandedOver}
      onClose={onClose}
    />
  );
}

type SentProps = Omit<SentStepProps, 'draft'> & { draft: VideoDraft; isHidden: boolean | null };

/** Whatever the logbook does meanwhile: what was posted is on the log it was posted with. */
function Sent({ draft, isHidden, ...step }: SentProps) {
  const { target } = step.sent.log;
  const posted = useMemo(
    () => ({ ...draft, target: { ...target, isHidden, sticker: isHidden ? null : target.sticker } }),
    [draft, target, isHidden],
  );
  return <SentStep {...step} draft={posted} />;
}
