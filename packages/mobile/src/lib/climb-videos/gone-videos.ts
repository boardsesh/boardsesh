// Videos that must not be on this phone's screens any more, although a list from the server may still
// have them: lists are up to five minutes old, and a video taken back can take a while to be deleted.

const NOTHING: ReadonlySet<string> = new Set();

export function createGoneVideos() {
  let gone = NOTHING;
  const listeners = new Set<() => void>();
  const become = (next: ReadonlySet<string>) => {
    gone = next;
    for (const listener of listeners) {
      listener();
    }
  };
  return {
    get: () => gone,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    hide(ids: readonly string[]) {
      if (ids.some((id) => !gone.has(id))) {
        become(new Set([...gone, ...ids]));
      }
    },
    /** For the next account. */
    clear() {
      if (gone !== NOTHING) {
        become(NOTHING);
      }
    },
  };
}

export const goneVideos = createGoneVideos();
