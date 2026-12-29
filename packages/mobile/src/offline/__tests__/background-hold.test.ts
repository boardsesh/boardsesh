import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mockStorage = new Map<string, string>();

vi.mock('react-native-mmkv', () => ({
  createMMKV: () => ({
    getString: (key: string) => mockStorage.get(key),
    set: (key: string, value: string) => mockStorage.set(key, value),
    remove: (key: string) => mockStorage.delete(key),
    clearAll: () => mockStorage.clear(),
  }),
}));

import { isBackgrounded, onTeardown, setBackgrounded, shouldYield } from '@boardsesh/offline-sync';
import { getSetting, resetAllSettings } from '../../settings/hooks';
import { setOfflineBoardEnabled } from '../../settings/use-offline-board';
import { resetDownloadLifecycle } from '../download-lifecycle';
import {
  holdDownloadsInBackground,
  isAppAway,
  onAppAway,
  releaseBackgroundHold,
  trackAppAway,
} from '../background-hold';

const KILTER = { boardType: 'kilter', layoutId: 1, sizeId: 10 };
const TENSION = { boardType: 'tension', layoutId: 9, sizeId: 1 };

beforeEach(() => {
  mockStorage.clear();
  resetAllSettings();
  resetDownloadLifecycle();
});

afterEach(() => {
  releaseBackgroundHold();
  trackAppAway(false);
});

describe('background hold', () => {
  it('holds a board under the key its download is enabled with, and no other board', () => {
    setOfflineBoardEnabled(KILTER, true);
    setOfflineBoardEnabled(TENSION, true);
    // The scheduler's `getEnabledBoards` reads this setting.
    const [kilterKey, tensionKey] = getSetting('syncEnabledBoards');

    holdDownloadsInBackground([KILTER]);
    setBackgrounded(true);

    expect(shouldYield()).toBe(false);
    expect(shouldYield(kilterKey)).toBe(false);
    expect(shouldYield(tensionKey)).toBe(true);
  });

  it('stops everything before release returns', () => {
    setOfflineBoardEnabled(KILTER, true);
    const [kilterKey] = getSetting('syncEnabledBoards');
    holdDownloadsInBackground([KILTER]);
    setBackgrounded(true);
    const stopped = vi.fn(() => shouldYield(kilterKey));
    const unsubscribe = onTeardown(stopped);

    releaseBackgroundHold();
    unsubscribe();

    expect(stopped).toHaveBeenCalledOnce();
    expect(stopped).toHaveReturnedWith(true);
  });

  it('reads an empty list as no hold', () => {
    holdDownloadsInBackground([]);
    setBackgrounded(true);

    expect(shouldYield()).toBe(true);
  });
});

describe('the app leaving and coming back', () => {
  it('is heard before the engine on the way out, and after it on the way back', () => {
    const heard: { isAway: boolean; engineIsAway: boolean }[] = [];
    const leave = onAppAway(() => heard.push({ isAway: isAppAway(), engineIsAway: isBackgrounded() }));
    trackAppAway(true);
    trackAppAway(false);
    leave();
    trackAppAway(true);
    expect(heard).toEqual([
      { isAway: true, engineIsAway: false },
      { isAway: false, engineIsAway: false },
    ]);
  });

  it('has the hold in place when the engine looks whether to stop, and stops without one', () => {
    const looks: boolean[] = [];
    const leaveTeardown = onTeardown(() => looks.push(shouldYield()));
    const leave = onAppAway(() => (isAppAway() ? holdDownloadsInBackground([KILTER]) : releaseBackgroundHold()));
    trackAppAway(true);
    trackAppAway(false);
    leave();
    trackAppAway(true);
    leaveTeardown();
    expect(looks).toEqual([false, true]);
  });

  it('reaches the engine past a listener that breaks', () => {
    const leave = onAppAway(() => {
      throw new Error('broken');
    });
    trackAppAway(true);
    leave();
    expect(shouldYield()).toBe(true);
  });
});
