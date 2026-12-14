import { memo, useMemo } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import type { ArrivalClimb } from '@boardsesh/graphql/operations';
import { useBoardRenderData } from '../../lib/use-board-render-data';
import { arrivalBoardConfig } from '../../lib/logbook-import/arrival-board';
import type { PlaylistBoardConfig } from '../../lib/playlists/board-details-for-playlist';
import { useTheme } from '../../providers/theme-provider';
import { useParseFrames } from '../board-renderer/use-parse-frames';
import { FrostedBokeh } from '../FrostedBokeh';
import { useHoldStateColors } from '../play-drawer/use-hold-state-colors';
import { useWallGlowLayer } from '../play-drawer/use-wall-glow';
import { buildWallGlowInput } from '../play-drawer/wall-glow-input';

const NO_HOLDS: never[] = [];

type ArrivalFrostProps = {
  boardType: string;
  climb: ArrivalClimb | null;
  width: number;
  height: number;
  radius?: number;
  style?: StyleProp<ViewStyle>;
  testID?: string;
};

/**
 * A still frost made from one climb's lit holds: the colours of the climber's
 * hardest send, blurred, with no board drawn. The CSS path of `FrostedBokeh`
 * (`moving` off), so it costs no GPU view and never moves. A climb with no
 * holds or no known board leaves the plain fill.
 */
export const ArrivalFrost = memo(function ArrivalFrost({
  boardType,
  climb,
  width,
  height,
  radius = 0,
  style,
  testID = 'arrival-frost',
}: ArrivalFrostProps) {
  const { systemColors } = useTheme();
  const board = useMemo(() => (climb ? arrivalBoardConfig(boardType, climb) : null), [boardType, climb]);
  const boxStyle = useMemo(
    () => [styles.box, { width, height, borderRadius: radius, backgroundColor: systemColors.tertiaryFill }, style],
    [width, height, radius, systemColors.tertiaryFill, style],
  );
  return (
    <View style={boxStyle} testID={testID} pointerEvents="none" accessible={false}>
      {board && climb?.frames ? (
        <FrostLayer
          board={board}
          frames={climb.frames}
          climbUuid={climb.climbUuid}
          mirrored={climb.isMirror}
          width={width}
          height={height}
        />
      ) : null}
    </View>
  );
});

function FrostLayer({
  board,
  frames,
  climbUuid,
  mirrored,
  width,
  height,
}: {
  board: PlaylistBoardConfig;
  frames: string;
  climbUuid: string;
  mirrored: boolean;
  width: number;
  height: number;
}) {
  const { colorScheme } = useTheme();
  const renderData = useBoardRenderData(board);
  const parsed = useParseFrames(frames, board.boardName, renderData?.holdsData ?? NO_HOLDS, mirrored);
  const roleColors = useHoldStateColors(board.boardName, board.layoutId);
  const input = useMemo(
    () =>
      renderData
        ? buildWallGlowInput({
            parsedHolds: parsed,
            roleColors,
            boardWidth: renderData.boardWidth,
            boardHeight: renderData.boardHeight,
            climbUuid,
            frames,
            mirrored,
          })
        : null,
    [renderData, parsed, roleColors, climbUuid, frames, mirrored],
  );
  const layer = useWallGlowLayer(input, width, height, colorScheme, 'full');
  return layer ? <FrostedBokeh layer={layer} testID="arrival-frost-bokeh" /> : null;
}

const styles = StyleSheet.create({
  box: { overflow: 'hidden', borderCurve: 'continuous' },
});
