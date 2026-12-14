import assert from 'node:assert/strict';
import { catalogClimbUuid } from '../identity.js';
import { canonical, notesWith, sourceRow, useLogbookDatabase } from './logbook-database.js';

// Entries meeting ticks the climber already logged on the same climb, angle and
// day. A matched tick keeps every field the climber wrote and only moves its
// provenance; no tick stands for two entries, and a real repeat, or a send next
// to an attempt, becomes a tick of its own.

const { sql, dbTest, native, catalogue, importRecording, tickRows, receipts } = useLogbookDatabase();
const links = async () => (await receipts()).map(({ entry_id, tick_uuid }) => [entry_id, tick_uuid]);
/** What the climber wrote on a tick: everything but provenance and the sync stamp. */
const climberFields = async () =>
  (await tickRows()).map(({ origin: _origin, updated_at: _updatedAt, ...fields }) => fields);
const boardseshCount = async () =>
  (await sql!`SELECT boardsesh_ascensionist_count FROM board_climb_stats`)[0].boardsesh_ascensionist_count;

dbTest('a send meeting one existing flash links to it; the flash stays a flash, counted once', async () => {
  await native('native');
  const before = await climberFields();
  const { result, outcomes } = await importRecording([sourceRow(1, { tries: '2nd try' })]);
  assert.deepEqual(result, {
    count: 1,
    inserted: 0,
    claimed: 1,
    unresolvedProblemIds: [],
    notes: notesWith({ existing_tick_disagrees: 1 }),
  });
  assert.deepEqual(outcomes, [[]]);
  assert.deepEqual(await climberFields(), before);
  assert.deepEqual(
    (await tickRows()).map(({ origin }) => origin),
    ['moonboard_import'],
  );
  assert.deepEqual(await links(), [['1', 'native']]);
  // MoonBoard's own count already holds this ascent, so Boardsesh's does not add it.
  assert.equal(await boardseshCount(), 0);
  // A replay finds the receipt and leaves the tick alone.
  const stamped = await tickRows();
  assert.equal((await importRecording([sourceRow(1, { tries: '2nd try' })])).result.claimed, 0);
  assert.deepEqual(await tickRows(), stamped);
});

dbTest('a send with different attempts keeps the existing send as logged', async () => {
  await native('native', { status: 'send', attempts: 3 });
  const before = await climberFields();
  await importRecording([sourceRow(1, { tries: '2nd try' })]);
  assert.deepEqual(await climberFields(), before);
  assert.deepEqual(await links(), [['1', 'native']]);
});

for (const [entryTries, tickStatus] of [
  ['2nd try', 'attempt'],
  ['Project', 'flash'],
  ['Fail', 'send'],
] as const) {
  dbTest(`a ${entryTries} entry never links to a ${tickStatus} tick: it gets its own`, async () => {
    await native('native', { status: tickStatus, attempts: 1 });
    const before = await tickRows();
    const { result } = await importRecording([sourceRow(1, { tries: entryTries, userRating: 0 })]);
    assert.deepEqual([result.inserted, result.claimed], [1, 0]);
    assert.deepEqual(result.notes, notesWith({ existing_tick_other_kind: 1 }));
    assert.deepEqual(
      (await tickRows()).filter(({ uuid }) => uuid === 'native'),
      before,
    );
    const [[, ownTick]] = await links();
    assert.notEqual(ownTick, 'native');
    const own = (await tickRows()).find(({ uuid }) => uuid === ownTick);
    assert.equal(own?.status, entryTries === '2nd try' ? 'send' : 'attempt');
  });
}

