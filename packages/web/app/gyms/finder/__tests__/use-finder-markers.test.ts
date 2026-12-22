import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { cleanup, fireEvent, renderHook } from '@testing-library/react';
import * as leaflet from 'leaflet';
import type { ClusterMarker, FinderGym, LatLng } from '@boardsesh/gym-finder';
import type { MapView } from '../finder-map';
import { wrapViewBounds } from '../map-bounds';
import { useFinderMarkers } from '../use-finder-markers';
import { finderGym } from './finder-fixtures';

// Three gyms in one building: the fixture puts every gym on the same spot.
const SPOT = [finderGym('arch-north'), finderGym('arch-south'), finderGym('arch-west')];

const VIEW: MapView = {
  center: { lat: 51.5074, lng: -0.1278 },
  zoom: 12,
  bounds: { north: 51.6, south: 51.4, east: 0, west: -0.3 },
};

function londonMap() {
  const container = document.createElement('div');
  document.body.append(container);
  const map = leaflet.map(container, { zoomAnimation: false, fadeAnimation: false });
  map.setView([VIEW.center.lat, VIEW.center.lng], VIEW.zoom);
  return { map, container };
}

const PARIS = finderGym('paris-wall', { lat: 48.86, lng: 2.35 });
const PARIS_VIEW: MapView = {
  center: { lat: 48.86, lng: 2.35 },
  zoom: 12,
  bounds: { north: 48.95, south: 48.75, east: 2.5, west: 2.2 },
};

type Drawn = { view: MapView; pins: FinderGym[]; userLocation: LatLng | null };

/** Draws through a Leaflet whose layer group the test can read. */
function drawWithGroupSpy(initialProps: Drawn) {
  const { map } = londonMap();
  const groups: leaflet.LayerGroup[] = [];
  const spied: typeof leaflet = {
    ...leaflet,
    layerGroup: (...args: Parameters<typeof leaflet.layerGroup>) => {
      const group = leaflet.layerGroup(...args);
      groups.push(group);
      return group;
    },
  };
  const { rerender } = renderHook(
    ({ view, pins, userLocation }: Drawn) =>
      useFinderMarkers({
        map,
        leaflet: spied,
        view,
        pins,
        selectedSlug: null,
        hoveredSlug: null,
        userLocation,
        clusterLabel: (count) => `${count} gyms`,
        onPinSelect: () => {},
        onClusterSelect: () => {},
      }),
    { initialProps },
  );
  expect(groups).toHaveLength(1);
  return { group: groups[0], rerender };
}

const APIA = finderGym('apia-wall', { lat: -13.83, lng: -171.76 });
/** A 1440 × 900 view at zoom 5 centred on `lng`, its edges wrapped as `readView` hands them over. */
const viewAround = (lng: number): MapView => ({
  center: { lat: -16, lng },
  zoom: 5,
  bounds: wrapViewBounds({ north: -5, south: -27, west: lng - 63, east: lng + 63 }),
});
const WHOLE_WORLD: MapView = {
  center: { lat: 0, lng: 0 },
  zoom: 1,
  bounds: { north: 80, south: -80, west: -180, east: 180 },
};
const markerLngs = (group: leaflet.LayerGroup) =>
  group.getLayers().map((layer) => (layer as leaflet.Marker).getLatLng().lng);

afterEach(() => {
  cleanup();
  document.body.replaceChildren();
});

describe('useFinderMarkers', () => {
  it('opens the gyms a reused cluster holds now, after the selection moves inside it', () => {
    const { map, container } = londonMap();
    const onClusterSelect = vi.fn();
    const { rerender } = renderHook(
      ({ selectedSlug }: { selectedSlug: string }) =>
        useFinderMarkers({
          map,
          leaflet,
          view: VIEW,
          pins: SPOT,
          selectedSlug,
          hoveredSlug: null,
          userLocation: null,
          clusterLabel: (count) => `${count} gyms`,
          onPinSelect: () => {},
          onClusterSelect,
        }),
      { initialProps: { selectedSlug: 'arch-north' } },
    );
    const tapCluster = () => {
      const cluster = container.querySelector('.leaflet-marker-icon[title="2 gyms"]');
      expect(cluster).not.toBeNull();
      fireEvent.click(cluster as Element);
      const [opened] = onClusterSelect.mock.calls.at(-1) as [ClusterMarker<FinderGym>];
      return opened.members.map((gym) => gym.slug);
    };

    expect(tapCluster()).toEqual(['arch-south', 'arch-west']);

    // Same cell, same count, so the cluster marker is reused: only its members change.
    rerender({ selectedSlug: 'arch-south' });

    expect(tapCluster()).toEqual(['arch-north', 'arch-west']);
  });

  describe('lets go of every marker it drops', () => {
    it('a pin panned out of view', () => {
      const { group, rerender } = drawWithGroupSpy({ view: VIEW, pins: [SPOT[0], PARIS], userLocation: null });
      const [london] = group.getLayers();

      rerender({ view: PARIS_VIEW, pins: [SPOT[0], PARIS], userLocation: null });

      expect(group.hasLayer(london)).toBe(false);
      expect(group.getLayers()).toHaveLength(1);
    });

    it('a cluster redrawn for a new count', () => {
      const { group, rerender } = drawWithGroupSpy({ view: VIEW, pins: SPOT.slice(0, 2), userLocation: null });
      const [twoGyms] = group.getLayers();

      rerender({ view: VIEW, pins: SPOT, userLocation: null });

      expect(group.hasLayer(twoGyms)).toBe(false);
      expect(group.getLayers()).toHaveLength(1);
    });

    it('your old location dot', () => {
      const { group, rerender } = drawWithGroupSpy({ view: VIEW, pins: [], userLocation: { lat: 51.5, lng: -0.12 } });
      const [oldDot] = group.getLayers();

      rerender({ view: VIEW, pins: [], userLocation: { lat: 51.52, lng: -0.1 } });

      expect(group.hasLayer(oldDot)).toBe(false);
      expect(group.getLayers()).toHaveLength(1);
    });
  });

  describe('draws in the world copy the camera is on', () => {
    it('puts a gym and your dot west of the date line beside a camera on 180°', () => {
      const { group } = drawWithGroupSpy({
        view: viewAround(180),
        pins: [APIA],
        userLocation: { lat: -13.9, lng: -171.7 },
      });

      const [pin, dot] = markerLngs(group);
      expect(pin).toBeCloseTo(188.24);
      expect(dot).toBeCloseTo(188.3);
    });

    it('leaves them where they are with the camera on 0°', () => {
      const { group } = drawWithGroupSpy({ view: WHOLE_WORLD, pins: [APIA], userLocation: null });

      expect(markerLngs(group)).toEqual([-171.76]);
    });

    it('moves a drawn marker over when the camera crosses the date line', () => {
      const { group, rerender } = drawWithGroupSpy({ view: viewAround(-175), pins: [APIA], userLocation: null });
      const [drawn] = group.getLayers();
      expect(markerLngs(group)).toEqual([-171.76]);

      rerender({ view: viewAround(180), pins: [APIA], userLocation: null });

      expect(group.getLayers()).toEqual([drawn]);
      expect(markerLngs(group)[0]).toBeCloseTo(188.24);
    });
  });
});
