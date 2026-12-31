import { GraphQLError } from 'graphql';
import { publicBetaEnabled, publicBetaNotice } from '@boardsesh/db/queries';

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
