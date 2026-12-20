import {
  CREATE_PROFILE_RECAP_SHARE_LINK,
  type CreateProfileRecapShareLinkMutationResponse,
  type CreateProfileRecapShareLinkVariables,
} from '@boardsesh/graphql/operations';
import { hasGraphqlErrorCode, isNetworkError } from '@boardsesh/offline-sync/error-classification';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useHighlightShare } from '../../hooks/use-highlight-share';
import { captureAuthCredentialGeneration } from '../auth-store';
import { getConnectivitySnapshot } from '../connectivity/connectivity-store';
import { reportHandledError } from '../error-reporting';
import { getHttpClient } from '../graphql/client';
import { isGraphqlRateLimitedError } from '../graphql/extract-error-message';
import { hapticError } from '../haptics';
import { trackRecapShared, type RecapStoryIdentity } from './profile-summary-analytics';
import { shareRecapImage } from './recap-share-image';

/** Why a share did not open. `unavailable`: the server cannot sign links; Share hides until relaunch. */
export type RecapShareError = 'offline' | 'rateLimited' | 'unavailable' | 'failed';

/** What the card covers: a month (`YYYY-MM`) or a calendar year. */
export type RecapShareSpan = { month: string } | { year: number };

export type RecapShareInput = {
  span: RecapShareSpan;
  /**
   * The zone the recap was built in (`summary.scope.timeZone`), never the device's zone at
   * share time: a climber who has flown since would get a card with other days on it.
   */
  timeZone: string;
  /** The board filter on screen; null for every board. */
  boardType: string | null;
  /** The story the share comes from, for `Recap Shared`. */
  story: RecapStoryIdentity;
  /** The share sheet's title on Android. */
  title: string;
};

export type RecapShare = {
  /** False once the server said it cannot sign share links. */
  available: boolean;
  sharing: boolean;
  error: RecapShareError | null;
  share: () => void;
};

// A server without a signing secret says so on every try, so Share stays hidden for the launch.
let unavailableThisLaunch = false;

/** For tests: forget a SERVICE_UNAVAILABLE answer. */
export function resetRecapShareAvailability(): void {
  unavailableThisLaunch = false;
}

function errorOf(error: unknown): RecapShareError {
  if (hasGraphqlErrorCode(error, 'SERVICE_UNAVAILABLE')) {
    return 'unavailable';
  }
  if (isGraphqlRateLimitedError(error)) {
    return 'rateLimited';
  }
  if (isNetworkError(error) || getConnectivitySnapshot().effectiveOffline) {
    return 'offline';
  }
  return 'failed';
}

/**
 * Share the recap as an image: ask the server for a signed card link for this month or year, zone
 * and board, download the card and open the share sheet with it. One share at a time. Every
 * attempt sends one `Recap Shared`.
 */
export function useRecapShare({ span, timeZone, boardType, story, title }: RecapShareInput): RecapShare {
  // Primitives for the callback's deps: the caller's objects are rebuilt every render.
  const month = 'month' in span ? span.month : null;
  const year = 'year' in span ? span.year : null;
  const openHighlight = useHighlightShare();
  const { period, kind } = story;
  const [available, setAvailable] = useState(!unavailableThisLaunch);
  const [sharing, setSharing] = useState(false);
  const [error, setError] = useState<RecapShareError | null>(null);
  const inFlight = useRef(false);
  // The player closed while the card downloaded: no share sheet over the screen underneath.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const share = useCallback(() => {
    if (inFlight.current || (unavailableThisLaunch && !openHighlight)) {
      return;
    }
    inFlight.current = true;
    setSharing(true);
    setError(null);
    const run = async () => {
      if (openHighlight) {
        const outcome = await openHighlight({
          target: {
            kind: period,
            period: month ?? String(year),
            timeZone,
            ...(boardType === null ? {} : { boardType }),
          },
        });
        if (outcome !== 'more') {
          return outcome;
        }
        if (!mounted.current) {
          return 'dismissed' as const;
        }
      }
      // `errorOf` reads the same snapshot, so this lands as `offline`.
      if (getConnectivitySnapshot().effectiveOffline) {
        throw new Error('Offline');
      }
      const generation = captureAuthCredentialGeneration();
      const response = await getHttpClient().request<
        CreateProfileRecapShareLinkMutationResponse,
        CreateProfileRecapShareLinkVariables
      >(CREATE_PROFILE_RECAP_SHARE_LINK, {
        input: {
          ...(month === null ? { year } : { month }),
          timeZone,
          ...(boardType === null ? {} : { boardType }),
        },
      });
      return shareRecapImage({
        url: response.createProfileRecapShareLink.url,
        title,
        generation,
        shouldOpen: () => mounted.current,
      });
    };
    run()
      .then((outcome) => trackRecapShared({ period, kind }, outcome))
      .catch((caught: unknown) => {
        const reason = errorOf(caught);
        if (reason === 'unavailable') {
          unavailableThisLaunch = true;
          setAvailable(false);
        }
        if (reason === 'failed') {
          reportHandledError(caught, { tags: { source: 'profile-recap', op: 'share' } });
        }
        trackRecapShared({ period, kind }, 'failed');
        if (mounted.current) {
          // An inline error, not a toast: a toast draws behind this full-screen route.
          hapticError();
          setError(reason);
        }
      })
      .finally(() => {
        inFlight.current = false;
        if (mounted.current) {
          setSharing(false);
        }
      });
  }, [month, year, timeZone, boardType, period, kind, title, openHighlight]);

  return { available: !!openHighlight || available, sharing, error, share };
}
