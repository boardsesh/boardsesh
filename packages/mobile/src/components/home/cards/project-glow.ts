import { blobGradient, buildBokehBlobs } from '@boardsesh/frosted-bokeh';
import { projectLightColors } from '../../../theme/colors';
import type { BoardHold } from '../../board-renderer/types';
import type { FrostedBokehLayer } from '../../FrostedBokeh';

/** Plenty to read as this climb's shape, and cheap enough for a shelf of them. */
const MAX_LIGHTS = 7;
/** Wider than the wall button's lights: the card is four times as tall. */
const SPREAD = 2.6;
const STRENGTH = 0.9;
const SURFACE = { base: projectLightColors.ground, frost: false };

function lightOf(role: string): string | null {
  switch (role) {
    case 'FOOT':
      return null;
    case 'FINISH':
      return projectLightColors.finish;
    case 'STARTING':
      return projectLightColors.start;
    default:
      return projectLightColors.hand;
  }
}

/** Evenly spaced picks, so a long climb keeps its shape. */
function thin<Item>(items: readonly Item[], max: number): readonly Item[] {
  return items.length <= max
    ? items
    : Array.from({ length: max }, (_, index) => items[Math.round((index * (items.length - 1)) / (max - 1))]);
}

/**
 * The light behind a project: its hand holds and its finish, blurred, the bottom of the board at the
 * leading edge. In our own teal and violet, not the four LED colours, which would blur to one mud.
 * Each colour carries white text at 4.5:1 at full strength, so the text over them is always readable.
 * Null without a hand hold to light.
 */
export function projectGlowLayer({
  key,
  holds,
  board,
  card,
}: {
  key: string;
  holds: readonly Pick<BoardHold, 'cx' | 'cy' | 'role'>[];
  board: { width: number; height: number };
  card: { width: number; height: number };
}): FrostedBokehLayer | null {
  const points = holds.flatMap(({ cx, cy, role }) => {
    const color = lightOf(role);
    return color ? [{ x: cx, y: cy, color }] : [];
  });
  const blobs = buildBokehBlobs({
    points: thin(
      points.sort((first, second) => first.y - second.y),
      MAX_LIGHTS,
    ),
    source: { w: board.width, h: board.height },
    target: { w: card.width, h: card.height },
    rotation: 'clockwise',
    effectScale: SPREAD,
  });
  return blobs.length > 0
    ? {
        key,
        blobs: blobs.map((blob) => ({ ...blob, gradient: blobGradient(blob, STRENGTH) })),
        surface: SURFACE,
        blend: 'normal',
        opacityScale: STRENGTH,
      }
    : null;
}