for (const order of [
  [1, 2, 3],
  [3, 2, 1],
]) {
  dbTest(`repeated entries with one existing flash decide the same in order ${order.join(',')}`, async () => {
    await native('native');
    const rows = { 1: sourceRow(1, { tries: '2nd try' }), 2: sourceRow(2), 3: sourceRow(3) };
    const { result } = await importRecording(order.map((id) => rows[id as 1 | 2 | 3]));
    // Entry 2 agrees with the flash and claims it; 1 and 3 are repeats with ticks of their own.
    assert.deepEqual(result, {
      count: 3,
      inserted: 2,
      claimed: 1,
      unresolvedProblemIds: [],
      notes: notesWith({ repeated_entry_new_tick: 2 }),
    });
    const linked = await links();
    assert.equal(linked.find(([entry]) => entry === '2')?.[1], 'native');
    assert.equal(new Set(linked.map(([, tick]) => tick)).size, 3);
    const shapes = (await tickRows()).map(({ status, attempt_count }) => `${status} ${attempt_count}`);
    assert.deepEqual(
      shapes.sort((left, right) => left.localeCompare(right)),
      ['flash 1', 'flash 1', 'send 2'],
    );
    // A replay adds nothing.
    assert.equal((await importRecording(order.map((id) => rows[id as 1 | 2 | 3]))).result.inserted, 0);
    assert.equal((await tickRows()).length, 3);
  });

  dbTest(`two disagreeing entries on one disagreeing tick decide the same in order ${order.join(',')}`, async () => {
    await native('native', { status: 'send', attempts: 4 });
    const rows = { 1: sourceRow(1, { tries: '2nd try' }), 2: sourceRow(2, { tries: '3rd try' }), 3: sourceRow(3) };
    const { result } = await importRecording(order.map((id) => rows[id as 1 | 2 | 3]));
    // The lowest source id links; the other two are repeats with ticks of their own.
    assert.deepEqual(result.notes, notesWith({ existing_tick_disagrees: 1, repeated_entry_new_tick: 2 }));
    assert.deepEqual((await links())[0], ['1', 'native']);
    assert.equal(new Set((await links()).map(([, tick]) => tick)).size, 3);
  });
}

for (const order of [
  [1, 2],
  [2, 1],
]) {
  // order[0] is the send's (or flash's) source id, so both id assignments are tried.
  const [sendId, otherId] = order.map(String);
  dbTest(`a send and a project on two native attempts keep the send, send id ${sendId}`, async () => {
    await native('attempt-a', { status: 'attempt', attempts: 1 });
    await native('attempt-b', { status: 'attempt', attempts: 1 });
    const entries = [
      sourceRow(order[0], { tries: '2nd try' }),
      sourceRow(order[1], { tries: 'Project', attempts: 3, userRating: 0 }),
    ];
    const { result } = await importRecording(entries);
    // The project pairs with an attempt; the send never hides behind one.
    assert.deepEqual(result.notes, notesWith({ existing_tick_disagrees: 1, existing_tick_other_kind: 1 }));
    assert.deepEqual(
      (await links()).find(([entry]) => entry === otherId),
      [otherId, 'attempt-a'],
    );
    const ownSend = (await links()).find(([entry]) => entry === sendId)?.[1];
    assert.equal((await tickRows()).find(({ uuid }) => uuid === ownSend)?.status, 'send');
    assert.equal((await importRecording(entries)).result.inserted, 0);
    assert.equal((await tickRows()).length, 3);
  });

  dbTest(`a flash and a send on three native sends keep the flash, flash id ${sendId}`, async () => {
    for (const uuid of ['send-a', 'send-b', 'send-c']) {
      await native(uuid, { status: 'send', attempts: 1 });
    }
    const entries = [sourceRow(order[0]), sourceRow(order[1], { tries: '2nd try' })];
    const { result } = await importRecording(entries);
    // The two sends pair despite their attempts; the flash becomes its own tick.
    assert.deepEqual(result.notes, notesWith({ existing_tick_disagrees: 1, repeated_entry_new_tick: 1 }));
    assert.deepEqual(
      (await links()).find(([entry]) => entry === otherId),
      [otherId, 'send-a'],
    );
    const ownFlash = (await links()).find(([entry]) => entry === sendId)?.[1];
    assert.equal((await tickRows()).find(({ uuid }) => uuid === ownFlash)?.status, 'flash');
    assert.equal((await importRecording(entries)).result.inserted, 0);
    assert.equal((await tickRows()).length, 4);
  });
}

