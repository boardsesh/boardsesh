// The gym page's own server reads, beside the gym itself (`fetch-gym-by-slug.ts`).
//
// Each section of the page asks the backend on its own and catches its own
// failure, so a backend that lacks one field (web deploys ahead of backend) or
// one slow read costs the page that section and nothing else. Moved out of
// `page.tsx` so the route file holds the page, not its plumbing.

import { cache } from 'react';
import type { MyGymClaim, UserBoard } from '@boardsesh/shared-schema';
import {
  GET_GYM_PENDING_CLAIM,
  GET_GYM_BOARDS_FOR_LISTING,
  GET_GYM_KIOSK,
  GET_GYM_PICKS_FOR_PAGE,
  GET_GYM_SPRAY_WALLS,
  type GetGymPendingClaimQueryResponse,
  type GetGymBoardsQueryResponse,
  type GetGymPicksForPageQueryResponse,
  type GetGymSprayWallsQueryResponse,
  type GymPagePickRow,
  type GymSprayWallListing,
  type GetGymKioskQueryResponse,
  type GymKioskOperationResult,
} from '@boardsesh/graphql/operations';
import { isBoardConfigVisible } from '@boardsesh/board-config/visibility';
import { getBoardVisibilityFlags } from '@/app/lib/boards/board-visibility.server';
import { executeAuthenticatedGraphQL } from '@/app/lib/graphql/server-graphql';
import { createCachedGraphQLQuery } from '@/app/lib/graphql/server-cached-client';
import { SSR_AUTHENTICATED_FETCH_TIMEOUT_MS } from '@/app/lib/ssr-fetch-deadline';

/**
 * How long a signed-out answer is reused, per gym, by every web instance's data
 * cache. A server render sends the backend no visitor address, so every signed-out
 * render of every gym page shares one anonymous rate-limit bucket per query
 * (`gymBoards` and `gymPicks`, 30 a minute each). Reading the signed-out answer
 * through the cache spends that bucket once per gym a minute instead of once per
 * view. The answer is the same for every signed-out visitor (the variables are
 * the gym uuid alone), so sharing it changes nothing they see; an edit by staff
 * reaches them within a minute. A failed read is never cached
 * (`unstable_cache` keeps no rejection), so a rate limit or an outage is retried
 * on the next view. Signed-in viewers always read uncached with their own token:
 * staff and a private gym's editors are always signed in, so their answers never
 * enter the shared entry.
 */
const SIGNED_OUT_REVALIDATE_SECONDS = 60;
/** The same deadline the uncached token read has (`executeAuthenticatedGraphQL`). */
const SIGNED_OUT_TIMEOUT_MS = SSR_AUTHENTICATED_FETCH_TIMEOUT_MS;

const readSignedOutGymBoards = createCachedGraphQLQuery<GetGymBoardsQueryResponse, { gymUuid: string }>(
  GET_GYM_BOARDS_FOR_LISTING,
  'gym-page-boards',
  SIGNED_OUT_REVALIDATE_SECONDS,
  SIGNED_OUT_TIMEOUT_MS,
);

const readSignedOutGymPicks = createCachedGraphQLQuery<GetGymPicksForPageQueryResponse, { gymUuid: string }>(
  GET_GYM_PICKS_FOR_PAGE,
  'gym-page-picks',
  SIGNED_OUT_REVALIDATE_SECONDS,
  SIGNED_OUT_TIMEOUT_MS,
);

/**
 * The viewer's own claim in flight, fetched on its own so a failure degrades to
 * "no notice" instead of "no gym". `fetchGymBySlug` returning null means
 * `notFound()`, so folding this selection into that document would 404 the whole
 * page — for every gym at once — if web ever deploys ahead of the backend that
 * answers `myPendingClaim`. Only ever called for a signed-in viewer who could
 * actually hold a claim, so anonymous readers (the page's whole audience) pay
 * nothing.
 */
export async function fetchMyPendingClaim(slug: string, token: string): Promise<MyGymClaim | null> {
  try {
    const response = await executeAuthenticatedGraphQL<GetGymPendingClaimQueryResponse>(
      GET_GYM_PENDING_CLAIM,
      { slug },
      token,
    );
    return response.gymBySlug?.myPendingClaim ?? null;
  } catch (error) {
    console.error('fetchMyPendingClaim failed:', error);
    return null;
  }
}

