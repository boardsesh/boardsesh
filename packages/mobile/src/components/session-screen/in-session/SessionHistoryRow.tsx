// One tick in the Session tab's history while a session runs: the shared
// SessionHistoryRowView, wrapped in the climb actions pressable (tap opens the
// climb, long-press opens its menu). The logger's name leads the subtitle in a
// party session.

import type { SessionDetailTick, SessionFeedParticipant } from '@boardsesh/shared-schema';
import { memo, useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { StyleProp, ViewStyle } from 'react-native';
import { useGradeFormat } from '../../../hooks/use-grade-format';
import { isClimbLaterViewer } from '../../../lib/climb-later/climb-later-session';
import { formatRelativeTime } from '../../../lib/format-relative-time';
import { hapticSelection } from '../../../lib/haptics';
import { isMultiFrameClimb } from '../../../lib/is-multi-frame-climb';
import { renderBoardToPlaylistConfig } from '../../../lib/playlists/board-details-for-playlist';
import { tickToClimb } from '../../../lib/tick-to-climb';
import { useDrawerHost } from '../../../providers/drawer-host-provider';
import { ClimbActionsPressable } from '../../climb-actions/ClimbActionsPressable';
import { ClimbListItemContent } from '../../ClimbListItemContent';
import { SessionHistoryRowView, type SessionHistoryStatus } from '../../session/SessionHistoryRowView';
import { gradeBadgeColor } from '../../you/profile-chart-colors';

type SessionHistoryRowProps = {
  tick: SessionDetailTick;
  status: SessionHistoryStatus;
  participant?: SessionFeedParticipant;
  onPress: (tick: SessionDetailTick) => void;
};

export const SessionHistoryRow = memo(function SessionHistoryRow({
  tick,
  status,
  participant,
  onPress,
}: SessionHistoryRowProps) {
  const { t } = useTranslation(['session', 'climbs']);
  const { formatGrade, formatGradeByDifficultyId } = useGradeFormat();
  const { getClimbActions } = useDrawerHost();
  let statusLabel: string;
  switch (status) {
    case 'flash':
      statusLabel = t('playView.tickBar.flashSaveLabel');
      break;
    case 'send':
      statusLabel = t('playView.tickBar.sendSaveLabel');
      break;
    case 'attempt':
      statusLabel = t('playView.tickBar.attemptLabel');
      break;
  }
  // Memoized on the tick: the menu target feeds useClimbMenu, which rebuilds the
  // native menu's rows whenever its identity changes.
  const climb = useMemo(() => tickToClimb(tick), [tick]);
  const boardConfig = useMemo(
    () => (tick.layoutId ? renderBoardToPlaylistConfig(tick.boardType, tick.layoutId, tick.renderBoard) : null),
    [tick],
  );
  const historyRowLabel = t('mobile.session.historyRowAria', {
    name: tick.climbName ?? t('detail.unknownClimb'),
    status: statusLabel,
  });
  const rowAccessibilityLabel = isMultiFrameClimb(climb?.framesCount)
    ? `${historyRowLabel}, ${t('mobile.climbRow.frameCount', { ns: 'climbs', count: climb.framesCount })}`
    : historyRowLabel;
  const subtitleParts = [
    participant?.displayName ?? null,
    status === 'flash' ? null : t('detail.attemptCount', { count: tick.attemptCount }),
    formatRelativeTime(tick.climbedAt),
  ].filter((part): part is string => !!part);
  const rawGradeLabel = tick.difficultyName ?? null;
  const gradeLabel =
    formatGradeByDifficultyId(tick.difficulty, tick.boardType) ??
    formatGrade(rawGradeLabel, tick.boardType) ??
    rawGradeLabel;
  const gradeColor = gradeLabel ? gradeBadgeColor(rawGradeLabel ?? gradeLabel) : undefined;

  const handlePress = () => {
    hapticSelection();
    onPress(tick);
  };

  const { uuid: tickUuid, userId: tickUserId, angle: tickAngle } = tick;
  const menuTarget = useMemo(
    () =>
      climb && boardConfig
        ? getClimbActions(
            climb,
            {
              boardName: boardConfig.boardName,
              layoutId: boardConfig.layoutId,
              sizeId: boardConfig.sizeId,
              setIds: boardConfig.setIds.join(','),
              angle: tickAngle,
            },
            isClimbLaterViewer(tickUserId) ? { logUuids: [tickUuid] } : undefined,
          )
        : null,
    [climb, boardConfig, tickUuid, tickUserId, tickAngle, getClimbActions],
  );

  const wrap = (children: ReactNode, style: StyleProp<ViewStyle>) => (
    <ClimbActionsPressable
      target={menuTarget}
      onPress={handlePress}
      accessibilityRole="button"
      accessibilityLabel={rowAccessibilityLabel}
      style={style}
    >
      {children}
    </ClimbActionsPressable>
  );

  return (
    <SessionHistoryRowView
      status={status}
      wrap={wrap}
      fallback={{
        title: tick.climbName ?? t('detail.unknownClimb'),
        subtitle: subtitleParts.join(' · '),
        gradeLabel,
        gradeColor,
      }}
      climbContent={
        climb && boardConfig ? (
          <ClimbListItemContent
            climb={climb}
            boardName={boardConfig.boardName}
            layoutId={boardConfig.layoutId}
            sizeId={boardConfig.sizeId}
            setIds={boardConfig.setIds.join(',')}
            angle={tick.angle}
            showAscentStatus={false}
          />
        ) : undefined
      }
    />
  );
});
