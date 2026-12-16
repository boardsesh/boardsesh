import { getMoonBoardMethod } from '@boardsesh/shared-schema/characteristics';
import { moonBoardVariantAliasSource } from '../moonboard/variant-alias.js';
import type { CatalogAliasRow, StageCatalogBatchArgs } from './batch.js';
import {
  catalogAliasRows,
  catalogFingerprintKey,
  existingClimbUuidsForProblem,
  terminalCanonicalUuid,
  type ExistingCatalogClimb,
  type MappedCatalogClimb,
  type MoonBoardCatalogProblem,
} from './catalog-helpers.js';
import { problemIds, type CatalogVariantFacts, type ClimbRecord, type ListedClimb } from './variant-facts.js';

export {
  climbRecordLookup,
  loadCatalogVariantFacts,
  type CatalogVariantFacts,
  type ClimbRecord,
  type ListedClimb,
} from './variant-facts.js';

// =============================================================================
// Method variants of a listed twin
// =============================================================================
// MoonBoard publishes some problems twice with identical holds: once with the
// default method and once as a variant with a different one, for example
// "No kickboard". Boardsesh treats the variant as the twin's climb. Its ids
// resolve to the twin, and the alias records why, so the logbook import can
// note on the climber's tick that it was logged as the variant.
//
// The rule covers three histories: the variant is brand new (no row of its
// own, none of its ids resolve to the twin), it already owns an old unlisted
// row of its own, which the merge guards refused before, or an earlier
// ordinary merge already redirected its ids to the twin. Every other case
// keeps the guards (see matchMethodVariant for each condition). A brand-new
// variant never takes the ordinary merge: that merge would write its stats
// onto the twin, and the stats upsert never lowers an ascent count.
//
// Full imports opt in to alias writes. Daily comparisons select the changed
// variants' aliases separately from the ordinary winners.
// =============================================================================

/** A problem the rule treats as its twin's method variant. */
export type MethodVariant = { method: string; ownedUuids: string[] };

/**
 * A problem that meets every condition of the rule except, possibly, the
 * twin's method. `twinHasMethod` means the file does not hold the twin's own
 * problem and the twin's stored row carries the problem's method, which an
 * earlier ordinary merge of this or another problem may have written, so the
 * caller cannot tell a variant from a duplicate.
 */
export type MethodVariantCandidate = MethodVariant & { twinHasMethod: boolean };

/**
 * The method and owned rows of a problem that is a method variant of the
 * listed twin its holds matched; undefined when it is not, so the usual guards
 * decide. Every condition must hold:
 *  - the caller matched exactly one listed twin on this layout (not ambiguous);
 *  - the twin is not one of the problem's own ids and no row behind it, other
 *    than the problem's own rows, carries the problem's name, so it is another
 *    problem's climb, not this one's;
 *  - the problem has a method, and the twin does not have that same method.
 *    The twin's own problem in this file decides when the file holds it, and
 *    the same method there makes the problem a plain duplicate. Otherwise the
 *    twin's stored row decides, reported as `twinHasMethod`, not checked here;
 *  - each owned row (there may be none) is an unlisted catalog row on the
 *    same layout with the same holds and the same method as the problem: the
 *    variant's own old row;
 *  - each owned row resolves to itself or already to the twin, so no other
 *    climb's redirect moves;
 *  - no alias points at an owned row except the problem's own ids.
 * stageMethodVariant adds two checks before it stages anything: the twin's own
 * row has the holds (not only a row that redirects to it), and every id it
 * would write resolves to the twin or an owned row, or has no alias yet.
 * User climbs never qualify: they are not catalog rows.
 */
