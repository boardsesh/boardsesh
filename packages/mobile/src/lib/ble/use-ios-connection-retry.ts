import { useLayoutEffect, useRef } from 'react';
import { AppState, Platform } from 'react-native';

// A pending retry has no connected adapter for the usual teardown to release.
// Latch a departure even if the same wall or the foreground comes back before
// the native promise settles. iOS also goes inactive for system prompts.
export function useIosConnectionRetry(boardIdentity: string) {
  const retry = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    if (Platform.OS !== 'ios') {
      return;
    }
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active' && state !== 'inactive') {
        retry.current?.abort();
      }
    });
    return () => {
      retry.current?.abort();
      subscription.remove();
    };
  }, [boardIdentity]);
  return retry;
}
