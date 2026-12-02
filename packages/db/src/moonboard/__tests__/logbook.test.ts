import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import { randomUUID } from 'node:crypto';
import postgres from 'postgres';
import { getTableConfig, type PgTable } from 'drizzle-orm/pg-core';
import { boardseshTicks } from '../../schema/app/ascents.js';
import { boardClimbs, boardClimbStats } from '../../schema/boards/unified.js';
import { applyMoonBoardLogbook, MoonBoardLogbookNeedsAttention, normalizeMoonBoardLogbook } from '../logbook.js';
import { catalogClimbUuid } from '../identity.js';
import { localMoonBoardTestDatabaseUrl } from './database-target.js';

const sourceRow = (apiId = 1, overrides: Record<string, unknown> = {}) => ({
  apiId,
  itemId: 42,
  setup: 1,
  configuration: 1,
  climbedAngle: '40°',
  dateClimbed: '2026-01-02T00:00:00',
  logbookType: 'problem',
  tries: 'Flashed',
  attempts: 0,
  grade: '6C',
  rating: 4,
  userGrade: '6A',
  userRating: 3,
  comment: 'source comment',
  isBenchmark: true,
  ...overrides,
});
const snapshot = (rows = [sourceRow()]) => ({
  schemaVersion: 1,
  scope: 'authenticated_account_own_logbook',
  accountId: 'account',
  count: rows.length,
  observedAppCount: rows.length,
  response: { gyms: [], logbook: rows },
});

void test('normalizes only proven complete own-account flash records and neutral calendar dates', () => {
  assert.deepEqual(normalizeMoonBoardLogbook(snapshot()), [
    {
      entryId: '1',
      problemId: 42,
      setup: 1,
      angle: 40,
      climbedAt: '2026-01-02 12:00:00',
      status: 'flash',
      attemptCount: 1,
      difficulty: 16,
      quality: 3,
      comment: 'source comment',
      isBenchmark: true,
    },
  ]);
});

void test('unknown ascent meanings, dates, grades, duplicate identities, and incomplete snapshots fail closed', () => {
  for (const overrides of [
    { tries: 'Repeated' },
    { attempts: 2 },
    { attempts: -1 },
    { attempts: 1.5 },
    { userGrade: undefined },
    { userRating: undefined },
    { userRating: 6 },
    { userRating: -1 },
    { userRating: 1.5 },
    { userRating: '3' },
    { dateClimbed: '2026-02-30T00:00:00' },
    { dateClimbed: '2026-01-02T00:00:00Z' },
    { userGrade: 'V4' },
    { setup: 999 },
    { apiId: 0 },
    { climbedAngle: '30°' },
    { isBenchmark: null },
  ])
    assert.throws(() => normalizeMoonBoardLogbook(snapshot([sourceRow(1, overrides)])), MoonBoardLogbookNeedsAttention);
  assert.throws(() => normalizeMoonBoardLogbook(snapshot([sourceRow(), sourceRow()])), MoonBoardLogbookNeedsAttention);
  assert.throws(
    () => normalizeMoonBoardLogbook({ ...snapshot(), observedAppCount: 2 }),
    MoonBoardLogbookNeedsAttention,
  );
  assert.throws(
    () => normalizeMoonBoardLogbook({ ...snapshot(), response: { ...snapshot().response, nextPage: 2 } }),
    MoonBoardLogbookNeedsAttention,
  );
});