export function matchMethodVariant(args: {
  problemId: number;
  mapped: MappedCatalogClimb;
  /** ownedClimbAngles of the problem. */
  angles: number[];
  twin: TwinFacts;
  existingClimbUuids: ReadonlySet<string>;
  canonicalByAlias: ReadonlyMap<string, string>;
  facts: CatalogVariantFacts | undefined;
}): MethodVariantCandidate | undefined {
  const { problemId, mapped, angles, twin, existingClimbUuids, canonicalByAlias, facts } = args;
  const twinUuid = twin.uuid;
  const shape = variantShape({ problemId, mapped, angles, twin });
  if (!facts || !shape) {
    return undefined;
  }
  const { method, ownIds } = shape;
  const owned = existingClimbUuidsForProblem({ problemId, angles, existingClimbUuids }).filter(
    (uuid) => uuid !== twinUuid,
  );
  const isVariantRow = (uuid: string) => {
    const row = facts.unlistedRows.get(uuid);
    const terminal = terminalCanonicalUuid(uuid, canonicalByAlias);
    return (
      row !== undefined &&
      row.layoutId === mapped.layoutId &&
      row.fingerprint === mapped.holdFingerprint &&
      row.method === method &&
      (terminal === uuid || terminal === twinUuid) &&
      (facts.inboundAliases.get(uuid) ?? []).every((aliasUuid) => ownIds.has(aliasUuid))
    );
  };
  if (!owned.every(isVariantRow)) {
    return undefined;
  }
  const twinHasMethod = twin.recordMethod === undefined && facts.methodByListedUuid.get(twinUuid) === method;
  return { method, ownedUuids: owned, twinHasMethod };
}

/** What the batch knows about the listed twin a problem's holds matched. */
export type TwinFacts = {
  uuid: string;
  /** Names of the listed rows the match index holds for the twin, the problem's own rows left out. */
  names: readonly (string | null)[];
  /** The method of the twin's own problem in this file (climbRecordLookup): null for none, undefined when the file does not hold it. */
  recordMethod: string | null | undefined;
};

/**
 * The problem's method and own ids when it looks like a method variant of the
 * twin: it has a method, the twin's own problem in this file (when the file
 * holds it) has another, the twin is not one of its own ids, and no other
 * problem's row behind the twin carries its name. Undefined otherwise.
 */
function variantShape(args: {
  problemId: number;
  mapped: MappedCatalogClimb;
  angles: readonly number[];
  twin: TwinFacts;
}): { method: string; ownIds: Set<string> } | undefined {
  const method = getMoonBoardMethod(args.mapped.characteristics);
  const ownIds = problemIds(args.problemId, args.angles);
  const problemName = args.mapped.name.trim().toLowerCase();
  const sameName = (name: string | null) => (name ?? '').trim().toLowerCase() === problemName;
  const sameMethodAsTwin = args.twin.recordMethod === method;
  if (!method || sameMethodAsTwin || ownIds.has(args.twin.uuid) || args.twin.names.some(sameName)) {
    return undefined;
  }
  return { method, ownIds };
}

/** The problem's own ids that already resolve to the twin, left by an earlier merge or variant run. */
function idsRedirectedTo(
  ownIds: ReadonlySet<string>,
  twinUuid: string,
  canonicalByAlias: ReadonlyMap<string, string>,
): string[] {
  return [...ownIds].filter(
    (uuid) => canonicalByAlias.has(uuid) && terminalCanonicalUuid(uuid, canonicalByAlias) === twinUuid,
  );
}

/**
 * Whether an earlier run aliased this problem as a variant. Such a problem
 * must not fall back to the ordinary merge when the rule stops matching (a
 * relabelled method, a twin that gained the method): its old row already
 * redirects to the twin, so the hijack guard would no longer see it, and the
 * merge would write the variant's name and stats over the twin's.
 */
export function wasAliasedAsVariant(
  problemId: number,
  angles: readonly number[],
  facts: CatalogVariantFacts | undefined,
): boolean {
  return facts !== undefined && [...problemIds(problemId, angles)].some((uuid) => facts.variantAliasUuids.has(uuid));
}

/**
 * The alias rows that make a variant resolve to its twin: the problem's id
 * alias, a legacy alias per graded angle, every row it owns, and any other of
 * its ids that already resolves to the twin or to one of its owned rows (an
 * older merge, or a legacy alias at an angle it is no longer graded at). Each
 * points straight at the twin, so a reader that follows one hop never lands on
 * an unlisted row. All of them take the variant source, so the withdrawn pass,
 * which skips variant aliases, can never reach the twin through one.
 * The twin's self-alias is left out, so the twin keeps its own source.
 */
