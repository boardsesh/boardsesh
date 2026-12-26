import type { OfflineDatabase } from '@boardsesh/offline-sync';
import { withdrawnClimbTombstoneSql } from '@boardsesh/offline-sync/withdrawn-climb';
import { newestPerClimb, type ClimbLaterSave } from '@boardsesh/climb-actions';
import type {
  GetPlaylistSettersQueryResponse,
  GetSmartPlaylistInput,
  GetSmartPlaylistQueryResponse,
  PlaylistSettersInput,
} from '@boardsesh/graphql/operations/playlists';
import { readClimbLaterLocal } from './get-climb-later-local';
import {
  readMemberClimbsLocal,
  readMemberSettersLocal,
  unsupportedFilterReason,
  withOwner,
  type MemberListInput,
  type SqlFragment,
} from './climb-list-members-local';

/**
 * The answer from this phone. The server never sends `notOnPhoneCount`: how many
 * saved climbs are left out because the phone has no copy of them, mostly on
 * boards that are not downloaded. The rest of the list still shows.
 */
export type LocalClimbLaterListResponse = {
  smartPlaylist: GetSmartPlaylistQueryResponse['smartPlaylist'] & { notOnPhoneCount?: number };
};

/** `LIKED_CLIMBS` is the list's name from before it was called Climb later. */
const isClimbLaterType = (type: string | null | undefined) => type === 'CLIMB_LATER' || type === 'LIKED_CLIMBS';

/** The list is the climber's own. Anybody else's is not on this phone, and the server answers for it. */
const isOwnList = (input: { userId?: string }, viewerId: string) => !input.userId || input.userId === viewerId;

/**
 * The saves as the member rows of a list, in the order given. They come in
 * as one JSON value, so a list of 5,000 is one bind.
 *
 * What the server's `climbLaterViewSource` does: a climb on the active board's
 * type is read at the wall's angle, any other at the angle it was saved at.
 */
function climbLaterMembers(
  saves: readonly ClimbLaterSave[],
  input: Pick<GetSmartPlaylistInput, 'boardName' | 'activeBoardName' | 'activeAngle'>,
  viewerId: string,
): SqlFragment {
  const rows = saves
    .filter((save) => !input.boardName || save.boardType === input.boardName)
    .map((save) => [save.boardType, save.canonicalUuid ?? save.climbUuid, save.angle, save.savedAt]);
  const readsWallAngle = input.activeBoardName != null && input.activeAngle != null;
  return {
    sql: `WITH saved AS (
      SELECT CAST(key AS INTEGER) AS position, json_extract(value, '$[0]') AS board_type,
        json_extract(value, '$[1]') AS climb_uuid, json_extract(value, '$[2]') AS angle,
        json_extract(value, '$[3]') AS saved_at
      FROM json_each(?)
    ), playlist_members AS (
      SELECT c.*, saved.position, saved.saved_at AS playlist_added_at, saved.angle AS playlist_angle,
        ${readsWallAngle ? 'CASE WHEN c.board_type = ? THEN ? ELSE saved.angle END' : 'saved.angle'} AS preferred_angle
      FROM saved JOIN board_climbs c ON c.uuid = saved.climb_uuid AND c.board_type = saved.board_type
      WHERE (${withdrawnClimbTombstoneSql('c.')}) IS NOT TRUE AND (COALESCE(c.is_draft, 0) = 0 OR c.user_id = ?
        OR (c.board_type = 'spray' AND EXISTS (SELECT 1 FROM spray_walls wall WHERE wall.layout_id = c.layout_id)))
    )`,
    binds: [
      JSON.stringify(rows),
      ...(readsWallAngle ? [input.activeBoardName ?? null, input.activeAngle ?? null] : []),
      viewerId,
    ],
  };
}

