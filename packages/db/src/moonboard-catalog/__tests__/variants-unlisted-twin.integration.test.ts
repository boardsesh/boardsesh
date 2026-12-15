import assert from 'node:assert/strict';
import { test } from 'node:test';
import type postgres from 'postgres';
import { catalogClimbUuid } from '../catalog-helpers.js';
import {
  ID_ALIAS,
  OWNED,
  TWIN,
  TWIN_ID,
  VARIANT_ID,
  VARIANT_SOURCE,
  adminUrl,
  aliasRows,
  importBoard,
  problem,
  seedOwnedRow,
  withScratchDatabase,
} from './variant-database.js';

/**
 * A variant whose twin is no longer listed, against a real Postgres server.
 * The match index only holds listed climbs, so the variant's holds match
 * nothing. An earlier run aliased it to the twin, and that alias must stay:
 * a climb of its own would move its ids, and the ticks behind them, off the twin.
 *
 *   MIGRATION_REPLAY_DB_URL=postgres://postgres:password@localhost:5432/postgres \
 *     vp exec tsx --test src/moonboard-catalog/__tests__/variants-unlisted-twin.integration.test.ts
 */

const twin = problem(TWIN_ID, 'Twin', 'Any marked holds', 40);
const withdrawnTwin = { ...twin, dateDeleted: '2026-12-01T00:00:00' };
const variant = problem(VARIANT_ID, 'Twin No Kick', 'No kickboard', 9000);
const DUPLICATE_ID = 920002;
const DUPLICATE = catalogClimbUuid({ id: DUPLICATE_ID });
const duplicate = problem(DUPLICATE_ID, 'Twin Again', 'Any marked holds', 5);

const climbRows = async (sql: postgres.Sql) =>
  (await sql`SELECT uuid, is_listed FROM board_climbs`)
    .map((row): [string, boolean] => [row.uuid, row.is_listed])
    .sort(([left], [right]) => left.localeCompare(right));

/** Imports the twin, then withdraws it alongside its variant with alias writes on, so the twin ends up unlisted. */
async function unlistTwinUnderVariant(url: string, sql: postgres.Sql, withOwnedRow: boolean) {
  await importBoard(url, [twin]);
  if (withOwnedRow) {
    await seedOwnedRow(sql);
  }
  const totals = await importBoard(url, [withdrawnTwin, variant]);
  assert.deepEqual([totals.aliasedVariants, totals.withdrawnWithClimbs], [1, 1]);
  assert.deepEqual(
    (await climbRows(sql)).find(([uuid]) => uuid === TWIN),
    [TWIN, false],
  );
  const aliases = await aliasRows(sql);
  assert.deepEqual(
    aliases.find((row) => row.alias_uuid === ID_ALIAS),
    { alias_uuid: ID_ALIAS, canonical_uuid: TWIN, source: VARIANT_SOURCE },
  );
  return { climbs: await climbRows(sql), aliases };
}

for (const withOwnedRow of [false, true]) {
  const history = withOwnedRow ? 'with an old unlisted row' : 'with no row of its own';
  void test(
    `replaying a twin's withdrawal keeps its variant (${history}) aliased to it, with and without alias writes`,
    { skip: !adminUrl },
    async () => {
      await withScratchDatabase('unlisted_twin', async (url, sql) => {
        const before = await unlistTwinUnderVariant(url, sql, withOwnedRow);

        for (const aliasMethodVariants of [true, false]) {
          const label = `alias writes ${aliasMethodVariants}`;
          const totals = await importBoard(url, [withdrawnTwin, variant], aliasMethodVariants);
          assert.deepEqual(
            [totals.inserted, totals.matched, totals.aliasedVariants, totals.skippedHijacked + totals.skippedDrifted],
            [0, 0, 0, 1],
            label,
          );
          assert.deepEqual(await climbRows(sql), before.climbs, `${label}: no new climb`);
          assert.deepEqual(await aliasRows(sql), before.aliases, `${label}: no alias moves`);
        }

        // A file without the twin's problem at all, as after the twin was unlisted by hand.
        const alone = await importBoard(url, [variant]);
        assert.deepEqual([alone.inserted, alone.skippedHijacked + alone.skippedDrifted], [0, 1]);
        assert.deepEqual(await climbRows(sql), before.climbs);
        assert.deepEqual(await aliasRows(sql), before.aliases);
      });
    },
  );
}

