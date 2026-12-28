import { useEffect, useRef } from 'react';
import { GYM_QR_SRC_VALUE } from '@boardsesh/analytics';
import type { Gym } from '@boardsesh/shared-schema';
import { gymQrScanMedium, trackGymQrScan } from '../../lib/gym-qr-scan';

/** The gym page's route params this hook reads. Only `scannedFrom`; see below. */
export type GymPageScanParams = {
  scannedFrom?: string | string[];
  src?: string | string[];
  medium?: string | string[];
};

/**
 * Count a printed gym code that opened the app on this gym (`/gym/{slug}?src=qr&medium=…`,
 * which `app/gym/[gym]/index.tsx` turns into `scannedFrom`), once the gym has
 * loaded. A slug or merged listing that loads nothing counts nothing, as on
 * www, where only a rendered gym page mounts the tracker. The slug sent is the
 * gym's own; a gym with no slug sends nothing, since the event's `gymSlug` is
 * required and no printed code can name a gym without one.
 *
 * `src` and `medium` on the page's own URL are never read. They arrive from
 * www's "Open in Boardsesh" (`com.boardsesh.app://gyms/{uuid}?src=qr&medium=…`),
 * a scan www already counted when its page loaded; counting it here would count
 * one scan twice across www and the app. That hand-off has its own event on www.
 *
 * The page re-reads the gym under its uuid after a slug link resolves, so the
 * gym is null while that read loads, however long it takes. The ref keeps this
 * mount to one event; `trackGymQrScan`'s 60 s window covers a second mount of
 * the same landing (the consent prompt's deferred destination).
 */
export function useGymQrScanCount(gym: Pick<Gym, 'uuid' | 'slug'> | null, params: GymPageScanParams): void {
  const medium = gymQrScanMedium({ src: GYM_QR_SRC_VALUE, medium: params.scannedFrom });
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
