import { describe, it, expect, vi } from 'vitest';
import { db, notifyOutboxChangedMock, parkedGraphqlFetch, type Row } from './offline-mutation-fixture';
import {
  addFavoriteLocal,
  removeFavoriteLocal,
  favoriteAddKey,
  favoriteRemoveKey,
  useOfflineFollowUser,
  useOfflineUnfollowUser,
  writeAuthorFollowLocal,
  writePlaylistSaveLocal,
} from '../use-offline-mutations';
import { processMutation, stampLocalUserId, type GraphQLFetch, type PendingMutation } from '@boardsesh/offline-sync';
import { readAuthorSnapshot, saveAuthorSnapshot } from '../../db/queries/followed-authors-local';

describe('writeAuthorFollowLocal', () => {
  it.each(['setter', 'user'] as const)(
    'keeps the final %s follow after follow/unfollow/follow offline',
    async (kind) => {
      await stampLocalUserId(db, 'viewer');
      await saveAuthorSnapshot(db, 'viewer', { authors: { setterUsernames: [], users: [] }, incompleteUserIds: [] });
      await writeAuthorFollowLocal(db, 'viewer', kind, 'target', true);
      await writeAuthorFollowLocal(db, 'viewer', kind, 'target', false);
      await writeAuthorFollowLocal(db, 'viewer', kind, 'target', true);
      const table = kind === 'setter' ? 'setter_follows' : 'user_follows';
      expect(await db.getAllAsync<Row>(`SELECT follower_id FROM ${table}`)).toEqual([{ follower_id: 'viewer' }]);
      const pending = await db.getAllAsync<Row>('SELECT table_name, operation FROM pending_mutations');
      expect(pending).toEqual([{ table_name: table, operation: 'create' }]);
      const snapshot = await readAuthorSnapshot(db, 'viewer');
      if (kind === 'setter') {
        expect(snapshot?.authors.setterUsernames).toEqual(['target']);
      } else {
        expect(snapshot?.authors.users[0].userId).toBe('target');
      }
    },
  );
  it('queues a corrective unfollow and updates the local snapshot', async () => {
    await stampLocalUserId(db, 'viewer');
    await writeAuthorFollowLocal(db, 'viewer', 'setter', 'target', true);
    await writeAuthorFollowLocal(db, 'viewer', 'setter', 'target', false);
    expect(await db.getAllAsync<Row>('SELECT * FROM setter_follows')).toEqual([]);
    expect(await db.getAllAsync<Row>('SELECT operation FROM pending_mutations')).toEqual([{ operation: 'delete' }]);
    expect((await readAuthorSnapshot(db, 'viewer'))?.authors.setterUsernames).toEqual([]);
  });
  it('removes a linked user locally with the queued setter unfollow', async () => {
    await stampLocalUserId(db, 'viewer');
    await db.runAsync(
      "INSERT INTO user_follows (following_id, follower_id, created_at, updated_at) VALUES ('friend', 'viewer', '2026-09-01', '2026-09-01')",
    );
    await saveAuthorSnapshot(db, 'viewer', {
      authors: {
        setterUsernames: ['linked'],
        users: [{ userId: 'friend', boardAccounts: [{ boardType: 'kilter', username: 'linked' }] }],
      },
      incompleteUserIds: [],
    });
    expect(await writeAuthorFollowLocal(db, 'viewer', 'setter', 'linked', false)).toEqual(['friend']);
    expect(await db.getAllAsync<Row>('SELECT * FROM user_follows')).toEqual([]);
    expect((await readAuthorSnapshot(db, 'viewer'))?.authors).toEqual({ setterUsernames: [], users: [] });
    expect(await db.getAllAsync<Row>('SELECT table_name, operation FROM pending_mutations')).toEqual([
      { table_name: 'setter_follows', operation: 'delete' },
    ]);
  });
  it('does not write follows or outbox rows under another account', async () => {
    await stampLocalUserId(db, 'someone-else');
    await expect(writeAuthorFollowLocal(db, 'viewer', 'setter', 'target', true)).rejects.toThrow('another account');
    expect(await db.getAllAsync<Row>('SELECT * FROM setter_follows')).toEqual([]);
    expect(await db.getAllAsync<Row>('SELECT * FROM pending_mutations')).toEqual([]);
  });
});

