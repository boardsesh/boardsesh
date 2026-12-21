import { describe, expect, it } from 'vitest';
import { catchUpBatchTickUuids, senderDiversityVestsAt } from '../guards';
import { planSettingRows } from '../planners/setting';
import { climb, daysAfter, minutesAfter, NOON, rowsOf, settingFacts, tick, accounts, diversityFacts } from './fixtures';

describe('setting_send', () => {
  it('pays the setter for another climber’s first eligible send, placed at that tick', () => {
    const send = tick({ userId: 'sender' });
    const rows = rowsOf(
      planSettingRows(settingFacts({ senderIds: ['sender'], climbs: [climb()], ticks: [send] })),
      'setter',
    );
    expect(rows.map((row) => row.kind)).toEqual(['setting_early', 'setting_send']);
    expect(rows[1]).toMatchObject({
      actorId: 'sender',
      sourceId: 'kilter:climb-a:sender',
      category: 'setting',
      sourceType: 'climb_sender',
      points: 2,
      configVersion: 1,
      earnedAt: NOON,
      boardType: 'kilter',
      layoutId: 1,
      boardId: 10,
      gymId: 20,
      climbUuid: 'climb-a',
      tickUuid: send.tickUuid,
    });
  });

  it('self-send: the setter sending their own climb earns nothing', () => {
    const facts = settingFacts({ senderIds: ['setter'], climbs: [climb()], ticks: [tick({ userId: 'setter' })] });
    expect(rowsOf(planSettingRows(facts), 'setter')).toEqual([]);
  });

  it('earns nothing on Aurora- or Kilter-set climbs (no Boardsesh author)', () => {
    const facts = settingFacts({ senderIds: ['sender'], climbs: [climb({ setterId: null })], ticks: [tick()] });
    expect(planSettingRows(facts).filter((row) => row.climbUuid === 'climb-a')).toEqual([]);
  });

  it('imported and attempt ticks never earn', () => {
    const ticks = [tick({ origin: 'aurora_pull' }), tick({ status: 'attempt' })];
    expect(
      rowsOf(planSettingRows(settingFacts({ senderIds: ['sender'], climbs: [climb()], ticks })), 'setter'),
    ).toEqual([]);
  });
});

describe('catch-up batches', () => {
  const burst = (spreadClimbedAt: (index: number) => Date, precision: 'instant' | 'day' = 'instant') =>
    Array.from({ length: 8 }, (_, index) =>
      tick({
        climbUuid: `burst-${index}`,
        createdAt: new Date(NOON.getTime() + index * 10_000),
        climbedAt: spreadClimbedAt(index),
        precision,
      }),
    );

  it('marks 8 sends within 120 s whose climbed_at values span under 120 s', () => {
    const ticks = burst((index) => new Date(NOON.getTime() + index * 1000));
    expect(catchUpBatchTickUuids(ticks).size).toBe(8);
  });

  it('a drained offline queue with real instants over a session still earns', () => {
    const ticks = burst((index) => minutesAfter(daysAfter(NOON, -1), index * 15));
    expect(catchUpBatchTickUuids(ticks).size).toBe(0);
  });

  it('a next-day backlog with day precision earns nothing', () => {
    const ticks = burst((index) => minutesAfter(daysAfter(NOON, -1), index * 15), 'day');
    expect(catchUpBatchTickUuids(ticks).size).toBe(8);
  });

  it('one send with an outlying climbed_at does not hide the batch around it', () => {
    const ticks = burst(() => NOON);
    const outlier = tick({
      climbUuid: 'outlier',
      createdAt: new Date(NOON.getTime() + 50_000),
      climbedAt: daysAfter(NOON, -1),
    });
    const batch = catchUpBatchTickUuids([...ticks, outlier]);
    expect(batch.size).toBe(8);
    expect(batch.has(outlier.tickUuid)).toBe(false);
  });

  it('7 sends are not a batch, and the 8th completes it', () => {
    const ticks = burst((index) => new Date(NOON.getTime() + index * 1000));
    expect(catchUpBatchTickUuids(ticks.slice(0, 7)).size).toBe(0);
    const climbs = ticks.map((burstTick) => climb({ climbUuid: burstTick.climbUuid }));
    const before = planSettingRows(settingFacts({ senderIds: ['sender'], climbs, ticks: ticks.slice(0, 7) }));
    const after = planSettingRows(settingFacts({ senderIds: ['sender'], climbs, ticks }));
    expect(rowsOf(before, 'setter', 'setting_send')).toHaveLength(5);
    expect(rowsOf(after, 'setter', 'setting_send')).toHaveLength(0);
  });
});

