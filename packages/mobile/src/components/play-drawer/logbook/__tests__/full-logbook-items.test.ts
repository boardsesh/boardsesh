import { describe, it, expect } from 'vitest';
import type { LogbookEntry } from '@boardsesh/board-react';
import { deriveClimbLedger, deriveClimbTimeline } from '@boardsesh/profile-stats';
import { buildFullLogbookItems, withVideoDays } from '../full-logbook-items';
import { logStatus, noteText } from '../logbook-note';

function makeEntry(uuid: string, angle: number, climbedAt: string, comment = ''): LogbookEntry {
  return {
    uuid,
    climb_uuid: 'climb-1',
    angle,
    is_mirror: false,
    tries: 1,
    quality: null,
    difficulty: null,
    comment,
    climbed_at: climbedAt,
    is_ascent: false,
    status: 'attempt',
    upvotes: 0,
    downvotes: 0,
    commentCount: 0,
  };
}

function itemsFor(entries: LogbookEntry[], openedDays: ReadonlySet<string> = new Set(), complete = true) {
  const ledger = deriveClimbLedger(entries, { currentAngle: 40, statusOf: logStatus });
  const timeline = deriveClimbTimeline(ledger, { statusOf: logStatus, hasNote: (entry) => noteText(entry) !== null });
  return buildFullLogbookItems(timeline, openedDays, ledger.angles, complete);
}
const keys = (...args: Parameters<typeof itemsFor>) => itemsFor(...args).map((item) => item.key);

const SEVEN_DAYS = Array.from({ length: 7 }, (_, index) =>
  makeEntry(`day-${index + 1}`, 40, `2026-06-0${index + 1}T12:00:00`, index === 3 ? 'Heel hook.' : ''),
);

describe('buildFullLogbookItems', () => {
  it('returns nothing for an empty ledger', () => {
    expect(itemsFor([])).toEqual([]);
  });

  it('lists the days newest first, with the quiet ones folded', () => {
    expect(keys(SEVEN_DAYS)).toEqual(['day:2026-06-07', 'run:2026-06-06', 'day:2026-06-04', 'run:2026-06-03']);
  });

  it('keeps the key of a run whose newest day is still folded', () => {
    expect(keys(SEVEN_DAYS, new Set(['2026-06-01']))).toEqual([
      'day:2026-06-07',
      'run:2026-06-06',
      'day:2026-06-04',
      'run:2026-06-03',
      'day:2026-06-01',
    ]);
  });

  it('never folds a day with a video on one of its logs', () => {
    const ledger = deriveClimbLedger(SEVEN_DAYS, { currentAngle: 40, statusOf: logStatus });
    const { days } = deriveClimbTimeline(ledger, { statusOf: logStatus, hasNote: () => false });
    const opened = new Set(['2026-06-06']);
    const open = withVideoDays(days, opened, ({ uuid }) => uuid === 'day-2');
    expect([...open].sort()).toEqual(['2026-06-02', '2026-06-06']);
    expect(keys(SEVEN_DAYS, open)).toContain('day:2026-06-02');
    // Nothing to add: the same days, so nothing is drawn again.
    expect(withVideoDays(days, opened, () => false)).toBe(opened);
  });

  it('closes with a line per angle when there is more than one', () => {
    const atForty = makeEntry('a', 40, '2026-06-01T12:00:00');
    const steeper = makeEntry('b', 45, '2026-06-01T12:30:00');
    expect(keys([atForty])).toEqual(['day:2026-06-01']);
    expect(keys([atForty, steeper, makeEntry('c', 45, '2026-06-01T12:40:00')])).toEqual([
      'day:2026-06-01',
      'angles',
      'angle:40',
      'angle:45',
    ]);
    expect(keys([atForty, steeper, makeEntry('c', 45, '2026-06-02T12:00:00')])).toContain('angles');
  });

  it('leaves the angles out when each has one log, which its own row already tells', () => {
    expect(keys([makeEntry('a', 40, '2026-06-01T12:00:00'), makeEntry('b', 25, '2026-06-02T12:00:00')])).toEqual([
      'day:2026-06-02',
      'day:2026-06-01',
    ]);
  });

  it('folds nothing and sums up no angle until the whole history is here', () => {
    const entries = [...SEVEN_DAYS, makeEntry('steeper', 45, '2026-06-01T13:00:00')];
    expect(itemsFor(entries, new Set(), false).map((item) => item.kind)).toEqual(
      Array.from({ length: 7 }, () => 'day'),
    );
  });
});
