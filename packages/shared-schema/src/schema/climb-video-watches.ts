/**
 * What a climber watched of the beta videos on climbs, for choosing what to show them
 * next (docs/operations/hosted-beta.md#what-a-climber-watched). Nobody else can read
 * it, whoever posted the video included.
 */
export const climbVideoWatchesTypeDefs = /* GraphQL */ `
  """
  One look at one video. Send each look once it is over, with what happened since the
  last one that was sent. The same look twice, with the same watchedAt, counts once, so
  never change a watchedAt before sending it again.
  Leave out everything after watchedAt while the climber doesn't allow analytics. The
  server saves that part only when their account allows it too.
  """
  input ClimbVideoWatchInput {
    "The video."
    id: ID!
    "When this look ended by the phone's clock, as an ISO 8601 time with milliseconds."
    watchedAt: String!
    "The furthest point they saw, in milliseconds of the video."
    furthestMs: Int
    "How long it played during this look, slow motion in real time."
    watchedMs: Int
    "How often it started over by itself or was played again."
    replays: Int
    slowedDown: Boolean
    openedClimb: Boolean
    putOnBoard: Boolean
  }

  extend type Query {
    "Whether we remember which videos you watch. On until you switch it off."
    videoWatchHistory: Boolean!
    """
    Whether we also keep how you watch them. Only with the history on, and with an Allow to
    analytics whose text said so.
    """
    videoWatchDetail: Boolean!
  }

  extend type Mutation {
    """
    Remember that you watched these, at most 50 at a time. Always true. Videos that you
    may not watch, your own and ids that never were are left out without saying so, and
    with the history off all of them are.

    sentAt is what the phone's clock says at the moment this request leaves, again an ISO
    8601 time with milliseconds. Take it anew for every try, also when the same watches
    are sent again: it shows how far the phone's clock is off.
    """
    saveClimbVideoWatches(watches: [ClimbVideoWatchInput!]!, sentAt: String!): Boolean!
    "Switch the history on or off, and get how it is now. Off also clears it."
    setVideoWatchHistory(enabled: Boolean!): Boolean!
    "Forget every video you watched. The history stays on or off, as it was."
    clearClimbVideoWatches: Boolean!
  }
`;
