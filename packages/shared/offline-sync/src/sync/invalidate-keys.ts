/**
 * The ONE table → React Query invalidation-key map.
 *
 * Two consumers, one source: `sync/table-config.ts` (a completed pull of a table)
 * and `mutation-queue/drainer.ts` (a queued write for that table reaching the
 * server). They used to carry near-duplicate copies and both drifted the same
 * way — `['ticks']`, `['playlists']`, `['favorites']`, `['setterFollows']` and
 * `['playlistFollows']` are keys **no reader ever used**, so a completed sync
 * silently refreshed almost nothing. `invalidate-keys-drift.test.ts` now fails
 * when a key here has no reader, and asserts both consumers import this module.
 *
 * A key is a **prefix**: `invalidateQueries({ queryKey: ['logbook'] })` matches
 * every `['logbook', boardName, …]`. And `invalidateQueries` refetches ACTIVE
 * queries only, so the cost of a correct key is bounded to what is on screen.
 * The pull client already gates the whole loop on `totalProcessed > 0`, so a
 * cycle that moved zero rows invalidates nothing at all.
 *
 * "On screen" is still not free. A climb list is an infinite query, so one
 * invalidation re-reads every page it has loaded, in sequence, and cancels a
 * next-page fetch in flight. The heads in `BOARD_SCOPED_KEY_HEADS` are therefore
 * narrowed to the board whose rows changed (`scopedInvalidateFilters`).
 */
export type InvalidateKeys = readonly (readonly string[])[];

