import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useIsFocused } from 'expo-router';
import type { VideoPlayer } from 'expo-video';
import {
  canCrop,
  cropOf,
  defaultEdit,
  isCropped,
  isSamePost,
  layoutOf,
  mostZoomOf,
  onTopOf,
  withCropFor,
  withLayout,
  type VideoEdit,
  type VideoLayout,
} from '@boardsesh/video-edit';
import { useUnsavedSheetGuard } from '../../hooks/use-unsaved-sheet-guard';
import { shownTabs, useEditorTabs } from '../../lib/video-edit/editor-tabs';
import { canDrawOnVideo, canOpenVideo, cropTools } from '../../lib/video-edit/exporter';
import { firstStickers, useFirstSticker } from '../../lib/video-edit/first-sticker';
import { PlainVideo } from '../video-compare/PlainVideo';
import { aspectOf } from '../video-compare/stage-layout';
import { VideoEditor } from '../video-editor/VideoEditor';
import type { Audience } from './audience';
import { CropView } from './CropView';
import type { VideoDraft } from './open-post-video';
import { PlayerStills } from './PlayerStills';
import { PostForm, type PostFormProps } from './PostForm';
import { PostVideo, VideoNotice } from './PostVideo';
import { usePostPreview, type PostPreview } from './use-post-preview';
import type { PostProblem } from './use-posting';
import { useReelHandoff, useReelPlan } from './use-reel-handoff';
import type { MakingCopy } from './use-smaller-copy';
import { useVideoEdit } from './use-video-edit';

/** A second tap on Cancel within this was still for the copy. */
const STILL_FOR_THE_COPY_MS = 600;

type PostStepProps = {
  draft: VideoDraft;
  audience: Audience;
  log: PostFormProps['log'];
  board: PostFormProps['board'];
  isPosting: boolean;
  making: MakingCopy | null;
  problem: PostProblem | null;
  onPost: (edit: VideoEdit, player: VideoPlayer) => void;
  /** Stops the smaller copy, and leaves the page as it is. */
  onStop: () => void;
  onClose: () => void;
};

function useProblemWords(problem: PostProblem | null): string | null {
  const { t } = useTranslation('video');
  if (problem === null || typeof problem === 'object') {
    return problem?.words ?? null;
  }
  return {
    'signed-out': t('post.signedOut'),
    'file-gone': t('sent.reason.fileGone'),
    'too-large': t('sent.reason.tooLarge'),
    'phone-full': t('sent.reason.phoneFull'),
    'not-smaller': t('post.notSmaller'),
    'not-cropped': t('post.notCropped'),
    'wrong-length': t('post.failed'),
    changed: t('post.changed'),
    unknown: t('post.failed'),
  }[problem];
}

/**
 * Cancel, and Android's Back: stops the copy while it is being made, and leaves the page otherwise. Not right
 * after the copy, whether that was stopped or failed by itself. Leaving gives up the video, and a large one
 * takes a minute to get out of Photos again.
 */
function useWayOut(making: MakingCopy | null, onStop: () => void, onLeave: () => void) {
  const isMaking = making !== null;
  const copyEndedAt = useRef(-Infinity);
  useEffect(() => {
    if (!isMaking) {
      return;
    }
    return () => {
      copyEndedAt.current = Date.now();
    };
  }, [isMaking]);
  const canStop = making?.canStop === true;
  return useCallback(() => {
    if (canStop) {
      onStop();
    } else if (Date.now() - copyEndedAt.current > STILL_FOR_THE_COPY_MS) {
      onLeave();
    }
  }, [canStop, onStop, onLeave]);
}

