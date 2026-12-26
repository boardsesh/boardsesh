// Climb later on the phone (#6002) is the climber's favourites: the columns it
// needs beside them, taps that a pulled page must not undo, and saves made on two
// phones at once. Through the real pull, outbox and on-device DDL.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { QueryInvalidator } from '../../database';
import { LATEST_SCHEMA_VERSION, readSchemaCompatibility, runMigrations } from '../../db/migrations';
import {
  __resetDrainerStateForTests,
  drainMutationQueue,
  setBackgrounded,
  setSigningOut,
} from '../../mutation-queue/drainer';
import type { GraphQLFetch } from '../../mutation-queue/handlers';
import { enqueue, markDeadLetter, peekPending } from '../../mutation-queue/queue';
import { createTestDatabase, type TestSqliteDb } from '../../testing/sqlite-test-db';
import { getCheckpoint, getCheckpointKey, setCheckpoint } from '../checkpoints';
import { isUserDataComplete, markUserDataComplete, stampLocalUserId } from '../local-user-owner';
import { pullSync } from '../pull-client';

const T1 = '2026-12-01T10:00:00.000Z';
const T2 = '2026-12-01T11:00:00.000Z';
const T3 = '2026-12-01T12:00:00.000Z';

type Deletion = { tableName: string; recordId: string; deletedAt: string };

const document = (climbUuid: string, { angle = 40, at = T1, canonical }: DocumentOptions = {}) => ({
  board_name: 'kilter',
  climb_uuid: climbUuid,
  angle,
  user_id: 'viewer',
  created_at: at,
  updated_at: at,
  ...(canonical === undefined ? {} : { canonical_climb_uuid: canonical }),
});
type DocumentOptions = { angle?: number; at?: string; canonical?: string };

const tombstone = (climbUuid: string, deletedAt: string, angle = 40): Deletion => ({
  tableName: 'user_favorites',
  recordId: `kilter:${climbUuid}:${angle}`,
  deletedAt,
});

