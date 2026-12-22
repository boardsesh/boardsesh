import { and, eq, inArray, isNotNull, isNull, ne, notExists, notInArray, or, sql } from 'drizzle-orm';
import { alias, type PgDatabase, type PgQueryResultHKT } from 'drizzle-orm/pg-core';
import {
  gymClaims,
  gymMembers,
  gyms,
  kilterWallSources,
  locationSyncGymSources,
  userBoards,
} from '@boardsesh/db/schema';
import { boardUuidForSource, gymUuidForSource, SYSTEM_USER_ID } from '@boardsesh/location-sync';
import type { KilterReferencePull } from './reference-pull';

type DrizzleDb = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;
type WallIdentity = Pick<
  typeof kilterWallSources.$inferSelect,
  'sourceKey' | 'gymUuid' | 'wallUuid' | 'productLayoutUuid'
>;

type CleanupReference = Pick<KilterReferencePull, 'locationSnapshot'> & {
  gyms: Pick<KilterReferencePull['gyms'][number], 'gymUuid' | 'isListed'>[];
  walls: Pick<KilterReferencePull['walls'][number], 'wallUuid' | 'id' | 'isListed' | 'gymUuid'>[];
  productLayouts: Pick<KilterReferencePull['productLayouts'][number], 'productLayoutUuid' | 'isListed'>[];
};

// An account can see a different subset of layouts and walls. A successful
// checkpoint or a similar row count alone cannot authorize a replacement.
const MIN_SOURCE_OVERLAP = 0.95;

export function planWallCleanup(
  previous: WallIdentity[],
  mappings: WallIdentity[],
  reference: CleanupReference,
): { candidates: string[]; skipped?: string } {
  const snapshot = reference.locationSnapshot;
  if (!snapshot || !mappings.length || !reference.gyms.length || !reference.walls.length) {
    return { candidates: [], skipped: 'incomplete location snapshot' };
  }
  const current = new Set(mappings.map((row) => row.sourceKey));
  const missing = previous.filter((row) => !current.has(row.sourceKey));
  if (previous.length - missing.length < previous.length * MIN_SOURCE_OVERLAP) {
    return { candidates: [], skipped: 'less than 95% of listed wall identities matched' };
  }
  const layouts = new Set(reference.productLayouts.filter((row) => row.isListed).map((row) => row.productLayoutUuid));
  if (previous.some((row) => !layouts.has(row.productLayoutUuid))) {
    return { candidates: [], skipped: 'incomplete wall layout coverage' };
  }

  const gymById = new Map(reference.gyms.map((gym) => [gym.gymUuid, gym]));
  const wallById = new Map(reference.walls.map((wall) => [wall.wallUuid || wall.id, wall]));
  const removedGyms = new Set(snapshot.removedGymUuids);
  const removedWalls = new Set(snapshot.removedWallUuids);
  const mappedGyms = new Set(mappings.map((row) => row.gymUuid));
  const candidates: string[] = [];
  for (const row of missing) {
    const gym = gymById.get(row.gymUuid);
    const wall = wallById.get(row.wallUuid);
    // A missing join, invalid coordinates or an unsupported config can drop a
    // still-listed wall from the projection. Require withdrawal evidence from
    // the raw snapshot, or another successfully mapped wall at the same gym.
    const gymWithdrawn = gym ? gym.isListed === false : removedGyms.has(row.gymUuid);
    const wallWithdrawn = wall
      ? wall.gymUuid === row.gymUuid && wall.isListed === false
      : removedWalls.has(row.wallUuid) || (gym?.isListed === true && mappedGyms.has(row.gymUuid));
    if (gymWithdrawn || wallWithdrawn) {
      candidates.push(row.sourceKey);
    }
  }
  return { candidates };
}

