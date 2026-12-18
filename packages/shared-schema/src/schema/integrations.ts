export const integrationsTypeDefs = /* GraphQL */ `
  enum NativeAppVariant {
    production
    dev
  }

  # ============================================
  # External Platform Integration Types
  # ============================================

  """
  Server-side external platform integrations. Device-local integrations
  (Apple Health, Health Connect) are intentionally absent — they never hold
  server-side credentials and are managed entirely on the device.
  """
  enum IntegrationProvider {
    STRAVA
  }

  """
  Connection state of one external platform integration for the current user.
  """
  type IntegrationStatus {
    provider: IntegrationProvider!
    "Whether this user can connect and export under the current beta configuration"
    available: Boolean!
    "Bounded availability reason; no provider credentials or internal errors"
    unavailableReason: String
    "Athlete slots still open for new connections; null when the integration is closed"
    remainingSlots: Int
    "Whether the user has linked an account for this provider"
    connected: Boolean!
    "Display name of the linked external account (e.g. Strava athlete name)"
    externalAccountName: String
    "Whether finished sessions upload automatically"
    autoSyncEnabled: Boolean!
    "Credential health: 'active' | 'expired' | 'error' | 'revoked'. Null when not connected."
    status: String
    "ISO 8601 timestamp of the last successful upload"
    lastSyncAt: String
    "Most recent sync or token error, if any"
    lastError: String
  }

  """
  Result of exporting a session to an external platform.
  """
  type IntegrationExportResult {
    provider: IntegrationProvider!
    sessionId: ID!
    state: IntegrationExportState!
    "Activity ID on the external platform; null when the export failed"
    externalActivityId: String
    "Web URL of the activity on the external platform"
    externalActivityUrl: String
    "ISO 8601 timestamp of the export"
    syncedAt: String
    "Error message when the export failed"
    error: String
  }

  enum IntegrationExportState {
    QUEUED
    UPLOADING
    SUCCEEDED
    FAILED
    UNCERTAIN
    CANCELLED
  }

  """
  Shape of the session card image. SQUARE (1080x1080) suits a Strava photo;
  STORY (1080x1920) fills a phone story.
  """
  enum SessionCardFormat {
    SQUARE
    STORY
  }

  type IntegrationSessionPreview {
    name: String!
    description: String!
    imageDataUrl: String!
  }
`;
