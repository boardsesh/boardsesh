import { z } from 'zod';
import { PostgresTextSchema } from './primitives';

// Diagnostics never cost the report when an optional field is malformed.
const releaseText = PostgresTextSchema.trim().min(1).max(128).nullish().catch(null);

export const ReleaseContextInputSchema = z.object({
  channel: releaseText,
  branch: releaseText,
  updateId: releaseText,
  runtimeVersion: releaseText,
  isEmbeddedLaunch: z.boolean().nullish().catch(null),
});

export const OptionalReleaseContextInputSchema = ReleaseContextInputSchema.nullish().catch(null);

export const MobileReleaseStatusInputSchema = ReleaseContextInputSchema.extend({
  platform: z.enum(['ios', 'android', 'web']),
});

export const ProposalReportReleaseContextsArgsSchema = z.object({
  proposalUuid: z.string().trim().min(1).max(128),
});
