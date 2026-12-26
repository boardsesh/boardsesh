import { useMemo } from 'react';
import { usePrivacySettings } from '../../lib/graphql/hooks/use-privacy';
import { useContentAudiences } from '../../lib/graphql/hooks/use-resource-privacy';
import type { ApprovedSend } from '../../lib/video-post/send-batch';
import { audienceOf, type Audience, type LogAudience } from './audience';

export type BatchLog = {
  /** Who can see the log right now, which can be others than when they approved the video. */
  audience: LogAudience;
  /** And so who can watch. */
  who: Audience;
  /** The log is gone, or a new one was meant for settings that changed since. The others don't wait for it. */
  needsReview: boolean;
};

/** Every approved video by its own log: one selection can hold videos for different people. */
export function useBatchLogs(approved: readonly ApprovedSend[]): ReadonlyMap<string, BatchLog> {
  const { data: account } = usePrivacySettings();
  const named = useMemo(() => approved.flatMap(({ log }) => (log.uuid === null ? [] : [log.uuid])), [approved]);
  const answers = useContentAudiences('tick', named);
  return useMemo(() => {
    const ofLog = ({ log }: ApprovedSend): Omit<BatchLog, 'who'> => {
      if (log.uuid === null) {
        const revision = account?.enabled ? account.privacyRevision : null;
        return { audience: log.audience, needsReview: account !== undefined && log.privacyRevision !== revision };
      }
      // A server from before there was anything to choose: there every log is open.
      if (account && !account.enabled) {
        return { audience: 'public', needsReview: false };
      }
      const answer = answers[named.indexOf(log.uuid)];
      const unasked = log.isSavedHere ? log.audience : 'unknown';
      return { audience: answer?.audience ?? unasked, needsReview: answer?.isGone === true && !log.isSavedHere };
    };
    return new Map(
      approved.map((item) => {
        const log = ofLog(item);
        return [item.attempt.id, { ...log, who: audienceOf(item.log.target, account, log.audience) }];
      }),
    );
  }, [approved, account, named, answers]);
}
