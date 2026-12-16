import { getBoulderGradesForBoard, MOONBOARD_DIFFICULTY_IDS } from '@boardsesh/board-constants/boulder-grade-mapping';
import { benchmarkGradeLabeller, type GradeDisplayFormat } from '@boardsesh/play-view';
import { benchmarkSetupKeyOf, type BenchmarkSetupRef } from './benchmark-catalogue';
import { mergeBenchmarkGradeRows } from './benchmark-grades';
import { isDateInBenchmarkPeriod, type BenchmarkPeriod } from './benchmarks';

// The recap's benchmarks page (epic #8682): what the climber first sent off
// their boards' benchmark lists (Verified on Kilter) in the story's month or
// year. Volume and completion only: how many, which grades they finished, and
// three of the climbs. Never grade as progress. Reads one `profileBenchmarks`
// answer asked with the story's period; docs/data/benchmark-completion.md.

/** Completed grades the page names before "+N more". */
export const RECAP_BENCHMARK_GRADE_LINES = 3;

/** One setup as `profileBenchmarks` answers it: the fields the page reads. */
export type RecapBenchmarkSetupFacts = BenchmarkSetupRef & {
  benchmarkTerm: string;
  done: number;
  total: number;
  firstSendsInPeriod: number;
  completedGradesInPeriod: readonly number[];
};

/** One of the period's examples as `profileBenchmarks` answers it. */
export type RecapBenchmarkExampleFacts = BenchmarkSetupRef & {
  climbUuid: string;
  climbName?: string | null;
  difficulty: number;
  date: string;
  frames?: string | null;
  renderBoard?: { layoutId: number; sizeId: number; setIds: readonly number[] } | null;
};

/** A `profileBenchmarks` answer asked with a month or a year, structurally: the GraphQL result fits it. */
export type RecapBenchmarksFacts = {
  /** The answered setup: the one with the most benchmark sends, since the recap names none. */
  setup?: RecapBenchmarkSetupFacts | null;
  setups: readonly RecapBenchmarkSetupFacts[];
  /** The answered setup's grades, with the date each was completed. */
  grades: readonly { difficulty: number; done: number; total: number; completedOn?: string | null }[];
  period?: {
    month?: string | null;
    year?: number | null;
    firstSends: number;
    examples: readonly RecapBenchmarkExampleFacts[];
  } | null;
};

/** What a page builder needs to add the page: the answer (null when it never came) and the grade format. */
export type RecapBenchmarksInput = { facts: RecapBenchmarksFacts | null; gradeFormat: GradeDisplayFormat };

/** "Every V4 benchmark on Tension Mirror · 40°": one grade of one setup, finished in the period. */
export type RecapBenchmarkGradeLine = {
  setup: BenchmarkSetupRef;
  /** The setup's own word for its list, as the server sends it: `verified` on Kilter. */
  benchmarkTerm: string;
  /** The lowest difficulty id under the label. */
  difficulty: number;
  /** The grade as benchmark completion names it (`benchmarkGradeLabeller`): "V0" holds 4a to 4c, "V4+" is 6b+. */
  label: string;
};

/** A benchmark first sent in the period, with its board so a Tension climb in a Kilter month reads as one. */
export type RecapBenchmarkExample = BenchmarkSetupRef & {
  climbUuid: string;
  climbName: string | null;
  difficulty: number;
  /** The list's grade on the climb's own board, named the benchmark way. */
  label: string;
  date: string;
  /** What the board art needs; null when the server could not join it, and the words play alone. */
  art: { frames: string; layoutId: number; sizeId: number; setIds: number[] } | null;
};

export type RecapBenchmarks = {
  period: BenchmarkPeriod;
  /** Benchmarks first sent in the period over the story's scope. At least one. */
  firstSends: number;
  /** Board types with a first send in the period, each once: the term rule's input ("Verified" when all are Kilter). */
  boardTypes: string[];
  /** Up to RECAP_BENCHMARK_GRADE_LINES grades finished in the period. */
  gradeLines: RecapBenchmarkGradeLine[];
  /** Grades finished past the cap: "+N more". */
  moreGrades: number;
  /** Up to three of the period's first sends, hardest first, as the server picked them. */
  examples: RecapBenchmarkExample[];
  /** The setup with the most first sends in the period and its all-time counts: "114 of 260". */
  lead: { setup: BenchmarkSetupRef; benchmarkTerm: string; done: number; total: number } | null;
};

function periodMatches(facts: NonNullable<RecapBenchmarksFacts['period']>, period: BenchmarkPeriod): boolean {
  return period.kind === 'month' ? facts.month === period.month : facts.year === period.year;
}

const refOf = ({ boardType, layoutId, angle }: BenchmarkSetupRef): BenchmarkSetupRef => ({
  boardType,
  layoutId,
  angle,
});

/**
 * The answered setup's grades finished in the period, hardest first, exact: its rows carry the date
 * each id was completed, so a merged grade ("V1" is 5a and 5b) is finished on the later of its
 * parts' dates, and only once both are.
 */
