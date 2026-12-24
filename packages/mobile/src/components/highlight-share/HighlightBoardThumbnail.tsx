import { toBoardName } from '@boardsesh/board-config';
import type { ClimbHighlight } from '../../lib/climb-share-target';
import { ClimbListThumbnail } from '../ClimbListThumbnail';

type ThumbnailProps = {
  target: ClimbHighlight;
  frames: string;
  size: { width: number; height: number };
  /** Every layer of it is on the screen, or one of them is not coming. */
  onArtDisplayed?: () => void;
  onArtError?: () => void;
};

export function HighlightBoardThumbnail({ target, frames, size, onArtDisplayed, onArtError }: ThumbnailProps) {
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
      cornerRadius={Math.round(size.width / 6)}
      onArtDisplayed={onArtDisplayed}
      onArtError={onArtError}
    />
  );
}
