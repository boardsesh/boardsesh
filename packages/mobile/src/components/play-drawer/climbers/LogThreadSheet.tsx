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
import { ClimbLogVideos } from '../../climb-videos/ClimbLogVideos';
import type { PlayOwnLog } from '../../climb-videos/open-log-videos';
import { useClimbLogs } from '../../climb-videos/use-climb-logs';
import { usePlayClimbLogs } from '../../climb-videos/use-play-climb-logs';
import { CommentSheet } from '../../you/CommentSheet';
import { ClimberLogSocial } from './ClimberLogSocial';
import { LogThreadLead, THREAD_PICTURE } from './LogThreadLead';
import { isAnonymousLog, type ClimberLog } from './climber-log-model';
import { useClimberVideos } from './use-climber-videos';
import type { LogThreadTarget } from './use-climbers-sheets';
import { useClimbSubtitle } from './use-climb-subtitle';
import { useLeaveAfterDismiss } from './use-leave-after-dismiss';
import { useLogWords } from './use-log-words';
import { useStoredUserId } from '../../../hooks/use-current-user-id';
import { useFreshVoteSummary } from '../../../lib/graphql/hooks/use-social';
import { getDifficultyIdForGradeName } from '../../../lib/grade-label';

/** While it is closed. */
const NO_CLIMB = { boardName: '', layoutId: null, uuid: '', name: '' };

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
  /** Closes the player, and then goes somewhere else. For a video opened from here. Not without a player. */
  leaveClimb?: (push: () => void) => void;
  /** The parent's way to take both sheets down first. Only with a parent. */
  leaveSheet?: (open: () => void) => void;
  /** From a list of their own logs, which goes on after this one. Otherwise their videos of this climb play. */
  playOwn?: PlayOwnLog;
};

/** The log with the likes as the server has them now. Until it has said, as the tapped row had them. */
function useFreshLikes(log: ClimberLog | null, enabled: boolean): ClimberLog | null {
  const summary = useFreshVoteSummary('tick', log?.uuid ?? null, enabled);
  return log && summary ? { ...log, upvotes: summary.upvotes, userVote: summary.userVote } : log;
}

export function LogThreadSheet({
  target,
  parentSheetId,
  isAuthenticated,
  onClose,
  onOpenProfile,
  onSignIn,
  leaveClimb,
  leaveSheet,
  playOwn,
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
  const { source } = useClimberVideos({
    boardName: shown?.boardName ?? '',
    climbUuid: shown?.climb.uuid ?? null,
    enabled: visible,
  });
  const climb = shown
    ? {
        boardName: shown.boardName,
        layoutId: shown.climb.layoutId ?? null,
        uuid: shown.climb.uuid,
        name: shown.climb.name,
      }
    : NO_CLIMB;
  const { logs } = useClimbLogs(climb, visible && isOwnLog && playOwn === undefined);
  const playClimb = usePlayClimbLogs({ climb, logs, source, leaveClimb });

  return (
    <CommentSheet
      visible={visible}
      entityId={shown?.log.uuid ?? null}
      entityType="tick"
      canComment={isAuthenticated}
      isOwnLog={isOwnLog}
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
            videos={
              shown && isAnonymousLog(log, shown.boardName) && !isOwnLog ? null : (
                <ClimbLogVideos
                  logUuid={log.uuid}
                  climberId={log.userId}
                  source={source}
                  playOwn={isOwnLog ? (playOwn ?? playClimb) : undefined}
                  leaveClimb={leaveClimb}
                  leaveSheet={leaveSheet ?? leave}
                  style={THREAD_PICTURE}
                />
              )
            }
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
