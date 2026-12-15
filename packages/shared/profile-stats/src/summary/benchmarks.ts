import { getBoardCapabilities } from '@boardsesh/board-config';
import {
  benchmarkEntryOf,
  benchmarkFitsBoard,
  benchmarkKeyOf,
  benchmarkLayoutKeyOf,
  benchmarkSetupEntries,
  benchmarkSetupKeyOf,
  indexBenchmarkList,
  parseSendMs,
  type BenchmarkBoardFit,
  type BenchmarkListEntry,
  type BenchmarkSendFact,
  type BenchmarkSetupRef,
} from './benchmark-catalogue';
import { benchmarkTotals, closestBenchmarkGrade, type BenchmarkGradeRow } from './benchmark-grades';
import { compareCodePoints } from './facts';
import { createLocalCalendar, tickLocalDate, yearOf } from './month-bucket';

// Benchmark completion for the Profile (epic #8682): how many of a board's
// benchmarks (Verified climbs on Kilter) the climber has sent, per grade, on
// one board, layout and angle. Cumulative: every send ever counts, whatever
// period the Profile shows; the period only picks the recap's "first sent"
// numbers. See docs/data/benchmark-completion.md for the denominator rules.

/** The recap's window: one local month or one local year. */
export type BenchmarkPeriod = { kind: 'month'; month: string } | { kind: 'year'; year: number };

/** One board, layout and angle the climber has a benchmark send on, with its counts. */
export type ProfileBenchmarkSetup = BenchmarkSetupRef & {
  /** The board's own word for its list: `verified` on Kilter, `benchmark` elsewhere. */
  benchmarkTerm: 'benchmark' | 'verified';
  /** The size counted for (the climber's most used wall on the layout), or null when none is known. */
  sizeId: number | null;
  /** The hold sets counted for, or null when no wall is known. */
  setIds: number[] | null;
  done: number;
  total: number;
  /** Benchmarks of this setup first sent in the requested period; 0 without one. */
  firstSendsInPeriod: number;
  /**
   * Difficulty ids of this setup's grades completed in the requested period
   * (`completedOn` inside it), easiest first; empty without one.
   */
  completedGradesInPeriod: number[];
};

/** A benchmark the climber first sent in the period, for the recap's board art. */
export type ProfileBenchmarkExample = BenchmarkSetupRef & {
  climbUuid: string;
  /** The list's grade. */
  difficulty: number;
  /** How the first send went. */
  status: 'flash' | 'send';
  /** The first send's `climbedAt`, as the producer gave it. */
  climbedAt: string;
  /** Local date of the first send, `YYYY-MM-DD`. */
  date: string;
  /** The wall the first send was logged on, when known. */
  boardId: number | null;
};

/**
 * What happened in the period across the whole scope (`setups`), whichever
 * setup the grades describe: the setup picker does not change what the climber
 * did that month. Only `completedGrades` is per setup, because difficulty ids
 * from two lists are two different grades.
 */
export type ProfileBenchmarkPeriodSummary = {
  /** `YYYY-MM` for a month period. */
  month: string | null;
  /** The year for a year period. */
  year: number | null;
  /** Benchmarks first sent in the period on every setup in scope: the sum of `setups[].firstSendsInPeriod`. */
  firstSends: number;
  /**
   * Up to three of them from any setup in scope: hardest first (difficulty ids
   * share one ladder across boards), then the latest first send, then the climb
   * uuid, board and angle.
   */
  examples: ProfileBenchmarkExample[];
  /** The answered setup's `completedGradesInPeriod`; empty when no setup is answered. */
  completedGrades: number[];
};

export type ProfileBenchmarks = {
  /** The setup the grades describe: the one asked for, else the one with the most benchmark sends. */
  setup: ProfileBenchmarkSetup | null;
  /** Every setup in scope with at least one benchmark send: most sends first. */
  setups: ProfileBenchmarkSetup[];
  /** The setup's grades with at least one benchmark, easiest first. */
  grades: BenchmarkGradeRow[];
  overall: { done: number; total: number };
  /** `closestBenchmarkGrade(grades)`, on the difficulty-id scale. */
  closest: BenchmarkGradeRow | null;
  /** Null without a period; with one, never null, even when nothing is in scope. */
  period: ProfileBenchmarkPeriodSummary | null;
  timeZone: string;
};

export type BuildProfileBenchmarksInput = {
  /** Each board's current list, by board type. A board without one has no entry. */
  lists: ReadonlyMap<string, readonly BenchmarkListEntry[]>;
  /** First sends; repeats and attempts may be passed and are ignored. */
  sends: readonly BenchmarkSendFact[];
  /** The wall each layout is counted for, by `benchmarkLayoutKeyOf`. A layout with none counts every size and set. */
  fits: ReadonlyMap<string, BenchmarkBoardFit>;
  /** The Profile's board filter: which setups are listed and which one is the default. */
  scope: { boardType: string | null; layoutId: number | null };
  /** One setup asked for by name; null for the default. */
  setup: BenchmarkSetupRef | null;
  period: BenchmarkPeriod | null;
  timeZone?: string | null;
};

