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
  extend type Query {
    adminReferralClaims(dealId: ID!): [AdminReferralClaim!]!
    referralDashboard: ReferralDashboard!
    referralEligibility: ReferralEligibility!
    searchReferralCreators(query: String!): [ReferralCreator!]!
    adminReferralAccounts(query: String!): [ReferralAccount!]!
    adminReferralDeals: [ReferralDeal!]!
  }
  extend type Mutation {
    setReferralExclusion(dealId: ID!, userId: ID!, excluded: Boolean!, reason: String!): Boolean!
    claimReferral(name: String): Boolean!
    claimReferralUsername(name: String!): String!
    setReferralAlerts(reminders: Boolean!, celebrations: Boolean!): Boolean!
    createReferralDeal(input: ReferralDealInput!): ID!
    endReferralDeal(id: ID!): Boolean!
    reviewReferralBonus(input: ReferralReviewInput!): Boolean!
  }
`;
