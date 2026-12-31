// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, waitFor } from '@testing-library/react';
import { createElement, useLayoutEffect, useState } from 'react';
import type { UserBoard } from '@boardsesh/shared-schema';
const rollout = vi.hoisted(() => ({ enabled: false }));
vi.mock('../../../providers/feature-flags-provider', () => ({ useFeatureFlag: () => rollout.enabled }));
import { buildBoardClimbTarget, type BoardRouteTarget } from '../board-route-target';
import { parseBoardLinkPath } from '../board-deep-link';
import { createClimbHandoffIntent } from '../climb-handoff-intent';

vi.mock('expo-crypto', () => ({ randomUUID: () => 'internal-tick-intent' }));

const router = vi.hoisted(() => ({ replace: vi.fn(), back: vi.fn(), canGoBack: vi.fn(() => true), push: vi.fn() }));
const openPlayDrawer = vi.hoisted(() => vi.fn());
const openClimbInPlayDrawer = vi.hoisted(() => vi.fn());
const setActiveBoard = vi.hoisted(() => vi.fn(async (_board: UserBoard, _operationIsCurrent?: () => boolean) => true));
const resolveBoardForSession = vi.hoisted(() => vi.fn());
const fetchAllMyOwnedBoards = vi.hoisted(() => vi.fn());
const fetchBoardByUuid = vi.hoisted(() => vi.fn());
const fetchBoardBySlug = vi.hoisted(() => vi.fn());
const fetchSprayWallBoardFromLink = vi.hoisted(() => vi.fn());
const fetchBoardFromShareLink = vi.hoisted(() => vi.fn());
const routeQueryClient = vi.hoisted(() => ({}));
const credentialState = vi.hoisted(() => ({ current: true }));
const createBoardMutateAsync = vi.hoisted(() => vi.fn());
const getStoredActiveBoard = vi.hoisted(() => vi.fn());
const getOfflineBoards = vi.hoisted(() => vi.fn());
// Mutable so each test seeds the climb query it wants without re-mocking.
const climbQuery = vi.hoisted(() => ({
  current: { data: undefined, isError: false, isSuccess: false } as {
    data?: { uuid: string };
    isError: boolean;
    isSuccess: boolean;
  },
}));
// Every `useClimb` argument, so a test can assert the query was never armed —
// `null` variables is what keeps it from reaching the server.
const climbQueryVariables = vi.hoisted(() => ({ current: [] as unknown[] }));
// Mirrors AuthProvider: `isLoading` starts true and the session resolves async.
const authState = vi.hoisted(() => ({ current: { isAuthenticated: true, isLoading: false } }));
// `false` is the native fork's value, which is what every pre-existing case in
// this file runs against.
const gateState = vi.hoisted(() => ({ relaxesRoutes: false }));
// The launch hold as a tiny external store, so releasing it re-renders the hook
// the way the launch-ready context does.
const launchHold = vi.hoisted(() => ({
  released: true,
  listeners: new Set<() => void>(),
  release() {
    launchHold.released = true;
    for (const listener of launchHold.listeners) {
      listener();
    }
  },
}));
// The hook reads connectivity straight off React Query's onlineManager (the
// resolve runs once, so a reactive hook would be the wrong shape) and subscribes
// to it to heal a resolve that failed offline. `goOnline` drives that transition
// the way NetInfo would.
const connectivity = vi.hoisted(() => {
  const listeners = new Set<(online: boolean) => void>();
  return {
    isOnline: true,
    listeners,
    goOnline() {
      this.isOnline = true;
      for (const listener of listeners) {
        listener(true);
      }
    },
  };
});

vi.mock('expo-router', () => ({ useRouter: () => router }));
vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => routeQueryClient,
  onlineManager: {
    isOnline: () => connectivity.isOnline,
    subscribe: (listener: (online: boolean) => void) => {
      connectivity.listeners.add(listener);
      return () => connectivity.listeners.delete(listener);
    },
  },
}));
vi.mock('../../spray/spray-wall-link-board', () => ({ fetchSprayWallBoardFromLink }));
vi.mock('../../board-share/redeem-board-share-link', () => ({ fetchBoardFromShareLink }));
vi.mock('../../auth-store', () => ({
  captureAuthCredentialGeneration: () => 0,
  isAuthCredentialGenerationCurrent: () => credentialState.current,
}));
vi.mock('../../graphql/hooks', () => ({
  useClimb: (variables: unknown) => {
    climbQueryVariables.current.push(variables);
    return variables ? climbQuery.current : { data: undefined, isError: false, isSuccess: false };
  },
  useCreateBoard: () => ({ mutateAsync: createBoardMutateAsync }),
  fetchAllMyOwnedBoards,
  fetchBoardByUuid,
  fetchBoardBySlug,
}));
vi.mock('../../graphql/hooks/fetch-all-my-owned-boards', () => ({ fetchAllMyOwnedBoards }));
vi.mock('../../graphql/use-active-board', () => ({ useSetActiveBoard: () => setActiveBoard }));
vi.mock('../../active-board-store', () => ({ getStoredActiveBoard }));
vi.mock('../../../settings/offline-boards', () => ({ getOfflineBoards }));
vi.mock('../../../providers/auth-provider', () => ({ useAuth: () => authState.current }));
vi.mock('../../../providers/drawer-host-provider', () => ({ useDrawerHost: () => ({ openPlayDrawer }) }));
// Only `resolveBoardForSession` is stubbed — the local-match tests below want the
// real config parser and owned-board matcher, and the tests that assert the
// create/slug paths hand the real resolver back in (see `useRealResolver`).
vi.mock('../../board-path-to-user-board', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../board-path-to-user-board')>()),
  resolveBoardForSession,
}));
vi.mock('../../open-climb-in-play-drawer', () => ({ openClimbInPlayDrawer }));
vi.mock('../../launch-hold', async () => {
  const { useSyncExternalStore } = await import('react');
  const subscribe = (listener: () => void) => {
    launchHold.listeners.add(listener);
    return () => launchHold.listeners.delete(listener);
  };
  return { useLaunchHoldReleased: () => useSyncExternalStore(subscribe, () => launchHold.released) };
});
// The platform switch, as a mutable so one suite can exercise both forks. A
// getter (not a captured value) because the hook reads the constant on every
// render and the mock factory runs once.
vi.mock('../anonymous-auth-gate', () => ({
  get RELAXES_ANONYMOUS_ROUTES() {
    return gateState.relaxesRoutes;
  },
  isAnonymousReadOnlyLocation: () => false,
  buildLoginHrefWithReturn: () => '/auth/login',
  readPostLoginReturnHref: () => null,
}));

const { useBoardRouteTarget } = await import('../use-board-route-target');
const { resolveBoardForSession: realResolveBoardForSession } = await vi.importActual<
  typeof import('../../board-path-to-user-board')
>('../../board-path-to-user-board');

const CLIMB_UUID = '0A1B2C3D4E5F60718293A4B5C6D7E8F9';
const OTHER_CLIMB_UUID = 'F9E8D7C6B5A4938271605F4E3D2C1B0A';
const KILTER_BOARD = { boardName: 'kilter' as const, layoutId: 1, sizeId: 10, setIds: '1,20', angle: 40 };
const KILTER_CLIMB: BoardRouteTarget = { kind: 'climb', board: KILTER_BOARD, climbUuid: CLIMB_UUID };
const RESOLVED_BOARD = {
  uuid: 'board-uuid',
  ownerId: 'viewer-1',
  boardType: 'kilter',
  layoutId: 1,
  sizeId: 10,
  setIds: '1,20',
  angle: 40,
} as unknown as UserBoard;

/** A UserBoard on the tuple URL's config unless overridden — angle deliberately not 40. */
function board(overrides: Partial<UserBoard> & { uuid: string }): UserBoard {
  return {
    slug: overrides.uuid,
    ownerId: 'viewer-1',
    boardType: 'kilter',
    layoutId: 1,
    sizeId: 10,
    setIds: '1,20',
    angle: 20,
    ...overrides,
  } as unknown as UserBoard;
}

/** Hand the real resolver back to the hook, for the create / slug branches. */
function useRealResolver() {
  resolveBoardForSession.mockImplementation(realResolveBoardForSession);
}

/** A promise the test releases, for holding a resolve open across re-renders. */
function deferredBoard(board: UserBoard) {
  let release = () => {};
  const promise = new Promise<UserBoard>((resolve) => {
    release = () => resolve(board);
  });
  return { promise, release: () => release() };
}

/** The BOARD_DUPLICATE_CONFIG shape graphql-request throws, as the backend sends it. */
function duplicateBoardRejection(existingBoardUuid: string) {
  return {
    response: {
      errors: [
        { message: 'You already have this board', extensions: { code: 'BOARD_DUPLICATE_CONFIG', existingBoardUuid } },
      ],
    },
  };
}

function Harness({
  target,
  mode,
  activationIntent,
  onHandedOff,
  anonymousClimbEnabled,
  wallUuid,
  inviteToken,
}: {
  target: BoardRouteTarget | null;
  mode?: 'deep-link' | 'in-app';
  activationIntent?: string | string[];
  onHandedOff?: () => void;
  anonymousClimbEnabled?: boolean;
  wallUuid?: string | string[];
  inviteToken?: string | string[];
}) {
  const { status, climb, boardConfig, isAngleAdjustable } = useBoardRouteTarget(target, {
    mode,
    activationIntent,
    onHandedOff,
    anonymousClimbEnabled,
    wallUuid,
    inviteToken,
  });
  return createElement('span', {
    'data-status': status,
    'data-climb': climb?.uuid ?? '',
    'data-board-config': boardConfig ? JSON.stringify(boardConfig) : '',
    'data-angle-adjustable': String(isAngleAdjustable),
  });
}

function statusOf(container: HTMLElement): string | null {
  return container.querySelector('span')?.getAttribute('data-status') ?? null;
}

/** The climb the hook hands the route to draw — only ever set anonymously. */
function climbOf(container: HTMLElement): string | null {
  return container.querySelector('span')?.getAttribute('data-climb') ?? null;
}

/** Whether the drawer should offer the angle pill for this board. */
function angleAdjustableOf(container: HTMLElement): string | null {
  return container.querySelector('span')?.getAttribute('data-angle-adjustable') ?? null;
}

/** The board config it draws against, parsed back from the harness. */
function boardConfigOf(container: HTMLElement): unknown {
  const serialised = container.querySelector('span')?.getAttribute('data-board-config');
  return serialised ? JSON.parse(serialised) : null;
}

beforeEach(() => {
  rollout.enabled = false;
  vi.clearAllMocks();
  // `clearAllMocks` wipes calls, not implementations — and one case below gives
  // `replace` a real one that unmounts the harness.
  setActiveBoard.mockReset().mockResolvedValue(true);
  router.replace.mockReset();
  router.back.mockReset();
  openClimbInPlayDrawer.mockReset();
  router.canGoBack.mockReturnValue(true);
  resolveBoardForSession.mockResolvedValue(RESOLVED_BOARD);
  fetchAllMyOwnedBoards.mockResolvedValue({ viewerId: 'viewer-1', boards: [] });
  fetchBoardByUuid.mockResolvedValue(null);
  fetchBoardBySlug.mockResolvedValue(null);
  fetchSprayWallBoardFromLink.mockReset().mockResolvedValue(null);
  fetchBoardFromShareLink.mockReset().mockResolvedValue(null);
  credentialState.current = true;
  getStoredActiveBoard.mockResolvedValue(null);
  getOfflineBoards.mockReturnValue([]);
  climbQuery.current = { data: undefined, isError: false, isSuccess: false };
  climbQueryVariables.current = [];
  authState.current = { isAuthenticated: true, isLoading: false };
  gateState.relaxesRoutes = false;
  launchHold.released = true;
  launchHold.listeners.clear();
  connectivity.isOnline = true;
  connectivity.listeners.clear();
});

