import { eq } from 'drizzle-orm';
import { GraphQLError } from 'graphql';
import { decryptGymWifiPassword } from '@boardsesh/crypto';
import * as dbSchema from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type { GymGuestWifiPassword } from '@boardsesh/shared-schema/generated';
import { z } from 'zod';
import { db } from '../../../../db/client';
import { isGymGuestWifiEnabled } from '../../../../services/gym-guest-wifi-flag';
import { spendGuestWifiAsk } from '../../../../utils/guest-wifi-reveal-budget';
import { logger } from '../../../../utils/logger';
import { applyRateLimit, validateInput } from '../../shared/helpers';
import { requireReportingUser } from '../gym-reporting';
import { resolveCanonicalGymByUuid, userCanEditGym, viewerCanSeeGym } from '../gyms';
import { isAtGym, saysWhere, WhereaboutsSchema } from './at-the-gym';
import { requireWifiKey } from './key';
import { networkCondition } from './read';
import { readWifiStanding } from './standing';

const { gymGuestWifi, gyms } = dbSchema;

const RevealSchema = WhereaboutsSchema.extend({ gymUuid: z.uuid('Invalid gym id') });

/**
 * Null for a climber when it can't be read: the key changed since it was saved, or it was saved for
 * another gym. The gym's own staff hear of it, because only they can save it again.
 */
function decrypted(passwordEncrypted: string, gymUuid: string, isStaff: boolean): string | null {
  if (isStaff) {
    requireWifiKey();
  }
  try {
    return decryptGymWifiPassword(passwordEncrypted, gymUuid);
  } catch {
    logger.error('[GymGuestWifi] A stored password could not be decrypted. Check GYM_WIFI_SECRET.', { gymUuid });
    if (isStaff) {
      throw new GraphQLError("We can't read the saved Wi-Fi password any more. Save it again.", {
        extensions: { code: 'GYM_WIFI_PASSWORD_UNREADABLE' },
      });
    }
    return null;
  }
}

/**
 * Whatever has to do with the gym is the same null: the flag, a gym they can't see, no password, a
 * block, and nothing that says they are there. Nothing says which, so an answer never tells somebody
 * what to try next. RATE_LIMITED and SERVICE_UNAVAILABLE say only how the climber's own allowance
 * is, and come before anything about the password or the phone is looked at.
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
  // Staff, not whoever can edit the gym: our own admins have to be there like anybody else. So do
  // staff who can't be trusted with saving it yet.
  const standing = await readWifiStanding(gym.id, viewerId);
  const isStaff = standing.isStaff && standing.waitsUntil === null;
  if (!isStaff) {
    if (!saysWhere(whereabouts)) {
      return null;
    }
    // Before it is judged, so a wrong guess counts like a right one.
    await spendGuestWifiAsk(viewerId, gym.uuid);
    if (!(await isAtGym(gym, whereabouts))) {
      return null;
    }
  }
  const canEdit = isStaff || (await userCanEditGym(gym, viewerId));
  const [stored] = await db
    .select({ ssid: gymGuestWifi.ssid, passwordEncrypted: gymGuestWifi.passwordEncrypted })
    .from(gymGuestWifi)
    .innerJoin(gyms, eq(gyms.id, gymGuestWifi.gymId))
    .where(networkCondition(gym.id, { viewerId, canEdit }));
  const password = stored?.passwordEncrypted ? decrypted(stored.passwordEncrypted, gym.uuid, isStaff) : null;
  // Nothing is logged about who read it: that would be a list of where climbers were.
  return password === null ? null : { gymUuid: gym.uuid, ssid: stored.ssid, password };
};
