import { eq } from 'drizzle-orm';
import { decryptGymWifiPassword } from '@boardsesh/crypto';
import * as dbSchema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type { GymGuestWifiPassword } from '@boardsesh/shared-schema/generated';
import { z } from 'zod';
import { db } from '../../../../db/client';
import { isGymGuestWifiEnabled } from '../../../../services/gym-guest-wifi-flag';
import { claimGuestWifiReveal } from '../../../../utils/guest-wifi-reveal-budget';
import { logger } from '../../../../utils/logger';
import { applyRateLimit, validateInput } from '../../shared/helpers';
import { readStanding } from '../gym-notices/read';
import { requireReportingUser } from '../gym-reporting';
import { resolveCanonicalGymByUuid, userCanEditGym, viewerCanSeeGym } from '../gyms';
import { isAtGym, saysWhere, WhereaboutsSchema } from './at-the-gym';
import { networkCondition } from './read';

const { gymGuestWifi, gyms } = dbSchema;

const RevealSchema = WhereaboutsSchema.extend({ gymUuid: z.uuid('Invalid gym id') });

/** Null when the key changed since it was saved: staff have to save the password again. */
function decrypted(passwordEncrypted: string, gymUuid: string): string | null {
  try {
    return decryptGymWifiPassword(passwordEncrypted);
  } catch {
    logger.error('[GymGuestWifi] A stored password could not be decrypted. Check GYM_WIFI_SECRET.', { gymUuid });
    return null;
  }
}

/**
 * Every no is the same null: the flag, a gym they can't see, no password, a block, nothing
 * that says they are there, and no asks left. Nothing says which, so an answer never tells
 * somebody what to try next.
 */
export const revealGymGuestWifiPassword = async (
  _: unknown,
  { input }: { input: unknown },
  ctx: ConnectionContext,
): Promise<GymGuestWifiPassword | null> => {
  const viewerId = requireReportingUser(ctx);
  await applyRateLimit(ctx, 10, 'gym-guest-wifi-reveal');
  const { gymUuid: requestedUuid, ...whereabouts } = validateInput(RevealSchema, input, 'input');
  if (!(await isGymGuestWifiEnabled())) {
    return null;
  }
  const gym = await resolveCanonicalGymByUuid(requestedUuid);
  if (!gym || !(await viewerCanSeeGym(gym, viewerId))) {
    return null;
  }
  // Staff, not whoever can edit the gym: our own admins have to be there like anybody else.
  const { isStaff } = await readStanding(gym.id, viewerId);
  // The ask is counted before it is judged, so a wrong guess costs as much as a right one.
  const mayRead =
    isStaff ||
    (saysWhere(whereabouts) && (await claimGuestWifiReveal(viewerId, gym.uuid)) && (await isAtGym(gym, whereabouts)));
  if (!mayRead) {
    return null;
  }
  const canEdit = isStaff || (await userCanEditGym(gym, viewerId));
  const [stored] = await db
    .select({ ssid: gymGuestWifi.ssid, passwordEncrypted: gymGuestWifi.passwordEncrypted })
    .from(gymGuestWifi)
    .innerJoin(gyms, eq(gyms.id, gymGuestWifi.gymId))
    .where(networkCondition(gym.id, { viewerId, canEdit }));
  const password = stored?.passwordEncrypted ? decrypted(stored.passwordEncrypted, gym.uuid) : null;
  // Nothing is logged about who read it: that would be a list of where climbers were.
  return password === null ? null : { gymUuid: gym.uuid, ssid: stored.ssid, password };
};
