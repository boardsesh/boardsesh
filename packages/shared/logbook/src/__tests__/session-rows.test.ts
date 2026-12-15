import { describe, expect, it } from 'vitest';
import { logbookDayKey } from '../day-rows';
import { bucketRepeatUnits } from '../group-units';
import { logbookParentKey, type LogbookSessionItem, type LogbookSessionSummaryInput } from '../session-groups';
import {
  buildLogbookSessionRows,
  logbookSessionEntries,
  logbookStickyHeaderIndices,
  type LogbookSessionListRow,
} from '../session-rows';

// Naive-UTC timestamps, the shape `climbed_at` arrives in. Every UTC offset is
// a multiple of 15 minutes, so local midnight always falls on :00, :15, :30 or
// :45 UTC: day-group ticks that must share a local day sit inside 14:05–14:10.
type Tick = LogbookSessionItem & { attemptCount: number };

function tick(overrides: Partial<Tick> & { uuid: string; climbedAt: string }): Tick {
  return {
    status: 'send',
    climbUuid: `climb-${overrides.uuid}`,
    angle: 40,
    isMirror: false,
    attemptCount: 1,
    difficulty: 10,
    difficultyName: 'V4',
    wall: 'Home wall',
    ...overrides,
  };
}

function summary(overrides: Partial<LogbookSessionSummaryInput> & { sessionId: string }): LogbookSessionSummaryInput {
  return {
    firstTickAt: '2026-06-15 13:00:00',
    lastTickAt: '2026-06-15 15:00:00',
    climbCount: 12,
    tickCount: 20,
    totalSends: 8,
    totalFlashes: 3,
    hardestDifficulty: 16,
    hardestGrade: 'V6',
    wallLabels: ['Home wall'],
    ...overrides,
  };
}

const NOT_NARROWED = { narrowed: false, sessions: [] };

function headers(rows: LogbookSessionListRow<Tick>[]) {
  return rows.flatMap((row) => (row.type === 'session-header' || row.type === 'day-header' ? [row.header] : []));
}

describe('buildLogbookSessionRows: grouping and order', () => {
  it('puts session ticks under a session header and loose ticks under a day header, newest first', () => {
    const rows = buildLogbookSessionRows(
      [
        tick({ uuid: 'a', climbedAt: '2026-06-15 14:30:00', sessionId: 's1' }),
        tick({ uuid: 'b', climbedAt: '2026-06-15 14:00:00', sessionId: 's1' }),
        tick({ uuid: 'c', climbedAt: '2026-06-13 14:00:00' }),
      ],
      { hasMore: false, ...NOT_NARROWED },
    );
    expect(rows.map((row) => row.type)).toEqual([
      'session-header',
      'session-summary',
      'entry',
      'entry',
      'day-header',
      'entry',
    ]);
    expect(rows.map((row) => row.key)).toEqual([
      'header-session:s1',
      'summary-session:s1',
      'a',
      'b',
      `header-day:${logbookDayKey('2026-06-13 14:00:00')}`,
      'c',
    ]);
    const [sessionHeader, dayHeader] = headers(rows);
    expect(sessionHeader).toMatchObject({ kind: 'session', sessionId: 's1', openable: true });
    expect(dayHeader).toMatchObject({ kind: 'day', sessionId: null, openable: false, endMs: null });
  });

  it('prints one header per session when two sessions overlap in time', () => {
    const rows = buildLogbookSessionRows(
      [
        tick({ uuid: 'a1', climbedAt: '2026-06-15 14:50:00', sessionId: 'crew-a' }),
        tick({ uuid: 'b1', climbedAt: '2026-06-15 14:40:00', sessionId: 'crew-b' }),
        tick({ uuid: 'a2', climbedAt: '2026-06-15 14:30:00', sessionId: 'crew-a' }),
        tick({ uuid: 'b2', climbedAt: '2026-06-15 14:20:00', sessionId: 'crew-b' }),
      ],
      { hasMore: false, ...NOT_NARROWED },
    );
    expect(headers(rows).map((header) => header.sessionId)).toEqual(['crew-a', 'crew-b']);
    expect(logbookSessionEntries(rows).map((item) => item.uuid)).toEqual(['a1', 'a2', 'b1', 'b2']);
  });

  it('keeps a session that crosses midnight as one group dated by its local start', () => {
    const lateSummary = summary({
      sessionId: 'late',
      firstTickAt: '2026-06-15 23:20:00',
      lastTickAt: '2026-06-16 01:05:00',
      tickCount: 2,
    });
    const rows = buildLogbookSessionRows(
      [
        tick({ uuid: 'after', climbedAt: '2026-06-16 01:05:00', sessionId: 'late' }),
        tick({ uuid: 'before', climbedAt: '2026-06-15 23:20:00', sessionId: 'late' }),
      ],
      { hasMore: false, narrowed: false, sessions: [lateSummary] },
    );
    const [header] = headers(rows);
    expect(headers(rows)).toHaveLength(1);
    expect(header.dayKey).toBe(logbookDayKey('2026-06-15 23:20:00'));
    expect(header.endMs! - header.startMs).toBe(105 * 60 * 1000);
  });

  it('dedupes rows repeated across offset pages', () => {
    const repeated = tick({ uuid: 'a', climbedAt: '2026-06-15 14:00:00', sessionId: 's1' });
    const rows = buildLogbookSessionRows([repeated, repeated], { hasMore: false, ...NOT_NARROWED });
    expect(logbookSessionEntries(rows)).toHaveLength(1);
  });

  it('returns the pinned rows as sticky header indices', () => {
    const rows = buildLogbookSessionRows(
      [
        tick({ uuid: 'a', climbedAt: '2026-06-15 14:30:00', sessionId: 's1' }),
        tick({ uuid: 'b', climbedAt: '2026-06-15 14:00:00', sessionId: 's1' }),
        tick({ uuid: 'c', climbedAt: '2026-06-13 14:00:00' }),
      ],
      { hasMore: false, ...NOT_NARROWED },
    );
    expect(logbookStickyHeaderIndices(rows)).toEqual([0, 4]);
  });
});

