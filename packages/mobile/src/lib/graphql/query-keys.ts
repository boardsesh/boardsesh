import type { MyBoardsInput } from '@boardsesh/shared-schema';

/**
 * React Query keys that more than one module has to agree on.
 *
 * A key that only its own hook uses stays next to that hook. A key lands here once
 * something reads the cache imperatively — `queryClient.getQueryData(...)` from
 * a tap handler that must not subscribe — because that reader has no compiler
 * link to the hook that wrote the entry, and a key change would leave it
 * silently resolving `undefined` forever.
 *
 * This file is a leaf on purpose: types only, no hooks, no providers. The
 * imperative readers live deep in provider land, and pulling the `hooks` barrel
 * in for a key would drag half the app's module graph with it.
 */

export const ACTIVE_BOARD_QUERY_KEY = ['activeBoard'] as const;

/** Key `useMyBoards(input)` writes under; call with no argument for the plain roster. */
export const myBoardsQueryKey = (input?: MyBoardsInput) => ['myBoards', input] as const;

/**
 * The roster My Boards and Manage ask for: the plain one plus the viewer's own
 * unfinished spray walls, so their import progress can show. Only those two
 * screens pass it. Its input is part of the key, so this entry never answers the
 * plain `myBoardsQueryKey()` that board pickers and the imperative readers use.
 */
export const MY_BOARDS_WITH_IMPORTS_INPUT: MyBoardsInput = Object.freeze({ includeUnfinishedSprayWalls: true });

/**
 * The boards linked to one gym, and the root every gym's list hangs off.
 *
 * Both live here because two modules that never import each other have to agree
 * on them: `useGymBoards` writes under `gymBoardsQueryKey(gymUuid)`, while
 * `useLinkBoardToGym` invalidates the root once a board joins or leaves a gym —
 * that mutation doesn't know which gym's list is cached, so it drops all of
 * them. A key change on one side only would leave the board switcher listing a
 * board that has since moved.
 */
export const GYM_BOARDS_QUERY_KEY = ['gymBoards'] as const;
export const gymBoardsQueryKey = (gymUuid: string | null) => [...GYM_BOARDS_QUERY_KEY, gymUuid] as const;

/**
 * One gym's picks ("New here?"), per viewer: staff get every pick and climbers
 * only those meant for them. The staff editor invalidates `gymPicksQueryKey(gymUuid)`
 * after a save, which matches every viewer's copy of that gym.
 */
export const GYM_PICKS_QUERY_KEY = ['gymPicks'] as const;
export const gymPicksQueryKey = (gymUuid: string) => [...GYM_PICKS_QUERY_KEY, gymUuid] as const;
export const gymPicksViewerQueryKey = (gymUuid: string, viewerId: string | null) =>
  [...gymPicksQueryKey(gymUuid), viewerId] as const;
/** Home's picks, which regulars get too, so they are not the rows Climbs and the gym page have. */
export const gymPicksForHomeQueryKey = (gymUuid: string, viewerId: string | null) =>
  [...gymPicksQueryKey(gymUuid), viewerId, 'home'] as const;
export const isGymPicksForHome = ({ queryKey }: { queryKey: readonly unknown[] }) => queryKey.at(-1) === 'home';

/** A gym's notice (docs/product/gym-notices.md), per viewer: a report or a block hides it from one climber. */
export const GYM_NOTICE_QUERY_KEY = ['gymNotice'] as const;
export const gymNoticeQueryKey = (gymUuid: string, viewerId: string | null) =>
  [...GYM_NOTICE_QUERY_KEY, gymUuid, viewerId] as const;
/** The same notice with whether they can post one, which costs the server more. The gym page and the composer. */
export const gymPageNoticeQueryKey = (gymUuid: string, viewerId: string | null) =>
  [...gymNoticeQueryKey(gymUuid, viewerId), 'page'] as const;

/** A gym's guest Wi-Fi (docs/product/gym-guest-wifi.md), per viewer. The name only: nothing that holds the password is a query. */
export const GYM_GUEST_WIFI_QUERY_KEY = ['gymGuestWifi'] as const;
export const gymGuestWifiQueryKey = (gymUuid: string, viewerId: string | null) =>
  [...GYM_GUEST_WIFI_QUERY_KEY, gymUuid, viewerId] as const;
