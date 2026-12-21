/**
 * The dry run's deviation counts (dry-run-deviations.ts), on one hand-built
 * page: each D-metric of `science-alignment.md` section 7 that one snapshot
 * can measure, and the worst `climb_state` fan-out. No database.
 */
import { describe, expect, it } from 'vite-plus/test';
import {
  betaSourceId,
  buildRow,
  climbAngleSourceId,
  climbSourceId,
  priceFor,
  weekSourceId,
  type BetaFact,
  type ClimbFact,
  type DesiredRow,
  type FlatPricedKind,
  type TickFact,
} from '@boardsesh/contribution-points';
import { createDeviationAccumulator } from '../dry-run-deviations';

const BOARD = 'kilter';
const CLIMB = 'dev-climb';
const OTHER_CLIMB = 'dev-other-climb';
const SETTER = 'dev-setter';
const CLIMBER = 'dev-climber';
const POSTER = 'dev-poster';
/** Monday of ISO week 2026-W10. */
const MONDAY = new Date('2026-03-02T10:00:00Z');
const HOUR_MS = 3_600_000;

function climb(climbUuid: string, setterId: string | null): ClimbFact {
  return { boardType: BOARD, climbUuid, setterId, isDraft: false, isListed: true, isHidden: false };
}

function tick(tickUuid: string, userId: string, overrides: Partial<TickFact> = {}): TickFact {
  return {
    tickId: Number(tickUuid.replace(/\D/g, '')) || 1,
    tickUuid,
    userId,
    boardType: BOARD,
    climbUuid: CLIMB,
    canonicalClimbUuid: CLIMB,
    layoutId: 1,
    boardId: null,
    gymId: null,
    angle: 40,
    status: 'send',
    origin: 'native',
    quality: null,
    difficulty: null,
    opinionManaged: false,
    createdAt: MONDAY,
    climbedAt: MONDAY,
    audience: 'public',
    ...overrides,
  };
}

function beta(link: string, createdByUserId: string | null, overrides: Partial<BetaFact> = {}): BetaFact {
  return {
    boardType: BOARD,
    climbUuid: CLIMB,
    canonicalClimbUuid: CLIMB,
    link,
    angle: 40,
    isListed: true,
    createdAt: new Date(MONDAY.getTime() + 5 * HOUR_MS).toISOString(),
    createdByUserId,
    videoIdentity: `instagram:${link}`,
    verified: true,
    audience: 'public',
    attachedTick: null,
    ...overrides,
  };
}

function row(kind: FlatPricedKind, userId: string, sourceId: string, tickUuid: string | null): DesiredRow {
  return buildRow(
    kind,
    {
      userId,
      actorId: userId,
      sourceId,
      earnedAt: MONDAY,
      bucket: '2026-W10',
      boardType: BOARD,
      layoutId: 1,
      boardId: null,
      gymId: null,
      climbUuid: CLIMB,
      tickUuid,
    },
    priceFor(kind, MONDAY),
  );
}

