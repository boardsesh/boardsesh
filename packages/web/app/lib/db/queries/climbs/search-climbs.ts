import 'server-only';
import { unstable_cache } from 'next/cache';
import { getClimbSearchAdmission, getReadDb } from '@/app/lib/db/db';
import {
  searchClimbs as sharedSearchClimbs,
  mapSearchInputToParams,
  type SerialPlanReadBudget,
} from '@boardsesh/db/queries';
import { getBoardClimbSearchTag } from '@/app/lib/climb-search-cache';
import type { ParsedBoardRouteParameters, SearchRequestPagination, BoardName, Climb } from '@/app/lib/types';
import { sortObjectKeys } from '@/app/lib/cache-utils';
import { resolveClimbNoMatch } from '@/app/lib/no-match-climb';
import { DbReadTimeoutError, FRONT_DOOR_READ_DEADLINE_MS, withReadDeadline } from '@/app/lib/db/read-deadline';
import { hasLiveSearchData, LIVE_SEARCH_DATA_TTL_SECONDS } from '@/app/lib/live-search-data-boards';

/**
 * Cache durations for climb search queries (in seconds)
 */
const CACHE_DURATION_DEFAULT_SEARCH = 24 * 60 * 60; // 24 hours for default searches
const CACHE_DURATION_FILTERED_SEARCH = 60 * 60; // 1 hour for filtered searches
/**
 * MoonBoard and Woods front doors only: boards whose search data Boardsesh
 * changes under the cache. MoonBoard has an import in progress; Woods gets new
 * climbs from setter publishes (#4750) and tick-derived per-angle grades
 * (#5212). Woods is singled out because Boardsesh is its only source of stats,
 * so nothing upstream refreshes them; the Aurora boards (Kilter, Tension,
 * Touchstone, Grasshopper) also get #5212 grades but keep the 24 h TTL, so do
 * not extend this to them. Short enough that those show up within a quarter hour — the
 * freshness the MoonBoard bypass below was protecting — but not so short that a
 * crawler pays a live search per page view. MoonBoard is the largest board in
 * the catalogue, so it is also the biggest single contributor to the crawl
 * surface.
 */
const CACHE_DURATION_LIVE_DATA_FRONT_DOOR = LIVE_SEARCH_DATA_TTL_SECONDS;

/**
 * Bound the caller even when the pool never hands over a connection. Drizzle
 * cannot cancel a queued transaction, so check the same clock again when the
 * transaction starts and before a second search can enter the queue.
 */
async function runListSearch(run: (readBudget: SerialPlanReadBudget) => ReturnType<typeof sharedSearchClimbs>) {
  const startedAt = performance.now();
  let phaseStartedAt = startedAt;
  let searchPhase: Parameters<SerialPlanReadBudget>[0] = 'acquire';
  let searchTransaction = 0;
  const controller = new AbortController();
  const readBudget: SerialPlanReadBudget = (nextPhase) => {
    const now = performance.now();
    const remainingMs = FRONT_DOOR_READ_DEADLINE_MS - Math.floor(now - startedAt);
    if (controller.signal.aborted || remainingMs <= 0) {
      throw new DbReadTimeoutError('climb-search', FRONT_DOOR_READ_DEADLINE_MS);
    }
    if (nextPhase === 'acquire') {
      searchTransaction++;
    }
    searchPhase = nextPhase;
    phaseStartedAt = now;
    return remainingMs;
  };

  try {
    // The page and any fallback run sequentially. Keep their slot until the
    // actual work settles, even if the caller's deadline wins the race.
    const pending = getClimbSearchAdmission().run(() => run(readBudget), controller.signal);
    return await withReadDeadline('climb-search', pending);
  } catch (error) {
    if (error instanceof DbReadTimeoutError) {
      controller.abort();
      // The list page already logs the error. Include the stuck phase without
      // any search text, credentials or raw SQL.
      Object.assign(error, {
        searchPhase,
        searchTransaction,
        searchPhaseMs: Math.floor(performance.now() - phaseStartedAt),
      });
    }
    throw error;
  }
}

/**
 * Module-level query function with explicit arguments so unstable_cache holds a
 * stable function reference across requests. The board params are passed as
 * primitives and the search params as a pre-sorted JSON string to guarantee
 * deterministic cache key generation.
 */