let pulls = 0;
/** A server whose next pull brings these favourites and deletions, and nothing else. */
function server(favorites: Record<string, unknown>[], deletions: Deletion[] = []) {
  const asked: string[] = [];
  pulls += 1;
  const cursor = { updatedAt: '2026-12-02T00:00:00.000Z', syncSeq: String(pulls) };
  const graphqlFetch = (async (query: string) => {
    const queryName = /\b(sync[A-Z]\w*)\(/.exec(query.slice(query.indexOf('{')))?.[1] ?? '';
    asked.push(queryName);
    if (queryName === 'syncDeletions') {
      return { syncDeletions: { deletions, cursor, hasMore: false } };
    }
    return { [queryName]: { documents: queryName === 'syncFavorites' ? favorites : [], cursor, hasMore: false } };
  }) as unknown as GraphQLFetch;
  return { graphqlFetch, asked };
}

let db: TestSqliteDb;
const invalidateQueries = vi.fn<QueryInvalidator['invalidateQueries']>();
const queryClient: QueryInvalidator = { invalidateQueries };
const pull = (favorites: Record<string, unknown>[], deletions?: Deletion[]) =>
  pullSync(db, queryClient, server(favorites, deletions).graphqlFetch);

const saved = async () =>
  (
    await db.getAllAsync<{ climb_uuid: string; angle: number }>(
      'SELECT climb_uuid, angle FROM user_favorites ORDER BY climb_uuid, angle',
    )
  ).map(({ climb_uuid: climbUuid, angle }) => `${climbUuid}@${angle}`);

/** What a tap on this phone leaves: the row, and the write that waits to be sent. */
async function saveHere(climbUuid: string, { angle = 40, at = T1, isSent = false } = {}): Promise<void> {
  await db.runAsync(
    `INSERT INTO user_favorites (board_name, climb_uuid, angle, user_id, created_at, updated_at, is_own_write)
     VALUES ('kilter', ?, ?, 'viewer', ?, ?, 1)`,
    [climbUuid, angle, at, at],
  );
  if (!isSent) {
    await enqueue(db, 'user_favorites', 'create', { boardName: 'kilter', climbUuid, angle }, `add:${climbUuid}`);
  }
}

const drain = (answer: () => Promise<unknown>, onMutationStatus?: (event: unknown) => void) =>
  drainMutationQueue(db, queryClient, answer as unknown as GraphQLFetch, {
    isOnline: () => true,
    getSignedInUserId: async () => 'viewer',
    onMutationStatus,
  });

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

/** The table as the previous stable bundle has it, with these favourites in it, all pulled long ago. */
async function asBefore(climbUuids: string[], at = T1): Promise<void> {
  await db.execAsync(`
    ALTER TABLE user_favorites DROP COLUMN canonical_climb_uuid;
    ALTER TABLE user_favorites DROP COLUMN is_own_write;`);
  for (const climbUuid of climbUuids) {
    await db.runAsync(
      "INSERT INTO user_favorites (board_name, climb_uuid, angle, user_id, updated_at) VALUES ('kilter', ?, 40, 'viewer', ?)",
      [climbUuid, at],
    );
  }
  await setCheckpoint(db, getCheckpointKey('user_favorites'), { updatedAt: T1, syncSeq: '1' });
  await markUserDataComplete(db);
}

describe('the columns beside a favourite', () => {
  it('reach a database already on the latest schema, without raising its version or losing a row', async () => {
    await asBefore(['climb-1']);
    await runMigrations(db);

    expect(await saved()).toEqual(['climb-1@40']);
    // The previous stable bundle knows only this version, and must still open the file.
    expect(await readSchemaCompatibility(db, LATEST_SCHEMA_VERSION)).toMatchObject({ status: 'compatible' });
    // The logbook and the lists stay readable while the favourites are pulled again.
    expect(await isUserDataComplete(db)).toBe(true);
    expect(await getCheckpoint(db, getCheckpointKey('user_favorites'))).toBeNull();

    await pull([document('climb-1', { canonical: 'the-climb' })]);
    await runMigrations(db);
    expect(await getCheckpoint(db, getCheckpointKey('user_favorites'))).not.toBeNull();
  });

  it('still take the writes of a bundle that knows neither', async () => {
    await db.runAsync(
      `INSERT OR IGNORE INTO user_favorites (board_name, climb_uuid, angle, user_id, created_at, updated_at)
       VALUES ('kilter', 'climb-1', 40, 'viewer', ?, ?)`,
      [T1, T1],
    );
    expect(await saved()).toEqual(['climb-1@40']);
  });

  it('say which climb a duplicate stands for, and nothing on a server that does not', async () => {
    await pull([document('one-old', { canonical: 'one' }), document('two')]);
    const rows = await db.getAllAsync('SELECT climb_uuid, canonical_climb_uuid FROM user_favorites ORDER BY 1');
    expect(rows).toEqual([
      { climb_uuid: 'one-old', canonical_climb_uuid: 'one' },
      { climb_uuid: 'two', canonical_climb_uuid: null },
    ]);
  });
});

describe('a favourite from before the columns', () => {
  const update = async (climbUuids: string[], at?: string) => {
    await asBefore(climbUuids, at);
    await runMigrations(db);
  };

  it('goes when the server kept another angle, now or once that one is taken off', async () => {
    await update(['climb-1']);
    await pull([document('climb-1', { angle: 25 })]);
    expect(await saved()).toEqual(['climb-1@25']);
    await pull([], [tombstone('climb-1', T3, 25)]);
    expect(await saved()).toEqual([]);
  });

  it('goes when the server does not have it, and what shows it is told', async () => {
    await update(['climb-1', 'gone']);
    await pull([document('climb-1')]);
    expect(await saved()).toEqual(['climb-1@40']);
    invalidateQueries.mockClear();
    await db.runAsync("UPDATE user_favorites SET is_own_write = 2 WHERE climb_uuid = 'climb-1'");
    await pull([]);
    expect(await saved()).toEqual([]);
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ['localTicks', 'climbLater'] });
  });

  /** A server that answers the favourites page by page, and drops the connection before the last. */
  const pages = (favorites: Record<string, unknown>[], failAt?: number) => {
    let page = 0;
    return (async (query: string) => {
      const queryName = /\b(sync[A-Z]\w*)\(/.exec(query.slice(query.indexOf('{')))?.[1] ?? '';
      if (queryName !== 'syncFavorites') {
        return server([]).graphqlFetch(query);
      }
      if (page === failAt) {
        throw new Error('Network request failed');
      }
      page += 1;
      pulls += 1;
      const cursor = { updatedAt: '2026-12-02T00:00:00.000Z', syncSeq: String(pulls) };
      return { syncFavorites: { documents: [favorites[page - 1]], cursor, hasMore: page < favorites.length } };
    }) as unknown as GraphQLFetch;
  };

  it('stays while the pull stopped halfway, and goes when the next one ends it', async () => {
    await update(['climb-1', 'climb-2', 'gone']);
    await pullSync(db, queryClient, pages([document('climb-1'), document('climb-2')], 1)).catch(() => undefined);
    expect(await saved()).toEqual(['climb-1@40', 'climb-2@40', 'gone@40']);
    await pullSync(db, queryClient, pages([document('climb-2')]));
    expect(await saved()).toEqual(['climb-1@40', 'climb-2@40']);
  });

  /** Runs this at the moment the pull looks for rows to drop. */
  const whenDropping = (change: () => void) => {
    const read = db.getFirstAsync.bind(db);
    let looked = 0;
    const spy = vi.spyOn(db, 'getFirstAsync').mockImplementation((async (sql: string, params: never[]) => {
      if (sql.includes('user_favorites WHERE is_own_write')) {
        looked += 1;
        change();
      }
      return read(sql, params);
    }) as unknown as typeof db.getFirstAsync);
    return { timesLooked: () => looked, stop: () => spy.mockRestore() };
  };

  it('stays when the app was put away before the pull ended, though it is back by then', async () => {
    await update(['gone']);
    const drop = whenDropping(() => setBackgrounded(false));
    const answer = server([]).graphqlFetch;
    const putAway = (async (query: string, variables: Record<string, unknown>) => {
      setBackgrounded(query.includes('syncFavorites'));
      return answer(query, variables);
    }) as unknown as GraphQLFetch;
    await pullSync(db, queryClient, putAway);
    expect(await saved()).toEqual(['gone@40']);
    drop.stop();
    setBackgrounded(false);
    await pull([]);
    expect(await saved()).toEqual([]);
  });

  it('stays when a sign-out begins after the last page', async () => {
    await update(['gone']);
    const drop = whenDropping(() => setSigningOut(true));
    await pull([]);
    drop.stop();
    setSigningOut(false);
    expect(drop.timesLooked()).toBe(1);
    expect(await saved()).toEqual(['gone@40']);
  });

  it.each(['pending', 'dead_letter'])('stays when its save was never sent (%s)', async (status) => {
    await asBefore(['waits']);
    await enqueue(db, 'user_favorites', 'create', { boardName: 'kilter', climbUuid: 'waits', angle: 40 }, 'add');
    await db.runAsync('UPDATE pending_mutations SET status = ?', [status]);
    await runMigrations(db);
    await pull([]);
    expect(await saved()).toEqual(['waits@40']);
    // Sent at last: the server holds a new row back from the pull for half a minute.
    await db.runAsync('DELETE FROM pending_mutations');
    await pull([]);
    expect(await saved()).toEqual(['waits@40']);
  });

  it('stays when it is so new that the server may still be holding it back', async () => {
    await update(['new'], new Date().toISOString());
    await pull([]);
    expect(await saved()).toEqual(['new@40']);
  });

  it('stays when it was saved again since, and that waits', async () => {
    await update(['again']);
    await enqueue(db, 'user_favorites', 'create', { boardName: 'kilter', climbUuid: 'again', angle: 40 }, 'add');
    await pull([]);
    expect(await saved()).toEqual(['again@40']);
  });

  it('goes at once, however new, when the server names the climb at another angle', async () => {
    await update(['kept-other', 'taken-off'], new Date().toISOString());
    const later = new Date(Date.now() + 1000).toISOString();
    await pull([document('kept-other', { angle: 25 })], [tombstone('taken-off', later, 25)]);
    expect(await saved()).toEqual(['kept-other@25']);
  });

  it('is told apart from a tap made since, which no pull drops', async () => {
    await update(['gone']);
    await saveHere('tapped', { isSent: true });
    await pull([]);
    expect(await saved()).toEqual(['tapped@40']);
  });
});

