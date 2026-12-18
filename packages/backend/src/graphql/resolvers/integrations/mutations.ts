import type { NativeAppVariant } from '@boardsesh/shared-schema/native-app-identity';
import { GraphQLError } from 'graphql';
import type { ConnectionContext, IntegrationStatus, IntegrationExportResult } from '@boardsesh/shared-schema';
import { applyRateLimit, requireAuthenticated, validateInput } from '../shared/helpers';
import {
  CreateIntegrationOAuthHandoffSchema,
  DisconnectIntegrationSchema,
  SetIntegrationAutoSyncSchema,
  SyncSessionToIntegrationSchema,
} from '../../../validation/schemas';
import { providerEnumToDb, providerDbToEnum, type ProviderName } from '../../../integrations/registry';
import { IntegrationHttpError } from '../../../integrations/strava';
import { disconnect, setAutoSync, type IntegrationCredentialRow } from '../../../integrations/credentials';
import { signIntegrationHandoff } from '../../../integrations/state';
import { syncPartySessionForUser, autoSyncSessionForUser } from '../../../integrations/export-service';
import {
  PersonalSessionExportError,
  requirePersonalSessionExportAccess,
} from '../../../integrations/personal-session-export';
import {
  assertIntegrationAvailable,
  getIntegrationAdmission,
  getIntegrationAvailability,
} from '../../../integrations/availability';

/** `extensions.code` when every athlete slot is taken; the app shows "spots are full". */
export const INTEGRATION_FULL_CODE = 'INTEGRATION_FULL';

// Domain errors whose exact wording is ours and safe to show the user. Anything
// else (provider HTTP errors, fetch failures, shape guards) may carry internal
// detail and collapses to a generic message.
const SAFE_EXPORT_ERRORS = new Set<string>(['Integration not connected', 'Export already in progress']);

function sanitizeExportError(error: unknown): string {
  if (error instanceof Error) {
    if (SAFE_EXPORT_ERRORS.has(error.message)) {
      return error.message;
    }
    if (error.message.startsWith('Integration credential is not usable')) {
      return error.message;
    }
    if (error instanceof IntegrationHttpError) {
      return `The provider rejected the upload (status ${error.statusCode})`;
    }
  }
  return 'Export failed';
}

function credentialRowToStatus(provider: ProviderName, row: IntegrationCredentialRow): IntegrationStatus {
  return {
    provider: providerDbToEnum(provider),
    ...getIntegrationAvailability(provider),
    connected: true,
    externalAccountName: row.externalAccountName,
    autoSyncEnabled: row.autoSyncEnabled,
    status: row.status as IntegrationStatus['status'],
    lastSyncAt: row.lastSyncAt ? row.lastSyncAt.toISOString() : null,
    lastError: row.lastError,
  };
}

