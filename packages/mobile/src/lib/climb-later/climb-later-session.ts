import { onlineManager, type InfiniteData, type QueryClient } from '@tanstack/react-query';
import { climbLaterToggled, type ClimbLaterSource } from '@boardsesh/analytics';
import { climbLaterStore, type ClimbLaterRef, type ClimbLaterSave } from '@boardsesh/climb-actions';
import {
  ADD_FAVORITE,
  REMOVE_FAVORITE,
  type AddFavoriteMutationResponse,
  type AddFavoriteMutationVariables,
  type RemoveFavoriteMutationResponse,
  type RemoveFavoriteMutationVariables,
} from '@boardsesh/graphql/operations/favorites';
import { TABLE_INVALIDATE_KEYS } from '@boardsesh/offline-sync';
import { removeClimbFromSmartList, restoreClimbToSmartList, smartListKeyPrefix } from '@boardsesh/playlists-react';
import { getDatabaseHandle } from '../../db';
import type { LocalClimbLaterListResponse } from '../../db/queries/get-climb-later-list-local';
import { addFavoriteLocal, removeFavoriteLocal, type FavoriteInput } from '../../hooks/favorite-offline-writes';
import { scheduleDrain } from '../../hooks/use-offline-mutations';
import { offlineWriteFetch } from '../../offline/offline-write-transport';
import { track } from '../analytics';
import { getHttpClient } from '../graphql/client';
import { resetClimbLaterClearState } from './climb-later-clear-state';
import { keepClimbLaterListInStep } from './climb-later-list-sync';
import { localClimbLaterQueryKey, myClimbLaterQueryKey } from './climb-later-query-keys';
import { refreshClimbLaterSearches } from './climb-later-search-refresh';

/**
 * Whose list the store holds, and how to write to it. `useClimbLaterLoader`
 * starts one per signed-in account, so a row's button needs no auth, flag or
 * query client of its own: it reads the store and calls `toggleClimbLater`.
 */
export type ClimbLaterSession = {
  userId: string;
  queryClient: QueryClient;
  /** Whether taps go through SQLite and the outbox. Off on Expo web. */
  offlineEnabled: () => boolean;
};

/**
 * A climb as it is on screen. The angle is kept with the save. The mirror is not: a
 * favourite, which is what a save is, has nowhere to put it.
 */
export type ClimbLaterTarget = ClimbLaterRef & { angle?: number | null; isMirror?: boolean | null };

/** Whether this climber is the one whose list the store holds. False for a climber nobody knows. */
export function isClimbLaterViewer(climberId: string | null | undefined): boolean {
  return climberId != null && climberId === activeSession?.userId;
}

/**
 * Why a button went back after a tap.
 *
 * - `failed`: the write was lost: no connection where there is no outbox, or a
 *   phone that could not write to its own database.
 * - `full`: no longer happens. Favourites have no limit.
 */
export type ClimbLaterFailure = 'full' | 'failed';

/** Told at most once per tap, after the button has gone back. */
export type OnClimbLaterFailure = (reason: ClimbLaterFailure) => void;

export type ClimbLaterTap = {
  action: 'added' | 'removed';
  /**
   * Settles once the tap is safe: in the outbox, or on the server where there is
   * none. False when the write failed and the button went back. Never rejects.
   */
  saved: Promise<boolean>;
};

let activeSession: ClimbLaterSession | null = null;

/** Who took a climb off, by the entry handed out for Undo. Its toast can outlive the account. */
const removedBy = new WeakMap<ClimbLaterSave, string>();

/** Returns the way out, which leaves nothing of the account behind. */
export function startClimbLaterSession(session: ClimbLaterSession): () => void {
  activeSession = session;
  resetClimbLaterClearState();
  climbLaterStore.reset();
  const stopListSync = keepClimbLaterListInStep(session.queryClient);
  return () => {
    stopListSync();
    if (activeSession === session) {
      activeSession = null;
      resetClimbLaterClearState();
      climbLaterStore.reset();
    }
  };
}

// Without the outbox nothing keeps two taps in order: a remove that overtook its
// save would leave the climb saved with an empty button. One line for the whole
// account, because a climb and its duplicates have different uuids and the remove
// may name another one than the save after it.
const networkWrites = new Map<string, Promise<void>>();

export function writeOverNetwork(session: ClimbLaterSession, request: () => Promise<unknown>): Promise<void> {
  const key = session.userId;
  const send = async () => {
    if (activeSession !== session) {
      throw new Error('Account changed before a Climb later write was sent');
    }
    await request();
  };
  const write = (networkWrites.get(key) ?? Promise.resolve()).then(send, send);
  networkWrites.set(key, write);
  const forget = () => {
    if (networkWrites.get(key) === write) {
      networkWrites.delete(key);
    }
  };
  void write.then(forget, forget);
  return write;
}

