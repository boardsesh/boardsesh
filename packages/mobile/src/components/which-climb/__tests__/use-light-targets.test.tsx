// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LitHoldTarget } from '../../../lib/which-climb/lit-targets';
import { useLightTargets } from '../use-light-targets';

const phone = vi.hoisted(() => ({
  changed: () => {},
  removed: (_layout?: number) => {},
  signedOut: () => {},
  visible: () => true,
  published: 1,
  enabled: ['spray:4:4'],
  downloaded: [] as string[],
  list: vi.fn<() => Promise<LitHoldTarget[]>>(),
}));

vi.mock('../../../hooks/use-board-visibility', () => ({ useIsBoardConfigVisible: () => phone.visible }));
vi.mock('../../../lib/graphql/use-active-board', () => ({ useActiveBoard: () => ({ data: null }) }));
vi.mock('../../../settings/hooks', () => ({ useSetting: () => [[...phone.enabled]] }));
vi.mock('../../../offline/use-downloaded-scope-keys', () => ({
  useDownloadedScopeKeys: () => ({ data: [...phone.downloaded] }),
}));
vi.mock('../../../lib/which-climb/lit-targets', () => ({ listLitHoldTargets: phone.list }));
vi.mock('../../../lib/auth-store', () => ({
  subscribeAuthCredentialGenerationChanges: (listener: () => void) => {
    phone.signedOut = listener;
    return () => {};
  },
}));
vi.mock('../../../lib/spray/spray-wall-registry', () => ({
  getSprayWall: () => ({ wallUuid: 'wall', version: phone.published }),
  subscribeToSprayWalls: (listener: () => void) => {
    phone.changed = listener;
    return () => {};
  },
  subscribeToSprayWallWithdrawals: (listener: (layout?: number) => void) => {
    phone.removed = listener;
    return () => {};
  },
}));

const config = { boardName: 'spray', layoutId: 4, sizeId: 4, angle: 30, setIds: '1' } as const;
const wall: LitHoldTarget = {
  board: { config, key: 'spray:4:4', name: 'My wall' },
  generation: 1,
  label: 'My wall',
  rows: null,
  wall: { uuid: 'wall', version: 1 },
  geometry: {
    family: 'spray',
    holdTargets: [],
    boardWidth: 200,
    boardHeight: 200,
    edgeLeft: 0,
    edgeRight: 200,
    edgeBottom: 0,
    edgeTop: 200,
  },
};

beforeEach(() => {
  phone.published = 1;
  phone.enabled = ['spray:4:4'];
  phone.downloaded = [];
  phone.list.mockReset().mockResolvedValue([wall]);
});
afterEach(cleanup);

it('offers a newly downloaded wall without reopening the editor or changing settings', async () => {
  phone.list.mockResolvedValueOnce([]);
  const view = renderHook(() => useLightTargets(true));
  await waitFor(() => expect(phone.list).toHaveBeenCalledOnce());
  expect(view.result.current).toEqual([]);
  phone.downloaded = ['spray:4:4'];
  view.rerender();
  await waitFor(() => expect(view.result.current).toEqual([wall]));
  view.rerender();
  expect(phone.list).toHaveBeenCalledTimes(2);
});

it('filters out a new spray publication without waiting for a withdrawal or starting another read', async () => {
  const view = renderHook(() => useLightTargets(true));
  await waitFor(() => expect(view.result.current).toEqual([wall]));
  view.rerender();
  expect(view.result.current).toEqual([wall]);
  phone.published = 2;
  act(() => phone.changed());
  expect(view.result.current).toEqual([]);
  expect(phone.list).toHaveBeenCalledOnce();
});

it.each(['reset', 'withdraw', 'account'])('never restores stale, in-flight downloads after %s', async (reason) => {
  const pending = Promise.withResolvers<LitHoldTarget[]>();
  phone.list.mockReturnValueOnce(pending.promise);
  const { result } = renderHook(() => useLightTargets(true));
  await waitFor(() => expect(phone.list).toHaveBeenCalledOnce());
  act(() => {
    if (reason === 'account') {
      phone.signedOut();
    } else if (reason === 'withdraw') {
      phone.removed(4);
    } else {
      phone.published = 2;
      phone.changed();
    }
  });
  await act(async () => pending.resolve([wall]));
  expect(result.current).toEqual([]);
});

it('skips lookup for a batch and removes a turned-off download immediately', async () => {
  const view = renderHook((enabled) => useLightTargets(enabled), { initialProps: false });
  expect(phone.list).not.toHaveBeenCalled();
  view.rerender(true);
  await waitFor(() => expect(view.result.current).toEqual([wall]));
  phone.enabled = [];
  view.rerender(true);
  expect(view.result.current).toEqual([]);
});
