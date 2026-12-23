import { memo, useMemo } from 'react';
import { GYM_FINDER_COPY, copy as copyRef } from '@boardsesh/gym-finder';
import { allListingsMessage } from '../../lib/gym-map/all-listings';
import type { GymFinderCopy } from '../../lib/gym-map/use-gym-finder-copy';
import { GymMapListHeader } from './GymMapSameSpotHeader';
import { GymMapStatus, type GymMapActions } from './GymMapStatus';
import type { AllListingsModel } from './use-all-listings';

/** Above the rows while they are every listing for a search: the title, ✕, and loading, failure or none. */
export const GymMapAllListingsStatus = memo(function GymMapAllListingsStatus({
  listings,
  handlers,
  copy,
}: {
  listings: AllListingsModel;
  handlers: GymMapActions;
  copy: GymFinderCopy;
}) {
  const { status, query, rows, total, retry, close } = listings;
  const message = status === 'off' ? null : allListingsMessage(status, rows.length, query ?? '', total);
  const withRetry = useMemo(() => ({ ...handlers, retry }), [handlers, retry]);
  return (
    <>
      <GymMapListHeader
        title={copy.render(copyRef(GYM_FINDER_COPY.state.allListings, { query: query ?? '' }))}
        copy={copy}
        onClose={close}
        testID="gym-map-all-listings"
      />
      {message ? <GymMapStatus state={message} handlers={withRetry} copy={copy} /> : null}
    </>
  );
});
