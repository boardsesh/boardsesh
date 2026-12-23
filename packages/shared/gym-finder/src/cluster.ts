/**
 * Grid clustering for the finder map, in plain TS so expo-maps and Leaflet draw
 * the same clusters. Recompute it when the camera settles, never per frame.
 *
 * The grid is anchored to the world, not the screen, at the integer zoom: a cell
 * is `cellPx` wide at `floor(zoom)` (so 64 to 128 px on screen). Panning, or
 * zooming within one level, leaves every pin in the cell it was in, so cluster
 * ids and positions hold still while the camera moves a little. Ids change when
 * the integer zoom does, which is when clusters should split or merge.
 *
 * Above `maxMarkers` cells, cells double (one zoom level coarser) until the
 * markers fit. A pin's cell is read from its 4 dp spot centre (`spotCentre`),
 * so gyms on one spot share a cell at every zoom, even where a cell edge runs
 * between them, and stay a cluster; expanding it opens a list instead of a
 * zoom (the stacked Bristol pins). A pin drawn alone keeps its own position.
 *
 * A cell is kept or left out whole, at whatever grid zoom is drawn, so a
 * cluster's count is always every gym in its cell: it does not change as a pan
 * moves the cell toward the screen edge.
 */
import type { LatLng } from './distance';
import { compareText, spotCentre, spotKey } from './finder-gym';
import {
  TILE_SIZE,
  boundsMiddle,
  boundsOf,
  centerForVisibleRegion,
  fitBounds,
  projectToWorld,
  type CameraTarget,
  type MapBounds,
  type ViewportInsets,
  type ViewportSize,
} from './viewport';

export interface PinMarker<Pin> {
  kind: 'pin';
  /** `p:<pin key>`: stable for as long as the pin is drawn on its own. */
  id: string;
  lat: number;
  lng: number;
  pin: Pin;
}

export interface ClusterMarker<Pin> {
  kind: 'cluster';
  /** `c:<grid zoom>:<cell x>:<cell y>`: stable while the camera stays within one zoom level. */
  id: string;
  /** The members' mean position. */
  lat: number;
  lng: number;
  count: number;
  members: Pin[];
  bounds: MapBounds;
  /** Every member sits on one spot (4 dp): no zoom separates them. */
  sameSpot: boolean;
}

export type MapMarker<Pin> = PinMarker<Pin> | ClusterMarker<Pin>;

export interface ClusterPinsInput<Pin extends LatLng> {
  pins: readonly Pin[];
  /** A stable key per pin (the gym slug). */
  keyOf: (pin: Pin) => string;
  zoom: number;
  /** The visible map. Pins up to one cell outside it are kept, so a short pan shows no pop-in. */
  bounds: MapBounds;
  cellPx?: number;
  maxMarkers?: number;
  /**
   * Pin keys always drawn as their own marker, never counted in a cluster (the
   * selected gym: "selection is the only violet on the map"). Drawn even when
   * off screen, and not counted against `maxMarkers`.
   */
  unclusteredKeys?: readonly string[];
}

export const CLUSTER_CELL_PX = 64;
export const MAX_MAP_MARKERS = 150;

interface Cell<Pin> {
  x: number;
  y: number;
  members: Pin[];
}

/**
 * A test for "this cell touches the visible box plus one cell of padding", on
 * whole cells at `gridZoom`, so a cell is in or out with every member. Wraps
 * the antimeridian.
 */
function cellsWithin(bounds: MapBounds, gridZoom: number, cellPx: number): (x: number, y: number) => boolean {
  const worldSize = TILE_SIZE * 2 ** gridZoom;
  const cellsAcross = Math.ceil(worldSize / cellPx);
  const northWest = projectToWorld({ lat: bounds.north, lng: bounds.west }, gridZoom);
  const southEast = projectToWorld({ lat: bounds.south, lng: bounds.east }, gridZoom);
  const spanDegrees = bounds.west <= bounds.east ? bounds.east - bounds.west : bounds.east + 360 - bounds.west;
  const top = Math.floor((northWest.y - cellPx) / cellPx);
  const bottom = Math.floor((southEast.y + cellPx) / cellPx);
  const left = Math.floor((northWest.x - cellPx) / cellPx);
  const across = Math.floor((northWest.x + (spanDegrees / 360) * worldSize + cellPx) / cellPx) - left;
  return (x, y) => {
    if (y < top || y > bottom) {
      return false;
    }
    return across + 1 >= cellsAcross || (((x - left) % cellsAcross) + cellsAcross) % cellsAcross <= across;
  };
}