/** The same with whether they can share it, which costs the server more. The gym page and the staff form. */
export const gymPageGuestWifiQueryKey = (gymUuid: string, viewerId: string | null) =>
  [...gymGuestWifiQueryKey(gymUuid, viewerId), 'page'] as const;

/** Who climbed at a gym in the last 24 hours, per viewer: the names depend on who asks. */
export const GYM_TODAY_QUERY_KEY = ['gymToday'] as const;
export const gymTodayQueryKey = (gymUuid: string, viewerId: string | null) =>
  [...GYM_TODAY_QUERY_KEY, gymUuid, viewerId] as const;

/**
 * Roots of the gym finder's reads: its rows and pins, and its name matches.
 * The hooks in `hooks/gym-finder.ts` append their input; every gym or board
 * write invalidates the roots through `invalidateGymFinderQueries`.
 */
export const GYM_FINDER_GYMS_QUERY_KEY = 'gymFinderGyms';
export const GYM_FINDER_NAME_MATCHES_QUERY_KEY = 'gymFinderNameMatches';

/**
 * Root keys for the climb reads a moderation verdict changes.
 *
 * `useClimb`, `useSearchClimbs`, `useSearchClimbsCount` and
 * `useInfiniteSearchClimbs` append their input to these roots; the proposal
 * mutations invalidate the roots. They live here rather than next to those
 * hooks because the invalidating side is `proposal-cache.ts`, which must not
 * pull the `hooks` barrel in for a key — an approved hide flips `is_hidden` and
 * an approved grade rewrites the community grade, both baked into rows the
 * lists already hold, so the two sides have to name the same arrays.
 */
export const CLIMB_QUERY_KEY = ['climb'] as const;
export const SEARCH_CLIMBS_QUERY_KEY = ['searchClimbs'] as const;
export const INFINITE_SEARCH_CLIMBS_QUERY_KEY = ['infiniteSearchClimbs'] as const;
export const SEARCH_CLIMBS_COUNT_QUERY_KEY = ['searchClimbsCount'] as const;

/** Shared root for moderation lists and per-climb proposals, invalidated by reports and votes. */
export const PROPOSALS_QUERY_KEY = ['proposals'] as const;

/**
 * Live sessions (the crew rings on Home, "Climbing here now" in the board sheet).
 *
 * Here because Home's pull-to-refresh invalidates the rings' query without
 * rendering it: the row is a self-subscribing component in the list header, so
 * the screen has no query result of its own to call `refetch` on.
 */
export const LIVE_SESSIONS_QUERY_KEY = ['liveSessions'] as const;
export const FOLLOWED_LIVE_SESSIONS_QUERY_KEY = [...LIVE_SESSIONS_QUERY_KEY, 'followed'] as const;
export const boardLiveSessionsQueryKey = (boardId: number | null, boardUuid: string | null = null) =>
  [...LIVE_SESSIONS_QUERY_KEY, 'board', boardId, ...(boardUuid ? [boardUuid] : [])] as const;

/**
 * Logs from climbers the viewer follows, for one climb (the crew counts in the
 * player's Logbook summary).
 *
 * Here because `use-followed-authors.ts` invalidates the root on every follow
 * and unfollow without importing the hook that writes under it. The root is a
 * bare string, like the other entries in `AUTHOR_QUERY_KEYS`.
 *
 * The viewer id is part of the key so one account's rows can never answer for
 * another. The angle is not: the server returns every angle in one answer, so
 * turning the board refetches nothing.
 */
export const FOLLOWING_CLIMB_LOGS_QUERY_KEY = 'followingClimbLogs';
export const followingClimbLogsQueryKey = (viewerId: string | undefined, boardName: string, climbUuid: string | null) =>
  [FOLLOWING_CLIMB_LOGS_QUERY_KEY, viewerId, boardName, climbUuid] as const;

