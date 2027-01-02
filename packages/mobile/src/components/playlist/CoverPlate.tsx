import { memo, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import type { PlaylistCoverRender } from '../../lib/playlists/playlist-cover-board';
import type { ClimbArtThumbnail } from '../ClimbArtCard';
import { LIST_RENDER_WIDTH_FLOOR } from '../climb-list-thumbnail-metrics';
import { ClimbListThumbnail } from '../ClimbListThumbnail';
import { coverRenderBox } from './playlist-cover-layout';
import type { GradeCoverPlate } from './playlist-grade-cover-layout';

type CoverPlateProps = {
  render: PlaylistCoverRender;
  plate: GradeCoverPlate;
  /** The climb was done mirrored. */
  mirrored?: boolean;
  onArtError?: (error: unknown) => void;
  /** Ask for a spray wall the phone does not have. Only for the climber's own climbs: a playlist is not a reason to. */
  loadSprayWall?: boolean;
  /** The stories' own, which reports when its art has painted. */
  Thumbnail?: ClimbArtThumbnail;
};

/** A cover's veil: none, so the gradient shows between the holds. */
export const COVER_VEIL_OPACITY = 0;
/** The unlit holds on a cover: dimmed, so the lit climb stands out. The lit holds draw at full strength. */
export const COVER_UNLIT_HOLD_OPACITY = 0.4;

/**
 * One climb on its board, standing straight on the plate's bottom edge. See-through:
 * no panel, wash or shadow behind it, so only the holds draw on the gradient,
 * the unlit ones at {@link COVER_UNLIT_HOLD_OPACITY}. Covers and Home's cards only: the climb list and
 * the player draw their boards as before.
 */
export const CoverPlate = memo(function CoverPlate({
  render,
  plate,
  mirrored,
  onArtError,
  loadSprayWall = false,
  Thumbnail = ClimbListThumbnail,
}: CoverPlateProps) {
  const box = useMemo(() => coverRenderBox(render, plate.width, plate.height), [render, plate.width, plate.height]);
  const frame = useMemo(
    () => ({ left: plate.left, top: plate.top, width: plate.width, height: plate.height }),
    [plate.left, plate.top, plate.width, plate.height],
  );
  if (!box) {
    return null;
  }
  return (
    <View style={[styles.plate, frame]}>
      <Thumbnail
        climbUuid={render.climbUuid}
        frames={render.frames}
        boardName={render.boardName}
        layoutId={render.layoutId}
        sizeId={render.sizeId}
        setIds={render.setIds}
        mirrored={mirrored}
        size={box}
        cornerRadius={0}
        placeholderColor="transparent"
        maxVeilOpacity={COVER_VEIL_OPACITY}
        backgroundOpacity={COVER_UNLIT_HOLD_OPACITY}
        renderWidth={LIST_RENDER_WIDTH_FLOOR}
        loadSprayWall={loadSprayWall}
        onArtError={onArtError}
      />
    </View>
  );
});

const styles = StyleSheet.create({
  // The art is floored to whole points: sit it on the plate's bottom edge, not a hair above.
  plate: { position: 'absolute', alignItems: 'center', justifyContent: 'flex-end' },
});
