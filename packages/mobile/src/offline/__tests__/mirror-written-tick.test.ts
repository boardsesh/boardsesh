import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import {
  clearLocalUserId,
  enqueue,
  markUserDataComplete,
  peekPending,
  runMigrations,
  stampLocalUserId,
  writeSyncedClimbOpinion,
  type GraphQLFetch,
} from '@boardsesh/offline-sync';
import { createTestDatabase, type TestSqliteDb } from '@boardsesh/offline-sync/testing';
import { GET_MY_CLIMB_OPINION, type UpdateTickResponse } from '@boardsesh/graphql/operations';
import type { ClimbOpinion } from '@boardsesh/shared-schema';
import { readClimbOpinionLocal, readClimbOpinionState } from '../../db/queries/get-climb-opinion-local';
import { getTicksLocal } from '../../db/queries/get-ticks-local';
import { acknowledgeTickWrite, prepareTickMirror } from '../mirror-written-tick';

const auth = vi.hoisted(() => ({ generation: 1 }));
const report = vi.hoisted(() => vi.fn());
vi.mock('../../lib/auth-store', () => ({
  captureAuthCredentialGeneration: () => auth.generation,
  isAuthCredentialGenerationCurrent: (generation: number) => generation === auth.generation,
}));
vi.mock('../../lib/error-reporting', () => ({ reportHandledError: report }));

const first = '2026-10-01T00:00:00.000Z';
const second = '2026-11-01T00:00:00.000Z';
const source = { boardType: 'kilter', climbUuid: 'problem', angle: 40 };
const destination = { ...source, angle: 45 };
const original = { ...source, quality: 4, difficulty: 20, ratingUpdatedAt: first, difficultyUpdatedAt: first };
const withdrawal = { ...source, quality: null, difficulty: null, ratingUpdatedAt: second, difficultyUpdatedAt: second };
const updated = { ...destination, quality: 5, difficulty: 22, ratingUpdatedAt: second, difficultyUpdatedAt: second };
const edit: UpdateTickResponse['updateTick'] = {
  uuid: 'tick',
  boardId: null,
  boardDisplayName: null,
  status: 'send',
  attemptCount: 2,
  quality: 5,
  difficulty: 19,
  isBenchmark: false,
  comment: 'Updated',
  climbedAt: first,
  angle: 45,
  updatedAt: second,
};
const readOwner = async () => 'owner';
const mockFetch = (opinionAt: (angle: number) => ClimbOpinion | null) =>
  vi.fn(async (_query: string, variables?: Record<string, unknown>) => ({
    getMyClimbOpinion: opinionAt(Number(variables?.angle)),
  }));

let db: TestSqliteDb;
beforeEach(async () => {
  auth.generation = 1;
  report.mockClear();
  db = createTestDatabase();
  await runMigrations(db);
  await stampLocalUserId(db, 'owner');
  await markUserDataComplete(db);
  await db.execAsync(`INSERT INTO sync_meta (key,value) VALUES ('checkpoint:climb-opinions-mode','read');
    INSERT INTO boardsesh_ticks (uuid, board_type, climb_uuid, user_id, status, angle, quality, difficulty, climbed_at)
    VALUES ('tick','kilter','problem','owner','send',40,NULL,17,'2026-01-01T00:00:00Z')`);
  await writeSyncedClimbOpinion(db, 'owner', original);
});
afterEach(() => db.close());