function answeredSetupLines(
  setup: RecapBenchmarkSetupFacts,
  grades: RecapBenchmarksFacts['grades'],
  period: BenchmarkPeriod,
  gradeFormat: GradeDisplayFormat,
): RecapBenchmarkGradeLine[] {
  const rows = grades.map((grade) => ({ ...grade, completedOn: grade.completedOn ?? null }));
  const labelOf = benchmarkGradeLabeller(
    rows.map((row) => row.difficulty),
    gradeFormat,
    setup.boardType,
  );
  return mergeBenchmarkGradeRows(rows, labelOf)
    .filter((row) => row.completedOn !== null && isDateInBenchmarkPeriod(row.completedOn, period))
    .reverse()
    .map((row) => ({
      setup: refOf(setup),
      benchmarkTerm: setup.benchmarkTerm,
      difficulty: row.difficulty,
      label: row.label,
    }));
}

/**
 * Any other setup's grades finished in the period, hardest first, only where provably right. Its
 * answer holds the ids whose last benchmark was first sent in the period, not which ids its list
 * has. A grade that is one id in the climber's format is finished. A merged grade counts only when
 * every id of the board's scale reading that grade was finished in the period: one part finished
 * earlier, or missing from the list, cannot be told from one never finished, so it is left out.
 */
function otherSetupLines(setup: RecapBenchmarkSetupFacts, gradeFormat: GradeDisplayFormat): RecapBenchmarkGradeLine[] {
  const completed = [...new Set(setup.completedGradesInPeriod)].sort((left, right) => left - right);
  if (completed.length === 0) {
    return [];
  }
  // Benchmark grades come from the catalogue, not rounded community averages.
  // MoonBoard's label table also resolves 5B/5C, but its benchmarks never use them.
  const scaleIds = getBoulderGradesForBoard(setup.boardType)
    .map((grade) => grade.difficulty_id)
    .filter((id) => setup.boardType !== 'moonboard' || MOONBOARD_DIFFICULTY_IDS.has(id));
  // What reads alike: the app's V label (plus split included), or each Font grade alone.
  const groupOf = benchmarkGradeLabeller(scaleIds, gradeFormat === 'font' ? 'font' : 'v-grade', setup.boardType);
  const labelOf = benchmarkGradeLabeller(completed, gradeFormat, setup.boardType);
  const done = new Set(completed);
  const lines: RecapBenchmarkGradeLine[] = [];
  const seen = new Set<string>();
  for (const difficulty of completed) {
    const group = groupOf(difficulty);
    if (seen.has(group)) {
      continue;
    }
    seen.add(group);
    const members = scaleIds.filter((id) => groupOf(id) === group);
    if (members.every((id) => done.has(id))) {
      lines.push({ setup: refOf(setup), benchmarkTerm: setup.benchmarkTerm, difficulty, label: labelOf(difficulty) });
    }
  }
  return lines.reverse();
}

function exampleOf(example: RecapBenchmarkExampleFacts, gradeFormat: GradeDisplayFormat): RecapBenchmarkExample {
  const board = example.renderBoard;
  const label = benchmarkGradeLabeller([example.difficulty], gradeFormat, example.boardType)(example.difficulty);
  return {
    ...refOf(example),
    climbUuid: example.climbUuid,
    climbName: example.climbName ?? null,
    difficulty: example.difficulty,
    label,
    date: example.date,
    art:
      board && example.frames
        ? { frames: example.frames, layoutId: board.layoutId, sizeId: board.sizeId, setIds: [...board.setIds] }
        : null,
  };
}

/**
 * The benchmarks page for one story, or null when it has none: no answer, an answer for another
 * period, or not one benchmark first sent in the period over the scope. Setups with first sends
 * lead by how many (the server's order, most sends ever, breaks ties), and their finished grades
 * run hardest first, capped at RECAP_BENCHMARK_GRADE_LINES.
 */
export function buildRecapBenchmarks(
  input: RecapBenchmarksInput | null,
  period: BenchmarkPeriod,
): RecapBenchmarks | null {
  const facts = input?.facts;
  if (!input || !facts?.period || !periodMatches(facts.period, period) || facts.period.firstSends < 1) {
    return null;
  }
  const { gradeFormat } = input;
  const active = facts.setups
    .filter((setup) => setup.firstSendsInPeriod > 0)
    .map((setup, order) => ({ setup, order }))
    .sort((left, right) => right.setup.firstSendsInPeriod - left.setup.firstSendsInPeriod || left.order - right.order)
    .map(({ setup }) => setup);
  const answeredKey = facts.setup ? benchmarkSetupKeyOf(facts.setup) : null;
  const lines = active.flatMap((setup) =>
    benchmarkSetupKeyOf(setup) === answeredKey
      ? answeredSetupLines(setup, facts.grades, period, gradeFormat)
      : otherSetupLines(setup, gradeFormat),
  );
  const [lead] = active;
  return {
    period,
    firstSends: facts.period.firstSends,
    boardTypes: [...new Set(active.map((setup) => setup.boardType))],
    gradeLines: lines.slice(0, RECAP_BENCHMARK_GRADE_LINES),
    moreGrades: Math.max(0, lines.length - RECAP_BENCHMARK_GRADE_LINES),
    examples: facts.period.examples.map((example) => exampleOf(example, gradeFormat)),
    lead: lead ? { setup: refOf(lead), benchmarkTerm: lead.benchmarkTerm, done: lead.done, total: lead.total } : null,
  };
}
