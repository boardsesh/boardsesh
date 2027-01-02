import { GraphQLError } from 'graphql';
import { createPersonServerFlag } from './person-server-flag';

/**
 * `gym-beacons`, read per person (docs/product/gym-beacons.md#the-flag): it
 * decides who can register a gym's devices, so testers can while everybody else
 * can't. Fails closed. The public file stays up: it is empty until somebody
 * registers a device, and the app's own `gym-beacons` flag decides whether a
 * phone listens at all.
 */
export const GYM_BEACONS_FLAG = 'gym-beacons';

const gymBeaconsFlag = createPersonServerFlag(GYM_BEACONS_FLAG);

export const canUseGymBeacons = (userId: string): Promise<boolean> => gymBeaconsFlag.isEnabledFor(userId);

export async function requireGymBeaconsAccess(userId: string): Promise<void> {
  if (!(await canUseGymBeacons(userId))) {
    throw new GraphQLError("Beacons aren't open to your gym yet.", { extensions: { code: 'GYM_BEACONS_CLOSED' } });
  }
}

export const resetGymBeaconsFlagForTests = (): void => gymBeaconsFlag.resetForTests();
