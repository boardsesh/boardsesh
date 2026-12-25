/**
 * Replan dirtied bucket groups (`science-alignment.md` 6.1): turn bucket keys
 * into per-family scopes, load each family's fact closure, run the pure
 * planners scoped to those (earner, bucket) pairs, read the ledger rows of the
 * same pairs and diff them.
 *
 * - `climber_week` → climbing, `rater_week` → rating, `setter_week` →
 *   setting, `poster_week` → beta. Each replans exactly the earner's rows of
 *   that family with that `bucket`, never by `earned_at`: a late rating field
 *   keeps its bundle's week.
 * - `referral_cohort`, or any key this version cannot read, has no planner
 *   here, so it stays in the outbox for a version that has one (the referral
 *   planner, #8934, or a newer replica mid-deploy).
 *
 * Expansion keys never reach this file: expansions.ts turns them into bucket
 * keys first.
 */
import {
  diffRows,
  earnerBucketKey,
  parseGroupKey,
  planBetaRows,
  planClimbingRows,
  planRatingRows,
  planSettingRows,
  type BetaFact,
  type BetaPlanFacts,
  type ContributionFacts,
  type ContributionKindFamily,
  type ContributionPriceVersion,
  type DesiredRow,
  type RowDiffPlan,
} from '@boardsesh/contribution-points';
import type { FeedTransaction } from '../logbook-feed';
import { readLedgerRows, type LedgerScope } from './apply';
import { createBetaReader } from './beta-reader';
import { loadBetaClosure, loadClimbingClosure, loadRatingClosure, loadSettingClosure, planScopeOf } from './closures';
import { createFactReader, type FactReader, type UserWeekRef } from './fact-reader';
import { createGradeReader } from './grade-reader';
import { revokeReasonFor } from './revoke-reason';

/** The families planned here; referral waits for #8934. */
export type PlannedFamily = Exclude<ContributionKindFamily, 'referral'>;

const FAMILY_OF_GROUP: Readonly<Record<string, PlannedFamily>> = {
  climber_week: 'climbing',
  rater_week: 'rating',
  setter_week: 'setting',
  poster_week: 'beta',
};

/** Per family, the (earner, bucket) pairs to replan, keyed by `earnerBucketKey`. */
export type ReplanScopes = Record<PlannedFamily, Map<string, UserWeekRef>>;

export type GroupScopes = {
  scopes: ReplanScopes;
  /** Keys this version has no planner for. They stay in the outbox, never dropped. */
  unplannedKeys: string[];
};

export function emptyReplanScopes(): ReplanScopes {
  return { climbing: new Map(), rating: new Map(), setting: new Map(), beta: new Map() };
}

export function scopesForGroups(groupKeys: Iterable<string>): GroupScopes {
  const scopes = emptyReplanScopes();
  const unplannedKeys: string[] = [];
  for (const groupKey of groupKeys) {
    const group = parseGroupKey(groupKey);
    const family = group && 'bucket' in group ? FAMILY_OF_GROUP[group.type] : undefined;
    if (group && 'bucket' in group && family) {
      scopes[family].set(earnerBucketKey(group.userId, group.bucket), { userId: group.userId, week: group.bucket });
    } else {
      unplannedKeys.push(groupKey);
    }
  }
  return { scopes, unplannedKeys };
}

export function isEmptyScopes(scopes: ReplanScopes): boolean {
  return Object.values(scopes).every((buckets) => buckets.size === 0);
}

/** Every planner over the facts, each with the given price versions (absent: the shipped ones). */
function planAll(facts: LoadedFacts, scopes: ReplanScopes, priceVersions?: readonly ContributionPriceVersion[]) {
  const priced = <Facts extends object>(familyFacts: Facts) =>
    priceVersions ? { ...familyFacts, priceVersions } : familyFacts;
  return [
    ...(facts.climbing ? planClimbingRows(priced(facts.climbing), planScopeOf(scopes.climbing)) : []),
    ...(facts.rating ? planRatingRows(priced(facts.rating), planScopeOf(scopes.rating)) : []),
    ...(facts.setting ? planSettingRows(priced(facts.setting), planScopeOf(scopes.setting)) : []),
    ...(facts.beta ? planBetaRows(priced(facts.beta), planScopeOf(scopes.beta)) : []),
  ];
}

