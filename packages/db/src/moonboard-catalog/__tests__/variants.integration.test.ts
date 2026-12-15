import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import postgres from 'postgres';
import { moonBoardVariantAliasSource } from '../../moonboard/variant-alias.js';
import { createStrictTable } from '../../moonboard/__tests__/fixture-tables.js';
import { boardClimbAliases, boardClimbHolds, boardClimbStats, boardClimbs } from '../../schema/boards/unified.js';
import { catalogClimbUuid, legacyCatalogClimbUuid, type MoonBoardCatalogProblem } from '../catalog-helpers.js';
import { runMoonBoardCatalogImport, type CatalogImportLogger } from '../index.js';

/**
 * The method-variant rule against a real Postgres server, through the packaged
 * entry point: the alias upsert's source switch, idempotent reruns, and the
 * withdrawn pass leaving the twin listed.
 *
 *   MIGRATION_REPLAY_DB_URL=postgres://postgres:password@localhost:5432/postgres \
 *     vp exec tsx --test src/moonboard-catalog/__tests__/variants.integration.test.ts
 */
const adminUrl = process.env.MIGRATION_REPLAY_DB_URL;
const silent: CatalogImportLogger = { info: () => {}, warn: () => {}, error: () => {} };

const TWIN_ID = 920000;
const VARIANT_ID = 920001;
const TWIN = catalogClimbUuid({ id: TWIN_ID });
const OWNED = legacyCatalogClimbUuid({ id: VARIANT_ID, angle: 40 });
const ID_ALIAS = catalogClimbUuid({ id: VARIANT_ID });
const OLD_ANGLE = legacyCatalogClimbUuid({ id: VARIANT_ID, angle: 25 });
const VARIANT_SOURCE = moonBoardVariantAliasSource('method_no_kickboard');

function problem(id: number, name: string, climbMethod: string, repeats: number): MoonBoardCatalogProblem {
  return {
    id,
    name,
    setter: 'A Setter',
    climbMethod,
    moves: 's~C7~|s~E5~|r~G7~|r~G9~|f~I3~|e~I12~|r~J11~|e~K12~',
    holdsetup: 22,
    dateInserted: '2025-08-12T15:25:21.973',
    dateDeleted: null,
    Active: true,
    configurations: [{ apiId: 1, grade: '6A+', userGrade: '6A+', userRating: 3, configuration: '40°', repeats }],
  };
}

function writeBoard(problems: MoonBoardCatalogProblem[]): string {
  const catalogDir = fs.mkdtempSync(path.join(os.tmpdir(), 'moonboard-variants-'));
  fs.writeFileSync(
    path.join(catalogDir, 'mini-2025.json'),
    JSON.stringify({ count: problems.length, holdsetup: 22, problems }),
  );
  return catalogDir;
}

