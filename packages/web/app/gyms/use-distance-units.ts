'use client';

import { useSyncExternalStore } from 'react';
import { unitsFor, type DistanceUnits } from '@boardsesh/gym-finder';

/** A BCP 47 tag that names a region: `en-GB`, `zh-Hans-CN`, `en_US`. A bare `en` does not. */
const REGION_TAG = /[-_][a-z]{2}(?:$|[-_])/i;
const noSubscription = () => () => {};

/**
 * Miles or kilometres for this visitor.
 *
 * A client mount reads the browser's language on its first render, so a remount
 * never paints the wrong unit first. The server render, and hydration of a cold
 * load, use the page locale; React then corrects it without a mismatch warning.
 */
export function useDistanceUnits(locale: string): DistanceUnits {
  return useSyncExternalStore(
    noSubscription,
    () => {
      const browserTag = navigator.languages?.[0] ?? navigator.language;
      return unitsFor({ localeTag: browserTag && REGION_TAG.test(browserTag) ? browserTag : locale });
    },
    () => unitsFor({ localeTag: locale }),
  );
}
