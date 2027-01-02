// The single source of truth for the mobile user's **active board** — the one
// they picked from the boards tab, used by the BLE wrapper, the shared
// BoardProvider, the climb list, and the play drawer.
//
// Backed by AsyncStorage (`active-board-store`) so the choice survives a cold
// start. There is deliberately **no server-default fallback**: a user with no
// stored board has `null`, and the app routes them to the board picker rather
// than silently picking a board for them. Exposed through React Query so every
// reader updates reactively the instant the board switches.
//
// A preview is not a board. Climbs shows an account with no boards a read-only
// list of climbs from a popular setup (`NoBoardClimbsPreview`), and that list
// searches a config tuple without ever writing here. `null` still means "no
// board", and every reader that needs one (the play drawer, the queue, BLE,
// ticks) still sends the climber to the picker.
//
// The queryFn returns `UserBoard | null`.

import { useCallback, useRef, useSyncExternalStore } from 'react';
import { useIsBoardConfigVisible } from '../../hooks/use-board-visibility';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { UserBoard } from '@boardsesh/shared-schema';
import { getStoredActiveBoard, setStoredActiveBoard, clearStoredActiveBoard } from '../active-board-store';
import { getCurrentUserStorageOwner, type UserStorageOwner } from '../user-storage-owner';
import { authorizeActiveBoardProjection, currentActiveBoardProjection } from '../active-board-privacy';
import { getCredentialGeneration, subscribeToCredentialChanges } from '../privacy/privacy-cache';

import { ACTIVE_BOARD_QUERY_KEY } from './query-keys';

export { ACTIVE_BOARD_QUERY_KEY };

// Active-board writes can overlap even on one JS thread because persistence is
// async. Record each write *intent* synchronously, before its first await, and
// serialize the storage operations in intent order. That gives us two useful
// guarantees:
//
// 1. a stale self-heal fetch can see that the user has already started picking
//    another board even before React Query has rendered that new selection;
// 2. if an older storage write is already in progress, the newer user choice is
//    queued behind it and therefore remains the final persisted value.
let activeBoardWriteGeneration = 0;
let activeBoardWriteQueue: Promise<void> = Promise.resolve();
let activeBoardWritesPending = 0;
const activeBoardSelectionListeners = new Set<() => void>();

function subscribeToActiveBoardSelection(listener: () => void): () => void {
  activeBoardSelectionListeners.add(listener);
  return () => {
    activeBoardSelectionListeners.delete(listener);
  };
}

function notifyActiveBoardSelection(): void {
  for (const listener of activeBoardSelectionListeners) {
    listener();
  }
}

subscribeToCredentialChanges(() => {
  activeBoardWriteGeneration += 1;
  notifyActiveBoardSelection();
});

type ActiveBoardStorageWrite = () => Promise<void>;

export function getActiveBoardWriteGeneration(): number {
  return activeBoardWriteGeneration;
}

/** A board write is on its way to storage: a pick, a session join. What it writes is the newer choice. */
export function hasPendingActiveBoardWrites(): boolean {
  return activeBoardWritesPending > 0;
}

function beginActiveBoardWrite(): number {
  activeBoardWriteGeneration += 1;
  return activeBoardWriteGeneration;
}

function enqueueActiveBoardWrite(
  generation: number,
  writeStorage: ActiveBoardStorageWrite,
  commitCache: () => void,
  retireOnPrivacyChange = true,
  isStillCurrent: () => boolean = () => true,
): Promise<boolean> {
  const credentialGeneration = getCredentialGeneration();
  activeBoardWritesPending += 1;
  const operation = activeBoardWriteQueue
    .then(async () => {
      if (retireOnPrivacyChange && credentialGeneration !== getCredentialGeneration()) {
        return false;
      }
      // Always execute queued storage operations in intent order. In particular,
      // auth cleanup may target the previous user's scoped key and must not be
      // skipped merely because the next user already selected a board.
      await writeStorage();

      // A newer intent may have arrived while AsyncStorage was in flight. Its
      // write is queued next, so do not briefly roll the React Query cache back.
      if (
        generation !== activeBoardWriteGeneration ||
        credentialGeneration !== getCredentialGeneration() ||
        !isStillCurrent()
      ) {
        return false;
      }
      commitCache();
      return true;
    })
    .finally(() => {
      activeBoardWritesPending -= 1;
      // A failed or cancelled write can leave the query data untouched. Publish
      // the new generation so readers can authorize the still-selected board.
      if (activeBoardWritesPending === 0) {
        notifyActiveBoardSelection();
      }
    });

  // A failed write must not poison the queue for every later board selection.
  activeBoardWriteQueue = operation.then(
    () => undefined,
    () => undefined,
  );
  return operation;
}

