import { describe, expect, it } from 'vitest';
import {
  climbAngleGroupKey,
  climbGroupKey,
  CONTRIBUTION_GROUP_DAG,
  expandChange,
  parseGroupKey,
  posterDayGroupKey,
  raterDayGroupKey,
  referralGroupKey,
  senderGroupKey,
  type ContributionFactChange,
} from '../groups';
import { planFirstBetaRows, type FirstBetaPlanScope } from '../planners/beta';
import type { TickFact } from '../types';
import { accounts, beta, climb, NOON, tick } from './fixtures';

const tickChange = (
  overrides: Partial<Extract<ContributionFactChange, { type: 'tick' }>> = {},
): ContributionFactChange => ({
  type: 'tick',
  userId: 'climber',
  boardType: 'kilter',
  climbUuid: 'climb-a',
  angle: 40,
  createdAt: NOON,
  rated: false,
  betaPosterDays: [],
  ...overrides,
});

const climbStateChange: ContributionFactChange = {
  type: 'climb_state',
  boardType: 'kilter',
  climbUuid: 'climb-a',
  senderIds: ['sender-1', 'sender-2'],
  ratedAngles: [40, 45],
  betaPosterDays: [{ userId: 'poster', day: '2026-06-09' }],
};

const betaChange: ContributionFactChange = {
  type: 'beta',
  boardType: 'kilter',
  climbUuid: 'climb-a',
  betaPosterDays: [
    { userId: 'poster', day: '2026-06-09' },
    { userId: 'rival', day: '2026-06-10' },
  ],
};

describe('group DAG edges', () => {
  it('tick → climb (early rank, first beta own send)', () => {
    expect(expandChange(tickChange())).toContain(climbGroupKey('kilter', 'climb-a'));
  });

  it('tick → sender (catch-up, diversity, pair caps)', () => {
    expect(expandChange(tickChange())).toContain(senderGroupKey('climber'));
  });

  it('rated tick → climb-angle (scarcity); an unrated tick does not', () => {
    expect(expandChange(tickChange({ rated: true }))).toContain(climbAngleGroupKey('kilter', 'climb-a', 40));
    expect(expandChange(tickChange())).not.toContain(climbAngleGroupKey('kilter', 'climb-a', 40));
  });

  it('rated tick moved to another angle → both climb-angles', () => {
    expect(expandChange(tickChange({ rated: true, angle: 45, previousAngle: 40 }))).toEqual(
      expect.arrayContaining([
        climbAngleGroupKey('kilter', 'climb-a', 40),
        climbAngleGroupKey('kilter', 'climb-a', 45),
      ]),
    );
  });

  it('rated tick → rater window of its server day', () => {
    expect(expandChange(tickChange({ rated: true }))).toContain(raterDayGroupKey('climber', '2026-06-10'));
    expect(expandChange(tickChange())).not.toContain(raterDayGroupKey('climber', '2026-06-10'));
  });

  it('tick → every beta poster’s day on the climb (own send and audience pick the first)', () => {
    const betaPosterDays = [
      { userId: 'climber', day: '2026-06-08' },
      { userId: 'rival', day: '2026-06-09' },
    ];
    expect(expandChange(tickChange({ betaPosterDays }))).toEqual(
      expect.arrayContaining([posterDayGroupKey('climber', '2026-06-08'), posterDayGroupKey('rival', '2026-06-09')]),
    );
  });

  it('climb state → climb', () => {
    expect(expandChange(climbStateChange)).toContain(climbGroupKey('kilter', 'climb-a'));
  });

  it('climb state → every sender on the climb (pair caps)', () => {
    expect(expandChange(climbStateChange)).toEqual(
      expect.arrayContaining([senderGroupKey('sender-1'), senderGroupKey('sender-2')]),
    );
  });

  it('climb state → every rated angle on the climb', () => {
    expect(expandChange(climbStateChange)).toEqual(
      expect.arrayContaining([
        climbAngleGroupKey('kilter', 'climb-a', 40),
        climbAngleGroupKey('kilter', 'climb-a', 45),
      ]),
    );
  });

  it('climb state → each beta poster’s day (first-beta daily cap)', () => {
    expect(expandChange(climbStateChange)).toContain(posterDayGroupKey('poster', '2026-06-09'));
  });

  it('beta → climb', () => {
    expect(expandChange(betaChange)).toContain(climbGroupKey('kilter', 'climb-a'));
  });

  it('beta → every poster’s day on the climb', () => {
    expect(expandChange(betaChange)).toEqual(
      expect.arrayContaining([posterDayGroupKey('poster', '2026-06-09'), posterDayGroupKey('rival', '2026-06-10')]),
    );
  });

  it('setter deleted → every sender of their climbs (diversity)', () => {
    expect(expandChange({ type: 'setter_deleted', senderIds: ['sender-1', 'sender-2'] })).toEqual([
      senderGroupKey('sender-1'),
      senderGroupKey('sender-2'),
    ]);
  });

  it('referrals row → referral', () => {
    expect(expandChange({ type: 'referral', referredUserId: 'invitee' })).toEqual([referralGroupKey('invitee')]);
  });

  it('invitee rows → referral', () => {
    expect(expandChange({ type: 'invitee_rows', userId: 'invitee' })).toEqual([referralGroupKey('invitee')]);
  });

  it('the DAG has exactly the edges tested above', () => {
    const edges = Object.entries(CONTRIBUTION_GROUP_DAG).flatMap(([change, changeEdges]) =>
      changeEdges.map((edge) => `${change}→${edge.group}`),
    );
    expect(edges).toEqual([
      'tick→climb',
      'tick→sender',
      'tick→climb_angle',
      'tick→rater_day',
      'tick→poster_day',
      'climb_state→climb',
      'climb_state→sender',
      'climb_state→climb_angle',
      'climb_state→poster_day',
      'beta→climb',
      'beta→poster_day',
      'setter_deleted→sender',
      'referral→referral',
      'invitee_rows→referral',
    ]);
  });
});