describe('useBoardRouteTarget', () => {
  const WALL_UUID = '11111111-2222-3333-4444-555555555555';
  const INVITE_TOKEN = 'Ab3_dE-fGhIjKlMnOpQrSt';

  it('waits for the launch gate before resolving an invite that can show a Join dialog', async () => {
    useRealResolver();
    launchHold.released = false;
    const memberBoard = board({ uuid: 'friends-board', slug: 'friends-garage', angle: 35 });
    fetchBoardFromShareLink.mockResolvedValue(memberBoard);
    render(
      createElement(Harness, {
        target: { kind: 'slug-list', slug: 'friends-garage', angle: null },
        inviteToken: INVITE_TOKEN,
      }),
    );
    await act(async () => {});
    expect(fetchBoardFromShareLink).not.toHaveBeenCalled();
    await act(async () => {
      launchHold.release();
    });
    await waitFor(() => expect(fetchBoardFromShareLink).toHaveBeenCalledOnce());
    expect(setActiveBoard).toHaveBeenCalledWith(memberBoard, expect.any(Function));
  });

  it("redeems a board share link's token before adopting the board it names", async () => {
    useRealResolver();
    const memberBoard = board({ uuid: 'friends-board', slug: 'friends-garage', angle: 35 });
    fetchBoardFromShareLink.mockResolvedValue(memberBoard);
    render(
      createElement(Harness, {
        target: { kind: 'slug-list', slug: 'friends-garage', angle: null },
        inviteToken: INVITE_TOKEN,
      }),
    );

    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/(tabs)/climbs'));
    expect(fetchBoardFromShareLink).toHaveBeenCalledWith(
      INVITE_TOKEN,
      'friends-garage',
      expect.any(Function),
      undefined,
      expect.any(Function),
      expect.any(Function),
    );
    expect(setActiveBoard).toHaveBeenCalledWith(memberBoard, expect.any(Function));
    // The plain slug read is only the fallback the redeem step is handed.
    expect(fetchBoardBySlug).not.toHaveBeenCalled();
    expect(createBoardMutateAsync).not.toHaveBeenCalled();
  });

  it('does not adopt an invite board if credentials change between helper return and outer adoption', async () => {
    useRealResolver();
    const memberBoard = board({ uuid: 'friends-board', slug: 'friends-garage' });
    fetchBoardFromShareLink.mockImplementationOnce(() => {
      // The helper finished its own credential check; the outer resolver still
      // has an await boundary before it can adopt the returned board.
      queueMicrotask(() => {
        credentialState.current = false;
      });
      return Promise.resolve(memberBoard);
    });
    render(
      createElement(Harness, {
        target: { kind: 'slug-list', slug: 'friends-garage', angle: null },
        inviteToken: INVITE_TOKEN,
      }),
    );
    await waitFor(() => expect(fetchBoardFromShareLink).toHaveBeenCalledOnce());
    await act(async () => {});
    expect(setActiveBoard).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('keeps the invite credential guard current through queued board persistence', async () => {
    useRealResolver();
    const memberBoard = board({ uuid: 'friends-board', slug: 'friends-garage' });
    fetchBoardFromShareLink.mockResolvedValueOnce(memberBoard);
    setActiveBoard.mockImplementationOnce(async (_board, operationIsCurrent) => {
      expect(operationIsCurrent?.()).toBe(true);
      credentialState.current = false;
      expect(operationIsCurrent?.()).toBe(false);
      return false;
    });
    render(
      createElement(Harness, {
        target: { kind: 'slug-list', slug: 'friends-garage', angle: null },
        inviteToken: INVITE_TOKEN,
      }),
    );
    await waitFor(() => expect(setActiveBoard).toHaveBeenCalledOnce());
    await act(async () => {});
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('falls back to the plain board link when the share link opens nothing', async () => {
    useRealResolver();
    const publicBoard = board({ uuid: 'now-public', slug: 'friends-garage' });
    fetchBoardBySlug.mockResolvedValue(publicBoard);
    fetchBoardFromShareLink.mockImplementation(
      async (_token: string, slug: string, fallback: (slug: string) => Promise<UserBoard | null>) => fallback(slug),
    );
    render(
      createElement(Harness, {
        target: { kind: 'slug-list', slug: 'friends-garage', angle: null },
        inviteToken: INVITE_TOKEN,
      }),
    );

    await waitFor(() => expect(setActiveBoard).toHaveBeenCalledWith(publicBoard, expect.any(Function)));
    expect(fetchBoardBySlug).toHaveBeenCalledWith('friends-garage');
  });

  it('never sends a malformed token to the server', async () => {
    useRealResolver();
    fetchBoardBySlug.mockResolvedValue(board({ uuid: 'garage', slug: 'garage' }));
    render(
      createElement(Harness, {
        target: { kind: 'slug-list', slug: 'garage', angle: null },
        inviteToken: 'not-a-token',
      }),
    );
    await waitFor(() => expect(setActiveBoard).toHaveBeenCalled());
    expect(fetchBoardFromShareLink).not.toHaveBeenCalled();
    expect(fetchBoardBySlug).toHaveBeenCalledWith('garage');
  });

  it('awaits a shared-wall capability and adopts its board without a slug lookup', async () => {
    useRealResolver();
    const wallBoard = board({ uuid: 'wall-board', slug: 'unlisted-wall', boardType: 'spray', layoutId: 4242 });
    const pending = deferredBoard(wallBoard);
    fetchSprayWallBoardFromLink.mockReturnValue(pending.promise);
    const { container } = render(
      createElement(Harness, {
        target: { kind: 'slug-list', slug: 'unlisted-wall', angle: 40 },
        wallUuid: WALL_UUID,
      }),
    );

    await waitFor(() =>
      expect(fetchSprayWallBoardFromLink).toHaveBeenCalledWith(routeQueryClient, WALL_UUID, 'unlisted-wall'),
    );
    expect(statusOf(container)).toBe('resolving');
    expect(setActiveBoard).not.toHaveBeenCalled();
    await act(async () => pending.release());
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/(tabs)/climbs'));
    expect(setActiveBoard).toHaveBeenCalledWith({ ...wallBoard, angle: 40 }, expect.any(Function));
    expect(fetchBoardBySlug).not.toHaveBeenCalled();
    expect(fetchAllMyOwnedBoards).not.toHaveBeenCalled();
    expect(createBoardMutateAsync).not.toHaveBeenCalled();
  });

  it('previews a capability-authorized climb without adopting the wall or changing its angle', async () => {
    useRealResolver();
    const wallBoard = board({
      uuid: WALL_UUID,
      slug: 'public-wall',
      boardType: 'spray',
      isPublic: true,
      layoutId: 4242,
      sizeId: 4242,
      setIds: '4242',
    });
    fetchSprayWallBoardFromLink.mockResolvedValue(wallBoard);
    climbQuery.current = { data: { uuid: CLIMB_UUID }, isError: false, isSuccess: true };
    const target = { kind: 'slug-climb', slug: wallBoard.slug, angle: 40, climbUuid: CLIMB_UUID } as const;
    render(createElement(Harness, { target, wallUuid: WALL_UUID }));

    await waitFor(() => expect(openClimbInPlayDrawer).toHaveBeenCalledTimes(1));
    expect(climbQueryVariables.current).toContainEqual(
      expect.objectContaining({ climbUuid: CLIMB_UUID, layoutId: 4242, sprayWallUuid: WALL_UUID }),
    );
    expect(setActiveBoard).not.toHaveBeenCalled();
    expect(openClimbInPlayDrawer).toHaveBeenCalledWith(
      {
        kind: 'climb',
        climb: { uuid: CLIMB_UUID },
        boardConfig: { boardName: 'spray', layoutId: 4242, sizeId: 4242, setIds: '4242', angle: 40 },
      },
      { openPlayDrawer, router },
      { preview: true, sharedClimb: true, sharedBoard: wallBoard },
    );
    expect(fetchBoardBySlug).not.toHaveBeenCalled();
    expect(createBoardMutateAsync).not.toHaveBeenCalled();
  });

  it.each(['slug-list', 'slug-climb'] as const)(
    'does not use a cached wall when a %s capability is denied',
    async (kind) => {
      useRealResolver();
      getStoredActiveBoard.mockResolvedValue(board({ uuid: 'old-wall', slug: 'unlisted-wall', boardType: 'spray' }));
      const target = { kind, slug: 'unlisted-wall', angle: null, climbUuid: CLIMB_UUID };
      const { container } = render(createElement(Harness, { target, wallUuid: WALL_UUID }));
      await waitFor(() => expect(statusOf(container)).toBe('not-found'));
      expect(setActiveBoard).not.toHaveBeenCalled();
      expect(getStoredActiveBoard).not.toHaveBeenCalled();
      expect(fetchBoardBySlug).not.toHaveBeenCalled();
      expect(openClimbInPlayDrawer).not.toHaveBeenCalled();
      expect(climbQueryVariables.current.every((variables) => variables === null)).toBe(true);
    },
  );

  it.each([true, false])(
    'heals a rejected capability after reconnecting (initially online: %s)',
    async (initiallyOnline) => {
      useRealResolver();
      connectivity.isOnline = initiallyOnline;
      const wallBoard = board({ uuid: WALL_UUID, slug: 'unlisted-wall', boardType: 'spray', angle: 25 });
      getStoredActiveBoard.mockResolvedValue(wallBoard);
      getOfflineBoards.mockReturnValue([wallBoard]);
      fetchSprayWallBoardFromLink.mockRejectedValueOnce(new TypeError('Network request failed'));
      const { container } = render(
        createElement(Harness, {
          target: { kind: 'slug-list', slug: 'unlisted-wall', angle: null },
          wallUuid: WALL_UUID,
        }),
      );

      await waitFor(() => expect(statusOf(container)).toBe('not-found'));
      await act(async () => {});
      expect(fetchSprayWallBoardFromLink).toHaveBeenCalledTimes(1);
      expect(setActiveBoard).not.toHaveBeenCalled();
      expect(router.replace).not.toHaveBeenCalled();
      expect(getStoredActiveBoard).not.toHaveBeenCalled();
      expect(getOfflineBoards).not.toHaveBeenCalled();
      expect(fetchBoardBySlug).not.toHaveBeenCalled();
      expect(fetchAllMyOwnedBoards).not.toHaveBeenCalled();
      expect(createBoardMutateAsync).not.toHaveBeenCalled();

      if (initiallyOnline) {
        act(() => {
          connectivity.isOnline = false;
          for (const listener of connectivity.listeners) {
            listener(false);
          }
        });
      }
      fetchSprayWallBoardFromLink.mockResolvedValue(wallBoard);
      act(() => connectivity.goOnline());
      await waitFor(() => expect(setActiveBoard).toHaveBeenCalledWith(wallBoard, expect.any(Function)));
      await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/(tabs)/climbs'));
      expect(fetchSprayWallBoardFromLink).toHaveBeenCalledTimes(2);
      expect(fetchSprayWallBoardFromLink).toHaveBeenLastCalledWith(routeQueryClient, WALL_UUID, 'unlisted-wall');
    },
  );

  it('retries the same slug when a different wall capability arrives', async () => {
    useRealResolver();
    const target: BoardRouteTarget = { kind: 'slug-list', slug: 'unlisted-wall', angle: null };
    const { container, rerender } = render(createElement(Harness, { target, wallUuid: WALL_UUID }));
    await waitFor(() => expect(statusOf(container)).toBe('not-found'));
    const nextUuid = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
    const wallBoard = board({ uuid: 'wall-board', slug: 'unlisted-wall', boardType: 'spray' });
    fetchSprayWallBoardFromLink.mockResolvedValue(wallBoard);
    rerender(createElement(Harness, { target, wallUuid: nextUuid }));
    await waitFor(() => expect(setActiveBoard).toHaveBeenCalledWith(wallBoard, expect.any(Function)));
    expect(fetchSprayWallBoardFromLink).toHaveBeenLastCalledWith(routeQueryClient, nextUuid, 'unlisted-wall');
  });

  it('does not retry a pending capability on reconnect because an earlier capability failed', async () => {
    useRealResolver();
    connectivity.isOnline = false;
    const target: BoardRouteTarget = { kind: 'slug-list', slug: 'unlisted-wall', angle: null };
    fetchSprayWallBoardFromLink.mockRejectedValueOnce(new TypeError('Network request failed'));
    const { container, rerender } = render(createElement(Harness, { target, wallUuid: WALL_UUID }));
    await waitFor(() => expect(statusOf(container)).toBe('not-found'));

    const nextUuid = 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee';
    const wallBoard = board({ uuid: nextUuid, slug: 'unlisted-wall', boardType: 'spray' });
    const pending = deferredBoard(wallBoard);
    fetchSprayWallBoardFromLink.mockReturnValue(pending.promise);
    rerender(createElement(Harness, { target, wallUuid: nextUuid }));
    await waitFor(() => expect(fetchSprayWallBoardFromLink).toHaveBeenCalledTimes(2));
    expect(statusOf(container)).toBe('resolving');

    await act(async () => connectivity.goOnline());
    expect(fetchSprayWallBoardFromLink).toHaveBeenCalledTimes(2);
    expect(resolveBoardForSession).toHaveBeenCalledTimes(2);
    expect(setActiveBoard).not.toHaveBeenCalled();
    await act(async () => pending.release());
    await waitFor(() => expect(setActiveBoard).toHaveBeenCalledWith(wallBoard, expect.any(Function)));
    expect(setActiveBoard).toHaveBeenCalledTimes(1);
    expect(fetchSprayWallBoardFromLink).toHaveBeenCalledTimes(2);
  });

  it('waits for the session before redeeming a private-wall capability', async () => {
    authState.current = { isAuthenticated: false, isLoading: true };
    const target: BoardRouteTarget = { kind: 'slug-list', slug: 'private-wall', angle: null };
    const { rerender } = render(createElement(Harness, { target, wallUuid: WALL_UUID }));
    expect(resolveBoardForSession).not.toHaveBeenCalled();
    authState.current = { isAuthenticated: true, isLoading: false };
    rerender(createElement(Harness, { target, wallUuid: WALL_UUID }));
    await waitFor(() => expect(resolveBoardForSession).toHaveBeenCalledTimes(1));
  });

  it('does not adopt a capability response after credentials changed', async () => {
    useRealResolver();
    const wallBoard = board({ uuid: 'wall-board', slug: 'unlisted-wall', boardType: 'spray' });
    const pending = deferredBoard(wallBoard);
    fetchSprayWallBoardFromLink.mockReturnValue(pending.promise);
    render(
      createElement(Harness, {
        target: { kind: 'slug-list', slug: 'unlisted-wall', angle: null },
        wallUuid: WALL_UUID,
      }),
    );
    await waitFor(() => expect(fetchSprayWallBoardFromLink).toHaveBeenCalledTimes(1));
    credentialState.current = false;
    await act(async () => pending.release());
    expect(setActiveBoard).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('adopts the URL board and lands on the climbs tab for a list URL', async () => {
    const { container } = render(
      createElement(Harness, { target: { kind: 'list', board: KILTER_BOARD } as BoardRouteTarget }),
    );

    expect(statusOf(container)).toBe('resolving');
    await waitFor(() => expect(setActiveBoard).toHaveBeenCalledWith(RESOLVED_BOARD));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/(tabs)/climbs'));
    expect(resolveBoardForSession).toHaveBeenCalledWith('kilter/1/10/1,20/40', expect.anything());
  });

  it.each([
    'boulders-on-shoulders-1A5D4FC09FE34D5C98AB69C7B81A475B',
    'lightest-pair-of-shorts-A6E04278AE294E03AD9DD2A8E0CDE31F',
  ])('previews a shared Homewall climb on its 10x12 without replacing the 7x10 (%s)', async (segment) => {
    const url = `https://www.boardsesh.com/kilter/homewall/10x12-full-ride/main-kicker_main_aux-kicker_aux/35/view/${segment}`;
    const [, boardName, layoutId, sizeId, setIds, angle, , climbSegment] = parseBoardLinkPath(url)!.split('/');
    const target = buildBoardClimbTarget({ boardName, layoutId, sizeId, setIds, angle }, 'view', climbSegment);
    const climb = { uuid: segment.slice(-32) };
    getStoredActiveBoard.mockResolvedValue(
      board({ uuid: 'current', layoutId: 8, sizeId: 17, setIds: '26,27', angle: 40 }),
    );
    climbQuery.current = { data: climb, isError: false, isSuccess: true };

    render(createElement(Harness, { target }));

    const boardConfig = { boardName: 'kilter', layoutId: 8, sizeId: 25, setIds: '26,27,28,29', angle: 35 };
    await waitFor(() => expect(openClimbInPlayDrawer).toHaveBeenCalledTimes(1));
    expect(climbQueryVariables.current).toContainEqual({ ...boardConfig, climbUuid: climb.uuid });
    expect(openClimbInPlayDrawer).toHaveBeenCalledWith(
      { kind: 'climb', climb, boardConfig },
      { openPlayDrawer, router },
      { preview: true, sharedClimb: true },
    );
    expect(resolveBoardForSession).not.toHaveBeenCalled();
    expect(fetchAllMyOwnedBoards).not.toHaveBeenCalled();
    expect(createBoardMutateAsync).not.toHaveBeenCalled();
    expect(setActiveBoard).not.toHaveBeenCalled();
  });

  // `/play` is a root modal, which iOS presents ABOVE the launch update
  // placeholder. A cold-start climb link must not open a usable player while
  // the gate may still reload (#6006).
  it('holds the hand-off until launch is ready, then opens the drawer once', async () => {
    launchHold.released = false;
    climbQuery.current = { data: { uuid: CLIMB_UUID }, isError: false, isSuccess: true };

    render(createElement(Harness, { target: KILTER_CLIMB }));

    expect(setActiveBoard).not.toHaveBeenCalled();
    expect(openClimbInPlayDrawer).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();

    act(() => launchHold.release());

    await waitFor(() => expect(openClimbInPlayDrawer).toHaveBeenCalledTimes(1));
    expect(router.replace).toHaveBeenCalledTimes(1);
  });

  // Opening the drawer navigates to `/play`. A deep link has nothing behind it,
  // so it leaves by replacing the current route — do that after the open and the
  // replace lands on `/play` itself, dropping the drawer and leaving the user on
  // a bare climbs tab.
  it('waits for auth, then replaces the redirector before previewing with no active board', async () => {
    authState.current = { isAuthenticated: false, isLoading: true };
    climbQuery.current = { data: { uuid: CLIMB_UUID }, isError: false, isSuccess: true };

    const { rerender } = render(createElement(Harness, { target: KILTER_CLIMB }));
    expect(openClimbInPlayDrawer).not.toHaveBeenCalled();
    expect(climbQueryVariables.current).toEqual([null]);
    authState.current = { isAuthenticated: true, isLoading: false };
    rerender(createElement(Harness, { target: KILTER_CLIMB }));

    await waitFor(() => expect(openClimbInPlayDrawer).toHaveBeenCalledTimes(1));
    expect(setActiveBoard).not.toHaveBeenCalled();
    expect(createBoardMutateAsync).not.toHaveBeenCalled();
    const [replaceOrder] = router.replace.mock.invocationCallOrder;
    const [openOrder] = openClimbInPlayDrawer.mock.invocationCallOrder;
    expect(replaceOrder).toBeLessThan(openOrder);
  });

  // The in-app pop leaves FIRST, for the same reason the replace does: opening
  // navigates to `/play`, and `back()` acts on whatever is on top. Asserted
  // against a modelled stack rather than call order, because call order is
  // exactly what the old, broken version got right — it opened the drawer and
  // then popped it straight back off, stranding the redirector on its spinner.
  it('pops the redirector without dismissing the drawer it just opened', async () => {
    climbQuery.current = { data: { uuid: CLIMB_UUID }, isError: false, isSuccess: true };
    const stack = ['/(tabs)/climbs/[climbUuid]'];
    openClimbInPlayDrawer.mockImplementation(() => {
      stack.push('/play');
    });
    router.back.mockImplementation(() => {
      stack.pop();
    });

    render(
      createElement(Harness, {
        target: { kind: 'climb', board: KILTER_BOARD, climbUuid: CLIMB_UUID } as BoardRouteTarget,
        mode: 'in-app',
      }),
    );

    await waitFor(() => expect(openClimbInPlayDrawer).toHaveBeenCalledTimes(1));
    expect(router.back).toHaveBeenCalled();
    expect(stack).toEqual(['/play']);
  });

  // A second URL through the same mounted screen is what the web build does when
  // a user taps a link to another climb: the route component is reused, so a
  // once-per-mount hand-off guard would leave them on the spinner.
  it('hands off again when a new target arrives on the same mounted screen', async () => {
    climbQuery.current = { data: { uuid: CLIMB_UUID }, isError: false, isSuccess: true };
    const { rerender } = render(createElement(Harness, { target: KILTER_CLIMB }));
    await waitFor(() => expect(openClimbInPlayDrawer).toHaveBeenCalledTimes(1));

    climbQuery.current = { data: { uuid: OTHER_CLIMB_UUID }, isError: false, isSuccess: true };
    rerender(
      createElement(Harness, {
        target: { kind: 'climb', board: KILTER_BOARD, climbUuid: OTHER_CLIMB_UUID } as BoardRouteTarget,
      }),
    );

    await waitFor(() => expect(openClimbInPlayDrawer).toHaveBeenCalledTimes(2));
    expect(openClimbInPlayDrawer.mock.calls[1][0]).toMatchObject({ climb: { uuid: OTHER_CLIMB_UUID } });
  });

  it('is not found when the URL did not parse', () => {
    const { container } = render(createElement(Harness, { target: null }));
    expect(statusOf(container)).toBe('not-found');
  });

  it('is not found when the board cannot be resolved', async () => {
    resolveBoardForSession.mockRejectedValue(new Error('dead slug'));

    const { container } = render(
      createElement(Harness, { target: { kind: 'slug-list', slug: 'gone', angle: null } as BoardRouteTarget }),
    );

    await waitFor(() => expect(statusOf(container)).toBe('not-found'));
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('stays on the spinner while the climb query is still settling', () => {
    const { container } = render(createElement(Harness, { target: KILTER_CLIMB }));

    expect(setActiveBoard).not.toHaveBeenCalled();
    expect(statusOf(container)).toBe('resolving');
    expect(openClimbInPlayDrawer).not.toHaveBeenCalled();
  });

  it('is not found once the climb query says the climb is gone', async () => {
    climbQuery.current = { data: undefined, isError: false, isSuccess: true };

    const { container } = render(createElement(Harness, { target: KILTER_CLIMB }));

    await waitFor(() => expect(statusOf(container)).toBe('not-found'));
    expect(setActiveBoard).not.toHaveBeenCalled();
    expect(createBoardMutateAsync).not.toHaveBeenCalled();
    expect(openClimbInPlayDrawer).not.toHaveBeenCalled();
  });

  // The in-app `ref` push carries a config the app already had; adopting it would
  // switch (or mint) a board just because the user tapped someone else's tick.
  it('leaves the active board alone and pops back for an in-app target', async () => {
    climbQuery.current = { data: { uuid: CLIMB_UUID }, isError: false, isSuccess: true };

    render(
      createElement(Harness, {
        target: { kind: 'climb', board: KILTER_BOARD, climbUuid: CLIMB_UUID } as BoardRouteTarget,
        mode: 'in-app',
      }),
    );

    await waitFor(() => expect(openClimbInPlayDrawer).toHaveBeenCalledTimes(1));
    expect(resolveBoardForSession).not.toHaveBeenCalled();
    expect(setActiveBoard).not.toHaveBeenCalled();
    expect(router.back).toHaveBeenCalled();
  });

  // #5254. The `ref` fallback is how a session / logbook tick with no `frames`
  // finishes its open, and that tap meant "put this climb up". Forcing preview
  // here made the same gesture light the wall or not depending on whether the
  // tick payload happened to carry frames.
  it('commits the climb when the opener asked for an active open', async () => {
    climbQuery.current = { data: { uuid: CLIMB_UUID }, isError: false, isSuccess: true };

    render(
      createElement(Harness, {
        target: { kind: 'climb', board: KILTER_BOARD, climbUuid: CLIMB_UUID } as BoardRouteTarget,
        mode: 'in-app',
        activationIntent: createClimbHandoffIntent({
          kind: 'climb',
          board: KILTER_BOARD,
          climbUuid: CLIMB_UUID,
        } as BoardRouteTarget),
      }),
    );

    await waitFor(() => expect(openClimbInPlayDrawer).toHaveBeenCalledTimes(1));
    expect(openClimbInPlayDrawer).toHaveBeenCalledWith(
      { kind: 'climb', climb: { uuid: CLIMB_UUID }, boardConfig: KILTER_BOARD },
      expect.anything(),
      { preview: false },
    );
  });

  // Preview stays the default for everything that does not ask: pasted URLs,
  // and the `ref` callers that mean "show me this climb" (the moderation feed,
  // notification rows, the create screen's duplicate viewer).
  it('keeps the preview default for an in-app target that asks for nothing', async () => {
    climbQuery.current = { data: { uuid: CLIMB_UUID }, isError: false, isSuccess: true };

    render(
      createElement(Harness, {
        target: { kind: 'climb', board: KILTER_BOARD, climbUuid: CLIMB_UUID } as BoardRouteTarget,
        mode: 'in-app',
      }),
    );

    await waitFor(() => expect(openClimbInPlayDrawer).toHaveBeenCalledTimes(1));
    expect(openClimbInPlayDrawer).toHaveBeenCalledWith(expect.anything(), expect.anything(), { preview: true });
  });

  // A cold deep-link open lands while the session round-trip is still in flight.
  // Reading that as "signed out" skips the owned-boards wait below and mints a
  // duplicate of a board the user already has.
  it('waits for the session to settle before resolving a tuple URL', async () => {
    authState.current = { isAuthenticated: false, isLoading: true };
    fetchAllMyOwnedBoards.mockResolvedValue({ viewerId: 'viewer-1', boards: [RESOLVED_BOARD] });

    const { container, rerender } = render(
      createElement(Harness, { target: { kind: 'list', board: KILTER_BOARD } as BoardRouteTarget }),
    );

    expect(statusOf(container)).toBe('resolving');
    expect(resolveBoardForSession).not.toHaveBeenCalled();

    authState.current = { isAuthenticated: true, isLoading: false };
    rerender(createElement(Harness, { target: { kind: 'list', board: KILTER_BOARD } as BoardRouteTarget }));

    await waitFor(() => expect(resolveBoardForSession).toHaveBeenCalledTimes(1));
    expect(resolveBoardForSession).toHaveBeenCalledWith('kilter/1/10/1,20/40', expect.anything());
    // The list is handed over through the loader the resolver now owns, already
    // walked here so it isn't fetched twice.
    const [, deps] = resolveBoardForSession.mock.calls[0] as [string, { loadOwnedBoards: () => Promise<unknown> }];
    await expect(deps.loadOwnedBoards()).resolves.toEqual({ viewerId: 'viewer-1', boards: [RESOLVED_BOARD] });
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/(tabs)/climbs'));
  });

  // `/b/{slug}` resolves through the public boardBySlug query and never mints a
  // board, so it must not sit behind the session round-trip.
  it('resolves a slug URL without waiting for the session', async () => {
    authState.current = { isAuthenticated: false, isLoading: true };

    render(createElement(Harness, { target: { kind: 'slug-list', slug: 'the-gym', angle: 40 } as BoardRouteTarget }));

    await waitFor(() => expect(resolveBoardForSession).toHaveBeenCalledTimes(1));
  });

  it('skips the owned-board fetch entirely in in-app mode', async () => {
    climbQuery.current = { data: { uuid: CLIMB_UUID }, isError: false, isSuccess: true };

    render(
      createElement(Harness, {
        target: { kind: 'climb', board: KILTER_BOARD, climbUuid: CLIMB_UUID } as BoardRouteTarget,
        mode: 'in-app',
      }),
    );

    await waitFor(() => expect(openClimbInPlayDrawer).toHaveBeenCalledTimes(1));
    expect(fetchAllMyOwnedBoards).not.toHaveBeenCalled();
    expect(getStoredActiveBoard).not.toHaveBeenCalled();
  });

  it('does not mint a duplicate board when the owned-board list could not be loaded', async () => {
    fetchAllMyOwnedBoards.mockRejectedValue(new Error('network down'));

    const { container } = render(
      createElement(Harness, { target: { kind: 'list', board: KILTER_BOARD } as BoardRouteTarget }),
    );

    await waitFor(() => expect(statusOf(container)).toBe('not-found'));
    expect(resolveBoardForSession).not.toHaveBeenCalled();
  });

  // The pagination itself is pinned in `fetch-all-my-boards.test.ts`; what this
  // The verified list snapshot is threaded into the real resolver without a
  // second request, and a current-owner match is adopted at the URL angle.
  it('reuses a matching owned board from anywhere in the list, at the URL angle', async () => {
    useRealResolver();
    const lastBoard = board({ uuid: 'last-in-list' });
    const nonMatching = Array.from({ length: 50 }, (_, index) => board({ uuid: `other-${index}`, sizeId: 99 }));
    fetchAllMyOwnedBoards.mockResolvedValue({ viewerId: 'viewer-1', boards: [...nonMatching, lastBoard] });

    render(createElement(Harness, { target: { kind: 'list', board: KILTER_BOARD } as BoardRouteTarget }));

    await waitFor(() => expect(setActiveBoard).toHaveBeenCalledTimes(1));
    // Adopted at the URL's angle, not the board's stored 20.
    expect(setActiveBoard).toHaveBeenCalledWith({ ...lastBoard, angle: 40 });
    expect(createBoardMutateAsync).not.toHaveBeenCalled();
  });

  it('chooses the authenticated owner match over a followed physical wall', async () => {
    useRealResolver();
    getStoredActiveBoard.mockResolvedValue(board({ uuid: 'different-active', boardType: 'tension' }));
    const followed = board({ uuid: 'followed-first', ownerId: 'another-viewer', isOwned: true });
    const owned = board({ uuid: 'viewer-wall', isOwned: false });
    fetchAllMyOwnedBoards.mockResolvedValue({ viewerId: 'viewer-1', boards: [followed, owned] });

    render(createElement(Harness, { target: { kind: 'list', board: KILTER_BOARD } as BoardRouteTarget }));

    await waitFor(() => expect(setActiveBoard).toHaveBeenCalledWith({ ...owned, angle: 40 }));
    expect(createBoardMutateAsync).not.toHaveBeenCalled();
  });

  it('creates for the viewer when only a later followed row matches the URL', async () => {
    useRealResolver();
    const precedingBoards = Array.from({ length: 60 }, (_, index) => board({ uuid: `other-${index}`, sizeId: 99 }));
    const followedMatch = board({ uuid: 'followed-late', ownerId: 'another-viewer', isOwned: true });
    const created = board({ uuid: 'created-for-viewer', isOwned: false, angle: 40 });
    fetchAllMyOwnedBoards.mockResolvedValue({
      viewerId: 'viewer-1',
      boards: [...precedingBoards, followedMatch],
    });
    createBoardMutateAsync.mockResolvedValue(created);

    render(createElement(Harness, { target: { kind: 'list', board: KILTER_BOARD } as BoardRouteTarget }));

    await waitFor(() => expect(setActiveBoard).toHaveBeenCalledWith({ ...created, angle: 40 }));
    expect(createBoardMutateAsync).toHaveBeenCalledTimes(1);
    expect(setActiveBoard).not.toHaveBeenCalledWith(expect.objectContaining({ uuid: 'followed-late' }));
  });

  // The list walk closes the common case but not the race — a board created on
  // another device between the walk and the create still lands as
  // BOARD_DUPLICATE_CONFIG, and the error names the board to use.
  it('adopts the existing board when createBoard rejects as a duplicate', async () => {
    useRealResolver();
    const existingBoard = board({ uuid: 'existing-uuid' });
    createBoardMutateAsync.mockRejectedValue(duplicateBoardRejection('existing-uuid'));
    fetchBoardByUuid.mockResolvedValue(existingBoard);

    const { container } = render(
      createElement(Harness, { target: { kind: 'list', board: KILTER_BOARD } as BoardRouteTarget }),
    );

    await waitFor(() => expect(setActiveBoard).toHaveBeenCalledTimes(1));
    expect(fetchBoardByUuid).toHaveBeenCalledWith('existing-uuid');
    expect(setActiveBoard).toHaveBeenCalledWith({ ...existingBoard, angle: 40 });
    // A recovered duplicate is a successful hand-off, not a dead end.
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/(tabs)/climbs'));
    expect(statusOf(container)).not.toBe('not-found');
  });

  // The headline optimization: the deep link almost always names the wall the
  // user is already on, and matching it skips the owned-list round trip
  // entirely. Asserting the SKIP is the point — resolving correctly via the
  // server list would pass without the shortcut existing at all.
  it('adopts a matching stored active board online without fetching the owned list', async () => {
    const activeBoard = board({ uuid: 'active-uuid', ownerId: 'another-viewer', isOwned: false });
    getStoredActiveBoard.mockResolvedValue(activeBoard);

    render(createElement(Harness, { target: { kind: 'list', board: KILTER_BOARD } as BoardRouteTarget }));

    await waitFor(() => expect(setActiveBoard).toHaveBeenCalledWith({ ...activeBoard, angle: 40 }));
    expect(fetchAllMyOwnedBoards).not.toHaveBeenCalled();
    expect(resolveBoardForSession).not.toHaveBeenCalled();
  });

  // The stored active board is the board the rest of the app is already pointed
  // at, so a URL that matches it needs no network at all — which is what makes a
  // cold offline open resolve instead of spinning.
  it('adopts the stored active board offline without touching the network', async () => {
    connectivity.isOnline = false;
    const activeBoard = board({ uuid: 'active-uuid' });
    getStoredActiveBoard.mockResolvedValue(activeBoard);

    render(createElement(Harness, { target: { kind: 'list', board: KILTER_BOARD } as BoardRouteTarget }));

    await waitFor(() => expect(setActiveBoard).toHaveBeenCalledWith({ ...activeBoard, angle: 40 }));
    expect(fetchAllMyOwnedBoards).not.toHaveBeenCalled();
    expect(resolveBoardForSession).not.toHaveBeenCalled();
  });

  it('falls back to a downloaded board card when offline', async () => {
    connectivity.isOnline = false;
    const downloadedBoard = board({ uuid: 'downloaded-uuid' });
    getOfflineBoards.mockReturnValue([downloadedBoard]);

    render(createElement(Harness, { target: { kind: 'list', board: KILTER_BOARD } as BoardRouteTarget }));

    await waitFor(() => expect(setActiveBoard).toHaveBeenCalledWith({ ...downloadedBoard, angle: 40 }));
    expect(fetchAllMyOwnedBoards).not.toHaveBeenCalled();
  });

  // Offline with nothing local can never resolve: the list walk and CREATE_BOARD
  // both need the network. It has to fail rather than await a request React
  // Query pauses, or the route spins forever.
  it('is not found offline when no local board matches', async () => {
    connectivity.isOnline = false;

    const { container } = render(
      createElement(Harness, { target: { kind: 'list', board: KILTER_BOARD } as BoardRouteTarget }),
    );

    await waitFor(() => expect(statusOf(container)).toBe('not-found'));
    expect(fetchAllMyOwnedBoards).not.toHaveBeenCalled();
    expect(resolveBoardForSession).not.toHaveBeenCalled();
  });

  // Online the server list stays authoritative: the local shortcut only applies
  // when the active board actually matches the URL.
  it('falls through to the full owned list when the active board does not match', async () => {
    useRealResolver();
    getStoredActiveBoard.mockResolvedValue(board({ uuid: 'tension-uuid', boardType: 'tension' }));
    const ownedBoard = board({ uuid: 'owned-uuid' });
    fetchAllMyOwnedBoards.mockResolvedValue({ viewerId: 'viewer-1', boards: [ownedBoard] });

    render(createElement(Harness, { target: { kind: 'list', board: KILTER_BOARD } as BoardRouteTarget }));

    await waitFor(() => expect(setActiveBoard).toHaveBeenCalledWith({ ...ownedBoard, angle: 40 }));
    expect(fetchAllMyOwnedBoards).toHaveBeenCalledTimes(1);
    expect(createBoardMutateAsync).not.toHaveBeenCalled();
  });

  // Online, a stale card (board deleted on another device, not pruned yet) must
  // never be adopted — its uuid is one the backend no longer knows.
  it('ignores downloaded board cards while online', async () => {
    useRealResolver();
    getOfflineBoards.mockReturnValue([board({ uuid: 'stale-card' })]);
    const ownedBoard = board({ uuid: 'owned-uuid' });
    fetchAllMyOwnedBoards.mockResolvedValue({ viewerId: 'viewer-1', boards: [ownedBoard] });

    render(createElement(Harness, { target: { kind: 'list', board: KILTER_BOARD } as BoardRouteTarget }));

    await waitFor(() => expect(setActiveBoard).toHaveBeenCalledWith({ ...ownedBoard, angle: 40 }));
  });

  // The named form gets the same local-first treatment, and keeps the named-path
  // angle rule: the URL's angle wins, the board's own is the fallback.
  it('resolves a slug URL from the stored active board while offline', async () => {
    useRealResolver();
    connectivity.isOnline = false;
    const namedBoard = board({ uuid: 'gym-uuid', slug: 'the-gym', angle: 25 });
    getStoredActiveBoard.mockResolvedValue(namedBoard);

    render(createElement(Harness, { target: { kind: 'slug-list', slug: 'the-gym', angle: 40 } as BoardRouteTarget }));

    await waitFor(() => expect(setActiveBoard).toHaveBeenCalledWith({ ...namedBoard, angle: 40 }));
    expect(fetchBoardBySlug).not.toHaveBeenCalled();
  });

  it('previews a downloaded slug offline but still adopts a later list link for that slug', async () => {
    useRealResolver();
    connectivity.isOnline = false;
    const gymBoard = board({ uuid: 'gym-uuid', slug: 'the-gym', angle: 25, isAngleAdjustable: false });
    getOfflineBoards.mockReturnValue([gymBoard]);
    climbQuery.current = { data: { uuid: CLIMB_UUID }, isError: false, isSuccess: true };
    const link = { slug: 'the-gym', angle: 40 };
    const target: BoardRouteTarget = { kind: 'slug-climb', ...link, climbUuid: CLIMB_UUID };
    const { rerender } = render(createElement(Harness, { target }));
    await waitFor(() => expect(openClimbInPlayDrawer).toHaveBeenCalledTimes(1));
    expect(openClimbInPlayDrawer.mock.calls[0][2].sharedBoard).toEqual(gymBoard);
    expect(openClimbInPlayDrawer.mock.calls[0][0].boardConfig.angle).toBe(40);
    expect(setActiveBoard).not.toHaveBeenCalled();
    expect(fetchBoardBySlug).not.toHaveBeenCalled();

    rerender(createElement(Harness, { target: { kind: 'slug-list', ...link } }));
    await waitFor(() => expect(setActiveBoard).toHaveBeenCalledWith({ ...gymBoard, angle: 40 }));
  });

  it('keeps the named board angle when a slug URL carries none', async () => {
    useRealResolver();
    connectivity.isOnline = false;
    const namedBoard = board({ uuid: 'gym-uuid', slug: 'the-gym', angle: 25 });
    getStoredActiveBoard.mockResolvedValue(namedBoard);

    render(createElement(Harness, { target: { kind: 'slug-list', slug: 'the-gym', angle: null } as BoardRouteTarget }));

    await waitFor(() => expect(setActiveBoard).toHaveBeenCalledWith(namedBoard));
  });

  // Failing fast offline replaced a paused React Query retryer that used to
  // resume on reconnect. The redirector renders a static not-found with no retry
  // affordance, so without healing here the first tap with no signal would be a
  // permanent dead end.
  it('re-resolves when the network comes back after an offline failure', async () => {
    connectivity.isOnline = false;

    const { container } = render(
      createElement(Harness, { target: { kind: 'list', board: KILTER_BOARD } as BoardRouteTarget }),
    );

    await waitFor(() => expect(statusOf(container)).toBe('not-found'));
    // The DOM commits before the reconnect watcher's passive error-ref update.
    // Flush that update before delivering the next external connectivity event.
    await act(async () => {});
    expect(fetchAllMyOwnedBoards).not.toHaveBeenCalled();

    fetchAllMyOwnedBoards.mockResolvedValue({ viewerId: 'viewer-1', boards: [RESOLVED_BOARD] });
    act(() => connectivity.goOnline());

    // The healed resolve is the longest await chain in this file — a local-board
    // probe, the owned-list walk and the resolver all have to settle before the
    // board is adopted. `waitFor`'s 1s default loses that race on a loaded CI
    // box (observed on PR #4418), so this one gets room. That allowance only
    // means anything because the `it` below raises the per-test budget past it:
    // Vitest's default is also 5s, so a 5s `waitFor` inside a 5s test can never
    // spend its own budget — the test dies first with "Test timed out in
    // 5000ms", which is how this kept flaking after #4418 supposedly fixed it.
    await waitFor(() => expect(setActiveBoard).toHaveBeenCalledWith(RESOLVED_BOARD), { timeout: 5000 });
    expect(fetchAllMyOwnedBoards).toHaveBeenCalledTimes(1);
    // The healed resolve hands off; the stale not-found is gone either way.
    expect(statusOf(container)).not.toBe('not-found');
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/(tabs)/climbs'));
    // Must exceed the 5s `waitFor` above; see the comment there.
  }, 15000);

  // A dead slug fails while ONLINE, so no offline→online transition can follow
  // it. Only a device that was genuinely offline gets a retry.
  it('leaves an online not-found alone when the online signal fires again', async () => {
    resolveBoardForSession.mockRejectedValue(new Error('dead slug'));

    const { container } = render(
      createElement(Harness, { target: { kind: 'slug-list', slug: 'gone', angle: null } as BoardRouteTarget }),
    );

    await waitFor(() => expect(statusOf(container)).toBe('not-found'));
    act(() => connectivity.goOnline());

    await waitFor(() => expect(resolveBoardForSession).toHaveBeenCalledTimes(1));
    expect(statusOf(container)).toBe('not-found');
  });

  // `onlineManager` reads online whenever NetInfo says `isConnected` — a captive
  // portal, a dead gym uplink, or a lost cold-start seed race all pass that test
  // while no request can actually reach the server. A walk that provably failed
  // to reach it is better evidence than the flag.
  it('probes downloaded cards when the owned-list walk fails on a lying connection', async () => {
    const downloadedBoard = board({ uuid: 'downloaded-uuid' });
    getOfflineBoards.mockReturnValue([downloadedBoard]);
    fetchAllMyOwnedBoards.mockRejectedValue(new TypeError('Network request failed'));

    render(createElement(Harness, { target: { kind: 'list', board: KILTER_BOARD } as BoardRouteTarget }));

    await waitFor(() => expect(setActiveBoard).toHaveBeenCalledWith({ ...downloadedBoard, angle: 40 }));
    expect(resolveBoardForSession).not.toHaveBeenCalled();
  });

  // A rejection carrying a server status is the server's verdict, not a
  // reachability problem — adopting a stale card over it would hand back a board
  // the backend has disowned.
  it('does not adopt a downloaded card when the walk fails with a server status', async () => {
    getOfflineBoards.mockReturnValue([board({ uuid: 'stale-card' })]);
    fetchAllMyOwnedBoards.mockRejectedValue(
      Object.assign(new Error('Forbidden'), { response: { status: 403, errors: [{ message: 'Forbidden' }] } }),
    );

    const { container } = render(
      createElement(Harness, { target: { kind: 'list', board: KILTER_BOARD } as BoardRouteTarget }),
    );

    await waitFor(() => expect(statusOf(container)).toBe('not-found'));
    expect(setActiveBoard).not.toHaveBeenCalled();
    expect(resolveBoardForSession).not.toHaveBeenCalled();
  });

  it('probes downloaded cards when the slug lookup fails on a lying connection', async () => {
    useRealResolver();
    const namedBoard = board({ uuid: 'gym-uuid', slug: 'the-gym', angle: 25 });
    getOfflineBoards.mockReturnValue([namedBoard]);
    fetchBoardBySlug.mockRejectedValue(new TypeError('Network request failed'));

    render(createElement(Harness, { target: { kind: 'slug-list', slug: 'the-gym', angle: 40 } as BoardRouteTarget }));

    await waitFor(() => expect(setActiveBoard).toHaveBeenCalledWith({ ...namedBoard, angle: 40 }));
    expect(fetchBoardBySlug).toHaveBeenCalledWith('the-gym');
  });

  it('does not adopt a downloaded card when the slug lookup fails with a server status', async () => {
    useRealResolver();
    getOfflineBoards.mockReturnValue([board({ uuid: 'gym-uuid', slug: 'the-gym', angle: 25 })]);
    fetchBoardBySlug.mockRejectedValue(
      Object.assign(new Error('Forbidden'), { response: { status: 403, errors: [{ message: 'Forbidden' }] } }),
    );

    const { container } = render(
      createElement(Harness, { target: { kind: 'slug-list', slug: 'the-gym', angle: 40 } as BoardRouteTarget }),
    );

    await waitFor(() => expect(statusOf(container)).toBe('not-found'));
    expect(setActiveBoard).not.toHaveBeenCalled();
  });

  // A run cut short leaves the path marked resolved by nothing. Re-running with
  // the SAME path then early-returns on that marker and the redirector sits on
  // its spinner with no way out. StrictMode replays every dev mount, Fast
  // Refresh does the same, and the auth flip below is the production route in.
  it('restarts a resolve that was cancelled before it finished', async () => {
    const held = deferredBoard(RESOLVED_BOARD);
    resolveBoardForSession.mockImplementationOnce(() => held.promise);
    const listTarget = { kind: 'list', board: KILTER_BOARD } as BoardRouteTarget;

    const { container, rerender } = render(createElement(Harness, { target: listTarget }));
    await waitFor(() => expect(resolveBoardForSession).toHaveBeenCalledTimes(1));

    // The session going unsettled blanks boardPath, which cancels the run.
    authState.current = { isAuthenticated: false, isLoading: true };
    rerender(createElement(Harness, { target: listTarget }));
    expect(statusOf(container)).toBe('resolving');

    // ...and the same path comes back.
    authState.current = { isAuthenticated: true, isLoading: false };
    rerender(createElement(Harness, { target: listTarget }));

    await waitFor(() => expect(setActiveBoard).toHaveBeenCalledWith(RESOLVED_BOARD));
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/(tabs)/climbs'));
    held.release();
  });

  // The second slug must not open on the first one's cached config.
  it('waits for the new board before handing off a second, different-board target', async () => {
    useRealResolver();
    const boardA = board({ uuid: 'gym-a-uuid', slug: 'gym-a', angle: 25 });
    const boardB = board({ uuid: 'gym-b-uuid', slug: 'gym-b', layoutId: 7, angle: 30 });
    fetchBoardBySlug.mockImplementation(async (slug: string) => (slug === 'gym-a' ? boardA : boardB));
    climbQuery.current = { data: { uuid: CLIMB_UUID }, isError: false, isSuccess: true };

    const { rerender } = render(
      createElement(Harness, {
        target: { kind: 'slug-climb', slug: 'gym-a', angle: 40, climbUuid: CLIMB_UUID } as BoardRouteTarget,
      }),
    );
    await waitFor(() => expect(openClimbInPlayDrawer).toHaveBeenCalledTimes(1));

    // Board B's resolve is held open; its climb is already cached, so nothing but
    // the tagged board state stops the hand-off from firing on board A.
    const heldB = deferredBoard(boardB);
    fetchBoardBySlug.mockImplementation(() => heldB.promise);
    climbQuery.current = { data: { uuid: OTHER_CLIMB_UUID }, isError: false, isSuccess: true };
    rerender(
      createElement(Harness, {
        target: { kind: 'slug-climb', slug: 'gym-b', angle: 40, climbUuid: OTHER_CLIMB_UUID } as BoardRouteTarget,
      }),
    );

    // Re-render again to give a stale board every chance to leak through.
    rerender(
      createElement(Harness, {
        target: { kind: 'slug-climb', slug: 'gym-b', angle: 40, climbUuid: OTHER_CLIMB_UUID } as BoardRouteTarget,
      }),
    );
    expect(openClimbInPlayDrawer).toHaveBeenCalledTimes(1);

    await act(async () => {
      heldB.release();
    });

    await waitFor(() => expect(openClimbInPlayDrawer).toHaveBeenCalledTimes(2));
    expect(setActiveBoard).not.toHaveBeenCalled();
    // The drawer opened on board B's layout, not board A's.
    expect(openClimbInPlayDrawer.mock.calls[1][0]).toMatchObject({
      climb: { uuid: OTHER_CLIMB_UUID },
      boardConfig: { layoutId: 7, angle: 40 },
    });
  });

  // The legacy `climbs/[climbUuid]` redirector is in-app AND cold-openable — the
  // expo-web rollout 307s the whole cohort's numeric climb URLs at it. With
  // nothing behind it, opening first then "leaving" replaces `/play` itself and
  // the drawer never appears. Ordering follows the stack, not the mode.
  it('replaces before opening for an in-app target with nothing to pop back to', async () => {
    router.canGoBack.mockReturnValue(false);
    climbQuery.current = { data: { uuid: CLIMB_UUID }, isError: false, isSuccess: true };

    render(
      createElement(Harness, {
        target: { kind: 'climb', board: KILTER_BOARD, climbUuid: CLIMB_UUID } as BoardRouteTarget,
        mode: 'in-app',
      }),
    );

    await waitFor(() => expect(openClimbInPlayDrawer).toHaveBeenCalledTimes(1));
    const [replaceOrder] = router.replace.mock.invocationCallOrder;
    const [openOrder] = openClimbInPlayDrawer.mock.invocationCallOrder;
    expect(replaceOrder).toBeLessThan(openOrder);
    expect(router.back).not.toHaveBeenCalled();
    expect(openClimbInPlayDrawer.mock.calls[0]?.[2]).toMatchObject({ sharedClimb: true, preview: true });
    expect(setActiveBoard).not.toHaveBeenCalled();
  });
});

// Web only: `app.boardsesh.com` serves these routes to a signed-out visitor so
// the climb they arrived for survives the login round trip. Board adoption is
// what forces the short-circuit — the tuple form mints a UserBoard through
// `createBoard`, which is `requireAuthenticated`.
describe('useBoardRouteTarget signed-out on web', () => {
  it('short-circuits a deep link to auth-required without resolving anything', async () => {
    gateState.relaxesRoutes = true;
    authState.current = { isAuthenticated: false, isLoading: false };

    const { container } = render(
      createElement(Harness, { target: { kind: 'list', board: KILTER_BOARD } as BoardRouteTarget }),
    );

    await waitFor(() => expect(statusOf(container)).toBe('auth-required'));
    // The assertion that matters: nothing was asked of the server, and no board
    // was adopted or minted, on behalf of someone with no account.
    expect(resolveBoardForSession).not.toHaveBeenCalled();
    expect(fetchAllMyOwnedBoards).not.toHaveBeenCalled();
    expect(createBoardMutateAsync).not.toHaveBeenCalled();
    expect(setActiveBoard).not.toHaveBeenCalled();
    expect(openClimbInPlayDrawer).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
  });

  // A shared gym-board link is the same kind of arrival as a search result. It
  // carries no config, so unlike the tuple form it does resolve — but by the
  // public `boardBySlug` read, with nothing minted and nothing stored.
  it('renders a slug climb URL anonymously off one public board read', async () => {
    gateState.relaxesRoutes = true;
    authState.current = { isAuthenticated: false, isLoading: false };
    climbQuery.current = { data: { uuid: CLIMB_UUID }, isError: false, isSuccess: true };
    fetchBoardBySlug.mockResolvedValue(board({ uuid: 'gym-board', slug: 'the-gym', angle: 25 }));

    const { container } = render(
      createElement(Harness, {
        target: { kind: 'slug-climb', slug: 'the-gym', angle: 40, climbUuid: CLIMB_UUID } as BoardRouteTarget,
      }),
    );

    await waitFor(() => expect(statusOf(container)).toBe('anonymous-climb'));
    expect(fetchBoardBySlug).toHaveBeenCalledWith('the-gym');
    // The URL's angle wins over the board's stored 25°.
    expect(boardConfigOf(container)).toEqual({ ...KILTER_BOARD, angle: 40 });
    expect(createBoardMutateAsync).not.toHaveBeenCalled();
    expect(setActiveBoard).not.toHaveBeenCalled();
    expect(openClimbInPlayDrawer).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
  });

  // The board's own stored angle when the URL carries none.
  it('falls back to the board’s stored angle on a bare /b/{slug} climb URL', async () => {
    gateState.relaxesRoutes = true;
    authState.current = { isAuthenticated: false, isLoading: false };
    climbQuery.current = { data: { uuid: CLIMB_UUID }, isError: false, isSuccess: true };
    fetchBoardBySlug.mockResolvedValue(board({ uuid: 'gym-board', slug: 'the-gym', angle: 25 }));

    const { container } = render(
      createElement(Harness, {
        target: { kind: 'slug-climb', slug: 'the-gym', angle: null, climbUuid: CLIMB_UUID } as BoardRouteTarget,
      }),
    );

    await waitFor(() => expect(statusOf(container)).toBe('anonymous-climb'));
    expect(boardConfigOf(container)).toEqual({ ...KILTER_BOARD, angle: 25 });
  });

  // A PRIVATE board must not turn into a dead link. `boardBySlug` masks "you may
  // not see this board" and "there is no such board" to the same null, so
  // not-found here would tell a gym member their own board does not exist — on a
  // URL that, before this branch existed, simply asked them to sign in and then
  // showed them the climb. Sign-in is the only answer that is right either way,
  // and the only one that resolves the ambiguity: signed in, the same URL either
  // renders or reaches the route's own not-found.
  it('asks a signed-out reader to sign in when the slug resolves to nothing', async () => {
    gateState.relaxesRoutes = true;
    authState.current = { isAuthenticated: false, isLoading: false };
    climbQuery.current = { data: { uuid: CLIMB_UUID }, isError: false, isSuccess: true };
    fetchBoardBySlug.mockResolvedValue(null);

    const { container } = render(
      createElement(Harness, {
        target: { kind: 'slug-climb', slug: 'private-gym', angle: 40, climbUuid: CLIMB_UUID } as BoardRouteTarget,
      }),
    );

    await waitFor(() => expect(statusOf(container)).toBe('auth-required'));
    expect(climbOf(container)).toBe('');
  });

  // The device's stored board belongs to whoever last signed in on this browser.
  // Matching a slug against it would show an anonymous reader someone else's
  // board, so the anonymous read is server-only.
  it('never resolves an anonymous slug against the device’s stored boards', async () => {
    gateState.relaxesRoutes = true;
    authState.current = { isAuthenticated: false, isLoading: false };
    climbQuery.current = { data: { uuid: CLIMB_UUID }, isError: false, isSuccess: true };
    getStoredActiveBoard.mockResolvedValue(board({ uuid: 'someone-elses', slug: 'the-gym' }));
    fetchBoardBySlug.mockResolvedValue(null);

    const { container } = render(
      createElement(Harness, {
        target: { kind: 'slug-climb', slug: 'the-gym', angle: 40, climbUuid: CLIMB_UUID } as BoardRouteTarget,
      }),
    );

    // The login wall, not the stranger's board: the stored one is never read on
    // this path, so the server's null is the whole answer.
    await waitFor(() => expect(statusOf(container)).toBe('auth-required'));
    expect(boardConfigOf(container)).toBeNull();
  });

  // A transport failure lands in the same place as a masked board, on purpose:
  // there is no offline healing on this path (it only exists on the web export,
  // where a reload is the retry), and a failed read says nothing about whether
  // the climb is there. What it must never be is a permanent spinner. Pinned
  // because it is a deliberate choice — anyone adding a retry here should have to
  // change a test that says so.
  it('sends a failed slug lookup to the login wall rather than spinning', async () => {
    gateState.relaxesRoutes = true;
    authState.current = { isAuthenticated: false, isLoading: false };
    climbQuery.current = { data: { uuid: CLIMB_UUID }, isError: false, isSuccess: true };
    fetchBoardBySlug.mockRejectedValue(new Error('network down'));

    const { container } = render(
      createElement(Harness, {
        target: { kind: 'slug-climb', slug: 'the-gym', angle: 40, climbUuid: CLIMB_UUID } as BoardRouteTarget,
      }),
    );

    await waitFor(() => expect(statusOf(container)).toBe('auth-required'));
    expect(climbOf(container)).toBe('');
  });

  // A slug LIST URL still needs a board it can adopt, so it keeps the login wall.
  it('still hands a slug list URL to login', async () => {
    gateState.relaxesRoutes = true;
    authState.current = { isAuthenticated: false, isLoading: false };

    const { container } = render(
      createElement(Harness, {
        target: { kind: 'slug-list', slug: 'the-gym', angle: 40 } as BoardRouteTarget,
      }),
    );

    await waitFor(() => expect(statusOf(container)).toBe('auth-required'));
    expect(fetchBoardBySlug).not.toHaveBeenCalled();
  });

  // A tuple climb URL is the one shape that renders with no account: it carries
  // the whole board config, so the climb query can arm without resolving
  // anything, and the board it would have adopted is not a render input.
  //
  // The positive assertions are the point. `status !== 'auth-required'` would
  // stay green for a silently blank render, which is the failure this branch is
  // most likely to produce.
  it('renders a tuple climb URL in place for a signed-out reader, adopting nothing', async () => {
    gateState.relaxesRoutes = true;
    authState.current = { isAuthenticated: false, isLoading: false };
    climbQuery.current = { data: { uuid: CLIMB_UUID }, isError: false, isSuccess: true };

    const { container } = render(createElement(Harness, { target: KILTER_CLIMB }));

    await waitFor(() => expect(statusOf(container)).toBe('anonymous-climb'));
    // The climb the route hands the drawer, and the config it draws it against —
    // both straight off the URL.
    expect(climbOf(container)).toBe(CLIMB_UUID);
    expect(boardConfigOf(container)).toEqual(KILTER_BOARD);
    expect(climbQueryVariables.current).toContainEqual({ ...KILTER_BOARD, climbUuid: CLIMB_UUID });
    // Nothing was minted, walked, stored or navigated on their behalf.
    expect(resolveBoardForSession).not.toHaveBeenCalled();
    expect(fetchAllMyOwnedBoards).not.toHaveBeenCalled();
    expect(createBoardMutateAsync).not.toHaveBeenCalled();
    expect(setActiveBoard).not.toHaveBeenCalled();
    // `/climbs` and `/play` are both behind the login gate, and AuthProvider
    // re-reads the location on every navigation — so a hand-off here IS the
    // bounce back to login.
    expect(openClimbInPlayDrawer).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
  });

  // A gym board bolted at a fixed angle resolves with `isAngleAdjustable: false`.
  // The flag only exists on a board record, so the slug branch is the only place
  // the anonymous view can learn it — dropping it at this boundary is invisible
  // downstream, because the drawer's own default is an angle pill.
  it('carries a fixed-angle gym board’s no-tilt setting through to the view', async () => {
    gateState.relaxesRoutes = true;
    authState.current = { isAuthenticated: false, isLoading: false };
    climbQuery.current = { data: { uuid: CLIMB_UUID }, isError: false, isSuccess: true };
    fetchBoardBySlug.mockResolvedValue(board({ uuid: 'gym-board', slug: 'the-gym', isAngleAdjustable: false }));

    const { container } = render(
      createElement(Harness, {
        target: { kind: 'slug-climb', slug: 'the-gym', angle: 40, climbUuid: CLIMB_UUID } as BoardRouteTarget,
      }),
    );

    await waitFor(() => expect(statusOf(container)).toBe('anonymous-climb'));
    expect(angleAdjustableOf(container)).toBe('false');
  });

  it('keeps the angle pill for a gym board that does tilt', async () => {
    gateState.relaxesRoutes = true;
    authState.current = { isAuthenticated: false, isLoading: false };
    climbQuery.current = { data: { uuid: CLIMB_UUID }, isError: false, isSuccess: true };
    fetchBoardBySlug.mockResolvedValue(board({ uuid: 'gym-board', slug: 'the-gym', isAngleAdjustable: true }));

    const { container } = render(
      createElement(Harness, {
        target: { kind: 'slug-climb', slug: 'the-gym', angle: 40, climbUuid: CLIMB_UUID } as BoardRouteTarget,
      }),
    );

    await waitFor(() => expect(statusOf(container)).toBe('anonymous-climb'));
    expect(angleAdjustableOf(container)).toBe('true');
  });

  // A tuple URL carries no board record, so there is nothing to read the flag
  // off — it keeps the same default `createBoard` would have stored.
  it('leaves a config-tuple URL adjustable', async () => {
    gateState.relaxesRoutes = true;
    authState.current = { isAuthenticated: false, isLoading: false };
    climbQuery.current = { data: { uuid: CLIMB_UUID }, isError: false, isSuccess: true };

    const { container } = render(createElement(Harness, { target: KILTER_CLIMB }));

    await waitFor(() => expect(statusOf(container)).toBe('anonymous-climb'));
    expect(angleAdjustableOf(container)).toBe('true');
  });

  // The anonymous branch has nothing to draw until the climb lands. Loosening
  // this to the branch alone is not benign: `BoardRouteHandoff` only renders the
  // view when it holds BOTH a climb and a config, so a still-loading anonymous
  // climb would fall through to the redirector — and the existing
  // "reports a missing climb as not-found" case stays green either way, because
  // `climbIsGone` runs first and masks it.
  it('sits on the spinner while an anonymous climb is still loading', async () => {
    gateState.relaxesRoutes = true;
    authState.current = { isAuthenticated: false, isLoading: false };
    climbQuery.current = { data: undefined, isError: false, isSuccess: false };

    const { container } = render(createElement(Harness, { target: KILTER_CLIMB }));

    await waitFor(() => expect(climbQueryVariables.current.length).toBeGreaterThan(0));
    expect(statusOf(container)).toBe('resolving');
    expect(climbOf(container)).toBe('');
  });

  // `/…/{angle}/play/{segment}` opens anonymously too, and that is a decision
  // rather than an accident. The two route files differ only in the surface they
  // pass to `buildBoardClimbTarget`, which drops it — so both produce the same
  // `kind: 'climb'` target and the predicate here cannot tell them apart. Left
  // that way on purpose: `/play/…` is in the read-only allow-set, older shares
  // and the web app's play view still emit it, and a reader who followed one
  // would otherwise be the only arrival still meeting the login form.
  //
  // Built through the real builder rather than a literal, because the claim is
  // about the ROUTE, not about a target shape a test made up. What stays gated is
  // the app's own `/play` MODAL route — `read-only-routes.test.ts` pins that.
  it('renders a /play climb URL anonymously as well, by the same target', async () => {
    gateState.relaxesRoutes = true;
    authState.current = { isAuthenticated: false, isLoading: false };
    climbQuery.current = { data: { uuid: CLIMB_UUID }, isError: false, isSuccess: true };

    const playTarget = buildBoardClimbTarget(
      { boardName: 'kilter', layoutId: 'original', sizeId: '12x12-square', setIds: 'screw_bolt', angle: '40' },
      'play',
      CLIMB_UUID,
    );

    const { container } = render(createElement(Harness, { target: playTarget }));

    await waitFor(() => expect(statusOf(container)).toBe('anonymous-climb'));
    expect(climbOf(container)).toBe(CLIMB_UUID);
    expect(boardConfigOf(container)).toEqual(KILTER_BOARD);
    expect(router.replace).not.toHaveBeenCalled();
  });

  // THE FLEET-SAFETY ORACLE. Every merge to main touching packages/mobile
  // auto-publishes a production OTA, and a JS-only diff keeps the fingerprint,
  // so this lands on every installed binary within hours. One constant stands
  // between the store fleet and an anonymous route tree.
  //
  // Phrased positively on purpose: the pre-existing `not.toBe('auth-required')`
  // assertion stays GREEN under exactly the mutation it looks like it catches,
  // because the anonymous branch is not 'auth-required' either.
  it('still hands off to the play drawer on the native fork', async () => {
    gateState.relaxesRoutes = false;
    authState.current = { isAuthenticated: false, isLoading: false };
    climbQuery.current = { data: { uuid: CLIMB_UUID }, isError: false, isSuccess: true };

    const { container } = render(createElement(Harness, { target: KILTER_CLIMB }));

    expect(setActiveBoard).not.toHaveBeenCalled();
    await waitFor(() => expect(openClimbInPlayDrawer).toHaveBeenCalledTimes(1));
    expect(statusOf(container)).not.toBe('anonymous-climb');
  });

  // The kill switch. Flipping it in PostHog restores the login wall without a
  // new binary or a new OTA.
  it('falls back to the login wall when the anonymous view is killed', async () => {
    gateState.relaxesRoutes = true;
    authState.current = { isAuthenticated: false, isLoading: false };
    climbQuery.current = { data: { uuid: CLIMB_UUID }, isError: false, isSuccess: true };

    const { container } = render(
      createElement(Harness, {
        target: { kind: 'climb', board: KILTER_BOARD, climbUuid: CLIMB_UUID } as BoardRouteTarget,
        anonymousClimbEnabled: false,
      }),
    );

    await waitFor(() => expect(statusOf(container)).toBe('auth-required'));
    expect(climbQueryVariables.current.every((variables) => variables === null)).toBe(true);
    expect(openClimbInPlayDrawer).not.toHaveBeenCalled();
  });

  // The switch is for an emergency, so it has to work on a session already in
  // flight — not only on one that starts killed. Flipping it mid-render must
  // hand the reader back to the login wall.
  it('hands the reader to login when the kill switch flips mid-session', async () => {
    gateState.relaxesRoutes = true;
    authState.current = { isAuthenticated: false, isLoading: false };
    climbQuery.current = { data: { uuid: CLIMB_UUID }, isError: false, isSuccess: true };
    const target = { kind: 'climb', board: KILTER_BOARD, climbUuid: CLIMB_UUID } as BoardRouteTarget;

    const { container, rerender } = render(createElement(Harness, { target, anonymousClimbEnabled: true }));
    await waitFor(() => expect(statusOf(container)).toBe('anonymous-climb'));

    rerender(createElement(Harness, { target, anonymousClimbEnabled: false }));

    await waitFor(() => expect(statusOf(container)).toBe('auth-required'));
    // And it must not have handed off on the way out — `/play` is still gated.
    expect(openClimbInPlayDrawer).not.toHaveBeenCalled();
    expect(setActiveBoard).not.toHaveBeenCalled();
  });

  // A climb URL relaxes; a list URL does not. The list surface needs a board,
  // and minting one is `requireAuthenticated`.
  it('still hands a list URL to login', async () => {
    gateState.relaxesRoutes = true;
    authState.current = { isAuthenticated: false, isLoading: false };

    const { container } = render(
      createElement(Harness, { target: { kind: 'list', board: KILTER_BOARD } as BoardRouteTarget }),
    );

    await waitFor(() => expect(statusOf(container)).toBe('auth-required'));
    expect(resolveBoardForSession).not.toHaveBeenCalled();
  });

  // A dead climb uuid is a dead link for a signed-out reader too — the anonymous
  // branch must not paper over it with a permanent spinner.
  it('reports a missing climb as not-found rather than spinning anonymously', async () => {
    gateState.relaxesRoutes = true;
    authState.current = { isAuthenticated: false, isLoading: false };
    climbQuery.current = { data: undefined, isError: false, isSuccess: true };

    const { container } = render(createElement(Harness, { target: KILTER_CLIMB }));

    await waitFor(() => expect(statusOf(container)).toBe('not-found'));
  });

  // The same URL signed IN still loads its climb — the gate above must not be a
  // permanent muzzle on the query.
  it('arms the climb query as soon as the visitor has an account', async () => {
    gateState.relaxesRoutes = true;
    climbQuery.current = { data: { uuid: CLIMB_UUID }, isError: false, isSuccess: true };

    render(createElement(Harness, { target: KILTER_CLIMB }));

    await waitFor(() => expect(openClimbInPlayDrawer).toHaveBeenCalledTimes(1));
    expect(climbQueryVariables.current).toContainEqual({ ...KILTER_BOARD, climbUuid: CLIMB_UUID });
  });

  // An unsettled session reads as signed-out for a beat on every cold open.
  // Bouncing on it would send signed-in visitors to login too.
  it('waits for the session to settle before deciding auth is required', () => {
    gateState.relaxesRoutes = true;
    authState.current = { isAuthenticated: false, isLoading: true };

    const { container } = render(
      createElement(Harness, { target: { kind: 'list', board: KILTER_BOARD } as BoardRouteTarget }),
    );

    expect(statusOf(container)).toBe('resolving');
  });

  // The native fork's constant `false` is what makes this whole branch
  // unreachable on the store fleet — the same signed-out state resolves as it
  // always has.
  it('never reports auth-required when the platform does not relax routes', async () => {
    gateState.relaxesRoutes = false;
    authState.current = { isAuthenticated: false, isLoading: false };

    const { container } = render(
      createElement(Harness, { target: { kind: 'list', board: KILTER_BOARD } as BoardRouteTarget }),
    );

    await waitFor(() => expect(setActiveBoard).toHaveBeenCalledWith(RESOLVED_BOARD));
    expect(statusOf(container)).not.toBe('auth-required');
  });

  // `in-app` adopts nothing, so there is nothing to need an account for.
  it('does not short-circuit an in-app target', async () => {
    gateState.relaxesRoutes = true;
    authState.current = { isAuthenticated: false, isLoading: false };
    climbQuery.current = { data: { uuid: CLIMB_UUID }, isError: false, isSuccess: true };

    const { container } = render(
      createElement(Harness, {
        target: { kind: 'climb', board: KILTER_BOARD, climbUuid: CLIMB_UUID } as BoardRouteTarget,
        mode: 'in-app',
      }),
    );

    await waitFor(() => expect(openClimbInPlayDrawer).toHaveBeenCalledTimes(1));
    expect(statusOf(container)).not.toBe('auth-required');
  });
});

// The hand-off is reported through a callback rather than a status because the
// screen is gone by the time a status could be read: `leave()` removes it from
// the navigator in the same React batch any state update would land in, so the
// render carrying it is discarded with the fiber. The last case here is the one
// that actually proves it — a router that really unmounts.
describe('useBoardRouteTarget hand-off callback', () => {
  it('reports once a list URL has handed off', async () => {
    const onHandedOff = vi.fn();

    render(createElement(Harness, { target: { kind: 'list', board: KILTER_BOARD } as BoardRouteTarget, onHandedOff }));

    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/(tabs)/climbs'));
    expect(onHandedOff).toHaveBeenCalledTimes(1);
    // The board type is what a printed-code scan is counted under (#4415).
    expect(onHandedOff).toHaveBeenCalledWith({ boardType: 'kilter' });
  });

  it("reports a shared Spraywall's type once its capability resolves", async () => {
    useRealResolver();
    fetchSprayWallBoardFromLink.mockResolvedValue(
      board({ uuid: 'wall-board', slug: 'unlisted-wall', boardType: 'spray' }),
    );
    const onHandedOff = vi.fn();

    render(
      createElement(Harness, {
        target: { kind: 'slug-list', slug: 'unlisted-wall', angle: null },
        wallUuid: '11111111-2222-3333-4444-555555555555',
        onHandedOff,
      }),
    );

    await waitFor(() => expect(onHandedOff).toHaveBeenCalledWith({ boardType: 'spray' }));
    expect(onHandedOff).toHaveBeenCalledTimes(1);
  });

  it('reports once a climb URL has opened the drawer', async () => {
    climbQuery.current = { data: { uuid: CLIMB_UUID }, isError: false, isSuccess: true };
    const onHandedOff = vi.fn();

    render(
      createElement(Harness, {
        target: { kind: 'climb', board: KILTER_BOARD, climbUuid: CLIMB_UUID } as BoardRouteTarget,
        onHandedOff,
      }),
    );

    await waitFor(() => expect(openClimbInPlayDrawer).toHaveBeenCalledTimes(1));
    expect(onHandedOff).toHaveBeenCalledTimes(1);
  });

  it('stays quiet while the board is still resolving', async () => {
    const deferred = deferredBoard(RESOLVED_BOARD);
    resolveBoardForSession.mockReturnValue(deferred.promise);
    const onHandedOff = vi.fn();

    render(createElement(Harness, { target: { kind: 'list', board: KILTER_BOARD } as BoardRouteTarget, onHandedOff }));

    await waitFor(() => expect(resolveBoardForSession).toHaveBeenCalled());
    expect(onHandedOff).not.toHaveBeenCalled();

    await act(async () => {
      deferred.release();
    });
    await waitFor(() => expect(onHandedOff).toHaveBeenCalledTimes(1));
  });

  // The regression the callback exists for. Every other case in this file runs
  // against `replace: vi.fn()`, which leaves the redirector mounted — production
  // does not. Here the replace really removes the screen, in the same batch the
  // hand-off runs in, and the report still has to come out.
  it('reports even when the replace unmounts the screen in the same batch', async () => {
    const onHandedOff = vi.fn();
    const navigator = { leave: () => {} };
    router.replace.mockImplementation(() => navigator.leave());

    function Navigator() {
      const [mounted, setMounted] = useState(true);
      // Layout effect, so `leave` is wired before the hook's passive hand-off
      // effect runs in the same commit.
      useLayoutEffect(() => {
        navigator.leave = () => setMounted(false);
      }, []);
      return mounted
        ? createElement(Harness, { target: { kind: 'list', board: KILTER_BOARD } as BoardRouteTarget, onHandedOff })
        : createElement('span', { 'data-status': 'unmounted' });
    }

    const { container } = render(createElement(Navigator));

    await waitFor(() => expect(statusOf(container)).toBe('unmounted'));
    expect(onHandedOff).toHaveBeenCalledTimes(1);
  });
});

describe('Quantum route rollout', () => {
  it('rejects a disabled tuple before any create or adoption', async () => {
    const { container } = render(
      createElement(Harness, {
        target: {
          kind: 'list',
          board: { ...KILTER_BOARD, boardName: 'quantum', layoutId: 9101, sizeId: 9201, setIds: '1' },
        } as BoardRouteTarget,
      }),
    );
    await waitFor(() => expect(statusOf(container)).toBe('not-found'));
    expect(fetchAllMyOwnedBoards).not.toHaveBeenCalled();
    expect(createBoardMutateAsync).not.toHaveBeenCalled();
    expect(setActiveBoard).not.toHaveBeenCalled();
  });

  it('gates a downloaded slug off/on and preserves the local board', async () => {
    useRealResolver();
    connectivity.isOnline = false;
    const quantum = board({
      uuid: 'quantum',
      slug: 'quantum-wall',
      boardType: 'quantum',
      layoutId: 9101,
      sizeId: 9201,
      setIds: '1',
    });
    getOfflineBoards.mockReturnValue([quantum]);
    const target: BoardRouteTarget = { kind: 'slug-list', slug: 'quantum-wall', angle: null };
    const { container, rerender } = render(createElement(Harness, { target }));
    await waitFor(() => expect(statusOf(container)).toBe('not-found'));
    expect(setActiveBoard).not.toHaveBeenCalled();
    rollout.enabled = true;
    rerender(createElement(Harness, { target }));
    await waitFor(() => expect(setActiveBoard).toHaveBeenCalledWith(quantum));
    expect(fetchBoardBySlug).not.toHaveBeenCalled();
  });

  it('does not adopt a delayed server answer after the flag turns off', async () => {
    rollout.enabled = true;
    const quantum = board({ uuid: 'quantum', boardType: 'quantum', layoutId: 9101, sizeId: 9201, setIds: '1' });
    const pending = deferredBoard(quantum);
    resolveBoardForSession.mockReturnValueOnce(pending.promise).mockResolvedValue(quantum);
    const target: BoardRouteTarget = { kind: 'slug-list', slug: 'quantum-wall', angle: null };
    const { container, rerender } = render(createElement(Harness, { target }));
    await waitFor(() => expect(resolveBoardForSession).toHaveBeenCalled());
    rollout.enabled = false;
    rerender(createElement(Harness, { target }));
    await act(async () => pending.release());
    expect(setActiveBoard).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
    expect(statusOf(container)).not.toBe('anonymous-climb');
  });
});

describe('rollout changes preserve ordinary handoffs', () => {
  it('does not restart a Kilter invite while a confirmation is pending', async () => {
    useRealResolver();
    const member = board({ uuid: 'ordinary', slug: 'ordinary-wall' });
    const pending = deferredBoard(member);
    fetchBoardFromShareLink.mockReturnValue(pending.promise);
    const target: BoardRouteTarget = { kind: 'slug-list', slug: 'ordinary-wall', angle: null };
    const { rerender } = render(createElement(Harness, { target, inviteToken: 'Ab3_dE-fGhIjKlMnOpQrSt' }));
    await waitFor(() => expect(fetchBoardFromShareLink).toHaveBeenCalledTimes(1));
    rollout.enabled = true;
    rerender(createElement(Harness, { target, inviteToken: 'Ab3_dE-fGhIjKlMnOpQrSt' }));
    expect(fetchBoardFromShareLink).toHaveBeenCalledTimes(1);
    await act(async () => pending.release());
    await waitFor(() => expect(setActiveBoard).toHaveBeenCalled());
  });

  it('settles a superseded active-board write instead of leaving the route spinning', async () => {
    setActiveBoard.mockResolvedValueOnce(false);
    const { container } = render(
      createElement(Harness, { target: { kind: 'list', board: KILTER_BOARD } as BoardRouteTarget }),
    );
    await waitFor(() => expect(statusOf(container)).toBe('not-found'));
    expect(router.replace).not.toHaveBeenCalled();
  });
});
