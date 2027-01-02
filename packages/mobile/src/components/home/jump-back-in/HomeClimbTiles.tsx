import { memo, useCallback } from 'react';
import { useWindowDimensions, View, type LayoutChangeEvent } from 'react-native';
import { rememberClimbTilesHeight } from '../../../lib/home-climb-tiles-memory';
import { HomeClimbTilesView } from './HomeClimbTilesView';
import { useHomeClimbTiles } from './use-home-climb-tiles';

export type HomeClimbTilesProps = {
  /** The crew rings are on Home, so somebody keeps the live sessions fresh. */
  crewIsAsked: boolean;
};

/** Home's first two tiles: the one tap to the climbs of the board you're on, and the session. */
export const HomeClimbTiles = memo(function HomeClimbTiles({ crewIsAsked }: HomeClimbTilesProps) {
  const tiles = useHomeClimbTiles(crewIsAsked);
  const { width: windowWidth, fontScale } = useWindowDimensions();
  const { state } = tiles;
  // Who climbs here is known only once the live sessions are in, so the tiles always start without that line.
  const isFirstShape = state.kind === 'board' && state.climbingHere === 0;
  const rememberHeight = useCallback(
    ({ nativeEvent }: LayoutChangeEvent) => {
      if (isFirstShape) {
        rememberClimbTilesHeight({ height: nativeEvent.layout.height, windowWidth, fontScale });
      }
    },
    [isFirstShape, windowWidth, fontScale],
  );
  return (
    <View onLayout={rememberHeight}>
      <HomeClimbTilesView {...tiles} />
    </View>
  );
});
