import { GraphQLError } from 'graphql';
import { encryptGymWifiPassword } from '@boardsesh/crypto';
import { gymGuestWifi } from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type { GymGuestWifi } from '@boardsesh/shared-schema/generated';
import type { DbTransaction } from '../../../../db/after-commit';
import { db } from '../../../../db/client';
import { isGymGuestWifiEnabled } from '../../../../services/gym-guest-wifi-flag';
import { lockAccounts } from '../../../../services/lock-accounts';
import { logger } from '../../../../utils/logger';
import { withoutQueryValues } from '../../../../utils/query-errors';
import { UUIDSchema } from '../../../../validation/schemas';
import { applyRateLimit, validateInput } from '../../shared/helpers';
import { GYM_CLAIM_PROBATION_CODE, GYM_CLAIM_PROBATION_DAYS } from '../gym-claim-guardrails';
import { requireReportingUser } from '../gym-reporting';
import { lockGymSettings } from '../gym-reporting-settings';
import { requireGymEditAccess } from '../gyms';
import { deleteGuestWifi } from './delete';
import { requireWifiKey } from './key';
import { SaveGymGuestWifiSchema, usableNetwork } from './network';
import { readNetwork } from './read';
import { readWifiStanding } from './standing';

const refused = (message: string, extensions: { code: string; endsAt?: string }) =>
  new GraphQLError(message, { extensions });

/**
 * Who may say what a gym's Wi-Fi is. Climbers' phones join what they write, so editing the gym is
 * not enough: an admin or a community leader of ours isn't at the gym. Nor is a claim that approved
 * itself a moment ago: nobody has looked at who it was (`standing.ts`).
 */
async function requireSharer(gymId: number, userId: string, tx?: DbTransaction): Promise<void> {
  const { isRunByStaff, isStaff, waitsUntil } = await readWifiStanding(gymId, userId, tx);
  if (!isRunByStaff) {
    throw refused('Only a gym that its own staff run on Boardsesh can share its Wi-Fi.', { code: 'GYM_HAS_NO_STAFF' });
  }
  if (!isStaff) {
    throw refused("Only the gym's own staff can share its Wi-Fi.", { code: 'FORBIDDEN' });
  }
  if (waitsUntil !== null) {
    throw refused(`You can share the gym's Wi-Fi ${GYM_CLAIM_PROBATION_DAYS} days after the gym was claimed.`, {
      code: GYM_CLAIM_PROBATION_CODE,
      endsAt: waitsUntil.toISOString(),
    });
  }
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
    if (password !== null) {
      requireWifiKey();
    }

    const network = await db.transaction(async (tx) => {
      // Before the gym: deleting an account locks it before the gyms it owns.
      await lockAccounts(tx, [savedBy]);
      // A claim, a revert, a handover and a delete take this lock too. Access is read again under it, so
      // nobody saves a network at a gym that just stopped being theirs.
      const gym = await lockGymSettings(tx, request.gymUuid, savedBy, requireGymEditAccess);
      await requireSharer(gym.id, savedBy, tx);
      const values = {
        ssid,
        passwordAccess,
        // Null unless it is shared, so whatever was stored before is erased.
        passwordEncrypted: password === null ? null : encryptGymWifiPassword(password, gym.uuid),
        savedBy,
        savedAt: new Date(),
      };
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
