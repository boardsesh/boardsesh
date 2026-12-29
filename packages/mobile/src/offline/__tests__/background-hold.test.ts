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

import { onTeardown, setBackgrounded, shouldYield } from '@boardsesh/offline-sync';
import { getSetting, resetAllSettings } from '../../settings/hooks';
import { setOfflineBoardEnabled } from '../../settings/use-offline-board';
import { resetDownloadLifecycle } from '../download-lifecycle';
import { holdDownloadsInBackground, releaseBackgroundHold } from '../background-hold';

const KILTER = { boardType: 'kilter', layoutId: 1, sizeId: 10 };
const TENSION = { boardType: 'tension', layoutId: 9, sizeId: 1 };

beforeEach(() => {
  mockStorage.clear();
  resetAllSettings();
  resetDownloadLifecycle();
});

afterEach(() => {
  releaseBackgroundHold();
  setBackgrounded(false);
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