/**
 * Everyone's logs on one climb: the Climbers card and its Everyone list, which
 * read the same pages.
 *
 * The list key carries everything the server filters on, so each chip
 * combination is its own set of pages. Two things change the answer, and
 * `['climbLogs']` is busted by name where they land: a tick saved, edited or
 * deleted, and a follow. Nobody is listed for being followed, but a private
 * climber's logs are there only for the people they let follow them.
 */
export const CLIMB_LOGS_QUERY_KEY = 'climbLogs';
export type ClimbLogsFilters = { angle: number | undefined; withNotes: boolean; sendsOnly: boolean };
export const climbLogsQueryKey = (
  viewerId: string | undefined,
  boardName: string,
  climbUuid: string | null,
  filters: ClimbLogsFilters,
) =>
  [
    CLIMB_LOGS_QUERY_KEY,
    viewerId,
    boardName,
    climbUuid,
    filters.angle ?? null,
    filters.withNotes,
    filters.sendsOnly,
  ] as const;
/** The same logs ranked by shared sends. Under the same root, so a like reaches these rows too. */
export const climbLogsLikeMeQueryKey = (
  viewerId: string | undefined,
  boardName: string,
  climbUuid: string | null,
  filters: ClimbLogsFilters,
) => [...climbLogsQueryKey(viewerId, boardName, climbUuid, filters), 'likeMe'] as const;

/**
 * A session's summary (start time and totals): the Session tab and Home's
 * Session card. Here because Home's pull-to-refresh invalidates it without
 * rendering the card's query.
 */
export const SESSION_SUMMARY_QUERY_KEY = 'sessionSummary';
export const sessionSummaryQueryKey = (sessionId: string | null) => [SESSION_SUMMARY_QUERY_KEY, sessionId] as const;

/**
 * The workouts followed in a session (#6903): summary and session detail. A
 * tick or workout write landing invalidates the `['sessionWorkouts']` prefix
 * (`TABLE_INVALIDATE_KEYS`).
 */
export const sessionWorkoutsQueryKey = (sessionId: string | null | undefined) =>
  ['sessionWorkouts', sessionId ?? null] as const;

/** Feed-card workout lines for one page of sessions (#6903). */
export const sessionWorkoutHeadlinesQueryKey = (sessionIds: readonly string[]) =>
  ['sessionWorkoutHeadlines', ...sessionIds] as const;

/** Home's Fresh beta shelf. Here so pull to refresh can invalidate it without rendering the shelf's query. */
export const RECENT_BETA_LINKS_QUERY_KEY = 'recentBetaLinks';
export const recentBetaLinksQueryKey = (limit: number, boardType: string | null, layoutId: number | null) =>
  [RECENT_BETA_LINKS_QUERY_KEY, limit, boardType, layoutId] as const;

/**
 * Home's new-benchmarks shelf and its See all list, per account and climbs a
 * shelf. The viewer id is in the key, so one account's shelf is never served to
 * the next on a shared phone.
 */
export const NEW_BENCHMARKS_FOR_ME_QUERY_KEY = 'newBenchmarksForMe';
export const newBenchmarksForMeQueryKey = (viewerId: string, perBoard: number) =>
  [NEW_BENCHMARKS_FOR_ME_QUERY_KEY, viewerId, perBoard] as const;

/** Whether the viewer is an admin (`useIsAdmin`). The queues of reports ask again when the server turns them away. */
export const PROFILE_ADMIN_FLAG_QUERY_KEY = ['profileAdminFlag'] as const;

/** Home's crew feed. The lists of videos refresh it too: its session cards show videos. */
export const CREW_FEED_QUERY_KEY = 'crewFeed';

/** Trending and New on the home board (`weekOnBoard`). A logged send takes its climb off them. */
export const WEEK_ON_BOARD_QUERY_KEY = 'weekOnBoard';

export const weekOnBoardQueryKey = (
  viewerId: string,
  boardUuid: string | undefined,
  sizeId: number | undefined,
  angle: number | undefined,
) => [WEEK_ON_BOARD_QUERY_KEY, viewerId, boardUuid ?? null, sizeId ?? null, angle ?? null] as const;
