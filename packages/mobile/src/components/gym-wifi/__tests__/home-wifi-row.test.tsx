// @vitest-environment jsdom
import {
  arriveAt,
  coverPage,
  draw,
  everythingSaid,
  NAME,
  NETWORK,
  PASSWORD,
  phone,
  reveals,
  server,
  shares,
  uncoverPage,
} from './wifi-harness';
import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArrivalDecision } from '../../../lib/gym-arrival/arrival-decision';
import { testBoard } from '../../../lib/gym-arrival/__tests__/arrival-test-boards';
import { placeOfBoard } from '../../../lib/gym-arrival/arrival-place';
import {
  clearArrival,
  dismissAskedArrival,
  getArrival,
  noteExplicitBoardPick,
  publishArrival,
} from '../../../lib/gym-arrival/arrival-store';
import { VISIT_MAX_GAP_MS } from '../../../lib/gym-arrival/arrival-visit';
import { forgetAnsweredWifiRows } from '../../../lib/guest-wifi/answered-wifi-rows';
import { onItsWay, refused, text } from '../../moderation/__tests__/queue-on-screen';
import { native } from '../../video-post/__tests__/fake-native';
import { HomeWifiRow, ROW_ARMS_AFTER_MS } from '../HomeWifiRow';

const later = (ms = 20) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
const join = () => screen.queryByRole('button', { name: 'Join the gym’s Wi-Fi' });
const tapJoin = async () => {
  fireEvent.click(join()!);
  await later();
};
/** Home, with the row armed. */
async function open() {
  const drawn = draw(<HomeWifiRow />);
  await later();
  await later(ROW_ARMS_AFTER_MS);
  return drawn;
}

beforeEach(() => {
  vi.useFakeTimers({ now: 1_800_000_000_000 });
  arriveAt('cellar');
});
afterEach(() => vi.useRealTimers());

describe('when it shows', () => {
  it('names the network at a gym that shares one, and asks for no password yet', async () => {
    await open();
    expect(text()).toContain(`Gym Wi-Fi · ${NAME}`);
    expect(server.RevealGymGuestWifiPassword).not.toHaveBeenCalled();
    expect(phone.events).toEqual([{ name: 'Gym Wi-Fi Row Shown' }]);
  });

  it('asks nothing anywhere else, nor for somebody signed out', async () => {
    clearArrival();
    await open();
    phone.viewerId = null;
    arriveAt('cellar');
    await open();
    expect(join()).toBeNull();
    expect(server.GymGuestWifi).not.toHaveBeenCalled();
  });

  it.each([
    ['guest Wi-Fi is switched off, or the gym shares none', null],
    ['the password is at the desk', { ...NETWORK, passwordAccess: 'ASK_STAFF' as const }],
  ])('draws nothing when %s', async (_why, network) => {
    shares(network);
    await open();
    expect([text(), phone.events]).toEqual(['', []]);
  });

  it('draws nothing on a server that knows no guest Wi-Fi', async () => {
    server.GymGuestWifi.mockRejectedValue(refused('GRAPHQL_VALIDATION_FAILED'));
    await open();
    await later(5000);
    expect(text()).toBe('');
  });

  const CELLAR = { gymUuid: 'cellar', gymName: 'Rock Cellar', latitude: null, longitude: null };
  const boards = ['b1', 'b2'].map((uuid) => testBoard(uuid, CELLAR));
  const ASK: ArrivalDecision = { outcome: 'ask', evidence: 'serial', place: placeOfBoard(boards[0]), boards };
  it.each([
    ['a no', () => void dismissAskedArrival(getArrival('me')!)],
    ['a pick', () => noteExplicitBoardPick(boards[1])],
  ])('waits for the "You’re at" card, also under “Which board?”, and comes after %s', async (_what, answer) => {
    publishArrival(ASK, { userId: 'me', detectedAt: Date.now(), settled: true });
    phone.events = [];
    await open();
    coverPage();
    await later(ROW_ARMS_AFTER_MS);
    expect(join()).toBeNull();
    act(answer);
    await later(ROW_ARMS_AFTER_MS);
    expect([join() !== null, phone.events]).toEqual([true, []]);
    uncoverPage();
    await later(ROW_ARMS_AFTER_MS);
    expect(phone.events).toEqual([{ name: 'Gym Wi-Fi Row Shown' }]);
  });

  it('stays where it is under a picker they opened themselves, and counts once', async () => {
    await open();
    coverPage();
    await later(ROW_ARMS_AFTER_MS);
    expect(join()).not.toBeNull();
    uncoverPage();
    await later(ROW_ARMS_AFTER_MS);
    expect(phone.events).toEqual([{ name: 'Gym Wi-Fi Row Shown' }]);
  });

  it('goes 4 hours after the gym was last detected', async () => {
    await open();
    await later(VISIT_MAX_GAP_MS);
    expect(join()).toBeNull();
  });

  it('does nothing for a tap that was meant for what it pushed down', async () => {
    draw(<HomeWifiRow />);
    await later();
    await tapJoin();
    fireEvent.click(screen.getByRole('button', { name: 'Hide the gym’s Wi-Fi' }));
    expect([phone.join.mock.calls, join() !== null]).toEqual([[], true]);
  });
});