describe('buildLogbookSessionRows: summary row', () => {
  it('gives a 1-tick session its pinned row only', () => {
    const rows = buildLogbookSessionRows([tick({ uuid: 'solo', climbedAt: '2026-06-15 14:00:00', sessionId: 's1' })], {
      hasMore: false,
      narrowed: false,
      sessions: [summary({ sessionId: 's1', tickCount: 1, climbCount: 1 })],
    });
    expect(rows.map((row) => row.type)).toEqual(['session-header', 'entry']);
  });

  it('adds the summary row from the server tick count before the other ticks load', () => {
    const rows = buildLogbookSessionRows([tick({ uuid: 'first', climbedAt: '2026-06-15 15:00:00', sessionId: 's1' })], {
      hasMore: true,
      narrowed: false,
      sessions: [summary({ sessionId: 's1' })],
    });
    expect(rows.map((row) => row.type)).toEqual(['session-header', 'session-summary', 'entry']);
  });
});

describe('buildLogbookSessionRows: header numbers', () => {
  it('shows whole-session totals from the summary with no filter, even while rows are loading', () => {
    const rows = buildLogbookSessionRows([tick({ uuid: 'first', climbedAt: '2026-06-15 15:00:00', sessionId: 's1' })], {
      hasMore: true,
      narrowed: false,
      sessions: [summary({ sessionId: 's1' })],
    });
    const [header] = headers(rows);
    expect(header.complete).toBe(false);
    expect(header.statsScope).toBe('session');
    expect(header.stats).toEqual({
      climbCount: 12,
      tickCount: 20,
      sendCount: 8,
      flashCount: 3,
      topDifficulty: 16,
      topDifficultyName: 'V6',
    });
    expect(header.filterCount).toBeNull();
  });

  it('uses the latest page copy of a session summary', () => {
    const rows = buildLogbookSessionRows([tick({ uuid: 'a', climbedAt: '2026-06-15 14:00:00', sessionId: 's1' })], {
      hasMore: false,
      narrowed: false,
      sessions: [summary({ sessionId: 's1', climbCount: 4 }), summary({ sessionId: 's1', climbCount: 5 })],
    });
    expect(headers(rows)[0].stats?.climbCount).toBe(5);
  });

  it('goes compact under a filter and holds "N of M" until the session is complete', () => {
    const matching = [
      tick({ uuid: 'a', climbedAt: '2026-06-15 14:40:00', sessionId: 's1' }),
      tick({ uuid: 'b', climbedAt: '2026-06-15 14:20:00', sessionId: 's1' }),
    ];
    const sessions = [summary({ sessionId: 's1' })];
    const loading = buildLogbookSessionRows(matching, { hasMore: true, narrowed: true, sessions });
    expect(loading.map((row) => row.type)).toEqual(['session-header', 'entry', 'entry']);
    expect(headers(loading)[0]).toMatchObject({
      compact: true,
      complete: false,
      stats: null,
      statsScope: 'loaded',
      filterCount: { matched: null, total: 12 },
    });

    // The paging boundary moves past the session's first tick: complete.
    const pastFirstTick = buildLogbookSessionRows(
      [...matching, tick({ uuid: 'older', climbedAt: '2026-06-15 12:59:00' })],
      { hasMore: true, narrowed: true, sessions },
    );
    expect(headers(pastFirstTick)[0]).toMatchObject({ complete: true, filterCount: { matched: 2, total: 12 } });
    expect(headers(pastFirstTick)[0].stats).toMatchObject({ climbCount: 2, sendCount: 2, topDifficultyName: 'V4' });

    const lastPage = buildLogbookSessionRows(matching, { hasMore: false, narrowed: true, sessions });
    expect(headers(lastPage)[0].filterCount).toEqual({ matched: 2, total: 12 });
  });

  it('waits on a boundary tick that ties the first tick', () => {
    const rows = buildLogbookSessionRows([tick({ uuid: 'a', climbedAt: '2026-06-15 13:00:00', sessionId: 's1' })], {
      hasMore: true,
      narrowed: true,
      sessions: [summary({ sessionId: 's1' })],
    });
    expect(headers(rows)[0].complete).toBe(false);
  });

  it('clamps a stale summary so the caption never reads "13 of 12"', () => {
    const items = [0, 1, 2].map((index) =>
      tick({ uuid: `t${index}`, climbedAt: `2026-06-15 14:0${index}:00`, sessionId: 's1' }),
    );
    const rows = buildLogbookSessionRows(items, {
      hasMore: false,
      narrowed: true,
      sessions: [summary({ sessionId: 's1', climbCount: 2 })],
    });
    expect(headers(rows)[0].filterCount).toEqual({ matched: 2, total: 2 });
  });

  it('gives a day group loaded stats only once a page reaches an earlier day', () => {
    const today = [
      tick({ uuid: 'a', climbedAt: '2026-06-15 14:10:00', status: 'flash', difficulty: 14, difficultyName: 'V5' }),
      tick({ uuid: 'b', climbedAt: '2026-06-15 14:05:00', status: 'attempt' }),
    ];
    const loading = buildLogbookSessionRows(today, { hasMore: true, ...NOT_NARROWED });
    expect(headers(loading)[0]).toMatchObject({ complete: false, stats: null, filterCount: null });

    const complete = buildLogbookSessionRows([...today, tick({ uuid: 'c', climbedAt: '2026-06-13 14:00:00' })], {
      hasMore: true,
      ...NOT_NARROWED,
    });
    expect(headers(complete)[0].stats).toEqual({
      climbCount: 2,
      tickCount: 2,
      sendCount: 1,
      flashCount: 1,
      topDifficulty: 14,
      topDifficultyName: 'V5',
    });
  });

  it('falls back to loaded stats for a session whose summary is missing', () => {
    const items = [
      tick({ uuid: 'a', climbedAt: '2026-06-15 14:30:00', sessionId: 's1' }),
      tick({ uuid: 'b', climbedAt: '2026-06-15 14:00:00', sessionId: 's1' }),
    ];
    const loading = buildLogbookSessionRows(items, { hasMore: true, ...NOT_NARROWED });
    expect(headers(loading)[0]).toMatchObject({ complete: false, stats: null, statsScope: 'loaded' });

    const otherParentLoaded = buildLogbookSessionRows(
      [...items, tick({ uuid: 'c', climbedAt: '2026-06-14 14:00:00', sessionId: 's0' })],
      { hasMore: true, ...NOT_NARROWED },
    );
    expect(headers(otherParentLoaded)[0]).toMatchObject({ complete: true, stats: { climbCount: 2 } });
    expect(headers(otherParentLoaded)[0].startMs).toBeLessThan(headers(otherParentLoaded)[0].endMs!);
  });

  it('completes on the last tick for an oldest-first feed', () => {
    const sessions = [summary({ sessionId: 's1' })];
    const items = [tick({ uuid: 'a', climbedAt: '2026-06-15 13:00:00', sessionId: 's1' })];
    const loading = buildLogbookSessionRows(items, { hasMore: true, sortOrder: 'asc', narrowed: true, sessions });
    expect(headers(loading)[0].complete).toBe(false);
    const pastLastTick = buildLogbookSessionRows([...items, tick({ uuid: 'b', climbedAt: '2026-06-15 15:01:00' })], {
      hasMore: true,
      sortOrder: 'asc',
      narrowed: true,
      sessions,
    });
    expect(headers(pastLastTick)[0].complete).toBe(true);
  });
});

