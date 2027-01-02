// @vitest-environment jsdom
import { createElement } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UserBoard } from '@boardsesh/shared-schema';
import type { PickerGymRowRequest } from '../../../lib/boards/picker-gym-row-params';

/** A page of the app's own stack. The tabs say which one is in front, the picker what it was opened with. */
type Page = { key: string; name: string; tab?: string; rowAsks?: string };

const phone = vi.hoisted(() => ({
  isFocused: true,
  isOffline: false,
  opens: true,
  stack: [] as Page[],
  hasPicked: false,
  stillFound: true,
  activeBoard: null as UserBoard | null,
  credential: 1,
}));
const calls = vi.hoisted(() => ({ returnTo: vi.fn(), open: vi.fn(), dismiss: vi.fn(), track: vi.fn() }));

/** As expo-router has it: the app's stack inside its own, and each page's screens inside that. */
const rootState = () => {
  const nested = (name: string, params?: object) => ({
    key: `${name}-stack`,
    index: 0,
    routes: [{ key: name, name, params }],
  });
  const appStack = {
    key: 'app',
    index: phone.stack.length - 1,
    routes: phone.stack.map(({ key, name, rowAsks }) => ({
      key,
      name,
      state: name === 'boards' ? nested('index', { rowAsks }) : undefined,
    })),
  };
  return { key: 'root', index: 0, routes: [{ key: 'slot', name: '__root', state: appStack }] };
};

vi.mock('expo-router', () => ({
  useIsFocused: () => phone.isFocused,
  useRootNavigationState: () => rootState(),
}));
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
  dismissAskedArrival: (arrival: unknown) => {
    calls.dismiss(arrival);
    return phone.stillFound;
  },
  hasPickedThisOpening: () => phone.hasPicked,
}));
vi.mock('../../../lib/privacy/privacy-cache', () => ({ getCredentialGeneration: () => phone.credential }));
vi.mock('../../../lib/see-through-screen', () => ({
  useSegmentsInSight: () => {
    const top = phone.stack.at(-1);
    return top?.tab ? [top.name, top.tab] : [top?.name];
  },
}));

import { notePickerQuestionShown } from '../../../lib/boards/picker-question';
import { arrivalAskerOf, type ArrivalAskHost, type ArrivalQuestion } from '../../../lib/gym-arrival/arrival-actions';
import { ArrivalPickerHost } from '../ArrivalPickerHost';
import { ASK, FIRST, SECOND } from './arrival-card-fixture';

const tabs = (tab: string): Page => ({ key: 'tabs', name: '(tabs)', tab });
const GYM_MAP: Page = { key: 'gym-map-1', name: 'gym-map' };
const PLAYER: Page = { key: 'play-1', name: 'play' };
const DISMISSED = ['Gym Arrival Dismissed', { evidence: 'serial', surface: 'sheet' }];
const SWITCHED = ['Gym Arrival Switched', { evidence: 'serial', surface: 'sheet' }];

let host: ArrivalAskHost;
let view: ReturnType<typeof render>;
const draw = () => view.rerender(createElement(ArrivalPickerHost, { host }));
const mount = (on: ArrivalAskHost = 'home') => {
  host = on;
  phone.stack = [tabs(on)];
  view = render(createElement(ArrivalPickerHost, { host }));
};
/** What is open from the tabs up. */
const show = (...stack: Page[]) => {
  Object.assign(phone, { stack, isFocused: stack.length === 1 && stack[0].tab === host });
  draw();
};
/** Asks as the runtime does, with no time for it to wait in. Null when nothing on this screen asks. */
const ask = async () => {
  let hasAsked: boolean | null = null;
  await act(async () => {
    hasAsked = (await Promise.race([arrivalAskerOf(host), Promise.resolve().then(() => null)]))?.(
      ASK as ArrivalQuestion,
    ) as boolean | null;
  });
  return hasAsked ?? null;
};
const questionAsked = () => (calls.open.mock.lastCall?.[0] as PickerGymRowRequest | undefined)?.question ?? '';
const pickerAsking = (rowAsks: string): Page => ({ key: `boards-${rowAsks}`, name: 'boards', rowAsks });
/** Asks, and the picker comes up with the boards in it. */
const askAndOpen = async () => {
  expect(await ask()).toBe(true);
  const picker = pickerAsking(questionAsked());
  show(tabs(host), picker);
  notePickerQuestionShown(questionAsked());
  return picker;
};
const pick = (board: UserBoard) => Object.assign(phone, { hasPicked: true, activeBoard: board });
const expectNoAnswer = () => {
  expect(calls.dismiss).not.toHaveBeenCalled();
  expect(calls.track).not.toHaveBeenCalled();
};
const expectOneNo = () => {
  expect(calls.dismiss.mock.calls).toEqual([[ASK]]);
  expect(calls.track.mock.calls).toEqual([DISMISSED]);
};

