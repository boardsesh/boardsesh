import { sql, type SQL } from 'drizzle-orm';
import { ANGLE_CELL_MIN_CLIMBS, ANGLE_FIT_MIN_ASCENTS, GRADE_BANDS, type GradeBandKey } from './constants';
import { gradeBandCase } from './coefficients';
import type { GradeCoefficients } from './types';

/** Only these boards have held-out evidence for the adjusted fit. */
export const ADJUSTED_ANGLE_BOARDS = ['kilter', 'tension'] as const;
const REFERENCE_ANGLE = 40;
const MAX_FIT_ITERATIONS = 100;
const FIT_TOLERANCE = 1e-6;

export interface AdjustedAngleSampleRow {
  board_type: string;
  climb_uuid: string;
  grade_band: GradeBandKey;
  angle: number | string;
  offset_from_climb_mean: number | string;
}

/** Retain individual climbs: averaging their residuals once biases uneven angle coverage. */
export function buildAdjustedAngleSurfaceSql(): SQL {
  return sql`
    WITH qualifying AS (
      SELECT s.board_type, s.climb_uuid, s.angle, s.difficulty_average,
             ${gradeBandCase(sql`AVG(s.display_difficulty) OVER (PARTITION BY s.board_type, s.climb_uuid)`)} AS grade_band,
             AVG(s.difficulty_average) OVER (PARTITION BY s.board_type, s.climb_uuid) AS climb_mean,
             COUNT(*) OVER (PARTITION BY s.board_type, s.climb_uuid) AS n_angles
      FROM board_climb_stats s
      WHERE s.board_type IN (${sql.join(
        ADJUSTED_ANGLE_BOARDS.map((board) => sql`${board}`),
        sql`, `,
      )})
        AND s.ascensionist_count >= ${ANGLE_FIT_MIN_ASCENTS}
        AND s.difficulty_average IS NOT NULL
        AND s.display_difficulty IS NOT NULL
    )
    SELECT board_type, climb_uuid, grade_band, angle,
           difficulty_average - climb_mean AS offset_from_climb_mean
    FROM qualifying
    WHERE n_angles >= 2
    ORDER BY board_type, grade_band, climb_uuid, angle
  `;
}

interface AngleObservation {
  angle: number;
  offset: number;
}

interface FittedCurve {
  offsets: Record<number, number>;
  support: Map<number, number>;
}

function angleSupport(climbs: readonly AngleObservation[][]): Map<number, number> {
  const support = new Map<number, number>();
  for (const climb of climbs) {
    for (const observation of climb) {
      support.set(observation.angle, (support.get(observation.angle) ?? 0) + 1);
    }
  }
  return support;
}

/** Removing a thin angle can leave a singleton climb, which must no longer count as support. */
function supportedClimbs(climbs: AngleObservation[][]): AngleObservation[][] {
  let retained = climbs.filter((climb) => climb.length >= 2);
  for (;;) {
    const support = angleSupport(retained);
    const pruned = retained
      .map((climb) => climb.filter((observation) => (support.get(observation.angle) ?? 0) >= ANGLE_CELL_MIN_CLIMBS))
      .filter((climb) => climb.length >= 2);
    const unchanged =
      pruned.length === retained.length &&
      pruned.every((climb, climbIndex) => climb.length === retained[climbIndex].length);
    retained = pruned;
    if (unchanged) {
      return retained;
    }
  }
}

/** Only the component connected to 40° has an identifiable offset on our shared reference. */
function referenceComponent(climbs: AngleObservation[][]): AngleObservation[][] {
  const connected = new Set([REFERENCE_ANGLE]);
  for (;;) {
    const previousSize = connected.size;
    for (const climb of climbs) {
      if (climb.some((observation) => connected.has(observation.angle))) {
        for (const observation of climb) {
          connected.add(observation.angle);
        }
      }
    }
    if (connected.size === previousSize) {
      break;
    }
  }
  return climbs.filter((climb) => climb.some((observation) => connected.has(observation.angle)));
}

