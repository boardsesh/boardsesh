import type {
  LogbookAscentFeedItem,
  LogbookAscentsFeedResponse,
  LogbookGroupedAscentsFeedResponse,
  LogbookSessionSummary,
} from '@boardsesh/graphql/operations';
import { getLayoutDisplayName } from '@boardsesh/profile-stats';
import { describe, expect, it } from 'vitest';
import { buildLogbookRows, logbookEntries, type LogbookRowsInput } from '../logbook-list-rows';

// Times sit between 13:00 and 15:00 UTC so a same-day pair stays on one local
// day in every time zone from UTC-12 to UTC+14.
function tick(overrides: Partial<LogbookAscentFeedItem> & { uuid: string }): LogbookAscentFeedItem {
  return {
    climbUuid: 'climb-1',
    status: 'send',
    attemptCount: 1,
    climbedAt: '2026-06-15T14:00:00.000Z',
    boardType: 'kilter',
    layoutId: 1,
    angle: 40,
    isMirror: false,
    boardDisplayName: 'Test Board',
    difficulty: null,
    ...overrides,
  } as LogbookAscentFeedItem;
}

function groupedPage(...groups: LogbookAscentFeedItem[][]): LogbookGroupedAscentsFeedResponse {
  return {
    userGroupedAscentsFeed: {
      groups: groups.map((items, index) => ({
        key: `group-${index}`,
        climbUuid: items[0].climbUuid,
        date: '2026-06-15',
        items,
      })),
      totalCount: groups.length,
      hasMore: false,
    },
  } as LogbookGroupedAscentsFeedResponse;
}

function flatPage(...items: LogbookAscentFeedItem[]): LogbookAscentsFeedResponse {
  return {
    userAscentsFeed: { items, totalCount: items.length, hasMore: false },
  } as unknown as LogbookAscentsFeedResponse;
}

const NONE_HIDDEN: ReadonlySet<string> = new Set();

function input(overrides: Partial<LogbookRowsInput>): LogbookRowsInput {
  return {
    groupedMode: false,
    showDividers: false,
    sessionMode: false,
    narrowed: false,
    sortOrder: 'desc',
    groupedPages: undefined,
    flatPages: undefined,
    groupedHasMore: false,
    flatHasMore: false,
    hiddenTickUuids: NONE_HIDDEN,
    ...overrides,
  };
}

describe('buildLogbookRows, grouped feed', () => {
  it('regroups a backend group by climb, local day, angle and mirror', () => {
    const rows = buildLogbookRows(
      input({
        groupedMode: true,
        groupedPages: [
          groupedPage([
            tick({ uuid: 'send-40', attemptCount: 2, climbedAt: '2026-06-15T14:00:00.000Z' }),
            tick({ uuid: 'burn-40', status: 'attempt', attemptCount: 3, climbedAt: '2026-06-15T14:30:00.000Z' }),
            tick({ uuid: 'send-45', angle: 45, climbedAt: '2026-06-15T13:00:00.000Z' }),
            tick({ uuid: 'mirror-40', isMirror: true, climbedAt: '2026-06-15T13:30:00.000Z' }),
          ]),
        ],
      }),
    );
    const entries = logbookEntries(rows);
    expect(entries.map((entry) => entry.uuid)).toEqual(['send-40', 'mirror-40', 'send-45']);
    const [bestAt40] = entries;
    // The send carries the row; the tries sum across the day's entries at 40°;
    // the row's time is the latest activity in the bucket, the attempt's.
    expect(bestAt40.groupTries).toBe(5);
    expect(bestAt40.climbedAt).toBe('2026-06-15T14:30:00.000Z');
    expect(bestAt40.groupItems?.map((item) => item.uuid)).toEqual(['send-40', 'burn-40']);
    expect(bestAt40.wall).toBe('Test Board');
    expect(rows[0]).toMatchObject({ type: 'divider', wallLabel: 'Test Board' });
  });

  it('drops ticks waiting out their Undo and a tick repeated across pages', () => {
    const repeated = tick({ uuid: 'tick-1' });
    const rows = buildLogbookRows(
      input({
        groupedMode: true,
        groupedPages: [
          groupedPage([repeated, tick({ uuid: 'tick-hidden', climbUuid: 'climb-2' })]),
          groupedPage([repeated]),
        ],
        hiddenTickUuids: new Set(['tick-hidden']),
      }),
    );
    expect(logbookEntries(rows).map((entry) => entry.uuid)).toEqual(['tick-1']);
    expect(logbookEntries(rows)[0].groupTries).toBe(1);
  });

  it('keeps filtered session totals open across fragments of the same repeat group', () => {
    const recent = tick({ uuid: 'recent', sessionId: 'session' });
    const earlier = tick({ uuid: 'earlier', climbedAt: '2026-06-15T10:00:00.000Z' });
    const first = groupedPage([recent]);
    first.userGroupedAscentsFeed.sessions = [
      {
        sessionId: 'session',
        firstTickAt: '2026-06-15T12:00:00.000Z',
        lastTickAt: recent.climbedAt,
        wallLabels: ['Test Board'],
        climbCount: 2,
      } as LogbookSessionSummary,
    ];
    const rows = buildLogbookRows(
      input({
        groupedMode: true,
        sessionMode: true,
        narrowed: true,
        groupedHasMore: true,
        groupedPages: [first, groupedPage([earlier])],
      }),
    );
    expect(rows.find((row) => row.type === 'session-header')).toMatchObject({
      header: { complete: false, filterCount: { matched: null, total: 2 } },
    });
  });

  it('orders units newest first and holds the last day open while more pages wait', () => {
    const rows = buildLogbookRows(
      input({
        groupedMode: true,
        groupedHasMore: true,
        groupedPages: [
          groupedPage(
            [tick({ uuid: 'older', climbUuid: 'climb-2', climbedAt: '2026-06-10T14:00:00.000Z' })],
            [tick({ uuid: 'newer', climbedAt: '2026-06-15T14:00:00.000Z' })],
          ),
        ],
      }),
    );
    expect(logbookEntries(rows).map((entry) => entry.uuid)).toEqual(['newer', 'older']);
    const dividers = rows.filter((row) => row.type === 'divider');
    // The newer day is complete (an older one follows); the oldest may continue on the next page.
    expect(dividers.map((divider) => divider.stats != null)).toEqual([true, false]);
  });
});