export function variantAliasRows(args: {
  problemId: number;
  gradedAngles: number[];
  /** ownedClimbAngles of the problem. */
  angles: number[];
  twinUuid: string;
  variant: MethodVariant;
  canonicalByAlias: ReadonlyMap<string, string>;
}): CatalogAliasRow[] {
  const { problemId, gradedAngles, angles, twinUuid, variant, canonicalByAlias } = args;
  const variantTerminals = new Set([twinUuid, ...variant.ownedUuids]);
  const alreadyVariant = [...problemIds(problemId, angles)].filter((uuid) => {
    const terminal = canonicalByAlias.has(uuid) ? terminalCanonicalUuid(uuid, canonicalByAlias) : undefined;
    return terminal !== undefined && variantTerminals.has(terminal);
  });
  const aliasUuids = new Set([
    ...catalogAliasRows({ problemId, angles: gradedAngles, canonicalUuid: twinUuid }).map((row) => row.aliasUuid),
    ...variant.ownedUuids,
    ...alreadyVariant,
  ]);
  aliasUuids.delete(twinUuid);
  return [...aliasUuids].map((aliasUuid) => ({
    boardType: 'moonboard',
    aliasUuid,
    canonicalUuid: twinUuid,
    source: moonBoardVariantAliasSource(variant.method),
  }));
}

/**
 * The ids among `rows` that already have an alias resolving somewhere other
 * than the twin or one of the variant's own rows, or into a cycle. Writing
 * them would move another climb's redirect onto the twin.
 */
function conflictingAliasUuids(
  rows: readonly CatalogAliasRow[],
  twinUuid: string,
  variant: MethodVariant,
  canonicalByAlias: ReadonlyMap<string, string>,
): string[] {
  const variantTerminals = new Set([twinUuid, ...variant.ownedUuids]);
  const resolvesElsewhere = (uuid: string) => {
    const terminal = terminalCanonicalUuid(uuid, canonicalByAlias);
    return terminal === undefined || !variantTerminals.has(terminal);
  };
  return rows.map((row) => row.aliasUuid).filter((uuid) => canonicalByAlias.has(uuid) && resolvesElsewhere(uuid));
}

/**
 * The batch step for a problem whose holds matched the listed climb
 * `twinUuid`. Returns `variant` for a method variant, whose aliases it stages
 * only when the run opted in (and nothing else either way); `guarded` when the
 * problem must not reach the twin through either path (the caller counts it as
 * hijacked, and the warning says why); or undefined to let the usual guards
 * decide. Every guarded case is checked before anything is staged, with or
 * without the opt-in, so a run that does not write aliases still reports it.
 */