function fitCurve(inputClimbs: AngleObservation[][]): FittedCurve | null {
  const climbs = referenceComponent(supportedClimbs(inputClimbs));
  const support = angleSupport(climbs);
  if (support.size < 2 || (support.get(REFERENCE_ANGLE) ?? 0) < ANGLE_CELL_MIN_CLIMBS) {
    return null;
  }

  let offsets = new Map<number, number>();
  for (let iteration = 0; iteration < MAX_FIT_ITERATIONS; iteration++) {
    const sums = new Map<number, number>();
    for (const climb of climbs) {
      const intercept =
        climb.reduce((sum, observation) => sum + observation.offset - (offsets.get(observation.angle) ?? 0), 0) /
        climb.length;
      for (const observation of climb) {
        sums.set(observation.angle, (sums.get(observation.angle) ?? 0) + observation.offset - intercept);
      }
    }
    const reference = (sums.get(REFERENCE_ANGLE) ?? 0) / (support.get(REFERENCE_ANGLE) ?? 1);
    const nextOffsets = new Map<number, number>();
    let maxChange = 0;
    for (const [angle, sum] of sums) {
      const offset = sum / (support.get(angle) ?? 1) - reference;
      if (!Number.isFinite(offset)) {
        return null;
      }
      maxChange = Math.max(maxChange, Math.abs(offset - (offsets.get(angle) ?? 0)));
      nextOffsets.set(angle, offset);
    }
    offsets = nextOffsets;
    if (maxChange <= FIT_TOLERANCE) {
      return { offsets: Object.fromEntries(offsets), support };
    }
  }
  // A bounded but unfinished fit is not a usable coefficient set.
  return null;
}

/**
 * Jointly fit a climb intercept and angle effect, anchored at 40° in every
 * band. Input offsets may already be centered by climb: its intercept absorbs
 * that constant. Return whole-board replacements, never curves to merge into a
 * legacy board surface with a different reference. Missing bands use the
 * adjusted, likewise 40°-anchored `all` curve. No usable curve means no override.
 */
export function estimateAdjustedAngleSurface(
  rows: readonly AdjustedAngleSampleRow[],
): GradeCoefficients['angleOffset'] {
  const grouped = new Map<string, Map<string, Map<number, number>>>();
  const invalidClimbs = new Set<string>();
  const validBands = new Set<string>(GRADE_BANDS.map((band) => band.key));
  for (const row of rows) {
    if (!(ADJUSTED_ANGLE_BOARDS as readonly string[]).includes(row.board_type) || !validBands.has(row.grade_band)) {
      continue;
    }
    const groupKey = `${row.board_type}\u0000${row.grade_band}`;
    const climbKey = `${groupKey}\u0000${row.climb_uuid}`;
    const angle = Number(row.angle);
    const offset = Number(row.offset_from_climb_mean);
    if (!Number.isFinite(angle) || !Number.isFinite(offset)) {
      invalidClimbs.add(climbKey);
      continue;
    }
    const climbs = grouped.get(groupKey) ?? new Map<string, Map<number, number>>();
    const observations = climbs.get(row.climb_uuid) ?? new Map<number, number>();
    if (observations.has(angle) && observations.get(angle) !== offset) {
      invalidClimbs.add(climbKey);
    }
    observations.set(angle, offset);
    climbs.set(row.climb_uuid, observations);
    grouped.set(groupKey, climbs);
  }

  const result: GradeCoefficients['angleOffset'] = {};
  const pooled = new Map<string, Map<number, { sum: number; support: number }>>();
  for (const [groupKey, climbMap] of grouped) {
    const [boardType, gradeBand] = groupKey.split('\u0000') as [string, GradeBandKey];
    const climbs = [...climbMap]
      .filter(([climbUuid]) => !invalidClimbs.has(`${groupKey}\u0000${climbUuid}`))
      .map(([, observations]) => [...observations].map(([angle, offset]) => ({ angle, offset })));
    const fitted = fitCurve(climbs);
    if (!fitted) {
      continue;
    }
    (result[boardType] ??= {})[gradeBand] = fitted.offsets;
    const boardPooled = pooled.get(boardType) ?? new Map<number, { sum: number; support: number }>();
    for (const [angle, support] of fitted.support) {
      const cell = boardPooled.get(angle) ?? { sum: 0, support: 0 };
      cell.sum += fitted.offsets[angle] * support;
      cell.support += support;
      boardPooled.set(angle, cell);
    }
    pooled.set(boardType, boardPooled);
  }
  for (const [boardType, cells] of pooled) {
    result[boardType].all = Object.fromEntries([...cells].map(([angle, cell]) => [angle, cell.sum / cell.support]));
  }
  return result;
}
