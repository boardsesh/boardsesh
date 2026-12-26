import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { captureAuthCredentialGeneration } from '../../lib/auth-store';
import { GettingVideo } from './GettingVideo';
import { videoDraft, type VideoDraft } from './open-post-video';
import { PostStep } from './PostStep';
import { SentStep } from './SentStep';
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
  const { audience } = usePostAudience(target);
  return stage === 'hidden' ? null : (
    <GettingVideo target={target} audience={audience} isLastOne={stage === 'last-one'} onCancel={onClose} />
  );
}

function OpenDraft({ id, picked, onClose }: { id: string; picked: VideoDraft; onClose: () => void }) {
  // The account that picked it. Nothing here outlives its sign-out.
  const [generation] = useState(captureAuthCredentialGeneration);
  const { isHidden, audience } = usePostAudience(picked.target);
  const draft = useMemo(() => {
    const { target } = picked;
    // The server draws no sticker of a draft or a hidden climb, and a log didn't say that it is one.
    return { ...picked, target: { ...target, isHidden, sticker: isHidden ? null : target.sticker } };
  }, [picked, isHidden]);
  const { boardUuid, row, sheet } = useBoardToPost(draft.target, !draft.archive?.batch);
  const { sent, isPosting, making, problem, post, stop, markHandedOver } = usePosting(id, draft, boardUuid, generation);
  const batch = draft.archive?.batch;
  const receipt =
    batch?.kind === 'queued' && draft.archive ? { id: batch.id, edit: draft.archive.edit, still: null } : sent;
  const select = (edit: Parameters<typeof post>[0]) => {
    if (batch?.kind === 'select' && draft.archive?.current()) {
      batch.add(edit);
      onClose();
    }
  };
  if (!receipt) {
    return (
      <>
        <PostStep
          draft={draft}
          audience={audience}
          board={batch ? null : row}
          isPosting={isPosting}
          making={making}
          problem={problem}
          onPost={batch ? select : post}
          onStop={stop}
          onClose={onClose}
        />
        {batch ? null : sheet}
      </>
    );
  }
  return (
    <SentStep
      draft={draft}
      sent={receipt}
      audience={audience}
      generation={generation}
      onHandedOver={markHandedOver}
      onClose={onClose}
    />
  );
}