describe('online tick reconciliation', () => {
  it.each(['userAscentsFeed', 'userGroupedAscentsFeed'])(
    'can locate a tick from %s before the local tick arrives',
    async (feed) => {
      const client = new QueryClient();
      const item = { ...source, uuid: 'not-pulled', difficulty: 17 };
      const page = feed === 'userGroupedAscentsFeed' ? { groups: [{ items: [item] }] } : { items: [item] };
      client.setQueryData([feed, 'other'], { pages: [{ [feed]: page }] });
      const fetch = mockFetch(() => withdrawal);
      expect(
        await prepareTickMirror(db, item.uuid, auth.generation, readOwner, fetch as GraphQLFetch, client),
      ).toBeUndefined();
      client.setQueryData([feed, 'owner'], { pages: [{ [feed]: page }] });
      const apply = await prepareTickMirror(db, item.uuid, auth.generation, readOwner, fetch as GraphQLFetch, client);
      await apply?.(null);
      expect(fetch).toHaveBeenCalledWith(GET_MY_CLIMB_OPINION, source);
      expect(await readClimbOpinionLocal(db, 'owner', source)).toEqual(withdrawal);
      client.clear();
    },
  );

  it('commits both angles before reopening offline, keeping tick snapshots separate', async () => {
    const fetch = mockFetch((angle) => (angle === 40 ? withdrawal : updated));
    const apply = await prepareTickMirror(db, 'tick', auth.generation, readOwner, fetch as GraphQLFetch);
    expect(await apply?.(edit)).toEqual(updated);
    expect(fetch).toHaveBeenCalledWith(GET_MY_CLIMB_OPINION, source);
    expect(fetch).toHaveBeenCalledWith(GET_MY_CLIMB_OPINION, destination);
    expect(await readClimbOpinionLocal(db, 'owner', source)).toEqual(withdrawal);
    expect(await readClimbOpinionLocal(db, 'owner', destination)).toEqual(updated);
    expect((await getTicksLocal(db, { boardType: 'kilter' }, 'owner'))?.ticks).toMatchObject([
      { uuid: 'tick', angle: 45, difficulty: 19, currentOpinion: updated, comment: 'Updated' },
    ]);
  });

  it.each([true, false])('uses the server result on delete with a sibling present = %s', async (remaining) => {
    if (remaining) {
      await db.execAsync(`INSERT INTO boardsesh_ticks (uuid, board_type, climb_uuid, user_id, status, angle, quality, climbed_at)
        VALUES ('other','kilter','problem','owner','attempt',40,NULL,'2025-12-01T00:00:00Z')`);
    }
    const expected = remaining ? original : withdrawal;
    const fetch = mockFetch(() => expected);
    const apply = await prepareTickMirror(db, 'tick', auth.generation, readOwner, fetch as GraphQLFetch);
    await apply?.(null);
    expect(fetch).toHaveBeenCalledOnce();
    expect(await readClimbOpinionLocal(db, 'owner', source)).toEqual(expected);
    const logbook = await getTicksLocal(db, { boardType: 'kilter' }, 'owner');
    expect(logbook?.ticks).toHaveLength(remaining ? 1 : 0);
    if (remaining) {
      expect(logbook?.ticks[0]).toMatchObject({ uuid: 'other', effectiveQuality: null, currentOpinion: original });
    }
  });

  it.each([false, true])(
    'falls back to remaining local ticks on a failed delete read, sibling = %s',
    async (sibling) => {
      if (sibling) {
        await db.execAsync(`INSERT INTO boardsesh_ticks (uuid, board_type, climb_uuid, user_id, status, angle, climbed_at)
        VALUES ('other','kilter','problem','owner','attempt',40,'2026-01-01T00:00:00Z')`);
      }
      await db.runAsync("INSERT OR REPLACE INTO sync_meta (key,value) VALUES ('checkpoint:board_climb_ratings','old')");
      const apply = await prepareTickMirror(db, 'tick', auth.generation, readOwner, async () => {
        throw new Error('disconnected');
      });
      await apply?.(null);
      expect(await db.getFirstAsync("SELECT 1 FROM sync_meta WHERE key='checkpoint:board_climb_ratings'")).toBeNull();
      expect(await readClimbOpinionLocal(db, 'owner', source)).toMatchObject(
        sibling ? original : { quality: null, difficulty: null },
      );
    },
  );

  it.each(['create', 'update'] as const)('waits for a pending %s before a direct mutation', async (operation) => {
    const fetch = mockFetch(() => withdrawal);
    const prepare = () => prepareTickMirror(db, 'tick', auth.generation, readOwner, fetch as GraphQLFetch);
    await enqueue(
      db,
      'boardsesh_ticks',
      operation,
      { ...source, uuid: 'tick' },
      operation === 'create' ? 'tick' : 'edit',
      {
        entityKey: 'tick',
      },
    );
    await expect(prepare()).rejects.toThrow(/pending tick/i);
    expect(fetch).not.toHaveBeenCalled();
    const [pending] = await peekPending(db);
    await db.runAsync('DELETE FROM pending_mutations WHERE id = ?', [pending.id]);
    const apply = await prepare();
    await apply?.(null);
    expect(await db.getFirstAsync('SELECT uuid FROM boardsesh_ticks')).toBeNull();
  });

  it.each(['update', 'delete'] as const)(
    'reconciles a confirmed %s if an edit arrived in flight',
    async (operation) => {
      const fetch = mockFetch(() => (operation === 'delete' ? withdrawal : original));
      const apply = await prepareTickMirror(db, 'tick', auth.generation, readOwner, fetch as GraphQLFetch);
      await enqueue(db, 'boardsesh_ticks', 'update', { ...source, uuid: 'tick' }, 'edit', { entityKey: 'tick' });
      await apply?.(operation === 'delete' ? null : edit);
      const row = await db.getFirstAsync('SELECT angle FROM boardsesh_ticks');
      expect(row).toEqual(operation === 'delete' ? null : { angle: 40 });
      expect(await peekPending(db)).toHaveLength(1);
    },
  );

  it('bounds a stalled read and preserves only the explicitly cleared field', async () => {
    const apply = await prepareTickMirror(
      db,
      'tick',
      auth.generation,
      readOwner,
      async () => new Promise<never>(() => {}),
    );
    vi.useFakeTimers();
    try {
      const result = apply?.(
        { ...edit, angle: 40, difficulty: null },
        { difficultyEdited: true, difficulty: null, opinionAt: second },
      );
      await vi.advanceTimersByTimeAsync(3000);
      expect(await result).toMatchObject({ ...original, difficulty: null, difficultyUpdatedAt: second });
      expect(await db.getFirstAsync('SELECT difficulty FROM boardsesh_ticks')).toEqual({ difficulty: null });
    } finally {
      vi.useRealTimers();
    }
  });

  it('preserves a confirmed replay clear after its overlay is removed without replacing newer decisions', async () => {
    await enqueue(
      db,
      'boardsesh_ticks',
      'create',
      { ...source, difficultyEdited: true, difficulty: null, qualityEdited: true, quality: null, opinionAt: second },
      'replay',
    );
    const [queued] = await peekPending(db);
    const latest = '2026-12-01T00:00:00.000Z';
    await writeSyncedClimbOpinion(db, 'owner', { ...original, quality: 5, ratingUpdatedAt: latest });
    await acknowledgeTickWrite(
      db,
      queued,
      async () => {
        throw new Error('disconnected');
      },
      auth.generation,
      readOwner,
    );
    expect((await readClimbOpinionState(db, 'owner', source))?.cached).toMatchObject({
      quality: 5,
      ratingUpdatedAt: latest,
      difficulty: null,
      difficultyUpdatedAt: second,
    });
  });

  it('keeps a concurrent pending clear over a newly fetched base', async () => {
    const fetch = mockFetch(() => ({ ...updated, angle: 40 }));
    const apply = await prepareTickMirror(db, 'tick', auth.generation, readOwner, fetch as GraphQLFetch);
    await enqueue(
      db,
      'boardsesh_ticks',
      'create',
      { ...source, difficultyEdited: true, difficulty: null, opinionAt: second },
      'another',
    );
    expect(await apply?.({ ...edit, angle: 40 })).toMatchObject({ quality: 5, difficulty: null });
    expect(await readClimbOpinionState(db, 'owner', source)).toMatchObject({
      cached: { quality: 5, difficulty: 22 },
      pending: { difficulty: null, difficultyUpdatedAt: second },
    });
  });

  it('keeps a newer concurrent grade without losing the server’s independent star change', async () => {
    const fetch = mockFetch(() => ({ ...original, quality: null, ratingUpdatedAt: second }));
    const apply = await prepareTickMirror(db, 'tick', auth.generation, readOwner, fetch as GraphQLFetch);
    await writeSyncedClimbOpinion(db, 'owner', { ...original, difficulty: 25, difficultyUpdatedAt: second });
    await apply?.({ ...edit, angle: 40, quality: null });
    expect(await readClimbOpinionLocal(db, 'owner', source)).toEqual({
      ...source,
      quality: null,
      difficulty: 25,
      ratingUpdatedAt: second,
      difficultyUpdatedAt: second,
    });
  });

  it('accepts an enabled empty opinion as an answer even without clocks', async () => {
    const empty = { ...withdrawal, difficultyUpdatedAt: null, ratingUpdatedAt: null };
    const fetch = mockFetch(() => empty);
    const apply = await prepareTickMirror(db, 'tick', auth.generation, readOwner, fetch as GraphQLFetch);
    await apply?.(null);
    expect(await readClimbOpinionLocal(db, 'owner', source)).toEqual(empty);
  });

  it('declines a mismatched owner and a response received after an account switch', async () => {
    const fetch = mockFetch(() => {
      auth.generation++;
      return withdrawal;
    });
    expect(
      await prepareTickMirror(db, 'tick', auth.generation, async () => 'other', fetch as GraphQLFetch),
    ).toBeUndefined();
    const apply = await prepareTickMirror(db, 'tick', auth.generation, readOwner, fetch as GraphQLFetch);
    await apply?.(null);
    expect(fetch).toHaveBeenCalledOnce();
    expect(await readClimbOpinionLocal(db, 'owner', source)).toEqual(original);
    expect(await db.getFirstAsync('SELECT uuid FROM boardsesh_ticks')).toEqual({ uuid: 'tick' });
  });

  it('checks the owner stamp under the write lock too', async () => {
    const fetch: GraphQLFetch = async <Response>() => {
      await clearLocalUserId(db);
      await stampLocalUserId(db, 'other');
      return { getMyClimbOpinion: withdrawal } as Response;
    };
    const apply = await prepareTickMirror(db, 'tick', auth.generation, readOwner, fetch);
    await apply?.(null);
    expect(await db.getFirstAsync('SELECT * FROM board_climb_ratings')).toBeNull();
    expect(await db.getFirstAsync('SELECT uuid FROM boardsesh_ticks')).toEqual({ uuid: 'tick' });
  });

  it('honours a disabled server while keeping the successful tick mutation', async () => {
    const fetch = mockFetch(() => null);
    const apply = await prepareTickMirror(db, 'tick', auth.generation, readOwner, fetch as GraphQLFetch);
    await apply?.(edit);
    expect(await readClimbOpinionLocal(db, 'owner', source)).toBeNull();
    expect(await db.getFirstAsync('SELECT angle FROM boardsesh_ticks')).toEqual({ angle: 45 });
  });

  it('retries only a rejected revision field against an older API', async () => {
    const fetch = mockFetch(() => withdrawal);
    fetch.mockRejectedValueOnce({
      response: { errors: [{ message: 'Cannot query field "updatedAt" on type "ClimbOpinion".' }] },
    });
    const apply = await prepareTickMirror(db, 'tick', auth.generation, readOwner, fetch as GraphQLFetch);
    await apply?.(null);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(fetch.mock.calls[0][0]).toContain('updatedAt');
    expect(fetch.mock.calls[1][0]).not.toContain('updatedAt');
    expect(await readClimbOpinionLocal(db, 'owner', source)).toEqual(withdrawal);
  });

  it('refreshes both keys on acknowledgement even if the device expected another tick at the source', async () => {
    const fetch = mockFetch((angle) => (angle === 40 ? withdrawal : updated));
    await db.execAsync("UPDATE boardsesh_ticks SET climb_uuid = 'retired', angle = 45");
    await enqueue(
      db,
      'boardsesh_ticks',
      'update',
      { ...destination, uuid: 'tick', climbUuid: 'retired', previousAngle: 40 },
      'move',
      { entityKey: 'tick' },
    );
    const [queued] = await peekPending(db);
    await acknowledgeTickWrite(db, queued, fetch as GraphQLFetch, auth.generation, readOwner);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(await readClimbOpinionLocal(db, 'owner', source)).toEqual(withdrawal);
    expect(await readClimbOpinionLocal(db, 'owner', destination)).toEqual(updated);
    expect(await db.getFirstAsync('SELECT climb_uuid FROM boardsesh_ticks')).toEqual({ climb_uuid: 'problem' });
  });

  it('does not turn a failed follow-up read into a failed replay', async () => {
    await enqueue(db, 'boardsesh_ticks', 'create', { ...source, qualityEdited: true, quality: 3 }, 'create');
    const [queued] = await peekPending(db);
    const fetch: GraphQLFetch = async () => {
      throw new Error('disconnected');
    };
    await expect(acknowledgeTickWrite(db, queued, fetch, auth.generation, readOwner)).resolves.toBeUndefined();
    expect(report).toHaveBeenCalledOnce();
    expect((await readClimbOpinionState(db, 'owner', source))?.cached).toEqual(original);
  });
});
