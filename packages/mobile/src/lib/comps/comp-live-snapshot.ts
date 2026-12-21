import type { CompLiveSnapshot } from '@boardsesh/graphql/operations/comp-live';

/**
 * Whether `incoming` replaces `current`. Snapshots arrive on two paths (the
 * first query and the stream, or a control answer and the stream), so an older
 * one can land after a newer one. Order by the comp's `revision`, then by the
 * last score event's `lastSeq` (null counts as before any event), then by
 * `serverTime`, because a category or roster write moves neither number. An
 * equal snapshot replaces the current one, so a reconnect's fresh copy lands.
 */
export function isNewerSnapshot(current: CompLiveSnapshot | null, incoming: CompLiveSnapshot): boolean {
  if (!current || current.comp.uuid !== incoming.comp.uuid) {
    return true;
  }
  if (incoming.revision !== current.revision) {
    return incoming.revision > current.revision;
  }
  const incomingSeq = incoming.lastSeq ?? -1;
  const currentSeq = current.lastSeq ?? -1;
  if (incomingSeq !== currentSeq) {
    return incomingSeq > currentSeq;
  }
  const incomingMs = Date.parse(incoming.serverTime);
  const currentMs = Date.parse(current.serverTime);
  // A time that doesn't parse can't order anything; take the arriving copy.
  return Number.isNaN(incomingMs) || Number.isNaN(currentMs) || incomingMs >= currentMs;
}

/**
 * How far the server's clock runs ahead of this phone's, in milliseconds:
 * add it to `Date.now()` to read server time. Null when `serverTime` doesn't
 * parse. Ignores network latency, which is well under the second any comp
 * screen shows.
 */
export function serverClockOffsetMs(serverTime: string, receivedAtMs: number): number | null {
  const serverMs = Date.parse(serverTime);
  return Number.isNaN(serverMs) ? null : serverMs - receivedAtMs;
}

/** What the comp hooks keep per board or comp in the query cache. */
export type CompSnapshotEntry = {
  snapshot: CompLiveSnapshot | null;
  /** Add to `Date.now()` to read the server's clock. 0 until a snapshot parsed. */
  serverClockOffsetMs: number;
};

export const EMPTY_COMP_SNAPSHOT_ENTRY: CompSnapshotEntry = Object.freeze({ snapshot: null, serverClockOffsetMs: 0 });

/**
 * Folds an arriving snapshot into the cached entry: kept only when it is not
 * older than the one shown (`isNewerSnapshot`); the clock offset comes from
 * the snapshot that is kept. Returns `current` itself when nothing changes.
 */
export function mergeSnapshotEntry(
  current: CompSnapshotEntry | undefined,
  incoming: CompLiveSnapshot,
  receivedAtMs: number,
): CompSnapshotEntry {
  const base = current ?? EMPTY_COMP_SNAPSHOT_ENTRY;
  if (!isNewerSnapshot(base.snapshot, incoming)) {
    return base;
  }
  return {
    snapshot: incoming,
    serverClockOffsetMs: serverClockOffsetMs(incoming.serverTime, receivedAtMs) ?? base.serverClockOffsetMs,
  };
}
