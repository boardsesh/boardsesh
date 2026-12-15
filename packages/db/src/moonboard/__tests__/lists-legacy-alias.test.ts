import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { boardseshTicks } from '../../schema/app/ascents.js';
import { userFavorites } from '../../schema/app/favorites.js';
import { playlistClimbs, playlistOwnership, playlists } from '../../schema/app/playlists.js';
import { boardClimbs, boardClimbStats } from '../../schema/boards/unified.js';
import { applyMoonBoardLogbook } from '../logbook.js';
import { MOONBOARD_FAVOURITES_LIST_NAME } from '../lists.js';
import { catalogClimbUuid, legacyCatalogClimbUuid } from '../identity.js';
import { localMoonBoardTestDatabaseUrl } from './database-target.js';
import { applyGeneratedMigration, createLooseTable, createStrictTable } from './fixture-tables.js';

// Older catalogue climbs have no alias for the problem id, only one per graded
// angle (`moonboard:{id}:{angle}`). A list item finds its climb the way a
// logbook row does: the id alias first, else the alias for the angle its
// configuration stands for, under the same layout and angle check. A bookmark
// that still finds nothing stays unmatched and never holds the import.

const url = localMoonBoardTestDatabaseUrl(process.env.MOONBOARD_TEST_DATABASE_URL);
const schema = `moonboard_lists_legacy_${randomUUID().replaceAll('-', '')}`;
const sql = url
  ? postgres(url, { max: 4, connection: { search_path: schema, application_name: schema }, onnotice: () => {} })
  : undefined;
const dbTest = (name: string, fn: () => Promise<void>) => void test(name, { skip: !sql }, fn);
const perAngle = (id: number, angle = 40) => legacyCatalogClimbUuid({ id, angle });

before(async () => {
  if (!sql) {
    return;
  }
  await sql.unsafe(`CREATE SCHEMA "${schema}"`);
  await sql.unsafe(
    "CREATE TYPE tick_origin AS ENUM ('native','aurora_pull','kilter_pull','json_import','moonboard_import')",
  );
  for (const table of [boardseshTicks, boardClimbs, boardClimbStats]) {
    await createLooseTable(sql, table);
  }
  await sql.unsafe(`
    CREATE UNIQUE INDEX ON boardsesh_ticks(uuid);
    CREATE UNIQUE INDEX ON board_climb_stats(board_type,climb_uuid,angle);
    CREATE TABLE users(id text PRIMARY KEY,name text);
    CREATE TABLE user_profiles(user_id text,display_name text);
    CREATE TABLE board_climb_aliases(board_type text,alias_uuid text,canonical_uuid text,source text);
    CREATE TABLE completion(done boolean);
  `);
  for (const table of [userFavorites, playlists, playlistClimbs, playlistOwnership]) {
    await createStrictTable(sql, table);
  }
  await applyGeneratedMigration(sql, schema, '_moonboard_oneoff_user_import');
  await applyGeneratedMigration(sql, schema, '_moonboard_list_receipts');
});
beforeEach(async () => {
  if (!sql) {
    return;
  }
  await sql.unsafe(`TRUNCATE boardsesh_ticks,board_climbs,board_climb_stats,board_climb_aliases,completion,
    moonboard_logbook_entries,moonboard_list_receipts,moonboard_list_item_receipts,
    user_favorites,playlist_climbs,playlist_ownership,playlists,user_profiles,users RESTART IDENTITY CASCADE`);
  await sql`INSERT INTO users VALUES ('user','Synthetic Climber')`;
});
after(async () => {
  if (!sql) {
    return;
  }
  await sql.unsafe(`DROP SCHEMA "${schema}" CASCADE`);
  await sql.end();
});

