import { describe, expect, it } from 'vitest';
import * as analytics from '../index';
import { SHARED_EVENTS } from '../events';
import {
  GYM_WIFI_EVENTS,
  gymWifiJoinFinished,
  gymWifiPasswordCopied,
  gymWifiRemoved,
  gymWifiRowDismissed,
  gymWifiRowShown,
  gymWifiSaved,
} from '../gym-wifi-events';

describe('guest Wi-Fi events', () => {
  // Everything a caller has at hand, which no event may carry.
  const secrets = { ssid: 'Guest', password: 'climbhard', gymUuid: 'gym', userId: 'me', latitude: 51.5 };

  it.each([
    [gymWifiRowShown(), 'Row Shown', {}],
    [gymWifiRowDismissed(), 'Row Dismissed', {}],
    [
      gymWifiJoinFinished({ ...secrets, surface: 'home', outcome: 'saved' }),
      'Join Finished',
      { surface: 'home', outcome: 'saved' },
    ],
    [
      gymWifiPasswordCopied({ ...secrets, surface: 'gym_page', from: 'offer' }),
      'Password Copied',
      { surface: 'gym_page', from: 'offer' },
    ],
    [gymWifiSaved({ ...secrets, access: 'ask_staff' }), 'Saved', { access: 'ask_staff' }],
    [gymWifiRemoved(), 'Removed', {}],
  ])('%# says so in closed words, and nothing else', (event, name, properties) => {
    expect(event).toEqual({ name: `Gym Wi-Fi ${name}`, properties });
  });

  it('share no name with the cross-platform catalog, and come out of the package index', () => {
    const shared = new Set<string>(Object.values(SHARED_EVENTS));
    expect(Object.values(GYM_WIFI_EVENTS).filter((name) => shared.has(name))).toEqual([]);
    expect(analytics.GYM_WIFI_EVENTS).toBe(GYM_WIFI_EVENTS);
  });
});
