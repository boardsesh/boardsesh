/** A gym's guest Wi-Fi (docs/product/gym-guest-wifi.md): its name for any climber, its password at the gym. */
export const gymGuestWifiTypeDefs = /* GraphQL */ `
  enum GymGuestWifiPasswordAccess {
    "The network has no password."
    OPEN
    "Climbers at the gym can read it with revealGymGuestWifiPassword."
    SHARED
    "It has one, and the gym chose not to share it here. Climbers ask at the desk."
    ASK_STAFF
  }

  type GymGuestWifi {
    "A merged gym's old uuid answers with the gym that is left."
    gymUuid: ID!
    "1 to 32 bytes, exactly as staff wrote it. Spaces at either end belong to the name."
    ssid: String!
    passwordAccess: GymGuestWifiPasswordAccess!
    updatedAt: String!
    "Whether the viewer can take it down with removeGymGuestWifi."
    viewerCanRemove: Boolean!
  }

  "What a phone needs to join. Don't store, log or track it."
  type GymGuestWifiPassword {
    gymUuid: ID!
    ssid: String!
    password: String!
  }

  input GymGuestWifiPositionInput {
    latitude: Float!
    longitude: Float!
  }

  input RevealGymGuestWifiPasswordInput {
    gymUuid: ID!
    "Boards the phone heard over Bluetooth, at most 10: send the nearest. One that is linked to this gym is enough."
    heardBoards: [ObservedBoardSerialInput!]
    "Where the phone is. Within 150 m of the gym is enough."
    position: GymGuestWifiPositionInput
  }

  input SaveGymGuestWifiInput {
    gymUuid: ID!
    "1 to 32 bytes in UTF-8. Nothing is trimmed."
    ssid: String!
    passwordAccess: GymGuestWifiPasswordAccess!
    "8 to 63 letters, numbers, symbols and spaces (printable ASCII). Needed for SHARED, refused with OPEN and ASK_STAFF."
    password: String
  }

  extend type Gym {
    """
    Whether the viewer can share this gym's guest Wi-Fi: its own staff, at a gym they run. For 14
    days after a claim that approved itself, false for the claimant and for the gym's admins and
    editors, whoever owns the gym now. False while the gym-guest-wifi flag is off.
    """
    viewerCanShareGuestWifi: Boolean!
  }

  extend type Query {
    """
    The gym's guest network, without its password. Null when there is none, signed out, for a
    gym the viewer cannot see or that its own staff don't run, while the gym-guest-wifi flag is
    off, and when the viewer and whoever saved it are in a block. Whoever can edit the gym sees
    it in the last case as well.
    """
    gymGuestWifi(gymUuid: ID!): GymGuestWifi
  }

  extend type Mutation {
    """
    The password, for a climber at the gym. A mutation because every read counts, and so that
    no cache or URL keeps it. The gym's own staff need no heardBoards and no position.
    Null whenever there is nothing to give. It never says why: no password, or not at the gym.
    Ask only when the climber taps, because each gym asked about counts: at most 3 different gyms
    an hour, 5 a UTC day and 20 in 30 days, and 30 tries an hour. RATE_LIMITED (with
    retryAfterSeconds) over that, and SERVICE_UNAVAILABLE when we can't count. The gym's own staff
    get GYM_WIFI_PASSWORD_UNREADABLE when they have to save the password again.
    """
    revealGymGuestWifiPassword(input: RevealGymGuestWifiPasswordInput!): GymGuestWifiPassword
    """
    Save the gym's guest network over the one before. Anything but SHARED erases the stored password.
    FORBIDDEN for everybody but the gym's owner, admins and editors, also for our own admins.
    GYM_HAS_NO_STAFF at a gym its own staff don't run, GYM_CLAIM_PROBATION (with endsAt) for
    staff who have to wait (see viewerCanShareGuestWifi), GYM_WIFI_NAME and GYM_WIFI_PASSWORD for one that can't be used,
    SERVICE_UNAVAILABLE when we can't encrypt, and FEATURE_DISABLED while the flag is off.
    """
    saveGymGuestWifi(input: SaveGymGuestWifiInput!): GymGuestWifi!
    """
    Delete the network and its password. For whoever can edit the gym, our admins and community
    leaders included, also while the flag is off. False when there was none.
    """
    removeGymGuestWifi(gymUuid: ID!): Boolean!
  }
`;
