import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { moonBoardMethodToCharacteristic } from '@boardsesh/shared-schema/characteristics';
import type { ExistingCatalogIndex } from './board-writes.js';
import { moonBoardGradeToDifficultyId } from './moonboard-helpers.js';
import { dailyHolds, repeatedMoveOwners } from './daily-holds.js';
import { legacyRepeatOwners } from './daily-legacy-repeats.js';
import { moonBoardVariantMethod } from '../moonboard/variant-alias.js';
import type { CatalogAliasRow, CatalogBatchStaging, StageCatalogBatchArgs } from './batch.js';
import {
  catalogAliasRows,
  catalogClimbUuid,
  ownedClimbAngles,
  HOLDSETUP_TO_LAYOUT,
  problemSkipReason,
  isImportableConfig,
  statsBatchKey,
  terminalCanonicalUuid,
  type MoonBoardCatalogFile,
  type MoonBoardCatalogProblem,
} from './catalog-helpers.js';

export type DailyCatalogOptions = {
  /** The previous successful complete capture, using the same board file name. */
  baselineDir: string;
  /** The same setup's dry-run digest. Required on a live daily import. */
  expectedDigest?: string;
};

export type DailyCatalogTarget = {
  problemId: number;
  climbUuid: string;
  angle: number;
  displayDifficulty: number | null;
};

export type DailyCatalogResult = {
  digest: string;
  written: { climbs: number; stats: number; holds: number; aliases: number; unlisted: number };
  /** Includes source changes already applied, e.g. after an interrupted set-id backfill. */
  affectedClimbUuids: string[];
  targets: DailyCatalogTarget[];
  unlistedClimbUuids: string[];
  /** Source edits and actual unlistings for the private, digest-bound operator review. */
  changedProblemIds: number[];
  unlistings: { climbUuid: string; problemIds: number[] }[];
  /** Possible co-owners missing from this setup. Never publish or advance on a nonzero count. */
  unresolvedWithdrawals: number;
};

type Snapshot = MoonBoardCatalogFile & {
  complete?: boolean;
  requiresResync?: boolean;
  minId?: number;
  currentVersion?: number;
};

function checkSnapshot(file: Snapshot, holdsetup: number, baseline = false) {
  if (
    file.holdsetup !== holdsetup ||
    file.complete !== true ||
    ((!baseline || file.requiresResync !== undefined) && file.requiresResync !== false) ||
    ((!baseline || file.currentVersion !== undefined) &&
      (typeof file.currentVersion !== 'number' ||
        !Number.isSafeInteger(file.currentVersion) ||
        file.currentVersion <= 0)) ||
    file.minId !== undefined ||
    !Array.isArray(file.problems) ||
    !file.problems.length ||
    file.count !== file.problems.length
  ) {
    throw new Error('Daily catalog needs complete, nonempty captures for the selected setup');
  }
  const seen = new Set<number>();
  for (const problem of file.problems) {
    if (
      !Number.isSafeInteger(problem.id) ||
      problem.id < 1 ||
      seen.has(problem.id) ||
      (problem.holdsetup !== undefined && problem.holdsetup !== holdsetup)
    ) {
      throw new Error('Invalid problem identity in daily capture');
    }
    const deleted = problem.dateDeleted;
    if (
      (deleted != null &&
        (typeof deleted !== 'string' ||
          !/^\d{4}-\d{2}-\d{2}/.test(deleted) ||
          !Number.isFinite(Date.parse(deleted)))) ||
      (problem.Active !== undefined && typeof problem.Active !== 'boolean')
    ) {
      throw new Error('Invalid problem withdrawal marker in daily capture');
    }
    seen.add(problem.id);
  }
}

// Restrict the comparison to fields the mapper consumes. A request timestamp,
// insertion date or reordering of keys alone must not authorize a write.
function content(problem: MoonBoardCatalogProblem) {
  return JSON.stringify([
    problem.name,
    problem.setter,
    problem.climbMethod,
    problem.moves,
    problemSkipReason(problem),
    problem.configurations?.map((c) => [
      c.configuration,
      c.grade,
      c.userGrade,
      c.userRating,
      c.repeats,
      !!c.isBenchmark,
      !!c.dateDeleted,
    ]),
  ]);
}

function problemKeys(problem: MoonBoardCatalogProblem) {
  return catalogAliasRows({
    problemId: problem.id,
    canonicalUuid: catalogClimbUuid(problem),
    angles: ownedClimbAngles([]),
  }).map((row) => row.aliasUuid);
}

