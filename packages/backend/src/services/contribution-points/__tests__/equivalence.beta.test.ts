/**
 * Rebuild equals incremental for beta rows (#8409, `science-alignment.md`
 * 2.2.3): first, wanted and alternative as videos are verified, hidden,
 * shared again and beaten by an older Aurora video; the 3-a-week cap; and a
 * video on a private send. Real write paths, the worker after every step,
 * then `assertRebuildEquivalence`.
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
import { createScriptRunner, type ScriptAction, type ScriptRunner } from './scripted/actions';
import {
  assertRebuildEquivalence,
  EQ_CLIMBS,
  EQ_CROWD,
  EQ_USERS,
  resetEquivalenceWorld,
  snapshotLedger,
  useScriptClock,
} from './harness';

const POSTER = EQ_USERS[4];
const LATE_POSTER = EQ_USERS[5];
const [CLIMB_ONE, CLIMB_TWO, CLIMB_THREE, CLIMB_FOUR] = EQ_CLIMBS;
const TIMEOUT_MS = 240_000;
const video = (name: string) => `https://www.instagram.com/reel/EqBeta${name}/`;

/** Live beta rows as `climb poster kind`, in code-unit order. */
async function betaRows(): Promise<string[]> {
  return (await snapshotLedger()).live
    .filter((row) => String(row.kind).startsWith('help_beta_'))
    .map((row) => `${String(row.sourceId).split(':')[1]} ${row.userId} ${row.kind}`)
    .sort();
}

/** One send each on the second climb, to hang videos on. */
async function bothPostersSend(runner: ScriptRunner): Promise<void> {
  await runner.runAll([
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

describe('contribution points rebuild equals incremental: beta', () => {
  it(
    'follows the first listed video through verification, privacy and an older Aurora video',
    async () => {
      const runner = createScriptRunner();
      await bothPostersSend(runner);

      await runner.run({ kind: 'beta', label: 'late-poster', link: video('Late'), verified: true });
      expect(await betaRows()).toEqual([`${CLIMB_TWO} ${LATE_POSTER} help_beta_first`]);

      // An unverified video earns nothing; a second verified one is an alternative.
      await runner.run({ kind: 'beta', label: 'poster', link: video('Unverified'), verified: false });
      await runner.run({ kind: 'send', label: 'poster-again', userId: POSTER, climbUuid: CLIMB_TWO });
      await runner.run({ kind: 'beta', label: 'poster-again', link: video('Verified'), verified: true });
      expect(await betaRows()).toEqual([
        `${CLIMB_TWO} ${POSTER} help_beta_alternative`,
        `${CLIMB_TWO} ${LATE_POSTER} help_beta_first`,
      ]);

      // Hidden, the first video earns nothing, and it still holds "first".
      await runner.run({ kind: 'betaAudience', label: 'late-poster', link: video('Late'), audience: 'only_me' });
      expect(await betaRows()).toEqual([`${CLIMB_TWO} ${POSTER} help_beta_alternative`]);
      await runner.run({ kind: 'betaAudience', label: 'late-poster', link: video('Late'), audience: 'public' });
      expect(await betaRows()).toContain(`${CLIMB_TWO} ${LATE_POSTER} help_beta_first`);

      // An older Aurora video was first all along.
      await runner.run({
        kind: 'auroraBeta',
        climbUuid: CLIMB_TWO,
        link: 'https://www.instagram.com/p/EqAuroraFirst/',
        createdAt: '2020-01-01 00:00:00.000000',
      });
      expect(await betaRows()).toEqual([
        `${CLIMB_TWO} ${POSTER} help_beta_alternative`,
        `${CLIMB_TWO} ${LATE_POSTER} help_beta_alternative`,
      ]);
      await assertRebuildEquivalence(runner.deleted());
    },
    TIMEOUT_MS,
  );

  it(
    'pays a wanted first video after five senders, and frees a weekly slot when a video is hidden',
    async () => {
      const runner = createScriptRunner();
      // Five climbers sent the first climb before any video.
      await runner.runAll(
        EQ_CROWD.slice(0, 5).map((userId, index): ScriptAction => ({
          kind: 'send',
          label: `crowd-${index + 1}`,
          userId,
          climbUuid: CLIMB_ONE,
        })),
      );
      await runner.runAll(
        [CLIMB_ONE, CLIMB_TWO, CLIMB_THREE, CLIMB_FOUR].flatMap((climbUuid, index): ScriptAction[] => [
          { kind: 'send', label: `send-${index + 1}`, userId: POSTER, climbUuid },
          { kind: 'beta', label: `send-${index + 1}`, link: video(`Week${index + 1}`), verified: true },
        ]),
      );
      // Three rows a week: the fourth video waits.
      expect(await betaRows()).toEqual([
        `${CLIMB_ONE} ${POSTER} help_beta_wanted`,
        `${CLIMB_TWO} ${POSTER} help_beta_first`,
        `${CLIMB_THREE} ${POSTER} help_beta_first`,
      ]);

      await runner.run({ kind: 'betaAudience', label: 'send-1', link: video('Week1'), audience: 'only_me' });
      expect(await betaRows()).toEqual([
        `${CLIMB_TWO} ${POSTER} help_beta_first`,
        `${CLIMB_THREE} ${POSTER} help_beta_first`,
        `${CLIMB_FOUR} ${POSTER} help_beta_first`,
      ]);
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
      // A video on an `only_me` send is hidden: it earns nothing, but it was first.
      expect(await betaRows()).toEqual([`${CLIMB_TWO} ${LATE_POSTER} help_beta_alternative`]);

      await runner.run({ kind: 'tickAudience', label: 'poster', audience: 'followers' });
      expect(await betaRows()).toEqual([
        `${CLIMB_TWO} ${POSTER} help_beta_first`,
        `${CLIMB_TWO} ${LATE_POSTER} help_beta_alternative`,
      ]);

      // Filming needs no send: on an attempt the video still earns.
      await runner.run({ kind: 'update', label: 'poster', status: 'attempt' });
      expect(await betaRows()).toContain(`${CLIMB_TWO} ${POSTER} help_beta_first`);
      await assertRebuildEquivalence(runner.deleted());
    },
    TIMEOUT_MS,
  );
});
