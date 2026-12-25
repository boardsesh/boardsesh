// @vitest-environment jsdom
// The heart became the Climb later bookmark (#6002): what each older bundle stored
// for the player and the MiniPlayer, read by this one, and by that one again.
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockStorage = new Map<string, string>();
vi.mock('react-native-mmkv', () => ({
  createMMKV: () => ({
    getString: (key: string) => mockStorage.get(key),
    set: (key: string, value: string) => mockStorage.set(key, value),
    remove: (key: string) => mockStorage.delete(key),
    clearAll: () => mockStorage.clear(),
  }),
}));

type OlderKey = 'playerButtonsV2' | 'playerButtonsV3' | 'playerButtonsV4' | 'miniPlayerButtonsV1';

/** The buttons in the order each older release had them, written out so a change in the source shows here. */
const ORDER: Record<OlderKey, readonly string[]> = {
  playerButtonsV2: ['mirror', 'favorite', 'queue', 'share', 'angle'],
  playerButtonsV3: ['mirror', 'angle', 'favorite', 'share', 'queue'],
  playerButtonsV4: ['mirror', 'angle', 'playNext', 'climbLater', 'favorite', 'share', 'queue'],
  miniPlayerButtonsV1: [
    'next',
    'previous',
    'mirror',
    'climbLater',
    'favorite',
    'wallDisplay',
    'queue',
    'share',
    'angle',
  ],
};
const ON: Record<OlderKey, readonly string[]> = {
  playerButtonsV2: ['mirror', 'favorite', 'queue'],
  playerButtonsV3: ORDER.playerButtonsV3,
  playerButtonsV4: ORDER.playerButtonsV4.filter((id) => id !== 'climbLater'),
  miniPlayerButtonsV1: ['next', 'previous', 'mirror', 'favorite', 'wallDisplay'],
};
const OLDER_KEYS = Object.keys(ORDER) as OlderKey[];
const WITH_BOTH = ['playerButtonsV4', 'miniPlayerButtonsV1'] as const;

/** A stored bar: that release's own, but for `change`. */
const bar = (key: OlderKey, change: Record<string, boolean> = {}, order = ORDER[key]) => ({
  version: 1,
  order,
  visible: { ...Object.fromEntries(order.map((id) => [id, ON[key].includes(id)])), ...change },
});
const write = (key: string, record: unknown) => mockStorage.set(key, JSON.stringify(record));
const read = (key: string): unknown => JSON.parse(mockStorage.get(key) ?? '"nothing"');
const newKey = (key: OlderKey) => (key === 'miniPlayerButtonsV1' ? 'miniPlayerButtonsV2' : 'playerButtonsV5');

async function launch(surface: OlderKey) {
  vi.resetModules();
  const { usePlayerButtonsEditor } = await import('../player-buttons-preference');
  const { useMiniPlayerButtonsEditor } = await import('../mini-player-buttons-preference');
  const player = renderHook(() => usePlayerButtonsEditor()).result;
  const miniPlayer = renderHook(() => useMiniPlayerButtonsEditor()).result;
  return surface === 'miniPlayerButtonsV1' ? miniPlayer : player;
}
/** The bar this bundle draws from an older record. */
const updated = async (key: OlderKey, record: unknown) => {
  write(key, record);
  return (await launch(key)).current.buttons;
};

beforeEach(() => {
  mockStorage.clear();
});

describe.each(OLDER_KEYS)('a bar stored as %s', (key) => {
  const changed = { share: !ON[key].includes('share') };

  it.each([true, false])('shows the bookmark where the heart was, switched on: %s', async (isOn) => {
    // The heart moved to the end, so its place is the climber's and not the default one.
    const order = [...ORDER[key].filter((id) => id !== 'favorite'), 'favorite'];
    const { order: now, visible } = await updated(key, bar(key, { ...changed, favorite: isOn }, order));
    const others = order.filter((id) => id !== 'favorite' && id !== 'climbLater');
    expect(now.filter((id) => others.includes(id) || id === 'climbLater')).toEqual([...others, 'climbLater']);
    expect(visible).toMatchObject({ ...changed, climbLater: isOn });
    expect(now).not.toContain('favorite');
    expect(visible).not.toHaveProperty('favorite');
  });

  it('gets the new defaults when the climber never changed it', async () => {
    const { visible } = await updated(key, bar(key));
    expect(visible.climbLater).toBe(true);
    // Nothing stored, so a later release's defaults still reach them.
    expect(read(newKey(key))).toBeNull();
  });

  it('is left as it was, so a rollback finds it, and is not read a second time', async () => {
    const own = bar(key, changed);
    write(key, own);
    const now = await launch(key);
    act(() => now.current.setVisible('climbLater', false));
    act(() => now.current.move('climbLater', -1));
    const chosen = now.current.buttons;
    expect(read(key)).toEqual(own);

    // Rolled back, changed there, and updated again.
    write(key, bar(key, { ...changed, mirror: false }));
    expect((await launch(key)).current.buttons).toEqual(chosen);
  });

  it('goes to the new defaults with Restore defaults, for good', async () => {
    const own = bar(key, { ...changed, favorite: false });
    write(key, own);
    const now = await launch(key);
    act(() => now.current.restoreDefaults());
    expect(now.current.buttons.visible.climbLater).toBe(true);
    expect(read(newKey(key))).toBeNull();
    expect(read(key)).toEqual(own);
    expect((await launch(key)).current.buttons).toEqual(now.current.buttons);
  });
});

