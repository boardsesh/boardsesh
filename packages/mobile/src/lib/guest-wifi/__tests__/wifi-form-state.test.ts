import { describe, expect, it } from 'vitest';
import type { GymGuestWifi } from '../guest-wifi-requests';
import { isNewerNetwork, isWifiFormChanged, openWifiForm, takeNetwork, type WifiFormState } from '../wifi-form-state';
import type { WifiForm } from '../guest-wifi-network';

const NETWORK: GymGuestWifi = {
  gymUuid: 'cellar',
  ssid: 'Cellar_Guest',
  passwordAccess: 'SHARED',
  updatedAt: '2027-01-01T09:00:00.000Z',
  viewerCanRemove: true,
};
const NEWER: GymGuestWifi = { ...NETWORK, ssid: 'Cellar_New', updatedAt: '2027-01-02T09:00:00.000Z' };
const writing = (changes: Partial<WifiForm>, network: GymGuestWifi | null = NETWORK): WifiFormState => {
  const opened = openWifiForm(network);
  return { ...opened, form: { ...opened.form, ...changes } };
};

describe('a network that was saved elsewhere', () => {
  it('is another save, or none any more', () => {
    const state = openWifiForm(NETWORK);
    expect([NETWORK, NEWER, null].map((network) => isNewerNetwork(state, network))).toEqual([false, true, true]);
  });

  it('takes the place of a form that nobody touched', () => {
    expect(takeNetwork(openWifiForm(NETWORK), NEWER)).toEqual(openWifiForm(NEWER));
    expect(takeNetwork(openWifiForm(NETWORK), null)).toEqual(openWifiForm(null));
  });

  it('takes a password away that was only shown', () => {
    const shown = { ...openWifiForm(NETWORK).form, password: 'climb-hard-2027' };
    const state = { ...openWifiForm(NETWORK), form: shown, before: shown };
    expect(takeNetwork(state, { ...NEWER, ssid: NETWORK.ssid }).form.password).toBe('');
  });

  it.each([
    ['the name', { ssid: 'Mine' }, { ssid: 'Mine', sharesPassword: false }],
    ['the password', { password: 'climb-hard-2027' }, { ssid: 'Cellar_New', password: 'climb-hard-2027' }],
    ['what is shared', { sharesPassword: false, isOpen: true }, { sharesPassword: false, isOpen: true }],
  ])('leaves %s as they wrote it', (_what, written, expected) => {
    const next = takeNetwork(writing(written), { ...NEWER, passwordAccess: 'ASK_STAFF' });
    expect(next.form).toMatchObject(expected);
  });

  it('says so when something they wrote is still there, but not about what can be their own save', () => {
    expect(takeNetwork(writing({ ssid: 'Mine' }), NEWER).trouble).toBe('changed');
    expect(takeNetwork({ ...writing({ ssid: 'Mine' }), trouble: 'failed' }, NEWER).trouble).toBe('failed');
    const same = takeNetwork(writing({ ssid: 'Cellar_New' }), NEWER);
    expect([same.trouble, isWifiFormChanged(same)]).toEqual([null, false]);
  });

  it('says so when sharing went off under a password they typed, and keeps it for when they share again', () => {
    const askStaff: GymGuestWifi = { ...NEWER, passwordAccess: 'ASK_STAFF' };
    const next = takeNetwork(writing({ password: 'climb-hard-2027' }), askStaff);
    expect([next.trouble, next.form.sharesPassword, next.form.password]).toEqual(['changed', false, 'climb-hard-2027']);
    expect(takeNetwork(openWifiForm(NETWORK), askStaff).trouble).toBeNull();
  });
});
