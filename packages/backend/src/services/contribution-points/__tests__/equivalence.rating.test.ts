/**
 * Rebuild equals incremental for rating rows (#8409, plan 7.1): a delete at
 * the scarcity boundary, the daily cap and the same-value streak, each moved
 * by a later write. Real resolvers, the worker after every step, then
 * `assertRebuildEquivalence`.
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
import { createScriptRunner, EQ_ANGLE, type ScriptAction } from './fixtures/actions';
import {
  assertRebuildEquivalence,
  EQ_BOARD,
  EQ_CLIMBS,
  EQ_USERS,
  resetEquivalenceWorld,
  snapshotLedger,
  useScriptClock,
} from './harness';

const [SETTER_ONE, SETTER_TWO, SETTER_THREE, SETTER_FOUR, RATER, LATE_RATER] = EQ_USERS;
const [CLIMB_ONE, CLIMB_TWO] = EQ_CLIMBS;
const DAY_MS = 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 240_000;
/** Every angle a Kilter tick may be logged at, so one rater can reach many climb-angles. */
const KILTER_ANGLES = Array.from({ length: 15 }, (_, index) => index * 5);

async function ratingKinds(userId: string, sourceId?: string) {
  return (await snapshotLedger()).live
    .filter((row) => row.userId === userId && (sourceId === undefined || row.sourceId === sourceId))
    .map((row) => `${row.sourceId} ${row.kind}`);
}

async function earningSources(userId: string) {
  return (await snapshotLedger()).live
    .filter((row) => row.userId === userId && row.kind === 'help_rating')
    .map((row) => String(row.sourceId));
}

const climbAngle = (climbUuid: string, angle: number) => `${EQ_BOARD}:${climbUuid}:${angle}`;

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

describe('contribution points rebuild equals incremental: rating', () => {
  it(
    'moves the scarce row across the boundary when an earlier rating is deleted',
    async () => {
      const runner = createScriptRunner();
      const source = climbAngle(CLIMB_ONE, EQ_ANGLE);
      // Past the late account's age gate.
      await runner.run({ kind: 'wait', ms: 5 * DAY_MS });
      // Nine rated sends, the setter's own among them: it earns nothing, but it counts.
      const fillers = [SETTER_ONE, SETTER_TWO, SETTER_THREE, SETTER_FOUR];
      await runner.runAll(
        Array.from({ length: 9 }, (_, index): ScriptAction => ({
          kind: 'send',
          label: `filler-${index + 1}`,
          userId: fillers[index % fillers.length],
          climbUuid: CLIMB_ONE,
          quality: 3 + (index % 2),
        })),
      );
      await runner.runAll([
        { kind: 'send', label: 'tenth', userId: RATER, climbUuid: CLIMB_ONE, quality: 5 },
        { kind: 'send', label: 'eleventh', userId: LATE_RATER, climbUuid: CLIMB_ONE, quality: 2 },
      ]);
      expect(await ratingKinds(RATER, source)).toEqual([`${source} help_rating`, `${source} help_rating_scarce`]);
      expect(await ratingKinds(LATE_RATER, source)).toEqual([`${source} help_rating`]);

      // The third climber's first rating goes; their next rated send takes over the row.
      await runner.run({ kind: 'delete', label: 'filler-3' });
      expect(await ratingKinds(LATE_RATER, source)).toEqual([`${source} help_rating`, `${source} help_rating_scarce`]);
      expect(await ratingKinds(SETTER_THREE, source)).toEqual([
        `${source} help_rating`,
        `${source} help_rating_scarce`,
      ]);

      await runner.run({ kind: 'delete', label: 'tenth' });
      expect(await ratingKinds(RATER, source)).toEqual([]);
      await assertRebuildEquivalence(runner.deleted());
    },
    TIMEOUT_MS,
  );

  it(
    'lets the eleventh rating of a day earn once an earlier one stops counting',
    async () => {
      const runner = createScriptRunner();
      const angles = KILTER_ANGLES.slice(4);
      await runner.runAll(
        angles.map((angle, index): ScriptAction => ({
          kind: 'send',
          label: `rated-${index + 1}`,
          userId: RATER,
          climbUuid: CLIMB_TWO,
          angle,
          quality: 1 + (index % 5),
        })),
      );
      const eleventh = climbAngle(CLIMB_TWO, angles[10]);
      expect(await earningSources(RATER)).toHaveLength(10);
      expect(await earningSources(RATER)).not.toContain(eleventh);

      await runner.run({ kind: 'delete', label: 'rated-2' });
      expect(await earningSources(RATER)).toContain(eleventh);

      // A rating made private is no longer a rated send, and a status change to an attempt
      // is no send at all: neither blocks the day's cap, and sharing it again takes the row back.
      await runner.runAll([
        { kind: 'tickAudience', label: 'rated-3', audience: 'only_me' },
        { kind: 'update', label: 'rated-4', status: 'attempt' },
        { kind: 'update', label: 'rated-5', quality: null },
        { kind: 'tickAudience', label: 'rated-3', audience: 'public' },
      ]);
      expect(await earningSources(RATER)).toHaveLength(8);
      await assertRebuildEquivalence(runner.deleted());
    },
    TIMEOUT_MS,
  );

  it(
    'pays the send after a same-value streak once a rating in the streak is changed',
    async () => {
      const runner = createScriptRunner();
      const climbAngles = EQ_CLIMBS.slice(1).flatMap((climbUuid) =>
        KILTER_ANGLES.map((angle) => ({ climbUuid, angle })),
      );
      // Twenty-one fours, seven a day, so the daily cap never blocks one.
      for (const [index, { climbUuid, angle }] of climbAngles.slice(0, 21).entries()) {
        if (index > 0 && index % 7 === 0) {
          await runner.run({ kind: 'wait', ms: DAY_MS });
        }
        await runner.run({ kind: 'send', label: `four-${index + 1}`, userId: RATER, climbUuid, angle, quality: 4 });
      }
      const last = climbAngle(climbAngles[20].climbUuid, climbAngles[20].angle);
      expect(await earningSources(RATER)).toHaveLength(20);
      expect(await earningSources(RATER)).not.toContain(last);

      await runner.run({ kind: 'update', label: 'four-1', quality: 5 });
      expect(await earningSources(RATER)).toHaveLength(21);
      await runner.run({ kind: 'replay', label: 'four-21' });
      await assertRebuildEquivalence(runner.deleted());
    },
    TIMEOUT_MS,
  );
});
