import { MaterialDesignIcons } from '@react-native-vector-icons/material-design-icons';
import materialDesignIconsFont from '@react-native-vector-icons/material-design-icons/fonts/MaterialDesignIcons.ttf';
import { useFonts } from 'expo-font';
import type { ComponentProps } from 'react';

export type MaterialDesignIconProps = ComponentProps<typeof MaterialDesignIcons>;

const materialDesignIconFonts = { MaterialDesignIcons: materialDesignIconsFont };

/** Mount glyphs only after Expo registers the font, including on a cold OTA launch. */
export function MaterialDesignIcon(props: MaterialDesignIconProps) {
  const [loaded] = useFonts(materialDesignIconFonts);
  // Mounting the pack early starts its separate native asset loader. A failed
  // load leaves persistent icons showing fallback glyphs even if our preload succeeds.
  return loaded ? <MaterialDesignIcons {...props} /> : null;
}
