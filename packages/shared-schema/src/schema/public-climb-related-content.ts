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
    "Whether hostedVideoCount could be read: 'unavailable' when the count failed or the watching switch gave no answer."
    hostedVideoStatus: String!
    "Videos on this climb, at every angle, that somebody signed out may watch. 0 while watching is off for everyone, and on a spray wall. A count only, never a link: a client fetches the list and the signed links itself, as its visitor."
    hostedVideoCount: Int!
  }
`;
