import { memo, useCallback, useMemo } from 'react';
import type { FinderGym, GymModelContext } from '@boardsesh/gym-finder';
import type { Gym, UserBoard } from '@boardsesh/shared-schema';
import { useGymPlaceCard } from '../../lib/gym-map/use-gym-place-card';
import type { GymFinderCopy } from '../../lib/gym-map/use-gym-finder-copy';
import { GymPlaceCardView } from './GymPlaceCardView';

export type GymPlaceCardProps = {
  gym: FinderGym;
  context: GymModelContext;
  copy: GymFinderCopy;
  onClose: () => void;
  onUse: (board: UserBoard) => void;
  /** The gym page, by uuid once read, else by slug (the route takes either). */
  onSeeGym: (gymRef: string) => void;
  onClaim: (gym: Gym) => void;
};

/** The place card for a snapshot gym: reads the gym, its boards and their setup sources. */
export const GymPlaceCard = memo(function GymPlaceCard({
  gym,
  context,
  copy,
  onClose,
  onUse,
  onSeeGym,
  onClaim,
}: GymPlaceCardProps) {
  const { model, detail, boardsByUuid } = useGymPlaceCard(gym, context);
  const usableBoards = useMemo(() => new Set(boardsByUuid.keys()), [boardsByUuid]);
  const pickBoard = useCallback(
    (boardUuid: string) => {
      const board = boardsByUuid.get(boardUuid);
      if (board) {
        onUse(board);
      }
    },
    [boardsByUuid, onUse],
  );
  const seeGym = useCallback(() => onSeeGym(detail?.uuid ?? gym.slug), [onSeeGym, detail?.uuid, gym.slug]);
  const claim = useCallback(() => {
    if (detail) {
      onClaim(detail);
    }
  }, [detail, onClaim]);
  return (
    <GymPlaceCardView
      model={model}
      copy={copy}
      usableBoards={usableBoards}
      onClose={onClose}
      onUse={pickBoard}
      onSeeGym={seeGym}
      onClaim={claim}
      testID={`gym-place-card-${gym.slug}`}
    />
  );
});
