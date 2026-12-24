import type { ShownVideo } from './shown-video';

// Videos that must not be on this phone's screens any more, although a list from the server may still
// have them: lists are up to five minutes old, and a video taken back can take a while to be deleted.
// The id of a climber hides everything of theirs, for one who was blocked. Both kinds of id are uuids.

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
    /** Back again: the report did not go through, or the climber was unblocked. */
    show(id: string) {
      if (gone.has(id)) {
        become(new Set([...gone].filter((each) => each !== id)));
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

/** Whether this one is off the screens here, by itself or with everything else of its climber. */
export const isHidden = (gone: ReadonlySet<string>, { id, climber }: Pick<ShownVideo, 'id' | 'climber'>): boolean =>
  gone.has(id) || (climber !== null && gone.has(climber.id));
