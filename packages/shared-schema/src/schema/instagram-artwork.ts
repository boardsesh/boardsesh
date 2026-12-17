export const instagramArtworkTypeDefs = /* GraphQL */ `
  enum InstagramArtworkKind {
    climb
    playlist
    profile
    session
    month
    year
  }

  enum SessionArtworkScope {
    personal
    crew
    both
  }

  extend type SessionDetail {
    "Which completed session results this viewer can export. Null for live sessions and nonparticipants."
    artworkScope: SessionArtworkScope
  }

  enum InstagramArtworkStyle {
    card
    minimal
    visual
    "Compact transparent climb overlay for beta footage."
    beta
    "Climb name, grade and angle without a board diagram."
    text
  }

  input InstagramArtworkInput {
    kind: InstagramArtworkKind!
    style: InstagramArtworkStyle!
    branded: Boolean!
    gradeFormat: String!
    "Climb, playlist, profile or completed session identifier. Monthly and yearly recaps always belong to the caller."
    id: ID
    boardType: String
    layoutId: Int
    sizeId: Int
    setIds: String
    angle: Int
    mirrored: Boolean
    crew: Boolean
    "YYYY-MM or YYYY for the selected recap."
    period: String
    timeZone: String
  }

  extend type Mutation {
    "Creates a private PNG data URL for the current viewer, or null if unavailable."
    createInstagramArtwork(input: InstagramArtworkInput!): String
  }
`;