dbTest('a flash that waited for the catalogue still keeps its own tick on the retry', async () => {
  await native('send-a', { status: 'send', attempts: 2 });
  await native('send-b', { status: 'send', attempts: 2 });
  // Problem 999 is not catalogued yet; it is later found to be problem 42.
  const entries = [sourceRow(1, { tries: '2nd try' }), sourceRow(2, { itemId: 999 })];
  const first = await importRecording(entries);
  assert.deepEqual([first.result.claimed, first.result.unresolvedProblemIds], [1, [999]]);
  await sql!`INSERT INTO board_climb_aliases VALUES ('moonboard',${catalogClimbUuid({ id: 999 })},${canonical})`;
  const retry = await importRecording(entries);
  // The day holds two entries across both runs, so the flash never stands in
  // for the free send, as in the run that had both entries at once.
  assert.deepEqual(retry.result.notes, notesWith({ repeated_entry_new_tick: 1 }));
  assert.deepEqual([retry.result.inserted, retry.result.claimed, retry.result.unresolvedProblemIds], [1, 0, []]);
  const ownFlash = (await links()).find(([entry]) => entry === '2')?.[1];
  assert.equal((await tickRows()).find(({ uuid }) => uuid === ownFlash)?.status, 'flash');
  assert.deepEqual(
    (await tickRows()).filter(({ uuid }) => uuid === 'send-b').map(({ origin }) => origin),
    ['native'],
  );
  assert.equal((await importRecording(entries)).result.inserted, 0);
});

dbTest('a flash that arrives before its waiting send never stands in for the Boardsesh send', async () => {
  await native('send-a', { status: 'send', attempts: 2 });
  // Problem 999 is not catalogued yet; it is later found to be problem 42.
  const entries = [sourceRow(1), sourceRow(2, { itemId: 999, tries: '2nd try' })];
  const first = await importRecording(entries);
  // The send may still join the flash's day, so the flash is not decided as a
  // single entry: it gets its own tick and leaves the Boardsesh send free.
  assert.deepEqual(first.result.notes, notesWith({ catalogue_gap: 1, repeated_entry_new_tick: 1 }));
  assert.deepEqual([first.result.inserted, first.result.claimed, first.result.unresolvedProblemIds], [1, 0, [999]]);
  await sql!`INSERT INTO board_climb_aliases VALUES ('moonboard',${catalogClimbUuid({ id: 999 })},${canonical})`;
  const retry = await importRecording(entries);
  assert.deepEqual([retry.result.inserted, retry.result.claimed, retry.result.unresolvedProblemIds], [0, 1, []]);
  // One flash and one send, as in the run that had both entries at once.
  const ownFlash = (await links()).find(([entry]) => entry === '1')?.[1];
  assert.equal((await tickRows()).find(({ uuid }) => uuid === ownFlash)?.status, 'flash');
  assert.deepEqual(
    (await links()).find(([entry]) => entry === '2'),
    ['2', 'send-a'],
  );
  assert.equal((await tickRows()).length, 2);
  assert.equal((await importRecording(entries)).result.inserted, 0);
});

dbTest('a waiting entry on another climb leaves the Boardsesh send unclaimed: the known trade-off', async () => {
  await native('send-a', { status: 'send', attempts: 2 });
  // Problem 999 is not catalogued yet; it is later found to be a climb of its own.
  const entries = [sourceRow(1), sourceRow(2, { itemId: 999, tries: '2nd try' })];
  const first = await importRecording(entries);
  // 999 might be problem 42, so the flash is not decided as a single entry.
  assert.deepEqual([first.result.inserted, first.result.claimed, first.result.unresolvedProblemIds], [1, 0, [999]]);
  await catalogue(999);
  const retry = await importRecording(entries);
  assert.deepEqual([retry.result.inserted, retry.result.claimed, retry.result.unresolvedProblemIds], [1, 0, []]);
  // A single run would link the flash to the Boardsesh send (two ticks). The
  // flash is already receipted, so the retry never revisits it: the send stays
  // a native tick of its own, a stray tick the climber can delete, where the
  // other order would have hidden the flash for good.
  assert.deepEqual(
    (await tickRows()).filter(({ uuid }) => uuid === 'send-a').map(({ origin }) => origin),
    ['native'],
  );
  const ownFlash = (await links()).find(([entry]) => entry === '1')?.[1];
  assert.equal((await tickRows()).find(({ uuid }) => uuid === ownFlash)?.status, 'flash');
  assert.equal((await tickRows()).length, 3);
  assert.equal((await importRecording(entries)).result.inserted, 0);
});

