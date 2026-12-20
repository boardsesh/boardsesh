import assert from 'node:assert/strict';
import { test } from 'node:test';
import type postgres from 'postgres';
import { moonBoardVariantAliasSource } from '../../moonboard/variant-alias.js';
import { catalogClimbUuid, legacyCatalogClimbUuid } from '../catalog-helpers.js';
import type { runMoonBoardCatalogImport } from '../index.js';
import { angle, example, exercise, gone, none, second, skip } from './daily-fixture.js';

// This problem would win an ordinary duplicate contest. Its only grade is
// at an angle the twin has never had.
const variant = {
  ...example,
  id: 910000,
  name: 'Library Dry Run No Kick',
  climbMethod: 'No kickboard',
  configurations: [{ ...angle, configuration: '25°', grade: '7B', repeats: 9000 }],
};
const twinUuid = catalogClimbUuid(example);
const variantUuid = catalogClimbUuid(variant);
const legacyUuid = legacyCatalogClimbUuid({ id: variant.id, angle: 25 });
const source = moonBoardVariantAliasSource('method_no_kickboard');

async function variantAliases(db: postgres.Sql) {
  return db`SELECT alias_uuid, canonical_uuid, source, last_seen_at, xmin FROM board_climb_aliases
    WHERE alias_uuid IN (${variantUuid}, ${legacyUuid}) ORDER BY alias_uuid`;
}

async function checkVariant(db: postgres.Sql) {
  const aliases = await variantAliases(db);
  assert.deepEqual(
    aliases.map((row) => [row.alias_uuid, row.canonical_uuid, row.source]),
    [variantUuid, legacyUuid].sort().map((id) => [id, twinUuid, source]),
  );
  assert.equal((await db`SELECT uuid FROM board_climbs WHERE uuid = ${variantUuid}`).length, 0);
  assert.equal((await db`SELECT climb_uuid FROM board_climb_stats WHERE climb_uuid = ${variantUuid}`).length, 0);
  return aliases;
}

async function twinRows(db: postgres.Sql) {
  return {
    climb: await db`SELECT xmin, * FROM board_climbs WHERE uuid = ${twinUuid}`,
    stats: await db`SELECT xmin, * FROM board_climb_stats WHERE climb_uuid = ${twinUuid} ORDER BY angle`,
    holds: await db`SELECT xmin, * FROM board_climb_holds WHERE climb_uuid = ${twinUuid} ORDER BY hold_id`,
    aliases: await db`SELECT xmin, * FROM board_climb_aliases WHERE canonical_uuid = ${twinUuid}
      AND alias_uuid NOT IN (${variantUuid}, ${legacyUuid}) ORDER BY alias_uuid`,
  };
}

async function publish(run: (digest?: string) => ReturnType<typeof runMoonBoardCatalogImport>) {
  const dry = await run();
  assert.equal(dry.outcome, 'completed', dry.report.error);
  const live = await run(dry.daily!.digest);
  assert.equal(live.outcome, 'completed', live.report.error);
  assert.deepEqual(live.daily, dry.daily);
  return live.daily!;
}

void test('a variant cannot create its unchanged twin missing from the database', { skip }, async () => {
  const previous = [second, example];
  await exercise([second], previous, [...previous, variant], async ({ db, run }) => {
    const dry = await run();
    assert.equal(dry.outcome, 'failed');
    assert.match(dry.report.error!, /Missing listed twin/);
    assert.equal((await variantAliases(db)).length, 0);
    assert.equal((await twinRows(db)).climb.length, 0);
  });
});

void test('an alias-only rehearsal checks a stored twin even when its problem is absent', { skip }, async () => {
  await exercise([example, second], [second], [second, variant], async ({ db, run }) => {
    const dry = await run();
    assert.equal(dry.outcome, 'completed', dry.report.error);
    assert.deepEqual(dry.daily!.written, { ...none, aliases: 2 });
    await db`UPDATE board_climbs SET description = 'Intervening change' WHERE uuid = ${twinUuid}`;
    const stale = await run(dry.daily!.digest);
    assert.equal(stale.outcome, 'failed');
    assert.match(stale.report.error!, /differ from rehearsal/);
    assert.equal((await variantAliases(db)).length, 0);
    const before = await twinRows(db);
    assert.deepEqual((await publish(run)).written, dry.daily!.written);
    await checkVariant(db);
    assert.deepEqual(await twinRows(db), before);
  });
});

