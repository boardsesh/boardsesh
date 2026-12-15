import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fingerprintFromHolds } from '../moonboard-2024-helpers.js';
import { captures, exercise, logger } from './daily-fixture.js';
import { BOARD_FILE } from './catalog-fixture.js';
import {
  catalogClimbUuid,
  holdsToFrames,
  legacyCatalogClimbUuid,
  parseMovesString,
  type MoonBoardCatalogProblem,
} from '../catalog-helpers.js';
import { MOONBOARD_CATALOG_DAILY_VERSION, runMoonBoardCatalogImport } from '../index.js';

const skip = !process.env.MIGRATION_REPLAY_DB_URL;
const example = BOARD_FILE.problems[0];
const angle = example.configurations![0];
const second = { ...example, id: 120, moves: 's~J2~|r~D9~|e~H17~' };
const gone = { ...example, dateDeleted: '2026-06-01T00:00:00Z' };
const none = { climbs: 0, stats: 0, holds: 0, aliases: 0, unlisted: 0 };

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
    assert.equal(MOONBOARD_CATALOG_DAILY_VERSION, 2);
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
    files.save(files.catalogDir, [gone]);
    const absent = await run();
    assert.equal(absent.outcome, 'completed', absent.report.error);
    assert.deepEqual(absent.daily!.written, none);
    assert.equal(absent.daily!.unresolvedWithdrawals, 1);
    assert.equal((await run(absent.daily!.digest)).outcome, 'failed');
    files.save(files.catalogDir, [gone, { ...twin, dateDeleted: gone.dateDeleted }]);
    const both = await run();
    const live = await run(both.daily!.digest);
    assert.deepEqual(live.daily!.written, { ...none, unlisted: 1 });
    assert.deepEqual(live.daily!.unlistedClimbUuids, [catalogClimbUuid(example)]);
    const rows = await db`SELECT uuid,is_listed FROM board_climbs`;
    assert.equal(rows.length, 2);
    assert.equal(rows.find((r) => r.uuid === catalogClimbUuid(example))!.is_listed, false);
    assert.equal(rows.find((r) => r.uuid === catalogClimbUuid(second))!.is_listed, true);
    assert.deepEqual((await run()).daily!.written, none);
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

void test('protect an unmappable or missing owner with only a canonical UUID', { skip }, async () => {
  const twin = { ...example, id: 910002 };
  const withdrawnTwin = { ...twin, dateDeleted: gone.dateDeleted };
  const seed = [example, twin];
  await exercise(seed, seed, [{ ...example, moves: '' }, withdrawnTwin], async ({ db, files, run }) => {
    const legacy = legacyCatalogClimbUuid({ id: example.id, angle: 40 });
    await db`DELETE FROM board_climb_aliases WHERE alias_uuid = ${legacy}`;
    const unusable = await run();
    assert.equal(unusable.outcome, 'completed', unusable.report.error);
    assert.equal(unusable.daily!.unresolvedWithdrawals, 1);
    assert.deepEqual(unusable.daily!.written, none);

    await db`DELETE FROM board_climb_aliases WHERE alias_uuid = ${catalogClimbUuid(example)}`;
    files.save(files.catalogDir, [withdrawnTwin]);
    const absent = await run();
    assert.equal(absent.outcome, 'completed', absent.report.error);
    assert.equal(absent.daily!.unresolvedWithdrawals, 1);
    assert.deepEqual(absent.daily!.written, none);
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

void test('a missing solo owner only blocks a new co-owner', { skip }, async () => {
  await exercise([example], [example], [second], async ({ db, files, run }) => {
    await db`DELETE FROM board_climb_aliases`;
    assert.equal((await run()).daily!.unresolvedWithdrawals, 0);
    files.save(files.catalogDir, [{ ...example, id: 910002 }]);
    assert.equal((await run()).daily!.unresolvedWithdrawals, 1);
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
