export const referralTypeDefs = /* GraphQL */ `
  type ReferralCounts {
    signup: Int!
    activation: Int
    retention: Int
    contributors: Int
  }
  type ReferralRule {
    id: ID!
    target: String!
    threshold: Int!
    repeats: Int!
    amountCents: Int!
  }
  input ReferralRuleInput {
    target: String!
    threshold: Int!
    repeats: Int!
    amountCents: Int!
  }
  type ReferralBonus {
    id: ID!
    ruleId: ID!
    occurrence: Int!
    amountCents: Int!
    status: String!
    reason: String
    paidAt: String
    reference: String
  }
  input ReferralReviewInput {
    bonusId: ID!
    status: String!
    reason: String
    paidAt: String
    reference: String
  }
  type ReferralDeal {
    id: ID!
    userId: ID!
    instagram: String!
    name: String!
    startsAt: String!
    endsAt: String!
    status: String!
    currency: String!
    budgetCents: Int!
    counts: ReferralCounts!
    rules: [ReferralRule!]!
    bonuses: [ReferralBonus!]!
    needsReview: Int!
  }
  input ReferralDealInput {
    userId: ID!
    instagram: String!
    shortName: String
    startsAt: String!
    currency: String!
    budgetCents: Int!
    rules: [ReferralRuleInput!]!
    applePageId: String
  }
  type ReferralDashboard {
    name: String!
    username: String
    counts: ReferralCounts!
    reminders: Boolean!
    celebrations: Boolean!
    deals: [ReferralDeal!]!
    "Whether contributor points are on: show the Community builder bar and its footnote."
    contributorPoints: Boolean!
  }
  type ReferralCreator {
    instagram: String!
    name: String!
  }
  type ReferralAccount {
    userId: ID!
    email: String!
    displayName: String
    name: String
  }
  type ReferralEligibility {
    canClaim: Boolean!
    deadline: String!
    dismissed: Boolean!
  }
  type AdminReferralClaim {
    userId: ID!
    signedUpAt: String!
    activatedAt: String
    retainedAt: String
    needsReview: Boolean!
    excluded: Boolean!
  }
  "One invite for the admin points veto. Points only: cash is untouched."
  type AdminReferralInvite {
    referredUserId: ID!
    signedUpAt: String!
    "UTC signup month, YYYY-MM: the invite's points cohort."
    cohortMonth: String!
    dealAttributed: Boolean!
    activated: Boolean!
    retained: Boolean!
    needsReview: Boolean!
    excluded: Boolean!
    "An admin veto is in force on either invite kind."
    vetoed: Boolean!
    "Points the inviter holds for this invite now."
    livePoints: Int!
  }
  "Lasting points blocks on one inviter. They cover invites made after them too."
  type AdminReferralInviteBlocks {
    "Every invite of this account, now and later, earns no points."
    allInvites: Boolean!
    "UTC signup months, YYYY-MM and newest first, whose invites, now and later, earn no points."
    months: [String!]!
  }
  "One veto or restore of one invite kind, from the append-only audit."
  type AdminReferralInviteEvent {
    kind: String!
    "vetoed or restored"
    action: String!
    reason: String!
    adminId: ID!
    createdAt: String!
  }
  extend type Query {
    adminReferralClaims(dealId: ID!): [AdminReferralClaim!]!
    adminReferralInvites(inviterId: ID!): [AdminReferralInvite!]!
    adminReferralInviteEvents(referredUserId: ID!): [AdminReferralInviteEvent!]!
    adminReferralInviteBlocks(inviterId: ID!): AdminReferralInviteBlocks!
    referralDashboard: ReferralDashboard!
    referralEligibility: ReferralEligibility!
    searchReferralCreators(query: String!): [ReferralCreator!]!
    adminReferralAccounts(query: String!): [ReferralAccount!]!
    adminReferralDeals: [ReferralDeal!]!
  }
  extend type Mutation {
    setReferralExclusion(dealId: ID!, userId: ID!, excluded: Boolean!, reason: String!): Boolean!
    "Veto (earnsPoints false) or restore one invite's contributor points. Cash is untouched."
    setReferralInvitePoints(referredUserId: ID!, earnsPoints: Boolean!, reason: String!): Boolean!
    "The same for every invite of one inviter's UTC signup month, including invites added later. Returns the invites changed."
    setReferralCohortPoints(inviterId: ID!, month: String!, earnsPoints: Boolean!, reason: String!): Int!
    "Stop (earnsPoints false) or resume the contributor points of every invite one account makes, now and later. Cash is untouched."
    setReferralInviterPoints(inviterId: ID!, earnsPoints: Boolean!, reason: String!): Boolean!
    claimReferral(name: String): Boolean!
    claimReferralUsername(name: String!): String!
    setReferralAlerts(reminders: Boolean!, celebrations: Boolean!): Boolean!
    createReferralDeal(input: ReferralDealInput!): ID!
    endReferralDeal(id: ID!): Boolean!
    reviewReferralBonus(input: ReferralReviewInput!): Boolean!
  }
`;