describe('the ✕', () => {
  it('hides it until staff change the network, or another climber signs in', async () => {
    const first = await open();
    fireEvent.click(screen.getByRole('button', { name: 'Hide the gym’s Wi-Fi' }));
    await later();
    expect(join()).toBeNull();
    expect(phone.events.at(-1)).toEqual({ name: 'Gym Wi-Fi Row Dismissed' });
    first.unmount();
    await open();
    expect(join()).toBeNull();
    act(() => forgetAnsweredWifiRows());
    await later();
    expect(join()).not.toBeNull();
  });
});

describe('Join', () => {
  it('asks for the password, joins, says so, and the row goes for good', async () => {
    const { unmount } = await open();
    await tapJoin();
    expect(server.RevealGymGuestWifiPassword).toHaveBeenCalledExactlyOnceWith({
      input: { gymUuid: 'cellar', position: { latitude: 51.5, longitude: -0.1 } },
    });
    expect(phone.join).toHaveBeenCalledExactlyOnceWith({ ssid: NAME, passphrase: PASSWORD });
    expect(phone.toasts).toEqual(['You’re on the gym’s Wi-Fi.']);
    expect(phone.events.at(-1)).toEqual({ name: 'Gym Wi-Fi Join Finished', surface: 'home', outcome: 'joined' });
    expect(join()).toBeNull();
    unmount();
    await open();
    expect(join()).toBeNull();
    expect(phone.askForLocation).not.toHaveBeenCalled();
  });

  it('only says saved when nobody knows whether the phone is on it', async () => {
    native.os = 'android';
    phone.join.mockResolvedValue({ outcome: 'joined', confirmed: false });
    await open();
    await tapJoin();
    expect(phone.toasts).toEqual(['Wi-Fi saved. Your phone joins it by itself.']);
    expect(phone.events.at(-1)).toMatchObject({ outcome: 'saved' });
    expect(join()).toBeNull();
  });

  it('asks for no password when there is none', async () => {
    shares({ ...NETWORK, passwordAccess: 'OPEN' });
    await open();
    await tapJoin();
    expect(server.RevealGymGuestWifiPassword).not.toHaveBeenCalled();
    expect(phone.join).toHaveBeenCalledWith({ ssid: NAME, passphrase: undefined });
  });

  it('does one thing at a time', async () => {
    const answer = onItsWay<object>();
    server.RevealGymGuestWifiPassword.mockReturnValue(answer.answer);
    await open();
    const button = join()!;
    await act(async () => {
      button.click();
      button.click();
      await vi.advanceTimersByTimeAsync(20);
    });
    expect(server.RevealGymGuestWifiPassword).toHaveBeenCalledOnce();
    expect(join()).toBeNull();
    expect(screen.getByRole('progressbar')).toBeDefined();
  });

  it('joins nothing for an account that went meanwhile', async () => {
    server.RevealGymGuestWifiPassword.mockImplementation(async () => {
      phone.account = 2;
      return { revealGymGuestWifiPassword: { ssid: NAME, password: PASSWORD } };
    });
    await open();
    await tapJoin();
    expect([phone.join.mock.calls, phone.toasts]).toEqual([[], []]);
  });
});

