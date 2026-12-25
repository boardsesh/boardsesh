import { onlineManager, type InfiniteData, type QueryClient } from '@tanstack/react-query';
import { climbLaterToggled, type ClimbLaterSource } from '@boardsesh/analytics';
import {
  climbLaterStore,
  savedAtOfRemoval,
  sendableSavedAt,
  type ClimbLaterRef,
  type ClimbLaterSave,
} from '@boardsesh/climb-actions';
import {
  ADD_CLIMB_LATER,
  CLEAR_CLIMB_LATER,
  REMOVE_CLIMB_LATER,
  type AddClimbLaterMutationResponse,
  type AddClimbLaterMutationVariables,
  type ClearClimbLaterMutationResponse,
  type ClearClimbLaterMutationVariables,
  type RemoveClimbLaterMutationResponse,
  type RemoveClimbLaterMutationVariables,
} from '@boardsesh/graphql/operations';
import { CLIMB_LATER_FULL, hasGraphqlErrorCode, isDraining, TABLE_INVALIDATE_KEYS } from '@boardsesh/offline-sync';
import {
  emptySmartList,
  removeClimbFromSmartList,
  restoreClimbToSmartList,
  smartListKeyPrefix,
} from '@boardsesh/playlists-react';
import { getDatabaseHandle } from '../../db';
import type { LocalClimbLaterListResponse } from '../../db/queries/get-climb-later-list-local';
import {
  addClimbLaterLocal,
  clearClimbLaterLocal,
  removeClimbLaterLocal,
} from '../../hooks/climb-later-offline-writes';
import { scheduleDrain } from '../../hooks/use-offline-mutations';
import { subscribeMutationDelivery } from '../../offline/mutation-delivery-store';
import { offlineWriteFetch } from '../../offline/offline-write-transport';
import { track } from '../analytics';
import { getHttpClient } from '../graphql/client';
import { getClimbLaterClearState, setClimbLaterClearState, type ClimbLaterClearState } from './climb-later-clear-state';
import { keepClimbLaterListInStep } from './climb-later-list-sync';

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

/** A climb as it is on screen: the angle and mirror are kept with the save. */
export type ClimbLaterTarget = ClimbLaterRef & { angle?: number | null; isMirror?: boolean | null };

/** Whether this climber is the one whose list the store holds. False for a climber nobody knows. */
export function isClimbLaterViewer(climberId: string | null | undefined): boolean {
  return climberId != null && climberId === activeSession?.userId;
}

/**
 * Why a button went back after a tap.
 *
 * - `full`: the list holds as many climbs as the server takes. Taking some off helps.
 * - `failed`: the write was lost: no connection where there is no outbox, or a
 *   phone that could not write to its own database.
 */
export type ClimbLaterFailure = 'full' | 'failed';

/**
 * Told at most once per tap, after the button has gone back. With the outbox,
 * `full` comes when the queue is sent: seconds later, or hours later for a save
 * made with no signal, when the screen may be long gone. Nobody is told when the
 * app was restarted or the account changed in between.
 */
export type OnClimbLaterFailure = (reason: ClimbLaterFailure) => void;

export type ClimbLaterTap = {
  action: 'added' | 'removed';
  /**
   * Settles once the tap is safe: in the outbox, or on the server where there is
   * none. False when the write failed and the button went back. Never rejects.
   * A full list is not known yet when the outbox has the save: use `onFailure`.
   */
  saved: Promise<boolean>;
};

/** `sendableSavedAt` leaves this out, so the server removes the climb whenever it was saved. */
const UNKNOWN_SAVED_AT = '1970-01-01T00:00:00.000Z';

let activeSession: ClimbLaterSession | null = null;

/** Who took a climb off, by the entry handed out for Undo. Its toast can outlive the account. */
const removedBy = new WeakMap<ClimbLaterSave, string>();

/**
 * Saves in the outbox that the server may still refuse, by the id of the queued
 * write. Not by climb: the answer to a first save can arrive after a second one.
 */
