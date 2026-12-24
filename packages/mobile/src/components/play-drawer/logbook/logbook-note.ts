import { compareNewestFirst, tickTimeMs, type ClimbLedger, type LogRecency } from '@boardsesh/profile-stats';
import type { LogbookEntry } from '@boardsesh/board-react';
import { normalizeAscentStatus, type AscentStatusValue } from '../../../lib/ascent-status-utils';

// The choices behind the Logbook card's newest log and its note: which log
// leads, whether its note is missing, which starters to offer and which line to
// keep under it. No React and no strings (`log-lines.ts` has those), so the card,
// the composer and the full logbook decide the same way.

/** The server's limit on a log's comment (packages/backend/src/validation/schemas/ticks.ts). */
export const NOTE_MAX_LENGTH = 2000;

/** The uuid prefix `useSaveTick` gives a row the server has not answered for yet. */
const OPTIMISTIC_UUID_PREFIX = 'temp-';

export function logStatus(entry: Pick<LogbookEntry, 'status' | 'is_ascent' | 'tries'>): AscentStatusValue {
  return normalizeAscentStatus({ status: entry.status, isAscent: entry.is_ascent, tries: entry.tries });
}

/** Imported ticks can carry zero tries; a logged row is always at least one. */
export function logTries(entry: Pick<LogbookEntry, 'tries'>): number {
  return Math.max(1, entry.tries);
}

export type NewestLog = {
  entry: LogbookEntry;
  /** Every log on the climb, all angles together. */
  count: number;
};

/**
 * The climber's newest log on the climb, whatever angle it was at. Logs saved in
 * the same minute share a time: `compareNewestFirst` picks between them, as it
 * does for the order of the full logbook, so both name the same log.
 */
export function newestLog(ledger: Pick<ClimbLedger<LogbookEntry>, 'angles'>): NewestLog | null {
  let newest: LogbookEntry | null = null;
  let newestRecency: LogRecency | null = null;
  let count = 0;
  for (const section of ledger.angles) {
    for (const day of section.days) {
      count += day.entries.length;
      for (const entry of day.entries) {
        const recency = {
          timeMs: tickTimeMs(entry.climbed_at),
          sent: logStatus(entry) !== 'attempt',
          angle: section.angle,
        };
        if (newestRecency === null || compareNewestFirst(recency, newestRecency) < 0) {
          newest = entry;
          newestRecency = recency;
        }
      }
    }
  }
  return newest ? { entry: newest, count } : null;
}

/** The note as the climber wrote it, or null when there is none worth showing. */
export function noteText(entry: Pick<LogbookEntry, 'comment'>): string | null {
  // Synced rows come from other sources than our own form, so a null comment is possible.
  const comment = (entry.comment ?? '').trim();
  return comment.length > 0 ? comment : null;
}

/**
 * A log the server has not named yet cannot be edited: there is no uuid to send.
 * It takes its real uuid a moment later, and its note then becomes editable.
 */
export function canWriteNote(entry: Pick<LogbookEntry, 'uuid'>): boolean {
  return !entry.uuid.startsWith(OPTIMISTIC_UUID_PREFIX);
}

/** The gap: a log that can take a note and has none. */
export function isNoteMissing(entry: Pick<LogbookEntry, 'uuid' | 'comment'>): boolean {
  return canWriteNote(entry) && noteText(entry) === null;
}

export type NoteStarterId = 'crux' | 'reachy' | 'soft' | 'nextTime';

/** The starters on offer, in order. "Soft for V5" needs the grade it names. */
export function noteStarters(grade: string | null): readonly NoteStarterId[] {
  return grade ? ['crux', 'reachy', 'soft', 'nextTime'] : ['crux', 'reachy', 'nextTime'];
}

export function clampNote(text: string): string {
  return text.slice(0, NOTE_MAX_LENGTH);
}

/** Puts a starter after what is already written, one space apart. */
export function insertStarter(text: string, starter: string): string {
  const written = text.trimEnd();
  const lineBreak = text.slice(written.length).includes('\n');
  if (written.length === 0 || lineBreak) {
    return clampNote(text + starter);
  }
  return clampNote(`${written} ${starter}`);
}

/** Whether saving would change anything. Spaces round the ends never do. */
export function isNoteChanged(text: string, entry: Pick<LogbookEntry, 'comment'>): boolean {
  return text.trim() !== (noteText(entry) ?? '');
}

/** Whole minutes between the log and `nowMs`. A log dated ahead of the phone's clock reads as zero. */
export function minutesSinceLog(entry: Pick<LogbookEntry, 'climbed_at'>, nowMs: number): number {
  const elapsed = Math.floor((nowMs - tickTimeMs(entry.climbed_at)) / 60_000);
  return Number.isFinite(elapsed) ? Math.max(0, elapsed) : 0;
}

/** A send worth a line of its own: which kind, where and when. */
export type SentVerdict = { kind: 'flash' | 'send'; angle: number; climbedAt: string };

/**
 * The send the newest log hides: that log is a try, but the climb went before.
 * The verdict's own send when its angle has one, else the newest send at any
 * other angle. Null when the newest log is itself a send, or nothing has gone.
 */
export function hiddenSend(ledger: ClimbLedger<LogbookEntry>, newest: LogbookEntry): SentVerdict | null {
  if (logStatus(newest) !== 'attempt') {
    return null;
  }
  const { verdict } = ledger;
  if (verdict.kind === 'flash' || verdict.kind === 'send') {
    return { kind: verdict.kind, angle: verdict.angle, climbedAt: verdict.climbedAt };
  }
  let send: SentVerdict | null = null;
  for (const section of ledger.angles) {
    for (const day of section.days) {
      for (const entry of day.entries) {
        const status = logStatus(entry);
        if (status === 'attempt' || (send && tickTimeMs(send.climbedAt) >= tickTimeMs(entry.climbed_at))) {
          continue;
        }
        // The verdict's rule: a flash is only the headline while it is the one send there.
        const kind = status === 'flash' && section.sendCount === 1 ? 'flash' : 'send';
        send = { kind, angle: section.angle, climbedAt: entry.climbed_at };
      }
    }
  }
  return send;
}
