export const commentTypeDefs = /* GraphQL */ `
  # ============================================
  # Comments & Votes Types
  # ============================================

  """
  A comment on a social entity (climb, tick, playlist_climb, etc).
  """
  type Comment {
    "Public unique identifier"
    uuid: ID!
    "User who posted the comment"
    userId: ID!
    "Display name of the comment author"
    userDisplayName: String
    "Avatar URL of the comment author"
    userAvatarUrl: String
    "Entity type this comment belongs to"
    entityType: SocialEntityType!
    "Entity ID this comment belongs to"
    entityId: String!
    "Parent comment UUID for replies (null for top-level)"
    parentCommentUuid: String
    "Comment body text (null if deleted)"
    body: String
    "Whether this comment has been deleted"
    isDeleted: Boolean!
    "Number of replies to this comment"
    replyCount: Int!
    "Number of upvotes"
    upvotes: Int!
    "Number of downvotes"
    downvotes: Int!
    "Net vote score (upvotes - downvotes)"
    voteScore: Int!
    "Current user's vote (-1, 0, or 1)"
    userVote: Int!
    "When the comment was created (ISO 8601)"
    createdAt: String!
    "When the comment was last updated (ISO 8601)"
    updatedAt: String!
  }

  """
  Paginated list of comments.
  """
  type CommentConnection {
    "List of comments"
    comments: [Comment!]!
    "Total number of matching comments"
    totalCount: Int!
    "Whether more comments are available"
    hasMore: Boolean!
    "Cursor for next page (used by globalCommentFeed)"
    cursor: String
  }

  """
  Vote summary for an entity.
  """
  type VoteSummary {
    "Entity type"
    entityType: SocialEntityType!
    "Entity ID"
    entityId: String!
    "Number of upvotes"
    upvotes: Int!
    "Number of downvotes"
    downvotes: Int!
    "Net vote score"
    voteScore: Int!
    "Current user's vote (-1, 0, or 1)"
    userVote: Int!
  }

  """
  Input for adding a comment.
  """
  input AddCommentInput {
    privacy: PrivacyPublicationInput
    "Entity type to comment on"
    entityType: SocialEntityType!
    "Entity ID to comment on"
    entityId: String!
    "Parent comment UUID for replies"
    parentCommentUuid: String
    "Comment body text"
    body: String!
    """
    This client can show the rules for climb videos and send acceptClimbVideoRules. Only then is a
    comment on a log with a video refused with CLIMB_VIDEO_RULES. Clients from before videos leave
    it out and have no way to agree. A comment on a video itself always needs the rules.
    """
    canShowVideoRules: Boolean
  }

  """
  Input for updating a comment.
  """
  input UpdateCommentInput {
    privacy: PrivacyPublicationInput
    "UUID of the comment to update"
    commentUuid: ID!
    "New body text"
    body: String!
  }

  """
  Input for voting on an entity.
  """
  input VoteInput {
    "Entity type to vote on"
    entityType: SocialEntityType!
    "Entity ID to vote on"
    entityId: String!
    "Use +1 to like a session, a tick or a video. Other entities accept +1 or -1. Repeat a vote to remove it."
    value: Int!
  }

  """
  Input for fetching comments.
  """
  input CommentsInput {
    "Entity type"
    entityType: SocialEntityType!
    "Entity ID"
    entityId: String!
    "Parent comment UUID to fetch replies for"
    parentCommentUuid: String
    "Sort mode"
    sortBy: SortMode
    "Time period filter"
    timePeriod: TimePeriod
    "Maximum number of comments to return"
    limit: Int
    "Number of comments to skip"
    offset: Int
  }

  """
  Input for fetching vote summaries in bulk.
  """
  input BulkVoteSummaryInput {
    "Entity type"
    entityType: SocialEntityType!
    "List of entity IDs"
    entityIds: [String!]!
  }
`;
