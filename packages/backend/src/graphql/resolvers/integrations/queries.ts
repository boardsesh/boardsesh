import { and, eq } from 'drizzle-orm';
import { GraphQLError } from 'graphql';
import type {
  ConnectionContext,
  IntegrationStatus,
  IntegrationProvider,
  SessionCardFormat,
} from '@boardsesh/shared-schema';
import { db } from '../../../db/client';
import { integrationCredentials, integrationExports } from '@boardsesh/db/schema';
import { applyRateLimit, requireAuthenticated, validateInput } from '../shared/helpers';
import { SUPPORTED_PROVIDERS, providerDbToEnum, providerEnumToDb } from '../../../integrations/registry';
import { getIntegrationAdmission } from '../../../integrations/availability';
import { getSessionIntegrationExport } from '../../../integrations/export-service';
import {
  loadPersonalSessionExport,
  parsePersonalSessionExportSnapshot,
  requirePersonalSessionExportAccess,
  renderPersonalSessionCard,
} from '../../../integrations/personal-session-export';
import { SessionCardBusyError } from '../../../integrations/session-card';
import { IntegrationSessionPreviewSchema, SyncSessionToIntegrationSchema } from '../../../validation/schemas';

/** `extensions.code` when the card renderer is busy; the app asks the climber to try again shortly. */
export const SESSION_CARD_BUSY_CODE = 'SESSION_CARD_BUSY';

export const integrationQueries = {
  sessionIntegrationExport: async (
    _: unknown,
    args: { provider: IntegrationProvider; sessionId: string },
    ctx: ConnectionContext,
  ) => {
    requireAuthenticated(ctx);
    await applyRateLimit(ctx, 120, 'sessionIntegrationExport');
    const { provider, sessionId } = validateInput(SyncSessionToIntegrationSchema, args, 'args');
    return getSessionIntegrationExport(ctx.userId!, providerEnumToDb(provider), sessionId);
  },

  integrationSessionPreview: async (
    _: unknown,
    args: { sessionId: string; format?: SessionCardFormat | null },
    ctx: ConnectionContext,
  ) => {
    requireAuthenticated(ctx);
    await applyRateLimit(ctx, 10, 'integrationSessionPreview');
    const { sessionId, format } = validateInput(
      IntegrationSessionPreviewSchema,
      { sessionId: args.sessionId, format: args.format ?? undefined },
      'args',
    );
    // Always check current participation before serving a private saved card.
    await requirePersonalSessionExportAccess(sessionId, ctx.userId!);
    const [existing] = await db
      .select({ snapshot: integrationExports.snapshot })
      .from(integrationExports)
      .where(
        and(
          eq(integrationExports.userId, ctx.userId!),
          eq(integrationExports.provider, 'strava'),
          eq(integrationExports.sessionId, sessionId),
        ),
      )
      .limit(1);
    const snapshot = existing?.snapshot
      ? parsePersonalSessionExportSnapshot(existing.snapshot)
      : await loadPersonalSessionExport(sessionId, ctx.userId!);
    let imageDataUrl: string;
    try {
      imageDataUrl = await renderPersonalSessionCard(snapshot, format === 'STORY' ? 'story' : 'square');
    } catch (error) {
      // The shared render queue is full: a code the app can say "try again in a moment" for.
      if (error instanceof SessionCardBusyError) {
        throw new GraphQLError(error.message, { extensions: { code: SESSION_CARD_BUSY_CODE } });
      }
      throw error;
    }
    return { name: snapshot.activity.name, description: snapshot.activity.description, imageDataUrl };
  },
  /**
   * One IntegrationStatus per supported provider for the authenticated user.
   * Providers with no credential row report connected=false, autoSyncEnabled
   * defaulting to false (automatic exports need explicit consent).
   */
  integrations: async (_: unknown, __: unknown, ctx: ConnectionContext): Promise<IntegrationStatus[]> => {
    requireAuthenticated(ctx);
    const userId = ctx.userId!;

    const rows = await db.select().from(integrationCredentials).where(eq(integrationCredentials.userId, userId));

    const rowsByProvider = new Map(rows.map((row) => [row.provider, row]));

    const admissions = await Promise.all(
      SUPPORTED_PROVIDERS.map((providerName) => getIntegrationAdmission(userId, providerName)),
    );
    return SUPPORTED_PROVIDERS.map((providerName, index) => {
      const row = rowsByProvider.get(providerName);
      const availability = admissions[index];
      if (!row || !row.encryptedAccessToken) {
        return {
          provider: providerDbToEnum(providerName),
          ...availability,
          connected: false,
          externalAccountName: null,
          autoSyncEnabled: false,
          // A retained tombstone tells clients to erase previously cached
          // identity, activity links and previews after provider-side revoke.
          status: row ? 'revoked' : null,
          lastSyncAt: null,
          lastError: null,
        };
      }
      return {
        provider: providerDbToEnum(providerName),
        ...availability,
        connected: true,
        externalAccountName: row.externalAccountName,
        autoSyncEnabled: row.autoSyncEnabled && row.autoSyncEnabledAt !== null,
        status: row.status as IntegrationStatus['status'],
        lastSyncAt: row.lastSyncAt ? row.lastSyncAt.toISOString() : null,
        lastError: row.lastError,
      };
    });
  },
};
