/**
 * Gym picks (docs/product/gym-picks.md): public lists a gym's staff chose for
 * climbers new to the gym. Kept out of the Gym type on purpose, so an older
 * backend without these fields only hides the section.
 */
export const gymPicksTypeDefs = /* GraphQL */ `
  "One list a gym's staff picked for climbers new to the gym, tied to the gym board a tap binds."
  type GymPick {
    "0-based place in the gym's order, counted over the picks this viewer receives."
    position: Int!
    "The gym board a tap on this pick binds."
    board: UserBoard!
    playlist: Playlist!
    """
    How many of the list's climbs light on this board: the same check as when it
    was picked. Staff only (gym edit access); null for everyone else, who rely on
    the check made when the pick was saved.
    """
    fitCount: Int
    """
    The one angle the fitting climbs share. Null when they are at more than one
    angle, or none fit, and always null for a viewer who is not staff.
    """
    angle: Int
    """
    Whether a signed-out climber could open the list and see the board. Climbers
    only ever receive picks where this is true; staff also get the others, to
    show them as "Private now".
    """
    isVisibleToClimbers: Boolean!
    """
    Whether this viewer gets the picks on the surface asked for, the same for
    every pick of the gym. On CLIMBS: true signed out, and for a climber with
    ticks on the gym's boards on fewer than 3 days. On HOME: always true. Climbers
    only ever receive picks where this is true; staff get every pick with their
    own value, to mark "Only climbers new to this gym see this".
    """
    shownToViewer: Boolean!
  }

  "Where the picks are drawn, which decides who gets them."
  enum GymPicksSurface {
    "The gym page and Climbs: only climbers new to the gym."
    CLIMBS
    "The gym's section on Home: everyone who can see the gym, staff without the rows hidden from climbers."
    HOME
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
    only picks whose board they can see at the gym, whose list is public and
    visible to them, and that are meant for them on that surface (shownToViewer).
    Staff also get the others. Empty for a missing gym or one the viewer cannot see.
    """
    gymPicks(gymUuid: ID!, surface: GymPicksSurface = CLIMBS): [GymPick!]!
    """
    Public lists for one gym board with at least one climb that lights on it,
    newest first, each with its fit count. Each request reads a bounded number
    of lists, so a page can be short or empty while nextCursor is set.
    Staff only, behind the gym-picks flag.
    """
    gymPickOptions(input: GymPickOptionsInput!): GymPickOptionPage!
  }

  extend type Mutation {
    """
    Replace a gym's picks with this ordered list and return them as staff see
    them. Staff only, behind the gym-picks flag. At most 50 per gym. A newly
    added list must be public to a signed-out climber, match the
    board, and have at least one climb that lights on it; a list already picked
    stays even if it is private now.
    """
    setGymPicks(input: SetGymPicksInput!): [GymPick!]!
  }
`;
