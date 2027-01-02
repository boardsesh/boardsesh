import { gql } from 'graphql-request';

export type {
  GymGuestWifi,
  GymGuestWifiPassword,
  GymGuestWifiPasswordAccess,
  RevealGymGuestWifiPasswordInput,
  SaveGymGuestWifiInput,
} from '../generated/graphql';

// A gym's guest Wi-Fi (docs/product/gym-guest-wifi.md).
//
// Never put REVEAL_GYM_GUEST_WIFI_PASSWORD or SAVE_GYM_GUEST_WIFI in a saved cache, an
// outbox or an event: one answers with the password and the other sends it.

const GYM_GUEST_WIFI_FIELDS = `
  gymUuid
  ssid
  passwordAccess
  updatedAt
  viewerCanRemove
`;

/** The network's name, for Home and the gym page. */
export const GET_GYM_GUEST_WIFI = gql`
  query GymGuestWifi($gymUuid: ID!) {
    gymGuestWifi(gymUuid: $gymUuid) {
      ${GYM_GUEST_WIFI_FIELDS}
    }
  }
`;

/** For the gym page and the staff form: with `gym.viewerCanShareGuestWifi`, also when nothing is saved yet. */
export const GET_GYM_PAGE_GUEST_WIFI = gql`
  query GymPageGuestWifi($gymUuid: ID!) {
    gymGuestWifi(gymUuid: $gymUuid) {
      ${GYM_GUEST_WIFI_FIELDS}
    }
    gym(gymUuid: $gymUuid) {
      uuid
      name
      viewerCanShareGuestWifi
    }
  }
`;

/** Only when the climber taps: every gym asked about counts against a small allowance. */
export const REVEAL_GYM_GUEST_WIFI_PASSWORD = gql`
  mutation RevealGymGuestWifiPassword($input: RevealGymGuestWifiPasswordInput!) {
    revealGymGuestWifiPassword(input: $input) {
      gymUuid
      ssid
      password
    }
  }
`;

export const SAVE_GYM_GUEST_WIFI = gql`
  mutation SaveGymGuestWifi($input: SaveGymGuestWifiInput!) {
    saveGymGuestWifi(input: $input) {
      ${GYM_GUEST_WIFI_FIELDS}
    }
  }
`;

export const REMOVE_GYM_GUEST_WIFI = gql`
  mutation RemoveGymGuestWifi($gymUuid: ID!) {
    removeGymGuestWifi(gymUuid: $gymUuid)
  }
`;