it('finds each climb a page of removals names by its key, however long the list is', async () => {
  const plans: string[] = [];
  const spied = new Proxy(db, {
    get: (target, name) =>
      name === 'runAsync'
        ? async (statement: string, values: never[]) => {
            if (statement.includes('DELETE FROM user_favorites')) {
              const plan = await target.getAllAsync<{ detail: string }>(`EXPLAIN QUERY PLAN ${statement}`, values);
              plans.push(...plan.map(({ detail }) => detail).filter((detail) => detail.includes('user_favorites')));
            }
            return target.runAsync(statement, values);
          }
        : Reflect.get(target, name),
  });
  const { applyCompositeTombstone } = await import('../composite-tombstone');
  await applyCompositeTombstone(spied, tombstone('climb-1', T2), {
    keyParts: ['kilter', 'climb-1', '40'],
    keyColumns: ['board_name', 'climb_uuid', 'angle'],
    guardClause: '',
    guardParams: [],
  });
  expect(plans).toHaveLength(2);
  for (const plan of plans) {
    expect(plan).toMatch(/^SEARCH .*board_name=\? AND climb_uuid=\?/);
  }
});

it('pulls favourites and no longer the store before them', async () => {
  const { graphqlFetch, asked } = server([document('climb-1')]);
  await pullSync(db, queryClient, graphqlFetch);
  expect(asked).toContain('syncFavorites');
  expect(asked).not.toContain('syncClimbLater');
  for (const queryKey of [
    ['localTicks', 'climbLater'],
    ['smartPlaylist', 'CLIMB_LATER'],
  ]) {
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey });
  }
});

