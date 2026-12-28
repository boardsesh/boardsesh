import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { LookedAt } from '../../lib/share-video/look-at-video';
import { FindByHolds } from '../which-climb/holds/FindByHolds';
import type { HoldSteps } from '../which-climb/use-hold-search';

/** The holds in a video that another app shared with us. The file is here for as long as that screen is. */
export default function HoldsOfSharedVideo({ looked, ...steps }: HoldSteps & { looked: LookedAt }) {
  const { t } = useTranslation('video');
  const [isBroken, setBroken] = useState(false);
  const { uri, width, height, seconds } = looked.video;
  const video = {
    uri: isBroken ? null : uri,
    notice: isBroken ? { words: t('attempts.unavailable'), tryAgain: () => setBroken(false) } : null,
    width,
    height,
    seconds,
    onBroke: useCallback(() => setBroken(true), []),
  };
  return <FindByHolds {...steps} video={video} />;
}
