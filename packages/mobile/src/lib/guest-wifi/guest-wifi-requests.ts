// The requests about a gym's guest Wi-Fi. What the server does with each is in docs/product/gym-guest-wifi.md.
//
// The reveal answers with the password and the save sends it, so neither goes through a query or a mutation of
// TanStack's: their caches keep both the question and the answer.

import {
  GET_GYM_GUEST_WIFI,
  GET_GYM_PAGE_GUEST_WIFI,
  REMOVE_GYM_GUEST_WIFI,
  REVEAL_GYM_GUEST_WIFI_PASSWORD,
  SAVE_GYM_GUEST_WIFI,
  type GymGuestWifi,
  type GymGuestWifiPassword,
  type RevealGymGuestWifiPasswordInput,
  type SaveGymGuestWifiInput,
} from '@boardsesh/graphql/operations/gym-guest-wifi';
import { getHttpClient } from '../graphql/client';

export type { GymGuestWifi, GymGuestWifiPassword, RevealGymGuestWifiPasswordInput, SaveGymGuestWifiInput };

/** The network's name, for Home. Nothing else is in the request, so a server without it only fails this. */
export async function gymGuestWifi(gymUuid: string): Promise<GymGuestWifi | null> {
  const answer = await getHttpClient().request<{ gymGuestWifi: GymGuestWifi | null }>(GET_GYM_GUEST_WIFI, { gymUuid });
  return answer.gymGuestWifi;
}

export type GymPageGuestWifi = {
  network: GymGuestWifi | null;
  /** They are staff who can save the gym's network, and guest Wi-Fi is on. */
  canShare: boolean;
};

/** The same with whether the viewer can share one. For the gym page and the staff form. */
export async function gymPageGuestWifi(gymUuid: string): Promise<GymPageGuestWifi> {
  const { gymGuestWifi: network, gym } = await getHttpClient().request<{
    gymGuestWifi: GymGuestWifi | null;
    gym: { viewerCanShareGuestWifi: boolean } | null;
  }>(GET_GYM_PAGE_GUEST_WIFI, { gymUuid });
  return { network, canShare: gym?.viewerCanShareGuestWifi ?? false };
}

/** Only on a tap: every gym asked about counts. Null for every no that has to do with the gym. */
export async function revealGuestWifiPassword(
  input: RevealGymGuestWifiPasswordInput,
): Promise<GymGuestWifiPassword | null> {
  const answer = await getHttpClient().request<{ revealGymGuestWifiPassword: GymGuestWifiPassword | null }>(
    REVEAL_GYM_GUEST_WIFI_PASSWORD,
    { input },
  );
  return answer.revealGymGuestWifiPassword;
}

/** Saves the gym's network over the one before. */
export async function saveGuestWifi(input: SaveGymGuestWifiInput): Promise<void> {
  await getHttpClient().request(SAVE_GYM_GUEST_WIFI, { input });
}

/** Deletes the network and its password. */
export async function removeGuestWifi(gymUuid: string): Promise<void> {
  await getHttpClient().request(REMOVE_GYM_GUEST_WIFI, { gymUuid });
}
