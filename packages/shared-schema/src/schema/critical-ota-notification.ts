export const criticalOtaNotificationTypeDefs = /* GraphQL */ `
  type CriticalOtaNotification {
    updateId: String!
    runtimeVersion: String!
    publishedAt: String!
  }

  extend type Query {
    """
    A critical fix still served to this native runtime; null after applying or superseding it.
    """
    criticalOtaNotification(
      platform: MobileStorePlatform!
      runtimeVersion: String!
      runningUpdateId: String
    ): CriticalOtaNotification
  }
`;
