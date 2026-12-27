import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { newSticker, withCropFor, withLayout, type VideoEdit, type VideoLayout } from '@boardsesh/video-edit';
import { cropTools } from '../../lib/video-edit/exporter';
import { openingSticker, sanitiseLastSticker } from '../../lib/video-edit/last-sticker';
import { useSetting } from '../../settings';
import { aspectOf } from '../video-compare/stage-layout';
import type { EditPlayback } from '../video-post/edit-playback';
import { usePostPreview, type PostPreview } from '../video-post/use-post-preview';
import { useVideoEdit } from '../video-post/use-video-edit';
import type { InstagramSource } from './instagram-source';

type Known = Parameters<typeof openingSticker>[1];

const stickersFor = (made: ReturnType<typeof openingSticker>) => (made ? [newSticker('first', made)] : []);

/**
 * The copy for Instagram: what is on it, how it plays, and the page for trim and crop, which has an edit of its own
 * until Done. It opens with the sticker they used last.
 */
export function useInstagramEdit(source: InstagramSource, { hasBoard, send }: Known, isBusy: boolean) {
  const { uri, clipMs } = source;
  const aspect = aspectOf(source);
  const [tools] = useState(cropTools);
  const [stored] = useSetting('videoLastSticker');
  // Sharing this one changes the setting, and that is for the next video.
  const [last] = useState(() => sanitiseLastSticker(stored));
  const opening = useMemo(() => openingSticker(last, { hasBoard, send }), [last, hasBoard, send]);
  const [opened] = useState(() => withCropFor({ ...source.edit, layers: [] }, source, tools));
  const [first] = useState(() => stickersFor(opening));

  // The edit moves the video, and the video plays what the edit keeps.
  const show = useRef<PostPreview['showAt']>(() => {});
  const onShow = useCallback((atMs: number, isDone: boolean) => show.current(atMs, isDone), []);
  const editor = useVideoEdit(clipMs, onShow, first, opened);
  const trimmer = useVideoEdit(clipMs, onShow, undefined, opened);
  const [isTrimming, setTrimming] = useState(false);
  const isOnTrim = useRef(false);
  const { read, change, restore, canUndo } = editor;
  const { read: readTrim, restore: startTrim } = trimmer;
  const readShown = useCallback((): VideoEdit => (isOnTrim.current ? readTrim() : read()), [readTrim, read]);
  const preview = usePostPreview(uri, clipMs, readShown, (isTrimming ? trimmer : editor).edit.muted);
  const { showAt, pause, isPlaying, hasFailed, playhead, toggle, showCard } = preview;
  show.current = showAt;

  // The climb and the logbook can come in later than the video. Nothing they did themselves is changed for that.
  const isUntouched = !canUndo && !isTrimming && !isBusy;
  const shownOpening = useRef(opening);
  useEffect(() => {
    if (isUntouched && shownOpening.current !== opening) {
      shownOpening.current = opening;
      restore({ ...read(), layers: stickersFor(opening) });
    }
  }, [opening, isUntouched, restore, read]);

  const openTrim = useCallback(() => {
    pause();
    // Without its stickers, so the board before the video doesn't play here either.
    startTrim({ ...read(), layers: [] });
    isOnTrim.current = true;
    setTrimming(true);
  }, [pause, startTrim, read]);
  const closeTrim = useCallback(() => {
    pause();
    isOnTrim.current = false;
    setTrimming(false);
    showAt(read().trim.startMs, true);
  }, [pause, showAt, read]);
  const finishTrim = useCallback(
    (layout: VideoLayout) => {
      const { trim, muted } = readTrim();
      // The cover was a moment of the old trim. Without one it is in the middle of the new one.
      change((now) => withLayout({ ...now, trim, muted, coverAtMs: null }, aspect, layout), 'trim and crop');
      closeTrim();
    },
    [readTrim, change, aspect, closeTrim],
  );
  const playback = useMemo<EditPlayback>(
    () => ({ isPlaying, canPlay: !hasFailed, playhead, toggle, look: showAt, showCard }),
    [isPlaying, hasFailed, playhead, toggle, showAt, showCard],
  );
  return { aspect, tools, opened, editor, trimmer, isTrimming, openTrim, closeTrim, finishTrim, playback, preview };
}
