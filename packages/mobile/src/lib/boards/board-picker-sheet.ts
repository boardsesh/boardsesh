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

type HalfPickerRequest = {
  /** The sheet's ground. Transparent lets UIKit's Liquid Glass through; where there is none it has to be opaque. */
  background: ColorValue;
};

let request: HalfPickerRequest | null = null;
let requestTimer: ReturnType<typeof setTimeout> | undefined;

/** The top edge at 57% of the screen shows a gym's row of boards and the start of what is under it. */
const DETENTS = [0.57, 1];

/** An iPhone-size window. On an iPad and an open iPhone Duo a form sheet is a small card, where half of it is little. */
function fitsHalfPicker(): boolean {
  return Platform.OS === 'ios' && currentCreateClimbPresentation() === 'fullScreen';
}

/** False while the last request still waits for its picker: a second tap, which would put a second one on top. */
export function requestHalfPicker(next: HalfPickerRequest): boolean {
  if (request) {
    return false;
  }
  if (fitsHalfPicker()) {
    request = next;
    requestTimer = setTimeout(cancelHalfPicker, REQUEST_MS);
  }
  return true;
}

export function cancelHalfPicker(): void {
  request = null;
  clearTimeout(requestTimer);
}

type RootState = { routes: readonly { key: string }[] };
type PickerScreen = {
  route: { key?: string };
  /** While rendering this is the state from before, so a picker on its way in is not in it yet. */
  navigation: { getState: () => RootState };
};

/** What each open picker came up as. `cameAfter` is the state it was pushed on. */
const openPickers = new Map<string, { sheet: HalfPickerRequest | null; cameAfter: RootState }>();

function forgetClosedPickers(state: RootState): void {
  for (const [key, { cameAfter }] of openPickers) {
    if (cameAfter !== state && !state.routes.some((route) => route.key === key)) {
      openPickers.delete(key);
    }
  }
}

/**
 * The root stack's options for `/boards`. Decided once for each opening: a screen can't change its presentation while
 * it is up.
 */
export function boardPickerRouteOptions({ route, navigation }: PickerScreen): NativeStackNavigationOptions {
  const { key } = route;
  const state = navigation.getState();
  forgetClosedPickers(state);
  if (key !== undefined && !openPickers.has(key)) {
    openPickers.set(key, { sheet: request, cameAfter: state });
  }
  const sheet = key === undefined ? null : openPickers.get(key)?.sheet;
  if (!sheet) {
    return { presentation: 'modal', headerShown: false };
  }
  return {
    presentation: 'formSheet',
    headerShown: false,
    sheetAllowedDetents: DETENTS,
    sheetInitialDetentIndex: 0,
    sheetGrabberVisible: true,
    contentStyle: { backgroundColor: sheet.background },
  };
}
