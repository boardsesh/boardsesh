import type { SessionDetailTick, SessionFeedParticipant } from '@boardsesh/shared-schema';
import { memo, useCallback, useMemo, type ReactNode } from 'react';
import { useWindowDimensions } from 'react-native';
import { isClimbLaterViewer } from '../../../lib/climb-later/climb-later-session';
import { climbLaterTargetOfTick } from '../../../lib/climb-later/climb-later-target';
import type { SessionBetaItem } from '../../../lib/climb-videos/session-page-videos';
import { hapticSelection } from '../../../lib/haptics';
import { renderBoardToPlaylistConfig } from '../../../lib/playlists/board-details-for-playlist';
import { tickToClimb } from '../../../lib/tick-to-climb';
import { useDrawerHost } from '../../../providers/drawer-host-provider';
import { ClimbActionsPressable } from '../../climb-actions/ClimbActionsPressable';
import { useRowBookmark } from '../../climb-later/ClimbLaterBookmark';
import type { SessionVideoActions } from '../beta/use-session-beta';
import { workoutRowStacks } from '../workout/workout-layout';
import { LiveClimbRowGrade } from './ClimbRowGrade';
import { climbRowBody } from './ClimbRowLayout';
import { ClimbRowStills } from './ClimbRowStills';
import { lastLogOf, type SessionClimbEntry } from './session-climb-entries';
import type { ClimbSet } from './session-climb-rows';
import { SessionClimbRowView } from './SessionClimbRowView';

/** Beside the climb. A bookmark or large text takes the second one's room. */
const STILLS = 2;
const STILLS_WITH_LESS_ROOM = 1;

type SessionClimbRowProps = {
  entry: SessionClimbEntry;
  set: ClimbSet | null;
  isVariant: boolean;
  /** Null in a session of one. */
  participantById: ReadonlyMap<string, SessionFeedParticipant> | null;
  /** Everybody's logs of each climb by its key. In a workout a climb can stand in more than one place. */
  logsByClimb: ReadonlyMap<string, readonly SessionDetailTick[]>;
  /** The videos of the session by the log they are on. */
  stillsByTick: ReadonlyMap<string, readonly SessionBetaItem[]>;
  videoActions: SessionVideoActions;
  onOpenClimb: (tick: SessionDetailTick) => void;
};

/** What a long press on the climb offers. Null on a board that we can't draw. */
function useMenuTarget(tick: SessionDetailTick, ownLogUuid: string | undefined) {
  const { getClimbActions } = useDrawerHost();
  return useMemo(() => {
    const climb = tickToClimb(tick);
    const config = renderBoardToPlaylistConfig(tick.boardType, tick.layoutId, tick.renderBoard);
    if (!climb || !config) {
      return null;
    }
    return getClimbActions(
      climb,
      {
        boardName: config.boardName,
        layoutId: config.layoutId,
        sizeId: config.sizeId,
        setIds: config.setIds.join(','),
        angle: tick.angle,
      },
      ownLogUuid ? { logUuids: [ownLogUuid] } : undefined,
    );
  }, [tick, ownLogUuid, getClimbActions]);
}

/** One climb of the session: a tap plays from it, a long press opens its menu. */
export const SessionClimbRow = memo(function SessionClimbRow({
  entry,
  set,
  isVariant,
  participantById,
  logsByClimb,
  stillsByTick,
  videoActions,
  onOpenClimb,
}: SessionClimbRowProps) {
  const { key, lead, ticks } = entry;
  const { tick } = lead;
  const hasLargeText = workoutRowStacks(useWindowDimensions().fontScale);
  // A video added from here goes on the viewer's own log: on one of this row before one elsewhere on the page.
  // Exactly one, because a link that could belong to several lands on none of them.
  const isOwn = ({ userId }: SessionDetailTick) => isClimbLaterViewer(userId);
  const ownLog = lastLogOf(ticks.filter(isOwn)) ?? lastLogOf((logsByClimb.get(key) ?? []).filter(isOwn));
  const menuTarget = useMenuTarget(tick, ownLog?.uuid);
  const saveTarget = useMemo(() => climbLaterTargetOfTick(tick), [tick]);
  const bookmark = useRowBookmark({
    target: saveTarget,
    source: 'session',
    climbName: tick.climbName,
    // Nobody saves what they climbed themselves.
    climberId: (ownLog ?? tick).userId,
    isMixed: participantById !== null,
    hasMenu: menuTarget !== null,
  });
  const open = useCallback(() => {
    hapticSelection();
    onOpenClimb(tick);
  }, [onOpenClimb, tick]);
  const renderPress = useCallback(
    (accessibilityLabel: string, children: ReactNode) => (
      <ClimbActionsPressable
        target={menuTarget}
        onPress={open}
        accessibilityLabel={accessibilityLabel}
        style={climbRowBody}
      >
        {children}
      </ClimbActionsPressable>
    ),
    [menuTarget, open],
  );
  const stills = useMemo(() => ticks.flatMap(({ uuid }) => stillsByTick.get(uuid) ?? []), [ticks, stillsByTick]);
  return (
    <SessionClimbRowView
      entry={entry}
      set={set}
      isVariant={isVariant}
      participantById={participantById}
      grade={<LiveClimbRowGrade graded={lead} />}
      stills={
        stills.length > 0 ? (
          <ClimbRowStills
            {...videoActions}
            items={stills}
            room={bookmark || hasLargeText ? STILLS_WITH_LESS_ROOM : STILLS}
            participantById={participantById}
          />
        ) : null
      }
      bookmark={bookmark}
      renderPress={renderPress}
    />
  );
});
