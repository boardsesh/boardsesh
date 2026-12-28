export const publicClimbRelatedContentTypeDefs = /* GraphQL */ `
  input PublicClimbRelatedContentInput {
    boardType: String!
    layoutId: Int!
    sizeId: Int!
    setIds: [Int!]!
    angle: Int!
    climbUuid: String!
    includeNearby: Boolean = true
  }

  type PublicClimbRelatedContent {
    similarStatus: String!
    similarClimbs: [SimilarClimb!]!
    nearbyStatus: String
    nearbyClimbs: [SimilarClimb!]!
    nearbyGrade: String
    betaStatus: String!
    betaHasMore: Boolean!
    betaLinks: [BetaLink!]!
    "Whether hostedVideoCount could be read."
    hostedVideoStatus: String!
    "Videos on this climb, at every angle, that a new account could watch. 0 while new accounts can't watch. Never a link: watching needs an account."
    hostedVideoCount: Int!
  }
`;
