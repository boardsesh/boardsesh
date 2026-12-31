import type { InfiniteData, QueryClient } from '@tanstack/react-query';
import { GET_SPRAY_WALL_FOR_LINK } from '@boardsesh/graphql/operations/spray-walls';
import type { SprayWall } from '@boardsesh/graphql/generated/graphql';
import type { UserBoard } from '@boardsesh/shared-schema';
import type {
  GetClimbQueryResponse,
  SearchClimbsQueryResponse,
  SearchClimbsCountQueryResponse,
} from '../graphql/operations';
import {
  CLIMB_QUERY_KEY,
  SEARCH_CLIMBS_QUERY_KEY,
  INFINITE_SEARCH_CLIMBS_QUERY_KEY,
  SEARCH_CLIMBS_COUNT_QUERY_KEY,
} from '../graphql/query-keys';
import { getHttpClient } from '../graphql/client';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../auth-store';
import { sprayWallByLayoutQueryKey } from './spray-wall-loader';
import { refreshSprayWall } from './spray-wall-registry';
import { captureSprayPrivacyGenerations, sprayPrivacyGeneration } from './spray-privacy-generation';

function isCachedClimbMiss(family: unknown, result: unknown): boolean {
  switch (family) {
    case CLIMB_QUERY_KEY[0]:
      return (result as GetClimbQueryResponse | undefined)?.climb === null;
    case SEARCH_CLIMBS_COUNT_QUERY_KEY[0]:
      return (result as SearchClimbsCountQueryResponse | undefined)?.searchClimbs?.totalCount === 0;
    case SEARCH_CLIMBS_QUERY_KEY[0]:
      return (result as SearchClimbsQueryResponse | undefined)?.searchClimbs?.climbs?.length === 0;
    case INFINITE_SEARCH_CLIMBS_QUERY_KEY[0]:
      return (
        (result as InfiniteData<SearchClimbsQueryResponse> | undefined)?.pages?.[0]?.searchClimbs?.climbs?.length === 0
      );
    default:
      return false;
  }
}

/**
 * Redeem a capability before adopting its board. Always ask the server again:
 * a cached wall may have become private or hidden since the last shared link.
 * Keep the answer scoped to this URL; a UUID for another wall grants no access
 * to the requested slug, and must never populate the enumerable slug cache.
 */
export async function fetchSprayWallBoardFromLink(
  queryClient: QueryClient,
  wallUuid: string,
  slug: string,
): Promise<UserBoard | null> {
  const credentialGeneration = captureAuthCredentialGeneration();
  const privacyAtRequest = captureSprayPrivacyGenerations();
  const response = await getHttpClient().request<{ sprayWall: (SprayWall & { board: UserBoard }) | null }>(
    GET_SPRAY_WALL_FOR_LINK,
    { uuid: wallUuid },
  );
  if (!isAuthCredentialGenerationCurrent(credentialGeneration)) {
    return null;
  }
  const wall = response.sprayWall;
  // GraphQL SprayWall.uuid is its owning UserBoard.uuid; the database wall id is numeric.
  if (
    !wall ||
    wall.uuid.toLowerCase() !== wallUuid.toLowerCase() ||
    wall.board.uuid.toLowerCase() !== wallUuid.toLowerCase() ||
    wall.board.slug !== slug ||
    wall.board.boardType !== 'spray' ||
    wall.board.layoutId !== wall.layoutId
  ) {
    return null;
  }

  // An older thumbnail or denied UUID lookup must not overwrite the link.
  // The layout key prefixes both identities within this privacy generation.
  const generation = privacyAtRequest(wall.layoutId);
  if (sprayPrivacyGeneration(wall.layoutId) !== generation) {
    return null;
  }
  const layoutKey = sprayWallByLayoutQueryKey(wall.layoutId);
  await queryClient.cancelQueries({ queryKey: layoutKey });
  if (
    !isAuthCredentialGenerationCurrent(credentialGeneration) ||
    sprayPrivacyGeneration(wall.layoutId) !== generation
  ) {
    return null;
  }

  // Refresh both identities before asking the loader. The same wall may
  // already be active with a cached miss from when it was private.
  const identity = { sprayWallByLayout: wall };
  queryClient.setQueryData(layoutKey, identity);
  queryClient.setQueryData(sprayWallByLayoutQueryKey(wall.layoutId, wall.uuid), identity);
  // A private wall can have fresh, empty climb results under this same
  // UUID. Recheck active readers and stale the rest for their next visit.
  void queryClient.invalidateQueries({
    predicate: ({ queryKey: [family, input], state }) =>
      isCachedClimbMiss(family, state.data) &&
      !!input &&
      typeof input === 'object' &&
      'boardName' in input &&
      input.boardName === 'spray' &&
      'layoutId' in input &&
      input.layoutId === wall.layoutId &&
      'sprayWallUuid' in input &&
      typeof input.sprayWallUuid === 'string' &&
      input.sprayWallUuid.toLowerCase() === wall.uuid.toLowerCase(),
  });
  refreshSprayWall(wall.layoutId, { retryOnMiss: true });
  return wall.board;
}
