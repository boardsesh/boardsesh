/**
 * Rebuild equals incremental for admin vetoes (#8409, `science-alignment.md`
 * 1.4), one veto per kind family through `revokeContribution`: a veto frees
 * its cap slot and nothing else. Participation, a strength row alone, a first
 * send that takes its strength row with it, a rating bundle that keeps its
 * slot until both fields go, a setter's points cap, a beta row whose kind
 * moves from first to alternative, and a setting row that moves from early to
 * later. The veto matches the whole kind set of a beta or setting row, so the
 * row stays vetoed whatever kind it is computed as. Real write paths, the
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

import {
  climbAngleSourceId,
  climbSenderSourceId,
  climbSourceId,
  weekSourceId,
  type ContributionKind,
} from '@boardsesh/contribution-points';
import { setupWorkerDatabase } from '../../../__tests__/worker-db';
import { createScriptRunner, EQ_ANGLE, type ScriptAction } from './scripted/actions';
import {
  assertRebuildEquivalence,
  EQ_BOARD,
  EQ_CAP_CLIMBS,
  EQ_CLIMBS,
  EQ_CROWD,
  EQ_USERS,
  resetEquivalenceWorld,
  snapshotLedger,
  useScriptClock,
} from './harness';

const [SETTER_ONE, , , SETTER_FOUR, SENDER] = EQ_USERS;
const [CLIMB_ONE, CLIMB_TWO, CLIMB_THREE, CLIMB_FOUR] = EQ_CLIMBS;
const DAY_MS = 24 * 60 * 60 * 1000;
const TIMEOUT_MS = 480_000;

async function liveRows(userId: string, kind: string) {
  return (await snapshotLedger()).live.filter((row) => row.userId === userId && row.kind === kind);
}

async function pointsOf(userId: string, kind: string): Promise<number> {
  return (await liveRows(userId, kind)).reduce((sum, row) => sum + Number(row.points), 0);
}

async function sourcesOf(userId: string, kind: string): Promise<string[]> {
  return (await liveRows(userId, kind)).map((row) => String(row.sourceId));
}

function veto(earnerId: string, contributionKind: ContributionKind, sourceId: string): ScriptAction {
  return { kind: 'veto', earnerId, contributionKind, sourceId };
}

const capClimb = (number: number) => EQ_CAP_CLIMBS[number - 1];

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

describe('contribution points rebuild equals incremental: vetoes', () => {
  it(
    'frees one cap slot per veto across the climbing, rating and setter caps',
    async () => {
      const runner = createScriptRunner();
      // Six V10 climbs (bonus 5) and six V6 climbs (bonus 3), then 31 rated first sends in one week.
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
      const lastSend = climbSourceId(EQ_BOARD, capClimb(31));
      const lastBundle = climbAngleSourceId(EQ_BOARD, capClimb(31), EQ_ANGLE);
      expect(await sourcesOf(SENDER, 'climb_first_send')).toHaveLength(30);
      expect(await pointsOf(SENDER, 'climb_strength')).toBe(6 * 5 + 4 * 3);
      expect(await sourcesOf(SENDER, 'help_rating_quality')).not.toContain(lastBundle);

      // Participation: the week's one row goes, and a later tick that week does not bring it back.
      await runner.run(veto(SENDER, 'climb_participation', weekSourceId('2026-W10')));
      await runner.run({ kind: 'send', label: 'again', userId: SENDER, climbUuid: CLIMB_ONE, status: 'attempt' });
      expect(await liveRows(SENDER, 'climb_participation')).toEqual([]);

      // A strength veto alone keeps the first send paid and lets a V6 into the top 10.
      await runner.run(veto(SENDER, 'climb_strength', climbSourceId(EQ_BOARD, capClimb(1))));
      expect(await sourcesOf(SENDER, 'climb_first_send')).toContain(climbSourceId(EQ_BOARD, capClimb(1)));
      expect(await pointsOf(SENDER, 'climb_strength')).toBe(5 * 5 + 5 * 3);

      // A first-send veto takes its strength row too, and the 31st first send takes the slot.
      await runner.run(veto(SENDER, 'climb_first_send', climbSourceId(EQ_BOARD, capClimb(2))));
      expect(await sourcesOf(SENDER, 'climb_first_send')).toHaveLength(30);
      expect(await sourcesOf(SENDER, 'climb_first_send')).toContain(lastSend);
      expect(await sourcesOf(SENDER, 'climb_strength')).not.toContain(climbSourceId(EQ_BOARD, capClimb(2)));
      expect(await pointsOf(SENDER, 'climb_strength')).toBe(4 * 5 + 6 * 3);

      // A bundle keeps its slot while one field earns; with both vetoed the 31st bundle earns.
      const thirdBundle = climbAngleSourceId(EQ_BOARD, capClimb(3), EQ_ANGLE);
      await runner.run(veto(SENDER, 'help_rating_quality', thirdBundle));
      expect(await sourcesOf(SENDER, 'help_rating_quality')).toHaveLength(29);
      expect(await sourcesOf(SENDER, 'help_rating_grade')).not.toContain(lastBundle);
      await runner.run(veto(SENDER, 'help_rating_grade', thirdBundle));
      expect(await sourcesOf(SENDER, 'help_rating_quality')).toContain(lastBundle);
      expect(await sourcesOf(SENDER, 'help_rating_grade')).toContain(lastBundle);
      expect(await sourcesOf(SENDER, 'help_rating_grade')).not.toContain(thirdBundle);

      // The setter's points cap: the vetoed row's points go to the next sender in line.
      const vetoedSetting = climbSenderSourceId(EQ_BOARD, capClimb(5), SENDER);
      await runner.run(veto(SETTER_FOUR, 'setting_early', vetoedSetting));
      expect(await sourcesOf(SETTER_FOUR, 'setting_early')).not.toContain(vetoedSetting);
      expect(await pointsOf(SETTER_FOUR, 'setting_early')).toBe(50);
      await assertRebuildEquivalence(runner.deleted());
    },
    TIMEOUT_MS,
  );

  it(
    'keeps a beta row and a setting row vetoed when later facts move their kind',
    async () => {
      const runner = createScriptRunner();
      // Nine of the crowd send the first climb, then the sender: rank 10 pays the setter early.
      await runner.runAll(
        EQ_CROWD.slice(0, 9).map((userId, index): ScriptAction => ({
          kind: 'send',
          label: `crowd-${index + 1}`,
          userId,
          climbUuid: CLIMB_ONE,
        })),
      );
      // The sender sends all four climbs and posts a video of each: the cap pays the first three.
      await runner.runAll(
        [CLIMB_ONE, CLIMB_TWO, CLIMB_THREE, CLIMB_FOUR].flatMap((climbUuid, index): ScriptAction[] => [
          { kind: 'send', label: `own-${index + 1}`, userId: SENDER, climbUuid },
          {
            kind: 'beta',
            label: `own-${index + 1}`,
            link: `https://www.instagram.com/reel/EqVeto${index + 1}/`,
            verified: true,
          },
        ]),
      );
      const betaClimbs = async () =>
        (await snapshotLedger()).live
          .filter((row) => row.userId === SENDER && String(row.kind).startsWith('help_beta_'))
          .map((row) => `${String(row.sourceId).split(':')[1]} ${row.kind}`)
          .sort();
      // Nine climbers sent the first climb before its video, so that video is wanted.
      expect(await betaClimbs()).toEqual([
        `${CLIMB_ONE} help_beta_wanted`,
        `${CLIMB_TWO} help_beta_first`,
        `${CLIMB_THREE} help_beta_first`,
      ]);
      const senderSetting = climbSenderSourceId(EQ_BOARD, CLIMB_ONE, SENDER);
      expect(await sourcesOf(SETTER_ONE, 'setting_early')).toContain(senderSetting);

      // Veto the first climb's video: the fourth video takes the freed slot.
      const [wantedVideo] = await liveRows(SENDER, 'help_beta_wanted');
      await runner.run(veto(SENDER, 'help_beta_wanted', String(wantedVideo.sourceId)));
      expect(await betaClimbs()).toEqual([
        `${CLIMB_TWO} help_beta_first`,
        `${CLIMB_THREE} help_beta_first`,
        `${CLIMB_FOUR} help_beta_first`,
      ]);
      // An older Aurora video arrives: the vetoed row would now be an alternative, and stays vetoed.
      await runner.run({
        kind: 'auroraBeta',
        climbUuid: CLIMB_ONE,
        link: 'https://www.instagram.com/p/EqVetoAurora/',
        createdAt: '2020-01-01 00:00:00.000000',
      });
      expect((await betaClimbs()).some((row) => row.startsWith(CLIMB_ONE))).toBe(false);

      // Veto the sender's early setting row, then a backdated send pushes the sender to rank 11.
      await runner.run(veto(SETTER_ONE, 'setting_early', senderSetting));
      await runner.run({
        kind: 'send',
        label: 'crowd-10',
        userId: EQ_CROWD[9],
        climbUuid: CLIMB_ONE,
        climbedAgoMs: 30 * DAY_MS,
      });
      const setterSources = [
        ...(await sourcesOf(SETTER_ONE, 'setting_early')),
        ...(await sourcesOf(SETTER_ONE, 'setting_later')),
      ];
      expect(setterSources).toHaveLength(10);
      expect(setterSources).not.toContain(senderSetting);
      expect(await sourcesOf(SETTER_ONE, 'setting_early')).toContain(
        climbSenderSourceId(EQ_BOARD, CLIMB_ONE, EQ_CROWD[9]),
      );
      await assertRebuildEquivalence(runner.deleted());
    },
    TIMEOUT_MS,
  );
});
