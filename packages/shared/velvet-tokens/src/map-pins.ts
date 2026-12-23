/**
 * Gym finder map pins: one fill per board family, the letters on it, the cluster
 * bubble and the ring around a pin (epic #8961, verdict pick D1).
 *
 * Every value the pins draw lives in `mapPinPalette`, so trying the other pick
 * (D2) is one object swap here, and `map-pins.test.ts` re-checks whatever lands.
 *
 * Rules the palette serves:
 * - Colour never carries meaning alone. The letters on the pin ("K", "KT", "TS",
 *   "K+") name the boards; the fill only repeats them (Differentiate Without Color).
 * - Never amber: amber is `live`, "this climb is lit". Never violet either: the
 *   selected pin takes the brand fill (`brandColorsDark.primaryFill` on a dark map,
 *   `brandColors.primaryFill` on a light one), and selection is the only violet
 *   on the map.
 * - Fills are Okabe–Ito hues, which stay apart under the common colour-vision
 *   deficiencies. Kilter vermillion #D55E00, Tension blue #0072B2 and MoonBoard
 *   green #00805F are the D1 values as picked.
 * - The long-tail grey is #707070, not D1's #5A5A5A: #5A5A5A is 2.36:1 on the
 *   web basemap's lightest dark ground (#202020) and the test asks 3:1. #707070
 *   is 3.29:1 there and keeps white letters at 4.95:1.
 *
 * Contrast (WCAG) on the dark grounds the web basemap draws (OpenFreeMap "dark":
 * #0C0C0C land, #1B1B1D water, #202020 parks) and on #1C1C1E:
 * vermillion 4.21:1 or more, blue 3.14:1, green 3.30:1, grey 3.29:1.
 *
 * Letters are 12–13 px bold, so they need 4.5:1, and each fill picks its own:
 * white is only 3.87:1 on vermillion, so Kilter pins take the dark ink #16111F
 * (4.79:1). White on blue, green and grey: 5.19:1, 4.94:1, 4.95:1. The
 * selected pin's violet keeps white letters: 4.62:1 on #7855FF, 7.10:1 on #5B22F2.
 *
 * Apple's dark map is lighter and coloured (about #3B5967 averaged over London,
 * 2026-12-21). No fill that keeps white letters at 3:1 can clear 3:1 against it,
 * so a pin drawn on that map needs an edge: the `ring` below, or MapKit's own
 * marker edge.
 */

/** Which fill a pin takes: the first of Kilter, Tension, MoonBoard it has, else `other`. */
export type MapPinFamily = 'kilter' | 'tension' | 'moonboard' | 'other';

export type MapSchemeColors = {
  /** Behind the cluster count. */
  fill: string;
  /** The count itself. */
  ink: string;
};

export type MapPinPalette = {
  /** Pin fills per family. */
  fills: Readonly<Record<MapPinFamily, string>>;
  /** The letters on each fill: whichever of white or dark ink reaches 4.5:1 on it. */
  letters: Readonly<Record<MapPinFamily, string>>;
  /** The letters on the selected pin's violet (`primaryFill`, dark or light). */
  selectedLetters: string;
  /** Cluster bubbles: light on a dark map, dark on a light map. A neutral, never a family fill. */
  cluster: Readonly<Record<'darkMap' | 'lightMap', MapSchemeColors>>;
  /** A 1.5 px edge around a pin, for maps too light or too busy for the fill alone. */
  ring: Readonly<Record<'darkMap' | 'lightMap', string>>;
};

/** Pick D1. Swap this object to try another palette; the tests re-check it. */
export const mapPinPalette: MapPinPalette = {
  fills: {
    kilter: '#D55E00',
    tension: '#0072B2',
    moonboard: '#00805F',
    other: '#707070',
  },
  letters: {
    kilter: '#16111F',
    tension: '#FFFFFF',
    moonboard: '#FFFFFF',
    other: '#FFFFFF',
  },
  selectedLetters: '#FFFFFF',
  cluster: {
    darkMap: { fill: '#EDEDED', ink: '#16111F' },
    lightMap: { fill: '#1A1A1A', ink: '#FFFFFF' },
  },
  ring: {
    darkMap: '#FFFFFF',
    lightMap: '#16111F',
  },
};

/** The family order behind a multi-board pin: its fill is the first family it has. */
export const MAP_PIN_FAMILY_ORDER: readonly MapPinFamily[] = ['kilter', 'tension', 'moonboard', 'other'];
