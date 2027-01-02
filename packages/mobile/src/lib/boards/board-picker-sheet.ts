import { Platform, type ColorValue } from 'react-native';
import type { NativeStackNavigationOptions } from 'expo-router';
import { currentCreateClimbPresentation } from '../../components/create-climb/create-climb-presentation';

/**
 * How the board picker (`/boards`) is presented: a modal, or a glass sheet that opens half way and pulls up to the
 * whole picker. The sheet is for one opening at a time, asked for with `requestHalfPicker` right before the push.
 *
 * The request can't be a route param. `/boards` is a stack, and the router puts the params on the screen in it: the
 * root's route, which is the one that is presented, gets empty ones, and its `options` see no nested state. So it is a
 * module variable, kept no longer than that push needs:
 * - it is taken back when the opener loses focus, which the picker coming up does too, or unmounts
 *   (`use-open-half-picker.ts`);
 * - it runs out by itself after `REQUEST_MS`, for a push that never led anywhere while the opener stayed.
 * A picker that comes up after that is the modal, which is never wrong.
 */
export const REQUEST_MS = 1000;

export type HalfPickerSheet = {
  /** The sheet's ground. Transparent lets UIKit's Liquid Glass through; where there is none it has to be opaque. */
  background: ColorValue;
};

/** The push on its way. `sheet` is null where the picker is the modal: that push too must not happen twice. */
let opening: { sheet: HalfPickerSheet | null } | null = null;
let openingTimer: ReturnType<typeof setTimeout> | undefined;

/** The top edge at 57% of the screen shows a gym's row of boards and the start of what is under it. */
const DETENTS = [0.57, 1];

/**
 * An iPhone-size window, which an iPad in a narrow split has too. On a wide iPad and an open iPhone Duo a form sheet
 * is a small card, where half of it is little.
 */
function fitsHalfPicker(): boolean {
  return Platform.OS === 'ios' && currentCreateClimbPresentation() === 'fullScreen';
}

/**
 * Asks for the next picker to be the half-height sheet, where the window fits one. False while the last push still
 * waits for its picker, on every platform: a second push would put a second picker on top.
 */
export function requestHalfPicker(sheet: HalfPickerSheet): boolean {
  if (opening) {
    return false;
  }
  opening = { sheet: fitsHalfPicker() ? sheet : null };
  openingTimer = setTimeout(cancelHalfPicker, REQUEST_MS);
  return true;
}

export function cancelHalfPicker(): void {
  opening = null;
  clearTimeout(openingTimer);
}

/** What each open picker came up as, by the key of its route in the root stack. */
const openPickers = new Map<string, HalfPickerSheet | null>();

/** The half-height sheet this picker came up as, or null for the modal. */
export function pickerSheetOf(routeKey: string): HalfPickerSheet | null {
  return openPickers.get(routeKey) ?? null;
}

/**
 * Keeps the answer for as long as the picker is mounted (`use-picker-sheet.ts`), and no longer, as the router can give
 * its key to a later one. Returns what forgets it.
 */
export function rememberPickerSheet(routeKey: string, sheet: HalfPickerSheet | null): () => void {
  openPickers.set(routeKey, sheet);
  return () => void openPickers.delete(routeKey);
}

/** The sheet as it comes up, and as it is again once nothing holds it at full height. */
export function halfPickerOptions({ background }: HalfPickerSheet): NativeStackNavigationOptions {
  return { sheetAllowedDetents: DETENTS, sheetGrabberVisible: true, contentStyle: { backgroundColor: background } };
}

/** The sheet at full height: a drag in a form or an editor can't move it, and no text is on glass. */
export function heldPickerOptions(background: ColorValue): NativeStackNavigationOptions {
  return { sheetAllowedDetents: [1], sheetGrabberVisible: false, contentStyle: { backgroundColor: background } };
}

/**
 * The root stack's options for `/boards`. Decided once for each opening: a screen can't change its presentation while
 * it is up. Runs while rendering, so it reads the route it is given and not the navigation state, which would be the
 * one from before.
 */
export function boardPickerRouteOptions({ route: { key } }: { route: { key?: string } }): NativeStackNavigationOptions {
  if (key !== undefined && !openPickers.has(key)) {
    openPickers.set(key, opening?.sheet ?? null);
  }
  const sheet = key === undefined ? null : pickerSheetOf(key);
  if (!sheet) {
    return { presentation: 'modal', headerShown: false };
  }
  return {
    presentation: 'formSheet',
    headerShown: false,
    sheetInitialDetentIndex: 0,
    ...halfPickerOptions(sheet),
  };
}
