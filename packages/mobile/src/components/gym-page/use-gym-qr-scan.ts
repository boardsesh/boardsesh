import { useEffect } from 'react';
import type { Gym } from '@boardsesh/shared-schema';
import { gymQrScanMedium, trackGymQrScan, type GymQrRouteParams } from '../../lib/gym-qr-scan';

/**
 * Count a printed gym code that opened this page (`?src=qr&medium=…`, carried
 * by `app/gym/[gym]/index.tsx`), once the gym has loaded. A slug or merged
 * listing that loads nothing counts nothing, as on www, where only a rendered
 * gym page mounts the tracker. The slug sent is the gym's own.
 *
 * The page re-reads the gym under its uuid after a slug link resolves, so the
 * gym can blink to null and back; `trackGymQrScan`'s window keeps that, and a
 * second mount of the same landing, to one event.
 */
export function useGymQrScanCount(gym: Pick<Gym, 'uuid' | 'slug'> | null, params: GymQrRouteParams): void {
  const medium = gymQrScanMedium(params);
  const gymUuid = gym?.uuid ?? null;
  const gymSlug = gym?.slug ?? null;

  useEffect(() => {
    if (gymUuid === null || medium === null) {
      return;
    }
    trackGymQrScan(medium, gymSlug ?? gymUuid, gymUuid);
  }, [gymUuid, gymSlug, medium]);
}
