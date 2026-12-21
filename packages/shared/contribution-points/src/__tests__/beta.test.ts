import { describe, expect, it } from 'vitest';
import { planBetaRows } from '../planners/beta';
import type { BetaFact, TickFact } from '../types';
import { beta, climb, climbs, minutesAfter, NOON, NOON_WEEK, pointsOf, rowsOf, tick } from './fixtures';

const at = (minutes: number) => minutesAfter(NOON, minutes).toISOString();
const plan = (betas: BetaFact[], ticks: TickFact[] = [], overrides = {}) =>
  planBetaRows({ climbs: [climb(), climb({ climbUuid: 'climb-b' })], ticks, betas, ...overrides });

/** Five distinct native senders an hour before `NOON`. */
const fiveSenders = () =>
  Array.from({ length: 5 }, (_, index) => tick({ userId: `sender-${index}`, createdAt: minutesAfter(NOON, -60) }));

describe('first, wanted, alternative', () => {
  it('the first listed video on a climb pays 20', () => {
    expect(rowsOf(plan([beta()]), 'poster')).toEqual([
      expect.objectContaining({
        kind: 'help_beta_first',
        points: 20,
        sourceId: 'kilter:climb-a:instagram:AAA',
        bucket: NOON_WEEK,
      }),
    ]);
  });

  it('first after 5 distinct non-setter senders pays 30 (wanted); the poster counts', () => {
    expect(rowsOf(plan([beta()], fiveSenders()), 'poster', 'help_beta_wanted')).toHaveLength(1);
    const posterAmongFive = [
      ...fiveSenders().slice(0, 4),
      tick({ userId: 'poster', createdAt: minutesAfter(NOON, -60) }),
    ];
    expect(rowsOf(plan([beta()], posterAmongFive), 'poster', 'help_beta_wanted')).toHaveLength(1);
  });

  it('wanted ignores the setter, only_me sends, other angles and sends logged after the video (D7)', () => {
    const notCounted = [
      ...fiveSenders().slice(0, 4),
      tick({ userId: 'setter', createdAt: minutesAfter(NOON, -60) }),
      tick({ userId: 'hidden', audience: 'only_me', createdAt: minutesAfter(NOON, -60) }),
      tick({ userId: 'other-angle', angle: 30, createdAt: minutesAfter(NOON, -60) }),
      tick({ userId: 'backdated', createdAt: minutesAfter(NOON, 5), climbedAt: minutesAfter(NOON, -600) }),
    ];
    expect(rowsOf(plan([beta()], notCounted), 'poster', 'help_beta_first')).toHaveLength(1);
  });

  it('a later video on the same climb pays 10 (alternative); no row pays twice', () => {
    const rows = plan([
      beta(),
      beta({ link: 'b', videoIdentity: 'instagram:BBB', createdAt: at(5), createdByUserId: 'second' }),
    ]);
    expect(rowsOf(rows, 'poster').map((row) => row.kind)).toEqual(['help_beta_first']);
    expect(rowsOf(rows, 'second').map((row) => row.kind)).toEqual(['help_beta_alternative']);
  });

  it('a video at another angle is first there; a null angle competes with every angle', () => {
    const otherAngle = beta({
      link: 'b',
      videoIdentity: 'instagram:BBB',
      createdAt: at(5),
      createdByUserId: 'second',
      angle: 30,
    });
    expect(rowsOf(plan([beta(), otherAngle]), 'second', 'help_beta_first')).toHaveLength(1);
    const anyAngle = beta({ angle: null });
    expect(rowsOf(plan([anyAngle, otherAngle]), 'second', 'help_beta_alternative')).toHaveLength(1);
  });

  it('competes across alias members of the canonical climb', () => {
    const onAlias = beta({
      climbUuid: 'alias',
      canonicalClimbUuid: 'climb-a',
      link: 'b',
      videoIdentity: 'instagram:BBB',
      createdAt: at(5),
      createdByUserId: 'second',
    });
    expect(rowsOf(plan([beta(), onAlias]), 'second', 'help_beta_alternative')).toHaveLength(1);
  });
});