describe('writePlaylistSaveLocal (#8387)', () => {
  it('queues a Save, and an unsave replaces it with one that runs unsavePlaylist', async () => {
    await stampLocalUserId(db, 'viewer');
    await writePlaylistSaveLocal(db, 'viewer', 'playlist-1', true);
    expect(
      await db.getAllAsync<Row>('SELECT table_name, operation, payload, idempotency_key FROM pending_mutations'),
    ).toEqual([
      {
        table_name: 'user_playlist_pins',
        operation: 'create',
        payload: JSON.stringify({ playlistUuid: 'playlist-1', via: 'save' }),
        idempotency_key: 'add:user_playlist_pins:playlist-1',
      },
    ]);
    expect(notifyOutboxChangedMock).toHaveBeenCalled();

    await writePlaylistSaveLocal(db, 'viewer', 'playlist-1', false);
    const pending = await db.getAllAsync<PendingMutation>('SELECT * FROM pending_mutations');
    expect(pending.map((row) => [row.operation, row.idempotency_key])).toEqual([
      ['delete', 'del:user_playlist_pins:playlist-1'],
    ]);

    // The drainer sends unsavePlaylist for it: pin and an older app's follow both go.
    const graphqlFetch = vi.fn().mockResolvedValue({});
    await processMutation(pending[0], graphqlFetch as unknown as GraphQLFetch);
    expect(graphqlFetch.mock.calls[0][0]).toContain('mutation UnsavePlaylist');
    expect(graphqlFetch.mock.calls[0][1]).toEqual({ input: { playlistUuid: 'playlist-1' } });
  });

  it('keeps the last of save → unsave → save as the one queued write', async () => {
    await stampLocalUserId(db, 'viewer');
    await writePlaylistSaveLocal(db, 'viewer', 'playlist-1', true);
    await writePlaylistSaveLocal(db, 'viewer', 'playlist-1', false);
    await writePlaylistSaveLocal(db, 'viewer', 'playlist-1', true);
    expect(await db.getAllAsync<Row>('SELECT operation FROM pending_mutations')).toEqual([{ operation: 'create' }]);
  });

  it('queues nothing under another account', async () => {
    await stampLocalUserId(db, 'someone-else');
    await expect(writePlaylistSaveLocal(db, 'viewer', 'playlist-1', true)).rejects.toThrow('another account');
    expect(await db.getAllAsync<Row>('SELECT * FROM pending_mutations')).toEqual([]);
  });
});

describe('addFavoriteLocal', () => {
  it('inserts (board_name, climb_uuid, angle, ...) without a synthetic id and a deterministic key', async () => {
    await addFavoriteLocal(db, { boardName: 'kilter', climbUuid: 'climb-9', angle: 40 });

    const favorite = await db.getFirstAsync<Row>(
      'SELECT * FROM user_favorites WHERE board_name = ? AND climb_uuid = ? AND angle = ?',
      ['kilter', 'climb-9', 40],
    );
    expect(favorite).not.toBeNull();
    expect(favorite?.user_id).toBeNull();

    const queued = await db.getAllAsync<Row>('SELECT * FROM pending_mutations');
    expect(queued).toHaveLength(1);
    expect(queued[0].idempotency_key).toBe('add:user_favorites:kilter:climb-9:40');
  });

  it('announces the queued write so the banner count can move', async () => {
    await addFavoriteLocal(db, { boardName: 'kilter', climbUuid: 'climb-9', angle: 40 });

    expect(notifyOutboxChangedMock).toHaveBeenCalledTimes(1);
  });

  it('dedupes a double-tap add into a single queue row', async () => {
    await addFavoriteLocal(db, { boardName: 'kilter', climbUuid: 'climb-9', angle: 40 });
    await addFavoriteLocal(db, { boardName: 'kilter', climbUuid: 'climb-9', angle: 40 });

    const queued = await db.getAllAsync<Row>('SELECT * FROM pending_mutations WHERE operation = ?', ['create']);
    expect(queued).toHaveLength(1);
  });
});

