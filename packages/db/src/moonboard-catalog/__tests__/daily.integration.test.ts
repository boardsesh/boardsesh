import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { fingerprintFromHolds } from '../moonboard-2024-helpers.js';
import { angle, captures, example, exercise, gone, logger, none, second, skip } from './daily-fixture.js';
import { dailyGuardTests } from './daily-guard-cases.js';
import {
  catalogClimbUuid,
  holdsToFrames,
  legacyCatalogClimbUuid,
  parseMovesString,
  type MoonBoardCatalogProblem,
} from '../catalog-helpers.js';
import { MOONBOARD_CATALOG_DAILY_VERSION, runMoonBoardCatalogImport } from '../index.js';

void test('live publication needs an explicit digest, a complete baseline and one complete setup', async () => {
  const files = captures();
  const { catalogDir, baselineDir, save } = files;
  try {
    save(baselineDir, [example]);
    save(catalogDir, [example]);
    const opts = { databaseUrl: '', holdsetup: 21, catalogDir, logger, daily: { baselineDir } };
    const refused = await runMoonBoardCatalogImport({ ...opts, dryRun: false });
    assert.equal(refused.outcome, 'failed');
    assert.match(refused.report.error!, /rehearsal digest/);
    const wrong = await runMoonBoardCatalogImport({ ...opts, holdsetup: 22, dryRun: true });
    assert.equal(wrong.outcome, 'failed');
    assert.match(wrong.report.error!, /exactly one/);
  } finally {
    files.cleanup();
  }
});

void test('daily mode writes a lower ID once, ignores old holes, and can recover after commit', { skip }, async () => {
  const hole = { ...example, id: 888888, moves: 's~K1~|r~D9~|e~I18~' };
  await exercise([example], [example, hole], [example, hole, second], async ({ db, run }) => {
    assert.equal(MOONBOARD_CATALOG_DAILY_VERSION, 3);
    const dry = await run();
    assert.equal(dry.outcome, 'completed', dry.report.error);
    assert.match(dry.daily!.digest, /^[0-9a-f]{64}$/);
    assert.deepEqual(dry.daily, (await run()).daily);
    assert.equal((await db`SELECT uuid FROM board_climbs`).length, 1);
    assert.deepEqual(dry.daily!.written, { climbs: 1, stats: 1, holds: 3, aliases: 2, unlisted: 0 });
    const uuid = catalogClimbUuid(second);
    const live = await run(dry.daily!.digest);
    assert.equal(live.outcome, 'completed', live.report.error);
    assert.deepEqual(live.daily, dry.daily);
    assert.deepEqual(live.insertedClimbUuids, [uuid]);
    assert.deepEqual(live.daily!.targets, [
      { problemId: second.id, climbUuid: uuid, angle: 40, displayDifficulty: 23 },
    ]);
    assert.equal((await db`SELECT uuid FROM board_climbs`).length, 2);

    const before = await db`SELECT uuid,xmin FROM board_climbs ORDER BY uuid`;
    const stamps = await db`SELECT alias_uuid,last_seen_at,xmin FROM board_climb_aliases ORDER BY alias_uuid`;
    const stats = await db`SELECT climb_uuid,upstream_synced_at,xmin FROM board_climb_stats ORDER BY climb_uuid`;
    const again = await run();
    const replay = await run(again.daily!.digest);
    assert.equal(replay.outcome, 'completed', replay.report.error);
    assert.deepEqual(replay.daily!.written, none);
    assert.deepEqual(replay.daily!.affectedClimbUuids, [uuid]);
    assert.deepEqual(replay.daily!.targets, dry.daily!.targets);
    assert.deepEqual(replay.insertedClimbUuids, []);
    assert.deepEqual(await db`SELECT uuid,xmin FROM board_climbs ORDER BY uuid`, before);
    assert.deepEqual(
      await db`SELECT alias_uuid,last_seen_at,xmin FROM board_climb_aliases ORDER BY alias_uuid`,
      stamps,
    );
    assert.deepEqual(
      await db`SELECT climb_uuid,upstream_synced_at,xmin FROM board_climb_stats ORDER BY climb_uuid`,
      stats,
    );
  });
});

