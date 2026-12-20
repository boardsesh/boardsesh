import { describe, expect, it } from 'vitest';
import type { LogbookArrival, LogbookImportStatus } from '@boardsesh/graphql/operations';
import {
  LOGBOOK_ARRIVAL_WINDOW_MS,
  LOGBOOK_IMPORT_STALE_MS,
  LOGBOOK_IMPORTS_POLL_MS,
  logbookArrivalCandidates,
  logbookImportsPollInterval,
  selectHomeLogbookCard,
} from '../logbook-import-state';

const NOW = Date.parse('2026-12-14T12:00:00.000Z');
const HOUR_MS = 60 * 60 * 1000;

function isoBefore(ageMs: number): string {
  return new Date(NOW - ageMs).toISOString();
}

function row(overrides: Partial<LogbookImportStatus>): LogbookImportStatus {
  return {
    boardType: 'kilter',
    state: 'DONE',
    ticksAdded: 0,
    startedAt: isoBefore(2 * HOUR_MS),
    finishedAt: null,
    arrivalSeenAt: null,
    ...overrides,
  } as LogbookImportStatus;
}

function arrival(overrides: Partial<LogbookArrival> = {}): LogbookArrival {
  return {
    boardType: 'kilter',
    tickCount: 40,
    sendCount: 30,
    flashCount: 4,
    firstClimbedAt: '2020-01-01T00:00:00.000Z',
    hardestSend: null,
    goToClimb: null,
    goToSendCount: null,
    gradeCounts: [],
    seenAt: null,
    ...overrides,
  } as LogbookArrival;
}

describe('logbookImportsPollInterval', () => {
  it('polls while a copy is queued or copying', () => {
    expect(logbookImportsPollInterval([row({ state: 'QUEUED' })])).toBe(LOGBOOK_IMPORTS_POLL_MS);
    expect(logbookImportsPollInterval([row({ state: 'DONE' }), row({ state: 'COPYING' })])).toBe(
      LOGBOOK_IMPORTS_POLL_MS,
    );
  });

  it('stops once nothing is under way, and before the first read', () => {
    expect(logbookImportsPollInterval(undefined)).toBe(false);
    expect(logbookImportsPollInterval([])).toBe(false);
    expect(
      logbookImportsPollInterval([row({ state: 'DONE' }), row({ state: 'FAILED' }), row({ state: 'NEEDS_RELINK' })]),
    ).toBe(false);
  });
});

describe('logbookArrivalCandidates', () => {
  it('lists finished copies with ticks inside the window, latest landing first', () => {
    const rows = [
      row({ boardType: 'kilter', ticksAdded: 10, finishedAt: isoBefore(3 * HOUR_MS) }),
      row({ boardType: 'tension', ticksAdded: 5, finishedAt: isoBefore(HOUR_MS) }),
    ];
    expect(logbookArrivalCandidates(rows, NOW)).toEqual(['tension', 'kilter']);
  });

  it('skips empty copies, logbooks that landed before the window, and replays already closed', () => {
    const rows = [
      row({ boardType: 'kilter', ticksAdded: 0, finishedAt: isoBefore(HOUR_MS) }),
      row({ boardType: 'tension', ticksAdded: 9, finishedAt: isoBefore(LOGBOOK_ARRIVAL_WINDOW_MS + HOUR_MS) }),
      row({ boardType: 'decoy', ticksAdded: 9, finishedAt: null }),
      row({ boardType: 'moonboard', ticksAdded: 9, finishedAt: isoBefore(HOUR_MS), arrivalSeenAt: isoBefore(60) }),
    ];
    expect(logbookArrivalCandidates(rows, NOW)).toEqual([]);
  });

  it('reads no arrival while another copy is under way', () => {
    const rows = [
      row({ boardType: 'kilter', ticksAdded: 10, finishedAt: isoBefore(HOUR_MS) }),
      row({ boardType: 'tension', state: 'COPYING' }),
    ];
    expect(logbookArrivalCandidates(rows, NOW)).toEqual([]);
  });
});

