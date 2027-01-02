/** What the session screen of the app shows on top of the session itself. */
export const sessionDetailPageTypeDefs = /* GraphQL */ `
  extend type SessionDetail {
    """
    The newest videos on the session's logs that the viewer may watch, at most 100, newest first. None of a
    climber whom the session doesn't name, and empty for a viewer who can't watch videos.
    """
    videos: [ClimbVideo!]!
    "The gym it was at. Null without one, for a viewer who may not know, and where the page leaves a climber unnamed."
    gymName: String
  }
`;
