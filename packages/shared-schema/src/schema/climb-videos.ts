/**
 * Beta videos posted to a climb (docs/operations/hosted-beta.md). Everyone who
 * may see the climb may watch them.
 */
export const climbVideosTypeDefs = /* GraphQL */ `
  enum ClimbVideoState {
    "Parts of the file are still missing."
    UPLOADING
    "All of the file is there and is being prepared."
    PROCESSING
    "Ready to watch."
    READY
    FAILED
    "Deleted. This id never comes back."
    REMOVED
  }

  "What the signed-in climber can do with beta videos right now. Both are false when signed out."
  type ClimbVideoAccess {
    canPost: Boolean!
    canWatch: Boolean!
  }

  """
  A video and where it goes. Times are milliseconds on the clip's own clock. The
  part that is kept can be 60 seconds, measured generously as 61.
  """
  input PostClimbVideoInput {
    "Made by the phone: a lower-case UUID. The same id with the same input is the same video."
    id: ID!
    boardName: String!
    climbUuid: String!
    angle: Int!
    isMirror: Boolean!
    "Size of the file the phone will send."
    bytes: Int!
    "Null is the start of the clip."
    trimStartMs: Int
    "Null is the end of the clip."
    trimEndMs: Int
    muted: Boolean!
    "The picture for the cover. Null lets the server choose."
    coverAtMs: Int
  }

  "Where the parts go. The links work for a day and give access, so never save them."
  type ClimbVideoUpload {
    id: ID!
    state: ClimbVideoState!
    "Bytes in every part but the last."
    partSize: Int!
    "One link per part, in order. Empty once nothing is left to send."
    urls: [String!]!
    "Numbers of the parts that arrived, counted from 1."
    uploadedParts: [Int!]!
  }

  extend type Query {
    climbVideoAccess: ClimbVideoAccess!
  }

  extend type Mutation {
    """
    Post a video to a climb, or ask how that is going. Send the same input again to
    get fresh links and the parts that are there. The server finishes the video by
    itself once the last part arrives.
    """
    postClimbVideo(input: PostClimbVideoInput!): ClimbVideoUpload!
    "Delete your video for good. Also true when there is nothing to delete."
    deleteClimbVideo(id: ID!): Boolean!
  }
`;