function enqueueCurrentGenerationWrite(
  expectedGeneration: number,
  writeStorage: ActiveBoardStorageWrite,
  commitCache: () => void,
): Promise<boolean> {
  if (expectedGeneration !== activeBoardWriteGeneration) {
    return Promise.resolve(false);
  }

  // Claim the write synchronously. A user choice that starts after this point
  // receives a newer generation and is queued after the heal, so it still wins.
  const generation = beginActiveBoardWrite();
  return enqueueActiveBoardWrite(generation, writeStorage, commitCache);
}

/**
 * Auth transitions clear persisted board state outside React hooks. Route that
 * clear through the same queue so an older selection cannot finish afterward
 * and repopulate storage for the signed-out/next user.
 */
export async function clearStoredActiveBoardCoordinated(owner?: UserStorageOwner | null): Promise<void> {
  const generation = beginActiveBoardWrite();
  await enqueueActiveBoardWrite(
    generation,
    () => clearStoredActiveBoard(owner),
    () => {},
    false,
  );
}

/** Test-only reset; callers must invoke it only after pending writes settle. */
export function resetActiveBoardWriteCoordinatorForTests(): void {
  activeBoardWriteGeneration = 0;
  activeBoardWritesPending = 0;
  activeBoardWriteQueue = Promise.resolve();
}

/**
 * Read the active board from storage. Returns `null` when the user hasn't
 * picked one yet — callers surface the board picker rather than defaulting.
 */
export function useActiveBoard() {
  const queryClient = useQueryClient();
  const isBoardConfigVisible = useIsBoardConfigVisible();
  const selectionGeneration = useSyncExternalStore(
    subscribeToActiveBoardSelection,
    getActiveBoardWriteGeneration,
    getActiveBoardWriteGeneration,
  );
  const query = useQuery({
    queryKey: ACTIVE_BOARD_QUERY_KEY,
    queryFn: () => getStoredActiveBoard(),
    // Authorization is attached to the actual returned projection. Structural
    // sharing must not mint an untracked copy or retain withdrawn optional fields.
    structuralSharing: false,
    // This read and its bounded retries only touch local storage. A transient
    // disk failure must still recover when the phone has no connection.
    networkMode: 'always',
    // The stored board is authoritative until the user explicitly switches
    // (which calls setActiveBoard and updates the cache directly), so there's
    // no value in background refetching here.
    staleTime: Infinity,
  });
  const board = query.data ? currentActiveBoardProjection(query.data) : query.data;
  const isRolloutBlocked = board != null && !isBoardConfigVisible(board);
  const selectedQueryData = query.data;
  // A rerender while persistence is pending still displays the old board.
  // Bind hardware eligibility to the displayed query value and require
  // the serialized write lane to have settled before touching the wall.
  const isBoardSelectionCurrent = useCallback(
    () =>
      activeBoardWritesPending === 0 &&
      selectionGeneration === getActiveBoardWriteGeneration() &&
      selectedQueryData === queryClient.getQueryData(ACTIVE_BOARD_QUERY_KEY),
    [queryClient, selectedQueryData, selectionGeneration],
  );
  return { ...query, data: isRolloutBlocked ? null : board, isRolloutBlocked, isBoardSelectionCurrent };
}

/**
 * Returns what reads the active board this moment, for a caller that can't wait
 * for a render: `useActiveBoard`'s answer, a write that was just made included.
 */
export function useReadActiveBoard(): () => UserBoard | null {
  const isBoardConfigVisible = useIsBoardConfigVisible();
  const visibilityRef = useRef(isBoardConfigVisible);
  visibilityRef.current = isBoardConfigVisible;
  const queryClient = useQueryClient();
  return useCallback(() => {
    const cached = queryClient.getQueryData<UserBoard | null>(ACTIVE_BOARD_QUERY_KEY);
    const board = cached ? currentActiveBoardProjection(cached) : null;
    return board !== null && visibilityRef.current(board) ? board : null;
  }, [queryClient]);
}