async function countNotOnPhone(db: OfflineDatabase, saves: readonly ClimbLaterSave[]): Promise<number> {
  const rows = saves.map((save) => [save.boardType, save.canonicalUuid ?? save.climbUuid]);
  const missing = await db.getFirstAsync<{ total: number }>(
    `SELECT COUNT(*) AS total FROM json_each(?) saved WHERE NOT EXISTS (
       SELECT 1 FROM board_climbs c
       WHERE c.uuid = json_extract(saved.value, '$[1]') AND c.board_type = json_extract(saved.value, '$[0]'))`,
    [JSON.stringify(rows)],
  );
  return Number(missing?.total ?? 0);
}

/** One page of Climb later from this phone, or null when it cannot answer (`readClimbLaterLocal`). */
export async function getClimbLaterListLocal(
  db: OfflineDatabase,
  input: GetSmartPlaylistInput,
  viewerId: string,
): Promise<LocalClimbLaterListResponse | null> {
  if (!isClimbLaterType(input.type) || !isOwnList(input, viewerId)) {
    return null;
  }
  // As on the server, `boardName` narrows the list to a board type; the active
  // board only decides angles and "Fits my board".
  const { view, page = 0, pageSize, activeBoardName, activeAngle, activeLayoutId, activeSizeId, activeSetIds } = input;
  const members: MemberListInput = {
    page,
    pageSize,
    view,
    activeBoardName,
    activeAngle,
    activeLayoutId,
    activeSizeId,
    activeSetIds,
  };
  return withOwner(db, viewerId, async () => {
    if (await unsupportedFilterReason(db, members)) {
      return null;
    }
    const saved = await readClimbLaterLocal(db, viewerId);
    if (!saved) {
      return null;
    }
    const saves = newestPerClimb(saved);
    const base = climbLaterMembers(saves, { ...members, boardName: input.boardName }, viewerId);
    const { climbs, totalCount, unfilteredCount, hasMore } = await readMemberClimbsLocal(db, base, members, viewerId);
    const notOnPhoneCount = page === 0 && !input.boardName ? await countNotOnPhone(db, saves) : 0;
    return {
      smartPlaylist: {
        meta: {
          type: input.type,
          userId: viewerId,
          // The phone keeps no profile, and the screen does not name the owner of a private list.
          userName: '',
          userAvatar: null,
          climbCount: unfilteredCount ?? totalCount,
        },
        climbs,
        totalCount,
        unfilteredCount: unfilteredCount ?? null,
        hasMore,
        notOnPhoneCount,
      },
    };
  });
}

/**
 * These saves' climbs, for the Home shelf, in the order given: angles and grades
 * as on the list. The caller holds the saves already, so they are not read
 * again. Climbs this phone has no copy of are left out. Null when it cannot
 * answer for this climber.
 */
export function getSavedClimbsLocal(
  db: OfflineDatabase,
  saves: readonly ClimbLaterSave[],
  activeBoard:
    | Pick<MemberListInput, 'activeBoardName' | 'activeAngle' | 'activeLayoutId' | 'activeSizeId' | 'activeSetIds'>
    | undefined,
  viewerId: string,
): Promise<LocalClimbLaterListResponse['smartPlaylist']['climbs'] | null> {
  return withOwner(db, viewerId, async () => {
    const base = climbLaterMembers(saves, activeBoard ?? {}, viewerId);
    const page = await readMemberClimbsLocal(db, base, { ...activeBoard, pageSize: saves.length }, viewerId);
    return page.climbs;
  });
}

/** The setters on the list, for the filter sheet. Null when the phone cannot answer. */
export async function getClimbLaterSettersLocal(
  db: OfflineDatabase,
  input: PlaylistSettersInput,
  viewerId: string,
): Promise<GetPlaylistSettersQueryResponse | null> {
  if (!isClimbLaterType(input.smartType) || !isOwnList(input, viewerId)) {
    return null;
  }
  return withOwner(db, viewerId, async () => {
    const saved = await readClimbLaterLocal(db, viewerId);
    if (!saved) {
      return null;
    }
    const base = climbLaterMembers(newestPerClimb(saved), { boardName: input.boardName }, viewerId);
    return { playlistSetters: await readMemberSettersLocal(db, base, input.search) };
  });
}