describe('buildLogbookRows, flat feed', () => {
  it('gives each tick its own row under day dividers on a date-ordered feed', () => {
    const rows = buildLogbookRows(
      input({
        showDividers: true,
        flatPages: [
          flatPage(
            tick({ uuid: 'first', attemptCount: 2 }),
            tick({ uuid: 'second', status: 'attempt', boardDisplayName: null }),
          ),
        ],
      }),
    );
    const entries = logbookEntries(rows);
    expect(entries.map((entry) => entry.uuid)).toEqual(['first', 'second']);
    // No grouping on the flat feed: no summed tries, no siblings.
    expect(entries[0].groupTries).toBeUndefined();
    expect(entries[0].groupItems).toBeUndefined();
    // A tick without a board name falls back to its layout's name.
    expect(entries[1].wall).toBe(getLayoutDisplayName('kilter', 1));
    expect(rows[0].type).toBe('divider');
  });

  it('lists deduped entries with no dividers on a grade or name sort', () => {
    const repeated = tick({ uuid: 'tick-1' });
    const rows = buildLogbookRows(
      input({
        flatPages: [flatPage(repeated, tick({ uuid: 'tick-hidden' })), flatPage(repeated, tick({ uuid: 'tick-2' }))],
        hiddenTickUuids: new Set(['tick-hidden']),
      }),
    );
    expect(rows).toEqual([
      { type: 'entry', key: 'tick-1', item: repeated, wallCovered: false },
      { type: 'entry', key: 'tick-2', item: expect.objectContaining({ uuid: 'tick-2' }), wallCovered: false },
    ]);
  });

  it('reads the flat pages, never the grouped ones, when grouping is off', () => {
    const rows = buildLogbookRows(
      input({
        groupedPages: [groupedPage([tick({ uuid: 'grouped-only' })])],
        flatPages: [flatPage(tick({ uuid: 'flat-only' }))],
      }),
    );
    expect(logbookEntries(rows).map((entry) => entry.uuid)).toEqual(['flat-only']);
  });

  it('is empty before the first page lands', () => {
    expect(buildLogbookRows(input({ groupedMode: true }))).toEqual([]);
    expect(buildLogbookRows(input({ showDividers: true }))).toEqual([]);
    expect(buildLogbookRows(input({}))).toEqual([]);
  });
});

describe('buildLogbookRows, sessions (logbook-sessions)', () => {
  const sessionTicks = [
    tick({ uuid: 'a', climbedAt: '2026-06-15T14:30:00.000Z', sessionId: 's1' }),
    tick({ uuid: 'b', climbedAt: '2026-06-15T14:00:00.000Z', sessionId: 's1' }),
  ];

  it('keeps the day dividers with the flag off, whatever the ticks carry', () => {
    const off = buildLogbookRows(input({ showDividers: true, flatPages: [flatPage(...sessionTicks)] }));
    expect(off.map((row) => row.type)).toEqual(['divider', 'entry', 'entry']);
  });

  it('puts the ticks under their session with the flag on', () => {
    const on = buildLogbookRows(
      input({ showDividers: true, sessionMode: true, flatPages: [flatPage(...sessionTicks)] }),
    );
    expect(on.map((row) => row.type)).toEqual(['session-header', 'session-summary', 'entry', 'entry']);
    expect(logbookEntries(on).map((entry) => entry.uuid)).toEqual(['a', 'b']);
  });

  it('draws no headers on a grade or name sort, as the dividers do', () => {
    const rows = buildLogbookRows(input({ sessionMode: true, flatPages: [flatPage(...sessionTicks)] }));
    expect(rows.map((row) => row.type)).toEqual(['entry', 'entry']);
  });
});
