import { pinFamily, pinLetters, type FinderGym, type MapMarker } from '@boardsesh/gym-finder';
import { brandColors, brandColorsDark, mapPinPalette } from '@boardsesh/velvet-tokens';

export type MapScheme = 'darkMap' | 'lightMap';

/**
 * One pin or cluster as the platform map takes it. iOS draws `text` on a
 * rounded `backgroundColor` (expo-maps `annotations`); Android draws the
 * default marker with `title` (see {@link ANDROID_PIN_LABELS}).
 */
export type NativeMapPin = {
  id: string;
  coordinates: { latitude: number; longitude: number };
  /** The board letters, or a cluster's count. */
  text: string;
  backgroundColor: string;
  textColor: string;
  /** What Android's marker and a screen reader say: the gym's name, or "9 gyms". */
  title: string;
  /** Drawn over its neighbours: the selected pin, then clusters. */
  zIndex: number;
};

/**
 * Android draws default Google markers with the gym's name as the title until
 * board-letter icons (expo-image refs) are checked on a Pixel: spike 2 measured
 * them in a dev build only, and our dev APKs have no Maps key (epic #8961).
 */
export const ANDROID_PIN_LABELS = 'title' as const;

const SELECTED_Z = 3;
const CLUSTER_Z = 2;
const PIN_Z = 1;

/** "Selection is the only violet on the map": the brand fill, by map scheme. */
export function selectedPinFill(scheme: MapScheme): string {
  return scheme === 'darkMap' ? brandColorsDark.primaryFill : brandColors.primaryFill;
}

/**
 * The markers `clusterPins` chose, as the native map draws them. A pure map
 * from the markers, so a settle that keeps the same markers keeps the same
 * strings; the screen memoises on the marker array.
 */
export function nativeMapPins(
  markers: readonly MapMarker<FinderGym>[],
  {
    scheme,
    selectedSlug,
    clusterTitle,
  }: { scheme: MapScheme; selectedSlug: string | null; clusterTitle: (count: number) => string },
): NativeMapPin[] {
  return markers.map((marker) => {
    const coordinates = { latitude: marker.lat, longitude: marker.lng };
    if (marker.kind === 'cluster') {
      const colors = mapPinPalette.cluster[scheme];
      return {
        id: marker.id,
        coordinates,
        text: String(marker.count),
        backgroundColor: colors.fill,
        textColor: colors.ink,
        title: clusterTitle(marker.count),
        zIndex: CLUSTER_Z,
      };
    }
    const selected = marker.pin.slug === selectedSlug;
    const family = pinFamily(marker.pin.boardTypes);
    return {
      id: marker.id,
      coordinates,
      text: pinLetters(marker.pin.boardTypes),
      backgroundColor: selected ? selectedPinFill(scheme) : mapPinPalette.fills[family],
      textColor: selected ? mapPinPalette.selectedLetters : mapPinPalette.letters[family],
      title: marker.pin.name,
      zIndex: selected ? SELECTED_Z : PIN_Z,
    };
  });
}

/** `p:<slug>` back to the slug; null for a cluster id. */
export function slugFromMarkerId(id: string): string | null {
  return id.startsWith('p:') ? id.slice(2) : null;
}
