import { describe, expect, it } from 'vitest';
import { SHARED_EVENTS } from '../events';
import {
  climbLogThreadOpened,
  LOGBOOK_OPEN_SOURCES,
  logbookFilterChanged,
  logbookNotePromptSeen,
  logbookNoteSaved,
  logbookOpened,
  logbookSearched,
  logbookSessionOpened,
  logbookSortChanged,
} from '../logbook-events';

describe('logbook events', () => {
  it('pairs Logbook Opened with where it was opened from and whose logbook it is', () => {
    expect(logbookOpened({ source: 'profile_card', own: true })).toEqual({
      name: SHARED_EVENTS.LogbookOpened,
      properties: { source: 'profile_card', own: true },
    });
    expect(SHARED_EVENTS.LogbookOpened).toBe('Logbook Opened');
  });

  it('names the five open sources, with other as the fallback', () => {
    expect(LOGBOOK_OPEN_SOURCES).toEqual(['profile_card', 'profile_bar', 'home_tile', 'deep_link', 'other']);
  });

  it('pairs Logbook Searched with the term length and whose logbook it was', () => {
    expect(logbookSearched({ length: 5, own: true })).toEqual({
      name: SHARED_EVENTS.LogbookSearched,
      properties: { length: 5, own: true },
    });
  });

  it('pairs Logbook Filter Changed with the field names, the surface and the source', () => {
    expect(logbookFilterChanged({ fields: 'benchmarkOnly', surface: 'token', own: false })).toEqual({
      name: SHARED_EVENTS.LogbookFilterChanged,
      properties: { fields: 'benchmarkOnly', surface: 'token', own: false },
    });
  });

  it('pairs Logbook Sort Changed with the sort choice, the surface and the source', () => {
    expect(
      logbookSortChanged({
        preset: 'hardest',
        sortKey: 'grade',
        direction: 'desc',
        surface: 'capsule',
        own: true,
      }),
    ).toEqual({
      name: SHARED_EVENTS.LogbookSortChanged,
      properties: { preset: 'hardest', sortKey: 'grade', direction: 'desc', surface: 'capsule', own: true },
    });
  });

  // Privacy: a builder copies only its declared keys, so a caller that hands
  // it a wider object (the typed term, a grade) still sends nothing more.
  it('sends only the declared keys', () => {
    const widerSearch = { length: 5, own: true as const, term: 'crimp' };
    const widerFilter = { fields: 'minGrade', surface: 'rail' as const, own: true as const, minGrade: 12 };
    expect(Object.keys(logbookSearched(widerSearch).properties).sort()).toEqual(['length', 'own']);
    expect(Object.keys(logbookFilterChanged(widerFilter).properties).sort()).toEqual(['fields', 'own', 'surface']);
    const widerOpen = { source: 'deep_link' as const, own: false, userId: 'climber-1', month: '2026-12' };
    expect(Object.keys(logbookOpened(widerOpen).properties).sort()).toEqual(['own', 'source']);
    const widerSession = { source: 'header' as const, own: true, live: false, sessionId: 'session-1' };
    expect(Object.keys(logbookSessionOpened(widerSession).properties).sort()).toEqual(['live', 'own', 'source']);
  });

  it('pairs Logbook Session Opened with the row tapped, whose logbook and whether it was live', () => {
    expect(logbookSessionOpened({ source: 'summary', own: false, live: false })).toEqual({
      name: SHARED_EVENTS.LogbookSessionOpened,
      properties: { source: 'summary', own: false, live: false },
    });
    expect(SHARED_EVENTS.LogbookSessionOpened).toBe('Logbook Session Opened');
  });

  it('pairs the two note events with where, how the log went and how old it was', () => {
    const log = { surface: 'side_panel', result: 'flash', minutesSinceLog: 12 } as const;
    expect(logbookNotePromptSeen(log)).toEqual({ name: 'Logbook Note Prompt Seen', properties: log });
    expect(logbookNoteSaved({ ...log, edited: false })).toEqual({
      name: 'Logbook Note Saved',
      properties: { ...log, edited: false },
    });
  });

  it('pairs Climb Log Thread Opened with where it opened and whether the log has a note, and nothing about the log', () => {
    const wider = { surface: 'everyone' as const, hasNote: true, tickUuid: 'log-1', userId: 'climber-1' };
    expect(climbLogThreadOpened(wider)).toEqual({
      name: 'Climb Log Thread Opened',
      properties: { surface: 'everyone', hasNote: true },
    });
  });

  it('never carries the note or the climb', () => {
    const wider = {
      surface: 'player_card' as const,
      result: 'send' as const,
      minutesSinceLog: 0,
      edited: true,
      comment: 'Left heel, then go.',
      climbUuid: 'climb-1',
    };
    expect(Object.keys(logbookNotePromptSeen(wider).properties).sort()).toEqual([
      'minutesSinceLog',
      'result',
      'surface',
    ]);
    expect(Object.keys(logbookNoteSaved(wider).properties).sort()).toEqual([
      'edited',
      'minutesSinceLog',
      'result',
      'surface',
    ]);
  });
});
