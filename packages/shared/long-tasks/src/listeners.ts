export type Listener = () => void;

/**
 * A set of listeners. `mark` says something changed and `tell` tells everyone who has not heard since. A listener may
 * join, leave or cause another change while they are told: those still to hear then hear once, for both.
 */
export function createListeners() {
  const entries = new Set<{ readonly listener: Listener; heard: number }>();
  let version = 0;
  return {
    isEmpty: () => entries.size === 0,
    add(listener: Listener): () => void {
      const entry = { listener, heard: version };
      entries.add(entry);
      return () => {
        entries.delete(entry);
      };
    },
    isPending: () => [...entries].some(({ heard }) => heard < version),
    mark(): void {
      version += 1;
    },
    tell(): void {
      let isAnyTold: boolean;
      do {
        isAnyTold = false;
        for (const entry of entries) {
          if (entry.heard < version) {
            entry.heard = version;
            isAnyTold = true;
            entry.listener();
          }
        }
      } while (isAnyTold);
    },
  };
}

export type Listeners = ReturnType<typeof createListeners>;
