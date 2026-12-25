import { compareOpened, type CompareSource, type CompareSurface } from '@boardsesh/analytics';
import { track } from '../../lib/analytics';
import type { Comparison } from '../../lib/video-compare/comparison';

/** One of our buttons opened this comparison. */
export function trackOpened(surface: CompareSurface, source: CompareSource, { other, mode, moves }: Comparison): void {
  const { name, properties } = compareOpened({ surface, source, against: other.kind, mode, moves: moves.length });
  track(name, properties);
}
