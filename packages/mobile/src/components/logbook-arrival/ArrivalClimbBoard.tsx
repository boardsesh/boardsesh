import { memo, useMemo } from 'react';
import { PixelRatio, StyleSheet, View } from 'react-native';
import type { ArrivalClimb } from '@boardsesh/graphql/operations';
import { useBoardRenderData } from '../../lib/use-board-render-data';
import type { BoardArtReadiness } from '../../lib/board-render/ready-board-art';
import { arrivalBoardConfig } from '../../lib/logbook-import/arrival-board';
import { BoardImageNative } from '../BoardImageNative';

type ArrivalClimbBoardProps = {
  boardType: string;
  climb: ArrivalClimb;
  /** The widest the board may draw; its height follows the board's own shape. */
  maxWidth: number;
  /** The tallest it may draw, so a tall MoonBoard still leaves room for its caption. */
  maxHeight: number;
  onArtReadinessChange?: (readiness: BoardArtReadiness) => void;
};

/**
 * One climb on the climber's board, and nothing else: no badge, no scrim, no
 * caption over the art (the caption sits under it). Drawn by `BoardImageNative`,
 * so the overlay goes through the shared render scheduler
 * (`useNativeClimbRender`) like every other board surface, rasterised at the
 * size it is shown. Draws nothing when the climb has no holds or no board.
 */
export const ArrivalClimbBoard = memo(function ArrivalClimbBoard({
  boardType,
  climb,
  maxWidth,
  maxHeight,
  onArtReadinessChange,
}: ArrivalClimbBoardProps) {
  const board = useMemo(() => arrivalBoardConfig(boardType, climb), [boardType, climb]);
  const renderData = useBoardRenderData(board);
  const size = useMemo(() => {
    if (!renderData || !(maxWidth > 0) || !(maxHeight > 0)) {
      return null;
    }
    const scale = Math.min(maxWidth / renderData.boardWidth, maxHeight / renderData.boardHeight);
    return { width: renderData.boardWidth * scale, height: renderData.boardHeight * scale };
  }, [renderData, maxWidth, maxHeight]);
  if (!board || !renderData || !size || !climb.frames) {
    return null;
  }
  return (
    <View style={[styles.root, size]} testID="arrival-climb-board">
      <BoardImageNative
        frames={climb.frames}
        mirrored={climb.isMirror}
        boardName={board.boardName}
        layoutId={board.layoutId}
        sizeId={board.sizeId}
        setIds={board.setIds.join(',')}
        boardWidth={renderData.boardWidth}
        boardHeight={renderData.boardHeight}
        renderWidth={Math.round(size.width * PixelRatio.get())}
        style={size}
        onArtReadinessChange={onArtReadinessChange}
        showGridLabels
      />
    </View>
  );
});

const styles = StyleSheet.create({
  root: { alignSelf: 'center' },
});
