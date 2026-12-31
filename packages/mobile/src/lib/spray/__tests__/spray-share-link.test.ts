import { describe, it, expect, vi, beforeEach } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { parse, validate, buildSchema } from 'graphql';
import { typeDefs } from '@boardsesh/shared-schema';
import {
  GET_SPRAY_WALL_FOR_LINK,
  GET_SPRAY_WALL_BY_LAYOUT,
  GET_SPRAY_WALL_RENDER_DATA,
} from '@boardsesh/graphql/operations/spray-walls';

const request = vi.hoisted(() => vi.fn());
const credentials = vi.hoisted(() => ({ generation: 0 }));
vi.mock('../../connectivity/connectivity-store', () => ({
  getConnectivitySnapshot: () => ({ effectiveOffline: false }),
  subscribeConnectivity: () => () => {},
}));
vi.mock('../spray-photo-store', () => ({
  SPRAY_PHOTO_STORE_AVAILABLE: false,
  pruneStoredSprayPhotos: () => {},
  storeSprayPhoto: async () => null,
}));
vi.mock('../../create-climb-draft-store', () => ({ clearSupersededSprayDrafts: async () => {} }));
vi.mock('../../graphql/client', () => ({ getHttpClient: () => ({ request }) }));
vi.mock('../../auth-store', () => ({
  captureAuthCredentialGeneration: () => credentials.generation,
  isAuthCredentialGenerationCurrent: (generation: number) => generation === credentials.generation,
}));

import { fetchSprayWallBoardFromLink } from '../spray-wall-link-board';
import { sprayWallByLayoutQueryKey, fetchSprayWallUuid, installSprayWallLoader } from '../spray-wall-loader';
import { isWallUuidParam } from '../use-spray-wall-link';
import {
  clearSprayWallRegistry,
  ensureSprayWallLoaded,
  getSprayWall,
  getSprayWallLoadState,
  resetSprayWallViewerAccess,
  setSprayWallLoader,
  unregisterSprayWall,
} from '../spray-wall-registry';

const WALL_UUID = '11111111-2222-3333-4444-555555555555';
const WALL_SLUG = 'crew-wall';
const wall = {
  uuid: WALL_UUID,
  layoutId: 4242,
  board: { uuid: WALL_UUID, slug: WALL_SLUG, boardType: 'spray', layoutId: 4242, isOwned: false, canEdit: false },
};

function makeQueryClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false } } });
}

beforeEach(() => {
  request.mockReset();
  credentials.generation = 0;
  clearSprayWallRegistry();
  setSprayWallLoader(null);
});

