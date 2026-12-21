import { memo, useMemo, type ReactNode } from 'react';
import type { BoardName } from '@boardsesh/shared-schema';
import { useCompScreenModel, wallDisplayCompModel } from '../../lib/comps/comp-screen-model';
import { useBoardCompWatch } from '../../lib/comps/use-board-comp-watch';
import { useGymCompsEnabled } from '../../lib/comps/use-gym-comps-enabled';
import type { CompBoard } from '../comp-setup/use-comp-board';
import { WallDisplayCompView } from './WallDisplayCompView';

type WallDisplayCompGateProps = {
  /** The board this iPad is the wall display for. */
  boardUuid: string | null | undefined;
  boardConfig: { boardName: string; layoutId: number; sizeId: number; setIds: string };
  /** The ordinary wall display. */
  children: ReactNode;
};

/**
 * Swaps the iPad wall display for the full-screen comp view while its board
 * runs a comp: from the first category's start until the board stops showing
 * the comp (12 hours after it ends). Off with the `gym-comps` flag, and the
 * ordinary display whenever there is no comp or it has not started.
 */
export const WallDisplayCompGate = memo(function WallDisplayCompGate({
  boardUuid,
  boardConfig,
  children,
}: WallDisplayCompGateProps) {
  const enabled = useGymCompsEnabled();
  const { snapshot, serverNow } = useBoardCompWatch(enabled ? (boardUuid ?? null) : null, { enabled });
  const model = wallDisplayCompModel(useCompScreenModel(snapshot, serverNow));
  const board = useMemo<CompBoard>(
    () => ({
      boardName: boardConfig.boardName as BoardName,
      layoutId: boardConfig.layoutId,
      sizeId: boardConfig.sizeId,
      setIds: boardConfig.setIds,
    }),
    [boardConfig.boardName, boardConfig.layoutId, boardConfig.sizeId, boardConfig.setIds],
  );
  if (!model) {
    return children;
  }
  return <WallDisplayCompView model={model} board={board} />;
});
