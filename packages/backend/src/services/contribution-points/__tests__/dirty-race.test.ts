/**
 * The outbox race (plan 5.4 step 3, review finding 21): a writer that commits
 * while the worker is replanning the same key must not lose its change. The
 * worker deletes a key only where `seq` is still what it read, and every
 * writer bumps `seq`, so the key survives for the next run.
 *
 * The replan is wrapped so a second writer commits, on its own connection,
 * after the worker has read its facts and before it clears the outbox.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import { inArray } from 'drizzle-orm';
import { users } from '@boardsesh/db/schema';

const { midReplan } = vi.hoisted(() => ({ midReplan: { hook: null as null | (() => Promise<void>) } }));

vi.mock('../replan', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../replan')>();
  return {
    ...actual,
    replanScopes: async (...args: Parameters<typeof actual.replanScopes>) => {
      const plan = await actual.replanScopes(...args);
      const hook = midReplan.hook;
      midReplan.hook = null;
      await hook?.();
      return plan;
    },
  };
});
vi.mock('../../analytics/posthog', () => ({ captureBackendEvent: vi.fn(() => true) }));
vi.mock('../../../events', () => ({ publishSocialEvent: vi.fn(async () => undefined) }));
vi.mock('../../../graphql/resolvers/ticks/debounced-climb-stats-publisher', () => ({
  queueClimbStatsRecompute: vi.fn(),
  recomputeClimbStatsNow: vi.fn(async () => {}),
}));
vi.mock('../../../graphql/resolvers/sessions/debounced-stats-publisher', () => ({
  publishDebouncedSessionStats: vi.fn(),
}));
vi.mock('../../../graphql/resolvers/board-presence/stats', () => ({ queueBoardStatsPublish: vi.fn() }));

import { db } from '../../../db/client';
import { setupWorkerDatabase } from '../../../__tests__/worker-db';
import { setContentPrivacy } from '../../privacy';
import {
  ALL_USERS,
  dirtyKeys,
  resetLedger,
  rowStates,
  saveThirdSetterSend,
  seedAccountsAndClimbs,
  SENDER,
  sendFirstTwoSetters,
  SETTERS,
  settleAndRun,
} from './fixtures';

beforeAll(async () => {
  await setupWorkerDatabase();
});

beforeEach(async () => {
  await seedAccountsAndClimbs();
  await resetLedger();
});

afterAll(async () => {
  await resetLedger();
  await db.delete(users).where(inArray(users.id, ALL_USERS));
});

describe('contribution outbox race', () => {
  it('replans a key again when a writer bumps it mid-replan', async () => {
    await sendFirstTwoSetters();
    const tickUuid = await saveThirdSetterSend(5);
    await settleAndRun();
    const live = await rowStates();
    const shareWith = (audience: 'followers' | 'only_me') =>
      db.transaction((tx) => setContentPrivacy(tx, SENDER, 'tick', tickUuid, audience, 0));

    // Followers still earns, so this replan plans nothing; the writer then hides the
    // send and commits before the worker clears the key it read.
    await shareWith('followers');
    midReplan.hook = () => shareWith('only_me');
    const raced = await settleAndRun();
    expect(midReplan.hook).toBeNull();
    expect(raced.revoked).toBe(0);
    expect(await rowStates()).toEqual(live);
    expect(await dirtyKeys()).toEqual([`tick:${tickUuid}`]);

    const next = await settleAndRun();
    expect(next.revoked).toBeGreaterThan(0);
    const thirdSetterRows = (await rowStates()).filter(([userId]) => userId === SETTERS[2]);
    expect(thirdSetterRows.map(([, , revoked, reason]) => [revoked, reason])).toEqual([
      [true, 'send_private'],
      [true, 'send_private'],
      [true, 'send_private'],
    ]);
    expect(await dirtyKeys()).toEqual([]);
  });
});
