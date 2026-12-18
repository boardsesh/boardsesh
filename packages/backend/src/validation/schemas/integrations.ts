import { z } from 'zod';
import { SessionIdSchema } from './primitives';

/** GraphQL IntegrationProvider enum values. */
export const IntegrationProviderSchema = z.enum(['STRAVA']);

/** Mutations whose only argument is the provider (disconnect, OAuth handoff). */
export const IntegrationProviderArgsSchema = z.object({
  provider: IntegrationProviderSchema,
});

export const CreateIntegrationOAuthHandoffSchema = IntegrationProviderArgsSchema.extend({
  appVariant: z.enum(['production', 'dev']).nullish(),
  autoSyncOnConnect: z.boolean().nullish(),
});

export const DisconnectIntegrationSchema = IntegrationProviderArgsSchema;

export const SetIntegrationAutoSyncSchema = z.object({
  provider: IntegrationProviderSchema,
  enabled: z.boolean(),
});

export const SyncSessionToIntegrationSchema = z.object({
  provider: IntegrationProviderSchema,
  sessionId: SessionIdSchema,
});

/** GraphQL SessionCardFormat enum values; an omitted format is the square card. */
export const SessionCardFormatSchema = z.enum(['SQUARE', 'STORY']).default('SQUARE');

export const IntegrationSessionPreviewSchema = z.object({
  sessionId: SessionIdSchema,
  format: SessionCardFormatSchema,
});
