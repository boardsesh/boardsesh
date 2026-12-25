import { describe, expect, it } from 'vitest';
import type { TFunction } from 'i18next';
import { deriveClimbLedger } from '@boardsesh/profile-stats';
import type { LogbookEntry } from '@boardsesh/board-react';
import {
  formatLogHeadline,
  formatLogPlace,
  formatLogResult,
  formatNoteAudience,
  formatNoteQuestion,
  formatClimbSubtitle,
  formatStoryLine,
} from '../log-lines';
import { logStatus, newestLog } from '../logbook-note';

const t = ((key: string, options?: Record<string, unknown>) =>
  options
    ? `${key}(${Object.entries(options)
        .map(([name, value]) => `${name}=${String(value)}`)
        .join(',')})`
    : key) as unknown as TFunction<'session'>;
const dayKeys = { todayKey: '2026-06-22', yesterdayKey: '2026-06-21' };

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

const attempt = (overrides: Partial<LogbookEntry> = {}) =>
  makeEntry({ uuid: 'try', status: 'attempt', is_ascent: false, climbed_at: '2026-06-22T09:00:00', ...overrides });

function storyOf(entries: LogbookEntry[]): string | null {
  const ledger = buildClimbLedger(entries, 40);
  const newest = newestLog(ledger);
  return newest ? formatStoryLine(ledger, newest.entry, dayKeys, t) : null;
}

describe('formatLogResult', () => {
  it('says how the log went, and never zero tries', () => {
    expect(formatLogResult(makeEntry({ status: 'flash' }), t)).toBe('mobile.logbook.entryFlash');
    expect(formatLogResult(makeEntry({ tries: 3 }), t)).toBe('mobile.logbook.entrySentIn(count=3)');
    expect(formatLogResult(attempt({ tries: 0 }), t)).toBe('mobile.logbook.entryNoSend(count=1)');
  });
});

describe('formatLogHeadline', () => {
  it('only counts a try that stands over a line about a send', () => {
    expect(formatLogHeadline(attempt({ tries: 5 }), 'Sent at 40° yesterday', t)).toBe('mobile.logbook.tries(count=5)');
    expect(formatLogHeadline(attempt({ tries: 5 }), null, t)).toBe('mobile.logbook.entryNoSend(count=5)');
    expect(formatLogHeadline(makeEntry({ tries: 3 }), 'Sent both ways', t)).toBe('mobile.logbook.entrySentIn(count=3)');
  });
});

describe('formatClimbSubtitle', () => {
  it('leads with the grade, so a long name cannot push it off the line', () => {
    expect(formatClimbSubtitle('Guessing Games', 'V5')).toBe('V5 · Guessing Games');
    expect(formatClimbSubtitle('Guessing Games', null)).toBe('Guessing Games');
  });
});

describe('formatLogPlace', () => {
  it('names the angle and the day', () => {
    expect(formatLogPlace(attempt(), dayKeys, t)).toBe('40° · mobile.logbook.dayToday');
  });
});

describe('formatNoteQuestion', () => {
  it('asks by how the log went', () => {
    expect(formatNoteQuestion('attempt', t)).toBe('mobile.logbook.note.questionAttempt');
    expect(formatNoteQuestion('send', t)).toBe('mobile.logbook.note.questionSend');
    expect(formatNoteQuestion('flash', t)).toBe('mobile.logbook.note.questionFlash');
  });
});

describe('formatNoteAudience', () => {
  it('names who can read it, and says nothing when that is not known', () => {
    expect(formatNoteAudience('public', t)).toBe('mobile.logbook.note.audiencePublic');
    expect(formatNoteAudience('followers', t)).toBe('mobile.logbook.note.audienceFollowers');
    expect(formatNoteAudience('only_me', t)).toBe('mobile.logbook.note.audienceOnlyMe');
    expect(formatNoteAudience(undefined, t)).toBeNull();
    expect(formatNoteAudience(null, t)).toBeNull();
  });
});

describe('formatStoryLine', () => {
  it('is quiet when the newest log tells it all', () => {
    expect(storyOf([makeEntry()])).toBeNull();
    expect(storyOf([attempt()])).toBeNull();
    expect(storyOf([attempt({ climbed_at: '2026-05-01T12:00:00' }), makeEntry()])).toBeNull();
  });

  it('keeps the send behind a later try, at this angle or another', () => {
    expect(storyOf([attempt(), makeEntry({ climbed_at: '2026-06-21T12:00:00' })])).toBe(
      'mobile.logbook.verdictSend(angle=40,when=mobile.logbook.whenYesterday)',
    );
    expect(storyOf([attempt(), makeEntry({ angle: 50, climbed_at: '2026-06-21T12:00:00' })])).toBe(
      'mobile.logbook.verdictSend(angle=50,when=mobile.logbook.whenYesterday)',
    );
  });

  it('calls it a flash only while that is the one send there', () => {
    const flash = makeEntry({ uuid: 'flash', status: 'flash', angle: 50, climbed_at: '2026-06-21T12:00:00' });
    expect(storyOf([attempt(), flash])).toContain('mobile.logbook.verdictFlash(angle=50');
    expect(storyOf([attempt(), flash, makeEntry({ angle: 50 })])).toContain('mobile.logbook.verdictSend(angle=50');
  });
});
