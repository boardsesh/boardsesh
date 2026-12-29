// @vitest-environment jsdom
// A row's tap, and the ways to get rid of it: swipe, hold menu and screen reader actions.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { createElement, type ReactElement, type ReactNode } from 'react';
import type { TaskRecord } from '@boardsesh/long-tasks';
import type { RowActions } from '../../../lib/long-tasks/registry';

const ctrl = vi.hoisted(() => ({
  record: undefined as TaskRecord | undefined,
  actions: {} as RowActions,
  confirm: vi.fn(async () => true),
  push: vi.fn(),
  row: {} as { onPress?: () => void; accessibilityActions?: readonly { name: string }[] },
}));

vi.mock('react-native', () => ({
  View: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
  AccessibilityInfo: { announceForAccessibility: vi.fn() },
  Platform: { OS: 'ios' },
  PlatformColor: (name: string) => name,
  DynamicColorIOS: (appearances: { light: string }) => appearances.light,
  StyleSheet: { create: <T,>(styles: T): T => styles },
  useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
}));
vi.mock('expo-router', () => ({ router: { push: ctrl.push } }));
vi.mock('react-i18next', () => {
  const t = (key: string) => key;
  return { useTranslation: () => ({ t }) };
});
vi.mock('../../../lib/long-tasks/registry', () => ({ longTasks: {} }));
vi.mock('../../../lib/long-tasks/hooks', () => ({
  useTask: () => ctrl.record,
  useTaskActions: () => ctrl.actions,
  useTaskIds: () => [],
}));
vi.mock('../../../providers/dialog-provider', () => ({ useConfirm: () => ctrl.confirm }));
vi.mock('../../../providers/theme-provider', () => ({
  useTheme: () => ({ systemColors: {}, brandColors: {}, surfaces: { grouped: {} } }),
}));
vi.mock('../../../lib/haptics', () => ({ hapticLight: vi.fn() }));
vi.mock('../../ArtRow', () => ({
  ArtRow: (props: { accessory?: ReactNode; wrapTarget?: (target: ReactElement) => ReactNode } & typeof ctrl.row) => {
    ctrl.row = props;
    const target = createElement('div', null, props.accessory);
    return createElement('div', null, props.wrapTarget ? props.wrapTarget(target) : target);
  },
}));
vi.mock('../../AppMenu', () => ({
  AppMenu: ({ actions, children }: { actions: { label: string }[]; children: ReactNode }) =>
    createElement('div', { 'data-menu': actions.map(({ label }) => label).join(',') }, children),
}));
vi.mock('../TaskSwipeRow', () => ({
  TaskSwipeRow: ({ actions, children }: { actions: { name: string; run: () => void }[]; children: ReactNode }) =>
    createElement(
      'div',
      null,
      children,
      actions.map(({ name, run }) =>
        createElement('button', { key: name, 'data-testid': `swipe-${name}`, onClick: run }),
      ),
    ),
}));
vi.mock('../TaskRowArt', () => ({ TaskRowArt: () => null }));
vi.mock('../ProgressTrack', () => ({ ProgressTrack: () => null }));
vi.mock('../../Text', () => ({ Text: () => null }));
vi.mock('../../Icon', () => ({ Icon: () => null }));
vi.mock('../../ChromeIconButton', () => ({
  useChromeIconButtonSize: () => 44,
  ChromeIconButton: ({ accessibilityLabel, onPress }: { accessibilityLabel: string; onPress: () => void }) =>
    createElement('button', { 'data-testid': 'row-button', onClick: onPress }, accessibilityLabel),
}));

import { TaskRow } from '../TaskRow';

const record: TaskRecord = {
  id: 'video-post:1',
  kind: 'video-post',
  owner: 'climber',
  title: { namespace: 'common', key: 'posting' },
  progress: { type: 'unknown' },
  state: { is: 'failed', reason: { namespace: 'common', key: 'why' }, isRetryable: true },
  tier: { is: 'needs-app-open' },
  origin: 'user',
  canStop: false,
  canPause: false,
  confirmStop: false,
  home: { path: '/you' },
  notifyOnDone: 'never',
  createdAt: 1,
  updatedAt: 1,
};

