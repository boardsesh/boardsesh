import { describe, expect, it } from 'vitest';
import { LOGBOOK_DEFAULT_PINNED_CHIPS } from '../../../lib/logbook-pinnable-chips';
import { logbookPinsWithScope } from '../logbook-scope-pins';
import { parseLogbookRouteScope } from '../logbook-route-params';

const scope = (params: Parameters<typeof parseLogbookRouteScope>[0]) => parseLogbookRouteScope(params).preset;

describe('logbookPinsWithScope', () => {
  it('leaves the saved pins as they are without a scope', () => {
    expect(logbookPinsWithScope(LOGBOOK_DEFAULT_PINNED_CHIPS, null)).toBe(LOGBOOK_DEFAULT_PINNED_CHIPS);
  });

  it('adds Board for a board scope, so it is a capsule and not a token', () => {
    expect(logbookPinsWithScope(LOGBOOK_DEFAULT_PINNED_CHIPS, scope({ boardType: 'kilter' }))).toEqual([
      ...LOGBOOK_DEFAULT_PINNED_CHIPS,
      'board',
    ]);
  });

  it('adds When for a date scope the climber has unpinned', () => {
    expect(logbookPinsWithScope(['grade', 'sort'], scope({ period: 'month', month: '2026-12' }))).toEqual([
      'grade',
      'sort',
      'date',
    ]);
  });

  it('adds both for a month on one board', () => {
    expect(logbookPinsWithScope(['sort'], scope({ month: '2026-12', boardType: 'tension', layoutId: '10' }))).toEqual([
      'sort',
      'date',
      'board',
    ]);
  });

  it('returns the same array when the scope is already pinned', () => {
    const pins = ['date', 'board'] as const;
    expect(logbookPinsWithScope(pins, scope({ month: '2026-12', boardType: 'kilter' }))).toBe(pins);
  });

  it('adds nothing for All time, which narrows nothing', () => {
    expect(logbookPinsWithScope(['sort'], scope({ period: 'allTime' }))).toEqual(['sort']);
  });

  it('never changes the array it was given', () => {
    const pins = ['grade'] as const;
    logbookPinsWithScope(pins, scope({ boardType: 'kilter' }));
    expect(pins).toEqual(['grade']);
  });
});
