// Climb later through the real pull, outbox and on-device DDL (#6002): an older
// server, a switched account, a reset, and taps that a pulled page must not undo.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { QueryInvalidator } from '../../database';
import { LATEST_SCHEMA_VERSION, readSchemaCompatibility, runMigrations } from '../../db/migrations';
import { __resetDrainerStateForTests, drainMutationQueue } from '../../mutation-queue/drainer';
import type { GraphQLFetch } from '../../mutation-queue/handlers';
import { enqueue, markDeadLetter, peekPending } from '../../mutation-queue/queue';
import { createTestDatabase, listTables, type TestSqliteDb } from '../../testing/sqlite-test-db';
import { getCheckpoint } from '../checkpoints';
import { removeDeletedClimbLocally } from '../deleted-climb-local';
import { resetUserDataForLostCoverage } from '../deletions-coverage';
import { assertLocalUserDataOwner, clearLocalUserId, isUserDataComplete, stampLocalUserId } from '../local-user-owner';
import { isTableCovered } from '../optional-tables';
import { pullSync } from '../pull-client';

const T1 = '2026-12-01T10:00:00.000Z';
const T2 = '2026-12-01T11:00:00.000Z';
const T3 = '2026-12-01T12:00:00.000Z';
const CLIMB = { boardType: 'kilter', climbUuid: 'climb-1' };

type Deletion = { tableName: string; recordId: string; deletedAt: string };

const document = (climbUuid: string, savedAt: string, updatedAt = savedAt) => ({
  board_type: 'kilter',
  climb_uuid: climbUuid,
  angle: 40,
  is_mirror: false,
  saved_at: savedAt,
  user_id: 'viewer',
  created_at: savedAt,
  updated_at: updatedAt,
});

