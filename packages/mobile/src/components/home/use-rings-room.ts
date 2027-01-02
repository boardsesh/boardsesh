import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { useIsFocused } from 'expo-router';
import { useHeldByTouch } from './home-touch';

/** How long after a pull the row may still appear. After that a thumb can be on its way to Climb. */
export const RINGS_MAY_APPEAR_MS = 2500;

const pullListeners = new Set<() => void>();

/** They pulled Home to refresh it, so a row that comes with the answer is what they asked for. */
export function ringsWerePulled(): void {
  pullListeners.forEach((listener) => listener());
}

/**
 * Whether the row is drawn. It sits above Climb and Session, so a row that appears pushes the Climb button down. It
 * therefore only comes with the first frame of a visit, for what is known by then or a place that is held, or after a
 * pull. What is found later waits for the next visit. A row that is there stays, more climbers can join it, and one
 * with nobody left closes up once no finger is on Home.
 */
export function useRingsRoom(hasRow: boolean): boolean {
  const isFocused = useIsFocused();
  const [mayAppear, setMayAppear] = useState(true);
  const [isUp, setIsUp] = useState(false);
  const isHeld = useHeldByTouch(isUp && !hasRow);
  const isShown = hasRow ? isUp || mayAppear : isHeld;
  if (isShown !== isUp) {
    setIsUp(isShown);
  }

  useEffect(() => {
    // Nobody is looking, so whatever comes now can take its place.
    if (!isFocused) {
      setMayAppear(true);
      return;
    }
    // The first frame of the visit is drawn.
    setMayAppear(false);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const pulled = () => {
      clearTimeout(timer);
      setMayAppear(true);
      timer = setTimeout(() => setMayAppear(false), RINGS_MAY_APPEAR_MS);
    };
    pullListeners.add(pulled);
    const appState = AppState.addEventListener('change', (next) => {
      if (next !== 'inactive') {
        clearTimeout(timer);
        setMayAppear(next === 'background');
      }
    });
    return () => {
      clearTimeout(timer);
      pullListeners.delete(pulled);
      appState.remove();
    };
  }, [isFocused]);

  return isShown;
}