describe('dry-run deviation counts', () => {
  it('counts each deviation the page shows, once', () => {
    // The climber's followers-only send, logged Monday but climbed the week before, with both opinions.
    const send = tick('t1', CLIMBER, {
      audience: 'followers',
      quality: 3,
      difficulty: 17,
      climbedAt: new Date(MONDAY.getTime() - 3 * 24 * HOUR_MS),
    });
    // Five other climbers logged sends before the video, but climbed them after it.
    const crowd = Array.from({ length: 5 }, (_, index) =>
      tick(`t${index + 10}`, `dev-crowd-${index}`, {
        createdAt: new Date(MONDAY.getTime() + HOUR_MS),
        climbedAt: new Date(MONDAY.getTime() + 9 * HOUR_MS),
      }),
    );
    const climbAngle = climbAngleSourceId(BOARD, CLIMB, 40);
    const wantedVideo = beta('wanted', POSTER);
    const desired = [
      row('climb_first_send', CLIMBER, climbSourceId(BOARD, CLIMB), 't1'),
      row('climb_participation', CLIMBER, weekSourceId('2026-W10'), 't1'),
      row('help_rating_quality', CLIMBER, climbAngle, 't1'),
      row('help_rating_quality_scarce', CLIMBER, climbAngle, 't1'),
      // Paid without its scarce bonus, though no public climber has rated the grade.
      row('help_rating_grade', CLIMBER, climbAngle, 't1'),
      row('help_beta_wanted', POSTER, betaSourceId(BOARD, CLIMB, 'instagram:wanted'), null),
    ];
    const betas = [
      wantedVideo,
      // The setter's copy came first, so the climber's later copy of the same video earns nothing (D12).
      beta('copied', SETTER, { createdAt: new Date(MONDAY.getTime() + HOUR_MS).toISOString() }),
      beta('copied', 'dev-copier', { link: 'copied-again', videoIdentity: 'instagram:copied' }),
      beta('unverified', 'dev-unverified', { verified: false }),
      beta('hidden', 'dev-hidden', { audience: 'only_me' }),
      // Aurora text sorts before ISO text on the same day, though it is an hour later (D6).
      beta('aurora', null, {
        canonicalClimbUuid: OTHER_CLIMB,
        climbUuid: OTHER_CLIMB,
        createdAt: '2026-03-02 09:00:00.000000',
      }),
      beta('native', null, {
        canonicalClimbUuid: OTHER_CLIMB,
        climbUuid: OTHER_CLIMB,
        createdAt: '2026-03-02T08:00:00.000Z',
      }),
    ];
    const accumulator = createDeviationAccumulator();
    const page = {
      pageUserIds: [CLIMBER, POSTER],
      desired,
      ticks: new Map([send, ...crowd].map((fact) => [fact.tickUuid, fact])),
      climbs: new Map([
        [climbSourceId(BOARD, CLIMB), climb(CLIMB, SETTER)],
        [climbSourceId(BOARD, OTHER_CLIMB), climb(OTHER_CLIMB, null)],
      ]),
      betas,
      privateProfiles: new Set([CLIMBER]),
    };
    accumulator.addPage(page);
    // A second page reading the same climbs' betas counts them once.
    accumulator.addPage({ ...page, pageUserIds: [], desired: [], privateProfiles: new Set() });
    const report = accumulator.finish();

    // D1 and D2: the climber's first send, participation and rating fields came from a followers-only tick.
    expect(report.followersOnlyPoints).toEqual({ climbing: 10, setting: 0, help: 5, community: 0 });
    expect(report.privateProfilePoints).toEqual({ climbing: 10, setting: 0, help: 5, community: 0 });
    // D3: every row the send caused sits in W10, and the send was climbed in W09.
    expect(report.climbedWeekDiffers).toEqual({ rows: 5, points: 15 });
    // D4: the grade is scarce by the model's current count; the quality bonus matches it.
    expect(report.scarcityFlips).toEqual({ awardOnly: 0, currentOnly: 1 });
    // D7: by climbed_at no one had sent before the video.
    expect(report.wantedFlips).toEqual({ serverOnly: 1, climbedOnly: 0 });
    expect(report.dedupWithheld).toMatchObject({ setter: 1, unattributed: 0 });
    expect([report.unverifiedWithheld, report.onlyMeBetaWithheld, report.betaOrderDisagreements]).toEqual([1, 1, 1]);
    // Only the climber is a page climber with a fact on the climb: one (climber, week) pair.
    expect(report.climbStateFanOut).toEqual({ worstClimb: 1, climbsOverOnePage: 0 });
    // Invite figures, D8 and D9 moved to the referral report (dry-run-referrals.ts).
    expect(Object.keys(report.notMeasured)).not.toContain('referralSlots');
    expect(report.managedOpinionWithheld).toEqual({ ticks: 0, quality: 0, grade: 0 });
  });

  it('counts each page climber’s managed counted send once (D13)', () => {
    const managed = { opinionManaged: true, climbUuid: OTHER_CLIMB, canonicalClimbUuid: OTHER_CLIMB };
    const ticks = [
      tick('m1', CLIMBER, { ...managed, quality: 4, difficulty: 18 }),
      tick('m2', CLIMBER, { ...managed, difficulty: 19, angle: 30 }),
      // Not counted: an only_me send, an attempt, and another page's climber.
      tick('m3', CLIMBER, { ...managed, quality: 2, audience: 'only_me', angle: 20 }),
      tick('m4', CLIMBER, { ...managed, quality: 2, status: 'attempt', angle: 25 }),
      tick('m5', 'dev-elsewhere', { ...managed, quality: 5 }),
    ];
    const accumulator = createDeviationAccumulator();
    const page = {
      pageUserIds: [CLIMBER],
      desired: [],
      ticks: new Map(ticks.map((fact) => [fact.tickUuid, fact])),
      climbs: new Map([[climbSourceId(BOARD, OTHER_CLIMB), climb(OTHER_CLIMB, null)]]),
      betas: [],
      privateProfiles: new Set<string>(),
    };
    accumulator.addPage(page);
    accumulator.addPage(page);
    expect(accumulator.finish().managedOpinionWithheld).toEqual({ ticks: 2, quality: 1, grade: 2 });
  });

  it('reads a beta row from the copy that won its video, whatever order the betas arrive in', () => {
    const alias = 'dev-alias-climb';
    // The poster's own earlier public copy, on an alias of the climb, wins the video.
    const winner = beta('first-copy', POSTER, { climbUuid: alias, videoIdentity: 'instagram:shared' });
    // A later followers-only copy of the same video loses it and earns nothing.
    const loser = beta('second-copy', POSTER, {
      videoIdentity: 'instagram:shared',
      audience: 'followers',
      createdAt: new Date(MONDAY.getTime() + 30 * HOUR_MS).toISOString(),
    });
    const sentAt = new Date(MONDAY.getTime() + 10 * HOUR_MS);
    // Five climbers sent between the two copies: wanted by the loser's time, not the winner's.
    const crowd = Array.from({ length: 5 }, (_, index) =>
      tick(`t${index + 20}`, `dev-crowd-${index}`, { createdAt: sentAt, climbedAt: sentAt }),
    );
    const desired = [row('help_beta_first', POSTER, betaSourceId(BOARD, CLIMB, 'instagram:shared'), null)];
    for (const betas of [
      [winner, loser],
      [loser, winner],
    ]) {
      const accumulator = createDeviationAccumulator();
      accumulator.addPage({
        pageUserIds: [POSTER],
        desired,
        ticks: new Map(crowd.map((fact) => [fact.tickUuid, fact])),
        climbs: new Map([[climbSourceId(BOARD, CLIMB), climb(CLIMB, SETTER)]]),
        betas,
        privateProfiles: new Set<string>(),
      });
      const report = accumulator.finish();
      expect(report.followersOnlyPoints).toEqual({ climbing: 0, setting: 0, help: 0, community: 0 });
      expect(report.wantedFlips).toEqual({ serverOnly: 0, climbedOnly: 0 });
    }
  });
});
