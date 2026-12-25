import { memo, useEffect } from 'react';
import { homeSectionsStore, showFreshBetaByDefault, useHomeSectionLayout } from '../../lib/home-sections';
import { useVideoFeed, type FreshBetaBoard } from '../climb-videos/use-video-feed';

/**
 * Shows Fresh beta on Home by default where the server has a feed of videos for this board, and nowhere else
 * (docs/product/video-feed.md). Draws nothing. A climber who switched the shelf off keeps it off, and then
 * nothing is asked.
 */
export const FreshBetaGate = memo(function FreshBetaGate({
  boardType,
  layoutId,
  angle,
  enabled,
}: FreshBetaBoard & { enabled: boolean }) {
  // Read again with every change of the layout, which their own switch is one of.
  const { visible } = useHomeSectionLayout();
  const isTurnedOff = !visible.beta && homeSectionsStore.isChosen('beta');
  const { isOpen } = useVideoFeed({ boardType, layoutId, angle }, enabled && !isTurnedOff);
  useEffect(() => showFreshBetaByDefault(isOpen), [isOpen]);
  return null;
});
