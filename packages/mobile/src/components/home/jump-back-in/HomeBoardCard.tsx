import { memo, useMemo } from 'react';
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
  return <HomeBoardCardView {...card} thumbnail={thumbnail} />;
});