describe('buildLogbookSessionRows: walls', () => {
  it('claims a one-wall session on the header before every row loads', () => {
    const rows = buildLogbookSessionRows([tick({ uuid: 'a', climbedAt: '2026-06-15 15:00:00', sessionId: 's1' })], {
      hasMore: true,
      narrowed: false,
      sessions: [summary({ sessionId: 's1' })],
    });
    expect(headers(rows)[0].wallLabel).toBe('Home wall');
    expect(rows.find((row) => row.type === 'entry')).toMatchObject({ wallCovered: true });
  });

  it('keeps wall subdividers inside a multi-wall session', () => {
    const rows = buildLogbookSessionRows(
      [
        tick({ uuid: 'a', climbedAt: '2026-06-15 14:30:00', sessionId: 's1', wall: 'Kilter 40°' }),
        tick({ uuid: 'b', climbedAt: '2026-06-15 14:20:00', sessionId: 's1', wall: 'Tension 2' }),
        tick({ uuid: 'c', climbedAt: '2026-06-15 14:10:00', sessionId: 's1', wall: 'Tension 2' }),
      ],
      { hasMore: false, ...NOT_NARROWED },
    );
    expect(rows.map((row) => row.type)).toEqual([
      'session-header',
      'session-summary',
      'subdivider',
      'entry',
      'subdivider',
      'entry',
      'entry',
    ]);
    expect(headers(rows)[0].wallLabel).toBeNull();
    expect(rows.filter((row) => row.type === 'entry').every((row) => row.wallCovered)).toBe(true);
  });

  it('splits by wall when the summary says several walls, even if loaded rows share one', () => {
    const rows = buildLogbookSessionRows([tick({ uuid: 'a', climbedAt: '2026-06-15 15:00:00', sessionId: 's1' })], {
      hasMore: true,
      narrowed: false,
      sessions: [summary({ sessionId: 's1', wallLabels: ['Home wall', 'Gym wall'] })],
    });
    expect(rows.map((row) => row.type)).toEqual(['session-header', 'session-summary', 'subdivider', 'entry']);
  });

  it('leaves rows uncovered while an incomplete day group could still gain a wall', () => {
    const rows = buildLogbookSessionRows([tick({ uuid: 'a', climbedAt: '2026-06-15 14:00:00' })], {
      hasMore: true,
      ...NOT_NARROWED,
    });
    expect(headers(rows)[0].wallLabel).toBeNull();
    expect(rows.find((row) => row.type === 'entry')).toMatchObject({ wallCovered: false });
  });
});

