import { useEffect, useRef } from 'react';
import { AccessibilityInfo } from 'react-native';

/** A screen reader stays on a button that is gone when the content swaps. Say what is there now. */
export function useSpokenPlace(text: string | null, focused: boolean) {
  const spoken = useRef(text);
  useEffect(() => {
    if (focused && spoken.current !== text) {
      spoken.current = text;
      if (text !== null) {
        AccessibilityInfo.announceForAccessibility(text);
      }
    }
  }, [focused, text]);
}
