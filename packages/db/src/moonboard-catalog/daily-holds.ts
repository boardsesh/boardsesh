import {
  catalogAliasRows,
  catalogClimbUuid,
  catalogFingerprintKey,
  catalogProblemToClimbs,
  isBetterCatalogClimb,
  parseMovesString,
  type ExistingCatalogClimb,
  type MoonBoardCatalogHold,
  type MoonBoardCatalogProblem,
} from './catalog-helpers.js';
import { fingerprintFromHolds } from './moonboard-2024-helpers.js';

// A single-frame climb stores one state per hold. Repeated equal states
// preserve their first position. Conflicting states cannot be represented.
export function dailyHolds(problem: MoonBoardCatalogProblem) {
  const holds = new Map<number, MoonBoardCatalogHold>();
  for (const hold of parseMovesString(problem.moves ?? '')) {
    const previous = holds.get(hold.holdId);
    if (previous && previous.holdState !== hold.holdState) {
      return null;
    }
    holds.set(hold.holdId, hold);
  }
  return [...holds.values()];
}

type Owner = {
  uuid: string;
  key: string;
  aliases: Set<string>;
  indirect?: boolean;
  sources: MoonBoardCatalogProblem[];
};

/**
 * Prove one prior import group. Its canonical source must still own the
 * stored UUID and win against every unchanged co-owner. Every alias must be
 * accounted for in both directions. A missing source or extra redirect fails.
 */
function proveOwner(
  owner: Owner,
  previous: Map<number, MoonBoardCatalogProblem>,
  layoutId: number,
  changed: ReadonlySet<number>,
) {
  const primary = owner.sources.find((p) => catalogClimbUuid(p) === owner.uuid);
  if (!primary || owner.indirect) {
    return;
  }
  const winner = catalogProblemToClimbs(primary, layoutId);
  const prior = previous.get(primary.id);
  const priorWinner = prior && catalogProblemToClimbs(prior, layoutId);
  if (!winner || !priorWinner) {
    return;
  }
  const holds = dailyHolds(primary);
  if (!holds || catalogFingerprintKey(layoutId, fingerprintFromHolds(holds)) !== owner.key) {
    return;
  }
  const keys = new Set<string>();
  for (const source of owner.sources) {
    const old = previous.get(source.id);
    if (!old || source.moves !== old.moves || source.climbMethod !== old.climbMethod) {
      return;
    }
    if (source !== primary && changed.has(source.id)) {
      return;
    }
    const before = catalogProblemToClimbs(old, layoutId);
    const now = catalogProblemToClimbs(source, layoutId);
    if (!before || !now || now.holdFingerprint !== winner.holdFingerprint) {
      return;
    }
    if (source !== primary && (!isBetterCatalogClimb(winner, now) || !isBetterCatalogClimb(priorWinner, before))) {
      return;
    }
    const angles = now.stats.map((s) => s.angle);
    if (before.stats.length !== angles.length || before.stats.some((s) => !angles.includes(s.angle))) {
      return;
    }
    for (const alias of catalogAliasRows({ problemId: source.id, angles, canonicalUuid: owner.uuid })) {
      if (!owner.aliases.has(alias.aliasUuid)) {
        return;
      }
      keys.add(alias.aliasUuid);
    }
  }
  if (keys.size === owner.aliases.size) {
    return winner.holdFingerprint;
  }
}

/**
 * Older imports distinguished an extra copy of a move in the source
 * fingerprint, then stored it once in board_climb_holds. Only that specific
 * collision can be resolved: each listed row must still have an independent
 * owner, and each original signature must be distinct. Never use the name
 * tie-break, or write identities, holds or aliases through this exception.
 */
export function repeatedMoveOwners(
  before: MoonBoardCatalogProblem[],
  current: MoonBoardCatalogProblem[],
  layoutId: number,
  index: ReadonlyMap<string, ExistingCatalogClimb[]>,
  aliases: ReadonlyMap<string, string>,
  changed: ReadonlySet<number>,
) {
  const resolved = new Map<number, string>();
  const owners = new Map<string, Owner>();
  const groups: Owner[][] = [];
  for (const [key, rows] of index) {
    if (rows.length < 2 || rows.some((r) => r.storedUuid !== r.uuid || aliases.get(r.uuid) !== r.uuid)) {
      continue;
    }
    const group = rows.map(({ uuid }): Owner => ({ uuid, key, aliases: new Set(), sources: [] }));
    groups.push(group);
    for (const owner of group) {
      owners.set(owner.uuid, owner);
    }
  }
  if (!groups.length) {
    return resolved;
  }

  for (const [alias, uuid] of aliases) {
    owners.get(uuid)?.aliases.add(alias);
    // An indirect alias is an unproven extra owner, even if the last hop
    // happens to be a known problem or angle alias.
    const target = aliases.get(uuid);
    const indirect = target && target !== uuid && owners.get(target);
    if (indirect) {
      indirect.indirect = true;
    }
  }
  for (const source of current) {
    const uuid = aliases.get(catalogClimbUuid(source));
    if (uuid) {
      owners.get(uuid)?.sources.push(source);
    }
  }
  const previous = new Map(before.map((p) => [p.id, p]));
  for (const group of groups) {
    const signatures = new Set(group.map((owner) => proveOwner(owner, previous, layoutId, changed)));
    if (signatures.has(undefined) || signatures.size !== group.length) {
      continue;
    }
    for (const owner of group) {
      for (const source of owner.sources) {
        resolved.set(source.id, owner.uuid);
      }
    }
  }
  return resolved;
}
