import { useMemo } from 'react';
import type { BetaClimbTarget } from '../../lib/beta-attachment-route';
import { useClimb } from '../../lib/graphql/hooks';
import { getBoardConfigForClimb, renderBoardToPlaylistConfig } from '../../lib/playlists/board-details-for-playlist';
import { LogAscentSheet } from '../LogAscentSheet';
import { ActivityIndicator } from '../ActivityIndicator';

/** Mounted inside the share route so the form presents above that native modal. */
export function ShareBetaLogAscentSheet({
  target,
  visible,
  onClose,
  onFullyDismissed,
}: {
  target: BetaClimbTarget;
  visible: boolean;
  onClose: () => void;
  onFullyDismissed: () => void;
}) {
  const boardConfig = useMemo(
    () =>
      target.renderBoard
        ? renderBoardToPlaylistConfig(target.boardType, target.layoutId, target.renderBoard)
        : getBoardConfigForClimb(target.boardType, target.layoutId, target.compatibleSizeIds),
    [target.boardType, target.layoutId, target.renderBoard, target.compatibleSizeIds],
  );
  const {
    data: climb,
    isPending,
    fetchStatus,
  } = useClimb(
    boardConfig
      ? {
          boardName: target.boardType,
          climbUuid: target.climbUuid,
          layoutId: boardConfig.layoutId,
          sizeId: boardConfig.sizeId,
          setIds: boardConfig.setIds.join(','),
          angle: target.angle,
        }
      : null,
  );
  // The form snapshots its identity when it opens. Wait for the cold metadata
  // read so a MoonBoard's required holds or Woods size can't change after that.
  if (boardConfig && isPending && fetchStatus !== 'paused') {
    return <ActivityIndicator size="small" />;
  }
  const compatibleSizeIds =
    climb?.compatibleSizeIds ??
    target.compatibleSizeIds ??
    (target.boardType === 'woods' && target.renderBoard ? [target.renderBoard.sizeId] : undefined);
  return (
    <LogAscentSheet
      climb={{
        boardType: target.boardType,
        layoutId: target.layoutId,
        compatibleSizeIds,
        frames: climb?.frames ?? target.frames,
      }}
      visible={visible}
      onClose={onClose}
      onFullyDismissed={onFullyDismissed}
      climbUuid={target.climbUuid}
      climbName={target.climbName}
      boardName={target.boardType}
      angle={target.angle}
      isMirror={target.isMirror}
      isBenchmark={target.isBenchmark}
      baseAscensionistCount={climb?.ascensionist_count ?? target.baseAscensionistCount}
      consensusGradeName={climb?.difficulty ?? target.consensusGradeName}
      layoutId={boardConfig?.layoutId ?? target.layoutId ?? undefined}
      sizeId={boardConfig?.sizeId}
      setIds={boardConfig?.setIds.join(',')}
    />
  );
}
