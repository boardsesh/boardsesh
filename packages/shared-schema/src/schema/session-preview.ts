export const sessionPreviewTypeDefs = /* GraphQL */ `
  "Grade-only session highlights for the share card, with no log identifiers."
  type SessionPreviewGrade {
    boardType: String!
    angle: Int!
    status: String!
    difficulty: Int!
    difficultyName: String
  }

  extend type SessionDetail {
    "The hardest successful grade and hardest overall grade, omitting duplicates."
    previewGrades: [SessionPreviewGrade!]!
    "Display names from the visible roster, with a blank space reserved for each unnamed climber."
    previewNames: [String]!
  }
`;
