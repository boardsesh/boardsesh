import { describe, expect, it } from 'vitest';
import { isVerifiedBeta, parseBetaTimestamp } from '../guards';
import { planFirstBetaRows } from '../planners/beta';
import type { BetaFact, ClimbFact, TickFact } from '../types';
import { accounts, beta, climb, NOON, tick } from './fixtures';

const posterSend = tick({ userId: 'poster', tickUuid: 'poster-send' });

function betaFacts(betas: BetaFact[], extra: { ticks?: TickFact[]; climbs?: ClimbFact[] } = {}) {
  return {
    climbs: extra.climbs ?? [climb()],
    ticks: extra.ticks ?? [posterSend],
    betas,
    accounts: accounts('setter', 'poster', 'rival'),
  };
}

const ownBeta = (overrides: Partial<BetaFact> = {}) =>
  beta({ tickUuid: 'poster-send', tickAudience: 'public', ...overrides });

describe('help_first_beta', () => {
  it('pays 10 points to the poster of the first verified video on their own send', () => {
    const [row] = planFirstBetaRows(betaFacts([ownBeta()]));
    expect(row).toMatchObject({
      userId: 'poster',
      kind: 'help_first_beta',
      category: 'help',
      sourceType: 'climb',
      sourceId: 'kilter:climb-a',
      points: 10,
      earnedAt: NOON,
      tickUuid: 'poster-send',
      boardId: 10,
      gymId: 20,
    });
  });

  it('setter’s own beta: the setter earns nothing, and blocks the climb', () => {
    const setterSend = tick({ userId: 'setter', tickUuid: 'setter-send' });
    const setterBeta = beta({
      createdByUserId: 'setter',
      tickUuid: 'setter-send',
      tickAudience: 'public',
      createdAt: '2026-06-09T12:00:00Z',
    });
    const facts = betaFacts(
      [setterBeta, ownBeta({ link: 'https://www.instagram.com/p/BBB/', videoIdentity: 'instagram:BBB' })],
      {
        ticks: [setterSend, posterSend],
      },
    );
    expect(planFirstBetaRows(facts)).toEqual([]);
  });

  it('own-send requirement: no tick, someone else’s tick or a tick on another climb earns nothing', () => {
    const rivalSend = tick({ userId: 'rival', tickUuid: 'rival-send' });
    const otherClimbSend = tick({ userId: 'poster', tickUuid: 'other-climb', climbUuid: 'climb-b' });
    const ticks = [posterSend, rivalSend, otherClimbSend];
    expect(planFirstBetaRows(betaFacts([beta()], { ticks }))).toEqual([]);
    expect(planFirstBetaRows(betaFacts([ownBeta({ tickUuid: 'rival-send' })], { ticks }))).toEqual([]);
    expect(planFirstBetaRows(betaFacts([ownBeta({ tickUuid: 'other-climb' })], { ticks }))).toEqual([]);
  });

  it('if the first verified video fails the earner guards, the next poster earns nothing either', () => {
    const rivalSend = tick({ userId: 'rival', tickUuid: 'rival-send' });
    const unattached = beta({ createdAt: '2026-06-09T12:00:00Z' });
    const rivalBeta = beta({
      createdByUserId: 'rival',
      tickUuid: 'rival-send',
      tickAudience: 'public',
      link: 'https://www.instagram.com/p/RRR/',
    });
    expect(planFirstBetaRows(betaFacts([unattached, rivalBeta], { ticks: [rivalSend] }))).toEqual([]);
  });
});

