import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { useIsFocused } from 'expo-router';

/** How long after coming to Home the row may still appear. After that a thumb can be on its way to Climb. */
export const RINGS_MAY_APPEAR_MS = 2500;

const pullListeners = new Set<() => void>();

/** They pulled Home to refresh it, so a row that comes with the answer is what they asked for. */
export function ringsWerePulled(): void {
  pullListeners.forEach((listener) => listener());
}

/**
 * Whether the row is drawn. It sits above the board card, so a row that appears pushes the Climb button down. It
 * only does that in the first moments of a visit: Home comes to the front, the app comes back, or a pull. What a
 * later poll finds waits for the next visit. A row that is there stays, and more climbers can join it.
 */
export function useRingsRoom(hasRow: boolean): boolean {
  const isFocused = useIsFocused();
  const [mayAppear, setMayAppear] = useState(true);
  const [isUp, setIsUp] = useState(false);
  const isShown = hasRow && (isUp || mayAppear);
  if (isShown !== isUp) {
    setIsUp(isShown);
  }

  useEffect(() => {
    // Nobody is looking, so whatever comes now can take its place.
    if (!isFocused) {
      setMayAppear(true);
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const begin = () => {
      clearTimeout(timer);
      setMayAppear(true);
      timer = setTimeout(() => setMayAppear(false), RINGS_MAY_APPEAR_MS);
    };
    begin();
    pullListeners.add(begin);
    const appState = AppState.addEventListener('change', (next) => {
      if (next === 'active') {
        begin();
      }
    });
    return () => {
      clearTimeout(timer);
      pullListeners.delete(begin);
      appState.remove();
    };
  }, [isFocused]);

  return isShown;
}