const attemptTotals = async () =>
  (await tickRows())
    .filter(({ status }) => status === 'attempt')
    .map(({ attempt_count }) => attempt_count)
    .sort((left, right) => left - right);

for (const aliasFirst of [true, false]) {
  dbTest(`a waiting exact match keeps its tick for the retry, alias first: ${aliasFirst}`, async () => {
    await native('native', { status: 'attempt', attempts: 1 });
    // Problem 999 is not catalogued yet; it is later found to be problem 42.
    const entries = [
      sourceRow(1, { tries: 'Project', attempts: 5, userRating: 0 }),
      sourceRow(2, { itemId: 999, tries: 'Project', attempts: 1, userRating: 0 }),
    ];
    const alias = () =>
      sql!`INSERT INTO board_climb_aliases VALUES ('moonboard',${catalogClimbUuid({ id: 999 })},${canonical})`;
    if (aliasFirst) {
      await alias();
    } else {
      const first = await importRecording(entries);
      // The ×5 does not take the native ×1 that the waiting ×1 matches exactly.
      assert.deepEqual([first.result.inserted, first.result.claimed], [1, 0]);
      await alias();
    }
    await importRecording(entries);
    // Both runs record the same six attempts.
    assert.deepEqual(await attemptTotals(), [1, 5]);
    assert.deepEqual(
      (await links()).find(([entry]) => entry === '2'),
      ['2', 'native'],
    );
    assert.equal((await importRecording(entries)).result.inserted, 0);
  });

  dbTest(`a waiting exact match takes its tick in source order, alias first: ${aliasFirst}`, async () => {
    await native('native-5', { status: 'attempt', attempts: 5 });
    await native('native-3', { status: 'attempt', attempts: 3 });
    // Problem 999 is not catalogued yet; it is later found to be problem 42.
    const entries = [
      sourceRow(1, { itemId: 999, tries: 'Project', attempts: 5, userRating: 0 }),
      sourceRow(2, { tries: 'Project', attempts: 1, userRating: 0 }),
      sourceRow(3, { tries: 'Project', attempts: 5, userRating: 0 }),
    ];
    const alias = () =>
      sql!`INSERT INTO board_climb_aliases VALUES ('moonboard',${catalogClimbUuid({ id: 999 })},${canonical})`;
    if (!aliasFirst) {
      // The lower-id waiting ×5 holds the native ×5, then hands it to entry 3,
      // which matches it exactly; entry 2 links to the native ×3.
      const first = await importRecording(entries);
      assert.deepEqual([first.result.inserted, first.result.claimed], [0, 2]);
    }
    await alias();
    await importRecording(entries);
    // Thirteen attempts either way: one native ×5 is claimed, entry 2 links to
    // ×3 and the other ×5 is new (entry 1's when the alias came first, else the retry's).
    assert.deepEqual(await attemptTotals(), [3, 5, 5]);
    assert.equal((await importRecording(entries)).result.inserted, 0);
  });

  dbTest(`a lone waiting flash hands its exact tick to the pending flash, aliased: ${aliasFirst}`, async () => {
    await native('native');
    const before = (await climberFields())[0];
    // Problem 999 has no catalogue climb yet; it turns out to be problem 42 or a climb of its own.
    const entries = [sourceRow(1, { itemId: 999 }), sourceRow(2)];
    const first = await importRecording(entries);
    assert.deepEqual([first.result.inserted, first.result.claimed, first.result.unresolvedProblemIds], [0, 1, [999]]);
    assert.deepEqual(await links(), [['2', 'native']]);
    if (aliasFirst) {
      await sql!`INSERT INTO board_climb_aliases VALUES ('moonboard',${catalogClimbUuid({ id: 999 })},${canonical})`;
    } else {
      await catalogue(999);
    }
    const retry = await importRecording(entries);
    assert.deepEqual([retry.result.inserted, retry.result.claimed], [1, 0]);
    // The native flash keeps what the climber wrote, and climb 42 shows two
    // flashes only when 999 is that climb, as a single run would.
    assert.deepEqual(
      (await climberFields()).find(({ uuid }) => uuid === 'native'),
      before,
    );
    const flashesOn42 = (await tickRows()).filter(({ climb_uuid }) => climb_uuid === canonical);
    assert.equal(flashesOn42.length, aliasFirst ? 2 : 1);
    assert.equal((await importRecording(entries)).result.inserted, 0);
  });

  dbTest(`a gap on another layout never splits a send from its flash, catalogued first: ${aliasFirst}`, async () => {
    await native('native', { status: 'flash', attempts: 1 });
    // Setup 15 is layout 4, so the Project can never share problem 42's day.
    const entries = [
      sourceRow(1, { tries: '2nd try' }),
      sourceRow(2, { itemId: 999, setup: 15, tries: 'Project', attempts: 2, userRating: 0 }),
    ];
    const placeOn4 = async () => {
      const uuid = catalogClimbUuid({ id: 999 });
      await sql!`INSERT INTO board_climbs(board_type,uuid,layout_id) VALUES ('moonboard',${uuid},4)`;
      await sql!`INSERT INTO board_climb_stats(board_type,climb_uuid,angle) VALUES ('moonboard',${uuid},40)`;
      await sql!`INSERT INTO board_climb_aliases VALUES ('moonboard',${uuid},${uuid})`;
    };
    if (aliasFirst) {
      await placeOn4();
    } else {
      const first = await importRecording(entries);
      assert.deepEqual([first.result.inserted, first.result.claimed, first.result.unresolvedProblemIds], [0, 1, [999]]);
      await placeOn4();
    }
    await importRecording(entries);
    // The send links to the flash in both runs: one flash and the Project.
    assert.deepEqual(
      (await links()).find(([entry]) => entry === '1'),
      ['1', 'native'],
    );
    assert.equal((await tickRows()).length, 2);
  });
}

