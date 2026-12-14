import { memo, useCallback } from 'react';
import type { BoardArtReadiness } from '../../lib/board-render/ready-board-art';
import type { ListRowKey } from '../../lib/logbook-import/logbook-import-model';
import { BoardThumbnail, type BoardThumbnailBoard, type BoardThumbnailSize } from '../boards/BoardThumbnail';

// One familiar board per row, bare (no climb lit, no maker logo): the Kilter
// Original 12x12, the MoonBoard 2024, the Tension Board 2 and a Decoy board for
// the other Aurora brands.
const ART: Record<ListRowKey, BoardThumbnailBoard> = {
  kilter: { boardType: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,20' },
  moonboard: { boardType: 'moonboard', layoutId: 3, sizeId: 1, setIds: '5,6,7,8,9,10' },
  tension: { boardType: 'tension', layoutId: 10, sizeId: 6, setIds: '12,13' },
  other: { boardType: 'decoy', layoutId: 2, sizeId: 1, setIds: '2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20' },
};

export const LogbookImportBrandArt = memo(function LogbookImportBrandArt({
  row,
  size,
  onArtReady,
  onArtError,
}: {
  row: ListRowKey;
  size: BoardThumbnailSize;
  /** Stories wait on these before the capture. */
  onArtReady?: (row: ListRowKey) => void;
  onArtError?: (error: unknown) => void;
}) {
  const onArtReadinessChange = useCallback(
    (readiness: BoardArtReadiness) => {
      if (readiness === 'ready') {
        onArtReady?.(row);
      }
      if (readiness === 'failed') {
        onArtError?.(new Error(`Board art failed for ${row}`));
      }
    },
    [onArtError, onArtReady, row],
  );
  return (
    <BoardThumbnail
      board={ART[row]}
      size={size}
      onArtReadinessChange={onArtReady || onArtError ? onArtReadinessChange : undefined}
    />
  );
});