describe.each(WITH_BOTH)('a bar stored as %s with both the heart and the bookmark', (key) => {
  const withPlaces = (first: string, second: string) => {
    const others = ORDER[key].filter((id) => id !== 'favorite' && id !== 'climbLater');
    return { others, order: [first, ...others, second] };
  };

  it.each([
    ['both on', 'climbLater', 'favorite', { climbLater: true, favorite: true }, 'first', true],
    ['both on, the heart first', 'favorite', 'climbLater', { climbLater: true, favorite: true }, 'first', true],
    ['only the heart on', 'climbLater', 'favorite', { climbLater: false, favorite: true }, 'last', true],
    ['only the bookmark on', 'favorite', 'climbLater', { climbLater: true, favorite: false }, 'last', true],
    ['both off', 'climbLater', 'favorite', { climbLater: false, favorite: false }, 'last', false],
    ['both off, the heart first', 'favorite', 'climbLater', { climbLater: false, favorite: false }, 'first', false],
  ] as const)('keeps one: %s', async (_case, first, second, switches, place, isOn) => {
    const { others, order } = withPlaces(first, second);
    const now = await updated(key, bar(key, switches, order));
    expect(now.order).toEqual(place === 'first' ? ['climbLater', ...others] : [...others, 'climbLater']);
    expect(now.visible.climbLater).toBe(isOn);
  });

  it('is the new default when it was that already, so nothing is stored', async () => {
    await updated(key, bar(key, { climbLater: true, favorite: false }));
    expect(read(newKey(key))).toBeNull();
  });
});

describe('which older player bar is read', () => {
  it('is the newest there is, also when that one is on the defaults', async () => {
    write('playerButtonsV2', bar('playerButtonsV2', { mirror: false }));
    write('playerButtonsV3', bar('playerButtonsV3', { angle: false }));
    expect((await launch('playerButtonsV3')).current.buttons.visible).toMatchObject({ mirror: true, angle: false });

    mockStorage.delete('playerButtonsV5');
    write('playerButtonsV4', null);
    expect((await launch('playerButtonsV4')).current.buttons.visible).toMatchObject({ mirror: true, angle: true });
  });

  it('switches Play next off only on a bar from before there was one', async () => {
    expect((await updated('playerButtonsV3', bar('playerButtonsV3', { share: false }))).visible).toMatchObject({
      playNext: false,
    });
    mockStorage.clear();
    expect((await updated('playerButtonsV4', bar('playerButtonsV4', { share: false }))).visible).toMatchObject({
      playNext: true,
    });
  });
});

describe('the bulb, stored with the buttons it was chosen with', () => {
  const launchPlayer = async () => {
    vi.resetModules();
    const { isDefaultPlayerButtons, usePlayerButtonsEditor } = await import('../player-buttons-preference');
    return { isDefaultPlayerButtons, player: renderHook(() => usePlayerButtonsEditor()).result };
  };

  it.each(['playerButtonsV2', 'playerButtonsV3', 'playerButtonsV4'] as const)(
    'stays, with the bookmark for a climber who changed nothing else: %s',
    async (key) => {
      const own = { ...bar(key), boardControl: 'lightbulb' };
      write(key, own);
      const { player, isDefaultPlayerButtons } = await launchPlayer();
      expect(player.current.boardControl).toBe('lightbulb');
      expect(player.current.buttons.visible).toMatchObject({ climbLater: true, playNext: true });
      expect(read(key)).toEqual(own);
      act(() => player.current.setBoardControl('wallButton'));
      expect(isDefaultPlayerButtons(player.current)).toBe(true);
      expect(read('playerButtonsV5')).toBeNull();
    },
  );

  it("stays beside a climber's own buttons, until they restore the defaults", async () => {
    write('playerButtonsV4', { ...bar('playerButtonsV4', { favorite: false }), boardControl: 'lightbulb' });
    const { player, isDefaultPlayerButtons } = await launchPlayer();
    expect(player.current.boardControl).toBe('lightbulb');
    expect(player.current.buttons.visible.climbLater).toBe(false);
    act(() => player.current.restoreDefaults());
    expect(player.current.buttons.visible.climbLater).toBe(true);
    expect(isDefaultPlayerButtons(player.current)).toBe(true);
  });
});
