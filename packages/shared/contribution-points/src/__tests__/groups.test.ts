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
import { NOON } from './fixtures';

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
  posterBetaDays: [],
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

  it('rated tick → rater window of its server day', () => {
    expect(expandChange(tickChange({ rated: true }))).toContain(raterDayGroupKey('climber', '2026-06-10'));
    expect(expandChange(tickChange())).not.toContain(raterDayGroupKey('climber', '2026-06-10'));
  });

  it('tick → poster day of the owner’s beta on the climb', () => {
    expect(expandChange(tickChange({ posterBetaDays: ['2026-06-08'] }))).toContain(
      posterDayGroupKey('climber', '2026-06-08'),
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
    const keys = expandChange(tickChange({ rated: true, posterBetaDays: ['2026-06-10', '2026-06-10'] }));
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
