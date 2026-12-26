import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { videoLibrary, type LibraryAccess } from '../../../modules/video-intake/src/library';

/** What the phone lets us do with the climber's photos. Reading it never asks them anything. Null until it is known. */
export function usePhotoAccess() {
  const [access, setAccess] = useState<LibraryAccess | null>(null);
  const refresh = useCallback(async () => {
    // Without the native part there is nothing to give access to.
    const now = videoLibrary ? await videoLibrary.access().catch(() => 'all' as const) : 'all';
    setAccess(now);
    return now;
  }, []);
  useEffect(() => {
    void refresh();
    // They can have changed it in Settings.
    const listening = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void refresh();
      }
    });
    return () => listening.remove();
  }, [refresh]);
  return { access, refresh };
}
