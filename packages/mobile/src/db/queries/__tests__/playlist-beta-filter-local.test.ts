import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  markScopeDownloadComplete,
  markUserDataComplete,
  runMigrations,
  stampLocalUserId,
} from '@boardsesh/offline-sync';
import { createTestDatabase, type TestSqliteDb } from '@boardsesh/offline-sync/testing';
import type { GetPlaylistClimbsInput } from '@boardsesh/graphql/operations/playlists';
import { getPlaylistClimbsLocal, getPlaylistReadUnavailableReason } from '../get-playlists-local';

const downloadedBoards = ['kilter:1:5', 'tension:1:5'];
vi.mock('../../../settings/hooks', () => ({ getSetting: () => ['kilter:1:5', 'tension:1:5'] }));
vi.mock('../../../lib/local-user-id', () => ({ readLocalUserId: async () => 'owner' }));
let db: TestSqliteDb;
const activeBoard = { activeBoardName: 'kilter', activeLayoutId: 1, activeSizeId: 5, activeAngle: 40 };
const readPage = (input: Partial<GetPlaylistClimbsInput> = {}) =>
  getPlaylistClimbsLocal(db, { playlistId: 'playlist', ...input }, 'owner');

beforeEach(async () => {
  db = createTestDatabase();
  await runMigrations(db);
  await stampLocalUserId(db, 'owner');
  await markUserDataComplete(db);
  for (const scope of downloadedBoards) {
    await markScopeDownloadComplete(db, scope);
  }
  await db.runAsync(`INSERT INTO playlists (uuid, board_type, layout_id, name, is_public, created_at, updated_at)
    VALUES ('playlist', 'kilter', 1, 'Mixed board beta gaps', 1, '2026-10-01', '2026-10-01')`);
  for (const [position, boardType] of ['kilter', 'tension'].entries()) {
    const uuid = `${boardType}-climb`;
    await db.runAsync(
      `INSERT INTO board_climbs (uuid, board_type, layout_id, name, user_id, is_draft, is_listed,
      frames, frames_count, compatible_size_ids) VALUES (?, ?, 1, ?, 'owner', 0, 1, 'p1r12', 1, '[5]')`,
      [uuid, boardType, uuid],
    );
    await db.runAsync(
      `INSERT INTO playlist_climbs (playlist_uuid, climb_uuid, angle, position, added_at)
      VALUES ('playlist', ?, 40, ?, '2026-10-01')`,
      [uuid, position],
    );
  }
});
afterEach(() => db.close());

describe('local playlist beta filtering', () => {
  it.each([
    { hasActiveBoard: true, legacy: undefined },
    { hasActiveBoard: true, legacy: true },
    { hasActiveBoard: false, legacy: undefined },
    { hasActiveBoard: false, legacy: true },
  ])(
    'keeps every board for Any (active board: $hasActiveBoard, legacy: $legacy)',
    async ({ hasActiveBoard, legacy }) => {
      const result = await readPage({
        ...(hasActiveBoard ? activeBoard : {}),
        view: { betaVideoFilter: 'any', onlyWithBetaVideos: legacy },
      });
      expect(result?.playlistClimbs.climbs.map(({ uuid }) => uuid)).toEqual(['kilter-climb', 'tension-climb']);
      expect(result?.playlistClimbs.totalCount).toBe(2);
    },
  );

  it.each(['with_beta', 'without_beta', 'without_my_beta'] as const)(
    'declines %s rather than ignoring it',
    async (betaVideoFilter) => {
      const input = { playlistId: 'playlist', ...activeBoard, view: { betaVideoFilter } };
      expect(await getPlaylistClimbsLocal(db, input, 'owner')).toBeNull();
      expect(await getPlaylistReadUnavailableReason(db, input, 'owner')).toBe('filter_unsupported');
    },
  );
});
