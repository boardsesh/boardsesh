import type { Climb } from '@boardsesh/shared-schema';
import type { AttemptProject } from '../../lib/attempts/types';
import { useClimb } from '../../lib/graphql/hooks';
import { getBoardConfigForClimb, getBoardConfigForPlaylist } from '../../lib/playlists/board-details-for-playlist';

/** The climb with its holds and grade. The phone's own catalogue answers this offline. */
export function useProjectClimb({ boardName, layoutId, angle, climbUuid }: AttemptProject, known?: Climb) {
  const lookup = known ? null : getBoardConfigForPlaylist(boardName, layoutId);
  const { data, isLoading } = useClimb(
    lookup && {
      boardName: lookup.boardName,
      layoutId: lookup.layoutId,
      sizeId: lookup.sizeId,
      setIds: lookup.setIds.join(','),
      angle,
      climbUuid,
    },
  );
  const climb = known ?? data ?? null;
  // The size the climb was set on, because on some boards the same numbers are other holds on another size.
  return { climb, isLoading, config: climb && getBoardConfigForClimb(boardName, layoutId, climb.compatibleSizeIds) };
}
