import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useIsFocused } from 'expo-router';
import {
  canCrop,
  cropOf,
  isCropped,
  isSamePost,
  mostZoomOf,
  withCropFor,
  withLayout,
  type ClipCrop,
  type VideoEdit,
  type VideoLayout,
  type VideoTrim,
} from '@boardsesh/video-edit';
import { useGradeFormat } from '../../hooks/use-grade-format';
import { useUnsavedSheetGuard } from '../../hooks/use-unsaved-sheet-guard';
import type { PickedVideo } from '../../lib/video-compare/new-comparison';
import { cropTools } from '../../lib/video-edit/exporter';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';
import { climbLine } from '../video-compare/climb-line';
import { PlainVideo } from '../video-compare/PlainVideo';
import { aspectOf } from '../video-compare/stage-layout';
import { CropView } from './CropView';
import type { EditPlayback } from './edit-playback';
import { PlayerStills } from './PlayerStills';
import { PostSendView, type PostSendViewProps, type PostStepOf } from './PostSendView';
import { PostVideo, VideoNotice } from './PostVideo';
import { SavedTrimNote } from './SavedTrimNote';
import type { PlaceToPost } from './use-place-to-post';
import { usePostPreview, type PostPreview } from './use-post-preview';
import type { MakingCopy } from './use-smaller-copy';
import { useVideoEdit } from './use-video-edit';

/** A second tap on Cancel within this was still for the copy. */
const STILL_FOR_THE_COPY_MS = 600;

type PostStepProps = {
  video: PickedVideo;
  /** How it opens. */
  edit: VideoEdit;
  place: Pick<PlaceToPost, 'target' | 'row' | 'newLog' | 'isReady' | 'problem' | 'log'>;
  /** Which one of several sends, or null for one. */
  step?: PostStepOf | null;
  /** What they said yes to earlier, for one of several. It doesn't open in Crop by itself then. */
  approvedEdit?: VideoEdit | null;
  /** Leads to the one before it, without a question: what they changed here is kept. */
  onBack?: ((edit: VideoEdit) => void) | null;
  /** Leaving throws something away, whatever they changed here. */
  hasMore?: boolean;
  isPosting: boolean;
  /** The copy that is cropped or made smaller. */
  making: MakingCopy | null;
  /** The bar's way out stops what goes on instead of leaving. */
  canStop: boolean;
  problem: string | null;
  /** The part that they kept of a private video. */
  savedTrim?: VideoTrim;
  /** The video is in the climber's own photos, where they can change it later. */
  isLinked?: boolean;
  onward: Pick<PostSendViewProps['onward'], 'kind' | 'label'>;
  onPost: (edit: VideoEdit) => void;
  /** This is not what they said yes to any more. */
  onOther?: () => void;
  /** A crop is worth keeping, also when this is not posted. Null for all of the video, as it was filmed. */
  onCropped?: (crop: ClipCrop | null) => void;
  onStop: () => void;
  onClose: () => void;
};

/**
 * Cancel, and Android's Back: stops the copy while it is being made, and leaves the page otherwise. Not right
 * after the copy, whether that was stopped or failed by itself. Leaving gives up the video, and a large one
 * takes a minute to get out of Photos again.
 */
function useWayOut(isMaking: boolean, canStop: boolean, onStop: () => void, onLeave: () => void) {
  const copyEndedAt = useRef(-Infinity);
  useEffect(() => {
    if (!isMaking) {
      return;
    }
    return () => {
      copyEndedAt.current = Date.now();
    };
  }, [isMaking]);
  return useCallback(() => {
    if (canStop) {
      onStop();
    } else if (Date.now() - copyEndedAt.current > STILL_FOR_THE_COPY_MS) {
      onLeave();
    }
  }, [canStop, onStop, onLeave]);
}

