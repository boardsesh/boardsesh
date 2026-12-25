/**
 * Rebuild equals incremental for setting rows (#8409, `science-alignment.md`
 * 2.3): a first send that moves into the next ISO week, and the sender-rank
 * boundary between `setting_early` (1-10) and `setting_later` (11-50), each
 * moved by one write. Each script runs through the real resolvers with the
 * worker after every step, then `assertRebuildEquivalence` rebuilds and
 * compares. The setter's 50-a-week cap is in the climbing equivalence test.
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
  EQ_CROWD,
  EQ_USERS,
  resetEquivalenceWorld,
  snapshotLedger,
  useScriptClock,
  withSessionTimeZone,
} from './harness';

const [SETTER_ONE, , , , SENDER] = EQ_USERS;
const [CLIMB_ONE] = EQ_CLIMBS;
const HOUR_MS = 60 * 60 * 1000;
const TIMEOUT_MS = 240_000;

async function settingRows(userId: string) {
  return (await snapshotLedger()).live.filter(
    (row) => row.userId === userId && String(row.kind).startsWith('setting_'),
  );
}

/** The setter's live rows as `sender kind`. */
async function rowsBySender(setterId: string) {
  return (await settingRows(setterId)).map((row) => `${String(row.sourceId).split(':')[2]} ${row.kind}`).sort();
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
    'moves setting_early into the next ISO week when the first send is deleted, built in Pacific/Auckland',
    async () => {
      // 20:00 UTC on Sunday 29 March is already Monday in Auckland; the worker's
      // session reads there, and the rebuild reads in UTC.
      useScriptClock(new Date('2026-03-29T20:00:00Z'));
      const runner = createScriptRunner(withSessionTimeZone('Pacific/Auckland'));
      await runner.runAll([
        { kind: 'send', label: 'first', userId: SENDER, climbUuid: CLIMB_ONE, quality: 3 },
        { kind: 'wait', ms: 5 * HOUR_MS },
        { kind: 'send', label: 'next', userId: SENDER, climbUuid: CLIMB_ONE, quality: 5 },
      ]);
      const placed = async () =>
        (await settingRows(SETTER_ONE)).map((row) => [row.kind, row.bucket, row.earnedAt.slice(0, 10), row.tickUuid]);
      expect(await placed()).toEqual([['setting_early', '2026-W13', '2026-03-29', runner.tickUuid('first')]]);

      await runner.run({ kind: 'delete', label: 'first' });
      expect(await placed()).toEqual([['setting_early', '2026-W14', '2026-03-30', runner.tickUuid('next')]]);
      await assertRebuildEquivalence(runner.deleted());
    },
    TIMEOUT_MS,
  );

  it(
    'moves the eleventh sender into the early ranks when an earlier first send goes',
    async () => {
      const runner = createScriptRunner();
      // The setter's own send takes no rank.
      await runner.run({ kind: 'send', label: 'setter', userId: SETTER_ONE, climbUuid: CLIMB_ONE });
      await runner.runAll(
        EQ_CROWD.map((userId, index): ScriptAction => ({
          kind: 'send',
          label: `crowd-${index + 1}`,
          userId,
          climbUuid: CLIMB_ONE,
        })),
      );
      await runner.runAll([
        { kind: 'send', label: 'sender', userId: SENDER, climbUuid: CLIMB_ONE },
        // The offline outbox sends it again: nothing changes.
        { kind: 'replay', label: 'sender' },
      ]);
      const early = EQ_CROWD.map((userId) => `${userId} setting_early`);
      expect(await rowsBySender(SETTER_ONE)).toEqual([...early, `${SENDER} setting_later`].sort());

      await runner.run({ kind: 'delete', label: 'crowd-3' });
      const withoutThird = early.filter((row) => !row.startsWith(`${EQ_CROWD[2]} `));
      expect(await rowsBySender(SETTER_ONE)).toEqual([...withoutThird, `${SENDER} setting_early`].sort());

      // A hidden climb pays its setter nothing; brought back, every rank returns.
      await runner.run({ kind: 'hide', climbUuid: CLIMB_ONE, hidden: true });
      expect(await settingRows(SETTER_ONE)).toEqual([]);
      await runner.run({ kind: 'hide', climbUuid: CLIMB_ONE, hidden: false });
      expect(await settingRows(SETTER_ONE)).toHaveLength(10);
      await assertRebuildEquivalence(runner.deleted());
    },
    TIMEOUT_MS,
  );
});
