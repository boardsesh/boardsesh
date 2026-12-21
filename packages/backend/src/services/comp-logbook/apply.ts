import { and, eq, inArray, sql } from 'drizzle-orm';
import { acquireUserTickMutationLock } from '@boardsesh/db/queries';
import { parseClimbedAt, reconcileImportedTicks } from '@boardsesh/db/queries/sessions/inferred';
import * as dbSchema from '@boardsesh/db/schema';
import { db } from '../../db/client';
import type { DbTransaction } from '../../db/after-commit';
import { deleteTickSocialRows } from '../../graphql/resolvers/ticks/tick-social-cleanup';
import { logger } from '../../utils/logger';
import type { CompTickFields, PlannedCompTick } from './plan';

/**
 * One climber's share of a comp category's logbook write, in one transaction
 * under their per-climber tick lock (docs/product/gym-comps.md, "Logbook
 * ticks"). The `comp_logbook_ticks` ledger says which ticks are the writer's:
 *
 * - no ledger row: insert the tick and its ledger row;
 * - ledger row, tick gone: the climber deleted it; never write it again;
 * - ledger row, tick's `COALESCE(edited_at, updated_at)` no longer the stamp
 *   the writer left: the climber edited it; leave it for good;
 * - otherwise the tick is the writer's own: update it to the plan, or delete it
 *   (and the ledger row) when the plan no longer owes it.
 */

const ticks = dbSchema.boardseshTicks;
const ledger = dbSchema.compLogbookTicks;

/** The transaction's start as the zoneless tick columns store it. */
const TRANSACTION_START = sql`now()::timestamp`;

export type CompTickWriteResult = {
  inserted: number;
  updated: number;
  removed: number;
  /** Ticks the climber edited or deleted, left as they are. */
  keptByClimber: number;
  /** Stats keys whose counts may have moved, for the recompute after commit. */
  statsKeys: { boardType: string; climbUuid: string; angle: number }[];
  boardIds: { boardId: number; boardType: string }[];
  detachedBetaLinks: boolean;
};

/** A stored tick's writer-owned fields. Its board goes null if the board is deleted. */
type StoredTickFields = Omit<CompTickFields, 'boardId'> & { boardId: number | null };

type OwnedTick = {
  tickUuid: string;
  untouched: boolean;
  fields: StoredTickFields & { climbedAtText: string };
};

function tickValues(fields: CompTickFields) {
  return {
    boardType: fields.boardType,
    climbUuid: fields.climbUuid,
    angle: fields.angle,
    isMirror: fields.isMirror,
    boardId: fields.boardId,
    status: fields.status,
    attemptCount: fields.attemptCount,
    climbedAt: fields.climbedAt.toISOString(),
  };
}

function sameFields(current: OwnedTick['fields'], wanted: CompTickFields): boolean {
  return (
    current.boardType === wanted.boardType &&
    current.climbUuid === wanted.climbUuid &&
    current.angle === wanted.angle &&
    current.isMirror === wanted.isMirror &&
    current.boardId === wanted.boardId &&
    current.status === wanted.status &&
    current.attemptCount === wanted.attemptCount &&
    current.climbedAt.getTime() === wanted.climbedAt.getTime()
  );
}

/** The writer's ticks for these entrants that still exist, locked, with whether the climber has touched them. */
async function loadOwnedTicks(tx: DbTransaction, userId: string, entrantIds: number[]) {
  const ledgerRows = await tx
    .select({ tickUuid: ledger.tickUuid })
    .from(ledger)
    .where(and(eq(ledger.userId, userId), inArray(ledger.entrantId, entrantIds)))
    .for('update');
  const ledgerUuids = new Set(ledgerRows.map((row) => row.tickUuid));
  if (ledgerUuids.size === 0) {
    return { ledgerUuids, owned: new Map<string, OwnedTick>() };
  }
  const rows = await tx
    .select({
      tickUuid: ticks.uuid,
      untouched: sql<boolean>`COALESCE(${ticks.editedAt}, ${ticks.updatedAt}) = ${ledger.contentStamp}`,
      boardType: ticks.boardType,
      climbUuid: ticks.climbUuid,
      angle: ticks.angle,
      isMirror: ticks.isMirror,
      boardId: ticks.boardId,
      status: ticks.status,
      attemptCount: ticks.attemptCount,
      climbedAt: ticks.climbedAt,
    })
    .from(ticks)
    .innerJoin(ledger, eq(ledger.tickUuid, ticks.uuid))
    .where(and(eq(ticks.userId, userId), inArray(ticks.uuid, [...ledgerUuids])))
    .for('update', { of: ticks });
  const owned = new Map<string, OwnedTick>();
  for (const row of rows) {
    owned.set(row.tickUuid, {
      tickUuid: row.tickUuid,
      untouched: row.untouched,
      fields: {
        boardType: row.boardType,
        climbUuid: row.climbUuid,
        angle: row.angle,
        isMirror: row.isMirror ?? false,
        boardId: row.boardId,
        status: row.status,
        attemptCount: row.attemptCount,
        climbedAt: parseClimbedAt(row.climbedAt),
        climbedAtText: row.climbedAt,
      },
    });
  }
  return { ledgerUuids, owned };
}

