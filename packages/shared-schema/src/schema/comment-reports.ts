/**
 * Reports about a comment, on anything that takes comments, and what admins do about
 * them (docs/product/comment-reports.md). Its author never hears of one.
 */
export const commentReportsTypeDefs = /* GraphQL */ `
  "What is wrong with a comment."
  enum CommentReportReason {
    "Hate, threats or bullying."
    ABUSE
    "Nudity or sex."
    SEXUAL
    "About a child, or private details."
    CHILD_OR_PRIVATE
    SPAM
    "Something else. Needs a note."
    OTHER
  }

  enum CommentReportDecision {
    "Take the comment away for everybody."
    REMOVE
    "Leave it up. It stays gone for whoever reported it."
    KEEP
  }

  "One climber's report of a comment. For admins."
  type CommentReport {
    id: ID!
    reason: CommentReportReason!
    note: String
    "Null when the reporter deleted their account."
    reporter: ClimbVideoClimber
    "The words the reporter read. Null when they are still the same."
    bodyThen: String
    createdAt: String!
    "Null while the report waits."
    outcome: CommentReportDecision
    resolvedAt: String
  }

  "A comment with a report that waits for an admin."
  type CommentReviewItem {
    commentUuid: ID!
    "What the comment is on."
    entityType: SocialEntityType!
    entityId: String!
    author: ClimbVideoClimber!
    "The words now. Null when its author deleted it, or whatever it was on is gone."
    body: String
    "The words of the comment that this one answers, while both are there."
    repliesTo: String
    "Null when the comment is gone."
    commentedAt: String
    "At most 50. First the ones that wait, oldest first, then the newest answered."
    reports: [CommentReport!]!
    "How many reports wait for an answer. Can be more than the 50 in here."
    waitingReports: Int!
    "The first report that nobody has answered yet."
    waitingSince: String!
    "The last report in here that waits. Pass this with the decision."
    upTo: ID!
    "An admin stopped the author posting videos and commenting on them."
    postingStopped: Boolean!
  }

  type CommentReviewPage {
    items: [CommentReviewItem!]!
    "For the next page. Null on the last one."
    nextCursor: String
    "Every comment that waits, on all pages."
    totalCount: Int!
  }

  extend type Query {
    """
    For admins. The longest waiting first, 20 at a time, at most 50. Never a comment by
    the admin who asks: a report about one waits for another admin.
    """
    commentReports(limit: Int, cursor: String): CommentReviewPage!
  }

  extend type Mutation {
    """
    Report a comment. It is gone for the reporter at once and for good, with everything
    under it. For everybody else nothing changes until an admin decides. Once per
    comment, and true as well when they reported it before.
    BAD_USER_INPUT for their own comment, NOT_FOUND for one they cannot read. A note has
    at most 500 characters, and at least 10 for OTHER.
    """
    reportComment(commentUuid: ID!, reason: CommentReportReason!, note: String): Boolean!
    """
    For admins. REMOVE deletes the comment and answers every report on it. KEEP answers
    the ones up to the last that the admin saw. Later ones keep waiting, and so does the
    comment then.
    COMMENT_REPORTS_CHANGED when none of them waits any more: load the queue again.
    """
    resolveCommentReports(commentUuid: ID!, decision: CommentReportDecision!, upTo: ID!): Boolean!
  }
`;
