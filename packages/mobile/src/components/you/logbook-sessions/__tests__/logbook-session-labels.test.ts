import type { LogbookSessionSummary } from '@boardsesh/graphql/operations';
import { boardTypeLabel } from '@boardsesh/board-constants/board-type-labels';
import { describe, expect, it } from 'vitest';
import {
  importedBrand,
  liveMinutes,
  sessionCrewLabel,
  sessionDuration,
  sessionFilterCaption,
  sessionLeadingLabel,
  sessionWhatLine,
  sessionWhereLine,
  type LogbookParent,
} from '../logbook-session-labels';

// Echoes the key and its options, so a test reads exactly what the view would ask for.
const t = (key: string, options?: Record<string, unknown>) =>
  options ? `${key.split('.').pop()}(${Object.values(options).join(',')})` : (key.split('.').pop() ?? key);

function parent(
  overrides: Partial<LogbookParent> = {},
  summary: Partial<LogbookSessionSummary> | null = {},
): LogbookParent {
  return {
    parentKey: 'session:s1',
    kind: 'session',
    sessionId: 's1',
    summary:
      summary === null
        ? null
        : ({
            sessionId: 's1',
            isLive: false,
            name: null,
            durationMinutes: 95,
            wallLabels: ["Alex's board"],
            participantCount: 1,
            upvotes: 0,
            commentCount: 0,
            ...summary,
          } as LogbookSessionSummary),
    openable: true,
    dayKey: '2026-12-14',
    startMs: 0,
    endMs: 95 * 60_000,
    complete: true,
    compact: false,
    stats: {
      climbCount: 12,
      tickCount: 20,
      sendCount: 8,
      flashCount: 3,
      topDifficulty: 20,
      topDifficultyName: 'V6',
    },
    statsScope: 'session',
    filterCount: null,
    wallLabel: null,
    ...overrides,
  } as LogbookParent;
}

describe('Logbook session labels', () => {
  it('leads with "Now" on the session running here, else the name, else the date', () => {
    expect(sessionLeadingLabel(parent(), true, 'Sat 14 Dec', t)).toBe('now');
    expect(sessionLeadingLabel(parent({}, { name: ' Comp prep ' }), false, 'Sat 14 Dec', t)).toBe('Comp prep');
    expect(sessionLeadingLabel(parent({}, { name: '  ' }), false, 'Sat 14 Dec', t)).toBe('Sat 14 Dec');
  });

  it('says where and how long, with several walls named or counted', () => {
    expect(sessionWhereLine(parent(), t)).toBe("Alex's board · durationHoursMinutes(1,35)");
    expect(sessionWhereLine(parent({}, { wallLabels: ['A', 'B'], durationMinutes: 42 }), t)).toBe(
      'A + B · durationMinutes(42)',
    );
    expect(sessionWhereLine(parent({}, { wallLabels: ['A', 'B', 'C'], durationMinutes: 120 }), t)).toBe(
      'boards(3) · durationHours(2)',
    );
  });

  it('gives a day group no duration', () => {
    expect(sessionWhereLine(parent({ kind: 'day', sessionId: null, wallLabel: 'Home' }, null), t)).toBe('Home');
  });

  it('counts climbs, and sends and flashes only when there are some', () => {
    expect(sessionWhatLine(parent(), t)).toBe('climbs(12) · sends(8) · flashes(3)');
    const noSends = parent({
      stats: { climbCount: 4, tickCount: 4, sendCount: 0, flashCount: 0, topDifficulty: null, topDifficultyName: null },
    });
    expect(sessionWhatLine(noSends, t)).toBe('climbs(4)');
    expect(sessionWhatLine(parent({ stats: null }), t)).toBeNull();
  });

  it('names the crew only when someone else logged in the session', () => {
    expect(sessionCrewLabel(parent(), t)).toBeNull();
    expect(sessionCrewLabel(parent({}, { participantCount: 3 }), t)).toBe('crew(2)');
  });

  it('reads "N of M" once a filtered session has loaded', () => {
    expect(sessionFilterCaption(parent(), t)).toBeNull();
    expect(sessionFilterCaption(parent({ filterCount: { matched: null, total: 12 } }), t)).toBeNull();
    expect(sessionFilterCaption(parent({ filterCount: { matched: 3, total: 12 } }), t)).toBe('matchedOf(3,12)');
  });

  it('formats durations under a minute as nothing', () => {
    expect(sessionDuration(0, t)).toBeNull();
    expect(sessionDuration(null, t)).toBeNull();
    expect(sessionDuration(59, t)).toBe('durationMinutes(59)');
  });

  it('says "Imported from" only on your own logbook, for ticks a provider sent', () => {
    expect(importedBrand('kilter', true)).toBe(boardTypeLabel('kilter'));
    expect(importedBrand('kilter', false)).toBeNull();
    expect(importedBrand(null, true)).toBeNull();
  });

  it('counts a live session from its first tick to now, never below zero', () => {
    const start = Date.UTC(2026, 11, 15, 9, 0, 0);
    expect(liveMinutes(start, start + 42 * 60_000 + 59_000)).toBe(42);
    expect(liveMinutes(start, start - 5_000)).toBe(0);
  });
});
