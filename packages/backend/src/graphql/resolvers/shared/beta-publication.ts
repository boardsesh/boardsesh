import { GraphQLError } from 'graphql';
import { publicBetaEnabled, publicBetaNotice } from '@boardsesh/db/queries';

/** Keep a queued tick even if its incidental link was never approved. Skip URL validation and network lookups. */
export function tickWithApprovedBeta(input: unknown): unknown {
  if (!publicBetaNotice() || !input || typeof input !== 'object' || !('videoUrl' in input)) {
    return input;
  }
  return 'confirmPublicBeta' in input && input.confirmPublicBeta === true ? input : { ...input, videoUrl: null };
}

/** A queued request from an older client must never publish a video that was described as restricted. */
export function requirePublicBetaNotice(confirmed?: boolean | null, audience?: string) {
  if (publicBetaNotice() && (!confirmed || (audience && audience !== 'public'))) {
    throw new GraphQLError('Update Boardsesh to confirm that this beta video is public.', {
      extensions: { code: 'PUBLIC_BETA_CONFIRMATION_REQUIRED' },
    });
  }
}

export const isPublicBeta = (entityType: string) => entityType === 'beta' && publicBetaEnabled();

export function requireEditableAudience(entityType: string) {
  if (isPublicBeta(entityType)) {
    throw new GraphQLError('Published beta videos are public. Edit the log separately.', {
      extensions: { code: 'BAD_USER_INPUT' },
    });
  }
}
