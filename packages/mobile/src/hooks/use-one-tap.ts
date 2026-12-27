import { useCallback, useMemo, useRef } from 'react';

/** Closer together than this, a finger and a screen reader were the same tap. Nobody does both that fast. */
const SAME_TAP_MS = 100;

type From = 'finger' | 'reader';

/**
 * One press that comes from a gesture and from a screen reader. VoiceOver sends no touch once `onAccessibilityTap`
 * took its double tap. If a phone ever sends both, `run` still goes once, so what it turns on doesn't go off again.
 */
export function useOneTap(run: () => void) {
  const last = useRef<{ from: From; at: number } | null>(null);
  const tap = useCallback(
    (from: From) => {
      const now = Date.now();
      const { current: before } = last;
      if (before && before.from !== from && now - before.at < SAME_TAP_MS) {
        return;
      }
      last.current = { from, at: now };
      run();
    },
    [run],
  );
  return useMemo(() => ({ onTap: () => tap('finger'), onAccessibilityTap: () => tap('reader') }), [tap]);
}
