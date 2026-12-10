// The MoonBoard logbook import finishing, wherever the app learns of it.
//
// The status cache (`MOONBOARD_IMPORT_STATUS_QUERY_KEY`) is read by the invite,
// the import screen and the MoonBoard card in Connected apps, and the import
// can finish while none of them is open. So the refresh hangs off the
// QueryClient itself (`createQueryClient` wires it), not off a screen: any read
// or write of the status that shows a finished copy is enough.
//
// The rule: refresh once per import request on this install.
// - The first time the cache holds a `complete` import whose request id this
//   install has not refreshed for, the id is recorded, then the logbook,
//   playlists and favorites are invalidated. Recorded first, so the refresh
//   cannot run twice for one request.
// - Seen `complete` again (a poll, a reopened screen, the next launch): nothing.
// - A request first seen already `complete` (it finished while the app was
//   closed, or before this build) refreshes once, because nothing has been
//   refreshed for it yet, and never again.
// A request id is a random id per request and belongs to one account, so
// "per request" is also "per account": another climber signing in on this
// phone refreshes for their own import.
//
// Offline, the logbook, playlists and favorites read the phone's database.
// There is no "pull now" entry point outside the sync scheduler (see
// `invalidateClimbEffectCaches` in `lib/graphql/hooks/proposal-cache.ts`), and
// the Aurora import watcher does not trigger one either; the next scheduled
// pull brings the copied rows down.

import type { QueryClient } from '@tanstack/react-query';
import { invalidateOwnDataAfterImport } from '../integrations/board-import-completion';
import { getSetting, setSetting } from '../../settings/hooks';
import type { MoonBoardImportStatus } from './moonboard-import-api';
import { MOONBOARD_IMPORT_STATUS_QUERY_KEY } from './moonboard-import-query-keys';

/** How many request ids the record keeps. One climber has one import; a shared phone a few. */
export const MOONBOARD_IMPORT_REFRESHED_LIMIT = 20;

/**
 * What a MoonBoard import fills in beyond what every board import does
 * (`invalidateOwnDataAfterImport`): favorites, the Liked list and its count, and
 * a playlist's detail row. The same keys the offline sync refreshes after
 * pulling `user_favorites` and `playlists` (`TABLE_INVALIDATE_KEYS` in
 * `@boardsesh/offline-sync`); the test checks they stay a subset of those.
 */
export const MOONBOARD_IMPORT_EXTRA_KEYS = [
  ['favoriteStatus'],
  ['smartPlaylist', 'LIKED_CLIMBS'],
  ['mySmartPlaylistCounts'],
  ['playlist'],
] as const;

/** The request id of a finished import, or null for anything else. */
export function completedMoonBoardImportRequestId(status: MoonBoardImportStatus | undefined): string | null {
  return status?.import?.status === 'complete' ? status.import.requestId : null;
}

/** `refreshed` with `requestId` added last, without duplicates, keeping the newest entries. */
export function withMoonBoardImportRefreshed(refreshed: readonly string[], requestId: string): string[] {
  return [...refreshed.filter((id) => id !== requestId), requestId].slice(-MOONBOARD_IMPORT_REFRESHED_LIMIT);
}

/** Refresh everything a finished MoonBoard import fills in. Never the status key itself. */
export function invalidateMoonBoardImportedData(queryClient: QueryClient): void {
  invalidateOwnDataAfterImport(queryClient);
  for (const queryKey of MOONBOARD_IMPORT_EXTRA_KEYS) {
    void queryClient.invalidateQueries({ queryKey });
  }
}

function readRefreshed(): string[] {
  const stored = getSetting('moonboardImportRefreshedRequestIds');
  return Array.isArray(stored) ? stored : [];
}

/**
 * Watch the status cache for a finished import and refresh once per request
 * (the rule above). Returns the unsubscribe.
 */
export function watchMoonBoardImportCompletion(queryClient: QueryClient): () => void {
  // Request ids already decided in this process, so cache events (every fetch,
  // every observer) cost a Set lookup instead of a settings read.
  const decided = new Set<string>();
  return queryClient.getQueryCache().subscribe(({ query }) => {
    if (query.queryKey.length !== 1 || query.queryKey[0] !== MOONBOARD_IMPORT_STATUS_QUERY_KEY[0]) {
      return;
    }
    const requestId = completedMoonBoardImportRequestId(query.state.data as MoonBoardImportStatus | undefined);
    if (requestId === null || decided.has(requestId)) {
      return;
    }
    decided.add(requestId);
    const refreshed = readRefreshed();
    if (refreshed.includes(requestId)) {
      return;
    }
    setSetting('moonboardImportRefreshedRequestIds', withMoonBoardImportRefreshed(refreshed, requestId));
    invalidateMoonBoardImportedData(queryClient);
  });
}