void test('only the variant’s own matching unlisted legacy row may be redirected', { skip }, async () => {
  await exercise([example], [example], [example, variant], async ({ db, run }) => {
    const dry = await run();
    assert.equal(dry.outcome, 'completed', dry.report.error);
    assert.deepEqual(dry.daily!.written, { ...none, aliases: 2 });
    await db`INSERT INTO board_climbs (uuid, board_type, layout_id, name, frames, is_listed, characteristics)
      SELECT ${legacyUuid}, board_type, layout_id, ${variant.name}, frames, false, ARRAY['method_no_kickboard']
      FROM board_climbs WHERE uuid = ${twinUuid}`;
    await db`INSERT INTO board_climb_holds (board_type, climb_uuid, hold_id, frame_number, hold_state)
      SELECT board_type, ${legacyUuid}, hold_id, frame_number, hold_state FROM board_climb_holds
      WHERE climb_uuid = ${twinUuid}`;
    await db`INSERT INTO board_climb_aliases (board_type, alias_uuid, canonical_uuid, source) VALUES
      ('moonboard', ${variantUuid}, ${legacyUuid}, 'older-import'),
      ('moonboard', ${legacyUuid}, ${legacyUuid}, 'older-import')`;
    const old = await variantAliases(db);
    const stale = await run(dry.daily!.digest);
    assert.equal(stale.outcome, 'failed');
    assert.match(stale.report.error!, /differ from rehearsal/);
    assert.deepEqual(await variantAliases(db), old);
    const before = await twinRows(db);
    assert.deepEqual((await publish(run)).written, { ...none, aliases: 2 });
    const aliases = await checkVariant(db);
    assert.deepEqual((await publish(run)).written, none);
    assert.deepEqual(await variantAliases(db), aliases);
    assert.deepEqual(await twinRows(db), before);
    assert.equal((await db`SELECT is_listed FROM board_climbs WHERE uuid = ${legacyUuid}`)[0].is_listed, false);
  });
});

void test(
  'a daily variant writes only aliases and replay preserves the twin and alias timestamps',
  { skip },
  async () => {
    await exercise([example], [example], [variant, example], async ({ db, run }) => {
      const before = await twinRows(db);
      const dry = await run();
      assert.equal(dry.outcome, 'completed', dry.report.error);
      assert.equal((await variantAliases(db)).length, 0);
      assert.deepEqual(dry.daily!.written, { ...none, aliases: 2 });
      assert.deepEqual(dry.daily!.changedProblemIds, [variant.id]);
      assert.deepEqual(dry.daily!.targets, []);
      const live = await run(dry.daily!.digest);
      assert.equal(live.outcome, 'completed', live.report.error);
      assert.deepEqual(live.insertedClimbUuids, []);
      assert.deepEqual(live.daily, dry.daily);
      const aliases = await checkVariant(db);
      assert.deepEqual(await twinRows(db), before);

      // A restart after commit still compares against the old baseline.
      const replay = await publish(run);
      assert.deepEqual(replay.written, none);
      assert.deepEqual(replay.changedProblemIds, [variant.id]);
      assert.deepEqual(await variantAliases(db), aliases);
      assert.deepEqual(await twinRows(db), before);
    });
  },
);

