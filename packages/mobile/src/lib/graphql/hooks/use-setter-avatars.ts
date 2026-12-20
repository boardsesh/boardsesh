import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useIsOffline } from '../../../hooks/use-is-offline';
import { setterAvatarRequestNames } from '../../discover/setter-avatars';
import { getHttpClient } from '../client';
import {
  GET_SETTER_AVATARS,
  type GetSetterAvatarsQueryResponse,
  type GetSetterAvatarsQueryVariables,
} from '../operations';

/** A photo changes rarely, and a stale one is harmless: ask again at most hourly. */
const SETTER_AVATARS_STALE_TIME_MS = 60 * 60 * 1000;

export function setterAvatarsQueryKey(boardType: string, usernames: readonly string[]) {
  return ['setterAvatars', boardType, usernames] as const;
}

/**
 * Photos for the Discover setter row, straight from the network.
 *
 * Never through `offlineAwareRequest`: `setterStats` answers from the device
 * once a board is downloaded, and the device has no photos. So this asks only
 * while online, for the names the row shows (`usernames`, deduped and capped at
 * the server's 24). Offline, before the answer, or after an error, `data` is
 * empty and every circle keeps its monogram; the row shows no error.
 */
export function useSetterAvatars(boardType: string | null | undefined, usernames: readonly string[], enabled = true) {
  const isOffline = useIsOffline();
  const requested = useMemo(() => setterAvatarRequestNames(usernames), [usernames]);
  return useQuery({
    queryKey: setterAvatarsQueryKey(boardType ?? '', requested),
    queryFn: async () => {
      const response = await getHttpClient().request<GetSetterAvatarsQueryResponse, GetSetterAvatarsQueryVariables>(
        GET_SETTER_AVATARS,
        { boardType: boardType ?? '', usernames: requested },
      );
      return response.setterAvatars;
    },
    enabled: enabled && !isOffline && !!boardType && requested.length > 0,
    // The provider's `offlineFirst` would send the request once even offline.
    networkMode: 'online',
    staleTime: SETTER_AVATARS_STALE_TIME_MS,
    gcTime: SETTER_AVATARS_STALE_TIME_MS,
  });
}
