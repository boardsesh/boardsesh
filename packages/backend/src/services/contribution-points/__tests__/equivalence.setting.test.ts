/**
 * Rebuild equals incremental for setting rows (#8409, plan 7.1): the targeted
 * cases where one write moves a row's cause, a batch or a sender's diversity.
 * Each script runs through the real resolvers with the worker after every
 * step, then `assertRebuildEquivalence` rebuilds and compares.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test';

vi.mock('../../analytics/posthog', () => ({ captureBackendEvent: vi.fn(() => true) }));
vi.mock('../../../events', () => ({ publishSocialEvent: vi.fn(async () => undefined) }));
vi.mock('../../../lib/web-revalidate', () => ({ notifyClimbRevalidated: vi.fn(async () => undefined) }));
vi.mock('../../../graphql/resolvers/ticks/debounced-climb-stats-publisher', () => ({
  queueClimbStatsRecompute: vi.fn(),
  recomputeClimbStatsNow: vi.fn(async () => {}),
}));
vi.mock('../../../graphql/resolvers/sessions/debounced-stats-publisher', () => ({
  publishDebouncedSessionStats: vi.fn(),
}));
vi.mock('../../../graphql/resolvers/board-presence/stats', () => ({ queueBoardStatsPublish: vi.fn() }));

import { setupWorkerDatabase } from '../../../__tests__/worker-db';
import { createScriptRunner, type ScriptAction } from './scripted/actions';
import {
  assertRebuildEquivalence,
  EQ_CLIMBS,
  EQ_USERS,
  resetEquivalenceWorld,
  snapshotLedger,
  useScriptClock,
  withSessionTimeZone,
} from './harness';

const [SETTER_ONE, SETTER_TWO, SETTER_THREE, SETTER_FOUR, SENDER, LATE_SENDER] = EQ_USERS;
const [CLIMB_ONE, CLIMB_TWO, CLIMB_THREE, CLIMB_FOUR] = EQ_CLIMBS;
const DAY_MS = 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 240_000;

/** The sender's sends on the first three setters' climbs, which vest their setting rows. */
function diversitySends(userId: string, prefix: string, quality: number | null = 3): ScriptAction[] {
  return [CLIMB_ONE, CLIMB_TWO, CLIMB_THREE].map((climbUuid, index) => ({
    kind: 'send',
    label: `${prefix}-${index + 1}`,
    userId,
    climbUuid,
    quality,
  }));
}

async function liveRowsOf(userId: string) {
  return (await snapshotLedger()).live.filter((row) => row.userId === userId);
}

beforeAll(async () => {
  await setupWorkerDatabase();
});

beforeEach(async () => {
  useScriptClock();
  await resetEquivalenceWorld();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('contribution points rebuild equals incremental: setting', () => {
  it(
    'moves setting_send into the next month when the first send is deleted, built in Pacific/Auckland',
    async () => {
      // 10:00 UTC on 31 March is already 1 April in Auckland; the worker's
      // session reads there, and the rebuild reads in UTC.
      useScriptClock(new Date('2026-03-31T10:00:00Z'));
      const runner = createScriptRunner(withSessionTimeZone('Pacific/Auckland'));
      await runner.runAll(diversitySends(SENDER, 'first'));
      await runner.runAll([
        { kind: 'wait', ms: 14.5 * 60 * 60 * 1000 },
        { kind: 'send', label: 'next', userId: SENDER, climbUuid: CLIMB_ONE, quality: 5 },
      ]);
      const before = (await liveRowsOf(SETTER_ONE)).map((row) => [row.kind, row.earnedAt.slice(0, 7)]);
      expect(before).toEqual([
        ['setting_early', '2026-03'],
        ['setting_send', '2026-03'],
        ['setting_star', '2026-04'],
      ]);

      await runner.run({ kind: 'delete', label: 'first-1' });
      const after = (await liveRowsOf(SETTER_ONE)).map((row) => [row.kind, row.earnedAt.slice(0, 10), row.tickUuid]);
      const nextTick = runner.tickUuid('next');
      expect(after).toEqual([
        ['setting_early', '2026-04-01', nextTick],
        ['setting_send', '2026-04-01', nextTick],
        ['setting_star', '2026-04-01', nextTick],
      ]);
      await assertRebuildEquivalence(runner.deleted());
    },
    TIMEOUT_MS,
  );

  it(
    'takes back a send when a late send completes a catch-up batch',
    async () => {
      const runner = createScriptRunner();
      await runner.runAll(diversitySends(SENDER, 'diversity'));
      await runner.run({ kind: 'wait', ms: DAY_MS });
      for (let index = 1; index <= 7; index++) {
        await runner.runAll([
          { kind: 'send', label: `burst-${index}`, userId: SENDER, climbUuid: CLIMB_FOUR, quality: 4 },
          { kind: 'wait', ms: 10_000 },
        ]);
      }
      // Seven sends in 77 seconds are not a batch, so the fourth setter earns.
      expect((await liveRowsOf(SETTER_FOUR)).map((row) => row.kind)).toEqual([
        'setting_early',
        'setting_send',
        'setting_star',
      ]);

      // The eighth arrives from the offline outbox, climbed half a minute before it was sent.
      await runner.run({
        kind: 'send',
        label: 'late',
        userId: SENDER,
        climbUuid: CLIMB_FOUR,
        quality: 4,
        climbedAgoMs: 30_000,
      });
      expect(await liveRowsOf(SETTER_FOUR)).toEqual([]);
      expect((await liveRowsOf(SETTER_ONE)).length).toBe(2);
      await assertRebuildEquivalence(runner.deleted());
    },
    TIMEOUT_MS,
  );

  it(
    'takes back every setter’s rows when the sender’s third-setter send is deleted',
    async () => {
      const runner = createScriptRunner();
      // Past the late account's age gate, so both senders earn.
      await runner.run({ kind: 'wait', ms: 5 * DAY_MS });
      await runner.runAll(diversitySends(SENDER, 'sender', 5));
      await runner.runAll([
        { kind: 'send', label: 'late-1', userId: LATE_SENDER, climbUuid: CLIMB_ONE, quality: 4 },
        { kind: 'send', label: 'late-2', userId: LATE_SENDER, climbUuid: CLIMB_TWO },
        { kind: 'send', label: 'late-4', userId: LATE_SENDER, climbUuid: CLIMB_FOUR },
        { kind: 'replay', label: 'sender-3' },
      ]);
      const sourceSenders = async () =>
        [
          ...new Set(
            (await snapshotLedger()).live
              .filter((row) => String(row.kind).startsWith('setting_'))
              .map((row) => String(row.sourceId).split(':')[2]),
          ),
        ].sort();
      expect(await sourceSenders()).toEqual([SENDER, LATE_SENDER]);

      await runner.run({ kind: 'delete', label: 'sender-3' });
      expect(await sourceSenders()).toEqual([LATE_SENDER]);
      expect(await liveRowsOf(SETTER_THREE)).toEqual([]);
      expect((await liveRowsOf(SETTER_TWO)).map((row) => row.kind)).toEqual(['setting_early', 'setting_send']);
      await assertRebuildEquivalence(runner.deleted());
    },
    TIMEOUT_MS,
  );
});
