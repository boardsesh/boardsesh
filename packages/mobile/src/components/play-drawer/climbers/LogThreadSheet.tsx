// One log and what other climbers say about it: the app's comment sheet with the
// log on top. Any log has one, with a note or without.
//
// It opens from two places, and iOS presents one sheet per presenter. From the
// card it is a sheet of the player. From the Everyone list it is mounted inside
// that list, with the list's sheet as its parent, so the list is still there
// when the thread closes.
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SheetTopBar } from '../../SheetTopBar';
import { CommentSheet } from '../../you/CommentSheet';
import { ClimberLogSocial } from './ClimberLogSocial';
import { LogThreadLead } from './LogThreadLead';
import type { ClimberLog } from './climber-log-model';
import type { LogThreadTarget } from './use-climbers-sheets';
import { useClimbSubtitle } from './use-climb-subtitle';
import { useLeaveAfterDismiss } from './use-leave-after-dismiss';
import { useLogWords } from './use-log-words';
import { useStoredUserId } from '../../../hooks/use-current-user-id';
import { useBulkVoteSummaries } from '../../../lib/graphql/hooks/use-social';
import { getDifficultyIdForGradeName } from '../../../lib/grade-label';

type LogThreadSheetProps = {
  /** The log whose thread is open; null while the sheet is closed. */
  target: LogThreadTarget | null;
  /** Set when this is mounted inside another sheet: that sheet's managed id. */
  parentSheetId?: string;
  isAuthenticated: boolean;
  onClose: () => void;
  /** With a parent, called at once: the parent takes both sheets down. Otherwise once this one has closed. */
  onOpenProfile: (userId: string) => void;
  onSignIn: () => void;
};

/** The log with the likes as the server has them now, not as the list last read them. */
function useFreshLikes(log: ClimberLog | null, enabled: boolean): ClimberLog | null {
  const { data: summaries } = useBulkVoteSummaries('tick', log ? [log.uuid] : [], enabled && log !== null);
  const summary = log ? summaries?.find((entry) => entry.entityId === log.uuid) : undefined;
  return log && summary ? { ...log, upvotes: summary.upvotes, userVote: summary.userVote } : log;
}

export function LogThreadSheet({
  target,
  parentSheetId,
  isAuthenticated,
  onClose,
  onOpenProfile,
  onSignIn,
}: LogThreadSheetProps) {
  const { t } = useTranslation('session');
  const { userId: viewerId } = useStoredUserId(isAuthenticated);
  const nested = parentSheetId !== undefined;

  // The last log stays drawn while the sheet animates out.
  const [held, setHeld] = useState<LogThreadTarget | null>(target);
  if (target !== null && target !== held) {
    setHeld(target);
  }
  const shown = target ?? held;
  const visible = target !== null;
  const log = useFreshLikes(shown?.log ?? null, visible);
  const words = useLogWords(
    shown?.boardName ?? '',
    shown?.angle ?? 0,
    getDifficultyIdForGradeName(shown?.climb.difficulty),
  );
  const subtitle = useClimbSubtitle(shown?.climb, shown?.boardName ?? '');

  const { leave, onFullyDismissed } = useLeaveAfterDismiss(onClose);
  const handleFullyDismissed = useCallback(() => {
    // Nothing on screen needs the log any more, so its replies stop refreshing.
    setHeld(null);
    onFullyDismissed();
  }, [onFullyDismissed]);
  const openProfile = useCallback(
    (userId: string) => (nested ? onOpenProfile(userId) : leave(() => onOpenProfile(userId))),
    [nested, leave, onOpenProfile],
  );
  const signIn = useCallback(() => (nested ? onSignIn() : leave(onSignIn)), [nested, leave, onSignIn]);
  const isOwnLog = log !== null && viewerId !== undefined && log.userId === viewerId;

  return (
    <CommentSheet
      visible={visible}
      entityId={shown?.log.uuid ?? null}
      entityType="tick"
      canComment={isAuthenticated}
      presenterGroup={nested ? `log-thread:${parentSheetId}` : undefined}
      parentSheetId={parentSheetId}
      header={
        <SheetTopBar
          title={t('mobile.climberLogs.thread.title')}
          subtitle={subtitle}
          leading={{ kind: 'close', onPress: onClose }}
        />
      }
      lead={
        log ? (
          <LogThreadLead
            log={log}
            words={words}
            onOpenProfile={isOwnLog ? undefined : openProfile}
            social={<ClimberLogSocial log={log} onSignIn={isAuthenticated ? undefined : signIn} />}
          />
        ) : null
      }
      emptyText={isOwnLog ? t('mobile.climberLogs.thread.emptyOwn') : t('mobile.climberLogs.thread.empty')}
      placeholder={t('mobile.climberLogs.thread.placeholder')}
      signInPrompt={t('mobile.climberLogs.thread.signIn')}
      onSignIn={signIn}
      onOpenProfile={openProfile}
      onFullyDismissed={handleFullyDismissed}
      onClose={onClose}
    />
  );
}
