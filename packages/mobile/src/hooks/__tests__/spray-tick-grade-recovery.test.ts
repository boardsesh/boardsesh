import { expect, it, vi } from 'vitest';
import { db } from './offline-mutation-fixture';
import { getDeadLetters, peekPending, processMutation, runMigrations, stampLocalUserId } from '@boardsesh/offline-sync';
import { setWriteFault } from '../../offline/dev/write-fault-injection';
import { updateTickLocal } from '../../offline/update-tick-local';
import { writeTickLocal, type SaveTickInput } from '../use-offline-mutations';

vi.mock('expo-crypto', () => ({ randomUUID: () => crypto.randomUUID() }));

const original = {
  uuid: 'tick',
  boardType: 'spray',
  climbUuid: 'climb',
  angle: 40,
  status: 'send',
  isMirror: true,
  attemptCount: 3,
  isBenchmark: false,
  climbedAt: '2026-11-02T09:00:00Z',
  comment: 'Heel first',
  sessionId: 'session',
  quality: 4,
  qualityEdited: true,
  difficulty: null,
  difficultyEdited: true,
  opinionAt: '2026-11-02T09:03:00Z',
} satisfies SaveTickInput;
const correction = {
  opinionAngle: 40,
  difficultyEdited: true,
  difficulty: 21,
  opinionAt: '2026-11-02T09:04:00Z',
  quality: 4,
  qualityEdited: false,
};

async function reject(reason = 'SPRAY_CLIMB_GRADE_REQUIRED') {
  const [first] = await peekPending(db);
  await db.runAsync(
    "UPDATE pending_mutations SET status = 'dead_letter', retry_count = 2, last_error = ? WHERE id = ?",
    [reason, first.id],
  );
  return first;
}

async function seed() {
  await stampLocalUserId(db, 'owner');
  await writeTickLocal(db, original, original.uuid);
}

it('corrects the same save, preserving its key, session, stars, delivery evidence and note', async () => {
  await seed();
  const rejected = await reject();
  await runMigrations(db);
  const edited = await updateTickLocal(db, 'owner', { uuid: 'tick', input: correction });
  expect(edited).toMatchObject({
    status: 'send',
    difficulty: 21,
    currentOpinion: {
      difficulty: 21,
      quality: 4,
      ratingUpdatedAt: original.opinionAt,
      difficultyUpdatedAt: correction.opinionAt,
    },
  });
  const [queued] = await peekPending(db);
  expect(queued).toEqual(expect.objectContaining({ ...rejected, payload: expect.any(String) }));
  expect(await db.getAllAsync('SELECT id FROM pending_mutations')).toEqual([{ id: rejected.id }]);
  expect(await db.getFirstAsync('SELECT recovered, state FROM offline_write_delivery_journal')).toEqual({
    recovered: 1,
    state: 'pending',
  });
  const fetch = vi.fn().mockResolvedValue({});
  await processMutation(queued, fetch);
  expect(fetch).toHaveBeenCalledWith(
    expect.stringContaining('mutation SaveTick'),
    {
      input: { ...original, difficulty: 21, opinionAt: correction.opinionAt, qualityOpinionAt: original.opinionAt },
    },
    { offlineWriteDeliveryId: rejected.delivery_id },
  );
});

it('preserves stars across repeated grade corrections until an explicit rerating', async () => {
  await seed();
  for (const opinionAt of ['2026-11-02T09:05:00Z', '2026-11-02T09:06:00Z']) {
    await reject();
    await updateTickLocal(db, 'owner', { uuid: 'tick', input: { ...correction, opinionAt } });
    const [queued] = await peekPending(db);
    expect(JSON.parse(queued.payload)).toMatchObject({ opinionAt, qualityOpinionAt: original.opinionAt });
  }
  await reject();
  const opinionAt = '2026-11-02T09:07:00Z';
  await updateTickLocal(db, 'owner', {
    uuid: 'tick',
    input: { ...correction, quality: 5, qualityEdited: true, opinionAt },
  });
  const [queued] = await peekPending(db);
  expect(JSON.parse(queued.payload)).toMatchObject({ opinionAt, quality: 5, qualityEdited: true });
  expect(JSON.parse(queued.payload)).not.toHaveProperty('qualityOpinionAt');
});

it('does not append another edit if a lock error surfaces after the correction committed', async () => {
  await seed();
  await reject();
  setWriteFault('commit-then-throw', 1);
  await updateTickLocal(db, 'owner', { uuid: 'tick', input: correction });
  expect(await db.getAllAsync('SELECT operation,status FROM pending_mutations')).toEqual([
    { operation: 'create', status: 'pending' },
  ]);
});

