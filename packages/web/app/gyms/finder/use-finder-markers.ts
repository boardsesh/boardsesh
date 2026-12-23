'use client';

import { useEffect, useMemo, useRef } from 'react';
import type * as LeafletNamespace from 'leaflet';
import {
  clusterPins,
  pinFamily,
  pinLetters,
  type ClusterMarker,
  type FinderGym,
  type LatLng,
  type MapMarker,
} from '@boardsesh/gym-finder';
import type { MapView } from './finder-map';
import { nearestWorldCopy } from './map-bounds';
import styles from './finder-map.module.css';

type MarkersInput = {
  map: LeafletNamespace.Map | null;
  leaflet: typeof LeafletNamespace | null;
  view: MapView | null;
  pins: readonly FinderGym[];
  selectedSlug: string | null;
  hoveredSlug: string | null;
  userLocation: LatLng | null;
  clusterLabel: (count: number) => string;
  onPinSelect: (gym: FinderGym) => void;
  onClusterSelect: (cluster: ClusterMarker<FinderGym>) => void;
};

/** `entry` is this render's: a reused marker's click reads it, so a cluster opens the gyms it holds now. */
type DrawnMarker = { marker: LeafletNamespace.Marker; html: string; entry: MapMarker<FinderGym> };

const slugOf = (entry: MapMarker<FinderGym>): string | null => (entry.kind === 'pin' ? entry.pin.slug : null);

const PIN_SIZE = 32;
const CLUSTER_SIZE = 34;
const SELECTED_Z_OFFSET = 1000;

/**
 * Leaflet takes a divIcon as an HTML string, so the markup here is built by
 * hand. Nothing user-written goes into it: letters come from a fixed table and
 * a count is a number. The gym name rides `title`, which Leaflet sets as an
 * attribute, and is the marker's accessible name with `keyboard: true`.
 */
function pinHtml(gym: FinderGym): string {
  const letters = pinLetters(gym.boardTypes);
  return `<div class="${styles.pin}" data-family="${pinFamily(gym.boardTypes)}" data-letters="${letters.length}">${letters}</div>`;
}

function clusterHtml(count: number): string {
  return `<div class="${styles.cluster}">${count}</div>`;
}

/**
 * Draws the clusters for the settled view, diffed by marker id so a pan only
 * adds and removes the markers at the edges. Clusters are recomputed when the
 * camera settles, never per frame (verdict §1).
 */
export function useFinderMarkers({
  map,
  leaflet,
  view,
  pins,
  selectedSlug,
  hoveredSlug,
  userLocation,
  clusterLabel,
  onPinSelect,
  onClusterSelect,
}: MarkersInput): void {
  const layerRef = useRef<LeafletNamespace.LayerGroup | null>(null);
  const drawnRef = useRef(new Map<string, DrawnMarker>());
  const userDotRef = useRef<LeafletNamespace.Marker | null>(null);
  const handlers = useRef({ onPinSelect, onClusterSelect, clusterLabel });
  useEffect(() => {
    handlers.current = { onPinSelect, onClusterSelect, clusterLabel };
  }, [onPinSelect, onClusterSelect, clusterLabel]);

  useEffect(() => {
    if (!map || !leaflet) {
      return;
    }
    const layer = leaflet.layerGroup().addTo(map);
    const drawn = drawnRef.current;
    layerRef.current = layer;
    return () => {
      layer.remove();
      drawn.clear();
      layerRef.current = null;
    };
  }, [map, leaflet]);

  const markers = useMemo(
    () =>
      view
        ? clusterPins({
            pins,
            keyOf: (gym) => gym.slug,
            zoom: Math.round(view.zoom),
            bounds: view.bounds,
            unclusteredKeys: selectedSlug ? [selectedSlug] : [],
          })
        : [],
    [pins, view, selectedSlug],
  );

  // Every marker sits in the world copy the camera is on, so a view across the
  // antimeridian shows the gyms on both sides of it.
  const centerLng = view?.center.lng ?? 0;

  useEffect(() => {
    const layer = layerRef.current;
    if (!leaflet || !layer) {
      return;
    }
    const drawn = drawnRef.current;
    const keep = new Set<string>();
    for (const entry of markers) {
      keep.add(entry.id);
      const position: [number, number] = [entry.lat, nearestWorldCopy(entry.lng, centerLng)];
      const html = entry.kind === 'pin' ? pinHtml(entry.pin) : clusterHtml(entry.count);
      const existing = drawn.get(entry.id);
      if (existing && existing.html === html) {
        // Same id and count, maybe other members: selecting A then B in one
        // spot keeps the cluster's id while it trades B for A.
        existing.entry = entry;
        existing.marker.setLatLng(position);
        continue;
      }
      // Off the group, not just the map: `marker.remove()` leaves the group
      // holding it, so every marker a pan drops would pile up there.
      if (existing) {
        layer.removeLayer(existing.marker);
      }
      const size = entry.kind === 'pin' ? PIN_SIZE : CLUSTER_SIZE;
      const icon = leaflet.divIcon({
        className: '',
        html,
        iconSize: entry.kind === 'pin' ? [size, size] : undefined,
        iconAnchor: [size / 2, size / 2],
      });
      const marker = leaflet.marker(position, {
        icon,
        keyboard: true,
        title: entry.kind === 'pin' ? entry.pin.name : handlers.current.clusterLabel(entry.count),
        riseOnHover: true,
      });
      const { id } = entry;
      marker.on('click', () => {
        const current = drawnRef.current.get(id)?.entry;
        if (current?.kind === 'pin') {
          handlers.current.onPinSelect(current.pin);
        } else if (current) {
          handlers.current.onClusterSelect(current);
        }
      });
      marker.addTo(layer);
      drawn.set(id, { marker, html, entry });
    }
    for (const [id, entry] of drawn) {
      if (!keep.has(id)) {
        layer.removeLayer(entry.marker);
        drawn.delete(id);
      }
    }
  }, [leaflet, markers, centerLng]);

  // Selection and hover are attributes on the drawn element: no redraw.
  useEffect(() => {
    for (const { marker, entry } of drawnRef.current.values()) {
      const slug = slugOf(entry);
      const element = marker.getElement();
      const selected = slug !== null && slug === selectedSlug;
      element?.setAttribute('data-selected', String(selected));
      element?.setAttribute('data-hovered', String(slug !== null && slug === hoveredSlug));
      marker.setZIndexOffset(selected ? SELECTED_Z_OFFSET : 0);
    }
  }, [markers, selectedSlug, hoveredSlug]);

  // Changes only when the camera moves to another world copy, not on every pan.
  const userDotLng = userLocation ? nearestWorldCopy(userLocation.lng, centerLng) : null;
  useEffect(() => {
    const layer = layerRef.current;
    if (!leaflet || !layer) {
      return;
    }
    if (userDotRef.current) {
      layer.removeLayer(userDotRef.current);
    }
    userDotRef.current = null;
    if (userLocation && userDotLng !== null) {
      const icon = leaflet.divIcon({
        className: '',
        html: `<div class="${styles.userDot}"></div>`,
        iconSize: [16, 16],
      });
      userDotRef.current = leaflet
        .marker([userLocation.lat, userDotLng], { icon, interactive: false, keyboard: false })
        .addTo(layer);
    }
  }, [leaflet, map, userLocation, userDotLng]);
}
