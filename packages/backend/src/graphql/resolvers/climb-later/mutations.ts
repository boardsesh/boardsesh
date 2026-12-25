import { sql } from 'drizzle-orm';
import { GraphQLError } from 'graphql';
import type { z } from 'zod';
import type {
  AddClimbLaterInput,
  ClearClimbLaterListInput,
  ClearClimbLaterListResult,
  ConnectionContext,
  RemoveClimbLaterInput,
} from '@boardsesh/shared-schema';
import { executeRows } from '@boardsesh/db/client';
import { withSerialPlan } from '@boardsesh/db/queries';
import { db } from '../../../db/client';
import { applyRateLimit, requireAuthenticated, validateInput } from '../shared/helpers';
import { writeFavorite } from '../favorites/mutations';
import {
  AddClimbLaterInputSchema,
  ClearClimbLaterListInputSchema,
  InputValidationError,
  RemoveClimbLaterInputSchema,
} from '../../../validation/schemas';
import { clearSavedClimbsSql } from './saved-climbs';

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
  /**
   * `addFavorite` under the name test builds knew it by, and that writes still
   * waiting on a phone are queued under. The mirror and the time of the tap are
   * read and dropped: a favourite holds neither.
   */
  addClimbLater: async (
    _: unknown,
    { input }: { input: AddClimbLaterInput },
    ctx: ConnectionContext,
  ): Promise<boolean> => {
    requireAuthenticated(ctx);
    await applyRateLimit(ctx, 120, 'addClimbLater');
    const { boardType, climbUuid, angle } = validateWrite(AddClimbLaterInputSchema, input, 'input');
    await writeFavorite(ctx.userId!, { boardName: boardType, climbUuid, angle }, 'add');
    return true;
  },

  /** `removeFavorite`, for the same writes. */
  removeClimbLater: async (
    _: unknown,
    { input }: { input: RemoveClimbLaterInput },
    ctx: ConnectionContext,
  ): Promise<boolean> => {
    requireAuthenticated(ctx);
    await applyRateLimit(ctx, 120, 'removeClimbLater');
    const { boardType, climbUuid } = validateWrite(RemoveClimbLaterInputSchema, input, 'input');
    await writeFavorite(ctx.userId!, { boardName: boardType, climbUuid }, 'remove');
    return true;
  },

  /**
   * Refused. Only test builds from before the list became the climber's favourites
   * send it. Their confirm counted the few climbs saved in that build, and running
   * it would delete every climb the climber ever hearted.
   */
  clearClimbLater: async (_: unknown, __: { savedBefore: string }, ctx: ConnectionContext): Promise<number> => {
    requireAuthenticated(ctx);
    throw new GraphQLError('Update Boardsesh to clear this list. It now holds every climb you ever liked.', {
      extensions: { code: 'CLIENT_UPDATE_REQUIRED' },
    });
  },

  clearClimbLaterList: async (
    _: unknown,
    { input }: { input: ClearClimbLaterListInput },
    ctx: ConnectionContext,
  ): Promise<ClearClimbLaterListResult> => {
    requireAuthenticated(ctx);
    await applyRateLimit(ctx, 10, 'clearClimbLaterList');
    const { scope, savedBefore } = validateWrite(ClearClimbLaterListInputSchema, input, 'input');
    const removed = await withSerialPlan(db, (tx) =>
      executeRows<{ board_type: string; climb_uuid: string }>(
        tx,
        clearSavedClimbsSql(ctx.userId!, { savedBefore, onlySent: scope === 'SENT' }),
      ),
    );
    return { removed: removed.map((row) => ({ boardType: row.board_type, climbUuid: row.climb_uuid })) };
  },
};
