import { Platform } from 'react-native';
import type { NativeStackNavigationOptions } from 'expo-router';

const MODAL: NativeStackNavigationOptions = { presentation: 'modal', headerShown: false };
/** Opened from Home's pill: a half-height glass sheet that pulls up to the whole picker. */
const HALF_SHEET: NativeStackNavigationOptions = {
  presentation: 'formSheet',
  headerShown: false,
  sheetAllowedDetents: [0.57, 1],
  sheetInitialDetentIndex: 0,
  sheetGrabberVisible: true,
  contentStyle: { backgroundColor: 'transparent' },
};

/** The router gives the root route none of the nested screen's params, so the opener says it here. */
let opensHalf = false;
const halfSheetRoutes = new Set<string>();
const seenRoutes = new Set<string>();

export function openNextPickerHalf(): void {
  opensHalf = Platform.OS === 'ios';
}

/** Latched for each opening: a presented screen can't change its presentation. */
export function boardPickerRouteOptions({ route }: { route: { key?: string } }): NativeStackNavigationOptions {
  if (route.key === undefined) {
    return MODAL;
  }
  if (!seenRoutes.has(route.key)) {
    seenRoutes.add(route.key);
    if (opensHalf) {
      halfSheetRoutes.add(route.key);
    }
    opensHalf = false;
  }
  return halfSheetRoutes.has(route.key) ? HALF_SHEET : MODAL;
}
