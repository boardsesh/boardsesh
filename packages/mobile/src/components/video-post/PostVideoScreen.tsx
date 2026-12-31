import { lazy, Suspense, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { GettingVideo } from './GettingVideo';
import { videoDraft, type VideoDraft } from './open-post-video';
import { OpenDraft } from './OpenDraft';
import { PostPage } from './PostPage';
import { severalBar } from './several-bar';
import { usePickVideoToPost } from './use-pick-video-to-post';
import type { VideoPostTarget } from './video-post-target';

const ArchiveDraft = lazy(() => import('./ArchiveDraft'));
const InstagramClip = lazy(() => import('./InstagramClip'));
const PostSeveral = lazy(() => import('./PostSeveral'));

export type PostVideoScreenProps = {
  id: string | undefined;
  onClose: () => void;
};

/** The bar and the ground of a page whose code is still loading. */
function PageToCome({ title, kind, onClose }: { title: string; kind: 'cancel' | 'close'; onClose: () => void }) {
  return <PostPage bar={{ title, leading: { kind, onPress: onClose } }}>{null}</PostPage>;
}

/**
 * Post, for one video or for several: a look at each, and one page with what goes up. It closes with the tap on Post,
 * and leads back to where they came from: the videos go on without it. Or Instagram, for private videos.
 * Without a video it opens the phone's picker first. A draft lives only as long as the app does, so an old link
 * closes again.
 */
export function PostVideoScreen({ id, onClose }: PostVideoScreenProps) {
  const { t } = useTranslation('video');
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
  if ('several' in opened) {
    return (
      <Suspense
        fallback={
          <PostPage bar={severalBar({ several: opened.several, post: t('post.post'), onClose })}>{null}</PostPage>
        }
      >
        <PostSeveral id={id} several={opened.several} onClose={onClose} />
      </Suspense>
    );
  }
  if ('instagram' in opened) {
    return (
      <Suspense fallback={<PageToCome title="Instagram" kind="cancel" onClose={onClose} />}>
        <InstagramClip id={id} clip={opened.instagram} onClose={onClose} />
      </Suspense>
    );
  }
  const draft = opened.video === null ? picked : opened;
  if (draft?.archive) {
    return (
      <Suspense fallback={<PageToCome title={draft.target.climb.name} kind="close" onClose={onClose} />}>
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
  return stage === 'hidden' ? null : (
    <GettingVideo target={target} isLastOne={stage === 'last-one'} onCancel={onClose} />
  );
}
