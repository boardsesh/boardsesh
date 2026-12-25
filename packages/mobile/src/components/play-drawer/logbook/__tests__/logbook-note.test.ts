import { describe, expect, it } from 'vitest';
import { deriveClimbLedger, deriveClimbTimeline } from '@boardsesh/profile-stats';
import type { LogbookEntry } from '@boardsesh/board-react';
import {
  NOTE_MAX_LENGTH,
  canWriteNote,
  clampNote,
  insertStarter,
  isNoteChanged,
  isNoteMissing,
  logStatus,
  minutesSinceLog,
  newestLog,
  noteStarters,
} from '../logbook-note';

const buildClimbLedger = (entries: LogbookEntry[], currentAngle: number) =>
  deriveClimbLedger(entries, { currentAngle, statusOf: logStatus });

function makeEntry(overrides: Partial<LogbookEntry> = {}): LogbookEntry {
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
    is_ascent: true,
    status: 'send',
    upvotes: 0,
    downvotes: 0,
    commentCount: 0,
    ...overrides,
  };
}

describe('newestLog', () => {
  it('counts every log and finds the newest at any angle', () => {
    const newest = makeEntry({ uuid: 'newest', angle: 25, climbed_at: '2026-06-03T12:00:00' });
    const ledger = buildClimbLedger(
      [makeEntry(), newest, makeEntry({ uuid: 'two', climbed_at: '2026-06-02T12:00:00' })],
      40,
    );
    expect(newestLog(ledger)).toEqual({ entry: newest, count: 3 });
  });

  it('puts the send over the tries logged in the same minute, in either order', () => {
    const tries = makeEntry({ uuid: 'tries', status: 'attempt', is_ascent: false });
    const send = makeEntry({ uuid: 'send' });
    expect(newestLog(buildClimbLedger([tries, send], 40))?.entry.uuid).toBe('send');
    expect(newestLog(buildClimbLedger([send, tries], 40))?.entry.uuid).toBe('send');
  });

  // The full logbook asks its question on this log, and has to find it on top.
  it.each([
    ['one angle', 40],
    ['two angles', 45],
  ])('names the log the full logbook puts first when two share a time, at %s', (_label, otherAngle) => {
    const first = makeEntry({ uuid: 'first', status: 'attempt', is_ascent: false });
    const second = makeEntry({ uuid: 'second', status: 'attempt', is_ascent: false, angle: otherAngle });
    const picked = [40, 45].flatMap((boardAngle) =>
      [
        [first, second],
        [second, first],
      ].map((entries) => {
        const ledger = buildClimbLedger(entries, boardAngle);
        const { days } = deriveClimbTimeline(ledger, { statusOf: logStatus, hasNote: () => false });
        const newest = newestLog(ledger)?.entry.uuid;
        expect(days[0]?.entries[0]?.uuid).toBe(newest);
        return newest;
      }),
    );
    if (otherAngle !== 40) {
      // The angle the board is set to does not decide it.
      expect(new Set(picked).size).toBe(1);
    }
  });

  it('has none for an untried climb', () => {
    expect(newestLog(buildClimbLedger([], 40))).toBeNull();
  });
});

describe('the gap', () => {
  it('is a saved log with no words on it, spaces included', () => {
    expect(isNoteMissing(makeEntry())).toBe(true);
    expect(isNoteMissing(makeEntry({ comment: '  \n' }))).toBe(true);
    expect(isNoteMissing(makeEntry({ comment: 'Heel first.' }))).toBe(false);
  });

  it('never stands on a row the server has not named yet', () => {
    expect(canWriteNote(makeEntry({ uuid: 'temp-1' }))).toBe(false);
    expect(isNoteMissing(makeEntry({ uuid: 'temp-1' }))).toBe(false);
  });
});

describe('writing', () => {
  it('drops the starter that needs a grade when there is none', () => {
    expect(noteStarters('V5')).toContain('soft');
    expect(noteStarters(null)).not.toContain('soft');
  });

  it('adds a starter after the words already there, one space apart', () => {
    expect(insertStarter('', 'Crux is ')).toBe('Crux is ');
    expect(insertStarter('Reachy.', 'Crux is ')).toBe('Reachy. Crux is ');
    expect(insertStarter('Reachy.  ', 'Crux is ')).toBe('Reachy. Crux is ');
    expect(insertStarter('Reachy.\n', 'Crux is ')).toBe('Reachy.\nCrux is ');
  });

  it('stops at the length the server takes', () => {
    expect(clampNote('a'.repeat(NOTE_MAX_LENGTH + 5))).toHaveLength(NOTE_MAX_LENGTH);
  });

  it('counts clearing a note as a change, and spaces round it as none', () => {
    const noted = makeEntry({ comment: 'Heel first.' });
    expect(isNoteChanged('', noted)).toBe(true);
    expect(isNoteChanged(' Heel first. ', noted)).toBe(false);
    expect(isNoteChanged('   ', makeEntry())).toBe(false);
  });
});

describe('minutesSinceLog', () => {
  it('reads the log as UTC and never goes below zero', () => {
    const now = Date.parse('2026-06-01T12:05:30Z');
    expect(minutesSinceLog(makeEntry(), now)).toBe(5);
    expect(minutesSinceLog(makeEntry({ climbed_at: '2026-06-01T13:00:00Z' }), now)).toBe(0);
    expect(minutesSinceLog(makeEntry({ climbed_at: 'not a date' }), now)).toBe(0);
  });
});
