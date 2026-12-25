const listeners = new Set<() => void>();
let revision = 0;
export const archiveRevision = () => revision;
export function notifyArchive() {
  revision += 1;
  listeners.forEach((listener) => listener());
}
export function subscribeArchive(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
