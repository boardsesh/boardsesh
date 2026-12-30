import { memo, useCallback, useMemo } from 'react';
import { useWindowDimensions, View, type LayoutChangeEvent } from 'react-native';
import { rememberBoardCardHeight } from '../../../lib/home-board-card-memory';
import { BoardThumbnail } from '../../boards/BoardThumbnail';
import { HomeBoardCardView } from './HomeBoardCardView';
import { useHomeBoardCard } from './use-home-board-card';

export type HomeBoardCardProps = {
  /** The crew rings are on Home, so somebody keeps the live sessions fresh. */
  crewIsAsked: boolean;
};

/** Home's board card: where you are, and the one tap to its climbs. */
export const HomeBoardCard = memo(function HomeBoardCard({ crewIsAsked }: HomeBoardCardProps) {
  const { board, ...card } = useHomeBoardCard(crewIsAsked);
  const thumbnail = useMemo(() => (board ? <BoardThumbnail board={board} size="large" /> : null), [board]);
  const { width: windowWidth, fontScale } = useWindowDimensions();
  const { state } = card;
  // Who climbs here is known only once the live sessions are in, so the card always starts without that row.
  const isFirstShape = state.kind === 'board' && state.climbingHere === 0;
  const rememberHeight = useCallback(
    ({ nativeEvent }: LayoutChangeEvent) => {
      if (isFirstShape) {
        rememberBoardCardHeight({ height: nativeEvent.layout.height, windowWidth, fontScale });
      }
    },
    [isFirstShape, windowWidth, fontScale],
  );
  return (
    <View onLayout={rememberHeight}>
      <HomeBoardCardView {...card} thumbnail={thumbnail} />
    </View>
  );
});