describe('a page that answers from before a remove', () => {
  const removeHere = (climbUuid: string, tableName = 'user_favorites') =>
    enqueue(db, tableName, 'delete', { boardName: 'kilter', climbUuid }, `del:${climbUuid}`);

  it.each(['user_favorites', 'user_climb_later'])(
    'does not put the climb back while its remove waits in %s',
    async (tableName) => {
      await removeHere('climb-1', tableName);
      await pull([document('climb-1'), document('climb-1', { angle: 25 }), document('other')]);
      expect(await saved()).toEqual(['other@40']);
    },
  );

  it('does not bring a duplicate this phone never knew', async () => {
    await removeHere('climb-1');
    await pull([document('climb-1-old', { canonical: 'climb-1' })]);
    expect(await saved()).toEqual([]);
  });

  it('puts the climb back once the server refused the remove', async () => {
    await removeHere('climb-1');
    await markDeadLetter(db, (await peekPending(db))[0].id, 'refused');
    await pull([document('climb-1')]);
    expect(await saved()).toEqual(['climb-1@40']);
  });
});

describe('a climb saved on two phones at different angles', () => {
  it('is the row the server kept, once this phone’s own save was sent', async () => {
    await saveHere('climb-1', { angle: 25, at: T2, isSent: true });
    await pull([document('climb-1', { angle: 40, at: T1 })]);
    expect(await saved()).toEqual(['climb-1@40']);
  });

  it('keeps both while this phone’s save still waits', async () => {
    await saveHere('climb-1', { angle: 25, at: T2 });
    await pull([document('climb-1', { angle: 40, at: T1 })]);
    expect(await saved()).toEqual(['climb-1@25', 'climb-1@40']);
  });

  it('goes from this phone too when the other one takes it off', async () => {
    await saveHere('climb-1', { angle: 25, at: T1, isSent: true });
    await saveHere('other', { at: T1, isSent: true });
    await pull([], [tombstone('climb-1', T2, 40)]);
    expect(await saved()).toEqual(['other@40']);
  });

  it.each([
    ['is saved again here since', { at: T3, isSent: true }],
    ['has a save here that still waits', { at: T1 }],
  ])('stays when it was taken off there but %s', async (_label, own) => {
    await saveHere('climb-1', { angle: 25, ...own });
    await pull([], [tombstone('climb-1', T2, 40)]);
    expect(await saved()).toEqual(['climb-1@25']);
  });

  it('stays while its save waits, on a phone whose clock is behind the remove’s', async () => {
    await saveHere('climb-1', { at: T1 });
    await pull([], [tombstone('climb-1', T2, 40)]);
    expect(await saved()).toEqual(['climb-1@40']);
  });

  it('leaves two favourites the server itself holds alone', async () => {
    await pull([document('climb-1', { angle: 25 })]);
    await pull([document('climb-1', { angle: 40, at: T2 })]);
    expect(await saved()).toEqual(['climb-1@25', 'climb-1@40']);
  });
});

describe('a save of a climb that is gone', () => {
  const gone = async () => {
    throw { response: { status: 200, errors: [{ extensions: { code: 'CLIMB_NOT_FOUND' } }] } };
  };

  it('leaves the list and the outbox', async () => {
    await saveHere('climb-1');
    await saveHere('climb-2', { isSent: true });
    await drain(gone);
    expect(await saved()).toEqual(['climb-2@40']);
    expect(await db.getAllAsync('SELECT * FROM pending_mutations')).toEqual([]);
    expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ['localTicks', 'climbLater'] });
  });

  it('leaves a newer tap on the climb alone', async () => {
    await saveHere('climb-1');
    await drain(async () => {
      await db.runAsync("DELETE FROM pending_mutations WHERE idempotency_key = 'add:climb-1'");
      return gone();
    });
    expect(await saved()).toEqual(['climb-1@40']);
  });

  it('is not read into an error page from something in between', async () => {
    await saveHere('climb-1');
    await drain(async () => {
      throw { response: { status: 403, errors: [{ extensions: { code: 'CLIMB_NOT_FOUND' } }] } };
    });
    expect(await saved()).toEqual(['climb-1@40']);
    expect(await db.getAllAsync('SELECT * FROM pending_mutations')).toHaveLength(1);
  });
});

it('sends a tap an older bundle left in the outbox, and reads the favourites again', async () => {
  await enqueue(db, 'user_climb_later', 'create', { boardType: 'kilter', climbUuid: 'climb-1', savedAt: T1 }, 'tap');
  const onMutationStatus = vi.fn();
  await drain(async () => ({ addClimbLater: true }), onMutationStatus);
  expect(onMutationStatus).toHaveBeenCalledWith(
    expect.objectContaining({ tableName: 'user_climb_later', status: 'acknowledged' }),
  );
  expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: ['smartPlaylist', 'CLIMB_LATER'] });
});