void test(
  'a variant of an unlisted twin never folds onto a new problem with the same holds',
  { skip: !adminUrl },
  async () => {
    await withScratchDatabase('unlisted_twin_fold', async (url, sql) => {
      const before = await unlistTwinUnderVariant(url, sql, false);

      const totals = await importBoard(url, [withdrawnTwin, duplicate, variant]);
      assert.deepEqual([totals.inserted, totals.foldedInBatch, totals.skippedHijacked], [1, 0, 1]);
      const expected = [...before.climbs, [DUPLICATE, true] as [string, boolean]];
      assert.deepEqual(
        await climbRows(sql),
        expected.sort(([left], [right]) => left.localeCompare(right)),
      );
      const variantAlias = (await aliasRows(sql)).find((row) => row.alias_uuid === ID_ALIAS);
      assert.deepEqual(variantAlias, { alias_uuid: ID_ALIAS, canonical_uuid: TWIN, source: VARIANT_SOURCE });

      // The new climb is now the only listed one with those holds. The variant is not moved onto it either.
      for (const aliasMethodVariants of [true, false]) {
        const next = await importBoard(url, [withdrawnTwin, duplicate, variant], aliasMethodVariants);
        assert.deepEqual([next.inserted, next.matched, next.aliasedVariants, next.skippedHijacked], [0, 1, 0, 1]);
        const alias = (await aliasRows(sql)).find((row) => row.alias_uuid === ID_ALIAS);
        assert.deepEqual(alias, variantAlias, `alias writes ${aliasMethodVariants}`);
      }
    });
  },
);

void test(
  'a variant an ordinary merge redirected to its twin keeps it after a withdrawal run without alias writes',
  { skip: !adminUrl },
  async () => {
    await withScratchDatabase('unlisted_twin_merged', async (url, sql) => {
      await importBoard(url, [twin]);
      // An earlier ordinary merge: the variant's id alias and its 40° legacy alias point at the twin.
      await sql`INSERT INTO board_climb_aliases (board_type, alias_uuid, canonical_uuid, source)
      VALUES ('moonboard', ${ID_ALIAS}, ${TWIN}, 'moonboard-catalog-import'),
             ('moonboard', ${OWNED}, ${TWIN}, 'moonboard-catalog-import')`;
      const withdrawal = await importBoard(url, [withdrawnTwin, variant], false);
      assert.deepEqual([withdrawal.aliasedVariants, withdrawal.withdrawnWithClimbs], [1, 1]);
      const before = { climbs: await climbRows(sql), aliases: await aliasRows(sql) };
      assert.deepEqual(before.climbs, [[TWIN, false]]);
      assert.ok(before.aliases.every((row) => row.canonical_uuid === TWIN));

      for (const aliasMethodVariants of [true, false]) {
        const label = `alias writes ${aliasMethodVariants}`;
        for (const file of [[withdrawnTwin, variant], [variant]]) {
          const totals = await importBoard(url, file, aliasMethodVariants);
          assert.deepEqual(
            [totals.inserted, totals.matched, totals.aliasedVariants, totals.skippedHijacked],
            [0, 0, 0, 1],
            label,
          );
          assert.deepEqual(await climbRows(sql), before.climbs, `${label}: no new climb`);
          assert.deepEqual(await aliasRows(sql), before.aliases, `${label}: no alias moves`);
        }
      }
    });
  },
);
