import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach } from 'vite-plus/test';
import { eq } from 'drizzle-orm';
import * as dbSchema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import { pubsub } from '../pubsub/index';
import { redisClientManager } from '../redis/client';
import { compSubscriptions } from '../graphql/resolvers/comps';
import { COMP_STALE_AFTER_MS, runCompStaleSweep } from '../services/comp-stale-sweep';
import { anonCtx, restoreGymCompsFlag, seedCompWorld, setGymCompsFlag, type CompSeed } from './helpers/comps-fixtures';
import { control, liveWorld, score, setCategoryActivity, top } from './helpers/comps-live-fixtures';

/**
 * The stale comp sweep (docs/product/gym-comps.md, "When nobody ends a
 * category"): a category live or paused for an hour with no score and no host
 * move is ended, and the board hears about it.
 */

let seed: CompSeed;

// The streams run over Redis wherever it is configured (CI sets REDIS_URL), as
// the server does after pubsub.initialize(); without it they stay in-process.
beforeAll(async () => {
  await pubsub.initialize();
  if (process.env.REDIS_URL) {
    expect(pubsub.isRedisConnected()).toBe(true);
  }
});

afterAll(async () => {
  if (pubsub.isRedisConnected()) {
    await redisClientManager.disconnect().catch(() => {});
  }
});

beforeEach(async () => {
  seed = await seedCompWorld();
});

afterEach(() => {
  restoreGymCompsFlag();
});

const MINUTE_MS = 60 * 1000;

async function categoryStatus(categoryUuid: string) {
  const [row] = await db
    .select({ status: dbSchema.compCategories.status, finishedAt: dbSchema.compCategories.finishedAt })
    .from(dbSchema.compCategories)
    .where(eq(dbSchema.compCategories.uuid, categoryUuid));
  return row;
}

type Stream = AsyncIterator<Record<string, unknown>> & { return?: (value?: unknown) => Promise<unknown> };

function boardStream(ctx: ConnectionContext = anonCtx()): Stream {
  return compSubscriptions.boardComp.subscribe(null, { boardUuid: seed.board.uuid }, ctx) as Stream;
}

describe('runCompStaleSweep', () => {
  it('ends a category idle for an hour and tells the board', async () => {
    const world = await liveWorld(seed, { start: true });
    const now = new Date();
    await setCategoryActivity(world.categoryUuid, new Date(now.getTime() - COMP_STALE_AFTER_MS - MINUTE_MS));
    const stream = boardStream();
    try {
      await stream.next();
      expect(await runCompStaleSweep(now)).toEqual({ ended: 1, failures: 0 });

      const row = await categoryStatus(world.categoryUuid);
      expect(row.status).toBe('finished');
      expect(row.finishedAt).not.toBeNull();
      const published = (await stream.next()).value as { boardComp: { phase: string; comp: { status: string } } };
      expect(published.boardComp.phase).toBe('finished');
      expect(published.boardComp.comp.status).toBe('finished');
    } finally {
      await stream.return?.();
    }
    // A host can carry on.
    expect((await control('reopenCompCategory', world.categoryUuid)).status).toBe('applied');
  });

  it('ends a paused category too, and leaves one with recent activity', async () => {
    const world = await liveWorld(seed, { start: true });
    await control('pauseCompCategory', world.categoryUuid);
    const now = new Date();
    await setCategoryActivity(world.categoryUuid, new Date(now.getTime() - COMP_STALE_AFTER_MS + MINUTE_MS));
    expect(await runCompStaleSweep(now)).toEqual({ ended: 0, failures: 0 });
    expect((await categoryStatus(world.categoryUuid)).status).toBe('paused');

    await setCategoryActivity(world.categoryUuid, new Date(now.getTime() - 2 * COMP_STALE_AFTER_MS));
    expect(await runCompStaleSweep(now)).toEqual({ ended: 1, failures: 0 });
    expect((await categoryStatus(world.categoryUuid)).status).toBe('finished');
  });

  it('counts a score batch as activity', async () => {
    const world = await liveWorld(seed, { start: true });
    await setCategoryActivity(world.categoryUuid, new Date(Date.now() - 2 * COMP_STALE_AFTER_MS));
    await score(world.categoryUuid, [top(world.entrants.Ana, world.rungs[0])]);
    expect(await runCompStaleSweep(new Date())).toEqual({ ended: 0, failures: 0 });
    expect((await categoryStatus(world.categoryUuid)).status).toBe('live');
  });

  it('does nothing while the gym-comps flag is off', async () => {
    const world = await liveWorld(seed, { start: true });
    await setCategoryActivity(world.categoryUuid, new Date(Date.now() - 2 * COMP_STALE_AFTER_MS));
    setGymCompsFlag(false);
    expect(await runCompStaleSweep(new Date())).toEqual({ ended: 0, failures: 0 });
    expect((await categoryStatus(world.categoryUuid)).status).toBe('live');
  });
});
