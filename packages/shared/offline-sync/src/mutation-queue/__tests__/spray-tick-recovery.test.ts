import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runMigrations } from '../../db/migrations';
import { stampLocalUserId } from '../../sync/local-user-owner';
import { createTestDatabase, type TestSqliteDb } from '../../testing/sqlite-test-db';
import { drainMutationQueue, __resetDrainerStateForTests } from '../drainer';
import { enqueue, getDeadLetters, getPendingCount, peekPending, discardDeadLetter, retryDeadLetter } from '../queue';
import { isSprayFirstSendGradeRequired, SPRAY_GRADE_REQUIRED } from '../error-classification';
import { processMutation } from '../handlers';
import { repairRejectedSprayTick } from '../spray-tick-recovery';

const rejected = { extensions: { code: 'BAD_USER_INPUT', reason: SPRAY_GRADE_REQUIRED } };
const error = Object.assign(new Error('Choose a grade'), { response: { status: 200, errors: [rejected] } });
const original = { boardType: 'spray', climbUuid: 'climb', angle: 40, status: 'send', difficulty: null };
const grade = { angle: 40, difficulty: 21, difficultyEdited: true, opinionAt: '2026-11-02T09:03:00Z' };
const client = { invalidateQueries: vi.fn() };
const options = {
  getSignedInUserId: async () => 'owner',
  isOnline: () => true,
  onMutationDeadLettered: vi.fn(),
};

let db: TestSqliteDb;
beforeEach(async () => {
  vi.clearAllMocks();
  __resetDrainerStateForTests();
  db = createTestDatabase();
  await runMigrations(db);
  await stampLocalUserId(db, 'owner');
});
afterEach(() => {
  db.close();
  __resetDrainerStateForTests();
});

it('recovers an outbox-only send after the first grade rejection without overwriting later edits', async () => {
  await enqueue(
    db,
    'boardsesh_ticks',
    'create',
    { ...original, uuid: 'tick', quality: 4, comment: 'Heel hook', isMirror: true },
    'tick',
  );
  await drainMutationQueue(db, client, vi.fn().mockRejectedValue(error), options);
  expect(await db.getFirstAsync('SELECT uuid,user_id,quality,comment,is_mirror FROM boardsesh_ticks')).toEqual({
    uuid: 'tick',
    user_id: 'owner',
    quality: 4,
    comment: 'Heel hook',
    is_mirror: 1,
  });
  await db.runAsync("UPDATE boardsesh_ticks SET comment='Later note'");
  await db.withExclusiveTransactionAsync(async (txn) => {
    expect(await repairRejectedSprayTick(txn, 'tick', 'tick', grade)).toBe(true);
  });
  await drainMutationQueue(db, client, vi.fn().mockRejectedValue(error), options);
  expect(await db.getFirstAsync('SELECT comment FROM boardsesh_ticks')).toEqual({ comment: 'Later note' });
});

it.each(['create', 'update'] as const)(
  'stores the exact grade rejection and retries the same %s',
  async (operation) => {
    const key = operation === 'create' ? 'tick' : 'tick:update:key';
    await enqueue(
      db,
      'boardsesh_ticks',
      operation,
      { ...original, uuid: 'tick' },
      key,
      operation === 'update' ? { entityKey: 'tick' } : {},
    );
    const [queued] = await peekPending(db);
    const fetch = vi.fn().mockRejectedValueOnce(error).mockResolvedValue({});
    await drainMutationQueue(db, client, fetch, options);
    expect(await getDeadLetters(db)).toMatchObject([{ id: queued.id, last_error: SPRAY_GRADE_REQUIRED }]);
    expect(options.onMutationDeadLettered).toHaveBeenCalledOnce();
    await db.withExclusiveTransactionAsync(async (txn) => {
      expect(await repairRejectedSprayTick(txn, 'tick', key, grade)).toBe(true);
    });
    expect(await peekPending(db)).toMatchObject([{ id: queued.id, idempotency_key: key, operation }]);
    await drainMutationQueue(db, client, fetch, options);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[1][0]).toEqual(fetch.mock.calls[0][0]);
    expect(fetch.mock.calls[1][1]).toEqual(
      operation === 'create'
        ? { input: { ...original, uuid: 'tick', ...grade } }
        : { uuid: 'tick', input: { ...grade, status: 'send' } },
    );
    expect(await getDeadLetters(db)).toEqual([]);
    expect(await getPendingCount(db)).toBe(0);
  },
);

