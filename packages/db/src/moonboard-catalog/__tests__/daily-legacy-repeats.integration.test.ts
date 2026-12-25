import assert from 'node:assert/strict';
import { test } from 'node:test';
import type postgres from 'postgres';
import { moonBoardVariantAliasSource } from '../../moonboard/variant-alias.js';
import { catalogClimbUuid, legacyCatalogClimbUuid, mapCatalogProblemStructural } from '../catalog-helpers.js';
import { moonBoard2024ClimbUuid } from '../moonboard-2024-helpers.js';
import { angle, example, exercise, none, second, skip } from './daily-fixture.js';

const config = { ...angle, isBenchmark: false, repeats: 10 };
const prior = {
  ...example,
  Active: true,
  name: 'Library Dry Run!',
  setbyId: 'source-setter',
  climbMethod: 'No kickboard',
  configurations: [config],
};
const edit = { ...config, repeats: 13 };
const next = { ...prior, configurations: [edit] };
const source = catalogClimbUuid(prior);
const legacyAngle = (angle: number) => legacyCatalogClimbUuid({ id: prior.id, angle });
const stored = { name: 'Library Dry Run', setby: 'Legacy Setter', layoutId: 3, angle: 40 };
const uuid = moonBoard2024ClimbUuid({ ...stored, frames: mapCatalogProblemStructural(prior, 3).frames });

async function legacy(check: Parameters<typeof exercise>[3]) {
  await exercise([prior], [prior], [next], async (args) => {
    const { db } = args;
    // Keep the original method, holds, stats and both direct catalog aliases.
    await db`INSERT INTO board_climbs (uuid, board_type, layout_id, name, setter_username, frames,
      is_listed, characteristics, description, hold_fingerprint)
      SELECT ${uuid}, board_type, layout_id, ${stored.name}, ${stored.setby}, frames,
        is_listed, characteristics, description, hold_fingerprint FROM board_climbs WHERE uuid = ${source}`;
    await db`UPDATE board_climb_holds SET climb_uuid = ${uuid}`;
    await db`UPDATE board_climb_stats SET climb_uuid = ${uuid}`;
    await db`UPDATE board_climb_aliases SET canonical_uuid = ${uuid}`;
    await db`INSERT INTO board_climb_aliases (board_type, alias_uuid, canonical_uuid, source)
      VALUES ('moonboard', ${uuid}, ${uuid}, 'moonboard-2024-import')`;
    await db`DELETE FROM board_climbs WHERE uuid = ${source}`;
    await check(args);
  });
}

async function identity(db: postgres.Sql) {
  return {
    climbs: await db`SELECT xmin, * FROM board_climbs ORDER BY uuid`,
    aliases: await db`SELECT xmin, * FROM board_climb_aliases ORDER BY alias_uuid`,
    holds: await db`SELECT xmin, * FROM board_climb_holds ORDER BY climb_uuid, hold_id`,
  };
}

void test('legacy repeat refresh changes only stats and verifies the same target on replay', { skip }, async () => {
  await legacy(async ({ db, run }) => {
    await db`UPDATE board_climb_stats SET boardsesh_ascensionist_count = 7, ascensionist_count = 17,
      boardsesh_quality_sum = 2, boardsesh_quality_count = 1, quality_average = 42.0 / 11`;
    const before = await identity(db);
    const stats = () => db`SELECT xmin, * FROM board_climb_stats`;
    let previous = await stats();
    for (const count of [1, 0]) {
      const dry = await run();
      assert.equal(dry.outcome, 'completed', dry.report.error);
      assert.deepEqual(dry.daily!.written, { ...none, stats: count });
      assert.deepEqual(dry.daily!.changedProblemIds, [prior.id]);
      assert.deepEqual(dry.daily!.affectedClimbUuids, [uuid]);
      assert.deepEqual(dry.daily!.targets, [
        { problemId: prior.id, climbUuid: uuid, angle: 40, displayDifficulty: 23 },
      ]);
      assert.deepEqual(await stats(), previous);
      const live = await run(dry.daily!.digest);
      assert.equal(live.outcome, 'completed', live.report.error);
      assert.deepEqual(live.daily, dry.daily);
      assert.deepEqual(live.insertedClimbUuids, []);
      assert.deepEqual(await identity(db), before);
      const after = await stats();
      assert.equal(after.length, 1);
      if (!count) {
        assert.deepEqual(after, previous);
      }
      previous = after;
    }
    const [row] = previous;
    assert.equal(Number(row.upstream_ascensionist_count), 13);
    assert.equal(Number(row.boardsesh_ascensionist_count), 7);
    assert.equal(Number(row.ascensionist_count), 20);
    assert.equal(Number(row.boardsesh_quality_count), 1);
    assert.equal(row.boardsesh_quality_sum, 2);
    assert.equal(row.upstream_quality_average, 4);
    assert.equal(row.quality_average, 2.6);
  });
});