void test('personal grade and stars override public metadata, with explicit unset values preserved', () => {
  const [personal] = normalizeMoonBoardLogbook(
    snapshot([sourceRow(1, { grade: '7A', rating: 4, userGrade: '6A+', userRating: 3 })]),
  );
  assert.equal(personal.difficulty, 17);
  assert.equal(personal.quality, 3);
  for (const userGrade of [null, '', '   '])
    for (const userRating of [null, 0]) {
      const [unset] = normalizeMoonBoardLogbook(snapshot([sourceRow(1, { userGrade, userRating })]));
      assert.equal(unset.difficulty, null);
      assert.equal(unset.quality, null);
    }
  for (const userRating of [1, 2, 3, 4, 5]) {
    assert.equal(normalizeMoonBoardLogbook(snapshot([sourceRow(1, { userRating })]))[0].quality, userRating);
  }
  for (const field of ['userGrade', 'userRating']) {
    const missing = { ...sourceRow() } as Record<string, unknown>;
    delete missing[field];
    assert.throws(
      () => normalizeMoonBoardLogbook(snapshot([missing as ReturnType<typeof sourceRow>])),
      MoonBoardLogbookNeedsAttention,
    );
  }
});

void test('known REST ascent buckets reuse the CSV classifier and retain minimum-count approximations', () => {
  const cases = [
    ['Flashed', 0, 'flash', 1],
    ['Flashed', 1, 'flash', 1],
    ['Session Flash', 0, 'send', 1],
    ['Session Flash', 1, 'send', 1],
    ['2nd try', 0, 'send', 2],
    ['2nd try', 2, 'send', 2],
    ['3rd try', 0, 'send', 3],
    ['3rd try', 3, 'send', 3],
    ['more than 3 tries', 0, 'send', 4],
    ['> 3 tries', 0, 'send', 4],
    ['>3 tries', 7, 'send', 7],
    ['Project', 0, 'attempt', 1],
    ['Fail', 0, 'attempt', 1],
    ['Fail', 99, 'attempt', 99],
    ['Project', 8, 'attempt', 8],
  ] as const;
  for (const [tries, attempts, status, attemptCount] of cases) {
    const [row] = normalizeMoonBoardLogbook(snapshot([sourceRow(1, { tries, attempts, userRating: 0 })]));
    assert.equal(row.status, status);
    assert.equal(row.attemptCount, attemptCount);
  }
  for (const overrides of [
    { tries: '4th try' },
    { tries: '1st try' },
    { tries: 'Project', userRating: 1 },
    { tries: 'Fail', userRating: 5 },
    { tries: '>3 tries', attempts: Number.MAX_SAFE_INTEGER },
    { attempts: Number.MAX_SAFE_INTEGER + 1 },
  ])
    assert.throws(() => normalizeMoonBoardLogbook(snapshot([sourceRow(1, overrides)])), MoonBoardLogbookNeedsAttention);
});

void test('explicit attempt counts that contradict fixed or minimum buckets reject instead of losing history', () => {
  for (const [tries, counts] of [
    ['Flashed', [2, 3, 99]],
    ['Session Flash', [2, 3, 99]],
    ['2nd try', [1, 3, 99]],
    ['3rd try', [1, 2, 99]],
    ['more than 3 tries', [1, 2, 3]],
    ['> 3 tries', [1, 2, 3]],
    ['>3 tries', [1, 2, 3]],
  ] as const)
    for (const attempts of counts) {
      assert.throws(
        () => normalizeMoonBoardLogbook(snapshot([sourceRow(1, { tries, attempts, userRating: 0 })])),
        MoonBoardLogbookNeedsAttention,
      );
    }
});

const url = localMoonBoardTestDatabaseUrl(process.env.MOONBOARD_TEST_DATABASE_URL);
const schema = `moonboard_writer_${randomUUID().replaceAll('-', '')}`;
const sql = url
  ? postgres(url, { max: 4, connection: { search_path: schema, application_name: schema }, onnotice: () => {} })
  : undefined;
const canonical = catalogClimbUuid({ id: 42 });