describe('a join that didn’t work', () => {
  it.each([
    ['ios', 'failed', 'You’re not on the gym’s Wi-Fi yet'],
    ['ios', 'unsupported', 'This phone can’t join from here'],
    ['android', 'failed', 'You’re not on the gym’s Wi-Fi yet'],
    ['android', 'declined', 'You’re not on the gym’s Wi-Fi yet'],
  ] as const)('on %s, %s, offers the password for the phone’s own settings', async (os, outcome, title) => {
    native.os = os;
    phone.join.mockResolvedValue({ outcome });
    await open();
    await tapJoin();
    expect(phone.dialogs).toMatchObject([{ title, confirmLabel: 'Copy password' }]);
    expect(phone.clipboard).toHaveBeenCalledWith(PASSWORD, expect.objectContaining({ android: { isSensitive: true } }));
    expect(phone.events.slice(-2)).toEqual([
      { name: 'Gym Wi-Fi Join Finished', surface: 'home', outcome },
      { name: 'Gym Wi-Fi Password Copied', surface: 'home', from: 'offer' },
    ]);
    // It is still there to try again.
    expect(join()).not.toBeNull();
    expect([everythingSaid().includes(PASSWORD), everythingSaid().includes(NAME)]).toEqual([false, false]);
  });

  it('takes a No on an iPhone for a No', async () => {
    phone.join.mockResolvedValue({ outcome: 'declined' });
    await open();
    await tapJoin();
    expect([phone.dialogs, phone.toasts, phone.clipboard.mock.calls]).toEqual([[], [], []]);
  });

  it('copies nothing when they don’t want it', async () => {
    phone.join.mockResolvedValue({ outcome: 'failed' });
    phone.isSure = false;
    await open();
    await tapJoin();
    expect(phone.clipboard).not.toHaveBeenCalled();
  });
});

describe('no password', () => {
  const MINUTES = { code: 'RATE_LIMITED', retryAfterSeconds: 90 };
  const limited = (retryAfterSeconds: number) => {
    const errors = [{ message: 'no', extensions: { ...MINUTES, retryAfterSeconds } }];
    return Object.assign(new Error('no'), { response: { status: 200, errors } });
  };

  it.each([
    ['far from it', () => reveals(null), 'We couldn’t tell that you’re at this gym.'],
    ['later', () => server.RevealGymGuestWifiPassword.mockRejectedValue(limited(90)), 'Try again in 2 min.'],
    ['much later', () => server.RevealGymGuestWifiPassword.mockRejectedValue(limited(7201)), 'Try again in 3 h.'],
    ['days later', () => server.RevealGymGuestWifiPassword.mockRejectedValue(limited(20 * 86_400)), 'Try again on'],
    [
      'unavailable',
      () => server.RevealGymGuestWifiPassword.mockRejectedValue(refused('SERVICE_UNAVAILABLE')),
      'aren’t available right now',
    ],
    ['offline', () => void (phone.isOffline = true), 'You need signal to get the password.'],
  ])('%s: says why, joins nothing and stays', async (_why, arrange, words) => {
    arrange();
    await open();
    await tapJoin();
    expect(phone.toasts).toEqual([expect.stringContaining(words)]);
    expect(phone.join).not.toHaveBeenCalled();
    expect(phone.events.at(-1)).toMatchObject({ outcome: 'no_password' });
    expect([phone.reported, join() !== null]).toEqual([[], true]);
  });
});
