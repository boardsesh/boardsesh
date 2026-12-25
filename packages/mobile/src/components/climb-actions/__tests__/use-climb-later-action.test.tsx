// @vitest-environment jsdom
// The Climb later row of every climb menu, down to the store and the request:
// what it saves, and what it says where a toast can and cannot be seen.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import { climbLaterStore } from '@boardsesh/climb-actions';
import { ADD_CLIMB_LATER, REMOVE_CLIMB_LATER } from '@boardsesh/graphql/operations';
import type { Climb } from '@boardsesh/shared-schema';

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  showToast: vi.fn(),
  push: vi.fn(),
  announce: vi.fn(),
  hapticSelection: vi.fn(),
  track: vi.fn(),
  tell: vi.fn(async () => {}),
  /** The app's stack, bottom first. */
  stack: ['(tabs)'],
  /** The pages of the tab that is open. */
  tab: ['index'],
}));
vi.mock('../../../db', () => ({ getDatabaseHandle: () => null }));
vi.mock('../../../hooks/climb-later-offline-writes', () => ({}));
vi.mock('../../../hooks/use-offline-mutations', () => ({ scheduleDrain: vi.fn() }));
vi.mock('../../../offline/offline-write-transport', () => ({ offlineWriteFetch: vi.fn() }));
vi.mock('../../../lib/graphql/client', () => ({ getHttpClient: () => ({ request: mocks.request }) }));
vi.mock('../../../lib/analytics', () => ({ track: mocks.track }));
vi.mock('../../../lib/announce-queued', () => ({ announceQueued: mocks.announce }));
vi.mock('../../../lib/haptics', () => ({ hapticSelection: mocks.hapticSelection }));
vi.mock('../../../hooks/use-tell', () => ({ useTell: () => mocks.tell }));
vi.mock('../../../providers/toast-provider', () => ({ useToast: () => ({ showToast: mocks.showToast }) }));
const router = { push: mocks.push };
const navigationRef = {
  isReady: () => true,
  getCurrentRoute: () => ({ name: 'index' }),
  getRootState: () => ({
    key: 'app',
    index: mocks.stack.length - 1,
    routes: mocks.stack.map((name) => ({
      name,
      state:
        name === '(tabs)'
          ? { key: 'tab', index: mocks.tab.length - 1, routes: mocks.tab.map((page) => ({ name: page })) }
          : undefined,
    })),
  }),
};
vi.mock('expo-router', () => ({ useRouter: () => router, useNavigationContainerRef: () => navigationRef }));
const translation = { t: (key: string) => key };
vi.mock('react-i18next', () => ({ useTranslation: () => translation }));

import { startClimbLaterSession } from '../../../lib/climb-later/climb-later-session';
import { publishSheetVisibility } from '../../../lib/sheet-visibility-store';
import type { UseClimbActionsArgs } from '../use-climb-actions';
import { useClimbLaterAction } from '../use-climb-later-action';

const climb = { uuid: 'one', name: 'Crimp Line', boardType: 'kilter', mirrored: true } as unknown as Climb;
const board = { boardName: 'kilter', layoutId: 1, sizeId: 10, setIds: '1,2', angle: 35 };
const REF = { boardType: 'kilter', climbUuid: 'one' };

const run = (args: Partial<UseClimbActionsArgs> = {}, times = 1) => {
  const { result } = renderHook(() =>
    useClimbLaterAction({ climb, boardConfig: board, isAuthenticated: true, onSelectPlaylist: vi.fn(), ...args }),
  );
  for (let tap = 0; tap < times; tap += 1) {
    act(() => result.current());
  }
};
const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
const lastToast = () =>
  mocks.showToast.mock.lastCall as [string, string, undefined, { label: string; onPress(): void }];

let end: () => void;
beforeEach(() => {
  vi.clearAllMocks();
  mocks.request.mockReset().mockResolvedValue({});
  mocks.stack = ['(tabs)'];
  mocks.tab = ['index'];
  end = startClimbLaterSession({
    userId: 'viewer',
    queryClient: new QueryClient(),
    offlineEnabled: () => false,
  });
  climbLaterStore.replaceAll([], climbLaterStore.getWriteStamp());
});
afterEach(() => {
  publishSheetVisibility(false);
  end();
});