// Synthetic schema derived from the actual columns; exercise the real writer,
// shared mutation lock, transaction and statistics recomputation without mocks.
async function fixtureTable(table: PgTable) {
  const config = getTableConfig(table);
  const columns = config.columns.map((column) => {
    const type =
      column.name === 'id'
        ? 'bigserial'
        : column.name === 'origin'
          ? 'tick_origin'
          : column.dataType === 'number'
            ? 'double precision'
            : column.dataType === 'boolean'
              ? 'boolean'
              : column.dataType === 'date' || column.getSQLType().startsWith('timestamp')
                ? 'timestamp'
                : column.dataType === 'json'
                  ? 'jsonb'
                  : 'text';
    const defaultValue = ['created_at', 'updated_at'].includes(column.name)
      ? ' DEFAULT now()'
      : column.name === 'origin'
        ? " DEFAULT 'native'"
        : column.name === 'attempt_count'
          ? ' DEFAULT 1'
          : '';
    return `"${column.name}" ${type}${defaultValue}`;
  });
  await sql!.unsafe(`CREATE TABLE "${config.name}" (${columns.join(',')})`);
}

before(async () => {
  if (!sql) return;
  await sql.unsafe(`CREATE SCHEMA "${schema}"`);
  await sql.unsafe(
    "CREATE TYPE tick_origin AS ENUM ('native','aurora_pull','kilter_pull','json_import','moonboard_import')",
  );
  for (const table of [boardseshTicks, boardClimbs, boardClimbStats]) await fixtureTable(table);
  await sql.unsafe(`
    CREATE UNIQUE INDEX ON boardsesh_ticks(uuid);
    CREATE UNIQUE INDEX ON board_climb_stats(board_type,climb_uuid,angle);
    CREATE TABLE users(id text PRIMARY KEY,name text);
    CREATE TABLE user_profiles(user_id text,display_name text);
    CREATE TABLE board_climb_aliases(board_type text,alias_uuid text,canonical_uuid text);
    CREATE TABLE moonboard_logbook_entries(user_id text,account_id text,entry_id text,tick_uuid text,
      PRIMARY KEY(user_id,account_id,entry_id));
    CREATE TABLE completion(done boolean);
  `);
});
beforeEach(async () => {
  if (!sql) return;
  await sql.unsafe(
    'TRUNCATE boardsesh_ticks,board_climbs,board_climb_stats,board_climb_aliases,moonboard_logbook_entries,completion,users,user_profiles',
  );
  await sql`INSERT INTO users VALUES ('user','Synthetic Climber')`;
  await sql`INSERT INTO board_climbs(board_type,uuid,layout_id) VALUES ('moonboard',${canonical},2)`;
  await sql`INSERT INTO board_climb_stats(board_type,climb_uuid,angle,display_difficulty,upstream_ascensionist_count)
    VALUES ('moonboard',${canonical},40,16,100)`;
  await sql`INSERT INTO board_climb_aliases VALUES ('moonboard',${canonical},${canonical})`;
});
after(async () => {
  if (!sql) return;
  await sql.unsafe(`DROP SCHEMA "${schema}" CASCADE`);
  await sql.end();
});
const dbTest = (name: string, fn: () => Promise<void>) => void test(name, { skip: !sql }, fn);

async function native(uuid = 'native', overrides: { status?: string; attempts?: number } = {}) {
  await sql!`INSERT INTO boardsesh_ticks(uuid,user_id,board_type,climb_uuid,angle,status,attempt_count,comment,difficulty,quality,climbed_at)
    VALUES (${uuid},'user','moonboard',${canonical},40,${overrides.status ?? 'flash'},${overrides.attempts ?? 1},'my edits',22,5,'2026-01-02 18:00:00')`;
}

dbTest(
  'inserts and recomputes statistics atomically with completion; replay preserves edits and deletion',
  async () => {
    assert.deepEqual(
      await applyMoonBoardLogbook(sql!, 'user', 'account', snapshot(), {
        beforeCommit: async (tx) => {
          await tx`INSERT INTO completion VALUES (true)`;
        },
      }),
      { count: 1, inserted: 1, claimed: 0 },
    );
    assert.equal((await sql!`SELECT * FROM completion`).length, 1);
    assert.equal(
      (await sql!`SELECT boardsesh_ascensionist_count FROM board_climb_stats`)[0].boardsesh_ascensionist_count,
      0,
    );
    await sql!`UPDATE boardsesh_ticks SET comment='local edit',status='attempt',attempt_count=8`;
    assert.deepEqual(await applyMoonBoardLogbook(sql!, 'user', 'account', snapshot()), {
      count: 1,
      inserted: 0,
      claimed: 0,
    });
    assert.equal((await sql!`SELECT comment FROM boardsesh_ticks`)[0].comment, 'local edit');
    await sql!`DELETE FROM boardsesh_ticks`;
    await applyMoonBoardLogbook(sql!, 'user', 'account', snapshot());
    assert.equal((await sql!`SELECT * FROM boardsesh_ticks`).length, 0);
    assert.equal((await sql!`SELECT * FROM moonboard_logbook_entries`).length, 1);
  },
);

