import { memo, useMemo } from 'react';
import { PixelRatio, View } from 'react-native';
import { useTheme } from '../../../providers/theme-provider';
import type { ClimbArtThumbnail } from '../../ClimbArtCard';
import { artCardRenderWidth } from '../../climb-list-thumbnail-metrics';
import { ClimbListThumbnail } from '../../ClimbListThumbnail';
import { useCardAspect, useCardRender, type HomeCardClimb } from './home-card-climb';

/** The narrowest and widest a board is drawn for its height: a spray wall can be any shape. */
const ASPECT_RANGE = { min: 0.5, max: 1.5 };

/** The size a climb's board draws at for this height: its own shape, so it has no empty bars. */
export function useBoardSize(climb: HomeCardClimb, height: number) {
  const aspect = useCardAspect(useCardRender(climb));
  return useMemo(
    () => ({ width: Math.round(height * Math.min(ASPECT_RANGE.max, Math.max(ASPECT_RANGE.min, aspect))), height }),
    [aspect, height],
  );
}

/** A climb as the lists draw it, or a plain fill when there is nothing to draw. */
export const ClimbBoard = memo(function ClimbBoard({
  climb,
  size,
  cornerRadius,
  Thumbnail = ClimbListThumbnail,
}: {
  climb: HomeCardClimb;
  size: { width: number; height: number };
  cornerRadius: number;
  Thumbnail?: ClimbArtThumbnail;
}) {
  const { systemColors } = useTheme();
  const render = useCardRender(climb);
  return render ? (
    <Thumbnail
      {...render}
      size={size}
      cornerRadius={cornerRadius}
      renderWidth={artCardRenderWidth(size.width, PixelRatio.get())}
    />
  ) : (
    <View style={[size, { borderRadius: cornerRadius, backgroundColor: systemColors.tertiaryFill }]} />
  );
});
