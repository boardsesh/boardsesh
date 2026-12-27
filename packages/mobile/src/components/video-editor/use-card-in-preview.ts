import { useEffect, useRef } from 'react';
import { cardOf } from '@boardsesh/video-edit';
import type { EditPlayback } from '../video-post/edit-playback';
import type { VideoEditor } from '../video-post/use-video-edit';

/**
 * Puts the board before the video in the preview, for as long as the copy for Instagram shows. Whatever changes it,
 * also undo, the preview then stands still where that can be seen.
 */
export function useCardInPreview({ edit, read }: VideoEditor, playback: EditPlayback): void {
  const { showCard, look, playhead } = playback;
  useEffect(() => {
    showCard(true);
    return () => showCard(false);
  }, [showCard]);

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
}
