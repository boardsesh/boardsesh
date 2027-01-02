import { and, count, eq } from 'drizzle-orm';
import { GraphQLError } from 'graphql';
import { normalizeBeaconName, parseBeaconIdentity } from '@boardsesh/gym-beacons';
import * as dbSchema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type { GymBeacon } from '@boardsesh/shared-schema/generated';
import type { DbTransaction } from '../../../../db/after-commit';
import { db } from '../../../../db/client';
import { listedAtGym } from '../../../../lib/gym-beacon-file/query';
import { requireGymBeaconsAccess } from '../../../../services/gym-beacons-flag';
import { lockAccounts } from '../../../../services/lock-accounts';
import { logger } from '../../../../utils/logger';
import { withoutQueryValues } from '../../../../utils/query-errors';
import { UUIDSchema } from '../../../../validation/schemas';
import { AddGymBeaconInputSchema, GymBeaconBoardSchema } from '../../../../validation/schemas/gym-beacons';
import { applyRateLimit, validateInput } from '../../shared/helpers';
import { gymClaimProbationEndsAt, GYM_CLAIM_PROBATION_CODE } from '../gym-claim-guardrails';
import { readStanding } from '../gym-notices/read';
import { requireReportingUser } from '../gym-reporting';
import { lockGymSettings } from '../gym-reporting-settings';
import { requireGymEditAccess, resolveCanonicalGymByUuid, userCanEditGym } from '../gyms';
import { readGymBeacons } from './read';

const { gymBeacons, gyms, userBoards } = dbSchema;

/** Enough for a device at every board of the largest gym we know and some to spare. */
export const GYM_BEACONS_MAX = 20;

const refused = (message: string, code: string, extensions: Record<string, string> = {}) =>
  new GraphQLError(message, { extensions: { code, ...extensions } });

/**
 * The gym, locked, for somebody who may register devices there. A device can move
 * climbers to this gym, so an unclaimed gym and one whose claim nobody checked yet
 * have to wait.
 */
async function lockGymForBeacons(tx: DbTransaction, gymUuid: string, userId: string): Promise<{ id: number }> {
  // Before the gym: deleting an account locks it before the gyms it owns.
  await lockAccounts(tx, [userId]);
  const gym = await lockGymSettings(tx, gymUuid, userId, requireGymEditAccess);
  if (!(await readStanding(gym.id, userId, tx)).isRunByStaff) {
    throw refused('Only a gym that its own staff run on Boardsesh can add beacons.', 'GYM_HAS_NO_STAFF');
  }
  const probationEndsAt = await gymClaimProbationEndsAt(gym.id, tx);
  if (probationEndsAt) {
    throw refused('You can add beacons two weeks after you claimed the gym.', GYM_CLAIM_PROBATION_CODE, {
      endsAt: probationEndsAt.toISOString(),
    });
  }
  return gym;
}

async function resolveBoardId(tx: DbTransaction, gymId: number, boardUuid: string | null): Promise<number | null> {
  if (boardUuid === null) {
    return null;
  }
  const [board] = await tx
    .select({ id: userBoards.id })
    .from(userBoards)
    .where(and(eq(userBoards.uuid, boardUuid), listedAtGym(gymId)));
  if (!board) {
    throw refused("Climbers can't see that board at this gym.", 'BAD_USER_INPUT');
  }
  return board.id;
}

async function gymUuidOf(beaconUuid: string): Promise<string | null> {
  const [found] = await db
    .select({ gymUuid: gyms.uuid })
    .from(gymBeacons)
    .innerJoin(gyms, eq(gyms.id, gymBeacons.gymId))
    .where(eq(gymBeacons.id, beaconUuid));
  return found?.gymUuid ?? null;
}

const beaconNotFound = () => refused('That device is gone.', 'NOT_FOUND');

/** The gym's uuid, or null for somebody who can't edit it: a stranger must not learn that the device exists. */
async function editableGymUuid(beaconUuid: string, userId: string): Promise<string | null> {
  const gymUuid = await gymUuidOf(beaconUuid);
  const gym = gymUuid ? await resolveCanonicalGymByUuid(gymUuid) : null;
  return gym && (await userCanEditGym(gym, userId)) ? gym.uuid : null;
}