void test(
  'editing one angle preserves local counts, ratings, the other angle and unchanged columns',
  { skip },
  async () => {
    const other = { ...angle, configuration: '25°', apiId: 2 };
    const before = { ...example, configurations: [angle, other] };
    const next = { ...example, configurations: [{ ...angle, grade: '7B', repeats: 35 }, other] };
    await exercise([before], [before], [next], async ({ db, run }) => {
      await db`UPDATE board_climb_stats SET boardsesh_ascensionist_count = 7, boardsesh_quality_count=1, boardsesh_quality_sum=2 WHERE angle=40`;
      const otherBefore = await db`SELECT * FROM board_climb_stats WHERE angle=25`;
      const dry = await run();
      assert.equal(dry.outcome, 'completed', dry.report.error);
      const live = await run(dry.daily!.digest);
      assert.equal(live.outcome, 'completed', live.report.error);
      assert.deepEqual(live.daily!.written, { ...none, stats: 1 });
      assert.deepEqual(await db`SELECT * FROM board_climb_stats WHERE angle=25`, otherBefore);
      const [stat] = await db`SELECT * FROM board_climb_stats WHERE angle=40`;
      assert.equal(Number(stat.ascensionist_count), 42);
      assert.equal(stat.quality_average, 142 / 36);
      assert.deepEqual((await run()).daily!.written, none);
    });
  },
);

void test('a changed target or changed source after rehearsal aborts the whole setup', { skip }, async () => {
  const next = { ...example, configurations: [{ ...angle, repeats: 88 }] };
  await exercise([example], [example], [next, second], async ({ db, files, run }) => {
    const dry = await run();
    assert.equal(dry.outcome, 'completed', dry.report.error);
    await db`UPDATE board_climb_stats SET upstream_ascensionist_count=11`;
    const stale = await run(dry.daily!.digest);
    assert.equal(stale.outcome, 'failed');
    assert.match(stale.report.error!, /differ from rehearsal/);
    assert.equal((await db`SELECT uuid FROM board_climbs`).length, 1);
    assert.equal(Number((await db`SELECT upstream_ascensionist_count AS c FROM board_climb_stats`)[0].c), 11);
    const fresh = await run();
    files.save(files.catalogDir, [next, { ...second, name: 'edited' }]);
    assert.equal((await run(fresh.daily!.digest)).outcome, 'failed');
    assert.equal((await db`SELECT uuid FROM board_climbs`).length, 1);
  });
});

void test('only explicit withdrawal of every owner may unlist a climb', { skip }, async () => {
  const twin = { ...example, id: 910002 };
  await exercise([example, twin, second], [example, twin, second], [gone, twin], async ({ db, files, run }) => {
    const shared = await run();
    assert.equal(shared.outcome, 'completed', shared.report.error);
    assert.deepEqual(shared.daily!.written, none);
    assert.deepEqual(shared.daily!.changedProblemIds, [example.id]);
    assert.deepEqual(shared.daily!.unlistings, []);
    files.save(files.catalogDir, [gone]);
    const absent = await run();
    assert.equal(absent.outcome, 'completed', absent.report.error);
    assert.deepEqual(absent.daily!.written, none);
    assert.equal(absent.daily!.unresolvedWithdrawals, 1);
    assert.equal((await run(absent.daily!.digest)).outcome, 'failed');
    files.save(files.catalogDir, [gone, { ...twin, dateDeleted: gone.dateDeleted }]);
    const both = await run();
    assert.deepEqual(both.daily!.changedProblemIds, [example.id, twin.id]);
    assert.deepEqual(both.daily!.unlistings, [
      { climbUuid: catalogClimbUuid(example), problemIds: [example.id, twin.id] },
    ]);
    const live = await run(both.daily!.digest);
    assert.deepEqual(live.daily!.unlistings, both.daily!.unlistings);
    assert.deepEqual(live.daily!.written, { ...none, unlisted: 1 });
    assert.deepEqual(live.daily!.unlistedClimbUuids, [catalogClimbUuid(example)]);
    const rows = await db`SELECT uuid,is_listed FROM board_climbs`;
    assert.equal(rows.length, 2);
    assert.equal(rows.find((r) => r.uuid === catalogClimbUuid(example))!.is_listed, false);
    assert.equal(rows.find((r) => r.uuid === catalogClimbUuid(second))!.is_listed, true);
    const replay = await run();
    assert.deepEqual(replay.daily!.written, none);
    assert.deepEqual(replay.daily!.unlistings, []);
  });
});

