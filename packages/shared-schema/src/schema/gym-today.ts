/** Who climbed at a gym lately (docs/analytics/gym-reporting.md#climbed-here-today). Kept out of the Gym type, like gym picks. */
export const gymTodayTypeDefs = /* GraphQL */ `
  "Who logged a climb on a gym's boards in the last hours. A list of who was there, never a ranking."
  type GymToday {
    """
    Climbers with at least one public log placed at the gym, attempts included.
    The same number for every viewer. Climbers who stay anonymous on boards they
    don't own are counted here and never named.
    """
    climberCount: Int!
    "Flashes and sends among those logs."
    sendCount: Int!
    "The climbers the viewer may see by name, latest log first, at most 8. Can be shorter than climberCount, even empty."
    climbers: [ClimbVideoClimber!]!
    "How many hours back the counts go, ending now."
    windowHours: Int!
  }

  extend type Query {
    """
    Who climbed at a gym in the last 24 hours, on the boards a climber can see
    listed there. Open to everyone who can see the gym, signed out included.
    NOT_FOUND for a missing gym or one the viewer cannot see.
    """
    gymToday(gymUuid: ID!): GymToday!
  }
`;