/** A server whose Climb later table holds `saved`. Undefined: it has never heard of it. */
function server(saved?: Record<string, unknown>[], deletions: Deletion[] = []) {
  const asked: string[] = [];
  const cursor = { updatedAt: '2026-12-02T00:00:00.000Z', syncSeq: '9' };
  const graphqlFetch = (async (query: string, variables?: { cursor?: unknown }) => {
    const queryName = /\b(sync[A-Z]\w*)\(/.exec(query.slice(query.indexOf('{')))?.[1] ?? '';
    asked.push(queryName);
    if (queryName === 'syncDeletions') {
      return { syncDeletions: { deletions, cursor, hasMore: false } };
    }
    if (queryName === 'syncClimbLater' && !saved) {
      const error = { message: 'Cannot query field "syncClimbLater" on type "Query".' };
      throw Object.assign(new Error('rejected'), { response: { status: 400, errors: [error] } });
    }
    const documents = queryName === 'syncClimbLater' && !variables?.cursor ? saved : [];
    return { [queryName]: { documents, cursor, hasMore: false } };
  }) as unknown as GraphQLFetch;
  return { graphqlFetch, asked };
}

let db: TestSqliteDb;
const invalidateQueries = vi.fn<QueryInvalidator['invalidateQueries']>();
const queryClient: QueryInvalidator = { invalidateQueries };
const savedRows = () =>
  db.getAllAsync<{ climb_uuid: string; saved_at: string }>(
    'SELECT climb_uuid, saved_at FROM user_climb_later ORDER BY climb_uuid',
  );
const insertSave = (climbUuid: string, savedAt: string, userId: string | null = 'viewer') =>
  db.runAsync(
    `INSERT INTO user_climb_later (board_type, climb_uuid, saved_at, user_id, updated_at) VALUES ('kilter', ?, ?, ?, ?)`,
    [climbUuid, savedAt, userId, savedAt],
  );

beforeEach(async () => {
  invalidateQueries.mockClear();
  __resetDrainerStateForTests();
  db = createTestDatabase();
  await runMigrations(db);
  await stampLocalUserId(db, 'viewer');
});
afterEach(() => {
  db.close();
  __resetDrainerStateForTests();
});

describe('the phone table', () => {
  it('reaches a database already on the latest schema, without raising its version', async () => {
    await db.execAsync('DROP TRIGGER clear_climb_later_on_logout; DROP TABLE user_climb_later;');
    await runMigrations(db);
    expect(await listTables(db)).toContain('user_climb_later');
    // A bundle that knows only this version, such as the previous stable one, must still open it.
    expect(await readSchemaCompatibility(db, LATEST_SCHEMA_VERSION)).toMatchObject({ status: 'compatible' });
  });

  it('is emptied with its markers when the owner stamp goes, by whichever bundle', async () => {
    await pullSync(db, queryClient, server([document('climb-1', T1)]).graphqlFetch);
    expect(await isTableCovered(db, 'user_climb_later')).toBe(true);

    await clearLocalUserId(db);

    expect(await savedRows()).toEqual([]);
    expect(await isTableCovered(db, 'user_climb_later')).toBe(false);
    expect(await getCheckpoint(db, 'checkpoint:user_climb_later')).toBeNull();
  });

  it('counts as another account’s data on an unstamped database', async () => {
    await clearLocalUserId(db);
    await insertSave('climb-1', T1, 'someone-else');
    expect(await assertLocalUserDataOwner(db, 'viewer')).toBe('mismatch');
  });
});

describe('a server without Climb later', () => {
  it('still answers every other table, and the phone catches up once it is upgraded', async () => {
    const older = server();
    await pullSync(db, queryClient, older.graphqlFetch);

    expect(older.asked).toContain('syncClimbLater');
    // Asked after it, so the refusal did not end the pull.
    expect(older.asked.indexOf('syncUserFollows')).toBeGreaterThan(older.asked.indexOf('syncClimbLater'));
    expect(await isUserDataComplete(db)).toBe(true);
    expect(await isTableCovered(db, 'user_climb_later')).toBe(false);
    expect(await getCheckpoint(db, 'checkpoint:user_climb_later')).toBeNull();

    invalidateQueries.mockClear();
    await pullSync(db, queryClient, server([document('climb-1', T1)]).graphqlFetch);

    expect(await savedRows()).toEqual([{ climb_uuid: 'climb-1', saved_at: T1 }]);
    expect(await isTableCovered(db, 'user_climb_later')).toBe(true);
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ['localTicks', 'climbLater'] });
  });

  it('is told apart from any other failure, which ends the pull', async () => {
    const { graphqlFetch } = server([]);
    const failing = (async (query: string, variables?: Record<string, unknown>) => {
      if (query.includes('syncClimbLater')) {
        throw new Error('Internal server error');
      }
      return graphqlFetch(query, variables);
    }) as unknown as GraphQLFetch;
    await expect(pullSync(db, queryClient, failing)).rejects.toThrow('Internal server error');
    expect(await isTableCovered(db, 'user_climb_later')).toBe(false);
  });
});

describe('pulling saves', () => {
  it('covers an empty list, and refreshes its readers only the first time', async () => {
    const { graphqlFetch } = server([]);
    await pullSync(db, queryClient, graphqlFetch);
    expect(await isTableCovered(db, 'user_climb_later')).toBe(true);
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ['smartPlaylist', 'CLIMB_LATER'] });

    invalidateQueries.mockClear();
    await pullSync(db, queryClient, graphqlFetch);
    expect(invalidateQueries).not.toHaveBeenCalled();
  });

  it('keeps which climb a duplicate stands for, and does without on a server that does not say', async () => {
    const duplicate = { ...document('one-old', T1), canonical_climb_uuid: 'one' };
    await pullSync(db, queryClient, server([duplicate, document('two', T1)]).graphqlFetch);
    const rows = await db.getAllAsync(
      'SELECT climb_uuid, canonical_climb_uuid FROM user_climb_later ORDER BY climb_uuid',
    );
    expect(rows).toEqual([
      { climb_uuid: 'one-old', canonical_climb_uuid: 'one' },
      { climb_uuid: 'two', canonical_climb_uuid: null },
    ]);
  });

  it('cannot answer after lost deletion coverage until the list has been pulled again', async () => {
    await pullSync(db, queryClient, server([document('climb-1', T1)]).graphqlFetch);
    await resetUserDataForLostCoverage(db, Date.now());
    expect(await savedRows()).toEqual([]);
    expect(await isTableCovered(db, 'user_climb_later')).toBe(false);

    // The climb was taken off elsewhere meanwhile, and its tombstone is gone.
    await pullSync(db, queryClient, server([document('climb-2', T2)]).graphqlFetch);
    expect(await savedRows()).toEqual([{ climb_uuid: 'climb-2', saved_at: T2 }]);
    expect(await isTableCovered(db, 'user_climb_later')).toBe(true);
  });

  it('applies a removal made elsewhere, but not over a save made since', async () => {
    await insertSave('climb-1', T1);
    await insertSave('climb-2', T3);
    const deletions = ['climb-1', 'climb-2'].map((climbUuid) => ({
      tableName: 'user_climb_later',
      recordId: `kilter:${climbUuid}`,
      deletedAt: T2,
    }));
    await pullSync(db, queryClient, server([], deletions).graphqlFetch);
    expect(await savedRows()).toEqual([{ climb_uuid: 'climb-2', saved_at: T3 }]);
  });
});