dbTest('claims a compatible existing tick and preserves its user-authored fields', async () => {
  await native();
  assert.deepEqual(await applyMoonBoardLogbook(sql!, 'user', 'account', snapshot()), {
    count: 1,
    inserted: 0,
    claimed: 1,
  });
  const [tick] = await sql!`SELECT * FROM boardsesh_ticks`;
  assert.equal(tick.comment, 'my edits');
  assert.equal(tick.difficulty, 22);
  assert.equal(tick.quality, 5);
  assert.equal(tick.origin, 'moonboard_import');
});

for (const ids of [
  [1, 2],
  [2, 1],
])
  dbTest(`rejects two source rows matching one native tick in order ${ids.join(',')}`, async () => {
    await native();
    await assert.rejects(
      applyMoonBoardLogbook(sql!, 'user', 'account', snapshot(ids.map((id) => sourceRow(id)))),
      MoonBoardLogbookNeedsAttention,
    );
    assert.equal((await sql!`SELECT * FROM moonboard_logbook_entries`).length, 0);
    assert.equal((await sql!`SELECT origin FROM boardsesh_ticks`)[0].origin, 'native');
  });

dbTest('two distinct source entries without a pre-existing candidate produce two ticks', async () => {
  assert.deepEqual(await applyMoonBoardLogbook(sql!, 'user', 'account', snapshot([sourceRow(1), sourceRow(2)])), {
    count: 2,
    inserted: 2,
    claimed: 0,
  });
});

dbTest('ambiguous, incompatible, and missing catalogue matches leave every earlier source row untouched', async () => {
  await native('one');
  await native('two');
  await assert.rejects(applyMoonBoardLogbook(sql!, 'user', 'account', snapshot()), MoonBoardLogbookNeedsAttention);
  await sql!`DELETE FROM boardsesh_ticks WHERE uuid='two'`;
  await sql!`UPDATE boardsesh_ticks SET status='send'`;
  await assert.rejects(applyMoonBoardLogbook(sql!, 'user', 'account', snapshot()), MoonBoardLogbookNeedsAttention);
  await sql!`DELETE FROM boardsesh_ticks`;
  await assert.rejects(
    applyMoonBoardLogbook(sql!, 'user', 'account', snapshot([sourceRow(1), sourceRow(2, { itemId: 999 })])),
    MoonBoardLogbookNeedsAttention,
  );
  assert.equal((await sql!`SELECT * FROM boardsesh_ticks`).length, 0);
  assert.equal((await sql!`SELECT * FROM moonboard_logbook_entries`).length, 0);
});

dbTest(
  'completion callback failure and dry run roll back ticks, receipts, statistics and completion together',
  async () => {
    const beforeCommit = async (tx: postgres.TransactionSql) => {
      await tx`INSERT INTO completion VALUES (true)`;
    };
    await assert.rejects(
      applyMoonBoardLogbook(sql!, 'user', 'account', snapshot(), {
        beforeCommit: async (tx) => {
          await beforeCommit(tx);
          throw new Error('request fence changed');
        },
      }),
      /request fence changed/,
    );
    assert.deepEqual(await applyMoonBoardLogbook(sql!, 'user', 'account', snapshot(), { dryRun: true, beforeCommit }), {
      count: 1,
      inserted: 1,
      claimed: 0,
    });
    for (const table of ['boardsesh_ticks', 'moonboard_logbook_entries', 'completion']) {
      assert.equal((await sql!.unsafe(`SELECT * FROM ${table}`)).length, 0);
    }
    assert.equal((await sql!`SELECT ascensionist_count FROM board_climb_stats`)[0].ascensionist_count, null);
  },
);

