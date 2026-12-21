/** Fact indexes and row building shared by the planners. */
import { climbSourceId, kindConfig, type LiveContributionKind } from '../kinds';
import { compareKeys, compareTicks } from '../time';
import { CONTRIBUTION_PRICE_VERSIONS, priceFor, type ContributionPriceVersion } from '../values';
import type { AccountFact, ClimbFact, ContributionOverride, DesiredRow, TickFact } from '../types';

/**
 * The facts a planner reads. The worker loads the closure a group needs (see
 * each planner); a rebuild passes everything.
 */
export type ContributionFacts = {
  accounts: readonly AccountFact[];
  climbs: readonly ClimbFact[];
  ticks: readonly TickFact[];
  overrides?: readonly ContributionOverride[];
  /** Price versions; defaults to the shipped config. Tests pass their own. */
  priceVersions?: readonly ContributionPriceVersion[];
};

export type FactIndex = {
  accountsById: ReadonlyMap<string, AccountFact>;
  climbsByKey: ReadonlyMap<string, ClimbFact>;
  /** Each user's ticks in server order. */
  ticksByUser: ReadonlyMap<string, readonly TickFact[]>;
  /** Each climb's ticks in server order. */
  ticksByClimb: ReadonlyMap<string, readonly TickFact[]>;
  ticksByUuid: ReadonlyMap<string, TickFact>;
};

function groupSorted(ticks: readonly TickFact[], keyOf: (tick: TickFact) => string): Map<string, TickFact[]> {
  const grouped = new Map<string, TickFact[]>();
  for (const tick of ticks) {
    const key = keyOf(tick);
    const group = grouped.get(key) ?? [];
    group.push(tick);
    grouped.set(key, group);
  }
  for (const group of grouped.values()) {
    group.sort(compareTicks);
  }
  return grouped;
}

export function tickClimbKey(tick: { boardType: string; climbUuid: string }): string {
  return climbSourceId(tick.boardType, tick.climbUuid);
}

export function indexFacts(facts: ContributionFacts): FactIndex {
  return {
    accountsById: new Map(facts.accounts.map((account) => [account.userId, account])),
    climbsByKey: new Map(facts.climbs.map((climb) => [tickClimbKey(climb), climb])),
    ticksByUser: groupSorted(facts.ticks, (tick) => tick.userId),
    ticksByClimb: groupSorted(facts.ticks, tickClimbKey),
    ticksByUuid: new Map(facts.ticks.map((tick) => [tick.tickUuid, tick])),
  };
}

/** The place columns, copied from the tick that caused the row. */
export function placeFromTick(
  tick: TickFact,
): Pick<DesiredRow, 'boardType' | 'layoutId' | 'boardId' | 'gymId' | 'climbUuid' | 'tickUuid'> {
  return {
    boardType: tick.boardType,
    layoutId: tick.layoutId,
    boardId: tick.boardId,
    gymId: tick.gymId,
    climbUuid: tick.climbUuid,
    tickUuid: tick.tickUuid,
  };
}

export type RowInput = Pick<
  DesiredRow,
  | 'userId'
  | 'actorId'
  | 'sourceId'
  | 'earnedAt'
  | 'boardType'
  | 'layoutId'
  | 'boardId'
  | 'gymId'
  | 'climbUuid'
  | 'tickUuid'
>;

/** A full desired row: category and source type from the kind, points and version from the price at `earnedAt`. */
export function buildRow(
  kind: LiveContributionKind,
  input: RowInput,
  priceVersions: readonly ContributionPriceVersion[] = CONTRIBUTION_PRICE_VERSIONS,
): DesiredRow {
  const { category, sourceType } = kindConfig(kind);
  const { points, configVersion } = priceFor(kind, input.earnedAt, priceVersions);
  return { ...input, kind, category, sourceType, points, configVersion };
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

/** True when a scope is absent (plan everything) or one of its sets holds the candidate. */
export function inScope(entries: readonly [ReadonlySet<string> | undefined, string][]): boolean {
  const scopedSets = entries.filter(([scopeSet]) => scopeSet !== undefined);
  return scopedSets.length === 0 || scopedSets.some(([scopeSet, value]) => scopeSet?.has(value));
}
