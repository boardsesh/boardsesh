/** Fact indexes, scopes and row building shared by the planners. */
import { climbAngleSourceId, climbSourceId, kindConfig, type LiveContributionKind } from '../kinds';
import { compareKeys, compareServerOrder } from '../time';
import { CONTRIBUTION_PRICE_VERSIONS, type ContributionPriceVersion, type Price } from '../values';
import type { ClimbFact, ClimbGrade, ContributionOverride, DesiredRow, TickFact } from '../types';

/**
 * The facts a planner reads. The worker loads the closure a bucket group
 * needs (see each planner); a rebuild passes everything.
 */
export type ContributionFacts = {
  /** Canonical climbs. */
  climbs: readonly ClimbFact[];
  ticks: readonly TickFact[];
  /** Current grades, read at plan time. A climb and angle with none earns no strength. */
  grades?: readonly ClimbGrade[];
  overrides?: readonly ContributionOverride[];
  /** Price versions; defaults to the shipped config. Tests pass their own. */
  priceVersions?: readonly ContributionPriceVersion[];
};

/**
 * Which (earner, bucket) pairs a scoped run plans, as `earnerBucketKey`
 * values. Absent plans every bucket. Caps are per (earner, bucket), so a run
 * that holds every candidate of a bucket plans it exactly as a rebuild does.
 */
export type ContributionPlanScope = {
  earnerBuckets?: ReadonlySet<string>;
};

export function earnerBucketKey(userId: string, bucket: string): string {
  return `${userId}\u0000${bucket}`;
}

export function inScope(scope: ContributionPlanScope, userId: string, bucket: string): boolean {
  return scope.earnerBuckets === undefined || scope.earnerBuckets.has(earnerBucketKey(userId, bucket));
}

export type FactIndex = {
  climbsByKey: ReadonlyMap<string, ClimbFact>;
  /** Each user's ticks in server order. */
  ticksByUser: ReadonlyMap<string, readonly TickFact[]>;
  /** Each canonical climb's ticks (`board:climb`) in server order. */
  ticksByClimb: ReadonlyMap<string, readonly TickFact[]>;
  gradesByClimbAngle: ReadonlyMap<string, ClimbGrade>;
};

/** Group values by key, each group in the given order. */
export function groupBy<Value>(
  values: readonly Value[],
  keyOf: (value: Value) => string,
  compare?: (left: Value, right: Value) => number,
): Map<string, Value[]> {
  const grouped = new Map<string, Value[]>();
  for (const value of values) {
    const key = keyOf(value);
    const group = grouped.get(key);
    if (group) {
      group.push(value);
    } else {
      grouped.set(key, [value]);
    }
  }
  if (compare) {
    for (const group of grouped.values()) {
      group.sort(compare);
    }
  }
  return grouped;
}

/** `board:canonical climb` of a tick. */
export function tickClimbKey(tick: Pick<TickFact, 'boardType' | 'canonicalClimbUuid'>): string {
  return climbSourceId(tick.boardType, tick.canonicalClimbUuid);
}

/** `board:canonical climb:angle` of a tick. */
export function tickClimbAngleKey(tick: Pick<TickFact, 'boardType' | 'canonicalClimbUuid' | 'angle'>): string {
  return climbAngleSourceId(tick.boardType, tick.canonicalClimbUuid, tick.angle);
}

export function indexFacts(facts: ContributionFacts): FactIndex {
  return {
    climbsByKey: new Map(facts.climbs.map((climb) => [climbSourceId(climb.boardType, climb.climbUuid), climb])),
    ticksByUser: groupBy(facts.ticks, (tick) => tick.userId, compareServerOrder),
    ticksByClimb: groupBy(facts.ticks, tickClimbKey, compareServerOrder),
    gradesByClimbAngle: new Map(
      (facts.grades ?? []).map((grade) => [climbAngleSourceId(grade.boardType, grade.climbUuid, grade.angle), grade]),
    ),
  };
}

/** Sorted keys of a map, so every walk is in one order whatever the input order. */
export function sortedKeys(map: ReadonlyMap<string, unknown>): string[] {
  return [...map.keys()].sort(compareKeys);
}

export type RowPlace = Pick<DesiredRow, 'boardType' | 'layoutId' | 'boardId' | 'gymId' | 'climbUuid' | 'tickUuid'>;

/** The place columns, copied from the tick that caused the row. The climb is the canonical climb. */
export function placeFromTick(tick: TickFact): RowPlace {
  return {
    boardType: tick.boardType,
    layoutId: tick.layoutId,
    boardId: tick.boardId,
    gymId: tick.gymId,
    climbUuid: tick.canonicalClimbUuid,
    tickUuid: tick.tickUuid,
  };
}

export const NO_PLACE: RowPlace = {
  boardType: null,
  layoutId: null,
  boardId: null,
  gymId: null,
  climbUuid: null,
  tickUuid: null,
};

export type RowInput = Pick<DesiredRow, 'userId' | 'actorId' | 'sourceId' | 'earnedAt' | 'bucket'> & RowPlace;

/** A full desired row: category and source type from the kind, points and version from its price. */
export function buildRow(kind: LiveContributionKind, input: RowInput, price: Price): DesiredRow {
  const { category, sourceType } = kindConfig(kind);
  return { ...input, kind, category, sourceType, points: price.points, configVersion: price.configVersion };
}

export function priceVersionsOf(facts: { priceVersions?: readonly ContributionPriceVersion[] }) {
  return facts.priceVersions ?? CONTRIBUTION_PRICE_VERSIONS;
}

/** Rows in identity order, so two runs over the same facts return the same array. */
export function sortRows(rows: DesiredRow[]): DesiredRow[] {
  return rows.sort(
    (left, right) =>
      compareKeys(left.userId, right.userId) ||
      compareKeys(left.kind, right.kind) ||
      compareKeys(left.sourceId, right.sourceId),
  );
}
