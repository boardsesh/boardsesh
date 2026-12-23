'use client';

import { useEffect, useSyncExternalStore } from 'react';
import { browserSessionGuard } from '@/app/lib/auth/session-guard';
import {
  readGymFinderRecents,
  withRecent,
  writeGymFinderRecents,
  type GymFinderRecent,
} from '@/app/lib/gym-finder-recents-db';

/** How long a read waits for the session read to name the viewer before it shows nothing. */
const VIEWER_WAIT_MS = 5000;
const NO_RECENTS: readonly GymFinderRecent[] = [];

let recents: readonly GymFinderRecent[] = NO_RECENTS;
/** The viewer the list on screen belongs to; null while it shows nobody's. */
let loadedFor: string | null = null;
let loading: Promise<void> | null = null;
const listeners = new Set<() => void>();

function publish(next: readonly GymFinderRecent[]): void {
  recents = next;
  for (const listener of listeners) {
    listener();
  }
}

/** The current login, as the recents are stored under it; undefined while unknown. */
function currentViewer(): Promise<string | undefined> {
  return browserSessionGuard().whenViewerKnown(VIEWER_WAIT_MS);
}

/** The login the page holds right now; undefined while unknown or while the page retires. */
function viewerNow(): string | undefined {
  const guard = browserSessionGuard();
  return guard.isRetiring() ? undefined : guard.viewerKey();
}

/** Shows `list` only if `viewer` still holds the page: a read never lands on the next login's screen. */
function showFor(viewer: string, list: readonly GymFinderRecent[]): boolean {
  if (viewerNow() !== viewer) {
    return false;
  }
  loadedFor = viewer;
  publish(list);
  return true;
}

/** Reads the stored list for the current viewer, again if the login changes mid-read; later calls share it. */
function loadRecents(): Promise<void> {
  loading ??= currentViewer()
    .then(async (first) => {
      let viewer = first;
      while (viewer !== undefined) {
        const stored = await readGymFinderRecents(viewer);
        if (showFor(viewer, stored)) {
          return;
        }
        viewer = viewerNow();
      }
    })
    .catch(() => undefined)
    .finally(() => {
      loading = null;
    });
  return loading;
}

/**
 * The session guard moved: a sign-out, a sign-in, another account, or a page
 * about to reload. The old login's list (its home-wall names included) leaves
 * the screen before anything is read, then the new login's list loads.
 */
function followViewer(): void {
  const viewer = viewerNow();
  if (loadedFor !== null && loadedFor !== viewer) {
    loadedFor = null;
    publish(NO_RECENTS);
  }
  if (viewer !== undefined && loadedFor === null) {
    void loadRecents();
  }
}

/**
 * Puts a pick first in this browser's Recent list. Best effort: a failed write
 * still shows the list until the page goes. Nothing is kept while the session
 * read cannot say who is signed in.
 */
export async function recordSearchRecent(recent: GymFinderRecent): Promise<void> {
  const viewer = await currentViewer();
  if (viewer === undefined) {
    return;
  }
  if (loadedFor !== viewer && !showFor(viewer, await readGymFinderRecents(viewer))) {
    return;
  }
  const next = withRecent(recents, recent);
  if (!showFor(viewer, next)) {
    return;
  }
  await writeGymFinderRecents(viewer, next).catch(() => undefined);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

const currentRecents = () => recents;
const serverRecents = () => NO_RECENTS;

/** The Recent rows, read from IndexedDB after hydration; the server render has none. */
export function useSearchRecents(): readonly GymFinderRecent[] {
  useEffect(() => {
    const unsubscribe = browserSessionGuard().subscribe(followViewer);
    // A login that changed while no finder was mounted: drop its list first.
    followViewer();
    void loadRecents();
    return unsubscribe;
  }, []);
  return useSyncExternalStore(subscribe, currentRecents, serverRecents);
}

export function resetSearchRecentsForTests(): void {
  recents = NO_RECENTS;
  loadedFor = null;
  loading = null;
  listeners.clear();
}
