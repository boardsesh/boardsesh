import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, BackHandler } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useIsFocused } from 'expo-router';
import {
  canCrop,
  cropOf,
  defaultEdit,
  isCropped,
  isSameEdit,
  isSamePost,
  LONGEST_MS,
  mostZoomOf,
  withCropFor,
  withLayout,
  type ClipCrop,
  type VideoEdit,
  type VideoLayout,
  type VideoTrim,
} from '@boardsesh/video-edit';
import { useUnsavedSheetGuard } from '../../hooks/use-unsaved-sheet-guard';
import type { PickedVideo } from '../../lib/video-compare/new-comparison';
import { PlainVideo } from '../video-compare/PlainVideo';
import { aspectOf } from '../video-compare/stage-layout';
import { CropView } from './CropView';
import type { EditPlayback } from './edit-playback';
import { LastAttempt } from './LastAttempt';
import { PlayerStills } from './PlayerStills';
import { PostSendView, type PostNotice } from './PostSendView';
import type { PostMenu } from './PostTools';
import { PostVideo, VideoNotice } from './PostVideo';
import { useClimbCaption } from './use-climb-caption';
import type { PlaceToPost } from './use-place-to-post';
import { usePostPreview, type PostPreview } from './use-post-preview';
import { useVideoEdit } from './use-video-edit';

type PostStepProps = {
  video: PickedVideo;
  /** How it opens. */
  edit: VideoEdit;
  place: Pick<PlaceToPost, 'target' | 'log' | 'problem' | 'isSettled' | 'needsAnswer' | 'onChange'>;
  /** "1 of 2", or null for the name of its climb. */
  title?: string | null;
  /** Which video this is, so that a menu left open never acts on the next one. */
  videoKey: string;
  /** What they said yes to earlier. Nothing is asked again then, until they change something. */
  approvedEdit?: VideoEdit | null;
  /** Leads to the page before it, without a question: what they changed here is kept. */
  onBack?: ((edit: VideoEdit, isChanged: boolean) => void) | null;
  /** Leaving also throws away a yes, or what they changed for another one of several. */
  hasOtherChanges?: boolean;
  /** What is wrong with it, in a few words. A problem goes first. */
  look?: PostNotice | null;
  /** They called the video before this one an attempt. Undo leaves this page, so it is told what changed here. */
  lastAttempt?: { hasFailed: boolean; onUndo: (edit: VideoEdit, isChanged: boolean) => void } | null;
  /** It was filed as a send for them, and going on is their word that it is one. */
  isFiledForThem?: boolean;
  /** The frame of a post cuts a part of it off, and nobody has said which. */
  needsCrop: boolean;
  /** The part that they kept of a private video. It can be longer than a post. */
  savedTrim?: VideoTrim;
  menu: Omit<PostMenu, 'onChangeLog'>;
  isPosting: boolean;
  problem: string | null;
  /** Their yes to this video. `isChanged`: leaving would throw away a trim, a crop or a log that they chose here. */
  onNext: (edit: VideoEdit, isChanged: boolean) => void;
  /** This is not what they said yes to any more. */
  onOther?: () => void;
  /** Keep a local edit if the log or board changes while this page is open. */
  onPauseEdit?: (edit: VideoEdit) => void;
  /** A crop is worth keeping, also when this is not posted. Null for all of the video, as it was filmed. */
  onCropped?: (crop: ClipCrop | null) => void;
  onClose: () => void;
};

