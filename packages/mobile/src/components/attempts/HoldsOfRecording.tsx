import { useCallback } from 'react';
import type { ReviewClip } from '../../lib/attempts/review';
import type { Archive } from '../../lib/attempts/use-archive';
import { FindByHolds } from '../which-climb/holds/FindByHolds';
import type { HoldSteps } from '../which-climb/use-hold-search';
import { useSortingSource } from '../your-videos/use-sorting-source';

const ALL_OF_IT = { isWanted: true, kept: null };

/** The holds in one of the climber's own videos. It is open for as long as this is on the screen. */
export default function HoldsOfRecording({
  archive,
  clip,
  ...steps
}: HoldSteps & { archive: Archive; clip: ReviewClip }) {
  const { watchable, notice } = useSortingSource(archive, clip, ALL_OF_IT);
  const source = watchable?.source;
  // It never played, because it only ever stands still here.
  const onBroke = useCallback(() => watchable?.onBroke(false), [watchable]);
  const video = {
    uri: typeof source === 'string' ? source : null,
    width: clip.width,
    height: clip.height,
    seconds: clip.durationMs / 1000,
    notice,
    onBroke,
  };
  return <FindByHolds {...steps} video={video} />;
}
