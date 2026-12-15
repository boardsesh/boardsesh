import { describe, expect, it } from 'vitest';
import { bucketRepeatUnits, pickBestGroupEntry, sumGroupTries, type GroupableEntry } from '../group-units';

const entry = (overrides: Partial<GroupableEntry> & { uuid: string }): GroupableEntry => ({
  status: 'attempt',
  climbedAt: '2026-06-20T10:00:00',
  attemptCount: 1,
  ...overrides,
});

describe('pickBestGroupEntry', () => {
  it('ranks flash over send over attempt regardless of order', () => {
    const items = [
      entry({ uuid: 'a', status: 'attempt', climbedAt: '2026-06-20T12:00:00' }),
      entry({ uuid: 's', status: 'send', climbedAt: '2026-06-20T11:00:00' }),
      entry({ uuid: 'f', status: 'flash', climbedAt: '2026-06-20T10:00:00' }),
    ];
    expect(pickBestGroupEntry(items).uuid).toBe('f');
    expect(pickBestGroupEntry([...items].reverse()).uuid).toBe('f');
  });

  it('breaks status ties by the latest entry', () => {
    const items = [
      entry({ uuid: 'early', status: 'send', climbedAt: '2026-06-20T09:00:00' }),
      entry({ uuid: 'late', status: 'send', climbedAt: '2026-06-20T18:30:00' }),
    ];
    expect(pickBestGroupEntry(items).uuid).toBe('late');
  });

  it('throws on an empty group (a group always has entries by construction)', () => {
    expect(() => pickBestGroupEntry([])).toThrow();
  });
});

describe('sumGroupTries', () => {
  it('sums tries across the day, flooring imported zeros at 1', () => {
    const items = [
      entry({ uuid: 'a', attemptCount: 3 }),
      entry({ uuid: 'b', attemptCount: 0 }), // imported zero → counts as 1
      entry({ uuid: 'c', attemptCount: 4 }),
    ];
    expect(sumGroupTries(items)).toBe(8);
  });
});

describe('pickBestGroupEntry tie-breaks', () => {
  it('prefers the LATEST entry when status and grade-richness tie', () => {
    const morningSend = { uuid: 'am', status: 'send' as const, climbedAt: '2026-06-15 09:00:00', attemptCount: 2 };
    const eveningSend = { uuid: 'pm', status: 'send' as const, climbedAt: '2026-06-15 18:00:00', attemptCount: 1 };
    // Robust to input order: newest-first and oldest-first both pick the evening send.
    expect(pickBestGroupEntry([eveningSend, morningSend]).uuid).toBe('pm');
    expect(pickBestGroupEntry([morningSend, eveningSend]).uuid).toBe('pm');
  });
});

describe('bucketRepeatUnits', () => {
  const repeat = (
    uuid: string,
    climbedAt: string,
    overrides: Partial<{ angle: number; isMirror: boolean; parent: string }> = {},
  ) => ({
    uuid,
    climbedAt,
    status: 'send' as const,
    attemptCount: 2,
    climbUuid: 'climb-1',
    angle: overrides.angle ?? 40,
    isMirror: overrides.isMirror ?? false,
    parent: overrides.parent ?? 'p1',
  });

  it('buckets by parent, climb, angle and mirror, newest first, with summed tries', () => {
    const units = bucketRepeatUnits(
      [
        repeat('a', '2026-06-20 12:00:00'),
        repeat('b', '2026-06-20 11:00:00', { angle: 45 }),
        repeat('c', '2026-06-20 10:00:00'),
        repeat('d', '2026-06-20 09:00:00', { isMirror: true }),
        repeat('e', '2026-06-20 08:00:00', { parent: 'p2' }),
      ],
      (item) => item.parent,
    );
    expect(units.map((unit) => unit.groupItems.map((item) => item.uuid))).toEqual([['a', 'c'], ['b'], ['d'], ['e']]);
    expect(units[0].groupTries).toBe(4);
    expect(units[0].climbedAt).toBe('2026-06-20 12:00:00');
  });

  it('joins interleaved entries of one bucket and dedupes repeated uuids', () => {
    const units = bucketRepeatUnits(
      [
        repeat('a', '2026-06-20 12:00:00'),
        repeat('x', '2026-06-20 11:00:00', { parent: 'p2' }),
        repeat('a', '2026-06-20 12:00:00'),
        repeat('b', '2026-06-20 10:00:00'),
      ],
      (item) => item.parent,
    );
    expect(units.map((unit) => unit.groupItems.map((item) => item.uuid))).toEqual([['a', 'b'], ['x']]);
  });
});