beforeEach(() => {
  vi.useFakeTimers();
  Object.assign(phone, {
    isFocused: true,
    isOffline: false,
    opens: true,
    hasPicked: false,
    stillFound: true,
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
      [{ gymUuid: ASK.place.gymUuid, leadUuids: ['b1', 'b2'], question: expect.any(String) }, [FIRST, SECOND]],
    ]);
  });

  it('can’t when its screen is not in front', async () => {
    phone.isFocused = false;
    mount();
    expect(await ask()).toBeNull();
    expect(calls.open).not.toHaveBeenCalled();
  });

  it('says at once that it won’t without a signal, when the picker may not list these boards', async () => {
    mount();
    phone.isOffline = true;
    draw();
    expect(await ask()).toBe(false);
    expect(calls.open).not.toHaveBeenCalled();
  });

  it('says so when a picker was already on its way, and the close of that one is no answer', async () => {
    phone.opens = false;
    mount();
    expect(await ask()).toBe(false);
    show(tabs('home'), { key: 'boards-other', name: 'boards' });
    show(tabs('home'));
    expectNoAnswer();
  });
});

describe('closing it without a pick', () => {
  it.each(['home', 'climbs'] as const)('is one no for the visit, on %s', async (on) => {
    mount(on);
    await askAndOpen();
    expectNoAnswer();
    show(tabs(on));
    show(tabs('discover'));
    show(tabs(on));
    expectOneNo();
  });

  it.each([
    ['the gym map', GYM_MAP],
    ['what a link opened', PLAYER],
  ])('is a no too after %s lay over it', async (_what, page) => {
    mount();
    const picker = await askAndOpen();
    show(tabs('home'), picker, page);
    show(tabs('home'), picker);
    expectNoAnswer();
    show(tabs('home'));
    expectOneNo();
  });

  it('is a no to what it asked only: nothing is counted once they are at another gym', async () => {
    mount();
    await askAndOpen();
    phone.stillFound = false;
    show(tabs('home'));
    expect(calls.dismiss.mock.calls).toEqual([[ASK]]);
    expect(calls.track).not.toHaveBeenCalled();
  });

  it('is no answer when the boards never came on screen', async () => {
    mount();
    await ask();
    show(tabs('home'), pickerAsking(questionAsked()));
    show(tabs('home'));
    expectNoAnswer();
  });

  it('waits for a picker that is slow to come up', async () => {
    mount();
    await ask();
    show(tabs('home'));
    expectNoAnswer();
    show(tabs('home'), pickerAsking(questionAsked()));
    notePickerQuestionShown(questionAsked());
    show(tabs('home'));
    expectOneNo();
  });

  it('says nothing of a picker they opened themselves, also after a push that led nowhere', async () => {
    mount();
    await ask();
    notePickerQuestionShown(questionAsked());
    show(tabs('home'), { key: 'boards-pill', name: 'boards' });
    show(tabs('home'));
    show(tabs('home'), pickerAsking('another'));
    show(tabs('home'));
    expectNoAnswer();
  });
});

describe('a pick', () => {
  it.each(['home', 'climbs'] as const)('of a board that fits is a switch and never a no, asked on %s', async (on) => {
    mount(on);
    await askAndOpen();
    pick(SECOND);
    show(tabs('climbs'));
    show(tabs('home'));
    expect(calls.track.mock.calls).toEqual([SWITCHED]);
    expect(calls.dismiss).not.toHaveBeenCalled();
  });

  it('on the gym map over it is a switch as well, and both go', async () => {
    mount('climbs');
    const picker = await askAndOpen();
    show(tabs('climbs'), picker, GYM_MAP);
    pick(FIRST);
    draw();
    expect(calls.track).not.toHaveBeenCalled();
    show(tabs('climbs'));
    expect(calls.track.mock.calls).toEqual([SWITCHED]);
    expect(calls.dismiss).not.toHaveBeenCalled();
  });

  it('of any other board, or of the one they’re on, is only a pick', async () => {
    mount('climbs');
    await askAndOpen();
    pick({ uuid: 'mine' } as UserBoard);
    show(tabs('climbs'));
    expectNoAnswer();
  });

  it('that is still saving as they close it is no no', async () => {
    mount();
    await askAndOpen();
    phone.hasPicked = true;
    show(tabs('home'));
    expectNoAnswer();
  });
});

describe('no answer', () => {
  it('when a link takes the picker away for another screen, also once they are back', async () => {
    mount();
    await askAndOpen();
    show(tabs('climbs'), PLAYER);
    show(tabs('home'));
    expectNoAnswer();
  });

  it('when they were signed out meanwhile', async () => {
    mount();
    await askAndOpen();
    phone.credential = 2;
    show(tabs('home'));
    expectNoAnswer();
  });
});