describe('a tap where a toast can be seen', () => {
  it('saves the climb as it was where the menu was opened, and leads to the list', async () => {
    run();
    expect(climbLaterStore.getSave(REF)).toMatchObject({ angle: 35, isMirror: true });
    const [words, variant, , action] = lastToast();
    expect([words, variant, action.label]).toEqual(['climbLater.savedTo', 'success', 'climbLater.seeList']);
    action.onPress();
    expect(mocks.push).toHaveBeenCalledExactlyOnceWith(
      { pathname: '/(tabs)/discover/smart/[type]', params: { type: 'CLIMB_LATER', source: 'climb_menu' } },
      { withAnchor: true },
    );
    await settle();
    expect(mocks.request).toHaveBeenCalledExactlyOnceWith(ADD_CLIMB_LATER, {
      input: expect.objectContaining({ ...REF, angle: 35, isMirror: true }),
    });
    // The toast has the haptic and the spoken line.
    expect(mocks.hapticSelection).not.toHaveBeenCalled();
    expect(mocks.announce).not.toHaveBeenCalled();
  });

  it("takes the player's direction over the climb's", () => {
    run({ mirrorControl: { isMirrored: false, onToggle: vi.fn() } });
    expect(climbLaterStore.getSave(REF)?.isMirror).toBe(false);
  });

  it('takes a saved climb off, and Undo puts the same save back', () => {
    run();
    const save = climbLaterStore.getSave(REF);
    run();
    expect(climbLaterStore.getSave(REF)).toBeUndefined();
    const [words, , , action] = lastToast();
    expect([words, action.label]).toEqual(['climbLater.removedFrom', 'climbLater.undo']);
    act(() => action.onPress());
    expect(climbLaterStore.getSave(REF)).toMatchObject(save ?? {});
  });

  it('saves and removes on a quick double tap, in that order', async () => {
    run({}, 2);
    expect(climbLaterStore.getSave(REF)).toBeUndefined();
    await settle();
    expect(mocks.request.mock.calls.map(([document]) => document)).toEqual([ADD_CLIMB_LATER, REMOVE_CLIMB_LATER]);
  });

  it.each([
    ['a lost write', new Error('offline'), 'climbLater.errors.failed'],
    [
      'a full list',
      Object.assign(new Error('refused'), {
        response: { status: 200, errors: [{ extensions: { code: 'CLIMB_LATER_FULL' } }] },
      }),
      'climbLater.errors.full',
    ],
  ])('says why %s put the row back', async (_name, error, words) => {
    mocks.request.mockRejectedValue(error);
    run();
    await settle();
    expect(climbLaterStore.getSave(REF)).toBeUndefined();
    expect(mocks.showToast).toHaveBeenLastCalledWith(words, 'error');
    expect(mocks.tell).not.toHaveBeenCalled();
  });
});

describe('a removal that is lost', () => {
  const quiet = { dismissSourceSheet: vi.fn(async () => ({ status: 'dismissed' as const })) };
  it.each([
    ['with a toast', {}],
    ['quietly', quiet],
  ])('says the climb is still saved, after a tap answered %s', async (_name, args) => {
    run();
    await settle();
    mocks.request.mockRejectedValue(new Error('offline'));
    run(args);
    await settle();
    expect(climbLaterStore.getSave(REF)).toBeDefined();
    expect(mocks.showToast).toHaveBeenLastCalledWith('climbLater.errors.notRemoved', 'error');
  });

  it('says a lost Undo did not save', async () => {
    run({}, 2);
    await settle();
    mocks.request.mockRejectedValue(new Error('offline'));
    const [, , , undo] = lastToast();
    act(() => undo.onPress());
    await settle();
    expect(climbLaterStore.getSave(REF)).toBeUndefined();
    expect(mocks.showToast).toHaveBeenLastCalledWith('climbLater.errors.failed', 'error');
  });
});

