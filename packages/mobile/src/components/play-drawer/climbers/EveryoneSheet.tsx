// Relevant logs on this climb, opened from the Climbers card's "See all 216
// climbers" row. The card holds a handful (it lives in the play drawer's plain
// ScrollView); this sheet holds the rest in a virtualised list.
//
// Each opening starts with all qualifying logs and no filters selected.
//
// Driven by a controlled `visible` prop and mounted INSIDE PlayDrawer, so the
// ModalSheet coordinator presents it above the `/play` modal. A log's thread
// opens over the list, so its sheet is mounted inside this one: iOS presents one
// sheet per presenter, and a sibling would close the list to show itself.
import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { Climb } from '@boardsesh/shared-schema';
import { ClimberLogSocial } from './ClimberLogSocial';
import { useClimberColumns } from './ClimbersCardView';
import { EveryoneSheetView, type EveryoneListFooter } from './EveryoneSheetView';
import { FollowClimberButton } from './FollowClimberButton';
import { LogThreadSheet } from './LogThreadSheet';
import { NO_FILTERS, type ClimberEntry, type ClimberLog, type EveryoneFilters } from './climber-log-model';
import { useClimberVideos } from './use-climber-videos';
import { trackThreadOpened, type LogThreadTarget } from './use-climbers-sheets';
import { useClimberCount } from './use-climber-count';
import { useClimbSubtitle } from './use-climb-subtitle';
import { useEveryoneLogs } from './use-everyone-logs';
import { useLeaveAfterDismiss } from './use-leave-after-dismiss';
import { useLogWords } from './use-log-words';
import { useMountedOnFirstOpen } from '../../../hooks/use-mounted-on-first-open';
import { usePrivacyScopedState } from '../../../hooks/use-privacy-scoped-state';
import { useStoredUserId } from '../../../hooks/use-current-user-id';
import { climbLogsSupport } from '../../../lib/graphql/hooks/climb-logs-support';
import { getDifficultyIdForGradeName } from '../../../lib/grade-label';
import type { ManagedSheetHandle } from '../../../providers/sheet-presentation-provider';

type EveryoneSheetProps = {
  visible: boolean;
  climb: Climb | null;
  boardName: string;
  /** The angle the board is set to. */
  angle: number;
  isAuthenticated: boolean;
  onClose: () => void;
  /** Called once the sheet has finished closing. */
  onOpenProfile: (userId: string) => void;
  /** Called once the sheet has finished closing. */
  onSignIn: () => void;
  /** Closes the player, and then goes somewhere else. For a video opened from here. */
  leaveClimb: (push: () => void) => void;
};

export function EveryoneSheet(props: EveryoneSheetProps) {
  return props.isAuthenticated ? <SignedInClimbersSheet {...props} /> : null;
}

