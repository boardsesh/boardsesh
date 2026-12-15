import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { boardseshTicks } from '../../schema/app/ascents.js';
import { userFavorites } from '../../schema/app/favorites.js';
import { playlistClimbs, playlistOwnership, playlists } from '../../schema/app/playlists.js';
import { boardClimbs, boardClimbStats } from '../../schema/boards/unified.js';
import { applyMoonBoardLogbook, MoonBoardLogbookNeedsAttention } from '../logbook.js';
import { MOONBOARD_FAVOURITES_LIST_NAME, normalizeMoonBoardLists } from '../lists.js';
import { catalogClimbUuid } from '../identity.js';
import type { MoonBoardLogbookImportOptions } from '../types.js';
import { localMoonBoardTestDatabaseUrl } from './database-target.js';
import { applyGeneratedMigration, createLooseTable, createStrictTable } from './fixture-tables.js';

const FAVOURITES = MOONBOARD_FAVOURITES_LIST_NAME;

/** One flat row as the companion worker passes it on: list fields, then the problem it names. */
const listRow = (listApiId: number, listname: string, itemApiId: number, overrides: Record<string, unknown> = {}) => ({
  listApiId,
  listname,
  listDescription: null,
  listItemApiId: itemApiId ? listApiId * 1000 + itemApiId : 0,
  listDateInserted: '2026-01-01T00:00:00',
  listDateUpdated: null,
  setup: itemApiId ? 1 : 0,
  order: 0,
  configuration: itemApiId ? 3 : 0,
  board: 0,
  itemApiId,
  listType: listname === FAVOURITES ? 0 : 1,
  problemName: itemApiId ? 'Synthetic problem' : null,
  problemGrade: itemApiId ? '6B+' : null,
  gymId: 0,
  ...overrides,
});
type ListRow = ReturnType<typeof listRow>;
const listsOf = (rows: unknown[]) => ({
  schemaVersion: 1,
  scope: 'authenticated_account_own_lists',
  count: rows.length,
  response: { gyms: [], lists: rows },
});
const logbookRow = (apiId = 1) => ({
  apiId,
  itemId: 42,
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
const snapshot = (logbook: unknown[], lists?: unknown, accountId = 'account') => ({
  schemaVersion: 1,
  scope: 'authenticated_account_own_logbook',
  accountId,
  count: logbook.length,
  observedAppCount: logbook.length,
  response: { gyms: [], logbook },
  ...(lists === undefined ? {} : { lists }),
});

void test('normalizes favourites, ordered lists and empty lists', () => {
  const parsed = normalizeMoonBoardLists(
    listsOf([
      listRow(11, '  Projects  ', 202, { order: 1, listDescription: '  Winter goals  ' }),
      listRow(10, FAVOURITES, 201),
      listRow(11, '  Projects  ', 201, { order: 0, listDescription: '  Winter goals  ' }),
      listRow(12, 'Empty', 0),
    ]),
  );
  assert.equal(parsed.count, 4);
  assert.deepEqual(parsed.lists, [
    {
      listId: '10',
      name: FAVOURITES,
      description: null,
      isFavourites: true,
      items: [{ listItemId: '10201', problemId: 201, setup: 1, configuration: 3 }],
    },
    {
      listId: '11',
      name: 'Projects',
      description: 'Winter goals',
      isFavourites: false,
      items: [
        { listItemId: '11201', problemId: 201, setup: 1, configuration: 3 },
        { listItemId: '11202', problemId: 202, setup: 1, configuration: 3 },
      ],
    },
    { listId: '12', name: 'Empty', description: null, isFavourites: false, items: [] },
  ]);
  assert.deepEqual(normalizeMoonBoardLists(listsOf([])), { count: 0, lists: [] });
});

void test('names and descriptions fit the playlist limits without splitting a character', () => {
  const name = `${'a'.repeat(99)}🧗 tail`;
  const [list] = normalizeMoonBoardLists(
    listsOf([listRow(11, name, 0, { listDescription: `${'b'.repeat(499)}🧗` })]),
  ).lists;
  assert.equal(list.name, 'a'.repeat(99));
  assert.equal(list.description, 'b'.repeat(499));
  assert.equal(
    normalizeMoonBoardLists(listsOf([listRow(11, 'Blank', 0, { listDescription: '   ' })])).lists[0].description,
    null,
  );
});

void test('malformed or unfamiliar list snapshots need attention', () => {
  const good = () => [listRow(10, FAVOURITES, 201), listRow(11, 'Projects', 201), listRow(12, 'Empty', 0)];
  const withRow = (index: number, overrides: Record<string, unknown>) =>
    good().map((row, position) => (position === index ? { ...row, ...overrides } : row));
  const without = (field: keyof ListRow) =>
    good().map((row) => {
      const copy: Record<string, unknown> = { ...row };
      delete copy[field];
      return copy;
    });
  const envelopes: unknown[] = [
    null,
    [],
    'lists',
    { ...listsOf(good()), schemaVersion: 2 },
    { ...listsOf(good()), scope: 'authenticated_account_own_logbook' },
    { ...listsOf(good()), count: 2 },
    { ...listsOf(good()), count: '3' },
    { ...listsOf(good()), response: { gyms: [], lists: good(), nextPage: 2 } },
    { ...listsOf(good()), response: { lists: good() } },
    { ...listsOf(good()), response: { gyms: null, lists: good() } },
    { ...listsOf(good()), response: [] },
    listsOf(Array.from({ length: 20_001 }, (_, index) => listRow(1, 'Huge', index + 1, { listItemApiId: index + 1 }))),
    listsOf([...good(), null]),
    listsOf([...good(), ['row']]),
    listsOf(withRow(1, { listApiId: 0 })),
    listsOf(withRow(1, { listApiId: '11' })),
    listsOf(withRow(1, { itemApiId: -1 })),
    listsOf(withRow(1, { itemApiId: '201' })),
    listsOf(withRow(1, { listItemApiId: 0 })),
    listsOf(withRow(1, { listItemApiId: 1.5 })),
    listsOf(withRow(1, { setup: null })),
    listsOf(withRow(1, { setup: 0 })),
    listsOf(withRow(1, { configuration: 1.5 })),
    listsOf(withRow(1, { configuration: 0 })),
    listsOf(withRow(1, { order: null })),
    listsOf(withRow(1, { listType: '1' })),
    listsOf(withRow(1, { listname: '   ' })),
    listsOf(withRow(1, { listname: 7 })),
    listsOf(withRow(1, { listname: 'x'.repeat(1001) })),
    listsOf(withRow(1, { listDescription: 7 })),
    listsOf(withRow(1, { listname: 'Pro\u0000jects' })),
    listsOf(withRow(1, { listDescription: 'Winter\u0000goals' })),
    listsOf(without('listDescription')),
    listsOf(without('order')),
    // One list's rows disagree about the list itself.
    listsOf([...good(), listRow(11, 'Renamed', 202)]),
    listsOf([...good(), listRow(11, 'Projects', 202, { listDescription: 'changed' })]),
    // The empty-list row is the only row its list has, and names no board.
    listsOf(withRow(2, { setup: 1 })),
    listsOf(withRow(2, { configuration: 3 })),
    listsOf([...good(), listRow(12, 'Empty', 203)]),
    listsOf([...good(), listRow(12, 'Empty', 0)]),
    listsOf([listRow(12, 'Empty', 203), listRow(12, 'Empty', 0)]),
    // Duplicate identities.
    listsOf([...good(), listRow(11, 'Projects', 202, { listItemApiId: 11201 })]),
    listsOf([...good(), listRow(11, 'Projects', 201, { listItemApiId: 99999 })]),
    listsOf([...good(), listRow(13, FAVOURITES, 202)]),
  ];
  for (const envelope of envelopes) {
    assert.throws(() => normalizeMoonBoardLists(envelope), MoonBoardLogbookNeedsAttention);
  }
  // The same problem at two angles is two items, not a duplicate.
  assert.equal(
    normalizeMoonBoardLists(
      listsOf([...good(), listRow(11, 'Projects', 201, { listItemApiId: 99999, configuration: 2 })]),
    ).lists[1].items.length,
    2,
  );
});

const url = localMoonBoardTestDatabaseUrl(process.env.MOONBOARD_TEST_DATABASE_URL);
const schema = `moonboard_lists_${randomUUID().replaceAll('-', '')}`;
const sql = url
  ? postgres(url, { max: 4, connection: { search_path: schema, application_name: schema }, onnotice: () => {} })
  : undefined;
const uuidOf = (problemId: number) => catalogClimbUuid({ id: problemId });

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

async function catalogueClimb(problemId: number, layoutId: number, angles: number[]) {
  const uuid = uuidOf(problemId);
  await sql!`INSERT INTO board_climbs(board_type,uuid,layout_id) VALUES ('moonboard',${uuid},${layoutId})`;
  for (const angle of angles) {
    await sql!`INSERT INTO board_climb_stats(board_type,climb_uuid,angle,display_difficulty,upstream_ascensionist_count)
      VALUES ('moonboard',${uuid},${angle},16,100)`;
  }
  await sql!`INSERT INTO board_climb_aliases VALUES ('moonboard',${uuid},${uuid})`;
}

beforeEach(async () => {
  if (!sql) {
    return;
  }
  await sql.unsafe(`TRUNCATE boardsesh_ticks,board_climbs,board_climb_stats,board_climb_aliases,completion,
    moonboard_logbook_entries,moonboard_list_receipts,moonboard_list_item_receipts,
    user_favorites,playlist_climbs,playlist_ownership,playlists,user_profiles,users RESTART IDENTITY CASCADE`);
  await sql`INSERT INTO users VALUES ('user','Synthetic Climber')`;
  // MoonBoard 2016 (setup 1, layout 2) at 25° and 40°, and MoonBoard 2010 (setup 23, layout 1) at 40°.
  await catalogueClimb(42, 2, [25, 40]);
  await catalogueClimb(43, 2, [40]);
  await catalogueClimb(44, 1, [40]);
  await catalogueClimb(45, 2, [40]);
});
after(async () => {
  if (!sql) {
    return;
  }
  await sql.unsafe(`DROP SCHEMA "${schema}" CASCADE`);
  await sql.end();
});
const dbTest = (name: string, fn: () => Promise<void>) => void test(name, { skip: !sql }, fn);

/** Every logbook row here is catalogued, so no entry is left waiting; logbook-row-rules.test.ts covers gaps. */
const withoutGaps = async (importing: ReturnType<typeof applyMoonBoardLogbook>) => {
  const { unresolvedProblemIds, notes: _notes, ...result } = await importing;
  assert.deepEqual(unresolvedProblemIds, []);
  return result;
};
const apply = (lists?: unknown, logbook: unknown[] = [], options: MoonBoardLogbookImportOptions = {}) =>
  withoutGaps(applyMoonBoardLogbook(sql!, 'user', 'account', snapshot(logbook, lists), options));
type Favourite = { climbUuid: string; angle: number; boardName: string };
const byClimb = (left: Favourite, right: Favourite) => (left.climbUuid < right.climbUuid ? -1 : 1);
const favourites = async () =>
  (await sql!`SELECT climb_uuid,angle,board_name FROM user_favorites`)
    .map((row): Favourite => ({ climbUuid: row.climb_uuid, angle: row.angle, boardName: row.board_name }))
    .sort(byClimb);
const playlistRows = () =>
  sql!`SELECT p.uuid,p.name,p.description,p.is_public,p.board_type,p.layout_id,o.user_id,o.role
    FROM playlists p JOIN playlist_ownership o ON o.playlist_id=p.id ORDER BY p.id`;
/** Imported playlists get a fresh uuid; the list receipt is how anything finds them again. */
const playlistUuidOf = async (listId: string): Promise<string> =>
  (await sql!`SELECT playlist_uuid FROM moonboard_list_receipts WHERE list_id=${listId}`)[0].playlist_uuid as string;
const playlistClimbRows = (uuid: string) =>
  sql!`SELECT pc.climb_uuid,pc.angle,pc.position FROM playlist_climbs pc JOIN playlists p ON p.id=pc.playlist_id
    WHERE p.uuid=${uuid} ORDER BY pc.position`;
const counts = async () => {
  const [row] = await sql!`SELECT (SELECT count(*) FROM boardsesh_ticks)::int AS ticks,
    (SELECT count(*) FROM moonboard_logbook_entries)::int AS entries,
    (SELECT count(*) FROM user_favorites)::int AS favourites,
    (SELECT count(*) FROM playlists)::int AS playlists,
    (SELECT count(*) FROM playlist_ownership)::int AS owners,
    (SELECT count(*) FROM playlist_climbs)::int AS playlist_climbs,
    (SELECT count(*) FROM moonboard_list_receipts)::int AS list_receipts,
    (SELECT count(*) FROM moonboard_list_item_receipts)::int AS item_receipts,
    (SELECT count(*) FROM completion)::int AS completion`;
  return { ...row };
};
const nothingWritten = {
  ticks: 0,
  entries: 0,
  favourites: 0,
  playlists: 0,
  owners: 0,
  playlist_climbs: 0,
  list_receipts: 0,
  item_receipts: 0,
  completion: 0,
};

dbTest('a snapshot without lists imports the logbook alone, as before', async () => {
  assert.deepEqual(await apply(undefined, [logbookRow()]), { count: 1, inserted: 1, claimed: 0 });
  assert.deepEqual(await counts(), { ...nothingWritten, ticks: 1, entries: 1 });
});

dbTest('favourites become hearts at their angle; a climb already hearted stays as it was', async () => {
  await sql!`INSERT INTO user_favorites(user_id,board_name,climb_uuid,angle) VALUES ('user','moonboard',${uuidOf(43)},25)`;
  const result = await apply(
    listsOf([
      listRow(10, FAVOURITES, 42),
      listRow(10, FAVOURITES, 43, { order: 1 }),
      listRow(10, FAVOURITES, 44, { order: 2, setup: 23 }),
    ]),
  );
  assert.deepEqual(result.lists, {
    count: 3,
    favouritesAdded: 2,
    playlistsCreated: 0,
    playlistItemsAdded: 0,
    unmatched: 0,
  });
  assert.deepEqual(
    await favourites(),
    [
      { climbUuid: uuidOf(42), angle: 40, boardName: 'moonboard' },
      { climbUuid: uuidOf(43), angle: 25, boardName: 'moonboard' },
      { climbUuid: uuidOf(44), angle: 40, boardName: 'moonboard' },
    ].sort(byClimb),
  );
  assert.deepEqual(await counts(), { ...nothingWritten, favourites: 3, item_receipts: 3 });
});

dbTest('a list becomes a private playlist with its climbs in list order', async () => {
  const result = await apply(
    listsOf([
      listRow(11, '  Projects  ', 43, { order: 2, listDescription: 'Winter goals' }),
      listRow(11, '  Projects  ', 42, { order: 0, listDescription: 'Winter goals', configuration: 2 }),
      listRow(11, '  Projects  ', 44, { order: 1, listDescription: 'Winter goals', setup: 23 }),
    ]),
    [logbookRow()],
  );
  assert.deepEqual(result, {
    count: 1,
    inserted: 1,
    claimed: 0,
    lists: { count: 3, favouritesAdded: 0, playlistsCreated: 1, playlistItemsAdded: 3, unmatched: 0 },
  });
  const uuid = await playlistUuidOf('11');
  assert.deepEqual(
    (await playlistRows()).map((row) => ({ ...row })),
    [
      {
        uuid,
        name: 'Projects',
        description: 'Winter goals',
        is_public: false,
        board_type: 'moonboard',
        layout_id: null,
        user_id: 'user',
        role: 'owner',
      },
    ],
  );
  assert.deepEqual(
    (await playlistClimbRows(uuid)).map((row) => ({ ...row })),
    [
      { climb_uuid: uuidOf(42), angle: 25, position: 0 },
      { climb_uuid: uuidOf(44), angle: 40, position: 1 },
      { climb_uuid: uuidOf(43), angle: 40, position: 2 },
    ],
  );
  assert.deepEqual(await counts(), {
    ...nothingWritten,
    ticks: 1,
    entries: 1,
    playlists: 1,
    owners: 1,
    playlist_climbs: 3,
    list_receipts: 1,
    item_receipts: 3,
  });
});

dbTest('an empty list becomes an empty playlist; the same climb at two angles is added once', async () => {
  const result = await apply(
    listsOf([
      listRow(12, 'Someday', 0),
      listRow(11, 'Projects', 42, { configuration: 2 }),
      listRow(11, 'Projects', 42, { order: 1, listItemApiId: 99999 }),
    ]),
  );
  assert.deepEqual(result.lists, {
    count: 3,
    favouritesAdded: 0,
    playlistsCreated: 2,
    playlistItemsAdded: 1,
    unmatched: 0,
  });
  assert.deepEqual(
    (await playlistRows()).map((row) => row.name),
    ['Projects', 'Someday'],
  );
  assert.deepEqual(
    (await playlistClimbRows(await playlistUuidOf('11'))).map((row) => ({ ...row })),
    [{ climb_uuid: uuidOf(42), angle: 25, position: 0 }],
  );
  assert.equal((await counts()).item_receipts, 2);
});

dbTest(
  'items Boardsesh cannot place are counted as unmatched, leave no receipt, and match on a later run',
  async () => {
    const rows = [
      listRow(11, 'Projects', 43),
      listRow(11, 'Projects', 99, { order: 1 }), // no such problem in the catalogue
      listRow(11, 'Projects', 42, { order: 2, setup: 999 }), // unknown hold setup
      listRow(11, 'Projects', 44, { order: 3, setup: 23, configuration: 2 }), // no 25° on this board
      listRow(11, 'Projects', 45, { order: 4, configuration: 2 }), // no statistics at 25°
      listRow(11, 'Projects', 44, { order: 5, listItemApiId: 77777 }), // wrong layout for the problem
      listRow(10, FAVOURITES, 98),
    ];
    assert.deepEqual((await apply(listsOf(rows))).lists, {
      count: 7,
      favouritesAdded: 0,
      playlistsCreated: 1,
      playlistItemsAdded: 1,
      unmatched: 6,
    });
    assert.deepEqual(await counts(), {
      ...nothingWritten,
      playlists: 1,
      owners: 1,
      playlist_climbs: 1,
      list_receipts: 1,
      item_receipts: 1,
    });
    const [{ updated_at: firstUpdate }] = await sql!`SELECT updated_at FROM playlists`;
    await catalogueClimb(99, 2, [40]);
    await catalogueClimb(98, 2, [40]);
    assert.deepEqual((await apply(listsOf(rows))).lists, {
      count: 7,
      favouritesAdded: 1,
      playlistsCreated: 0,
      playlistItemsAdded: 1,
      unmatched: 4,
    });
    const uuid = await playlistUuidOf('11');
    assert.deepEqual(
      (await playlistClimbRows(uuid)).map((row) => ({ ...row })),
      [
        { climb_uuid: uuidOf(43), angle: 40, position: 0 },
        { climb_uuid: uuidOf(99), angle: 40, position: 1 },
      ],
    );
    const [{ updated_at: secondUpdate }] = await sql!`SELECT updated_at FROM playlists`;
    assert.ok(secondUpdate > firstUpdate, 'a playlist that gained climbs re-syncs');
  },
);

dbTest('re-runs never duplicate, and what the climber removed stays removed', async () => {
  const first = [
    listRow(10, FAVOURITES, 42),
    listRow(10, FAVOURITES, 43, { order: 1 }),
    listRow(11, 'Projects', 42),
    listRow(11, 'Projects', 43, { order: 1 }),
    listRow(12, 'Old', 45),
  ];
  assert.deepEqual((await apply(listsOf(first))).lists, {
    count: 5,
    favouritesAdded: 2,
    playlistsCreated: 2,
    playlistItemsAdded: 3,
    unmatched: 0,
  });
  const settled = await counts();
  assert.deepEqual((await apply(listsOf(first))).lists, {
    count: 5,
    favouritesAdded: 0,
    playlistsCreated: 0,
    playlistItemsAdded: 0,
    unmatched: 0,
  });
  assert.deepEqual(await counts(), settled);

  // The climber edits in Boardsesh: un-hearts one, removes a climb, renames and deletes playlists.
  const projects = await playlistUuidOf('11');
  await sql!`DELETE FROM user_favorites WHERE climb_uuid=${uuidOf(42)}`;
  await sql!`DELETE FROM playlist_climbs WHERE climb_uuid=${uuidOf(43)}`;
  await sql!`UPDATE playlists SET name='My projects' WHERE uuid=${projects}`;
  await sql!`DELETE FROM playlists WHERE uuid=${await playlistUuidOf('12')}`;

  // A later snapshot adds one favourite and one climb to each list.
  const later = [
    ...first,
    listRow(10, FAVOURITES, 44, { order: 2, setup: 23 }),
    listRow(11, 'Projects', 44, { order: 2, setup: 23 }),
    listRow(12, 'Old', 43, { order: 1 }),
  ];
  assert.deepEqual((await apply(listsOf(later))).lists, {
    count: 8,
    favouritesAdded: 1,
    playlistsCreated: 0,
    playlistItemsAdded: 1,
    unmatched: 0,
  });
  assert.deepEqual(
    (await favourites()).map((favourite) => favourite.climbUuid).sort(),
    [uuidOf(43), uuidOf(44)].sort(),
  );
  assert.deepEqual(
    (await playlistRows()).map((row) => row.name),
    ['My projects'],
  );
  assert.deepEqual(
    (await playlistClimbRows(projects)).map((row) => ({ ...row })),
    [
      { climb_uuid: uuidOf(42), angle: 40, position: 0 },
      { climb_uuid: uuidOf(44), angle: 40, position: 1 },
    ],
  );
});

dbTest(
  'importing the same logbook, favourites and lists twice adds nothing; one more entry adds one tick',
  async () => {
    const logbook = [logbookRow(1), { ...logbookRow(2), itemId: 43 }];
    const lists = listsOf([
      listRow(10, FAVOURITES, 42),
      listRow(10, FAVOURITES, 44, { order: 1, setup: 23 }),
      listRow(11, 'Projects', 43),
      listRow(11, 'Projects', 45, { order: 1 }),
      listRow(12, 'Someday', 0),
    ]);
    assert.deepEqual(await apply(lists, logbook), {
      count: 2,
      inserted: 2,
      claimed: 0,
      lists: { count: 5, favouritesAdded: 2, playlistsCreated: 2, playlistItemsAdded: 2, unmatched: 0 },
    });
    const settled = await counts();
    assert.deepEqual(settled, {
      ...nothingWritten,
      ticks: 2,
      entries: 2,
      favourites: 2,
      playlists: 2,
      owners: 2,
      playlist_climbs: 2,
      list_receipts: 2,
      item_receipts: 4,
    });

    assert.deepEqual(await apply(lists, logbook), {
      count: 2,
      inserted: 0,
      claimed: 0,
      lists: { count: 5, favouritesAdded: 0, playlistsCreated: 0, playlistItemsAdded: 0, unmatched: 0 },
    });
    assert.deepEqual(await counts(), settled);

    // A later snapshot with one more logbook entry, on the same climb and day as an imported one.
    assert.deepEqual(await apply(lists, [...logbook, logbookRow(3)]), {
      count: 3,
      inserted: 1,
      claimed: 0,
      lists: { count: 5, favouritesAdded: 0, playlistsCreated: 0, playlistItemsAdded: 0, unmatched: 0 },
    });
    assert.deepEqual(await counts(), { ...settled, ticks: 3, entries: 3 });
  },
);

dbTest('a favourite already saved under an alias uuid is not added again', async () => {
  await sql!`INSERT INTO board_climb_aliases VALUES ('moonboard','legacy-uuid',${uuidOf(42)})`;
  await sql!`INSERT INTO user_favorites(user_id,board_name,climb_uuid,angle) VALUES ('user','moonboard','legacy-uuid',40)`;
  assert.equal((await apply(listsOf([listRow(10, FAVOURITES, 42)]))).lists?.favouritesAdded, 0);
  assert.equal((await counts()).favourites, 1);
  assert.equal((await counts()).item_receipts, 1);
});

dbTest('malformed lists hold the whole job before the logbook or a list is written', async () => {
  let completed = false;
  const beforeCommit = async () => {
    completed = true;
  };
  for (const lists of [
    null,
    { ...listsOf([listRow(11, 'Projects', 42)]), count: 2 },
    {
      ...listsOf([listRow(11, 'Projects', 42)]),
      response: { gyms: [], lists: [listRow(11, 'Projects', 42)], more: true },
    },
    listsOf([listRow(11, 'Projects', 42, { setup: '1' })]),
  ]) {
    await assert.rejects(apply(lists, [logbookRow()], { beforeCommit }), MoonBoardLogbookNeedsAttention);
  }
  assert.equal(completed, false);
  assert.deepEqual(await counts(), nothingWritten);
});

dbTest('dry run and a failed completion roll lists back with the logbook', async () => {
  const lists = listsOf([listRow(10, FAVOURITES, 42), listRow(11, 'Projects', 43), listRow(12, 'Empty', 0)]);
  const beforeCommit = async (tx: postgres.TransactionSql) => {
    await tx`INSERT INTO completion VALUES (true)`;
  };
  await assert.rejects(
    apply(lists, [logbookRow()], {
      beforeCommit: async (tx: postgres.TransactionSql) => {
        await beforeCommit(tx);
        throw new Error('request fence changed');
      },
    }),
    /request fence changed/,
  );
  assert.deepEqual(await counts(), nothingWritten);
  assert.deepEqual(await apply(lists, [logbookRow()], { dryRun: true, beforeCommit }), {
    count: 1,
    inserted: 1,
    claimed: 0,
    lists: { count: 3, favouritesAdded: 1, playlistsCreated: 2, playlistItemsAdded: 1, unmatched: 0 },
  });
  assert.deepEqual(await counts(), nothingWritten);
});

/** Everything an import can write for one climber, in a stable order. */
const rowsOwnedBy = async (userId: string) => {
  const plain = (rows: readonly Record<string, unknown>[]) => Array.from(rows, (row) => ({ ...row }));
  return {
    ticks: plain(
      await sql!`SELECT uuid,climb_uuid,angle,status,attempt_count,comment,origin::text,climbed_at::text
      FROM boardsesh_ticks WHERE user_id=${userId} ORDER BY uuid`,
    ),
    entries: plain(
      await sql!`SELECT account_id,entry_id,tick_uuid FROM moonboard_logbook_entries
      WHERE user_id=${userId} ORDER BY account_id,entry_id`,
    ),
    favourites: plain(
      await sql!`SELECT climb_uuid,angle,board_name,updated_at::text FROM user_favorites
      WHERE user_id=${userId} ORDER BY climb_uuid,angle`,
    ),
    playlists: plain(
      await sql!`SELECT p.uuid,p.name,p.is_public,p.updated_at::text,o.role FROM playlists p
      JOIN playlist_ownership o ON o.playlist_id=p.id WHERE o.user_id=${userId} ORDER BY p.uuid`,
    ),
    playlistClimbs: plain(
      await sql!`SELECT p.uuid,pc.climb_uuid,pc.angle,pc.position FROM playlist_climbs pc
      JOIN playlists p ON p.id=pc.playlist_id JOIN playlist_ownership o ON o.playlist_id=p.id
      WHERE o.user_id=${userId} ORDER BY p.uuid,pc.position`,
    ),
    listReceipts: plain(
      await sql!`SELECT account_id,list_id,playlist_uuid FROM moonboard_list_receipts
      WHERE user_id=${userId} ORDER BY account_id,list_id`,
    ),
    itemReceipts: plain(
      await sql!`SELECT account_id,list_item_id,list_id,climb_uuid,angle FROM moonboard_list_item_receipts
      WHERE user_id=${userId} ORDER BY account_id,list_item_id`,
    ),
  };
};
/** One logbook, favourites and lists, identical source ids whoever's account it came from. */
const sameSourceIds = {
  logbook: [logbookRow(1), { ...logbookRow(2), itemId: 43 }],
  lists: listsOf([
    listRow(10, FAVOURITES, 42),
    listRow(10, FAVOURITES, 44, { order: 1, setup: 23 }),
    listRow(11, 'Projects', 43),
    listRow(11, 'Projects', 45, { order: 1 }),
    listRow(12, 'Someday', 0),
  ]),
};
const importFor = (userId: string, accountId: string) =>
  withoutGaps(
    applyMoonBoardLogbook(sql!, userId, accountId, snapshot(sameSourceIds.logbook, sameSourceIds.lists, accountId)),
  );
/** A tick logged in Boardsesh that matches logbookRow(1): climb 42 at 40°, flashed on 2 January. */
const nativeFlash = (userId: string, uuid: string) =>
  sql!`INSERT INTO boardsesh_ticks(uuid,user_id,board_type,climb_uuid,angle,origin,status,attempt_count,comment,climbed_at)
    VALUES (${uuid},${userId},'moonboard',${uuidOf(42)},40,'native','flash',1,'logged at the wall','2026-01-02 18:00:00')`;
const listsCopied = { count: 5, favouritesAdded: 2, playlistsCreated: 2, playlistItemsAdded: 2, unmatched: 0 };
const listsUnchanged = { count: 5, favouritesAdded: 0, playlistsCreated: 0, playlistItemsAdded: 0, unmatched: 0 };
const shapeOf = (rows: Awaited<ReturnType<typeof rowsOwnedBy>>) =>
  Object.fromEntries(Object.entries(rows).map(([name, list]) => [name, list.length]));
const copiedShape = {
  ticks: 2,
  entries: 2,
  favourites: 2,
  playlists: 2,
  playlistClimbs: 2,
  listReceipts: 2,
  itemReceipts: 4,
};

dbTest('two climbers with their own accounts and the same source ids each get only their own rows', async () => {
  await sql!`INSERT INTO users VALUES ('second','Second Climber')`;
  // The second climber already logged, at the wall, the very send the first climber's entry 1 describes.
  await nativeFlash('second', 'second-native');
  const secondBefore = await rowsOwnedBy('second');

  assert.deepEqual(await importFor('user', 'account-a'), { count: 2, inserted: 2, claimed: 0, lists: listsCopied });
  assert.deepEqual(await rowsOwnedBy('second'), secondBefore);
  const first = await rowsOwnedBy('user');
  assert.deepEqual(shapeOf(first), copiedShape);
  assert.ok(first.ticks.every((tick) => tick.origin === 'moonboard_import'));

  assert.deepEqual(await importFor('second', 'account-b'), { count: 2, inserted: 1, claimed: 1, lists: listsCopied });
  assert.deepEqual(await rowsOwnedBy('user'), first);
  const second = await rowsOwnedBy('second');
  assert.deepEqual(shapeOf(second), copiedShape);
  // Its own wall tick was the one claimed, edits kept; no tick of the first climber moved over.
  assert.deepEqual(
    second.ticks.find((tick) => tick.uuid === 'second-native'),
    { ...secondBefore.ticks[0], origin: 'moonboard_import' },
  );
  const firstTicks = new Set(first.ticks.map((tick) => tick.uuid));
  assert.ok(second.ticks.every((tick) => !firstTicks.has(tick.uuid)));
  const firstPlaylists = new Set(first.playlists.map((playlist) => playlist.uuid));
  assert.ok(second.playlists.every((playlist) => !firstPlaylists.has(playlist.uuid)));
  assert.ok(second.entries.every((entry) => entry.account_id === 'account-b'));

  // Running either import again changes nothing for anyone.
  assert.deepEqual(await importFor('user', 'account-a'), { count: 2, inserted: 0, claimed: 0, lists: listsUnchanged });
  assert.deepEqual(await importFor('second', 'account-b'), {
    count: 2,
    inserted: 0,
    claimed: 0,
    lists: listsUnchanged,
  });
  assert.deepEqual(await rowsOwnedBy('user'), first);
  assert.deepEqual(await rowsOwnedBy('second'), second);
});

dbTest('one MoonBoard account linked by two climbers gives each an independent copy', async () => {
  await sql!`INSERT INTO users VALUES ('second','Second Climber')`;
  await nativeFlash('user', 'first-native');

  assert.deepEqual(await importFor('user', 'shared'), { count: 2, inserted: 1, claimed: 1, lists: listsCopied });
  const first = await rowsOwnedBy('user');
  assert.deepEqual(shapeOf(first), copiedShape);

  // The second climber's copy of the same account: its own ticks, hearts, playlists and receipts.
  assert.deepEqual(await importFor('second', 'shared'), { count: 2, inserted: 2, claimed: 0, lists: listsCopied });
  assert.deepEqual(await rowsOwnedBy('user'), first);
  const second = await rowsOwnedBy('second');
  assert.deepEqual(shapeOf(second), copiedShape);
  const firstTicks = new Set(first.ticks.map((tick) => tick.uuid));
  assert.ok(second.ticks.every((tick) => !firstTicks.has(tick.uuid)));
  const firstPlaylists = new Set(first.playlists.map((playlist) => playlist.uuid));
  assert.ok(second.playlists.every((playlist) => !firstPlaylists.has(playlist.uuid)));

  // The first climber prunes their copy; the second climber's next run neither restores nor touches it.
  await sql!`DELETE FROM boardsesh_ticks WHERE uuid=${first.ticks.find((tick) => tick.uuid !== 'first-native')!.uuid as string}`;
  await sql!`DELETE FROM playlists WHERE uuid=${first.playlists[0].uuid as string}`;
  const pruned = await rowsOwnedBy('user');
  assert.deepEqual(await importFor('second', 'shared'), { count: 2, inserted: 0, claimed: 0, lists: listsUnchanged });
  assert.deepEqual(await rowsOwnedBy('user'), pruned);
  assert.deepEqual(await rowsOwnedBy('second'), second);
});

dbTest('a claim that changes no row of this climber needs attention and writes nothing', async () => {
  await nativeFlash('user', 'first-native');
  const before = await counts();
  // Stand in for a tick that is no longer this climber's by the time it is claimed.
  await sql!.unsafe(`CREATE FUNCTION skip_tick_update() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NULL; END';
    CREATE TRIGGER skip_tick_update BEFORE UPDATE ON boardsesh_ticks FOR EACH ROW EXECUTE FUNCTION skip_tick_update()`);
  try {
    await assert.rejects(apply(undefined, [logbookRow(1)]), MoonBoardLogbookNeedsAttention);
  } finally {
    await sql!.unsafe('DROP TRIGGER skip_tick_update ON boardsesh_ticks; DROP FUNCTION skip_tick_update()');
  }
  assert.deepEqual(await counts(), before);
  assert.equal((await rowsOwnedBy('user')).ticks[0].origin, 'native');
});