const queuedSaves = new Map<number, { save: ClimbLaterSave; onFailure?: OnClimbLaterFailure }>();

function onSaveDelivered(mutationId: number, refusedWith: string | undefined): void {
  const queued = queuedSaves.get(mutationId);
  queuedSaves.delete(mutationId);
  // The list is read again after a drain, but that is a request where SQLite
  // cannot answer yet. A climb sent meanwhile is off the list already, and one
  // saved again is another save.
  if (
    queued &&
    refusedWith === CLIMB_LATER_FULL &&
    climbLaterStore.getSave(queued.save)?.savedAt === queued.save.savedAt
  ) {
    climbLaterStore.beginToggle(queued.save, undefined).settle(true);
    queued.onFailure?.('full');
  }
}

/** Returns the way out, which leaves nothing of the account behind. */
export function startClimbLaterSession(session: ClimbLaterSession): () => void {
  activeSession = session;
  queuedSaves.clear();
  setClimbLaterClearState('idle');
  climbLaterStore.reset();
  const stopListSync = keepClimbLaterListInStep(session.queryClient);
  const stopDeliveries = subscribeMutationDelivery(({ tableName, mutationId, status, refusedWith }) => {
    if (tableName === 'user_climb_later' && status === 'acknowledged' && mutationId !== undefined) {
      onSaveDelivered(mutationId, refusedWith);
    }
  });
  return () => {
    stopDeliveries();
    stopListSync();
    if (activeSession === session) {
      activeSession = null;
      queuedSaves.clear();
      setClimbLaterClearState('idle');
      climbLaterStore.reset();
    }
  };
}

// Without the outbox nothing keeps two taps in order: a remove that overtook its
// save would leave the climb saved with an empty button. One line for the whole
// account, because a climb and its duplicates have different uuids and the remove
// may name another one than the save after it.
const networkWrites = new Map<string, Promise<void>>();

