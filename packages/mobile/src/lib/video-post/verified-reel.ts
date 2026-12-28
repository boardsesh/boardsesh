import { AppState } from 'react-native';

/** Check the archive immediately before handing a Reel to another app or to Photos. */
export async function withVerifiedReel<Result>(
  signal: AbortSignal | undefined,
  verifySource: (() => Promise<void>) | undefined,
  handOff: () => Promise<Result>,
): Promise<Result | null> {
  // Either check can outlast the editor or another screen lock.
  const active = () => !signal?.aborted && AppState.currentState === 'active';
  if (!active()) {
    return null;
  }
  if (verifySource) {
    // A trip to Photos can begin and end while the archive is checking the old metadata.
    let interrupted = false;
    const subscription = AppState.addEventListener('change', (state) => {
      if (state !== 'active') {
        interrupted = true;
      }
    });
    try {
      await verifySource();
    } finally {
      subscription.remove();
    }
    if (interrupted || !active()) {
      return null;
    }
  }
  return handOff();
}
