// The device picker of a connect that may not scan: what Android wants first,
// and what the picker does about it (ScanAccessPanel).
//
// One at a time, kept outside React because its two ends never meet there: an
// adapter opens it mid-connect, and the picker sheet, hosted at the root or
// inside a route, reads it. It lives exactly as long as that connect has
// neither a device nor a scan.

import { useSyncExternalStore } from 'react';
import type { AndroidScanBlock } from './android-scan-access';
import type { SystemListTarget } from './android-system-list';
import type { DiscoveredDevice } from './types';

export type ScanAccessSession = {
  target: SystemListTarget;
  /** What kept the connect from scanning when it began. */
  block: AndroidScanBlock;
  /** The remembered box did not answer: open Android's list without another tap. */
  opensSystemList: boolean;
  /** The climber picked this in Android's list. It joins the picker's own list first, then counts as a tap there. */
  onPicked: (device: DiscoveredDevice) => void;
  /** Scanning is allowed after all: scan into the same picker. */
  onAccess: () => void;
};

let session: ScanAccessSession | null = null;
const listeners = new Set<() => void>();

function publish(next: ScanAccessSession | null): void {
  session = next;
  for (const listener of listeners) {
    listener();
  }
}

/** Show `next` in the open picker. Returns how to end it, which is a no-op once another took its place. */
export function openScanAccessSession(next: ScanAccessSession): () => void {
  publish(next);
  return () => {
    if (session === next) {
      publish(null);
    }
  };
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function readScanAccessSession(): ScanAccessSession | null {
  return session;
}

/** The session of the connect whose picker is open, or null while it scans as usual. */
export function useScanAccessSession(): ScanAccessSession | null {
  return useSyncExternalStore(subscribe, readScanAccessSession, readScanAccessSession);
}
