import { parseTickTime, tickTimeMs } from './format-tick-time';
import type { LogbookEntry } from './types';

/**
 * The climber's whole history on ONE climb, shaped for the play drawer's
 * Logbook card: a one-line verdict, the totals behind the line under it, then
 * one section per angle holding that angle's days, each with its own logs.
 *
 * A session is a distinct LOCAL calendar day, the same convention
 * `deriveAngleLifetimeStats` uses.
 */
export type LedgerStatus = 'flash' | 'send' | 'attempt';

export type LedgerSession<T> = {
  /** Local `YYYY-MM-DD`. */
  dayKey: string;
  /** Newest first. */
  entries: T[];
  totalTries: number;
};

export type LedgerAngleSection<T> = {
  angle: number;
  totalTries: number;
  sessionCount: number;
  sendCount: number;
  /**
   * The first send at this angle. `sessionNumber` is which distinct day it fell
   * on, counting days at this angle from 1. There is deliberately no cumulative
   * try ordinal: an attempt row and a send row logged the same day can both
   * carry the tries that led up to the send, so summing them double counts.
   */
  firstSend: { sessionNumber: number; flash: boolean; climbedAt: string } | null;
  /** Newest first. */
  sessions: LedgerSession<T>[];
};

export type ClimbVerdict =
  | { kind: 'untried' }
  | { kind: 'flash' | 'send' | 'attempt'; angle: number; climbedAt: string };

export type LedgerTotals = {
  /** `angle` when the board's angle has logs and the numbers cover it alone. */
  scope: 'angle' | 'all';
  tries: number;
  sessions: number;
  sends: number;
  personalGrade: number | null;
};

/** Which way round the climb is set: as drawn, or flipped left to right. */
export type ClimbDirection = 'original' | 'mirror';

/**
 * One direction's best result: flash beats send beats attempt. `climbedAt` is
 * when that result happened: the flash itself, else the newest send, else the
 * newest try.
 */
export type DirectionResult = { status: LedgerStatus; climbedAt: string };

export type DirectionStatuses = {
  original: DirectionResult | null;
  mirror: DirectionResult | null;
};

/** Both directions at the verdict's angle, and the one the board shows now. */
export type LedgerDirections = DirectionStatuses & {
  angle: number;
  shown: ClimbDirection;
};

export type ClimbLedger<T> = {
  verdict: ClimbVerdict;
  totals: LedgerTotals;
  /** The board's angle first when it has logs, then the rest steepest first. */
  angles: LedgerAngleSection<T>[];
  /** Present only when the caller passed `isMirror`: a board that can mirror. */
  directions?: LedgerDirections;
};

export type DeriveClimbLedgerOptions<T> = {
  currentAngle: number;
  /**
   * The ONLY source of an entry's status. Callers whose entries can arrive
   * without a `status` (the mobile logbook also carries `is_ascent`) pass their
   * own normaliser so the ledger and the rows under it can never disagree.
   */
  statusOf?: (entry: T) => LedgerStatus;
  /**
   * Given on boards that can mirror. The ledger then also says how the climber
   * stands on each direction at the verdict's angle (`directions`).
   */
  isMirror?: (entry: T) => boolean;
  /** The direction the board shows now. Defaults to `original`. */
  shownDirection?: ClimbDirection;
};

type DirectionTally = {
  sendCount: number;
  newestSend: DirectionResult | null;
  newestAttemptAt: string | null;
};

function emptyTally(): DirectionTally {
  return { sendCount: 0, newestSend: null, newestAttemptAt: null };
}

function addToTally(tally: DirectionTally, status: LedgerStatus, climbedAt: string): void {
  if (status === 'attempt') {
    if (!tally.newestAttemptAt || tickTimeMs(climbedAt) > tickTimeMs(tally.newestAttemptAt)) {
      tally.newestAttemptAt = climbedAt;
    }
    return;
  }
  tally.sendCount += 1;
  if (!tally.newestSend || tickTimeMs(climbedAt) > tickTimeMs(tally.newestSend.climbedAt)) {
    tally.newestSend = { status, climbedAt };
  }
}

