// @vitest-environment jsdom
import { createElement } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UserBoard } from '@boardsesh/shared-schema';

const phone = vi.hoisted(() => ({
  isFocused: true,
  isOffline: false,
  opens: true,
  segments: ['(tabs)', 'home'] as readonly string[],
  hasPicked: false,
  activeBoard: null as UserBoard | null,
  credential: 1,
}));
const calls = vi.hoisted(() => ({ returnTo: vi.fn(), open: vi.fn(), dismiss: vi.fn(), track: vi.fn() }));

vi.mock('expo-router', () => ({ useIsFocused: () => phone.isFocused }));
vi.mock('../../../lib/analytics', () => ({ track: calls.track }));
vi.mock('../../../lib/boards/use-open-half-picker', () => {
  const open = (...opened: unknown[]) => {
    calls.open(...opened);
    return phone.opens;
  };
  return {
    useOpenHalfPicker: (returnTo: string) => {
      calls.returnTo(returnTo);
      return open;
    },
  };
});
vi.mock('../../../lib/connectivity/use-connectivity', () => ({
  useConnectivityField: (select: (snapshot: { effectiveOffline: boolean }) => boolean) =>
    select({ effectiveOffline: phone.isOffline }),
}));
vi.mock('../../../lib/graphql/use-active-board', () => {
  const read = () => phone.activeBoard;
  return { useReadActiveBoard: () => read };
});
vi.mock('../../../lib/gym-arrival/arrival-store', () => ({
  dismissArrival: calls.dismiss,
  hasPickedThisOpening: () => phone.hasPicked,
}));
vi.mock('../../../lib/privacy/privacy-cache', () => ({ getCredentialGeneration: () => phone.credential }));
vi.mock('../../../lib/see-through-screen', () => ({ useSegmentsInSight: () => phone.segments }));

import { arrivalAskerOf, type ArrivalAskHost, type ArrivalQuestion } from '../../../lib/gym-arrival/arrival-actions';
import { ArrivalPickerHost } from '../ArrivalPickerHost';
import { ASK, FIRST, SECOND } from './arrival-card-fixture';

const HOME = ['(tabs)', 'home'];
const CLIMBS = ['(tabs)', 'climbs'];
const PICKER = ['boards'];
const DISMISSED = ['Gym Arrival Dismissed', { evidence: 'serial', surface: 'sheet' }];
const SWITCHED = ['Gym Arrival Switched', { evidence: 'serial', surface: 'sheet' }];

let host: ArrivalAskHost;
let view: ReturnType<typeof render>;
const mount = (on: ArrivalAskHost = 'home') => {
  host = on;
  phone.segments = on === 'home' ? HOME : CLIMBS;
  view = render(createElement(ArrivalPickerHost, { host }));
};
const draw = (next: Partial<typeof phone>) => {
  Object.assign(phone, next);
  view.rerender(createElement(ArrivalPickerHost, { host }));
};
const goTo = (segments: readonly string[]) => draw({ segments, isFocused: segments[1] === host });
/** Asks as the runtime does. Null when this screen can't. */
const ask = async () => {
  let hasAsked: boolean | null = null;
  await act(async () => {
    const asking = arrivalAskerOf(host);
    await vi.runAllTimersAsync();
    hasAsked = (await asking)?.(ASK as ArrivalQuestion) ?? null;
  });
  return hasAsked;
};
const askAndOpen = async () => {
  expect(await ask()).toBe(true);
  goTo(PICKER);
};
const pick = (board: UserBoard) => Object.assign(phone, { hasPicked: true, activeBoard: board });
const expectNoAnswer = () => {
  expect(calls.dismiss).not.toHaveBeenCalled();
  expect(calls.track).not.toHaveBeenCalled();
};

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(phone, {
    isFocused: true,
    isOffline: false,
    opens: true,
    hasPicked: false,
    activeBoard: { uuid: 'mine' } as UserBoard,
    credential: 1,
  });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe('opening it', () => {
  it('asks with that gym and the boards that fit, the best fit first, and goes on to Climbs', async () => {
    mount();
    expect(await ask()).toBe(true);
    expect(calls.returnTo).toHaveBeenCalledWith('/(tabs)/climbs');
    expect(calls.open.mock.calls).toEqual([
      [{ gymUuid: ASK.place.gymUuid, leadUuids: ['b1', 'b2'], asks: true }, [FIRST, SECOND]],
    ]);
  });

  it.each([
    ['its screen is not in front', { isFocused: false }],
    ['there is no signal, when the picker may not list these boards', { isOffline: true }],
  ])('can’t when %s', async (_what, now) => {
    Object.assign(phone, now);
    mount();
    expect(await ask()).toBeNull();
    expect(calls.open).not.toHaveBeenCalled();
  });

  it('says so when a picker was already on its way, and the close of that one is no answer', async () => {
    phone.opens = false;
    mount();
    expect(await ask()).toBe(false);
    goTo(PICKER);
    goTo(HOME);
    expectNoAnswer();
  });
});

