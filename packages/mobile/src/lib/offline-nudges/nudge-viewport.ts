import { createContext, useMemo } from 'react';
import type { View } from 'react-native';

export type ViewportBounds = React.RefObject<Pick<React.ComponentRef<typeof View>, 'measureInWindow'> | null>;

type Viewport = {
  subscribe: (measure: () => void) => () => void;
  onScroll: () => void;
  bounds?: ViewportBounds;
};

export const NudgeViewport = createContext<Viewport | null>(null);

/** Reuse the enclosing scroll surface, without polling or updating React on each frame. */
export function useNudgeViewport(bounds?: ViewportBounds): Viewport {
  return useMemo(() => {
    const listeners = new Set<() => void>();
    return {
      bounds,
      subscribe(measure) {
        listeners.add(measure);
        return () => listeners.delete(measure);
      },
      onScroll() {
        for (const measure of listeners) {
          measure();
        }
      },
    };
  }, [bounds]);
}