describe('group keys', () => {
  it('expandChange returns sorted, unique keys', () => {
    const posterDay = { userId: 'climber', day: '2026-06-10' };
    const keys = expandChange(tickChange({ rated: true, betaPosterDays: [posterDay, posterDay] }));
    expect(keys).toEqual([...new Set(keys)].sort());
  });

  it('parses every key it writes', () => {
    expect(parseGroupKey(climbGroupKey('kilter', 'climb-a'))).toEqual({
      type: 'climb',
      boardType: 'kilter',
      climbUuid: 'climb-a',
    });
    expect(parseGroupKey(senderGroupKey('user-1'))).toEqual({ type: 'sender', userId: 'user-1' });
    expect(parseGroupKey(climbAngleGroupKey('tension', 'climb-b', 35))).toEqual({
      type: 'climb_angle',
      boardType: 'tension',
      climbUuid: 'climb-b',
      angle: 35,
    });
    expect(parseGroupKey(raterDayGroupKey('user-1', '2026-06-10'))).toEqual({
      type: 'rater_day',
      userId: 'user-1',
      day: '2026-06-10',
    });
    expect(parseGroupKey(posterDayGroupKey('user-1', '2026-06-10'))).toEqual({
      type: 'poster_day',
      userId: 'user-1',
      day: '2026-06-10',
    });
    expect(parseGroupKey(referralGroupKey('user-1'))).toEqual({ type: 'referral', userId: 'user-1' });
    expect(parseGroupKey('mystery:1')).toBeNull();
    expect(parseGroupKey('climb-angle:kilter:climb-a:steep')).toBeNull();
  });
});

describe('tick audience hands first beta to another poster', () => {
  const day = '2026-06-10';
  const climbs = ['climb-c', 'climb-d1', 'climb-d2'].map((climbUuid) => climb({ climbUuid }));
  const posterSendC = tick({ userId: 'poster', climbUuid: 'climb-c', tickUuid: 'poster-c' });
  const rivalSends = ['climb-c', 'climb-d1', 'climb-d2'].map((climbUuid) =>
    tick({ userId: 'rival', climbUuid, tickUuid: `rival-${climbUuid}` }),
  );
  const ownBeta = (posterId: string, climbUuid: string, hour: number, tickAudience: TickFact['audience']) =>
    beta({
      climbUuid,
      createdByUserId: posterId,
      tickUuid: posterId === 'poster' ? 'poster-c' : `rival-${climbUuid}`,
      tickAudience,
      link: `https://www.instagram.com/p/${posterId}-${climbUuid}/`,
      videoIdentity: `instagram:${posterId}-${climbUuid}`,
      createdAt: `${day}T${String(hour).padStart(2, '0')}:00:00Z`,
    });
  const factsWith = (posterAudience: TickFact['audience']) => ({
    climbs,
    accounts: accounts('setter', 'poster', 'rival'),
    ticks: [{ ...posterSendC, audience: posterAudience }, ...rivalSends],
    betas: [
      ownBeta('poster', 'climb-c', 10, posterAudience),
      ownBeta('rival', 'climb-c', 11, 'public'),
      ownBeta('rival', 'climb-d1', 12, 'public'),
      ownBeta('rival', 'climb-d2', 13, 'public'),
    ],
  });
  const firsts = (rows: ReturnType<typeof planFirstBetaRows>) => rows.map((row) => `${row.userId}@${row.sourceId}`);

  it('dirties the new first poster’s day, so a scoped replan matches a rebuild', () => {
    expect(firsts(planFirstBetaRows(factsWith('public')))).toEqual([
      'poster@kilter:climb-c',
      'rival@kilter:climb-d1',
      'rival@kilter:climb-d2',
    ]);
    const groupKeys = expandChange(
      tickChange({
        userId: 'poster',
        climbUuid: 'climb-c',
        betaPosterDays: [
          { userId: 'poster', day },
          { userId: 'rival', day },
        ],
      }),
    );
    expect(groupKeys).toContain(posterDayGroupKey('rival', day));
    const climbKeys = new Set<string>();
    const posterIds = new Set<string>();
    for (const parsed of groupKeys.map(parseGroupKey)) {
      if (parsed?.type === 'climb') {
        climbKeys.add(`${parsed.boardType}:${parsed.climbUuid}`);
      } else if (parsed?.type === 'poster_day') {
        posterIds.add(parsed.userId);
      }
    }
    const scope: FirstBetaPlanScope = { climbKeys, posterIds };
    const rebuilt = planFirstBetaRows(factsWith('only_me'));
    expect(firsts(rebuilt)).toEqual(['rival@kilter:climb-c', 'rival@kilter:climb-d1']);
    expect(planFirstBetaRows(factsWith('only_me'), scope)).toEqual(rebuilt);
  });
});
