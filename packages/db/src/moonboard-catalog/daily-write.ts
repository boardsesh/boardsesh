import { createHash } from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import { boardClimbs as climbs, boardClimbStats as stats } from '../schema/boards/unified.js';
import { statsBatchKey } from './catalog-helpers.js';
import { writeCatalogBoard, type CatalogTx } from './board-writes.js';
import type { dailySelection, DailyCatalogResult } from './daily.js';

type DailySelection = ReturnType<ReturnType<typeof dailySelection>['select']>;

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
  const { affectedClimbUuids, statsOnly } = selection;
  const unlistedClimbUuids = staging.withdrawnClimbUuids;
  const keys = [...affectedClimbUuids, ...unlistedClimbUuids].sort();
  const digest = createHash('sha256').update(sourceDigest);
  digest.update(JSON.stringify([layoutId, affectedClimbUuids, unlistedClimbUuids, targets]));
  const unlisted = new Set(unlistedClimbUuids);
  const requiredStats = new Set(
    staging.stats.filter((s) => statsOnly.has(s.climbUuid)).map((s) => statsBatchKey(s.climbUuid, s.angle)),
  );
  for (let i = 0; i < keys.length; i += 2000) {
    const scope = keys.slice(i, i + 2000);
    const existing = await tx
      .select({
        uuid: climbs.uuid,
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
      if (
        row.boardType !== 'moonboard' ||
        row.owner !== null ||
        row.layout !== layoutId ||
        (!row.listed && !unlisted.has(row.uuid))
      ) {
        throw new Error('Daily catalog encountered an unexpected climb owner or layout');
      }
    }
    digest.update(JSON.stringify(existing));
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
      requiredStats.delete(statsBatchKey(row.uuid, row.angle));
    }
    digest.update(JSON.stringify(upstream));
  }
  if (requiredStats.size) {
    throw new Error('Missing catalog stats for a repeated move');
  }
  const written = { climbs: 0, stats: 0, aliases: 0, holds: 0, unlisted: 0 };
  written.unlisted = await writeCatalogBoard(tx, staging, written);
  const result = digest.update(JSON.stringify(written)).digest('hex');
  if (expectedDigest !== undefined && result !== expectedDigest) {
    throw new Error('Daily changes differ from rehearsal. Rehearse this setup again.');
  }
  return { digest: result, written, targets, affectedClimbUuids, unlistedClimbUuids, unresolvedWithdrawals };
}
