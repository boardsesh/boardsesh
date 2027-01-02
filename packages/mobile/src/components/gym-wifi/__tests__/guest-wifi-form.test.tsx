// @vitest-environment jsdom
import {
  client,
  draw,
  everythingSaid,
  goAway,
  NAME,
  NETWORK,
  PASSWORD,
  phone,
  reveals,
  server,
  shares,
} from './wifi-harness';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { buildStoryRegistry } from '../../../dev/stories/registry-core';
import { gymPageGuestWifiQueryKey } from '../../../lib/graphql/query-keys';
import { onItsWay, refused, settled, tap, text } from '../../moderation/__tests__/queue-on-screen';
import formStories from '../GuestWifiForm.stories';
import { GuestWifiFormScreen } from '../GuestWifiFormScreen';

async function open() {
  const drawn = draw(<GuestWifiFormScreen gymUuid="cellar" />);
  await settled();
  return drawn;
}
const field = (name: string) => screen.getByRole<HTMLInputElement>('textbox', { name });
const write = (name: string, words: string) => fireEvent.change(field(name), { target: { value: words } });
const flip = (name: string) => fireEvent.click(screen.getByRole('switch', { name }));
async function press(side: 'leading' | 'trailing') {
  act(() => phone.bar[side]?.onPress());
  await settled();
}
const alert = () => screen.queryByRole('alert')?.textContent;
const canSave = () => phone.bar.trailing?.disabled === false;
const SSID = 'Guest Wi-Fi name';
const KEY = 'Guest password';
const SHARE = 'Share the guest password';
const NONE = 'The network has no password';

/** Nothing is saved yet, and they filled it in. */
async function fillIn() {
  shares(null, true);
  const drawn = await open();
  write(SSID, NAME);
  write(KEY, PASSWORD);
  return drawn;
}

describe('who can share it', () => {
  it('is whoever the server says, which with guest Wi-Fi off is nobody', async () => {
    shares(null, false);
    await open();
    expect(text()).toContain('You can’t share Wi-Fi here');
    expect([screen.queryByRole('textbox'), phone.bar.trailing]).toEqual([null, undefined]);
  });

  it('is nobody without an account, and the server isn’t asked', async () => {
    phone.viewerId = null;
    await open();
    expect(text()).toContain('You can’t share Wi-Fi here');
    expect(server.GymPageGuestWifi).not.toHaveBeenCalled();
  });
});

describe('filling it in', () => {
  it('has Cancel first and Save last in the bar, and says who sees it', async () => {
    await fillIn();
    expect([phone.bar.leading?.disabled, phone.bar.trailing?.label]).toEqual([false, 'Save']);
    expect(text()).toContain('Shown to climbers at your gym. Treat it like a password on the wall.');
    expect(screen.getByTestId('guest-wifi-preview').textContent).toContain(`Gym Wi-Fi · ${NAME}`);
  });

  it('holds Save back until both would work on a router', async () => {
    shares(null, true);
    await open();
    expect(canSave()).toBe(false);
    write(SSID, NAME);
    write(KEY, 'short');
    expect([canSave(), text().includes('8 to 63 characters')]).toEqual([false, false]);
    fireEvent.blur(field(KEY));
    expect(text()).toContain('8 to 63 characters');
    write(KEY, PASSWORD);
    expect(canSave()).toBe(true);
    write(SSID, 'Rock Cellar Climbing and Bouldering');
    expect([canSave(), text().includes('too long')]).toEqual([false, true]);
  });

  it('hides what they type behind the eye', async () => {
    await fillIn();
    await tap('Hide the password');
    expect(field(KEY).dataset.hidden).toBe('true');
    await tap('Show the password');
    expect(field(KEY).dataset.hidden).toBe('false');
  });

  it('can’t save without a connection, and says so', async () => {
    phone.isOffline = true;
    await fillIn();
    expect([alert(), canSave()]).toEqual(['You’re offline. Save it when you have signal.', false]);
  });

  it('keeps the name and the password where session replay can’t see them', async () => {
    const { container } = await fillIn();
    for (const input of container.querySelectorAll('input')) {
      expect(input.closest('[data-masked]')).not.toBeNull();
    }
    const unmasked = container.cloneNode(true) as HTMLElement;
    unmasked.querySelectorAll('[data-masked]').forEach((masked) => masked.remove());
    expect([unmasked.innerHTML.includes(NAME), unmasked.innerHTML.includes(PASSWORD)]).toEqual([false, false]);
  });
});

