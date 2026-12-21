import { describe, expect, it } from 'vite-plus/test';
import {
  cursorMonthWindow,
  decodeHistoryCursor,
  encodeHistoryCursor,
  monthWindowOf,
  type HistoryCursor,
} from '../history-cursor';

const DECEMBER_2026: HistoryCursor = {
  monthKey: -(2026 * 12 + 12),
  monthGroup: 0,
  dayKey: -20_808,
  kindOrder: 2,
  climbKey: 'kilter:abc',
  revokedKey: 1,
  reasonKey: 'sendRemoved',
};

describe('history cursor', () => {
  it('round-trips through its opaque form', () => {
    expect(decodeHistoryCursor(encodeHistoryCursor(DECEMBER_2026))).toEqual(DECEMBER_2026);
  });

  it.each([
    ['not base64 JSON', 'not-a-cursor'],
    ['the wrong shape', Buffer.from('{"monthKey":1}').toString('base64url')],
    ['a value out of range', Buffer.from(JSON.stringify([1, 0, 0, 0, '*', 0, ''])).toString('base64url')],
    ['an oversized key', Buffer.from(JSON.stringify([-1, 0, 0, 0, 'x'.repeat(301), 0, ''])).toString('base64url')],
  ])('refuses %s', (_label, encoded) => {
    expect(decodeHistoryCursor(encoded)).toBeNull();
  });

  it('starts the next page in the cursor month, and no later', () => {
    const toIso = ({ start, end }: { start: Date; end: Date }) => [start.toISOString(), end.toISOString()];
    expect(toIso(cursorMonthWindow(DECEMBER_2026))).toEqual(['2026-12-01T00:00:00.000Z', '2027-01-01T00:00:00.000Z']);
    expect(toIso(cursorMonthWindow({ ...DECEMBER_2026, monthKey: -(2026 * 12 + 1) }))).toEqual([
      '2026-01-01T00:00:00.000Z',
      '2026-02-01T00:00:00.000Z',
    ]);
    expect(toIso(monthWindowOf(new Date('2026-11-30T23:59:59.999Z')))).toEqual([
      '2026-11-01T00:00:00.000Z',
      '2026-12-01T00:00:00.000Z',
    ]);
  });
});
