import { memo, useCallback } from 'react';
import { FeedSocialRow } from '../../you/FeedSocialRow';
import type { ClimberLog } from './climber-log-model';

type ClimberLogSocialProps = {
  log: ClimberLog;
  /** Left out in the thread itself, where the replies are already on screen. */
  onOpenThread?: (log: ClimberLog) => void;
  /** Set for a signed-out reader: the heart leads to sign-in. */
  onSignIn?: () => void;
};

/** Like and reply on one log. The counts come with the log; nothing is asked for per row. */
export const ClimberLogSocial = memo(function ClimberLogSocial({ log, onOpenThread, onSignIn }: ClimberLogSocialProps) {
  const openThread = useCallback(() => onOpenThread?.(log), [onOpenThread, log]);
  return (
    <FeedSocialRow
      entityId={log.uuid}
      entityType="tick"
      upvotes={log.upvotes ?? 0}
      userVote={log.userVote ?? null}
      commentCount={log.commentCount ?? 0}
      onOpenComments={onOpenThread ? openThread : undefined}
      onSignIn={onSignIn}
      compact
    />
  );
});