function SignedInClimbersSheet({
  visible,
  climb,
  boardName,
  angle,
  isAuthenticated,
  onClose,
  onOpenProfile,
  onSignIn,
  leaveClimb,
}: EveryoneSheetProps) {
  const { t } = useTranslation('session');
  const { t: tCommon } = useTranslation('common');
  const climbUuid = climb?.uuid ?? null;
  const columns = useClimberColumns();
  const words = useLogWords(boardName, angle, getDifficultyIdForGradeName(climb?.difficulty));
  const subtitle = useClimbSubtitle(climb, boardName);
  const count = useClimberCount(boardName, climbUuid, isAuthenticated);
  const { userId: viewerId } = useStoredUserId(isAuthenticated);

  // The chips belong to one opening of the list on one climb. Tagging them with
  // the uuid drops them on a new climb without an effect, so there is never a
  // frame of the previous climb's choices; closing drops them too.
  const [chosen, setChosen] = useState<{ climbUuid: string | null; filters: EveryoneFilters } | null>(null);
  const filters = chosen && chosen.climbUuid === climbUuid ? chosen.filters : NO_FILTERS;
  const toggleFilter = useCallback(
    (filter: keyof EveryoneFilters) => {
      setChosen((previous) => {
        const current = previous && previous.climbUuid === climbUuid ? previous.filters : NO_FILTERS;
        return { climbUuid, filters: { ...current, [filter]: !current[filter] } };
      });
    },
    [climbUuid],
  );

  const clearFilters = useCallback(() => setChosen(null), []);
  const filtered = Object.values(filters).some(Boolean);

  const sheetRef = useRef<ManagedSheetHandle>(null);
  const [thread, setThread] = usePrivacyScopedState<LogThreadTarget>(null);
  // The list's own native sheet, which the thread is presented from. Its id
  // never changes once the list is mounted, and a tap in the list proves it is.
  const [listSheetId, setListSheetId] = useState<string | undefined>();
  const mountThread = useMountedOnFirstOpen(thread !== null);
  if (thread !== null && thread.climb.uuid !== climbUuid) {
    setThread(null);
  }
  const closeThread = useCallback(() => setThread(null), [setThread]);
  const openThread = useCallback(
    (log: ClimberLog) => {
      if (!climb) {
        return;
      }
      setListSheetId(sheetRef.current?.sheetId);
      setThread({ log, climb, boardName, angle });
      trackThreadOpened(log, 'everyone');
    },
    [climb, boardName, angle, setThread],
  );

  // Leaving takes both sheets down: the thread first, then the list, then the
  // new screen. The coordinator holds the list's dismissal until its child has gone.
  const closeBoth = useCallback(() => {
    setThread(null);
    onClose();
  }, [onClose, setThread]);
  const { leave, onFullyDismissed } = useLeaveAfterDismiss(closeBoth);
  const { renderVideos, hasVideo } = useClimberVideos({
    boardName,
    climbUuid,
    enabled: visible,
    leaveClimb,
    leaveSheet: leave,
  });
  const logs = useEveryoneLogs({
    boardName,
    climbUuid,
    angle,
    filters,
    isAuthenticated,
    visible,
    columns,
    hasVideo,
  });
  const openProfile = useCallback((userId: string) => leave(() => onOpenProfile(userId)), [leave, onOpenProfile]);
  const signIn = useCallback(() => leave(onSignIn), [leave, onSignIn]);
  const handleFullyDismissed = useCallback(() => {
    setChosen(null);
    onFullyDismissed();
  }, [onFullyDismissed]);

  const pressEntry = useCallback(
    (entry: ClimberEntry) => {
      if (entry.social) {
        openThread(entry.log);
      } else {
        openProfile(entry.log.userId);
      }
    },
    [openThread, openProfile],
  );
  const renderSocial = useCallback(
    (entry: ClimberEntry) => <ClimberLogSocial log={entry.log} onOpenThread={openThread} />,
    [openThread],
  );
  const { followsKnown } = logs;
  const renderFollow = useCallback(
    (entry: ClimberEntry) =>
      followsKnown && !entry.following && entry.sharedSends !== null ? (
        <FollowClimberButton log={entry.log} viewerId={viewerId} />
      ) : null,
    [followsKnown, viewerId],
  );

  const resolveFooter = (): EveryoneListFooter => {
    if (logs.offline.isOffline) {
      return 'none';
    }
    if (logs.busy) {
      return 'loading';
    }
    if (logs.failed) {
      return 'failed';
    }
    return logs.hasMore ? 'more' : 'none';
  };

  // Says why the list is empty. A request still in flight says nothing yet, and
  // neither does a list with more pages to ask for.
  const resolveEmptyText = (): string | null => {
    const { isBlocked, isOffline, reason } = logs.offline;
    // Literal keys per reason: the i18n linter rejects a computed key.
    if (isBlocked && reason === 'error') {
      return tCommon('mobile.offlineState.errorBody');
    }
    if (isBlocked && reason === 'backend_unreachable') {
      return tCommon('mobile.offlineState.serverBody');
    }
    if (isBlocked || isOffline) {
      return t('mobile.climberLogs.offlineBody');
    }
    if (!logs.exhausted) {
      return null;
    }
    if (filters.likeYou) {
      return t('mobile.climberLogs.likeYouEmpty');
    }
    return filtered ? t('mobile.climberLogs.filterEmpty') : t('mobile.climberLogs.everyone.empty');
  };
  // Only when the chips are why it is empty, not when nobody could be asked.
  const chipsEmptiedIt = filtered && logs.exhausted && !logs.offline.isBlocked && !logs.offline.isOffline;

  return (
    <EveryoneSheetView
      ref={sheetRef}
      visible={visible && climb !== null}
      count={count}
      subtitle={subtitle}
      items={logs.items}
      filters={filters}
      angle={angle}
      columns={columns}
      likeYouAvailable={isAuthenticated && boardName !== 'spray' && climbLogsSupport() === 'social'}
      words={words}
      footer={resolveFooter()}
      emptyText={resolveEmptyText()}
      onClearFilters={chipsEmptiedIt ? clearFilters : undefined}
      onToggleFilter={toggleFilter}
      onPressEntry={pressEntry}
      renderSocial={renderSocial}
      renderVideos={renderVideos}
      renderFollow={isAuthenticated ? renderFollow : undefined}
      onEndReached={logs.loadMore}
      onLoadMore={logs.loadMore}
      onRetry={logs.retry}
      onClose={closeBoth}
      onFullyDismissed={handleFullyDismissed}
    >
      {mountThread ? (
        <LogThreadSheet
          target={thread}
          parentSheetId={listSheetId}
          isAuthenticated={isAuthenticated}
          onClose={closeThread}
          onOpenProfile={openProfile}
          onSignIn={signIn}
          leaveClimb={leaveClimb}
          leaveSheet={leave}
        />
      ) : null}
    </EveryoneSheetView>
  );
}
