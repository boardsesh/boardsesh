import { randomUUID } from 'node:crypto';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { boardSerialClaims, gyms, userBoards } from '@boardsesh/db/schema';
import { AURORA_BOARDS, GYM_PHOTO_MAX_UPLOAD_BYTES } from '@boardsesh/shared-schema';
import { db } from '../db/client';
import type { DbTransaction } from '../db/after-commit';
import { userCanAdminGym } from '../graphql/resolvers/social/gyms';
import { resourceAccessCondition } from './privacy';
import { BoardSerialSchema } from '../validation/schemas/primitives';
import { detectImageMimeType } from '../lib/image-mime';
import { reencodeUploadedImage, UndecodableImageError } from '../lib/image-resize';
import { deleteFromS3, uploadToS3 } from '../storage/s3';
import { readBucketConfig } from '../storage/bucket-config';
import { logger } from '../utils/logger';

export const serialClaimFields = z
  .object({
    gymUuid: z.uuid(),
    boardUuid: z.uuid(),
    serialNumber: BoardSerialSchema,
  })
  .strict();
type ClaimFields = z.infer<typeof serialClaimFields>;

export function claimPhotoKey(uuid: string): string {
  return `board-serial-claims/${uuid}.jpg`;
}

export function privateClaimStorageAvailable(): boolean {
  // Legacy AWS_* storage can be the public media bucket. Require a dedicated
  // private bucket even on development installs. Text-only claims work without it.
  try {
    const config = readBucketConfig('private');
    return (
      config?.source === 'prefixed' &&
      !config.publicBaseUrl &&
      config.bucketName !== readBucketConfig('media')?.bucketName &&
      config.bucketName !== readBucketConfig('snapshots')?.bucketName
    );
  } catch {
    return false;
  }
}

async function claimTarget(input: ClaimFields, userId: string, transaction?: DbTransaction) {
  const executor = transaction ?? db;
  const gymQuery = executor
    .select()
    .from(gyms)
    .where(and(eq(gyms.uuid, input.gymUuid), isNull(gyms.deletedAt), isNull(gyms.mergedIntoGymId)));
  const [gym] = transaction ? await gymQuery.for('share') : await gymQuery;
  if (!gym || !(await userCanAdminGym(gym, userId, executor, { lock: Boolean(transaction) }))) {
    return null;
  }
  const boardQuery = executor
    .select({ id: userBoards.id })
    .from(userBoards)
    .where(
      and(
        eq(userBoards.gymId, gym.id),
        eq(userBoards.uuid, input.boardUuid),
        isNull(userBoards.deletedAt),
        isNull(userBoards.mergedIntoBoardUuid),
        inArray(userBoards.boardType, [...AURORA_BOARDS]),
        resourceAccessCondition('board', userBoards.uuid, userId, { allowUnlistedLink: false }),
      ),
    );
  const [board] = transaction ? await boardQuery.for('share', { noWait: true }) : await boardQuery;
  return board ? { boardId: board.id, gymId: gym.id } : null;
}

async function storePhoto(uuid: string, photo: Buffer) {
  if (!privateClaimStorageAvailable()) {
    return 'unavailable';
  }
  if (photo.length > GYM_PHOTO_MAX_UPLOAD_BYTES || detectImageMimeType(photo) !== 'image/jpeg') {
    return 'invalid';
  }
  let jpeg: Buffer;
  try {
    jpeg = await reencodeUploadedImage(photo, 'image/jpeg');
  } catch (error) {
    if (error instanceof UndecodableImageError) {
      return 'invalid';
    }
    throw error;
  }
  if (jpeg.length > GYM_PHOTO_MAX_UPLOAD_BYTES) {
    return 'invalid';
  }
  await uploadToS3('private', jpeg, claimPhotoKey(uuid), 'image/jpeg', {
    acl: null,
    cacheControl: 'private, no-store',
    ifNoneMatch: '*',
  });
  return 'stored';
}

/**
 * One multipart submission owns its optional attachment. Clients cannot name
 * objects, see another person's claim or learn where a serial already appears.
 */
export async function submitBoardSerialClaim(input: ClaimFields, userId: string, photo?: Buffer) {
  const uuid = randomUUID();
  if (photo) {
    // Refuse an unrelated user before any decoding or storage work.
    if (!(await claimTarget(input, userId))) {
      return 'forbidden';
    }
    const photoStatus = await storePhoto(uuid, photo);
    if (photoStatus !== 'stored') {
      return photoStatus;
    }
  }
  let discard = false;
  try {
    const outcome = await db.transaction(async (transaction) => {
      // Re-check the exact board, gym and staff seat under locks after upload.
      const target = await claimTarget(input, userId, transaction);
      if (!target) {
        return 'forbidden' as const;
      }
      const [inserted] = await transaction
        .insert(boardSerialClaims)
        .values({
          uuid,
          ...target,
          claimantId: userId,
          serialNumber: input.serialNumber,
          hasPhoto: Boolean(photo),
        })
        .onConflictDoNothing()
        .returning({ uuid: boardSerialClaims.uuid });
      return inserted ? ('submitted' as const) : ('pending' as const);
    });
    discard = outcome !== 'submitted';
    return outcome;
  } catch (error) {
    // A lost commit response does not prove rollback. Never remove a photo
    // that could still belong to a committed claim.
    if (photo) {
      try {
        const [persisted] = await db
          .select({ id: boardSerialClaims.uuid })
          .from(boardSerialClaims)
          .where(eq(boardSerialClaims.uuid, uuid));
        discard = !persisted;
      } catch {
        logger.warn('Could not verify board serial claim after an ambiguous commit');
      }
    }
    throw error;
  } finally {
    if (photo && discard) {
      await deleteFromS3('private', claimPhotoKey(uuid)).catch(() => {
        logger.warn('Failed to discard an unattached board serial claim photo');
      });
    }
  }
}
