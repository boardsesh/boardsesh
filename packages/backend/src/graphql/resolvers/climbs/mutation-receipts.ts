import { and, eq, sql } from 'drizzle-orm';
import { GraphQLError } from 'graphql';
import { z } from 'zod';
import { boardClimbs, climbMutationReceipts } from '@boardsesh/db/schema';
import { sprayClimbVisibilityCondition } from '@boardsesh/db/queries';
import type { ConnectionContext, UpdateClimbResult } from '@boardsesh/shared-schema';
import { db } from '../../../db/client';
import { BoardNameSchema, UUIDSchema } from '../../../validation/schemas/primitives';
import { applyRateLimit, requireAuthenticated } from '../shared/helpers';

type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];
export type ClimbUpdateDatabase = typeof db | Transaction;

/** Serialize one operation before any mutable eligibility checks, and commit
 * its receipt atomically with the edit. A replay never writes climb content. */
export async function withClimbUpdateReceipt(
  identity: {
    clientMutationId: string;
    uuid: string;
    boardType: string;
    userId: string;
    sprayWallUuid?: string | null;
  },
  update: (transaction: Transaction) => Promise<UpdateClimbResult>,
): Promise<UpdateClimbResult> {
  return db.transaction(async (transaction) => {
    const operationKey = `update:${identity.clientMutationId}`;
    await transaction.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${operationKey}, 0))`);
    const [receipt] = await transaction
      .select()
      .from(climbMutationReceipts)
      .where(eq(climbMutationReceipts.operationKey, operationKey));
    if (receipt) {
      if (
        receipt.userId !== identity.userId ||
        receipt.climbUuid !== identity.uuid ||
        receipt.boardType !== identity.boardType ||
        !receipt.result
      ) {
        throw new GraphQLError('Climb operation identity is unavailable', {
          extensions: { code: 'CLIMB_ID_CONFLICT' },
        });
      }
      // A receipt is acknowledgment, never permission: check current ownership
      // and wall access, but not the edit window or an archived wall's write gate.
      const [climb] = await transaction
        .select({ uuid: boardClimbs.uuid })
        .from(boardClimbs)
        .where(
          and(
            eq(boardClimbs.uuid, identity.uuid),
            eq(boardClimbs.boardType, identity.boardType),
            eq(boardClimbs.userId, identity.userId),
            sprayClimbVisibilityCondition(boardClimbs, identity.userId, identity.sprayWallUuid),
          ),
        );
      if (!climb) {
        throw new GraphQLError('Climb not found', { extensions: { code: 'CLIMB_NOT_FOUND' } });
      }
      return receipt.result;
    }
    const result = await update(transaction);
    await transaction.insert(climbMutationReceipts).values({
      operationKey,
      climbUuid: identity.uuid,
      boardType: identity.boardType,
      userId: identity.userId,
      result,
    });
    return result;
  });
}

const receiptIdentity = z.object({
  clientMutationId: UUIDSchema,
  climbUuid: z.string().min(1).max(100),
  boardType: BoardNameSchema,
  sprayWallUuid: UUIDSchema.nullish(),
});

/**
 * A timeout can mean the edit never arrived. Read the primary without entering
 * the replay path, which would apply a missing edit over any newer changes.
 * Check access and the receipt in one snapshot. An absent, mismatched or
 * inaccessible receipt always returns the same answer.
 */
export async function climbUpdateReceipt(
  _: unknown,
  args: unknown,
  ctx: ConnectionContext,
): Promise<UpdateClimbResult | null> {
  requireAuthenticated(ctx);
  await applyRateLimit(ctx, 20, 'climbUpdateReceipt');
  const identity = receiptIdentity.safeParse(args);
  if (!identity.success || !ctx.userId) {
    return null;
  }
  const { clientMutationId, climbUuid, boardType, sprayWallUuid } = identity.data;
  const [receipt] = await db
    .select({ result: climbMutationReceipts.result })
    .from(climbMutationReceipts)
    .innerJoin(
      boardClimbs,
      and(
        eq(boardClimbs.uuid, climbMutationReceipts.climbUuid),
        eq(boardClimbs.boardType, climbMutationReceipts.boardType),
        eq(boardClimbs.userId, climbMutationReceipts.userId),
      ),
    )
    .where(
      and(
        eq(climbMutationReceipts.operationKey, 'update:' + clientMutationId),
        eq(climbMutationReceipts.userId, ctx.userId),
        eq(climbMutationReceipts.boardType, boardType),
        eq(climbMutationReceipts.climbUuid, climbUuid),
        sprayClimbVisibilityCondition(boardClimbs, ctx.userId, sprayWallUuid),
      ),
    );
  return receipt?.result?.uuid === climbUuid ? receipt.result : null;
}