async function _executeClimbSearch(
  boardName: string,
  layoutId: number,
  sizeId: number,
  setIdsStr: string,
  angle: number,
  searchParamsJson: string,
  userId: string | undefined,
): Promise<{ climbs: Climb[]; hasMore: boolean }> {
  const params: ParsedBoardRouteParameters = {
    board_name: boardName as BoardName,
    layout_id: layoutId,
    size_id: sizeId,
    set_ids: setIdsStr.split(',').map(Number),
    angle,
  };
  const searchParams = JSON.parse(searchParamsJson) as SearchRequestPagination;

  const db = getReadDb();
  // `mapSearchInputToParams` lives in `@boardsesh/db` so the SSR path and the
  // GraphQL resolver share the same input → params shape. Don't duplicate the
  // falsy-collapse rules here.
  const result = await runListSearch((readBudget) =>
    sharedSearchClimbs(db, params, mapSearchInputToParams(searchParams), userId, readBudget, { publicList: true }),
  );

  const climbs: Climb[] = result.climbs.map((row) => ({
    ...row,
    mirrored: undefined,
    is_no_match: resolveClimbNoMatch(params.board_name, row.characteristics, row.description),
  }));

  return { climbs, hasMore: result.hasMore };
}

type CachedClimbSearchFn = (
  boardName: string,
  layoutId: number,
  sizeId: number,
  setIdsStr: string,
  angle: number,
  searchParamsJson: string,
  userId: string | undefined,
) => Promise<{ climbs: Climb[]; hasMore: boolean }>;

/**
 * Lazily-created unstable_cache instances, one per (boardName, revalidate) pair.
 * Keeping them board-scoped preserves board-specific cache tag invalidation:
 * revalidateTag('climb-search:kilter') still targets only kilter entries.
 *
 * Layout-level tags are dropped (they were previously used for per-layout
 * invalidation on climb save). Board-level invalidation covers that use case —
 * revalidateClimbSearchTags always calls the board-level revalidateTag too.
 */
const _cacheRegistry = new Map<string, CachedClimbSearchFn>();

function _getCachedFn(boardName: BoardName, revalidate: number): CachedClimbSearchFn {
  const key = `${boardName}:${revalidate}`;
  let fn = _cacheRegistry.get(key);
  if (!fn) {
    // Bumped when search result content changes; keep in lockstep with the backend
    // Redis CACHE_VERSION. v4: hold LIKE / minRating / popular NULL / ILIKE / zone.
    // v5: stars now maps quality_average 1-5 to 0-5 (was the saturating 0-15 scale).
    // v6: onlyBenchmarks now included in buildClimbSearchParamsJson (was previously
    // omitted entirely, so the SSR path never forwarded it — see issue #2320). The key
    // rotates naturally since the JSON payload gains a field, but bumping documents intent.
    // v7: searches past the stats-having boundary now return stats-less climbs (issue
    // #1971), and the stats-driven fallback orders stats-having climbs ahead of
    // stats-less ones — cached truncated pages must not keep serving the old result.
    // v8: rows now carry compatibleSizeIds; a cached v7 row lacks it, which reads
    // as "no compatibility data" and switches the client-side size check off.
    // v10: Woods and MoonBoard now resolve stats through the climb's own set angle,
    // so those boards return a different (much larger) result set at any angle the
    // problem was not set at, and every row carries statsAngle (#5405). Nothing in
    // the params JSON moved — the server decides it from the board — so a cached v9
    // page would keep serving the truncated list.
    // v11: Woods reverses that by default — a search without `crossAngleStats: true`
    // (the SSR path never sends it) keeps only the climbs set at the browsed angle,
    // with no set angle, or with stats there (#5642). The params JSON did not move
    // for it either, so a cached v10 page would keep serving every angle's climbs.
    fn = unstable_cache(_executeClimbSearch, [`climb-search-v11:${boardName}`], {
      revalidate,
      tags: ['climb-search', getBoardClimbSearchTag(boardName)],
    });
    _cacheRegistry.set(key, fn);
  }
  return fn;
}

