import type { SessionDetailTick } from '@boardsesh/shared-schema';
import { memo, useCallback, useMemo, useState } from 'react';
import { StyleSheet, View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native';
import { describeTickRow } from '../../lib/playlists/use-tick-list-activation';
import type { ClimbArtThumbnail } from '../ClimbArtCard';
import { useCardAspect, useCardRender, type HomeCardClimb } from '../home/cards/home-card-climb';
import { CoverPlate } from '../playlist/CoverPlate';

/** The climb of a log as Home's covers draw one. Nothing to draw without its holds, or on a board this app doesn't know. */
export function coverClimbOf(tick: SessionDetailTick): HomeCardClimb {
  const { board } = describeTickRow(tick);
  const { climbUuid, climbName, frames } = tick;
  return {
    climbUuid,
    name: climbName ?? '',
    frames: frames ?? null,
    board: board && { ...board, boardName: board.boardName as NonNullable<HomeCardClimb['board']>['boardName'] },
  };
}

type SessionCoverBoardProps = {
  tick: SessionDetailTick;
  height: number;
  /** Where the board stands when the room is wider than it is. */
  align?: 'start' | 'center';
  style?: StyleProp<ViewStyle>;
  /** The stories' own, which reports when its art has painted. */
  Thumbnail?: ClimbArtThumbnail;
};

/** One whole climb on a cover's ground, as large as its room. Nothing is ever drawn over it. No room without a climb. */
export const SessionCoverBoard = memo(function SessionCoverBoard({
  tick,
  height,
  align = 'start',
  style,
  Thumbnail,
}: SessionCoverBoardProps) {
  const [room, setRoom] = useState(0);
  const measure = useCallback(({ nativeEvent }: LayoutChangeEvent) => setRoom(nativeEvent.layout.width), []);
  const climb = useMemo(() => coverClimbOf(tick), [tick]);
  const render = useCardRender(climb);
  const aspect = useCardAspect(render);
  const plate = useMemo(() => {
    const width = Math.min(room, height * aspect);
    const boardHeight = width / aspect;
    return {
      left: align === 'center' ? (room - width) / 2 : 0,
      top: (height - boardHeight) / 2,
      width,
      height: boardHeight,
    };
  }, [room, height, aspect, align]);
  if (!render) {
    return null;
  }
  return (
    <View style={[styles.room, { height }, style]} onLayout={measure}>
      {room > 0 ? (
        <CoverPlate render={render} plate={plate} mirrored={tick.isMirror} loadSprayWall Thumbnail={Thumbnail} />
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({ room: { alignSelf: 'stretch' } });
