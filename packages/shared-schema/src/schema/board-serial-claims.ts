export const boardSerialClaimsTypeDefs = /* GraphQL */ `
  "Pending support request, visible only to global admins. A stale target can still be closed."
  type BoardSerialClaim {
    uuid: ID!
    createdAt: String!
    claimantName: String
    gymUuid: ID
    gymName: String
    boardUuid: ID
    boardName: String
    boardSlug: String
    currentTarget: Boolean!
    serialNumber: String!
    hasPhoto: Boolean!
  }
  extend type Query {
    "Oldest first, up to 50 pending claims. Global admin only."
    adminBoardSerialClaims(offset: Int): [BoardSerialClaim!]!
  }
  extend type Mutation {
    "Discard the submitted serial and photo after manual review. Never changes a board."
    closeBoardSerialClaim(claimUuid: ID!): Boolean!
  }
`;
