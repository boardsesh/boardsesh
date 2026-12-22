import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import React from 'react';
import { renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SEARCH_GYMS_DIRECTORY, type GymDirectoryCard } from '@boardsesh/graphql/operations';
import type { DecodedGymSnapshot, OwnGym } from '@boardsesh/gym-finder';
import type { MapView } from '../finder-map';
import type { SnapshotState } from '../use-gym-snapshot';
import { useFinderList } from '../use-finder-list';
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

const row = (slug: string, latitude = 51.51, longitude = -0.12): GymDirectoryCard =>
  ({
    uuid: slug,
    slug,
    name: slug,
    address: 'London',
    latitude,
    longitude,
    isClaimed: false,
    listingState: 'RUN_BY_GYM',
    boardCount: 1,
    logoUrl: null,
    boardSummaries: [{ boardType: 'kilter', angle: 40 }],
  }) as unknown as GymDirectoryCard;

function wrapper({ children }: { children: React.ReactNode }) {
  const [client] = React.useState(() => new QueryClient({ defaultOptions: { queries: { retryDelay: 0 } } }));
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

function renderSource(snapshot: SnapshotState, view: MapView | null = LONDON, online = true) {
  return renderHook(
    ({ current }: { current: MapView | null }) =>
      useFinderSource({ snapshot: { ...snapshot, retry: () => {} }, view: current, online, visibilityFlags: {} }),
    { wrapper, initialProps: { current: view } },
  );
}

/** The source feeding the list, as the finder wires them: what the panel would say. */
function renderPanel(view: MapView, online = true) {
  return renderHook(
    ({ current }: { current: MapView }) => {
      const source = useFinderSource({
        snapshot: { ...FAILED, retry: () => {} },
        view: current,
        online,
        visibilityFlags: {},
      });
      return useFinderList({
        gyms: source.gyms,
        status: source.status,
        cachedAt: source.cachedAt,
        fallbackTotal: source.fallbackTotal,
        fallbackZoomedOut: source.fallbackZoomedOut,
        online,
        filter: {},
        selectedSlug: null,
        view: current,
        origin: null,
        permission: 'granted',
        query: '',
        places: [],
        placesStatus: 'idle',
        units: 'metric',
        locale: 'en-GB',
        backendOrigin: null,
      }).state;
    },
    { wrapper, initialProps: { current: view } },
  );
}

/** Zoom 6 around the North Sea: the view runs hundreds of kilometres past a London read. */
const WIDE: MapView = {
  center: { lat: 53.5, lng: 2.5 },
  zoom: 6,
  bounds: { north: 56, south: 50.5, east: 8, west: -3 },
};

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

  it('says nothing about a cap when the read returned every gym it found', async () => {
    // 20 in the view and 10 just north of it, all within the 50 km read.
    const thirty = Array.from({ length: 30 }, (_, index) => row(`wall-${index}`, index < 20 ? 51.51 : 51.75));
    mocks.request.mockResolvedValue({ searchGyms: { gyms: thirty, totalCount: 30, hasMore: false } });
    const { result } = renderPanel(LONDON);

    await waitFor(() => expect(result.current.key).toBe('area'));
    expect(result.current.title).toMatchObject({ params: { count: 20 } });
  });

  it('asks to zoom in, not "no gyms here", when the view runs past the read', async () => {
    mocks.request.mockResolvedValue({ searchGyms: { gyms: [row('fallback-wall')], totalCount: 1, hasMore: false } });
    const { result, rerender } = renderPanel(LONDON);
    await waitFor(() => expect(result.current.key).toBe('area'));

    rerender({ current: WIDE });

    await waitFor(() => expect(result.current.key).toBe('zoomedOut'));
    expect(result.current.title).toBeNull();
    expect(result.current.actions).toEqual([]);
  });

  it('reads offline as offline when zoomed out with nothing read yet', () => {
    const { result } = renderPanel({ ...LONDON, zoom: 3 }, false);
    expect(result.current.key).toBe('offline');
    expect(mocks.request).not.toHaveBeenCalled();
  });

  describe('a read cut at 50', () => {
    /** Zoom 14 on the read's centre: every corner within 900 m. */
    const CITY: MapView = {
      center: { lat: 51.507, lng: -0.128 },
      zoom: 14,
      bounds: { north: 51.512, south: 51.502, east: -0.118, west: -0.138 },
    };
    /** The same view 5 km east: inside the 50 km circle, past a dense read's 2 km. */
    const EAST: MapView = {
      center: { lat: 51.507, lng: -0.056 },
      zoom: 14,
      bounds: { north: 51.512, south: 51.502, east: -0.046, west: -0.066 },
    };
    /** 49 gyms at the centre and the farthest 2 km north: the read reaches 2 km. */
    const dense = (count: number) => [
      ...Array.from({ length: count - 1 }, (_, index) => row(`city-${index}`, 51.507, -0.128)),
      row('city-north', 51.525, -0.128),
    ];

    it('counts a view inside its farthest row as complete', async () => {
      mocks.request.mockResolvedValue({ searchGyms: { gyms: dense(50), totalCount: 120, hasMore: true } });
      const { result } = renderPanel(CITY);

      await waitFor(() => expect(result.current.key).toBe('area'));
      expect(result.current.title).toMatchObject({ params: { count: 49 } });
    });

    it('reads again after a pan past its farthest row, and never says no gyms meanwhile', async () => {
      let answerEast: (value: unknown) => void = () => {};
      mocks.request
        .mockResolvedValueOnce({ searchGyms: { gyms: dense(50), totalCount: 120, hasMore: true } })
        .mockReturnValueOnce(
          new Promise((resolve) => {
            answerEast = resolve;
          }),
        );
      const { result, rerender } = renderPanel(CITY);
      await waitFor(() => expect(result.current.key).toBe('area'));

      rerender({ current: EAST });

      await waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(2));
      expect(mocks.request.mock.calls[1]?.[0]).toMatchObject({
        variables: { input: { latitude: 51.507, longitude: -0.056 } },
      });
      // The last read stopped 2 km out: it cannot say this view is empty.
      expect(result.current.key).toBe('zoomedOut');
      expect(result.current.title).toBeNull();

      answerEast({ searchGyms: { gyms: [row('east-wall', 51.507, -0.056)], totalCount: 1, hasMore: false } });
      await waitFor(() => expect(result.current.key).toBe('area'));
      expect(result.current.title).toMatchObject({ params: { count: 1 } });
    });

    it('lets a complete read say a 5 km pan found nothing, without reading again', async () => {
      mocks.request.mockResolvedValue({ searchGyms: { gyms: dense(30), totalCount: 30, hasMore: false } });
      const { result, rerender } = renderPanel(CITY);
      await waitFor(() => expect(result.current.key).toBe('area'));

      rerender({ current: EAST });

      await waitFor(() => expect(result.current.key).toBe('emptyArea'));
      expect(mocks.request).toHaveBeenCalledTimes(1);
    });
  });
});
