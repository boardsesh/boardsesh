import { describe, it, expect } from 'vitest';
import type { LogbookEntry } from '@boardsesh/board-react';
import { deriveClimbLedger, deriveClimbTimeline } from '@boardsesh/profile-stats';
import { buildFullLogbookItems } from '../full-logbook-items';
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

  it('closes with a line per angle, only when there is more than one', () => {
    expect(keys([makeEntry('a', 40, '2026-06-01T12:00:00')])).toEqual(['day:2026-06-01']);
    expect(keys([makeEntry('a', 40, '2026-06-01T12:00:00'), makeEntry('b', 45, '2026-06-01T12:30:00')])).toEqual([
      'day:2026-06-01',
      'angles',
      'angle:40',
      'angle:45',
    ]);
  });

  it('folds nothing and sums up no angle until the whole history is here', () => {
    const entries = [...SEVEN_DAYS, makeEntry('steeper', 45, '2026-06-01T13:00:00')];
    expect(itemsFor(entries, new Set(), false).map((item) => item.kind)).toEqual(
      Array.from({ length: 7 }, () => 'day'),
    );
  });
});
