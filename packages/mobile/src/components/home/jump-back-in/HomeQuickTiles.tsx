import { memo } from 'react';
import { HomeQuickTilesView } from './HomeQuickTilesView';
import { useHomeQuickTiles } from './use-home-quick-tiles';

/** Jump back in's quick tiles: your last playlist (or your logbook), Climb later, At your level, Your videos. */
export const HomeQuickTiles = memo(function HomeQuickTiles() {
  return <HomeQuickTilesView {...useHomeQuickTiles()} />;
});
