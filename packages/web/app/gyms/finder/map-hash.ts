/**
 * The map's place in the URL: `#map=11/51.51/-0.13` (zoom, then latitude and
 * longitude at 2 dp, about 1 km). Only in the hash, never the query: the server
 * never sees it, so the edge-cached HTML stays one page, and a shared link
 * opens the same view. Written only after a pan or a place pick, never from
 * the visitor's location.
 */

export type MapView = { zoom: number; lat: number; lng: number };

export const MAP_HASH_DECIMALS = 2;
const MIN_ZOOM = 1;
const MAX_ZOOM = 19;

const round = (value: number, decimals: number) => {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
};

/** The `map=` entry of a location hash, or null when it is missing or out of range. */
export function parseMapHash(hash: string): MapView | null {
  const entry = hash
    .replace(/^#/, '')
    .split('&')
    .find((part) => part.startsWith('map='));
  const parts = entry?.slice('map='.length).split('/') ?? [];
  if (parts.length !== 3) {
    return null;
  }
  const [zoom, lat, lng] = parts.map(Number);
  if (![zoom, lat, lng].every(Number.isFinite) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return null;
  }
  return { zoom: Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.round(zoom))), lat, lng };
}

/** The longitude wrapped into −180…180, as Leaflet reports it after panning round the world. */
function wrapLongitude(lng: number): number {
  return ((((lng + 180) % 360) + 360) % 360) - 180;
}

/**
 * `#map=11/51.51/-0.13`, keeping any other hash entries. The longitude is
 * wrapped first: after a pan round the world Leaflet reports 190, which
 * `parseMapHash` would refuse.
 */
export function formatMapHash(view: MapView, currentHash = ''): string {
  const lng = round(wrapLongitude(view.lng), MAP_HASH_DECIMALS);
  const entry = `map=${Math.round(view.zoom)}/${round(view.lat, MAP_HASH_DECIMALS)}/${lng}`;
  const others = currentHash
    .replace(/^#/, '')
    .split('&')
    .filter((part) => part && !part.startsWith('map='));
  return `#${[entry, ...others].join('&')}`;
}
