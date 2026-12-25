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

/** The buttons as they were: no Climb later, and the heart on. */
const without = <Spec extends SectionLayoutSpec<string>>({ ids, defaults, lockedLast }: Spec) => {
  const { climbLater: _climbLater, ...visible } = defaults.visible;
  const known = (id: string) => id !== 'climbLater';
  return {
    lockedLast,
    ids: ids.filter(known),
    defaults: { order: defaults.order.filter(known), visible: { ...visible, favorite: true } },
  };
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
  it("has the heart's place for everyone who never changed the bar, before the update or since", async () => {
    await launch(BEFORE);
    const buttons = (await launch(NOW))[surface];
    const { order, visible } = buttons.current.buttons;
    expect(visible).toMatchObject({ climbLater: true, favorite: false });
    expect(order.indexOf('climbLater')).toBe(order.indexOf('favorite') - 1);
    // Nothing stored, so a later release's defaults still reach them.
    const storedBars = [...mockStorage].filter(([key, stored]) => /ButtonsV\d$/.test(key) && stored !== 'null');
    expect(storedBars).toEqual([]);
  });

  it("joins a bar set up before the update, off, with the climber's own choices as they were, heart included", async () => {
    const before = (await launch(BEFORE))[surface];
    act(() => before.current.setVisible('share', false));
    act(() => before.current.move('queue', -1));
    const chosen = before.current.buttons;
    expect(chosen.order).not.toContain('climbLater');

    const { order, visible } = (await launch(NOW))[surface].current.buttons;
    expect(order.filter((id) => id !== 'climbLater')).toEqual(chosen.order);
    expect(visible).toEqual({ ...chosen.visible, climbLater: false });
    expect(visible.favorite).toBe(true);
  });

  it('keeps it off a bar whose heart was switched off', async () => {
    const before = (await launch(BEFORE))[surface];
    act(() => before.current.setVisible('favorite', false));
    expect((await launch(NOW))[surface].current.buttons.visible).toMatchObject({ climbLater: false, favorite: false });
  });

  it('comes with Restore defaults, which is on offer for a bar from before', async () => {
    const before = (await launch(BEFORE))[surface];
    act(() => before.current.setVisible('share', surface === 'miniPlayer'));
    const now = (await launch(NOW))[surface];
    expect(now.current.buttons.visible.favorite).toBe(true);
    act(() => now.current.restoreDefaults());
    expect(now.current.buttons.visible).toMatchObject({ climbLater: true, favorite: false });
    expect((await launch(NOW))[surface].current.buttons.visible).toMatchObject({ climbLater: true, favorite: false });
  });

  it('keeps its switch and its place through a rollback, an edit there, and the update after it', async () => {
    const first = (await launch(NOW))[surface];
    act(() => first.current.setVisible('climbLater', false));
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

describe('the bulb, stored with the buttons it was chosen with', () => {
  it('keeps the heart of a climber who changed nothing else, until they restore the defaults', async () => {
    const before = (await launch(BEFORE)).player;
    act(() => before.current.setBoardControl('lightbulb'));

    const { player } = await launch(NOW);
    expect(player.current.boardControl).toBe('lightbulb');
    expect(player.current.buttons.visible).toMatchObject({ climbLater: false, favorite: true });
    act(() => player.current.setBoardControl('wallButton'));
    expect(player.current.buttons.visible).toMatchObject({ climbLater: false, favorite: true });
    const { isDefaultPlayerButtons } = await import('../player-buttons-preference');
    expect(isDefaultPlayerButtons(player.current)).toBe(false);

    act(() => player.current.restoreDefaults());
    expect(player.current.buttons.visible).toMatchObject({ climbLater: true, favorite: false });
    expect(isDefaultPlayerButtons(player.current)).toBe(true);
  });

  it('has the bookmark for a climber who chooses it now', async () => {
    const { player } = await launch(NOW);
    act(() => player.current.setBoardControl('lightbulb'));
    const again = (await launch(NOW)).player;
    expect(again.current.buttons.visible).toMatchObject({ climbLater: true, favorite: false });
  });
});
