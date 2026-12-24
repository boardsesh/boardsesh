import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import postgres from 'postgres';
import { drizzle } from 'drizzle-orm/postgres-js';

const replay = process.env.MIGRATION_REPLAY_DB_URL;
const directory = new URL('../../../../drizzle/', import.meta.url);
function migration(tag: string) {
  const file = readdirSync(directory).find((name) => name.endsWith('_' + tag + '.sql'));
  assert.ok(file, tag);
  return readFileSync(new URL(file, directory), 'utf8');
}

// Match the pre-0378 security-barrier view. In particular the login can
// neither query the base ratings table nor write either field clock.
async function grantCompanion(tx: postgres.TransactionSql) {
  await tx.unsafe(`
    CREATE ROLE moonboard_import_worker NOLOGIN;
    CREATE ROLE guard_fixture_mac NOLOGIN IN ROLE moonboard_import_worker;
    CREATE SCHEMA moonboard_import;
    CREATE VIEW moonboard_import.board_climb_ratings
      WITH (security_barrier=true, security_invoker=false) AS
      SELECT id,board_type,climb_uuid,angle,user_id,rating,difficulty_grade_id,comment,weight,
        kilter_id,aurora_id,created_at,updated_at,kilter_detached_at
      FROM public.board_climb_ratings r WHERE board_type='moonboard' AND kilter_id IS NULL AND aurora_id IS NULL
        AND EXISTS (SELECT 1 FROM public.import_jobs j WHERE j.user_id=r.user_id AND j.running)
      WITH LOCAL CHECK OPTION;
    GRANT USAGE ON SCHEMA moonboard_import TO moonboard_import_worker;
    GRANT SELECT (id,board_type,climb_uuid,angle,user_id,kilter_id,aurora_id,rating,created_at,updated_at),
      INSERT, UPDATE (rating,created_at,updated_at) ON moonboard_import.board_climb_ratings TO moonboard_import_worker;
    GRANT USAGE ON SEQUENCE public.board_climb_ratings_id_seq TO moonboard_import_worker;
    GRANT SELECT ON public.moonboard_logbook_entries TO moonboard_import_worker;
    GRANT SELECT(uuid,user_id,board_type,origin,status,climbed_at,climb_uuid,angle)
      ON public.boardsesh_ticks TO moonboard_import_worker;
    SET LOCAL TIME ZONE 'Australia/Sydney';
    SET LOCAL search_path = moonboard_import,public;
    SET LOCAL ROLE guard_fixture_mac;
  `);
  const [privileges] =
    await tx`SELECT has_table_privilege(current_user,'public.board_climb_ratings','SELECT') AS direct,
    has_column_privilege(current_user,'moonboard_import.board_climb_ratings','rating','UPDATE') AS stars`;
  assert.deepEqual(privileges, { direct: false, stars: true });
}

// c2adcedf07 keepAttemptRatings has already folded each (climb,angle).
// Its conflict WHERE runs before a row's BEFORE UPDATE trigger can fire.
async function importAttempts(tx: postgres.TransactionSql, rows: [string, number, string][]) {
  const incoming = rows.map(([climb, rating, day]) => ({
    board_type: 'moonboard',
    climb_uuid: climb,
    angle: 40,
    user_id: 'member',
    rating,
    // Drizzle's date-mode timestamp column sends the ISO string, not a timestamptz parameter.
    created_at: new Date(day + 'T12:00:00.000Z').toISOString(),
    updated_at: new Date('2025-01-05T00:00Z').toISOString(),
  }));
  return tx`INSERT INTO board_climb_ratings ${tx(incoming)}
    ON CONFLICT(board_type,climb_uuid,angle,user_id) DO UPDATE
    SET rating=excluded.rating,created_at=excluded.created_at,updated_at=excluded.updated_at
    WHERE board_climb_ratings.board_type='moonboard' AND board_climb_ratings.kilter_id IS NULL
      AND board_climb_ratings.aurora_id IS NULL AND board_climb_ratings.created_at < excluded.created_at
    RETURNING climb_uuid`;
}

