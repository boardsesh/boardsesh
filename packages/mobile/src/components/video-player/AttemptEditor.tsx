import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useIsFocused } from 'expo-router';
import { useTranslation } from 'react-i18next';
import {
  canCrop,
  defaultEdit,
  isFullScreenPortrait,
  layoutOf,
  mostZoomOf,
  withLayout,
  type VideoEdit,
  type VideoLayout,
} from '@boardsesh/video-edit';
import { cropPatch, savedCrop, trimPatch } from '../../lib/attempts/clip-edit';
import type { Attempt, AttemptEdit } from '../../lib/attempts/types';
import type { Archive } from '../../lib/attempts/use-archive';
import { cropTools } from '../../lib/video-edit/exporter';
import { PlainVideo } from '../video-compare/PlainVideo';
import { aspectOf } from '../video-compare/stage-layout';
import type { EditPlayback } from '../video-post/edit-playback';
import { PlayerStills } from '../video-post/PlayerStills';
import { VideoNotice } from '../video-post/PostVideo';
import { TrimAndCrop } from '../video-post/TrimAndCrop';
import { usePostPreview, type PostPreview } from '../video-post/use-post-preview';
import { useVideoEdit } from '../video-post/use-video-edit';

type AttemptEditorProps = {
  /** The way it was when `uri` was opened. What they pick here is about that video, whatever becomes of it. */
  attempt: Attempt;
  uri: string;
  archive: Archive;
  /** `isOutdated`: the video at `uri` is not the one in their photos any more. */
  onClose: (isOutdated: boolean) => void;
  onSaved: (changed: AttemptEdit) => void;
};

/**
 * Trim and crop, in place of the page it was opened from, so going back from it is the player again. It is saved with
 * the private video, and the video itself stays whole.
 */
export function AttemptEditor({ attempt, uri, archive, onClose, onSaved }: AttemptEditorProps) {
  const { t } = useTranslation('video');
  const { durationMs: clipMs } = attempt;
  const aspect = aspectOf(attempt);
  const [tools] = useState(cropTools);
  const [opened] = useState<VideoEdit>(() => {
    const crop = savedCrop(attempt, tools);
    const trim = { startMs: attempt.startMs, endMs: attempt.endMs };
    return { ...defaultEdit(clipMs), trim, ...(crop && { layout: crop }) };
  });
  const show = useRef<PostPreview['showAt']>(() => {});
  const onShow = useCallback((atMs: number, isDone: boolean) => show.current(atMs, isDone), []);
  const editor = useVideoEdit(clipMs, onShow, undefined, opened, clipMs);
  const preview = usePostPreview(uri, clipMs, editor.read, true);
  const { player, isReady, hasFailed, isPlaying, playhead, toggle, pause, showAt, showCard } = preview;
  show.current = showAt;
  const playback = useMemo<EditPlayback>(
    () => ({ isPlaying, canPlay: !hasFailed, playhead, toggle, look: showAt, showCard }),
    [isPlaying, hasFailed, playhead, toggle, showAt, showCard],
  );
  // Another screen can come over it, such as one from a notification. What they did waits here.
  const isFocused = useIsFocused();
  useEffect(() => {
    if (!isFocused) {
      pause();
    }
  }, [isFocused, pause]);

  const [isSaving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const isOutdated = useRef(false);
  const save = async (layout: VideoLayout) => {
    if (isSaving || !archive.current()) {
      return;
    }
    pause();
    const { trim } = editor.read();
    const isTrimmed = trim.startMs !== opened.trim.startMs || trim.endMs !== opened.trim.endMs;
    const laid = withLayout(opened, aspect, layout);
    if (!isTrimmed && laid === opened) {
      onClose(isOutdated.current);
      return;
    }
    const patch: AttemptEdit = {
      ...(isTrimmed && trimPatch(trim)),
      ...(laid !== opened && cropPatch(laid.layout?.fit === 'fill' ? laid.layout : null)),
    };
    setSaving(true);
    setProblem(null);
    try {
      if (!(await archive.links.isSame(attempt))) {
        isOutdated.current = true;
        setProblem(t('linked.changed'));
        return;
      }
      await archive.update(attempt.id, patch);
      if (archive.current()) {
        onSaved(patch);
      }
    } catch {
      setProblem(t('attempts.changeFailed'));
    } finally {
      setSaving(false);
    }
  };
  const stills = useCallback(
    (width: number) => (
      <PlayerStills player={player} isReady={isReady} seconds={clipMs / 1000} aspect={aspect} width={width} />
    ),
    [player, isReady, clipMs, aspect],
  );
  const mayCrop = canCrop(attempt, tools);
  return (
    <TrimAndCrop
      clipMs={clipMs}
      longestMs={clipMs}
      aspect={aspect}
      editor={editor}
      playback={playback}
      first={layoutOf(opened, aspect)}
      mostZoom={mostZoomOf(attempt, tools)}
      canCrop={mayCrop}
      hasBars={mayCrop && !isFullScreenPortrait(attempt)}
      hasSound={false}
      isSaving={isSaving}
      problem={problem}
      video={<PlainVideo player={player} />}
      notice={<VideoNotice isReady={isReady} hasFailed={hasFailed} />}
      stills={stills}
      onCancel={() => onClose(isOutdated.current)}
      onDone={(layout) => void save(layout)}
    />
  );
}
