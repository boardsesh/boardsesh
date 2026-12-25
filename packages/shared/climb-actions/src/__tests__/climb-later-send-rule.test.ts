import { describe, expect, it } from 'vitest';
import { isClimbLaterSentBy, sendableSavedAt, timestampMicros } from '../climb-later-send-rule';

const DAY = Date.UTC(2026, 11, 1);

describe('timestampMicros', () => {
  it.each([
    ['the phone’s own text', '2026-12-01T10:00:00.120Z', 120_000],
    ['the server’s, without trailing zeros', '2026-12-01T10:00:00.12Z', 120_000],
    ['microseconds', '2026-12-01T10:00:00.120001Z', 120_001],
    ['whole seconds', '2026-12-01T10:00:00Z', 0],
    ['a space and no offset, as Postgres prints it', '2026-12-01 10:00:00.12', 120_000],
    ['an offset', '2026-12-01T12:30:00.12+02:30', 120_000],
    ['an offset of hours only', '2026-12-01 05:00:00.12-05', 120_000],
  ])('reads %s', (_form, text, micros) => {
    expect(timestampMicros(text)).toBe((DAY + 10 * 3_600_000) * 1000 + micros);
  });

  it.each([null, '', 'yesterday', '2026-12-01'])('has no answer for %j', (text) => {
    expect(timestampMicros(text)).toBeNull();
  });
});

describe('isClimbLaterSentBy', () => {
  const savedAt = '2026-12-01T15:00:00.120Z';
  const sentBy = (
    { status = 'send', climbedAt = '2026-12-01T17:00:00.000Z', createdAt = climbedAt }: Record<string, string> = {},
    boardType = 'kilter',
  ) => isClimbLaterSentBy({ boardType, savedAt }, { status, climbedAt, createdAt });

  it.each(['flash', 'send'])('takes a climb off for a %s after the save', (status) => {
    expect(sentBy({ status })).toBe(true);
  });

  it('keeps it for a try, however late', () => {
    expect(sentBy({ status: 'attempt' })).toBe(false);
  });

  it('keeps a climb saved after it was sent, to climb again', () => {
    expect(sentBy({ climbedAt: '2026-11-30T17:00:00.000Z', createdAt: '2026-12-01T17:00:00.000Z' })).toBe(false);
  });

  it('leaves a save alone while its time is from a clock years behind', () => {
    const tick = { status: 'send', climbedAt: '2026-12-01T17:00:00.000Z', createdAt: null };
    expect(isClimbLaterSentBy({ boardType: 'kilter', savedAt: '1970-01-02T00:00:00.000Z' }, tick)).toBe(false);
    expect(sendableSavedAt('2015-12-31T23:59:59.999Z')).toBeUndefined();
    expect(sendableSavedAt('2016-01-01T00:00:00.000Z')).toBe('2016-01-01T00:00:00.000Z');
  });

  it('compares moments, not text', () => {
    // As text ".12Z" sorts after ".120Z", though it is the same moment.
    expect(sentBy({ climbedAt: '2026-12-01T15:00:00.12Z' })).toBe(false);
    expect(sentBy({ climbedAt: '2026-12-01T15:00:00.120001Z' })).toBe(true);
    expect(sentBy({ climbedAt: '2026-12-01T16:30:00+02:00' })).toBe(false);
  });

  describe('for a MoonBoard import, which knows the day but not the hour', () => {
    const noon = '2026-12-01T12:00:00.000Z';

    it('takes the climb off when it arrives after a save made that day', () => {
      expect(sentBy({ climbedAt: noon, createdAt: '2026-12-01T20:00:00.000Z' }, 'moonboard')).toBe(true);
    });

    it.each([
      ['another board', 'kilter', noon, '2026-12-01T20:00:00.000Z'],
      ['a send that was already here', 'moonboard', noon, '2026-12-01T14:00:00.000Z'],
      ['a send from the day before', 'moonboard', '2026-11-30T12:00:00.000Z', '2026-12-01T20:00:00.000Z'],
      ['a time other than noon', 'moonboard', '2026-12-01T12:00:01.000Z', '2026-12-01T20:00:00.000Z'],
    ])('keeps it for %s', (_case, boardType, climbedAt, createdAt) => {
      expect(sentBy({ climbedAt, createdAt }, boardType)).toBe(false);
    });

    it('keeps it when nobody knows when the send arrived', () => {
      expect(
        isClimbLaterSentBy({ boardType: 'moonboard', savedAt }, { status: 'send', climbedAt: noon, createdAt: null }),
      ).toBe(false);
    });
  });
});
