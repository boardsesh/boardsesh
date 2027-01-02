import { memo, useCallback, useContext, useMemo, useState } from 'react';
import { useIsFocused } from 'expo-router';
import { hapticLight } from '../../../lib/haptics';
import { NativeHeaderActionContext } from '../../chrome/native-header-action-context';
import { useHeldHeaderValue, useSettledHeaderValue } from '../../chrome/use-settled-header-value';
import { useHomeBoardSwitcherState } from '../board-switcher/home-board-switcher-store';
import { HomeBoardPillView } from './HomeBoardPillView';
import { useHomeBoardPill } from './use-home-board-pill';

/**
 * The board you're on, in Home's top bar, and the way to another one. It reads
 * the board itself: the header around it may not depend on query data
 * (`use-home-header.tsx`).
 *
 * A pick lands while the board sheet or the board list is still sliding away, and a
 * title view that changes size under that can wedge UIKit's bar (#6619). So in a
 * native header the pill keeps the last board until they are gone, as the capsule on
 * Climbs does. Only the caret turns at once, which moves nothing. A tap always acts
 * on the newest board.
 *
 * A Home that loaded behind another tab has nothing to keep: its grey pill gives
 * way as soon as the board is known. One that was on screen still waits, as the
 * player may be sliding over it (a climb link on a cold start).
 */
export const HomeBoardPill = memo(function HomeBoardPill() {
  const { board, state, onPress } = useHomeBoardPill();
  const handlePress = useCallback(() => {
    hapticLight();
    onPress();
  }, [onPress]);
  const nativeHeader = useContext(NativeHeaderActionContext);
  const latest = useMemo(() => ({ state, board }), [state, board]);
  const settled = useSettledHeaderValue(latest);
  const isFocused = useIsFocused();
  const [loadedOutOfSight] = useState(!isFocused);
  const nothingToKeep = loadedOutOfSight && settled.state.kind === 'loading';
  const { phase } = useHomeBoardSwitcherState();
  const shown = useHeldHeaderValue(
    nativeHeader && !nothingToKeep ? settled : latest,
    nativeHeader && phase !== 'closed',
  );
  return (
    <HomeBoardPillView state={shown.state} board={shown.board} isExpanded={phase === 'open'} onPress={handlePress} />
  );
});
