import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { newSticker, withCropFor, withLayout, type VideoEdit, type VideoLayout } from '@boardsesh/video-edit';
import { cropTools } from '../../lib/video-edit/exporter';
import {
  lastStickerOf,
  openingSticker,
  sanitiseLastSticker,
  type LastSticker,
} from '../../lib/video-edit/last-sticker';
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
export function useInstagramEdit(source: InstagramSource, { hasBoard, send }: Known) {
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
  const { read, change } = editor;
  const { read: readTrim, restore: startTrim } = trimmer;
  const readShown = useCallback((): VideoEdit => (isOnTrim.current ? readTrim() : read()), [readTrim, read]);
  const preview = usePostPreview(uri, clipMs, readShown, (isTrimming ? trimmer : editor).edit.muted);
  const { showAt, pause, isPlaying, hasFailed, playhead, toggle, showCard } = preview;
  show.current = showAt;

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
  return {
    aspect,
    tools,
    opened,
    opening,
    editor,
    trimmer,
    isTrimming,
    openTrim,
    closeTrim,
    finishTrim,
    playback,
    preview,
  };
}

type OpenedWith = Pick<ReturnType<typeof useInstagramEdit>, 'opening' | 'editor' | 'isTrimming'>;

/**
 * The climb and the logbook can come in later than the video, and then it opens with another sticker after all.
 * Nothing they did themselves is changed for that, and nothing at all while `isHeld`: the copy that is being made
 * has the picture of the sticker that was there. Answers with the kind that is on it by itself.
 */
export function useLateOpening({ opening, editor, isTrimming }: OpenedWith, isHeld: boolean): LastSticker {
  const { read, restore, canUndo } = editor;
  const isUntouched = !canUndo && !isTrimming && !isHeld;
  const [shown, setShown] = useState(opening);
  useEffect(() => {
    if (isUntouched && shown !== opening) {
      setShown(opening);
      restore({ ...read(), layers: stickersFor(opening) });
    }
  }, [opening, shown, isUntouched, restore, read]);
  return lastStickerOf({ layers: stickersFor(shown) }) ?? 'none';
}