describe('sender diversity', () => {
  it('a sender counts only once they have sent 3 setters’ climbs', () => {
    const diversity = diversityFacts('sender');
    // One other setter plus this climb's setter: two setters.
    const twoSetters = { ...diversity, ticks: diversity.ticks.slice(0, 1) };
    const climbsByKey = new Map(
      diversity.climbs.map((diverseClimb) => [`kilter:${diverseClimb.climbUuid}`, diverseClimb]),
    );
    expect(senderDiversityVestsAt(diversity.ticks.slice(0, 2), climbsByKey)).toBeNull();
    expect(senderDiversityVestsAt(diversity.ticks, climbsByKey)).toEqual(diversity.ticks[2].createdAt);
    const facts = {
      climbs: [climb(), ...diversity.climbs],
      ticks: [tick(), ...twoSetters.ticks],
      accounts: [...accounts('setter', 'sender'), ...diversity.accounts],
    };
    expect(rowsOf(planSettingRows(facts), 'setter')).toEqual([]);
  });

  it('the sender’s own climbs never count toward diversity', () => {
    const ownClimbs = ['own-1', 'own-2'].map((climbUuid) => climb({ climbUuid, setterId: 'sender' }));
    const diversity = diversityFacts('sender');
    const ownSends = ownClimbs.map((ownClimb) =>
      tick({ climbUuid: ownClimb.climbUuid, createdAt: daysAfter(NOON, -3) }),
    );
    const facts = {
      climbs: [climb(), ...ownClimbs, ...diversity.climbs],
      ticks: [tick(), diversity.ticks[0], ...ownSends],
      accounts: [...accounts('setter', 'sender'), ...diversity.accounts],
    };
    expect(rowsOf(planSettingRows(facts), 'setter')).toEqual([]);
  });

  it('a row that vests later takes the time of the sender’s 3rd-setter send', () => {
    const diversity = diversityFacts('sender');
    const thirdSetterSendAt = daysAfter(NOON, 3);
    // Setters reached: diverse-1 a week before, this climb's setter at NOON, diverse-3 three days later.
    const ticks = [tick(), diversity.ticks[0], { ...diversity.ticks[2], createdAt: thirdSetterSendAt }];
    const facts = {
      climbs: [climb(), ...diversity.climbs],
      ticks,
      accounts: [...accounts('setter', 'sender'), ...diversity.accounts],
    };
    const [sendRow] = rowsOf(planSettingRows(facts), 'setter', 'setting_send');
    expect(sendRow.earnedAt).toEqual(thirdSetterSendAt);
  });
});