async function insertTick(tx: DbTransaction, planned: PlannedCompTick): Promise<boolean> {
  const [inserted] = await tx
    .insert(ticks)
    .values({ uuid: planned.tickUuid, userId: planned.userId, origin: 'comp', ...tickValues(planned.fields) })
    .onConflictDoNothing({ target: ticks.uuid })
    .returning({ uuid: ticks.uuid });
  if (!inserted) {
    // Only a tick someone saved with this exact uuid can be in the way; it is not ours to touch.
    logger.warn('[CompLogbook] A tick already holds the planned uuid; skipped', { tickUuid: planned.tickUuid });
    return false;
  }
  await tx.insert(ledger).values({
    tickUuid: planned.tickUuid,
    entrantId: planned.entrantId,
    rungId: planned.rungId,
    userId: planned.userId,
    recordedBy: planned.recordedBy,
    contentStamp: TRANSACTION_START,
  });
  return true;
}

/** Write one climber's ticks for one category. `entrantIds` are their entries in it (normally one). */
export async function applyCompTicksForUser(
  userId: string,
  entrantIds: number[],
  planned: PlannedCompTick[],
): Promise<CompTickWriteResult> {
  return db.transaction(async (tx) => {
    // Background writer: wait for the climber's live saves rather than time out (user-tick-mutation-lock.ts).
    await acquireUserTickMutationLock(tx, userId);
    const { ledgerUuids, owned } = await loadOwnedTicks(tx, userId, entrantIds);
    const result: CompTickWriteResult = {
      inserted: 0,
      updated: 0,
      removed: 0,
      keptByClimber: 0,
      statsKeys: [],
      boardIds: [],
      detachedBetaLinks: false,
    };
    const touchedClimbedAts: string[] = [];
    const writtenUuids: string[] = [];
    const affected: StoredTickFields[] = [];
    const plannedUuids = new Set(planned.map((tick) => tick.tickUuid));

    for (const tick of planned) {
      const current = owned.get(tick.tickUuid);
      if (!ledgerUuids.has(tick.tickUuid)) {
        if (await insertTick(tx, tick)) {
          result.inserted += 1;
          writtenUuids.push(tick.tickUuid);
          touchedClimbedAts.push(tick.fields.climbedAt.toISOString());
          affected.push(tick.fields);
        }
      } else if (!current || !current.untouched) {
        result.keptByClimber += 1;
      } else if (!sameFields(current.fields, tick.fields)) {
        await tx.update(ticks).set(tickValues(tick.fields)).where(eq(ticks.uuid, tick.tickUuid));
        await tx
          .update(ledger)
          .set({ recordedBy: tick.recordedBy, updatedAt: new Date() })
          .where(eq(ledger.tickUuid, tick.tickUuid));
        result.updated += 1;
        writtenUuids.push(tick.tickUuid);
        touchedClimbedAts.push(current.fields.climbedAtText, tick.fields.climbedAt.toISOString());
        affected.push(current.fields, tick.fields);
      }
    }

    const removable = [...owned.values()].filter((tick) => tick.untouched && !plannedUuids.has(tick.tickUuid));
    if (removable.length > 0) {
      const removedUuids = removable.map((tick) => tick.tickUuid);
      result.detachedBetaLinks = (await deleteTickSocialRows(tx, removedUuids)).detachedBetaLinks;
      // The delete trigger writes the offline tombstones.
      await tx.delete(ticks).where(and(eq(ticks.userId, userId), inArray(ticks.uuid, removedUuids)));
      await tx.delete(ledger).where(inArray(ledger.tickUuid, removedUuids));
      result.removed = removable.length;
      for (const tick of removable) {
        touchedClimbedAts.push(tick.fields.climbedAtText);
        affected.push(tick.fields);
      }
    }
    result.keptByClimber += [...ledgerUuids].filter(
      (uuid) => !plannedUuids.has(uuid) && !owned.get(uuid)?.untouched,
    ).length;

    if (touchedClimbedAts.length > 0) {
      await reconcileImportedTicks(tx, userId, touchedClimbedAts, { logger });
    }
    if (writtenUuids.length > 0) {
      // Offline pull pages by (updated_at, id): move this write's stamps past the lock wait (offline-sync-stamps.ts).
      await tx
        .update(ticks)
        .set({ updatedAt: sql`clock_timestamp()` })
        .where(
          and(eq(ticks.userId, userId), inArray(ticks.uuid, writtenUuids), eq(ticks.updatedAt, TRANSACTION_START)),
        );
      // Last, after the session regroup and the stamp: the value a later run compares against.
      await tx
        .update(ledger)
        .set({ contentStamp: sql`COALESCE(${ticks.editedAt}, ${ticks.updatedAt})` })
        .from(ticks)
        .where(and(eq(ticks.uuid, ledger.tickUuid), inArray(ledger.tickUuid, writtenUuids)));
    }
    result.statsKeys = distinctBy(affected, (fields) => `${fields.boardType}|${fields.climbUuid}|${fields.angle}`).map(
      ({ boardType, climbUuid, angle }) => ({ boardType, climbUuid, angle }),
    );
    result.boardIds = distinctBy(affected, (fields) => String(fields.boardId)).flatMap(({ boardId, boardType }) =>
      boardId === null ? [] : [{ boardId, boardType }],
    );
    return result;
  });
}

function distinctBy<Item>(items: Item[], keyOf: (item: Item) => string): Item[] {
  const seen = new Map<string, Item>();
  for (const item of items) {
    if (!seen.has(keyOf(item))) {
      seen.set(keyOf(item), item);
    }
  }
  return [...seen.values()];
}