describe('Save', () => {
  it('sends it, has Home and the gym page ask again, and goes back without asking', async () => {
    await fillIn();
    client.setQueryData(['gymGuestWifi', 'somewhere'], { network: null });
    const asked = server.GymPageGuestWifi.mock.calls.length;
    await press('trailing');
    expect(server.SaveGymGuestWifi).toHaveBeenCalledExactlyOnceWith({
      input: { gymUuid: 'cellar', ssid: NAME, passwordAccess: 'SHARED', password: PASSWORD },
    });
    expect(server.GymPageGuestWifi.mock.calls.length).toBeGreaterThan(asked);
    expect([phone.toasts, phone.went, phone.dialogs]).toEqual([['Guest Wi-Fi saved.'], ['back'], []]);
    expect(phone.events).toEqual([{ name: 'Gym Wi-Fi Saved', access: 'shared' }]);
    expect([everythingSaid().includes(PASSWORD), everythingSaid().includes(NAME)]).toEqual([false, false]);
    expect(client.getMutationCache().getAll()).toEqual([]);
  });

  it('sends no password that they don’t share, and says what climbers do instead', async () => {
    await fillIn();
    flip(SHARE);
    expect(screen.queryByRole('textbox', { name: KEY })).toBeNull();
    expect(text()).toContain('Climbers see the name, and ask at the desk for the password.');
    expect(screen.getByTestId('guest-wifi-preview').textContent).toContain('Ask at the desk');
    await press('trailing');
    expect(server.SaveGymGuestWifi).toHaveBeenCalledWith({
      input: { gymUuid: 'cellar', ssid: NAME, passwordAccess: 'ASK_STAFF' },
    });
  });

  it('can share a network without a password', async () => {
    await fillIn();
    flip(SHARE);
    flip(NONE);
    await press('trailing');
    expect(server.SaveGymGuestWifi).toHaveBeenCalledWith({
      input: { gymUuid: 'cellar', ssid: NAME, passwordAccess: 'OPEN' },
    });
  });

  it('sends it once, and nobody leaves meanwhile', async () => {
    const save = onItsWay<object>();
    server.SaveGymGuestWifi.mockReturnValue(save.answer);
    await fillIn();
    act(() => {
      phone.bar.trailing?.onPress();
      phone.bar.trailing?.onPress();
    });
    await settled();
    expect(server.SaveGymGuestWifi).toHaveBeenCalledOnce();
    expect([phone.bar.trailing?.loading, phone.bar.leading?.disabled, field(SSID).disabled]).toEqual([
      true,
      true,
      true,
    ]);
    act(() => goAway('swipe'));
    expect([phone.went, phone.dialogs]).toEqual([[], []]);
    await save.arrive({});
    expect(phone.went).toEqual(['back']);
  });

  it('is done once it is saved: another tap while the page goes saves nothing and goes back no further', async () => {
    await fillIn();
    await press('trailing');
    await press('trailing');
    expect(server.SaveGymGuestWifi).toHaveBeenCalledOnce();
    expect([phone.went, phone.toasts]).toEqual([['back'], ['Guest Wi-Fi saved.']]);
    expect(phone.bar.trailing?.loading).toBe(true);
  });

  it.each([
    ['GYM_WIFI_NAME', 'That name can’t be used.'],
    ['GYM_WIFI_PASSWORD', 'A Wi-Fi password is 8 to 63 characters'],
    ['GYM_HAS_NO_STAFF', 'Only a gym that its own staff run on Boardsesh'],
    ['GYM_CLAIM_PROBATION', 'You can share Wi-Fi 14 days after claiming the gym.'],
    ['FORBIDDEN', 'Only the gym’s own staff can share its Wi-Fi.'],
    ['FEATURE_DISABLED', 'Sharing Wi-Fi is switched off right now.'],
    ['RATE_LIMITED', 'You saved it a few times in a row.'],
    ['SERVICE_UNAVAILABLE', 'nothing was saved'],
  ])('says what %s is about, keeps what they wrote, and is no error of ours', async (code, words) => {
    server.SaveGymGuestWifi.mockRejectedValue(refused(code));
    await fillIn();
    await press('trailing');
    expect(alert()).toContain(words);
    expect([field(KEY).value, phone.went, phone.reported]).toEqual([PASSWORD, [], []]);
    write(SSID, 'Cellar');
    expect(alert()).toBeUndefined();
  });

  it('says when nobody knows whether it was saved', async () => {
    server.SaveGymGuestWifi.mockRejectedValue(new Error('timeout'));
    await fillIn();
    await press('trailing');
    expect(alert()).toContain('We couldn’t tell if that was saved.');
    expect(phone.reported).toEqual([{ tags: { source: 'gym-wifi', op: 'save' } }]);
  });
});

