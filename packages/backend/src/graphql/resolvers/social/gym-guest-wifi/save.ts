import { GraphQLError } from 'graphql';
import { encryptGymWifiPassword } from '@boardsesh/crypto';
import { gymGuestWifi } from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type { GymGuestWifi } from '@boardsesh/shared-schema/generated';
import type { DbTransaction } from '../../../../db/after-commit';
import { db } from '../../../../db/client';
import { isGymGuestWifiEnabled } from '../../../../services/gym-guest-wifi-flag';
import { assertGymWifiKey, GymWifiKeyUnavailable } from '../../../../services/gym-wifi-key';
import { lockAccounts } from '../../../../services/lock-accounts';
import { logger } from '../../../../utils/logger';
import { withoutQueryValues } from '../../../../utils/query-errors';
import { UUIDSchema } from '../../../../validation/schemas';
import { applyRateLimit, validateInput } from '../../shared/helpers';
import { GYM_CLAIM_PROBATION_CODE, GYM_CLAIM_PROBATION_DAYS, gymClaimProbationEndsAt } from '../gym-claim-guardrails';
import { readStanding } from '../gym-notices/read';
import { requireReportingUser } from '../gym-reporting';
import { lockGymSettings } from '../gym-reporting-settings';
import { requireGymEditAccess } from '../gyms';
import { deleteGuestWifi } from './delete';
import { SaveGymGuestWifiSchema, usableNetwork } from './network';
import { readNetwork } from './read';

const refused = (message: string, extensions: { code: string; endsAt?: string }) =>
  new GraphQLError(message, { extensions });

/**
 * Who may say what a gym's Wi-Fi is. Climbers' phones join what they write, so editing the gym is
 * not enough: an admin or a community leader of ours isn't at the gym. Nor is a claim that approved
 * itself a moment ago: during probation nobody has looked at who it was.
 */
async function requireSharer(gymId: number, userId: string, tx?: DbTransaction): Promise<void> {
  const { isRunByStaff, isStaff } = await readStanding(gymId, userId, tx);
  if (!isRunByStaff) {
    throw refused('Only a gym that its own staff run on Boardsesh can share its Wi-Fi.', { code: 'GYM_HAS_NO_STAFF' });
  }
  if (!isStaff) {
    throw refused("Only the gym's own staff can share its Wi-Fi.", { code: 'FORBIDDEN' });
  }
  const endsAt = await gymClaimProbationEndsAt(gymId, tx);
  if (endsAt !== null) {
    throw refused(`A gym can share its Wi-Fi ${GYM_CLAIM_PROBATION_DAYS} days after it was claimed.`, {
      code: GYM_CLAIM_PROBATION_CODE,
      endsAt: endsAt.toISOString(),
    });
  }
}

/** Refuses instead of falling back to another key, and says why only in our own log. */
function encrypted(password: string): string {
  try {
    assertGymWifiKey();
  } catch (error) {
    if (!(error instanceof GymWifiKeyUnavailable)) {
      throw error;
    }
    logger.error('[GymGuestWifi] GYM_WIFI_SECRET is missing or refused, so no password can be saved.');
    throw refused("We can't save a Wi-Fi password right now. Try again later.", { code: 'SERVICE_UNAVAILABLE' });
  }
  return encryptGymWifiPassword(password);
}

export const savingMutations = {
  saveGymGuestWifi: async (
    _: unknown,
    { input }: { input: unknown },
    ctx: ConnectionContext,
  ): Promise<GymGuestWifi> => {
    const savedBy = requireReportingUser(ctx);
    if (!(await isGymGuestWifiEnabled())) {
      throw refused("Sharing a gym's Wi-Fi isn't available yet.", { code: 'FEATURE_DISABLED' });
    }
    await applyRateLimit(ctx, 10, 'gym-guest-wifi-save');
    const request = validateInput(SaveGymGuestWifiSchema, input, 'input');
    // Before the network is judged, so a stranger learns nothing about it.
    await requireSharer((await requireGymEditAccess(request.gymUuid, savedBy)).id, savedBy);
    const { ssid, passwordAccess, password } = usableNetwork(request);
    // Null unless it is shared, so whatever was stored before is erased.
    const passwordEncrypted = password === null ? null : encrypted(password);

    const network = await db.transaction(async (tx) => {
      // Before the gym: deleting an account locks it before the gyms it owns.
      await lockAccounts(tx, [savedBy]);
      // A claim, a revert, a handover and a delete take this lock too. Access is read again under it, so
      // nobody saves a network at a gym that just stopped being theirs.
      const gym = await lockGymSettings(tx, request.gymUuid, savedBy, requireGymEditAccess);
      await requireSharer(gym.id, savedBy, tx);
      const values = { ssid, passwordAccess, passwordEncrypted, savedBy, savedAt: new Date() };
      await withoutQueryValues(
        tx
          .insert(gymGuestWifi)
          .values({ gymId: gym.id, ...values })
          .onConflictDoUpdate({ target: gymGuestWifi.gymId, set: values }),
      );
      return readNetwork(gym.id, { viewerId: savedBy, canEdit: true }, tx);
    });
    // Never the name or the password.
    logger.info('[GymGuestWifi] Network saved', { gymUuid: network!.gymUuid });
    return network!;
  },

  /** Also while the flag is off: whoever wants their password gone never has to wait for us. */
  removeGymGuestWifi: async (_: unknown, args: { gymUuid: string }, ctx: ConnectionContext): Promise<boolean> => {
    const userId = requireReportingUser(ctx);
    await applyRateLimit(ctx, 10, 'gym-guest-wifi-remove');
    const gymUuid = validateInput(UUIDSchema, args.gymUuid, 'gymUuid');
    return db.transaction(async (tx) => {
      await lockAccounts(tx, [userId]);
      const gym = await lockGymSettings(tx, gymUuid, userId, requireGymEditAccess);
      return deleteGuestWifi(tx, gym.id);
    });
  },
};
