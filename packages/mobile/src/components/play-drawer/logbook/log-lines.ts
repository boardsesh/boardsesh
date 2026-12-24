import type { TFunction } from 'i18next';
import type { LogbookEntry } from '@boardsesh/board-react';
import { parseTickTime, type ClimbLedger, type LedgerDirections, type LedgerStatus } from '@boardsesh/profile-stats';
import { formatLedgerDate, formatLedgerDayLabel, type LedgerDayKeys } from './day-label';
import { hiddenSend, logStatus, logTries, noteStarters, type NoteStarterId, type SentVerdict } from './logbook-note';
import type { AscentStatusValue } from '../../../lib/ascent-status-utils';

// The sentences the Logbook card and its note composer print about a log and its note.

type SessionT = TFunction<'session'>;

/** How a log went: "Flash", "Sent in 3", "5 tries, no send". */
export function formatLogResult(entry: Pick<LogbookEntry, 'status' | 'is_ascent' | 'tries'>, t: SessionT): string {
  switch (logStatus(entry)) {
    case 'flash':
      return t('mobile.logbook.entryFlash');
    case 'send':
      return t('mobile.logbook.entrySentIn', { count: logTries(entry) });
    default:
      return t('mobile.logbook.entryNoSend', { count: logTries(entry) });
  }
}

/**
 * The card's headline over its quiet line. Every such line names a send, so a
 * try above it is only counted: "5 tries, no send" would deny the line below.
 */
export function formatLogHeadline(
  entry: Pick<LogbookEntry, 'status' | 'is_ascent' | 'tries'>,
  story: string | null,
  t: SessionT,
): string {
  if (story !== null && logStatus(entry) === 'attempt') {
    return t('mobile.logbook.tries', { count: logTries(entry) });
  }
  return formatLogResult(entry, t);
}

/**
 * The climb in a sheet's top bar: the note composer, the Everyone list, a log's
 * thread. The grade leads, so a long name is what gets cut, never the grade.
 */
export function formatClimbSubtitle(climbName: string, grade: string | null): string {
  return grade ? `${grade} · ${climbName}` : climbName;
}

/** What to ask about a log, by how it went. */
export function formatNoteQuestion(status: AscentStatusValue, t: SessionT): string {
  switch (status) {
    case 'flash':
      return t('mobile.logbook.note.questionFlash');
    case 'send':
      return t('mobile.logbook.note.questionSend');
    case 'attempt':
      return t('mobile.logbook.note.questionAttempt');
  }
}

export type NoteStarter = {
  id: NoteStarterId;
  /** The words it puts in the field, trailing space included. */
  text: string;
};

function starterWords(id: NoteStarterId, grade: string | null, t: SessionT): string {
  switch (id) {
    case 'crux':
      return t('mobile.logbook.note.starterCrux');
    case 'reachy':
      return t('mobile.logbook.note.starterReachy');
    case 'soft':
      return t('mobile.logbook.note.starterSoft', { grade });
    case 'nextTime':
      return t('mobile.logbook.note.starterNextTime');
  }
}

/** The starters under the composer's field, for a climb of this grade. */
export function formatNoteStarters(grade: string | null, t: SessionT): NoteStarter[] {
  return noteStarters(grade).map((id) => ({ id, text: starterWords(id, grade, t) }));
}

export type NoteAudience = 'public' | 'followers' | 'only_me';

/** Who can read the note. Null while it is not known: no line beats a guess. */
export function formatNoteAudience(audience: NoteAudience | null | undefined, t: SessionT): string | null {
  switch (audience) {
    case 'public':
      return t('mobile.logbook.note.audiencePublic');
    case 'followers':
      return t('mobile.logbook.note.audienceFollowers');
    case 'only_me':
      return t('mobile.logbook.note.audienceOnlyMe');
    default:
      return null;
  }
}