describe('a page that answers from before a tap', () => {
  const pullWith = async (operation: 'create' | 'delete', savedAt: string, pulled: string, deadLetter = false) => {
    if (operation === 'create') {
      await insertSave(CLIMB.climbUuid, savedAt);
    }
    await enqueue(db, 'user_climb_later', operation, { ...CLIMB, savedAt }, 'tap');
    if (deadLetter) {
      await markDeadLetter(db, (await peekPending(db))[0].id, 'refused');
    }
    const fetchPage = server([document(CLIMB.climbUuid, pulled), document('other', T1)]).graphqlFetch;
    await pullSync(db, queryClient, fetchPage);
    return (await savedRows()).find((row) => row.climb_uuid === CLIMB.climbUuid)?.saved_at;
  };

  it('does not put a climb back that was just taken off', async () => {
    expect(await pullWith('delete', T1, T1)).toBeUndefined();
    // The rest of the page is written.
    expect(await savedRows()).toEqual([{ climb_uuid: 'other', saved_at: T1 }]);
  });

  it('does not write an older save over the one just made', async () => {
    expect(await pullWith('create', T2, T1)).toBe(T2);
  });

  it('lets through a save made later on another phone', async () => {
    expect(await pullWith('delete', T1, T2)).toBe(T2);
  });

  it('lets through a save made later than the one still queued', async () => {
    expect(await pullWith('create', T1, T2)).toBe(T2);
  });

  it('puts the climb back when the server refused the removal', async () => {
    expect(await pullWith('delete', T1, T1, true)).toBe(T1);
  });

  // The remove waits for the climb alone: this phone has never pulled the duplicate.
  it.each([
    ['holds back', 'one saved before the remove', 'delete', T2, T1, []],
    ['holds back', 'any one from a remove without a time', 'delete', undefined, T3, []],
    ['lets through', 'one saved since on another phone', 'delete', T2, T3, ['climb-1-old']],
    ['lets through', 'any one when the climb was saved, not removed', 'create', T2, T1, ['climb-1-old']],
  ] as const)('%s a duplicate of the climb: %s', async (_does, _which, operation, savedAt, pulled, left) => {
    await enqueue(db, 'user_climb_later', operation, { ...CLIMB, savedAt }, 'tap');
    const duplicate = { ...document('climb-1-old', pulled), canonical_climb_uuid: CLIMB.climbUuid };
    await pullSync(db, queryClient, server([duplicate]).graphqlFetch);
    expect((await savedRows()).map((row) => row.climb_uuid)).toEqual(left);
  });
});

describe('a phone whose clock is years behind', () => {
  // Its writes carry no time, so an answer cannot be placed before or after them.
  it.each(['create', 'delete'] as const)('keeps a waiting %s over any pulled row', async (operation) => {
    if (operation === 'create') {
      await insertSave(CLIMB.climbUuid, '1970-01-02T00:00:00.000Z');
    }
    const before = await savedRows();
    await enqueue(db, 'user_climb_later', operation, { ...CLIMB }, 'tap');
    await pullSync(db, queryClient, server([document(CLIMB.climbUuid, T1)]).graphqlFetch);
    expect(await savedRows()).toEqual(before);
  });
});