describe('selectHomeLogbookCard', () => {
  it('shows the most recent copy under way', () => {
    const rows = [
      row({ boardType: 'kilter', state: 'QUEUED', startedAt: isoBefore(3 * HOUR_MS) }),
      row({ boardType: 'tension', state: 'COPYING', startedAt: isoBefore(HOUR_MS) }),
    ];
    expect(selectHomeLogbookCard(rows, new Map(), NOW)).toEqual({
      kind: 'copying',
      boardType: 'tension',
      startedAt: isoBefore(HOUR_MS),
      stale: false,
    });
  });

  it('marks a copy queued for a day as still in the queue', () => {
    const rows = [row({ state: 'QUEUED', startedAt: isoBefore(LOGBOOK_IMPORT_STALE_MS) })];
    expect(selectHomeLogbookCard(rows, new Map(), NOW)).toMatchObject({ kind: 'copying', stale: true });
  });

  it('still shows a copy that was linked long ago', () => {
    const rows = [row({ state: 'COPYING', ticksAdded: 0, startedAt: isoBefore(LOGBOOK_ARRIVAL_WINDOW_MS * 4) })];
    expect(selectHomeLogbookCard(rows, new Map(), NOW)).toMatchObject({ kind: 'copying', stale: true });
  });

  it('shows nothing for a long-linked board whose logbook landed months ago', () => {
    const rows = [row({ ticksAdded: 800, finishedAt: isoBefore(LOGBOOK_ARRIVAL_WINDOW_MS * 4) })];
    expect(selectHomeLogbookCard(rows, new Map([['kilter', arrival()]]), NOW)).toBeNull();
  });

  it('shows the landed logbook until its replay is seen', () => {
    const rows = [row({ ticksAdded: 40, finishedAt: isoBefore(HOUR_MS) })];
    const landed = arrival();
    expect(selectHomeLogbookCard(rows, new Map([['kilter', landed]]), NOW)).toEqual({
      kind: 'done',
      boardType: 'kilter',
      arrival: landed,
    });
    const seen = arrival({ seenAt: isoBefore(1000) });
    expect(selectHomeLogbookCard(rows, new Map([['kilter', seen]]), NOW)).toBeNull();
  });

  it('holds the card while the latest arrival loads instead of showing an older one', () => {
    const rows = [
      row({ boardType: 'kilter', ticksAdded: 40, finishedAt: isoBefore(HOUR_MS) }),
      row({ boardType: 'tension', ticksAdded: 40, finishedAt: isoBefore(3 * HOUR_MS) }),
    ];
    const arrivals = new Map([
      ['kilter', undefined],
      ['tension', arrival({ boardType: 'tension' })],
    ]);
    expect(selectHomeLogbookCard(rows, arrivals, NOW)).toBeNull();
  });

  it('falls through a seen or empty arrival to the next unseen one', () => {
    const rows = [
      row({ boardType: 'kilter', ticksAdded: 40, finishedAt: isoBefore(HOUR_MS) }),
      row({ boardType: 'moonboard', ticksAdded: 40, finishedAt: isoBefore(2 * HOUR_MS) }),
      row({ boardType: 'tension', ticksAdded: 40, finishedAt: isoBefore(3 * HOUR_MS) }),
    ];
    const arrivals = new Map<string, LogbookArrival | null>([
      ['kilter', arrival({ seenAt: isoBefore(1000) })],
      ['moonboard', null],
      ['tension', arrival({ boardType: 'tension' })],
    ]);
    expect(selectHomeLogbookCard(rows, arrivals, NOW)).toMatchObject({ kind: 'done', boardType: 'tension' });
  });

  it('shows nothing with no imports', () => {
    expect(selectHomeLogbookCard([], new Map(), NOW)).toBeNull();
  });
});
