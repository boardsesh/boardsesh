import { GraphQLError } from 'graphql';
import { assertGymWifiKey, GymWifiKeyUnavailable } from '../../../../services/gym-wifi-key';
import { logger } from '../../../../utils/logger';

/** Refuses instead of falling back to another key, and says why only in our own log. */
export function requireWifiKey(): void {
  try {
    assertGymWifiKey();
  } catch (error) {
    if (!(error instanceof GymWifiKeyUnavailable)) {
      throw error;
    }
    logger.error('[GymGuestWifi] GYM_WIFI_SECRET is missing or refused, so no password can be saved or read.');
    throw new GraphQLError("Wi-Fi passwords don't work right now. Try again later.", {
      extensions: { code: 'SERVICE_UNAVAILABLE' },
    });
  }
}
