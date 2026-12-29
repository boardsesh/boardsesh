export type Listener = () => void;

/** A set of listeners. Telling them is safe while one of them joins or leaves. */
export function createListeners() {
  const listeners = new Set<Listener>();
  return {
    isEmpty: () => listeners.size === 0,
    add(listener: Listener): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    tell(): void {
      const told = [...listeners];
      for (const listener of told) {
        if (listeners.has(listener)) {
          listener();
        }
      }
    },
  };
}
