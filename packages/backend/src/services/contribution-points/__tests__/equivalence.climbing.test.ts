/**
 * Rebuild equals incremental for climbing rows (#8409, `science-alignment.md`
 * 2.1): a first send moved by a delete, the 30-a-week send and rating caps and
 * the top-10 strength cap at their boundaries, the setter's 50-a-week points
 * cap, and imported history that makes a native send "not first". Real
 * resolvers, the worker after every step, then `assertRebuildEquivalence`.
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
  EQ_CAP_CLIMBS,
  EQ_CLIMBS,
  EQ_USERS,
  resetEquivalenceWorld,
  snapshotLedger,
  useScriptClock,
} from './harness';

const [SETTER_ONE, SETTER_TWO, , SETTER_FOUR, SENDER, OTHER_SENDER] = EQ_USERS;
const [CLIMB_ONE, CLIMB_TWO] = EQ_CLIMBS;
const DAY_MS = 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 480_000;

async function liveRows(userId: string, kind: string) {
  return (await snapshotLedger()).live.filter((row) => row.userId === userId && row.kind === kind);
}

async function pointsOf(userId: string, kind: string): Promise<number> {
  return (await liveRows(userId, kind)).reduce((sum, row) => sum + Number(row.points), 0);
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

describe('contribution points rebuild equals incremental: climbing', () => {
  it(
    'moves the first send to the next send when the first is deleted, and drops it with the last',
    async () => {
      const runner = createScriptRunner();
      await runner.runAll([
        { kind: 'send', label: 'first', userId: SENDER, climbUuid: CLIMB_ONE, quality: 3 },
        { kind: 'send', label: 'tried', userId: SENDER, climbUuid: CLIMB_TWO, status: 'attempt' },
        { kind: 'wait', ms: 7 * DAY_MS },
        { kind: 'send', label: 'again', userId: SENDER, climbUuid: CLIMB_ONE },
      ]);
      // A repeat earns no second first send; each week with a tick earns participation.
      const firstSends = async () => (await liveRows(SENDER, 'climb_first_send')).map((row) => row.tickUuid);
      expect(await firstSends()).toEqual([runner.tickUuid('first')]);
      expect(await liveRows(SENDER, 'climb_participation')).toHaveLength(2);

      await runner.run({ kind: 'delete', label: 'first' });
      expect(await firstSends()).toEqual([runner.tickUuid('again')]);
      // The setter's rank moved with it, into the second week.
      expect((await liveRows(SETTER_ONE, 'setting_early')).map((row) => row.tickUuid)).toEqual([
        runner.tickUuid('again'),
      ]);

      await runner.run({ kind: 'delete', label: 'again' });
      expect(await firstSends()).toEqual([]);
      expect(await liveRows(SETTER_ONE, 'setting_early')).toEqual([]);
      // The first week keeps its attempt, the second has nothing left.
      expect(await liveRows(SENDER, 'climb_participation')).toHaveLength(1);
      await assertRebuildEquivalence(runner.deleted());
    },
    TIMEOUT_MS,
  );

  it(
    'pays the 31st first send of a week once an earlier one goes, under the strength and setter caps',
    async () => {
      const runner = createScriptRunner();
      // Twelve graded climbs: six at V10 (bonus 5), six at V6 (bonus 3). Top 10 earn strength.
      await runner.runAll(
        EQ_CAP_CLIMBS.slice(0, 12).map((climbUuid, index): ScriptAction => ({
          kind: 'grade',
          climbUuid,
          localGrade: index < 6 ? 96 : 90,
        })),
      );
      await runner.runAll(
        EQ_CAP_CLIMBS.map((climbUuid, index): ScriptAction => ({
          kind: 'send',
          label: `cap-${index + 1}`,
          userId: SENDER,
          climbUuid,
          quality: 3,
        })),
      );
      const sourcesOf = async (kind: string) => (await liveRows(SENDER, kind)).map((row) => String(row.sourceId));
      const lastClimb = EQ_CAP_CLIMBS[30];
      expect(await sourcesOf('climb_first_send')).toHaveLength(30);
      expect((await sourcesOf('climb_first_send')).some((source) => source.endsWith(lastClimb))).toBe(false);
      expect(await pointsOf(SENDER, 'climb_strength')).toBe(6 * 5 + 4 * 3);
      // Rating bundles share the 30-a-week shape: the 31st climb-angle earns no field.
      expect(await sourcesOf('help_rating_quality')).toHaveLength(30);
      // 31 rank-1 senders at 3 points each: the setter is paid 50 and no more.
      expect(await pointsOf(SETTER_FOUR, 'setting_early')).toBe(50);

      await runner.run({ kind: 'delete', label: 'cap-20' });
      expect(await sourcesOf('climb_first_send')).toHaveLength(30);
      expect((await sourcesOf('climb_first_send')).some((source) => source.endsWith(lastClimb))).toBe(true);
      expect(await sourcesOf('help_rating_quality')).toHaveLength(30);

      // A V10 loses its grade: the next V6 takes its strength slot.
      await runner.run({ kind: 'grade', climbUuid: EQ_CAP_CLIMBS[0], localGrade: null });
      expect(await pointsOf(SENDER, 'climb_strength')).toBe(5 * 5 + 5 * 3);
      await assertRebuildEquivalence(runner.deleted());
    },
    TIMEOUT_MS,
  );

  it(
    'never pays a first send that an imported send came before, whichever arrives first',
    async () => {
      const runner = createScriptRunner();
      await runner.run({ kind: 'send', label: 'native-one', userId: SENDER, climbUuid: CLIMB_ONE, quality: 4 });
      expect(await liveRows(SENDER, 'climb_first_send')).toHaveLength(1);
      expect(await liveRows(SETTER_ONE, 'setting_early')).toHaveLength(1);

      // The Aurora sync brings in a send of the same climb from a month ago.
      await runner.run({
        kind: 'importedSend',
        label: 'imported-one',
        userId: SENDER,
        climbUuid: CLIMB_ONE,
        climbedAgoMs: 30 * DAY_MS,
      });
      expect(await liveRows(SENDER, 'climb_first_send')).toEqual([]);
      expect(await liveRows(SETTER_ONE, 'setting_early')).toEqual([]);
      // The native send still counts as a tick of the week, and as a rating.
      expect(await liveRows(SENDER, 'climb_participation')).toHaveLength(1);
      expect(await liveRows(SENDER, 'help_rating_quality')).toHaveLength(1);

      // Imported first, native later: the native send never earns.
      await runner.runAll([
        {
          kind: 'importedSend',
          label: 'imported-two',
          userId: OTHER_SENDER,
          climbUuid: CLIMB_TWO,
          climbedAgoMs: DAY_MS,
        },
        { kind: 'send', label: 'native-two', userId: OTHER_SENDER, climbUuid: CLIMB_TWO },
        // An import that came after the native send blocks nothing.
        { kind: 'send', label: 'native-three', userId: OTHER_SENDER, climbUuid: CLIMB_ONE },
        { kind: 'importedSend', label: 'imported-three', userId: OTHER_SENDER, climbUuid: CLIMB_ONE, climbedAgoMs: 0 },
      ]);
      const otherFirstSends = (await liveRows(OTHER_SENDER, 'climb_first_send')).map((row) => row.tickUuid);
      expect(otherFirstSends).toEqual([runner.tickUuid('native-three')]);
      expect(await liveRows(SETTER_TWO, 'setting_early')).toEqual([]);

      // A vetoed first send leaves the setter's rank alone: the veto names one row.
      const vetoed = (await liveRows(OTHER_SENDER, 'climb_first_send'))[0];
      await runner.run({
        kind: 'veto',
        earnerId: OTHER_SENDER,
        contributionKind: 'climb_first_send',
        sourceId: String(vetoed.sourceId),
      });
      expect(await liveRows(OTHER_SENDER, 'climb_first_send')).toEqual([]);
      expect(await liveRows(SETTER_ONE, 'setting_early')).toHaveLength(1);
      await assertRebuildEquivalence(runner.deleted());
    },
    TIMEOUT_MS,
  );
});