describe('shared-wall capability resolution', () => {
  it('recovers the active wall art identity after a cached layout-only miss', async () => {
    const client = makeQueryClient();
    const { layoutId } = wall;
    client.setQueryData(sprayWallByLayoutQueryKey(layoutId), { sprayWallByLayout: null });
    client.setQueryData(['activeBoard'], wall.board);
    request.mockResolvedValue({ sprayWallByLayout: wall });
    await expect(fetchSprayWallUuid(client, layoutId)).resolves.toBe(WALL_UUID);
    expect(request).toHaveBeenCalledWith(GET_SPRAY_WALL_BY_LAYOUT, { layoutId, sprayWallUuid: WALL_UUID });
    client.setQueryData(['activeBoard'], null);
    await expect(fetchSprayWallUuid(client, layoutId)).resolves.toBeNull();
    expect(request).toHaveBeenCalledOnce();
  });

  it('replaces a cached private-wall miss when the owner shares the active wall again', async () => {
    const client = makeQueryClient();
    client.setQueryData(['activeBoard'], wall.board);
    request.mockResolvedValueOnce({ sprayWallByLayout: null }).mockResolvedValueOnce({ sprayWall: wall });
    await expect(fetchSprayWallUuid(client, wall.layoutId)).resolves.toBeNull();
    await expect(fetchSprayWallBoardFromLink(client, WALL_UUID, WALL_SLUG)).resolves.toEqual(wall.board);
    await expect(fetchSprayWallUuid(client, wall.layoutId)).resolves.toBe(WALL_UUID);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['climb', { climb: null }, { climb: { uuid: 'existing' } }],
    [
      'searchClimbs',
      { searchClimbs: { climbs: [], totalCount: 0 } },
      { searchClimbs: { climbs: [{ uuid: 'existing' }], totalCount: 1 } },
    ],
    [
      'infiniteSearchClimbs',
      { pages: [{ searchClimbs: { climbs: [], totalCount: 0 } }], pageParams: [0] },
      {
        pages: [{ searchClimbs: { climbs: [{ uuid: 'existing' }] } }, { searchClimbs: { climbs: [] } }],
        pageParams: [0, 1],
      },
    ],
    ['searchClimbsCount', { searchClimbs: { totalCount: 0 } }, { searchClimbs: { totalCount: 1 } }],
  ] as const)('rechecks only empty %s results for the newly authorized wall', async (family, result, existing) => {
    const client = makeQueryClient();
    const input = { boardName: 'spray', layoutId: wall.layoutId, sprayWallUuid: WALL_UUID, angle: 25 };
    const key = [family, input];
    const positiveKey = [family, { ...input, angle: 35 }];
    client.setQueryData(positiveKey, existing);
    const otherKeys = [
      [family, { ...input, sprayWallUuid: undefined }],
      [family, { ...input, sprayWallUuid: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee' }],
      [family, { ...input, layoutId: 99 }],
      [family, { ...input, boardName: 'kilter' }],
    ];
    for (const queryKey of [key, ...otherKeys]) {
      client.setQueryData(queryKey, result);
    }
    request.mockResolvedValueOnce({ sprayWall: null }).mockResolvedValueOnce({ sprayWall: wall });
    await fetchSprayWallBoardFromLink(client, WALL_UUID, WALL_SLUG);
    expect(client.getQueryState(key)?.isInvalidated).toBe(false);
    await fetchSprayWallBoardFromLink(client, WALL_UUID, WALL_SLUG);
    expect(client.getQueryState(key)?.isInvalidated).toBe(true);
    for (const other of [positiveKey, ...otherKeys]) {
      expect(client.getQueryState(other)?.isInvalidated).toBe(false);
    }
  });

  it('returns the authorized board and seeds only its render identity', async () => {
    request.mockResolvedValue({ sprayWall: wall });
    const queryClient = makeQueryClient();
    await expect(fetchSprayWallBoardFromLink(queryClient, WALL_UUID, WALL_SLUG)).resolves.toEqual(wall.board);
    expect(queryClient.getQueryData(sprayWallByLayoutQueryKey(4242))).toEqual({ sprayWallByLayout: wall });
    expect(queryClient.getQueryCache().findAll({ queryKey: ['boardBySlug'] })).toHaveLength(0);
    expect(request).toHaveBeenCalledWith(GET_SPRAY_WALL_FOR_LINK, { uuid: WALL_UUID });
  });

  it('forces registration after authorization when a render lookup failed earlier', async () => {
    request.mockResolvedValue({ sprayWall: wall });
    const loader = vi.fn(async () => {});
    setSprayWallLoader(loader);
    unregisterSprayWall(4242);
    expect(getSprayWallLoadState(4242)).toBe('unavailable');
    await fetchSprayWallBoardFromLink(makeQueryClient(), WALL_UUID, WALL_SLUG);
    expect(loader).toHaveBeenCalledWith(4242, { force: true });
  });

  it.each(['private', 'hidden', 'deleted'])('rejects a server-denied %s wall without writes', async () => {
    request.mockResolvedValue({ sprayWall: null });
    const queryClient = makeQueryClient();
    await expect(fetchSprayWallBoardFromLink(queryClient, WALL_UUID, WALL_SLUG)).resolves.toBeNull();
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
  });

  it.each([
    { uuid: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee' },
    { slug: 'another-wall' },
    { boardType: 'kilter' },
    { layoutId: 99 },
  ])('does not hydrate art for a mismatched board: %j', async (mismatch) => {
    request.mockResolvedValue({ sprayWall: { ...wall, board: { ...wall.board, ...mismatch } } });
    const queryClient = makeQueryClient();
    const loader = vi.fn(async () => {});
    setSprayWallLoader(loader);
    await expect(fetchSprayWallBoardFromLink(queryClient, WALL_UUID, WALL_SLUG)).resolves.toBeNull();
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
    expect(loader).not.toHaveBeenCalled();
  });

  it('rejects a response naming a different capability UUID', async () => {
    request.mockResolvedValue({ sprayWall: { ...wall, uuid: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee' } });
    const queryClient = makeQueryClient();
    await expect(fetchSprayWallBoardFromLink(queryClient, WALL_UUID, WALL_SLUG)).resolves.toBeNull();
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
  });

  it('rechecks access despite a cached wall that has become private or hidden', async () => {
    const queryClient = makeQueryClient();
    queryClient.setQueryData(['sprayWallWithVersions', WALL_UUID], wall);
    request.mockResolvedValue({ sprayWall: null });
    await expect(fetchSprayWallBoardFromLink(queryClient, WALL_UUID, WALL_SLUG)).resolves.toBeNull();
    expect(request).toHaveBeenCalledTimes(1);
    expect(queryClient.getQueryData(sprayWallByLayoutQueryKey(4242))).toBeUndefined();
  });

  it('discards a response that completes after credentials changed', async () => {
    request.mockImplementation(async () => {
      credentials.generation += 1;
      return { sprayWall: wall };
    });
    const queryClient = makeQueryClient();
    await expect(fetchSprayWallBoardFromLink(queryClient, WALL_UUID, WALL_SLUG)).resolves.toBeNull();
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
  });

  it.each(['requested wall', 'other wall'])('checks withdrawal of the %s during link redemption', async (target) => {
    const client = makeQueryClient();
    const cancellation = vi.spyOn(client, 'cancelQueries');
    request.mockImplementationOnce(async () => {
      unregisterSprayWall(target === 'requested wall' ? wall.layoutId : 99);
      return { sprayWall: wall };
    });
    const board = await fetchSprayWallBoardFromLink(client, WALL_UUID, WALL_SLUG);
    if (target === 'requested wall') {
      expect(board).toBeNull();
      expect(cancellation).not.toHaveBeenCalled();
      expect(client.getQueryCache().getAll()).toHaveLength(0);
    } else {
      expect(board).toEqual(wall.board);
    }
  });

  it.each(['account', 'withdrawal'])('does not seed a link if %s changes during cancellation', async (reason) => {
    const client = makeQueryClient();
    request.mockResolvedValue({ sprayWall: wall });
    vi.spyOn(client, 'cancelQueries').mockImplementationOnce(async () => {
      if (reason === 'account') {
        credentials.generation += 1;
      } else {
        unregisterSprayWall(wall.layoutId);
      }
    });
    await expect(fetchSprayWallBoardFromLink(client, WALL_UUID, WALL_SLUG)).resolves.toBeNull();
    expect(client.getQueryCache().getAll()).toHaveLength(0);
  });

  it('propagates a network rejection without seeding cache or registering art', async () => {
    request.mockRejectedValue(new TypeError('Network request failed'));
    const queryClient = makeQueryClient();
    const loader = vi.fn(async () => {});
    setSprayWallLoader(loader);
    await expect(fetchSprayWallBoardFromLink(queryClient, WALL_UUID, WALL_SLUG)).rejects.toThrow(
      'Network request failed',
    );
    expect(queryClient.getQueryCache().getAll()).toHaveLength(0);
    expect(loader).not.toHaveBeenCalled();
  });

  it('selects a complete board with an operation accepted by the server schema', () => {
    expect(validate(buildSchema(typeDefs.join('\n')), parse(GET_SPRAY_WALL_FOR_LINK))).toEqual([]);
  });
});

describe('cold shared-wall art', () => {
  function mockPendingDiscovery(pendingScopedRead = false) {
    let finishMiss!: () => void;
    const miss = new Promise((resolve) => {
      finishMiss = () => resolve({ sprayWallByLayout: null });
    });
    request.mockImplementation(async (operation, variables) => {
      if (operation === GET_SPRAY_WALL_FOR_LINK) {
        return { sprayWall: wall };
      }
      if (operation === GET_SPRAY_WALL_BY_LAYOUT) {
        return !pendingScopedRead && variables.sprayWallUuid === WALL_UUID ? { sprayWallByLayout: wall } : miss;
      }
      if (operation === GET_SPRAY_WALL_RENDER_DATA) {
        return {
          sprayWallRenderData: {
            wall: { ...wall, board: { angle: 25 }, currentVersion: { id: '2', number: 2 } },
            versionNumber: 2,
            boardWidth: 1200,
            boardHeight: 1600,
            homography: [1, 0, 0, 0, 1, 0, 0, 0, 1],
            photo: { url: 'https://private.example/p', thumbUrl: null, width: 1200, height: 1600, expiresAt: 'later' },
            holds: [{ id: 7, cx: 100, cy: 200, r: 18, outline: null }],
          },
        };
      }
      return { sprayWall: null };
    });
    return finishMiss;
  }

  it.each(['same viewer', 'new viewer'])(
    'retries a busy, missed preview only for the same viewer (%s)',
    async (viewer) => {
      const client = makeQueryClient();
      let finishLoad!: () => void;
      const pending = new Promise<void>((resolve) => {
        finishLoad = resolve;
      });
      const loader = vi.fn(async () => pending);
      setSprayWallLoader(loader);
      ensureSprayWallLoaded(wall.layoutId);
      request.mockResolvedValue({ sprayWall: wall });
      await fetchSprayWallBoardFromLink(client, WALL_UUID, WALL_SLUG);
      if (viewer === 'new viewer') {
        resetSprayWallViewerAccess();
      }
      finishLoad();
      await vi.waitFor(() => expect(getSprayWallLoadState(wall.layoutId)).toBe('unavailable'));
      expect(loader).toHaveBeenCalledTimes(viewer === 'same viewer' ? 2 : 1);
    },
  );

  it.each(['thumbnail', 'active wall'])('keeps the shared link ahead of a pending %s denial', async (source) => {
    const client = makeQueryClient();
    const { layoutId } = wall;
    const activeBoard =
      source === 'active wall'
        ? wall.board
        : { ...wall.board, layoutId: 99, uuid: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee' };
    client.setQueryData(['activeBoard'], activeBoard);
    const finishMiss = mockPendingDiscovery(true);
    const dispose = installSprayWallLoader(client);
    try {
      ensureSprayWallLoaded(layoutId);
      const initialLookup = source === 'active wall' ? { layoutId, sprayWallUuid: WALL_UUID } : { layoutId };
      expect(request).toHaveBeenCalledWith(GET_SPRAY_WALL_BY_LAYOUT, initialLookup);
      await expect(fetchSprayWallBoardFromLink(client, WALL_UUID, WALL_SLUG)).resolves.toEqual(wall.board);
      finishMiss();
      await vi.waitFor(() => expect(getSprayWall(layoutId)?.wallUuid).toBe(WALL_UUID));
      expect(client.getQueryData(['activeBoard'])).toEqual(activeBoard);
      expect(client.getQueryData(sprayWallByLayoutQueryKey(layoutId))).toEqual({ sprayWallByLayout: wall });
      expect(client.getQueryData(sprayWallByLayoutQueryKey(layoutId, WALL_UUID))).toEqual({ sprayWallByLayout: wall });
    } finally {
      dispose();
    }
  });

  it.each(['before', 'after'])('recovers when the board hydrates %s a layout-only miss', async (order) => {
    const client = makeQueryClient();
    const { layoutId } = wall;
    const finishMiss = mockPendingDiscovery();
    const dispose = installSprayWallLoader(client);
    try {
      ensureSprayWallLoaded(layoutId);
      expect(request).toHaveBeenCalledWith(GET_SPRAY_WALL_BY_LAYOUT, { layoutId });
      if (order === 'after') {
        finishMiss();
        await vi.waitFor(() => expect(getSprayWallLoadState(layoutId)).toBe('unavailable'));
      }
      client.setQueryData(['activeBoard'], wall.board);
      ensureSprayWallLoaded(layoutId);
      finishMiss();
      await vi.waitFor(() => expect(getSprayWall(layoutId)?.wallUuid).toBe(WALL_UUID));
      expect(request).toHaveBeenCalledWith(GET_SPRAY_WALL_BY_LAYOUT, { layoutId, sprayWallUuid: WALL_UUID });
    } finally {
      dispose();
    }
  });

  it.each(['viewer change', 'withdrawal', 'denial'])('does not repeat a lookup after %s', async (reason) => {
    const client = makeQueryClient();
    const { layoutId } = wall;
    request.mockResolvedValue({ sprayWallByLayout: null });
    const dispose = installSprayWallLoader(client);
    try {
      ensureSprayWallLoaded(layoutId);
      await vi.waitFor(() => expect(getSprayWallLoadState(layoutId)).toBe('unavailable'));
      client.setQueryData(['activeBoard'], { ...wall.board, layoutId: 99 });
      expect(request).toHaveBeenCalledOnce();
      if (reason === 'viewer change') {
        resetSprayWallViewerAccess();
      } else if (reason === 'withdrawal') {
        unregisterSprayWall(layoutId);
      }
      client.setQueryData(['activeBoard'], wall.board);
      await vi.waitFor(() => expect(getSprayWallLoadState(layoutId)).toBe('unavailable'));
      client.setQueryData(['activeBoard'], { ...wall.board, angle: 40 });
      expect(getSprayWallLoadState(layoutId)).toBe('unavailable');
      expect(request).toHaveBeenCalledTimes(reason === 'denial' ? 2 : 1);
    } finally {
      dispose();
    }
  });
});

describe('isWallUuidParam', () => {
  it('accepts a uuid and rejects everything else', () => {
    expect(isWallUuidParam(WALL_UUID)).toBe(true);
    expect(isWallUuidParam(WALL_UUID.toUpperCase())).toBe(true);
    expect(isWallUuidParam('4242')).toBe(false);
    expect(isWallUuidParam('')).toBe(false);
    expect(isWallUuidParam(undefined)).toBe(false);
  });
});
