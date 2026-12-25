import type { LogbookEntry } from '@boardsesh/board-react';

/** One of the climber's own logs: a single try on 1 June, with no note, unless told otherwise. */
export function makeEntry(overrides: Partial<LogbookEntry> = {}): LogbookEntry {
  return {
    uuid: 'tick-1',
    climb_uuid: 'climb-1',
    angle: 40,
    is_mirror: false,
    tries: 1,
    quality: null,
    difficulty: null,
    comment: '',
    climbed_at: '2026-06-01T12:00:00',
    is_ascent: false,
    status: 'attempt',
    upvotes: 0,
    downvotes: 0,
    commentCount: 0,
    ...overrides,
  };
}

/** A log at noon on a day of June: `day-3` is 3 June. */
export function onDay(day: number, overrides: Partial<LogbookEntry> = {}): LogbookEntry {
  return makeEntry({
    uuid: `day-${day}`,
    climbed_at: `2026-06-${String(day).padStart(2, '0')}T12:00:00`,
    ...overrides,
  });
}

export const SENT = { status: 'send', is_ascent: true } as const satisfies Partial<LogbookEntry>;
