import { getMoonBoardMethod } from '@boardsesh/shared-schema/characteristics';
import { and, eq, inArray, or } from 'drizzle-orm';
import { boardClimbAliases as aliases, boardClimbHolds as holds } from '../schema/boards/unified.js';
import type { CatalogTx, ExistingCatalogIndex } from './board-writes.js';
import {
  catalogFingerprintKey,
  isImportableConfig,
  ownedClimbAngles,
  type MappedCatalogClimb,
  type MoonBoardCatalogProblem,
} from './catalog-helpers.js';
import { dailyHolds } from './daily-holds.js';
import { fingerprintFromHolds } from './moonboard-2024-helpers.js';
import { problemIds } from './variant-facts.js';

type LegacyRepeat = {
  problemId: number;
  name: string;
  fingerprint: string;
  method: string;
  previous: number;
  next: number;
};

// A title is only a veto. Never use punctuation to choose a climb or
// establish ownership. The old export differs from MoonBoard's own names in
// punctuation and spacing ("BISH, BASH, BOSH!" against "Bish Bash Bosh"), so
// compare letters and digits only.
function title(name: string) {
  return name.replace(/[^\p{L}\p{N}]/gu, '').toLowerCase();
}

function sharedFingerprints(problems: Iterable<MoonBoardCatalogProblem>) {
  const seen = new Set<string>();
  const shared = new Set<string>();
  for (const problem of problems) {
    const parsed = dailyHolds(problem);
    if (parsed?.length) {
      const key = fingerprintFromHolds(parsed);
      if (seen.has(key)) {
        shared.add(key);
      }
      seen.add(key);
    }
  }
  return shared;
}

/**
 * The original 2024 export keyed climbs by text and frames. A later full
 * import kept that UUID, recorded the stable problem and angle aliases and
 * installed the upstream stats. Only continue that exact series. In particular
 * a same-method match alone is never permission to merge a variant.
 */
export function legacyRepeatOwners(
  prior: ReadonlyMap<number, MoonBoardCatalogProblem>,
  current: MoonBoardCatalogProblem[],
  existing: ExistingCatalogIndex,
  content: (problem: MoonBoardCatalogProblem) => string,
) {
  const owners = new Map<string, LegacyRepeat>();
  let sharedBefore: Set<string> | undefined;
  let sharedNow: Set<string> | undefined;

  function accept(problem: MoonBoardCatalogProblem, mapped: MappedCatalogClimb, uuid: string) {
    const before = prior.get(problem.id);
    const method = getMoonBoardMethod(mapped.characteristics);
    const graded = problem.configurations?.filter(isImportableConfig);
    if (
      !before ||
      !method ||
      mapped.layoutId !== 3 ||
      problem.Active !== true ||
      before.Active !== true ||
      typeof problem.setbyId !== 'string' ||
      !problem.setbyId.trim() ||
      problem.setbyId !== before.setbyId ||
      typeof problem.setter !== 'string' ||
      !problem.setter.trim() ||
      graded?.length !== 1 ||
      mapped.stats.length !== 1 ||
      mapped.stats[0].angle !== 40
    ) {
      return false;
    }
    const config = graded[0];
    const old = before.configurations?.find(isImportableConfig);
    const previous = old?.repeats;
    const next = config.repeats;
    if (
      !old ||
      typeof previous !== 'number' ||
      !Number.isSafeInteger(previous) ||
      previous < 0 ||
      typeof next !== 'number' ||
      !Number.isSafeInteger(next) ||
      next <= previous ||
      problem.configurations?.some(
        (c, i) => !Number.isSafeInteger(c.apiId) || c.apiId <= 0 || c.apiId !== before.configurations?.[i]?.apiId,
      ) ||
      content(before) !==
        content({
          ...problem,
          configurations: problem.configurations!.map((c) => (c === config ? { ...c, repeats: previous } : c)),
        })
    ) {
      return false;
    }

    const fingerprint = mapped.holdFingerprint;
    const rows = existing.index.get(catalogFingerprintKey(mapped.layoutId, fingerprint));
    if (
      rows?.length !== 1 ||
      rows[0].storedUuid !== uuid ||
      !rows[0].name ||
      !title(problem.name) ||
      title(problem.name) !== title(rows[0].name)
    ) {
      return false;
    }
    const expected = problemIds(problem.id, [40]);
    for (const key of problemIds(problem.id, ownedClimbAngles([]))) {
      if (
        existing.climbUuids.has(key) ||
        (expected.has(key) ? existing.canonicalByAlias.get(key) !== uuid : existing.canonicalByAlias.has(key))
      ) {
        return false;
      }
    }
    sharedBefore ??= sharedFingerprints(prior.values());
    sharedNow ??= sharedFingerprints(current);
    if (sharedBefore.has(fingerprint) || sharedNow.has(fingerprint)) {
      return false;
    }
    owners.set(uuid, { problemId: problem.id, name: rows[0].name, fingerprint, method, previous, next });
    return true;
  }
  return { owners, accept };
}

// Recheck provenance under the import lock, including aliases pointing at
// either problem key. An additional or indirect owner invalidates the proof.
export async function verifyLegacyOwner(tx: CatalogTx, uuid: string, owner: LegacyRepeat) {
  const keys = [uuid, ...problemIds(owner.problemId, ownedClimbAngles([]))];
  const expected = problemIds(owner.problemId, [40]);
  const rows = await tx
    .select({ alias: aliases.aliasUuid, target: aliases.canonicalUuid, source: aliases.source })
    .from(aliases)
    .where(
      and(
        eq(aliases.boardType, 'moonboard'),
        or(inArray(aliases.aliasUuid, keys), inArray(aliases.canonicalUuid, keys)),
      ),
    )
    .orderBy(aliases.aliasUuid)
    .for('update');
  if (
    rows.length !== expected.size + 1 ||
    rows.some(
      (r) =>
        r.target !== uuid ||
        (r.alias === uuid
          ? r.source !== 'moonboard-2024-import'
          : !expected.has(r.alias) || r.source !== 'moonboard-catalog-import'),
    )
  ) {
    throw new Error('Unverified legacy daily catalog aliases');
  }
  const stored = await tx
    .select({ holdId: holds.holdId, holdState: holds.holdState })
    .from(holds)
    .where(and(eq(holds.boardType, 'moonboard'), eq(holds.climbUuid, uuid)));
  if (fingerprintFromHolds(stored) !== owner.fingerprint) {
    throw new Error('Unverified legacy daily catalog holds');
  }
}
