import { describe, it, expect, beforeEach, afterEach, vi } from 'vite-plus/test';
import { COMP_LOGBOOK_QUEUE } from '@boardsesh/db/job-queue-schema';
import { compMutations } from '../graphql/resolvers/comps';
import { COMP_STALE_AFTER_MS, runCompStaleSweep } from '../services/comp-stale-sweep';
import { authCtx, restoreGymCompsFlag, seedCompWorld, type CompSeed } from './helpers/comps-fixtures';
import {
  control,
  fall,
  judge,
  liveWorld,
  score,
  setCategoryActivity,
  top,
  voidOf,
} from './helpers/comps-live-fixtures';
import { COMP_CLIMBERS, insertCompClimbers } from './helpers/comps-entry-fixtures';

const sent = vi.hoisted(() => [] as Array<{ queue: string; data: unknown; options: Record<string, unknown> }>);

vi.mock('../services/job-queue', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/job-queue')>()),
  // A queue that records what was sent; the transactional handle is not exercised here.
  getJobQueue: () => ({
    send: async (queue: string, data: unknown, options: Record<string, unknown>) => {
      sent.push({ queue, data, options });
      return 'job-id';
    },
  }),
  enqueueOn: () => 'transaction-handle',
}));

/**
 * When the comp logbook writer is queued (docs/product/gym-comps.md, "When it
 * runs"): after a category ends (host or stale sweep), is published, has a go
 * voided while finished, or has an entry claimed once it is over. Never while
 * it is still running.
 */

let seed: CompSeed;

beforeEach(async () => {
  seed = await seedCompWorld();
  await insertCompClimbers();
  sent.length = 0;
});

afterEach(() => {
  restoreGymCompsFlag();
});

const queuedFor = () =>
  sent.map((job) => ({ queue: job.queue, data: job.data, singletonKey: job.options.singletonKey, db: job.options.db }));

describe('queueing the comp logbook write', () => {
  it('queues on End, on Publish and on a void after End, inside the move’s transaction', async () => {
    const world = await liveWorld(seed, { consenting: ['Ana'], start: true });
    const anaFall = fall(world.entrants.Ana, world.rungs[0]);
    const anaTop = top(world.entrants.Ana, world.rungs[0]);
    await score(world.categoryUuid, [anaFall, anaTop]);
    // Scoring and voiding while it runs queue nothing: the results are not final.
    await score(world.categoryUuid, [voidOf(anaFall.id)]);
    await control('pauseCompCategory', world.categoryUuid);
    expect(sent).toEqual([]);

    await control('endCompCategory', world.categoryUuid);
    const expected = {
      queue: COMP_LOGBOOK_QUEUE,
      data: { categoryUuid: world.categoryUuid },
      singletonKey: world.categoryUuid,
      db: 'transaction-handle',
    };
    expect(queuedFor()).toEqual([expected]);

    await score(world.categoryUuid, [voidOf(anaTop.id)]);
    await control('publishCompCategory', world.categoryUuid);
    expect(queuedFor()).toEqual([expected, expected, expected]);
  });

  it('queues when the stale sweep ends a category', async () => {
    const world = await liveWorld(seed, { start: true });
    const now = new Date();
    await setCategoryActivity(world.categoryUuid, new Date(now.getTime() - COMP_STALE_AFTER_MS - 60_000));
    expect(await runCompStaleSweep(now)).toEqual({ ended: 1, failures: 0 });
    expect(queuedFor().map((job) => job.data)).toEqual([{ categoryUuid: world.categoryUuid }]);
  });

  it('queues a claim made after the category is over, and not one made before', async () => {
    const world = await liveWorld(seed, { consenting: ['Fay', 'Gus'] });
    const tokenFor = async (entrantUuid: string) =>
      (await compMutations.createCompEntryClaimToken(null, { entrantUuid }, judge())).token;
    await compMutations.claimCompEntry(null, { token: await tokenFor(world.entrants.Fay) }, authCtx(COMP_CLIMBERS.ana));
    await control('startCompCategory', world.categoryUuid);
    expect(sent).toEqual([]);

    await control('endCompCategory', world.categoryUuid);
    sent.length = 0;
    await compMutations.claimCompEntry(null, { token: await tokenFor(world.entrants.Gus) }, authCtx(COMP_CLIMBERS.ben));
    expect(queuedFor().map((job) => job.data)).toEqual([{ categoryUuid: world.categoryUuid }]);
  });
});
