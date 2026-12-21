/**
 * Rebuild equals incremental for rating rows (#8409, `science-alignment.md`
 * 2.2.1-2.2.2): a delete at the scarcity boundary (the tenth earlier rater)
 * and the 30-bundles-a-week cap, each moved by a later write. Real resolvers,
 * the worker after every step, then `assertRebuildEquivalence`.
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
import { createScriptRunner, EQ_ANGLE, type ScriptAction } from './scripted/actions';
import {
  assertRebuildEquivalence,
  EQ_BOARD,
  EQ_CLIMBS,
  EQ_CROWD,
  EQ_USERS,
  resetEquivalenceWorld,
  snapshotLedger,
  useScriptClock,
} from './harness';

const [SETTER_ONE, , , , RATER] = EQ_USERS;
const [CLIMB_ONE] = EQ_CLIMBS;
const TIMEOUT_MS = 240_000;
/** Every angle a Kilter tick may be logged at, so one rater can reach many climb-angles. */
const KILTER_ANGLES = Array.from({ length: 15 }, (_, index) => index * 5);

/** The rater's live rating kinds at one climb-angle. */
async function ratingKinds(userId: string, sourceId: string) {
  return (await snapshotLedger()).live
    .filter((row) => row.userId === userId && row.sourceId === sourceId)
    .map((row) => String(row.kind))
    .sort();
}

/** The climb-angles where the rater has a live bundle (any rating field earned). */
async function earningBundles(userId: string) {
  const live = (await snapshotLedger()).live.filter(
    (row) => row.userId === userId && String(row.kind).startsWith('help_rating_'),
  );
  return [...new Set(live.map((row) => String(row.sourceId)))];
}

const climbAngle = (climbUuid: string, angle: number) => `${EQ_BOARD}:${climbUuid}:${angle}`;
const BOTH_FIELDS = ['help_rating_grade', 'help_rating_quality'];
const BOTH_SCARCE = [
  'help_rating_grade',
  'help_rating_grade_scarce',
  'help_rating_quality',
  'help_rating_quality_scarce',
];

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
    'gives the eleventh rater the scarce bonus once an earlier rating is deleted',
    async () => {
      const runner = createScriptRunner();
      const source = climbAngle(CLIMB_ONE, EQ_ANGLE);
      // The setter's own rating earns nothing and is not counted against anyone.
      await runner.run({ kind: 'send', label: 'setter', userId: SETTER_ONE, climbUuid: CLIMB_ONE, quality: 4 });
      await runner.runAll(
        EQ_CROWD.map((userId, index): ScriptAction => ({
          kind: 'send',
          label: `crowd-${index + 1}`,
          userId,
          climbUuid: CLIMB_ONE,
          quality: 3 + (index % 2),
        })),
      );
      await runner.run({ kind: 'send', label: 'rater', userId: RATER, climbUuid: CLIMB_ONE, quality: 5 });
      expect(await ratingKinds(SETTER_ONE, source)).toEqual([]);
      expect(await ratingKinds(EQ_CROWD[9], source)).toEqual(BOTH_SCARCE);
      expect(await ratingKinds(RATER, source)).toEqual(BOTH_FIELDS);

      // Nine raters before the rater now: both opinions are scarce again.
      await runner.run({ kind: 'delete', label: 'crowd-3' });
      expect(await ratingKinds(EQ_CROWD[2], source)).toEqual([]);
      expect(await ratingKinds(RATER, source)).toEqual(BOTH_SCARCE);

      // A second rater's send turns into an attempt: still scarce, eight before.
      await runner.run({ kind: 'update', label: 'crowd-4', status: 'attempt' });
      expect(await ratingKinds(RATER, source)).toEqual(BOTH_SCARCE);
      // Shared only with themselves, the rater's own send earns nothing.
      await runner.run({ kind: 'tickAudience', label: 'rater', audience: 'only_me' });
      expect(await ratingKinds(RATER, source)).toEqual([]);
      await runner.run({ kind: 'tickAudience', label: 'rater', audience: 'public' });
      expect(await ratingKinds(RATER, source)).toEqual(BOTH_SCARCE);
      await assertRebuildEquivalence(runner.deleted());
    },
    TIMEOUT_MS,
  );

  it(
    'lets the 31st bundle of a week earn once an earlier one stops counting',
    async () => {
      const runner = createScriptRunner();
      const climbAngles = EQ_CLIMBS.slice(1).flatMap((climbUuid) =>
        KILTER_ANGLES.map((angle) => ({ climbUuid, angle })),
      );
      await runner.runAll(
        climbAngles.slice(0, 31).map(({ climbUuid, angle }, index): ScriptAction => ({
          kind: 'send',
          label: `rated-${index + 1}`,
          userId: RATER,
          climbUuid,
          angle,
          quality: 1 + (index % 5),
        })),
      );
      const last = climbAngle(climbAngles[30].climbUuid, climbAngles[30].angle);
      expect(await earningBundles(RATER)).toHaveLength(30);
      expect(await earningBundles(RATER)).not.toContain(last);

      await runner.run({ kind: 'delete', label: 'rated-2' });
      expect(await earningBundles(RATER)).toContain(last);

      // A private send and an attempt are no rating at all, so they free their slots.
      // A send with no stars still holds its slot: its grade opinion earns.
      await runner.runAll([
        { kind: 'tickAudience', label: 'rated-3', audience: 'only_me' },
        { kind: 'update', label: 'rated-4', status: 'attempt' },
        { kind: 'update', label: 'rated-5', quality: null },
      ]);
      expect(await earningBundles(RATER)).toHaveLength(28);
      expect(await ratingKinds(RATER, climbAngle(climbAngles[4].climbUuid, climbAngles[4].angle))).toEqual([
        'help_rating_grade',
        'help_rating_grade_scarce',
      ]);
      await runner.runAll([
        { kind: 'tickAudience', label: 'rated-3', audience: 'public' },
        { kind: 'replay', label: 'rated-31' },
      ]);
      expect(await earningBundles(RATER)).toHaveLength(29);
      await assertRebuildEquivalence(runner.deleted());
    },
    TIMEOUT_MS,
  );
});