/** A climb on `layout` (setup 1 is layout 2) with statistics at each angle. */
async function climb(uuid: string, { layout = 2, angles = [40] }: { layout?: number; angles?: number[] } = {}) {
  await sql!`INSERT INTO board_climbs(board_type,uuid,layout_id) VALUES ('moonboard',${uuid},${layout})`;
  for (const angle of angles) {
    await sql!`INSERT INTO board_climb_stats(board_type,climb_uuid,angle,display_difficulty,upstream_ascensionist_count)
      VALUES ('moonboard',${uuid},${angle},16,100)`;
  }
}
async function alias(from: string, to: string) {
  await sql!`INSERT INTO board_climb_aliases(board_type,alias_uuid,canonical_uuid) VALUES ('moonboard',${from},${to})`;
}

/** One list row naming a problem on setup 1, configuration 3 (40°). */
const listRow = (listApiId: number, listname: string, itemApiId: number, order = 0) => ({
  listApiId,
  listname,
  listDescription: null,
  listItemApiId: listApiId * 1000 + itemApiId,
  setup: 1,
  order,
  configuration: 3,
  itemApiId,
  listType: listname === MOONBOARD_FAVOURITES_LIST_NAME ? 0 : 1,
});
/** A flash of `itemId` on setup 1 at 40° on 2 January. */
const logbookRow = (apiId: number, itemId: number) => ({
  apiId,
  itemId,
  setup: 1,
  configuration: 3,
  climbedAngle: '40°',
  dateClimbed: '2026-01-02T00:00:00',
  logbookType: 'problem',
  tries: 'Flashed',
  attempts: 0,
  userGrade: '6A',
  userRating: 3,
  comment: '',
  isBenchmark: false,
});
const snapshot = (logbook: unknown[], listRows: unknown[]) => ({
  schemaVersion: 1,
  scope: 'authenticated_account_own_logbook',
  accountId: 'account',
  count: logbook.length,
  observedAppCount: logbook.length,
  response: { gyms: [], logbook },
  lists: {
    schemaVersion: 1,
    scope: 'authenticated_account_own_lists',
    count: listRows.length,
    response: { gyms: [], lists: listRows },
  },
});
/** Import as the worker does: complete the job only when no logbook row waits for the catalogue. */
const importSnapshot = (logbook: unknown[], listRows: unknown[]) =>
  applyMoonBoardLogbook(sql!, 'user', 'account', snapshot(logbook, listRows), {
    acceptsPartialImport: true,
    beforeCommit: async (tx, outcome) => {
      if (!outcome.unresolvedProblemIds.length) {
        await tx`INSERT INTO completion SELECT true WHERE NOT EXISTS (SELECT 1 FROM completion)`;
      }
    },
  });

const counts = async () => {
  const [row] = await sql!`SELECT (SELECT count(*) FROM boardsesh_ticks)::int AS ticks,
    (SELECT count(*) FROM moonboard_logbook_entries)::int AS entries,
    (SELECT count(*) FROM user_favorites)::int AS favourites,
    (SELECT count(*) FROM playlists)::int AS playlists,
    (SELECT count(*) FROM playlist_climbs)::int AS playlist_climbs,
    (SELECT count(*) FROM moonboard_list_item_receipts)::int AS item_receipts,
    (SELECT count(*) FROM completion)::int AS completion`;
  return { ...row };
};
/** Where the climb landed: the tick, the heart and the Projects playlist, with their angles. */
const placements = async () => ({
  ticks: [...(await sql!`SELECT climb_uuid, angle FROM boardsesh_ticks ORDER BY uuid`)].map((row) => ({ ...row })),
  favourites: [...(await sql!`SELECT climb_uuid, angle FROM user_favorites ORDER BY climb_uuid`)].map((row) => ({
    ...row,
  })),
  playlistClimbs: [...(await sql!`SELECT climb_uuid, angle, position FROM playlist_climbs ORDER BY position`)].map(
    (row) => ({ ...row }),
  ),
  itemReceipts: [
    ...(await sql!`SELECT list_item_id, climb_uuid, angle FROM moonboard_list_item_receipts ORDER BY list_item_id`),
  ].map((row) => ({ ...row })),
});

