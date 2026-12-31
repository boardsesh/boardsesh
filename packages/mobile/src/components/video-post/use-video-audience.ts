import type { QueryClient } from '@tanstack/react-query';
import { useContentAudience } from '../../lib/graphql/hooks/use-resource-privacy';
import { usePrivacySettings } from '../../lib/graphql/hooks/use-privacy';
import type { LogAudience } from './audience';

/** `no-log`: it names a log that the server doesn't have, or not yet. Until then only its climber can watch. */
export type VideoAudience = LogAudience | 'no-log';

/** A log that was saved without a signal comes in by itself. */
const LOOK_AGAIN_MS = 10_000;

/**
 * Who can watch one of the climber's own videos that is up, from the server. Only that knows about a log that
 * it picked itself, or that it refused after this phone had put it in the queue.
 */
export function useVideoAudience(videoId: string | null): VideoAudience {
  const { data: account } = usePrivacySettings();
  const { data: answer } = useContentAudience('beta', videoId ?? undefined, (last) =>
    last?.canEdit === false && last.audience !== 'public' ? LOOK_AGAIN_MS : false,
  );
  if (account && !account.enabled) {
    return 'public';
  }
  if (!answer) {
    return 'unknown';
  }
  // Published beta is always public once the rollout is complete and has no audience editor.
  return answer.canEdit || answer.audience === 'public' ? answer.audience : 'no-log';
}

/** It went to another log. Until the server says who that is for, nothing here does. */
export function forgetVideoAudience(client: Pick<QueryClient, 'resetQueries'>, videoId: string): void {
  void client.resetQueries({
    predicate: ({ queryKey }) => queryKey[0] === 'contentAudience' && queryKey[3] === 'beta' && queryKey[4] === videoId,
  });
}