describe('a network that is saved already', () => {
  it('doesn’t ask for its password by itself, and needs it for any change', async () => {
    shares(NETWORK, true);
    await open();
    expect([field(SSID).value, field(KEY).value, canSave()]).toEqual([NAME, '', false]);
    expect(server.RevealGymGuestWifiPassword).not.toHaveBeenCalled();
    write(SSID, 'Cellar');
    expect(canSave()).toBe(false);
    await tap('Show the saved password');
    expect(server.RevealGymGuestWifiPassword).toHaveBeenCalledExactlyOnceWith({ input: { gymUuid: 'cellar' } });
    expect([field(SSID).value, field(KEY).value, canSave()]).toEqual(['Cellar', PASSWORD, true]);
  });

  it('has nothing to save, and nothing to lose, once the password is only shown', async () => {
    shares(NETWORK, true);
    await open();
    await tap('Show the saved password');
    expect(canSave()).toBe(false);
    await press('leading');
    expect([phone.went, phone.dialogs]).toEqual([['back'], []]);
  });

  it('says when the password can’t be read any more', async () => {
    shares(NETWORK, true);
    server.RevealGymGuestWifiPassword.mockRejectedValue(refused('GYM_WIFI_PASSWORD_UNREADABLE'));
    await open();
    await tap('Show the saved password');
    expect(alert()).toBe('The saved password can’t be read any more. Save it again.');
  });
});

