import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { eq, sql } from 'drizzle-orm';
import { applyAuroraAscents, applyAuroraBids } from '@boardsesh/aurora-sync/apply-user-logbook';
import { applyLogs, type PowerSyncOp } from '@boardsesh/kilter-sync';
import { createDb } from '@boardsesh/db/client';
import { acquireUserTickMutationLock, selectDeletedUpstreamTickIds } from '@boardsesh/db/queries';
import { auroraCredentials, boardseshTicks, syncDeletions, userDeletedUpstreamTicks } from '@boardsesh/db/schema';
import type { AuroraBoardName, ConnectionContext } from '@boardsesh/shared-schema';
import { db, runWithDatabaseTransaction } from '../db/client';
import { tickMutations } from '../graphql/resolvers/ticks/mutations';
import { deleteAuroraCredential } from '../services/aurora-credentials';

vi.mock('../graphql/resolvers/ticks/debounced-climb-stats-publisher', () => ({
  queueClimbStatsRecompute: vi.fn(),
  recomputeClimbStatsNow: vi.fn(),
}));

const userId = 'user-123';
const context: ConnectionContext = { userId, isAuthenticated: true, connectionId: 'delete-test', transport: 'ws' };
const climbUuid = 'test-climb';
const climbedAt = '2025-02-01T12:00:00.000Z';
const angle = 35;
const noStats = async () => {};
const remove = (uuid: string) => tickMutations.deleteTick(null, { uuid }, context);
const ticks = () => db.select().from(boardseshTicks).where(eq(boardseshTicks.userId, userId));
const remembered = () => db.select().from(userDeletedUpstreamTicks).where(eq(userDeletedUpstreamTicks.userId, userId));
const link = async (boardType: AuroraBoardName) => {
  await db.insert(auroraCredentials).values({ userId, boardType });
};

function log(logUuid: string, changes: Record<string, unknown> = {}): PowerSyncOp {
  return {
    op_id: '1',
    op: 'PUT',
    object_type: 'logs',
    object_id: logUuid,
    data: {
      log_uuid: logUuid,
      climb_uuid: climbUuid,
      angle,
      flashed: 1,
      topped: 1,
      attempts: 1,
      created_at: climbedAt,
      ...changes,
    },
  };
}

function pullKilter(...ops: PowerSyncOp[]) {
  return db.transaction((tx) =>
    applyLogs(tx, userId, ops, new Map([['kilter:' + climbUuid, climbUuid]]), () => {}, noStats),
  );
}

function pullAurora(board: AuroraBoardName, kind: 'ascents' | 'bids', ...ids: string[]) {
  const apply = kind === 'ascents' ? applyAuroraAscents : applyAuroraBids;
  const rows = ids.map((uuid) => ({
    uuid,
    climb_uuid: climbUuid,
    angle,
    attempt_id: 1,
    climbed_at: '2025-02-01 12:00:00',
  }));
  return db.transaction((tx) => apply(tx, board, userId, rows, noStats));
}

async function localTick(overrides: Partial<typeof boardseshTicks.$inferInsert> = {}) {
  const [tick] = await db
    .insert(boardseshTicks)
    .values({
      uuid: 'local-tick',
      userId,
      boardType: 'kilter',
      climbUuid,
      angle,
      climbedAt,
      status: 'flash',
      ...overrides,
    })
    .returning();
  return tick;
}

beforeEach(async () => {
  await db.delete(boardseshTicks).where(eq(boardseshTicks.userId, userId));
  await db.delete(userDeletedUpstreamTicks).where(eq(userDeletedUpstreamTicks.userId, userId));
  await db.delete(auroraCredentials).where(eq(auroraCredentials.userId, userId));
});