describe('removeFavoriteLocal', () => {
  it('deletes by natural key and enqueues a deterministic delete key', async () => {
    await db.runAsync(
      "INSERT INTO user_favorites (board_name, climb_uuid, angle, created_at, updated_at) VALUES ('kilter', 'climb-9', 40, 'now', 'now')",
    );

    await removeFavoriteLocal(db, { boardName: 'kilter', climbUuid: 'climb-9', angle: 40 });

    const remaining = await db.getAllAsync<Row>('SELECT * FROM user_favorites');
    expect(remaining).toHaveLength(0);

    const queued = await db.getAllAsync<Row>('SELECT * FROM pending_mutations');
    expect(queued).toHaveLength(1);
    expect(queued[0].idempotency_key).toBe('del:user_favorites:kilter:climb-9:40');
  });

  it('dedupes repeat delete taps into a single queue row (reviewer I4)', async () => {
    await removeFavoriteLocal(db, { boardName: 'kilter', climbUuid: 'climb-9', angle: 40 });
    await removeFavoriteLocal(db, { boardName: 'kilter', climbUuid: 'climb-9', angle: 40 });

    const queued = await db.getAllAsync<Row>('SELECT * FROM pending_mutations WHERE operation = ?', ['delete']);
    expect(queued).toHaveLength(1);
  });
});

describe('favorite queue coalescing', () => {
  it('add -> remove cancels the pending add but still enqueues the remove (in-flight-add race guard)', async () => {
    await addFavoriteLocal(db, { boardName: 'kilter', climbUuid: 'climb-9', angle: 40 });
    await removeFavoriteLocal(db, { boardName: 'kilter', climbUuid: 'climb-9', angle: 40 });

    // The drainer doesn't mark rows in-flight, so the cancel can hit a row whose
    // mutation was already sent. The remove is enqueued unconditionally — the
    // server treats removing a nonexistent favorite as an idempotent no-op, so
    // this is free when the cancel was real and corrective when it raced.
    const queued = await db.getAllAsync<Row>('SELECT * FROM pending_mutations');
    expect(queued).toHaveLength(1);
    expect(queued[0].operation).toBe('delete');
    expect(queued[0].idempotency_key).toBe('del:user_favorites:kilter:climb-9:40');
  });

  it('collapses add -> remove -> add into one final add mutation', async () => {
    await addFavoriteLocal(db, { boardName: 'kilter', climbUuid: 'climb-9', angle: 40 });
    await removeFavoriteLocal(db, { boardName: 'kilter', climbUuid: 'climb-9', angle: 40 });
    await addFavoriteLocal(db, { boardName: 'kilter', climbUuid: 'climb-9', angle: 40 });

    const queued = await db.getAllAsync<Row>('SELECT * FROM pending_mutations');
    expect(queued).toHaveLength(1);
    expect(queued[0].operation).toBe('create');
    expect(queued[0].idempotency_key).toBe('add:user_favorites:kilter:climb-9:40');
  });
});

