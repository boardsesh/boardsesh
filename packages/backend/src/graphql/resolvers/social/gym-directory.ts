import { and, count, inArray } from 'drizzle-orm';
import type { GraphQLResolveInfo } from 'graphql';
import { gyms, userBoards } from '@boardsesh/db/schema';
import type { GymBoardSummary, GymListingState } from '@boardsesh/shared-schema';
import { db } from '../../../db/client';
import { SYSTEM_BOARD_OWNER_ID } from '../board-presence/shared';
import { selectedFieldNamesAt } from '../shared/selected-fields';
import { gymBoardListingConditions } from './gym-discovery-filters';
import { gymPinShownTo, hasPlaceableAddress } from './gym-home-wall-pin';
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
  'logoUrl',
  'boardSummaries',
  'boardCount',
  '__typename',
]);

/** A wider selection or a direct resolver call needs the full Gym enrichment. */
export function selectedDirectoryFields(info: GraphQLResolveInfo | undefined) {
  const fields = selectedFieldNamesAt(info, ['gyms']);
  return fields && [...fields].every((field) => DIRECTORY_FIELDS.has(field)) ? fields : null;
}

type GymBoardVariants = { variants: GymBoardSummary[]; listedCount: number };

/**
 * One row per listed type and angle, with how many boards share it, so the
 * same read gives the summaries and the listed board count (the gym finder's
 * home-wall rule needs the count: two Kilters at 40° are one summary).
 */
async function boardVariantsByGym(gymIds: number[]) {
  const byGym = new Map<number, GymBoardVariants>();
  if (!gymIds.length) {
    return byGym;
  }

  const variants = await db
    .select({
      gymId: userBoards.gymId,
      boardType: userBoards.boardType,
      angle: userBoards.angle,
      boards: count(),
    })
    .from(userBoards)
    .where(and(inArray(userBoards.gymId, gymIds), ...gymBoardListingConditions()))
    .groupBy(userBoards.gymId, userBoards.boardType, userBoards.angle)
    .orderBy(userBoards.gymId, userBoards.boardType, userBoards.angle);

  for (const { gymId, boardType, angle, boards } of variants) {
    if (gymId === null) {
      continue;
    }
    const grouped = byGym.get(gymId) ?? { variants: [], listedCount: 0 };
    grouped.variants.push({ boardType, angle });
    grouped.listedCount += Number(boards);
    byGym.set(gymId, grouped);
  }
  return byGym;
}

/**
 * Who runs the page's person-listed gyms, read once: `listingState` needs it,
 * and so does a pin, which rounds for a home wall unless its staff run it.
 */
function gymIdsNeedingStaffCheck(rows: readonly (typeof gyms.$inferSelect)[], fields: ReadonlySet<string>) {
  const wantsPin = fields.has('latitude') || fields.has('longitude');
  return rows
    .filter(
      (gym) =>
        gym.ownerId !== SYSTEM_BOARD_OWNER_ID &&
        (fields.has('listingState') || (wantsPin && !hasPlaceableAddress(gym.address))),
    )
    .map((gym) => gym.id);
}

/**
 * Work only on the already filtered, ordered page. No owner profiles or viewer
 * reads: a home wall shows its 2 dp pin to everyone here but its lister, read
 * from the row's owner, as on the full directory path.
 */
export async function projectGymDirectory(
  rows: readonly (typeof gyms.$inferSelect)[],
  fields: ReadonlySet<string>,
  viewerId?: string,
) {
  const [staffGymIds, boards] = await Promise.all([
    gymIdsRunByStaff(gymIdsNeedingStaffCheck(rows, fields)),
    boardVariantsByGym(fields.has('boardSummaries') || fields.has('boardCount') ? rows.map((gym) => gym.id) : []),
  ]);

  return rows.map((gym) => {
    const listingState = gymListingState(gym.ownerId, staffGymIds.has(gym.id));
    return {
      uuid: gym.uuid,
      slug: gym.slug,
      name: gym.name,
      address: gym.address,
      ...gymPinShownTo(gym, listingState, viewerId !== undefined && gym.ownerId === viewerId),
      isClaimed: gym.ownerId !== SYSTEM_BOARD_OWNER_ID,
      listingState,
      logoUrl: gym.logoUrl,
      boardSummaries: summarizeGymBoards(boards.get(gym.id)?.variants ?? []).boardSummaries,
      boardCount: boards.get(gym.id)?.listedCount ?? 0,
    };
  });
}