describe('a tap where a toast would be hidden', () => {
  const dismiss = vi.fn(async () => ({ status: 'dismissed' as const }));
  it.each([
    ['the player', { dismissPlayerAndWait: dismiss, analyticsSource: 'play_drawer_menu' as const }, 'player'],
    ['a sheet', { dismissSourceSheet: dismiss }, 'climb_menu'],
    ['a modal route', { openPlaylistInRoute: vi.fn() }, 'climb_menu'],
  ])('over %s, shows no toast and speaks instead', async (_name, args, source) => {
    run(args);
    expect(climbLaterStore.getSave(REF)).toBeDefined();
    expect(mocks.track).toHaveBeenLastCalledWith('Climb Later Toggled', { action: 'added', source });
    expect(mocks.hapticSelection).toHaveBeenCalledOnce();
    expect(mocks.announce).toHaveBeenLastCalledWith('climbLater.savedTo');
    run(args);
    expect(mocks.announce).toHaveBeenLastCalledWith('climbLater.removedFrom');
    expect(mocks.showToast).not.toHaveBeenCalled();
  });
});

it('speaks instead on a page opened from the summary after a session, which does not say it is one', () => {
  mocks.tab = ['index', 'summary', 'users/[userId]/index'];
  run({}, 2);
  expect(mocks.announce.mock.calls).toEqual([['climbLater.savedTo'], ['climbLater.removedFrom']]);
  expect(mocks.showToast).not.toHaveBeenCalled();
});

describe('a save that is lost, told where it can be read by then', () => {
  const quiet = { dismissPlayerAndWait: vi.fn(async () => ({ status: 'dismissed' as const })) };
  /** Taps in one place and hears back in another. */
  const lose = async (args: Partial<UseClimbActionsArgs>, meanwhile: () => void) => {
    let refuse = (_error: Error) => {};
    mocks.request.mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          refuse = reject;
        }),
    );
    run(args);
    await settle();
    mocks.showToast.mockClear();
    meanwhile();
    refuse(new Error('offline'));
    await settle();
  };

  it('is a dialog that names the climb while the player is still up', async () => {
    mocks.stack = ['(tabs)', 'play'];
    await lose(quiet, () => {});
    expect(mocks.tell).toHaveBeenCalledExactlyOnceWith('climbLater.errors.failed', 'Crimp Line');
    expect(mocks.showToast).not.toHaveBeenCalled();
  });

  it('is a toast once the player is closed', async () => {
    mocks.stack = ['(tabs)', 'play'];
    await lose(quiet, () => {
      mocks.stack = ['(tabs)'];
    });
    expect(mocks.showToast).toHaveBeenCalledExactlyOnceWith('climbLater.errors.failed', 'error');
    expect(mocks.tell).not.toHaveBeenCalled();
  });

  it.each([
    ['the player', () => (mocks.stack = ['(tabs)', 'play'])],
    ['a sheet', () => publishSheetVisibility(true)],
  ])('is a dialog when %s was opened after a tap in a list', async (_name, meanwhile) => {
    await lose({}, meanwhile);
    expect(mocks.tell).toHaveBeenCalledExactlyOnceWith('climbLater.errors.failed', 'Crimp Line');
    expect(mocks.showToast).not.toHaveBeenCalled();
  });
});

it('does nothing and claims nothing when signed out', () => {
  end();
  run();
  run({ dismissPlayerAndWait: vi.fn() });
  expect(mocks.request).not.toHaveBeenCalled();
  expect(mocks.showToast).not.toHaveBeenCalled();
  expect(mocks.announce).not.toHaveBeenCalled();
});

it("runs the Climb later list's own removal there, and never saves", () => {
  const onRemoveFromClimbLater = vi.fn();
  run({ onRemoveFromClimbLater });
  expect(onRemoveFromClimbLater).toHaveBeenCalledOnce();
  expect(climbLaterStore.getSave(REF)).toBeUndefined();
});
