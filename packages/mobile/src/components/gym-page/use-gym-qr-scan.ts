import { useEffect, useRef } from 'react';
import type { Gym } from '@boardsesh/shared-schema';
import { gymQrScanMedium, trackGymQrScan, type GymQrRouteParams } from '../../lib/gym-qr-scan';

/**
 * Count a printed gym code that opened this page (`?src=qr&medium=…`, carried
 * by `app/gym/[gym]/index.tsx`), once the gym has loaded. A slug or merged
 * listing that loads nothing counts nothing, as on www, where only a rendered
 * gym page mounts the tracker. The slug sent is the gym's own; a gym with no
 * slug sends nothing, since the event's `gymSlug` is required and no printed
 * code can name a gym without one.
 *
 * The page re-reads the gym under its uuid after a slug link resolves, so the
 * gym is null while that read loads, however long it takes. The ref keeps this
 * mount to one event; `trackGymQrScan`'s 60 s window covers a second mount of
 * the same landing (the consent prompt's deferred destination).
 */
export function useGymQrScanCount(gym: Pick<Gym, 'uuid' | 'slug'> | null, params: GymQrRouteParams): void {
  const medium = gymQrScanMedium(params);
  const gymUuid = gym?.uuid ?? null;
  const gymSlug = gym?.slug ?? null;
  const countedRef = useRef<string | null>(null);

  useEffect(() => {
    if (gymUuid === null || !gymSlug || medium === null) {
      return;
    }
    const landing = `${gymUuid}#${medium}`;
    if (countedRef.current === landing) {
      return;
    }
    countedRef.current = landing;
    trackGymQrScan(medium, gymSlug, gymUuid);
  }, [gymUuid, gymSlug, medium]);
}