// A heart belongs to the climb, not the angle (#6077 review): the server's
// remove clears every angle, and Collection → Liked ignores angle.
describe('favorite removal across angles', () => {
  const at40 = { boardName: 'kilter', climbUuid: 'climb-9', angle: 40 };
  const at25 = { ...at40, angle: 25 };

  it('removing at 25° deletes the heart given at 40°', async () => {
    await addFavoriteLocal(db, at40);
    await removeFavoriteLocal(db, at25);

    expect(await db.getAllAsync<Row>('SELECT * FROM user_favorites')).toEqual([]);
  });

  it('keeps hearts on other climbs and other boards', async () => {
    await addFavoriteLocal(db, at40);
    await addFavoriteLocal(db, { ...at40, climbUuid: 'climb-10' });
    await addFavoriteLocal(db, { ...at40, boardName: 'tension' });
    await removeFavoriteLocal(db, at25);

    const rows = await db.getAllAsync<Row>(
      'SELECT board_name, climb_uuid FROM user_favorites ORDER BY board_name, climb_uuid',
    );
    expect(rows).toEqual([
      { board_name: 'kilter', climb_uuid: 'climb-10' },
      { board_name: 'tension', climb_uuid: 'climb-9' },
    ]);
  });

  it('drops the climb from a local Collection → Liked search after a remove at another angle', async () => {
    const { searchClimbsLocal } = await import('../../db/queries/search-climbs-local');
    await stampLocalUserId(db, 'me');
    await db.runAsync(
      `INSERT INTO board_climbs (uuid, board_type, layout_id, name, is_listed, is_draft, frames_count, compatible_size_ids, required_set_ids)
       VALUES ('climb-9', 'kilter', 1, 'Climb 9', 1, 0, 1, '[5]', '[]')`,
    );
    const liked = {
      boardName: 'kilter',
      layoutId: 1,
      sizeId: 5,
      setIds: '',
      angle: 25,
      onlyFavorited: true,
    };

    await addFavoriteLocal(db, at40);
    expect((await searchClimbsLocal(db, liked)).climbs.map((climb) => climb.uuid)).toEqual(['climb-9']);

    await removeFavoriteLocal(db, at25);
    expect((await searchClimbsLocal(db, liked)).climbs).toEqual([]);
  });

  it('a remove at 25° cancels the queued add at 40°, leaving only the remove', async () => {
    await addFavoriteLocal(db, at40);
    await removeFavoriteLocal(db, at25);

    const queued = await db.getAllAsync<Row>('SELECT operation, idempotency_key FROM pending_mutations');
    expect(queued).toEqual([{ operation: 'delete', idempotency_key: favoriteRemoveKey(at25) }]);
  });

  it('add at 40°, remove at 25°, add at 40° again nets one add', async () => {
    await addFavoriteLocal(db, at40);
    await removeFavoriteLocal(db, at25);
    await addFavoriteLocal(db, at40);

    const queued = await db.getAllAsync<Row>('SELECT operation, idempotency_key FROM pending_mutations');
    expect(queued).toEqual([{ operation: 'create', idempotency_key: favoriteAddKey(at40) }]);
  });
});

describe('favorite idempotency keys', () => {
  it('derive add/del keys from the target so add and remove never collide', () => {
    const target = { boardName: 'tension', climbUuid: 'c', angle: 25 };
    expect(favoriteAddKey(target)).toBe('add:user_favorites:tension:c:25');
    expect(favoriteRemoveKey(target)).toBe('del:user_favorites:tension:c:25');
    expect(favoriteAddKey(target)).not.toBe(favoriteRemoveKey(target));
  });
});

describe('useOfflineFollowUser', () => {
  it('inserts (following_id, ...) without a synthetic id or follower_id', async () => {
    const followUser = useOfflineFollowUser(db, parkedGraphqlFetch);

    await followUser('user-42');

    const follow = await db.getFirstAsync<Row>('SELECT * FROM user_follows WHERE following_id = ?', ['user-42']);
    expect(follow).not.toBeNull();
    expect(follow?.follower_id).toBeNull();

    const queued = await db.getAllAsync<Row>('SELECT * FROM pending_mutations');
    expect(queued).toHaveLength(1);
    expect(queued[0].idempotency_key).toBe('add:user_follows:user-42');
  });
});

describe('useOfflineUnfollowUser', () => {
  it('deletes by following_id and dedupes repeat taps (reviewer I4)', async () => {
    await db.runAsync(
      "INSERT INTO user_follows (following_id, created_at, updated_at) VALUES ('user-42', 'now', 'now')",
    );

    const unfollowUser = useOfflineUnfollowUser(db, parkedGraphqlFetch);

    await unfollowUser('user-42');
    await unfollowUser('user-42');

    const remaining = await db.getAllAsync<Row>('SELECT * FROM user_follows');
    expect(remaining).toHaveLength(0);

    const queued = await db.getAllAsync<Row>('SELECT * FROM pending_mutations WHERE operation = ?', ['delete']);
    expect(queued).toHaveLength(1);
    expect(queued[0].idempotency_key).toBe('del:user_follows:user-42');
  });
});
