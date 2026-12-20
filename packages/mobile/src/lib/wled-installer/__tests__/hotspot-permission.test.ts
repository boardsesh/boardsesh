import { beforeEach, describe, expect, it, vi } from 'vitest';

const android = vi.hoisted(() => ({
  os: 'android',
  version: 33,
  held: new Set<string>(),
  answers: {} as Record<string, string>,
  requested: [] as string[][],
}));
vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return android.os;
    },
    get Version() {
      return android.version;
    },
  },
  PermissionsAndroid: {
    PERMISSIONS: {
      ACCESS_FINE_LOCATION: 'fine',
      ACCESS_COARSE_LOCATION: 'coarse',
      NEARBY_WIFI_DEVICES: 'nearby',
    },
    RESULTS: { GRANTED: 'granted', DENIED: 'denied' },
    check: vi.fn(async (name: string) => android.held.has(name)),
    requestMultiple: vi.fn(async (names: string[]) => {
      android.requested.push(names);
      return Object.fromEntries(names.map((name) => [name, android.answers[name] ?? 'denied']));
    }),
  },
}));

import { ensureHotspotPermission } from '../hotspot-permission';

beforeEach(() => {
  android.os = 'android';
  android.version = 33;
  android.held = new Set();
  android.answers = {};
  android.requested = [];
});

describe('hotspot join permission', () => {
  it('asks nothing when the app already holds it', async () => {
    android.held.add('nearby');
    expect(await ensureHotspotPermission()).toBe(true);
    android.version = 31;
    android.held = new Set(['fine']);
    expect(await ensureHotspotPermission()).toBe(true);
    expect(android.requested).toEqual([]);
  });
  it('asks only for Nearby Wi-Fi on Android 13+, never for location', async () => {
    android.held.add('fine');
    android.answers = { nearby: 'granted' };
    expect(await ensureHotspotPermission()).toBe(true);
    expect(android.requested).toEqual([['nearby']]);
    android.answers = {};
    expect(await ensureHotspotPermission()).toBe(false);
  });
  it('asks for precise location on Android 10–12, and approximate alone is not enough', async () => {
    android.version = 31;
    android.answers = { coarse: 'granted' };
    expect(await ensureHotspotPermission()).toBe(false);
    expect(android.requested).toEqual([['fine', 'coarse']]);
    android.answers = { fine: 'granted', coarse: 'granted' };
    expect(await ensureHotspotPermission()).toBe(true);
  });
  it('needs nothing on iOS or on Android 9, where the join is unsupported anyway', async () => {
    android.os = 'ios';
    expect(await ensureHotspotPermission()).toBe(true);
    android.os = 'android';
    android.version = 28;
    expect(await ensureHotspotPermission()).toBe(true);
    expect(android.requested).toEqual([]);
  });
});
