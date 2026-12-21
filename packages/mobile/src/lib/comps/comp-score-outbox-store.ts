import { useSyncExternalStore } from 'react';
import { createMMKV } from 'react-native-mmkv';
import { randomUUID } from 'expo-crypto';
import { hasGraphqlErrorCode, isPermanentRejection } from '@boardsesh/offline-sync/error-classification';
import {
  RECORD_COMP_SCORE_EVENTS,
  type CompLiveSnapshot,
  type RecordCompScoreEventsMutationResponse,
  type RecordCompScoreEventsMutationVariables,
} from '@boardsesh/graphql/operations';
import { getHttpClient } from '../graphql/client';
import { emptyOutbox, type CompOutboxState, type CompTap, type CompTapKind } from './comp-score-outbox';
import { createCompScoreOutbox, type CompOutboxIO, type CompScoreOutbox } from './comp-score-outbox-runner';

// The app's one score outbox (epic #8916, slice 6). Taps are saved in their own
// MMKV instance, one key per account, never in SecureStore: they are score
// events, not credentials, and a judge can make hundreds in an evening.
// `CompRuntime` points it at the signed-in account and connects the snapshot
// it captures and receives to the query cache (`use-comp-outbox-runtime.ts`).

type OutboxStorage = Pick<ReturnType<typeof createMMKV>, 'getString' | 'set'>;

const STORAGE_ID = 'boardsesh-comp-score-outbox-v1';

let storage: OutboxStorage | null | undefined;

function getStorage(): OutboxStorage | null {
  if (storage === undefined) {
    try {
      storage = createMMKV({ id: STORAGE_ID });
    } catch {
      // No native storage (a test, a broken install): taps live for this run only.
      storage = null;
    }
  }
  return storage;
}

const storageKey = (ownerId: string) => `outbox:${ownerId}`;

/** What the runtime connects: where the snapshot before a send comes from and where answers go. */
export type CompOutboxSnapshotBridge = {
  read: (compUuid: string) => CompLiveSnapshot | null;
  write: (compUuid: string, snapshot: CompLiveSnapshot, receivedAtMs: number) => void;
};

let bridge: CompOutboxSnapshotBridge | null = null;

/** Called by the runtime; null when it unmounts. */
export function setCompOutboxSnapshotBridge(next: CompOutboxSnapshotBridge | null): void {
  bridge = next;
}

/**
 * `refused` only for a verdict on the request itself: bad input, a judge no
 * longer on the comp (the server answers "Comp not found" then), a cancelled
 * comp, or comps switched off. Everything else, the network and a server that will answer
 * later included, is retried.
 */
export function classifyCompScoreError(error: unknown): 'retry' | 'refused' {
  if (isPermanentRejection(error)) {
    return 'refused';
  }
  // NOT_FOUND: no longer staff on the comp. CONFLICT: the comp was
  // cancelled. FEATURE_DISABLED: comps are switched off.
  const refusals = ['NOT_FOUND', 'CONFLICT', 'FEATURE_DISABLED'];
  return refusals.some((code) => hasGraphqlErrorCode(error, code)) ? 'refused' : 'retry';
}

const io: CompOutboxIO<CompLiveSnapshot> = {
  load: (ownerId) => {
    try {
      return getStorage()?.getString(storageKey(ownerId)) ?? null;
    } catch {
      return null;
    }
  },
  save: (ownerId, text) => {
    try {
      getStorage()?.set(storageKey(ownerId), text);
    } catch {
      // A full disk keeps the taps in memory for this run; nothing else to do.
    }
  },
  keepUnreadable: (ownerId, text) => {
    try {
      const store = getStorage();
      const key = `${storageKey(ownerId)}:unreadable`;
      if (store && !store.getString(key)) {
        store.set(key, text);
      }
    } catch {
      // Nowhere to keep it; the next tap saves over it.
    }
  },
  send: async (categoryUuid, taps) => {
    const variables: RecordCompScoreEventsMutationVariables = {
      categoryUuid,
      events: taps.map((tap) => ({
        id: tap.id,
        kind: tap.kind,
        entrantUuid: tap.entrantUuid,
        rungUuid: tap.rungUuid,
        targetEventId: tap.targetEventId,
      })),
    };
    const response = await getHttpClient().request<RecordCompScoreEventsMutationResponse>(
      RECORD_COMP_SCORE_EVENTS,
      variables,
    );
    const { results, snapshot } = response.recordCompScoreEvents;
    return {
      results: results.map((result) => ({
        id: result.id,
        accepted: result.accepted,
        seq: result.seq ?? null,
        reason: result.reason ?? null,
      })),
      snapshot: snapshot ?? null,
    };
  },
  classify: classifyCompScoreError,
  captureBase: (compUuid) => bridge?.read(compUuid) ?? null,
  onSnapshot: (compUuid, snapshot, receivedAtMs) => bridge?.write(compUuid, snapshot, receivedAtMs),
  now: () => Date.now(),
  setTimer: (run, ms) => setTimeout(run, ms),
  clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export const compScoreOutbox: CompScoreOutbox<CompLiveSnapshot> = createCompScoreOutbox(io);

/** A tap ready for the outbox, with a fresh id. */
export function makeCompTap(input: {
  compUuid: string;
  categoryUuid: string;
  kind: CompTapKind;
  entrantUuid?: string | null;
  rungUuid?: string | null;
  targetEventId?: string | null;
}): CompTap {
  return {
    id: randomUUID(),
    compUuid: input.compUuid,
    categoryUuid: input.categoryUuid,
    kind: input.kind,
    entrantUuid: input.entrantUuid ?? null,
    rungUuid: input.rungUuid ?? null,
    targetEventId: input.targetEventId ?? null,
    tappedAt: Date.now(),
    firstSentAt: null,
  };
}

const EMPTY: CompOutboxState<CompLiveSnapshot> = emptyOutbox();
const getServerState = () => EMPTY;

/** The outbox as it is now; re-renders on every change. */
export function useCompOutboxState(): CompOutboxState<CompLiveSnapshot> {
  return useSyncExternalStore(compScoreOutbox.subscribe, compScoreOutbox.getState, getServerState);
}

/** How many taps wait to send, for every comp: for the sign-out question, outside React. */
export function compTapsWaitingCount(): number {
  return compScoreOutbox.getState().waiting.length;
}

/** For tests: swap the storage handle. */
export function resetCompOutboxStorageForTests(testStorage?: OutboxStorage | null): void {
  storage = testStorage;
}
