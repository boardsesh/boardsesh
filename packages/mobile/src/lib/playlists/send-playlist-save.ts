import type { QueryClient } from '@tanstack/react-query';
import { assertLocalUserDataOwner } from '@boardsesh/offline-sync';
import {
  SAVE_PLAYLIST,
  UNSAVE_PLAYLIST,
  type SavePlaylistMutationVariables,
} from '@boardsesh/graphql/operations/playlists';
import { offlineWriteFetch } from '../../offline/offline-write-transport';
import { getHttpClient } from '../graphql/client';
import { isOfflineEngineEnabled } from '../offline-engine';

/** `queued`: in the outbox, sent when the drain reaches it. `sent`: the server answered. */
export type PlaylistSaveDelivery = 'queued' | 'sent';

/**
 * Save or unsave a playlist (#8387). With the offline engine on, the write goes
 * through the outbox (so a save made with no signal still lands, and an unsave
 * still runs unsavePlaylist, which also drops a follow an older app left);
 * without it, straight to the server. Throws when neither took the write, so
 * the screen can roll its optimistic state back.
 */
export async function sendPlaylistSave(
  queryClient: QueryClient,
  userId: string | null | undefined,
  playlistUuid: string,
  save: boolean,
): Promise<PlaylistSaveDelivery> {
  if (userId) {
    const { getDatabaseHandle } = await import('../../db');
    const db = isOfflineEngineEnabled() ? getDatabaseHandle() : null;
    if (db && (await assertLocalUserDataOwner(db, userId)) === 'ok') {
      const { writePlaylistSaveLocal } = await import('../../hooks/use-offline-mutations');
      await writePlaylistSaveLocal(db, userId, playlistUuid, save);
      const { drainMutationQueue } = await import('../../offline/offline-sync-adapter');
      void drainMutationQueue(db, queryClient, offlineWriteFetch).catch(() => undefined);
      return 'queued';
    }
  }
  const variables: SavePlaylistMutationVariables = { input: { playlistUuid } };
  await getHttpClient().request(save ? SAVE_PLAYLIST : UNSAVE_PLAYLIST, variables);
  return 'sent';
}