export const TABLE_INVALIDATE_KEYS: Record<string, InvalidateKeys> = {
  // ['logbook'] — the climb-detail / climb-list logbook accumulator
  // (logbook-keys.ts builds ['logbook', boardName, …]).
  // ['localTicks'] — the "waiting to sync" badge clears once a tick lands.
  // ['climb'] — the detail's server-side ascent + vote counts.
  // ['userTicks'] / ['userProfileStats'] / ['userClimbPercentile'] — the You
  //   page's three reads (use-you-data.ts). All three derive from the logbook,
  //   so a synced or drained tick must reach the stats card too, not only the
  //   charts. The You page keeps them disabled while it is off screen, so
  //   this marks them stale and the refetch waits until the climber opens it.
  // ['searchClimbs'] / ['infiniteSearchClimbs'] / ['searchClimbsCount'] — a tick
  //   at a new angle grades a stats row server-side; the drainer fires these
  //   once the tick lands so the list refetches (the pull path is already
  //   covered by the board_climb_stats entry below).
  //   Personal grades (#4828) add a second reason, and it holds on BOTH
  //   consumers: a tick can carry the climber's own grade, and that grade is
  //   what the list filters and sorts by, so a pulled or drained tick moves
  //   climbs between grade bands. Without these keys the list keeps showing a
  //   re-graded climb in the band it just left.
  // ['sessionWorkouts'] — a session's workout blocks (#6903) are tallied from
  //   its ticks on read, so a tick landing, edited or deleted moves them.
  // ['smartPlaylist', 'CLIMB_LATER'] — the list can be filtered and sorted by the
  //   climber's own logbook. The network read of what is saved (['myClimbLater'])
  //   stays out on purpose: a tick must not cost a request for the whole list.
  // ['climbLogs'] — everyone's logs on a climb hold the viewer's own row, so a
  //   queued save changes it once the server has it.
  boardsesh_ticks: [
    ['logbook'],
    ['localTicks'],
    ['climb'],
    ['userTicks'],
    ['userProfileStats'],
    ['userClimbPercentile'],
    ['searchClimbs'],
    ['infiniteSearchClimbs'],
    ['searchClimbsCount'],
    ['sessionWorkouts'],
    ['climbLogs'],
    ['smartPlaylist', 'RECOMMENDED_AT_LEVEL'],
    ['smartPlaylist', 'RECOMMENDED_CROWD_FAVORITES'],
    ['smartPlaylist', 'RECOMMENDED_HIDDEN_GEMS'],
    ['smartPlaylist', 'RECOMMENDED_FRESH'],
    ['smartPlaylist', 'PROJECTS'],
    ['smartPlaylist', 'CLIMB_LATER'],
    ['mySmartPlaylistCounts'],
  ],

  // A rating-only change can arrive without a tick changing at all.
  board_climb_ratings: [
    ['logbook'],
    ['localTicks'],
    ['climb'],
    ['searchClimbs'],
    ['infiniteSearchClimbs'],
    ['searchClimbsCount'],
    ['playlistClimbs'],
  ],

  // ['sessionWorkouts'] / ['sessionWorkoutHeadlines'] — the workout a session
  //   was climbed to (#6903): its summary, detail and feed-card line.
  session_workouts: [['sessionWorkouts'], ['sessionWorkoutHeadlines']],

  // ['userPlaylists'] — the owned-playlist list (use-mobile-climb-actions-data).
  // ['playlistClimbs'] — a playlist's climb rows (@boardsesh/playlists-react).
  // ['playlist'] — the detail row, which also carries isPinnedByMe /
  //   isFollowedByMe / followerCount.
  playlists: [['userPlaylists'], ['playlistClimbs'], ['playlist']],
  playlist_climbs: [['userPlaylists'], ['playlistClimbs'], ['playlist']],
  user_playlist_pins: [['userPlaylists'], ['playlist']],

  // ['searchClimbs'] / ['infiniteSearchClimbs'] — the heart on each list row.
  // ['searchClimbsCount'] — the Liked collection's filtered result count.
  // ['favoriteStatus'] — the per-climb heart, which must refetch AFTER a queued
  //   favorite lands: the optimistic write at enqueue time can otherwise be
  //   overwritten by a network refetch that raced the drain.
  // ['smartPlaylist', 'CLIMB_LATER'] / ['smartPlaylist', 'LIKED_CLIMBS'] /
  //   ['mySmartPlaylistCounts'] — the Climb later list, under both its names, and
  //   its library-card count, which must drop a climb taken off it once the write
  //   lands (otherwise Play drains a fresh list that no longer holds the rows on
  //   screen, #5304).
  // ['localTicks', 'climbLater']: which climbs are saved, read from SQLite. It
  //   sits under ['localTicks'] because each save says whether the climb was sent,
  //   so every tick that lands, moves or goes re-reads it with no key of its own.
  user_favorites: [
    ['searchClimbs'],
    ['infiniteSearchClimbs'],
    ['searchClimbsCount'],
    ['favoriteStatus'],
    ['localTicks', 'climbLater'],
    ['smartPlaylist', 'CLIMB_LATER'],
    ['smartPlaylist', 'LIKED_CLIMBS'],
    ['mySmartPlaylistCounts'],
  ],

  // Not pulled any more. An outbox can still hold writes to it from an older
  // bundle, which the server puts into the climber's favourites.
  user_climb_later: [
    ['localTicks', 'climbLater'],
    ['smartPlaylist', 'CLIMB_LATER'],
  ],

  // Follow changes affect Following searches on every board. This platform-neutral
  // table map knows query prefixes, not each client's filter-bearing key shape,
  // so it deliberately invalidates unfiltered searches too. Only active queries
  // refetch; inactive searches are marked stale until the next visit.
  user_follows: [
    ['publicProfile'],
    ['searchUsers'],
    ['followers'],
    ['following'],
    ['followedAuthors'],
    ['crewFeed'],
    ['climbLogs'],
    ['setterStats'],
    ['searchClimbs'],
    ['infiniteSearchClimbs'],
    ['searchClimbsCount'],
  ],

  // Following-only catalogue reads, Crew, everyone's logs on a climb (a private
  // climber's are there only for their followers) and the complete author snapshot.
  // Setter identities can be accountless OR linked: followSetter/unfollowSetter
  // also insert/delete user_follows for a linked Boardsesh account. Keep profile
  // and user-follow queries fresh after that server-side side effect lands.
  setter_follows: [
    ['publicProfile'],
    ['followers'],
    ['following'],
    ['searchUsers'],
    ['followedAuthors'],
    ['crewFeed'],
    ['climbLogs'],
    ['setterStats'],
    ['searchClimbs'],
    ['infiniteSearchClimbs'],
    ['searchClimbsCount'],
  ],

  // Playlist follow state is a field on the playlist detail row
  // (isFollowedByMe + followerCount on ['playlist', uuid]), not its own query.
  playlist_follows: [['playlist']],

  // Board reference data: the list, the count, the detail, and the setter picker
  // (#5407 made ['setterStats'] a local read too — a sync that adds/removes
  // climbs changes who's set on the board, so it must refresh alongside search).
  //
  // ['similarClimbs'] / ['holdHeatmap'] — answered on device from board_climbs
  // joined to the derived holds index (holds-index/), so a climb arriving,
  // changing or being hidden changes the strip and the heatmap.
  //
  // ['localClimbArt'] / ['localTicks', 'activity'] — Home's projects shelf
  //   (#7691) draws its rows from board_climbs' frames, and its tick read joins
  //   board_climbs for each climb's name and layout. A board downloaded after
  //   the shelf first drew must fill in the blank tiles and "Unknown climb".
  //
  // ['localSavedClimbs'] — Home's Climb later shelf (#6002): the same for its
  //   rows, whose grades come from the stats and grades tables below.
  board_climbs: [
    ['searchClimbs'],
    ['infiniteSearchClimbs'],
    ['searchClimbsCount'],
    ['climb'],
    ['setterStats'],
    ['similarClimbs'],
    ['holdHeatmap'],
    ['localClimbArt'],
    ['localTicks', 'activity'],
    ['localSavedClimbs'],
  ],
  // The setter picker reads stats too, on Woods only: a climb set at another angle
  // counts toward its setter at the browsed angle once it has a stats row there
  // (the browsed-angle restriction, #5642), so a stats pull can change a count.
  // ['holdHeatmap'] too: stats colour the ascent and grade modes, and decide the
  // climb set for minAscents / minRating / grade-range filters. Only an active
  // query refetches, so this costs nothing unless the overlay is up.
  // ['climbStatsHistory'] — the play drawer's per-angle stats, read local-first
  // from this table once the climb's layout is downloaded.
  board_climb_stats: [
    ['searchClimbs'],
    ['infiniteSearchClimbs'],
    ['searchClimbsCount'],
    ['climb'],
    ['setterStats'],
    ['holdHeatmap'],
    ['climbStatsHistory'],
    ['localSavedClimbs'],
  ],
  // The stats keys plus the two grade-specific keys the play-drawer grade
  // section and the by-angle chart read.
  board_climb_grades: [
    ['searchClimbs'],
    ['infiniteSearchClimbs'],
    ['searchClimbsCount'],
    ['climb'],
    ['boardseshGrade'],
    ['boardseshGradesForAngles'],
    ['localSavedClimbs'],
  ],

  // The device-derived holds index (holds-index/hold-index.ts). Not a synced
  // table — nothing pulls or drains it — but the index builder invalidates
  // through this map after a chunk changed rows, so it lives here with the rest.
  board_climb_hold_sets: [['similarClimbs'], ['holdHeatmap']],

  // Deliberately empty — not a placeholder.
  //
  // A wall's holds and photo are read back through the spray wall registry
  // (`packages/mobile/src/lib/spray/spray-wall-registry.ts`, SW-07 / #5440),
  // which is a plain map the render path reads synchronously and which carries
  // its own subscription — there is no query key to bust. The climb-facing half
  // of a hold edit (a published climb that lost a hold gets its badge) rides
  // on `board_climbs.missing_hold_count` and is already covered by that table's
  // keys above. Give this real keys if a wall ever grows a React Query surface.
  spray_walls: [],
};

