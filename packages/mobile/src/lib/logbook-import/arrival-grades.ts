// Grades for the arrival replay: a difficulty id on the brand's scale to its
// label in the climber's format and its V-grade colour, and the pyramid's bars.
// Pure, so the replay's pages and their tests share one rule.
import { getBoulderGradesForBoard, type BoulderGrade } from '@boardsesh/board-constants/boulder-grade-mapping';
import { V_GRADE_COLORS } from '@boardsesh/board-constants/grade-colors';
import { formatGradeBand, formatGradeByDifficultyId, type GradeDisplayFormat } from '@boardsesh/play-view';

/** The replay shows at most this many bars; the easiest grades merge into the last one. */
export const PYRAMID_MAX_BARS = 8;

export type ArrivalGrade = { label: string; color: string | null };

export type PyramidBar = {
  /** "V4", "V0–V2", or in Font "6B – 6B+". Never cut by the view. */
  label: string;
  color: string | null;
  count: number;
  /** True for the bar that holds the easiest grades merged together. */
  merged: boolean;
};

type GradeGroup = { vGrade: string; minId: number; maxId: number; count: number };

function gradeTable(boardName: string): ReadonlyMap<number, BoulderGrade> {
  return new Map(getBoulderGradesForBoard(boardName).map((grade) => [grade.difficulty_id, grade]));
}

function vNumber(vGrade: string): number {
  const match = /^V(\d+)/.exec(vGrade);
  return match ? Number(match[1]) : -1;
}

/** A difficulty id's label in the climber's format and its V colour; null off the scale. */
export function arrivalGrade(
  difficulty: number | null | undefined,
  boardName: string,
  format: GradeDisplayFormat,
): ArrivalGrade | null {
  if (difficulty == null) {
    return null;
  }
  const grade = gradeTable(boardName).get(Math.round(difficulty));
  const label = formatGradeByDifficultyId(Math.round(difficulty), format, boardName);
  if (!grade || !label) {
    return null;
  }
  return { label, color: V_GRADE_COLORS[grade.v_grade] ?? null };
}

/**
 * "V4" for one V grade (one bar holds V4 and V4+); in Font, the Font grades
 * it covers ("6B – 6B+"). Merged groups run from the easiest group's bottom
 * to the hardest's top.
 */
function groupLabel(lowest: GradeGroup, highest: GradeGroup, boardName: string, format: GradeDisplayFormat): string {
  if (format === 'font') {
    return formatGradeBand(lowest.minId, highest.maxId, format, boardName) ?? highest.vGrade;
  }
  return lowest.vGrade === highest.vGrade ? highest.vGrade : `${lowest.vGrade}–${highest.vGrade}`;
}

/**
 * The pyramid: one bar per V grade with sends, hardest first. With more than
 * `PYRAMID_MAX_BARS` grades the easiest merge into one bar ("V0–V2"), coloured
 * like its hardest grade. Ungraded and off-scale counts are left out.
 */
export function buildPyramid(
  gradeCounts: readonly { difficulty: number; count: number }[],
  boardName: string,
  format: GradeDisplayFormat,
): PyramidBar[] {
  const table = gradeTable(boardName);
  const groups = new Map<string, GradeGroup>();
  for (const { difficulty, count } of gradeCounts) {
    const id = Math.round(difficulty);
    const grade = table.get(id);
    if (!grade || count <= 0) {
      continue;
    }
    const group = groups.get(grade.v_grade);
    if (group) {
      group.count += count;
      group.minId = Math.min(group.minId, id);
      group.maxId = Math.max(group.maxId, id);
    } else {
      groups.set(grade.v_grade, { vGrade: grade.v_grade, minId: id, maxId: id, count });
    }
  }
  const hardestFirst = [...groups.values()].sort((first, second) => vNumber(second.vGrade) - vNumber(first.vGrade));
  const kept = hardestFirst.length > PYRAMID_MAX_BARS ? hardestFirst.slice(0, PYRAMID_MAX_BARS - 1) : hardestFirst;
  const bars: PyramidBar[] = kept.map((group) => ({
    label: groupLabel(group, group, boardName, format),
    color: V_GRADE_COLORS[group.vGrade] ?? null,
    count: group.count,
    merged: false,
  }));
  const rest = hardestFirst.slice(kept.length);
  const restHighest = rest[0];
  const restLowest = rest[rest.length - 1];
  if (restHighest && restLowest) {
    bars.push({
      label: groupLabel(restLowest, restHighest, boardName, format),
      color: V_GRADE_COLORS[restHighest.vGrade] ?? null,
      count: rest.reduce((sum, group) => sum + group.count, 0),
      merged: true,
    });
  }
  return bars;
}

/**
 * The grades the pyramid note names: the biggest bar, and the bar next to it
 * when that one holds at least 80% as many sends ("V4 and V5"). Easiest first.
 */
export function pyramidPeak(bars: readonly PyramidBar[]): string[] {
  if (bars.length === 0) {
    return [];
  }
  let peakIndex = 0;
  bars.forEach((bar, index) => {
    if (bar.count > bars[peakIndex].count) {
      peakIndex = index;
    }
  });
  const peak = bars[peakIndex];
  const neighbours = [bars[peakIndex - 1], bars[peakIndex + 1]].filter((bar): bar is PyramidBar => bar !== undefined);
  const runnerUp = neighbours.sort((first, second) => second.count - first.count)[0];
  if (runnerUp && runnerUp.count >= peak.count * 0.8) {
    // Bars run hardest first, so the one further down the list is the easier grade.
    return bars.indexOf(runnerUp) > peakIndex ? [runnerUp.label, peak.label] : [peak.label, runnerUp.label];
  }
  return [peak.label];
}