async function queueCorrection() {
  await enqueue(db, 'boardsesh_ticks', 'update', { uuid: 'tick', ...original, comment: 'Better beta' }, 'note', {
    entityKey: 'tick',
    dependsOnKey: 'tick',
  });
  await enqueue(db, 'boardsesh_ticks', 'update', { uuid: 'tick', ...original, ...grade }, 'grade', {
    entityKey: 'tick',
    dependsOnKey: 'note',
  });
}

it('honours a correction made while sending, even behind a note', async () => {
  await enqueue(db, 'boardsesh_ticks', 'create', original, 'tick');
  const fetch = vi
    .fn()
    .mockImplementationOnce(async () => {
      await queueCorrection();
      throw error;
    })
    .mockResolvedValue({});
  await drainMutationQueue(db, client, fetch, options);
  expect(fetch.mock.calls.map(([, variables]) => variables)).toEqual([
    { input: { ...original, uuid: 'tick' } },
    { input: { ...original, uuid: 'tick', ...grade } },
    { uuid: 'tick', input: { status: 'send', angle: 40, comment: 'Better beta', difficulty: null } },
    { uuid: 'tick', input: { status: 'send', ...grade } },
  ]);
  expect(options.onMutationDeadLettered).not.toHaveBeenCalled();
  expect(await getPendingCount(db)).toBe(0);
});

it('stops if the server rejects the corrected grade too', async () => {
  await enqueue(db, 'boardsesh_ticks', 'create', original, 'tick');
  await queueCorrection();
  const fetch = vi.fn().mockRejectedValue(error);
  await drainMutationQueue(db, client, fetch, options);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(await getDeadLetters(db)).toMatchObject([{ idempotency_key: 'tick', last_error: SPRAY_GRADE_REQUIRED }]);
  expect(options.onMutationDeadLettered).toHaveBeenCalledOnce();
});

it('does not combine unrelated error entries or treat server prose as a grade rejection', async () => {
  const unrelated = Object.assign(new Error('Another problem'), {
    response: {
      errors: [
        { extensions: { code: 'BAD_USER_INPUT' } },
        { extensions: { code: 'UNRELATED', reason: SPRAY_GRADE_REQUIRED } },
      ],
    },
  });
  expect(isSprayFirstSendGradeRequired(unrelated)).toBe(false);
  expect(isSprayFirstSendGradeRequired({ cause: error })).toBe(true);
  await enqueue(db, 'boardsesh_ticks', 'create', original, 'tick');
  await queueCorrection();
  const fetch = vi.fn().mockRejectedValue(unrelated);
  await drainMutationQueue(db, client, fetch, options);
  expect(fetch).toHaveBeenCalledOnce();
  expect(await getDeadLetters(db)).toMatchObject([
    { last_error: 'Another problem' },
    { last_error: 'BLOCKED_TICK_EDIT' },
    { last_error: 'BLOCKED_TICK_EDIT' },
  ]);
});

it('recovers an outbox-only send after the first grade rejection without overwriting later edits', async () => {
  await enqueue(
    db,
    'boardsesh_ticks',
    'create',
    { ...original, uuid: 'tick', quality: 4, comment: 'Heel hook', isMirror: true },
    'tick',
  );
  await drainMutationQueue(db, client, vi.fn().mockRejectedValue(error), options);
  expect(await db.getFirstAsync('SELECT uuid,user_id,quality,comment,is_mirror FROM boardsesh_ticks')).toEqual({
    uuid: 'tick',
    user_id: 'owner',
    quality: 4,
    comment: 'Heel hook',
    is_mirror: 1,
  });
  await db.runAsync("UPDATE boardsesh_ticks SET comment='Later note'");
  await db.withExclusiveTransactionAsync(async (txn) => {
    expect(await repairRejectedSprayTick(txn, 'tick', 'tick', grade)).toBe(true);
  });
  await drainMutationQueue(db, client, vi.fn().mockRejectedValue(error), options);
  expect(await db.getFirstAsync('SELECT comment FROM boardsesh_ticks')).toEqual({ comment: 'Later note' });
});