/** A video that is about to be posted, playing and being trimmed. Its player goes when this does. */
export function PostStep({
  video,
  edit: openedWith,
  place,
  title = null,
  videoKey,
  approvedEdit = null,
  onBack = null,
  hasOtherChanges = false,
  look = null,
  lastAttempt = null,
  isFiledForThem = false,
  needsCrop,
  savedTrim,
  menu,
  isPosting,
  problem,
  onNext,
  onOther,
  onPauseEdit,
  onCropped,
  onClose,
}: PostStepProps) {
  const { t } = useTranslation('video');
  const caption = useClimbCaption(place.target);
  const { uri, seconds } = video;
  const clipMs = seconds * 1000;
  const aspect = aspectOf(video);
  const hasCrop = canCrop(video);
  const [opened] = useState(() => withCropFor(openedWith, video));
  // The edit moves the video, and the video plays what the edit keeps.
  const show = useRef<PostPreview['showAt']>(() => {});
  const editor = useVideoEdit(
    clipMs,
    useCallback((atMs, isDone) => show.current(atMs, isDone), []),
    undefined,
    opened,
  );
  const { read, change, edit, isEdited } = editor;
  useLayoutEffect(
    () => () => {
      if (onPauseEdit && !isSameEdit(read(), opened)) {
        onPauseEdit(read());
      }
    },
    [onPauseEdit, opened, read],
  );
  const { player, isReady, hasFailed, isPlaying, playhead, toggle, pause, showAt, showCard } = usePostPreview(
    uri,
    clipMs,
    read,
    edit.muted,
  );
  show.current = showAt;

  const [isCropping, setCropping] = useState(false);
  const isApproved = approvedEdit !== null;
  const [isCropSeen, setCropSeen] = useState(isApproved);
  const isCropOpen = needsCrop && hasCrop && !isCropSeen;
  // A minute of a longer one is marked from the start. They pick another part, or say that this is it.
  const [isTrimSeen] = useState(isApproved);
  const wasTooLong = (savedTrim ? savedTrim.endMs - savedTrim.startMs : clipMs) > LONGEST_MS;
  const suggested = savedTrim
    ? { startMs: Math.max(savedTrim.startMs, savedTrim.endMs - LONGEST_MS), endMs: savedTrim.endMs }
    : defaultEdit(clipMs).trim;
  const isAsSuggested = edit.trim.startMs === suggested.startMs && edit.trim.endMs === suggested.endMs;
  const isTrimOpen = wasTooLong && !isTrimSeen && isAsSuggested;
  const [isStripMarked, setStripMarked] = useState(false);
  const backToPost = useCallback(() => setCropping(false), []);
  const openCrop = useCallback(() => {
    pause();
    setCropping(true);
  }, [pause]);
  const finishCrop = useCallback(
    (crop: VideoLayout) => {
      const { layout } = change((now) => withLayout(now, aspect, crop), 'crop');
      if (layout) {
        const { fit: _, ...kept } = layout;
        onCropped?.(kept);
      } else {
        onCropped?.(null);
      }
      setCropSeen(true);
      backToPost();
    },
    [change, aspect, backToPost, onCropped],
  );

  const isOther = approvedEdit !== null && !isSamePost(edit, withCropFor(approvedEdit, video), aspect);
  useEffect(() => {
    if (isOther) {
      onOther?.();
    }
  }, [isOther, onOther]);
  // The sound is one tap to put back, so it isn't worth a question.
  const isChanged = !isSameEdit({ ...edit, muted: opened.muted }, opened) || place.log.isChanged;
  const { pin } = place.log;
  useEffect(() => {
    if (isEdited) {
      pin();
    }
  }, [isEdited, pin]);
  const { requestClose } = useUnsavedSheetGuard({
    visible: true,
    dirty: isChanged || hasOtherChanges,
    busy: isPosting,
    onClose,
  });
  const goBack = useCallback(() => {
    if (!isPosting) {
      onBack?.(read(), isChanged);
    }
  }, [isPosting, onBack, read, isChanged]);
  const leave = onBack ? goBack : requestClose;
  const leading = { kind: onBack ? 'back' : 'close', onPress: leave } as const;
  const isFocused = useIsFocused();
  useEffect(() => {
    if (!isFocused) {
      return;
    }
    // Android's Back is the same as the way out of the page that shows. On the first page it asks the same question.
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (isCropping) {
        backToPost();
      } else {
        leave();
      }
      return true;
    });
    return () => back.remove();
  }, [isFocused, isCropping, backToPost, leave]);

  const { isSettled, needsAnswer, onChange: changePlace } = place;
  const goOn = () => {
    pause();
    if (isCropOpen) {
      setCropping(true);
    } else if (isTrimOpen && !isStripMarked) {
      setStripMarked(true);
      AccessibilityInfo.announceForAccessibility(t('post.long'));
    } else if (!isSettled) {
      changePlace?.();
    } else {
      onNext(read(), isChanged);
    }
  };
  // The handles can go further than the part of a private video that they kept.
  const isOutside =
    savedTrim !== undefined && (edit.trim.startMs < savedTrim.startMs || edit.trim.endMs > savedTrim.endMs);
  const wrong = place.problem ?? problem ?? (isOutside ? t('post.outsideTrim') : null);
  const notice = wrong === null ? look : { words: wrong, onPress: place.problem === null ? null : changePlace };
  const isAnswered = isApproved && !isOther;
  // Nobody can say that it is their send before they can see it, or when this phone can't show it.
  const isSeen = !isFiledForThem || isAnswered || isReady;
  const playback = useMemo<EditPlayback>(
    () => ({ isPlaying, canPlay: !hasFailed, playhead, toggle, look: showAt, showCard }),
    [isPlaying, hasFailed, playhead, toggle, showAt, showCard],
  );
  const stills = useCallback(
    (width: number) => (
      <PlayerStills player={player} isReady={isReady} seconds={seconds} aspect={aspect} width={width} />
    ),
    [player, isReady, seconds, aspect],
  );
  const picture = <PlainVideo player={player} />;
  const cover = <VideoNotice isReady={isReady} hasFailed={hasFailed} />;
  if (isCropping) {
    return (
      <CropView
        aspect={aspect}
        first={cropOf(edit, aspect)}
        mostZoom={mostZoomOf(video)}
        playback={playback}
        notice={cover}
        onCancel={backToPost}
        onDone={finishCrop}
      >
        {picture}
      </CropView>
    );
  }
  return (
    <PostSendView
      title={title ?? caption.name}
      caption={caption.line}
      videoKey={videoKey}
      clipMs={clipMs}
      editor={editor}
      playback={playback}
      video={
        <PostVideo
          aspect={aspect}
          crop={isCropped(edit, aspect) ? cropOf(edit, aspect) : null}
          notice={cover}
          canPlay={isReady}
          isPlaying={isPlaying}
          onToggle={toggle}
        >
          {picture}
        </PostVideo>
      }
      stills={stills}
      above={
        lastAttempt && (
          <LastAttempt hasFailed={lastAttempt.hasFailed} onUndo={() => lastAttempt.onUndo(read(), isChanged)} />
        )
      }
      notice={notice}
      onCrop={hasCrop ? openCrop : null}
      needsCrop={isCropOpen}
      needsTrim={isTrimOpen}
      isStripMarked={isTrimOpen && isStripMarked}
      menu={{ ...menu, onChangeLog: place.log.canPick ? changePlace : null }}
      isFiledForThem={isFiledForThem}
      isAnswered={isAnswered}
      leading={leading}
      isBusy={isPosting}
      canGoOn={isSeen && (isCropOpen || isSettled || needsAnswer)}
      onNext={goOn}
    />
  );
}
