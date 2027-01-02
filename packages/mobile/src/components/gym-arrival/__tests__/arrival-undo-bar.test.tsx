// @vitest-environment jsdom
import { createElement, type ReactNode } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { UndoSnackbarProps } from '../../UndoSnackbar';

const phone = vi.hoisted(() => ({ segments: ['(tabs)', 'climbs'], screenReader: false, os: 'ios' }));
const calls = vi.hoisted(() => ({ toast: vi.fn(), bar: null as unknown }));
vi.mock('react-native', () => ({
  Platform: {
    get OS() {
      return phone.os;
    },
  },
}));
vi.mock('react-native-paper', () => ({ Portal: ({ children }: { children?: ReactNode }) => children }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, string>) =>
      [key.split('.').at(-1), ...Object.values(values ?? {})].join(' '),
  }),
}));
vi.mock('../../../hooks/use-floating-message-bottom', () => ({ useFloatingMessageBottom: () => 90 }));
vi.mock('../../../hooks/use-recommended-timeout', () => ({ useRecommendedTimeout: (ms: number) => ms }));
vi.mock('../../../hooks/use-screen-reader-enabled', () => ({ useScreenReaderEnabled: () => phone.screenReader }));
vi.mock('../../../lib/see-through-screen', () => ({ useSegmentsInSight: () => phone.segments }));
vi.mock('../../../providers/toast-provider', () => ({ useToast: () => ({ showToast: calls.toast }) }));
vi.mock('../../navigation/TabBarHideFollower', () => ({
  TabBarHideFollower: ({ children }: { children?: ReactNode }) => children,
}));
vi.mock('../../UndoSnackbar', () => ({
  UndoSnackbar: (props: unknown) => {
    calls.bar = props;
    return null;
  },
}));

import { placeOfBoard } from '../../../lib/gym-arrival/arrival-place';
import { GYM_A, GYM_B, testBoard } from '../../../lib/gym-arrival/__tests__/arrival-test-boards';
import { clearArrivalUndo, getArrivalUndo, offerArrivalUndo } from '../../../lib/gym-arrival/arrival-undo';
import { ARRIVAL_UNDO_MS, ArrivalUndoBar } from '../ArrivalUndoBar';

const KILTER = testBoard('b1', GYM_B, { name: 'Kilter Original' });
const HOME = testBoard('a1', GYM_A, { name: 'The slab' });
const offer = (place = placeOfBoard(KILTER)) =>
  offerArrivalUndo({
    userId: 'me',
    board: KILTER,
    previous: HOME,
    wasPreviousBound: false,
    place,
    evidence: 'serial',
    isAutomatic: true,
  });
const onUndo = vi.fn<() => Promise<boolean>>();
const bar = () => calls.bar as UndoSnackbarProps;
const draw = () => createElement(ArrivalUndoBar, { onUndo });

beforeEach(() => {
  Object.assign(phone, { segments: ['(tabs)', 'climbs'], screenReader: false, os: 'ios' });
  onUndo.mockReset().mockResolvedValue(true);
  clearArrivalUndo();
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it('says where they are now, and where Undo goes', () => {
  render(draw());
  expect(bar().visible).toBe(false);
  act(() => offer());
  expect(bar()).toMatchObject({
    visible: true,
    message: 'switchedAt Kilter Original Bravo',
    undoAccessibilityLabel: 'undoTo The slab',
    duration: ARRIVAL_UNDO_MS,
    focusUndoOnShow: false,
  });
  act(() => offer({ ...placeOfBoard(KILTER), gymName: null }));
  expect(bar().message).toBe('switched Kilter Original');
});

it.each([['play'], ['compare'], ['video'], ['boards'], ['gym-map']])(
  'never shows behind /%s, and is there again once that closes',
  (route) => {
    const { rerender } = render(draw());
    act(() => offer());
    phone.segments = [route];
    rerender(createElement(ArrivalUndoBar, { onUndo: () => onUndo() }));
    expect(bar().visible).toBe(false);
    expect(getArrivalUndo()).not.toBeNull();
    phone.segments = ['(tabs)', 'climbs'];
    rerender(draw());
    expect(bar().visible).toBe(true);
  },
);

it('moves a screen reader onto Undo, and stays much longer', () => {
  phone.screenReader = true;
  render(draw());
  act(() => offer());
  expect(bar()).toMatchObject({ focusUndoOnShow: true, duration: ARRIVAL_UNDO_MS * 10 });
});

it('takes the offer away when its time is up', () => {
  render(draw());
  act(() => offer());
  act(() => bar().onDismiss());
  expect(getArrivalUndo()).toBeNull();
  expect(bar().visible).toBe(false);
});

it('says so when it could not go back', async () => {
  onUndo.mockResolvedValue(false);
  render(draw());
  act(() => offer());
  await act(async () => bar().onUndo());
  expect(calls.toast.mock.calls).toEqual([['switchFailed The slab', 'error']]);
});