void test('a known conflict is counted while a new hold conflict blocks changes', { skip }, async () => {
  const moved = { ...example, moves: 's~E1~|r~D9~|e~H17~' };
  await exercise([example], [moved], [moved, second], async ({ files, run }) => {
    const known = await run();
    assert.equal(known.outcome, 'completed', known.report.error);
    assert.equal(known.report.totals.skippedDrifted, 1);
    assert.equal(known.daily!.written.climbs, 1);
    files.save(files.baselineDir, [example]);
    const conflict = await run();
    assert.equal(conflict.outcome, 'failed');
    assert.match(conflict.report.error!, /identity conflict.*910001 \(drifted\)/);
  });
});

void test('reject malformed, duplicate, partial and stale captures', { skip }, async () => {
  await exercise([example], [example], [example, second], async ({ files, run }) => {
    for (const extra of [
      { count: 9 },
      { complete: false },
      { requiresResync: true },
      { currentVersion: 9 },
      { currentVersion: null },
      { currentVersion: '11' },
      { currentVersion: undefined },
      { requiresResync: undefined },
      { problems: [example, { ...second, dateDeleted: 'bogus' }] },
      { problems: [example, { ...second, Active: 'false' }] },
      { minId: 0 },
      { problems: [example, example] },
    ]) {
      files.save(files.catalogDir, [example, second], extra);
      const rejected = await run();
      assert.equal(rejected.outcome, 'failed');
      assert.match(rejected.report.error!, /complete|Invalid problem|version regressed/);
    }
    files.save(files.catalogDir, [example, second]);
    files.save(files.baselineDir, [example], { complete: false });
    assert.equal((await run()).outcome, 'failed');
  });
});

void test('a legacy canonical self alias is not another live problem', { skip }, async () => {
  await exercise([second], [example], [gone], async ({ db, run }) => {
    await db`INSERT INTO board_climbs (uuid,board_type,layout_id,name,is_listed)
      VALUES ('legacy', 'moonboard',3,'Legacy',true)`;
    await db`INSERT INTO board_climb_aliases (board_type,alias_uuid,canonical_uuid,source)
      VALUES ('moonboard','legacy','legacy','test'),
             ('moonboard',${catalogClimbUuid(example)},'legacy','test')`;
    const dry = await run();
    assert.equal(dry.outcome, 'completed', dry.report.error);
    assert.equal(dry.daily!.unresolvedWithdrawals, 0);
    const live = await run(dry.daily!.digest);
    assert.equal(live.outcome, 'completed', live.report.error);
    assert.equal(live.daily!.written.unlisted, 1);
    assert.deepEqual(live.daily!.unlistedClimbUuids, ['legacy']);
    assert.deepEqual(live.daily!.unlistings, [{ climbUuid: 'legacy', problemIds: [example.id] }]);
    assert.equal((await db`SELECT is_listed FROM board_climbs WHERE uuid='legacy'`)[0].is_listed, false);
  });
});

void test('a newly hidden climb cannot come back via an old capture', { skip }, async () => {
  await exercise([example], [example], [gone], async ({ db, files, run }) => {
    const dry = await run();
    const live = await run(dry.daily!.digest);
    assert.equal(live.outcome, 'completed', live.report.error);
    files.save(files.baselineDir, [gone], { currentVersion: 12 });
    files.save(files.catalogDir, [example], { currentVersion: 11 });
    assert.equal((await run()).outcome, 'failed');
    files.save(files.catalogDir, [example], { currentVersion: 13 });
    assert.equal((await run()).outcome, 'failed');
    const rows = await db`SELECT is_listed FROM board_climbs`;
    assert.equal(rows.length, 1);
    assert.equal(rows[0].is_listed, false);
  });
});

void test('a new conflict blocks changed stats even when the holds have not moved', { skip }, async () => {
  const next = { ...example, configurations: [{ ...angle, repeats: 15 }] };
  await exercise([example], [example], [next], async ({ db, run }) => {
    await db`INSERT INTO board_climbs (uuid,board_type,layout_id,name,is_listed)
      VALUES ('duplicate', 'moonboard',3,'Another owner',true)`;
    await db`INSERT INTO board_climb_holds (board_type,climb_uuid,hold_id,frame_number,hold_state)
      SELECT board_type, 'duplicate',hold_id,frame_number,hold_state FROM board_climb_holds`;
    const dry = await run();
    assert.equal(dry.outcome, 'failed');
    assert.match(dry.report.error!, /identity conflict.*910001 \(ambiguous\)/);
    assert.equal(Number((await db`SELECT upstream_ascensionist_count AS c FROM board_climb_stats`)[0].c), 10);
  });
});

