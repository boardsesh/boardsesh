import { gql } from 'graphql-request';

export type { AddGymBeaconInput, GymBeacon, GymBeaconKind, GymBeaconPlace } from '../generated/graphql';

// A gym's Bluetooth devices, for its staff (docs/product/gym-beacons.md).

const GYM_BEACON_FIELDS = `
  uuid
  kind
  identity
  deviceName
  place
  board {
    uuid
    name
  }
  needsSecondSign
  createdAt
`;

/** For the setup screen. `viewerCanManageGymBeacons` decides whether the gym page shows the way in. */
export const GET_GYM_BEACONS = gql`
  query GymBeacons($gymUuid: ID!) {
    gymBeacons(gymUuid: $gymUuid) {
      ${GYM_BEACON_FIELDS}
    }
  }
`;

export const GET_CAN_MANAGE_GYM_BEACONS = gql`
  query CanManageGymBeacons($gymUuid: ID!) {
    gym(gymUuid: $gymUuid) {
      uuid
      viewerCanManageGymBeacons
    }
  }
`;

export const ADD_GYM_BEACON = gql`
  mutation AddGymBeacon($input: AddGymBeaconInput!) {
    addGymBeacon(input: $input) {
      ${GYM_BEACON_FIELDS}
    }
  }
`;

export const MOVE_GYM_BEACON = gql`
  mutation MoveGymBeacon($uuid: ID!, $boardUuid: ID) {
    moveGymBeacon(uuid: $uuid, boardUuid: $boardUuid) {
      ${GYM_BEACON_FIELDS}
    }
  }
`;

export const REMOVE_GYM_BEACON = gql`
  mutation RemoveGymBeacon($uuid: ID!) {
    removeGymBeacon(uuid: $uuid)
  }
`;