describe('verified identity', () => {
  it('Aurora rows and Instagram rows with a thumbnail or username are verified; raw and TikTok are not', () => {
    expect(isVerifiedBeta(beta({ origin: 'aurora', videoIdentity: 'raw:https://example.com' }))).toBe(true);
    expect(isVerifiedBeta(beta({ thumbnail: null, foreignUsername: 'climber' }))).toBe(true);
    expect(isVerifiedBeta(beta({ thumbnail: null, foreignUsername: null }))).toBe(false);
    expect(isVerifiedBeta(beta({ videoIdentity: 'tiktok:123' }))).toBe(false);
    expect(isVerifiedBeta(beta({ videoIdentity: 'raw:https://example.com/v' }))).toBe(false);
  });

  it('earlier raw and TikTok rows neither earn nor block', () => {
    const earlierRaw = beta({
      createdByUserId: 'rival',
      link: 'https://example.com/v',
      videoIdentity: 'raw:https://example.com/v',
      createdAt: '2026-06-01T00:00:00Z',
    });
    const earlierTikTok = beta({
      createdByUserId: 'rival',
      link: 'https://tiktok.com/x',
      videoIdentity: 'tiktok:9',
      createdAt: '2026-06-02T00:00:00Z',
    });
    const rows = planFirstBetaRows(betaFacts([earlierRaw, earlierTikTok, ownBeta()]));
    expect(rows.map((row) => row.userId)).toEqual(['poster']);
  });

  it('an earlier Aurora row is first, so nobody earns', () => {
    const aurora = beta({
      origin: 'aurora',
      createdByUserId: null,
      link: 'https://aurora/v',
      createdAt: '2026-06-01 08:00:00.000000',
    });
    expect(planFirstBetaRows(betaFacts([aurora, ownBeta()]))).toEqual([]);
  });
});

describe('mixed timestamp formats', () => {
  it('reads Aurora `YYYY-MM-DD HH:MM:SS.ffffff` as UTC and ISO with its zone', () => {
    expect(parseBetaTimestamp('2026-06-10 12:00:00.250000')?.at).toEqual(new Date('2026-06-10T12:00:00.250Z'));
    expect(parseBetaTimestamp('2026-06-10T14:00:00+02:00')?.at).toEqual(new Date('2026-06-10T12:00:00Z'));
    expect(parseBetaTimestamp('2026-06-10 12:00:00.000001')?.epochMicros).toBe(Date.UTC(2026, 5, 10, 12) * 1000 + 1);
    expect(parseBetaTimestamp('yesterday')).toBeNull();
  });

  it('orders an Aurora row against an ISO row by instant, not by text', () => {
    // As text, "2026-06-10 12:00…" sorts before "2026-06-10T11:59…"; as instants it is later.
    const aurora = beta({
      origin: 'aurora',
      createdByUserId: null,
      link: 'https://aurora/v',
      createdAt: '2026-06-10 12:00:00.000000',
    });
    const rows = planFirstBetaRows(betaFacts([aurora, ownBeta({ createdAt: '2026-06-10T11:59:59.999Z' })]));
    expect(rows.map((row) => row.userId)).toEqual(['poster']);
  });

  it('breaks an exact tie by link', () => {
    const rivalSend = tick({ userId: 'rival', tickUuid: 'rival-send' });
    const rivalBeta = beta({
      createdByUserId: 'rival',
      tickUuid: 'rival-send',
      tickAudience: 'public',
      link: 'https://www.instagram.com/p/000/',
    });
    const rows = planFirstBetaRows(betaFacts([ownBeta(), rivalBeta], { ticks: [posterSend, rivalSend] }));
    expect(rows.map((row) => row.userId)).toEqual(['rival']);
  });
});

describe('bulk-beta cap', () => {
  it('pays at most 2 firsts per poster per server UTC day', () => {
    const climbUuids = ['climb-a', 'climb-b', 'climb-c', 'climb-d'];
    const ticks = climbUuids.map((climbUuid) => tick({ userId: 'poster', climbUuid, tickUuid: `send-${climbUuid}` }));
    const betas = climbUuids.map((climbUuid, index) =>
      beta({
        climbUuid,
        tickUuid: `send-${climbUuid}`,
        tickAudience: 'public',
        link: `https://www.instagram.com/p/${climbUuid}/`,
        createdAt: index < 3 ? `2026-06-10T1${index}:00:00Z` : '2026-06-11T10:00:00Z',
      }),
    );
    const rows = planFirstBetaRows(
      betaFacts(betas, { ticks, climbs: climbUuids.map((climbUuid) => climb({ climbUuid })) }),
    );
    expect(rows.map((row) => row.climbUuid)).toEqual(['climb-a', 'climb-b', 'climb-d']);
  });
});