export const gymBeaconMutations = {
  addGymBeacon: async (_: unknown, args: { input: unknown }, ctx: ConnectionContext): Promise<GymBeacon> => {
    const userId = requireReportingUser(ctx);
    await applyRateLimit(ctx, 20, 'gym-beacon-write');
    await requireGymBeaconsAccess(userId);
    const input = validateInput(AddGymBeaconInputSchema, args.input, 'input');
    const device = parseBeaconIdentity(input.kind === 'EDDYSTONE' ? 'eddystone' : 'name', input.identity);
    if (!device) {
      throw refused(
        input.kind === 'EDDYSTONE'
          ? 'A beacon ID has 32 characters: 0 to 9 and A to F.'
          : 'A device name has 3 to 64 characters.',
        'BAD_USER_INPUT',
      );
    }
    const added = await db.transaction(async (tx) => {
      const gym = await lockGymForBeacons(tx, input.gymUuid, userId);
      const boardId = await resolveBoardId(tx, gym.id, input.boardUuid ?? null);
      // The gym is locked, so nobody adds one between the count and the insert.
      const [{ registered }] = await tx
        .select({ registered: count() })
        .from(gymBeacons)
        .where(eq(gymBeacons.gymId, gym.id));
      if (registered >= GYM_BEACONS_MAX) {
        throw refused(`A gym can have ${GYM_BEACONS_MAX} devices. Remove one first.`, 'GYM_BEACON_LIMIT');
      }
      const [row] = await withoutQueryValues(
        tx
          .insert(gymBeacons)
          .values({
            gymId: gym.id,
            boardId,
            ...device,
            // For a TV the two are the same. A beacon's own name helps staff tell two apart.
            deviceName: input.deviceName ? normalizeBeaconName(input.deviceName) : null,
            addedByUserId: userId,
          })
          .onConflictDoNothing()
          .returning({ id: gymBeacons.id }),
      );
      if (!row) {
        throw refused('This gym has that device already.', 'GYM_BEACON_EXISTS');
      }
      return (await readGymBeacons(gym.id, tx, row.id))[0];
    });
    // Never the name or the ID.
    logger.info('[GymBeacons] Device added', { beaconUuid: added.uuid, kind: added.kind, place: added.place });
    return added;
  },

  moveGymBeacon: async (
    _: unknown,
    args: { uuid: string; boardUuid?: string | null },
    ctx: ConnectionContext,
  ): Promise<GymBeacon> => {
    const userId = requireReportingUser(ctx);
    await applyRateLimit(ctx, 20, 'gym-beacon-write');
    await requireGymBeaconsAccess(userId);
    const beaconUuid = validateInput(UUIDSchema, args.uuid, 'uuid');
    const boardUuid = validateInput(GymBeaconBoardSchema, args.boardUuid, 'boardUuid') ?? null;
    const gymUuid = await editableGymUuid(beaconUuid, userId);
    if (!gymUuid) {
      throw beaconNotFound();
    }
    return db.transaction(async (tx) => {
      const gym = await lockGymForBeacons(tx, gymUuid, userId);
      const boardId = await resolveBoardId(tx, gym.id, boardUuid);
      await tx
        .update(gymBeacons)
        .set({ boardId })
        .where(and(eq(gymBeacons.id, beaconUuid), eq(gymBeacons.gymId, gym.id)));
      const [moved] = await readGymBeacons(gym.id, tx, beaconUuid);
      if (!moved) {
        throw beaconNotFound();
      }
      return moved;
    });
  },

  /** Open while the flag is off or the gym is in probation: taking a device away is always safe. */
  removeGymBeacon: async (_: unknown, args: { uuid: string }, ctx: ConnectionContext): Promise<boolean> => {
    const userId = requireReportingUser(ctx);
    await applyRateLimit(ctx, 20, 'gym-beacon-write');
    const beaconUuid = validateInput(UUIDSchema, args.uuid, 'uuid');
    const gymUuid = await editableGymUuid(beaconUuid, userId);
    if (!gymUuid) {
      return false;
    }
    return db.transaction(async (tx) => {
      await lockAccounts(tx, [userId]);
      const gym = await lockGymSettings(tx, gymUuid, userId, requireGymEditAccess);
      const removed = await tx
        .delete(gymBeacons)
        .where(and(eq(gymBeacons.id, beaconUuid), eq(gymBeacons.gymId, gym.id)))
        .returning({ id: gymBeacons.id });
      return removed.length > 0;
    });
  },
};