/**
 * Returns a setter that records the user's board choice: persisted to storage
 * (survives relaunch) and written straight into the `['activeBoard']` cache so
 * every reader re-renders with the new board immediately, no refetch.
 */
export function useSetActiveBoard() {
  const isBoardConfigVisible = useIsBoardConfigVisible();
  const visibilityRef = useRef(isBoardConfigVisible);
  visibilityRef.current = isBoardConfigVisible;
  const queryClient = useQueryClient();
  const credentialGeneration = useSyncExternalStore(
    subscribeToCredentialChanges,
    getCredentialGeneration,
    getCredentialGeneration,
  );
  return useCallback(
    async (board: UserBoard, isOperationCurrent?: () => boolean): Promise<boolean> => {
      const isCurrent = () => visibilityRef.current(board) && (!isOperationCurrent || isOperationCurrent());
      if (credentialGeneration !== getCredentialGeneration() || !isCurrent()) {
        return false;
      }
      const generation = beginActiveBoardWrite();
      const owner = getCurrentUserStorageOwner();
      return enqueueActiveBoardWrite(
        generation,
        async () => {
          if (!isCurrent()) {
            return;
          }
          const previous = isOperationCurrent ? await getStoredActiveBoard(owner) : null;
          if (credentialGeneration !== getCredentialGeneration() || !isCurrent()) {
            return;
          }
          await setStoredActiveBoard(board, owner);
          // IndexedDB/AsyncStorage may have completed after a guarded
          // navigation was canceled. Repair it before the next queued intent.
          if (isOperationCurrent && credentialGeneration === getCredentialGeneration() && !isCurrent()) {
            if (previous) {
              await setStoredActiveBoard(previous, owner);
            } else {
              await clearStoredActiveBoard(owner);
            }
          }
        },
        () => {
          const cached = queryClient.setQueryData<UserBoard | null>(ACTIVE_BOARD_QUERY_KEY, board);
          if (cached) {
            authorizeActiveBoardProjection(cached);
          }
        },
        true,
        isCurrent,
      );
    },
    [queryClient, credentialGeneration],
  );
}

/**
 * Conditional setter used by tombstone self-healing. The generation is
 * captured before the network request; this refuses to write if any explicit
 * selection/clear started while that request was in flight.
 */
export function useSetActiveBoardIfCurrentGeneration() {
  const queryClient = useQueryClient();
  return useCallback(
    (expectedGeneration: number, board: UserBoard): Promise<boolean> => {
      const owner = getCurrentUserStorageOwner();
      return enqueueCurrentGenerationWrite(
        expectedGeneration,
        () => setStoredActiveBoard(board, owner),
        () => {
          const cached = queryClient.setQueryData<UserBoard | null>(ACTIVE_BOARD_QUERY_KEY, board);
          if (cached) {
            authorizeActiveBoardProjection(cached);
          }
        },
      );
    },
    [queryClient],
  );
}

/**
 * Returns a clearer that drops the active board: removed from storage and the
 * `['activeBoard']` cache set to `null`. Used when the active board is deleted
 * or unfollowed — the app's contract is "no active board → route to the picker"
 * (see this module's header), so we never auto-pick a replacement.
 */
export function useClearActiveBoard() {
  const queryClient = useQueryClient();
  return useCallback(async () => {
    const generation = beginActiveBoardWrite();
    const owner = getCurrentUserStorageOwner();
    await enqueueActiveBoardWrite(
      generation,
      () => clearStoredActiveBoard(owner),
      () => queryClient.setQueryData<UserBoard | null>(ACTIVE_BOARD_QUERY_KEY, null),
    );
  }, [queryClient]);
}

/** Conditional counterpart to `useClearActiveBoard` for stale-board healing. */
export function useClearActiveBoardIfCurrentGeneration() {
  const queryClient = useQueryClient();
  return useCallback(
    (expectedGeneration: number): Promise<boolean> => {
      const owner = getCurrentUserStorageOwner();
      return enqueueCurrentGenerationWrite(
        expectedGeneration,
        () => clearStoredActiveBoard(owner),
        () => queryClient.setQueryData<UserBoard | null>(ACTIVE_BOARD_QUERY_KEY, null),
      );
    },
    [queryClient],
  );
}
