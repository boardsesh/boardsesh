import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { cleanup, fireEvent, renderHook } from '@testing-library/react';
import * as leaflet from 'leaflet';
import type { ClusterMarker, FinderGym, LatLng } from '@boardsesh/gym-finder';
import type { MapView } from '../finder-map';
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
});
