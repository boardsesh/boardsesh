import { getGymWifiSecret } from '@boardsesh/crypto';

/**
 * GYM_WIFI_SECRET is missing, or a value `getGymWifiSecret` refuses. Carries no
 * secret material.
 */
export class GymWifiKeyUnavailable extends Error {
  constructor() {
    super('Gym Wi-Fi encryption key is not configured');
    this.name = 'GymWifiKeyUnavailable';
  }
}

/** Guest Wi-Fi passwords never use the shared key, so without their own none is saved. */
export function assertGymWifiKey(): void {
  try {
    getGymWifiSecret();
  } catch {
    throw new GymWifiKeyUnavailable();
  }
}
