import { eq, and, sql } from 'drizzle-orm';
import type {
  ConnectionContext,
  ToggleFavoriteInput,
  ToggleFavoriteResult,
  AddFavoriteInput,
  RemoveFavoriteInput,
} from '@boardsesh/shared-schema';
import { db } from '../../../db/client';
import * as dbSchema from '@boardsesh/db/schema';
import { requireAuthenticated, validateInput } from '../shared/helpers';
import { lockSprayClimbAgainstDelete } from '../climbs/spray-climb-lock';
import { deleteSavedClimb } from '../climb-later/saved-climbs';
import {
  ToggleFavoriteInputSchema,
  AddFavoriteInputSchema,
  RemoveFavoriteInputSchema,
} from '../../../validation/schemas';

// Separate advisory-lock namespace ("FAVS"). The transaction lock serializes
// one user's writes to one climb across backend instances, even before the
// database has a unique (user_id, climb_uuid) index. Hash collisions only
// serialize unrelated favorites; they cannot mix their rows.
const FAVORITE_LOCK_NAMESPACE = 0x46415653;

/**
 * Every write to `user_favorites`, the store behind Climb later. Taking a climb off
 * takes every angle and every duplicate of it (`deleteSavedClimb`).
 */
export async function writeFavorite(
  userId: string,
  input: AddFavoriteInput,
  operation: 'add' | 'remove' | 'toggle',
): Promise<boolean> {
  return db.transaction(async (transaction) => {
    const lockKey = JSON.stringify([userId, input.climbUuid]);
    await transaction.execute(sql`SELECT pg_advisory_xact_lock(${FAVORITE_LOCK_NAMESPACE}, hashtext(${lockKey}))`);
    const favoriteKey = and(
      eq(dbSchema.userFavorites.userId, userId),
      eq(dbSchema.userFavorites.climbUuid, input.climbUuid),
    );

    if (operation === 'remove') {
      await deleteSavedClimb(transaction, userId, input.climbUuid);
      return false;
    }

    const [existingFavorite] = await transaction
      .select({ id: dbSchema.userFavorites.id })
      .from(dbSchema.userFavorites)
      .where(favoriteKey)
      .limit(1);
    if (existingFavorite) {
      if (operation === 'toggle') {
        await deleteSavedClimb(transaction, userId, input.climbUuid);
        return false;
      }
      return true;
    }

    const [climb] = await transaction
      .select({ boardType: dbSchema.boardClimbs.boardType })
      .from(dbSchema.boardClimbs)
      .where(eq(dbSchema.boardClimbs.uuid, input.climbUuid))
      .limit(1);
    // A spray climb can be hard-deleted by its setter (`deleteClimb`, #5960),
    // and a favourite queued offline can drain after that. Hold the climb for
    // the rest of this transaction, or refuse with CLIMB_NOT_FOUND (the drainer
    // dead-letters it) instead of leaving a heart no tombstone will ever clear.
    // Either signal counts: the client's board name, or the catalogue row.
    // Catalogue climbs stay fail-open below.
    if (input.boardName === 'spray' || climb?.boardType === 'spray') {
      await lockSprayClimbAgainstDelete(transaction, input.climbUuid);
    }
    const inserted = await transaction
      .insert(dbSchema.userFavorites)
      .values({
        userId,
        climbUuid: input.climbUuid,
        // Old Postgres and SQLite schemas require both fields. The catalog's
        // board also keeps legacy list/export readers working through rollout.
        // Unknown catalog climbs remain accepted, as they were before this change.
        boardName: climb?.boardType ?? input.boardName ?? '',
        angle: input.angle ?? 0,
      })
      // Do not name either unique key: this writer must work with the old
      // four-column index, the new two-column index, or both during rollout.
      .onConflictDoNothing()
      .returning({ id: dbSchema.userFavorites.id });

    if (operation === 'toggle' && inserted.length === 0) {
      // An older backend that does not take the lock can still race us while
      // this compatibility release rolls out. Reconcile an insert conflict
      // as the second toggle instead of reporting a heart we did not add.
      await deleteSavedClimb(transaction, userId, input.climbUuid);
      return false;
    }
    return true;
  });
}

export const favoriteMutations = {
  toggleFavorite: async (
    _: unknown,
    { input }: { input: ToggleFavoriteInput },
    ctx: ConnectionContext,
  ): Promise<ToggleFavoriteResult> => {
    requireAuthenticated(ctx);
    validateInput(ToggleFavoriteInputSchema, input, 'input');
    return { favorited: await writeFavorite(ctx.userId!, input, 'toggle') };
  },

  // Idempotent across board/angle variants and safe for queued offline retries.
  addFavorite: async (_: unknown, { input }: { input: AddFavoriteInput }, ctx: ConnectionContext): Promise<boolean> => {
    requireAuthenticated(ctx);
    validateInput(AddFavoriteInputSchema, input, 'input');
    await writeFavorite(ctx.userId!, input, 'add');
    return true;
  },

  removeFavorite: async (
    _: unknown,
    { input }: { input: RemoveFavoriteInput },
    ctx: ConnectionContext,
  ): Promise<boolean> => {
    requireAuthenticated(ctx);
    validateInput(RemoveFavoriteInputSchema, input, 'input');
    await writeFavorite(ctx.userId!, input, 'remove');
    return true;
  },
};
