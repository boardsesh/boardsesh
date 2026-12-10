import { useEffect, useRef } from 'react';
import { scheduleIdleTask } from '../lib/schedule-idle-task';
import { GET_FAVORITES, type FavoritesQueryResponse } from '@boardsesh/graphql/operations/favorites';
import { favoritesStore } from '@boardsesh/climb-actions';
import { offlineAwareRequest } from '../lib/graphql/offline-request';
import { useUserReadRefresh } from './use-user-read-refresh';
import { useAuth } from '../providers/auth-provider';
import { useStoredUserId } from './use-current-user-id';
import { getDatabaseHandle } from '../db';
import { getPendingFavoriteOverridesLocal } from '../db/queries/get-favorite-status-local';
import { getCredentialGeneration } from '../lib/privacy/privacy-cache';

async function pendingFavoriteOverrides(climbUuids: readonly string[], userId: string | undefined) {
  const db = getDatabaseHandle();
  if (!db || !userId) {
    return new Map<string, boolean>();
  }
  try {
    return await getPendingFavoriteOverridesLocal(db, climbUuids, userId);
  } catch {
    // A device without an available SQLite outbox still uses the network.
    return new Map<string, boolean>();
  }
}

// `FavoritesQueryClimbUuidsSchema` caps the query at 500 uuids; chunk longer
// visible sets rather than eating a validation error.
const CHUNK_SIZE = 500;

type UseClimbListFavoritesArgs = {
  boardName: string;
  // Favourites are keyed by (userId, boardName, climbUuid, angle) on the backend,
  // so the same climb can be favourited at 40° and not at 25°.
  angle: number;
  // Must be a referentially-stable array (memoize at the call site) — the effect
  // depends on it, so a fresh array every render would refetch every render.
  climbUuids: readonly string[];
};

/**
 * Feed the shared `favoritesStore` with the favourited state of the currently
 * visible climbs, so each row's heart can render. This is the batched fetcher
 * the store was built for — the `use-mobile-climb-actions-data` note called it
 * out as the missing piece — and it follows the same "fetch the visible UUIDs,
 * write into the external store" shape as `useClimbListPlaylistMemberships`.
 *
 * No-op while signed out (`favorites` returns an empty list for an anonymous
 * reader anyway). Dedupes via a ref so each climb is requested once; hands the
 * board/angle/auth context to the store, which clears itself when it flips so
 * one board's hearts can't paint another's rows. Deferred until the JS thread
 * has idle time after a frame paints.
 */
export function useClimbListFavorites({ boardName, angle, climbUuids }: UseClimbListFavoritesArgs): void {
  const { isAuthenticated } = useAuth();
  // Keyed on WHOSE favourites these are, not just whether someone is signed in.
  // On a shared device an account switch that never renders a signed-out state
  // in between (both updates batched into one render) leaves the auth bit at 1
  // throughout, so without the id the key wouldn't change and the incoming user
  // would see the previous one's hearts. A cheap local read — cached with
  // `staleTime: Infinity` and dropped by the sign-out cache clear.
  const { userId, isLoading: isUserIdLoading } = useStoredUserId(isAuthenticated);

  const refreshEpoch = useUserReadRefresh('favorites');
  const fetchedRef = useRef<Set<string>>(new Set());
  const contextKey = `${userId ?? 'anonymous'}:${boardName}:${angle}:${isAuthenticated ? 1 : 0}`;

  // Reset before any fetch when the context changes. Runs in the same render
  // pass via the effect ordering below (this effect is declared first). The
  // store owns the "which context is this data for" check, so it still fires
  // for a board or angle change that happened while the list was unmounted.
  useEffect(() => {
    if (!favoritesStore.applyContext(contextKey)) {
      return;
    }
    fetchedRef.current = new Set();
  }, [contextKey]);

  useEffect(() => {
    fetchedRef.current = new Set();
  }, [refreshEpoch]);

  useEffect(() => {
    // Waiting out the id read costs nothing and saves a wasted round trip: the
    // key changes the moment it resolves, which would reset and refetch anyway.
    if (!isAuthenticated || isUserIdLoading || !boardName || climbUuids.length === 0) {
      return;
    }
    const toFetch = climbUuids.filter((uuid) => !fetchedRef.current.has(uuid));
    if (toFetch.length === 0) {
      return;
    }

    let cancelled = false;
    // Capture the set itself, not `fetchedRef.current`: a context change swaps
    // in a fresh one, and the bookkeeping below belongs to THIS context. Writing
    // through the ref after that swap would edit the new context's set.
    const fetchedForContext = fetchedRef.current;
    const credentialGeneration = getCredentialGeneration();
    let mergedCount = 0;
    // Puts back every uuid whose chunk never merged, so a later run retries it.
    // Leaving them marked would wedge those climbs' hearts for the session.
    const releaseUnmerged = () => {
      for (const uuid of toFetch.slice(mergedCount)) {
        fetchedForContext.delete(uuid);
      }
    };
    const handle = scheduleIdleTask(async () => {
      // Mark up-front so an overlapping effect run doesn't double-request the
      // same uuids while this batch is in flight.
      for (const uuid of toFetch) {
        fetchedForContext.add(uuid);
      }
      try {
        for (let offset = 0; offset < toFetch.length; offset += CHUNK_SIZE) {
          const chunk = toFetch.slice(offset, offset + CHUNK_SIZE);
          // Read the clock BEFORE asking, so a toggle that lands while this is
          // in flight is recognisably newer than the answer coming back.
          const startedAtStamp = favoritesStore.getWriteStamp();
          // Capture BEFORE the network request: the drainer can acknowledge and
          // remove an outbox row while that request still holds pre-write truth.
          const overrides = await pendingFavoriteOverrides(chunk, userId);
          if (cancelled || getCredentialGeneration() !== credentialGeneration) {
            return;
          }
          const response = await offlineAwareRequest<FavoritesQueryResponse>(GET_FAVORITES, {
            boardName,
            climbUuids: chunk,
            angle,
          });
          if (cancelled || getCredentialGeneration() !== credentialGeneration) {
            return;
          }
          const favoriteUuids = new Set(response.favorites);
          for (const [climbUuid, favorited] of overrides) {
            if (favorited) {
              favoriteUuids.add(climbUuid);
            } else {
              favoriteUuids.delete(climbUuid);
            }
          }
          // The query returns only the favourited subset; `mergeFavorites`
          // clears the rest of the chunk so an unfavourite made elsewhere
          // doesn't leave a stale heart behind — except for climbs toggled
          // since `startedAtStamp`, whose newer state wins.
          favoritesStore.mergeFavorites(chunk, [...favoriteUuids], startedAtStamp);
          mergedCount = offset + chunk.length;
        }
      } catch {
        // The batch failed; put its uuids back so a later run retries them.
        // Deliberately no immediate re-run: an offline device would spin.
        releaseUnmerged();
      }
    });

    return () => {
      cancelled = true;
      handle.cancel();
      // Release SYNCHRONOUSLY here rather than from the async callback. React
      // runs this cleanup before the replacement effect, so the uuids are back
      // in the pool in time for that run to pick them up. Releasing them later
      // (when the cancelled request finally settles) mutates the ref without
      // scheduling anything, leaving those rows unfetched until some unrelated
      // list change happened to come along.
      releaseUnmerged();
    };
  }, [isAuthenticated, isUserIdLoading, userId, boardName, angle, climbUuids, refreshEpoch]);
}