export async function fetchDefaultKiosk(
  gymSlug: string,
  token: string | undefined,
): Promise<GymKioskOperationResult | null> {
  try {
    const response = await executeAuthenticatedGraphQL<GetGymKioskQueryResponse>(
      GET_GYM_KIOSK,
      { gymSlug, kioskSlug: null },
      token,
    );
    return response.gymKiosk ?? null;
  } catch (error) {
    console.error('fetchDefaultKiosk failed:', error);
    return null;
  }
}

/**
 * Request-deduped like `fetchGymBySlug`: `generateMetadata` reads the boards a
 * stranger sees (no token) for the share copy, and for an anonymous reader, which
 * is every crawler, that is the page body's own read. Signed out, the answer
 * comes from the shared 60-second entry (`SIGNED_OUT_REVALIDATE_SECONDS`).
 */
export const fetchGymBoards = cache(async (gymUuid: string, token: string | undefined): Promise<UserBoard[]> => {
  try {
    const response = token
      ? await executeAuthenticatedGraphQL<GetGymBoardsQueryResponse>(GET_GYM_BOARDS_FOR_LISTING, { gymUuid }, token)
      : await readSignedOutGymBoards({ gymUuid });
    return response.gymBoards ?? [];
  } catch (error) {
    console.error('fetchGymBoards failed:', error);
    return [];
  }
});

export async function visibleGymBoards(boards: UserBoard[]): Promise<UserBoard[]> {
  if (boards.every((board) => isBoardConfigVisible(board))) {
    return boards;
  }
  const flags = await getBoardVisibilityFlags();
  return boards.filter((board) => isBoardConfigVisible(board, flags));
}

/**
 * The gym's spray walls, as its members and the open web respectively may see them.
 *
 * Its own query and its own catch, like every other section on this page: a
 * backend that has not deployed `gymSprayWalls` yet must cost this page its wall
 * list and nothing else. Folding the selection into `fetchGymBySlug` would 404
 * the whole gym.
 *
 * `null` — not `[]` — when the ask itself failed, and the difference matters for
 * exactly one window: web deploys ahead of backend, `gymSprayWalls` is not a
 * field yet, and the caller is about to strip every spray wall out of the boards
 * section on the promise that the section below shows them instead. An empty
 * list makes that promise and breaks it, so a gym's walls disappear from the page
 * altogether until the backend catches up. `null` says "could not ask", and the
 * caller leaves the walls where they already were.
 */
export async function fetchGymSprayWalls(
  gymUuid: string,
  token: string | undefined,
): Promise<GymSprayWallListing[] | null> {
  try {
    const response = await executeAuthenticatedGraphQL<GetGymSprayWallsQueryResponse>(
      GET_GYM_SPRAY_WALLS,
      { gymUuid },
      token,
    );
    return response.gymSprayWalls ?? [];
  } catch (error) {
    console.error('fetchGymSprayWalls failed:', error);
    return null;
  }
}

/**
 * The gym's picks ("New here?", docs/product/gym-picks.md) as the backend hands
 * them to this viewer, unfiltered: `climberGymPicks` decides which a climber may
 * see. Its own catch like every section here, so an older backend without
 * `gymPicks`, a rate-limited read or a timeout renders no picks and the rest of
 * the page as usual.
 *
 * The viewer's own token when there is one: the gym page HTML is rendered per
 * request (no shared cache holds it), and a signed-in regular is meant not to
 * get the picks. A signed-out read is the same for everyone, so it comes from
 * the shared 60-second entry (`SIGNED_OUT_REVALIDATE_SECONDS`).
 */
export async function fetchGymPicks(gymUuid: string, token: string | undefined): Promise<GymPagePickRow[]> {
  try {
    const response = token
      ? await executeAuthenticatedGraphQL<GetGymPicksForPageQueryResponse>(GET_GYM_PICKS_FOR_PAGE, { gymUuid }, token)
      : await readSignedOutGymPicks({ gymUuid });
    return response.gymPicks ?? [];
  } catch (error) {
    console.error('fetchGymPicks failed:', error);
    return [];
  }
}
