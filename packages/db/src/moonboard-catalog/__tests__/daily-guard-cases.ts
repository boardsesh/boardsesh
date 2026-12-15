import assert from 'node:assert/strict';
import { test } from 'node:test';
import { catalogClimbUuid, legacyCatalogClimbUuid } from '../catalog-helpers.js';
import { angle, example, exercise, gone, none, second, skip } from './daily-fixture.js';

export function dailyGuardTests() {
  void test('a missing canonical co-owner cannot lose its last evidence between runs', { skip }, async () => {
    const twin = { ...example, id: 910002 };
    const seed = [example, twin];
    await exercise(seed, seed, [twin], async ({ db, files, run }) => {
      const legacy = legacyCatalogClimbUuid({ id: example.id, angle: 40 });
      // A persisted angle alias protects a missing owner even after advancement.
      const safe = await run();
      assert.equal(safe.daily!.unresolvedWithdrawals, 0);
      assert.equal((await run(safe.daily!.digest)).outcome, 'completed');
      files.save(files.baselineDir, [twin]);
      files.save(files.catalogDir, [{ ...twin, Active: false }]);
      assert.equal((await run()).daily!.unresolvedWithdrawals, 1);

      files.save(files.baselineDir, seed);
      files.save(files.catalogDir, [twin]);
      for (const key of [legacy, catalogClimbUuid(example)]) {
        await db`DELETE FROM board_climb_aliases WHERE alias_uuid = ${key}`;
        const dry = await run();
        assert.equal(dry.daily!.unresolvedWithdrawals, 1);
        assert.equal((await run(dry.daily!.digest)).outcome, 'failed');
      }
    });
  });

  void test('a missing solo owner stays protected when its twin arrives days later', { skip }, async () => {
    const twin = { ...example, id: 910002 };
    await exercise([example], [example], [second], async ({ db, files, run }) => {
      await db`DELETE FROM board_climb_aliases`;
      for (const day of [[second], [second, twin], [second, { ...twin, Active: false }]]) {
        files.save(files.catalogDir, day);
        const dry = await run();
        assert.equal(dry.daily!.unresolvedWithdrawals, 1);
        assert.equal((await run(dry.daily!.digest)).outcome, 'failed');
      }
      assert.equal((await db`SELECT is_listed FROM board_climbs`)[0].is_listed, true);
      await db`UPDATE board_climbs SET is_listed = false`;
      assert.equal((await run()).daily!.unresolvedWithdrawals, 0);
    });
  });

  void test('a bad withdrawal key blocks even alongside another healthy one', { skip }, async () => {
    await exercise([example], [example], [gone], async ({ db, files, run }) => {
      const legacy = legacyCatalogClimbUuid({ id: example.id, angle: 40 });
      const canonical = catalogClimbUuid(example);
      // The FK accepts other boards, but they are absent from MoonBoard's catalog index.
      await db`INSERT INTO board_climbs (uuid,board_type,layout_id,name,is_listed) VALUES
      (${legacy}, 'moonboard',3,'Legacy',false), ('missing','kilter',3,'Outside catalog',true)`;
      await db`UPDATE board_climb_aliases SET canonical_uuid = ${legacy} WHERE alias_uuid = ${canonical}`;
      for (const key of ['missing', canonical]) {
        await db`UPDATE board_climb_aliases SET canonical_uuid = ${key} WHERE alias_uuid = ${legacy}`;
        const bad = await run();
        assert.equal(bad.outcome, 'failed');
        assert.match(bad.report.error!, /Broken daily withdrawal/);
      }
      await db`UPDATE board_climb_aliases SET canonical_uuid = ${canonical} WHERE alias_uuid = ${canonical}`;
      await db`UPDATE board_climb_aliases SET canonical_uuid = 'missing' WHERE alias_uuid = ${legacy}`;
      assert.equal((await run()).outcome, 'failed');
      files.save(files.catalogDir, [{ ...gone, id: second.id }]);
      assert.equal((await run()).outcome, 'completed');
      assert.equal((await db`SELECT is_listed FROM board_climbs WHERE uuid=${canonical}`)[0].is_listed, true);
    });
  });

  void test(
    'reject changed empty move lists and unsupported grades, skip historical and ungraded rows',
    { skip },
    async () => {
      const malformed = { ...second, moves: ' | | ' };
      await exercise([example], [example], [example, malformed], async ({ db, files, run }) => {
        assert.match((await run()).report.error!, /No parsed holds/);
        for (const invalid of [{ grade: '9Z' }, { userGrade: '9Z' }]) {
          files.save(files.catalogDir, [{ ...example, configurations: [{ ...angle, ...invalid }] }]);
          assert.match((await run()).report.error!, /Unmapped grade/);
        }
        files.save(files.baselineDir, [example, malformed]);
        files.save(files.catalogDir, [{ ...example, configurations: [{ ...angle, grade: '' }] }, malformed]);
        const dry = await run();
        assert.deepEqual(dry.daily!.written, none);
        assert.deepEqual(dry.daily!.targets, []);
        assert.equal((await db`SELECT display_difficulty FROM board_climb_stats`)[0].display_difficulty, 23);
      });
    },
  );

  void test('verification uses the final winner’s grade for every alias', { skip }, async () => {
    const winner = { ...example, id: 910002, configurations: [{ ...angle, grade: '7B', repeats: 200 }] };
    await exercise([example], [example], [example, winner], async ({ run }) => {
      const dry = await run();
      const live = await run(dry.daily!.digest);
      assert.deepEqual(
        live.daily!.targets,
        [example, winner].map(({ id }) => ({
          problemId: id,
          climbUuid: catalogClimbUuid(example),
          angle: 40,
          displayDifficulty: 24,
        })),
      );
    });
  });

  void test('a withdrawal cannot promote an unchanged duplicate with an unknown grade', { skip }, async () => {
    const weak = { ...example, id: 910002, configurations: [{ ...angle, grade: '9Z', repeats: 1 }] };
    const seed = [example, weak];
    await exercise(seed, seed, [...seed, second], async ({ db, files, run }) => {
      // A historical bad grade on an unaffected row or losing owner stays harmless.
      assert.equal((await run()).outcome, 'completed');
      files.save(files.catalogDir, [weak, { ...example, name: 'Edited valid winner' }]);
      assert.equal((await run()).outcome, 'completed');
      files.save(files.catalogDir, [gone, weak]);
      const invalid = await run();
      assert.equal(invalid.outcome, 'failed');
      assert.match(invalid.report.error!, /Unmapped grade.*910002/);
      assert.equal((await db`SELECT display_difficulty FROM board_climb_stats`)[0].display_difficulty, 23);
    });
  });
}
