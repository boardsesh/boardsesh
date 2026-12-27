import { lazy, Suspense, useEffect, useEffectEvent, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { defaultEdit } from '@boardsesh/video-edit';
import { captureAuthCredentialGeneration } from '../../lib/auth-store';
import { shownPost } from '../../lib/climb-videos/shown-video';
import { postViews } from '../../lib/video-post/video-posts';
import type { InstagramSource } from '../video-editor/instagram-source';
import { openVideo } from '../video-player/open-video';
import { GettingVideo } from './GettingVideo';
import { videoDraft, type VideoDraft } from './open-post-video';
import { PostPage } from './PostPage';
import { PostStep } from './PostStep';
import { severalBar } from './several-bar';
import { usePickVideoToPost } from './use-pick-video-to-post';
import { usePlaceToPost } from './use-place-to-post';
import { usePosting, type SentVideo } from './use-posting';
import { useProblemWords } from './use-problem-words';
import type { VideoPostTarget } from './video-post-target';

const ArchiveDraft = lazy(() => import('./ArchiveDraft'));
const InstagramClip = lazy(() => import('./InstagramClip'));
const PostSeveral = lazy(() => import('./PostSeveral'));

export type PostVideoScreenProps = {
  id: string | undefined;
  onClose: () => void;
};

/** The bar and the ground of a page whose code is still loading. */
function PageToCome({ title, onClose }: { title: string; onClose: () => void }) {
  return <PostPage bar={{ title, leading: { kind: 'cancel', onPress: onClose } }}>{null}</PostPage>;
}

/**
 * Post, for one video or for several, and then the page of the video itself. Or Instagram, for a private one.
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
      <Suspense fallback={<PageToCome title="Instagram" onClose={onClose} />}>
        <InstagramClip id={id} clip={opened.instagram} onClose={onClose} />
      </Suspense>
    );
  }
  const draft = opened.video === null ? picked : opened;
  if (draft?.archive) {
    return (
      <Suspense fallback={<PageToCome title={draft.target.climb.name} onClose={onClose} />}>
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

type OpenDraftProps = { id: string; picked: VideoDraft; onClose: () => void };

function OpenDraft({ id, picked, onClose }: OpenDraftProps) {
  // The account that picked it. Nothing here outlives its sign-out.
  const [generation] = useState(captureAuthCredentialGeneration);
  const place = usePlaceToPost(picked);
  const { target, log, board } = place;
  const draft = useMemo(() => ({ ...picked, target }), [picked, target]);
  const { archive, video, bytes } = draft;
  const { sent, isPosting, making, problem, post, stop, handOver } = usePosting(
    id,
    draft,
    { boardUuid: board?.uuid ?? null, begin: log.begin, letGo: log.letGo },
    generation,
  );
  const words = useProblemWords(problem);
  const [opened] = useState(() => archive?.edit ?? defaultEdit(video.seconds * 1000));
  const { t } = useTranslation('video');

  const showSent = useEffectEvent((posted: SentVideo) => {
    const view = postViews.byId(posted.id);
    if (!view) {
      onClose();
      return;
    }
    const release = handOver();
    let isAtInstagram = false;
    const original: InstagramSource = {
      // Whatever the logbook does meanwhile: what was posted is on the log it was posted with.
      target: {
        ...posted.log.target,
        isHidden: target.isHidden,
        sticker: target.isHidden ? null : posted.log.target.sticker,
      },
      uri: video.uri,
      width: video.width,
      height: video.height,
      clipMs: video.seconds * 1000,
      bytes,
      edit: posted.edit,
      isLent: !!archive,
      isSame: archive?.linked?.isSame,
      isSend: true,
      isPosted: true,
      onOpened: () => {
        isAtInstagram = true;
      },
      release: () => release(isAtInstagram),
    };
    openVideo({ video: shownPost(view), justPosted: { original } }, { replaces: true });
  });
  useEffect(() => {
    if (sent) {
      showSent(sent);
    }
  }, [sent]);
  return (
    <>
      <PostStep
        video={video}
        edit={opened}
        place={place}
        isPosting={isPosting || sent !== null}
        making={making}
        canStop={making?.canStop ?? false}
        problem={words}
        savedTrim={archive?.savedTrim}
        isLinked={archive?.linked !== undefined}
        onward={{ kind: 'send', label: t('post.post') }}
        onPost={post}
        onCropped={archive?.saveCrop}
        onStop={stop}
        onClose={onClose}
      />
      {place.sheet}
    </>
  );
}
