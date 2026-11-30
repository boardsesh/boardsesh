import { loadAsync } from 'expo-font';
import materialDesignIconsFont from '@react-native-vector-icons/material-design-icons/fonts/MaterialDesignIcons.ttf';

const materialDesignIconFonts = { MaterialDesignIcons: materialDesignIconsFont };
const registrationListeners = new Set<() => void>();
let fontRegistered = false;
let registrationPromise: Promise<void> | null = null;

export function isMaterialDesignIconFontReady(): boolean {
  return fontRegistered;
}

export function subscribeToMaterialDesignIconFont(listener: () => void): () => void {
  registrationListeners.add(listener);
  return () => {
    registrationListeners.delete(listener);
  };
}

/** One registration attempt per launch or retry; success wakes every mounted icon. */
export function loadMaterialDesignIconFont(): Promise<void> {
  if (fontRegistered) return Promise.resolve();
  if (registrationPromise) return registrationPromise;

  registrationPromise = Promise.resolve()
    .then(() => loadAsync(materialDesignIconFonts))
    .then(() => {
      fontRegistered = true;
      for (const listener of registrationListeners) listener();
    })
    .finally(() => {
      // A later icon mount or root preload can retry a failed attempt. Do not
      // retry automatically: persistent failures must not create a request loop.
      registrationPromise = null;
    });
  return registrationPromise;
}