describe('a full list', () => {
  const refuseWith = async (response: object, beforeAnswer = async () => {}) => {
    await insertSave('climb-1', T1);
    await insertSave('climb-2', T1);
    await enqueue(db, 'user_climb_later', 'create', { ...CLIMB, savedAt: T1 }, 'tap');
    const onMutationStatus = vi.fn();
    const refused = (async () => {
      await beforeAnswer();
      throw { response };
    }) as unknown as GraphQLFetch;
    await drainMutationQueue(db, queryClient, refused, {
      isOnline: () => true,
      getSignedInUserId: async () => 'viewer',
      onMutationStatus,
    });
    return onMutationStatus.mock.calls.map(([event]) => event);
  };
  const errors = [{ extensions: { code: 'CLIMB_LATER_FULL' } }];

  it('drops the save at once, says why, and refreshes the readers', async () => {
    const events = await refuseWith({ status: 200, errors });
    expect(await savedRows()).toEqual([{ climb_uuid: 'climb-2', saved_at: T1 }]);
    expect(await db.getAllAsync('SELECT * FROM pending_mutations')).toEqual([]);
    expect(events).toEqual([
      expect.objectContaining({ idempotencyKey: 'tap', status: 'acknowledged', refusedWith: 'CLIMB_LATER_FULL' }),
    ]);
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ['localTicks', 'climbLater'] });
  });

  it('says nothing about a save that a newer tap has replaced, and leaves the new one', async () => {
    const events = await refuseWith({ status: 200, errors }, async () => {
      await db.runAsync("DELETE FROM pending_mutations WHERE idempotency_key = 'tap'");
    });
    expect(await savedRows()).toHaveLength(2);
    expect(events.map(({ refusedWith }) => refusedWith)).toEqual([undefined]);
  });

  it('is not read into an error page from something in between', async () => {
    await refuseWith({ status: 403, errors });
    expect(await savedRows()).toHaveLength(2);
    expect(await db.getAllAsync('SELECT * FROM pending_mutations')).toHaveLength(1);
  });
});

describe('a refused write', () => {
  it.each([
    ['create', 'CLIMB_LATER_FULL', []],
    ['create', 'BAD_USER_INPUT', ['dead_letter']],
    ['delete', 'BAD_USER_INPUT', ['dead_letter']],
  ] as const)('of a %s with %s is sent once and does not hold up the next', async (operation, code, left) => {
    await enqueue(db, 'user_climb_later', operation, { ...CLIMB, savedAt: T1 }, 'tap');
    await enqueue(db, 'user_favorites', 'create', { climbUuid: 'climb-2', boardName: 'kilter' }, 'heart');
    const sent: string[] = [];
    const answer = (async (query: string) => {
      const isClimbLater = query.includes('ClimbLater');
      sent.push(isClimbLater ? 'climb later' : 'heart');
      if (isClimbLater) {
        throw { response: { status: 200, errors: [{ extensions: { code } }] } };
      }
      return { addFavorite: true };
    }) as unknown as GraphQLFetch;
    await drainMutationQueue(db, queryClient, answer, {
      isOnline: () => true,
      getSignedInUserId: async () => 'viewer',
    });

    expect(sent).toEqual(['climb later', 'heart']);
    const rows = await db.getAllAsync<{ status: string }>('SELECT status FROM pending_mutations');
    expect(rows.map(({ status }) => status)).toEqual(left);
  });
});

describe('deleted climbs', () => {
  it('leave with the climb when its setter deletes it here', async () => {
    await insertSave('climb-1', T1);
    await insertSave('climb-2', T1);
    await removeDeletedClimbLocally(db, { uuid: 'climb-1', boardType: 'kilter' }, () => true);
    expect(await savedRows()).toEqual([{ climb_uuid: 'climb-2', saved_at: T1 }]);
  });

  it('take a save with them that never reached the server, with nothing left to retry', async () => {
    await insertSave('climb-1', T1);
    await insertSave('climb-2', T1);
    await enqueue(db, 'user_climb_later', 'create', { ...CLIMB, savedAt: T1 }, 'tap');
    const gone = (async () => {
      throw { response: { status: 200, errors: [{ extensions: { code: 'CLIMB_NOT_FOUND' } }] } };
    }) as unknown as GraphQLFetch;
    await drainMutationQueue(db, queryClient, gone, {
      isOnline: () => true,
      getSignedInUserId: async () => 'viewer',
    });

    expect(await savedRows()).toEqual([{ climb_uuid: 'climb-2', saved_at: T1 }]);
    expect(await db.getAllAsync('SELECT * FROM pending_mutations')).toEqual([]);
  });
});