function findChanges(previous: Snapshot, current: Snapshot) {
  checkSnapshot(previous, current.holdsetup, true);
  checkSnapshot(current, current.holdsetup);
  if (
    current.currentVersion !== undefined &&
    previous.currentVersion !== undefined &&
    current.currentVersion < previous.currentVersion
  ) {
    throw new Error('Daily catalog version regressed');
  }
  const old = new Map(previous.problems.map((p) => [p.id, p]));
  const changed = new Set<number>();
  for (const problem of current.problems) {
    const before = old.get(problem.id);
    old.delete(problem.id);
    if (!before || content(before) !== content(problem)) {
      if (problemSkipReason(problem) !== 'withdrawn') {
        validateDailyGrades(problem);
      }
      changed.add(problem.id);
    }
  }
  const missingOwners = [...old.values()].filter((p) => problemSkipReason(p) !== 'withdrawn');
  return { changed, missingOwners };
}

// When a problem disappears, its identity leaves the next baseline too.
// Only a non-self redirect will still prove that ownership in a later run.
// Protect a listed canonical row even if a co-owner first appears later.
function missingOwnership(missing: MoonBoardCatalogProblem[], existing: ExistingCatalogIndex) {
  const absent = new Set<string>();
  const blocked = new Set<string>();
  for (const problem of missing) {
    const durable = new Set<string>();
    const keys = problemKeys(problem);
    for (const key of keys) {
      const uuid = terminalCanonicalUuid(key, existing.canonicalByAlias);
      if (uuid) {
        absent.add(uuid);
        if (uuid !== key) {
          durable.add(uuid);
        }
      }
    }
    for (const key of keys) {
      if (
        existing.climbUuids.has(key) &&
        !existing.unlistedClimbUuids.has(key) &&
        terminalCanonicalUuid(key, existing.canonicalByAlias) === key &&
        !durable.has(key)
      ) {
        blocked.add(key);
      }
    }
  }
  return { absent, blocked };
}

function validateDailyGrades(problem: MoonBoardCatalogProblem) {
  for (const config of problem.configurations ?? []) {
    if (!isImportableConfig(config)) {
      continue;
    }
    for (const grade of [config.grade, config.userGrade]) {
      if (grade?.trim() && moonBoardGradeToDifficultyId(grade) === undefined) {
        throw new Error(`Unmapped grade in daily capture for problem ${problem.id}`);
      }
    }
  }
}

/**
 * Stage the entire current setup through stageCatalogBatch. An edited duplicate
 * can lose the stats contest, and a withdrawal can change the winner. Restrict
 * by canonical climb only AFTER staging, never by problem before the fold.
 */