const EXAMPLE_LIMIT = 3;
const EMPTY_TOTALS = { done: 0, total: 0 };

type PreparedSend = { send: BenchmarkSendFact; entry: BenchmarkListEntry; epochMs: number; date: string };

/** First sends of current benchmarks only, one per board, climb and angle: the earliest, the uuid breaking a tie. */
function prepareSends(input: BuildProfileBenchmarksInput, timeZone: string): Map<string, PreparedSend> {
  const calendar = createLocalCalendar(timeZone);
  const firsts = new Map<string, PreparedSend>();
  for (const send of input.sends) {
    if (send.status !== 'flash' && send.status !== 'send') {
      continue;
    }
    const list = input.lists.get(send.boardType);
    const entry = list ? benchmarkEntryOf(indexBenchmarkList(list), send.climbUuid, send.angle) : undefined;
    const epochMs = parseSendMs(send.climbedAt);
    if (!entry || epochMs === Number.NEGATIVE_INFINITY) {
      continue;
    }
    const key = benchmarkKeyOf(send.boardType, send.climbUuid, send.angle);
    const current = firsts.get(key);
    if (
      current &&
      (current.epochMs < epochMs ||
        (current.epochMs === epochMs && compareCodePoints(current.send.uuid, send.uuid) <= 0))
    ) {
      continue;
    }
    firsts.set(key, { send, entry, epochMs, date: tickLocalDate(send, epochMs, calendar) });
  }
  return firsts;
}

/** Whether a local date (`YYYY-MM-DD`) falls in the recap's month or year. Never without a period. */
export function isDateInBenchmarkPeriod(date: string, period: BenchmarkPeriod | null): boolean {
  if (!period) {
    return false;
  }
  return period.kind === 'month' ? date.startsWith(`${period.month}-`) : yearOf(date) === period.year;
}

type SetupCount = {
  setup: ProfileBenchmarkSetup;
  /** Every benchmark counted: the ones that fit the wall plus the ones sent anywhere. */
  entries: BenchmarkListEntry[];
  sent: PreparedSend[];
  /** The first sends inside the requested period; empty without one. */
  sentInPeriod: PreparedSend[];
  /** The grade rows, when the period needed them; built on demand otherwise. */
  grades: BenchmarkGradeRow[] | null;
  latestMs: number;
};

function gradeRowsOf(entries: readonly BenchmarkListEntry[], sent: readonly PreparedSend[]): BenchmarkGradeRow[] {
  const sentDates = new Map(sent.map((prepared) => [prepared.entry.climbUuid, prepared.date]));
  const rows = new Map<number, { row: BenchmarkGradeRow; latest: string }>();
  for (const entry of entries) {
    const slot = rows.get(entry.difficulty) ?? {
      row: { difficulty: entry.difficulty, done: 0, total: 0, completedOn: null },
      latest: '',
    };
    slot.row.total += 1;
    const sentOn = sentDates.get(entry.climbUuid);
    if (sentOn !== undefined) {
      slot.row.done += 1;
      slot.latest = sentOn > slot.latest ? sentOn : slot.latest;
    }
    rows.set(entry.difficulty, slot);
  }
  return [...rows.values()]
    .map(({ row, latest }) => ({ ...row, completedOn: row.done === row.total ? latest : null }))
    .sort((left, right) => left.difficulty - right.difficulty);
}

function completedGradesIn(grades: readonly BenchmarkGradeRow[], period: BenchmarkPeriod): number[] {
  return grades
    .filter((row) => row.completedOn !== null && isDateInBenchmarkPeriod(row.completedOn, period))
    .map((row) => row.difficulty);
}

/**
 * One setup's denominator: the list's benchmarks at this layout and angle that
 * fit the wall, plus every benchmark of it the climber sent (on another wall,
 * say), so `done` can never pass `total`.
 */
function countSetup(
  ref: BenchmarkSetupRef,
  sent: readonly PreparedSend[],
  input: BuildProfileBenchmarksInput,
): SetupCount | null {
  const list = input.lists.get(ref.boardType);
  if (!list) {
    return null;
  }
  const fit = input.fits.get(benchmarkLayoutKeyOf(ref.boardType, ref.layoutId)) ?? null;
  const counted = new Map<string, BenchmarkListEntry>();
  for (const entry of benchmarkSetupEntries(indexBenchmarkList(list), ref.layoutId, ref.angle)) {
    if (benchmarkFitsBoard(ref.boardType, entry, fit)) {
      counted.set(entry.climbUuid, entry);
    }
  }
  for (const { entry } of sent) {
    counted.set(entry.climbUuid, entry);
  }
  if (counted.size === 0) {
    return null;
  }
  const entries = [...counted.values()];
  const sentInPeriod = sent.filter((prepared) => isDateInBenchmarkPeriod(prepared.date, input.period));
  // A grade's completedOn is one of its first sends' dates, so a setup with no
  // first send in the period completed no grade in it and skips the rows.
  const grades = input.period && sentInPeriod.length > 0 ? gradeRowsOf(entries, sent) : null;
  return {
    setup: {
      ...ref,
      benchmarkTerm: getBoardCapabilities(ref.boardType).benchmarkTerm,
      sizeId: fit?.sizeId ?? null,
      setIds: fit?.setIds ? [...fit.setIds] : null,
      done: sent.length,
      total: counted.size,
      firstSendsInPeriod: sentInPeriod.length,
      completedGradesInPeriod: grades && input.period ? completedGradesIn(grades, input.period) : [],
    },
    entries,
    sent: [...sent],
    sentInPeriod,
    grades,
    latestMs: sent.reduce((latest, prepared) => Math.max(latest, prepared.epochMs), Number.NEGATIVE_INFINITY),
  };
}

