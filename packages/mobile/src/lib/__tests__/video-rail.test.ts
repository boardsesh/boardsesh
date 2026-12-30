import { beforeEach, describe, expect, it, vi } from 'vitest';

const phone = new Map<string, string>();
vi.mock('react-native-mmkv', () => ({
  createMMKV: () => ({
    getString: (key: string) => phone.get(key),
    set: (key: string, value: string) => phone.set(key, value),
    remove: (key: string) => phone.delete(key),
    clearAll: () => phone.clear(),
  }),
}));

/** The app as it starts with this in its settings. */
async function startsWith(stored?: unknown) {
  phone.clear();
  if (stored !== undefined) {
    phone.set('videoRailButtonsV1', JSON.stringify(stored));
  }
  vi.resetModules();
  const { videoRailStore: store, ...rest } = await import('../video-rail');
  const { resetAllSettings } = await import('../../settings/hooks');
  return { store, resetAllSettings, ...rest };
}
const kept = (): unknown => JSON.parse(phone.get('videoRailButtonsV1') ?? 'null');
const DEFAULT = ['like', 'comments', 'compare', 'climbLater', 'climb'];
const ALL_ON = { like: true, comments: true, compare: true, climbLater: true, climb: true };

beforeEach(() => phone.clear());

describe('the buttons beside a video, as this phone keeps them', () => {
  it('starts with all of them, and keeps nothing until something is changed', async () => {
    const { store } = await startsWith();
    expect([store.getLayout(), kept()]).toEqual([{ order: DEFAULT, visible: ALL_ON }, null]);
    store.setVisible('like', false);
    store.move('climb', -1);
    expect(kept()).toEqual({
      version: 1,
      order: ['like', 'comments', 'compare', 'climb', 'climbLater'],
      visible: { ...ALL_ON, like: false },
    });
  });

  it('is still there the next time the app starts', async () => {
    const { store } = await startsWith({
      version: 1,
      order: ['climb', ...DEFAULT.slice(0, 4)],
      visible: { ...ALL_ON, climb: false },
    });
    expect(store.getLayout()).toEqual({
      order: ['climb', 'like', 'comments', 'compare', 'climbLater'],
      visible: { ...ALL_ON, climb: false },
    });
  });

  it('keeps a button of a later app through a change made here', async () => {
    const { store } = await startsWith({
      version: 1,
      order: ['compare', 'climbLater', 'share', 'like', 'comments', 'climb'],
      visible: { ...ALL_ON, share: false, like: false },
    });
    expect(store.getLayout()).toEqual({
      order: ['compare', 'climbLater', 'like', 'comments', 'climb'],
      visible: { ...ALL_ON, like: false },
    });
    store.setVisible('comments', false);
    expect(kept()).toEqual({
      version: 1,
      order: ['compare', 'climbLater', 'share', 'like', 'comments', 'climb'],
      visible: { ...ALL_ON, share: false, like: false, comments: false },
    });
  });

  it('puts a button that an earlier app did not have after the one it follows, switched on', async () => {
    const { store } = await startsWith({
      version: 1,
      order: ['climb', 'compare', 'like'],
      visible: { climb: true, compare: false, like: true },
    });
    expect(store.getLayout()).toEqual({
      order: ['climb', 'compare', 'climbLater', 'like', 'comments'],
      visible: { ...ALL_ON, compare: false },
    });
  });

  it.each([
    ['another version', { version: 2, order: ['climb'], visible: {} }],
    ['nothing in it', { version: 1 }],
    ['the wrong things in it', { version: 1, order: [null, 4, 'nope'], visible: { like: 'no', climb: null } }],
    ['no record at all', 'like'],
  ])('is as it came with %s', async (_what, stored) => {
    const { store } = await startsWith(stored);
    expect(store.getLayout()).toEqual({ order: DEFAULT, visible: ALL_ON });
  });

  it('is as it came after Restore defaults and after a reset of every setting', async () => {
    const { store, resetAllSettings } = await startsWith();
    store.move('climb', -1);
    store.restoreDefaults();
    expect([store.getLayout().order, kept()]).toEqual([DEFAULT, null]);
    store.setVisible('like', false);
    resetAllSettings();
    expect(store.getLayout().visible).toEqual(ALL_ON);
  });
});

describe('a rail with nothing on it', () => {
  it('is one where they hid all that they can have', async () => {
    const { store, isRailHidden } = await startsWith();
    const all = { comments: true, compare: true, climbLater: true };
    const few = { comments: false, compare: false, climbLater: false };
    const isHidden = () => [isRailHidden(store.getLayout(), all), isRailHidden(store.getLayout(), few)];
    expect(isHidden()).toEqual([false, false]);
    store.setVisible('like', false);
    store.setVisible('climb', false);
    expect(isHidden()).toEqual([false, true]);
    store.setVisible('comments', false);
    store.setVisible('compare', false);
    expect(isHidden()).toEqual([false, true]);
    store.setVisible('climbLater', false);
    expect(isHidden()).toEqual([true, true]);
  });
});
