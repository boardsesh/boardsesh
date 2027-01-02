// @vitest-environment jsdom
import { createElement, useRef, type RefObject } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { BottomSheetMethods } from '@expo/ui/community/bottom-sheet';
import type { UserBoard } from '@boardsesh/shared-schema';

// Every way the sheet can close, on the real store, sheet bridge and coordinator. The pill holds the last board until
// the store says `closed`, so a close that leaves it at anything else leaves the wrong board in the bar.

const native = vi.hoisted(() => ({ present: vi.fn(), dismiss: vi.fn(), onChange: (_index: number) => {} }));
const signals = vi.hoisted(() => ({ gone: () => {} }));

vi.mock('react-native', () => ({ Platform: { OS: 'ios' } }));
vi.mock('../../../../lib/see-through-screen', () => ({ useSegmentsInSight: () => ['(tabs)', 'home'] }));
vi.mock('../use-home-board-switcher', async () => {
  const store = await import('../home-board-switcher-store');
  const { useSheetPresentation } = await import('../../../../providers/sheet-presentation-provider');
  return {
    useHomeBoardSwitcher: () => {
      const { whenGone } = useSheetPresentation();
      return {
        onClose: store.closeHomeBoardSwitcher,
        onFullyDismissed: () => whenGone(() => void store.settleHomeBoardSwitcher()),
      };
    },
  };
});
vi.mock('../HomeBoardSwitcherSheetView', async () => {
  const { useManagedSheet } = await import('../../../../providers/sheet-presentation-provider');
  return {
    HomeBoardSwitcherSheetView: ({
      visible,
      onClose,
      onFullyDismissed,
    }: {
      visible: boolean;
      onClose: () => void;
      onFullyDismissed: () => void;
    }) => {
      const sheetRef = useRef({ snapToIndex: native.present, dismiss: native.dismiss });
      const managed = useManagedSheet({
        open: visible,
        sheetRef: sheetRef as unknown as RefObject<BottomSheetMethods | null>,
        onClose,
        onFullyDismissed,
      });
      native.onChange = managed.onChange;
      signals.gone = managed.onFullyDismissed;
      return null;
    },
  };
});

import {
  SheetPresentationProvider,
  useSheetPresentation,
  type SheetCoordinator,
} from '../../../../providers/sheet-presentation-provider';
import { LATE_DISMISS_HOLD_MS, SHEET_SETTLE_MS } from '../../../../providers/sheet-settle';
import {
  closeHomeBoardSwitcher,
  getHomeBoardSwitcher,
  openHomeBoardSwitcher,
  resetHomeBoardSwitcher,
} from '../home-board-switcher-store';
import { HomeBoardSwitcher } from '../HomeBoardSwitcher';

const BOARD = { uuid: 'kilter' } as UserBoard;
let sheets: SheetCoordinator;
function Capture() {
  sheets = useSheetPresentation();
  return null;
}
const phase = () => getHomeBoardSwitcher().phase;
const wait = (duration: number) => act(() => vi.advanceTimersByTimeAsync(duration));
const open = () => act(() => openHomeBoardSwitcher(BOARD));
const nativeGone = () => act(async () => signals.gone());

beforeEach(async () => {
  vi.useFakeTimers();
  vi.stubGlobal('__DEV__', false);
  native.dismiss.mockImplementation(() => native.onChange(-1));
  render(createElement(SheetPresentationProvider, null, createElement(HomeBoardSwitcher), createElement(Capture)));
  open();
  await wait(SHEET_SETTLE_MS);
  expect(native.present).toHaveBeenCalledOnce();
});
afterEach(() => {
  cleanup();
  resetHomeBoardSwitcher();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it('is closed after every sheet was closed for a page that opens over the app', async () => {
  const done = vi.fn();
  void sheets.dismissAllAndWait().then(done);
  expect(native.dismiss).toHaveBeenCalledOnce();
  await nativeGone();
  expect(done).toHaveBeenCalledOnce();
  expect(phase()).toBe('closed');
  await wait(SHEET_SETTLE_MS * 2);
  expect(phase()).toBe('closed');
  expect(native.present).toHaveBeenCalledOnce();
  // And the pill opens it again.
  open();
  expect(native.present).toHaveBeenCalledTimes(2);
});

it('is closed after a tap on ✕, a swipe, or another sheet', async () => {
  act(closeHomeBoardSwitcher);
  expect(phase()).toBe('closing');
  await nativeGone();
  expect(phase()).toBe('closed');

  open();
  await wait(SHEET_SETTLE_MS);
  act(() => native.onChange(-1));
  expect(phase()).toBe('closing');
  await nativeGone();
  expect(phase()).toBe('closed');

  open();
  await wait(SHEET_SETTLE_MS);
  sheets.register({ id: 'other', group: 'root', present: vi.fn(), dismiss: vi.fn() });
  await act(async () => sheets.setDesiredOpen('other', true));
  expect(phase()).toBe('closing');
  await nativeGone();
  expect(phase()).toBe('closed');
});

it('stays when the pill is tapped while it closes, and can be closed from outside after that', async () => {
  act(closeHomeBoardSwitcher);
  open();
  await nativeGone();
  expect(phase()).toBe('open');
  expect(native.present).toHaveBeenCalledTimes(2);
  await wait(SHEET_SETTLE_MS);
  void sheets.dismissAllAndWait();
  await nativeGone();
  expect(phase()).toBe('closed');
});

it('stays when the pill is tapped twice while it closes', async () => {
  act(closeHomeBoardSwitcher);
  open();
  open();
  await nativeGone();
  expect(phase()).toBe('open');
  expect(native.present).toHaveBeenCalledTimes(2);
  // And that second sheet closes as any other.
  await wait(SHEET_SETTLE_MS);
  act(closeHomeBoardSwitcher);
  await nativeGone();
  expect(phase()).toBe('closed');
});

it('holds the title until a slow close is really over', async () => {
  act(closeHomeBoardSwitcher);
  await wait(SHEET_SETTLE_MS + 100);
  expect(phase()).toBe('closing');
  await nativeGone();
  expect(phase()).toBe('closed');

  // Or for as long as iOS can take, when it never says so.
  open();
  await wait(SHEET_SETTLE_MS);
  act(closeHomeBoardSwitcher);
  await wait(SHEET_SETTLE_MS + LATE_DISMISS_HOLD_MS - 1);
  expect(phase()).toBe('closing');
  await wait(1);
  expect(phase()).toBe('closed');
});

it('comes back for a tap during a close that iOS is slow to finish', async () => {
  act(closeHomeBoardSwitcher);
  await wait(SHEET_SETTLE_MS);
  open();
  // iOS would drop it now, and a second tap would do nothing.
  expect(native.present).toHaveBeenCalledOnce();
  await wait(LATE_DISMISS_HOLD_MS);
  expect(native.present).toHaveBeenCalledTimes(2);
  expect(phase()).toBe('open');
});