function writeOverNetwork(session: ClimbLaterSession, request: () => Promise<unknown>): Promise<void> {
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

async function writeSave(
  session: ClimbLaterSession,
  save: ClimbLaterSave,
  onFailure?: OnClimbLaterFailure,
): Promise<void> {
  const db = getDatabaseHandle();
  if (session.offlineEnabled() && db) {
    const mutationId = await addClimbLaterLocal(db, session.userId, save);
    // In time for a drain that is already running: it has a request to make first.
    if (mutationId !== undefined && activeSession === session) {
      queuedSaves.set(mutationId, { save, onFailure });
    }
    refreshListFromPhone(session);
    scheduleDrain(db, session.queryClient, offlineWriteFetch);
    return;
  }
  const { boardType, climbUuid, angle, isMirror, savedAt } = save;
  await writeOverNetwork(session, () =>
    getHttpClient().request<AddClimbLaterMutationResponse, AddClimbLaterMutationVariables>(ADD_CLIMB_LATER, {
      input: { boardType, climbUuid, angle, isMirror, savedAt: sendableSavedAt(savedAt) },
    }),
  );
  refreshList(session);
}

async function writeRemoval(
  session: ClimbLaterSession,
  saves: readonly [ClimbLaterSave, ...ClimbLaterSave[]],
): Promise<void> {
  const db = getDatabaseHandle();
  if (session.offlineEnabled() && db) {
    await removeClimbLaterLocal(db, session.userId, saves);
    refreshListFromPhone(session);
    scheduleDrain(db, session.queryClient, offlineWriteFetch);
    return;
  }
  // One is enough here: the server takes every duplicate of the climb off with it.
  const { boardType, climbUuid } = saves[0];
  await writeOverNetwork(session, () =>
    getHttpClient().request<RemoveClimbLaterMutationResponse, RemoveClimbLaterMutationVariables>(REMOVE_CLIMB_LATER, {
      input: { boardType, climbUuid, savedAt: savedAtOfRemoval(saves) },
    }),
  );
  refreshList(session);
}

/**
 * After a tap is in SQLite, where the list comes from with no signal, or when
 * its request failed. The pages already changed on screen, but the next one
 * would start a climb too far.
 *
 * Not when the server answered: it has not heard of the tap, so an Undo would
 * lose its row again until it was sent. The drainer refreshes the list then.
 */
function refreshListFromPhone({ queryClient }: ClimbLaterSession): void {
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
function refreshList({ queryClient }: ClimbLaterSession): void {
  for (const queryKey of TABLE_INVALIDATE_KEYS.user_climb_later) {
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
      return toggle.settle(true);
    } catch (error) {
      // A lost local write has reported itself (interactive-write.ts), and a
      // network one is a lost connection or a full list.
      const isStillShown = toggle.settle(false);
      if (!isStillShown && activeSession === session) {
        onFailure?.(hasGraphqlErrorCode(error, CLIMB_LATER_FULL) ? 'full' : 'failed');
      }
      return isStillShown;
    }
  };
  return { action, saved: settle(write()) };
}

/** The session to write with, or null when signed out or the server has no Climb later. */
function usableSession(): ClimbLaterSession | null {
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
  const { boardType, climbUuid, angle = null, isMirror } = target;
  if (climbLaterStore.getSave(target)) {
    return takeOffClimbLater(target, source, onFailure)?.tap ?? null;
  }
  const session = usableSession();
  const save = { boardType, climbUuid, angle, isMirror: isMirror ?? false, savedAt: new Date().toISOString() };
  return session && writeSaveTap(session, save, source, onFailure);
}

function writeSaveTap(
  session: ClimbLaterSession,
  save: ClimbLaterSave,
  source: ClimbLaterSource,
  onFailure?: OnClimbLaterFailure,
): ClimbLaterTap {
  return writeTap(session, save, save, source, () => writeSave(session, save, onFailure), onFailure);
}

/**
 * Undo. Pass the very entry `takeOffClimbLater` returned as `removed`, not a
 * copy: it goes back with its angle, mirror and time, so to its old place on the
 * list, and it says whose it was.
 *
 * Null, and nothing changes, when Undo came too late: another account is signed
 * in, the climb is saved again and this would put the older save over it, or
 * Clear list is running, which would take the climb off again for its old time.
 */
export function putOnClimbLater(
  save: ClimbLaterSave,
  source: ClimbLaterSource,
  onFailure?: OnClimbLaterFailure,
): ClimbLaterTap | null {
  const session = usableSession();
  const isTooLate = removedBy.get(save) !== session?.userId || climbLaterStore.getSave(save) !== undefined;
  if (!session || isTooLate || getClimbLaterClearState() === 'running') {
    return null;
  }
  return writeSaveTap(session, save, source, onFailure);
}

/**
 * Take a climb off, with every duplicate of it that is saved, for a row of the
 * list. Never saves it: the server can list a climb this phone has not heard of
 * yet, or knows under a duplicate's uuid. Such a removal names no time, and the
 * server takes off every duplicate. `removed`, the newest save, is what Undo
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
  const { boardType, climbUuid, angle = null, isMirror } = target;
  const removed = known ?? {
    boardType,
    climbUuid,
    angle,
    isMirror: isMirror ?? false,
    savedAt: new Date().toISOString(),
  };
  removedBy.set(removed, session.userId);
  const named = known ?? { ...removed, savedAt: UNKNOWN_SAVED_AT };
  const tap = writeTap(session, removed, undefined, source, () => writeRemoval(session, [named, ...older]), onFailure);
  if (!known) {
    // The store has nothing to change, so nothing tells the list.
    const { queryClient } = session;
    removeClimbFromSmartList(queryClient, 'CLIMB_LATER', climbUuid);
    void tap.saved.then((isOff) => isOff || restoreClimbToSmartList(queryClient, 'CLIMB_LATER', climbUuid));
  }
  return { tap, removed };
}

/** How long Clear list waits for writes that are being sent, before it says that some may come back. */
export const CLEAR_WAIT_LIMIT_MS = 15_000;
const CLEAR_POLL_MS = 100;

/** Waits until no drain is running. False when one still is after the limit. */
async function waitForSendsToEnd(session: ClimbLaterSession): Promise<boolean> {
  const deadline = Date.now() + CLEAR_WAIT_LIMIT_MS;
  while (isDraining() && activeSession === session) {
    if (Date.now() >= deadline) {
      return false;
    }
    await new Promise((resolve) => setTimeout(resolve, CLEAR_POLL_MS));
  }
  return true;
}

/**
 * - `cleared`: the server and this phone hold nothing saved up to the clear.
 * - `unfinished`: the server cleared once, but a save may have reached it since.
 * - `abandoned`: another account is signed in now, so there is nothing to tell.
 */
export type ClimbLaterClearOutcome = 'cleared' | 'unfinished' | 'abandoned';

/**
 * Clear list: everything saved up to now, on every board, the climbs sent since
 * included. Online only, and the server goes first, so a refused clear leaves
 * the phone as it was and rejects. After an `unfinished` one, clear again.
 *
 * A running drain reads ten writes at a time and goes on sending those it has
 * read, also once they are off this phone. So when saves were waiting, this
 * waits for the drain to end and then clears the server once more, up to the
 * same time.
 */
export async function clearClimbLater(): Promise<ClimbLaterClearOutcome> {
  const session = usableSession();
  if (!session) {
    throw new Error('Nobody is signed in to clear Climb later for');
  }
  // The newest save too: another phone's clock can be ahead of this one's.
  const now = new Date().toISOString();
  const newestSave = climbLaterStore.getSaves()[0]?.savedAt ?? now;
  const savedBefore = newestSave > now ? newestSave : now;
  // Behind the taps that go straight to the server: a save that arrived after the clear would stay.
  const clearOnServer = () =>
    writeOverNetwork(session, () =>
      getHttpClient().request<ClearClimbLaterMutationResponse, ClearClimbLaterMutationVariables>(CLEAR_CLIMB_LATER, {
        savedBefore,
      }),
    );
  // The drain the last clear did not wait out can still be running, and its saves are off this phone.
  const wasUnfinished = getClimbLaterClearState() === 'unfinished';
  let wasSaveSent = false;
  const stopWatching = subscribeMutationDelivery(({ tableName, operation, status, refusedWith }) => {
    if (tableName === 'user_climb_later' && operation === 'create' && status === 'acknowledged' && !refusedWith) {
      wasSaveSent = true;
    }
  });
  /** What can bring a save back after the first clear. False when it still can. */
  const clearWhatCameSince = async (): Promise<boolean> => {
    const db = getDatabaseHandle();
    if (!session.offlineEnabled() || !db) {
      return true;
    }
    const wereSavesWaiting = await clearClimbLaterLocal(db, session.userId, savedBefore);
    const canStillBeSent = wereSavesWaiting || wasUnfinished;
    if (!canStillBeSent && !wasSaveSent) {
      return true;
    }
    const didSendsEnd = !canStillBeSent || (await waitForSendsToEnd(session));
    await clearOnServer();
    return didSendsEnd;
  };
  // A try that fails leaves an unfinished clear unfinished: its drain can still be running.
  let nextState: ClimbLaterClearState = wasUnfinished ? 'unfinished' : 'idle';
  setClimbLaterClearState('running');
  try {
    await clearOnServer();
    if (activeSession === session) {
      // It cleared once already, so "it did not clear" would be untrue from here on.
      nextState = (await clearWhatCameSince().catch(() => false)) ? 'idle' : 'unfinished';
    }
    if (activeSession !== session) {
      return 'abandoned';
    }
    emptySmartList(session.queryClient, 'CLIMB_LATER');
    return nextState === 'idle' ? 'cleared' : 'unfinished';
  } finally {
    stopWatching();
    // After a failure too: the server can have cleared before its answer was lost.
    if (activeSession === session) {
      setClimbLaterClearState(nextState);
      refreshList(session);
      void session.queryClient.invalidateQueries({ queryKey: ['myClimbLater'] });
    }
  }
}
