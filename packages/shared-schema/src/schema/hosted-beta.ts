export const hostedBetaTypeDefs = /* GraphQL */ `
  "Private beta for the authenticated owner. The clip never changes the logbook."
  type HostedBetaVideo {
    id: ID!
    status: String!
    createdAt: String!
    angle: Int!
    isMirror: Boolean!
    bytes: Int!
  }

  input BeginHostedBetaUploadInput {
    boardName: String!
    climbUuid: String!
    angle: Int!
    isMirror: Boolean!
    bytes: Int!
  }

  "One short-lived URL per part, in upload order. Do not persist these URLs."
  type HostedBetaUpload {
    id: ID!
    partSize: Int!
    urls: [String!]!
  }

  "A short-lived HLS grant. Never store it in an offline cache."
  type HostedBetaPlayback {
    url: String!
  }

  extend type Query {
    hostedBetaEnabled: Boolean!
    "Owner inventory for deletion. Refreshes the accessible pending upload when possible."
    myHostedBetaVideos: [HostedBetaVideo!]!
    hostedBetaVideos(boardName: String!, climbUuid: String!): [HostedBetaVideo!]!
    hostedBetaPlayback(id: ID!): HostedBetaPlayback!
  }

  extend type Mutation {
    beginHostedBetaUpload(input: BeginHostedBetaUploadInput!): HostedBetaUpload!
    resumeHostedBetaUpload(id: ID!): HostedBetaUpload!
    finishHostedBetaUpload(id: ID!, etags: [String!]!): Boolean!
    deleteHostedBetaVideo(id: ID!): Boolean!
  }
`;