describe('setter pair caps', () => {
  const pairClimbs = (count: number) =>
    Array.from({ length: count }, (_, index) => climb({ climbUuid: `pair-${String(index).padStart(2, '0')}` }));

  it('counts 5 climbs per (sender, setter) per server UTC month, then the next month earns', () => {
    const climbs = pairClimbs(7);
    const ticks = climbs.map((pairClimb, index) =>
      tick({
        climbUuid: pairClimb.climbUuid,
        createdAt: index < 6 ? minutesAfter(NOON, index * 60) : new Date('2026-07-02T12:00:00Z'),
      }),
    );
    const sends = rowsOf(
      planSettingRows(settingFacts({ senderIds: ['sender'], climbs, ticks })),
      'setter',
      'setting_send',
    );
    expect(sends.map((row) => row.climbUuid)).toEqual([
      'pair-00',
      'pair-01',
      'pair-02',
      'pair-03',
      'pair-04',
      'pair-06',
    ]);
  });

  it('buckets by server created_at even when climbed_at is forged into other months', () => {
    const climbs = pairClimbs(6);
    const ticks = climbs.map((pairClimb, index) =>
      tick({
        climbUuid: pairClimb.climbUuid,
        createdAt: minutesAfter(NOON, index * 60),
        climbedAt: new Date(`2026-0${index + 1}-15T12:00:00Z`),
      }),
    );
    const sends = rowsOf(
      planSettingRows(settingFacts({ senderIds: ['sender'], climbs, ticks })),
      'setter',
      'setting_send',
    );
    expect(sends).toHaveLength(5);
  });

  it('caps a pair at 20 counted climbs for life', () => {
    const climbs = pairClimbs(25);
    const ticks = climbs.map((pairClimb, index) =>
      tick({ climbUuid: pairClimb.climbUuid, createdAt: daysAfter(NOON, Math.floor(index / 5) * 31) }),
    );
    const sends = rowsOf(
      planSettingRows(settingFacts({ senderIds: ['sender'], climbs, ticks })),
      'setter',
      'setting_send',
    );
    expect(sends).toHaveLength(20);
  });
});

describe('setting_early', () => {
  const senders = Array.from({ length: 11 }, (_, index) => `sender-${String(index).padStart(2, '0')}`);
  const sends = senders.map((senderId, index) => tick({ userId: senderId, createdAt: minutesAfter(NOON, index) }));

  it('goes to the first 10 senders, and the 11th moves up when one of them deletes their send', () => {
    const early = (ticks: typeof sends) =>
      rowsOf(
        planSettingRows(settingFacts({ senderIds: senders, climbs: [climb()], ticks })),
        'setter',
        'setting_early',
      ).map((row) => row.actorId);
    expect(early(sends)).toEqual(senders.slice(0, 10));
    expect(early(sends.filter((send) => send.userId !== 'sender-03'))).toContain('sender-10');
  });
});

describe('setting_star', () => {
  it('pays 4 stars or more on the sender’s latest send, dated and placed at that send', () => {
    const first = tick({ quality: 2 });
    const latest = tick({ quality: 4, createdAt: daysAfter(NOON, 2), boardId: 11 });
    const [star] = rowsOf(
      planSettingRows(settingFacts({ senderIds: ['sender'], climbs: [climb()], ticks: [first, latest] })),
      'setter',
      'setting_star',
    );
    expect(star).toMatchObject({ points: 2, tickUuid: latest.tickUuid, earnedAt: latest.createdAt, boardId: 11 });
  });

  it('a later 3-star send replaces an earlier 5-star send', () => {
    const ticks = [tick({ quality: 5 }), tick({ quality: 3, createdAt: daysAfter(NOON, 1) })];
    expect(
      rowsOf(
        planSettingRows(settingFacts({ senderIds: ['sender'], climbs: [climb()], ticks })),
        'setter',
        'setting_star',
      ),
    ).toEqual([]);
  });
});

describe('admin vetoes', () => {
  it('a vetoed setting_send writes no setting rows for that sender', () => {
    const facts = {
      ...settingFacts({ senderIds: ['sender'], climbs: [climb()], ticks: [tick()] }),
      overrides: [{ userId: 'setter', kind: 'setting_send' as const, sourceId: 'kilter:climb-a:sender' }],
    };
    expect(rowsOf(planSettingRows(facts), 'setter')).toEqual([]);
  });

  it('a veto for another earner with the same source id changes nothing', () => {
    const base = settingFacts({ senderIds: ['sender'], climbs: [climb()], ticks: [tick()] });
    const facts = {
      ...base,
      overrides: [{ userId: 'someone-else', kind: 'setting_send' as const, sourceId: 'kilter:climb-a:sender' }],
    };
    expect(planSettingRows(facts)).toEqual(planSettingRows(base));
  });
});
