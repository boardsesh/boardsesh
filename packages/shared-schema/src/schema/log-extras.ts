/**
 * What hangs on a log besides the log itself: its likes, its comments and its climb
 * videos (docs/product/video-comments.md). A log and its videos share one thread.
 */
export const logExtrasTypeDefs = /* GraphQL */ `
  "The likes, comments and videos of one log, for this viewer."
  type LogExtras {
    tickUuid: ID!
    "Climbers who liked the log or a video on it, each counted once."
    likeCount: Int!
    "Whether this viewer liked either. False signed out."
    viewerLiked: Boolean!
    "Comments and replies on the log and its videos that this viewer can read."
    commentCount: Int!
    """
    How many posted videos are on it. For its own climber: what deleting the log would take
    down. So in any state, also when they can't watch, and with the videos on the hidden
    copies of this log that go with it. That can be more than \`videos\` has.
    """
    videoCount: Int!
    """
    Who can read the log, with the climber's default when it has no audience of its own.
    This does not restrict public beta. Null for everybody but its own climber.
    """
    audience: PrivacyAudience
    "The newest first, at most 10. Empty for whoever can't watch."
    videos: [ClimbVideo!]!
  }

  extend type Query {
    """
    One read for a page of logs, at most 100. One this viewer can't read is left out, and
    never says why. Signed out it works for logs that everybody can read.
    """
    logExtras(tickUuids: [ID!]!): [LogExtras!]!
  }
`;
