import type { LogbookSessionSummary } from '@boardsesh/graphql/operations';
import { buildLogbookSessionRows } from '@boardsesh/logbook';
import { describe, expect, it } from 'vitest';
import type { LogbookGroupUnit } from '../../logbook-list-rows';
import { buildLogbookSessionScreenRows, cardPositionAt } from '../logbook-session-screen-rows';

// Naive-UTC times between 13:00 and 15:00 so a same-day pair stays on one local day everywhere.
function tick(overrides: Partial<LogbookGroupUnit> & { uuid: string; climbedAt: string }): LogbookGroupUnit {
  return {
    status: 'send',
    climbUuid: `climb-${overrides.uuid}`,
    angle: 40,
    isMirror: false,
    attemptCount: 1,
    difficulty: 16,
    difficultyName: 'V4',
    boardType: 'kilter',
    layoutId: 1,
    wall: 'Home wall',
    ...overrides,
  } as LogbookGroupUnit;
}

function session(overrides: Partial<LogbookSessionSummary> & { sessionId: string }): LogbookSessionSummary {
  return {
    origin: 'BOARDSESH',
    isLive: false,
    name: null,
    firstTickAt: '2026-06-15 13:00:00',
    lastTickAt: '2026-06-15 15:00:00',
    durationMinutes: 120,
    boardTypes: ['kilter'],
    wallLabels: ['Home wall'],
    participantCount: 1,
    climbCount: 3,
    tickCount: 3,
    totalSends: 2,
    totalFlashes: 1,
    hardestGrade: 'V6',
    hardestDifficulty: 20,
    upvotes: 0,
    commentCount: 0,
    ...overrides,
  } as LogbookSessionSummary;
}

const SESSION = session({ sessionId: 's1' });

function sourceRows(
  items: LogbookGroupUnit[],
  options: { narrowed?: boolean; sessions?: LogbookSessionSummary[] } = {},
) {
  return buildLogbookSessionRows<LogbookGroupUnit, LogbookSessionSummary>(items, {
    hasMore: false,
    narrowed: options.narrowed ?? false,
    sessions: options.sessions ?? [SESSION],
  });
}

const THREE_IN_A_SESSION = [
  tick({ uuid: 'a', climbedAt: '2026-06-15 14:30:00', sessionId: 's1' }),
  tick({ uuid: 'b', climbedAt: '2026-06-15 14:00:00', sessionId: 's1', boardType: 'tension' }),
  tick({ uuid: 'c', climbedAt: '2026-06-15 13:30:00', sessionId: 's1', status: 'flash' }),
];

describe('buildLogbookSessionScreenRows', () => {
  it('puts the capsule row first, pins each header and gives the card its corners', () => {
    const { rows, stickyHeaderIndices } = buildLogbookSessionScreenRows(sourceRows(THREE_IN_A_SESSION), {
      withControls: true,
      gradeStrip: false,
    });
    expect(rows.map((row) => row.type)).toEqual([
      'controls',
      'session-header',
      'session-summary',
      'entry',
      'entry',
      'entry',
    ]);
    expect(stickyHeaderIndices).toEqual([1]);
    const positions = rows.map((row) => ('cardPosition' in row ? row.cardPosition : undefined));
    expect(positions).toEqual([undefined, undefined, 'first', 'middle', 'middle', 'last']);
  });

  it('collects the board types of a parent and shares them with its summary', () => {
    const { rows } = buildLogbookSessionScreenRows(sourceRows(THREE_IN_A_SESSION), {
      withControls: false,
      gradeStrip: false,
    });
    const header = rows.find((row) => row.type === 'session-header');
    const summary = rows.find((row) => row.type === 'session-summary');
    expect(header && 'boardTypes' in header ? [...header.boardTypes].sort() : null).toEqual(['kilter', 'tension']);
    expect(summary && 'boardTypes' in summary ? summary.boardTypes : null).toBe(
      header && 'boardTypes' in header ? header.boardTypes : undefined,
    );
  });

  it('draws a 1-tick session as its pinned row and a single-row card, no summary', () => {
    const { rows } = buildLogbookSessionScreenRows(
      sourceRows([tick({ uuid: 'a', climbedAt: '2026-06-15 14:30:00', sessionId: 's1' })], {
        sessions: [session({ sessionId: 's1', tickCount: 1, climbCount: 1 })],
      }),
      { withControls: false, gradeStrip: false },
    );
    expect(rows.map((row) => row.type)).toEqual(['session-header', 'entry']);
    expect(rows[1] && 'cardPosition' in rows[1] ? rows[1].cardPosition : null).toBe('only');
  });

  it('turns a tick with no session id into a day group that cannot open (privacy)', () => {
    const { rows } = buildLogbookSessionScreenRows(
      sourceRows([
        tick({ uuid: 'a', climbedAt: '2026-06-13 14:05:00', sessionId: null }),
        tick({ uuid: 'b', climbedAt: '2026-06-13 14:00:00', sessionId: null }),
      ]),
      { withControls: false, gradeStrip: false },
    );
    const header = rows[0];
    expect(header?.type).toBe('day-header');
    expect(header && 'header' in header ? header.header.openable : null).toBe(false);
    expect(header && 'header' in header ? header.header.sessionId : 'missing').toBeNull();
  });

  it('under a filter keeps the pinned row alone with "matched of total"', () => {
    const { rows } = buildLogbookSessionScreenRows(sourceRows(THREE_IN_A_SESSION.slice(0, 2), { narrowed: true }), {
      withControls: false,
      gradeStrip: false,
    });
    expect(rows.map((row) => row.type)).toEqual(['session-header', 'entry', 'entry']);
    const header = rows[0];
    expect(header && 'header' in header ? header.header.filterCount : null).toEqual({ matched: 2, total: 3 });
  });

  it('adds the grade spread only with the option on and every row loaded', () => {
    const off = buildLogbookSessionScreenRows(sourceRows(THREE_IN_A_SESSION), {
      withControls: false,
      gradeStrip: false,
    });
    const on = buildLogbookSessionScreenRows(sourceRows(THREE_IN_A_SESSION), { withControls: false, gradeStrip: true });
    const summaryOf = (rows: typeof on.rows) => rows.find((row) => row.type === 'session-summary');
    const offSummary = summaryOf(off.rows);
    const onSummary = summaryOf(on.rows);
    expect(offSummary && 'gradeDistribution' in offSummary ? offSummary.gradeDistribution : 'missing').toBeNull();
    expect(onSummary && 'gradeDistribution' in onSummary ? onSummary.gradeDistribution : null).toEqual([
      { grade: 'V4', flash: 1, send: 2, attempt: 0 },
    ]);
  });

  it('leaves an empty list empty, so the screen draws its empty state with the capsules', () => {
    expect(buildLogbookSessionScreenRows([], { withControls: true, gradeStrip: false })).toEqual({
      rows: [],
      stickyHeaderIndices: [],
    });
  });

  it('names corner positions for a card of any size', () => {
    expect(cardPositionAt(0, 1)).toBe('only');
    expect(cardPositionAt(0, 3)).toBe('first');
    expect(cardPositionAt(1, 3)).toBe('middle');
    expect(cardPositionAt(2, 3)).toBe('last');
  });
});
