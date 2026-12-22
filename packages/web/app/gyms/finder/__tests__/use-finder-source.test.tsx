import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import React from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SEARCH_GYMS_DIRECTORY, type GymDirectoryCard } from '@boardsesh/graphql/operations';
import type { DecodedGymSnapshot, OwnGym } from '@boardsesh/gym-finder';
import type { MapView } from '../finder-map';
import type { SnapshotState } from '../use-gym-snapshot';
import { useFinderSource } from '../use-finder-source';
import { finderGym } from './finder-fixtures';

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  createClient: vi.fn(),
  ownGyms: [] as OwnGym[],
}));
vi.mock('@/app/lib/graphql/client', () => ({
  createGraphQLHttpClient: (...args: unknown[]) => {
    mocks.createClient(...args);
    return { request: mocks.request };
  },
}));
vi.mock('../use-own-gyms', () => ({ useOwnGyms: () => mocks.ownGyms }));

const SNAPSHOT: DecodedGymSnapshot = {
  generatedAt: '2026-12-01T00:00:00.000Z',
  gyms: [finderGym('near-wall')],
  bySlug: new Map([['near-wall', finderGym('near-wall')]]),
  dropped: { rows: 0, boards: 0 },
};
const FAILED: SnapshotState = { status: 'error', snapshot: null };
const LONDON: MapView = {
  center: { lat: 51.507412, lng: -0.127812 },
  zoom: 11,
  bounds: { north: 51.7, south: 51.3, east: 0.2, west: -0.5 },
};

const row = (slug: string): GymDirectoryCard =>
  ({
    uuid: slug,
    slug,
    name: slug,
    address: 'London',
    latitude: 51.51,
    longitude: -0.12,
    isClaimed: false,
    listingState: 'RUN_BY_GYM',
    boardCount: 1,
    logoUrl: null,
    boardSummaries: [{ boardType: 'kilter', angle: 40 }],
  }) as unknown as GymDirectoryCard;

function renderSource(snapshot: SnapshotState, view: MapView | null = LONDON) {
  const client = new QueryClient({ defaultOptions: { queries: { retryDelay: 0 } } });
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return renderHook(
    ({ current }: { current: MapView | null }) =>
      useFinderSource({ snapshot: { ...snapshot, retry: () => {} }, view: current, online: true, visibilityFlags: {} }),
    { wrapper, initialProps: { current: view } },
  );
}

beforeEach(() => {
  mocks.request.mockReset();
  mocks.createClient.mockReset();
  mocks.ownGyms = [];
});

describe('useFinderSource', () => {
  it('uses the snapshot and reads nothing else while it is there', () => {
    const { result } = renderSource({ status: 'ready', snapshot: SNAPSHOT });
    expect(result.current.status).toBe('ready');
    expect(result.current.gyms?.gyms.map((gym) => gym.slug)).toEqual(['near-wall']);
    expect(result.current.cachedAt).toBe(SNAPSHOT.generatedAt);
    expect(mocks.request).not.toHaveBeenCalled();
  });

  it('falls back to the 50 closest gyms around the map’s centre, anonymously', async () => {
    mocks.request.mockResolvedValue({ searchGyms: { gyms: [row('fallback-wall')], totalCount: 120, hasMore: true } });
    const { result } = renderSource(FAILED);

    await waitFor(() => expect(result.current.status).toBe('fallback'));
    expect(result.current.gyms?.gyms.map((gym) => gym.slug)).toEqual(['fallback-wall']);
    expect(result.current.fallbackTotal).toBe(120);
    expect(result.current.cachedAt).toBeNull();
    // No token: the read runs no per-gym viewer reads.
    expect(mocks.createClient).toHaveBeenCalledWith();
    expect(mocks.request).toHaveBeenCalledWith(
      expect.objectContaining({
        document: SEARCH_GYMS_DIRECTORY,
        variables: {
          input: {
            latitude: 51.507,
            longitude: -0.128,
            radiusKm: 50,
            requireSlug: true,
            requireLocation: true,
            limit: 50,
            offset: 0,
          },
        },
      }),
    );
  });

  it('reads again only after a pan of 20 km or more', async () => {
    mocks.request.mockResolvedValue({ searchGyms: { gyms: [row('fallback-wall')], totalCount: 1, hasMore: false } });
    const { result, rerender } = renderSource(FAILED);
    await waitFor(() => expect(result.current.status).toBe('fallback'));

    rerender({ current: { ...LONDON, center: { lat: 51.55, lng: -0.1 } } });
    expect(mocks.request).toHaveBeenCalledTimes(1);

    rerender({ current: { ...LONDON, center: { lat: 52.2, lng: 0.12 } } });
    await waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(2));
  });

  it('asks to zoom in rather than read around the middle of a continent', () => {
    const { result } = renderSource(FAILED, { ...LONDON, zoom: 3 });
    expect(result.current.status).toBe('fallback');
    expect(result.current.fallbackZoomedOut).toBe(true);
    expect(mocks.request).not.toHaveBeenCalled();
  });

  it('reads a failed fallback as an error, never as no gyms', async () => {
    mocks.request.mockRejectedValue(new Error('backend down'));
    const { result } = renderSource(FAILED);
    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(result.current.gyms).toBeNull();
  });

  it('lays your own gyms over the fallback', async () => {
    mocks.request.mockResolvedValue({ searchGyms: { gyms: [row('fallback-wall')], totalCount: 1, hasMore: false } });
    mocks.ownGyms = [
      {
        slug: 'my-gym',
        name: 'My Gym',
        latitude: 51.5,
        longitude: -0.1,
        address: '2 High Street, London',
        isPublic: true,
        isListed: true,
        listingState: 'RUN_BY_GYM',
        boardTypes: ['kilter'],
      },
    ];
    const { result } = renderSource(FAILED);
    await waitFor(() => expect(result.current.status).toBe('fallback'));
    expect(result.current.gyms?.bySlug.get('my-gym')?.origin).toBe('mine');
  });
});
