import { afterEach, describe, expect, it, vi } from 'vite-plus/test';
import { cleanup, fireEvent, renderHook } from '@testing-library/react';
import * as leaflet from 'leaflet';
import type { ClusterMarker, FinderGym } from '@boardsesh/gym-finder';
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
});
