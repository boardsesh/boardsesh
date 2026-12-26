// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ReactNode } from 'react';

type SheetProps = {
  visible: boolean;
  header?: ReactNode;
  onPresented: () => void;
  onClose: () => void;
  onFullyDismissed: () => void;
};
const sheet = vi.hoisted(() => ({ latest: null as SheetProps | null }));
const track = vi.hoisted(() => vi.fn());
const push = vi.hoisted(() => vi.fn());
const markSeen = vi.hoisted(() => vi.fn());
const noteUnseen = vi.hoisted(() => vi.fn());

vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
// The app with a tab in front.
const APP_STACK = { key: 'app', index: 0, routes: [{ name: '(tabs)' }] };
vi.mock('expo-router', () => {
  const navigationRef = {
    isReady: () => true,
    getCurrentRoute: () => ({ name: 'index' }),
    getRootState: () => ({ key: 'root', index: 0, routes: [{ name: '__root', state: APP_STACK }] }),
  };
  return { useRouter: () => ({ push }), useNavigationContainerRef: () => navigationRef };
});
vi.mock('react-i18next', async () => (await import('../../video-post/__tests__/english')).reactI18next);
vi.mock('../../../lib/analytics', () => ({ track }));
vi.mock('../../../lib/climb-later/climb-later-intro-state', () => ({
  markClimbLaterIntroSeen: markSeen,
  noteClimbLaterIntroUnseen: noteUnseen,
}));
vi.mock('../ClimbLaterIntroView', async () => ({
  ClimbLaterIntroView: () => null,
  useClimbLaterIntroTitle: () => 'Favorites are now Climb later',
  ClimbLaterIntroTopBar: ({ onClose, onSeeList }: { onClose: () => void; onSeeList: () => void }) => (
    <>
      <button onClick={onClose}>close</button>
      <button onClick={onSeeList}>See your list</button>
    </>
  ),
}));
vi.mock('../../ModalSheet', () => ({
  ModalSheet: (props: SheetProps) => {
    sheet.latest = props;
    return props.visible ? <div role="dialog">{props.header}</div> : null;
  },
}));

import { CLIMB_LATER_INTRO_PRESENT_MS, ClimbLaterIntroPrompt } from '../ClimbLaterIntroPrompt';

const SHOWN = ['Climb Later Intro Shown', { favorites: 'counted', climbs: 3 }];
const resolved = (choice: string) => ['Climb Later Intro Resolved', { choice }];
const onGone = vi.fn();
const isUp = () => screen.queryByRole('dialog') !== null;
const waitForPhone = () =>
  act(() => {
    vi.advanceTimersByTime(CLIMB_LATER_INTRO_PRESENT_MS);
  });
const present = () => act(() => sheet.latest?.onPresented());

beforeEach(() => {
  vi.useFakeTimers();
  vi.clearAllMocks();
  render(<ClimbLaterIntroPrompt userId="ana" content={{ kind: 'counted', climbs: 3 }} onGone={onGone} />);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it('is seen once it is on screen, and stays up', () => {
  expect(markSeen).not.toHaveBeenCalled();
  present();
  present();
  waitForPhone();
  expect(isUp()).toBe(true);
  expect(markSeen).toHaveBeenCalledExactlyOnceWith('ana');
  expect(track.mock.calls).toEqual([SHOWN]);
});

it('is seen when a button is tapped on its way up', () => {
  fireEvent.click(screen.getByText('close'));
  expect(isUp()).toBe(false);
  expect(markSeen).toHaveBeenCalledOnce();
  expect(track.mock.calls).toEqual([SHOWN, resolved('closed')]);
});

it('says that it was swiped away', () => {
  present();
  act(() => sheet.latest?.onClose());
  expect(isUp()).toBe(false);
  expect(track.mock.calls).toEqual([SHOWN, resolved('closed')]);
});

it.each<[string, () => void]>([
  ['never put up', waitForPhone],
  ['dropped', () => act(() => sheet.latest?.onClose())],
])('is not seen when the phone has %s the sheet, and takes it down', (_what, fail) => {
  fail();
  expect(isUp()).toBe(false);
  act(() => sheet.latest?.onFullyDismissed());
  expect(onGone).toHaveBeenCalledOnce();
  expect(noteUnseen).toHaveBeenCalledExactlyOnceWith('ana');
  expect(markSeen).not.toHaveBeenCalled();
  expect(track).not.toHaveBeenCalled();
});

it('opens the list once the sheet is gone, and says so once', () => {
  present();
  fireEvent.click(screen.getByText('See your list'));
  expect(isUp()).toBe(false);
  expect(push).not.toHaveBeenCalled();
  act(() => sheet.latest?.onFullyDismissed());
  expect(push.mock.calls).toEqual([
    [
      { pathname: '/(tabs)/discover/smart/[type]', params: { type: 'CLIMB_LATER', source: 'intro' } },
      { withAnchor: true },
    ],
  ]);
  expect(track.mock.calls).toEqual([SHOWN, resolved('see_list')]);
  expect(noteUnseen).not.toHaveBeenCalled();
});
