import { useEffect, useMemo, useState } from 'react';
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

export type PostVideoScreenProps = {
  id: string | undefined;
  onClose: () => void;
  /** Only a screen that opens the phone's picker itself has nothing to see at first. */
  onShownChange?: (isShown: boolean) => void;
};

/**
 * Post, and then On its way. Without a video it opens the phone's picker first. A draft lives only as long as
 * the app does, so an old link closes again.
 */
export function PostVideoScreen({ id, onClose, onShownChange }: PostVideoScreenProps) {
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
  return draft ? (
    <OpenDraft id={id} picked={draft} onClose={onClose} />
  ) : (
    <PickVideo id={id} target={opened.target} onPicked={setPicked} onShownChange={onShownChange} onClose={onClose} />
  );
}

type PickVideoProps = Omit<PostVideoScreenProps, 'id'> & {
  id: string;
  target: VideoPostTarget;
  onPicked: (draft: VideoDraft) => void;
};

function PickVideo({ id, target, onPicked, onShownChange, onClose }: PickVideoProps) {
  const stage = usePickVideoToPost({ draftId: id, target, onPicked, onShownChange, onClose });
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
  const { boardUuid, row, sheet } = useBoardToPost(draft.target);
  const { sent, isPosting, making, problem, post, stop, markHandedOver } = usePosting(id, draft, boardUuid, generation);
  if (!sent) {
    return (
      <>
        <PostStep
          draft={draft}
          audience={audience}
          board={row}
          isPosting={isPosting}
          making={making}
          problem={problem}
          onPost={post}
          onStop={stop}
          onClose={onClose}
        />
        {sheet}
      </>
    );
  }
  return (
    <SentStep
      draft={draft}
      sent={sent}
      audience={audience}
      generation={generation}
      onHandedOver={markHandedOver}
      onClose={onClose}
    />
  );
}