/** Resolves once every tap that went straight to the server has been answered. */
export function networkWritesDone({ userId }: ClimbLaterSession): Promise<void> {
  return (networkWrites.get(userId) ?? Promise.resolve()).catch(() => undefined);
}

/** The phone's database, when taps go through it and the outbox. */
export const outboxOf = (session: ClimbLaterSession) => (session.offlineEnabled() ? getDatabaseHandle() : null);

const favoriteOf = ({ boardType, climbUuid, angle }: ClimbLaterSave): FavoriteInput => ({
  boardName: boardType,
  climbUuid,
  // What a favourite stores for an angle nobody knew.
  angle: angle ?? 0,
});

async function writeSave(session: ClimbLaterSession, save: ClimbLaterSave): Promise<void> {
  const db = outboxOf(session);
  const { userId, queryClient } = session;
  if (db) {
    const { savedAt, canonicalUuid } = save;
    await addFavoriteLocal(db, favoriteOf(save), { userId, savedAt, canonicalUuid });
    refreshListFromPhone(session);
    scheduleDrain(db, queryClient, offlineWriteFetch);
    return;
  }
  await writeOverNetwork(session, () =>
    getHttpClient().request<AddFavoriteMutationResponse, AddFavoriteMutationVariables>(ADD_FAVORITE, {
      input: favoriteOf(save),
    }),
  );
  refreshList(session);
}

async function writeRemoval(
  session: ClimbLaterSession,
  [newest, ...older]: readonly [ClimbLaterSave, ...ClimbLaterSave[]],
): Promise<void> {
  const db = outboxOf(session);
  const { userId, queryClient } = session;
  if (db) {
    await removeFavoriteLocal(db, favoriteOf(newest), {
      userId,
      duplicateUuids: [newest, ...older].flatMap(({ climbUuid, canonicalUuid }) => [
        climbUuid,
        ...(canonicalUuid ? [canonicalUuid] : []),
      ]),
    });
    refreshListFromPhone(session);
    scheduleDrain(db, queryClient, offlineWriteFetch);
    return;
  }
  // One is enough here: the server takes every duplicate of the climb off with it.
  await writeOverNetwork(session, () =>
    getHttpClient().request<RemoveFavoriteMutationResponse, RemoveFavoriteMutationVariables>(REMOVE_FAVORITE, {
      input: favoriteOf(newest),
    }),
  );
  refreshList(session);
}

/**
 * Whether the climb was sent before is only in the logbook, so a new save is read
 * back once it is written. Not before its tap has settled: the store keeps what it
 * shows of a climb over a read that began while its tap was being written.
 */
function readSaveBack(session: ClimbLaterSession): void {
  const readKey = outboxOf(session) ? localClimbLaterQueryKey : myClimbLaterQueryKey;
  void session.queryClient.invalidateQueries({ queryKey: readKey(session.userId) });
}

/**
 * After a tap is in SQLite, where the list comes from with no signal, or when
 * its request failed. The pages already changed on screen, but the next one
 * would start a climb too far.
 *
 * Not when the server answered: it has not heard of the tap, so an Undo would
 * lose its row again until it was sent. The drainer refreshes the list then.
 *
 * The searches that show only Climb later change nothing by themselves on a tap,
 * and read a downloaded board from SQLite with a signal too, so they always go.
 */
function refreshListFromPhone({ queryClient }: ClimbLaterSession): void {
  refreshClimbLaterSearches(queryClient);
  const isFromPhone = queryClient
    .getQueriesData<InfiniteData<LocalClimbLaterListResponse['smartPlaylist']>>({
      queryKey: smartListKeyPrefix('CLIMB_LATER'),
    })
    // Only the phone's own answer has this count.
    .some(([, list]) => list?.pages.some((page) => page.notOnPhoneCount !== undefined));
  if (isFromPhone || !onlineManager.isOnline()) {
    void queryClient.invalidateQueries({ queryKey: smartListKeyPrefix('CLIMB_LATER') });
  }
}

/** A queued write does this from the drainer, once the server has it. */
export function refreshList({ queryClient }: ClimbLaterSession): void {
  for (const queryKey of TABLE_INVALIDATE_KEYS.user_favorites) {
    void queryClient.invalidateQueries({ queryKey });
  }
}

