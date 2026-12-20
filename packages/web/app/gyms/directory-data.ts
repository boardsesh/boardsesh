import 'server-only';
import * as Sentry from '@sentry/nextjs';
import {
  SEARCH_GYMS_DIRECTORY,
  SEARCH_GYMS_DIRECTORY_COUNTS,
  type GymDirectoryCard,
  type SearchGymsDirectoryCountsQueryResponse,
  type SearchGymsDirectoryQueryResponse,
} from '@boardsesh/graphql/operations';
import type { SearchGymsInput } from '@boardsesh/shared-schema';
import { isCatalogueBoardType } from '@boardsesh/board-constants';
import { toGymBoardFilterInput } from '@boardsesh/gym-filters';
import { createCachedGraphQLQuery, executeGraphQLInternal } from '@/app/lib/graphql/server-cached-client';
import { DIRECTORY_PAGE_SIZE, type DirectoryFacet, type DirectoryQuery } from './directory-facets';

const DIRECTORY_CACHE_TAG = 'gym-directory';
const FACET_COUNT_CACHE_TAG = 'gym-directory-facet-counts';

/**
 * The catalog moves when a gym is added or a board is linked, i.e. a handful of
 * times a day. Five minutes keeps the page off the backend for a crawl without
 * making a new gym wait for a deploy to show up.
 */
const DIRECTORY_REVALIDATE_SECONDS = 300;
const FACET_COUNT_REVALIDATE_SECONDS = 900;

/** A wedged backend must cost a degraded page, not a hung request. */
const DIRECTORY_TIMEOUT_MS = 4_000;

/**
 * A page of results, or an explicit failure.
 *
 * `ok: false` is a distinct outcome from an empty page, and keeping them apart
 * is the whole point of this type. Collapsing a timeout into `totalCount: 0`
 * rendered a fully-formed, confident directory whose lead paragraph read "0
 * gyms have a board listed on Boardsesh" — a false statement about the
 * catalogue, delivered with no hint anything went wrong. It also made a real
 * empty page indistinguishable from an outage, so the out-of-range `?page`
 * check could not tell "past the end" from "backend down" and would have 404ed
 * every page during an incident.
 */
export type DirectoryPageResult = { ok: true; gyms: GymDirectoryCard[]; totalCount: number } | { ok: false };

const runDirectoryQuery = createCachedGraphQLQuery<SearchGymsDirectoryQueryResponse, { input: SearchGymsInput }>(
  SEARCH_GYMS_DIRECTORY,
  DIRECTORY_CACHE_TAG,
  DIRECTORY_REVALIDATE_SECONDS,
  DIRECTORY_TIMEOUT_MS,
);

// The four totals are identical for every visitor and every page of results.
const runFacetCountQuery = createCachedGraphQLQuery<SearchGymsDirectoryCountsQueryResponse>(
  SEARCH_GYMS_DIRECTORY_COUNTS,
  FACET_COUNT_CACHE_TAG,
  FACET_COUNT_REVALIDATE_SECONDS,
  DIRECTORY_TIMEOUT_MS,
);

/**
 * Translate the parsed request into `SearchGymsInput`.
 *
 * `requireSlug` is the directory's whole reason for existing on this input:
 * every card links to `/gym/[slug]`, so a slugless row would render an anchor
 * to `/gym/undefined`. `searchGyms` already filters `is_public` and
 * `deleted_at IS NULL` (which covers merged twins — merging always sets it).
 */
export function toSearchGymsInput(query: DirectoryQuery, offset: number, limit: number): SearchGymsInput {
  return {
    ...(query.query ? { query: query.query } : {}),
    // The whole board block — types, layouts, sizes, angles — through the shared
    // mapper, which omits every empty array rather than sending one. That matters:
    // `boardMatchExists` returns null when no board filter is set, and an empty
    // array would flip it into an EXISTS clause and change the emitted SQL for
    // every caller that never asked for a board filter.
    ...toGymBoardFilterInput(query),
    ...(query.latitude !== null && query.longitude !== null
      ? { latitude: query.latitude, longitude: query.longitude }
      : {}),
    ...(query.radiusKm !== null ? { radiusKm: query.radiusKm } : {}),
    requireSlug: true,
    requireLocation: true,
    limit,
    offset,
  };
}

// Never promote a stale Next entry (including a gym that just went private)
// into a fresh Cloudflare document after a purge. Filtered requests keep
// their usual data cache and do not fill the edge.
function runLiveDirectoryQuery(variables: { input: SearchGymsInput }) {
  return executeGraphQLInternal<SearchGymsDirectoryQueryResponse>(
    SEARCH_GYMS_DIRECTORY,
    variables,
    AbortSignal.timeout(DIRECTORY_TIMEOUT_MS),
  );
}

function reportDirectoryFailure(operation: string, error: unknown): void {
  console.error(`${operation} failed:`, error);
  // The flag module reports its own failures; so does this one. A directory
  // that quietly serves "0 gyms" during an outage is exactly the class of bug
  // nobody files, because the page looks fine.
  Sentry.captureException(error, { tags: { surface: 'gym-directory', operation } });
}

/**
 * One page of directory results. One request per page view — no drain-until-
 * done loop, here or in the client.
 */
export async function fetchDirectoryPage(
  query: DirectoryQuery,
  options: { prioritizeClaimed?: boolean; limit?: number; fresh?: boolean } = {},
): Promise<DirectoryPageResult> {
  const limit = options.limit ?? DIRECTORY_PAGE_SIZE;
  const offset = (query.page - 1) * limit;

  try {
    const runQuery = options.fresh ? runLiveDirectoryQuery : runDirectoryQuery;
    const response = await runQuery({
      input: {
        ...toSearchGymsInput(query, offset, limit),
        ...(options.prioritizeClaimed ? { prioritizeClaimed: true } : {}),
      },
    });
    const connection = response.searchGyms;
    return {
      ok: true,
      // A slugless gym cannot be linked. `requireSlug` should already have
      // excluded it; this is the render-side belt to that braces.
      gyms: connection.gyms
        .filter((gym) => Boolean(gym.slug))
        .map((gym) => ({
          ...gym,
          // Do not serialize non-catalogue walls into the map or card props.
          boardSummaries: gym.boardSummaries.filter(({ boardType }) => isCatalogueBoardType(boardType)),
        })),
      totalCount: connection.totalCount,
    };
  } catch (error) {
    reportDirectoryFailure('fetchDirectoryPage', error);
    return { ok: false };
  }
}

export type FacetCounts = Record<DirectoryFacet, number>;
export type FacetCountsResult = { ok: true; counts: FacetCounts } | { ok: false };

/** One request counts gyms per facet. A failed total hides the entire set. */
export async function fetchFacetCounts(fresh = false): Promise<FacetCountsResult> {
  try {
    const response = fresh
      ? await executeGraphQLInternal<SearchGymsDirectoryCountsQueryResponse>(
          SEARCH_GYMS_DIRECTORY_COUNTS,
          undefined,
          AbortSignal.timeout(DIRECTORY_TIMEOUT_MS),
        )
      : await runFacetCountQuery();
    const counts = {
      all: response.all.totalCount,
      kilter: response.kilter.totalCount,
      moonboard: response.moonboard.totalCount,
      tension: response.tension.totalCount,
    };
    if (!Object.values(counts).every((count) => Number.isInteger(count) && count >= 0)) {
      throw new Error('Invalid gym directory facet count');
    }
    return { ok: true, counts };
  } catch (error) {
    reportDirectoryFailure('fetchFacetCounts', error);
    return { ok: false };
  }
}
