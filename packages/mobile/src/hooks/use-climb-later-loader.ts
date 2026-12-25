import { useEffect, useRef } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { climbLaterStore, nameSavesAsTapped, type ClimbLaterRef, type ClimbLaterSave } from '@boardsesh/climb-actions';
import { GET_MY_CLIMB_LATER, type GetMyClimbLaterQueryResponse } from '@boardsesh/graphql/operations';
import { getDatabaseHandle, isSchemaReady, subscribeSchemaReady } from '../db';
import { readClimbLaterLocal, withPhoneClimbLaterWrites } from '../db/queries/get-climb-later-local';
import { startClimbLaterSession } from '../lib/climb-later/climb-later-session';
import { getHttpClient } from '../lib/graphql/client';
import { useAuth } from '../providers/auth-provider';
import { useOfflineDownloadsEnabled } from '../providers/feature-flags-provider';
import { useStoredUserId } from './use-current-user-id';

/** A read of the whole list. `saves` is null when this source cannot answer. */
type ClimbLaterRead = {
  saves: ClimbLaterSave[] | null;
  /** Saves of climbs sent since. `myClimbLater` leaves them out and does not say how many. */
  sent?: ClimbLaterRef[];
  /** The store's write clock when the read began, so it cannot undo a later tap. */
  startedAt: number;
};

/**
 * Under `['localTicks']` because a send takes a climb off: every tick that is
 * logged, edited, deleted or pulled already refreshes that prefix, so the list
 * is worked out again from SQLite with no request.
 */
export function localClimbLaterQueryKey(userId: string) {
  return ['localTicks', 'climbLater', userId] as const;
}

/** Never invalidated by a tick: a send must not cost a request for the whole list. */
export function myClimbLaterQueryKey(userId: string) {
  return ['myClimbLater', userId] as const;
}

const NETWORK_STALE_MS = 5 * 60 * 1000;

/** An older server, or one rolled back, refuses the document over the field it does not know. */
function isUnknownToServer(error: unknown): boolean {
  const errors = (error as { response?: { errors?: { message?: string }[] } } | null)?.response?.errors;
  return errors?.some(({ message }) => message?.includes('Cannot query field "myClimbLater"')) ?? false;
}

/**
 * Keeps `climbLaterStore` filled for the signed-in climber. Mounted once, by
 * `ClimbActionsDataWrapper`, in a component of its own that renders nothing.
 *
 * SQLite answers whenever it holds the whole table, online too: it has the taps
 * still in the outbox and every send on this phone. The network is asked only
 * when it does not: before the first pull has finished, and where there is no
 * local database.
 */
export function useClimbLaterLoader(): void {
  const { isAuthenticated, isLoading: isAuthLoading } = useAuth();
  const { userId: storedUserId } = useStoredUserId(isAuthenticated);
  const userId = isAuthenticated && !isAuthLoading ? storedUserId : undefined;
  const offlineEnabled = useOfflineDownloadsEnabled();
  const offlineEnabledRef = useRef(offlineEnabled);
  offlineEnabledRef.current = offlineEnabled;
  const queryClient = useQueryClient();

  // First, so the reads below land in this account's store and not the last one's.
  useEffect(() => {
    if (!userId) {
      return undefined;
    }
    const endSession = startClimbLaterSession({
      userId,
      queryClient,
      offlineEnabled: () => offlineEnabledRef.current,
    });
    // The same account can come back, after the keychain failed to answer for a
    // moment. What was read before then is stale, and the store ignores it.
    void queryClient.resetQueries({ queryKey: localClimbLaterQueryKey(userId) });
    void queryClient.resetQueries({ queryKey: myClimbLaterQueryKey(userId) });
    // The database can open after the first read has given up on it. With no
    // signal nothing else would ask again.
    const stopWaiting = subscribeSchemaReady(() => {
      if (isSchemaReady()) {
        void queryClient.invalidateQueries({ queryKey: localClimbLaterQueryKey(userId) });
      }
    });
    return () => {
      stopWaiting();
      endSession();
    };
  }, [userId, queryClient]);

  const local = useQuery({
    queryKey: localClimbLaterQueryKey(userId ?? ''),
    enabled: offlineEnabled && !!userId,
    // A local read must not wait on the network. A refusal is stale at once, but
    // the pull that opens the table also invalidates the key.
    networkMode: 'always',
    staleTime: (query) => (query.state.data?.saves ? Infinity : 0),
    // Comparing two long lists costs more than handing the new one to the store.
    structuralSharing: false,
    queryFn: async (): Promise<ClimbLaterRead> => {
      const startedAt = climbLaterStore.getWriteStamp();
      const db = getDatabaseHandle();
      const read = db && userId ? await readClimbLaterLocal(db, userId) : null;
      return { saves: read?.saves ?? null, sent: read?.sent, startedAt };
    },
  });

  const localDeclined = !offlineEnabled || local.isError || (local.data !== undefined && local.data.saves === null);
  const asksNetwork = !!userId && localDeclined;
  const network = useQuery({
    queryKey: myClimbLaterQueryKey(userId ?? ''),
    enabled: asksNetwork,
    staleTime: NETWORK_STALE_MS,
    structuralSharing: false,
    queryFn: async (): Promise<ClimbLaterRead> => {
      const startedAt = climbLaterStore.getWriteStamp();
      try {
        const tapped = climbLaterStore.getSaves();
        const { myClimbLater } = await getHttpClient().request<GetMyClimbLaterQueryResponse>(GET_MY_CLIMB_LATER);
        const db = offlineEnabled ? getDatabaseHandle() : null;
        const entries = nameSavesAsTapped(myClimbLater, tapped);
        return { saves: db && userId ? await withPhoneClimbLaterWrites(db, userId, entries) : entries, startedAt };
      } catch (error) {
        if (isUnknownToServer(error)) {
          return { saves: null, startedAt };
        }
        throw error;
      }
    },
  });

  const localRead = userId ? local.data : undefined;
  useEffect(() => {
    if (localRead?.saves) {
      climbLaterStore.replaceAll(localRead.saves, localRead.startedAt, localRead.sent);
    }
  }, [localRead, userId]);

  const networkRead = asksNetwork ? network.data : undefined;
  useEffect(() => {
    if (networkRead?.saves) {
      climbLaterStore.replaceAll(networkRead.saves, networkRead.startedAt);
    } else if (networkRead) {
      climbLaterStore.markUnsupported();
    }
  }, [networkRead, userId]);
}