/** Shows the tap, writes it, and puts the button back when the write is lost. */
function writeTap(
  session: ClimbLaterSession,
  target: ClimbLaterRef,
  next: ClimbLaterSave | undefined,
  source: ClimbLaterSource,
  write: () => Promise<void>,
  onFailure?: OnClimbLaterFailure,
): ClimbLaterTap {
  const toggle = climbLaterStore.beginToggle(target, next);
  const action = next ? 'added' : 'removed';
  const event = climbLaterToggled({ action, source });
  track(event.name, event.properties);

  const settle = async (written: Promise<void>): Promise<boolean> => {
    try {
      await written;
      const isShown = toggle.settle(true);
      if (next && activeSession === session) {
        readSaveBack(session);
      }
      return isShown;
    } catch {
      // A lost local write has reported itself (interactive-write.ts), and a
      // network one is a lost connection.
      const isStillShown = toggle.settle(false);
      if (!isStillShown && activeSession === session) {
        onFailure?.('failed');
      }
      return isStillShown;
    }
  };
  return { action, saved: settle(write()) };
}

/** The session to write with, or null when signed out or the server has no Climb later. */
export function usableSession(): ClimbLaterSession | null {
  return climbLaterStore.getStatus() === 'unsupported' ? null : activeSession;
}

/**
 * Save this climb, or take it off when it is saved. The button flips before
 * this returns and the write follows. Which of the two it is comes from the
 * store at the moment of the tap, not from the last render, so a quick double
 * tap saves and removes.
 *
 * Null when there is nothing to do: signed out, or the server has no Climb
 * later. While the saves are still loading a tap saves, which is harmless on a
 * climb that turns out to be saved already.
 */
export function toggleClimbLater(
  target: ClimbLaterTarget,
  source: ClimbLaterSource,
  onFailure?: OnClimbLaterFailure,
): ClimbLaterTap | null {
  if (climbLaterStore.getSave(target)) {
    return takeOffClimbLater(target, source, onFailure)?.tap ?? null;
  }
  const session = usableSession();
  return session && writeSaveTap(session, newSave(target), source, onFailure);
}

/** With the link of a duplicate, which only the server can tell, when an earlier save of it had one. */
function newSave({ boardType, climbUuid, angle = null }: ClimbLaterTarget): ClimbLaterSave {
  const canonicalUuid = climbLaterStore.getCanonicalUuid({ boardType, climbUuid });
  return {
    boardType,
    climbUuid,
    angle,
    isMirror: false,
    savedAt: new Date().toISOString(),
    ...(canonicalUuid ? { canonicalUuid } : null),
  };
}

function writeSaveTap(
  session: ClimbLaterSession,
  save: ClimbLaterSave,
  source: ClimbLaterSource,
  onFailure?: OnClimbLaterFailure,
): ClimbLaterTap {
  return writeTap(session, save, save, source, () => writeSave(session, save), onFailure);
}

/**
 * Undo. Pass the very entry `takeOffClimbLater` returned as `removed`, not a
 * copy: it says whose it was, and it goes back with its angle and to its old place
 * on this phone's list. Once the server has made the row again the climb is at the
 * top: a favourite's time is the server's, and nobody can set it back.
 *
 * Null, and nothing changes, when Undo came too late: another account is signed
 * in, or the climb is saved again already.
 */
export function putOnClimbLater(
  save: ClimbLaterSave,
  source: ClimbLaterSource,
  onFailure?: OnClimbLaterFailure,
): ClimbLaterTap | null {
  const session = usableSession();
  const isTooLate = removedBy.get(save) !== session?.userId || climbLaterStore.getSave(save) !== undefined;
  if (!session || isTooLate) {
    return null;
  }
  return writeSaveTap(session, save, source, onFailure);
}

/**
 * Take a climb off, with every duplicate of it that is saved, for a row of the
 * list. Never saves it: the server can list a climb this phone has not heard of
 * yet, or knows under a duplicate's uuid. `removed`, the newest save, is what Undo
 * hands to `putOnClimbLater`.
 */
export function takeOffClimbLater(
  target: ClimbLaterTarget,
  source: ClimbLaterSource,
  onFailure?: OnClimbLaterFailure,
): { tap: ClimbLaterTap; removed: ClimbLaterSave } | null {
  const session = usableSession();
  if (!session) {
    return null;
  }
  const [known, ...older] = climbLaterStore.getSavesOf(target);
  const removed = known ?? newSave(target);
  removedBy.set(removed, session.userId);
  const tap = writeTap(
    session,
    removed,
    undefined,
    source,
    () => writeRemoval(session, [removed, ...older]),
    onFailure,
  );
  if (!known) {
    // The store has nothing to change, so nothing tells the list.
    const { queryClient } = session;
    removeClimbFromSmartList(queryClient, 'CLIMB_LATER', target.climbUuid);
    void tap.saved.then((isOff) => isOff || restoreClimbToSmartList(queryClient, 'CLIMB_LATER', target.climbUuid));
  }
  return { tap, removed };
}
