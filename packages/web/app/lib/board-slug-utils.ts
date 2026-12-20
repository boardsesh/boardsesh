import 'server-only';
import { cache } from 'react';
import { z } from 'zod';
import { boardLookupDeadline, runBoardLookup } from './board-lookup-request';
import type { ParsedBoardRouteParameters, BoardName } from '@/app/lib/types';
import { getServerAuthToken } from '@/app/lib/auth/server-auth';
import { getGraphQLHttpUrl } from '@/app/lib/graphql/client';
import { webClientIdentityHeaders } from '@/app/lib/client-identity';
import { parseBoardAngleSegment, toBoardName } from '@boardsesh/board-config';

export type ClimbViewBoard = {
  uuid: string;
  slug: string;
  boardType: string;
  layoutId: number;
  sizeId: number;
  setIds: string;
  name: string;
  isPublic: boolean;
  // Link-only: reachable anonymously (when isPublic) but excluded from
  // search/browse and, per this fix, from crawler indexing (noindex,follow).
  isUnlisted: boolean;
  /** Parent gym listing controls discovery without changing link access. */
  gymIsListed?: boolean | null;
};

export type ResolvedBoard = ClimbViewBoard & {
  description?: string | null;
  locationName?: string | null;
  isOwned: boolean;
  ownerId: string;
  angle: number;
  isAngleAdjustable: boolean;
};

// The backend checks access for every lookup. Selecting ownerId or locationName
// also triggers separate privacy reads that a climb view never uses.
const CLIMB_VIEW_FIELDS = `
  uuid
  slug
  boardType
  layoutId
  sizeId
  setIds
  name
  isPublic
  isUnlisted
  gymIsListed
`;

const BOARD_DETAIL_FIELDS = `
  ownerId
  description
  locationName
  isOwned
  angle
  isAngleAdjustable
`;

// A partial success must not reach route code that maps a missing field to 404.
const climbViewRoutingFields = z.object({
  uuid: z.string().min(1),
  slug: z.string().min(1),
  boardType: z.string().min(1),
  layoutId: z.number().int(),
  sizeId: z.number().int(),
  setIds: z.string(),
  isPublic: z.boolean(),
  isUnlisted: z.boolean(),
});

// Keep each document statically readable by the schema validation test.
const BOARD_BY_SLUG = {
  routingFields: climbViewRoutingFields.extend({ angle: z.number().int() }),
  plain: `query BoardBySlug($slug: String!) {
    boardBySlug(slug: $slug) { ${CLIMB_VIEW_FIELDS} ${BOARD_DETAIL_FIELDS} }
  }`,
  withWall: `query BoardBySlugWithWall($slug: String!, $wallUuid: ID) {
    boardBySlug(slug: $slug, wallUuid: $wallUuid) { ${CLIMB_VIEW_FIELDS} ${BOARD_DETAIL_FIELDS} }
  }`,
};

const CLIMB_VIEW_BOARD_BY_SLUG = {
  routingFields: climbViewRoutingFields,
  plain: `query ClimbViewBoardBySlug($slug: String!) {
    boardBySlug(slug: $slug) { ${CLIMB_VIEW_FIELDS} }
  }`,
  withWall: `query ClimbViewBoardBySlugWithWall($slug: String!, $wallUuid: ID) {
    boardBySlug(slug: $slug, wallUuid: $wallUuid) { ${CLIMB_VIEW_FIELDS} }
  }`,
};

type BoardLookup = typeof BOARD_BY_SLUG | typeof CLIMB_VIEW_BOARD_BY_SLUG;

/**
 * Each selection has its own request-scoped React cache. Metadata and page
 * share the same viewer-authorized lookup for a slug and wall capability.
 * Compatibility retries and re-renders share the original request deadline.
 *
 * `null` means one thing only: the backend answered cleanly and there is no such
 * board (or it is masked from this viewer). Every failure — a rejected fetch, a
 * non-2xx, a 200 carrying GraphQL `errors` — throws, because every caller turns
 * `null` into `notFound()`. Swallowing a wedged backend into `null` put a 404 on
 * `/b/{slug}/{angle}/list` and `/b/{slug}/{angle}/view/{uuid}`, and 404 is on
 * Vercel's cacheable-status list — one blip pinned a cached 404 on an indexed
 * front door for the length of its `s-maxage` (24 h on lists). A 5xx is never
 * CDN-cached, and Google retries it and keeps the URL.
 *
 * "Every failure throws" only works if every failure eventually happens, which
 * is what SSR_BACKEND_FETCH_TIMEOUT_MS buys: a backend that accepts the socket
 * and never answers is otherwise not a failure at all, just a render that never
 * finishes.
 */