dbTest('imports block on the shared user mutation lock before reading existing ticks', async () => {
  const blocker = await sql!.reserve();
  await blocker`BEGIN`;
  await blocker`SELECT pg_advisory_xact_lock(hashtextextended('user',1414087499::bigint))`;
  let complete = false;
  const importing = applyMoonBoardLogbook(sql!, 'user', 'account', snapshot()).then((result) => {
    complete = true;
    return result;
  });
  try {
    let waiting = false;
    for (let attempt = 0; attempt < 40; attempt++) {
      const blocked = await sql!`SELECT 1 FROM pg_stat_activity
        WHERE application_name=${schema} AND wait_event='advisory'`;
      if (blocked.length) {
        waiting = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    assert.equal(waiting, true, 'writer must actually wait on the shared advisory lock');
    assert.equal(complete, false);
    await blocker`INSERT INTO boardsesh_ticks(uuid,user_id,board_type,climb_uuid,angle,status,attempt_count,climbed_at)
      VALUES ('locked-native','user','moonboard',${canonical},40,'flash',1,'2026-01-02 12:00:00')`;
    await blocker`COMMIT`;
    assert.deepEqual(await importing, { count: 1, inserted: 0, claimed: 1 });
  } finally {
    await blocker`ROLLBACK`;
    blocker.release();
  }
});

dbTest('canonical alias chains claim existing alias ticks without losing local edits', async () => {
  await sql!`UPDATE board_climb_aliases SET canonical_uuid='intermediate' WHERE alias_uuid=${canonical}`;
  await sql!`INSERT INTO board_climb_aliases VALUES ('moonboard','intermediate','terminal')`;
  await sql!`UPDATE board_climbs SET uuid='terminal'`;
  await sql!`UPDATE board_climb_stats SET climb_uuid='terminal'`;
  await native();
  assert.deepEqual(await applyMoonBoardLogbook(sql!, 'user', 'account', snapshot()), {
    count: 1,
    inserted: 0,
    claimed: 1,
  });
  assert.equal((await sql!`SELECT climb_uuid,comment FROM boardsesh_ticks`)[0].climb_uuid, 'terminal');
  assert.equal((await sql!`SELECT climb_uuid,comment FROM boardsesh_ticks`)[0].comment, 'my edits');
});

dbTest('wrong-account snapshots and cyclic catalogue aliases cannot write or complete a job', async () => {
  let completed = false;
  const options = {
    beforeCommit: async () => {
      completed = true;
    },
  };
  await assert.rejects(
    applyMoonBoardLogbook(sql!, 'user', 'other-account', snapshot(), options),
    MoonBoardLogbookNeedsAttention,
  );
  await sql!`UPDATE board_climb_aliases SET canonical_uuid='loop'`;
  await sql!`INSERT INTO board_climb_aliases VALUES ('moonboard','loop',${canonical})`;
  await assert.rejects(
    applyMoonBoardLogbook(sql!, 'user', 'account', snapshot(), options),
    MoonBoardLogbookNeedsAttention,
  );
  assert.equal(completed, false);
  assert.equal((await sql!`SELECT * FROM boardsesh_ticks`).length, 0);
});

void test('test database guard rejects remote, production-shaped and overridden targets before connection', () => {
  for (const url of [
    'sensitive-invalid-target',
    'postgres://test:synthetic@db.example.com/import_test',
    'postgres://test:synthetic@127.0.0.1/boardsesh',
    'postgres://test:synthetic@localhost/import_test?host=db.example.com',
  ])
    assert.throws(() => localMoonBoardTestDatabaseUrl(url), /require a local/);
  assert.throws(
    () => localMoonBoardTestDatabaseUrl('sensitive-invalid-target'),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.equal(error.message.includes('sensitive-invalid-target'), false);
      assert.equal('input' in error, false);
      return true;
    },
  );
  assert.equal(localMoonBoardTestDatabaseUrl(undefined), undefined);
  const local = 'postgres://test:synthetic@127.0.0.1:55641/import_test';
  assert.equal(localMoonBoardTestDatabaseUrl(local), local);
});

dbTest('persists personal grade, stars and exact notes; explicit unset values remain NULL', async () => {
  const comment = 'My own notes\nwith a second line and preserved spaces  ';
  await applyMoonBoardLogbook(
    sql!,
    'user',
    'account',
    snapshot([
      sourceRow(1, { grade: '7A', rating: 4, userGrade: '6A+', userRating: 3, comment }),
      sourceRow(2, { userGrade: null, userRating: 0 }),
    ]),
  );
  const rows = await sql!`SELECT t.difficulty,t.quality,t.comment FROM boardsesh_ticks t
    JOIN moonboard_logbook_entries e ON e.tick_uuid=t.uuid ORDER BY e.entry_id`;
  assert.equal(rows[0].difficulty, 17);
  assert.equal(rows[0].quality, 3);
  assert.equal(rows[0].comment, comment);
  assert.equal(rows[1].difficulty, null);
  assert.equal(rows[1].quality, null);
});

dbTest('persists completed and incomplete ascent buckets without inventing a send', async () => {
  await applyMoonBoardLogbook(
    sql!,
    'user',
    'account',
    snapshot([
      sourceRow(1, { tries: 'Session Flash', userRating: 0 }),
      sourceRow(2, { tries: 'more than 3 tries', userRating: 5 }),
      sourceRow(3, { tries: 'Project', userRating: null, attempts: 0 }),
      sourceRow(4, { tries: 'Fail', userRating: 0, attempts: 6 }),
    ]),
  );
  const rows = await sql!`SELECT t.status,t.attempt_count,t.quality FROM boardsesh_ticks t
    JOIN moonboard_logbook_entries e ON e.tick_uuid=t.uuid ORDER BY e.entry_id`;
  assert.deepEqual(
    rows.map(({ status, attempt_count, quality }) => ({ status, attempt_count, quality })),
    [
      { status: 'send', attempt_count: 1, quality: null },
      { status: 'send', attempt_count: 4, quality: 5 },
      { status: 'attempt', attempt_count: 1, quality: null },
      { status: 'attempt', attempt_count: 6, quality: null },
    ],
  );
});

dbTest('unsupported personal fields reject the complete job before any tick, receipt or completion', async () => {
  let completed = false;
  await assert.rejects(
    applyMoonBoardLogbook(
      sql!,
      'user',
      'account',
      snapshot([sourceRow(1), sourceRow(2, { tries: 'Project', userRating: 3 })]),
      {
        beforeCommit: async () => {
          completed = true;
        },
      },
    ),
    MoonBoardLogbookNeedsAttention,
  );
  assert.equal(completed, false);
  assert.equal((await sql!`SELECT * FROM boardsesh_ticks`).length, 0);
  assert.equal((await sql!`SELECT * FROM moonboard_logbook_entries`).length, 0);
});

dbTest('a contradictory explicit count rejects all source rows and completion atomically', async () => {
  let completed = false;
  await assert.rejects(
    applyMoonBoardLogbook(
      sql!,
      'user',
      'account',
      snapshot([sourceRow(1), sourceRow(2, { tries: '2nd try', attempts: 99, userRating: 0 })]),
      {
        beforeCommit: async () => {
          completed = true;
        },
      },
    ),
    MoonBoardLogbookNeedsAttention,
  );
  assert.equal(completed, false);
  assert.equal((await sql!`SELECT * FROM boardsesh_ticks`).length, 0);
  assert.equal((await sql!`SELECT * FROM moonboard_logbook_entries`).length, 0);
});
