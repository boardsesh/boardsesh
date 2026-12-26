import { and, eq, inArray, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import { randomUUID } from 'node:crypto';
import { userFavorites } from '../schema/app/favorites.js';
import { playlistClimbs, playlistOwnership, playlists } from '../schema/app/playlists.js';
import { moonboardListItemReceipts, moonboardListReceipts } from '../schema/app/moonboard-sync.js';
import { boardClimbs, boardClimbStats } from '../schema/boards/unified.js';
import { MoonBoardLogbookNeedsAttention } from './errors.js';
import {
  HOLDSETUP_TO_LAYOUT,
  resolveCatalogueAlias,
  SETUP_CONFIGURATION_ANGLES,
  terminalCanonicalUuid,
} from './identity.js';
import type { MoonBoardListImportResult, MoonList, MoonListItem } from './types.js';

type DrizzleDb = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

/** MoonBoard keeps a climber's favourites as a list with this reserved name. */
export const MOONBOARD_FAVOURITES_LIST_NAME = '_mn_favourites_hidden';
/** One row per list item; the companion worker refuses anything larger. */
export const MOONBOARD_MAX_LIST_ROWS = 20_000;
// Boardsesh's own playlist limits (PlaylistNameSchema / PlaylistDescriptionSchema in the backend).
const PLAYLIST_NAME_MAX = 100;
const PLAYLIST_DESCRIPTION_MAX = 500;
// Past these, a name or description is not something a climber typed.
const SOURCE_NAME_MAX = 1_000;
const SOURCE_DESCRIPTION_MAX = 10_000;
const WRITE_CHUNK = 1_000;
const READ_CHUNK = 5_000;

export type MoonListSnapshot = { count: number; lists: MoonList[] };

const isWholeNumber = (value: unknown, minimum: number): value is number =>
  Number.isSafeInteger(value) && (value as number) >= minimum;

/** Cut to `max` UTF-16 units without splitting a character, matching the backend's length check. */
function cutText(text: string, max: number): string {
  if (text.length <= max) {
    return text;
  }
  let cut = '';
  for (const character of text) {
    if (cut.length + character.length > max) {
      break;
    }
    cut += character;
  }
  return cut.trimEnd();
}

function chunks<Row>(rows: readonly Row[], size: number): Row[][] {
  const batches: Row[][] = [];
  for (let start = 0; start < rows.length; start += size) {
    batches.push(rows.slice(start, start + size));
  }
  return batches;
}

type ListDraft = Omit<MoonList, 'items'> & {
  sourceName: string;
  sourceDescription: string | null;
  isEmptyList: boolean;
  ordered: { order: number; itemNumber: number; item: MoonListItem }[];
};

/**
 * Accept only the known list envelope: one flat row per list item, an empty
 * list as one row with no problem, at most one favourites list. Anything else
 * holds the whole job, logbook included, before a row is written.
 */
export function normalizeMoonBoardLists(value: unknown): MoonListSnapshot {
  const envelope = value as { schemaVersion?: unknown; scope?: unknown; count?: unknown; response?: unknown } | null;
  const response = (typeof envelope === 'object' && envelope !== null ? envelope.response : undefined) as
    | { gyms?: unknown; lists?: unknown }
    | null
    | undefined;
  if (
    typeof envelope !== 'object' ||
    envelope === null ||
    Array.isArray(envelope) ||
    envelope.schemaVersion !== 1 ||
    envelope.scope !== 'authenticated_account_own_lists' ||
    !isWholeNumber(envelope.count, 0) ||
    envelope.count > MOONBOARD_MAX_LIST_ROWS ||
    typeof response !== 'object' ||
    response === null ||
    Array.isArray(response) ||
    Object.keys(response).sort().join(',') !== 'gyms,lists' ||
    !Array.isArray(response.gyms) ||
    !Array.isArray(response.lists) ||
    response.lists.length !== envelope.count
  ) {
    throw new MoonBoardLogbookNeedsAttention('List completeness is not established');
  }
  const count = envelope.count;

  const drafts = new Map<string, ListDraft>();
  const itemIds = new Set<string>();
  const itemKeys = new Set<string>();
  for (const row of response.lists as unknown[]) {
    if (typeof row !== 'object' || row === null || Array.isArray(row)) {
      throw new MoonBoardLogbookNeedsAttention('Invalid list record');
    }
    const record = row as Record<string, unknown>;
    const { listApiId, listItemApiId, itemApiId, setup, configuration, order, listType, listname, listDescription } =
      record;
    if (
      !isWholeNumber(listApiId, 1) ||
      !isWholeNumber(listItemApiId, 0) ||
      !isWholeNumber(itemApiId, 0) ||
      !isWholeNumber(setup, 0) ||
      !isWholeNumber(configuration, 0) ||
      !Number.isSafeInteger(order) ||
      // Type-checked only: the favourites list is known by its reserved name, and
      // the value an empty list's row carries is not known.
      !Number.isSafeInteger(listType) ||
      typeof listname !== 'string' ||
      !listname.trim() ||
      listname.length > SOURCE_NAME_MAX ||
      listname.includes('\u0000') ||
      !Object.hasOwn(record, 'listDescription') ||
      (listDescription !== null &&
        (typeof listDescription !== 'string' ||
          listDescription.length > SOURCE_DESCRIPTION_MAX ||
          listDescription.includes('\u0000')))
    ) {
      throw new MoonBoardLogbookNeedsAttention('Unfamiliar list identity, name or position');
    }
    const listId = String(listApiId);
    let draft = drafts.get(listId);
    if (!draft) {
      const description = listDescription === null ? '' : listDescription.trim();
      draft = {
        listId,
        name: cutText(listname.trim(), PLAYLIST_NAME_MAX),
        description: description ? cutText(description, PLAYLIST_DESCRIPTION_MAX) : null,
        isFavourites: listname === MOONBOARD_FAVOURITES_LIST_NAME,
        sourceName: listname,
        sourceDescription: listDescription,
        isEmptyList: false,
        ordered: [],
      };
      drafts.set(listId, draft);
    } else if (draft.sourceName !== listname || draft.sourceDescription !== listDescription) {
      throw new MoonBoardLogbookNeedsAttention('List details differ between its rows');
    }
    if (itemApiId === 0) {
      // An empty list arrives as one row that names no problem.
      if (setup !== 0 || configuration !== 0 || draft.isEmptyList || draft.ordered.length) {
        throw new MoonBoardLogbookNeedsAttention('Unfamiliar empty-list row');
      }
      draft.isEmptyList = true;
      continue;
    }
    if (draft.isEmptyList || listItemApiId === 0 || setup === 0 || configuration === 0) {
      throw new MoonBoardLogbookNeedsAttention('Unfamiliar list item identity');
    }
    const listItemId = String(listItemApiId);
    const itemKey = JSON.stringify([listId, itemApiId, configuration]);
    if (itemIds.has(listItemId) || itemKeys.has(itemKey)) {
      throw new MoonBoardLogbookNeedsAttention('Duplicate list item');
    }
    itemIds.add(listItemId);
    itemKeys.add(itemKey);
    draft.ordered.push({
      order: order as number,
      itemNumber: listItemApiId,
      item: { listItemId, problemId: itemApiId, setup, configuration },
    });
  }
  const parsedLists = [...drafts.values()];
  if (parsedLists.filter((draft) => draft.isFavourites).length > 1) {
    throw new MoonBoardLogbookNeedsAttention('More than one favourites list');
  }
  const lists = parsedLists
    .sort((left, right) => Number(left.listId) - Number(right.listId))
    .map(({ listId, name, description, isFavourites, ordered }) => ({
      listId,
      name,
      description,
      isFavourites,
      items: ordered
        .sort((left, right) => left.order - right.order || left.itemNumber - right.itemNumber)
        .map(({ item }) => item),
    }));
  return { count, lists };
}

type ResolvedItem = { item: MoonListItem; canonical: string; angle: number };

/**
 * Join items to climbs exactly as the logbook joins its rows: the problem id's
 * catalogue uuid, or for an older climb the alias for the configuration's
 * angle, followed through aliases to its canonical climb, which must exist on
 * the setup's layout with statistics at the configuration's angle.
 * Anything else is unmatched rather than a hold: a list is a set of bookmarks,
 * and one bookmark Boardsesh cannot place must not cost the climber their
 * logbook or the rest of their lists.
 */
async function resolveItems(
  db: DrizzleDb,
  items: readonly MoonListItem[],
  byAlias: ReadonlyMap<string, string>,
): Promise<Map<string, ResolvedItem>> {
  const candidates: (ResolvedItem & { layoutId: number })[] = [];
  for (const item of items) {
    const layoutId = HOLDSETUP_TO_LAYOUT[item.setup];
    const angle = SETUP_CONFIGURATION_ANGLES[item.setup]?.[item.configuration];
    const canonical = resolveCatalogueAlias({ id: item.problemId, angle }, byAlias)?.canonical;
    if (layoutId !== undefined && angle !== undefined && canonical) {
      candidates.push({ item, canonical, angle, layoutId });
    }
  }
  const placements = new Map<string, number>();
  for (const uuids of chunks([...new Set(candidates.map(({ canonical }) => canonical))], READ_CHUNK)) {
    const rows = await db
      .select({ uuid: boardClimbs.uuid, layoutId: boardClimbs.layoutId, angle: boardClimbStats.angle })
      .from(boardClimbs)
      .innerJoin(
        boardClimbStats,
        and(eq(boardClimbStats.boardType, boardClimbs.boardType), eq(boardClimbStats.climbUuid, boardClimbs.uuid)),
      )
      .where(and(eq(boardClimbs.boardType, 'moonboard'), inArray(boardClimbs.uuid, uuids)));
    for (const row of rows) {
      const placement = JSON.stringify([row.uuid, row.layoutId, row.angle]);
      placements.set(placement, (placements.get(placement) ?? 0) + 1);
    }
  }
  const resolved = new Map<string, ResolvedItem>();
  for (const { item, canonical, angle, layoutId } of candidates) {
    if (placements.get(JSON.stringify([canonical, layoutId, angle])) === 1) {
      resolved.set(item.listItemId, { item, canonical, angle });
    }
  }
  return resolved;
}

// Rows written here carry the statement's clock, not the transaction start: the
// logbook runs first in the same transaction, and offline sync only waits a
// fixed window for an old timestamp to become visible.
const writtenAt = () => sql`clock_timestamp()`;

/**
 * Bring favourites and lists over inside the logbook's transaction, under its
 * per-member import lock. Additive only: an existing favourite, playlist or
 * playlist climb is never changed, and anything the climber removed after an
 * earlier run stays removed, because every matched item leaves a receipt.
 */
export async function applyMoonBoardLists(
  db: DrizzleDb,
  userId: string,
  accountId: string,
  snapshot: MoonListSnapshot,
  byAlias: ReadonlyMap<string, string>,
): Promise<MoonBoardListImportResult> {
  const result: MoonBoardListImportResult = {
    count: snapshot.count,
    favouritesAdded: 0,
    playlistsCreated: 0,
    playlistItemsAdded: 0,
    unmatched: 0,
  };
  const received = new Set(
    (
      await db
        .select({ listItemId: moonboardListItemReceipts.listItemId })
        .from(moonboardListItemReceipts)
        .where(and(eq(moonboardListItemReceipts.userId, userId), eq(moonboardListItemReceipts.accountId, accountId)))
    ).map((receipt) => receipt.listItemId),
  );
  const listReceipts = new Map(
    (
      await db
        .select({ listId: moonboardListReceipts.listId, playlistUuid: moonboardListReceipts.playlistUuid })
        .from(moonboardListReceipts)
        .where(and(eq(moonboardListReceipts.userId, userId), eq(moonboardListReceipts.accountId, accountId)))
    ).map((receipt) => [receipt.listId, receipt.playlistUuid]),
  );
  const pending = snapshot.lists.flatMap((list) => list.items.filter((item) => !received.has(item.listItemId)));
  const resolved = await resolveItems(db, pending, byAlias);
  const canonicalOf = (uuid: string) => terminalCanonicalUuid(uuid, byAlias) ?? uuid;

  // Playlists an earlier run made that the climber still owns, with the climbs they hold now.
  // KEY SHARE holds them until commit, so a delete waits instead of failing the climb insert.
  type PlaylistState = { id: bigint; climbs: Set<string>; nextPosition: number; isNew: boolean };
  const playlistByListId = new Map<string, PlaylistState>();
  const receiptListIdByUuid = new Map([...listReceipts].map(([listId, uuid]) => [uuid, listId]));
  for (const uuids of chunks([...receiptListIdByUuid.keys()], READ_CHUNK)) {
    const owned = await db
      .select({ id: playlists.id, uuid: playlists.uuid })
      .from(playlists)
      .innerJoin(playlistOwnership, eq(playlistOwnership.playlistId, playlists.id))
      .where(
        and(inArray(playlists.uuid, uuids), eq(playlistOwnership.userId, userId), eq(playlistOwnership.role, 'owner')),
      )
      .for('key share', { of: playlists });
    for (const { id, uuid } of owned) {
      const listId = receiptListIdByUuid.get(uuid);
      if (listId) {
        playlistByListId.set(listId, { id, climbs: new Set(), nextPosition: 0, isNew: false });
      }
    }
  }
  const byId = new Map([...playlistByListId.values()].map((state) => [state.id, state]));
  for (const ids of chunks([...byId.keys()], READ_CHUNK)) {
    const climbs = await db
      .select({
        playlistId: playlistClimbs.playlistId,
        climbUuid: playlistClimbs.climbUuid,
        position: playlistClimbs.position,
      })
      .from(playlistClimbs)
      .where(inArray(playlistClimbs.playlistId, ids));
    for (const climb of climbs) {
      const state = byId.get(climb.playlistId);
      if (!state) {
        continue;
      }
      state.climbs.add(canonicalOf(climb.climbUuid));
      state.nextPosition = Math.max(state.nextPosition, climb.position + 1);
    }
  }

  // Every list without a receipt becomes a new private playlist, created in bulk.
  const newLists = snapshot.lists.filter((list) => !list.isFavourites && !listReceipts.has(list.listId));
  for (const batch of chunks(newLists, WRITE_CHUNK)) {
    // A fresh uuid per playlist; the receipt, not the uuid, is what a re-run finds.
    const listIdByUuid = new Map<string, string>(batch.map((list) => [randomUUID(), list.listId]));
    const created = await db
      .insert(playlists)
      .values(
        [...listIdByUuid.keys()].map((uuid, index) => ({
          uuid,
          boardType: 'moonboard',
          layoutId: null,
          name: batch[index].name,
          description: batch[index].description,
          isPublic: false,
          createdAt: writtenAt(),
          updatedAt: writtenAt(),
        })),
      )
      .returning({ id: playlists.id, uuid: playlists.uuid });
    await db.insert(playlistOwnership).values(created.map(({ id }) => ({ playlistId: id, userId, role: 'owner' })));
    await db
      .insert(moonboardListReceipts)
      .values([...listIdByUuid].map(([uuid, listId]) => ({ userId, accountId, listId, playlistUuid: uuid })));
    for (const { id, uuid } of created) {
      const listId = listIdByUuid.get(uuid);
      if (listId) {
        playlistByListId.set(listId, { id, climbs: new Set(), nextPosition: 0, isNew: true });
      }
    }
    result.playlistsCreated += created.length;
  }

  // A heart belongs to the climb, whatever angle or alias uuid it was saved under.
  const favourited = new Set(
    (
      await db
        .select({ climbUuid: userFavorites.climbUuid })
        .from(userFavorites)
        .where(eq(userFavorites.userId, userId))
    ).map((favourite) => canonicalOf(favourite.climbUuid)),
  );
  const itemReceipts: (typeof moonboardListItemReceipts.$inferInsert)[] = [];
  const newFavourites: (typeof userFavorites.$inferInsert)[] = [];
  const newPlaylistClimbs: (typeof playlistClimbs.$inferInsert)[] = [];
  const grownPlaylists = new Set<bigint>();

  for (const list of snapshot.lists) {
    const playlist = list.isFavourites ? undefined : playlistByListId.get(list.listId);
    // The climber deleted the playlist an earlier run made: leave it deleted.
    if (!list.isFavourites && !playlist) {
      continue;
    }
    for (const item of list.items) {
      if (received.has(item.listItemId)) {
        continue;
      }
      const match = resolved.get(item.listItemId);
      if (!match) {
        result.unmatched++;
        continue;
      }
      itemReceipts.push({
        userId,
        accountId,
        listItemId: item.listItemId,
        listId: list.listId,
        climbUuid: match.canonical,
        angle: match.angle,
      });
      if (!playlist) {
        if (favourited.has(match.canonical)) {
          continue;
        }
        favourited.add(match.canonical);
        newFavourites.push({
          userId,
          boardName: 'moonboard',
          climbUuid: match.canonical,
          angle: match.angle,
        });
      } else if (!playlist.climbs.has(match.canonical)) {
        playlist.climbs.add(match.canonical);
        newPlaylistClimbs.push({
          playlistId: playlist.id,
          climbUuid: match.canonical,
          angle: match.angle,
          position: playlist.nextPosition++,
        });
        if (!playlist.isNew) {
          grownPlaylists.add(playlist.id);
        }
      }
    }
  }

  for (const batch of chunks(newFavourites, WRITE_CHUNK)) {
    // No conflict target: the favourite key is moving from four columns to two.
    // Not under `lockSavedClimbs` either, the lock every save and removal of a
    // climber takes: held until this transaction ends, it would make each of their
    // taps wait for the whole import. As it is, a tap on a climb written here waits
    // for the commit, with that climber's other taps behind it. One at another
    // angle can land a second row for the climb; one removal takes both.
    const inserted = await db
      .insert(userFavorites)
      .values(batch.map((favourite) => ({ ...favourite, createdAt: writtenAt(), updatedAt: writtenAt() })))
      .onConflictDoNothing()
      .returning({ id: userFavorites.id });
    result.favouritesAdded += inserted.length;
  }
  for (const batch of chunks(newPlaylistClimbs, WRITE_CHUNK)) {
    const inserted = await db
      .insert(playlistClimbs)
      .values(batch.map((climb) => ({ ...climb, addedAt: writtenAt(), updatedAt: writtenAt() })))
      .onConflictDoNothing({ target: [playlistClimbs.playlistId, playlistClimbs.climbUuid] })
      .returning({ id: playlistClimbs.id });
    result.playlistItemsAdded += inserted.length;
  }
  // An earlier run's playlist that gained climbs re-syncs like any other edit.
  for (const ids of chunks([...grownPlaylists], WRITE_CHUNK)) {
    await db.update(playlists).set({ updatedAt: writtenAt() }).where(inArray(playlists.id, ids));
  }
  for (const batch of chunks(itemReceipts, WRITE_CHUNK)) {
    await db.insert(moonboardListItemReceipts).values(batch);
  }
  return result;
}