describe('a network that somebody else saved', () => {
  const OLD = { ...NETWORK, ssid: 'Cellar_Old', updatedAt: '2026-12-01T09:00:00.000Z' };
  const AT_THE_DESK = { ...NETWORK, passwordAccess: 'ASK_STAFF' as const };
  const isShared = () => screen.getByRole('switch', { name: SHARE }).getAttribute('aria-checked');
  const CHANGED = 'The network was changed in the meantime. Check what’s here before you save.';

  /** The phone read the old one a moment ago. The form reads it again, and that answer is still on its way. */
  async function openFromOld() {
    client.setQueryData(gymPageGuestWifiQueryKey('cellar', 'me'), { network: OLD, canShare: true });
    const read = onItsWay<object>();
    server.GymPageGuestWifi.mockReturnValue(read.answer);
    await open();
    expect(field(SSID).value).toBe('Cellar_Old');
    return (network: typeof NETWORK | null) =>
      read.arrive({ gymGuestWifi: network, gym: { uuid: 'cellar', viewerCanShareGuestWifi: true } });
  }

  it('is what the form has, however new the last read was', async () => {
    const arrive = await openFromOld();
    await arrive(AT_THE_DESK);
    expect([field(SSID).value, isShared(), alert(), canSave()]).toEqual([NAME, 'false', undefined, false]);
  });

  it('can’t be saved over before the form knows about it', async () => {
    const arrive = await openFromOld();
    write(KEY, PASSWORD);
    expect([canSave(), phone.bar.trailing?.loading]).toEqual([false, true]);
    await press('trailing');
    expect(server.SaveGymGuestWifi).not.toHaveBeenCalled();
    await arrive(OLD);
    expect([canSave(), phone.bar.trailing?.loading, alert()]).toEqual([true, false, undefined]);
  });

  it('keeps what they wrote, takes the rest, and says so', async () => {
    const arrive = await openFromOld();
    write(SSID, 'Cellar_Mine');
    write(KEY, PASSWORD);
    await arrive(AT_THE_DESK);
    expect([field(SSID).value, isShared(), alert()]).toEqual(['Cellar_Mine', 'false', CHANGED]);
    await press('trailing');
    expect(server.SaveGymGuestWifi).toHaveBeenCalledExactlyOnceWith({
      input: { gymUuid: 'cellar', ssid: 'Cellar_Mine', passwordAccess: 'ASK_STAFF' },
    });
  });

  it('comes with its password under its own name', async () => {
    const arrive = await openFromOld();
    reveals(PASSWORD, NAME);
    await tap('Show the saved password');
    expect([field(SSID).value, field(KEY).value, alert(), canSave()]).toEqual([NAME, PASSWORD, undefined, false]);
    await arrive(NETWORK);
    expect([field(SSID).value, field(KEY).value, alert(), canSave()]).toEqual([NAME, PASSWORD, undefined, false]);
  });

  it('doesn’t take the name that they typed, and says that there is another', async () => {
    await openFromOld();
    write(SSID, 'Cellar_Mine');
    reveals(PASSWORD, NAME);
    await tap('Show the saved password');
    expect([field(SSID).value, field(KEY).value, alert()]).toEqual(['Cellar_Mine', PASSWORD, CHANGED]);
  });

  it('can still be written without a signal, from the last read', async () => {
    phone.isOffline = true;
    client.setQueryData(gymPageGuestWifiQueryKey('cellar', 'me'), { network: OLD, canShare: true });
    server.GymPageGuestWifi.mockRejectedValue(new Error('offline'));
    await open();
    await settled();
    write(KEY, PASSWORD);
    expect([field(SSID).value, alert(), phone.bar.trailing?.loading]).toEqual([
      'Cellar_Old',
      'You’re offline. Save it when you have signal.',
      false,
    ]);
  });
});

describe('switching sharing off', () => {
  const ERASES = 'Saving this deletes the saved password';
  it('says that the saved password goes, and only when there is one', async () => {
    shares(NETWORK, true);
    const { unmount } = await open();
    expect(text()).not.toContain(ERASES);
    flip(SHARE);
    expect(text()).toContain(ERASES);
    flip(SHARE);
    expect(text()).not.toContain(ERASES);
    unmount();
    client.clear();
    await fillIn();
    flip(SHARE);
    expect(text()).not.toContain(ERASES);
  });
});

describe('leaving', () => {
  it('goes at once while nothing is changed, and asks first when something is', async () => {
    await fillIn();
    phone.isSure = false;
    await press('leading');
    expect([phone.went, phone.dialogs.map(({ title }) => title)]).toEqual([[], ['Discard changes?']]);
    phone.isSure = true;
    act(() => goAway('swipe'));
    await settled();
    expect(phone.went).toEqual(['swipe']);
  });
});

describe('the stories', () => {
  const registry = buildStoryRegistry([{ path: 'gym-wifi/GuestWifiForm.stories.tsx', module: formStories }]);
  it.each(registry.map(({ id, story }) => [id, story] as const))('%s draws', (_id, story) => {
    render(<>{story.render({ onReady: () => {}, onError: () => {} })}</>);
    expect(field(SSID)).toBeDefined();
  });
});
