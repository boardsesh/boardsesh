import { useQuery } from '@tanstack/react-query';
import { getDatabaseHandle } from '../db';
import { readClimbArtLocal, type LocalClimbArt } from '../db/queries/get-climb-art-local';

export const climbArtKey = (boardType: string, climbUuid: string) => `${boardType}\u0000${climbUuid}`;

/**
 * What the board catalogue on this phone knows about a few climbs: their holds, layout and sizes.
 * `refs` has to be stable. A climb whose board is not downloaded is left out of the answer.
 */
export function useLocalClimbArt(
  refs: readonly { boardType: string; climbUuid: string }[],
  viewerId: string | null | undefined,
) {
  return useQuery({
    queryKey: ['localClimbArt', viewerId ?? '', refs.map((ref) => climbArtKey(ref.boardType, ref.climbUuid))],
    enabled: refs.length > 0 && !!viewerId,
    // The board_climbs sync invalidates this key, so a board downloaded later
    // fills the climbs in.
    staleTime: Infinity,
    networkMode: 'always',
    queryFn: async (): Promise<LocalClimbArt[]> => {
      const db = getDatabaseHandle();
      return db && viewerId ? readClimbArtLocal(db, refs, viewerId) : [];
    },
  });
}
