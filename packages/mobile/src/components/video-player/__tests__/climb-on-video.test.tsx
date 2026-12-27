// @vitest-environment jsdom
import { act, cleanup, render, renderHook, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Climb } from '@boardsesh/shared-schema';

type Board = { boardName: string; layoutId: number; sizeId: number; setIds: string; angle: number };
const KILTER: Board = { boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,20', angle: 40 };

const phone = vi.hoisted(() => ({
  art: [] as object[],
  climb: undefined as object | undefined,
  askedFor: [] as unknown[],
  /** The boards it was fetched for. */
  fetchedFor: [] as object[],
  wall: null as object | null,
  viewer: 'me' as string | null,
  followed: new Set<string>(),
  known: true,
}));

vi.mock('react-native', async () => (await import('../../video-post/__tests__/fake-native')).reactNative);
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../hooks/use-privacy-scoped-state', async () => {
  const { useState } = await import('react');
  return { usePrivacyScopedState: useState };
});
vi.mock('../../../hooks/use-current-user-id', () => ({ useStoredUserId: () => ({ userId: 'me' }) }));
vi.mock('../../../hooks/use-viewer-user-id', () => ({ useViewerUserId: () => phone.viewer }));
vi.mock('../../../db', () => ({ getDatabaseHandle: () => ({}) }));
vi.mock('../../../db/queries/get-climb-art-local', () => ({
  readClimbArtLocal: async (_db: object, refs: object[]) => {
    phone.askedFor.push(refs);
    return phone.art;
  },
}));
vi.mock('../../../lib/graphql/hooks', () => ({
  useClimb: (asked: object | null) => {
    if (asked) {
      phone.fetchedFor.push(asked);
    }
    return { data: asked ? phone.climb : undefined };
  },
}));
vi.mock('../../../lib/spray/spray-wall-registry', () => ({
  SPRAY_BOARD_NAME: 'spray',
  getSprayWall: () => phone.wall,
}));
vi.mock('../../play-drawer/climbers/FollowClimberButton', () => ({
  FollowClimberButton: ({ log }: { log: { userId: string } }) => <button>{`Follow ${log.userId}`}</button>,
}));
vi.mock('../../play-drawer/climbers/use-followed-user-ids', () => ({
  useFollowedUserIds: () => ({ userIds: phone.followed, known: phone.known }),
}));

import { FollowOnVideo } from '../FollowOnVideo';
import { useVideoClimb } from '../use-video-climb';

const climb = { uuid: 'climb-1', name: 'Floats Your Boat', boardType: 'kilter', layoutId: 1 } as Climb;
beforeEach(() => {
  Object.assign(phone, {
    art: [],
    climb: undefined,
    wall: null,
    viewer: 'me',
    followed: new Set(),
    known: true,
  });
  phone.askedFor.length = 0;
  phone.fetchedFor.length = 0;
});
afterEach(cleanup);

describe('what this phone knows about the climb', () => {
  const ofVideo = {
    boardName: 'kilter',
    uuid: 'climb-1',
    layoutId: null as number | null,
    name: 'x',
    angle: 25,
    isMirror: false,
    difficulty: null,
  };
  const look = (from: Parameters<typeof useVideoClimb>[1], isWanted = true, of = ofVideo) => {
    const client = new QueryClient();
    const wrapper = ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    );
    return renderHook(() => useVideoClimb(of, from, isWanted), { wrapper });
  };
  const asked = () => act(async () => {});

  it('is what the climb’s own page handed over, with the board it was on', async () => {
    const { boardType: _board, layoutId: _layout, ...bare } = climb;
    const { result } = look({ climb: bare as Climb, board: KILTER });
    await asked();
    expect(result.current).toEqual({ climb: { ...climb, mirrored: false }, board: KILTER });
    expect(phone.askedFor).toEqual([]);
  });

  it('is looked up on this phone from a profile, at the angle of the video', async () => {
    phone.art = [{ boardType: 'kilter', climbUuid: 'climb-1', layoutId: 1, compatibleSizeIds: [10] }];
    phone.climb = climb;
    const { result } = look({});
    await waitFor(() => expect(result.current).not.toBeNull());
    expect(phone.askedFor).toEqual([[{ boardType: 'kilter', climbUuid: 'climb-1' }]]);
    expect(result.current?.board).toMatchObject({ boardName: 'kilter', layoutId: 1, angle: 25 });
    expect(typeof result.current?.board.setIds).toBe('string');
  });

  it('is nothing when none of their boards has it, or the climb can not be read', async () => {
    const { result } = look({});
    await asked();
    await waitFor(() => expect(phone.askedFor.length).toBe(1));
    expect(result.current).toBeNull();
    phone.art = [{ boardType: 'kilter', climbUuid: 'climb-1', layoutId: 1, compatibleSizeIds: [10] }];
    const second = look({});
    await waitFor(() => expect(phone.askedFor.length).toBe(2));
    await asked();
    expect(second.result.current).toBeNull();
  });

  it('is on the layout the server says when none of their boards has it, in the largest size', async () => {
    phone.climb = climb;
    const { result } = look({}, true, { ...ofVideo, layoutId: 8 });
    await waitFor(() => expect(result.current).not.toBeNull());
    expect(result.current?.board).toMatchObject({ boardName: 'kilter', layoutId: 8, angle: 25 });
  });

  it('is on the board this phone knows, and never fetched for another one first', async () => {
    phone.art = [{ boardType: 'kilter', climbUuid: 'climb-1', layoutId: 1, compatibleSizeIds: [10] }];
    phone.climb = climb;
    const { result } = look({}, true, { ...ofVideo, layoutId: 8 });
    await waitFor(() => expect(result.current).not.toBeNull());
    expect(phone.fetchedFor.map((board) => 'layoutId' in board && board.layoutId)).not.toContain(8);
  });

  it('is nothing where the layout alone could draw another climb', async () => {
    phone.climb = climb;
    const views = [
      // Its sizes number their holds from 0 each.
      look({}, true, { ...ofVideo, boardName: 'woods', layoutId: 1 }),
      // Only its own id opens a wall.
      look({}, true, { ...ofVideo, boardName: 'spray', layoutId: 9001 }),
    ];
    await waitFor(() => expect(phone.askedFor.length).toBe(2));
    await asked();
    expect(views.map(({ result }) => result.current)).toEqual([null, null]);
    phone.wall = { wallUuid: 'wall' };
    const opened = look({}, true, { ...ofVideo, boardName: 'spray', layoutId: 9001 });
    await waitFor(() => expect(opened.result.current).not.toBeNull());
  });

  it('is not asked for where nothing is done with it, or for a climb that is not theirs to see', async () => {
    look({}, false);
    look({}, true, { ...ofVideo, uuid: '' });
    await asked();
    expect(phone.askedFor).toEqual([]);
  });
});

describe('Follow', () => {
  const kim = { id: 'kim', displayName: 'Kim', avatarUrl: null };
  const isThere = () => {
    render(<FollowOnVideo climber={kim} />);
    const found = screen.queryByRole('button', { name: 'Follow kim' }) !== null;
    cleanup();
    return found;
  };

  it('is there for someone they do not follow yet, and for nobody else', () => {
    expect(isThere()).toBe(true);
    phone.followed = new Set(['kim']);
    expect(isThere()).toBe(false);
    phone.followed = new Set();
    phone.known = false;
    expect(isThere()).toBe(false);
    phone.known = true;
    phone.viewer = 'kim';
    expect(isThere()).toBe(false);
    phone.viewer = null;
    expect(isThere()).toBe(false);
  });
});
