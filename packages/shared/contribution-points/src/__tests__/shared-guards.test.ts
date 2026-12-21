import { describe, expect, it } from 'vitest';
import { isAccountOldEnough, isNotSelf, isVisibleAudience, passesClimbFilter } from '../guards';
import { planFirstBetaRows } from '../planners/beta';
import { planRatingRows } from '../planners/rating';
import { planSettingRows } from '../planners/setting';
import type { ClimbFact } from '../types';
import { account, accounts, beta, climb, daysAfter, NOON, rowsOf, settingFacts, tick } from './fixtures';

const youngAt = (at: Date) => account('young', daysAfter(at, -13));

describe('shared age gate', () => {
  it('opens exactly 14 days after created_at, server time', () => {
    const joined = new Date('2026-06-01T00:00:00Z');
    expect(isAccountOldEnough(account('climber', joined), daysAfter(joined, 14))).toBe(true);
    expect(isAccountOldEnough(account('climber', joined), new Date(daysAfter(joined, 14).getTime() - 1))).toBe(false);
    expect(isAccountOldEnough(undefined, NOON)).toBe(false);
  });

  it('setting: a young setter (earner) or a young sender (actor) earns nothing', () => {
    const youngSetter = settingFacts({
      senderIds: ['sender'],
      climbs: [climb({ setterId: 'young' })],
      ticks: [tick()],
      accounts: [youngAt(NOON), account('sender')],
    });
    expect(rowsOf(planSettingRows(youngSetter), 'young')).toEqual([]);
    const youngSender = settingFacts({
      senderIds: ['young'],
      climbs: [climb()],
      ticks: [tick({ userId: 'young' })],
      accounts: [account('setter'), youngAt(NOON)],
    });
    expect(rowsOf(planSettingRows(youngSender), 'setter')).toEqual([]);
  });

  it('reads server created_at: a forged later climbed_at does not open the gate', () => {
    const forged = tick({ userId: 'young', quality: 4, climbedAt: daysAfter(NOON, 30) });
    expect(planRatingRows({ climbs: [climb()], ticks: [forged], accounts: [youngAt(NOON)] })).toEqual([]);
  });

  it('rating: a young rater earns nothing', () => {
    expect(
      planRatingRows({ climbs: [climb()], ticks: [tick({ userId: 'young', quality: 4 })], accounts: [youngAt(NOON)] }),
    ).toEqual([]);
  });

  it('first beta: a young poster earns nothing', () => {
    const facts = {
      climbs: [climb()],
      ticks: [tick({ userId: 'young', tickUuid: 'young-send' })],
      betas: [beta({ createdByUserId: 'young', tickUuid: 'young-send', tickAudience: 'public' })],
      accounts: [youngAt(NOON)],
    };
    expect(planFirstBetaRows(facts)).toEqual([]);
  });
});

describe('not self', () => {
  it('compares the contributor with the owner', () => {
    expect(isNotSelf('climber', 'climber')).toBe(false);
    expect(isNotSelf('climber', 'setter')).toBe(true);
    expect(isNotSelf('climber', null)).toBe(true);
  });
});

describe('only_me', () => {
  it('only_me is the one excluded audience', () => {
    expect(['public', 'followers', 'only_me'].map((audience) => isVisibleAudience(audience as 'public'))).toEqual([
      true,
      true,
      false,
    ]);
  });

  it('an only_me send earns its setter nothing, and an only_me rating earns nothing', () => {
    const settingRows = planSettingRows(
      settingFacts({ senderIds: ['sender'], climbs: [climb()], ticks: [tick({ audience: 'only_me' })] }),
    );
    expect(rowsOf(settingRows, 'setter')).toEqual([]);
    const ratingRows = planRatingRows({
      climbs: [climb()],
      ticks: [tick({ userId: 'rater', quality: 4, audience: 'only_me' })],
      accounts: accounts('rater'),
    });
    expect(ratingRows).toEqual([]);
  });

  it('only_me beta, and beta on an only_me tick, neither earn nor block', () => {
    const posterSend = tick({ userId: 'poster', tickUuid: 'poster-send' });
    const facts = (betaAudience: 'public' | 'only_me', tickAudience: 'public' | 'only_me') => ({
      climbs: [climb()],
      ticks: [posterSend],
      betas: [beta({ tickUuid: 'poster-send', audience: betaAudience, tickAudience })],
      accounts: accounts('poster'),
    });
    expect(planFirstBetaRows(facts('public', 'public'))).toHaveLength(1);
    expect(planFirstBetaRows(facts('only_me', 'public'))).toEqual([]);
    expect(planFirstBetaRows(facts('public', 'only_me'))).toEqual([]);
    const earlier = {
      createdByUserId: 'rival',
      link: 'https://www.instagram.com/p/000/',
      createdAt: '2026-06-01T00:00:00Z',
    };
    const blockers = [
      beta({ ...earlier, audience: 'only_me' }),
      beta({ ...earlier, tickUuid: 'rival-send', tickAudience: 'only_me' }),
    ];
    for (const blocker of blockers) {
      const withBlocker = facts('public', 'public');
      expect(
        planFirstBetaRows({ ...withBlocker, betas: [blocker, ...withBlocker.betas] }).map((row) => row.userId),
      ).toEqual(['poster']);
    }
  });
});

describe('climb filter: hidden, draft, unlisted and spray climbs earn nothing', () => {
  const blocked: [string, ClimbFact][] = [
    ['hidden', climb({ isHidden: true })],
    ['draft', climb({ isDraft: true })],
    ['unlisted', climb({ isListed: false })],
    ['spray', climb({ boardType: 'spray' })],
  ];

  it.each(blocked)('%s', (_, blockedClimb) => {
    expect(passesClimbFilter(blockedClimb)).toBe(false);
    const send = tick({ boardType: blockedClimb.boardType });
    expect(
      rowsOf(planSettingRows(settingFacts({ senderIds: ['sender'], climbs: [blockedClimb], ticks: [send] })), 'setter'),
    ).toEqual([]);
    const rated = tick({ userId: 'rater', quality: 4, boardType: blockedClimb.boardType });
    expect(planRatingRows({ climbs: [blockedClimb], ticks: [rated], accounts: accounts('rater') })).toEqual([]);
    const posterSend = tick({ userId: 'poster', tickUuid: 'poster-send', boardType: blockedClimb.boardType });
    const betaRow = beta({ boardType: blockedClimb.boardType, tickUuid: 'poster-send', tickAudience: 'public' });
    expect(
      planFirstBetaRows({
        climbs: [blockedClimb],
        ticks: [posterSend],
        betas: [betaRow],
        accounts: accounts('poster'),
      }),
    ).toEqual([]);
  });

  it('a listed, published, visible climb passes', () => {
    expect(passesClimbFilter(climb())).toBe(true);
    expect(passesClimbFilter(climb({ isDraft: null, isHidden: null }))).toBe(true);
    expect(passesClimbFilter(undefined)).toBe(false);
  });
});
