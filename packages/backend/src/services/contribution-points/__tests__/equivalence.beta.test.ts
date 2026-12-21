/**
 * Rebuild equals incremental for first beta (#8409, plan 7.1): who is first
 * as videos are verified, hidden, shared again and beaten by an older Aurora
 * video; the daily cap; and a video on a private send. Real write paths, the
 * worker after every step, then `assertRebuildEquivalence`.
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
import { createScriptRunner, type ScriptRunner } from './scripted/actions';
import {
  assertRebuildEquivalence,
  EQ_BOARD,
  EQ_CLIMBS,
  EQ_USERS,
  resetEquivalenceWorld,
  snapshotLedger,
  useScriptClock,
} from './harness';

const POSTER = EQ_USERS[4];
const LATE_POSTER = EQ_USERS[5];
const [CLIMB_ONE, CLIMB_TWO, CLIMB_THREE, CLIMB_FOUR] = EQ_CLIMBS;
const DAY_MS = 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 240_000;
const video = (name: string) => `https://www.instagram.com/reel/EqBeta${name}/`;

/** Live first-beta rows as `climb poster`. */
async function firstBeta(): Promise<string[]> {
  return (await snapshotLedger()).live
    .filter((row) => row.kind === 'help_first_beta')
    .map((row) => `${String(row.sourceId).replace(`${EQ_BOARD}:`, '')} ${row.userId}`);
}

/** Past the late account's age gate, then one send each on the second climb. */
async function bothPostersSend(runner: ScriptRunner): Promise<void> {
  await runner.runAll([
    { kind: 'wait', ms: 5 * DAY_MS },
    { kind: 'send', label: 'poster', userId: POSTER, climbUuid: CLIMB_TWO },
    { kind: 'send', label: 'late-poster', userId: LATE_POSTER, climbUuid: CLIMB_TWO },
  ]);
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

describe('contribution points rebuild equals incremental: first beta', () => {
  it(
    'follows the first visible verified video through privacy changes and an older Aurora video',
    async () => {
      const runner = createScriptRunner();
      await bothPostersSend(runner);

      // An Instagram video with no thumbnail and no username is not verified, so it is never first.
      await runner.run({ kind: 'beta', label: 'poster', link: video('Unverified'), verified: false });
      await runner.run({ kind: 'beta', label: 'late-poster', link: video('Late'), verified: true });
      expect(await firstBeta()).toEqual([`${CLIMB_TWO} ${LATE_POSTER}`]);

      await runner.run({ kind: 'betaAudience', label: 'late-poster', link: video('Late'), audience: 'only_me' });
      expect(await firstBeta()).toEqual([]);

      // A send holds one video, so the poster's verified video goes on a second send.
      await runner.run({ kind: 'send', label: 'poster-again', userId: POSTER, climbUuid: CLIMB_TWO });
      await runner.run({ kind: 'beta', label: 'poster-again', link: video('Verified'), verified: true });
      expect(await firstBeta()).toEqual([`${CLIMB_TWO} ${POSTER}`]);

      // Shared again, the earlier video is first again.
      await runner.run({ kind: 'betaAudience', label: 'late-poster', link: video('Late'), audience: 'public' });
      expect(await firstBeta()).toEqual([`${CLIMB_TWO} ${LATE_POSTER}`]);

      await runner.run({
        kind: 'auroraBeta',
        climbUuid: CLIMB_TWO,
        link: 'https://www.instagram.com/p/EqAuroraFirst/',
        createdAt: '2020-01-01 00:00:00.000000',
      });
      expect(await firstBeta()).toEqual([]);
      await assertRebuildEquivalence(runner.deleted());
    },
    TIMEOUT_MS,
  );

  it(
    'frees a day’s first-beta slot when the send under a video is deleted',
    async () => {
      const runner = createScriptRunner();
      await runner.runAll(
        [CLIMB_ONE, CLIMB_THREE, CLIMB_FOUR].flatMap((climbUuid, index) => [
          { kind: 'send', label: `send-${index + 1}`, userId: POSTER, climbUuid } as const,
          { kind: 'beta', label: `send-${index + 1}`, link: video(`Day${index + 1}`), verified: true } as const,
        ]),
      );
      // Two firsts a day: the third video waits.
      expect(await firstBeta()).toEqual([`${CLIMB_ONE} ${POSTER}`, `${CLIMB_THREE} ${POSTER}`]);

      await runner.run({ kind: 'wait', ms: DAY_MS });
      await runner.run({ kind: 'delete', label: 'send-1' });
      // The detached video still holds the first climb, and its poster has no send there to earn with.
      expect(await firstBeta()).toEqual([`${CLIMB_THREE} ${POSTER}`, `${CLIMB_FOUR} ${POSTER}`]);
      await assertRebuildEquivalence(runner.deleted());
    },
    TIMEOUT_MS,
  );

  it(
    'pays for a video on a private send only once the send is shared',
    async () => {
      const runner = createScriptRunner();
      await bothPostersSend(runner);
      await runner.runAll([
        { kind: 'tickAudience', label: 'poster', audience: 'only_me' },
        { kind: 'beta', label: 'poster', link: video('Private'), verified: true },
        { kind: 'beta', label: 'late-poster', link: video('Second'), verified: true },
      ]);
      // A video on an `only_me` send is hidden, so the later video is first.
      expect(await firstBeta()).toEqual([`${CLIMB_TWO} ${LATE_POSTER}`]);

      await runner.run({ kind: 'tickAudience', label: 'poster', audience: 'followers' });
      expect(await firstBeta()).toEqual([`${CLIMB_TWO} ${POSTER}`]);

      await runner.run({ kind: 'update', label: 'poster', status: 'attempt' });
      // On an attempt the video is visible and first, but there is no send to earn with.
      expect(await firstBeta()).toEqual([]);
      await assertRebuildEquivalence(runner.deleted());
    },
    TIMEOUT_MS,
  );
});
