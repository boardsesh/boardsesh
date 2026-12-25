import { useEffect, useRef } from 'react';
import { cardOf } from '@boardsesh/video-edit';
import { isOnlyForInstagram, type EditorTab } from '../../lib/video-edit/editor-tabs';
import type { EditPlayback } from '../video-post/EditPanel';
import type { VideoEditor } from '../video-post/use-video-edit';

/**
 * Puts the board before the video in the preview, on the tabs that show the copy for Instagram. Whatever changes
 * it, also undo, the preview then stands still where that can be seen. Gives back how long it shows, 0 without one.
 */
export function useCardInPreview(tab: EditorTab, { edit, read }: VideoEditor, playback: EditPlayback): number {
  const { showCard, look, playhead } = playback;
  const isShown = isOnlyForInstagram(tab);
  useEffect(() => {
    if (isShown) {
      showCard(true);
      return () => showCard(false);
    }
  }, [isShown, showCard]);

  const ms = cardOf(edit)?.ms ?? 0;
  const before = useRef(ms);
  useEffect(() => {
    if (before.current === ms) {
      return;
    }
    before.current = ms;
    const { startMs } = read().trim;
    if (ms > 0) {
      look(startMs - ms, true);
    } else if (playhead.get() < startMs) {
      look(startMs, true);
    }
  }, [ms, read, look, playhead]);
  return isShown ? ms : 0;
}
