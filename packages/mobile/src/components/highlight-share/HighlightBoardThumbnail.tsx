import { toBoardName } from '@boardsesh/board-config';
import type { ClimbHighlight } from '../../lib/climb-share-target';
import { ClimbListThumbnail } from '../ClimbListThumbnail';

type ThumbnailProps = {
  target: ClimbHighlight;
  frames: string;
  size: { width: number; height: number };
  /** Drawn as large and as sharp as in the player. */
  isFullSize?: boolean;
  /** A sixth of the width without one, which is a lot on a large board. */
  cornerRadius?: number;
  /** Every layer of it is on the screen, or one of them is not coming. */
  onArtDisplayed?: () => void;
  onArtError?: () => void;
};

export function HighlightBoardThumbnail({
  target,
  frames,
  size,
  isFullSize,
  cornerRadius = Math.round(size.width / 6),
  onArtDisplayed,
  onArtError,
}: ThumbnailProps) {
  const boardName = toBoardName(target.boardType);
  if (!boardName || !frames) {
    return null;
  }
  return (
    <ClimbListThumbnail
      climbUuid={target.id}
      frames={frames}
      boardName={boardName}
      layoutId={target.layoutId}
      sizeId={target.sizeId}
      setIds={target.setIds}
      mirrored={target.mirrored}
      size={size}
      isFullSize={isFullSize}
      cornerRadius={cornerRadius}
      onArtDisplayed={onArtDisplayed}
      onArtError={onArtError}
    />
  );
}
