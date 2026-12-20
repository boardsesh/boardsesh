export const adminPartnerAppsTypeDefs = /* GraphQL */ `
  "A partner developer ban: the one in force on an account, or one an unban lifted."
  type AdminPartnerDeveloperBan {
    reason: String!
    bannedAt: String!
    bannedByUserId: ID!
    bannedByName: String
    "The account the ban was made against, which may since have been deleted."
    bannedUserId: ID!
    "The ban was made against another account with this account's address (a deleted account's ban that carries over)."
    matchedByAddress: Boolean!
  }

  "Global-admin app directory. Never contains client credentials or connected climber identities."
  type AdminPartnerApp {
    clientId: ID!
    name: String
    publisherName: String
    ownerUserId: ID!
    ownerName: String
    ownerEmail: String
    homepageUrl: String
    createdAt: String!
    disabled: Boolean!
    suspendedAt: String
    "Shown to the developer on the app's card in the developer console."
    suspensionReason: String
    "The admin who suspended the app most recently, while it is suspended."
    suspendedByUserId: ID
    suspendedByName: String
    "The ban in force on the owner's account, or null."
    ownerBan: AdminPartnerDeveloperBan
    "The owner holds the global admin role, so this is one of Boardsesh's own apps. Such an owner cannot be banned."
    ownerIsAdmin: Boolean!
    "The owner proved their current account email for the developer console, by the emailed link or an admin's word. Open mode admits only such an account; the legacy email_verified stamp does not count."
    ownerEmailVerified: Boolean!
    activeConnections: Int!
    newConnectionsLast24Hours: Int!
    maxActiveConnections: Int!
    maxNewConnectionsPerDay: Int!
  }

  type AdminPartnerAppConnection {
    apps: [AdminPartnerApp!]!
    totalCount: Int!
    hasMore: Boolean!
  }

  enum AdminPartnerAppHistoryAction {
    SUSPENDED
    UNSUSPENDED
    LIMITS_CHANGED
    DEVELOPER_BANNED
    DEVELOPER_UNBANNED
    DEVELOPER_EMAIL_VERIFIED
  }

  "One moderation record for an app: its suspensions, its limit changes, and its owner's bans and admin-verified emails."
  type AdminPartnerAppHistoryEntry {
    id: ID!
    action: AdminPartnerAppHistoryAction!
    actorUserId: ID!
    actorName: String
    "Null for a limit change."
    reason: String
    createdAt: String!
    previousMaxActiveConnections: Int
    previousMaxNewConnectionsPerDay: Int
    maxActiveConnections: Int
    maxNewConnectionsPerDay: Int
  }

  type AdminPartnerAppModerationResult {
    "False when the app was already in the requested state."
    changed: Boolean!
    "Null only for an app outside the directory, one with no policy row."
    app: AdminPartnerApp
  }

  type AdminPartnerDeveloperModerationResult {
    "False when there was nothing to do."
    changed: Boolean!
    developerUserId: ID!
    "The ban in force after the change, or null once lifted."
    ban: AdminPartnerDeveloperBan
    "Unban: every ban it lifted, made against this account or carried over by its address. Empty for ban."
    liftedBans: [AdminPartnerDeveloperBan!]!
    "The developer's apps in the directory, after the change."
    apps: [AdminPartnerApp!]!
  }

  type AdminPartnerDeveloperEmailResult {
    "False when the developer's current email was verified already: nothing was written."
    changed: Boolean!
    developerUserId: ID!
    "The developer's apps in the directory, after the change."
    apps: [AdminPartnerApp!]!
  }

  input AdminPartnerAppsInput {
    query: String
    limit: Int
    offset: Int
  }

  input UpdatePartnerAppLimitsInput {
    clientId: ID!
    maxActiveConnections: Int!
    maxNewConnectionsPerDay: Int!
  }

  input SuspendPartnerAppInput {
    clientId: ID!
    "Shown to the developer on the app's card and kept in the audit."
    reason: String!
    "Added to the email the developer gets. The reason is not."
    developerMessage: String
  }

  input UnsuspendPartnerAppInput {
    clientId: ID!
    "Kept in the audit only."
    reason: String!
    "Added to the email the developer gets. The reason is not."
    developerMessage: String
  }

  input BanPartnerDeveloperInput {
    developerUserId: ID!
    "Kept with the ban and written as the suspension reason of each app it suspends."
    reason: String!
    "Added to the email the developer gets. The reason is not."
    developerMessage: String
  }

  input UnbanPartnerDeveloperInput {
    developerUserId: ID!
    "Kept with the ban only."
    reason: String!
  }

  input VerifyPartnerDeveloperEmailInput {
    "The app owner whose current account email is marked as verified."
    developerUserId: ID!
    "The address the admin checked, exactly as shown. Refused with EMAIL_CHANGED when the account's address differs."
    email: String!
    "Kept in the audit only. The developer is not emailed."
    reason: String!
  }

  extend type Query {
    adminPartnerApps(input: AdminPartnerAppsInput): AdminPartnerAppConnection!
    "Newest first, at most 50 records."
    adminPartnerAppHistory(clientId: ID!): [AdminPartnerAppHistoryEntry!]!
  }

  extend type Mutation {
    updatePartnerAppLimits(input: UpdatePartnerAppLimitsInput!): AdminPartnerApp!
    suspendPartnerApp(input: SuspendPartnerAppInput!): AdminPartnerAppModerationResult!
    unsuspendPartnerApp(input: UnsuspendPartnerAppInput!): AdminPartnerAppModerationResult!
    banPartnerDeveloper(input: BanPartnerDeveloperInput!): AdminPartnerDeveloperModerationResult!
    unbanPartnerDeveloper(input: UnbanPartnerDeveloperInput!): AdminPartnerDeveloperModerationResult!
    "Global admins only. Marks the developer's current account email as verified, as the emailed link would."
    verifyPartnerDeveloperEmail(input: VerifyPartnerDeveloperEmailInput!): AdminPartnerDeveloperEmailResult!
  }
`;
