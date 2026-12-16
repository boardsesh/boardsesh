import { createHash } from 'node:crypto';
import { getMoonBoardMethod } from '@boardsesh/shared-schema/characteristics';
import { and, eq, inArray } from 'drizzle-orm';
import {
  boardClimbAliases as aliases,
  boardClimbs as climbs,
  boardClimbStats as stats,
} from '../schema/boards/unified.js';
import { verifyLegacyOwner } from './daily-legacy-repeats.js';
import { statsBatchKey } from './catalog-helpers.js';
import { writeCatalogBoard, type CatalogTx } from './board-writes.js';
import type { dailySelection, DailyCatalogResult } from './daily.js';

type DailySelection = ReturnType<ReturnType<typeof dailySelection>['select']>;

function readVariantAliases(tx: CatalogTx, rows: DailySelection['variantAliases']) {
  const keys = rows.map((row) => row.aliasUuid);
  return tx
    .select({ alias: aliases.aliasUuid, uuid: aliases.canonicalUuid, source: aliases.source })
    .from(aliases)
    .where(and(eq(aliases.boardType, 'moonboard'), inArray(aliases.aliasUuid, keys)))
    .orderBy(aliases.aliasUuid)
    .for('update');
}

/**
 * Rehearse the write itself. A live run must match the same source bytes,
 * resolved owners, existing data and write counts. The comparison happens
 * before commit in the transaction that owns the changes.
 */
