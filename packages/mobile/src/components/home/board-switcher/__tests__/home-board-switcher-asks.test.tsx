// @vitest-environment jsdom
import { createElement } from 'react';
import { act, render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import {
  board,
  calls,
  KILTER,
  nextFrame,
  phase,
  phone,
  setUpHomeBoardSwitcher,
  shown,
  tap,
  untilGone,
} from './home-board-switcher-harness';
import { HomeBoardSwitcher } from '../HomeBoardSwitcher';
import { closeHomeBoardSwitcher, openHomeBoardSwitcher, type SwitcherQuestion } from '../home-board-switcher-store';

// Home's board sheet when the app opened it, to ask which board they are at. docs/product/gym-arrival.md

setUpHomeBoardSwitcher();

const AT_FAR = { gymUuid: 'gym-2', gymName: 'Far' };
const FITS = [board('far-1', AT_FAR), board('far-2', AT_FAR)];
const place = { ...AT_FAR, boardUuid: null, latitude: null, longitude: null };
const arrival = { outcome: 'ask', boards: FITS, evidence: 'box_and_gps', place, userId: 'me' };
const DISMISSED = ['Gym Arrival Dismissed', { evidence: 'box_and_gps', surface: 'sheet' }];

const ask = (host: SwitcherQuestion['host'] = 'home') => {
  phone.gymBoards = FITS;
  render(createElement(HomeBoardSwitcher, { host }));
  act(() => openHomeBoardSwitcher(KILTER, { arrival, host } as unknown as SwitcherQuestion));
  return act(async () => {});
};
const titleDraws = async () => {
  await nextFrame();
  await nextFrame();
};
/** The sheet slides away, and the title has drawn. */
const slideAway = async () => {
  act(() => shown().onFullyDismissed());
  await titleDraws();
};
/** As the phone reports a close: first that it starts, then that the sheet is gone. */
const close = () => {
  act(() => shown().onClose());
  return slideAway();
};

describe('a pick', () => {
  it('leads with the boards that fit, then has their own', async () => {
    await ask();
    expect(shown()).toMatchObject({ isAsking: true, boards: { gym: { name: 'Far' } } });
    expect(shown().boards.gym?.boards.map(({ board: { uuid } }) => uuid)).toEqual(['far-1', 'far-2']);
    expect(shown().boards.own[0]).toMatchObject({ name: 'kilter', isCurrent: true });
    expect(calls.gymAsked).toHaveBeenLastCalledWith('gym-2');
  });

  it('goes on to Climbs, once the sheet is gone and the title has drawn', async () => {
    await ask();
    await tap(FITS[1]);
    expect(calls.pick.mock.calls).toEqual([[expect.objectContaining({ uuid: 'far-2' })]]);
    act(() => shown().onFullyDismissed());
    expect(calls.navigate).not.toHaveBeenCalled();
    await titleDraws();
    expect(calls.navigate.mock.calls).toEqual([['/(tabs)/climbs']]);
    expect(calls.track).toHaveBeenCalledWith('Gym Arrival Switched', { evidence: 'box_and_gps', surface: 'sheet' });
  });

  it('waits for a sheet that iOS is slow to take away', async () => {
    phone.isSlowToClose = true;
    await ask();
    await tap(FITS[1]);
    await slideAway();
    expect(calls.navigate).not.toHaveBeenCalled();
    act(() => untilGone.forEach((run) => run()));
    await titleDraws();
    expect(calls.navigate).toHaveBeenCalledOnce();
  });

  it('of the board they have goes on to Climbs too, which settles the visit and is no switch', async () => {
    await ask();
    await tap(KILTER);
    await close();
    expect(calls.pick.mock.calls).toEqual([[KILTER]]);
    expect(calls.navigate).toHaveBeenCalledOnce();
    expect(calls.setActiveBoard).not.toHaveBeenCalled();
    expect(calls.track).not.toHaveBeenCalled();
  });

  it('is never a no, however late the phone reports the close', async () => {
    phone.isSlowToClose = true;
    await ask();
    await tap(FITS[1]);
    const { onClose } = shown();
    act(() => onClose());
    act(() => shown().onFullyDismissed());
    act(() => onClose());
    act(() => untilGone.forEach((run) => run()));
    expect(phase()).toBe('closed');
    act(() => onClose());
    await titleDraws();
    expect(calls.navigate).toHaveBeenCalledOnce();
    expect(calls.dismissArrival).not.toHaveBeenCalled();
    expect(calls.track).not.toHaveBeenCalledWith(...DISMISSED);
  });
});

describe('closing it without a pick', () => {
  it('is a no for this visit, and stays there', async () => {
    await ask();
    await close();
    expect(calls.dismissArrival).toHaveBeenCalledOnce();
    expect(calls.navigate).not.toHaveBeenCalled();
    expect(calls.track.mock.calls).toEqual([DISMISSED]);
  });

  it('is one no, however often and late the phone reports it', async () => {
    phone.isSlowToClose = true;
    await ask();
    const { onClose } = shown();
    act(() => onClose());
    act(() => onClose());
    act(() => shown().onFullyDismissed());
    act(() => onClose());
    act(() => untilGone.forEach((run) => run()));
    expect(phase()).toBe('closed');
    act(() => onClose());
    await titleDraws();
    expect(calls.dismissArrival).toHaveBeenCalledOnce();
    expect(calls.track.mock.calls).toEqual([DISMISSED]);
  });

  it('by the way to all boards is no “no”, and goes on to Climbs from there', async () => {
    await ask();
    act(() => shown().onOpenPicker());
    await close();
    expect(calls.push.mock.calls).toEqual([[{ pathname: '/boards', params: { returnTo: '/(tabs)/climbs' } }]]);
    expect(calls.dismissArrival).not.toHaveBeenCalled();
  });
});

describe('a sheet the app closes', () => {
  const expectNoAnswer = () => {
    expect(phase()).toBe('closed');
    expect(calls.dismissArrival).not.toHaveBeenCalled();
    expect(calls.track).not.toHaveBeenCalled();
    expect(calls.navigate).not.toHaveBeenCalled();
  };

  it('closes when a link opens another screen, which is no answer', async () => {
    const view = render(createElement(HomeBoardSwitcher, { host: 'home' }));
    act(() => openHomeBoardSwitcher(KILTER, { arrival, host: 'home' } as unknown as SwitcherQuestion));
    expect(phase()).toBe('open');
    phone.segments = ['(tabs)', 'climbs', '[climbUuid]'];
    // The same host in other words, so that it draws again.
    view.rerender(createElement(HomeBoardSwitcher));
    expect(shown().visible).toBe(false);
    await close();
    expectNoAnswer();
  });

  it('gave no answer when another sheet took its place', async () => {
    await ask();
    act(() => shown().onDisplaced?.());
    expect(shown().visible).toBe(false);
    await close();
    expectNoAnswer();
  });

  it('gave none when a page that opens over the app took it away', async () => {
    await ask();
    await slideAway();
    expectNoAnswer();
  });

  it('leaves them on that screen when a pick was still on its way', async () => {
    let accept = (_accepted: boolean): void => {};
    phone.accepted = new Promise((resolve) => (accept = resolve));
    await ask();
    await tap(FITS[1]);
    act(() => closeHomeBoardSwitcher());
    await act(async () => accept(true));
    await slideAway();
    expect(calls.navigate).not.toHaveBeenCalled();
  });
});

it('is drawn by the screen that asked, and the other one leaves it alone as it goes', async () => {
  const home = render(createElement(HomeBoardSwitcher));
  await ask('climbs');
  expect(shown()).toMatchObject({ visible: true, isAsking: true });
  home.unmount();
  expect(phase()).toBe('open');
});