/** The row hands its target to the sheet, which runs it once it has closed. */
const sheet = vi.fn((open: () => void) => open());

beforeEach(() => {
  vi.clearAllMocks();
  ctrl.record = record;
  ctrl.actions = {};
});
afterEach(cleanup);

describe('a tap on the row', () => {
  it('runs the offered `open` over `home`', () => {
    const open = vi.fn();
    ctrl.actions = { open };
    render(<TaskRow id={record.id} onOpen={sheet} />);
    ctrl.row.onPress?.();
    expect([open.mock.calls.length, ctrl.push.mock.calls.length]).toEqual([1, 0]);
  });

  it('opens `home` without one', () => {
    render(<TaskRow id={record.id} onOpen={sheet} />);
    ctrl.row.onPress?.();
    expect(ctrl.push).toHaveBeenCalledWith({ pathname: '/you', params: undefined });
  });

  it('does nothing with neither, so the sheet stays', () => {
    ctrl.record = { ...record, home: { path: '' } };
    render(<TaskRow id={record.id} onOpen={sheet} />);
    expect(ctrl.row.onPress).toBeUndefined();
  });
});

describe('getting rid of a failed row', () => {
  it('has Clear on the swipe, in the hold menu and for a screen reader', () => {
    const clear = vi.fn();
    ctrl.actions = { retry: vi.fn(), clear };
    const { container, getByTestId } = render(<TaskRow id={record.id} />);
    expect(container.querySelector('[data-menu]')?.getAttribute('data-menu')).toBe('mobile.longTasks.actions.clear');
    expect(ctrl.row.accessibilityActions?.map(({ name }) => name)).toEqual(['clear']);
    fireEvent.click(getByTestId('swipe-clear'));
    expect(clear).toHaveBeenCalledOnce();
    expect(ctrl.confirm).not.toHaveBeenCalled();
  });

  it('asks first when clearing would throw work away: no leaves the row, yes clears it', async () => {
    const clear = vi.fn();
    ctrl.actions = { retry: vi.fn(), clear, askBeforeClear: () => ({ namespace: 'common', key: 'lose' }) };
    ctrl.confirm.mockResolvedValueOnce(false);
    const { getByTestId } = render(<TaskRow id={record.id} />);
    fireEvent.click(getByTestId('swipe-clear'));
    await Promise.resolve();
    expect(ctrl.confirm).toHaveBeenCalledWith(expect.objectContaining({ title: 'common:lose', destructive: true }));
    expect(clear).not.toHaveBeenCalled();
    fireEvent.click(getByTestId('swipe-clear'));
    await Promise.resolve();
    expect(clear).toHaveBeenCalledOnce();
  });

  it('has no swipe or menu when the button is the one action, and it still asks', async () => {
    const clear = vi.fn();
    ctrl.actions = { clear, askBeforeClear: () => ({ namespace: 'common', key: 'lose' }) };
    const { container, getByTestId, queryByTestId } = render(<TaskRow id={record.id} />);
    expect(queryByTestId('swipe-clear')).toBeNull();
    expect(container.querySelector('[data-menu]')).toBeNull();
    fireEvent.click(getByTestId('row-button'));
    await Promise.resolve();
    expect([ctrl.confirm.mock.calls.length, clear.mock.calls.length]).toEqual([1, 1]);
  });
});

describe('a task paused from the system card', () => {
  it('has Resume on its button and Stop on the swipe', () => {
    const [resume, stop] = [vi.fn(), vi.fn()];
    ctrl.record = { ...record, state: { is: 'paused', by: 'user' }, canStop: true };
    ctrl.actions = { resume, stop };
    const { getByTestId } = render(<TaskRow id={record.id} />);
    expect(getByTestId('row-button').textContent).toBe('mobile.longTasks.actions.resume.posting');
    expect(getByTestId('swipe-stop')).toBeTruthy();
    fireEvent.click(getByTestId('row-button'));
    expect([resume.mock.calls.length, stop.mock.calls.length]).toEqual([1, 0]);
  });
});
