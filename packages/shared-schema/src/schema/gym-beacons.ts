/**
 * Gym beacons (docs/product/gym-beacons.md): Bluetooth devices that never leave
 * a gym, registered by its staff so the app knows where a climber is. Climbers'
 * phones read them from a public file and never through here.
 */
export const gymBeaconsTypeDefs = /* GraphQL */ `
  enum GymBeaconKind {
    "A beacon, known by its Eddystone-UID: 32 hex characters."
    EDDYSTONE
    "Anything else that stays put, such as a TV, known by the name it broadcasts."
    NAME
  }

  enum GymBeaconPlace {
    "Says which gym it is, not which board."
    RECEPTION
    BOARD
  }

  type GymBeaconBoard {
    uuid: ID!
    name: String!
  }

  "A device staff registered. Only for whoever can edit the gym."
  type GymBeacon {
    uuid: ID!
    kind: GymBeaconKind!
    "The Eddystone-UID in lower case, or the name."
    identity: String!
    "What the phone called the device when it was picked. Null when it had no name."
    deviceName: String
    place: GymBeaconPlace!
    """
    The board it is next to. Null at RECEPTION. Null on BOARD as well once climbers can no longer
    see that board at this gym: then the device does nothing until staff move or remove it.
    """
    board: GymBeaconBoard
    """
    Other devices broadcast the same, here or at another gym. Phones then want a second
    sign: their location near the gym, or another of its devices.
    """
    needsSecondSign: Boolean!
    createdAt: String!
  }

  input AddGymBeaconInput {
    gymUuid: ID!
    "Null for reception. Otherwise a board climbers can see at this gym."
    boardUuid: ID
    kind: GymBeaconKind!
    "An Eddystone-UID in any spelling, or the advertised name."
    identity: String!
    deviceName: String
  }

  extend type Gym {
    "Whether the viewer can register devices: whoever can edit a gym its own staff run. False while the gym-beacons flag is off for them."
    viewerCanManageGymBeacons: Boolean!
  }

  extend type Query {
    "The gym's devices, oldest first. Empty for whoever can't manage them."
    gymBeacons(gymUuid: ID!): [GymBeacon!]!
  }

  extend type Mutation {
    """
    Register a device. GYM_BEACONS_CLOSED while the gym-beacons flag is off for the viewer,
    GYM_HAS_NO_STAFF at a gym its own staff don't run, GYM_CLAIM_PROBATION in the 14 days after
    a claim approved itself, GYM_BEACON_EXISTS for one the gym has already, GYM_BEACON_LIMIT
    after 20, and BAD_USER_INPUT for an identity or a board that can't be used.
    """
    addGymBeacon(input: AddGymBeaconInput!): GymBeacon!
    "Say where a device stands now. Null for reception. Fails like addGymBeacon."
    moveGymBeacon(uuid: ID!, boardUuid: ID): GymBeacon!
    "For whoever can edit the gym, also during probation. False when it was gone already."
    removeGymBeacon(uuid: ID!): Boolean!
  }
`;
