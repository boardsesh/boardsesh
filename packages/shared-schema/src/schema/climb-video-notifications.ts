/** What a climber wants to hear about videos on climbs (docs/product/video-comments.md#notices). */
export const climbVideoNotificationsTypeDefs = /* GraphQL */ `
  "All on until the climber switches one off. Saved with the account, for all their phones."
  type ClimbVideoNotificationSettings {
    "Likes on their videos, in the inbox. Never a push."
    likes: Boolean!
    "Comments on their videos and replies to their comments on any video, in the inbox. Off means no push either."
    comments: Boolean!
    "A push for the same. The value stays while comments is off, and does nothing then."
    commentPushes: Boolean!
  }

  "Only what changes. What is left out or null stays as it is."
  input ClimbVideoNotificationSettingsInput {
    likes: Boolean
    comments: Boolean
    commentPushes: Boolean
  }

  extend type Query {
    climbVideoNotificationSettings: ClimbVideoNotificationSettings!
  }

  extend type Mutation {
    "Gives back all three as they are now. What is in the inbox already stays."
    setClimbVideoNotificationSettings(input: ClimbVideoNotificationSettingsInput!): ClimbVideoNotificationSettings!
  }
`;