describe('closing it without a pick', () => {
  it.each([
    ['home', HOME],
    ['climbs', CLIMBS],
  ] as const)('is one no for the visit, on %s', async (on, screen) => {
    mount(on);
    await askAndOpen();
    expectNoAnswer();
    goTo(screen);
    goTo(['(tabs)', 'discover']);
    goTo(screen);
    expect(calls.dismiss).toHaveBeenCalledOnce();
    expect(calls.track.mock.calls).toEqual([DISMISSED]);
  });

  it('is a no from a screen further in too, and going there and back is not', async () => {
    mount();
    await askAndOpen();
    goTo(['boards', 'gym', '[gym]']);
    goTo(PICKER);
    goTo(['boards', 'add']);
    expectNoAnswer();
    goTo(HOME);
    expect(calls.track.mock.calls).toEqual([DISMISSED]);
  });

  it('says nothing of a picker they opened themselves', () => {
    mount();
    goTo(PICKER);
    goTo(HOME);
    expectNoAnswer();
  });

  it('waits for a picker that is slow to come up', async () => {
    mount();
    await ask();
    draw({ isFocused: false });
    draw({ isFocused: true });
    expectNoAnswer();
    goTo(PICKER);
    goTo(HOME);
    expect(calls.dismiss).toHaveBeenCalledOnce();
  });
});

describe('a pick', () => {
  it.each([
    ['home', CLIMBS],
    ['climbs', CLIMBS],
  ] as const)('of a board that fits is a switch and never a no, asked on %s', async (on, next) => {
    mount(on);
    await askAndOpen();
    pick(SECOND);
    goTo(next);
    goTo(HOME);
    expect(calls.track.mock.calls).toEqual([SWITCHED]);
    expect(calls.dismiss).not.toHaveBeenCalled();
  });

  it('of any other board, or of the one they’re on, is only a pick', async () => {
    mount('climbs');
    await askAndOpen();
    pick({ uuid: 'mine' } as UserBoard);
    goTo(CLIMBS);
    expectNoAnswer();
  });

  it('that is still saving as they close it is no no', async () => {
    mount();
    await askAndOpen();
    phone.hasPicked = true;
    goTo(HOME);
    expectNoAnswer();
  });
});

describe('no answer', () => {
  it('when a link takes them to another screen, also once they are back', async () => {
    mount();
    await askAndOpen();
    goTo(['(tabs)', 'climbs', '[climbUuid]']);
    goTo(HOME);
    expectNoAnswer();
  });

  it('when something opens over the picker, which they close later', async () => {
    mount();
    await askAndOpen();
    goTo(['play']);
    goTo(PICKER);
    goTo(HOME);
    expectNoAnswer();
  });

  it('when they were signed out meanwhile', async () => {
    mount();
    await askAndOpen();
    phone.credential = 2;
    goTo(HOME);
    expectNoAnswer();
  });
});