function bucket<Pin extends LatLng>(
  pins: readonly Pin[],
  gridZoom: number,
  cellPx: number,
  keep: (x: number, y: number) => boolean,
): Map<string, Cell<Pin>> {
  const cells = new Map<string, Cell<Pin>>();
  for (const pin of pins) {
    const world = projectToWorld(spotCentre(pin.lat, pin.lng), gridZoom);
    const x = Math.floor(world.x / cellPx);
    const y = Math.floor(world.y / cellPx);
    if (!keep(x, y)) {
      continue;
    }
    const key = `${x}:${y}`;
    const cell = cells.get(key);
    if (cell) {
      cell.members.push(pin);
    } else {
      cells.set(key, { x, y, members: [pin] });
    }
  }
  return cells;
}

function toMarker<Pin extends LatLng>(cell: Cell<Pin>, gridZoom: number, keyOf: (pin: Pin) => string): MapMarker<Pin> {
  const [first] = cell.members;
  if (cell.members.length === 1) {
    return { kind: 'pin', id: `p:${keyOf(first)}`, lat: first.lat, lng: first.lng, pin: first };
  }
  const firstSpot = spotKey(first.lat, first.lng);
  return {
    kind: 'cluster',
    id: `c:${gridZoom}:${cell.x}:${cell.y}`,
    lat: cell.members.reduce((sum, member) => sum + member.lat, 0) / cell.members.length,
    lng: cell.members.reduce((sum, member) => sum + member.lng, 0) / cell.members.length,
    count: cell.members.length,
    members: cell.members,
    bounds: boundsOf(cell.members) ?? { north: first.lat, south: first.lat, east: first.lng, west: first.lng },
    sameSpot: cell.members.every((member) => spotKey(member.lat, member.lng) === firstSpot),
  };
}

const byId = (left: { id: string }, right: { id: string }): number => compareText(left.id, right.id);

/** The markers to draw: single pins and clusters, sorted by id. */
export function clusterPins<Pin extends LatLng>({
  pins,
  keyOf,
  zoom,
  bounds,
  cellPx = CLUSTER_CELL_PX,
  maxMarkers = MAX_MAP_MARKERS,
  unclusteredKeys = [],
}: ClusterPinsInput<Pin>): MapMarker<Pin>[] {
  const unclustered = new Set(unclusteredKeys);
  const alone: Pin[] = [];
  const grouped: Pin[] = [];
  for (const pin of pins) {
    (unclustered.has(keyOf(pin)) ? alone : grouped).push(pin);
  }
  let gridZoom = Math.max(0, Math.floor(zoom));
  let cells = bucket(grouped, gridZoom, cellPx, cellsWithin(bounds, gridZoom, cellPx));
  while (cells.size > maxMarkers && gridZoom > 0) {
    // Coarser cells cover more of the world: choose them again at this zoom, whole.
    gridZoom -= 1;
    cells = bucket(grouped, gridZoom, cellPx, cellsWithin(bounds, gridZoom, cellPx));
  }
  const markers = [...cells.values()].map((cell) => toMarker(cell, gridZoom, keyOf));
  for (const pin of alone) {
    markers.push({ kind: 'pin', id: `p:${keyOf(pin)}`, lat: pin.lat, lng: pin.lng, pin });
  }
  return markers.sort(byId);
}

export type ClusterExpansion<Pin> =
  | {
      kind: 'zoom';
      /** Centred for `insets`: set it as the map's camera as is. */
      camera: CameraTarget;
      /** The middle of the members, uncorrected, for a client that offsets for its insets itself. */
      target: LatLng;
    }
  | { kind: 'list'; members: Pin[] };

