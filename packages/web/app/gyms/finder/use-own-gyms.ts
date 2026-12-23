'use client';

import { useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { OwnGym } from '@boardsesh/gym-finder';
import {
  GET_MY_GYMS,
  type GetMyGymsQueryResponse,
  type GetMyGymsQueryVariables,
} from '@boardsesh/graphql/operations/gyms';
import { useBrowserSession } from '@/app/components/providers/session-provider';
import { useWsAuthToken } from '@/app/hooks/use-ws-auth-token';
import { createGraphQLHttpClient } from '@/app/lib/graphql/client';

/** As many as `myGyms` returns in one page: the app asks for the same. */
const OWN_GYMS_LIMIT = 50;
const NO_GYMS: readonly OwnGym[] = [];

/**
 * The signed-in climber's own gyms (owned, or with a staff or member role), to
 * lay over the snapshot with `mergeOwnGyms`: a gym you just listed or edited,
 * and your own home wall, show before the next snapshot build picks them up.
 *
 * Read in the browser only, after the session read names you: the `/gyms` HTML
 * is shared at the edge and must never carry one viewer's gyms. The query key
 * sits under `myGyms`, so the claim and gym-setup flows that invalidate that
 * key refresh it too. It is never persisted.
 */
export function useOwnGyms(): readonly OwnGym[] {
  const { data: session, status } = useBrowserSession();
  const userId = status === 'authenticated' ? (session?.user?.id ?? null) : null;
  const { token } = useWsAuthToken(userId !== null);

  // Read through a ref: the browser token rotates every few minutes, and a key
  // that changed with it would refetch and briefly drop the gyms.
  const tokenRef = useRef(token);
  useEffect(() => {
    tokenRef.current = token;
  }, [token]);
  const hasToken = Boolean(token);

  const query = useQuery({
    queryKey: ['myGyms', 'gymFinder', userId],
    queryFn: async ({ signal }) => {
      const client = createGraphQLHttpClient(tokenRef.current);
      const response = await client.request<GetMyGymsQueryResponse, GetMyGymsQueryVariables>({
        document: GET_MY_GYMS,
        variables: { input: { limit: OWN_GYMS_LIMIT } },
        signal,
      });
      return response.myGyms.gyms;
    },
    enabled: userId !== null && hasToken,
    staleTime: 5 * 60 * 1000,
    // The map works without them; a failure leaves the snapshot as it is.
    retry: false,
  });

  return userId !== null ? (query.data ?? NO_GYMS) : NO_GYMS;
}