function createBoardResolver<Board extends ClimbViewBoard>(queries: BoardLookup) {
  return cache(async (slug: string, wallUuid?: string) => {
    const signal = await boardLookupDeadline(slug);
    const authToken = await getServerAuthToken();
    try {
      return await fetchBoardBySlug<Board>(queries, slug, wallUuid, signal, authToken);
    } catch (error) {
      // Older backends reject the wallUuid argument. Retry the same selection
      // without the capability, which leaves unlisted walls masked.
      if (error instanceof UnknownWallUuidArgumentError) {
        return fetchBoardBySlug<Board>(queries, slug, undefined, signal, authToken);
      }
      throw error;
    }
  });
}

export const resolveBoardBySlug = createBoardResolver<ResolvedBoard>(BOARD_BY_SLUG);
export const resolveClimbViewBoard = createBoardResolver<ClimbViewBoard>(CLIMB_VIEW_BOARD_BY_SLUG);

/**
 * The board as a stranger holding only its slug sees it: what an unfurler sees,
 * and so the question the backend's board share card asks before it draws.
 *
 * With no viewer token this is the page's own `resolveBoardBySlug(slug, undefined)`
 * read. `undefined` is passed explicitly because React `cache` keys on the argument
 * list, so `(slug)` and `(slug, undefined)` are two entries and two backend calls.
 * A signed-in viewer can open boards a stranger cannot (followers, invite-only,
 * their own Only-me board), so their request asks again with the token left off.
 * No `?wall=` capability is ever sent: an unlisted spray wall must read as missing.
 */
export const resolveBoardBySlugAsStranger = cache(async (slug: string): Promise<ResolvedBoard | null> => {
  const signal = await boardLookupDeadline(slug);
  if (!(await getServerAuthToken())) {
    return resolveBoardBySlug(slug, undefined);
  }
  return fetchBoardBySlug<ResolvedBoard>(BOARD_BY_SLUG, slug, undefined, signal);
});

class UnknownWallUuidArgumentError extends Error {}

/**
 * `wallUuid` is a spray wall's share-link capability (`?wall=`). The backend
 * honours it only when it is the uuid of the wall the slug names, and only to
 * open an UNLISTED wall; it is sent only when the request carried one, so every
 * other lookup sends the same document, and hits the same cache entry, as before.
 */
async function fetchBoardBySlug<Board extends ClimbViewBoard>(
  queries: BoardLookup,
  slug: string,
  wallUuid: string | undefined,
  signal: AbortSignal,
  authToken?: string,
): Promise<Board | null> {
  const url = getGraphQLHttpUrl();
  const query = wallUuid === undefined ? queries.plain : queries.withWall;
  const variables = wallUuid === undefined ? { slug } : { slug, wallUuid };

  const headers: Record<string, string> = { 'Content-Type': 'application/json', ...webClientIdentityHeaders() };
  if (authToken) {
    headers.Authorization = `Bearer ${authToken}`;
  }

  return runBoardLookup(signal, headers, async () => {
    // A public board can become private between requests, even for anonymous reads.
    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({ query, variables }),
      signal,
      cache: 'no-store',
    });

    if (!response.ok) {
      throw new Error(`[board-slug] boardBySlug lookup failed with HTTP ${response.status}`);
    }

    const payload = (await response.json()) as {
      data?: { boardBySlug?: Board | null } | null;
      errors?: unknown[];
    } | null;

    if (Array.isArray(payload?.errors) && payload.errors.length > 0) {
      if (wallUuid !== undefined && payload.errors.every(isUnknownWallUuidArgument)) {
        throw new UnknownWallUuidArgumentError('[board-slug] backend has no boardBySlug(wallUuid:) yet');
      }
      throw new Error('[board-slug] boardBySlug lookup returned GraphQL errors');
    }

    // Only a clean, explicit null may become a cacheable 404.
    const board = payload?.data?.boardBySlug;
    if (
      (payload?.errors != null && !Array.isArray(payload.errors)) ||
      board === undefined ||
      (board !== null && !queries.routingFields.safeParse(board).success)
    ) {
      throw new Error('[board-slug] incomplete boardBySlug response');
    }
    return board;
  });
}

function isUnknownWallUuidArgument(error: unknown): boolean {
  if (error === null || typeof error !== 'object' || !('message' in error)) {
    return false;
  }
  const { message } = error;
  return typeof message === 'string' && message.includes('Unknown argument "wallUuid"');
}

/**
 * Convert a resolved board entity to ParsedBoardRouteParameters.
 */
export function boardToRouteParams(board: ClimbViewBoard, angle: number): ParsedBoardRouteParameters {
  return {
    board_name: board.boardType as BoardName,
    layout_id: board.layoutId,
    size_id: board.sizeId,
    set_ids: board.setIds.split(',').map(Number),
    angle,
  };
}

/** Convert a `/b` angle segment only when it is canonical and supported. */
export function boardToRouteParamsFromAngleSegment(
  board: ClimbViewBoard,
  angleSegment: string,
): ParsedBoardRouteParameters | null {
  const boardName = toBoardName(board.boardType);
  if (!boardName) {
    return null;
  }
  const angle = parseBoardAngleSegment(boardName, angleSegment);
  return angle === null ? null : boardToRouteParams(board, angle);
}
