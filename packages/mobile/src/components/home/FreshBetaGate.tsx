import { memo, useEffect } from 'react';
import {
  homeSectionsStore,
  isHomeEmptied,
  showFreshBetaByDefault,
  useHomeSectionLayout,
} from '../../lib/home-sections';
import { useVideoFeed, type FreshBetaBoard } from '../climb-videos/use-video-feed';

/**
 * Shows Fresh beta on Home by default where the server has a feed of videos for this board, and nowhere else
 * (docs/product/video-feed.md). Draws nothing. A climber who switched the shelf off, or every section off,
 * keeps it off, and then nothing is asked.
 */
export const FreshBetaGate = memo(function FreshBetaGate({
  boardType,
  layoutId,
  angle,
  enabled,
}: FreshBetaBoard & { enabled: boolean }) {
  // Read again with every change of the layout, which their own switch is one of.
  const layout = useHomeSectionLayout();
  const isTurnedOff = !layout.visible.beta && (homeSectionsStore.isChosen('beta') || isHomeEmptied(layout));
  const asks = enabled && !isTurnedOff;
  const { isOpen, isKnown } = useVideoFeed({ boardType, layoutId, angle }, asks);
  const hasAnswer = asks && isKnown;
  useEffect(() => {
    // Until then the shelf stays as it was, or it would go and come back with every change of board or angle.
    if (hasAnswer) {
      showFreshBetaByDefault(isOpen);
    }
  }, [hasAnswer, isOpen]);
  return null;
});