async function exerciseGuard(tx: postgres.TransactionSql) {
  await tx.unsafe(`
    INSERT INTO users VALUES ('member'),('other');
    INSERT INTO import_jobs VALUES ('member',true),('other',false);
    INSERT INTO board_climb_ratings(board_type,climb_uuid,angle,user_id,rating,rating_origin,rating_updated_at,
      rating_tick_uuid,created_at,difficulty,difficulty_origin,difficulty_updated_at,updated_at)
    SELECT 'moonboard',climb,40,'member',stars,origin,stamp::timestamptz,
      'previous',created::timestamp,19,'native','2025-02-10T05:00Z','2025-02-10' FROM (VALUES
        ('older',5,'native','2025-01-04T00:00Z','2024-11-01'),
        ('tied',4,'native','2025-01-02T00:00Z','2024-11-01'),
        ('cleared',NULL,'native','2025-01-03T00:00Z','2024-11-01'),
        ('newer',1,'native','2025-01-01T08:00Z','2024-11-01'),
        ('grade-only',NULL,NULL,NULL,'2025-02-01'),
        ('recent-row',1,'native','2025-01-01T08:00Z','2025-02-01'),
        ('bad-legacy',1,NULL,NULL,'2099-01-01 12:00:00'),
        ('legacy',4,NULL,NULL,'2025-01-03 12:00:00')
    ) AS seed(climb,stars,origin,stamp,created);
    INSERT INTO boardsesh_ticks (uuid,user_id,board_type,origin,status,climbed_at,climb_uuid,angle)
      SELECT climb,CASE WHEN climb='wrong-user' THEN 'other' ELSE 'member' END,'moonboard','moonboard_import',
        CASE WHEN climb='send' THEN 'send' ELSE 'attempt' END,
        CASE WHEN climb='future' THEN timestamp '2099-01-01' ELSE timestamp '2025-01-02 12:00' END,
        climb,CASE WHEN climb='angle' THEN 45 ELSE 40 END
      FROM unnest(ARRAY['older','tied','cleared','newer','grade-only','recent-row','bad-legacy','legacy',
        'fresh','wrong-user','angle','send','future','old-receipt']) climb;
    INSERT INTO moonboard_logbook_entries SELECT user_id,uuid,
      CASE WHEN uuid='old-receipt' THEN now()-interval '1 hour' ELSE now() END FROM boardsesh_ticks;
    CREATE TEMP TABLE original AS SELECT * FROM board_climb_ratings;
  `);
  await grantCompanion(tx);
  const batch: [string, number, string][] = [
    'older',
    'tied',
    'cleared',
    'newer',
    'grade-only',
    'recent-row',
    'bad-legacy',
    'legacy',
    'fresh',
    'wrong-user',
    'angle',
    'send',
    'missing',
    'old-receipt',
  ].map((id) => [id, 3, '2025-01-02']);
  batch.push(['future', 2, '2099-01-01']);
  const inserted = await importAttempts(tx, batch);
  assert.deepEqual(
    inserted.map((row) => row.climb_uuid).sort((left: string, right: string) => left.localeCompare(right)),
    ['fresh', 'newer'],
  );
  assert.equal((await importAttempts(tx, batch)).length, 0);
  await tx`RESET ROLE`;
  const unchanged = await tx`SELECT r.climb_uuid FROM public.board_climb_ratings r JOIN original o ON r.id=o.id
    WHERE r IS NOT DISTINCT FROM o ORDER BY 1`;
  assert.deepEqual(
    unchanged.map((row) => row.climb_uuid),
    ['cleared', 'legacy', 'older', 'tied'],
  );
  const changed = await tx`SELECT climb_uuid FROM public.board_climb_ratings
    WHERE rating=3 AND rating_updated_at='2025-01-02T00:00Z' AND rating_origin='moonboard_import'
      AND rating_tick_uuid IS NULL AND updated_at>'2025-02-10' ORDER BY 1`;
  assert.deepEqual(
    changed.map((row) => row.climb_uuid),
    ['bad-legacy', 'fresh', 'grade-only', 'newer', 'recent-row'],
  );
  const [outcome] = await tx`SELECT count(*)::int AS total,
    count(*) FILTER (WHERE r.created_at=o.created_at AND r.difficulty=19 AND r.difficulty_origin='native'
       AND r.difficulty_updated_at='2025-02-10T05:00Z')::int AS preserved
    FROM public.board_climb_ratings r LEFT JOIN original o ON o.id=r.id`;
  assert.deepEqual(outcome, { total: 9, preserved: 8 });
}

