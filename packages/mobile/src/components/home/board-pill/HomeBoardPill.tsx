import { memo, useCallback } from 'react';
import { hapticLight } from '../../../lib/haptics';
import { HomeBoardPillView } from './HomeBoardPillView';
import { useHomeBoardPill } from './use-home-board-pill';

/**
 * The board you're on, in Home's top bar, and the way to another one. It reads
 * the board itself: the header around it may not depend on query data
 * (`use-home-header.tsx`).
 */
export const HomeBoardPill = memo(function HomeBoardPill() {
  const { board, state, onPress } = useHomeBoardPill();
  const handlePress = useCallback(() => {
    hapticLight();
    onPress();
  }, [onPress]);
  return <HomeBoardPillView state={state} board={board} onPress={handlePress} />;
});