/**
 * What a tap on a cluster does: fly to fit its members (at least one level
 * closer), or, when they share one spot or the map cannot zoom further, list
 * them ("5 gyms share this spot"). The camera's centre is offset for `insets`
 * at the zoom it flies to. A caller that offsets for its own insets flies to
 * `target` at `camera.zoom`, so the offset is applied once.
 */
export function clusterExpansion<Pin extends LatLng>(
  cluster: ClusterMarker<Pin>,
  {
    zoom,
    viewport,
    insets,
    padding,
    maxZoom = 18,
  }: { zoom: number; viewport: ViewportSize; insets?: ViewportInsets; padding?: number; maxZoom?: number },
): ClusterExpansion<Pin> {
  if (cluster.sameSpot || zoom >= maxZoom) {
    return { kind: 'list', members: cluster.members };
  }
  const fitted = fitBounds(cluster.bounds, viewport, { insets, padding, maxZoom });
  const nextZoom = Math.min(maxZoom, Math.max(fitted.zoom, zoom + 1));
  const target = boundsMiddle(cluster.bounds);
  return {
    kind: 'zoom',
    camera: { center: centerForVisibleRegion({ target, zoom: nextZoom, insets }), zoom: nextZoom },
    target,
  };
}

/** A lone pin closer than this to a cluster, on screen, would sit under it. */
export const ABSORB_WITHIN_PX = 32;

/**
 * Grid cells can split one town: at zoom 4 a cell edge runs along the
 * Greenwich meridian, and a lone pin east of it sits half under the cluster
 * west of it. This folds each lone pin drawn within `withinPx` of a cluster,
 * at the camera's zoom, into the nearest such cluster: its id stays, its count
 * and bounds grow. Pins in `keepKeys` (the selected gym) are never folded.
 */
export function absorbNearbyPins<Pin extends LatLng>(
  markers: readonly MapMarker<Pin>[],
  {
    zoom,
    keyOf,
    keepKeys = [],
    withinPx = ABSORB_WITHIN_PX,
  }: { zoom: number; keyOf: (pin: Pin) => string; keepKeys?: readonly string[]; withinPx?: number },
): MapMarker<Pin>[] {
  const clusters = markers.filter((marker): marker is ClusterMarker<Pin> => marker.kind === 'cluster');
  if (clusters.length === 0) {
    return [...markers];
  }
  const keep = new Set(keepKeys);
  const clusterPoints = clusters.map((cluster) => projectToWorld(cluster, zoom));
  const absorbed = new Map<string, Pin[]>();
  const kept: MapMarker<Pin>[] = [];
  for (const marker of markers) {
    if (marker.kind === 'cluster' || keep.has(keyOf(marker.pin))) {
      if (marker.kind === 'pin') {
        kept.push(marker);
      }
      continue;
    }
    const point = projectToWorld(marker, zoom);
    let nearest = -1;
    let nearestDistance = withinPx;
    clusterPoints.forEach((clusterPoint, index) => {
      const distance = Math.hypot(clusterPoint.x - point.x, clusterPoint.y - point.y);
      if (distance < nearestDistance) {
        nearest = index;
        nearestDistance = distance;
      }
    });
    if (nearest < 0) {
      kept.push(marker);
      continue;
    }
    const id = clusters[nearest].id;
    absorbed.set(id, [...(absorbed.get(id) ?? []), marker.pin]);
  }
  for (const cluster of clusters) {
    const extra = absorbed.get(cluster.id);
    kept.push(extra ? grownCluster(cluster, extra) : cluster);
  }
  return kept.sort(byId);
}

function grownCluster<Pin extends LatLng>(cluster: ClusterMarker<Pin>, extra: readonly Pin[]): ClusterMarker<Pin> {
  const members = [...cluster.members, ...extra];
  const [first] = members;
  const firstSpot = spotKey(first.lat, first.lng);
  return {
    ...cluster,
    lat: members.reduce((sum, member) => sum + member.lat, 0) / members.length,
    lng: members.reduce((sum, member) => sum + member.lng, 0) / members.length,
    count: members.length,
    members,
    bounds: boundsOf(members) ?? cluster.bounds,
    sameSpot: members.every((member) => spotKey(member.lat, member.lng) === firstSpot),
  };
}