export function stageMethodVariant(args: {
  problem: MoonBoardCatalogProblem;
  mapped: MappedCatalogClimb;
  /** ownedClimbAngles of the problem. */
  angles: number[];
  twinUuid: string;
  existingIndex: ReadonlyMap<string, readonly ExistingCatalogClimb[]>;
  existingClimbUuids: ReadonlySet<string>;
  canonicalByAlias: ReadonlyMap<string, string>;
  facts: CatalogVariantFacts | undefined;
  /** climbRecordLookup over the file being staged. */
  climbRecord: (climb: ListedClimb) => ClimbRecord | undefined;
  aliasByUuid: Map<string, CatalogAliasRow>;
  allowLegacyRepeat?: StageCatalogBatchArgs['allowLegacyRepeat'];
  onVariant?: StageCatalogBatchArgs['onVariant'];
  onConflict?: StageCatalogBatchArgs['onConflict'];
  warn: (message: string) => void;
}): 'variant' | 'guarded' | undefined {
  const { problem, mapped, angles, twinUuid, canonicalByAlias, facts } = args;
  // The match index files a listed row (`storedUuid`) under its own holds but
  // stores the climb it redirects to. An entry without `storedUuid` is the
  // climb's own row.
  const storedUuid = (entry: ExistingCatalogClimb) => entry.storedUuid ?? entry.uuid;
  const twinEntries = (
    args.existingIndex.get(catalogFingerprintKey(mapped.layoutId, mapped.holdFingerprint)) ?? []
  ).filter((candidate) => candidate.uuid === twinUuid);
  // A listed row of this problem's own that already redirects to the twin
  // carries this problem's name, so it says nothing about whose climb the twin is.
  const ownIds = problemIds(problem.id, angles);
  const twinOwnEntry = twinEntries.find((entry) => storedUuid(entry) === twinUuid);
  const twinRecord = args.climbRecord({ uuid: twinUuid, name: twinOwnEntry?.name ?? null });
  const twin: TwinFacts = {
    uuid: twinUuid,
    names: twinEntries.filter((entry) => !ownIds.has(storedUuid(entry))).map((entry) => entry.name),
    recordMethod: twinRecord && twinRecord.problemId !== problem.id ? twinRecord.method : undefined,
  };
  const candidate = matchMethodVariant({
    problemId: problem.id,
    mapped,
    angles,
    twin,
    existingClimbUuids: args.existingClimbUuids,
    canonicalByAlias,
    facts,
  });
  const guard = (reason: string) => {
    args.onConflict?.(problem, 'hijacked', twinRecord);
    args.warn(
      `   ⚠️  Skipping problem ${problem.id} ("${problem.name}"): ${reason} ` +
        `Reconcile it by hand, then re-run this import.`,
    );
    return 'guarded' as const;
  };

  // Aliased as a variant before, but the rule no longer holds. Its rows now
  // redirect to the twin, so the hijack guard cannot see them, and a merge
  // would write this problem's name and stats over the twin's.
  if ((!candidate || candidate.twinHasMethod) && wasAliasedAsVariant(problem.id, angles, facts)) {
    return guard(
      `an earlier run aliased it to climb ${twinUuid} as a method variant, and it no longer qualifies. ` +
        `Merging would overwrite that climb.`,
    );
  }
  // It looks like a method variant, and an earlier ordinary merge already
  // redirected its ids to the twin, but its own old rows do not qualify (no
  // method, another method, other holds, listed). The hijack guard cannot see
  // rows that already redirect to the twin, so the ordinary merge would write
  // this problem's stats, method and description over the twin's again.
  const shape = variantShape({ problemId: problem.id, mapped, angles, twin });
  const redirected = shape ? idsRedirectedTo(shape.ownIds, twinUuid, canonicalByAlias) : [];
  if (!candidate && redirected.length > 0) {
    return guard(
      `its ids (${redirected.join(', ')}) already resolve to climb ${twinUuid}, which has its holds but another ` +
        `name, and its own rows do not qualify as a method variant's. Merging would write this problem's stats ` +
        `over that climb.`,
    );
  }
  if (!candidate) {
    return undefined;
  }
  // The file does not hold the twin's own problem, and the twin's stored row
  // carries this method. That may be the twin's own method, or one an earlier
  // ordinary merge of this or another variant wrote. Only daily can prove
  // an exclusive historical owner and constrain the write to its repeats.
  if (candidate.twinHasMethod) {
    if (
      !twinRecord &&
      twinOwnEntry &&
      !candidate.ownedUuids.length &&
      args.allowLegacyRepeat?.(problem, mapped, twinUuid)
    ) {
      return undefined;
    }
    return guard(
      `it matches climb ${twinUuid} like a method variant, but that climb already carries the same method, ` +
        `possibly from an earlier merge of a variant, and this file does not hold that climb's own problem. ` +
        `Merging would write this problem's stats over that climb.`,
    );
  }
  // Only the twin's own row proves the twin has the holds.
  if (!twinOwnEntry) {
    const viaUuids = twinEntries.map(storedUuid).join(', ');
    return guard(
      `its holds match climb ${twinUuid} only through a redirect from ${viaUuids}, and that climb's own holds ` +
        `or layout differ.`,
    );
  }
  const variant: MethodVariant = { method: candidate.method, ownedUuids: candidate.ownedUuids };
  const aliasRows = variantAliasRows({
    problemId: problem.id,
    gradedAngles: mapped.stats.map((stat) => stat.angle),
    angles,
    twinUuid,
    variant,
    canonicalByAlias,
  });
  const conflicts = conflictingAliasUuids(aliasRows, twinUuid, variant, canonicalByAlias);
  if (conflicts.length > 0) {
    return guard(
      `aliasing it to climb ${twinUuid} would move ids (${conflicts.join(', ')}) that already resolve to ` +
        `another climb or into a cycle.`,
    );
  }
  if (facts?.aliasNewVariants) {
    args.onVariant?.(problem, aliasRows, twinRecord);
    for (const aliasRow of aliasRows) {
      args.aliasByUuid.set(aliasRow.aliasUuid, aliasRow);
    }
  }
  return 'variant';
}

