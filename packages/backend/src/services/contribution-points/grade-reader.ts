/**
 * The current strength grade at canonical climb-angles (`science-alignment.md`
 * 2.1.1), read when the planner runs. Nothing grade-related is stored on the
 * facts: the science prices strength from the grade as it is at extraction
 * (`users.sql:95-100,242`), and a grade change replans through `grade:` keys.
 *
 * The rule itself is `strengthGradeFor` in the package: a confirmed or
 * provisional crowd grade, else (MoonBoard only) a real catalogue benchmark,
 * mapped to a V grade through `board_difficulty_grades`. The arithmetic runs
 * here in TypeScript, not in SQL, so a `NaN` benchmark is rejected by the
 * package's guard instead of reaching `round(NaN)::integer`, which raises
 * "integer out of range" and would abort the page on every retry (D11).
 */
import { and, inArray } from 'drizzle-orm';
import { boardClimbGrades, boardClimbStats, boardDifficultyGrades } from '@boardsesh/db/schema';
import { strengthGradeFor, type ClimbGrade } from '@boardsesh/contribution-points';
import type { FeedTransaction } from '../logbook-feed';
import { climbAngleKeyOf, unique, type ClimbAngleRef } from './fact-reader';

export const CATALOGUE_FALLBACK_BOARD = 'moonboard';

export function createGradeReader(transaction: FeedTransaction) {
  const boulderNames = new Map<string, string | null>();
  const loadedBoards = new Set<string>();

  async function loadDifficultyNames(boardTypes: readonly string[]): Promise<void> {
    const missing = boardTypes.filter((boardType) => !loadedBoards.has(boardType));
    if (missing.length === 0) {
      return;
    }
    const rows = await transaction
      .select({
        boardType: boardDifficultyGrades.boardType,
        difficulty: boardDifficultyGrades.difficulty,
        boulderName: boardDifficultyGrades.boulderName,
      })
      .from(boardDifficultyGrades)
      .where(inArray(boardDifficultyGrades.boardType, missing));
    for (const row of rows) {
      boulderNames.set(`${row.boardType}:${row.difficulty}`, row.boulderName);
    }
    missing.forEach((boardType) => loadedBoards.add(boardType));
  }

  /** The grade at every ref. A climb-angle with no trusted, mapped grade reads as bonus 0, source `none`. */
  async function gradesAt(refs: readonly ClimbAngleRef[]): Promise<ClimbGrade[]> {
    if (refs.length === 0) {
      return [];
    }
    // Board type and climb are matched separately for the primary key; the map keeps exact matches.
    const boardTypes = unique(refs.map((ref) => ref.boardType));
    const climbUuids = unique(refs.map((ref) => ref.climbUuid));
    const crowdRows = await transaction
      .select({
        boardType: boardClimbGrades.boardType,
        climbUuid: boardClimbGrades.climbUuid,
        angle: boardClimbGrades.angle,
        localGrade: boardClimbGrades.localGrade,
        confidence: boardClimbGrades.confidence,
      })
      .from(boardClimbGrades)
      .where(and(inArray(boardClimbGrades.boardType, boardTypes), inArray(boardClimbGrades.climbUuid, climbUuids)));
    const crowd = new Map(crowdRows.map((row) => [climbAngleKeyOf(row), row]));
    const catalogueRefs = refs.filter((ref) => ref.boardType === CATALOGUE_FALLBACK_BOARD);
    const catalogueRows =
      catalogueRefs.length === 0
        ? []
        : await transaction
            .select({
              boardType: boardClimbStats.boardType,
              climbUuid: boardClimbStats.climbUuid,
              angle: boardClimbStats.angle,
              benchmarkDifficulty: boardClimbStats.benchmarkDifficulty,
            })
            .from(boardClimbStats)
            .where(
              and(
                inArray(boardClimbStats.boardType, [CATALOGUE_FALLBACK_BOARD]),
                inArray(boardClimbStats.climbUuid, unique(catalogueRefs.map((ref) => ref.climbUuid))),
              ),
            );
    const catalogue = new Map(catalogueRows.map((row) => [climbAngleKeyOf(row), row.benchmarkDifficulty]));
    await loadDifficultyNames(boardTypes);
    const boulderNameAt = (boardType: string, difficulty: number) =>
      boulderNames.get(`${boardType}:${difficulty}`) ?? null;
    return refs.map((ref) => {
      const key = climbAngleKeyOf(ref);
      const crowdRow = crowd.get(key);
      const grade = strengthGradeFor(
        {
          boardType: ref.boardType,
          localGrade: crowdRow?.localGrade ?? null,
          confidence: crowdRow?.confidence ?? null,
          benchmarkDifficulty: catalogue.get(key) ?? null,
        },
        boulderNameAt,
      );
      return { boardType: ref.boardType, climbUuid: ref.climbUuid, angle: ref.angle, ...grade };
    });
  }

  return { gradesAt };
}

export type GradeReader = ReturnType<typeof createGradeReader>;
