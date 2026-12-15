import { and, asc, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { boardSerialClaims as claims, gymMembers, gyms, userBoards, userProfiles, users } from '@boardsesh/db/schema';
import { db } from '../../../db/client';
import { claimPhotoKey, privateClaimStorageAvailable } from '../../../services/board-serial-claims';
import { deleteFromS3 } from '../../../storage/s3';
import { applyRateLimit } from '../shared/helpers';
import { requireAdmin } from './roles';

export const boardSerialClaimQueries = {
  adminBoardSerialClaims: async (_: unknown, args: { offset?: number | null }, ctx: ConnectionContext) => {
    await requireAdmin(ctx);
    await applyRateLimit(ctx, 30, 'adminBoardSerialClaims');
    const offset = z
      .number()
      .int()
      .nonnegative()
      .parse(args.offset ?? 0);
    const pending = await db
      .select({
        uuid: claims.uuid,
        createdAt: claims.createdAt,
        claimantId: claims.claimantId,
        displayName: userProfiles.displayName,
        accountName: users.name,
        gymUuid: gyms.uuid,
        gymName: gyms.name,
        gymOwner: gyms.ownerId,
        staffRole: gymMembers.role,
        gymDeleted: gyms.deletedAt,
        gymMerged: gyms.mergedIntoGymId,
        gymId: gyms.id,
        boardUuid: userBoards.uuid,
        boardName: userBoards.name,
        boardSlug: userBoards.slug,
        boardDeleted: userBoards.deletedAt,
        boardMerged: userBoards.mergedIntoBoardUuid,
        boardGymId: userBoards.gymId,
        serialNumber: claims.serialNumber,
        hasPhoto: claims.hasPhoto,
      })
      .from(claims)
      .leftJoin(gyms, eq(gyms.id, claims.gymId))
      .leftJoin(userBoards, eq(userBoards.id, claims.boardId))
      .leftJoin(users, eq(users.id, claims.claimantId))
      .leftJoin(userProfiles, eq(userProfiles.userId, claims.claimantId))
      .leftJoin(gymMembers, and(eq(gymMembers.gymId, claims.gymId), eq(gymMembers.userId, claims.claimantId)))
      .where(isNull(claims.reviewedAt))
      .orderBy(asc(claims.createdAt), asc(claims.uuid))
      .limit(50)
      .offset(offset);
    return pending.map((row) => ({
      uuid: row.uuid,
      createdAt: row.createdAt.toISOString(),
      claimantName: row.displayName || row.accountName,
      gymUuid: row.gymUuid,
      gymName: row.gymName,
      boardUuid: row.boardUuid,
      boardName: row.boardName,
      boardSlug: row.boardSlug,
      currentTarget: Boolean(
        row.gymUuid &&
        row.boardUuid &&
        !row.gymDeleted &&
        !row.boardDeleted &&
        !row.gymMerged &&
        !row.boardMerged &&
        row.boardGymId === row.gymId &&
        row.claimantId &&
        (row.claimantId === row.gymOwner || row.staffRole === 'admin'),
      ),
      serialNumber: row.serialNumber!,
      hasPhoto: row.hasPhoto,
    }));
  },
};

export const boardSerialClaimMutations = {
  closeBoardSerialClaim: async (_: unknown, args: { claimUuid: string }, ctx: ConnectionContext) => {
    await requireAdmin(ctx);
    await applyRateLimit(ctx, 20, 'closeBoardSerialClaim');
    const claimUuid = z.uuid().parse(args.claimUuid);
    const condition = and(eq(claims.uuid, claimUuid), isNull(claims.reviewedAt));
    const [claim] = await db.select({ uuid: claims.uuid, hasPhoto: claims.hasPhoto }).from(claims).where(condition);
    if (!claim) {
      return false;
    }
    // S3 deletion is idempotent. Keep the request pending on storage failure
    // so the reviewer can retry cleanup. No board fields are changed here.
    if (claim.hasPhoto) {
      if (!privateClaimStorageAvailable()) {
        throw new Error('Private storage unavailable');
      }
      await deleteFromS3('private', claimPhotoKey(claim.uuid));
    }
    const [closed] = await db
      .update(claims)
      .set({ reviewedBy: ctx.userId!, reviewedAt: new Date(), serialNumber: null, hasPhoto: false })
      .where(condition)
      .returning({ uuid: claims.uuid });
    return Boolean(closed);
  },
};