// Simulate a Sydney morning before the corresponding UTC midnight, regardless
// of the hour the test runs. The database clock remains unchanged.
async function checkEasternReceipt(tx: postgres.TransactionSql, install: string) {
  const functionSql = install
    .split('--> statement-breakpoint')[1]
    .replace('CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION')
    .replace('receipt_time timestamptz := transaction_timestamp()', "receipt_time timestamptz := '2025-01-01T22:00Z'");
  assert.match(functionSql, /2025-01-01T22:00Z/);
  await tx.unsafe(functionSql);
  await tx.unsafe(`
    INSERT INTO boardsesh_ticks VALUES
      ('early','member','moonboard','moonboard_import','attempt','2025-01-02 12:00','early',40),
      ('comp','member','moonboard','comp','attempt','2025-01-02 02:00','comp',40),
      ('boundary','member','moonboard','moonboard_import','attempt','2025-01-02 12:00','boundary',40),
      ('later','member','moonboard','moonboard_import','attempt','2025-01-03 12:00','later',40);
    INSERT INTO moonboard_logbook_entries VALUES
      ('member','early','2025-01-01T22:00Z'),('member','later','2025-01-01T22:00Z'),
      ('member','comp','2025-01-01T22:00Z'),('member','boundary','2025-01-01T22:00Z');
    INSERT INTO public.board_climb_ratings(board_type,climb_uuid,angle,user_id,rating,rating_origin,
      rating_updated_at,created_at) VALUES
      ('moonboard','early',40,'member',1,'moonboard_import','2025-01-01T00:00Z','2025-01-01 12:00'),
      ('moonboard','boundary',40,'member',3,'native','2025-01-01T10:00Z','2025-01-01 09:00');
    SET LOCAL ROLE guard_fixture_mac;
  `);
  const rows = await importAttempts(tx, [
    ['early', 5, '2025-01-02'],
    ['comp', 4, '2025-01-02'],
    ['boundary', 1, '2025-01-02'],
    ['later', 1, '2025-01-03'],
  ]);
  assert.deepEqual(
    rows.map((row) => row.climb_uuid).sort((left: string, right: string) => left.localeCompare(right)),
    ['comp', 'early'],
  );
  await tx`RESET ROLE`;
  // A repair from yesterday can win a supplier tie against a standalone
  // vote, so its clock must be strictly older even before UTC midnight.
  const replayed = await tx`UPDATE public.board_climb_ratings SET rating=1, rating_tick_uuid='previous'
    WHERE climb_uuid='early' AND rating_updated_at <= '2025-01-01T00:00Z' RETURNING rating`;
  assert.equal(replayed.length, 0);
  const [boundary] = await tx`SELECT rating,rating_origin FROM public.board_climb_ratings WHERE climb_uuid='boundary'`;
  assert.deepEqual(boundary, { rating: 3, rating_origin: 'native' });
  const [early] = await tx`SELECT rating, rating_updated_at='2025-01-01T10:00Z' AS capped,
    rating_origin FROM public.board_climb_ratings WHERE climb_uuid='early'`;
  assert.deepEqual(early, { rating: 5, capped: true, rating_origin: 'moonboard_import' });
}

