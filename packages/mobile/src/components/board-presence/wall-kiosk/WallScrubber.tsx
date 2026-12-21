import { memo, useCallback } from 'react';
import { useOptionalBluetoothContext } from '../../../providers/bluetooth-provider';
import { trackBoardConnectTapped } from '../../../lib/analytics-board-connect';
import { holdBoardForComp } from '../../../lib/comps/comp-board-hold';
import { WallScrubberView } from './WallScrubberView';
import type { WallPreviewState } from './useWallPreview';
export const WallScrubber = memo(function WallScrubber({ preview }: { preview: WallPreviewState }) {
  const bluetooth = useOptionalBluetoothContext();
  const handleConnect = useCallback(() => {
    // A comp holds the board (slice 7 of #8916): the Comp sheet, and no connect.
    if (!bluetooth || holdBoardForComp()) {
      return;
    }
    trackBoardConnectTapped({ surface: 'wall_kiosk', boardName: bluetooth.boardName, reconnect: false });
    void bluetooth.connect();
  }, [bluetooth]);
  const takeVirtualWall = bluetooth?.takeVirtualWall;
  const handleTakeWall = useCallback(() => {
    if (!holdBoardForComp()) {
      takeVirtualWall?.();
    }
  }, [takeVirtualWall]);
  return (
    <WallScrubberView
      preview={preview}
      ledless={bluetooth?.ledless ?? false}
      onConnect={bluetooth ? handleConnect : undefined}
      takeVirtualWall={takeVirtualWall ? handleTakeWall : undefined}
    />
  );
});
