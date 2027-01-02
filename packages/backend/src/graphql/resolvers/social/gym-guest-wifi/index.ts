import { gymGuestWifiQuery } from './read';
import { revealGymGuestWifiPassword } from './reveal';
import { savingMutations } from './save';

export { gymGuestWifiFieldResolvers } from './read';
export const gymGuestWifiQueries = { gymGuestWifi: gymGuestWifiQuery };
export const gymGuestWifiMutations = { ...savingMutations, revealGymGuestWifiPassword };