// The same rule as `sendVerdict`: quote the newest send, and call it a flash
// only when that flash is the direction's one send. A flash in March and a
// repeat yesterday reads "sent yesterday", as it does on a board without a mirror.
function tallyResult(tally: DirectionTally): DirectionResult | null {
  const { newestSend } = tally;
  if (newestSend) {
    const status = tally.sendCount === 1 && newestSend.status === 'flash' ? 'flash' : 'send';
    return { status, climbedAt: newestSend.climbedAt };
  }
  return tally.newestAttemptAt ? { status: 'attempt', climbedAt: tally.newestAttemptAt } : null;
}

/**
 * Where each direction stands over `entries`. Pass entries already narrowed to
 * one angle. One pass, no sorting.
 */
export function deriveDirectionStatuses<T extends Pick<LogbookEntry, 'climbed_at'>>(
  entries: readonly T[],
  options: { isMirror: (entry: T) => boolean; statusOf: (entry: T) => LedgerStatus },
): DirectionStatuses {
  const original = emptyTally();
  const mirror = emptyTally();
  for (const entry of entries) {
    addToTally(options.isMirror(entry) ? mirror : original, options.statusOf(entry), entry.climbed_at);
  }
  return { original: tallyResult(original), mirror: tallyResult(mirror) };
}

function defaultStatusOf(entry: LogbookEntry): LedgerStatus {
  return entry.status ?? 'attempt';
}

function isSent(status: LedgerStatus): boolean {
  return status === 'flash' || status === 'send';
}

// A flash is one try whatever the row's `tries` says. Imported ticks can carry
// zero tries: floor at 1.
function triesOf(status: LedgerStatus, tries: number): number {
  return status === 'flash' ? 1 : Math.max(1, tries);
}

type Resolved<T> = { entry: T; status: LedgerStatus; tries: number; timeMs: number; dayKey: string };

function buildSession<T>(dayKey: string, chronological: Resolved<T>[]): LedgerSession<T> {
  return {
    dayKey,
    entries: chronological.map((resolved) => resolved.entry).reverse(),
    totalTries: chronological.reduce((sum, resolved) => sum + resolved.tries, 0),
  };
}

/** Difficulty of the newest send that has one, else of the newest entry that has one. */
function personalGradeOf<T extends LogbookEntry>(chronological: Resolved<T>[]): number | null {
  let fallback: number | null = null;
  for (let index = chronological.length - 1; index >= 0; index -= 1) {
    const { entry, status } = chronological[index];
    if (entry.difficulty == null) {
      continue;
    }
    if (isSent(status)) {
      return entry.difficulty;
    }
    fallback ??= entry.difficulty;
  }
  return fallback;
}

function sendVerdict<T extends LogbookEntry>(angle: number, chronological: Resolved<T>[]): ClimbVerdict | null {
  const sends = chronological.filter((resolved) => isSent(resolved.status));
  const newest = sends.at(-1);
  if (!newest) {
    return null;
  }
  // Quote the newest send. A flash last year then a repeat today reads "sent
  // today"; the flash still shows in that angle's header.
  const kind = sends.length === 1 && newest.status === 'flash' ? 'flash' : 'send';
  return { kind, angle, climbedAt: newest.entry.climbed_at };
}

