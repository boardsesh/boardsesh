/**
 * Rebuild equals incremental across account deletion, and for the long
 * seeded script (#8409, plan 7.1). The script is about 200 actions of every
 * kind, ending with a sender's and a setter's account deletion. It runs once
 * as is and once with every third ledger write failing after it is made, the
 * way a lost connection would end a page; the harness reruns the worker as
 * the job queue's retry does.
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
vi.mock('../apply', async (importOriginal) =>
  (await import('./failure-injection')).withInjectedFailures(await importOriginal()),
);

import { setupWorkerDatabase } from '../../../__tests__/worker-db';
import { failureInjection, resetFailureInjection } from './failure-injection';
import { createScriptRunner, type ScriptAction } from './scripted/actions';
import { seededScript } from './scripted/seeded-script';
import {
  assertRebuildEquivalence,
  EQ_CLIMBS,
  expectLedgerMatchesPlanners,
  EQ_USERS,
  resetEquivalenceWorld,
  snapshotLedger,
  useScriptClock,
} from './harness';

const [SETTER_ONE, SETTER_TWO, , , SENDER, LATE_SENDER] = EQ_USERS;
const [CLIMB_ONE, CLIMB_TWO, CLIMB_THREE, CLIMB_FOUR] = EQ_CLIMBS;
const DAY_MS = 24 * 60 * 60 * 1000;
const SCRIPT_SEED = 8409;
const TIMEOUT_MS = 600_000;

/** Both senders send every setter's climb, so every setter has two ranked senders. */
const bothSendersEarn: ScriptAction[] = [
  { kind: 'wait', ms: DAY_MS },
  ...[SENDER, LATE_SENDER].flatMap((userId) =>
    [CLIMB_ONE, CLIMB_TWO, CLIMB_THREE, CLIMB_FOUR].map((climbUuid, index): ScriptAction => ({
      kind: 'send',
      label: `${userId}-${index + 1}`,
      userId,
      climbUuid,
      quality: index === 3 ? 5 : 3,
    })),
  ),
];

async function liveEarners(): Promise<string[]> {
  return [...new Set((await snapshotLedger()).live.map((row) => String(row.userId)))].sort();
}

beforeAll(async () => {
  await setupWorkerDatabase();
});

beforeEach(async () => {
  resetFailureInjection();
  useScriptClock();
  await resetEquivalenceWorld();
});

afterEach(() => {
  resetFailureInjection();
  vi.useRealTimers();
});

describe('contribution points rebuild equals incremental: account deletion', () => {
  it(
    'anonymises a deleted sender’s rows and drops a deleted setter’s',
    async () => {
      const runner = createScriptRunner();
      await runner.runAll(bothSendersEarn);
      await runner.run({
        kind: 'beta',
        label: `${SENDER}-2`,
        link: 'https://www.instagram.com/reel/EqGone1/',
        verified: true,
      });
      await runner.run({
        kind: 'beta',
        label: `${LATE_SENDER}-2`,
        link: 'https://www.instagram.com/reel/EqNext1/',
        verified: true,
      });
      expect(await liveEarners()).toEqual([...EQ_USERS].sort());

      // The setters' rows the sender caused are taken back. Their video stays
      // as an unattributed row, which still holds "first": the next video
      // stays an alternative.
      await runner.run({ kind: 'deleteAccount', userId: SENDER });
      const afterSender = await snapshotLedger();
      expect(afterSender.live.some((row) => String(row.sourceId).endsWith(`:${SENDER}`))).toBe(false);
      const betaKinds = afterSender.live.filter((row) => String(row.kind).startsWith('help_beta_'));
      expect(betaKinds.map((row) => [row.userId, row.kind])).toEqual([[LATE_SENDER, 'help_beta_alternative']]);

      // A setter's account goes: their rows go too, and the late sender is left with three setters.
      await runner.run({ kind: 'deleteAccount', userId: SETTER_ONE });
      expect(await liveEarners()).toEqual([SETTER_TWO, ...EQ_USERS.slice(2, 4), LATE_SENDER].sort());
      await assertRebuildEquivalence(runner.deleted());
    },
    TIMEOUT_MS,
  );

  it(
    'matches the rebuild after the seeded script, and again with a worker failure every third ledger write',
    async () => {
      const script = seededScript(SCRIPT_SEED);
      expect(script.length).toBeGreaterThanOrEqual(195);
      // Every action kind but the fixed `veto`: the script vetoes whatever is live instead (`vetoLive`).
      expect(new Set(script.map((action) => action.kind)).size).toBe(18);
      const plainRunner = createScriptRunner();
      for (const [index, action] of script.entries()) {
        await plainRunner.run(action);
        // Along the way too, not only at the end: every tenth step matches the planners.
        if (index % 10 === 9) {
          await expectLedgerMatchesPlanners();
        }
      }
      const plain = await assertRebuildEquivalence(plainRunner.deleted());
      expect(new Set(plain.live.map((row) => row.kind)).size).toBeGreaterThanOrEqual(3);

      // The same script from the same start: failed pages roll back and rerun, so the ledger is the same.
      useScriptClock();
      await resetEquivalenceWorld();
      resetFailureInjection(3);
      const failingRunner = createScriptRunner();
      await failingRunner.runAll(script);
      expect(await assertRebuildEquivalence(failingRunner.deleted())).toEqual(plain);
      expect(failureInjection.failures).toBeGreaterThan(10);
    },
    TIMEOUT_MS,
  );
});
