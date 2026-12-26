import { useSyncExternalStore } from 'react';
import type { Archive } from './archive';
import { archiveRevision, notifyArchive, subscribeArchive } from './changes';

export type { Archive } from './archive';

let active: Archive | null = null;
export function publishArchive(archive: Archive | null) {
  active = archive;
  notifyArchive();
}
export const currentArchive = () => (active?.current() ? active : null);
export function useArchive() {
  return useSyncExternalStore(subscribeArchive, currentArchive, () => null);
}
export function useArchiveRevision() {
  return useSyncExternalStore(subscribeArchive, archiveRevision, () => 0);
}