type LoadedFacts = {
  climbing?: ContributionFacts;
  rating?: ContributionFacts;
  setting?: ContributionFacts;
  beta?: BetaPlanFacts;
};

/** Each scoped family's fact closure, loaded once however many times it is planned. */
async function loadFacts(transaction: FeedTransaction, reader: FactReader, scopes: ReplanScopes): Promise<LoadedFacts> {
  const facts: LoadedFacts = {};
  if (scopes.climbing.size > 0) {
    facts.climbing = await loadClimbingClosure(reader, createGradeReader(transaction), [...scopes.climbing.values()]);
  }
  if (scopes.rating.size > 0) {
    facts.rating = await loadRatingClosure(reader, [...scopes.rating.values()]);
  }
  if (scopes.setting.size > 0) {
    facts.setting = await loadSettingClosure(reader, [...scopes.setting.values()]);
  }
  if (scopes.beta.size > 0) {
    facts.beta = await loadBetaClosure(reader, createBetaReader(transaction), [...scopes.beta.values()]);
  }
  return facts;
}

export type ScopedPlan = {
  desired: DesiredRow[];
  plan: RowDiffPlan;
  /** The beta rows the beta closure read: every row on each climb a scoped poster has one on. */
  betas: readonly BetaFact[];
  /** The same facts planned under `alternatePriceVersions`, when asked for; else empty. */
  alternate: DesiredRow[];
};

export type PlanScopesOptions = {
  /**
   * Plan the same facts a second time under these price versions. The dry run
   * lifts every cap this way to count the candidates each cap clipped.
   */
  alternatePriceVersions?: readonly ContributionPriceVersion[];
};

/**
 * The rows the planners want for the scopes and the diff against the ledger.
 * The dry run passes a reader over `boardsesh_ticks` and keeps both; the
 * worker writes the diff.
 */
export async function planScopes(
  transaction: FeedTransaction,
  scopes: ReplanScopes,
  reader: FactReader = createFactReader(transaction),
  options: PlanScopesOptions = {},
): Promise<ScopedPlan> {
  const facts = await loadFacts(transaction, reader, scopes);
  const desired = planAll(facts, scopes);
  const alternate = options.alternatePriceVersions ? planAll(facts, scopes, options.alternatePriceVersions) : [];
  const betas = facts.beta?.betas ?? [];
  const ledgerScope: LedgerScope = scopes;
  const existing = await readLedgerRows(transaction, ledgerScope);
  const live = existing.filter((row) => row.revokedAt === null);
  // The reason a live row goes reads its own climb, actor and send, which may sit
  // outside every closure: its only send on the climb is the one that went.
  const rowClimbs = live.flatMap((row) =>
    row.boardType !== null && row.climbUuid !== null ? [{ boardType: row.boardType, climbUuid: row.climbUuid }] : [],
  );
  const liveTicks = await reader.ticksByUuid(live.flatMap((row) => (row.tickUuid ? [row.tickUuid] : [])));
  const context = {
    climbsByKey: await reader.climbs(rowClimbs),
    ticksByUuid: new Map(liveTicks.map((tick) => [tick.tickUuid, tick])),
    accountIds: await reader.liveAccountIds(live.flatMap((row) => (row.actorId ? [row.actorId] : []))),
    betas,
  };
  const plan = diffRows(
    desired,
    live,
    existing.filter((row) => row.revokedAt !== null),
    (row) => revokeReasonFor(row, context),
  );
  return { desired, plan, betas, alternate };
}

/** Plan the diff for every scoped bucket in one pass, inside the page's transaction. */
export async function replanScopes(transaction: FeedTransaction, scopes: ReplanScopes): Promise<RowDiffPlan> {
  return (await planScopes(transaction, scopes)).plan;
}