/** Most benchmark sends first, then the setup sent on most recently, then board, layout and angle. */
function compareSetupCounts(left: SetupCount, right: SetupCount): number {
  return (
    right.setup.done - left.setup.done ||
    right.latestMs - left.latestMs ||
    compareCodePoints(left.setup.boardType, right.setup.boardType) ||
    left.setup.layoutId - right.setup.layoutId ||
    left.setup.angle - right.setup.angle
  );
}

/** Hardest first (one id ladder on every board), then the latest, then climb, board and angle. */
function compareExamples(left: PreparedSend, right: PreparedSend): number {
  return (
    right.entry.difficulty - left.entry.difficulty ||
    right.epochMs - left.epochMs ||
    compareCodePoints(left.entry.climbUuid, right.entry.climbUuid) ||
    compareCodePoints(left.send.boardType, right.send.boardType) ||
    left.entry.angle - right.entry.angle
  );
}

/**
 * The recap's numbers over every setup in scope. `firstSends` is the sum of
 * their `firstSendsInPeriod`; `completedGrades` is the answered setup's alone.
 */
function periodSummaryOf(
  counts: readonly SetupCount[],
  answered: SetupCount | null,
  period: BenchmarkPeriod,
): ProfileBenchmarkPeriodSummary {
  const firsts = counts.flatMap((count) => count.sentInPeriod).sort(compareExamples);
  const examples = firsts.slice(0, EXAMPLE_LIMIT).map(({ send, entry, date }) => ({
    boardType: send.boardType,
    layoutId: entry.layoutId,
    angle: entry.angle,
    climbUuid: entry.climbUuid,
    difficulty: entry.difficulty,
    status: send.status,
    climbedAt: send.climbedAt,
    date,
    boardId: send.boardId,
  }));
  return {
    month: period.kind === 'month' ? period.month : null,
    year: period.kind === 'year' ? period.year : null,
    firstSends: firsts.length,
    examples,
    completedGrades: answered ? [...answered.setup.completedGradesInPeriod] : [],
  };
}

/**
 * Benchmark completion for one climber: the setups they have benchmark sends
 * on, and for one of them every grade's done and total. Pure: the producer
 * reads the lists (cached, the same for everyone), the climber's visible first
 * sends and the fits of their walls.
 */
export function buildProfileBenchmarks(input: BuildProfileBenchmarksInput): ProfileBenchmarks {
  const timeZone = createLocalCalendar(input.timeZone).timeZone;
  const firsts = prepareSends(input, timeZone);

  const sentBySetup = new Map<string, { ref: BenchmarkSetupRef; sent: PreparedSend[] }>();
  for (const prepared of firsts.values()) {
    const ref = { boardType: prepared.send.boardType, layoutId: prepared.entry.layoutId, angle: prepared.entry.angle };
    const key = benchmarkSetupKeyOf(ref);
    const group = sentBySetup.get(key) ?? { ref, sent: [] };
    group.sent.push(prepared);
    sentBySetup.set(key, group);
  }

  const { boardType, layoutId } = input.scope;
  const counts = [...sentBySetup.values()]
    .filter(
      ({ ref }) =>
        boardType === null || (ref.boardType === boardType && (layoutId === null || ref.layoutId === layoutId)),
    )
    .flatMap(({ ref, sent }) => countSetup(ref, sent, input) ?? [])
    .sort(compareSetupCounts);

  const resolved = input.setup
    ? countSetup(input.setup, sentBySetup.get(benchmarkSetupKeyOf(input.setup))?.sent ?? [], input)
    : (counts[0] ?? null);
  // The period covers the scope's setups, whichever one is answered.
  const period = input.period ? periodSummaryOf(counts, resolved, input.period) : null;
  if (!resolved) {
    return {
      setup: null,
      setups: counts.map((count) => count.setup),
      grades: [],
      overall: EMPTY_TOTALS,
      closest: null,
      period,
      timeZone,
    };
  }
  const grades = resolved.grades ?? gradeRowsOf(resolved.entries, resolved.sent);
  return {
    setup: resolved.setup,
    setups: counts.map((count) => count.setup),
    grades,
    overall: benchmarkTotals(grades),
    closest: closestBenchmarkGrade(grades),
    period,
    timeZone,
  };
}