/**
 * The batch step for a problem whose holds matched no listed climb. Returns
 * `guarded` (the caller counts it as hijacked) when the problem's ids already
 * resolve to a twin that is no longer listed, because the twin's own problem
 * was withdrawn or someone unlisted it. The match index cannot find that twin,
 * so stageMethodVariant never runs. Two histories lead here:
 *  - an earlier run aliased the problem as a method variant (variant source);
 *  - an earlier ordinary merge redirected its ids to the twin (import source),
 *    and the problem has a method and the twin's holds. A variant run that
 *    does not opt in stages nothing for it, so the twin's withdrawal unlists
 *    the twin and these aliases keep their old source.
 * Inserting would give the variant a climb of its own, and folding would put
 * it on another new climb with the same holds. Either way its ids, and the
 * ticks behind them, would move off the twin. Its aliases stay as they are,
 * with or without the opt-in, until someone reconciles the problem by hand.
 * Undefined otherwise.
 */
export function guardUnmatchedVariant(args: {
  problem: MoonBoardCatalogProblem;
  mapped: MappedCatalogClimb;
  /** ownedClimbAngles of the problem. */
  angles: readonly number[];
  canonicalByAlias: ReadonlyMap<string, string>;
  facts: CatalogVariantFacts | undefined;
  warn: (message: string) => void;
}): 'guarded' | undefined {
  const { problem, angles, canonicalByAlias, facts } = args;
  if (!facts) {
    return undefined;
  }
  const ownIds = problemIds(problem.id, angles);
  const terminalOf = (uuid: string) => terminalCanonicalUuid(uuid, canonicalByAlias) ?? uuid;
  const skip = (twinUuids: Iterable<string>, history: string) => {
    args.warn(
      `   ⚠️  Skipping problem ${problem.id} ("${problem.name}"): ${history} climb ${[...new Set(twinUuids)].join(', ')}, ` +
        `and its holds no longer match any listed climb. Importing it would move its ids off that climb. ` +
        `Reconcile it by hand, then re-run this import.`,
    );
    return 'guarded' as const;
  };
  if (wasAliasedAsVariant(problem.id, angles, facts)) {
    const aliased = [...ownIds].filter((uuid) => facts.variantAliasUuids.has(uuid));
    return skip(aliased.map(terminalOf), 'an earlier run aliased it as a method variant to');
  }
  const unlistedTwins = unlistedTwinsOf({ ...args, ownIds, facts });
  return unlistedTwins.length > 0 ? skip(unlistedTwins, 'an earlier merge redirected its ids to') : undefined;
}

/**
 * The unlisted catalog climbs, outside the problem's own ids, that its ids
 * already resolve to and that have its layout and holds. Empty when the
 * problem has no method: only a method variant stages nothing for its twin.
 */
function unlistedTwinsOf(args: {
  mapped: MappedCatalogClimb;
  ownIds: ReadonlySet<string>;
  canonicalByAlias: ReadonlyMap<string, string>;
  facts: CatalogVariantFacts;
}): string[] {
  const { mapped, ownIds, canonicalByAlias, facts } = args;
  if (!getMoonBoardMethod(mapped.characteristics)) {
    return [];
  }
  const isUnlistedTwin = (uuid: string) => {
    const row = facts.unlistedRows.get(uuid);
    return (
      !ownIds.has(uuid) &&
      row !== undefined &&
      row.layoutId === mapped.layoutId &&
      row.fingerprint === mapped.holdFingerprint
    );
  };
  return [...ownIds]
    .filter((uuid) => canonicalByAlias.has(uuid))
    .map((uuid) => terminalCanonicalUuid(uuid, canonicalByAlias))
    .filter((uuid): uuid is string => uuid !== undefined && isUnlistedTwin(uuid));
}

/**
 * The alias map the withdrawn pass follows, without variant aliases. A
 * withdrawn variant must not take its twin out of search: it only shared the
 * climb. Its own unlisted row still resolves, so the pass still finds it.
 */
export function aliasesWithoutVariants(
  canonicalByAlias: ReadonlyMap<string, string>,
  facts: CatalogVariantFacts | undefined,
): ReadonlyMap<string, string> {
  if (!facts || facts.variantAliasUuids.size === 0) {
    return canonicalByAlias;
  }
  return new Map([...canonicalByAlias].filter(([aliasUuid]) => !facts.variantAliasUuids.has(aliasUuid)));
}
