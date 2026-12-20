import { isLoaded, loadAsync } from 'expo-font';
import materialDesignIconsFont from '@react-native-vector-icons/material-design-icons/fonts/MaterialDesignIcons.ttf';

const materialDesignIconFonts = { MaterialDesignIcons: materialDesignIconsFont };
const registrationListeners = new Set<() => void>();
let fontRegistered = false;
let registrationPromise: Promise<void> | null = null;

export function isMaterialDesignIconFontReady(): boolean {
  // Native builds register the embedded font before JavaScript starts. Read
  // Expo's synchronous registry so the first icon render can use it immediately.
  return fontRegistered || isLoaded('MaterialDesignIcons');
}

function markFontRegistered(): void {
  if (fontRegistered) {
    return;
  }
  fontRegistered = true;
  for (const listener of registrationListeners) {
    listener();
  }
}

export function subscribeToMaterialDesignIconFont(listener: () => void): () => void {
  registrationListeners.add(listener);
  return () => {
    registrationListeners.delete(listener);
  };
}

/** One registration attempt per launch or retry; success wakes every mounted icon. */
export function loadMaterialDesignIconFont(): Promise<void> {
  if (isMaterialDesignIconFontReady()) {
    // Also wake existing icons if another loader registered the font after a
    // failed attempt. Embedded fonts never enter the asset-loading path.
    markFontRegistered();
    return Promise.resolve();
  }
  if (registrationPromise) {
    return registrationPromise;
  }

  registrationPromise = Promise.resolve()
    .then(() => loadAsync(materialDesignIconFonts))
    .then(markFontRegistered)
    .finally(() => {
      // A later icon mount or root preload can retry a failed attempt. Do not
      // retry automatically: persistent failures must not create a request loop.
      registrationPromise = null;
    });
  return registrationPromise;
}
