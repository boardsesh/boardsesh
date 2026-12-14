import assert from 'node:assert/strict';
import { notesWith, sourceRow, useLogbookDatabase } from './logbook-database.js';

// Entries meeting ticks the climber already logged on the same climb, angle and
// day. Their own ticks are never changed beyond a claim's provenance label, no
// tick stands for two entries, and a real repeat becomes a tick of its own.

const { sql, dbTest, native, importRecording, tickRows, receipts } = useLogbookDatabase();
const links = async () => (await receipts()).map(({ entry_id, tick_uuid }) => [entry_id, tick_uuid]);
const sendIn = (attempts: number) => (attempts === 2 ? '2nd try' : '3rd try');

dbTest('a send meeting one existing flash links to it, and the flash stays a flash', async () => {
  await native('native');
  const before = await tickRows();
  const { result, outcomes } = await importRecording([sourceRow(1, { tries: '2nd try' })]);
  assert.deepEqual(result, {
    count: 1,
    inserted: 0,
    claimed: 1,
    unresolvedProblemIds: [],
    notes: notesWith({ existing_tick_disagrees: 1 }),
  });
  assert.deepEqual(outcomes, [[]]);
  assert.deepEqual(await tickRows(), before);
  assert.deepEqual(await links(), [['1', 'native']]);
  // A replay finds the receipt and leaves the tick alone.
  assert.deepEqual((await importRecording([sourceRow(1, { tries: '2nd try' })])).result.claimed, 0);
  assert.deepEqual(await tickRows(), before);
});

dbTest('a send with different attempts keeps the existing send as logged', async () => {
  await native('native', { status: 'send', attempts: 3 });
  const before = await tickRows();
  await importRecording([sourceRow(1, { tries: sendIn(2) })]);
  assert.deepEqual(await tickRows(), before);
  assert.deepEqual(await links(), [['1', 'native']]);
});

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
}

dbTest('several disagreeing ticks: the entry links to the lowest uuid and the rest stay', async () => {
  await native('b-native', { status: 'send', attempts: 2 });
  await native('a-native', { status: 'send', attempts: 3 });
  const before = await tickRows();
  await importRecording([sourceRow(1)]);
  assert.deepEqual(await tickRows(), before);
  assert.deepEqual(await links(), [['1', 'a-native']]);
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
