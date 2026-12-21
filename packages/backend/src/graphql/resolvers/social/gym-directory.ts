import { and, inArray } from 'drizzle-orm';
import type { GraphQLResolveInfo } from 'graphql';
import { gyms, userBoards } from '@boardsesh/db/schema';
import type { GymBoardSummary, GymListingState } from '@boardsesh/shared-schema';
import { db } from '../../../db/client';
import { SYSTEM_BOARD_OWNER_ID } from '../board-presence/shared';
import { selectedFieldNamesAt } from '../shared/selected-fields';
import { gymBoardListingConditions } from './gym-discovery-filters';
import { gymIdsRunByStaff } from './gym-run-by-staff';

/** Cap angles per type so a gym with many Kilters never loses its MoonBoard chip. */
export const GYM_BOARD_SUMMARY_ANGLES_PER_TYPE = 6;

/** Both reads order by type and angle. A detail read can split a pair by audience. */
export function summarizeGymBoards(variants: readonly GymBoardSummary[]) {
  const anglesByBoardType = new Map<string, number[]>();
  for (const { boardType, angle } of variants) {
    const angles = anglesByBoardType.get(boardType);
    if (!angles) {
      anglesByBoardType.set(boardType, [Number(angle)]);
    } else if (angles.at(-1) !== Number(angle) && angles.length < GYM_BOARD_SUMMARY_ANGLES_PER_TYPE) {
      angles.push(Number(angle));
    }
  }
  return {
    boardTypes: [...anglesByBoardType.keys()],
    boardSummaries: [...anglesByBoardType].flatMap(([boardType, angles]) =>
      angles.map((angle) => ({ boardType, angle })),
    ),
  };
}

/** Who runs a gym listing, for every viewer alike (gym-board-governance.md, decision 4). */
export function gymListingState(ownerId: string, ownerHoldsClaimOrHandover: boolean): GymListingState {
  if (ownerId === SYSTEM_BOARD_OWNER_ID) {
    return 'UNCLAIMED';
  }
  return ownerHoldsClaimOrHandover ? 'RUN_BY_GYM' : 'CLIMBER_LISTED';
}

/**
 * Fields that read the same for every viewer, so signed-in searches take this
 * path too. searchGyms enriches with the 'directory' scope, which already uses
 * the anonymous board rules. Never add a viewer field (isFollowedByMe, isMember,
 * myRole, canEdit, canGrantAccess, canClaim) or the owner's profile here.
 */
const DIRECTORY_FIELDS = new Set([
  'uuid',
  'slug',
  'name',
  'address',
  'latitude',
  'longitude',
  'isClaimed',
  'listingState',
  'boardSummaries',
  '__typename',
]);

/** A wider selection or a direct resolver call needs the full Gym enrichment. */
export function selectedDirectoryFields(info: GraphQLResolveInfo | undefined) {
  const fields = selectedFieldNamesAt(info, ['gyms']);
  return fields && [...fields].every((field) => DIRECTORY_FIELDS.has(field)) ? fields : null;
}

async function boardVariantsByGym(gymIds: number[]) {
  const byGym = new Map<number, GymBoardSummary[]>();
  if (!gymIds.length) {
    return byGym;
  }

  const variants = await db
    .selectDistinct({ gymId: userBoards.gymId, boardType: userBoards.boardType, angle: userBoards.angle })
    .from(userBoards)
    .where(and(inArray(userBoards.gymId, gymIds), ...gymBoardListingConditions()))
    .orderBy(userBoards.gymId, userBoards.boardType, userBoards.angle);

  for (const variant of variants) {
    if (variant.gymId === null) {
      continue;
    }
    const grouped = byGym.get(variant.gymId);
    if (grouped) {
      grouped.push(variant);
    } else {
      byGym.set(variant.gymId, [variant]);
    }
  }
  return byGym;
}

/** Work only on the already filtered, ordered page. No owner profiles or viewer reads. */
export async function projectGymDirectory(rows: readonly (typeof gyms.$inferSelect)[], fields: ReadonlySet<string>) {
  const [staffGymIds, boards] = await Promise.all([
    gymIdsRunByStaff(
      fields.has('listingState')
        ? rows.filter((gym) => gym.ownerId !== SYSTEM_BOARD_OWNER_ID).map((gym) => gym.id)
        : [],
    ),
    boardVariantsByGym(fields.has('boardSummaries') ? rows.map((gym) => gym.id) : []),
  ]);

  return rows.map((gym) => ({
    uuid: gym.uuid,
    slug: gym.slug,
    name: gym.name,
    address: gym.address,
    latitude: gym.latitude,
    longitude: gym.longitude,
    isClaimed: gym.ownerId !== SYSTEM_BOARD_OWNER_ID,
    listingState: gymListingState(gym.ownerId, staffGymIds.has(gym.id)),
    boardSummaries: summarizeGymBoards(boards.get(gym.id) ?? []).boardSummaries,
  }));
}
