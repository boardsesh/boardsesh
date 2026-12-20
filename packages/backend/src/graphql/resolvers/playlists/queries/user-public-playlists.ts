import type { ConnectionContext } from '@boardsesh/shared-schema';
import { validateInput } from '../../shared/helpers';
import { UserPublicPlaylistsInputSchema } from '../../../../validation/schemas';
import { discoverPlaylists } from './discover';

/**
 * A climber's public playlists from every board: the Playlists shelf on their
 * profile and "More by" under a playlist. No authentication required.
 *
 * This is Discover narrowed to one creator, on purpose: one rule decides who
 * sees what. Only public playlists with at least one climb, and nothing from a
 * private account the viewer may not see
 * (`playlistCreatorVisibilityCondition`) — for them the page is simply empty,
 * the same answer as a climber with no public playlists, so it reveals nothing.
 */
export const userPublicPlaylists = async (
  _: unknown,
  { input }: { input: unknown },
  ctx: ConnectionContext,
): Promise<{ playlists: unknown[]; totalCount: number; hasMore: boolean }> => {
  const validatedInput = validateInput(UserPublicPlaylistsInputSchema, input, 'input');
  return discoverPlaylists(
    undefined,
    {
      input: {
        creatorIds: [validatedInput.userId],
        boardType: validatedInput.boardType ?? undefined,
        sortBy: validatedInput.sortBy ?? 'recent',
        page: validatedInput.page ?? 0,
        pageSize: validatedInput.pageSize ?? 20,
      },
    },
    ctx,
  );
};
