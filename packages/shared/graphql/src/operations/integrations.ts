import { gql } from 'graphql-request';
import type {
  IntegrationProvider,
  IntegrationStatus,
  IntegrationExportResult,
  SessionCardFormat,
} from '@boardsesh/shared-schema';

// ============================================
// External Platform Integrations
// ============================================

const INTEGRATION_STATUS_FIELDS = `
  provider
  connected
  available
  unavailableReason
  externalAccountName
  autoSyncEnabled
  status
  lastSyncAt
  lastError
`;

export const GET_INTEGRATIONS = gql`
  query GetIntegrations {
    integrations {
      ${INTEGRATION_STATUS_FIELDS}
    }
  }
`;

export type GetIntegrationsResponse = {
  integrations: IntegrationStatus[];
};

/**
 * The open athlete slots, read only while the session summary is about to offer
 * Strava. Kept apart from GET_INTEGRATIONS on purpose: the recorded screenshot
 * fixtures key on that document, and no capture flow reaches this one.
 */
export const GET_STRAVA_SLOTS = gql`
  query GetStravaSlots {
    integrations {
      provider
      available
      unavailableReason
      remainingSlots
    }
  }
`;

export type StravaSlotsStatus = Pick<
  IntegrationStatus,
  'provider' | 'available' | 'unavailableReason' | 'remainingSlots'
>;

export type GetStravaSlotsResponse = {
  integrations: StravaSlotsStatus[];
};

export const CREATE_INTEGRATION_OAUTH_HANDOFF = gql`
  mutation CreateIntegrationOAuthHandoff(
    $provider: IntegrationProvider!
    $autoSyncOnConnect: Boolean
    $appVariant: NativeAppVariant
  ) {
    createIntegrationOAuthHandoff(provider: $provider, autoSyncOnConnect: $autoSyncOnConnect, appVariant: $appVariant)
  }
`;

export type CreateIntegrationOAuthHandoffVariables = {
  appVariant?: 'production' | 'dev';
  provider: IntegrationProvider;
  /**
   * True only from a client that tells the climber, before the connect tap,
   * that new sessions upload by themselves. Omitted, a new connection starts
   * with automatic uploads off.
   */
  autoSyncOnConnect?: boolean;
};

export type CreateIntegrationOAuthHandoffResponse = {
  createIntegrationOAuthHandoff: string;
};

export const DISCONNECT_INTEGRATION = gql`
  mutation DisconnectIntegration($provider: IntegrationProvider!) {
    disconnectIntegration(provider: $provider)
  }
`;

export type DisconnectIntegrationVariables = {
  provider: IntegrationProvider;
};

export type DisconnectIntegrationResponse = {
  disconnectIntegration: boolean;
};

export const SET_INTEGRATION_AUTO_SYNC = gql`
  mutation SetIntegrationAutoSync($provider: IntegrationProvider!, $enabled: Boolean!) {
    setIntegrationAutoSync(provider: $provider, enabled: $enabled) {
      ${INTEGRATION_STATUS_FIELDS}
    }
  }
`;

export type SetIntegrationAutoSyncVariables = {
  provider: IntegrationProvider;
  enabled: boolean;
};

export type SetIntegrationAutoSyncResponse = {
  setIntegrationAutoSync: IntegrationStatus;
};

export const SYNC_SESSION_TO_INTEGRATION = gql`
  mutation SyncSessionToIntegration($provider: IntegrationProvider!, $sessionId: ID!) {
    syncSessionToIntegration(provider: $provider, sessionId: $sessionId) {
      provider
      sessionId
      state
      externalActivityId
      externalActivityUrl
      syncedAt
      error
    }
  }
`;

export type SyncSessionToIntegrationVariables = {
  provider: IntegrationProvider;
  sessionId: string;
};

export type SyncSessionToIntegrationResponse = {
  syncSessionToIntegration: IntegrationExportResult;
};

export const GET_SESSION_INTEGRATION_EXPORT = gql`
  query GetSessionIntegrationExport($provider: IntegrationProvider!, $sessionId: ID!) {
    sessionIntegrationExport(provider: $provider, sessionId: $sessionId) {
      provider
      sessionId
      state
      externalActivityId
      externalActivityUrl
      syncedAt
      error
    }
  }
`;

export type GetSessionIntegrationExportResponse = {
  sessionIntegrationExport: IntegrationExportResult | null;
};

export const GET_INTEGRATION_SESSION_PREVIEW = gql`
  query GetIntegrationSessionPreview($sessionId: ID!, $format: SessionCardFormat) {
    integrationSessionPreview(sessionId: $sessionId, format: $format) {
      name
      description
      imageDataUrl
    }
  }
`;

export type IntegrationSessionPreview = {
  name: string;
  description: string;
  imageDataUrl: string;
};

export type GetIntegrationSessionPreviewVariables = {
  sessionId: string;
  format?: SessionCardFormat;
};

export type GetIntegrationSessionPreviewResponse = {
  integrationSessionPreview: IntegrationSessionPreview;
};

export const FINALIZE_INTEGRATION_SESSION = gql`
  mutation FinalizeIntegrationSession($sessionId: ID!) {
    finalizeIntegrationSession(sessionId: $sessionId)
  }
`;

export type FinalizeIntegrationSessionResponse = { finalizeIntegrationSession: boolean };
