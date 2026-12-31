import type { SessionDetailTick, SessionFeedParticipant } from '@boardsesh/shared-schema';
import { memo, useCallback, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { isClimbLaterViewer } from '../../lib/climb-later/climb-later-session';
import { climbLaterTargetOfTick } from '../../lib/climb-later/climb-later-target';
import { hapticSelection } from '../../lib/haptics';
import { renderBoardToPlaylistConfig } from '../../lib/playlists/board-details-for-playlist';
import { sessionTickToClimb } from '../../lib/session-tick-mapping';
import { tickToClimb } from '../../lib/tick-to-climb';
import { useDrawerHost } from '../../providers/drawer-host-provider';
import { ClimbActionsPressable } from '../climb-actions/ClimbActionsPressable';
import { useRowBookmark } from '../climb-later/ClimbLaterBookmark';
import { PressableAvatar } from '../PressableAvatar';
import { SessionTickRowView, formatAttemptText } from './SessionTickRowView';
import { SessionTickClimbContent, useSessionTickGrade } from './SessionTickClimbContent';

type SessionTickRowProps = {
  tick: SessionDetailTick;
  isMultiUser: boolean;
  /** Participant who logged the tick, for the leading avatar in multi-user sessions. */
  participant?: SessionFeedParticipant;
  onPress: (tick: SessionDetailTick) => void;
};

export const SessionTickRow = memo(function SessionTickRow({
  tick,
  isMultiUser,
  participant,
  onPress,
}: SessionTickRowProps) {
  const { t } = useTranslation(['session', 'climbs']);
  const grade = useSessionTickGrade(tick);
  const { getClimbActions } = useDrawerHost();

  const attemptText = formatAttemptText(tick, t);
  // The setter moves out of the climb's primary subtitle into the detail line,
  // explicitly labelled, so it's never misread as the person who sent the climb.
  const setterText = tick.setterUsername ? t('detail.setBy', { username: tick.setterUsername }) : null;
  const detailParts = [attemptText, tick.comment ?? null, setterText].filter((part): part is string => !!part);
  const handlePress = useCallback(() => {
    hapticSelection();
    onPress(tick);
  }, [onPress, tick]);

  const menuTarget = useMemo(() => {
    const menuClimb = tickToClimb(tick);
    const config = renderBoardToPlaylistConfig(tick.boardType, tick.layoutId, tick.renderBoard);
    return menuClimb && config
      ? getClimbActions(
          menuClimb,
          {
            boardName: config.boardName,
            layoutId: config.layoutId,
            sizeId: config.sizeId,
            setIds: config.setIds.join(','),
            angle: tick.angle,
          },
          isClimbLaterViewer(tick.userId) ? { logUuids: [tick.uuid] } : undefined,
        )
      : null;
  }, [tick, getClimbActions]);

  const saveTarget = useMemo(() => climbLaterTargetOfTick(tick), [tick]);
  const bookmark = useRowBookmark({
    target: saveTarget,
    source: 'session',
    climbName: tick.climbName,
    climberId: tick.userId,
    isMixed: isMultiUser,
    hasMenu: menuTarget !== null,
  });
  const climb = sessionTickToClimb(tick);
  // The layout-default fallback memoises internally (static board metadata), so
  // this per-row call is O(1) after the first lookup for the board.
  const boardConfig = renderBoardToPlaylistConfig(tick.boardType, tick.layoutId, tick.renderBoard);

  return (
    <SessionTickRowView
      tick={tick}
      isMultiUser={isMultiUser}
      participant={participant}
      onPress={handlePress}
      gradeLabel={grade.gradeLabel}
      gradeColor={grade.gradeColor}
      bookmark={bookmark}
      avatar={
        <PressableAvatar
          userId={participant?.userId}
          uri={participant?.avatarUrl}
          name={participant?.displayName}
          size={28}
        />
      }
      wrapClimbRow={(children, accessibilityLabel, style) => (
        <ClimbActionsPressable
          target={menuTarget}
          onPress={handlePress}
          accessibilityRole="button"
          accessibilityLabel={accessibilityLabel}
          style={style}
        >
          {children}
        </ClimbActionsPressable>
      )}
      climbContent={
        climb && boardConfig ? (
          <SessionTickClimbContent
            climb={climb}
            boardName={boardConfig.boardName}
            layoutId={boardConfig.layoutId}
            sizeId={boardConfig.sizeId}
            setIds={boardConfig.setIds.join(',')}
            angle={tick.angle}
            subtitleDetailParts={detailParts}
            grade={grade}
            primarySubtitleOverride={isMultiUser ? (participant?.displayName ?? null) : null}
          />
        ) : undefined
      }
    />
  );
});