void test('a live canonical owner stays listed without holds or its legacy alias', { skip }, async () => {
  const twin = { ...example, id: 910002 };
  const withdrawnTwin = { ...twin, dateDeleted: gone.dateDeleted };
  const seed = [example, twin];
  await exercise(seed, seed, [{ ...example, moves: '' }, withdrawnTwin], async ({ db, run }) => {
    const legacy = legacyCatalogClimbUuid({ id: example.id, angle: 40 });
    await db`DELETE FROM board_climb_aliases WHERE alias_uuid = ${legacy}`;
    const before = await db`SELECT *,xmin FROM board_climbs`;
    assert.equal(before.length, 1);
    assert.equal(before[0].uuid, catalogClimbUuid(example));
    assert.equal(before[0].is_listed, true);
    const dry = await run();
    assert.equal(dry.outcome, 'completed', dry.report.error);
    assert.equal(dry.daily!.unresolvedWithdrawals, 0);
    assert.deepEqual(dry.daily!.unlistings, []);
    assert.deepEqual(dry.daily!.written, none);
    const live = await run(dry.daily!.digest);
    assert.equal(live.outcome, 'completed', live.report.error);
    assert.deepEqual(live.daily!.unlistings, []);
    assert.deepEqual(live.daily!.written, none);
    assert.deepEqual(await db`SELECT *,xmin FROM board_climbs`, before);
  });
});

void test('protect an alias-only unmappable co-owner or a missing canonical owner', { skip }, async () => {
  const twin = { ...example, id: 910002 };
  const withdrawnTwin = { ...twin, dateDeleted: gone.dateDeleted };
  const seed = [example, twin];
  await exercise(seed, seed, [gone, { ...twin, moves: '' }], async ({ db, files, run }) => {
    // The canonical owner withdrew; the holdless co-owner has only its id alias.
    const twinLegacy = legacyCatalogClimbUuid({ id: twin.id, angle: 40 });
    await db`DELETE FROM board_climb_aliases WHERE alias_uuid = ${twinLegacy}`;
    assert.deepEqual(
      [
        ...(await db`SELECT alias_uuid,canonical_uuid FROM board_climb_aliases
          WHERE alias_uuid IN (${catalogClimbUuid(twin)}, ${twinLegacy})`),
      ],
      [{ alias_uuid: catalogClimbUuid(twin), canonical_uuid: catalogClimbUuid(example) }],
    );
    const unusable = await run();
    assert.equal(unusable.outcome, 'completed', unusable.report.error);
    assert.equal(unusable.daily!.unresolvedWithdrawals, 1);
    assert.deepEqual(unusable.daily!.unlistings, []);
    assert.deepEqual(unusable.daily!.written, none);
    const unusableLive = await run(unusable.daily!.digest);
    assert.equal(unusableLive.outcome, 'failed');
    assert.match(unusableLive.report.error!, /unresolved withdrawals/);

    // Missing canonical ownership still blocks even after both aliases disappear.
    const legacy = legacyCatalogClimbUuid({ id: example.id, angle: 40 });
    await db`DELETE FROM board_climb_aliases WHERE alias_uuid = ${legacy}`;
    await db`DELETE FROM board_climb_aliases WHERE alias_uuid = ${catalogClimbUuid(example)}`;
    assert.equal(
      (
        await db`SELECT alias_uuid FROM board_climb_aliases
        WHERE alias_uuid IN (${legacy}, ${catalogClimbUuid(example)})`
      ).length,
      0,
    );
    files.save(files.catalogDir, [withdrawnTwin]);
    const absent = await run();
    assert.equal(absent.outcome, 'completed', absent.report.error);
    assert.equal(absent.daily!.unresolvedWithdrawals, 1);
    assert.deepEqual(absent.daily!.unlistings, []);
    assert.deepEqual(absent.daily!.written, none);
    const absentLive = await run(absent.daily!.digest);
    assert.equal(absentLive.outcome, 'failed');
    assert.match(absentLive.report.error!, /unresolved withdrawals/);
    assert.equal((await db`SELECT is_listed FROM board_climbs`)[0].is_listed, true);
  });
});

