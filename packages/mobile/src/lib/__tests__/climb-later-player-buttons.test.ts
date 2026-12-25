// @vitest-environment jsdom
// Climb later in View options › Buttons (#6002), through an update and back.
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SectionLayoutSpec } from '../section-layout';

const mockStorage = new Map<string, string>();
vi.mock('react-native-mmkv', () => ({
  createMMKV: () => ({
    getString: (key: string) => mockStorage.get(key),
    set: (key: string, value: string) => mockStorage.set(key, value),
    remove: (key: string) => mockStorage.delete(key),
    clearAll: () => mockStorage.clear(),
  }),
}));

const BEFORE = 'before Climb later';
const NOW = 'now';
type Bundle = typeof BEFORE | typeof NOW;

const without = <Spec extends SectionLayoutSpec<string>>({ ids, defaults, ...rest }: Spec) => {
  const { climbLater: _climbLater, ...visible } = defaults.visible;
  const known = (id: string) => id !== 'climbLater';
  return { ...rest, ids: ids.filter(known), defaults: { order: defaults.order.filter(known), visible } };
};

/** The app as it starts on what is stored, in this bundle or in the one before Climb later. */
async function launch(bundle: Bundle) {
  vi.resetModules();
  vi.doMock('../player-buttons', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../player-buttons')>();
    if (bundle === NOW) {
      return actual;
    }
    const layout = without(actual.PLAYER_BUTTONS_LAYOUT);
    return { ...actual, PLAYER_BUTTONS_LAYOUT: layout, DEFAULT_PLAYER_BUTTONS: layout.defaults };
  });
  vi.doMock('../mini-player-buttons', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../mini-player-buttons')>();
    if (bundle === NOW) {
      return actual;
    }
    const layout = without(actual.MINI_PLAYER_BUTTONS_LAYOUT);
    return { ...actual, MINI_PLAYER_BUTTONS_LAYOUT: layout, DEFAULT_MINI_PLAYER_BUTTONS: layout.defaults };
  });
  const { usePlayerButtonsEditor } = await import('../player-buttons-preference');
  const { useMiniPlayerButtonsEditor } = await import('../mini-player-buttons-preference');
  return {
    player: renderHook(() => usePlayerButtonsEditor()).result,
    miniPlayer: renderHook(() => useMiniPlayerButtonsEditor()).result,
  };
}

beforeEach(() => {
  mockStorage.clear();
});

describe.each(['player', 'miniPlayer'] as const)('Climb later among the buttons of the %s', (surface) => {
  it('is off for everyone, just before Favorite, and an untouched bar stays the default one', async () => {
    const buttons = (await launch(NOW))[surface];
    const { order, visible } = buttons.current.buttons;
    expect((visible as Record<string, boolean>).climbLater).toBe(false);
    expect(order.indexOf('climbLater')).toBe(order.indexOf('favorite') - 1);
    // Nothing stored, so a later release's defaults still reach them.
    const storedBars = [...mockStorage].filter(([key, stored]) => /ButtonsV\d$/.test(key) && stored !== 'null');
    expect(storedBars).toEqual([]);
  });

  it("joins a bar set up before the update, off, with the climber's own choices as they were", async () => {
    const before = (await launch(BEFORE))[surface];
    act(() => before.current.setVisible('share', false));
    act(() => before.current.move('queue', -1));
    const chosen = before.current.buttons;
    expect(chosen.order).not.toContain('climbLater');

    const { order, visible } = (await launch(NOW))[surface].current.buttons;
    expect(order.filter((id) => id !== 'climbLater')).toEqual(chosen.order);
    expect(visible).toEqual({ ...chosen.visible, climbLater: false });
  });

  it('keeps its switch and its place through a rollback, an edit there, and the update after it', async () => {
    const first = (await launch(NOW))[surface];
    act(() => first.current.setVisible('climbLater', true));
    act(() => first.current.move('climbLater', 1));
    const chosen = first.current.buttons;

    const rolledBack = (await launch(BEFORE))[surface];
    expect(rolledBack.current.buttons.order).toEqual(chosen.order.filter((id) => id !== 'climbLater'));
    act(() => rolledBack.current.setVisible('queue', false));

    const { order, visible } = (await launch(NOW))[surface].current.buttons;
    expect(order).toEqual(chosen.order);
    expect(visible).toEqual({ ...chosen.visible, queue: false });
  });
});