dbTest('a tick, a favourite and a Projects item on a per-angle-only climb each land once, on replay too', async () => {
  // Problem 500 is an older climb whose own uuid is its 40° per-angle uuid.
  await climb(perAngle(500));
  await alias(perAngle(500), perAngle(500));
  // Problem 501 has no alias at all; 502 has only its 25° alias, and the list
  // names it at 40°. Neither bookmark can be placed.
  await climb('older-502', { angles: [25, 40] });
  await alias(perAngle(502, 25), 'older-502');
  const logbook = [logbookRow(1, 500)];
  const listRows = [
    listRow(10, MOONBOARD_FAVOURITES_LIST_NAME, 500),
    listRow(11, 'Projects', 500),
    listRow(11, 'Projects', 501, 1),
    listRow(11, 'Projects', 502, 2),
  ];
  const first = await importSnapshot(logbook, listRows);
  assert.deepEqual([first.inserted, first.claimed, first.unresolvedProblemIds], [1, 0, []]);
  assert.deepEqual(first.lists, {
    count: 4,
    favouritesAdded: 1,
    playlistsCreated: 1,
    playlistItemsAdded: 1,
    unmatched: 2,
  });
  const landed = {
    ticks: [{ climb_uuid: perAngle(500), angle: 40 }],
    favourites: [{ climb_uuid: perAngle(500), angle: 40 }],
    playlistClimbs: [{ climb_uuid: perAngle(500), angle: 40, position: 0 }],
    itemReceipts: [
      { list_item_id: '10500', climb_uuid: perAngle(500), angle: 40 },
      { list_item_id: '11500', climb_uuid: perAngle(500), angle: 40 },
    ],
  };
  assert.deepEqual(await placements(), landed);
  const once = { ticks: 1, entries: 1, favourites: 1, playlists: 1, playlist_climbs: 1, item_receipts: 2 };
  assert.deepEqual(await counts(), { ...once, completion: 1 });

  // The same snapshot again writes nothing twice; the two bookmarks it cannot
  // place are still unmatched, with no receipt, so a later run can try again.
  const replay = await importSnapshot(logbook, listRows);
  assert.deepEqual([replay.inserted, replay.claimed, replay.unresolvedProblemIds], [0, 0, []]);
  assert.deepEqual(replay.lists, {
    count: 4,
    favouritesAdded: 0,
    playlistsCreated: 0,
    playlistItemsAdded: 0,
    unmatched: 2,
  });
  assert.deepEqual(await placements(), landed);
  assert.deepEqual(await counts(), { ...once, completion: 1 });

  // Once the catalogue gains 502's 40° alias, the next run adds it to Projects.
  await alias(perAngle(502), 'older-502');
  const third = await importSnapshot(logbook, listRows);
  assert.deepEqual([third.lists?.playlistItemsAdded, third.lists?.unmatched], [1, 1]);
  assert.deepEqual((await placements()).playlistClimbs.at(-1), { climb_uuid: 'older-502', angle: 40, position: 1 });
  assert.deepEqual(await counts(), { ...once, playlist_climbs: 2, item_receipts: 3, completion: 1 });
});

dbTest('a per-angle bookmark keeps the layout and angle check, and an id alias is tried first', async () => {
  await climb('other-layout', { layout: 4 });
  await alias(perAngle(503), 'other-layout');
  await climb('only-25', { angles: [25] });
  await alias(perAngle(504), 'only-25');
  // Problem 505's id alias names a climb on layout 4; its 40° alias names a
  // climb that would pass, and must not stand in for it.
  await climb('id-layout-4', { layout: 4 });
  await alias(catalogClimbUuid({ id: 505 }), 'id-layout-4');
  await climb('decoy-505');
  await alias(perAngle(505), 'decoy-505');
  const listRows = [503, 504, 505].map((problemId, order) => listRow(11, 'Projects', problemId, order));
  const result = await importSnapshot([], listRows);
  assert.deepEqual(result.lists, {
    count: 3,
    favouritesAdded: 0,
    playlistsCreated: 1,
    playlistItemsAdded: 0,
    unmatched: 3,
  });
  assert.deepEqual(await counts(), {
    ticks: 0,
    entries: 0,
    favourites: 0,
    playlists: 1,
    playlist_climbs: 0,
    item_receipts: 0,
    completion: 1,
  });
});
