import { offlineWriteFetch } from '../../../offline/offline-write-transport';
import { useEffect, useMemo, useRef } from 'react';
import { onlineManager, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import {
  GET_FOLLOWED_AUTHORS,
  FOLLOW_SETTER,
  UNFOLLOW_SETTER,
  FOLLOW_USER,
  UNFOLLOW_USER,
} from '@boardsesh/graphql/operations';
import {
  assertLocalUserDataOwner,
  beginImmediateWrite,
  runLocalWriteWithRetry,
  OFFLINE_DB_FOREGROUND_WRITE_TIMEOUT_MS,
  type GraphQLFetch,
} from '@boardsesh/offline-sync';
import type { FollowedAuthors } from '@boardsesh/shared-schema';
import {
  readAuthorSnapshot,
  saveAuthorSnapshot,
  type AuthorSnapshot,
} from '../../../db/queries/followed-authors-local';
import { useStoredUserId } from '../../../hooks/use-current-user-id';
import { getHttpClient } from '../client';
import { CLIMB_LOGS_QUERY_KEY, FOLLOWING_CLIMB_LOGS_QUERY_KEY, LIVE_SESSIONS_QUERY_KEY } from '../query-keys';
import { CREW_VIDEO_RINGS_KEY } from '../../climb-videos/video-lists';
import { isOfflineEngineEnabled } from '../../offline-engine';
import { isLaunchReloadPossible } from '../../launch-reload-window';
import { updateUserFollowCaches } from './user-follow-cache';
import { FOLLOWING_CATALOGUE_QUERY_KEYS, invalidateFollowingCatalogueQueries } from '../author-query-invalidation';

const AUTHOR_FEED_QUERY_KEYS = [
  'crewFeed',
  // The player's Logbook line counts sends by the people you follow.
  FOLLOWING_CLIMB_LOGS_QUERY_KEY,
  // Its Climbers list is everybody, but a private climber's logs are in it only
  // for the people they let follow them.
  CLIMB_LOGS_QUERY_KEY,
] as const;

export const AUTHOR_QUERY_KEYS = [
  'followedAuthors',
  ...FOLLOWING_CATALOGUE_QUERY_KEYS,
  ...AUTHOR_FEED_QUERY_KEYS,
  // The crew rings on Home are for the climbers you follow. Only after a follow: the server picks who is in them, so
  // the first sync of the authors on this phone has nothing to add.
  LIVE_SESSIONS_QUERY_KEY[0],
  CREW_VIDEO_RINGS_KEY,
] as const;
// One local database has one active owner. A newer load (including an account
// switch) supersedes older loads across hook instances. Real-SQLite race tests
// exercise overlapping requests explicitly; independent test cases run serially.
let latestSnapshotRequest = 0;
export function invalidateAuthorQueries(queryClient: QueryClient) {
  for (const key of AUTHOR_QUERY_KEYS) {
    void queryClient.invalidateQueries({ queryKey: [key] });
  }
}

export async function loadFollowedAuthors(userId: string): Promise<FollowedAuthors> {
  const requestVersion = ++latestSnapshotRequest;
  const { getDatabaseHandle } = await import('../../../db');
  const db = isOfflineEngineEnabled() ? getDatabaseHandle() : null;
  const cached = db ? await readAuthorSnapshot(db, userId) : null;
  // The launch update gate may still reload this runtime, and on Android the
  // snapshot write below would keep SQLite's write lock for the rest of the
  // process if the reload landed inside it (#6689). Serve what is stored and
  // write nothing: the offline sync bridge loads again once the launch settles.
  const launchReloadPossible = isLaunchReloadPossible();
  if (cached && launchReloadPossible) {
    return cached.authors;
  }
  if (!onlineManager.isOnline()) {
    if (!cached) {
      throw new Error('Followed authors need an online sync');
    }
    return cached.authors;
  }
  const response = await getHttpClient()
    .request<{ followedAuthors: FollowedAuthors }>(GET_FOLLOWED_AUTHORS)
    .catch((error: unknown) => {
      if (cached) {
        return { followedAuthors: cached.authors, offlineFallback: true };
      }
      throw error;
    });
  if ('offlineFallback' in response) {
    return response.followedAuthors;
  }
  if (db && !launchReloadPossible) {
    // Check again after the request: sign-out or a local toggle may have raced it.
    const result: { saved: AuthorSnapshot | null } = { saved: null };
    await runLocalWriteWithRetry(() =>
      db.withExclusiveTransactionAsync(async (txn) => {
        await beginImmediateWrite(txn, OFFLINE_DB_FOREGROUND_WRITE_TIMEOUT_MS);
        if ((await assertLocalUserDataOwner(txn, userId)) !== 'ok') {
          return;
        }
        const pending = await txn.getFirstAsync<{ count: number }>(
          "SELECT COUNT(*) AS count FROM pending_mutations WHERE table_name IN ('setter_follows', 'user_follows') AND status = 'pending'",
        );
        const latest = await readAuthorSnapshot(txn, userId);
        if (
          requestVersion !== latestSnapshotRequest ||
          (pending && pending.count > 0) ||
          JSON.stringify(latest) !== JSON.stringify(cached)
        ) {
          result.saved = latest;
          return;
        }
        const snapshot = { authors: response.followedAuthors, incompleteUserIds: [] };
        await saveAuthorSnapshot(txn, userId, snapshot);
        result.saved = snapshot;
      }),
    );
    if (result.saved) {
      return result.saved.authors;
    }
  }
  return response.followedAuthors;
}

export function useFollowedAuthors() {
  const queryClient = useQueryClient();
  const { userId } = useStoredUserId(true);
  const query = useQuery({
    queryKey: ['followedAuthors', userId],
    queryFn: () => loadFollowedAuthors(userId!),
    enabled: !!userId,
    networkMode: 'always',
    staleTime: 60_000,
  });
  const setterNames = useMemo(() => new Set(query.data?.setterUsernames), [query.data]);
  const previousAuthorsRef = useRef(query.data);
  useEffect(() => {
    const previousAuthors = previousAuthorsRef.current;
    previousAuthorsRef.current = query.data;
    // Mounting another follow button with cached authors must not refetch feeds.
    // A first completed sync still retries searches gated on missing local authors.
    if (!query.data || previousAuthors === query.data) {
      return;
    }
    invalidateFollowingCatalogueQueries(queryClient);
    for (const key of AUTHOR_FEED_QUERY_KEYS) {
      void queryClient.invalidateQueries({ queryKey: [key] });
    }
  }, [query.data, queryClient]);
  const userIds = useMemo(() => new Set(query.data?.users.map((user) => user.userId)), [query.data]);
  return { ...query, setterNames, userIds };
}

/**
 * Reads the followed-authors answer the app already holds, for a surface that
 * opens often (the play drawer). It never refetches an answer that exists:
 * `OfflineSyncBridge` keeps the root observer mounted, and that one owns the
 * refresh, the SQLite snapshot write and the feed invalidation. Mounting
 * `useFollowedAuthors` here instead would send the query, and take the exclusive
 * write lock, on every open more than a minute after the last sync.
 *
 * `loadWhenMissing` lets the caller pick the moment for the one case with no
 * answer at all (a failed first sync, or the browser build, which has no
 * bridge).
 */
export function useFollowedAuthorsSnapshot({ loadWhenMissing }: { loadWhenMissing: boolean }) {
  const { userId } = useStoredUserId(true);
  return useQuery({
    queryKey: ['followedAuthors', userId],
    queryFn: () => loadFollowedAuthors(userId!),
    enabled: !!userId && loadWhenMissing,
    networkMode: 'always',
    // An answer in the cache is never stale to this observer, so neither
    // mounting nor `loadWhenMissing` turning on refetches it.
    staleTime: Infinity,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
}

export function useToggleAuthorFollow() {
  const queryClient = useQueryClient();
  const { userId } = useStoredUserId(true);
  return useMutation({
    networkMode: 'always',
    mutationFn: async ({
      kind,
      identifier,
      follow,
    }: {
      kind: 'setter' | 'user';
      identifier: string;
      follow: boolean;
    }) => {
      if (!userId) {
        throw new Error('Sign in to follow setters');
      }
      const { getDatabaseHandle } = await import('../../../db');
      const db = isOfflineEngineEnabled() ? getDatabaseHandle() : null;
      if (db && (await assertLocalUserDataOwner(db, userId)) === 'ok') {
        const { writeAuthorFollowLocal } = await import('../../../hooks/use-offline-mutations');
        const removedUserIds = await writeAuthorFollowLocal(db, userId, kind, identifier, follow);
        const snapshot = await readAuthorSnapshot(db, userId);
        if (snapshot) {
          queryClient.setQueryData(['followedAuthors', userId], snapshot.authors);
        }
        const graphqlFetch: GraphQLFetch = offlineWriteFetch;
        const { drainMutationQueue } = await import('../../../offline/offline-sync-adapter');
        void drainMutationQueue(db, queryClient, graphqlFetch).catch(() => undefined);
        return { queued: true, viewerId: userId, removedUserIds };
      } else {
        const resolveMutationFn = () => {
          if (kind === 'setter') {
            if (follow) {
              return FOLLOW_SETTER;
            }
            return UNFOLLOW_SETTER;
          }
          if (follow) {
            return FOLLOW_USER;
          }
          return UNFOLLOW_USER;
        };
        const document = resolveMutationFn();
        await getHttpClient().request(document, {
          input: kind === 'setter' ? { setterUsername: identifier } : { userId: identifier },
        });
        return { queued: false, viewerId: userId, removedUserIds: [] as string[] };
      }
    },
    onSuccess: async ({ queued, viewerId, removedUserIds }, { kind }) => {
      if (removedUserIds.length > 0) {
        const { readLocalUserId } = await import('../../local-user-id');
        if ((await readLocalUserId()) !== viewerId) {
          return;
        }
        for (const removedUserId of removedUserIds) {
          updateUserFollowCaches(queryClient, removedUserId, false, viewerId);
        }
      }
      invalidateAuthorQueries(queryClient);
      if (queued || kind === 'user') {
        return;
      } // User screens own their invalidation; queued writes wait for delivery.
      for (const key of ['publicProfile', 'followers', 'following', 'searchUsers']) {
        void queryClient.invalidateQueries({ queryKey: [key] });
      }
    },
  });
}
