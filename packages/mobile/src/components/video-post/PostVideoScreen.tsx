import { useEffect, useMemo, useState } from 'react';
import { captureAuthCredentialGeneration } from '../../lib/auth-store';
import { usePrivacySettings } from '../../lib/graphql/hooks/use-privacy';
import { audienceOf } from './audience';
import { videoDraft, type VideoDraft } from './open-post-video';
import { PostStep } from './PostStep';
import { SentStep } from './SentStep';
import { useBoardToPost } from './use-board-to-post';
import { useIsHidden } from './use-is-hidden';
import { usePosting } from './use-posting';

export type PostVideoScreenProps = { id: string | undefined; onClose: () => void };

/** Post, and then On its way. A draft lives only as long as the app does, so an old link closes again. */
export function PostVideoScreen({ id, onClose }: PostVideoScreenProps) {
  const [draft] = useState(() => videoDraft(id));
  const isGone = draft === null;
  useEffect(() => {
    if (isGone) {
      onClose();
    }
  }, [isGone, onClose]);
  return draft && id !== undefined ? <OpenDraft id={id} picked={draft} onClose={onClose} /> : null;
}

function OpenDraft({ id, picked, onClose }: { id: string; picked: VideoDraft; onClose: () => void }) {
  // The account that picked it. Nothing here outlives its sign-out.
  const [generation] = useState(captureAuthCredentialGeneration);
  const { data: account } = usePrivacySettings();
  const isHidden = useIsHidden(picked.target);
  const draft = useMemo(() => {
    const { target } = picked;
    // The server draws no sticker of a draft or a hidden climb, and a log didn't say that it is one.
    return { ...picked, target: { ...target, isHidden, sticker: isHidden ? null : target.sticker } };
  }, [picked, isHidden]);
  const audience = audienceOf(draft.target, account);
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