void test('a changed method repairs ordinary aliases even when they already target the twin', { skip }, async () => {
  const old = { ...variant, climbMethod: example.climbMethod };
  await exercise([example], [example, old], [example, variant], async ({ db, run }) => {
    await db`INSERT INTO board_climb_aliases (board_type, alias_uuid, canonical_uuid, source) VALUES
      ('moonboard', ${variantUuid}, ${twinUuid}, 'moonboard-catalog-import'),
      ('moonboard', ${legacyUuid}, ${twinUuid}, 'moonboard-catalog-import')`;
    const before = await twinRows(db);
    const live = await publish(run);
    assert.deepEqual(live.written, { ...none, aliases: 2 });
    const aliases = await checkVariant(db);
    assert.deepEqual((await publish(run)).written, none);
    assert.deepEqual(await variantAliases(db), aliases);
    assert.deepEqual(await twinRows(db), before);
  });
});

void test(
  'a changed variant with a conflicting angle redirect cannot advance the daily baseline',
  { skip },
  async () => {
    const seed = [example, second];
    await exercise(seed, seed, [...seed, variant], async ({ db, run }) => {
      await db`INSERT INTO board_climb_aliases (board_type, alias_uuid, canonical_uuid, source)
      VALUES ('moonboard', ${legacyUuid}, ${catalogClimbUuid(second)}, 'older-import')`;
      const before = await variantAliases(db);
      const dry = await run();
      assert.equal(dry.outcome, 'failed');
      assert.deepEqual(await variantAliases(db), before);
    });
  },
);

void test('an active variant holds a twin withdrawal, including on the first day it appears', { skip }, async () => {
  await exercise([example], [example], [gone, variant], async ({ db, run, files }) => {
    const before = await twinRows(db);
    const blocked = async () => {
      const dry = await run();
      assert.equal(dry.outcome, 'completed', dry.report.error);
      assert.equal(dry.daily!.unresolvedWithdrawals, 1);
      assert.deepEqual(dry.daily!.unlistings, []);
      assert.equal((await run(dry.daily!.digest)).outcome, 'failed');
      assert.deepEqual(await twinRows(db), before);
    };
    await blocked();
    assert.equal((await variantAliases(db)).length, 0);
    files.save(files.catalogDir, [example, variant]);
    await publish(run);
    const aliases = await checkVariant(db);
    files.save(files.baselineDir, [example, variant]);
    files.save(files.catalogDir, [gone, variant]);
    await blocked();

    files.save(files.catalogDir, [example, { ...variant, Active: false }]);
    const retired = await publish(run);
    assert.deepEqual(retired.written, none);
    assert.deepEqual(retired.unlistedClimbUuids, []);
    assert.deepEqual(await variantAliases(db), aliases);
    assert.deepEqual(await twinRows(db), before);
  });
});

for (const variantFirst of [false, true]) {
  const order = variantFirst ? [variant, example] : [example, variant];
  void test(
    `two new problems keep the default twin's identity and grades (${order[0].name} first)`,
    { skip },
    async () => {
      await exercise([second], [second], [second, ...order], async ({ db, run }) => {
        const live = await publish(run);
        assert.deepEqual(live.written, { climbs: 1, holds: 3, stats: 1, aliases: 4, unlisted: 0 });
        assert.deepEqual(live.changedProblemIds, [variant.id, example.id]);
        assert.deepEqual(live.targets, [
          { problemId: example.id, climbUuid: twinUuid, angle: 40, displayDifficulty: 23 },
        ]);
        const aliases = await checkVariant(db);
        const before = await twinRows(db);
        assert.equal(before.climb[0].name, example.name);
        assert.equal(before.climb[0].characteristics, null);
        assert.deepEqual(
          before.stats.map((s) => [s.angle, s.display_difficulty, Number(s.upstream_ascensionist_count)]),
          [[40, 23, angle.repeats]],
        );
        const replay = await publish(run);
        assert.deepEqual(replay.written, none);
        assert.deepEqual(replay.targets, live.targets);
        assert.deepEqual(await twinRows(db), before);
        assert.deepEqual(await variantAliases(db), aliases);
      });
    },
  );
}

