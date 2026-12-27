import { useMemo } from 'react';
import { usePrivacySettings, usePrivacySettingsNow } from '../../lib/graphql/hooks/use-privacy';
import { useAskContentAudiences, useContentAudiences } from '../../lib/graphql/hooks/use-resource-privacy';
import type { SendToPost } from '../../lib/video-post/send-batch';
import { audienceOf, type Audience, type LogAudience } from './audience';

export type BatchLog = {
  /** Who can see the log right now, which can be others than when they approved the video. */
  audience: LogAudience;
  /** And so who can watch. */
  who: Audience;
  /** The log is gone, or a new one was meant for settings that changed since. The others don't wait for it. */
  needsReview: boolean;
};

type Account = ReturnType<typeof usePrivacySettings>['data'];
type Answers = ReturnType<typeof useContentAudiences>;

const logsNamedBy = (approved: readonly SendToPost[]) =>
  approved.flatMap(({ log }) => (log.uuid === null ? [] : [log.uuid]));

/** `answers` are about the logs that these name, in that order. */
function logsOf(approved: readonly SendToPost[], account: Account, answers: Answers): ReadonlyMap<string, BatchLog> {
  const named = logsNamedBy(approved);
  const ofLog = ({ log }: SendToPost): Omit<BatchLog, 'who'> => {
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
}

/**
 * Every approved video by its own log: one selection can hold videos for different people. The answers can be some
 * minutes old, so `askAgain` is for right before a question that names those people, and right before posting one.
 * That can be long after this screen has closed.
 */
export function useBatchLogs(approved: readonly SendToPost[]) {
  const { data: account } = usePrivacySettings();
  const named = useMemo(() => logsNamedBy(approved), [approved]);
  const answers = useContentAudiences('tick', named);
  const ask = useAskContentAudiences('tick');
  const accountNow = usePrivacySettingsNow();
  return {
    logs: useMemo(() => logsOf(approved, account, answers), [approved, account, answers]),
    askAgain: async (about: readonly SendToPost[], signal: AbortSignal) => {
      const said = await ask(logsNamedBy(about), signal);
      return logsOf(about, accountNow(), said);
    },
  };
}