async function withScratchDatabase(run: (url: string, sql: postgres.Sql) => Promise<void>): Promise<void> {
  const fixture = new URL(adminUrl!);
  fixture.port ||= '5432';
  const admin = postgres(fixture.toString(), { max: 1, onnotice: () => {} });
  const databaseName = `bs_moonboard_variants_${process.pid}`;
  try {
    await admin.unsafe(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`);
    await admin.unsafe(`CREATE DATABASE ${databaseName}`);
    fixture.pathname = `/${databaseName}`;
    const sql = postgres(fixture.toString(), { max: 1, onnotice: () => {} });
    try {
      await sql.unsafe('CREATE TABLE users(id text PRIMARY KEY)');
      for (const table of [boardClimbs, boardClimbStats, boardClimbHolds, boardClimbAliases]) {
        await createStrictTable(sql, table);
      }
      await run(fixture.toString(), sql);
    } finally {
      await sql.end();
    }
  } finally {
    await admin.unsafe(`DROP DATABASE IF EXISTS ${databaseName} WITH (FORCE)`);
    await admin.end();
  }
}

async function importBoard(url: string, problems: MoonBoardCatalogProblem[], aliasMethodVariants = true) {
  const result = await runMoonBoardCatalogImport({
    catalogDir: writeBoard(problems),
    dryRun: false,
    databaseUrl: url,
    logger: silent,
    aliasMethodVariants,
  });
  assert.equal(result.outcome, 'completed', result.report.error);
  return result.report.totals;
}

/** The variant's own row from an older import: unlisted unless asked, same holds as the twin, self-aliased. */
async function seedOwnedRow(sql: postgres.Sql, listed = false) {
  await sql`INSERT INTO board_climbs (uuid, board_type, layout_id, setter_username, name, frames, is_listed, characteristics)
  SELECT ${OWNED}, board_type, layout_id, setter_username, 'Twin No Kick', frames, ${listed}, ARRAY['method_no_kickboard']
  FROM board_climbs WHERE uuid = ${TWIN}`;
  await sql`INSERT INTO board_climb_holds (board_type, climb_uuid, hold_id, frame_number, hold_state)
  SELECT board_type, ${OWNED}, hold_id, frame_number, hold_state FROM board_climb_holds WHERE climb_uuid = ${TWIN}`;
  await sql`INSERT INTO board_climb_aliases (board_type, alias_uuid, canonical_uuid, source)
  VALUES ('moonboard', ${OWNED}, ${OWNED}, 'older-import')`;
}

const aliasRows = (sql: postgres.Sql) =>
  sql<{ alias_uuid: string; canonical_uuid: string; source: string }[]>`
    SELECT alias_uuid, canonical_uuid, source FROM board_climb_aliases ORDER BY alias_uuid`;

void test(
  'a variant with an old unlisted row resolves to its twin and leaves the twin alone',
  { skip: !adminUrl },
  async () => {
    await withScratchDatabase(async (url, sql) => {
      const twin = problem(TWIN_ID, 'Twin', 'Any marked holds', 40);
      const variant = problem(VARIANT_ID, 'Twin No Kick', 'No kickboard', 9000);
      await importBoard(url, [twin]);
      await seedOwnedRow(sql);
      const twinSource = (await aliasRows(sql)).find((row) => row.alias_uuid === TWIN)?.source;

      for (const run of [1, 2]) {
        const totals = await importBoard(url, [variant, twin]);
        assert.equal(totals.aliasedVariants, 1, `run ${run}`);
        assert.equal(totals.skippedHijacked, 0, `run ${run}`);
        const aliases = await aliasRows(sql);
        for (const uuid of [ID_ALIAS, OWNED]) {
          assert.deepEqual(
            aliases.find((row) => row.alias_uuid === uuid),
            { alias_uuid: uuid, canonical_uuid: TWIN, source: VARIANT_SOURCE },
            `run ${run}`,
          );
        }
        assert.equal(aliases.find((row) => row.alias_uuid === TWIN)?.source, twinSource, 'the twin keeps its source');
        const climbs = await sql`SELECT uuid, name, is_listed, characteristics FROM board_climbs ORDER BY name`;
        assert.deepEqual(
          climbs.map((row) => [row.uuid, row.name, row.is_listed, row.characteristics]),
          [
            [TWIN, 'Twin', true, null],
            [OWNED, 'Twin No Kick', false, ['method_no_kickboard']],
          ],
        );
        const [stats] =
          await sql`SELECT upstream_ascensionist_count::int AS upstream_ascensionist_count FROM board_climb_stats WHERE climb_uuid = ${TWIN}`;
        assert.equal(stats.upstream_ascensionist_count, 40, "the busier variant's stats never reach the twin");
      }

      // A capture that only carries the variant, now withdrawn, keeps the twin in search.
      const totals = await importBoard(url, [{ ...variant, dateDeleted: '2026-12-01T00:00:00' }]);
      assert.equal(totals.withdrawn, 1);
      const [{ is_listed: twinListed }] = await sql`SELECT is_listed FROM board_climbs WHERE uuid = ${TWIN}`;
      assert.equal(twinListed, true);

      // Relabelled to the twin's method, it no longer qualifies; it must not merge over the twin.
      const relabelled = await importBoard(url, [{ ...variant, climbMethod: 'Any marked holds' }]);
      assert.equal(relabelled.skippedHijacked, 1);
      assert.equal(relabelled.matched, 0);
      const [{ name: twinName }] = await sql`SELECT name FROM board_climbs WHERE uuid = ${TWIN}`;
      assert.equal(twinName, 'Twin');
    });
  },
);

void test(
  'without the opt-in a variant is kept but not aliased, and own aliases into its row go straight to the twin',
  { skip: !adminUrl },
  async () => {
    await withScratchDatabase(async (url, sql) => {
      const twin = problem(TWIN_ID, 'Twin', 'Any marked holds', 40);
      const variant = problem(VARIANT_ID, 'Twin No Kick', 'No kickboard', 9000);
      await importBoard(url, [twin]);
      await seedOwnedRow(sql);
      // Older imports also pointed the variant's id and an old angle at its own row.
      await sql`INSERT INTO board_climb_aliases (board_type, alias_uuid, canonical_uuid, source)
      VALUES ('moonboard', ${ID_ALIAS}, ${OWNED}, 'older-import'), ('moonboard', ${OLD_ANGLE}, ${OWNED}, 'older-import')`;
      const before = await aliasRows(sql);

      const unopted = await importBoard(url, [variant, twin], false);
      assert.equal(unopted.aliasedVariants, 1, 'recognised as a variant');
      assert.equal(unopted.skippedHijacked, 0);
      assert.deepEqual(await aliasRows(sql), before, 'nothing is aliased without the opt-in');

      const first = await importBoard(url, [variant, twin]);
      assert.equal(first.aliasedVariants, 1);
      const aliases = await aliasRows(sql);
      for (const uuid of [ID_ALIAS, OWNED, OLD_ANGLE]) {
        assert.deepEqual(
          aliases.find((row) => row.alias_uuid === uuid),
          { alias_uuid: uuid, canonical_uuid: TWIN, source: VARIANT_SOURCE },
          `${uuid} points straight at the twin after the first run`,
        );
      }

      // A later run that does not opt in (a daily comparison) leaves the twin and the variant aliases alone.
      const later = await importBoard(url, [variant, twin], false);
      assert.equal(later.aliasedVariants, 1);
      assert.equal(later.skippedHijacked, 0);
      assert.equal(later.matched, 1);
      assert.deepEqual(await aliasRows(sql), aliases);
      const [twinRow] = await sql`SELECT c.name, s.upstream_ascensionist_count::int AS repeats
        FROM board_climbs c JOIN board_climb_stats s ON s.climb_uuid = c.uuid WHERE c.uuid = ${TWIN}`;
      assert.deepEqual({ ...twinRow }, { name: 'Twin', repeats: 40 });
    });
  },
);

const OTHER_ID = 920002;
const OTHER = catalogClimbUuid({ id: OTHER_ID });

/** Another listed climb copied from the twin: on `layoutId`, its holds shifted by `holdShift`. */
async function seedListedCopy(sql: postgres.Sql, layoutId: number, holdShift: number) {
  await sql`INSERT INTO board_climbs (uuid, board_type, layout_id, setter_username, name, frames, is_listed)
  SELECT ${OTHER}, board_type, ${layoutId}, setter_username, 'Other', frames, true FROM board_climbs WHERE uuid = ${TWIN}`;
  await sql`INSERT INTO board_climb_holds (board_type, climb_uuid, hold_id, frame_number, hold_state)
  SELECT board_type, ${OTHER}, hold_id + ${holdShift}, frame_number, hold_state FROM board_climb_holds WHERE climb_uuid = ${TWIN}`;
  await sql`INSERT INTO board_climb_aliases (board_type, alias_uuid, canonical_uuid, source)
  VALUES ('moonboard', ${OTHER}, ${OTHER}, 'older-import')`;
}

const redirectTargets: [string, number, number][] = [
  ['other holds', 7, 1],
  ['the same holds on another layout', 6, 0],
];

for (const [difference, layoutId, holdShift] of redirectTargets) {
  void test(
    `a variant is not redirected to a climb its holds reach only through a redirect (${difference})`,
    { skip: !adminUrl },
    async () => {
      await withScratchDatabase(async (url, sql) => {
        await importBoard(url, [problem(TWIN_ID, 'Twin', 'Any marked holds', 40)]);
        await seedOwnedRow(sql);
        await seedListedCopy(sql, layoutId, holdShift);
        // The listed row with the variant's holds now redirects to a climb that does not have them.
        await sql`UPDATE board_climb_aliases SET canonical_uuid = ${OTHER} WHERE alias_uuid = ${TWIN}`;
        const before = await aliasRows(sql);

        const totals = await importBoard(url, [problem(VARIANT_ID, 'Twin No Kick', 'No kickboard', 9000)]);
        assert.equal(totals.aliasedVariants, 0);
        assert.equal(totals.skippedHijacked, 1);
        assert.deepEqual(await aliasRows(sql), before, 'no alias moves');
      });
    },
  );
}

void test(
  'a variant whose id alias already resolves to a third climb is skipped whole',
  { skip: !adminUrl },
  async () => {
    await withScratchDatabase(async (url, sql) => {
      const twin = problem(TWIN_ID, 'Twin', 'Any marked holds', 40);
      await importBoard(url, [twin]);
      await seedOwnedRow(sql);
      await seedListedCopy(sql, 7, 1);
      await sql`INSERT INTO board_climb_aliases (board_type, alias_uuid, canonical_uuid, source)
    VALUES ('moonboard', ${ID_ALIAS}, ${OTHER}, 'older-import')`;
      const before = await aliasRows(sql);

      const totals = await importBoard(url, [problem(VARIANT_ID, 'Twin No Kick', 'No kickboard', 9000), twin]);
      assert.equal(totals.aliasedVariants, 0);
      assert.equal(totals.skippedHijacked, 1);
      assert.deepEqual(await aliasRows(sql), before, 'the id alias still resolves to the third climb');
    });
  },
);

const twinState = async (sql: postgres.Sql) => {
  const [row] = await sql`SELECT c.name, c.characteristics, s.upstream_ascensionist_count::int AS repeats
    FROM board_climbs c JOIN board_climb_stats s ON s.climb_uuid = c.uuid WHERE c.uuid = ${TWIN}`;
  return { ...row };
};

void test(
  "a twin carrying the variant's method after an ordinary merge is settled by its own problem in the file",
  { skip: !adminUrl },
  async () => {
    await withScratchDatabase(async (url, sql) => {
      const twin = problem(TWIN_ID, 'Twin', 'Any marked holds', 30);
      const variant = problem(VARIANT_ID, 'Twin No Kick', 'No kickboard', 9000);
      await importBoard(url, [twin]);
      await seedOwnedRow(sql);
      // An older ordinary merge: the variant's ids redirect to the twin with an ordinary source.
      await sql`UPDATE board_climb_aliases SET canonical_uuid = ${TWIN} WHERE alias_uuid = ${OWNED}`;
      await sql`INSERT INTO board_climb_aliases (board_type, alias_uuid, canonical_uuid, source)
      VALUES ('moonboard', ${ID_ALIAS}, ${TWIN}, 'older-import')`;
      // The stale method that merge left on the twin.
      const staleTwin = () =>
        sql`UPDATE board_climbs SET characteristics = ARRAY['method_no_kickboard'] WHERE uuid = ${TWIN}`;
      await staleTwin();
      const before = await aliasRows(sql);

      // Without the twin's own problem the stale method cannot be told from the twin's own.
      const held = await importBoard(url, [variant]);
      assert.deepEqual([held.aliasedVariants, held.skippedHijacked], [0, 1]);
      assert.deepEqual(await twinState(sql), { name: 'Twin', characteristics: ['method_no_kickboard'], repeats: 30 });
      assert.deepEqual(await aliasRows(sql), before);

      for (const aliasMethodVariants of [false, true]) {
        const label = `opt-in ${aliasMethodVariants}`;
        await staleTwin();
        const totals = await importBoard(url, [twin, variant], aliasMethodVariants);
        assert.deepEqual([totals.aliasedVariants, totals.skippedHijacked], [1, 0], label);
        assert.deepEqual(await twinState(sql), { name: 'Twin', characteristics: null, repeats: 30 }, label);
        const sources = (await aliasRows(sql)).filter((row) => [OWNED, ID_ALIAS].includes(row.alias_uuid));
        assert.deepEqual(
          sources.map((row) => [row.canonical_uuid, row.source]),
          aliasMethodVariants
            ? [
                [TWIN, VARIANT_SOURCE],
                [TWIN, VARIANT_SOURCE],
              ]
            : [
                [TWIN, 'older-import'],
                [TWIN, 'older-import'],
              ],
          label,
        );
      }
    });
  },
);

void test(
  'an ordinarily merged variant whose old row has no method never reaches the twin',
  { skip: !adminUrl },
  async () => {
    await withScratchDatabase(async (url, sql) => {
      const twin = problem(TWIN_ID, 'Twin', 'Any marked holds', 30);
      const variant = problem(VARIANT_ID, 'Twin No Kick', 'No kickboard', 9000);
      await importBoard(url, [twin]);
      await seedOwnedRow(sql);
      // A legacy row from before method characteristics, merged into the twin by an ordinary run.
      await sql`UPDATE board_climbs SET characteristics = NULL WHERE uuid = ${OWNED}`;
      await sql`UPDATE board_climb_aliases SET canonical_uuid = ${TWIN} WHERE alias_uuid = ${OWNED}`;
      await sql`INSERT INTO board_climb_aliases (board_type, alias_uuid, canonical_uuid, source)
      VALUES ('moonboard', ${ID_ALIAS}, ${TWIN}, 'older-import')`;
      const before = await aliasRows(sql);

      for (const staleMethod of [false, true]) {
        for (const aliasMethodVariants of [false, true]) {
          const label = `stale method ${staleMethod}, opt-in ${aliasMethodVariants}`;
          const stale = staleMethod ? ['method_no_kickboard'] : null;
          await sql`UPDATE board_climbs SET characteristics = ${stale} WHERE uuid = ${TWIN}`;
          const totals = await importBoard(url, [twin, variant], aliasMethodVariants);
          assert.deepEqual([totals.aliasedVariants, totals.skippedHijacked], [0, 1], label);
          assert.deepEqual(await twinState(sql), { name: 'Twin', characteristics: null, repeats: 30 }, label);
          assert.deepEqual(await aliasRows(sql), before, label);
        }
      }
    });
  },
);

void test(
  'a variant with only ordinary aliases at the twin is held without the twin in the file, then aliased',
  { skip: !adminUrl },
  async () => {
    await withScratchDatabase(async (url, sql) => {
      const twin = problem(TWIN_ID, 'Twin', 'Any marked holds', 30);
      const variant = problem(VARIANT_ID, 'Twin No Kick', 'No kickboard', 9000);
      await importBoard(url, [twin]);
      await sql`INSERT INTO board_climb_aliases (board_type, alias_uuid, canonical_uuid, source)
      VALUES ('moonboard', ${ID_ALIAS}, ${TWIN}, 'older-import')`;
      await sql`UPDATE board_climbs SET characteristics = ARRAY['method_no_kickboard'] WHERE uuid = ${TWIN}`;

      // Held while the file does not hold the twin's own problem; settled once it does.
      const held = await importBoard(url, [variant]);
      assert.deepEqual([held.aliasedVariants, held.skippedHijacked], [0, 1]);
      assert.deepEqual(await twinState(sql), { name: 'Twin', characteristics: ['method_no_kickboard'], repeats: 30 });
      assert.equal((await aliasRows(sql)).find((row) => row.alias_uuid === ID_ALIAS)?.source, 'older-import');

      for (const run of [1, 2]) {
        const totals = await importBoard(url, [twin, variant]);
        assert.deepEqual([totals.aliasedVariants, totals.skippedHijacked], [1, 0], `run ${run}`);
        assert.deepEqual(await twinState(sql), { name: 'Twin', characteristics: null, repeats: 30 }, `run ${run}`);
        const idAlias = (await aliasRows(sql)).find((row) => row.alias_uuid === ID_ALIAS);
        assert.deepEqual(idAlias, { alias_uuid: ID_ALIAS, canonical_uuid: TWIN, source: VARIANT_SOURCE });
      }
    });
  },
);

void test(
  'an ordinarily merged variant whose old row is listed never reaches the twin',
  { skip: !adminUrl },
  async () => {
    await withScratchDatabase(async (url, sql) => {
      const twin = problem(TWIN_ID, 'Twin', 'Any marked holds', 30);
      const variant = problem(VARIANT_ID, 'Twin No Kick', 'No kickboard', 9000);
      await importBoard(url, [twin]);
      await seedOwnedRow(sql, true);
      await sql`UPDATE board_climb_aliases SET canonical_uuid = ${TWIN} WHERE alias_uuid = ${OWNED}`;
      await sql`INSERT INTO board_climb_aliases (board_type, alias_uuid, canonical_uuid, source)
      VALUES ('moonboard', ${ID_ALIAS}, ${TWIN}, 'older-import')`;
      const before = await aliasRows(sql);

      for (const staleMethod of [false, true]) {
        for (const aliasMethodVariants of [false, true]) {
          const label = `stale method ${staleMethod}, opt-in ${aliasMethodVariants}`;
          const stale = staleMethod ? ['method_no_kickboard'] : null;
          await sql`UPDATE board_climbs SET characteristics = ${stale} WHERE uuid = ${TWIN}`;
          const totals = await importBoard(url, [twin, variant], aliasMethodVariants);
          assert.deepEqual([totals.aliasedVariants, totals.skippedHijacked], [0, 1], label);
          assert.deepEqual(await twinState(sql), { name: 'Twin', characteristics: null, repeats: 30 }, label);
          assert.deepEqual(await aliasRows(sql), before, label);
        }
      }
    });
  },
);

void test(
  'a brand-new variant never writes its repeats or method onto the twin, which the upsert could not undo',
  { skip: !adminUrl },
  async () => {
    await withScratchDatabase(async (url, sql) => {
      const twin = problem(TWIN_ID, 'Twin', 'Any marked holds', 30);
      const variant = problem(VARIANT_ID, 'Twin No Kick', 'No kickboard', 9000);
      await importBoard(url, [twin]);

      const daily = await importBoard(url, [twin, variant], false);
      assert.deepEqual([daily.aliasedVariants, daily.matched, daily.skippedHijacked], [1, 1, 0]);
      assert.equal(
        (await aliasRows(sql)).find((row) => row.alias_uuid === ID_ALIAS),
        undefined,
      );

      for (const run of [1, 2]) {
        const totals = await importBoard(url, [variant, twin]);
        assert.deepEqual([totals.aliasedVariants, totals.matched, totals.skippedHijacked], [1, 1, 0], `run ${run}`);
        assert.deepEqual(await twinState(sql), { name: 'Twin', characteristics: null, repeats: 30 }, `run ${run}`);
        const idAlias = (await aliasRows(sql)).find((row) => row.alias_uuid === ID_ALIAS);
        assert.deepEqual(idAlias, { alias_uuid: ID_ALIAS, canonical_uuid: TWIN, source: VARIANT_SOURCE });
      }
    });
  },
);
