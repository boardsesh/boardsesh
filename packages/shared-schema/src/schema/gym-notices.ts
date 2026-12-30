/**
 * Gym notices (docs/product/gym-notices.md): one short text a gym's staff show
 * their climbers in the app, and the reports about them.
 */
export const gymNoticesTypeDefs = /* GraphQL */ `
  "A gym's notice to its climbers. Plain text: never turn anything in it into a link."
  type GymNotice {
    uuid: ID!
    "The gym it is up at. A merged gym's old uuid answers with the gym that is left."
    gymUuid: ID!
    "At most 280 characters."
    body: String!
    createdAt: String!
    "14 days after it went up. Then it is gone by itself."
    expiresAt: String!
    """
    One of the people who run the gym wrote it, as things were when it went up. Always
    true for now, because nobody else can post. If it is ever false, don't say "from the gym".
    """
    postedByStaff: Boolean!
    "Whether the viewer can take it down with removeGymNotice. They can't report it then."
    viewerCanRemove: Boolean!
  }

  enum GymNoticeReportDecision {
    "Take the notice down for everybody."
    REMOVE
    "Leave it up. It stays gone for whoever reported it."
    KEEP
  }

  "One climber's report of a gym's notice. For admins."
  type GymNoticeReport {
    id: ID!
    reason: CommentReportReason!
    note: String
    "Null when the reporter deleted their account."
    reporter: ClimbVideoClimber
    createdAt: String!
    "Null while the report waits."
    outcome: GymNoticeReportDecision
    resolvedAt: String
  }

  "A gym's notice with a report that waits for an admin."
  type GymNoticeReviewItem {
    noticeUuid: ID!
    gymUuid: ID!
    gymName: String!
    "The words the reporters read. A notice never changes, and is kept when staff replace it."
    body: String!
    "Null when they deleted their account."
    author: ClimbVideoClimber
    postedAt: String!
    "Climbers can still read it."
    isLive: Boolean!
    "At most 50. First the ones that wait, oldest first, then the newest answered."
    reports: [GymNoticeReport!]!
    waitingReports: Int!
    "When the first report came that nobody has answered yet."
    waitingSince: String!
  }

  type GymNoticeReviewPage {
    items: [GymNoticeReviewItem!]!
    "For the next page. Null on the last one."
    nextCursor: String
    "Every notice that waits, on all pages."
    totalCount: Int!
  }

  extend type Gym {
    "Whether the viewer can post this gym's notice: its own staff, at a gym they run. False while the gym-notices flag is off."
    viewerCanPostGymNotice: Boolean!
  }

  extend type Query {
    """
    The gym's notice that is up now. Null when there is none, for a gym the viewer
    cannot see or that its own staff don't run, while the gym-notices flag is off, after the
    viewer reported it, and when the viewer and whoever posted it are in a block.
    Whoever can edit the gym sees it in the last two cases as well.
    """
    gymNotice(gymUuid: ID!): GymNotice
    """
    For admins. The longest waiting first, 20 at a time, at most 50. Never a notice the
    admin wrote, or one of a gym they are staff at: that waits for another admin.
    """
    gymNoticeReports(limit: Int, cursor: String): GymNoticeReviewPage!
  }

  extend type Mutation {
    """
    Put up a notice. It takes the place of the one that is up. For the gym's owner, admins
    and editors, at most 3 times a day per gym, 1 to 280 characters. FORBIDDEN for
    everybody else, also for our own admins and community leaders.
    GYM_NOTICE_LINK for a link, COMMENT_WORDS_REFUSED for a refused word,
    GYM_NOTICE_LIMIT after 3 posts, GYM_HAS_NO_STAFF at a gym its own staff don't run, and
    FEATURE_DISABLED while the gym-notices flag is off.
    """
    postGymNotice(gymUuid: ID!, body: String!): GymNotice!
    "Take the notice down. For whoever can edit the gym, our admins and community leaders included. False when there was none."
    removeGymNotice(gymUuid: ID!): Boolean!
    """
    Report a notice to our team. It is gone for the reporter at once and for good. For
    everybody else nothing changes until an admin decides, and the gym never hears of it.
    Once per notice, and true as well when they reported it before.
    BAD_USER_INPUT for somebody who can take it down themselves, NOT_FOUND for one they
    cannot read. A note has at most 500 characters, and at least 10 for OTHER.
    """
    reportGymNotice(noticeUuid: ID!, reason: CommentReportReason!, note: String): Boolean!
    """
    For admins. Answers every report on the notice that waits.
    GYM_NOTICE_REPORTS_CHANGED when none does any more: load the queue again.
    """
    resolveGymNoticeReports(noticeUuid: ID!, decision: GymNoticeReportDecision!): Boolean!
  }
`;
