import { queryOptions, useQuery, type QueryClient } from '@tanstack/react-query';
import { GYM_GUEST_WIFI_QUERY_KEY, gymGuestWifiQueryKey, gymPageGuestWifiQueryKey } from '../graphql/query-keys';
import { gymGuestWifi, gymPageGuestWifi, type GymGuestWifi } from './guest-wifi-requests';

const GUEST_WIFI_STALE_MS = 5 * 60 * 1000;

/**
 * The network of the gym the climber is at, for Home. Null as well while it loads, and after an error, which is what
 * a server without guest Wi-Fi answers. A null gym or nobody signed in asks nothing.
 */
export function useGymGuestWifi(gymUuid: string | null, viewerId: string | null): GymGuestWifi | null {
  const { data } = useQuery({
    queryKey: gymGuestWifiQueryKey(gymUuid ?? '', viewerId),
    queryFn: async () => ({ network: await gymGuestWifi(gymUuid ?? '') }),
    enabled: gymUuid !== null && viewerId !== null,
    staleTime: GUEST_WIFI_STALE_MS,
  });
  return gymUuid === null || viewerId === null ? null : (data?.network ?? null);
}

const gymPageGuestWifiOptions = (gymUuid: string, viewerId: string | null) =>
  queryOptions({
    queryKey: gymPageGuestWifiQueryKey(gymUuid, viewerId),
    queryFn: () => gymPageGuestWifi(gymUuid),
    enabled: gymUuid !== '' && viewerId !== null,
    staleTime: GUEST_WIFI_STALE_MS,
    retry: 1,
  });

/** The network for the gym page, with whether they can share one. Nobody signed in asks nothing. */
export const useGymPageGuestWifi = (gymUuid: string, viewerId: string | null) =>
  useQuery(gymPageGuestWifiOptions(gymUuid, viewerId));

/** The same for the staff form, read again however new it is: what is saved there goes over what is saved now. */
export const useGuestWifiToEdit = (gymUuid: string, viewerId: string | null) =>
  useQuery({
    ...gymPageGuestWifiOptions(gymUuid, viewerId),
    refetchOnMount: 'always',
    refetchOnReconnect: 'always',
  });

/** Everything that shows a gym's network asks again. */
export const refreshGuestWifi = (client: Pick<QueryClient, 'invalidateQueries'>): Promise<void> =>
  client.invalidateQueries({ queryKey: GYM_GUEST_WIFI_QUERY_KEY });
