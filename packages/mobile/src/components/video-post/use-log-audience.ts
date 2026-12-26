import type { PrivacyAudience } from '@boardsesh/graphql/operations/privacy';
import { useContentAudience } from '../../lib/graphql/hooks/use-resource-privacy';
import { usePrivacySettings } from '../../lib/graphql/hooks/use-privacy';
import { isBeingSaved } from '../../lib/video-post/log-to-post';
import type { LogAudience } from './audience';

/** A log this phone saved itself a moment ago, and who it was saved for. */
export type JustSaved = { uuid: string; audience: LogAudience };

/**
 * Who can see a log, and so who can watch the video on it. `unknown` until the server has said: this never
 * guesses, not even for a log that is most likely open to everyone.
 */
export function useLogAudience(
  uuid: string | null,
  justSaved: JustSaved | null = null,
): { audience: LogAudience; canChange: boolean } {
  const { data: account } = usePrivacySettings();
  const { data: answer } = useContentAudience('tick', uuid === null || isBeingSaved(uuid) ? undefined : uuid);
  if (uuid === null || !account) {
    return { audience: 'unknown', canChange: false };
  }
  // A server from before there was anything to choose: there every log is open.
  if (!account.enabled) {
    return { audience: 'public', canChange: false };
  }
  if (answer) {
    return { audience: answer.audience satisfies PrivacyAudience, canChange: answer.canEdit };
  }
  return { audience: justSaved?.uuid === uuid ? justSaved.audience : 'unknown', canChange: false };
}
