import type { QueryClient } from '@tanstack/react-query';
import { DEFAULT_LOCALE, isSupportedLocale } from '@boardsesh/i18n';
import { hasGraphqlErrorCode } from '@boardsesh/offline-sync/error-classification';
import { WEB_BASE_URL } from '../env';
import { reportHandledError } from '../error-reporting';
import { isGraphqlRateLimitedError } from '../graphql/extract-error-message';
import { acceptClimbVideoRules, type ClimbVideoAccess } from './climb-video-requests';
import { videoAccessKey } from './video-access-key';
import { postViews, videoPosts } from './video-posts';

/** The page with the rules on www, in the climber's own language. */
export function videoRulesUrl(language: string): string {
  const locale = isSupportedLocale(language) && language !== DEFAULT_LOCALE ? `/${language}` : '';
  return `${WEB_BASE_URL}${locale}/video-rules`;
}

/** `newer`: another version of the rules counts since a moment ago, so that is the one to read. */
export type RulesTrouble = 'update' | 'newer' | 'busy' | 'failed';

type Client = Pick<QueryClient, 'cancelQueries' | 'setQueryData' | 'invalidateQueries'>;

/** The account's yes to the rules, saved on the server. Resolves why it did not work, or null. */
export async function agreeToRules(
  client: Client,
  generation: number,
  access: ClimbVideoAccess,
): Promise<RulesTrouble | null> {
  const queryKey = videoAccessKey(generation);
  try {
    await acceptClimbVideoRules(access.rulesVersion);
  } catch (error) {
    if (hasGraphqlErrorCode(error, 'CLIMB_VIDEO_RULES')) {
      await client.invalidateQueries({ queryKey });
      return 'newer';
    }
    if (isGraphqlRateLimitedError(error)) {
      return 'busy';
    }
    reportHandledError(error, { tags: { source: 'climb-video', op: 'accept-rules' } });
    return 'failed';
  }
  // An answer from before the yes would ask them a second time.
  await client.cancelQueries({ queryKey });
  client.setQueryData<ClimbVideoAccess>(queryKey, (last) => ({ ...(last ?? access), rulesAccepted: true }));
  void client.invalidateQueries({ queryKey });
  for (const { id, status } of postViews.all()) {
    if (status.kind === 'failed' && status.reason === 'rules') {
      videoPosts.tryAgain(id);
    }
  }
  return null;
}
