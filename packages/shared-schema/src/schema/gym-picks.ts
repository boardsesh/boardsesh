/**
 * Gym picks (docs/product/gym-picks.md): public lists a gym's staff chose for
 * climbers new to its boards. Kept out of the Gym type on purpose, so an older
 * backend without these fields only hides the section.
 */
export const gymPicksTypeDefs = /* GraphQL */ `
  "One list a gym's staff picked, tied to the gym board a tap binds."
  type GymPick {
    "0-based place in the gym's order, counted over the picks this viewer receives."
    position: Int!
    "The gym board a tap on this pick binds."
    board: UserBoard!
    playlist: Playlist!
    "How many of the list's climbs light on this board: the same check as when it was picked."
    fitCount: Int!
    "The one angle the fitting climbs share. Null when they are at more than one angle, or none fit."
    angle: Int
    """
    Whether a signed-out climber could open the list and see the board. Climbers
    only ever receive picks where this is true; staff also get the others, to
    show them as "Private now".
    """
    isVisibleToClimbers: Boolean!
  }

  "A public list staff could pick for one board, with how much of it fits."
  type GymPickOption {
    playlist: Playlist!
    "How many of its climbs light on the board. 0 means it cannot be picked for that board."
    fitCount: Int!
    "The one angle the fitting climbs share. Null when mixed or none fit."
    angle: Int
  }

  type GymPickOptionPage {
    options: [GymPickOption!]!
    "Pass back as cursor for the next page. Null on the last page."
    nextCursor: String
  }

  input GymPickOptionsInput {
    gymUuid: ID!
    "The gym board the list is for."
    boardUuid: ID!
    "Matches the list name, case ignored."
    search: String
    cursor: String
  }

  input GymPickInput {
    boardUuid: ID!
    playlistUuid: ID!
  }

  input SetGymPicksInput {
    gymUuid: ID!
    "The whole ordered list. It replaces what the gym had; an empty list removes every pick."
    picks: [GymPickInput!]!
  }

  extend type Query {
    """
    A gym's picks in order. Open to everyone, signed out included. Climbers get
    only picks whose board they can see at the gym and whose list is public and
    visible to them. Staff also get picks hidden from climbers. Empty for a
    missing gym or one the viewer cannot see.
    """
    gymPicks(gymUuid: ID!): [GymPick!]!
    """
    Public lists for one gym board, newest first, each with its fit count.
    Staff only, behind the gym-picks flag.
    """
    gymPickOptions(input: GymPickOptionsInput!): GymPickOptionPage!
  }

  extend type Mutation {
    """
    Replace a gym's picks with this ordered list and return them as staff see
    them. Staff only, behind the gym-picks flag. At most 2 per board and 6 per
    gym. A newly added list must be public to a signed-out climber, match the
    board, and have at least one climb that lights on it; a list already picked
    stays even if it is private now.
    """
    setGymPicks(input: SetGymPicksInput!): [GymPick!]!
  }
`;
