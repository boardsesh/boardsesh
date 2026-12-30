import { memo, useMemo } from 'react';
import { BoardThumbnail } from '../../boards/BoardThumbnail';
import { HomeBoardCardView } from './HomeBoardCardView';
import { useHomeBoardCard } from './use-home-board-card';

/** Home's board card: where you are, and the one tap to its climbs. */
export const HomeBoardCard = memo(function HomeBoardCard() {
  const { board, ...card } = useHomeBoardCard();
  const thumbnail = useMemo(() => (board ? <BoardThumbnail board={board} size="large" /> : null), [board]);
  return <HomeBoardCardView {...card} thumbnail={thumbnail} />;
});
