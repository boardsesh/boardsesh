/** What the server says about a climber who has a name and followers, and nothing in the feeds of their page. */
export const PROFILE_ANSWERS: Readonly<Record<string, unknown>> = {
  GetPublicProfile: {
    publicProfile: {
      id: 'climber-1',
      displayName: 'Sam',
      avatarUrl: null,
      followerCount: 4,
      followingCount: 2,
      isFollowedByMe: false,
    },
  },
  GetUserAscentsFeed: { userAscentsFeed: { items: [], hasMore: false, totalCount: 0 } },
  GetSessionGroupedFeed: { sessionGroupedFeed: { sessions: [], hasMore: false, cursor: null } },
  GetMyContributionStanding: { myContributionStanding: null },
};
