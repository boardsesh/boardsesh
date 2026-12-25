import { useCallback, useState, type ReactNode } from 'react';
import * as Clipboard from 'expo-clipboard';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { track } from '../../lib/analytics';
import { hapticSelection } from '../../lib/haptics';
import type { ReelRowsProps } from './ReelRows';
import { useReelLinkSheet } from './use-reel-link-sheet';
import { useReelShare, type ReelSource } from './use-reel-share';

/** All that `ReelRows` needs to take one video to Instagram. `sheet` has to be rendered by whoever calls this. */
export function useReelRows(source: ReelSource): { rows: ReelRowsProps; sheet: ReactNode } {
  const { target, onOpened } = source;
  const { climb, caption } = target;
  const { boardName, uuid, angle } = climb;
  const [isCaptionCopied, setCaptionCopied] = useState(false);
  const opened = useCallback(() => {
    // On its way to Instagram the video took the clipboard, so the caption is no longer on it.
    setCaptionCopied(false);
    onOpened();
  }, [onOpened]);
  const reel = useReelShare({ ...source, onOpened: opened });

  const copyCaption = useCallback(async () => {
    await Clipboard.setStringAsync(caption);
    hapticSelection();
    track(SHARED_EVENTS.BetaCaptionCopied, { boardType: boardName, climbUuid: uuid });
    setCaptionCopied(true);
  }, [caption, boardName, uuid]);
  const { open, sheet, isAdded } = useReelLinkSheet();
  const addLink = useCallback(() => open({ boardName, climbUuid: uuid, angle }), [open, boardName, uuid, angle]);
  return {
    rows: { reel, caption, isCaptionCopied, isLinkAdded: isAdded, onCopyCaption: copyCaption, onAddLink: addLink },
    sheet,
  };
}
