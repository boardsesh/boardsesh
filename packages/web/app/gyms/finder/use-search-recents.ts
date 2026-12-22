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
/** The viewer the list on screen belongs to; null until a read has named one. */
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

/** Reads the stored list once per viewer; later calls share that read. */
function loadRecents(): Promise<void> {
  loading ??= currentViewer()
    .then(async (viewer) => {
      if (viewer === undefined) {
        return;
      }
      const stored = await readGymFinderRecents(viewer);
      loadedFor = viewer;
      publish(stored);
    })
    .catch(() => undefined)
    .finally(() => {
      loading = null;
    });
  return loading;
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
  if (loadedFor !== viewer) {
    publish(await readGymFinderRecents(viewer));
    loadedFor = viewer;
  }
  const next = withRecent(recents, recent);
  publish(next);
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
    void loadRecents();
  }, []);
  return useSyncExternalStore(subscribe, currentRecents, serverRecents);
}

export function resetSearchRecentsForTests(): void {
  recents = NO_RECENTS;
  loadedFor = null;
  loading = null;
  listeners.clear();
}