void test('identical moves match stored holds and insert once per hold in frame order', { skip }, async () => {
  const repeated = { ...example, moves: Array(4).fill(example.moves).join('|') };
  const edited = { ...repeated, configurations: [{ ...angle, repeats: 45 }] };
  const added = { ...second, moves: 's~J2~|r~D9~|r~D9~|e~H17~|s~J2~' };
  await exercise([repeated], [repeated], [edited, added], async ({ db, run }) => {
    const dry = await run();
    assert.equal(dry.outcome, 'completed', dry.report.error);
    assert.deepEqual(dry.daily!.written, { climbs: 1, stats: 2, holds: 3, aliases: 2, unlisted: 0 });
    const live = await run(dry.daily!.digest);
    assert.equal(live.outcome, 'completed', live.report.error);
    const original =
      await db`SELECT upstream_ascensionist_count AS c FROM board_climb_stats WHERE climb_uuid = ${catalogClimbUuid(example)}`;
    assert.equal(Number(original[0].c), 45);
    const [inserted] =
      await db`SELECT frames,hold_fingerprint FROM board_climbs WHERE uuid = ${catalogClimbUuid(added)}`;
    const unique = parseMovesString(second.moves);
    assert.equal(inserted.frames, holdsToFrames(unique));
    assert.equal(inserted.hold_fingerprint, fingerprintFromHolds(unique));
    const replay = await run();
    assert.equal(replay.outcome, 'completed', replay.report.error);
    assert.deepEqual(replay.daily!.written, none);
  });
});

void test('a new conflicting hold role cannot replace an existing role or create a climb', { skip }, async () => {
  const mixed = { ...example, moves: 's~K1~|r~K1~|r~E10~|e~I18~' };
  await exercise([example], [example], [mixed, second], async ({ db, files, run }) => {
    const refused = await run();
    assert.equal(refused.outcome, 'failed');
    assert.match(refused.report.error!, /Conflicting hold roles.*910001/);
    files.save(files.catalogDir, [example, { ...mixed, id: second.id }]);
    const newProblem = await run();
    assert.equal(newProblem.outcome, 'failed');
    assert.match(newProblem.report.error!, /Conflicting hold roles.*120/);
    assert.equal((await db`SELECT uuid FROM board_climbs`).length, 1);
  });
});

void test(
  'a collision caused only by repeated moves refreshes the proven owner’s existing stats',
  { skip },
  async () => {
    const repeated = { ...example, id: 130, moves: 's~K1~|s~K1~|r~E10~|e~I18~' };
    const coOwner = { ...example, id: 140, configurations: [{ ...angle, repeats: 2 }] };
    const seed = [example, repeated, coOwner];
    const next = { ...example, configurations: [{ ...angle, repeats: 30 }] };
    const other = { ...repeated, configurations: [{ ...angle, repeats: 21 }] };
    await exercise(seed, seed, [other, coOwner, next], async ({ db, run }) => {
      // A pre-normalization import inserted two rows and folded the weaker
      // exact duplicate into the first. Both existing names are identical.
      const climbs = await db`SELECT *,xmin FROM board_climbs ORDER BY uuid`;
      const aliases = await db`SELECT *,xmin FROM board_climb_aliases ORDER BY alias_uuid`;
      const holds = await db`SELECT *,xmin FROM board_climb_holds ORDER BY climb_uuid,hold_id`;
      assert.equal(climbs.length, 2);
      const dry = await run();
      assert.equal(dry.outcome, 'completed', dry.report.error);
      const live = await run(dry.daily!.digest);
      assert.equal(live.outcome, 'completed', live.report.error);
      assert.deepEqual(live.daily!.written, { ...none, stats: 2 });
      assert.deepEqual(live.insertedClimbUuids, []);
      assert.deepEqual(
        new Set(live.daily!.affectedClimbUuids),
        new Set([catalogClimbUuid(example), catalogClimbUuid(repeated)]),
      );
      assert.equal(live.daily!.targets.find((t) => t.problemId === coOwner.id)?.climbUuid, catalogClimbUuid(example));
      const rows = await db`SELECT climb_uuid,upstream_ascensionist_count AS c FROM board_climb_stats`;
      assert.equal(Number(rows.find((r) => r.climb_uuid === catalogClimbUuid(example))!.c), 30);
      assert.equal(Number(rows.find((r) => r.climb_uuid === catalogClimbUuid(repeated))!.c), 21);
      assert.deepEqual(await db`SELECT *,xmin FROM board_climbs ORDER BY uuid`, climbs);
      assert.deepEqual(await db`SELECT *,xmin FROM board_climb_aliases ORDER BY alias_uuid`, aliases);
      assert.deepEqual(await db`SELECT *,xmin FROM board_climb_holds ORDER BY climb_uuid,hold_id`, holds);
      assert.deepEqual((await run()).daily!.written, none);
    });
  },
);