export const integrationMutations = {
  finalizeIntegrationSession: async (
    _: unknown,
    args: { sessionId: string },
    ctx: ConnectionContext,
  ): Promise<boolean> => {
    requireAuthenticated(ctx);
    await applyRateLimit(ctx, 20, 'finalizeIntegrationSession');
    const { sessionId } = validateInput(SyncSessionToIntegrationSchema, { ...args, provider: 'STRAVA' }, 'args');
    try {
      await requirePersonalSessionExportAccess(sessionId, ctx.userId!);
      await autoSyncSessionForUser(sessionId, ctx.userId!);
      return true;
    } catch (error) {
      // Spectators, removed sessions and empty personal recaps cannot become
      // exportable by retrying. Acknowledge them without revealing private data.
      // Unfinished sessions and infrastructure failures remain retryable.
      if (error instanceof PersonalSessionExportError && !error.retryable) {
        return false;
      }
      throw error;
    }
  },
  /**
   * Mint the short-lived, single-use handoff code that authenticates the
   * browser navigation to GET /integrations/:provider/start. The session JWT
   * stays in this authenticated GraphQL call's headers; only the 60-second
   * purpose-bound code ever appears in a URL.
   */
  createIntegrationOAuthHandoff: async (
    _: unknown,
    args: {
      provider: IntegrationStatus['provider'];
      autoSyncOnConnect?: boolean | null;
      appVariant?: NativeAppVariant | null;
    },
    ctx: ConnectionContext,
  ): Promise<string> => {
    requireAuthenticated(ctx);
    await applyRateLimit(ctx, 10, 'createIntegrationOAuthHandoff');
    const { provider, autoSyncOnConnect, appVariant } = validateInput(
      CreateIntegrationOAuthHandoffSchema,
      args,
      'args',
    );
    const providerName = providerEnumToDb(provider);
    // Check the slots before the climber leaves for Strava: finding out after
    // they authorised would strand a grant we cannot use.
    const admission = await getIntegrationAdmission(ctx.userId!, providerName);
    if (admission.unavailableReason === 'full') {
      throw new GraphQLError('Integration beta is full', { extensions: { code: INTEGRATION_FULL_CODE } });
    }
    if (!admission.available) {
      throw new Error('Integration is not available');
    }
    return signIntegrationHandoff({
      userId: ctx.userId!,
      provider: providerName,
      autoSyncOnConnect: autoSyncOnConnect === true,
      appVariant: appVariant ?? undefined,
    });
  },

  /**
   * Revoke + delete the user's credential for a provider. Returns false when
   * there was no credential to remove (already disconnected) — deliberately
   * not an error, so a double-tap or a retry after a dropped response stays
   * idempotent for the client.
   */
  disconnectIntegration: async (
    _: unknown,
    args: { provider: IntegrationStatus['provider'] },
    ctx: ConnectionContext,
  ): Promise<boolean> => {
    requireAuthenticated(ctx);
    // Disconnect calls the provider's revoke endpoint — rate-limit so rapid
    // disconnect/reconnect cycles can't hammer it.
    await applyRateLimit(ctx, 10, 'disconnectIntegration');
    const { provider } = validateInput(DisconnectIntegrationSchema, args, 'args');
    const userId = ctx.userId!;
    return disconnect(userId, providerEnumToDb(provider));
  },

  /** Toggle automatic upload of finished sessions for a connected provider. */
  setIntegrationAutoSync: async (
    _: unknown,
    args: { provider: IntegrationStatus['provider']; enabled: boolean },
    ctx: ConnectionContext,
  ): Promise<IntegrationStatus> => {
    requireAuthenticated(ctx);
    await applyRateLimit(ctx, 20, 'setIntegrationAutoSync');
    const { provider, enabled } = validateInput(SetIntegrationAutoSyncSchema, args, 'args');
    const userId = ctx.userId!;
    const providerName = providerEnumToDb(provider);

    const updated = await setAutoSync(userId, providerName, enabled);
    if (!updated) {
      throw new Error('Integration not connected');
    }
    return credentialRowToStatus(providerName, updated);
  },

  /**
   * Manually export a party session to a provider. Upload failures return a
   * result with the `error` field set (rather than throwing) so the mobile
   * client can surface a toast and offer a retry.
   */
  syncSessionToIntegration: async (
    _: unknown,
    args: { provider: IntegrationStatus['provider']; sessionId: string },
    ctx: ConnectionContext,
  ): Promise<IntegrationExportResult> => {
    requireAuthenticated(ctx);
    await applyRateLimit(ctx, 10, 'syncSessionToIntegration');
    const { provider, sessionId } = validateInput(SyncSessionToIntegrationSchema, args, 'args');
    const userId = ctx.userId!;
    const providerName = providerEnumToDb(provider);

    // The personal projection authorizes and rejects unfinished/inferred sessions.
    await requirePersonalSessionExportAccess(sessionId, userId);
    assertIntegrationAvailable(providerName);
    try {
      return await syncPartySessionForUser(providerName, userId, sessionId);
    } catch (error) {
      // Upload-time failures are surfaced through the result rather than thrown
      // so the mobile client can toast them. The error export row is already
      // recorded inside syncPartySessionForUser. The message is sanitized —
      // provider/network errors can carry internal detail that must not reach
      // the client.
      return {
        provider: providerDbToEnum(providerName),
        sessionId,
        state: 'FAILED',
        externalActivityId: null,
        externalActivityUrl: null,
        syncedAt: null,
        error: sanitizeExportError(error),
      };
    }
  },
};