export function deriveClimbLedger<T extends LogbookEntry>(
  entries: readonly T[],
  options: DeriveClimbLedgerOptions<T>,
): ClimbLedger<T> {
  const { currentAngle, statusOf = defaultStatusOf, isMirror, shownDirection = 'original' } = options;

  const chronological: Resolved<T>[] = entries
    .map((entry) => {
      const status = statusOf(entry);
      return {
        entry,
        status,
        tries: triesOf(status, entry.tries),
        timeMs: tickTimeMs(entry.climbed_at),
        dayKey: parseTickTime(entry.climbed_at).format('YYYY-MM-DD'),
      };
    })
    .sort((left, right) => left.timeMs - right.timeMs);

  const byAngle = new Map<number, Resolved<T>[]>();
  for (const resolved of chronological) {
    const bucket = byAngle.get(resolved.entry.angle);
    if (bucket) {
      bucket.push(resolved);
    } else {
      byAngle.set(resolved.entry.angle, [resolved]);
    }
  }

  const sections = new Map<number, LedgerAngleSection<T>>();
  for (const [angle, angleEntries] of byAngle) {
    // Map insertion order is first-seen, and `angleEntries` is oldest first, so
    // the keys come out as this angle's sessions in order.
    const byDay = new Map<string, Resolved<T>[]>();
    for (const resolved of angleEntries) {
      const day = byDay.get(resolved.dayKey);
      if (day) {
        day.push(resolved);
      } else {
        byDay.set(resolved.dayKey, [resolved]);
      }
    }
    const dayKeys = Array.from(byDay.keys());
    const firstSent = angleEntries.find((resolved) => isSent(resolved.status));
    sections.set(angle, {
      angle,
      totalTries: angleEntries.reduce((sum, resolved) => sum + resolved.tries, 0),
      sessionCount: dayKeys.length,
      sendCount: angleEntries.reduce((count, resolved) => (isSent(resolved.status) ? count + 1 : count), 0),
      firstSend: firstSent
        ? {
            sessionNumber: dayKeys.indexOf(firstSent.dayKey) + 1,
            flash: firstSent.status === 'flash',
            climbedAt: firstSent.entry.climbed_at,
          }
        : null,
      sessions: dayKeys.map((dayKey) => buildSession(dayKey, byDay.get(dayKey) ?? [])).reverse(),
    });
  }

  const currentSection = sections.get(currentAngle);
  const otherSections = Array.from(sections.values())
    .filter((section) => section.angle !== currentAngle)
    .sort((left, right) => right.angle - left.angle);
  const angles = currentSection ? [currentSection, ...otherSections] : otherSections;

  const currentEntries = byAngle.get(currentAngle);
  const totals: LedgerTotals =
    currentSection && currentEntries
      ? {
          scope: 'angle',
          tries: currentSection.totalTries,
          sessions: currentSection.sessionCount,
          sends: currentSection.sendCount,
          personalGrade: personalGradeOf(currentEntries),
        }
      : {
          scope: 'all',
          tries: chronological.reduce((sum, resolved) => sum + resolved.tries, 0),
          // One day at two angles is still one session.
          sessions: new Set(chronological.map((resolved) => resolved.dayKey)).size,
          sends: chronological.reduce((count, resolved) => (isSent(resolved.status) ? count + 1 : count), 0),
          personalGrade: personalGradeOf(chronological),
        };

  const verdict = deriveVerdict(currentAngle, currentEntries, otherSections, byAngle, chronological);
  const ledger: ClimbLedger<T> = { verdict, totals, angles };
  if (isMirror) {
    const directionAngle = verdict.kind === 'untried' ? currentAngle : verdict.angle;
    const angleEntries = (byAngle.get(directionAngle) ?? []).map((resolved) => resolved.entry);
    ledger.directions = {
      angle: directionAngle,
      shown: shownDirection,
      ...deriveDirectionStatuses(angleEntries, { isMirror, statusOf }),
    };
  }
  return ledger;
}

// Lead with the angle the board is at: a send there, else the last try there.
// Only when the climber has never been on it at this angle does another angle
// speak, steepest send first.
function deriveVerdict<T extends LogbookEntry>(
  currentAngle: number,
  currentEntries: Resolved<T>[] | undefined,
  otherSectionsSteepestFirst: LedgerAngleSection<T>[],
  byAngle: Map<number, Resolved<T>[]>,
  chronological: Resolved<T>[],
): ClimbVerdict {
  if (currentEntries) {
    const sent = sendVerdict(currentAngle, currentEntries);
    if (sent) {
      return sent;
    }
    const newest = currentEntries.at(-1);
    if (newest) {
      return { kind: 'attempt', angle: currentAngle, climbedAt: newest.entry.climbed_at };
    }
  }
  for (const section of otherSectionsSteepestFirst) {
    if (section.sendCount === 0) {
      continue;
    }
    const sent = sendVerdict(section.angle, byAngle.get(section.angle) ?? []);
    if (sent) {
      return sent;
    }
  }
  const newest = chronological.at(-1);
  if (newest) {
    return { kind: 'attempt', angle: newest.entry.angle, climbedAt: newest.entry.climbed_at };
  }
  return { kind: 'untried' };
}