/** A video that is about to be posted, playing and being trimmed. Its player goes when this does. */
export function PostStep({
  video,
  edit: openedWith,
  place,
  step = null,
  approvedEdit = null,
  onBack = null,
  hasMore = false,
  isPosting,
  making,
  canStop,
  problem,
  savedTrim,
  isLinked = false,
  onward,
  onPost,
  onOther,
  onCropped,
  onStop,
  onClose,
}: PostStepProps) {
  const { t } = useTranslation('video');
  const { formatGrade } = useGradeFormat();
  const { climb, difficulty } = place.target;
  const { uri, seconds } = video;
  const clipMs = seconds * 1000;
  const aspect = aspectOf(video);
  const [tools] = useState(cropTools);
  const hasCrop = canCrop(video, tools);
  const [opened] = useState(() => withCropFor(openedWith, video, tools));
  // The edit moves the video, and the video plays what the edit keeps.
  const show = useRef<PostPreview['showAt']>(() => {});
  const editor = useVideoEdit(
    clipMs,
    useCallback((atMs, isDone) => show.current(atMs, isDone), []),
    undefined,
    opened,
  );
  const { read, change, edit, isEdited } = editor;
  const { player, isReady, hasFailed, isPlaying, playhead, toggle, pause, showAt, showCard } = usePostPreview(
    uri,
    clipMs,
    read,
    edit.muted,
  );
  show.current = showAt;

  /** One filmed sideways loses most of its picture, so what stays of it comes first. */
  const [isCropping, setCropping] = useState(
    () => hasCrop && video.width > video.height && approvedEdit === null && openedWith.layout === undefined,
  );
  const backToPost = useCallback(() => setCropping(false), []);
  const openCrop = useCallback(() => {
    // There is no button for it there.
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
      backToPost();
    },
    [change, aspect, backToPost, onCropped],
  );

  const isOther = approvedEdit !== null && !isSamePost(edit, withCropFor(approvedEdit, video, tools), aspect);
  useEffect(() => {
    if (isOther) {
      onOther?.();
    }
  }, [isOther, onOther]);
  const { pin } = place.log;
  useEffect(() => {
    if (isEdited) {
      pin();
    }
  }, [isEdited, pin]);
  const { requestClose } = useUnsavedSheetGuard({
    visible: true,
    dirty: isEdited || hasMore,
    busy: isPosting,
    onClose,
  });
  const goBack = () => {
    if (!isPosting) {
      onBack?.(read());
    }
  };
  const leave = useWayOut(making !== null, canStop, onStop, onBack ? goBack : requestClose);
  const isFocused = useIsFocused();
  useEffect(() => {
    if (!isFocused) {
      return;
    }
    // Android's Back is the same as the way out of the page that shows. On Post it asks the same question.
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

  const post = useCallback(() => {
    pause();
    onPost(read());
  }, [pause, onPost, read]);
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
  const notice = <VideoNotice isReady={isReady} hasFailed={hasFailed} />;
  if (isCropping) {
    return (
      <CropView
        aspect={aspect}
        first={cropOf(edit, aspect)}
        mostZoom={mostZoomOf(video, tools)}
        notice={notice}
        onCancel={backToPost}
        onDone={finishCrop}
      >
        {picture}
      </CropView>
    );
  }
  return (
    <PostSendView
      climbName={climb.name}
      climbLine={climbLine({ ...climb, difficulty }, formatGrade, t)}
      step={step}
      clipMs={clipMs}
      editor={editor}
      playback={playback}
      video={
        <PostVideo
          aspect={aspect}
          crop={tools.canCrop && isCropped(edit, aspect) ? cropOf(edit, aspect) : null}
          notice={notice}
          canPlay={isReady}
          onToggle={toggle}
        >
          {picture}
        </PostVideo>
      }
      stills={stills}
      place={place.row}
      newLog={place.newLog}
      isPosting={isPosting}
      making={making}
      problem={place.problem ?? problem}
      notes={
        <>
          {savedTrim ? <SavedTrimNote saved={savedTrim} posting={edit.trim} /> : null}
          {isLinked ? (
            <Text variant="footnote" color={storyColors.secondaryLabel}>
              {t('post.copyNote')}
            </Text>
          ) : null}
        </>
      }
      onCrop={hasCrop ? openCrop : null}
      leading={{ kind: onBack ? 'back' : 'cancel', onPress: leave, disabled: isPosting && !canStop }}
      onward={{ ...onward, disabled: !place.isReady, onPress: post }}
    />
  );
}