async function checkNativeWriter(tx: postgres.TransactionSql) {
  await tx.unsafe(`CREATE ROLE local_app_writer NOLOGIN;
    GRANT SELECT, UPDATE ON public.board_climb_ratings TO local_app_writer;
    SET LOCAL ROLE local_app_writer;`);
  const changed = await tx`UPDATE public.board_climb_ratings SET rating=NULL,
    rating_origin='native',rating_updated_at='2025-01-01T23:00Z'
    WHERE climb_uuid='early' AND rating_updated_at < '2025-01-01T23:00Z' RETURNING rating`;
  assert.equal(changed.length, 1);
  await tx`SET LOCAL ROLE guard_fixture_mac`;
  assert.equal((await importAttempts(tx, [['early', 4, '2025-01-02']])).length, 0);
  await tx`RESET ROLE`;
  const [now] = await tx`SELECT rating_origin,rating FROM public.board_climb_ratings WHERE climb_uuid='early'`;
  assert.deepEqual(now, { rating_origin: 'native', rating: null });
}

void test('legacy MoonBoard upsert through the restricted import view', { skip: !replay }, async () => {
  assert.ok(replay);
  const url = new URL(replay);
  assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname));
  const admin = postgres(replay, { max: 1, onnotice: () => {} });
  const database = 'mb_guard_' + randomUUID().replaceAll('-', '');
  try {
    await admin.unsafe('CREATE DATABASE ' + database);
    url.pathname = '/' + database;
    // As in the companion, install the Drizzle timestamp serializers on the client.
    const db = drizzle(postgres(url.toString(), { max: 3, onnotice: () => {} })).$client;
    try {
      await db.unsafe(`CREATE TABLE users(id text PRIMARY KEY);
        CREATE TABLE import_jobs(user_id text,running boolean);
        CREATE TABLE boardsesh_ticks(uuid text PRIMARY KEY,user_id text,board_type text,origin text,status text,
          climbed_at timestamp,climb_uuid text,angle int);
        CREATE TABLE moonboard_logbook_entries(user_id text,tick_uuid text,created_at timestamptz);`);
      for (const name of [
        'spicy_photon',
        'spooky_kat_farrell',
        'puzzling_kabuki',
        'climb_opinions',
        'kilter_opinion_sources',
        'kilter_opinion_lookups',
        'opinion_tick_sources',
      ]) {
        await db.unsafe(migration(name));
      }
      // Other installations may not have the dedicated role or view yet.
      const install = migration('moonboard_attempt_rating_guard');
      const blocker = await db.reserve();
      try {
        await blocker.unsafe('BEGIN; LOCK TABLE public.board_climb_ratings IN ROW EXCLUSIVE MODE');
        await Promise.all([
          db.begin(async (tx) => {
            await tx.unsafe("SET LOCAL statement_timeout='10s'");
            for (const statement of install.split('--> statement-breakpoint')) {
              await tx.unsafe(statement);
            }
          }),
          (async () => {
            const deadline = Date.now() + 8000;
            while (Date.now() < deadline) {
              const [retry] = await db`SELECT EXISTS(SELECT FROM pg_stat_activity WHERE
                datname=current_database() AND wait_event='PgSleep' AND query LIKE '%rating_lock%') AS sleeping`;
              if (retry.sleeping) {
                await blocker.unsafe('COMMIT');
                return;
              }
              await delay(50);
            }
            assert.fail('The blocked migration did not release its lock request and back off');
          })(),
        ]);
      } finally {
        await blocker.unsafe('ROLLBACK');
        blocker.release();
      }
      const rollback = new Error('Roll back local test roles');
      await assert.rejects(
        db.begin(async (tx) => {
          await exerciseGuard(tx);
          await checkEasternReceipt(tx, install);
          await checkNativeWriter(tx);
          throw rollback;
        }),
        (error) => {
          if (error !== rollback) {
            throw error;
          }
          return true;
        },
      );
    } finally {
      await db.end();
      await admin.unsafe('DROP DATABASE ' + database);
    }
  } finally {
    await admin.end();
  }
});
