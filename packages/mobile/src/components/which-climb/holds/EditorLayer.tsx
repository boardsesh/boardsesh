import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import type { LineUp } from '../../../lib/which-climb/board-line-up';

const Covered = createContext(false);

/** Keep the paused native video, its size and its scrubber stable. With display:none
 * Fabric can recycle the native views that have the grid gestures attached. */
export function EditorLayer({ covered, children }: { covered: boolean; children: ReactNode }) {
  return (
    <Covered.Provider value={covered}>
      <View
        style={[StyleSheet.absoluteFill, { opacity: covered ? 0 : 1 }]}
        pointerEvents={covered ? 'none' : 'auto'}
        accessibilityElementsHidden={covered}
        importantForAccessibility={covered ? 'no-hide-descendants' : 'auto'}
      >
        {children}
      </View>
    </Covered.Provider>
  );
}

/** A gesture can post its last event to JS after Back, Start over or even a second scan. */
export function useEditorInput(lineUp?: LineUp) {
  const covered = useContext(Covered);
  const visit = useMemo(() => ({ covered, lineUp }), [covered, lineUp]);
  const current = useRef<typeof visit | null>(null);
  useLayoutEffect(() => {
    current.current = visit;
    return () => {
      current.current = null;
    };
  }, [visit]);
  const canEdit = useCallback(() => !visit.covered && current.current === visit, [visit]);
  return { covered, canEdit };
}
