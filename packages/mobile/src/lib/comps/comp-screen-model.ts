import { useEffect, useMemo, useState } from 'react';
import type { CompLiveSnapshot } from '@boardsesh/graphql/operations';
import {
  buildCompScreenModel,
  type CompLiveSnapshot as CompScreenSnapshot,
  type CompScreenModel,
} from '@boardsesh/kiosk';

// The comp screens the web kiosk's TV shows, for the iPad wall display (#8971).
// `@boardsesh/kiosk` builds them; the app only hands it the snapshot and a
// server clock that moves on when a call runs out.

/** Lands the re-render just after a call's expiry rather than a hair before it. */
const CALL_EXPIRY_SLACK_MS = 50;

/**
 * The one place the app hands its snapshot to `@boardsesh/kiosk`. The app and
 * the web kiosk read the same `boardComp` query and stream, which select every
 * field of `CompLiveSnapshot` (`operations/comp-live.ts`). Only the declared
 * types differ: codegen marks nullable fields optional, while the kiosk types
 * the snapshot as it arrives on the wire, every selected field present and
 * null when empty.
 */
export function asCompScreenSnapshot(snapshot: CompLiveSnapshot): CompScreenSnapshot {
  return snapshot as unknown as CompScreenSnapshot;
}

/** The states the wall display gives the whole screen to: a category's start to the last results. */
export type WallDisplayCompModel = Exclude<CompScreenModel, { kind: 'lead_up' | 'doors_open' }>;

/** Before the first category starts, the wall display stays itself: the board is open. */
export function wallDisplayCompModel(model: CompScreenModel | null): WallDisplayCompModel | null {
  if (model === null || model.kind === 'lead_up' || model.kind === 'doors_open') {
    return null;
  }
  return model;
}

/**
 * The kiosk's screen model for a board's snapshot, on the server's clock. A
 * new snapshot reads the clock again, and a call clears itself after its six
 * seconds without waiting for the next snapshot.
 */
export function useCompScreenModel(snapshot: CompLiveSnapshot | null, serverNow: () => number): CompScreenModel | null {
  const [clock, setClock] = useState(serverNow);
  useEffect(() => {
    setClock(serverNow());
  }, [snapshot, serverNow]);
  const model = useMemo(
    () => buildCompScreenModel(snapshot ? asCompScreenSnapshot(snapshot) : null, clock),
    [snapshot, clock],
  );
  const callExpiresAt = model !== null && 'call' in model ? (model.call?.expiresAt ?? null) : null;
  useEffect(() => {
    if (callExpiresAt === null) {
      return undefined;
    }
    const timer = setTimeout(
      () => setClock(serverNow()),
      Math.max(0, callExpiresAt - serverNow()) + CALL_EXPIRY_SLACK_MS,
    );
    return () => clearTimeout(timer);
  }, [callExpiresAt, serverNow]);
  return model;
}