export async function writeDailyBoard(
  tx: CatalogTx,
  selection: DailySelection,
  layoutId: number,
  expectedDigest: string | undefined,
): Promise<DailyCatalogResult> {
  const { staging, sourceDigest, targets, unresolvedWithdrawals } = selection;
  if (unresolvedWithdrawals && expectedDigest !== undefined) {
    throw new Error('Cannot publish a daily setup with unresolved withdrawals');
  }
  const { affectedClimbUuids, statsOnly, changedProblemIds, withdrawnOwners } = selection;
  const unlistings: DailyCatalogResult['unlistings'] = [];
  const unlistedClimbUuids = staging.withdrawnClimbUuids;
  const { variantAliases, legacyRepeats } = selection;
  for (const [uuid, owner] of legacyRepeats) {
    await verifyLegacyOwner(tx, uuid, owner);
  }
  const twinUuids = new Set(variantAliases.map((row) => row.canonicalUuid));
  const keys = [...new Set([...affectedClimbUuids, ...unlistedClimbUuids, ...twinUuids])].sort();
  const digest = createHash('sha256').update(sourceDigest);
  digest.update(JSON.stringify([layoutId, affectedClimbUuids, unlistedClimbUuids, targets]));
  if (legacyRepeats.size) {
    digest.update(JSON.stringify([...legacyRepeats]));
  }
  // A redirect of an existing alias and a new insert can have identical
  // counts and destinations. Bind the previous owner and method as well.
  for (let i = 0; i < variantAliases.length; i += 2000) {
    const rows = variantAliases.slice(i, i + 2000);
    digest.update(JSON.stringify([rows, await readVariantAliases(tx, rows)]));
  }
  const unlisted = new Set(unlistedClimbUuids);
  const requiredStats = new Set(
    staging.stats.filter((s) => statsOnly.has(s.climbUuid)).map((s) => statsBatchKey(s.climbUuid, s.angle)),
  );
  for (let i = 0; i < keys.length; i += 2000) {
    const scope = keys.slice(i, i + 2000);
    const existing = await tx
      .select({
        uuid: climbs.uuid,
        name: climbs.name,
        boardType: climbs.boardType,
        layout: climbs.layoutId,
        listed: climbs.isListed,
        owner: climbs.userId,
        description: climbs.description,
        characteristics: climbs.characteristics,
      })
      .from(climbs)
      .where(inArray(climbs.uuid, scope))
      .orderBy(climbs.uuid)
      .for('update');
    for (const row of existing) {
      twinUuids.delete(row.uuid);
      const legacy = legacyRepeats.get(row.uuid);
      if (legacy && (row.name !== legacy.name || getMoonBoardMethod(row.characteristics) !== legacy.method)) {
        throw new Error('Unverified legacy daily catalog climb');
      }
      if (
        row.boardType !== 'moonboard' ||
        row.owner !== null ||
        row.layout !== layoutId ||
        (!row.listed && !unlisted.has(row.uuid))
      ) {
        throw new Error('Daily catalog encountered an unexpected climb owner or layout');
      }
      // Same predicate as the UPDATE, with the row locked until commit.
      // An already hidden row still needs verification but is not a new edit.
      if (unlisted.has(row.uuid) && row.listed !== false) {
        const problemIds = withdrawnOwners.get(row.uuid);
        if (!problemIds?.length) {
          throw new Error('Missing daily withdrawal evidence');
        }
        unlistings.push({ climbUuid: row.uuid, problemIds: problemIds.sort((a, b) => a - b) });
      }
    }
    // Preserve the existing digest format for other setups. Legacy titles are bound above.
    digest.update(JSON.stringify(existing.map(({ name: _name, ...row }) => row)));
    // Native ascents and votes may legitimately change while the scheduler
    // runs. Compare manufacturer fields and let the writer merge live local data.
    const upstream = await tx
      .select({
        uuid: stats.climbUuid,
        angle: stats.angle,
        grade: stats.displayDifficulty,
        benchmark: stats.benchmarkDifficulty,
        average: stats.difficultyAverage,
        ascents: stats.upstreamAscensionistCount,
        quality: stats.upstreamQualityAverage,
      })
      .from(stats)
      .where(and(eq(stats.boardType, 'moonboard'), inArray(stats.climbUuid, scope)))
      .orderBy(stats.climbUuid, stats.angle)
      .for('update');
    for (const uuid of scope) {
      if (statsOnly.has(uuid) && !existing.some((row) => row.uuid === uuid)) {
        throw new Error('Missing catalog owner for a repeated move');
      }
    }
    for (const row of upstream) {
      const legacy = legacyRepeats.get(row.uuid);
      if (legacy) {
        const incoming = staging.stats.find((s) => s.climbUuid === row.uuid);
        if (
          !incoming ||
          incoming.angle !== row.angle ||
          incoming.upstreamAscensionistCount !== legacy.next ||
          (row.ascents !== legacy.previous && row.ascents !== legacy.next) ||
          row.grade !== incoming.displayDifficulty ||
          row.benchmark !== incoming.benchmarkDifficulty ||
          row.average !== incoming.difficultyAverage ||
          row.quality !== incoming.upstreamQualityAverage
        ) {
          throw new Error('Unverified legacy daily catalog stats');
        }
      }
      requiredStats.delete(statsBatchKey(row.uuid, row.angle));
    }
    digest.update(JSON.stringify(upstream));
  }
  // An unchanged baseline hole cannot become the target of a new alias.
  for (const row of staging.climbs) {
    twinUuids.delete(row.uuid);
  }
  if (twinUuids.size) {
    throw new Error('Missing listed twin for a daily method variant');
  }
  if (requiredStats.size) {
    throw new Error('Missing catalog stats for a repeated move');
  }
  const written = { climbs: 0, stats: 0, aliases: 0, holds: 0, unlisted: 0 };
  written.unlisted = await writeCatalogBoard(tx, staging, written);
  // A variant may have angles the twin has never had. Verify every redirect
  // and its method inside the transaction, independently of the twin's grades.
  for (let i = 0; i < variantAliases.length; i += 2000) {
    const expected = variantAliases.slice(i, i + 2000);
    const stored = await readVariantAliases(tx, expected);
    const byAlias = new Map(stored.map((r) => [r.alias, r]));
    for (const row of expected) {
      const found = byAlias.get(row.aliasUuid);
      if (found?.uuid !== row.canonicalUuid || found.source !== row.source) {
        throw new Error('Daily variant alias verification failed');
      }
    }
  }
  if (written.unlisted !== unlistings.length) {
    throw new Error('Daily unlisting count does not match the locked review');
  }
  const result = digest.update(JSON.stringify([written, changedProblemIds, unlistings])).digest('hex');
  if (expectedDigest !== undefined && result !== expectedDigest) {
    throw new Error('Daily changes differ from rehearsal. Rehearse this setup again.');
  }
  return {
    digest: result,
    written,
    targets,
    affectedClimbUuids,
    unlistedClimbUuids,
    changedProblemIds,
    unlistings,
    unresolvedWithdrawals,
  };
}
