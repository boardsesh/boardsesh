import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mockStorage = new Map<string, string>();

vi.mock('react-native-mmkv', () => {
  const createMockInstance = () => ({
    getString(key: string) {
      return mockStorage.get(key);
    },
    set(key: string, value: string) {
      mockStorage.set(key, value);
    },
    remove(key: string) {
      mockStorage.delete(key);
    },
    clearAll() {
      mockStorage.clear();
    },
  });
  return { createMMKV: vi.fn(() => createMockInstance()) };
});

import { getSetting, hasSetting, setSetting, getAllSettings, resetAllSettings, subscribeSettings } from '../hooks';
import { DEFAULT_SETTINGS } from '../defaults';

describe('settings', () => {
  beforeEach(() => {
    mockStorage.clear();
    // getAllSettings() memoises its snapshot at module level; tests below poke
    // mockStorage directly (bypassing setSetting/emitChange), so bust the cache.
    resetAllSettings();
  });

  it('distinguishes an absent key from an explicit null or malformed stored record', () => {
    expect(hasSetting('playerButtonsV3')).toBe(false);
    setSetting('playerButtonsV3', null);
    expect(hasSetting('playerButtonsV3')).toBe(true);
    mockStorage.set('playerButtonsV3', 'broken');
    expect(hasSetting('playerButtonsV3')).toBe(true);
  });

  describe('getSetting', () => {
    it('returns default when no value is stored', () => {
      expect(getSetting('autoConnectBle')).toBe(true);
      expect(getSetting('alwaysDrive')).toBe(false);
      expect(getSetting('disconnectWhenDrivingEnds')).toBe(false);
      expect(getSetting('spraywallLightAdjacentHolds')).toBe(false);
      expect(getSetting('theme')).toBe('system');
      expect(getSetting('qaPromptOnLaunch')).toBe(false);
      expect(getSetting('defaultBoardUuid')).toBeNull();
      expect(getSetting('syncEnabledBoards')).toEqual([]);
    });

    it('returns stored value parsed from JSON', () => {
      mockStorage.set('autoConnectBle', 'false');
      expect(getSetting('autoConnectBle')).toBe(false);
    });

    it('preserves a saved Always drive the wall opt-in', () => {
      mockStorage.set('alwaysDrive', 'true');
      expect(getSetting('alwaysDrive')).toBe(true);
    });

    it('returns stored string value parsed from JSON', () => {
      mockStorage.set('theme', '"dark"');
      expect(getSetting('theme')).toBe('dark');
    });

    it('returns stored array value parsed from JSON', () => {
      mockStorage.set('syncEnabledBoards', '["board-1","board-2"]');
      expect(getSetting('syncEnabledBoards')).toEqual(['board-1', 'board-2']);
    });

    it('returns default on invalid JSON', () => {
      mockStorage.set('autoConnectBle', 'not-json');
      expect(getSetting('autoConnectBle')).toBe(DEFAULT_SETTINGS.autoConnectBle);
    });

    it('returns default on empty string JSON', () => {
      mockStorage.set('theme', '');
      expect(getSetting('theme')).toBe(DEFAULT_SETTINGS.theme);
    });
  });

  describe('setSetting', () => {
    it('keeps Spraywall upper lighting independent from MoonBoard upper lighting', () => {
      setSetting('moonboardLightAdjacentHolds', true);
      expect(getSetting('spraywallLightAdjacentHolds')).toBe(false);
      setSetting('spraywallLightAdjacentHolds', true);
      setSetting('moonboardLightAdjacentHolds', false);
      expect(getSetting('spraywallLightAdjacentHolds')).toBe(true);
      expect(getSetting('moonboardLightAdjacentHolds')).toBe(false);
    });
    it('writes JSON-stringified boolean to storage', () => {
      setSetting('autoConnectBle', false);
      expect(mockStorage.get('autoConnectBle')).toBe('false');
    });

    it('writes JSON-stringified string to storage', () => {
      setSetting('theme', 'dark');
      expect(mockStorage.get('theme')).toBe('"dark"');
    });

    it('writes JSON-stringified array to storage', () => {
      setSetting('syncEnabledBoards', ['a', 'b']);
      expect(mockStorage.get('syncEnabledBoards')).toBe('["a","b"]');
    });

    it('writes JSON-stringified null to storage', () => {
      setSetting('defaultBoardUuid', null);
      expect(mockStorage.get('defaultBoardUuid')).toBe('null');
    });

    it('overwrites a previously stored value', () => {
      setSetting('theme', 'dark');
      setSetting('theme', 'light');
      expect(mockStorage.get('theme')).toBe('"light"');
    });
  });

  describe('getAllSettings', () => {
    it('returns all defaults when nothing is stored', () => {
      expect(getAllSettings()).toEqual(DEFAULT_SETTINGS);
    });

    it('merges stored values with defaults', () => {
      mockStorage.set('theme', '"dark"');
      mockStorage.set('autoConnectBle', 'false');

      const settings = getAllSettings();

      expect(settings.theme).toBe('dark');
      expect(settings.autoConnectBle).toBe(false);
      expect(settings.restTimerSound).toBe(DEFAULT_SETTINGS.restTimerSound);
      expect(settings.hapticFeedbackEnabled).toBe(DEFAULT_SETTINGS.hapticFeedbackEnabled);
      expect(settings.notifySessionInvites).toBe(DEFAULT_SETTINGS.notifySessionInvites);
      expect(settings.notifyClimbComments).toBe(DEFAULT_SETTINGS.notifyClimbComments);
      expect(settings.defaultBoardUuid).toBe(DEFAULT_SETTINGS.defaultBoardUuid);
      expect(settings.syncEnabledBoards).toEqual(DEFAULT_SETTINGS.syncEnabledBoards);
    });

    it('ignores invalid JSON entries and uses defaults', () => {
      mockStorage.set('theme', 'broken{json');
      mockStorage.set('autoConnectBle', 'false');

      const settings = getAllSettings();

      expect(settings.theme).toBe(DEFAULT_SETTINGS.theme);
      expect(settings.autoConnectBle).toBe(false);
    });

    it('returns the same reference on consecutive calls (cached snapshot)', () => {
      const first = getAllSettings();
      const second = getAllSettings();
      expect(second).toBe(first);
    });

    it('returns a new reference after a setSetting (cache busted)', () => {
      const before = getAllSettings();
      setSetting('theme', 'dark');
      const after = getAllSettings();
      expect(after).not.toBe(before);
      expect(after.theme).toBe('dark');
    });

    it('returns a new reference after resetAllSettings (cache busted)', () => {
      const before = getAllSettings();
      resetAllSettings();
      const after = getAllSettings();
      expect(after).not.toBe(before);
    });
  });

  describe('resetAllSettings', () => {
    it('deletes all settings keys from storage', () => {
      mockStorage.set('theme', '"dark"');
      mockStorage.set('autoConnectBle', 'false');
      mockStorage.set('restTimerCountdownCues', 'false');

      resetAllSettings();

      for (const key of Object.keys(DEFAULT_SETTINGS)) {
        expect(mockStorage.has(key)).toBe(false);
      }
    });

    it('leaves storage empty after reset', () => {
      setSetting('theme', 'dark');
      setSetting('autoConnectBle', false);

      resetAllSettings();

      expect(mockStorage.size).toBe(0);
    });

    it('returns defaults after reset', () => {
      setSetting('theme', 'dark');
      setSetting('hapticFeedbackEnabled', false);

      resetAllSettings();

      expect(getAllSettings()).toEqual(DEFAULT_SETTINGS);
    });

    it('wipes keys that are not part of DEFAULT_SETTINGS', () => {
      setSetting('theme', 'dark');
      // A stale key left over from a previous app version, not in DEFAULT_SETTINGS.
      mockStorage.set('legacyOrphanKey', '"stale"');

      resetAllSettings();

      expect(mockStorage.has('legacyOrphanKey')).toBe(false);
      expect(mockStorage.size).toBe(0);
    });
  });

  describe('setSetting then getSetting roundtrip', () => {
    it('roundtrips a boolean', () => {
      setSetting('restTimerCountdownCues', false);
      expect(getSetting('restTimerCountdownCues')).toBe(false);
    });

    it('roundtrips a string', () => {
      setSetting('theme', 'light');
      expect(getSetting('theme')).toBe('light');
    });

    it('roundtrips an array', () => {
      const boards = ['uuid-1', 'uuid-2', 'uuid-3'];
      setSetting('syncEnabledBoards', boards);
      expect(getSetting('syncEnabledBoards')).toEqual(boards);
    });

    it('roundtrips null', () => {
      setSetting('defaultBoardUuid', 'some-uuid');
      expect(getSetting('defaultBoardUuid')).toBe('some-uuid');
      setSetting('defaultBoardUuid', null);
      expect(getSetting('defaultBoardUuid')).toBeNull();
    });
  });

  // The non-React read of the same change signal `useSetting` rides. The
  // connectivity store's binding lives on it: a module-level singleton cannot
  // see a hook, and offline mode has to notice a write from anywhere.
  describe('subscribeSettings', () => {
    // The listener set is module-level and outlives each test, so a subscription
    // left open would still be called by the NEXT test's writes.
    const openSubscriptions: Array<() => void> = [];
    function subscribeForThisTest(listener: () => void): () => void {
      const unsubscribe = subscribeSettings(listener);
      openSubscriptions.push(unsubscribe);
      return unsubscribe;
    }

    afterEach(() => {
      for (const unsubscribe of openSubscriptions.splice(0)) {
        unsubscribe();
      }
    });

    it('notifies after a write', () => {
      const listener = vi.fn();
      subscribeForThisTest(listener);

      setSetting('offlineMode', true);

      expect(listener).toHaveBeenCalledTimes(1);
      expect(getSetting('offlineMode')).toBe(true);
      expect(listener).toHaveBeenCalledWith({ kind: 'setting', key: 'offlineMode' });
    });

    it('notifies after a reset-all, which is a change to every key at once', () => {
      setSetting('offlineMode', true);
      const listener = vi.fn();
      subscribeForThisTest(listener);

      resetAllSettings();

      expect(listener).toHaveBeenCalledTimes(1);
      expect(getSetting('offlineMode')).toBe(false);
      expect(listener).toHaveBeenCalledWith({ kind: 'reset' });
    });

    it('stops on unsubscribe', () => {
      const listener = vi.fn();
      const unsubscribe = subscribeForThisTest(listener);
      unsubscribe();

      setSetting('offlineMode', true);

      expect(listener).not.toHaveBeenCalled();
    });
  });
});