it('repairs a rejected conversion via its other twin and preserves the original vote and target', async () => {
  await stampLocalUserId(db, 'owner');
  await db.execAsync(`INSERT INTO boardsesh_ticks
    (uuid, user_id, board_type, climb_uuid, angle, status, attempt_count, climbed_at)
    VALUES ('tick','owner','spray','climb',40,'attempt',2,'2026-11-02T09:00:00Z'),
           ('twin','owner','spray','climb',40,'attempt',2,'2026-11-02T09:00:00Z');
     UPDATE boardsesh_ticks SET mutation_group_uuid='tick'`);
  await updateTickLocal(db, 'owner', {
    uuid: 'tick',
    input: {
      status: 'send',
      quality: 4,
      qualityEdited: true,
      difficultyEdited: false,
      comment: 'Nice',
      opinionAt: original.opinionAt,
    },
  });
  const rejected = await reject();
  await updateTickLocal(db, 'owner', { uuid: 'twin', input: { ...correction, comment: 'Got it' } });
  const [queued] = await peekPending(db);
  expect(queued).toMatchObject({ id: rejected.id, operation: 'update', idempotency_key: rejected.idempotency_key });
  expect(await db.getAllAsync('SELECT status, difficulty FROM boardsesh_ticks')).toEqual([
    { status: 'send', difficulty: 21 },
    { status: 'send', difficulty: 21 },
  ]);
  const fetch = vi.fn().mockResolvedValue({});
  await processMutation(queued, fetch);
  expect(fetch).toHaveBeenCalledWith(
    expect.stringContaining('mutation UpdateTick'),
    {
      uuid: 'tick',
      input: {
        ...correction,
        opinionAngle: 40,
        qualityEdited: true,
        status: 'send',
        comment: 'Got it',
        qualityOpinionAt: original.opinionAt,
      },
    },
    { offlineWriteDeliveryId: rejected.delivery_id },
  );
});

it('unblocks the send ahead of intervening edits and leaves them in order', async () => {
  await seed();
  await updateTickLocal(db, 'owner', { uuid: 'tick', input: { comment: 'Revised' } });
  await updateTickLocal(db, 'owner', { uuid: 'tick', input: { attemptCount: 5 } });
  await reject();
  await updateTickLocal(db, 'owner', { uuid: 'tick', input: correction });
  const [queued] = await peekPending(db);
  expect(JSON.parse(queued.payload)).toMatchObject({
    difficulty: 21,
    difficultyEdited: true,
    comment: 'Heel first',
    qualityOpinionAt: original.opinionAt,
  });
  const rows = await db.getAllAsync<{ idempotency_key: string; depends_on_key: string | null }>(
    'SELECT idempotency_key, depends_on_key FROM pending_mutations ORDER BY id',
  );
  expect(rows.map((row) => row.depends_on_key)).toEqual([
    null,
    'tick',
    rows[1].idempotency_key,
    rows[2].idempotency_key,
  ]);
  expect(await db.getFirstAsync('SELECT comment,attempt_count,difficulty FROM boardsesh_ticks')).toEqual({
    comment: 'Revised',
    attempt_count: 5,
    difficulty: 21,
  });
});

it('rejects blank edits and untouched historical grades without changing the local tick or queue', async () => {
  await seed();
  await reject();
  for (const difficulty of [null, 20]) {
    await expect(
      updateTickLocal(db, 'owner', {
        uuid: 'tick',
        input: { difficulty, difficultyEdited: false, comment: 'Not saved' },
      }),
    ).rejects.toMatchObject({ extensions: { code: 'BAD_USER_INPUT', reason: 'SPRAY_CLIMB_GRADE_REQUIRED' } });
  }
  expect(await db.getFirstAsync('SELECT comment,difficulty FROM boardsesh_ticks')).toEqual({
    comment: 'Heel first',
    difficulty: null,
  });
  expect(await db.getAllAsync('SELECT status FROM pending_mutations')).toEqual([{ status: 'dead_letter' }]);
});

it('will not repair a different rejection or an edit across accounts', async () => {
  await seed();
  await reject('unrelated');
  await expect(updateTickLocal(db, 'owner', { uuid: 'tick', input: correction })).rejects.toThrow(
    'Retry the rejected tick',
  );
  expect(await db.getAllAsync('SELECT id FROM pending_mutations')).toHaveLength(1);
  expect(await peekPending(db)).toEqual([]);
  expect(await getDeadLetters(db)).toMatchObject([{ last_error: 'unrelated' }]);
  await db.runAsync(
    "UPDATE pending_mutations SET last_error = 'SPRAY_CLIMB_GRADE_REQUIRED' WHERE status = 'dead_letter'",
  );
  await expect(updateTickLocal(db, 'other', { uuid: 'tick', input: correction })).rejects.toThrow('Account changed');
  expect(await peekPending(db)).toEqual([]);
});
