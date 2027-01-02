import { memo, useCallback, useContext, useMemo } from 'react';
import { hapticLight } from '../../../lib/haptics';
import { NativeHeaderActionContext } from '../../chrome/native-header-action-context';
import { useSettledHeaderValue } from '../../chrome/use-settled-header-value';
import { HomeBoardPillView } from './HomeBoardPillView';
import { useHomeBoardPill } from './use-home-board-pill';

/**
 * The board you're on, in Home's top bar, and the way to another one. It reads
 * the board itself: the header around it may not depend on query data
 * (`use-home-header.tsx`).
 *
 * A pick lands while the board list is still sliding away, and a title view that
 * changes size under that can wedge UIKit's bar (#6619). So in a native header the
 * pill keeps the last board until the screen has settled, as the capsule on Climbs
 * does. A tap always acts on the newest one.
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
  const shown = nativeHeader ? settled : latest;
  return <HomeBoardPillView state={shown.state} board={shown.board} onPress={handlePress} />;
});