void test(
  'missing alias, new or changed owner and genuine duplicate all block repeated-move resolution',
  { skip },
  async () => {
    const repeated = { ...example, id: 130, moves: 's~K1~|s~K1~|r~E10~|e~I18~' };
    const seed = [example, repeated];
    const next = { ...example, configurations: [{ ...angle, repeats: 30 }] };
    await exercise(seed, seed, [next, repeated], async ({ db, files, run }) => {
      const dry = await run();
      assert.equal(dry.outcome, 'completed', dry.report.error);
      function save(before: MoonBoardCatalogProblem[], after: MoonBoardCatalogProblem[]) {
        files.save(files.baselineDir, before);
        files.save(files.catalogDir, after);
      }
      const duplicate = { ...example, id: repeated.id };
      const moved = { ...repeated, moves: repeated.moves + '|r~E10~' };
      save([example], [next, repeated]);
      assert.equal((await run()).outcome, 'failed');
      save(seed, [next]);
      assert.equal((await run()).outcome, 'failed');
      save(seed, [next, moved]);
      assert.equal((await run()).outcome, 'failed');
      save([example, duplicate], [next, duplicate]);
      assert.equal((await run()).outcome, 'failed');
      save(seed, [next, repeated]);
      const key = legacyCatalogClimbUuid({ id: repeated.id, angle: 40 });
      await db`UPDATE board_climb_aliases SET canonical_uuid=${catalogClimbUuid(example)} WHERE alias_uuid = ${key}`;
      assert.equal((await run(dry.daily!.digest)).outcome, 'failed');
      await db`DELETE FROM board_climb_aliases WHERE alias_uuid = ${key}`;
      assert.equal((await run()).outcome, 'failed');
      assert.ok(
        (await db`SELECT upstream_ascensionist_count AS c FROM board_climb_stats`).every((s) => Number(s.c) === 10),
      );
    });
  },
);

void test('repeated moves never authorize indirect redirects or reinsert missing stats', { skip }, async () => {
  const repeated = { ...example, id: 130, moves: 's~K1~|s~K1~|r~E10~|e~I18~' };
  const coOwner = { ...example, id: 140, configurations: [{ ...angle, repeats: 2 }] };
  const seed = [example, repeated, coOwner];
  const next = { ...example, configurations: [{ ...angle, repeats: 30 }] };
  await exercise(seed, seed, [next, repeated, coOwner], async ({ db, files, run }) => {
    files.save(files.catalogDir, [next, repeated, { ...coOwner, configurations: [{ ...angle, repeats: 40 }] }]);
    const winnerChange = await run();
    assert.equal(winnerChange.outcome, 'failed');
    assert.match(winnerChange.report.error!, /identity conflict/);
    files.save(files.catalogDir, [next, repeated, coOwner]);
    const uuid = catalogClimbUuid(example);
    const key = legacyCatalogClimbUuid({ id: coOwner.id, angle: 40 });
    // A redirected legacy row still exists as an unlisted alias destination.
    await db`INSERT INTO board_climbs (uuid,board_type,layout_id,name,is_listed)
      VALUES (${catalogClimbUuid(coOwner)}, 'moonboard',3,'Merged owner',false)`;
    await db`UPDATE board_climb_aliases SET canonical_uuid=${catalogClimbUuid(coOwner)} WHERE alias_uuid=${key}`;
    const indirect = await run();
    assert.equal(indirect.outcome, 'failed');
    assert.match(indirect.report.error!, /identity conflict/);
    await db`UPDATE board_climb_aliases SET canonical_uuid=${uuid} WHERE alias_uuid=${key}`;
    await db`DELETE FROM board_climb_stats WHERE climb_uuid=${uuid}`;
    const missing = await run();
    assert.equal(missing.outcome, 'failed');
    assert.match(missing.report.error!, /Missing catalog stats/);
  });
});

void describe('daily ownership and grade guards', dailyGuardTests);