it.each(['create', 'update'] as const)(
  'preserves historical stars on %s against an older backend',
  async (operation) => {
    const input = { ...original, ...grade, quality: 4, qualityEdited: true, qualityOpinionAt: '2026-11-02T09:00:00Z' };
    await enqueue(db, 'boardsesh_ticks', operation, { ...input, uuid: 'tick' }, 'tick');
    const [queued] = await peekPending(db);
    const unknownField = { message: 'Field "qualityOpinionAt" is not defined' };
    const fetch = vi
      .fn()
      .mockRejectedValueOnce({ response: { errors: [unknownField] } })
      .mockResolvedValue({});
    await processMutation(queued, fetch);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[0][1].input).toMatchObject({
      qualityOpinionAt: input.qualityOpinionAt,
      qualityEdited: true,
    });
    const retried = fetch.mock.calls[1][1].input;
    expect(retried).not.toHaveProperty('qualityOpinionAt');
    expect(retried).toMatchObject({ ...grade, quality: 4, qualityEdited: false });
  },
);

async function queueTickEdits() {
  for (const [index, difficulty] of [17, 20, 22].entries()) {
    await enqueue(
      db,
      'boardsesh_ticks',
      'update',
      { uuid: 'existing', boardType: 'kilter', climbUuid: 'climb', angle: 40, difficulty, difficultyEdited: true },
      'edit-' + index,
      { entityKey: 'existing', dependsOnKey: index ? 'edit-' + (index - 1) : undefined },
    );
  }
}

it('acknowledges each edit of a deleted tick without delaying the next send', async () => {
  await queueTickEdits();
  await enqueue(db, 'boardsesh_ticks', 'create', original, 'another');
  const fetch = vi.fn(async (query: string) => {
    if (query.includes('UpdateTick')) {
      throw { response: { status: 200, errors: [{ extensions: { code: 'TICK_NOT_FOUND' } }] } };
    }
    return {};
  });
  await drainMutationQueue(db, client, fetch as Parameters<typeof drainMutationQueue>[2], options);
  expect(fetch).toHaveBeenCalledTimes(4);
  expect(await getDeadLetters(db)).toEqual([]);
  expect(await getPendingCount(db)).toBe(0);
});

it.each(['retry', 'discard'])(
  'parks the entire rejected edit chain for %s, with no pending opinion',
  async (action) => {
    await queueTickEdits();
    const fetch = vi
      .fn()
      .mockRejectedValue({ response: { status: 200, errors: [{ extensions: { code: 'BAD_USER_INPUT' } }] } });
    await drainMutationQueue(db, client, fetch, options);
    expect(fetch).toHaveBeenCalledOnce();
    expect(await getPendingCount(db)).toBe(0);
    expect(await db.getAllAsync('SELECT * FROM pending_climb_opinions')).toEqual([]);
    const failed = (await getDeadLetters(db)).sort((left, right) => left.id - right.id);
    expect(failed).toHaveLength(3);
    if (action === 'retry') {
      await retryDeadLetter(db, failed[2].id);
      expect(await getPendingCount(db)).toBe(0);
      await retryDeadLetter(db, failed[0].id);
      const retry = vi.fn().mockResolvedValue({});
      await drainMutationQueue(db, client, retry, options);
      expect(retry.mock.calls.map(([, variables]) => variables.input.difficulty)).toEqual([17, 20, 22]);
    } else {
      for (const item of failed.reverse()) {
        await discardDeadLetter(db, item.id);
      }
    }
    expect(await getDeadLetters(db)).toEqual([]);
    expect(await getPendingCount(db)).toBe(0);
  },
);