describe('logbook deletion across one-way sync', () => {
  it('deletes a Kilter flash once, keeps the offline marker and allows a repeat', async () => {
    await link('kilter');
    await pullKilter(log('original'));
    const [tick] = await ticks();
    expect(tick).toMatchObject({ origin: 'kilter_pull', status: 'flash', angle });
    expect(await remove(tick.uuid)).toBe(true);
    expect(await db.select().from(syncDeletions).where(eq(syncDeletions.recordId, tick.uuid))).toHaveLength(1);
    await pullKilter(log('original'));
    await pullKilter(log('original', { angle: 40 }), log('new'));
    expect(await ticks()).toMatchObject([{ kilterId: 'new', angle }]);
    expect(await remembered()).toMatchObject([{ upstreamId: 'original', upstreamSource: 'kilter' }]);
  });

  it('does not let a deleted attempt reclaim a new local entry at the same instant', async () => {
    await link('kilter');
    const op = log('attempt', { topped: 0, flashed: 0 });
    await localTick({ status: 'attempt' });
    await pullKilter(op);
    expect(await ticks()).toMatchObject([{ origin: 'native', kilterId: 'attempt' }]);
    await remove('local-tick');
    await localTick({ status: 'attempt', uuid: 'later' });
    await pullKilter(op);
    expect(await ticks()).toMatchObject([{ uuid: 'later', kilterId: null }]);
  });

  it('remembers the exact log during a split REMOVE and replacement PUT', async () => {
    await link('kilter');
    await pullKilter(log('split'));
    await pullKilter({ ...log('split'), op: 'REMOVE', data: undefined });
    const [tick] = await ticks();
    expect(tick).toMatchObject({ kilterDetachedId: 'split', kilterId: null });
    await remove(tick.uuid);
    await pullKilter(log('split'));
    expect(await ticks()).toEqual([]);
  });

  it('does not suppress an ID already linked to another live tick', async () => {
    await link('kilter');
    await pullKilter(log('active'));
    const [live] = await ticks();
    await localTick({ angle: 45, kilterDetachedAt: climbedAt, kilterDetachedId: 'active' });
    await remove('local-tick');
    expect(await remembered()).toEqual([]);
    await pullKilter(log('active', { angle: 40 }));
    expect(await ticks()).toMatchObject([{ uuid: live.uuid, kilterId: 'active', angle: 40 }]);
  });

  it.each(['insert', 'adoption'] as const)('retiring a moved ID survives another replay after %s', async (mode) => {
    await link('kilter');
    await pullKilter(log('moved'));
    const [original] = await ticks();
    if (mode === 'adoption') {
      await localTick({ angle: 45 });
    }
    const detach = { ...log('moved'), op: 'REMOVE' as const, data: undefined };
    const replacement = log('moved', { angle: 45 });
    await pullKilter(detach);
    await pullKilter(replacement);
    expect((await ticks()).find((entry) => entry.uuid === original.uuid)).toMatchObject({
      kilterDetachedId: null,
      kilterDetachedAt: expect.any(String),
    });
    await pullKilter(detach);
    await remove(original.uuid);
    expect(await remembered()).toEqual([]);
    await pullKilter(replacement);
    expect(await ticks()).toMatchObject([{ angle: 45, kilterId: 'moved' }]);
  });

  it.each(['tension', 'decoy', 'soill', 'touchstone', 'grasshopper'] as const)(
    'protects %s sends and bids on replay',
    async (board) => {
      await link(board);
      await pullAurora(board, 'ascents', 'send');
      await pullAurora(board, 'bids', 'attempt');
      const entries = await ticks();
      expect(entries).toHaveLength(2);
      for (const entry of entries) {
        await remove(entry.uuid);
      }
      await pullAurora(board, 'ascents', 'send');
      await pullAurora(board, 'bids', 'attempt');
      expect(await ticks()).toEqual([]);
      expect((await remembered()).map((row) => row.upstreamId).sort()).toEqual(['attempt', 'send']);
    },
  );

  it('remembers all upstream IDs of a collapsed Aurora ascent', async () => {
    await link('tension');
    await pullAurora('tension', 'ascents', 'copy-b', 'copy-a');
    const entries = await ticks();
    expect(entries).toHaveLength(2);
    await remove(entries.find((entry) => entry.auroraId === 'copy-a')!.uuid);
    await pullAurora('tension', 'ascents', 'copy-a', 'copy-b');
    expect(await ticks()).toEqual([]);
    expect(await remembered()).toHaveLength(2);
  });

  it('ignores local and synthetic IDs but remembers an adopted file import', async () => {
    await link('tension');
    await localTick({ boardType: 'tension' });
    await remove('local-tick');
    await localTick({ boardType: 'tension', origin: 'json_import', auroraId: 'json-import-old' });
    await remove('local-tick');
    expect(await remembered()).toEqual([]);
    await localTick({ boardType: 'tension', origin: 'json_import', auroraId: 'json-import-claimed' });
    await pullAurora('tension', 'ascents', 'adopted');
    expect(await ticks()).toMatchObject([{ origin: 'json_import', auroraId: 'adopted' }]);
    await remove('local-tick');
    expect(await remembered()).toMatchObject([{ upstreamId: 'adopted' }]);
  });

  it('scopes exclusions by owner, board and source, resetting only the disconnected board', async () => {
    await link('kilter');
    await link('tension');
    await pullKilter(log('common'));
    await remove((await ticks())[0].uuid);
    for (const [owner, board, source] of [
      ['other', 'kilter', 'kilter'],
      [userId, 'tension', 'kilter'],
      [userId, 'kilter', 'aurora'],
    ] as const) {
      expect(await selectDeletedUpstreamTickIds(db, owner, board, source, ['common'])).toEqual(new Set());
    }
    await pullAurora('tension', 'ascents', 'common');
    await remove((await ticks())[0].uuid);
    await deleteAuroraCredential(userId, 'kilter');
    await link('kilter');
    await pullKilter(log('common'));
    expect(await ticks()).toMatchObject([{ kilterId: 'common' }]);
    expect(await remembered()).toMatchObject([{ boardType: 'tension' }]);
    await deleteAuroraCredential(userId, 'tension');
    await link('tension');
    await pullAurora('tension', 'ascents', 'common');
    expect(await ticks()).toHaveLength(2);
  });

  it('does not recreate a marker when deleting a retained tick after unlink', async () => {
    await link('kilter');
    await pullKilter(log('after-unlink'));
    await deleteAuroraCredential(userId, 'kilter');
    await remove((await ticks())[0].uuid);
    expect(await remembered()).toEqual([]);
  });

  it('keeps the link and deletion records when an import blocks unlink', async () => {
    await link('kilter');
    await pullKilter(log('busy'));
    await remove((await ticks())[0].uuid);
    await createDb().transaction(async (tx) => {
      await acquireUserTickMutationLock(tx, userId);
      await expect(deleteAuroraCredential(userId, 'kilter')).rejects.toMatchObject({
        extensions: { code: 'TICK_LOCK_BUSY' },
      });
    });
    expect(await db.select().from(auroraCredentials).where(eq(auroraCredentials.userId, userId))).toHaveLength(1);
    expect(await remembered()).toMatchObject([{ upstreamId: 'busy' }]);
  }, 15_000);

  it('a concurrent sync waits for deleteTick and reads the committed marker', async () => {
    await link('kilter');
    await pullKilter(log('race'));
    const [original] = await ticks();
    // Bypass the resolver's async-local transaction for the racing sync.
    let replay: Promise<void> | undefined;
    try {
      await runWithDatabaseTransaction(async () => {
        await remove(original.uuid);
        replay = createDb().transaction((tx) => applyLogs(tx, userId, [log('race')], new Map(), () => {}, noStats));
        await vi.waitFor(
          async () => {
            const blocked = await db.execute(sql`
            SELECT 1 FROM pg_locks
            WHERE locktype = 'advisory' AND NOT granted
              AND pg_backend_pid() = ANY(pg_blocking_pids(pid))
          `);
            expect(blocked).toHaveLength(1);
          },
          { timeout: 4000 },
        );
      });
    } finally {
      await replay;
    }
    expect(await ticks()).toEqual([]);
  });

  it('rolls back both the marker and the deletion on failure', async () => {
    await link('kilter');
    await pullKilter(log('rollback'));
    const [original] = await ticks();
    await expect(
      runWithDatabaseTransaction(async () => {
        await remove(original.uuid);
        expect(await remembered()).toHaveLength(1);
        throw new Error('abort delete');
      }),
    ).rejects.toThrow('abort delete');
    expect(await ticks()).toMatchObject([{ uuid: original.uuid }]);
    expect(await remembered()).toEqual([]);
  });
});
