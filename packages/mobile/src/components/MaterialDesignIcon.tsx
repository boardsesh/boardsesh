import { MaterialDesignIcons } from '@react-native-vector-icons/material-design-icons';
import { useEffect, useSyncExternalStore, type ComponentProps } from 'react';
import {
  isMaterialDesignIconFontReady,
  loadMaterialDesignIconFont,
  subscribeToMaterialDesignIconFont,
} from '../lib/material-design-icon-font';

export type MaterialDesignIconProps = ComponentProps<typeof MaterialDesignIcons>;

const serverFontReady = () => false;

/** Mount glyphs only after Expo registers the font, including after a successful retry. */
export function MaterialDesignIcon(props: MaterialDesignIconProps) {
  const loaded = useSyncExternalStore(
    subscribeToMaterialDesignIconFont,
    isMaterialDesignIconFontReady,
    serverFontReady,
  );
  useEffect(() => {
    // The root preload reports registration failures. A new mount may retry,
    // and shared readiness also restores icons that survived an earlier failure.
    void loadMaterialDesignIconFont().catch(() => {});
  }, []);
  // Mounting the pack early starts its separate native asset loader. A failed
  // load leaves persistent icons showing fallback glyphs even if our preload succeeds.
  return loaded ? <MaterialDesignIcons {...props} /> : null;
}