describe('the first-video competition', () => {
  it('an unverified raw TikTok row blocks a later verified first, and earns nothing itself', () => {
    const tiktok = beta({
      link: 't',
      videoIdentity: 'tiktok:T',
      verified: false,
      createdByUserId: 'tiktoker',
      createdAt: at(-5),
    });
    const rows = plan([tiktok, beta()]);
    expect(rowsOf(rows, 'tiktoker')).toEqual([]);
    expect(rowsOf(rows, 'poster').map((row) => row.kind)).toEqual(['help_beta_alternative']);
  });

  it('unattributed Aurora rows and rows with no usable time block too', () => {
    for (const blocker of [
      beta({ link: 'aurora', videoIdentity: 'instagram:X', createdByUserId: null, createdAt: at(-5) }),
      beta({ link: 'undated', videoIdentity: 'instagram:Y', createdByUserId: 'other', createdAt: null }),
      beta({ link: 'garbled', videoIdentity: 'instagram:Z', createdByUserId: 'other', createdAt: 'yesterday' }),
    ]) {
      expect(rowsOf(plan([blocker, beta()]), 'poster', 'help_beta_alternative')).toHaveLength(1);
      expect(rowsOf(plan([blocker, beta()]), 'other')).toEqual([]);
    }
  });

  it('an unlisted row neither competes nor earns', () => {
    const unlisted = beta({
      link: 'u',
      videoIdentity: 'instagram:U',
      createdByUserId: 'hider',
      createdAt: at(-5),
      isListed: false,
    });
    const rows = plan([unlisted, beta()]);
    expect(rowsOf(rows, 'hider')).toEqual([]);
    expect(rowsOf(rows, 'poster', 'help_beta_first')).toHaveLength(1);
  });

  it('a friend-filmed video earns with no send of the poster’s own', () => {
    expect(rowsOf(plan([beta({ attachedTick: null })], []), 'poster', 'help_beta_first')).toHaveLength(1);
  });

  it('the setter’s own video earns nothing but still blocks first', () => {
    const setterVideo = beta({ link: 's', videoIdentity: 'instagram:S', createdByUserId: 'setter', createdAt: at(-5) });
    const rows = plan([setterVideo, beta()]);
    expect(rowsOf(rows, 'setter')).toEqual([]);
    expect(rowsOf(rows, 'poster', 'help_beta_alternative')).toHaveLength(1);
  });

  it('an only_me video, or one on an only_me tick, never earns (D5)', () => {
    const onlyMe = beta({ audience: 'only_me' });
    const onHiddenTick = beta({
      attachedTick: { tickUuid: 't', layoutId: 1, boardId: 10, gymId: 20, audience: 'only_me' },
    });
    expect(plan([onlyMe])).toEqual([]);
    expect(plan([onHiddenTick])).toEqual([]);
  });

  it('a hidden or draft climb pays no beta', () => {
    expect(planBetaRows({ climbs: [climb({ isHidden: true })], ticks: [], betas: [beta()] })).toEqual([]);
    expect(planBetaRows({ climbs: [climb({ isDraft: true })], ticks: [], betas: [beta()] })).toEqual([]);
  });

  it('orders by parsed time, not text: a later Aurora timestamp sorts before an ISO one as text (D6)', () => {
    const aurora = beta({
      link: 'a',
      videoIdentity: 'instagram:A1',
      createdByUserId: 'aurora-poster',
      createdAt: '2026-06-10 12:30:00.000000',
    });
    const iso = beta({
      link: 'i',
      videoIdentity: 'instagram:I1',
      createdByUserId: 'iso-poster',
      createdAt: '2026-06-10T12:00:00.000Z',
    });
    const rows = plan([aurora, iso]);
    expect(rowsOf(rows, 'iso-poster', 'help_beta_first')).toHaveLength(1);
    expect(rowsOf(rows, 'aurora-poster', 'help_beta_alternative')).toHaveLength(1);
  });
});