/**
 * Keys to invalidate for `tableName`, or `null` when the table is not mapped at
 * all. `null` is the "someone added a table and forgot the UI" signal; an empty
 * array is a deliberate "nothing reads this yet", and callers must tell them
 * apart rather than warning on both.
 */
export function invalidateKeysForTable(tableName: string): InvalidateKeys | null {
  return TABLE_INVALIDATE_KEYS[tableName] ?? null;
}

/**
 * Query-key heads whose keys name ONE board (an input object carrying
 * `boardName`/`boardType` + `layoutId`). A change on one board has nothing to
 * say to another board's entry, and the heatmap's aggregate is the most
 * expensive read on the device — re-running it for a board nobody is looking at
 * on every sync page is pure cost.
 *
 * The three climb-search heads are here for the same reason, at a higher price
 * (#6302): every key is `[head, ClimbSearchInput, viewerId?]`, and a pull of one
 * spray wall used to refetch the Kilter list on screen once per table. A list
 * reads SQLite only when its own `boardName:layoutId:sizeId` is a downloaded
 * scope, so rows landing for any other board cannot change what it shows.
 */
const BOARD_SCOPED_KEY_HEADS: ReadonlySet<string> = new Set([
  'holdHeatmap',
  'similarClimbs',
  'searchClimbs',
  'infiniteSearchClimbs',
  'searchClimbsCount',
]);

export type BoardScopeKey = { boardType: string; layoutId: number };

type QueryKeyHolder = { queryKey: readonly unknown[] };

function boardOfKeyPart(part: unknown): BoardScopeKey | null {
  if (!part || typeof part !== 'object' || Array.isArray(part)) {
    return null;
  }
  const record = part as Record<string, unknown>;
  const input = record.input && typeof record.input === 'object' ? (record.input as Record<string, unknown>) : record;
  const boardType = typeof input.boardName === 'string' ? input.boardName : input.boardType;
  if (typeof boardType !== 'string' || typeof input.layoutId !== 'number') {
    return null;
  }
  return { boardType, layoutId: input.layoutId };
}

/**
 * True when a query's key belongs to `scope`'s board, or names no board at all
 * (conservative: a key we cannot read is always refreshed).
 */
export function queryKeyMatchesBoardScope(queryKey: readonly unknown[], scope: BoardScopeKey): boolean {
  // `['similarClimbs', boardName, climbUuid, layoutId, …]` (use-similar-climbs.ts)
  // carries the board as plain positional values rather than an input object.
  if (queryKey[0] === 'similarClimbs' && typeof queryKey[1] === 'string' && typeof queryKey[3] === 'number') {
    return queryKey[1] === scope.boardType && queryKey[3] === scope.layoutId;
  }
  for (const part of queryKey) {
    const board = boardOfKeyPart(part);
    if (board) {
      return board.boardType === scope.boardType && board.layoutId === scope.layoutId;
    }
  }
  return true;
}

/**
 * The filters to invalidate `key` with after a change on `scope`'s board:
 * board-scoped heads get a predicate so only that board's entries refetch;
 * every other key (and every change with no board) is invalidated whole.
 */
export function scopedInvalidateFilters(
  key: readonly string[],
  scope: BoardScopeKey | null | undefined,
): { queryKey: readonly unknown[]; predicate?: (query: QueryKeyHolder) => boolean } {
  if (!scope || !BOARD_SCOPED_KEY_HEADS.has(key[0] ?? '')) {
    return { queryKey: key };
  }
  return { queryKey: key, predicate: (query) => queryKeyMatchesBoardScope(query.queryKey, scope) };
}
