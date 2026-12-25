import type { QueryClient } from '@tanstack/react-query';
import { climbLaterToggled, type ClimbLaterSource } from '@boardsesh/analytics';
import { climbLaterStore, type ClimbLaterRef, type ClimbLaterSave } from '@boardsesh/climb-actions';
import {
  ADD_CLIMB_LATER,
  REMOVE_CLIMB_LATER,
  type AddClimbLaterMutationResponse,
  type AddClimbLaterMutationVariables,
  type RemoveClimbLaterMutationResponse,
  type RemoveClimbLaterMutationVariables,
} from '@boardsesh/graphql/operations';
import { TABLE_INVALIDATE_KEYS } from '@boardsesh/offline-sync';
import { getDatabaseHandle } from '../../db';
import { addClimbLaterLocal, removeClimbLaterLocal } from '../../hooks/climb-later-offline-writes';
import { scheduleDrain } from '../../hooks/use-offline-mutations';
import { offlineWriteFetch } from '../../offline/offline-write-transport';
import { track } from '../analytics';
import { getHttpClient } from '../graphql/client';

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

export type ClimbLaterTap = {
  action: 'added' | 'removed';
  /** False when the write failed and the button went back. Never rejects. */
  saved: Promise<boolean>;
};

let activeSession: ClimbLaterSession | null = null;

/** Returns the way out, which leaves nothing of the account behind. */
export function startClimbLaterSession(session: ClimbLaterSession): () => void {
  activeSession = session;
  climbLaterStore.reset();
  return () => {
    if (activeSession === session) {
      activeSession = null;
      climbLaterStore.reset();
    }
  };
}

// Without the outbox nothing keeps two taps on one climb in order: a remove that
// overtook its save would leave the climb saved with an empty button.
const networkWrites = new Map<string, Promise<void>>();

function writeOverNetwork(
  session: ClimbLaterSession,
  target: ClimbLaterRef,
  request: () => Promise<unknown>,
): Promise<void> {
  const key = `${session.userId}:${target.boardType}:${target.climbUuid}`;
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

async function writeSave(session: ClimbLaterSession, save: ClimbLaterSave): Promise<void> {
  const db = getDatabaseHandle();
  if (session.offlineEnabled() && db) {
    await addClimbLaterLocal(db, session.userId, save);
    scheduleDrain(db, session.queryClient, offlineWriteFetch);
    return;
  }
  await writeOverNetwork(session, save, () =>
    getHttpClient().request<AddClimbLaterMutationResponse, AddClimbLaterMutationVariables>(ADD_CLIMB_LATER, {
      input: { ...save },
    }),
  );
  refreshList(session);
}

async function writeRemoval(session: ClimbLaterSession, save: ClimbLaterSave): Promise<void> {
  const db = getDatabaseHandle();
  if (session.offlineEnabled() && db) {
    await removeClimbLaterLocal(db, session.userId, save);
    scheduleDrain(db, session.queryClient, offlineWriteFetch);
    return;
  }
  const { boardType, climbUuid, savedAt } = save;
  await writeOverNetwork(session, save, () =>
    getHttpClient().request<RemoveClimbLaterMutationResponse, RemoveClimbLaterMutationVariables>(REMOVE_CLIMB_LATER, {
      input: { boardType, climbUuid, savedAt },
    }),
  );
  refreshList(session);
}

/** A queued write does this from the drainer, once the server has it. */
function refreshList({ queryClient }: ClimbLaterSession): void {
  for (const queryKey of TABLE_INVALIDATE_KEYS.user_climb_later) {
    void queryClient.invalidateQueries({ queryKey });
  }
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
export function toggleClimbLater(target: ClimbLaterTarget, source: ClimbLaterSource): ClimbLaterTap | null {
  const session = activeSession;
  if (!session || climbLaterStore.getStatus() === 'unsupported') {
    return null;
  }
  const { boardType, climbUuid, angle = null, isMirror } = target;
  const current = climbLaterStore.getSave(target);
  const next: ClimbLaterSave | undefined = current
    ? undefined
    : { boardType, climbUuid, angle, isMirror: isMirror ?? false, savedAt: new Date().toISOString() };
  const toggle = climbLaterStore.beginToggle(target, next);
  const action = next ? 'added' : 'removed';
  const event = climbLaterToggled({ action, source });
  track(event.name, event.properties);

  const settle = async (write: Promise<void>): Promise<boolean> => {
    try {
      await write;
      return toggle.settle(true);
    } catch {
      // A lost local write has reported itself (interactive-write.ts), and a
      // network one is a lost connection.
      return toggle.settle(false);
    }
  };
  if (next) {
    return { action, saved: settle(writeSave(session, next)) };
  }
  return { action, saved: settle(writeRemoval(session, current as ClimbLaterSave)) };
}
