import { memo } from 'react';
import Animated, { useAnimatedProps, type SharedValue } from 'react-native-reanimated';
import { Path } from 'react-native-svg';
import { ringsPath, zoomedFit, type Fit, type LineUp, type Spots } from '../../../lib/which-climb/board-line-up';

const AnimatedPath = Animated.createAnimatedComponent(Path);

/** How the video is zoomed in and moved. */
export type Zoomed = { zoom: SharedValue<number>; panX: SharedValue<number>; panY: SharedValue<number> };

type RingsProps = Zoomed & {
  spots: Spots;
  lineUp: SharedValue<LineUp>;
  fit: Fit;
  color: string;
  lineWidth: number;
  fill?: string;
  opacity?: number;
};

/** A ring around each of these holds, which stays on it while the board or the video moves. */
export const Rings = memo(function Rings({
  spots,
  lineUp,
  fit,
  zoom,
  panX,
  panY,
  color,
  lineWidth,
  fill = 'none',
  opacity = 1,
}: RingsProps) {
  const drawn = useAnimatedProps(
    () => ({ d: ringsPath(lineUp.value, spots, zoomedFit(fit, zoom.value, panX.value, panY.value), fit) }),
    [spots, lineUp, fit, zoom, panX, panY],
  );
  return (
    <AnimatedPath
      animatedProps={drawn}
      stroke={color}
      strokeWidth={lineWidth}
      strokeLinejoin="round"
      fill={fill}
      opacity={opacity}
    />
  );
});
