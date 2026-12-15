import { describe, it, expect } from 'vitest';
import {
  LOGBOOK_IMPORT_EVENTS,
  logbookFileImport,
  logbookImportCardAction,
  logbookImportOpened,
  logbookImportRequested,
  logbookReplayClosed,
  toLogbookImportEntry,
  toLogbookReplaySource,
} from '../logbook-import-events';
import { SHARED_EVENTS } from '../events';
import * as analytics from '../index';

describe('logbook import events', () => {
  it('names the door into the import list, and never passes a raw param through', () => {
    expect(logbookImportOpened({ entry: 'progress_card', boardType: 'kilter' })).toEqual({
      name: 'Logbook Import Opened',
      properties: { entry: 'progress_card', boardType: 'kilter' },
    });
    expect(logbookImportOpened({ entry: undefined, boardType: undefined }).properties).toEqual({
      entry: 'other',
      boardType: null,
    });
    expect(logbookImportOpened({ entry: 'climber@example.com', boardType: 'my-wall' }).properties).toEqual({
      entry: 'other',
      boardType: null,
    });
    expect(toLogbookImportEntry(['offer'])).toBe('other');
    expect(toLogbookReplaySource('push')).toBe('push');
    expect(toLogbookReplaySource('https://example.com')).toBe('other');
  });

  it('sends one card event whose action says what happened', () => {
    expect(logbookImportCardAction({ card: 'home', action: 'shown', boardType: 'tension', state: 'copying' })).toEqual({
      name: 'Logbook Import Card Action',
      properties: { card: 'home', action: 'shown', boardType: 'tension', state: 'copying' },
    });
    expect(logbookImportCardAction({ card: 'progress', action: 'hidden', boardType: 'moonboard' }).properties).toEqual({
      card: 'progress',
      action: 'hidden',
      boardType: 'moonboard',
      state: null,
    });
  });

  it('keeps the replay page numbers small and inside the replay', () => {
    expect(
      logbookReplayClosed({ boardType: 'kilter', source: 'home_card', pageCount: 4, pagesSeen: 4, finished: true }),
    ).toEqual({
      name: 'Logbook Replay Closed',
      properties: { boardType: 'kilter', source: 'home_card', pageCount: 4, pagesSeen: 4, finished: true },
    });
    expect(
      logbookReplayClosed({ boardType: '', source: undefined, pageCount: 3, pagesSeen: 9, finished: false }).properties,
    ).toEqual({ boardType: null, source: 'other', pageCount: 3, pagesSeen: 3, finished: false });
    expect(
      logbookReplayClosed({ boardType: 'kilter', source: 'push', pageCount: -1, pagesSeen: 2, finished: false })
        .properties,
    ).toMatchObject({ pageCount: 0, pagesSeen: 0 });
  });

  it('says how a file import went, with only the field that outcome carries', () => {
    expect(logbookFileImport({ boardType: 'kilter', outcome: 'started' }).properties).toEqual({
      boardType: 'kilter',
      outcome: 'started',
      stage: null,
      partial: null,
    });
    expect(logbookFileImport({ boardType: 'tension', outcome: 'succeeded', partial: true }).properties).toEqual({
      boardType: 'tension',
      outcome: 'succeeded',
      stage: null,
      partial: true,
    });
    expect(logbookFileImport({ boardType: 'decoy', outcome: 'failed', stage: 'file' })).toEqual({
      name: 'Logbook File Import',
      properties: { boardType: 'decoy', outcome: 'failed', stage: 'file', partial: null },
    });
  });

  it('names only the board a copy was asked for on', () => {
    expect(logbookImportRequested({ boardType: 'moonboard' })).toEqual({
      name: 'Logbook Import Requested',
      properties: { boardType: 'moonboard' },
    });
    expect(logbookImportRequested({ boardType: 'climber@example.com' }).properties).toEqual({ boardType: null });
  });

  it('shares no name with the cross-platform catalog', () => {
    const shared = new Set<string>(Object.values(SHARED_EVENTS));
    for (const name of Object.values(LOGBOOK_IMPORT_EVENTS)) {
      expect(shared.has(name)).toBe(false);
    }
  });

  it('is exported from the package index', () => {
    expect(analytics.LOGBOOK_IMPORT_EVENTS).toBe(LOGBOOK_IMPORT_EVENTS);
    expect(analytics.logbookImportOpened).toBe(logbookImportOpened);
    expect(analytics.logbookImportCardAction).toBe(logbookImportCardAction);
    expect(analytics.logbookReplayClosed).toBe(logbookReplayClosed);
    expect(analytics.logbookFileImport).toBe(logbookFileImport);
    expect(analytics.logbookImportRequested).toBe(logbookImportRequested);
  });
});