dbTest('a waiting entry aliased to a climb on another layout leaves the single entry free to link', async () => {
  await native('native', { status: 'flash', attempts: 1 });
  // 999 points at problem 42 (layout 2) but was logged on setup 15 (layout 4).
  await sql!`INSERT INTO board_climb_aliases VALUES ('moonboard',${catalogClimbUuid({ id: 999 })},${canonical})`;
  const entries = [sourceRow(1, { tries: '2nd try' }), sourceRow(2, { itemId: 999, setup: 15, tries: 'Project' })];
  const { result } = await importRecording(entries);
  assert.deepEqual([result.inserted, result.claimed, result.unresolvedProblemIds], [0, 1, [999]]);
  assert.deepEqual(await links(), [['1', 'native']]);
});

dbTest('several disagreeing ticks: the entry links to the lowest uuid and the rest stay', async () => {
  await native('b-native', { status: 'send', attempts: 2 });
  await native('a-native', { status: 'send', attempts: 3 });
  const before = await tickRows();
  await importRecording([sourceRow(1)]);
  assert.deepEqual(await links(), [['1', 'a-native']]);
  assert.deepEqual(
    (await tickRows()).filter(({ uuid }) => uuid === 'b-native'),
    before.filter(({ uuid }) => uuid === 'b-native'),
  );
});

dbTest('a tick that agrees is preferred over a lower-uuid one that does not', async () => {
  await native('a-native', { status: 'send', attempts: 3 });
  await native('b-native');
  await importRecording([sourceRow(1)]);
  assert.deepEqual(await links(), [['1', 'b-native']]);
  assert.deepEqual(
    (await tickRows()).map(({ uuid, origin }) => [uuid, origin]),
    [
      ['a-native', 'native'],
      ['b-native', 'moonboard_import'],
    ],
  );
});

dbTest('another climber’s ticks on the same climb and day are never matched or changed', async () => {
  await sql!`INSERT INTO users VALUES ('second','Second Climber')`;
  await native('second-native', { userId: 'second' });
  const theirs = await tickRows();
  const { result } = await importRecording([sourceRow(1)]);
  assert.deepEqual([result.inserted, result.claimed], [1, 0]);
  assert.deepEqual(
    (await tickRows()).filter(({ user_id }) => user_id === 'second'),
    theirs,
  );
  assert.deepEqual(
    (await receipts()).map(({ user_id }) => user_id),
    ['user'],
  );
});