describe('dedup, cap and veto', () => {
  it('one video identity earns once per climb: the earliest listed row wins', () => {
    const repost = beta({
      climbUuid: 'alias',
      canonicalClimbUuid: 'climb-a',
      createdByUserId: 'reposter',
      createdAt: at(5),
    });
    const rows = plan([beta(), repost]);
    expect(rowsOf(rows, 'reposter')).toEqual([]);
    expect(rowsOf(rows, 'poster')).toHaveLength(1);
  });

  it('keeps 3 rows a week in beta order: chronology can pay 60, not 80 (test_model.py:121-127)', () => {
    const climbFacts = climbs(4);
    const ticks = climbFacts
      .slice(2)
      .flatMap((wantedClimb) =>
        Array.from({ length: 5 }, (_, index) =>
          tick({ userId: `fan-${index}`, climbUuid: wantedClimb.climbUuid, createdAt: minutesAfter(NOON, -600) }),
        ),
      );
    const others = (climbUuid: string) =>
      beta({
        climbUuid,
        link: `x-${climbUuid}`,
        videoIdentity: `instagram:X${climbUuid}`,
        createdByUserId: 'earlier',
        createdAt: at(-100),
      });
    const betas = [
      others('climb-0'),
      beta({ climbUuid: 'climb-0', link: 'alt', videoIdentity: 'instagram:ALT', createdAt: at(1) }),
      beta({ climbUuid: 'climb-1', link: 'first', videoIdentity: 'instagram:FIRST', createdAt: at(2) }),
      beta({ climbUuid: 'climb-2', link: 'wanted-1', videoIdentity: 'instagram:W1', createdAt: at(3) }),
      beta({ climbUuid: 'climb-3', link: 'wanted-2', videoIdentity: 'instagram:W2', createdAt: at(4) }),
    ];
    const rows = rowsOf(planBetaRows({ climbs: climbFacts, ticks, betas }), 'poster');
    expect(rows.map((row) => row.kind).sort()).toEqual([
      'help_beta_alternative',
      'help_beta_first',
      'help_beta_wanted',
    ]);
    expect(pointsOf(rows)).toBe(60);
  });

  it('a veto frees the cap slot but the vetoed row still blocks first for others', () => {
    const rows = plan(
      [beta(), beta({ link: 'b', videoIdentity: 'instagram:BBB', createdAt: at(5), createdByUserId: 'second' })],
      [],
      {
        overrides: [{ userId: 'poster', kind: 'help_beta_first', sourceId: 'kilter:climb-a:instagram:AAA' }],
      },
    );
    expect(rowsOf(rows, 'poster')).toEqual([]);
    expect(rowsOf(rows, 'second', 'help_beta_alternative')).toHaveLength(1);
  });

  it('a veto on help_beta_first still holds when an earlier row moves it to alternative', () => {
    const overrides = [
      { userId: 'poster', kind: 'help_beta_first' as const, sourceId: 'kilter:climb-a:instagram:AAA' },
    ];
    const earlierAurora = beta({
      link: 'aurora',
      videoIdentity: 'instagram:OLD',
      createdByUserId: null,
      createdAt: at(-5),
    });
    expect(rowsOf(plan([beta()], [], { overrides }), 'poster')).toEqual([]);
    expect(rowsOf(plan([beta(), earlierAurora], [], { overrides }), 'poster')).toEqual([]);
  });

  it('a non-earning earliest copy of a video wins the dedup and blocks a later earning copy (strict reading)', () => {
    const privateCopy = beta({ createdByUserId: 'first-copy', audience: 'only_me' });
    const repost = beta({ link: 'b', createdByUserId: 'reposter', createdAt: at(5) });
    const rows = plan([privateCopy, repost]);
    expect(rowsOf(rows, 'first-copy')).toEqual([]);
    expect(rowsOf(rows, 'reposter')).toEqual([]);
  });

  it('takes place from the attached tick, else counts toward all boards only', () => {
    const attached = beta({
      attachedTick: { tickUuid: 'tick-x', layoutId: 2, boardId: 77, gymId: 88, audience: 'public' },
    });
    expect(plan([attached])[0]).toMatchObject({
      boardId: 77,
      gymId: 88,
      layoutId: 2,
      tickUuid: 'tick-x',
      climbUuid: 'climb-a',
    });
    expect(plan([beta()])[0]).toMatchObject({ boardId: null, gymId: null, tickUuid: null, boardType: 'kilter' });
  });
});
