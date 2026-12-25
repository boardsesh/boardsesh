/**
 * Reports about an Instagram or TikTok link on a climb, and what admins do about them
 * (docs/product/beta-link-reports.md). Only admins ever learn who reported.
 */
export const betaLinkReportsTypeDefs = /* GraphQL */ `
  """
  What is wrong with a link, the gravest first. Any of them takes it out of the
  reporter's sight for good. NOT_THE_CLIMB is about that one climb, the others are
  about the video on every climb.
  """
  enum BetaLinkReportReason {
    "The reporter is in it and didn't agree."
    DID_NOT_AGREE
    "Nudity, hate or abuse."
    ABUSE
    "Shows a child or private details."
    CHILD_OR_PRIVATE
    "Spam or ads."
    SPAM
    "The wrong climb, or not climbing."
    NOT_THE_CLIMB
    "Something else. Needs a note."
    OTHER
  }

  enum BetaLinkDecision {
    "Off the climb for NOT_THE_CLIMB, off every climb for any other reason. It stays off."
    TAKE_OFF
    LEAVE_ON
  }

  input ReportBetaLinkInput {
    boardType: String!
    "The one in the BetaLink itself. The climb on screen can have another."
    climbUuid: String!
    "Any spelling of the address will do, such as the one in the BetaLink."
    link: String!
    reason: BetaLinkReportReason!
    "At most 500 characters, and at least 10 for OTHER."
    note: String
  }

  "One climber's report of a link. For admins."
  type BetaLinkReport {
    id: ID!
    reason: BetaLinkReportReason!
    note: String
    "Null when the reporter deleted their account."
    reporter: ClimbVideoClimber
    createdAt: String!
    "What came of it. Null while the report waits."
    outcome: BetaLinkDecision
    resolvedAt: String
  }

  "A video on one climb, with a report that waits for an admin."
  type BetaLinkReviewItem {
    "For lists only. It changes once the oldest report has its answer."
    id: ID!
    boardType: String!
    climbUuid: String!
    "Null when the climb is gone."
    climbName: String
    "Opens the video on Instagram or TikTok."
    link: String!
    thumbnail: String
    "The name on Instagram or TikTok. Often not who added the link."
    postedBy: String
    "Null when the link came with the board's own list, or when that account is gone."
    addedBy: ClimbVideoClimber
    "False when the link went from the climb since, or is off already. It can still be kept off."
    isOnClimb: Boolean!
    "At most 50. First the ones that wait, oldest first, then the newest answered."
    reports: [BetaLinkReport!]!
    "How many reports wait for an answer. Can be more than the 50 in here."
    waitingReports: Int!
    "The first report that nobody has answered yet."
    waitingSince: String!
    "The last report in here that waits. Pass this with the decision."
    upTo: ID!
  }

  type BetaLinkReviewPage {
    items: [BetaLinkReviewItem!]!
    "For the next page. Null on the last one."
    nextCursor: String
    "Every video and climb that waits, on all pages."
    totalCount: Int!
  }

  input ResolveBetaLinkReportsInput {
    boardType: String!
    climbUuid: String!
    link: String!
    decision: BetaLinkDecision!
    upTo: ID!
    "For TAKE_OFF. Left out, it is the gravest of the reports that the admin saw."
    reason: BetaLinkReportReason
  }

  extend type Query {
    "For admins. The longest waiting first, 20 at a time, at most 50."
    betaLinkReports(limit: Int, cursor: String): BetaLinkReviewPage!
    """
    Why a link came off, for whoever added it. Null unless this is a
    beta_link_taken_off notice of the climber who asks, and null once the link is back.
    """
    betaLinkTakenOffReason(notificationUuid: ID!): BetaLinkReportReason
  }

  extend type Mutation {
    """
    Report a link on a climb. The reporter never sees it again, whatever comes of it.
    Everybody else does until an admin takes it off. The second report of a link on the
    same climb is true as well, and changes nothing. BETA_LINK_UNAVAILABLE for a link
    that the caller can't see on that climb.
    """
    reportBetaLink(input: ReportBetaLinkInput!): Boolean!
    """
    For admins. Answers the reports of this video on this climb that wait, up to the one
    the admin saw last. Later ones keep waiting, unless the video comes off every climb:
    that answers every report of it. BETA_LINK_REPORTS_CHANGED when none of what the
    admin saw waits any more: load the queue again.
    """
    resolveBetaLinkReports(input: ResolveBetaLinkReportsInput!): Boolean!
  }
`;