/** Where and when a log was: "40° · Today", "40° · Thu 29 Oct". */
export function formatLogPlace(
  entry: Pick<LogbookEntry, 'angle' | 'climbed_at'>,
  dayKeys: LedgerDayKeys,
  t: SessionT,
): string {
  const day = formatLedgerDayLabel(parseTickTime(entry.climbed_at).format('YYYY-MM-DD'), {
    ...dayKeys,
    todayLabel: t('mobile.logbook.dayToday'),
    yesterdayLabel: t('mobile.logbook.dayYesterday'),
  });
  return `${entry.angle}° · ${day}`;
}

function isSentStatus(status: LedgerStatus | undefined): boolean {
  return status === 'flash' || status === 'send';
}

function formatWhen(climbedAt: string, { todayKey, yesterdayKey }: LedgerDayKeys, t: SessionT): string {
  const dayKey = parseTickTime(climbedAt).format('YYYY-MM-DD');
  if (dayKey === todayKey) {
    return t('mobile.logbook.whenToday');
  }
  if (dayKey === yesterdayKey) {
    return t('mobile.logbook.whenYesterday');
  }
  return t('mobile.logbook.whenOnDate', { date: formatLedgerDate(dayKey, todayKey) });
}

function formatSend(send: SentVerdict, dayKeys: LedgerDayKeys, t: SessionT): string {
  const when = formatWhen(send.climbedAt, dayKeys, t);
  return send.kind === 'flash'
    ? t('mobile.logbook.verdictFlash', { angle: send.angle, when })
    : t('mobile.logbook.verdictSend', { angle: send.angle, when });
}

/**
 * How both directions stand on a board that can mirror, led by the one on the
 * board now. Null when neither is sent at the ledger's angle: there is no split
 * to report.
 */
export function formatDirectionSplit(directions: LedgerDirections, dayKeys: LedgerDayKeys, t: SessionT): string | null {
  const mirrorShown = directions.shown === 'mirror';
  const shown = mirrorShown ? directions.mirror : directions.original;
  const other = mirrorShown ? directions.original : directions.mirror;
  const { angle } = directions;

  if (shown && isSentStatus(shown.status) && other && isSentStatus(other.status)) {
    return t('mobile.logbook.verdictBothWays', { angle });
  }
  if (shown && isSentStatus(shown.status)) {
    const kind = shown.status === 'flash' ? 'flash' : 'send';
    const lead = formatSend({ kind, angle, climbedAt: shown.climbedAt }, dayKeys, t);
    const tail = mirrorShown ? t('mobile.logbook.otherOriginalNotSent') : t('mobile.logbook.otherMirrorNotSent');
    return t('mobile.logbook.verdictWithOther', { lead, tail });
  }
  if (other && isSentStatus(other.status)) {
    const when = formatWhen(other.climbedAt, dayKeys, t);
    const lead = mirrorShown ? t('mobile.logbook.shownMirrorNotSent') : t('mobile.logbook.shownOriginalNotSent');
    const otherFlashed = other.status === 'flash';
    let tail: string;
    if (mirrorShown) {
      tail = otherFlashed
        ? t('mobile.logbook.otherOriginalFlashed', { angle, when })
        : t('mobile.logbook.otherOriginalSent', { angle, when });
    } else {
      tail = otherFlashed
        ? t('mobile.logbook.otherMirrorFlashed', { angle, when })
        : t('mobile.logbook.otherMirrorSent', { angle, when });
    }
    return t('mobile.logbook.verdictWithOther', { lead, tail });
  }
  return null;
}

/**
 * The one quiet line under the newest log, when that log alone would hide the
 * bigger story: how the original and the mirror stand, or a send that came
 * before the try on top. Null when the newest log says it all.
 */
export function formatStoryLine(
  ledger: ClimbLedger<LogbookEntry>,
  newest: LogbookEntry,
  dayKeys: LedgerDayKeys,
  t: SessionT,
): string | null {
  const split = ledger.directions ? formatDirectionSplit(ledger.directions, dayKeys, t) : null;
  if (split) {
    return split;
  }
  const send = hiddenSend(ledger, newest);
  return send ? formatSend(send, dayKeys, t) : null;
}