/** The picked video, playing and being trimmed, here or in the editor. Its player goes when this does. */
export function PostStep({
  draft,
  audience,
  log,
  board,
  isPosting,
  making,
  problem,
  onPost,
  onStop,
  onClose,
}: PostStepProps) {
  const { target, video, bytes } = draft;
  const { uri, seconds } = video;
  const clipMs = seconds * 1000;
  const aspect = aspectOf(video);
  const [canDraw] = useState(canDrawOnVideo);
  const [canOpen] = useState(canOpenVideo);
  const [tools] = useState(cropTools);
  const hasCrop = canCrop(video, tools);
  const select = draft.archive?.batch?.kind === 'select' ? draft.archive.batch : null;
  const isRevisiting = select?.revisiting === true;
  const tabs = shownTabs(useEditorTabs(), canDraw);
  const firstSticker = useFirstSticker();
  const [first] = useState(() =>
    isRevisiting
      ? []
      : firstStickers(firstSticker, { canDraw, hasBoard: target.sticker !== null && Boolean(target.frames) }),
  );
  const [opened] = useState(() => withCropFor(draft.archive?.edit ?? defaultEdit(clipMs), video, tools));
  // The edit moves the video, and the video plays what the edit keeps.
  const show = useRef<PostPreview['showAt']>(() => {});
  const editor = useVideoEdit(
    clipMs,
    useCallback((atMs, isDone) => show.current(atMs, isDone), []),
    first,
    opened,
  );
  const { read, forget } = editor;
  const { player, isReady, hasFailed, isPlaying, playhead, toggle, pause, showAt, showCard } = usePostPreview(
    uri,
    clipMs,
    read,
    editor.edit.muted,
  );
  show.current = showAt;

  /** One filmed sideways loses most of its picture, so what stays of it comes first. */
  const [page, setPage] = useState<'post' | 'edit' | 'crop'>(() =>
    hasCrop && video.width > video.height && !isRevisiting ? 'crop' : 'post',
  );
  /** Until then they have not seen the sticker that goes along by itself. */
  const [hasBeenEditing, setBeenEditing] = useState(false);
  const openEditor = useCallback(() => {
    // Undo in there goes back to how it was opened, and no further.
    forget();
    setPage('edit');
    setBeenEditing(true);
  }, [forget]);
  const backToPost = useCallback(() => setPage('post'), []);
  const openCrop = useCallback(() => {
    // There is no button for it there.
    pause();
    setPage('crop');
  }, [pause]);
  const { change } = editor;
  const finishCrop = useCallback(
    (crop: VideoLayout) => {
      // A Fit that they picked for Instagram stays.
      change((now) => withLayout(now, aspect, { ...crop, fit: layoutOf(now, aspect).fit }), 'crop');
      backToPost();
    },
    [change, aspect, backToPost],
  );

  // They said yes to what it was. Any other video has to be added again, also when they leave without doing that.
  const isOther = isRevisiting && !isSamePost(editor.edit, opened, aspect);
  useEffect(() => {
    if (isOther) {
      select?.takeBack();
    }
  }, [isOther, select]);

  const { isEdited } = editor;
  const { pin } = log;
  useEffect(() => {
    if (isEdited) {
      pin();
    }
  }, [isEdited, pin]);
  const { requestClose } = useUnsavedSheetGuard({ visible: true, dirty: isEdited, busy: isPosting, onClose });
  const cancel = useWayOut(making, onStop, requestClose);
  const isFocused = useIsFocused();
  useEffect(() => {
    // The editor takes Back for itself.
    if (!isFocused || page === 'edit') {
      return;
    }
    // Android's Back is the same as Cancel of the page that shows. On Post it asks the same question.
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (page === 'crop') {
        backToPost();
      } else {
        cancel();
      }
      return true;
    });
    return () => back.remove();
  }, [isFocused, page, backToPost, cancel]);

  const post = useCallback(() => {
    pause();
    onPost(read(), player);
  }, [pause, onPost, read, player]);
  const onTop = canDraw ? onTopOf(editor.edit, target.sticker !== null) : 'nothing';
  const isDrawn = onTop === 'drawn';
  const { state } = useReelHandoff(target, isDrawn);
  const plan = useReelPlan({ edit: editor.edit, clipMs, bytes, isDrawn });
  const playback = useMemo(
    () => ({ isPlaying, canPlay: !hasFailed, playhead, toggle, look: showAt, showCard }),
    [isPlaying, hasFailed, playhead, toggle, showAt, showCard],
  );
  const stills = useCallback(
    (width: number) => (
      <PlayerStills player={player} isReady={isReady} seconds={seconds} aspect={aspect} width={width} />
    ),
    [player, isReady, seconds, aspect],
  );
  const problemWords = useProblemWords(problem);
  const picture = <PlainVideo player={player} />;
  const notice = <VideoNotice isReady={isReady} hasFailed={hasFailed} />;
  if (page === 'crop') {
    return (
      <CropView
        aspect={aspect}
        first={cropOf(editor.edit, aspect)}
        mostZoom={mostZoomOf(video, tools)}
        notice={notice}
        onCancel={backToPost}
        onDone={finishCrop}
      >
        {picture}
      </CropView>
    );
  }
  if (page === 'edit') {
    return (
      <VideoEditor
        target={target}
        clipMs={clipMs}
        aspect={aspect}
        editor={editor}
        playback={playback}
        tabs={tabs}
        canDraw={canDraw}
        canOpen={canOpen}
        video={picture}
        notice={notice}
        stills={stills}
        onDone={backToPost}
      />
    );
  }
  return (
    <PostForm
      target={target}
      audience={audience}
      log={log}
      board={board}
      clipMs={clipMs}
      savedTrim={draft.archive?.savedTrim}
      editor={editor}
      playback={playback}
      reel={{ state, plan, hasStickers: isDrawn || (hasBeenEditing && onTop !== 'nothing') }}
      video={
        <PostVideo
          aspect={aspect}
          crop={tools.canCrop && isCropped(editor.edit, aspect) ? cropOf(editor.edit, aspect) : null}
          notice={notice}
          canPlay={isReady}
          onToggle={toggle}
        >
          {picture}
        </PostVideo>
      }
      stills={stills}
      isPosting={isPosting}
      making={making}
      problem={problemWords}
      onCancel={cancel}
      onEdit={tabs.length > 0 ? openEditor : null}
      onCrop={hasCrop ? openCrop : null}
      isLinked={draft.archive?.linked !== undefined}
      selecting={select !== null}
      onPost={post}
    />
  );
}
