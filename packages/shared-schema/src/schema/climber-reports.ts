/**
 * Reports about a climber, and what admins do about them
 * (docs/product/climber-reports.md). The reported climber never hears of one.
 */
export const climberReportsTypeDefs = /* GraphQL */ `
  "What is wrong with a climber, the gravest first."
  enum ClimberReportReason {
    "A name or a picture that isn't OK."
    NAME_OR_PICTURE
    "Bullying or threats."
    BULLYING
    "Pretending to be somebody else."
    PRETENDING
    "Something else. Needs a note."
    OTHER
  }

  enum ClimberReportDecision {
    NOTHING_TO_DO
    "Needs a note about what was done. Nothing else keeps that."
    DEALT_WITH
  }

  "One climber's report of another. For admins."
  type ClimberReport {
    id: ID!
    reason: ClimberReportReason!
    note: String
    "Null when the reporter deleted their account."
    reporter: ClimbVideoClimber
    "The name the reporter saw. Null when it is still the same, or when there was none."
    nameThen: String
    "The climber has another picture since, or none any more. The old one is not kept."
    pictureChanged: Boolean!
    createdAt: String!
    "Null while the report waits."
    outcome: ClimberReportDecision
    "What an admin did about it. Only admins read it."
    adminNote: String
    resolvedAt: String
  }

  "A climber with a report that waits for an admin."
  type ClimberReviewItem {
    climber: ClimbVideoClimber!
    "The ones that wait first, then the newest. At most 50."
    reports: [ClimberReport!]!
    "How many reports wait for an answer."
    waitingReports: Int!
    "The first report that nobody has answered yet."
    waitingSince: String!
    "The newest report that waits. Pass this with the decision."
    upTo: ID!
    "An admin stopped this climber posting videos."
    postingStopped: Boolean!
  }

  type ClimberReviewPage {
    items: [ClimberReviewItem!]!
    "For the next page. Null on the last one."
    nextCursor: String
    "Every climber who waits, on all pages."
    totalCount: Int!
  }

  extend type Query {
    """
    For admins. The longest waiting first, 20 at a time, at most 50. Never the admin
    who asks: a report about them waits for another one.
    """
    climberReports(limit: Int, cursor: String): ClimberReviewPage!
  }

  extend type Mutation {
    """
    Report a climber. Only admins learn of it, and nothing changes for anybody.
    While a report of theirs waits, another one changes nothing and is true as well.
    BAD_USER_INPUT for yourself, NOT_FOUND for an account whose profile the caller
    cannot open. A note has at most 500 characters, and at least 10 for OTHER.
    """
    reportClimber(userId: ID!, reason: ClimberReportReason!, note: String): Boolean!
    """
    For admins. Answers the reports about this climber that wait, up to the one the
    admin saw last. CLIMBER_REPORTS_CHANGED when none of them waits any more: load
    the queue again. DEALT_WITH needs a note, at most 500 characters.
    """
    resolveClimberReports(climberId: ID!, decision: ClimberReportDecision!, upTo: ID!, note: String): Boolean!
  }
`;