export function buildClimbSearchParamsJson(searchParams: SearchRequestPagination): string {
  return JSON.stringify(
    sortObjectKeys({
      page: searchParams.page,
      pageSize: searchParams.pageSize,
      gradeAccuracy: searchParams.gradeAccuracy,
      minGrade: searchParams.minGrade,
      maxGrade: searchParams.maxGrade,
      minAscents: searchParams.minAscents,
      minRating: searchParams.minRating,
      sortBy: searchParams.sortBy,
      sortOrder: searchParams.sortOrder,
      // Only key on a non-empty seed. Random bypasses this cache entirely, so this
      // just stops a stale `sortSeed` on a non-random URL from sharding the key.
      ...(searchParams.sortSeed ? { sortSeed: searchParams.sortSeed } : {}),
      name: searchParams.name,
      settername: searchParams.settername,
      onlyBenchmarks: searchParams.onlyBenchmarks,
      onlyTallClimbs: searchParams.onlyTallClimbs,
      onlyWideClimbs: searchParams.onlyWideClimbs,
      onlyWithBetaVideos: searchParams.onlyWithBetaVideos,
      holdsFilter: searchParams.holdsFilter,
      zoneBox: searchParams.zoneBox,
      zoneMode: searchParams.zoneBox ? searchParams.zoneMode : undefined,
      hideAttempted: searchParams.hideAttempted,
      hideCompleted: searchParams.hideCompleted,
      showOnlyAttempted: searchParams.showOnlyAttempted,
      showOnlyCompleted: searchParams.showOnlyCompleted,
      onlyDrafts: searchParams.onlyDrafts,
      projectsOnly: searchParams.projectsOnly,
      boulders: searchParams.boulders,
      routes: searchParams.routes,
    }),
  );
}

/**
 * Search for climbs directly from the database (no GraphQL round-trip).
 * Used by SSR page components for faster initial page loads.
 *
 * @param params Board route parameters
 * @param searchParams Search/filter parameters from URL
 * @param isDefaultSearch Whether this is a default/unfiltered search (caches longer)
 * @param userId Optional user ID for personal progress filters
 */
export async function cachedSearchClimbs(
  params: ParsedBoardRouteParameters,
  searchParams: SearchRequestPagination,
  isDefaultSearch: boolean,
  userId?: string,
  options?: { cacheable?: boolean },
): Promise<{ climbs: Climb[]; hasMore: boolean }> {
  // MoonBoard list data is still being actively imported/curated, so it bypasses
  // the server cache by default to surface new climbs immediately — except when
  // a caller asks for caching explicitly. Only the `/list` front door does
  // (`fetchFrontDoorListPage`), and every one of those renders was a live search
  // on the biggest board in the catalogue; a 15-minute entry keeps the import
  // freshness the bypass was protecting, and `revalidateClimbSearchTags` still
  // clears it on demand via the board-level tag.
  //
  // Woods gets the same short TTL but never bypasses (see
  // CACHE_DURATION_LIVE_DATA_FRONT_DOOR above).
  //
  // Random sort bypasses unconditionally: each shuffle carries a unique ~31-bit
  // seed, so caching per seed is a 0%-hit-rate entry that only bloats the
  // Next.js data cache.
  const isMoonboard = params.board_name === 'moonboard';
  const isLiveSearchDataBoard = hasLiveSearchData(params.board_name);
  const explicitlyCacheable = options?.cacheable === true;
  const cacheable =
    (options?.cacheable ?? !userId) && searchParams.sortBy !== 'random' && (explicitlyCacheable || !isMoonboard);

  const setIdsStr = [...params.set_ids].sort((a, b) => a - b).join(',');
  const searchParamsJson = buildClimbSearchParamsJson(searchParams);

  if (!cacheable) {
    return _executeClimbSearch(
      params.board_name,
      params.layout_id,
      params.size_id,
      setIdsStr,
      params.angle,
      searchParamsJson,
      userId,
    );
  }

  // Keyed on the board, not on `explicitlyCacheable`: the front door is the only
  // cacheable MoonBoard or Woods caller today, and if a second one appears it
  // inherits the *shorter* TTL — erring toward freshness rather than away from it.
  const resolveRevalidate = () => {
    if (isLiveSearchDataBoard) {
      return CACHE_DURATION_LIVE_DATA_FRONT_DOOR;
    }
    if (isDefaultSearch) {
      return CACHE_DURATION_DEFAULT_SEARCH;
    }
    return CACHE_DURATION_FILTERED_SEARCH;
  };
  const revalidate = resolveRevalidate();
  return _getCachedFn(params.board_name, revalidate)(
    params.board_name,
    params.layout_id,
    params.size_id,
    setIdsStr,
    params.angle,
    searchParamsJson,
    userId,
  );
}