export function dailySelection(
  options: DailyCatalogOptions,
  file: string,
  raw: string,
  current: Snapshot,
  existing: ExistingCatalogIndex,
) {
  const aliases = existing.canonicalByAlias;
  const previous = readFileSync(join(options.baselineDir, file), 'utf8');
  const baseline: Snapshot = JSON.parse(previous);
  const { changed, missingOwners } = findChanges(baseline, current);
  const prior = new Map(baseline.problems.map((p) => [p.id, p]));
  const { absent, blocked } = missingOwnership(missingOwners, existing);
  const repeatedOwners = repeatedMoveOwners(
    baseline.problems,
    current.problems,
    HOLDSETUP_TO_LAYOUT[current.holdsetup],
    existing.index,
    aliases,
    changed,
  );
  const statsOnly = new Set(repeatedOwners.values());
  const legacy = legacyRepeatOwners(prior, current.problems, existing, content);
  const sourceDigest = createHash('sha256').update(previous).update('\0').update(raw).digest('hex');
  const affected = new Set<string>();
  const variantAliases = new Map<string, CatalogAliasRow>();
  const activeTwins = new Set<string>();
  const questionableGrades = new Map<string, MoonBoardCatalogProblem>();
  const withdrawnKeys = new Set<string>();
  const withdrawnOwners = new Map<string, number[]>();
  const unresolved = new Set(current.problems);
  const targets: Omit<DailyCatalogTarget, 'displayDifficulty'>[] = [];
  const observe: Partial<StageCatalogBatchArgs> = {
    repeatedOwners,
    allowLegacyRepeat(problem, mapped, uuid) {
      if (!changed.has(problem.id) || !legacy.accept(problem, mapped, uuid)) {
        return false;
      }
      statsOnly.add(uuid);
      return true;
    },
    parseHolds(problem) {
      const holds = dailyHolds(problem);
      if (!holds && changed.has(problem.id)) {
        throw new Error(`Conflicting hold roles in daily capture for problem ${problem.id}`);
      }
      if (holds?.length === 0) {
        if (changed.has(problem.id)) {
          throw new Error(`No parsed holds in daily capture for problem ${problem.id}`);
        }
        return null;
      }
      return holds;
    },
    onResolved(problem, uuid, mapped, accepted) {
      unresolved.delete(problem);
      // A withdrawal can promote an unchanged duplicate. Keep only potential
      // grade failures from the current winner until all owners have folded.
      if (accepted) {
        if (mapped.stats.some((s) => s.difficultyId === undefined || s.userDifficultyId === undefined)) {
          questionableGrades.set(uuid, problem);
        } else {
          questionableGrades.delete(uuid);
        }
      }
      if (changed.has(problem.id)) {
        affected.add(uuid);
      }
      for (const { angle } of mapped.stats) {
        targets.push({ problemId: problem.id, climbUuid: uuid, angle });
      }
    },
    onVariant(problem, rows, twin) {
      // Two new, differently named methods have no listed or default
      // owner. Never let file order choose which method owns the climb.
      if (
        twin?.method &&
        !existing.climbUuids.has(rows[0].canonicalUuid) &&
        (changed.has(problem.id) || changed.has(twin.problemId))
      ) {
        throw new Error('Ambiguous new method variants in daily capture');
      }
      // A method change on either record can turn a former stats winner
      // into a variant. Recompute the ordinary winner and mark its former
      // competitor's aliases, even when only the twin changed method.
      const previous = prior.get(problem.id);
      const oldTwin = twin && prior.get(twin.problemId);
      const oldMethod = moonBoardMethodToCharacteristic(previous?.climbMethod);
      const twinMethod = moonBoardMethodToCharacteristic(oldTwin?.climbMethod);
      const ordinary =
        previous &&
        (!oldMethod ||
          oldMethod === twinMethod ||
          previous.name.trim().toLowerCase() === oldTwin?.name.trim().toLowerCase());
      if (ordinary && (changed.has(problem.id) || (oldTwin && twinMethod !== twin?.method))) {
        changed.add(problem.id);
        if (existing.climbUuids.has(rows[0].canonicalUuid)) {
          affected.add(rows[0].canonicalUuid);
        }
      }
      unresolved.delete(problem);
      for (const row of rows) {
        activeTwins.add(row.canonicalUuid);
        if (changed.has(problem.id)) {
          variantAliases.set(row.aliasUuid, row);
        }
      }
    },
    onConflict(problem, kind, twin) {
      // Only a conflict on a completely unchanged problem may be skipped.
      // Advancing over a new grade on an ambiguous climb would lose it.
      const twinChangedMethod =
        twin &&
        changed.has(twin.problemId) &&
        moonBoardMethodToCharacteristic(prior.get(twin.problemId)?.climbMethod) !== twin.method;
      if (changed.has(problem.id) || twinChangedMethod) {
        throw new Error(`New identity conflict in daily capture for problem ${problem.id} (${kind})`);
      }
    },
    onWithdrawn(problem, owned) {
      unresolved.delete(problem);
      for (const key of problemKeys(problem)) {
        withdrawnKeys.add(key);
        // Never-imported keys have no redirect. Check every persisted one
        // before the withdrawal helper's set of healthy owners can hide a bad one.
        if (changed.has(problem.id) && aliases.has(key)) {
          const uuid = terminalCanonicalUuid(key, aliases);
          if (!uuid || !existing.climbUuids.has(uuid)) {
            throw new Error(`Broken daily withdrawal identity for problem ${problem.id}`);
          }
        }
      }
      for (const uuid of owned) {
        const ids = withdrawnOwners.get(uuid) ?? [];
        ids.push(problem.id);
        withdrawnOwners.set(uuid, ids);
      }
      if (!changed.has(problem.id)) {
        return;
      }
      if (owned.length > 1) {
        throw new Error('Ambiguous ownership on daily withdrawal');
      }
      for (const uuid of owned) {
        affected.add(uuid);
      }
    },
  };

  function select(full: CatalogBatchStaging) {
    // Even if an owner is entirely missing or has no usable holds, its
    // old problem alias is positive evidence that someone else may still
    // publish the climb. Require explicit withdrawal of every such owner.
    const unlist = new Set(full.withdrawnClimbUuids.filter((uuid) => affected.has(uuid)));
    // The full import protects an owner's own still-published record even
    // when it could not be mapped. Daily must also hold the checkpoint so
    // the withdrawal is retried when that owner's data becomes usable.
    const live = new Set(full.climbs.map((row) => row.uuid));
    for (const uuid of withdrawnOwners.keys()) {
      if (affected.has(uuid) && !live.has(uuid) && !unlist.has(uuid)) {
        blocked.add(uuid);
      }
    }
    if (unlist.size > 0) {
      // A missing or unusable problem can own a canonical row directly,
      // without a stored alias. Check those keys as well as all redirects.
      for (const problem of unresolved) {
        for (const key of problemKeys(problem)) {
          const uuid = terminalCanonicalUuid(key, aliases);
          if (uuid) {
            absent.add(uuid);
          }
        }
      }
      // A new variant may have no stored redirect yet. Its still-active
      // identity needs manual reconciliation before hiding its twin.
      for (const uuid of activeTwins) {
        if (unlist.delete(uuid)) {
          blocked.add(uuid);
        }
      }
      for (const uuid of absent) {
        if (unlist.delete(uuid)) {
          blocked.add(uuid);
        }
      }
      for (const [alias, owner] of aliases) {
        // A legacy identity redirect alone is not evidence of another problem.
        if (withdrawnKeys.has(alias) || alias === owner) {
          continue;
        }
        const uuid = terminalCanonicalUuid(owner, aliases);
        if (uuid && unlist.delete(uuid)) {
          blocked.add(uuid);
        }
      }
    }
    for (const [uuid, winner] of questionableGrades) {
      if (affected.has(uuid)) {
        validateDailyGrades(winner);
      }
    }
    const changedClimbs = full.climbs.filter((c) => affected.has(c.uuid));
    const affectedClimbUuids = changedClimbs.map((c) => c.uuid);
    const staging: CatalogBatchStaging = {
      ...full,
      climbs: changedClimbs.filter((c) => !statsOnly.has(c.uuid)),
      stats: full.stats.filter((s) => affected.has(s.climbUuid)),
      holds: full.holds.filter((h) => affected.has(h.climbUuid) && !statsOnly.has(h.climbUuid)),
      aliases: full.aliases.filter((row) =>
        moonBoardVariantMethod(row.source)
          ? variantAliases.has(row.aliasUuid)
          : affected.has(row.canonicalUuid) && !statsOnly.has(row.canonicalUuid),
      ),
      withdrawnClimbUuids: [...unlist],
    };
    // Do not retarget a live alias even if it doesn't have its own climb row.
    for (const row of staging.aliases) {
      const { aliasUuid, canonicalUuid } = row;
      // stageMethodVariant already proved any redirect of its own unlisted
      // row. No ordinary alias gets this exception.
      if (variantAliases.get(aliasUuid) === row) {
        continue;
      }
      if (aliases.has(aliasUuid) && terminalCanonicalUuid(aliasUuid, aliases) !== canonicalUuid) {
        throw new Error('Conflicting alias in daily capture');
      }
    }
    // Every alias of the winning angle must verify the same final grade,
    // even if this problem lost the duplicate contest.
    const grades = new Map(
      staging.stats.map((s) => [statsBatchKey(s.climbUuid, s.angle), s.displayDifficulty ?? null]),
    );
    const verificationTargets = targets.flatMap((target) => {
      const displayDifficulty = grades.get(statsBatchKey(target.climbUuid, target.angle));
      return displayDifficulty === undefined ? [] : [{ ...target, displayDifficulty }];
    });
    return {
      staging,
      affectedClimbUuids,
      variantAliases: [...variantAliases.values()].sort((a, b) => a.aliasUuid.localeCompare(b.aliasUuid)),
      statsOnly,
      legacyRepeats: legacy.owners,
      targets: verificationTargets,
      sourceDigest,
      changedProblemIds: [...changed].sort((a, b) => a - b),
      withdrawnOwners,
      unresolvedWithdrawals: blocked.size,
    };
  }
  return { observe, select };
}

/** Select before opening a transaction. A duplicate file cannot fail after an earlier file committed. */
export function dailyInputFiles(
  options: DailyCatalogOptions,
  holdsetup: number | undefined,
  dryRun: boolean,
  catalogDir: string,
  files: string[],
): string[] {
  if (!holdsetup || typeof options?.baselineDir !== 'string' || !options.baselineDir.trim()) {
    throw new Error('A daily import needs a holdsetup and baselineDir');
  }
  if (
    dryRun !== true &&
    (dryRun !== false || typeof options.expectedDigest !== 'string' || !/^[a-f0-9]{64}$/.test(options.expectedDigest))
  ) {
    throw new Error('A live daily import needs a rehearsal digest');
  }
  const matching = files.filter(
    (file) => JSON.parse(readFileSync(join(catalogDir, file), 'utf8')).holdsetup === holdsetup,
  );
  if (matching.length !== 1) {
    throw new Error('Expected exactly one daily capture for the selected setup');
  }
  return matching;
}
