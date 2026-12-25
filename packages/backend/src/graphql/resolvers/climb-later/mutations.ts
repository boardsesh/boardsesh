import { and, eq, lte, sql } from 'drizzle-orm';
import { GraphQLError } from 'graphql';
import type { z } from 'zod';
import type { AddClimbLaterInput, ConnectionContext, RemoveClimbLaterInput } from '@boardsesh/shared-schema';
import { userClimbLater } from '@boardsesh/db/schema';
import { db } from '../../../db/client';
import { applyRateLimit, requireAuthenticated, validateInput } from '../shared/helpers';
import { lockSprayClimbAgainstDelete } from '../climbs/spray-climb-lock';
import { refuseWhenFull, savesOfClimb } from './limit';
import {
  AddClimbLaterInputSchema,
  ClearClimbLaterSavedBeforeSchema,
  InputValidationError,
  RemoveClimbLaterInputSchema,
} from '../../../validation/schemas';

/** A phone whose clock runs ahead saved it now: a later time would outlive the sends that follow. */
function savedAtOrNow(savedAt: string | null | undefined): Date {
  const now = new Date();
  const sent = savedAt ? new Date(savedAt) : now;
  return sent > now ? now : sent;
}

/**
 * Bad input with the code that says so. A queued write that is refused without one
 * is sent again, ten times, and holds up every write queued behind it.
 */
function validateWrite<T>(schema: z.ZodSchema<T>, input: unknown, fieldName: string): T {
  try {
    return validateInput(schema, input, fieldName);
  } catch (error) {
    if (error instanceof InputValidationError) {
      throw new GraphQLError(error.message, { extensions: { code: 'BAD_USER_INPUT' } });
    }
    throw error;
  }
}

export const climbLaterMutations = {
  addClimbLater: async (
    _: unknown,
    { input }: { input: AddClimbLaterInput },
    ctx: ConnectionContext,
  ): Promise<boolean> => {
    requireAuthenticated(ctx);
    await applyRateLimit(ctx, 120, 'addClimbLater');
    const { boardType, climbUuid, angle, isMirror, savedAt } = validateWrite(AddClimbLaterInputSchema, input, 'input');
    const seen = { angle: angle ?? null, isMirror: isMirror ?? false, savedAt: savedAtOrNow(savedAt) };

    await db.transaction(async (tx) => {
      // A spray climb can be hard-deleted while a queued save waits on a phone.
      // Hold the climb, or refuse with CLIMB_NOT_FOUND so the save is dropped.
      // Any other uuid is kept as sent, known or not, as a favourite is.
      if (boardType === 'spray') {
        await lockSprayClimbAgainstDelete(tx, climbUuid);
      }
      await refuseWhenFull(tx, ctx.userId!, boardType, climbUuid);
      await tx
        .insert(userClimbLater)
        .values({ userId: ctx.userId!, boardType, climbUuid, ...seen })
        .onConflictDoUpdate({
          target: [userClimbLater.userId, userClimbLater.boardType, userClimbLater.climbUuid],
          set: seen,
          // Queued saves can arrive in any order, and more than once.
          setWhere: sql`excluded.saved_at > ${userClimbLater.savedAt}`,
        });
    });
    return true;
  },

  removeClimbLater: async (
    _: unknown,
    { input }: { input: RemoveClimbLaterInput },
    ctx: ConnectionContext,
  ): Promise<boolean> => {
    requireAuthenticated(ctx);
    await applyRateLimit(ctx, 120, 'removeClimbLater');
    const { boardType, climbUuid, savedAt } = validateWrite(RemoveClimbLaterInputSchema, input, 'input');

    // The list shows one entry for every duplicate of the climb that was saved,
    // so all of them go, each leaving a tombstone for the uuid the phone holds.
    await db.delete(userClimbLater).where(
      and(
        await savesOfClimb(db, ctx.userId!, boardType, climbUuid),
        // A later save, made on another phone since, stays.
        savedAt ? lte(userClimbLater.savedAt, new Date(savedAt)) : undefined,
      ),
    );
    return true;
  },

  clearClimbLater: async (
    _: unknown,
    { savedBefore }: { savedBefore: string },
    ctx: ConnectionContext,
  ): Promise<number> => {
    requireAuthenticated(ctx);
    await applyRateLimit(ctx, 10, 'clearClimbLater');
    const validatedSavedBefore = validateWrite(ClearClimbLaterSavedBeforeSchema, savedBefore, 'savedBefore');
    const removed = await db
      .delete(userClimbLater)
      .where(and(eq(userClimbLater.userId, ctx.userId!), lte(userClimbLater.savedAt, new Date(validatedSavedBefore))))
      .returning({ id: userClimbLater.id });
    return removed.length;
  },
};