describe('buildLogbookSessionRows with Combine repeats', () => {
  it('splits a climb repeated in two sessions on one day and keeps a midnight session as one row', () => {
    const climb = { climbUuid: 'shared-climb' };
    const units = bucketRepeatUnits(
      [
        tick({ ...climb, uuid: 'evening-2', climbedAt: '2026-06-16 00:30:00', sessionId: 'evening' }),
        tick({ ...climb, uuid: 'evening-1', climbedAt: '2026-06-15 23:30:00', sessionId: 'evening' }),
        tick({ ...climb, uuid: 'morning', climbedAt: '2026-06-15 08:00:00', sessionId: 'morning' }),
      ],
      logbookParentKey,
    );
    const rows = buildLogbookSessionRows(units, { hasMore: false, ...NOT_NARROWED });
    expect(headers(rows).map((header) => header.sessionId)).toEqual(['evening', 'morning']);
    const entries = logbookSessionEntries(rows);
    expect(entries).toHaveLength(2);
    expect(entries[0].groupItems).toHaveLength(2);
  });

  it('counts header numbers in ticks and climbs, not collapsed rows', () => {
    const climb = { climbUuid: 'repeat' };
    const units = bucketRepeatUnits(
      [
        tick({ ...climb, uuid: 'send', climbedAt: '2026-06-15 14:10:00', status: 'send' }),
        tick({ ...climb, uuid: 'try', climbedAt: '2026-06-15 14:05:00', status: 'attempt' }),
      ],
      logbookParentKey,
    );
    const rows = buildLogbookSessionRows(units, { hasMore: false, ...NOT_NARROWED });
    expect(rows.map((row) => row.type)).toEqual(['day-header', 'session-summary', 'entry']);
    expect(headers(rows)[0].stats).toMatchObject({ climbCount: 1, tickCount: 2, sendCount: 1 });
  });

  it('holds loaded numbers for units until the caller passes the paging boundary', () => {
    const units = bucketRepeatUnits(
      [
        tick({ uuid: 'newer', climbedAt: '2026-06-16 14:10:00' }),
        tick({ uuid: 'older', climbedAt: '2026-06-14 14:10:00' }),
      ],
      logbookParentKey,
    );
    const withoutBoundary = buildLogbookSessionRows(units, { hasMore: true, ...NOT_NARROWED });
    expect(headers(withoutBoundary).map((header) => header.complete)).toEqual([false, false]);
    const withBoundary = buildLogbookSessionRows(units, {
      hasMore: true,
      loadedThroughAt: '2026-06-14 14:10:00',
      ...NOT_NARROWED,
    });
    expect(headers(withBoundary).map((header) => header.complete)).toEqual([true, false]);
  });
});