/** Runs inside the source upsert transaction. Never hide a gym or follow a merge. */
export async function unlistWithdrawnWalls(transaction: DrizzleDb, candidates: string[]): Promise<number> {
  if (!candidates.length) {
    return 0;
  }

  // Take gym locks before checking claims. The next statement sees any
  // edits committed while we acquired them. A concurrent edit can freeze a
  // sibling without touching the gym, so every sibling must be lockable too.
  const lockedGyms = await transaction
    .select({ id: gyms.id })
    .from(gyms)
    .innerJoin(userBoards, eq(userBoards.gymId, gyms.id))
    .innerJoin(kilterWallSources, eq(kilterWallSources.sourceBoardUuid, userBoards.uuid))
    .where(inArray(kilterWallSources.sourceKey, candidates))
    .for('update', { of: gyms, skipLocked: true });
  if (!lockedGyms.length) {
    return 0;
  }
  const gymIds = lockedGyms.map((gym) => gym.id);
  const lockedBoards = await transaction
    .select({ id: userBoards.id })
    .from(userBoards)
    .where(inArray(userBoards.gymId, gymIds))
    .for('update', { skipLocked: true });
  const boardIds = lockedBoards.map((board) => board.id);

  const sibling = alias(userBoards, 'sibling');
  const mergedGym = alias(gyms, 'merged_gym');
  const otherSource = alias(kilterWallSources, 'other_source');
  // Lock the live alias, gym, source and board together. A simultaneous edit
  // or claim wins: leave busy rows for a later snapshot.
  const rows = await transaction
    .select({
      key: kilterWallSources.sourceKey,
      gymUuid: kilterWallSources.gymUuid,
      wallUuid: kilterWallSources.wallUuid,
      localGym: gyms.uuid,
      boardUuid: userBoards.uuid,
    })
    .from(kilterWallSources)
    .innerJoin(userBoards, eq(userBoards.uuid, kilterWallSources.sourceBoardUuid))
    .innerJoin(gyms, eq(gyms.id, userBoards.gymId))
    .innerJoin(
      locationSyncGymSources,
      and(
        eq(locationSyncGymSources.gymId, gyms.id),
        eq(locationSyncGymSources.sourceKey, sql`'kilter:' || ${kilterWallSources.gymUuid}`),
      ),
    )
    .where(
      and(
        inArray(kilterWallSources.sourceKey, candidates),
        eq(kilterWallSources.isListed, true),
        inArray(gyms.id, gymIds),
        eq(gyms.ownerId, SYSTEM_USER_ID),
        eq(gyms.isPublic, true),
        eq(gyms.isListed, true),
        isNull(gyms.syncFrozenAt),
        // Migration 0186 could not backfill old moderator edits. The location
        // importer never supplies these fields (see also migration 0197).
        isNull(gyms.website),
        isNull(gyms.contactPhone),
        isNull(gyms.contactEmail),
        isNull(gyms.description),
        isNull(gyms.hours),
        isNull(gyms.hoursUpdatedAt),
        isNull(gyms.imageUrl),
        isNull(gyms.logoUrl),
        isNull(gyms.brandPrimaryColor),
        isNull(gyms.brandAccentColor),
        isNull(gyms.brandBackgroundColor),
        isNull(gyms.reportingTimeZone),
        isNull(gyms.deletedAt),
        isNull(gyms.mergedIntoGymId),
        notExists(
          transaction
            .select({ id: gymClaims.id })
            .from(gymClaims)
            .where(and(eq(gymClaims.gymId, gyms.id), inArray(gymClaims.status, ['pending', 'approved']))),
        ),
        notExists(
          transaction
            .select({ id: gymMembers.id })
            .from(gymMembers)
            .where(and(eq(gymMembers.gymId, gyms.id), inArray(gymMembers.role, ['admin', 'editor']))),
        ),
        notExists(
          transaction.select({ id: mergedGym.id }).from(mergedGym).where(eq(mergedGym.mergedIntoGymId, gyms.id)),
        ),
        eq(userBoards.boardType, 'kilter'),
        eq(userBoards.ownerId, SYSTEM_USER_ID),
        eq(userBoards.isPublic, true),
        eq(userBoards.isOwned, false),
        eq(userBoards.isUnlisted, false),
        eq(userBoards.hideLocation, false),
        isNull(userBoards.syncFrozenAt),
        isNull(userBoards.deletedAt),
        isNull(userBoards.mergedIntoBoardUuid),
        // A community edit can freeze just one board. Treat the entire gym
        // as curated. Also exclude boards that survived a merge.
        notExists(
          transaction
            .select({ id: sibling.id })
            .from(sibling)
            .where(
              or(
                eq(sibling.mergedIntoBoardUuid, userBoards.uuid),
                and(
                  eq(sibling.gymId, gyms.id),
                  or(
                    notInArray(sibling.id, boardIds),
                    isNotNull(sibling.syncFrozenAt),
                    isNotNull(sibling.description),
                    isNotNull(sibling.timerName),
                    eq(sibling.litByWallDevice, true),
                    eq(sibling.hasLeds, false),
                    ne(sibling.ownerId, SYSTEM_USER_ID),
                    eq(sibling.isOwned, true),
                  ),
                ),
              ),
            ),
        ),
        notExists(
          transaction
            .select({ key: otherSource.sourceKey })
            .from(otherSource)
            .where(
              and(
                eq(otherSource.sourceBoardUuid, userBoards.uuid),
                ne(otherSource.sourceKey, kilterWallSources.sourceKey),
              ),
            ),
        ),
      ),
    )
    .for('update', { skipLocked: true });

  const eligible = rows.filter(
    (row) =>
      row.key === `kilter:${row.gymUuid}:${row.wallUuid}` &&
      row.boardUuid === boardUuidForSource(row.key) &&
      row.localGym === gymUuidForSource(`kilter:${row.gymUuid}`),
  );
  if (!eligible.length) {
    return 0;
  }
  const updatedAt = new Date();
  await transaction
    .update(userBoards)
    .set({ isUnlisted: true, updatedAt })
    .where(
      inArray(
        userBoards.uuid,
        eligible.map((row) => row.boardUuid),
      ),
    );
  await transaction
    .update(kilterWallSources)
    .set({ isListed: false, updatedAt })
    .where(
      inArray(
        kilterWallSources.sourceKey,
        eligible.map((row) => row.key),
      ),
    );
  return eligible.length;
}
