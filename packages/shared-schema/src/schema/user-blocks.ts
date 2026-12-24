/** One climber blocking another. The rules are in docs/product/blocking.md. */
export const userBlocksTypeDefs = /* GraphQL */ `
  "Someone the signed-in climber blocks."
  type BlockedUser {
    "User ID"
    id: ID!
    "Display name"
    displayName: String
    "Avatar URL"
    avatarUrl: String
    "When the block was made (ISO 8601)"
    blockedAt: String!
  }
  extend type PublicUserProfile {
    """
    Whether the signed-in climber blocks this one. The profile then carries only
    a name and a picture. A climber who blocks the viewer reads as a missing
    profile, so this never says anything about the other direction.
    """
    isBlockedByMe: Boolean!
  }
  extend type Query {
    "The climbers the signed-in climber blocks, latest first. Requires authentication."
    blockedUsers: [BlockedUser!]!
  }
  extend type Mutation {
    """
    Block a climber: neither sees the other anywhere, and follows and follow
    requests between the two are removed. They are not told. Blocking someone
    already blocked changes nothing. BAD_USER_INPUT for yourself, NOT_FOUND for
    an account whose profile the caller cannot open.
    """
    blockUser(userId: ID!): Boolean!
    """
    Lift a block. The follows it removed do not come back. True whether or not
    there was a block.
    """
    unblockUser(userId: ID!): Boolean!
  }
`;
