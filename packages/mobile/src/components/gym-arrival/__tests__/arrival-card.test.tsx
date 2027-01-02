// @vitest-environment jsdom
import { createElement } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GymArrivalCardViewProps } from '../GymArrivalCardView';

const phone = vi.hoisted(() => ({ isFocused: true, opening: 0, switches: true as boolean | Promise<boolean> }));
const calls = vi.hoisted(() => ({
  track: vi.fn(),
  announce: vi.fn(),
  take: vi.fn(),
  dismiss: vi.fn(),
  toast: vi.fn(),
  answered: vi.fn(),
}));
const view = vi.hoisted(() => ({ props: null as unknown }));

vi.mock('expo-router', () => ({ useIsFocused: () => phone.isFocused }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, values?: { place: string }) => (values ? `${key} ${values.place}` : key) }),
}));
vi.mock('../GymArrivalCardView', () => ({
  GymArrivalCardView: (props: unknown) => {
    view.props = props;
    return null;
  },
}));
vi.mock('../../../lib/analytics', () => ({ track: calls.track }));
vi.mock('../../../lib/announce-queued', () => ({ announceQueued: calls.announce }));
vi.mock('../../../lib/gym-arrival/arrival-actions', () => ({
  takeArrivalBoard: async (...taken: unknown[]) => {
    calls.take(...taken);
    return phone.switches;
  },
}));
vi.mock('react-native-mmkv', () => ({ createMMKV: () => new Map() }));
vi.mock('../../../lib/gym-arrival/arrival-store', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../lib/gym-arrival/arrival-store')>()),
  arrivalOpening: () => phone.opening,
  dismissArrival: calls.dismiss,
}));
vi.mock('../../../providers/toast-provider', () => ({ useToast: () => ({ showToast: calls.toast }) }));
vi.mock('../../../lib/boards/use-remembered-board-angles', () => ({ useRememberedBoardAngles: () => ({ b1: 25 }) }));

import type { Arrival } from '../../../lib/gym-arrival/arrival-store';
import { ArrivalCard, CARD_ARMS_AFTER_MS } from '../ArrivalCard';
import { ASK, FIRST, SECOND, SWITCH } from './arrival-card-fixture';

const shown = () => view.props as GymArrivalCardViewProps;
const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms).then(() => undefined));
const card = (arrival: Arrival = SWITCH, surface: 'home_card' | 'climbs_card' = 'home_card') =>
  createElement(ArrivalCard, { arrival, surface, onAnswered: calls.answered });
const events = () => calls.track.mock.calls;
const tapSwitch = (board = FIRST) =>
  act(async () => {
    shown().onSwitch(board);
  });

beforeEach(() => {
  vi.useFakeTimers();
  phone.isFocused = true;
  phone.opening += 1;
  phone.switches = true;
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe('what it shows', () => {
  it('has the gym, and the board at the angle Switch sets', () => {
    render(card());
    expect(shown()).toMatchObject({ gymName: 'Bravo', evidence: 'serial' });
    expect(shown().covers.map(({ board, angle }) => [board.uuid, angle])).toEqual([['b1', '25°']]);
  });

  it('has every board it can be', () => {
    render(card(ASK));
    expect(shown().covers.map(({ board }) => board.uuid)).toEqual(['b1', 'b2']);
  });
});

describe('in its first half second', () => {
  it('ignores taps meant for what it pushed down', async () => {
    render(card());
    await wait(CARD_ARMS_AFTER_MS - 1);
    await tapSwitch();
    act(() => shown().onDismiss());
    expect(calls.take).not.toHaveBeenCalled();
    expect(calls.dismiss).not.toHaveBeenCalled();
    await wait(1);
    await tapSwitch();
    expect(calls.take).toHaveBeenCalledOnce();
  });

  it('starts over with other boards, and not with the same one settling', async () => {
    const { rerender } = render(card({ ...SWITCH, settled: false }));
    await wait(CARD_ARMS_AFTER_MS);
    rerender(card(SWITCH));
    await tapSwitch();
    expect(calls.take).toHaveBeenCalledOnce();
    rerender(card(ASK));
    await tapSwitch(SECOND);
    expect(calls.take).toHaveBeenCalledOnce();
  });
});

describe('its event and its words', () => {
  const SHOWN = ['Gym Arrival Card Shown', { evidence: 'serial', outcome: 'switch', surface: 'home_card' }];

  it('go once an opening, however often Home draws it again', async () => {
    render(card());
    await wait(CARD_ARMS_AFTER_MS);
    cleanup();
    render(card());
    await wait(CARD_ARMS_AFTER_MS);
    expect(events()).toEqual([SHOWN]);
    expect(calls.announce.mock.calls).toEqual([['mobile.gymArrival.youAreAtPlace Bravo']]);
    phone.opening += 1;
    cleanup();
    render(card());
    await wait(CARD_ARMS_AFTER_MS);
    expect(events()).toEqual([SHOWN, SHOWN]);
  });

  it('wait for its screen to be in front', async () => {
    phone.isFocused = false;
    const { rerender } = render(card());
    await wait(5_000);
    expect(events()).toEqual([]);
    phone.isFocused = true;
    rerender(card({ ...SWITCH }));
    await wait(CARD_ARMS_AFTER_MS);
    expect(events()).toEqual([SHOWN]);
  });

  it('count the one above the climbs for itself', async () => {
    render(card());
    render(card(SWITCH, 'climbs_card'));
    await wait(CARD_ARMS_AFTER_MS);
    expect(events().map(([, { surface }]) => surface)).toEqual(['home_card', 'climbs_card']);
  });
});

describe('its buttons', () => {
  const open = async (arrival: Arrival = SWITCH) => {
    render(card(arrival));
    await wait(CARD_ARMS_AFTER_MS);
    calls.track.mockClear();
  };

  it('Switch takes the board once, and says what kind of evidence it had and nothing more', async () => {
    let done = (_hasSwitched: boolean): void => {};
    phone.switches = new Promise((resolve) => (done = resolve));
    await open(ASK);
    await tapSwitch(SECOND);
    await tapSwitch(SECOND);
    await act(async () => done(true));
    expect(calls.take.mock.calls).toEqual([[ASK, SECOND]]);
    expect(events()).toEqual([['Gym Arrival Switched', { evidence: 'serial', surface: 'home_card' }]]);
    expect(calls.answered).toHaveBeenCalledOnce();
  });

  it('says so and stays when the board could not be changed', async () => {
    phone.switches = false;
    await open();
    await tapSwitch();
    expect(calls.toast.mock.calls).toEqual([['mobile.boardSwitchError', 'error']]);
    expect(events()).toEqual([]);
    expect(calls.answered).not.toHaveBeenCalled();
    phone.switches = true;
    await tapSwitch();
    expect(calls.answered).toHaveBeenCalledOnce();
  });

  it('✕ is a no for this visit', async () => {
    await open();
    act(() => shown().onDismiss());
    expect(calls.dismiss).toHaveBeenCalledOnce();
    expect(events()).toEqual([['Gym Arrival Dismissed', { evidence: 'serial', surface: 'home_card' }]]);
    expect(calls.answered).toHaveBeenCalledOnce();
  });
});
