import { useCallback } from 'react';
import { Platform } from 'react-native';
import { Portal } from 'react-native-paper';
import { useTranslation } from 'react-i18next';
import { useFloatingMessageBottom } from '../../hooks/use-floating-message-bottom';
import { useRecommendedTimeout } from '../../hooks/use-recommended-timeout';
import { useScreenReaderEnabled } from '../../hooks/use-screen-reader-enabled';
import { clearArrivalUndo, useArrivalUndo } from '../../lib/gym-arrival/arrival-undo';
import { isToastInSight } from '../../lib/route-segments';
import { useSegmentsInSight } from '../../lib/see-through-screen';
import { useToast } from '../../providers/toast-provider';
import { homeBoardSummary } from '../home/board-pill/home-board-summary';
import { TabBarHideFollower } from '../navigation/TabBarHideFollower';
import { ArrivalUndoBarView } from './ArrivalUndoBarView';

/** Longer than the app's other Undos: nobody tapped anything, so it has to be noticed first. */
export const ARRIVAL_UNDO_MS = 8_000;
const SCREEN_READER_UNDO_MS = ARRIVAL_UNDO_MS * 10;

/**
 * The Undo after a switch, above the app's bars on whatever tab it led to. The
 * player, a climb's video and the other covers lie over it, so it waits under those
 * with its time stopped, and shows once they close. Not for ever: the offer itself
 * ends after ARRIVAL_UNDO_MAX_MS.
 */
export function ArrivalUndoBar({ onUndo }: { onUndo: () => Promise<boolean> }) {
  const { t } = useTranslation('session');
  const { showToast } = useToast();
  const offer = useArrivalUndo();
  const isInSight = isToastInSight(useSegmentsInSight());
  const bottom = useFloatingMessageBottom();
  // react-native-web says every browser has a screen reader on.
  const isScreenReaderOn = useScreenReaderEnabled() && Platform.OS !== 'web';
  const duration = useRecommendedTimeout(isScreenReaderOn ? SCREEN_READER_UNDO_MS : ARRIVAL_UNDO_MS, true);

  const handleUndo = useCallback(async () => {
    const previous = offer?.previous;
    if (!(await onUndo()) && previous) {
      const { name } = homeBoardSummary(previous);
      showToast(t('mobile.boardPresence.gymWalls.switchFailed', { board: name }), 'error');
    }
  }, [offer, onUndo, showToast, t]);

  return (
    <Portal>
      <TabBarHideFollower>
        <ArrivalUndoBarView
          offer={offer}
          visible={isInSight}
          onDismiss={clearArrivalUndo}
          onUndo={handleUndo}
          duration={duration}
          bottom={bottom}
          focusUndoOnShow={isScreenReaderOn}
        />
      </TabBarHideFollower>
    </Portal>
  );
}