void test('a twin stats edit leaves a historical unchanged variant without aliases alone', { skip }, async () => {
  const previous = [example, variant];
  await exercise([example], previous, previous, async ({ db, files, run }) => {
    const noop = await publish(run);
    assert.deepEqual(noop.changedProblemIds, []);
    assert.deepEqual(noop.written, none);
    files.save(files.catalogDir, [{ ...example, configurations: [{ ...angle, repeats: 12 }] }, variant]);
    const live = await publish(run);
    assert.deepEqual(live.changedProblemIds, [example.id]);
    assert.deepEqual(live.written, { ...none, stats: 1 });
    assert.equal((await variantAliases(db)).length, 0);
  });
});

void test('different new methods need a listed or default twin in either file order', { skip }, async () => {
  const footless = { ...example, climbMethod: 'Footless', configurations: [{ ...angle, repeats: 9500 }] };
  await exercise([second], [second], [footless, variant], async ({ db, files, run }) => {
    for (const order of [
      [footless, variant],
      [variant, footless],
    ]) {
      files.save(files.catalogDir, [second, ...order]);
      const dry = await run();
      assert.equal(dry.outcome, 'failed');
      assert.match(dry.report.error!, /Ambiguous new method variants/);
      assert.equal((await variantAliases(db)).length, 0);
    }
  });
});

void test('a same-name ordinary tie keeps the default grade on replay', { skip }, async () => {
  const duplicate = { ...variant, name: example.name, configurations: [{ ...angle, grade: '7B' }] };
  await exercise([second], [second], [second, duplicate, example], async ({ db, run }) => {
    const first = await publish(run);
    const before = await twinRows(db);
    assert.equal(before.stats[0].display_difficulty, 23);
    assert.equal(first.targets.length, 2);
    const again = await publish(run);
    assert.deepEqual(again.written, none);
    assert.deepEqual(await twinRows(db), before);
  });
});

for (const changeTwin of [true, false]) {
  void test(`a method edit on the ${changeTwin ? 'twin' : 'duplicate'} restores the twin grade`, { skip }, async () => {
    const method = changeTwin ? variant.climbMethod : example.climbMethod;
    const twin = { ...example, climbMethod: method };
    const old = {
      ...variant,
      climbMethod: method,
      configurations: [{ ...angle, repeats: 300, grade: '7B', isBenchmark: true }],
    };
    await exercise([twin], [twin], [twin, old], async ({ db, files, run }) => {
      await publish(run);
      const winner = (await twinRows(db)).stats[0];
      assert.notEqual(winner.display_difficulty, 23);
      files.save(files.baselineDir, [twin, old]);
      files.save(files.catalogDir, [example, { ...old, climbMethod: variant.climbMethod }]);
      const result = await publish(run);
      const restored = (await twinRows(db)).stats[0];
      assert.equal(restored.display_difficulty, 23);
      assert.equal(restored.benchmark_difficulty, null);
      assert.equal(Number(restored.upstream_ascensionist_count), 300);
      assert.equal(result.written.aliases, 2);
      const [row] = await db`SELECT source FROM board_climb_aliases WHERE alias_uuid = ${variantUuid}`;
      assert.equal(row.source, source);
      assert.deepEqual((await publish(run)).written, none);
    });
  });
}

void test('a twin method change cannot silently bypass an unsafe duplicate redirect', { skip }, async () => {
  const twin = { ...example, climbMethod: variant.climbMethod };
  await exercise([twin], [twin, variant], [example, variant], async ({ db, run }) => {
    // An ordinary merge once redirected an old row whose method is unknown.
    await db`INSERT INTO board_climbs (uuid, board_type, layout_id, name, frames, is_listed)
      SELECT ${legacyUuid}, board_type, layout_id, ${variant.name}, frames, false
      FROM board_climbs WHERE uuid = ${twinUuid}`;
    await db`INSERT INTO board_climb_aliases (board_type, alias_uuid, canonical_uuid, source) VALUES
      ('moonboard', ${variantUuid}, ${twinUuid}, 'older-import'),
      ('moonboard', ${legacyUuid}, ${twinUuid}, 'older-import')`;
    const before = await variantAliases(db);
    const dry = await run();
    assert.equal(dry.outcome, 'failed');
    assert.match(dry.report.error!, /New identity conflict/);
    assert.deepEqual(await variantAliases(db), before);
  });
});