void test('legacy repeat refresh needs a single unchanged source identity in both captures', { skip }, async () => {
  await legacy(async ({ files, run }) => {
    const duplicate = { ...prior, id: 910002 };
    const reject = async (before: (typeof example)[], after: (typeof example)[]) => {
      files.save(files.baselineDir, before);
      files.save(files.catalogDir, after);
      assert.equal((await run()).outcome, 'failed');
    };
    await reject([second], [next]);
    await reject([prior, duplicate], [next]);
    await reject([prior], [next, duplicate]);
    await reject([prior], [{ ...next, setbyId: 'other' }]);
    await reject([prior], [{ ...next, setter: 'Other Setter' }]);
    for (const bad of [{ setter: ' ' }, { setbyId: '  ' }]) {
      await reject([{ ...prior, ...bad }], [{ ...next, ...bad }]);
    }
    for (const apiId of [0, -1, Number.NaN]) {
      await reject(
        [{ ...prior, configurations: [{ ...config, apiId }] }],
        [{ ...next, configurations: [{ ...edit, apiId }] }],
      );
    }
    for (const change of [{ grade: '7B' }, { userRating: 3 }, { isBenchmark: true }, { apiId: 2 }, { repeats: 9 }]) {
      await reject([prior], [{ ...next, configurations: [{ ...edit, ...change }] }]);
    }
  });
});

void test('legacy repeat refresh rejects additional, indirect and misattributed aliases', { skip }, async () => {
  await legacy(async ({ db, run }) => {
    const variant = moonBoardVariantAliasSource('method_no_kickboard');
    for (const [key, wrong, original] of [
      [uuid, 'moonboard-catalog-import', 'moonboard-2024-import'],
      [source, variant, 'moonboard-catalog-import'],
      [legacyAngle(40), 'other', 'moonboard-catalog-import'],
    ]) {
      await db`UPDATE board_climb_aliases SET source = ${wrong} WHERE alias_uuid = ${key}`;
      assert.equal((await run()).outcome, 'failed');
      await db`UPDATE board_climb_aliases SET source = ${original} WHERE alias_uuid = ${key}`;
    }
    for (const alias of [catalogClimbUuid(second), legacyAngle(25)]) {
      await db`INSERT INTO board_climb_aliases (board_type, alias_uuid, canonical_uuid, source)
        VALUES ('moonboard', ${alias}, ${uuid}, 'moonboard-catalog-import')`;
      assert.equal((await run()).outcome, 'failed');
      await db`DELETE FROM board_climb_aliases WHERE alias_uuid = ${alias}`;
    }
    await db`INSERT INTO board_climbs (uuid, board_type, layout_id, is_listed) VALUES (${source}, 'moonboard', 3, false)`;
    await db`UPDATE board_climb_aliases SET canonical_uuid = ${source} WHERE alias_uuid = ${legacyAngle(40)}`;
    assert.equal((await run()).outcome, 'failed');
  });
});

void test('a second listed owner of the same holds blocks a legacy repeat refresh', { skip }, async () => {
  await legacy(async ({ db, run }) => {
    await db`INSERT INTO board_climbs (uuid, board_type, layout_id, name, is_listed)
      VALUES ('another', 'moonboard', 3, 'Another climb', true)`;
    await db`INSERT INTO board_climb_holds (board_type, climb_uuid, hold_id, frame_number, hold_state)
      SELECT board_type, 'another', hold_id, frame_number, hold_state FROM board_climb_holds WHERE climb_uuid = ${uuid}`;
    assert.equal((await run()).outcome, 'failed');
  });
});

void test('legacy repeats cannot repair missing or mismatched manufacturer stats', { skip }, async () => {
  await legacy(async ({ db, run }) => {
    const [original] = await db`SELECT upstream_ascensionist_count, display_difficulty, benchmark_difficulty,
      difficulty_average, upstream_quality_average FROM board_climb_stats`;
    for (const change of [
      { upstream_ascensionist_count: 11 },
      { upstream_ascensionist_count: 14 },
      { display_difficulty: 24 },
      { benchmark_difficulty: 23 },
      { difficulty_average: 24 },
      { upstream_quality_average: 3 },
    ]) {
      await db`UPDATE board_climb_stats SET ${db({ ...original, ...change })}`;
      assert.equal((await run()).outcome, 'failed');
    }
    await db`DELETE FROM board_climb_stats`;
    assert.equal((await run()).outcome, 'failed');
  });
});

void test('a stored title edit invalidates the legacy repeat rehearsal and rolls back', { skip }, async () => {
  await legacy(async ({ db, run }) => {
    const dry = await run();
    assert.equal(dry.outcome, 'completed', dry.report.error);
    await db`UPDATE board_climbs SET name = 'Library Dry Run.'`;
    const changed = await run();
    assert.equal(changed.outcome, 'completed', changed.report.error);
    assert.notEqual(changed.daily!.digest, dry.daily!.digest);
    assert.equal((await run(dry.daily!.digest)).outcome, 'failed');
    const [row] = await db`SELECT upstream_ascensionist_count FROM board_climb_stats`;
    assert.equal(Number(row.upstream_ascensionist_count), 10);
  });
});

void test('a stored title that differs only in punctuation and spacing still refreshes repeats', { skip }, async () => {
  await legacy(async ({ db, run }) => {
    // The old export wrote "BISH, BASH, BOSH!" where MoonBoard says "Bish Bash Bosh".
    await db`UPDATE board_climbs SET name = 'LIBRARY, DRY-RUN!'`;
    const dry = await run();
    assert.equal(dry.outcome, 'completed', dry.report.error);
    assert.deepEqual(dry.daily!.written, { ...none, stats: 1 });
  });
});

void test('a stored title with different words still blocks a legacy repeat refresh', { skip }, async () => {
  await legacy(async ({ db, run }) => {
    await db`UPDATE board_climbs SET name = 'Library Dry Runs'`;
    assert.equal((await run()).outcome, 'failed');
  });
});
