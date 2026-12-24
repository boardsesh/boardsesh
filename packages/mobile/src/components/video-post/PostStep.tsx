import { useCallback, useEffect, useMemo, useRef } from 'react';
import { BackHandler } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useIsFocused } from 'expo-router';
import type { VideoPlayer } from 'expo-video';
import type { VideoEdit } from '@boardsesh/video-edit';
import { useUnsavedSheetGuard } from '../../hooks/use-unsaved-sheet-guard';
import { aspectOf } from '../video-compare/stage-layout';
import type { Audience } from './audience';
import type { VideoDraft } from './open-post-video';
import { PlayerStills } from './PlayerStills';
import { PostForm } from './PostForm';
import { PostVideo } from './PostVideo';
import { usePostPreview, type PostPreview } from './use-post-preview';
import type { PostProblem } from './use-posting';
import { useReelHandoff, useReelPlan } from './use-reel-handoff';
import { useVideoEdit } from './use-video-edit';

type PostStepProps = {
  draft: VideoDraft;
  audience: Audience;
  isPosting: boolean;
  problem: PostProblem | null;
  onPost: (edit: VideoEdit, player: VideoPlayer) => void;
  onClose: () => void;
};

function useProblemWords(problem: PostProblem | null): string | null {
  const { t } = useTranslation('video');
  return problem === null
    ? null
    : {
        'signed-out': t('post.signedOut'),
        'file-gone': t('sent.reason.fileGone'),
        'too-large': t('sent.reason.tooLarge'),
        'phone-full': t('sent.reason.phoneFull'),
        unknown: t('post.failed'),
      }[problem];
}

/** The picked video, playing and being trimmed. Its player goes when this does. */
export function PostStep({ draft, audience, isPosting, problem, onPost, onClose }: PostStepProps) {
  const { target, video, bytes } = draft;
  const { uri, seconds } = video;
  const clipMs = seconds * 1000;
  // The edit moves the video, and the video plays what the edit keeps.
  const show = useRef<PostPreview['showAt']>(() => {});
  const editor = useVideoEdit(
    clipMs,
    useCallback((atMs, isDone) => show.current(atMs, isDone), []),
  );
  const { read } = editor;
  const { player, isReady, hasFailed, isPlaying, playhead, toggle, pause, showAt } = usePostPreview(
    uri,
    clipMs,
    read,
    editor.edit.muted,
  );
  show.current = showAt;

  const { requestClose } = useUnsavedSheetGuard({ visible: true, dirty: editor.isEdited, busy: isPosting, onClose });
  const isFocused = useIsFocused();
  useEffect(() => {
    if (!isFocused) {
      return;
    }
    // Android's Back is the same as Cancel, and asks the same question.
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      void requestClose();
      return true;
    });
    return () => back.remove();
  }, [isFocused, requestClose]);

  const post = useCallback(() => {
    pause();
    onPost(read(), player);
  }, [pause, onPost, read, player]);
  const aspect = aspectOf(video);
  const { state } = useReelHandoff(target);
  const plan = useReelPlan({ edit: editor.edit, clipMs, bytes });
  const playback = useMemo(
    () => ({ isPlaying, canPlay: !hasFailed, playhead, toggle, look: showAt }),
    [isPlaying, hasFailed, playhead, toggle, showAt],
  );
  const stills = useCallback(
    (width: number) => (
      <PlayerStills player={player} isReady={isReady} seconds={seconds} aspect={aspect} width={width} />
    ),
    [player, isReady, seconds, aspect],
  );
  return (
    <PostForm
      target={target}
      audience={audience}
      clipMs={clipMs}
      editor={editor}
      playback={playback}
      reel={{ state, plan }}
      video={<PostVideo player={player} aspect={aspect} isReady={isReady} hasFailed={hasFailed} onToggle={toggle} />}
      stills={stills}
      isPosting={isPosting}
      problem={useProblemWords(problem)}
      onCancel={requestClose}
      onPost={post}
    />
  );
}
