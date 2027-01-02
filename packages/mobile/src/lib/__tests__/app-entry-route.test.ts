import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The raw bytes behind the settings store, so a test can plant a value no
// current build would write.
const storedBytes = vi.hoisted(() => new Map<string, string>());

vi.mock('react-native-mmkv', () => ({
  createMMKV: () => ({
    getString: (key: string) => storedBytes.get(key),
    set: (key: string, value: string) => storedBytes.set(key, value),
    remove: (key: string) => storedBytes.delete(key),
    clearAll: () => storedBytes.clear(),
  }),
}));

import { getAppEntryHref, getAppEntryTab, normaliseStartupScreen } from '../app-entry-route';
import { setSetting } from '../../settings/hooks';

describe('ordinary app entry', () => {
  beforeEach(() => {
    storedBytes.clear();
    vi.stubEnv('EXPO_PUBLIC_SCREENSHOT_MODE', undefined);
  });

  afterEach(() => {
    storedBytes.clear();
    vi.unstubAllEnvs();
  });

  it('opens Home when nothing is stored', () => {
    expect(getAppEntryTab()).toBe('home');
    expect(getAppEntryHref()).toBe('/(tabs)/home');
  });

  // Everyone who picked Climbs by hand keeps it through the change of default.
  it('opens Climbs once the climber chose Climbs in Settings', () => {
    setSetting('startupScreen', 'climbs');
    expect(getAppEntryTab()).toBe('climbs');
    expect(getAppEntryHref()).toBe('/(tabs)/climbs');
  });

  it('goes back to Home when the climber switches back', () => {
    setSetting('startupScreen', 'climbs');
    setSetting('startupScreen', 'home');
    expect(getAppEntryTab()).toBe('home');
  });

  // A value from a later build, a hand-edited store or broken bytes must not
  // strand anyone on a tab that does not exist.
  it.each(['"profile"', '"Climbs"', 'true', 'null', '{"tab":"climbs"}', 'not-json'])(
    'opens Home when storage holds %s',
    (bytes) => {
      storedBytes.set('startupScreen', bytes);
      expect(getAppEntryTab()).toBe('home');
      expect(getAppEntryHref()).toBe('/(tabs)/home');
    },
  );

  // The Settings row reads the same value through the same function, so a
  // launch that opens Home never sits under a row with nothing chosen.
  it.each([
    ['home', 'home'],
    ['climbs', 'climbs'],
    ['profile', 'home'],
    ['Climbs', 'home'],
    [true, 'home'],
    [null, 'home'],
    [undefined, 'home'],
    [{ tab: 'climbs' }, 'home'],
  ])('reads a stored %j as %s, for launch and Settings alike', (storedValue, expected) => {
    expect(normaliseStartupScreen(storedValue)).toBe(expected);
  });

  it('opens the tab the Settings row shows for an unknown stored value', () => {
    storedBytes.set('startupScreen', '"profile"');
    expect(getAppEntryTab()).toBe(normaliseStartupScreen('profile'));
  });

  it.each(['home', 'climbs'] as const)('opens the chosen %s tab regardless of capture flags', (startupScreen) => {
    vi.stubEnv('EXPO_PUBLIC_SCREENSHOT_MODE', '1');
    setSetting('startupScreen', startupScreen);
    expect(getAppEntryTab()).toBe(startupScreen);
    expect(getAppEntryHref()).toBe(`/(tabs)/${startupScreen}`);
  });
});
